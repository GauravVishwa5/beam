const $=selector=>document.querySelector(selector)
const actions=$('#actions'), statusLine=$('#status'), picker=$('#file'), panel=$('article')
const key=location.hash.slice(1)
const limit=64*1024*1024
let socket,pc,channel,source,meta,writer,timer,progress
let state='idle',offset=0,ack=0
const chunks=[]
const say=text=>statusLine.textContent=text
function button(label,fn){
  const b=document.createElement('button')
  b.textContent=label
  b.onclick=()=>Promise.resolve().then(fn).catch(fail)
  actions.append(b)
  return b
}
function stop(){
  clearTimeout(timer)
  socket?.close()
  pc?.close()
}
function fail(error){
  if(['done','failed'].includes(state))return
  state='failed'
  stop()
  writer?.abort().catch(()=>{})
  actions.replaceChildren()
  say(error instanceof Error ? error.message : 'Connection closed. Start again with a fresh link.')
  $('#reset').hidden=false
}
$('#reset').onclick=()=>{
  history.replaceState(null,'','/')
  location.reload()
}
function connect(file){
  if(state!=='idle')return
  state='waiting'
  source=file
  const id=file?Array.from(crypto.getRandomValues(new Uint8Array(16)),n=>n.toString(16).padStart(2,'0')).join(''):key
  $('#reset').hidden=false
  actions.replaceChildren()
  $('h2').textContent=file?file.name:'Joining session'
  say('Connecting…')
  const path=(file?'/send/':'/receive/')+id
  socket=new WebSocket((location.protocol==='https:'?'wss://':'ws://')+location.host+path)
  socket.onclose=()=>{if(channel?.readyState!=='open')fail()}
  const signal=data=>socket.send(JSON.stringify(data))
  let queue=Promise.resolve()
  socket.onmessage=e=>queue=queue.then(async()=>{
    const msg=JSON.parse(e.data)
    if(msg.iceServers){
      pc=new RTCPeerConnection({iceServers:msg.iceServers})
      pc.onicecandidate=e=>{if(e.candidate && socket.readyState===1)signal({candidate:e.candidate})}
      pc.onconnectionstatechange=()=>{if(pc.connectionState==='failed')fail()}
      pc.ondatachannel=e=>bind(e.channel)
      if(file){
        say('Send this link to one person. Waiting for them to join…')
        const input=document.createElement('input')
        input.readOnly=true
        input.value=location.origin+'/#'+id
        input.onclick=()=>input.select()
        actions.append(input)
        const copy=button('Copy link',async()=>{
          input.select()
          try{await navigator.clipboard.writeText(input.value);copy.textContent='Copied!'}
          catch{say('Copy the selected link manually.')}
        })
        return
      }
    }
    if(!timer)timer=setTimeout(()=>fail(new Error('Could not connect. This network may require a TURN relay.')),45000)
    if(msg.start)bind(pc.createDataChannel('file'))
    if(msg.description)await pc.setRemoteDescription(msg.description)
    if(msg.start || msg.description?.type==='offer'){
      await pc.setLocalDescription()
      signal({description:pc.localDescription})
    }
    if(msg.candidate)await pc.addIceCandidate(msg.candidate)
  }).catch(fail)
}
function bind(dc){
  channel=dc
  dc.binaryType='arraybuffer'
  dc.onclose=()=>fail()
  dc.onerror=()=>fail()
  dc.onopen=()=>{
    clearTimeout(timer)
    actions.replaceChildren()
    say('Waiting for recipient…')
    if(source)dc.send(JSON.stringify({name:source.name,size:source.size}))
  }
  let queue=Promise.resolve()
  dc.onmessage=e=>queue=queue.then(()=>handle(e.data)).catch(fail)
}
function display(){
  progress.value=offset
  say((source?'Sending ':'Receiving ')+(offset/1048576).toFixed(2)+' of '+(progress.max/1048576).toFixed(2)+' MB')
}
function begin(size){
  state='active'
  actions.replaceChildren()
  progress=document.createElement('progress')
  progress.max=size||1
  actions.append(progress)
  display()
}
async function accept(disk){
  if(disk){
    try{
      const handle=await showSaveFilePicker({suggestedName:meta.name.replace(/[\\/:*?"<>|]/g,'_')})
      writer=await handle.createWritable()
    }catch(e){if(e.name==='AbortError')return;throw e}
  }
  begin(meta.size)
  channel.send('next')
}
async function handle(data){
  if(source){
    if(data==='saved' && state==='sent'){
      state='done'
      say('Transfer complete. The recipient received the file.')
      return
    }
    if(data!=='next'|| !['waiting','active'].includes(state))throw Error('Unexpected request')
    if(state==='waiting')begin(source.size)
    const block=await source.slice(offset,offset+524288).arrayBuffer()
    for(let i=0;i<block.byteLength;i+=16384)channel.send(block.slice(i,i+16384))
    offset+=block.byteLength
    display()
    if(offset===source.size){
      state='sent'
      channel.send('end')
    }
    return
  }
  if(state==='waiting'){
    meta=JSON.parse(data)
    if(typeof meta.name!=='string'||!Number.isSafeInteger(meta.size)||meta.size<0)throw Error('Invalid file')
    $('h2').textContent=meta.name
    state='offered'
    say(meta.size.toLocaleString()+' bytes · Only accept files you trust.')
    if(meta.size<=limit)button('Receive in browser',()=>accept(false))
    if(window.showSaveFilePicker)button('Save directly to disk',()=>accept(true))
    if(!actions.children.length)say('For files above 64 MB, use desktop Chrome or Edge over HTTPS.')
    return
  }
  if(state!=='active')throw Error('Unexpected file data')
  if(data==='end' && offset===meta.size){
    if(writer)await writer.close()
    else preview()
    state='done'
    say(writer?'File saved.':'Received in this tab. Save a copy before closing.')
    channel.send('saved')
    return
  }
  if(!(data instanceof ArrayBuffer)||offset+data.byteLength>meta.size)throw Error('Invalid transfer')
  if(writer)await writer.write(data)
  else chunks.push(data)
  offset+=data.byteLength
  ack+=data.byteLength
  if(ack>=524288 && offset<meta.size){ack=0;channel.send('next')}
  display()
}
function preview(){
  const ext=meta.name.split('.').pop().toLowerCase()
  const kind=new Map([['png','img'],['jpg','img'],['jpeg','img'],['gif','img'],['webp','img'],['mp4','video'],['webm','video'],['mp3','audio'],['wav','audio']]).get(ext)
  const url=URL.createObjectURL(new Blob(chunks))
  actions.replaceChildren()
  if(kind){
    const media=document.createElement(kind)
    media.controls=true
    media.src=url
    actions.append(media)
  }
  const save=document.createElement('a')
  save.href=url
  save.download=meta.name
  save.textContent='Save a copy'
  actions.append(save)
}
$('#pick').onclick=()=>picker.click()
picker.onchange=()=>{if(picker.files.length)connect(picker.files[0])}
document.ondragover=e=>{e.preventDefault();panel.classList.add('over')}
document.ondragleave=()=>panel.classList.remove('over')
document.ondrop=e=>{
  e.preventDefault()
  panel.classList.remove('over')
  if(e.dataTransfer.files.length===1)connect(e.dataTransfer.files[0])
}
if(key){
  $('h1').textContent='Receive a file'
  $('main p').textContent='Keep both tabs open until the transfer finishes.'
  connect()
}
