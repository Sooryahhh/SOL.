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
export function setupDiscovery({api,selectFeature,restoreHome,renderRows,onProviderChange,regionalRows,loadRegionalCarousel}) {
  const tab=document.getElementById('video-player-tab'), controls=document.getElementById('discovery-controls');
  const navigation=document.getElementById('discovery-categories'),load=document.getElementById('discovery-more');
  const status=document.getElementById('discovery-status');
  const picker=document.getElementById('discovery-provider');
  const films=new Map();
  let page=null,loading=false,active=false,selection=sessionStorage.getItem('sol-discovery-category')||'All';
  let providers, provider, revision=0;
  function update() {
    if(!active)return;
    const all=[...films.values()], regional=provider?.id==='regional';
    const available=regional?regionalRows():categories(all);
    navigation.replaceChildren();
    for(const name of ['All',...available.map(([label])=>label)]){
      const button=document.createElement('button');button.type='button';
      button.textContent=regional?available.find(([key])=>key===name)?.[1]||name:name;
      button.setAttribute('aria-pressed',String(name===selection || name==='All'&&!available.some(([label])=>label===selection)));
      button.onclick=()=>{selection=name;sessionStorage.setItem('sol-discovery-category',name);update();navigation.querySelector('[aria-pressed=true]')?.focus();};
      navigation.append(button);
    }
    const matched=available.find(([label])=>label===selection);
    const shown=matched?matched[2]:all;
    if(regional)loadRegionalCarousel(matched?shown:available[0]?.[2]||[]);
    else if(shown.length)selectFeature(shown.find(movie=>movie.backdrop_url)||shown[0]);
    else selectFeature();
    const rows=matched?[matched]:regional?available:[['Catalogue',provider?.label||'Catalogue',all],...available];
    renderRows(rows.filter(([, ,movies])=>movies.length).map(([label,title,movies])=>['discovery-'+label.replace(/\W+/g,'-'),title,movies]));
    load.hidden=page===null;
  }
  async function more() {
    if(loading||page===null||!provider?.homepage)return;
    const request=revision;
    loading=true;load.disabled=true;
    controls.classList.add('loading');
    status.textContent='Loading films…';
    try {
      const data=await api('/api/moviebox/catalogue?page='+page+'&p='+encodeURIComponent(provider.id));
      if(request!==revision)return;
      const before=films.size;
      for(const item of data.films)films.set(item.id,item);
      page=films.size===before?null:data.nextPage;
      status.textContent=films.size?'':'The provider returned no films.';
      update();
    } catch(error){if(request===revision)status.textContent=error.message;}
    finally{if(request===revision){loading=false;load.disabled=false;controls.classList.remove('loading');}}
  }
  function choose(id){
    provider=providers.find(entry=>entry.id===id);
    if(!provider)return;
    sessionStorage.setItem('sol-provider',id);
    revision++;films.clear();loading=false;load.disabled=false;controls.classList.remove('loading');
    page=provider.homepage?0:null;
    status.textContent=provider.homepage||provider.id==='regional'?'':'Use Search to find films from '+provider.label+'.';
    update();more();onProviderChange();
  }
  picker.onchange=()=>choose(picker.value);
  async function initProviders(){
    try{
      const media=await api('/api/moviebox/providers').catch(()=>[]);
      providers=[{id:'regional',label:'Malayalam catalogue'},...media];
      picker.replaceChildren(...providers.map(entry=>new Option(entry.label,entry.id)));
      picker.parentElement.hidden=!media.length;
      const saved=sessionStorage.getItem('sol-provider');
      picker.value=providers.some(entry=>entry.id===saved)?saved:providers[0].id;
      choose(picker.value);
    }catch(error){page=null;status.textContent=error.message;update();}
  }
  function route() {
    const next=location.hash==='#video-player';
    if(next===active)return;
    active=next;controls.hidden=!active;
    tab.toggleAttribute('aria-current',active);
    document.querySelector('.home-links a[href="#library"]').toggleAttribute('aria-current',!active);
    if(active){update();if(!providers)initProviders();else if(!films.size)more();}
    else {load.hidden=true;restoreHome();}
  }
  load.onclick=more;
  window.addEventListener('hashchange',route);
  route();
  return {get active(){return active;},get provider(){return provider?.id;},refresh:update,find:id=>films.get(id)};
}
