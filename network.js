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

const BACKOFF_MS=[1000,2000,4000,8000,12000,15000]
const MAX_RECONNECT_ATTEMPTS=20
const FATAL_ERROR_CODES=new Set(['EXPIRED','REVOKED','USED','AUTH_FAILED','NOT_FOUND','CANCELLED'])

export function connect(options={},emit){
  const isHost=!(options.token||options.code)||!!options.hostSecret
  const {
    name='Browser',
    type='Browser',
    mode='send',
    minutes=15,
    max=1,
    requireApproval=false,
    oneTime=false
  }=options
  const creds={
    token:options.token,
    code:options.code,
    hostSecret:options.hostSecret,
    guestId:options.guestId,
    guestSecret:options.guestSecret,
    password:options.password||''
  }
  const peers=new Map()
  const establishedPeers=new Set()
  const requests=new Set()
  let socket=null
  let closed=false
  let fatal=false
  let reconnectAttempts=0
  let reconnectTimer=null
  let queue=Promise.resolve()

  function send(event,data={}){
    if(socket&&socket.readyState===1)socket.send(JSON.stringify({...data,event}))
  }

  function cleanupPeer(id){
    const p=peers.get(id)
    if(!p)return
    peers.delete(id)
    clearTimeout(p.retry)
    clearTimeout(p.handshake)
    clearTimeout(p.deadline)
    clearInterval(p.refresh)
    p.pc.onconnectionstatechange=null
    p.pc.onicecandidate=null
    p.pc.ondatachannel=null
    p.channel.onmessage=null
    p.channel.onopen=null
    try{p.channel.close()}catch{}
    try{p.pc.close()}catch{}
  }

  function onOnline(){
    if(closed||fatal)return
    retry()
  }

  if(typeof window!=='undefined'){
    window.addEventListener('online',onOnline)
  }

  function close(){
    closed=true
    clearTimeout(reconnectTimer)
    reconnectTimer=null
    if(typeof window!=='undefined'){
      window.removeEventListener('online',onOnline)
    }
    for(const id of [...peers.keys()])cleanupPeer(id)
    requests.clear()
    if(socket){
      try{socket.close(4000)}catch{}
    }
  }

  function cancel(){
    if(isHost)send('cancel',{})
    close()
  }

  function disconnect(id){
    requests.delete(id)
    establishedPeers.delete(id)
    cleanupPeer(id)
    if(isHost)send('reject',{id})
    else close()
  }

  function problem(id){
    if(closed||fatal)return
    disconnect(id)
    emit('left',{id})
    emit('error',{id,message:'Could not establish a secure connection. Retry with a new invitation or check TURN settings.'})
  }

  // Lose only signalling. Never reopen admission or replay an approval.
  // Existing authenticated DTLS channels can drain without the server.
  function detach(id){
    const p=peers.get(id)
    if(!p?.established||p.channel.readyState!=='open'){
      cleanupPeer(id)
      emit('left',{id})
      return
    }
    if(p.detached)return
    p.detached=true
    clearInterval(p.refresh)
    emit('status',{id,message:'Connected without signalling. Reconnect manually if interrupted.'})
  }

  async function reportRoute(p){
    const stats=await p.pc.getStats()
    for(const entry of stats.values()){
      if(entry.type!=='candidate-pair'||entry.state!=='succeeded'||!entry.nominated)continue
      const local=stats.get(entry.localCandidateId),remote=stats.get(entry.remoteCandidateId)
      if(!local||!remote)continue
      const relay=[local,remote].some(c=>c.candidateType==='relay')
      if(peers.get(p.id)===p)emit('status',{id:p.id,message:relay?'Relayed connection':'Direct connection'})
      break
    }
  }

  function negotiate(p){
    if(!isHost||p.pc.signalingState!=='stable')return
    if(!socket||socket.readyState!==1)return
    return p.pc.setLocalDescription().then(()=>{
      if(peers.get(p.id)!==p)return
      send('signal',{id:p.id,description:p.pc.localDescription})
    })
  }

  function ready({id,name:peerName,type:peerType,mode:peerMode,iceServers}){
    requests.delete(id)
    const reconnected=peers.has(id)||establishedPeers.has(id)
    if(peers.has(id))cleanupPeer(id)
    const pc=new RTCPeerConnection({iceServers})
    const channel=pc.createDataChannel('beam',{negotiated:true,id:0,ordered:true})
    channel.binaryType='arraybuffer'
    const p={id,name:peerName,type:peerType,pc,mode:peerMode,channel,attempts:0}
    peers.set(id,p)
    p.deadline=setTimeout(()=>{
      if(peers.get(id)!==p)return
      disconnect(id)
      emit('left',{id})
    },43200000)
    p.handshake=setTimeout(()=>{
      if(peers.get(id)!==p)return
      if(!socket||socket.readyState!==1)return
      problem(id)
    },75000)
    emit('status',{id,message:'Connecting'})
    p.refresh=setInterval(()=>{
      if(peers.get(id)===p)send('refresh',{id})
    },600000)
    pc.onicecandidate=e=>{
      if(peers.get(id)===p&&e.candidate)send('signal',{id,candidate:e.candidate})
    }
    pc.ondatachannel=e=>e.channel.close()
    function recovery(delay){
      clearTimeout(p.retry)
      p.retry=setTimeout(()=>{
        if(peers.get(id)!==p||pc.connectionState==='connected')return
        // If signalling is reconnecting or peer is detached/offline, wait for fresh 'ready'
        if(!socket||socket.readyState!==1||p.detached||p.guestOffline||p.hostOffline){
          recovery(5000)
          return
        }
        if(++p.attempts>5)return problem(id)
        emit('status',{id,message:'Connection interrupted. Reconnecting…',attempts:p.attempts})
        if(isHost){
          pc.restartIce()
          negotiate(p)?.catch(()=>{})
        }
        recovery(8000)
      },delay)
    }
    recovery(20000)
    pc.onconnectionstatechange=()=>{
      if(peers.get(id)!==p)return
      if(pc.connectionState==='connected'){
        clearTimeout(p.retry)
        p.attempts=0
        reportRoute(p).catch(()=>{})
      }else if(pc.connectionState==='failed'||pc.connectionState==='disconnected'){
        emit('status',{id,message:'Connection interrupted. Reconnecting…'})
        recovery(pc.connectionState==='failed'?1000:2500)
      }else if(pc.connectionState==='connecting'){
        recovery(20000)
      }
    }
    // Wait for both peers to have computed their binding before releasing
    // the channel. No application messages can overtake the ready marker.
    let ack=false
    function deliver(){
      if(!ack||!p.binding||peers.get(id)!==p)return
      clearTimeout(p.handshake)
      p.established=true
      establishedPeers.add(id)
      channel.onmessage=null
      if(reconnected)p.reconnected=true
      emit('peer',reconnected?{...p,reconnected:true}:p)
      reportRoute(p).catch(()=>{})
    }
    channel.onmessage=e=>{
      if(peers.get(id)!==p)return
      if(e.data!=='beam-ready'||ack)return problem(id)
      ack=true
      deliver()
    }
    channel.onopen=async()=>{
      if(peers.get(id)!==p)return
      clearTimeout(p.handshake)
      p.handshake=setTimeout(()=>{
        if(peers.get(id)!==p)return
        if(!socket||socket.readyState!==1)return
        problem(id)
      },15000)
      try{
        p.binding=await bindingFor(pc,isHost)
        if(peers.get(id)!==p)return
        p.sas=p.binding.slice(0,8).toUpperCase().match(/.{4}/g).join(' ')
        channel.send('beam-ready')
        deliver()
      }catch{
        if(peers.get(id)===p)problem(id)
      }
    }
    channel.addEventListener('close',()=>{
      if(peers.get(id)!==p)return
      cleanupPeer(id)
      if(p.guestOffline||p.hostOffline||p.detached){
        return
      }
      emit('status',{id,message:'Connection interrupted. Reconnecting…'})
    })
    return negotiate(p)
  }

  function updateCreds(msg){
    if(msg.token!==undefined)creds.token=msg.token
    if(msg.code!==undefined)creds.code=msg.code
    if(msg.hostSecret!==undefined)creds.hostSecret=msg.hostSecret
    if(msg.id!==undefined&&!isHost)creds.guestId=msg.id
    if(msg.guestId!==undefined)creds.guestId=msg.guestId
    if(msg.guestSecret!==undefined)creds.guestSecret=msg.guestSecret
  }

  function restoreDetachedPeers(){
    for(const p of peers.values()){
      if(p.detached||p.guestOffline||p.hostOffline){
        p.detached=false
        p.guestOffline=false
        p.hostOffline=false
        clearInterval(p.refresh)
        p.refresh=setInterval(()=>{
          if(peers.get(p.id)===p)send('refresh',{id:p.id})
        },600000)
      }
    }
  }

  let receivedErrorOnSocket=false

  async function receive(msg){
    if(closed||fatal)return
    const {event,id,description,candidate}=msg
    if(event==='invite'){
      updateCreds(msg)
      return emit('invite',msg)
    }
    if(event==='resumed-host'){
      updateCreds(msg)
      restoreDetachedPeers()
      return emit('resumed-host',msg)
    }
    if(event==='settings-updated'){
      return emit('settings-updated',msg)
    }
    if(event==='joined'){
      updateCreds(msg)
      return emit('joined',msg)
    }
    if(event==='resumed-guest'){
      updateCreds(msg)
      restoreDetachedPeers()
      return emit('resumed-guest',msg)
    }
    if(event==='password-required'){
      return emit('password-required',msg)
    }
    if(event==='host-offline'){
      for(const p of peers.values()){
        p.hostOffline=true
        clearTimeout(p.retry)
        clearInterval(p.refresh)
        if(p.channel?.readyState!=='open'){
          cleanupPeer(p.id)
        }
      }
      return emit('host-offline',msg)
    }
    if(event==='host-online'){
      for(const p of peers.values())p.hostOffline=false
      return emit('host-online',msg)
    }
    if(event==='guest-offline'){
      const p=peers.get(id)
      if(p){
        p.guestOffline=true
        clearTimeout(p.retry)
        clearInterval(p.refresh)
        if(p.channel?.readyState!=='open'){
          cleanupPeer(id)
        }
      }
      return emit('guest-offline',msg)
    }
    if(event==='ready')return ready(msg)
    if(event==='request'){
      requests.add(id)
      return emit('request',msg)
    }
    if(event==='detached')return detach(id)
    if(event==='left'){
      requests.delete(id)
      establishedPeers.delete(id)
      cleanupPeer(id)
      return emit('left',msg)
    }
    if(event==='error'){
      receivedErrorOnSocket=true
      if(msg.code==='INVALID_PASSWORD'){
        return emit('error',msg)
      }
      if(msg.code&&FATAL_ERROR_CODES.has(msg.code)){
        fatal=true
        for(const key of [...peers.keys()])emit('left',{id:key})
        close()
        return emit('error',msg)
      }
      return emit('error',msg)
    }
    if(event==='config'){
      peers.get(id)?.pc.setConfiguration({iceServers:msg.iceServers})
      return
    }
    if(event!=='signal')return emit(event,msg)
    const p=peers.get(id)
    if(!p)return
    if(description){
      await p.pc.setRemoteDescription(description)
      if(!isHost){
        await p.pc.setLocalDescription()
        if(peers.get(id)===p)send('signal',{id,description:p.pc.localDescription})
      }
    }else if(candidate){
      await p.pc.addIceCandidate(candidate)
    }
  }

  function sendRegistration(){
    if(isHost&&creds.token&&creds.hostSecret){
      send('resume-host',{token:creds.token,hostSecret:creds.hostSecret,name,type})
    }else if(isHost){
      send('host',{
        name,
        type,
        mode,
        password:creds.password||'',
        minutes:Number(minutes),
        max:Number(max),
        requireApproval:!!requireApproval,
        oneTime:!!oneTime
      })
    }else if(creds.token&&creds.guestId&&creds.guestSecret){
      send('resume-guest',{token:creds.token,guestId:creds.guestId,guestSecret:creds.guestSecret,name,type})
    }else{
      send('join',{
        name,
        type,
        password:creds.password||'',
        token:creds.token,
        code:creds.code!==undefined&&creds.code!==null&&creds.code!==''?String(creds.code):undefined
      })
    }
  }

  function scheduleReconnect(){
    if(closed||fatal)return
    reconnectAttempts++
    if(reconnectAttempts>MAX_RECONNECT_ATTEMPTS){
      emit('reconnect-failed',{message:'Could not reconnect automatically.'})
      return
    }
    const online=typeof navigator!=='undefined'?navigator.onLine:true
    emit('reconnecting',{attempt:reconnectAttempts,maxAttempts:MAX_RECONNECT_ATTEMPTS,online})
    const delay=BACKOFF_MS[Math.min(reconnectAttempts-1,BACKOFF_MS.length-1)]
    clearTimeout(reconnectTimer)
    reconnectTimer=setTimeout(()=>{
      reconnectTimer=null
      openSocket()
    },delay)
  }

  function openSocket(){
    if(closed||fatal)return
    if(socket&&(socket.readyState===0||socket.readyState===1))return
    clearTimeout(reconnectTimer)
    reconnectTimer=null
    receivedErrorOnSocket=false
    const ws=new WebSocket((location.protocol==='https:'?'wss://':'ws://')+location.host+'/signal')
    socket=ws
    ws.onopen=()=>{
      if(ws!==socket)return
      if(closed||fatal){
        try{ws.close(4000)}catch{}
        return
      }
      reconnectAttempts=0
      sendRegistration()
    }
    ws.onmessage=e=>{
      if(ws!==socket)return
      const msg=JSON.parse(e.data)
      queue=queue.then(()=>receive(msg)).catch(()=>{
        if(msg.id&&peers.has(msg.id))problem(msg.id)
      })
    }
    ws.onclose=e=>{
      if(ws!==socket)return
      if(closed||fatal||e.code===4000){
        if(!closed)close()
        return
      }
      if(e.code===4001){
        fatal=true
        for(const id of requests)emit('left',{id})
        requests.clear()
        for(const id of [...peers.keys()])emit('left',{id})
        close()
        if(!receivedErrorOnSocket){
          emit('error',{message:'Signalling unavailable. Check your connection and start a new session.'})
        }
        return
      }
      for(const id of requests)emit('left',{id})
      requests.clear()
      for(const id of [...peers.keys()])detach(id)
      scheduleReconnect()
    }
  }

  function updateSettings(patch){
    if(patch&&'password' in patch)creds.password=patch.password??''
    send('update-settings',patch||{})
  }

  function submitPassword(pw){
    creds.password=pw??''
    if(socket&&socket.readyState===1){
      send('join',{
        name,
        type,
        password:creds.password,
        token:creds.token,
        code:creds.code!==undefined&&creds.code!==null&&creds.code!==''?String(creds.code):undefined
      })
    }else{
      retry()
    }
  }

  function retry(){
    if(closed||fatal)return
    reconnectAttempts=0
    clearTimeout(reconnectTimer)
    reconnectTimer=null
    if(!socket||(socket.readyState!==0&&socket.readyState!==1)){
      openSocket()
    }
  }

  openSocket()

  return {
    approve:id=>send('approve',{id}),
    reject:disconnect,
    revoke:()=>send('revoke',{}),
    cancel,
    updateSettings,
    submitPassword,
    retry,
    disconnect,
    close
  }
}
