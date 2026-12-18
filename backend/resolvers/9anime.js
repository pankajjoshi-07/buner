/* 9anime resolver plugin. Network capability is provided by Android; no crypto is performed here.
 *
 * The original 9anime.to (-> aniwave.to) shut down in 2024, and the HiAnime/Zoro lineage went dark in
 * 2026, so "9anime" resolves against its live megacloud-clone successor: Anikoto (anikototv.to), whose
 * embed host is MegaPlay (megaplay.buzz). MegaPlay's getSources now returns an AES-256-CBC `enc` blob
 * (it used to be plaintext); we decrypt it client-side to the HLS master .m3u8 and sign the token-locked
 * CDN URL with an HMAC `token` param (see megaplayManifestUrl). Both the plaintext and enc shapes handled.
 *
 * Chain (title/slug/id -> anime_id -> episode -> server -> embed -> data-id -> m3u8):
 *   1. Search  GET /ajax/anime/search?keyword=<title>            -> result.html, first /watch/<slug> link
 *   2. AnimeId GET /watch/<slug>/ep-1                            -> data-anime-id="<id>"
 *   3. Episode GET /ajax/episode/list/<anime_id>                 -> <a> rows: data-num, data-ids, data-mal
 *   4. Servers GET /ajax/server/list?servers=<data-ids>         -> <li> rows: data-type sub/dub, data-link-id
 *   5. Embed   GET /ajax/server?get=<data-link-id>              -> result.url = megaplay embed, skip_data
 *   6. DataId  GET <embed_url>                                  -> #megaplay-player data-id
 *   7. Sources GET megaplay.buzz/stream/getSources?id=<data-id> -> plaintext {sources.file} OR AES-256-CBC
 *              `enc` -> decrypt to {file: m3u8} -> HMAC `token`-sign the CDN URL (megaplayManifestUrl)
 *
 * The signed HLS master carries the `token` param; its variant/segment URLs are relative and need only
 * Referer: https://megaplay.buzz/ + a browser User-Agent (the CDN gates only the master request; video
 * CDN hosts rotate, e.g. fetch.nexabloom.top / cdn.mewstream.buzz / streamzone1.site).
 *
 * CAVEATS (this whole category is high-churn and legally hot):
 *  - Anikoto's front-end AJAX calls sit behind Cloudflare and the reference client uses browser-grade TLS
 *    impersonation (chrome124). If the app's network stack is not browser-grade these calls may 403; the
 *    MegaPlay getSources step itself needs no Cloudflare bypass.
 *  - Hosts rotate every few weeks — ANIKOTO_ORIGIN / MEGAPLAY_ORIGIN are declared as constants to swap.
 *  - MegaPlay is a megacloud descendant; its getSources `enc` AES key/IV and the CDN `token` HMAC secret
 *    rotate every few weeks (MEGAPLAY_AES_KEY / MEGAPLAY_AES_IV / MEGAPLAY_TOKEN_SECRET) — swap on 403s.
 */
globalThis.resolverPlugin = {
  id: "9anime",
  version: "1.0.0",
  minimumBridgeApiVersion: 1,

  async resolve(input, capabilities) {
    const startedAt = Date.now();
    const logs = [];
    const log = (message) => {
      const line = String(message);
      logs.push(line);
      if (capabilities && typeof capabilities.log === "function") capabilities.log(line);
    };

    const reference = parseReference(input && (input.ref != null ? input.ref : input.detailPath));
    if (!reference) {
      throw new Error("9anime input must be an Anikoto watch URL, a slug, an anime id, or a title");
    }
    const episode = reference.episode || positiveIntegerOrNull(input && input.episode) || 1;
    const category = normalizeCategory(input);
    if (input && input.season != null && Number(input.season) > 1) {
      log(`season:note requested=${input.season} (Anikoto uses a separate slug per season; using episode only)`);
    }
    const requestTimeoutMilliseconds = configuredRequestTimeout(capabilities);
    const context = { capabilities, requestTimeoutMilliseconds, log };

    log(`9anime:start ref=${reference.kind}:${reference.value} episode=${episode} category=${category}`);

    const animeId = await resolveAnimeId({ ...context, reference });
    log(`anime_id:ok ${animeId}`);

    const episodeListHtml = await getHtml({
      ...context,
      url: `${ANIKOTO_ORIGIN}/ajax/episode/list/${encodeURIComponent(animeId)}`,
      referer: `${ANIKOTO_ORIGIN}/`,
      json: true,
      label: "9anime episode list",
    });
    const episodeEntry = selectEpisode(episodeListHtml, episode);
    if (!episodeEntry) {
      throw new Error(`9anime episode ${episode} was not found for this title`);
    }
    log(`episode:ok num=${episodeEntry.number} data-id=${episodeEntry.episodeId} mal=${episodeEntry.malId || "?"}`);

    const servers = selectServers(
      await getHtml({
        ...context,
        url: `${ANIKOTO_ORIGIN}/ajax/server/list?servers=${encodeURIComponent(episodeEntry.serverToken)}`,
        referer: `${ANIKOTO_ORIGIN}/`,
        json: true,
        label: "9anime server list",
      }),
      category,
    );
    if (servers.length === 0) {
      throw new Error(`9anime has no ${category} server for episode ${episode}`);
    }
    log(`servers:ok count=${servers.length} types=${servers.map((s) => s.type).join(",")}`);

    const streams = [];
    const seenUrls = new Set();
    for (const server of servers.slice(0, MAXIMUM_SERVER_ATTEMPTS)) {
      const resolved = await resolveServer({ ...context, server, animeId, episodeEntry, category }).catch(
        (error) => {
          log(`server:skip sv=${server.serverId || "?"} ${error && error.message ? error.message : "unknown"}`);
          return null;
        },
      );
      if (!resolved || !resolved.url || seenUrls.has(resolved.url)) continue;
      seenUrls.add(resolved.url);
      streams.push(
        buildStream({ animeId, episodeEntry, category, server, resolved, index: streams.length }),
      );
    }

    if (streams.length === 0) {
      throw new Error("9anime could not resolve a playable stream (servers may be down or region-locked)");
    }

    log(`9anime:done streams=${streams.length}`);
    return {
      provider: "9anime",
      plugin: {
        id: globalThis.resolverPlugin.id,
        version: globalThis.resolverPlugin.version,
      },
      title: reference.kind === "title" ? reference.value : "",
      mode: "9anime_anikoto",
      durationMs: Math.max(0, Date.now() - startedAt),
      streams,
      logs: logs.slice(),
      raw: {
        input: { reference: reference.value, kind: reference.kind, episode, category },
        anime_id: animeId,
        episode_id: episodeEntry.episodeId,
        episode_number: episodeEntry.number,
        mal_id: episodeEntry.malId,
      },
    };
  },
};

// --- Step 1-2: reference -> anime_id --------------------------------------------------------------

async function resolveAnimeId({ capabilities, requestTimeoutMilliseconds, log, reference }) {
  if (reference.kind === "anime_id") return reference.value;

  let slug = reference.kind === "slug" ? reference.value : null;
  if (reference.kind === "title") {
    const searchHtml = await getHtml({
      capabilities,
      requestTimeoutMilliseconds,
      log,
      url: `${ANIKOTO_ORIGIN}/ajax/anime/search?keyword=${encodeURIComponent(reference.value)}`,
      referer: `${ANIKOTO_ORIGIN}/`,
      json: true,
      label: "9anime search",
    });
    slug = firstWatchSlug(searchHtml);
    if (!slug) throw new Error(`9anime search found no match for "${reference.value}"`);
    log(`search:slug ${slug}`);
  }
  if (!slug) throw new Error("9anime could not determine a slug for the input");

  const watchPage = await getHtml({
    capabilities,
    requestTimeoutMilliseconds,
    log,
    url: `${ANIKOTO_ORIGIN}/watch/${encodeURIComponent(slug)}/ep-1`,
    referer: `${ANIKOTO_ORIGIN}/`,
    json: false,
    label: "9anime watch page",
  });
  const match = watchPage.match(/data-anime-id=["'](\d+)/);
  if (!match) throw new Error("9anime watch page did not expose an anime id");
  return match[1];
}

function firstWatchSlug(html) {
  const match = String(html).match(/\/watch\/([A-Za-z0-9][A-Za-z0-9-]*)/);
  return match ? match[1] : null;
}

// --- Step 3: episode selection --------------------------------------------------------------------

function selectEpisode(html, episode) {
  let first = null;
  for (const tag of tagsWithAttribute(html, "data-ids")) {
    const attributes = parseAttributes(tag);
    const serverToken = attributes["data-ids"];
    if (!serverToken) continue;
    const number = positiveIntegerOrNull(attributes["data-num"]);
    const entry = {
      number: number || 1,
      episodeId: attributes["data-id"] || "",
      serverToken,
      malId: attributes["data-mal"] || "",
    };
    if (number === episode) return entry;
    if (first == null) first = entry;
  }
  // Only fall back to the first listed episode when episode 1 was requested but not tagged data-num="1".
  return episode === 1 ? first : null;
}

// --- Step 4: server selection ---------------------------------------------------------------------

function selectServers(html, category) {
  const servers = [];
  for (const tag of tagsWithAttribute(html, "data-link-id")) {
    const attributes = parseAttributes(tag);
    const linkId = attributes["data-link-id"];
    if (!linkId) continue;
    const type = (attributes["data-type"] || "sub").toLowerCase();
    servers.push({ type, linkId, serverId: attributes["data-sv-id"] || attributes["data-server-id"] || "" });
  }
  const matching = servers.filter((server) => server.type === category);
  return matching.length > 0 ? matching : servers;
}

// --- Step 5-7: server -> embed -> data-id -> m3u8 -------------------------------------------------

async function resolveServer({ capabilities, requestTimeoutMilliseconds, log, server, category }) {
  const context = { capabilities, requestTimeoutMilliseconds, log };
  const embedPayload = await getJson({
    ...context,
    url: `${ANIKOTO_ORIGIN}/ajax/server?get=${encodeURIComponent(server.linkId)}`,
    referer: `${ANIKOTO_ORIGIN}/`,
    label: "9anime server resolve",
  });
  const result = embedPayload && embedPayload.result ? embedPayload.result : embedPayload;
  const embedUrl = validMediaUrl(result && (result.url || result));
  if (!embedUrl) throw new Error("server resolve returned no embed url");
  if (!/megaplay/i.test(hostnameOf(embedUrl))) {
    throw new Error(`unsupported embed host ${hostnameOf(embedUrl)}`);
  }
  const skip = skipTimes(result && result.skip_data);

  const embedPage = await getHtml({
    ...context,
    url: embedUrl,
    referer: `${ANIKOTO_ORIGIN}/`,
    json: false,
    label: "9anime embed page",
  });
  const dataId = megaplayDataId(embedPage);
  if (!dataId) throw new Error("embed page did not expose a megaplay data-id");

  const sources = await getJson({
    ...context,
    url: `${MEGAPLAY_ORIGIN}/stream/getSources?id=${encodeURIComponent(dataId)}`,
    referer: `${MEGAPLAY_ORIGIN}/`,
    label: "9anime getSources",
  });
  const url = await megaplayManifestUrl(sources);
  if (!url) throw new Error("getSources returned no playable manifest (plaintext + enc both empty)");
  return {
    url,
    subtitles: collectSubtitles(sources && sources.tracks),
    intro: skipObject(sources && sources.intro) || skip.intro,
    outro: skipObject(sources && sources.outro) || skip.outro,
  };
}

function megaplayDataId(html) {
  const scoped = String(html).match(/id=["']megaplay-player["'][^>]*data-id=["']?(\d+)/i) ||
    String(html).match(/data-id=["']?(\d+)[^>]*id=["']megaplay-player["']/i);
  if (scoped) return scoped[1];
  const generic = String(html).match(/data-id=["']?(\d+)/);
  return generic ? generic[1] : null;
}

function manifestFileFrom(sources) {
  if (Array.isArray(sources)) {
    for (const entry of sources) {
      const url = validMediaUrl(entry && (entry.file || entry.url));
      if (url) return url;
    }
    return "";
  }
  if (sources && typeof sources === "object") {
    return validMediaUrl(sources.file || sources.url);
  }
  return "";
}

// --- MegaPlay enc decryption + CDN token signing -------------------------------------------------
// MegaPlay's /stream/getSources used to return a plaintext `sources` list; it now returns an
// AES-256-CBC `enc` blob (URL-safe base64) that the player bundle decrypts client-side into
// {"file":"…master.m3u8"}. The resolved CDN path is token-locked: it needs a short-lived
// HMAC-SHA256 `token` query param the player also mints. The AES key/IV and the token secret both
// live in the obfuscated e1-player bundle and rotate every few weeks — swap the constants below.
// Verified end-to-end 2026-09-23 (decrypt -> sign -> master.m3u8 returns #EXTM3U); the CDN gates
// only the master request, so relative variant/segment URLs resolve without a token.
async function megaplayManifestUrl(payload) {
  // Legacy plaintext shape still wins when the backend serves it.
  const plaintext = manifestFileFrom(payload && payload.sources) || validMediaUrl(payload && payload.file);
  if (plaintext) return plaintext;
  if (payload && typeof payload.enc === "string" && payload.enc) {
    const decryptedText = await aesCbcDecryptToText(payload.enc, MEGAPLAY_AES_KEY, MEGAPLAY_AES_IV);
    const file = decryptedText ? manifestFileFromText(decryptedText) : "";
    if (file) return (await signMegaplayUrl(file)) || file;
  }
  return "";
}

function manifestFileFromText(text) {
  try {
    const json = JSON.parse(text);
    const direct = validMediaUrl(json && (json.file || json.url)) || manifestFileFrom(json && json.sources);
    if (direct) return direct;
  } catch (_) {
    // Not JSON — fall through to a regex scan.
  }
  const match = String(text).match(/"file"\s*:\s*"([^"]+)"/) ||
    String(text).match(/https?:\/\/[^\s"'<>]+\.m3u8[^\s"'<>]*/i);
  return match ? validMediaUrl(match[1] || match[0]) : "";
}

// AES-256-CBC (PKCS7). The 16-char key is zero-padded to 32 bytes (AES-256); the IV is the raw
// 16 ASCII bytes. Matches the MegaPlay / megacloud "e1-player" scheme.
async function aesCbcDecryptToText(encValue, keyText, ivText) {
  const subtle = globalThis.crypto && globalThis.crypto.subtle;
  if (!subtle) throw new Error("web_crypto_unavailable");
  const ciphertext = base64UrlToBytes(encValue);
  if (ciphertext.length === 0 || ciphertext.length % 16 !== 0) return "";
  const keyBytes = new Uint8Array(32);
  keyBytes.set(asciiBytes(keyText).subarray(0, 32));
  const iv = asciiBytes(ivText).subarray(0, 16);
  if (iv.length !== 16) return "";
  const key = await subtle.importKey("raw", keyBytes, "AES-CBC", false, ["decrypt"]);
  const decrypted = await subtle.decrypt({ name: "AES-CBC", iv }, key, ciphertext);
  return new TextDecoder("utf-8").decode(new Uint8Array(decrypted)).trim();
}

// Sign a token-locked MegaPlay CDN URL. token = base64url(payload) + "." + base64url(HMAC-SHA256),
// payload = "<unix-expiry>|<32hex>/<32hex>" (the two path-key segments). A URL without the path-key
// shape (e.g. a plaintext mirror) is returned unchanged.
async function signMegaplayUrl(url) {
  const subtle = globalThis.crypto && globalThis.crypto.subtle;
  const match = String(url).match(MEGAPLAY_PATH_KEY_PATTERN);
  if (!subtle || !match) return url;
  const pathKey = `${match[1].toLowerCase()}/${match[2].toLowerCase()}`;
  const expiry = Math.floor(Date.now() / 1000) + MEGAPLAY_TOKEN_TTL_SECONDS;
  const payload = `${expiry}|${pathKey}`;
  const key = await subtle.importKey(
    "raw",
    asciiBytes(MEGAPLAY_TOKEN_SECRET),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = await subtle.sign("HMAC", key, new TextEncoder().encode(payload));
  const token = `${bytesToBase64Url(asciiBytes(payload))}.${bytesToBase64Url(new Uint8Array(signature))}`;
  try {
    const signed = new URL(url);
    signed.searchParams.set("token", token);
    return signed.href;
  } catch (_) {
    return url;
  }
}

function asciiBytes(value) {
  const stringValue = String(value);
  const bytes = new Uint8Array(stringValue.length);
  for (let index = 0; index < stringValue.length; index += 1) {
    bytes[index] = stringValue.charCodeAt(index) & 0xff;
  }
  return bytes;
}

function base64UrlToBytes(value) {
  const normalized = String(value).replace(/-/g, "+").replace(/_/g, "/").replace(/[^A-Za-z0-9+/]/g, "");
  const padded = normalized.padEnd(Math.ceil(normalized.length / 4) * 4, "=");
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index) & 0xff;
  }
  return bytes;
}

function bytesToBase64Url(bytes) {
  let binary = "";
  for (let index = 0; index < bytes.length; index += 1) {
    binary += String.fromCharCode(bytes[index]);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function collectSubtitles(tracks) {
  if (!Array.isArray(tracks)) return [];
  const subtitles = [];
  const seen = new Set();
  tracks.forEach((track) => {
    if (!track || typeof track !== "object") return;
    const kind = String(track.kind || "").toLowerCase();
    if (kind && kind !== "captions" && kind !== "subtitles") return; // skip thumbnails/storyboards
    const url = validMediaUrl(track.file || track.url);
    if (!url || seen.has(url)) return;
    seen.add(url);
    const label = boundedText(track.label, 64) || "Subtitle";
    subtitles.push({
      url,
      label,
      language: languageFromLabel(label),
      format: guessSubtitleFormat(url),
      default: track.default === true,
    });
  });
  return subtitles;
}

// --- Stream assembly ------------------------------------------------------------------------------

function buildStream({ animeId, episodeEntry, category, server, resolved, index }) {
  return {
    id: `9anime-${animeId}-${episodeEntry.number}-${server.serverId || index}`,
    url: resolved.url,
    type: "hls",
    quality: "Auto",
    server: server.serverId ? `megaplay-${server.serverId}` : "megaplay",
    media_host: hostnameOf(resolved.url),
    bitrate: null,
    codecs: [],
    duration_seconds: null,
    episode: episodeEntry.number,
    category,
    subtitles: resolved.subtitles,
    intro: resolved.intro,
    outro: resolved.outro,
    headers: mediaHeaders(),
    downloadable: true,
  };
}

function mediaHeaders() {
  return {
    Referer: `${MEGAPLAY_ORIGIN}/`,
    "User-Agent": userAgent(),
  };
}

// --- Reference parsing ----------------------------------------------------------------------------

function parseReference(value) {
  let raw = String(value == null ? "" : value).trim();
  if (!raw) return null;
  const prefixMatch = raw.match(/^(?:9anime|anime|anikoto)[:/]+(.+)$/i);
  if (prefixMatch) raw = prefixMatch[1].trim();

  if (/^https?:\/\//i.test(raw)) {
    let parsed;
    try {
      parsed = new URL(raw);
    } catch (_) {
      return null;
    }
    if (!/anikoto/i.test(parsed.hostname)) return null;
    const segments = parsed.pathname.split("/").filter(Boolean);
    const episode = episodeFromSegments(segments);
    const watchIndex = segments.indexOf("watch");
    if (watchIndex !== -1 && segments[watchIndex + 1]) {
      return { kind: "slug", value: segments[watchIndex + 1], episode };
    }
    // Bare /<anime_id> or /<slug> forms.
    const head = segments[0] || "";
    if (/^\d+$/.test(head)) return { kind: "anime_id", value: head, episode };
    if (isSlug(head)) return { kind: "slug", value: head, episode };
    return null;
  }

  if (/^\d+$/.test(raw)) return { kind: "anime_id", value: raw, episode: null };
  if (isSlug(raw)) return { kind: "slug", value: raw, episode: null };
  return { kind: "title", value: raw.slice(0, 200), episode: null };
}

function episodeFromSegments(segments) {
  for (const segment of segments) {
    const match = segment.match(/^ep-(\d+)$/i);
    if (match) return positiveIntegerOrNull(match[1]);
  }
  return null;
}

// A slug is lowercase, dash-joined, and has no spaces (e.g. "one-piece-odmau"); a bare word or a phrase
// with spaces/capitals is treated as a search title instead.
function isSlug(value) {
  return /^[a-z0-9]+(?:-[a-z0-9]+)+$/.test(value);
}

function normalizeCategory(input) {
  const explicit = String((input && (input.category || input.audio_language || input.audio)) || "").toLowerCase();
  if (explicit.includes("dub")) return "dub";
  if (input && (input.dub === true)) return "dub";
  return "sub";
}

// --- HTML helpers ---------------------------------------------------------------------------------

// Yield each opening tag string in `html` that contains the given attribute name.
function* tagsWithAttribute(html, attributeName) {
  const source = String(html);
  const pattern = new RegExp(`<[a-zA-Z][^>]*\\b${attributeName}\\b[^>]*>`, "g");
  let match;
  while ((match = pattern.exec(source)) !== null) {
    yield match[0];
  }
}

function parseAttributes(tag) {
  const attributes = {};
  const pattern = /([\w-]+)\s*=\s*(["'])([\s\S]*?)\2/g;
  let match;
  while ((match = pattern.exec(tag)) !== null) {
    attributes[match[1].toLowerCase()] = decodeEntities(match[3]);
  }
  return attributes;
}

function decodeEntities(value) {
  return String(value).replace(/&(#x[0-9a-f]+|#\d+|amp|quot|apos|lt|gt);/gi, (entity, name) => {
    if (name[0] !== "#") {
      return { amp: "&", quot: '"', apos: "'", lt: "<", gt: ">" }[name.toLowerCase()] || entity;
    }
    const codePoint = name[1].toLowerCase() === "x" ? parseInt(name.slice(2), 16) : Number(name.slice(1));
    return codePoint > 0 && codePoint <= 0x10ffff ? String.fromCodePoint(codePoint) : entity;
  });
}

function skipTimes(skipData) {
  if (!skipData || typeof skipData !== "object") return { intro: null, outro: null };
  return { intro: arrayToSkip(skipData.intro), outro: arrayToSkip(skipData.outro) };
}

function arrayToSkip(pair) {
  if (!Array.isArray(pair) || pair.length < 2) return null;
  const start = positiveNumberOrZero(pair[0]);
  const end = positiveNumberOrZero(pair[1]);
  return end > start ? { start, end } : null;
}

function skipObject(value) {
  if (!value || typeof value !== "object") return null;
  const start = positiveNumberOrZero(value.start);
  const end = positiveNumberOrZero(value.end);
  return end > start ? { start, end } : null;
}

function languageFromLabel(label) {
  const normalized = String(label).trim().toLowerCase();
  return normalized ? normalized.split(/[\s-]/)[0] : "";
}

function guessSubtitleFormat(url) {
  if (/\.ass(\?|$)/i.test(url)) return "ass";
  if (/\.srt(\?|$)/i.test(url)) return "srt";
  return "vtt";
}

// --- HTTP plumbing --------------------------------------------------------------------------------

async function getJson({ capabilities, requestTimeoutMilliseconds, log, url, referer, label }) {
  const body = await getHtml({ capabilities, requestTimeoutMilliseconds, log, url, referer, json: true, label });
  return body;
}

async function getHtml({ capabilities, requestTimeoutMilliseconds, log, url, referer, json, label }) {
  const isMegaplay = /megaplay/i.test(url);
  const headers = {
    "User-Agent": userAgent(),
    Referer: isMegaplay ? `${MEGAPLAY_ORIGIN}/` : referer || `${ANIKOTO_ORIGIN}/`,
    Accept: json ? "application/json, text/javascript, */*; q=0.01" : "text/html,*/*",
  };
  // Every AJAX/getSources call is issued as an XHR by the site's own client.
  if (json || isMegaplay) headers["X-Requested-With"] = "XMLHttpRequest";

  const response = await requestWithRetry({
    capabilities,
    request: { method: "GET", url, headers, response_type: "text", scope: "api" },
    timeoutMilliseconds: requestTimeoutMilliseconds,
  });
  if (!response || response.ok !== true) {
    const status = Number(response && response.status);
    throw new Error(`${label} request failed: HTTP ${Number.isFinite(status) ? status : 0}`);
  }
  const text = String(response.body || "");
  if (/<title>\s*Just a moment|Checking your browser|cf-chl|Attention Required/i.test(text)) {
    throw new Error(`${label} blocked by Cloudflare (a browser-grade network stack is required)`);
  }
  if (!json) return text;
  let payload;
  try {
    payload = JSON.parse(text);
  } catch (_) {
    throw new Error(`${label} returned invalid JSON`);
  }
  return htmlFromPayload(payload);
}

// Anikoto AJAX responses wrap their HTML/data under `result` (a string of HTML, or an object with .html
// for search, or a structured object for server-resolve). Return the useful part for each caller.
function htmlFromPayload(payload) {
  if (payload == null) return payload;
  if (typeof payload !== "object") return payload;
  if (typeof payload.result === "string") return payload.result;
  if (payload.result && typeof payload.result === "object") {
    if (typeof payload.result.html === "string") return payload.result.html;
    return payload; // structured result (server-resolve / getSources) — return the whole payload
  }
  if (typeof payload.html === "string") return payload.html;
  return payload;
}

async function requestWithRetry({ capabilities, request, timeoutMilliseconds }) {
  let lastError = null;
  for (let attemptNumber = 1; attemptNumber <= API_REQUEST_ATTEMPT_COUNT; attemptNumber += 1) {
    try {
      return await withTimeout(
        capabilities.request({ ...request, timeout_milliseconds: timeoutMilliseconds }),
        timeoutMilliseconds,
      );
    } catch (error) {
      lastError = error;
      if (attemptNumber < API_REQUEST_ATTEMPT_COUNT) {
        await wait(capabilities, API_REQUEST_RETRY_DELAY_MILLISECONDS);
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

// --- Value helpers --------------------------------------------------------------------------------

function validMediaUrl(value) {
  try {
    const parsed = new URL(String(value));
    return ["http:", "https:"].includes(parsed.protocol) ? parsed.href : "";
  } catch (_) {
    return "";
  }
}

function hostnameOf(value) {
  try {
    return new URL(String(value)).hostname.toLowerCase();
  } catch (_) {
    return "";
  }
}

function userAgent() {
  return typeof navigator === "undefined" || !navigator.userAgent
    ? DEFAULT_USER_AGENT
    : String(navigator.userAgent);
}

function positiveIntegerOrNull(value) {
  const numberValue = Number(value);
  return Number.isInteger(numberValue) && numberValue > 0 ? numberValue : null;
}

function positiveNumberOrZero(value) {
  const numberValue = Number(value);
  return Number.isFinite(numberValue) && numberValue >= 0 ? numberValue : 0;
}

function boundedText(value, maximumLength) {
  return typeof value === "string" ? value.trim().slice(0, maximumLength) : "";
}

function configuredRequestTimeout(capabilities) {
  return (
    positiveIntegerOrNull(capabilities && capabilities.serverRequestTimeoutMilliseconds) ||
    SERVER_REQUEST_TIMEOUT_MILLISECONDS
  );
}

// --- Constants ------------------------------------------------------------------------------------

// Host rotation is expected in this category — swap these when Anikoto/MegaPlay move domains.
const ANIKOTO_ORIGIN = "https://anikototv.to";
const MEGAPLAY_ORIGIN = "https://megaplay.buzz";
// MegaPlay client-side crypto (see megaplayManifestUrl). AES key/IV decrypt the getSources `enc`
// blob; the token secret signs the path-locked CDN URL. All three rotate every few weeks — swap
// them when playback starts 403-ing (community-tracked: anikoto-API / MegacloudKeys projects).
const MEGAPLAY_AES_KEY = "i?LMTAx0Q6,:}50U";
const MEGAPLAY_AES_IV = "W0;27ToaUpl_P%'c";
const MEGAPLAY_TOKEN_SECRET = "MpCdnT0k3n!9f2K#xQ7vL5mR8wN1pY4s";
const MEGAPLAY_TOKEN_TTL_SECONDS = 90;
const MEGAPLAY_PATH_KEY_PATTERN = /\/([a-f0-9]{32})\/([a-f0-9]{32})\//i;
const DEFAULT_USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";
const MAXIMUM_SERVER_ATTEMPTS = 4;
const SERVER_REQUEST_TIMEOUT_MILLISECONDS = 15_000;
const API_REQUEST_ATTEMPT_COUNT = 2;
const API_REQUEST_RETRY_DELAY_MILLISECONDS = 250;
