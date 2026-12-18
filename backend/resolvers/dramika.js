/* Dramika resolver. Public page contract observed 2026-09-11.
 * Movie or exact directory episode -> KissKH player -> MixDrop / Streamtape / Vidmoly.
 * Uses only the existing request bridge. Downloaded scripts are parsed, never executed.
 * Signed media URLs are resolved afresh and must pass a media-prefix/playlist probe.
 */
(() => {
  'use strict';
  const provider = 'dramika';
  const version = '1.0.1';
  const origin = 'https://dramika.com';
  const pageContextKey = `dramika:page-context:${version}`;
  const pageContextLifetimeMilliseconds = 30000;
  const serverNames = { mixdrop: 'MixDrop', streamtape: 'Streamtape', vidmoly: 'Vidmoly' };
  const userAgent = typeof navigator !== 'undefined' ? navigator.userAgent :
    'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';

  function decodeEntities(value) {
    return String(value).replace(/&(#x[0-9a-f]+|#\d+|amp|quot|apos|lt|gt);/gi, (entity, name) => {
      if (name[0] !== '#') return ({ amp: '&', quot: '"', apos: "'", lt: '<', gt: '>' })[name.toLowerCase()];
      const codePoint = name[1].toLowerCase() === 'x' ? parseInt(name.slice(2), 16) : Number(name.slice(1));
      return codePoint > 0 && codePoint <= 0x10ffff ? String.fromCodePoint(codePoint) : entity;
    });
  }

  function attributes(tag) {
    const values = {};
    for (const match of tag.matchAll(/([\w-]+)\s*=\s*(["'])([\s\S]*?)\2/g)) {
      values[match[1].toLowerCase()] = decodeEntities(match[3]);
    }
    return values;
  }

  function secureAddress(value, base = origin) {
    let address;
    try { address = new URL(value, base); } catch (_) { throw new Error('Dramika returned an invalid URL'); }
    if (address.protocol !== 'https:' || address.username || address.password || address.port) {
      throw new Error('Dramika requires an HTTPS URL without credentials or a custom port');
    }
    return address;
  }

  function inputReference(input) {
    const address = secureAddress(String(input.detailPath || input.ref || '').trim());
    const isMovie = /^\/movie\/[^/]+\/$/.test(address.pathname);
    const isSeries = /^\/(?:drama|tvshow)\/[^/]+\/$/.test(address.pathname);
    const episodeMatch = address.pathname.match(/^\/[^/]+-episode-(\d+)\/$/);
    if (address.origin !== origin || address.search || address.hash || (!isMovie && !isSeries && !episodeMatch)) {
      throw new Error('Use a Dramika movie, drama, tvshow or direct episode URL');
    }
    if (input.season != null && input.season !== '' && ![0, 1].includes(Number(input.season))) {
      throw new Error('Dramika seasons have separate series URLs; use Season 1');
    }
    const episode = input.episode == null || input.episode === ''
      ? (episodeMatch ? Number(episodeMatch[1]) : 1) : Number(input.episode);
    if (!Number.isSafeInteger(episode) || episode < 1) throw new Error('Episode must be a positive integer');
    if ((episodeMatch && Number(episodeMatch[1]) !== episode) || (isMovie && episode !== 1)) {
      throw new Error('Episode does not match the Dramika URL');
    }
    return { url: address.href, isSeries, isMovie, episode };
  }

  async function request(capabilities, url, referer, stage, deadline, options = {}) {
    if (typeof capabilities.request !== 'function') throw new Error('Dramika request capability is unavailable');
    const { redirectServer, mediaType, excludedHosts, ...requestOptions } = options;
    const requestDeadline = Math.min(deadline, Date.now() + 15000);
    const initialAddress = secureAddress(url);
    const visited = new Set([initialAddress.href]);
    let address = initialAddress;
    for (let redirectCount = 0; redirectCount <= 5; redirectCount++) {
      const remaining = requestDeadline - Date.now();
      if (remaining <= 0) throw new Error(`Dramika ${stage}: resolution timed out`);
      if (excludedHosts?.has(address.hostname)) throw new Error('Dramika redirected media host is excluded');
      const response = await capabilities.request({
        method: 'GET', url: address.href, response_type: 'text', ...requestOptions,
        headers: { Referer: referer, 'User-Agent': userAgent, ...requestOptions.headers },
        timeout_milliseconds: remaining,
      });
      if ([301, 302, 303, 307, 308].includes(Number(response?.status))) {
        const location = response.location || Object.entries(response.headers || {})
          .find(([name]) => name.toLowerCase() === 'location')?.[1];
        if (!location || redirectCount === 5) throw new Error(`Dramika ${stage}: redirect limit or missing address`);
        const target = secureAddress(location, address.href);
        if (target.hash || visited.has(target.href)) throw new Error('Dramika redirect cycle or invalid address');
        if (!mediaType && redirectServer) {
          serverAddress(redirectServer, target.href);
        } else if (mediaType && redirectServer === 'streamtape') {
          if (!(target.hostname === 'streamtape.com' && target.pathname === '/get_video') &&
              !target.hostname.endsWith('.tapecontent.net')) throw new Error('Unsupported Dramika media redirect');
        } else if (mediaType && redirectServer === 'mixdrop') {
          if (!/(?:^|\.)mxcontent\.net$/.test(target.hostname)) throw new Error('Unsupported Dramika media redirect');
        } else if (target.origin !== initialAddress.origin) {
          throw new Error('Unsupported Dramika cross-origin redirect');
        }
        visited.add(target.href);
        address = target;
        continue;
      }
      if (!response || response.status < 200 || response.status >= 300 || !response.status) {
        throw new Error(`Dramika ${stage}: HTTP ${response?.status || 0}`);
      }
      const body = String(response.body || '');
      if (mediaType !== 'hls' && body.length > 2 * 1024 * 1024) throw new Error(`Dramika ${stage}: response is too large`);
      if (requestOptions.response_type !== 'base64' && /<title>\s*Just a moment|Checking your browser|cf-chl-widget/i.test(body)) {
        throw new Error(`Website verification required at Dramika ${stage}`);
      }
      return { body, url: secureAddress(response.url || address.href).href };
    }
    throw new Error(`Dramika ${stage}: redirect limit exceeded`);
  }

  function serverAddress(server, value) {
    const address = secureAddress(value);
    const valid = server === 'mixdrop'
      ? /^(?:www\.)?(?:mixdrop\.(?:top|co|ag|to|is|ps|ms)|mxdrop\.top)$/.test(address.hostname) && /^\/e\/[a-z0-9]+\/?$/i.test(address.pathname)
      : server === 'streamtape'
        ? /^(?:www\.)?streamtape\.com$/.test(address.hostname) && /^\/e\/[a-z0-9]+\/?$/i.test(address.pathname)
        : server === 'vidmoly' && /^(?:www\.)?vidmoly\.(?:biz|net|to|me)$/.test(address.hostname) && /^\/embed-[a-z0-9]+\.html$/i.test(address.pathname);
    if (!valid) throw new Error('Unsupported Dramika player URL');
    return address.href;
  }

  async function pageContext(input, capabilities, deadline) {
    const reference = inputReference(input);
    let playUrl = reference.url;
    let page = await request(capabilities, playUrl, `${origin}/`, 'title page', deadline);
    if (reference.isSeries) {
      playUrl = '';
      for (const match of page.body.matchAll(/<a\b[^>]*>/gi)) {
        const address = attributes(match[0]).href;
        if (!address) continue;
        let candidate;
        try { candidate = inputReference({ ref: address, episode: reference.episode }); } catch (_) { continue; }
        if (!candidate.isMovie && !candidate.isSeries) { playUrl = candidate.url; break; }
      }
      if (!playUrl) throw new Error(`Episode ${reference.episode} was not found on this Dramika series page`);
      page = await request(capabilities, playUrl, reference.url, 'episode page', deadline);
    }
    const title = decodeEntities((page.body.match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i)?.[1] || '')
      .replace(/<[^>]+>/g, '').trim()).slice(0, 300);
    const frame = Array.from(page.body.matchAll(/<iframe\b[^>]*>/gi), match => attributes(match[0]))
      .find(value => value.id === 'b');
    if (!frame) throw new Error('Dramika page has no playable iframe');
    const playerUrl = secureAddress(frame['data-src'] || frame['data-litespeed-src'] || frame.src, playUrl);
    if (playerUrl.hostname !== 'kisskh.space') throw new Error('Unsupported Dramika intermediate player');
    const player = await request(capabilities, playerUrl.href, playUrl, 'server list', deadline);
    const servers = [];
    for (const match of player.body.matchAll(/<[^>]+\bdata-video\s*=[^>]+>/gi)) {
      const values = attributes(match[0]);
      const server = values['data-server'];
      if (!Object.hasOwn(serverNames, server) || servers.some(candidate => candidate.server === server)) continue;
      try { servers.push({ server, url: serverAddress(server, values['data-video']) }); } catch (_) { /* Unsupported embeds are omitted. */ }
    }
    if (!servers.length) throw new Error('Dramika returned no supported servers');
    return { reference, playUrl, playerUrl: playerUrl.href, title, servers, storedAtMilliseconds: Date.now() };
  }

  function savePageContext(context, capabilities, previousServer) {
    try {
      const serialized = JSON.stringify({ ...context, userAgent, previousServer });
      if (serialized.length <= 16000 && typeof capabilities.writePersistentValue === 'function') {
        capabilities.writePersistentValue(pageContextKey, serialized);
      }
    } catch (_) { /* Optional public-page cache. */ }
  }

  function takePageContext(input, capabilities) {
    try {
      const serialized = capabilities.readPersistentValue?.(pageContextKey);
      capabilities.writePersistentValue?.(pageContextKey, '');
      if (input.purpose === 'download' || typeof serialized !== 'string' || serialized.length > 16000) return null;
      const saved = JSON.parse(serialized);
      const reference = inputReference(input);
      const selected = String(input.selected_server || '').trim().toLowerCase();
      const age = Date.now() - saved.storedAtMilliseconds;
      if (saved.userAgent !== userAgent || !Number.isFinite(saved.storedAtMilliseconds) || age < 0 ||
          age >= pageContextLifetimeMilliseconds || saved.reference?.url !== reference.url ||
          saved.reference?.episode !== reference.episode || typeof saved.title !== 'string' || saved.title.length > 300 ||
          (saved.previousServer !== undefined && (!Object.hasOwn(serverNames, saved.previousServer) || !selected || selected === saved.previousServer)) ||
          !Array.isArray(saved.servers) || !saved.servers.length || saved.servers.length > 3) return null;
      const playReference = inputReference({ ref: saved.playUrl, episode: reference.episode });
      if (playReference.isSeries || playReference.isMovie !== reference.isMovie ||
          (!reference.isSeries && playReference.url !== reference.url) ||
          secureAddress(saved.playerUrl).hostname !== 'kisskh.space') return null;
      for (const player of saved.servers) serverAddress(player.server, player.url);
      return { ...saved, reference };
    } catch (_) { return null; }
  }

  // Read JavaScript string literals only. Never evaluate a player expression or remote code.
  function stringLiteral(value) {
    return value.replace(/\\(u[0-9a-f]{4}|x[0-9a-f]{2}|[\\'"/nrt])/gi, (_, escaped) => {
      if (escaped[0] === 'u' || escaped[0] === 'x') return String.fromCharCode(parseInt(escaped.slice(1), 16));
      return ({ n: '\n', r: '\r', t: '\t' })[escaped] || escaped;
    });
  }

  function unpackPlayer(html) {
    // The observed Dean Edwards wrapper contains a string, radix, count and string dictionary.
    const packed = html.match(/}\s*\(\s*'((?:\\.|[^'\\])*)'\s*,\s*(\d+)\s*,\s*(\d+)\s*,\s*'((?:\\.|[^'\\])*)'\.split\('\|'\)/);
    if (!packed) return html;
    const radix = Number(packed[2]);
    const count = Number(packed[3]);
    if (radix < 2 || radix > 36 || count < 1 || count > 4096) throw new Error('Unsupported MixDrop packed player');
    const dictionary = stringLiteral(packed[4]).split('|');
    if (dictionary.length !== count) throw new Error('Invalid MixDrop packed dictionary');
    return stringLiteral(packed[1]).replace(/\b\w+\b/g, word => {
      const index = parseInt(word, radix);
      return Number.isInteger(index) && index.toString(radix) === word && index < count && dictionary[index]
        ? dictionary[index] : word;
    });
  }

  function mixdropSource(html, playerUrl) {
    const decoded = unpackPlayer(html);
    const match = decoded.match(/\bMDCore\.wurl\s*=\s*(["'])((?:\\.|(?!\1)[^\\])*)\1/);
    if (!match) throw new Error('MixDrop player contains no supported media URL');
    const address = secureAddress(stringLiteral(match[2]), playerUrl);
    if (!/(?:^|\.)mxcontent\.net$/.test(address.hostname) || !/\.mp4$/i.test(address.pathname)) {
      throw new Error('MixDrop returned an unsupported media URL');
    }
    return { url: address.href, type: 'mp4' };
  }

  function streamtapeSource(html, playerUrl) {
    const selected = html.match(/\$\(['"]#(botlink|robotlink|ideoolink)['"]\)\.text\(\)\s*\+\s*['"]&stream=1['"]/);
    if (!selected) throw new Error('Streamtape player media selector is unavailable');
    const identifier = selected[1];
    const assignment = new RegExp(`document\\.getElementById\\(['"]${identifier}['"]\\)\\.innerHTML\\s*=\\s*([^;]+);`, 'g');
    const expression = Array.from(html.matchAll(assignment)).at(-1)?.[1];
    if (!expression) throw new Error('Streamtape player media expression is unavailable');
    const term = /\s*\(?\s*(['"])((?:\\.|(?!\1)[^\\])*)\1\s*\)?((?:\s*\.substring\(\d+\))*)\s*(\+|$)/gy;
    let position = 0;
    let value = '';
    while (position < expression.length) {
      term.lastIndex = position;
      const match = term.exec(expression);
      if (!match || term.lastIndex <= position) throw new Error('Unsupported Streamtape media expression');
      let part = stringLiteral(match[2]);
      for (const offset of match[3].matchAll(/substring\((\d+)\)/g)) part = part.substring(Number(offset[1]));
      value += part;
      position = term.lastIndex;
    }
    const address = secureAddress(value, playerUrl);
    if (address.hostname !== 'streamtape.com' || address.pathname !== '/get_video' || !address.searchParams.get('id')) {
      throw new Error('Streamtape returned an unsupported media URL');
    }
    address.searchParams.set('stream', '1');
    return { url: address.href, type: 'mp4' };
  }

  function vidmolySource(html, playerUrl) {
    const match = html.match(/\bsources\s*:\s*\[\s*\{\s*(?:['"]file['"]|file)\s*:\s*(["'])((?:\\.|(?!\1)[^\\])*)\1/);
    if (!match) throw new Error('Vidmoly player contains no supported media URL');
    const address = secureAddress(stringLiteral(match[2]), playerUrl);
    if (!/\.m3u8$/i.test(address.pathname)) throw new Error('Vidmoly returned an unsupported playlist URL');
    return { url: address.href, type: 'hls' };
  }

  globalThis.resolverPlugin = {
    id: provider, version, minimumBridgeApiVersion: 1,
    async listServers(input, capabilities) {
      try { capabilities.writePersistentValue?.(pageContextKey, ''); } catch (_) { /* Optional storage. */ }
      const context = await pageContext(input, capabilities, Date.now() + 45000);
      if (input.purpose !== 'download') savePageContext(context, capabilities);
      return { provider, servers: context.servers.map(player => ({ id: player.server, display_name: serverNames[player.server] })) };
    },
    async resolve(input, capabilities) {
      const startedAt = Date.now();
      const deadline = startedAt + 60000;
      inputReference(input);
      let context = takePageContext(input, capabilities);
      const selected = String(input.selected_server || '').trim().toLowerCase();
      const excludedServers = new Set(Array.isArray(input.excluded_servers) ? input.excluded_servers : []);
      const excludedHosts = new Set(Array.isArray(input.excluded_media_hosts) ? input.excluded_media_hosts : []);
      if (!context || (selected && !context.servers.some(player => player.server === selected))) {
        context = await pageContext(input, capabilities, deadline);
      }
      const players = context.servers.filter(player => (!selected || player.server === selected) && !excludedServers.has(player.server));
      if (!players.length) throw new Error('Dramika selected server is unavailable or all servers are excluded');
      if (selected && input.purpose !== 'download') savePageContext(context, capabilities, selected);
      const streams = [];
      const failures = [];
      const result = () => ({
        provider, plugin: { id: provider, version }, title: context.title, mode: 'dramika_page',
        durationMs: Math.max(0, Date.now() - startedAt), streams: streams.slice(),
        raw: { play_url: context.playUrl, failures: failures.slice() },
      });
      await Promise.all(players.map(async player => {
        try {
          const page = await request(capabilities, player.url, context.playerUrl, `${serverNames[player.server]} player`, deadline, { redirectServer: player.server });
          const source = player.server === 'mixdrop' ? mixdropSource(page.body, page.url)
            : player.server === 'streamtape' ? streamtapeSource(page.body, page.url) : vidmolySource(page.body, page.url);
          if (excludedHosts.has(new URL(source.url).hostname)) throw new Error('Dramika media host is excluded');
          const probe = await request(capabilities, source.url, page.url, `${serverNames[player.server]} media probe`, deadline,
            { redirectServer: player.server, mediaType: source.type, excludedHosts,
              ...(source.type === 'mp4' ? { response_type: 'base64', headers: { Range: 'bytes=0-31' } } : {}) });
          if (source.type === 'mp4') {
            let prefix = '';
            try { prefix = atob(probe.body); } catch (_) { /* Invalid media is rejected below. */ }
            if (prefix.length < 12 || prefix.slice(4, 8) !== 'ftyp') throw new Error('Dramika source did not return valid MP4 bytes');
          } else if (!/^\s*#EXTM3U/.test(probe.body) || !/#EXT(?:INF:|-X-STREAM-INF:)/.test(probe.body)) {
            throw new Error('Dramika source did not return a valid HLS playlist');
          }
          const address = secureAddress(probe.url);
          if (excludedHosts.has(address.hostname)) throw new Error('Dramika redirected media host is excluded');
          streams.push({
            id: `dramika-${player.server}`, url: address.href, type: source.type, quality: 'auto',
            server: player.server, media_host: address.hostname, downloadable: true,
            headers: { Referer: page.url, 'User-Agent': userAgent },
            ...(context.reference.isMovie ? {} : { season: 1, episode: context.reference.episode }),
          });
          if (input.purpose !== 'download' && typeof capabilities.emitResult === 'function') capabilities.emitResult(result());
        } catch (error) {
          const message = error?.message || 'Unknown player failure';
          if (/HTTP (?:404|410)\b/.test(message)) {
            try { capabilities.writePersistentValue?.(pageContextKey, ''); } catch (_) { /* Refresh removed content next time. */ }
          }
          failures.push({ server: player.server, message });
          if (typeof capabilities.log === 'function') capabilities.log(`Dramika ${serverNames[player.server]}: ${message}`);
        }
      }));
      if (!streams.length) throw new Error(failures.map(failure => `${serverNames[failure.server]}: ${failure.message}`).join('; '));
      return result();
    },
  };
})();
