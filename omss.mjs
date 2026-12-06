import {createHash, randomUUID, timingSafeEqual} from 'node:crypto';
import {createServer} from 'node:http';
import {fileURLToPath} from 'node:url';

const base='http://127.0.0.1:8789';
const catalogueProbe={title:'Premalu',tmdbId:'1149791'};
const movieId=/^[1-9]\d{0,11}$/;
const nameId=/^[\w-]{1,80}$/;
const qualities=new Map([['4K','2160p'],['FHD','1080p'],['HD','720p'],['SD','480p']]);
const csv=value=>new Set((value||'').split(',').map(entry=>entry.trim().toLowerCase()).filter(Boolean));
const hash=value=>createHash('sha256').update(value).digest();

function permittedUrl(value,hosts){
  try{
    const url=new URL(value);
    // This integration delivers public, rights-cleared media directly. A URL
    // needing a credential must use a separately approved delivery contract.
    if(url.protocol==='https:'&&!url.username&&!url.password&&!url.port&&!url.search&&!url.hash&&hosts.has(url.hostname))return url.href;
  }catch{}
}

function normalize(payload,providers,hosts){
  if(!payload||typeof (payload.responseId??payload.id)!=='string'||!Array.isArray(payload.sources)||
    !Array.isArray(payload.subtitles)||!Array.isArray(payload.diagnostics))return null;
  const sources=[];
  for(const item of payload.sources.slice(0,16)){
    const url=permittedUrl(item?.url,hosts);
    const quality=qualities.get(item?.quality)||'';
    if(url&&item?.streamable===true&&!item.headers&&['mp4','hls'].includes(item.type)&&
      nameId.test(item.id||'')&&providers.has(item.provider?.id)){
      sources.push({id:item.id,url,type:item.type,quality,provider:item.provider.id});
    }
  }
  sources.sort((a,b)=>Number(b.type==='mp4')-Number(a.type==='mp4'));
  const subtitles=payload.subtitles.slice(0,16).flatMap(item=>{
    const url=permittedUrl(item?.url,hosts);
    return url&&item?.format==='vtt'&&!item.headers&&providers.has(item.provider?.id)&&typeof item.label==='string'?
      [{url,label:item.label.slice(0,80),provider:item.provider.id}]:[];
  });
  return {sources,subtitles};
}

export function omssConfig(env=process.env){
  const providers=csv(env.SOL_OMSS_PROVIDERS), hosts=csv(env.SOL_OMSS_MEDIA_HOSTS);
  const manifest=JSON.parse(env.SOL_OMSS_MOVIES_JSON||'{}');
  if(!manifest||Array.isArray(manifest)||typeof manifest!=='object')throw Error('Invalid SOL OMSS catalogue');
  const entries=new Map();
  for(const [id,entry] of Object.entries(manifest)){
    const result=normalize(entry,providers,hosts);
    if(!movieId.test(id)||!result?.sources.length)throw Error('Invalid or unapproved OMSS catalogue entry');
    entries.set(id,entry);
  }
  return {providers,hosts,entries};
}

export function privateOmssServer({token,entries}){
  if(typeof token!=='string'||token.length<32)throw Error('Internal OMSS token missing');
  const expected=hash('Bearer '+token);
  return createServer((req,res)=>{
    const send=(status,body)=>{
      res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});
      res.end(JSON.stringify(body));
    };
    if(!timingSafeEqual(expected,hash(req.headers.authorization||'')))return send(401,{error:{code:'UNAUTHORIZED',message:'Credentials required'}});
    if(req.method!=='GET')return send(405,{error:{code:'METHOD_NOT_ALLOWED',message:'GET required'}});
    const url=new URL(req.url,base);
    if(['/', '/v1'].includes(url.pathname))return send(200,{name:'SOL private OMSS',version:'1.1.0',status:'ok'});
    const match=/^\/v1\/movies\/([1-9]\d{0,11})$/.exec(url.pathname);
    if(!match||url.search!=='?platform=web')return send(400,{error:{code:'INVALID_PARAMETER',message:'Expected a TMDB movie ID and web platform'},traceId:randomUUID()});
    const entry=entries.get(match[1]);
    if(!entry)return send(404,{error:{code:'NO_SOURCES_AVAILABLE',message:'No approved sources'},traceId:randomUUID()});
    return send(200,entry);
  });
}

export function omssAdapter({config=omssConfig(),token=process.env.SOL_OMSS_TOKEN,request=fetch,now=Date.now,
  native=process.env.SOL_CINEPRO_ACTIVE==='1',nativeIds=csv(process.env.SOL_CINEPRO_TMDB_IDS)}={}){
  const cache=new Map();
  let sourceCheck;
  const ids=native?new Set([...nativeIds].filter(id=>movieId.test(id)&&config.providers.size)):new Set(config.entries.keys());
  let active=0;
  async function get(path){
    if((!native&&!token)||active>=8)throw Error('OMSS unavailable');
    active++;
    try{
      const response=await request(base+path,{redirect:'error',signal:AbortSignal.timeout(2500),
        headers:{...(!native?{Authorization:'Bearer '+token}:{}),Accept:'application/json; charset=utf-8'}});
      if(response.status===404){await response.body?.cancel();return null;}
      if(!response.ok){await response.body?.cancel();throw Error('OMSS unavailable');}
      return await response.json();
    }finally{active--;}
  }
  async function lookup(id){
    if(!ids.has(id))return null;
    const found=cache.get(id);
    if(found?.until>now())return found.value;
    const value=get('/v1/movies/'+id+'?platform=web').then(raw=>{
      if(!raw&&native){
        cache.set(id,{value:Promise.resolve(null),until:now()+30000});
        return null;
      }
      const data=normalize(raw,config.providers,config.hosts);
      if(!data)throw Error('Invalid OMSS response');
      const expires=raw.expiresAt===undefined?Infinity:Date.parse(raw.expiresAt);
      if(!(expires>now()))return null;
      cache.set(id,{value:Promise.resolve(data),until:Math.min(now()+60000,expires)});
      return data;
    }).catch(error=>{cache.delete(id);throw error;});
    cache.set(id,{value,until:now()+2500});
    return value;
  }
  async function health(){
    const result=await get(native?'/v1/health':'/v1');
    if(native&&result?.name==='CinePro'&&result.version==='1.0.0'&&result.spec==='omss'&&
       ['degraded','operational'].includes(result.status))return result.status;
    return !native&&result?.status==='ok'?'ok':'unavailable';
  }
  async function checkSourceRoute(status){
    if(!native||status!=='degraded')return {status:'not_checked'};
    if(sourceCheck?.until>now())return sourceCheck.value;
    const value=(async()=>{
      const result={...catalogueProbe,status:'unavailable'};
      try{
        const response=await request(base+'/v1/movies/'+catalogueProbe.tmdbId+'?platform=web',{
          redirect:'error',signal:AbortSignal.timeout(6000),
          headers:{Accept:'application/json; charset=utf-8'}
        });
        result.httpStatus=response.status;
        const error=(await response.json())?.error;
        if(response.status===404&&error?.code==='NO_SOURCES_AVAILABLE'&&error.details?.providersChecked===0){
          return {...result,status:'no_registered_providers',omssCode:'NO_SOURCES_AVAILABLE',providersChecked:0};
        }
        if(response.status===400&&error?.code==='INVALID_TMDB_ID'){
          return {...result,status:'tmdb_validation_failed',omssCode:'INVALID_TMDB_ID'};
        }
      }catch(error){
        if(error.name==='TimeoutError')result.status='timeout';
      }
      return result;
    })();
    sourceCheck={value,until:now()+5*60*1000};
    return value;
  }
  return {configured:native||Boolean(token),ids,lookup,native,health,
    checkSourceRoute,
    ready:async()=>await health()!=='unavailable',
    enabled:native?[]:[...new Set([...config.entries.values()].flatMap(entry=>normalize(entry,config.providers,config.hosts).sources.map(s=>s.provider)))]};
}

if(process.argv[1]===fileURLToPath(import.meta.url)){
  const server=privateOmssServer({token:process.env.SOL_OMSS_TOKEN,entries:omssConfig().entries});
  server.listen(8789,'127.0.0.1',()=>console.log('SOL private OMSS listening on loopback port 8789'));
  const stop=()=>{server.close();setTimeout(()=>server.closeAllConnections(),2000).unref();};
  process.once('SIGTERM',stop);
  process.once('SIGINT',stop);
}
