const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { Readable } = require('stream');
const { URL } = require('url');
const { INITIAL_CATALOG } = require('./data/catalogSeed');
const resolverRuntime = require('./lib/resolverRuntime');
const movieboxCatalog = require('./lib/movieboxCatalog');
const providerCatalog = require('./lib/providerCatalog');
const { sendDownload } = require('./lib/fileDownload');

const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || '0.0.0.0';
const CORS_ORIGIN = process.env.CORS_ORIGIN || '*';

function getCorsHeaders(req) {
  const reqOrigin = req?.headers?.origin;
  let allowOrigin = '*';
  if (CORS_ORIGIN !== '*') {
    const allowed = CORS_ORIGIN.split(',').map((s) => s.trim()).filter(Boolean);
    allowOrigin = reqOrigin && allowed.includes(reqOrigin) ? reqOrigin : allowed[0] || '*';
  }
  return {
    'Access-Control-Allow-Origin': allowOrigin,
    'Access-Control-Allow-Methods': 'GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Range, X-Filename, Authorization',
    'Access-Control-Expose-Headers': 'Content-Length, Content-Range, Accept-Ranges, Content-Disposition, ETag, Last-Modified'
  };
}

const ROOT_DIR = __dirname;
const PUBLIC_DIR = path.join(ROOT_DIR, 'public');
const DATA_DIR = path.join(ROOT_DIR, 'data');
const MEDIA_DIR = path.join(ROOT_DIR, 'media');
const SUBTITLES_DIR = path.join(MEDIA_DIR, 'subtitles');
const DB_PATH = path.join(DATA_DIR, 'db.json');

const VIDEO_EXTS = new Set(['.mp4', '.webm', '.mkv', '.mov', '.m4v']);
const SUBTITLE_EXTS = new Set(['.vtt', '.srt']);

const PROXY_TTL_MS = 2 * 60 * 60 * 1000;
const MAX_PROXY_SESSIONS = 500;
const proxySessions = new Map();

function pruneProxySessions() {
  const now = Date.now();
  for (const [token, session] of proxySessions.entries()) {
    if (now - session.createdAt > PROXY_TTL_MS) {
      proxySessions.delete(token);
    }
  }
  while (proxySessions.size > MAX_PROXY_SESSIONS) {
    const oldestKey = proxySessions.keys().next().value;
    if (!oldestKey) break;
    proxySessions.delete(oldestKey);
  }
}

const RESOLVE_CACHE_TTL_MS = 5 * 60 * 1000;
const resolveCache = new Map();

function getResolveCacheKey(body = {}) {
  return [
    String(body.provider || '').toLowerCase(),
    String(body.ref || body.detailPath || '').trim(),
    Number(body.season || 0) || 0,
    Number(body.episode || 0) || 0,
    String(body.selected_server || '').toLowerCase(),
    Number(body.preferred_height || 0) || 0
  ].join('|');
}

function getCachedResolve(key) {
  const entry = resolveCache.get(key);
  if (!entry) return null;
  if (Date.now() - entry.cachedAt > RESOLVE_CACHE_TTL_MS) {
    resolveCache.delete(key);
    return null;
  }
  return entry.payload;
}

function setCachedResolve(key, payload) {
  if (!payload || !Array.isArray(payload.streams) || payload.streams.length === 0) return payload;
  if (resolveCache.size >= 300) {
    const oldest = resolveCache.keys().next().value;
    if (oldest) resolveCache.delete(oldest);
  }
  resolveCache.set(key, { payload, cachedAt: Date.now() });
  return payload;
}

function attachFreshProxyUrls(streams) {
  return (Array.isArray(streams) ? streams : []).map((stream) => {
    if (!stream || !isSafeMediaUrl(stream.url)) return stream;
    const proxyUrl = registerProxySession(stream.url, stream.headers, stream.type, stream.downloadable);
    return { ...stream, proxyUrl };
  });
}

function registerProxySession(streamUrl, headers, streamType = '', downloadable = true) {
  pruneProxySessions();
  const token = crypto.randomBytes(12).toString('hex');
  proxySessions.set(token, {
    rootUrl: streamUrl,
    videoDownload: downloadable !== false && /^(mp4|webm|mov|mkv|m4v)$/i.test(streamType),
    headers: headers && typeof headers === 'object' ? { ...headers } : {},
    createdAt: Date.now()
  });
  const formatParam = streamType ? `&format=${encodeURIComponent(String(streamType).toLowerCase())}` : '';
  return `/api/resolvers/proxy?token=${encodeURIComponent(token)}${formatParam}`;
}

function isDisallowedProxyHost(hostname) {
  const host = String(hostname || '').toLowerCase();
  return (
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host === '::1' ||
    host === '0.0.0.0' ||
    host.endsWith('.local') ||
    /^10\./.test(host) ||
    /^192\.168\./.test(host) ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(host) ||
    /^169\.254\./.test(host)
  );
}

function getRequestPublicOrigin(req) {
  const host = String(req?.headers?.['x-forwarded-host'] || req?.headers?.host || '').split(',')[0].trim();
  if (!host) return '';
  const protoHeader = String(req?.headers?.['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase();
  const proto = protoHeader || (host.startsWith('localhost') || host.startsWith('127.0.0.1') ? 'http' : 'https');
  return `${proto}://${host}`;
}

const upstreamHostReachability = new Map();

async function checkDirectStreamPlayable(stream) {
  if (!stream || !isSafeMediaUrl(stream.url)) return false;
  const typeLower = String(stream.type || '').toLowerCase();
  if (typeLower === 'hls' || typeLower === 'dash' || /\.(?:m3u8|mpd)(?:\?|$)/i.test(stream.url)) {
    return true;
  }
  let hostname = '';
  try {
    hostname = new URL(stream.url).hostname.toLowerCase();
  } catch {
    return false;
  }
  const cached = upstreamHostReachability.get(hostname);
  if (cached && Date.now() - cached.checkedAt < 5 * 60 * 1000) {
    return cached.ok;
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3500);
  try {
    const headers = { Range: 'bytes=0-0' };
    for (const [k, v] of Object.entries(stream.headers || {})) {
      if (v != null && String(v).trim() !== '') headers[k] = String(v);
    }
    const res = await fetch(stream.url, { method: 'GET', headers, redirect: 'follow', signal: controller.signal });
    res.body?.cancel?.().catch(() => {});
    const ok = res.status < 400;
    upstreamHostReachability.set(hostname, { ok, checkedAt: Date.now() });
    return ok;
  } catch {
    return true;
  } finally {
    clearTimeout(timer);
  }
}

async function filterPlayableStreams(streams) {
  if (!Array.isArray(streams) || !streams.length) return [];
  const checks = await Promise.all(streams.map((s) => checkDirectStreamPlayable(s)));
  return streams.filter((_s, idx) => checks[idx]);
}

function rewriteHlsPlaylist(playlistText, baseUrl, token, publicOrigin = '') {
  const toProxyUrl = (rawRef) => {
    try {
      const abs = new URL(rawRef, baseUrl).href;
      return `${publicOrigin}/api/resolvers/proxy?token=${encodeURIComponent(token)}&target=${encodeURIComponent(abs)}`;
    } catch {
      return rawRef;
    }
  };

  return String(playlistText || '')
    .split(/\r?\n/)
    .map((line) => {
      const trimmed = line.trim();
      if (!trimmed) return line;
      if (trimmed.startsWith('#')) {
        return line.replace(/URI="([^"]+)"/gi, (_m, uri) => `URI="${toProxyUrl(uri)}"`);
      }
      return toProxyUrl(trimmed);
    })
    .join('\n');
}

function rewriteDashManifest(mpdText, baseUrl, token, publicOrigin = '') {
  const toProxyBase = (rawRef) => {
    try {
      const abs = new URL(rawRef.trim(), baseUrl).href;
      const b64 = Buffer.from(abs, 'utf8').toString('base64url');
      return `${publicOrigin}/api/resolvers/proxy-base/${encodeURIComponent(token)}/${b64}/`;
    } catch {
      return rawRef;
    }
  };
  let rewritten = String(mpdText || '').replace(/<BaseURL>([^<]+)<\/BaseURL>/gi, (_m, ref) => {
    return `<BaseURL>${toProxyBase(ref)}</BaseURL>`;
  });
  if (!/<BaseURL>/i.test(rewritten)) {
    const dirBase = toProxyBase('./');
    rewritten = rewritten.replace(/(<MPD\b[^>]*>)/i, `$1\n\t<BaseURL>${dirBase}</BaseURL>`);
  }
  return rewritten;
}

async function handleResolverProxy(req, res, urlObj, overrideToken = '', overrideTarget = '') {
  pruneProxySessions();
  const token = overrideToken || urlObj.searchParams.get('token') || '';
  const session = proxySessions.get(token);
  if (!session) {
    sendJson(res, 404, { error: 'Proxy stream session expired or not found' });
    return;
  }

  const targetParam = overrideTarget || urlObj.searchParams.get('target');
  const fetchUrl = targetParam ? targetParam : session.rootUrl;
  let parsedTarget;
  try {
    parsedTarget = new URL(fetchUrl);
  } catch {
    sendJson(res, 400, { error: 'Invalid target URL' });
    return;
  }
  if (!['http:', 'https:'].includes(parsedTarget.protocol) || isDisallowedProxyHost(parsedTarget.hostname)) {
    sendJson(res, 403, { error: 'Target host is not permitted' });
    return;
  }

  const upstreamHeaders = {};
  for (const [k, v] of Object.entries(session.headers || {})) {
    if (v !== undefined && v !== null && String(v).trim() !== '') {
      upstreamHeaders[k] = String(v);
    }
  }
  if (req.headers.range) {
    upstreamHeaders.Range = req.headers.range;
  }

  const controller = new AbortController();
  let connectTimer;
  res.once('close', () => controller.abort());

  try {
    if (session.videoDownload && !targetParam && !req.headers.range && urlObj.searchParams.get('download') === '1') {
      const sent = await sendDownload(parsedTarget.href, upstreamHeaders, res, controller.signal);
      if (sent || controller.signal.aborted) return;
    }
    connectTimer = setTimeout(() => controller.abort(), 30000);
    const upstreamRes = await fetch(parsedTarget.href, {
      method: 'GET',
      headers: upstreamHeaders,
      redirect: 'follow',
      signal: controller.signal
    });
    clearTimeout(connectTimer);

    const finalUrl = upstreamRes.url || parsedTarget.href;
    const contentType = String(upstreamRes.headers.get('content-type') || '').toLowerCase();
    const isHls =
      contentType.includes('mpegurl') ||
      finalUrl.toLowerCase().includes('.m3u8') ||
      parsedTarget.pathname.toLowerCase().endsWith('.m3u8');

    if (isHls) {
      const text = await upstreamRes.text();
      if (!upstreamRes.ok) {
        res.writeHead(upstreamRes.status, {
          'Content-Type': contentType || 'text/plain; charset=utf-8',
          'Access-Control-Allow-Origin': '*'
        });
        res.end(text);
        return;
      }
      const publicOrigin = getRequestPublicOrigin(req);
      const rewritten = text.includes('#EXTM3U') ? rewriteHlsPlaylist(text, finalUrl, token, publicOrigin) : text;
      res.writeHead(200, {
        'Content-Type': 'application/vnd.apple.mpegurl; charset=utf-8',
        'Content-Length': Buffer.byteLength(rewritten),
        'Cache-Control': 'no-store',
        'Access-Control-Allow-Origin': '*'
      });
      res.end(rewritten);
      return;
    }

    const isDash =
      contentType.includes('dash+xml') ||
      finalUrl.toLowerCase().includes('.mpd') ||
      parsedTarget.pathname.toLowerCase().endsWith('.mpd');

    if (isDash) {
      const text = await upstreamRes.text();
      if (!upstreamRes.ok) {
        res.writeHead(upstreamRes.status, {
          'Content-Type': contentType || 'text/plain; charset=utf-8',
          'Access-Control-Allow-Origin': '*'
        });
        res.end(text);
        return;
      }
      const publicOrigin = getRequestPublicOrigin(req);
      const rewritten = text.includes('<MPD') ? rewriteDashManifest(text, finalUrl, token, publicOrigin) : text;
      res.writeHead(200, {
        'Content-Type': 'application/dash+xml; charset=utf-8',
        'Content-Length': Buffer.byteLength(rewritten),
        'Cache-Control': 'no-store',
        'Access-Control-Allow-Origin': '*'
      });
      res.end(rewritten);
      return;
    }

    const outHeaders = {
      'Content-Type': upstreamRes.headers.get('content-type') || 'application/octet-stream',
      'Cache-Control': 'no-store',
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Expose-Headers': 'Content-Length, Content-Range, Accept-Ranges, Content-Disposition'
    };
    for (const h of ['content-length', 'content-range', 'accept-ranges']) {
      const val = upstreamRes.headers.get(h);
      if (val) outHeaders[h] = val;
    }

    res.writeHead(upstreamRes.status, outHeaders);
    if (!upstreamRes.body) {
      res.end();
      return;
    }
    const readable = Readable.fromWeb(upstreamRes.body);
    readable.on('error', () => {
      if (!res.writableEnded) res.destroy();
    });
    readable.pipe(res);
  } catch (err) {
    clearTimeout(connectTimer);
    if (res.destroyed) return;
    if (res.headersSent) res.destroy();
    else {
      sendJson(res, 502, { error: `Proxy fetch failed: ${err.message}` });
    }
  }
}

function normalizeResolverBinding(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const provider = String(raw.provider || '').trim().toLowerCase();
  const ref = String(raw.ref || '').trim();
  if (!provider || !ref) return null;
  const binding = { provider, ref };
  if (Number.isInteger(Number(raw.season)) && Number(raw.season) > 0) {
    binding.season = Number(raw.season);
  }
  if (Number.isInteger(Number(raw.episode)) && Number(raw.episode) > 0) {
    binding.episode = Number(raw.episode);
  }
  if (raw.selected_server) {
    binding.selected_server = String(raw.selected_server).trim();
  }
  if (raw.autoRefresh === true) {
    binding.autoRefresh = true;
  }
  return binding;
}

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.vtt': 'text/vtt; charset=utf-8',
  '.srt': 'text/plain; charset=utf-8',
  '.m3u8': 'application/vnd.apple.mpegurl; charset=utf-8',
  '.ts': 'video/mp2t',
  '.mp4': 'video/mp4',
  '.m4v': 'video/mp4',
  '.webm': 'video/webm',
  '.mkv': 'video/x-matroska',
  '.mov': 'video/quicktime'
};

/** Ensure required directories and persistent database exist. */
function ensureStorage() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.mkdirSync(MEDIA_DIR, { recursive: true });
  fs.mkdirSync(SUBTITLES_DIR, { recursive: true });

  if (!fs.existsSync(DB_PATH)) {
    const initialDb = {
      catalog: INITIAL_CATALOG,
      watchlist: ['tears-of-steel', 'blender-chronicles'],
      history: [],
      downloads: []
    };
    fs.writeFileSync(DB_PATH, JSON.stringify(initialDb, null, 2), 'utf8');
  }
}

function readDb() {
  ensureStorage();
  try {
    const raw = fs.readFileSync(DB_PATH, 'utf8');
    const parsed = JSON.parse(raw);
    return {
      catalog: Array.isArray(parsed.catalog) ? parsed.catalog : INITIAL_CATALOG,
      watchlist: Array.isArray(parsed.watchlist) ? parsed.watchlist : [],
      history: Array.isArray(parsed.history) ? parsed.history : [],
      downloads: Array.isArray(parsed.downloads) ? parsed.downloads : [],
      savedMeta: parsed.savedMeta && typeof parsed.savedMeta === 'object' ? parsed.savedMeta : {}
    };
  } catch {
    return { catalog: INITIAL_CATALOG, watchlist: [], history: [], downloads: [], savedMeta: {} };
  }
}

function writeDb(db) {
  fs.writeFileSync(DB_PATH, JSON.stringify(db, null, 2), 'utf8');
}

/** Scan web/media for local video files not yet explicitly registered in catalog. */
function getLocalMediaFiles() {
  ensureStorage();
  const entries = fs.readdirSync(MEDIA_DIR, { withFileTypes: true });
  return entries
    .filter((entry) => entry.isFile() && VIDEO_EXTS.has(path.extname(entry.name).toLowerCase()))
    .map((entry) => {
      const fullPath = path.join(MEDIA_DIR, entry.name);
      const stat = fs.statSync(fullPath);
      return {
        filename: entry.name,
        size: stat.size,
        updatedAt: stat.mtime.toISOString(),
        streamUrl: `/api/stream/file?name=${encodeURIComponent(entry.name)}`
      };
    });
}

function getMergedCatalog(db) {
  const localFiles = getLocalMediaFiles();
  const knownUrls = new Set();
  for (const item of db.catalog) {
    if (item.streamUrl) knownUrls.add(item.streamUrl);
    for (const season of item.seasons || []) {
      for (const ep of season.episodes || []) {
        if (ep.streamUrl) knownUrls.add(ep.streamUrl);
      }
    }
  }

  const autoLocalItems = localFiles
    .filter((f) => !knownUrls.has(f.streamUrl))
    .map((f) => {
      const base = path.basename(f.filename, path.extname(f.filename));
      const cleanTitle = base.replace(/[_-]+/g, ' ').trim();
      const id = `local-${base.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;
      return {
        id,
        title: cleanTitle || f.filename,
        type: 'movie',
        category: 'Local',
        genres: ['Local File'],
        year: new Date(f.updatedAt).getFullYear(),
        rating: 'LOCAL',
        duration: formatBytes(f.size),
        featured: false,
        accent: '#10b981',
        poster: `/assets/posters/${encodeURIComponent(id)}.svg`,
        backdrop: `/assets/posters/${encodeURIComponent(id)}-wide.svg`,
        description: `Local media file stored in web/media/${f.filename}. Streamed directly with HTTP byte-range seeking.`,
        streamUrl: f.streamUrl,
        isLocal: true,
        seasons: []
      };
    });

  return [...autoLocalItems, ...db.catalog];
}

function formatBytes(bytes) {
  if (!bytes || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  const idx = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  return `${(bytes / 1024 ** idx).toFixed(1)} ${units[idx]}`;
}

function sendJson(res, statusCode, data, req = null) {
  const payload = JSON.stringify(data);
  res.writeHead(statusCode, {
    ...getCorsHeaders(req),
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(payload),
    'Cache-Control': 'no-store'
  });
  res.end(payload);
}

function readJsonBody(req, maxBytes = 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > maxBytes) {
        reject(new Error('Request payload too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        const text = Buffer.concat(chunks).toString('utf8');
        resolve(text ? JSON.parse(text) : {});
      } catch {
        reject(new Error('Invalid JSON body'));
      }
    });
    req.on('error', reject);
  });
}

function escapeXml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/** Generate clean dark-themed SVG artwork for posters and hero backdrops. */
function renderPosterSvg(item, isWide) {
  const title = escapeXml(item?.title || 'Burner');
  const badge = escapeXml(item?.type === 'series' ? 'SERIES' : (item?.category || 'MOVIE').toUpperCase());
  const accent = /^#[0-9a-fA-F]{6}$/.test(item?.accent || '') ? item.accent : '#e50914';
  const year = escapeXml(item?.year || '');
  const genres = escapeXml((item?.genres || []).slice(0, 2).join(' • '));

  if (isWide) {
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 600">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#0b0d12"/>
      <stop offset="55%" stop-color="#141926"/>
      <stop offset="100%" stop-color="${accent}" stop-opacity="0.35"/>
    </linearGradient>
    <radialGradient id="glow" cx="75%" cy="35%" r="55%">
      <stop offset="0%" stop-color="${accent}" stop-opacity="0.45"/>
      <stop offset="100%" stop-color="#0b0d12" stop-opacity="0"/>
    </radialGradient>
  </defs>
  <rect width="1200" height="600" fill="url(#bg)"/>
  <rect width="1200" height="600" fill="url(#glow)"/>
  <circle cx="930" cy="240" r="190" fill="none" stroke="${accent}" stroke-opacity="0.22" stroke-width="2"/>
  <circle cx="930" cy="240" r="120" fill="none" stroke="#ffffff" stroke-opacity="0.08" stroke-width="1.5"/>
  <text x="930" y="255" text-anchor="middle" fill="#ffffff" fill-opacity="0.07" font-family="Segoe UI, Arial, sans-serif" font-size="140" font-weight="800">${escapeXml(title.slice(0, 2).toUpperCase())}</text>
</svg>`;
  }

  const lines = wrapText(item?.title || 'Burner', 14).slice(0, 3);
  const titleSvg = lines
    .map(
      (line, idx) =>
        `<text x="28" y="${265 + idx * 34}" fill="#f8fafc" font-family="Segoe UI, Arial, sans-serif" font-size="26" font-weight="700">${escapeXml(line)}</text>`
    )
    .join('\n  ');

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 460">
  <defs>
    <linearGradient id="pbg" x1="0" y1="0" x2="0.8" y2="1">
      <stop offset="0%" stop-color="#151924"/>
      <stop offset="60%" stop-color="#0e1118"/>
      <stop offset="100%" stop-color="${accent}" stop-opacity="0.38"/>
    </linearGradient>
    <radialGradient id="pglow" cx="80%" cy="18%" r="60%">
      <stop offset="0%" stop-color="${accent}" stop-opacity="0.48"/>
      <stop offset="100%" stop-color="#0e1118" stop-opacity="0"/>
    </radialGradient>
  </defs>
  <rect width="320" height="460" rx="16" fill="url(#pbg)"/>
  <rect width="320" height="460" rx="16" fill="url(#pglow)"/>
  <rect x="28" y="28" width="84" height="26" rx="13" fill="${accent}" fill-opacity="0.22" stroke="${accent}" stroke-opacity="0.6"/>
  <text x="70" y="45" text-anchor="middle" fill="#ffffff" font-family="Segoe UI, Arial, sans-serif" font-size="11" font-weight="700" letter-spacing="1">${badge}</text>
  <circle cx="160" cy="148" r="56" fill="#ffffff" fill-opacity="0.04" stroke="${accent}" stroke-opacity="0.35" stroke-width="2"/>
  <polygon points="150,130 182,148 150,166" fill="#ffffff" fill-opacity="0.78"/>
  ${titleSvg}
  <text x="28" y="405" fill="#94a3b8" font-family="Segoe UI, Arial, sans-serif" font-size="13">${genres}</text>
  <text x="28" y="428" fill="#cbd5e1" font-family="Segoe UI, Arial, sans-serif" font-size="13" font-weight="600">${year}</text>
</svg>`;
}

function wrapText(text, maxChars) {
  const words = String(text).split(/\s+/);
  const lines = [];
  let current = '';
  for (const word of words) {
    if ((current + ' ' + word).trim().length <= maxChars) {
      current = (current + ' ' + word).trim();
    } else {
      if (current) lines.push(current);
      current = word;
    }
  }
  if (current) lines.push(current);
  return lines;
}

/** Stream local video file with full HTTP 206 Partial Content Range support. */
function handleStreamFile(req, res, urlObj) {
  const name = urlObj.searchParams.get('name');
  if (!name) {
    sendJson(res, 400, { error: 'Missing file name parameter' });
    return;
  }

  const safeName = path.basename(name);
  const filePath = path.join(MEDIA_DIR, safeName);
  if (!filePath.startsWith(MEDIA_DIR) || !fs.existsSync(filePath)) {
    sendJson(res, 404, { error: 'Media file not found' });
    return;
  }

  const stat = fs.statSync(filePath);
  const fileSize = stat.size;
  const ext = path.extname(safeName).toLowerCase();
  const contentType = MIME_TYPES[ext] || 'application/octet-stream';
  const range = req.headers.range;

  if (range) {
    const match = /bytes=(\d+)-(\d*)/.exec(range);
    if (!match) {
      res.writeHead(416, { 'Content-Range': `bytes */${fileSize}` });
      res.end();
      return;
    }
    const start = parseInt(match[1], 10);
    const end = match[2] ? Math.min(parseInt(match[2], 10), fileSize - 1) : Math.min(start + 2 * 1024 * 1024 - 1, fileSize - 1);

    if (start >= fileSize || end < start) {
      res.writeHead(416, { 'Content-Range': `bytes */${fileSize}` });
      res.end();
      return;
    }

    res.writeHead(206, {
      ...getCorsHeaders(req),
      'Content-Range': `bytes ${start}-${end}/${fileSize}`,
      'Accept-Ranges': 'bytes',
      'Content-Length': end - start + 1,
      'Content-Type': contentType
    });
    fs.createReadStream(filePath, { start, end }).pipe(res);
  } else {
    res.writeHead(200, {
      ...getCorsHeaders(req),
      'Content-Length': fileSize,
      'Content-Type': contentType,
      'Accept-Ranges': 'bytes'
    });
    fs.createReadStream(filePath, { highWaterMark: 512 * 1024 }).pipe(res);
  }
}

/** Handle raw binary file upload into web/media/. */
function handleUpload(req, res) {
  const rawName = req.headers['x-filename'];
  if (!rawName || typeof rawName !== 'string') {
    sendJson(res, 400, { error: 'Missing X-Filename header' });
    return;
  }

  const safeName = path.basename(decodeURIComponent(rawName)).replace(/[^a-zA-Z0-9._ -]/g, '_');
  const ext = path.extname(safeName).toLowerCase();
  if (!VIDEO_EXTS.has(ext)) {
    sendJson(res, 400, { error: 'Unsupported video format. Use .mp4, .webm, .mkv, .mov, or .m4v' });
    return;
  }

  ensureStorage();
  const destPath = path.join(MEDIA_DIR, safeName);
  const writeStream = fs.createWriteStream(destPath);
  let totalBytes = 0;

  req.on('data', (chunk) => {
    totalBytes += chunk.length;
  });

  req.pipe(writeStream);

  writeStream.on('finish', () => {
    sendJson(res, 201, {
      filename: safeName,
      size: totalBytes,
      streamUrl: `/api/stream/file?name=${encodeURIComponent(safeName)}`
    });
  });

  writeStream.on('error', (err) => {
    sendJson(res, 500, { error: `Upload failed: ${err.message}` });
  });
}

/** Convert SRT subtitle text to WebVTT format for browser <track> playback. */
function srtToVtt(srtText) {
  const normalized = String(srtText || '')
    .replace(/^\uFEFF/, '')
    .replace(/\r\n?/g, '\n')
    .replace(/(\d{2}:\d{2}:\d{2}),(\d{3})/g, '$1.$2');
  return `WEBVTT\n\n${normalized}`;
}

/** Handle raw subtitle upload (.vtt or .srt) into web/media/subtitles/. */
function handleSubtitleUpload(req, res) {
  const rawName = req.headers['x-filename'];
  if (!rawName || typeof rawName !== 'string') {
    sendJson(res, 400, { error: 'Missing X-Filename header' });
    return;
  }

  const safeName = path.basename(decodeURIComponent(rawName)).replace(/[^a-zA-Z0-9._ -]/g, '_');
  const ext = path.extname(safeName).toLowerCase();
  if (!SUBTITLE_EXTS.has(ext)) {
    sendJson(res, 400, { error: 'Unsupported subtitle format. Use .vtt or .srt' });
    return;
  }

  ensureStorage();
  const maxSubBytes = 5 * 1024 * 1024;
  let size = 0;
  const chunks = [];

  req.on('data', (chunk) => {
    size += chunk.length;
    if (size > maxSubBytes) {
      req.destroy();
      if (!res.headersSent) sendJson(res, 413, { error: 'Subtitle file too large (max 5 MB)' });
      return;
    }
    chunks.push(chunk);
  });

  req.on('end', () => {
    if (res.headersSent) return;
    const destPath = path.join(SUBTITLES_DIR, safeName);
    fs.writeFileSync(destPath, Buffer.concat(chunks));
    sendJson(res, 201, {
      filename: safeName,
      subtitleUrl: `/api/subtitles?name=${encodeURIComponent(safeName)}`
    });
  });

  req.on('error', (err) => {
    if (!res.headersSent) sendJson(res, 500, { error: `Subtitle upload failed: ${err.message}` });
  });
}

function handleServeSubtitle(req, res, urlObj) {
  const name = urlObj.searchParams.get('name');
  if (!name) {
    sendJson(res, 400, { error: 'Missing subtitle name parameter' });
    return;
  }
  const safeName = path.basename(name);
  const filePath = path.join(SUBTITLES_DIR, safeName);
  if (!filePath.startsWith(SUBTITLES_DIR) || !fs.existsSync(filePath)) {
    sendJson(res, 404, { error: 'Subtitle file not found' });
    return;
  }
  const raw = fs.readFileSync(filePath, 'utf8');
  const ext = path.extname(safeName).toLowerCase();
  const vtt = ext === '.srt' ? srtToVtt(raw) : raw;
  res.writeHead(200, {
    ...getCorsHeaders(req),
    'Content-Type': 'text/vtt; charset=utf-8',
    'Content-Length': Buffer.byteLength(vtt),
    'Cache-Control': 'no-store'
  });
  res.end(vtt);
}

function isSafeMediaUrl(value) {
  const trimmed = String(value || '').trim();
  if (!trimmed) return false;
  if (trimmed.startsWith('/')) return true;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

function normalizeSources(sources, fallbackUrl) {
  const list = Array.isArray(sources)
    ? sources
        .filter((s) => s && isSafeMediaUrl(s.url))
        .map((s) => ({
          label: String(s.label || 'Default').trim() || 'Default',
          url: String(s.url).trim()
        }))
    : [];
  if (list.length === 0 && isSafeMediaUrl(fallbackUrl)) {
    list.push({ label: 'Primary', url: String(fallbackUrl).trim() });
  }
  return list;
}

function serveStatic(req, res, pathname) {
  if (pathname.startsWith('/assets/posters/')) {
    const file = decodeURIComponent(pathname.replace('/assets/posters/', ''));
    const isWide = file.endsWith('-wide.svg');
    const id = file.replace(/-wide\.svg$/, '').replace(/\.svg$/, '');
    const db = readDb();
    const allItems = getMergedCatalog(db);
    const item = allItems.find((entry) => entry.id === id) || { id, title: id, category: 'Movie' };
    const svg = renderPosterSvg(item, isWide);
    res.writeHead(200, {
      ...getCorsHeaders(req),
      'Content-Type': 'image/svg+xml; charset=utf-8',
      'Cache-Control': 'no-store'
    });
    res.end(svg);
    return;
  }

  if (!fs.existsSync(path.join(PUBLIC_DIR, 'index.html'))) {
    if (pathname === '/' || pathname === '/health') {
      sendJson(res, 200, {
        status: 'ok',
        service: 'Burner Backend API',
        health: '/api/health'
      }, req);
      return;
    }
    sendJson(res, 404, { error: `Route not found: ${pathname}` }, req);
    return;
  }

  const target = pathname === '/' ? '/index.html' : pathname;
  const normalized = path.normalize(target).replace(/^(\.\.[/\\])+/, '');
  const filePath = path.join(PUBLIC_DIR, normalized);

  if (!filePath.startsWith(PUBLIC_DIR) || !fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not found');
    return;
  }

  const ext = path.extname(filePath).toLowerCase();
  res.writeHead(200, {
    'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
    'Cache-Control': 'no-store'
  });
  fs.createReadStream(filePath).pipe(res);
}

async function handleApi(req, res, urlObj) {
  const { pathname, searchParams } = urlObj;
  const method = req.method || 'GET';

  if (method === 'GET' && pathname === '/api/health') {
    const db = readDb();
    const catalog = getMergedCatalog(db);
    const resolverMeta = resolverRuntime.listProviders();
    sendJson(res, 200, {
      status: 'ok',
      app: 'Burner Web',
      totalItems: catalog.length,
      localMediaCount: getLocalMediaFiles().length,
      resolverCount: resolverMeta.providers.filter((p) => p.enabled).length,
      resolversDir: resolverMeta.resolversDir
    });
    return;
  }

  if (method === 'GET' && pathname === '/api/resolvers') {
    sendJson(res, 200, resolverRuntime.listProviders());
    return;
  }

  if (method === 'GET' && pathname === '/api/resolvers/proxy') {
    await handleResolverProxy(req, res, urlObj);
    return;
  }

  if (method === 'GET' && pathname.startsWith('/api/resolvers/proxy-base/')) {
    const rest = pathname.slice('/api/resolvers/proxy-base/'.length);
    const parts = rest.split('/');
    const token = decodeURIComponent(parts.shift() || '');
    const b64 = parts.shift() || '';
    const rel = parts.join('/');
    let absTarget = '';
    try {
      const baseHref = Buffer.from(b64, 'base64url').toString('utf8');
      absTarget = rel ? new URL(rel + (urlObj.search || ''), baseHref).href : baseHref;
    } catch {
      sendJson(res, 400, { error: 'Invalid proxy base target' });
      return;
    }
    await handleResolverProxy(req, res, urlObj, token, absTarget);
    return;
  }

  if (method === 'POST' && pathname === '/api/resolvers/hd-streams') {
    const body = await readJsonBody(req);
    try {
      const result = await providerCatalog.resolveHdCompanionStreams({
        title: body.title,
        type: body.type,
        year: body.year,
        season: body.season,
        episode: body.episode,
        resolveMedia: (input) => resolverRuntime.resolveMedia(input)
      });
      const rawStreams = Array.isArray(result.streams) ? result.streams : [];
      const playableStreams = await filterPlayableStreams(rawStreams);
      if (playableStreams.length === 0 && (providerId === 'moviebox' || providerId === 'moviebox_shorttv')) {
        throw new Error('Upstream MovieBox CDN unavailable from server IP');
      }
      const streams = (playableStreams.length ? playableStreams : rawStreams)
        .map((stream) => {
          if (!stream || !isSafeMediaUrl(stream.url)) return stream;
          const proxyUrl = registerProxySession(stream.url, stream.headers, stream.type, stream.downloadable);
          return { ...stream, proxyUrl };
        });
      sendJson(res, 200, { ...result, streams });
    } catch (err) {
      sendJson(res, 200, { streams: [], error: err.message || 'HD fallback failed' });
    }
    return;
  }

  if (method === 'POST' && pathname === '/api/resolvers/servers') {
    const body = await readJsonBody(req);
    try {
      const result = await resolverRuntime.listProviderServers(body);
      sendJson(res, 200, result);
    } catch (err) {
      sendJson(res, 400, { error: err.message || 'Failed to list resolver servers' });
    }
    return;
  }

  if (method === 'POST' && pathname === '/api/resolvers/prepare') {
    const body = await readJsonBody(req);
    try {
      const result = await resolverRuntime.prepareProviderSession(body);
      sendJson(res, 200, result);
    } catch (err) {
      sendJson(res, 400, { error: err.message || 'Failed to prepare resolver session' });
    }
    return;
  }

  if (method === 'POST' && pathname === '/api/resolvers/resolve') {
    const body = await readJsonBody(req);
    const providerId = String(body.provider || '').toLowerCase();
    const resolveKey = getResolveCacheKey(body);
    const cachedResolve = getCachedResolve(resolveKey);
    if (cachedResolve) {
      sendJson(res, 200, {
        ...cachedResolve,
        cached: true,
        streams: attachFreshProxyUrls(cachedResolve.rawStreams || cachedResolve.streams)
      });
      return;
    }
    try {
      let result = null;
      if (providerId === '67movies' && !body.selected_server) {
        const tryFast = async (input, defaultQuality, serverTag, timeoutMs = 15000) => {
          try {
            const r = await Promise.race([
              resolverRuntime.resolveMedia(input),
              new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), timeoutMs))
            ]);
            return (r?.streams || [])
              .filter((s) => s && s.url)
              .map((s) => ({
                ...s,
                quality: !s.quality || /^auto$/i.test(String(s.quality).trim()) ? defaultQuality : s.quality,
                server: serverTag || s.server
              }));
          } catch {
            return [];
          }
        };

        const mbTask = (async () => {
          let matchTitle = String(body.title || '').trim();
          if (!matchTitle && /^tv\/\d+$/.test(String(body.ref || ''))) {
            try {
              const det = await providerCatalog.getItemDetails(`tmdb-tv-${String(body.ref).split('/')[1]}`);
              matchTitle = det?.title || '';
            } catch {}
          }
          if (!matchTitle) return [];
          try {
            const cleanTitle = matchTitle.replace(/\[[^\]]*\]/g, ' ').replace(/\([^)]*\)/g, ' ').trim();
            const search = await movieboxCatalog.searchCatalog(cleanTitle, 1);
            const wantedType = String(body.ref || '').startsWith('tv/') ? 'series' : 'movie';
            const hit = search.items.find((x) => x.type === wantedType) || search.items[0];
            if (!hit?.resolver) return [];
            const resMb = await Promise.race([
              resolverRuntime.resolveMedia({
                ...hit.resolver,
                ...(wantedType === 'series'
                  ? { season: Math.max(1, Number(body.season) || 1), episode: Math.max(1, Number(body.episode) || 1) }
                  : {})
              }),
              new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 4500))
            ]);
            const tag = String(hit.title || '').match(/\[([a-zA-Z -]{2,28})\](?:\s*(?:S\d|Season\s*\d).*)?\s*$/i)?.[1]?.trim() || '';
            return (resMb?.streams || [])
              .filter((s) => s && s.url)
              .map((s) => ({
                ...s,
                ...(tag && !s.audioLanguage ? { audioLanguage: tag } : {})
              }));
          } catch {
            return [];
          }
        })();

        const [mbStreams, vidlinkStreams, cinezoStreams, embed2Streams] = await Promise.all([
          mbTask,
          tryFast({ ...body, selected_server: 'vidlinkpro' }, '480p', 'vidlinkpro HD', 12000).then((list) =>
            list.map((s) => ({
              ...s,
              codecs:
                Array.isArray(s.codecs) && s.codecs.length
                  ? s.codecs
                  : /h265|hevc|hev1/i.test(String(s.url || ''))
                    ? ['h265']
                    : [],
              companion: true
            }))
          ),
          tryFast({ ...body, selected_server: 'cinezo' }, '1080p', 'cinezo HD', 12000).then((list) =>
            list.map((s) => ({
              ...s,
              codecs:
                Array.isArray(s.codecs) && s.codecs.length
                  ? s.codecs
                  : /h265|hevc|hev1/i.test(String(s.url || ''))
                    ? ['h265']
                    : [],
              companion: true
            }))
          ),
          tryFast({ ...body, selected_server: '2embed' }, '720p', '2embed HD', 2500).then((list) =>
            list.map((s) => ({ ...s, companion: true }))
          )
        ]);
        const fastCombined = [...mbStreams, ...vidlinkStreams, ...cinezoStreams, ...embed2Streams];
        if (fastCombined.length > 0) {
          result = { provider: '67movies', streams: fastCombined, mode: 'fast_netflix_hd' };
        }
      }

      if (!result) {
        result = await resolverRuntime.resolveMedia(body);
      }
      if (
        providerId === 'moviebox_shorttv' &&
        (!Array.isArray(result.streams) || result.streams.length === 0)
      ) {
        result = await resolverRuntime.resolveMedia({ ...body, provider: 'moviebox' }).catch(() => result);
      }
      const rawStreams = Array.isArray(result.streams) ? result.streams : [];
      const playableStreams = await filterPlayableStreams(rawStreams);
      if (playableStreams.length === 0 && (providerId === 'moviebox' || providerId === 'moviebox_shorttv')) {
        throw new Error('Upstream MovieBox CDN unavailable from server IP');
      }
      const finalRaw = playableStreams.length ? playableStreams : rawStreams;
      const streams = attachFreshProxyUrls(finalRaw);
      const outPayload = { ...result, streams };
      setCachedResolve(resolveKey, { ...result, rawStreams: finalRaw, streams });
      sendJson(res, 200, outPayload);
    } catch (err) {
      if (String(body.provider || '').toLowerCase() === 'moviebox_shorttv') {
        try {
          const fallback = await resolverRuntime.resolveMedia({ ...body, provider: 'moviebox' });
          const streams = Array.isArray(fallback.streams)
            ? fallback.streams.map((stream) => {
                if (!stream || !isSafeMediaUrl(stream.url)) return stream;
                const proxyUrl = registerProxySession(stream.url, stream.headers, stream.type, stream.downloadable);
                return { ...stream, proxyUrl };
              })
            : [];
          sendJson(res, 200, { ...fallback, streams });
          return;
        } catch {
          // Fall through to HD companion fallback
        }
      }
      if (providerId === 'moviebox' || providerId === 'moviebox_shorttv') {
        try {
          let title = String(body.title || '').trim();
          let mediaType = Number(body.season) > 0 ? 'series' : String(body.type || '').toLowerCase() === 'series' ? 'series' : 'movie';
          let year = body.year || null;
          if (!title && body.ref) {
            const db = readDb();
            const saved = db.savedMeta?.[`mb-${body.ref}`] || getMergedCatalog(db).find((entry) => entry.id === `mb-${body.ref}`);
            if (saved?.title) {
              title = saved.title;
              if (saved.type) mediaType = saved.type;
              if (saved.year) year = saved.year;
            } else {
              const det = await movieboxCatalog.getItemDetails(body.ref).catch(() => null);
              if (det?.title) {
                title = det.title;
                if (det.type) mediaType = det.type;
                if (det.year) year = det.year;
              }
            }
          }
          if (title) {
            const hd = await providerCatalog.resolveHdCompanionStreams({
              title,
              type: mediaType,
              year,
              season: Math.max(1, Number(body.season) || 1),
              episode: Math.max(1, Number(body.episode) || 1),
              resolveMedia: (input) => resolverRuntime.resolveMedia(input)
            });
            if (Array.isArray(hd?.streams) && hd.streams.length > 0) {
              const streams = attachFreshProxyUrls(hd.streams);
              const outPayload = {
                provider: '67movies',
                title: hd.tmdbTitle || title,
                mode: 'hd_fallback',
                streams
              };
              setCachedResolve(resolveKey, { ...outPayload, rawStreams: hd.streams });
              sendJson(res, 200, outPayload);
              return;
            }
          }
        } catch {
          // Fall through to original error
        }
      }
      sendJson(res, 400, { error: err.message || 'Resolver execution failed' });
    }
    return;
  }

  if (method === 'GET' && pathname === '/api/stream/file') {
    handleStreamFile(req, res, urlObj);
    return;
  }

  if (method === 'POST' && pathname === '/api/upload') {
    handleUpload(req, res);
    return;
  }

  if (method === 'POST' && pathname === '/api/upload-subtitle') {
    handleSubtitleUpload(req, res);
    return;
  }

  if (method === 'GET' && pathname === '/api/subtitles') {
    handleServeSubtitle(req, res, urlObj);
    return;
  }

  if (method === 'GET' && pathname === '/api/media-files') {
    sendJson(res, 200, { files: getLocalMediaFiles() });
    return;
  }

  if (method === 'GET' && pathname === '/api/apk/trending-search') {
    try {
      const data = await movieboxCatalog.getSearchRank();
      sendJson(res, 200, data);
    } catch (err) {
      try {
        const fallback = await providerCatalog.getTmdbSearchRank();
        sendJson(res, 200, fallback);
      } catch {
        sendJson(res, 502, { error: err.message || 'Failed to load trending searches' });
      }
    }
    return;
  }

  if (method === 'GET' && pathname === '/api/apk/rankings') {
    try {
      const tabId = Number(searchParams.get('tabId')) || 2;
      const categoryType = searchParams.get('categoryType') || '';
      const page = Math.max(1, Number(searchParams.get('page')) || 1);
      const data = await movieboxCatalog.getRankingList(tabId, categoryType, page);
      sendJson(res, 200, data);
    } catch (err) {
      try {
        const tabId = Number(searchParams.get('tabId')) || 2;
        const categoryType = searchParams.get('categoryType') || '';
        const page = Math.max(1, Number(searchParams.get('page')) || 1);
        const fallback = await providerCatalog.getTmdbRankings(tabId, categoryType, page);
        sendJson(res, 200, fallback);
      } catch {
        sendJson(res, 502, { error: err.message || 'Failed to load rankings' });
      }
    }
    return;
  }

  if (method === 'GET' && pathname === '/api/apk/filters') {
    try {
      const tabId = Number(searchParams.get('tabId')) || 2;
      const data = await movieboxCatalog.getFilterOptions(tabId);
      sendJson(res, 200, data);
    } catch {
      const tabId = Number(searchParams.get('tabId')) || 2;
      sendJson(res, 200, providerCatalog.getTmdbFilterOptions(tabId));
    }
    return;
  }

  if (method === 'GET' && pathname === '/api/apk/daily-rec') {
    try {
      const page = Math.max(1, Number(searchParams.get('page')) || 1);
      const data = await movieboxCatalog.getDailyRec(page);
      sendJson(res, 200, data);
    } catch (err) {
      try {
        const page = Math.max(1, Number(searchParams.get('page')) || 1);
        const fallback = await providerCatalog.getTmdbCatalog('DailyPicks', '', page, '67movies');
        sendJson(res, 200, fallback);
      } catch {
        sendJson(res, 502, { error: err.message || 'Failed to load daily recommendations' });
      }
    }
    return;
  }

  if (method === 'GET' && pathname.startsWith('/api/apk/staff/')) {
    try {
      const staffId = decodeURIComponent(pathname.replace('/api/apk/staff/', ''));
      const data = await movieboxCatalog.getStaffSubjects(staffId);
      sendJson(res, 200, data);
    } catch (err) {
      sendJson(res, 400, { error: err.message || 'Failed to load cast filmography' });
    }
    return;
  }

  if (method === 'GET' && pathname === '/api/apk/captions') {
    try {
      const subjectId = searchParams.get('subjectId') || '';
      const streamId = searchParams.get('streamId') || '';
      const data = await movieboxCatalog.getStreamCaptions(subjectId, streamId);
      const captions = (data.captions || []).map((c) => ({
        ...c,
        proxyUrl: `/api/apk/subtitle-proxy?url=${encodeURIComponent(c.url)}`
      }));
      sendJson(res, 200, { captions });
    } catch (err) {
      sendJson(res, 400, { error: err.message || 'Failed to load subtitles' });
    }
    return;
  }

  if (method === 'GET' && pathname === '/api/apk/subtitle-proxy') {
    const rawUrl = searchParams.get('url') || '';
    let parsed;
    try {
      parsed = new URL(rawUrl);
    } catch {
      sendJson(res, 400, { error: 'Invalid subtitle URL' });
      return;
    }
    if (!['http:', 'https:'].includes(parsed.protocol) || isDisallowedProxyHost(parsed.hostname)) {
      sendJson(res, 403, { error: 'Subtitle host is not permitted' });
      return;
    }
    try {
      const upstream = await fetch(parsed.href, { redirect: 'follow' });
      if (!upstream.ok) {
        sendJson(res, upstream.status, { error: `Subtitle fetch failed (${upstream.status})` });
        return;
      }
      const rawText = await upstream.text();
      const vtt = /^\s*WEBVTT/i.test(rawText) ? rawText : srtToVtt(rawText);
      res.writeHead(200, {
        'Content-Type': 'text/vtt; charset=utf-8',
        'Content-Length': Buffer.byteLength(vtt),
        'Cache-Control': 'no-store',
        'Access-Control-Allow-Origin': '*'
      });
      res.end(vtt);
    } catch (err) {
      sendJson(res, 502, { error: `Subtitle proxy failed: ${err.message}` });
    }
    return;
  }

  if (method === 'GET' && pathname === '/api/catalog') {
    const db = readDb();
    const tab = (searchParams.get('tab') || '').trim();
    const tabLower = tab.toLowerCase();
    const q = (searchParams.get('q') || '').trim();
    const qLower = q.toLowerCase();
    const type = (searchParams.get('type') || '').trim().toLowerCase();
    const page = Math.max(1, Number(searchParams.get('page')) || 1);
    const requestedSource = (searchParams.get('source') || 'moviebox').trim().toLowerCase();
    const genre = (searchParams.get('genre') || '').trim();
    const country = (searchParams.get('country') || '').trim();
    const year = (searchParams.get('year') || '').trim();
    const sort = (searchParams.get('sort') || '').trim();
    const classify = (searchParams.get('classify') || '').trim();
    const hasFilter = Boolean(genre || country || year || sort || classify);

    const localOnlyTabs = new Set(['local', 'mylist', 'downloads']);
    const isLiveEligible = !localOnlyTabs.has(tabLower) && requestedSource !== 'local';

    let items = [];
    let catalogSource = 'local';

    if (isLiveEligible) {
      try {
        let liveResult;
        const isHomeTrending = (!tab || tabLower === 'home') && !searchParams.get('category') && !type;
        if (requestedSource === 'moviebox' && !q && hasFilter) {
          const channelId = tabLower === 'series' || tabLower === 'tv' ? 2 : 1;
          liveResult = await movieboxCatalog
            .filterCatalog({ channelId, genre, country, year, sort, classify, page })
            .catch(() => providerCatalog.filterTmdbCatalog({ tab: tab || 'Movies', genre, country, year, sort, page }));
        } else if (requestedSource === 'moviebox' && !q && tabLower === 'dailypicks') {
          liveResult = await movieboxCatalog
            .getDailyRec(page)
            .catch(() => providerCatalog.getTmdbCatalog('DailyPicks', '', page, '67movies'));
        } else if (requestedSource === 'moviebox' && !q && isHomeTrending) {
          const [netflixRes, mbHomeRes] = await Promise.all([
            providerCatalog.getNetflixSeriesCatalog(page).catch(() => ({ items: [] })),
            movieboxCatalog.getTabCatalog('Home', page).catch(() => ({ items: [] }))
          ]);
          const combinedHome = [];
          const seenHomeIds = new Set();
          const seenHomeKeys = new Set();
          const pushHome = (it) => {
            if (!it || !it.id || seenHomeIds.has(it.id)) return;
            const tKey = `${it.type}:${String(it.title || '').toLowerCase().replace(/\[[^\]]*\]|\([^)]*\)/g, '').replace(/\s+/g, ' ').trim()}`;
            if (seenHomeKeys.has(tKey)) return;
            seenHomeIds.add(it.id);
            seenHomeKeys.add(tKey);
            combinedHome.push(it);
          };
          for (const it of netflixRes.items || []) pushHome(it);
          for (const it of mbHomeRes.items || []) pushHome(it);
          if (combinedHome.length < 40) {
            const extraTmdb = await providerCatalog.getTmdbCatalog('Home', '', page, '67movies').catch(() => ({ items: [] }));
            for (const it of extraTmdb.items || []) pushHome(it);
          }
          liveResult = { items: combinedHome };
        } else {
          liveResult = await providerCatalog
            .getProviderCatalog(requestedSource, tab || 'Home', q, page)
            .catch(async (err) => {
              if (requestedSource === 'moviebox' || requestedSource === 'moviebox_shorttv') {
                return providerCatalog.getTmdbCatalog(tab || 'Home', q, page, '67movies');
              }
              throw err;
            });
          if (
            (requestedSource === 'moviebox' || requestedSource === 'moviebox_shorttv') &&
            (!Array.isArray(liveResult?.items) || liveResult.items.length === 0)
          ) {
            liveResult = await providerCatalog.getTmdbCatalog(tab || 'Home', q, page, '67movies');
          } else if (
            requestedSource === 'moviebox' &&
            !q &&
            ['series', 'tv', 'movies', 'movie', 'hindi', 'indian'].includes(tabLower) &&
            liveResult.items.length < 40
          ) {
            const extra = await providerCatalog.getTmdbCatalog(tab || 'Home', '', page, '67movies').catch(() => ({ items: [] }));
            const seenTitles = new Set(liveResult.items.map((it) => String(it.title || '').toLowerCase().trim()));
            for (const item of extra.items || []) {
              const key = String(item.title || '').toLowerCase().trim();
              if (key && !seenTitles.has(key)) {
                seenTitles.add(key);
                liveResult.items.push(item);
              }
            }
          }
        }
        const liveItems = Array.isArray(liveResult.items) ? liveResult.items : [];
        const customAndLocal = getMergedCatalog(db).filter((item) => item.isCustom || item.isLocal);
        const matchingCustom = qLower
          ? customAndLocal.filter((item) =>
              `${item.title} ${item.category} ${(item.genres || []).join(' ')} ${item.description}`.toLowerCase().includes(qLower)
            )
          : requestedSource === 'moviebox'
            ? customAndLocal.filter((item) => {
                if (!tab || tabLower === 'home') return true;
                if (tabLower === 'movies' || tabLower === 'movie') return item.type === 'movie' || item.category.toLowerCase() === 'movie';
                if (tabLower === 'series' || tabLower === 'tv') return item.type === 'series' || item.category.toLowerCase() === 'tv';
                return item.category.toLowerCase() === tabLower;
              })
            : [];

        const merged = [...matchingCustom];
        const seenIds = new Set(merged.map((i) => i.id));
        for (const item of liveItems) {
          if (!seenIds.has(item.id)) {
            seenIds.add(item.id);
            merged.push(item);
          }
        }
        items = merged;
        catalogSource = requestedSource;
      } catch (err) {
        console.warn(`Provider "${requestedSource}" catalog unavailable, falling back to local catalog:`, err.message);
      }
    }

    if (catalogSource === 'local') {
      const mergedLocal = getMergedCatalog(db);
      const savedMetaList = Object.values(db.savedMeta || {});
      const seenIds = new Set(mergedLocal.map((i) => i.id));
      items = [...mergedLocal];
      for (const sm of savedMetaList) {
        if (sm && sm.id && !seenIds.has(sm.id)) {
          seenIds.add(sm.id);
          items.push(sm);
        }
      }

      if (tab && tabLower !== 'home' && tabLower !== 'mylist' && tabLower !== 'downloads') {
        if (tabLower === 'movies' || tabLower === 'movie') {
          items = items.filter((item) => item.type === 'movie' || item.category.toLowerCase() === 'movie');
        } else if (tabLower === 'series' || tabLower === 'tv') {
          items = items.filter((item) => item.type === 'series' || item.category.toLowerCase() === 'tv');
        } else {
          items = items.filter((item) => item.category.toLowerCase() === tabLower);
        }
      }

      if (qLower) {
        items = items.filter((item) => {
          const hay = `${item.title} ${item.category} ${(item.genres || []).join(' ')} ${item.description}`.toLowerCase();
          return hay.includes(qLower);
        });
      }
    }

    if (type) {
      items = items.filter((item) => item.type === type);
    }

    sendJson(res, 200, {
      items,
      source: catalogSource,
      watchlist: db.watchlist,
      history: db.history,
      downloads: db.downloads
    });
    return;
  }

  if (method === 'GET' && pathname === '/api/items/dubs') {
    const id = String(searchParams.get('id') || '').trim();
    const titleParam = String(searchParams.get('title') || '').trim();
    const typeParam = String(searchParams.get('type') || 'movie').trim().toLowerCase();
    try {
      if (id.startsWith('mb-')) {
        const det = await movieboxCatalog.getItemDetails(id);
        sendJson(res, 200, { dubs: det?.dubs || [] });
        return;
      }
      let title = titleParam;
      let type = typeParam;
      if (!title && id.startsWith('tmdb-')) {
        const det = await providerCatalog.getItemDetails(id).catch(() => null);
        title = det?.title || '';
        type = det?.type || type;
      }
      const data = await providerCatalog.findDubsForTitle(title, type);
      sendJson(res, 200, { dubs: data.dubs || [] });
    } catch {
      sendJson(res, 200, { dubs: [] });
    }
    return;
  }

  if (method === 'GET' && pathname.startsWith('/api/items/')) {
    const id = decodeURIComponent(pathname.replace('/api/items/', ''));
    if (/^(?:mb|tmdb|9a|ap|rs|dr)-/.test(id)) {
      try {
        const item = await providerCatalog.getItemDetails(id);
        if (item) {
          sendJson(res, 200, { item });
          return;
        }
      } catch (err) {
        // Fall back to local catalog if present
      }
    }
    const db = readDb();
    const item = getMergedCatalog(db).find((entry) => entry.id === id) || db.savedMeta?.[id];
    if (!item) {
      sendJson(res, 404, { error: 'Item not found' });
      return;
    }
    sendJson(res, 200, { item });
    return;
  }

  if (method === 'POST' && pathname === '/api/catalog') {
    const body = await readJsonBody(req);
    const title = String(body.title || '').trim();
    if (!title) {
      sendJson(res, 400, { error: 'Title is required' });
      return;
    }

    const type = body.type === 'series' ? 'series' : 'movie';
    const slug = title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'media';
    const id = `${slug}-${Date.now().toString(36)}`;
    const genres = Array.isArray(body.genres)
      ? body.genres
      : String(body.genres || 'Custom')
          .split(',')
          .map((g) => g.trim())
          .filter(Boolean);

    const subtitleUrl = isSafeMediaUrl(body.subtitleUrl) ? String(body.subtitleUrl).trim() : '';
    const primaryStream = isSafeMediaUrl(body.streamUrl) ? String(body.streamUrl).trim() : '';
    const sources = normalizeSources(body.sources, primaryStream);
    const resolver = normalizeResolverBinding(body.resolver);

    const seasons =
      type === 'series'
        ? Array.isArray(body.seasons) && body.seasons.length > 0
          ? body.seasons
          : [
              {
                season: Number(body.seasonNumber) || 1,
                title: `Season ${Number(body.seasonNumber) || 1}`,
                episodes: [
                  {
                    id: `${id}-s${Number(body.seasonNumber) || 1}e1`,
                    number: 1,
                    title: body.episodeTitle || 'Episode 1',
                    duration: body.duration || 'HD',
                    description: body.description || 'Episode 1',
                    streamUrl: primaryStream,
                    subtitleUrl,
                    sources,
                    ...(resolver ? { resolver } : {})
                  }
                ]
              }
            ]
        : [];

    const posterUrl = isSafeMediaUrl(body.poster) ? String(body.poster).trim() : `/assets/posters/${encodeURIComponent(id)}.svg`;
    const backdropUrl = isSafeMediaUrl(body.backdrop)
      ? String(body.backdrop).trim()
      : isSafeMediaUrl(body.poster)
        ? String(body.poster).trim()
        : `/assets/posters/${encodeURIComponent(id)}-wide.svg`;

    const newItem = {
      id,
      title,
      type,
      category: String(body.category || (type === 'series' ? 'TV' : 'Movie')),
      genres: genres.length ? genres : ['Drama'],
      year: Number(body.year) || new Date().getFullYear(),
      rating: String(body.rating || 'NEW'),
      duration: String(body.duration || (type === 'series' ? `${seasons.length} Season${seasons.length > 1 ? 's' : ''}` : 'HD')),
      featured: Boolean(body.featured),
      accent: /^#[0-9a-fA-F]{6}$/.test(body.accent || '') ? body.accent : '#e50914',
      poster: posterUrl,
      backdrop: backdropUrl,
      description: String(body.description || 'Added to your personal Burner library.'),
      streamUrl: type === 'movie' ? primaryStream : '',
      subtitleUrl: type === 'movie' ? subtitleUrl : '',
      sources: type === 'movie' ? sources : [],
      ...(resolver ? { resolver } : {}),
      isCustom: true,
      seasons
    };

    const db = readDb();
    db.catalog.unshift(newItem);
    writeDb(db);
    sendJson(res, 201, { item: newItem });
    return;
  }

  if (method === 'POST' && /^\/api\/catalog\/[^/]+\/episodes$/.test(pathname)) {
    const id = decodeURIComponent(pathname.slice('/api/catalog/'.length, -'/episodes'.length));
    const body = await readJsonBody(req);
    const title = String(body.title || '').trim();
    const streamUrl = isSafeMediaUrl(body.streamUrl) ? String(body.streamUrl).trim() : '';
    const resolver = normalizeResolverBinding(body.resolver);
    if (!title || (!streamUrl && !resolver)) {
      sendJson(res, 400, { error: 'Episode title and valid streamUrl or resolver binding are required' });
      return;
    }

    const db = readDb();
    const item = db.catalog.find((entry) => entry.id === id);
    if (!item) {
      sendJson(res, 404, { error: 'Series not found in catalog' });
      return;
    }

    item.type = 'series';
    if (!Array.isArray(item.seasons)) item.seasons = [];

    const seasonNum = Math.max(1, Number(body.season) || 1);
    let seasonObj = item.seasons.find((s) => Number(s.season) === seasonNum);
    if (!seasonObj) {
      seasonObj = { season: seasonNum, title: `Season ${seasonNum}`, episodes: [] };
      item.seasons.push(seasonObj);
      item.seasons.sort((a, b) => a.season - b.season);
    }

    const nextNumber =
      Number(body.number) > 0
        ? Number(body.number)
        : (seasonObj.episodes || []).reduce((max, ep) => Math.max(max, Number(ep.number) || 0), 0) + 1;

    const subtitleUrl = isSafeMediaUrl(body.subtitleUrl) ? String(body.subtitleUrl).trim() : '';
    const episode = {
      id: `${id}-s${seasonNum}e${nextNumber}-${Date.now().toString(36)}`,
      number: nextNumber,
      title,
      duration: String(body.duration || 'HD').trim() || 'HD',
      description: String(body.description || '').trim(),
      streamUrl,
      subtitleUrl,
      sources: normalizeSources(body.sources, streamUrl),
      ...(resolver ? { resolver } : {}),
      isCustom: true
    };

    seasonObj.episodes.push(episode);
    seasonObj.episodes.sort((a, b) => a.number - b.number);
    item.duration = `${item.seasons.length} Season${item.seasons.length > 1 ? 's' : ''}`;
    writeDb(db);
    sendJson(res, 201, { item, episode });
    return;
  }

  if (method === 'DELETE' && /^\/api\/catalog\/[^/]+\/episodes\/[^/]+$/.test(pathname)) {
    const rest = pathname.slice('/api/catalog/'.length);
    const [rawId, , rawEpId] = rest.split('/');
    const id = decodeURIComponent(rawId);
    const episodeId = decodeURIComponent(rawEpId);

    const db = readDb();
    const item = db.catalog.find((entry) => entry.id === id);
    if (!item || !Array.isArray(item.seasons)) {
      sendJson(res, 404, { error: 'Series not found' });
      return;
    }

    let removed = false;
    for (const season of item.seasons) {
      const before = (season.episodes || []).length;
      season.episodes = (season.episodes || []).filter((ep) => ep.id !== episodeId);
      if (season.episodes.length !== before) removed = true;
    }
    item.seasons = item.seasons.filter((s) => (s.episodes || []).length > 0);
    if (!removed) {
      sendJson(res, 404, { error: 'Episode not found' });
      return;
    }

    item.duration = item.seasons.length ? `${item.seasons.length} Season${item.seasons.length > 1 ? 's' : ''}` : '0 Seasons';
    writeDb(db);
    sendJson(res, 200, { item });
    return;
  }

  if (method === 'DELETE' && pathname.startsWith('/api/catalog/')) {
    const id = decodeURIComponent(pathname.replace('/api/catalog/', ''));
    const db = readDb();
    const before = db.catalog.length;
    db.catalog = db.catalog.filter((entry) => entry.id !== id);
    if (db.catalog.length === before) {
      sendJson(res, 404, { error: 'Item not found or cannot be deleted' });
      return;
    }
    db.watchlist = db.watchlist.filter((w) => w !== id);
    db.history = db.history.filter((h) => h.itemId !== id);
    db.downloads = db.downloads.filter((d) => d.itemId !== id);
    writeDb(db);
    sendJson(res, 200, { ok: true });
    return;
  }

  if (method === 'GET' && pathname === '/api/watchlist') {
    const db = readDb();
    sendJson(res, 200, { watchlist: db.watchlist });
    return;
  }

  if (method === 'POST' && pathname === '/api/watchlist/toggle') {
    const body = await readJsonBody(req);
    const itemId = String(body.itemId || '').trim();
    if (!itemId) {
      sendJson(res, 400, { error: 'itemId is required' });
      return;
    }
    const db = readDb();
    const idx = db.watchlist.indexOf(itemId);
    let saved = false;
    if (idx >= 0) {
      db.watchlist.splice(idx, 1);
    } else {
      db.watchlist.unshift(itemId);
      if (body.item && typeof body.item === 'object') {
        db.savedMeta[itemId] = body.item;
      }
      saved = true;
    }
    writeDb(db);
    sendJson(res, 200, { saved, watchlist: db.watchlist });
    return;
  }

  if (method === 'GET' && pathname === '/api/history') {
    const db = readDb();
    sendJson(res, 200, { history: db.history });
    return;
  }

  if (method === 'POST' && pathname === '/api/history') {
    const body = await readJsonBody(req);
    const itemId = String(body.itemId || '').trim();
    if (!itemId) {
      sendJson(res, 400, { error: 'itemId is required' });
      return;
    }
    const db = readDb();
    const entry = {
      itemId,
      episodeId: body.episodeId ? String(body.episodeId) : null,
      episodeTitle: body.episodeTitle ? String(body.episodeTitle) : null,
      seasonNumber: body.seasonNumber ? Number(body.seasonNumber) : null,
      episodeNumber: body.episodeNumber ? Number(body.episodeNumber) : null,
      progressSeconds: Math.max(0, Number(body.progressSeconds) || 0),
      durationSeconds: Math.max(0, Number(body.durationSeconds) || 0),
      updatedAt: new Date().toISOString()
    };

    db.history = db.history.filter((h) => h.itemId !== itemId);
    db.history.unshift(entry);
    db.history = db.history.slice(0, 20);
    if (body.item && typeof body.item === 'object') {
      db.savedMeta[itemId] = body.item;
    }
    writeDb(db);
    sendJson(res, 200, { entry, history: db.history });
    return;
  }

  if (method === 'DELETE' && pathname.startsWith('/api/history/')) {
    const itemId = decodeURIComponent(pathname.replace('/api/history/', ''));
    const db = readDb();
    db.history = db.history.filter((h) => h.itemId !== itemId);
    writeDb(db);
    sendJson(res, 200, { history: db.history });
    return;
  }

  if (method === 'GET' && pathname === '/api/downloads') {
    const db = readDb();
    sendJson(res, 200, { downloads: db.downloads });
    return;
  }

  if (method === 'POST' && pathname === '/api/downloads') {
    const body = await readJsonBody(req);
    const itemId = String(body.itemId || '').trim();
    if (!itemId) {
      sendJson(res, 400, { error: 'itemId is required' });
      return;
    }
    const db = readDb();
    const catalog = getMergedCatalog(db);
    let item = catalog.find((entry) => entry.id === itemId) || db.savedMeta?.[itemId] || body.item || null;
    if (!item && itemId.startsWith('mb-')) {
      item = await movieboxCatalog.getItemDetails(itemId).catch(() => null);
    }
    if (!item) {
      sendJson(res, 404, { error: 'Item not found' });
      return;
    }
    if (itemId.startsWith('mb-')) {
      db.savedMeta[itemId] = item;
    }

    const resolvedBinding = normalizeResolverBinding(body.resolver) || item.resolver || null;
    const resolvedStreamUrl = body.streamUrl || item.streamUrl || item.seasons?.[0]?.episodes?.[0]?.streamUrl || '';
    const exists = db.downloads.find((d) => d.itemId === itemId && d.episodeId === (body.episodeId || null));
    if (!exists) {
      db.downloads.unshift({
        id: `${itemId}-${Date.now().toString(36)}`,
        itemId,
        title: body.title || item.title,
        episodeId: body.episodeId || null,
        streamUrl: resolvedStreamUrl,
        resolver: resolvedBinding,
        status: 'Ready',
        savedAt: new Date().toISOString()
      });
      writeDb(db);
    } else if ((!exists.streamUrl && resolvedStreamUrl) || (!exists.resolver && resolvedBinding)) {
      if (!exists.streamUrl && resolvedStreamUrl) exists.streamUrl = resolvedStreamUrl;
      if (!exists.resolver && resolvedBinding) exists.resolver = resolvedBinding;
      writeDb(db);
    }
    sendJson(res, 200, { downloads: db.downloads });
    return;
  }

  if (method === 'DELETE' && pathname.startsWith('/api/downloads/')) {
    const id = decodeURIComponent(pathname.replace('/api/downloads/', ''));
    const db = readDb();
    db.downloads = db.downloads.filter((d) => d.id !== id);
    writeDb(db);
    sendJson(res, 200, { downloads: db.downloads });
    return;
  }

  sendJson(res, 404, { error: `Unknown API route: ${method} ${pathname}` });
}

ensureStorage();

const server = http.createServer(async (req, res) => {
  try {
    if ((req.method || 'GET').toUpperCase() === 'OPTIONS') {
      res.writeHead(204, {
        ...getCorsHeaders(req),
        'Content-Length': 0,
        'Access-Control-Max-Age': '86400'
      });
      res.end();
      return;
    }
    const urlObj = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    if (urlObj.pathname.startsWith('/api/')) {
      await handleApi(req, res, urlObj);
      return;
    }
    serveStatic(req, res, urlObj.pathname);
  } catch (err) {
    console.error('Server error:', err);
    if (!res.headersSent) {
      sendJson(res, 500, { error: err.message || 'Internal Server Error' }, req);
    }
  }
});

server.listen(PORT, HOST, () => {
  const resolverMeta = resolverRuntime.listProviders();
  console.log(`Burner Web server running at http://localhost:${PORT} (http://127.0.0.1:${PORT})`);
  console.log(`Drop local .mp4/.webm/.mkv files in: ${MEDIA_DIR}`);
  console.log(`Connected ${resolverMeta.providers.filter((p) => p.enabled).length} resolvers from: ${resolverMeta.resolversDir}`);
});
