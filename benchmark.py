import subprocess,os,time,sys
from pathlib import Path
from playwright.sync_api import sync_playwright
os.chdir(Path(__file__).parent)
server=subprocess.Popen(['node','server.js'],env=dict(os.environ,PORT='8794',STUN_URLS=''))
out=open('benchmark-rerun.md','a',encoding='utf8')
def log(s):
 print(s,flush=True)
 print(s,file=out,flush=True)
try:
 with sync_playwright() as p:
  extra='--1gb' in sys.argv
  args=['--enable-precise-memory-info']
  if extra:
   profile=p.chromium.launch_persistent_context('',headless=True,args=args)
   b=profile.browser
   scope='tabs in one temporary profile'
  else:
   b=p.chromium.launch(args=args)
   scope='isolated browser contexts'
  browser=b.new_browser_cdp_session()
  def cpu():
   return sum(i['cpuTime'] for i in browser.send('SystemInfo.getProcessInfo')['processInfo'])
  a,c=[(profile if extra else b).new_page() for _ in range(2)]
  for t in [a,c]:
   t.set_default_timeout(8000)
   t.on('pageerror',lambda e:print(e))
   t.goto('http://localhost:8794/network.js')
   t.add_script_tag(url='/vendor.js')
   t.evaluate("""async()=>{
    document.body.replaceChildren()
    const {connect}=await import('/network.js')
    const {setup}=await import('/transfer.js')
    const dir=await navigator.storage.getDirectory()
    window.showSaveFilePicker=()=>dir.getFileHandle('target',{create:true})
    window.prepare=async n=>{
      const handle=await dir.getFileHandle('source',{create:true}), w=await handle.createWritable()
      for(let i=0;i<n;i+=1048576){
        const buf=new Uint8Array(Math.min(n-i,1048576))
        buf.fill((i/1048576)%251+1)
        await w.write(buf)
      }
      await w.close()
      window.source=await handle.getFile()
    }
    window.verify=async n=>{
      const file=await (await showSaveFilePicker()).getFile()
      if(file.size!==n)throw Error('size mismatch')
      let k=0
      for await(const arr of file.stream()){
        for(let i=0;i<arr.length;i++,k++)if(arr[i]!==((k>>>20)%251)+1)throw Error('byte mismatch')
      }
      await dir.removeEntry('target')
      return k
    }
    window.run=o=>{window.session=connect(o,(k,m)=>{
      window[k]=m
      if(k==='request')session.approve(m.id)
      if(k==='peer')window.engine=setup(m.channel,document.body,f=>f.release(),r=>window.result=r.status,m.pc)
    })}
   }""")
  def wait(t,expr):
   limit=time.monotonic()+12
   while not t.evaluate(expr):
    if time.monotonic()>limit: raise TimeoutError(t.evaluate('document.body.innerText'))
    time.sleep(.01)
  a.evaluate("run({})")
  wait(a,'!!window.invite')
  code=a.evaluate('invite.code')
  start=time.monotonic()
  c.evaluate("code=>run({code})",code)
  for t in [a,c]:wait(t,'!!window.engine')
  assert a.evaluate('peer.sas')==c.evaluate('peer.sas')
  log('# Local WebRTC measurements\n')
  log(f'Chromium {b.version}, two {scope} on a single Windows machine. Connection and SAS agreement in {time.monotonic()-start:.3f} s including automation. No STUN or TURN. Production network and transfer modules loaded independently of the page UI. Playwright supplies an origin-private file handle instead of the native save dialog. Both source and destination use OPFS, with repeated bytes varying by MiB block. Timed from acceptance through sender acknowledgement, including automation polling. Both endpoints must report verified SHA-256 and a separate streamed byte comparison must pass. JS heap is the peak sampled sum across tabs every ~150 ms, excluding native buffers and OS caches. CPU seconds across Chromium processes include instrumentation and may exceed elapsed time. Short samples have high measurement error.\n')
  log('| Bytes | Seconds | MiB/s | Sampled JS heap MiB | CPU s | Result |\n|---:|---:|---:|---:|---:|---|')
  for n in ([1000000000] if extra else [0,1024,1000000,10000000,67108864,100000000,500000000]):
   if time.monotonic()-start>173 or n>1000000000 and time.monotonic()-start>35:break
   for t in [a,c]: t.evaluate('window.result=null;document.body.replaceChildren()')
   a.evaluate('n=>prepare(n)',n)
   a.evaluate('engine.send([source])')
   wait(c,"!!document.querySelector('button')")
   if n>67108864:assert not c.evaluate("document.body.innerText.includes('Accept in browser')")
   base=cpu()
   now=time.monotonic()
   c.evaluate("Array.from(document.querySelectorAll('button')).find(e=>e.textContent.includes('directly')).click()")
   peak=0
   while True:
    peak=max(peak,sum(t.evaluate('performance.memory.usedJSHeapSize') for t in [a,c]))
    if a.evaluate('window.result'):break
    if time.monotonic()-start>230:raise TimeoutError(n)
    time.sleep(.15 if n>=67108864 else .005)
   dt=time.monotonic()-now
   cost=cpu()-base
   assert all(t.evaluate("window.result==='Verified'") for t in [a,c]),c.evaluate("document.body.innerText")
   assert c.evaluate('n=>verify(n)',n)==n
   log(f'| {n:,} | {dt:.3f} | {n/1048576/dt:.2f} | {peak/1048576:.1f} | {cost:.2f} | Pass |')
  if extra:profile.close()
finally: server.terminate()
