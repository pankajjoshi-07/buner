/* ReelShort resolver plugin (short-drama). Network and crypto capabilities are provided by Android.

   ReelShort (Crazy Maple Studio) serves same-origin JSON at https://www.reelshort.com/api/video/book/*.
   A "book" is a serialized drama; a "chapter" is one episode (serial_number 1..N). Free chapters
   (serial_number < paid_start) expose a full HLS quality ladder inside an AES-encrypted play_info
   blob; getChapterInfo additionally returns a single plaintext H264 720p manifest that serves as a
   fallback when the encrypted ladder cannot be decoded. Streams are plain HLS on
   v-mps.crazymaplestudios.com with no per-request CDN token. */
globalThis.resolverPlugin = {
  id: "reelshort",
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
    const bookIdentifier = normalizedBookIdentifier(input && input.ref);
    if (!bookIdentifier) {
      throw new Error("ReelShort input must be a book identifier");
    }
    const episode = positiveIntegerOrNull(input && input.episode) || 1;
    const purpose = input && input.purpose === "download" ? "download" : "playback";
    const preferredHeight = positiveIntegerOrNull(input && input.preferred_height);
    const requestTimeoutMilliseconds = configuredRequestTimeout(capabilities);

    log(`book:start id=${bookIdentifier} episode=${episode}`);
    const book = await loadBookInfo({ bookIdentifier, capabilities, requestTimeoutMilliseconds });
    const chapter = selectChapter(book, episode);
    if (!chapter) {
      throw new Error("ReelShort book is missing the requested episode");
    }
    if (book.paidStart != null && chapter.serialNumber >= book.paidStart) {
      log(`chapter:paid serial=${chapter.serialNumber} paid_start=${book.paidStart}`);
    }
    log(`chapter:ready chapter_id=${chapter.chapterIdentifier} serial=${chapter.serialNumber}`);

    let renditionResult = null;
    try {
      renditionResult = await loadEncryptedRenditions({
        bookIdentifier,
        chapter,
        capabilities,
        requestTimeoutMilliseconds,
      });
      log(`free_chapter:ready renditions=${renditionResult.sources.length}`);
    } catch (error) {
      log(`free_chapter:failed ${error && error.message ? error.message : "unknown"}`);
    }

    let durationSeconds = renditionResult ? renditionResult.durationSeconds : null;
    let streams = renditionResult
      ? buildStreamsFromRenditions(renditionResult.sources, {
          bookIdentifier,
          chapter,
          purpose,
          preferredHeight,
          durationSeconds,
        })
      : [];

    if (streams.length === 0) {
      // Fallback: getChapterInfo carries a plaintext H264 720p manifest for free chapters.
      const plaintext = await loadPlaintextChapter({
        bookIdentifier,
        chapter,
        capabilities,
        requestTimeoutMilliseconds,
      }).catch((error) => {
        log(`chapter_info:failed ${error && error.message ? error.message : "unknown"}`);
        return null;
      });
      if (plaintext && plaintext.url) {
        durationSeconds = plaintext.durationSeconds != null ? plaintext.durationSeconds : durationSeconds;
        streams = [buildPlaintextStream({ bookIdentifier, chapter, plaintext, durationSeconds })];
        log("chapter_info:fallback_stream_ready");
      }
    }

    if (streams.length === 0) {
      throw new Error(
        "ReelShort response does not contain a playable stream (the chapter may be paid or region-locked)",
      );
    }

    log(`reelshort:done streams=${streams.length}`);
    return {
      provider: "reelshort",
      plugin: {
        id: globalThis.resolverPlugin.id,
        version: globalThis.resolverPlugin.version,
      },
      title: book.title,
      mode: "reelshort_book",
      durationMs: Math.max(0, Date.now() - startedAt),
      streams,
      logs: logs.slice(),
      raw: {
        input: { reference: bookIdentifier, episode },
        book_id: bookIdentifier,
        chapter_id: chapter.chapterIdentifier,
        serial_number: chapter.serialNumber,
        total_chapters: book.total,
        paid_start: book.paidStart,
      },
    };
  },
};

async function loadBookInfo({ bookIdentifier, capabilities, requestTimeoutMilliseconds }) {
  const response = await apiGet({
    capabilities,
    path: BOOK_INFO_PATH,
    queryParameters: [["book_id", bookIdentifier]],
    requestTimeoutMilliseconds,
  });
  const data = successfulJsonData(response, "ReelShort book info");
  const rawChapters = Array.isArray(data.online_base) ? data.online_base : [];
  const chapters = rawChapters
    .map((entry) => ({
      chapterIdentifier: String(entry && entry.chapter_id || "").trim(),
      serialNumber: positiveIntegerOrNull(entry && entry.serial_number),
    }))
    .filter((entry) => entry.chapterIdentifier && entry.serialNumber != null);
  const startChapter = data.start_play && typeof data.start_play === "object"
    ? {
        chapterIdentifier: String(data.start_play.chapter_id || "").trim(),
        serialNumber: positiveIntegerOrNull(data.start_play.serial_number) || 1,
      }
    : null;
  return {
    title: boundedText(data.book_title, MAXIMUM_TITLE_LENGTH),
    total: positiveIntegerOrNull(data.total),
    paidStart: positiveIntegerOrNull(data.paid_start),
    chapters,
    startChapter,
  };
}

function selectChapter(book, episode) {
  const bySerial = book.chapters.find((entry) => entry.serialNumber === episode);
  if (bySerial) return bySerial;
  if (episode === 1 && book.startChapter && book.startChapter.chapterIdentifier) {
    return book.startChapter;
  }
  if (episode >= 1 && episode <= book.chapters.length) {
    return book.chapters[episode - 1];
  }
  return book.chapters[0] || book.startChapter || null;
}

async function loadEncryptedRenditions({
  bookIdentifier,
  chapter,
  capabilities,
  requestTimeoutMilliseconds,
}) {
  const response = await apiGet({
    capabilities,
    path: FREE_CHAPTER_PATH,
    queryParameters: [
      ["book_id", bookIdentifier],
      ["chapter_id", chapter.chapterIdentifier],
    ],
    requestTimeoutMilliseconds,
  });
  const data = successfulJsonData(response, "ReelShort free chapter");
  const encryptedPlayInfo = String(data.play_info || "").trim();
  if (!encryptedPlayInfo) {
    throw new Error("play_info_missing");
  }
  const renditions = await decodePlayInfo(encryptedPlayInfo);
  const sources = normalizedRenditions(renditions);
  if (sources.length === 0) {
    throw new Error("play_info_empty");
  }
  return {
    sources,
    durationSeconds: positiveNumberOrNull(data.duration),
  };
}

async function loadPlaintextChapter({
  bookIdentifier,
  chapter,
  capabilities,
  requestTimeoutMilliseconds,
}) {
  const response = await apiGet({
    capabilities,
    path: CHAPTER_INFO_PATH,
    queryParameters: [
      ["book_id", bookIdentifier],
      ["chapter_id", chapter.chapterIdentifier],
    ],
    requestTimeoutMilliseconds,
  });
  const data = successfulJsonData(response, "ReelShort chapter info");
  return {
    url: validMediaUrl(data.video_url),
    durationSeconds: positiveNumberOrNull(data.duration),
  };
}

// play_info transport: AES-128-CBC (PKCS7) -> base64 decode twice -> gunzip/inflate -> JSON array.
// Key/IV and the double-base64 wrapping are the ReelShort web player's own scheme, reproduced here.
async function decodePlayInfo(encryptedPlayInfo) {
  const subtle = globalThis.crypto && globalThis.crypto.subtle;
  if (!subtle) throw new Error("web_crypto_unavailable");
  const ciphertext = base64ToBytes(encryptedPlayInfo);
  if (ciphertext.length === 0 || ciphertext.length % 16 !== 0) {
    throw new Error("play_info_ciphertext_invalid");
  }
  const key = await subtle.importKey("raw", asciiBytes(PLAY_INFO_AES_KEY), "AES-CBC", false, ["decrypt"]);
  const decryptedBuffer = await subtle.decrypt(
    { name: "AES-CBC", iv: asciiBytes(PLAY_INFO_AES_IV) },
    key,
    ciphertext,
  );
  const decryptedText = new TextDecoder("utf-8").decode(new Uint8Array(decryptedBuffer)).trim();
  // The decrypted plaintext is base64 of a zlib-compressed (0x78 header) JSON rendition array.
  const compressed = base64ToBytes(decryptedText);
  const inflated = await inflateToText(compressed);
  const parsed = JSON.parse(inflated);
  if (!Array.isArray(parsed)) throw new Error("play_info_not_array");
  return parsed;
}

async function inflateToText(compressedBytes) {
  if (typeof globalThis.DecompressionStream !== "function") {
    throw new Error("decompression_unavailable");
  }
  const isGzip = compressedBytes.length > 2 &&
    compressedBytes[0] === 0x1f && compressedBytes[1] === 0x8b;
  const decompressionStream = new DecompressionStream(isGzip ? "gzip" : "deflate");
  const writer = decompressionStream.writable.getWriter();
  writer.write(compressedBytes);
  writer.close();
  const reader = decompressionStream.readable.getReader();
  const chunks = [];
  let totalLength = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    totalLength += value.length;
  }
  const output = new Uint8Array(totalLength);
  let offset = 0;
  for (const chunk of chunks) {
    output.set(chunk, offset);
    offset += chunk.length;
  }
  return new TextDecoder("utf-8").decode(output);
}

function normalizedRenditions(renditions) {
  const sources = [];
  const seenUrls = new Set();
  renditions.forEach((rendition) => {
    if (!rendition || typeof rendition !== "object") return;
    const url = validMediaUrl(rendition.PlayURL || rendition.playURL || rendition.url);
    if (!url || seenUrls.has(url)) return;
    seenUrls.add(url);
    const encode = String(rendition.Encode || rendition.encode || "").trim().toUpperCase();
    sources.push({
      url,
      mediaHost: hostnameOf(url),
      dpi: positiveIntegerOrNull(rendition.Dpi || rendition.dpi),
      bitrateBitsPerSecond: kilobitsToBitsPerSecond(rendition.Bitrate || rendition.bitrate),
      codecs: encode ? [codecTagForEncode(encode)] : [],
      isHevc: encode === "H265" || encode === "HEVC",
    });
  });
  return sources;
}

function buildStreamsFromRenditions(sources, { bookIdentifier, chapter, purpose, preferredHeight, durationSeconds }) {
  const ordered = sources.slice().sort(renditionComparator(preferredHeight));
  return ordered.map((source, index) => ({
    id: `reelshort-${bookIdentifier}-${chapter.serialNumber}-${index}`,
    url: source.url,
    type: "hls",
    quality: source.dpi == null ? "Auto" : `${source.dpi}P`,
    server: "reelshort",
    media_host: source.mediaHost,
    bitrate: source.bitrateBitsPerSecond,
    codecs: source.codecs,
    duration_seconds: roundedPositiveIntegerOrNull(durationSeconds),
    episode: chapter.serialNumber,
    headers: mediaHeaders(),
    downloadable: true,
  }));
}

function buildPlaintextStream({ bookIdentifier, chapter, plaintext, durationSeconds }) {
  return {
    id: `reelshort-${bookIdentifier}-${chapter.serialNumber}-plaintext`,
    url: plaintext.url,
    type: "hls",
    quality: "720P",
    server: "reelshort",
    media_host: hostnameOf(plaintext.url),
    bitrate: null,
    codecs: [codecTagForEncode("H264")],
    duration_seconds: roundedPositiveIntegerOrNull(durationSeconds),
    episode: chapter.serialNumber,
    headers: mediaHeaders(),
    downloadable: true,
  };
}

// H264 first for the broadest device decoder support (H265 is not universally hardware-decodable),
// then by proximity to the requested height, then by descending resolution.
function renditionComparator(preferredHeight) {
  return (left, right) => {
    const codecDifference = Number(left.isHevc) - Number(right.isHevc);
    if (codecDifference !== 0) return codecDifference;
    if (preferredHeight != null && left.dpi != null && right.dpi != null) {
      const proximityDifference = Math.abs(left.dpi - preferredHeight) -
        Math.abs(right.dpi - preferredHeight);
      if (proximityDifference !== 0) return proximityDifference;
    }
    return (right.dpi || 0) - (left.dpi || 0);
  };
}

function codecTagForEncode(encode) {
  if (encode === "H265" || encode === "HEVC") return "hevc";
  if (encode === "H264" || encode === "AVC") return "h264";
  return encode.toLowerCase();
}

async function apiGet({ capabilities, path, queryParameters, requestTimeoutMilliseconds }) {
  const url = `${REELSHORT_ORIGIN}${path}${queryString(queryParameters)}`;
  const headers = await signedApiHeaders({ queryParameters, capabilities }).catch(() => baseApiHeaders());
  return requestWithRetry({
    capabilities,
    request: {
      method: "GET",
      url,
      headers,
      response_type: "text",
      scope: "api",
    },
    timeoutMilliseconds: requestTimeoutMilliseconds,
  });
}

// The ReelShort web client HMAC-signs every call. Signing is not currently enforced for these read
// endpoints, but mirroring the client keeps requests indistinguishable from the official player and
// remains correct if enforcement is enabled. Signing failures are non-fatal (headers are omitted).
async function signedApiHeaders({ queryParameters, capabilities }) {
  const signatureParameters = {
    apiVersion: REELSHORT_API_VERSION,
    channelId: REELSHORT_WEB_CHANNEL_ID,
    clientVer: REELSHORT_CLIENT_VERSION,
    devId: deviceIdentifier(capabilities),
    lang: "en",
    ts: String(Math.floor(Date.now() / 1000)),
    uid: "0",
  };
  const signInput = { ...Object.fromEntries(queryParameters), ...signatureParameters };
  const signature = await hmacSha256Hexadecimal(REELSHORT_SIGN_SECRET, canonicalSignString(signInput));
  return {
    ...baseApiHeaders(),
    apiVersion: signatureParameters.apiVersion,
    channelId: signatureParameters.channelId,
    clientVer: signatureParameters.clientVer,
    devId: signatureParameters.devId,
    lang: signatureParameters.lang,
    ts: signatureParameters.ts,
    uid: signatureParameters.uid,
    sign: signature,
  };
}

function canonicalSignString(parameters) {
  return Object.entries(parameters)
    .map(([name, value]) => [name, value && typeof value === "object" ? JSON.stringify(value) : value])
    .filter(([, value]) => value !== "" && value !== null && value !== undefined && value !== "null")
    .map(([name, value]) => [name, String(value)])
    .sort(([leftName], [rightName]) => (leftName < rightName ? -1 : leftName > rightName ? 1 : 0))
    .map(([name, value]) => `${name}=${value}`)
    .join("&");
}

async function hmacSha256Hexadecimal(secret, message) {
  const subtle = globalThis.crypto && globalThis.crypto.subtle;
  if (!subtle) throw new Error("web_crypto_unavailable");
  const key = await subtle.importKey(
    "raw",
    asciiBytes(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = await subtle.sign("HMAC", key, new TextEncoder().encode(message));
  return [...new Uint8Array(signature)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

function deviceIdentifier(capabilities) {
  try {
    if (capabilities && typeof capabilities.readPersistentValue === "function") {
      const existing = capabilities.readPersistentValue(DEVICE_IDENTIFIER_STORAGE_KEY);
      if (existing && /^[A-Za-z0-9]{6,64}$/.test(existing)) return existing;
    }
  } catch (_) {
    // Persistent storage is optional; fall through to generation.
  }
  const generated = generatedDeviceIdentifier(capabilities);
  try {
    if (capabilities && typeof capabilities.writePersistentValue === "function") {
      capabilities.writePersistentValue(DEVICE_IDENTIFIER_STORAGE_KEY, generated);
    }
  } catch (_) {
    // Ignore write failures; a fresh identifier per resolve is acceptable.
  }
  return generated;
}

function generatedDeviceIdentifier(capabilities) {
  let randomPart = "";
  try {
    if (capabilities && typeof capabilities.secureRandomBytes === "function") {
      const encoded = String(capabilities.secureRandomBytes(9) || "");
      randomPart = encoded.replace(/[^A-Za-z0-9]/g, "").slice(0, 12);
    }
  } catch (_) {
    randomPart = "";
  }
  while (randomPart.length < 12) {
    randomPart += (Date.now() % 36).toString(36);
  }
  return `${randomPart.slice(0, 12)}${Date.now()}`;
}

function baseApiHeaders() {
  return {
    Accept: "application/json, text/plain, */*",
    Referer: `${REELSHORT_ORIGIN}/`,
    Origin: REELSHORT_ORIGIN,
    "User-Agent": userAgent(),
  };
}

function mediaHeaders() {
  return {
    Referer: `${REELSHORT_ORIGIN}/`,
    "User-Agent": userAgent(),
  };
}

function userAgent() {
  return typeof navigator === "undefined" || !navigator.userAgent
    ? DEFAULT_USER_AGENT
    : String(navigator.userAgent);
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

function successfulJsonData(response, label) {
  if (!response || response.ok !== true) {
    const status = Number(response && response.status);
    throw new Error(`${label} request failed: HTTP ${Number.isFinite(status) ? status : 0}`);
  }
  let payload;
  try {
    payload = JSON.parse(String(response.body || ""));
  } catch (_) {
    throw new Error(`${label} returned invalid JSON`);
  }
  if (!payload || typeof payload !== "object" || Number(payload.code) !== 0) {
    const message = payload && typeof payload.msg === "string" ? payload.msg : "unsuccessful response";
    throw new Error(`${label} returned an unsuccessful response: ${message}`);
  }
  const data = payload.data;
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    throw new Error(`${label} is missing a data object`);
  }
  return data;
}

function queryString(queryParameters) {
  const query = queryParameters
    .map(([name, value]) => `${encodeURIComponent(name)}=${encodeURIComponent(String(value))}`)
    .join("&");
  return query ? `?${query}` : "";
}

function normalizedBookIdentifier(value) {
  let identifier = String(value == null ? "" : value).trim();
  const prefixMatch = identifier.match(/^(?:reelshort[/:]|book[/:])(.+)$/i);
  if (prefixMatch) identifier = prefixMatch[1].trim();
  if (identifier.includes("/")) {
    const segments = identifier.split("/").filter(Boolean);
    identifier = segments[segments.length - 1] || "";
  }
  return /^[A-Za-z0-9._-]{4,80}$/.test(identifier) ? identifier : "";
}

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

function kilobitsToBitsPerSecond(value) {
  const kilobits = Number(value);
  return Number.isFinite(kilobits) && kilobits > 0 ? Math.round(kilobits * 1000) : null;
}

function base64ToBytes(value) {
  const normalized = String(value).replace(/[^A-Za-z0-9+/=]/g, "");
  const padded = normalized.replace(/=+$/, "").padEnd(4 * Math.ceil(normalized.replace(/=+$/, "").length / 4), "=");
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index) & 0xff;
  }
  return bytes;
}

function asciiBytes(value) {
  const stringValue = String(value);
  const bytes = new Uint8Array(stringValue.length);
  for (let index = 0; index < stringValue.length; index += 1) {
    bytes[index] = stringValue.charCodeAt(index) & 0xff;
  }
  return bytes;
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

function boundedText(value, maximumLength) {
  return typeof value === "string" ? value.trim().slice(0, maximumLength) : "";
}

function configuredRequestTimeout(capabilities) {
  return positiveIntegerOrNull(capabilities && capabilities.serverRequestTimeoutMilliseconds) ||
    SERVER_REQUEST_TIMEOUT_MILLISECONDS;
}

const REELSHORT_ORIGIN = "https://www.reelshort.com";
const BOOK_INFO_PATH = "/api/video/book/getBookInfo";
const FREE_CHAPTER_PATH = "/api/video/book/getFreeChapter";
const CHAPTER_INFO_PATH = "/api/video/book/getChapterInfo";
// play_info AES-128-CBC key/IV, lifted verbatim from the ReelShort web bundle (module 55598).
const PLAY_INFO_AES_KEY = "VvRSNGFynLBW7aCP";
const PLAY_INFO_AES_IV = "gLn8sxqpzyNjehDP";
// Request-signing secret from the web bundle's request interceptor (HMAC-SHA256, guest uid "0").
const REELSHORT_SIGN_SECRET = "zj8N6zKEdrK8d1MxwHSvExdgQ868q1yT";
const REELSHORT_API_VERSION = "1.0.4";
const REELSHORT_WEB_CHANNEL_ID = "WEB41001";
const REELSHORT_CLIENT_VERSION = "2.4.00";
const DEVICE_IDENTIFIER_STORAGE_KEY = "device_identifier";
const DEFAULT_USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";
const MAXIMUM_TITLE_LENGTH = 256;
const SERVER_REQUEST_TIMEOUT_MILLISECONDS = 15_000;
const API_REQUEST_ATTEMPT_COUNT = 2;
const API_REQUEST_RETRY_DELAY_MILLISECONDS = 250;
