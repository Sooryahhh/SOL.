import {catalogue} from './catalogue.mjs';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

const localOrigin = 'http://127.0.0.1:8787';
const supported = new Set(['moviebox','fourkhdhub','dramachi','bdix_circleftp','bdix_dhakaflix']);

export function movieBox(request = fetch, configuredOrigin = process.env.MOVIEBOX_ORIGIN || process.env.MOVIEBOX_BASE_URL) {
  const hosted = process.env.NODE_ENV === 'production';
  const approved = process.env.SOL_PROVIDER_AUTHORIZED === '1';
  const origin = hosted && !approved ? null : configuredOrigin || (hosted ? null : localOrigin);
  const internal = hosted && process.env.SOL_EMBEDDED_PROVIDER === '1' && origin === localOrigin;
  const allowed = new Set((process.env.SOL_ALLOWED_PROVIDERS ?? (hosted ? '' : 'moviebox'))
    .split(',').map(value=>value.trim()).filter(value=>supported.has(value)));
  const enabled = new Set((process.env.SOL_ENABLED_PROVIDERS ?? [...allowed].join(','))
    .split(',').map(value=>value.trim()).filter(value=>allowed.has(value)));
  function configuration() {
    return {connected:Boolean(origin), approved:origin?[...allowed]:[], enabled:origin?[...enabled]:[]};
  }
  function configure(ids) {
    if(!origin||!Array.isArray(ids)||ids.length>allowed.size||ids.some(id=>!allowed.has(id)))return null;
    enabled.clear();
    for(const id of ids)enabled.add(id);
    latest=undefined;
    return configuration();
  }
  const catalogues = new Map();
  if (origin) {
    const url = new URL(origin);
    if (url.username || url.password || url.pathname !== '/' || url.search || url.hash ||
        (hosted ? url.protocol !== 'https:' && !internal : !['https:','http:'].includes(url.protocol))) {
      throw Error('Configure a clean MovieBox Web origin with HTTPS in production.');
    }
  }
  function requireOrigin() {
    if (!origin) throw Object.assign(Error('Cloud catalogue provider has not been configured.'), {code:'PROVIDER_UNCONFIGURED'});
  }
  function providerHeaders(headers) {
    const password = process.env.MOVIEBOX_PASSWORD;
    return password ? {...headers,Authorization:'Basic '+Buffer.from('sol:'+password).toString('base64')} : headers;
  }
  async function json(path, options) {
    requireOrigin();
    let response;
    try {
      response = await request(new URL(path, origin), { ...options, redirect: 'error', headers: providerHeaders(options?.headers), signal: AbortSignal.timeout(path.startsWith("/api/details?") ? 4500 : 15000) });
    } catch (error) {
      if (error.cause?.code === 'ECONNREFUSED') throw Object.assign(Error('MovieBox Web is offline. Start it on the same PC as Sol Web.'), {code:'MOVIEBOX_OFFLINE'});
      throw error;
    }
    if (!response.ok) throw Object.assign(Error('MovieBox request failed'),{providerStatus:response.status});
    return response.json();
  }

  async function providers() {
    if (!origin || !allowed.size) return [];
    const entries = await json('/api/providers');
    return entries.filter(entry=>enabled.has(entry?.id) && typeof entry.label==='string')
      .map(({id,label})=>({id,label,homepage:id==='moviebox'}));
  }
  function forProvider(id='moviebox') {
    requireOrigin();
    if (!allowed.has(id)) throw Object.assign(Error('This provider is not authorized for SOL.'), {code:'PROVIDER_NOT_AUTHORIZED'});
    if (!enabled.has(id)) throw Object.assign(Error('This approved provider is switched off.'), {code:'PROVIDER_DISABLED'});
    if (!catalogues.has(id)) catalogues.set(id,catalogue(json,id));
    return catalogues.get(id);
  }
  async function releases(movieId) {
    const [p,id]=movieId.split(':');
    forProvider(p);
    return json('/api/streams?' + new URLSearchParams({id,p}));
  }
  const qualityOf = entry => typeof entry.quality==='string' && /^\d{3,4}p$/i.test(entry.quality) ? entry.quality.toLowerCase() : '';
  const browserCandidate = entry => (entry.rel || entry.url)
    && !/\.(mkv|mpd|avi|m3u8|ts)(?:[?#]|$)/i.test(entry.filename || entry.url || '');
  async function options(id) {
    const entries=await releases(id);
    const candidates=entries.filter(browserCandidate);
    return {playable:candidates.length>0, qualities:[...new Set(candidates.map(qualityOf).filter(Boolean))],
      reason:candidates.length?null:entries.length?'unsupported_format':'title_unavailable'};
  }
  async function captions(movie) {
    const [p,id]=movie.id.split(':');
    forProvider(p);
    if(p!=='moviebox'||!process.env.SOL_SUBTITLE_HOSTS)return [];
    const hosts=process.env.SOL_SUBTITLE_HOSTS.split(',').map(host=>host.trim().toLowerCase());
    const entries=await json('/api/subs?' + new URLSearchParams({id}));
    return entries.filter(entry=>{
      try{
        const url=new URL(entry.url);
        return url.protocol==='https:'&&!url.port&&!url.username&&!url.password&&hosts.includes(url.hostname)
          && /\.vtt$/i.test(url.pathname)&&typeof entry.name==='string';
      }catch{return false;}
    }).slice(0,16);
  }
  async function caption(movie,index) {
    const track=(await captions(movie))[index];
    if(!track)return null;
    const response=await request(new URL(track.url),{redirect:'error',signal:AbortSignal.timeout(4000)});
    if(!response.ok||!response.body){await response.body?.cancel();return null;}
    const reader=response.body.getReader();
    const chunks=[];
    let size=0;
    try{
      for(;;){
        const {done,value}=await reader.read();
        if(done)break;
        size+=value.byteLength;
        if(size>512*1024){await reader.cancel();return null;}
        chunks.push(value);
      }
    }finally{reader.releaseLock();}
    const content=Buffer.concat(chunks).toString('utf8');
    return /^\uFEFF?WEBVTT(?:[ \t\r\n]|$)/.test(content)?content:null;
  }
  let active=0;
  const limit=Number(process.env.SOL_STREAM_LIMIT) || 4;
  async function stream(movie, req, res) {
    if(active>=Math.max(1,Math.min(16,limit))){
      res.writeHead(503,{'Retry-After':'5'});res.end();return;
    }
    active++;
    try { await relay(movie,req,res); } finally {active--;}
  }

  async function relay(movie, req, res) {
    const id = movie.id.split(':')[1];
    const streams = await releases(movie.id);
    const selected = streams.find(item => browserCandidate(item) && (!movie.quality || qualityOf(item)===movie.quality));
    if (!selected) {res.writeHead(streams.length?415:404);res.end();return;}
    const source = selected.rel ? await json('/api/resolve', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ rel: selected.rel, sid: id, season: 0, episode: 0 })
    }) : selected;
    const url = new URL(source.url);
    if (url.protocol !== 'https:' || url.username || url.password) throw Error('Invalid stream');
    if (hosted) {
      const hosts = (process.env.SOL_STREAM_HOSTS || '').split(',').map(host=>host.trim().toLowerCase()).filter(Boolean);
      if (!hosts.includes(url.hostname) || url.port) throw Error('Stream origin is not allowed');
    }
    const target = new URL('/proxy', origin);
    target.search = new URLSearchParams({ url: url.href, h: source.h || 'W10=' });
    const abort = new AbortController();
    const cancel = () => abort.abort();
    res.once('close', cancel);
    try {
      const response = await request(target, { redirect: 'error', signal: abort.signal,
        headers: providerHeaders({ 'Accept-Encoding':'identity', ...(req.headers.range ? { Range: req.headers.range } : {}) }) });
      const headers = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' };
      for (const key of ['content-type', 'content-range', 'accept-ranges', 'content-length']) {
        if (response.headers.has(key)) headers[key] = response.headers.get(key);
      }
      if (response.ok && !/^(video\/(mp4|webm)(?:;|$)|application\/octet-stream(?:;|$))/i.test(headers['content-type'] || '')) {
        await response.body?.cancel();
        res.writeHead(415);res.end();return;
      }
      if (!response.ok) { await response.body?.cancel(); res.writeHead(response.status === 416 ? 416 : 502,response.status===416&&headers['content-range']?{'Content-Range':headers['content-range']}:{}); res.end(); return; }
      res.writeHead(response.status, headers);
      await pipeline(Readable.fromWeb(response.body), res);
    } finally { res.off('close', cancel); }
  }
  let latest;
  function reason(error) {
    if([401,403,429].includes(error.providerStatus))return 'http_'+error.providerStatus;
    if(error.providerStatus)return 'http_'+error.providerStatus;
    if(error.name==='TimeoutError')return 'timeout';
    const code=error.cause?.code||'';
    if(['ENOTFOUND','EAI_AGAIN'].includes(code))return 'dns_error';
    if(/CERT|TLS|SSL|SELF_SIGNED/.test(code))return 'tls_error';
    if(error.code==='MOVIEBOX_OFFLINE')return 'connection_refused';
    return 'request_failed';
  }
  async function probe() {
    const result={provider:'unconfigured',upstream:'not_checked',catalogue:'not_checked',streaming:'unverified'};
    if(!origin||!allowed.size)return result;
    try{await json('/api/version');result.provider='reachable';}
    catch(error){result.provider=reason(error);return result;}
    try{
      if(!enabled.has('moviebox'))return result;
      const films=await json('/api/home?tab=2&page=0');
      result.upstream='catalogue_response';
      result.catalogue=Array.isArray(films)?films.length?'available':'empty':'invalid_response';
    }catch(error){result.upstream=reason(error);result.catalogue='unavailable';}
    return result;
  }
  function diagnostics() {
    if(!latest||Date.now()-latest.at>60000)latest={at:Date.now(),value:probe()};
    return latest.value;
  }
  // This route reports compiled-in providers without querying the media upstream.
  let pendingReadiness;
  async function ready() {
    if (!origin) return !internal && process.env.SOL_EMBEDDED_PROVIDER !== '1';
    if (!pendingReadiness) {
      pendingReadiness = (async () => {
        const response = await request(new URL('/api/providers', origin), {
          headers: providerHeaders(), redirect: 'error', signal: AbortSignal.timeout(1800)
        });
        if (!response.ok) { await response.body?.cancel(); return false; }
        const entries = await response.json();
        return Array.isArray(entries) && allowed.size>0 && [...allowed].every(id=>entries.some(entry => entry?.id === id));
      })().catch(() => false).finally(() => { pendingReadiness = undefined; });
    }
    return pendingReadiness;
  }
  return {page:(page,p='moviebox')=>{const api=forProvider(p);return p==='moviebox'?api.page(page):Promise.resolve({films:[],nextPage:null});},
    search:(q,p)=>forProvider(p).search(q), providers, options, captions, caption, stream, diagnostics, ready, configuration, configure};
}
