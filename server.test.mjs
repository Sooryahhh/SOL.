import {test} from 'node:test';import assert from 'node:assert/strict';import {createApp} from './server.mjs';
test('browser room lifecycle, host authorization, clock, chat and invalid inputs',async t=>{
 let time=100000;const app=createApp({now:()=>time,movies:[{id:'sample',title:'Sample',url:'https://example.com/sample.mp4'}]});await new Promise(r=>app.listen(0,'127.0.0.1',r));t.after(()=>app.close());const base='http://127.0.0.1:'+app.address().port;const call=(p,b,token)=>fetch(base+p,b===undefined?{}:{method:'POST',headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})},body:JSON.stringify(b)});
 assert.equal((await call('/')).status,200);assert.equal((await call('/api/movies')).status,200);assert.equal((await call('/api/rooms',{movie:'missing'})).status,400);
 const created=await call('/api/rooms',{movie:'sample'});assert.equal(created.status,201);const {id,host}=await created.json();const path='/api/rooms/'+id;
 const first=await (await call(path)).json();assert.equal(first.playing,false);assert.equal(first.host,undefined);assert.equal((await call(path+'/control',{playing:true,position:10})).status,403);assert.equal((await call(path+'/control',{playing:true,position:-1},host)).status,400);
 assert.equal((await call(path+'/control',{playing:true,position:10},host)).status,200);time+=2500;const a=await (await call(path)).json(),b=await (await call(path)).json();assert.equal(a.position,12.5);assert.equal(a.position,b.position);assert.equal(a.version,2);
 assert.equal((await call(path+'/control',{playing:false,position:12.5},host)).status,200);time+=5000;assert.equal((await (await call(path)).json()).position,12.5);
 assert.equal((await call(path+'/chat',{name:'Guest',text:'Hello'})).status,200);assert.equal((await (await call(path)).json()).messages[0].text,'Hello');assert.equal((await call(path+'/chat',{name:'Guest',text:'Again'})).status,429);time+=86400001;assert.equal((await call(path)).status,404);
});
test('catalogue rejects non-HTTPS sources',()=>assert.throws(()=>createApp({movies:[{id:'sample',title:'Sample',url:'http://example.com/video.mp4'}]})));
