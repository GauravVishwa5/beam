import os,subprocess
from pathlib import Path
from playwright.sync_api import sync_playwright
os.chdir(Path(__file__).parent)
server=subprocess.Popen(['node','server.js'],env=dict(os.environ,PORT='8798',STUN_URLS=''))
try:
 with sync_playwright() as api:
  b=api.chromium.launch()
  p=b.new_page(bypass_csp=True)
  p.goto('http://localhost:8798')
  p.add_script_tag(path='node_modules/axe-core/axe.min.js')
  for k in ['home','theme','history','settings','help','receive','text','links','send','invite']:
   if k=='invite':
    p.get_by_text('Back',exact=True).click()
    p.locator('[data-action=room]').click()
    p.get_by_text('Create invitation').click()
    p.locator('.code').wait_for()
    p.add_script_tag(path='node_modules/axe-core/axe.min.js')
   elif k!='home':p.locator('[data-action='+k+']').click()
   result=p.evaluate("""async()=> (await axe.run(document,{runOnly:['wcag2a','wcag2aa','wcag21a','wcag21aa']})).violations.map(x=>[x.id,x.nodes.map(n=>n.target)])""")
   print(k,result)
   p.keyboard.press('Escape')
finally:server.terminate()
