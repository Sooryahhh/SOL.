import {test} from 'node:test';
import assert from 'node:assert/strict';
import {regionalCatalogue} from './regional.mjs';
import {createApp} from './server.mjs';

test('regional adapter deduplicates independent rows and retains stale entries on partial failure',async ()=>{
  let calls=0, time=0, failed=false;
  const item={id:'tmdb:123',type:'movie',name:'Fixture',poster:'https://image.tmdb.org/t/p/w500/a.jpg',url:'https://example.com/unsafe'};
  const read=regionalCatalogue({now:()=>time,request:async(url,{signal})=>{
    assert.ok(signal);
    calls++;
    return failed&&url.endsWith('.new.json')?new Response(null,{status:503}):
      Response.json({metas:[item,item,{...item,id:'tmdb:234',type:'series'}]});
  }});
  const [first,parallel]=await Promise.all([read(),read()]);
  assert.equal(calls,9);
  assert.deepEqual(first,parallel);
  assert.equal(first.rows.length,9);
  assert.equal(first.films.length,1);
  assert.equal(first.films[0].url,undefined);
  for(const row of first.rows)assert.deepEqual(row.ids,['tmdb:123']);
  time=7*3600000;
  failed=true;
  assert.equal((await read()).refreshing,true);
  await new Promise(resolve=>setImmediate(resolve));
  const stale=await read();
  assert.equal(stale.rows.length,9);
  assert.equal(stale.incomplete,true);
  assert.equal(calls,18);
});

test('regional playback requires an exact authorized match and keeps metadata out of room creation',async t=>{
  const catalog={films:[{id:'tmdb:123',title:'Fixture'},{id:'tmdb:333',title:'Other'}],rows:[{key:'new',title:'Latest',ids:['tmdb:123','tmdb:333']}]};
  const app=createApp({regional:async()=>catalog,regionalLinks:{'tmdb:123':'moviebox:22','tmdb:333':'dramachi:11'},
    provider:{options:async(id)=>({playable:id==='moviebox:22'})}});
  await new Promise(resolve=>app.listen(0,'127.0.0.1',resolve));
  t.after(()=>app.close());
  const url='http://127.0.0.1:'+app.address().port;
  const play=async id=>(await fetch(url+'/api/regional/playback?id='+id)).json();
  assert.equal((await play('tmdb:333')).playbackId,null);
  assert.equal((await play('tmdb:123')).playbackId,'moviebox:22');
  const create=movie=>fetch(url+'/api/rooms',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({movie})});
  assert.equal((await create('tmdb:123')).status,400);
  assert.match((await (await create('moviebox:22')).json()).code,/^\d{6}$/);
});
