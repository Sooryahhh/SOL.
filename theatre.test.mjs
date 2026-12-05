import test from 'node:test';
import assert from 'node:assert/strict';
import {Readable} from 'node:stream';
import {createApp} from './server.mjs';

test('theatre admission, permissions, playback, signaling, rotation, disconnect, expiry and rate limits',async()=>{
  let clock=100000;const app=createApp({now:()=>clock,movies:[{id:'sample',title:'Film',url:'https://example.com/movie.mp4'}]});
  const handler=app.listeners('request')[0];
  async function call(url,body,key,ip='client'){
    const req=Readable.from(body?[JSON.stringify(body)]:[]);
    Object.assign(req,{url,method:body?'POST':'GET',headers:{'content-type':'application/json',authorization:key?'Bearer '+key:undefined},socket:{remoteAddress:ip}});
    let status,data;await handler(req,{writeHead(s){status=s;},end(s){data=JSON.parse(s);}});
    return {status,...data};
  }
  const host=await call('/api/rooms',{movie:'sample'});assert.equal(host.status,201);assert.match(host.code,/^\d{6}$/);
  const second=await call('/api/rooms',{movie:'sample'});assert.notEqual(second.code,host.code);
  const guest=await call('/api/join',{code:host.code});assert.equal(guest.id,host.id);assert.equal(guest.host,undefined);assert.notEqual(guest.member,host.member);
  const base='/api/rooms/'+host.id;
  const social=(body,key)=>call(base+'/social',body,key);
  const presence={action:'presence',call:true,mic:true,epoch:'first'};
  assert.equal((await social(presence,host.code)).status,403);
  await social(presence,host.member);const gs=await social({...presence,name:'Guest'},guest.member);
  assert.equal(gs.people.length,2);assert.equal(gs.people.filter(p=>p.host).length,1);assert.equal(gs.people[0].key,undefined);
  assert.equal((await call(base+'/control',{playing:true,position:3},guest.member)).status,403);
  await call(base+'/control',{playing:true,position:3},host.host);clock+=2000;assert.equal((await call(base)).position,5);
  assert.equal((await call(base+'/chat',{name:'Guest',text:'Hi'})).status,200);assert.equal((await call(base)).messages[0].text,'Hi');
  const msg={action:'signal',to:guest.peer,epoch:'first',type:'offer',sdp:'fixture'};
  assert.equal((await social(msg,host.member)).status,200);
  let inbox=await social(presence,guest.member);assert.equal(inbox.signals[0].from,host.peer);
  assert.equal((await social({...presence,ack:inbox.signals[0].seq},guest.member)).signals.length,0);
  assert.equal((await social({action:'rotate',host:guest.member},guest.member)).status,403);
  const rotated=await social({action:'rotate',host:host.host},host.member);
  assert.notEqual(rotated.code,host.code);assert.equal((await call('/api/join',{code:host.code})).status,404);
  assert.equal((await call('/api/join',{code:rotated.code})).status,200);
  await social({...presence,epoch:'second'},guest.member);assert.equal((await social(msg,host.member)).status,409);
  await social({action:'leave'},guest.member);assert.equal((await social(presence,guest.member)).status,403);
  for(let i=0;i<12;i++)await call('/api/join',{code:'invalid'},null,'other');
  assert.equal((await call('/api/join',{code:rotated.code},null,'other')).status,429);
  clock+=86400001;assert.equal((await call('/api/join',{code:rotated.code})).status,404);
});
