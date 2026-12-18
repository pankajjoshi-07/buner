/* NetMirror mobile protocol observed in APK 3.1 and nf-custom.js, 2026-09-20.
 * ref: [nf|pv|hs|nr/]<catalogue ID>; [platform/]video/<ID> selects a video directly.
 * Signed URLs are resolved afresh. Keep the master to preserve separate audio.
 */
(() => {
  'use strict';
  const provider = 'netmirror';
  const version = '1.10.2';
  // APK 3.1, Hermes App function #5439: preserve all 24 candidates and their order.
  const configurationUrls = [
    'https://mobiledetects.com/check.php',
    'https://mobiledetect.app/check.php',
    'https://mobidetect.art/check.php',
    'https://mobidetect.cc/check.php',
    'https://mobidetect.click/check.php',
    'https://mobidetect.ink/check.php',
    'https://mobidetect.live/check.php',
    'https://mobidetect.pro/check.php',
    'https://mobidetect.shop/check.php',
    'https://mobidetect.site/check.php',
    'https://mobidetect.space/check.php',
    'https://mobidetect.store/check.php',
    'https://mobidetect.vip/check.php',
    'https://mobidetect.wiki/check.php',
    'https://mobidetect.xyz/check.php',
    'https://mobidetects.art/check.php',
    'https://mobidetects.cc/check.php',
    'https://mobidetects.info/check.php',
    'https://mobidetects.ink/check.php',
    'https://mobidetects.live/check.php',
    'https://mobidetects.pro/check.php',
    'https://mobidetects.store/check.php',
    'https://mobidetects.top/check.php',
    'https://mobidetects.xyz/check.php',
  ];
  const userAgent = 'Mozilla/5.0 (Linux; Android 15; SM-S9060 Build/AP3A.240905.015.A2; wv) ' +
    'AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/131.0.6778.260 Mobile Safari/537.36 /OS.Gatu v3.1';

  function address(value, base) {
    let parsed;
    try { parsed = new URL(value, base); } catch (_) { throw new Error('NetMirror returned an invalid URL'); }
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.port) {
      throw new Error('NetMirror requires HTTPS without credentials or a custom port');
    }
    return parsed;
  }

  function attributes(tag) {
    const result = {};
    for (const match of tag.matchAll(/([\w-]+)\s*=\s*(["'])([\s\S]*?)\2/g)) {
      result[match[1].toLowerCase()] = match[3].replace(/&amp;/g, '&').replace(/&quot;/g, '"');
    }
    return result;
  }

  function positiveNumber(value, name) {
    const number = value == null || value === '' || Number(value) === 0 ? 1 : Number(value);
    if (!Number.isSafeInteger(number) || number < 1) throw new Error(`NetMirror ${name} must be a positive integer`);
    return number;
  }

  function validIdentifier(value, platform, season = false) {
    if (typeof value !== 'string' && !(typeof value === 'number' && Number.isSafeInteger(value))) return false;
    const pattern = platform === 'pv' ? /^[A-Za-z0-9]{1,64}$/
      : platform === 'nr' && !season ? /^tt[0-9]{1,16}$/ : /^[1-9][0-9]{0,11}$/;
    return pattern.test(String(value));
  }

  function reference(input) {
    const value = String(input.detailPath || input.ref || '').trim();
    const match = value.match(/^(?:(nf|pv|hs|dp|nr)\/)?(video\/)?([A-Za-z0-9]+)$/);
    if (!match) throw new Error('NetMirror ref must be a catalogue ID or video/<movie-or-episode-ID>');
    const platform = match[1] === 'dp' ? 'hs' : match[1] || 'nf';
    if (!validIdentifier(match[3], platform)) throw new Error('NetMirror ref has an invalid platform identifier');
    const season = positiveNumber(input.season, 'season');
    const episode = positiveNumber(input.episode, 'episode');
    if (match[2] && (Number(input.season) > 0 || Number(input.episode) > 0)) {
      throw new Error('NetMirror video/<ID> already selects an episode; leave season and episode empty');
    }
    return { identifier: match[3], direct: Boolean(match[2]), season, episode, platform,
      prefix: platform === 'nf' ? '/mobile/' : `/mobile/${platform}/` };
  }

  class ResolverRequestError extends Error {}
  class ResolverSessionError extends ResolverRequestError {}
  class ResolverEntryError extends ResolverRequestError {}
  class ResolverVerificationError extends Error {}

  function browserSessionAvailable(capabilities) {
    const supported = capabilities.browserSession;
    return capabilities.bridgeApiVersion >= 12 && supported?.version >= 1 && supported.media === true &&
      ['open', 'evaluate', 'click', 'show', 'finish', 'close'].every(action => supported.supported_actions?.includes(action)) &&
      typeof capabilities.prepareBrowserSession === 'function' && typeof capabilities.browserRequest === 'function';
  }

  function isBrowserChallenge(response) {
    const mitigation = Object.entries(response.headers || {}).find(([name]) => name.toLowerCase() === 'cf-mitigated')?.[1];
    return mitigation === 'challenge' || /<title>\s*Just a moment|Checking your browser|cf-chl-widget/i.test(String(response.body || ''));
  }

  async function withSessionCoordination(capabilities, coordination, operation) {
    if (coordination.active) return operation();
    return capabilities.withSessionLock(async () => {
      coordination.active = true;
      try { return await operation(); }
      finally { coordination.active = false; }
    });
  }

  function saveBrowserSession(capabilities, entry, reference) {
    capabilities.writePersistentValue?.('netmirror.browser_session', JSON.stringify({ origin: entry.origin, reference }));
  }

  function isTargetMediaResponse(response, target) {
    if (!response || !/^(?:(?:audio|video)\/[a-z0-9.+-]+|application\/(?:vnd\.apple\.mpegurl|x-mpegurl|octet-stream))$/i
        .test(String(response.mime_type || '').split(';')[0].trim())) return false;
    try { return address(response.url).href === target.href; } catch (_) { return false; }
  }

  // Site recognition and target geometry live in the updatable script, never in the Android bridge.
  const browserObservationJavascript = `(() => {
    const body = document.body;
    const values = body && { time: body.getAttribute('data-time'), hash: body.getAttribute('data-addhash') };
    const challenge = /Just a moment|Checking your browser/i.test(document.title) ||
      Boolean(document.querySelector('script[src*="/cdn-cgi/challenge-platform/"]'));
    const prefix = String(body?.textContent || '').trim().slice(0, 64);
    const documentLoaded = ['interactive', 'complete'].includes(document.readyState);
    const representationReady = documentLoaded &&
      ((/json/i.test(document.contentType || '') && /^[\\[{]/.test(prefix)) ||
        /^#EXTM3U/.test(prefix) || (/^text\\/plain/i.test(document.contentType || '') && prefix && !/^</.test(prefix)));
    const ready = !challenge && Boolean(representationReady || (values && (/^[0-9]{9,13}$/.test(values.time || '') ||
      (values.hash && document.querySelector('.open-support')))));
    const documentUrl = globalThis.location?.href || '';
    const sourceMatchesDocument = Boolean(documentUrl) &&
      Array.from(document.querySelectorAll('video, audio, video source, audio source'))
        .some(element => element.currentSrc === documentUrl || element.src === documentUrl);
    // WebView can render an HLS response as an empty native media document, without a download event.
    // readyState 0 is valid here: actual playback is confirmed by the native media request after recovery.
    const mediaDocument = !challenge && documentLoaded && sourceMatchesDocument
      ? { url: documentUrl, mime_type: document.contentType, source_matches_document: true } : null;
    const roots = [document];
    const viewport = globalThis.visualViewport;
    const viewportLeft = viewport?.offsetLeft || 0;
    const viewportTop = viewport?.offsetTop || 0;
    const viewportWidth = viewport?.width || innerWidth;
    const viewportHeight = viewport?.height || innerHeight;
    let target = null;
    const visible = element => {
      const bounds = element.getBoundingClientRect();
      const style = getComputedStyle(element);
      return bounds.width > 0 && bounds.height > 0 && bounds.left >= viewportLeft && bounds.top >= viewportTop &&
        bounds.right <= viewportLeft + viewportWidth && bounds.bottom <= viewportTop + viewportHeight && style.visibility !== 'hidden' &&
        style.display !== 'none' && Number(style.opacity) !== 0 ? bounds : null;
    };
    for (let index = 0; index < roots.length && index < 32 && !target; index += 1) {
      for (const element of roots[index].querySelectorAll('*')) {
        if (element.shadowRoot) roots.push(element.shadowRoot);
        const bounds = visible(element);
        if (!challenge || !bounds) continue;
        const label = element.closest('label')?.textContent || element.parentElement?.textContent || '';
        if (element.matches('input[type="checkbox"], [role="checkbox"]') &&
            /verify.*human|human.*verify/i.test(label) && !element.disabled) {
          target = { x: (bounds.left + bounds.width / 2 - viewportLeft) / viewportWidth,
            y: (bounds.top + bounds.height / 2 - viewportTop) / viewportHeight };
          break;
        }
        // An accessible challenge frame supplies its current viewport bounds; its inner DOM stays isolated.
        if (element.tagName === 'IFRAME' && element.src.startsWith('https://challenges.cloudflare.com/') &&
            bounds.width >= 290 && bounds.width <= 330 && bounds.height >= 60 && bounds.height <= 90) {
          target = { x: (bounds.left + bounds.width * 0.1 - viewportLeft) / viewportWidth,
            y: (bounds.top + bounds.height * 0.5 - viewportTop) / viewportHeight };
          break;
        }
        // The managed challenge can enclose its frame in a closed shadow root. Its external
        // response field still identifies the adjacent widget host without reading field values.
        const responseField = element.nextElementSibling;
        if (element.tagName === 'DIV' && element.children.length === 0 &&
            element.closest('.main-content') && element.parentElement?.children.length === 2 &&
            responseField?.tagName === 'INPUT' && responseField.type === 'hidden' &&
            responseField.name === 'cf-turnstile-response' && /^cf-chl-widget-.+_response$/.test(responseField.id) &&
            bounds.width >= 290 && bounds.width <= 400 && bounds.height >= 60 && bounds.height <= 80) {
          target = { x: (bounds.left + bounds.height / 3 - viewportLeft) / viewportWidth,
            y: (bounds.top + bounds.height / 2 - viewportTop) / viewportHeight };
          break;
        }
      }
    }
    return { ready, challenge, target, media_document: mediaDocument };
  })()`;

  async function prepareBrowser(capabilities, entry, deadline, target = entry) {
    const timeout = Math.min(45000, deadline - Date.now() - 15000);
    if (timeout < 5000) throw new ResolverVerificationError('NetMirror browser verification has no remaining time');
    const startedAt = Date.now();
    let clickAttempts = 0;
    let previousClickAt = -Infinity;
    let visible = false;
    try {
      const result = await capabilities.prepareBrowserSession({
        url: target.href, allowed_origins: [entry.origin, `https://userver.${entry.hostname}`],
        cookie_names: ['cf_clearance'], user_agent_suffix: ' /OS.Gatu v3.1', timeout_milliseconds: timeout,
      }, async browser => {
        while (Date.now() - startedAt < timeout) {
          let observation;
          try { observation = await browser.observe(browserObservationJavascript); }
          catch (error) { if (error.code !== 'stale_document') throw error; }
          const state = observation?.value;
          const download = observation?.download_requested;
          const mediaResponseReady = isTargetMediaResponse(download, target) ||
            (!state?.challenge && state?.media_document?.source_matches_document === true &&
              isTargetMediaResponse(state.media_document, target));
          if (state?.ready || mediaResponseReady) {
            // Download metadata is a candidate only; the real transport still confirms the request.
            capabilities.log?.(mediaResponseReady ? 'NetMirror browser media response ready' : 'NetMirror browser page ready');
            return;
          }
          if (clickAttempts < 4 && Date.now() - previousClickAt >= 6000 && state?.challenge && state.target) {
            try {
              await browser.click({ ...state.target, document_generation: observation.document_generation,
                viewport_generation: observation.viewport_generation });
              clickAttempts += 1;
              previousClickAt = Date.now();
              capabilities.log?.('NetMirror browser native click dispatched');
            } catch (error) {
              if (!['stale_document', 'stale_viewport', 'target_not_found'].includes(error.code)) throw error;
            }
          }
          if (!visible && Date.now() - startedAt >= timeout - 10000) {
            await browser.show();
            visible = true;
            capabilities.log?.('NetMirror browser visible fallback');
          }
          await new Promise(resolve => setTimeout(resolve, Math.min(500, timeout - (Date.now() - startedAt))));
        }
        throw new Error('verification timed out');
      });
      if (typeof result?.browser_session !== 'string' || !result.browser_session) throw new Error('session is missing');
      return result.browser_session;
    } catch (error) {
      throw new ResolverVerificationError(`NetMirror browser verification failed: ${error.code || 'not_ready'}`);
    }
  }

  function parseJson(body, stage) {
    try { return JSON.parse(body); } catch (_) { throw new ResolverRequestError(`NetMirror ${stage}: invalid JSON`); }
  }

  function mobileEntry(value) {
    const entry = address(value);
    if (!/^net[0-9]+\.cc$/.test(entry.hostname) || entry.pathname !== '/mobile/home' ||
        entry.searchParams.get('app') !== '1' || entry.hash) throw new Error('NetMirror entry configuration is unsupported');
    return entry;
  }

  function readStoredEntry(capabilities, allowLegacy = true) {
    try {
      const saved = JSON.parse(capabilities.readPersistentValue?.('netmirror.entry') || 'null');
      if (saved) return mobileEntry(saved.url);
    } catch (_) { /* Ignore malformed entry records. */ }
    if (!allowLegacy) return null;
    try {
      // Migrate only the entry from older snapshots, never their page or selected video.
      const session = JSON.parse(capabilities.readPersistentValue?.('netmirror.session') || 'null');
      const entry = mobileEntry(session?.preparation?.entry);
      if (entry.origin === session.origin) return entry;
    } catch (_) { /* No usable legacy entry. */ }
    return null;
  }

  function saveEntry(capabilities, entry) {
    try {
      capabilities.writePersistentValue?.('netmirror.entry', JSON.stringify({ url: entry.href }));
    } catch (_) { /* Optional persistence must not block playback. */ }
  }

  function transport(capabilities, deadline, coordination) {
    let siteOrigin = '';
    let referer = '';
    let sessionRejected = false;
    let savedSessionValue = null;
    let browserSession = null;
    const browserAttempts = new Set();
    const hasBrowser = browserSessionAvailable(capabilities);
    const cookies = new Map();
    function cookieHeader() {
      return Array.from(cookies).filter(([, cookie]) => cookie.expires > Date.now())
        .map(([name, cookie]) => `${name}=${cookie.value}`).join('; ');
    }
    function saveSession() {
      const cookie = cookies.get('t_hash_t');
      try {
        const saved = cookie?.value && cookie.expires > Date.now()
          ? { origin: siteOrigin, ...cookie } : null;
        const value = JSON.stringify(saved);
        // A response for an old cookie must not overwrite a newer concurrent session.
        if (capabilities.compareAndSetPersistentValue('netmirror.session', savedSessionValue, value)) {
          savedSessionValue = value;
        }
      } catch (_) { /* Optional persistence must not block playback. */ }
    }
    function restoreBusinessSession() {
      cookies.delete('t_hash_t');
      try {
        savedSessionValue = capabilities.readPersistentValue?.('netmirror.session') ?? null;
        const saved = JSON.parse(savedSessionValue || 'null');
        if (saved?.origin === siteOrigin && typeof saved.value === 'string' &&
            /^[^\s;\r\n]{1,4096}$/.test(saved.value) && Number.isFinite(saved.expires) && saved.expires > Date.now()) {
          cookies.set('t_hash_t', { value: saved.value, expires: saved.expires });
          if (saved.page !== undefined || saved.preparation !== undefined) saveSession();
        }
      } catch (_) { /* An absent or expired session is established afresh. */ }
    }
    function readCookies(headers) {
      const value = Object.entries(headers || {}).find(([name]) => name.toLowerCase() === 'set-cookie')?.[1];
      if (typeof value !== 'string') return;
      for (const line of value.split(/,(?=\s*[^\s;,=]+=)/)) {
        const parts = line.trim().split(';').map(part => part.trim());
        const pair = parts.shift().match(/^(addhash|t_hash_t)=([^\s;\r\n]*)$/);
        if (!pair) continue;
        const domain = parts.find(part => /^domain=/i.test(part))?.slice(7).replace(/^\./, '').toLowerCase();
        const path = parts.find(part => /^path=/i.test(part))?.slice(5);
        if ((domain && domain !== new URL(siteOrigin).hostname) || (path && path !== '/')) continue;
        const maximumAge = parts.find(part => /^max-age=/i.test(part))?.slice(8);
        const expiresValue = parts.find(part => /^expires=/i.test(part))?.slice(8);
        const expires = !pair[2] ? 0 : maximumAge != null ? Date.now() + Number(maximumAge) * 1000
          : expiresValue ? Date.parse(expiresValue) : Date.now() + 600000;
        if (Number.isFinite(expires)) {
          cookies.set(pair[1], { value: pair[2], expires });
          // Honor explicit updates/deletions even if this HTTP response later fails.
          if (pair[1] === 't_hash_t') {
            sessionRejected = expires <= Date.now();
            saveSession();
          }
        }
      }
    }
    return {
      configure(entry) {
        cookies.clear();
        sessionRejected = false;
        siteOrigin = entry.origin;
        referer = entry.href;
        browserSession = null;
        if (hasBrowser) {
          try {
            const saved = JSON.parse(capabilities.readPersistentValue?.('netmirror.browser_session') || 'null');
            if (saved?.origin === siteOrigin && typeof saved.reference === 'string' && saved.reference) {
              browserSession = saved.reference;
            }
          } catch (_) { /* A browser reference is optional and never contains credentials. */ }
        }
        restoreBusinessSession();
      },
      hasSession() {
        return cookies.get('t_hash_t')?.expires > Date.now();
      },
      session() {
        const cookie = cookies.get('t_hash_t');
        return cookie?.expires > Date.now() ? { origin: siteOrigin, ...cookie } : null;
      },
      save: saveSession,
      savedSessionValue() { return savedSessionValue; },
      browserSession() { return browserSession; },
      clearSession() {
        sessionRejected = true;
        cookies.delete('t_hash_t');
        saveSession();
      },
      async request(url, stage, options = {}) {
        if (Date.now() >= deadline) throw new Error('NetMirror resolution timed out');
        const parsed = address(url);
        const cookie = options.session !== false && parsed.origin === siteOrigin ? cookieHeader() : '';
        if (typeof capabilities.log === 'function') capabilities.log(`NetMirror ${stage}`);
        const browserOrigin = parsed.origin === siteOrigin || parsed.origin === `https://userver.${new URL(siteOrigin || parsed.origin).hostname}`;
        const request = {
          method: options.body == null ? 'GET' : 'POST', url: parsed.href,
          response_type: 'text', contentType: 'application/x-www-form-urlencoded',
          body: options.body || '',
          headers: { 'User-Agent': userAgent, 'Accept-Encoding': 'identity', ...(referer ? { Referer: referer } : {}),
            ...(cookie ? { Cookie: cookie } : {}), ...(options.headers || {}) },
          timeout_milliseconds: Math.min(options.timeout || 12000, deadline - Date.now()),
        };
        const send = async () => {
          // Browser preparation and retries consume the same original resolution budget.
          request.timeout_milliseconds = Math.min(options.timeout || 12000, deadline - Date.now());
          if (request.timeout_milliseconds <= 0) throw new Error('NetMirror resolution timed out');
          try {
            return await (browserSession && browserOrigin
              ? capabilities.browserRequest({ ...request, browser_session: browserSession }) : capabilities.request(request));
          } catch (error) {
            if (browserSession && browserOrigin && error.code === 'session_unavailable') {
              browserSession = null;
              capabilities.writePersistentValue?.('netmirror.browser_session', 'null');
              return capabilities.request(request);
            }
            throw error;
          }
        };
        let response;
        // A transport failure says nothing about session validity. Replay only a content
        // GET, once, without visiting the homepage or replacing its existing identity.
        for (let attempt = 0; attempt < 2; attempt += 1) {
          try {
            response = await send();
            if (!response) throw new Error('No response');
            break;
          } catch (_) {
            if (attempt > 0 || !options.content || request.method !== 'GET' || Date.now() >= deadline) {
              throw new ResolverRequestError(`NetMirror ${stage}: network request failed or timed out`);
            }
            capabilities.log?.(`NetMirror ${stage}: retrying network request with existing session`);
          }
        }
        let browserRestored = false;
        if (isBrowserChallenge(response)) {
          const requestIdentity = `${request.method} ${parsed.href}`;
          if (siteOrigin && browserOrigin && hasBrowser && !browserAttempts.has(requestIdentity)) {
            browserAttempts.add(requestIdentity);
            capabilities.log?.('NetMirror browser challenge detected');
            // A changed business token does not discharge this request's browser challenge.
            response = await withSessionCoordination(capabilities, coordination, async () => {
              if ((capabilities.readPersistentValue?.('netmirror.session') ?? null) !== savedSessionValue) {
                restoreBusinessSession();
                const currentCookie = options.session !== false && parsed.origin === siteOrigin ? cookieHeader() : '';
                if (currentCookie) request.headers.Cookie = currentCookie;
                else delete request.headers.Cookie;
              }
              browserSession = await prepareBrowser(capabilities, mobileEntry(referer), deadline, parsed);
              // Persist the native identity, not a claim that HTTP access succeeded. A slow
              // confirmation must not discard cookies/identity needed by the next invocation.
              saveBrowserSession(capabilities, mobileEntry(referer), browserSession);
              for (let attempt = 0; attempt < 2; attempt += 1) {
                try { return await send(); }
                catch (_) {
                  // Only replay read-only requests. A response (including another challenge)
                  // is handled below, without reopening the browser or retrying this loop.
                  if (attempt > 0 || request.method !== 'GET' || Date.now() >= deadline) {
                    throw new ResolverVerificationError(`NetMirror ${stage}: network request failed after browser preparation`);
                  }
                  capabilities.log?.(`NetMirror ${stage}: retrying network request with prepared browser session`);
                }
              }
            });
            browserRestored = true;
            if (!response || isBrowserChallenge(response)) {
              throw new ResolverVerificationError('NetMirror browser verification did not restore HTTP access');
            }
          } else {
            if (browserAttempts.has(requestIdentity)) throw new ResolverVerificationError('NetMirror browser verification did not restore HTTP access');
            throw new ResolverRequestError(`NetMirror ${stage}: website verification required`);
          }
        }
        // The native bridge does not follow redirects. Never visit advertising redirect targets.
        if (response.url && address(response.url).origin !== parsed.origin) {
          throw new ResolverEntryError(`NetMirror ${stage}: unexpected cross-origin redirect`);
        }
        if (parsed.origin === siteOrigin && options.session !== false) readCookies(response.headers);
        const body = String(response.body || '');
        if (body.length > 2097152) throw new Error(`NetMirror ${stage}: response is too large`);
        if (options.content && isSupportGate(body, pageAttributes(body))) {
          this.clearSession();
        }
        if (options.content && sessionRejected) {
          throw new ResolverSessionError(`NetMirror ${stage}: session rejected`);
        }
        if (!(response.status >= 200 && response.status < 300) &&
            !(options.homepage && [401, 403].includes(response.status) && isSupportGate(body, pageAttributes(body))) &&
            !(options.allowRedirect && [301, 302, 303, 307, 308].includes(response.status))) {
          const message = `NetMirror ${stage}: HTTP ${response.status || 0}`;
          if (browserRestored) throw new ResolverVerificationError(message);
          if (options.homepage && [301, 302, 303, 307, 308, 404, 410].includes(response.status)) {
            throw new ResolverEntryError(message);
          }
          if ([401, 403].includes(response.status) || response.status >= 500) throw new ResolverRequestError(message);
          throw new Error(message);
        }
        if (browserRestored) {
          const values = pageAttributes(body);
          if (options.homepage && !isSupportGate(body, values) &&
              (!/^[0-9]{9,13}$/.test(values['data-time'] || '') || values['data-addhash'])) {
            throw new ResolverVerificationError('NetMirror browser verification returned an unrecognized homepage');
          }
          capabilities.log?.('NetMirror browser HTTP access confirmed');
        }
        return body;
      },
    };
  }

  async function entryAddress(network) {
    for (const url of configurationUrls) {
      try {
        const configuration = parseJson(await network.request(url, 'entry configuration', {
          timeout: 5000, session: false, headers: { 'Cache-Control': 'no-cache', Pragma: 'no-cache', Expires: '0' },
        }), 'entry configuration');
        return mobileEntry(atob(configuration.token_hash));
      } catch (_) { /* Try the next APK configuration endpoint, never a cached media URL. */ }
    }
    throw new Error('NetMirror entry configuration is unavailable or unsupported');
  }

  function pageAttributes(page) {
    return attributes(page.match(/<body\b[^>]*>/i)?.[0] || '');
  }

  function isSupportGate(page, values) {
    return Boolean(values['data-addhash'] && /open-support/.test(page));
  }

  async function loadHomepage(network, entry) {
    const hadSession = network.hasSession();
    const page = await network.request(entry.href, 'home', {
      homepage: true, headers: { 'Cache-Control': 'no-cache, no-store', Pragma: 'no-cache' },
    });
    const values = pageAttributes(page);
    if (!isSupportGate(page, values) &&
        (!/^[0-9]{9,13}$/.test(values['data-time'] || '') || values['data-addhash'])) {
      throw new ResolverEntryError('NetMirror homepage is unrecognized');
    }
    // If the server deleted a previously valid cookie, obtain the unauthenticated page once.
    if (hadSession && !network.hasSession() && !isSupportGate(page, values)) return loadHomepage(network, entry);
    return page;
  }

  async function openHomepage(capabilities, deadline, excludedHosts, lightweight, coordination) {
    let network = transport(capabilities, deadline, coordination);
    let entry = readStoredEntry(capabilities) || await entryAddress(network);
    if (excludedHosts.has(entry.hostname)) throw new Error('NetMirror media host is excluded');
    network.configure(entry);
    let page;
    let failure;
    // Only homepage availability/shape errors enter discovery recovery, never verification or media failures.
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        page = await loadHomepage(network, entry);
        break;
      } catch (error) {
        if (error instanceof ResolverVerificationError) throw error;
        failure = error;
        // A startup probe must not fan out across configuration hosts on a transient failure.
        if (lightweight) {
          if (!(error instanceof ResolverEntryError)) throw error;
          break;
        }
      }
    }
    if (page === undefined) {
      const replacement = await entryAddress(network);
      if (replacement.href === entry.href) throw failure;
      if (excludedHosts.has(replacement.hostname)) throw new Error('NetMirror media host is excluded');
      const replacementNetwork = transport(capabilities, deadline, coordination);
      replacementNetwork.configure(replacement);
      page = await loadHomepage(replacementNetwork, replacement);
      entry = replacement;
      network = replacementNetwork;
    }
    // Keep the old entry if discovery or the replacement homepage failed.
    saveEntry(capabilities, entry);
    return { network, entry, page };
  }

  async function sessionPage(network, entry, page) {
    let values = pageAttributes(page);
    if (isSupportGate(page, values)) {
      network.clearSession();
      // Same first-party request made by the mobile site's support button, then its status poll.
      // Advertising destinations in the redirect Location are deliberately not requested.
      const verificationSubdomain = page.match(/var\s+Vsite2\s*=\s*['"](userver)['"]/)?.[1];
      const verificationParameter = page.match(/var\s+Qury\s*=\s*['"]([a-zA-Z0-9_]{1,32})['"]/)?.[1];
      if (!verificationSubdomain || !verificationParameter) throw new Error('NetMirror website verification has changed');
      const verification = new URL(`https://${verificationSubdomain}.${entry.hostname}/`);
      verification.search = new URLSearchParams({ [verificationParameter]: values['data-addhash'], a: 'y', t: String(Math.random()) });
      await network.request(verification.href, 'session entry', { session: false, allowRedirect: true });
      let verified = false;
      for (let attempt = 0; attempt < 15; attempt += 1) {
        await new Promise(resolve => setTimeout(resolve, 2000));
        const result = parseJson(await network.request(`${entry.origin}/mobile/verify2.php`, 'session verification', {
          body: new URLSearchParams({ verify: values['data-addhash'] }).toString(),
        }), 'session verification');
        if (result.statusup === 'All Done') { verified = true; break; }
      }
      if (!verified) throw new Error('NetMirror website verification required; the session did not become ready');
      page = await loadHomepage(network, entry);
      values = pageAttributes(page);
    }
    if (isSupportGate(page, values)) network.clearSession();
    if (!/^[0-9]{9,13}$/.test(values['data-time'] || '') || values['data-addhash']) {
      throw new Error('NetMirror website session is unavailable');
    }
    if (values['data-extra']) throw new Error('NetMirror alternate API origin is unsupported');
    network.save();
    return values['data-time'];
  }

  function requireSessionCapabilities(capabilities) {
    if (!(capabilities.bridgeApiVersion >= 12) || typeof capabilities.withSessionLock !== 'function' ||
        typeof capabilities.compareAndSetPersistentValue !== 'function') {
      throw new Error('NetMirror requires bridge API 12 with session coordination');
    }
  }

  function storedRequestContext(capabilities, deadline, excludedHosts, allowLegacy, coordination) {
    const entry = readStoredEntry(capabilities, allowLegacy);
    if (!entry) return null;
    if (excludedHosts.has(entry.hostname)) throw new Error('NetMirror media host is excluded');
    const network = transport(capabilities, deadline, coordination);
    network.configure(entry);
    if (!network.hasSession()) return null;
    return { network, entry, timestamp: String(Math.floor(Date.now() / 1000)) };
  }

  async function resolveRequestContext(capabilities, deadline, excludedHosts, useGeneratedTimestamp, coordination) {
    const stored = useGeneratedTimestamp && storedRequestContext(capabilities, deadline, excludedHosts, true, coordination);
    if (stored) {
      // Entry migration remains inside the session lock; the fast path never writes an old entry back.
      saveEntry(capabilities, stored.entry);
      return stored;
    }
    const { network, entry, page } = await openHomepage(capabilities, deadline, excludedHosts, false, coordination);
    const timestamp = await sessionPage(network, entry, page);
    return { network, entry, timestamp };
  }

  async function selectVideo(selection, network, entry, timestamp) {
    if (selection.direct) return { identifier: selection.identifier, title: `NetMirror ${selection.identifier}` };
    const query = new URLSearchParams({ id: selection.identifier, t: timestamp });
    const detail = parseJson(await network.request(`${entry.origin}${selection.prefix}post.php?${query}`, 'detail', { content: true }), 'detail');
    if (detail?.status === 'n') throw new ResolverSessionError('NetMirror detail is unavailable or rejected');
    if (detail?.status !== 'y') throw new ResolverRequestError('NetMirror detail is unavailable or rejected');
    if (typeof detail.title !== 'string' || !detail.title.trim()) {
      throw new Error('NetMirror detail is unavailable or rejected');
    }
    if (detail.type !== 't') {
      if (detail.type !== 'm') throw new Error('NetMirror returned an unsupported content type');
      if (selection.season !== 1 || selection.episode !== 1) throw new Error('NetMirror movie does not have the requested episode');
      return { identifier: selection.identifier, title: detail.title, language: detail.d_lang };
    }
    const season = Array.isArray(detail.season) && detail.season.find(value => String(value?.s) === String(selection.season));
    if (!season || !validIdentifier(season.id, selection.platform, true)) throw new Error('NetMirror requested season was not found');
    let page = detail;
    const visited = new Set();
    for (let attempt = 0; attempt < 20; attempt += 1) {
      const episode = Array.isArray(page.episodes) && page.episodes.find(value =>
        value?.s === `S${selection.season}` && value.ep === `E${selection.episode}`);
      if (episode && validIdentifier(episode.id, selection.platform)) {
        return { identifier: String(episode.id), title: detail.title, season: selection.season, episode: selection.episode,
          language: page.d_lang || detail.d_lang };
      }
      const query = new URLSearchParams({ s: String(season.id), series: selection.identifier, t: timestamp });
      if (attempt > 0 || String(page.nextPageSeason) === String(season.id)) {
        if (String(page.nextPageShow) !== '1') break;
        if (!Number.isSafeInteger(Number(page.nextPage)) || Number(page.nextPage) < 2 ||
            String(page.nextPageSeason) !== String(season.id)) throw new Error('NetMirror returned invalid episode pagination');
        query.set('page', String(page.nextPage));
      }
      if (visited.has(query.toString())) throw new Error('NetMirror repeated an episode page');
      visited.add(query.toString());
      page = parseJson(await network.request(`${entry.origin}${selection.prefix}episodes.php?${query}`, 'episodes', { content: true }), 'episodes');
    }
    throw new Error(`NetMirror S${selection.season} E${selection.episode} was not found`);
  }

  globalThis.resolverPlugin = {
    id: provider, version, minimumBridgeApiVersion: 12, sessionCoordination: true,
    async handleMediaResponse(input, capabilities) {
      const declined = { provider, retry: false };
      if (!input || !browserSessionAvailable(capabilities) || !isBrowserChallenge(input) ||
          typeof capabilities.withSessionLock !== 'function' || !['GET', 'HEAD'].includes(input.method || 'GET')) return declined;
      const entry = readStoredEntry(capabilities);
      if (!entry) return declined;
      let target;
      try { target = address(input.url); } catch (_) { return declined; }
      if (target.origin !== entry.origin ||
          !/^\/(?:mobile\/(?:pv\/|hs\/|nr\/)?hls\/|files\/)/.test(target.pathname)) return declined;
      const coordination = { active: false };
      try {
        return await withSessionCoordination(capabilities, coordination, async () => {
          capabilities.log?.('NetMirror media browser challenge detected');
          const browserSession = await prepareBrowser(capabilities, entry, Date.now() + 90000, target);
          saveBrowserSession(capabilities, entry, browserSession);
          // The native transport retries the actual media request once and checks its response.
          // Do not fetch a binary segment or export its credentials into the script VM.
          capabilities.log?.('NetMirror media browser retry permitted');
          return { provider, retry: true, browser_session: browserSession };
        });
      } catch (_) {
        capabilities.log?.('NetMirror media browser recovery failed');
        return declined;
      }
    },
    async listServers(input) {
      reference(input);
      return { provider, servers: [{ id: provider, display_name: 'NetMirror' }] };
    },
    async prepareSession(_input, capabilities) {
      requireSessionCapabilities(capabilities);
      if (typeof capabilities.request !== 'function') throw new Error('NetMirror request capability is unavailable');
      if (typeof capabilities.readPersistentValue !== 'function' || typeof capabilities.writePersistentValue !== 'function') {
        throw new Error('NetMirror session preparation requires persistence');
      }
      const previousValue = capabilities.readPersistentValue('netmirror.session');
      const deadline = Date.now() + 90000;
      const coordination = { active: false };
      return withSessionCoordination(capabilities, coordination, async () => {
        // A preceding waiter may already have prepared a fresh session while we waited.
        let state;
        if (previousValue !== capabilities.readPersistentValue('netmirror.session')) {
          state = await resolveRequestContext(capabilities, deadline, new Set(), true, coordination);
        } else {
          state = await openHomepage(capabilities, deadline, new Set(), true, coordination);
          await sessionPage(state.network, state.entry, state.page);
        }
        const session = state.network.session();
        let saved;
        try { saved = JSON.parse(capabilities.readPersistentValue('netmirror.session') || 'null'); } catch (_) { /* Validate below. */ }
        if (!session || readStoredEntry(capabilities)?.href !== state.entry.href ||
            saved?.origin !== session.origin || saved?.value !== session.value || saved?.expires !== session.expires) {
          throw new Error('NetMirror persisted session is unavailable');
        }
        return { provider, ready: true, expires_at: session.expires };
      });
    },
    async resolve(input, capabilities) {
      requireSessionCapabilities(capabilities);
      const selection = reference(input);
      if (typeof capabilities.request !== 'function') throw new Error('NetMirror request capability is unavailable');
      if (input.selected_server && input.selected_server !== provider) throw new Error('NetMirror selected server is unavailable');
      if (Array.isArray(input.excluded_servers) && input.excluded_servers.includes(provider)) {
        throw new Error('NetMirror server is excluded');
      }
      const excludedHosts = new Set(Array.isArray(input.excluded_media_hosts) ? input.excluded_media_hosts : []);
      const startedAt = Date.now();
      const deadline = startedAt + 90000;
      const coordination = { active: false };
      // A usable local session does not wait behind an unrelated preparation probe.
      // If missing/expired, reread under the lock before starting any session work.
      let state = storedRequestContext(capabilities, deadline, excludedHosts, false, coordination) ||
        await withSessionCoordination(capabilities, coordination,
          () => resolveRequestContext(capabilities, deadline, excludedHosts, true, coordination));
      let video;
      let sources;
      for (let attempt = 0; attempt < 2; attempt += 1) {
        try {
          video = await selectVideo(selection, state.network, state.entry, state.timestamp);
          const query = new URLSearchParams({ id: video.identifier, t: video.title, tm: state.timestamp });
          if (selection.platform === 'pv') {
            // Prime's first-party player sends the decoded session cookie in this same-origin query.
            const session = state.network.session();
            if (!session) throw new ResolverSessionError('NetMirror Prime session is unavailable');
            let userHash;
            try { userHash = decodeURIComponent(session.value); }
            catch (_) { throw new ResolverSessionError('NetMirror Prime session encoding is invalid'); }
            query.set('userhash', userHash);
            query.set('hd', '1');
            query.set('lang', /^[a-z]{2,3}$/.test(video.language || '') ? video.language : 'eng');
          }
          const playlist = parseJson(await state.network.request(`${state.entry.origin}${selection.prefix}playlist.php?${query}`, 'playlist', { content: true }), 'playlist');
          if (playlist?.status === 'n') throw new ResolverSessionError('NetMirror playlist was rejected');
          sources = Array.isArray(playlist) && playlist[0]?.sources;
          if (!Array.isArray(sources) || !sources.length || sources.length > 16) throw new Error('NetMirror playlist has no supported sources');
          break;
        } catch (error) {
          if (attempt > 0 || !(error instanceof ResolverSessionError)) throw error;
          // Only explicit API rejection, a support gate or cookie deletion warrants recovery.
          // All recovery and the single content retry share the original deadline.
          const previousValue = state.network.savedSessionValue();
          state = await withSessionCoordination(capabilities, coordination, () => {
            const changed = previousValue !== (capabilities.readPersistentValue?.('netmirror.session') ?? null);
            return resolveRequestContext(capabilities, deadline, excludedHosts, changed, coordination);
          });
        }
      }
      const entry = state.entry;
      // Keep each signed master intact so every quality retains its separate audio tracks.
      const preferred = sources.find(value => [true, 'true', 1, '1'].includes(value?.default)) ||
        sources.find(value => value?.label === 'Auto') || sources[0];
      const mediaPaths = [`${selection.prefix}hls/${video.identifier}.m3u8`];
      if (selection.platform === 'nr') mediaPaths.push(`/mobile/hls/${video.identifier}.m3u8`);
      const streams = [];
      for (const source of [preferred, ...sources.filter(value => value !== preferred)]) {
        const masterAddress = address(source?.file, entry.origin);
        if (masterAddress.origin !== entry.origin || !mediaPaths.includes(masterAddress.pathname) ||
            !masterAddress.searchParams.get('in')) throw new Error('NetMirror returned an invalid signed HLS source');
        const requestedQuality = masterAddress.searchParams.get('q');
        if (requestedQuality !== null && !/^(360|480|720|1080|2160)p$/.test(requestedQuality)) {
          throw new Error('NetMirror returned an unsupported HLS quality');
        }
        const quality = requestedQuality || 'auto';
        if (streams.some(stream => stream.quality === quality)) continue;
        streams.push({
          id: `${provider}-${selection.platform === 'nf' ? '' : selection.platform + '-'}${video.identifier}-${quality}`,
          url: masterAddress.href, type: 'hls', quality,
          server: provider, media_host: masterAddress.hostname, downloadable: true,
          prepare_selected_audio_only: true,
          validation: { type: 'hls_video_path_prefix', video_path_prefix: `/files/${video.identifier}/` },
          resolver_elapsed_milliseconds: Date.now() - startedAt,
          headers: { Referer: entry.href, 'User-Agent': userAgent },
          ...(state.network.browserSession() ? { browser_session: state.network.browserSession() } : {}),
          ...(video.season ? { season: video.season, episode: video.episode } : {}),
        });
      }
      return { provider, plugin: { id: provider, version }, title: video.title, streams };
    },
  };
})();
