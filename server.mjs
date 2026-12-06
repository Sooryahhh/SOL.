import {theatreService} from './social.mjs';
import {movieBox} from './moviebox.mjs';
import {regionalCatalogue} from './regional.mjs';
import {omssAdapter} from './omss.mjs';
import {watchValidator} from './watch-validation.mjs';
import http from 'node:http';
import {createHash,randomBytes,timingSafeEqual} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
const secret=()=>randomBytes(24).toString('hex');
function providerFailure(send,error,message) {
 if(error.code==='PROVIDER_NOT_AUTHORIZED')return send(403,{error:error.message,code:'provider_not_authorized'});
 if(error.code==='PROVIDER_DISABLED')return send(403,{error:error.message,code:'provider_disabled'});
 if(error.code==='PROVIDER_UNCONFIGURED')return send(503,{error:error.message,code:'provider_unconfigured'});
 if([401,403,429].includes(error.providerStatus))return send(502,{error:'Provider returned HTTP '+error.providerStatus+'.',code:'provider_http_'+error.providerStatus});
 return send(503,{error:message,code:'provider_unavailable'});
}
export function createApp({movies=[],now=Date.now,provider=movieBox(),requireMembership=process.env.NODE_ENV==='production',adminToken=process.env.SOL_ADMIN_TOKEN,regional=regionalCatalogue(),regionalLinks={},omss=omssAdapter(),validateWatch=watchValidator({now})}={}){
 const digest=value=>createHash('sha256').update(value).digest();
 const adminDigest=typeof adminToken==='string'&&adminToken.length>=32?digest('Bearer '+adminToken):null;
 const results = new Map();
 const rooms=new Map(); const catalog=new Map(movies.map(m=>[m.id,m]));
 for(const m of movies){const u=new URL(m.url);if(!/^[\w-]{1,80}$/.test(m.id)||typeof m.title!=='string'||u.protocol!=='https:'||u.username||u.password||u.hash)throw Error('Invalid catalogue entry');}
 const directMatches=new Map(movies.filter(movie=>/^tmdb:[1-9]\d{0,11}$/.test(movie.tmdbId)).map(movie=>[movie.tmdbId,movie.id]));
 const omssLookup=id=>omss.lookup(id).catch(()=>null);
 async function omssReady(){return omss.configured&&await omss.ready().catch(()=>false);}
 const social=theatreService(rooms,now);
 const valid=(a,b)=>typeof a==='string'&&/^[a-f0-9]{48}$/.test(a)&&timingSafeEqual(Buffer.from(a),Buffer.from(b));
 const position=(r,t)=>Math.max(0,r.position+(r.playing?Math.max(0,t-r.at)/1000:0));
 const snapshot=r=>({movie:r.movie,playing:r.playing,position:position(r,now()),version:r.version,serverNow:now(),messages:r.messages});
 return http.createServer(async(req,res)=>{
 const send=(status,data)=>{res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});res.end(JSON.stringify(data));};
 try{
 const u=new URL(req.url,'http://localhost'); const path=u.pathname;
 if(req.method==='GET'&&['/admin/providers','/admin-providers.js'].includes(path)){
   if(!adminDigest)return send(404,{error:'Not found'});
   const html=path==='/admin/providers';
   res.writeHead(200,{'Content-Type':html?'text/html; charset=utf-8':'text/javascript; charset=utf-8',
     'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer',
     'Content-Security-Policy':"default-src 'none'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'"});
   res.end(await readFile(new URL(html?'public/admin-providers.html':'public/admin-providers.js',import.meta.url)));return;
 }
 if(path==='/api/admin/providers'){
   if(!adminDigest)return send(404,{error:'Not found'});
   if(!timingSafeEqual(adminDigest,digest(req.headers.authorization||'')))return send(401,{error:'Administrator credentials required'});
   if(req.method==='GET')return send(200,provider.configuration());
 }
 if(req.method==='GET'&&['/','/app.js','/style.css','/theatre.js','/theatre.css','/discovery.js','/hls.min.js','/hls-license.txt','/watch-source.js','/watch-url.js'].includes(path)){const name=path==='/'?'index.html':path.slice(1);const file=await readFile(new URL('public/'+name,import.meta.url));res.writeHead(200,{'Content-Type':name.endsWith('.js')?'text/javascript':name.endsWith('.css')?'text/css':name.endsWith('.txt')?'text/plain':'text/html','X-Content-Type-Options':'nosniff','Referrer-Policy':'strict-origin-when-cross-origin'});res.end(file);return;}
 function setRoomCookie(id,member){
   if(requireMembership||rooms.get(id)?.movie.kind==='url')res.appendHeader('Set-Cookie','sol_room='+member+'; Path=/api/rooms/'+id+'; HttpOnly; Secure; SameSite=Strict; Max-Age=86400');
 }
 function remember(films) {
   for(const film of films){
     results.set(film.id,{id:film.id,title:film.title,description:film.description});
     if(results.size>5000)results.delete(results.keys().next().value);
   }
 }
 if(req.method==='GET'&&path==='/api/regional/malayalam'){
   const data=await regional();
   const available=new Map(directMatches);
   const ids=data.films.map(film=>film.id).filter(id=>!available.has(id)&&omss.ids.has(id.slice(5)));
   for(let i=0;i<ids.length;i+=4)await Promise.all(ids.slice(i,i+4).map(async id=>{
     const media=await omssLookup(id.slice(5));
     if(media?.sources.some(source=>source.type==='mp4'))available.set(id,'omss:'+id.slice(5));
   }));
   const playable=data.films.filter(film=>available.has(film.id)).map(film=>film.id);
   const rows=playable.length?[...data.rows,{key:'available',title:'Available to Watch',ids:playable}]:data.rows;
   return send(data.rows.length?200:503,{...data,rows,films:data.films.map(film=>({...film,playbackId:available.get(film.id)})),
     ...(data.rows.length?{}:{error:'Malayalam catalogue is temporarily unavailable.'})});
 }
 if(req.method==='GET'&&path==='/api/regional/playback'){
   const id=u.searchParams.get('id');
   if(!/^tmdb:[1-9]\d{0,11}$/.test(id||''))return send(400,{error:'Invalid TMDB film identifier'});
   if(directMatches.has(id))return send(200,{playbackId:directMatches.get(id)});
   const sources=(await omssLookup(id.slice(5)))?.sources||[];
   if(sources.length)return send(200,{playbackId:'omss:'+id.slice(5),
     variants:sources.map(({quality,type,provider})=>({quality,type,provider}))});
   const linked=Object.hasOwn(regionalLinks,id)?regionalLinks[id]:null;
   if(typeof linked!=='string'||!/^[a-z0-9_]+:[\w-]{1,128}$/.test(linked))return send(200,{playbackId:null});
   const film=(await regional()).films.find(movie=>movie.id===id);
   if(!film)return send(404,{error:'Unknown Malayalam film'});
   try{
     const supported=await provider.options(linked);
     if(!supported.playable)return send(200,{playbackId:null});
     remember([{id:linked,title:film.title,description:film.description}]);
     return send(200,{playbackId:linked});
   }catch{return send(200,{playbackId:null});}
 }
 if(req.method==='GET'&&path==='/api/moviebox/providers'){
   try{return send(200,await provider.providers());}
   catch(error){return providerFailure(send,error,'Provider list unavailable.');}
 }
 if(req.method==='GET' && path==='/api/moviebox/catalogue'){
   const page=Number(u.searchParams.get('page')??0);
   if(!Number.isInteger(page)||page<0||page>30)return send(400,{error:'Invalid catalogue page'});
   try {
     const data=await provider.page(page,u.searchParams.get('p')??undefined);
     remember(data.films);
     return send(200,{...data,nextPage:page===30?null:data.nextPage});
   } catch(error) { return providerFailure(send,error,'Provider catalogue unavailable.'); }
 }
 if(req.method==='GET' && path==='/api/moviebox/availability'){
   const movie=u.searchParams.get('id');
   if(!results.has(movie))return send(404,{error:'Film unavailable'});
   try{return send(200,await provider.options(movie));}
   catch(error){return providerFailure(send,error,'Could not check streams for this title.');}
 }
 if(req.method==='GET' && path==='/api/moviebox/search'){
   const query=(u.searchParams.get('q')||'').trim();
   if(!query||query.length>150)return send(400,{error:'Enter a film title (up to 150 characters).'});
   try{const films=await provider.search(query,u.searchParams.get('p')??undefined);remember(films);return send(200,films);}
   catch(error){return providerFailure(send,error,'Provider search unavailable.');}
 }
 if(req.method==='GET'&&path==='/api/movies')return send(200,movies);
 if(req.method==='GET'&&path==='/health')return send(200,{ok:true});
 if(req.method==='GET'&&path==='/ready'){
   const ready = await provider.ready() && (!omss.configured || await omssReady());
   return send(ready ? 200 : 503, {ready});
 }
 if(req.method==='GET'&&path==='/health/streaming'){
   const diagnostics=await provider.diagnostics?.()??{provider:'unconfigured',upstream:'not_checked',catalogue:'not_checked',streaming:'unverified'};
   const nativeStatus=omss.native?await omss.health().catch(()=>'unavailable'):'inactive';
   const omssAvailable=omss.native?['degraded','operational'].includes(nativeStatus):await omssReady();
   return send(200,{server:'ok',directCatalogue:catalog.size,...diagnostics,
     omss:{ready:omssAvailable,providers:omss.enabled,configuredTitles:omss.ids.size,delivery:'direct'},
     cinepro:{version:'1.0.0',revision:'98ba005f75d2675877774f5a676b3bc1c4150c27',active:omss.native,
       status:nativeStatus,blocker:omss.native?null:process.env.SOL_CINEPRO_BLOCKER||null,
       registeredProviders:nativeStatus==='inactive'||nativeStatus==='degraded'?[]:null,
       sourceCheck:await omss.checkSourceRoute(nativeStatus)}});
 }
 for(const [id,r] of rooms)if(now()-r.touched>86400000)rooms.delete(id);
 let body={};if(req.method==='POST'){if(!/^application\/json(?:;|$)/i.test(req.headers['content-type']??''))return send(415,{error:'JSON required'});let raw='';for await(const chunk of req){raw+=chunk;if(raw.length>(path.endsWith("/social")?65536:8192))return send(413,{error:'Too large'});}body=JSON.parse(raw);if(!body||typeof body!=='object'||Array.isArray(body))return send(400,{error:'Invalid body'});}
 if(path==='/api/admin/providers'&&req.method==='POST'){
   const updated=provider.configure(body.enabled);
   return updated?send(200,updated):send(400,{error:'Only deployment-approved providers can be enabled.'});
 }
 if(path==='/api/join'&&req.method==='POST')return social.join(req.socket.remoteAddress,body.code,(status,data)=>{if(status===200)setRoomCookie(data.id,data.member);return send(status,data);});
 if(path==='/api/watch/validate'&&req.method==='POST'){
   try{return send(200,await validateWatch(body,req.socket.remoteAddress));}
   catch(error){return send(error.status===429?429:400,{error:error.message});}
 }
 if(path==='/api/rooms'&&req.method==='POST'){
   if(rooms.size>=100)return send(503,{error:'Room limit'});
   if(body.quality!==undefined&&!/^\d{3,4}p$/.test(body.quality))return send(400,{error:'Invalid quality'});
   const id=secret(),host=secret();
   const omssId=typeof body.movie==='string'&&/^omss:[1-9]\d{0,11}$/.test(body.movie)?body.movie.slice(5):null;
   let movie=catalog.get(body.movie);
   if(body.media!==undefined){
     if(body.movie!==undefined)return send(400,{error:'Choose a catalogue movie or a URL.'});
     try{movie={...await validateWatch(body.media,req.socket.remoteAddress),id,kind:'url'};}
     catch(error){return send(error.status===429?429:400,{error:error.message});}
   }else if(omssId){
     const media=await omssLookup(omssId);
     const source=media?.sources.find(s=>(!body.quality||s.quality===body.quality)&&
       (!body.mediaProvider||s.provider===body.mediaProvider)&&(!body.format||s.type===body.format));
     const film=source&&(await regional()).films.find(item=>item.id==='tmdb:'+omssId);
     if(!film)return send(404,{error:'No authorized source is available.'});
     movie={id:body.movie,title:film.title,url:source.url,format:source.type,quality:source.quality,
       subtitles:media.subtitles.filter(track=>track.provider===source.provider).map(({url,label})=>({url,label}))};
   }else if(!movie&&results.has(body.movie))movie={...results.get(body.movie),quality:body.quality,url:"/api/rooms/"+id+"/video"};
   if(!movie)return send(400,{error:'Unknown movie'});
   if(rooms.size>=100)return send(503,{error:'Room limit'});
   const room={movie,host,playing:false,position:0,at:now(),version:1,messages:[],touched:now(),code:social.newCode()};
   rooms.set(id,room);
   const admission=social.add(room,true);setRoomCookie(id,admission.member);
   return send(201,{id,host,...admission,...(omssId?{movie}:{})});
 }
 const match=/^\/api\/rooms\/([a-f0-9]{48})(?:\/(control|chat|video|social|captions))?$/.exec(path);if(!match)return send(404,{error:'Not found'});const r=rooms.get(match[1]);if(!r)return send(404,{error:'Room expired or invalid'});
 if((requireMembership||r.movie.kind==='url') && (!match[2] || match[2]==='chat') && !social.isMember(r,req))return send(403,{error:'Join with the room code first.'});
 if(req.method==='POST'&&match[2]==='social')return social.action(r,req,body,send);
 if(req.method==='GET' && ['video','captions'].includes(match[2]) && r.movie.id.includes(':')){
   if(requireMembership && !social.isMember(r,req))return send(403,{error:'Join the room to play this film.'});
   if(match[2]==='captions'){
     try{
       const index=u.searchParams.get('track');
       if(index===null)return send(200,(await provider.captions(r.movie)).map(({name},i)=>({label:name.slice(0,80),index:i})));
       if(!/^(?:[0-9]|1[0-5])$/.test(index))return send(404,{error:'Caption unavailable'});
       const caption=await provider.caption(r.movie,Number(index));
       if(!caption)return send(404,{error:'Caption unavailable'});
       res.writeHead(200,{'Content-Type':'text/vtt; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});res.end(caption);return;
     }catch(error){return providerFailure(send,error,'Captions unavailable.');}
   }
   try { await provider.stream(r.movie,req,res); }
   catch { if(!res.headersSent && !res.destroyed) send(502,{error:'MovieBox playback unavailable'}); else res.destroy(); }
   return;
 }
 if(req.method==='GET'&&!match[2])return send(200,snapshot(r));
 if(req.method==='POST'&&match[2]==='control'){if(!valid(req.headers.authorization?.slice(7),r.host)||!req.headers.authorization?.startsWith('Bearer '))return send(403,{error:'Host only'});if(typeof body.playing!=='boolean'||typeof body.position!=='number'||!Number.isFinite(body.position)||body.position<0||body.position>86400)return send(400,{error:'Invalid playback state'});r.playing=body.playing;r.position=body.position;r.at=now();r.version++;r.touched=now();return send(200,snapshot(r));}
 if(req.method==='POST'&&match[2]==='chat'){if(typeof body.name!=='string'||typeof body.text!=='string'||!body.text.trim()||body.text.length>500||body.name.length>40)return send(400,{error:'Invalid message'});if(now()-(r.lastChat??0)<500)return send(429,{error:'Slow down'});r.lastChat=now();r.messages.push({name:body.name.trim()||'Guest',text:body.text.trim(),at:now()});r.messages=r.messages.slice(-50);r.touched=now();return send(200,{ok:true});}
 return send(405,{error:'Method not allowed'});
 }catch{return send(400,{error:'Invalid request'});}
 });
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const movies = JSON.parse(process.env.SOL_CATALOG_JSON || await readFile(new URL('catalog.json',import.meta.url),'utf8'));
  const regionalLinks=JSON.parse(process.env.SOL_REGIONAL_PLAYBACK_MAP || '{}');
  const server = createApp({movies,regionalLinks});
  const port = Number(process.env.PORT ?? 4000);
  server.listen(port, process.env.HOST ?? '127.0.0.1', () => console.log('Sol Web listening on port '+port));
  function drain() {
    server.close();
    setTimeout(() => server.closeAllConnections(), 5000).unref();
  }
  process.once('SIGTERM', drain);
  process.once('SIGINT', drain);
}
