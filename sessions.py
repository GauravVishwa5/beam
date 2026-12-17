"""Exercise QR invitations, guest limits, cancellation and private rooms locally."""
import os,subprocess,tempfile,zipfile
from pathlib import Path
from playwright.sync_api import sync_playwright
os.chdir(Path(__file__).parent)
server=subprocess.Popen(['node','server.js'],env=dict(os.environ,PORT='8797',STUN_URLS=''))
def click(p,t):
 p.get_by_role('button',name=t,exact=True).first.click()
def load():
 p=b.new_page()
 p.set_default_timeout(7000)
 p.goto('http://localhost:8797')
 return p
def code(p):
 p.locator('.code').wait_for()
 return p.evaluate("""()=>{
 const c=document.querySelector('.qr')
 const d=c.getContext('2d').getImageData(0,0,c.width,c.height)
 return BeamLib.scan(d.data,d.width,d.height).data
 }""")
def join(url,password=''):
 p=load()
 p.goto(url)
 # Force a full open as if the invitation came from another app
 if not p.locator('dialog[open]').count(): p.reload()
 p.locator('input[type=password]').fill(password)
 click(p,'Request access')
 return p
def send(p):
 with p.expect_file_chooser() as chooser:click(p,'Files')
 chooser.value.set_files(dict(name='data.bin',mimeType='application/octet-stream',buffer=os.urandom(5000000)))
 click(p,'Send offer')
try:
 with sync_playwright() as api:
  b=api.chromium.launch()
  host=load()
  click(host,'Request files')
  host.locator('summary').click()
  host.locator('[type=password]').fill('testing')
  click(host,'Create invitation')
  url=code(host)
  wrong=join(url,'wrong')
  wrong.get_by_text('Session unavailable.',exact=False).wait_for()
  guest=join(url,'testing')
  click(host,'Approve')
  send(guest)
  click(guest,'Pause')
  click(host,'Accept in browser')
  click(guest,'Resume')
  host.get_by_text('Verified · Completed',exact=True).wait_for()
  reused=join(url,'testing')
  reused.get_by_text('Session unavailable.',exact=False).wait_for()
  guest.locator('button',has_text='Send to ').first.click()
  send(guest)
  click(host,'Decline')
  guest.get_by_text('Cancelled',exact=True).first.wait_for()
  print('PASS QR, password, Drop, pause/resume, single-use link, decline')
  h=load()
  click(h,'Private room')
  click(h,'Create invitation')
  url=code(h)
  for i in range(2):
   g=join(url)
   click(h,'Approve')
   g.get_by_text('Compare on both devices',exact=False).wait_for()
  assert h.get_by_text('Compare on both devices',exact=False).count()==2
  click(h,'Disconnect')
  assert h.get_by_role('button',name='Disconnect').count()==1
  click(h,'Revoke link')
  denied=join(url)
  denied.get_by_text('Session unavailable.',exact=False).wait_for()
  h.locator('button',has_text='Send to ').first.click()
  with tempfile.TemporaryDirectory() as directory:
   root=Path(directory)/'photos'
   for sub in ['one','two']:
    (root/sub).mkdir(parents=True)
    (root/sub/'photo.bin').write_bytes(os.urandom(301234))
   with h.expect_file_chooser() as chooser:click(h,'Folders')
   chooser.value.set_files(root)
   click(h,'Send offer')
   click(g,'Accept in browser')
   g.get_by_text('Verified · Completed',exact=True).wait_for()
   with g.expect_download() as d:click(g,'Save folder ZIP')
   with zipfile.ZipFile(d.value.path()) as z:
    for sub in ['one','two']:
     assert z.read('photos/'+sub+'/photo.bin')==(root/sub/'photo.bin').read_bytes()
  print('PASS revocation, nested folders, duplicate base names, ZIP byte check')
  print('PASS room with two guests and individual disconnect')
finally:server.terminate()
