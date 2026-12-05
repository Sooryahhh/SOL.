import {test} from 'node:test';
import assert from 'node:assert/strict';
import {Writable} from 'node:stream';
import {movieBox} from './moviebox.mjs';

test('MovieBox searches films, resolves the selected title and forwards a video range', async () => {
  const provider = movieBox(async (input, options) => {
    const url = new URL(input);
    assert.equal(url.origin,'http://127.0.0.1:8787');
    switch(url.pathname) {
      case '/api/search':
        assert.equal(url.searchParams.get('q'),'A & B');
        return Response.json([{id:{value:'123'},title:'A & B',year:2020},{id:{value:'456'},title:'Series',media_type:'series'}]);
      case '/api/streams':
        assert.equal(url.searchParams.get('id'),'123');
        return Response.json([{rel:'release'}]);
      case '/api/resolve':
        assert.equal(JSON.parse(options.body).sid,'123');
        return Response.json({url:'https://example.com/movie.mp4',h:'W10='});
      case '/proxy':
        assert.equal(options.headers.Range,'bytes=0-2');
        return new Response('abc',{status:206,headers:{'content-type':'video/mp4','content-range':'bytes 0-2/5'}});
      default: assert.fail(url.pathname);
    }
  });
  const films=await provider.search('A & B');
  assert.deepEqual(films.map(x=>x.id),['moviebox:123']);
  let body='';
  const sink=new Writable({write(chunk,encoding,done){body+=chunk;done();}});
  sink.writeHead=(status,headers)=>{assert.equal(status,206);assert.equal(headers['content-range'],'bytes 0-2/5');};
  await provider.stream(films[0],{headers:{range:'bytes=0-2'}},sink);
  assert.equal(body,'abc');
});
