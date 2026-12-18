'use strict';

const { Readable } = require('node:stream');
const { pipeline } = require('node:stream/promises');

// A small ordered window keeps memory independent of the video length.
const PART_SIZE = 4 * 1024 * 1024;
const PARALLEL = 4;
const FILE_LIMIT = 2;
let running = 0;

function validRange(response, start, end, total) {
  const headers = response.headers;
  const length = headers.get('content-length');
  return response.status === 206 &&
    headers.get('content-range') === 'bytes ' + start + '-' + end + '/' + total &&
    (!length || Number(length) === end - start + 1) &&
    (!headers.get('content-encoding') || headers.get('content-encoding') === 'identity');
}

async function discard(response) {
  await response?.body?.cancel().catch(() => {});
}

// Only for full-file saves of known video resources. Playback, seeking and
// resumed browser downloads use the existing passthrough path.
async function sendDownload(url, headers, res, signal) {
  if (running >= FILE_LIMIT) return false;
  running++;
  const pending = new AbortController();
  const request = async (start, end, validator, active) => {
    const h = new Headers(headers);
    h.set('accept-encoding', 'identity');
    h.set('range', 'bytes=' + start + '-' + end);
    if (validator) h.set('if-range', validator);
    return fetch(url, { headers: h, signal: AbortSignal.any([signal, active, AbortSignal.timeout(90000)]) });
  };
  try {
    const probe = new Headers(headers);
    probe.set('accept-encoding', 'identity');
    probe.set('range', 'bytes=0-' + (PART_SIZE - 1));
    const timer = setTimeout(() => pending.abort(), 30000);
    const first = await fetch(url, {headers: probe, signal: AbortSignal.any([signal, pending.signal])})
      .finally(() => clearTimeout(timer));
    const mime = first.headers.get('content-type') || 'application/octet-stream';
    if (first.status === 200 || (!first.ok && first.status !== 416)) {
      // A server ignoring Range already sent the full response. Reuse it.
      const out = {
        'Content-Type': mime,
        'Cache-Control': 'no-store',
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Expose-Headers': 'Content-Length, Content-Range, Accept-Ranges, Content-Disposition'
      };
      const length = first.headers.get('content-length');
      if (length && !first.headers.get('content-encoding')) out['Content-Length'] = length;
      res.writeHead(first.status, out);
      if (first.body) await pipeline(Readable.fromWeb(first.body), res, { signal });
      else res.end();
      return true;
    }
    const range = /^bytes 0-(\d+)\/(\d+)$/.exec(first.headers.get('content-range') || '');
    const total = Number(range?.[2]);
    const etag = first.headers.get('etag');
    const key = etag && !/^W\//i.test(etag) ? 'etag' : 'last-modified';
    const tag = first.headers.get(key);
    // Don't combine different revisions or return a partial file as complete.
    if (!range || !Number.isSafeInteger(total) || total <= PART_SIZE || !tag ||
        !validRange(first, 0, PART_SIZE - 1, total) ||
        !/^(video\/|application\/(octet-stream|mp4|x-matroska))/i.test(mime)) {
      await discard(first);
      return false;
    }

    const verify = async (response, start, end) => {
      if (!validRange(response, start, end, total) || response.headers.get(key) !== tag) {
        await discard(response);
        throw new Error('The source changed or did not serve the requested video range.');
      }
    };
    const part = async (start) => {
      const end = Math.min(total - 1, start + PART_SIZE - 1);
      const response = start === 0 ? first : await request(start, end, tag, pending.signal);
      await verify(response, start, end);
      const result = Buffer.allocUnsafe(end - start + 1);
      let pos = 0;
      for await (const chunk of response.body) {
        if (pos + chunk.length > result.length) throw new Error('Oversized video range.');
        result.set(chunk, pos);
        pos += chunk.length;
      }
      if (pos !== result.length) throw new Error('Incomplete video range.');
      return result;
    };
    async function* ordered() {
      const queue = [];
      let start = 0;
      for (let written = 0; written < total;) {
        signal.throwIfAborted();
        while (queue.length < PARALLEL && start < total) {
          // Observe rejections even if a later part finishes before the first.
          queue.push(part(start).catch(() => null));
          start += PART_SIZE;
        }
        const block = await queue.shift();
        if (!block) {
          // If parallel reads stop working, continue at the next unwritten byte
          // only when the same version and exact tail can be verified.
          pending.abort();
          signal.throwIfAborted();
          const h = new Headers(headers);
          h.set('accept-encoding', 'identity');
          h.set('range', 'bytes=' + written + '-');
          h.set('if-range', tag);
          const tail = await fetch(url, { headers: h, signal });
          await verify(tail, written, total - 1);
          for await (const chunk of tail.body) {
            if (written + chunk.length > total) throw new Error('Oversized video.');
            written += chunk.length;
            yield chunk;
          }
          if (written !== total) throw new Error('Incomplete video.');
          return;
        }
        written += block.length;
        yield block;
      }
    }
    res.writeHead(200, {
      'Content-Type': mime, 'Content-Length': total,
      'Cache-Control': 'no-store', 'Accept-Ranges': 'bytes',
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Expose-Headers': 'Content-Length, Content-Range, Accept-Ranges, Content-Disposition',
      'X-Burner-Download': 'parallel', [key]: tag
    });
    await pipeline(Readable.from(ordered(), { objectMode: false }), res, { signal });
    return true;
  } finally {
    pending.abort();
    running--;
  }
}

module.exports = { sendDownload };
