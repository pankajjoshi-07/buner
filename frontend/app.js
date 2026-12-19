const TABS = [
  { id: 'Home', label: 'Home', group: 'Browse' },
  { id: 'Movies', label: 'Movies', group: 'Browse' },
  { id: 'Series', label: 'Series', group: 'Browse' },
  { id: 'Anime', label: 'Anime', group: 'Browse' },
  { id: 'ShortTV', label: 'ShortTV', group: 'Browse' },
  { id: 'Kids', label: 'Kids', group: 'Browse' },
  { id: 'Indian', label: 'Indian', group: 'Browse' },
  { id: 'Hindi', label: 'Hindi', group: 'Browse' },
  { id: 'Asian', label: 'Asian', group: 'Browse' },
  { id: 'Western', label: 'Western', group: 'Browse' },
  { id: 'Rankings', label: 'Rankings', group: 'Discover' },
  { id: 'DailyPicks', label: 'Daily Picks', group: 'Discover' },
  { id: 'FightZone', label: 'FightZone', group: 'Discover' },
  { id: 'Football', label: 'Football', group: 'Discover' },
  { id: 'Cricket', label: 'Cricket', group: 'Discover' },
  { id: 'Music', label: 'Music', group: 'Discover' },
  { id: 'Education', label: 'Education', group: 'Discover' },
  { id: 'MyList', label: 'My List', group: 'Library' },
  { id: 'Downloads', label: 'Downloads', group: 'Library' },
  { id: 'Me', label: 'Me', group: 'Library' }
];

const state = {
  activeTab: 'Home',
  activeSource: 'moviebox',
  searchQuery: '',
  currentPage: 1,
  filters: { genre: '', country: '', year: '', classify: '', sort: '' },
  filterOptionsCache: {},
  trendingSearches: [],
  rankingTabId: 2,
  rankingCategoryType: '',
  preferredHeight: localStorage.getItem('nm_preferred_height') || '',
  allItems: [],
  items: [],
  watchlist: [],
  history: [],
  downloads: [],
  selectedItem: null,
  selectedSeason: 1,
  playingContext: null,
  lastProgressSentAt: 0,
  hlsInstance: null,
  dashInstance: null,
  dubSyncAudio: null,
  dubSyncCleanup: null,
  upNextTimer: null,
  subtitlesEnabled: false,
  resolvers: [],
  resolverMeta: null,
  selectedResolverId: '',
  lastResolved: null
};

const els = {
  sidebarToggleBtn: document.getElementById('sidebarToggleBtn'),
  sidebarBackdrop: document.getElementById('sidebarBackdrop'),
  appSidebar: document.getElementById('appSidebar'),
  navTabs: document.getElementById('navTabs'),
  brandBtn: document.getElementById('brandBtn'),
  searchInput: document.getElementById('searchInput'),
  heroSection: document.getElementById('heroSection'),
  continueSection: document.getElementById('continueSection'),
  continueGrid: document.getElementById('continueGrid'),
  mainSection: document.getElementById('mainSection'),
  trendingSearchBar: document.getElementById('trendingSearchBar'),
  trendingChips: document.getElementById('trendingChips'),
  apkFilterBar: document.getElementById('apkFilterBar'),
  filterGenreSelect: document.getElementById('filterGenreSelect'),
  filterCountrySelect: document.getElementById('filterCountrySelect'),
  filterYearSelect: document.getElementById('filterYearSelect'),
  filterClassifySelect: document.getElementById('filterClassifySelect'),
  filterSortSelect: document.getElementById('filterSortSelect'),
  filterResetBtn: document.getElementById('filterResetBtn'),
  sectionTitle: document.getElementById('sectionTitle'),
  sectionCount: document.getElementById('sectionCount'),
  catalogGrid: document.getElementById('catalogGrid'),
  loadMoreWrap: document.getElementById('loadMoreWrap'),
  loadMoreBtn: document.getElementById('loadMoreBtn'),
  emptyState: document.getElementById('emptyState'),
  emptyMessage: document.getElementById('emptyMessage'),
  rankingsSection: document.getElementById('rankingsSection'),
  rankingsTitle: document.getElementById('rankingsTitle'),
  rankingTabSelect: document.getElementById('rankingTabSelect'),
  rankingCategoryTabs: document.getElementById('rankingCategoryTabs'),
  rankingsGrid: document.getElementById('rankingsGrid'),
  meSection: document.getElementById('meSection'),
  meWatchlistCount: document.getElementById('meWatchlistCount'),
  meHistoryCount: document.getElementById('meHistoryCount'),
  meDownloadsCount: document.getElementById('meDownloadsCount'),
  meResolversCount: document.getElementById('meResolversCount'),
  meQualitySelect: document.getElementById('meQualitySelect'),
  meCustomQualityRow: document.getElementById('meCustomQualityRow'),
  meCustomQualityInput: document.getElementById('meCustomQualityInput'),
  meCustomQualityBtn: document.getElementById('meCustomQualityBtn'),
  meClearHistoryBtn: document.getElementById('meClearHistoryBtn'),
  downloadsSection: document.getElementById('downloadsSection'),
  downloadsCount: document.getElementById('downloadsCount'),
  downloadsList: document.getElementById('downloadsList'),
  resolversSection: document.getElementById('resolversSection'),
  resolversSubtitle: document.getElementById('resolversSubtitle'),
  resolversCount: document.getElementById('resolversCount'),
  resolversGrid: document.getElementById('resolversGrid'),
  resolverHintText: document.getElementById('resolverHintText'),
  resolverPrepareBtn: document.getElementById('resolverPrepareBtn'),
  resolverLoadServersBtn: document.getElementById('resolverLoadServersBtn'),
  resolverForm: document.getElementById('resolverForm'),
  resolverProviderSelect: document.getElementById('resolverProviderSelect'),
  resolverRefInput: document.getElementById('resolverRefInput'),
  resolverSeasonField: document.getElementById('resolverSeasonField'),
  resolverSeasonInput: document.getElementById('resolverSeasonInput'),
  resolverEpisodeField: document.getElementById('resolverEpisodeField'),
  resolverEpisodeInput: document.getElementById('resolverEpisodeInput'),
  resolverServerField: document.getElementById('resolverServerField'),
  resolverServerSelect: document.getElementById('resolverServerSelect'),
  resolverHeightSelect: document.getElementById('resolverHeightSelect'),
  resolverPurposeSelect: document.getElementById('resolverPurposeSelect'),
  resolverSubmitBtn: document.getElementById('resolverSubmitBtn'),
  resolverStatus: document.getElementById('resolverStatus'),
  resolverResultBox: document.getElementById('resolverResultBox'),
  resolverResultTitle: document.getElementById('resolverResultTitle'),
  resolverResultMeta: document.getElementById('resolverResultMeta'),
  resolverSaveLibraryBtn: document.getElementById('resolverSaveLibraryBtn'),
  resolverStreamsList: document.getElementById('resolverStreamsList'),
  resolverLogsDetails: document.getElementById('resolverLogsDetails'),
  resolverLogsPre: document.getElementById('resolverLogsPre'),
  detailModal: document.getElementById('detailModal'),
  detailPoster: document.getElementById('detailPoster'),
  detailBadge: document.getElementById('detailBadge'),
  detailYear: document.getElementById('detailYear'),
  detailDuration: document.getElementById('detailDuration'),
  detailRating: document.getElementById('detailRating'),
  detailTitle: document.getElementById('detailTitle'),
  detailGenres: document.getElementById('detailGenres'),
  detailDesc: document.getElementById('detailDesc'),
  detailPlayBtn: document.getElementById('detailPlayBtn'),
  detailTrailerBtn: document.getElementById('detailTrailerBtn'),
  detailWatchlistBtn: document.getElementById('detailWatchlistBtn'),
  detailDownloadBtn: document.getElementById('detailDownloadBtn'),
  playerDownloadBtn: document.getElementById('playerDownloadBtn'),
  fileDialog: document.getElementById('downloadQualityDialog'),
  fileLabel: document.getElementById('downloadMediaLabel'),
  fileList: document.getElementById('downloadQualityList'),
  fileStatus: document.getElementById('downloadQualityStatus'),
  fileConfirm: document.getElementById('confirmPlayerDownload'),
  pickPanel: document.getElementById('downloadEpisodePicker'),
  pickSeason: document.getElementById('pickSeason'),
  pickEpisodes: document.getElementById('pickEpisodes'),
  pickCount: document.getElementById('pickCount'),
  pickAll: document.getElementById('pickAll'),
  pickClear: document.getElementById('pickClear'),
  downloadMissing: document.getElementById('downloadMissing'),
  pickSeries: document.getElementById('pickSeries'),
  pickPages: document.getElementById('pickPages'),
  pickPrev: document.getElementById('pickPrev'),
  pickNext: document.getElementById('pickNext'),
  pickPage: document.getElementById('pickPage'),
  downloadProgress: document.getElementById('downloadProgress'),
  downloadTitle: document.getElementById('downloadTitle'),
  downloadStatus: document.getElementById('downloadStatus'),
  downloadMeter: document.getElementById('downloadMeter'),
  downloadCancel: document.getElementById('downloadCancel'),
  detailDeleteBtn: document.getElementById('detailDeleteBtn'),
  detailDubsWrap: document.getElementById('detailDubsWrap'),
  detailDubsList: document.getElementById('detailDubsList'),
  detailCastWrap: document.getElementById('detailCastWrap'),
  detailCastList: document.getElementById('detailCastList'),
  detailRecWrap: document.getElementById('detailRecWrap'),
  detailRecGrid: document.getElementById('detailRecGrid'),
  staffModal: document.getElementById('staffModal'),
  staffModalTitle: document.getElementById('staffModalTitle'),
  staffModalBio: document.getElementById('staffModalBio'),
  staffGrid: document.getElementById('staffGrid'),
  episodesSection: document.getElementById('episodesSection'),
  toggleAddEpBtn: document.getElementById('toggleAddEpBtn'),
  addEpisodeForm: document.getElementById('addEpisodeForm'),
  epVideoFileInput: document.getElementById('epVideoFileInput'),
  epSubFileInput: document.getElementById('epSubFileInput'),
  addEpStatus: document.getElementById('addEpStatus'),
  cancelAddEpBtn: document.getElementById('cancelAddEpBtn'),
  submitAddEpBtn: document.getElementById('submitAddEpBtn'),
  seasonTabs: document.getElementById('seasonTabs'),
  episodesList: document.getElementById('episodesList'),
  playerModal: document.getElementById('playerModal'),
  playerTitle: document.getElementById('playerTitle'),
  playerFormatBadge: document.getElementById('playerFormatBadge'),
  playerSubtitle: document.getElementById('playerSubtitle'),
  playerBackBtn: document.getElementById('playerBackBtn'),
  audioSelect: document.getElementById('audioSelect'),
  playerQualityBar: document.getElementById('playerQualityBar'),
  playerQualityPills: document.getElementById('playerQualityPills'),
  subtitleSelect: document.getElementById('subtitleSelect'),
  subtitleBtn: document.getElementById('subtitleBtn'),
  pipBtn: document.getElementById('pipBtn'),
  playerLayout: document.getElementById('playerLayout'),
  videoPlayer: document.getElementById('videoPlayer'),
  upNextOverlay: document.getElementById('upNextOverlay'),
  upNextCountdown: document.getElementById('upNextCountdown'),
  upNextLabel: document.getElementById('upNextLabel'),
  upNextPlayBtn: document.getElementById('upNextPlayBtn'),
  upNextCancelBtn: document.getElementById('upNextCancelBtn'),
  playerErrorBanner: document.getElementById('playerErrorBanner'),
  playerErrorText: document.getElementById('playerErrorText'),
  playerRetryBtn: document.getElementById('playerRetryBtn'),
  playerEpisodesPanel: document.getElementById('playerEpisodesPanel'),
  playerSeasonSelect: document.getElementById('playerSeasonSelect'),
  playerEpisodesList: document.getElementById('playerEpisodesList'),
  speedSelect: document.getElementById('speedSelect'),
  nextEpisodeBtn: document.getElementById('nextEpisodeBtn'),
  addModal: document.getElementById('addModal'),
  addMediaForm: document.getElementById('addMediaForm'),
  videoFileInput: document.getElementById('videoFileInput'),
  subFileInput: document.getElementById('subFileInput'),
  streamUrlInput: document.getElementById('streamUrlInput'),
  addFormStatus: document.getElementById('addFormStatus'),
  addSubmitBtn: document.getElementById('addSubmitBtn'),
  toast: document.getElementById('toast')
};

function getApiBase() {
  return String(window.APP_CONFIG?.API_BASE_URL || '').trim().replace(/\/+$/, '');
}

function apiUrl(pathOrUrl) {
  const val = String(pathOrUrl || '');
  if (!val || /^https?:\/\//i.test(val)) return val;
  const base = getApiBase();
  if (!base) return val;
  if (val.startsWith('/api/') || val.startsWith('/assets/posters/')) {
    return `${base}${val}`;
  }
  return val;
}

function normalizeServerItem(item) {
  if (!item || typeof item !== 'object') return item;
  if (item.poster) item.poster = apiUrl(item.poster);
  if (item.backdrop) item.backdrop = apiUrl(item.backdrop);
  if (item.streamUrl) item.streamUrl = apiUrl(item.streamUrl);
  if (item.subtitleUrl) item.subtitleUrl = apiUrl(item.subtitleUrl);
  if (item.proxyUrl) item.proxyUrl = apiUrl(item.proxyUrl);
  if (Array.isArray(item.sources)) {
    item.sources = item.sources.map((s) => (s && s.url ? { ...s, url: apiUrl(s.url) } : s));
  }
  if (Array.isArray(item.recommendations)) {
    item.recommendations = item.recommendations.map(normalizeServerItem);
  }
  if (Array.isArray(item.seasons)) {
    for (const season of item.seasons) {
      if (Array.isArray(season?.episodes)) {
        season.episodes = season.episodes.map(normalizeServerItem);
      }
    }
  }
  return item;
}

function normalizeApiResponse(data) {
  if (!data || typeof data !== 'object') return data;
  if (Array.isArray(data.items)) data.items.forEach(normalizeServerItem);
  if (data.item) normalizeServerItem(data.item);
  if (Array.isArray(data.downloads)) data.downloads.forEach(normalizeServerItem);
  if (Array.isArray(data.streams)) {
    data.streams = data.streams.map((s) => (s && s.proxyUrl ? { ...s, proxyUrl: apiUrl(s.proxyUrl) } : s));
  }
  if (Array.isArray(data.captions)) {
    data.captions = data.captions.map((c) => (c && c.proxyUrl ? { ...c, proxyUrl: apiUrl(c.proxyUrl) } : c));
  }
  return data;
}

const clientCache = {
  details: new Map(),
  resolve: new Map(),
  TTL_MS: 3 * 60 * 1000
};

function getFreshCacheEntry(map, key) {
  const entry = map.get(key);
  if (!entry) return null;
  if (Date.now() - entry.ts > clientCache.TTL_MS) {
    map.delete(key);
    return null;
  }
  return entry.promise;
}

function fetchItemDetailsCached(itemId) {
  const id = String(itemId || '');
  if (!id) return Promise.resolve(null);
  const existing = getFreshCacheEntry(clientCache.details, id);
  if (existing) return existing;
  const p = api('/api/items/' + encodeURIComponent(id)).catch((err) => {
    clientCache.details.delete(id);
    throw err;
  });
  clientCache.details.set(id, { ts: Date.now(), promise: p });
  return p;
}

function getClientResolveKey(body = {}) {
  return [
    String(body.provider || '').toLowerCase(),
    String(body.ref || body.detailPath || '').trim(),
    Number(body.season || 0) || 0,
    Number(body.episode || 0) || 0,
    String(body.selected_server || '').toLowerCase(),
    Number(body.preferred_height || 0) || 0
  ].join('|');
}

function resolveStreamCached(body) {
  const key = getClientResolveKey(body);
  const existing = getFreshCacheEntry(clientCache.resolve, key);
  if (existing) return existing;
  const p = api('/api/resolvers/resolve', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  })
    .then((res) => {
      if (!res?.streams?.length) clientCache.resolve.delete(key);
      return res;
    })
    .catch((err) => {
      clientCache.resolve.delete(key);
      throw err;
    });
  clientCache.resolve.set(key, { ts: Date.now(), promise: p });
  return p;
}

function prefetchPlayable(item, seasonNumber = null, episode = null) {
  if (!item || !item.id) return;
  const resolver =
    episode?.resolver ||
    (item.resolver && item.type === 'series'
      ? { ...item.resolver, season: seasonNumber || item.resolver.season || 1, episode: episode?.number || item.resolver.episode || 1 }
      : item.resolver);
  if (resolver) {
    const body = { ...resolver, title: item.title, type: item.type, year: item.year };
    if (state.preferredHeight && !body.preferred_height) {
      body.preferred_height = Number(state.preferredHeight);
    }
    resolveStreamCached(body).catch(() => {});
  }
  if (/^(?:mb|tmdb|9a|ap|rs|dr)-/.test(item.id) && (!item.seasons || !item.seasons.length)) {
    fetchItemDetailsCached(item.id).catch(() => {});
  }
}

async function api(url, options = {}) {
  let res;
  try {
    res = await fetch(apiUrl(url), options);
    if ((res.status === 530 || res.status === 502) && window.APP_CONFIG?.FALLBACK_API_BASE_URL && getApiBase() !== window.APP_CONFIG.FALLBACK_API_BASE_URL) {
      throw new Error('Tunnel unavailable');
    }
  } catch (err) {
    const fallback = String(window.APP_CONFIG?.FALLBACK_API_BASE_URL || '').trim().replace(/\/+$/, '');
    if (fallback && getApiBase() && getApiBase() !== fallback) {
      window.APP_CONFIG.API_BASE_URL = fallback;
      try { localStorage.removeItem('burner.api_base'); } catch {}
      res = await fetch(apiUrl(url), options);
    } else {
      throw err;
    }
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || `Request failed (${res.status})`);
  }
  return normalizeApiResponse(data);
}

/** Upload a binary video or subtitle file to the backend and return the JSON payload. */
async function uploadBinaryAsset(endpoint, file, statusEl) {
  if (statusEl) statusEl.textContent = `Uploading ${file.name}...`;
  const res = await fetch(apiUrl(endpoint), {
    method: 'POST',
    headers: {
      'Content-Type': 'application/octet-stream',
      'X-Filename': encodeURIComponent(file.name)
    },
    body: file
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Upload failed');
  return data;
}

let toastTimer = null;
function showToast(msg) {
  els.toast.textContent = msg;
  els.toast.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => els.toast.classList.add('hidden'), 2600);
}

function formatTime(seconds) {
  const s = Math.floor(seconds || 0);
  const mins = Math.floor(s / 60);
  const secs = s % 60;
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

function closeMobileSidebar() {
  document.body.classList.remove('sidebar-open');
  els.sidebarBackdrop?.classList.add('hidden');
}

if (els.sidebarToggleBtn) {
  els.sidebarToggleBtn.addEventListener('click', () => {
    if (window.innerWidth <= 900) {
      const opening = !document.body.classList.contains('sidebar-open');
      document.body.classList.toggle('sidebar-open', opening);
      els.sidebarBackdrop?.classList.toggle('hidden', !opening);
    } else {
      document.body.classList.toggle('sidebar-collapsed');
    }
  });
}

if (els.sidebarBackdrop) {
  els.sidebarBackdrop.addEventListener('click', closeMobileSidebar);
}

function renderTabs() {
  els.navTabs.innerHTML = '';
  let lastGroup = '';
  for (const tab of TABS) {
    if (tab.group && tab.group !== lastGroup) {
      lastGroup = tab.group;
      const label = document.createElement('div');
      label.className = 'sidebar-group-label';
      label.textContent = tab.group;
      els.navTabs.appendChild(label);
    }
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `nav-tab${state.activeTab === tab.id ? ' active' : ''}`;
    btn.textContent = tab.label;
    btn.addEventListener('click', () => {
      state.activeTab = tab.id;
      state.currentPage = 1;
      closeMobileSidebar();
      renderTabs();
      loadCatalog();
    });
    els.navTabs.appendChild(btn);
  }
}

async function loadCatalog(append = false) {
  if (!append) state.currentPage = 1;
  const params = new URLSearchParams();
  if (state.searchQuery) params.set('q', state.searchQuery);
  if (state.activeSource) params.set('source', state.activeSource);
  params.set('page', String(state.currentPage));
  for (const [k, v] of Object.entries(state.filters)) {
    if (v) params.set(k, v);
  }

  const fetchWithWakeupRetry = async (url) => {
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        return await api(url);
      } catch (err) {
        if (attempt === 2) throw err;
        if (attempt === 0) showToast('Server waking up, loading series...');
        await new Promise((r) => setTimeout(r, 2500));
      }
    }
  };

  let filteredRes;
  if (state.activeTab === 'Home' && !state.searchQuery && !Object.values(state.filters).some(Boolean)) {
    filteredRes = await fetchWithWakeupRetry(`/api/catalog?${params.toString()}`);
    if (!append) state.allItems = filteredRes.items;
  } else if (['MyList', 'Downloads', 'Resolvers', 'Rankings', 'Me'].includes(state.activeTab)) {
    const localParams = new URLSearchParams(params);
    localParams.set('source', 'local');
    filteredRes = await fetchWithWakeupRetry(`/api/catalog?${localParams.toString()}`);
    if (!state.allItems.length) state.allItems = filteredRes.items;
  } else {
    params.set('tab', state.activeTab);
    filteredRes = await fetchWithWakeupRetry(`/api/catalog?${params.toString()}`);
    if (!state.allItems.length) {
      const homeRes = await fetchWithWakeupRetry(`/api/catalog?source=${encodeURIComponent(state.activeSource)}`);
      state.allItems = homeRes.items;
    }
  }

  state.watchlist = filteredRes.watchlist;
  state.history = filteredRes.history;
  state.downloads = filteredRes.downloads;

  if (state.activeTab === 'MyList') {
    const set = new Set(state.watchlist);
    const pool = new Map();
    for (const item of [...state.allItems, ...filteredRes.items]) {
      pool.set(item.id, item);
    }
    state.items = Array.from(pool.values()).filter((item) => set.has(item.id));
  } else if (append) {
    const seen = new Set(state.items.map((x) => x.id));
    for (const item of filteredRes.items) {
      if (!seen.has(item.id)) {
        seen.add(item.id);
        state.items.push(item);
      }
    }
  } else {
    state.items = filteredRes.items;
  }

  renderView();
}

function renderView() {
  const isDownloads = state.activeTab === 'Downloads';
  const isResolvers = state.activeTab === 'Resolvers';
  const isRankings = state.activeTab === 'Rankings';
  const isMe = state.activeTab === 'Me';
  const isMain = !isDownloads && !isResolvers && !isRankings && !isMe;

  els.downloadsSection.classList.toggle('hidden', !isDownloads);
  els.resolversSection.classList.toggle('hidden', !isResolvers);
  els.rankingsSection.classList.toggle('hidden', !isRankings);
  els.meSection.classList.toggle('hidden', !isMe);
  els.mainSection.classList.toggle('hidden', !isMain);

  if (!isMain) {
    els.heroSection.classList.add('hidden');
    els.continueSection.classList.add('hidden');
  }
  if (isDownloads) { renderDownloads(); return; }
  if (isResolvers) { loadResolvers(); return; }
  if (isRankings) { loadRankings(); return; }
  if (isMe) { renderMe(); return; }

  renderHero();
  renderContinueWatching();
  renderApkToolbar();
  renderCatalogGrid();
}

function renderHero() {
  const showHero = state.activeTab === 'Home' && !state.searchQuery;
  if (!showHero) {
    els.heroSection.classList.add('hidden');
    return;
  }

  const featured = state.allItems.find((item) => item.featured) || state.allItems[0];
  if (!featured) {
    els.heroSection.classList.add('hidden');
    return;
  }

  const inList = state.watchlist.includes(featured.id);
  els.heroSection.classList.remove('hidden');
  els.heroSection.innerHTML = `
    <img class="hero-bg" src="${featured.backdrop}" alt="" />
    <div class="hero-scrim"></div>
    <div class="hero-content">
      <div class="hero-meta">
        <span class="pill">${featured.type === 'series' ? 'Featured Series' : 'Featured Movie'}</span>
        <span class="muted">${featured.year} &bull; ${featured.duration}</span>
        <span class="rating-pill">&#9733; ${featured.rating}</span>
      </div>
      <h1 class="hero-title">${escapeHtml(featured.title)}</h1>
      <p class="hero-desc">${escapeHtml(featured.description)}</p>
      <div class="hero-actions">
        <button class="btn btn-primary" id="heroPlayBtn" type="button">Play Now</button>
        <button class="btn btn-secondary" id="heroInfoBtn" type="button">More Info</button>
        <button class="btn btn-secondary" id="heroListBtn" type="button">${inList ? '✓ In My List' : '+ My List'}</button>
      </div>
    </div>
  `;

  document.getElementById('heroPlayBtn').addEventListener('click', () => playItem(featured));
  document.getElementById('heroInfoBtn').addEventListener('click', () => openDetails(featured));
  document.getElementById('heroListBtn').addEventListener('click', () => toggleWatchlist(featured.id));
  prefetchPlayable(featured);
}

function renderContinueWatching() {
  const showContinue = state.activeTab === 'Home' && !state.searchQuery && state.history.length > 0;
  els.continueSection.classList.toggle('hidden', !showContinue);
  if (!showContinue) return;

  els.continueGrid.innerHTML = '';
  for (const entry of state.history) {
    const item = state.allItems.find((x) => x.id === entry.itemId);
    if (!item) continue;

    const pct =
      entry.durationSeconds > 0
        ? Math.min(100, Math.round((entry.progressSeconds / entry.durationSeconds) * 100))
        : 10;

    const card = document.createElement('div');
    card.className = 'continue-card';
    card.innerHTML = `
      <div class="continue-top">
        <div>
          <p class="continue-title">${escapeHtml(item.title)}</p>
          <span class="muted">${
            entry.episodeTitle
              ? `S${entry.seasonNumber || 1}:E${entry.episodeNumber || 1} &bull; ${escapeHtml(entry.episodeTitle)}`
              : `Resume at ${formatTime(entry.progressSeconds)}`
          }</span>
        </div>
        <button class="continue-remove" type="button" title="Remove from Continue Watching">&times;</button>
      </div>
      <div class="progress-track">
        <div class="progress-fill" style="width:${pct}%"></div>
      </div>
    `;

    card.querySelector('.continue-remove').addEventListener('click', async (e) => {
      e.stopPropagation();
      const res = await api(`/api/history/${encodeURIComponent(item.id)}`, { method: 'DELETE' });
      state.history = res.history;
      renderContinueWatching();
    });

    card.addEventListener('click', () => {
      if (item.type === 'series' && entry.episodeId) {
        const found = findEpisodeById(item, entry.episodeId);
        if (found) {
          playItem(item, found.seasonNumber, found.episode, entry.progressSeconds);
          return;
        }
      }
      playItem(item, null, null, entry.progressSeconds);
    });

    els.continueGrid.appendChild(card);
  }
}

function renderCatalogGrid() {
  const titleMap = {
    Home: state.searchQuery ? `Search: "${state.searchQuery}"` : 'Trending Movies & Netflix Series',
    Movies: 'Movies',
    Series: 'TV & Web Series',
    Anime: 'Anime & Animation',
    ShortTV: 'ShortTV',
    Kids: 'Kids & Family',
    Indian: 'Indian Movies & Shows',
    Hindi: 'Hindi Movies & Shows',
    Asian: 'Asian / K-Drama',
    Western: 'Western TV & Movies',
    DailyPicks: 'Daily Movie Recommendations',
    FightZone: 'FightZone',
    Football: 'Football',
    Cricket: 'Cricket',
    Music: 'Music',
    Education: 'Education',
    Local: 'Local Media Files (web/media)',
    MyList: 'My List'
  };

  els.sectionTitle.textContent = titleMap[state.activeTab] || state.activeTab;
  els.sectionCount.textContent = `${state.items.length} title${state.items.length === 1 ? '' : 's'}`;
  els.catalogGrid.innerHTML = '';

  const showLoadMore =
    state.items.length > 0 &&
    !['Local', 'MyList'].includes(state.activeTab) &&
    (state.activeSource === 'moviebox' || state.activeSource === '67movies');
  els.loadMoreWrap.classList.toggle('hidden', !showLoadMore);

  const isEmpty = state.items.length === 0;
  els.emptyState.classList.toggle('hidden', !isEmpty);
  if (isEmpty) {
    els.emptyMessage.textContent =
      state.activeTab === 'Local'
        ? 'No local video files found. Use "+ Add Media" or drop .mp4/.mkv files in web/media/.'
        : 'No matching movies or series found.';
    return;
  }

  for (const item of state.items) {
    const card = document.createElement('article');
    card.className = 'media-card';
    const fallbackPoster = apiUrl(`/assets/posters/${encodeURIComponent(item.id)}.svg`);
    card.innerHTML = `
      <div class="poster-wrap">
        <img src="${item.poster}" alt="${escapeHtml(item.title)}" loading="lazy" />
        <div class="card-hover-play">
          <div class="play-circle">&#9654;</div>
        </div>
      </div>
      <div class="card-body">
        <h3 class="card-title">${escapeHtml(item.title)}</h3>
        <div class="card-sub">
          <span>${item.year} &bull; ${item.type === 'series' ? 'Series' : 'Movie'}</span>
          <span class="rating-pill">&#9733; ${escapeHtml(item.rating)}</span>
        </div>
      </div>
    `;
    const imgEl = card.querySelector('img');
    imgEl.addEventListener('error', () => {
      if (imgEl.dataset.fallbackApplied) return;
      imgEl.dataset.fallbackApplied = '1';
      imgEl.src = fallbackPoster;
    });

    let hoverTimer = null;
    card.addEventListener('pointerenter', () => {
      clearTimeout(hoverTimer);
      hoverTimer = setTimeout(() => prefetchPlayable(item), 120);
    });
    card.addEventListener('pointerleave', () => clearTimeout(hoverTimer));
    card.addEventListener('click', () => openDetails(item));
    els.catalogGrid.appendChild(card);
  }
}

function renderDownloads() {
  els.downloadsCount.textContent = `${state.downloads.length} saved`;
  els.downloadsList.innerHTML = '';

  if (state.downloads.length === 0) {
    els.downloadsList.innerHTML = `
      <div class="empty-state">
        <p>No saved items yet. Open a movie or episode and choose Download.</p>
      </div>
    `;
    return;
  }

  for (const dl of state.downloads) {
    const item = state.allItems.find((x) => x.id === dl.itemId);
    const row = document.createElement('div');
    row.className = 'download-item';
    row.innerHTML = `
      <div>
        <strong>${escapeHtml(dl.title)}</strong>
        <div class="muted">Saved ${new Date(dl.savedAt).toLocaleDateString()}</div>
      </div>
      <div class="download-actions">
        <button class="btn btn-primary btn-sm play-dl-btn" type="button">Play</button>
        <button class="btn btn-secondary btn-sm file-dl-btn" type="button">Download File</button>
        <button class="btn btn-danger btn-sm del-dl-btn" type="button">Remove</button>
      </div>
    `;

    const useSaved = async (button, download) => {
      button.disabled = true;
      try {
        let title = item;
        if (!title || (dl.episodeId && !findEpisodeById(title, dl.episodeId))) {
          const details = await api('/api/items/' + encodeURIComponent(dl.itemId)).catch(() => null);
          title = details?.item;
        }
        if (!title && !dl.episodeId && (dl.streamUrl || dl.resolver)) {
          title = { id: dl.itemId, title: dl.title, type: 'movie', streamUrl: dl.streamUrl, resolver: dl.resolver };
        }
        const found = title && dl.episodeId ? findEpisodeById(title, dl.episodeId) : null;
        if (!title || (dl.episodeId && !found)) throw new Error('This saved title or episode is unavailable.');
        if (download) openFileDialog(title, found?.seasonNumber, found?.episode);
        else await playItem(title, found?.seasonNumber, found?.episode);
      } catch (err) { showToast(err.message); }
      finally { button.disabled = false; }
    };
    row.querySelector('.play-dl-btn').addEventListener('click', e => useSaved(e.currentTarget, false));
    row.querySelector('.file-dl-btn').addEventListener('click', e => useSaved(e.currentTarget, true));

    row.querySelector('.del-dl-btn').addEventListener('click', async () => {
      const res = await api(`/api/downloads/${encodeURIComponent(dl.id)}`, { method: 'DELETE' });
      state.downloads = res.downloads;
      renderDownloads();
      showToast('Removed from Saved & Downloads');
    });

    els.downloadsList.appendChild(row);
  }
}

function applyDetailFields(item) {
  state.selectedItem = item;
  state.selectedSeason = item.seasons?.[0]?.season || 1;
  els.detailDownloadBtn.textContent = item.type === 'series' ? 'Download episodes' : 'Download';

  els.detailPoster.src = item.poster;
  els.detailPoster.onerror = () => {
    els.detailPoster.onerror = null;
    els.detailPoster.src = apiUrl(`/assets/posters/${encodeURIComponent(item.id)}.svg`);
  };
  els.detailBadge.textContent = item.type === 'series' ? 'Series' : item.category;
  els.detailYear.textContent = item.year;
  els.detailDuration.textContent = item.duration;
  els.detailRating.textContent = `★ ${item.rating}`;
  els.detailTitle.textContent = item.title;
  els.detailGenres.textContent = (item.genres || []).join(' • ');
  els.detailDesc.textContent = item.description;

  els.detailTrailerBtn.classList.toggle('hidden', !item.trailerUrl);

  const dubs = Array.isArray(item.dubs) ? item.dubs : [];
  els.detailDubsWrap.classList.toggle('hidden', dubs.length <= 1);
  els.detailDubsList.innerHTML = '';
  for (const dub of dubs) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `chip-btn${dub.id === item.id ? ' active' : ''}`;
    btn.textContent = dub.lanName;
    btn.addEventListener('click', () => {
      if (dub.id !== item.id) {
        openDetails({ ...item, id: dub.id, seasons: [], resolver: { ...item.resolver, ref: dub.subjectId } });
      }
    });
    els.detailDubsList.appendChild(btn);
  }

  const cast = Array.isArray(item.cast) ? item.cast : [];
  els.detailCastWrap.classList.toggle('hidden', cast.length === 0);
  els.detailCastList.innerHTML = '';
  for (const person of cast) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'chip-btn';
    btn.textContent = person.character ? `${person.name} (${person.character})` : person.name;
    btn.addEventListener('click', () => openStaffModal(person.staffId, person.name));
    els.detailCastList.appendChild(btn);
  }

  const recs = Array.isArray(item.recommendations) ? item.recommendations : [];
  els.detailRecWrap.classList.toggle('hidden', recs.length === 0);
  els.detailRecGrid.innerHTML = '';
  for (const rec of recs.slice(0, 8)) {
    const card = document.createElement('article');
    card.className = 'media-card';
    card.innerHTML = `
      <div class="poster-wrap">
        <img src="${rec.poster}" alt="${escapeHtml(rec.title)}" loading="lazy" />
      </div>
      <div class="card-body">
        <h3 class="card-title">${escapeHtml(rec.title)}</h3>
        <div class="card-sub">
          <span>${rec.year}</span>
          <span class="rating-pill">&#9733; ${escapeHtml(rec.rating)}</span>
        </div>
      </div>
    `;
    card.querySelector('img').addEventListener('error', (e) => {
      e.target.src = apiUrl(`/assets/posters/${encodeURIComponent(rec.id)}.svg`);
    });
    card.addEventListener('click', () => openDetails(rec));
    els.detailRecGrid.appendChild(card);
  }

  updateDetailButtons(item);
  renderEpisodes(item);
}

async function openStaffModal(staffId, fallbackName) {
  els.staffModalTitle.textContent = fallbackName || 'Cast & Crew';
  els.staffModalBio.textContent = 'Loading filmography...';
  els.staffGrid.innerHTML = '';
  els.staffModal.classList.remove('hidden');

  try {
    const data = await api(`/api/apk/staff/${encodeURIComponent(staffId)}`);
    els.staffModalTitle.textContent = data.staff?.name || fallbackName || 'Cast & Crew';
    els.staffModalBio.textContent = data.staff?.intro || data.staff?.country || `${(data.items || []).length} titles`;
    els.staffGrid.innerHTML = '';
    for (const entry of data.items || []) {
      const card = document.createElement('article');
      card.className = 'media-card';
      card.innerHTML = `
        <div class="poster-wrap">
          <img src="${entry.poster}" alt="${escapeHtml(entry.title)}" loading="lazy" />
        </div>
        <div class="card-body">
          <h3 class="card-title">${escapeHtml(entry.title)}</h3>
          <div class="card-sub">
            <span>${entry.year}</span>
            <span class="rating-pill">&#9733; ${escapeHtml(entry.rating)}</span>
          </div>
        </div>
      `;
      card.addEventListener('click', () => {
        els.staffModal.classList.add('hidden');
        openDetails(entry);
      });
      els.staffGrid.appendChild(card);
    }
  } catch (err) {
    els.staffModalBio.textContent = err.message || 'Failed to load filmography';
  }
}

async function openDetails(item) {
  applyDetailFields(item);
  els.addEpisodeForm.classList.add('hidden');
  els.addEpisodeForm.reset();
  els.addEpStatus.textContent = '';
  els.detailModal.classList.remove('hidden');
  prefetchPlayable(item);

  if (/^(?:mb|tmdb|9a|ap|rs|dr)-/.test(String(item.id || '')) && (!item.seasons || item.seasons.length === 0)) {
    try {
      const res = await fetchItemDetailsCached(item.id);
      if (res.item && state.selectedItem?.id === item.id) {
        applyDetailFields(res.item);
        const ep1 = res.item.seasons?.[0]?.episodes?.[0];
        if (ep1) prefetchPlayable(res.item, res.item.seasons[0].season, ep1);
      }
    } catch {
      // Keep summary details if full lookup fails
    }
  }
}

function updateDetailButtons(item) {
  const inList = state.watchlist.includes(item.id);
  els.detailWatchlistBtn.textContent = inList ? '✓ In My List' : '+ My List';
  els.detailDeleteBtn.classList.toggle('hidden', !item.isCustom);
}

function renderEpisodes(item) {
  const hasSeasons = item.type === 'series' && Array.isArray(item.seasons) && item.seasons.length > 0;
  els.episodesSection.classList.toggle('hidden', !hasSeasons);
  if (!hasSeasons) return;

  els.seasonTabs.innerHTML = '';
  for (const s of item.seasons) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `nav-tab${s.season === state.selectedSeason ? ' active' : ''}`;
    btn.textContent = s.title || `Season ${s.season}`;
    btn.addEventListener('click', () => {
      state.selectedSeason = s.season;
      renderEpisodes(item);
    });
    els.seasonTabs.appendChild(btn);
  }

  const activeSeason = item.seasons.find((s) => s.season === state.selectedSeason) || item.seasons[0];
  els.episodesList.innerHTML = '';
  for (const ep of activeSeason.episodes || []) {
    const row = document.createElement('div');
    row.className = 'episode-row';
    row.innerHTML = `
      <div class="episode-num">${ep.number}</div>
      <div class="episode-main">
        <p class="episode-title">${escapeHtml(ep.title)}</p>
        <p class="muted" style="margin:2px 0 0">${escapeHtml(ep.description || '')}</p>
      </div>
      <span class="muted">${escapeHtml(ep.duration || '')}</span>
      ${ep.isCustom ? '<button class="ep-del-btn" type="button">Delete</button>' : ''}
    `;
    const delBtn = row.querySelector('.ep-del-btn');
    const fileButton = document.createElement('button');
    fileButton.type = 'button';
    fileButton.className = 'btn btn-secondary btn-sm episode-download';
    fileButton.textContent = 'Download';
    fileButton.setAttribute('aria-label', 'Download season ' + activeSeason.season + ', episode ' + ep.number);
    fileButton.addEventListener('click', event => {
      event.stopPropagation();
      openFileDialog(item, activeSeason.season, ep);
    });
    row.insertBefore(fileButton, delBtn);
    if (delBtn) {
      delBtn.addEventListener('click', async (e) => {
        e.stopPropagation();
        try {
          const res = await api(`/api/catalog/${encodeURIComponent(item.id)}/episodes/${encodeURIComponent(ep.id)}`, {
            method: 'DELETE'
          });
          state.selectedItem = res.item;
          if (!res.item.seasons.some((s) => s.season === state.selectedSeason)) {
            state.selectedSeason = res.item.seasons[0]?.season || 1;
          }
          renderEpisodes(res.item);
          await loadCatalog();
          showToast('Episode deleted');
        } catch (err) {
          showToast(err.message);
        }
      });
    }
    row.addEventListener('click', () => {
      playItem(item, activeSeason.season, ep, 0);
    });
    els.episodesList.appendChild(row);
  }
}

function findEpisodeById(item, episodeId) {
  for (const s of item.seasons || []) {
    for (const ep of s.episodes || []) {
      if (ep.id === episodeId) {
        return { seasonNumber: s.season, episode: ep };
      }
    }
  }
  return null;
}

function getNextEpisodeContext(item, seasonNumber, currentEpisodeId) {
  if (!item || item.type !== 'series' || !item.seasons?.length) return null;
  const flat = [];
  for (const s of item.seasons) {
    for (const ep of s.episodes || []) {
      flat.push({ seasonNumber: s.season, episode: ep });
    }
  }
  const idx = flat.findIndex((entry) => entry.seasonNumber === seasonNumber && entry.episode.id === currentEpisodeId);
  if (idx >= 0 && idx + 1 < flat.length) {
    return flat[idx + 1];
  }
  return null;
}

function parseStreamHeight(qualityLabel) {
  const resolution = String(qualityLabel || '').match(/\b\d{3,4}\s*[x×]\s*(\d{3,4})\b/i);
  if (resolution) return Number(resolution[1]);
  if (/^(?:full\s*hd|fhd)$/i.test(String(qualityLabel).trim())) return 1080;
  const m = String(qualityLabel || '').match(/(\d{3,4})\s*p?/i);
  return m ? Number(m[1]) : 0;
}

function mapResolvedStreamsToSources(resolved) {
  const streams = Array.isArray(resolved?.streams) ? resolved.streams : [];
  const preferred = Number(state.preferredHeight) || 0;
  const supportsDash = Boolean(window.dashjs);
  const probeVideo = typeof document !== 'undefined' ? document.createElement('video') : null;
  const supportsHevc = Boolean(
    probeVideo &&
      (probeVideo.canPlayType('video/mp4; codecs="hvc1.1.6.L93.B0"') ||
        probeVideo.canPlayType('video/mp4; codecs="hev1.1.6.L93.B0"'))
  );
  const enriched = streams
    .filter((st) => {
      if (!st || !(st.proxyUrl || st.url)) return false;
      const t = String(st.type || '').toLowerCase();
      if (t === 'dash' && !supportsDash) return false;
      return true;
    })
    .map((st, idx) => {
      const qualityText = st.quality ? String(st.quality) : 'Auto';
      const height = Number(st.height) || parseStreamHeight(qualityText);
      const t = String(st.type || '').toLowerCase();
      const isMp4 = t === 'mp4';
      const isHls = t === 'hls';
      const isDash = t === 'dash';
      const codecsList = Array.isArray(st.codecs) ? st.codecs.join(',') : String(st.codecs || '');
      const isHevc = /h265|hevc|hev1|hvc1/i.test(`${st.url || ''} ${codecsList}`);
      return {
        label: `${qualityText.toUpperCase()} (${st.server || resolved.provider || idx + 1}${isDash ? ' DASH' : ''})`,
        quality: qualityText,
        type: t,
        height,
        sizeBytes: Number(st.size_bytes || st.sizeBytes) || 0,
        downloadable: st.downloadable,
        isMp4,
        isHls,
        isDash,
        isHevc,
        companion: Boolean(st.companion),
        audioLanguage: sourceAudio(st)?.key || '',
        streamId: st.id || '',
        url: apiUrl(st.proxyUrl || st.url)
      };
    });

  enriched.sort((a, b) => {
    if (!supportsHevc && a.isHevc !== b.isHevc) return a.isHevc ? 1 : -1;
    if (preferred) {
      const aMatch = a.height === preferred ? 1 : 0;
      const bMatch = b.height === preferred ? 1 : 0;
      if (aMatch !== bMatch) return bMatch - aMatch;
    }
    const rank = (x) => (x.isMp4 ? 0 : x.isHls ? 1 : 2);
    if (rank(a) !== rank(b)) return rank(a) - rank(b);
    return b.height - a.height;
  });

  return enriched;
}

// Resolve a complete replacement before touching the playing video.
let playerRequest = 0;
let playerOrigin = null;
let mediaEvents = null;

async function preparePlayer(item, seasonNumber, episode, resumeAt, preferredHeight) {
  const isSeries = item.type === 'series';
  const season = isSeries && (item.seasons?.find(s => Number(s.season) === Number(seasonNumber)) || item.seasons?.[0]);
  const ep = isSeries ? (episode || season?.episodes?.[0]) : null;
  if (isSeries && (!ep || !season)) throw new Error('No playable episode is available.');
  const media = ep || item;
  const resolver = ep
    ? (ep.resolver || (item.resolver && { ...item.resolver, season: season.season, episode: ep.number }))
    : item.resolver;
  let sources = media.sources?.length ? [...media.sources] : media.streamUrl ? [{ label: 'Primary', url: media.streamUrl }] : [];
  let url = media.streamUrl || sources[0]?.url;
  let resolvedMode = '';
  if (resolver && (!url || url.startsWith('/api/resolvers/proxy') || resolver.autoRefresh)) {
    const body = { ...resolver, title: item.title, type: item.type, year: item.year };
    if (preferredHeight || (!body.preferred_height && state.preferredHeight)) {
      body.preferred_height = Number(preferredHeight || state.preferredHeight);
    }
    try {
      const resolved = await resolveStreamCached(body);
      resolvedMode = String(resolved?.mode || '');
      const mapped = mapResolvedStreamsToSources(resolved);
      if (mapped.length) {
        sources = mapped;
        url = mapped[0].url;
      }
    } catch (err) {
      if (!url) throw err;
    }
  }
  const edition = { item, itemId: item.id, title: item.title };
  if (catalogAudio(edition)) {
    const available = sources.filter(s => usableQuality(edition, s));
    if (sources.length && !available.length) throw new Error('The selected language is not available.');
    if (sources.some(s => s.url === url) && !available.some(s => s.url === url)) url = available[0]?.url;
    sources = available;
  }
  if (!url) throw new Error('No playable stream is available for this title.');
  if (preferredHeight && sources.length) {
    const match = findClosestByHeight(sources, preferredHeight, s => s.height || parseStreamHeight(s.quality || s.label));
    if (match?.url) url = match.url;
  }
  const dubAudioByLang = {};
  const nativeSources = sources.filter(s => s && !s.companion && s.url);
  const editionMeta = catalogAudio({ item, itemId: item.id, title: item.title });
  if (editionMeta?.key && nativeSources.length) {
    const bestAudioSrc = nativeSources.find(s => !adaptiveSource(s)) || nativeSources[0];
    dubAudioByLang[editionMeta.key] = { key: editionMeta.key, label: editionMeta.label, url: bestAudioSrc.url };
  }
  return {
    item, itemId: item.id, subjectId: item.subjectId || '', resolver: resolver || null,
    resolvedStreamId: sources.find(s => s.url === url)?.streamId || '',
    title: item.title,
    subtitle: ep ? 'Season ' + season.season + ' • Episode ' + ep.number + ': ' + ep.title
                 : [item.year, item.category].filter(Boolean).join(' • '),
    streamUrl: url, sources, subtitleUrl: media.subtitleUrl || '', resumeAt,
    resolveMode: typeof resolvedMode !== 'undefined' ? resolvedMode : '',
    seasonNumber: season?.season, episode: ep,
    dubAudioByLang,
    nextCtx: ep ? getNextEpisodeContext(item, season.season, ep.id) : null
  };
}

async function playItem(item, seasonNumber = null, episode = null, resumeAt = 0) {
  const request = ++playerRequest;
  const prev = state.playingContext;
  if (prev) {
    clearUpNextCountdown();
    prev.audioBusy = false;
    renderPlayerAudio(prev);
  }
  try {
    if (item.type === 'series' && !item.seasons?.length && /^(?:mb|tmdb|9a|ap|rs|dr)-/.test(item.id)) {
      if (item.resolver) prefetchPlayable(item);
      showToast('Loading episodes...');
      const res = await fetchItemDetailsCached(item.id);
      if (request !== playerRequest) return;
      item = res.item || item;
    }
    if (item.resolver || episode?.resolver) showToast('Loading video...');
    const ctx = await preparePlayer(item, seasonNumber, episode, resumeAt);
    if (request !== playerRequest) return;
    if (prev && prev.itemId === item.id) {
      ctx.trackPreference = prev.trackPreference;
      ctx.dubSelected = prev.dubSelected;
      ctx.dubs = prev.dubs;
      ctx.dubAudioByLang = { ...(prev.dubAudioByLang || {}), ...(ctx.dubAudioByLang || {}) };
    }
    openPlayer(ctx);
  } catch (err) {
    if (request === playerRequest) showToast(err.message || 'Unable to load the video.');
  }
}

function languageLabel(code, name = '') {
  const raw = String(code || '').trim().toLowerCase().replace(/_/g, '-');
  const regional = { esla: 'es-419', ptbr: 'pt-BR', zhtw: 'zh-TW', zhcn: 'zh-CN' };
  const label = String(name || '').replace(/\s+dub$/i, '').trim();
  if (label && !/^(original( audio)?|default|und)$/i.test(label) && label.toLowerCase() !== raw) return label;
  if (raw && raw !== 'und') {
    try {
      const lang = new Intl.DisplayNames(['en'], { type: 'language', fallback: 'none' }).of(regional[raw] || raw);
      if (lang) return lang;
    } catch { /* Keep the provider's label if the code is unknown. */ }
  }
  return label || code || '';
}

function dubLabel(dub) {
  const original = dub.original || /^original( audio)?$/i.test(dub.lanName);
  const name = languageLabel(dub.lanCode, dub.lanName);
  return original && name && !/^original/i.test(name) ? name + ' (Original)' : name || 'Original';
}

function currentAudioLabel(ctx) {
  const label = ctx.item?.audioLanguage || ctx.title?.match(/\[([a-zA-Z -]{2,28})\](?:\s*(?:S\d|Season\s*\d).*)?\s*$/i)?.[1];
  return label && !/^(hd|cam|sd|web|dual audio)$/i.test(label) ? label : 'Default';
}

function isAudioDubEntry(dub) {
  if (!dub?.id || !dub?.lanName) return false;
  const label = String(dub.lanName).trim();
  if (/\bsub\b/i.test(label) && !/\bdub\b/i.test(label) && !dub.original) return false;
  return true;
}

function collectDubs(ctx, extra = []) {
  const all = new Map();
  for (const dub of [...(ctx.dubs || []), ...extra, ...(ctx.item?.dubs || [])]) {
    if (isAudioDubEntry(dub)) all.set(dub.id, dub);
  }
  if (all.size && ctx.itemId && !all.has(ctx.itemId)) {
    all.set(ctx.itemId, { id: ctx.itemId, lanName: currentAudioLabel(ctx) });
  }
  ctx.dubs = [...all.values()];
}

async function loadPlayerAudio(ctx) {
  collectDubs(ctx);
  renderPlayerAudio(ctx);
  if (!ctx.item || ctx.dubs.length > 1) return;
  try {
    let fetchedDubs = [];
    if (/^mb-/.test(ctx.itemId)) {
      const res = await api('/api/items/' + encodeURIComponent(ctx.itemId));
      fetchedDubs = res.item?.dubs || [];
    } else if (/^tmdb-/.test(ctx.itemId) && ctx.item.title) {
      const qs = new URLSearchParams({
        id: ctx.itemId,
        title: ctx.item.title,
        type: ctx.item.type || 'movie'
      });
      const res = await api('/api/items/dubs?' + qs.toString());
      fetchedDubs = res.dubs || [];
    }
    if (state.playingContext !== ctx || !fetchedDubs.length) return;
    collectDubs(ctx, fetchedDubs);
    syncStreamAudio(ctx, false);
    renderPlayerAudio(ctx);
  } catch { /* Embedded tracks are still available without catalog details. */ }
}

// A catalog dub identifies an edition. A generic HD result only identifies a title.
// Track names and source languages are compared independently of quality labels.
function audioKey(value) {
  const text = String(value || '').trim().toLowerCase()
    .replace(/\s*(?:\(original\)|\bdub\b|\boriginal audio\b)\s*$/i, '').replace(/_/g, '-');
  if (!text || /^(und|unknown|default|mul|multi|original|audio|track \d+|zxx)$/.test(text)) return '';
  const common = { hindi: 'hi', 'हिन्दी': 'hi', 'हिंदी': 'hi', hin: 'hi', english: 'en', eng: 'en',
    esla: 'es', ptbr: 'pt', 'brazilian portuguese': 'pt', 'latin american spanish': 'es' };
  if (common[text]) return common[text];
  if (/^[a-z]{2,3}(-[a-z0-9]+)*$/.test(text)) {
    try { return new Intl.Locale(text).language || ''; } catch { return text.split('-')[0]; }
  }
  return text;
}

function catalogAudio(ctx) {
  const dub = (ctx.dubs || ctx.item?.dubs || []).find(d => d.id === ctx.itemId);
  const label = dub ? dubLabel(dub) : currentAudioLabel(ctx);
  const key = audioKey(dub?.lanCode) || audioKey(label);
  return key || ctx.dubSelected || dub ? { key, label } : null;
}

function wantedAudio(ctx) {
  return ctx.trackPreference || catalogAudio(ctx) || ctx.detectedAudio || null;
}

function matchesAudio(want, candidate) {
  if (!want || !candidate) return false;
  if (want.key && candidate.key && /^[a-z]{2,3}$/.test(want.key) && /^[a-z]{2,3}$/.test(candidate.key)) {
    return want.key === candidate.key;
  }
  return Boolean((want.key && want.key === candidate.key) ||
    (audioKey(want.label) && audioKey(want.label) === audioKey(candidate.label)));
}

function sourceAudio(src) {
  const label = src?.audioLanguage || src?.audioLang || src?.audio_language || src?.lanCode || src?.lang || src?.language;
  const key = typeof label === 'string' ? audioKey(label) : '';
  return key ? { key, label: languageLabel(label, label) } : null;
}

function adaptiveSource(src) {
  return src.isHls || src.isDash || ['HLS', 'DASH'].includes(detectStreamFormat(src.url));
}

function usableQuality(ctx, src, automatic = false) {
  if (!src?.url || (automatic && ctx.rejectedAudio?.has(src.url))) return false;
  if (src.companion) return true;
  const want = wantedAudio(ctx);
  const declared = sourceAudio(src);
  if (want && declared && !matchesAudio(want, declared)) return false;
  return true;
}

function unavailableQuality(ctx, height) {
  const label = wantedAudio(ctx)?.label || 'Selected audio';
  const name = height ? height + 'p' : 'this quality';
  showToast(label + ' could not be confirmed at ' + name + '. Keeping the previous quality.');
}

function findDubAudioForWant(ctx, want) {
  if (!ctx || !want?.key) return null;
  const cached = ctx.dubAudioByLang?.[want.key];
  if (cached?.url && cached.url !== ctx.streamUrl) return cached;
  const nativeMatch = (ctx.sources || []).find(s => {
    if (!s?.url || s.companion || s.url === ctx.streamUrl) return false;
    const sa = sourceAudio(s);
    return sa ? matchesAudio(want, sa) : matchesAudio(want, catalogAudio(ctx));
  });
  if (nativeMatch) return { key: want.key, label: want.label, url: nativeMatch.url };
  return null;
}

function setVideoNativeAudioGain(gainValue) {
  const Ctx = window.AudioContext || window.webkitAudioContext;
  if (!Ctx) return false;
  try {
    if (!state.videoAudioCtx) {
      const audioCtx = new Ctx();
      const source = audioCtx.createMediaElementSource(els.videoPlayer);
      const gain = audioCtx.createGain();
      source.connect(gain);
      gain.connect(audioCtx.destination);
      state.videoAudioCtx = audioCtx;
      state.videoGainNode = gain;
    }
    if (state.videoAudioCtx.state === 'suspended') {
      state.videoAudioCtx.resume().catch(() => {});
    }
    state.videoGainNode.gain.value = gainValue;
    return true;
  } catch {
    return false;
  }
}

function clearDubSyncAudio() {
  if (state.dubSyncCleanup) {
    try { state.dubSyncCleanup(); } catch {}
    state.dubSyncCleanup = null;
  }
  if (state.dubSyncAudio) {
    try {
      state.dubSyncAudio.pause();
      state.dubSyncAudio.removeAttribute('src');
      state.dubSyncAudio.load();
    } catch {}
    state.dubSyncAudio = null;
  }
  setVideoNativeAudioGain(1);
  if (state.playingContext) {
    state.playingContext.activeDubSync = null;
    if (state.playingContext.engineMutedVideo) {
      els.videoPlayer.muted = Boolean(state.playingContext.userMuted);
      state.playingContext.engineMutedVideo = false;
    }
  }
}

function attachDubSyncAudio(ctx, dubSrc) {
  if (!ctx || !dubSrc?.url || dubSrc.url === ctx.streamUrl) return false;
  if (state.dubSyncAudio && ctx.activeDubSync?.url === dubSrc.url) return true;
  clearDubSyncAudio();

  const video = els.videoPlayer;
  const audio = document.createElement('video');
  audio.playsInline = true;
  audio.crossOrigin = 'anonymous';
  audio.preload = 'auto';
  audio.src = dubSrc.url;

  const silencedViaGain = setVideoNativeAudioGain(0);
  if (silencedViaGain) {
    // Keep video.muted under user's direct control so native mute icon & volume slider work normally
    ctx.engineMutedVideo = false;
    audio.muted = Boolean(video.muted);
  } else {
    ctx.userMuted = video.muted && !ctx.engineMutedVideo;
    ctx.engineMutedVideo = true;
    video.muted = true;
    audio.muted = Boolean(ctx.userMuted);
  }
  audio.volume = video.volume;
  audio.playbackRate = video.playbackRate || 1;
  state.dubSyncAudio = audio;
  ctx.activeDubSync = dubSrc;

  const ac = new AbortController();
  const sig = ac.signal;
  const syncPos = (force = false) => {
    if (sig.aborted || !Number.isFinite(video.currentTime)) return;
    if (force || Math.abs((audio.currentTime || 0) - video.currentTime) > 0.25) {
      try { audio.currentTime = video.currentTime; } catch {}
    }
  };
  const startAudio = () => {
    if (sig.aborted || video.paused) return;
    syncPos(true);
    audio.play().catch(() => {});
  };

  video.addEventListener('play', startAudio, { signal: sig });
  video.addEventListener('playing', startAudio, { signal: sig });
  video.addEventListener('pause', () => { audio.pause(); }, { signal: sig });
  video.addEventListener('waiting', () => { audio.pause(); }, { signal: sig });
  video.addEventListener('seeking', () => { syncPos(true); }, { signal: sig });
  video.addEventListener('seeked', () => { syncPos(true); if (!video.paused) audio.play().catch(() => {}); }, { signal: sig });
  video.addEventListener('ratechange', () => { audio.playbackRate = video.playbackRate || 1; }, { signal: sig });
  video.addEventListener('timeupdate', () => {
    if (!video.paused && audio.paused && audio.readyState >= 2) audio.play().catch(() => {});
    syncPos(false);
  }, { signal: sig });
  video.addEventListener('volumechange', () => {
    if (state.videoAudioCtx?.state === 'suspended') {
      state.videoAudioCtx.resume().catch(() => {});
    }
    if (!silencedViaGain && ctx.engineMutedVideo) {
      ctx.userMuted = video.muted;
      audio.muted = video.muted;
      if (!video.muted) video.muted = true;
    } else {
      audio.muted = video.muted;
    }
    audio.volume = video.volume;
  }, { signal: sig });
  audio.addEventListener('loadedmetadata', () => {
    syncPos(true);
    if (!video.paused) audio.play().catch(() => {});
  }, { once: true, signal: sig });
  audio.addEventListener('error', () => {
    if (sig.aborted || state.playingContext !== ctx) return;
    clearDubSyncAudio();
    renderPlayerAudio(ctx);
    showToast(`${dubSrc.label} audio sync unavailable; playing video audio`);
  }, { once: true, signal: sig });

  state.dubSyncCleanup = () => ac.abort();
  if (!video.paused) {
    syncPos(true);
    audio.play().catch(() => {});
  }
  return true;
}

function switchQuality(ctx, src) {
  if (ctx !== state.playingContext || ctx.audioBusy || ctx.qualityCheck || !src || src.url === ctx.streamUrl) return;
  const video = els.videoPlayer;
  const want = wantedAudio(ctx);
  if (!usableQuality(ctx, src)) return unavailableQuality(ctx, src.height);
  const position = video.currentTime || ctx.pendingSeek || 0;
  ctx.rejectedAudio?.delete(src.url);
  ctx.keepPaused = video.paused && video.readyState > 0;
  if (want) {
    const editionMatches = !src.companion && matchesAudio(want, catalogAudio(ctx));
    ctx.qualityCheck = {
      url: ctx.streamUrl, position, paused: ctx.keepPaused, want,
      height: src.height || parseStreamHeight(src.quality || src.label),
      requireProof: Boolean((src.companion || ctx.trackPreference) && !sourceAudio(src) && !editionMatches)
    };
  }
  showToast('Switching to ' + (src.quality || src.label || 'selected quality') + '…');
  loadStreamSource(src.url, position);
}

function restoreQuality(ctx, message = '') {
  const previous = ctx?.qualityCheck;
  if (!previous || ctx !== state.playingContext) return false;
  ctx.qualityCheck = null;
  (ctx.rejectedAudio ||= new Set()).add(ctx.streamUrl);
  ctx.keepPaused = previous.paused;
  loadStreamSource(previous.url, previous.position);
  if (message) showToast(message);
  else unavailableQuality(ctx, previous.height);
  return true;
}

function syncStreamAudio(ctx, ready) {
  const tracks = streamAudioTracks();
  const want = ctx.qualityCheck?.want || wantedAudio(ctx);
  const active = tracks.find(t => t.active);
  const target = want && (tracks.find(t => matchesAudio(want, t) && t.label === want.label)
    || tracks.find(t => matchesAudio(want, t)));
  if (!want && active?.key) ctx.detectedAudio = { key: active.key, label: active.label };

  if (target) {
    clearDubSyncAudio();
    if (!target.active && !ctx.applyingTrack) {
      ctx.applyingTrack = true;
      try { target.enable(); } catch {}
      finally { ctx.applyingTrack = false; }
    }
  }

  const check = ctx.qualityCheck;
  const curSrc = ctx.sources?.find(s => s.url === ctx.streamUrl);
  const isCompanionHd = Boolean(curSrc?.companion || adaptiveSource(curSrc || {}));
  const dubAudio = want ? findDubAudioForWant(ctx, want) : null;

  if (!target && dubAudio && isCompanionHd && !ctx.preferNativeStreamAudio) {
    attachDubSyncAudio(ctx, dubAudio);
    if (check && ready) check.verified = true;
    return;
  }

  if (!check || !ready) return;
  const actual = streamAudioTracks().find(t => t.active);
  if (actual?.key && matchesAudio(check.want, actual)) {
    check.verified = true;
  } else if (target) {
    return;
  } else if (dubAudio && isCompanionHd) {
    attachDubSyncAudio(ctx, dubAudio);
    check.verified = true;
  } else {
    // Allow High Quality playback even if upstream only provides Original audio
    check.verified = true;
  }
}

function streamAudioTracks() {
  const hls = state.hlsInstance;
  const dash = state.dashInstance;
  let tracks, active, enable;
  if (hls) {
    tracks = hls.audioTracks || [];
    active = hls.audioTrack;
    enable = i => { hls.audioTrack = i; };
  } else if (dash) {
    try {
      tracks = dash.getTracksFor('audio') || [];
      const current = dash.getCurrentTrackFor('audio');
      active = tracks.findIndex(
        t =>
          t === current ||
          (current &&
            ((t.id != null && t.id === current.id) ||
              (t.index != null && t.index === current.index) ||
              (t.lang && t.lang === current.lang)))
      );
      enable = i => dash.setCurrentTrack(tracks[i]);
    } catch { return []; }
  } else {
    tracks = Array.from(els.videoPlayer.audioTracks || []);
    active = tracks.findIndex(t => t.enabled);
    enable = i => tracks.forEach((t, j) => { t.enabled = i === j; });
  }
  return tracks.map((t, i) => {
    const code = t.lang || t.language || '';
    const label = languageLabel(code, t.name || t.label || t.labels?.[0]?.text) || 'Track ' + (i + 1);
    return { label, key: audioKey(code) || audioKey(label), active: i === active || (active < 0 && tracks.length === 1), enable: () => enable(i) };
  });
}

function renderPlayerAudio(ctx) {
  if (!ctx || ctx !== state.playingContext) return;
  const menu = els.audioSelect;
  const tracks = streamAudioTracks();
  const dubs = (ctx.dubs || []).filter(d => !ctx.unavailableDubs?.has(d.id));
  const current = dubs.find(d => d.id === ctx.itemId);
  const options = [];
  const multi = tracks.length > 1;
  const active = tracks.find(t => t.active);
  const src = ctx.sources?.find(s => s.url === ctx.streamUrl);
  const actual = active?.key ? active : sourceAudio(src);
  const catalog = catalogAudio(ctx);
  const sameEdition = !actual || matchesAudio(catalog, actual);
  if (ctx.activeDubSync) {
    options.push({ label: `${ctx.activeDubSync.label} (HD Sync)`, dubSyncActive: true, selected: true });
    if (tracks.length) {
      tracks.forEach((track, i) => options.push({ label: `${track.label} (Native)`, nativeTrack: track, index: i, selected: false }));
    } else if (actual?.label) {
      options.push({ label: `${actual.label} (Native)`, nativeFallback: true, selected: false });
    }
  } else if (multi) {
    if (!active) options.push({ label: 'Checking audio…', selected: true });
    tracks.forEach((track, index) => {
      const count = tracks.slice(0, index).filter(t => t.label === track.label).length;
      options.push({ label: track.label + (count ? ' (' + (count + 1) + ')' : ''), track, selected: track.active });
    });
  } else {
    const label = actual && !sameEdition ? actual.label
      : current ? dubLabel(current) : actual?.label || currentAudioLabel(ctx);
    options.push({ label, selected: true });
  }
  for (const dub of dubs) {
    if (ctx.activeDubSync && matchesAudio(ctx.activeDubSync, { key: audioKey(dub.lanCode), label: dubLabel(dub) })) continue;
    if (!ctx.activeDubSync && dub.id === ctx.itemId && sameEdition) continue;
    const audio = { key: audioKey(dub.lanCode), label: dubLabel(dub) };
    if (!ctx.activeDubSync && actual && !sameEdition && matchesAudio(actual, audio)) continue;
    options.push({ label: audio.label, dub });
  }
  ctx.audioOptions = options;
  menu.replaceChildren();
  const busy = ctx.audioBusy || Boolean(ctx.qualityCheck);
  if (busy) {
    menu.add(new Option(ctx.qualityCheck ? 'Checking audio…' : 'Switching…', ''));
  } else {
    options.forEach((opt, i) => {
      const name = multi && opt.dub ? opt.label + ' · Dub' : opt.label;
      menu.add(new Option(name, String(i), false, Boolean(opt.selected)));
    });
  }
  menu.disabled = busy || options.length < 2;
  menu.title = busy ? 'Changing audio' : menu.disabled ? 'Only one audio option available' : 'Change audio language';
}

async function switchPlayerAudio() {
  const ctx = state.playingContext;
  const choice = ctx?.audioOptions?.[Number(els.audioSelect.value)];
  if (!choice || ctx.audioBusy || ctx.qualityCheck) return;
  if (choice.dubSyncActive) return;
  if (choice.nativeTrack || choice.nativeFallback) {
    ctx.preferNativeStreamAudio = true;
    clearDubSyncAudio();
    if (choice.nativeTrack) {
      ctx.trackPreference = { key: choice.nativeTrack.key, label: choice.nativeTrack.label };
      try { choice.nativeTrack.enable(); } catch {}
    } else {
      ctx.trackPreference = null;
    }
    renderPlayerAudio(ctx);
    showToast(`Switched to ${choice.label}`);
    return;
  }
  if (choice.track) {
    const previous = ctx.trackPreference;
    ctx.preferNativeStreamAudio = true;
    clearDubSyncAudio();
    ctx.trackPreference = { key: choice.track.key, label: choice.track.label };
    ctx.rejectedAudio = null;
    try {
      choice.track.enable();
      showToast(`Switched audio to ${choice.label}`);
    } catch {
      ctx.trackPreference = previous;
      showToast('This audio track could not be selected.');
    }
    renderPlayerAudio(ctx);
    return;
  }
  const dub = choice.dub;
  if (!dub) return;
  if (state.videoAudioCtx?.state === 'suspended') {
    state.videoAudioCtx.resume().catch(() => {});
  }
  const request = ++playerRequest;
  ctx.audioBusy = true;
  ctx.preferNativeStreamAudio = false;
  clearUpNextCountdown();
  renderPlayerAudio(ctx);
  try {
    const res = await fetchItemDetailsCached(dub.id);
    if (request !== playerRequest) return;
    const item = res.item;
    if (!item || item.id !== dub.id || item.type !== ctx.item.type) throw new Error('Unavailable version');
    let episode = null;
    if (ctx.episode) {
      const season = item.seasons?.find(s => Number(s.season) === Number(ctx.seasonNumber));
      episode = season?.episodes?.find(ep => Number(ep.number) === Number(ctx.episode.number));
      if (!episode) {
        if (item.seasons?.length) (ctx.unavailableDubs ||= new Set()).add(dub.id);
        showToast(dubLabel(dub) + ' is unavailable for this episode. Keeping current audio.');
        return;
      }
    }
    const source = ctx.sources?.find(s => s.url === ctx.streamUrl);
    const height = source?.height || parseStreamHeight(source?.quality || source?.label);
    const isCompanionStream = Boolean(source?.companion || adaptiveSource(source || {}));
    const next = await preparePlayer(item, ctx.seasonNumber, episode, 0, height);
    if (request !== playerRequest || state.playingContext !== ctx) return;
    if (next.resolveMode === 'hd_fallback') {
      showToast(`${dubLabel(dub)} CDN is blocked on cloud backend — use localhost backend for dubbed audio`);
      return;
    }
    ctx.dubAudioByLang = { ...(ctx.dubAudioByLang || {}), ...(next.dubAudioByLang || {}) };
    const langKey = audioKey(dub.lanCode) || audioKey(dubLabel(dub));
    const directDub = (next.sources || []).find(s => !s.companion && !adaptiveSource(s) && s.url);
    if (isCompanionStream && height >= 720 && directDub?.url) {
      const newDubSrc = { key: langKey, label: dubLabel(dub), url: directDub.url };
      ctx.dubAudioByLang[langKey] = newDubSrc;
      ctx.trackPreference = { key: langKey, label: dubLabel(dub) };
      ctx.dubSelected = true;
      attachDubSyncAudio(ctx, newDubSrc);
      ctx.audioBusy = false;
      renderPlayerAudio(ctx);
      showToast(`${dubLabel(dub)} synced on ${height}p video`);
      return;
    }
    if (!directDub?.url) {
      const nativeStream = (next.sources || []).find(s => !s.companion && s.url);
      if (nativeStream?.url) next.streamUrl = nativeStream.url;
    }
    const video = els.videoPlayer;
    next.dubs = ctx.dubs;
    next.dubSelected = true;
    next.trackPreference = langKey ? { key: langKey, label: dubLabel(dub) } : null;
    next.dubAudioByLang = ctx.dubAudioByLang;
    next.resumeAt = video.currentTime || ctx.pendingSeek || 0;
    next.keepPaused = video.paused;
    next.rate = els.speedSelect.value;
    next.captionLanguage = els.subtitleSelect.selectedOptions[0]?.dataset.language || '';
    ctx.captionLanguage = next.captionLanguage;
    next.previousAudio = ctx.previousAudio || ctx;
    next.previousAudio.resumeAt = next.resumeAt;
    next.previousAudio.keepPaused = next.keepPaused;
    next.previousAudio.rate = next.rate;
    ctx.audioBusy = false;
    savePlaybackProgress(true);
    openPlayer(next);
  } catch {
    if (request === playerRequest) showToast('Could not load ' + dubLabel(dub) + '. Keeping current audio.');
  } finally {
    if (state.playingContext === ctx && request === playerRequest) {
      ctx.audioBusy = false;
      renderPlayerAudio(ctx);
    }
  }
}

function detectStreamFormat(url) {
  const lower = String(url || '').toLowerCase();
  if (lower.includes('.m3u8') || lower.includes('format=hls')) return 'HLS';
  if (lower.includes('.mpd') || lower.includes('format=dash')) return 'DASH';
  if (lower.startsWith('/api/stream/file')) return 'LOCAL';
  if (lower.includes('.webm') || lower.includes('format=webm')) return 'WEBM';
  return 'MP4';
}

function clearUpNextCountdown() {
  if (state.upNextTimer) {
    clearInterval(state.upNextTimer);
    state.upNextTimer = null;
  }
  els.upNextOverlay.classList.add('hidden');
}

function destroyMediaPipeline() {
  if (els.fileDialog.open) closeFileDialog();
  clearDubSyncAudio();
  mediaEvents?.abort();
  mediaEvents = null;
  clearUpNextCountdown();
  if (state.hlsInstance) {
    state.hlsInstance.destroy();
    state.hlsInstance = null;
  }
  if (state.dashInstance) {
    try {
      state.dashInstance.reset();
    } catch {}
    state.dashInstance = null;
  }
  els.videoPlayer.pause();
  els.videoPlayer.querySelectorAll('track').forEach((t) => t.remove());
  els.videoPlayer.removeAttribute('src');
  els.videoPlayer.load();
  els.playerQualityPills.innerHTML = '';
  els.playerQualityBar.classList.add('hidden');
  els.playerErrorBanner.classList.add('hidden');
}

function attachSubtitleTrack(subtitleUrl) {
  els.videoPlayer.querySelectorAll('track').forEach((t) => t.remove());
  if (!subtitleUrl) {
    els.subtitleBtn.classList.add('hidden');
    return;
  }

  const track = document.createElement('track');
  track.kind = 'subtitles';
  track.label = 'Subtitles';
  track.srclang = 'en';
  track.src = subtitleUrl;
  track.default = state.subtitlesEnabled;
  els.videoPlayer.appendChild(track);

  els.subtitleBtn.classList.remove('hidden');
  updateSubtitleUi();
}

function updateSubtitleUi() {
  const tracks = els.videoPlayer.textTracks;
  if (tracks && tracks.length > 0) {
    for (let i = 0; i < tracks.length; i += 1) {
      if (state.subtitlesEnabled) {
        tracks[i].mode = i === 0 ? 'showing' : 'disabled';
      } else {
        tracks[i].mode = 'disabled';
      }
    }
  }
  els.subtitleBtn.textContent = state.subtitlesEnabled ? 'CC On' : 'CC Off';
}

function loadStreamSource(streamUrl, resumeAt = 0) {
  destroyMediaPipeline();
  if (state.playingContext) {
    state.playingContext.qualityLevels = null;
    state.playingContext.streamUrl = streamUrl;
  }

  const source = state.playingContext?.sources?.find(s => s.url === streamUrl);
  const fmt = source?.isDash ? 'DASH' : source?.isHls ? 'HLS' : detectStreamFormat(streamUrl);
  els.playerFormatBadge.textContent = state.playingContext?.resolver?.provider === 'netmirror' ? 'NetMirror · ' + fmt : fmt;
  els.playerFormatBadge.classList.remove('hidden');

  const ctx = state.playingContext;
  const video = els.videoPlayer;
  mediaEvents = new AbortController();
  const { signal } = mediaEvents;
  ctx.pendingSeek = resumeAt;
  let metadataReady = false;
  let playbackStarted = false;
  let waitingForAudio = false;
  const refreshAudio = () => {
    if (signal.aborted || ctx.applyingTrack || ctx !== state.playingContext) return;
    syncStreamAudio(ctx, metadataReady);
    if (signal.aborted) return;
    const check = ctx.qualityCheck;
    if (check && !check.verified) {
      if (metadataReady && !waitingForAudio) {
        waitingForAudio = true;
        const timer = setTimeout(() => {
          if (!signal.aborted && ctx.qualityCheck === check && !check.verified) restoreQuality(ctx);
        }, 4000);
        signal.addEventListener('abort', () => clearTimeout(timer), { once: true });
      }
      renderPlayerAudio(ctx);
      return;
    }
    if (check?.verified) {
      ctx.qualityCheck = null;
      renderSourceQualityControls(ctx);
    }
    renderPlayerAudio(ctx);
    if (!metadataReady || playbackStarted) return;
    playbackStarted = true;
    if (!ctx.keepPaused) video.play().catch(() => {});
    ctx.keepPaused = false;
  };
  if (ctx.qualityCheck) {
    const timer = setTimeout(() => { if (!signal.aborted && ctx.qualityCheck) restoreQuality(ctx); }, 14000);
    signal.addEventListener('abort', () => clearTimeout(timer), { once: true });
  }
  for (const event of ['addtrack', 'removetrack', 'change']) {
    video.audioTracks?.addEventListener?.(event, refreshAudio, { signal });
  }
  video.textTracks?.addEventListener?.('addtrack', () => {
    if (!state.subtitlesEnabled) updateSubtitleUi();
  }, { signal });
  const applyResumeAndPlay = () => {
    if (signal.aborted || state.playingContext !== ctx) return;
    if (resumeAt > 0 && Number.isFinite(video.duration)) {
      video.currentTime = Math.min(resumeAt, Math.max(0, video.duration - 0.25));
    }
    ctx.pendingSeek = 0;
    video.playbackRate = Number(els.speedSelect.value) || 1;
    metadataReady = true;
    refreshAudio();
  };
  video.addEventListener('loadedmetadata', applyResumeAndPlay, { once: true, signal });
  video.addEventListener('canplay', () => { ctx.previousAudio = null; }, { once: true, signal });
  refreshAudio();

  attachSubtitleTrack(state.playingContext?.subtitleUrl || '');
  renderSourceQualityControls(state.playingContext);

  const isHls = fmt === 'HLS';
  if (isHls && window.Hls && window.Hls.isSupported()) {
    const hls = new window.Hls({
      enableWorker: true,
      lowLatencyMode: false
    });
    state.hlsInstance = hls;
    hls.on(window.Hls.Events.AUDIO_TRACKS_UPDATED, refreshAudio);
    hls.on(window.Hls.Events.AUDIO_TRACK_SWITCHED, refreshAudio);
    hls.on(window.Hls.Events.LEVEL_SWITCHED, refreshAudio);
    hls.loadSource(streamUrl);
    hls.attachMedia(els.videoPlayer);

    hls.on(window.Hls.Events.MANIFEST_PARSED, (_event, data) => {
      if (signal.aborted) return;
      const levels = data?.levels || [];
      if (levels.length) {
        const opts = [{ value: 'hls:-1', label: 'Auto' }];
        levels.forEach((lvl, idx) => {
          const height = lvl.height ? `${lvl.height}p` : `Level ${idx + 1}`;
          const kbps = lvl.bitrate ? ` (${Math.round(lvl.bitrate / 1000)} kbps)` : '';
          opts.push({ value: `hls:${idx}`, label: `${height}${kbps}`, shortLabel: height });
        });
        const target = ctx.qualityCheck?.height || 0;
        const index = target ? levels.findIndex(level => Number(level.height) === target) : -1;
        if (index !== -1) hls.currentLevel = index;
        if (!setQualityLevels(ctx, opts, 'hls:' + index)) return;
      }
      refreshAudio();
    });

    hls.on(window.Hls.Events.ERROR, (_event, data) => {
      if (signal.aborted || !data?.fatal || restoreQuality(ctx)) return;
      if (data.type === window.Hls.ErrorTypes.MEDIA_ERROR) {
        if (ctx.previousAudio) {
          showPlayerError('Could not open this audio version.');
          return;
        }
        hls.recoverMediaError();
        return;
      }
      showPlayerError(`HLS stream error (${data.details || 'network/CORS'}). Check stream URL or switch source.`);
    });
    return;
  }

  if (fmt === 'DASH' && window.dashjs) {
    const dash = window.dashjs.MediaPlayer().create();
    state.dashInstance = dash;
    dash.updateSettings({
      streaming: {
        abr: { autoSwitchBitrate: { video: true } },
        buffer: { fastSwitchEnabled: true }
      }
    });
    const language = wantedAudio(ctx)?.key;
    dash.initialize(els.videoPlayer, streamUrl, false);
    if (language && /^[a-z]{2,3}$/.test(language)) {
      try { dash.setInitialMediaSettingsFor?.('audio', { lang: language }); }
      catch { /* Track verification also runs when the manifest is ready. */ }
    }
    if (window.dashjs.MediaPlayer.events.QUALITY_CHANGE_RENDERED) {
      dash.on(window.dashjs.MediaPlayer.events.QUALITY_CHANGE_RENDERED, refreshAudio);
    }
    if (window.dashjs.MediaPlayer.events.TRACK_CHANGE_RENDERED) {
      dash.on(window.dashjs.MediaPlayer.events.TRACK_CHANGE_RENDERED, refreshAudio);
    }

    dash.on(window.dashjs.MediaPlayer.events.STREAM_INITIALIZED, () => {
      if (signal.aborted) return;
      const bitrates = dash.getBitrateInfoListFor('video') || [];
      if (bitrates.length > 0) {
        const opts = [{ value: 'dash:-1', label: 'Auto', shortLabel: 'Auto' }];
        const targetH = ctx.qualityCheck?.height || Number(state.preferredHeight) || 0;
        let selectedVal = 'dash:-1';
        bitrates.forEach((b, idx) => {
          const height = b.height ? `${b.height}p` : `Level ${idx + 1}`;
          const kbps = b.bitrate ? ` (${Math.round(b.bitrate / 1000)} kbps)` : '';
          const val = `dash:${idx}`;
          opts.push({ value: val, label: `${height}${kbps}`, shortLabel: height });
          if (targetH && b.height === targetH) selectedVal = val;
        });
        if (selectedVal !== 'dash:-1') {
          const idx = Number(selectedVal.slice(5));
          dash.updateSettings({ streaming: { abr: { autoSwitchBitrate: { video: false } } } });
          dash.setQualityFor('video', idx);
        }
        if (!setQualityLevels(ctx, opts, selectedVal)) return;
      }
      refreshAudio();
    });

    dash.on(window.dashjs.MediaPlayer.events.ERROR, () => {
      if (signal.aborted) return;
      const ctx = state.playingContext;
      if (restoreQuality(ctx)) return;
      if (ctx) {
        if (!ctx._triedUrls) ctx._triedUrls = new Set();
        ctx._triedUrls.add(streamUrl);
        const fallback = Array.isArray(ctx.sources) ? ctx.sources.find((s) => usableQuality(ctx, s, true) && !ctx._triedUrls.has(s.url)) : null;
        if (fallback) {
          ctx._triedUrls.add(fallback.url);
          showToast(`DASH unsupported in browser, switching to ${fallback.label || 'fallback'}...`);
          loadStreamSource(fallback.url, resumeAt);
          return;
        }
      }
      showPlayerError('DASH/HEVC stream error in this browser. Try 720p or 480p quality.');
    });
    return;
  }

  els.videoPlayer.src = streamUrl;

}

function showPlayerError(message) {
  const previous = state.playingContext?.previousAudio;
  if (previous) {
    ++playerRequest;
    previous.audioBusy = false;
    previous._triedUrls = new Set();
    openPlayer(previous);
    showToast('Audio version failed to play. Restored your previous audio.');
    return;
  }
  els.playerErrorText.textContent = message;
  els.playerErrorBanner.classList.remove('hidden');
}

function applyQualityUiOptions(options, activeValue) {
  if (!Array.isArray(options) || !options.length) {
    els.playerQualityPills.innerHTML = '';
    els.playerQualityBar.classList.add('hidden');
    return;
  }

  els.playerQualityPills.innerHTML = '';

  for (const item of options) {

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `chip-btn${item.value === activeValue ? ' active' : ''}`;
    btn.setAttribute('aria-pressed', String(item.value === activeValue));
    btn.textContent = item.shortLabel || item.label;
    btn.dataset.qval = item.value;
    btn.title = item.label;
    btn.addEventListener('click', () => handleQualitySelection(item.value));
    els.playerQualityPills.appendChild(btn);
  }

  els.playerQualityBar.classList.remove('hidden');
}

function setQualityLevels(ctx, options, activeValue) {
  if (state.playingContext !== ctx) return false;
  const target = ctx.qualityCheck?.height;
  const heights = options.map(o => parseStreamHeight(o.shortLabel)).filter(Boolean);
  if (target && heights.length && Math.max(...heights) < target) {
    restoreQuality(ctx, target + 'p is unavailable on this stream. Keeping the previous quality.');
    return false;
  }
  ctx.qualityLevels = { options, activeValue };
  renderSourceQualityControls(ctx);
  return true;
}

function renderSourceQualityControls(ctx) {
  if (!ctx || ctx !== state.playingContext) return;
  // Keep quality choices from other sources alongside the current HLS/DASH levels.
  const levels = ctx.qualityLevels;
  const active = levels?.activeValue || 'src:' + ctx.streamUrl;
  const choices = new Map();
  function add(option, rank) {
    const height = parseStreamHeight(option.shortLabel);
    const key = height || option.value;
    if (!choices.has(key) || choices.get(key).rank < rank) {
      choices.set(key, { ...option, rank, height });
    }
  }
  for (const level of levels?.options || []) {
    add(level, level.value === active ? 6 : 5);
  }
  for (const [i, src] of (ctx.sources || []).entries()) {
    const current = src.url === ctx.streamUrl;
    if (current && levels) continue;
    if (!current && !usableQuality(ctx, src)) continue;
    const height = src.height || parseStreamHeight(src.quality || src.label);
    const shortLabel = height ? height + 'p' : src.quality || src.label || 'Source ' + (i + 1);
    const retry = ctx.rejectedAudio?.has(src.url);
    const label = retry ? 'Retry ' + shortLabel + ' with the selected audio' : shortLabel;
    add({ value: 'src:' + src.url, label, shortLabel }, current ? 4 : retry ? 1 : src.companion ? 2 : 3);
  }
  const options = [...choices.values()].sort((a, b) => a.height - b.height);
  applyQualityUiOptions(options, ctx.qualityCheck ? '' : active);
}

function handleQualitySelection(val) {
  const ctx = state.playingContext;
  if (!val || !ctx || ctx.qualityCheck || ctx.audioBusy) return;
  ctx.qualityRequest = (ctx.qualityRequest || 0) + 1;
  ctx.manualQuality = true;
  if (val.startsWith('hls:') && state.hlsInstance) {
    const lvl = Number(val.slice(4));
    state.hlsInstance.currentLevel = lvl;
    syncStreamAudio(ctx, false);
    renderPlayerAudio(ctx);
    if (ctx.qualityLevels) ctx.qualityLevels.activeValue = val;
    renderSourceQualityControls(ctx);
    const label = lvl === -1 ? 'Auto' : els.playerQualityPills.querySelector('.active')?.textContent || `${lvl}`;
    showToast(label);
    return;
  }
  if (val.startsWith('dash:') && state.dashInstance) {
    const lvl = Number(val.slice(5));
    if (lvl === -1) {
      state.dashInstance.updateSettings({ streaming: { abr: { autoSwitchBitrate: { video: true } } } });
    } else {
      state.dashInstance.updateSettings({ streaming: { abr: { autoSwitchBitrate: { video: false } } } });
      state.dashInstance.setQualityFor('video', lvl);
    }
    syncStreamAudio(ctx, false);
    renderPlayerAudio(ctx);
    if (ctx.qualityLevels) ctx.qualityLevels.activeValue = val;
    renderSourceQualityControls(ctx);
    const label = lvl === -1 ? 'Auto' : els.playerQualityPills.querySelector('.active')?.textContent || `${lvl}`;
    showToast(label);
    return;
  }
  if (val.startsWith('src:') && state.playingContext) {
    const newUrl = val.slice(4);
    if (!newUrl || newUrl === state.playingContext.streamUrl) return;
    switchQuality(ctx, ctx.sources?.find(s => s.url === newUrl));
  }
}

function hdSourcesFor(ctx) {
  if (!ctx.item?.title || ctx.resolver?.provider === 'netmirror') return Promise.resolve([]);
  if (!ctx.hdLookup) {
    ctx.hdLookup = api('/api/resolvers/hd-streams', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: ctx.item.title, type: ctx.item.type || 'movie', year: ctx.item.year || null,
        season: ctx.seasonNumber || 1, episode: ctx.episode?.number || 1
      })
    }).then(res => {
      const titleKey = title => String(title || '')
        .toLowerCase()
        .replace(/\[[^\]]*\]|\([^)]*\)/g, ' ')
        .replace(/\b(?:s\d{1,2}\s*[-–to]+\s*s?\d{1,2}|season\s*\d{1,2}(?:\s*[-–to]+\s*\d{1,2})?|s\d{1,2}|hindi\s*dubbed|hindi|tamil|telugu|malayalam|kannada|english|dual\s*audio|multi\s*audio|dubbed|cam|hdcam)\b/gi, ' ')
        .replace(/[^\p{L}\p{N}]/gu, '');
      if (res.tmdbTitle && titleKey(res.tmdbTitle) && titleKey(res.tmdbTitle) !== titleKey(ctx.item.title)) return [];
      return mapResolvedStreamsToSources(res).map(s => ({ ...s, companion: true }));
    })
      .catch(() => []);
  }
  return ctx.hdLookup;
}

async function enrichPlayerWithHdStreams(ctx) {
  if (!ctx || ctx._hdEnriched || !ctx.item?.title) return;
  ctx._hdEnriched = true;
  const maxExisting = Math.max(0, ...(ctx.sources || []).map((s) => s.height || parseStreamHeight(s.quality || s.label)));
  if (maxExisting >= 1080) return;
  // The selected edition may expose Full HD only when explicitly requested.
  // Keep it independent of title-wide fallback streams and other languages.
  if (ctx.resolver && Number(state.preferredHeight) !== 1080) {
    requestEditionSources(ctx, 'playback', 1080).then(sources => {
      if (ctx !== state.playingContext) return;
      for (const src of sources) {
        if (src.height !== 1080 || !usableQuality(ctx, src, true)) continue;
        if (ctx.sources.some(s => s.url === src.url || (!s.companion && s.height === 1080 && s.type === src.type))) continue;
        ctx.sources.push(src);
      }
      renderSourceQualityControls(ctx);
      if (fileMenu?.primary === ctx) renderFileOptions(fileMenu);
    }).catch(() => {});
  }

  try {
    const hd = await hdSourcesFor(ctx);
    if (state.playingContext !== ctx) return;
    const hdSources = hd.filter(s => usableQuality(ctx, s));
    if (!hdSources.length) return;

    const existingUrls = new Set((ctx.sources || []).map((s) => s.url));
    const merged = [...(ctx.sources || [])];
    for (const src of hdSources) {
      if (!existingUrls.has(src.url)) {
        merged.push(src);
        existingUrls.add(src.url);
      }
    }
    ctx.sources = merged;
    renderSourceQualityControls(ctx);
    if (fileMenu?.primary === ctx) renderFileOptions(fileMenu);

    const pref = Number(state.preferredHeight) || 0;
    if (pref >= 720 && !ctx.manualQuality && !ctx.audioBusy) {
      const match = findClosestByHeight(hdSources.filter(s => usableQuality(ctx, s, true)), pref, (s) => s.height || parseStreamHeight(s.quality || s.label));
      if (match && match.url !== ctx.streamUrl) {
        switchQuality(ctx, match);
      }
    }
  } catch {
    // Non-fatal if TMDB HD companion is unavailable
  }
}

function findClosestByHeight(list, targetHeight, getHeight) {
  if (!Array.isArray(list) || !list.length) return null;
  let best = list[0];
  let bestDiff = Infinity;
  for (const item of list) {
    const h = Number(getHeight(item)) || 0;
    const diff = h ? Math.abs(h - targetHeight) : 99999;
    if (diff < bestDiff) {
      bestDiff = diff;
      best = item;
    }
  }
  return best;
}

async function applyCustomQuality(rawHeight) {
  const height = Math.round(Number(rawHeight));
  if (!Number.isFinite(height) || height < 144 || height > 4320) {
    showToast('Enter custom quality between 144 and 4320 (e.g. 360, 480, 720, 1080)');
    return;
  }

  state.preferredHeight = String(height);
  localStorage.setItem('nm_preferred_height', state.preferredHeight);
  renderMe();

  const ctx = state.playingContext;
  if (!ctx || ctx.audioBusy || ctx.qualityCheck) return;
  ctx.manualQuality = true;
  const request = ctx.qualityRequest = (ctx.qualityRequest || 0) + 1;

  const exactButton = Array.from(els.playerQualityPills.children)
    .find(btn => btn.textContent === height + 'p');
  if (ctx.qualityLevels && exactButton) {
    handleQualitySelection(exactButton.dataset.qval);
    return;
  }

  if (state.hlsInstance && Array.isArray(state.hlsInstance.levels) && state.hlsInstance.levels.length > 1) {
    const bestLevel = findClosestByHeight(
      state.hlsInstance.levels.map((lvl, idx) => ({ idx, height: lvl.height || 0 })),
      height,
      (x) => x.height
    );
    if (bestLevel) {
      handleQualitySelection(`hls:${bestLevel.idx}`);
      showToast(`Custom quality ${height}p -> matched ${bestLevel.height || 'level'}p`);
      return;
    }
  }

  if (state.dashInstance) {
    const bitrates = state.dashInstance.getBitrateInfoListFor('video') || [];
    if (bitrates.length > 0) {
      const bestLevel = findClosestByHeight(
        bitrates.map((b, idx) => ({ idx, height: b.height || 0 })),
        height,
        (x) => x.height
      );
      if (bestLevel) {
        handleQualitySelection(`dash:${bestLevel.idx}`);
        showToast(`Custom quality ${height}p -> matched ${bestLevel.height || 'level'}p`);
        return;
      }
    }
  }

  // Ask for the selected edition first. Never use an unverified title-only
  // match just because it has a closer resolution.
  const isCurrent = () => ctx === state.playingContext && request === ctx.qualityRequest && !ctx.audioBusy;
  const target = () => (ctx.sources || []).find(s => !s.companion && usableQuality(ctx, s)
    && (s.height || parseStreamHeight(s.quality || s.label)) === height);
  if (!target() && ctx.resolver) {
    try {
      showToast('Checking ' + height + 'p audio…');
      const resolved = await api('/api/resolvers/resolve', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...ctx.resolver, title: ctx.item?.title, type: ctx.item?.type, year: ctx.item?.year, preferred_height: height })
      });
      if (!isCurrent()) return;
      for (const s of mapResolvedStreamsToSources(resolved)) {
        if (usableQuality(ctx, s) && !ctx.sources.some(old => old.url === s.url ||
          (!old.companion && old.height === s.height && old.label === s.label))) ctx.sources.push(s);
      }
      renderSourceQualityControls(ctx);
    } catch { /* Keep using the current edition. */ }
  }
  if (!isCurrent()) return;
  if (height >= 720) {
    await enrichPlayerWithHdStreams(ctx);
    if (!isCurrent()) return;
  }
  const exact = target() || (ctx.sources || []).find(s => usableQuality(ctx, s) &&
    (s.height || parseStreamHeight(s.quality || s.label)) === height);
  const best = exact || findClosestByHeight(ctx.sources, height, s => s.height || parseStreamHeight(s.quality || s.label));
  if (!best || best.url === ctx.streamUrl) {
    showToast(best ? 'Already playing the closest available quality.' : 'Saved default quality.');
    return;
  }
  switchQuality(ctx, best);
}

function renderPlayerEpisodes(ctx) {
  const item = ctx.item;
  const isSeries = item?.type === 'series' && Array.isArray(item.seasons) && item.seasons.length > 0;
  els.playerEpisodesPanel.classList.toggle('hidden', !isSeries);
  els.playerLayout.classList.toggle('with-episodes', isSeries);
  if (!isSeries) return;

  const activeSeasonNum = ctx.seasonNumber || item.seasons[0].season;
  els.playerSeasonSelect.innerHTML = '';
  for (const s of item.seasons) {
    const opt = document.createElement('option');
    opt.value = String(s.season);
    opt.textContent = s.title || `Season ${s.season}`;
    if (s.season === activeSeasonNum) opt.selected = true;
    els.playerSeasonSelect.appendChild(opt);
  }

  renderPlayerSeasonEpisodes(item, activeSeasonNum, ctx.episode?.id || null);
}

function renderPlayerSeasonEpisodes(item, seasonNum, activeEpId) {
  const season = item.seasons.find((s) => Number(s.season) === Number(seasonNum)) || item.seasons[0];
  els.playerEpisodesList.innerHTML = '';
  for (const ep of season?.episodes || []) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `player-ep-item${ep.id === activeEpId ? ' active' : ''}`;
    btn.innerHTML = `
      <div class="episode-num">${ep.number}</div>
      <div class="episode-main">
        <p class="episode-title">${escapeHtml(ep.title)}</p>
        <span class="muted">${escapeHtml(ep.duration || '')}</span>
      </div>
    `;
    btn.addEventListener('click', () => {
      playItem(item, season.season, ep, 0);
    });
    els.playerEpisodesList.appendChild(btn);
  }
}

function startUpNextCountdown() {
  const ctx = state.playingContext;
  if (!ctx?.nextCtx || !ctx.item) return;
  clearUpNextCountdown();
  let remaining = 5;
  els.upNextLabel.textContent = `S${ctx.nextCtx.seasonNumber}:E${ctx.nextCtx.episode.number} • ${ctx.nextCtx.episode.title}`;
  els.upNextCountdown.textContent = String(remaining);
  els.upNextOverlay.classList.remove('hidden');

  state.upNextTimer = setInterval(() => {
    remaining -= 1;
    els.upNextCountdown.textContent = String(Math.max(0, remaining));
    if (remaining <= 0) {
      clearUpNextCountdown();
      playItem(ctx.item, ctx.nextCtx.seasonNumber, ctx.nextCtx.episode, 0);
    }
  }, 1000);
}

function openPlayer(ctx) {
  const starting = !state.playingContext;
  if (starting) {
    const details = !els.detailModal.classList.contains('hidden');
    playerOrigin = {
      details, focus: document.activeElement,
      scrollTop: details ? els.detailModal.querySelector('.modal-card')?.scrollTop : 0
    };
    if (details) els.detailModal.classList.add('hidden');
    // One entry per visit to the player, not per episode or language change.
    if (!history.state?.burnerPlayer) {
      history.pushState({ ...history.state, burnerPlayer: true }, '');
    }
  }
  state.playingContext = ctx;
  state.lastProgressSentAt = 0;
  if (!ctx.captionLanguage) state.subtitlesEnabled = false;

  els.playerTitle.textContent = ctx.title;
  els.playerSubtitle.textContent = ctx.subtitle || '';
  els.speedSelect.value = ctx.rate || '1';
  els.videoPlayer.playbackRate = Number(els.speedSelect.value) || 1;
  els.subtitleSelect.innerHTML = '';
  els.subtitleSelect.classList.add('hidden');

  els.nextEpisodeBtn.classList.toggle('hidden', !ctx.nextCtx);
  renderSourceQualityControls(ctx);
  renderPlayerEpisodes(ctx);
  els.playerModal.classList.remove('hidden');

  loadStreamSource(ctx.streamUrl, ctx.resumeAt || 0);
  loadPlayerAudio(ctx);
  if (starting) els.playerModal.focus({ preventScroll: true });
  enrichPlayerWithHdStreams(ctx);
  if (ctx.nextCtx?.episode) {
    prefetchPlayable(ctx.item, ctx.nextCtx.seasonNumber, ctx.nextCtx.episode);
  }

  const subId = ctx.subjectId || ctx.item?.subjectId || '';
  const stId = ctx.resolvedStreamId || '';
  if (subId && stId && !ctx.subtitleUrl && ctx.resolver?.provider !== 'netmirror') {
    loadLiveMovieBoxCaptions(subId, stId, ctx);
  }
}

async function loadLiveMovieBoxCaptions(subjectId, streamId, ctx) {
  try {
    const res = await api(`/api/apk/captions?subjectId=${encodeURIComponent(subjectId)}&streamId=${encodeURIComponent(streamId)}`);
    const captions = Array.isArray(res.captions) ? res.captions : [];
    if (!captions.length || state.playingContext !== ctx) return;

    els.subtitleSelect.innerHTML = '<option value="">Subtitles: Off</option>';
    for (const c of captions) {
      const opt = document.createElement('option');
      opt.value = c.proxyUrl;
      opt.dataset.language = c.lan || c.lanName;
      opt.textContent = `CC: ${c.lanName}`;
      els.subtitleSelect.appendChild(opt);
    }
    els.subtitleSelect.classList.remove('hidden');
    if (ctx.captionLanguage) {
      const selectedCap = captions.find(c => (c.lan || c.lanName) === ctx.captionLanguage);
      if (selectedCap) {
        els.subtitleSelect.value = selectedCap.proxyUrl;
        ctx.subtitleUrl = selectedCap.proxyUrl;
        state.subtitlesEnabled = true;
        attachSubtitleTrack(selectedCap.proxyUrl);
        return;
      }
    }
    els.subtitleSelect.value = '';
    ctx.subtitleUrl = '';
    state.subtitlesEnabled = false;
    attachSubtitleTrack('');
  } catch {
    // Non-fatal if captions unavailable
  }
}

function closePlayer(restoreDetails = false, fromHistory = false) {
  if (!state.playingContext) return;
  ++playerRequest;
  savePlaybackProgress(true);
  destroyMediaPipeline();
  els.playerModal.classList.add('hidden');
  state.playingContext = null;
  const origin = playerOrigin;
  playerOrigin = null;
  if (restoreDetails && origin?.details) {
    els.detailModal.classList.remove('hidden');
    const card = els.detailModal.querySelector('.modal-card');
    if (card) card.scrollTop = origin.scrollTop || 0;
  }
  if (origin?.focus?.isConnected) origin.focus.focus({ preventScroll: true });
  if (!fromHistory && history.state?.burnerPlayer) history.back();
}

els.playerBackBtn.addEventListener('click', () => closePlayer(true));
els.audioSelect.addEventListener('change', switchPlayerAudio);
window.addEventListener('popstate', () => {
  if (state.playingContext && !history.state?.burnerPlayer) closePlayer(true, true);
});

async function savePlaybackProgress(force = false) {
  const ctx = state.playingContext;
  if (!ctx || !ctx.itemId || els.videoPlayer.readyState < 1 || ctx.previousAudio || ctx.qualityCheck) return;
  const now = Date.now();
  if (!force && now - state.lastProgressSentAt < 5000) return;

  const currentTime = els.videoPlayer.currentTime || 0;
  const duration = els.videoPlayer.duration || 0;
  if (currentTime < 1 && !force) return;

  state.lastProgressSentAt = now;
  try {
    const res = await api('/api/history', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        itemId: ctx.itemId,
        episodeId: ctx.episode?.id || null,
        episodeTitle: ctx.episode?.title || null,
        seasonNumber: ctx.seasonNumber || null,
        episodeNumber: ctx.episode?.number || null,
        progressSeconds: currentTime,
        durationSeconds: duration,
        item: ctx.item || null
      })
    });
    state.history = res.history;
    if (state.activeTab === 'Home') renderContinueWatching();
  } catch {
    // Non-fatal background progress save
  }
}

async function toggleWatchlist(itemId) {
  const item =
    (state.selectedItem && state.selectedItem.id === itemId ? state.selectedItem : null) ||
    state.items.find((x) => x.id === itemId) ||
    state.allItems.find((x) => x.id === itemId) ||
    null;
  const res = await api('/api/watchlist/toggle', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ itemId, item })
  });
  state.watchlist = res.watchlist;
  showToast(res.saved ? 'Added to My List' : 'Removed from My List');
  if (state.selectedItem && state.selectedItem.id === itemId) {
    updateDetailButtons(state.selectedItem);
  }
  if (state.activeTab === 'MyList') {
    await loadCatalog();
  } else {
    renderHero();
  }
}

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

// Event Listeners
els.brandBtn.addEventListener('click', () => {
  state.activeTab = 'Home';
  state.searchQuery = '';
  els.searchInput.value = '';
  renderTabs();
  loadCatalog();
});

let searchTimer = null;
els.searchInput.addEventListener('input', () => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => {
    state.searchQuery = els.searchInput.value.trim();
    if (state.searchQuery && ['Resolvers', 'Downloads', 'MyList'].includes(state.activeTab)) {
      state.activeTab = 'Home';
      renderTabs();
    }
    loadCatalog();
  }, 280);
});

els.detailPlayBtn.addEventListener('click', () => {
  if (!state.selectedItem) return;
  const item = state.selectedItem;
  playItem(item);
});

els.detailWatchlistBtn.addEventListener('click', () => {
  if (state.selectedItem) toggleWatchlist(state.selectedItem.id);
});

// File downloads are separate from saved library entries. Only hand a standalone
// video to the browser, never a streaming playlist or a subtitle URL.
function videoFile(source) {
  if (!source?.url || source.downloadable === false || source.isHls || source.isDash) return null;
  let url;
  try { url = new URL(source.url, location.href); } catch { return null; }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return null;
  const baseUrl = getApiBase();
  const apiOrigin = baseUrl ? new URL(baseUrl, location.href).origin : location.origin;
  const local = url.origin === location.origin || url.origin === apiOrigin;
  const filePath = local && url.pathname === '/api/stream/file' ? url.searchParams.get('name') || '' : url.pathname;
  const type = (url.searchParams.get('format') || source.type || '').toLowerCase();
  if (['dash', 'hls', 'm3u8', 'mpd'].includes(type) || /\.(m3u8?|mpd|ts|m4s|vtt|srt)$/i.test(filePath)) return null;
  const formats = ['mp4', 'webm', 'mkv', 'mov', 'm4v'];
  const extension = filePath.match(/\.(mp4|webm|mkv|mov|m4v)$/i)?.[1]?.toLowerCase()
    || (formats.includes(type) ? type : source.isMp4 ? 'mp4' : '');
  if (!extension) return null;
  if (local && url.pathname === '/api/resolvers/proxy') url.searchParams.set('download', '1');
  return { url: url.href, local, extension, sizeBytes: Number(source.sizeBytes || source.size_bytes) || 0,
    height: Number(source.height) || parseStreamHeight(source.quality || source.label) };
}

function videoName(value) {
  const clean = String(value || 'Video').normalize('NFC')
    .replace(/[<>:"/\\|?*\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, ' ')
    .replace(/\s+/g, ' ').trim().slice(0, 110).replace(/[ .]+$/, '');
  return /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(clean) ? '_' + clean : clean || 'Video';
}

function downloadableVideo(ctx) {
  const all = ctx.sources || [];
  const current = all.find(source => source.url === ctx.streamUrl) || { url: ctx.streamUrl };
  const candidates = [current, ...all.filter(s => s.url !== current.url)];
  const file = candidates.map(videoFile).find(Boolean);
  if (!file) throw new Error('This stream has no direct video file. Choose a downloadable MP4 or WebM version.');
  return nameVideoFile(ctx, file);
}

function nameVideoFile(ctx, file) {
  const number = value => String(value).padStart(2, '0');
  const episode = ctx.episode ? ' - S' + number(ctx.seasonNumber) + 'E' + number(ctx.episode.number) : '';
  const title = videoName(ctx.title) + episode;
  const quality = file.height ? ' - ' + file.height + 'p' : '';
  return { ...file, title, name: title + quality + '.' + file.extension };
}

function saveInBrowser(url, name) {
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = name;
  anchor.rel = 'noopener';
  document.body.appendChild(anchor);
  try { anchor.click(); } finally { anchor.remove(); }
}

async function videoResponse(file, signal) {
  const response = await fetch(file.url, { signal, credentials: 'same-origin' });
  const mime = (response.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
  const range = /^bytes 0-(\d+)\/(\d+)$/i.exec(response.headers.get('content-range') || '');
  const complete = response.status === 200 || (response.status === 206 && range && Number(range[1]) + 1 === Number(range[2]));
  if (!complete || !response.body ||
      response.headers.get('content-length') === '0' ||
      (mime && !mime.startsWith('video/') && !['application/octet-stream', 'application/mp4', 'application/x-matroska'].includes(mime))) {
    await response.body?.cancel().catch(() => {});
    throw new Error('Video unavailable or incomplete (HTTP ' + response.status + ').');
  }
  return response;
}

async function startBrowserDownload(file) {
  // Same-origin files stream through the normal browser download manager.
  if (file.local) {
    saveInBrowser(file.url, file.name);
    return 'Download requested. Check browser Downloads (Ctrl+J).';
  }
  // Browsers ignore the download attribute on cross-origin links.
  if (typeof window.showSaveFilePicker === 'function' && navigator.userActivation?.isActive) {
    const handle = await window.showSaveFilePicker({ suggestedName: file.name, startIn: 'downloads' });
    const response = await videoResponse(file);
    await response.body.pipeTo(await handle.createWritable());
    return 'Saved ' + file.name;
  }
  const response = await videoResponse(file);
  const blob = await response.blob();
  if (!blob.size) throw new Error('The video file is empty.');
  const url = URL.createObjectURL(blob);
  try { saveInBrowser(url, file.name); }
  finally { setTimeout(() => URL.revokeObjectURL(url), 60000); }
  return 'Download requested. Check browser Downloads (Ctrl+J).';
}

async function rememberDownload(ctx, file) {
  if (!ctx.itemId || !ctx.item) return;
  const res = await api('/api/downloads', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      itemId: ctx.itemId, title: file.title, episodeId: ctx.episode?.id || null,
      resolver: ctx.resolver || null, streamUrl: ctx.resolver ? '' : ctx.streamUrl,
      item: ctx.item
    })
  });
  state.downloads = res.downloads;
  renderDownloads();
}

const pendingDownloads = new Set();
async function downloadOne(button, item, season, ep, playing = null, selectedFile = null) {
  if (playing && (playing.audioBusy || playing.qualityCheck)) {
    showToast('Wait for the audio and quality change to finish.');
    return;
  }
  if (!playing && item?.type === 'series' && !ep) {
    showToast('Select an episode to download.');
    return;
  }
  const key = JSON.stringify([item?.id || playing?.title, season, ep?.id || ep?.number]);
  if (pendingDownloads.has(key)) return showToast('This download is already being prepared.');
  pendingDownloads.add(key);
  button.disabled = true;
  button.setAttribute('aria-busy', 'true');
  try {
    if (!playing) showToast('Preparing download…');
    const ctx = playing || await preparePlayer(item, season, ep, 0);
    const file = selectedFile || downloadableVideo(ctx);
    const message = await startBrowserDownload(file);
    showToast(message);
    await rememberDownload(ctx, file).catch(() => showToast('Download sent, but the library entry could not be saved.'));
  } catch (err) {
    showToast(err.name === 'AbortError' ? 'Download cancelled.' : err.message || 'Could not download this video.');
  } finally {
    pendingDownloads.delete(key);
    button.disabled = false;
    button.removeAttribute('aria-busy');
  }
}

async function requestEditionSources(ctx, purpose, height, signal) {
  if (!ctx.resolver) return [];
  const result = await api('/api/resolvers/resolve', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, signal,
    body: JSON.stringify({ ...ctx.resolver, purpose, preferred_height: height })
  });
  const sources = mapResolvedStreamsToSources(result);
  if (ctx.resolver.provider === 'netmirror') sources.forEach(s => { s.companion = true; });
  return sources;
}

// Keep selection independent of the playback quality, URL and active audio track.
function filesByHeight(ctx, extras = []) {
  const choices = new Map();
  const sources = ctx.sources || [];
  const active = sources.find(s => s.url === ctx.streamUrl) || { url: ctx.streamUrl };
  for (const source of [active, ...sources, ...extras]) {
    if (!usableQuality(ctx, source, true)) continue;
    const file = videoFile(source);
    if (!file || choices.has(file.height)) continue;
    choices.set(file.height, nameVideoFile(ctx, file));
  }
  return choices;
}
// Preserve the exact stream, rendition and audio selection through the save.
async function playlistFiles(ctx, sources, signal, report, offerOtherAudio = Boolean(report)) {
  const eligible = sources.filter(s => (s.isHls && s.downloadable === true && !ctx.rejectedAudio?.has(s.url)) ||
    (s.isDash && (s.downloadable === true || report)));
  const results = new Map();
  if (!eligible.length) return results;
  const {inspectHls, inspectDash} = await import('/media-download.js');
  const audio = wantedAudio(ctx);
  const matches = (wanted, name) => matchesAudio(wanted, {key:audioKey(name), label:name});
  for (const source of eligible) {
    signal.throwIfAborted();
    if (!source.isDash && audio && sourceAudio(source) && !matchesAudio(audio, sourceAudio(source))) continue;
    const inspect = source.isDash ? inspectDash : inspectHls;
    const variants = await inspect(source, audio, matches, signal, report, offerOtherAudio).catch(() => []);
    for (const variant of variants) {
      if (!variant.otherAudio && ctx.rejectedAudio?.has(source.url)) continue;
      if (variant.otherAudio && variant.height < 720) continue;
      const lang = variant.sound?.lang || source.audioLanguage;
      const otherAudio = variant.otherAudio ? (audioKey(lang) ? languageLabel(lang) : 'Audio unlisted') : '';
      const key = otherAudio ? 'other-' + (audioKey(lang) || 'und') + '-' + variant.height : variant.height;
      if (results.has(key)) continue;
      const edition = otherAudio ? {...ctx, title:ctx.title.replace(/\s*\[[^\]]+\]/g,'')+' ['+otherAudio+']'} : ctx;
      const file = nameVideoFile(edition, {height:variant.height, extension:'mp4', url:variant.url, otherAudio, key,
        [source.isDash ? 'dash' : 'hls']: variant, sizeBytes:variant.sizeBytes || 0, companion:source.companion});
      results.set(key, file);
    }
  }
  return results;
}

function episodeCode({season, ep}) {
  return 'S' + String(season).padStart(2, '0') + 'E' + String(ep.number).padStart(2, '0');
}

function segmentedFile(file) {
  return Boolean(file?.hls || file?.dash);
}

// A failed playback lookup should not hide an independent download source.
async function downloadContext(item, season, ep, height) {
  try { return await preparePlayer(item, season, ep, 0, height); }
  catch (err) {
    const resolver = ep?.resolver ||
      (item.resolver && (ep ? {...item.resolver, season, episode:ep.number} : item.resolver));
    if (!resolver) throw err;
    return {item, itemId:item.id, title:item.title, resolver, sources:[], episode:ep, seasonNumber:season};
  }
}

// Check the same edition and companion streams for every selected episode.
async function findEpisodeFile(ctx, selected, signal) {
  const {height, companion:preferCompanion, otherAudio} = selected;
  const direct = !otherAudio && filesByHeight(ctx).get(height);
  if (direct) return direct;
  const check = async sources => {
    signal.throwIfAborted();
    if (otherAudio) {
      const sameTrack = lang => selected.key === 'other-' + (audioKey(lang) || 'und') + '-' + height;
      return (await playlistFiles(ctx,sources,signal,null,sameTrack)).get(selected.key);
    }
    return filesByHeight(ctx, sources).get(height) || (await playlistFiles(ctx, sources, signal)).get(height);
  };
  const local = await check(ctx.sources || []);
  if (local || !ctx.resolver) return local;
  const companion = async () => check(await hdSourcesFor(ctx));
  const edition = async () => check(await requestEditionSources(ctx,'download',height,signal).catch(() => []));
  const [first,second] = preferCompanion ? [companion,edition] : [edition,companion];
  return await first() || await second();
}

let fileMenu = null;
function closeFileDialog() {
  fileMenu?.controller?.abort();
  fileMenu = null;
  if (els.fileDialog.open) els.fileDialog.close();
}
document.getElementById('closeDownloadQuality').addEventListener('click', closeFileDialog);
els.fileDialog.addEventListener('cancel', event => { event.preventDefault(); closeFileDialog(); });
els.fileDialog.addEventListener('click', event => {
  if (event.target !== els.fileDialog) return;
  const r = els.fileDialog.getBoundingClientRect();
  if (event.clientX < r.left || event.clientX > r.right || event.clientY < r.top || event.clientY > r.bottom) closeFileDialog();
});

function openFileDialog(item, season, ep, playing = null) {
  if (playing?.audioBusy || playing?.qualityCheck) return showToast('Wait for the audio change to finish.');
  if (fileMenu) closeFileDialog();
  const canPick = ep && item?.seasons?.length && typeof window.showDirectoryPicker === 'function';
  const entries = canPick ? item.seasons.flatMap(s => (s.episodes || []).map(e => ({ season: s.season, ep: e }))) : [];
  const current = entries.find(e => String(e.season) === String(season) && String(e.ep.number) === String(ep.number)) || {season, ep};
  if (!entries.includes(current)) entries.unshift(current);
  const menu = fileMenu = {
    item, playing, current, entries, selected: new Set([current]), choice: null, files: new Map()
  };
  const audio = playing ? wantedAudio(playing) : catalogAudio({item, itemId: item?.id, title: item?.title});
  const title = playing?.title || item?.title || 'Video';
  els.fileLabel.textContent = title + (audio?.label && !title.toLowerCase().includes(audio.label.toLowerCase()) ? ' · ' + audio.label : '');
  els.pickPanel.hidden = entries.length < 2;
  els.pickSeason.replaceChildren();
  if (!els.pickPanel.hidden) {
    const seasons = item.seasons.filter(s => s.episodes?.length);
    menu.season = season;
    menu.page = Math.max(0, Math.floor(seasonEntries(menu).indexOf(current) / 10));
    document.getElementById('pickSeriesLabel').hidden = seasons.length < 2;
    for (const s of seasons) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'btn btn-secondary btn-sm';
      btn.textContent = 'S' + s.season;
      btn.setAttribute('aria-label', 'Season ' + s.season);
      btn.dataset.season = String(s.season);
      btn.addEventListener('click', () => {
        menu.season = s.season;
        menu.page = 0;
        renderPickEpisodes(menu);
        updatePicked(menu);
      });
      els.pickSeason.append(btn);
    }
    renderPickEpisodes(menu);
  }
  updatePicked(menu);
  els.fileDialog.showModal();
  els.fileDialog.scrollTop = 0;
}

function seasonEntries(menu) {
  return menu.entries.filter(e => String(e.season) === String(menu.season));
}

function renderPickEpisodes(menu) {
  els.pickEpisodes.replaceChildren();
  const all = seasonEntries(menu);
  for (const btn of els.pickSeason.children) btn.setAttribute('aria-pressed', String(btn.dataset.season === String(menu.season)));
  const start = menu.page * 10;
  els.pickPages.hidden = all.length <= 10;
  els.pickPrev.disabled = !start;
  els.pickNext.disabled = start + 10 >= all.length;
  els.pickPage.textContent = (menu.page + 1) + ' / ' + Math.ceil(all.length / 10);
  for (const entry of all.slice(start, start + 10)) {
    const label = document.createElement('label');
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.checked = menu.selected.has(entry);
    label.title = entry.ep.title || episodeCode(entry);
    input.setAttribute('aria-label', 'Season ' + entry.season + ', episode ' + entry.ep.number);
    input.addEventListener('change', () => {
      if (input.checked) menu.selected.add(entry);
      else menu.selected.delete(entry);
      updatePicked(menu);
    });
    label.append(input, String(entry.ep.number));
    els.pickEpisodes.append(label);
  }
}

els.pickPrev.addEventListener('click', () => { fileMenu.page--; renderPickEpisodes(fileMenu); });
els.pickNext.addEventListener('click', () => { fileMenu.page++; renderPickEpisodes(fileMenu); });
els.pickClear.addEventListener('click', () => {
  fileMenu.selected.clear();
  renderPickEpisodes(fileMenu);
  updatePicked(fileMenu);
});
for (const toggle of [els.pickAll, els.pickSeries]) {
  toggle.addEventListener('change', () => {
    const entries = toggle === els.pickSeries ? fileMenu.entries : seasonEntries(fileMenu);
    for (const entry of entries) {
      if (toggle.checked) fileMenu.selected.add(entry);
      else fileMenu.selected.delete(entry);
    }
    renderPickEpisodes(fileMenu);
    updatePicked(fileMenu);
  });
}

async function updatePicked(menu) {
  const picked = menu.selected;
  for (const [toggle, entries] of [[els.pickAll, seasonEntries(menu)], [els.pickSeries, menu.entries]]) {
    const selected = entries.filter(e => picked.has(e)).length;
    toggle.checked = selected > 0 && selected === entries.length;
    toggle.indeterminate = selected > 0 && selected < entries.length;
  }
  els.pickCount.textContent = picked.size + (picked.size === 1 ? ' episode selected' : ' episodes selected');
  const first = picked.has(menu.current) ? menu.current : menu.entries.find(e => picked.has(e));
  if (menu.first === first) return updateFileSummary(menu);
  menu.controller?.abort();
  const controller = menu.controller = new AbortController();
  const signal = controller.signal;
  menu.first = first;
  menu.primary = null;
  menu.extra = [];
  menu.variants = new Map();
  menu.fullHd = '';
  menu.loading = Boolean(first);
  menu.failed = false;
  renderFileOptions(menu);
  if (!first) return;
  try {
    const ctx = first === menu.current && menu.playing
      ? menu.playing : await downloadContext(menu.item, first.season, first.ep, 1080);
    if (signal.aborted) return;
    menu.primary = ctx;
    renderFileOptions(menu);
    const seen = new Set();
    const report = codes => {
      if (signal.aborted) return;
      const languages = new Set(codes.filter(audioKey).map(code => languageLabel(code)));
      menu.fullHd = [...languages].join(', ') || 'Language unlisted';
    };
    const collect = async (sources, extra = false) => {
      if (signal.aborted) return;
      const fresh = sources.filter(s => !seen.has(s.url) && seen.add(s.url));
      if (extra) {
        menu.extra.push(...fresh);
        renderFileOptions(menu);
      }
      const variants = await playlistFiles(ctx, fresh, signal, report);
      if (signal.aborted) return;
      for (const [height,file] of variants) {
        if (!menu.variants.has(height) || !file.companion) menu.variants.set(height,file);
      }
      renderFileOptions(menu);
    };
    const jobs = [collect(ctx.sources || [])];
    if (ctx.resolver && !filesByHeight(ctx).has(1080)) {
      jobs.push(hdSourcesFor(ctx).then(sources => collect(sources,true)));
      jobs.push(requestEditionSources(ctx,'download',1080,signal).then(sources => collect(sources,true)));
    }
    const results = await Promise.allSettled(jobs);
    if (!signal.aborted) menu.failed = results.some(r => r.status === 'rejected');
  } catch {
    if (!signal.aborted) menu.failed = true;
  } finally {
    if (!signal.aborted) {
      menu.loading = false;
      renderFileOptions(menu);
    }
  }
}

function renderFileOptions(menu) {
  if (fileMenu !== menu) return;
  const ctx = menu.primary;
  const files = menu.files = ctx ? filesByHeight(ctx, menu.extra) : new Map();
  for (const [key,file] of menu.variants) if (!files.has(key)) files.set(key,file);
  for (const [key,file] of files) {
    if (file.otherAudio && files.has(file.height) && key !== menu.choice) files.delete(key);
  }
  const choices = [...files.keys()].sort((a,b) => files.get(b).height-files.get(a).height);
  if (ctx && !menu.manualHeight && !files.has(menu.choice)) {
    const active = ctx.sources?.find(s => s.url === ctx.streamUrl);
    const playingHeight = active?.height || parseStreamHeight(active?.quality || active?.label);
    menu.choice = files.has(playingHeight) ? playingHeight : choices.find(key => !files.get(key).otherAudio);
  }
  const focus = els.fileList.contains(document.activeElement);
  els.fileList.replaceChildren();
  for (const key of choices) {
    const file = files.get(key);
    const {height} = file;
    const label = document.createElement('label');
    label.className = 'file-quality';
    const radio = document.createElement('input');
    radio.type = 'radio';
    radio.name = 'downloadResolution';
    radio.value = String(key);
    radio.checked = key === menu.choice;
    radio.addEventListener('change', () => {
      menu.manualHeight = true;
      menu.choice = key;
      updateFileSummary(menu);
    });
    const name = document.createElement('strong');
    name.textContent = height ? height + 'p' : 'Original';
    if (file.otherAudio) name.textContent += ' · ' + file.otherAudio;
    const desc = document.createElement('small');
    const bytes = file.sizeBytes;
    const size = bytes >= 1e9 ? (bytes / 1e9).toFixed(2) + ' GB' : Math.max(1, Math.round(bytes / 1e6)) + ' MB';
    const tier = height >= 2160 ? '4K' : height === 1080 ? 'Full HD' : height === 720 ? 'HD' : '';
    desc.textContent = [file.otherAudio ? '' : tier,file.extension.toUpperCase(),bytes > 0 ? (file.dash ? '≈ ' : '') + size : ''].filter(Boolean).join(' · ');
    label.append(radio, name, desc);
    els.fileList.append(label);
    if (focus && radio.checked) radio.focus({preventScroll:true});
  }
  updateFileSummary(menu);
}

function updateFileSummary(menu) {
  const count = menu.selected.size;
  const selected = menu.files.get(menu.choice);
  const enabled = count > 0 && Boolean(selected);
  const quality = enabled && selected.height ? ' ' + selected.height + 'p' + (selected.otherAudio ? ' · '+selected.otherAudio : '') : '';
  const first = menu.first?.ep ? episodeCode(menu.first) : '';
  const info = [];
  if (!count) info.push('Select at least one episode.');
  else if (selected?.otherAudio) info.push(selected.otherAudio === 'Audio unlisted'
    ? 'The source does not specify the audio language. It may differ from your selected dub.'
    : 'This download uses '+selected.otherAudio+' audio. Playback stays unchanged.');
  else if ([...menu.files.values()].some(f => f.otherAudio)) info.push('HD options with a different or unlisted audio track are marked above. Choose one to switch download audio.');
  else if (menu.fullHd && !menu.files.has(1080) && enabled) info.push('1080p playback · ' + menu.fullHd + '. ' +
    (menu.loading ? 'Checking for a file…' : 'No 1080p download found.'));
  else if (menu.loading && !menu.files.has(1080)) info.push(enabled ? 'Checking HD downloads…' : 'Checking available files…');
  else if (!enabled && menu.files.size) info.push('Selected quality unavailable. Choose another quality.');
  else if (!enabled && menu.failed) info.push('Could not load download options. Try again or select another episode.');
  else if (!enabled) info.push('No downloadable video found for this audio. Try another episode or dub.');
  else if (![...menu.files.keys()].some(h => h >= 1080)) info.push('No 1080p file found for this audio.');
  if (enabled && count > 1) {
    info.push('Sizes for ' + first + ' only. Episodes without this quality will be skipped.');
  } else if (enabled && !info.length) {
    info.push(segmentedFile(selected) ? 'Choose where to save the MP4. Keep this tab open.' : 'Saves to your browser’s download folder.');
  }
  els.fileStatus.textContent = info.join(' ');
  els.fileConfirm.disabled = !enabled;
  els.fileConfirm.querySelector('span').textContent = count > 1
    ? 'Download ' + count + ' episodes' + (quality ? ' ·' + quality : '') : 'Download' + quality;
}

els.fileConfirm.addEventListener('click', () => {
  const menu = fileMenu;
  const file = menu?.files.get(menu.choice);
  if (!file || !menu.selected.size || !menu.primary) return;
  if (menu.playing && menu.playing !== state.playingContext) return closeFileDialog();
  const entries = menu.entries.filter(e => menu.selected.has(e));
  const ctx = menu.primary;
  if ((entries.length > 1 || segmentedFile(file)) && batchController) {
    els.fileStatus.textContent = 'Finish or cancel the current batch first.';
    return;
  }
  closeFileDialog();
  if (entries.length === 1 && !segmentedFile(file)) {
    const button = menu.playing ? els.playerDownloadBtn : els.detailDownloadBtn;
    downloadOne(button, menu.item, ctx.seasonNumber, ctx.episode, ctx, file);
  } else {
    downloadBatch(menu.item || {title:ctx.title}, entries, {height:file.height, first:menu.first, ctx, file});
  }
});

let batchController = null;
function fileError(err) {
  if (err.name === 'NotAllowedError' || err.name === 'SecurityError') return 'Write access denied. Choose a subfolder inside Downloads and allow changes.';
  if (err.name === 'QuotaExceededError') return 'Not enough free space.';
  if (err.name === 'NoModificationAllowedError') return 'File is locked. Close it or choose another folder.';
  if (err.name === 'NotFoundError') return 'The folder is no longer available.';
  if (err.name === 'TypeError') return 'Network or file error. Check the connection and try again.';
  return (err.message || 'File could not be saved.').slice(0,135);
}

async function downloadBatch(item, entries, selection = null) {
  if (batchController) return showToast('A download is already running.');
  const controller = new AbortController();
  const { signal } = controller;
  batchController = controller;
  let saved = 0, skipped = 0, cursor = 0;
  const missing = [], failed = [], active = new Set(), reserved = new Set();
  const transfers = new Map();
  const failures = new Set();
  let directory, singleHandle, lastUpdate = 0;
  const started = performance.now();
  function progress(force = true) {
    const now = performance.now();
    if (!force && now - lastUpdate < 250) return;
    lastUpdate = now;
    const bytes = [...transfers.values()].reduce((sum,t) => sum + t.bytes,0);
    const fraction = [...transfers.values()].reduce((sum,t) => sum + (t.done || !t.total ? 0 : Math.min(.99,t.bytes/t.total)),0);
    els.downloadTitle.textContent = item.title + ' · ' + [...active].join(', ');
    const complete = saved + skipped + failed.length + missing.length;
    const speed = (bytes / 1000 / Math.max(1000,now-started)).toFixed(1);
    if (!complete && !fraction) els.downloadMeter.removeAttribute('value');
    else els.downloadMeter.value = complete + fraction;
    const amount = bytes ? (bytes/1e6).toFixed(1) + ' MB · ' + speed + ' MB/s' : 'Connecting…';
    els.downloadStatus.textContent = amount + ' · ' + complete + '/' + entries.length + ' complete · Keep this tab open';
  }
  async function worker() {
    while (cursor < entries.length && !signal.aborted) {
      const entry = entries[cursor++];
      const {season, ep} = entry;
      const code = ep ? episodeCode(entry) : 'Video';
      active.add(code);
      progress();
      try {
        const prepared = entry === selection?.first;
        const ctx = prepared ? selection.ctx : await downloadContext(item, season, ep, selection?.height);
        signal.throwIfAborted();
        let file;
        if (prepared) file = selection.file;
        else if (!selection) file = downloadableVideo(ctx);
        else {
          const audio = wantedAudio(selection.ctx);
          if (audio) ctx.trackPreference = audio;
          file = await findEpisodeFile(ctx,selection.file,signal);
          if (!file) { missing.push(code); continue; }
        }
        if (reserved.has(file.name)) { skipped++; continue; }
        reserved.add(file.name);
        const existing = singleHandle ? null : await directory.getFileHandle(file.name).catch(err => {
          if (err.name !== 'NotFoundError') throw err;
          return null;
        });
        if (existing && (!existing.getFile || (await existing.getFile()).size > 0)) { skipped++; continue; }
        signal.throwIfAborted();
        const handle = singleHandle || existing || await directory.getFileHandle(file.name, { create: true });
        const transfer = {bytes:0, total:0, done:false};
        transfers.set(code,transfer);
        const tick = (bytes,total) => {
          transfer.bytes = bytes;
          transfer.total = total;
          progress(false);
        };
        try {
          if (segmentedFile(file)) {
            const {saveHls} = await import('/media-download.js');
            await saveHls(file,handle,signal,tick);
          } else {
            const response = await videoResponse(file, signal);
            const total = Number(response.headers.get('content-length')) || 0;
            const meter = new TransformStream({
              transform(chunk, output) {
                tick(transfer.bytes + chunk.byteLength,total);
                output.enqueue(chunk);
              },
              flush() {
                if (!transfer.bytes || (total && transfer.bytes !== total)) throw new Error('The video transfer was interrupted.');
              }
            });
            const writable = await handle.createWritable();
            await response.body.pipeThrough(meter).pipeTo(writable, {signal});
          }
          if (handle.getFile && (await handle.getFile()).size !== transfer.bytes) throw new Error('Incomplete file on disk.');
        } catch (err) {
          if (!singleHandle && !existing && handle.getFile) {
            const partial = await handle.getFile().catch(() => null);
            if (partial?.size === 0) await directory.removeEntry(file.name).catch(() => {});
          }
          throw err;
        } finally { transfer.done = true; }
        saved++;
        await rememberDownload(ctx, file).catch(() => {});
      } catch (err) {
        if (signal.aborted) return;
        failed.push(code);
        failures.add(fileError(err));
        els.downloadMissing.hidden = false;
        els.downloadMissing.textContent = code + ' · ' + fileError(err);
        if (err.name === 'NotAllowedError' || err.name === 'QuotaExceededError') {
          showToast('Folder access or disk space is unavailable.');
          controller.abort();
        }
      } finally {
        active.delete(code);
        if (!signal.aborted) progress();
      }
    }
  }
  try {
    if (entries.length === 1 && segmentedFile(selection?.file) && window.showSaveFilePicker) {
      singleHandle = await window.showSaveFilePicker({ startIn: 'downloads', suggestedName: selection.file.name });
    } else if (window.showDirectoryPicker) {
      directory = await window.showDirectoryPicker({ startIn: 'downloads', mode: 'readwrite' });
    } else throw new Error('Open Burner in Chrome or Edge to save these files.');
    els.downloadProgress.classList.remove('hidden');
    els.downloadCancel.textContent = 'Cancel';
    els.downloadMeter.max = entries.length;
    els.downloadMeter.value = 0;
    els.downloadMissing.hidden = true;
    els.downloadTitle.textContent = item.title;
    els.downloadStatus.textContent = 'Checking folder access…';
    const handle = singleHandle || directory;
    const mode = {mode:'readwrite'};
    if (handle.queryPermission && (await handle.queryPermission(mode)) !== 'granted' &&
        (await handle.requestPermission(mode)) !== 'granted') throw new DOMException('Permission denied','NotAllowedError');
    await Promise.all([worker(), worker()]);
  } catch (err) {
    if (err.name === 'AbortError' && !directory && !singleHandle) showToast('Download cancelled.');
    else {
      failures.add(fileError(err));
      controller.abort();
      els.downloadProgress.classList.remove('hidden');
    }
  } finally {
    batchController = null;
    if (directory || singleHandle || failures.size) {
      els.downloadMeter.value = saved + skipped + missing.length + failed.length;
      els.downloadTitle.textContent = signal.aborted ? 'Download stopped' : 'Download summary';
      els.downloadStatus.textContent = saved + ' saved · ' + skipped + ' already present · ' + failed.length + ' failed';
      const notes = [...failures];
      if (saved || skipped) notes.unshift(singleHandle?.name || 'Folder · ' + directory.name);
      if (missing.length) notes.push((selection.height ? selection.height + 'p' : 'Original') + ' unavailable — ' + missing.join(', '));
      if (failed.length) notes.push('Failed — ' + failed.join(', '));
      els.downloadMissing.textContent = notes.join(' · ');
      els.downloadMissing.hidden = !notes.length;
      els.downloadCancel.textContent = 'Close';
    }
  }
}

els.downloadCancel.addEventListener('click', () => {
  if (batchController) {
    batchController.abort();
    els.downloadStatus.textContent = 'Stopping…';
  } else els.downloadProgress.classList.add('hidden');
});
els.playerDownloadBtn.addEventListener('click', () => {
  const ctx = state.playingContext;
  if (ctx) openFileDialog(ctx.item, ctx.seasonNumber, ctx.episode, ctx);
});
els.detailDownloadBtn.addEventListener('click', () => {
  const item = state.selectedItem;
  if (!item) return;
  if (item.type !== 'series') return openFileDialog(item);
  const season = item.seasons?.find(s => s.season === state.selectedSeason) || item.seasons?.[0];
  const ep = season?.episodes?.[0];
  if (!ep) return showToast('No episodes loaded yet. Try again in a moment.');
  openFileDialog(item, season.season, ep);
});


els.detailDeleteBtn.addEventListener('click', async () => {
  if (!state.selectedItem) return;
  await api(`/api/catalog/${encodeURIComponent(state.selectedItem.id)}`, { method: 'DELETE' });
  els.detailModal.classList.add('hidden');
  showToast('Title deleted');
  await loadCatalog();
});

els.speedSelect.addEventListener('change', () => {
  els.videoPlayer.playbackRate = Number(els.speedSelect.value) || 1;
});

els.subtitleBtn.addEventListener('click', () => {
  state.subtitlesEnabled = !state.subtitlesEnabled;
  updateSubtitleUi();
});

els.playerSeasonSelect.addEventListener('change', () => {
  const ctx = state.playingContext;
  if (!ctx?.item) return;
  renderPlayerSeasonEpisodes(ctx.item, Number(els.playerSeasonSelect.value), ctx.episode?.id || null);
});

els.playerRetryBtn.addEventListener('click', () => {
  if (!state.playingContext?.streamUrl) return;
  loadStreamSource(state.playingContext.streamUrl, els.videoPlayer.currentTime || 0);
});

els.upNextPlayBtn.addEventListener('click', () => {
  const ctx = state.playingContext;
  clearUpNextCountdown();
  if (ctx?.nextCtx && ctx.item) {
    playItem(ctx.item, ctx.nextCtx.seasonNumber, ctx.nextCtx.episode, 0);
  }
});

els.upNextCancelBtn.addEventListener('click', clearUpNextCountdown);

els.nextEpisodeBtn.addEventListener('click', () => {
  const ctx = state.playingContext;
  if (!ctx?.nextCtx || !ctx.item) return;
  clearUpNextCountdown();
  playItem(ctx.item, ctx.nextCtx.seasonNumber, ctx.nextCtx.episode, 0);
});

els.videoPlayer.addEventListener('timeupdate', () => savePlaybackProgress(false));
els.videoPlayer.addEventListener('pause', () => savePlaybackProgress(true));
els.videoPlayer.addEventListener('error', () => {
  if (!state.playingContext) return;
  if (!els.videoPlayer.currentSrc && !els.videoPlayer.getAttribute('src')) return;
  const ctx = state.playingContext;
  if (restoreQuality(ctx)) return;
  if (!ctx._triedUrls) ctx._triedUrls = new Set();
  if (ctx.streamUrl) ctx._triedUrls.add(ctx.streamUrl);
  const fallback = Array.isArray(ctx.sources)
    ? ctx.sources.find((s) => usableQuality(ctx, s, true) && !ctx._triedUrls.has(s.url))
    : null;
  if (fallback) {
    ctx._triedUrls.add(fallback.url);
    showToast(`Switching to ${fallback.label || 'alternate source'}...`);
    loadStreamSource(fallback.url, els.videoPlayer.currentTime || ctx.pendingSeek || (ctx.previousAudio ? ctx.resumeAt : 0));
    return;
  }
  showPlayerError('Video failed to load. Check the stream URL (.mp4/.m3u8) or upload a local video file.');
});
els.videoPlayer.addEventListener('ended', () => {
  savePlaybackProgress(true);
  startUpNextCountdown();
});

// Add Episode inside Series Detail Modal
els.toggleAddEpBtn.addEventListener('click', () => {
  els.addEpisodeForm.classList.toggle('hidden');
  els.addEpStatus.textContent = '';
});

els.cancelAddEpBtn.addEventListener('click', () => {
  els.addEpisodeForm.classList.add('hidden');
});

els.addEpisodeForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  if (!state.selectedItem) return;

  const form = new FormData(els.addEpisodeForm);
  const season = Number(form.get('season')) || 1;
  const number = Number(form.get('number')) || 0;
  const title = String(form.get('title') || '').trim();
  const duration = String(form.get('duration') || '').trim();
  const description = String(form.get('description') || '').trim();
  let streamUrl = String(form.get('streamUrl') || '').trim();
  let subtitleUrl = String(form.get('subtitleUrl') || '').trim();

  const videoFile = els.epVideoFileInput.files?.[0];
  const subFile = els.epSubFileInput.files?.[0];
  els.submitAddEpBtn.disabled = true;

  try {
    if (videoFile) {
      const uploadData = await uploadBinaryAsset('/api/upload', videoFile, els.addEpStatus);
      streamUrl = uploadData.streamUrl;
    }

    if (subFile) {
      const subData = await uploadBinaryAsset('/api/upload-subtitle', subFile, els.addEpStatus);
      subtitleUrl = subData.subtitleUrl;
    }

    if (!streamUrl) {
      throw new Error('Upload a video file or provide a stream URL.');
    }

    els.addEpStatus.textContent = 'Saving episode...';
    const res = await api(`/api/catalog/${encodeURIComponent(state.selectedItem.id)}/episodes`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ season, number, title, duration, description, streamUrl, subtitleUrl })
    });

    state.selectedItem = res.item;
    state.selectedSeason = season;
    els.addEpisodeForm.reset();
    els.addEpisodeForm.classList.add('hidden');
    els.addEpStatus.textContent = '';
    renderEpisodes(res.item);
    await loadCatalog();
    showToast(`Added S${season}E${res.episode.number}: ${res.episode.title}`);
  } catch (err) {
    els.addEpStatus.textContent = err.message;
  } finally {
    els.submitAddEpBtn.disabled = false;
  }
});

// Close modals cleanly
document.querySelectorAll('[data-close]').forEach((el) => {
  el.addEventListener('click', () => {
    const id = el.getAttribute('data-close');
    if (id === 'playerModal') {
      closePlayer();
    } else {
      if (id === 'detailModal') ++playerRequest;
      document.getElementById(id).classList.add('hidden');
    }
  });
});

// Add Media modal
els.addMediaForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const form = new FormData(els.addMediaForm);
  const title = String(form.get('title') || '').trim();
  const type = String(form.get('type') || 'movie');
  const category = String(form.get('category') || 'Movie');
  const year = Number(form.get('year')) || new Date().getFullYear();
  const genres = String(form.get('genres') || '');
  const description = String(form.get('description') || '');
  const poster = String(form.get('poster') || '').trim();
  let streamUrl = String(form.get('streamUrl') || '').trim();
  let subtitleUrl = String(form.get('subtitleUrl') || '').trim();

  const file = els.videoFileInput.files?.[0];
  const subFile = els.subFileInput.files?.[0];
  els.addSubmitBtn.disabled = true;

  try {
    if (file) {
      const uploadData = await uploadBinaryAsset('/api/upload', file, els.addFormStatus);
      streamUrl = uploadData.streamUrl;
    }

    if (subFile) {
      const subData = await uploadBinaryAsset('/api/upload-subtitle', subFile, els.addFormStatus);
      subtitleUrl = subData.subtitleUrl;
    }

    if (!streamUrl) {
      throw new Error('Please upload a video file or provide a stream URL.');
    }

    els.addFormStatus.textContent = 'Saving to catalog...';
    await api('/api/catalog', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title, type, category, year, genres, description, streamUrl, subtitleUrl, poster })
    });

    els.addModal.classList.add('hidden');
    showToast(`Added "${title}"`);
    await loadCatalog();
  } catch (err) {
    els.addFormStatus.textContent = err.message;
  } finally {
    els.addSubmitBtn.disabled = false;
  }
});

// Keyboard shortcuts when player is open
document.addEventListener('keydown', (e) => {
  if (els.fileDialog.open) return;
  if (e.key === 'Escape') {
    if (!els.playerModal.classList.contains('hidden')) {
      closePlayer();
    } else if (!els.staffModal.classList.contains('hidden')) {
      els.staffModal.classList.add('hidden');
    } else if (!els.detailModal.classList.contains('hidden')) {
      ++playerRequest;
      els.detailModal.classList.add('hidden');
    } else if (!els.addModal.classList.contains('hidden')) {
      els.addModal.classList.add('hidden');
    }
    return;
  }

  if (els.playerModal.classList.contains('hidden')) return;
  if (e.altKey || e.ctrlKey || e.metaKey) return;
  if (['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName)) return;
  if (e.code === 'Space' && document.activeElement?.tagName === 'BUTTON') return;

  if (e.code === 'Space') {
    e.preventDefault();
    if (els.videoPlayer.paused) els.videoPlayer.play();
    else els.videoPlayer.pause();
  } else if (e.key === 'ArrowRight') {
    els.videoPlayer.currentTime = Math.min(els.videoPlayer.duration || Infinity, els.videoPlayer.currentTime + 10);
  } else if (e.key === 'ArrowLeft') {
    els.videoPlayer.currentTime = Math.max(0, els.videoPlayer.currentTime - 10);
  } else if (e.key.toLowerCase() === 'f') {
    if (document.fullscreenElement) document.exitFullscreen();
    else els.videoPlayer.requestFullscreen?.();
  } else if (e.key.toLowerCase() === 'm') {
    els.videoPlayer.muted = !els.videoPlayer.muted;
  } else if (e.key.toLowerCase() === 'c' && !els.subtitleBtn.classList.contains('hidden')) {
    state.subtitlesEnabled = !state.subtitlesEnabled;
    updateSubtitleUi();
  }
});

// Initialize
async function loadResolvers() {
  try {
    const data = await api('/api/resolvers');
    state.resolverMeta = data;
    state.resolvers = Array.isArray(data.providers) ? data.providers : [];
    if (!state.selectedResolverId && state.resolvers.length) {
      const firstEnabled = state.resolvers.find(p => p.id === 'netmirror' && p.enabled)
        || state.resolvers.find((p) => p.enabled) || state.resolvers[0];
      state.selectedResolverId = firstEnabled.id;
    }
    renderResolvers();
  } catch (err) {
    els.resolverStatus.textContent = err.message || 'Failed to load resolvers';
  }
}

function renderResolvers() {
  const list = state.resolvers || [];
  const activeCount = list.filter((p) => p.enabled).length;
  els.resolversCount.textContent = `${activeCount} / ${list.length} active`;
  els.resolversSubtitle.textContent = state.resolverMeta?.resolversDir
    ? `Manifest v${state.resolverMeta.manifestVersion} • Connected to ${state.resolverMeta.resolversDir}`
    : '';

  els.resolversGrid.innerHTML = '';
  els.resolverProviderSelect.innerHTML = '';

  for (const p of list) {
    const opt = document.createElement('option');
    opt.value = p.id;
    opt.textContent = p.playbackAlias ? `${p.displayName} (${p.playbackAlias})` : p.displayName;
    if (p.id === state.selectedResolverId) opt.selected = true;
    els.resolverProviderSelect.appendChild(opt);

    const card = document.createElement('button');
    card.type = 'button';
    card.className = `resolver-card${p.id === state.selectedResolverId ? ' active' : ''}`;
    card.innerHTML = `
      <div class="resolver-card-top">
        <span class="resolver-card-title">${escapeHtml(p.displayName)}</span>
        <span class="resolver-badge${p.enabled ? '' : ' off'}">${p.enabled ? 'Connected' : 'Missing'}</span>
      </div>
      <div class="muted">${escapeHtml(p.category)} • v${escapeHtml(p.version)}</div>
      <div class="muted" style="font-size:0.78rem">${escapeHtml(p.refHint)}</div>
    `;
    card.addEventListener('click', () => selectResolverProvider(p.id));
    els.resolversGrid.appendChild(card);
  }

  syncSelectedResolverFields();
}

function selectResolverProvider(providerId) {
  state.selectedResolverId = providerId;
  els.resolverProviderSelect.value = providerId;
  els.resolverServerSelect.innerHTML = '<option value="">Auto (Best Available)</option>';
  els.resolverStatus.textContent = '';
  renderResolvers();
}

function syncSelectedResolverFields() {
  const provider = (state.resolvers || []).find((p) => p.id === state.selectedResolverId);
  if (!provider) return;
  els.resolverHintText.textContent = `${provider.displayName}: ${provider.refHint}`;
  els.resolverRefInput.placeholder = provider.refHint;
  els.resolverSeasonField.classList.toggle('hidden', !provider.supportsSeasonEpisode);
  els.resolverEpisodeField.classList.toggle('hidden', !provider.supportsSeasonEpisode);
  els.resolverServerField.classList.toggle('hidden', !provider.supportsServer);
  els.resolverLoadServersBtn.classList.toggle('hidden', !provider.supportsServer);
  els.resolverPrepareBtn.classList.toggle('hidden', !provider.prepareOnStartup);
}

function renderResolvedResult(resolved, requestPayload) {
  state.lastResolved = { resolved, requestPayload };
  const streams = Array.isArray(resolved.streams) ? resolved.streams : [];
  els.resolverResultBox.classList.remove('hidden');
  els.resolverResultTitle.textContent = resolved.title || requestPayload.ref || 'Resolved Streams';
  els.resolverResultMeta.textContent = `${resolved.provider || requestPayload.provider} • ${resolved.mode || 'resolved'} • ${resolved.durationMs ?? 0}ms • ${streams.length} stream${streams.length === 1 ? '' : 's'}`;

  els.resolverStreamsList.innerHTML = '';
  if (streams.length === 0) {
    els.resolverStreamsList.innerHTML = '<div class="muted">No streams returned.</div>';
  } else {
    streams.forEach((stream, idx) => {
      const row = document.createElement('div');
      row.className = 'resolver-stream-row';
      const label = `${(stream.quality || 'Auto').toUpperCase()} • ${(stream.type || 'HLS').toUpperCase()}`;
      const serverLabel = stream.server ? `Server: ${stream.server}` : '';
      const hostLabel = stream.media_host ? `Host: ${stream.media_host}` : '';
      row.innerHTML = `
        <div>
          <div class="resolver-stream-meta">
            <strong>${escapeHtml(label)}</strong>
            ${serverLabel ? `<span class="pill">${escapeHtml(serverLabel)}</span>` : ''}
            ${hostLabel ? `<span class="muted">${escapeHtml(hostLabel)}</span>` : ''}
          </div>
          <div class="muted" style="font-size:0.78rem;word-break:break-all;margin-top:4px">${escapeHtml(stream.url || '')}</div>
        </div>
        <div class="resolver-workbench-actions">
          <button class="btn btn-primary btn-sm play-resolved-btn" type="button">Play</button>
          <a class="btn btn-secondary btn-sm" href="${escapeHtml(stream.proxyUrl || stream.url || '#')}" target="_blank" rel="noopener">Open URL</a>
        </div>
      `;
      row.querySelector('.play-resolved-btn').addEventListener('click', () => playResolvedStream(idx));
      els.resolverStreamsList.appendChild(row);
    });
  }

  const logs = Array.isArray(resolved.logs) ? resolved.logs : [];
  els.resolverLogsDetails.classList.toggle('hidden', logs.length === 0);
  els.resolverLogsPre.textContent = logs.join('\n');
}

function playResolvedStream(startIndex = 0) {
  if (!state.lastResolved) return;
  const { resolved, requestPayload } = state.lastResolved;
  const streams = Array.isArray(resolved.streams) ? resolved.streams : [];
  if (!streams.length) return;

  const sources = mapResolvedStreamsToSources(resolved);
  const raw = streams[startIndex];
  const chosen = sources.find(s => s.url === (raw?.proxyUrl || raw?.url)) || sources[0];
  if (!chosen) return showToast('No supported video stream.');

  openPlayer({
    title: resolved.title || requestPayload.ref || 'Resolved Media',
    resolver: requestPayload,
    seasonNumber: requestPayload.season,
    episode: requestPayload.episode ? {number:requestPayload.episode} : null,
    subtitle: `${resolved.provider || requestPayload.provider}${requestPayload.episode ? ` • Ep ${requestPayload.episode}` : ''}`,
    streamUrl: chosen.url,
    sources,
    subtitleUrl: '',
    resumeAt: 0
  });
}

els.resolverProviderSelect.addEventListener('change', () => {
  selectResolverProvider(els.resolverProviderSelect.value);
});

els.resolverLoadServersBtn.addEventListener('click', async () => {
  const provider = els.resolverProviderSelect.value;
  const ref = els.resolverRefInput.value.trim();
  if (!ref) {
    els.resolverStatus.textContent = 'Enter a reference first to load servers.';
    return;
  }
  els.resolverLoadServersBtn.disabled = true;
  els.resolverStatus.textContent = `Loading servers for ${provider}...`;
  try {
    const res = await api('/api/resolvers/servers', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        provider,
        ref,
        season: els.resolverSeasonInput.value || undefined,
        episode: els.resolverEpisodeInput.value || undefined
      })
    });
    els.resolverServerSelect.innerHTML = '<option value="">Auto (Best Available)</option>';
    for (const srv of res.servers || []) {
      const opt = document.createElement('option');
      opt.value = srv.id;
      opt.textContent = srv.display_name || srv.id;
      els.resolverServerSelect.appendChild(opt);
    }
    els.resolverStatus.textContent = res.servers?.length
      ? `Loaded ${res.servers.length} server(s).`
      : 'Provider returned no specific server list.';
  } catch (err) {
    els.resolverStatus.textContent = err.message || 'Failed to load servers';
  } finally {
    els.resolverLoadServersBtn.disabled = false;
  }
});

els.resolverPrepareBtn.addEventListener('click', async () => {
  const provider = els.resolverProviderSelect.value;
  els.resolverPrepareBtn.disabled = true;
  els.resolverStatus.textContent = `Preparing ${provider} session...`;
  try {
    const res = await api('/api/resolvers/prepare', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ provider })
    });
    els.resolverStatus.textContent = res.ready ? `${provider} session is ready.` : `${provider} preparation completed.`;
  } catch (err) {
    els.resolverStatus.textContent = err.message || 'Session preparation failed';
  } finally {
    els.resolverPrepareBtn.disabled = false;
  }
});

els.resolverForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const payload = {
    provider: els.resolverProviderSelect.value,
    ref: els.resolverRefInput.value.trim(),
    season: els.resolverSeasonInput.value ? Number(els.resolverSeasonInput.value) : undefined,
    episode: els.resolverEpisodeInput.value ? Number(els.resolverEpisodeInput.value) : undefined,
    selected_server: els.resolverServerSelect.value || undefined,
    preferred_height: els.resolverHeightSelect.value ? Number(els.resolverHeightSelect.value) : undefined,
    purpose: els.resolverPurposeSelect.value || 'playback'
  };

  els.resolverSubmitBtn.disabled = true;
  els.resolverStatus.textContent = `Resolving via ${payload.provider}...`;
  try {
    const res = await api('/api/resolvers/resolve', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    els.resolverStatus.textContent = `Resolved ${(res.streams || []).length} stream(s) in ${res.durationMs ?? 0}ms.`;
    renderResolvedResult(res, payload);
  } catch (err) {
    els.resolverStatus.textContent = err.message || 'Resolve failed';
  } finally {
    els.resolverSubmitBtn.disabled = false;
  }
});

els.resolverSaveLibraryBtn.addEventListener('click', async () => {
  if (!state.lastResolved) return;
  const { resolved, requestPayload } = state.lastResolved;
  const streams = Array.isArray(resolved.streams) ? resolved.streams : [];
  const firstUrl = streams[0]?.proxyUrl || streams[0]?.url || '';
  const sources = streams.map((st, idx) => ({
    label: `${(st.quality || 'Auto').toUpperCase()} (${st.server || resolved.provider || idx + 1})`,
    url: st.proxyUrl || st.url
  }));

  await api('/api/catalog', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      title: resolved.title || `${requestPayload.provider}: ${requestPayload.ref}`,
      type: 'movie',
      category: 'Movie',
      genres: [resolved.provider || requestPayload.provider, 'Resolver'],
      description: `Connected via ${requestPayload.provider} resolver (${requestPayload.ref}).`,
      streamUrl: streams[0]?.url || '',
      sources: [],
      resolver: {
        provider: requestPayload.provider,
        ref: requestPayload.ref,
        season: requestPayload.season,
        episode: requestPayload.episode,
        selected_server: requestPayload.selected_server,
        autoRefresh: true
      }
    })
  });
  showToast('Saved to library with resolver binding');
  await loadCatalog();
});

async function renderApkToolbar() {
  const showToolbar = state.activeSource === 'moviebox' && !['Local', 'MyList', 'DailyPicks'].includes(state.activeTab);
  els.trendingSearchBar.classList.toggle('hidden', !showToolbar);
  els.apkFilterBar.classList.toggle('hidden', !showToolbar || Boolean(state.searchQuery));
  if (!showToolbar) return;

  if (!state.trendingSearches.length) {
    api('/api/apk/trending-search')
      .then((data) => {
        const keywords = data.everyoneSearch?.length
          ? data.everyoneSearch
          : (data.hot?.[0]?.items || []).map((i) => i.title);
        state.trendingSearches = keywords.slice(0, 10);
        els.trendingChips.innerHTML = '';
        for (const kw of state.trendingSearches) {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'chip-btn';
          btn.textContent = kw;
          btn.addEventListener('click', () => {
            els.searchInput.value = kw;
            state.searchQuery = kw;
            loadCatalog();
          });
          els.trendingChips.appendChild(btn);
        }
      })
      .catch(() => {});
  }

  const filterTabId = state.activeTab === 'Series' ? 5 : 2;
  if (!state.filterOptionsCache[filterTabId]) {
    try {
      const data = await api(`/api/apk/filters?tabId=${filterTabId}`);
      state.filterOptionsCache[filterTabId] = data.filters || {};
    } catch {
      state.filterOptionsCache[filterTabId] = {};
    }
  }
  const f = state.filterOptionsCache[filterTabId] || {};
  populateFilterSelect(els.filterGenreSelect, f.genre, 'All Genres', state.filters.genre);
  populateFilterSelect(els.filterCountrySelect, f.country, 'All Countries', state.filters.country);
  populateFilterSelect(els.filterYearSelect, f.year, 'All Years', state.filters.year);
  populateFilterSelect(els.filterClassifySelect, f.classify, 'All Audio', state.filters.classify);
  els.filterSortSelect.value = state.filters.sort || '';
  els.filterResetBtn.classList.toggle('hidden', !Object.values(state.filters).some(Boolean));
}

function populateFilterSelect(selectEl, options, defaultLabel, currentVal) {
  if (!selectEl) return;
  const list = Array.isArray(options) ? options : [];
  selectEl.innerHTML = `<option value="">${defaultLabel}</option>`;
  for (const opt of list) {
    if (!opt || opt.id === 'All') continue;
    const o = document.createElement('option');
    o.value = opt.id;
    o.textContent = opt.name || opt.id;
    if (o.value === currentVal) o.selected = true;
    selectEl.appendChild(o);
  }
}

for (const [key, el] of [
  ['genre', els.filterGenreSelect],
  ['country', els.filterCountrySelect],
  ['year', els.filterYearSelect],
  ['classify', els.filterClassifySelect],
  ['sort', els.filterSortSelect]
]) {
  el.addEventListener('change', () => {
    state.filters[key] = el.value;
    loadCatalog();
  });
}

els.filterResetBtn.addEventListener('click', () => {
  state.filters = { genre: '', country: '', year: '', classify: '', sort: '' };
  loadCatalog();
});

els.loadMoreBtn.addEventListener('click', async () => {
  state.currentPage += 1;
  els.loadMoreBtn.disabled = true;
  els.loadMoreBtn.textContent = 'Loading...';
  try {
    await loadCatalog(true);
  } finally {
    els.loadMoreBtn.disabled = false;
    els.loadMoreBtn.textContent = 'Load More';
  }
});

async function loadRankings() {
  els.rankingsGrid.innerHTML = '<div class="muted">Loading rankings...</div>';
  try {
    const qp = new URLSearchParams({ tabId: String(state.rankingTabId) });
    if (state.rankingCategoryType) qp.set('categoryType', state.rankingCategoryType);
    const data = await api(`/api/apk/rankings?${qp.toString()}`);
    els.rankingsTitle.textContent = data.title || 'Top Rankings';

    els.rankingCategoryTabs.innerHTML = '';
    for (const cat of data.categoryList || []) {
      const btn = document.createElement('button');
      btn.type = 'button';
      const active = (data.currentCategoryType || state.rankingCategoryType) === cat.type;
      btn.className = `chip-btn${active ? ' active' : ''}`;
      btn.textContent = cat.name;
      btn.addEventListener('click', () => {
        state.rankingCategoryType = cat.type;
        loadRankings();
      });
      els.rankingCategoryTabs.appendChild(btn);
    }

    els.rankingsGrid.innerHTML = '';
    (data.items || []).forEach((item, idx) => {
      const card = document.createElement('article');
      card.className = 'media-card';
      card.innerHTML = `
        <div class="poster-wrap">
          <span class="rank-badge">#${idx + 1}</span>
          <img src="${item.poster}" alt="${escapeHtml(item.title)}" loading="lazy" />
          <div class="card-hover-play"><div class="play-circle">&#9654;</div></div>
        </div>
        <div class="card-body">
          <h3 class="card-title">${escapeHtml(item.title)}</h3>
          <div class="card-sub">
            <span>${item.year} &bull; ${item.type === 'series' ? 'Series' : 'Movie'}</span>
            <span class="rating-pill">&#9733; ${escapeHtml(item.rating)}</span>
          </div>
        </div>
      `;
      card.querySelector('img').addEventListener('error', (e) => {
        e.target.src = apiUrl(`/assets/posters/${encodeURIComponent(item.id)}.svg`);
      });
      card.addEventListener('click', () => openDetails(item));
      els.rankingsGrid.appendChild(card);
    });
  } catch (err) {
    els.rankingsGrid.innerHTML = `<div class="muted">${escapeHtml(err.message)}</div>`;
  }
}

els.rankingTabSelect.addEventListener('change', () => {
  state.rankingTabId = Number(els.rankingTabSelect.value) || 2;
  state.rankingCategoryType = '';
  loadRankings();
});

function renderMe() {
  els.meWatchlistCount.textContent = String(state.watchlist.length);
  els.meHistoryCount.textContent = String(state.history.length);
  els.meDownloadsCount.textContent = String(state.downloads.length);
  els.meResolversCount.textContent = String(state.resolvers.length || 12);
  const presetValues = new Set(['', '2160', '1440', '1080', '720', '480', '360', '240']);
  const isCustom = Boolean(state.preferredHeight) && !presetValues.has(String(state.preferredHeight));
  els.meQualitySelect.value = isCustom ? 'custom' : (state.preferredHeight || '');
  els.meCustomQualityRow.classList.toggle('hidden', !isCustom && els.meQualitySelect.value !== 'custom');
  if (state.preferredHeight) {
    els.meCustomQualityInput.value = state.preferredHeight;
  }
}

els.meQualitySelect.addEventListener('change', () => {
  const val = els.meQualitySelect.value;
  if (val === 'custom') {
    els.meCustomQualityRow.classList.remove('hidden');
    els.meCustomQualityInput.focus();
    return;
  }
  els.meCustomQualityRow.classList.add('hidden');
  state.preferredHeight = val;
  localStorage.setItem('nm_preferred_height', state.preferredHeight);
  showToast(state.preferredHeight ? `Default quality set to ${state.preferredHeight}p` : 'Default quality set to Auto');
});

els.meCustomQualityBtn.addEventListener('click', () => {
  const height = Math.round(Number(els.meCustomQualityInput.value));
  if (!Number.isFinite(height) || height < 144 || height > 4320) {
    showToast('Enter custom quality between 144 and 4320');
    return;
  }
  state.preferredHeight = String(height);
  localStorage.setItem('nm_preferred_height', state.preferredHeight);
  renderMe();
  showToast(`Custom default quality saved: ${height}p`);
});

els.meClearHistoryBtn.addEventListener('click', async () => {
  for (const h of state.history.slice()) {
    await api(`/api/history/${encodeURIComponent(h.itemId)}`, { method: 'DELETE' }).catch(() => {});
  }
  state.history = [];
  renderMe();
  showToast('Watch history cleared');
});

els.detailTrailerBtn.addEventListener('click', () => {
  const item = state.selectedItem;
  if (!item?.trailerUrl) return;
  openPlayer({
    title: `${item.title} — Trailer`,
    subtitle: 'Official Trailer Preview',
    streamUrl: item.trailerUrl,
    sources: [{ label: 'Trailer MP4', url: item.trailerUrl }],
    subtitleUrl: '',
    resumeAt: 0
  });
});

els.subtitleSelect.addEventListener('change', () => {
  const url = els.subtitleSelect.value;
  if (!state.playingContext) return;
  state.playingContext.subtitleUrl = url;
  state.subtitlesEnabled = Boolean(url);
  attachSubtitleTrack(url);
});

els.pipBtn.addEventListener('click', async () => {
  try {
    if (document.pictureInPictureElement) {
      await document.exitPictureInPicture();
    } else if (els.videoPlayer.requestPictureInPicture) {
      await els.videoPlayer.requestPictureInPicture();
    } else {
      showToast('Picture-in-Picture is not supported in this browser');
    }
  } catch (err) {
    showToast(err.message || 'PiP failed');
  }
});

renderTabs();
loadCatalog().catch((err) => {
  showToast(err.message);
});
