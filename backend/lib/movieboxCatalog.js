const crypto = require('crypto');

const MOVIEBOX_BASE_URL = (process.env.MOVIEBOX_BASE_URL || 'https://api6.aoneroom.com').replace(/\/+$/, '');
const MOVIEBOX_H5_BASE_URL = (process.env.MOVIEBOX_H5_BASE_URL || 'https://h5-api.aoneroom.com').replace(/\/+$/, '');
const GATEWAY_SECRET = Buffer.from('76iRl07s0xSN9jqmEWAt79EBJZulIQIsV64FZr2O', 'base64');
const PACKAGE_NAME = 'com.community.oneroom';
const VERSION_NAME = '4.0.03.0930.03';
const VERSION_CODE = 50020132;
const CLIENT_BUILD_CERT_SHA256 = '03d4b741632d136bc23e2de4c6adcdb7712f1980b619c183221801730bbd0410';
const TAB_OPERATING_VERSION = 'def99f2';

const TAB_MAP = {
  home: { tabId: 1, label: 'Trending', category: 'Trending' },
  movies: { tabId: 2, label: 'Movies', category: 'Movie' },
  movie: { tabId: 2, label: 'Movies', category: 'Movie' },
  series: { tabId: 5, label: 'TV Series', category: 'TV' },
  tv: { tabId: 5, label: 'TV Series', category: 'TV' },
  anime: { tabId: 8, label: 'Anime', category: 'Anime' },
  shorttv: { tabId: 13, label: 'ShortTV', category: 'ShortTV' },
  kids: { tabId: 23, label: 'Kids', category: 'Kids' },
  indian: { tabId: 20, label: 'Indian', category: 'Indian' },
  hindi: { tabId: 15, label: 'Hindi', category: 'Hindi', searchKeyword: 'Hindi' },
  tamil: { tabId: 24, label: 'Tamil', category: 'Tamil', searchKeyword: 'Tamil' },
  telugu: { tabId: 25, label: 'Telugu', category: 'Telugu', searchKeyword: 'Telugu' },
  asian: { tabId: 18, label: 'Asian', category: 'Asian' },
  western: { tabId: 19, label: 'Western', category: 'Western' },
  fightzone: { tabId: 37, label: 'FightZone', category: 'FightZone' },
  football: { tabId: 33, label: 'Football', category: 'Football' },
  cricket: { tabId: 32, label: 'Cricket', category: 'Cricket' },
  music: { tabId: 4, label: 'Music', category: 'Music' },
  education: { tabId: 3, label: 'Education', category: 'Education' },
  game: { tabId: 11, label: 'Game', category: 'Game' }
};

const CACHE_TTL_MS = 3 * 60 * 1000;
const TOKEN_TTL_MS = 45 * 60 * 1000;

let cachedSession = null;
const responseCache = new Map();

function md5Hex(buf) {
  return crypto.createHash('md5').update(buf).digest('hex');
}

function createClientBuild() {
  const us = Date.now() * 1000 + Math.floor(Math.random() * 1000);
  const rand = Math.floor(Math.random() * 1000);
  const nonce = `${us}${rand}`;
  const digest = md5Hex(Buffer.from(`${CLIENT_BUILD_CERT_SHA256}oneroom${nonce}`, 'utf8'));
  return `${nonce}.${digest}-`;
}

function createClientToken(ts) {
  const str = String(ts);
  const rev = str.split('').reverse().join('');
  return `${str},${md5Hex(Buffer.from(rev, 'utf8'))}`;
}

function signRequest(method, reqPath, queryParams, accept, contentType, bodyBuf, ts) {
  const sortedQuery = [...queryParams]
    .sort(([a], [b]) => (a === b ? 0 : a < b ? -1 : 1))
    .map(([k, v]) => `${k}=${v}`)
    .join('&');
  const signedPath = sortedQuery ? `${reqPath}?${sortedQuery}` : reqPath;
  const canonical = [
    method.toUpperCase(),
    accept || '',
    contentType || '',
    bodyBuf ? String(bodyBuf.length) : '',
    String(ts),
    bodyBuf ? md5Hex(bodyBuf) : '',
    signedPath
  ].join('\n');
  const sig = crypto.createHmac('md5', GATEWAY_SECRET).update(canonical, 'utf8').digest('base64');
  return `${ts}|2|${sig}`;
}

function getOrCreateIdentity() {
  if (!cachedSession) {
    cachedSession = {
      deviceId: crypto.randomUUID(),
      gaid: crypto.randomUUID(),
      token: '',
      tokenExpiresAt: 0
    };
  }
  return cachedSession;
}

async function rawRequest(method, reqPath, queryParams = [], bodyObj = null, token = '') {
  const ts = Date.now();
  const accept = 'application/json';
  const bodyBuf = bodyObj ? Buffer.from(JSON.stringify(bodyObj), 'utf8') : null;
  const contentType = bodyBuf ? 'application/json; charset=utf-8' : '';
  const clientBuild = createClientBuild();
  const identity = getOrCreateIdentity();

  const clientInfo = JSON.stringify({
    package_name: PACKAGE_NAME,
    version_name: VERSION_NAME,
    version_code: VERSION_CODE,
    'X-Client-Build': clientBuild,
    os: 'android',
    os_version: '14',
    install_ch: 'ps',
    device_id: identity.deviceId,
    install_store: 'ps',
    gaid: identity.gaid,
    brand: '',
    model: 'Android',
    system_language: 'en',
    net: 'NETWORK_WIFI',
    region: 'US',
    timezone: 'UTC',
    sp_code: ''
  });

  const headers = {
    'User-Agent': 'okhttp/4.12.0',
    'X-Play-Mode': '2',
    'X-Family-Mode': '0',
    'X-Idle-Data': '1',
    'X-Client-Info': clientInfo,
    'X-Client-Build': clientBuild,
    'X-Client-Status': '0',
    'x-tr-signature': signRequest(method, reqPath, queryParams, accept, contentType, bodyBuf, ts),
    Accept: accept
  };
  if (contentType) headers['Content-Type'] = contentType;
  if (token) headers.Authorization = `Bearer ${token}`;
  else headers['X-Client-Token'] = createClientToken(Date.now());

  const qs = queryParams.map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`).join('&');
  const url = `${MOVIEBOX_BASE_URL}${reqPath}${qs ? `?${qs}` : ''}`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  try {
    const res = await fetch(url, {
      method,
      headers,
      body: bodyBuf || undefined,
      signal: controller.signal
    });
    const text = await res.text();
    let json = null;
    try {
      json = JSON.parse(text);
    } catch {
      json = null;
    }
    return { status: res.status, headers: res.headers, json };
  } finally {
    clearTimeout(timer);
  }
}

async function ensureToken(forceRefresh = false) {
  const session = getOrCreateIdentity();
  if (!forceRefresh && session.token && Date.now() < session.tokenExpiresAt) {
    return session.token;
  }
  const res = await rawRequest('GET', '/wefeed-mobile-bff/subject-api/bottom-tab', [['host', 'moviebox.ph']]);
  const xUserRaw = res.headers.get('x-user');
  if (xUserRaw) {
    try {
      const parsed = JSON.parse(xUserRaw);
      if (parsed && parsed.token) {
        session.token = String(parsed.token);
        session.tokenExpiresAt = Date.now() + TOKEN_TTL_MS;
        return session.token;
      }
    } catch {
      // Ignore malformed header and fall through
    }
  }
  return '';
}

async function mbRequest(method, reqPath, queryParams = [], bodyObj = null) {
  let token = await ensureToken(false);
  let res = await rawRequest(method, reqPath, queryParams, bodyObj, token);
  if (res.status === 401) {
    token = await ensureToken(true);
    res = await rawRequest(method, reqPath, queryParams, bodyObj, token);
  }
  if (res.status < 200 || res.status >= 300 || !res.json || Number(res.json.code) !== 0) {
    throw new Error(`MovieBox API failed (${res.status || 0})`);
  }
  return res.json.data;
}

async function h5Request(method, reqPath, bodyObj = null, extraHeaders = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12000);
  try {
    const res = await fetch(`${MOVIEBOX_H5_BASE_URL}${reqPath}`, {
      method,
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
        Accept: 'application/json',
        Referer: 'https://movie-box.co/',
        ...(bodyObj ? { 'Content-Type': 'application/json' } : {}),
        ...extraHeaders
      },
      body: bodyObj ? JSON.stringify(bodyObj) : undefined,
      signal: controller.signal
    });
    const json = await res.json().catch(() => null);
    if (!res.ok || !json || Number(json.code) !== 0) {
      throw new Error(`MovieBox H5 failed (${res.status || 0})`);
    }
    return json.data;
  } finally {
    clearTimeout(timer);
  }
}

function getCached(key) {
  const entry = responseCache.get(key);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    responseCache.delete(key);
    return null;
  }
  return entry.value;
}

function setCached(key, value) {
  if (responseCache.size > 200) {
    const oldest = responseCache.keys().next().value;
    if (oldest) responseCache.delete(oldest);
  }
  responseCache.set(key, { value, expiresAt: Date.now() + CACHE_TTL_MS });
  return value;
}

function formatDuration(seconds, rawDuration) {
  if (rawDuration && String(rawDuration).trim()) return String(rawDuration).trim();
  const secs = Number(seconds);
  if (!Number.isFinite(secs) || secs <= 0) return 'HD';
  const mins = Math.round(secs / 60);
  if (mins >= 60) {
    const h = Math.floor(mins / 60);
    const m = mins % 60;
    return m > 0 ? `${h}h ${m}m` : `${h}h`;
  }
  return `${Math.max(1, mins)}m`;
}

function categoryFromSubject(subject, fallbackCategory) {
  const st = Number(subject?.subjectType);
  if (fallbackCategory && fallbackCategory !== 'Trending') return fallbackCategory;
  if (st === 6) return 'ShortTV';
  if (st === 2) return 'TV';
  if (st === 1) return 'Movie';
  return fallbackCategory || 'Movie';
}

function normalizeSubject(subject, fallbackCategory = 'Movie', featured = false) {
  if (!subject || !subject.subjectId) return null;
  const subjectId = String(subject.subjectId);
  const subjectType = Number(subject.subjectType);
  const seNum = Number(subject.seNum || 0);
  const isSeries = subjectType === 2 || subjectType === 6 || seNum > 0;
  const type = isSeries ? 'series' : 'movie';
  const category = categoryFromSubject(subject, fallbackCategory);
  const genres = String(subject.genre || '')
    .split(',')
    .map((g) => g.trim())
    .filter(Boolean);
  const yearMatch = String(subject.releaseDate || '').match(/(\d{4})/);
  const year = yearMatch ? Number(yearMatch[1]) : new Date().getFullYear();
  const rating = String(subject.imdbRatingValue || subject.imdbRate || '').trim() || 'HD';
  const poster = subject.cover?.url || `/assets/posters/${encodeURIComponent(`mb-${subjectId}`)}.svg`;
  const backdrop = subject.stills?.[0]?.url || subject.cover?.url || `/assets/posters/${encodeURIComponent(`mb-${subjectId}`)}-wide.svg`;
  const resolverProvider = subjectType === 6 ? 'moviebox_shorttv' : 'moviebox';

  return {
    id: `mb-${subjectId}`,
    subjectId,
    subjectType,
    title: String(subject.title || 'Untitled').trim(),
    type,
    category,
    genres: genres.length ? genres : [category],
    year,
    rating,
    duration: isSeries
      ? seNum > 0
        ? `${seNum} Season${seNum > 1 ? 's' : ''}`
        : 'Series'
      : formatDuration(subject.durationSeconds, subject.duration),
    featured,
    accent: '#e50914',
    poster,
    backdrop,
    description: String(subject.description || subject.countryName || 'Available on MovieBox.').trim(),
    streamUrl: '',
    sources: [],
    resolver: {
      provider: resolverProvider,
      ref: subjectId,
      season: isSeries ? 1 : 0,
      episode: isSeries ? 1 : 0,
      autoRefresh: true
    },
    isMovieBox: true,
    seasons: []
  };
}

function extractSubjectsFromBlocks(blocks, fallbackCategory) {
  const seen = new Set();
  const items = [];

  const pushSubject = (raw, featured = false) => {
    const normalized = normalizeSubject(raw, fallbackCategory, featured);
    if (!normalized || seen.has(normalized.subjectId)) return;
    seen.add(normalized.subjectId);
    items.push(normalized);
  };

  for (const block of blocks || []) {
    if (!block || typeof block !== 'object') continue;
    if (block.banner && Array.isArray(block.banner.items)) {
      for (const bItem of block.banner.items) {
        if (bItem?.subject) pushSubject(bItem.subject, true);
      }
    }
    if (Array.isArray(block.subjects)) {
      for (const s of block.subjects) pushSubject(s, false);
    }
    if (block.rankingListData && Array.isArray(block.rankingListData.items)) {
      for (const rGroup of block.rankingListData.items) {
        for (const s of rGroup?.subjects || []) pushSubject(s, false);
      }
    }
    if (Array.isArray(block.rankings)) {
      for (const r of block.rankings) {
        for (const s of r?.subjects || []) pushSubject(s, false);
      }
    }
    if (block.playListData && Array.isArray(block.playListData.items)) {
      for (const s of block.playListData.items) pushSubject(s, false);
    }
    if (block.customData && Array.isArray(block.customData.items)) {
      for (const c of block.customData.items) {
        if (c?.subject) pushSubject(c.subject, false);
        else if (c?.subjectId) pushSubject(c, false);
      }
    }
  }

  return items;
}

async function getTabCatalog(tabName = 'Home', page = 1) {
  const key = String(tabName || 'Home').trim().toLowerCase();
  const cfg = TAB_MAP[key] || TAB_MAP.home;
  const pageNum = Math.max(1, Number(page) || 1);
  const cacheKey = `tab:${cfg.tabId}:${pageNum}`;
  const cached = getCached(cacheKey);
  if (cached) return cached;

  if (cfg.searchKeyword) {
    try {
      const searchRes = await searchCatalog(cfg.searchKeyword, pageNum);
      const tagged = searchRes.items.map((item) => ({ ...item, category: cfg.category }));
      if (tagged.length > 0) {
        return setCached(cacheKey, { items: tagged, tabId: cfg.tabId, page: pageNum });
      }
    } catch {
      // Fall through to tab/H5 fallback when mobile search endpoint is unavailable
    }
  }

  const [tabData, trendData] = await Promise.all([
    mbRequest('GET', '/wefeed-mobile-bff/tab-operating', [
      ['tabId', String(cfg.tabId)],
      ['page', String(pageNum)],
      ['version', TAB_OPERATING_VERSION]
    ]).catch(() => null),
    cfg.tabId === 1 && pageNum === 1
      ? mbRequest('POST', '/wefeed-mobile-bff/subject-api/trending/v2', [['host', 'moviebox.ph']], {
          tabId: '0',
          page: '1',
          perPage: '24'
        }).catch(() => null)
      : Promise.resolve(null)
  ]);

  const items = [];
  const seen = new Set();

  if (trendData && Array.isArray(trendData.items)) {
    for (const entry of trendData.items) {
      const sub = entry?.subject || (entry?.subjectId ? entry : null);
      const norm = normalizeSubject(sub, cfg.category, items.length < 3);
      if (norm && !seen.has(norm.subjectId)) {
        seen.add(norm.subjectId);
        items.push(norm);
      }
    }
  }

  if (tabData && Array.isArray(tabData.items)) {
    for (const norm of extractSubjectsFromBlocks(tabData.items, cfg.category)) {
      if (!seen.has(norm.subjectId)) {
        seen.add(norm.subjectId);
        items.push(norm);
      }
    }
  }

  if (items.length === 0) {
    const h5Items = [];
    const seenH5 = new Set();
    const pushH5 = (raw, featured = false) => {
      const norm = normalizeSubject(raw, cfg.category, featured);
      if (norm && !seenH5.has(norm.subjectId)) {
        seenH5.add(norm.subjectId);
        h5Items.push(norm);
      }
    };

    const filterRequests = [];
    if (key === 'series' || key === 'tv') {
      filterRequests.push(
        { channelId: 2, page: pageNum, perPage: 50, sort: 'Hottest', country: 'India' },
        { channelId: 2, page: pageNum + 1, perPage: 50, sort: 'Hottest', country: 'India' },
        { channelId: 2, page: pageNum, perPage: 50, sort: 'Hottest', classify: 'Hindi' },
        { channelId: 2, page: pageNum, perPage: 50, sort: 'Hottest' },
        { channelId: 2, page: pageNum + 1, perPage: 50, sort: 'Hottest' },
        { channelId: 2, page: pageNum, perPage: 50, sort: 'Latest' }
      );
    } else if (key === 'hindi') {
      filterRequests.push(
        { channelId: 2, page: pageNum, perPage: 50, sort: 'Hottest', classify: 'Hindi' },
        { channelId: 1, page: pageNum, perPage: 50, sort: 'Hottest', classify: 'Hindi' },
        { channelId: 2, page: pageNum + 1, perPage: 50, sort: 'Hottest', classify: 'Hindi' },
        { channelId: 1, page: pageNum + 1, perPage: 50, sort: 'Hottest', classify: 'Hindi' }
      );
    } else if (key === 'indian') {
      filterRequests.push(
        { channelId: 2, page: pageNum, perPage: 50, sort: 'Hottest', country: 'India' },
        { channelId: 1, page: pageNum, perPage: 50, sort: 'Hottest', country: 'India' },
        { channelId: 2, page: pageNum + 1, perPage: 50, sort: 'Hottest', country: 'India' },
        { channelId: 1, page: pageNum + 1, perPage: 50, sort: 'Hottest', country: 'India' }
      );
    } else if (key === 'movies' || key === 'movie') {
      filterRequests.push(
        { channelId: 1, page: pageNum, perPage: 50, sort: 'Hottest', country: 'India' },
        { channelId: 1, page: pageNum + 1, perPage: 50, sort: 'Hottest', country: 'India' },
        { channelId: 1, page: pageNum, perPage: 50, sort: 'Hottest', classify: 'Hindi' },
        { channelId: 1, page: pageNum + 1, perPage: 50, sort: 'Hottest', classify: 'Hindi' },
        { channelId: 1, page: pageNum, perPage: 50, sort: 'Hottest' },
        { channelId: 1, page: pageNum + 1, perPage: 50, sort: 'Hottest' },
        { channelId: 1, page: pageNum, perPage: 50, sort: 'Latest' }
      );
    } else if (key === 'anime') {
      filterRequests.push(
        { channelId: 2, page: pageNum, perPage: 50, sort: 'Hottest', genre: 'Animation' },
        { channelId: 1, page: pageNum, perPage: 50, sort: 'Hottest', genre: 'Animation' }
      );
    } else if (key === 'asian') {
      filterRequests.push(
        { channelId: 2, page: pageNum, perPage: 50, sort: 'Hottest', country: 'Korea' },
        { channelId: 2, page: pageNum, perPage: 50, sort: 'Hottest', country: 'China' }
      );
    } else if (key === 'western') {
      filterRequests.push(
        { channelId: 2, page: pageNum, perPage: 50, sort: 'Hottest', country: 'United States' },
        { channelId: 1, page: pageNum, perPage: 50, sort: 'Hottest', country: 'United States' }
      );
    } else if (key === 'kids') {
      filterRequests.push(
        { channelId: 1, page: pageNum, perPage: 50, sort: 'Hottest', genre: 'Family' },
        { channelId: 2, page: pageNum, perPage: 50, sort: 'Hottest', genre: 'Animation' }
      );
    } else if (key === 'home') {
      filterRequests.push(
        { channelId: 2, page: pageNum, perPage: 50, sort: 'Hottest', country: 'India' },
        { channelId: 1, page: pageNum, perPage: 50, sort: 'Hottest', country: 'India' },
        { channelId: 2, page: pageNum, perPage: 50, sort: 'Hottest' },
        { channelId: 1, page: pageNum, perPage: 50, sort: 'Hottest' }
      );
    }

    const [filterResults, h5Home, h5Trend] = await Promise.all([
      Promise.all(
        filterRequests.map((body) =>
          h5Request('POST', '/wefeed-h5api-bff/subject/filter', body).catch(() => null)
        )
      ),
      pageNum === 1 ? h5Request('GET', '/wefeed-h5api-bff/home?host=moviebox.ph').catch(() => null) : Promise.resolve(null),
      key === 'home' ? h5Request('GET', `/wefeed-h5api-bff/subject/trending?page=${pageNum}&perPage=24`).catch(() => null) : Promise.resolve(null)
    ]);

    for (const s of h5Trend?.subjectList || []) pushH5(s, h5Items.length < 3);
    for (const res of filterResults) {
      for (const s of res?.items || []) pushH5(s, false);
    }
    for (const block of h5Home?.operatingList || []) {
      const bTitle = String(block?.title || '').toLowerCase();
      const wantBlock =
        key === 'home' ||
        (key === 'series' && /drama|series|western|k-drama|c-drama|anime/.test(bTitle)) ||
        (key === 'movies' && /cinema|bollywood|hollywood|south indian|free now/.test(bTitle)) ||
        (key === 'indian' && /bollywood|south indian|indian/.test(bTitle)) ||
        (key === 'hindi' && /bollywood|hindi|indian/.test(bTitle)) ||
        (key === 'anime' && /anime/.test(bTitle)) ||
        (key === 'asian' && /k-drama|c-drama|asian/.test(bTitle)) ||
        (key === 'western' && /western|hollywood/.test(bTitle)) ||
        (key === 'shorttv' && /short/.test(bTitle));
      if (!wantBlock) continue;
      for (const s of block?.subjects || []) pushH5(s, false);
    }
    if (h5Items.length > 0) {
      return setCached(cacheKey, { items: h5Items, tabId: cfg.tabId, page: pageNum });
    }
    throw new Error('MovieBox returned no items for this tab');
  }

  return setCached(cacheKey, { items, tabId: cfg.tabId, page: pageNum });
}

async function searchCatalog(query, page = 1) {
  const q = String(query || '').trim();
  if (!q) return { items: [] };
  const pageNum = Math.max(1, Number(page) || 1);
  const cacheKey = `search:${q.toLowerCase()}:${pageNum}`;
  const cached = getCached(cacheKey);
  if (cached) return cached;

  try {
    const data = await mbRequest('POST', '/wefeed-mobile-bff/subject-api/search/v2', [['host', 'moviebox.ph']], {
      page: pageNum,
      perPage: 20,
      keyword: q
    });

    const seen = new Set();
    const items = [];
    for (const group of data?.results || []) {
      for (const sub of group?.subjects || []) {
        const norm = normalizeSubject(sub, 'Movie', false);
        if (norm && !seen.has(norm.subjectId)) {
          seen.add(norm.subjectId);
          items.push(norm);
        }
      }
    }

    return setCached(cacheKey, { items, pager: data?.pager || null });
  } catch (err) {
    try {
      const h5Data = await h5Request(
        'POST',
        '/wefeed-h5api-bff/subject/search',
        {
          keyword: q,
          page: pageNum,
          perPage: 20,
          subjectType: 0
        },
        {
          Origin: 'https://h5.aoneroom.com',
          Referer: 'https://h5.aoneroom.com/'
        }
      );
      const seenH5 = new Set();
      const h5Items = [];
      for (const sub of h5Data?.items || []) {
        const norm = normalizeSubject(sub, 'Movie', false);
        if (norm && !seenH5.has(norm.subjectId)) {
          seenH5.add(norm.subjectId);
          h5Items.push(norm);
        }
      }
      if (h5Items.length > 0) {
        return setCached(cacheKey, { items: h5Items, pager: h5Data?.pager || null });
      }
    } catch {
      // Fall through to local tab matching if H5 search fails
    }
    const cleanQ = q.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, ' ').replace(/\s+/g, ' ').trim();
    const tabBatches = await Promise.all([
      getTabCatalog('Home', 1).catch(() => ({ items: [] })),
      getTabCatalog('Series', 1).catch(() => ({ items: [] })),
      getTabCatalog('Movies', 1).catch(() => ({ items: [] }))
    ]);
    const seen = new Set();
    const matched = [];
    for (const batch of tabBatches) {
      for (const it of batch.items || []) {
        if (!it || seen.has(it.subjectId)) continue;
        const t = String(it.title || '').toLowerCase();
        if (t.includes(cleanQ) || (cleanQ && cleanQ.split(' ').every((w) => t.includes(w)))) {
          seen.add(it.subjectId);
          matched.push(it);
        }
      }
    }
    if (matched.length > 0) {
      return setCached(cacheKey, { items: matched, pager: null });
    }
    throw err;
  }
}

function buildSeasonsFromSeasonInfo(subjectId, seasonInfo, isShortTv) {
  const rawSeasons = Array.isArray(seasonInfo?.seasons) ? seasonInfo.seasons : [];
  const provider = isShortTv ? 'moviebox_shorttv' : 'moviebox';
  const seasons = [];

  for (const s of rawSeasons) {
    const seNum = Number(s?.se || 0);
    if (seNum <= 0) continue;
    const maxEp = Math.max(0, Number(s?.maxEp || 0));
    const explicitNums = String(s?.allEp || '')
      .split(',')
      .map((x) => Number(x.trim()))
      .filter((n) => Number.isInteger(n) && n > 0);
    const epNumbers = explicitNums.length
      ? Array.from(new Set(explicitNums)).sort((a, b) => a - b)
      : maxEp > 0
        ? Array.from({ length: Math.min(maxEp, 500) }, (_, idx) => idx + 1)
        : [];
    if (!epNumbers.length) continue;

    seasons.push({
      season: seNum,
      title: `Season ${seNum}`,
      episodes: epNumbers.map((epNum) => ({
        id: `mb-${subjectId}-s${seNum}e${epNum}`,
        number: epNum,
        title: `Episode ${epNum}`,
        duration: 'HD',
        description: `Season ${seNum}, Episode ${epNum}`,
        streamUrl: '',
        sources: [],
        resolver: {
          provider,
          ref: subjectId,
          season: seNum,
          episode: epNum,
          autoRefresh: true
        }
      }))
    });
  }

  return seasons;
}

async function getItemDetails(rawSubjectId) {
  const subjectId = String(rawSubjectId || '').replace(/^mb-/, '').trim();
  if (!/^\d{1,32}$/.test(subjectId)) {
    throw new Error('Invalid MovieBox subject ID');
  }

  const cacheKey = `detail:${subjectId}`;
  const cached = getCached(cacheKey);
  if (cached) return cached;

  let detail = null;
  let seasonInfo = null;
  let recData = null;

  try {
    [detail, seasonInfo, recData] = await Promise.all([
      mbRequest('GET', '/wefeed-mobile-bff/subject-api/get', [
        ['host', 'moviebox.ph'],
        ['subjectId', subjectId],
        ['se', '0']
      ]),
      mbRequest('GET', '/wefeed-mobile-bff/subject-api/season-info', [
        ['host', 'moviebox.ph'],
        ['subjectId', subjectId]
      ]).catch(() => null),
      mbRequest('POST', '/wefeed-mobile-bff/subject-api/detail-rec', [['host', 'moviebox.ph']], {
        subjectId,
        page: 1,
        perPage: 12
      }).catch(() => null)
    ]);
  } catch {
    const h5Data = await h5Request('GET', `/wefeed-h5api-bff/detail?subjectId=${encodeURIComponent(subjectId)}`);
    detail = h5Data?.subject || null;
    if (detail && Array.isArray(h5Data?.stars) && !detail.staffList) {
      detail.staffList = h5Data.stars;
    }
    seasonInfo = h5Data?.resource || null;
  }

  const item = normalizeSubject(detail, 'Movie', false);
  if (!item) {
    throw new Error('MovieBox title not found');
  }

  const isShortTv = Number(detail?.subjectType) === 6;
  const seasons = buildSeasonsFromSeasonInfo(subjectId, seasonInfo, isShortTv);
  if (seasons.length > 0) {
    item.type = 'series';
    item.seasons = seasons;
    item.duration = `${seasons.length} Season${seasons.length > 1 ? 's' : ''}`;
  }

  if (detail?.description) item.description = String(detail.description).trim();
  item.countryName = String(detail?.countryName || '').trim();
  item.trailerUrl = String(detail?.trailer?.VideoAddress?.url || '').trim();
  item.cast = Array.isArray(detail?.staffList)
    ? detail.staffList
        .filter((s) => s && s.staffId && s.name)
        .slice(0, 12)
        .map((s) => ({
          staffId: String(s.staffId),
          name: String(s.name),
          character: String(s.character || '').trim(),
          avatarUrl: String(s.avatarUrl || '').trim()
        }))
    : [];
  item.dubs = Array.isArray(detail?.dubs)
    ? detail.dubs
        .filter((d) => {
          if (!d || !d.subjectId || !d.lanName) return false;
          const label = String(d.lanName).trim();
          if (/\bsub\b/i.test(label) && !/\bdub\b/i.test(label) && !d.original) return false;
          return true;
        })
        .map((d) => ({
          id: `mb-${d.subjectId}`,
          subjectId: String(d.subjectId),
          lanName: String(d.lanName),
          lanCode: String(d.lanCode || ''),
          original: Boolean(d.original)
        }))
    : [];
  item.recommendations = Array.isArray(recData?.items)
    ? recData.items.map((r) => normalizeSubject(r, 'Movie', false)).filter(Boolean)
    : [];

  return setCached(cacheKey, item);
}

async function getSearchRank() {
  const cacheKey = 'search-rank:v2';
  const cached = getCached(cacheKey);
  if (cached) return cached;

  const data = await mbRequest('GET', '/wefeed-mobile-bff/subject-api/search-rank/v2', [
    ['everyoneSearch', '1'],
    ['room', '1']
  ]);

  const hot = Array.isArray(data?.hot)
    ? data.hot.map((group) => ({
        category: String(group.category || group.name || 'Trending'),
        items: (group.items || []).map((s) => normalizeSubject(s, group.category || 'Movie', false)).filter(Boolean)
      }))
    : [];

  const everyoneSearch = Array.isArray(data?.everyoneSearch)
    ? data.everyoneSearch
        .map((entry) => (typeof entry === 'string' ? entry : entry?.keyword || entry?.word || entry?.title || ''))
        .filter(Boolean)
    : [];

  return setCached(cacheKey, { hot, everyoneSearch });
}

async function getRankingList(tabId = 2, categoryType = '', page = 1) {
  const tId = Number(tabId) || 2;
  const pageNum = Math.max(1, Number(page) || 1);
  const cacheKey = `ranking:${tId}:${categoryType}:${pageNum}`;
  const cached = getCached(cacheKey);
  if (cached) return cached;

  const qp = [
    ['host', 'moviebox.ph'],
    ['tabId', String(tId)],
    ['page', String(pageNum)],
    ['perPage', '20']
  ];
  if (categoryType) qp.push(['categoryType', String(categoryType)]);

  const data = await mbRequest('GET', '/wefeed-mobile-bff/tab/ranking-list', qp);
  const categoryList = Array.isArray(data?.categoryList) ? data.categoryList : [];
  const items = (data?.subjects || []).map((s) => normalizeSubject(s, 'Movie', false)).filter(Boolean);

  return setCached(cacheKey, {
    title: String(data?.title || 'Top Rankings'),
    currentCategoryType: String(data?.currentCategoryType || categoryType || ''),
    categoryList,
    items
  });
}

async function getFilterOptions(tabId = 2) {
  const tId = Number(tabId) || 2;
  const cacheKey = `filter-items:${tId}`;
  const cached = getCached(cacheKey);
  if (cached) return cached;

  const data = await mbRequest('GET', '/wefeed-mobile-bff/subject-api/filter-items', [
    ['host', 'moviebox.ph'],
    ['tabId', String(tId)],
    ['filterItemVer', 'v3']
  ]);

  const rawGroups = Array.isArray(data?.typeList?.[0]?.items) ? data.typeList[0].items : [];
  const filters = {};
  for (const grp of rawGroups) {
    if (!grp?.filterType) continue;
    filters[grp.filterType] = Array.isArray(grp.filterValsV2) ? grp.filterValsV2 : [];
  }
  return setCached(cacheKey, { tabId: tId, filters });
}

async function filterCatalog({ channelId = 1, genre = '', country = '', year = '', sort = '', classify = '', page = 1 } = {}) {
  const ch = Number(channelId) || 1;
  const pageNum = Math.max(1, Number(page) || 1);
  const cacheKey = `filter:${ch}:${genre}:${country}:${year}:${sort}:${classify}:${pageNum}`;
  const cached = getCached(cacheKey);
  if (cached) return cached;

  const body = { page: pageNum, perPage: 20, channelId: ch };
  if (genre && genre !== 'All') body.genre = genre;
  if (country && country !== 'All') body.country = country;
  if (year && year !== 'All') body.year = year;
  if (sort && sort !== 'All') body.sort = sort;
  if (classify && classify !== 'All') body.classify = classify;

  try {
    const data = await mbRequest('POST', '/wefeed-mobile-bff/subject-api/list', [['host', 'moviebox.ph']], body);
    const items = (data?.items || []).map((s) => normalizeSubject(s, ch === 2 ? 'TV' : 'Movie', false)).filter(Boolean);
    return setCached(cacheKey, { items, pager: data?.pager || null });
  } catch (err) {
    const h5Data = await h5Request('POST', '/wefeed-h5api-bff/subject/filter', body).catch(() => null);
    if (h5Data && Array.isArray(h5Data.items) && h5Data.items.length > 0) {
      const items = h5Data.items.map((s) => normalizeSubject(s, ch === 2 ? 'TV' : 'Movie', false)).filter(Boolean);
      return setCached(cacheKey, { items, pager: h5Data.pager || null });
    }
    throw err;
  }
}

async function getDailyRec(page = 1) {
  const pageNum = Math.max(1, Number(page) || 1);
  const cacheKey = `daily-rec:${pageNum}`;
  const cached = getCached(cacheKey);
  if (cached) return cached;

  const data = await mbRequest('POST', '/wefeed-mobile-bff/subject-api/daily-movie-rec', [], {
    page: pageNum,
    perPage: 24
  });
  const items = (data?.items || []).map((s) => normalizeSubject(s, 'Movie', false)).filter(Boolean);
  return setCached(cacheKey, { items, pager: data?.pager || null });
}

async function getStaffSubjects(staffId) {
  const cleanId = String(staffId || '').trim();
  if (!/^\d{1,32}$/.test(cleanId)) throw new Error('Invalid staff ID');
  const cacheKey = `staff:${cleanId}`;
  const cached = getCached(cacheKey);
  if (cached) return cached;

  const [info, listData] = await Promise.all([
    mbRequest('GET', '/wefeed-mobile-bff/subject-api/staff-info', [
      ['host', 'moviebox.ph'],
      ['staffId', cleanId]
    ]).catch(() => null),
    mbRequest('GET', '/wefeed-mobile-bff/subject-api/staff-subject-list', [
      ['host', 'moviebox.ph'],
      ['staffId', cleanId],
      ['start', '1'],
      ['end', '24'],
      ['pagerMode', '1']
    ])
  ]);

  const items = (listData?.items || []).map((s) => normalizeSubject(s, 'Movie', false)).filter(Boolean);
  return setCached(cacheKey, {
    staff: info || { staffId: cleanId, name: 'Cast & Crew' },
    items
  });
}

async function getStreamCaptions(subjectId, streamId) {
  const sub = String(subjectId || '').replace(/^mb-/, '').trim();
  const st = String(streamId || '').trim();
  if (!/^\d{1,32}$/.test(sub) || !st) return { captions: [] };
  const cacheKey = `captions:${sub}:${st}`;
  const cached = getCached(cacheKey);
  if (cached) return cached;

  const data = await mbRequest('GET', '/wefeed-mobile-bff/subject-api/get-stream-captions', [
    ['host', 'moviebox.ph'],
    ['subjectId', sub],
    ['streamId', st]
  ]);

  const captions = Array.isArray(data?.extCaptions)
    ? data.extCaptions
        .filter((c) => c && c.url)
        .map((c) => ({
          id: String(c.id || ''),
          lan: String(c.lan || ''),
          lanName: String(c.lanName || c.lan || 'Subtitles'),
          url: String(c.url)
        }))
    : [];

  return setCached(cacheKey, { captions });
}

module.exports = {
  TAB_MAP,
  getTabCatalog,
  searchCatalog,
  getItemDetails,
  getSearchRank,
  getRankingList,
  getFilterOptions,
  filterCatalog,
  getDailyRec,
  getStaffSubjects,
  getStreamCaptions
};
