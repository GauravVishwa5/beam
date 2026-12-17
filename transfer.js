const MiB = 1048576, cap = 64*MiB, windowBytes = 2*MiB
let reserved = 0
function check(ok) {
  if (!ok) throw Error('Invalid transfer message or unsupported file metadata.')
}
function validate({name,path,size,type,kind}) {
  check(typeof path==='string' && path.length<=800 && typeof name==='string' &&
    typeof type==='string' && type.length<=128 && ['file','text','link'].includes(kind) &&
    Number.isSafeInteger(size) && size>=0 && size<=2**44)
  const parts=path.split('/')
  check(parts.length<=32 && parts.at(-1)===name)
  for (const part of parts) check(part && part.length<=240 &&
    !/[\\:*?"<>|\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]|[. ]$|^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(part))
}
function node(parent,tag,label=''){
  const el=document.createElement(tag)
  el.textContent=label
  parent.append(el)
  return el
}
function button(parent,label,handler){
  const b=node(parent,'button',label)
  b.type='button'
  b.onclick=handler
  return b
}
const bytes=n=>n<1024?n+' B':n<MiB?(n/1024).toFixed(1)+' KiB':(n/MiB).toFixed(2)+' MiB'
const hex=a=>Array.from(a,x=>x.toString(16).padStart(2,'0')).join('')
function digest(meta){
  return BeamLib.sha256.create().update(new TextEncoder().encode(JSON.stringify(meta)))
}
async function destination(batch,file){
  if (batch.handle) return batch.handle.createWritable()
  if (!batch.dir) return null
  let dir=batch.dir
  for(const part of file.path.split('/').slice(0,-1))
    dir=await dir.getDirectoryHandle(part,{create:true})
  // Never intentionally replace an existing file during a batch write.
  for(let i=0;i<1000;i++){
    const name=i?i+'-'+file.name:file.name
    try { await dir.getFileHandle(name) }
    catch(e){
      if(e.name==='NotFoundError')return (await dir.getFileHandle(name,{create:true})).createWritable()
      if(e.name!=='TypeMismatchError')throw e
    }
  }
  throw Error('Too many matching filenames')
}

export function setup(channel,root,onReceived,onHistory,pc){
  let outgoing, incoming, closed=false, queued=0, pending=Promise.resolve()
  let period=performance.now(), offers=0, messages=0
  const chunk=Math.min(16384,pc?.sctp?.maxMessageSize||16384)-16
  check(chunk>0)
  channel.binaryType='arraybuffer'
  channel.bufferedAmountLowThreshold=256*1024
  function emit(b,op,value){
    if(closed)return
    if(channel.readyState!=='open'||channel.bufferedAmount>4*MiB)return close()
    channel.send(JSON.stringify({op,id:b.id,to:b.sending?'in':'out',value}))
  }
  function alive(b){return !closed && b===(b.sending?outgoing:incoming)}
  function refresh(b,force=false){
    const now=performance.now()
    if(!force && now-b.draw<150)return
    b.draw=now
    const count=status=>b.rows.filter(r=>r.state===status).length
    const done=b.rows.reduce((n,r)=>n+r.offset,0)
    if(now-b.sample>=500){
      b.rate=(done-b.last)*1000/(now-b.sample)
      b.sample=now
      b.last=done
    }
    b.bar.max=b.total||1
    b.bar.value=done||(!b.total && count('Verified')===b.rows.length?1:0)
    b.stats.textContent=Math.floor(b.bar.value/b.bar.max*100)+'% · '+bytes(done)+' / '+bytes(b.total)+
      ' · '+count('Verified')+' verified · '+count('Queued')+' queued · '+count('Failed')+' failed · '+count('Cancelled')+' cancelled'
    b.details.textContent='Now '+bytes(b.rate)+'/s · Average '+bytes(Math.round(done*1000/Math.max(1,now-b.start)))+
      '/s'+(b.rate?' · About '+Math.ceil((b.total-done)/b.rate)+' s left':'')
    if(b.current)drawRow(b.current)
  }
  function drawRow(r){
    r.label.textContent=r.state+' · '+bytes(r.offset)+' / '+bytes(r.meta.size)
    r.bar.value=r.state==='Verified'?r.bar.max:r.offset
  }
  function finishRow(b,r,state){
    if(r.finished)return
    r.finished=true
    r.state=state
    r.skip?.remove()
    r.writer?.abort().catch(()=>{})
    r.parts=null
    r.block=null
    r.hash=null
    drawRow(r)
    refresh(b,true)
    try{onHistory({name:r.meta.name,size:r.meta.size,direction:b.sending?'Sent':'Received',status:state})}catch{}
  }
  function end(b,msg,notify=true){
    if(b.ended)return
    b.ended=true
    b.view.setAttribute('data-ended','')
    if(notify)emit(b,'cancel')
    if(b.sending)outgoing=null
    else incoming=null
    reserved-=b.quota
    clearInterval(b.interval)
    for(const r of b.rows)if(!r.finished)finishRow(b,r,msg==='Cancelled'?'Cancelled':'Failed')
    b.controls.replaceChildren()
    b.status.textContent=msg
    b.rate=0
    refresh(b,true)
    if(b.sending){
      const failed=b.rows.filter(r=>r.state==='Failed')
      if(failed.length && !closed)button(b.controls,'Retry failed files',()=>{
        if(outgoing)return b.status.textContent='Finish the current queue before retrying.'
        send(failed.map(r=>r.file))
      })
    }
    button(b.controls,'Dismiss',()=>b.view.remove())
  }
  function close(){
    if(closed)return
    closed=true
    for(const b of [outgoing,incoming])if(b)end(b,'Disconnected. Reconnect and retry.',false)
    channel.close()
  }
  function make(id,sending){
    const b={id,sending,rows:[],total:0,quota:0,index:0,start:performance.now(),sample:performance.now(),last:0,rate:0}
    b.view=node(root,'section')
    const old=root.querySelectorAll?.('.transfer[data-ended]')
    if(old?.length>=6)old[0].remove()
    b.view.className='transfer'
    node(b.view,'h3',sending?'Sending':'Incoming files')
    b.status=node(b.view,'p',sending?'Waiting for receiver':'Review the files before accepting.')
    b.status.role='status'
    b.bar=node(b.view,'progress')
    b.bar.setAttribute('aria-label',sending?'Sent':'Received')
    b.stats=node(b.view,'p')
    const details=node(b.view,'details')
    node(details,'summary','Transfer details')
    b.details=node(details,'p')
    b.list=node(b.view,'ol')
    b.controls=node(b.view,'div')
    b.interval=setInterval(()=>refresh(b),1000)
    return b
  }
  function add(b,meta,file){
    validate(meta)
    check(b.rows.length<100)
    const item=node(b.list,'li')
    node(item,'div',meta.path+' · '+(meta.type||'File'))
    const r={meta,file,state:'Queued',offset:0,label:node(item,'small'),bar:node(item,'progress')}
    r.bar.max=meta.size||1
    r.bar.setAttribute('aria-label',meta.path)
    const i=b.rows.push(r)-1
    if(file)r.skip=button(item,'Skip',()=>{
      if(r.state!=='Queued'||!alive(b))return
      finishRow(b,r,'Cancelled')
      emit(b,'skip',i)
    })
    b.total+=meta.size
    drawRow(r)
  }
  function status(b){
    b.status.textContent=b.local?'Paused':b.remote?'Paused by other device':b.current?.state||'Waiting for receiver'
  }
  function controls(b){
    b.controls.replaceChildren()
    const pause=button(b.controls,'Pause',()=>{
      b.local=!b.local
      pause.textContent=b.local?'Resume':'Pause'
      status(b)
      emit(b,'pause',b.local)
      if(b.sending)pump(b).catch(close)
    })
    button(b.controls,'Cancel',()=>end(b,'Cancelled'))
  }
  function offer(b){
    check(b.rows.length && !b.offered)
    b.offered=true
    refresh(b,true)
    async function accept(method){
      if(b.picking||b.started)return
      b.picking=true
      try{
        if(method==='file')b.handle=await window.showSaveFilePicker({suggestedName:b.rows[0].meta.name})
        else if(method==='dir')b.dir=await window.showDirectoryPicker({mode:'readwrite'})
        else {
          if(reserved+b.total>cap)throw Error('Discard previous previews first.')
          reserved+=b.total
          b.quota=b.total
        }
      }catch(e){
        b.picking=false
        b.status.textContent=e.message
        return
      }
      if(!alive(b))return
      b.started=true
      b.start=performance.now()
      controls(b)
      next(b)
    }
    if(b.total<=cap)button(b.controls,'Accept in browser',()=>accept('memory')).className='primary'
    const single=b.rows.length===1&&!b.rows[0].meta.path.includes('/')
    if(single&&window.showSaveFilePicker)button(b.controls,'Save directly to disk',()=>accept('file'))
    if(window.showDirectoryPicker)button(b.controls,'Save to folder',()=>accept('dir'))
    else if(!single)node(b.controls,'p','Browser previews save individually. Use a browser with folder access to keep paths.')
    if(!b.controls.querySelector('button'))b.status.textContent='Above 64 MiB, use a secure browser with disk access or send smaller batches.'
    button(b.controls,'Decline',()=>end(b,'Cancelled'))
  }
  async function next(b){
    if(!alive(b))return
    while(b.rows[b.index]?.finished)b.index++
    const r=b.rows[b.index]
    if(!r){
      emit(b,'complete')
      end(b,b.rows.every(x=>x.state==='Verified')?'Verified · Completed':'Queue finished with skipped or failed files',false)
      return
    }
    b.current=r
    r.state='Preparing'
    status(b)
    try{r.writer=await destination(b,r.meta)}
    catch{return result(b,r,false)}
    if(!alive(b)||r.finished){
      r.writer?.abort().catch(()=>{})
      return
    }
    r.hash=digest(r.meta)
    r.parts=[]
    r.state='Transferring'
    status(b)
    emit(b,'start',b.index)
  }
  function result(b,r,success){
    if(!alive(b)||r.finished)return
    finishRow(b,r,success?'Verified':'Failed')
    emit(b,'result',[b.index,success])
    next(b)
  }
  async function pump(b){
    const r=b.current
    if(!r||r.busy||r.finished||r.sent)return
    r.busy=true
    try{
      while(alive(b)&&!r.finished&&!b.local&&!b.remote&&
        r.pos-r.offset<windowBytes && channel.bufferedAmount<MiB){
        if(r.pos===r.meta.size){
          r.sent=true
          r.state='Verifying'
          status(b)
          emit(b,'hash',[b.index,hex(r.hash.digest())])
          break
        }
        if(!r.block||r.pos===r.blockEnd){
          r.block=new Uint8Array(await r.file.slice(r.pos,r.pos+256*1024).arrayBuffer())
          r.blockEnd=r.pos+r.block.length
        }
        if(!alive(b)||r.finished||b.local||b.remote)break
        const start=r.block.length-(r.blockEnd-r.pos)
        const data=r.block.subarray(start,start+chunk)
        check(data.byteLength)
        const packet=new Uint8Array(16+data.byteLength)
        const header=new DataView(packet.buffer)
        header.setUint32(0,b.id)
        header.setUint32(4,b.index)
        header.setFloat64(8,r.pos)
        packet.set(data,16)
        r.hash.update(packet.subarray(16))
        channel.send(packet)
        r.pos+=data.byteLength
      }
    }catch{
      r.sent=true
      emit(b,'readError',b.index)
    }finally{r.busy=false}
  }
  channel.addEventListener('bufferedamountlow',()=>{if(outgoing)pump(outgoing).catch(close)})
  async function receivePacket(data){
    const header=new DataView(data), b=incoming
    if(!b||header.getUint32(0)!==b.id||header.getUint32(4)<b.index)return
    const r=b.current, piece=new Uint8Array(data,16)
    check(header.getUint32(4)===b.index&&r?.hash&&header.getFloat64(8)===r.offset&&
      piece.length>0&&piece.length<=16384&&piece.length+r.offset<=r.meta.size)
    if(r.writer){
      try{await r.writer.write(piece)}catch{return result(b,r,false)}
    }else{
      // A hostile peer can send one-byte messages. Bound object overhead too.
      const slab=256*1024
      for(let i=0;i<piece.length;){
        const pos=r.offset+i, index=Math.floor(pos/slab)
        const block=r.parts[index]??=new Uint8Array(Math.min(slab,r.meta.size-index*slab))
        const n=Math.min(piece.length-i,block.length-pos%slab)
        block.set(piece.subarray(i,i+n),pos%slab)
        i+=n
      }
    }
    if(!alive(b))return
    r.hash.update(piece)
    r.offset+=piece.length
    refresh(b)
    if(r.offset-(r.ack||0)>=256*1024||r.offset===r.meta.size){
      r.ack=r.offset
      emit(b,'ack',[b.index,r.offset])
    }
  }
  async function verify(b,r,expected){
    r.state='Verifying'
    status(b)
    if(r.offset!==r.meta.size||hex(r.hash.digest())!==expected)return result(b,r,false)
    try{
      if(r.writer){
        await r.writer.close()
        r.writer=null
      }else{
        const file=new File(r.parts,r.meta.name,{type:'application/octet-stream'})
        file.kind=r.meta.kind
        file.path=r.meta.path
        b.quota-=file.size
        file.release=()=>{reserved-=file.size;file.release=()=>{}}
        try{onReceived(file)}catch(e){file.release();throw e}
      }
      result(b,r,true)
    }catch{result(b,r,false)}
  }
  async function handle(data){
    if(closed)return
    if(typeof data!=='string')return receivePacket(data)
    if(performance.now()-period>10000){period=performance.now();messages=offers=0}
    check(++messages<20000)
    check(data.length<=8192)
    const {id,to,op,value:v}=JSON.parse(data)
    const b=to==='out'?outgoing:incoming
    if(op==='batch'){
      check(++offers<=12&&!incoming&&Number.isInteger(id)&&id>=0&&id<2**32)
      incoming=make(id,false)
      return
    }
    if(!b||b.id!==id)return
    const r=b.current
    if(op==='cancel')return end(b,'Cancelled',false)
    if(op==='pause'){
      b.remote=!!v
      status(b)
      if(b.sending)pump(b).catch(close)
      return
    }
    if(!b.sending){
      if(op==='file'&&!b.offered)return add(b,v)
      if(op==='offer')return offer(b)
      if(op==='skip'){
        check(Number.isInteger(v))
        const row=b.rows[v]
        check(row&&!row.offset)
        finishRow(b,row,'Cancelled')
        if(row===r)next(b)
        return
      }
      if(op==='readError'&&v===b.index)return result(b,r,false)
      if(op==='hash'&&v[0]===b.index)return verify(b,r,v[1])
      if((op==='readError'&&v<b.index)||(op==='hash'&&v[0]<b.index))return
    }else{
      if(op==='complete'){
        check(b.rows.every(row=>row.finished))
        return end(b,b.rows.every(row=>row.state==='Verified')?'Verified · Completed':'Queue finished with skipped or failed files',false)
      }
      if(op==='start'){
        const row=b.rows[v]
        check(Number.isInteger(v)&&row&&(!r||r.finished))
        if(row.finished)return
        if(!b.started)b.start=performance.now()
        b.started=true
        b.index=v
        b.current=row
        row.skip.remove()
        row.hash=digest(row.meta)
        row.pos=0
        row.state='Transferring'
        status(b)
        pump(b).catch(close)
        return
      }
      if(op==='ack'){
        if(v[0]!==b.index||r?.finished)return
        check(Number.isInteger(v[1])&&v[1]>=r.offset&&v[1]<=r.pos)
        r.offset=v[1]
        refresh(b)
        pump(b).catch(close)
        return
      }
      if(op==='result'){
        check(Number.isInteger(v[0]))
        const row=b.rows[v[0]]
        check(row&&(!v[1]||(row.sent&&row.offset===row.meta.size)))
        finishRow(b,row,v[1]?'Verified':'Failed')
        return
      }
    }
    close()
  }
  channel.addEventListener('message',e=>{
    const cost=typeof e.data==='string'?e.data.length*2+256:e.data.byteLength+256
    queued+=cost
    if(queued>8*MiB||closed)return close()
    pending=pending.then(()=>handle(e.data)).catch(close).finally(()=>queued-=cost)
  })
  channel.addEventListener('close',close)
  function send(files){
    if(closed||outgoing)throw Error('Wait for the current queue or reconnect.')
    if(!files.length||files.length>100)throw Error('Choose 1–100 files per queue.')
    const metas=Array.from(files,file=>{
      const meta={name:file.name,path:file.path||file.webkitRelativePath||file.name,
        size:file.size,type:file.type,kind:file.kind||'file'}
      validate(meta)
      return meta
    })
    const b=outgoing=make(crypto.getRandomValues(new Uint32Array(1))[0],true)
    emit(b,'batch')
    metas.forEach((meta,i)=>{
      add(b,meta,files[i])
      emit(b,'file',meta)
    })
    emit(b,'offer')
    controls(b)
    refresh(b,true)
  }
  return {send,close}
}
