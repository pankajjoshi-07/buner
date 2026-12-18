/* 67Movies resolver plugin. Network and quality capabilities are provided by Android. */
globalThis.resolverPlugin = {
  id: "67movies",
  version: "1.0.50",

  listServers: withResolverExecutionTimeout(async () => {
    return {
      provider: "67movies",
      servers: SIXTY_SEVEN_MOVIES_SERVER_CATALOG.map(([identifier, displayName]) => ({
        id: identifier,
        display_name: displayName,
      })),
    };
  }),

  resolve: withResolverExecutionTimeout(async (input, capabilities) => {
    capabilities = { ...capabilities,
      selectedPlaybackServer: input.purpose !== "download" && Boolean(input.selected_server),
      preferredPlaybackHeight: input.purpose === "download" ? null
        : (Number(input.preferred_height) > 0 ? Number(input.preferred_height) : 360),
    };
    const startedAt = Date.now();
    const logs = [];
    const log = (message) => {
      const line = String(message);
      logs.push(line);
      capabilities.log(line);
    };
    const reference = String(input.ref || "").trim();
    const referenceMatch = reference.match(/^(movie|tv)\/(\d+)$/);
    if (!referenceMatch) {
      throw new Error("67Movies input must be movie/{id} or tv/{id}");
    }
    const mediaType = referenceMatch[1];
    const tmdbIdentifier = referenceMatch[2];
    const season = positiveIntegerOrNull(input.season);
    const episode = positiveIntegerOrNull(input.episode);
    if (mediaType === "tv" && (season == null || episode == null)) {
      throw new Error("67Movies television input requires season and episode");
    }
    const purpose = input.purpose === "download" ? "download" : "playback";
    const expectedDurationSecondsValue = positiveNumberOrNull(
      input.expected_duration_seconds,
    );
    const requestTimeoutMilliseconds = configuredRequestTimeout(capabilities);

    // Cached display data is free; only metadata-dependent adapters may start its network request.
    let metadata = readCachedMetadata(reference, capabilities);
    let title = metadata ? metadata.title : String(input.title || "").trim() || reference;
    let metadataRequest = null;

    const selectedServer = canonicalServerIdentifier(input.selected_server);
    const usesSelectedServer = selectedServer.length > 0;
    const excludedServerNames = normalizedExcludedServerNames(input.excluded_servers);
    const excludedMediaHosts = normalizedExcludedMediaHosts(input.excluded_media_hosts);
    const targetEligibleCdnCount = usesSelectedServer
      ? 1
      :
      purpose === "download" &&
        (excludedServerNames.size > 0 || excludedMediaHosts.size > 0)
        ? 1
        : TARGET_ELIGIBLE_CDN_COUNT;
    const configuredServerOrder = purpose === "download"
      ? SIXTY_SEVEN_MOVIES_DOWNLOAD_SERVER_ORDER.slice()
      : SIXTY_SEVEN_MOVIES_PLAYBACK_SERVER_ORDER.slice();
    if (usesSelectedServer && !configuredServerOrder.includes(selectedServer)) {
      throw new Error(`67Movies server is unavailable: ${selectedServer}`);
    }
    const coldStartOrder = usesSelectedServer
      ? [selectedServer]
      : configuredServerOrder.filter((server) => !excludedServerNames.has(server));
    const retryableExcludedServers = purpose === "download" && !usesSelectedServer && excludedMediaHosts.size > 0
      ? configuredServerOrder.filter((server) => excludedServerNames.has(server))
      : [];
    const requestedRanking = purpose === "download" && !usesSelectedServer && typeof capabilities.rankServers === "function"
      ? await capabilities.rankServers("67movies", coldStartOrder.slice())
      : coldStartOrder;
    const rankedServers = normalizedRanking(requestedRanking, coldStartOrder)
      .concat(retryableExcludedServers);
    // Playback tries the website's default first, then other servers only if it fails.
    log(`servers:ready count=${rankedServers.length}`);

    const sourceByCandidateIdentity = new Map();
    const validatedEligibleMediaHosts = new Set();
    const resolutionResults = [];
    const serverQualityObservations = [];
    const activeServerRequests = new Map();
    const pendingServers = rankedServers.slice();
    const resolvedSourceFamilies = new Set();
    let hasUnknownDurationFallback = false;
    let hasHighResolutionFallback = false;
    const durationSearchDeadlineMilliseconds =
      startedAt + SOURCE_DURATION_SEARCH_TIMEOUT_MILLISECONDS;

    let isResolutionActive = true;
    const canProcessCandidates = () => isResolutionActive &&
      (!(hasUnknownDurationFallback || hasHighResolutionFallback) ||
        Date.now() < durationSearchDeadlineMilliseconds);
    const acceptCandidates = (server, candidates) => {
      if (!canProcessCandidates()) return;
      let addedValidatedEligibleSource = false;
      candidates.forEach((candidate) => {
        const excludedCandidate = excludedMediaHosts.has(candidate.mediaHost) ||
          (!candidate.mediaHost && excludedServerNames.has(server));
        if (excludedCandidate) {
          log(
            `server:excluded name=${server} cdn=${candidate.mediaHost}`,
          );
          return;
        }
        if (sourceByCandidateIdentity.has(candidate.identity)) return;
        sourceByCandidateIdentity.set(candidate.identity, candidate.stream);
        const durationConfidence = sourceDurationConfidence(
          candidate.stream,
          expectedDurationSecondsValue,
        );
        const isHighResolutionFallback = purpose === "playback" &&
          isHighResolutionOnlyStream(candidate.stream);
        if (candidate.eligible && isHighResolutionFallback &&
          durationConfidence !== DURATION_CONFIDENCE_REJECTED) {
          hasHighResolutionFallback = true;
          log(`server:high_resolution_fallback name=${server}`);
        }
        if (
          candidate.eligible &&
          !isHighResolutionFallback &&
          isValidatedDurationConfidence(durationConfidence)
        ) {
          validatedEligibleMediaHosts.add(candidate.mediaHost);
          resolvedSourceFamilies.add(serverSourceFamily(server));
          addedValidatedEligibleSource = true;
        } else if (candidate.eligible && durationConfidence === DURATION_CONFIDENCE_UNKNOWN) {
          hasUnknownDurationFallback = true;
          log(`server:duration_unknown name=${server}`);
        } else if (candidate.eligible && !isHighResolutionFallback) {
          log(`server:duration_rejected name=${server}`);
        }
        log(
          `server:ready name=${server} ` +
          `cdn=${candidate.mediaHost} status=${candidate.cdnAssessment.status}`,
        );
      });
      if (
        purpose === "playback" &&
        addedValidatedEligibleSource &&
        typeof capabilities.emitResult === "function"
      ) {
        capabilities.emitResult(buildResult({
          input,
          title,
          rankedServers,
          sourceByCandidateIdentity,
          logs,
          startedAt,
          eligibleOnly: true,
        }));
      }
      return addedValidatedEligibleSource;
    };

    const loadRequiredMetadata = () => {
      if (metadata) return Promise.resolve(metadata);
      if (!metadataRequest) {
        log(`details:start type=${mediaType}`);
        metadataRequest = loadMetadata({ mediaType, tmdbIdentifier, purpose, capabilities, requestTimeoutMilliseconds })
          .then(value => {
            if (!isResolutionActive) return null;
            metadata = value;
            title = value.title;
            log("details:ready");
            return value;
          }).catch(error => {
            if (isResolutionActive) log(`details:unavailable reason=${error?.message || "request_failed"}`);
            return null;
          });
      }
      return metadataRequest;
    };

    if (purpose === "playback") {
      for (const server of rankedServers) {
        log(`server:start name=${server}`);
        const serverMetadata = METADATA_DEPENDENT_SERVERS.has(server)
          ? await loadRequiredMetadata() : metadata;
        let rejectedDuration = false;
        let acceptingSources = true;
        const serverStartedAt = Date.now();
        const acceptSources = sources => {
          if (!acceptingSources) return;
          for (const [sourceIndex, source] of sources.entries()) {
            const sourceMetadata = mediaMetadataFromSource(source);
            if (!isResolverCompatibleSource(server, sourceMetadata) ||
                excludedMediaHosts.has(sourceMetadata.mediaHost)) continue;
            const identity = sourceCandidateIdentity(source, sourceMetadata.format);
            const stream = streamFromSource({ source, sourceIndex, server, metadata: sourceMetadata,
              resolverElapsedMilliseconds: Math.max(0, Date.now() - serverStartedAt), candidateIdentity: identity,
              cdnAssessment: unknownCdnAssessment(sourceMetadata.mediaHost) });
            if (sourceDurationConfidence(stream, expectedDurationSecondsValue) === DURATION_CONFIDENCE_REJECTED) {
              rejectedDuration = true;
              continue;
            }
            sourceByCandidateIdentity.set(identity, stream);
          }
        };
        let finishFirstSource;
        const firstSource = new Promise(resolve => { finishFirstSource = resolve; });
        const resolutionRequest = resolveServer({
          server, mediaType, tmdbIdentifier, metadata: serverMetadata, season, episode,
          purpose, capabilities, requestTimeoutMilliseconds,
          onSources: server === "cinezo" ? sources => {
            acceptSources(sources);
            if (sourceByCandidateIdentity.size) {
              acceptingSources = false;
              finishFirstSource({ sources: [], failure: "", elapsedMilliseconds: Math.max(0, Date.now() - serverStartedAt) });
            }
          } : null,
        });
        const resolution = server === "cinezo"
          ? await Promise.race([resolutionRequest, firstSource]) : await resolutionRequest;
        acceptSources(resolution.sources);
        acceptingSources = false;
        resolutionResults.push({ server, elapsedMilliseconds: resolution.elapsedMilliseconds,
          sourceCount: sourceByCandidateIdentity.size,
          failure: sourceByCandidateIdentity.size ? "" : rejectedDuration
            ? "implausible_duration" : resolution.failure || "no_compatible_sources" });
        if (sourceByCandidateIdentity.size) {
          log(`server:player_handoff name=${server} streams=${sourceByCandidateIdentity.size}`);
          break;
        }
      }
      return buildResult({ input, title, rankedServers, sourceByCandidateIdentity,
        logs, startedAt, resolutionResults });
    }

    const launchNextServer = (server) => {
      const activeRequest = resolveAndAssessServer({
        server,
        mediaType,
        tmdbIdentifier,
        metadata,
        loadRequiredMetadata,
        season,
        episode,
        purpose,
        capabilities,
        requestTimeoutMilliseconds,
        useQualityAssessment: !usesSelectedServer,
        canProcessCandidates,
        onCandidate: (candidate) => acceptCandidates(server, [candidate]),
      }).then((outcome) => ({ server, outcome }));
      activeServerRequests.set(server, activeRequest);
      log(`server:start name=${server}`);
    };
    const replenishServerRequests = () => {
      while (
        pendingServers.length > 0 &&
        activeServerRequests.size < (usesSelectedServer ? 1 : CONCURRENT_SERVER_REQUEST_COUNT) &&
        validatedEligibleMediaHosts.size < targetEligibleCdnCount
      ) {
        const nextIndex = pendingServers.findIndex((server) =>
          resolvedSourceFamilies.has(serverSourceFamily(server)) ||
          ![...activeServerRequests.keys()].some((activeServer) =>
            serverSourceFamily(activeServer) === serverSourceFamily(server)));
        if (nextIndex < 0) break;
        const [server] = pendingServers.splice(nextIndex, 1);
        if (resolvedSourceFamilies.has(serverSourceFamily(server))) {
          log(`server:shared_source_skipped name=${server}`);
          continue;
        }
        launchNextServer(server);
      }
    };

    try {
      replenishServerRequests();
      while (activeServerRequests.size > 0) {
        const completedRequest = await nextCompletedServerRequest({
          activeServerRequests,
          deadlineMilliseconds: hasUnknownDurationFallback || hasHighResolutionFallback
            ? durationSearchDeadlineMilliseconds
            : null,
        });
        if (completedRequest == null) {
          log("servers:duration_search_deadline_reached");
          break;
        }
        activeServerRequests.delete(completedRequest.server);
        const { outcome } = completedRequest;
        resolutionResults.push(outcome.resolutionResult);
        serverQualityObservations.push(outcome.serverQualityObservation);
        acceptCandidates(completedRequest.server, outcome.candidates);
        const reachedEligibleCdnTarget =
          validatedEligibleMediaHosts.size >= targetEligibleCdnCount;
        const completedServerHasValidatedSource = outcome.candidates.some((candidate) =>
          candidate.eligible &&
          sourceByCandidateIdentity.has(candidate.identity) &&
          (purpose === "download" || !isHighResolutionOnlyStream(candidate.stream)) &&
          isValidatedDurationConfidence(sourceDurationConfidence(
            candidate.stream, expectedDurationSecondsValue,
          )));
        if (reachedEligibleCdnTarget && completedServerHasValidatedSource) {
          log(`servers:target_reached count=${validatedEligibleMediaHosts.size}`);
          break;
        }
        replenishServerRequests();
      }
    } finally {
      isResolutionActive = false;
    }
    if (!usesSelectedServer) {
      await recordAggregatedServerResults(
        capabilities,
        observationsWithAcceptedDuration(
          serverQualityObservations,
          sourceByCandidateIdentity.values(),
          expectedDurationSecondsValue,
        ),
      );
    }
    log(`servers:done streams=${sourceByCandidateIdentity.size}`);
    return buildResult({
      input,
      title,
      rankedServers,
      sourceByCandidateIdentity,
      logs,
      startedAt,
      resolutionResults,
    });
  }),
};

function withResolverExecutionTimeout(operation) {
  return async (input, capabilities = {}) => {
    const deadlineMilliseconds = Date.now() + RESOLVER_EXECUTION_TIMEOUT_MILLISECONDS;
    let isExecutionActive = true;
    let timeoutIdentifier;
    const requireActiveExecution = () => {
      if (!isExecutionActive || Date.now() >= deadlineMilliseconds) {
        throw new Error("resolver_timeout");
      }
    };
    const guardedCapabilities = { ...capabilities };
    Object.keys(guardedCapabilities).forEach((name) => {
      const capability = capabilities[name];
      if (typeof capability !== "function") return;
      guardedCapabilities[name] = (...parameters) => {
        requireActiveExecution();
        const result = capability.apply(capabilities, parameters);
        if (result && typeof result.then === "function") {
          return result.then((value) => {
            requireActiveExecution();
            return value;
          });
        }
        return result;
      };
    });
    const timeout = new Promise((_, reject) => {
      timeoutIdentifier = setTimeout(() => {
        isExecutionActive = false;
        reject(new Error("resolver_timeout"));
      }, RESOLVER_EXECUTION_TIMEOUT_MILLISECONDS);
    });
    try {
      return await Promise.race([
        operation(input, guardedCapabilities).then((result) => {
          requireActiveExecution();
          return result;
        }),
        timeout,
      ]);
    } finally {
      isExecutionActive = false;
      clearTimeout(timeoutIdentifier);
    }
  };
}

// Only collapse explicitly labelled siblings after an accepted master proves coverage.
// Unknown qualities, different transports and fixed-quality lists retain their probes.
async function inspectSourceCandidates(sources, purpose, capabilities, inspectSource) {
  const groups = new Map();
  sources.forEach((source, sourceIndex) => {
    const metadata = mediaMetadataFromSource(source);
    const qualityMatch = String(source.quality || "").match(/^(\d{3,4})p?$/i);
    const height = qualityMatch ? Number(qualityMatch[1]) : null;
    const grouped = purpose === "playback" && capabilities.selectedPlaybackServer &&
      height != null && metadata.mediaHost && metadata.format === "hls";
    const headers = Object.entries(source.headers || {}).sort(([left], [right]) => left.localeCompare(right));
    const label = String(source.label || source.name || "").trim();
    const family = grouped ? JSON.stringify([new URL(source.url).origin, metadata.format, headers,
      source.language || "", /^\d{3,4}p?$/i.test(label) ? "" : label,
      source.codecs || "", source.type || source.advertisedFormat || "",
    ]) : `source-${sourceIndex}`;
    if (!groups.has(family)) groups.set(family, []);
    groups.get(family).push({ source, sourceIndex, height });
  });
  const hasQualitySiblings = [...groups.values()].some(siblings =>
    new Set(siblings.map(entry => entry.height)).size > 1);
  if (!hasQualitySiblings) {
    let nextSourceIndex = 0;
    await Promise.all(Array.from({ length: Math.min(MAXIMUM_CONCURRENT_SOURCE_PROBE_COUNT, sources.length) }, async () => {
      while (nextSourceIndex < sources.length) {
        const sourceIndex = nextSourceIndex++;
        await inspectSource(sources[sourceIndex], sourceIndex);
      }
    }));
    return;
  }
  const pending = [];
  groups.forEach((siblings) => {
    if (new Set(siblings.map(entry => entry.height)).size < 2) {
      pending.push(...siblings);
      return;
    }
    const preferredHeight = capabilities.preferredPlaybackHeight;
    if (preferredHeight > 0 && siblings.length > 1) {
      siblings.sort((left, right) => Math.abs(left.height - preferredHeight) -
        Math.abs(right.height - preferredHeight) || left.height - right.height);
    }
    pending.push({ ...siblings[0], siblings: siblings.slice(1) });
  });
  const active = new Set();
  while (pending.length || active.size) {
    while (pending.length && active.size < MAXIMUM_CONCURRENT_SOURCE_PROBE_COUNT) {
      const entry = pending.shift();
      const inspection = Promise.resolve().then(() => inspectSource(entry.source, entry.sourceIndex))
        .then((acceptedSource) => {
          const heights = acceptedSource && acceptedSource.manifestQualityHeights || [];
          const covered = heights.length > 1 && acceptedSource.url === entry.source.url ? heights : [];
          (entry.siblings || []).forEach((sibling) => {
            if (!covered.includes(sibling.height)) pending.push(sibling);
            else if (typeof capabilities.log === "function") {
              capabilities.log(`source:probe_skipped height=${sibling.height} reason=validated_master_coverage`);
            }
          });
        }).finally(() => active.delete(inspection));
      active.add(inspection);
    }
    if (active.size) await Promise.race(active);
  }
}

function hlsManifestQualityHeights(manifestBody, parentManifestUrl) {
  return [...new Set(hlsManifestVariants(manifestBody, parentManifestUrl)
    .map(variant => variant.height).filter(height => height > 0))].sort((left, right) => left - right);
}

async function resolveAndAssessServer({
  server,
  mediaType,
  tmdbIdentifier,
  metadata,
  loadRequiredMetadata,
  season,
  episode,
  purpose,
  capabilities,
  requestTimeoutMilliseconds,
  useQualityAssessment,
  canProcessCandidates,
  onCandidate,
}) {
  const startedAt = Date.now();
  let resolutionResult;
  let isServerActive = true;
  let finishValidatedPlayback;
  const validatedPlayback = new Promise(resolve => { finishValidatedPlayback = resolve; });
  const canInspect = () => isServerActive && canProcessCandidates();
  const streamsSources = server === "cinezo" && purpose === "playback";
  let streamedSourceCount = 0;
  const candidatesBySourceIndex = [];
  const candidateCapabilities = {
    ...capabilities,
    request(request) {
      if (!canInspect()) return Promise.reject(new Error("resolution_finished"));
      return capabilities.request(request);
    },
  };
  const inspectCandidate = async (originalSource, sourceIndex) => {
    if (!canInspect()) return null;
    if (!isResolverCompatibleSource(server, mediaMetadataFromSource(originalSource))) return null;
    const source = await sourceWithManifestMetadata({
      source: originalSource,
      purpose,
      capabilities: candidateCapabilities,
      requestTimeoutMilliseconds,
    });
    if (!source || !canInspect()) return null;
    const sourceMetadata = mediaMetadataFromSource(source);
    const observedCdnAssessment = useQualityAssessment
      ? await assessCdnHost(sourceMetadata.mediaHost, capabilities)
      : unknownCdnAssessment(sourceMetadata.mediaHost);
    if (!canInspect()) return null;
    const cdnAssessment = resolverCompatibleCdnAssessment(server, sourceMetadata, observedCdnAssessment);
    const identity = sourceCandidateIdentity(source, sourceMetadata.format);
    const candidate = {
      identity,
      mediaHost: sourceMetadata.mediaHost,
      cdnAssessment,
      eligible: isEligibleCdnStatus(cdnAssessment.status),
      stream: streamFromSource({
        source,
        sourceIndex,
        server,
        metadata: sourceMetadata,
        resolverElapsedMilliseconds: Math.max(0, Date.now() - startedAt),
        candidateIdentity: identity,
        cdnAssessment,
      }),
    };
    candidatesBySourceIndex[sourceIndex] = candidate;
    const accepted = onCandidate(candidate);
    if (streamsSources && capabilities.selectedPlaybackServer && accepted) {
      isServerActive = false;
      finishValidatedPlayback();
    }
    return accepted ? source : null;
  };
  const completeResolution = async () => {
    const serverMetadata = METADATA_DEPENDENT_SERVERS.has(server) && typeof loadRequiredMetadata === "function"
      ? await loadRequiredMetadata() : metadata;
    if (!canInspect()) return;
    resolutionResult = await resolveServer({
      server, mediaType, tmdbIdentifier, metadata: serverMetadata, season, episode, purpose,
      capabilities: candidateCapabilities, requestTimeoutMilliseconds,
      onSources: streamsSources ? async sources => {
        for (const source of sources) await inspectCandidate(source, streamedSourceCount++);
      } : null,
    });
    if (!streamsSources) await inspectSourceCandidates(resolutionResult.sources, purpose, candidateCapabilities, inspectCandidate);
  };
  try {
    await Promise.race([completeResolution(), validatedPlayback]);
  } finally {
    isServerActive = false;
  }
  const candidates = candidatesBySourceIndex.filter((candidate) => candidate != null);
  const elapsedMilliseconds = Math.max(0, Date.now() - startedAt);
  const failure = candidates.length ? "" : resolutionResult?.failure || (resolutionResult?.sources.length ? "no_compatible_sources" : "no_sources");
  return {
    resolutionResult: {
      server,
      elapsedMilliseconds,
      sourceCount: candidates.length,
      failure,
    },
    candidates,
    serverQualityObservation: {
      provider: "67movies",
      server,
      successful: candidates.length > 0,
      elapsedMilliseconds,
      failure,
    },
  };
}

async function assessCdnHost(mediaHost, capabilities) {
  if (!mediaHost || typeof capabilities.assessCdnHosts !== "function") {
    return unknownCdnAssessment(mediaHost);
  }
  try {
    const assessments = await capabilities.assessCdnHosts([mediaHost]);
    const assessment = Array.isArray(assessments) ? assessments[0] : null;
    const status = String(assessment && assessment.status || "unknown").toLowerCase();
    return {
      mediaHost,
      status: ["unknown", "qualified", "degraded", "suppressed"].includes(status)
        ? status
        : "unknown",
      score: Number.isFinite(Number(assessment && assessment.score))
        ? Number(assessment.score)
        : 0.5,
    };
  } catch (_) {
    return unknownCdnAssessment(mediaHost);
  }
}

function unknownCdnAssessment(mediaHost) {
  return { mediaHost, status: "unknown", score: 0.5 };
}

function isEligibleCdnStatus(status) {
  return status === "unknown" || status === "qualified";
}

function resolverCompatibleCdnAssessment(server, sourceMetadata, cdnAssessment) {
  // Cinezo's progressive fallback can encode 5.1 AAC with channel configuration zero and a
  // Program Config Element. Samsung MediaCodec and the bundled FFmpeg build both fail on the
  // resulting MP4, while Cinezo's DASH and HLS variants carry equivalent playable content.
  if (server === "cinezo" && sourceMetadata.format === "mp4") {
    return {
      ...cdnAssessment,
      status: "suppressed",
      score: 0,
    };
  }
  return cdnAssessment;
}

function isResolverCompatibleSource(server, sourceMetadata) {
  return !(server === "cinezo" && sourceMetadata.format === "mp4");
}

async function loadMetadata({
  mediaType,
  tmdbIdentifier,
  purpose,
  capabilities,
  requestTimeoutMilliseconds,
}) {
  const reference = `${mediaType}/${tmdbIdentifier}`;
  const cached = readCachedMetadata(reference, capabilities);
  if (cached) return cached;
  const state = readMetadataBackoff(capabilities);
  const now = Date.now();
  if (Number.isFinite(state.blockedAtMilliseconds) && Number.isFinite(state.retryAtMilliseconds) &&
      now >= state.blockedAtMilliseconds && now < state.retryAtMilliseconds) {
    throw new Error("metadata_rate_limited");
  }
  const response = await requestWithRetry({ capabilities, purpose,
    request: { method: "GET",
      url: `${METADATA_API_BASE_URL}/${mediaType}/${tmdbIdentifier}?append_to_response=external_ids`,
      headers: apiHeaders(SIXTY_SEVEN_MOVIES_SITE_ORIGIN),
    }, timeoutMilliseconds: requestTimeoutMilliseconds,
  });
  if (!response.ok) {
    if (Number(response.status) === 429) {
      writeMetadataBackoff({ blockedAtMilliseconds: Date.now(),
        retryAtMilliseconds: metadataRetryTime(response, Date.now()) }, capabilities);
    }
    throw new Error(`67Movies metadata failed: HTTP ${response.status}`);
  }
  const payload = parseJson(response.body, "67Movies metadata response is invalid");
  if (payload.id != null && String(payload.id) !== tmdbIdentifier) throw new Error("metadata_identity_mismatch");
  const metadata = {
    title: String(mediaType === "movie" ? payload.title || payload.original_title || ""
      : payload.name || payload.original_name || "").trim(),
    year: String(mediaType === "movie" ? payload.release_date || "" : payload.first_air_date || "").match(/^\d{4}/)?.[0] || "",
    imdbIdentifier: String(payload.external_ids?.imdb_id || ""),
    totalSeasons: positiveIntegerOrNull(payload.number_of_seasons),
  };
  if (!validCachedMetadata(metadata)) throw new Error("metadata_invalid");
  writeCachedMetadata(reference, metadata, capabilities);
  return metadata;
}

function writeCachedMetadata(reference, metadata, capabilities) {
  try {
    if (typeof capabilities.writePersistentValue === "function") {
      const serialized = JSON.stringify({ reference, storedAtMilliseconds: Date.now(), metadata });
      if (serialized.length <= 8192) capabilities.writePersistentValue(METADATA_CACHE_KEY, serialized);
    }
  } catch (_) { /* Optional storage must not prevent a fresh resolution. */ }
}

function readMetadataBackoff(capabilities) {
  try {
    const serialized = typeof capabilities.readPersistentValue === "function"
      ? capabilities.readPersistentValue(METADATA_BACKOFF_KEY) : null;
    const value = typeof serialized === "string" && serialized.length <= 512 ? JSON.parse(serialized) : null;
    return value && typeof value === "object" && !Array.isArray(value) ? value : {};
  } catch (_) { return {}; }
}

function writeMetadataBackoff(state, capabilities) {
  try {
    if (typeof capabilities.writePersistentValue === "function") {
      capabilities.writePersistentValue(METADATA_BACKOFF_KEY, JSON.stringify(state));
    }
  } catch (_) { /* Backoff storage is optional. */ }
}

function metadataRetryTime(response, now) {
  // Cloudflare Workers 1027 is daily quota exhaustion; it resets at midnight UTC.
  if (/error(?:[ _]code)?[\s":]+1027\b/i.test(String(response.body || ""))) {
    return (Math.floor(now / 86_400_000) + 1) * 86_400_000;
  }
  const retryAfter = Object.entries(response.headers || {}).find(([name]) => name.toLowerCase() === "retry-after")?.[1];
  const retryMilliseconds = /^\d+$/.test(String(retryAfter || ""))
    ? Number(retryAfter) * 1000 : Date.parse(String(retryAfter || "")) - now;
  return now + Math.max(METADATA_BACKOFF_MILLISECONDS, Number.isFinite(retryMilliseconds) ? retryMilliseconds : 0);
}

// One small entry, shared only for the same public title identity. Media URLs,
// server catalogs, authentication and playback results are never stored here.
function readCachedMetadata(reference, capabilities) {
  if (typeof capabilities.readPersistentValue !== "function") return null;
  try {
    const serialized = capabilities.readPersistentValue(METADATA_CACHE_KEY);
    if (typeof serialized !== "string" || !serialized || serialized.length > 8192) return null;
    const cached = JSON.parse(serialized);
    const age = Date.now() - cached.storedAtMilliseconds;
    if (cached.reference !== reference || !Number.isFinite(cached.storedAtMilliseconds) ||
        age < 0 || age >= METADATA_CACHE_LIFETIME_MILLISECONDS || !validCachedMetadata(cached.metadata)) return null;
    return cached.metadata;
  } catch (_) { return null; }
}

function validCachedMetadata(metadata) {
  return metadata != null && typeof metadata.title === "string" &&
    metadata.title.trim().length > 0 && metadata.title.length <= 512 &&
    typeof metadata.year === "string" && /^(?:[0-9]{4})?$/.test(metadata.year) &&
    typeof metadata.imdbIdentifier === "string" && /^(?:tt[0-9]{1,16})?$/.test(metadata.imdbIdentifier) &&
    (metadata.totalSeasons === null || Number.isInteger(metadata.totalSeasons) && metadata.totalSeasons > 0);
}

async function resolveServer(parameters) {
  const startedAt = Date.now();
  try {
    // Only adapters whose source request uses title metadata need to wait for it.
    if (!parameters.metadata &&
        METADATA_DEPENDENT_SERVERS.has(parameters.server)) {
      throw new Error("metadata_unavailable");
    }
    let sources;
    switch (parameters.server) {
      case "cinezo":
        sources = await resolveCinezo(parameters);
        break;
      case "vidrock":
        sources = await resolveVidrock(parameters);
        break;
      case "vidnest":
        sources = await resolveVidnest(parameters);
        break;
      case "2embed":
        sources = await resolveTwoEmbed(parameters);
        break;
      case "peachify":
        sources = await resolvePeachify(parameters);
        break;
      case "vidlove":
        sources = await resolveVidlove(parameters);
        break;
      case "vidking":
      case "videasy":
        sources = await resolveVideasy(parameters);
        break;
      case "111movies":
        sources = await resolveOneHundredElevenMovies(parameters);
        break;
      case "vidsuper":
      case "vidup":
        sources = await resolveEmbedPage(parameters);
        break;
      case "vidfast":
        sources = await resolveVidfast(parameters);
        break;
      case "vidlinkpro":
        sources = await resolveVidlink(parameters);
        break;
      case "vsembed":
        sources = await resolveVsembed(parameters);
        break;
      default:
        sources = [];
    }
    const placeholderCount = Array.isArray(sources)
      ? sources.filter((source) => isMovieBoxPlaceholderUrl(source && (source.url || source.file))).length
      : 0;
    if (placeholderCount > 0 && typeof parameters.capabilities.log === "function") {
      parameters.capabilities.log(`server:placeholder_filtered name=${parameters.server} count=${placeholderCount}`);
    }
    const normalized = normalizedSources(sources, parameters.purpose);
    return serverResolutionResult(
      parameters.server,
      normalized,
      startedAt,
      normalized.length ? "" : "no_sources",
    );
  } catch (error) {
    return serverResolutionResult(
      parameters.server,
      [],
      startedAt,
      error && error.message ? String(error.message) : "resolution_failed",
    );
  }
}

async function resolveVidlove(parameters) {
  const embedUrl = vidloveEmbedUrl(parameters);
  const query = parameters.mediaType === "movie"
    ? `movie?id=${parameters.tmdbIdentifier}`
    : `tv?id=${parameters.tmdbIdentifier}&season=${parameters.season}&episode=${parameters.episode}`;
  let receivedSuccessfulResponse = false;
  let lastFailure = null;
  for (const sourceProvider of VIDLOVE_SOURCE_PROVIDER_ORDER) {
    try {
      const response = await requestWithRetry({
        capabilities: parameters.capabilities,
        purpose: parameters.purpose,
        request: {
          method: "GET",
          url: `${VIDLOVE_API_BASE_URL}/${query}&mode=json&sources=${sourceProvider}&hevc=1`,
          headers: apiHeaders(embedUrl, VIDLOVE_PLAYER_ORIGIN),
        },
        timeoutMilliseconds: parameters.requestTimeoutMilliseconds,
      });
      if (!response.ok) {
        lastFailure = new Error(`http_${response.status}`);
        continue;
      }
      receivedSuccessfulResponse = true;
      const payload = parseJson(response.body, "Vidlove response is invalid");
      const rawSources = Array.isArray(payload.sources)
        ? payload.sources
        : Array.isArray(payload.source)
          ? payload.source
          : payload.source
            ? [payload.source]
            : [];
      if (!rawSources.length) continue;
      return rawSources.map((source) => ({
        url: source.url || source.file,
        duration_seconds: source.duration_seconds || source.duration,
        isPreview: source.isPreview,
        preview: source.preview,
        type: source.type || source.label,
        language: source.language,
        label: source.label || source.name,
        codecs: source.codecs || source.codec,
        quality: source.quality || source.label,
        headers: {
          ...mediaHeaders(embedUrl),
          ...sanitizedMediaHeaders(source.headers),
        },
      }));
    } catch (error) {
      lastFailure = error;
    }
  }
  if (!receivedSuccessfulResponse && lastFailure) throw lastFailure;
  return [];
}

async function resolveCinezo(parameters) {
  const embedUrl = cinezoEmbedUrl(parameters);
  const internalServers = parameters.purpose === "download"
    ? ["moviebox", "zendaya", "berlin"]
    : ["zendaya", "berlin", "moviebox"];
  const results = await Promise.all(internalServers.map(async (internalServer) => {
    const baseUrl = internalServer === "zendaya"
      ? CINEZO_DASH_API_BASE_URL
      : CINEZO_API_BASE_URL;
    const coordinates = parameters.mediaType === "movie"
      ? `movie?id=${parameters.tmdbIdentifier}`
      : `tv?id=${parameters.tmdbIdentifier}&season=${parameters.season}&episode=${parameters.episode}`;
    try {
      const response = await requestWithRetry({
        capabilities: parameters.capabilities,
        purpose: parameters.purpose,
        request: {
          method: "GET",
          url: `${baseUrl}/${coordinates}&mode=json&sources=${internalServer}&hevc=1`,
          headers: apiHeaders(embedUrl, CINEZO_PLAYER_ORIGIN),
        },
        timeoutMilliseconds: parameters.requestTimeoutMilliseconds,
      });
      if (!response.ok) return null;
      const payload = parseJson(response.body, "Cinezo response is invalid");
      const source = payload && payload.source;
      if (!source) return null;
      const candidate = {
        url: source.url || source.file,
        duration_seconds: source.duration_seconds || source.duration,
        isPreview: source.isPreview,
        preview: source.preview,
        type: source.type || source.label,
        language: source.language,
        label: source.label || source.name,
        codecs: source.codecs || source.codec,
        quality: source.quality || source.label || internalServer,
        headers: {
          ...mediaHeaders(embedUrl),
          ...sanitizedMediaHeaders(source.headers),
        },
      };
      if (typeof parameters.onSources === "function") {
        await parameters.onSources(normalizedSources([candidate], parameters.purpose));
      }
      return candidate;
    } catch (_) {
      return null;
    }
  }));
  return results.filter(Boolean);
}

async function resolveVidfast(parameters) {
  const coordinates = parameters.mediaType === "movie"
    ? `movie/${parameters.tmdbIdentifier}`
    : `tv/${parameters.tmdbIdentifier}/${parameters.season}/${parameters.episode}`;
  const embedUrl = `${VIDFAST_ORIGIN}/${coordinates}?autoPlay=true`;
  const request = async (url, method = "GET") => {
    const response = await requestWithRetry({
      capabilities: parameters.capabilities, purpose: parameters.purpose,
      timeoutMilliseconds: parameters.requestTimeoutMilliseconds,
      // The native transport defaults POST to JSON; supply a valid empty object.
      request: { url, method, ...(method === "POST" ? { body: "{}" } : {}),
        headers: { ...apiHeaders(embedUrl, VIDFAST_ORIGIN),
          ...(method === "POST" ? { "X-Csrf-Token": VIDFAST_PUBLIC_CSRF_TOKEN,
            "Content-Type": "application/json" } : {}) } },
    });
    if (!response.ok) throw new Error(`http_${response.status}`);
    return response.body;
  };
  const configuration = vidfastPageConfiguration(await request(embedUrl), parameters.mediaType,
    parameters.tmdbIdentifier, parameters.season, parameters.episode);
  const token = encodeVidfastPacket(await buildVidfastPacket(configuration.en));
  const servers = await decodeVidfastResponse(await request(`${VIDFAST_API_PREFIX}/7nl-9TS-fx8/${token}`, "POST"));
  if (!Array.isArray(servers)) throw new Error("vidfast_servers_invalid");
  // Follow the player's returned server order. The execution guard still bounds total work.
  for (const server of servers) {
    if (!server || typeof server.data !== "string" || !/^[A-Za-z0-9_-]{16,4096}$/.test(server.data)) continue;
    try {
      const payload = await decodeVidfastResponse(await request(`${VIDFAST_API_PREFIX}/-ALDJoIGHQw/${server.data}`, "POST"));
      if (!payload || String(payload.tmdbId) !== parameters.tmdbIdentifier ||
          typeof payload.mp4 !== "boolean" || typeof payload.noReferrer !== "boolean") continue;
      const url = validSourceUrl(payload.url);
      if (!url || isMovieBoxPlaceholderUrl(url)) continue;
      return [{ url, type: payload.mp4 ? "mp4" : "hls", quality: "",
        headers: payload.noReferrer ? { "User-Agent": userAgent() } : mediaHeaders(`${VIDFAST_ORIGIN}/`) }];
    } catch (_) {
      // An unavailable internal server must not discard the remaining returned servers.
    }
  }
  throw new Error("vidfast_no_sources");
}

function vidfastPageConfiguration(html, mediaType, identifier, season, episode) {
  // Parse the serialized Next.js data only; never execute page scripts.
  const flight = [...String(html).matchAll(/self\.__next_f\.push\(\[1,("(?:[^"\\]|\\.)*")\]\)/g)]
    .map(match => JSON.parse(match[1])).join("");
  for (const line of flight.split("\n")) {
    const separator = line.indexOf(":");
    if (separator < 0 || line[separator + 1] !== "[") continue;
    let component;
    try { component = JSON.parse(line.slice(separator + 1)); } catch (_) { continue; }
    const configuration = Array.isArray(component) && component[0] === "$" ? component[3] : null;
    if (!configuration || String(configuration.id) !== identifier || typeof configuration.en !== "string" ||
        !/^[A-Za-z0-9_-]{16,4096}$/.test(configuration.en)) continue;
    if (mediaType === "tv" && (Number(configuration.season) !== season || Number(configuration.episode) !== episode)) continue;
    if (mediaType === "movie" && (configuration.season != null || configuration.episode != null)) continue;
    return configuration;
  }
  throw new Error("vidfast_page_configuration_invalid");
}

function vidfastHexBytes(value) {
  return new Uint8Array(value.match(/../g).map(pair => parseInt(pair, 16)));
}

function vidfastJoinBytes(...parts) {
  const result = new Uint8Array(parts.reduce((length, part) => length + part.length, 0));
  let offset = 0;
  for (const part of parts) { result.set(part, offset); offset += part.length; }
  return result;
}

async function vidfastHash(bytes) {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
}

async function vidfastPermutation(length, seed) {
  const digest = await vidfastHash(seed);
  const view = new DataView(digest.buffer, digest.byteOffset, digest.byteLength);
  let state = (view.getUint32(0, true) ^ view.getUint32(4, true) ^
    view.getUint32(8, true) ^ view.getUint32(12, true)) >>> 0;
  if (state === 0) state = 0x9e3779b9;
  const order = Array.from({ length }, (_, index) => index);
  for (let index = length - 1; index > 0; index -= 1) {
    state ^= state << 13; state ^= state >>> 17; state ^= state << 5;
    const position = (state >>> 0) % (index + 1);
    [order[index], order[position]] = [order[position], order[index]];
  }
  return order;
}

async function buildVidfastPacket(message, randomBytes = crypto.getRandomValues(new Uint8Array(16)), timestamp = Date.now()) {
  const keyBytes = vidfastHexBytes(VIDFAST_PUBLIC_REQUEST_KEY);
  const initializationVector = vidfastHexBytes(VIDFAST_PUBLIC_REQUEST_VECTOR);
  const tag = vidfastHexBytes("0eb144");
  const timestampBytes = new Uint8Array(8);
  const timestampView = new DataView(timestampBytes.buffer);
  timestampView.setUint32(0, timestamp >>> 0, true);
  timestampView.setUint32(4, Math.floor(timestamp / 4294967296), true);
  const key = await crypto.subtle.importKey("raw", keyBytes, "AES-CBC", false, ["encrypt"]);
  let bytes = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-CBC", iv: initializationVector }, key,
    vidfastJoinBytes(randomBytes, timestampBytes, new TextEncoder().encode(message))));
  let mask = await vidfastHash(vidfastJoinBytes(tag, randomBytes));
  for (let index = 0; index < bytes.length; index += 1) {
    if (index > 0 && index % 32 === 0) mask = await vidfastHash(mask);
    bytes[index] ^= mask[index % 32];
  }
  const rotationMask = await vidfastHash(vidfastJoinBytes(keyBytes, randomBytes));
  for (let index = 0; index < bytes.length; index += 1) {
    const shift = rotationMask[index % 32] & 7;
    const rotated = ((bytes[index] << shift) | (bytes[index] >>> (8 - shift))) & 255;
    bytes[index] = (rotated + (rotationMask[index % 32] ^ 165)) & 255;
  }
  const substitution = await vidfastPermutation(256, vidfastJoinBytes(randomBytes, tag, initializationVector));
  bytes = bytes.map(value => substitution[value]);
  const blockOrder = await vidfastPermutation(bytes.length / 16, vidfastJoinBytes(tag, randomBytes));
  const blocked = new Uint8Array(bytes.length);
  blockOrder.forEach((source, index) => blocked.set(bytes.subarray(source * 16, source * 16 + 16), index * 16));
  const byteOrder = await vidfastPermutation(bytes.length, vidfastJoinBytes(keyBytes, randomBytes,
    new Uint8Array([bytes.length & 255])));
  const rearranged = new Uint8Array(byteOrder.map(index => blocked[index]));
  const indexBytes = new Uint8Array(blockOrder.length * 4);
  const indexView = new DataView(indexBytes.buffer);
  blockOrder.forEach((source, index) => indexView.setUint32(index * 4, source, true));
  const blockCount = new Uint8Array(2);
  new DataView(blockCount.buffer).setUint16(0, blockOrder.length, true);
  const checksum = (await vidfastHash(vidfastJoinBytes(indexBytes, rearranged))).subarray(0, 8);
  return vidfastJoinBytes(new Uint8Array([1]), randomBytes, blockCount, indexBytes, rearranged, checksum);
}

async function decodeVidfastResponse(value) {
  if (typeof value !== "string" || value.length > 262144 || !/^[A-Za-z0-9+/=_-]+$/.test(value)) {
    throw new Error("vidfast_response_invalid");
  }
  const packet = base64UrlBytes(value);
  if (packet.length <= 52) throw new Error("vidfast_response_invalid");
  const material = vidfastHexBytes(VIDFAST_PUBLIC_RESPONSE_MATERIAL);
  const keyBytes = await vidfastHash(vidfastJoinBytes(await vidfastHash(material), packet.subarray(0, 16)));
  const key = await crypto.subtle.importKey("raw", keyBytes, "AES-GCM", false, ["decrypt"]);
  const decrypted = await crypto.subtle.decrypt({ name: "AES-GCM", iv: packet.subarray(16, 28) }, key, packet.subarray(28));
  return parseJson(new TextDecoder("utf-8", { fatal: true }).decode(new Uint8Array(decrypted).subarray(8)), "vidfast_response_invalid");
}

function encodeVidfastPacket(packet) {
  const alphabet = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-_";
  const mapped = "N7HEALBXZitx-1usdk46CWRQvyG5aU0pfcPj3MKOSIwVTFmol9rDnz82_eJqYhbg";
  const encoded = btoa(String.fromCharCode(...packet)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "")
    .split("").map(character => mapped[alphabet.indexOf(character)]).reverse().join("");
  const hexadecimal = Array.from(encoded, character => character.charCodeAt(0).toString(16).padStart(2, "0")).join("");
  let bytes = Array.from(new TextEncoder().encode(hexadecimal));
  // The public protocol applies five byte-substitution and RC4 rounds after packet encoding.
  const operations = [
    value => value ^ 59, value => (value - 76) & 255, value => (value - 200) & 255,
    value => (value - 216) & 255, value => (value - 218) & 255, value => (value - 226) & 255,
    value => (value + 230) & 255, value => ((value << 1) | (value >>> 7)) & 255,
    value => ((value << 2) | (value >>> 6)) & 255, value => ((value >>> 2) | (value << 6)) & 255,
    value => ((value << 7) | (value >>> 1)) & 255,
  ];
  const rounds = [
 ["H18JRWJUDIG5x2YYT6oxf81mM5pb5Wziiv1pkOY6G84=","tkJy1Nudbhw=",[5,1,8,2,0,1,0,2,0,5],"hmc0UmvWIQmTLuX53wsaYxCzd2yF6ZcQtlQvC48TcnA="],
 ["7NAjlBuEsJQfXU7Rk3hDMYFskMaSEIWG+r3KrR5o0jo=","HaBpStcp5/g=",[3,7,10,0,3,0,5,10,7,8],"Iruqit/Bizj25OyDCbGO/BdrHk0rri5GmslmYqCHfZw="],
 ["hqpNyv/BW0JVbQhSWReh4lmvByqrlAmMDsKOiH87cno=","+E1BMJ6U",[4,8,0,7,8,9,0,4,7,6],"tqn5FJc1zoXEu95ZnX9g7jaeOkqtHSeJrleGu969G84="],
 ["cVjV0BKshd1lYpM2XsswasrcCcPaAD80qea4nILj338=","VExait8=",[8,2,9,2,7,7,5,9,7,10],"SM/juY3A38NTBbARya3YHsfVPjIuywKVFcVXobnOBns="],
 ["cHDkmeIImlIAfZSNGrYt1Wnub/Zo6lqxZsOzBkIS+3A=","YWZ7IgM=",[2,8,5,6,1,6,2,4,8,7],"J6rBJOmt06WcAOeacKoRI8VAkkx6e9S5dQa2Os8gyZA="]];
  for (const [keyText, sequenceText, selectors, cipherKeyText] of rounds) {
    const key = base64UrlBytes(keyText);
    const sequence = base64UrlBytes(sequenceText);
    const result = [];
    bytes.forEach((value, index) => {
      if (index < sequence.length) result.push(sequence[index]);
      result.push(operations[selectors[index % 10]](value ^ key[index % 32]));
    });
    const cipherKey = base64UrlBytes(cipherKeyText);
    const state = Array.from({ length: 256 }, (_, index) => index);
    let offset = 0;
    for (let index = 0; index < 256; index += 1) {
      offset = (offset + state[index] + cipherKey[index % cipherKey.length]) % 256;
      [state[index], state[offset]] = [state[offset], state[index]];
    }
    let position = 0;
    offset = 0;
    bytes = result.map(value => {
      position = (position + 1) % 256;
      offset = (offset + state[position]) % 256;
      [state[position], state[offset]] = [state[offset], state[position]];
      return value ^ state[(state[position] + state[offset]) % 256];
    });
  }
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

async function resolveVidrock(parameters) {
  const coordinates = parameters.mediaType === "movie"
    ? `movie/${parameters.tmdbIdentifier}`
    : `tv/${parameters.tmdbIdentifier}/${parameters.season}/${parameters.episode}`;
  const embedUrl = `${VIDROCK_ORIGIN}/${coordinates}`;
  const response = await requestWithRetry({
    capabilities: parameters.capabilities,
    purpose: parameters.purpose,
    request: {
      method: "GET",
      url: `${VIDROCK_ORIGIN}/api/${coordinates}`,
      headers: apiHeaders(embedUrl, VIDROCK_ORIGIN),
    },
    timeoutMilliseconds: parameters.requestTimeoutMilliseconds,
  });
  if (!response.ok) throw new Error(`http_${response.status}`);
  const payload = parseJson(response.body, "vidrock_response_invalid");
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    throw new Error("vidrock_response_invalid");
  }
  const subtle = globalThis.crypto && globalThis.crypto.subtle;
  if (!subtle) throw new Error("configuration_web_crypto_unavailable");
  // Public player URL encryption key from VidRock's index-Db8jW2IQ.js (2026-09-08).
  const keyBytes = new Uint8Array(VIDROCK_PUBLIC_URL_KEY.match(/../g).map((pair) => parseInt(pair, 16)));
  const key = await subtle.importKey("raw", keyBytes, "AES-GCM", false, ["decrypt"]);
  const sources = await Promise.all(Object.keys(payload).filter(name =>
    VIDROCK_COMPATIBLE_SOURCES.has(name)).map(async (name) => {
    const source = payload[name];
    if (!source || source.type !== "hls" || typeof source.url !== "string") return null;
    try {
      const encrypted = base64UrlBytes(source.url);
      if (encrypted.length <= 28) return null;
      const decrypted = await subtle.decrypt(
        { name: "AES-GCM", iv: encrypted.subarray(0, 12) },
        key,
        encrypted.subarray(12),
      );
      const url = validSourceUrl(new TextDecoder("utf-8", { fatal: true }).decode(decrypted));
      if (!url) return null;
      return { url, type: "hls", quality: "", duration_seconds: source.duration_seconds || source.duration,
        isPreview: source.isPreview, preview: source.preview,
        headers: { ...mediaHeaders(embedUrl), Origin: VIDROCK_ORIGIN } };
    } catch (_) {
      // One missing or invalid internal source must not discard another usable source.
      return null;
    }
  }));
  return sources.filter(Boolean);
}

async function resolveTwoEmbed(parameters) {
  const coordinates = parameters.mediaType === "movie"
    ? `movie/${parameters.tmdbIdentifier}`
    : `tv/${parameters.tmdbIdentifier}/${parameters.season}/${parameters.episode}`;
  const embedUrl = `${TWO_EMBED_PLAYER_ORIGIN}/embed/${coordinates}`;
  const outerUrl = parameters.mediaType === "movie"
    ? `https://www.2embed.cc/embed/${parameters.tmdbIdentifier}`
    : `https://www.2embed.cc/embedtv/${parameters.tmdbIdentifier}&s=${parameters.season}&e=${parameters.episode}`;
  const response = await requestWithRetry({
    capabilities: parameters.capabilities, purpose: parameters.purpose,
    request: { method: "GET", url: embedUrl, headers: apiHeaders(outerUrl) },
    timeoutMilliseconds: parameters.requestTimeoutMilliseconds,
  });
  if (!response.ok) throw new Error(`http_${response.status}`);
  // Vsrc is 2Embed's default inner player. Read only its JSON configuration;
  // never execute fetched JavaScript or retain the expiring source references.
  const configurationMatch = String(response.body || "").match(/\bvar\s+Q\s*=\s*(\{[^\r\n]*\})\s*;/);
  if (!configurationMatch || configurationMatch[1].length > 262144) throw new Error("2embed_configuration_invalid");
  const configuration = parseJson(configurationMatch[1], "2embed_configuration_invalid");
  // The requested TMDB page performs the IMDb mapping. Metadata is optional:
  // cross-check it when available, without making a metadata outage block this route.
  const identifierMatches = configuration.id === parameters.tmdbIdentifier ||
    (typeof configuration.id === "string" && /^tt[0-9]{1,16}$/.test(configuration.id) &&
      (!parameters.metadata?.imdbIdentifier || configuration.id === parameters.metadata.imdbIdentifier));
  if (configuration.type !== parameters.mediaType || !identifierMatches ||
      (parameters.mediaType === "tv" &&
        (Number(configuration.s) !== parameters.season || Number(configuration.e) !== parameters.episode)) ||
      typeof configuration.t !== "string" || !configuration.t || configuration.t.length > 4096) {
    throw new Error("2embed_identity_invalid");
  }
  const requestPayload = async (query) => {
    const result = await requestWithRetry({
      capabilities: parameters.capabilities, purpose: parameters.purpose,
      request: { method: "GET", url: `${TWO_EMBED_PLAYER_ORIGIN}/pl/api.php?${query}`,
        headers: apiHeaders(embedUrl, TWO_EMBED_PLAYER_ORIGIN) },
      timeoutMilliseconds: parameters.requestTimeoutMilliseconds,
    });
    if (!result.ok) throw new Error(`http_${result.status}`);
    return parseJson(result.body, "2embed_response_invalid");
  };
  let servers = configuration.ssr?.servers;
  if (!Array.isArray(servers) || !servers.length) {
    const sourceQuery = new URLSearchParams({ a: "sources", type: configuration.type, id: configuration.id,
      s: String(configuration.s || 0), e: String(configuration.e || 0), t: configuration.t });
    servers = (await requestPayload(sourceQuery))?.servers;
  }
  if (!Array.isArray(servers)) return [];
  const preferredServer = String(configuration.srv || "").toUpperCase();
  const matchesPreferredServer = server => preferredServer &&
    String(server?.name || "").replace(/^Server\s+/i, "").split("-")[0]
      .toUpperCase().startsWith(preferredServer);
  if (preferredServer) {
    servers = servers.filter(matchesPreferredServer).concat(servers.filter(server => !matchesPreferredServer(server)));
  }
  const references = [...new Set(servers.map(server => server?.ref).filter(reference =>
    typeof reference === "string" && reference.length > 0 && reference.length <= 4096))].slice(0, 6);
  if (!references.length) return [];
  const preferredLanguage = servers[0]?.lang || null;
  const languagePreference = candidate => preferredLanguage &&
    servers.find(server => server?.ref === candidate.ref)?.lang === preferredLanguage ? 0 : 1;
  const normalizeCandidate = (candidate) => {
    if (!candidate || typeof candidate.url !== "string" || !candidate.url) return [];
    const type = candidate.type || "hls";
    if (!["hls", "mp4", "dash"].includes(type)) return [];
    let address;
    try { address = validSourceUrl(new URL(candidate.url, `${TWO_EMBED_PLAYER_ORIGIN}/pl/`).href); }
    catch (_) { return []; }
    if (!address) return [];
    return [{ url: address, type, headers: mediaHeaders(embedUrl) }];
  };
  try {
    // The inner player races source lookups, then selects by its server list order.
    // Playback media loading belongs to the native player.
    const payload = await requestPayload(new URLSearchParams({ a: "race", refs: references.join(",") }));
    const sources = Array.isArray(payload?.cands) ? payload.cands.slice(0, 6)
      .filter(candidate => references.includes(candidate?.ref))
      .sort((left, right) => languagePreference(left) - languagePreference(right) ||
        references.indexOf(left.ref) - references.indexOf(right.ref))
      .flatMap(normalizeCandidate) : [];
    if (sources.length) return sources;
  } catch (_) { /* The website also falls back to its first server after a failed batch. */ }
  const fallback = await requestPayload(new URLSearchParams({ a: "play", ref: references[0], t: configuration.t }));
  return normalizeCandidate(fallback);
}

async function resolveVidnest(parameters) {
  const coordinates = parameters.mediaType === "movie"
    ? `movie/${parameters.tmdbIdentifier}`
    : `tv/${parameters.tmdbIdentifier}/${parameters.season}/${parameters.episode}`;
  const providers = parameters.mediaType === "movie"
    ? VIDNEST_MOVIE_PROVIDER_ORDER : VIDNEST_TELEVISION_PROVIDER_ORDER;
  let lastFailure;
  for (const provider of providers) {
    try {
      const response = await requestWithRetry({
        capabilities: parameters.capabilities, purpose: parameters.purpose,
        request: { method: "GET", url: `${VIDNEST_API_ORIGIN}/${VIDNEST_PROVIDER_PATHS[provider]}/${coordinates}`,
          headers: apiHeaders(`${VIDNEST_ORIGIN}/${coordinates}`, VIDNEST_ORIGIN) },
        timeoutMilliseconds: parameters.requestTimeoutMilliseconds,
      });
      if (!response.ok) throw new Error(`http_${response.status}`);
      const sources = vidnestSources(provider, decodeVidnestPayload(response.body), parameters.mediaType);
      if (sources.length) return sources;
    } catch (error) {
      lastFailure = error;
    }
  }
  if (lastFailure) throw lastFailure;
  return [];
}

function decodeVidnestPayload(body) {
  let payload = parseJson(body, "vidnest_response_invalid");
  if (payload && payload.encrypted === true) {
    if (typeof payload.data !== "string" || payload.data.length > 262144 ||
        !/^[A-Za-z0-9+/]+={0,2}$/.test(payload.data)) throw new Error("vidnest_response_invalid");
    const encoded = [...payload.data].map(character =>
      STANDARD_BASE64_ALPHABET[VIDNEST_BASE64_ALPHABET.indexOf(character)]).join("");
    const bytes = Uint8Array.from(atob(encoded), character => character.charCodeAt(0));
    payload = parseJson(new TextDecoder("utf-8", { fatal: true }).decode(bytes), "vidnest_response_invalid");
  }
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) throw new Error("vidnest_response_invalid");
  return payload;
}

function vidnestSources(provider, payload, mediaType) {
  const streams = Array.isArray(payload.streams) ? payload.streams.filter(Boolean) : [];
  const sources = Array.isArray(payload.sources) ? payload.sources.filter(Boolean) : [];
  const direct = (source, type = source?.type || "") => {
    const url = validSourceUrl(source?.url);
    if (!url || /\.mkv$/i.test(new URL(url).pathname) ||
        isPreviewSource(source, url) || isMovieBoxPlaceholderUrl(url)) return [];
    return [{ ...source, url, type, headers: sanitizedMediaHeaders(source.headers) }];
  };
  const proxy = (source, origin) => direct(source, "hls").map(value => ({
    ...value,
    url: `${origin}/proxy?url=${encodeURIComponent(value.url)}&headers=${encodeURIComponent(JSON.stringify(value.headers))}`,
    headers: {},
  }));
  const randomProxy = () => VIDNEST_PROXY_ORIGINS[Math.floor(Math.random() * VIDNEST_PROXY_ORIGINS.length)];
  switch (provider) {
    case "catflix":
    case "filxer":
    case "alfa":
      return direct(payload, "hls");
    case "prime": {
      const candidates = mediaType === "movie"
        ? sources.filter(source => source.type === "mp4").concat(sources.filter(source => source.type === "hls"))
        : sources;
      return candidates.flatMap(source => direct({ ...source, quality: source.resolution || source.language || "Auto" },
        source.type === "mp4" ? "mp4" : "hls"))
        .sort((left, right) => (parseInt(right.quality, 10) || 0) - (parseInt(left.quality, 10) || 0));
    }
    case "gama":
      return streams.flatMap(source => direct(source, source.type || "mp4"));
    case "zeta":
      return [...new Set([payload.url, ...(Array.isArray(payload.all_urls) ? payload.all_urls : [])])]
        .flatMap(url => proxy({ ...payload, url }, randomProxy()));
    case "ophim":
      return sources.flatMap(source => direct(source, source.type === "hls" ? "hls" : ""));
    case "beta": {
      const adaptive = streams.find(source => source.type === "hls" && source.url);
      return (adaptive ? proxy({ ...adaptive, headers: { ...adaptive.headers, Referer: "https://moviesapi.to/" } }, randomProxy()) : [])
        .concat(streams.filter(source => source.type === "mp4").flatMap(source => direct(source)));
    }
    case "sigma": {
      const source = streams.find(source => source.type === "hls" && source.language === "GS-25");
      return source ? proxy(source, VIDNEST_MEGACLOUD_PROXY_ORIGIN).concat(proxy(source, randomProxy())) : [];
    }
    case "lamda":
    case "delta": {
      const language = provider === "lamda" ? "english" : "hindi";
      const source = streams.find(source => String(source.language || "").toLowerCase() === language);
      return source ? direct(source, "") : [];
    }
    case "hexa": {
      const stream = payload.data?.stream;
      const headers = Object.fromEntries(Object.entries(sanitizedMediaHeaders(payload.headers))
        .map(([name, value]) => [name.trim(), value.trim()]));
      return proxy({ url: String(stream?.playlist || "").replace(/\s/g, ""), headers }, VIDNEST_MEGACLOUD_PROXY_ORIGIN);
    }
    default:
      return [];
  }
}

async function resolvePeachify(parameters) {
  const coordinates = parameters.mediaType === "movie"
    ? `movie/${parameters.tmdbIdentifier}`
    : `tv/${parameters.tmdbIdentifier}/${parameters.season}/${parameters.episode}`;
  const embedUrl = `${PEACHIFY_ORIGIN}/embed/${coordinates}`;
  const response = await requestWithRetry({
    capabilities: parameters.capabilities,
    purpose: parameters.purpose,
    request: {
      method: "GET",
      url: `${PEACHIFY_API_BASE_URL}/air/${coordinates}`,
      headers: apiHeaders(embedUrl, PEACHIFY_ORIGIN),
    },
    timeoutMilliseconds: parameters.requestTimeoutMilliseconds,
  });
  if (!response.ok) throw new Error(`http_${response.status}`);
  const payload = parseJson(response.body, "peachify_response_invalid");
  if (!payload || payload.type !== parameters.mediaType ||
      String(payload.tmdbId) !== parameters.tmdbIdentifier ||
      (parameters.mediaType === "tv" &&
        (Number(payload.season) !== parameters.season || Number(payload.episode) !== parameters.episode)) ||
      !Array.isArray(payload.sources)) {
    throw new Error("peachify_response_invalid");
  }
  return payload.sources.flatMap((source) => {
    if (!source || source.type !== "hls") return [];
    const url = peachifyDirectMediaUrl(source.url);
    if (!url) return [];
    return [{ url, type: "hls", quality: source.quality || "", duration_seconds: source.duration_seconds || source.duration,
        isPreview: source.isPreview, preview: source.preview,
      headers: sanitizedMediaHeaders(source.headers) }];
  });
}

function peachifyDirectMediaUrl(value) {
  const validUrl = validSourceUrl(value);
  if (!validUrl) return "";
  const url = new URL(validUrl);
  if (url.pathname !== "/m3u8-proxy") return validUrl;
  // The website proxy is unnecessary in the native player; its upstream headers
  // are explicitly supplied by the API. Never unwrap arbitrary redirect services.
  if (url.origin !== PEACHIFY_MEDIA_PROXY_ORIGIN) return "";
  return validSourceUrl(url.searchParams.get("url"));
}

const VIDLINK_TOKEN_KEY = Uint8Array.from([
  199, 81, 54, 197, 102, 139, 191, 230, 90, 126, 202, 212, 49, 167, 69, 219,
  104, 181, 243, 129, 85, 91, 56, 216, 246, 198, 153, 68, 156, 241, 31, 205,
]);
function salsaQuarterRound(words, first, second, third, fourth) {
  words[second] ^= rotateWord((words[first] + words[fourth]) | 0, 7);
  words[third] ^= rotateWord((words[second] + words[first]) | 0, 9);
  words[fourth] ^= rotateWord((words[third] + words[second]) | 0, 13);
  words[first] ^= rotateWord((words[fourth] + words[third]) | 0, 18);
}
function salsaRounds(words) {
  for (let round = 0; round < 10; round += 1) {
    salsaQuarterRound(words, 0, 4, 8, 12);
    salsaQuarterRound(words, 5, 9, 13, 1);
    salsaQuarterRound(words, 10, 14, 2, 6);
    salsaQuarterRound(words, 15, 3, 7, 11);
    salsaQuarterRound(words, 0, 1, 2, 3);
    salsaQuarterRound(words, 5, 6, 7, 4);
    salsaQuarterRound(words, 10, 11, 8, 9);
    salsaQuarterRound(words, 15, 12, 13, 14);
  }
}
function salsaState(key) {
  const words = new Int32Array(16);
  [0x61707865, 0x3320646e, 0x79622d32, 0x6b206574].forEach((value, index) => {
    words[index * 5] = value;
  });
  const view = new DataView(key.buffer, key.byteOffset, key.byteLength);
  for (let index = 0; index < 8; index += 1) {
    words[index < 4 ? index + 1 : index + 7] = view.getInt32(index * 4, true);
  }
  return words;
}
function vidlinkKeyStream(length) {
  const derivedState = salsaState(VIDLINK_TOKEN_KEY);
  salsaRounds(derivedState); // HSalsa20, zero 16-byte nonce, no feed-forward.
  const derivedKey = new Uint8Array(32);
  const derivedView = new DataView(derivedKey.buffer);
  [0, 5, 10, 15, 6, 7, 8, 9].forEach((position, index) => {
    derivedView.setInt32(index * 4, derivedState[position], true);
  });
  const initialState = salsaState(derivedKey); // Remaining nonce is eight zeros.
  const output = new Uint8Array(length);
  for (let offset = 0; offset < length; offset += 64) {
    initialState[8] = offset / 64;
    const words = initialState.slice();
    salsaRounds(words);
    const block = new Uint8Array(64);
    const blockView = new DataView(block.buffer);
    for (let index = 0; index < 16; index += 1) {
      blockView.setInt32(index * 4, (words[index] + initialState[index]) | 0, true);
    }
    output.set(block.subarray(0, Math.min(64, length - offset)), offset);
  }
  return output;
}
function littleEndianInteger(bytes) {
  let result = 0n;
  for (let index = bytes.length - 1; index >= 0; index -= 1) {
    result = (result << 8n) | BigInt(bytes[index]);
  }
  return result;
}
function poly1305Tag(message, key) {
  const multiplier = littleEndianInteger(key.subarray(0, 16)) &
    0x0ffffffc0ffffffc0ffffffc0fffffffn;
  const prime = (1n << 130n) - 5n;
  let accumulator = 0n;
  for (let offset = 0; offset < message.length; offset += 16) {
    const block = message.subarray(offset, offset + 16);
    const integer = littleEndianInteger(block) + (1n << BigInt(block.length * 8));
    accumulator = ((accumulator + integer) * multiplier) % prime;
  }
  let tag = (accumulator + littleEndianInteger(key.subarray(16, 32))) & ((1n << 128n) - 1n);
  return Uint8Array.from({ length: 16 }, () => {
    const byte = Number(tag & 255n);
    tag >>= 8n;
    return byte;
  });
}
function vidlinkToken(identifier, timestampSeconds = Math.floor(Date.now() / 1000) + 120) {
  if (!/^[1-9][0-9]*$/.test(String(identifier)) ||
      !Number.isSafeInteger(timestampSeconds) || timestampSeconds < 0) {
    throw new Error('Invalid VidLink token input');
  }
  const identifierBytes = new TextEncoder().encode(String(identifier));
  const message = new Uint8Array(identifierBytes.length + 8);
  message.set(identifierBytes);
  let timestamp = BigInt(timestampSeconds);
  for (let index = message.length - 1; index >= identifierBytes.length; index -= 1) {
    message[index] = Number(timestamp & 255n);
    timestamp >>= 8n;
  }
  const keyStream = vidlinkKeyStream(message.length + 32);
  const encrypted = message.map((byte, index) => byte ^ keyStream[index + 32]);
  const tag = poly1305Tag(encrypted, keyStream.subarray(0, 32));
  const payload = new Uint8Array(24 + tag.length + encrypted.length);
  payload.set(tag, 24);
  payload.set(encrypted, 40);
  return btoa(String.fromCharCode(...payload)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function vidlinkApiUrl(mediaType, identifier, season, episode, timestampSeconds) {
  const token = vidlinkToken(identifier, timestampSeconds);
  const coordinatePath = mediaType === 'tv' ? `/${season}/${episode}` : '';
  return `https://vidlink.pro/api/b/${mediaType}/${token}${coordinatePath}?multiLang=0`;
}

async function resolveVidlink(parameters) {
  const response = await requestWithRetry({
    capabilities: parameters.capabilities,
    purpose: parameters.purpose,
    request: { method: "GET", url: vidlinkApiUrl(parameters.mediaType, parameters.tmdbIdentifier,
      parameters.season, parameters.episode),
      headers: { ...apiHeaders(`${VIDLINK_PRO_ORIGIN}/`), "X-Playback-Environment": "standard" } },
    timeoutMilliseconds: parameters.requestTimeoutMilliseconds,
  });
  if (!response.ok) throw new Error(`http_${response.status}`);
  const payload = parseJson(response.body, "vidlink_response_invalid");
  // mwVault's original MP4 works in the native player despite requiresProxy=true
  // (a browser CORS requirement). mbVault returned 426/427, including its proxy.
  if (!payload || payload.sourceId !== "mwVault") return [];
  const qualities = payload.stream && payload.stream.qualities;
  if (!qualities || typeof qualities !== "object" || Array.isArray(qualities)) return [];
  return Object.entries(qualities).filter(([, source]) => source && typeof source === "object")
    .map(([quality, source]) => ({ url: source.url, type: source.type,
      duration_seconds: source.duration_seconds || source.duration,
      isPreview: source.isPreview, preview: source.preview,
      language: source.language,
      label: source.label || source.name,
      codecs: source.codecs || source.codec,
      quality: source.quality || quality, headers: sanitizedMediaHeaders(source.headers) }));
}

async function resolveVsembed(parameters) {
  const query = new URLSearchParams({ type: parameters.mediaType, tmdb: parameters.tmdbIdentifier });
  if (parameters.mediaType === "tv") {
    query.set("season", String(parameters.season));
    query.set("episode", String(parameters.episode));
  }
  query.set("stream_urls", "");
  const response = await requestWithRetry({
    capabilities: parameters.capabilities,
    purpose: parameters.purpose,
    request: {
      method: "GET",
      url: `https://data.vidsrcme.ru/api.php?${query.toString()}`,
      headers: apiHeaders("https://cloudorchestranova.com/", "https://cloudorchestranova.com"),
    },
    timeoutMilliseconds: parameters.requestTimeoutMilliseconds,
  });
  if (!response.ok) throw new Error(`http_${response.status}`);
  const payload = parseJson(response.body, "vsembed_response_invalid");
  const data = payload && payload.data;
  const status = payload && (payload.status_code || payload.status);
  if (!data || typeof data !== "object" || Array.isArray(data) ||
      (status && String(status) !== "200") ||
      (parameters.mediaType === "tv" &&
        (Number(data.season) !== parameters.season || Number(data.episode) !== parameters.episode)) ||
      (parameters.metadata?.imdbIdentifier && data.imdb_id &&
        parameters.metadata.imdbIdentifier !== String(data.imdb_id))) {
    throw new Error("vsembed_response_invalid");
  }
  let addresses = data.stream_urls;
  if (typeof addresses === "string") {
    addresses = await decodeVsembedAddresses(addresses, payload.vs, parameters);
  }
  if (!Array.isArray(addresses)) throw new Error("vsembed_streams_invalid");
  const sources = addresses.slice(0, 12).map(validSourceUrl).filter(Boolean);
  const tokenByOrigin = new Map();
  return Promise.all(sources.map(async (address) => {
    const parsed = new URL(address);
    if (!tokenByOrigin.has(parsed.origin)) {
      tokenByOrigin.set(parsed.origin, loadVsembedToken(parsed.origin, parameters));
    }
    const token = await tokenByOrigin.get(parsed.origin);
    if (token) {
      if (address.includes("__TOKEN__")) address = address.split("__TOKEN__").join(token);
      else {
        parsed.searchParams.set("token", token);
        address = parsed.href;
      }
    }
    return { url: address, type: "hls", quality: "", headers: {
      ...mediaHeaders("https://cloudorchestranova.com/"),
      Origin: "https://cloudorchestranova.com",
    } };
  }));
}

function trustedVsembedModuleAddress(value) {
  try {
    const parsed = new URL(String(value));
    return parsed.origin === "https://data.vidsrcme.ru" &&
      parsed.pathname === "/wasm.php" && !parsed.username && !parsed.password
      ? parsed.href : "";
  } catch (_) { return ""; }
}

async function decodeVsembedAddresses(ciphertext, envelope, parameters) {
  if (!globalThis.WebAssembly) throw new Error("configuration_web_assembly_unavailable");
  if (ciphertext.length > 262144) throw new Error("vsembed_ciphertext_too_large");
  // Prefer URL mode. Do not accept caller-supplied inline executable modules.
  const moduleUrl = trustedVsembedModuleAddress(envelope && envelope.wasm_url);
  if (!moduleUrl) throw new Error("vsembed_module_url_invalid");
  const response = await requestWithRetry({
    capabilities: parameters.capabilities,
    purpose: parameters.purpose,
    request: {
      method: "GET", url: moduleUrl, response_type: "base64",
      headers: { Accept: "application/wasm", Referer: "https://cloudorchestranova.com/" },
    },
    timeoutMilliseconds: parameters.requestTimeoutMilliseconds,
  });
  if (!response.ok) throw new Error(`http_${response.status}`);
  // Native networking may follow redirects; reject a final address off this
  // allowlist BEFORE compiling or running downloaded bytes.
  if (!trustedVsembedModuleAddress(response.url || moduleUrl)) {
    throw new Error("vsembed_module_redirect_invalid");
  }
  if (typeof response.body !== "string" || response.body.length > 87384) {
    throw new Error("vsembed_module_too_large");
  }
  const moduleBytes = base64UrlBytes(response.body);
  if (moduleBytes.length > 65536 || moduleBytes.length < 8 ||
      moduleBytes[0] !== 0 || moduleBytes[1] !== 97 || moduleBytes[2] !== 115 || moduleBytes[3] !== 109) {
    throw new Error("vsembed_module_invalid");
  }
  const module = await WebAssembly.compile(moduleBytes);
  if (WebAssembly.Module.imports(module).length !== 0) throw new Error("vsembed_module_imports_forbidden");
  const instance = await WebAssembly.instantiate(module, {});
  const exported = instance.exports;
  if (!(exported.memory instanceof WebAssembly.Memory) ||
      typeof exported.alloc !== "function" || typeof exported.decrypt !== "function") {
    throw new Error("vsembed_module_exports_invalid");
  }
  const encrypted = base64UrlBytes(ciphertext);
  if (encrypted.length <= 12) throw new Error("vsembed_ciphertext_invalid");
  const pointer = exported.alloc(encrypted.length);
  if (!Number.isInteger(pointer) || pointer < 0 || pointer + encrypted.length > exported.memory.buffer.byteLength) {
    throw new Error("vsembed_allocation_invalid");
  }
  new Uint8Array(exported.memory.buffer, pointer, encrypted.length).set(encrypted);
  const outputLength = exported.decrypt(pointer, encrypted.length);
  if (!Number.isInteger(outputLength) || outputLength < 0 || outputLength > encrypted.length - 12 ||
      pointer + 12 + outputLength > exported.memory.buffer.byteLength) {
    throw new Error("vsembed_plaintext_invalid");
  }
  return new TextDecoder("utf-8", { fatal: true })
    .decode(new Uint8Array(exported.memory.buffer, pointer + 12, outputLength))
    .split("\n").filter(Boolean);
}

async function loadVsembedToken(origin, parameters) {
  try {
    const response = await requestWithRetry({
      capabilities: parameters.capabilities,
      purpose: parameters.purpose,
      request: { method: "GET", url: `${origin}/generate.php`,
        headers: apiHeaders("https://cloudorchestranova.com/", "https://cloudorchestranova.com") },
      timeoutMilliseconds: parameters.requestTimeoutMilliseconds,
    });
    if (!response.ok) return "";
    let token = String(response.body || "").trim();
    if (token.startsWith("{") || token.startsWith("[") || token.startsWith('"')) {
      const payload = JSON.parse(token);
      token = typeof payload === "string" ? payload : payload && (payload.token || payload.data || payload.string || payload.result);
    }
    return typeof token === "string" && token.length <= 4096 && /^[A-Za-z0-9_.~-]+$/.test(token) ? token : "";
  } catch (_) {
    // Official player treats tokens as optional. Playback loading (or download
    // probing) handles a rejected master without discarding the other hosts.
    return "";
  }
}

async function resolveVideasy(parameters, canRefreshSeed = true) {
  const playerOrigin = parameters.server === "vidking" ? VIDKING_PLAYER_ORIGIN : VIDEASY_PLAYER_ORIGIN;
  const embedUrl = parameters.server === "vidking"
    ? `${playerOrigin}/embed/${parameters.mediaType}/${parameters.tmdbIdentifier}${parameters.mediaType === "tv" ? `/${parameters.season}/${parameters.episode}` : ""}`
    : videasyEmbedUrl(parameters);
  const seedResponse = await requestWithRetry({
    capabilities: parameters.capabilities,
    purpose: parameters.purpose,
    request: {
      method: "GET",
      url: `${VIDEASY_API_BASE_URL}/seed?mediaId=${parameters.tmdbIdentifier}`,
      headers: apiHeaders(embedUrl, playerOrigin),
    },
    timeoutMilliseconds: parameters.requestTimeoutMilliseconds,
  });
  if (!seedResponse.ok) throw new Error(`http_${seedResponse.status}`);
  const seedPayload = parseJson(seedResponse.body, "Videasy seed response is invalid");
  const seed = String(seedPayload.seed || "").trim();
  if (!seed) throw new Error("videasy_seed_missing");
  const query = new URLSearchParams({
    title: parameters.metadata.title,
    mediaType: parameters.mediaType,
    year: parameters.metadata.year,
    totalSeasons: parameters.metadata.totalSeasons == null
      ? ""
      : String(parameters.metadata.totalSeasons),
    episodeId: parameters.episode == null ? "1" : String(parameters.episode),
    seasonId: parameters.season == null ? "1" : String(parameters.season),
    tmdbId: parameters.tmdbIdentifier,
    imdbId: parameters.metadata.imdbIdentifier,
    enc: "2",
    seed,
  });
  const sourceResponse = await requestWithRetry({
    capabilities: parameters.capabilities,
    purpose: parameters.purpose,
    request: {
      method: "GET",
      url: `${VIDEASY_API_BASE_URL}/cdn/sources-with-title?${query}`,
      headers: apiHeaders(embedUrl, playerOrigin),
    },
    timeoutMilliseconds: parameters.requestTimeoutMilliseconds,
  });
  if (Number(sourceResponse.status) === 401 && canRefreshSeed) {
    return resolveVideasy(parameters, false);
  }
  if (!sourceResponse.ok) throw new Error(`http_${sourceResponse.status}`);
  const decrypted = String(sourceResponse.body || "").trim().startsWith("{")
    ? String(sourceResponse.body)
    : decryptVideasyPayload(
      String(sourceResponse.body),
      seed,
      Number(parameters.tmdbIdentifier),
    );
  const payload = parseJson(decrypted, "Videasy source response is invalid");
  return (Array.isArray(payload.sources) ? payload.sources : []).map((source) => ({
    url: source.url || source.file,
    duration_seconds: source.duration_seconds || source.duration,
    isPreview: source.isPreview,
    preview: source.preview,
    type: source.type,
    language: source.language,
    label: source.label || source.name,
    codecs: source.codecs || source.codec,
    quality: source.quality || source.label,
    headers: {
      ...mediaHeaders(embedUrl),
      ...sanitizedMediaHeaders(source.headers),
    },
  }));
}

async function resolveOneHundredElevenMovies(parameters) {
  const embedUrl = oneHundredElevenMoviesEmbedUrl(parameters);
  const response = await requestWithRetry({
    capabilities: parameters.capabilities,
    purpose: parameters.purpose,
    request: {
      method: "GET",
      url: embedUrl,
      headers: apiHeaders(SIXTY_SEVEN_MOVIES_SITE_ORIGIN),
    },
    timeoutMilliseconds: parameters.requestTimeoutMilliseconds,
  });
  if (!response.ok) throw new Error(`http_${response.status}`);
  if (String(response.url || "").includes("player.vidlove.cc")) {
    return resolveVidlove(parameters);
  }
  return extractMediaUrls(response.body, embedUrl);
}

async function resolveEmbedPage(parameters) {
  const embedUrl = publicEmbedUrl(parameters);
  const response = await requestWithRetry({
    capabilities: parameters.capabilities,
    purpose: parameters.purpose,
    request: {
      method: "GET",
      url: embedUrl,
      headers: apiHeaders(SIXTY_SEVEN_MOVIES_SITE_ORIGIN),
    },
    timeoutMilliseconds: parameters.requestTimeoutMilliseconds,
  });
  if (!response.ok) throw new Error(`http_${response.status}`);
  return extractMediaUrls(response.body, response.url || embedUrl);
}

function extractMediaUrls(body, referer) {
  const normalizedBody = String(body || "")
    .replace(/\\u0026/g, "&")
    .replace(/\\\//g, "/");
  const matches = normalizedBody.match(/https?:\/\/[^\s"'<>]+?(?:\.m3u8|\.mpd|\.mp4)(?:\?[^\s"'<>]*)?/gi) || [];
  return matches.map((url) => ({
    url: url.replace(/&amp;/g, "&"),
    type: "",
    quality: "",
    headers: mediaHeaders(referer),
  }));
}

function serverResolutionResult(server, sources, startedAt, failure) {
  return {
    server,
    sources,
    elapsedMilliseconds: Math.max(0, Date.now() - startedAt),
    failure,
  };
}

function normalizedSources(rawSources, purpose) {
  if (!Array.isArray(rawSources)) return [];
  const sourceByCandidateIdentity = new Map();
  rawSources.forEach((rawSource) => {
    const source = rawSource && typeof rawSource === "object" ? rawSource : {};
    const sourceUrlValue = validSourceUrl(source.url || source.file);
    if (!sourceUrlValue || isPreviewSource(source, sourceUrlValue) || isMovieBoxPlaceholderUrl(sourceUrlValue)) return;
    const normalizedSource = {
      url: sourceUrlValue,
      type: String(source.type || ""),
      quality: String(source.quality || source.label || source.name || ""),
      language: String(source.language || ""),
      label: String(source.label || source.name || ""),
      codecs: String(source.codecs || source.codec || ""),
      headers: sanitizedMediaHeaders(source.headers),
      durationSeconds: positiveNumberOrNull(source.duration_seconds || source.duration),
    };
    const candidateIdentity = sourceCandidateIdentity(
      normalizedSource,
      sourceType(normalizedSource.type, normalizedSource.url),
    );
    if (!sourceByCandidateIdentity.has(candidateIdentity)) {
      sourceByCandidateIdentity.set(candidateIdentity, normalizedSource);
    }
  });
  const sources = [...sourceByCandidateIdentity.values()];
  if (purpose === "playback") return sources;
  return sources.sort((left, right) => {
    const leftMetadata = mediaMetadataFromSource(left);
    const rightMetadata = mediaMetadataFromSource(right);
    const formatDifference = formatPreference(leftMetadata.format, purpose) -
      formatPreference(rightMetadata.format, purpose);
    if (formatDifference !== 0) return formatDifference;
    return String(left.url).localeCompare(String(right.url));
  });
}

function isMovieBoxPlaceholderUrl(value) {
  try {
    const address = new URL(String(value || ""));
    // Block the known placeholder host regardless of path or media format.
    return address.hostname.toLowerCase() === "macdn.aoneroom.com";
  } catch (_) {
    return false;
  }
}

function isPreviewSource(source, sourceUrlValue) {
  if (source.isPreview === true || source.preview === true) return true;
  let pathname = new URL(sourceUrlValue).pathname;
  try {
    pathname = decodeURIComponent(pathname);
  } catch (_) {
    // A malformed escape must not hide an otherwise explicit preview marker.
  }
  return /(^|[/._-])preview([/._-]|$)/i.test(pathname);
}

function sourceCandidateIdentity(source, format) {
  const headerIdentity = Object.entries(source.headers || {})
    .map(([name, value]) => [String(name).toLowerCase(), String(value)])
    .sort((left, right) => left[0].localeCompare(right[0]) || left[1].localeCompare(right[1]));
  return JSON.stringify([
    String(source.url || ""),
    String(format || source.type || "").toLowerCase(),
    headerIdentity,
  ]);
}

function validSourceUrl(value) {
  try {
    const parsed = new URL(String(value));
    return ["http:", "https:"].includes(parsed.protocol) ? parsed.href : "";
  } catch (_) {
    return "";
  }
}

function sanitizedMediaHeaders(headers) {
  if (!headers || typeof headers !== "object" || Array.isArray(headers)) return {};
  const sanitized = {};
  Object.entries(headers).forEach(([rawName, rawValue]) => {
    const name = String(rawName).trim();
    const value = String(rawValue == null ? "" : rawValue).trim();
    if (!name || !value || BLOCKED_MEDIA_HEADERS.has(name.toLowerCase())) return;
    sanitized[name] = value;
  });
  return sanitized;
}

function streamFromSource({
  source,
  sourceIndex,
  server,
  metadata,
  resolverElapsedMilliseconds,
  candidateIdentity,
  cdnAssessment,
}) {
  const advertisedQualityHeight = qualityHeightFromLabel(source.quality);
  return {
    id: `67movies-${server}-${stableUrlHash(candidateIdentity)}-${sourceIndex}`,
    url: source.url,
    type: metadata.format,
    quality: source.manifestQualityHeights?.length > 1
      ? source.manifestQualityHeights.map(height => `${height}P`).join(" / ")
      : advertisedQualityHeight == null ? "Auto" : `${advertisedQualityHeight}P`,
    server,
    media_host: metadata.mediaHost,
    bitrate: null,
    codecs: [],
    resolver_elapsed_milliseconds: resolverElapsedMilliseconds,
    size_bytes: null,
    duration_seconds: roundedPositiveIntegerOrNull(source.durationSeconds),
    quality_size_bytes: {},
    headers: { ...source.headers },
    downloadable: true,
    cdn_quality_status: cdnAssessment.status,
    cdn_quality_score: cdnAssessment.score,
  };
}

function stableUrlHash(sourceUrlValue) {
  let hash = 0;
  for (let index = 0; index < sourceUrlValue.length; index += 1) {
    hash = ((hash << 5) - hash + sourceUrlValue.charCodeAt(index)) | 0;
  }
  return Math.abs(hash).toString(36);
}

function mediaMetadataFromSource(source) {
  let mediaHost = "";
  try {
    mediaHost = new URL(String(source.url || "")).hostname.toLowerCase();
  } catch (_) {
    mediaHost = "";
  }
  return {
    format: sourceType(source.type, source.url),
    mediaHost,
    durationSeconds: positiveNumberOrNull(source.durationSeconds),
  };
}

function sourceType(advertisedType, sourceUrlValue) {
  const normalizedType = String(advertisedType || "").toLowerCase();
  const normalizedUrl = String(sourceUrlValue || "").toLowerCase();
  if (normalizedType.includes("dash") || normalizedUrl.includes(".mpd")) return "dash";
  if (normalizedType.includes("hls") || normalizedType.includes("mpegurl") ||
    normalizedType.includes("m3u8") ||
    normalizedUrl.includes(".m3u8") || normalizedUrl.includes("/m3u8")
  ) return "hls";
  if (normalizedType.includes("mp4") || normalizedUrl.includes(".mp4")) return "mp4";
  return "";
}

function qualityHeightFromLabel(value) {
  const match = String(value || "").match(/(\d{3,4})p?/i);
  return match ? positiveIntegerOrNull(match[1]) : null;
}

function positiveIntegerOrNull(value) {
  const numberValue = Number(value);
  return Number.isInteger(numberValue) && numberValue > 0 ? numberValue : null;
}

function positiveNumberOrNull(value) {
  const numberValue = Number(value);
  return Number.isFinite(numberValue) && numberValue > 0 ? numberValue : null;
}

function roundedPositiveIntegerOrNull(value) {
  const numberValue = positiveNumberOrNull(value);
  return numberValue == null ? null : Math.max(1, Math.round(numberValue));
}

async function sourceWithManifestMetadata({
  source,
  purpose,
  capabilities,
  requestTimeoutMilliseconds,
}) {
  if (source.durationSeconds != null) return source;
  const format = sourceType(source.type, source.url);
  const inspection = format === "hls"
    ? await inspectHlsVideoOnDemandManifestDuration({
        manifestUrl: source.url,
        requestHeaders: source.headers,
        purpose,
        capabilities,
        requestTimeoutMilliseconds,
      })
    : format === "dash"
      ? await inspectDashManifestDuration({
          manifestUrl: source.url,
          requestHeaders: source.headers,
          purpose,
          capabilities,
          requestTimeoutMilliseconds,
        })
      : manifestDurationInspection();
  if (inspection.isDefinitivelyUnavailable || purpose === "playback" && inspection.requestFailed) return null;
  const durationSeconds = inspection.durationSeconds;
  return durationSeconds == null ? source : { ...source, durationSeconds,
    manifestQualityHeights: inspection.manifestQualityHeights || [] };
}

async function inspectHlsVideoOnDemandManifestDuration({
  manifestUrl,
  requestHeaders,
  purpose,
  capabilities,
  requestTimeoutMilliseconds,
}) {
  let currentManifestUrl = manifestUrl;
  let manifestQualityHeights = [];
  const probeTimeoutMilliseconds = Math.min(
    requestTimeoutMilliseconds,
    purpose === "download"
      ? MEDIA_MANIFEST_DOWNLOAD_PROBE_TIMEOUT_MILLISECONDS
      : MEDIA_MANIFEST_PLAYBACK_PROBE_TIMEOUT_MILLISECONDS,
  );
  const probeDeadlineMilliseconds = Date.now() + probeTimeoutMilliseconds;
  try {
    for (
      let manifestDepth = 0;
      manifestDepth < MAXIMUM_HLS_MANIFEST_DEPTH;
      manifestDepth += 1
    ) {
      const response = await requestMediaManifestWithRedirects({
        manifestUrl: currentManifestUrl,
        requestHeaders,
        capabilities,
        deadlineMilliseconds: probeDeadlineMilliseconds,
        acceptHeader: "application/vnd.apple.mpegurl,application/x-mpegURL,*/*",
      });
      if (!response.ok) return manifestDurationInspection(null, Number(response.status) >= 400 && Number(response.status) < 600);
      const manifestBody = String(response.body || "");
      if (
        !manifestBody.startsWith("#EXTM3U") ||
        manifestBody.length > MAXIMUM_MEDIA_MANIFEST_CHARACTER_COUNT
      ) {
        return manifestDurationInspection();
      }
      const durationSeconds = mediaPlaylistDurationSeconds(manifestBody);
      if (durationSeconds != null) return { ...manifestDurationInspection(durationSeconds), manifestQualityHeights };
      if (manifestDepth === 0) manifestQualityHeights = hlsManifestQualityHeights(manifestBody, String(response.url || currentManifestUrl));
      const childManifestUrl = firstHlsChildManifestUrl(
        manifestBody,
        String(response.url || currentManifestUrl),
        capabilities.preferredPlaybackHeight,
      );
      if (!childManifestUrl) return manifestDurationInspection();
      currentManifestUrl = childManifestUrl;
    }
  } catch (_) {
    return { ...manifestDurationInspection(), requestFailed: true };
  }
  return manifestDurationInspection();
}

async function inspectDashManifestDuration({
  manifestUrl,
  requestHeaders,
  purpose,
  capabilities,
  requestTimeoutMilliseconds,
}) {
  const probeTimeoutMilliseconds = Math.min(
    requestTimeoutMilliseconds,
    purpose === "download"
      ? MEDIA_MANIFEST_DOWNLOAD_PROBE_TIMEOUT_MILLISECONDS
      : MEDIA_MANIFEST_PLAYBACK_PROBE_TIMEOUT_MILLISECONDS,
  );
  try {
    const response = await requestMediaManifestWithRedirects({
      manifestUrl,
      requestHeaders,
      capabilities,
      deadlineMilliseconds: Date.now() + probeTimeoutMilliseconds,
      acceptHeader: "application/dash+xml,application/xml,text/xml,*/*",
    });
    if (!response.ok) return manifestDurationInspection(null, Number(response.status) >= 400 && Number(response.status) < 600);
    const manifestBody = String(response.body || "");
    if (
      !/<MPD\b/i.test(manifestBody) ||
      manifestBody.length > MAXIMUM_MEDIA_MANIFEST_CHARACTER_COUNT
    ) {
      return manifestDurationInspection();
    }
    const durationMatch = manifestBody.match(
      /\bmediaPresentationDuration\s*=\s*["']([^"']+)["']/i,
    );
    return manifestDurationInspection(iso8601DurationSeconds(durationMatch && durationMatch[1]));
  } catch (_) {
    return { ...manifestDurationInspection(), requestFailed: true };
  }
}

function manifestDurationInspection(durationSeconds = null, isDefinitivelyUnavailable = false) {
  return { durationSeconds, isDefinitivelyUnavailable };
}

async function requestMediaManifestWithRedirects({
  manifestUrl,
  requestHeaders,
  capabilities,
  deadlineMilliseconds,
  acceptHeader,
}) {
  let currentManifestUrl = manifestUrl;
  const visitedManifestUrls = new Set([String(manifestUrl)]);
  for (
    let redirectCount = 0;
    redirectCount <= MAXIMUM_MEDIA_REDIRECT_COUNT;
    redirectCount += 1
  ) {
    const remainingTimeoutMilliseconds = deadlineMilliseconds - Date.now();
    if (remainingTimeoutMilliseconds <= 0) {
      throw new Error("media_manifest_timeout");
    }
    const response = await withTimeout(
      capabilities.request({
        method: "GET",
        url: currentManifestUrl,
        scope: "media",
        timeout_milliseconds: remainingTimeoutMilliseconds,
        headers: {
          ...requestHeaders,
          Accept: acceptHeader,
        },
      }),
      remainingTimeoutMilliseconds,
    );
    const status = Number(response.status || 0);
    if (!MEDIA_REDIRECT_STATUS_CODES.has(status) || !response.location) {
      return response;
    }
    if (redirectCount === MAXIMUM_MEDIA_REDIRECT_COUNT) {
      return { ...response, ok: false };
    }
    let redirectedManifestUrl;
    try {
      redirectedManifestUrl = new URL(
        response.location,
        response.url || currentManifestUrl,
      ).href;
    } catch (_) {
      return { ...response, ok: false };
    }
    if (visitedManifestUrls.has(redirectedManifestUrl)) {
      return { ...response, ok: false };
    }
    visitedManifestUrls.add(redirectedManifestUrl);
    currentManifestUrl = redirectedManifestUrl;
  }
  return { ok: false, status: 0 };
}

function iso8601DurationSeconds(value) {
  const match = String(value || "").trim().match(
    /^P(?:(\d+(?:\.\d+)?)D)?(?:T(?:(\d+(?:\.\d+)?)H)?(?:(\d+(?:\.\d+)?)M)?(?:(\d+(?:\.\d+)?)S)?)?$/i,
  );
  if (!match) return null;
  const days = Number(match[1] || 0);
  const hours = Number(match[2] || 0);
  const minutes = Number(match[3] || 0);
  const seconds = Number(match[4] || 0);
  return positiveNumberOrNull(
    (((days * HOURS_PER_DAY) + hours) * MINUTES_PER_HOUR + minutes) *
      SECONDS_PER_MINUTE + seconds,
  );
}

function mediaPlaylistDurationSeconds(manifestBody) {
  if (
    !manifestBody.includes("#EXT-X-ENDLIST") &&
    !/#EXT-X-PLAYLIST-TYPE\s*:\s*VOD/i.test(manifestBody)
  ) {
    return null;
  }
  let durationSeconds = 0;
  let segmentCount = 0;
  manifestBody.split(/\r?\n/).forEach((line) => {
    const match = line.match(/^#EXTINF\s*:\s*([0-9]+(?:\.[0-9]+)?)/i);
    const segmentDurationSeconds = positiveNumberOrNull(match && match[1]);
    if (segmentDurationSeconds == null) return;
    durationSeconds += segmentDurationSeconds;
    segmentCount += 1;
  });
  if (segmentCount === 0 || durationSeconds <= 0) return null;
  return Math.round(durationSeconds * MILLISECONDS_PER_SECOND) /
    MILLISECONDS_PER_SECOND;
}

function hlsManifestVariants(manifestBody, parentManifestUrl) {
  const lines = manifestBody.split(/\r?\n/);
  const variants = [];
  for (let lineIndex = 0; lineIndex < lines.length; lineIndex += 1) {
    const declaration = lines[lineIndex].trim();
    if (!declaration.startsWith("#EXT-X-STREAM-INF:")) continue;
    const resolution = declaration.match(/RESOLUTION=\d+x(\d+)/i);
    for (let childIndex = lineIndex + 1; childIndex < lines.length; childIndex += 1) {
      const childAddress = lines[childIndex].trim();
      if (childAddress.startsWith("#EXT-X-STREAM-INF:")) break;
      if (!childAddress || childAddress.startsWith("#")) continue;
      try {
        variants.push({ url: new URL(childAddress, parentManifestUrl).href,
          height: resolution ? Number(resolution[1]) : 0 });
      } catch (_) { /* Ignore malformed candidates. */ }
      break;
    }
  }
  return variants;
}

function firstHlsChildManifestUrl(manifestBody, parentManifestUrl, preferredHeight = null) {
  const variants = hlsManifestVariants(manifestBody, parentManifestUrl);
  if (preferredHeight > 0) {
    const knownVariants = variants.filter(variant => variant.height > 0);
    knownVariants.sort((left, right) => Math.abs(left.height - preferredHeight) -
      Math.abs(right.height - preferredHeight) || left.height - right.height);
    if (knownVariants.length) return knownVariants[0].url;
  }
  return variants.length ? variants[0].url : "";
}

function sourceDurationConfidence(stream, expectedDurationSecondsValue) {
  if (expectedDurationSecondsValue == null) {
    return DURATION_CONFIDENCE_UNFILTERED;
  }
  const actualDurationSeconds = positiveNumberOrNull(stream.duration_seconds);
  if (actualDurationSeconds == null) return DURATION_CONFIDENCE_UNKNOWN;
  const toleranceSeconds = Math.max(
    MINIMUM_DURATION_TOLERANCE_SECONDS,
    expectedDurationSecondsValue * DURATION_TOLERANCE_RATIO,
  );
  return Math.abs(actualDurationSeconds - expectedDurationSecondsValue) <= toleranceSeconds
    ? DURATION_CONFIDENCE_VALIDATED
    : DURATION_CONFIDENCE_REJECTED;
}

function isSourceDurationAccepted(stream, expectedDurationSecondsValue) {
  return sourceDurationConfidence(stream, expectedDurationSecondsValue) !==
    DURATION_CONFIDENCE_REJECTED;
}

function isValidatedDurationConfidence(durationConfidence) {
  return durationConfidence === DURATION_CONFIDENCE_UNFILTERED ||
    durationConfidence === DURATION_CONFIDENCE_VALIDATED;
}

function observationsWithAcceptedDuration(
  observations,
  streams,
  expectedDurationSecondsValue,
) {
  const streamList = [...streams];
  if (expectedDurationSecondsValue == null) return observations;

  return observations.map((observation) => {
    const serverStreams = streamList.filter((stream) =>
      stream.server === observation.server
    );
    const hasAcceptedDuration = serverStreams.some((stream) =>
      isSourceDurationAccepted(stream, expectedDurationSecondsValue)
    );
    if (serverStreams.length === 0 || hasAcceptedDuration) {
      return observation;
    }
    return {
      ...observation,
      successful: false,
      failure: "implausible_duration",
    };
  });
}

async function nextCompletedServerRequest({
  activeServerRequests,
  deadlineMilliseconds,
}) {
  const completedRequest = Promise.race(activeServerRequests.values());
  if (deadlineMilliseconds == null) return completedRequest;
  const remainingMilliseconds = deadlineMilliseconds - Date.now();
  if (remainingMilliseconds <= 0) return null;
  let timeoutIdentifier = 0;
  const deadlineResult = new Promise((resolve) => {
    timeoutIdentifier = setTimeout(() => resolve(null), remainingMilliseconds);
  });
  return Promise.race([completedRequest, deadlineResult]).finally(() => {
    clearTimeout(timeoutIdentifier);
  });
}

async function recordAggregatedServerResults(capabilities, observations) {
  if (typeof capabilities.recordServerResult !== "function") return;
  const providerFailureCategory = commonProviderFailureCategory(observations);
  for (const observation of observations) {
    await capabilities.recordServerResult(serverQualityObservationWireValue(
      observation,
      observation.successful
        ? "none"
        : providerFailureCategory || "server",
    ));
  }
}

function serverQualityObservationWireValue(observation, failureCategory) {
  return {
    provider: observation.provider,
    server: observation.server,
    successful: observation.successful,
    elapsed_milliseconds: observation.elapsedMilliseconds,
    failure: observation.failure,
    failure_category: failureCategory,
  };
}

function commonProviderFailureCategory(observations) {
  if (observations.length < 2 || observations.some((observation) => observation.successful)) {
    return "";
  }
  const firstFailure = String(observations[0].failure || "").trim().toLowerCase();
  const firstCategory = providerFailureCategory(firstFailure);
  if (!firstCategory) return "";
  const everyFailureMatches = observations.every((observation) => {
    const failure = String(observation.failure || "").trim().toLowerCase();
    return failure === firstFailure && providerFailureCategory(failure) === firstCategory;
  });
  return everyFailureMatches ? firstCategory : "";
}

function providerFailureCategory(failure) {
  if (failure === "http_401" || failure === "http_403") return "authentication";
  if (failure.startsWith("configuration_")) return "configuration";
  return "";
}

function buildResult({
  input,
  title,
  rankedServers,
  sourceByCandidateIdentity,
  logs,
  startedAt,
  resolutionResults = [],
  eligibleOnly = false,
}) {
  return {
    provider: "67movies",
    plugin: {
      id: globalThis.resolverPlugin.id,
      version: globalThis.resolverPlugin.version,
    },
    title,
    mode: "67movies_tmdb",
    durationMs: Math.max(0, Date.now() - startedAt),
    streams: input.purpose !== "download" ? [...sourceByCandidateIdentity.values()] : orderedStreams(
      sourceByCandidateIdentity,
      rankedServers,
      input.purpose === "download" ? "download" : "playback",
      eligibleOnly,
      positiveNumberOrNull(input.expected_duration_seconds),
    ),
    logs: logs.slice(),
    raw: {
      input: {
        reference: String(input.ref || ""),
        season: input.season || 0,
        episode: input.episode || 0,
      },
      servers: resolutionResults,
    },
  };
}

function isHighResolutionOnlyStream(stream) {
  const heights = String(stream.quality || "").match(/\d{3,4}/g) || [];
  return heights.length > 0 && heights.every((height) => Number(height) > 1080);
}

function orderedStreams(
  sourceByCandidateIdentity,
  rankedServers,
  purpose,
  eligibleOnly,
  expectedDurationSecondsValue,
) {
  const serverOrder = new Map(rankedServers.map((server, index) => [server, index]));
  const ordered = [...sourceByCandidateIdentity.values()]
    .filter((stream) => !eligibleOnly || isEligibleCdnStatus(stream.cdn_quality_status))
    .filter((stream) => !eligibleOnly || purpose === "download" ||
      !isHighResolutionOnlyStream(stream))
    .sort((left, right) => {
    const durationConfidenceDifference = durationConfidencePreference(
      sourceDurationConfidence(left, expectedDurationSecondsValue),
    ) - durationConfidencePreference(
      sourceDurationConfidence(right, expectedDurationSecondsValue),
    );
    if (durationConfidenceDifference !== 0) return durationConfidenceDifference;
    if (purpose === "playback") {
      const highResolutionDifference = Number(isHighResolutionOnlyStream(left)) -
        Number(isHighResolutionOnlyStream(right));
      if (highResolutionDifference !== 0) return highResolutionDifference;
    }
    const cdnStatusDifference = cdnStatusPreference(left.cdn_quality_status) -
      cdnStatusPreference(right.cdn_quality_status);
    if (cdnStatusDifference !== 0) return cdnStatusDifference;
    const cdnScoreDifference = Number(right.cdn_quality_score || 0) -
      Number(left.cdn_quality_score || 0);
    if (cdnScoreDifference !== 0) return cdnScoreDifference;
    const formatDifference = formatPreference(left.type, purpose) -
      formatPreference(right.type, purpose);
    if (formatDifference !== 0) return formatDifference;
    return (serverOrder.get(left.server) || 0) -
      (serverOrder.get(right.server) || 0);
  });
  return acceptedDurationStreams(
    ordered,
    expectedDurationSecondsValue,
    eligibleOnly,
  );
}

function acceptedDurationStreams(
  streams,
  expectedDurationSecondsValue,
  validatedDurationOnly,
) {
  return streams.filter((stream) => {
    const durationConfidence = sourceDurationConfidence(
      stream,
      expectedDurationSecondsValue,
    );
    return durationConfidence !== DURATION_CONFIDENCE_REJECTED &&
      (!validatedDurationOnly || durationConfidence !== DURATION_CONFIDENCE_UNKNOWN);
  });
}

function durationConfidencePreference(durationConfidence) {
  if (isValidatedDurationConfidence(durationConfidence)) return 0;
  if (durationConfidence === DURATION_CONFIDENCE_UNKNOWN) return 1;
  return 2;
}

function formatPreference(format, purpose) {
  if (purpose === "download") {
    if (format === "mp4") return 0;
    if (format === "hls") return 1;
    if (format === "dash") return 2;
    return 3;
  }
  if (format === "dash") return 0;
  if (format === "hls") return 1;
  if (format === "mp4") return 2;
  return 3;
}

function cdnStatusPreference(status) {
  if (status === "qualified") return 0;
  if (status === "unknown") return 1;
  if (status === "degraded") return 2;
  return 3;
}

function normalizedRanking(requestedRanking, coldStartOrder) {
  const serverSet = new Set(coldStartOrder);
  if (!Array.isArray(requestedRanking) || !requestedRanking.length) {
    return coldStartOrder.slice();
  }
  const rankingEntries = requestedRanking.map((entry) =>
    typeof entry === "string"
      ? { server: String(entry).trim().toLowerCase(), suppressed: false }
      : {
        server: String(entry && entry.server || "").trim().toLowerCase(),
        suppressed: entry && entry.suppressed === true,
      }
  );
  const suppressedServers = new Set(
    rankingEntries.filter((entry) => entry.suppressed).map((entry) => entry.server),
  );
  const requestedServers = rankingEntries
    .filter((entry) => !entry.suppressed)
    .map((entry) => entry.server);
  const ranked = [...new Set(requestedServers)].filter((server) => serverSet.has(server));
  coldStartOrder.forEach((server) => {
    if (!suppressedServers.has(server) && !ranked.includes(server)) ranked.push(server);
  });
  return ranked;
}

// These aliases and families follow verified upstream contracts, not display-name similarity.
function canonicalServerIdentifier(value) {
  const identifier = String(value || "").trim().toLowerCase();
  if (identifier === "vidlink") return "vidlinkpro";
  return ["vidsrc.mov", "vidsrc.fyi", "vidsrcto", "vidsrcfyi"].includes(identifier) ? "vsembed" : identifier;
}

function serverSourceFamily(server) {
  return server === "vidking" ? "videasy" : server;
}

function normalizedExcludedServerNames(excludedServerNames) {
  if (!Array.isArray(excludedServerNames)) return new Set();
  return new Set(excludedServerNames
    .map(canonicalServerIdentifier)
    .filter(Boolean));
}

function normalizedExcludedMediaHosts(excludedMediaHosts) {
  if (!Array.isArray(excludedMediaHosts)) return new Set();
  return new Set(excludedMediaHosts
    .map((mediaHost) => String(mediaHost || "").trim().replace(/\.+$/, "").toLowerCase())
    .filter(Boolean));
}

function configuredRequestTimeout(capabilities) {
  return positiveIntegerOrNull(capabilities.serverRequestTimeoutMilliseconds) ||
    SERVER_REQUEST_TIMEOUT_MILLISECONDS;
}

function parseJson(body, message) {
  try {
    return JSON.parse(String(body));
  } catch (_) {
    throw new Error(message);
  }
}

function apiHeaders(referer, origin) {
  return {
    Accept: "application/json, text/plain, */*",
    Referer: normalizedReferer(referer),
    ...(origin ? { Origin: origin } : {}),
    "User-Agent": userAgent(),
  };
}

function mediaHeaders(referer) {
  return {
    Referer: normalizedReferer(referer),
    "User-Agent": userAgent(),
  };
}

function normalizedReferer(value) {
  try {
    const parsed = new URL(value);
    return parsed.pathname === "/" && !parsed.search && !parsed.hash
      ? `${parsed.origin}/`
      : parsed.href;
  } catch (_) {
    return String(value);
  }
}

function userAgent() {
  return typeof navigator === "undefined" ? "Mozilla/5.0" : String(navigator.userAgent);
}

function vidloveEmbedUrl(parameters) {
  return parameters.mediaType === "movie"
    ? `${VIDLOVE_PLAYER_ORIGIN}/embed/movie/${parameters.tmdbIdentifier}`
    : `${VIDLOVE_PLAYER_ORIGIN}/embed/tv/${parameters.tmdbIdentifier}/${parameters.season}/${parameters.episode}`;
}

function cinezoEmbedUrl(parameters) {
  return parameters.mediaType === "movie"
    ? `${CINEZO_PLAYER_ORIGIN}/embed/movie/${parameters.tmdbIdentifier}`
    : `${CINEZO_PLAYER_ORIGIN}/embed/tv/${parameters.tmdbIdentifier}/${parameters.season}/${parameters.episode}`;
}

function videasyEmbedUrl(parameters) {
  return parameters.mediaType === "movie"
    ? `${VIDEASY_PLAYER_ORIGIN}/movie/${parameters.tmdbIdentifier}`
    : `${VIDEASY_PLAYER_ORIGIN}/tv/${parameters.tmdbIdentifier}/${parameters.season}/${parameters.episode}`;
}

function oneHundredElevenMoviesEmbedUrl(parameters) {
  return parameters.mediaType === "movie"
    ? `${ONE_HUNDRED_ELEVEN_MOVIES_ORIGIN}/movie/${parameters.tmdbIdentifier}`
    : `${ONE_HUNDRED_ELEVEN_MOVIES_ORIGIN}/tv/${parameters.tmdbIdentifier}/${parameters.season}/${parameters.episode}`;
}

function publicEmbedUrl(parameters) {
  const paths = {
    vidsuper: parameters.mediaType === "movie"
      ? `${VIDSUPER_ORIGIN}/movie/${parameters.tmdbIdentifier}`
      : `${VIDSUPER_ORIGIN}/tv/${parameters.tmdbIdentifier}/${parameters.season}/${parameters.episode}`,
    vidlinkpro: parameters.mediaType === "movie"
      ? `${VIDLINK_PRO_ORIGIN}/movie/${parameters.tmdbIdentifier}`
      : `${VIDLINK_PRO_ORIGIN}/tv/${parameters.tmdbIdentifier}/${parameters.season}/${parameters.episode}`,
    vidup: parameters.mediaType === "movie"
      ? `${VIDUP_ORIGIN}/movie/${parameters.tmdbIdentifier}`
      : `${VIDUP_ORIGIN}/tv/${parameters.tmdbIdentifier}/${parameters.season}/${parameters.episode}`,
    vsembed: parameters.mediaType === "movie"
      ? `${VSEMBED_ORIGIN}/embed/movie/${parameters.tmdbIdentifier}`
      : `${VSEMBED_ORIGIN}/embed/tv/${parameters.tmdbIdentifier}/${parameters.season}/${parameters.episode}`,
  };
  return paths[parameters.server];
}

function wait(capabilities, milliseconds) {
  return typeof capabilities.wait === "function"
    ? capabilities.wait(milliseconds)
    : new Promise((resolve) => setTimeout(resolve, milliseconds));
}

async function requestWithRetry({ capabilities, request, timeoutMilliseconds, purpose }) {
  let lastError = null;
  // Playback retries share one request budget. Downloads keep two full attempts.
  const deadlineMilliseconds = purpose === "playback" ? Date.now() + timeoutMilliseconds : null;
  for (let attemptNumber = 1; attemptNumber <= API_REQUEST_ATTEMPT_COUNT; attemptNumber += 1) {
    try {
      const attemptTimeoutMilliseconds = deadlineMilliseconds == null ? timeoutMilliseconds
        : Math.min(timeoutMilliseconds, deadlineMilliseconds - Date.now());
      if (attemptTimeoutMilliseconds <= 0) throw new Error("server_timeout");
      return await withTimeout(
        capabilities.request({
          ...request,
          timeout_milliseconds: attemptTimeoutMilliseconds,
        }),
        attemptTimeoutMilliseconds,
      );
    } catch (error) {
      lastError = error;
      if (attemptNumber === API_REQUEST_ATTEMPT_COUNT || deadlineMilliseconds != null &&
          Date.now() + API_REQUEST_RETRY_DELAY_MILLISECONDS >= deadlineMilliseconds) break;
      await wait(capabilities, API_REQUEST_RETRY_DELAY_MILLISECONDS);
    }
  }
  throw lastError || new Error("request_failed");
}

function withTimeout(promise, milliseconds) {
  let timeoutIdentifier;
  const timeout = new Promise((_, reject) => {
    timeoutIdentifier = setTimeout(
      () => reject(new Error("server_timeout")),
      milliseconds,
    );
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timeoutIdentifier));
}

function decryptVideasyPayload(encodedPayload, key, seed) {
  const encrypted = base64UrlBytes(encodedPayload);
  const keyStream = videasyKeyStream(String(key || ""), seed, encrypted.length);
  const decrypted = new Uint8Array(encrypted.length);
  for (let index = 0; index < encrypted.length; index += 1) {
    decrypted[index] = encrypted[index] ^ keyStream[index];
  }
  for (let index = 0; index < VIDEASY_MAGIC_BYTES.length; index += 1) {
    if (decrypted[index] !== VIDEASY_MAGIC_BYTES[index]) {
      throw new Error("videasy_decrypt_failed");
    }
  }
  return new TextDecoder("utf-8").decode(decrypted.subarray(VIDEASY_MAGIC_BYTES.length));
}

function base64UrlBytes(value) {
  const normalized = String(value).replace(/-/g, "+").replace(/_/g, "/");
  const padded = normalized.padEnd(4 * Math.ceil(normalized.length / 4), "=");
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes;
}

function videasyKeyStream(key, seed, length) {
  const state = videasyState(key, seed);
  const bytes = new Uint8Array(length);
  let wordIndex = 0;
  for (let index = 0; index < length;) {
    const word = videasyNextWord(state, wordIndex);
    wordIndex += 1;
    bytes[index] = word & 255;
    index += 1;
    if (index < length) bytes[index++] = (word >>> 8) & 255;
    if (index < length) bytes[index++] = (word >>> 16) & 255;
    if (index < length) bytes[index++] = (word >>> 24) & 255;
  }
  return bytes;
}

function videasyState(key, seed) {
  const state = new Array(61);
  let accumulator = mixWord(fnvWord(key) ^ mixWord((seed >>> 0) ^ 2654435769));
  for (let index = 0; index < 8; index += 1) {
    if ((index * (index + 1) & 1) === 0) {
      const slot = accumulator % 61;
      accumulator = rotateWord((accumulator + 2654435769) >>> 0, 7 + (7 & index));
      state[slot] = (accumulator ^ mixWord(accumulator)) >>> 0;
      accumulator = mixWord((accumulator + slot) >>> 0);
    } else {
      state[index] = VIDEASY_WORDS[index & 15];
    }
  }
  return { state, accumulator: mixWord((2779096485 ^ accumulator) >>> 0) };
}

function videasyNextWord(value, index) {
  const slot = value.accumulator % 61;
  const existsMask = 0 - Number(slot in value.state);
  const existing = value.state[slot] >>> 0;
  const mixed = (existing ^ Math.imul(2654435769, index + 1)) >>> 0;
  let word = ((value.accumulator ^ mixed) | (value.accumulator & mixed & existsMask)) >>> 0;
  word = (rotateWord((word + value.accumulator) >>> 0, slot & 31) ^
    rotateWord(value.accumulator, Math.imul(slot, 7) & 31)) >>> 0;
  value.accumulator = mixWord((word + 2654435769) >>> 0);
  value.state[slot] = value.accumulator;
  return value.accumulator;
}

function fnvWord(value) {
  let word = 2166136261;
  for (let index = 0; index < value.length; index += 1) {
    word = Math.imul(word ^ value.charCodeAt(index), 16777619) >>> 0;
  }
  return mixWord(word);
}

function mixWord(value) {
  let word = value >>> 0;
  word ^= word >>> 16;
  word = Math.imul(word, 2246822507) >>> 0;
  word ^= word >>> 13;
  word = Math.imul(word, 3266489909) >>> 0;
  return (word ^ word >>> 16) >>> 0;
}

function rotateWord(value, count) {
  const normalized = count & 31;
  return normalized === 0
    ? value >>> 0
    : (value << normalized | value >>> (32 - normalized)) >>> 0;
}

const SIXTY_SEVEN_MOVIES_SITE_ORIGIN = "https://67movies.gd";
const VIDNEST_ORIGIN = "https://vidnest.fun";
const TWO_EMBED_PLAYER_ORIGIN = "https://vidsrc.buzz";
const VIDNEST_API_ORIGIN = "https://new.vidnest.fun";
const VIDNEST_MOVIE_PROVIDER_ORDER = ["catflix", "filxer", "prime", "gama", "zeta", "alfa", "ophim", "beta", "sigma", "lamda", "hexa", "delta"];
const VIDNEST_TELEVISION_PROVIDER_ORDER = ["catflix", "zeta", "filxer", "prime", "ophim", "beta", "alfa", "sigma", "gama", "lamda", "hexa", "delta"];
const VIDNEST_PROVIDER_PATHS = {
  catflix: "yflix", filxer: "rogflix", prime: "vidrock", gama: "vidzee", zeta: "nextgencloudfabric",
  alfa: "videasy", ophim: "klikxxi", beta: "vidxyz", sigma: "hollymoviehd", lamda: "allmovies",
  hexa: "vidlink", delta: "allmovies",
};
const VIDNEST_MEGACLOUD_PROXY_ORIGIN = "https://megacloud.animanga.fun";
const VIDNEST_PROXY_ORIGINS = [
  "https://vidproxy.alfa-3bd.workers.dev", "https://vidproxy.beta-fa8.workers.dev",
  "https://vidproxy.gama-f83.workers.dev", "https://vidproxy.lamda-5d0.workers.dev",
  "https://dark-sky-796e.flixer-d6b.workers.dev", "https://autumn-fire-7c7b.zeta-7cc.workers.dev",
];
const STANDARD_BASE64_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/=";
const VIDNEST_BASE64_ALPHABET = "RB0fpH8ZEyVLkv7c2i6MAJ5u3IKFDxlS1NTsnGaqmXYdUrtzjwObCgQP94hoeW+/=";
const METADATA_CACHE_KEY = "67movies.metadata.v1";
const METADATA_CACHE_LIFETIME_MILLISECONDS = 60_000;
const METADATA_API_BASE_URL = "https://db.speedracelight.com/3";
const VIDLOVE_API_BASE_URL = "https://api.tungtungtungtungsahur.app";
const VIDLOVE_PLAYER_ORIGIN = "https://player.vidlove.cc";
const VIDLOVE_SOURCE_PROVIDER_ORDER = ["moviebox2", "warden", "cinefreak", "vidapi"];
const CINEZO_API_BASE_URL = "https://proxy1.flikhub.net";
const CINEZO_DASH_API_BASE_URL = "https://proxy3.flikhub.net";
const CINEZO_PLAYER_ORIGIN = "https://player.cinezo.live";
const VIDROCK_ORIGIN = "https://vidrock.net";
const VIDROCK_PUBLIC_URL_KEY = "7f3e9c2a8b5d1f4e6a9c3b7d2e5f8a1c4b6d9e2f5a8c1b4d7e9f2a5c8b1d4e7f";
// Nova uses image-prefixed transport packets, Atlas rejected media requests,
// and Astra returns a JSON playlist instead of media. Enable only native HLS.
const VIDROCK_COMPATIBLE_SOURCES = new Set(["Luna", "Orion"]);
const PEACHIFY_ORIGIN = "https://peachify.top";
const PEACHIFY_API_BASE_URL = "https://none.eat-peach.sbs";
const PEACHIFY_MEDIA_PROXY_ORIGIN = "https://a.eat-peach.sbs";
const VIDEASY_API_BASE_URL = "https://api.speedracelight.com";
const VIDKING_PLAYER_ORIGIN = "https://www.vidking.net";
const VIDEASY_PLAYER_ORIGIN = "https://player.videasy.to";
const ONE_HUNDRED_ELEVEN_MOVIES_ORIGIN = "https://111movies.net";
const VIDSUPER_ORIGIN = "https://vidsuper.net";
const VIDLINK_PRO_ORIGIN = "https://vidlink.pro";
const VIDUP_ORIGIN = "https://vidup.to";
const VSEMBED_ORIGIN = "https://vsembed.ru";
const CONCURRENT_SERVER_REQUEST_COUNT = 3;
const RESOLVER_EXECUTION_TIMEOUT_MILLISECONDS = 90_000;
const TARGET_ELIGIBLE_CDN_COUNT = 2;
const SERVER_REQUEST_TIMEOUT_MILLISECONDS = 15_000;
const MEDIA_MANIFEST_PLAYBACK_PROBE_TIMEOUT_MILLISECONDS = 15_000;
const MEDIA_MANIFEST_DOWNLOAD_PROBE_TIMEOUT_MILLISECONDS = 15_000;
const MAXIMUM_MEDIA_REDIRECT_COUNT = 5;
const MEDIA_REDIRECT_STATUS_CODES = new Set([301, 302, 303, 307, 308]);
const MAXIMUM_HLS_MANIFEST_DEPTH = 2;
const MAXIMUM_MEDIA_MANIFEST_CHARACTER_COUNT = 2_000_000;
const MILLISECONDS_PER_SECOND = 1_000;
const SECONDS_PER_MINUTE = 60;
const MINUTES_PER_HOUR = 60;
const HOURS_PER_DAY = 24;
const MINIMUM_DURATION_TOLERANCE_SECONDS = 60;
const DURATION_TOLERANCE_RATIO = 0.2;
const SOURCE_DURATION_SEARCH_TIMEOUT_MILLISECONDS = 40_000;
const DURATION_CONFIDENCE_UNFILTERED = "unfiltered";
const DURATION_CONFIDENCE_VALIDATED = "validated";
const DURATION_CONFIDENCE_UNKNOWN = "unknown";
const DURATION_CONFIDENCE_REJECTED = "rejected";
const API_REQUEST_ATTEMPT_COUNT = 2;
const API_REQUEST_RETRY_DELAY_MILLISECONDS = 250;
const MAXIMUM_CONCURRENT_SOURCE_PROBE_COUNT = 3;
// Verified native adapters in website order, followed by retained legacy sources.
// VidSrc's two wrappers share the same player and one scheduling identity.
const SIXTY_SEVEN_MOVIES_SERVER_CATALOG = [
  ["vsembed", "vidsrc.mov / VidSrc.fyi"], ["vidrock", "VidRock"], ["vidnest", "Vidnest"],
  ["vidking", "VidKing"], ["vidlinkpro", "VidLink"], ["vidfast", "VidFast"], ["vidup", "VidUp"],
  ["videasy", "Videasy"], ["111movies", "111Movies"], ["2embed", "2Embed"], ["peachify", "Peachify"],
  ["cinezo", "Cinezo"], ["vidlove", "Vidlove"], ["vidsuper", "Vidsuper"],
];
const SIXTY_SEVEN_MOVIES_PLAYBACK_SERVER_ORDER = SIXTY_SEVEN_MOVIES_SERVER_CATALOG.map(([identifier]) => identifier);
const SIXTY_SEVEN_MOVIES_DOWNLOAD_SERVER_ORDER = [
  "cinezo", "vidrock", "peachify", "videasy", "vidking", "vidlove", "vidlinkpro", "111movies", "vidup", "vsembed", "vidsuper", "vidnest", "2embed", "vidfast",
];
const BLOCKED_MEDIA_HEADERS = new Set([
  "connection",
  "content-length",
  "host",
]);
const VIDEASY_MAGIC_BYTES = [109, 118, 109, 49];
const VIDEASY_WORDS = [
  1116352408, 1899447441, 3049323471, 3921009573,
  961987163, 1508970993, 2453635748, 2870763221,
  3624381080, 310598401, 607225278, 1426881987,
  1925078388, 2162078206, 2614888103, 3248222580,
];

// Public VidFast player protocol configuration, verified against movie and TV on 2026-09-24.
// These are frontend constants, not account credentials. Page tokens/nonces are generated per request.
const VIDFAST_ORIGIN = "https://vidfast.vc";
const VIDFAST_API_PREFIX = `${VIDFAST_ORIGIN}/1bd47015-5df0-535b-8e48-527c6d85c833/82f4544e/b/uto/ffa9f84cb6e7e213591516bca68bd105eb9a37746e66be715ec6df878e7c7842`;
const VIDFAST_PUBLIC_CSRF_TOKEN = "xLftZUWeDcciI2oH89tQf8jTGANS6NRv";
const VIDFAST_PUBLIC_REQUEST_KEY = "d97fc0e387a5c9fed76d55da4901a618852125a60bf0714f9947e85716b3032a";
const VIDFAST_PUBLIC_REQUEST_VECTOR = "b996c69115ab7c95823cd9b93b393ec6";
const VIDFAST_PUBLIC_RESPONSE_MATERIAL = "bb94fb50f20bec7cfaecf0eb45288e1a393e9cdfe6a97b81028f02d05655a28f324dda8e0000000000867a3302000000";

const METADATA_DEPENDENT_SERVERS = new Set(["videasy", "vidking"]);

const METADATA_BACKOFF_KEY = "67movies.metadata_backoff.v1";
const METADATA_BACKOFF_MILLISECONDS = 60_000;
