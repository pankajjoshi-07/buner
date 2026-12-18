/* Bollywood ("bollywood") resolver plugin. Network capabilities are provided by Android.

   This is a client-side port of the picashow-api-server "layer B" resolution
   (GET /v1/api/video -> FilesService.getVideoResource), documented in
   picashow-api-server/docs/server1-playback-and-headers.md. It takes ONE already-decoded
   source URL and resolves it to a final playable manifest plus the playback headers the app
   must send to the CDN. Layer A (XOR-decoding the encrypted string into the Server1/2/3 list)
   is offline/server-side and out of scope here; the app supplies a decoded source URL as input.ref.

   Dispatch by URL shape (files.service.ts detectDirectVideoUrl :2331):
     - contains "pikachu.app&?sinku" or path "/play/"  -> needs resolution (Server1 typical, §3.B)
     - anything else                                    -> direct CDN / already-.m3u8 (§3.A)

   §3.B pipeline (files.service.ts :2888+):
     GET /play/ HTML (pageHeaders) -> extract p3 var (PC_REGEX) or new HDVBPlayer({...}) (PLAYER_REGEX)
     -> lenient-parse the player object -> build playlist ".txt" URL from pcData.file
     -> POST it (secondHeaders, X-CSRF-TOKEN: pcData.key) -> responseData, classified as:
        (1) string containing ".m3u8"                              -> that is the playUrl
        (2) [{title, folder}]  series -> navigate season/episode   -> "~"-file 3rd POST -> m3u8
        (3) [{title, file}]    multi-language -> pick language      -> "~"-file 3rd POST -> m3u8
   §3.C (files.service.ts :3831): if the playUrl is ".m3u8"/"getm3u8", fetch the master playlist
   and parse the RESOLUTION= variant ladder.
   §5③: getDomainRules(finalDomain) supplies the per-CDN User-Agent + header template the player uses. */
globalThis.resolverPlugin = {
  id: "bollywood",
  version: "1.0.3",
  minimumBridgeApiVersion: 1,

  // §09: expose the server list decoded from the opaque ref so the app can show the line picker.
  // Order and names come straight from the server; ids are lowercased to match input.selected_server.
  async listServers(input) {
    const servers = decodePikaServers(input && input.ref);
    return {
      provider: globalThis.resolverPlugin.id,
      servers: servers.map((server) => ({
        id: String(server.id).toLowerCase(),
        display_name: server.name,
      })),
    };
  },

  async resolve(input, capabilities) {
    const startedAt = Date.now();
    const logs = [];
    const log = (message) => {
      const line = String(message);
      logs.push(line);
      if (capabilities && typeof capabilities.log === "function") capabilities.log(line);
    };

    // §09: input.ref is the server-delivered opaque list (base64 JSON {v,s:[{id,k,n,u}]}). Normally
    // resolve the server pinned via input.selected_server (default: the first / most-stable line).
    // On a download failover retry the app pins no server but passes input.excluded_servers /
    // input.excluded_media_hosts (the lines and CDN hosts it has already exhausted); walk the decoded
    // list, skipping those, until one resolves to a host the app has not tried — this is how an
    // expired, short-lived bollywood CDN link is refreshed onto a fresh source. Legacy plain-URL refs
    // decode to a single implicit server.
    const pikaServers = decodePikaServers(input && input.ref);
    if (pikaServers.length === 0) {
      throw new Error("Bollywood input has no playable servers");
    }
    const excludedServers = normalizedExcludedServerNames(input && input.excluded_servers);
    const excludedMediaHosts = normalizedExcludedMediaHosts(input && input.excluded_media_hosts);
    const candidateServers = candidateServerOrder(
      pikaServers,
      input && input.selected_server,
      excludedServers,
    );
    const season = requestedNumberString(input && (input.season != null ? input.season : input.season_number), "1");
    const episode = requestedNumberString(input && (input.episode != null ? input.episode : input.episode_number), "1");
    const languagePreference = normalizeLanguage(input && input.lang);
    const preferredHeight = positiveIntegerOrNull(input && input.preferred_height);
    const requestTimeoutMilliseconds = configuredRequestTimeout(capabilities);
    const clientHeaders = clientHeaderHints(input);
    const deviceHints = deviceTemplateHints(input);

    // Resolve ONE server line to a final result. Throws on any failure so the candidate loop below
    // can fall over to the next line. Closes over the per-request values computed above.
    const resolveServer = async (server) => {
    const sourceUrl = server.url;
    if (!sourceUrl) {
      throw new Error("Bollywood selected server has no source URL");
    }

    // §3.0: trim + normalize the source URL, then dispatch by shape.
    const normalizedUrl = normalizePlayableUrl(sourceUrl.trim().replace(/[\r\n\t]/g, ""));
    log(`pika:start id=${server.id} url=${normalizedUrl}`);

    // §3.A — direct CDN / already-.m3u8: no network request, headers straight from the rules table.
    if (detectDirectVideoUrl(normalizedUrl)) {
      log("dispatch:direct");
      let currentDomain = "";
      try {
        currentDomain = new URL(normalizedUrl).hostname;
      } catch (_) {
        currentDomain = "";
      }
      const domainRules = getDomainRules(currentDomain, currentDomain ? normalizedUrl : null);
      const headers = playbackHeaders(currentDomain, domainRules, deviceHints, clientHeaders);
      const streams = [
        buildStream({
          url: normalizedUrl,
          index: 0,
          label: "Auto",
          width: null,
          height: null,
          currentDomain,
          headers,
          episode,
        }),
      ];
      log("pika:done source=direct streams=1");
      return finalResult({
        startedAt,
        mode: "pika_direct",
        title: sourceTitle(input),
        streams,
        logs,
        raw: buildVideoResource({
          sourceUrl,
          normalizedUrl,
          sourceType: "direct",
          host: currentDomain || null,
          file: null,
          key: null,
          playUrl: normalizedUrl,
          resolutions: [],
          supportedLanguages: [],
          domainRules,
          season,
          episode,
          languagePreference,
        }),
      });
    }

    // §3.B — /play/ (sinku / allmovieland HDVB player page).
    log("dispatch:play");
    const currentDomain = new URL(normalizedUrl).hostname;
    const requestedWith = requestedWithFor(normalizedUrl);

    const pageResponse = await requestWithRetry({
      capabilities,
      request: {
        method: "GET",
        url: normalizedUrl,
        headers: pageHeaders(currentDomain, requestedWith, clientHeaders),
        response_type: "text",
        scope: "api",
      },
      timeoutMilliseconds: requestTimeoutMilliseconds,
    });
    const html = String(pageResponse && pageResponse.body ? pageResponse.body : "");

    const playerObject = extractPlayerObject(html);
    if (!playerObject) {
      throw new Error("Bollywood page did not expose a player (no p3 / HDVBPlayer block)");
    }
    const pcData = parsePlayerObject(playerObject);
    if (!pcData || !pcData.file || !pcData.key) {
      throw new Error("Bollywood player object is missing file/key");
    }
    log(`player:ready file=${truncate(String(pcData.file), 48)}`);

    const playlistUrl = buildPlaylistUrl(String(pcData.file), currentDomain);
    const secondResponse = await requestWithRetry({
      capabilities,
      request: {
        method: "POST",
        url: playlistUrl,
        headers: playlistHeaders(currentDomain, requestedWith, pcData.key, normalizedUrl, clientHeaders),
        body: "",
        response_type: "text",
        scope: "api",
      },
      timeoutMilliseconds: requestTimeoutMilliseconds,
    });
    const responseData = parsePlaylistResponse(secondResponse && secondResponse.body);

    let playUrl = null;
    let supportedLanguages = [];
    let mode = "pika_play";

    if (typeof responseData === "string" && responseData.includes(".m3u8")) {
      // (1) direct m3u8 URL.
      playUrl = responseData;
      log("playlist:m3u8");
    } else if (
      Array.isArray(responseData) &&
      responseData.length > 0 &&
      responseData[0] &&
      responseData[0].title &&
      responseData[0].folder
    ) {
      // (2) series structure -> navigate to the requested season/episode.
      mode = "pika_series";
      const seriesResolution = await resolveSeriesEpisode({
        responseData,
        season,
        episode,
        currentDomain,
        requestedWith,
        pcData,
        normalizedUrl,
        clientHeaders,
        capabilities,
        requestTimeoutMilliseconds,
        log,
      });
      playUrl = seriesResolution.playUrl;
      supportedLanguages = seriesResolution.supportedLanguages;
    } else if (Array.isArray(responseData)) {
      // (3) multi-language array -> pick a language then fetch its "~" playlist.
      mode = "pika_multilang";
      const languageResolution = await resolveMultiLanguage({
        responseData,
        languagePreference,
        currentDomain,
        requestedWith,
        pcData,
        normalizedUrl,
        clientHeaders,
        capabilities,
        requestTimeoutMilliseconds,
        log,
      });
      playUrl = languageResolution.playUrl;
      supportedLanguages = languageResolution.supportedLanguages;
    } else if (typeof responseData === "string" && responseData) {
      // Unknown string payload — treat it as the play URL (server's terminal else).
      playUrl = responseData;
      log("playlist:string");
    }

    if (typeof playUrl !== "string" || !playUrl) {
      throw new Error("Bollywood source did not resolve to a playable manifest");
    }

    // Playback uses the intact master: Media3 discovers qualities/audio and requests only
    // the preferred variant. Do not block startup on a separate Cronet manifest fetch.
    // Downloads and legacy callers still need the explicit resolution ladder.
    let resolutions = [];
    if (input.purpose !== "playback" && (playUrl.includes(".m3u8") || playUrl.includes("/getm3u8"))) {
      try {
        const manifest = await fetchM3u8Content({
          url: playUrl,
          currentDomain,
          capabilities,
          requestTimeoutMilliseconds,
        });
        resolutions = playUrl.includes("/getm3u8")
          ? parseResolutionsFromGetM3u8(manifest, playUrl)
          : parseResolutionsFromM3u8(manifest, playUrl);
        log(`resolutions:${resolutions.length}`);
      } catch (error) {
        if (error && error.status >= 400 && error.status < 600) throw error;
        log(`resolutions:failed ${error && error.message ? error.message : "unknown"}`);
      }
    }

    const domainRules = getDomainRules(currentDomain, playUrl);
    const headers = playbackHeaders(currentDomain, domainRules, deviceHints, clientHeaders);
    const streams = buildStreams({ playUrl, resolutions, currentDomain, headers, episode, preferredHeight });
    if (streams.length === 0) {
      throw new Error("Bollywood source did not resolve to a playable stream");
    }

    log(`pika:done source=${mode} streams=${streams.length}`);
    return finalResult({
      startedAt,
      mode,
      title: sourceTitle(input),
      streams,
      logs,
      raw: buildVideoResource({
        sourceUrl,
        normalizedUrl,
        sourceType: "parsed",
        host: currentDomain,
        file: pcData.file,
        key: pcData.key,
        playUrl,
        resolutions,
        supportedLanguages,
        domainRules,
        season,
        episode,
        languagePreference,
      }),
    });
    };

    // Try each candidate server in order. A server that throws (dead line) or resolves to a CDN host
    // the app already exhausted (input.excluded_media_hosts) falls over to the next; the last
    // candidate is returned as-is so an exhausted retry still yields an answer the app can filter.
    let lastResult = null;
    let lastError = null;
    for (let index = 0; index < candidateServers.length; index += 1) {
      const server = candidateServers[index];
      const isLastCandidate = index === candidateServers.length - 1;
      try {
        const result = await resolveServer(server);
        lastResult = result;
        const mediaHost = primaryMediaHost(result);
        if (!mediaHost || !excludedMediaHosts.has(mediaHost) || isLastCandidate) {
          return result;
        }
        log(`server:media-host-excluded id=${server.id} host=${mediaHost} — trying next`);
      } catch (error) {
        lastError = error;
        log(`server:failed id=${server.id} ${error && error.message ? error.message : "unknown"}`);
      }
    }
    if (lastResult) return lastResult;
    throw lastError || new Error("Bollywood resolved no playable server");
  },
};

// ---------------------------------------------------------------------------
// Server selection / download failover (input.excluded_servers, input.excluded_media_hosts)
// ---------------------------------------------------------------------------

// The resolver contract passes exhausted lines / CDN hosts as arrays; mirror the app's normalization
// (trimmed, lower-cased, trailing dots stripped for hosts) so lookups line up with the Kotlin side.
function normalizedExcludedServerNames(value) {
  if (!Array.isArray(value)) return new Set();
  return new Set(
    value
      .map((serverName) => String(serverName == null ? "" : serverName).trim().toLowerCase())
      .filter(Boolean),
  );
}

function normalizedExcludedMediaHosts(value) {
  if (!Array.isArray(value)) return new Set();
  return new Set(
    value
      .map((mediaHost) => String(mediaHost == null ? "" : mediaHost).trim().replace(/\.+$/, "").toLowerCase())
      .filter(Boolean),
  );
}

// Order the decoded servers for resolution. A pinned input.selected_server wins outright (single
// candidate). Otherwise not-yet-excluded lines come first and excluded lines trail as a last resort,
// so a caller that has exhausted every line still gets a (stale) answer rather than an empty result.
function candidateServerOrder(pikaServers, selectedServerValue, excludedServers) {
  const selectedServerId = String(selectedServerValue == null ? "" : selectedServerValue).trim().toLowerCase();
  if (selectedServerId) {
    const chosen = pikaServers.find((server) => String(server.id).toLowerCase() === selectedServerId);
    return [chosen || pikaServers[0]];
  }
  const preferred = pikaServers.filter((server) => !isServerNameExcluded(server, excludedServers));
  const fallback = pikaServers.filter((server) => isServerNameExcluded(server, excludedServers));
  return preferred.length > 0 ? preferred.concat(fallback) : pikaServers.slice();
}

// bollywood lines all report the same stream "server" ("bollywood"), so server-name exclusion rarely
// matches; media-host exclusion below is the real failover key. Honor id/name matches anyway for
// forward-compatibility with server-delivered ids.
function isServerNameExcluded(server, excludedServers) {
  if (!excludedServers || excludedServers.size === 0) return false;
  const id = String((server && server.id) || "").trim().toLowerCase();
  const name = String((server && server.name) || "").trim().toLowerCase();
  return (Boolean(id) && excludedServers.has(id)) || (Boolean(name) && excludedServers.has(name));
}

// The CDN host the resolved streams point at, matched against input.excluded_media_hosts. buildStream
// sets media_host via hostnameOf (already lower-cased); normalize trailing dots to match the app.
function primaryMediaHost(result) {
  const streams = result && Array.isArray(result.streams) ? result.streams : [];
  for (const stream of streams) {
    const host = String((stream && stream.media_host) || "").trim().replace(/\.+$/, "").toLowerCase();
    if (host) return host;
  }
  return "";
}

// ---------------------------------------------------------------------------
// Resolution branches
// ---------------------------------------------------------------------------

// (2) Series: responseData = [{title, folder:[{title, folder:[{title, file}]|file}]}] (files.service.ts :3318).
async function resolveSeriesEpisode(context) {
  const {
    responseData, season, episode, currentDomain, requestedWith, pcData,
    normalizedUrl, clientHeaders, capabilities, requestTimeoutMilliseconds, log,
  } = context;

  let supportedLanguages = [];
  const targetSeason =
    responseData.find((seasonItem) => matchesSeriesFolderTitle(seasonItem, season)) || responseData[0];
  if (!targetSeason || !Array.isArray(targetSeason.folder) || targetSeason.folder.length === 0) {
    return { playUrl: null, supportedLanguages };
  }
  const targetEpisode =
    targetSeason.folder.find((episodeItem) => matchesSeriesFolderTitle(episodeItem, episode)) ||
    targetSeason.folder[0];
  if (!targetEpisode) {
    return { playUrl: null, supportedLanguages };
  }
  log(`series:season=${targetSeason.title} episode=${targetEpisode.title}`);

  // A multi-language episode nests language variants under episode.folder; server uses folder[0].
  let fileField = null;
  if (Array.isArray(targetEpisode.folder) && targetEpisode.folder.length > 0) {
    const firstLanguage = targetEpisode.folder[0];
    supportedLanguages = targetEpisode.folder
      .map((languageItem) => languageItem && languageItem.title)
      .filter((title) => title !== undefined && title !== null);
    fileField = firstLanguage && firstLanguage.file ? String(firstLanguage.file) : null;
  } else if (targetEpisode.file) {
    fileField = String(targetEpisode.file);
  }

  if (!fileField || !fileField.startsWith("~")) {
    return { playUrl: null, supportedLanguages };
  }
  const playUrl = await postTildePlaylist({
    fileField, currentDomain, requestedWith, pcData, normalizedUrl,
    clientHeaders, capabilities, requestTimeoutMilliseconds,
  });
  return { playUrl, supportedLanguages };
}

// (3) Multi-language: responseData = [{title, file}] (files.service.ts :3592).
async function resolveMultiLanguage(context) {
  const {
    responseData, languagePreference, currentDomain, requestedWith, pcData,
    normalizedUrl, clientHeaders, capabilities, requestTimeoutMilliseconds, log,
  } = context;

  const languageData = responseData.filter((item) =>
    Array.isArray(item) ? item.length > 0 : Boolean(item) && typeof item === "object",
  );
  const supportedLanguages = languageData
    .map((item) => item.title)
    .filter((title) => title !== undefined && title !== null);

  let selected = languageData[0];
  if (languagePreference && languageData.length > 1) {
    const matchIndex = languageData.findIndex(
      (item) => item.title && String(item.title).toLowerCase() === languagePreference,
    );
    if (matchIndex >= 0) selected = languageData[matchIndex];
  }
  log(`multilang:selected=${selected && selected.title ? selected.title : "?"} of ${supportedLanguages.length}`);

  if (!selected || !selected.file || !String(selected.file).startsWith("~")) {
    return { playUrl: null, supportedLanguages };
  }
  const playUrl = await postTildePlaylist({
    fileField: String(selected.file), currentDomain, requestedWith, pcData, normalizedUrl,
    clientHeaders, capabilities, requestTimeoutMilliseconds,
  });
  return { playUrl, supportedLanguages };
}

// "~"-prefixed episode/language file -> /playlist/<name>.txt -> POST (same headers as the 2nd request).
async function postTildePlaylist(context) {
  const {
    fileField, currentDomain, requestedWith, pcData, normalizedUrl,
    clientHeaders, capabilities, requestTimeoutMilliseconds,
  } = context;
  const withoutTilde = fileField.substring(1);
  const suffix = fileField.endsWith(".txt") ? "" : ".txt";
  const url = `https://${currentDomain}/playlist/${withoutTilde}${suffix}`;
  const response = await requestWithRetry({
    capabilities,
    request: {
      method: "POST",
      url,
      headers: playlistHeaders(currentDomain, requestedWith, pcData.key, normalizedUrl, clientHeaders),
      body: "",
      response_type: "text",
      scope: "api",
    },
    timeoutMilliseconds: requestTimeoutMilliseconds,
  });
  const data = parsePlaylistResponse(response && response.body);
  // Server assigns playUrl = response.data unconditionally; §3.C then decides on .m3u8/getm3u8.
  return typeof data === "string" && data ? data : null;
}

// ---------------------------------------------------------------------------
// URL shaping (ports of url-decoder.ts / files.service.ts helpers)
// ---------------------------------------------------------------------------

// §09: decode the server-delivered opaque ref — base64(JSON {v:1, s:[{id,k,n,u}]}) — into a normalized
// server list [{id, kind, name, url}]. Backward-compatible: a plain URL (or legacy "pika:"/"$"-joined
// reference) becomes a single implicit "Server 1", so old references keep working unchanged.
function decodePikaServers(reference) {
  const raw = String(reference == null ? "" : reference).trim();
  if (!raw) return [];
  if (isHttpUrl(raw) || raw.includes("$") || /^(?:pkia|pika|pikashow)[:|]/i.test(raw)) {
    const url = selectSourceUrl(raw);
    return url ? [{ id: "s1", kind: "auto", name: "Server 1", url: url }] : [];
  }
  const decoded = decodeBase64Utf8(raw);
  if (!decoded) return [];
  let parsed;
  try {
    parsed = JSON.parse(decoded);
  } catch (_) {
    return [];
  }
  const entries = parsed && Array.isArray(parsed.s) ? parsed.s : [];
  return entries
    .map((entry, index) => ({
      id: String((entry && entry.id) || "s" + (index + 1)),
      kind: String((entry && entry.k) || "").toLowerCase(),
      name: String((entry && entry.n) || "Server " + (index + 1)),
      url: String((entry && entry.u) || "").trim(),
    }))
    .filter((entry) => entry.url.length > 0);
}

// Base64 (standard or URL-safe) -> UTF-8 string. Returns "" on any failure.
function decodeBase64Utf8(value) {
  let base64 = String(value || "").replace(/-/g, "+").replace(/_/g, "/").replace(/\s+/g, "");
  const remainder = base64.length % 4;
  if (remainder === 2) base64 += "==";
  else if (remainder === 3) base64 += "=";
  else if (remainder === 1) return "";
  try {
    if (typeof atob !== "function") return "";
    const binary = atob(base64);
    try {
      return decodeURIComponent(escape(binary));
    } catch (_) {
      return binary;
    }
  } catch (_) {
    return "";
  }
}

// Accepts a single URL, a "pkia:"/"pika:" prefixed URL, or a "$"-joined already-decoded source
// list (Server1 = first entry containing "pikachu.app&?sinku", else the first entry).
function selectSourceUrl(reference) {
  let raw = String(reference == null ? "" : reference).trim();
  if (!raw) return "";
  const prefixMatch = raw.match(/^(?:pkia|pika|pikashow)[:|](.+)$/i);
  if (prefixMatch) raw = prefixMatch[1].trim();
  if (raw.includes("$")) {
    const parts = raw
      .split("$")
      .map((part) => part.trim().replace(/\n/g, ""))
      .filter((part) => part.length > 0);
    const server1 = parts.find((url) => url.includes("pikachu.app&?sinku"));
    raw = server1 || parts[0] || "";
  }
  return isHttpUrl(raw) ? raw : "";
}

// normalizePlayableUrl (files.service.ts :1106): only /play/ URLs; retarget sinku/pikachu -> allmovieland.
function normalizePlayableUrl(url) {
  const raw = String(url || "").trim();
  if (!raw || !raw.includes("/play/")) return raw;
  return raw
    .replace("d=pikachu.app&?sinku", "d=allmovielandapp.app")
    .replace("d=pikachu.app", "d=allmovielandapp.app");
}

// detectDirectVideoUrl (files.service.ts :2331): sinku or /play/ => needs resolving (false); else direct.
function detectDirectVideoUrl(url) {
  try {
    const parsed = new URL(url);
    if (url.includes("pikachu.app&?sinku")) return false;
    if (parsed.pathname.includes("/play/")) return false;
    return true;
  } catch (_) {
    return false;
  }
}

// getRequestedWithValue (files.service.ts :798).
function requestedWithFor(url) {
  return String(url || "").includes("allmovielandapp.app") ? "com.pikashow.mobile" : "com.offshore.pikachu";
}

// Playlist ".txt" URL construction (files.service.ts :3174) — 4 branches on pcData.file prefix.
function buildPlaylistUrl(fileField, currentDomain) {
  const suffix = fileField.endsWith(".txt") ? "" : ".txt";
  if (fileField.startsWith("~")) {
    return `https://${currentDomain}/playlist/${fileField.substring(1)}${suffix}`;
  }
  if (fileField.startsWith("/")) {
    return `https://${currentDomain}${fileField}${suffix}`;
  }
  if (fileField.startsWith("http://") || fileField.startsWith("https://")) {
    return fileField.endsWith(".txt") ? fileField : `${fileField}.txt`;
  }
  return `https://${currentDomain}/playlist/${fileField}${suffix}`;
}

// matchesSeriesFolderTitle (files.service.ts :1117): exact title, else first numeric group equality.
function matchesSeriesFolderTitle(item, target) {
  const normalizedTarget = String(target == null ? "" : target).trim();
  if (!normalizedTarget) return false;
  const title = String(item && item.title != null ? item.title : "").trim();
  if (!title) return false;
  if (title === normalizedTarget) return true;
  const targetMatch = normalizedTarget.match(/(\d+)/);
  const titleMatch = title.match(/(\d+)/);
  return Boolean(targetMatch && titleMatch && targetMatch[1] === titleMatch[1]);
}

// ---------------------------------------------------------------------------
// Player object extraction / lenient parse (files.service.ts :2944 / :3082)
// ---------------------------------------------------------------------------

function extractPlayerObject(html) {
  const pcMatch = html.match(/(var|let|const)?\s*p3\s*=\s*(\{[\s\S]*?\});/);
  if (pcMatch && pcMatch[2]) return pcMatch[2];
  const playerMatch = html.match(/pl\s*=\s*new\s+HDVBPlayer\s*\((\{[\s\S]*?\})\)/);
  if (playerMatch && playerMatch[1]) return playerMatch[1];
  return null;
}

function parsePlayerObject(matchedObject) {
  try {
    let jsonString = matchedObject.replace(/'/g, '"');
    jsonString = jsonString.replace(/\\\/([a-zA-Z0-9_\-]+)\\\//g, "/$1/");
    jsonString = jsonString.replace(/(\s*?\{\s*?|\s*?,\s*?)(['"])?([a-zA-Z0-9_]+)(['"])?:/g, '$1"$3":');
    jsonString = jsonString.replace(/,\s*\}/g, "}");
    jsonString = jsonString
      .replace(/undefined/g, '"undefined"')
      .replace(/NaN/g, '"NaN"')
      .replace(/Infinity/g, '"Infinity"')
      .replace(/-Infinity/g, '"-Infinity"');
    return JSON.parse(jsonString);
  } catch (_) {
    // Server falls back to eval here; the sandbox forbids Function(), so attempt a keyed extraction
    // of the two fields we actually need (file/key) directly from the raw object text.
    return extractFileAndKey(matchedObject);
  }
}

// Sandbox-safe fallback: pull "file" and "key" out of the raw player object literal.
function extractFileAndKey(rawObject) {
  const readField = (name) => {
    const pattern = new RegExp(`['"]?${name}['"]?\\s*:\\s*['"]([^'"]+)['"]`);
    const match = rawObject.match(pattern);
    return match ? match[1] : null;
  };
  const file = readField("file");
  const key = readField("key");
  if (!file || !key) return null;
  return { file: file.replace(/\\\//g, "/"), key };
}

// ---------------------------------------------------------------------------
// M3U8 resolution parsing (files.service.ts :2147 / :2045)
// ---------------------------------------------------------------------------

// parseResolutionsFromGetM3u8 (files.service.ts :2147): standard master playlist, RESOLUTION=WxH ladder.
function parseResolutionsFromGetM3u8(content, baseUrl) {
  if (!content || typeof content !== "string") return [];
  if (!content.includes("#EXTM3U") && !content.includes("#EXT-X-STREAM-INF")) return [];
  const resolutions = [];
  let baseUrlObject;
  try {
    baseUrlObject = new URL(baseUrl);
  } catch (_) {
    return [];
  }
  const baseUrlWithoutPath = `${baseUrlObject.protocol}//${baseUrlObject.host}`;
  const lines = content.split("\n").filter((line) => line.trim());
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index].trim();
    if (!line.startsWith("#EXT-X-STREAM-INF:")) continue;
    const resolutionMatch = line.match(/RESOLUTION=(\d+)x(\d+)/);
    if (!resolutionMatch || index + 1 >= lines.length) continue;
    const width = parseInt(resolutionMatch[1], 10);
    const height = parseInt(resolutionMatch[2], 10);
    const urlLine = lines[index + 1].trim();
    if (!urlLine || urlLine.startsWith("#")) continue;
    let fullUrl = urlLine;
    if (!fullUrl.startsWith("http")) {
      if (fullUrl.startsWith("/")) {
        fullUrl = baseUrlWithoutPath + fullUrl;
      } else {
        const pathParts = baseUrlObject.pathname.split("/");
        pathParts.pop();
        fullUrl = baseUrlWithoutPath + pathParts.join("/") + "/" + fullUrl;
      }
    }
    resolutions.push({ label: `${height}p`, url: fullUrl, width, height });
  }
  resolutions.sort((left, right) => right.height - left.height);
  return resolutions;
}

// parseResolutionsFromM3u8 (files.service.ts :2045): fixed 360/480/720/1080 index.m3u8 patterns.
function parseResolutionsFromM3u8(content, baseUrl) {
  if (!content || typeof content !== "string") return [];
  const resolutions = [];
  let baseUrlObject;
  try {
    baseUrlObject = new URL(baseUrl);
  } catch (_) {
    return [];
  }
  const pathParts = baseUrlObject.pathname.split("/");
  pathParts.pop();
  const basePath = pathParts.join("/") + "/";
  const baseUrlWithoutFile = `${baseUrlObject.protocol}//${baseUrlObject.host}${basePath}`;
  const resolutionMap = [
    { label: "360p", pattern: "360/index.m3u8" },
    { label: "480p", pattern: "480/index.m3u8" },
    { label: "720p", pattern: "720/index.m3u8" },
    { label: "1080p", pattern: "1080/index.m3u8" },
  ];
  const lines = content.split("\n");
  for (const { label, pattern } of resolutionMap) {
    const foundLineIndex = lines.findIndex((line) => line.includes(pattern));
    if (foundLineIndex < 0) continue;
    let width = 0;
    let height = 0;
    if (foundLineIndex > 0) {
      const streamInfoLine = lines[foundLineIndex - 1];
      if (streamInfoLine && streamInfoLine.includes("#EXT-X-STREAM-INF")) {
        const resolutionMatch = streamInfoLine.match(/RESOLUTION=(\d+)x(\d+)/);
        if (resolutionMatch) {
          width = parseInt(resolutionMatch[1], 10);
          height = parseInt(resolutionMatch[2], 10);
        }
      }
    }
    let fullUrl = lines[foundLineIndex].trim();
    if (!fullUrl.startsWith("http")) {
      if (fullUrl.startsWith("./")) fullUrl = fullUrl.substring(2);
      fullUrl = baseUrlWithoutFile + fullUrl;
    }
    resolutions.push({ label, url: fullUrl, width, height });
  }
  return resolutions;
}

async function fetchM3u8Content({ url, currentDomain, capabilities, requestTimeoutMilliseconds }) {
  let hostname = currentDomain;
  try {
    hostname = new URL(url).hostname;
  } catch (_) {
    hostname = currentDomain;
  }
  const response = await requestWithRetry({
    capabilities,
    request: {
      method: "GET",
      url,
      headers: {
        Host: hostname,
        Connection: "keep-alive",
        "sec-ch-ua-platform": '"Android"',
        "User-Agent": DEFAULT_PAGE_USER_AGENT,
        "sec-ch-ua": DEFAULT_SEC_CH_UA,
        "sec-ch-ua-mobile": "?1",
        Accept: "*/*",
        Origin: `https://${currentDomain}`,
        "X-Requested-With": "com.offshore.pikachu",
        "Sec-Fetch-Site": "cross-site",
        "Sec-Fetch-Mode": "cors",
        "Sec-Fetch-Dest": "empty",
        Referer: `https://${currentDomain}/`,
        "Accept-Encoding": "gzip, deflate, br, zstd",
        "Accept-Language": DEFAULT_ACCEPT_LANGUAGE,
      },
      response_type: "text",
      scope: "api",
    },
    timeoutMilliseconds: requestTimeoutMilliseconds,
  });
  return String(response && response.body ? response.body : "");
}

// ---------------------------------------------------------------------------
// Header builders (files.service.ts :2906 / :3224)
// ---------------------------------------------------------------------------

function pageHeaders(currentDomain, requestedWith, clientHeaders) {
  return {
    Host: currentDomain,
    Connection: "keep-alive",
    "sec-ch-ua": clientHeaders.secChUa || DEFAULT_SEC_CH_UA,
    "sec-ch-ua-mobile": clientHeaders.secChUaMobile || "?1",
    "sec-ch-ua-platform": clientHeaders.secChUaPlatform || '"Android"',
    "Upgrade-Insecure-Requests": "1",
    "User-Agent": clientHeaders.userAgent || DEFAULT_PAGE_USER_AGENT,
    Accept:
      "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8,application/signed-exchange;v=b3;q=0.7",
    "X-Requested-With": requestedWith,
    "Sec-Fetch-Site": "none",
    "Sec-Fetch-Mode": "navigate",
    "Sec-Fetch-User": "?1",
    "Sec-Fetch-Dest": "document",
    "Accept-Encoding": "gzip, deflate, br, zstd",
    "Accept-Language": clientHeaders.acceptLanguage || DEFAULT_ACCEPT_LANGUAGE,
  };
}

// secondHeaders / thirdHeaders / buildRequestHeaders share this shape (X-CSRF-TOKEN + same-origin cors POST).
function playlistHeaders(currentDomain, requestedWith, csrfToken, referer, clientHeaders) {
  return {
    Host: currentDomain,
    Connection: "keep-alive",
    "Content-Length": "0",
    "sec-ch-ua-platform": clientHeaders.secChUaPlatform || '"Android"',
    "X-CSRF-TOKEN": csrfToken || "",
    "User-Agent": clientHeaders.userAgent || DEFAULT_PAGE_USER_AGENT,
    "sec-ch-ua": clientHeaders.secChUa || DEFAULT_SEC_CH_UA,
    "Content-type": "application/x-www-form-urlencoded",
    "sec-ch-ua-mobile": clientHeaders.secChUaMobile || "?1",
    Accept: "*/*",
    Origin: `https://${currentDomain}`,
    "X-Requested-With": requestedWith,
    "Sec-Fetch-Site": "same-origin",
    "Sec-Fetch-Mode": "cors",
    "Sec-Fetch-Dest": "empty",
    Referer: referer,
    "Accept-Encoding": "gzip, deflate, br, zstd",
    "Accept-Language": clientHeaders.acceptLanguage || DEFAULT_ACCEPT_LANGUAGE,
  };
}

// The headers the app's PLAYER sends to the final CDN: getDomainRules headerStr + Referer/Origin + resolved UA.
function playbackHeaders(currentDomain, domainRules, deviceHints, clientHeaders) {
  const headers = {};
  const ruleHeaders = safeParseJsonObject(domainRules.headerStr);
  for (const key of Object.keys(ruleHeaders)) headers[key] = ruleHeaders[key];
  if (currentDomain) {
    if (!headers.Referer) headers.Referer = `https://${currentDomain}/`;
    if (!headers.Origin) headers.Origin = `https://${currentDomain}`;
  }
  const userAgent = resolveUserAgent(domainRules.uaStr, deviceHints, clientHeaders);
  if (userAgent) headers["User-Agent"] = userAgent;
  return headers;
}

// ---------------------------------------------------------------------------
// Domain rules table (port of domain-rules.config.ts) — per-CDN UA + header template.
// ---------------------------------------------------------------------------

function getDomainRules(currentDomain, playUrl) {
  const rules = getDomainRulesConfig(currentDomain, playUrl);
  let targetDomain = currentDomain;
  if (playUrl) {
    try {
      targetDomain = new URL(playUrl).hostname;
    } catch (_) {
      targetDomain = currentDomain;
    }
  }
  for (const rule of rules) {
    if (rule.domains.length === 0) continue;
    if (rule.domains.includes(targetDomain)) {
      return { uaStr: rule.userAgent, headerStr: JSON.stringify(rule.headers) };
    }
  }
  const defaultRule = rules[0];
  return { uaStr: defaultRule.userAgent, headerStr: JSON.stringify(defaultRule.headers) };
}

function getSecFetchSite(currentDomain, playUrl) {
  if (!playUrl) return "cross-site";
  try {
    const originDomain = firstTierDomain(new URL(`https://${currentDomain}`).hostname);
    const playDomain = firstTierDomain(new URL(playUrl).hostname);
    return originDomain === playDomain ? "same-site" : "cross-site";
  } catch (_) {
    return "cross-site";
  }
}

function firstTierDomain(hostname) {
  const parts = hostname.split(".");
  return parts.length >= 2 ? parts.slice(-2).join(".") : hostname;
}

function getDomainRulesConfig(currentDomain, playUrl) {
  return [
    {
      domains: [],
      userAgent: DEFAULT_PAGE_USER_AGENT,
      headers: {
        Connection: "keep-alive",
        Accept: "*/*",
        Origin: `https://${currentDomain}`,
        "Sec-Fetch-Site": getSecFetchSite(currentDomain, playUrl),
        "Sec-Fetch-Mode": "cors",
        "Sec-Fetch-Dest": "empty",
        Referer: `https://${currentDomain}/`,
        Host: `${currentDomain}`,
      },
    },
    {
      domains: [
        "mainstr.site", "www.aparat.com", "was-erkmtlkhr.herokuapp.com", "llvod.mxplay.com",
        "nocokies.site", "hunstream.hungama.com", "mainint.site", "s2.content.video.llnw.net",
        "rest-as.ott.kaltura.com", "streaming.sonyliv.com", "vuclip-a.akamaihd.net",
      ],
      userAgent: "null/<client.pika_version_name> (Linux;Android <client.Build.VERSION.RELEASE>) ExoPlayerLib/2.18.1",
      headers: { Connection: "Keep-Alive" },
    },
    {
      domains: ["thjumain.site", "drive.google.com"],
      userAgent: "Dalvik/2.1.0 (Linux; U; Android <client.Build.VERSION.RELEASE>; <client.Build.MODEL> Build/<client.Build.ID>)",
      headers: { Connection: "Keep-Alive" },
    },
    {
      domains: [
        "i-cdn-0.awsindstream.com", "streamsb.tv", "wdbad6u5mv.s3.dualstack.us-east-1.amazonaws.com",
        "ftp.drive7892-90.workers.dev", "srv82.ptvcdn.top", "photos.google.com", "srv1.ptvcdn.top",
        "buzzapi.web-development.guru", "103.115.24.6", "s9.namasha.com", "sv1.filmb.xyz",
        "onedrive.live.com", "toparina.com", "dl1.luckyboy.pw", "dw.matehosing.com", "dl3.luckyboy.pw",
        "dl4m.lavinmovie.net", "m.box.com", "s4.namasha.com", "voe.sx", "storage.googleapis.com",
        "dl.dropboxusercontent.com", "m.imdb.com", "cdn.u-cdn.top", "mkv14.cdnhdfriday.com",
        "srv90.ptvcdn.top", "do-pling-com-video.fra1.cdn.digitaloceanspaces.com", "ssd16.polosolo.net",
        "dl9.ftk.pw", "cdn9.polosolo.net", "cdn10.polosolo.net", "www.toparina.com", "archive.org",
        "ia601202.us.archive.org", "ia801202.us.archive.org", "dl2.luckyboy.pw", "bigf.bigo.sg",
        "dl4.luckyboy.pw", "dl2.jiocloud.link", "dl.jiocloud.link", "plus2.uhub.com",
        "episode.pikacdn.workers.dev", "damp-truth-7872.rayog16791.workers.dev",
      ],
      userAgent: "null/<client.pika_version_name> (Linux;Android <client.Build.VERSION.RELEASE>) ExoPlayerLib/2.18.1",
      headers: { Connection: "Keep-Alive", "Icy-MetaData": "1" },
    },
    {
      domains: [
        "dl.downlodfilm.ir", "cdn81.turkturk.net", "moviespur.pw", "d1o5oepmonzgud.cloudfront.net",
        "amzuser0828.shareink.net", "awsindatream.com", "buz.drivelicker.xyz",
      ],
      userAgent: "Dalvik/2.1.0 (Linux; U; Android <client.Build.VERSION.RELEASE>; <client.Build.MODEL> Build/<client.Build.ID>)",
      headers: { "Proxy-Connection": "Keep-Alive" },
    },
    {
      domains: ["streamtape.site"],
      userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_6) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/88.0.4324.150 Safari/537.36",
      headers: { Connection: "Keep-Alive" },
    },
    {
      domains: ["amd-cdn-1.ffb7df5a878b59e42e257c042f54bed2.com"],
      userAgent: "Dalvik/2.1.0 (Linux; U; Android <client.Build.VERSION.RELEASE>; <client.Build.MODEL> Build/<client.Build.ID>)",
      headers: { Range: "bytes=0-", Referer: `https://${currentDomain}/`, Connection: "Keep-Alive" },
    },
    {
      domains: [
        "pikatv.live", "esh-bostewsom-i-273.site", "plasti298tomoda.com",
        "ninjastream.to", "www.twitch.tv", "streamlare.com",
      ],
      userAgent: DEFAULT_PAGE_USER_AGENT,
      headers: {
        Connection: "keep-alive",
        "sec-ch-ua": DEFAULT_SEC_CH_UA,
        "sec-ch-ua-mobile": "?1",
        "sec-ch-ua-platform": '"Android"',
        "Upgrade-Insecure-Requests": "1",
        Accept:
          "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8,application/signed-exchange;v=b3;q=0.7",
        "X-Requested-With": "com.offshore.pikachu",
        "Sec-Fetch-Site": "none",
        "Sec-Fetch-Mode": "navigate",
        "Sec-Fetch-User": "?1",
        "Sec-Fetch-Dest": "document",
        "Accept-Language": "en-CA,en;q=0.9;q=0.8;q=0.7,en-US;q=0.6",
      },
    },
    {
      domains: ["send.cm"],
      userAgent: DEFAULT_PAGE_USER_AGENT,
      headers: { "User-agent": DEFAULT_PAGE_USER_AGENT, Connection: "Keep-Alive" },
    },
  ];
}

// ---------------------------------------------------------------------------
// Result assembly
// ---------------------------------------------------------------------------

function buildStreams({ playUrl, resolutions, currentDomain, headers, episode, preferredHeight }) {
  if (Array.isArray(resolutions) && resolutions.length > 0) {
    const ordered = resolutions.slice().sort(resolutionComparator(preferredHeight));
    return ordered.map((resolution, index) =>
      buildStream({
        url: resolution.url,
        index,
        label: resolution.label || (resolution.height ? `${resolution.height}p` : "Auto"),
        width: positiveIntegerOrNull(resolution.width),
        height: positiveIntegerOrNull(resolution.height),
        format: "hls",
        currentDomain,
        headers,
        episode,
      }),
    );
  }
  if (typeof playUrl === "string" && playUrl) {
    return [buildStream({ url: playUrl, index: 0, label: "Auto", width: null, height: null, currentDomain, headers, episode })];
  }
  return [];
}

function buildStream({ url, index, label, width, height, currentDomain, headers, episode, format }) {
  const isHls = url.includes(".m3u8") || url.includes("/getm3u8");
  return {
    id: `pika-${slug(currentDomain)}-${episode}-${index}`,
    url,
    type: format || (isHls ? "hls" : "video"),
    quality: label || "Auto",
    width: width || null,
    height: height || null,
    server: "bollywood",
    media_host: hostnameOf(url),
    codecs: [],
    episode: numberOrNull(episode),
    headers,
    downloadable: true,
  };
}

// Highest resolution first, or closest to the requested height when one is supplied.
function resolutionComparator(preferredHeight) {
  return (left, right) => {
    if (preferredHeight != null && left.height && right.height) {
      const proximity = Math.abs(left.height - preferredHeight) - Math.abs(right.height - preferredHeight);
      if (proximity !== 0) return proximity;
    }
    return (right.height || 0) - (left.height || 0);
  };
}

function finalResult({ startedAt, mode, title, streams, logs, raw }) {
  return {
    provider: "bollywood",
    plugin: { id: globalThis.resolverPlugin.id, version: globalThis.resolverPlugin.version },
    title,
    mode,
    durationMs: Math.max(0, Date.now() - startedAt),
    streams,
    logs: logs.slice(),
    raw,
  };
}

// The faithful picashow-api-server VideoResource shape, preserved for callers that want it.
function buildVideoResource(context) {
  const {
    sourceUrl, normalizedUrl, sourceType, host, file, key, playUrl,
    resolutions, supportedLanguages, domainRules, season, episode, languagePreference,
  } = context;
  return {
    input: {
      reference: sourceUrl,
      normalized: normalizedUrl,
      season,
      episode,
      lang: languagePreference || null,
    },
    videoResource: {
      videoUrl: normalizedUrl,
      sourceType,
      host,
      file: file || null,
      key: key || null,
      playUrl: typeof playUrl === "string" ? playUrl : null,
      resolutions: resolutions || [],
      supportedLanguages: supportedLanguages || [],
      headers: host ? { Referer: `https://${host}/`, Origin: `https://${host}` } : null,
      // uaStr/headerStr carry the raw <client.*> UA template; the app substitutes device fields.
      uaStr: domainRules.uaStr,
      headerStr: domainRules.headerStr,
    },
  };
}

// ---------------------------------------------------------------------------
// Networking
// ---------------------------------------------------------------------------

async function requestWithRetry({ capabilities, request, timeoutMilliseconds }) {
  // Server1 hosts (pikashow /play/, e.g. salku434jeb.com) stonewall the default OkHttp bridge —
  // the request is sent but never answered. Cronet uses the Chromium network stack (browser-like
  // TLS/HTTP2 fingerprint), which those hosts answer. Prefer it; fall back to the default bridge
  // when Cronet is not wired.
  const send = typeof capabilities.cronetRequest === "function"
    ? function (payload) { return capabilities.cronetRequest(payload); }
    : function (payload) { return capabilities.request(payload); };
  let lastError = null;
  for (let attemptNumber = 1; attemptNumber <= REQUEST_ATTEMPT_COUNT; attemptNumber += 1) {
    try {
      const response = await withTimeout(
        send({ ...request, timeout_milliseconds: timeoutMilliseconds }),
        timeoutMilliseconds,
      );
      if (response && response.ok === false && Number(response.status) >= 500 && attemptNumber < REQUEST_ATTEMPT_COUNT) {
        lastError = new Error(`HTTP ${response.status}`);
        await wait(capabilities, REQUEST_RETRY_DELAY_MILLISECONDS);
        continue;
      }
      const status = Number(response && response.status);
      if (status >= 400 && status < 600) {
        const error = new Error(`HTTP ${status}`);
        error.status = status;
        throw error;
      }
      return response;
    } catch (error) {
      if (error && error.status >= 400 && error.status < 500) throw error;
      lastError = error;
      if (attemptNumber < REQUEST_ATTEMPT_COUNT) {
        await wait(capabilities, REQUEST_RETRY_DELAY_MILLISECONDS);
      }
    }
  }
  throw lastError || new Error("request_failed");
}

function wait(capabilities, milliseconds) {
  return capabilities && typeof capabilities.wait === "function"
    ? capabilities.wait(milliseconds)
    : new Promise((resolve) => setTimeout(resolve, milliseconds));
}

function withTimeout(promise, milliseconds) {
  let timeoutIdentifier;
  const timeout = new Promise((_, reject) => {
    timeoutIdentifier = setTimeout(() => reject(new Error("server_timeout")), milliseconds);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timeoutIdentifier));
}

// The playlist ".txt" endpoint returns either a bare m3u8 URL string, a JSON-quoted string, or a JSON
// array (series / multi-language). Mirror the server's httpClient auto-JSON behaviour.
function parsePlaylistResponse(body) {
  const trimmed = String(body == null ? "" : body).trim();
  if (!trimmed) return "";
  const firstChar = trimmed[0];
  if (firstChar === "[" || firstChar === "{" || firstChar === '"') {
    try {
      return JSON.parse(trimmed);
    } catch (_) {
      return trimmed;
    }
  }
  return trimmed;
}

// ---------------------------------------------------------------------------
// Client / device hints
// ---------------------------------------------------------------------------

function clientHeaderHints(input) {
  const userAgent =
    typeof navigator !== "undefined" && navigator.userAgent ? String(navigator.userAgent) : null;
  const overrides = input && typeof input.client_headers === "object" ? input.client_headers : {};
  return {
    userAgent: overrides.userAgent || userAgent || null,
    secChUa: overrides.secChUa || null,
    secChUaMobile: overrides.secChUaMobile || null,
    secChUaPlatform: overrides.secChUaPlatform || null,
    acceptLanguage: overrides.acceptLanguage || null,
  };
}

function deviceTemplateHints(input) {
  const ua = typeof navigator !== "undefined" && navigator.userAgent ? String(navigator.userAgent) : "";
  const releaseMatch = ua.match(/Android\s+([\d.]+)/);
  const modelBuildMatch = ua.match(/;\s*([^;)]+?)\s+Build\/([^);\s]+)/);
  const client = input && typeof input.client === "object" ? input.client : {};
  return {
    appVersion: client.pika_version_name || client.app_version || "",
    release: client.build_version_release || (releaseMatch ? releaseMatch[1] : ""),
    model: client.build_model || (modelBuildMatch ? modelBuildMatch[1].trim() : ""),
    buildId: client.build_id || (modelBuildMatch ? modelBuildMatch[2].trim() : ""),
    userAgent: ua,
  };
}

// Fill the <client.*> UA template with device values; if placeholders remain unresolved,
// fall back to the WebView UA so the player always has a concrete User-Agent.
function resolveUserAgent(uaTemplate, deviceHints, clientHeaders) {
  let userAgent = String(uaTemplate || "")
    .replace(/<client\.pika_version_name>/g, deviceHints.appVersion || "")
    .replace(/<client\.Build\.VERSION\.RELEASE>/g, deviceHints.release || "")
    .replace(/<client\.Build\.MODEL>/g, deviceHints.model || "")
    .replace(/<client\.Build\.ID>/g, deviceHints.buildId || "");
  if (!userAgent || userAgent.includes("<client.")) {
    userAgent = clientHeaders.userAgent || deviceHints.userAgent || DEFAULT_PAGE_USER_AGENT;
  }
  return userAgent;
}

// ---------------------------------------------------------------------------
// Small utilities
// ---------------------------------------------------------------------------

function normalizeLanguage(value) {
  const text = String(value == null ? "" : value).trim().toLowerCase();
  return text || null;
}

function requestedNumberString(value, fallback) {
  const text = String(value == null ? "" : value).trim();
  return text || fallback;
}

function sourceTitle(input) {
  const candidate = input && (input.title || input.name);
  return typeof candidate === "string" ? candidate.trim().slice(0, MAXIMUM_TITLE_LENGTH) : "";
}

function isHttpUrl(value) {
  try {
    const parsed = new URL(String(value));
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch (_) {
    return false;
  }
}

function hostnameOf(value) {
  try {
    return new URL(String(value)).hostname.toLowerCase();
  } catch (_) {
    return "";
  }
}

function slug(value) {
  return String(value || "picashow").replace(/[^a-z0-9]+/gi, "-").replace(/^-+|-+$/g, "").toLowerCase() || "picashow";
}

function safeParseJsonObject(value) {
  try {
    const parsed = JSON.parse(String(value || "{}"));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch (_) {
    return {};
  }
}

function positiveIntegerOrNull(value) {
  const numberValue = Number(value);
  return Number.isInteger(numberValue) && numberValue > 0 ? numberValue : null;
}

function numberOrNull(value) {
  const numberValue = Number(value);
  return Number.isFinite(numberValue) ? numberValue : null;
}

function truncate(value, maximumLength) {
  const text = String(value == null ? "" : value);
  return text.length > maximumLength ? `${text.slice(0, maximumLength)}...` : text;
}

function configuredRequestTimeout(capabilities) {
  return (
    positiveIntegerOrNull(capabilities && capabilities.serverRequestTimeoutMilliseconds) ||
    SERVER_REQUEST_TIMEOUT_MILLISECONDS
  );
}

// The picashow-api-server fallback User-Agent / client-hint defaults (files.service.ts).
const DEFAULT_PAGE_USER_AGENT =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 13_5_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/13.1.1 Mobile/15E148 Safari/604.1";
const DEFAULT_SEC_CH_UA = '"Chromium";v="136", "Android WebView";v="136", "Not.A/Brand";v="99"';
const DEFAULT_ACCEPT_LANGUAGE = "en-CA,en;q=0.9,zh-TW;q=0.8,zh;q=0.7,en-US;q=0.6";
const MAXIMUM_TITLE_LENGTH = 256;
const SERVER_REQUEST_TIMEOUT_MILLISECONDS = 15_000;
const REQUEST_ATTEMPT_COUNT = 2;
const REQUEST_RETRY_DELAY_MILLISECONDS = 300;
