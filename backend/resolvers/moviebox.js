/* MovieBox original resolver. Raw network transport is provided by Android bridges. */
(function installMovieBoxResolver() {
  "use strict";

  const PLUGIN_IDENTIFIER = "moviebox";
  const PLUGIN_VERSION = "2.5.34";
  const PLAY_INFO_VERSION_ONE_VERSION_FOUR_ENABLED = false;
  const PLAY_INFO_VERSION_ONE_ENABLED = true;
  const RESOURCE_VERSION_ONE_VERSION_FOUR_ENABLED = false;
  const RESOURCE_VERSION_ONE_ENABLED = true;
  const PLAY_INFO_VERSION_TWO_ENABLED = true;
  const H5_FALLBACK_ENABLED = false;
  const SESSION_BOOTSTRAP_PATH = "/wefeed-mobile-bff/tab-operating";
  const VERSION_ONE_SESSION_BOOTSTRAP_PATH = "/wefeed-mobile-bff/subject-api/bottom-tab";
  const PLAY_INFO_VERSION_ONE_PATH = "/wefeed-mobile-bff/subject-api/play-info";
  const RESOURCE_VERSION_ONE_PATH =
    "/wefeed-mobile-bff/subject-api/resource";
  const PLAY_INFO_VERSION_TWO_PATH = "/wefeed-mobile-bff/subject-api/play-info/v2";
  const RESOURCE_POSITION_VERSION_TWO_PATH =
    "/wefeed-mobile-bff/subject-api/resource-position/v2";
  const RESOURCE_CONFIGURATION_PATH = "/wefeed-mobile-bff/sniff/config";
  const MAXIMUM_CONCURRENT_RESOURCE_CONFIGURATION_REQUESTS = 3;
  const APPLICATION_JSON = "application/json";
  const AUTHORIZED_MEDIA_HOST = "sacdn.hakunaymatata.com";
  const PLACEHOLDER_MEDIA_HOST = "macdn.aoneroom.com";
  const DASH_MANIFEST_FILE_NAME = "index_web.mpd";
  const MAXIMUM_STREAM_COUNT = 8;
  const MAXIMUM_RESOURCE_PAGE_COUNT = 10;
  const MAXIMUM_DOWNLOAD_RESOLUTION_COUNT = 8;
  const MAXIMUM_CONCURRENT_DOWNLOAD_RESOLUTION_REQUESTS = 3;
  const MAXIMUM_DOWNLOAD_RESOURCE_COUNT = 800;
  const MAXIMUM_HEADER_VALUE_LENGTH = 8192;
  const MAXIMUM_TITLE_LENGTH = 256;
  const MAXIMUM_IDENTIFIER_LENGTH = 256;
  const MAXIMUM_ADVERTISEMENT_PLACEHOLDER_DURATION_SECONDS = 30;
  const REQUEST_TIMEOUT_MILLISECONDS = 20_000;
  const PLAYBACK_HOST_LOOKUP_TIMEOUT_MILLISECONDS = 5_000;
  const VERSION_ONE_PACKAGE_NAME = "com.community.oneroom";
  const VERSION_ONE_VERSION_NAME = "4.0.03.0930.03";
  const VERSION_ONE_VERSION_CODE = 50_020_132;
  const VERSION_ONE_INSTALL_CHANNEL = "ps";
  const VERSION_ONE_INSTALL_STORE = "ps";
  const VERSION_ONE_USER_AGENT = "okhttp/4.12.0";
  const VERSION_ONE_BASE_URL = "https://api6.aoneroom.com";
  // Local reuse limit, not a claim about the server's token expiration.
  const VERSION_ONE_SESSION_MAXIMUM_AGE_MILLISECONDS = 60 * 60 * 1_000;
  const VERSION_ONE_SESSION_CACHE_KEY = [
    "moviebox", "playback-session-v1", VERSION_ONE_BASE_URL,
    VERSION_ONE_PACKAGE_NAME, VERSION_ONE_VERSION_NAME, VERSION_ONE_VERSION_CODE,
  ].join(":");
  const VERSION_ONE_GATEWAY_SECRET = "76iRl07s0xSN9jqmEWAt79EBJZulIQIsV64FZr2O";
  const VERSION_ONE_VERSION_FOUR_PACKAGE_NAME = "com.community.oneroom";
  const VERSION_ONE_VERSION_FOUR_VERSION_NAME = "4.0.02.0831.02";
  const VERSION_ONE_VERSION_FOUR_VERSION_CODE = 90_020_126;
  const VERSION_ONE_VERSION_FOUR_INSTALL_CHANNEL = "ps";
  const VERSION_ONE_VERSION_FOUR_INSTALL_STORE = "ps";
  const VERSION_ONE_VERSION_FOUR_USER_AGENT = "okhttp/4.12.0";
  const VERSION_ONE_VERSION_FOUR_BASE_URL = "https://api6.aoneroom.com";
  const VERSION_ONE_VERSION_FOUR_GATEWAY_SECRET =
    "76iRl07s0xSN9jqmEWAt79EBJZulIQIsV64FZr2O";
  const VERSION_ONE_VERSION_FOUR_CLIENT_BUILD_CERTIFICATE_SHA256 =
    "03d4b741632d136bc23e2de4c6adcdb7712f1980b619c183221801730bbd0410";
  const VERSION_ONE_VERSION_FOUR_CLIENT_BUILD_SALT = "oneroom";
  const RESOURCE_VERSION_ONE_PACKAGE_NAME = "com.community.oneroom";
  const RESOURCE_VERSION_ONE_VERSION_NAME = "4.0.03.0930.03";
  const RESOURCE_VERSION_ONE_VERSION_CODE = 50_020_132;
  const RESOURCE_VERSION_ONE_INSTALL_CHANNEL = "ps";
  const RESOURCE_VERSION_ONE_INSTALL_STORE = "ps";
  const RESOURCE_VERSION_ONE_USER_AGENT = "okhttp/4.12.0";
  const RESOURCE_VERSION_ONE_BASE_URL = "https://api6.aoneroom.com";
  const RESOURCE_VERSION_ONE_GATEWAY_SECRET =
    "76iRl07s0xSN9jqmEWAt79EBJZulIQIsV64FZr2O";
  const BASE64_ALPHABET =
    "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  const MD5_SHIFT_AMOUNTS = [
    7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22,
    5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20,
    4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23,
    6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21,
  ];
  const MD5_ROUND_CONSTANTS = Array.from(
    { length: 64 },
    (unusedValue, index) =>
      Math.floor(Math.abs(Math.sin(index + 1)) * 4_294_967_296) >>> 0,
  );

  let authorizationToken = "";
  let versionOneVersionFourAuthorizationToken = "";
  let versionOneVersionFourDeviceIdentifier = "";
  let versionOneVersionFourAdvertisingIdentifier = "";
  let versionOneVersionFourClientBuild = "";
  let versionOnePlaybackSession = null;
  let resourceVersionOneAuthorizationToken = "";
  let scriptResourceVersionOneAdvertisingIdentifier = "";

  globalThis.resolverPlugin = {
    id: PLUGIN_IDENTIFIER,
    version: PLUGIN_VERSION,

    async resolve(input, capabilities) {
      const log = safeLogger(capabilities);
      const resolverPurpose = validatedResolverPurpose(input);
      let resolverError = new Error(
        `MovieBox has no enabled ${resolverPurpose} resolver`,
      );

      if (resolverPurpose === "download") {
        if (RESOURCE_VERSION_ONE_VERSION_FOUR_ENABLED) {
          try {
            return await resolveWithResourceVersionOneVersionFour(
              input,
              capabilities,
              log,
            );
          } catch (error) {
            resolverError = error;
            log(
              `resource_v1_v4:failed ${error && error.message ? error.message : String(error)}`,
            );
          }
        }
        if (RESOURCE_VERSION_ONE_ENABLED) {
          try {
            return await resolveWithResourceVersionOne(input, capabilities, log);
          } catch (error) {
            resolverError = error;
            log(
              `resource_v1:failed ${error && error.message ? error.message : String(error)}`,
            );
          }
        }
        throw resolverError;
      }

      if (
        resolverPurpose === "playback" &&
        PLAY_INFO_VERSION_ONE_VERSION_FOUR_ENABLED
      ) {
        try {
          return await resolveWithPlayInfoVersionOneVersionFour(
            input,
            capabilities,
            log,
          );
        } catch (error) {
          resolverError = error;
          log(
            `play_info_v1_v4:failed ${error && error.message ? error.message : String(error)}`,
          );
        }
      }

      if (resolverPurpose === "playback" && PLAY_INFO_VERSION_TWO_ENABLED) {
        try {
          return await resolveWithPlayInfoVersionTwo(input, capabilities, log);
        } catch (error) {
          resolverError = error;
          log(
            `play_info_v2:failed ${error && error.message ? error.message : String(error)}`,
          );
        }
      }

      if (resolverPurpose === "playback" && PLAY_INFO_VERSION_ONE_ENABLED) {
        try {
          return await resolveWithPlayInfoVersionOne(input, capabilities, log);
        } catch (error) {
          resolverError = error;
          log(
            `play_info_v1:failed ${error && error.message ? error.message : String(error)}`,
          );
        }
      }

      if (resolverPurpose === "playback" && H5_FALLBACK_ENABLED) {
        return resolveWithWebFallback(input, capabilities, log);
      }
      throw resolverError;
    },
  };

  async function resolveWithResourceVersionOneVersionFour(
    input,
    capabilities,
    log,
  ) {
    const runtimeConfiguration = versionOneVersionFourRuntimeConfiguration();
    if (!versionOneVersionFourAuthorizationToken) {
      versionOneVersionFourAuthorizationToken =
        await bootstrapVersionOneVersionFourSession(
          runtimeConfiguration,
          capabilities,
          log,
        );
    }
    return resolveWithResource(input, capabilities, log, {
      logPrefix: "resource_v1_v4",
      responseLabel: "MovieBox resource v1 4.0",
      mode: "moviebox_resource_v1_v4",
      runtimeConfiguration,
      requestResource: requestResourceVersionOneVersionFour,
      signedGet: versionOneVersionFourSignedGet,
      authorizationToken: () => versionOneVersionFourAuthorizationToken,
      refreshAuthorizationToken: null,
    });
  }

  async function resolveWithResourceVersionOne(input, capabilities, log) {
    const runtimeConfiguration = resourceVersionOneRuntimeConfiguration();
    if (!resourceVersionOneAuthorizationToken) {
      resourceVersionOneAuthorizationToken = externalAuthorizationToken(capabilities);
    }
    if (!resourceVersionOneAuthorizationToken) {
      resourceVersionOneAuthorizationToken = await bootstrapResourceVersionOneSession(
        runtimeConfiguration,
        capabilities,
        log,
      );
    }
    return resolveWithResource(input, capabilities, log, {
      logPrefix: "resource_v1",
      responseLabel: "MovieBox resource v1",
      mode: "moviebox_resource_v1",
      runtimeConfiguration,
      requestResource: requestResourceVersionOne,
      signedGet: resourceVersionOneSignedGet,
      resourcePositionPath: RESOURCE_POSITION_VERSION_TWO_PATH,
      authorizationToken: () => resourceVersionOneAuthorizationToken,
      refreshAuthorizationToken: async () => {
        resourceVersionOneAuthorizationToken = await bootstrapResourceVersionOneSession(
          runtimeConfiguration,
          capabilities,
          log,
        );
        return resourceVersionOneAuthorizationToken;
      },
    });
  }

  async function resolveWithResource(
    input,
    capabilities,
    log,
    resourceConfiguration,
  ) {
    const subjectIdentifier = validatedSubjectIdentifier(input);
    const requestedSeason = validatedCoordinate(input && input.season, "season");
    const requestedEpisode = validatedCoordinate(input && input.episode, "episode");
    const resourceSeason = Math.max(1, requestedSeason);
    const resourceEpisode = Math.max(1, requestedEpisode);
    const resolution = preferredDownloadResolution(input && input.preferred_height);
    const requestedLastEpisode = input && input.last_episode;
    const lastEpisode = requestedLastEpisode == null ? null : Number(requestedLastEpisode);
    if (lastEpisode !== null && (!Number.isInteger(lastEpisode) ||
        lastEpisode < resourceEpisode || lastEpisode - resourceEpisode >= 10)) {
      throw new Error("MovieBox download episode range is invalid");
    }
    const runtimeConfiguration = resourceConfiguration.runtimeConfiguration;
    log(
      `${resourceConfiguration.logPrefix}:start subject=${subjectIdentifier} resolution=${resolution}`,
    );

    let resourceData = null;
    const downloadableResourceEntries = [];
    const advertisedResolutions = [];
    const advertisedResolutionSet = new Set();
    const requestedResolutionSet = new Set();
    const resolvedResolutionSet = new Set();
    let authorizationRefreshPromise = null;

    async function refreshAuthorizationToken() {
      if (authorizationRefreshPromise === null) {
        authorizationRefreshPromise = resourceConfiguration.refreshAuthorizationToken();
      }
      const activeRefreshPromise = authorizationRefreshPromise;
      try {
        return await activeRefreshPromise;
      } finally {
        if (authorizationRefreshPromise === activeRefreshPromise) {
          authorizationRefreshPromise = null;
        }
      }
    }

    async function loadResourcePages(requestedResolution, requiredFirstPage) {
      requestedResolutionSet.add(requestedResolution);
      const resolutionResourceEntries = [];
      let pageNumber = 1;
      let activeResolution = requestedResolution;
      while (pageNumber <= MAXIMUM_RESOURCE_PAGE_COUNT) {
        try {
          let resourceResponse = await resourceConfiguration.requestResource(
            runtimeConfiguration,
            capabilities,
            subjectIdentifier,
            resourceSeason,
            resourceEpisode,
            activeResolution,
            pageNumber,
            resourceConfiguration.authorizationToken(),
            lastEpisode,
          );
          if (
            Number(resourceResponse && resourceResponse.status) === 401 &&
            typeof resourceConfiguration.refreshAuthorizationToken === "function"
          ) {
            resourceVersionOneAuthorizationToken = "";
            log(`${resourceConfiguration.logPrefix}:unauthorized retrying`);
            const refreshedAuthorizationToken = await refreshAuthorizationToken();
            resourceResponse = await resourceConfiguration.requestResource(
              runtimeConfiguration,
              capabilities,
              subjectIdentifier,
              resourceSeason,
              resourceEpisode,
              activeResolution,
              pageNumber,
              refreshedAuthorizationToken,
              lastEpisode,
            );
            if (Number(resourceResponse && resourceResponse.status) === 401) {
              resourceVersionOneAuthorizationToken = "";
            }
          }

          const resourcePayload = successfulJsonResponse(
            resourceResponse,
            resourceConfiguration.responseLabel,
          );
          if (!resourcePayload.data || typeof resourcePayload.data !== "object") {
            throw new Error(
              `${resourceConfiguration.responseLabel} response is missing resource data`,
            );
          }
          const currentResourceData = resourcePayload.data;
          if (!Array.isArray(currentResourceData.list)) {
            throw new Error(
              `${resourceConfiguration.responseLabel} response is missing the resource list`,
            );
          }
          if (resourceData === null) resourceData = currentResourceData;
          const responseResolution = positiveInteger(currentResourceData.resolution) ||
            positiveInteger(activeResolution);
          if (responseResolution !== null) {
            resolvedResolutionSet.add(responseResolution);
          }
          if (Array.isArray(currentResourceData.collectionResolutions)) {
            for (const collectionResolution of currentResourceData.collectionResolutions) {
              const advertisedResolution = positiveInteger(
                collectionResolution && collectionResolution.resolution,
              );
              if (advertisedResolution !== null &&
                  !advertisedResolutionSet.has(advertisedResolution)) {
                advertisedResolutionSet.add(advertisedResolution);
                advertisedResolutions.push(advertisedResolution);
              }
            }
          }
          for (const resource of currentResourceData.list) {
            resolutionResourceEntries.push({
              resource,
              responseResolution,
            });
          }
          const hasMorePages = currentResourceData.pager &&
            currentResourceData.pager.hasMore === true;
          log(
            `${resourceConfiguration.logPrefix}:page resolution=${responseResolution || activeResolution} page=${pageNumber} list=${currentResourceData.list.length} accumulated=${resolutionResourceEntries.length} has_more=${hasMorePages}`,
          );
          if (lastEpisode !== null || !hasMorePages) break;
          if (responseResolution !== null) activeResolution = responseResolution;
          pageNumber += 1;
        } catch (error) {
          if (requiredFirstPage && pageNumber === 1) throw error;
          log(
            `${resourceConfiguration.logPrefix}:partial resolution=${activeResolution} page=${pageNumber} retained=${resolutionResourceEntries.length} reason=${error && error.message ? error.message : String(error)}`,
          );
          break;
        }
      }
      return resolutionResourceEntries;
    }

    downloadableResourceEntries.push(
      ...await loadResourcePages(resolution, true),
    );
    if (lastEpisode === null && resolution === 0) {
      const remainingResolutionCapacity = Math.max(
        0,
        MAXIMUM_DOWNLOAD_RESOLUTION_COUNT - requestedResolutionSet.size,
      );
      const additionalResolutions = advertisedResolutions
        .filter((advertisedResolution) =>
          !requestedResolutionSet.has(advertisedResolution) &&
          !resolvedResolutionSet.has(advertisedResolution)
        )
        .slice(0, remainingResolutionCapacity);
      const additionalResourceEntryGroups = await mapWithLimitedConcurrency(
        additionalResolutions,
        MAXIMUM_CONCURRENT_DOWNLOAD_RESOLUTION_REQUESTS,
        (advertisedResolution) =>
          loadResourcePages(advertisedResolution, false),
      );
      for (const additionalResourceEntries of additionalResourceEntryGroups) {
        downloadableResourceEntries.push(...additionalResourceEntries);
      }
    }

    let resourceConfigurationFailureCount = 0;
    const resolvedResourceEntries = await mapWithLimitedConcurrency(
      downloadableResourceEntries.slice(0, MAXIMUM_DOWNLOAD_RESOURCE_COUNT),
      MAXIMUM_CONCURRENT_RESOURCE_CONFIGURATION_REQUESTS,
      async (entry) => {
        const resource = entry.resource;
        if (!resource || !isKnownPlaceholderUrl(resource.resourceLink)) return entry;
        try {
          const resolvedResource = await resolveResourceConfiguration(
            resource, subjectIdentifier, capabilities, resourceConfiguration,
          );
          return { ...entry, resource: resolvedResource };
        } catch (error) {
          resourceConfigurationFailureCount += 1;
          log(`${resourceConfiguration.logPrefix}:configuration_failed resource=${boundedText(resource.resourceId, MAXIMUM_IDENTIFIER_LENGTH)} reason=${error && error.message ? error.message : String(error)}`);
          return { ...entry, resource: null };
        }
      },
    );
    let filteredPlaceholderCount = 0;
    const streams = resolvedResourceEntries
      .map((downloadableResourceEntry, index) => {
        const resource = downloadableResourceEntry.resource;
        if (isAdvertisementPlaceholderResource(resource, input)) {
          filteredPlaceholderCount += 1;
          return null;
        }
        return normalizedDownloadResourceStream(
          resource,
          { resolution: downloadableResourceEntry.responseResolution },
          subjectIdentifier,
          resourceSeason,
          resourceEpisode,
          index,
        );
      })
      .filter((stream) => stream !== null && (lastEpisode === null ||
        (stream.season === resourceSeason && stream.episode >= resourceEpisode &&
          stream.episode <= lastEpisode)))
      .slice(0, MAXIMUM_DOWNLOAD_RESOURCE_COUNT);
    if (filteredPlaceholderCount > 0) {
      log(
        `${resourceConfiguration.logPrefix}:placeholder_filtered count=${filteredPlaceholderCount}`,
      );
    }
    if (streams.length === 0 &&
        (lastEpisode === null || resourceConfigurationFailureCount > 0)) {
      throw new Error(
        `${resourceConfiguration.responseLabel} response does not contain a downloadable resource`,
      );
    }
    log(`${resourceConfiguration.logPrefix}:done streams=${streams.length}`);

    return {
      provider: PLUGIN_IDENTIFIER,
      plugin: { id: PLUGIN_IDENTIFIER, version: PLUGIN_VERSION },
      title: boundedText(resourceData && resourceData.subjectTitle, MAXIMUM_TITLE_LENGTH),
      mode: resourceConfiguration.mode,
      ...(lastEpisode === null ? {} : { download_page: {
        last_episode: lastEpisode,
        resolution: positiveInteger(resourceData && resourceData.resolution) || resolution,
        available_resolutions: advertisedResolutions,
      } }),
      streams,
    };
  }

  async function resolveWithPlayInfoVersionOne(input, capabilities, log) {
    return resolveWithPlayInfo(
      input,
      capabilities,
      log,
      requestPlayInfoVersionOne,
      {
        logPrefix: "v1",
        mode: "moviebox_v1",
        requestProfile: {
          clientStatus: "0",
          includeContentHeaders: false,
          useVersionOneRequestIdentity: true,
        },
      },
    );
  }

  async function resolveWithPlayInfoVersionOneVersionFour(
    input,
    capabilities,
    log,
  ) {
    return resolveWithPlayInfo(
      input,
      capabilities,
      log,
      requestPlayInfoVersionOneVersionFour,
      {
        logPrefix: "v1_v4",
        mode: "moviebox_v1_v4",
        bootstrapRequest: bootstrapVersionOneVersionFourSession,
        runtimeConfigurationFactory: versionOneVersionFourRuntimeConfiguration,
        requestProfile: {
          clientStatus: "0",
          useVersionOneVersionFourRequestIdentity: true,
        },
      },
    );
  }

  async function resolveWithPlayInfoVersionTwo(input, capabilities, log) {
    return resolveWithPlayInfo(
      input,
      capabilities,
      log,
      requestPlayInfoVersionTwo,
      {
        logPrefix: "v2",
        mode: "moviebox_v2",
        requestProfile: {
          clientStatus: "0",
          includeContentHeaders: false,
          useVersionOneRequestIdentity: true,
        },
      },
    );
  }

  async function resolveWithPlayInfo(
    input,
    capabilities,
    log,
    playbackRequest,
    playbackConfiguration,
  ) {
    const subjectIdentifier = validatedSubjectIdentifier(input);
    const season = validatedCoordinate(input && input.season, "season");
    const episode = validatedCoordinate(input && input.episode, "episode");
    const runtimeConfiguration = playbackConfiguration.runtimeConfigurationFactory
      ? playbackConfiguration.runtimeConfigurationFactory()
      : validatedRuntimeConfiguration(
        capabilities,
        playbackConfiguration.requestProfile,
      );
    const usesVersionOneRequestIdentity = playbackConfiguration.requestProfile &&
      playbackConfiguration.requestProfile.useVersionOneRequestIdentity === true;
    const usesVersionOneVersionFourRequestIdentity =
      playbackConfiguration.requestProfile &&
      playbackConfiguration.requestProfile.useVersionOneVersionFourRequestIdentity === true;
    const sessionBootstrapRequest = playbackConfiguration.bootstrapRequest ||
      bootstrapSession;
    log(
      `${playbackConfiguration.logPrefix}:start subject=${subjectIdentifier} subject_type=${Number(input.subject_type)}`,
    );
    if (usesVersionOneRequestIdentity) {
      prepareVersionOnePlaybackSession(capabilities, log);
    }

    let playbackAuthorizationToken = usesVersionOneVersionFourRequestIdentity
      ? versionOneVersionFourAuthorizationToken
      : usesVersionOneRequestIdentity
        ? versionOnePlaybackSession.authorizationToken
        : authorizationToken;
    if (!playbackAuthorizationToken) {
      playbackAuthorizationToken = usesVersionOneRequestIdentity
        ? externalAuthorizationToken(capabilities)
        : runtimeConfiguration.authorizationToken;
    }
    if (!playbackAuthorizationToken) {
      playbackAuthorizationToken = await sessionBootstrapRequest(
        runtimeConfiguration,
        capabilities,
        log,
        playbackConfiguration.requestProfile,
      );
    }
    if (usesVersionOneVersionFourRequestIdentity) {
      versionOneVersionFourAuthorizationToken = playbackAuthorizationToken;
    } else if (usesVersionOneRequestIdentity) {
      rememberVersionOnePlaybackToken(playbackAuthorizationToken, capabilities, log);
    } else {
      authorizationToken = playbackAuthorizationToken;
    }

    let playbackResponse = await playbackRequest(
      runtimeConfiguration,
      capabilities,
      subjectIdentifier,
      season,
      episode,
      playbackAuthorizationToken,
      playbackConfiguration.requestProfile,
    );
    if (Number(playbackResponse && playbackResponse.status) === 401) {
      if (usesVersionOneVersionFourRequestIdentity) {
        versionOneVersionFourAuthorizationToken = "";
      } else if (usesVersionOneRequestIdentity) {
        clearVersionOnePlaybackSession(capabilities, log);
      } else {
        authorizationToken = "";
      }
      log(`${playbackConfiguration.logPrefix}:unauthorized retrying`);
      playbackAuthorizationToken = await sessionBootstrapRequest(
        runtimeConfiguration,
        capabilities,
        log,
        playbackConfiguration.requestProfile,
      );
      if (usesVersionOneVersionFourRequestIdentity) {
        versionOneVersionFourAuthorizationToken = playbackAuthorizationToken;
      } else if (usesVersionOneRequestIdentity) {
        rememberVersionOnePlaybackToken(playbackAuthorizationToken, capabilities, log);
      } else {
        authorizationToken = playbackAuthorizationToken;
      }
      playbackResponse = await playbackRequest(
        runtimeConfiguration,
        capabilities,
        subjectIdentifier,
        season,
        episode,
        playbackAuthorizationToken,
        playbackConfiguration.requestProfile,
      );
      if (usesVersionOneRequestIdentity && Number(playbackResponse && playbackResponse.status) === 401) {
        clearVersionOnePlaybackSession(capabilities, log);
      }
    }

    const playbackPayload = successfulJsonResponse(playbackResponse, "MovieBox play");
    if (!playbackPayload.data || typeof playbackPayload.data !== "object") {
      throw new Error("MovieBox play response is missing playback data");
    }
    const playbackData = playbackPayload.data;
    if (!Array.isArray(playbackData.streams)) {
      throw new Error("MovieBox play response is missing playback streams");
    }
    const streams = playbackData.streams
      .map((stream, index) => normalizedPlaybackStream(
        stream,
        subjectIdentifier,
        season,
        episode,
        index,
      ))
      .filter((stream) => stream !== null)
      .slice(0, MAXIMUM_STREAM_COUNT);
    if (streams.length === 0) {
      throw new Error(
        "MovieBox play response does not contain a playable stream",
      );
    }
    log(`${playbackConfiguration.logPrefix}:done streams=${streams.length}`);

    return {
      provider: PLUGIN_IDENTIFIER,
      plugin: { id: PLUGIN_IDENTIFIER, version: PLUGIN_VERSION },
      title: boundedText(playbackData.title, MAXIMUM_TITLE_LENGTH),
      mode: playbackConfiguration.mode,
      streams,
    };
  }

  async function resolveWithWebFallback(input, capabilities, log) {
    const startedAt = Date.now();
    const subjectIdentifier = String(input && (input.ref || input.resource_subject_id) || "").trim();
    if (!/^\d+$/.test(subjectIdentifier)) {
      throw new Error("MovieBox input must be a subject identifier");
    }
    let detailPath = String(input && input.detailPath || "").trim();
    if (detailPath && !/^[A-Za-z0-9-]+$/.test(detailPath)) {
      throw new Error("MovieBox detail path is invalid");
    }
    const parsedJson = (response, label) => {
      if (!response || response.ok !== true) {
        throw new Error(`${label} request failed: HTTP ${Number(response && response.status) || 0}`);
      }
      try {
        return JSON.parse(String(response.body || ""));
      } catch (ignoredError) {
        throw new Error(`${label} returned invalid JSON`);
      }
    };
    const clientInformation = JSON.stringify({ timezone: input.timezone || "UTC" });
    const requestedSeason = Number.isInteger(input.season) ? input.season : null;
    const requestedEpisode = Number.isInteger(input.episode) ? input.episode : null;
    let season = requestedSeason === null ? 0 : requestedSeason;
    let episode = requestedEpisode === null ? 0 : requestedEpisode;

    log(detailPath ? "h5:detail:start detail_path" : "h5:detail:start subject_id");
    const detailQuery = detailPath
      ? `detailPath=${encodeURIComponent(detailPath)}`
      : `subjectId=${encodeURIComponent(subjectIdentifier)}`;
    const detailResponse = await capabilities.request({
      method: "GET",
      url: `https://h5-api.aoneroom.com/wefeed-h5api-bff/detail?${detailQuery}`,
      headers: {
        Accept: APPLICATION_JSON,
        Referer: "https://movie-box.co/",
        "x-client-info": clientInformation,
      },
    });
    const detailPayload = parsedJson(detailResponse, "MovieBox detail");
    if (
      Number(detailPayload.code) !== 0 ||
      !detailPayload.data ||
      !detailPayload.data.subject
    ) {
      throw new Error(
        detailPayload.message || "MovieBox detail response is missing subject data",
      );
    }
    const detail = detailPayload.data;
    const subject = detail.subject;
    if (!/^\d+$/.test(String(subject.subjectId || ""))) {
      throw new Error("MovieBox detail response is missing the subject identifier");
    }
    detailPath = String(subject.detailPath || detailPath || "");
    if (!detailPath) {
      throw new Error("MovieBox detail response is missing the detail path");
    }
    const seasons = Array.isArray(detail.resource && detail.resource.seasons)
      ? detail.resource.seasons
      : [];
    const seasonInformation = seasons.find(
      (item) => String(item.se) === String(requestedSeason),
    ) || seasons[seasons.length - 1] || { se: 0, maxEp: 0, allEp: "" };
    season = requestedSeason === null ? Number(seasonInformation.se || 0) : requestedSeason;
    const episodes = String(seasonInformation.allEp || "").split(",").filter(Boolean);
    episode = requestedEpisode === null
      ? Number(episodes[0] || (seasonInformation.maxEp ? 1 : 0))
      : requestedEpisode;
    log(`h5:detail:done subject=${subject.subjectId} season=${season} episode=${episode}`);

    const playQuery = new URLSearchParams({
      subjectId: String(subject.subjectId),
      se: String(season),
      ep: String(episode),
      detailPath,
      streamSignType: "0",
    });
    log("h5:play:start");
    const playResponse = await capabilities.request({
      method: "GET",
      url: `https://movie-box.co/wefeed-h5api-bff/subject/play?${playQuery.toString()}`,
      headers: {
        Accept: APPLICATION_JSON,
        Referer: `https://movie-box.co/movies/${encodeURIComponent(detailPath)}`,
        "x-client-info": clientInformation,
        "x-vip-restrict": "1",
      },
    });
    const playPayload = parsedJson(playResponse, "MovieBox play");
    const playbackData = playPayload.data || {};
    const positiveNumber = (value) => {
      const numberValue = Number(value);
      return Number.isFinite(numberValue) && numberValue > 0 ? numberValue : null;
    };
    const explicitPreviewDurationSeconds =
      positiveNumber(playbackData.previewSeconds) ||
      positiveNumber(detail.accessStrategy && detail.accessStrategy.previewSeconds) ||
      positiveNumber(
        detail.subject &&
          detail.subject.accessStrategy &&
          detail.subject.accessStrategy.previewSeconds,
      );
    const playbackIsLimited = playbackData.limited === true ||
      String(playbackData.limitedCode || "").trim().length > 0;
    const subjectType = Number(subject.subjectType);
    const isStandardMovieOrSeries = subjectType === 1 || subjectType === 2;
    const previewDurationSeconds = explicitPreviewDurationSeconds ||
      (playbackIsLimited && isStandardMovieOrSeries ? 300 : null);
    const isPreviewSource = (item) => {
      if (!item) return false;
      if (item.isPreview === true || item.preview === true) return true;
      const sourceDurationSeconds = positiveNumber(item.duration);
      return playbackIsLimited && previewDurationSeconds !== null &&
        sourceDurationSeconds !== null &&
        sourceDurationSeconds <= previewDurationSeconds + 2;
    };
    const sourceItems = [];
    const previewItems = [];
    const addSources = (items, type) => {
      if (!Array.isArray(items)) return;
      items.filter((item) => item && item.url).forEach((item) => {
        if (isPreviewSource(item)) {
          previewItems.push({
            type,
            quality: String(item.resolutions || ""),
            durationSeconds: positiveNumber(item.duration),
          });
          return;
        }
        const mediaUrl = String(item.url);
        if (sourceItems.some((source) => source.url === mediaUrl && source.type === type)) {
          return;
        }
        const signingHeaderName = String(item.signHeaderKey || "");
        const signingHeaderValue = String(item.signCookie || "");
        const headers = { Referer: "https://movie-box.co/" };
        if (
          signingHeaderName &&
          signingHeaderValue &&
          /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/.test(signingHeaderName)
        ) {
          headers[signingHeaderName] = signingHeaderValue;
        }
        sourceItems.push({
          url: mediaUrl,
          type,
          quality: item.resolutions
            ? String(item.resolutions).split(",").map((value) => `${value}p`).join(" / ")
            : "",
          server: "MovieBox",
          headers,
        });
      });
    };
    const lockedStreams = Array.isArray(playbackData.streams)
      ? playbackData.streams.filter((item) => item && item.vipLocked && !item.url)
      : [];
    addSources(playbackData.dash, "dash");
    addSources(playbackData.hls, "hls");
    addSources(playbackData.streams, "mp4");
    if (previewItems.length > 0) {
      log(`h5:play:preview_filtered count=${previewItems.length}`);
    }
    log(`h5:play:done streams=${sourceItems.length} http=${playResponse.status}`);
    return {
      provider: PLUGIN_IDENTIFIER,
      plugin: { id: PLUGIN_IDENTIFIER, version: PLUGIN_VERSION },
      title: String(subject.title || ""),
      mode: sourceItems.length > 0
        ? "moviebox_h5"
        : previewItems.length > 0
          ? "moviebox_preview_only"
          : lockedStreams.length > 0
            ? "moviebox_vip_locked"
            : "moviebox_metadata",
      durationMs: Date.now() - startedAt,
      streams: sourceItems,
    };
  }

  async function bootstrapSession(
    runtimeConfiguration,
    capabilities,
    log,
    requestProfile = null,
  ) {
    log("bootstrap:start");
    const usesVersionOneRequestIdentity = requestProfile &&
      requestProfile.useVersionOneRequestIdentity === true;
    const requestPath = usesVersionOneRequestIdentity
      ? VERSION_ONE_SESSION_BOOTSTRAP_PATH
      : SESSION_BOOTSTRAP_PATH;
    const queryParameters = usesVersionOneRequestIdentity
      ? [["host", "moviebox.ph"]]
      : [
      ["page", "1"],
      ["tabId", "2"],
      ["version", "def99f2"],
    ];
    const response = await signedGet(
      runtimeConfiguration,
      capabilities,
      requestPath,
      queryParameters,
      APPLICATION_JSON,
      "",
      requestProfile,
    );
    successfulJsonResponse(response, "MovieBox bootstrap");
    const userHeaderValue = responseHeader(response && response.headers, "X-User");
    if (!userHeaderValue) {
      throw new Error("MovieBox bootstrap response is missing X-User");
    }
    let userHeader;
    try {
      userHeader = JSON.parse(userHeaderValue);
    } catch (ignoredError) {
      throw new Error("MovieBox bootstrap X-User is invalid JSON");
    }
    const token = boundedText(userHeader && userHeader.token, MAXIMUM_HEADER_VALUE_LENGTH);
    if (!token) {
      throw new Error("MovieBox bootstrap X-User is missing a token");
    }
    log("bootstrap:done");
    return token;
  }

  async function bootstrapVersionOneVersionFourSession(
    runtimeConfiguration,
    capabilities,
    log,
  ) {
    log("v1_v4:bootstrap:start");
    const queryParameters = [
      ["page", "1"],
      ["tabId", "2"],
      ["version", "def99f2"],
    ];
    const response = await versionOneVersionFourSignedGet(
      runtimeConfiguration,
      capabilities,
      SESSION_BOOTSTRAP_PATH,
      queryParameters,
      APPLICATION_JSON,
      "",
    );
    successfulJsonResponse(response, "MovieBox playinfo v1 4.0 bootstrap");
    const userHeaderValue = responseHeader(response && response.headers, "X-User");
    if (!userHeaderValue) {
      throw new Error("MovieBox playinfo v1 4.0 bootstrap response is missing X-User");
    }
    let userHeader;
    try {
      userHeader = JSON.parse(userHeaderValue);
    } catch (ignoredError) {
      throw new Error("MovieBox playinfo v1 4.0 bootstrap X-User is invalid JSON");
    }
    const token = boundedText(userHeader && userHeader.token, MAXIMUM_HEADER_VALUE_LENGTH);
    if (!token) {
      throw new Error("MovieBox playinfo v1 4.0 bootstrap X-User is missing a token");
    }
    log("v1_v4:bootstrap:done");
    return token;
  }

  async function bootstrapResourceVersionOneSession(
    runtimeConfiguration,
    capabilities,
    log,
  ) {
    log("resource_v1:bootstrap:start");
    const queryParameters = [["host", "moviebox.ph"]];
    const response = await resourceVersionOneSignedGet(
      runtimeConfiguration,
      capabilities,
      VERSION_ONE_SESSION_BOOTSTRAP_PATH,
      queryParameters,
      APPLICATION_JSON,
      "",
    );
    successfulJsonResponse(response, "MovieBox resource v1 bootstrap");
    const userHeaderValue = responseHeader(response && response.headers, "X-User");
    if (!userHeaderValue) {
      throw new Error("MovieBox resource v1 bootstrap response is missing X-User");
    }
    let userHeader;
    try {
      userHeader = JSON.parse(userHeaderValue);
    } catch (ignoredError) {
      throw new Error("MovieBox resource v1 bootstrap X-User is invalid JSON");
    }
    const token = boundedText(userHeader && userHeader.token, MAXIMUM_HEADER_VALUE_LENGTH);
    if (!token) {
      throw new Error("MovieBox resource v1 bootstrap X-User is missing a token");
    }
    log("resource_v1:bootstrap:done");
    return token;
  }

  async function resolveResourceConfiguration(
    resource,
    subjectIdentifier,
    capabilities,
    configuration,
  ) {
    if (configuration.resourcePositionPath && resource.resourceId) {
      try {
        const positionResponse = await configuration.signedGet(
          configuration.runtimeConfiguration,
          capabilities,
          configuration.resourcePositionPath,
          [
            ["subjectId", subjectIdentifier],
            ["resourceId", String(resource.resourceId)],
            ["failUrl", String(resource.resourceLink)],
            ["failCode", "404"],
            ["resourceNum", "0"],
            ["isVip", "true"],
          ],
          APPLICATION_JSON,
          configuration.authorizationToken(),
        );
        const positionData = successfulJsonResponse(
          positionResponse,
          "MovieBox resource position",
        ).data;
        const positionResources = Array.isArray(positionData && positionData.list)
          ? positionData.list
          : positionData && positionData.resource ? [positionData.resource] : [];
        const freshResource = positionResources.find((candidate) =>
          candidate && String(candidate.resourceId) === String(resource.resourceId) &&
          candidate.resourceLink && !isKnownPlaceholderUrl(candidate.resourceLink));
        if (freshResource) {
          const updatedResource = {
            ...resource,
            resourceLink: freshResource.resourceLink,
            size: freshResource.size || resource.size,
            duration: freshResource.duration || resource.duration,
            format: freshResource.format || resource.format,
          };
          if (normalizedDownloadResourceStream(
            updatedResource, {}, subjectIdentifier, 1, 1, 0,
          )) return updatedResource;
        }
      } catch (ignoredError) {
        // The source configuration remains available when position refresh fails.
      }
    }
    let sourceUrl;
    try {
      sourceUrl = new URL(String(resource.sourceUrl || ""));
    } catch (ignoredError) {
      throw new Error("MovieBox resource configuration is missing a source URL");
    }
    if (sourceUrl.protocol !== "https:" || sourceUrl.username || sourceUrl.password ||
        sourceUrl.hash) {
      throw new Error("MovieBox resource configuration source URL is invalid");
    }
    const response = await configuration.signedGet(
      configuration.runtimeConfiguration,
      capabilities,
      RESOURCE_CONFIGURATION_PATH,
      // The API looks up this exact source value; URL.href would rewrite spaces to %20.
      [["linkUrl", String(resource.sourceUrl)], ["subjectId", subjectIdentifier]],
      APPLICATION_JSON,
      configuration.authorizationToken(),
    );
    const payload = successfulJsonResponse(response, "MovieBox resource configuration");
    const data = payload.data;
    const resolvedResource = data && data.resource;
    const resourceLink = resolvedResource && resolvedResource.resourceLink ||
      data && data.downloadUrl;
    if (!resourceLink || isKnownPlaceholderUrl(resourceLink)) {
      throw new Error("MovieBox resource configuration did not resolve the placeholder");
    }
    // Keep catalogue identity and coordinates; configuration supplies fresh media fields.
    const result = {
      ...resource,
      resourceLink,
      size: resolvedResource && resolvedResource.size || resource.size,
      duration: resolvedResource && resolvedResource.duration || resource.duration,
      format: resolvedResource && resolvedResource.format || resource.format,
    };
    if (!normalizedDownloadResourceStream(result, {}, subjectIdentifier, 1, 1, 0)) {
      throw new Error("MovieBox resource configuration returned an invalid media URL");
    }
    return result;
  }

  async function requestResourceVersionOneVersionFour(
    runtimeConfiguration,
    capabilities,
    subjectIdentifier,
    season,
    episode,
    resolution,
    page,
    token,
    lastEpisode = null,
  ) {
    const queryParameters = [
      ["subjectId", subjectIdentifier],
      ["page", String(page)],
      ["perPage", "10"],
      ["all", "0"],
      ["startPosition", "1"],
      ["endPosition", "1"],
      ["pagerMode", lastEpisode === null ? "0" : "2"],
      ["resolution", String(resolution)],
      ["se", String(season)],
      ["epFrom", String(episode)],
      ["epTo", String(lastEpisode === null ? episode : lastEpisode)],
    ];
    return versionOneVersionFourSignedGet(
      runtimeConfiguration,
      capabilities,
      RESOURCE_VERSION_ONE_PATH,
      queryParameters,
      APPLICATION_JSON,
      token,
      "MovieBox resource v1 4.0 Cronet transport is unavailable",
    );
  }

  async function requestResourceVersionOne(
    runtimeConfiguration,
    capabilities,
    subjectIdentifier,
    season,
    episode,
    resolution,
    page,
    token,
    lastEpisode = null,
  ) {
    const queryParameters = [
      ["subjectId", subjectIdentifier],
      ["page", String(page)],
      ["perPage", "10"],
      ["all", "0"],
      ["startPosition", "1"],
      ["endPosition", "1"],
      ["pagerMode", lastEpisode === null ? "0" : "2"],
      ["resolution", String(resolution)],
      ["se", String(season)],
      ["epFrom", String(episode)],
      ["epTo", String(lastEpisode === null ? episode : lastEpisode)],
      ["host", "moviebox.ph"],
    ];
    return resourceVersionOneSignedGet(
      runtimeConfiguration,
      capabilities,
      RESOURCE_VERSION_ONE_PATH,
      queryParameters,
      APPLICATION_JSON,
      token,
    );
  }

  async function requestPlayInfoVersionOne(
    runtimeConfiguration,
    capabilities,
    subjectIdentifier,
    season,
    episode,
    token,
    requestProfile,
  ) {
    const queryParameters = [
      ["subjectId", subjectIdentifier],
      ["se", String(season)],
      ["ep", String(episode)],
    ];
    return signedGet(
      runtimeConfiguration,
      capabilities,
      PLAY_INFO_VERSION_ONE_PATH,
      queryParameters,
      null,
      token,
      requestProfile,
    );
  }

  async function requestPlayInfoVersionOneVersionFour(
    runtimeConfiguration,
    capabilities,
    subjectIdentifier,
    season,
    episode,
    token,
  ) {
    const queryParameters = [
      ["subjectId", subjectIdentifier],
      ["se", String(season)],
      ["ep", String(episode)],
    ];
    return versionOneVersionFourSignedGet(
      runtimeConfiguration,
      capabilities,
      PLAY_INFO_VERSION_ONE_PATH,
      queryParameters,
      null,
      token,
    );
  }

  async function requestPlayInfoVersionTwo(
    runtimeConfiguration,
    capabilities,
    subjectIdentifier,
    season,
    episode,
    token,
    requestProfile,
  ) {
    const queryParameters = [
      ["subjectId", subjectIdentifier],
      ["se", String(season)],
      ["ep", String(episode)],
      ["isVip", "true"],
    ];
    const baseUrls = [...new Set([
      runtimeConfiguration.baseUrl,
      "https://api4sg.aoneroom.com", "https://api5.aoneroom.com",
      "https://api4.aoneroom.com", "https://api3.aoneroom.com",
    ])];
    return new Promise((resolve, reject) => {
      let remainingResponseCount = baseUrls.length;
      let selectedResponse = null;
      let selectedKind = -1;
      let firstError = null;
      let finished = false;
      const timeoutIdentifier = setTimeout(finish, PLAYBACK_HOST_LOOKUP_TIMEOUT_MILLISECONDS);

      function finish() {
        if (finished) return;
        finished = true;
        clearTimeout(timeoutIdentifier);
        if (selectedResponse !== null) resolve(selectedResponse);
        else reject(firstError || new Error("MovieBox playback API hosts did not respond"));
      }

      for (const baseUrl of baseUrls) {
        (async () => {
          try {
            const response = await signedGet(
              { ...runtimeConfiguration, baseUrl },
              capabilities,
              PLAY_INFO_VERSION_TWO_PATH,
              queryParameters,
              APPLICATION_JSON,
              token,
              requestProfile,
              PLAYBACK_HOST_LOOKUP_TIMEOUT_MILLISECONDS,
            );
            if (finished) return;
            const kind = playbackResponseKind(response, subjectIdentifier, season, episode);
            if (response && (selectedResponse === null || kind > selectedKind)) {
              selectedResponse = response;
              selectedKind = kind;
            }
            if (kind >= 2) finish();
          } catch (error) {
            if (firstError === null) firstError = error;
          } finally {
            remainingResponseCount -= 1;
            if (remainingResponseCount === 0) finish();
          }
        })();
      }
    });
  }

  function playbackResponseKind(response, subjectIdentifier, season, episode) {
    try {
      if (!response || response.ok !== true) return 0;
      const payload = JSON.parse(String(response.body || ""));
      if (Number(payload.code) !== 0 || !Array.isArray(payload.data && payload.data.streams)) {
        return 0;
      }
      let kind = 0;
      for (const [index, stream] of payload.data.streams.entries()) {
        if (!normalizedPlaybackStream(stream, subjectIdentifier, season, episode, index)) {
          continue;
        }
        kind = Math.max(kind, 1);
        if (isKnownPlaceholderUrl(stream.url) ||
            String(stream.format).toUpperCase() !== "DASH" ||
            !boundedHeaderValue(stream.signCookie)) continue;
        try {
          const address = new URL(String(stream.url));
          if (address.protocol !== "https:" || !address.pathname.endsWith(".mpd")) continue;
          kind = Math.max(kind, address.hostname === AUTHORIZED_MEDIA_HOST ? 3 : 2);
        } catch (ignoredError) {
          continue;
        }
      }
      return kind;
    } catch (ignoredError) {
      return 0;
    }
  }

  async function resourceVersionOneSignedGet(
    runtimeConfiguration,
    capabilities,
    requestPath,
    queryParameters,
    acceptHeaderValue,
    token,
  ) {
    const clientBuild = createVersionOneVersionFourClientBuild();
    const timestampMilliseconds = Date.now();
    const requestSignature = gatewaySignature(
      runtimeConfiguration.gatewaySecretBytes,
      requestPath,
      queryParameters,
      acceptHeaderValue || "",
      timestampMilliseconds,
      requestPath === RESOURCE_POSITION_VERSION_TWO_PATH ? APPLICATION_JSON : "",
    );
    const headers = {
      "User-Agent": runtimeConfiguration.userAgent,
      "X-Play-Mode": "2",
      "X-Family-Mode": "0",
      "X-Idle-Data": "1",
      "X-Client-Info": createResourceVersionOneClientInformation(clientBuild),
      "X-Client-Build": clientBuild,
      "X-Client-Status": "0",
      "x-tr-signature": `${timestampMilliseconds}|2|${requestSignature}`,
      Accept: acceptHeaderValue,
    };
    if (requestPath === RESOURCE_POSITION_VERSION_TWO_PATH) {
      headers["Content-Type"] = APPLICATION_JSON;
    }
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    } else {
      headers["X-Client-Token"] = createClientToken(Date.now());
    }
    const request = {
      method: "GET",
      url: originalRequestUrl(
        runtimeConfiguration.baseUrl,
        requestPath,
        queryParameters,
      ),
      headers,
      response_type: "text",
      timeout_milliseconds: REQUEST_TIMEOUT_MILLISECONDS,
    };
    if (!capabilities || typeof capabilities.cronetRequest !== "function") {
      throw new Error("MovieBox resource v1 Cronet transport is unavailable");
    }
    return capabilities.cronetRequest(request);
  }

  async function signedGet(
    runtimeConfiguration,
    capabilities,
    requestPath,
    queryParameters,
    acceptHeaderValue,
    token,
    requestProfile = null,
    timeoutMilliseconds = REQUEST_TIMEOUT_MILLISECONDS,
  ) {
    const usesVersionOneRequestIdentity = requestProfile &&
      requestProfile.useVersionOneRequestIdentity === true;
    const clientBuild = usesVersionOneRequestIdentity
      ? createVersionOneVersionFourClientBuild()
      : null;
    const timestampMilliseconds = Date.now();
    const requestSignature = gatewaySignature(
      runtimeConfiguration.gatewaySecretBytes,
      requestPath,
      queryParameters,
      acceptHeaderValue || "",
      timestampMilliseconds,
      requestPath === PLAY_INFO_VERSION_TWO_PATH ? APPLICATION_JSON : "",
    );
    const headers = {
      "User-Agent": runtimeConfiguration.userAgent,
      "X-Play-Mode": "2",
      "X-Family-Mode": "0",
      "X-Idle-Data": "1",
      "X-Client-Info": usesVersionOneRequestIdentity
        ? createVersionOneClientInformation(clientBuild)
        : runtimeConfiguration.clientInformation,
      "X-Client-Status": requestProfile && requestProfile.clientStatus || "1",
      "x-tr-signature": `${timestampMilliseconds}|2|${requestSignature}`,
    };
    if (clientBuild) {
      headers["X-Client-Build"] = clientBuild;
    }
    if (!requestProfile || requestProfile.includeContentHeaders !== false) {
      headers["X-Content-Mode"] = "0";
      headers["X-Child-UID"] = "";
    }
    if (acceptHeaderValue !== null) {
      headers.Accept = acceptHeaderValue;
    }
    if (requestPath === PLAY_INFO_VERSION_TWO_PATH) {
      headers["Content-Type"] = APPLICATION_JSON;
    }
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    } else {
      headers["X-Client-Token"] = createClientToken(Date.now());
    }
    const requestUrl = originalRequestUrl(
      runtimeConfiguration.baseUrl,
      requestPath,
      queryParameters,
    );
    const request = {
      method: "GET",
      url: requestUrl,
      headers,
      response_type: "text",
      timeout_milliseconds: timeoutMilliseconds,
    };
    if (
      requestProfile &&
      requestProfile.useVersionOneRequestIdentity === true
    ) {
      if (!capabilities || typeof capabilities.cronetRequest !== "function") {
        throw new Error("MovieBox playinfo v1 Cronet transport is unavailable");
      }
      return capabilities.cronetRequest(request);
    }
    return capabilities.request(request);
  }

  async function versionOneVersionFourSignedGet(
    runtimeConfiguration,
    capabilities,
    requestPath,
    queryParameters,
    acceptHeaderValue,
    token,
    unavailableTransportMessage =
      "MovieBox playinfo v1 4.0 Cronet transport is unavailable",
  ) {
    const timestampMilliseconds = Date.now();
    const requestSignature = gatewaySignature(
      runtimeConfiguration.gatewaySecretBytes,
      requestPath,
      queryParameters,
      acceptHeaderValue || "",
      timestampMilliseconds,
    );
    const clientInformation = runtimeConfiguration.parsedClientInformation;
    const headers = {
      "User-Agent": runtimeConfiguration.userAgent,
      "X-Play-Mode": clientInformation["X-Play-Mode"],
      "X-Family-Mode": clientInformation["X-Family-Mode"],
      "X-Idle-Data": clientInformation["X-Idle-Data"],
      "X-Client-Info": runtimeConfiguration.clientInformation,
      "X-Client-Status": "0",
      "x-tr-signature": `${timestampMilliseconds}|2|${requestSignature}`,
    };
    copyVersionFourHeader(clientInformation, headers, "X-Client-Build");
    copyVersionFourHeader(clientInformation, headers, "X-Content-Mode");
    copyVersionFourHeader(clientInformation, headers, "X-Child-UID");
    copyVersionFourHeader(clientInformation, headers, "X-PM-Level");
    copyVersionFourHeader(clientInformation, headers, "X-PM-Active");
    if (acceptHeaderValue !== null) {
      headers.Accept = acceptHeaderValue;
    }
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    } else {
      headers["X-Client-Token"] = createClientToken(Date.now());
    }
    const request = {
      method: "GET",
      url: originalRequestUrl(
        runtimeConfiguration.baseUrl,
        requestPath,
        queryParameters,
      ),
      headers,
      response_type: "text",
      timeout_milliseconds: REQUEST_TIMEOUT_MILLISECONDS,
    };
    if (!capabilities || typeof capabilities.cronetRequest !== "function") {
      throw new Error(unavailableTransportMessage);
    }
    return capabilities.cronetRequest(request);
  }

  function copyVersionFourHeader(clientInformation, headers, headerName) {
    const headerValue = clientInformation[headerName];
    if (headerValue === null || headerValue === undefined) return;
    const stringValue = String(headerValue);
    if (stringValue.length > MAXIMUM_HEADER_VALUE_LENGTH) {
      throw new Error(`MovieBox playinfo v1 4.0 ${headerName} is too long`);
    }
    headers[headerName] = stringValue;
  }

  function resourceVersionOneRuntimeConfiguration() {
    const gatewaySecretBytes = base64ToBytes(RESOURCE_VERSION_ONE_GATEWAY_SECRET);
    if (gatewaySecretBytes.length === 0) {
      throw new Error("MovieBox resource v1 gateway secret is invalid");
    }
    return {
      baseUrl: new URL(RESOURCE_VERSION_ONE_BASE_URL).origin,
      gatewaySecretBytes,
      userAgent: RESOURCE_VERSION_ONE_USER_AGENT,
    };
  }

  function versionOneVersionFourRuntimeConfiguration() {
    const gatewaySecretBytes = base64ToBytes(
      VERSION_ONE_VERSION_FOUR_GATEWAY_SECRET,
    );
    if (gatewaySecretBytes.length === 0) {
      throw new Error("MovieBox playinfo v1 4.0 gateway secret is invalid");
    }
    const clientInformation = createVersionOneVersionFourClientInformation();
    const parsedClientInformation = JSON.parse(clientInformation);
    validateVersionOneVersionFourClientInformation(parsedClientInformation);
    return {
      baseUrl: new URL(VERSION_ONE_VERSION_FOUR_BASE_URL).origin,
      gatewaySecretBytes,
      clientInformation,
      parsedClientInformation,
      userAgent: VERSION_ONE_VERSION_FOUR_USER_AGENT,
      authorizationToken: "",
    };
  }

  function validatedRuntimeConfiguration(capabilities, requestProfile = null) {
    const usesVersionOneRequestIdentity = requestProfile &&
      requestProfile.useVersionOneRequestIdentity === true;
    const configuration = capabilities && capabilities.movieBoxRuntime;
    if (
      !usesVersionOneRequestIdentity &&
      (!configuration || typeof configuration !== "object")
    ) {
      throw new Error("MovieBox runtime configuration is missing");
    }
    const baseUrlValue = usesVersionOneRequestIdentity
      ? VERSION_ONE_BASE_URL
      : boundedText(configuration.base_url, MAXIMUM_HEADER_VALUE_LENGTH);
    let parsedBaseUrl;
    try {
      parsedBaseUrl = new URL(baseUrlValue);
    } catch (ignoredError) {
      throw new Error("MovieBox runtime base URL is invalid");
    }
    if (
      parsedBaseUrl.protocol !== "https:" ||
      parsedBaseUrl.username ||
      parsedBaseUrl.password ||
      parsedBaseUrl.search ||
      parsedBaseUrl.hash ||
      (parsedBaseUrl.pathname !== "/" && parsedBaseUrl.pathname !== "")
    ) {
      throw new Error("MovieBox runtime base URL is invalid");
    }
    const gatewaySecretValue = usesVersionOneRequestIdentity
      ? VERSION_ONE_GATEWAY_SECRET
      : boundedText(
        configuration.gateway_secret,
        MAXIMUM_HEADER_VALUE_LENGTH,
      );
    let gatewaySecretBytes;
    try {
      gatewaySecretBytes = base64ToBytes(gatewaySecretValue);
    } catch (ignoredError) {
      throw new Error("MovieBox runtime gateway secret is invalid");
    }
    if (gatewaySecretBytes.length === 0) {
      throw new Error("MovieBox runtime gateway secret is invalid");
    }
    const clientInformation = usesVersionOneRequestIdentity
      ? ""
      : boundedText(
        configuration.client_information,
        MAXIMUM_HEADER_VALUE_LENGTH,
      );
    let parsedClientInformation = null;
    if (!usesVersionOneRequestIdentity) {
      try {
        parsedClientInformation = JSON.parse(clientInformation);
        if (
          !parsedClientInformation ||
          typeof parsedClientInformation !== "object" ||
          Array.isArray(parsedClientInformation)
        ) {
          throw new Error("invalid");
        }
      } catch (ignoredError) {
        throw new Error("MovieBox runtime client information is invalid");
      }
    }
    if (
      requestProfile &&
      requestProfile.useVersionOneVersionFourRequestIdentity === true
    ) {
      validateVersionOneVersionFourClientInformation(parsedClientInformation);
    }
    const userAgent = usesVersionOneRequestIdentity
      ? VERSION_ONE_USER_AGENT
      : boundedText(configuration.user_agent, MAXIMUM_HEADER_VALUE_LENGTH);
    if (!userAgent) {
      throw new Error("MovieBox runtime user agent is missing");
    }
    return {
      baseUrl: parsedBaseUrl.origin,
      gatewaySecretBytes,
      clientInformation,
      parsedClientInformation,
      userAgent,
      authorizationToken: usesVersionOneRequestIdentity
        ? ""
        : boundedText(
          configuration.authorization_token,
          MAXIMUM_HEADER_VALUE_LENGTH,
        ),
    };
  }

  function validateVersionOneVersionFourClientInformation(clientInformation) {
    const requiredValues = {
      package_name: VERSION_ONE_VERSION_FOUR_PACKAGE_NAME,
      version_name: VERSION_ONE_VERSION_FOUR_VERSION_NAME,
      version_code: String(VERSION_ONE_VERSION_FOUR_VERSION_CODE),
      install_ch: VERSION_ONE_VERSION_FOUR_INSTALL_CHANNEL,
      install_store: VERSION_ONE_VERSION_FOUR_INSTALL_STORE,
      "X-Child-UID": "",
      "X-Content-Mode": "0",
      "X-Family-Mode": "1",
      "X-Idle-Data": "0",
      "X-PM-Active": "true",
      "X-PM-Level": "2",
      "X-Play-Mode": "2",
    };
    for (const [name, expectedValue] of Object.entries(requiredValues)) {
      if (String(clientInformation && clientInformation[name]) !== expectedValue) {
        throw new Error(
          `MovieBox playinfo v1 4.0 client information ${name} is invalid`,
        );
      }
    }
    const clientBuild = boundedHeaderValue(
      clientInformation && clientInformation["X-Client-Build"],
    );
    if (!clientBuild) {
      throw new Error(
        "MovieBox playinfo v1 4.0 client information X-Client-Build is missing",
      );
    }
  }

  function createVersionOneVersionFourClientInformation() {
    const browserNavigator = globalThis.navigator &&
      typeof globalThis.navigator === "object"
      ? globalThis.navigator
      : {};
    const browserUserAgent = boundedText(
      browserNavigator.userAgent,
      MAXIMUM_HEADER_VALUE_LENGTH,
    );
    const languageTag = boundedText(browserNavigator.language, 64)
      .replace("_", "-") || "en-US";
    const languageParts = languageTag.split("-");
    const systemLanguage = languageParts[0].toLowerCase() || "en";
    const region = languageParts.length > 1
      ? languageParts[languageParts.length - 1].toUpperCase()
      : "";
    const operatingSystemMatch = browserUserAgent.match(/Android\s+([0-9.]+)/i);
    const modelMatch = browserUserAgent.match(
      /Android\s+[^;()]+;\s*([^;()]+?)(?:\s+Build\/|;|\))/i,
    );
    const operatingSystemVersion = operatingSystemMatch
      ? operatingSystemMatch[1]
      : "";
    const model = modelMatch ? modelMatch[1].trim() : "Android";
    if (!versionOneVersionFourDeviceIdentifier) {
      versionOneVersionFourDeviceIdentifier = md5Hexadecimal(
        stringToUtfEightBytes(createRandomIdentifier()),
      );
    }
    if (!versionOneVersionFourAdvertisingIdentifier) {
      versionOneVersionFourAdvertisingIdentifier = createRandomIdentifier();
    }
    if (!versionOneVersionFourClientBuild) {
      versionOneVersionFourClientBuild = createVersionOneVersionFourClientBuild();
    }
    return JSON.stringify({
      package_name: VERSION_ONE_VERSION_FOUR_PACKAGE_NAME,
      version_name: VERSION_ONE_VERSION_FOUR_VERSION_NAME,
      version_code: VERSION_ONE_VERSION_FOUR_VERSION_CODE,
      os: "android",
      os_version: operatingSystemVersion,
      install_ch: VERSION_ONE_VERSION_FOUR_INSTALL_CHANNEL,
      device_id: versionOneVersionFourDeviceIdentifier,
      install_store: VERSION_ONE_VERSION_FOUR_INSTALL_STORE,
      gaid: versionOneVersionFourAdvertisingIdentifier,
      brand: "",
      model,
      system_language: systemLanguage,
      net: browserNetworkType(browserNavigator),
      region,
      timezone: browserTimezone(),
      sp_code: "",
      "X-Child-UID": "",
      "X-Client-Build": versionOneVersionFourClientBuild,
      "X-Content-Mode": "0",
      "X-Family-Mode": "1",
      "X-Idle-Data": "0",
      "X-PM-Active": "true",
      "X-PM-Level": "2",
      "X-Play-Mode": "2",
    });
  }

  function createVersionOneVersionFourClientBuild() {
    const epochMicroseconds = Date.now() * 1_000 +
      Math.floor(Math.random() * 1_000);
    const randomSuffix = Math.floor(Math.random() * 1_000);
    const nonce = `${epochMicroseconds}${randomSuffix}`;
    const digestInput =
      VERSION_ONE_VERSION_FOUR_CLIENT_BUILD_CERTIFICATE_SHA256 +
      VERSION_ONE_VERSION_FOUR_CLIENT_BUILD_SALT +
      nonce;
    return `${nonce}.${md5Hexadecimal(stringToUtfEightBytes(digestInput))}-`;
  }

  function newVersionOnePlaybackSession() {
    return {
      authorizationToken: "",
      createdAtMilliseconds: Date.now(),
      deviceIdentifier: createRandomIdentifier(),
      advertisingIdentifier: createRandomIdentifier(),
    };
  }

  function isValidVersionOnePlaybackSession(session) {
    if (!session || typeof session !== "object") return false;
    const ageMilliseconds = Date.now() - session.createdAtMilliseconds;
    return Number.isSafeInteger(session.createdAtMilliseconds) &&
      session.createdAtMilliseconds > 0 && ageMilliseconds >= 0 &&
      ageMilliseconds < VERSION_ONE_SESSION_MAXIMUM_AGE_MILLISECONDS &&
      boundedHeaderValue(session.authorizationToken) !== "" &&
      !/[\r\n]/.test(session.authorizationToken) &&
      [session.deviceIdentifier, session.advertisingIdentifier].every((identifier) =>
        typeof identifier === "string" &&
        /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(identifier));
  }

  function prepareVersionOnePlaybackSession(capabilities, log) {
    if (!isValidVersionOnePlaybackSession(versionOnePlaybackSession)) {
      versionOnePlaybackSession = null;
      try {
        if (typeof capabilities.readPersistentValue === "function") {
          const serialized = capabilities.readPersistentValue(VERSION_ONE_SESSION_CACHE_KEY);
          if (typeof serialized === "string" && serialized.length > 0 && serialized.length <= 16_384) {
            const cachedSession = JSON.parse(serialized);
            if (isValidVersionOnePlaybackSession(cachedSession)) {
              versionOnePlaybackSession = cachedSession;
            }
          }
        }
      } catch (ignoredError) {
        log("v1:session_cache:unavailable");
      }
    }
    if (versionOnePlaybackSession) {
      log("v1:session_cache:hit");
    } else {
      versionOnePlaybackSession = newVersionOnePlaybackSession();
      log("v1:session_cache:miss");
    }
  }

  function writeVersionOnePlaybackSession(capabilities, value, log) {
    try {
      if (typeof capabilities.writePersistentValue === "function") {
        capabilities.writePersistentValue(VERSION_ONE_SESSION_CACHE_KEY, value);
      }
    } catch (ignoredError) {
      log("v1:session_cache:write_failed");
    }
  }

  function rememberVersionOnePlaybackToken(token, capabilities, log) {
    if (versionOnePlaybackSession.authorizationToken === token) return;
    versionOnePlaybackSession.authorizationToken = token;
    versionOnePlaybackSession.createdAtMilliseconds = Date.now();
    writeVersionOnePlaybackSession(capabilities, JSON.stringify(versionOnePlaybackSession), log);
  }

  function clearVersionOnePlaybackSession(capabilities, log) {
    versionOnePlaybackSession = newVersionOnePlaybackSession();
    writeVersionOnePlaybackSession(capabilities, "", log);
    log("v1:session_cache:cleared");
  }

  function createVersionOneClientInformation(clientBuild) {
    const browserNavigator = globalThis.navigator &&
      typeof globalThis.navigator === "object"
      ? globalThis.navigator
      : {};
    const browserUserAgent = boundedText(
      browserNavigator.userAgent,
      MAXIMUM_HEADER_VALUE_LENGTH,
    );
    const languageTag = boundedText(browserNavigator.language, 64)
      .replace("_", "-") || "en-US";
    const languageParts = languageTag.split("-");
    const systemLanguage = languageParts[0].toLowerCase() || "en";
    const region = languageParts.length > 1
      ? languageParts[languageParts.length - 1].toUpperCase()
      : "";
    const operatingSystemMatch = browserUserAgent.match(/Android\s+([0-9.]+)/i);
    const modelMatch = browserUserAgent.match(
      /Android\s+[^;()]+;\s*([^;()]+?)(?:\s+Build\/|;|\))/i,
    );
    const operatingSystemVersion = operatingSystemMatch
      ? operatingSystemMatch[1]
      : "";
    const model = modelMatch ? modelMatch[1].trim() : "Android";
    return JSON.stringify({
      package_name: VERSION_ONE_PACKAGE_NAME,
      version_name: VERSION_ONE_VERSION_NAME,
      version_code: VERSION_ONE_VERSION_CODE,
      "X-Client-Build": clientBuild,
      os: "android",
      os_version: operatingSystemVersion,
      install_ch: VERSION_ONE_INSTALL_CHANNEL,
      device_id: versionOnePlaybackSession.deviceIdentifier,
      install_store: VERSION_ONE_INSTALL_STORE,
      gaid: versionOnePlaybackSession.advertisingIdentifier,
      brand: "",
      model,
      system_language: systemLanguage,
      net: browserNetworkType(browserNavigator),
      region,
      timezone: browserTimezone(),
      sp_code: "",
    });
  }

  function createResourceVersionOneClientInformation(clientBuild) {
    const browserNavigator = globalThis.navigator &&
      typeof globalThis.navigator === "object"
      ? globalThis.navigator
      : {};
    const browserUserAgent = boundedText(
      browserNavigator.userAgent,
      MAXIMUM_HEADER_VALUE_LENGTH,
    );
    const languageTag = boundedText(browserNavigator.language, 64)
      .replace("_", "-") || "en-US";
    const languageParts = languageTag.split("-");
    const systemLanguage = languageParts[0].toLowerCase() || "en";
    const region = languageParts.length > 1
      ? languageParts[languageParts.length - 1].toUpperCase()
      : "";
    const operatingSystemMatch = browserUserAgent.match(/Android\s+([0-9.]+)/i);
    const modelMatch = browserUserAgent.match(
      /Android\s+[^;()]+;\s*([^;()]+?)(?:\s+Build\/|;|\))/i,
    );
    const operatingSystemVersion = operatingSystemMatch
      ? operatingSystemMatch[1]
      : "";
    const model = modelMatch ? modelMatch[1].trim() : "Android";
    if (!scriptResourceVersionOneAdvertisingIdentifier) {
      scriptResourceVersionOneAdvertisingIdentifier = createRandomIdentifier();
    }
    return JSON.stringify({
      package_name: RESOURCE_VERSION_ONE_PACKAGE_NAME,
      version_name: RESOURCE_VERSION_ONE_VERSION_NAME,
      version_code: RESOURCE_VERSION_ONE_VERSION_CODE,
      "X-Client-Build": clientBuild,
      os: "android",
      os_version: operatingSystemVersion,
      install_ch: RESOURCE_VERSION_ONE_INSTALL_CHANNEL,
      device_id: createRandomIdentifier(),
      install_store: RESOURCE_VERSION_ONE_INSTALL_STORE,
      gaid: scriptResourceVersionOneAdvertisingIdentifier,
      brand: "",
      model,
      system_language: systemLanguage,
      net: browserNetworkType(browserNavigator),
      region,
      timezone: browserTimezone(),
      sp_code: "",
    });
  }

  function browserNetworkType(browserNavigator) {
    if (browserNavigator.onLine === false) return "NETWORK_NO";
    const connectionType = String(
      browserNavigator.connection && browserNavigator.connection.type || "",
    ).toLowerCase();
    if (connectionType === "wifi") return "NETWORK_WIFI";
    if (connectionType === "ethernet") return "NETWORK_ETHERNET";
    if (connectionType === "cellular") return "NETWORK_MOBILE";
    return "NETWORK_UNKNOWN";
  }

  function browserTimezone() {
    try {
      return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
    } catch (ignoredError) {
      return "UTC";
    }
  }

  function createRandomIdentifier() {
    const cryptoValue = globalThis.crypto;
    if (cryptoValue && typeof cryptoValue.randomUUID === "function") {
      try {
        return cryptoValue.randomUUID();
      } catch (ignoredError) {
        // Fall through to the WebView-compatible generator below.
      }
    }
    return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (character) => {
      const randomValue = Math.floor(Math.random() * 16);
      const identifierValue = character === "x" ? randomValue : (randomValue & 0x3) | 0x8;
      return identifierValue.toString(16);
    });
  }

  function validatedSubjectIdentifier(input) {
    const subjectIdentifier = String(
      input && (input.resource_subject_id || input.ref) || "",
    ).trim();
    if (!/^\d{1,32}$/.test(subjectIdentifier)) {
      throw new Error("MovieBox input must be a subject identifier");
    }
    return subjectIdentifier;
  }

  function validatedResolverPurpose(input) {
    const purpose = String(input && input.purpose || "playback")
      .trim()
      .toLowerCase();
    if (purpose !== "playback" && purpose !== "download") {
      throw new Error("MovieBox resolver purpose is invalid");
    }
    return purpose;
  }

  function validatedCoordinate(value, name) {
    if (value === null || value === undefined || value === "") return 0;
    const coordinate = Number(value);
    if (!Number.isInteger(coordinate) || coordinate < 0 || coordinate > 100_000) {
      throw new Error(`MovieBox ${name} is invalid`);
    }
    return coordinate;
  }

  async function mapWithLimitedConcurrency(values, maximumConcurrency, transform) {
    if (values.length === 0) return [];
    const results = new Array(values.length);
    let nextIndex = 0;
    async function runWorker() {
      while (nextIndex < values.length) {
        const currentIndex = nextIndex;
        nextIndex += 1;
        results[currentIndex] = await transform(values[currentIndex]);
      }
    }
    const workerCount = Math.min(maximumConcurrency, values.length);
    await Promise.all(
      Array.from({ length: workerCount }, () => runWorker()),
    );
    return results;
  }

  function preferredDownloadResolution(value) {
    if (value === null || value === undefined || value === "") return 0;
    const resolution = Number(value);
    if (!Number.isInteger(resolution) || resolution < 0 || resolution > 100_000) {
      throw new Error("MovieBox preferred download resolution is invalid");
    }
    return resolution;
  }

  function successfulJsonResponse(response, label) {
    if (!response || response.ok !== true) {
      const status = Number(response && response.status);
      throw new Error(`${label} request failed: HTTP ${Number.isFinite(status) ? status : 0}`);
    }
    let payload;
    try {
      payload = JSON.parse(String(response.body || ""));
    } catch (ignoredError) {
      throw new Error(`${label} returned invalid JSON`);
    }
    if (!payload || typeof payload !== "object" || Number(payload.code) !== 0) {
      throw new Error(`${label} returned an unsuccessful response`);
    }
    return payload;
  }

  function isAdvertisementPlaceholderResource(resource, input) {
    const durationSeconds = positiveInteger(resource && resource.duration);
    if (
      durationSeconds === null ||
      durationSeconds > MAXIMUM_ADVERTISEMENT_PLACEHOLDER_DURATION_SECONDS
    ) {
      return false;
    }
    const expectedDurationSeconds = positiveInteger(
      input && input.expected_duration_seconds,
    );
    return expectedDurationSeconds === null ||
      expectedDurationSeconds > MAXIMUM_ADVERTISEMENT_PLACEHOLDER_DURATION_SECONDS;
  }

  function normalizedDownloadResourceStream(
    resource,
    resourceData,
    subjectIdentifier,
    season,
    episode,
    streamIndex,
  ) {
    if (!resource || typeof resource !== "object") return null;
    const resourceResolution = positiveInteger(resource.resolution) ||
      positiveInteger(resourceData && resourceData.resolution);
    const normalizedStream = directPlaybackStream(
      {
        id: resource.resourceId,
        url: resource.resourceLink,
        format: resource.format || "MP4",
        resolutions: resourceResolution === null ? "" : String(resourceResolution),
        size: resource.size,
        duration: resource.duration,
      },
      subjectIdentifier,
      season,
      episode,
      streamIndex,
    );
    if (normalizedStream === null) return null;
    const resourceSeason = positiveInteger(resource.se);
    if (resourceSeason !== null) normalizedStream.season = resourceSeason;
    const resourceEpisode = positiveInteger(resource.ep);
    if (resourceEpisode !== null) normalizedStream.episode = resourceEpisode;
    return normalizedStream;
  }

  function normalizedPlaybackStream(
    stream,
    subjectIdentifier,
    season,
    episode,
    streamIndex,
  ) {
    if (!stream || typeof stream !== "object") return null;
    if (!isKnownPlaceholderUrl(stream.url)) {
      return directPlaybackStream(stream, subjectIdentifier, season, episode, streamIndex);
    }
    const signingCookie = boundedHeaderValue(stream.signCookie);
    if (!signingCookie) {
      return null;
    }
    const manifestUrl = authorizedManifestUrl(
      signingCookie,
      subjectIdentifier,
      season,
      episode,
    );
    if (!manifestUrl) return null;
    const resolvedStream = {
      id: boundedText(stream.id, MAXIMUM_IDENTIFIER_LENGTH) ||
        `${subjectIdentifier}-${season}-${episode}-${streamIndex + 1}`,
      url: manifestUrl,
      type: "dash",
      quality: qualityDescription(stream.resolutions),
      server: "MovieBox",
      media_host: AUTHORIZED_MEDIA_HOST,
      headers: { Cookie: signingCookie },
      downloadable: true,
    };
    const sizeBytes = positiveInteger(stream.size);
    if (sizeBytes !== null) resolvedStream.size_bytes = sizeBytes;
    const durationSeconds = positiveInteger(stream.duration);
    if (durationSeconds !== null) resolvedStream.duration_seconds = durationSeconds;
    return resolvedStream;
  }

  function directPlaybackStream(
    stream,
    subjectIdentifier,
    season,
    episode,
    streamIndex,
  ) {
    let parsedUrl;
    try {
      parsedUrl = new URL(String(stream.url || "").trim());
    } catch (ignoredError) {
      return null;
    }
    if (
      parsedUrl.protocol !== "https:" ||
      parsedUrl.username ||
      parsedUrl.password ||
      parsedUrl.hash
    ) {
      return null;
    }
    const streamType = normalizedStreamType(stream.format, parsedUrl.pathname);
    if (!streamType) return null;
    const signingCookie = boundedHeaderValue(stream.signCookie);
    const resolvedStream = {
      id: boundedText(stream.id, MAXIMUM_IDENTIFIER_LENGTH) ||
        `${subjectIdentifier}-${season}-${episode}-${streamIndex + 1}`,
      url: parsedUrl.href,
      type: streamType,
      quality: qualityDescription(stream.resolutions),
      server: "MovieBox",
      media_host: parsedUrl.hostname.toLowerCase(),
      headers: signingCookie ? { Cookie: signingCookie } : {},
      downloadable: true,
    };
    const sizeBytes = positiveInteger(stream.size);
    if (sizeBytes !== null) resolvedStream.size_bytes = sizeBytes;
    const durationSeconds = positiveInteger(stream.duration);
    if (durationSeconds !== null) resolvedStream.duration_seconds = durationSeconds;
    return resolvedStream;
  }

  function normalizedStreamType(format, pathname) {
    const formatValue = String(format || "").trim().toUpperCase();
    if (formatValue === "DASH" || formatValue === "MPD") return "dash";
    if (formatValue === "HLS" || formatValue === "M3U8") return "hls";
    if (formatValue === "MP4") return "mp4";
    const lowercasePathname = String(pathname || "").toLowerCase();
    if (lowercasePathname.endsWith(".mpd")) return "dash";
    if (lowercasePathname.endsWith(".m3u8")) return "hls";
    if (lowercasePathname.endsWith(".mp4")) return "mp4";
    return "";
  }

  function isKnownPlaceholderUrl(value) {
    let parsedUrl;
    try {
      parsedUrl = new URL(String(value || "").trim());
    } catch (ignoredError) {
      return false;
    }
    return parsedUrl.hostname === PLACEHOLDER_MEDIA_HOST;
  }

  function authorizedManifestUrl(signingCookie, subjectIdentifier, season, episode) {
    try {
      const encodedPolicy = cookieValue(signingCookie, "CloudFront-Policy");
      if (!encodedPolicy) return null;
      const standardEncoding = encodedPolicy
        .replace(/-/g, "+")
        .replace(/_/g, "=")
        .replace(/~/g, "/");
      const policyText = utfEightBytesToString(base64ToBytes(standardEncoding));
      const policy = JSON.parse(policyText);
      if (!policy || !Array.isArray(policy.Statement) || policy.Statement.length !== 1) {
        return null;
      }
      const resource = boundedText(
        policy.Statement[0] && policy.Statement[0].Resource,
        MAXIMUM_HEADER_VALUE_LENGTH,
      );
      if (!resource.endsWith("/*") || wildcardCount(resource) !== 1) return null;
      const authorizedDirectoryValue = resource.slice(0, -1);
      const authorizedDirectory = new URL(authorizedDirectoryValue);
      if (
        authorizedDirectory.protocol !== "https:" ||
        authorizedDirectory.hostname !== AUTHORIZED_MEDIA_HOST ||
        authorizedDirectory.port !== "" ||
        authorizedDirectory.username ||
        authorizedDirectory.password ||
        authorizedDirectory.search ||
        authorizedDirectory.hash
      ) {
        return null;
      }
      const directoryMatch = authorizedDirectory.pathname.match(
        /^\/dash\/([A-Za-z0-9_]+)\/$/,
      );
      if (!directoryMatch) return null;
      const expectedPrefix = `${subjectIdentifier}_${season}_${episode}_`;
      if (!directoryMatch[1].startsWith(expectedPrefix)) return null;
      return `${authorizedDirectory.href}${DASH_MANIFEST_FILE_NAME}`;
    } catch (ignoredError) {
      return null;
    }
  }

  function cookieValue(signingCookie, expectedName) {
    const segments = String(signingCookie).split(";");
    for (const segment of segments) {
      const separatorIndex = segment.indexOf("=");
      if (separatorIndex <= 0) continue;
      const name = segment.slice(0, separatorIndex).trim();
      const value = segment.slice(separatorIndex + 1).trim();
      if (name === expectedName && value) return value;
    }
    return "";
  }

  function responseHeader(headers, expectedName) {
    if (!headers || typeof headers !== "object") return "";
    const expectedLowercaseName = expectedName.toLowerCase();
    for (const name of Object.keys(headers)) {
      if (name.toLowerCase() === expectedLowercaseName) {
        return String(headers[name] || "");
      }
    }
    return "";
  }

  function originalRequestUrl(baseUrl, requestPath, queryParameters) {
    const query = queryParameters
      .map(([name, value]) =>
        `${encodeURIComponent(name)}=${encodeURIComponent(String(value))}`)
      .join("&");
    return `${baseUrl}${requestPath}${query ? `?${query}` : ""}`;
  }

  function gatewaySignature(
    secretBytes,
    requestPath,
    queryParameters,
    acceptHeaderValue,
    timestampMilliseconds,
    contentTypeHeaderValue = "",
  ) {
    // APK HttpSigner reads URI.getQuery(), then URLDecoder-decodes each component.
    // The first URI decoding yields the original parameter values, including nested URLs.
    const decodedParameters = new Map();
    const decodedQuery = queryParameters.map(([name, value]) => `${name}=${value}`).join("&");
    for (const component of decodedQuery.split("&")) {
      const separatorIndex = component.indexOf("=");
      if (separatorIndex < 0) continue;
      try {
        const name = decodeURIComponent(component.slice(0, separatorIndex).replace(/\+/g, " "));
        const value = decodeURIComponent(component.slice(separatorIndex + 1).replace(/\+/g, " "));
        if (name) decodedParameters.set(name, value);
      } catch (ignoredError) {
        // The APK skips query components with malformed percent encoding.
      }
    }
    const canonicalQuery = Array.from(decodedParameters)
      .sort(([leftName], [rightName]) => {
        if (leftName === rightName) return 0;
        return leftName < rightName ? -1 : 1;
      })
      .map(([name, value]) => `${name}=${value}`)
      .join("&");
    const signedPath = canonicalQuery
      ? `${requestPath}?${canonicalQuery}`
      : requestPath;
    const canonicalRequest = [
      "GET",
      acceptHeaderValue,
      contentTypeHeaderValue,
      "",
      String(timestampMilliseconds),
      "",
      signedPath,
    ].join("\n");
    return bytesToBase64(
      hmacMd5(secretBytes, stringToUtfEightBytes(canonicalRequest)),
    );
  }

  function createClientToken(timestampMilliseconds) {
    const timestamp = String(timestampMilliseconds);
    const reversedTimestamp = timestamp.split("").reverse().join("");
    return `${timestamp},${md5Hexadecimal(stringToUtfEightBytes(reversedTimestamp))}`;
  }

  function hmacMd5(secretBytes, messageBytes) {
    let normalizedSecret = secretBytes.slice();
    if (normalizedSecret.length > 64) normalizedSecret = md5Bytes(normalizedSecret);
    while (normalizedSecret.length < 64) normalizedSecret.push(0);
    const innerPadding = normalizedSecret.map((byteValue) => byteValue ^ 0x36);
    const outerPadding = normalizedSecret.map((byteValue) => byteValue ^ 0x5c);
    const innerDigest = md5Bytes(innerPadding.concat(messageBytes));
    return md5Bytes(outerPadding.concat(innerDigest));
  }

  function md5Hexadecimal(messageBytes) {
    return md5Bytes(messageBytes)
      .map((byteValue) => byteValue.toString(16).padStart(2, "0"))
      .join("");
  }

  function md5Bytes(messageBytes) {
    const paddedLength = Math.ceil((messageBytes.length + 9) / 64) * 64;
    const paddedBytes = new Array(paddedLength).fill(0);
    messageBytes.forEach((byteValue, index) => {
      paddedBytes[index] = byteValue & 0xff;
    });
    paddedBytes[messageBytes.length] = 0x80;
    const messageBitLength = messageBytes.length * 8;
    for (let index = 0; index < 8; index += 1) {
      paddedBytes[paddedLength - 8 + index] =
        Math.floor(messageBitLength / (2 ** (index * 8))) & 0xff;
    }

    let accumulatorA = 0x67452301;
    let accumulatorB = 0xefcdab89;
    let accumulatorC = 0x98badcfe;
    let accumulatorD = 0x10325476;

    for (let blockOffset = 0; blockOffset < paddedLength; blockOffset += 64) {
      const words = new Array(16);
      for (let wordIndex = 0; wordIndex < 16; wordIndex += 1) {
        const byteOffset = blockOffset + wordIndex * 4;
        words[wordIndex] = (
          paddedBytes[byteOffset] |
          (paddedBytes[byteOffset + 1] << 8) |
          (paddedBytes[byteOffset + 2] << 16) |
          (paddedBytes[byteOffset + 3] << 24)
        ) >>> 0;
      }
      const initialA = accumulatorA;
      const initialB = accumulatorB;
      const initialC = accumulatorC;
      const initialD = accumulatorD;

      for (let roundIndex = 0; roundIndex < 64; roundIndex += 1) {
        let roundValue;
        let wordIndex;
        if (roundIndex < 16) {
          roundValue = (accumulatorB & accumulatorC) |
            (~accumulatorB & accumulatorD);
          wordIndex = roundIndex;
        } else if (roundIndex < 32) {
          roundValue = (accumulatorD & accumulatorB) |
            (~accumulatorD & accumulatorC);
          wordIndex = (5 * roundIndex + 1) % 16;
        } else if (roundIndex < 48) {
          roundValue = accumulatorB ^ accumulatorC ^ accumulatorD;
          wordIndex = (3 * roundIndex + 5) % 16;
        } else {
          roundValue = accumulatorC ^ (accumulatorB | ~accumulatorD);
          wordIndex = (7 * roundIndex) % 16;
        }
        const previousD = accumulatorD;
        accumulatorD = accumulatorC;
        accumulatorC = accumulatorB;
        const rotatedValue = leftRotate(
          (
            accumulatorA +
            roundValue +
            MD5_ROUND_CONSTANTS[roundIndex] +
            words[wordIndex]
          ) >>> 0,
          MD5_SHIFT_AMOUNTS[roundIndex],
        );
        accumulatorB = (accumulatorB + rotatedValue) >>> 0;
        accumulatorA = previousD;
      }

      accumulatorA = (accumulatorA + initialA) >>> 0;
      accumulatorB = (accumulatorB + initialB) >>> 0;
      accumulatorC = (accumulatorC + initialC) >>> 0;
      accumulatorD = (accumulatorD + initialD) >>> 0;
    }

    const digestBytes = [];
    for (const word of [accumulatorA, accumulatorB, accumulatorC, accumulatorD]) {
      digestBytes.push(
        word & 0xff,
        (word >>> 8) & 0xff,
        (word >>> 16) & 0xff,
        (word >>> 24) & 0xff,
      );
    }
    return digestBytes;
  }

  function leftRotate(value, amount) {
    return ((value << amount) | (value >>> (32 - amount))) >>> 0;
  }

  function base64ToBytes(encodedValue) {
    const normalizedValue = String(encodedValue || "").replace(/\s/g, "");
    if (
      !normalizedValue ||
      normalizedValue.length % 4 !== 0 ||
      !/^[A-Za-z0-9+/]*={0,2}$/.test(normalizedValue)
    ) {
      throw new Error("Invalid Base64");
    }
    const firstPaddingIndex = normalizedValue.indexOf("=");
    if (
      firstPaddingIndex >= 0 &&
      firstPaddingIndex < normalizedValue.length - 2
    ) {
      throw new Error("Invalid Base64 padding");
    }
    const result = [];
    for (let offset = 0; offset < normalizedValue.length; offset += 4) {
      const characters = normalizedValue.slice(offset, offset + 4);
      const values = characters.split("").map((character) =>
        character === "=" ? 0 : BASE64_ALPHABET.indexOf(character));
      if (values.some((value) => value < 0)) throw new Error("Invalid Base64");
      const combinedValue = (
        (values[0] << 18) |
        (values[1] << 12) |
        (values[2] << 6) |
        values[3]
      );
      result.push((combinedValue >>> 16) & 0xff);
      if (characters[2] !== "=") result.push((combinedValue >>> 8) & 0xff);
      if (characters[3] !== "=") result.push(combinedValue & 0xff);
    }
    return result;
  }

  function bytesToBase64(bytes) {
    let encodedValue = "";
    for (let offset = 0; offset < bytes.length; offset += 3) {
      const firstByte = bytes[offset];
      const hasSecondByte = offset + 1 < bytes.length;
      const hasThirdByte = offset + 2 < bytes.length;
      const secondByte = hasSecondByte ? bytes[offset + 1] : 0;
      const thirdByte = hasThirdByte ? bytes[offset + 2] : 0;
      const combinedValue = (firstByte << 16) | (secondByte << 8) | thirdByte;
      encodedValue += BASE64_ALPHABET[(combinedValue >>> 18) & 0x3f];
      encodedValue += BASE64_ALPHABET[(combinedValue >>> 12) & 0x3f];
      encodedValue += hasSecondByte
        ? BASE64_ALPHABET[(combinedValue >>> 6) & 0x3f]
        : "=";
      encodedValue += hasThirdByte
        ? BASE64_ALPHABET[combinedValue & 0x3f]
        : "=";
    }
    return encodedValue;
  }

  function stringToUtfEightBytes(value) {
    const result = [];
    const stringValue = String(value);
    for (let index = 0; index < stringValue.length; index += 1) {
      let codePoint = stringValue.charCodeAt(index);
      if (codePoint >= 0xd800 && codePoint <= 0xdbff) {
        const followingCodeUnit = stringValue.charCodeAt(index + 1);
        if (followingCodeUnit >= 0xdc00 && followingCodeUnit <= 0xdfff) {
          codePoint = 0x10000 +
            ((codePoint - 0xd800) << 10) +
            (followingCodeUnit - 0xdc00);
          index += 1;
        } else {
          codePoint = 0xfffd;
        }
      } else if (codePoint >= 0xdc00 && codePoint <= 0xdfff) {
        codePoint = 0xfffd;
      }
      if (codePoint <= 0x7f) {
        result.push(codePoint);
      } else if (codePoint <= 0x7ff) {
        result.push(0xc0 | (codePoint >>> 6));
        result.push(0x80 | (codePoint & 0x3f));
      } else if (codePoint <= 0xffff) {
        result.push(0xe0 | (codePoint >>> 12));
        result.push(0x80 | ((codePoint >>> 6) & 0x3f));
        result.push(0x80 | (codePoint & 0x3f));
      } else {
        result.push(0xf0 | (codePoint >>> 18));
        result.push(0x80 | ((codePoint >>> 12) & 0x3f));
        result.push(0x80 | ((codePoint >>> 6) & 0x3f));
        result.push(0x80 | (codePoint & 0x3f));
      }
    }
    return result;
  }

  function utfEightBytesToString(bytes) {
    let result = "";
    for (let index = 0; index < bytes.length;) {
      const firstByte = bytes[index];
      let codePoint;
      let continuationCount;
      if (firstByte <= 0x7f) {
        codePoint = firstByte;
        continuationCount = 0;
      } else if (firstByte >= 0xc2 && firstByte <= 0xdf) {
        codePoint = firstByte & 0x1f;
        continuationCount = 1;
      } else if (firstByte >= 0xe0 && firstByte <= 0xef) {
        codePoint = firstByte & 0x0f;
        continuationCount = 2;
      } else if (firstByte >= 0xf0 && firstByte <= 0xf4) {
        codePoint = firstByte & 0x07;
        continuationCount = 3;
      } else {
        throw new Error("Invalid UTF-8");
      }
      if (index + continuationCount >= bytes.length) throw new Error("Invalid UTF-8");
      for (let offset = 1; offset <= continuationCount; offset += 1) {
        const continuationByte = bytes[index + offset];
        if ((continuationByte & 0xc0) !== 0x80) throw new Error("Invalid UTF-8");
        codePoint = (codePoint << 6) | (continuationByte & 0x3f);
      }
      if (
        (continuationCount === 1 && codePoint < 0x80) ||
        (continuationCount === 2 && codePoint < 0x800) ||
        (continuationCount === 3 && codePoint < 0x10000) ||
        codePoint > 0x10ffff ||
        (codePoint >= 0xd800 && codePoint <= 0xdfff)
      ) {
        throw new Error("Invalid UTF-8");
      }
      if (codePoint <= 0xffff) {
        result += String.fromCharCode(codePoint);
      } else {
        const adjustedCodePoint = codePoint - 0x10000;
        result += String.fromCharCode(
          0xd800 + (adjustedCodePoint >>> 10),
          0xdc00 + (adjustedCodePoint & 0x3ff),
        );
      }
      index += continuationCount + 1;
    }
    return result;
  }

  function positiveInteger(value) {
    const numberValue = Number(value);
    return Number.isSafeInteger(numberValue) && numberValue > 0
      ? numberValue
      : null;
  }

  function qualityDescription(value) {
    const qualities = String(value || "")
      .split(",")
      .map((quality) => quality.trim())
      .filter((quality) => /^\d{2,4}$/.test(quality))
      .filter((quality, index, allQualities) => allQualities.indexOf(quality) === index)
      .slice(0, 6)
      .map((quality) => `${quality}p`);
    return qualities.join(" / ").slice(0, 128);
  }

  function boundedText(value, maximumLength) {
    return typeof value === "string"
      ? value.trim().slice(0, maximumLength)
      : "";
  }

  function externalAuthorizationToken(capabilities) {
    const configuration = capabilities && capabilities.movieBoxRuntime;
    const token = boundedHeaderValue(configuration && configuration.authorization_token);
    // Native supplies a bare token. Ignore malformed header values and bootstrap normally.
    return /[\s\u0000-\u001f\u007f]/.test(token) ? "" : token;
  }

  function boundedHeaderValue(value) {
    return typeof value === "string" &&
      value.length <= MAXIMUM_HEADER_VALUE_LENGTH &&
      value.trim().length > 0
      ? value
      : "";
  }

  function wildcardCount(value) {
    return String(value).split("*").length - 1;
  }

  function safeLogger(capabilities) {
    return (message) => {
      if (capabilities && typeof capabilities.log === "function") {
        capabilities.log(String(message).slice(0, 256));
      }
    };
  }
})();
