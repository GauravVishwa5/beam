const http = require('node:http')
const fs = require('node:fs')
const crypto = require('node:crypto')
const {WebSocketServer} = require('ws')
const env = process.env
const path = require('node:path')
const assets = new Map([
  ['index.html', fs.readFileSync(path.join(__dirname, 'index.html'))],
  ['identity.js', fs.readFileSync(path.join(__dirname, 'identity.js'))],
  ['app.js', fs.readFileSync(path.join(__dirname, 'client.js'))],
  ['network.js', fs.readFileSync(path.join(__dirname, 'network.js'))],
  ['transfer.js', fs.readFileSync(path.join(__dirname, 'transfer.js'))],
  ['style.css', fs.readFileSync(path.join(__dirname, 'style.css'))],
  ['sw.js', fs.readFileSync(path.join(__dirname, 'sw.js'))],
  ['manifest.webmanifest', fs.readFileSync(path.join(__dirname, 'manifest.webmanifest'))],
  ['icon.svg', fs.readFileSync(path.join(__dirname, 'icon.svg'))],
  ['icon192.png', fs.readFileSync(path.join(__dirname, 'icon192.png'))],
  ['icon512.png', fs.readFileSync(path.join(__dirname, 'icon512.png'))],
  ['vendor.js', fs.readFileSync(path.join(__dirname, 'vendor.js'))],
  ['privacy.html', fs.readFileSync(path.join(__dirname, 'privacy.html'))]
])
const types = {html:'text/html',js:'text/javascript',css:'text/css',svg:'image/svg+xml',png:'image/png',webmanifest:'application/manifest+json'}
const server = http.createServer((req,res)=>{
  const path = req.url.split('?')[0]
  const name = path==='/'?'index.html':path.slice(1)
  if(!['HEAD','GET'].includes(req.method) || !path.startsWith('/') || !assets.has(name))return res.writeHead(404).end()
  const bytes = assets.get(name)
    res.writeHead(200,{'Content-Type':types[name.split('.').pop()],'Cache-Control':'no-store',
      'X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer',
      'Content-Security-Policy':"default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; media-src blob:; worker-src 'self' blob:; frame-src blob:; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'"})
  res.end(bytes)
})

const origins = env.BEAM_ORIGIN?.split(',') || ['http://localhost','http://127.0.0.1','http://[::1]'].map(url=>url+':'+(env.PORT||8790))
if(env.VERCEL && !env.BEAM_ORIGIN){
  origins.push('https://beam-umber-nine.vercel.app')
  for(const host of [env.VERCEL_URL,env.VERCEL_PROJECT_PRODUCTION_URL]){
    if(host)origins.push('https://'+host)
  }
}
const rooms = new Map(), pins = new Map(), budgets = new Map()
const used = new Uint8Array(1000000)
function issuePin(){
  for(let n=0;n<100;n++){
    const pin = crypto.randomInt(1000000)
    if(!used[pin]){
      used[pin]=1
      return String(pin).padStart(6,'0')
    }
  }
}
function allow(key,cap){
  const now = Date.now()
  const deadline = Math.max(now,budgets.get(key)||0)+60000/cap
  if(deadline>now+60001 || budgets.size>20000)return false
  budgets.set(key,deadline)
  return true
}
function ice(){
  const servers=[]
  const stun=env.STUN_URLS??'stun:stun.l.google.com:19302'
  if(stun)servers.push({urls:stun.split(',')})
  if(env.TURN_SECRET && env.TURN_URLS){
    const username=Math.ceil(Date.now()/1000+900)+':'+crypto.randomUUID()
    servers.push({urls:env.TURN_URLS.split(','),username,
      credential:crypto.createHmac('sha1',env.TURN_SECRET).update(username).digest('base64')})
  }
  return servers
}
function send(s,event,data={}){
  if(s.readyState!==1)return
  if(s.bufferedAmount>131072)return s.terminate()
  s.send(JSON.stringify({event,...data}))
}
function fail(s,message='Session unavailable. Check the code, link or password.'){
  s.final=true
  send(s,'error',{message})
  s.close(4001)
}
function revoke(room){
  rooms.delete(room.token)
  pins.delete(room.code)
}
function roster(room){
  if(room.mode!=='room')return
  const live=[...room.guests.values()].filter(g=>g.approved&&g.readyState===1)
  for(const guest of live)send(guest,'roster',{
    participants:live.map(g=>'Guest '+g.slot+(g===guest?' (you)':''))
  })
}
function passwordHash(room,password){
  return crypto.createHmac('sha256',room.secret).update(password).digest()
}
function register(s,m){
  if(typeof m.name!=='string'||!m.name.trim()||m.name.length>64||typeof m.type!=='string'||m.type.length>32||
    typeof m.password!=='string'||m.password.length>128)return fail(s)
  s.device={name:m.name,type:m.type}
  if(m.event==='host'){
    if(rooms.size>=500||!allow('host'+s.ip,30))return fail(s,'Too many sessions. Try again later.')
    if(!['send','drop','room'].includes(m.mode)||!Number.isInteger(m.minutes)||m.minutes<1||m.minutes>120||
        !Number.isInteger(m.max)||m.max<1||m.max>8)return fail(s,'Invalid invitation settings.')
    const code=issuePin()
    if(!code)return fail(s,'No available codes.')
    const token=crypto.randomBytes(24).toString('hex'), expires=Date.now()+m.minutes*60000
    const room=s.room={host:s,code,token,expires,secret:crypto.randomBytes(32),remaining:m.max,mode:m.mode,guests:new Map()}
    room.hash=passwordHash(room,m.password)
    rooms.set(token,room)
    pins.set(code,room)
    room.timeout=setTimeout(()=>{
      room.remaining=0
      revoke(room)
      let active=false
      for(const guest of room.guests.values()){
        if(guest.approved)active=true
        else fail(guest,'Invitation expired.')
      }
      if(!active)return fail(s,'Invitation expired.')
      send(s,'status',{message:'Invitation expired. Existing peers remain connected.'})
      room.timeout=setTimeout(()=>fail(s,'Session ended.'),43200000)
    },m.minutes*60000)
    send(s,'invite',{token,code,expires})
  }else if(m.event==='join'){
    if(!allow('join'+s.ip,12)||!allow('global',240))return fail(s,'Too many attempts. Wait a minute.')
    const room=m.token?rooms.get(m.token):pins.get(m.code)
    if(!room||room.expires<=Date.now()||room.host.readyState!==1||room.guests.size>=12||
      !crypto.timingSafeEqual(room.hash,passwordHash(room,m.password)))return fail(s)
    s.id=crypto.randomUUID()
    s.room=room
    room.guests.set(s.id,s)
    s.timeout=setTimeout(()=>fail(s,'Approval timed out.'),90000)
    send(room.host,'request',{...s.device,mode:room.mode,id:s.id})
    send(s,'status',{id:s.id,message:'Waiting for approval'})
  }else fail(s)
}
function route(s,m){
  if(!s.room)return register(s,m)
  const room=s.room, host=s===room.host
  if(host && m.event==='revoke'){
    room.remaining=0
    revoke(room)
    for(const g of room.guests.values())if(!g.approved)fail(g,'Invitation revoked.')
    send(s,'status',{message:'Invitation revoked. Connected devices can keep sharing.'})
    return
  }
  const guest=host?room.guests.get(m.id):s
  if(!guest||guest.readyState!==1)return
  const id=guest.id
  if(host && m.event==='approve' && !guest.approved && room.remaining>0 && room.expires>Date.now()){
    guest.approved=true
    guest.slot=room.nextSlot=(room.nextSlot||0)+1
    clearTimeout(guest.timeout)
    send(guest,'ready',{...s.device,id,mode:room.mode,iceServers:ice()})
    send(s,'ready',{...guest.device,id,mode:room.mode,iceServers:ice()})
    roster(room)
    if(--room.remaining===0){
      revoke(room)
      for(const other of room.guests.values())if(!other.approved)fail(other,'Invitation already used.')
    }
  }else if(host && m.event==='reject')fail(guest,'Host closed the connection.')
  else if(guest.approved && m.event==='signal'){
    const {description,candidate}=m
    if(description && (description.type!==(host?'offer':'answer')||typeof description.sdp!=='string'))return fail(s)
    if(!description && typeof candidate?.candidate!=='string')return fail(s)
    send(host?guest:room.host,'signal',{id,description,candidate})
  }else if(guest.approved && m.event==='refresh' && allow('refresh'+s.ip,20)){
    send(s,'config',{id,iceServers:ice()})
  }
}

const hub=new WebSocketServer({server,path:'/signal',maxPayload:32768,verifyClient:({origin,req})=>
  origins.includes(origin)&&new URL(origin).host===req.headers.host&&hub.clients.size<1000})
hub.on('connection',(s,req)=>{
  s.ip=(env.TRUST_CLOUDFLARE==='1'&&req.headers['cf-connecting-ip'])||req.socket.remoteAddress
  if(!allow('open'+s.ip,90))return s.terminate()
  const initial=setTimeout(()=>s.terminate(),10000)
  s.on('message',(data,binary)=>{
    clearTimeout(initial)
    if(binary||!allow('msg'+s.ip,1500))return s.terminate()
    try{route(s,JSON.parse(data))}catch{fail(s)}
  })
  s.on('error',()=>s.terminate())
  s.on('close',code=>{
    clearTimeout(initial)
    clearTimeout(s.timeout)
    const room=s.room
    if(!room)return
    const final=s.final||code===4000
    if(s===room.host){
      clearTimeout(room.timeout)
      revoke(room)
      for(const guest of room.guests.values()){
        if(final||!guest.approved)fail(guest,'Host left or session expired.')
        else guest.close(4002)
      }
    }else{
      room.guests.delete(s.id)
      roster(room)
      send(room.host,final||!s.approved?'left':'detached',{id:s.id})
    }
  })
  s.alive=true
  s.on('pong',()=>s.alive=true)
})
setInterval(()=>{
  for(const [key,deadline] of budgets)if(deadline<Date.now())budgets.delete(key)
  for(const s of hub.clients){
    if(!s.alive)s.terminate()
    else {s.alive=false;s.ping()}
  }
},25000).unref()
server.listen(env.PORT||8790,env.HOST||'127.0.0.1')
