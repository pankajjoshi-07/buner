// Only playlists explicitly offered as downloadable by the media provider
// are eligible. No keys, live streams or alternate hosts are accepted here.
const protectedStream = /#EXT-X-(?:SESSION-)?KEY:(?!METHOD=NONE(?:,|\s|$))/i;
const getAllowedOrigin = () => {
  const apiBase = String(window.APP_CONFIG?.API_BASE_URL || '').trim();
  if (!apiBase) return location.origin;
  try {
    return new URL(apiBase, location.href).origin;
  } catch {
    return location.origin;
  }
};
const allowedUrl = (input, base = location.href) => {
  const url = new URL(input, base);
  const apiOrigin = getAllowedOrigin();
  if ((url.origin !== location.origin && url.origin !== apiOrigin) || !/^https?:$/.test(url.protocol)) {
    throw new Error('External playlist not supported.');
  }
  return url.href;
};
function attributes(line) {
  return Object.fromEntries(Array.from(line.matchAll(/([A-Z0-9-]+)=("[^"]*"|[^,\s]+)/g), m => [m[1],m[2].replace(/^"|"$/g,'')]));
}
function validMedia(text) {
  if (!text.trim().startsWith('#EXTM3U') || !/#EXT-X-ENDLIST/i.test(text) || protectedStream.test(text)) {
    throw new Error('Only unencrypted, completed videos can be saved.');
  }
}
async function playlist(url, signal) {
  const res = await fetch(allowedUrl(url), { signal });
  if (!res.ok) throw new Error('Playlist unavailable (HTTP ' + res.status + ').');
  const text = await res.text();
  if (!text.trim().startsWith('#EXTM3U') || protectedStream.test(text)) throw new Error('Protected or invalid playlist.');
  return text;
}

export async function inspectHls(source, audio, matches, signal) {
  if (!source.isHls || source.downloadable !== true) return [];
  const url = allowedUrl(source.url);
  const text = await playlist(url, signal);
  const lines = text.split(/\r?\n/).map(s=>s.trim()).filter(Boolean);
  const renditions = lines.filter(line => line.startsWith('#EXT-X-MEDIA:')).map(line => ({line, ...attributes(line)}));
  const choices = [];
  const languageKnown = !audio || !source.companion || matches(audio, source.audioLanguage);
  if (!lines.some(line=>line.startsWith('#EXT-X-STREAM-INF:'))) {
    validMedia(text);
    if (languageKnown) choices.push({height:0, url, main:text, children:[]});
    return choices;
  }
  for (const [i,line] of lines.entries()) {
    if (!line.startsWith('#EXT-X-STREAM-INF:') || !lines[i+1] || lines[i+1].startsWith('#')) continue;
    const meta = attributes(line);
    const height = Number(meta.RESOLUTION?.split('x')[1]) || 0;
    const audioGroup = renditions.filter(t => t.TYPE === 'AUDIO' && t['GROUP-ID'] === meta.AUDIO);
    const selected = audio?.key ? audioGroup.find(t => matches(audio, t.LANGUAGE) || matches(audio, t.NAME))
      : audioGroup.find(t => t.DEFAULT === 'YES') || audioGroup[0];
    if (audioGroup.length ? !selected : !languageKnown) continue;
    const video = allowedUrl(lines[i+1], url);
    const children = [video];
    if (selected?.URI) children.push(allowedUrl(selected.URI, url));
    const header = line.replace(/,(?:CLOSED-CAPTIONS|SUBTITLES)="[^"]*"/g,'');
    const main = ['#EXTM3U', selected?.line, header, video].filter(Boolean).join('\n')+'\n';
    choices.push({height, url, main, children});
  }
  return choices;
}

// A static DASH title may have separate fragmented MP4 video and audio.
// Translate the selected pair into two in-memory VOD playlists so both
// formats share one streaming, copy-only MP4 writer.
function seconds(iso) {
  const parts = /^P(?:(\d+)D)?T(?:(\d+)H)?(?:(\d+)M)?(?:([\d.]+)S)?$/.exec(iso || '');
  if (!parts) return 0;
  return (parts[1] || 0)*86400 + (parts[2] || 0)*3600 + (parts[3] || 0)*60 + Number(parts[4] || 0);
}
function templateUrl(track, pattern, number, time) {
  const values = {RepresentationID:track.id, Bandwidth:track.bandwidth, Number:number, Time:time};
  const path = pattern.replace(/\$(RepresentationID|Bandwidth|Number|Time)(?:%0(\d{1,2})d)?\$/g,
    (_, key, digits) => String(values[key]).padStart(Number(digits) || 0, '0'));
  if (/[\r\n"$]/.test(path)) throw new Error('Unsupported DASH address.');
  const result = allowedUrl(path,track.base);
  if (!result.startsWith(track.folder)) throw new Error('Unexpected DASH segment location.');
  return result;
}
function dashTrack(nodes, duration, url) {
  const [,,group,rep] = nodes;
  const attr = name => rep.getAttribute(name) || group.getAttribute(name) || '';
  const type = attr('contentType') || attr('mimeType').split('/')[0];
  if (!['video','audio'].includes(type) || attr('mimeType') && attr('mimeType') !== type+'/mp4') return;
  let base = url, timeline;
  const spec = {};
  for (const node of nodes) {
    const child = tag => Array.from(node.children).find(el => el.localName === tag);
    const ref = child('BaseURL')?.textContent.trim();
    if (ref) base = allowedUrl(ref,base);
    const template = child('SegmentTemplate');
    if (!template) continue;
    for (const a of template.attributes) spec[a.name] = a.value;
    timeline = template.querySelector('SegmentTimeline') || timeline;
  }
  if (!spec.initialization || !spec.media || !/\$(?:Number|Time)(?:%0\d+d)?\$/.test(spec.media)) return;
  const scale = Number(spec.timescale || 1);
  const start = Number(spec.startNumber || 1);
  if (!(scale > 0) || !Number.isSafeInteger(start) || start < 0) return;
  const segments = [];
  const limit = duration * scale;
  const append = (time, step, count) => {
    if (!(step > 0) || !Number.isSafeInteger(count) || count < 1 || count + segments.length > 25000) {
      throw new Error('Invalid DASH segment count.');
    }
    for (let i = 0; i < count; i++) {
      const t = time + i*step;
      segments.push({time:t, duration:(timeline ? step : Math.min(step,limit-t))/scale});
    }
  };
  if (timeline) {
    const parts = Array.from(timeline.querySelectorAll('S'));
    let cursor = 0;
    for (const [i,s] of parts.entries()) {
      const t = Number(s.getAttribute('t') ?? cursor);
      const d = Number(s.getAttribute('d'));
      const r = Number(s.getAttribute('r') || 0);
      const end = Number(parts[i+1]?.getAttribute('t') ?? (limit + Number(spec.presentationTimeOffset || 0)));
      const count = r === -1 ? Math.ceil((end-t)/d) : r + 1;
      if (!Number.isSafeInteger(t) || t < 0) return;
      append(t,d,count);
      cursor = t + count*d;
    }
  } else {
    const step = Number(spec.duration);
    append(0,step,Math.ceil(limit/step - 1e-8));
  }
  if (!segments.length) return;
  const track = {type, base, folder:new URL('./',base).href, spec, start, segments,
    id:rep.getAttribute('id') || '', bandwidth:Number(attr('bandwidth')) || 0,
    width:Number(attr('width')), height:Number(attr('height')), lang:attr('lang')};
  track.init = templateUrl(track,spec.initialization,start,0);
  templateUrl(track,spec.media,start,segments[0].time);
  return track;
}
export async function inspectDash(source, audio, matches, signal, report, offerOtherAudio = false) {
  if (!source.isDash) return [];
  const url = allowedUrl(source.url);
  const response = await fetch(url,{signal});
  if (!response.ok) throw new Error('DASH manifest unavailable.');
  const xml = new DOMParser().parseFromString(await response.text(),'application/xml');
  const root = xml.documentElement;
  if (root.localName !== 'MPD' || xml.querySelector('parsererror')) return [];
  if (report && xml.querySelector('Representation[height="1080"],AdaptationSet[height="1080"]')) {
    const groups = [...xml.querySelectorAll('AdaptationSet')].filter(g =>
      g.getAttribute('contentType') === 'audio' || g.getAttribute('mimeType')?.startsWith('audio/') ||
      g.querySelector('Representation[mimeType^="audio/"]'));
    report(groups.map(g => g.getAttribute('lang') || g.querySelector('Representation[lang]')?.getAttribute('lang')));
  }
  if (source.downloadable !== true || (root.getAttribute('type') || 'static') !== 'static' ||
      xml.getElementsByTagNameNS('*','ContentProtection').length || xml.querySelectorAll('Period').length !== 1) return [];
  const period = xml.querySelector('Period');
  const duration = seconds(period.getAttribute('duration') || root.getAttribute('mediaPresentationDuration'));
  if (!(duration > 0 && duration <= 86400)) return [];
  const tracks = [];
  for (const group of period.querySelectorAll('AdaptationSet')) {
    for (const rep of group.querySelectorAll('Representation')) {
      try {
        const track = dashTrack([root,period,group,rep],duration,url);
        if (track) tracks.push(track);
      } catch { /* Ignore malformed representations independently. */ }
    }
  }
  tracks.sort((a,b) => b.bandwidth-a.bandwidth);
  const explicit = typeof offerOtherAudio === 'function';
  const selected = !explicit && tracks.find(t => t.type === 'audio' && (!audio ||
    matches(audio,t.lang || source.audioLanguage)));
  const sound = selected || (offerOtherAudio && tracks.find(t => t.type === 'audio' &&
    (!explicit || offerOtherAudio(t.lang || source.audioLanguage))));
  if (!sound) return [];
  return tracks.filter(t => t.type === 'video' && t.height > 0 && t.width > 0).map(video => ({
    url, height:video.height, sizeBytes:Math.round((video.bandwidth+sound.bandwidth)*duration/8),
    video, sound, duration, otherAudio:!selected
  }));
}

function dashPlaylists({video, sound}) {
  const root = new URL('/.burner/'+crypto.randomUUID()+'/',location.href).href;
  const manifests = new Map();
  for (const track of [video,sound]) {
    const maxLength = Math.ceil(Math.max(...track.segments.map(s => s.duration)));
    const lines = ['#EXTM3U','#EXT-X-VERSION:7','#EXT-X-PLAYLIST-TYPE:VOD',
      '#EXT-X-TARGETDURATION:'+maxLength, '#EXT-X-MAP:URI="'+track.init+'"'];
    for (const [i,s] of track.segments.entries()) {
      lines.push('#EXTINF:'+s.duration.toFixed(6)+',',templateUrl(track,track.spec.media,track.start+i,s.time));
    }
    manifests.set(root+track.type+'.m3u8', lines.join('\n')+'\n#EXT-X-ENDLIST\n');
  }
  const url = root+'master.m3u8';
  const language = /^[a-z0-9-]{2,16}$/i.test(sound.lang) ? sound.lang : 'und';
  manifests.set(url, ['#EXTM3U','#EXT-X-VERSION:7',
    '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="dub",NAME="Dub",DEFAULT=YES,AUTOSELECT=YES,LANGUAGE="'+language+'",URI="'+root+'audio.m3u8"',
    '#EXT-X-STREAM-INF:BANDWIDTH='+(video.bandwidth+sound.bandwidth || 1000000)+',RESOLUTION='+video.width+'x'+video.height+',AUDIO="dub"',
    root+'video.m3u8',''].join('\n'));
  return {url,manifests};
}

export async function saveHls(file, handle, signal, progress) {
  const { Input, HLS_FORMATS, UrlSource, Output, Mp4OutputFormat, StreamTarget, Conversion } =
    await import('./vendor/mediabunny.min.js');
  const hls = file.dash ? dashPlaylists(file.dash) : file.hls;
  const manifests = hls.manifests || new Map([[hls.url, hls.main]]);
  for (const child of hls.children || []) {
    const text = await playlist(child, signal);
    validMedia(text);
    manifests.set(child,text);
  }
  const segmentUrls = new Set();
  for (const [base,text] of manifests) {
    for (const raw of text.split(/\r?\n/)) {
      const line = raw.trim();
      const ref = line.startsWith('#EXT-X-MAP:') ? attributes(line).URI : line.startsWith('#') ? '' : line;
      if (ref) segmentUrls.add(allowedUrl(ref, base));
    }
  }
  const fetchFn = async (input, init = {}) => {
    const url = allowedUrl(input instanceof Request ? input.url : String(input));
    signal.throwIfAborted();
    if (manifests.has(url)) {
      const bytes = new TextEncoder().encode(manifests.get(url));
      return new Response(bytes,{headers:{'Content-Type':'application/vnd.apple.mpegurl','Content-Length':String(bytes.length)}});
    }
    if (!segmentUrls.has(url)) throw new Error('Unexpected segment reference.');
    const response = await fetch(input,{...init,signal:init.signal ? AbortSignal.any([signal,init.signal]) : signal});
    if (!response.ok) throw new Error('Missing video segment (' + response.status + ').');
    return response;
  };
  const input = new Input({formats:HLS_FORMATS, source:new UrlSource(hls.url,{fetchFn,parallelism:3,getRetryDelay:()=>null})});
  let writable, conversion;
  const cancel = () => conversion?.cancel().catch(()=>{});
  try {
    const video = await input.getPrimaryVideoTrack();
    const audio = await input.getPrimaryAudioTrack();
    if (!video || !audio) throw new Error('No complete video and audio pair.');
    const height = await video.getDisplayHeight();
    if (file.height && file.height !== height) throw new Error('Video resolution does not match the selection.');
    signal.throwIfAborted();
    let total = 0;
    const target = new StreamTarget(new WritableStream({
      async write(chunk) {
        signal.throwIfAborted();
        await writable.write(chunk);
        total = Math.max(total, chunk.position + chunk.data.byteLength);
        progress(total,0);
      }
    }),{chunked:true, chunkSize:1024*1024});
    const output = new Output({format:new Mp4OutputFormat({fastStart:false}),target});
    conversion = await Conversion.init({input,output,tracks:'primary',copy:{mode:'forced'},showWarnings:false});
    if (!conversion.isValid || !conversion.utilizedTracks.includes(audio) || !conversion.utilizedTracks.includes(video)) {
      throw new Error('This audio/video format cannot be saved as MP4.');
    }
    signal.throwIfAborted();
    writable = await handle.createWritable();
    signal.addEventListener('abort',cancel,{once:true});
    await conversion.execute();
    signal.throwIfAborted();
    if (!total) throw new Error('Empty output.');
    await writable.close();
    writable = null;
  } catch (err) {
    await writable?.abort().catch(()=>{});
    throw err;
  } finally {
    signal.removeEventListener('abort',cancel);
    input.dispose();
  }
}
