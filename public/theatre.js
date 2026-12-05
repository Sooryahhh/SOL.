const $ = id=>document.getElementById(id);
async function post(path,body,key,keepalive=false) {
  const response=await fetch(path,{method:'POST',keepalive,headers:{'Content-Type':'application/json',...(key?{Authorization:'Bearer '+key}:{})},body:JSON.stringify(body)});
  const result=await response.json();
  if(!response.ok)throw Error(result.error||'Connection failed');
  return result;
}
export function saveAdmission(room){
  sessionStorage.setItem('member:'+room.id,JSON.stringify({key:room.member,id:room.peer}));
  if(room.host)sessionStorage.setItem('host:'+room.id,room.host);
}
export function setupLobby(){
  const digits=[];
  for(let i=0;i<6;i++){
    const input=document.createElement('input');
    input.inputMode='numeric';input.pattern='[0-9]';input.required=true;
    input.autocomplete=i===0?'one-time-code':'off';
    input.setAttribute('aria-label','Digit '+(i+1));
    const distribute=text=>{
      const values=text.replace(/\D/g,'').slice(0,6-i);
      input.value='';
      [...values].forEach((c,j)=>digits[i+j].value=c);
      digits[Math.min(5,i+values.length)].focus();$('join-error').textContent='';
    };
    input.oninput=()=>distribute(input.value);
    input.onpaste=e=>{e.preventDefault();distribute(e.clipboardData.getData('text'));};
    input.onfocus=()=>input.select();
    input.onkeydown=e=>{if(e.key==='Backspace'&&!input.value&&i){e.preventDefault();digits[i-1].value='';digits[i-1].focus();}};
    digits.push(input);$('digits').append(input);
  }
  $('join-form').onsubmit=async e=>{
    e.preventDefault();try{const r=await post('/api/join',{code:digits.map(d=>d.value).join('')});saveAdmission(r);location.assign('/?room='+r.id);}
    catch(error){$('join-error').textContent=error.message;}
  };
}
const icons={
 mic:'M9 5a3 3 0 0 1 6 0v7a3 3 0 0 1-6 0z M5 11v1a7 7 0 0 0 14 0v-1 M12 19v3m-4 0h8',
 cam:'M3 6h12v12H3z M15 10l6-4v12l-6-4',deaf:'M3 16v-4a9 9 0 0 1 18 0v4 M3 13h4v7H3z M17 13h4v7h-4z',
 'chat-tab':'M3 4h18v13H9l-6 4z','people-tab':'M5 21v-2a6 6 0 0 1 12 0v2 M15 8a4 4 0 1 1-8 0 4 4 0 0 1 8 0 M18 5a4 4 0 0 1 0 7m1 3q3 1 3 5',
 wide:'M2 5h20v14H2z M5 8h3m8 8h3',hangup:'M2 14q10-11 20 0l-2 4-5-2v-3q-3-1-6 0v3l-5 2z',
 rotate:'M4 10a8 8 0 1 1 1 8 M4 4v6h6','close-panel':'M6 6l12 12M18 6 6 18'
};
function iconButtons(){
  for(const [id,path] of Object.entries(icons))$(id).innerHTML='<svg viewBox="0 0 24 24" aria-hidden="true"><path d="'+path+'"/></svg>';
}
function label(id,title,on){const b=$(id);b.title=title;b.setAttribute('aria-label',title);b.setAttribute('aria-pressed',String(on));}
export function setupTheatre(roomId,host){
  document.body.classList.add('in-theatre');iconButtons();
  const member=JSON.parse(sessionStorage.getItem('member:'+roomId)||'null');
  const path='/api/rooms/'+roomId+'/social';
  const send=body=>post(path,body,member?.key);
  let closed=false,inCall=false,deaf=false,epoch='',ack=0,busy=false,ice=[],people=[],facing='user',audioContext;
  const peers=new Map(),tiles=new Map(),meters=new Map(),volumes=new Map();
  const tracks={audio:null,video:null};
  const report=error=>{$('call-error').textContent=error.message;};
  const protect=fn=>async()=>{try{$('call-error').textContent='';await fn();}catch(e){report(e);}};
  function panel(which,force=false){
    const peopleTab=which==='people',open=force||$('side').hidden||$('people-panel').hidden===peopleTab;
    $('side').hidden=!open;$('people-panel').hidden=!peopleTab;$('chat-panel').hidden=peopleTab;
    $('panel-title').textContent=peopleTab?'Participants':'Room chat';
  }
  $('chat-tab').onclick=()=>panel('chat');$('people-tab').onclick=()=>panel('people');$('count').onclick=()=>panel('people',true);
  $('close-panel').onclick=()=>$('side').hidden=true;
  if(matchMedia('(max-width:760px)').matches)$('side').hidden=true;
  $('wide').onclick=()=>{const on=$('stage').classList.toggle('expanded');label('wide','Theatre mode',on);};
  document.addEventListener('keydown',e=>{if(e.key==='Escape'&&!document.fullscreenElement)$('stage').classList.remove('expanded');});
  const comms=document.createElement('button');
  comms.type='button';comms.id='comms-toggle';comms.title='Communication controls';comms.setAttribute('aria-label',comms.title);
  comms.innerHTML=$('chat-tab').innerHTML;
  $('stage').append(comms);
  comms.onclick=()=>{$('stage').classList.toggle('tools-open');};
  $('view').onchange=()=>{
    $('stage').dataset.mode=$('view').value;
    $('stage').classList.remove('tools-open');
    if($('view').value==='cinema')$('side').hidden=true;
  };
  let corner=0,drag;
  function dockCorner(){const t=$('tiles');t.style.left='';t.style.top='';t.dataset.corner=String(corner);}
  $('move').onpointerdown=e=>{const r=$('tiles').getBoundingClientRect();drag={x:e.clientX,y:e.clientY,l:r.left,t:r.top,moved:false};e.currentTarget.setPointerCapture(e.pointerId);};
  $('move').onpointermove=e=>{
    if(!drag)return;const dx=e.clientX-drag.x,dy=e.clientY-drag.y;if(Math.abs(dx)+Math.abs(dy)<6)return;
    drag.moved=true;const tile=$('tiles'),r=tile.parentElement.getBoundingClientRect();
    tile.style.left=Math.max(0,Math.min(r.width-tile.offsetWidth,drag.l+dx-r.left))+'px';
    tile.style.top=Math.max(0,Math.min(Math.max(0,r.height-tile.offsetHeight-reserve()),drag.t+dy-r.top))+'px';
  };
  function reserve(){return Math.max(110,$('deck').offsetHeight+12);}
  $('move').onclick=()=>{if(!drag?.moved){corner=(corner+1)%4;dockCorner();}drag=null;};
  $('move').onpointercancel=()=>{drag=null;};
  $('size').onclick=()=>{$('tiles').classList.toggle('large');dockCorner();};
  $('minimize').onclick=()=>{const small=$('tiles').classList.toggle('small');$('minimize').textContent=small?'+':'−';};
  window.addEventListener('resize',dockCorner);
  $('invite').onclick=async()=>{const code=$('room-code').textContent;if(!/^\d{6}$/.test(code))return;
    try{await navigator.clipboard.writeText(code);$('call-state').textContent='Room code copied';}catch{prompt('Copy room code',code);}};
  $('rotate').hidden=!host;
  $('rotate').onclick=protect(async()=>{$('room-code').textContent=(await send({action:'rotate',host})).code;});
  $('leave').onclick=()=>{dispose();location.assign('/');};
  if(!member){report(Error('Open the catalogue and join with a current room code to use calls.'));return;}
  const nameKey='sol-display-name';
  $('display-name').value=$('name').value=sessionStorage.getItem(nameKey)||(host?'Host':'Guest');
  for(const id of ['name','display-name'])$(id).onchange=()=>{
    const value=$(id).value.trim().slice(0,40)||(host?'Host':'Guest');
    $('name').value=$('display-name').value=value;sessionStorage.setItem(nameKey,value);
  };
  function tile(id){
    if(tiles.has(id))return tiles.get(id);
    const div=document.createElement('figure'),v=document.createElement('video'),initial=document.createElement('span'),caption=document.createElement('figcaption');
    v.autoplay=true;v.playsInline=true;v.muted=id===member.id||deaf;v.volume=volumes.get(id)??1;
    div.append(v,initial,caption);$('feeds').append(div);
    const entry={div,v,initial,caption};tiles.set(id,entry);return entry;
  }
  function meter(id,stream){
    const old=meters.get(id);old?.source.disconnect();meters.delete(id);
    if(!audioContext||!stream.getAudioTracks().length)return;
    const source=audioContext.createMediaStreamSource(stream),analyser=audioContext.createAnalyser();
    analyser.fftSize=256;source.connect(analyser);meters.set(id,{source,analyser,samples:new Uint8Array(256)});
  }
  function removeTile(id){meters.get(id)?.source.disconnect();meters.delete(id);tiles.get(id)?.div.remove();tiles.delete(id);}
  function drop(id){const p=peers.get(id);if(p){p.pc.onconnectionstatechange=null;p.pc.close();peers.delete(id);}removeTile(id);}
  function refreshButtons(){
    const mic=!!tracks.audio?.enabled;
    label('mic',mic?'Mute microphone':inCall?'Unmute microphone':'Join voice',mic);
    label('cam',tracks.video?'Turn camera off':'Turn camera on',!!tracks.video);
    label('deaf',deaf?'Undeafen':'Deafen',deaf);
    $('hangup').disabled=!inCall;$('deaf').disabled=!inCall;$('switch-camera').hidden=!tracks.video;
    $('tiles').hidden=!inCall;
  }
  function createPeer(person,initiator){
    const pc=new RTCPeerConnection({iceServers:ice});
    const peer={pc,epoch:person.epoch,remote:new MediaStream(),senders:{}};
    peers.set(person.id,peer);
    if(initiator)for(const kind of ['audio','video'])peer.senders[kind]=pc.addTransceiver(tracks[kind]||kind,{direction:'sendrecv'}).sender;
    pc.ontrack=e=>{peer.remote.addTrack(e.track);const el=tile(person.id).v;el.srcObject=peer.remote;el.play().catch(()=>{});meter(person.id,peer.remote);};
    pc.onconnectionstatechange=()=>{
      if(pc.connectionState==='failed')restartCall();
      if(pc.connectionState==='disconnected'){
        setTimeout(()=>{if(peers.get(person.id)===peer && pc.connectionState==='disconnected')restartCall();},6000);
      }
      render();
    };
    return peer;
  }
  async function describe(peer,id,type){
    const pc=peer.pc;
    await pc.setLocalDescription(type==='offer'?await pc.createOffer():await pc.createAnswer());
    if(pc.iceGatheringState!=='complete')await new Promise(resolve=>{
      const done=()=>{clearTimeout(timer);pc.removeEventListener('icegatheringstatechange',check);resolve();};
      const check=()=>{if(pc.iceGatheringState==='complete')done();};
      const timer=setTimeout(done,8000);pc.addEventListener('icegatheringstatechange',check);check();
    });
    if(peers.get(id)===peer && inCall)await send({action:'signal',to:id,epoch:peer.epoch,type,sdp:pc.localDescription.sdp});
  }
  async function signal(msg){
    const person=people.find(p=>p.id===msg.from&&p.call&&p.epoch===msg.fromEpoch);if(!person||!inCall)return;
    let peer=peers.get(person.id);
    if(msg.type==='offer'){
      if(person.id>=member.id)return;
      if(peer)drop(person.id);
      peer=createPeer(person,false);
      await peer.pc.setRemoteDescription({type:'offer',sdp:msg.sdp});
      for(const t of peer.pc.getTransceivers()){
        const kind=t.receiver.track.kind;peer.senders[kind]=t.sender;t.direction='sendrecv';await t.sender.replaceTrack(tracks[kind]);
      }
      await describe(peer,person.id,'answer');
    }else if(peer?.pc.signalingState==='have-local-offer')await peer.pc.setRemoteDescription({type:'answer',sdp:msg.sdp});
  }
  function restartCall(){
    if(!inCall)return;
    for(const id of [...peers.keys()])drop(id);
    epoch=newEpoch();ack=0;
  }
  function newEpoch(){return Array.from(crypto.getRandomValues(new Uint32Array(3))).join('-');}
  let rosterKey='';
  function render(){
    $('count').textContent=people.length+' online';
    const key=JSON.stringify(people);
    if(rosterKey!==key){
      rosterKey=key;$('roster').replaceChildren();
      for(const person of people){
        const row=document.createElement('div'),name=document.createElement('strong'),status=document.createElement('small');
        row.className='person';row.dataset.peer=person.id;name.textContent=person.name+(person.host?' · Host':'');
        status.textContent=person.call?[person.mic?'Mic on':'Mic off',person.cam?'Camera on':'Camera off'].join(' · '):'Online';
        row.append(name,status);
        if(person.call&&person.id!==member.id){const range=document.createElement('input');range.type='range';range.min=0;range.max=1;range.step=.01;range.value=volumes.get(person.id)??1;range.setAttribute('aria-label',person.name+' voice volume');range.oninput=()=>{volumes.set(person.id,+range.value);if(tiles.has(person.id))tiles.get(person.id).v.volume=+range.value;};row.append(range);}
        $('roster').append(row);
      }
    }
    for(const p of people.filter(p=>p.call&&inCall)){
      const t=tile(p.id);t.initial.textContent=(p.name||'?').slice(0,1);t.caption.textContent=p.name+(p.id===member.id?' · You':'')+(p.mic?'':' · Muted');
      t.v.style.opacity=p.cam?'1':'0';t.initial.hidden=p.cam;
    }
    if(inCall){
      const states=[...peers.values()].map(x=>x.pc.connectionState);
      $('call-state').textContent=states.includes('disconnected')?'Call reconnecting':states.some(s=>s==='connecting'||s==='new')?'Connecting call':states.includes('connected')?'Call connected':'In call';
    }else $('call-state').textContent='';
  }
  async function tick(){
    if(closed||busy)return;busy=true;
    try{
      const state=await send({action:'presence',name:$('display-name').value,call:inCall,mic:!!tracks.audio?.enabled,cam:!!tracks.video,epoch,ack});
      if(closed)return;
      $('room-code').textContent=state.code;people=state.people;
      for(const [id,p] of peers)if(!people.some(x=>x.id===id&&x.call&&x.epoch===p.epoch))drop(id);
      for(const id of tiles.keys())if(!people.some(x=>x.id===id&&x.call))removeTile(id);
      for(const msg of state.signals){if(msg.seq>ack){ack=msg.seq;try{await signal(msg);}catch{restartCall();}}}
      for(const p of people)if(inCall&&p.call&&member.id<p.id&&!peers.has(p.id)){
        const peer=createPeer(p,true);describe(peer,p.id,'offer').catch(()=>{if(peers.get(p.id)===peer)drop(p.id);});
      }
      render();
    }catch(e){$('call-state').textContent='Reconnecting';if(/Join again/.test(e.message))report(e);}
    finally{busy=false;}
  }
  async function acquire(kind,device){
    if(!navigator.mediaDevices?.getUserMedia)throw Error('Open SOL over trusted HTTPS or localhost to use the camera and microphone.');
    const spec=kind==='audio'?{echoCancellation:true,noiseSuppression:true,autoGainControl:true,...(device?{deviceId:{exact:device}}:{})}:{width:{ideal:640},height:{ideal:360},frameRate:{ideal:18,max:24},facingMode:{ideal:facing}};
    const stream=await navigator.mediaDevices.getUserMedia({[kind]:spec});
    const next=stream.getTracks()[0],old=tracks[kind];tracks[kind]=next;
    try{
      if(!inCall){ice=(await send({action:'ice'})).iceServers;epoch=newEpoch();inCall=true;const AC=window.AudioContext||window.webkitAudioContext;if(AC)audioContext=new AC();}
      await audioContext?.resume();
      await Promise.all([...peers.values()].map(p=>p.senders[kind]?.replaceTrack(next)));
    }catch(e){next.stop();tracks[kind]=old;throw e;}
    old?.stop();
    next.onended=()=>{if(tracks[kind]===next){tracks[kind]=null;localFeed();refreshButtons();tick();}};
    localFeed();refreshButtons();await tick();
    if(kind==='audio'){
      const devices=(await navigator.mediaDevices.enumerateDevices()).filter(d=>d.kind==='audioinput');
      $('device').replaceChildren(...devices.map((d,i)=>new Option(d.label||'Microphone '+(i+1),d.deviceId)));$('device').value=next.getSettings().deviceId||'';$('devices').hidden=!devices.length;
    }
  }
  function localFeed(){const s=new MediaStream(Object.values(tracks).filter(Boolean));const el=tile(member.id).v;el.muted=true;el.srcObject=s;meter(member.id,s);}
  function disconnect(){
    inCall=false;epoch='';ack=0;deaf=false;
    for(const k of ['audio','video']){tracks[k]?.stop();tracks[k]=null;}
    for(const id of [...peers.keys()])drop(id);
    for(const id of [...tiles.keys()])removeTile(id);
    audioContext?.close().catch(()=>{});audioContext=null;$('devices').hidden=true;refreshButtons();
  }
  let changing=false;
  function mediaAction(fn){return protect(async()=>{if(changing)return;changing=true;try{await fn();}finally{changing=false;refreshButtons();}});}
  $('mic').onclick=mediaAction(async()=>{if(!tracks.audio)await acquire('audio');else{tracks.audio.enabled=!tracks.audio.enabled;await tick();}});
  $('cam').onclick=mediaAction(async()=>{if(!tracks.video)await acquire('video');else{
    tracks.video.stop();tracks.video=null;await Promise.all([...peers.values()].map(p=>p.senders.video?.replaceTrack(null)));localFeed();await tick();
  }});
  $('switch-camera').onclick=mediaAction(async()=>{facing=facing==='user'?'environment':'user';await acquire('video');});
  $('device').onchange=mediaAction(()=>acquire('audio',$('device').value));
  $('deaf').onclick=()=>{deaf=!deaf;for(const [id,t] of tiles)t.v.muted=deaf||id===member.id;refreshButtons();};
  $('hangup').onclick=mediaAction(async()=>{disconnect();await tick();});
  const beat=setInterval(tick,1200);
  const levels=setInterval(()=>{for(const [id,m] of meters){m.analyser.getByteTimeDomainData(m.samples);const speaking=m.samples.some(v=>Math.abs(v-128)>12);tiles.get(id)?.div.classList.toggle('speaking',speaking);$('roster').querySelector('[data-peer="'+id+'"]')?.classList.toggle('speaking',speaking);}},300);
  function dispose(){if(closed||!member)return;closed=true;clearInterval(beat);clearInterval(levels);disconnect();post(path,{action:'leave'},member.key,true).catch(()=>{});}
  window.addEventListener('pagehide',()=>{disconnect();if(!closed)send({action:'presence',call:false}).catch(()=>{});});
  refreshButtons();tick();
}
