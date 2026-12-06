import {htmlPlayback,setupWatchUrl,youtubePlayback} from './watch-url.js';
import {categories,setupDiscovery} from './discovery.js';

const mseAvailable=typeof globalThis.MediaSource?.isTypeSupported==='function'||
  typeof globalThis.ManagedMediaSource?.isTypeSupported==='function';
const nativeHls=Boolean(document.createElement('video').canPlayType('application/vnd.apple.mpegurl'))&&
  (!mseAvailable||navigator.vendor.startsWith('Apple'));
const hlsAvailable=nativeHls||mseAvailable;
let hlsScript;
const hlsPlayers=new WeakMap();
function loadHls(){
  hlsScript??=new Promise((resolve,reject)=>{
    const script=document.createElement('script');
    script.src='/hls.min.js';
    script.onload=()=>globalThis.Hls?.isSupported()?resolve(globalThis.Hls):reject(Error('HLS is unavailable in this browser.'));
    script.onerror=()=>reject(Error('The HLS player could not load.'));
    document.head.append(script);
  }).catch(error=>{hlsScript=undefined;throw error;});
  return hlsScript;
}
function clearHls(player){
  hlsPlayers.get(player)?.engine?.destroy();
  hlsPlayers.delete(player);
}
const recovery=new WeakMap();
function setMovieSource(player,movie){
  if(movie.format==='hls'&&!hlsAvailable)throw Error('This browser does not support HLS.');
  clearHls(player);
  player.dataset.source=movie.url;
  player.removeEventListener('error',recovery.get(player));
  if(movie.subtitles?.length)player.crossOrigin='anonymous';
  else player.removeAttribute('crossorigin');
  if(movie.format==='hls'&&!nativeHls){
    const state={};
    hlsPlayers.set(player,state);
    player.removeAttribute('src');
    loadHls().then(Hls=>{
      if(hlsPlayers.get(player)!==state)return;
      const engine=new Hls();
      state.engine=engine;
      engine.on(Hls.Events.ERROR,(_,data)=>{
        if(!data.fatal)return;
        if(data.type===Hls.ErrorTypes.NETWORK_ERROR&&!state.retried){state.retried=true;engine.startLoad();}
        else {clearHls(player);player.dispatchEvent(new Event('error'));}
      });
      engine.on(Hls.Events.MANIFEST_PARSED,()=>player.dispatchEvent(new CustomEvent('sol-hls-levels',{detail:engine.levels})));
      engine.attachMedia(player);
      engine.loadSource(movie.url);
    }).catch(()=>{
      if(hlsPlayers.get(player)===state){clearHls(player);player.dispatchEvent(new Event('error'));}
    });
  }else player.src=movie.url;
  attachProviderCaptions(player,movie.url);
  for(const {label,url} of movie.subtitles||[]){
    const track=document.createElement('track');
    track.kind='captions';track.label=label;track.src=url;track.dataset.provider='';
    player.append(track);
  }
  if(movie.format==='mp4'||movie.format==='hls'&&nativeHls){
    const retry=()=>{
      if(player.error?.code!==2)return;
      player.removeEventListener('error',retry);
      const position=player.currentTime;
      const resume=!player.paused;
      setTimeout(()=>{
        if(player.getAttribute('src')!==movie.url||player.error?.code!==2)return;
        player.addEventListener('loadedmetadata',()=>{
          if(player.getAttribute('src')!==movie.url)return;
          if(position>0&&position<player.duration)player.currentTime=position;
          if(resume)player.play().catch(()=>{});
        },{once:true});
        player.load();
      },900);
    };
    recovery.set(player,retry);
    player.addEventListener('error',retry);
  }
}

async function attachProviderCaptions(player,url) {
  player.querySelectorAll('track[data-provider]').forEach(track=>track.remove());
  if(!/^\/api\/rooms\/[a-f0-9]{48}\/video$/.test(url))return;
  const endpoint=url.replace(/video$/,'captions');
  try{
    const tracks=await api(endpoint);
    if(player.getAttribute('src')!==url)return;
    for(const {label,index} of tracks){
      const track=document.createElement('track');
      track.kind='captions';track.label=label;track.dataset.provider='';
      track.src=endpoint+'?track='+index;
      player.append(track);
    }
  }catch{}
}
import {setupLobby,setupTheatre,saveAdmission} from './theatre.js';
const $=id=>document.getElementById(id),video=$('video');
const api=async(path,body,host)=>{const r=await fetch(path,{...(body===undefined?{}:{method:'POST',headers:{'Content-Type':'application/json',...(host?{Authorization:'Bearer '+host}:{})},body:JSON.stringify(body)})});const data=await r.json();if(!r.ok)throw Error(data.error||'Request failed');return data;};
const fail=e=>{$('error').textContent=e.message;};
const params=new URLSearchParams(location.search);
const id=params.get('room');
let soloUrl;
if(!id&&params.get('watch')==='1'){
  try{soloUrl=JSON.parse(sessionStorage.getItem('sol-solo-url'));}catch{}
}
if(!id&&!soloUrl) setupHome();
else{
const base='/api/rooms/'+encodeURIComponent(id),host=id&&sessionStorage.getItem('host:'+id);
const canControl=Boolean(host||soloUrl),stage=$('stage');
let enabled=false,latest=null,polling=false,sending=false,epoch=0,sourceKey,commandUntil=0,seekVersion;
const html=htmlPlayback(video,{load:movie=>setMovieSource(video,movie),destroy:()=>clearHls(video)});
const embedded=youtubePlayback($('youtube-screen'),{
  onReady:()=>{playback();timeline();if(soloUrl)$('status').textContent='Press Play in YouTube';else sync();},
  onState:()=>{playback();timeline();},onError:fail
});
  let player=html,sourceTimer;
if(id)setupTheatre(id,host);
else{
  document.body.classList.add('in-theatre','watch-solo');
  $('leave').onclick=()=>{player.destroy();sessionStorage.removeItem('sol-solo-url');location.assign('/#watch-url');};
}
$('library').hidden=true;$('room').hidden=false;
for(const name of ['toggle','back','forward'])$(name).disabled=!canControl;
window.addEventListener('pagehide',event=>{if(!event.persisted)player.destroy();});
function loadRoomSource(movie){
  const key=movie.youtubeId||movie.url;
  if(sourceKey===key)return;
  sourceKey=key;
  const usesYoutube=movie.format==='youtube';
  clearTimeout(sourceTimer);
  player.destroy();player=usesYoutube?embedded:html;
  $('title').textContent=movie.title;
  $('youtube-screen').hidden=!usesYoutube;
  stage.classList.toggle('youtube-stage',usesYoutube);
  stage.classList.toggle('url-media',movie.kind==='url'||Boolean(soloUrl));
  video.hidden=usesYoutube;
  if(!usesYoutube&&(movie.kind==='url'||soloUrl)){
    sourceTimer=setTimeout(()=>{
      if(video.dataset.source===movie.url&&video.readyState<1){
        fail(Error('The video did not load. Check whether the direct link is still valid and the host permits browser playback.'));
        if(soloUrl)$('status').textContent='Playback unavailable';
      }
    },16000);
  }
  player.load(movie);
}
function sync(){
  if(soloUrl||!latest||!enabled||!player.isReady())return;
  const state=player.getPlaybackState(),duration=player.getDuration();
  if(state==='buffering')return;
  const target=latest.position+(latest.playing?(performance.now()-latest.received)/1000:0);
  if(duration>0&&Number.isFinite(duration)&&target>=duration){player.pause();return;}
  if(duration>0&&Number.isFinite(duration)&&Math.abs(player.getCurrentTime()-target)>(player===embedded?3:1.2)&&
     (player!==embedded||seekVersion!==latest.version||state==='playing')){
    player.seek(target);seekVersion=latest.version;
  }
  if(player===embedded&&performance.now()<commandUntil)return;
  if(latest.playing&&state!=='playing'){
    if(player===embedded)commandUntil=performance.now()+2500;
    player.play().catch(()=>{$('status').textContent='Tap Enable playback';enabled=false;});
  }else if(!latest.playing&&state==='playing'){
    if(player===embedded)commandUntil=performance.now()+1500;
    player.pause();
  }
}
async function poll(){
  if(!id||polling||sending)return;
  polling=true;
  try{
    const revision=epoch,start=performance.now(),s=await api(base);
    if(sending||revision!==epoch)return;
    latest={...s,position:s.position+(s.playing?(performance.now()-start)/2000:0),received:performance.now()};
    loadRoomSource(s.movie);sync();
    if(player===embedded){timeline();playback();}
    $('status').textContent=(host?'Host':'Guest')+' · '+(s.playing?'Playing':'Paused')+' · '+(enabled?'Sync enabled':'Tap Enable playback');
    $('messages').replaceChildren(...s.messages.map(m=>{const p=document.createElement('p');p.textContent=m.name+': '+m.text;return p;}));
  }catch(e){$('status').textContent='Reconnecting…';fail(e);}finally{polling=false;}
}
$('enable').onclick=async()=>{
  if(!player.isReady()&&player===embedded){fail(Error('Wait for YouTube to load, then try again.'));return;}
  try{await player.play();enabled=true;commandUntil=0;sync();}catch(e){fail(e);}
};
video.addEventListener('loadedmetadata',sync);
video.addEventListener('error',()=>{
  const errors={2:'The video connection failed. The link may have expired or the host may block playback.',
    3:'This browser cannot decode the video. Try a compatible MP4 or WebM file.',
    4:'The source could not load. Check the direct link, permission and video format.'};
  fail(Error(errors[video.error?.code]||'The stream could not load. Check expiry and cross-origin playback permissions.'));
});
for(const event of ['playing','canplay'])video.addEventListener(event,()=>{clearTimeout(sourceTimer);$('error').textContent='';});
async function control(playing,position){
  if(!host||sending||!latest)return;
  sending=true;epoch++;
  try{const s=await api(base+'/control',{playing,position},host);latest={...s,received:performance.now()};sync();}
  catch(e){fail(e);}finally{sending=false;}
}
const cinema = $('cinema'), deck = $('deck'), seek = $('seek');
let dragging = false, pointerDown = false, overControls = false, keyboardFocus = false, idleTimer;
function reveal() {
  clearTimeout(idleTimer);
  cinema.classList.remove('idle');
  if (player.getPlaybackState()==='playing' && !pointerDown && !overControls && !keyboardFocus) {
    idleTimer = setTimeout(() => cinema.classList.add('idle'), 3000);
  }
}
cinema.onpointermove = event => { if(event.pointerType === 'mouse') reveal(); };
let gesture, previousTap, tapTimer, feedbackTimer;
const feedback = document.createElement('output');
feedback.className = 'player-feedback';
cinema.append(feedback);
function notice(message) {
  feedback.textContent = message;
  clearTimeout(feedbackTimer);
  feedbackTimer = setTimeout(() => { feedback.textContent = ''; }, 900);
}
cinema.onpointerdown = event => {
  clearTimeout(tapTimer);
  gesture = event.isPrimary && event.pointerType !== 'mouse' && event.target === video
    ? { x:event.clientX, y:event.clientY, hidden:cinema.classList.contains('idle'), at:performance.now() } : null;
  pointerDown = true;
  keyboardFocus = false;
  reveal();
};
video.onpointerup = event => {
  const start = gesture;
  gesture = null;
  if (!start || !event.isPrimary || performance.now()-start.at > 450 ||
      Math.hypot(event.clientX-start.x,event.clientY-start.y)>16) return;
  const rect = video.getBoundingClientRect();
  const direction = event.clientX < rect.left + rect.width/2 ? -1 : 1;
  if (previousTap && previousTap.direction===direction && performance.now()-previousTap.at<300) {
    previousTap = null;
    if(canControl && !sending && Number.isFinite(video.duration)) {
      seekTo(video.currentTime + direction*10);
      notice(direction<0?'−10 s':'+10 s');
    }
    return;
  }
  previousTap = {direction,at:performance.now()};
  tapTimer = setTimeout(()=>{
    previousTap = null;
    if (!enabled) { $('enable').click(); return; }
    if(!start.hidden && !video.paused && !pointerDown) cinema.classList.add('idle');
  },300);
};
function release() { pointerDown = false; reveal(); }
window.addEventListener('pointerup', release);
window.addEventListener('pointercancel', () => { dragging = false; release(); });
deck.onpointerenter = event => { overControls = event.pointerType === 'mouse'; reveal(); };
deck.onpointerleave = () => { overControls = false; reveal(); };
cinema.onfocusin = event => { keyboardFocus = event.target.matches(':focus-visible'); reveal(); };
cinema.onfocusout = () => { keyboardFocus = false; reveal(); };
function state(button, active, label) {
  button.classList.toggle('active', active);
  button.title = label;
  button.setAttribute('aria-label', label);
}
function playback() {
  const playing=player.getPlaybackState()==='playing';
  state($('toggle'),playing,playing?'Pause':'Play');
  youtubeToggle.textContent=(latest?.playing??playing)?'Pause together':'Play together';
  reveal();
}
for (const event of ['play','pause','ended']) video.addEventListener(event, playback);
function time(seconds) {
  const total = Math.floor(Math.max(0, seconds));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor(total / 60) % 60;
  return (hours ? hours + ':' + String(minutes).padStart(2,'0') : minutes) + ':' + String(total % 60).padStart(2,'0');
}
function timeline() {
  const length=player.getDuration();
  const duration=Number.isFinite(length)?length:0;
  seek.disabled=!canControl||!duration;
  youtubeBack.disabled=youtubeForward.disabled=!canControl||!duration;
  seek.max=duration;
  if(!dragging)seek.value=player.getCurrentTime();
  const position = Number(seek.value);
  $('elapsed').textContent = time(position);
  $('remaining').textContent = '−' + time(duration - position);
  seek.setAttribute('aria-valuetext', time(position) + ' of ' + time(duration));
  $('played').style.width = (duration ? 100 * position / duration : 0) + '%';
}
function buffers() {
  const bars = [];
  if (Number.isFinite(video.duration) && video.duration > 0) {
    for (let i=0; i<video.buffered.length; i++) {
      const bar = document.createElement('i');
      bar.style.left = 100 * video.buffered.start(i) / video.duration + '%';
      bar.style.width = 100 * (video.buffered.end(i)-video.buffered.start(i)) / video.duration + '%';
      bars.push(bar);
    }
  }
  $('buffer').replaceChildren(...bars);
}
for (const event of ['timeupdate','durationchange','loadedmetadata','seeked']) video.addEventListener(event,timeline);
for (const event of ['durationchange','loadedmetadata','progress','seeked']) video.addEventListener(event,buffers);
function seekTo(seconds) {
  const duration=player.getDuration();
  if(!canControl||(!latest&&!soloUrl)||sending||!(duration>0)||!Number.isFinite(duration))return;
  const position=Math.min(duration,Math.max(0,seconds));
  player.seek(position);
  control(latest?.playing&&position<duration,position);
}
seek.oninput=()=>{dragging=true;timeline();reveal();};
seek.onchange=()=>{const position=Number(seek.value);dragging=false;seekTo(position);};
seek.onblur=()=>{dragging=false;timeline();};
$('toggle').onclick=async()=>{
  if(!canControl||(!latest&&!soloUrl)||sending||!player.isReady())return;
  const play=player===embedded&&!soloUrl?!latest.playing:player.getPlaybackState()!=='playing';
  try{
    if(play){if(player.getPlaybackState()==='ended')player.seek(0);await player.play();enabled=true;}
    else player.pause();
    if(player===embedded)commandUntil=performance.now()+2500;
    await control(play,player.getCurrentTime());
  }catch(e){fail(e);}
};
$('back').onclick=()=>seekTo(player.getCurrentTime()-10);
$('forward').onclick=()=>seekTo(player.getCurrentTime()+10);
function optionButton(label,action){
  const button=document.createElement('button');button.type='button';button.textContent=label;button.onclick=action;return button;
}
const youtubeTransport=document.createElement('div');
youtubeTransport.className='youtube-transport';
const youtubeBack=optionButton('Back 10 s',()=>$('back').click());
const youtubeToggle=optionButton('Play together',()=>$('toggle').click());
const youtubeForward=optionButton('Forward 10 s',()=>$('forward').click());
youtubeToggle.disabled=!canControl;
youtubeTransport.append(youtubeBack,youtubeToggle,youtubeForward);
document.querySelector('.under-screen').after(youtubeTransport);
const choices=document.createElement('div');
choices.className='watch-choices';
const speed=document.createElement('select');
speed.setAttribute('aria-label','Playback speed');
speed.append(...[0.5,0.75,1,1.25,1.5,2].map(rate=>new Option(rate+'×',rate)));
speed.value='1';speed.hidden=!soloUrl;
speed.onchange=()=>{if(soloUrl)video.playbackRate=Number(speed.value);};
const quality=document.createElement('select');
quality.hidden=true;quality.setAttribute('aria-label','Video quality');
quality.onchange=()=>{const engine=hlsPlayers.get(video)?.engine;if(engine)engine.currentLevel=Number(quality.value);};
video.addEventListener('sol-hls-levels',event=>{
  quality.replaceChildren(new Option('Auto quality',-1),...event.detail.map((level,index)=>
    new Option(level.height?(level.height+'p'):(Math.round(level.bitrate/1000)+' kbps'),index)));
  quality.hidden=event.detail.length<=1;
});
const pip=optionButton('Picture in picture',async()=>{
  try{if(document.pictureInPictureElement)await document.exitPictureInPicture();
    else if(video.requestPictureInPicture)await video.requestPictureInPicture();
    else video.webkitSetPresentationMode('picture-in-picture');}
  catch(error){fail(error);}
});
pip.hidden=!document.pictureInPictureEnabled&&!video.webkitSetPresentationMode;
choices.append(speed,quality,pip);youtubeTransport.after(choices);
function volumeUI() {
  const volume = video.muted ? 0 : video.volume;
  $('volume').value = volume;
  $('volume').style.setProperty('--vol', volume*100+'%');
  state($('mute'), volume === 0, volume === 0 ? 'Unmute' : 'Mute');
}
function volume(value) { player.setVolume(Math.max(0,Math.min(1,value))); player.setMuted(video.volume === 0); volumeUI(); }
$('volume').oninput = event => volume(Number(event.target.value));
$('mute').onclick = () => {
  if (!video.volume) volume(1);
  else video.muted = !video.muted;
  volumeUI();
};
video.addEventListener('volumechange',volumeUI);
function full() { return document.fullscreenElement || document.webkitFullscreenElement || video.webkitDisplayingFullscreen; }
async function fullscreen() {
  try {
    if (full()) {
      if (document.fullscreenElement) await document.exitFullscreen();
      else if (document.webkitFullscreenElement) document.webkitExitFullscreen();
      else video.webkitExitFullscreen();
    } else {
      try {
        if ($('stage').requestFullscreen && document.fullscreenEnabled) await $('stage').requestFullscreen();
        else if (cinema.webkitRequestFullscreen) await $('stage').webkitRequestFullscreen();
        else { $('wide').click(); return; }
      } catch(error) {
        if (!video.webkitEnterFullscreen) throw error;
        $('wide').click();
        return;
      }
      if(matchMedia('(pointer:coarse)').matches && full()) {
        try { await screen.orientation?.lock?.('landscape'); orientationLocked=true; } catch {}
      }
    }
  } catch(e) { fail(e); }
}
let orientationLocked=false;
function fullUI() {
  if (!full() && orientationLocked) { screen.orientation?.unlock?.(); orientationLocked=false; }
  state($('fullscreen'),!!full(),full()?'Exit fullscreen':'Enter fullscreen'); reveal();
}
$('fullscreen').onclick = fullscreen;
$('fullscreen').hidden = !(document.fullscreenEnabled || cinema.webkitRequestFullscreen || video.webkitEnterFullscreen);
for(const event of ['fullscreenchange','webkitfullscreenchange']) document.addEventListener(event,fullUI);
for(const event of ['webkitbeginfullscreen','webkitendfullscreen']) video.addEventListener(event,fullUI);
function subtitleTracks() { return Array.from(video.textTracks).filter(t=>['captions','subtitles'].includes(t.kind)); }
function captionsUI() {
  const tracks = subtitleTracks();
  cinema.classList.toggle('captioned',tracks.some(t=>t.mode==='showing'));
  $('captions').hidden = !tracks.length;
  $('captions').setAttribute('aria-pressed',String(tracks.some(t=>t.mode==='showing')));
}
$('captions').onclick = () => {
  const tracks = subtitleTracks();
  const next = tracks.findIndex(track=>track.mode==='showing')+1;
  tracks.forEach((track,index)=>{track.mode = index===next ? 'showing' : 'disabled';});
  notice(tracks[next]?.label || tracks[next]?.language || (tracks[next]?'Subtitles on':'Subtitles off'));
  captionsUI();
};
for(const event of ['addtrack','removetrack','change']) video.textTracks.addEventListener(event,captionsUI);
document.addEventListener('keydown',event=>{
  if(player===embedded)return;
  if(event.altKey || event.ctrlKey || event.metaKey || event.target.isContentEditable ||
     event.target.closest('input,textarea,select,form,[contenteditable=true]')) return;
  if(event.key===' ' && event.target.closest('button')) return;
  const shortcuts = {' ':()=>$('toggle').click(),k:()=>$('toggle').click(),arrowleft:()=>$('back').click(),
    arrowright:()=>$('forward').click(),arrowup:()=>volume((video.muted?0:video.volume)+0.05),
    arrowdown:()=>volume((video.muted?0:video.volume)-0.05),m:()=>$('mute').click(),f:fullscreen,
    escape:()=>{if(full()) fullscreen();}};
  const action = shortcuts[event.key.toLowerCase()];
  if(action) {event.preventDefault(); reveal(); action();}
});
// Some mobile browsers reserve volume adjustment for hardware buttons.
const probe = document.createElement('video');
probe.volume = 0.5;
$('volume').hidden = Math.abs(probe.volume-0.5)>0.01;
function resumeRoom() { if (!document.hidden) poll(); }
document.addEventListener('visibilitychange',resumeRoom);
window.addEventListener('online',resumeRoom);
window.addEventListener('pageshow',resumeRoom);
screen.orientation?.addEventListener?.('change',resumeRoom);
video.addEventListener('waiting',()=>cinema.classList.add('waiting'));
for(const event of ['playing','canplay','pause','error']) video.addEventListener(event,()=>cinema.classList.remove('waiting'));
timeline(); volumeUI(); captionsUI(); playback();
if(id){
  $('chat').onsubmit=async e=>{e.preventDefault();try{await api(base+'/chat',{name:$('name').value,text:$('message').value});$('message').value='';await poll();}catch(e){fail(e);}};
  await poll();setInterval(poll,1000);
}else{
  $('status').textContent=soloUrl.format==='youtube'?'Loading YouTube…':'Loading video…';
  if(soloUrl.format!=='youtube'){
    video.addEventListener('loadedmetadata',()=>{
      $('status').textContent='Ready';
      player.play().then(()=>{enabled=true;}).catch(()=>{$('status').textContent='Press Play to start';});
    },{once:true});
    video.addEventListener('error',()=>{$('status').textContent='Playback unavailable';});
  }
  loadRoomSource(soloUrl);
}
}


function setupHome() {
  document.body.classList.add('home-page');
  setupLobby();
  setupWatchUrl({api,saveAdmission});
  const icons={
    search:'M21 21l-5-5m2-5a7 7 0 1 1-14 0 7 7 0 0 1 14 0Z',
    play:'m8 5 11 7-11 7z',
    group:'M16 21v-2a4 4 0 0 0-4-4H7a4 4 0 0 0-4 4v2m18 0v-2a4 4 0 0 0-3-4M13 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0m4-4a4 4 0 0 1 0 8',
    add:'M12 5v14M5 12h14',saved:'m5 12 4 4L19 6',back:'m15 5-7 7 7 7',next:'m9 5 7 7-7 7'
  };
  const icon=name=>'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="'+icons[name]+'"/></svg>';
  function button(label,symbol,callback,classes='') {
    const b=document.createElement('button');b.type='button';b.className=classes;
    b.title=label;b.setAttribute('aria-label',label);b.innerHTML=icon(symbol);
    b.onclick=callback;
    return b;
  }
  function metadata(movie) {
    return [movie.year,movie.language,movie.genre,movie.duration,movie.rating].flat().filter(Boolean).join(' · ');
  }
  let catalogue=[],searchResults=[],searchTimer,searchRevision=0,soloRevision=0;
  let regionalCollections=[];
  const regionalFilm=movie=>movie.id.startsWith('tmdb:');
  let saved=new Map();
  try { saved=new Map(JSON.parse(localStorage.getItem('sol-watchlist')||'[]').map(movie=>[movie.id,movie])); } catch {}
  let discovery, activeSolo, featuredIndex=0, slides=[], carouselTimer, touchStart;
  const hero=document.querySelector('.home-hero');
  const carousel=document.createElement('div');
  carousel.className='featured-controls';
  carousel.hidden=true;
  carousel.setAttribute('aria-label','Featured films');
  hero.append(carousel);
  const reduced=matchMedia('(prefers-reduced-motion: reduce)');
  let interacting=false,keyboardWithin=false;
  function scheduleCarousel(){
    clearTimeout(carouselTimer);
    carousel.classList.remove('rotating');
    if(slides.length<2||reduced.matches||interacting||keyboardWithin||document.hidden||
       discovery?.active||document.querySelector('#library dialog[open]'))return;
    void carousel.offsetWidth;
    carousel.classList.add('rotating');
    carouselTimer=setTimeout(()=>rotate(1),6000);
  }
  function rotate(direction){
    if(slides.length<2)return;
    featuredIndex=(featuredIndex+direction+slides.length)%slides.length;
    selectFeature(slides[featuredIndex]);
    carousel.querySelector('output').textContent=(featuredIndex+1)+' / '+slides.length;
    scheduleCarousel();
  }
  function loadCarousel(movies){
    const current=slides[featuredIndex]?.id;
    const withBackdrop=movies.filter(movie=>movie.backdrop_url);
    slides=(withBackdrop.length?withBackdrop:movies).slice(0,8);
    featuredIndex=Math.max(0,slides.findIndex(movie=>movie.id===current));
    carousel.hidden=slides.length<2;
    selectFeature(slides[featuredIndex]);
    const progress=document.createElement('output');
    progress.textContent=(featuredIndex+1)+' / '+slides.length;
    carousel.replaceChildren(button('Previous featured film','back',()=>rotate(-1)),progress,button('Next featured film','next',()=>rotate(1)));
    scheduleCarousel();
  }
  hero.addEventListener('pointerenter',event=>{if(event.pointerType==='mouse'){interacting=true;scheduleCarousel();}});
  hero.addEventListener('pointerleave',()=>{interacting=false;scheduleCarousel();});
  hero.addEventListener('focusin',()=>{keyboardWithin=true;scheduleCarousel();});
  hero.addEventListener('focusout',event=>{if(!hero.contains(event.relatedTarget)){keyboardWithin=false;scheduleCarousel();}});
  hero.addEventListener('touchstart',event=>{if(event.target.closest('button'))return;touchStart=event.touches[0].clientX;interacting=true;scheduleCarousel();},{passive:true});
  hero.addEventListener('touchend',event=>{
    if(touchStart===undefined)return;
    const delta=event.changedTouches[0].clientX-touchStart;
    touchStart=undefined;interacting=false;
    if(Math.abs(delta)>45)rotate(delta<0?1:-1);else scheduleCarousel();
  },{passive:true});
  hero.addEventListener('touchcancel',()=>{touchStart=undefined;interacting=false;scheduleCarousel();});
  document.addEventListener('visibilitychange',scheduleCarousel);
  reduced.addEventListener('change',scheduleCarousel);
  window.addEventListener('hashchange',()=>{carousel.hidden=location.hash==='#video-player'||slides.length<2;scheduleCarousel();});
  let history=new Map();
  try{history=new Map(JSON.parse(localStorage.getItem('sol-continue')||'[]'));}catch{}
  const searchDialog=$('search-dialog'),details=$('details-dialog'),solo=$('solo-dialog');
  function show(dialog) { if(!dialog.open)dialog.showModal();scheduleCarousel(); }
  for(const dialog of $('library').querySelectorAll('dialog')) {
    dialog.querySelector('[data-close]').onclick=()=>dialog.close();
    dialog.addEventListener('close',scheduleCarousel);
    dialog.onclick=event=>{if(event.target===dialog)dialog.close();};
  }
  $('open-search').innerHTML=icon('search');
  $('open-search').onclick=()=>{show(searchDialog);$('search').focus();};
  $('open-join').onclick=()=>{show($('join-party'));$('digits').firstElementChild.focus();};
  const join=$('join-form');
  const submitJoin=join.onsubmit;
  join.onsubmit=async event=>{
    const submit=join.querySelector('button');
    submit.disabled=true;submit.textContent='Joining…';$('join-error').textContent='';
    try{await submitJoin(event);}finally{submit.disabled=false;submit.textContent='Join room';}
  };
  function directSource(movie) { return /^https:\/\//i.test(movie.url||''); }
  const providerSearch=(title,p)=>'/api/moviebox/search?'+new URLSearchParams({q:title,...(p?{p}:{})});
  function playable(movie) { return regionalFilm(movie)?Boolean(movie.playbackId):directSource(movie)||movie.id.includes(':'); }
  async function launch(movie,party) {
    if(regionalFilm(movie)){
      if(!movie.playbackId)return;
      if(movie.playbackId.startsWith('omss:')){
        const place=details.open?$('details-playback'):$('home-status');
        try{
          const options=await api('/api/regional/playback?id='+encodeURIComponent(movie.id));
          const variant=movie.omssVariant||options.variants?.find(item=>item.type==='mp4'||hlsAvailable);
          if(!variant)throw Error('No compatible authorized source is available.');
          const room=await api('/api/rooms',{movie:movie.playbackId,quality:variant.quality||undefined,mediaProvider:variant.provider,format:variant.type});
          if(party){saveAdmission(room);location.assign('/?room='+room.id);}
          else {
            activeSolo=movie;
            $('solo-title').textContent=movie.title;
            show(solo);openVideo(room.movie);
          }
        }catch(error){place.textContent=error.message;}
        return;
      }
      const source=catalogue.find(entry=>entry.id===movie.playbackId);
      return launch({...movie,...source,id:movie.playbackId},party);
    }
    const status=searchDialog.open?$('search-status'):$('home-status');
    const revision=++soloRevision;
    let quality;
    if(movie.id.includes(':')){
      try{
        let availability;
        try{availability=await api('/api/moviebox/availability?id='+encodeURIComponent(movie.id));}
        catch(error){
          if(error.message!=='Film unavailable')throw error;
          await api(providerSearch(movie.title,movie.id.split(':')[0]));
          availability=await api('/api/moviebox/availability?id='+encodeURIComponent(movie.id));
        }
        if(!availability.playable)throw Error(availability.reason==='unsupported_format'?'This title uses an unsupported video format.':'No stream is available for this title.');
        quality=availability.qualities?.includes(movie.preferredQuality)?movie.preferredQuality:undefined;
      }catch(error){
        (details.open?$('details-description'):status).textContent=error.message;return;
      }
    }
    if(!playable(movie))return;
    if(!party) {
      activeSolo=movie;
      show(solo);
      $('solo-title').textContent=movie.title;
      $('solo-status').textContent='Loading video…';
      if(directSource(movie)) { openVideo(movie.url);return; }
    }
    try {
      let room;
      try { room=await api('/api/rooms',{movie:movie.id,quality}); }
      catch(error) {
        if(!movie.id.includes(':')||error.message!=='Unknown movie')throw error;
        const results=await api(providerSearch(movie.title,movie.id.split(':')[0]));
        if(!results.some(result=>result.id===movie.id))throw Error('This saved film is currently unavailable.');
        room=await api('/api/rooms',{movie:movie.id,quality});
      }
      if(party) { saveAdmission(room);location.assign('/?room='+room.id); }
      else if(solo.open&&revision===soloRevision)openVideo('/api/rooms/'+room.id+'/video');
    } catch(error) {
      if(!party){if(revision===soloRevision)$('solo-status').textContent=error.message;}
      else if(details.open)$('details-description').textContent=error.message;
      else status.textContent=error.message;
    }
  }
  function openVideo(source) {
    const v=$('solo-video');
    setMovieSource(v,typeof source==='string'?{url:source}:source);
    v.onloadedmetadata=()=>{const position=history.get(activeSolo?.id)?.position;if(position&&position<v.duration)v.currentTime=position;};
    v.play().catch(()=>{if(solo.open)$('solo-status').textContent='Press Play to start.';});
  }
  $('solo-video').onplaying=()=>$('solo-status').textContent='';
  $('solo-video').onerror=()=>{if(solo.open)$('solo-status').textContent='Video could not load.';};
  function saveProgress(){
    const video=$('solo-video');
    if(!activeSolo||!video.src||!Number.isFinite(video.duration))return;
    const id=activeSolo.id;
    if(video.ended||video.currentTime>=video.duration-1)history.delete(id);
    else if(video.currentTime>1){history.delete(id);history.set(id,{movie:activeSolo,position:video.currentTime});}
    while(history.size>60)history.delete(history.keys().next().value);
    try{localStorage.setItem('sol-continue',JSON.stringify([...history]));}catch{}
  }
  window.addEventListener('pagehide',saveProgress);
  solo.onclose=()=>{saveProgress();activeSolo=null;if(discovery?.active)discovery.refresh();soloRevision++;const v=$('solo-video');clearHls(v);v.pause();v.removeAttribute('src');v.load();};
  function save(movie) {
    if(saved.has(movie.id))saved.delete(movie.id);else saved.set(movie.id,movie);
    try { localStorage.setItem('sol-watchlist',JSON.stringify([...saved.values()])); }
    catch {$('home-status').textContent='My List cannot be saved in this browser.';}
    if(discovery?.active)discovery.refresh();else renderRows();
    renderSearch();
    for(const control of $('library').querySelectorAll('[data-save]')){
      const active=saved.has(control.dataset.save), label=active?'Remove from My List':'Add to My List';
      control.innerHTML=icon(active?'saved':'add');control.title=label;
      control.setAttribute('aria-label',label);control.setAttribute('aria-pressed',String(active));
    }
  }
  function actions(movie,compact=false) {
    const play=button('Play', 'play', e=>run(e,movie,false),'home-primary');
    const party=button('Watch Together','group', e=>run(e,movie,true),'home-secondary');
    play.disabled=party.disabled=!playable(movie);
    if(!compact){play.append('Play');party.append('Watch Together');}
    const active=saved.has(movie.id);
    const pin=button(active?'Remove from My List':'Add to My List',active?'saved':'add',()=>save(movie),'home-pin');
    pin.dataset.save=movie.id;pin.setAttribute('aria-pressed',String(active));
    return [play,party,pin];
  }
  async function run(event,movie,party) {
    const element=event.currentTarget;element.disabled=true;
    try { await launch(movie,party); } finally { element.disabled=false; }
  }
  function artwork(main,source) {
    main.hidden=!source;
    if(source)main.src=source;else main.removeAttribute('src');
    main.onerror=()=>{if(main.getAttribute('src')===source)main.hidden=true;};
  }
  function updateBackdrop(source) {
    const current=$('featured-art');
    if(!source){hero.dataset.backdrop='';current.hidden=true;current.removeAttribute('src');return;}
    if(current.getAttribute('src')===source)return;
    const next=new Image();next.alt='';next.fetchPriority='high';next.className='hero-incoming';
    next.onload=()=>{
      if(next.getAttribute('src')!==hero.dataset.backdrop)return;
      current.after(next);next.id='featured-art';current.removeAttribute('id');
      requestAnimationFrame(()=>requestAnimationFrame(()=>next.classList.remove('hero-incoming')));
      setTimeout(()=>current.remove(),420);
    };
    hero.dataset.backdrop=source;next.src=source;
  }
  function selectFeature(movie) {
    if(!movie) {
      $('featured-title').textContent='No films available';
      $('featured-actions').replaceChildren();
      return;
    }
    $('featured-title').textContent=movie.title;
    $('featured-meta').textContent=metadata(movie);
    $('featured-description').textContent=movie.description||'';
    const backdrop=movie.backdrop_url||movie.backdrop;
    updateBackdrop(backdrop);
    artwork(document.querySelector('.home-surround img'),backdrop);
    const preview=$('featured-preview');
    preview.hidden=!!backdrop||!directSource(movie);
    if(preview.hidden)preview.removeAttribute('src');
    else preview.src=movie.url;
    $('featured-actions').replaceChildren(...actions(movie));
  }
  function openDetails(movie) {
    selectFeature(movie);
    $('details-title').textContent=movie.title;
    $('details-meta').textContent=metadata(movie);
    $('details-description').textContent=movie.description||'';
    const buttons=$('details-actions');
    buttons.replaceChildren(...actions(movie));
    const detailId=movie.id;
    details.dataset.movie=detailId;
    if(regionalFilm(movie)&&(!movie.playbackId||movie.playbackId.startsWith('omss:'))){
      $('details-playback').textContent='Checking playback availability…';
      api('/api/regional/playback?id='+encodeURIComponent(movie.id)).then(({playbackId,variants})=>{
        if(!details.open||details.dataset.movie!==detailId)return;
        const compatible=variants?.filter(item=>item.type==='mp4'||hlsAvailable);
        const allowed=playbackId&&(!variants||compatible.length);
        $('details-playback').textContent=allowed?'':'No compatible authorized playback source is available for this title.';
        buttons.replaceChildren(...actions({...movie,playbackId:allowed?playbackId:null}));
        if(allowed&&compatible?.length){
          const label=document.createElement('label');
          label.textContent='Source and quality ';
          const picker=document.createElement('select');
          picker.append(...compatible.map((item,index)=>new Option([item.provider,item.quality,item.type.toUpperCase()].filter(Boolean).join(' · '),index)));
          const select=()=>buttons.replaceChildren(label,...actions({...movie,playbackId,omssVariant:compatible[Number(picker.value)]}));
          picker.onchange=select;label.append(picker);select();
        }
      }).catch(()=>{
        if(details.open&&details.dataset.movie===detailId)$('details-playback').textContent='Playback availability could not be checked.';
      });
    }else $('details-playback').textContent='';
    if(!regionalFilm(movie)&&movie.id.includes(':'))api('/api/moviebox/availability?id='+encodeURIComponent(movie.id)).then(({qualities})=>{
      if(!details.open||details.dataset.movie!==detailId||!qualities?.length)return;
      const label=document.createElement('label');
      label.textContent='Quality ';
      const picker=document.createElement('select');
      picker.append(new Option('Auto',''),...qualities.map(value=>new Option(value,value)));
      picker.onchange=()=>buttons.replaceChildren(label,...actions({...movie,preferredQuality:picker.value}));
      label.append(picker);buttons.prepend(label);
    }).catch(()=>{});
    show(details);
  }
  function card(movie) {
    const wrap=document.createElement('div');wrap.className='home-card';
    const cover=document.createElement('button');cover.type='button';cover.className='home-cover';
    cover.setAttribute('aria-label','Details for '+movie.title);
    const name=document.createElement('span');name.textContent=movie.title;
    const image=document.createElement('img');image.alt='';image.loading='lazy';image.decoding='async';
    artwork(image,movie.poster_url||movie.poster);
    if(movie.poster_url?.includes('/t/p/')){
      image.srcset=[342,500,780].map(width=>movie.poster_url.replace(/\/t\/p\/[^/]+\//,'/t/p/w'+width+'/')+' '+width+'w').join(',');
      image.sizes='(max-width: 570px) 36vw, 15vw';
    }
    cover.append(name,image);cover.onclick=()=>openDetails(movie);
    const shortcuts=document.createElement('div');shortcuts.className='home-shortcuts';shortcuts.append(...actions(movie,true));
    wrap.append(cover,shortcuts);
    return wrap;
  }
  function renderRows(discoveryRows) {
    const container=$('home-rows');
    const watchlist=['saved-row','My List',[...saved.values()]];
    const otherFilms=catalogue.filter(movie=>!regionalFilm(movie));
    const homeCollections=regionalCollections.map(([key,title,items])=>['regional-'+key.replaceAll('.','-'),title,items]);
    const resume=['resume-row','Continue Watching',[...history.values()].reverse().map(x=>x.movie)];
    const rows=discoveryRows?[...discoveryRows,resume,watchlist]:[...homeCollections,...(otherFilms.length?[['catalogue-row','Movies',otherFilms]]:[]),watchlist,resume];
    for(const section of [...container.children])if(!rows.some(([id])=>id===section.id))section.remove();
    for(const [id,title,movies] of rows) {
      if(id==='resume-row'&&!movies.length){$(id)?.remove();continue;}
      let section=$(id);
      if(!section){section=document.createElement('section');section.id=id;section.className='home-row';container.append(section);}
      container.append(section);
      const last=section.querySelector('.home-carousel')?.scrollLeft||0;
      const heading=document.createElement('h2');heading.textContent=title;
      const rail=document.createElement('div');rail.className='home-carousel';rail.tabIndex=0;rail.setAttribute('aria-label',title);
      rail.append(...movies.map(card));
      const shift=direction=>rail.scrollBy({left:direction*rail.clientWidth*.8,behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'auto':'smooth'});
      rail.onkeydown=event=>{
        if(event.target!==rail||!['ArrowLeft','ArrowRight'].includes(event.key))return;
        event.preventDefault();shift(event.key==='ArrowLeft'?-1:1);
      };
      const prev=button('Previous '+title,'back',()=>shift(-1),'home-arrow prev');
      const next=button('Next '+title,'next',()=>shift(1),'home-arrow next');
      section.replaceChildren(heading,rail,prev,next);
      if(!movies.length){const empty=document.createElement('p');empty.textContent=id==='saved-row'?'Save films here to find them later.':'No films in the catalogue.';rail.replaceWith(empty);}
      const update=()=>{prev.hidden=rail.scrollLeft<2;next.hidden=rail.scrollLeft>=rail.scrollWidth-rail.clientWidth-2;};
      rail.scrollLeft=last;rail.onscroll=update;
      requestAnimationFrame(update);
    }
  }
  function renderSearch() { $('search-results').replaceChildren(...searchResults.map(card)); }
  async function search(query,revision) {
    const selected=discovery?.active?discovery.provider:undefined;
    const local=catalogue.filter(movie=>(!selected||selected==='regional'&&regionalFilm(movie))&&movie.title.toLowerCase().includes(query.toLowerCase()));
    searchResults=local;renderSearch();
    if(selected==='regional'){
      $('search-status').textContent=local.length?'':'No matching Malayalam films.';
      return;
    }
    $('search-status').textContent='Searching provider…';
    if(!local.length){
      for(let i=0;i<4;i++){const skeleton=document.createElement('div');skeleton.className='home-skeleton';$('search-results').append(skeleton);}
    }
    try {
      const remote=await api(providerSearch(query,discovery?.active?discovery.provider:undefined));
      if(revision!==searchRevision)return;
      searchResults=[...local,...remote.filter(movie=>!local.some(other=>other.id===movie.id))];
      renderSearch();
      $('search-status').textContent=searchResults.length?'':'No matching films.';
    } catch(error) {
      if(revision!==searchRevision)return;
      renderSearch();$('search-status').textContent=local.length?'':error.message;
    }
  }
  function schedule(immediate=false) {
    clearTimeout(searchTimer);
    const query=$('search').value.trim(),revision=++searchRevision;
    if(!query){searchResults=[];renderSearch();$('search-status').textContent='';return;}
    if(immediate)search(query,revision);else searchTimer=setTimeout(()=>search(query,revision),350);
  }
  $('moviebox-search').onsubmit=event=>{event.preventDefault();schedule(true);};
  $('search').oninput=()=>schedule();
  window.addEventListener('resize',()=>{for(const rail of $('home-rows').querySelectorAll('.home-carousel'))rail.onscroll();});
  const homeSlides=()=>regionalCollections[0]?.[2]||catalogue;
  discovery=setupDiscovery({api,selectFeature,onProviderChange:()=>{if(searchDialog.open)schedule(true);},
    restoreHome:()=>{loadCarousel(homeSlides());renderRows();},renderRows,regionalRows:()=>regionalCollections,loadRegionalCarousel:loadCarousel});
  function updateHome(movies) {
    catalogue=[...new Map([...catalogue,...movies].map(movie=>[movie.id,movie])).values()];
    if(discovery.active)return;
    loadCarousel(homeSlides());
    renderRows();
  }
  api('/api/movies').then(updateHome).catch(error=>{$('home-status').textContent=error.message;});
  api('/api/moviebox/catalogue?page=0').then(({films})=>updateHome(films)).catch(()=>{});
  api('/api/regional/malayalam').then(({films,rows,incomplete})=>{
    const indexed=new Map(films.map(film=>[film.id,film]));
    regionalCollections=rows.map(({key,title,ids})=>[key,title,ids.map(id=>indexed.get(id)).filter(Boolean)]).filter(([, ,items])=>items.length);
    updateHome(films);
    if(discovery.active&&discovery.provider==='regional')discovery.refresh();
    if(searchDialog.open)schedule(true);
    $('home-status').textContent=incomplete?'Some Malayalam collections are temporarily unavailable.':'';
  }).catch(error=>{
    $('home-status').textContent=error.message;
  });
}
