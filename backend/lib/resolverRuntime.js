const fs = require('fs');
const path = require('path');
const vm = require('vm');
const crypto = require('crypto');
const http = require('http');
const https = require('https');
const zlib = require('zlib');
const { URL, URLSearchParams } = require('url');

const LOCAL_RESOLVERS_DIR = path.resolve(__dirname, '..', 'resolvers');
const FALLBACK_RESOLVERS_DIR = path.resolve(__dirname, '..', '..', 'resources', 'assets', 'resolvers');
const DEFAULT_RESOLVERS_DIR = fs.existsSync(path.join(LOCAL_RESOLVERS_DIR, 'manifest.json'))
  ? LOCAL_RESOLVERS_DIR
  : FALLBACK_RESOLVERS_DIR;
const STATE_PATH = path.resolve(__dirname, '..', 'data', 'resolver-state.json');

const DEFAULT_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const PROVIDER_HINTS = {
  moviebox: {
    refHint: 'Subject ID or path (e.g. 12345 or movie/12345)',
    category: 'Movies / TV'
  },
  moviebox_shorttv: {
    refHint: 'ShortTV subject ID',
    category: 'ShortTV'
  },
  flixer: {
    refHint: 'TMDB reference: movie/{id} or tv/{id}',
    category: 'Movies / TV'
  },
  bingr: {
    refHint: 'movie/{id}, tv/{id}, or anime/{id}',
    category: 'Movies / TV / Anime'
  },
  '67movies': {
    refHint: 'TMDB reference: movie/{id} or tv/{id}',
    category: 'Movies / TV'
  },
  reelshort: {
    refHint: 'ReelShort book ID or URL',
    category: 'ShortTV'
  },
  animepahe: {
    refHint: 'AnimePahe URL or slug',
    category: 'Anime'
  },
  youtube: {
    refHint: 'YouTube video ID or watch URL',
    category: 'Video'
  },
  dramika: {
    refHint: 'Dramika URL (https://dramika.com/movie/... or /drama/...)',
    category: 'Drama / TV'
  },
  bollywood: {
    refHint: 'Decoded server URL or base64 server list',
    category: 'Bollywood'
  },
  '9anime': {
    refHint: 'Anikoto watch URL, slug, anime ID, or title',
    category: 'Anime'
  },
  netmirror: {
    refHint: 'NetMirror reference (nf/... or pv/...)',
    category: 'Movies / TV'
  }
};

const sessionQueues = new Map();
const scriptCache = new Map();

function getResolversDir() {
  return process.env.RESOLVERS_DIR ? path.resolve(process.env.RESOLVERS_DIR) : DEFAULT_RESOLVERS_DIR;
}

function readState() {
  try {
    if (!fs.existsSync(STATE_PATH)) {
      return { values: {}, serverStats: {}, revisions: {} };
    }
    const parsed = JSON.parse(fs.readFileSync(STATE_PATH, 'utf8'));
    return {
      values: parsed && typeof parsed.values === 'object' && parsed.values ? parsed.values : {},
      serverStats: parsed && typeof parsed.serverStats === 'object' && parsed.serverStats ? parsed.serverStats : {},
      revisions: parsed && typeof parsed.revisions === 'object' && parsed.revisions ? parsed.revisions : {}
    };
  } catch {
    return { values: {}, serverStats: {}, revisions: {} };
  }
}

function writeState(state) {
  fs.mkdirSync(path.dirname(STATE_PATH), { recursive: true });
  fs.writeFileSync(STATE_PATH, JSON.stringify(state, null, 2), 'utf8');
}

function readManifest() {
  const dir = getResolversDir();
  const manifestPath = path.join(dir, 'manifest.json');
  if (!fs.existsSync(manifestPath)) {
    return { schema_version: 1, manifest_version: 0, channel: 'local', providers: [] };
  }
  const raw = fs.readFileSync(manifestPath, 'utf8');
  return JSON.parse(raw);
}

function inspectScriptExports(filePath) {
  if (!fs.existsSync(filePath)) return { exists: false, sizeBytes: 0, mtimeMs: 0 };
  const stat = fs.statSync(filePath);
  return {
    exists: true,
    sizeBytes: stat.size,
    mtimeMs: stat.mtimeMs
  };
}

function listProviders() {
  const dir = getResolversDir();
  const manifest = readManifest();
  const manifestProviders = Array.isArray(manifest.providers) ? manifest.providers : [];
  const seenIds = new Set();

  const providers = manifestProviders.map((entry) => {
    seenIds.add(entry.id);
    const filename = `${entry.id}.js`;
    const scriptPath = path.join(dir, filename);
    const fileInfo = inspectScriptExports(scriptPath);
    const hint = PROVIDER_HINTS[entry.id] || {};
    return {
      id: entry.id,
      displayName: entry.display_name || entry.id,
      playbackAlias: entry.playback_alias || null,
      version: entry.script_version || '1.0.0',
      enabled: entry.enabled !== false && fileInfo.exists,
      scriptAvailable: fileInfo.exists,
      scriptFile: filename,
      sizeBytes: fileInfo.sizeBytes || entry.size_bytes || 0,
      sha256: entry.sha256 || null,
      minBridgeApi: entry.min_bridge_api || 1,
      maxBridgeApi: entry.max_bridge_api || 14,
      supportsSeasonEpisode: Boolean(entry.supports_season_episode),
      supportsServer: Boolean(entry.supports_server),
      prepareOnStartup: Boolean(entry.prepare_on_startup),
      refHint: hint.refHint || 'Media identifier or URL',
      category: hint.category || 'Media'
    };
  });

  if (fs.existsSync(dir)) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (!entry.isFile() || !entry.name.endsWith('.js')) continue;
      const id = path.basename(entry.name, '.js');
      if (seenIds.has(id)) continue;
      const fileInfo = inspectScriptExports(path.join(dir, entry.name));
      const hint = PROVIDER_HINTS[id] || {};
      providers.push({
        id,
        displayName: id,
        playbackAlias: null,
        version: 'local',
        enabled: fileInfo.exists,
        scriptAvailable: fileInfo.exists,
        scriptFile: entry.name,
        sizeBytes: fileInfo.sizeBytes,
        sha256: null,
        minBridgeApi: 1,
        maxBridgeApi: 14,
        supportsSeasonEpisode: true,
        supportsServer: true,
        prepareOnStartup: false,
        refHint: hint.refHint || 'Media identifier or URL',
        category: hint.category || 'Custom'
      });
    }
  }

  return {
    resolversDir: dir,
    schemaVersion: manifest.schema_version || 1,
    manifestVersion: manifest.manifest_version || 0,
    channel: manifest.channel || 'stable',
    issuedAt: manifest.issued_at || null,
    providers
  };
}

function getCompiledScript(providerId) {
  if (!/^[a-z0-9_-]+$/i.test(String(providerId || ''))) {
    throw new Error('Invalid resolver provider ID');
  }
  const scriptPath = path.join(getResolversDir(), `${providerId}.js`);
  if (!fs.existsSync(scriptPath)) {
    throw new Error(`Resolver script not found for provider "${providerId}"`);
  }
  const stat = fs.statSync(scriptPath);
  const cached = scriptCache.get(scriptPath);
  if (cached && cached.mtimeMs === stat.mtimeMs) {
    return cached.script;
  }
  const code = fs.readFileSync(scriptPath, 'utf8');
  const script = new vm.Script(code, {
    filename: scriptPath,
    importModuleDynamically: vm.constants.USE_MAIN_CONTEXT_DEFAULT_LOADER
  });
  scriptCache.set(scriptPath, { mtimeMs: stat.mtimeMs, script });
  return script;
}

function buildFetchInit(req, providerId = '') {
  const method = String(req?.method || 'GET').toUpperCase();
  const headers = { ...(req?.headers || {}) };
  if (req?.content_type && !Object.keys(headers).some((k) => k.toLowerCase() === 'content-type')) {
    headers['Content-Type'] = String(req.content_type);
  }

  let body;
  if (method !== 'GET' && method !== 'HEAD' && req?.body !== undefined && req?.body !== null && req?.body !== '') {
    body = String(req.body_encoding || '').toLowerCase() === 'base64'
      ? Buffer.from(String(req.body), 'base64')
      : String(req.body);
  }

  const scope = String(req?.scope || '').toLowerCase();
  const manualRedirectProviders = providerId === 'dramika' || providerId === 'youtube' || providerId === 'netmirror';
  const forceManual =
    req?.follow_redirects === false ||
    req?.allowRedirect === false ||
    scope === 'media' ||
    (manualRedirectProviders && req?.follow_redirects !== true && req?.allowRedirect !== true && scope !== 'runtime');

  return {
    method,
    headers,
    body,
    redirect: forceManual ? 'manual' : 'follow'
  };
}

function headersToObject(headers) {
  const result = {};
  if (!headers) return result;
  for (const [key, value] of headers.entries()) {
    result[key] = value;
  }
  return result;
}

function nativeHttpRequest(targetUrl, init, responseType, timeoutMs, redirectsLeft = 5) {
  return new Promise((resolve, reject) => {
    let parsed;
    try {
      parsed = new URL(targetUrl);
    } catch (e) {
      reject(e);
      return;
    }
    const client = parsed.protocol === 'https:' ? https : http;
    const reqHeaders = { ...(init.headers || {}) };
    if (init.body !== undefined && init.body !== null && !Object.keys(reqHeaders).some((k) => k.toLowerCase() === 'content-length')) {
      reqHeaders['Content-Length'] = Buffer.isBuffer(init.body) ? init.body.length : Buffer.byteLength(String(init.body));
    }

    const req = client.request(
      parsed,
      {
        method: init.method || 'GET',
        headers: reqHeaders,
        timeout: timeoutMs
      },
      (res) => {
        const status = res.statusCode || 0;
        const headers = {};
        for (const [k, v] of Object.entries(res.headers || {})) {
          headers[k.toLowerCase()] = Array.isArray(v) ? v.join(', ') : String(v || '');
        }
        if (init.redirect === 'follow' && [301, 302, 303, 307, 308].includes(status) && headers.location && redirectsLeft > 0) {
          res.resume();
          const nextUrl = new URL(headers.location, parsed).href;
          const nextMethod = status === 303 || ((status === 301 || status === 302) && init.method === 'POST') ? 'GET' : init.method;
          const nextInit = nextMethod === 'GET' ? { ...init, method: 'GET', body: undefined } : init;
          nativeHttpRequest(nextUrl, nextInit, responseType, timeoutMs, redirectsLeft - 1).then(resolve, reject);
          return;
        }

        const chunks = [];
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('end', () => {
          let buf = Buffer.concat(chunks);
          const enc = String(headers['content-encoding'] || '').toLowerCase();
          try {
            if (enc.includes('gzip')) buf = zlib.gunzipSync(buf);
            else if (enc.includes('deflate')) buf = zlib.inflateSync(buf);
            else if (enc.includes('br')) buf = zlib.brotliDecompressSync(buf);
          } catch {
            // Keep raw buffer if decompression fails
          }
          const body = responseType === 'base64' ? buf.toString('base64') : buf.toString('utf8');
          const ok = status >= 200 && status < 300;
          resolve({
            ok,
            status,
            body,
            url: parsed.href,
            location: headers.location || '',
            headers,
            bodyEncoding: responseType === 'base64' ? 'base64' : 'text',
            networkError: false,
            error: ok ? '' : `HTTP ${status}`
          });
        });
      }
    );

    req.on('timeout', () => {
      req.destroy(new Error('Resolver request timed out'));
    });
    req.on('error', reject);
    if (init.body !== undefined && init.body !== null) {
      req.write(init.body);
    }
    req.end();
  });
}

function createRequestCapability(defaultTimeoutMs = 20000, providerId = '') {
  return async function requestCapability(req) {
    if (!req || !req.url) {
      throw new Error('Resolver request URL is required');
    }
    const parsedUrl = new URL(String(req.url));
    if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
      throw new Error('Only HTTP/HTTPS URLs are supported');
    }

    const requestedTimeout = Number(req.timeout_milliseconds);
    const timeoutMs = Number.isFinite(requestedTimeout) && requestedTimeout > 0
      ? Math.min(Math.ceil(requestedTimeout), 40000)
      : defaultTimeoutMs;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const init = buildFetchInit(req, providerId);
    const responseType = String(req.response_type || 'text').toLowerCase();

    try {
      init.signal = controller.signal;
      const response = await fetch(parsedUrl.href, init);
      const body = responseType === 'base64'
        ? Buffer.from(await response.arrayBuffer()).toString('base64')
        : await response.text();
      const headers = headersToObject(response.headers);
      return {
        ok: response.ok,
        status: response.status,
        body,
        url: response.url || parsedUrl.href,
        location: headers.location || '',
        headers,
        bodyEncoding: responseType === 'base64' ? 'base64' : 'text',
        networkError: false,
        error: response.ok ? '' : `HTTP ${response.status}`
      };
    } catch (error) {
      if (error && error.name !== 'AbortError') {
        try {
          return await nativeHttpRequest(parsedUrl.href, init, responseType, timeoutMs);
        } catch (fallbackErr) {
          const msg = fallbackErr && fallbackErr.message ? fallbackErr.message : String(fallbackErr);
          throw new Error(msg);
        }
      }
      const message = error && error.name === 'AbortError'
        ? 'Resolver request timed out'
        : error && error.message ? error.message : String(error);
      throw new Error(message);
    } finally {
      clearTimeout(timer);
    }
  };
}

function createRequestStreamCapability(defaultTimeoutMs = 20000, providerId = '') {
  return function requestStreamCapability(req, onChunk) {
    if (typeof onChunk !== 'function') {
      throw new TypeError('A stream callback is required');
    }
    const controller = new AbortController();
    let canceled = false;

    const operation = (async () => {
      const parsedUrl = new URL(String(req?.url || ''));
      const requestedTimeout = Number(req?.timeout_milliseconds);
      const timeoutMs = Number.isFinite(requestedTimeout) && requestedTimeout > 0
        ? Math.min(Math.ceil(requestedTimeout), 40000)
        : defaultTimeoutMs;

      const timer = setTimeout(() => controller.abort(), timeoutMs);
      try {
        const init = buildFetchInit(req, providerId);
        init.signal = controller.signal;
        const response = await fetch(parsedUrl.href, init);
        const headers = headersToObject(response.headers);
        const meta = {
          ok: response.ok,
          status: response.status,
          url: response.url || parsedUrl.href,
          location: headers.location || '',
          headers,
          bodyEncoding: 'text',
          networkError: false,
          error: response.ok ? '' : `HTTP ${response.status}`
        };

        const chunks = [];
        if (response.body && typeof response.body.getReader === 'function') {
          const reader = response.body.getReader();
          const decoder = new TextDecoder('utf-8');
          while (!canceled) {
            const { done, value } = await reader.read();
            if (done) break;
            const textChunk = decoder.decode(value, { stream: true });
            chunks.push(textChunk);
            const decision = await onChunk(textChunk, { ...meta, body: textChunk });
            if (decision === false) {
              canceled = true;
              controller.abort();
              break;
            }
          }
          const tail = decoder.decode();
          if (tail && !canceled) {
            chunks.push(tail);
            await onChunk(tail, { ...meta, body: tail });
          }
        } else {
          const text = await response.text();
          chunks.push(text);
          await onChunk(text, { ...meta, body: text });
        }

        return { ...meta, body: chunks.join('') };
      } catch (error) {
        if (canceled) {
          const abortErr = new Error('Resolver stream canceled');
          abortErr.name = 'AbortError';
          throw abortErr;
        }
        throw new Error(error && error.message ? error.message : String(error));
      } finally {
        clearTimeout(timer);
      }
    })();

    operation.cancel = () => {
      canceled = true;
      controller.abort();
    };
    return operation;
  };
}

function createMediaInspector(requestCapability) {
  const mediaRedirectStatusCodes = new Set([301, 302, 303, 307, 308]);
  const maxRedirects = 5;

  const headerValue = (headers, requestedName) => {
    const normalized = requestedName.toLowerCase();
    const match = Object.keys(headers || {}).find((name) => name.toLowerCase() === normalized);
    return match ? String(headers[match]) : '';
  };

  const firstMediaReference = (body) =>
    String(body || '')
      .split(/\r?\n/)
      .map((line) => line.trim())
      .find((line) => line && !line.startsWith('#')) || '';

  const absoluteMediaUrl = (reference, baseUrl) => {
    try {
      return new URL(reference, baseUrl).href;
    } catch {
      return '';
    }
  };

  const positiveIntOrNull = (value) => {
    const num = Number(value);
    return Number.isInteger(num) && num > 0 ? num : null;
  };

  const responseTotalSizeBytes = (response) => {
    const contentRange = headerValue(response.headers, 'content-range');
    const match = contentRange.match(/\/(\d+)\s*$/);
    const rangedTotal = match ? positiveIntOrNull(match[1]) : null;
    if (rangedTotal != null) return rangedTotal;
    if (Number(response.status || 0) === 206) return null;
    return positiveIntOrNull(headerValue(response.headers, 'content-length'));
  };

  const requestWithRedirects = async (request) => {
    let current = { ...request, scope: 'media' };
    const visited = new Set([absoluteMediaUrl(current.url, current.url)]);
    for (let count = 0; count <= maxRedirects; count += 1) {
      const response = await requestCapability(current);
      const status = Number(response.status || 0);
      if (!mediaRedirectStatusCodes.has(status) || !response.location) {
        return response;
      }
      if (count === maxRedirects) {
        return { ...response, ok: false, error: 'Media redirect limit exceeded' };
      }
      const nextUrl = absoluteMediaUrl(response.location, response.url || current.url);
      if (!nextUrl || visited.has(nextUrl)) {
        return { ...response, ok: false, error: 'Media redirect invalid or cyclic' };
      }
      visited.add(nextUrl);
      const nextMethod = status === 303 && current.method !== 'HEAD'
        ? 'GET'
        : (status === 301 || status === 302) && current.method === 'POST'
          ? 'GET'
          : current.method;
      current = { ...current, method: nextMethod, url: nextUrl };
      if (nextMethod === 'GET') delete current.body;
    }
    return { ok: false, status: 0, error: 'Media redirect limit exceeded' };
  };

  const validateSegment = async (url, headers) => {
    const ranged = await requestWithRedirects({
      method: 'GET',
      url,
      headers: { ...(headers || {}), Accept: 'video/mp2t,video/mp4,application/octet-stream,*/*', Range: 'bytes=0-4095' },
      response_type: 'base64'
    });
    if (ranged.ok && String(ranged.body || '').length > 0) {
      return { playable: true, sizeBytes: responseTotalSizeBytes(ranged) };
    }
    const full = await requestWithRedirects({
      method: 'GET',
      url,
      headers: { ...(headers || {}), Accept: 'video/mp2t,video/mp4,application/octet-stream,*/*' },
      response_type: 'base64'
    });
    return {
      playable: full.ok && String(full.body || '').length > 0,
      sizeBytes: responseTotalSizeBytes(full)
    };
  };

  const validateHlsPlaylist = async (response, body, headers) => {
    let mediaPlaylistBody = body;
    let mediaPlaylistUrl = response.url;
    if (body.includes('#EXT-X-STREAM-INF')) {
      const variantRef = firstMediaReference(body);
      const variantUrl = absoluteMediaUrl(variantRef, response.url);
      if (!variantUrl) return { playable: false, mediaPlaylistBody: '', segmentSizeBytes: null };
      const variantRes = await requestWithRedirects({
        method: 'GET',
        url: variantUrl,
        headers: { ...(headers || {}), Accept: 'application/vnd.apple.mpegurl,*/*' },
        response_type: 'text'
      });
      if (!variantRes.ok || !String(variantRes.body || '').includes('#EXTM3U')) {
        return { playable: false, mediaPlaylistBody: '', segmentSizeBytes: null };
      }
      mediaPlaylistBody = String(variantRes.body || '');
      mediaPlaylistUrl = variantRes.url;
    }
    const segRef = firstMediaReference(mediaPlaylistBody);
    const segUrl = absoluteMediaUrl(segRef, mediaPlaylistUrl);
    const segValidation = segUrl
      ? await validateSegment(segUrl, headers)
      : { playable: false, sizeBytes: null };
    return {
      playable: segValidation.playable,
      mediaPlaylistBody,
      segmentSizeBytes: segValidation.sizeBytes
    };
  };

  const hlsQualityBitrates = (body) => {
    const out = {};
    for (const line of String(body || '').split(/\r?\n/)) {
      if (!line.includes('#EXT-X-STREAM-INF')) continue;
      const hMatch = line.match(/RESOLUTION=\d+x(\d+)/i);
      const bMatch = line.match(/(?:AVERAGE-)?BANDWIDTH=(\d+)/i);
      const height = hMatch ? positiveIntOrNull(hMatch[1]) : null;
      const bitrate = bMatch ? positiveIntOrNull(bMatch[1]) : null;
      if (height != null && bitrate != null) {
        out[String(height)] = Math.max(out[String(height)] || 0, bitrate);
      }
    }
    return out;
  };

  const hlsDurationSeconds = (body) => {
    const durations = Array.from(String(body || '').matchAll(/#EXTINF:([\d.]+)/gi))
      .map((m) => Number(m[1]))
      .filter((d) => Number.isFinite(d) && d > 0);
    if (!durations.length) return null;
    const total = durations.reduce((a, b) => a + b, 0);
    return total > 0 ? Math.ceil(total) : null;
  };

  return async function inspectMediaSource(source) {
    let response = await requestWithRedirects({
      method: 'GET',
      url: source.url,
      headers: {
        ...(source.headers || {}),
        Accept: 'application/vnd.apple.mpegurl,application/dash+xml,video/mp4,*/*',
        Range: 'bytes=0-65535'
      },
      response_type: 'text'
    });
    if (!response.ok) return { playable: false };
    const contentType = headerValue(response.headers, 'content-type').toLowerCase();
    let body = String(response.body || '');
    const normalized = body.toLowerCase();
    let format = contentType.includes('mpegurl') || body.includes('#EXTM3U')
      ? 'hls'
      : contentType.includes('dash+xml') || normalized.includes('<mpd')
        ? 'dash'
        : contentType.includes('video/mp4') || body.slice(0, 32).includes('ftyp')
          ? 'mp4'
          : '';

    if (
      format === 'hls' &&
      (Number(response.status || 0) === 206 || headerValue(response.headers, 'content-range').length > 0)
    ) {
      const fullRes = await requestWithRedirects({
        method: 'GET',
        url: response.url,
        headers: { ...(source.headers || {}), Accept: 'application/vnd.apple.mpegurl,*/*' },
        response_type: 'text'
      });
      if (fullRes.ok && String(fullRes.body || '').includes('#EXTM3U')) {
        response = fullRes;
        body = String(fullRes.body || '');
      }
    }

    const qualityBitrates = format === 'hls' ? hlsQualityBitrates(body) : {};
    const qualityHeights = Object.keys(qualityBitrates)
      .map(Number)
      .filter((h) => Number.isInteger(h) && h > 0)
      .sort((a, b) => a - b);
    const bitrates = Object.values(qualityBitrates).filter((b) => Number.isInteger(b) && b > 0);
    const codecMatch = body.match(/CODECS="([^"]+)"/i);
    const hlsValidation = format === 'hls'
      ? await validateHlsPlaylist(response, body, source.headers || {})
      : { playable: Boolean(format), mediaPlaylistBody: '', segmentSizeBytes: null };
    const durationSeconds = format === 'hls' ? hlsDurationSeconds(hlsValidation.mediaPlaylistBody) : null;
    const qualitySizeBytes = durationSeconds != null
      ? Object.fromEntries(
          Object.entries(qualityBitrates).map(([k, bps]) => [k, Math.round((bps * durationSeconds) / 8)])
        )
      : {};
    const estimatedSizes = Object.values(qualitySizeBytes);
    const sizeBytes = format === 'mp4'
      ? responseTotalSizeBytes(response)
      : estimatedSizes.length
        ? Math.max(...estimatedSizes)
        : null;

    return {
      format,
      playable: hlsValidation.playable,
      qualityHeight: qualityHeights.length ? Math.max(...qualityHeights) : null,
      qualityHeights,
      bitrate: bitrates.length ? Math.max(...bitrates) : null,
      sizeBytes,
      durationSeconds,
      qualitySizeBytes,
      codecs: codecMatch ? codecMatch[1].split(',').map((c) => c.trim()) : []
    };
  };
}

function createCapabilities(providerId, logs, partialResults) {
  const requestCapability = createRequestCapability(20000, providerId);
  const requestStreamCapability = createRequestStreamCapability(20000, providerId);
  const inspectMediaSource = createMediaInspector(requestCapability);

  return {
    bridgeApiVersion: 14,
    supportsSeparateAudio: true,
    serverRequestTimeoutMilliseconds: 20000,
    bridgeCapabilities: Object.freeze({
      flixCloudMediaDecoding: true,
      sessionCoordination: true,
      authenticatedBinaryEnvelope: false,
      sharedSubdomainSession: false,
      httpMethods: Object.freeze(['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS']),
      requestBodyEncodings: Object.freeze(['text', 'base64']),
      responseBodyEncodings: Object.freeze(['text', 'base64']),
      maximumRequestBodyBytes: 2097152,
      maximumResponseBodyBytes: Number.POSITIVE_INFINITY,
      maximumTimeoutMilliseconds: 40000,
      secureRandomMaximumBytes: 256
    }),
    log(message) {
      logs.push(String(message));
    },
    emitResult(result) {
      if (result && typeof result === 'object') {
        partialResults.push(result);
      }
    },
    wait(milliseconds) {
      return new Promise((resolve) => setTimeout(resolve, Math.max(0, Number(milliseconds) || 0)));
    },
    secureRandomBytes(byteCount) {
      const count = Number(byteCount);
      if (!Number.isInteger(count) || count < 1 || count > 256) {
        throw new Error('Secure random byte count is invalid');
      }
      return crypto.randomBytes(count).toString('base64');
    },
    playbackCacheRevision(address) {
      const state = readState();
      return String(state.revisions[String(address)] || '0');
    },
    readPersistentValue(key) {
      const state = readState();
      const val = state.values[String(key)];
      return val === undefined ? null : String(val);
    },
    writePersistentValue(key, value) {
      const state = readState();
      state.values[String(key)] = value == null ? '' : String(value);
      writeState(state);
    },
    compareAndSetPersistentValue(key, expectedValue, value) {
      const state = readState();
      const current = state.values[String(key)] === undefined ? null : String(state.values[String(key)]);
      const expected = expectedValue == null ? null : String(expectedValue);
      if (current !== expected) return false;
      state.values[String(key)] = value == null ? '' : String(value);
      writeState(state);
      return true;
    },
    async withSessionLock(operation) {
      const prev = sessionQueues.get(providerId) || Promise.resolve();
      let release;
      const next = new Promise((resolve) => {
        release = resolve;
      });
      sessionQueues.set(providerId, prev.then(() => next));
      await prev;
      try {
        return await operation();
      } finally {
        release();
      }
    },
    request: requestCapability,
    cronetRequest: requestCapability,
    requestStream: requestStreamCapability,
    inspectMediaSource,
    async rankServers(provider, servers) {
      if (!Array.isArray(servers)) return [];
      const state = readState();
      const stats = state.serverStats[String(provider)] || {};
      return servers.slice().sort((a, b) => {
        const sa = stats[String(a)] || { successes: 0, failures: 0, avgLatencyMs: 5000 };
        const sb = stats[String(b)] || { successes: 0, failures: 0, avgLatencyMs: 5000 };
        const scoreA = sa.successes - sa.failures * 2 - sa.avgLatencyMs / 10000;
        const scoreB = sb.successes - sb.failures * 2 - sb.avgLatencyMs / 10000;
        return scoreB - scoreA;
      });
    },
    async recordServerResult(result) {
      if (!result || typeof result !== 'object') return;
      const provider = String(result.provider || providerId);
      const server = String(result.server || '').trim();
      if (!server) return;
      const state = readState();
      if (!state.serverStats[provider]) state.serverStats[provider] = {};
      const entry = state.serverStats[provider][server] || { successes: 0, failures: 0, avgLatencyMs: 0 };
      if (result.successful) entry.successes += 1;
      else entry.failures += 1;
      const elapsed = Number(result.elapsedMilliseconds);
      if (Number.isFinite(elapsed) && elapsed > 0) {
        entry.avgLatencyMs = entry.avgLatencyMs
          ? Math.round((entry.avgLatencyMs + elapsed) / 2)
          : Math.round(elapsed);
      }
      entry.updatedAt = new Date().toISOString();
      state.serverStats[provider][server] = entry;
      writeState(state);
    },
    async assessCdnHosts(mediaHosts) {
      const list = Array.isArray(mediaHosts) ? mediaHosts.slice(0, 32) : [];
      return list.map((host) => ({
        host: String(host || '').toLowerCase(),
        reachable: true,
        latency_ms: null
      }));
    },
    websiteSession() {
      return {
        key: '',
        enabled: false,
        cacheScope: 'web-anon',
        navigationRulesSupported: false
      };
    }
  };
}

function loadPluginInSandbox(providerId) {
  const script = getCompiledScript(providerId);
  if (providerId === 'flixer') {
    const prevPlugin = globalThis.resolverPlugin;
    const prevNav = globalThis.navigator;
    try {
      if (!globalThis.navigator) {
        Object.defineProperty(globalThis, 'navigator', {
          value: { userAgent: DEFAULT_USER_AGENT },
          configurable: true
        });
      }
      script.runInThisContext();
      const plugin = globalThis.resolverPlugin;
      if (!plugin || typeof plugin.resolve !== 'function') {
        throw new Error(`Resolver "${providerId}" did not export globalThis.resolverPlugin`);
      }
      return plugin;
    } finally {
      globalThis.resolverPlugin = prevPlugin;
      if (prevNav === undefined) {
        try { delete globalThis.navigator; } catch {}
      }
    }
  }
  const sandbox = {
    URL,
    URLSearchParams,
    TextEncoder,
    TextDecoder,
    atob: (b64) => Buffer.from(String(b64), 'base64').toString('binary'),
    btoa: (bin) => Buffer.from(String(bin), 'binary').toString('base64'),
    fetch,
    Headers,
    Request,
    Response,
    Blob,
    AbortController,
    AbortSignal,
    DecompressionStream: globalThis.DecompressionStream,
    CompressionStream: globalThis.CompressionStream,
    crypto: crypto.webcrypto,
    WebAssembly: globalThis.WebAssembly,
    performance: globalThis.performance,
    navigator: { userAgent: DEFAULT_USER_AGENT },
    console,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    queueMicrotask
  };
  sandbox.globalThis = sandbox;
  sandbox.self = sandbox;

  const context = vm.createContext(sandbox);
  script.runInContext(context);

  if (!sandbox.resolverPlugin || typeof sandbox.resolverPlugin.resolve !== 'function') {
    throw new Error(`Resolver "${providerId}" did not export globalThis.resolverPlugin`);
  }
  return sandbox.resolverPlugin;
}

function normalizeInput(body) {
  const input = {
    ref: String(body.ref || '').trim(),
    purpose: body.purpose === 'download' ? 'download' : 'playback'
  };
  if (body.season != null && body.season !== '') {
    const s = Number(body.season);
    if (Number.isInteger(s) && s > 0) input.season = s;
  }
  if (body.episode != null && body.episode !== '') {
    const ep = Number(body.episode);
    if (Number.isInteger(ep) && ep > 0) input.episode = ep;
  }
  if (body.selected_server) input.selected_server = String(body.selected_server).trim();
  if (body.preferred_height) {
    const h = Number(body.preferred_height);
    if (Number.isInteger(h) && h > 0) input.preferred_height = h;
  }
  if (body.title) input.title = String(body.title).trim();
  if (body.lang) input.lang = String(body.lang).trim();
  if (body.detailPath) input.detailPath = String(body.detailPath).trim();
  if (Array.isArray(body.excluded_servers)) input.excluded_servers = body.excluded_servers;
  if (Array.isArray(body.excluded_media_hosts)) input.excluded_media_hosts = body.excluded_media_hosts;
  return input;
}

async function resolveMedia(params) {
  const providerId = String(params?.provider || '').trim().toLowerCase();
  if (!providerId) throw new Error('Resolver provider is required');
  const input = normalizeInput(params);
  if (!input.ref && !input.detailPath) {
    throw new Error('Media reference (ref) is required');
  }

  const plugin = loadPluginInSandbox(providerId);
  const logs = [];
  const partialResults = [];
  const capabilities = createCapabilities(providerId, logs, partialResults);

  const run = async () => plugin.resolve(input, capabilities);
  const result = plugin.sessionCoordination !== true
    ? await capabilities.withSessionLock(run)
    : await run();

  return {
    ...(result || {}),
    logs: Array.isArray(result?.logs) && result.logs.length ? result.logs : logs
  };
}

async function listProviderServers(params) {
  const providerId = String(params?.provider || '').trim().toLowerCase();
  if (!providerId) throw new Error('Resolver provider is required');
  const input = normalizeInput(params);
  const plugin = loadPluginInSandbox(providerId);
  if (typeof plugin.listServers !== 'function') {
    return {
      provider: providerId,
      servers: [],
      supported: false
    };
  }
  const logs = [];
  const capabilities = createCapabilities(providerId, logs, []);
  const res = await plugin.listServers(input, capabilities);
  return {
    provider: providerId,
    supported: true,
    servers: Array.isArray(res?.servers) ? res.servers : []
  };
}

async function prepareProviderSession(params) {
  const providerId = String(params?.provider || '').trim().toLowerCase();
  if (!providerId) throw new Error('Resolver provider is required');
  const plugin = loadPluginInSandbox(providerId);
  if (typeof plugin.prepareSession !== 'function') {
    return {
      provider: providerId,
      ready: true,
      supported: false
    };
  }
  const logs = [];
  const capabilities = createCapabilities(providerId, logs, []);
  const res = await plugin.prepareSession({}, capabilities);
  return {
    ...(res || {}),
    provider: providerId,
    supported: true,
    logs
  };
}

module.exports = {
  getResolversDir,
  listProviders,
  resolveMedia,
  listProviderServers,
  prepareProviderSession
};
