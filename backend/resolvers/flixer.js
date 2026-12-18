/* Flixer resolver plugin. Runtime initialization and decoding are owned by this script. */
globalThis.resolverPlugin = {
  id: "flixer",
  version: "1.0.49",
  minimumBridgeApiVersion: 2,

  listServers: withResolverExecutionTimeout(async (input, capabilities) => {
    const reference = String(input.ref || "").trim();
    const referenceMatch = reference.match(/^(movie|tv)\/(\d+)$/);
    if (!referenceMatch) {
      throw new Error("Flixer input must be movie/{id} or tv/{id}");
    }
    const mediaType = referenceMatch[1];
    const tmdbIdentifier = referenceMatch[2];
    const season = Number.isInteger(input.season) && input.season > 0 ? input.season : null;
    const episode = Number.isInteger(input.episode) && input.episode > 0 ? input.episode : null;
    if (mediaType === "tv" && (season == null || episode == null)) {
      throw new Error("Flixer television input requires season and episode");
    }
    const [runtime, serverClock] = await Promise.all([
      loadFlixerRuntime(capabilities),
      loadServerTimestamp(capabilities).then(timestamp => ({ timestamp, readAtMilliseconds: Date.now() })),
    ]);
    const endpoint = mediaType === "movie"
      ? `${FLIXER_API_BASE_URL}/api/tmdb/movie/${tmdbIdentifier}/images`
      : `${FLIXER_API_BASE_URL}/api/tmdb/tv/${tmdbIdentifier}/season/${season}/episode/${episode}/images`;
    const response = await requestFlixerWithClockRetry(capabilities, {
      method: "GET",
      url: endpoint,
      headers: {
        Accept: "text/plain",
        bW90aGFmYWth: "1",
        ...flixerBrowserHeaders(),
      },
    }, createFlixerSecureHeaders(capabilities, runtime.enhancementKey, endpoint, serverClock));
    if (!response.ok) {
      throw new Error(`Flixer server list failed: HTTP ${response.status}`);
    }
    const servers = orderByNatoAlphabet(
      enabledServerIdentifiers(await decodePayload(response.body, runtime)),
    );
    if (!servers.length) throw new Error("Flixer returned no enabled servers");
    return {
      provider: "flixer",
      servers: servers.map((identifier) => ({
        id: identifier,
        display_name: identifier,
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
      throw new Error("Flixer input must be movie/{id} or tv/{id}");
    }
    const mediaType = referenceMatch[1];
    const tmdbIdentifier = referenceMatch[2];
    const purpose = input.purpose === "download" ? "download" : "playback";
    const expectedDurationSecondsValue = positiveNumberOrNull(
      input.expected_duration_seconds,
    );
    const season = Number.isInteger(input.season) && input.season > 0 ? input.season : null;
    const episode = Number.isInteger(input.episode) && input.episode > 0 ? input.episode : null;
    if (mediaType === "tv" && (season == null || episode == null)) {
      throw new Error("Flixer television input requires season and episode");
    }
    const selectedServer = String(input.selected_server || "").trim().toLowerCase();
    const usesSelectedServer = selectedServer.length > 0;
    if (usesSelectedServer && !isServerIdentifier(selectedServer)) {
      throw new Error("Flixer server identifier is invalid");
    }
    if (Number(capabilities.bridgeApiVersion || 0) < 2 ||
      typeof capabilities.request !== "function"
    ) {
      throw new Error("Flixer runtime capability is unavailable");
    }
    const [runtime, serverClock] = await Promise.all([
      loadFlixerRuntime(capabilities),
      loadServerTimestamp(capabilities).then(timestamp => ({ timestamp, readAtMilliseconds: Date.now() })),
    ]);
    const enhancementKey = runtime.enhancementKey;
    log("runtime:ready owner=script");
    const endpoint = mediaType === "movie"
      ? `${FLIXER_API_BASE_URL}/api/tmdb/movie/${tmdbIdentifier}/images`
      : `${FLIXER_API_BASE_URL}/api/tmdb/tv/${tmdbIdentifier}/season/${season}/episode/${episode}/images`;
    const secureHeaders = createFlixerSecureHeaders(capabilities, enhancementKey, endpoint, serverClock);

    // Like the website's fetchServerSource, a selected server goes straight to
    // the source endpoint. listServers already supplied the UI catalog; do not
    // refetch it for every playback failover or selected-server download.
    let configuredServerOrder = [selectedServer];
    if (!usesSelectedServer) {
      log(`servers:start type=${mediaType}`);
      const serverListResponse = await requestFlixerWithClockRetry(capabilities, {
        method: "GET",
        url: endpoint,
        headers: {
          Accept: "text/plain",
          bW90aGFmYWth: "1",
          ...flixerBrowserHeaders(),
        }
      }, secureHeaders);
      if (!serverListResponse.ok) {
        throw new Error(`Flixer server list failed: HTTP ${serverListResponse.status}`);
      }
      const serverListPayload = await decodePayload(serverListResponse.body, runtime);
      configuredServerOrder = orderByNatoAlphabet(enabledServerIdentifiers(serverListPayload));
      if (!configuredServerOrder.length) throw new Error("Flixer returned no enabled servers");
    }
    const excludedServerNames = normalizedExcludedServerNames(input.excluded_servers);
    const excludedMediaHosts = normalizedExcludedMediaHosts(input.excluded_media_hosts);
    const targetEligibleCdnCount = usesSelectedServer
      ? 1
      :
      purpose === "download" &&
        (excludedServerNames.size > 0 || excludedMediaHosts.size > 0)
        ? 1
        : TARGET_ELIGIBLE_CDN_COUNT;
    const coldStartOrder = usesSelectedServer
      ? [selectedServer]
      : configuredServerOrder.filter((server) => !excludedServerNames.has(server));
    const retryableExcludedServers = !usesSelectedServer && excludedMediaHosts.size > 0
      ? configuredServerOrder.filter((server) => excludedServerNames.has(server))
      : [];
    const requestedRanking = purpose === "download" && !usesSelectedServer && typeof capabilities.rankServers === "function"
      ? await capabilities.rankServers("flixer", coldStartOrder.slice())
      : coldStartOrder;
    const rankedServers = normalizedRanking(requestedRanking, coldStartOrder)
      .concat(retryableExcludedServers);
    log(`servers:ready count=${rankedServers.length}`);

    // Website startup tries NATO servers in order and hands the first usable
    // URL to its player. Manifest duration probes are not a startup prerequisite.
    if (purpose === "playback") {
      const sourceByCandidateIdentity = new Map();
      const resolutionResults = [];
      for (const server of rankedServers) {
        log(`server:start name=${server}`);
        const resolution = await resolveServer({
          server, endpoint, secureHeaders, runtime, purpose, capabilities,
        });
        let rejectedDuration = false;
        for (const [sourceIndex, source] of resolution.sourceCandidates.entries()) {
          const metadata = mediaMetadataFromSource(source);
          if (excludedMediaHosts.has(metadata.mediaHost)) continue;
          const identity = sourceTransportIdentity(source, metadata);
          const stream = streamFromSource(server, source, metadata,
            resolution.elapsedMilliseconds, identity, sourceIndex,
            unknownCdnAssessment(metadata.mediaHost));
          if (sourceDurationConfidence(stream, expectedDurationSecondsValue) === DURATION_CONFIDENCE_REJECTED) {
            rejectedDuration = true;
            continue;
          }
          sourceByCandidateIdentity.set(identity, stream);
        }
        resolutionResults.push({ server, elapsedMilliseconds: resolution.elapsedMilliseconds,
          sourceCount: sourceByCandidateIdentity.size,
          failure: sourceByCandidateIdentity.size > 0 ? "" : rejectedDuration
            ? "implausible_duration" : resolution.failure || "no_sources" });
        if (sourceByCandidateIdentity.size > 0) {
          log(`server:player_handoff name=${server} streams=${sourceByCandidateIdentity.size}`);
          break;
        }
      }
      if (!usesSelectedServer) {
        await recordAggregatedServerResults(capabilities, resolutionResults.map(result => ({
          ...result, provider: "flixer",
          successful: [...sourceByCandidateIdentity.values()].some(stream => stream.server === result.server),
        })));
      }
      return buildResult({ input, rankedServers, sourceByCandidateIdentity,
        logs, startedAt, resolutionResults });
    }

    const sourceByCandidateIdentity = new Map();
    const validatedEligibleMediaHosts = new Set();
    const resolutionResults = [];
    const serverQualityObservations = [];
    const activeServerRequests = new Map();
    let nextServerIndex = 0;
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
        const isHighResolutionFallback = input.purpose !== "download" &&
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
        input.purpose !== "download" &&
        addedValidatedEligibleSource &&
        typeof capabilities.emitResult === "function"
      ) {
        capabilities.emitResult(buildResult({
          input,
          rankedServers,
          sourceByCandidateIdentity,
          logs,
          startedAt,
          eligibleOnly: true,
        }));
      }
      return addedValidatedEligibleSource;
    };

    const launchNextServer = () => {
      const server = rankedServers[nextServerIndex];
      nextServerIndex += 1;
      const activeRequest = resolveAndAssessServer({
        server,
        endpoint,
        secureHeaders,
        runtime,
        purpose,
        capabilities,
        useQualityAssessment: !usesSelectedServer,
        canProcessCandidates,
        onCandidate: (candidate) => acceptCandidates(server, [candidate]),
      }).then((outcome) => ({ server, outcome }));
      activeServerRequests.set(server, activeRequest);
      log(`server:start name=${server}`);
    };
    const replenishServerRequests = () => {
      while (
        nextServerIndex < rankedServers.length &&
        activeServerRequests.size < (usesSelectedServer ? 1 : CONCURRENT_SERVER_REQUEST_COUNT) &&
        validatedEligibleMediaHosts.size < targetEligibleCdnCount
      ) {
        launchNextServer();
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
  endpoint,
  secureHeaders,
  runtime,
  purpose,
  capabilities,
  useQualityAssessment,
  canProcessCandidates,
  onCandidate,
}) {
  const startedAt = Date.now();
  const configuredTimeout = Number(capabilities.serverRequestTimeoutMilliseconds);
  const requestTimeoutMilliseconds = Number.isInteger(configuredTimeout) && configuredTimeout > 0
    ? configuredTimeout
    : SERVER_REQUEST_TIMEOUT_MILLISECONDS;
  const resolutionResult = await resolveServer({
    server,
    endpoint,
    secureHeaders,
    runtime,
    purpose,
    capabilities,
  });
  const candidatesBySourceIndex = [];
  const inspectedSourcesByIndex = [];
  const candidateCapabilities = {
    ...capabilities,
    request(request) {
      if (!canProcessCandidates()) return Promise.reject(new Error("resolution_finished"));
      return capabilities.request(request);
    },
  };
  const inspectCandidate = async (originalSource, sourceIndex) => {
    if (!canProcessCandidates()) return null;
    const source = await sourceWithManifestMetadata({
      source: originalSource,
      purpose,
      capabilities: candidateCapabilities,
      requestTimeoutMilliseconds,
    });
    if (!source || !canProcessCandidates()) return null;
    const sourceMetadata = mediaMetadataFromSource(source);
    const cdnAssessment = useQualityAssessment
      ? await assessCdnHost(sourceMetadata.mediaHost, capabilities)
      : unknownCdnAssessment(sourceMetadata.mediaHost);
    if (!canProcessCandidates()) return;
    const identity = sourceTransportIdentity(source, sourceMetadata);
    const candidate = {
      identity,
      mediaHost: sourceMetadata.mediaHost,
      cdnAssessment,
      eligible: isEligibleCdnStatus(cdnAssessment.status),
      stream: streamFromSource(
        server, source, sourceMetadata, Math.max(0, Date.now() - startedAt),
        identity, sourceIndex, cdnAssessment,
      ),
    };
    candidatesBySourceIndex[sourceIndex] = candidate;
    inspectedSourcesByIndex[sourceIndex] = source;
    return onCandidate(candidate) ? source : null;
  };
  await inspectSourceCandidates(resolutionResult.sourceCandidates, purpose, candidateCapabilities, inspectCandidate);
  const candidates = candidatesBySourceIndex.filter((candidate) => candidate != null);
  const elapsedMilliseconds = Math.max(0, Date.now() - startedAt);
  const failure = candidates.length ? "" : resolutionResult.failure || "no_sources";
  return {
    resolutionResult: {
      server,
      sourceCandidates: inspectedSourcesByIndex.filter((source) => source != null),
      sourceUrl: candidates.length ? candidates[0].stream.url : "",
      elapsedMilliseconds,
      failure,
    },
    candidates,
    serverQualityObservation: {
      provider: "flixer",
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

async function resolveServer({
  server,
  endpoint,
  secureHeaders,
  runtime,
  purpose,
  capabilities,
}) {
  const startedAt = Date.now();
  try {
    const configuredTimeout = Number(capabilities.serverRequestTimeoutMilliseconds);
    const requestTimeoutMilliseconds = Number.isInteger(configuredTimeout) && configuredTimeout > 0
      ? configuredTimeout
      : SERVER_REQUEST_TIMEOUT_MILLISECONDS;
    const response = await withTimeout(
      requestFlixerWithClockRetry(capabilities, {
        method: "GET",
        url: endpoint,
        timeout_milliseconds: requestTimeoutMilliseconds,
        headers: {
          Accept: "text/plain",
          "X-Only-Sources": "1",
          "X-Server": server,
          ...flixerBrowserHeaders(),
        }
      }, secureHeaders),
      requestTimeoutMilliseconds,
    );
    if (!response.ok) {
      return serverResolutionResult(
        server,
        [],
        startedAt,
        `http_${response.status}`,
      );
    }
    const payload = await decodePayload(response.body, runtime);
    const rawCandidates = sourceCandidates(payload, server);
    const filteredCandidates = rawCandidates.filter((source) => !isMovieBoxPlaceholderUrl(source.url));
    const placeholderCount = rawCandidates.length - filteredCandidates.length;
    if (placeholderCount > 0 && typeof capabilities.log === "function") {
      capabilities.log(`server:placeholder_filtered name=${server} count=${placeholderCount}`);
    }
    const candidates = uniqueSourceCandidates(filteredCandidates);
    return serverResolutionResult(
      server,
      candidates,
      startedAt,
      candidates.length ? "" : "no_sources",
    );
  } catch (error) {
    return serverResolutionResult(
      server,
      "",
      startedAt,
      error && error.message ? String(error.message) : "resolution_failed",
    );
  }
}

function serverResolutionResult(server, sourceCandidateValues, startedAt, failure) {
  const normalizedSourceCandidates = Array.isArray(sourceCandidateValues)
    ? sourceCandidateValues
    : [];
  return {
    server,
    sourceCandidates: normalizedSourceCandidates,
    sourceUrl: normalizedSourceCandidates[0] ? normalizedSourceCandidates[0].url : "",
    elapsedMilliseconds: Math.max(0, Date.now() - startedAt),
    failure,
  };
}

async function loadFlixerRuntime(capabilities) {
  const responses = await withTimeout(Promise.all([
    capabilities.request({
      method: "GET",
      url: `${FLIXER_API_BASE_URL}/assets/wasm/img_data.js`,
      scope: "runtime",
      headers: { Accept: "application/javascript" },
      response_type: "text",
      timeout_milliseconds: SERVER_REQUEST_TIMEOUT_MILLISECONDS,
    }),
    capabilities.request({
      method: "GET",
      url: `${FLIXER_API_BASE_URL}/assets/wasm/img_data_bg.wasm`,
      scope: "runtime",
      headers: { Accept: "application/wasm" },
      response_type: "base64",
      timeout_milliseconds: SERVER_REQUEST_TIMEOUT_MILLISECONDS,
    }),
  ]), SERVER_REQUEST_TIMEOUT_MILLISECONDS);
  if (responses.some((response) => !response.ok)) {
    throw new Error("Flixer trusted runtime request failed");
  }
  const binaryString = atob(responses[1].body);
  if (!responses[0].body || binaryString.length === 0) {
    throw new Error("Flixer runtime resources are empty");
  }
  const wasmBytes = Uint8Array.from(binaryString, (character) => character.charCodeAt(0));
  const moduleUrl = `data:text/javascript;charset=utf-8,${encodeURIComponent(responses[0].body)}`;
  const module = await import(moduleUrl);
  if (typeof module.default !== "function" ||
    typeof module.get_img_key !== "function" ||
    typeof module.process_img_data !== "function"
  ) {
    throw new Error("Flixer runtime exports are invalid");
  }
  await module.default({ module_or_path: wasmBytes });
  await waitForFlixerRuntimeReadiness();
  const enhancementKey = await module.get_img_key();
  if (typeof enhancementKey !== "string" || enhancementKey.length !== 64) {
    throw new Error("Flixer enhancement key is invalid");
  }
  return { module, enhancementKey };
}

async function waitForFlixerRuntimeReadiness() {
  // The upstream WASM rejects get_img_key with E24 while the document is younger
  // than 100ms. Cached resources can finish inside that window in a fresh WebView.
  // Wait only for the remaining document age, and recheck after an early timer.
  if (typeof globalThis.performance?.now !== "function") return;
  while (true) {
    const remainingMilliseconds = 100 - globalThis.performance.now();
    if (!Number.isFinite(remainingMilliseconds) || remainingMilliseconds <= 0) return;
    await new Promise((resolve) => setTimeout(resolve, Math.ceil(remainingMilliseconds)));
  }
}

async function decodePayload(body, runtime) {
  const decoded = await runtime.module.process_img_data(String(body), runtime.enhancementKey);
  if (typeof decoded === "string") {
    try {
      return JSON.parse(decoded);
    } catch (_) {
      throw new Error("Flixer decoded payload is invalid JSON");
    }
  }
  if (!decoded || typeof decoded !== "object") {
    throw new Error("Flixer decoded payload is invalid");
  }
  return decoded;
}

function enabledServerIdentifiers(payload) {
  // The website treats a nonempty servers object as the authoritative catalog.
  // sources is only the fallback for older responses without that catalog.
  const declaredServers = payload.servers && typeof payload.servers === "object"
    ? Object.keys(payload.servers) : [];
  const identifiers = declaredServers.length ? declaredServers
    : Array.isArray(payload.sources) ? payload.sources.map(source => source && source.server) : [];
  return [...new Set(identifiers.map(server => String(server || "").trim().toLowerCase())
    .filter(isServerIdentifier))];
}

function normalizedRanking(requestedRanking, coldStartOrder) {
  const enabledServerSet = new Set(coldStartOrder);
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
  const ranked = [...new Set(requestedServers)]
    .filter((server) => enabledServerSet.has(server));
  coldStartOrder.forEach((server) => {
    if (!suppressedServers.has(server) && !ranked.includes(server)) ranked.push(server);
  });
  return ranked;
}

function normalizedExcludedServerNames(excludedServerNames) {
  if (!Array.isArray(excludedServerNames)) return new Set();
  return new Set(excludedServerNames
    .map((serverName) => String(serverName || "").trim().toLowerCase())
    .filter(Boolean));
}

function normalizedExcludedMediaHosts(excludedMediaHosts) {
  if (!Array.isArray(excludedMediaHosts)) return new Set();
  return new Set(excludedMediaHosts
    .map((mediaHost) => String(mediaHost || "").trim().replace(/\.+$/, "").toLowerCase())
    .filter(Boolean));
}

function orderByNatoAlphabet(servers) {
  const serverSet = new Set(servers);
  return NATO_SERVER_ORDER.filter((server) => serverSet.has(server))
    .concat(servers.filter((server) => !NATO_SERVER_ORDER.includes(server)));
}

function sourceCandidates(payload, requestedServer) {
  if (Array.isArray(payload.sources)) {
    const fallbackSources = payload.sources.filter((source) =>
      validSourceUrl(source && (source.url || source.file)) && !isPreviewSource(source)
    );
    const matchingSources = fallbackSources.filter((source) =>
      String(source.server || "").toLowerCase() === requestedServer
    );
    return (matchingSources.length ? matchingSources : fallbackSources)
      .map(normalizedSourceCandidate);
  }
  if (payload.sources && typeof payload.sources === "object") {
    const candidate = payload.sources.url || payload.sources.file;
    return validSourceUrl(candidate) && !isPreviewSource(payload.sources)
      ? [normalizedSourceCandidate(payload.sources)] : [];
  }
  return [];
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

function isPreviewSource(source) {
  if (source.isPreview === true || source.preview === true) return true;
  let sourcePath = new URL(String(source.url || source.file)).pathname;
  try {
    sourcePath = decodeURIComponent(sourcePath);
  } catch (_) {
    // Retain literal path markers if an unrelated escape sequence is malformed.
  }
  return /(?:^|[\/._-])preview(?:$|[\/._-])/i.test(sourcePath);
}

function uniqueSourceCandidates(candidates) {
  const sourceByTransportIdentity = new Map();
  candidates.forEach((candidate) => {
    const metadata = mediaMetadataFromSource(candidate);
    const transportIdentity = sourceTransportIdentity(candidate, metadata);
    if (!sourceByTransportIdentity.has(transportIdentity)) {
      sourceByTransportIdentity.set(transportIdentity, candidate);
    }
  });
  return [...sourceByTransportIdentity.values()];
}

function normalizedSourceCandidate(source) {
  const headers = source && source.headers && typeof source.headers === "object"
    ? Object.fromEntries(Object.entries(source.headers)
      .map(([name, value]) => [String(name).trim(), String(value).trim()])
      .filter(([name, value]) => name && value))
    : {};
  return {
    url: String(source.url || source.file),
    headers,
    quality: String(source.quality || source.label || ""),
    language: String(source.language || ""),
    label: String(source.label || source.name || ""),
    codecs: String(source.codecs || source.codec || ""),
    advertisedFormat: String(source.type || source.format || "").trim().toLowerCase(),
    durationSeconds: positiveNumberOrNull(source.duration_seconds || source.duration),
  };
}

function validSourceUrl(value) {
  try {
    return ["http:", "https:"].includes(new URL(String(value)).protocol);
  } catch (_) {
    return false;
  }
}

function streamFromSource(
  server,
  sourceCandidateValue,
  metadata,
  resolverElapsedMilliseconds,
  candidateIdentity,
  sourceCandidateIndex,
  cdnAssessment,
) {
  const advertisedQualityLabels = metadata.qualityHeights
    .map((height) => `${height}P`);
  return {
    id: `flixer-${server}-${stableTransportIdentifier(candidateIdentity)}-${sourceCandidateIndex}`,
    url: sourceCandidateValue.url,
    type: metadata.format,
    quality: advertisedQualityLabels.length
      ? advertisedQualityLabels.join(",")
      : metadata.qualityHeight == null
        ? "Auto"
        : `${metadata.qualityHeight}P`,
    server,
    media_host: metadata.mediaHost,
    bitrate: metadata.bitrate,
    codecs: metadata.codecs.slice(),
    resolver_elapsed_milliseconds: resolverElapsedMilliseconds,
    size_bytes: metadata.sizeBytes,
    duration_seconds: roundedPositiveIntegerOrNull(metadata.durationSeconds),
    quality_size_bytes: { ...metadata.qualitySizeBytes },
    headers: mediaRequestHeaders(sourceCandidateValue.headers),
    downloadable: true,
    cdn_quality_status: cdnAssessment.status,
    cdn_quality_score: cdnAssessment.score,
  };
}

function stableTransportIdentifier(candidateIdentity) {
  let hashValue = 2166136261;
  for (let characterIndex = 0; characterIndex < candidateIdentity.length; characterIndex += 1) {
    hashValue ^= candidateIdentity.charCodeAt(characterIndex);
    hashValue = Math.imul(hashValue, 16777619);
  }
  return (hashValue >>> 0).toString(16).padStart(8, "0");
}

function mediaMetadataFromSource(sourceCandidateValue) {
  let mediaHost = "";
  try {
    mediaHost = new URL(sourceCandidateValue.url).hostname.toLowerCase();
  } catch (_) {
    mediaHost = "";
  }
  return {
    format: sourceType(sourceCandidateValue.url, sourceCandidateValue.advertisedFormat),
    mediaHost,
    qualityHeight: null,
    qualityHeights: [],
    bitrate: null,
    codecs: [],
    sizeBytes: null,
    durationSeconds: positiveNumberOrNull(sourceCandidateValue.durationSeconds),
    qualitySizeBytes: {},
  };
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
  const format = sourceType(source.url, source.advertisedFormat);
  const inspection = format === "hls"
    ? await inspectHlsVideoOnDemandManifestDuration({
        manifestUrl: source.url,
        requestHeaders: mediaRequestHeaders(source.headers),
        purpose,
        capabilities,
        requestTimeoutMilliseconds,
      })
    : format === "dash"
      ? await inspectDashManifestDuration({
          manifestUrl: source.url,
          requestHeaders: mediaRequestHeaders(source.headers),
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
      if (!response.ok) {
        return manifestDurationInspection(
          null,
          isDefinitivelyUnavailableMediaStatus(response.status),
        );
      }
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
    if (!response.ok) {
      return manifestDurationInspection(
        null,
        isDefinitivelyUnavailableMediaStatus(response.status),
      );
    }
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
    return manifestDurationInspection(
      iso8601DurationSeconds(durationMatch && durationMatch[1]),
    );
  } catch (_) {
    return { ...manifestDurationInspection(), requestFailed: true };
  }
}

function manifestDurationInspection(
  durationSeconds = null,
  isDefinitivelyUnavailable = false,
) {
  return { durationSeconds, isDefinitivelyUnavailable };
}

function isDefinitivelyUnavailableMediaStatus(status) {
  const statusNumber = Number(status);
  return statusNumber >= 400 && statusNumber < 600;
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

function sourceType(sourceUrlValue, advertisedFormat = "") {
  const normalizedAdvertisedFormat = String(advertisedFormat).toLowerCase();
  if (normalizedAdvertisedFormat.includes("dash") || normalizedAdvertisedFormat.includes("mpd")) {
    return "dash";
  }
  if (normalizedAdvertisedFormat.includes("mp4")) return "mp4";
  if (normalizedAdvertisedFormat.includes("hls") || normalizedAdvertisedFormat.includes("m3u8")) {
    return "hls";
  }
  const normalized = sourceUrlValue.toLowerCase();
  if (normalized.includes(".mpd")) return "dash";
  if (normalized.includes(".mp4")) return "mp4";
  return "hls";
}

function mediaRequestHeaders(sourceHeaders) {
  return {
    Origin: "https://flixer.gd",
    Referer: "https://flixer.gd/",
    ...(sourceHeaders || {}),
  };
}

function sourceTransportIdentity(sourceCandidateValue, metadata) {
  const headers = mediaRequestHeaders(sourceCandidateValue.headers);
  const orderedHeaders = Object.keys(headers)
    .sort((left, right) => left.localeCompare(right))
    .map((name) => [name.toLowerCase(), headers[name]]);
  return JSON.stringify([
    sourceCandidateValue.url,
    metadata.format,
    orderedHeaders,
  ]);
}

function buildResult({
  input,
  rankedServers,
  sourceByCandidateIdentity,
  logs,
  startedAt,
  resolutionResults = [],
  eligibleOnly = false,
}) {
  return {
    provider: "flixer",
    plugin: {
      id: globalThis.resolverPlugin.id,
      version: globalThis.resolverPlugin.version,
    },
    title: "",
    mode: "flixer_tmdb",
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
    }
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
  const serverOrder = new Map(
    rankedServers.map((server, index) => [server, index]),
  );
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
  if (purpose === "download") return format === "mp4" ? 0 : 1;
  return format === "mp4" ? 1 : 0;
}

function cdnStatusPreference(status) {
  if (status === "qualified") return 0;
  if (status === "unknown") return 1;
  if (status === "degraded") return 2;
  return 3;
}

async function loadServerTimestamp(capabilities, forceRefresh = false) {
  try {
    if (forceRefresh && typeof capabilities.writePersistentValue === "function") {
      capabilities.writePersistentValue(CLOCK_OFFSET_CACHE_KEY, "");
    }
    const serialized = typeof capabilities.readPersistentValue === "function"
      ? capabilities.readPersistentValue(CLOCK_OFFSET_CACHE_KEY) : null;
    const cached = typeof serialized === "string" && serialized.length <= 512
      ? JSON.parse(serialized) : null;
    const age = Date.now() - cached?.storedAtMilliseconds;
    if (!forceRefresh && Number.isFinite(cached?.offsetMilliseconds) && Number.isFinite(cached?.storedAtMilliseconds) &&
        age >= 0 && age < CLOCK_OFFSET_CACHE_LIFETIME_MILLISECONDS) {
      const timestamp = Math.floor((Date.now() + cached.offsetMilliseconds) / 1000);
      if (Number.isSafeInteger(timestamp) && timestamp > 0) return timestamp;
    }
  } catch (_) { /* Optional cache failures must not prevent clock synchronization. */ }
  try {
    const requestedAtMilliseconds = Date.now();
    const response = await withTimeout(capabilities.request({
      method: "GET",
      url: `${FLIXER_API_BASE_URL}/api/time?t=${Date.now()}`,
      timeout_milliseconds: CLOCK_SYNC_TIMEOUT_MILLISECONDS,
      headers: { Accept: "application/json" },
    }), CLOCK_SYNC_TIMEOUT_MILLISECONDS);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const payload = JSON.parse(response.body);
    if (!Number.isSafeInteger(payload.timestamp) || payload.timestamp <= 0 ||
        !Number.isSafeInteger(payload.timestamp * 1000)) throw new Error("Invalid server timestamp");
    const receivedAtMilliseconds = Date.now();
    const serverMilliseconds = Number.isSafeInteger(payload.time) &&
        Math.floor(payload.time / 1000) === payload.timestamp ? payload.time : payload.timestamp * 1000;
    const synchronizedMilliseconds = serverMilliseconds +
      Math.max(0, receivedAtMilliseconds - requestedAtMilliseconds) / 2;
    try {
      if (typeof capabilities.writePersistentValue === "function") {
        const storedAtMilliseconds = receivedAtMilliseconds;
        capabilities.writePersistentValue(CLOCK_OFFSET_CACHE_KEY, JSON.stringify({
          storedAtMilliseconds,
          offsetMilliseconds: synchronizedMilliseconds - storedAtMilliseconds,
        }));
      }
    } catch (_) { /* A valid fresh timestamp does not depend on persistent storage. */ }
    return Math.floor(synchronizedMilliseconds / 1000);
  } catch (error) {
    const reason = error && error.message ? String(error.message) : String(error);
    throw new Error(`Flixer clock synchronization failed: ${reason}`);
  }
}

// Share a fresh clock across catalog and source requests in this execution.
function createFlixerSecureHeaders(capabilities, enhancementKey, endpoint, serverClock) {
  let clockRefresh = null;
  return async function(forceRefresh = false) {
    if (forceRefresh && !clockRefresh) {
      clockRefresh = loadServerTimestamp(capabilities, true).then(timestamp => {
        serverClock.timestamp = timestamp;
        serverClock.readAtMilliseconds = Date.now();
      }).finally(() => { clockRefresh = null; });
    }
    if (clockRefresh) await clockRefresh;
    return buildSecureHeaders(enhancementKey, endpoint,
      serverClock.timestamp + Math.floor((Date.now() - serverClock.readAtMilliseconds) / 1000));
  };
}

async function requestFlixerWithClockRetry(capabilities, request, secureHeaders) {
  const send = async forceRefresh => capabilities.request({
    ...request,
    headers: { ...request.headers, ...(await secureHeaders(forceRefresh)) },
  });
  const response = await send(false);
  if (response.status !== 400) return response;
  let failure;
  try { failure = JSON.parse(response.body); } catch (_) { return response; }
  // A fresh timestamp needs a new nonce and signature. Retry this rejection only once.
  return failure?.code === "INVALID_TIMESTAMP" ? send(true) : response;
}

async function buildSecureHeaders(enhancementKey, endpoint, timestamp) {
  const nonce = randomNonce();
  const pathname = new URL(endpoint).pathname;
  const signaturePayload = `${enhancementKey}:${timestamp}:${nonce}:${pathname}`;
  const encoder = new TextEncoder();
  const signingKey = await crypto.subtle.importKey(
    "raw",
    encoder.encode(enhancementKey),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign(
    "HMAC",
    signingKey,
    encoder.encode(signaturePayload),
  );
  return {
    "X-Api-Key": enhancementKey,
    "X-Request-Timestamp": String(timestamp),
    "X-Request-Nonce": nonce,
    "X-Request-Signature": bytesToBase64(new Uint8Array(signature)),
    "X-Client-Fingerprint": clientFingerprint(),
  };
}

function randomNonce() {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return bytesToBase64(bytes).replace(/[/+=]/g, "").substring(0, 22);
}

function clientFingerprint() {
  const screenValue = typeof screen === "undefined"
    ? "0x0:0"
    : `${screen.width}x${screen.height}:${screen.colorDepth}`;
  const navigatorValue = typeof navigator === "undefined"
    ? "resolver:resolver:en"
    : `${String(navigator.userAgent).substring(0, 50)}:${navigator.platform}:${navigator.language}`;
  const timezoneOffset = new Date().getTimezoneOffset();
  let canvasValue = "";
  if (typeof document !== "undefined") {
    const canvas = document.createElement("canvas");
    const context = canvas.getContext("2d");
    if (context) context.fillText("FP", 2, 2);
    canvasValue = canvas.toDataURL().substring(22, 50);
  }
  const input = `${screenValue}:${navigatorValue}:${timezoneOffset}:${canvasValue}`;
  let hash = 0;
  for (let index = 0; index < input.length; index += 1) {
    hash = ((hash << 5) - hash + input.charCodeAt(index)) | 0;
  }
  return Math.abs(hash).toString(36);
}

function flixerBrowserHeaders() {
  return {
    "x-fingerprint-lite": FLIXER_FINGERPRINT_LITE,
    Origin: FLIXER_SITE_ORIGIN,
    Referer: `${FLIXER_SITE_ORIGIN}/`,
    "User-Agent": typeof navigator === "undefined"
      ? "Mozilla/5.0"
      : String(navigator.userAgent),
  };
}

function bytesToBase64(bytes) {
  let binary = "";
  bytes.forEach((byte) => {
    binary += String.fromCharCode(byte);
  });
  return btoa(binary);
}

function withTimeout(promise, milliseconds) {
  let timeoutIdentifier;
  const timeout = new Promise((_, reject) => {
    timeoutIdentifier = setTimeout(
      () => reject(new Error("server_timeout")),
      milliseconds,
    );
  });
  return Promise.race([promise, timeout]).finally(() => {
    clearTimeout(timeoutIdentifier);
  });
}

function isServerIdentifier(value) {
  return /^[a-z0-9][a-z0-9_-]{0,63}$/.test(value);
}

const FLIXER_API_BASE_URL = "https://plsdontscrapemelove.flixer.gd";
const FLIXER_SITE_ORIGIN = "https://flixer.gd";
const FLIXER_FINGERPRINT_LITE = "b4f8a1fc72e905d63e";
const CONCURRENT_SERVER_REQUEST_COUNT = 3;
const RESOLVER_EXECUTION_TIMEOUT_MILLISECONDS = 90_000;
const SERVER_REQUEST_TIMEOUT_MILLISECONDS = 15_000;
const TARGET_ELIGIBLE_CDN_COUNT = 2;
const MEDIA_MANIFEST_PLAYBACK_PROBE_TIMEOUT_MILLISECONDS = 15_000;
const MEDIA_MANIFEST_DOWNLOAD_PROBE_TIMEOUT_MILLISECONDS = 15_000;
const MAXIMUM_MEDIA_REDIRECT_COUNT = 5;
const MEDIA_REDIRECT_STATUS_CODES = new Set([301, 302, 303, 307, 308]);
const MAXIMUM_HLS_MANIFEST_DEPTH = 2;
const MAXIMUM_MEDIA_MANIFEST_CHARACTER_COUNT = 2_000_000;
const MAXIMUM_CONCURRENT_SOURCE_PROBE_COUNT = 3;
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
const NATO_SERVER_ORDER = [
  "alpha", "bravo", "charlie", "delta", "echo", "foxtrot", "golf", "hotel",
  "india", "juliet", "kilo", "lima", "mike", "november", "oscar", "papa",
  "quebec", "romeo", "sierra", "tango", "uniform", "victor", "whiskey",
  "xray", "yankee", "zulu"
];

const CLOCK_OFFSET_CACHE_KEY = "flixer.clock_offset.v1";
const CLOCK_OFFSET_CACHE_LIFETIME_MILLISECONDS = 300_000;
// Share the existing browser request ceiling instead of imposing a shorter
// clock-only cutoff. Never sign with unsynchronized device time on failure.
const CLOCK_SYNC_TIMEOUT_MILLISECONDS = 15_000;
