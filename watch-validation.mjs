import {Resolver} from 'node:dns/promises';
import {isIP} from 'node:net';
import {watchSource} from './public/watch-source.js';

export function publicAddress(address){
  if(isIP(address)===4){
    const [a,b,c]=address.split('.').map(Number);
    return a>=1&&a<224&&a!==10&&a!==127&&
      !(a===100&&b>=64&&b<=127)&&!(a===169&&b===254)&&!(a===172&&b>=16&&b<=31)&&
      !(a===192&&(b===0||b===168||b===88&&c===99))&&
      !(a===198&&(b===18||b===19||b===51&&c===100))&&!(a===203&&b===0&&c===113);
  }
  if(isIP(address)===6)return /^[23][0-9a-f]{3}:/i.test(address)&&!/^2001:(?:0{0,3}[0-9a-f]{1,2}|db8):|^2002:|^3fff:/i.test(address);
  return false;
}

async function resolveHost(host){
  const resolver=new Resolver({timeout:1100,tries:2});
  const timer=setTimeout(()=>resolver.cancel(),3000);
  try{
    const answers=await Promise.allSettled([resolver.resolve4(host),resolver.resolve6(host)]);
    if(answers.some(answer=>answer.status==='rejected'&&!['ENODATA','ENOTFOUND'].includes(answer.reason?.code)))return [];
    return answers.flatMap(answer=>answer.status==='fulfilled'?answer.value:[]);
  }finally{clearTimeout(timer);}
}

export function watchValidator({resolve=resolveHost,now=Date.now}={}){
  let active=0;
  const attempts=new Map();
  return async function validate(body,key){
    const time=now();
    for(const [ip,window] of attempts)if(window.until<=time)attempts.delete(ip);
    const window=attempts.get(key)||{until:time+60000,count:0};
    if(attempts.size>=1024&&!attempts.has(key)||++window.count>24||active>=12){
      throw Object.assign(Error('Too many attempts. Try again in a minute.'),{status:429});
    }
    attempts.set(key,window);
    const source=watchSource(body?.url,body?.format,body?.title);
    if(source.format==='youtube')return source;
    active++;
    try{
      const addresses=await resolve(new URL(source.url).hostname.replace(/\.$/,''));
      if(!addresses.length||!addresses.every(publicAddress))throw Error('This hostname could not be verified as public.');
      return source;
    }finally{active--;}
  };
}
