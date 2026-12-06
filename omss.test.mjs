import {test} from 'node:test';
import assert from 'node:assert/strict';
import {omssConfig,omssAdapter,privateOmssServer} from './omss.mjs';
import {createApp} from './server.mjs';

test('native CinePro adapter expects the pinned health and responseId contract',async ()=>{
  const calls=[];
  const config={providers:new Set(['approved']),hosts:new Set(['approved.invalid']),entries:new Map()};
  const adapter=omssAdapter({native:true,config,nativeIds:new Set(['123','456']),request:async(url,options)=>{
    const parsed=new URL(url);
    assert.equal(parsed.origin,'http://127.0.0.1:8789');
    assert.equal(options.redirect,'error');
    assert.equal(options.headers.Authorization,undefined);
    calls.push(parsed.pathname);
    if(parsed.pathname==='/v1/health')return Response.json({name:'CinePro',version:'1.0.0',spec:'omss',status:'degraded'});
    if(parsed.pathname==='/v1/movies/456')return new Response(null,{status:404});
    return Response.json({responseId:'upstream',sources:[
      {id:'source',url:'https://approved.invalid/movie.m3u8',type:'hls',quality:'FHD',streamable:true,provider:{id:'approved'}},
      {id:'proxy',url:'http://127.0.0.1:8789/v1/proxy?data=opaque',type:'hls',streamable:true,provider:{id:'approved'}}
    ],subtitles:[],diagnostics:[]});
  }});
  assert.equal(await adapter.health(),'degraded');
  assert.deepEqual((await adapter.lookup('123')).sources.map(item=>[item.id,item.quality]),[['source','1080p']]);
  assert.equal(await adapter.lookup('999'),null);
  assert.equal(await adapter.lookup('456'),null);
  assert.equal(await adapter.lookup('456'),null);
  assert.deepEqual(calls,['/v1/health','/v1/movies/123','/v1/movies/456']);
});

test('private OMSS resolution validates approved sources and fixes the selected room timeline',async t=>{
  const media={id:'fixture',sources:[
    {id:'one',streamable:true,type:'mp4',quality:'HD',url:'https://approved.invalid/title.mp4',provider:{id:'approved'}},
    {id:'two',streamable:true,type:'mp4',quality:'FHD',url:'https://approved.invalid/high.mp4',provider:{id:'approved'}},
    {id:'three',streamable:true,type:'mp4',quality:'4K',url:'https://unapproved.invalid/movie.mp4',provider:{id:'approved'}},
    {id:'four',streamable:true,type:'mp4',quality:'4K',url:'https://approved.invalid/movie.mp4?token=secret',provider:{id:'approved'}}
  ],subtitles:[],diagnostics:[]};
  const config=omssConfig({SOL_OMSS_PROVIDERS:'approved',SOL_OMSS_MEDIA_HOSTS:'approved.invalid',SOL_OMSS_MOVIES_JSON:JSON.stringify({123:media})});
  const token='x'.repeat(32);
  async function listen(server){
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
    t.after(()=>server.close());
    return 'http://127.0.0.1:'+server.address().port;
  }
  const privateUrl=await listen(privateOmssServer({entries:config.entries,token}));
  assert.equal((await fetch(privateUrl+'/v1')).status,401);
  let requests=0;
  const omss=omssAdapter({config,token,request:(url,options)=>{requests++;return fetch(privateUrl+new URL(url).pathname+new URL(url).search,options);}});
  await Promise.all([omss.lookup('123'),omss.lookup('123')]);
  assert.equal(requests,1);
  const app=await listen(createApp({requireMembership:true,omss,regional:async()=>({
    films:[{id:'tmdb:123',title:'Fixture'}],rows:[{key:'new',title:'Latest',ids:['tmdb:123']}]
  })}));
  const get=path=>fetch(app+path);
  const post=(path,data)=>fetch(app+path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)});
  assert.equal((await get('/ready')).status,200);
  const regional=await (await get('/api/regional/malayalam')).json();
  assert.equal(regional.rows.at(-1).title,'Available to Watch');
  const options=await (await get('/api/regional/playback?id=tmdb:123')).json();
  assert.deepEqual(options.variants.map(x=>x.quality),['720p','1080p']);
  assert.equal(JSON.stringify(options).includes('approved.invalid'),false);
  const created=await post('/api/rooms',{movie:'omss:123',quality:'1080p',mediaProvider:'approved',format:'mp4'});
  assert.equal(created.status,201);
  const room=await created.json();
  const roomPath='/api/rooms/'+room.id;
  assert.match(room.code,/^\d{6}$/);
  assert.equal((await get(roomPath)).status,403);
  const guest=await post('/api/join',{code:room.code});
  const snap=await (await fetch(app+roomPath,{headers:{Cookie:guest.headers.get('set-cookie').split(';')[0]}})).json();
  assert.equal(snap.movie.url,'https://approved.invalid/high.mp4');
  assert.equal(snap.movie.url,room.movie.url);
});
