/* MovieBox ShortTV resolver (short-drama). Self-contained: signing/runtime helpers are
   extracted verbatim from moviebox.js. Raw network transport is provided by Android bridges. */
(function installMovieBoxShortTvResolver() {
  "use strict";

  // Reports as "moviebox" so the resolved streams keep the MovieBox resolverProvider identity
  // (playback data-source config + ResolverPlaybackMapper are provider-coupled). The dedicated
  // script is selected by the loader (moviebox_shorttv bundle), not by this reported id.
  const PLUGIN_IDENTIFIER = "moviebox_shorttv";
  const PLUGIN_VERSION = "1.0.1";
  const PLAY_INFO_VERSION_ONE_VERSION_FOUR_ENABLED = false;
  const PLAY_INFO_VERSION_ONE_ENABLED = true;
  const RESOURCE_VERSION_ONE_VERSION_FOUR_ENABLED = false;
  const RESOURCE_VERSION_ONE_ENABLED = true;
  const PLAY_INFO_VERSION_TWO_ENABLED = false;
  const H5_FALLBACK_ENABLED = false;
  const SESSION_BOOTSTRAP_PATH = "/wefeed-mobile-bff/tab-operating";
  const PLAY_INFO_VERSION_ONE_PATH = "/wefeed-mobile-bff/subject-api/play-info";
  const RESOURCE_VERSION_ONE_PATH =
    "/wefeed-mobile-bff/subject-api/resource";
  const PLAY_INFO_VERSION_TWO_PATH = "/wefeed-mobile-bff/subject-api/play-info/v2";
  const APPLICATION_JSON = "application/json";
  const AUTHORIZED_MEDIA_HOST = "sacdn.hakunaymatata.com";
  const PLACEHOLDER_MEDIA_HOST = "macdn.aoneroom.com";
  const SHORT_TV_LIST_PATH = "/wefeed-mobile-bff/shorts/mini-list";
  const SHORT_TV_HOST = "moviebox.ph";
  const SHORT_TV_PAGER_MODE = "1";
  const SHORT_TV_SUBJECT_TYPE = 7;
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
  const VERSION_ONE_PACKAGE_NAME = "com.community.oneroom";
  const VERSION_ONE_VERSION_NAME = "3.0.15.0513.03";
  const VERSION_ONE_VERSION_CODE = 50_020_104;
  const VERSION_ONE_INSTALL_CHANNEL = "ps";
  const VERSION_ONE_INSTALL_STORE = "ps";
  const VERSION_ONE_USER_AGENT = "okhttp/4.12.0";
  const VERSION_ONE_BASE_URL = "https://api6.aoneroom.com";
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
  const RESOURCE_VERSION_ONE_VERSION_NAME = "3.0.15.0513.03";
  const RESOURCE_VERSION_ONE_VERSION_CODE = 50_020_104;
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
  let versionOneAuthorizationToken = "";
  let resourceVersionOneAuthorizationToken = "";
  let scriptAdvertisingIdentifier = "";
  let scriptResourceVersionOneAdvertisingIdentifier = "";



  async function resolveShortTvEpisode(input, capabilities, log) {
    const subjectIdentifier = String(input && input.ref || "").trim();
    if (!subjectIdentifier) {
      throw new Error("MovieBox short TV input must be a subject identifier");
    }
    const episode = positiveInteger(input && input.episode) || 1;
    const runtimeConfiguration = validatedRuntimeConfiguration(capabilities);
    const token = runtimeConfiguration.authorizationToken || "";

    const response = await signedGet(
      runtimeConfiguration,
      capabilities,
      SHORT_TV_LIST_PATH,
      [
        ["subjectId", subjectIdentifier],
        ["startPosition", String(episode)],
        ["endPosition", String(episode)],
        ["pagerMode", SHORT_TV_PAGER_MODE],
        ["host", SHORT_TV_HOST],
      ],
      APPLICATION_JSON,
      token,
    );
    const listData =
      successfulJsonResponse(response, "MovieBox short TV list").data || {};
    const items = Array.isArray(listData.items) ? listData.items : [];
    const info = listData.info || {};
    const item =
      items.find((candidate) => positiveInteger(candidate && candidate.ep) === episode) ||
      items[0];
    if (!item) {
      throw new Error("MovieBox short TV response is missing the requested episode");
    }
    const media = (item && item.video) || {};
    const addresses = Array.isArray(media.addressList) && media.addressList.length
      ? media.addressList
      : (media.videoAddress ? [media.videoAddress] : []);
    const streams = [];
    for (let index = 0; index < addresses.length; index++) {
      const address = addresses[index];
      const url = String(address && address.url || "").trim();
      if (!url) continue;
      let type = shortTvStreamType(url);
      if (type === "hls") {
        // Some MovieBox shorts serve a single raw MPEG-TS file behind a .m3u8
        // name; reclassify those so the client plays them progressively instead
        // of feeding them to the HLS playlist parser.
        type = await classifyHlsOrTransportStream(url, capabilities, log);
        if (type === null) continue;
      }
      streams.push({
        id: `moviebox-shorttv-${subjectIdentifier}-${episode}-${index}`,
        url,
        type,
        quality: shortTvQualityLabel(address),
        duration_seconds: positiveInteger(address && address.duration),
        episode,
        downloadable: true,
      });
    }
    if (streams.length === 0) {
      throw new Error(
        "MovieBox short TV response does not contain a playable stream",
      );
    }
    log(`short_tv:done streams=${streams.length}`);
    return {
      provider: PLUGIN_IDENTIFIER,
      plugin: { id: PLUGIN_IDENTIFIER, version: PLUGIN_VERSION },
      title: boundedText(info.title, MAXIMUM_TITLE_LENGTH),
      mode: "moviebox_shorttv",
      streams,
    };
  }

  function shortTvStreamType(url) {
    const lowered = String(url || "").toLowerCase();
    if (lowered.indexOf(".m3u8") !== -1) return "hls";
    if (lowered.indexOf(".mpd") !== -1) return "dash";
    return "mp4";
  }

  // Distinguishes a real HLS playlist from a raw MPEG-TS file served behind a
  // .m3u8 name. Peeks the first bytes over a tiny Range request: a playlist
  // begins with '#EXTM3U' (0x23), a transport stream begins with the 0x47 sync
  // byte. Returns "mp2t" for the latter so the client plays it progressively;
  // Explicit HTTP errors reject the address; inconclusive format detection keeps "hls".
  async function classifyHlsOrTransportStream(url, capabilities, log) {
    const BASE64_ALPHABET =
      "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    try {
      const response = await capabilities.request({
        url,
        method: "GET",
        headers: { Range: "bytes=0-15" },
        response_type: "base64",
      });
      const status = Number(response && response.status);
      if (status >= 400 && status < 600) {
        log(`short_tv:media_rejected http=${status}`);
        return null;
      }
      if (!response || response.ok === false) return "hls";
      const encoded = String(response.body || "");
      if (encoded.length < 2) return "hls";
      const highBits = BASE64_ALPHABET.indexOf(encoded.charAt(0));
      const lowBits = BASE64_ALPHABET.indexOf(encoded.charAt(1));
      if (highBits < 0 || lowBits < 0) return "hls";
      const firstByte = ((highBits << 2) | (lowBits >> 4)) & 0xff;
      if (firstByte === 0x47) {
        if (typeof log === "function") log("short_tv:transport_stream_detected");
        return "mp2t";
      }
      return "hls";
    } catch (error) {
      return "hls";
    }
  }

  function shortTvQualityLabel(address) {
    const height = positiveInteger(address && address.height);
    if (height !== null) return `${height}P`;
    const resolution = String(address && address.resolution || "").trim();
    return resolution || "Auto";
  }

  async function signedGet(
    runtimeConfiguration,
    capabilities,
    requestPath,
    queryParameters,
    acceptHeaderValue,
    token,
    requestProfile = null,
  ) {
    const timestampMilliseconds = Date.now();
    const requestSignature = gatewaySignature(
      runtimeConfiguration.gatewaySecretBytes,
      requestPath,
      queryParameters,
      acceptHeaderValue || "",
      timestampMilliseconds,
    );
    const headers = {
      "User-Agent": runtimeConfiguration.userAgent,
      "X-Play-Mode": "2",
      "X-Family-Mode": "0",
      "X-Idle-Data": "1",
      "X-Client-Info": runtimeConfiguration.clientInformation,
      "X-Client-Status": requestProfile && requestProfile.clientStatus || "1",
      "x-tr-signature": `${timestampMilliseconds}|2|${requestSignature}`,
    };
    if (!requestProfile || requestProfile.includeContentHeaders !== false) {
      headers["X-Content-Mode"] = "0";
      headers["X-Child-UID"] = "";
    }
    if (acceptHeaderValue !== null) {
      headers.Accept = acceptHeaderValue;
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
      timeout_milliseconds: REQUEST_TIMEOUT_MILLISECONDS,
    };
    return capabilities.request(request);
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

  function positiveInteger(value) {
    const numberValue = Number(value);
    return Number.isSafeInteger(numberValue) && numberValue > 0
      ? numberValue
      : null;
  }

  function boundedText(value, maximumLength) {
    return typeof value === "string"
      ? value.trim().slice(0, maximumLength)
      : "";
  }

  function safeLogger(capabilities) {
    return (message) => {
      if (capabilities && typeof capabilities.log === "function") {
        capabilities.log(String(message).slice(0, 256));
      }
    };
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
  ) {
    const canonicalQuery = queryParameters
      .slice()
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
      "",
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

  globalThis.resolverPlugin = {
    id: PLUGIN_IDENTIFIER,
    version: PLUGIN_VERSION,
    minimumBridgeApiVersion: 1,
    async resolve(input, capabilities) {
      return await resolveShortTvEpisode(input, capabilities, safeLogger(capabilities));
    },
  };
})();
