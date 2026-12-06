import {catalogue} from './catalogue.mjs';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

const localOrigin = 'http://127.0.0.1:8787';

export function movieBox(request = fetch, configuredOrigin = process.env.MOVIEBOX_ORIGIN || process.env.MOVIEBOX_BASE_URL) {
  const hosted = process.env.NODE_ENV === 'production';
  const approved = process.env.SOL_PROVIDER_AUTHORIZED === '1';
  const origin = hosted && !approved ? null : configuredOrigin || (hosted ? null : localOrigin);
  const internal = hosted && process.env.SOL_EMBEDDED_PROVIDER === '1' && origin === localOrigin;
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
    const id = movie.id.slice('moviebox:'.length);
    const streams = await json('/api/streams?' + new URLSearchParams({ id, p: 'moviebox' }));
    const selected = streams.find(item => item.rel || item.url);
    if (!selected) throw Error('No movie stream');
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
      if (response.ok && !/^(video\/|application\/octet-stream)/i.test(headers['content-type'] || '')) {
        await response.body?.cancel();
        throw Error('Unsupported media');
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
    if(!origin)return result;
    try{await json('/api/version');result.provider='reachable';}
    catch(error){result.provider=reason(error);return result;}
    try{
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
        return Array.isArray(entries) && entries.some(entry => entry?.id === 'moviebox');
      })().catch(() => false).finally(() => { pendingReadiness = undefined; });
    }
    return pendingReadiness;
  }
  return { ...catalogue(json), stream, diagnostics, ready };
}
