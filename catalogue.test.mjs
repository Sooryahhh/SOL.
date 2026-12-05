import {test} from 'node:test';
import assert from 'node:assert/strict';
import {catalogue} from './catalogue.mjs';
import {categories} from './public/discovery.js';

test('catalogue caches pages, bounds detail concurrency, preserves metadata, and omits credentials',async()=>{
  let calls=0,running=0,peak=0;
  const row=id=>({id:{value:String(id)},title:'Film '+id,year:2024,poster_url:'https://images.example/poster.jpg',media_type:'movie'});
  const api=catalogue(async path=>{
    const url=new URL(path,'http://localhost');
    if(url.pathname==='/api/home'){
      calls++;
      assert.equal(url.searchParams.get('tab'),'2');
      return [...Array.from({length:8},(_,i)=>row(i+1)),row(1),{...row(9),media_type:'series'}];
    }
    if(url.pathname==='/api/streams')return [{rel:'internal-token'}];
    running++;peak=Math.max(peak,running);
    await new Promise(r=>setTimeout(r,5));running--;
    return {genres:['Comedy'],language:'Malayalam',backdrop_url:'https://images.example/bg.jpg?token=secret',stream:'private'};
  });
  const [a,b]=await Promise.all([api.page(0),api.page(0)]);
  assert.equal(calls,1);
  assert.equal(a,b);
  assert.equal(a.films.length,8);
  assert.equal(a.nextPage,1);
  assert.equal(peak,4);
  assert.equal(a.films[0].poster_url,'https://images.example/poster.jpg');
  assert.equal(a.films[0].backdrop_url,undefined);
  assert.equal(a.films[0].stream,undefined);
  assert.deepEqual(categories(a.films).map(x=>x[0]),['Latest','Malayalam','Comedy']);
  assert.equal(await api.available('moviebox:1'),true);
});
