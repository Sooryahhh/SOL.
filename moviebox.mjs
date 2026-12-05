import {catalogue} from './catalogue.mjs';
﻿import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

const localOrigin = 'http://127.0.0.1:8787';

export function movieBox(request = fetch, configuredOrigin = process.env.MOVIEBOX_ORIGIN) {
  const hosted = process.env.NODE_ENV === 'production';
  const origin = configuredOrigin || (hosted ? null : localOrigin);
  if (origin) {
    const url = new URL(origin);
    if (url.username || url.password || url.pathname !== '/' || url.search || url.hash ||
        (hosted ? url.protocol !== 'https:' : !['https:','http:'].includes(url.protocol))) {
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
    if (!response.ok) throw Error('MovieBox request failed');
    return response.json();
  }

  async function stream(movie, req, res) {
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
        headers: providerHeaders(req.headers.range ? { Range: req.headers.range } : {}) });
      const headers = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' };
      for (const key of ['content-type', 'content-range', 'accept-ranges']) {
        if (response.headers.has(key)) headers[key] = response.headers.get(key);
      }
      if (response.ok && !/^(video\/|application\/octet-stream)/i.test(headers['content-type'] || '')) {
        await response.body?.cancel();
        throw Error('Unsupported media');
      }
      if (!response.ok) { await response.body?.cancel(); res.writeHead(response.status === 416 ? 416 : 502); res.end(); return; }
      res.writeHead(response.status, headers);
      await pipeline(Readable.fromWeb(response.body), res);
    } finally { res.off('close', cancel); }
  }
  return { ...catalogue(json), stream };
}
