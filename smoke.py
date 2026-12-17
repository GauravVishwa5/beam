"""Run with Playwright Python and Chromium installed after npm run build."""
from pathlib import Path
import os, subprocess, time,sys
from playwright.sync_api import sync_playwright
os.chdir(Path(__file__).parent)
server=subprocess.Popen(['node','server.js'],env=dict(os.environ,PORT='8796',STUN_URLS=''))
def click(p,t):
 p.get_by_role('button',name=t,exact=True).first.click()
def check(p):
 assert p.evaluate('document.documentElement.scrollWidth<=innerWidth')
def capture(p,name):
 check(p)
 p.screenshot(path='evidence/'+name+'.png',full_page=True)
try:
 with sync_playwright() as api:
  engine=sys.argv[1] if len(sys.argv)>1 else 'chromium'
  b=getattr(api,engine).launch()
  print(engine,b.version)
  errors=[]
  def page(w=390,h=844):
   p=b.new_page(viewport=dict(width=w,height=h))
   p.set_default_timeout(6500)
   p.on('pageerror',lambda e:errors.append(str(e)))
   p.goto('http://localhost:8796')
   p.evaluate('navigator.serviceWorker.ready.then(()=>true)')
   return p
  a=page(1366,768)
  c=page()
  try:
   for p in (a,c):
    click(p,'Settings')
    p.locator('input[type=checkbox]').last.check()
    click(p,'Save settings')
   click(a,'Text')
   msg='<script>alert(1)</script> नमस्ते'
   a.locator('textarea').fill(msg)
   click(a,'Add to queue')
   with a.expect_file_chooser() as chooser:click(a,'Files')
   chooser.value.set_files([dict(name='empty',mimeType='text/plain',buffer=b''),dict(name='one.bin',mimeType='application/octet-stream',buffer=os.urandom(1024))])
   click(a,'Up')
   click(a,'Create invitation')
   code=a.locator('.code').inner_text()
   click(c,'Receive')
   c.locator('input[type=text]').fill(code)
   click(c,'Request access')
   click(a,'Approve')
   click(c,'Accept in browser')
   c.get_by_text(msg,exact=True).wait_for()
   for p in (a,c):
    p.get_by_text('Verified · Completed',exact=True).first.wait_for()
    p.get_by_text('Remember device',exact=True).wait_for()
   capture(c,'received')
   capture(a,'sent')
   c.locator('button',has_text='Send to ').first.click()
   click(c,'Links')
   c.locator('textarea').fill('https://example.org')
   click(c,'Add to queue')
   click(c,'Send offer')
   click(a,'Accept in browser')
   a.get_by_text('Open example.org').wait_for()
   for w,h in [(320,640),(844,390),(768,1024),(1024,768),(1440,900)]:
    c.set_viewport_size(dict(width=w,height=h))
    check(c)
   c.context.set_offline(True)
   c.reload()
   c.locator('#home').wait_for()
   assert not errors,errors
   print('PASS queue, identity, reverse, safe text, links, offline shell, responsive')
  except:
   for p in (a,c):print(p.locator('body').inner_text()[:700].encode('ascii','replace'))
   print(errors)
   raise
finally:server.terminate()
