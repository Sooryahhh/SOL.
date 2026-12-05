const languages=[
  ['Malayalam','ml','mal'],['Tamil','ta','tam'],['Hindi','hi','hin'],['English','en','eng']
];
const genres=[
  ['Romance','romance'],['Action','action'],['Comedy','comedy'],['Thriller','thriller'],
  ['Horror','horror'],['Science Fiction','science fiction','sci fi','scifi'],
  ['Family & Animation','family','animation']
];
const normalize=value=>String(value).toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
const values=value=>(Array.isArray(value)?value:[value]).filter(Boolean).flatMap(item=>String(item).split(/[,|/]/)).map(normalize);

export function categories(films) {
  const date=film=>film.release_date||String(film.year||'');
  const latest=films.filter(date).sort((a,b)=>date(b).localeCompare(date(a)));
  return [
    ['Latest','Latest Movies',latest],
    ...languages.map(([label,...aliases])=>[label,label+' Movies',films.filter(f=>values(f.language).some(v=>[label.toLowerCase(),...aliases].includes(v)))]),
    ...genres.map(([label,...aliases])=>[label,label,films.filter(f=>values(f.genre).some(v=>aliases.includes(v)))])
  ].filter(([, ,movies])=>movies.length);
}
export function setupDiscovery({api,selectFeature,restoreHome,renderRows}) {
  const tab=document.getElementById('video-player-tab'), controls=document.getElementById('discovery-controls');
  const navigation=document.getElementById('discovery-categories'),load=document.getElementById('discovery-more');
  const status=document.getElementById('discovery-status');
  const films=new Map();
  let page=0,loading=false,active=false,selection=sessionStorage.getItem('sol-discovery-category')||'All';
  function update() {
    if(!active)return;
    const all=[...films.values()], available=categories(all);
    navigation.replaceChildren();
    for(const name of ['All',...available.map(([label])=>label)]){
      const button=document.createElement('button');button.type='button';
      button.textContent=name;button.setAttribute('aria-pressed',String(name===selection || name==='All'&&!available.some(([label])=>label===selection)));
      button.onclick=()=>{selection=name;sessionStorage.setItem('sol-discovery-category',name);update();navigation.querySelector('[aria-pressed=true]')?.focus();};
      navigation.append(button);
    }
    const matched=available.find(([label])=>label===selection);
    const shown=matched?matched[2]:all;
    if(shown.length)selectFeature(shown.find(movie=>movie.backdrop_url)||shown[0]);
    else selectFeature();
    const rows=matched?[matched]:[['Catalogue','MovieBox Catalogue',all],...available];
    renderRows(rows.filter(([, ,movies])=>movies.length).map(([label,title,movies])=>['discovery-'+label.replace(/\W+/g,'-'),title,movies]));
    load.hidden=page===null;
  }
  async function more() {
    if(loading||page===null)return;
    loading=true;load.disabled=true;
    controls.classList.add('loading');
    status.textContent='Loading MovieBox films…';
    try {
      const data=await api('/api/moviebox/catalogue?page='+page);
      const before=films.size;
      for(const item of data.films)films.set(item.id,item);
      page=films.size===before?null:data.nextPage;
      status.textContent=films.size?'':'MovieBox returned no films.';
      update();
    } catch(error){status.textContent=error.message;}
    finally{loading=false;load.disabled=false;controls.classList.remove('loading');}
  }
  function route() {
    const next=location.hash==='#video-player';
    if(next===active)return;
    active=next;controls.hidden=!active;
    tab.toggleAttribute('aria-current',active);
    document.querySelector('.home-links a[href="#library"]').toggleAttribute('aria-current',!active);
    if(active){update();if(!films.size)more();}
    else {load.hidden=true;restoreHome();}
  }
  load.onclick=more;
  window.addEventListener('hashchange',route);
  route();
  return {get active(){return active;},refresh:update,find:id=>films.get(id)};
}
