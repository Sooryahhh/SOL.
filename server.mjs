import {theatreService} from './social.mjs';
import {movieBox} from './moviebox.mjs';
import http from 'node:http';
import {createHmac,randomBytes,timingSafeEqual} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
const secret=()=>randomBytes(24).toString('hex');
export function createApp({movies=[],now=Date.now,provider=movieBox(),accessPassword=process.env.SOL_ACCESS_PASSWORD}={}){
 const results = new Map();
 const rooms=new Map(); const catalog=new Map(movies.map(m=>[m.id,m]));
 for(const m of movies){const u=new URL(m.url);if(!/^[\w-]{1,80}$/.test(m.id)||typeof m.title!=='string'||u.protocol!=='https:'||u.username||u.password||u.hash)throw Error('Invalid catalogue entry');}
 const social=theatreService(rooms,now);
 const valid=(a,b)=>typeof a==='string'&&a.length===b.length&&timingSafeEqual(Buffer.from(a),Buffer.from(b));
 const position=(r,t)=>Math.max(0,r.position+(r.playing?Math.max(0,t-r.at)/1000:0));
 const snapshot=r=>({movie:r.movie,playing:r.playing,position:position(r,now()),version:r.version,serverNow:now(),messages:r.messages});
 return http.createServer(async(req,res)=>{
 const send=(status,data)=>{res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});res.end(JSON.stringify(data));};
 try{
 const u=new URL(req.url,'http://localhost'); const path=u.pathname;
 if(accessPassword && path!=='/health'){
   // API routes also use Bearer credentials for room roles. Establish browser access with a signed cookie first.
   const access = createHmac('sha256',accessPassword).update('sol-access-v1').digest('hex');
   const cookie = /(?:^|;\s*)sol_access=([a-f0-9]{64})(?:;|$)/.exec(req.headers.cookie||'')?.[1];
   if(!valid(cookie,access)){
     const auth=req.headers.authorization||'';
     const decoded=auth.startsWith('Basic ')?Buffer.from(auth.slice(6),'base64').toString('utf8'):'';
     const supplied=decoded.startsWith('sol:')?decoded.slice(4):'';
     const digest=createHmac('sha256',accessPassword).update(supplied).digest('hex');
     const expected=createHmac('sha256',accessPassword).update(accessPassword).digest('hex');
     if(!valid(digest,expected)){
       res.setHeader('WWW-Authenticate','Basic realm="Sol Web"');
       return send(401,{error:'Sign in with username sol and the access password.'});
     }
     res.setHeader('Set-Cookie','sol_access='+access+'; Path=/; HttpOnly; Secure; SameSite=Strict');
   }
 }
 if(req.method==='GET'&&['/','/app.js','/style.css','/theatre.js','/theatre.css','/discovery.js'].includes(path)){const name=path==='/'?'index.html':path.slice(1);res.writeHead(200,{'Content-Type':name.endsWith('.js')?'text/javascript':name.endsWith('.css')?'text/css':'text/html','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'});res.end(await readFile(new URL('public/'+name,import.meta.url)));return;}
 function setRoomCookie(id,member){
   if(accessPassword)res.appendHeader('Set-Cookie','sol_room='+member+'; Path=/api/rooms/'+id+'; HttpOnly; Secure; SameSite=Strict; Max-Age=86400');
 }
 function remember(films) {
   for(const film of films){
     results.set(film.id,{id:film.id,title:film.title,description:film.description});
     if(results.size>5000)results.delete(results.keys().next().value);
   }
 }
 if(req.method==='GET' && path==='/api/moviebox/catalogue'){
   const page=Number(u.searchParams.get('page')??0);
   if(!Number.isInteger(page)||page<0||page>30)return send(400,{error:'Invalid catalogue page'});
   try {
     const data=await provider.page(page);
     remember(data.films);
     return send(200,{...data,nextPage:page===30?null:data.nextPage});
   } catch(error) { return send(503,{error:['MOVIEBOX_OFFLINE','PROVIDER_UNCONFIGURED'].includes(error.code)?error.message:'MovieBox Web could not load its catalogue. Try again shortly.'}); }
 }
 if(req.method==='GET' && path==='/api/moviebox/availability'){
   const movie=u.searchParams.get('id');
   if(!/^moviebox:[\w-]{1,128}$/.test(movie||'')||!results.has(movie))return send(404,{error:'Film unavailable'});
   try{return send(200,{playable:await provider.available(movie)});}
   catch{return send(503,{error:'MovieBox could not check the stream.'});}
 }
 if(req.method==='GET' && path==='/api/moviebox/search'){
   const query=(u.searchParams.get('q')||'').trim();
   if(!query||query.length>150)return send(400,{error:'Enter a film title (up to 150 characters).'});
   try{const films=await provider.search(query);remember(films);return send(200,films);}
   catch(error){return send(503,{error:['MOVIEBOX_OFFLINE','PROVIDER_UNCONFIGURED'].includes(error.code)?error.message:'MovieBox Web could not complete the search. Try again shortly.'});}
 }
 if(req.method==='GET'&&path==='/api/movies')return send(200,movies);
 if(req.method==='GET'&&path==='/health')return send(200,{ok:true});
 for(const [id,r] of rooms)if(now()-r.touched>86400000)rooms.delete(id);
 let body={};if(req.method==='POST'){if(!/^application\/json(?:;|$)/i.test(req.headers['content-type']??''))return send(415,{error:'JSON required'});let raw='';for await(const chunk of req){raw+=chunk;if(raw.length>(path.endsWith("/social")?65536:8192))return send(413,{error:'Too large'});}body=JSON.parse(raw);if(!body||typeof body!=='object'||Array.isArray(body))return send(400,{error:'Invalid body'});}
 if(path==='/api/join'&&req.method==='POST')return social.join(req.socket.remoteAddress,body.code,(status,data)=>{if(status===200)setRoomCookie(data.id,data.member);return send(status,data);});
 if(path==='/api/rooms'&&req.method==='POST'){const movie = catalog.get(body.movie) || results.get(body.movie);if(!movie)return send(400,{error:'Unknown movie'});if(rooms.size>=100)return send(503,{error:'Room limit'});const id=secret(),host=secret();rooms.set(id,{movie: catalog.has(body.movie) ? movie : {...movie,url:"/api/rooms/"+id+"/video"},host,playing:false,position:0,at:now(),version:1,messages:[],touched:now()});const room=rooms.get(id);room.code=social.newCode();const admission=social.add(room,true);setRoomCookie(id,admission.member);return send(201,{id,host,...admission});}
 const match=/^\/api\/rooms\/([a-f0-9]{48})(?:\/(control|chat|video|social))?$/.exec(path);if(!match)return send(404,{error:'Not found'});const r=rooms.get(match[1]);if(!r)return send(404,{error:'Room expired or invalid'});
 if(accessPassword && (!match[2] || match[2]==='chat') && !social.isMember(r,req))return send(403,{error:'Join with the room code first.'});
 if(req.method==='POST'&&match[2]==='social')return social.action(r,req,body,send);
 if(req.method==='GET' && match[2]==='video' && r.movie.id.startsWith('moviebox:')){
   if(accessPassword && !social.isMember(r,req))return send(403,{error:'Join the room to play this film.'});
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
if(process.argv[1]===fileURLToPath(import.meta.url)){const movies=JSON.parse(process.env.SOL_CATALOG_JSON || await readFile(new URL('catalog.json',import.meta.url),'utf8'));createApp({movies}).listen(Number(process.env.PORT??4000),process.env.HOST??'127.0.0.1',()=>console.log('Sol Web listening on port '+(process.env.PORT??4000)));}
