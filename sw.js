const version='beam-shell-v5.0'
const assets=['/','/style.css','/app.js','/network.js','/transfer.js','/identity.js','/vendor.js','/manifest.webmanifest','/icon.svg','/icon192.png','/icon512.png','/privacy.html','/faq.html','/features.html']
self.oninstall=e=>e.waitUntil(caches.open(version).then(cache=>cache.addAll(assets)))
self.onactivate=e=>e.waitUntil((async()=>{
  for(const key of await caches.keys())if(key.startsWith('beam-shell-')&&key!==version)await caches.delete(key)
  await clients.claim()
})())
async function share(req){
  const data=await req.formData()
  const text=['title','text','url'].map(k=>data.get(k)).filter(Boolean).join('\n')
  if(text.length>16000)return new Response('Shared text exceeds 16,000 characters.',{status:413})
  return Response.redirect(location.origin+'/#share='+encodeURIComponent(text),303)
}
self.onfetch=e=>{
  const req=e.request,url=new URL(req.url)
  if(url.origin!==location.origin||url.search)return
  if(req.method==='POST'&&url.pathname==='/share')e.respondWith(share(req))
  if(req.method==='GET'&&assets.includes(url.pathname))
    e.respondWith(caches.open(version).then(cache=>cache.match(req)).then(hit=>hit||fetch(req)))
}
