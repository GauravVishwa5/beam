import {connect} from './network.js'
import {setup} from './transfer.js'
import {authenticate} from './identity.js'
const $=s=>document.querySelector(s), home=$('#home'), work=$('#workspace'), modal=$('#modal'), status=$('#status')
const read=(k,f)=>{try{return JSON.parse(localStorage.getItem('beam:'+k))??f}catch{return f}}
const save=(k,v)=>localStorage.setItem('beam:'+k,JSON.stringify(v))
const prefs=read('settings',{name:'Device '+crypto.getRandomValues(new Uint16Array(1))[0],theme:'system'})
status.textContent='Ready'
const type=/iPad|Tablet/i.test(navigator.userAgent)?'Tablet':/Android|iPhone/i.test(navigator.userAgent)?RegExp.lastMatch:'Computer'
const peers=new Map(),cards=new Map(),results=new Map()
let session,queue=[],mode='send',lock,target,selected,invite,requests,connections,composer,listing,summary,options,submit
function el(tag,cls='',...kids){
 const node=document.createElement(tag)
 node.className=cls
 node.append(...kids)
 return node
}
const row=(...kids)=>el('div','row',...kids),stack=(...kids)=>el('div','stack',...kids)
const title=t=>el('h2','',t),note=t=>el('p','muted',t)
function btn(t,fn,cls='secondary'){
 const b=el('button',cls,t)
 b.type='button'
 b.onclick=()=>Promise.resolve().then(fn).catch(error)
 return b
}
const primary=(t,fn)=>btn(t,fn,'primary')
function field(type,value='',maxLength=128){
 const i=el('input'); i.type=type;i.value=value;i.maxLength=maxLength;return i
}
function link(t,url,download){
 const a=el('a','secondary',t);a.href=url
 if(download)a.download=download
 else {a.target='_blank';a.rel='noopener noreferrer'}
 return a
}
const label=(text,input)=>el('label','stack',text,input)
function dialog(t,...kids){
 modal.setAttribute('aria-label',t)
 modal.replaceChildren(row(title(t),btn('Close',()=>modal.close())),...kids)
 if(!modal.open)modal.showModal()
}
const notice=el('output','toast')
notice.hidden=true
document.body.append(notice)
let fade
function inform(s){
 notice.textContent=s;notice.hidden=false
 clearTimeout(fade);fade=setTimeout(()=>notice.hidden=true,5500)
 if(modal.open)modal.append(notice)
 else document.body.append(notice)
}
function error(e){if(e?.name!=='AbortError')inform(e?.message||'Action unavailable. Try again.')}
async function copy(value){
 try{await navigator.clipboard.writeText(value);inform('Copied')}
 catch{const t=el('textarea');t.value=value;dialog('Copy manually',t);t.select()}
}
const bytes=n=>n<1024?n+' B':n<1048576?(n/1024).toFixed(1)+' KB':(n/1048576).toFixed(2)+' MiB'
const scheme=matchMedia('(prefers-color-scheme: dark)')
const theme=()=>document.documentElement.dataset.theme=prefs.theme==='system'?(scheme.matches?'dark':'light'):prefs.theme
scheme.addEventListener('change',theme)
theme()
function settings(){
 const name=field('text',prefs.name,64),history=field('checkbox'),remember=field('checkbox')
 history.checked=prefs.history;remember.checked=prefs.identity
 const trusted=stack()
 for(const [id,v] of Object.entries(read('trusted',{}))){
  const item=row(note(v.name+' · '+new Date(v.time).toLocaleString()),btn('Forget',()=>{
   const list=read('trusted',{});delete list[id];save('trusted',list);item.remove()
  }))
  trusted.append(item)
 }
 dialog('Settings',label('Device name for new sessions',name),el('label','row',history,'Keep local transfer history'),el('label','row',remember,'Use a persistent device key for new connections'),
 note('Enable on both devices to remember verified peers. Consent is still required.'),trusted,
 primary('Save settings',()=>{
  if(!name.value.trim())return inform('Enter a device name')
  Object.assign(prefs,{name:name.value.trim(),history:history.checked,identity:remember.checked})
  save('settings',prefs);modal.close()
 }),btn('Diagnostics',diagnostics))
}
function historyView(){
 const items=read('history',[])
 dialog('Transfer history',note('Local metadata only. Files cannot be restored here.'),...items.map(h=>row(note([h.name,bytes(h.size),h.direction,h.device,h.status,h.route,new Date(h.at).toLocaleString()].join(' · ')),btn('Remove',()=>{
  save('history',items.filter(i=>i!==h));historyView()
 }))),items.length?btn('Clear history',()=>{save('history',[]);historyView()}):note('No records yet. Enable history in Settings.'))
}
function diagnostics(){
 const data={secure:isSecureContext,rtc:!!window.RTCPeerConnection,disk:!!window.showSaveFilePicker,folderWrite:!!window.showDirectoryPicker,folderRead:'webkitdirectory' in picker,clipboard:!!navigator.clipboard,camera:!!navigator.mediaDevices,nativeShare:!!navigator.share,wakeLock:!!navigator.wakeLock,notifications:'Notification' in window,serviceWorker:'serviceWorker' in navigator,connections:[...peers.values()].map(p=>({state:p.pc.connectionState,ice:p.pc.iceConnectionState,route:p.route,restarts:p.restarts}))}
 const text=JSON.stringify(data,null,2)
 dialog('Diagnostics',el('pre','',text),row(btn('Copy diagnostics',()=>copy(text)),btn('Test server',async()=>{
  const t=performance.now()
  const res=await fetch('/?probe=1',{cache:'no-store'})
  inform(res.ok?'HTTP response in '+Math.round(performance.now()-t)+' ms':'Server unavailable')
 })),note('Use HTTPS and keep both tabs awake. If pairing fails across networks, check the TURN relay.'))
}
async function wake(){
 if(lock){await lock.release();lock=null;return inform('Screen lock restored')}
 lock=await navigator.wakeLock.request('screen')
 lock.onrelease=()=>lock=null
 inform('Screen will stay awake while visible')
}
function help(){
 dialog('Using Beam',note('Choose files, create an invitation and share it privately. Approve the expected device. Compare the verification words or digits over a separate trusted channel before accepting.'),
 note('Both devices must stay online. Refreshing loses in-memory transfers. Restart with the original files after a reload.'),
 note('Install from your browser menu or use Share → Add to Home Screen. Installation cannot prevent browser suspension.'),
 row(link('Privacy','/privacy.html'),btn('Diagnostics',diagnostics),...(navigator.wakeLock?[btn(lock?'Release wake lock':'Keep screen awake',wake)]:[])))
}
const picker=el('input')
picker.type='file';picker.multiple=true
picker.onchange=()=>add([...picker.files])
function pick(kind){
 picker.value=''
 picker.accept=kind==='photos'?'image/*,video/*':''
 if(kind==='folders'&&!('webkitdirectory' in picker))return inform('Folder selection unavailable. Select files instead.')
 picker.toggleAttribute('webkitdirectory',kind==='folders')
 picker.click()
}
function add(files){
 if(!composer)prepare()
 for(const f of files){
  if(queue.length>=100){inform('Up to 100 files per batch');break}
  f.path=f.path||f.webkitRelativePath||f.name
  if(queue.some(g=>g.path===f.path&&g.size===f.size&&g.lastModified===f.lastModified)){
   inform('Possible duplicate skipped. Check the queue before sharing.')
   continue
  }
  queue.push(f)
 }
 render()
}
function render(){
 summary.textContent=queue.length+(queue.length===1?' file · ':' files · ')+bytes(queue.reduce((n,f)=>n+f.size,0))
 listing.replaceChildren(...queue.map((f,i)=>{
  const move=d=>{queue.splice(i,1);queue.splice(i+d,0,f);render()}
  return row(stack(el('b','',f.path),note((f.kind||f.type||'File')+' · '+bytes(f.size))),
   ...(i?[btn('Up',()=>move(-1))]:[]),...(i<queue.length-1?[btn('Down',()=>move(1))]:[]),
   btn('Remove',()=>{queue.splice(i,1);render()}))
 }))
 submit.disabled=mode==='send'&&!queue.length
}
function editor(kind,value=''){
 const text=el('textarea'),desc=field('text','',60)
 text.value=value;text.maxLength=65536;text.rows=7
 const url=kind==='links'
 dialog(url?'Share a link':'Share text',label(url?'Website URL':'Note, code or clipboard text',text),
 ...(url?[label('Optional title',desc)]:[]),primary('Add to queue',()=>{
  let body=text.value
  if(!body.trim())return inform('Enter content first')
  if(url){
   const u=new URL(body)
   if(!['http:','https:'].includes(u.protocol)||u.username||u.password)throw Error('Use a public HTTP or HTTPS link')
   body=u.href
  }
  const f=new File([body],(desc.value.trim().replace(/[\\/:*?"<>|]/g,'_')|| (url?'Link':'Note')+' '+(queue.length+1))+'.txt',{type:'text/plain'})
  f.kind=url?'link':'text'
  modal.close();add([f])
 }))
}
async function choose(kind){
 if(kind==='clipboard'){
  try{return editor('text',await navigator.clipboard.readText())}catch{return editor('text')}
 }
 if(['text','links'].includes(kind))return editor(kind)
 if(kind==='send')return prepare()
 pick(kind)
}
function screen(t){
 home.hidden=true;work.hidden=false
 work.replaceChildren(row(title(t),btn(session?'End session':'Back',reset)))
}
function reset(){
 if(session&&!confirm('Disconnect everyone and discard unsaved files?'))return
 session?.close();location.replace(location.origin+'/')
}
function prepare(m='send',peer){
 mode=m;target=peer
 if(!session)screen(({send:'Send',room:'Beam Connect · Private room',drop:'Request files'})[m])
 summary=note('');listing=el('div','queue')
 const minutes=field('number','15'),max=field('number',m==='room'?'4':'1'),pw=field('password')
 minutes.min=max.min=1;minutes.max=120;max.max=8
 const advanced=el('details','',el('summary','','Invitation settings'),stack(label('Expires in minutes (1–120)',minutes),label('Maximum guests (1–8)',max),note('Choose 1 for one-time use. Each extra recipient uses more upload bandwidth. Every guest requires approval.'),label('Optional password',pw)))
 submit=primary(peer?'Send offer':'Create invitation',()=>{
  if(peer){
   peer.engine.send([...queue]);queue=[];composer.remove();composer=null;return
  }
  if(!minutes.value||!max.value||!minutes.checkValidity()||!max.checkValidity())return inform('Check duration and guest limit')
  start({mode,minutes:+minutes.value,max:+max.value,password:pw.value})
 })
 composer=el('section','panel stack')
 if(m==='send')composer.append(row(...['Files','Folders','Photos','Text','Links','Clipboard'].map(k=>btn(k,()=>choose(k.toLowerCase())))),summary,listing)
 else composer.append(note(m==='drop'?'Invite someone to send you files. Stay here to review their offer.':'Only invited devices can ask to join. Each approved guest connects privately to this device.'))
 if(!peer)composer.append(advanced)
 composer.append(peer?row(submit,btn('Discard draft',()=>{composer.remove();composer=null;queue=[]})):submit)
 work.append(composer);render()
 if(peer)composer.scrollIntoView()
}

function join(value=''){
 const code=field('text',value,512),pw=field('password')
 code.placeholder='123456';code.autocomplete='off'
 const confirm=primary('Request access',()=>{
  const v=code.value.trim()
  const token=v.startsWith(location.origin+'/#')?v.split('#')[1]:v
  const numeric=/^\d{6}$/.test(v)
  if(!numeric&&!/^[a-f0-9]{48}$/.test(token))return inform('Enter six digits or a Beam invitation link')
  modal.close();start({...numeric?{code:v}:{token},password:pw.value})
 })
 code.onkeydown=pw.onkeydown=e=>{if(e.key==='Enter')confirm.click()}
 dialog('Receive or join',label('Connection code or link',code),label('Password if required',pw),row(confirm,...(navigator.mediaDevices?.getUserMedia?[btn('Scan QR code',scan)]:[])))
}
async function scan(){
 const video=el('video'),canvas=el('canvas'),ctx=canvas.getContext('2d',{willReadFrequently:true})
 video.playsInline=true;video.muted=true
 dialog('Scan a Beam invitation',video)
 let cancelled=false,timer
 function stop(){
  cancelled=true;clearInterval(timer);video.srcObject?.getTracks().forEach(t=>t.stop())
 }
 modal.addEventListener('close',stop,{once:true})
 try{
  video.srcObject=await navigator.mediaDevices.getUserMedia({video:{facingMode:'environment'}})
  if(cancelled)return stop()
  await video.play()
  if(cancelled)return stop()
  timer=setInterval(()=>{
   if(!video.videoWidth)return
   canvas.width=640;canvas.height=Math.min(1200,640*video.videoHeight/video.videoWidth)
   ctx.drawImage(video,0,0,canvas.width,canvas.height)
   const {data,width,height}=ctx.getImageData(0,0,canvas.width,canvas.height)
   const result=BeamLib.scan(data,width,height)
   if(result?.data.startsWith(location.origin+'/#')){stop();join(result.data)}
  },250)
 }catch(e){stop();join();error(e)}
}
function start(opts){
 if(!window.RTCPeerConnection||!isSecureContext)throw Error('Open Beam over HTTPS in a WebRTC browser.')
 options=opts;selected=queue;queue=[];composer=null
 session=connect({...opts,name:prefs.name,type},event)
 screen(opts.mode==='room'?'Beam Connect':opts.mode==='drop'?'Beam Drop':'Sharing session')
 status.textContent='Connecting'
 invite=stack();requests=stack();connections=stack()
 work.append(invite,requests,connections)
}
async function invitation({token,code,expires}){
 status.textContent='Waiting for receiver'
 const url=location.origin+'/#'+token
 const codeEl=el('strong','code',code)
 const info=stack(title('Invite a device'),codeEl,note('Enter this code in Receive or scan the QR. Expires at '+new Date(expires).toLocaleTimeString()+'.'),
 row(primary('Copy link',()=>copy(url)),...(navigator.share?[btn('Share',()=>navigator.share({url}))]:[]),btn('Revoke link',()=>session.revoke(),'danger')))
 const canvas=el('canvas','qr');canvas.setAttribute('aria-label','Beam invitation QR code')
 invite.replaceChildren(el('section','panel row',canvas,info))
 await BeamLib.qr.toCanvas(canvas,url,{width:224,margin:3})
 info.append(link('Download QR',canvas.toDataURL(),'Beam.png'))
 setTimeout(()=>{if(codeEl.isConnected)invite.replaceChildren(note('Invitation expired'))},Math.max(0,expires-Date.now()))
}
function event(kind,p){
 if(kind==='roster'){
  invite.replaceChildren(note('Private room · Host and '+p.participants.join(', ')+'. Only the host can see guest names.'))
  return
 }
 if(kind==='invite')return invitation(p).catch(error)
 const {id,name,type,message}=p
 if(kind==='request'){
  const card=el('section','panel row',title(name),note(type+' wants to connect'),
   primary('Approve',()=>{session.approve(id);card.remove()}),btn('Decline',()=>{session.reject(id);card.remove()}))
  requests.append(card);cards.set(id,card);status.textContent='Approval requested'
 }
 if(kind==='status'){
  const peer=peers.get(id)
  if(peer){
   peer.route=message;peer.indicator.textContent=message;peer.restarts=p.attempts??peer.restarts
  }
  status.textContent=message.length<28?message:peers.size?'Connected':'No active devices'
  if(!id)invite.replaceChildren(note(message))
 }
 if(kind==='error'){
  status.textContent='Connection unavailable'
  work.prepend(el('section','panel',note(message),btn('Start again',()=>location.replace(location.origin+'/'))))
 }
 if(kind==='left'){
  cards.get(id)?.remove();cards.delete(id)
  const peer=peers.get(id)
  if(peer){peer.engine.close();peer.indicator.textContent='Disconnected';peer.actions.remove();peers.delete(id)}
  if(peer&&target===peer&&composer){composer.remove();composer=null;queue=[]}
  status.textContent=peers.size?'Connected':'Disconnected'
 }
 if(kind!=='peer')return
 peers.set(id,p)
 status.textContent='Connected'
 if(options.max&&peers.size>=options.max)invite.replaceChildren(note('All invitations claimed'))
 const indicator=note('Connected'),trust=stack()
 const actions=row(primary('Send to '+name,()=>{
  if(composer)return composer.scrollIntoView()
  prepare('send',p)
 }),btn('Disconnect',()=>{session.disconnect(id);event('left',{id})},'danger'))
 const root=stack(),received=stack()
 const card=el('section','panel stack',row(title(prefs.name+' ↔ '+name),note(type),indicator),
 note('Compare on both devices before accepting · '+p.sas),trust,actions,root,received)
 connections.className='grid'
 connections.append(card)
 Object.assign(p,{indicator,actions,route:'Connected',restarts:0})
 p.engine=setup(p.channel,root,f=>preview(f,received),h=>{
  if(prefs.history)save('history',[{...h,device:name,at:Date.now(),route:p.route},...read('history',[])].slice(0,150))
 },p.pc)
 if(prefs.identity)authenticate(p,!!options.mode,key=>{
  function remember(nickname){
   const entries=read('trusted',{})
   entries[key]={name:nickname,time:Date.now()}
   save('trusted',entries);trust.replaceChildren(note('Recognized device key · '+nickname))
  }
  const saved=read('trusted',{})[key]
  if(saved)remember(saved.name)
  else trust.append(btn('Remember device',()=>{
   const n=field('text',name,64)
   dialog('Remember this device?',note('Compare '+p.sas+' on both devices first.'),label('Nickname',n),primary('Codes match',()=>{remember(n.value.trim()||name);modal.close()}))
  }))
 },()=>trust.replaceChildren(note('Device key unavailable')))
 if(options.mode==='send'){
  try{p.engine.send(selected)}catch(e){error(e)}
 }else if(!options.mode&&p.mode==='drop'&&!composer)prepare('send',p)
}
function preview(file,root){
 if(results.size>=200)throw Error('Dismiss older files before receiving more.')
 const url=URL.createObjectURL(file)
 const card=el('article','stack',note(file.path))
 const controls=row(link('Save a copy',url,file.name),btn('Dismiss',()=>{
  card.remove();URL.revokeObjectURL(url);file.release();results.delete(file)
  if(!root.querySelector('article'))root.replaceChildren()
 }))
 results.set(file,root)
 card.append(controls);root.prepend(card)
 const ext=file.name.split('.').pop().toLowerCase()
 if(file.size<=1048576&&(['text','link'].includes(file.kind)||['txt','json','md','csv'].includes(ext))){
  file.text().then(t=>{
   card.append(el('pre','',t))
   controls.prepend(btn('Copy',()=>copy(t)))
   if(navigator.share)controls.append(btn('Share text',()=>navigator.share({text:t})))
   if(file.kind==='link'){
    try{
     const u=new URL(t)
     if(['https:','http:'].includes(u.protocol)&&!u.username&&!u.password)controls.append(link('Open '+u.host,u.href))
    }catch{}
   }
  })
 }else{
  const tag=['png','gif','jpg','jpeg','webp','avif'].includes(ext)?'img':['mp4','webm','mov'].includes(ext)?'video':['ogg','mp3','wav','m4a'].includes(ext)?'audio':ext==='pdf'?'iframe':null
  if(tag)controls.prepend(btn('Preview',()=>{
   const media=el(tag)
   if(tag==='iframe'){media.setAttribute('sandbox','');media.title='Isolated PDF preview';media.src=URL.createObjectURL(file.slice(0,file.size,'application/pdf'));modal.addEventListener('close',()=>URL.revokeObjectURL(media.src),{once:true})}
   else {media.src=url;media.controls=true;media.alt=file.name}
   const box=el('div','viewer',media)
   dialog(file.name,box,row(...(tag==='img'?[btn('Zoom',()=>media.classList.toggle('zoom'))]:[]),...(box.requestFullscreen?[btn('Full screen',()=>box.requestFullscreen())]:[])),note('If preview is unavailable, save a copy to view locally.'))
   modal.addEventListener('close',()=>media.remove(),{once:true})
  }))
 }
 if(!root.querySelector('.archive'))root.append(btn('Save folder ZIP',async()=>{
  const list=[...results].filter(([,r])=>r===root).map(([f])=>f)
  if(list.reduce((n,f)=>n+f.size,0)>16*1048576)return inform('ZIP limited to 16 MiB. Save separately or accept to a folder.')
  const entries=Object.create(null)
  for(const f of list){
   if(Object.hasOwn(entries,f.path)||f.path.split('/').some(p=>['__proto__','constructor','prototype'].includes(p)))throw Error('Save duplicate or reserved paths individually.')
   entries[f.path]=new Uint8Array(await f.arrayBuffer())
  }
  const href=URL.createObjectURL(new Blob([BeamLib.zipSync(entries,{level:0})]))
  link('',href,'Beam.zip').click();setTimeout(()=>URL.revokeObjectURL(href),60000)
 },'archive secondary'))
}

const actions={settings,help,history:historyView,receive:()=>join(),drop:()=>prepare('drop'),room:()=>prepare('room'),
 theme:()=>dialog('Theme',row(...['system','light','dark'].map(v=>btn(v,()=>{
  prefs.theme=v;save('settings',prefs);theme();modal.close()
 },prefs.theme===v?'primary':'secondary'))))}
document.querySelectorAll('[data-action]').forEach(b=>{
 const k=b.dataset.action
 b.onclick=()=>Promise.resolve().then(actions[k]||(()=>choose(k))).catch(error)
})
async function walk(entry,files){
 if(files.length>=100)return
 if(entry.isFile){
  const f=await new Promise((ok,no)=>entry.file(ok,no))
  f.path=entry.fullPath.slice(1);files.push(f)
 }else{
  const reader=entry.createReader()
  while(files.length<100){
   const batch=await new Promise((ok,no)=>reader.readEntries(ok,no))
   if(!batch.length)break
   for(const child of batch)await walk(child,files)
  }
 }
}
document.ondragover=e=>{e.preventDefault();document.body.classList.add('dragging')}
document.ondragleave=()=>document.body.classList.remove('dragging')
document.ondrop=async e=>{
 e.preventDefault();document.body.classList.remove('dragging')
 if(session&&!composer)return inform('Choose a connected device first')
 const entries=[...e.dataTransfer.items].map(i=>i.webkitGetAsEntry?.()).filter(Boolean)
 if(!entries.length)return add([...e.dataTransfer.files])
 const files=[]
 try{
  for(const item of entries)await walk(item,files)
  add(files)
  if(files.length===100)inform('Batch limit reached. Check for omitted files.')
 }catch(e){error(e)}
}
function openFragment(){
 const hash=location.hash.slice(1)
 if(!hash)return
 history.replaceState(null,'','/')
 if(session||composer)return inform('Finish your current work before opening an invitation.')
 if(hash.startsWith('share=')){
  try{
   if(hash.length>200000)throw Error()
   const text=decodeURIComponent(hash.slice(6))
   if(text.length>16000)throw Error()
   editor('text',text)
  }catch{inform('Invalid or oversized shared text')}
 }
 else if(/^[a-f0-9]{48}$/.test(hash))join(hash)
 else inform('Invalid invitation')
}
window.addEventListener('hashchange',openFragment)
openFragment()
if(!window.RTCPeerConnection||!isSecureContext){
 status.textContent='Sharing unavailable'
 home.prepend(note('This browser needs WebRTC and a secure connection. Open Beam in a supported browser over HTTPS or localhost.'))
 for(const b of home.querySelectorAll('button'))b.disabled=true
}
if('serviceWorker' in navigator)navigator.serviceWorker.register('/sw.js').then(r=>{
 if(r.waiting)inform('Update ready. Close all Beam tabs after sharing.')
 r.onupdatefound=()=>{
  const sw=r.installing
  sw.onstatechange=()=>{if(sw.state==='installed'&&navigator.serviceWorker.controller)inform('Update ready. Close all Beam tabs after sharing.')}
 }
}).catch(()=>inform('Offline shell unavailable'))
window.onoffline=()=>status.textContent='Offline'
window.ononline=()=>status.textContent=session?'Check connection':'Online'
if(!navigator.onLine)window.onoffline()
