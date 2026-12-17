const http = require('node:http')
const fs = require('node:fs')
const crypto = require('node:crypto')
const {WebSocketServer} = require('ws')
const path = require('node:path')
// Literal paths let serverless file tracing include both browser assets.
const assets = {
  '/':[fs.readFileSync(path.join(__dirname,'index.html')),'text/html'],
  '/app.js':[fs.readFileSync(path.join(__dirname,'client.js')),'text/javascript']
}
const server = http.createServer((req,res)=>{
  const asset = Object.hasOwn(assets,req.url) && assets[req.url]
  if(!asset) return res.writeHead(404).end()
  res.writeHead(200,{'Content-Type':asset[1]+'; charset=utf-8','Cache-Control':'no-store',
    'Content-Security-Policy':"default-src 'self'; style-src 'unsafe-inline'; img-src blob:; media-src blob:; frame-ancestors 'none'; base-uri 'none'"})
  res.end(asset[0])
})
const rooms = new Map()
const hub = new WebSocketServer({server,maxPayload:32768})
hub.on('connection',(s,req)=>{
  const match = /^\/(send|receive)\/([a-f0-9]{32})$/.exec(req.url)
  if(!match || !['http://','https://'].some(protocol=>req.headers.origin===protocol+req.headers.host)) return s.close()
  const [,role,id]=match
  const host=rooms.get(id)
  if(role==='send' ? host || rooms.size>=500 : !host || host.peer) return s.close()
  if(host){host.peer=s;s.peer=host}
  else rooms.set(id,s)
  const iceServers=[{urls:'stun:stun.l.google.com:19302'}]
  if(process.env.TURN_SECRET && process.env.TURN_URLS){
    const username=Math.ceil(Date.now()/1000+86400)+':'+crypto.randomUUID()
    iceServers.push({urls:process.env.TURN_URLS.split(','),username,
      credential:crypto.createHmac('sha1',process.env.TURN_SECRET).update(username).digest('base64')})
  }
  s.send(JSON.stringify({iceServers}))
  if(host)host.send('{"start":true}')
  let count=0
  s.on('message',data=>{
    if(++count>256 || !s.peer)return s.close()
    try{
      const {candidate,description}=JSON.parse(data)
      s.peer.send(JSON.stringify({candidate,description}))
    }catch{s.close()}
  })
  s.on('error',()=>s.terminate())
  s.on('close',()=>{
    if(!host)rooms.delete(id)
    s.peer?.close()
  })
  s.alive=true
  s.on('pong',()=>s.alive=true)
})
setInterval(()=>{
  for(const s of hub.clients){
    if(!s.alive)s.terminate()
    else {s.alive=false;s.ping()}
  }
},25000).unref()
server.listen(process.env.PORT||8787,process.env.HOST||'127.0.0.1')
