const origin='https://rohithselvaraj.github.io/Nuvio-Regional-Catalog/catalog/movie/';
const collections=[
  ['new','Latest Malayalam Movies'],['popular','Popular'],['top_rated','Top Rated'],
  ['genre.10749','Romance'],['genre.28','Action'],['genre.35','Comedy'],
  ['genre.53','Thriller'],['genre.27','Horror'],['genre.878','Science Fiction']
];
const hour=3600000;
const artwork=value=>typeof value==='string'&&/^https:\/\/image\.tmdb\.org\/t\/p\/w\d+\/[\w.-]+\.(jpg|png|webp)$/i.test(value)?value:undefined;

function normalize(entry){
  if(entry?.type!=='movie'||!/^tmdb:[1-9]\d{0,11}$/.test(entry.id)||typeof entry.name!=='string'||!entry.name.trim())return;
  const numericRating=Number(entry.imdbRating);
  return {
    id:entry.id,title:entry.name.trim().slice(0,240),language:['Malayalam'],
    description:typeof entry.description==='string'?entry.description.slice(0,1500):undefined,
    year:Number.isInteger(entry.year)&&entry.year>=1880&&entry.year<=2100?entry.year:undefined,
    release_date:typeof entry.releaseInfo==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(entry.releaseInfo)?entry.releaseInfo:undefined,
    rating:Number.isFinite(numericRating)&&numericRating>0&&numericRating<=10?numericRating:undefined,
    genre:Array.isArray(entry.genres)?entry.genres.filter(value=>typeof value==='string').slice(0,20):[],
    poster_url:artwork(entry.poster),backdrop_url:artwork(entry.background)
  };
}

export function regionalCatalogue({request=fetch,now=Date.now}={}){
  const cache=new Map();
  let refresh,nextRefresh=0;
  async function update(){
    const entries=await Promise.allSettled(collections.map(async ([key])=>{
      const response=await request(origin+'regional.movie.ml.'+key+'.json',{
        redirect:'error',signal:AbortSignal.timeout(5000),headers:{Accept:'application/json'}
      });
      if(!response.ok){await response.body?.cancel();throw Error('Regional feed unavailable');}
      const {metas}=await response.json();
      if(!Array.isArray(metas))throw Error('Invalid regional feed');
      const ids=new Set();
      const films=[];
      for(const entry of metas.slice(0,1000)){
        const movie=normalize(entry);
        if(!movie||ids.has(movie.id))continue;
        ids.add(movie.id);films.push(movie);
      }
      return films;
    }));
    let incomplete=false;
    entries.forEach((entry,index)=>{
      if(entry.status==='fulfilled')cache.set(collections[index][0],entry.value);
      else incomplete=true;
    });
    nextRefresh=now()+(incomplete?60000:6*hour);
    return incomplete;
  }
  let incomplete=false;
  return async function read(){
    if(now()>=nextRefresh&&!refresh){
      refresh=update().then(value=>{incomplete=value;}).finally(()=>{refresh=undefined;});
    }
    if(!cache.size&&refresh)await refresh;
    const films=new Map(), rows=[];
    for(const [key,title] of collections){
      const entries=cache.get(key);
      if(!entries)continue;
      rows.push({key,title,ids:entries.map(film=>film.id)});
      for(const film of entries){
        const previous=films.get(film.id);
        if(!previous)films.set(film.id,film);
        else if((!previous.poster_url&&film.poster_url)||(!previous.backdrop_url&&film.backdrop_url))
          films.set(film.id,{...previous,poster_url:previous.poster_url||film.poster_url,backdrop_url:previous.backdrop_url||film.backdrop_url});
      }
    }
    return {films:[...films.values()],rows,incomplete,refreshing:Boolean(refresh)};
  };
}
