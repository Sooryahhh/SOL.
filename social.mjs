import {randomInt,randomBytes,createHmac} from 'node:crypto';

const token = () => randomBytes(24).toString('hex');
export function theatreService(rooms, now) {
  const attempts = new Map();
  function newCode() {
    const used = new Set(Array.from(rooms.values(), r => r.code));
    let code;
    do { code = String(randomInt(1000000)).padStart(6,'0'); } while(used.has(code));
    return code;
  }
  function add(room, host=false) {
    room.members ??= new Map();
    for(const [key,m] of room.members) if(now()-m.seen>86400000) room.members.delete(key);
    if(room.members.size>=128) return null;
    const member=token(), id=token();
    room.members.set(member,{id,host,name:host?'Host':'Guest',seen:now(),call:false,mic:false,cam:false,epoch:'',queue:[],seq:0});
    return {member,peer:id,code:room.code};
  }
  function join(ip, code, send) {
    for(const [key,value] of attempts) if(value.until<=now()) attempts.delete(key);
    const window=attempts.get(ip)??{count:0,until:now()+60000};
    attempts.set(ip,window);
    if(++window.count>12) return send(429,{error:'Too many attempts. Try again in a minute.'});
    for(const [id,room] of rooms) if(room.code===code) {
      const auth=add(room);
      return auth?send(200,{id,...auth}):send(409,{error:'Room is full.'});
    }
    return send(404,{error:'Code expired or incorrect.'});
  }
  function action(room, req, body, send) {
    const key=req.headers.authorization?.replace(/^Bearer /,'');
    const me=room.members.get(key);
    if(!me || now()-me.seen>86400000) return send(403,{error:'Join again with the room code.'});
    me.seen=now();
    if(body.action==='rotate') {
      if(!me.host || body.host!==room.host) return send(403,{error:'Host only'});
      room.code=newCode();return send(200,{code:room.code});
    }
    if(body.action==='leave'){room.members.delete(key);return send(200,{});}
    if(body.action==='ice'){
      const iceServers=[{urls:process.env.STUN_URL||'stun:stun.l.google.com:19302'}];
      if(process.env.TURN_URL && process.env.TURN_SECRET) {
        const username=Math.floor(now()/1000+3600)+':'+me.id;
        iceServers.push({urls:process.env.TURN_URL.split(','),username,credential:createHmac('sha1',process.env.TURN_SECRET).update(username).digest('base64')});
      }
      return send(200,{iceServers});
    }
    if(body.action==='signal'){
      const dest=Array.from(room.members.values()).find(p=>p.id===body.to);
      if(!me.call || !dest?.call || body.epoch!==dest.epoch || now()-dest.seen>20000) return send(409,{error:'Participant disconnected'});
      if(!['offer','answer'].includes(body.type)||typeof body.sdp!=='string'||body.sdp.length>60000)return send(400,{error:'Invalid session description'});
      if(dest.queue.length>=32)return send(429,{error:'Signaling busy'});
      dest.queue.push({seq:++dest.seq,from:me.id,fromEpoch:me.epoch,type:body.type,sdp:body.sdp});return send(200,{});
    }
    if(body.action!=='presence')return send(400,{error:'Unknown action'});
    if(typeof body.name==='string')me.name=body.name.trim().slice(0,40)||(me.host?'Host':'Guest');
    const epoch=String(body.epoch||'').slice(0,80);
    if(epoch!==me.epoch){me.queue=[];me.epoch=epoch;}
    me.call=!!body.call;me.mic=me.call&&!!body.mic;me.cam=me.call&&!!body.cam;
    me.queue=me.queue.filter(m=>m.seq>Number(body.ack||0));
    const people=Array.from(room.members.values()).filter(p=>now()-p.seen<20000).map(({id,host,name,call,mic,cam,epoch})=>({id,host,name,call,mic,cam,epoch}));
    return send(200,{code:room.code,people,signals:me.queue});
  }
  function isMember(room,req){
    const key=/(?:^|;\s*)sol_room=([a-f0-9]{48})(?:;|$)/.exec(req.headers.cookie||'')?.[1];
    const member=room.members.get(key);
    return !!member && now()-member.seen<=86400000;
  }
  return {newCode,add,join,action,isMember};
}
