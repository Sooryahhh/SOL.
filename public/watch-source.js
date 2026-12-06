const youtube=new Set(['youtube.com','www.youtube.com','m.youtube.com','music.youtube.com','youtu.be']);
const formats=new Map([['mp4','mp4'],['m4v','mp4'],['webm','webm'],['mov','mov'],['m3u8','hls']]);
const cloudPages=new Set(['drive.google.com','docs.google.com','dropbox.com','www.dropbox.com','onedrive.live.com','1drv.ms']);

export function watchSource(input,format='auto',title=''){
  if(typeof input!=='string'||input.length>3500||/[\u0000-\u001f\u007f]/u.test(input))throw Error('Enter a valid HTTPS video link.');
  let url;
  try{url=new URL(input.trim());}catch{throw Error('Enter a valid HTTPS video link.');}
  const host=url.hostname.replace(/\.$/,'');
  if(url.protocol!=='https:'||url.username||url.password||url.port)throw Error('Use an HTTPS link without embedded credentials or a custom port.');
  if(!/^(?:[a-z0-9-]+\.)+[a-z][a-z0-9-]*$/i.test(host)||/\.(localhost|local|internal|localhost\.localdomain|test|invalid|home|lan|onion)$/i.test(host)){
    throw Error('Use a public internet hostname. Local, private and IP-address links are unavailable.');
  }
  if(typeof title!=='string')throw Error('Enter a valid title.');
  const name=title.replace(/[\p{Cc}\p{Cf}<>]/gu,'').trim().slice(0,100);
  if(youtube.has(host)){
    const path=url.pathname.split('/').filter(Boolean);
    const id=host==='youtu.be'&&path.length===1?path[0]:
      host!=='youtu.be'&&path[0]==='watch'&&path.length===1?url.searchParams.get('v'):
      host!=='youtu.be'&&['shorts','live','embed'].includes(path[0])&&path.length===2?path[1]:null;
    if(!/^[a-zA-Z0-9_-]{11}$/.test(id||''))throw Error('Use a YouTube link to one specific video, Short or live broadcast.');
    return {title:name||'YouTube video',format:'youtube',youtubeId:id,live:path[0]==='live'};
  }
  if(cloudPages.has(host)||host.endsWith('.sharepoint.com'))throw Error('This is a sharing page. Copy its official direct video link instead.');
  const detected=formats.get(/\.([a-z0-9]+)$/i.exec(url.pathname)?.[1].toLowerCase());
  const selected=format==='auto'?detected:format;
  if(!['mp4','webm','mov','hls'].includes(selected))throw Error('Use a direct MP4, WebM, MOV, HLS or YouTube link. For extensionless media, choose the format.');
  url.hash='';
  return {title:name||'Shared video',format:selected,url:url.href};
}
