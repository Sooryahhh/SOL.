import {test} from 'node:test';
import assert from 'node:assert/strict';
import {watchSource} from './public/watch-source.js';
import {publicAddress,watchValidator} from './watch-validation.mjs';
import {createApp} from './server.mjs';

test('URL detection preserves signed media and canonicalizes supported YouTube forms',()=>{
  for(const [extension,format] of [['mp4','mp4'],['m3u8','hls'],['webm','webm'],['mov','mov']]){
    assert.deepEqual(watchSource('https://cdn.example/movie.'+extension+'?signature=abc#ignore','auto','<Night>'),
      {title:'Night',format,url:'https://cdn.example/movie.'+extension+'?signature=abc'});
  }
  assert.equal(watchSource('https://cdn.example/media?access=abc','hls').format,'hls');
  for(const path of ['https://www.youtube.com/watch?v=M7lc1UVf-VE','https://youtu.be/M7lc1UVf-VE','https://youtube.com/shorts/M7lc1UVf-VE','https://youtube.com/live/M7lc1UVf-VE']){
    assert.equal(watchSource(path).youtubeId,'M7lc1UVf-VE');
  }
  assert.equal(watchSource('https://youtube.com/live/M7lc1UVf-VE').live,true);
  for(const path of ['http://example.com/a.mp4','javascript:alert(1)','https://example.com:8789/a.mp4','https://user:pw@example.com/a.mp4',
    'https://localhost/a.mp4','https://0x7f000001/a.mp4','https://169.254.169.254/a.mp4','https://[::1]/a.mp4','https://example.com/watch','https://youtube.com/watch?v=bad',
    'https://drive.google.com/file/example']){
    assert.throws(()=>watchSource(path),Error);
  }
});

test('URL validation rejects DNS answers containing private addresses and rate-limits attempts',async()=>{
  const check=watchValidator({resolve:async()=>['1.1.1.1','::1']});
  for(const address of ['0.2.3.4','127.11.1.1','100.64.2.1','172.22.1.1','192.168.1.1','169.254.169.254','::ffff:169.254.169.254','fd00::1','2001:db8::1'])assert.equal(publicAddress(address),false);
  assert.equal(publicAddress('2606:4700:4700::1111'),true);
  await assert.rejects(check({url:'https://cdn.example/file.mp4'},'mixed'),/verified as public/);
  for(let i=0;i<24;i++)await check({url:'https://youtu.be/M7lc1UVf-VE'},'rate');
  await assert.rejects(check({url:'https://youtu.be/M7lc1UVf-VE'},'rate'),error=>error.status===429);
});

test('custom sources stay private and share the same host-controlled timeline and six-digit admission',async t=>{
  const app=createApp({requireMembership:false,validateWatch:watchValidator({resolve:async()=>['1.1.1.1']})});
  await new Promise(resolve=>app.listen(0,'127.0.0.1',resolve));
  t.after(()=>app.close());
  const base='http://127.0.0.1:'+app.address().port;
  const get=(path,cookie)=>fetch(base+path,cookie?{headers:{Cookie:cookie}}:{});
  const post=(path,data,headers={})=>fetch(base+path,{method:'POST',headers:{'Content-Type':'application/json',...headers},body:JSON.stringify(data)});
  const source='https://cdn.example/movie.mp4?signature=abc';
  assert.equal((await post('/api/rooms',{media:{url:'https://127.0.0.1/a.mp4'}})).status,400);
  const created=await post('/api/rooms',{media:{url:source,title:'Custom title'}});
  assert.equal(created.status,201);
  const room=await created.json();
  assert.match(room.code,/^\d{6}$/);
  assert.equal(JSON.stringify(room).includes(source),false);
  const path='/api/rooms/'+room.id;
  assert.equal((await get(path)).status,403);
  const joined=await post('/api/join',{code:room.code});
  assert.equal(joined.status,200);
  const cookie=joined.headers.get('set-cookie').split(';')[0];
  assert.equal((await (await get(path,cookie)).json()).movie.url,source);
  assert.equal((await post(path+'/control',{playing:true,position:5},{Cookie:cookie})).status,403);
  assert.equal((await post(path+'/control',{playing:false,position:34},{Authorization:'Bearer '+room.host})).status,200);
  assert.equal((await (await get(path,cookie)).json()).position,34);
  assert.deepEqual(await (await get('/api/movies')).json(),[]);
});
