/* YouTube resolver: anonymous by default, with optional user-verified website sessions.
   The native bridge owns credentials; scripts receive only a session key and availability.
   Anonymous client requests never borrow account credentials. Complete HLS/DASH, muxed MP4 and paired MP4 video/AAC audio. */
globalThis.resolverPlugin = {
  id: 'youtube',
  version: '1.0.27',
  minimumBridgeApiVersion: 3,

  async listServers(input) {
    youtubeVideoIdentifier(input && input.ref);
    return { provider: 'youtube', servers: [{ id: 'youtube', display_name: 'YouTube' }] };
  },

  async resolve(input, capabilities) {
    const startedAt = Date.now();
    const deadline = startedAt + 90000;
    const videoIdentifier = youtubeVideoIdentifier(input && input.ref);
    const selectedServer = String(input && input.selected_server || '').trim();
    if (selectedServer && selectedServer !== 'youtube') {
      throw new Error('YouTube server is unavailable');
    }
    const websiteSessionDefinition = {
          name: 'YouTube',
          login_url: 'https://accounts.google.com/ServiceLogin?service=youtube&continue=https%3A%2F%2Fwww.youtube.com%2F',
          verification_url: 'https://www.youtube.com/?app=desktop',
          verification_navigation_origins: ['https://youtube.com', 'https://www.youtube.com', 'https://m.youtube.com'],
          verification_excluded_path_prefixes: ['/signin', '/signout', '/login', '/logout', '/servicelogin'],
          verification_markers: ['"LOGGED_IN":true', '"loggedIn":true'],
          verification_failure_markers: ['"LOGGED_IN":false', '"loggedIn":false'],
          binary_envelope_enabled: true,
          share_subdomain_session: true,
          timestamp_cookie_authorization: { cookie_names: ['__Secure-3PAPISID', 'SAPISID'], scheme: 'SAPISIDHASH' },
        };
    const readWebsiteSession = () => typeof capabilities.websiteSession === 'function'
      ? capabilities.websiteSession(websiteSessionDefinition) : null;
    const websiteSession = readWebsiteSession();
    const validate = (player, useSession) => {
      try { validatePlayer(player, videoIdentifier); }
      catch (error) {
        error.youtube_authenticated = useSession === true;
        if (error.youtube_failure_kind === 'login' && websiteSession?.key &&
            (useSession || !websiteSession.enabled)) {
          error.website_session = websiteSession.key;
        }
        throw error;
      }
    };
    const watchUrl = `https://www.youtube.com/watch?v=${videoIdentifier}`;
    const logs = [];
    const log = message => {
      logs.push(message);
      if (typeof capabilities.log === 'function') capabilities.log(message);
    };
    const cacheScope = () => {
      if ((input?.purpose || 'playback') !== 'playback' || typeof capabilities.playbackCacheRevision !== 'function') return null;
      const session = readWebsiteSession();
      if (typeof session?.cacheScope !== 'string' || !session.cacheScope) return null;
      return JSON.stringify([globalThis.resolverPlugin.version, session.key, session.cacheScope, session.enabled === true]);
    };
    const initialCacheScope = cacheScope();
    const cacheIdentifier = `${videoIdentifier}:${Number(input?.preferred_height) || 0}`;
    const cachedResult = youtubeReadPlaybackResult(capabilities, initialCacheScope, cacheIdentifier, startedAt);
    if (cachedResult && cacheScope() === initialCacheScope) {
      log('youtube:playback_result_cache_hit');
      youtubeUpdatePlaybackResults(capabilities, initialCacheScope, cacheScope, entries =>
        [...entries.filter(entry => entry.identifier !== cacheIdentifier), cachedResult]);
      return {...cachedResult.result, durationMs: Date.now() - startedAt, logs: logs.slice(),
        streams: cachedResult.result.streams.map(stream => ({...stream, from_cache: true}))};
    }
    const request = async (url, options = {}) => {
      const { captureVerificationRedirect = false, captureHttpFailure = false, useWebsiteSession = false, onChunk, requestDeadline = deadline, ...requestOptions } = options;
      const configuredTimeout = Number(capabilities.serverRequestTimeoutMilliseconds);
      const timeoutMilliseconds = Math.min(
        Number.isFinite(configuredTimeout) && configuredTimeout > 0 ? configuredTimeout : 20000,
        Math.min(deadline, requestDeadline) - Date.now(),
      );
      if (timeoutMilliseconds <= 0) throw new Error('YouTube resolution timed out');
      let timeoutIdentifier;
      let operation;
      try {
        // Credentials are attached natively, only after explicit user session verification.
        const requestPayload = {
            method: 'GET', url, response_type: 'text',
            ...requestOptions,
            headers: { 'User-Agent': useWebsiteSession ? YOUTUBE_SESSION_USER_AGENT : YOUTUBE_USER_AGENT, ...(requestOptions.headers || {}) },
            timeout_milliseconds: timeoutMilliseconds,
          };
        const streamRequest = useWebsiteSession ? capabilities.browserRequestStream : capabilities.requestStream;
        operation = onChunk && typeof streamRequest === 'function'
          ? streamRequest(requestPayload, onChunk)
          : (useWebsiteSession && typeof capabilities.browserRequest === 'function'
            ? capabilities.browserRequest : capabilities.request)(requestPayload);
        const response = await Promise.race([
          operation,
          new Promise((resolve, reject) => {
            timeoutIdentifier = setTimeout(() => {
              reject(new Error('YouTube request timed out'));
              operation.cancel?.();
            }, timeoutMilliseconds);
          }),
        ]);
        if (!response || (!response.ok && !captureHttpFailure && !(captureVerificationRedirect && youtubeVerificationRedirect(response)))) {
          if (Number(response?.status) === 429) throw youtubeVerificationFailure();
          throw new Error(`YouTube request failed: HTTP ${Number(response && response.status) || 0}`);
        }
        return response;
      } catch (error) {
        // Cancellation belongs to the transport, never to a video's reason text.
        if (error?.name === 'AbortError' || error?.name === 'CancellationException' ||
            /cancelled|canceled/i.test(String(error?.message || ''))) error.youtube_cancelled = true;
        throw error;
      } finally {
        clearTimeout(timeoutIdentifier);
      }
    };

    // The native request and player share their connection pool. Overlap the
    // manifest host's TLS handshake with watch parsing; never send account data.
    request('https://manifest.googlevideo.com/', { method: 'HEAD' }).catch(() => {});
    let player;
    let address;
    let watchBody = '';
    let visitorData;
    let loginFailure;
    const watchSignInFailures = {};
    const signInClients = { login: new Set(), verification: new Set() };
    let lastFailure;
    let contentFailure;
    let sawPlayableResponse = false;
    let restrictionFailure;
    let verificationFailure;
    const unavailableClients = new Set();
    let sessionPlayerAttempted = false;
    let sessionPlayerTimestamp;
    let selectedSession = false;
    let selectedUserAgent = YOUTUBE_USER_AGENT;
    let selectedFormat;
    let selectedAudioAddress;
    let selectedMediaProof;
    let selectedQuality = 'Auto';
    let onesieConfiguration;
    const clientPageContexts = {};
    const proofState = {};
    const rememberFailure = (error, stage) => {
      if (error?.youtube_cancelled) throw error;
      if (error?.youtube_video_unavailable) {
        log(`youtube:video_unavailable stage=${stage} elapsed_ms=${Date.now() - startedAt}`);
        throw error;
      }
      const kind = error?.youtube_failure_kind;
      const authoritative = error?.youtube_authenticated || stage === 'watch';
      if (kind === 'unavailable' && !sawPlayableResponse) {
        unavailableClients.add(youtubeFailureClientFamily(stage));
        if (authoritative) contentFailure ||= error;
        // Repeated WEB/watch requests are one opinion. Require a different client
        // plus an authenticated or main-watch response before ending generic failure.
        if (contentFailure && unavailableClients.size >= 2) {
          log(`youtube:unavailable_confirmed stage=${stage} elapsed_ms=${Date.now() - startedAt}`);
          throw contentFailure;
        }
      }
      if (kind === 'restriction' && (authoritative || !websiteSession?.enabled)) restrictionFailure ||= error;
      if (kind === 'verification') verificationFailure ||= error;
      if (error?.website_session && !loginFailure) loginFailure = error;
      const actionableSignIn = kind === 'login' || (kind === 'verification' && error?.youtube_sign_in_verification);
      if (actionableSignIn && websiteSession?.key && !websiteSession.enabled) {
        signInClients[kind].add(youtubeFailureClientFamily(stage));
        if (stage === 'watch') watchSignInFailures[kind] = error;
        // Keep one independent anonymous playback opportunity after the watch
        // challenge, but do not exhaust expensive proof clients once both agree.
        if (watchSignInFailures[kind] && signInClients[kind].size >= 2 && !sawPlayableResponse &&
            unavailableClients.size === 0 && !restrictionFailure && (!verificationFailure || kind === 'verification')) {
          log(`youtube:login_confirmed kind=${kind} stage=${stage} elapsed_ms=${Date.now() - startedAt}`);
          const confirmedFailure = watchSignInFailures[kind];
          confirmedFailure.website_session = websiteSession.key;
          throw confirmedFailure;
        }
      }
      lastFailure = error;
      // Deliberately omit response bodies, reasons, visitor identifiers and media URLs.
      log(`youtube:candidate_failed stage=${stage}`);
    };
    const acceptPlayer = async (candidate, context, useSession, userAgent, candidateRequest = request,
      candidateDeadline = deadline, prepared, mediaProof) => {
      validate(candidate, useSession);
      // An OK response proves this video exists even when it offers only SABR or
      // separate tracks. Later client refusals must not become a content verdict.
      sawPlayableResponse = true;
      contentFailure = undefined;
      unavailableClients.clear();
      if (mediaProof && mediaProof.videoIdentifier !== videoIdentifier) throw new Error('YouTube web proof video mismatch');
      const mediaRequest = (url, options = {}) => candidateRequest(url, {
        ...options, headers: { 'User-Agent': userAgent, ...(options.headers || {}) },
      });
      const progressiveCapabilities = input?.purpose === 'download' ? {...capabilities, requestStream: undefined} : capabilities;
      let failure;
      for (const [format, manifestUrl] of [['hls', candidate.streamingData?.hlsManifestUrl],
        ['dash', candidate.streamingData?.dashManifestUrl]]) {
        if (!manifestUrl) continue;
        try {
          const candidateAddress = await youtubePrepareManifest(youtubeWebProofMediaUrl(validatedMediaUrl(manifestUrl), mediaProof), context,
            mediaRequest, candidateDeadline, capabilities, log, prepared);
          if (Date.now() >= deadline) throw new Error('YouTube resolution timed out');
          player = candidate;
          address = candidateAddress;
          selectedSession = useSession;
          selectedUserAgent = userAgent;
          selectedFormat = format;
          selectedMediaProof = mediaProof;
          return;
        } catch (error) {
          if (error?.youtube_cancelled || error?.name === 'AbortError' || error?.name === 'CancellationException') {
            error.youtube_cancelled = true;
            throw error;
          }
          if (Date.now() >= candidateDeadline) throw error;
          failure = error;
          log(`youtube:manifest_failed format=${format}`);
        }
      }
      const formats = youtubeProgressiveFormats(candidate.streamingData);
      if (capabilities.supportsSeparateAudio === true && typeof capabilities.requestStream === 'function' &&
          input?.purpose === 'playback' && candidate.videoDetails?.isLive !== true &&
          candidate.videoDetails?.isLiveContent !== true) {
        formats.push(...youtubeSeparateFormats(candidate.streamingData, Number(input.preferred_height)));
      }
      for (const format of formats) {
        try {
          const candidateAddress = await youtubePrepareProgressive(format, context, mediaRequest,
            candidateDeadline, progressiveCapabilities, log, mediaProof);
          const audioAddress = format.audioFormat ? await youtubePrepareProgressive(format.audioFormat,
            context, mediaRequest, candidateDeadline, progressiveCapabilities, log, mediaProof) : undefined;
          if (Date.now() >= deadline) throw new Error('YouTube resolution timed out');
          player = candidate;
          address = candidateAddress;
          selectedAudioAddress = audioAddress;
          selectedSession = useSession;
          selectedUserAgent = userAgent;
          selectedFormat = 'mp4';
          selectedMediaProof = mediaProof;
          selectedQuality = Number.isSafeInteger(format.height) && format.height > 0 ? `${format.height}p` : 'Auto';
          return;
        } catch (error) {
          if (error?.youtube_cancelled || error?.name === 'AbortError' || error?.name === 'CancellationException') {
            error.youtube_cancelled = true;
            throw error;
          }
          if (Date.now() >= candidateDeadline) throw error;
          failure = error;
          log(`youtube:mp4_failed separate_audio=${Boolean(format.audioFormat)}`);
        }
      }
      throw failure || new Error('YouTube did not return a supported complete source (SABR needs a complete source)');
    };
    if (websiteSession?.enabled === true && typeof capabilities.browserRequest === 'function') {
      // This budget covers the cached public configuration, API and n verification.
      // A failed fast path leaves the existing watch route its normal request budget.
      const playerDeadline = Math.min(deadline, Date.now() + 8000);
      const playerRequest = (url, options = {}) => request(url, { ...options, requestDeadline: playerDeadline });
      log('youtube:player_first_start');
      let prepared;
      try {
        const cached = await youtubePlayerCache();
        const configuration = youtubePublicPlayerConfiguration(cached);
        if (!configuration) throw new Error('YouTube public configuration needs watch initialization');
        log('youtube:public_configuration_cache_hit');
        sessionPlayerAttempted = true;
        sessionPlayerTimestamp = configuration.signatureTimestamp;
        const pendingPlayer = youtubeSessionPlayer(videoIdentifier, configuration.signatureTimestamp, undefined, playerRequest);
        // Start transport first, then prepare only public code while it is in flight.
        // Preparation failure must never hide a later authentication challenge.
        try {
          prepared = { cached, sandbox: youtubePrepareChallenge(cached.source,
            youtubePlayerUrlHelper(cached.source), playerDeadline) };
        } catch (_) { /* The existing serial verification/fresh-source fallback remains available. */ }
        const candidate = await pendingPlayer;
        log(`youtube:player_api_ready elapsed_ms=${Date.now() - startedAt}`);
        await acceptPlayer(candidate, configuration.playerPath, true, YOUTUBE_SESSION_USER_AGENT,
          playerRequest, playerDeadline, prepared);
        log(`youtube:player_first_ready elapsed_ms=${Date.now() - startedAt}`);
      } catch (error) {
        rememberFailure(error, 'player_first');
        log(`youtube:player_first_fallback elapsed_ms=${Date.now() - startedAt}`);
      } finally {
        prepared?.sandbox.dispose();
      }
    }
    if (!player && Date.now() < deadline) {
      log('youtube:watch_start');
      const watchStream = youtubeWatchStream(videoIdentifier);
      const useWatchStream = typeof (websiteSession?.enabled ? capabilities.browserRequestStream : capabilities.requestStream) === 'function';
      try {
        const watchResponse = await request(websiteSession?.enabled ? watchUrl + '&app=desktop' : watchUrl, {
          captureVerificationRedirect: true, useWebsiteSession: websiteSession?.enabled === true,
          ...(useWatchStream ? { onChunk: watchStream.onChunk } : {}),
        });
        if (useWatchStream) watchResponse.body = watchStream.body();
        log(`youtube:watch_ready elapsed_ms=${Date.now() - startedAt} characters=${String(watchResponse.body || '').length} streamed=${useWatchStream}`);
        if (youtubeVerificationRedirect(watchResponse)) {
          throw youtubeVerificationFailure();
        }
        watchBody = String(watchResponse.body || '');
        visitorData = anonymousVisitorData(watchBody);
        const candidate = watchPlayerResponse(watchBody);
        visitorData = anonymousVisitorData(watchBody, candidate) || visitorData;
        await acceptPlayer(candidate, watchBody, websiteSession?.enabled === true,
          websiteSession?.enabled ? YOUTUBE_SESSION_USER_AGENT : YOUTUBE_USER_AGENT);
      } catch (error) {
        rememberFailure(error, 'watch');
      }
    }
    const signatureTimestamp = Number(/"(?:STS|signatureTimestamp)"\s*:\s*(\d{1,10})/.exec(watchBody)?.[1]);
    const freshSessionContext = Number.isSafeInteger(signatureTimestamp) && signatureTimestamp > 0 &&
      signatureTimestamp !== sessionPlayerTimestamp;
    if (!player && Date.now() < deadline && websiteSession?.enabled && (!sessionPlayerAttempted || freshSessionContext)) {
      log('youtube:session_player_start');
      try {
        const candidateDeadline = Math.min(deadline, Date.now() + 8000);
        const candidateRequest = (url, options = {}) => request(url, { ...options, requestDeadline: candidateDeadline });
        const candidate = await youtubeSessionPlayer(videoIdentifier, signatureTimestamp, visitorData, candidateRequest);
        await acceptPlayer(candidate, watchBody, true, YOUTUBE_SESSION_USER_AGENT, candidateRequest, candidateDeadline);
      } catch (error) {
        rememberFailure(error, 'session_WEB');
      }
    }
    if (!player && Date.now() < deadline) {
      if (websiteSession?.enabled || !visitorData) {
        // Obtain anonymous context without following verification URLs or borrowing a session visitor.
        visitorData = undefined;
        log('youtube:anonymous_visitor_start');
        try {
          const homepageResponse = await request('https://www.youtube.com/');
          const homepageBody = String(homepageResponse.body || '');
          visitorData = anonymousVisitorData(homepageBody);
          const currentPlayerPath = /\/s\/player\/[a-zA-Z0-9_-]+\/[a-zA-Z0-9_/.-]*base\.js/.exec(watchBody.replace(/\\\//g, '/'))?.[0];
          const homepagePlayerPath = /\/s\/player\/[a-zA-Z0-9_-]+\/[a-zA-Z0-9_/.-]*base\.js/.exec(homepageBody.replace(/\\\//g, '/'))?.[0];
          if (!watchBody || ((!currentPlayerPath || currentPlayerPath.includes('..')) &&
              homepagePlayerPath && !homepagePlayerPath.includes('..'))) {
            // Replace the whole public context so a new player never inherits an old STS.
            watchBody = homepageBody;
          }
        } catch (error) {
          rememberFailure(error, 'anonymous_visitor');
        }
      }
      for (const client of youtubePlayerClients(capabilities)) {
        if (Date.now() >= deadline) break;
        if ((client.onesie || client.legacy) && (!globalThis.crypto?.subtle || typeof TextEncoder !== 'function')) continue;
        if (client.useWebsiteSession && (!websiteSession?.enabled || typeof capabilities.browserRequest !== 'function')) continue;
        if (client.onesie && client.useWebsiteSession && capabilities.bridgeCapabilities?.authenticatedBinaryEnvelope !== true) continue;
        const useSession = client.useWebsiteSession === true || (client.supportsWebsiteSession === true &&
          websiteSession?.enabled === true && typeof capabilities.browserRequest === 'function' &&
          (!client.onesie || capabilities.bridgeCapabilities?.authenticatedBinaryEnvelope === true) &&
          (!client.watch || capabilities.bridgeCapabilities?.sharedSubdomainSession === true));
        log(`youtube:${useSession ? 'session' : 'anonymous'}_player_start client=${client.id}`);
        try {
          // A cold client may need its page, public player source and proof before
          // the player POST. Keep request/overall deadlines, not an eight-second
          // aggregate cap that can expire during valid bootstrap work.
          const candidateDeadline = deadline;
          const candidateRequest = (url, options = {}) => request(url, { ...options, requestDeadline: candidateDeadline });
          const configuredClient = { ...client, useWebsiteSession: useSession,
            ...(client.webProof && !client.watch && useSession && capabilities.bridgeCapabilities?.sharedSubdomainSession !== true ? { host: 'www.youtube.com' } : {}) };
          const loadCandidate = async (mediaProof, proofContext = watchBody, proofTimestamp) => {
            let candidate;
            let candidateContext = proofContext;
            if (client.legacy) {
              candidate = await youtubeLegacyPlayer(videoIdentifier, candidateRequest, proofState, capabilities, log);
            } else if (client.onesie) {
              let hotConfiguration;
              try {
                onesieConfiguration ||= youtubeOnesieConfiguration(candidateRequest);
                hotConfiguration = await onesieConfiguration;
                if (hotConfiguration.expiresAt - 60000 <= Date.now()) {
                  onesieConfiguration = youtubeOnesieConfiguration(candidateRequest);
                  hotConfiguration = await onesieConfiguration;
                }
              } catch (error) {
                onesieConfiguration = undefined;
                throw error;
              }
              hotConfiguration.proofState = proofState;
              hotConfiguration.televisionContext ||= clientPageContexts.television;
              candidate = await youtubeOnesiePlayer(videoIdentifier, { ...configuredClient,
                signatureTimestamp: proofTimestamp || Number(/"(?:STS|signatureTimestamp)"\s*:\s*(\d{1,10})/.exec(watchBody)?.[1]) }, mediaProof?.visitorData || visitorData,
                hotConfiguration, candidateRequest);
              if (client.client.clientName === 'TVHTML5') {
                candidateContext = hotConfiguration.televisionPlayerPath || watchBody;
              }
            } else if (client.watch) {
              const mobileStream = youtubeWatchStream(videoIdentifier);
              const useMobileSession = useSession && capabilities.bridgeCapabilities?.sharedSubdomainSession === true;
              const useMobileStream = typeof (useMobileSession ? capabilities.browserRequestStream : capabilities.requestStream) === 'function';
              const response = await candidateRequest('https://' + client.host + '/watch?v=' + videoIdentifier, {
                useWebsiteSession: useMobileSession, headers: { 'User-Agent': client.userAgent },
                ...(useMobileStream ? { onChunk: mobileStream.onChunk } : {}),
              });
              // Its HLS n challenge and following APIs must use this page's own player context.
              watchBody = useMobileStream ? mobileStream.body() : String(response.body || '');
              candidateContext = watchBody;
              visitorData = anonymousVisitorData(watchBody) || visitorData;
              candidate = watchPlayerResponse(watchBody);
              visitorData = anonymousVisitorData(watchBody, candidate) || visitorData;
            } else {
              const candidateTimestamp = proofTimestamp || Number(/"(?:STS|signatureTimestamp)"\s*:\s*(\d{1,10})/.exec(watchBody)?.[1]);
              const configured = await youtubeClientPageConfiguration(configuredClient, videoIdentifier, candidateRequest, clientPageContexts);
              if (configured.playerPath) candidateContext = configured.playerPath;
              candidate = await youtubeClientPlayer(videoIdentifier, { ...configured, useWebsiteSession: useSession },
                candidateTimestamp, mediaProof?.visitorData || visitorData, candidateRequest);
            }
            return { candidate, context: candidateContext };
          };
          if (client.webProof) {
            await youtubeAcceptWebClient(videoIdentifier, configuredClient, watchBody,
              visitorData, candidateRequest, candidateDeadline, capabilities, proofState, acceptPlayer, log, loadCandidate);
          } else {
            const loaded = await loadCandidate();
            await acceptPlayer(loaded.candidate, loaded.context, useSession, client.userAgent,
              candidateRequest, candidateDeadline);
          }
          break;
        } catch (error) {
          rememberFailure(error, client.id);
        }
      }
    }
    if (!player) {
      throw contentFailure || restrictionFailure || loginFailure || verificationFailure ||
        (Date.now() >= deadline ? new Error('YouTube resolution timed out') : lastFailure) ||
        new Error('YouTube did not return a supported complete source');
    }
    // The existing player loads the master, audio renditions and media segments.
    // Returning here avoids downloading them twice before the first frame.
    log('youtube:done streams=1');
    const durationSeconds = Number(player.videoDetails.lengthSeconds);
    const result = {
      provider: 'youtube',
      plugin: { id: globalThis.resolverPlugin.id, version: globalThis.resolverPlugin.version },
      title: String(player.videoDetails.title || '').slice(0, 512),
      mode: `youtube_${selectedSession ? 'session' : 'anonymous'}_${selectedFormat}`,
      durationMs: Math.max(0, Date.now() - startedAt),
      streams: [{
        id: `youtube:${videoIdentifier}:${selectedFormat}`,
        url: address, type: selectedFormat, server: 'youtube',
        ...(selectedAudioAddress ? { audio_url: selectedAudioAddress } : {}),
        quality: selectedQuality,
        media_host: new URL(address).hostname,
        headers: { 'User-Agent': selectedUserAgent },
        ...(Number.isSafeInteger(durationSeconds) && durationSeconds > 0 ? { duration_seconds: durationSeconds } : {}),
        downloadable: !selectedAudioAddress && player.videoDetails.isLive !== true, from_cache: false,
      }],
      logs: logs.slice(),
      raw: { input: { reference: watchUrl }, video_id: videoIdentifier },
    };
    const expiresAt = Math.min(youtubePlaybackResultExpiry(address, player, selectedMediaProof, startedAt),
      selectedAudioAddress ? youtubePlaybackResultExpiry(selectedAudioAddress, player, selectedMediaProof, startedAt) : Infinity);
    try {
      if (initialCacheScope && expiresAt > Date.now()) {
      const entry = {identifier: cacheIdentifier, createdAt: startedAt, expiresAt,
        revision: capabilities.playbackCacheRevision(address), result: {...result, logs: []}};
      youtubeUpdatePlaybackResults(capabilities, initialCacheScope, cacheScope, entries => {
        if (entries.some(previous => previous.identifier === cacheIdentifier && previous.createdAt > startedAt)) return entries;
        return [...entries.filter(previous => previous.identifier !== cacheIdentifier), entry];
      });
      }
    } catch (_) { /* Optional cache metadata must not discard a fresh playable result. */ }
    return result;
  },
};

// Successful result reuse is policy owned by this script. Native storage contains no credentials.
const YOUTUBE_PLAYBACK_RESULTS_KEY = 'youtube:playback-results:v1';
const YOUTUBE_PLAYBACK_RESULTS_MAXIMUM_BYTES = 262144;
function youtubePlaybackResultExpiry(address, player, proof, createdAt) {
  if (player.videoDetails?.isLive === true || player.videoDetails?.isLiveContent === true) return 0;
  const parsed = new URL(address);
  const expirations = [Number(parsed.searchParams.get('expire')) * 1000,
    Number(/\/expire\/(\d+)(?:\/|$)/.exec(parsed.pathname)?.[1]) * 1000,
    Number(player.streamingData?.expiresInSeconds) > 0
      ? createdAt + Number(player.streamingData.expiresInSeconds) * 1000 : 0,
    Number(proof?.expiresAt), Number(proof?.refreshAt)].filter(value => Number.isSafeInteger(value) && value > 0);
  if (!expirations.length) return 0;
  return Math.min(createdAt + 21600000, ...expirations) - 60000;
}

function youtubePlaybackResults(capabilities, scope, now) {
  const previous = capabilities.readPersistentValue?.(YOUTUBE_PLAYBACK_RESULTS_KEY) ?? null;
  let entries = [];
  if (typeof previous === 'string' && previous.length <= YOUTUBE_PLAYBACK_RESULTS_MAXIMUM_BYTES) {
    try {
      const saved = JSON.parse(previous);
      if (saved?.scope === scope && Array.isArray(saved.entries)) entries = saved.entries.slice(-30).filter(entry => {
        const stream = entry?.result?.streams?.[0];
        if (typeof entry.identifier !== 'string' || typeof entry.revision !== 'string' ||
            !Number.isSafeInteger(entry.createdAt) || entry.createdAt > now ||
            !Number.isSafeInteger(entry.expiresAt) || entry.expiresAt <= now ||
            entry.expiresAt - entry.createdAt > 21600000 || entry.expiresAt <= entry.createdAt ||
            entry.result.provider !== 'youtube' || entry.result.plugin?.id !== 'youtube' || entry.result.plugin?.version !== globalThis.resolverPlugin.version ||
            entry.result.streams.length !== 1 || !['hls', 'dash', 'mp4'].includes(stream?.type) ||
            typeof stream.url !== 'string' || stream.url.length > 16384 ||
            !stream.id?.startsWith('youtube:' + entry.identifier.split(':')[0] + ':') ||
            typeof stream.headers?.['User-Agent'] !== 'string' || Object.keys(stream.headers).length !== 1) return false;
        try {
          validatedMediaUrl(stream.url);
          if (stream.audio_url !== undefined) {
            if (capabilities.supportsSeparateAudio !== true || stream.type !== 'mp4' || stream.downloadable !== false ||
                typeof stream.audio_url !== 'string' || stream.audio_url.length > 16384 || stream.audio_url === stream.url) return false;
            validatedMediaUrl(stream.audio_url);
          }
        } catch (_) { return false; }
        return capabilities.playbackCacheRevision(stream.url) === entry.revision;
      });
    } catch (_) { /* Missing or corrupted optional cache never blocks fresh playback. */ }
  }
  return {previous, entries};
}

function youtubeReadPlaybackResult(capabilities, scope, identifier, now) {
  if (!scope) return null;
  try { return youtubePlaybackResults(capabilities, scope, now).entries.find(entry => entry.identifier === identifier) || null; }
  catch (_) { return null; }
}

function youtubeUpdatePlaybackResults(capabilities, scope, currentScope, update) {
  if (!scope || typeof capabilities.writePersistentValue !== 'function') return;
  try {
    for (let attempt = 0; attempt < 3; attempt++) {
      const saved = youtubePlaybackResults(capabilities, scope, Date.now());
      const entries = update(saved.entries).slice(-30);
      let replacement = JSON.stringify({scope, entries});
      while (replacement.length > YOUTUBE_PLAYBACK_RESULTS_MAXIMUM_BYTES && entries.length) {
        entries.shift(); replacement = JSON.stringify({scope, entries});
      }
      if (currentScope() !== scope) return;
      if (typeof capabilities.compareAndSetPersistentValue !== 'function') {
        capabilities.writePersistentValue(YOUTUBE_PLAYBACK_RESULTS_KEY, replacement); return;
      }
      if (capabilities.compareAndSetPersistentValue(YOUTUBE_PLAYBACK_RESULTS_KEY, saved.previous, replacement)) return;
    }
  } catch (_) { /* Caching is optional, including when storage is unavailable. */ }
}

async function youtubeClientPlayer(videoIdentifier, configuration, signatureTimestamp, visitorData, request) {
  const origin = 'https://' + (configuration.host || 'www.youtube.com');
  const context = configuration.playerContext ? JSON.parse(JSON.stringify(configuration.playerContext)) :
    { client: { ...configuration.client, ...(visitorData && configuration.visitorBody !== false ? { visitorData } : {}) } };
  context.client.hl = 'en';
  if (configuration.embedded) context.thirdParty = { ...context.thirdParty, embedUrl: YOUTUBE_EMBEDDED_REFERER };
  const playerVisitor = context.client.visitorData;
  if (configuration.playerPath) signatureTimestamp = configuration.signatureTimestamp;
  const response = await request(origin + '/youtubei/v1/player?prettyPrint=false', {
    method: 'POST', useWebsiteSession: configuration.useWebsiteSession === true, contentType: 'application/json',
    headers: { 'Content-Type': 'application/json', Origin: origin, 'User-Agent': configuration.userAgent,
      ...(configuration.headerIdentifier ? { 'X-Youtube-Client-Name': String(configuration.headerIdentifier),
        'X-Youtube-Client-Version': configuration.client.clientVersion } : {}),
      ...(playerVisitor && configuration.visitorHeader && !configuration.useWebsiteSession
        ? { 'X-Goog-Visitor-Id': playerVisitor } : {}) },
    body: JSON.stringify({
      context,
      videoId: videoIdentifier, contentCheckOk: true, racyCheckOk: true,
      playbackContext: { contentPlaybackContext: { html5Preference: 'HTML5_PREF_WANTS',
        ...(configuration.encryptedHostFlags ? { encryptedHostFlags: configuration.encryptedHostFlags } : {}),
        ...(Number.isSafeInteger(signatureTimestamp) && signatureTimestamp > 0 ? { signatureTimestamp } : {}) } },
    }),
  });
  try { return JSON.parse(String(response.body || '')); }
  catch (_) { throw new Error('YouTube player returned invalid JSON'); }
}

function youtubeVirtualRealityProfile(identifier) {
  const configuration = YOUTUBE_PLAYER_CLIENTS[0];
  if (typeof identifier !== 'string' || !/^.{3}[0-3].{3}[0-2].{15}0/.test(identifier)) return configuration;
  const clientVersion = '1.71.26';
  const userAgent = configuration.userAgent.replace('/1.65.10 ', '/' + clientVersion + ' ');
  return { ...configuration, id: 'ANDROID_VR_UPGRADED', userAgent,
    client: { ...configuration.client, clientVersion, userAgent } };
}

function youtubePlayerClients(capabilities) {
  // Match the reference cohort predicate without reading a device identifier or storing one.
  // Only the selected branch persists; the installation-random sample is discarded.
  let branch = 'standard';
  try {
    if (typeof capabilities.readPersistentValue === 'function' && typeof capabilities.writePersistentValue === 'function') {
      branch = capabilities.readPersistentValue('youtube:client-cohort:v1');
      if (branch !== 'standard' && branch !== 'upgraded') {
        const bytes = crypto.getRandomValues(new Uint8Array(16));
        const identifier = Array.from(bytes, value => value.toString(16).padStart(2, '0')).join('');
        branch = youtubeVirtualRealityProfile(identifier).id === 'ANDROID_VR_UPGRADED' ? 'upgraded' : 'standard';
        capabilities.writePersistentValue('youtube:client-cohort:v1', branch);
      }
    }
  } catch (_) { branch = 'standard'; }
  return [youtubeVirtualRealityProfile(branch === 'upgraded' ? '00000000000000000000000000000000' : ''),
    ...YOUTUBE_PLAYER_CLIENTS.slice(1)];
}

async function youtubeClientPageConfiguration(configuration, videoIdentifier, request, contexts) {
  if (configuration.id !== 'TV_API' && !configuration.embedded) return configuration;
  const key = configuration.embedded ? 'embedded:' + videoIdentifier : 'television';
  const options = configuration.embedded ? {
    url: 'https://www.youtube.com/embed/' + videoIdentifier + '?html5=1', userAgent: configuration.userAgent,
    headers: { Referer: YOUTUBE_EMBEDDED_REFERER },
  } : {};
  contexts[key] ||= youtubeOnesieTelevisionContext(request, options);
  let page;
  try { page = await contexts[key]; }
  catch (error) { contexts[key] = undefined; throw error; }
  if (!page.context || (page.playerPath && !page.signatureTimestamp)) contexts[key] = undefined;
  const playerContext = page.context ? JSON.parse(JSON.stringify(page.context)) : undefined;
  if (configuration.id === 'TV_API' && playerContext?.client?.configInfo) delete playerContext.client.configInfo.appInstallData;
  return { ...configuration, playerContext, playerPath: page.playerPath,
    signatureTimestamp: page.signatureTimestamp, encryptedHostFlags: page.encryptedHostFlags };
}

async function youtubeAnonymousVisitor(request) {
  const response = await request('https://www.youtube.com/youtubei/v1/visitor_id?prettyPrint=false', {
    method: 'POST', contentType: 'application/json',
    headers: { 'Content-Type': 'application/json', Origin: 'https://www.youtube.com', Referer: 'https://www.youtube.com',
      'User-Agent': YOUTUBE_ONESIE_USER_AGENT, 'X-Youtube-Client-Name': '1', 'X-Youtube-Client-Version': '2.20240718.01.00' },
    body: JSON.stringify({ context: { client: { clientName: 'WEB', clientVersion: '2.20240718.01.00', clientScreen: 'WATCH',
      platform: 'DESKTOP', hl: 'en', gl: 'US', utcOffsetMinutes: 0 }, request: { internalExperimentFlags: [], useSsl: true } },
      user: { lockedSafetyMode: false } }),
  });
  let visitor;
  try { visitor = JSON.parse(String(response.body || '')).responseContext?.visitorData; } catch (_) { /* Reject below. */ }
  if (typeof visitor !== 'string' || !visitor || visitor.length > 16384) throw new Error('YouTube anonymous visitor is unavailable');
  return visitor;
}

function youtubeWebProofCache(capabilities, replacement) {
  const key = 'youtube:web-media-proof:v1';
  let serialized;
  let supplied = replacement;
  if (replacement === undefined) {
    try {
      serialized = capabilities.readPersistentValue?.(key);
      if (typeof serialized !== 'string') return [];
      supplied = serialized.length <= 1048576 ? JSON.parse(serialized) : [];
    } catch (_) { supplied = []; }
  }
  const now = Date.now(), unique = new Map();
  if (Array.isArray(supplied) && supplied.length <= 60) {
    for (const record of supplied) {
      // Existing v1 records were produced for MWEB, including its standalone fallback.
      const strategy = record?.strategy ?? 'player';
      if (!record || !['player', 'standalone'].includes(strategy) ||
          typeof record.videoIdentifier !== 'string' || !/^[A-Za-z0-9_-]{11}$/.test(record.videoIdentifier) ||
          typeof record.visitorData !== 'string' || !record.visitorData || record.visitorData.length > 16384 ||
          typeof record.mediaToken !== 'string' || !/^[A-Za-z0-9_-]{17,8192}={0,2}$/.test(record.mediaToken) ||
          !Number.isSafeInteger(record.createdAt) || !Number.isSafeInteger(record.expiresAt) || !Number.isSafeInteger(record.refreshAt) ||
          record.createdAt <= 0 || record.createdAt > now || record.refreshAt <= now || record.refreshAt > record.expiresAt ||
          record.expiresAt - record.createdAt > 86400000) continue;
      const identifier = strategy + ':' + record.videoIdentifier;
      unique.delete(identifier);
      unique.set(identifier, {videoIdentifier: record.videoIdentifier, visitorData: record.visitorData,
        mediaToken: record.mediaToken, createdAt: record.createdAt, expiresAt: record.expiresAt,
        refreshAt: record.refreshAt, strategy,
        ...(['base_js', 'standalone'].includes(record.source) ? {source: record.source} : {}),
        ...(['player', 'identifier', 'service'].includes(record.bindingMode) ? {bindingMode: record.bindingMode} : {})});
    }
  }
  // Array order is LRU order; hits move to the end without extending the service lifetime.
  const remaining = { player: 30, standalone: 5 };
  const records = Array.from(unique.values()).reverse().filter(record => remaining[record.strategy]-- > 0).reverse();
  let normalized = JSON.stringify(records);
  while (normalized.length > 1048576 && records.length) {
    records.shift();
    normalized = JSON.stringify(records);
  }
  if (normalized !== serialized) {
    try { capabilities.writePersistentValue?.(key, normalized); } catch (_) { /* Optional cache. */ }
  }
  return records;
}

// Same semantic function hook as BaseJsPatchPoTokenWebView in the reference APK.
// Only the resolver sees this source. The page itself has no Android bridge.
function youtubePatchProofPlayer(source) {
  const match = /^(?=[^\n]*["']pot_cms["'])(?=[^\n]*["']pot_csms["'])\s*([a-zA-Z_$][\w$]*)\s*=\s*function\s*\([^)]*\)\s*\{/m.exec(source);
  if (!match) throw new Error('YouTube player proof function is unsupported');
  const opening = match.index + match[0].lastIndexOf('{');
  let depth = 1, quote = '', escaped = false, comment = '', closing = opening + 1;
  for (; closing < source.length && depth; closing += 1) {
    const character = source[closing], next = source[closing + 1];
    if (comment === '//') { if (character === '\n') comment = ''; continue; }
    if (comment === '/*') { if (character === '*' && next === '/') { comment = ''; closing += 1; } continue; }
    if (quote) {
      if (escaped) escaped = false;
      else if (character === '\\') escaped = true;
      else if (character === quote) quote = '';
    } else if (character === '"' || character === "'" || character === '`') quote = character;
    else if (character === '/' && (next === '/' || next === '*')) { comment = character + next; closing += 1; }
    else if (character === '{') depth += 1;
    else if (character === '}') depth -= 1;
  }
  if (depth) throw new Error('YouTube player proof function is incomplete');
  const name = match[1];
  const exports = `;window.__youtubeProofOriginal=${name};
    ${name}=function(){window.__youtubeProofCalled=true;return window.__youtubeProofOriginal.apply(this,arguments)};
    window.__youtubeProofMint=function(identifier){return window.__youtubeProofOriginal(window.__youtubeProofContext,identifier)};
    window.__youtubeProofReady=true;`;
  return source.slice(0, opening + 1) + 'window.__youtubeProofContext=arguments[0];' +
    source.slice(opening + 1, closing) + exports + source.slice(closing);
}

async function youtubePlayerWebProof(videoIdentifier, visitorData, request, capabilities, deadline, log) {
  const pageUrl = 'https://www.youtube.com/embed/' + videoIdentifier;
  const response = await request(pageUrl);
  const page = String(response.body || '');
  const playerPath = /\/s\/player\/[a-zA-Z0-9_-]+\/[a-zA-Z0-9_/.-]*base\.js/.exec(page.replace(/\\\//g, '/'))?.[0];
  if (!playerPath || playerPath.includes('..')) throw new Error('YouTube embed player is unavailable');
  const playerUrl = 'https://www.youtube.com' + playerPath;
  const cached = await youtubePlayerCache();
  const source = cached?.playerPath === playerPath ? cached.source : await youtubePlayerSource(playerUrl, request);
  const patched = youtubePatchProofPlayer(source);
  let mediaToken;
  log('youtube:web_proof_player_patched');
  await capabilities.prepareBrowserSession({url: pageUrl, allowed_origins: [new URL(pageUrl).origin],
    timeout_milliseconds: Math.max(1, Math.min(22000, deadline - Date.now())),
    resource_responses: [{url: pageUrl, content_type: 'text/html', body: page},
      {url: playerUrl, content_type: 'application/javascript', body: patched}]}, async browser => {
    await browser.waitForFunction('document.readyState === \'complete\' && window.__youtubeProofReady && window.__youtubeProofCalled && !!window.__youtubeProofContext',
      {timeout_milliseconds: 20000});
    const expression = 'window.__youtubeProofMint(' + JSON.stringify(videoIdentifier) + ')';
    mediaToken = await browser.evaluate(expression);
    // The current player can call its hook with a 16-character bootstrap token
    // before the real generator is ready. Never cache that placeholder as proof.
    const mintDeadline = Math.min(deadline, Date.now() + 18000);
    while (typeof mediaToken === 'string' && mediaToken.length <= 16 && Date.now() < mintDeadline) {
      await new Promise(resolve => setTimeout(resolve, Math.min(1000, mintDeadline - Date.now())));
      mediaToken = await browser.evaluate(expression);
    }
    if (typeof mediaToken !== 'string' || !/^[A-Za-z0-9_-]{17,8192}={0,2}$/.test(mediaToken)) {
      throw new Error('YouTube player proof token is invalid');
    }
  });
  const createdAt = Date.now();
  log('youtube:web_proof_player_ready');
  return {videoIdentifier, visitorData, mediaToken, createdAt, expiresAt: createdAt + 21600000,
    refreshAt: createdAt + 21000000, bindingMode: 'player', source: 'base_js'};
}

async function youtubeWebMediaProof(videoIdentifier, request, state, capabilities, deadline, log = () => {}, refresh = false, strategy = 'player') {
  if (!['player', 'standalone'].includes(strategy)) throw new Error('YouTube web proof strategy is invalid');
  const matches = record => record.videoIdentifier === videoIdentifier && record.strategy === strategy;
  let cached = youtubeWebProofCache(capabilities);
  if (refresh) {
    cached = cached.filter(record => !matches(record));
    youtubeWebProofCache(capabilities, cached);
    state.webProof = undefined;
  }
  const previous = cached.find(matches);
  if (previous) {
    youtubeWebProofCache(capabilities, [...cached.filter(record => !matches(record)), previous]);
    log('youtube:web_proof_cache_hit');
    return previous;
  }
  if (state.webProof) {
    const proof = await state.webProof;
    if (matches(proof) && proof.refreshAt > Date.now()) return proof;
    state.webProof = undefined;
  }
  if (typeof document === 'undefined') throw new Error('YouTube web proof requires the app browser');
  const pending = (async () => {
    const visitorData = await youtubeAnonymousVisitor(request);
    if (strategy === 'player' && capabilities.browserSession?.resource_responses && typeof capabilities.prepareBrowserSession === 'function') {
      try {
        const proof = {...await youtubePlayerWebProof(videoIdentifier, visitorData, request, capabilities, deadline, log), strategy};
        youtubeWebProofCache(capabilities, [...youtubeWebProofCache(capabilities).filter(record => !matches(record)), proof]);
        return proof;
      } catch (error) {
        if (error?.youtube_cancelled || error?.name === 'AbortError' || error?.name === 'CancellationException' ||
            ['canceled', 'user_cancelled', 'host_unavailable'].includes(error?.code)) throw error;
        log('youtube:web_proof_player_unavailable');
      }
    }
    const generator = await youtubeWebProofGenerator(request, deadline, log);
    try {
      const mediaToken = await generator.mint(videoIdentifier);
      const proof = {videoIdentifier, visitorData, mediaToken, strategy, createdAt: Date.now(),
        expiresAt: generator.expiresAt, refreshAt: generator.refreshAt, bindingMode: generator.bindingMode, source: 'standalone'};
      youtubeWebProofCache(capabilities, [...youtubeWebProofCache(capabilities).filter(record => !matches(record)), proof]);
      log('youtube:web_proof_ready');
      return proof;
    } finally { generator.dispose(); }
  })();
  state.webProof = pending;
  try { return await pending; }
  catch (error) { if (state.webProof === pending) state.webProof = undefined; throw error; }
}

async function youtubeAcceptWebClient(videoIdentifier, configuration, watchBody, visitorData, request,
  deadline, capabilities, state, accept, log, loadCandidate) {
  // Saved credentials belong to the verified www origin. Preserve the requested
  // client profile, using that origin for account requests and its own host anonymously.
  const client = {...configuration, ...(configuration.useWebsiteSession &&
    capabilities.bridgeCapabilities?.sharedSubdomainSession !== true ? {host: 'www.youtube.com'} : {})};
  const strategy = configuration.webProof === 'standalone' ? 'standalone' : 'player';
  let context = watchBody;
  let timestamp = Number(/"(?:STS|signatureTimestamp)"\s*:\s*(\d{5,10})(?=[,}\s])/.exec(watchBody)?.[1]);
  if (!/\/s\/player\/[a-zA-Z0-9_/.-]+\/base\.js/.test(context) || !timestamp) {
    const cached = youtubePublicPlayerConfiguration(await youtubePlayerCache());
    if (cached) { context = cached.playerPath; timestamp = cached.signatureTimestamp; }
  }
  const load = proof => loadCandidate ? loadCandidate(proof, context, timestamp) :
    youtubeClientPlayer(videoIdentifier, client, timestamp, proof?.visitorData || visitorData, request)
      .then(candidate => ({ candidate, context }));
  for (let attempt = 0; attempt < 2; attempt += 1) {
    let proof;
    let candidate;
    const obtainProof = async () => {
      try { return await youtubeWebMediaProof(videoIdentifier, request, state, capabilities, deadline, log, attempt > 0, strategy); }
      catch (error) {
        if (error?.youtube_cancelled || error?.name === 'AbortError' || error?.name === 'CancellationException') throw error;
        log('youtube:web_proof_unavailable');
        if (attempt > 0) throw error;
      }
    };
    try {
      // Watch already carries a player response. Do not mint for rejected/wrong-video
      // pages; refresh both the page and proof when a media URL rejects the pair.
      let loaded;
      if (configuration.watch) {
        loaded = await load();
        candidate = loaded.candidate;
        if (candidate?.playabilityStatus?.status === 'OK' && candidate?.videoDetails?.videoId === videoIdentifier &&
            candidate.videoDetails.isPostLiveDvr !== true) proof = await obtainProof();
      } else {
        proof = await obtainProof();
        loaded = await load(proof);
        candidate = loaded.candidate;
      }
      await accept(candidate, loaded.context || context, configuration.useWebsiteSession, configuration.userAgent,
        request, deadline, undefined, candidate?.videoDetails?.isPostLiveDvr === true ? undefined : proof);
      return;
    } catch (error) {
      if (error?.youtube_video_unavailable) throw error;
      if (error?.youtube_cancelled || error?.name === 'AbortError' || error?.name === 'CancellationException') throw error;
      const sameVideo = !candidate?.videoDetails?.videoId || candidate.videoDetails.videoId === videoIdentifier;
      const rejected = sameVideo && ((candidate?.playabilityStatus?.status === 'OK' &&
        /HTTP (?:403|410)/.test(String(error?.message || ''))) ||
        youtubePlayerFailureKind(candidate?.playabilityStatus) === 'proof');
      if (!proof || !rejected || attempt > 0 || Date.now() >= deadline) {
        if (proof && rejected) {
          state.webProof = undefined;
          youtubeWebProofCache(capabilities, youtubeWebProofCache(capabilities).filter(record =>
            record.videoIdentifier !== videoIdentifier || record.strategy !== strategy || record.mediaToken !== proof.mediaToken));
        }
        throw error;
      }
      log('youtube:web_proof_rejected_refresh');
    }
  }
}

function youtubeWebProofChallenge(body) {
  try {
    if (typeof body !== 'string' || body.length > 4194304) throw new Error();
    const envelope = JSON.parse(body);
    let challenge = envelope[0];
    if (typeof envelope[1] === 'string') {
      const encoded = youtubeBase64Bytes(envelope[1].replace(/\./g, '='));
      challenge = JSON.parse(new TextDecoder().decode(encoded.map(value => (value + 97) & 255)));
    }
    const source = Array.isArray(challenge?.[1]) ? challenge[1].find(value => typeof value === 'string') : undefined;
    const sourceUrl = Array.isArray(challenge?.[2]) ? challenge[2].find(value => typeof value === 'string') : undefined;
    const program = challenge?.[4], globalName = challenge?.[5];
    if ((!source && !sourceUrl) || typeof program !== 'string' || !program || program.length > 2097152 ||
        typeof globalName !== 'string' || !/^[a-zA-Z_$][\w$]{0,127}$/.test(globalName)) throw new Error();
    return { source, sourceUrl, program, globalName };
  } catch (_) { throw new Error('YouTube web proof challenge is invalid'); }
}

function youtubeWebProofIntegrity(body, now = Date.now()) {
  try {
    const response = JSON.parse(body);
    const lifetime = Number(response[1]);
    if (!Number.isSafeInteger(lifetime) || lifetime < 1 || lifetime > 86400) throw new Error();
    const timing = {expiresAt: now + lifetime * 1000,
      refreshAt: now + Math.max(1, lifetime - Math.min(600, Math.floor(lifetime / 10))) * 1000};
    // Current public player prioritizes GenerateIT field 4: a server-issued
    // websafe fallback token. It is not a locally fabricated/identifier-bound proof.
    if (typeof response[3] === 'string' && /^[A-Za-z0-9_-]{17,8192}={0,2}$/.test(response[3])) {
      youtubeBase64Bytes(response[3]);
      return {...timing, bindingMode: 'service', token: response[3]};
    }
    const bytes = youtubeBase64Bytes(response[0].replace(/\./g, '='));
    if (bytes.length < 1 || bytes.length > 65536) throw new Error();
    return {...timing, bindingMode: 'identifier', bytes: Array.from(bytes)};
  } catch (_) { throw new Error('YouTube web proof integrity response is invalid'); }
}

function youtubeWebProofSandbox(deadline) {
  if (typeof document === 'undefined') throw new Error('YouTube web proof requires the app browser');
  const frame = document.createElement('iframe');
  frame.hidden = true;
  frame.setAttribute('sandbox', 'allow-scripts');
  const channel = 'youtube-proof-' + Math.random().toString(36).slice(2);
  const pending = new Map();
  let sequence = 0, disposed = false;
  let readyResolve, readyReject;
  const ready = new Promise((resolve, reject) => { readyResolve = resolve; readyReject = reject; });
  ready.catch(() => {});
  const dispose = (error = new Error('YouTube web proof sandbox disposed')) => {
    if (disposed) return;
    disposed = true;
    clearTimeout(timer);
    window.removeEventListener('message', listener);
    window.removeEventListener('pagehide', onPageHide);
    frame.remove();
    readyReject(error);
    for (const operation of pending.values()) operation.reject(error);
    pending.clear();
  };
  const onPageHide = () => dispose(Object.assign(new Error('YouTube web proof cancelled'), {youtube_cancelled: true}));
  const listener = event => {
    if (disposed || event.source !== frame.contentWindow || event.data?.channel !== channel) return;
    const message = event.data;
    if (message.ready) { readyResolve(); return; }
    if (message.failed && !message.sequence) { dispose(new Error('YouTube web proof sandbox initialization failed')); return; }
    const operation = pending.get(message.sequence);
    if (!operation) return;
    pending.delete(message.sequence);
    if (message.failed) operation.reject(new Error('YouTube web proof sandbox operation failed: ' + operation.action));
    else operation.resolve(message.result);
  };
  const timer = setTimeout(() => dispose(new Error('YouTube web proof sandbox timed out')),
    Math.max(1, deadline - Date.now()));
  window.addEventListener('message', listener);
  window.addEventListener('pagehide', onPageHide);
  const code = `(() => {
    const channel=${JSON.stringify(channel)};
    const send=message=>parent.postMessage({channel,...message},'*');
    let functions, signals, integrity, shutdown;
    try {
      delete window.AndroidResolverBridge;
      if(typeof window.AndroidResolverBridge!=='undefined')throw Error();
      Object.defineProperty(document,'cookie',{get:()=>'',set:()=>{}});
      let blocked=false;try{void parent.document;}catch(_){blocked=true;}
      if(!blocked)throw Error();
      window.addEventListener('message',async event=>{
        const message=event.data;
        if(event.source!==parent||message?.channel!==channel)return;
        try{
          let result;
          if(message.action==='initialize'){
            const challenge=message.value;
            (0,eval)(challenge.source);
            const interpreter=window[challenge.globalName];
            if(typeof interpreter?.a!=='function')throw Error();
            await new Promise((resolve,reject)=>{
              const callback=(snapshot,stop)=>{functions=snapshot;shutdown=stop;resolve();};
              try{interpreter.a(challenge.program,callback,true,undefined,()=>{},[[],[]]);}catch(error){reject(error);}
            });
            if(typeof functions!=='function')throw Error();
            signals=[];
            result=await new Promise(resolve=>functions(resolve,[undefined,undefined,signals,undefined]));
          }else if(message.action==='integrity'){
            integrity=new Uint8Array(message.value);
            result=true;
          }else if(message.action==='mint'){
            if(typeof signals?.[0]!=='function'||!integrity)throw Error();
            const minter=signals[0](integrity);
            if(typeof minter!=='function')throw Error();
            const bytes=minter(new TextEncoder().encode(message.value));
            if(!(bytes instanceof Uint8Array)||bytes.length<1||bytes.length>8192)throw Error();
            let binary='';for(const value of bytes)binary+=String.fromCharCode(value);
            result=btoa(binary).replace(/\\+/g,'-').replace(/\\//g,'_');
          }else throw Error();
          send({sequence:message.sequence,result});
        }catch(_){send({sequence:message.sequence,failed:true});}
      });
      window.addEventListener('pagehide',()=>{try{shutdown?.();}catch(_){}});
      send({ready:true});
    }catch(_){send({failed:true});}
  })();`;
  frame.srcdoc = '<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; script-src \'unsafe-inline\' \'unsafe-eval\'"><script>' +
    code.replace(/<\/script/gi, '<\\/script') + '</script>';
  try { document.body.appendChild(frame); } catch (error) { dispose(error); }
  return {
    async call(action, value) {
      await ready;
      if (disposed) throw new Error('YouTube web proof sandbox disposed');
      return new Promise((resolve, reject) => {
        const identifier = ++sequence;
        pending.set(identifier, {resolve, reject, action});
        try { frame.contentWindow.postMessage({channel, sequence: identifier, action, value}, '*'); }
        catch (error) { pending.delete(identifier); reject(error); }
      });
    },
    dispose,
  };
}

async function youtubeWebProofGenerator(request, deadline, log = () => {}) {
  const requestKey = 'O43z0dpjhgX20SCx4KAo'; // Public protocol identifier from the reference APK.
  const exchange = async (method, payload) => {
    const response = await request('https://www.youtube.com/api/jnn/v1/' + method, {
      method: 'POST', useWebsiteSession: false, contentType: 'application/json+protobuf',
      headers: { 'Content-Type': 'application/json+protobuf', Accept: 'application/json',
        'User-Agent': YOUTUBE_WEB_PROOF_USER_AGENT, 'x-goog-api-key': 'AIzaSyDyT5W0Jh49F30Pqqtyfdf7pDLFKLJoAnw',
        'x-user-agent': 'grpc-web-javascript/0.1' }, body: JSON.stringify([requestKey, ...payload]),
    });
    if (!response?.ok) throw new Error('YouTube web proof request failed: HTTP ' + (Number(response?.status) || 0));
    return String(response.body || '');
  };
  log('youtube:web_proof_create_start');
  const challenge = youtubeWebProofChallenge(await exchange('Create', []));
  if (!challenge.source) {
    challenge.source = await youtubePlayerSource(youtubeHttpsUrl(challenge.sourceUrl, 'proof interpreter URL'), request);
  }
  log('youtube:web_proof_challenge_ready');
  const sandbox = youtubeWebProofSandbox(deadline);
  try {
    const snapshot = await sandbox.call('initialize', challenge);
    if (typeof snapshot !== 'string' || !snapshot || snapshot.length > 2097152) throw new Error('YouTube web proof snapshot is invalid');
    log('youtube:web_proof_snapshot_ready');
    const integrity = youtubeWebProofIntegrity(await exchange('GenerateIT', [snapshot]));
    if (integrity.bindingMode === 'identifier') await sandbox.call('integrity', integrity.bytes);
    log('youtube:web_proof_integrity_ready binding=' + integrity.bindingMode);
    return {
      expiresAt: integrity.expiresAt, refreshAt: integrity.refreshAt, bindingMode: integrity.bindingMode,
      async mint(identifier) {
        if (Date.now() >= integrity.refreshAt) throw new Error('YouTube web proof generator expired');
        if (typeof identifier !== 'string' || !identifier || identifier.length > 16384) throw new Error('YouTube web proof binding is invalid');
        const token = integrity.bindingMode === 'service' ? integrity.token : await sandbox.call('mint', identifier);
        if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{17,8192}={0,2}$/.test(token)) throw new Error('YouTube web proof token is invalid');
        return token;
      },
      dispose: sandbox.dispose,
    };
  } catch (error) { sandbox.dispose(); throw error; }
}

const YOUTUBE_WEB_PROOF_USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.3';

// APK aq/rz8 protocol: anonymous device registration, signed protobuf visitor/player.
// Registration material belongs to this installation, never to a website account.
const YOUTUBE_LEGACY_API = {
  origin: 'https://youtubei.googleapis.com', key: 'AIzaSyA8eiZmM1FaDVjRy-df2KTyQ_vz_yYM39w',
  projectKey: 'Bs4nYphsb5stEAnE1++QVlGNosOr/eYdQue4BZKj0GY=',
  versions: ['21.16.256', '21.16.246', '21.15.292', '21.14.485', '20.51.39', '20.12.36', '20.11.43', '20.10.40'],
};

async function youtubeLegacyDeviceKey(encoded) {
  const bytes = youtubeBase64Bytes(encoded);
  const project = youtubeBase64Bytes(YOUTUBE_LEGACY_API.projectKey);
  if (bytes.length <= 17 || bytes.length > 4096 || bytes[0] !== 0) throw new Error('YouTube device registration is invalid');
  const length = new Uint8Array([0, 0, 0, 0, 0, 0, 0, 16]);
  const signature = new Uint8Array(await crypto.subtle.digest('SHA-1',
    youtubeBytes(length, project.subarray(0, 16), length, project.subarray(16))));
  const authenticationKey = await crypto.subtle.importKey('raw', project.subarray(16), { name: 'HMAC', hash: 'SHA-1' }, false, ['sign']);
  const authentication = new Uint8Array(await crypto.subtle.sign('HMAC', authenticationKey,
    youtubeBytes(new Uint8Array([83, 0, 0, 0, 0, 0, 0, 0, 0]), bytes.subarray(0, -4))));
  if (signature.subarray(0, 4).some((byte, index) => byte !== bytes[index + 1]) ||
      authentication.subarray(0, 4).some((byte, index) => byte !== bytes[bytes.length - 4 + index])) {
    throw new Error('YouTube device registration authentication failed');
  }
  const key = await crypto.subtle.importKey('raw', project.subarray(0, 16), 'AES-CTR', false, ['decrypt']);
  return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-CTR', length: 128,
    counter: youtubeBytes(bytes.subarray(5, 13), new Uint8Array(8)) }, key, bytes.subarray(13, -4)));
}

async function youtubeLegacyDeviceAuthorization(identifier, deviceKey, url, body) {
  const signature = new Uint8Array(await crypto.subtle.digest('SHA-1', deviceKey)).subarray(0, 4);
  const key = await crypto.subtle.importKey('raw', deviceKey, { name: 'HMAC', hash: 'SHA-1' }, false, ['sign']);
  const sign = async (bytes, length) => {
    const digest = new Uint8Array(await crypto.subtle.sign('HMAC', key, bytes)).subarray(0, length);
    return youtubeBytesBase64(youtubeBytes(new Uint8Array([0]), signature, digest)).replace(/=+$/, '');
  };
  return `device_id=${identifier},data=${await sign(youtubeBytes(new TextEncoder().encode(url), new Uint8Array(1)), 4)},content=${await sign(body, 20)}`;
}

function youtubeLegacyRequest(version, videoIdentifier, proof) {
  const field = youtubeProtoField;
  const client = youtubeBytes(field(12, 'Google'), field(13, 'Pixel 5'), field(16, 3), field(17, version),
    field(18, 'Android'), field(19, '11'), field(21, 'en_US'), field(22, 'US'),
    field(25, videoIdentifier ? '4001214430065260964' : 'resolver'), field(37, 393), field(38, 851),
    field(41, 3), field(46, 0), field(50, 250832016), field(52, 4), field(55, 393), field(56, 851),
    field(61, 1), field(64, 30), field(67, 0), ...(videoIdentifier ? [
      field(62, youtubeBytes(field(3, ''), field(5, ''))), field(80, 'UTC'), field(92, 'redfin'),
      field(84, youtubeBytes(...[1068, 332, 506, 1098, 1015, 1703, 19, 549, 902, 1838].map(value => field(4, value)))),
    ] : []));
  if (!videoIdentifier) return field(1, youtubeBytes(field(1, client), field(3, new Uint8Array()), field(6, new Uint8Array())));
  return youtubeBytes(field(1, field(1, client)), field(2, videoIdentifier), field(3, 1), field(5, 1),
    field(12, 'YAHIAQHwBAH4BAGiBhUBRjgLxeEsOtiCEU04oesIlhrQEA8%3D'),
    ...(proof ? [field(27, field(1, youtubeBase64Bytes(proof.poToken)))] : []),
    field(28, youtubeBytes(field(1, 0), field(2, 2), field(3, Date.now()))));
}

function youtubeLegacyResponse(bytes) {
  const fields = youtubeProtoFields(bytes);
  const nested = (map, field) => youtubeProtoFields(youtubeProtoValue(map, field, 2, false) || new Uint8Array());
  const text = (map, field) => {
    const value = youtubeProtoValue(map, field, 2, false);
    return value === undefined ? undefined : new TextDecoder().decode(value);
  };
  const integer = (map, field) => youtubeProtoValue(map, field, 0, false);
  const status = nested(fields, 2);
  const code = integer(status, 1);
  if (code === undefined) throw new Error('YouTube binary player status is missing');
  const metadata = nested(fields, 11);
  const media = nested(fields, 4);
  const formats = field => (media.get(field) || []).map(entry => {
    if (entry.wire !== 2) throw new Error('YouTube binary format is invalid');
    const format = youtubeProtoFields(entry.value);
    const length = integer(format, 12);
    return { itag: integer(format, 1), url: text(format, 2), mimeType: text(format, 5), bitrate: integer(format, 6),
      width: integer(format, 7), height: integer(format, 8), quality: text(format, 16), qualityLabel: text(format, 26),
      ...(length !== undefined ? { contentLength: String(length) } : {}), audioSampleRate: integer(format, 45),
      audioChannels: integer(format, 46) };
  });
  return { playabilityStatus: { status: code === 0 ? 'OK' : code === 3 ? 'LOGIN_REQUIRED' : 'UNPLAYABLE' },
    videoDetails: { videoId: text(metadata, 1), title: text(metadata, 15), lengthSeconds: String(integer(metadata, 16) || 0) },
    streamingData: { expiresInSeconds: integer(media, 1), formats: formats(2), adaptiveFormats: formats(3),
      dashManifestUrl: text(media, 4), serverAbrStreamingUrl: text(media, 15) } };
}

async function youtubeLegacyPlayer(videoIdentifier, request, state, capabilities = {}, log = () => {}) {
  const configuration = YOUTUBE_LEGACY_API;
  const storageKey = 'youtube:legacy-device:v1';
  const save = device => {
    try { capabilities.writePersistentValue?.(storageKey, device ? JSON.stringify({ id: device.id, key: device.key,
      visitor: device.visitor, version: device.version }) : ''); } catch (_) { /* Optional installation cache. */ }
  };
  const valid = device => device && typeof device.id === 'string' && /^[A-Za-z0-9+/_=-]{1,256}$/.test(device.id) &&
    typeof device.key === 'string' && device.key.length < 8192 && configuration.versions.includes(device.version) &&
    (!device.visitor || typeof device.visitor === 'string' && device.visitor.length < 16384);
  let device = state.legacyDevice;
  if (!device) {
    try {
      const stored = capabilities.readPersistentValue?.(storageKey);
      if (typeof stored === 'string' && stored.length <= 24576) {
        const cached = JSON.parse(stored);
        if (valid(cached)) { cached.deviceKey = await youtubeLegacyDeviceKey(cached.key); device = cached; }
      }
    } catch (_) { /* Expired/corrupt device registration is replaced. */ }
  }
  let version = device?.version || configuration.versions[Date.now() % configuration.versions.length];
  const checked = response => {
    if (response?.ok && response.status === 200) return response;
    const error = new Error(`YouTube binary API failed: HTTP ${Number(response?.status) || 0}`);
    error.youtubeHttpStatus = Number(response?.status) || 0;
    try {
      const body = new TextDecoder().decode(youtubeBase64Bytes(response.body));
      error.youtubeRegistrationExpired = JSON.parse(body)?.error?.status === 'FAILED_PRECONDITION';
    } catch (_) { /* Non-JSON failure bodies have no registration signal. */ }
    throw error;
  };
  const send = async (path, body) => {
    const url = configuration.origin + path + '?key=' + configuration.key +
      (path.endsWith('/player') ? '&t=' + youtubeBytesBase64(crypto.getRandomValues(new Uint8Array(9))).replace(/\+/g, '-').replace(/\//g, '_') : '');
    return checked(await request(url, { method: 'POST', captureHttpFailure: true,
      body: youtubeBytesBase64(body), body_encoding: 'base64', response_type: 'base64', contentType: 'application/x-protobuf',
      headers: { 'Content-Type': 'application/x-protobuf',
        'User-Agent': `com.google.android.youtube/${version}(Linux; U; Android 11; en_US; Pixel 5 Build/RQ3A.210805.001.A1)`,
        'X-Goog-Device-Auth': await youtubeLegacyDeviceAuthorization(device.id, device.deviceKey, url, body),
        ...(device.visitor ? { 'X-Goog-Visitor-Id': device.visitor } : {}),
        ...(path.endsWith('/player') ? { 'X-Goog-Api-Format-Version': '2' } : {}) } }));
  };
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      if (!device) {
        const rawIdentifier = Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => 'abcdefghijklmnopqrstuvwxyz0123456789'[byte % 36]).join('');
        const response = checked(await request(configuration.origin + '/deviceregistration/v1/devices?key=' + configuration.key +
          '&rawDeviceId=' + rawIdentifier, { method: 'POST', captureHttpFailure: true }));
        let registration;
        try { registration = JSON.parse(response.body); } catch (_) { throw new Error('YouTube device registration JSON is invalid'); }
        device = { id: registration.id, key: registration.key, version };
        if (!valid(device)) throw new Error('YouTube device registration is invalid');
        device.deviceKey = await youtubeLegacyDeviceKey(device.key);
        save(device);
      }
      if (!device.visitor) {
        const response = await send('/youtubei/v1/visitor_id', youtubeLegacyRequest(version));
        const fields = youtubeProtoFields(youtubeBase64Bytes(response.body));
        const information = youtubeProtoFields(youtubeProtoValue(fields, 1, 2));
        device.visitor = new TextDecoder().decode(youtubeProtoValue(information, 2, 2));
        if (!device.visitor || device.visitor.length > 16384) throw new Error('YouTube binary visitor is invalid');
        save(device);
      }
      state.legacyDevice = device;
      let proof;
      try { proof = await youtubeAndroidPlayerProof(request, state, device.visitor); }
      catch (error) {
        if (error?.youtube_cancelled || error?.name === 'AbortError' || error?.name === 'CancellationException') throw error;
        log('youtube:legacy_android_proof_unavailable');
      }
      const response = await send('/youtubei/v1/player', youtubeLegacyRequest(version, videoIdentifier, proof));
      return youtubeLegacyResponse(youtubeBase64Bytes(response.body));
    } catch (error) {
      if (error?.youtube_cancelled || error?.name === 'AbortError' || error?.name === 'CancellationException') throw error;
      if (error.youtubeRegistrationExpired) { device = undefined; state.legacyDevice = undefined; save(); }
      if (error.youtubeHttpStatus !== 400 || attempt > 0) throw error;
      version = configuration.versions[(configuration.versions.indexOf(version) + 1) % configuration.versions.length];
      if (device) { device.version = version; save(device); }
      log('youtube:legacy_retry_version');
    }
  }
}

async function youtubeAndroidPlayerProof(request, state, boundVisitor) {
  if (state.androidProof) {
    const cached = await state.androidProof;
    if (cached.expiresAt > Date.now() && (!boundVisitor || cached.visitorData === boundVisitor)) return cached;
    state.androidProof = undefined;
  }
  const pending = (async () => {
    const visitorData = boundVisitor || await youtubeAnonymousVisitor(request);
    state.androidVisitor = visitorData;
    const configuration = YOUTUBE_ANDROID_PROOF_CONFIGURATION;
    const response = await request(configuration.url, { method: 'POST', body: configuration.body,
      body_encoding: 'base64', response_type: 'base64', contentType: 'application/x-protobuf',
      headers: { 'Content-Type': 'application/x-protobuf', 'User-Agent': 'GmsCore/250832016' } });
    let descriptor;
    let backup;
    let lifetime;
    try {
      const fields = youtubeProtoFields(youtubeBase64Bytes(response.body));
      descriptor = youtubeProtoValue(fields, 1, 2);
      backup = youtubeProtoValue(fields, 3, 2);
      lifetime = youtubeProtoValue(fields, 2, 0, false);
      if (!descriptor.length || !backup.length) throw new Error('Missing proof');
    } catch (_) { throw new Error('YouTube Android proof response is unavailable'); }
    const plaintext = youtubeBytes(youtubeProtoField(1, 45), youtubeProtoField(2, visitorData),
      youtubeProtoField(3, 'com.google.android.youtube'), youtubeProtoField(4, youtubeBase64Bytes(configuration.packageSignature)),
      youtubeProtoField(5, descriptor));
    // Public reference wire encoding, not an encryption scheme for account credentials.
    const key = await crypto.subtle.importKey('raw', youtubeBase64Bytes(configuration.key), 'AES-GCM', false, ['encrypt']);
    const initializationVector = new Uint8Array(12).fill(1);
    const encrypted = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: initializationVector, tagLength: 128 }, key, plaintext));
    const content = youtubeBytes(youtubeProtoField(1, youtubeBytes(new Uint8Array([1, 88, 203, 236, 34]), initializationVector, encrypted)),
      youtubeProtoField(2, backup));
    const poToken = youtubeBytesBase64(youtubeProtoField(1, content)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    const seconds = typeof lifetime === 'number' && lifetime > 0 ? lifetime : 7200;
    // APK refreshes 30 minutes early with a five-minute floor; never outlive an unusually short server TTL.
    const cacheMilliseconds = Math.min(seconds * 1000, Math.max(300000, (seconds - 1800) * 1000));
    return { visitorData, poToken, expiresAt: Date.now() + cacheMilliseconds };
  })();
  state.androidProof = pending;
  try { return await pending; }
  catch (error) { if (state.androidProof === pending) state.androidProof = undefined; throw error; }
}

// Match the current WEB/Safari pair. Credentials remain native; public STS is
// tied to the player source that will also perform the n transformation.
async function youtubeSessionPlayer(videoIdentifier, signatureTimestamp, visitorData, request) {
  const response = await request('https://www.youtube.com/youtubei/v1/player?prettyPrint=false', {
    method: 'POST', useWebsiteSession: true, contentType: 'application/json',
    headers: { 'Content-Type': 'application/json', 'X-Youtube-Client-Name': '1',
      'X-Youtube-Client-Version': YOUTUBE_SESSION_CLIENT_VERSION },
    body: JSON.stringify({
      context: { client: { clientName: 'WEB', clientVersion: YOUTUBE_SESSION_CLIENT_VERSION,
        userAgent: YOUTUBE_SESSION_USER_AGENT, hl: 'en', gl: 'US', ...(visitorData ? { visitorData } : {}) } },
      videoId: videoIdentifier, contentCheckOk: true, racyCheckOk: true,
      playbackContext: { contentPlaybackContext: { html5Preference: 'HTML5_PREF_WANTS',
        ...(Number.isSafeInteger(signatureTimestamp) && signatureTimestamp > 0 ? { signatureTimestamp } : {}) } },
    }),
  });
  try { return JSON.parse(String(response.body || '')); }
  catch (_) { throw new Error('YouTube player returned invalid JSON'); }
}

function youtubeBytes(...parts) {
  const length = parts.reduce((total, part) => total + part.length, 0);
  if (length > YOUTUBE_ONESIE_MAXIMUM_BYTES) throw new Error('YouTube Onesie message is too large');
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const part of parts) { bytes.set(part, offset); offset += part.length; }
  return bytes;
}

function youtubeBase64Bytes(value) {
  if (typeof value !== 'string' || value.length > Math.ceil(YOUTUBE_ONESIE_MAXIMUM_BYTES / 3) * 4 ||
      !/^[A-Za-z0-9+/_-]*={0,2}$/.test(value)) throw new Error('YouTube Onesie base64 is invalid');
  try { return Uint8Array.from(atob(value.replace(/-/g, '+').replace(/_/g, '/')), character => character.charCodeAt(0)); }
  catch (_) { throw new Error('YouTube Onesie base64 is invalid'); }
}

function youtubeBytesBase64(bytes) {
  let value = '';
  for (let offset = 0; offset < bytes.length; offset += 16384) {
    value += String.fromCharCode(...bytes.subarray(offset, offset + 16384));
  }
  return btoa(value);
}

function youtubeProtoInteger(value) {
  if (!Number.isSafeInteger(value) || value < 0) throw new Error('YouTube Onesie integer is invalid');
  const bytes = [];
  do { bytes.push(value % 128 + (value >= 128 ? 128 : 0)); value = Math.floor(value / 128); } while (value);
  return new Uint8Array(bytes);
}

function youtubeProtoField(field, value) {
  if (typeof value === 'boolean') value = Number(value);
  if (typeof value === 'number') return youtubeBytes(youtubeProtoInteger(field * 8), youtubeProtoInteger(value));
  if (typeof value === 'string') value = new TextEncoder().encode(value);
  return youtubeBytes(youtubeProtoInteger(field * 8 + 2), youtubeProtoInteger(value.length), value);
}

function youtubeProtoFields(bytes) {
  if (bytes.length > YOUTUBE_ONESIE_MAXIMUM_BYTES) throw new Error('YouTube Onesie message is too large');
  let offset = 0;
  const fields = new Map();
  const integer = () => {
    let value = 0n;
    for (let index = 0; index < 10; index += 1) {
      if (offset >= bytes.length) throw new Error('YouTube Onesie protobuf is truncated');
      const byte = bytes[offset++];
      if (index === 9 && byte > 1) throw new Error('YouTube Onesie protobuf integer overflow');
      value |= BigInt(byte & 127) << BigInt(index * 7);
      if (byte < 128) return value <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(value) : value;
    }
    throw new Error('YouTube Onesie protobuf integer overflow');
  };
  while (offset < bytes.length) {
    const tag = integer();
    if (typeof tag !== 'number' || tag < 8 || tag > 0xffffffff) throw new Error('YouTube Onesie protobuf tag is invalid');
    const field = Math.floor(tag / 8);
    const wire = tag % 8;
    let value;
    if (wire === 0) value = integer();
    else {
      const length = wire === 2 ? integer() : wire === 1 ? 8 : wire === 5 ? 4 : -1;
      if (typeof length !== 'number' || length < 0 || length > bytes.length - offset) {
        throw new Error('YouTube Onesie protobuf field is invalid or truncated');
      }
      value = bytes.subarray(offset, offset + length);
      offset += length;
    }
    const values = fields.get(field) || [];
    values.push({ wire, value });
    fields.set(field, values);
  }
  return fields;
}

function youtubeProtoValue(fields, field, wire, required = true) {
  const values = fields.get(field);
  if (!values && !required) return undefined;
  if (!values || values.length !== 1 || values[0].wire !== wire) throw new Error('YouTube Onesie protobuf field is missing or ambiguous');
  return values[0].value;
}

function youtubeUmpFrames(bytes) {
  if (bytes.length > YOUTUBE_ONESIE_MAXIMUM_BYTES) throw new Error('YouTube Onesie response is too large');
  let offset = 0;
  const integer = () => {
    if (offset >= bytes.length) throw new Error('YouTube Onesie frame is truncated');
    const first = bytes[offset++];
    const length = first < 128 ? 1 : first < 192 ? 2 : first < 224 ? 3 : first < 240 ? 4 : 5;
    if (offset + length - 1 > bytes.length) throw new Error('YouTube Onesie frame is truncated');
    if (length === 1) return first;
    let tail = 0;
    for (let index = 0; index < length - 1; index += 1) tail += bytes[offset++] * 256 ** index;
    return length === 5 ? tail : (first & (127 >> (length - 1))) + tail * 2 ** (8 - length);
  };
  const frames = [];
  while (offset < bytes.length) {
    const type = integer();
    const length = integer();
    if (length > bytes.length - offset) throw new Error('YouTube Onesie frame is truncated');
    frames.push({ type, bytes: bytes.subarray(offset, offset + length) });
    if (frames.length > 4096) throw new Error('YouTube Onesie has too many frames');
    offset += length;
  }
  return frames;
}

async function youtubeOnesieEncrypt(plaintext, clientKey, counter = crypto.getRandomValues(new Uint8Array(16))) {
  if (clientKey.length !== 32 || counter.length !== 16) throw new Error('YouTube Onesie key or counter is invalid');
  const encryptionKey = await crypto.subtle.importKey('raw', clientKey.subarray(0, 16), 'AES-CTR', false, ['encrypt']);
  const authenticationKey = await crypto.subtle.importKey('raw', clientKey.subarray(16), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const ciphertext = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-CTR', counter, length: 128 }, encryptionKey, plaintext));
  const authentication = new Uint8Array(await crypto.subtle.sign('HMAC', authenticationKey, youtubeBytes(ciphertext, counter)));
  return { ciphertext, counter, authentication };
}

async function youtubeOnesieDecrypt(ciphertext, clientKey, counter, authentication) {
  if (clientKey.length !== 32 || counter.length !== 16 || authentication.length !== 32) throw new Error('YouTube Onesie crypto parameters are invalid');
  const authenticationKey = await crypto.subtle.importKey('raw', clientKey.subarray(16), { name: 'HMAC', hash: 'SHA-256' }, false, ['verify']);
  if (!await crypto.subtle.verify('HMAC', authenticationKey, authentication, youtubeBytes(ciphertext, counter))) {
    throw new Error('YouTube Onesie response authentication failed');
  }
  const encryptionKey = await crypto.subtle.importKey('raw', clientKey.subarray(0, 16), 'AES-CTR', false, ['decrypt']);
  return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-CTR', counter, length: 128 }, encryptionKey, ciphertext));
}

async function youtubeOnesieGunzip(bytes) {
  if (bytes[0] !== 31 || bytes[1] !== 139) return bytes;
  if (typeof DecompressionStream !== 'function') throw new Error('YouTube Onesie gzip is unavailable');
  const reader = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip')).getReader();
  const chunks = [];
  let length = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.length;
      if (length > YOUTUBE_ONESIE_MAXIMUM_BYTES) throw new Error('YouTube Onesie decompressed response is too large');
      chunks.push(value);
    }
  } finally { await reader.cancel().catch(() => {}); }
  return youtubeBytes(...chunks);
}

async function youtubeOnesieResponse(bytes, clientKey) {
  let header;
  let selected;
  for (const frame of youtubeUmpFrames(bytes)) {
    if (frame.type === 44) throw new Error('YouTube Onesie server returned an error');
    if (frame.type === 10) {
      if (header && (youtubeProtoValue(header, 1, 0, false) ?? 0) === 0) {
        throw new Error('YouTube Onesie player response header has no body');
      }
      header = youtubeProtoFields(frame.bytes);
    }
    else if (frame.type === 11) {
      if (!header) throw new Error('YouTube Onesie response body has no header');
      if ((youtubeProtoValue(header, 1, 0, false) ?? 0) === 0) {
        if (selected) throw new Error('YouTube Onesie has multiple player responses');
        selected = { header, bytes: frame.bytes };
      }
      header = undefined;
    }
  }
  if (header && (youtubeProtoValue(header, 1, 0, false) ?? 0) === 0) {
    throw new Error('YouTube Onesie player response header has no body');
  }
  if (!selected) throw new Error('YouTube Onesie player response is missing');
  const parameters = youtubeProtoFields(youtubeProtoValue(selected.header, 4, 2));
  const counter = youtubeProtoValue(parameters, 5, 2, false);
  const authentication = youtubeProtoValue(parameters, 4, 2, false);
  if (Boolean(counter) !== Boolean(authentication)) throw new Error('YouTube Onesie crypto parameters are incomplete');
  let plaintext = counter ? await youtubeOnesieDecrypt(selected.bytes, clientKey, counter, authentication) : selected.bytes;
  plaintext = await youtubeOnesieGunzip(plaintext);
  const response = youtubeProtoFields(plaintext);
  if (youtubeProtoValue(response, 1, 0) !== 1 || youtubeProtoValue(response, 2, 0) !== 200) {
    throw new Error('YouTube Onesie inner request failed');
  }
  // Only player JSON escapes this anonymous protocol helper; inner response headers are never exposed.
  try { return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(youtubeProtoValue(response, 4, 2))); }
  catch (_) { throw new Error('YouTube Onesie player returned invalid JSON'); }
}

async function youtubeOnesieConfiguration(request) {
  const configurationResponse = await request('https://www.youtube.com/tv_config?action_get_config=true&client=lb4&theme=cl', {
    headers: { 'User-Agent': YOUTUBE_ONESIE_CONFIGURATION_USER_AGENT, Referer: 'https://www.youtube.com/tv', Accept: '*/*' },
  });
  const body = String(configurationResponse.body || '');
  if (!body.startsWith(')]}') || !body.includes('\n')) throw new Error('YouTube Onesie configuration is invalid');
  let hot;
  let apiKey;
  try {
    const configuration = JSON.parse(body.slice(body.indexOf('\n') + 1));
    hot = Object.values(configuration.webPlayerContextConfig || {}).map(value => value?.onesieHotConfig).find(Boolean);
    apiKey = /"INNERTUBE_API_KEY"\s*:\s*"([a-zA-Z0-9_-]{1,128})"/.exec(body)?.[1];
  } catch (_) { throw new Error('YouTube Onesie configuration is invalid'); }
  if (!hot || typeof hot.baseUrl !== 'string' || !hot.baseUrl.startsWith('/') || hot.baseUrl.startsWith('//')) {
    throw new Error('YouTube Onesie configuration endpoint is invalid');
  }
  const clientKey = youtubeBase64Bytes(hot.clientKey);
  const encryptedClientKey = youtubeBase64Bytes(hot.encryptedClientKey);
  const ustreamerConfiguration = youtubeBase64Bytes(hot.onesieUstreamerConfig);
  if (clientKey.length !== 32 || !encryptedClientKey.length || !ustreamerConfiguration.length) throw new Error('YouTube Onesie configuration keys are invalid');
  const redirectResponse = await request(YOUTUBE_ONESIE_INITIALIZATION_URL, {
    headers: { 'User-Agent': YOUTUBE_ONESIE_USER_AGENT, Accept: '*/*' },
  });
  const redirect = new URL(youtubeOnesieEndpoint(String(redirectResponse.body || '').trim()));
  if (redirect.pathname !== '/initplayback') throw new Error('YouTube Onesie initialization endpoint is invalid');
  const endpoint = new URL(hot.baseUrl, redirect.origin);
  if (endpoint.origin !== redirect.origin) throw new Error('YouTube Onesie endpoint changed origin');
  const lifetime = Number(hot.keyExpiresInSeconds);
  return { clientKey, encryptedClientKey, ustreamerConfiguration, endpoint: youtubeOnesieEndpoint(endpoint.href),
    innerUrl: YOUTUBE_ONESIE_INNER_URL + (apiKey ? '?key=' + encodeURIComponent(apiKey) : ''),
    expiresAt: Date.now() + (Number.isFinite(lifetime) && lifetime > 0 ? lifetime * 1000 : 300000) };
}

async function youtubeOnesiePlayer(videoIdentifier, configuration, visitorData, hotConfiguration, request) {
  if (Date.now() >= hotConfiguration.expiresAt) throw new Error('YouTube Onesie configuration expired');
  if (configuration.skipEncryption && configuration.useWebsiteSession) {
    throw new Error('YouTube Onesie client does not support authenticated encryption');
  }
  let proof;
  if (configuration.playerProof) {
    const state = hotConfiguration.proofState ||= {};
    try { proof = await youtubeAndroidPlayerProof(request, state); }
    catch (error) {
      if (error?.youtube_cancelled || error?.name === 'AbortError' || error?.name === 'CancellationException') throw error;
      // A failed optional proof must not remove the existing tokenless playback candidate.
    }
    visitorData = proof?.visitorData || state.androidVisitor || visitorData;
  }
  let television;
  if (configuration.client.clientName === 'TVHTML5') {
    hotConfiguration.televisionContext ||= youtubeOnesieTelevisionContext(request);
    try { television = await hotConfiguration.televisionContext; }
    catch (error) { hotConfiguration.televisionContext = undefined; throw error; }
    hotConfiguration.televisionPlayerPath = television.playerPath;
    if (!television.context || (television.playerPath && !television.signatureTimestamp)) {
      hotConfiguration.televisionContext = undefined;
    }
  }
  const playerContext = television?.context ? JSON.parse(JSON.stringify(television.context)) :
    { client: { ...configuration.client, ...(visitorData && configuration.visitorBody !== false ? { visitorData } : {}) } };
  playerContext.client.hl = 'en';
  const playerVisitor = playerContext.client.visitorData;
  const signatureTimestamp = television?.signatureTimestamp || (!television?.playerPath ? configuration.signatureTimestamp : undefined);
  if (television?.apiKey) hotConfiguration = { ...hotConfiguration, innerUrl: YOUTUBE_ONESIE_INNER_URL + '?key=' + encodeURIComponent(television.apiKey) };
  const body = JSON.stringify({ context: playerContext, videoId: videoIdentifier, contentCheckOk: true, racyCheckOk: true,
    ...(proof ? { serviceIntegrityDimensions: { poToken: proof.poToken } } : {}),
    ...(configuration.parameters ? { params: configuration.parameters } : {}),
    playbackContext: { contentPlaybackContext: { html5Preference: 'HTML5_PREF_WANTS',
      ...(Number.isSafeInteger(signatureTimestamp) && signatureTimestamp > 0 ? { signatureTimestamp } : {}) } } });
  const headers = { 'Content-Type': 'application/json', 'User-Agent': configuration.userAgent,
    Origin: 'https://' + (configuration.host || 'www.youtube.com'),
    ...(configuration.headerIdentifier ? { 'X-Youtube-Client-Name': String(configuration.headerIdentifier),
      'X-Youtube-Client-Version': configuration.client.clientVersion } : {}),
    ...(playerVisitor ? { 'X-Goog-Visitor-Id': playerVisitor } : {}) };
  const endpoint = new URL(hotConfiguration.endpoint);
  endpoint.searchParams.set('id', Array.from(youtubeBase64Bytes(videoIdentifier), value => value.toString(16).padStart(2, '0')).join(''));
  for (const [name, value] of Object.entries({ opr: '1', por: '1', rn: '1',
    ...(configuration.skipEncryption ? { onem: '1', pvi: '134,133,160', pai: '139,140' } : {}) })) endpoint.searchParams.set(name, value);
  const requestHeaders = { 'Content-Type': configuration.skipEncryption ? 'application/x-protobuf' : 'text/plain',
    'User-Agent': configuration.userAgent, Referer: 'https://www.youtube.com/', Accept: '*/*' };
  if (configuration.useWebsiteSession) {
    if (configuration.skipEncryption) throw new Error('YouTube Onesie client does not support authenticated encryption');
    const response = await request(youtubeOnesieEndpoint(endpoint.href), {
      method: 'POST', useWebsiteSession: true, response_type: 'text', contentType: 'text/plain', headers: requestHeaders,
      binary_envelope: youtubeOnesieAuthenticatedEnvelope(configuration, hotConfiguration, body, headers),
    });
    try { return JSON.parse(String(response.body || '')); }
    catch (_) { throw new Error('YouTube Onesie player returned invalid JSON'); }
  }
  const innerRequest = youtubeBytes(youtubeProtoField(1, hotConfiguration.innerUrl || YOUTUBE_ONESIE_INNER_URL),
    ...Object.entries(headers).map(([name, value]) => youtubeProtoField(2,
      youtubeBytes(youtubeProtoField(1, name), youtubeProtoField(2, value)))),
    youtubeProtoField(3, body), youtubeProtoField(4, true), youtubeProtoField(6, true));
  const encrypted = configuration.skipEncryption ? null : await youtubeOnesieEncrypt(innerRequest, hotConfiguration.clientKey);
  const innertubeRequest = youtubeBytes(...(encrypted ? [youtubeProtoField(2, encrypted.ciphertext),
    youtubeProtoField(6, encrypted.counter), youtubeProtoField(7, encrypted.authentication)] : [youtubeProtoField(16, innerRequest), youtubeProtoField(13, true)]),
    youtubeProtoField(5, hotConfiguration.encryptedClientKey), youtubeProtoField(10, true),
    youtubeProtoField(14, configuration.skipEncryption === true), youtubeProtoField(17, true));
  const payload = youtubeBytes(youtubeProtoField(3, innertubeRequest), youtubeProtoField(4, hotConfiguration.ustreamerConfiguration),
    youtubeProtoField(10, youtubeProtoField(1, youtubeProtoField(17, configuration.client.clientVersion))));
  const response = await request(youtubeOnesieEndpoint(endpoint.href), {
    method: 'POST', body: youtubeBytesBase64(payload), body_encoding: 'base64', response_type: 'base64',
    contentType: configuration.skipEncryption ? 'application/x-protobuf' : 'text/plain',
    headers: requestHeaders,
  });
  const player = await youtubeOnesieResponse(youtubeBase64Bytes(response.body), hotConfiguration.clientKey);
  if (proof && ['LOGIN_REQUIRED', 'UNPLAYABLE'].includes(player?.playabilityStatus?.status)) {
    hotConfiguration.proofState.androidProof = undefined;
    hotConfiguration.proofState.androidVisitor = undefined;
    if (!configuration.proofRetried) return youtubeOnesiePlayer(videoIdentifier,
      { ...configuration, proofRetried: true }, visitorData, hotConfiguration, request);
  }
  return player;
}

async function youtubeOnesieTelevisionContext(request, options = {}) {
  const result = {};
  let page = '';
  const keepCancellation = error => {
    if (error?.youtube_cancelled || error?.name === 'AbortError' || error?.name === 'CancellationException') throw error;
  };
  try {
    const response = await request(options.url || 'https://www.youtube.com/tv', {
      headers: { 'User-Agent': options.userAgent || YOUTUBE_TELEVISION_USER_AGENT, ...(options.headers || {}) },
    });
    if (response.ok === false) throw new Error('YouTube public TV page is unavailable');
    page = String(response.body || '');
    result.context = youtubeOnesieTelevisionPageContext(page);
    const playerConfigurations = youtubePageObject(page, 'WEB_PLAYER_CONTEXT_CONFIGS');
    const flags = playerConfigurations?.WEB_PLAYER_CONTEXT_CONFIG_ID_EMBEDDED_PLAYER?.encryptedHostFlags ||
      result.context?.thirdParty?.embeddedPlayerContext?.embeddedPlayerEncryptedContext;
    if (typeof flags === 'string' && flags.length <= 65536) result.encryptedHostFlags = flags;
    result.apiKey = /"INNERTUBE_API_KEY"\s*:\s*"([a-zA-Z0-9_-]{1,128})"/.exec(page)?.[1];
  } catch (error) { keepCancellation(error); }
  const playerPath = /\/s\/player\/[a-zA-Z0-9_-]+\/[a-zA-Z0-9_/.-]*base\.js/.exec(page.replace(/\\\//g, '/'))?.[0];
  if (playerPath && !playerPath.includes('..')) result.playerPath = playerPath;
  try {
    const cached = await youtubePlayerCache();
    const cachedConfiguration = youtubePublicPlayerConfiguration(cached);
    if (cachedConfiguration && (!result.playerPath || result.playerPath === cachedConfiguration.playerPath)) {
      result.playerPath = cachedConfiguration.playerPath;
      result.signatureTimestamp = cachedConfiguration.signatureTimestamp;
    } else if (result.playerPath) {
      const source = await youtubePlayerSource('https://www.youtube.com' + result.playerPath, request);
      const fresh = { playerPath: result.playerPath, source, createdAt: Date.now() };
      result.signatureTimestamp = youtubePublicPlayerConfiguration(fresh)?.signatureTimestamp;
      if (result.signatureTimestamp) await youtubePlayerCache(fresh);
    }
  } catch (error) { keepCancellation(error); }
  return result;
}

function youtubeOnesieTelevisionPageContext(page) {
  const value = youtubePageObject(page, 'INNERTUBE_CONTEXT');
  return value?.client && typeof value.client.clientName === 'string' && value.client.clientName.trim() &&
    typeof value.client.clientVersion === 'string' && value.client.clientVersion.trim() ? value : undefined;
}

function youtubePageObject(page, name) {
  const marker = new RegExp('"' + name + '"\\s*:\\s*').exec(page);
  if (!marker) return undefined;
  const start = marker.index + marker[0].length;
  if (page[start] !== '{') return undefined;
  let depth = 0;
  let insideString = false;
  let escaped = false;
  for (let index = start; index < page.length; index += 1) {
    const character = page[index];
    if (insideString) {
      if (escaped) escaped = false;
      else if (character === '\\') escaped = true;
      else if (character === '"') insideString = false;
    } else if (character === '"') insideString = true;
    else if (character === '{') depth += 1;
    else if (character === '}' && --depth === 0) {
      try {
        return JSON.parse(page.slice(start, index + 1));
      } catch (_) { return undefined; }
    }
  }
  return undefined;
}

function youtubeOnesieEndpoint(value) {
  return youtubeHttpsUrl(value, 'Onesie endpoint');
}

function youtubeOnesieAuthenticatedEnvelope(configuration, hotConfiguration, body, headers) {
  const bytes = (number, value) => ({ number, bytes_base64: youtubeBytesBase64(
    typeof value === 'string' ? new TextEncoder().encode(value) : value) });
  const integer = (number, value) => ({ number, unsigned_integer: String(value) });
  return {
    credential_source_url: 'https://' + (configuration.host || 'www.youtube.com') + '/youtubei/v1/player?prettyPrint=false',
    plaintext_fields: [bytes(1, hotConfiguration.innerUrl || YOUTUBE_ONESIE_INNER_URL),
      { number: 2, session_headers: { headers, name_field: 1, value_field: 2 } }, bytes(3, body), integer(4, 1), integer(6, 1)],
    encryption: { key_base64: youtubeBytesBase64(hotConfiguration.clientKey.subarray(0, 16)),
      initialization_vector_base64: youtubeBytesBase64(crypto.getRandomValues(new Uint8Array(16))),
      authentication_key_base64: youtubeBytesBase64(hotConfiguration.clientKey.subarray(16)) },
    envelope_fields: [{ number: 3, message: [{ number: 2, generated: 'ciphertext' },
      bytes(5, hotConfiguration.encryptedClientKey), { number: 6, generated: 'initialization_vector' },
      { number: 7, generated: 'authentication_tag' }, integer(10, 1), integer(14, 0), integer(17, 1)] },
      bytes(4, hotConfiguration.ustreamerConfiguration),
      { number: 10, message: [{ number: 1, message: [bytes(17, configuration.client.clientVersion)] }] }],
    response: { framing: { header_type: 10, body_type: 11, error_types: [44] }, payload_type_field: 1, payload_type_value: 0,
      cryptography_field: 4, initialization_vector_field: 5, authentication_tag_field: 4, status_field: 2,
      headers_field: 3, body_field: 4, header_name_field: 1, header_value_field: 2,
      success_field: 1, success_value: 1, allow_gzip: true },
  };
}

function youtubePublicPlayerConfiguration(cached) {
  if (!cached || typeof cached.playerPath !== 'string' || cached.playerPath.includes('..') ||
      !/^\/s\/player\/[a-zA-Z0-9_-]+\/[a-zA-Z0-9_/.-]*base\.js$/.test(cached.playerPath) ||
      typeof cached.source !== 'string' || cached.source.length === 0 || cached.source.length > 8388608 ||
      !Number.isSafeInteger(cached.createdAt) || cached.createdAt > Date.now() || Date.now() - cached.createdAt >= 86400000) return null;
  const signatureTimestamp = Number(/(?:signatureTimestamp|sts)["']?\s*[:=]\s*(\d{5,10})(?=[,};\s])/.exec(cached.source)?.[1]);
  return Number.isSafeInteger(signatureTimestamp) && signatureTimestamp > 0
    ? { playerPath: cached.playerPath, signatureTimestamp } : null;
}

function youtubeVideoIdentifier(reference) {
  const value = String(reference || '').trim();
  if (/^[a-zA-Z0-9_-]{11}$/.test(value)) return value;
  let address;
  try { address = new URL(value); } catch (_) { throw new Error('YouTube input must be a video detail URL or identifier'); }
  if (address.protocol !== 'https:' || address.username || address.password || address.port ||
      !['youtube.com', 'www.youtube.com', 'm.youtube.com', 'youtu.be'].includes(address.hostname)) {
    throw new Error('YouTube input must use an HTTPS YouTube video URL');
  }
  const path = address.pathname.split('/').filter(Boolean);
  let identifier = '';
  if (address.hostname === 'youtu.be' && path.length === 1) identifier = path[0];
  else if (address.hostname !== 'youtu.be') {
    if (address.pathname === '/watch' && address.searchParams.getAll('v').length === 1) {
      identifier = address.searchParams.get('v');
    } else if (path.length === 2 && ['shorts', 'embed', 'live'].includes(path[0])) identifier = path[1];
  }
  if (!/^[a-zA-Z0-9_-]{11}$/.test(identifier)) throw new Error('YouTube input is missing a valid video identifier');
  return identifier;
}

// All website-specific decisions stay here. The native bridge only moves text chunks.
function youtubeWatchStream(videoIdentifier) {
  let body = '';
  let start = -1;
  let cursor = 0;
  let depth = 0;
  let insideString = false;
  let escaped = false;
  let player;
  let invalid = false;
  return {
    body: () => body,
    onChunk(chunk, response) {
      body += chunk;
      if (!response.ok) return false;
      if (!player && !invalid) {
        if (start < 0) {
          const marker = /(?:\bytInitialPlayerResponse|window\s*\[\s*["']ytInitialPlayerResponse["']\s*\])\s*=\s*/.exec(body);
          if (!marker) return true;
          start = marker.index + marker[0].length;
          cursor = start;
        }
        if (cursor === start && body[start] !== '{') {
          // An assignment or its whitespace may straddle transport chunks.
          if (!body.slice(start).trim()) { start = -1; return true; }
          invalid = true;
        }
        for (; !invalid && cursor < body.length; cursor += 1) {
          const character = body[cursor];
          if (insideString) {
            if (escaped) escaped = false;
            else if (character === '\\') escaped = true;
            else if (character === '"') insideString = false;
          } else if (character === '"') insideString = true;
          else if (character === '{') depth += 1;
          else if (character === '}' && --depth === 0) {
            try { player = JSON.parse(body.slice(start, cursor + 1)); }
            catch (_) { invalid = true; }
            break;
          }
        }
      }
      if (invalid) return true; // Preserve the ordinary parser's final error behavior.
      if (!player) return true;
      let valid = false;
      try { validatePlayer(player, videoIdentifier); valid = true; }
      catch (error) {
        if (error?.youtube_video_unavailable) return false;
        // Other rejected watches can still provide the later clients' public context.
      }
      const playerPath = /\/s\/player\/[a-zA-Z0-9_/.-]+\/base\.js/.exec(body.replace(/\\\//g, '/'))?.[0];
      if (valid) for (const manifestUrl of [player.streamingData?.hlsManifestUrl, player.streamingData?.dashManifestUrl]) {
        if (!manifestUrl) continue;
        let address;
        try { address = new URL(validatedMediaUrl(manifestUrl)); }
        catch (_) { /* Reject the candidate after collecting fallback context. */ }
        if (address) return youtubeManifestChallenges(address).length > 0 && (!playerPath || playerPath.includes('..'));
      }
      // Challenges and unsupported formats still need visitor, STS and player code context.
      const sessionContextReady = /"(?:STS|signatureTimestamp)"\s*:\s*\d{1,10}(?=[,}\s])/.test(body);
      return !(sessionContextReady && anonymousVisitorData(body, player) && playerPath && !playerPath.includes('..'));
    },
  };
}

function watchPlayerResponse(body) {
  // Mobile pages can first assign null and supply the real object later. Match
  // object assignments, including the APK's legacy player-config wrappers.
  const marker = /(?:\bytInitialPlayerResponse|\bytInitialPlayerConfig|\bytplayer\.config|window\s*\[\s*["']ytInitialPlayerResponse["']\s*\])\s*=\s*(?=\{)/.exec(body);
  if (!marker) throw new Error('YouTube page is missing a player response');
  const start = marker.index + marker[0].length;
  if (body[start] !== '{') throw new Error('YouTube player response is invalid');
  let depth = 0;
  let insideString = false;
  let escaped = false;
  for (let index = start; index < body.length; index += 1) {
    const character = body[index];
    if (insideString) {
      if (escaped) escaped = false;
      else if (character === '\\') escaped = true;
      else if (character === '"') insideString = false;
    } else if (character === '"') insideString = true;
    else if (character === '{') depth += 1;
    else if (character === '}') {
      depth -= 1;
      if (depth === 0) {
        try {
          const value = JSON.parse(body.slice(start, index + 1));
          return typeof value.args?.player_response === 'string' ? JSON.parse(value.args.player_response) : value.playerResponse || value;
        }
        catch (_) { throw new Error('YouTube player response is invalid JSON'); }
      }
    }
  }
  throw new Error('YouTube player response is incomplete');
}

function validatePlayer(player, videoIdentifier) {
  if (player?.videoDetails?.videoId && player.videoDetails.videoId !== videoIdentifier) {
    throw new Error('YouTube player returned a different video');
  }
  const status = player && player.playabilityStatus && player.playabilityStatus.status;
  if (status !== 'OK') {
    const unavailableMessage = youtubeUnavailableVideoMessage(player?.playabilityStatus);
    if (unavailableMessage) {
      const error = new Error(`YouTube: ${unavailableMessage}`);
      error.youtube_video_unavailable = true;
      throw error;
    }
    const kind = youtubePlayerFailureKind(player?.playabilityStatus);
    if (kind === 'verification') {
      const error = youtubeVerificationFailure();
      error.youtube_sign_in_verification = status === 'LOGIN_REQUIRED' &&
        /sign[ -]?in|log[ -]?in/i.test(youtubePlayabilityMessages(player.playabilityStatus).join(' '));
      throw error;
    }
    const reason = youtubePlayabilityMessages(player?.playabilityStatus).find(Boolean) || 'Video is unavailable';
    const error = new Error(`YouTube ${status || 'INVALID_RESPONSE'}: ${reason.slice(0, 512)}`);
    error.youtube_failure_kind = kind;
    throw error;
  }
  if (!player.videoDetails || player.videoDetails.videoId !== videoIdentifier) {
    throw new Error('YouTube player returned a different video');
  }
}

function youtubePlayabilityMessages(playability) {
  const renderer = playability?.errorScreen?.playerErrorMessageRenderer;
  return [renderer?.subreason, renderer?.reason, playability?.reason].map(value => {
    const text = typeof value === 'string' ? value : typeof value?.simpleText === 'string' ? value.simpleText :
      Array.isArray(value?.runs) ? value.runs.map(run => typeof run?.text === 'string' ? run.text : '').join('') : '';
    return text.replace(/\s+/g, ' ').trim().slice(0, 1000);
  });
}

function youtubePlayerFailureKind(playability) {
  const messages = youtubePlayabilityMessages(playability).filter(Boolean);
  const text = messages.join(' ');
  if (/not a (?:bot|robot)|unusual traffic|automated (?:queries|requests)|verify (?:that )?you(?:'re| are) human|too many requests/i.test(text)) return 'verification';
  if (/\b(?:po[ _-]?token|proof of origin|proof token)\b/i.test(text)) return 'proof';
  if (/\b(?:country|region|private|age[- ]restricted|confirm your age|verify your age|members[- ]only|purchased)\b|(?:not available|unavailable|not supported).*\b(?:app|client|device)\b|watch.*latest version/i.test(text)) return 'restriction';
  if (['UNPLAYABLE', 'ERROR'].includes(playability?.status) && messages.length && messages.every(message =>
    /^(?:video unavailable|(?:this )?video is (?:not available|unavailable))[.!]?$/i.test(message))) return 'unavailable';
  if (playability?.status === 'LOGIN_REQUIRED' && /sign[ -]?in|log[ -]?in/i.test(text)) return 'login';
  return 'playback';
}

function youtubeVerificationFailure() {
  const error = new Error('YouTube requires network verification. Please try again later or complete verification on YouTube.');
  error.youtube_failure_kind = 'verification';
  return error;
}

function youtubeFailureClientFamily(stage) {
  if (['player_first', 'session_WEB', 'watch', 'WEB_SAFARI', 'DESKTOP'].includes(stage)) return 'WEB';
  if (['HTML_MOBILE', 'MWEB', 'ONESIE_MWEB'].includes(stage)) return 'MWEB';
  if (/^(?:ONESIE_)?TV_/.test(stage)) return 'TV';
  if (/^(?:ONESIE_)?ANDROID/.test(stage) && stage !== 'ANDROID_VR') return 'ANDROID';
  return stage;
}

function youtubeUnavailableVideoMessage(playability) {
  // Explicit removal is final without cross-client confirmation. Other content
  // failures, account requirements and verification have separate fallback rules.
  if (!['ERROR', 'UNPLAYABLE'].includes(playability?.status)) return undefined;
  const messages = youtubePlayabilityMessages(playability);
  return messages.find(message =>
    /\bvideo (?:has been |was |is )?(?:removed|deleted)\b/i.test(message) ||
    /\bvideo\b.*\baccount\b.*\b(?:has been |was |is )(?:terminated|closed)\b/i.test(message) ||
    /\bvideo\b.*\b(?:no longer available|unavailable)\b.*\b(?:due to|because of) a copyright claim\b/i.test(message)
  )?.slice(0, 512);
}

function anonymousVisitorData(body, player) {
  const fromResponse = player && player.responseContext && player.responseContext.visitorData;
  if (typeof fromResponse === 'string' && fromResponse.length <= 4096) return fromResponse;
  const match = /"VISITOR_DATA"\s*:\s*("(?:[^"\\]|\\.)*")/.exec(body);
  if (!match) return '';
  try {
    const value = JSON.parse(match[1]);
    return typeof value === 'string' && value.length <= 4096 ? value : '';
  } catch (_) { return ''; }
}

function youtubeVerificationRedirect(response) {
  if (!response || Number(response.status) !== 302) return false;
  const location = response.location || Object.entries(response.headers || {})
    .find(([name]) => name.toLowerCase() === 'location')?.[1];
  let address;
  try { address = new URL(location); } catch (_) { return false; }
  return address.protocol === 'https:' && !address.username && !address.password && !address.port &&
    ['www.google.com', 'google.com'].includes(address.hostname) && address.pathname.startsWith('/sorry/');
}

function validatedMediaUrl(value) {
  return youtubeHttpsUrl(value, 'media URL');
}

function youtubeHttpsUrl(value, description) {
  let address;
  try { address = new URL(value); } catch (_) { throw new Error(`YouTube ${description} is invalid`); }
  if (address.protocol !== 'https:' || address.username || address.password) {
    throw new Error(`YouTube ${description} must use HTTPS without user information`);
  }
  return address.href;
}

function youtubeProgressiveFormats(streamingData) {
  // Muxed formats remain usable by older players and the download pipeline.
  return (Array.isArray(streamingData?.formats) ? streamingData.formats : []).filter(format =>
    format && !format.drmFamilies?.length && !format.drmTrackType &&
    /^video\/mp4\s*;/i.test(format.mimeType || '') &&
    /\b(?:avc1|av01|hev1|hvc1)\b/i.test(format.mimeType) && /\bmp4a\b/i.test(format.mimeType) &&
    (format.url || format.signatureCipher || format.cipher))
    .sort((first, second) => (Number(second.height) || 0) - (Number(first.height) || 0));
}

function youtubeSeparateFormats(streamingData, preferredHeight) {
  const formats = (Array.isArray(streamingData?.adaptiveFormats) ? streamingData.adaptiveFormats : [])
    .filter(format => format && !format.drmFamilies?.length && !format.drmTrackType &&
      (format.url || format.signatureCipher || format.cipher));
  // AVC + AAC use the existing device decoders. Never pair tracks from different client responses.
  const audio = formats.filter(format => /^audio\/mp4\s*;/i.test(format.mimeType || '') && /\bmp4a\b/i.test(format.mimeType))
    .sort((first, second) => Number(second.audioTrack?.audioIsDefault === true) - Number(first.audioTrack?.audioIsDefault === true) ||
      (Number(second.bitrate) || 0) - (Number(first.bitrate) || 0))[0];
  if (!audio) return [];
  const heightLimit = Number.isSafeInteger(preferredHeight) && preferredHeight > 0 ? preferredHeight : 720;
  return formats.filter(format => /^video\/mp4\s*;/i.test(format.mimeType || '') && /\bavc1\b/i.test(format.mimeType) &&
    !/\bmp4a\b/i.test(format.mimeType) && Number.isSafeInteger(format.height) && format.height > 0)
    .sort((first, second) => Number(second.height <= heightLimit) - Number(first.height <= heightLimit) ||
      (first.height <= heightLimit ? second.height - first.height : first.height - second.height))
    .slice(0, 3).map(format => ({...format, audioFormat: audio}));
}

function youtubeWebProofMediaUrl(url, proof) {
  if (!proof) return url;
  if (proof.refreshAt <= Date.now() || !/^[A-Za-z0-9_-]{17,8192}={0,2}$/.test(proof.mediaToken)) {
    throw new Error('YouTube web proof expired before media preparation');
  }
  const address = new URL(url);
  address.searchParams.set('pot', proof.mediaToken);
  return address.href;
}

async function youtubePrepareProgressive(format, context, request, deadline, capabilities = {}, log = () => {}, mediaProof) {
  const cipher = new URLSearchParams(format.signatureCipher || format.cipher || '');
  const address = new URL(validatedMediaUrl(format.url || cipher.get('url')));
  if (!format.url) {
    const parameter = cipher.get('sp') || 'signature';
    if (!/^[a-zA-Z0-9_.-]{1,128}$/.test(parameter)) throw new Error('YouTube signature parameter is invalid');
    const encrypted = cipher.get('s');
    const signature = encrypted ? await youtubePrepareSignature(encrypted, context, request, deadline, log)
      : cipher.get('sig') || cipher.get('signature');
    if (cipher.has('s') && !encrypted || !signature) throw new Error('YouTube signature is empty');
    address.searchParams.set(parameter, signature);
  }
  const prepared = await youtubePrepareManifest(youtubeWebProofMediaUrl(address.href, mediaProof), context,
    request, deadline, capabilities, log);
  // A deciphered string is not proof of a playable source. Rejected URLs must
  // fall through to the next format/client before committing the player to one.
  const streaming = typeof capabilities.requestStream === 'function';
  let receivedData = false;
  const response = await request(prepared, streaming ? {
    // Match ExoPlayer's initial GET. A bounded Range can succeed while playback gets 403.
    // Stop after one chunk, so probing cannot download the whole video.
    response_type: 'text', captureHttpFailure: true,
    onChunk(chunk, metadata) {
      if (!metadata?.ok || ![200, 206].includes(metadata.status)) return false;
      receivedData ||= Boolean(chunk);
      return !receivedData;
    },
  } : { response_type: 'base64', headers: { Range: 'bytes=0-0' } });
  if (!response?.ok || ![200, 206].includes(response.status) || !(streaming ? receivedData : response.body)) {
    throw new Error(`YouTube MP4 verification failed: HTTP ${Number(response?.status) || 0}`);
  }
  return prepared;
}

async function youtubePrepareSignature(challenge, context, request, deadline, log = () => {}) {
  if (typeof challenge !== 'string' || !/^[a-zA-Z0-9_.=-]{1,4096}$/.test(challenge)) {
    throw new Error('YouTube encrypted signature is invalid');
  }
  const playerPath = /\/s\/player\/[a-zA-Z0-9_/.-]+\/base\.js/.exec(context.replace(/\\\//g, '/'))?.[0];
  if (!playerPath || playerPath.includes('..')) throw new Error('YouTube player script is unavailable for this signature');
  const verify = async source => {
    const result = await youtubeTransformChallenge(source, undefined, challenge, deadline, 'signature');
    // The APK appends this escaped URL-helper value verbatim. URLSearchParams
    // encodes its input, so decode exactly once before setting the parameter.
    let transformed;
    try { transformed = typeof result === 'string' ? decodeURIComponent(result) : undefined; }
    catch (_) { throw new Error('YouTube signature encoding is invalid'); }
    if (typeof transformed !== 'string' || !/^[a-zA-Z0-9_.=+-]{1,4096}$/.test(transformed) ||
        transformed === challenge || transformed.includes('_w8_')) throw new Error('YouTube signature verification failed');
    return transformed;
  };
  const cached = await youtubePlayerCache();
  if (cached?.playerPath === playerPath && typeof cached.source === 'string' && cached.source.length > 0 &&
      cached.source.length <= 8388608 && Number.isSafeInteger(cached.createdAt) &&
      cached.createdAt <= Date.now() && Date.now() - cached.createdAt < 86400000) {
    try { return await verify(cached.source); }
    catch (error) {
      if (error?.youtube_cancelled || error?.name === 'AbortError' || error?.name === 'CancellationException' ||
          Date.now() >= deadline) throw error;
      // Refresh a stale/damaged public player once, as for n transformations.
    }
  }
  log('youtube:signature_source_start');
  const source = await youtubePlayerSource('https://www.youtube.com' + playerPath, request);
  const transformed = await verify(source);
  await youtubePlayerCache({ playerPath, source, createdAt: Date.now() });
  return transformed;
}

async function youtubePrepareManifest(manifestUrl, watchBody, request, deadline, capabilities = {}, log = () => {}, prepared) {
  const address = new URL(manifestUrl);
  const challenges = youtubeManifestChallenges(address);
  if (!challenges.length) return manifestUrl;
  const playerPath = /\/s\/player\/[a-zA-Z0-9_/.-]+\/base\.js/.exec(watchBody.replace(/\\\//g, '/'))?.[0];
  if (!playerPath || playerPath.includes('..')) throw new Error('YouTube player script is unavailable for this media address');
  const entries = youtubeTransformationCache(capabilities, playerPath);
  const transformations = new Map();
  for (const challenge of challenges) {
    let transformed = entries.find(entry => entry.challenge === challenge)?.transformed;
    if (transformed) {
      log('youtube:address_cache_hit');
    } else {
      const startedAt = Date.now();
      const verify = async source => {
        const value = await youtubeTransformChallenge(source, youtubePlayerUrlHelper(source), challenge, deadline);
        if (!youtubeValidTransformation(challenge, value)) throw new Error('YouTube media address verification failed');
        return value;
      };
      const cached = prepared?.cached || await youtubePlayerCache();
      if (cached?.playerPath === playerPath && typeof cached.source === 'string' &&
          cached.source.length > 0 && cached.source.length <= 8388608 &&
          Number.isSafeInteger(cached.createdAt) && cached.createdAt <= Date.now() && Date.now() - cached.createdAt < 86400000) {
        try {
          transformed = prepared
            ? await prepared.sandbox.transform(challenge) : await verify(cached.source);
          if (!youtubeValidTransformation(challenge, transformed)) {
            transformed = undefined;
            throw new Error('YouTube media address verification failed');
          }
          log('youtube:player_source_cache_hit');
        } catch (_) { /* A stale or damaged cached player gets one fresh download. */ }
      }
      if (!transformed) {
        log('youtube:player_source_start');
        const playerSource = await youtubePlayerSource('https://www.youtube.com' + playerPath, request);
        log(`youtube:player_source_ready elapsed_ms=${Date.now() - startedAt}`);
        transformed = await verify(playerSource);
        await youtubePlayerCache({ playerPath, source: playerSource, createdAt: Date.now() });
      }
      // Native preferences hold only the bounded public-player transformation,
      // never account identity, signed media URLs or multi-megabyte source.
      entries.push({ challenge, transformed, createdAt: Date.now() });
      try {
        capabilities.writePersistentValue?.('youtube:n-transform:v1', JSON.stringify({ playerPath, entries: entries.slice(-32) }));
      } catch (_) { /* Optional cache failure must not prevent playback. */ }
      log(`youtube:address_ready elapsed_ms=${Date.now() - startedAt}`);
    }
    transformations.set(challenge, transformed);
    prepared = undefined;
  }
  address.pathname = address.pathname.replace(/\/n\/([^/]+)(?=\/|$)/,
    (_, challenge) => '/n/' + transformations.get(challenge));
  if (address.searchParams.has('n')) {
    address.search = new URLSearchParams([...address.searchParams].map(([name, value]) =>
      [name, name === 'n' ? transformations.get(value) : value])).toString();
  }
  return address.href;
}

function youtubeManifestChallenges(address) {
  const pathChallenge = /\/n\/([^/]+)(?:\/|$)/.exec(address.pathname)?.[1];
  return [...new Set([...(pathChallenge ? [pathChallenge] : []), ...address.searchParams.getAll('n')])];
}

async function youtubePlayerCache(value) {
  // One public, versioned script in the browser's async disk store. Avoid copying
  // megabytes through the synchronous native preferences bridge on every play.
  if (typeof indexedDB === 'undefined') return null;
  return new Promise(resolve => {
    let database;
    let completed = false;
    const finish = result => {
      if (completed) return;
      completed = true;
      clearTimeout(timeoutIdentifier);
      database?.close();
      resolve(result);
    };
    const timeoutIdentifier = setTimeout(() => finish(null), 500);
    try {
      const opening = indexedDB.open('youtube-public-player-v1', 1);
      opening.onupgradeneeded = () => opening.result.createObjectStore('player');
      opening.onerror = opening.onblocked = () => finish(null);
      opening.onsuccess = () => {
        database = opening.result;
        if (completed) { database.close(); return; }
        try {
          const transaction = database.transaction('player', value ? 'readwrite' : 'readonly');
          const store = transaction.objectStore('player');
          const operation = value ? store.put(value, 'current') : store.get('current');
          transaction.oncomplete = () => finish(value ? null : operation.result || null);
          transaction.onerror = transaction.onabort = () => finish(null);
        } catch (_) { finish(null); }
      };
    } catch (_) { finish(null); }
  });
}

function youtubeValidTransformation(challenge, transformed) {
  return typeof challenge === 'string' && /^[a-zA-Z0-9_-]{1,256}$/.test(challenge) &&
    typeof transformed === 'string' && /^[a-zA-Z0-9_-]{1,256}$/.test(transformed) &&
    transformed !== challenge && !transformed.includes('_w8_');
}

function youtubeTransformationCache(capabilities, playerPath) {
  try {
    const serialized = capabilities.readPersistentValue?.('youtube:n-transform:v1');
    if (typeof serialized !== 'string' || serialized.length > 32768) return [];
    const cached = JSON.parse(serialized);
    if (cached?.playerPath !== playerPath || !Array.isArray(cached.entries) || cached.entries.length > 32) return [];
    const now = Date.now();
    return cached.entries.filter(entry => entry && youtubeValidTransformation(entry.challenge, entry.transformed) &&
      Number.isSafeInteger(entry.createdAt) && entry.createdAt <= now && now - entry.createdAt < 21600000);
  } catch (_) { return []; }
}

async function youtubePlayerSource(url, request) {
  // The public player exceeds the bridge's per-response limit. Keep that limit
  // intact and assemble bounded byte ranges without sending any account session.
  const chunkSize = 1048576;
  const maximumBytes = 8388608;
  let total;
  const readRange = async (offset, end) => {
    const response = await request(url, {
      response_type: 'base64', headers: { Range: `bytes=${offset}-${end - 1}` },
    });
    let bytes;
    try {
      const binary = atob(response.body);
      bytes = new Uint8Array(binary.length);
      for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
    }
    catch (_) { throw new Error('YouTube player script returned invalid bytes'); }
    if (response.status === 200 && offset === 0 && bytes.length > 0 && bytes.length <= maximumBytes && total === undefined) {
      total = bytes.length;
      return bytes;
    }
    const contentRange = Object.entries(response.headers || {}).find(([name]) => name.toLowerCase() === 'content-range')?.[1];
    const range = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(String(contentRange || ''));
    if (response.status !== 206 || !range || Number(range[1]) !== offset ||
        Number(range[2]) + 1 !== offset + bytes.length || bytes.length === 0 || offset + bytes.length > end ||
        Number(range[3]) > maximumBytes || Number(range[3]) < offset + bytes.length ||
        (total !== undefined && total !== Number(range[3]))) {
      throw new Error('YouTube player script returned an invalid byte range');
    }
    total = Number(range[3]);
    return bytes;
  };
  const first = await readRange(0, chunkSize);
  const source = new Uint8Array(total);
  source.set(first);
  let nextOffset = first.length;
  // Two workers overlap the remaining network/bridge transfers while keeping
  // allocation and request counts bounded. Short responses stay in their range.
  const worker = async () => {
    while (nextOffset < total) {
      let offset = nextOffset;
      const end = offset + chunkSize;
      nextOffset = end;
      while (offset < Math.min(end, total)) {
        const bytes = await readRange(offset, end);
        source.set(bytes, offset);
        offset += bytes.length;
      }
    }
  };
  await Promise.all([worker(), worker()]);
  return new TextDecoder().decode(source);
}

function youtubePlayerUrlHelper(source) {
  // Find the player's URL helper from its signature URL constructor. This also
  // handles newer player functions with default arguments (unlike parameter-count matching).
  const match = /\b([a-zA-Z_$][\w$]*)\s*=\s*new\s+(g\.[a-zA-Z_$][\w$]*)\(\1,\s*(?:!0|true)\);\s*\1\.set\(["']alr["'],["']yes["']\)/.exec(source);
  if (!match || !source.includes('})(_yt_player);')) throw new Error('YouTube player URL helper is unsupported');
  return match[2];
}

function youtubeSignatureExpression(source) {
  // The APK first calls the player's URL/signature wrapper, then falls back to
  // legacy direct decipher functions. Do not pin obfuscated symbols or player IDs.
  const wrapper = /\b([a-zA-Z_$][\w$]*)\s*=\s*function\s*\([^()]{1,256}\)\s*\{[^{}]{0,600}\bnew\s+g\.[a-zA-Z_$][\w$]*\([^;]{1,200},\s*(?:!0|true)\)[^{}]{0,400}\.set\(["']alr["'],["']yes["']\)/.exec(source);
  if (wrapper) return `${wrapper[1]}('https://www.youtube.com/videoplayback','signature',challenge).get('signature')`;
  const constant = /\b([a-zA-Z_$][\w$]*)&&\(\1=([a-zA-Z_$][\w$]*)\((\d+),decodeURIComponent\(\1\)\)/.exec(source);
  if (constant) return `${constant[2]}(${constant[3]},challenge)`;
  const direct = /\b([a-zA-Z_$][\w$]*)&&\(\1=([a-zA-Z_$][\w$]*)\(decodeURIComponent\(\1\)\)/.exec(source) ||
    /\b([a-zA-Z_$][\w$]*)=([a-zA-Z_$][\w$]*)\(decodeURIComponent\([a-zA-Z_$][\w$]*\.s\)\)/.exec(source);
  if (direct) return `${direct[2]}(challenge)`;
  const split = /\b([a-zA-Z_$][\w$]*)\s*=\s*function\(\s*([a-zA-Z_$][\w$]*)\s*\)\s*\{\s*\2\s*=\s*\2\.split\(\s*["']["']\s*\)/.exec(source);
  if (split) return `${split[1]}(challenge)`;
  throw new Error('YouTube signature function is unsupported');
}

async function youtubeTransformChallenge(source, helper, challenge, deadline, operation = 'n') {
  const sandbox = youtubePrepareChallenge(source, helper, deadline, operation);
  try { return await sandbox.transform(challenge); }
  finally { sandbox.dispose(); }
}

function youtubePrepareChallenge(source, helper, deadline, operation = 'n') {
  if (typeof document === 'undefined') throw new Error('YouTube media address verification requires the app browser');
  if (!source.includes('})(_yt_player);')) throw new Error('YouTube player export is unsupported');
  const expression = operation === 'signature' ? youtubeSignatureExpression(source)
    : `(new ${helper}('https://www.youtube.com/videoplayback?n='+encodeURIComponent(challenge),true)).get('n')`;
  const frame = document.createElement('iframe');
  frame.hidden = true;
  frame.setAttribute('sandbox', 'allow-scripts');
  const channel = 'youtube-address-' + Math.random().toString(36).slice(2);
  let readyResolve;
  let readyReject;
  let resultResolve;
  let resultReject;
  let failure;
  let disposed = false;
  let used = false;
  let timeoutIdentifier;
  const ready = new Promise((resolve, reject) => { readyResolve = resolve; readyReject = reject; });
  // Initialization can fail while the API is pending; observe it without changing API error priority.
  ready.catch(() => {});
  const dispose = (error = new Error('YouTube media address verification disposed')) => {
    if (disposed) return;
    disposed = true;
    failure = error;
    clearTimeout(timeoutIdentifier);
    window.removeEventListener('message', listener);
    window.removeEventListener('pagehide', onPageHide);
    frame.remove();
    readyReject(error);
    resultReject?.(error);
  };
  const onPageHide = () => dispose();
  const listener = event => {
    if (event.source !== frame.contentWindow || event.data?.channel !== channel || disposed) return;
    if (event.data.failed) dispose(new Error('YouTube media address verification could not run'));
    else if (event.data.ready === true) readyResolve();
    else if (typeof event.data.result === 'string' && used) resultResolve?.(event.data.result);
  };
  try {
    window.addEventListener('message', listener);
    window.addEventListener('pagehide', onPageHide);
    timeoutIdentifier = setTimeout(() => dispose(new Error('YouTube media address verification timed out')),
      Math.max(1, Math.min(10000, deadline - Date.now())));
    const exported = source.replace('})(_yt_player);',
      `;window.__youtubeTransform=function(challenge){return ${expression};};})(_yt_player);`);
    // Opaque origin, no network, no native interface, no parent document or cookies.
    const code = `try { delete window.AndroidResolverBridge;
      if (typeof window.AndroidResolverBridge !== 'undefined') throw new Error('Native bridge present');
      Object.defineProperty(document,'cookie',{get:function(){return '';},set:function(){}});
      var parentBlocked=false;try{void parent.document;}catch(_){parentBlocked=true;}
      if (!parentBlocked) throw new Error('Parent accessible');
      (0,eval)(${JSON.stringify(exported)});
      window.addEventListener('message',function(event){
        if(event.source!==parent||event.data?.channel!==${JSON.stringify(channel)}||typeof event.data.challenge!=='string')return;
        try{parent.postMessage({channel:${JSON.stringify(channel)},result:window.__youtubeTransform(event.data.challenge)},'*');}
        catch(_){parent.postMessage({channel:${JSON.stringify(channel)},failed:true},'*');}
      });
      parent.postMessage({channel:${JSON.stringify(channel)},ready:true},'*');
    } catch (_) { parent.postMessage({channel:${JSON.stringify(channel)},failed:true},'*'); }`;
    frame.srcdoc = '<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; script-src \'unsafe-inline\' \'unsafe-eval\'"><script>' +
      code.replace(/</g, '\\u003c') + '</script>';
    document.body.appendChild(frame);
  } catch (error) { dispose(error); }
  return {
    async transform(challenge) {
      if (used) throw new Error('YouTube media address verification already used');
      used = true;
      await ready;
      if (failure) throw failure;
      return new Promise((resolve, reject) => {
        resultResolve = resolve;
        resultReject = reject;
        try { frame.contentWindow.postMessage({channel, challenge}, '*'); }
        catch (error) { dispose(error); }
      });
    },
    dispose,
  };
}

const YOUTUBE_USER_AGENT = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 15_7_3) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15';
const YOUTUBE_SESSION_CLIENT_VERSION = '2.20260114.08.00';
const YOUTUBE_SESSION_USER_AGENT = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/15.5 Safari/605.1.15,gzip(gfe)';
const YOUTUBE_MOBILE_USER_AGENT = 'Mozilla/5.0 (Linux;  Android 6.0; Nexus 5 Build/MRA58N) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/79.0.3945.116 Mobile Safari/537.36';
const YOUTUBE_VIRTUAL_REALITY_USER_AGENT = 'com.google.android.apps.youtube.vr.oculus/1.65.10 (Linux; U; Android 12L; eureka-user Build/SQ3A.220605.009.A1) gzip';
const YOUTUBE_VISION_USER_AGENT = 'com.google.visionos.youtube/1.02(RealityDevice14,1; U; CPU visionOS 25_6_0 like Mac OS X;)';
const YOUTUBE_TABLET_USER_AGENT = 'Mozilla/5.0 (iPad; CPU OS 16_7_10 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.6 Mobile/15E148 Safari/604.1,gzip(gfe)';
const YOUTUBE_TELEVISION_USER_AGENT = 'Mozilla/5.0 (ChromiumStylePlatform) Cobalt/Version';
const YOUTUBE_ONESIE_MAXIMUM_BYTES = 8388608;
const YOUTUBE_ONESIE_USER_AGENT = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/138.0.0.0 Safari/537.36';
const YOUTUBE_ONESIE_CONFIGURATION_USER_AGENT = 'Mozilla/5.0 (PlayStation; PlayStation 5/10.20; PlayStation 4) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/14.0 Safari/605.1.15';
const YOUTUBE_ONESIE_INITIALIZATION_URL = 'https://redirector.googlevideo.com/initplayback?source=youtube&oeis=1&c=TVHTML5&oad=3200&ovd=3200&oaad=3200&oavd=3200&ocs=700&oewis=1&oputc=1&ofpcc=1&msp=1&odepv=1&alr=yes&id=43620&cmo=sensitive_content=yes&cmo=td=c.youtube.com&sc=yes';
const YOUTUBE_ONESIE_INNER_URL = 'https://youtubei.googleapis.com/youtubei/v1/player';
const YOUTUBE_ANDROID_X86_USER_AGENT = 'com.google.android.youtube/20.51 (Linux; U; Android 14) gzip';
const YOUTUBE_EMBEDDED_REFERER = 'https://www.reddit.com/';

// Keep the APK's effective default order; additional/legacy profiles follow it.
// TV Onesie is an additional supported profile. Service proofs are acquired, never fabricated.
const YOUTUBE_PLAYER_CLIENTS = [
  { id: 'ANDROID_VR', headerIdentifier: 28, visitorHeader: true, userAgent: YOUTUBE_VIRTUAL_REALITY_USER_AGENT,
    client: { clientName: 'ANDROID_VR', clientVersion: '1.65.10', userAgent: YOUTUBE_VIRTUAL_REALITY_USER_AGENT,
      deviceMake: 'Oculus', deviceModel: 'Quest 3', androidSdkVersion: '32', osName: 'Android', osVersion: '12L' } },
  { id: 'TV_DOWNGRADED', headerIdentifier: 75, useWebsiteSession: true, userAgent: YOUTUBE_TELEVISION_USER_AGENT,
    client: { clientName: 'TVHTML5', clientVersion: '5.20260114', userAgent: YOUTUBE_TELEVISION_USER_AGENT } },
  { id: 'TV_API', headerIdentifier: 7, useWebsiteSession: true, userAgent: YOUTUBE_TELEVISION_USER_AGENT,
    client: { clientName: 'TVHTML5', clientVersion: '7.20260114.12.00', userAgent: YOUTUBE_TELEVISION_USER_AGENT } },
  { id: 'VISIONOS', headerIdentifier: 101, visitorHeader: true, userAgent: YOUTUBE_VISION_USER_AGENT,
    client: { clientName: 'VISIONOS', clientVersion: '1.02', userAgent: YOUTUBE_VISION_USER_AGENT,
      deviceMake: 'Apple', deviceModel: 'RealityDevice14,1', osName: 'visionOS', osVersion: '25.6.0.23O471', platform: 'MOBILE' } },
  { id: 'ONESIE_ANDROID_X86', onesie: true, skipEncryption: true, playerProof: true, host: 'm.youtube.com', headerIdentifier: 3,
    parameters: 'YAHIAQHwBAH4BAGiBhUBRjgLxeEsOtiCEU04oesIlhrQEA8%3D', userAgent: YOUTUBE_ANDROID_X86_USER_AGENT,
    client: { clientName: 'ANDROID', clientVersion: '20.51', userAgent: YOUTUBE_ANDROID_X86_USER_AGENT,
      osVersion: '14', osName: 'Android', deviceMake: 'Google', deviceModel: 'Android SDK built for x86', deviceCodename: 'ranchu;' } },
  { id: 'WEB_EMBEDDED', embedded: true, supportsWebsiteSession: true, visitorHeader: true, userAgent: YOUTUBE_MOBILE_USER_AGENT,
    client: { clientName: 'WEB_EMBEDDED_PLAYER', clientVersion: '2.20260303.05.00' } },
  { id: 'HTML_MOBILE', watch: true, supportsWebsiteSession: true, webProof: 'player', host: 'm.youtube.com', userAgent: YOUTUBE_TABLET_USER_AGENT },
  { id: 'MWEB', host: 'm.youtube.com', headerIdentifier: 2, visitorHeader: true, webProof: 'player',
    supportsWebsiteSession: true, userAgent: YOUTUBE_TABLET_USER_AGENT,
    client: { clientName: 'MWEB', clientVersion: '2.20260115.01.00', userAgent: YOUTUBE_TABLET_USER_AGENT } },
  { id: 'WEB_MUSIC_API', host: 'music.youtube.com', visitorBody: false, headerIdentifier: 67, webProof: 'standalone', supportsWebsiteSession: true, userAgent: YOUTUBE_MOBILE_USER_AGENT,
    client: { clientName: 'WEB_REMIX', clientVersion: '1.20260114.03.00' } },
  // The APK's default queue reaches embed/mobile/music before these supplemental
  // profiles. A slow shared Onesie bootstrap must not delay those default paths.
  { id: 'ONESIE_TV_API', onesie: true, headerIdentifier: 7, userAgent: YOUTUBE_TELEVISION_USER_AGENT,
    client: { clientName: 'TVHTML5', clientVersion: '7.20260114.12.00', userAgent: YOUTUBE_TELEVISION_USER_AGENT } },
  { id: 'ONESIE_TV_API_SESSION', onesie: true, useWebsiteSession: true, headerIdentifier: 7, userAgent: YOUTUBE_TELEVISION_USER_AGENT,
    client: { clientName: 'TVHTML5', clientVersion: '7.20260114.12.00', userAgent: YOUTUBE_TELEVISION_USER_AGENT } },
  { id: 'YOUTUBEAPI', legacy: true, userAgent: 'com.google.android.youtube/21.16.256 (Linux; U; Android 11)' },
  { id: 'TV_SIMPLY', headerIdentifier: 75, visitorHeader: true, webProof: 'standalone',
    userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/135.0.0.0 Safari/537.36',
    client: { clientName: 'TVHTML5_SIMPLY', clientVersion: '1.0',
      userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/135.0.0.0 Safari/537.36' } },
  { id: 'WEB_SAFARI', webProof: 'standalone', supportsWebsiteSession: true, userAgent: YOUTUBE_SESSION_USER_AGENT,
    client: { clientName: 'WEB', clientVersion: '2.20260114.08.00', userAgent: YOUTUBE_SESSION_USER_AGENT } },
  { id: 'ANDROID_API', host: 'm.youtube.com', headerIdentifier: 3,
    userAgent: 'com.google.android.youtube/21.02.35 (Linux; U;  Android 11) gzip',
    client: { clientName: 'ANDROID', clientVersion: '21.02.35', osVersion: '11', osName: 'Android',
      userAgent: 'com.google.android.youtube/21.02.35 (Linux; U;  Android 11) gzip' } },
  // These supplemental profiles include APK-deprecated entries. They remain last-resort candidates;
  // a deprecated flag alone does not demonstrate that a service rejects a client.
  { id: 'ONESIE_MWEB', onesie: true, host: 'm.youtube.com', visitorHeader: true, webProof: 'player',
    supportsWebsiteSession: true, userAgent: YOUTUBE_TABLET_USER_AGENT,
    client: { clientName: 'MWEB', clientVersion: '2.20260115.01.00', userAgent: YOUTUBE_TABLET_USER_AGENT } },
  // Use the reference's Android 11 compatibility profile (jr7 also selects it on SDK > 34).
  { id: 'ANDROID_CREATOR', host: 'm.youtube.com',
    userAgent: 'com.google.android.apps.youtube.creator/24.30.100 (Linux; U; Android 11) gzip',
    client: { clientName: 'ANDROID_CREATOR', clientVersion: '24.30.100', androidSdkVersion: 30, osName: 'Android', osVersion: '11',
      userAgent: 'com.google.android.apps.youtube.creator/24.30.100 (Linux; U; Android 11) gzip' } },
  { id: 'IOS_API', host: 'm.youtube.com', headerIdentifier: 5, visitorHeader: true, webProof: 'standalone',
    userAgent: 'com.google.ios.youtube/21.02.3 (iPhone16,2; U; CPU iOS 18_3_2 like Mac OS X;)',
    client: { clientName: 'IOS', clientVersion: '21.02.3', deviceMake: 'Apple', deviceModel: 'iPhone16,2', osName: 'iPhone',
      osVersion: '18.3.2.22D82', userAgent: 'com.google.ios.youtube/21.02.3 (iPhone16,2; U; CPU iOS 18_3_2 like Mac OS X;)' } },
  { id: 'ANDROID_MUSIC_API', host: 'music.youtube.com', webProof: 'standalone',
    userAgent: 'com.google.android.apps.youtube.music/7.11.50 (Linux; U; Android 11) gzip',
    client: { clientName: 'ANDROID_MUSIC', clientVersion: '7.11.50', androidSdkVersion: 30, osName: 'Android', osVersion: '11',
      userAgent: 'com.google.android.apps.youtube.music/7.11.50 (Linux; U; Android 11) gzip' } },
  { id: 'DESKTOP', headerIdentifier: 1, webProof: 'standalone', userAgent: YOUTUBE_MOBILE_USER_AGENT,
    client: { clientName: 'WEB', clientVersion: '2.20260114.08.00', platform: 'DESKTOP' } },
  { id: 'TV_EMBEDDED', useWebsiteSession: true, userAgent: YOUTUBE_MOBILE_USER_AGENT,
    client: { clientName: 'TVHTML5_SIMPLY_EMBEDDED_PLAYER', clientVersion: '2.0' } },
  { id: 'WEB_CREATOR', webProof: 'standalone', userAgent: YOUTUBE_MOBILE_USER_AGENT,
    client: { clientName: 'WEB_CREATOR', clientVersion: '1.20260114.05.00' } },
  { id: 'ANDROID_TESTSUITE', userAgent: 'com.google.android.youtube/1.9 (Linux; U; Android 11) gzip',
    client: { clientName: 'ANDROID_TESTSUITE', clientVersion: '1.9', androidSdkVersion: '30', osName: 'Android', osVersion: '11',
      userAgent: 'com.google.android.youtube/1.9 (Linux; U; Android 11) gzip' } },
  { id: 'ANDROID_PRODUCER', userAgent: 'com.google.android.apps.youtube.producer/0.111.1 (Linux; U; Android 11) gzip',
    client: { clientName: 'ANDROID_PRODUCER', clientVersion: '0.111.1', androidSdkVersion: '30', osName: 'Android', osVersion: '11',
      userAgent: 'com.google.android.apps.youtube.producer/0.111.1 (Linux; U; Android 11) gzip' } },
  { id: 'IOS_MUSIC', userAgent: 'com.google.ios.youtubemusic/7.08.2 (iPhone16,2; U; CPU iOS 17_5_1 like Mac OS X;)',
    client: { clientName: 'IOS_MUSIC', clientVersion: '7.08.2', deviceMake: 'Apple', deviceModel: 'iPhone16,2', osName: 'iPhone',
      osVersion: '18.3.2.22D82', userAgent: 'com.google.ios.youtubemusic/7.08.2 (iPhone16,2; U; CPU iOS 17_5_1 like Mac OS X;)' } },
  { id: 'IOS_CREATOR', userAgent: 'com.google.ios.ytcreator/24.30.100iPhone16,2; U; CPU iOS 17_5_1 like Mac OS X;)',
    client: { clientName: 'IOS_CREATOR', clientVersion: '24.30.100', deviceMake: 'Apple', deviceModel: 'iPhone16,2', osName: 'iPhone',
      osVersion: '18.3.2.22D82', userAgent: 'com.google.ios.ytcreator/24.30.100iPhone16,2; U; CPU iOS 17_5_1 like Mac OS X;)' } },
  { id: 'MEDIACONNECT', userAgent: YOUTUBE_MOBILE_USER_AGENT,
    client: { clientName: 'MEDIA_CONNECT_FRONTEND', clientVersion: '0.1' } },
  { id: 'YOUTUBEWEB_EMBED_PLAYER', host: 'm.youtube.com', userAgent: YOUTUBE_MOBILE_USER_AGENT,
    client: { clientName: 'ANDROID_EMBEDDED_PLAYER', clientVersion: '19.28.35' } },
];

// Public, anonymous client bootstrap from the supplied reference APK (not a saved account).
// Its opaque request may expire upstream; an empty/rejected response falls through to other candidates.
const YOUTUBE_ANDROID_PROOF_CONFIGURATION = {"url":"https://deviceintegritytokens-pa.googleapis.com/v1/getPoIntegrityToken?alt=proto&key=AIzaSyBtL0AK6Hzgr69rQyeyhi-V1lmtsPGZd1M","key":"PKl+hEqGmvjv6FtOyvP34w==","packageSignature":"PXoSIwGao52eoONDarfAiWv7T7Z59N5f58I/MmyPmUo=","body":"CAES6IsCQ2daU1dSWk5CMWdTdDhnQkNnYVJmYWtrQzlMU0VGc0FBRU9aRGRXT05UZ2ZBSWxBMWM5OHZLcENBQkxiMmhOYy1XS1NBUkNOcVRrLVk4LVBBRjVfaU55T05DRUVBY0UzQjc4Vm1TRzFBTy1Fc0YxYmpkQzJBb3paaWtMdnNlNllBZEItQS1ubFNWWHFBZmdoQTNOUHpPdloyZ2VTQndHeXBSN0VmcDcyNnN4aVBTTDEyd09vWHlRMmxELU9wN1ZkQms4WldvVks0QXNZMWt0TF9ZYWNnRThjUXlQYUI0UkMyWjBKWW42ZjZIdDI2anlhLTRfTWUxbGpab1o0YW1WN29BYUd3WE40NmpWS2xPYl9EelM4aGxDOVAzOTdmWEpiRWNId2JpZnhjNzd3SWppRkVWdjVqUHZVa2FQYzlEaXJfYVQyNURLRGhUdk1tV2psYnp2REs5RkROY250S1IxdUhqUzF2R3JjcEdEaEtaSllOM3hYQXhUS2MtLTh3MkVLSjJ6RHNnN1d6TGhBanF0MGRNWlYySnhYVy1lM2NTSmNXMW16TlJ4ZVM4T0pNcVhUemRsSnJTMEJ6VUxfbGp2R0dZVlBEYTZnZWR6dVJQOG4ybzJkY1pIOW5ncEZiUkNEZ0Nsclp3NWY1dk1CS2NjeGFreDZ1UGltQi12UG1WVldqRW9ZendkXzZNRkIyMU51V3BSSkpKQVdHcWpPR1VwLUIxby1nbjBzWHhka2tmdWN5cWZqb3NUMG5SeHNmWjBGdkwwSFVXODRVaV9TY2ZQNnpnOTdVVGx3eW9fVkhmQXhxODNZek4wSnJ5Ty01Vm04WXdlNk5Sa3ZzejQxdEsxbG1WXzB5NWlfMmpsQU9sZ1NKWG1Wc29tTzlfTDNEN0xWS05jOWt6aTNScjFlV25oVE9CTi0wWG5IUkQ2dzk1TkZwVHVxYjVxV0VIclNldDZLYnNuVTVBbUZtZ3hjOExrS0RsLVlOVnU5TFhxaUdLbGR3Ujc4bjBFZFgwTDJ2MFduZExmSEJ6X3hRaERrX3lmTzBQZ3FJNmVsUDluN2hSZ3p2enl2anZ4SE1DUU5tUUhVLTJpQXBDbldQRHRVeFpneDI2UW12Mk1LRlhCRzI2akQyandMVDFycktPZC1xT2JuWC1yN0ljRkxLb0JLUkpyOVFKY1gzTU5rUTF1RG52R0lqb2E1MjU3ZVRkNEVoMG1FSXVBVnhzOW1hQVp1Vmlsbm1pX1p6N3hNRXY4MGk5NjRwRUlJdHJWSHoxM1FYaXNMeGdEazBYallqeGk1TjdjOUNUdnlCMW11Q09KckwzY3JUbVRmRDZobGd6dkxuU3QyOVFNcExtS1M2YU5iVU9vQ0JJZ1VQcVhxT0MybzBub0ZjT05XaFFZb05sWUluQkVsUEhYTG1haUdfczd5TzJTQ0ZCYnVVbXNObzVyZFZnMkNGMEpXSU9nRjI5T3pWNVNIbjcxc193ZllSMnZlOU1NM0FrS21iOWxiWjNjSnYtYXk0bGxyYjRGWjNjUWg3M0F3UHJPYUZFaHhMcWlld0VxU3NnWFFyLUFxM2V0U25OaU14aEN1aDZJN2dSLVBzRFU4aDVKREVLaHIzcjB5WlNQWHRuZXhuWFBkTHZnNEZ1MDhvU1FQWlVhWjlObU9KM0w5bW1sTXk4M2NoT0pKbDZ3cGd6dW90dWxfTURING14REZBT3V0NTlxX0w0c0dmcmVCZzA0aGV3TWNiTE5nN3l4TEhBWElkNEROckJzUnROMXBnRmJrOUQzYm04T3h1dDZRemVFOWdUaGtJejlFcThVLU5PTG9haUFrWUwtOGZYckVPR0hRRF92WjhQMllyNW1oNUFFNGF6aExtQkxkallUNl9PVGZnMUtZRXFpUWdOTzYwLVMyaXdFUzY3OEJRU3BBa0RrQWVzcm9XOFE1QWxIZGstTUltRlM0NTRPOXRGZGZTNTNtdVUtYnZYcHg0OXdiekl3b1VQMF9acjFjN2FXYWs1OTlJbU1OVVoxdWZ5SDF5NmdzUkpUS0xuVXVOWEtuZnphTHVIcVRONlplaUNST293RTNEalpCWWowcXR2Y1Q5RnJ5bG9hdF8taTR2QnhCYjhHamd4T19OeDgzVjdjWW5kazlyZ29kWTJlbXpHUnN4LXd1cEpTWjZZUmo0Tnhzc2lnZVlQbTNXdFBkR3ZuNnQwankzb1hEQXJNOWVZdy1EdHNEZXBVblBTQ09iRTF0SFFuRkdpOHhiVkxPdHZPRFE5MlFEcVd0YnN3SlFvTlJyVWh0MW8xMEFTRlVuS3JramRJRWFlT01CVkpzeU1KMk5OeS1vTVd6dDF5aW9xVlFhT01MVGhfVWJUdWJXcmpNNnJEN1NOLVpuWEMwSk5sZFhIdDhvOVA3QWJjRGlLV1N4ZWhiUEw5eV96OG5uRnUyZHB2Y21SOW5rNFh0ckhUYTQwZWplX3JJdTBsRGswRTNyV0dkeDVHSGs1emU5WFZaQW5GbXh4QUpDUm5oZWs2b1pOLVpMVzVyTXRJUS1hYUdFNnU2WWVYcUNwazVRQm9aQ0N6ZXBmcjR0eEdxNEFlSWtVa3lMUXluQVJydHAtUTdlM3RnNWUtUU0wbE5DRWdZNU9GV3R3eDgtM1B6TVdsdEhWUW1zZnUzYS1NdF9YdFllblp6cWJUWHVJZkttSXBKeHhBUW1pMnBXVXVWYWlpQlZfUjJTNE5kdnJ1WDhYYWdIa01EdUptTUJRSExzenI1a00xVjJWRDZUUlZXYkhWY05Rc25KdTJqMms3T01EQ1lNVjRCNWJhWC04Z1A3SThGMDM0Nmg0T2lNZXpjTXlQY2pxbmxLbFR6ekxycWpYdjJQLXkxYlR4cWE5MHJiU1FDN3NLTWxEekFDUHRfU2NSOUZxT21KN2ZiWDFFYjExUXM3dnhod2ZzV0F2SkpXUW14c3hyRlJwc1RjbndEVllLTXpwbmVUVFAwSkFGN1ZKMjczNEVjN0F1ZVJ2NzhCTW44MzlsU05vRXhqYTkzR3Q4OUZ5VHdvODBfRU1aYks3bkhMSFBfblh3cDU0RTRMbW9IUElncG5GQWJueGswVGdrZG5HQU1PLUphMjhoVDlaTV85bjV2SzhwWWdFVlRkZ1lObHJoUm1rZTZpemx2dkFLSzBZblQtWjg0cXlUM1JxbTVyWlBrRzZRalNYWkk0T1Rral9WU3VndVVFTmJnMGVja3pSUnkwaVpzZTdDeDhRWTJVdl9tbmtwREdORDc5YkpmWUhZVmp0TF8xVGNyNmF4c2RoeWtuZ3RMdmxSMmZ5Vm1pazhOS1o4U1FKR2lFbktUSWtHQTBCMVlfcGQ4M3FuS092aTluNVI5YUxyQVd2a0ZUNnhsYm00MzBfLVgweEwwNHUyVUdWMGllbW00MmVuaXNHNm1wVTNCVFlsSG5jR1hwQUV2djBZMXBTZmVCSDM5d2dXek1uVExOMkdoelZkNTRkcmp5WE1HRVdVTTREb0pZY21jTGJVQ1F0dUVqbmVJdUZ2c0diZmlIQzAxeGJBdXVBVjhKTnVOZzVDTm1odlZSTTg2VVpiLTI1SWlrck5BajFmTk9NZlMxMFBFbjktX0dFMUhjOC1hY3JqWWVDaVpXSGI3a1ZMMXBCeUw1bXloVHFxaDJ3ekR1QkFPWlZJRDk1TnV3RGFIT0lVc0NKVVdYZFJhVkdJZUU2QmcydWswZHFkOWZLbWVuLTlVTmxNY3FGYkNWYmZlblhRcmo4cnFEMElxMVItUmFKN0FDZnhGSF9OYkpfU3NtTkdjdm9JLXllMlExcHBxWXFoc3drU1ZEd2RNaTFMTG1UbDVRSXVMdnJlR2ZyUUVYRjl6NFNydktfNE1vUkhqeHB0X0ZaVU10Z1BXWVpUM0I4NTFuM3hlemQ0Yk15WndMRGpISWNET1ZQbllUNFduSWo5WlBldHdwUVpsbk1yYUlPV1A4RUVTZWxDbUFxSWkzd1gybDNjVk1aOXp3Q0dFYUxPMktyT2ZfSlp5TEFCWHhxVEVybHhYYVYya0Q5dm1JWkMzZ1ZNOTV1MVZLSVBZMl9TXzJWbU1Sa2pCM1A0bXUxNWYzVldPTDdCMzZxa0ttNlc1VTJFYjhHbzhkR0haZWVYZUppV0daUFNNdjdMZGVoYnhkY2VqUzlGcU45WEt4MzRzQ2J2MVF0NHBtdnhNMTNQamJpMDE1NUVlSVozN09meERyUmlpVV9QaVlobGJROUJLQVRwV0ozMmUzZXV4LVVJa0F5Uk45OXRWWURfbERSdVhVZGFzejdtZHVrWkxJcjBhTUF0WWNSZzIwVXNoeEtLalBXcVZsT25oU19LRnlqWmV0M3JLSXk5SENiclh5aTd4VzFlWHg3aXU1cGttNzQzOXFGT2l4ZV9CbVhCakc0R3V0eV9qTGNDRnJTMDRPTmJJWnY4TmNKNlVlTkU1VDFlUXJpZkpVSFB2R3hpRFcwdHJoZDhQX0lkSjNLcW9KNGpSWDVzN3FhS3V2eUw3RnBreW5rOXZxbHU4YWwzM0JKams0WlFKbzVXUE9QSE1UXzlkR0twMXJKR2hQWVJEdXRzMzIxckFsWlVGaDEzM1VGdHJ2Y3RkTkh3WkVRY2h1dzhNekJEdlBNNEx5OTd2MjFkWHphRTVLbDVSLUNmZFBZOWJNbEFXai1RREtrZ2pwWHBSOHNMQTIwclJmbnVOb3p2Q1FibVZoQnUza3dPR3IydVZJNnZwREhpaldjSGF4NkhKVkdEM2ZjZW5TVk9xWmlwXzItbDZDckRuZHJ2Y1JiSFdoY29GRlB0TVZPd0ttRFdITVc3YklZS0pYYVkwQ2dBNk04YlBTV2pMREo5MTVrWDlFVmkzTGZUNTd4V0h2T3VZZFBvenFFNU9UM3JtcF96OTVva0JsdTF4dUh5Q1J5bFY2SkRDcTFVdUJ0V0NHQzZkOTMzZnc5T0FaSDVncEdGVjk4bzQtb0I5WWNlOXRYcEd3ZFloU1haWDQ0bGo2TWFXQ2dWMXNQZWQ0YjFHUHVzbDdCeFJzV3JjNG1KM0xSQXA2VUNqTVZmWWVjaEtudWpsd2ZiRVZjcVVsSFdscHlGRWRCTWNEMWpkbldoREUxOGg1elplTW9qYk1RbTJwMDIxVkppc3NXWC0weFY0aTMtSU5sTm80ODJtVHFkN2drYk9nNGxnMDhObWJadmdQekc3QjZWY19yS0ZCNzZ6NVMzZDl3RFBsTVJpUGlFX0dtR1RpZ0tLSnh2OWFSeTB6LVpobkpuMkpSN3VZLW5aY3RSQWN4c2hPemhXbW9vQ1VZZGhKWko4SFp6Q2NDWVBQR3FWUlYzRXJFbjM4QzZGMXlHWVQ1eTJCTzlTaVdzWmp6eGxfTUJnZHd4TU9Pc1R1TFEyVDV0bTR6UXgtc2N5bnNhcnFCNXdPeGRwNUhlS3pBaWRUcTVuM0ttd0VJVzJtYldZUUNySFF1V2EwMWZ3VDZHeHRXSEVhbTFtaHJ6RXBucjFObGRTcW44M3JVYlJPb19wVk5UOUw1NUx4VW9Oa2tVLS1BdG83aUdQdldGREQxMENHd2hhNXUwdEpaVGpXS0VIcjljbkRvVlBRYUUyUkd1Q3RIMGxsT3Azbkx0UFpUVVB0X3pqQU9ZTHdoLXFfZmN5c09RRGt4RjVsbmhnMWVTaWQ4YlFJUm9iWk9YSHQxaENGUEFOWjJldHFoLUJyS19OaTNlOHFfWnFVXy1vREpWRUFranpsRF9INzd4X1ZKX2dCeFdtOTZENG9oNUZ1WEEtMFNSdDdkeW9TZlJxaFNZNlFObHBaakIzS2tCYVp5SmhUdEZlZXJDaV9YVGNmUm5NNU9zSFE2NllHQVdnU0tWSGx3N0szZ1hKa0V2Q2hDRWJpVDJBaV9qYjdBUlI3aC04dnRISEF2Zll0QTRmS1RHQmRjR3ctYldaWDA5cVhBRVk4M3FpZ0NEcF9rQTY1RWttemZTczZGZmVZMlNHRnBleTNXTEdMaUlJNGFwVHlGVHJlNnFjY25YU2hEM2pObTBGOXZPUk1kTndJOHQ4T0ZFWThUQ2ZpQTlic1MxTHdDMV9XOWFMZ1FLTlRaTGhrUnJ6RHRuUVpONklSNnFqd2FyWkltSkpwQUpmY3A3OFVrN1VIczJDLVJEeTlhUHdrNW93V1VuaDFmZWVyMWQyNkg4c0d2ZXNyYlpqM3g3RWFSX2w1ZXI1eVQxRVpUVWFqR05BZlpPU05CRmUyZVRTX1g4T1EwZ2VDajA5LWprTTBZakJvUGJBV2ZGaFVLRDFuZ1FNR2cxWDcxLWJaZkFQakJTQkx3bWtnSVRWNVZSTThSU3NyZEk4Sm9OUkktOU5rYy1nTnFtVDA3NGptVDJBQ0c2N25mWkgxd043T3hYdGozSHZTU3VPSFhJR0hIeEkyczdkaW1EUGt5ekVhajZLSGQwSy1YR1Q0SXVFYURvcWZHYzFXRlh4VWV2ODZNenlTaTdZUEsybV92RTBKdnU0Y3VDSllkdU9hWWlPQzY5YVJQTVZzNXdub3gzeUN1WjdmUFc2MzNTRm5oM1pUWDdaTElqdlA4OWZNVkx2MTJZcVFibTZXQS1OTTk2ZmsyMGJqcU5GM2NqVURpMWNzRVlPWFV1eGRiQ3hPakJ6WU5qNGx5VEtLam00cDRud2VyTFFMTWlrUEdTR3U0anpDSFBXTE91QVVwMVdPWkFTUUdJOGVuaVlEdGlTRVgyaTFrVjNUZ3JUQzhUTlVMUXQwUmFmUEJpMC1SRFB4Tmd6N2YzWVkyR1JfajZ6WFJYcXU0dGlYOXVSTGNSV1BMdlZGZ1dPeFBNUjk3Qllrc0g0TDR3RllYVlFPaWhqQU44ZVBLUVJYamxEVTgyVzJnelVEcWpPaXB6bXo4dUNqcnBEUGdTTjNOMkNncWNFSnFZNm8wZHphZFQtNkhnc1BzdmRTQXc2blBac2NHbkVEb2hWdFA4OWlZeWs4V2w0RmJPT1E2RlQ5VEdPRTBZQkt6OU95dkRDSXVRU1lSODdaZktNM2FzOVpITGRkUEI1UTBLMlpWelRrOGhpelNaVFVHaUUzREYwWmpQRm5fVXhPWG41ZHh0Z201RTk5T0NDTGRZOXhPdVZ2MHoxbjJNQ2NVZnhNX0JBUXNCNXJpLUZoWUZQSzFzLXZ3Q3ZXNE5WbFBuWWNhSmVyLV9WMGg2bWo1Si1QN08zd1RTSFMyNUIxYjVlNGxIRXAzc0toanZWTWQ0X25pdTVlY0xQcEh2SDJGLUY1Z2hBMGY2c0hGdHJTRkIybDd5RWw3dUtmM3RuNUQ4eV9tY0laSjlBSnRjc2hObDBzbmc0eXF2NXRwMzVObjNzbFBva0ZzM3JLTmZxeXV1ckdDemFmNmZnSEY1eUlrWE5wNll3ZFEzWXczRXNQNDZiOVhsTWRLWlk4MjZJNnYtaDZyLTM1RFZoYUsxd293aFRkd3U4STJnSk4wZWRRNTJlYXNYbmtsTDEzRFNteUNUM2VqQTcteTJ5amdUYWx5Zlo5UElwTE1ZRkUwVHNHTkF1X1hMNlZwbW13VDBlY3lTTW9FbVlBelpsYk5WYUpVYXBDVlozbENDTzY4bkhMYUZXbTdSNml5bElyc3dSNlBmbTlQaVo3VmtnMTFmeHVwc1FkWXc4bmMxZDR5MEV5M0VFWkNxSzZ6YzdVOU5TOWdzYWRfUWxmbGVaNEY3RW5TU3hzd19rUFJIRlh4bEdHRXdyZzFJWTk5cGwzUUtWeHZMNjUxeGVpT1drWFRmMUctNjRfWWMyWGY3WEw0ZW1RVkhoVU1MejY4aG9RaWpVYldBRFA2TjNONXNvU0Y1NjZxaE5uNkprLVJvM2RBQjJzQXlrQkQycmJVTUZnYUhFRGNTdHVlRGFlM2VXLXhNUU1KdnNkZVd2bjBTUXZIRmdER2V5XzZUOTJwVWJzZTQ1aEs3T3RGTFN3ZlhZTTV5SnEzZWVNemNfbXhiMWd6SUY5SHZocVd0RWlFZkRBVXhhdTNrbG1YNjAtT3lvbHZQR0stRnQwX25aczRpQWs0M1dXckUyVjh3UzlsMGpLTkdkYldwWnBqVy1RY2NCWmJpSzJnQXlIeGVyVnhoYXJyMVhRV1ZOMFZlcm1Wcy1rNnQyRTF5clZxMk5iRTlFcnNHcVRxSmVmaHFQRnpxcTVjUmRIdDVDemsxMm1GcnpsUzh5NmtILVJaRVFQdG9JYVFia1NOVlZJOHYwbWJ4Q0hJbTdaNllmYzRSdVRhLVFfZ2xXSVFqVU1Kajdoaks0SEpLNkt3SWJSa01mVThFTnoyQjRGOFVNckhWNmo3QnoxTThneFpMZ1BEUml1Z1QtdFVKUVlGa3RSd2FVcm1aalpLLWRvaGZTVzQxX0U1dDUtSWJJMUZqVjhITGViTGlrZXJOeTl5QThUMUN3T2FBRXpDR3VwN2VsN3REOHRxUXMtVjdCeEZuTnVtNk9hWXNCelZ5QUpWbnBEaEdUQ0hnNjhsUlVYcG5neGxxWU5KcDZEdGhReExHVTN5WlhrUnZtUHpGX1VvYzJ1Q2o4QjhQMzc2QjhwTXBJM0l2M0pHeVVzWDYyZDZ4Z0ZWdGxINEZiNWREQWpsWFN1azg0cURrVGlDaUNuN3pOR0x0VENTVW1VT2pVYnBFVVBONGIyTk5LNGt2QnNxUWlKbnhYc3l0QjY4QnV3YmxkSHFKMVpiRVFhUkJ1NkJSVHQ3R1B6aWxMNHFzeEJPeWNBZnhMd2dPc3lzWDRBdkFrTTZUZ0cxd0FoM1RGVnZtQjNSSnA0MFNvU1QzN0RBUV9Sblk1TEFqMnMtcUpfeWdLcFVXaWZ4b05yaFVCTHdHdmhnUW8xTmU1QzJwa3JGWDVGNFVFU3JPdzlWRTF1dnhlaTRYWkFNOHRBMmZvbnctbGE5SFVxMmdKMjJKR1BwTVBkQk1hQlJETUk4LS03U01JSWY1di1vUkU3UWdfZWV3Vm1jdFNDbU1hc2UzZVJ4QUQ0RWM2eG9udGxXWGNsZ1prYWdVSWN2WDhzbElfcEJUS2pJM3RZQkE0X2VUNEJFWDAwRzEtY0FZR2t3LWNWWUZ2NkFRYnZFTHluc1h4dWVJYUtidFdXS2JPci1QM1dodThvc21xcXkySG9CWnNOcWZZSXEycVM5cWtCNDNfX2tycktHem9FcUJjb0pJVVZwVzJ2Tm5vWm1vSjY0aERPSTYzekxTVEVoVy1JZlJrMTZiLTVFMG4wUEZVV1hJQno5WHc1MGxvVFZkUWdHXzNUVDU5ajVhWndZSzVuSThSTFZlbDFILTJFRmtROUFxTUw2ZHVOQVNXclFxb1R3RDhTc2NOMmNnV0M2VWd2dDRRSWE4Tm40X2VvWDd2dHZoOE5lRmVBbEVXRDQtSVVJc25QaEJ0eU92clBQMXlyWUdUMU03ZEx3Xzlxc0JySVZhYzNwcEY1RVV6cFRUeGdiY3BwR0RXTkFfY0ItNGFRM2tlQWh2ZnkxMFNqX0VBRHFiMlhQMTVEWFFVN2JnVEJXQzgyS1N3UzhWbUYxdzNMLTBJbHBRdVgxRGtHcmN1elBIVGtST201LWxBbWVHdUFhdnNjcU53djlWUFN5eWkxaHl6SG1wWkZla2J3RWp0NUoxYUxXeHRiOHg5Qzl4akhhQkhVVWhVdWVYVXowdXduLTh5Mm5qc2hVN2ozWTNab0h2NkhhQVZEenpWUmFWTmtJTU9ERmZQY25aYUZZYUl2N2c4RGE4em5aZ213N2FSZ09jWDFMR2M2UlFOTmRLNkRaU082VndXTzFlNFN4bjMtTE5NdVdoQ0FxMVBLRUlFWWc0RXVOcFZqNjJxRXpWYmFlWDNnNkx1S21kWFJsaV9nLWdvT2hJYVRELTkyckk3U2pocU5vTG9JUklibXpFSFJQTEtQanRvaXJTcFotVTE2N0NJOVhaTnBIMHl2UFN3TG1JRUR2LWY1aXZiWHM3R2lNTnBRT2JyTUo5TGoydDVmcjMxalRhVjdvVTlKRWNLTXNlNUN6c3dTV19yd1lBWktDS3RtU2RTbFVjVnUzMW1xdE9zTWc0blNwS25tWElqOW5ld1pZeHpPczVQTWQ3S1hUeHdiZHhUVmh5TUxIdkM1TmxjLURXcm0wcklJT3A0UWRQeHpwb3JPc3JyMlNFbEtQRGowemowQnRpc0RwZkJpc1M4TFp5MjR6T1BrYkM5T3ZOeXpmZUFUV3JIbmFfZmJ2NWJuTC11ZTFZbWhsZHloM3NOY0czUTBMMjNudWlhVmcxN2lxOVBWaER2QWhTLVozLVVKTnJVa3hRSzFVXy1XLVpRQ2UxWTdyS21vTDNoZEozRmJnVnU1ZEwxUGVPUXNpR29PR2dzZkhyUzR5bmZKSTVtR0hLMkl6VDVYakpTZDJibnRobFZERHpUYkdNQWUxTWRCaGtMSWJhYVNIeXlyNzl0UW1NbXRwcHFQaUhnemtVd2czTUt2ZEJBS3MzcGNGdnJHZ243Q0pPdnM3LVU1d3ZmYnRjRnRQYjFpWHd5cW5xeUpUeC01XzFMb21nRjZjV3RDYndNMVcyS3RiZWU2Y2NQcTYxcUthbnNzY0hiLWVpclFKT3p3OWtyUHFNZEkwWVZxLWtvNnhRbmk1Uk9aMThlWTZxeElKTm1lQno2TlRxcUJGUlgyWWVtbGc3NVU5TmJrVDhqZ2hJTUw2eUJKWDI2MjhycU5icm53azdoVTJnWGw1ODZVMGJiVllDa01XTDZqQ2w2MDF6a25KemIyWkZVVThNZTZ6a1duTzdHLVhhaGNrSDlvUlhRYWQ4TGNRWlFaQ09qYUdCQ2todXVzTFFPalZleTNQQ0EzdjIwRkZTNzhaSkZ6LXRHclU2WlBPU1dhQl9GTWFNT3dQbEkwLUVERUlRRVVTX1dVb3NnNkdCdnNpaEhudkt2Y0hGbUlyQ0JXMFVQZHNhS1VvcF9ld045bUI4am1TY3Q5QjQ0OExuM3hNQXlMQ1VlT0xhRWZMaGp6WjB2eXBab3JQb054UGZLRXhjcjc1QkNSUVFKcm5PR2x1YzlVbnhreU4wamhmVFYtRHNUOGRaSy1mUUVXcGNPbTBaOWU3WjROcF9Tank0bjJIYlhOSktfeEJHWVY4dEJUeUVkTTB0Ukhhb19UbDlBUkNrM0VURU95WkR0enFGcEJwbHd2QWNyUEtMdWxNZy15LW9PR0xEV0gxVF9yUERqUmVHakFuUDR1UXlxZHF0OWlNR19haEhvRjZjZ1Y3enpnU3BmbXhLNlZRZlp1N05HanVWVkNFTzNmc1BFQzU5eTdNNGRUNF93M3ROamZCV0xWdGY4NHA1b0t2SlZvQldXbHQyZG0yVGR0em1ncW1OcTlCQnBVTmxHUUlUakRucTZXZGtPSXZfd212MmlfRlJLWDdfNmY2T1pZOTVrblQ5OVhuVHUxYm1Mc2JGTUhSVGctX3p0X0FFQ2ZITnRfT2E0eXduOGRxSDRRYzUzU19kRjAzTVZ6N01rRDJBcS0zc0pKSDhMR2psWklLSllILUVJNUVMVzYybEZjVEg2WnBDZGxQZU43bklkd2lwUUNPR091b0liNTM5eXU5ZlJTeEFRdUhUdjAzMVBzM3RpQ2l5Rk82RS1wcUJwckJBNmN4MjU1eldEampyQ29oRDNzdmlhSHJMaU43bW92TjZrQXNHVDZmLTdubGNMdGQzN1pxaFhYMWE0VjVlUmRkelVocVdXd3hFNUN1eWZ2ZFBzOHNrcFFEMktqMFA0VGRYbFFfejJLWTBRTjBLY0ZhUjNnX294NG00dURSQmNOTzhobkpDLWN6Ukh6bUptMWppcUFXOG04Z3BXbGlydXBwTTM2VlZjYk1Wc1ZnQ0JXdG5EZFlQWmU2OF9IVmt1NnU4anliTFdKWk5BVjZEd1J3Q0dxWUJOZ3lzUS1fQ0JxQjFzVXZzaDlUb1UtV3lHOHNPbEc1c0FxNGJHdl9nMHZ5Nl84RnJwQm84R05SZUIyR2pWX0lPU21GQ1lwX2tlU1I5VENDT181UUlQNm96MlZ6elZvaGVKVUlOeFZoOEhEQjhlaUp5LVVzR3hhMzlRVDAtVTF2X3V5a0gzUEgwb3dVczFOZnRVVVQzZk1XRlRVUTlvVnloNXFQcmtLNUdDUmJTeFRjeGViWm80V1BuLV9ERi0zYS1yUWpyRFVhMkZTYUtjWUJVcG9LM3N3YXZXcjZKRGs2R2hraHBqalVVc1dKaUU1V0NHNk51UUR6SjhlNXdkTzBvcXFQdmZNdDV2M21sc1ZxN083VW4xRXNYa3R0V200UzVHY2xEaXp2alJvSU5oWlBKYVdXT1hHSVY4V0taN05KOHRERTZXeElQMnFjMjBtYXlNaWhwSnB3bUNGMDdkSzBnVzNLakRidERpRHRRX3dfQnRTWWpXeURhRmpzOE92S1dWRFNwNnBHdEdlM1U1QjRSWWZ3N3NRcnJRN3lWR2pYUEFRTEFiQl9yV1puaE1Eb0x4WHFDa25qeXBtMkZMNklTTnNyQlF0SzdtN1QwaUJIYVdnQTFTeDVTSGlSNFZFZ2QxYVJjdVlUdWYzLUNTN3VkSDhXQ003R0JLVUM4NGxJN3h1TTkxVDFBVTlFZ0lIRUY4OHN2NmNuRHBsRXpvbWJmMHoxU1p4U21yTGZHOGpvbkxRUThMU0lNZF8tSVpPa1M0enJHMVFycmhBSjZCc1dENzZvdmZaUG9DTklqcmhwa283UmNYb2pvTkkwTktNeDE5ZTVHOTlFRVV4bTFjSGZWSGFuazI1SktEbG1RNUdzWGQwSDU0LWpBdEVXLTNhTDJsbVM4ZHk3amtTZVNRN1UwQm1sWXpjSHdBSTZtd1pFNGI1Tkd4elhHZm1kMzM1RENDRkZUTF9IejU2WFhSdDhHWjl6b21rSUlhbDJBUlFQMVpOdVM1ODk5dlIwc1dDSlhudi1Bb2NzeFFtRE4xTDFURVZ5TVExTVZLMy1wUEhIZksyMUpPUl84RUFSdC1CaU1zR0hhQTNWYjJqMkdKQWw0T2RjSmc1Q19jeVBUQ2UzUk1EU3BZQkZYTVpzeFczdFgyaDVGVmh5d3lsaGxjTEpnTTlmeFF6Nmpta04zb3N4cGxTRmZ1ODlKbmkzTTZrbVJMQ2VwZnViQ3U0SFVmZEkxTTVaSkFmc0JYamhIZm40bEV3R2RCUFFaamRkYXVEdkhpNDVCNHRjekxJVFFsQW5tWlpoc29mRnNJazhWdzdYLWs0YVRoUWRBTUdiNE9XQXFtZHo2cjdNeWdHaFk2YnFIRUs1a2lRSmxWQlpOOV9TYzlpb0ZzTjFkbmZSZ1dzQzQ2ZldnbElwUXdnV29tcEFoMUxBMl90X2gxYklYb0hsd2lEMmJsSXltcDNNczhzbFcxSGw0OHVCUmtQTExFdDhwN21ISUdMaFFwTzZ3LTFNaHF2cDBYazZHMUE0Z2ZVWkdoSGw0OU5keXFNMHBwR0RFc1VLNS1jZFdoR003YkJIbkJ4eHphcFpYbUdUaER4WGcwSk4tY1NyWk1kdFlOakpmLWJsRE8tdjJ2cTRaMkhscTZ4Wl9ERVFWQWV6U3FyMElQd2lPbFRiaE1nYnJIWUNTX09Zbk44VFFGSS1WREdXQURxcFBkcXdsMkE2RDY3R1lSZFpINDhMT1o2UlRwRk15eGpPc1BoZEZtdDNLNnVYRFBYYUlwQ1JtcGhvMEpOWmltcnc3Wi1RV2oxSFg1S25FSlBlS05vc2pKQzJzdDNUQ2V4RDlOVk5hVWcwWmJGZ2EzSlcyT2U2OW9yRjJRNldGT1hjZ0ZaS05JbGJpYkZ2cnlJMkVQVUZXNEFwclROYmdtRi1wOXRRZGNrWGZsOUpqemw0WHphRlVuUEtQTGRraVdpZC1FT3E0RnBEdG1lM05FWnk4WjFLTGhYT2F6M2VST0lEV3ljX3cxZ181ekVsY3E4VWNhdkJOSFF2ZGlwSXV1M0dJZmtfY3dfTGJURkdmeUQ3eUxBNHJSYjNFdzZ2MmhOelBOdEZIQng5Z3VyeW5CN3JEWVVJdDFkem5MU3FGNzZUTmhDUzZqODM5ZWpDdU4wOWFwcVNTWGVUSWw1Qmxsck9pUXA4NWF6eUlPdzBqMXkwS1gtdDJuOEF4T1ZmeVY5SXZpaC1WNE5jMXgyT0ljMUotQnlLc3hoSGM3c2JrU19QTmVCT1NnM0hCellxaUhPMjI2aU5URVhoRU8tWVo1SF9VSFVQMlA5Z29UUEM1djB3NzlvLURTSGJyTFpTVHBQTVI1TFByVGN1aVF2OUIyWkU0XzhPVV94WEhsZ2Q0b1lSeUI1NnNfTlFjd3NNQ2JOeURJdVU3clhQTUhWcVI3OUZ0SWNqeFBodmxSVkMyRGRSZlVrWnZnSUpjZGlfdUJfT1E0cXJvaDkyNnctenZmajM2TFhfRzdYMjMwUkFBVE40MUhxa29KMGVPNzlyVXcwRWJ6dW1pYXF5cURaaGtfWUhWTG5sbFd6RmJQN3JzaWJuMlota20tSVJnU0toWFAyUmJyWllBLS1sZE1HaTd0VG1qUy1RU3h1LTJkR3pCTWY5aHlLSGpDZkNRb3VBeGtYd2dPbkpkOFFLLVp2eUxVM0hka3l3aEFOdndab1dxMy1rZzZWWV9zSjViWC1UdWJZZC1JMFZKVHJ0Q1ZrRmdxUkpyaXJkZXV3bi1leGJjYzdNcEJPdENJZUh0U3k2Z2IzalJkVFpJVUlhdEdKSG5KVUhhUFpiN1RZMlc4RkdwWXk0UTl0a0kwNmYyUEtjM3FBajZuUFZkeDNBQVBzWDgyY05BTmV5Qnh6MGNKcXhyUDFRaXpHVFNRWmVINkJrbG9LZXZLOExseUhqTllkZmp0YjZoNmVIdEdIMXExRE5hcDFVU1p4SHlCbWpBc1dJd09YM09LZnB2M1plYmxoeTlGekM1Y24tRDRUUGE3aWo2NU95Ui10Ukd4bGRzZjlFRU03cVcyMXNrWWN5b3I0RlpsWUFYX3FhdUZYWmwwYlJURGhHeUljbUpvLWo1aDRRUk05X2JWb2VnaTlUeUdzeGI3VXdpN3RpdFkzOUJ1Uzd0WW9KN0tjbkhzWmthWWg2SWxXX1dOQWUwVkNJcXA4Z1g2aEZfM19kRWRfWE9MNy1sMGFRMEFtWkNPcVhmczI4X0lidmcwaWxtX2hleXQxdGRJNVNlSWxNZzM2amtVT2w3alNNZXpWT2VsdVNwNGR6X0pUUm1nQURiRkFQMmNCRHgyMmNMMVFTTWVXcWU0eDVyU1d1MnlQWFRtUW81cHJjQnROamtjc2lSRjU2MkpSaEppdzRzdHFtWVNob1RsX3d1V0dXX0VaNXBpYm9tdkdjdWZld3Y3WXJRbE5FUm9ZeTVIUzM0WVc2OVIyS1BSMUVPVVhkdkRBY3R4NVVmWUlRQjl6Z19HeHZfc1IyWXBXS0hJa3pOcUpaTDUwUWxKeEZ5SU9JOUY0S0gtM0ZLRGotY2RfTDRUczgwWE5TLUFFdjlMNnFJYWxxaTdJNzVBUVdMeFp2UGxDcEh5THJiODRkdXBIMFZ5N3lWOTdMV2lfSzdDdUQzcWN3R0xPS0Jqa1Z6SXRicEk1ajFGaHBTQXNWZEhDQ0ZMcVYtMHlocmVfQURzZVJjUGdWWUpLUlFUTk4xcW94MnlCZWVubFRXWk01Tm1uZkswd09nVXpWbzBBOFFKRjFsN3VtN2EzNFdlS3duU1JEUmJiY3R3VDFseENJODlBMzAtX1Jrc2NtX3dLS2M0NUs2RUhsSFhkbVdITUt2dGFRcjdpVXhuRXhvSE93cUVsOHVBVkgxNGptWGExNUt4VjA5V2NNTjBMSGpzNUVHc2FxTVp2T2QwbGE5cURCMDA4NmhXd19uZ1VKd05jbzBrOWRza0JrNFZWWnlQaWdvSlBTQ1puQkxiMFR3SW9jY2JFQXpfZVdhejZrSURXbGZCdnJhVjI5clBhMzFoZ2FtT05wTm5ocFVWdkNOdXM2X1l3V3V2X3B4U2xmSm5YV3NsZHhQb2MzelRMMUlYRTlOVHdtNGc3NkVXcXIwMC1FZDJGNm9vV1c2cXVKNkItbmVYMWZkdVFUZktyZDNuR3lGaUY0RVlPV1RpdE9SeVYtZ1p6Zlk5OFR6OTVSMnpYaFh0N3l6ajZtZlhzc0o1MWR2MXYyQm1YSDhqRG42X3B4XzBfRWxFVm9adlp4RmJnRlJpSjBPQnhobGVSR2lKVXNPWDNxY29GUnlHNW1UYjNHUkpEMGpOLVpQNU0tdzAxMGRjcDEzQzR1Mk5WM0FqM1ZPS0t0elRzUjJRSHE0WmVpOGtOYUpIWlVFN25nU2lQeWhqaHpsYWYwVXFjRUJxMU5sVW5OYW9FcWVQOEV5bG9md0dwc1BqOV9oOEVJRlFwYjVMSEFaX2ZQemVzTTJ2OWpxTUZHNlBtemt1d0ppekhBaTJZWTJOZEc3bjdwem9XeS0xZ3JYMW0xblRnU0xCRmh2YjJncndOZXlTWFl2OFV2dU1aMlA1WmVLQ05KemlzbFh1cTBsNEFPc1pkYkRzY2FnU2U1QkZYX2ZWZUhoVDVqdGVpWkV4VzVyQkRvVzR4RGIwNGdNUjNoUDBqRkNfQldwZWhUeGtYeHdSQXVGcTZTZ1luRG9USFA0My12UXRJTThiaWZLaDRjVEpjcl9mX0tSTTJQZWtEeEp1N1dHeVlWcXQwczVkSTVBelpkWXV1Q2w4enpJaUdxVUpSUmZvMXZPcmJoYXdsRXhtdmFQYVk5b3NacVgtaGllWmR2bXpramZHSnljTlBXcnZfYXEwUkFmbjdjNE80cF8tOWF5bmJYV0xJaG9WUHM1LUNTR0xObDE4QUg5bUd3cXlqaGoyc0tWemNiZGozVGhiS0xNeG5rbEx1emtScWliWnJZV3RVUmljdVdqX1REWENHNkxwQTNOVGJMcUt4ZHVGQU9QV2RCNEZLS2NHT3BXTGsxQVloSVhVem5PSDJYMHdER0JfMEZnY3pMV0YxSzNyWVlUVzdzZXBNcVU4NC05RFlfLWpsREx4TGNzaTg3UXJYa1k4S2lhZGZRWlNzQm1tQUJycXdZVHkyMFFmU3FMMWVrcVNFT1BYMGMzeEFKS2IyTmZpYnZySlRvQk5qcURSZlpNSGhYRU5OZ3pBT0ttTUMyNkVoXzFNWjJLZ0JXNG5tNXVCZWkyVVNXUTA4VjVWS1Rfa3B3cTdnVnVFVEV6TDlUMEhIdkJvQldma3puNF9wNDlMM0I1YkpiRUNIT3NyRW4tazVqLThjcTB5T2dXc0x3dGF1UUlWdlowb2FkM3pyZmtrVEhPRkp3cTFUNFZVZFpGanB2cTBLNjNFalpxaVZ3ajMydlJ5SG9RdGh3X0Y2Zy1XekItZVdQLXhVZjZFYWVuTkptZzJkR0YxS0w4NXFMU2xGWEloMlZNS3UwS3ZOVE0tVTRZZkd6VERLNGtEN3lQNUMxbUJoMXh3T3pxemhQVW1NbTg5OVFWYkNZaUhqVEFmUXJNXzRwYi1zVFJPSmpwZHhWWXJmb1BXZWhQeWI0S1VOSlpiY193NERYeEJqZ21fWDRfTUpoX3pZSlJlcVNGN2VfbGVVb2oxb1huTmZCbEtCYVJ3WmY3NUxLeTEyVWtQXzRlRUFOSnF0M0x1SGlzeEprUlBkdFdpOG14S0x0TVE1XzY1eW14NlY4MzRQVDhXUklETk5zXy1DZ3F3bkFDVDFBTFZJTHNBX2ZVUV9CWHpEM0k4cHppbG00SU9UMjRESTc3NHIzd3dfOUxOTDgxQlhNNHhlVHlkU2hJOWZ4NnBoNnVKa1NBSlJDT2pqTUtZdkdtU2lmMXFaUEpjRmd6cFJIbTdEdElQd0VtNG9NLVV1MldiRi1Ddlo2RlM4UGNHbmZGVFZlT2FEU0Jab0lYYkxwUEw4a3hRdF9DbC1Hb3dKakNFRlR2ZmJRb2NsTzRwUnlra2dfNVN5WUJuQmtSOUlFVUo1QTRoS3BDUGVKYl92RlVnSXRiSmItekZhZTBKUVFSZFhxMVpyUE5KeUIzdG5nTzhyNG5EMEJKYkNLT2J5d203MXpPenZQamlSMF9UcmFFWnpuek1ySVRDT1pBRGdybGt5T0xLTWZhMExtbkhBZ0hadWZNVXdpVFVnclNxMVFwLTJBX3pwVUF2TzN1V2pqYTBZQ283NUFTM01TM0dZaXBhZ0NVMFJ0OFBkdjhkdFVsdlhiYWFXdEdQTk1NRHJJVkxlTjZJVkhZeWVoa2xGcVJfODJ5NWpoS0tONXpSWXJFc2kySlNvWld1R3p6bTZ6UHhaVjB5SUt2akh1eW9TXzY4c2lPeUd2ZjFxTWRjVW9ZZHUyaHVlN2FwaXhGd0t0cnItMTd0Q2JESUtidzlLMDM1MmRuT2lVcTVHQzBWWEFTNFM2WjVVMEU0ZjVmUjlMdHpoQVl0Z3AwZG15eFNuZ0gxUG9FRjVXcWgtOTd0MVBQcXhxay1HZWJIOUE1eldBOHZ0OFpSTlZPX3RpYWc5aG1aeFVTOFJXREpvQmlnUUdER2hoS01OdFdld0JqZTNaRXlOOFJZODRuUm9vcnQ5S2hKQXI5STd1VTMtb1lCYnZ4UHVLY0tSVEVhMFloeXNtREJIWXFJenQxdTMyMTlYMUlxbVQyYVFWREFWcklxTDFUWk0xbEtBQTJYZ2k1ZFh1aElXQmxjaGlENTM4Zm9RZG0tMWEtQjYtcVpiYzNaNlVLYTJXZm5LOTdoemZ1Y0JGV29GeWdjdVhvUWdFNjFIZTNvYlU0UlluVmM1R3l5aWtNcGI3RkZXT3U2Q1c1algzc0RBb2tfQklueVVwUElmbEh4MXRJZ1RSbzhJZVVOQ25EeTF5WjNaV2RtR3VCMG5mWTFrTnhSWnhDZ25RR2xXVEE5UUtUbDdmQjVIdzhibk9uMldjcG8tbGozZmh4emN0ckR6cHdFczUxUWFnbnU4QlhaTGNpOUZTMGlxMDQweG1RRHR4cC1ZX2k1bVphQ0dfTjNQb1hTYnB2NVhiUDZRX05zZ3BQZWVabGgzUXhISXBuekZwM1B5T0Fra25MTXFVcHJkb3JhY3ROTU9VTlhfQUw0YVhlVHpXY3pyNlctakh6Qm13eGhBVHdFaGpYT0Y0OUVhRlpCR1NEYkJMOXRYbFZpLUxySVhJNnFWNEc5dUVUVkUwZi1rSHZ1dDRVbHB5enQ5d2t3UU1pamhybDM2eUpiQkZ1ejVKYm1JdllBMUVzNnhFX1FVcXZrb3hOM3hucGVBMUdiZHBpQVExZm80SlJtS2hJX0JPT2hoVmQ4VTJscWs0UXN5dEU0X29SSUpmdHNpVndpLVZERkthcVRRSkpITXplSVRIRnRmXzQwcnNtTlE2aW5Qb19kanhNeTRpS3ExZTBWWEVJSVJqRjhkV2t3YW1GamRqOTNLZGZhTFFnU1RTUVM5UHhVdUdSbkktWkxTdFdCaGpxZWttYTBhUEkyTHh5Nk51ZVozQUhZc19UeVJSM1IwMHVjdkpDemFZZ0hTUk5RaVNXUjZKN201UkgxRUN2THpWUzhNY25STUFPMEdiZndweGlWU3FpZ3JfY1JhMUpSVGJoZ1NMeVg0T1pUS1dUNlk4SUsxRjU2bi1JU08xWlZTZjNYWmpmRzVzdnRrMzY4cTI1STR0WEk0bVdtVUtKc0dRU0dQRXhEVS02aVBCc2JuWHFKUk1oRUd6aERNWlJFVk9pa3Z0TVRLR3Y0ejE1U3ZFMVh5NUw1bWF6RDhxNTZ6cVVlQ1ZpVnZSaWRhZ2pxSERtcXpUMEFqcVR6OGZoc2lwalVHRFliMWNkcm5MWVFzQ3Brd211OEc4cGN3QUlocm8yR0ZxUEpRbWdyUWI2VkdNYUhiNWxCSFdUQ2pVVFFNbVEtc0xINERTdmQ5YzFWdTdWREN2M19LeFJNSnI2cUtDcmF0UGwtemlDRnRDbC1jek5IM2FPLWhWUkxYTmNJYjJ5allhTDRhQjRTcjV2eTE2NnhnU3RzRUFjQUVka0FwU01rOGl0cFdid195bVR2NlBiQkhuM2dGOGkxeDNnVVhGeUVoc3B0Z0dZZl8xQWdySWMzN2VlMHpaMk1NdEFjUVRtSWJjTmtNLXgxNmtoQkxuR1NUYjk2NzliUlBoWnB3cmZSMEZST2FiQnhUX3ZOS0dseWlmcWlNaE9RSmVYVG9yWFhzVHI1V0NsTzFNSXRMVHB4Vnk0M0tKNFpkRWI2WXFDaDloVXMyNHk1TWRieVBYT3Vja28tYlRzTDZzb2FXYjY5S2RXRXRldFRyd1VvelB2MkVyeWtTS1BGYnBEbnhUY2xaRFA2Q2l5bmN3dnVLX3RJeDYzRXUyS09NVlZiRDFfWlFVREl2NWtHcU42cU9qX3REQS10NFVTd2cwTktfeDRzR0ZCNzFtSy1vdGozc0lEZUtaZHByX2VvN1JGNFJKQUgybkRoTWxSWDExd3pDRTQ1OGpjTU5uTkhudFdIZVBSbmp1NTZsaV9JSEUwY1UzOEVfa045NXAzOXlyNUxaRzd3blk2cDcyNExFYjVDQnp2MVZxeWg2akhqNXVyYy1nUm1yYkRRTGV3ekNWd3I5NDAwNEsxcWVxVkY5NWVLVDVMMkRzZHJ4ZS1KQ2xuQ2wteHlHMjc4bXBKQkpQMmE4VEdwaWVBRGFNMEJFM215c1o1aGt0QThiUDZndE50a1pOM1NhYkJ6aTZUYVNqRHRIX1pwT1pGMGpEUXNfNFZqa0NRY0wtejVuUGFFdnp6LURrbUpmTmtid2NiNXAzTXF3T2lEbjJzREU4a0ROME1mQ1BuTmpEcWVKblRIdzE0VWNCVURsam9FbUE3V3NCRTVGRm5xcnJSWlVodW9reVZFQk5LcDN1dGc2dVYwNDg5QU50bW5jVGg3WnJORXQ5dmdRNEdWNDc2SENlU0VWeGdmRGJ0UE9BeDdjNnl0dEVIZ3ExMkphYUFoVHpDc0Q4N09ZQTFLNnFYZjNQN29RZEowejNmX0VMczZLd1c2c2c3MndGbWQ3ZTRmdXA2THdBdFllRGw5MUxkWllBbHgtQTd1OVJkendGemxOSlpabndpYWtDSlN2VGlzVFRYWGk2LXRjclVyVEtyRldKM0stVDhRamd0THR4MHpiTHVXMXR3VlNnRXhmV29rTDJzdjJYbnZlaF9aYlk4c19pWWFCQlBtbjFTcDhNdkZxQ2N4Nk9iX0Z1WE9tWXlKRFBqYXdtdVBQZzdBaTNUT2ltRkU3UUkxZ1NIOWtXWnZLX3ZHWTQ2ZmNybU9BVFBzVHoxdkdUODl6OTZHLXVZN3ljTmpLNm9iTTZGaUpFSW1uVUN3UE9id0MwTUZvRnJTMHliYlFSZlg1ZlFQUzYwWmJiamxfZG8tb1F2eXlWdGtJZzhlZVNtd0UyaHN0aHdVLTlCMW11dUdDUk5aN0ZHZF9jRHBWdEtxZXBtbDEzX2dSVFV4XzFENnhSZDBNYXhXUzdvWktHTEhqNDdfV1F0X3BlT0RWSGkxdExCVnQzVnV3c01ld1V2OUNQUEFJMjJONDB1cVBSSDZjUEd2S1Nsd012TzRwYktxckNERDZtM21vMTFSTXRXZzctelEzRzlLVTRDRC1xUDFMZTN4LUZXRDBkSjlkY2p6SEdzX2xIUmlJMENfWVNibnUyUzc1eFhidWJKQ2FsMmVxMldzTmZIcnA5V1dWUjJBcFFqNVFycmdIa2VYWElRSHQ4aUpHZFhvak01YURQZW1HV0VaNXJuZXJpdjd0ZXRpSHBlTVYzWU8yNHo2eWM5T1lfYjRaSFZSdUZ3NjI1eGNtNFh3ZWV2Nk1sdktUSmhOYkhXSVpCZDhkTWZjTzZJclJ5b2NTNlVjekpBWXdLVVJKaWRLX1hPNk1lWWpSMXkwSkIxSFNtS2xLZlhEYjhzeUw2QlA0UnN0ZmhUTVR1OXkxLXVCMTJlSGJWS2w5V0lHalhKenJzeDRyLVphaVcwR2JyZHB5OERBZjU1MWNNdGtjTHZuZndOSkRfR1Y3UF9CS25POXVVd0VhVmozbjBEa09BVGZlbGNLam45UVd6bXRSczAzS3hId0EtT2tOQjQwSWROUE81WElhRm02d2JzS1hMSUMwMllMZWJmcmJkQmN4NHIwNXBxNDcxekE0NTV0NmR6Z0trSV9vTnZ6VG1HTjZ4MExNeTNtQ01lQk96M2EzQkNwc19hUEh4QkYzZDFkQndEOE1CRTBuUHB5SF9jU0prd1VIa1VsX3Y1NmJ2ZkFJdEFNZUtRS3l3RUhneHVPaHFYRUxmcWthRmROcHE4ZVMwcVcxZHBJTkZzb3FMQ1FMUmFabHo1eWtWRFBjRFZ3aHZhNGZWWnpzNjZZOXItS3dPWWludmpuOWs3Q3F5YWZCNGxpYVhVLUZpRVl6ZnBXYkR2Zmp4SDJqSURmTlhvTG9TNnBaVmJ0eVE4TW8yVUlkOFIwQ3hLcDRBdXREdDJSMlNGM29YUmhGUlJrMlQyZnJfc0Z2bnktNXJ0cEptNkU5XzRyNDBuQVR3NW04cldsSjU5VnZtRVd3ZWdKV2ttZmE5Skk5d0YzblVBd19MMW8wOEhlUEptYXR5QU1pNjBsY3NZeW5zc1JZZWhzbVltamo3XzVvckpMbmxIY21scUptdUhMbS1iVngyMi1ySnhjd0R4S0FWM0hpTUF6TFNHNzMtWEFXOElvNlZmN1BLNFNlaHlFOWtKTnktX25keGxmUTROaWh4M1F5U1RkWHpFYUFsMWhIdDV5VXRqdE5MOEtFVXItcERZRVlnV1hTcEsxY2cwN3RoWWlWT1ZqTGk1NTExNWFfaEk1TEdDbVNBeWtmcjhYbTM5N3pMb280WGVuaVpPZmhuTU95blhwMXhiLTNKdy12LXR4VmRqU0lCZlozRW9pSjgyb1JjN3RjcUdYSVlscnFFMm9tNldwVDZHeGFYQWRXWHo2RXpneEEtc1NMbE5oVEhUbVVRSUJFeU5TZzk1cEF0Q3U5Rk90Mm05N1IybllWTENXYzlBMG8tUVJOdWdwdm5CYmFwT3FRMURWLUtXODMyWnNOZ2d4R1hzVVo3MnJZTTRRMWlaYV83M2RITFBEWTVKZ3ZPSlJJN2cxTjZ3QkxjMUtvcDlNeTZJdU5jZGN5d3pvY1JfQnprQWVKOE9BOWpEd0cxTlFYdVBhNnd4b3MyOWZ3eUxrRmJoYXF5RXdROXozLXhjZkhoVWVLM3pzYkNWVVlzSHRNUXZtNktfZFBrNHltOFJleUlOdWtORW16WnZOdGh3TkxHMndtMGh0dnM4cFpmU2ZGTG1DeExObGlqZGRwS1dtbVpfQ0lwNElDb0MzcXVDa3BhYmRaQVkxVlZCUnpjOFNDTElkMDNZdXBtV09tYWdJUk5lQlJhSHJkYXR1bFN3ZDdQTDR2dUlac3drbHgzNmdxdEZRWmtibnZXemVWV3dRMGtPQmdoTkdVOHZRNnRyWGhfTjYwTHAzcXB3VV9tUE5Zd2hXWjlUWGlvQWJLZFpOS3F5bW9EUjRWTElHSDI3Z2tVSjNEb21jOXlZeEUwVS02VkhxNE9ockdxSGFzWXFEYVdrcWFXbzR6OEcwdGd4RDQwajJGNzNFdWNsYmRLSzNsaGVOMGFfY2xJMHVjVmlfOEp5WmJFOHp0TmFGTmFuNEt3ak81ZThPbWZLQzhnOUJHeXBZMEg0b1dJM2JNZ19oYXRMRWJCZFdiNUdyam1oaVZpYkpyNDZkazkzSFpVNlpuQmdqanNvdExfdUJIRm0xdW1pY0ZuaWx0NWhfMUh6aUoxMzhyVDZHbXFEeUhhV1NiYWVPX2l5S01haEc3Wl9hMmxmN2tUS1Zka19tTGpLdjRPREJ6T0ZBSEpveFVSeHljODRxYTVmaXZtTmdRNFRJcEU2LVlqS2xlWFl6cFQ0dVVaZmtRcEM2YVFieVBCb3BOaFpVNmczelVwd3ZzQVNZZ0t2MkpEeE5XYWZSWFBaYk42RTJzUTZaejI0TllYMnVDbFV3YUxfa25BenZqa3VIWGJES0ZWeVhnQk5mS1E0MXY1M0RmcE1SaVZ2M0NtLUNqWEhaUFpSQTBWRHc0WlVQTUJQbXRxQ1NWNHlkd3VQeWRhTzBPUnRrWW9TdXR4SWdiRFYwRUJkOUt2OXJkTDNmNmN3cXF3U1Q0dGZXQlZOQzVZbFM1M240d2ZmT3k1VkwxZEFlMjNkUkRYQ2dKeW9WWkQzM3ZrQ0FmejNKc1oyVWJUN0UxQzdKX3UtZUVSbXQtUFoybTFkYmVRb2pQSmR3VUtmU0pIeXZSa2Z2QzJrSEYyZ2hpNmRIT1F6dHZrQ0NGVll3Mkp2R2dfeC1vRE1DcHNkNFZ2UlpJaHlJTnNFeFBuLVBfT1NWanRLamxydWNWNGdUUndORkZudlRzNjRGRkR6SjZmaVI3Z21mOGhVYmxSMU5iQTByMFA5eWpnVXJzckFKVEtvd2ROT3lrVkQwM0ZGSW1YU0ozWll5UnllbklBcFA1ODE2RDFkZ0tzaERTZTBJQkY5NGZIeXJGRkhSX1B0MkZ5SGl2dWNaakhJaVRjMm1vck1uRWoyNzZaRWdwVV9kZnBfaGVsOHFlOHlLUDVLdXRldzdiTWIwU0ZMc2ZFZlYzWkJ1THV3YzI0dGFYbzBjaW12cWJWRWozUUZQRU0xbkpvSWo1dldRVVRmakpHYXpjblBSNG50ZVRkWmR5M2JUMGhHNElvYnBTcGg4TTlYR2tTeGQ3S3dXd3lHZW5oRGlBNEY3dW9kR2xCZlljSXZUemFoQWRtaU9kMWU5YlFsYjF0Qmt4Tm9vdHJONmNHSUI0WEVKelI5LXNtcVRuamU3LUMybkRwTTREWjJGMmRfSFJPcmRJc3k2SUJ2UHVRZTVNWVE5aE5ySlBoOVRLclFKbGlZT1VpTDVlUlJrdU9BQ0xPMk04X0RlU19DNGdZekVTSG9tVUFaNzZHVExqZDJKWVMwaW1ROTN2M2RuYXhaWkE5R2J5ZnRsanBibEVNeGxheGN4WEdOaHdSc2tzRnhHbW0wNkFvUFhqT3paSFJqcjdleXlBS0dYWFZ2ZWNyaDVhVE83MlozTzgwbTc0Q3NmX2Y4QXJUWWYzUE81M2dBSkNhVDdzYzRrT0RPa1RoZUJ5bldNbnBGd2EyNjVNQlNlRnhXRENKaXIwaENXUmhiUWZBLXNVWTZyUFI0LXpiOUtsOGtMelZZZl9MSHFrMnRwdEFqMzhiTWlKdWRiblk1Qk9iT0RHaVdGUk90ZERHNmxzOHhtYWlEc0FWbXVxa3BhTFEwcnNWVC16ZWJDLXltaWNISlJycXkwNElyMGxyMmRRa1Vla2JsTGhjZWZLR18wczltM1ViZEdYN2NOS1p5VDkwLXVpb0I3MTRwTjk4YUtqaFA0OS1LbmRlaTRVVHdsVDMtZ2l2Szc5NlNjZU1yUzFUQTZjZUN4cmZad0dxbllpSDBHUTJsb2FrVGhFVnhDX1ZtZjF0aVFBOERRT0ZfM0I5S3d0Zjl5YWhUenFodjFoTmJNWUVfX21aSkFlaEpvVWdmeFNiLWJTMW85RHJiUjhVYnVicWZYOUZaallraUQ5VFdUcWgtMzFkSHA2TVJJbDZ3ZXB1OG5HYTBzWS1SUnZHZjBUZVM0TnN2X09JZ0QwV2U0dHJjUzhoOTctZHh2bENtTzY3Ty0yVkc2YTd5NUN4NXViZUNSNGpEOEhieEFIVEJlRm1qcFNSWHhfb2hMNmhTVTJ5LXF4Y1Z3QTRoS2VoUlVreGZVNkR5T0dFR1NTVnJSOWtZOFhvMDB5WkFpc2dZX181cG1ETGpTRzlIY20tUDhGcktfbnVZYVA2ZnBrZnJCUTRqWjhhLXozU09PUC1WaVo1MkFXb3lxaTBSM2FIWE1HVU9aaHZJTFgzczNRTG1Ea09pQkt5Ul9WSjRtdXlEcllra3RySUZtUXd5ZG1FUTNuLVp1aDlZT3JFUFhuNnM1QS1pOEVTZVhDYUlsblRHZkVHam9jOTFtSExwSnk4X1doSjNJb2poVHJrUlNMMXpFeXBfQTR4d0RRN1JQTThoZzR4c3FqZjRkUXA4VW1HYW5HWWhWNW5ncmVHZm9SVDYwMEtzMmw5MEY5RWJEQzNqVzlWaG9pRzZnWFZIbnM3ZVNObnBtN0p0Z3U4Qzd3MXF2MVI1TTdQd1ZmVjR0azE5YzkwdEpUeXR4Q3hwc2VlZFdHanVJSU1fMzY3VUJwbzdzZFZ6OEtCQ0lVZVN3am1wQ3Btc2RBMlJ1dHJ4NkozUHUxLWFUWHlaVkxuaEswYjdSYUxwbS1TWTlIN1JwUkV5LThnYWduM1FFbmZQR3FYeVdoNDNKRVJ5dXJPWDNKS2xFSGxnTjVaM0lCM250cFVnM3pBZnR2aXE0eTI0d3JEM2ZHUU8xSUIzZXF3NHBKcENTdEpSTm5TYlF5LW5zR0t6cy1zVnRSUHhzYWhCUHJhYUN4bWp2QjMxZFVLeWU1aURZeUFucTFCX1dpeEVRUmg1T3NzblBIaWpMN283TjJEVll2cXpmazNscUVRbTkyYXNyTm9LNXhZNnEzSUJxWkVnU3p0TG1NY0xiNlVIT3ZiR18tbUpGWExsNEpvTnZKYV9mR0FDMFNGMVF3S1V2eV9CWFVJUHRtc2hmWUxYQmlZNmtUQXVJWHI2QXZJcGYxVjU2NVFEaVlWanJNSkVPUlRtRFdNQWttMFR5ODRnMWNVekx1OW1KR1NxaXN3U1VLUHROeGVYRVlhZmVrUUZiZG40bnV1Rk5HUEpmaVpfZVZueXZPRWlaRjZVUjNneEJnaXc3b2IwUTJ4R0pyVTVsSGFaZThMd2VFeEVqdmtvZXZReUNMMkJEeGMzNFB2MUN0N0J5a2lPUmNIWEczUWxxeHBNNGozR1JkbVZCYVFVQlBWMi05YkMyOTVkMjJuMEZYWjE2eUNYbjZBeERxVGlwWmxfZVpWR1gwVDNIYTJLTEpHaXVpVmlWekFMd24xVUlHT1djUmxET0pNTlE3SGlXYjNhc2Z4U0dVRlF6SWhjdWNsNmF5SHN4SUQweE1wSXczQm8wV0MteFUtd1MxMG55eXl6YkdoMG5zVmxia3hIM1RMMWFQTjVnUmxteWd5RVlCNmRLZnlpdWdLQ1NqbkZhRlg5MjlVdzlHSjhSVFVvNS1kQThTcl9WdjZRVktTdnV4dlBJV0JVMGR1bklNUlV6RS11YkZJRG9zdXFUaE1GaHJHdGxtWGpQUWthNnlTZmtPZWtqSUFNbXJIOFkzVl9EcXAtRWFPTmRFaVpsNFZYemYzZ3pkVGNpZEhySjY3bHBONXlvdHRjLXpGRFVaXzNfam0wY0I1YkR1MUhTSld2VU5ZMnVYbXE5OXJxa2F2Rm81UGkzdU82RTFZUFZHb1hoZXhiSGNlWktRb0dNQjhkNzdpYWRDeWRscnJTOEpndnVid01RRzN2Rm9HajJyV2lKRnl4aU9GX3ExOFFFNjBjczNKc1JHdmwzZ0d0dG55LW9Hd2pDdThtVnRiU2tVeTM2MkhOODZsUlIwdnVDVVVHUW9pamEyamM2RGxzSWJISmVhbW1pa2JpVlM0bmRwc3pENmRYVTNFWVRJZ181QVBxUTlzUmJoaUZrUnd5enl6dThPN3pHR0lYT3p3ZG1peVhHdU9lMTNQNVBRWlpDSjRUMDRNR3R2TkFjUVZ3ZDF4LW54M0NKcTdzRWV3TVdGalRZYVhUangtRFFMZDUtdE1qYUNVbjdXTlF6Q3JNNE9aTHQwXzNva04xci1JTUhVa0JzS1dUcXk4Wm1HRjQwVWN3N3k5Z29Nc2ZtR0lndzR4SUFXUFJDRG1CaGgySHJkN184bldQT0lleXFuYVZvcDBpaDJMTTZyT2hlb3dBMzNJVUpjU25aRWF3OU1PMTBLZGRacF9CaEJTc1o0ZnprUHRYSGRxeHZ6UF9aOUlnc0pTOW83VVI1TURIQ0ZpQUJOZlctdVpZNENpVlpHT2gxb25leG15VURtLWszOU9aQ2hSMnIzZmNfbFhFVDVSNUtiT1F1ZEI5TlVzMzJQMDY5NHl1SkItd2pReTFEVnd0ZHRWUXVjVW5TRi1lZGFHYUl2NXF6RS05Q1NuZEVGdk1NXzcwNVBNczA3S1B4UThtZ19FeXBLRzNtUG0xS2VRMHRWdW90R0JVaS1NY1k1UThXLW03Mk5CV3J2Q2ZCdDNBWU1MN051eTFUZWd0VndyX3dOcXByRlJjdWpINmJ0YnNoVnM2UjcteTluZkFGaDE1R0toUVpUbGVpY2pmUFQtRDhYNURzcUo1S0d6OXhfQ3diS3h4VGZ4eldiVmFKb19QcHlJcHVMa2tNV0hpbDMtWU1JR1NMSmVQcThaaXVmV1hxelZnckJxMWxvNms5V016TV8tdzliUHFtbmJJcUtueExQeXJNM1FVRjF5RndPdHhoRHROUGNacjRZUVJNYVFFc2tjcjRYUmRsNU9zRi1vM2tiZWFsMnE4Zy16cTRuUEpxWGlWZUpKamRjN0Z2ajJnMWw4cTQ5VGJDcnJXMC1VaHJlQWdKalhEckhVNGVlLVV0dmRxQWYzLWNaZG8wNFNPV1JONWp3U0FlYlhlRUs0M1VqSUxlRWlvRzNOa3lHX2d3S2owQzBrMDNTU2xqZ2laVHhhX3J0ejlsTHJfbkQzMjMzYVNrdUVFS0Y5RWVFRTRpVWY0SVA0UlVDejBrRWl3SEg5alAzcF9KSHZEVFQ5TFU4RWdKZkVFc2xhbHV6a0ZuLVV2NTY4dDMzc0VLUUw0eUFCc3BMeG85ZmRKc0dual91eWVTUTdyb1ZsYzJwM2hvNXJZSXZRck5MMU96X0JIbkdKaEVXQlJpV2FyOGUxcHotTktySGxwMnpkRGlRQ0t0LTBNVEZsRFROOXBSR3lSLUVrOWt0WnduS0l1T0Y3aDZOMUM4Rzhfb2dGUXZHTmRWMDY0X1ZEMjM2SlhrYTI0UV9wRVZlZU5aV2RtQURRdnN5ZVpWNEdEZFRXYjlpUzJjdnNRZnpGZFhmN0MtZS1RaVRZekNSWUV4ajN4U0VMbGl4cnNDZld3WTBOQnB4b2VPaWFwMVJobk5abzZPREFpSGZXUG92NmpBNlotcFZJN3lydkZlMGNDZDRRbnNtaEdLWU9QbDUtWWdRSDVROEhCSnplS1BaaHYzMTh0eFU2NkZReTI2RzNPd2VUNE51dEN2R1pCU3ZUUV9JY2Y3RENDc1BHN1RTazZSZ2M2eFNpa2lxRHJ0QUl0M3YtMEtWUHhZUVdfR0M1ci1hcWVQbTNhbWVpQ3FCYmlzdWlabDB2WTl0VFdnVzhWaFBKQW5YQ01tTkt4cnNhRmNaMER1amozMGtCUGxYU0l1aURBcjRhblBQcXgwajJndE10RkVSZ3Y3ZXFYN1c1dVhYUU9EQms3WVhZX1lFMUMxeHRLdHVaN1FUcTA4LXFWcVl6d2o1WmpIeGUxWmI5QlRwR2RDVnZkcFlHN0ZfRWtEakpPaDdUMzRJVzJxZ1VoOG1ORTAwOGh3UHRRbWN6aE1UbzBCcVhEdDVRSmVOMFdCcTNycDhmWk1RTkl5bmtkcVBjNVRvblg5OWVpdlExWENyNTBDZ2FvdUlXSk5LZHJLZTRFbUVvdjZPaUhmT2tJMElqWGNJRlBURndtWm1zMHFGRXRzTzBXM1ZaSXFxMFpuZWFNYW5wVlFfYmJfRkJLOWlmdkdiTHEwZnEzMlRzX2dlZ0FNTEZfaFNTcGlQZm5aRTN2ekdwc3RmamtNSThET05abUF0aXczeGRvMV9uZE5ZdDNhbXhuSlBqWTMyM3lsOE5BbXBUTDVJMHc3alNhMW4yZXczR1FTSTJCaVRJN25hQjg4OURNYlBXTGtxRnRmT0RYRE10dkYza1dVcGdFSFBKTHROT004dVFJYmNweWdKNGRTX3hVXzBoVlVxb3RIS1RWWHVTQTlPbnpQMjc5QU9oZUpEcFJ2MmZ5NnFlQXE3Z3FfYzZ5V0V1cm51QmtsanYycU92UllXZG5qTEFlMXp4dDhfTjlaczFxSHlKNUdycmNFN2xvQklfM0hVZnBtVmZsWVlwMF9yaU9SU3hXQmFxdE9MUkZiUnlGOWcycE44MUV5SUw0V25iLUVmaVRUQ2lXQUhDQnVVbHhwT0FIdUIzRTFrMFJTUzBzT0NVcTBaTTNSOVBXZmNFX1c2UEhjbXFPR0lObURwZ1V5cE9SUEp1QmdOY1N2SnlJY0VGcXNnS1lOUzVPOHZqbWpBcERpSFdVYmhKcGFfbDJsc1JCMzBUclBZQWpMdTRtNnB0UTVsSUwzbTkxYVhtaTRRWlh4MTUtcWFfbW9KTXZheGZ4RTZiUXJfZUZpa2t5d2pGN2d2cTlBZkg2eTBaWTFld1c5V2Z0dVhkLThyUC1VTlVrWXd6M3ZIS29tcHZEM0NYdmJ4czZhYlRFYnpMOEl4LS1NcFRLSUk3X1hJZzh4QTV6Smdaakl2MFB2UEJYTURjSmlGcTR5enNObDNrSTZMUzVOS2JhT0d4Qy1STkRyX25LT1hZRm1iZ2F4YVRhaWxwa2RTUUNURHlHMHdQZGdaRUNiQUpBby1lcnlWWnJ3Tl9ZMy1RVkpkQUlBamNLSFRSeC1TSEd6cWR4Mjl1ZzZzQUtLVnFJcjRSTkVWeDVQcW9oNkxtNnNEZjNDeXo5WkhNdHpfLWQxd1FWWWhLOXRuNmktUGl6dVd4cml6anJ5WnJkcUs2dVBFMndxNnBWN1BZSE4xOEJvbEFXM0JFRHBPUHhCcS13b3B1cmJERWNXYmZ0NHlZZlBENEtiTjNfSkpjbW1zT0RjN3NNa2lLNU9kNE5jeVJXblBfdFBkVDNWRlhuLWNrSld6NTBtUGVqU2ZOb3VIOHhQUE1PZlpyLWNuYTQ2OEtZMUoyd1FzbW5nYThLVEpUU0JBeTZpbzRZQUFZU2lnRTBOWGNOdGdWNFhrY1VNWFFDRkNSQUVsQnRVRjVlUG83LTJlNG0yaU1NdDJpd3dQcThNXzBoaFkwTkRZTmlucGtFemF0UFRfOFNQX3Q3RENrcnozX01zdEhiN2c2djV3WkpDQ3ZsSGwyYm10VVpsXzREUTJDTUhaUUFrNzY4QUVjMGU0VzBCcWd5NnhtRVBvUlVkc1RaX0w5OFZnelpRSDBNN200NEo1UzBsbUZ1bi13VXc0M180YmpYT2M2YmRKa3JZa0xfNl82c3NRXzZoZjVyXzdQdmxmaHpMYkFRYXlDTXFid005TnlySV9FVzBOdXlOZ2lWTlZLYXlwZkhHcWhwR2NwX3ZWaHgwN3k4Tlh2N2wxTUxTdVQySnc4Ql8zRmhQUUdMbUQ1QVJSVHFCWWtqOXBvTk1qbjV0dko1cHBsMzlxOXRieW1GQmtET094c0FXdHhua2lJTURzS1psbDBaNHV5eUtJd09KMG84WUs4endCUG5mVUVDVk10WmJ3VG9aa0RVeFl4b0ZhdnYxSnN4SWU1Y21HamJRQ3RtMFlvbU53cXlpTU9Tb1dhbDUzUXpqOHRkX2hKaDQ4a0U5VG43YUctYW02OGxQX0paSjRrVDFhNklmNFZnT0tVeWpjeU9tS0U1aU1lZGJJYlIxaFpfWEd1WFBPV0RCNktxQWozZ3VIcUs1MFE0MEV0bVVqdDdtZjJsdF8tQjFITG9jUWdsU0huWGctYndHWmo0LTdCWjJpS0xxeFYxOV80OEtWMDVRd0Joal9Zc2pUOWo4NlF2M0JFMWZRMURGX0xZWFBrM1FCZUJkV2NIV2R5dDZmZklCeV9wLU9IZ3UycHU4cGd1Q19RSWVMempWUXJXWVJNeG5fQU13Uy03SWFnM2IwbUdFWUx4VlJtVWNpWHQ2N241aWJTYW4zR3Awbnh2ZUsyd0VKdm5RMk5ZMDNOOUFOU1FLWW9iZUZPYmdRZENoR0NNejAxekpKUFQ3ZmR6WmdEWW1kYmpMbHdmSVdSdl9wbU1vMTZ2QzVkenh2akZlWWJMTDVqRmtCdXd5TVdYZFhaRWc2aTBLTW1jdFkyaVUwTGY2OThaUmg3eFdsZlFoTG02Y2luVVU0bVN0RU80MWNzVjdtOWcyM29kWmlGQkR1ZThERnBmV1hHOXNiQmhKcVdtTE5KalM5ZVBDVXBmTVBqVDloaHVZVS1sVVhTdlJKU3BEQklYSjhjYm51SXpLeXl1aTVRNGQ1TkFWaEMtaFlGQ0oxR3JZdDNqYUZWSWZ3ZnVvY3pqd0g4SDNGQzJST1F3YmJFMG4xVlJUWndHbjhSc3JaQmxyWlcwVkpteDVtNXhEZG5KbGplY2xsemlaRFhpOGNER3plTlFSTVNzNHZTdi1JR1BqQk05cmJuNFJnMmFRdXVRQWRpYkRiUGRveTRuZmk2MlpUNlAxUm5LckE3ck1tcjJVYXk1R012ZUdYNHNkaGg1Q3hXUGFUSElmNTFZcER0SkZTcXFzdzhTRzd3S3hHdFNBYjFZS3h1UWduQm1sbmtRaEMxU2x6S0UyWkFyRllYNklFWi15Uk5xZlY1VDhwLVZHcF9jWmY3dTlYWC1TUkljNkV5aFRobXJUblFiVW9xTTl4NU41LWdMOHRfemp6REphdjlnUHpYVFNueEg5UlhRRUVpWmd0a2dGdVlXcm00NTFNeGpHWGhxLVJMTkxkdXBQdm11aEw5M1F5Mjl3MnNhbnhIMy1XOUdYMWJmS2J1bE1MSy01dlJhMWRMMUpuWDUzWWdWNzl0c29JcDhpOTI5TEVnVUNCaFZ4eko3ZzhNVEN2WS1NLXdyWjMwZzdhRGtqZzVUbjZVdzF0N0w5dGpDWDVMWnpYSUdFcldmY21keTg1NFhDT3pCMWNwS0R1dVhUbTJwY0NvMnhOOVphdzlQZnVQcGtySENES3ZqY3J5SWNZMDlGLTdlTExjUFJaUzY4bldoaUViRmRVNEotblo5MlJTWEdwOWg1aVZvbElEM2tRemVFTnBCYVJUVGEzMmFyVXdWQmJvZHNMZlJJZEN5OWUtekpySVNLbFNfcXMxampwX1hHcldabXdpa1preG9BdUlKa2tESi1mcDNuemh6SkRDaE1tSUpTOGl5cWplekQtajYyc2NEMUJycVJhM2stbzFGOXNib1MwLUhackgtR0hENVlORXNnWWVyRXVVbmxMUTJiaVZWdkZuZC1ua2NubFdpVnJvRzZaRFdpYm9tSlgzZUJySlJBcFNGWWJEbEpiNzJNZ3NUZy1VSWNVSTZmVExVSUM2QnBfd3pYVkVlM2h2UTkzbTktdWVkUDZDZ1N2akhscVd5LTltT0d2eUJuX1F5a0lSazVmVWtCWlJDS2FrbjdWQXd2M0ZFWXZaZ1JNUGJnY2drbjgzQTRLbjVMM1M5dFFFdHg1Q3A0R2hkLXk3cnJLcDN5Z25vTzkwYVJGNjVjVlMwNHgxbGVlS1ZzUE5IenJxZmt5aVhrREk3MWkxMGlZaFhDX0tGdTlUNWpQdjNZdzVRT3d0dnAxMEtZMEczczlrbDk5dWg3cmhveF9xdklWN0JSZndYc3hlbmpnc0p6SzJhU0NSSDU0WUxCTThtQUhDSUNQUHdVMm9PdVA5N0V3WlBnUTNlYTlMWXllcHRIaXNEYkFZTl9panFlZERwMTRPLUVacTZEMFY2dE5FVnM2dWRYenNvcXFlZmlqUDdBVl9xenBWSFZOTmJfdzE3NF9tcTB3ekUtQV9qdEMyTkUyNlMzZV9ZMmZoMGt2Y1RBOGwyTUEtMTJ5OEZ3T3BEWjlKMmZXX0FLQUV6ZmtyVXNMWEs4YkU4Q25QOUdhR1d1d1VaVmoxWWtKTDVmczM4SlEzMTl3VEdGVE1fcUNWMWtUa3BkZ0xiTENBcHphTEVCYTJyRlFJLXV0cjlOczlnaF82NjFHc3lJTWVfS3NLcVl0VEgxTEFRUTZ2TGNiZnNlN2Qzc2tXblRLdjJOdG5VcHJpRkN6d1FkcEdnT3lDQmQyREpEUlpmMTcxNUotck5JNkhtdVJBX0wyMzB1TU1CUnMxSllJTG9mNF8tbjVJam5ydHZaZV9HWndHdnZILWVXNnRUVDJLUnU0dDA3Qkd6LThYVDVWWUw3TlZRNER0ZnVFX0hmaHFDeV9MWHowb05oX3plRmdSeGJqN29Bb25Fd0FkWWFXY051NmNmbE1xeE9fZ3MyVTdYMUotcUYzbFF1bzA0dGo4dE4xcVBPcC1qZHgwcDE3UlhWRktOc1o3bXA3X3FEZ0NiZDZjZl94X19Eam5zc2VMelB2V09ndnJ5UHpDMl9EMDRiT1I5R2tnOVN1YmM4dVlFTXluOWpYa0lsYUt4dTNMckEyR2Jzbm9UN2hub3RydGc2dDRMZDRBUDgyWm53MEhiUWY5b0I4OEpCSTR0SzFqWHFVa0lKb1B2V24wZVdBcGVhakZ5elVnVjdiTGd5UHNnWWhuNzhHZEI2N2R1WERINmoyRzh3RWZSNHo3dnZjUDJESlQ5aldtTkVSVHpzU2o0QndqLWJveVlCTUlrVkZHcVVDZjFad2Y5bXVrYlNOSFRDNU9tRkptQ0NqOVVlYldpNW9keVliQUZUYnNnZlVRbnFNeURKcFN4bFhCMU04QnBKVUdKamJneFRWT1FXVDRXSmY4TDlqVU1JOG5ob2I0TEhLNXpFM1A5U0VzajBnSmtDSEw3R2V1ejlpRkFfZ25TbFppSFZyT1Yzdk1ZUXVUU3FfY3c2TGE3aXlsYmU3Wk1xMDRqRnk4ZzJrV0E5TGdhcFNzdXJyak1RbDdpSVlha0wyYXBIQjdmOTVJN3JJOFJFd1ZnUGx1THhmYkZUTGJHVUdxejFiQXYtWHlsUWxQb2NxaW9LR3lUZHZiUHhSc1Y1cTY4TjZvZm1wdGxTNkcwX05VVDVuaU41WHlKaGREbUdPLW1MZ2c5Yi1ySXdsVW9ScHdrR25DME45NmNCNU9xSE1VcG5CdF9iM1U1TldLYXZLVURLbm83Nzg1VUY3REVoUm90SEdoMzZIdlNoNHVJeTE2RTg3YXZSU0JXSkVlZTNvSjlIZVNDc09nTnN1TnZydkoybTJvLXV0SUJqNGxKc09DRF8tOUNQR3FRcjZ4ZWFUOFZwaVpobnRjUEE5Q3RQcmFHRjVoRndLaVFjSDNBWXd2eXU4MzdYNXhpYUdhN2pDSW5HemtxSWlaWnZ4YTEyYWlkNDZYR3RiLVdfbGRvN1BMbWhNbzNMNGt3eVZBV0E5ZmFrd0dWZDB5Mnp1eXVMb3F6Wl9wWkVDeEQya3BJRVloTmgwajJQWU9mbEk5clo3NHh1aXFRa0tmYlQxVWhZdXgyc3hYSHk0SUhMZ0djdWN0YzRzNWViUjZIQzE0Y19ONzlXQWpEZFduaUpWQ1VrVW5QTnk1bmZJT0FuNmhWenlVcXd6aWJoRHdDaFV1am9XU2ExQkJYbFNoZ0hWZW5VU2tMTnJsVVpHWkxZTXpmMWtiN2lnUjZpbVRobnI1alpxUFJfeUFCUl9DaUN5a0s1S3RrY2tTNFFxbm53U0oyeUdmYVFYbFNrbEJXVGJ0ajBaajdMclYtcmIwdnJoOVladkZOdWN5cjl2V2tmTW1hTHpHU0JTd2VFWEJmUTY1X3h4alJpRG50NUNaY29DWUt2TzdmalAtS050WGhZNTlsME4zLVBDQnJidHEtYmszdVlwWGQ4UGJMZVk3czlFZGFOWE03eVVodVhKRXFXUkZ0OWZCZmZfYmd4YXRZWnRxcGpLRFc3VjZNcWRrWktDVmdnWDI4QjF5eHpQb3l4WWZXLWx0Zk9hWV9mY1V3QjdlU0pDakNBVlBVcjFOdDA5dmNmbWR2YmZ6YzE4T3VmQndUeTRqZFlqUGR2ZkpRRkxaVGNBZ21iWE85YXVOdVMxdHM3dW45UjgxVVBXOWRqRmpRSExGVUdtTTZXbE9lRG1CUmE1bEZXa3pKMHpUVmNta1RHMzJtSXg5NGxhNzFyOFQ1YWlkRHFNcEwzRG40cU9jUFZnOFZnN2k2RW5HWlFsejctTGVBRG9aTGNoWlNuaks0OEVWN0NFSG9Pb2c1VXRTUWZMeXJocWJNOXVKSERVX1NrRlYwSW8yMDRMOVZibWtJbHNYaFhESW93cUk0VXlkZmNfdWNENUxVTHZHZEdaeWJyNGZ0VGp5eW42UkVLWkxScHdZNGQxQms3c003YV9Dak1BR0R3Q2FYdnp4bUhnbVoxWHBFWXl1Z3NVRnloS1I1N0U5RzkydVBxRXNOMEtYTlphLXhJNXQ1UDNhMFBGVlEzNEZmNnlMYnhPb1NCbjVORnBFQ0laUGZlSmFBLVBMRnctNXlDanNDWGg1d0psY01Cck92WHBOcFpnT29yNkxKaUZQQXJIWEhnSEtnN1hYTE1WNm9Obi1YS05BWl9IYV9Oc3pjWHkwNmVySzVNMkNudFhKQmFJRUdKUXMwT1BxNWhVQ2s3MnBfbmlsa09FN2RaZ0NqeVRuNWtaRGhYTFQyX3Z1dFpaNXExVmVPaHVKczBTTVhLNUlXRzBzY2RkUEtVejByeGlNQzRlZlFNZG9ScWJUNlkydERVY3diVFByNWdWZ0J5V1lGbW5DSmZFWXZkcWFmMVRYWERheDZyWHcyekhnLXgtLXI4WEJWQ25PbTViOUsyemRkSkRlMndxODdSR1Q2ZzlscWZWQUp0T0ZjTHJnUDlYaUtJYVZGeHFwSEVlS2ozd3gxdkVxQ1MydUxQX0xPN0hPeGdEeHJwRk5CYjlLZGdLWXFHWVBMVlpTZHUtS1ZCVHR5X3IxVXctSGxHd3pwRWpuZGRaYjljQ2N2N29VOXdjNlJXa0dOUWxMVXdMM1UxSXVZQXpoamkxcGN1dWxCSXFicjNPa3JlZXhRaWJ2Sm1OLXNkbm96UVMtZ3hhRWU3OE1XdE53aXFSUXc1VkJTdkczUnh2LU9Wd2NhcjJvdzNlZkpFQmZVMGxfN2JaSXMtejEzZVhDU3hRaG9xM0lYVGluWG5vWDBjeGZLUk1jRnBVUVphaXdoZ2xjamxGZVdVaXI4OFhOa2s0SkM5OG14MXZmUWFCUEVuV1RXTjdtQndld1kzYkd4Vk0zR0daeXhOeGhOYTdQSVZpdjNjZ3dkcXJua04tMlJLOWRraEdXeUFKX0NZNjFUNkhZSnZnSVM3T0MxZnN5ejBqTndLR0YycUJfNUJFN3JLUkRubWQxNFlWQUJTRGl5cGtreUFXcGh4UDNndW9JRktMbWQzZjZlSlhfS3dRVjFsN09sUXJNdmQ2TUY5eFpNRDNBZlgyTzdWY2lEenFBeXFuOHROMlRSbXQzTUhZakRvR0F3MklHb21wclV3UWZFaUZpMFoyME5jRmNOUkMyVUd3T1RLNl84d0ZfRXpEd2x3SDVyZzh4WDgwb2pKWWFYb3R3Nk9ZZEVMZEdGXy0yZVJqdXlJY1VYRTByYkZiQ0JENW5iYlp1Qm1uNFUtYklXMXB4d3NVQ3RMekVQbm81aEd1Y2o0RWVKbkw2YmpVNVQ4NkpFdlNrQ2sxN3g4S0FtUGNab281Nk55TFBFU2J4M1YyejQ1bHR2RkJQZEdIUTBlN0NwSmN0eVR5SFJXQ2Nna2xIaERwX0Uwc05PelRzUjJOM0tPUkNRQVpSMEUzZWZvZUNoT1RrbmRNd3FDQnVtcWFESEJfMnZFQ1R4aFlRUWdmREZkQ0JBcS1CcWNkUTd4M1lQS2JfTElpVk5MSkYxNHo3d1hCVWxmQy1idWpSOURqT19obFFGWjBIa1F6bU55dEpReU1jT1VuUXdnZmNiRm1adWhPeXlUbVBsMHRYZmt1UUtxdS1BUDJfdHUwbjZLTHhDXzdkbk9NNjY5RzJ3V0pZbld0ZHVFYThrRmZnbG9WbHJwR2NzVFk4TEd5dEQ2VE9OYXpXaEJCVWFmM0lKNUVpN2k2TnBUSjVvQUo5YUwyLWJ3OU1sQVBObk9JYkZjQjVVUEFTZ2VqVkpXdG9XSV9Cck9keUd2d1JINGk4d1RMdnRtdk1ob1dVRjdRV2pKT0Q5TEF0NW1tdVFkUHZ0d2kwTnNuVzJ3b0RrdjYxaTFpczZBNEtTYTNmb25CeFZCZExqVnBDZmxSb0FOUVRmd2p4NkZjaEJJSTNMRXR3M0gtQWcwel9EZzVMVU9zWjhYUVhNNWMzUS1tc3FhTmgyNVJzWFBpUmdjdlRvd1FMSVBTb0FkYmJkQkh6UDFLemZYcVhBLXNfeHVGTUFxN3pyX0VwZWxKZ09CckpmQU1ETmFxRU9mdlVMa0dQUDlzTEtJVXBDZTRweHM3MjlJMG9aU0xsZVdZc04xSzg1am5CREVQSU1ZZTkzOXc5MGJfdVRzVTRJYndSUUFwRkVSMFhSSXZiN3BFUzZsUnJwR19EaUs2QXlNekR4QjNrUVVCTlBpQWV5VkYxYzU2ajg5Nl92bkpwVFdxVzctXzNxOTY5d2R1Y3cxLW5fbFFNVUdxRFBRV0kzVWJtTWNZR1VJMUxhTDVNYm1Bdm04OWx4Zm42TW9hRTFoMkFRblZRcV95eENpYlhhbXRlNGtRVV9OZHNsSVhETWZwU1JJZ0Vpb3hnanY5RDdaVTBMdTYtdUM3dWo5S3RVZG9zODI2QlJfcERqUE80Z2pOR1NzYWhtWEU1Q0NtalFTX0FTbkJkQnpIWk5XWk04VS1OUzYwZEtmSFFnajNpc1NpOVZLVHlLV1d5ZnlwbkVDbGdLY1hmQnlYVF9GYnJSbjZHaXdUcU13UDdEbFV0b2VILWdRd3ZuQzRjRzdueVdxVktGQU5pXzBwZl9qcEUwUGhnZVpxOVRCclROYzdmcVVDT09IbmhFZUw0NUlmQmFvV09lLTc2cnljNnMwTkRMUklDamR1R3ZBejFMNTlpLVQ1Rm5lMlFKUTlBMTlBMklqVHFUZ3lwckpkcUt6WEpIV1Z6VzEwQmxtNXN4Y0RrNS1KbWZIdUg4R3h3WkhUdUJWM2k3YTQyaWFRN1ZycTdoUWNkQlo4VWFWT2p4VWJzc3V3Sy1jTVM1NC15ODF2ODZxWGhFT29wQlVnd3ZvUExUbmN1c1d3Z1o4NGgxU0hBYXdWLWp4TFBUbkpDd0NIX0lQSDVJNnZabXNzWUl3T21wc1N0LVM1UlB0UGZ3UHRUTHVIVnU0LS12SWs3N2lQRzlHR05rQWFDSGdhenQ4bFp1bFFGSng5X3Q4VE9JZF9pai1wX2xaN3RJMGI1cWtFV1dsSlJQc2tRT2RoeFFXNnhoTmpLTHMxZzR1emxpRE9aazNZTkdGb05HXzlmYjhES3NIcTAwQllqbnJZdUNqR3BHMVlrUmlVckpSM2NaNnRXX2NXMXc4LTFXTXpEeVNnd2I5eVdJNXppVHpDcG9ndEdJTFNNenVfMVJYdlIwa2hiUTI5bVlTTUdHVzMxMkp2YXRWeER4eVhNZFd4LUhyQldGbWZOdzJqZ0ozaUR2M21zM0NrZXZtWWdpZTN5Ulpjd0RxbUk2TFRIMlBJMHRfSFcxNHpNU3oxMVRkZEJ5WWZucDYzZ3ZfS01TdktnVFJ3WS0tUkkxN1h1dWFCOFkycER1dUFKODktMEJmV0FBSjdLblIwak9MNFlIeC0xR0JXLTRxWVUteEM3ZWxCSEplQXVHeUJfRGY5aGZXZmVoWEQyZVBkS2QxMHBmM3R5STBFOWtVZDhUQmtOX3lHdXAxVTNzTFFBdUNxUE01WWV5aWg5VmFZNEE4UWIyVG8xUEpQQzNlTWNDV2FYQUlQVEdvdjM5UmF1SWl1QXVlMEFaMkh3Ri1INjQxdnhwV1NuMHRIR1BINnNnV0VWM2tGeEJQRTJLOFZoSmcwS1k2dlNIM1preTdvSzZ1QXBrcFhrN3RTWUY2dDM1cjRNb0J6b2xHUVZsbWd6Q2w3Q2l5aVNmbF9TbGN5Y010Y3VSVzRIa1l4SjZnT01HeDZvZEFOc3lyWmhxNjZJVmRLSWNKbWRvOC1fZVhSSXV0MzhsX1FVNEg4cG13UUVWRndzTi1CSGpoT3Rxc0pVVVJ1VkhrSzlwS1VkNW1TRVVxODNEQVFHQ1Y2QWFoc2FWeDdoS1FudTNzS01uZFRMbVF6SzJwV0dDUXZsRkRDT3c4cGRBVU9DQ2FodHJQMXBDS3lEbkVSdUd3Vm5LUkFFQ1cxbWxzRklYVi1rWEtfWHdsVlFSb3lfcUVzR1BsVWZqdGpPNnl5LU5xSUVpZXB1R1l6MXY1NEJaZGR5TW1pT0hPLUo1Y0ZLUGtkY3VZSFZiR1M2bUltcmpuUXRGRjFFak14WHJWQWdWcmt6cVNadE0xUGZYNTBLZ240VEpjWnlYSE5IVzR1dUJSQ2JHS3JwYVBDWGFhT0dKdS1JQXRFMlJZamVVci1JQmtLS1cyR1BsQWRSLTlvRU9kWkx5TWZfN1QzSzhEV1RGVFJSMUhzVEw5ZWYwVjZNLWpmdjhiR1RvWklNNDFSVWhSY0VfVjk2ajhZU3Y3Zk94c0Zxa0tEREY3ZlAwUXhteHJzXzA3TGpyckxNM3JfZWdQZzJkTHQ2Z213WV8zUml0LW56cm45SE9MSDA0MjNwQ2lhYnFXWXFLM1ZfQzV0cFItb2V0ckNqWUh1bzd4cUpwUGFGUGxOV0ZMTGNUYjVaRmR6WmM0NlZkMVB5TTJkM1lFVF94czFEaTExQTBQb2I4S3dxSHBGSi04eUxvR0lpUGROSlF3ZjNHekpsQ1hmTXUyUmhiVG9iREUwLTJma1NDS2EwWFNSRkFza1dxYTBYNkRkQnBsVHllQWVJQ1VsNmZHV0p2VDBDWE9EY1JZYy1UUEdCVlQ1MFVfSkZkVkhtY2RhNWlUb0tjMXlReUZ4bDNMRjRWN1ptNWowTnU0Rl83ek5iLUxiNV9YTmtlQzZEMXk0X3dkS0FBOVdhZlFVRi1JTG9GcFduTVR5QkRwRlZIWnFJUVgzdFZ1WTI2a2dhN2ZQV2U4WWNwVlYyUzRYZ3NFOU8wYUt5S1hfVktkTlR4ako0T0RUOUM3T3RrMzJZVEtOWXl1MGEzeF9uTE43R2dnM1BiX1R3bE1ENno1elJaWktNRldudC1oNzdGN0lJNGxEREk1ZmlpelVuTXU4ZnJmT2RubXJ3TFNmQjVZT0dJYWd5MjltZmNXdE1SVnJIamJiWWFvWnlWSk1IcXVVQUlOZ05YeFEtMnhCNGYwRW9lYWtJUEdURmlQVW41RXdCZnlUUXdPRVIwMDlnSGhKSW5IT2NXVkZaMm56SVhKdzRJNnZLMXY5NWsySER5WFFGNzZVRU02cGtNT2FzVlZRdkt5RkN4U1lSdVVyOWtkMmI1UDgwMjF2WlEyN09tRWkxSmQzd0hwSWkwOXJlNGN6VE5VbFk4WVp2VmVZX05vZkdNbTlfY0YwNjhydFFMdGlzOTYxSFJuYVF4aXppV01ORDMzZkVhZ1BzRGZWVTJmMWF0dW1fRFlPRDYyMmtuZ3VaMEZ1S3Fla1d0SnBZZ2g4OVJVX1YxaFFaTG9YX3RUZ2dZLTBmeE9BclVEaElsX1dlV2d6RjB5bWpLLXpoQXJZUEtxUmhZNEJXWmIyWjgzTXdGSnNpcTBvMTkxV2NfcHlZSW9ObUppSnBnLUhOUXZ2SExrQll6TXVaLXlLUlN3ZTFuR0UxVmhOOG92LTFLLXBPU3laeWNPRTdQSExPY29pb0JEbFB1cHlFWkdSQU1wbXh5NjZqZklSUE4xMHlqdmt2NWFkLV9Sb0t5SHEwZVZIMlEtbS1zREhDZVE5czBsY0JXY2U2Y2NLZUE5OFpvaWlMWjdtRS1HcGxyUFRCeXY2UlRHZ0E4TV9BUFR1eXNjbzQtNnRqYmRmZDMwU2kwR0x5TWN4Z2RZcGhEV3U0SkZKNDIxcFhDVmR6X3RTZEMwb09RaXowVkxqOHFxaDBPejd3Vjd4UlFWSGdmYjJUcmVZT25odTZ1RUpCVWZ5akxISTVBYUk1dHA0Um1wUG14LVJwODNUVldzSGJUbF81VGVvUjBtUlhxSDhTSk9uV1Z6N1M0S1JCdV9Od3YyM2ZXTlZrcVFlMnVoVzhOamJyMUNRbENtTURyQTRfa1NqcDJEZUE0YzlIMzNMc1drbXZhRGZzN3BqMGxHZGJWMWowRWlSYmVNek54SVBwelRJelhFeFVqS01QUzlwR0tybEYwZkotWTZzLWNueEFnTm5XZ1pTVFV3Zkh4cVRMdW5KNUZ2N00xWHJmQTd4ZGFYUjR0aHp5bEFrWDBicjd4VDBBY0U0SlhtVm1yc3p1LTFmLXpEajVYS2d6eVVSWmNvZFlUZG85R2wyclkxeHlfZ291LWNhdzVIWDMxTWxCZ0pUSTg4YUVPRDQzWGdScE9GVVF5RlFjQjZrUE9HNW9wdFVLTlBnWkV5c19QUDBVZFk4dnZwNF81VTdiNlhGOWpLQllMMlA1UDJacG9FVlRDbnd3MGtjT0hKcDJHeHZhVHBQc0R2YmExdW5qMVA2Y1hKcU9BWHVLdGFrUHZ6SHVmNW9YV19RMERqS091bklDN2lBbjZJN1BSa25wODJPcG5XZzBvZnl1bjZmS3dySmw4aUFzZ2t5RzFpQTY0UnNLSldKTjZOT2lXUmtMYlFRcUk2WGdEUGY1WDdWbHVzNFlqNFlSR2ViQ1IwSnpKVUNFclZIOC1TN0d6LWNiVjlDeFd1bi1wd1pBenJFeFBTZHFrMHNBSWx4U0dYaWM0MTJWRUVRMl9lVjI5OW9iVUEwcDBVV2hxM3FKRDc3WVhlSE0waXlmNWo2cG9EVzJIelJsZHNIbl93dzcyNHdyZ1hOZlpDbU53eVpaSDNVV3hGVnRMcmthaVM1b3EyekFiMmJySEttbjhBZmVKS1U4WDJrQlBxY2E1ZkFpSVN1WU1wZFNraXVvRmVLcndOMmNraFdOUTBneDNSS1poaFB4MDVJZzVzMDNqNUZERHk0Tm41SXZfdUx0ZjZkZmJxVkhldzZlRzJwY01qYS1UbEZzRXVrMGN3SDB5QWdpVUg1WUlPbHRnMUo0UE00ei05Vy1OWDhXUmgteFBKbEtRRkF0ZHhMRGpkZmlId0ZzSmpucndsbzNGMlBJQ0c5NTNialVCNWw5czhrdjNiODk4SE9RdEdZMWh4WnNTQmpDcjl5X0ZkVmREbThVRktVMWowbGVKajVpcm81ZWVrcjZ6V3hIOFdmVF84QnMwaFNyR2FneGxSVXRDZjlTTDBhUFlIUHJ6N1JIb3VBMmNyUnMtYjBWS0JEU0V1cWNYS0dHTmoybXZ0cVBrUzV0aVZuMkZDRnp1a3FXUS1MMExuajlRUURJNlo0TDdzb25EZThJaGduSmFYWUtwUlQ0V21fNHUwLUV4LXByR1dURnZsd19PQ2E3Q2RUa01WanJXWmVLblZxa2NnZ1FEUkhXaDZwczJ1a0Utc043a2pvVUt3eWFLblpMVU84SXRPMFUzdnNpc0NuVTZwZFBEaHB6cWNqVTNROGJ4UlJ3c0pNVWl3b19EUF9xbGNuSUdYakpseEdJVTBROFZWZG02aHNVZmgxT25qYWVISGkwUklnaEJJNDk4RjQ0WUxWNHpXS3pvVzNWSG5hWXBJc2h2ZnJoZ3VrbjZpNEVoR0xaeHlwT2hYclBUOVdzM252aklQNWlYUThwVHdOLUtqNV9kYk96NU9kMFlMV3ZnMTYxeDNScUVyNmRQdUxzNkhXQk5qR1FIWkw4QUN1Rk5NUzdhd0xQY0puOU5wSTJFLXJnbVZaR051Rl9LYjdhenphS19pNUN2TElKVGFJSmpFMTZmNEdObUR2Q0lXc3BTTDVWa3hCSFlyM29HbVU2UjU4cHhlQVNqbnMzaWhNQVdWdHcyUk5jd2RIS1ZGOFdGczBZa3A0ZEhVa0FZWVYwTWVUM3lBRVhfUktZc2VVRlJrSElhQ3FFQXpJMFB6eDBLcmNGdkxwRkk4VFppUGJTVWNfa2JiMlFXM0ZFZDJyd3BabE1ZWmtQb3ItcGpManpxM19IZVpWbktMOGMwMmdoWVdlT1NUYjJIcTBrYXBsc0pua0pELVdOWHRudHkzNVdiQnFDTHh6d1FYUm9TM2FxZ0Y1anJFVTQ4LUxZd1RJcDVIcVJJVUlCaWR0M2V0UXBRRlZRbkVoQTVIcnFqRjF3SHR6ZWJlZGROU3FMSWZwTGdwOTVFbnBhSjNzUmdkVV91YXpFMTd1bUVPZXpwcTNkMkJrNGM5RmxHSW1KU2JXcHBzZEY3YXlOTUFSenk2V1h5SEFYc2ozQ3NRRjU3ODdVeHdyYmNlelR1eXhRSVZ0cU9OMkktMnZDLUV4ckJFV2RXREVkcnVXek1PLUhWQ3NTZnp1UUZUa3R4TFI4b0VBNUpTRDdrOVlHWHltR3FEdC1kd0JDN28tTnZjTG4tNmVNUFlzdi04MVB1bWhLSVlhV0M2d0VuTTcwZVpEc3VXcTlwVzBlQ0c4aGFNLTczYTVGZkxwN0FfbmVoNGlhVGh2NDR0Tmdzd1FXV1VObVJxLS04ejFvSXdFRG5MTllETnZtNHExcDVMOXRObU52U1VKX0gtWnVjVGZZRW1BUUt0UUZVLWotSmE3SjFEdklsVTNiaGFfRklaZEZMMmZSSHo5eFBmSDhFY3lrRnk4RXNfQmo4M3V1VWhqMUxHdjFZUm5rNFlrbDVFajB0ZXpORVcxUWotR1RUX0dhUW1HQ2Y2eEs4azYzQzl4RGg0Nl9YY2l1dVR1TEdIVURXVjFKaks0WEM4QWN1bWhIcUpvNGdoWVVqdW1CVzU4ZmZOdmIyVER1YjdpVDVlVkVmSG1rcVRXLTFzUml2TVpjRzk1U0IxRndsN1JHVUhPamRMRHlXcm1uUHRZVmJzVlktcFBZX1QwbUNXVUNJRWVOSlZBNzlDRFp1SkVnenN0VWNRb1ZKZnE0QXFOV2dQblRsN1Z1MTZ4MkdOMGhtTU1BR3dTX25YRjZrLU02Sl9XbG9nV0pPUEdfa09wTFZLaTRBUHowVG8tY3lVMi11OVZjcjM0dTJDZ3hTMWlyeGdjVF94Rkhvc3VOLXYySktsbmpPOXhERWgyeVQ5ZDFaTVNSMzFXRHMwYUZYdzFzXzI4aGpLQnBSRVdaOWZjRHFQRVVBbWFnOFpKOGs4OUtrMUlpV3VQSkxNMDI3MUxnVjZzclAxS3pndnE3U0JPYTlfOXVDQXRoV2d4eTZ5MTRnSkpHSUFra3k4WlpwaTNkN0VQVzJFcnhPbkNMMzR2TzhpbnItY1IyYlBhOWtiOFRZNzdrOVBGWUxJS0lGN0g4YUZtSnJxNDdIZS1yNk1EMWF4VDBuVVhpQlMxNDYwNHoxNXNOdEtlZFpVRDYxZ1JIU0VWQTNVSVpTMkRqcWQzenZXWl91a3ExSkc4b0JPay1wb2x4Yks4TmdpSTZ6QW15eXAxU0ozQWlQSG4xT1dRcE5falhsNU1STWpuMm9mSTVJSGtIS1pnQnR3MlpUdDVCVkE4VXNsaGhWZDVmcTJEZnlNbG96U0JOWnE2dHVfUklwd2Z5SDFnd0x5UzJta2QzTjZSQjhEbEhqVGQ2NlE0ZWVXcTFpQUllUlV2REFHSmdVZWZoVFpHVE9XSDliTEZscGR5cUJQd3Zrc3VFdDZsako4cWhBZ05FT1RLNndGSzRjVGt4eHkzZFZWVUI5VGI0OEdkZ0pHT3VmTHdZX3pLN0FhRndvQ0NBRUtCUWdNRUxBSkNnUUlEUkFLQ2dRSURoQVJLaEJIWnpTNUQzQkpmcVQ3WkNTRnAwd3caIPBiu4w1/+VyV+fkvvub3j3DQPd6S9coOJhRB79aSXUg"};
