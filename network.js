// Each guest has a distinct DTLS session with the host. Fingerprints are
// ordered by role so both endpoints see the same verification string.
async function bindingFor(pc,host){
  const pair=[pc.localDescription,pc.remoteDescription]
  if(!host)pair.reverse()
  const prints=pair.map(d=>{
    const matches=new Set(Array.from(d.sdp.matchAll(/^a=fingerprint:sha-256 ([\dA-F:]{95})\r?$/gmi),m=>m[1].toUpperCase()))
    if(matches.size!==1)throw Error('Missing DTLS fingerprint')
    return [...matches][0]
  })
  const bytes=new TextEncoder().encode('beam-v2\n'+prints.join('\n'))
  const digest=await crypto.subtle.digest('SHA-256',bytes)
  return Array.from(new Uint8Array(digest),x=>x.toString(16).padStart(2,'0')).join('')
}

export function connect(options,emit){
  const host=!(options.token||options.code)
  const socket=new WebSocket((location.protocol==='https:'?'wss://':'ws://')+location.host+'/signal')
  const peers=new Map()
  const requests=new Set()
  let closed=false
  function send(event,data){
    if(socket.readyState===1)socket.send(JSON.stringify({...data,event}))
  }
  function remove(id){
    const p=peers.get(id)
    if(p){
      peers.delete(id)
      clearTimeout(p.retry)
      clearTimeout(p.handshake)
      clearTimeout(p.deadline)
      clearInterval(p.refresh)
      p.channel.close()
      p.pc.close()
    }
  }
  function close(){
    closed=true
    for(const id of peers.keys())remove(id)
    socket.close(4000)
  }
  function disconnect(id){
    requests.delete(id)
    remove(id)
    if(host)send('reject',{id})
    else close()
  }
  function problem(id){
    if(closed)return
    disconnect(id)
    emit('left',{id})
    emit('error',{id,message:'Could not establish a secure connection. Retry with a new invitation or check TURN settings.'})
  }
  // Lose only signalling. Never reopen admission or replay an approval.
  // Existing authenticated DTLS channels can drain without the server.
  function detach(id){
    const p=peers.get(id)
    if(!p?.established||p.channel.readyState!=='open'){
      remove(id)
      emit('left',{id})
      return
    }
    p.detached=true
    clearInterval(p.refresh)
    emit('status',{id,message:'Connected without signalling. Reconnect manually if interrupted.'})
  }
  async function reportRoute(p){
    const stats=await p.pc.getStats()
    for(const entry of stats.values()){
      if(entry.type!=='candidate-pair'||entry.state!=='succeeded'||!entry.nominated)continue
      const local=stats.get(entry.localCandidateId), remote=stats.get(entry.remoteCandidateId)
      if(!local||!remote)continue
      const relay=[local,remote].some(c=>c.candidateType==='relay')
      if(peers.has(p.id))emit('status',{id:p.id,message:relay?'Relayed connection':'Direct connection'})
      break
    }
  }
  function negotiate(p){
    if(!host||p.pc.signalingState!=='stable')return
    return p.pc.setLocalDescription().then(()=>send('signal',{id:p.id,description:p.pc.localDescription}))
  }
  function ready({id,name,type,mode,iceServers}){
    requests.delete(id)
    const pc=new RTCPeerConnection({iceServers})
    const channel=pc.createDataChannel('beam',{negotiated:true,id:0,ordered:true})
    channel.binaryType='arraybuffer'
    const p={id,name,type,pc,mode,channel,attempts:0}
    peers.set(id,p)
    p.deadline=setTimeout(()=>{
      if(!peers.has(id))return
      disconnect(id)
      emit('left',{id})
    },43200000)
    p.handshake=setTimeout(()=>problem(id),75000)
    emit('status',{id,message:'Connecting'})
    p.refresh=setInterval(()=>send('refresh',{id}),600000)
    pc.onicecandidate=e=>{if(e.candidate)send('signal',{id,candidate:e.candidate})}
    pc.ondatachannel=e=>e.channel.close()
    function recovery(delay){
      clearTimeout(p.retry)
      p.retry=setTimeout(()=>{
        if(!peers.has(id)||pc.connectionState==='connected')return
        if(++p.attempts>3)return problem(id)
        emit('status',{id,message:'Reconnecting',attempts:p.attempts})
        if(host&&!p.detached){
          pc.restartIce()
          negotiate(p)?.catch(()=>problem(id))
        }
        recovery(12000)
      },delay)
    }
    recovery(20000)
    pc.onconnectionstatechange=()=>{
      if(!peers.has(id))return
      if(pc.connectionState==='connected'){
        clearTimeout(p.retry)
        p.attempts=0
        reportRoute(p).catch(()=>{})
      }else if(['failed','disconnected'].includes(pc.connectionState)){
        emit('status',{id,message:'Reconnecting'})
        recovery(2500)
      }else if(pc.connectionState==='connecting')recovery(20000)
    }
    // Wait for both peers to have computed their binding before releasing
    // the channel. No application messages can overtake the ready marker.
    let ack=false
    function deliver(){
      if(!ack||!p.binding||!peers.has(id))return
      clearTimeout(p.handshake)
      p.established=true
      channel.onmessage=null
      emit('peer',p)
      reportRoute(p).catch(()=>{})
    }
    channel.onmessage=e=>{
      if(e.data!=='beam-ready'||ack)return problem(id)
      ack=true
      deliver()
    }
    channel.onopen=async()=>{
      clearTimeout(p.handshake)
      p.handshake=setTimeout(()=>problem(id),15000)
      try{
        p.binding=await bindingFor(pc,host)
        p.sas=p.binding.slice(0,8).toUpperCase().match(/.{4}/g).join(' ')
        channel.send('beam-ready')
        deliver()
      }catch{problem(id)}
    }
    channel.addEventListener('close',()=>{
      if(!peers.has(id))return
      disconnect(id)
      emit('left',{id})
    })
    return negotiate(p)
  }
  async function receive(msg){
    if(closed)return
    const {event,id,description,candidate}=msg
    if(event==='ready')return ready(msg)
    if(event==='request')requests.add(id)
    if(event==='detached')return detach(id)
    if(event==='left'){requests.delete(id);remove(id)}
    if(event==='error'){
      for(const key of peers.keys())emit('left',{id:key})
      close()
    }
    if(event==='config')return peers.get(id)?.pc.setConfiguration({iceServers:msg.iceServers})
    if(event!=='signal')return emit(event,msg)
    const p=peers.get(id)
    if(!p)return
    if(description){
      await p.pc.setRemoteDescription(description)
      if(!host){
        await p.pc.setLocalDescription()
        send('signal',{id,description:p.pc.localDescription})
      }
    }else await p.pc.addIceCandidate(candidate)
  }
  let queue=Promise.resolve()
  socket.onmessage=e=>{
    const msg=JSON.parse(e.data)
    queue=queue.then(()=>receive(msg)).catch(()=>problem(msg.id))
  }
  socket.onopen=()=>{
    const {name='Browser',type='Browser',mode='send',password='',minutes=15,max=1,token,code}=options
    send(host?'host':'join',{name,type,mode,password,minutes:Number(minutes),max:Number(max),token,code:String(code)})
  }
  socket.onclose=e=>{
    if(!closed){
      for(const id of requests)emit('left',{id})
      requests.clear()
      if(e.code!==4001){
        for(const id of peers.keys())detach(id)
        if(peers.size){
          emit('status',{message:'Signalling lost. Existing transfers can continue. Create a new session for new devices.'})
          return
        }
      }
      for(const id of peers.keys())emit('left',{id})
      close()
      emit('error',{message:'Signalling unavailable. Check your connection and start a new session.'})
    }
  }
  return {approve:id=>send('approve',{id}),revoke:()=>send('revoke',{}),reject:disconnect,disconnect,close}
}
