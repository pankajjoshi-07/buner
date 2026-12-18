/* AnimePahe CH resolver. Public page/player contract observed 2026-09-10.
 * /series/{slug}/ -> exact episode link -> Blogger / OK.ru / FlixCloud / MegaPlay / Vkspeed / Vidmoly.
 * FlixCloud requires the native scoped playlist/segment decoder capability.
 * Each series URL represents one season. Old UUID-site URLs need new source mappings.
 * Reads HTML attributes, JSON and packed string data; never executes downloaded JavaScript.
 */
(() => {
  'use strict';
  const provider = 'animepahe';
  const version = '2.1.8';
  const episodeHandoffKey = `animepahe:episode-handoff:${version}`;
  const episodeHandoffLifetimeMilliseconds = 30000;
  const maximumEpisodeHandoffCharacters = 200000;
  const serverNames = { blogger: 'Blogger', okru: 'OK.ru', flixcloud: 'FlixCloud', megaplay: 'MegaPlay', vkspeed: 'Vkspeed', vidmoly: 'Vidmoly' };
  const origin = 'https://animepahe.ch';
  const bloggerEndpoint = 'https://www.blogger.com/_/BloggerVideoPlayerUi/data/batchexecute?rpcids=WcwnYd';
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

  function siteAddress(value) {
    let address;
    try { address = new URL(String(value || '').trim(), origin); }
    catch (_) { throw new Error('Use an HTTPS AnimePahe CH series or episode URL'); }
    if (address.origin !== origin || address.username || address.password || address.search || address.hash) {
      throw new Error('Use an HTTPS AnimePahe CH series or episode URL; old UUID-site sources must be remapped');
    }
    return address;
  }

  function inputReference(input) {
    const address = siteAddress(input.detailPath || input.ref);
    const isSeries = /^\/series\/[^/]+\/$/.test(address.pathname);
    const episodeMatch = address.pathname.match(/^\/[^/]+-episode-(\d+)-english-(?:subbed|dubbed)\/$/);
    if (!isSeries && !episodeMatch) throw new Error('Use /series/{slug}/ or an AnimePahe episode URL');
    if (input.season != null && Number(input.season) !== 0 && Number(input.season) !== 1) {
      throw new Error('AnimePahe seasons have separate series URLs; leave Season empty or use 1');
    }
    const episode = input.episode == null || input.episode === ''
      ? (episodeMatch ? Number(episodeMatch[1]) : 1) : Number(input.episode);
    if (!Number.isSafeInteger(episode) || episode < 1) throw new Error('Episode must be a positive integer');
    if (episodeMatch && Number(episodeMatch[1]) !== episode) {
      throw new Error('Episode does not match the direct episode URL; use the series URL to switch episodes');
    }
    return { url: address.href, isSeries, episode };
  }

  async function request(capabilities, url, referer, stage, deadline, options = {}) {
    const remaining = deadline - Date.now();
    if (remaining <= 0) throw new Error(`AnimePahe ${stage}: resolution timed out`);
    if (typeof capabilities.log === 'function') capabilities.log(`AnimePahe CH: ${stage}`);
    const { retryTransportErrors = !options.method || options.method === 'GET', ...requestOptions } = options;
    let response;
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        response = await capabilities.request({
          method: 'GET', url, response_type: 'text', ...requestOptions,
          headers: { ...(referer ? { Referer: referer } : {}), 'User-Agent': userAgent, ...options.headers },
          timeout_milliseconds: Math.min(15000, deadline - Date.now()),
        });
        break;
      } catch (error) {
        // Existing bridge reports transport failures as Error messages; do not retry HTTP or cancellation.
        const transientFailure = /^Network\(reason=(?:timeout|connection closed), failureType=INPUT_OUTPUT\)$/.test(error?.message || '');
        if (attempt !== 0 || !retryTransportErrors || !transientFailure || deadline - Date.now() < 2000) throw error;
        if (typeof capabilities.log === 'function') capabilities.log(`AnimePahe CH: retrying ${stage} after transport failure`);
      }
    }
    if (!response || response.status < 200 || response.status >= 300 || !response.status) {
      throw new Error(`AnimePahe ${stage}: HTTP ${response?.status || 0}`);
    }
    if (options.response_type !== 'base64' &&
        /<title>\s*Just a moment|Checking your browser|cf-chl-widget/i.test(String(response.body))) {
      throw new Error(`Website verification required at AnimePahe ${stage}`);
    }
    return String(response.body || '');
  }

  function findEpisode(html, episode) {
    const directory = html.match(/<div\b[^>]*class\s*=\s*(["'])[^"']*\beplister\b[^"']*\1[^>]*>[\s\S]*?<ul\b[^>]*>([\s\S]*?)<\/ul>/i)?.[2];
    if (!directory) throw new Error('AnimePahe series has no episode directory');
    for (const link of directory.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi)) {
      const number = link[2].match(/class\s*=\s*(["'])epl-num\1[^>]*>\s*(\d+)\s*</i)?.[2];
      if (Number(number) !== episode) continue;
      const address = attributes(link[1]).href;
      const reference = inputReference({ ref: address, episode });
      if (reference.isSeries) throw new Error('AnimePahe directory contains an invalid episode URL');
      return reference.url;
    }
    throw new Error(`Episode ${episode} was not found on this AnimePahe series page`);
  }

  function episodePlayers(html) {
    const fragments = [];
    const embedded = html.match(/<div\b[^>]*id\s*=\s*(["'])pembed\1[^>]*>([\s\S]*?)<\/div>/i)?.[2];
    if (embedded) fragments.push(embedded);
    for (const tag of html.matchAll(/<span\b[^>]*>/gi)) {
      const values = attributes(tag[0]);
      if (!/(?:^|\s)gov-the-embed(?:\s|$)/.test(values.class || '')) continue;
      const encoded = values.onclick?.match(/putMi\(this,\s*'([a-z0-9+/=]+)'\)/i)?.[1];
      if (!encoded || encoded.length > 16000) continue;
      try { fragments.push(atob(encoded)); } catch (_) { /* Ignore a malformed alternate frame. */ }
    }
    const players = new Map();
    for (const fragment of fragments) {
      for (const tag of fragment.matchAll(/<iframe\b[^>]*>/gi)) {
        try {
          const address = new URL(attributes(tag[0]).src, origin);
          if (address.protocol !== 'https:' || address.username || address.password || address.port || address.hash) continue;
          let server = '';
          let token = '';
          if (address.hostname === 'www.blogger.com' && address.pathname === '/video.g') {
            token = address.searchParams.get('token');
            if (token && /^[a-z0-9_-]+$/i.test(token) && token.length <= 2048) server = 'blogger';
          } else if (address.hostname === 'ok.ru' && /^\/videoembed\/\d+\/?$/.test(address.pathname)) server = 'okru';
          else if (address.hostname === 'flixcloud.cc' && /^\/e\/[a-z0-9]+\/?$/i.test(address.pathname)) server = 'flixcloud';
          else if (address.hostname === 'megaplay.buzz' && /^\/stream\/(?:(?:mal|ani)\/\d+\/\d+|s-2\/\d+)\/(?:sub|dub)\/?$/.test(address.pathname)) server = 'megaplay';
          else if (address.hostname === 'vkspeed.com' && /^\/embed-[a-z0-9]{12}\.html$/.test(address.pathname) && !address.search) server = 'vkspeed';
          else if (address.hostname === 'vidmoly.biz' && /^\/embed-[a-z0-9]{12}\.html$/.test(address.pathname) && !address.search) server = 'vidmoly';
          if (!server) continue;
          const identity = server + ':' + (token || address.href);
          if (!players.has(identity)) players.set(identity, { url: address.href, token, server });
        } catch (_) { /* Ignore unsupported embeds and advertising. */ }
      }
    }
    return Array.from(players.values()).slice(0, 8);
  }

  function bloggerSources(body) {
    if (body.length > 2000000) throw new Error('Blogger player response is too large');
    // batchexecute uses an XSSI prefix followed by JSON frames, optionally prefixed with lengths.
    let response;
    for (const line of body.replace(/^\)\]\}'\s*/, '').split('\n')) {
      if (!line.trim().startsWith('[')) continue;
      let frame;
      try { frame = JSON.parse(line); } catch (_) { throw new Error('Blogger returned invalid player JSON'); }
      const record = Array.isArray(frame) && frame.find(entry => Array.isArray(entry) && entry[0] === 'wrb.fr' && entry[1] === 'WcwnYd');
      if (record) {
        try { response = JSON.parse(record[2]); } catch (_) { throw new Error('Blogger returned invalid playback JSON'); }
        break;
      }
    }
    if (!Array.isArray(response) || response[0] !== 1 || !Array.isArray(response[2])) {
      throw new Error('Blogger video is unavailable or returned invalid playback data');
    }
    const heights = { 18: 360, 22: 720, 37: 1080 };
    const sources = new Map();
    for (const entry of response[2]) {
      if (!Array.isArray(entry) || !Array.isArray(entry[1]) || typeof entry[0] !== 'string') continue;
      const format = entry[1][0];
      if (!heights[format]) continue;
      try {
        const address = new URL(entry[0]);
        if (address.protocol !== 'https:' || !address.hostname.endsWith('.googlevideo.com') ||
            address.username || address.password || address.port || address.pathname !== '/videoplayback' ||
            address.searchParams.get('mime') !== 'video/mp4' || address.searchParams.get('itag') !== String(format)) continue;
        sources.set(address.href, { url: address.href, height: heights[format], format });
      } catch (_) { /* Only complete, known MP4 formats are supported. */ }
    }
    if (!sources.size) throw new Error('Blogger did not return a supported MP4 source');
    return Array.from(sources.values());
  }

  function okruSources(html, player, includeHls) {
    if (html.length > 2000000) throw new Error('OK.ru player response is too large');
    const heights = { mobile: 144, lowest: 240, low: 360, sd: 480, hd: 720, full: 1080 };
    for (const attribute of html.matchAll(/\bdata-options\s*=\s*(["'])([\s\S]*?)\1/gi)) {
      let metadata;
      try {
        const options = JSON.parse(decodeEntities(attribute[2]));
        metadata = options?.flashvars?.metadata;
        if (typeof metadata === 'string') metadata = JSON.parse(metadata);
      } catch (_) { continue; }
      const identifier = metadata?.movie?.id;
      if (identifier != null && String(identifier) !== new URL(player.url).pathname.split('/')[2]) continue;
      const sources = [];
      if (includeHls && typeof metadata?.hlsManifestUrl === 'string') {
        try {
          const address = new URL(metadata.hlsManifestUrl);
          if (address.protocol === 'https:' && !address.username && !address.password && !address.port && !address.hash &&
              (address.hostname.endsWith('.vkuser.net') || address.hostname.endsWith('.okcdn.ru'))) {
            sources.push({ url: address.href, height: 0, format: 'hls', type: 'hls' });
          }
        } catch (_) { /* Missing or malformed HLS leaves the advertised MP4 fallback. */ }
      }
      for (const video of Array.isArray(metadata?.videos) ? metadata.videos : []) {
        if (!video || video.disallowed === true || !heights[video.name] || typeof video.url !== 'string') continue;
        try {
          const address = new URL(video.url);
          if (address.protocol !== 'https:' || address.username || address.password || address.port ||
              !(address.hostname.endsWith('.vkuser.net') || address.hostname.endsWith('.okcdn.ru'))) continue;
          sources.push({ url: address.href, height: heights[video.name], format: video.name, type: 'mp4' });
        } catch (_) { /* Ignore invalid media addresses. */ }
      }
      if (sources.length) return sources;
    }
    throw new Error('OK.ru did not return supported MP4 playback data');
  }


// Public FlixCloud embed protocol observed 2026-09-10. No remote script/WASM execution.
async function resolveFlixCloudHtml(html, embedUrl, requestText) {
 const base64Bytes=value=>Uint8Array.from(atob(value),character=>character.charCodeAt(0));
 const hexBytes=value=>Uint8Array.from(value.match(/../g),byte=>parseInt(byte,16));
 const equalBytes=(left,right)=>left.length===right.length&&left.every((value,index)=>value===right[index]);
 const encoder=new TextEncoder(),decoder=new TextDecoder();
 const hashHex=async value=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',typeof value==='string'?encoder.encode(value):value)),byte=>byte.toString(16).padStart(2,'0')).join('');
 if(typeof html!=='string'||html.length>512000)throw Error('FlixCloud HTML too large');
function stringField(text,name) {
 const key=name.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
 const expression=new RegExp('(?:[,{]|\\s)(?:"'+key+'"|'+key+')\\s*:\\s*("(?:[^"\\\\]|\\\\.)*")');
 const result=expression.exec(text);
 if(!result) throw Error('Missing string field '+name);
 return JSON.parse(result[1]);
}
function readVariableLengthInteger(bytes, state, signed=false) {
 let value=0, shift=0, byte=0;
 do { if (state.offset>=bytes.length || shift>=35) throw Error('Invalid WASM integer'); byte=bytes[state.offset++];value|=(byte&127)<<shift;shift+=7; } while(byte&128);
 if(signed && shift<32 && (byte&64))value|=(-1<<shift);
 return signed?value:(value>>>0);
}
function arithmeticProgram(base64) {
 const bytes=base64Bytes(base64);
 if(bytes.length>4096 || !equalBytes(bytes.subarray(0,8),hexBytes('0061736d01000000')))throw Error('Unsupported WASM header');
 const state={offset:8};let body=null;
 while(state.offset<bytes.length){
  const section=bytes[state.offset++],size=readVariableLengthInteger(bytes,state),end=state.offset+size;
  if(end>bytes.length)throw Error('Invalid WASM section');
  if(section===10){
   const count=readVariableLengthInteger(bytes,state); if(count!==3)throw Error('Unsupported function count');
   for(let index=0;index<count;index++){
    const length=readVariableLengthInteger(bytes,state),functionEnd=state.offset+length;
    if(functionEnd>end)throw Error('Invalid WASM function');
    if(index===1)body=bytes.subarray(state.offset,functionEnd);
    state.offset=functionEnd;
   }
   if(state.offset!==end)throw Error('Invalid WASM section end');
  }
  state.offset=end;
 }
 const prefix=hexBytes('01037f4100210503400240200520044f0d00200020056a2d0000200120056a2d000073200220056a2d0000732106');
 const suffix=hexBytes('200320056a20063a0000200541016a21050c010b0b0b');
 if(!body||!equalBytes(body.subarray(0,prefix.length),prefix)||!equalBytes(body.subarray(-suffix.length),suffix))throw Error('Unsupported WASM transformation');
 const middle=body.subarray(prefix.length,body.length-suffix.length),cursor={offset:0},instructions=[];
 while(cursor.offset<middle.length){
  const opcode=middle[cursor.offset++];let operand=null;
  if([0x20,0x21,0x23,0x41].includes(opcode))operand=readVariableLengthInteger(middle,cursor,opcode===0x41);
  else if(![0x6a,0x6b,0x6c,0x71,0x72,0x73,0x74,0x76].includes(opcode))throw Error('Unsupported arithmetic opcode '+opcode);
  if(opcode===0x20&&![5,6,7].includes(operand)||opcode===0x21&&![6,7].includes(operand)||opcode===0x23&&operand!==0)throw Error('Unsupported arithmetic local');
  instructions.push([opcode,operand]);if(instructions.length>100)throw Error('WASM arithmetic too large');
 }
 return (value,index,seedNumber)=>{
  const locals={5:index,6:value,7:0},stack=[];
  for(const [opcode,operand] of instructions){
   if(opcode===0x20)stack.push(locals[operand]);
   else if(opcode===0x21){if(!stack.length)throw Error('Arithmetic underflow');locals[operand]=stack.pop();}
   else if(opcode===0x23)stack.push(seedNumber|0);
   else if(opcode===0x41)stack.push(operand);
   else {if(stack.length<2)throw Error('Arithmetic underflow'); const right=stack.pop(),left=stack.pop();
    stack.push(({106:()=>left+right,107:()=>left-right,108:()=>Math.imul(left,right),113:()=>left&right,114:()=>left|right,115:()=>left^right,116:()=>left<<(right&31),118:()=>left>>>(right&31)})[opcode]()|0);
   }
   if(stack.length>16)throw Error('Arithmetic stack too large');
  }
  if(stack.length)throw Error('Arithmetic result incomplete');
  return locals[6]&255;
 };
}

 const seed=stringField(html,'obfuscation_seed');
 if(!/^[a-f0-9]{16}$/.test(seed))throw Error('Invalid FlixCloud seed');
 let first=seed;for(let index=0;index<3;index++)first=await hashHex(first+index);
 let second=first;for(let index=0;index<3;index++)second=await hashHex(second+index);
 const token=stringField(html,first.slice(48,64)+'_'+first.slice(56,64));
 if(!/^[a-f0-9]{24}$/.test(token))throw Error('Invalid FlixCloud token');
 const firstFragment=base64Bytes(stringField(html,'kf_'+first.slice(8,16)));
 const secondFragment=base64Bytes(stringField(html,second.slice(0,16)+'_'+second.slice(16,24)));
 const initializationVector=base64Bytes(stringField(html,'ivf_'+first.slice(16,24)));
 const webAssemblyPayload=stringField(html,'w_payload');
 const transform=arithmeticProgram(webAssemblyPayload);
 const tokenUrl=new URL('/api/m3u8/'+token,embedUrl).href;
 const response=JSON.parse(await requestText(tokenUrl,{Referer:embedUrl}));
 const thirdText=response[(await hashHex(token+'key')).slice(0,10)];
 const cipherText=response[(await hashHex(token+'vid')).slice(0,10)];
 if(typeof thirdText!=='string'||typeof cipherText!=='string'||cipherText.length>16000)throw Error('Invalid FlixCloud token response');
 const thirdFragment=base64Bytes(thirdText),cipher=base64Bytes(cipherText);
 if([firstFragment,secondFragment,thirdFragment].some(fragment=>fragment.length!==32)||initializationVector.length!==16)throw Error('Invalid FlixCloud key length');
 const seedNumber=parseInt(seed.slice(0,8),16);
 const combined=firstFragment.map((value,index)=>transform(value^secondFragment[index]^thirdFragment[index],index,seedNumber));
 const imported=await crypto.subtle.importKey('raw',combined,{name:'PBKDF2'},false,['deriveBits']);
 const derived=new Uint8Array(await crypto.subtle.deriveBits({name:'PBKDF2',salt:encoder.encode(seed),iterations:1000,hash:'SHA-256'},imported,256));
 for(let index=0;index<derived.length;index++)derived[index]^=seed.charCodeAt(index%seed.length);
 const finalKey=await crypto.subtle.importKey('raw',hexBytes(await hashHex(derived)),{name:'AES-CBC'},false,['decrypt']);
 const url=decoder.decode(await crypto.subtle.decrypt({name:'AES-CBC',iv:initializationVector},finalKey,cipher));
 const parsedUrl=new URL(url);
 if(parsedUrl.protocol!=='https:'||parsedUrl.username||parsedUrl.password||parsedUrl.port||!/(^|\.)flixcloud\.cc$/.test(parsedUrl.hostname)||!parsedUrl.pathname.endsWith('.m3u8'))throw Error('Unsupported FlixCloud media URL');
 const bytes=base64Bytes(webAssemblyPayload),marker=hexBytes('0b47010041d00f0b40');
 const dataOffset=bytes.length-64-marker.length;
 if(!equalBytes(bytes.subarray(dataOffset,dataOffset+marker.length),marker))throw Error('Unsupported FlixCloud playlist key');
 const data=bytes.subarray(dataOffset+marker.length);
 const playlistKey=data.subarray(0,32).map((value,index)=>value^data[index+32]);
 return {url,playlistKey:Array.from(playlistKey),segmentKey:[157,42,241,71,179,142,92,112,166,25,228,59,216,98,15,197],headers:{Referer:new URL(embedUrl).origin+'/',Origin:new URL(embedUrl).origin}};
}
function decodeFlixCloudPlaylist(text,key) {
 if(text.startsWith('#EXTM3U'))return text;
 const bytes=Uint8Array.from(atob(text.trim()),(character,index)=>character.charCodeAt(0)^key[index%key.length]);
 const result=new TextDecoder().decode(bytes);
 if(!result.startsWith('#EXTM3U'))throw Error('Invalid FlixCloud playlist');
 return result;
}

  async function megaPlaySources(html, player, capabilities, deadline) {
    const errorCode = html.match(/Error Code:\s*(?:<[^>]*>)*\s*(\d+)/i)?.[1];
    if (errorCode) throw new Error(`MegaPlay upstream file is unavailable: ${errorCode}`);
    const playerAttributes = Array.from(html.matchAll(/<div\b[^>]*>/gi), tag => attributes(tag[0]))
      .find(values => values.id === 'megaplay-player');
    const identifier = playerAttributes?.['data-id'];
    if (!/^\d{1,20}$/.test(identifier || '')) throw new Error('MegaPlay player is missing its episode identifier');
    const body = await request(capabilities, `https://megaplay.buzz/stream/getSources?id=${identifier}&s=bcdn`,
      player.url, 'MegaPlay player data', deadline, {
        headers: { 'X-Requested-With': 'XMLHttpRequest' },
      });
    let data;
    try { data = JSON.parse(body); } catch (_) { throw new Error('MegaPlay returned invalid JSON'); }
    let source = data?.sources;
    if (data && Object.hasOwn(data, 'enc')) {
      try {
        if (typeof data.enc !== 'string' || !/^[a-z0-9_-]{22,16384}$/i.test(data.enc)) {
          throw new Error('Invalid encrypted source encoding');
        }
        const encoded = data.enc.replace(/-/g, '+').replace(/_/g, '/');
        const bytes = Uint8Array.from(atob(encoded + '='.repeat((4 - encoded.length % 4) % 4)), character => character.charCodeAt(0));
        if (!bytes.length || bytes.length % 16 !== 0) throw new Error('Invalid encrypted source length');
        // Public MegaPlay newclient transport constants; AES-256 key is zero-padded UTF-8.
        const encoder = new TextEncoder();
        const keyBytes = new Uint8Array(32);
        keyBytes.set(encoder.encode('i?LMTAx0Q6,:}50U'));
        const key = await crypto.subtle.importKey('raw', keyBytes, { name: 'AES-CBC' }, false, ['decrypt']);
        const decoded = await crypto.subtle.decrypt({ name: 'AES-CBC', iv: encoder.encode("W0;27ToaUpl_P%'c") }, key, bytes);
        source = JSON.parse(new TextDecoder().decode(decoded));
      } catch (_) { throw new Error('MegaPlay returned invalid encrypted playback data'); }
    }
    let address;
    try { address = new URL(source?.file); } catch (_) { throw new Error('MegaPlay returned invalid playback data'); }
    if (address.protocol !== 'https:' || address.username || address.password || address.port ||
        !['ncdn.imgnex.top', 'cdn.imgnex.top'].includes(address.hostname) ||
        !/^\/anime\/[a-z0-9]+\/[a-z0-9]+\/[^/]+\.m3u8$/i.test(address.pathname)) {
      throw new Error('MegaPlay returned an unsupported media URL');
    }
    return [{ url: address.href, type: 'hls', height: 0, format: 'master', headers: { Referer: 'https://megaplay.buzz/' } }];
  }

  function vkspeedSources(html) {
    if (html.length > 2000000) throw new Error('Vkspeed player response is too large');
    // Read the observed base-36 dictionary format as data. Never evaluate its JavaScript.
    const packed = /eval\(function\(p,a,c,k,e,d\)\{[\s\S]{0,1000}?\}\('((?:\\.|[^'\\])*)',36,(\d{1,4}),'((?:\\.|[^'\\])*)'\.split\('\|'\)\)\)/g;
    const decodeLiteral = value => value.replace(/\\([\s\S])/g, (_, character) => {
      if (!"\\'\"/".includes(character)) throw new Error('Vkspeed returned an unsupported string escape');
      return character;
    });
    for (const match of html.matchAll(packed)) {
      if (match[1].length > 100000 || match[3].length > 100000 || Number(match[2]) > 4096) {
        throw new Error('Vkspeed packed player is too large');
      }
      const dictionary = decodeLiteral(match[3]).split('|');
      if (dictionary.length !== Number(match[2])) throw new Error('Vkspeed returned an invalid dictionary');
      const payload = decodeLiteral(match[1]);
      let decodedLength = payload.length;
      const decoded = payload.replace(/\b[0-9a-z]+\b/g, token => {
        const replacement = dictionary[parseInt(token, 36)] || token;
        decodedLength += replacement.length - token.length;
        if (decodedLength > 500000) throw new Error('Vkspeed decoded player is too large');
        return replacement;
      });
      const sourceList = decoded.match(/jwplayer\(["']vplayer["']\)\.setup\(\{\s*sources:\[([^\]]{1,16000})\]/)?.[1];
      if (!sourceList) continue;
      const sources = [];
      for (const entry of sourceList.matchAll(/\{([^{}]+)\}/g)) {
        const file = entry[1].match(/\bfile:\s*"([^"\\]+)"/)?.[1];
        const label = entry[1].match(/\blabel:\s*"(\d{3,4})p"/)?.[1];
        let address;
        try { address = new URL(file); } catch (_) { throw new Error('Vkspeed returned invalid playback data'); }
        if (address.protocol !== 'https:' || address.username || address.password || address.port || address.search || address.hash ||
            address.hostname !== 'sto.vkcdn5.com' || !/^\/[a-z0-9]{32,256}\/v\.mp4$/.test(address.pathname)) {
          throw new Error('Vkspeed returned an unsupported media URL');
        }
        if (!sources.some(source => source.url === address.href)) {
          sources.push({ url: address.href, type: 'mp4', height: Number(label) || 0, format: label || 'mp4' });
        }
      }
      if (sources.length) return sources.slice(0, 8);
    }
    throw new Error('Vkspeed player has no supported video source');
  }

  function vidmolySources(html, player) {
    if (html.length > 2000000) throw new Error('Vidmoly player response is too large');
    // Only the observed main player's literal source list is read; ignore page scripts and ads.
    if (!/\bvar\s+player\s*=\s*jwplayer\(["']vplayer["']\)/.test(html)) {
      throw new Error('Vidmoly main player was not found');
    }
    const sourceList = html.match(/\bplayer\.setup\(\{\s*sources:\s*\[([^\]]{1,16000})\]/)?.[1];
    const file = sourceList?.match(/\bfile:\s*(["'])([^"'\\]+)\1/)?.[2];
    let address;
    try { address = new URL(decodeEntities(file || '')); } catch (_) { throw new Error('Vidmoly returned invalid playback data'); }
    const identifier = new URL(player.url).pathname.slice('/embed-'.length, -'.html'.length);
    if (address.protocol !== 'https:' || address.username || address.password || address.port || address.hash ||
        !/^box-\d+-r\d+\.vmeas\.cloud$/.test(address.hostname) ||
        !new RegExp(`^/hls2/\\d+/\\d+/${identifier}_[a-z,]+\\.urlset/master\\.m3u8$`).test(address.pathname)) {
      throw new Error('Vidmoly returned an unsupported media URL');
    }
    return [{ url: address.href, type: 'hls', height: 0, format: 'master', headers: { Referer: player.url } }];
  }

  function clearEpisodeHandoff(capabilities) {
    if (typeof capabilities.writePersistentValue === 'function') {
      capabilities.writePersistentValue(episodeHandoffKey, '');
    }
  }

  function saveEpisodeHandoff(context, capabilities, previousServer) {
    if (!context.players.length || typeof capabilities.writePersistentValue !== 'function') return;
    const serialized = JSON.stringify({
      storedAtMilliseconds: context.storedAtMilliseconds, userAgent, previousServer,
      referenceUrl: context.reference.url, episode: context.reference.episode,
      episodeUrl: context.episodeUrl, html: context.html,
    });
    if (serialized.length <= maximumEpisodeHandoffCharacters) {
      capabilities.writePersistentValue(episodeHandoffKey, serialized);
    }
  }

  function takeEpisodeHandoff(input, capabilities) {
    // Consume before resolution. A selected attempt can return this public page
    // for a different server, without extending its original freshness window.
    // Only the public episode page is reused. Player APIs, media URLs and probes stay fresh.
    if (typeof capabilities.readPersistentValue !== 'function' ||
        typeof capabilities.writePersistentValue !== 'function') return null;
    try {
      const serialized = capabilities.readPersistentValue(episodeHandoffKey);
      clearEpisodeHandoff(capabilities);
      if (input.purpose === 'download' || typeof serialized !== 'string' ||
          !serialized || serialized.length > maximumEpisodeHandoffCharacters) return null;
      const saved = JSON.parse(serialized);
      const reference = inputReference(input);
      const selectedServer = String(input.selected_server || '').trim();
      if (saved.previousServer !== undefined &&
          (!Object.hasOwn(serverNames, saved.previousServer) || !selectedServer ||
            selectedServer === saved.previousServer)) return null;
      const age = Date.now() - saved.storedAtMilliseconds;
      if (!Number.isFinite(saved.storedAtMilliseconds) || age < 0 ||
          age >= episodeHandoffLifetimeMilliseconds || saved.userAgent !== userAgent ||
          saved.referenceUrl !== reference.url || saved.episode !== reference.episode ||
          typeof saved.html !== 'string' || typeof saved.episodeUrl !== 'string') return null;
      const episodeReference = inputReference({ ref: saved.episodeUrl, episode: reference.episode });
      if (episodeReference.isSeries) return null;
      const players = episodePlayers(saved.html);
      if (!players.length) return null;
      if (typeof capabilities.log === 'function') capabilities.log('AnimePahe CH: reusing discovered episode page');
      return { reference, episodeUrl: episodeReference.url, html: saved.html, players,
        storedAtMilliseconds: saved.storedAtMilliseconds };
    } catch (_) { return null; } // Optional storage must never prevent a fresh resolution.
  }

  async function episodeContext(input, capabilities, deadline) {
    const reference = inputReference(input);
    const episodeUrl = reference.isSeries ? findEpisode(
      await request(capabilities, reference.url, origin + '/', 'series page', deadline), reference.episode,
    ) : reference.url;
    const html = await request(capabilities, episodeUrl, reference.url, 'episode page', deadline);
    const players = episodePlayers(html);
    return { reference, episodeUrl, html, players, storedAtMilliseconds: Date.now() };
  }

  globalThis.resolverPlugin = {
    id: provider, version, minimumBridgeApiVersion: 6,
    async listServers(input, capabilities) {
      try { clearEpisodeHandoff(capabilities); } catch (_) { /* Optional storage. */ }
      const context = await episodeContext(input || {}, capabilities, Date.now() + 42000);
      if (input?.purpose !== 'download') {
        try { saveEpisodeHandoff(context, capabilities); } catch (_) { /* Optional storage. */ }
      }
      return { provider, servers: Array.from(new Set(context.players.map(player => player.server)))
        .map(server => ({ id: server, display_name: serverNames[server] })) };
    },
    async resolve(input, capabilities) {
      input = input || {};
      inputReference(input);
      const selectedServer = String(input.selected_server || '').trim();
      const excludedServers = input.excluded_servers || [];
      if (selectedServer && (!Object.hasOwn(serverNames, selectedServer) || excludedServers.includes(selectedServer))) {
        throw new Error('AnimePahe selected server is unavailable or excluded');
      }
      if (Object.keys(serverNames).every(server => excludedServers.includes(server))) throw new Error('All AnimePahe servers are excluded');
      const deadline = Date.now() + 42000;
      const context = takeEpisodeHandoff(input, capabilities) ||
        await episodeContext(input, capabilities, deadline);
      const { reference, episodeUrl, html, players: availablePlayers } = context;
      if (!availablePlayers.length) throw new Error('AnimePahe episode page has no supported player');
      const players = availablePlayers.filter(player =>
        (!selectedServer || player.server === selectedServer) && !excludedServers.includes(player.server));
      if (!players.length) throw new Error('AnimePahe selected server is not available on this episode or is excluded');
      const title = decodeEntities(html.match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i)?.[1] || '')
        .replace(/<[^>]*>/g, '').trim();
      const streams = [];
      const failures = [];
      // Keep public discovery after a failed server so another server can reuse it.
      // Same-server retries still consume and refresh it; the original expiry is retained.
      if (selectedServer && input.purpose !== 'download') {
        try { saveEpisodeHandoff(context, capabilities, selectedServer); } catch (_) { /* Optional storage. */ }
      }
      const preferredHeight = Number(input.preferred_height) || 720;
      const result = () => ({ provider, plugin: { id: provider, version }, title,
        streams: [...streams].sort((first, second) =>
          Math.abs((parseInt(first.quality, 10) || preferredHeight) - preferredHeight) -
          Math.abs((parseInt(second.quality, 10) || preferredHeight) - preferredHeight) ||
          (parseInt(first.quality, 10) || 0) - (parseInt(second.quality, 10) || 0)),
        raw: { play_url: episodeUrl, player_urls: players.map(player => player.url),
          failures: failures.map(failure => ({ server: failure.server, message: failure.error.message })) },
      });
      const recordFailure = (player, error) => {
        if (/HTTP (?:404|410)\b/.test(error.message)) {
          try { clearEpisodeHandoff(capabilities); } catch (_) { /* Refresh removed content next time. */ }
        }
        failures.push({ server: player.server, error });
        if (typeof capabilities.log === 'function') capabilities.log(`AnimePahe ${serverNames[player.server]}: ${error.message}`);
      };
      await Promise.all(players.map(async (player, playerIndex) => {
        try {
          let sources;
          if (player.server === 'flixcloud' && capabilities.bridgeCapabilities?.flixCloudMediaDecoding !== true) {
            throw new Error('FlixCloud media decoding requires an updated client');
          }
          if (player.server === 'blogger') {
            const payload = JSON.stringify([[['WcwnYd', JSON.stringify([player.token, null, false]), null, 'generic']]]);
            const body = await request(capabilities, bloggerEndpoint, player.url, 'Blogger player data', deadline, {
              method: 'POST', contentType: 'application/x-www-form-urlencoded',
              headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
              body: new URLSearchParams({ 'f.req': payload }).toString(),
            });
            sources = bloggerSources(body).map(source => ({ ...source, type: 'mp4' }));
          } else {
            // Vkspeed permits direct navigation but rejects third-party Referer headers.
            const playerHtml = await request(capabilities, player.url, player.server === 'vkspeed' ? null : episodeUrl,
              `${serverNames[player.server]} player`, deadline);
            if (player.server === 'okru') sources = okruSources(playerHtml, player, input.purpose !== 'download');
            else if (player.server === 'vkspeed') sources = vkspeedSources(playerHtml);
            else if (player.server === 'vidmoly') sources = vidmolySources(playerHtml, player);
            else if (player.server === 'megaplay') {
              sources = await megaPlaySources(playerHtml, player, capabilities, deadline);
            } else {
              const resolved = await resolveFlixCloudHtml(playerHtml, player.url,
                (address, headers) => request(capabilities, address, player.url, 'FlixCloud player data', deadline, { headers, retryTransportErrors: false }));
              sources = [{ url: resolved.url, type: 'hls', format: 'master', height: 0,
                playlistKey: resolved.playlistKey, headers: { ...resolved.headers,
                  'X-Animepahe-Flixcloud-Playlist-Key': btoa(String.fromCharCode(...resolved.playlistKey)) },
              }];
            }
          }
          sources = sources.filter(source => !(input.excluded_media_hosts || []).includes(new URL(source.url).hostname));
          if (!sources.length) throw new Error(`AnimePahe ${serverNames[player.server]} media hosts are excluded`);
          // Playback validates the nearest quality first; download validates every source.
          sources.sort((first, second) => Math.abs((first.height || preferredHeight) - preferredHeight) -
            Math.abs((second.height || preferredHeight) - preferredHeight) || (first.height || 0) - (second.height || 0));
          const playback = input.purpose !== 'download';
          const streamForSource = source => ({ id: `${player.server}-${source.format}-${playerIndex}`, url: source.url,
            type: source.type, quality: source.height ? `${source.height}p` : 'auto', server: player.server,
            media_host: new URL(source.url).hostname,
            headers: { Referer: player.url, 'User-Agent': userAgent, ...source.headers }, downloadable: true,
            season: 1, episode: reference.episode,
          });
          let nextSourceIndex = 0;
          await Promise.all(Array.from({ length: playback ? 1 : Math.min(3, sources.length) }, async () => {
            while (nextSourceIndex < sources.length) {
              const source = sources[nextSourceIndex++];
              try {
                if (streams.some(stream => stream.server === player.server && stream.url === source.url)) continue;
                if (source.type === 'hls') {
                  const probeHeaders = Object.fromEntries(Object.entries(source.headers || {})
                    .filter(([name]) => name !== 'X-Animepahe-Flixcloud-Playlist-Key'));
                  const encoded = await request(capabilities, source.url, player.url, `${serverNames[player.server]} HLS probe`, deadline, {
                    headers: probeHeaders,
                    // A failed preferred HLS must leave time for the MP4 fallback.
                    ...(player.server === 'okru' ? { retryTransportErrors: false } : {}),
                  });
                  const playlist = source.playlistKey ? decodeFlixCloudPlaylist(encoded, source.playlistKey) : encoded;
                  if (!/^\s*#EXTM3U/.test(playlist) || !/#EXT(?:INF:|-X-STREAM-INF:)/.test(playlist)) {
                    throw new Error(`${serverNames[player.server]} source did not return a valid HLS playlist`);
                  }
                } else {
                  const bytes = await request(capabilities, source.url, player.url, `${serverNames[player.server]} MP4 probe`, deadline, {
                    headers: { Range: 'bytes=0-31' }, response_type: 'base64',
                  });
                  let prefix = '';
                  try { prefix = atob(bytes); } catch (_) { /* Invalid media is rejected below. */ }
                  if (prefix.length < 12 || prefix.slice(4, 8) !== 'ftyp') throw new Error(`${serverNames[player.server]} source did not return valid MP4 bytes`);
                }
                streams.push(streamForSource(source));
                if (playback) {
                  // These quality addresses come from the same validated player response.
                  // Retain them for manual selection without fetching their media at startup.
                  // A successful adaptive source owns quality selection in the player.
                  // Returning exact-height MP4s here would select them instead of HLS.
                  if (source.type === 'mp4') streams.push(...sources.slice(nextSourceIndex)
                    .filter(candidate => candidate.type === 'mp4' && candidate.height > 0)
                    .map(streamForSource));
                  nextSourceIndex = sources.length;
                }
                if (input.purpose !== 'download' && typeof capabilities.emitResult === 'function') capabilities.emitResult(result());
              } catch (error) { recordFailure(player, error); }
            }
          }));
        } catch (error) { recordFailure(player, error); }
      }));
      if (streams.length) return result();
      throw failures[failures.length - 1]?.error || new Error('AnimePahe has no usable source');
    },
  };
})();
