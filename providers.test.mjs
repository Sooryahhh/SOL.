import test from 'node:test';
import assert from 'node:assert/strict';
import {movieBox} from './moviebox.mjs';
import {createApp} from './server.mjs';

test('provider isolation, namespaced search, room quality and private WebVTT',async t=>{
  const old={...process.env};
  for(const [key,value] of Object.entries({NODE_ENV:'production',SOL_PROVIDER_AUTHORIZED:'1',
    SOL_EMBEDDED_PROVIDER:'1',SOL_ALLOWED_PROVIDERS:'moviebox,dramachi',MOVIEBOX_PASSWORD:'fixture',
    SOL_STREAM_HOSTS:'video.fixture.invalid',SOL_SUBTITLE_HOSTS:'captions.fixture.invalid'}))process.env[key]=value;
  t.after(()=>{
    for(const key of ['NODE_ENV','SOL_PROVIDER_AUTHORIZED','SOL_EMBEDDED_PROVIDER','SOL_ALLOWED_PROVIDERS',
      'MOVIEBOX_PASSWORD','SOL_STREAM_HOSTS','SOL_SUBTITLE_HOSTS']){
      if(key in old)process.env[key]=old[key];else delete process.env[key];
    }
  });
  const row={id:{value:'123'},title:'Fixture',media_type:'movie',poster_url:'https://images.fixture.invalid/p.jpg'};
  const requests=[];
  const adapter=movieBox(async (url,options)=>{
    requests.push(url.pathname);
    if(url.hostname==='captions.fixture.invalid'){
      assert.equal(options.redirect,'error');
      assert.equal(options.headers,undefined);
      return new Response('WEBVTT\n\n00:00.000 --> 00:01.000\nFixture');
    }
    assert.equal(options.headers.Authorization,'Basic '+Buffer.from('sol:fixture').toString('base64'));
    switch(url.pathname){
      case '/api/providers':return Response.json(['moviebox','dramachi','fourkhdhub'].map(id=>({id,label:id})));
      case '/api/search':return Response.json([row]);
      case '/api/details':return Response.json({...row,description:url.searchParams.get('p')});
      case '/api/streams':return Response.json([
        {quality:'2160p',url:'https://video.fixture.invalid/a.mkv'},
        {quality:'720p',url:'https://video.fixture.invalid/b.mp4'},
        {quality:'1080p',url:'https://video.fixture.invalid/c.mp4'}]);
      case '/api/subs':return Response.json([{name:'English',url:'https://captions.fixture.invalid/english.vtt'}]);
      case '/proxy':
        assert.equal(url.searchParams.get('url'),'https://video.fixture.invalid/c.mp4');
        assert.equal(options.headers.Range,'bytes=0-2');
        return new Response('abc',{status:206,headers:{'content-type':'video/mp4','content-range':'bytes 0-2/10'}});
      default:assert.fail(url.pathname);
    }
  },'http://127.0.0.1:8787');
  const adminToken='fixture-administrator-token-long-enough';
  const app=createApp({provider:adapter,requireMembership:true,adminToken});
  await new Promise(resolve=>app.listen(0,'127.0.0.1',resolve));
  t.after(()=>app.close());
  const call=(path,options)=>fetch('http://127.0.0.1:'+app.address().port+path,options);
  const post=(path,body)=>call(path,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});
  assert.deepEqual((await (await call('/api/moviebox/providers')).json()).map(p=>p.id),['moviebox','dramachi']);
  const before=requests.length;
  assert.equal((await call('/api/moviebox/search?q=Fixture&p=fourkhdhub')).status,403);
  assert.equal(requests.length,before);
  const films=await Promise.all(['moviebox','dramachi'].map(async p=>(await (await call('/api/moviebox/search?q=Fixture&p='+p)).json())[0]));
  assert.deepEqual(films.map(f=>[f.id,f.description]),[['moviebox:123','moviebox'],['dramachi:123','dramachi']]);
  const variants=await (await call('/api/moviebox/availability?id=moviebox:123')).json();
  assert.deepEqual(variants.qualities,['720p','1080p']);
  assert.equal(JSON.stringify(variants).includes('fixture.invalid'),false);
  const created=await post('/api/rooms',{movie:films[0].id,quality:'1080p'});
  const room=await created.json();
  const root='/api/rooms/'+room.id;
  assert.equal((await call(root+'/video')).status,403);
  assert.equal((await call(root+'/captions')).status,403);
  const guest=await post('/api/join',{code:room.code});
  const headers={cookie:guest.headers.get('set-cookie').split(';')[0],Range:'bytes=0-2'};
  const video=await call(root+'/video',{headers});
  assert.equal(video.status,206);
  assert.equal(await video.text(),'abc');
  assert.deepEqual(await (await call(root+'/captions',{headers})).json(),[{label:'English',index:0}]);
  assert.match(await (await call(root+'/captions?track=0',{headers})).text(),/^WEBVTT/);
  const admin='/api/admin/providers';
  assert.equal((await call(admin)).status,401);
  const adminHeaders={authorization:'Bearer '+adminToken,'content-type':'application/json'};
  const config=enabled=>call(admin,{method:'POST',headers:adminHeaders,body:JSON.stringify({enabled})});
  assert.equal((await config(['fourkhdhub'])).status,400);
  assert.equal((await config([])).status,200);
  assert.deepEqual(await (await call('/api/moviebox/providers')).json(),[]);
  assert.equal((await call('/api/moviebox/search?q=Fixture&p=moviebox')).status,403);
  assert.equal((await config(['moviebox'])).status,200);
  assert.deepEqual((await (await call('/api/moviebox/providers')).json()).map(p=>p.id),['moviebox']);
});
