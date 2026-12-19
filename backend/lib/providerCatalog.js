const movieboxCatalog = require('./movieboxCatalog');

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const TMDB_PROXY_BASE = 'https://plsdontscrapemelove.flixer.gd/api/tmdb';
const TMDB_IMG_BASE = 'https://image.tmdb.org/t/p';

const CACHE_TTL_MS = 3 * 60 * 1000;
const cache = new Map();

function getCached(key) {
  const entry = cache.get(key);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    cache.delete(key);
    return null;
  }
  return entry.value;
}

function setCached(key, value) {
  if (cache.size > 200) {
    const oldest = cache.keys().next().value;
    if (oldest) cache.delete(oldest);
  }
  cache.set(key, { value, expiresAt: Date.now() + CACHE_TTL_MS });
  return value;
}

function decodeHtml(str) {
  return String(str || '')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&#(\d+);/g, (_m, n) => String.fromCharCode(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_m, h) => String.fromCharCode(parseInt(h, 16)));
}

async function fetchText(url, headers = {}, timeoutMs = 12000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method: 'GET',
      headers: { 'User-Agent': UA, Accept: 'text/html,application/json,*/*', ...headers },
      redirect: 'follow',
      signal: controller.signal
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return { text: await res.text(), url: res.url };
  } finally {
    clearTimeout(timer);
  }
}

async function fetchJson(url, headers = {}, timeoutMs = 12000) {
  const { text } = await fetchText(url, headers, timeoutMs);
  return JSON.parse(text);
}

// ---------------- TMDB (67Movies / Flixer / Bingr) ----------------

function normalizeTmdbItem(entry, forcedType = null, resolverProvider = '67movies') {
  if (!entry || !entry.id) return null;
  const mediaType = forcedType || (entry.media_type === 'tv' || entry.first_air_date ? 'tv' : 'movie');
  if (mediaType !== 'movie' && mediaType !== 'tv') return null;
  const isSeries = mediaType === 'tv';
  const title = String(entry.title || entry.name || entry.original_title || entry.original_name || '').trim();
  if (!title) return null;
  const dateStr = String(entry.release_date || entry.first_air_date || '');
  const yearMatch = dateStr.match(/(\d{4})/);
  const year = yearMatch ? Number(yearMatch[1]) : new Date().getFullYear();
  const rating = entry.vote_average ? Number(entry.vote_average).toFixed(1) : 'TMDB';
  const poster = entry.poster_path
    ? `${TMDB_IMG_BASE}/w500${entry.poster_path}`
    : `/assets/posters/tmdb-${mediaType}-${entry.id}.svg`;
  const backdrop = entry.backdrop_path
    ? `${TMDB_IMG_BASE}/w1280${entry.backdrop_path}`
    : poster;

  return {
    id: `tmdb-${mediaType}-${entry.id}`,
    tmdbId: String(entry.id),
    mediaType,
    title,
    type: isSeries ? 'series' : 'movie',
    category: isSeries ? 'TV' : 'Movie',
    genres: [isSeries ? 'TV Series' : 'Movie', 'TMDB'],
    year,
    rating,
    duration: isSeries ? 'Series' : 'HD',
    featured: false,
    accent: '#3b82f6',
    poster,
    backdrop,
    description: String(entry.overview || 'Available via TMDB resolvers (67Movies / Flixer / Bingr).').trim(),
    streamUrl: '',
    sources: [],
    resolver: {
      provider: resolverProvider,
      ref: `${mediaType}/${entry.id}`,
      ...(isSeries ? { season: 1, episode: 1 } : {}),
      autoRefresh: true
    },
    isTmdb: true,
    seasons: []
  };
}

async function fetchTmdbPages(urls, forcedType = null, resolverProvider = '67movies', postProcess = null) {
  const pages = await Promise.all(
    urls.map((url) =>
      fetchJson(url, { Origin: 'https://flixer.gd', Referer: 'https://flixer.gd/' }).catch(() => null)
    )
  );
  const seen = new Set();
  const items = [];
  let totalResults = 0;
  for (const data of pages) {
    if (!data) continue;
    totalResults = Math.max(totalResults, Number(data.total_results) || 0);
    for (const entry of data.results || []) {
      const norm = normalizeTmdbItem(entry, forcedType, resolverProvider);
      if (!norm || seen.has(norm.id)) continue;
      seen.add(norm.id);
      if (postProcess) postProcess(norm, entry);
      items.push(norm);
    }
  }
  return { items, totalResults: totalResults || items.length };
}

async function getTmdbCatalog(tab = 'Home', q = '', page = 1, resolverProvider = '67movies') {
  const tabLower = String(tab || 'Home').toLowerCase();
  const safePage = Math.max(1, Number(page) || 1);
  const cacheKey = `tmdb:${resolverProvider}:${tabLower}:${q.toLowerCase()}:${safePage}`;
  const cached = getCached(cacheKey);
  if (cached) return cached;

  if (q) {
    const { items } = await fetchTmdbPages(
      [`${TMDB_PROXY_BASE}/search/multi?query=${encodeURIComponent(q)}&page=${safePage}`],
      null,
      resolverProvider
    );
    return setCached(cacheKey, { items });
  }

  if (tabLower === 'shorttv') {
    const shortRes = await getReelShortCatalog('').catch(() => getDramikaCatalog('Home', '')).catch(() => ({ items: [] }));
    return setCached(cacheKey, { items: shortRes.items || [] });
  }

  const p1 = (safePage - 1) * 2 + 1;
  const p2 = p1 + 1;
  let result;

  if (tabLower === 'movies' || tabLower === 'movie') {
    result = await fetchTmdbPages(
      [
        `${TMDB_PROXY_BASE}/movie/popular?page=${p1}`,
        `${TMDB_PROXY_BASE}/trending/movie/week?page=${safePage}`
      ],
      'movie',
      resolverProvider
    );
  } else if (tabLower === 'series' || tabLower === 'tv') {
    const sp1 = (safePage - 1) * 3 + 1;
    result = await fetchTmdbPages(
      [
        `${TMDB_PROXY_BASE}/trending/tv/week?page=${safePage}`,
        `${TMDB_PROXY_BASE}/tv/popular?page=${sp1}`,
        `${TMDB_PROXY_BASE}/tv/popular?page=${sp1 + 1}`
      ],
      'tv',
      resolverProvider
    );
  } else if (tabLower === 'anime') {
    result = await fetchTmdbPages(
      [
        `${TMDB_PROXY_BASE}/discover/tv?with_genres=16&sort_by=popularity.desc&page=${safePage}`,
        `${TMDB_PROXY_BASE}/discover/movie?with_genres=16&sort_by=popularity.desc&page=${safePage}`
      ],
      null,
      resolverProvider,
      (norm) => {
        norm.category = 'Anime';
      }
    );
  } else if (tabLower === 'kids') {
    result = await fetchTmdbPages(
      [
        `${TMDB_PROXY_BASE}/discover/tv?with_genres=10762&sort_by=popularity.desc&page=${safePage}`,
        `${TMDB_PROXY_BASE}/discover/movie?with_genres=10751&sort_by=popularity.desc&page=${safePage}`
      ],
      null,
      resolverProvider,
      (norm) => {
        norm.category = 'Kids';
      }
    );
  } else if (tabLower === 'indian') {
    result = await fetchTmdbPages(
      [
        `${TMDB_PROXY_BASE}/discover/tv?with_origin_country=IN&sort_by=popularity.desc&page=${safePage}`,
        `${TMDB_PROXY_BASE}/discover/movie?with_origin_country=IN&sort_by=popularity.desc&page=${safePage}`
      ],
      null,
      resolverProvider,
      (norm) => {
        norm.category = 'Indian';
      }
    );
  } else if (tabLower === 'hindi') {
    result = await fetchTmdbPages(
      [
        `${TMDB_PROXY_BASE}/discover/tv?with_original_language=hi&sort_by=popularity.desc&page=${safePage}`,
        `${TMDB_PROXY_BASE}/discover/movie?with_original_language=hi&sort_by=popularity.desc&page=${safePage}`
      ],
      null,
      resolverProvider,
      (norm) => {
        norm.category = 'Hindi';
      }
    );
  } else if (tabLower === 'asian') {
    result = await fetchTmdbPages(
      [
        `${TMDB_PROXY_BASE}/discover/tv?with_origin_country=KR|JP|CN&sort_by=popularity.desc&page=${safePage}`,
        `${TMDB_PROXY_BASE}/discover/movie?with_origin_country=KR|JP|CN&sort_by=popularity.desc&page=${safePage}`
      ],
      null,
      resolverProvider,
      (norm) => {
        norm.category = 'Asian';
      }
    );
  } else if (tabLower === 'western') {
    result = await fetchTmdbPages(
      [
        `${TMDB_PROXY_BASE}/discover/tv?with_origin_country=US|GB&sort_by=popularity.desc&page=${safePage}`,
        `${TMDB_PROXY_BASE}/discover/movie?with_origin_country=US|GB&sort_by=popularity.desc&page=${safePage}`
      ],
      null,
      resolverProvider,
      (norm) => {
        norm.category = 'Western';
      }
    );
  } else if (tabLower === 'dailypicks') {
    result = await fetchTmdbPages(
      [`${TMDB_PROXY_BASE}/trending/all/day?page=${safePage}`],
      null,
      resolverProvider
    );
  } else {
    result = await fetchTmdbPages(
      [
        `${TMDB_PROXY_BASE}/trending/all/week?page=${p1}`,
        `${TMDB_PROXY_BASE}/trending/all/week?page=${p2}`
      ],
      null,
      resolverProvider
    );
  }

  return setCached(cacheKey, { items: result.items });
}

async function getNetflixSeriesCatalog(page = 1) {
  const safePage = Math.max(1, Number(page) || 1);
  const cacheKey = `netflix:tv:v2:${safePage}`;
  const cached = getCached(cacheKey);
  if (cached) return cached;

  const startPage = (safePage - 1) * 3 + 1;
  const { items, totalResults } = await fetchTmdbPages(
    [startPage, startPage + 1, startPage + 2].map(
      (p) =>
        `${TMDB_PROXY_BASE}/discover/tv?with_networks=213&sort_by=popularity.desc&vote_count.gte=150&without_genres=10762,10763,10764,10766,10767&page=${p}`
    ),
    'tv',
    '67movies',
    (norm, entry) => {
      norm.category = 'Netflix';
      norm.genres = ['Netflix', 'Series'];
      norm._voteCount = Number(entry.vote_count) || 0;
    }
  );

  if (safePage === 1 && items.length) {
    const heroCandidate = items.find((it) => it._voteCount >= 1000) || items[0];
    heroCandidate.featured = true;
  }
  for (const it of items) delete it._voteCount;

  return setCached(cacheKey, {
    items,
    totalResults: totalResults || items.length
  });
}

const TMDB_GENRE_IDS = {
  action: '28,10759',
  adventure: '12,10759',
  animation: '16',
  comedy: '35',
  crime: '80',
  documentary: '99',
  drama: '18',
  family: '10751',
  fantasy: '14,10765',
  horror: '27',
  mystery: '9648',
  romance: '10749',
  'sci-fi': '878,10765',
  scifi: '878,10765',
  thriller: '53'
};

const TMDB_COUNTRY_CODES = {
  india: 'IN',
  usa: 'US',
  'united states': 'US',
  uk: 'GB',
  korea: 'KR',
  'south korea': 'KR',
  japan: 'JP',
  china: 'CN',
  france: 'FR',
  spain: 'ES'
};

async function filterTmdbCatalog({ tab = 'Movies', genre = '', country = '', year = '', sort = '', page = 1 } = {}) {
  const safePage = Math.max(1, Number(page) || 1);
  const tabLower = String(tab || 'Movies').toLowerCase();
  const isSeries = tabLower === 'series' || tabLower === 'tv';
  const mediaType = isSeries ? 'tv' : 'movie';
  const qs = new URLSearchParams({
    page: String(safePage),
    sort_by:
      String(sort).toLowerCase() === 'latest'
        ? isSeries
          ? 'first_air_date.desc'
          : 'primary_release_date.desc'
        : 'popularity.desc'
  });
  const gId = TMDB_GENRE_IDS[String(genre || '').toLowerCase()];
  if (gId) qs.set('with_genres', gId.split(',')[isSeries ? 1 : 0] || gId.split(',')[0]);
  const cCode = TMDB_COUNTRY_CODES[String(country || '').toLowerCase()];
  if (cCode) qs.set('with_origin_country', cCode);
  if (/^\d{4}$/.test(String(year || '').trim())) {
    qs.set(isSeries ? 'first_air_date_year' : 'primary_release_year', String(year).trim());
  }
  const { items } = await fetchTmdbPages(
    [`${TMDB_PROXY_BASE}/discover/${mediaType}?${qs.toString()}`],
    mediaType,
    '67movies'
  );
  return { items };
}

function getTmdbFilterOptions(tabId = 2) {
  return {
    tabId: Number(tabId) || 2,
    filters: {
      genre: ['Action', 'Adventure', 'Animation', 'Comedy', 'Crime', 'Drama', 'Fantasy', 'Horror', 'Mystery', 'Romance', 'Sci-Fi', 'Thriller'],
      country: ['India', 'USA', 'UK', 'South Korea', 'Japan', 'China', 'France', 'Spain'],
      year: ['2026', '2025', '2024', '2023', '2022', '2021', '2020', '2019'],
      classify: []
    }
  };
}

async function getTmdbRankings(tabId = 2, categoryType = '', page = 1) {
  const tId = Number(tabId) || 2;
  const safePage = Math.max(1, Number(page) || 1);
  let url = `${TMDB_PROXY_BASE}/trending/movie/week?page=${safePage}`;
  let forcedType = 'movie';
  let title = 'Top Movie Rankings';

  if (tId === 5) {
    title = 'Top TV & Web Series';
    forcedType = 'tv';
    url =
      categoryType === 'top_rated'
        ? `${TMDB_PROXY_BASE}/tv/top_rated?page=${safePage}`
        : categoryType === 'netflix'
          ? `${TMDB_PROXY_BASE}/discover/tv?with_networks=213&sort_by=popularity.desc&page=${safePage}`
          : `${TMDB_PROXY_BASE}/trending/tv/week?page=${safePage}`;
  } else if (tId === 8) {
    title = 'Top Anime Rankings';
    forcedType = 'tv';
    url = `${TMDB_PROXY_BASE}/discover/tv?with_genres=16&sort_by=popularity.desc&page=${safePage}`;
  } else if (tId === 20) {
    title = 'Top Indian Rankings';
    forcedType = categoryType === 'series' ? 'tv' : 'movie';
    url = `${TMDB_PROXY_BASE}/discover/${forcedType}?with_origin_country=IN&sort_by=popularity.desc&page=${safePage}`;
  } else if (categoryType === 'top_rated') {
    url = `${TMDB_PROXY_BASE}/movie/top_rated?page=${safePage}`;
  }

  const { items } = await fetchTmdbPages([url], forcedType, '67movies');
  const categoryList =
    tId === 5
      ? [
          { type: '', name: 'Trending Series' },
          { type: 'netflix', name: 'Netflix Top' },
          { type: 'top_rated', name: 'Top Rated' }
        ]
      : tId === 20
        ? [
            { type: '', name: 'Indian Movies' },
            { type: 'series', name: 'Indian Series' }
          ]
        : [
            { type: '', name: 'Trending' },
            { type: 'top_rated', name: 'Top Rated' }
          ];

  return {
    title,
    currentCategoryType: String(categoryType || ''),
    categoryList,
    items
  };
}

async function getTmdbSearchRank() {
  const { items } = await fetchTmdbPages(
    [`${TMDB_PROXY_BASE}/trending/all/day?page=1`],
    null,
    '67movies'
  );
  return {
    hot: [{ category: 'Trending', items: items.slice(0, 12) }],
    everyoneSearch: items.slice(0, 10).map((it) => it.title)
  };
}

async function findDubsForTitle(title, type = 'movie') {
  const cleaned = cleanMatchTitle(title);
  if (!cleaned) return { dubs: [] };
  const isSeries = type === 'series' || type === 'tv';
  const cacheKey = `dubs:${isSeries ? 'tv' : 'movie'}:${cleaned.toLowerCase()}`;
  const cached = getCached(cacheKey);
  if (cached) return cached;

  const wantedType = isSeries ? 'series' : 'movie';
  const lowerClean = cleaned.toLowerCase();
  let hits = [];
  try {
    const search = await movieboxCatalog.searchCatalog(cleaned, 1);
    hits = Array.isArray(search?.items) ? search.items : [];
  } catch {
    return { dubs: [] };
  }

  const exactHits = hits.filter(
    (it) => it && it.type === wantedType && cleanMatchTitle(it.title).toLowerCase() === lowerClean
  );
  const pool = exactHits.length ? exactHits : hits.filter((it) => it && it.type === wantedType);
  const primary = pool[0] || hits[0];
  if (!primary) return setCached(cacheKey, { dubs: [] });

  const dubsMap = new Map();
  const seenLangs = new Set();
  const addDub = (d) => {
    if (!d?.id || !d?.lanName) return;
    const langKey = String(d.lanCode || d.lanName).trim().toLowerCase();
    if (dubsMap.has(d.id) || seenLangs.has(langKey)) return;
    seenLangs.add(langKey);
    dubsMap.set(d.id, d);
  };
  try {
    const det = await movieboxCatalog.getItemDetails(primary.id);
    for (const d of det?.dubs || []) addDub(d);
  } catch {}

  for (const hit of exactHits) {
    if (!hit?.id) continue;
    const tagMatch = String(hit.title || '').match(/\[([a-zA-Z -]{2,28})\](?:\s*(?:S\d|Season\s*\d).*)?\s*$/i);
    const lanName = tagMatch ? `${tagMatch[1].trim()} dub` : 'Original Audio';
    addDub({
      id: hit.id,
      subjectId: hit.subjectId || hit.id.replace(/^mb-/, ''),
      lanName,
      lanCode: /^hindi$/i.test(tagMatch?.[1]?.trim() || '') ? 'hi' : /^tamil$/i.test(tagMatch?.[1]?.trim() || '') ? 'ta' : /^telugu$/i.test(tagMatch?.[1]?.trim() || '') ? 'te' : tagMatch ? '' : 'en',
      original: !tagMatch
    });
  }

  return setCached(cacheKey, { dubs: Array.from(dubsMap.values()) });
}

async function getTmdbDetails(id, resolverProvider = '67movies') {
  const match = String(id || '').match(/^tmdb-(movie|tv)-(\d+)$/);
  if (!match) throw new Error('Invalid TMDB item ID');
  const [, mediaType, tmdbId] = match;
  const cacheKey = `tmdb-detail:${mediaType}:${tmdbId}:${resolverProvider}`;
  const cached = getCached(cacheKey);
  if (cached) return cached;

  const data = await fetchJson(`${TMDB_PROXY_BASE}/${mediaType}/${tmdbId}`, {
    Origin: 'https://flixer.gd',
    Referer: 'https://flixer.gd/'
  });
  const item = normalizeTmdbItem(data, mediaType, resolverProvider);
  if (!item) throw new Error('TMDB title not found');
  if (Array.isArray(data.genres) && data.genres.length) {
    item.genres = data.genres.map((g) => g.name).filter(Boolean);
  }
  if (mediaType === 'movie' && data.runtime) {
    item.duration = `${data.runtime}m`;
  }
  if (mediaType === 'tv' && Array.isArray(data.seasons)) {
    item.seasons = data.seasons
      .filter((s) => Number(s.season_number) > 0 && Number(s.episode_count) > 0)
      .map((s) => ({
        season: Number(s.season_number),
        title: s.name || `Season ${s.season_number}`,
        episodes: Array.from({ length: Math.min(Number(s.episode_count), 300) }, (_, idx) => {
          const epNum = idx + 1;
          return {
            id: `tmdb-tv-${tmdbId}-s${s.season_number}e${epNum}`,
            number: epNum,
            title: `Episode ${epNum}`,
            duration: 'HD',
            description: `Season ${s.season_number}, Episode ${epNum}`,
            streamUrl: '',
            sources: [],
            resolver: {
              provider: resolverProvider,
              ref: `tv/${tmdbId}`,
              season: Number(s.season_number),
              episode: epNum,
              autoRefresh: true
            }
          };
        })
      }));
    if (item.seasons.length) {
      item.duration = `${item.seasons.length} Season${item.seasons.length > 1 ? 's' : ''}`;
    }
  }

  return setCached(cacheKey, item);
}

// ---------------- 9Anime (Anikoto) ----------------

function parseAnikotoCards(html) {
  const seen = new Set();
  const items = [];
  const blocks = String(html || '').split(/(?=<(?:div|a)\b[^>]*class="[^"]*\bitem\b)/i).slice(1);
  for (const block of blocks) {
    const hrefMatch = block.match(/href="(https?:\/\/[^"]*\/watch\/([^"/?#]+)(?:\/ep-\d+)?)"/i);
    if (!hrefMatch) continue;
    const slug = hrefMatch[2];
    if (!slug || seen.has(slug)) continue;
    seen.add(slug);

    const watchUrl = hrefMatch[1].replace(/\/ep-\d+$/, '');
    const imgMatch = block.match(/<img[^>]+src="([^"]+)"[^>]*alt="([^"]*)"/i);
    const titleMatch = block.match(/class="[^"]*d-title[^"]*"[^>]*>([^<]+)</i) || block.match(/class="[^"]*name[^"]*"[^>]*>([^<]+)</i);
    const title = decodeHtml((titleMatch?.[1] || imgMatch?.[2] || slug.replace(/-[a-z0-9]{4,6}$/, '').replace(/-/g, ' ')).trim());
    const poster = imgMatch?.[1] || `/assets/posters/9anime-${encodeURIComponent(slug)}.svg`;
    const epMatch = block.match(/class="ep-status sub"[\s\S]*?<span>\s*(\d+)/i);
    const epCount = epMatch ? Number(epMatch[1]) : 1;

    items.push({
      id: `9a-${slug}`,
      slug,
      watchUrl,
      title,
      type: 'series',
      category: 'Anime',
      genres: ['Anime', '9Anime'],
      year: new Date().getFullYear(),
      rating: 'SUB/DUB',
      duration: `${epCount} Ep${epCount > 1 ? 's' : ''}`,
      featured: false,
      accent: '#ec4899',
      poster,
      backdrop: poster,
      description: `${title} on 9Anime (Anikoto).`,
      streamUrl: '',
      sources: [],
      resolver: {
        provider: '9anime',
        ref: watchUrl,
        episode: 1,
        autoRefresh: true
      },
      seasons: []
    });
  }
  return items;
}

async function get9AnimeCatalog(q = '') {
  const cacheKey = `9anime:${q.toLowerCase()}`;
  const cached = getCached(cacheKey);
  if (cached) return cached;

  let items;
  if (q) {
    const data = await fetchJson(
      `https://anikototv.to/ajax/anime/search?keyword=${encodeURIComponent(q)}`,
      { Referer: 'https://anikototv.to/', 'X-Requested-With': 'XMLHttpRequest' }
    );
    items = parseAnikotoCards(data?.result?.html || '');
  } else {
    const { text } = await fetchText('https://anikototv.to/home', { Referer: 'https://anikototv.to/' });
    items = parseAnikotoCards(text);
  }
  return setCached(cacheKey, { items });
}

async function get9AnimeDetails(id) {
  const slug = String(id || '').replace(/^9a-/, '');
  const cacheKey = `9a-detail:${slug}`;
  const cached = getCached(cacheKey);
  if (cached) return cached;

  const watchUrl = `https://anikototv.bz/watch/${slug}/ep-1`;
  const { text: html, url: finalUrl } = await fetchText(watchUrl, { Referer: 'https://anikototv.to/' });
  const origin = new URL(finalUrl).origin;
  const animeIdMatch = html.match(/data-anime-id="([^"]+)"/i);
  const titleMatch = html.match(/<h1[^>]*>([^<]+)<\/h1>/i) || html.match(/<title>Watch\s+([^<]+?)\s+English/i);
  const posterMatch = html.match(/<div class="poster"[\s\S]*?<img[^>]+src="([^"]+)"/i) || html.match(/property="og:image"\s+content="([^"]+)"/i);
  const descMatch = html.match(/class="[^"]*shorting[^"]*"[^>]*>([\s\S]*?)<\/div>/i);

  const title = decodeHtml((titleMatch?.[1] || slug).trim());
  const poster = posterMatch?.[1] || `/assets/posters/${encodeURIComponent(id)}.svg`;
  const description = decodeHtml((descMatch?.[1] || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()) || `${title} on 9Anime.`;

  let episodes = [];
  if (animeIdMatch?.[1]) {
    try {
      const epJson = await fetchJson(`${origin}/ajax/episode/list/${encodeURIComponent(animeIdMatch[1])}`, {
        Referer: finalUrl,
        'X-Requested-With': 'XMLHttpRequest'
      });
      const epHtml = epJson?.result || epJson?.html || '';
      const epMatches = [...String(epHtml).matchAll(/data-num="(\d+)"/gi)];
      const nums = Array.from(new Set(epMatches.map((m) => Number(m[1])).filter((n) => n > 0))).sort((a, b) => a - b);
      episodes = nums.map((num) => ({
        id: `9a-${slug}-e${num}`,
        number: num,
        title: `Episode ${num}`,
        duration: 'HD',
        description: `Episode ${num}`,
        streamUrl: '',
        sources: [],
        resolver: {
          provider: '9anime',
          ref: `https://anikototv.bz/watch/${slug}`,
          episode: num,
          autoRefresh: true
        }
      }));
    } catch {
      // Fallback to 1 episode below
    }
  }

  if (!episodes.length) {
    episodes = [
      {
        id: `9a-${slug}-e1`,
        number: 1,
        title: 'Episode 1',
        duration: 'HD',
        description: 'Episode 1',
        streamUrl: '',
        sources: [],
        resolver: { provider: '9anime', ref: `https://anikototv.bz/watch/${slug}`, episode: 1, autoRefresh: true }
      }
    ];
  }

  return setCached(cacheKey, {
    id: `9a-${slug}`,
    title,
    type: 'series',
    category: 'Anime',
    genres: ['Anime', '9Anime'],
    year: new Date().getFullYear(),
    rating: 'SUB/DUB',
    duration: `${episodes.length} Ep${episodes.length > 1 ? 's' : ''}`,
    poster,
    backdrop: poster,
    description,
    streamUrl: '',
    sources: [],
    resolver: { provider: '9anime', ref: `https://anikototv.bz/watch/${slug}`, episode: 1, autoRefresh: true },
    seasons: [{ season: 1, title: 'Episodes', episodes }]
  });
}

// ---------------- AnimePahe (animepahe.ch) ----------------

function parseAnimePaheCards(html) {
  const seen = new Set();
  const items = [];
  const matches = [...String(html || '').matchAll(/<a[^>]+href="(https:\/\/animepahe\.ch\/series\/([^"/]+)\/?)"[^>]*>([\s\S]{0,800}?)<\/a>/gi)];
  for (const m of matches) {
    const slug = m[2];
    if (!slug || slug === 'list-mode' || seen.has(slug)) continue;
    seen.add(slug);
    const inner = m[3];
    const imgMatch = inner.match(/<img[^>]+(?:data-src|src)="([^"]+)"/i);
    const titleMatch = inner.match(/title="([^"]+)"/i) || inner.match(/alt="([^"]+)"/i);
    const rawTitle = decodeHtml((titleMatch?.[1] || inner.replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim());
    const title = rawTitle || slug.replace(/-/g, ' ');
    const poster = imgMatch?.[1] || `/assets/posters/ap-${encodeURIComponent(slug)}.svg`;

    items.push({
      id: `ap-${slug}`,
      slug,
      title,
      type: 'series',
      category: 'Anime',
      genres: ['Anime', 'AnimePahe'],
      year: new Date().getFullYear(),
      rating: 'HD',
      duration: 'Series',
      featured: false,
      accent: '#f43f5e',
      poster,
      backdrop: poster,
      description: `${title} on AnimePahe.`,
      streamUrl: '',
      sources: [],
      resolver: {
        provider: 'animepahe',
        ref: `https://animepahe.ch/series/${slug}/`,
        episode: 1,
        autoRefresh: true
      },
      seasons: []
    });
  }
  return items;
}

async function getAnimePaheCatalog(q = '') {
  const cacheKey = `animepahe:${q.toLowerCase()}`;
  const cached = getCached(cacheKey);
  if (cached) return cached;

  const url = q
    ? `https://animepahe.ch/?s=${encodeURIComponent(q)}`
    : 'https://animepahe.ch/series/?order=update';
  const { text } = await fetchText(url, { Referer: 'https://animepahe.ch/' });
  const items = parseAnimePaheCards(text);
  return setCached(cacheKey, { items });
}

async function getAnimePaheDetails(id) {
  const slug = String(id || '').replace(/^ap-/, '');
  const cacheKey = `ap-detail:${slug}`;
  const cached = getCached(cacheKey);
  if (cached) return cached;

  const seriesUrl = `https://animepahe.ch/series/${slug}/`;
  const { text: html } = await fetchText(seriesUrl, { Referer: 'https://animepahe.ch/' });
  const titleMatch = html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i);
  const title = decodeHtml((titleMatch?.[1] || slug).replace(/<[^>]+>/g, '').trim());
  const posterMatch = html.match(/class="[^"]*thumb[^"]*"[\s\S]*?<img[^>]+(?:data-src|src)="([^"]+)"/i) || html.match(/property="og:image"\s+content="([^"]+)"/i);
  const poster = posterMatch?.[1] || `/assets/posters/${encodeURIComponent(id)}.svg`;
  const descMatch = html.match(/itemprop="description"[^>]*>([\s\S]*?)<\/div>/i);
  const description = decodeHtml((descMatch?.[1] || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()) || `${title} on AnimePahe.`;

  const epLinks = [...html.matchAll(/href="(https:\/\/animepahe\.ch\/[^"]*-episode-(\d+)-english-(?:subbed|dubbed)\/)"/gi)];
  const epMap = new Map();
  for (const m of epLinks) {
    const num = Number(m[2]);
    if (num > 0 && !epMap.has(num)) {
      epMap.set(num, m[1]);
    }
  }
  const nums = Array.from(epMap.keys()).sort((a, b) => a - b);
  const episodes = (nums.length ? nums : [1]).map((num) => ({
    id: `ap-${slug}-e${num}`,
    number: num,
    title: `Episode ${num}`,
    duration: 'HD',
    description: `Episode ${num}`,
    streamUrl: '',
    sources: [],
    resolver: {
      provider: 'animepahe',
      ref: epMap.get(num) || seriesUrl,
      episode: num,
      autoRefresh: true
    }
  }));

  return setCached(cacheKey, {
    id: `ap-${slug}`,
    title,
    type: 'series',
    category: 'Anime',
    genres: ['Anime', 'AnimePahe'],
    year: new Date().getFullYear(),
    rating: 'HD',
    duration: `${episodes.length} Ep${episodes.length > 1 ? 's' : ''}`,
    poster,
    backdrop: poster,
    description,
    streamUrl: '',
    sources: [],
    resolver: { provider: 'animepahe', ref: seriesUrl, episode: 1, autoRefresh: true },
    seasons: [{ season: 1, title: 'Episodes', episodes }]
  });
}

// ---------------- ReelShort ----------------

function normalizeReelShortBook(book) {
  const bookId = String(book?.book_id || book?.jump_param?.book_id || '').trim();
  if (!bookId) return null;
  const title = String(book.book_title || book.title || '').replace(/^高清/, '').trim() || `ReelShort ${bookId}`;
  const poster = book.book_pic || book.pic || `/assets/posters/rs-${encodeURIComponent(bookId)}.svg`;
  const chapterCount = Number(book.chapter_count || book.total || 0);
  return {
    id: `rs-${bookId}`,
    bookId,
    title,
    type: 'series',
    category: 'ShortTV',
    genres: ['Short Drama', 'ReelShort'],
    year: new Date().getFullYear(),
    rating: 'HD',
    duration: chapterCount > 0 ? `${chapterCount} Eps` : 'Short Drama',
    featured: false,
    accent: '#f59e0b',
    poster,
    backdrop: poster,
    description: String(book.special_desc || book.book_desc || `${title} short drama on ReelShort.`).trim(),
    streamUrl: '',
    sources: [],
    resolver: {
      provider: 'reelshort',
      ref: bookId,
      episode: 1,
      autoRefresh: true
    },
    seasons: []
  };
}

async function getReelShortCatalog(q = '') {
  const cacheKey = `reelshort:${q.toLowerCase()}`;
  const cached = getCached(cacheKey);
  if (cached) return cached;

  const seen = new Set();
  const items = [];
  const pushBook = (b) => {
    const norm = normalizeReelShortBook(b);
    if (!norm || seen.has(norm.bookId)) return;
    seen.add(norm.bookId);
    items.push(norm);
  };

  if (q) {
    const { text } = await fetchText(`https://www.reelshort.com/search?keywords=${encodeURIComponent(q)}`, {
      Referer: 'https://www.reelshort.com/'
    });
    const m = text.match(/<script id="__NEXT_DATA__" type="application\/json">([\s\S]*?)<\/script>/);
    if (m) {
      const pp = JSON.parse(m[1])?.props?.pageProps || {};
      for (const b of pp.books || []) pushBook(b);
      for (const b of pp.recommend || []) pushBook(b);
    }
  } else {
    const [homeRes, searchRes] = await Promise.all([
      fetchText('https://www.reelshort.com/', { Referer: 'https://www.reelshort.com/' }).catch(() => null),
      fetchText('https://www.reelshort.com/search?keywords=love', { Referer: 'https://www.reelshort.com/' }).catch(() => null)
    ]);
    if (homeRes) {
      const m = homeRes.text.match(/<script id="__NEXT_DATA__" type="application\/json">([\s\S]*?)<\/script>/);
      if (m) {
        const hall = JSON.parse(m[1])?.props?.pageProps?.fallback?.['/api/ms/hall/webInfo'];
        for (const b of hall?.banners || []) pushBook(b);
      }
    }
    if (searchRes) {
      const m = searchRes.text.match(/<script id="__NEXT_DATA__" type="application\/json">([\s\S]*?)<\/script>/);
      if (m) {
        const pp = JSON.parse(m[1])?.props?.pageProps || {};
        for (const b of pp.books || []) pushBook(b);
        for (const b of pp.recommend || []) pushBook(b);
      }
    }
  }

  return setCached(cacheKey, { items });
}

async function getReelShortDetails(id) {
  const bookId = String(id || '').replace(/^rs-/, '');
  const cacheKey = `rs-detail:${bookId}`;
  const cached = getCached(cacheKey);
  if (cached) return cached;

  const data = await fetchJson(
    `https://www.reelshort.com/api/video/book/getBookInfo?book_id=${encodeURIComponent(bookId)}`,
    { Referer: 'https://www.reelshort.com/' }
  );
  const info = data?.data || {};
  const title = String(info.book_title || `ReelShort ${bookId}`).trim();
  const chapters = Array.isArray(info.online_base) ? info.online_base : [];
  const total = chapters.length || Number(info.total) || 1;
  const paidStart = Number(info.paid_start || 0);
  const freeCount = paidStart > 1 ? paidStart - 1 : total;
  const episodes = Array.from({ length: Math.min(freeCount, 100) }, (_, idx) => {
    const epNum = idx + 1;
    return {
      id: `rs-${bookId}-e${epNum}`,
      number: epNum,
      title: `Episode ${epNum}`,
      duration: 'Short',
      description: `Chapter ${epNum}${paidStart > 0 ? ` (Free up to ${paidStart - 1})` : ''}`,
      streamUrl: '',
      sources: [],
      resolver: {
        provider: 'reelshort',
        ref: bookId,
        episode: epNum,
        autoRefresh: true
      }
    };
  });

  return setCached(cacheKey, {
    id: `rs-${bookId}`,
    title,
    type: 'series',
    category: 'ShortTV',
    genres: ['Short Drama', 'ReelShort'],
    year: new Date().getFullYear(),
    rating: 'HD',
    duration: `${total} Chapters`,
    poster: info.book_pic || `/assets/posters/rs-${encodeURIComponent(bookId)}.svg`,
    backdrop: info.book_pic || `/assets/posters/rs-${encodeURIComponent(bookId)}-wide.svg`,
    description: String(info.special_desc || `${title} on ReelShort.`).trim(),
    streamUrl: '',
    sources: [],
    resolver: { provider: 'reelshort', ref: bookId, episode: 1, autoRefresh: true },
    seasons: [{ season: 1, title: `Free Episodes (${episodes.length})`, episodes }]
  });
}

// ---------------- Dramika ----------------

function parseDramikaCards(html) {
  const seen = new Set();
  const items = [];
  const matches = [...String(html || '').matchAll(/<a[^>]+href="(https:\/\/dramika\.com\/(drama|movie|tvshow)\/([^"/]+)\/?)"[^>]*>([\s\S]{0,4000}?)<\/a>/gi)];
  for (const m of matches) {
    const url = m[1];
    const kind = m[2].toLowerCase();
    const slug = m[3];
    if (!slug || seen.has(slug)) continue;
    seen.add(slug);

    const inner = m[4];
    const dataSrc = inner.match(/data-src="([^"]+)"/i)?.[1];
    const src = inner.match(/\ssrc="(https?:\/\/[^"]+)"/i)?.[1];
    const poster = dataSrc || src || `/assets/posters/dr-${encodeURIComponent(slug)}.svg`;
    const altTitle = inner.match(/alt="(?:Poster for\s*)?([^"]+)"/i)?.[1];
    const heading = inner.match(/<(?:h2|h3|p|span)[^>]*>([^<]{2,120})<\/(?:h2|h3|p|span)>/i)?.[1];
    const title = decodeHtml((heading || altTitle || slug.replace(/-/g, ' ')).trim());
    const isSeries = kind !== 'movie';

    items.push({
      id: `dr-${kind}-${slug}`,
      dramikaUrl: url,
      title,
      type: isSeries ? 'series' : 'movie',
      category: isSeries ? 'TV' : 'Movie',
      genres: ['Drama', 'Dramika'],
      year: new Date().getFullYear(),
      rating: 'HD',
      duration: isSeries ? 'Series' : 'Movie',
      featured: false,
      accent: '#a855f7',
      poster,
      backdrop: poster,
      description: `${title} on Dramika.`,
      streamUrl: '',
      sources: [],
      resolver: {
        provider: 'dramika',
        ref: url,
        ...(isSeries ? { season: 1, episode: 1 } : {}),
        autoRefresh: true
      },
      seasons: []
    });
  }
  return items;
}

async function getDramikaCatalog(tab = 'Home', q = '') {
  const cacheKey = `dramika:${tab.toLowerCase()}:${q.toLowerCase()}`;
  const cached = getCached(cacheKey);
  if (cached) return cached;

  let url = 'https://dramika.com/dramas/';
  if (q) url = `https://dramika.com/?s=${encodeURIComponent(q)}`;
  else if (String(tab).toLowerCase() === 'movies') url = 'https://dramika.com/movies/';
  else if (String(tab).toLowerCase() === 'series') url = 'https://dramika.com/tvshows/';

  const { text } = await fetchText(url, { Referer: 'https://dramika.com/' });
  const items = parseDramikaCards(text);
  return setCached(cacheKey, { items });
}

async function getDramikaDetails(id) {
  const match = String(id || '').match(/^dr-(drama|movie|tvshow)-(.+)$/);
  if (!match) throw new Error('Invalid Dramika ID');
  const [, kind, slug] = match;
  const pageUrl = `https://dramika.com/${kind}/${slug}/`;
  const cacheKey = `dr-detail:${kind}:${slug}`;
  const cached = getCached(cacheKey);
  if (cached) return cached;

  const { text: html } = await fetchText(pageUrl, { Referer: 'https://dramika.com/' });
  const titleMatch = html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i);
  const title = decodeHtml((titleMatch?.[1] || slug).replace(/<[^>]+>/g, '').trim());
  const posterMatch = html.match(/property="og:image"\s+content="([^"]+)"/i) || html.match(/data-src="([^"]+)"/i);
  const poster = posterMatch?.[1] || `/assets/posters/${encodeURIComponent(id)}.svg`;

  const isSeries = kind !== 'movie';
  const epMatches = [...html.matchAll(/-episode-(\d+)\//gi)];
  const epNums = Array.from(new Set(epMatches.map((m) => Number(m[1])).filter((n) => n > 0))).sort((a, b) => a - b);
  const episodes = isSeries
    ? (epNums.length ? epNums : [1]).map((num) => ({
        id: `${id}-e${num}`,
        number: num,
        title: `Episode ${num}`,
        duration: 'HD',
        description: `Episode ${num}`,
        streamUrl: '',
        sources: [],
        resolver: { provider: 'dramika', ref: pageUrl, season: 1, episode: num, autoRefresh: true }
      }))
    : [];

  return setCached(cacheKey, {
    id,
    title,
    type: isSeries ? 'series' : 'movie',
    category: isSeries ? 'TV' : 'Movie',
    genres: ['Drama', 'Dramika'],
    year: new Date().getFullYear(),
    rating: 'HD',
    duration: isSeries ? `${episodes.length} Eps` : 'Movie',
    poster,
    backdrop: poster,
    description: `${title} on Dramika.`,
    streamUrl: '',
    sources: [],
    resolver: { provider: 'dramika', ref: pageUrl, ...(isSeries ? { season: 1, episode: 1 } : {}), autoRefresh: true },
    seasons: isSeries ? [{ season: 1, title: 'Episodes', episodes }] : []
  });
}

// ---------------- YouTube ----------------

function extractJsonObjectAfter(text, marker) {
  const idx = text.indexOf(marker);
  if (idx < 0) return null;
  const start = text.indexOf('{', idx);
  if (start < 0) return null;
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = start; i < text.length; i += 1) {
    const ch = text[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inString = false;
    } else if (ch === '"') {
      inString = true;
    } else if (ch === '{') {
      depth += 1;
    } else if (ch === '}') {
      depth -= 1;
      if (depth === 0) {
        try {
          return JSON.parse(text.slice(start, i + 1));
        } catch {
          return null;
        }
      }
    }
  }
  return null;
}

function collectYouTubeVideos(node, out = [], seen = new Set()) {
  if (!node || typeof node !== 'object') return out;
  if (Array.isArray(node)) {
    for (const item of node) collectYouTubeVideos(item, out, seen);
    return out;
  }
  if (node.videoRenderer && node.videoRenderer.videoId) {
    const v = node.videoRenderer;
    if (!seen.has(v.videoId)) {
      seen.add(v.videoId);
      const title =
        v.title?.runs?.map((r) => r.text).join('') ||
        v.title?.simpleText ||
        `YouTube ${v.videoId}`;
      const channel = v.ownerText?.runs?.[0]?.text || 'YouTube';
      const duration = v.lengthText?.simpleText || 'HD';
      const thumb = v.thumbnail?.thumbnails?.[v.thumbnail.thumbnails.length - 1]?.url || `https://i.ytimg.com/vi/${v.videoId}/hqdefault.jpg`;
      out.push({
        id: `yt-${v.videoId}`,
        videoId: v.videoId,
        title,
        type: 'movie',
        category: 'YouTube',
        genres: ['YouTube', channel],
        year: new Date().getFullYear(),
        rating: 'YT',
        duration,
        featured: false,
        accent: '#ef4444',
        poster: thumb,
        backdrop: thumb,
        description: `${channel} • ${v.viewCountText?.simpleText || 'YouTube Video'}`,
        streamUrl: '',
        sources: [],
        resolver: {
          provider: 'youtube',
          ref: v.videoId,
          autoRefresh: true
        },
        seasons: []
      });
    }
  }
  for (const val of Object.values(node)) {
    if (val && typeof val === 'object') collectYouTubeVideos(val, out, seen);
  }
  return out;
}

async function getYouTubeCatalog(q = '') {
  const query = q || 'official movie trailer 4k';
  const cacheKey = `youtube:${query.toLowerCase()}`;
  const cached = getCached(cacheKey);
  if (cached) return cached;

  const { text } = await fetchText(`https://www.youtube.com/results?search_query=${encodeURIComponent(query)}`);
  const data = extractJsonObjectAfter(text, 'var ytInitialData =') || extractJsonObjectAfter(text, 'ytInitialData =');
  const items = collectYouTubeVideos(data).slice(0, 40);
  return setCached(cacheKey, { items });
}

// ---------------- Unified Dispatcher ----------------

async function getProviderCatalog(source = 'moviebox', tab = 'Home', q = '', page = 1) {
  const src = String(source || 'moviebox').toLowerCase();
  if (src === 'moviebox' || src === 'moviebox_shorttv') {
    return q ? movieboxCatalog.searchCatalog(q, page) : movieboxCatalog.getTabCatalog(tab || 'Home', page);
  }
  if (src === '67movies' || src === 'flixer' || src === 'bingr' || src === 'tmdb') {
    const provider = src === 'tmdb' ? '67movies' : src;
    return getTmdbCatalog(tab, q, page, provider);
  }
  if (src === '9anime') {
    return get9AnimeCatalog(q);
  }
  if (src === 'animepahe') {
    return getAnimePaheCatalog(q);
  }
  if (src === 'reelshort') {
    return getReelShortCatalog(q);
  }
  if (src === 'dramika') {
    return getDramikaCatalog(tab, q);
  }
  if (src === 'youtube') {
    return getYouTubeCatalog(q);
  }
  return movieboxCatalog.getTabCatalog(tab || 'Home', page);
}

async function getItemDetails(id) {
  const str = String(id || '');
  if (str.startsWith('mb-')) return movieboxCatalog.getItemDetails(str);
  if (str.startsWith('tmdb-')) return getTmdbDetails(str, '67movies');
  if (str.startsWith('9a-')) return get9AnimeDetails(str);
  if (str.startsWith('ap-')) return getAnimePaheDetails(str);
  if (str.startsWith('rs-')) return getReelShortDetails(str);
  if (str.startsWith('dr-')) return getDramikaDetails(str);
  return null;
}

function cleanMatchTitle(rawTitle) {
  return String(rawTitle || '')
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/\([^)]*\)/g, ' ')
    .replace(/\b(?:S\d{1,2}\s*[-–to]+\s*S?\d{1,2}|Season\s*\d{1,2}(?:\s*[-–to]+\s*\d{1,2})?|S\d{1,2})\b/gi, ' ')
    .replace(/\b(?:Hindi\s*Dubbed|Hindi|Tamil|Telugu|Malayalam|Kannada|English|Dual\s*Audio|Multi\s*Audio|Dubbed|CAM|HDCAM|HDRip|WEB-?DL|2160p|1080p|720p|480p|360p)\b/gi, ' ')
    .replace(/[-:|]+\s*$/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

async function resolveHdCompanionStreams({ title, type = 'movie', year = null, season = 1, episode = 1, resolveMedia }) {
  const cleaned = cleanMatchTitle(title);
  if (!cleaned || typeof resolveMedia !== 'function') return { streams: [] };
  const isSeries = type === 'series' || type === 'tv';
  const cacheKey = `hd:${isSeries ? 'tv' : 'movie'}:${cleaned.toLowerCase()}:${year || ''}:${season || 1}:${episode || 1}`;
  const cached = getCached(cacheKey);
  if (cached) return cached;

  let tmdbResults = [];
  try {
    const searchRes = await getTmdbCatalog('Home', cleaned, 1, '67movies');
    tmdbResults = Array.isArray(searchRes?.items) ? searchRes.items : [];
  } catch {
    return { streams: [] };
  }

  const wantedType = isSeries ? 'series' : 'movie';
  const lowerClean = cleaned.toLowerCase();
  const match =
    tmdbResults.find((it) => {
      if (it.type !== wantedType) return false;
      const sameTitle = cleanMatchTitle(it.title).toLowerCase() === lowerClean;
      const nearYear = !year || !it.year || Math.abs(Number(it.year) - Number(year)) <= 1;
      return sameTitle && nearYear;
    }) ||
    tmdbResults.find((it) => it.type === wantedType && cleanMatchTitle(it.title).toLowerCase() === lowerClean) ||
    tmdbResults.find((it) => it.type === wantedType) ||
    tmdbResults[0];

  if (!match?.resolver?.ref) {
    return setCached(cacheKey, { streams: [] });
  }

  const baseInput = {
    provider: '67movies',
    ref: match.resolver.ref,
    ...(isSeries ? { season: Math.max(1, Number(season) || 1), episode: Math.max(1, Number(episode) || 1) } : {})
  };

  const tryServer = async (serverId, defaultQualityLabel, timeoutMs = 16000) => {
    try {
      const res = await Promise.race([
        resolveMedia({ ...baseInput, selected_server: serverId }),
        new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), timeoutMs))
      ]);
      const list = Array.isArray(res?.streams) ? res.streams : [];
      return list
        .filter((s) => s && s.url)
        .map((s) => ({
          ...s,
          codecs:
            Array.isArray(s.codecs) && s.codecs.length
              ? s.codecs
              : /h265|hevc|hev1/i.test(String(s.url || ''))
                ? ['h265']
                : [],
          companion: true,
          quality:
            !s.quality || /^auto$/i.test(String(s.quality).trim())
              ? defaultQualityLabel
              : s.quality,
          server: `${serverId} HD`
        }));
    } catch {
      return [];
    }
  };

  const [vidlinkStreams, cinezoStreams, embed2Streams] = await Promise.all([
    tryServer('vidlinkpro', '480p', 12000),
    tryServer('cinezo', '1080p', 12000),
    tryServer('2embed', '720p', 2500)
  ]);

  const combined = [...vidlinkStreams, ...cinezoStreams, ...embed2Streams];
  const payload = {
    tmdbId: match.tmdbId,
    tmdbTitle: match.title,
    streams: combined
  };
  return combined.length > 0 ? setCached(cacheKey, payload) : payload;
}

module.exports = {
  getProviderCatalog,
  getTmdbCatalog,
  getNetflixSeriesCatalog,
  filterTmdbCatalog,
  getTmdbFilterOptions,
  getTmdbRankings,
  getTmdbSearchRank,
  findDubsForTitle,
  getItemDetails,
  resolveHdCompanionStreams
};
