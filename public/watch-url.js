import {watchSource} from './watch-source.js';

const recentKey='sol-recent-video-links';
export function setupWatchUrl({api,saveAdmission}){
  const byId=id=>document.getElementById(id);
  const form=byId('url-form'),url=byId('watch-link'),title=byId('watch-title'),format=byId('watch-format');
  const status=byId('watch-status'),type=byId('watch-source-type'),recent=byId('watch-recent');
  let history=[];
  function route(){
    const active=location.hash==='#watch-url';
    byId('watch-url').hidden=!active;
    byId('library').classList.toggle('url-page',active);
    byId('watch-url-tab').toggleAttribute('aria-current',active);
    if(active)document.querySelector('.home-links a[href="#library"]').removeAttribute('aria-current');
  }
  window.addEventListener('hashchange',route);
  queueMicrotask(route);
  try{const stored=JSON.parse(localStorage.getItem(recentKey)||'[]');if(Array.isArray(stored))history=stored.slice(0,8);}catch{}
  function redraw(){
    recent.replaceChildren();
    for(const item of history){
      if(typeof item?.url!=='string'||typeof item.title!=='string')continue;
      const button=document.createElement('button');
      button.type='button';button.textContent=item.title;
      button.onclick=()=>{url.value=item.url;title.value=item.title;format.value=item.format;update();url.focus();};
      recent.append(button);
    }
    byId('watch-history').hidden=!recent.children.length;
  }
  function store(){
    try{localStorage.setItem(recentKey,JSON.stringify(history));}catch{}
    redraw();
  }
  function update(){
    if(!url.value.trim()){type.textContent='';return;}
    try{
      const media=watchSource(url.value,format.value,title.value);
      type.textContent={mp4:'MP4',webm:'WebM',mov:'MOV',hls:'HLS',youtube:'YouTube'}[media.format];
    }catch{type.textContent='Source format can be selected below.';}
  }
  form.addEventListener('input',update);
  byId('watch-clear').onclick=()=>{form.reset();status.textContent='';update();url.focus();};
  byId('watch-clear-history').onclick=()=>{history=[];store();};
  form.onsubmit=async event=>{
    event.preventDefault();
    const buttons=form.querySelectorAll('button');
    for(const button of buttons)button.disabled=true;
    status.textContent='Checking link…';
    form.setAttribute('aria-busy','true');
    try{
      const payload={url:url.value,format:format.value,title:title.value};
      const parsed=watchSource(payload.url,payload.format,payload.title);
      const party=event.submitter?.value==='party';
      const response=await api(party?'/api/rooms':'/api/watch/validate',party?{media:payload}:payload);
      const link=parsed.youtubeId?'https://www.youtube.com/'+(parsed.live?'live/'+parsed.youtubeId:'watch?v='+parsed.youtubeId):parsed.url;
      if(parsed.youtubeId||!new URL(link).search){
        history=[{url:link,title:parsed.title,format:payload.format},...history.filter(item=>item?.url!==link)].slice(0,8);
        store();
      }
      if(party){saveAdmission(response);location.assign('/?room='+response.id);}
      else {sessionStorage.setItem('sol-solo-url',JSON.stringify(response));location.assign('/?watch=1');}
    }catch(error){status.textContent=error.message;}
    finally{form.removeAttribute('aria-busy');for(const button of buttons)button.disabled=false;}
  };
  redraw();
}

export function htmlPlayback(video,{load,destroy}){
  return {
    load, destroy, play:()=>video.play(), pause:()=>video.pause(), seek:time=>{video.currentTime=time;},
    getCurrentTime:()=>video.currentTime, getDuration:()=>video.duration,
    getPlaybackState:()=>video.ended?'ended':video.paused?'paused':video.readyState<3?'buffering':'playing',
    isReady:()=>video.readyState>=1,
    setVolume:value=>{video.volume=value;},setMuted:value=>{video.muted=value;}
  };
}

let ytApi;
function getYouTube(){
  if(globalThis.YT?.Player)return Promise.resolve(globalThis.YT);
  ytApi??=new Promise((resolve,reject)=>{
    const script=document.createElement('script');
    const timer=setTimeout(()=>reject(Error('YouTube took too long to load. Reload to retry.')),12000);
    globalThis.onYouTubeIframeAPIReady=()=>{clearTimeout(timer);resolve(globalThis.YT);};
    script.src='https://www.youtube.com/iframe_api';
    script.onerror=()=>{clearTimeout(timer);reject(Error('YouTube could not load.'));};
    document.head.append(script);
  }).catch(error=>{ytApi=undefined;throw error;});
  return ytApi;
}

export function youtubePlayback(container,{onReady,onState,onError}){
  const errors={2:'Invalid YouTube video ID.',5:'YouTube could not play this video in this browser.',
    100:'This YouTube video is private, removed, or unavailable.',
    101:'The video owner does not allow embedding.',150:'The video owner does not allow embedding.',
    153:'YouTube could not verify the embedding site.'};
  let player,ready=false,generation=0,timer,live=false,failed=false;
  function destroy(){
    generation++;clearTimeout(timer);ready=false;failed=false;
    player?.destroy();player=undefined;container.replaceChildren();
  }
  const state=()=>({0:'ended',1:'playing',2:'paused',3:'buffering',5:'paused'})[player?.getPlayerState?.()]||'paused';
  return {
    async load(media){
      destroy();
      live=media.live;
      const current=generation;
      const report=message=>{if(current!==generation)return;clearTimeout(timer);failed=true;onError(Error(message));};
      try{
        const YT=await getYouTube();
        if(current!==generation)return;
        const iframe=document.createElement('iframe');
        iframe.title='YouTube video player';
        iframe.allow='autoplay; encrypted-media; fullscreen; picture-in-picture';
        iframe.allowFullscreen=true;iframe.referrerPolicy='strict-origin-when-cross-origin';
        const vars=new URLSearchParams({enablejsapi:'1',origin:location.origin,controls:'1',playsinline:'1',rel:'0'});
        iframe.src='https://www.youtube.com/embed/'+media.youtubeId+'?'+vars;
        container.append(iframe);
        timer=setTimeout(()=>report('YouTube did not initialize. Check network or embedding restrictions.'),12000);
        player=new YT.Player(iframe,{events:{
          onReady:()=>{if(current!==generation)return;clearTimeout(timer);ready=true;onReady();},
          onStateChange:()=>{if(current===generation)onState(state());},
          onAutoplayBlocked:()=>{if(current===generation)onError(Error('Press Play in the YouTube player to enable playback.'));},
          onError:event=>report(errors[event.data]||'YouTube could not play this source.')
        }});
      }catch(error){report(error.message);}
    },
    play:async()=>{if(ready)player.playVideo();},pause:()=>{if(ready)player.pauseVideo();},
    seek:time=>{if(ready&&!live)player.seekTo(time,true);},
    getCurrentTime:()=>ready?Number(player.getCurrentTime())||0:0,
    getDuration:()=>ready&&!live?Number(player.getDuration())||0:0,
    getPlaybackState:state,isReady:()=>ready&&!failed,
    setVolume:value=>{if(ready)player.setVolume(value*100);},
    setMuted:value=>{if(ready)(value?player.mute():player.unMute());},destroy
  };
}
