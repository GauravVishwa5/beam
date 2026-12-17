const algo={name:'ECDSA',namedCurve:'P-256'}
const signature={name:'ECDSA',hash:'SHA-256'}
const bytes=s=>new TextEncoder().encode(s)
const request=r=>new Promise((resolve,reject)=>{
 r.onsuccess=()=>resolve(r.result)
 r.onerror=()=>reject(r.error)
})
let key
async function identity(){
 const candidate=await crypto.subtle.generateKey(algo,false,['sign','verify'])
 const open=indexedDB.open('beam-device',1)
 open.onupgradeneeded=()=>open.result.createObjectStore('keys')
 const db=await request(open)
 const store=db.transaction('keys','readwrite').objectStore('keys')
 const saved=await request(store.get('identity'))
 if(!saved)await request(store.put(candidate,'identity'))
 db.close()
 return saved||candidate
}
export function authenticate(peer,host,ready,failed){
 const dc=peer.pc.createDataChannel('identity',{negotiated:true,id:100})
 const nonce=crypto.randomUUID()
 const keys=key??=identity()
 keys.catch(failed)
 dc.onopen=()=>dc.send(JSON.stringify({challenge:nonce}))
 let answered=false,verified=false
 const timeout=setTimeout(()=>{dc.close();failed()},15000)
 dc.onclose=()=>clearTimeout(timeout)
 dc.onmessage=async e=>{
  try{
   if(typeof e.data!=='string'||e.data.length>1024)throw Error()
   const {challenge,pub,sig}=JSON.parse(e.data)
   if(challenge && !answered){
    answered=true
    if(typeof challenge!=='string'||challenge.length!==36)throw Error()
    const {privateKey,publicKey}=await keys
    const proof=await crypto.subtle.sign(signature,privateKey,bytes(peer.binding+host+challenge))
    dc.send(JSON.stringify({pub:[...new Uint8Array(await crypto.subtle.exportKey('raw',publicKey))],sig:[...new Uint8Array(proof)]}))
   }else if(!verified){
    verified=true
    if(!Array.isArray(pub)||!Array.isArray(sig)||pub.length!==65||pub[0]!==4||sig.length!==64)throw Error()
    const raw=new Uint8Array(pub)
    const remote=await crypto.subtle.importKey('raw',raw,algo,false,['verify'])
    if(!await crypto.subtle.verify(signature,remote,new Uint8Array(sig),bytes(peer.binding+(!host)+nonce)))throw Error()
    clearTimeout(timeout)
    ready(Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',raw)),n=>n.toString(16).padStart(2,'0')).join(''))
   }
  }catch{dc.close();failed()}
 }
}
