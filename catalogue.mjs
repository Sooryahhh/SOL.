export function catalogue(request, provider='moviebox') {
  const cache = new Map();
  function cached(key,ttl,load) {
    const found=cache.get(key);
    if(found?.expires>Date.now())return found.value;
    const value=Promise.resolve().then(load);
    cache.set(key,{value,expires:Date.now()+ttl});
    value.catch(()=>{if(cache.get(key)?.value===value)cache.delete(key);});
    if(cache.size>450)cache.delete(cache.keys().next().value);
    return value;
  }
  const url=(path,params)=>path+'?'+new URLSearchParams(params);
  const strings=value=>(Array.isArray(value)?value:[value]).filter(item=>typeof item==='string'&&item.trim()).map(item=>item.trim().slice(0,100));
  function artwork(value) {
    try {
      const image=new URL(value);
      if(image.protocol!=='https:'||image.username||image.password)return;
      for(const key of image.searchParams.keys())if(/token|sign|auth|expire|credential|key/i.test(key))return;
      return image.href;
    }catch{}
  }
  function normalize(row, fallback={}) {
    const id=row.id?.value??fallback.id?.value;
    const title=row.title??fallback.title;
    if(row.media_type==='series'||fallback.media_type==='series'||!/^[\w-]{1,128}$/.test(id??'')||typeof title!=='string')return null;
    const year=Number(row.year??fallback.year);
    const release=row.release_date??fallback.release_date;
    const rating=row.imdb_rating??row.rating??fallback.imdb_rating;
    return {
      id:provider+':'+id,title:title.slice(0,240),
      description:typeof row.description==='string'?row.description.slice(0,1500):undefined,
      year:Number.isInteger(year)&&year>=1880&&year<=2100?year:undefined,
      release_date:typeof release==='string'&&/^\d{4}-\d\d-\d\d$/.test(release)?release:undefined,
      language:strings(row.languages??row.language??row.original_language??fallback.languages??fallback.language??fallback.original_language),
      genre:strings(row.genres??row.genre??fallback.genres??fallback.genre),
      rating:(typeof rating==='number'||(typeof rating==='string'&&/^\d+(\.\d+)?$/.test(rating)))?rating:undefined,
      duration:typeof row.duration==='string'?row.duration.slice(0,32):undefined,
      poster_url:artwork(row.poster_url??fallback.poster_url),
      backdrop_url:artwork(row.backdrop_url??row.landscape_poster_url??fallback.backdrop_url??fallback.landscape_poster_url)
    };
  }
  let running=0;
  const pending=[];
  function detail(row) {
    const id=row.id.value;
    return cached('detail:'+id,600000,()=>new Promise((resolve,reject)=>{
      const run=()=>{
        running++;
        request(url('/api/details',{id,p:provider})).then(resolve,reject).finally(()=>{
          running--;pending.shift()?.();
        });
      };
      if(running<4)run();else if(pending.length<64)pending.push(run);else reject(Error('Catalogue busy'));
    }));
  }
  async function page(page) {
    return cached('page:'+page,180000,async()=>{
      const rows=await request(url('/api/home',{tab:'2',page}));
      if(!Array.isArray(rows))throw Error('Invalid catalogue');
      const unique=new Map();
      for(const row of rows)if(normalize(row)&&!unique.has(row.id.value))unique.set(row.id.value,row);
      const items=[...unique.values()].slice(0,32);
      const films=await Promise.all(items.map(async row=>{
        try { return normalize(await detail(row),row) || normalize(row); } catch { return normalize(row); }
      }));
      return {films,nextPage:rows.length?page+1:null};
    });
  }
  async function search(q) {
    const rows=await cached('search:'+q,90000,()=>request(url('/api/search',{q,p:provider})));
    if(!Array.isArray(rows))throw Error('Invalid search response');
    const unique=new Map();
    for(const row of rows)if(normalize(row))unique.set(row.id.value,row);
    return Promise.all([...unique.values()].slice(0,32).map(async row=>{
      try{return normalize(await detail(row),row)||normalize(row);}catch{return normalize(row);}
    }));
  }
  async function available(id) {
    return cached('availability:'+id,45000,async()=>{
      const streams=await request(url('/api/streams',{id:id.slice('moviebox:'.length),p:'moviebox'}));
      return Array.isArray(streams)&&streams.some(stream=>stream.rel||artwork(stream.url)||typeof stream.url==='string'&&stream.url.startsWith('https://'));
    });
  }
  return {page,search,available};
}
