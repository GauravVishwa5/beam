from playwright.sync_api import sync_playwright
import os, subprocess,time,sys
from pathlib import Path
os.chdir(Path(__file__).parent)
server=subprocess.Popen(['node','server.js'],env=dict(os.environ,PORT='8930',STUN_URLS=''))
base='http://127.0.0.1:8930/'
out=Path('node_modules/proofs')
out.mkdir(exist_ok=True)
def click(p,t):p.get_by_role('button',name=t,exact=True).first.click()
def shot(p,n,w,h):
 p.set_viewport_size(dict(width=w,height=h))
 p.wait_for_timeout(230)
 assert p.evaluate('document.documentElement.scrollWidth<=innerWidth')
 p.screenshot(path=out/(n+'.png'),mask=[p.locator('#workspace input,canvas')],mask_color='#CDC6ED')
try:
 with sync_playwright() as api:
  engine=sys.argv[1] if len(sys.argv)>1 else 'chromium'
  b=getattr(api,engine).launch()
  a=b.new_page(reduced_motion='reduce')
  r=b.new_page(reduced_motion='reduce',color_scheme='dark')
  errors=[]
  for p in [a,r]:
   p.set_default_timeout(7000)
   p.on('pageerror',lambda e:errors.append(str(e)))
   p.goto(base)
   p.locator('[data-action=files]').wait_for()
  for w,h in [(320,670),(390,844),(844,390),(768,1024),(1366,800)]:shot(a,'home'+str(w),w,h)
  shot(r,'dark',390,844)
  click(r,'Receive')
  shot(r,'receive',390,844)
  r.keyboard.press('Escape')
  data=os.urandom(1250000)
  with a.expect_file_chooser() as pick:click(a,'Select Files')
  pick.value.set_files(dict(name='proposals-for-the-next-quarter-photos-and-archive.bin',mimeType='application/octet-stream',buffer=data))
  a.get_by_role('button',name='Copy Link',exact=True).wait_for()
  for i in range(40):
   link=a.locator('#workspace input').first.input_value()
   if link.startswith(base+'#'):break
   a.wait_for_timeout(120)
  assert link.startswith(base+'#')
  shot(a,'sender',1280,810)
  shot(a,'small',375,810)
  r.goto(link)
  r.get_by_role('button',name='Download',exact=True).wait_for()
  shot(r,'incoming',375,810)
  with r.expect_download() as d:click(r,'Download')
  assert d.value.path().read_bytes()==data
  shot(r,'complete',375,810)
  print('PASS',engine,len(data),errors)
  assert not errors
finally:server.terminate()
