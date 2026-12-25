#!/usr/bin/env python3
"""观看额度 in a real (headless) Chromium with the unpacked extension. Every bilibili.com address is answered by a
local fixture, so nothing here talks to B 站; the only real request is the new-version check to GitHub (skipped
when offline).

Covers what unit tests cannot: a player inside a live.bilibili.com iframe is metered and paused while the overlay
stays in the top page; keys typed into the overlay never reach the page; fullscreen is left before the overlay
shows; 存到稍后再看; the tab badge after a navigation; one "扩展已更新" notice after the extension reloads."""
import json,os,pathlib,shutil,tempfile,time
from playwright.sync_api import sync_playwright
ROOT=pathlib.Path(__file__).resolve().parents[1]
SHOTS=os.environ.get('SHOTS') # A folder for overlay screenshots (light and dark), when set.
results=[]
def ok(m):results.append({'pass':True,'detail':m});print('PASS',m,flush=True)
def skip(m):results.append({'pass':None,'detail':m});print('SKIP',m,flush=True)
VIDEO='<video id="v" muted autoplay playsinline style="width:800px;height:450px;background:#000"></video><canvas id="c" width="160" height="90" hidden></canvas><script>const c=document.getElementById("c"),x=c.getContext("2d");let f=0;setInterval(()=>{x.fillStyle="hsl("+(f++*7%360)+",70%,60%)";x.fillRect(0,0,160,90);},50);const v=document.getElementById("v");v.srcObject=c.captureStream(20);v.play().catch(()=>{});</script>'
KEYS='<script>window.__keys=[];for(const t of ["keydown","keypress","keyup"]){window.addEventListener(t,e=>__keys.push(t+":"+e.key));document.addEventListener(t,e=>__keys.push("doc-"+t+":"+e.key),true);}document.getElementById("v").addEventListener("click",e=>e.currentTarget.requestFullscreen());</script>'
PAGES={
 'live-top':'<!doctype html><html><body style="margin:0"><h1>活动直播间</h1><iframe id="player" allow="autoplay; fullscreen" style="width:900px;height:520px;border:0" src="https://live.bilibili.com/blanc/7734200?liteVersion=true"></iframe></body></html>',
 'live-frame':'<!doctype html><html><body style="margin:0">'+VIDEO+'</body></html>',
 'video':'<!doctype html><html class="bili_dark"><body style="margin:0;background:#17181a;color:#e3e5e7"><div class="up-info--right"><a class="up-name" href="//space.bilibili.com/3546101">芝士焗饭研究所</a></div>'+VIDEO+KEYS+'</body></html>'}
toview=[]
def serve(route):
 u=route.request.url
 if u.startswith('https://live.bilibili.com/blanc/'):body=PAGES['live-frame']
 elif u.startswith('https://live.bilibili.com/'):body=PAGES['live-top']
 elif u.startswith('https://api.bilibili.com/x/v2/history/toview/add'):
  toview.append({'method':route.request.method,'body':route.request.post_data,'cookie':route.request.headers.get('cookie','')})
  return route.fulfill(status=200,content_type='application/json',headers={'access-control-allow-origin':'https://www.bilibili.com','access-control-allow-credentials':'true'},body='{"code":0,"message":"0"}')
 elif '/video/' in u and u.startswith('https://www.bilibili.com/'):body=PAGES['video']
 else:return route.fulfill(status=404,body='')
 route.fulfill(status=200,content_type='text/html; charset=utf-8',body=body)
exe=os.environ.get('CHROMIUM_PATH') or None;profile=tempfile.mkdtemp(prefix='btr-focus-')
try:
 with sync_playwright() as p:
  ctx=p.chromium.launch_persistent_context(profile,channel=None if exe else 'chromium',executable_path=exe,headless=False,
   args=['--headless=new','--no-sandbox','--mute-audio','--autoplay-policy=no-user-gesture-required',f'--disable-extensions-except={ROOT}',f'--load-extension={ROOT}'],viewport={'width':1280,'height':800},color_scheme='dark')
  # Routes first: after a worker has been stopped through CDP, adding a route would wait for it forever.
  ctx.route('**/*',lambda r:serve(r) if '.bilibili.com/' in r.request.url else (r.abort() if '.hdslb.com/' in r.request.url or '.biliapi.' in r.request.url else r.continue_()))
  sw=ctx.service_workers[0] if ctx.service_workers else ctx.wait_for_event('serviceworker')
  eid=sw.url.split('/')[2];errors=[]
  keeper=ctx.new_page();keeper.goto(f'chrome-extension://{eid}/ui/welcome.html')
  ask=lambda msg:keeper.evaluate('m=>chrome.runtime.sendMessage(m)',msg)
  cdp=ctx.new_cdp_session(keeper);cdp.send('ServiceWorker.enable')
  def fresh(sync):
   """Clean quota, new settings, and a service worker that starts from storage."""
   keeper.evaluate("s=>chrome.storage.local.remove(['focusUsage','focusLock']).then(()=>chrome.storage.sync.set(s))",sync)
   cdp.send('ServiceWorker.stopAllWorkers');keeper.wait_for_timeout(500)
  overlay="!!document.querySelector('#btr-flow-focus')?.shadowRoot.querySelector('.backdrop')"
  shot=lambda pg,name:SHOTS and pg.screenshot(path=str(pathlib.Path(SHOTS)/name))

  # 1. New-version check: the repository build has no update_url, so it may ask GitHub. Real requests, no fixture.
  st=ask({'type':'update-check'})
  assert st['supported'] is True and st['enabled'] is True and st['checkedAt']>0,st
  stored=keeper.evaluate("chrome.storage.local.get(['updateInfo','updateCheckAt','updateCheckFailed'])")
  assert stored['updateCheckAt']==st['checkedAt'] and (stored.get('updateCheckFailed') is True)==st['failed'] and (st['update'] is None)==('updateInfo' not in stored),(st,stored)
  again=ask({'type':'update-check'});assert again['checkedAt']==st['checkedAt'],'a second press within a minute asks nobody'
  seen=[];keeper.on('request',lambda r:'api.github.com' in r.url and seen.append(r))
  status=keeper.evaluate("fetch('https://api.github.com/repos/ooooooomygosh/Better-Bilibili/releases/latest',{credentials:'omit',cache:'no-store',referrerPolicy:'no-referrer',headers:{Accept:'application/vnd.github+json'}}).then(r=>r.status,()=>0)")
  h=seen[0].all_headers() if seen else {}
  if not status:skip('GitHub could not be reached from here; the request itself is covered by sw-update.test.cjs')
  else:
   assert 'cookie' not in h and 'referer' not in h and 'authorization' not in h,h
   sent=', '.join(sorted(k for k in h if not k.startswith(':') and not k.startswith('sec-')))
   if st['failed']:ok(f"update check without any host permission: GitHub refused (HTTP {status}, rate limit of this address); update-state says failed:true, nothing is offered, the next try waits an hour; the request carries no cookie, referrer or authorization (headers sent: {sent})")
   else:ok(f"update check without any host permission: GitHub answered (HTTP {status}), this build is {st['current']}, notice {'for '+st['update']['version'] if st['update'] else 'not needed'}; the request carries no cookie, referrer or authorization (headers sent: {sent})")
  keeper.evaluate("chrome.storage.sync.set({updateCheck:false})");keeper.wait_for_timeout(200)
  off=ask({'type':'update-state'});assert off['enabled'] is False and off['update'] is None,off
  ok('updateCheck off: update-state reports enabled:false and offers nothing')

  # 2. The tab badge needs no tabs.onUpdated listener: Chrome clears it when the tab navigates.
  tab=keeper.evaluate("chrome.tabs.getCurrent().then(t=>t.id)")
  keeper.evaluate("chrome.runtime.sendMessage({type:'setThreadBadge',enabled:true,activeThreads:7})");keeper.wait_for_timeout(300)
  before=keeper.evaluate("id=>chrome.action.getBadgeText({tabId:id})",tab);assert before=='7',before
  keeper.goto(f'chrome-extension://{eid}/ui/welcome.html?again');keeper.wait_for_timeout(300)
  after=keeper.evaluate("id=>chrome.action.getBadgeText({tabId:id})",tab);assert after=='',after
  ok("tab badge '7' is gone after the tab navigates, with no tabs.onUpdated listener in the service worker")
  cdp=ctx.new_cdp_session(keeper);cdp.send('ServiceWorker.enable')

  # 3. 活动直播间: the player lives in an iframe of live.bilibili.com.
  fresh({'focusEnabled':True,'focusWindowMinutes':1,'focusWeeklyHours':0,'focusSessionMinutes':0,'statsEnabled':True})
  live=ctx.new_page();live.on('pageerror',lambda e:errors.append('live: '+str(e)));live.goto('https://live.bilibili.com/6')
  frame=next(f for f in live.frames if '/blanc/' in f.url)
  frame.wait_for_function("()=>{const v=document.querySelector('#v');return v&&!v.paused&&v.readyState>=2}",timeout=8000)
  t0=time.time();live.wait_for_timeout(21000);wall=time.time()-t0
  s=ask({'type':'focus-check','id':'live7734200'})
  assert 14<=s['window']['seconds']<=wall+2 and not s['block'],(s,wall)
  assert not live.evaluate(overlay) and frame.evaluate("document.querySelector('#btr-flow-focus')") is None
  ok(f"live iframe: {s['window']['seconds']} s of quota used after {wall:.0f} s of playback inside /blanc/7734200 (reported every 15 s), no overlay yet")
  for _ in range(2):ask({'type':'focus-tick','seconds':30,'id':'live7734200'})
  live.wait_for_function(overlay,timeout=20000)
  frame.wait_for_function("()=>document.querySelector('#v').paused",timeout=5000)
  assert frame.evaluate("document.querySelector('#btr-flow-focus')") is None,'the frame builds no interface of its own'
  title=live.evaluate("document.querySelector('#btr-flow-focus').shadowRoot.querySelector('h2').textContent");assert title=='这 5 小时的额度用完啦',title
  assert live.locator('#btr-flow-focus button',has_text='稍后再看').count()==0,'a live room has no 稍后再看'
  frame.evaluate("document.querySelector('#v').play().catch(()=>{})");live.wait_for_timeout(600);assert frame.evaluate("document.querySelector('#v').paused"),'pressing play while blocked is undone'
  card=live.evaluate("getComputedStyle(document.querySelector('#btr-flow-focus').shadowRoot.querySelector('.card')).backgroundColor")
  assert sum(int(x) for x in card[card.index('(')+1:card.index(')')].split(',')[:3])<200,card # The room wears 场记's dark look under a dark system, and the card goes with it.
  shot(live,'focus-live-dark.png')
  ok('live iframe: at the limit the frame pauses its player, the overlay appears once, in the top page; play in the frame is undone')
  live.locator('#btr-flow-focus button',has_text='再看 5 分钟').click()
  live.wait_for_function('()=>!('+overlay+')',timeout=5000);live.wait_for_timeout(800)
  frame.evaluate("document.querySelector('#v').play().catch(()=>{})");live.wait_for_timeout(1500);assert not frame.evaluate("document.querySelector('#v').paused")
  ok('live iframe: 再看 5 分钟 in the top page lifts the block in the frame too; playback continues')
  live.close()

  # 4. Video page (B 站 in its dark theme) under a password lock: fullscreen, keys, 稍后再看.
  fresh({'focusEnabled':True,'focusWindowMinutes':1,'focusWeeklyHours':0,'focusSessionMinutes':0,'statsEnabled':True})
  PW='fixture-only-pass' # A throwaway value for this temporary profile.
  lock=ask({'type':'lock-create','newPassword':PW,'cooldownHours':1});assert lock.get('active') is not False and not lock.get('error'),lock
  ask({'type':'focus-tick','seconds':30,'id':'BV1aa411c7mD'})
  b=ctx.new_page();b.on('pageerror',lambda e:errors.append('video: '+str(e)));b.goto('https://www.bilibili.com/video/BV1xx411c7mD/')
  b.wait_for_function("()=>{const v=document.querySelector('#v');return v&&!v.paused&&v.readyState>=2}",timeout=8000)
  b.keyboard.press('x');assert 'keydown:x' in b.evaluate('__keys'),'the fixture hears keys while nothing is blocked'
  b.click('#v');b.wait_for_function('()=>document.fullscreenElement?.id==="v"',timeout=3000)
  ask({'type':'focus-tick','seconds':27,'id':'BV1aa411c7mD'})
  b.wait_for_function(overlay,timeout=25000);b.wait_for_function('()=>!document.fullscreenElement&&document.querySelector("#v").paused',timeout=3000)
  ok('video page: the player was in fullscreen when the limit came; fullscreen is left, the video pauses, the overlay is visible')
  base=len(b.evaluate('__keys'))
  for k in ['f','m','d',' ',']','ArrowRight']:b.keyboard.press(k)
  assert len(b.evaluate('__keys'))==base,b.evaluate('__keys')[base:]
  root=b.locator('#btr-flow-focus')
  root.locator('button',has_text='存到稍后再看').click()
  note=root.locator('.note');assert note.text_content()=='登录 B 站后可用：稍后再看存在你的 B 站账号里' and not toview,(note.text_content(),toview)
  b.evaluate("document.cookie='bili_jct=fixture-token; path=/'")
  root.locator('button',has_text='存到稍后再看').click();b.wait_for_function("()=>document.querySelector('#btr-flow-focus').shadowRoot.querySelector('.note.ok')",timeout=4000)
  assert len(toview)==1 and toview[0]['method']=='POST' and toview[0]['body']=='bvid=BV1xx411c7mD&csrf=fixture-token',toview
  saved=root.locator('button',has_text='已存到稍后再看');assert saved.count()==1 and saved.is_disabled() and note.text_content()=='存好了，额度回来以后再看'
  assert b.evaluate(overlay) and b.evaluate("document.querySelector('#v').paused"),'saving for later does not lift the block'
  card=b.evaluate("getComputedStyle(document.querySelector('#btr-flow-focus').shadowRoot.querySelector('.card')).backgroundColor")
  assert sum(int(x) for x in card[card.index('(')+1:card.index(')')].split(',')[:3])<200,card # The card follows B 站's dark theme.
  shot(b,'focus-video-dark.png')
  ok('存到稍后再看: logged out it says 登录后可用 and sends nothing; logged in it posts bvid + csrf once, confirms, and the block stays')
  root.locator('button',has_text='需要密码').click()
  field=root.locator('input[type=password]');assert b.evaluate("document.querySelector('#btr-flow-focus').shadowRoot.activeElement?.type")=='password'
  b.keyboard.type('qwe] fmd');assert field.input_value()=='qwe] fmd' and len(b.evaluate('__keys'))==base,(field.input_value(),b.evaluate('__keys')[base:])
  b.keyboard.press('Enter');b.wait_for_function("()=>{const e=document.querySelector('#btr-flow-focus').shadowRoot.querySelector('.err');return e&&!e.hidden&&e.textContent}",timeout=4000)
  assert b.evaluate(overlay) and b.evaluate("document.querySelector('#v').paused")
  field.fill(PW);b.keyboard.press('Enter');b.wait_for_function('()=>!('+overlay+')',timeout=5000)
  assert len(b.evaluate('__keys'))==base,'nothing typed in the overlay reached the page'
  ok('password field: every key (f, m, d, space, ], arrows, Enter) stays in the overlay and the field receives the text; a wrong password is refused, the right one gives 5 more minutes')
  b.evaluate("document.querySelector('#v').play().catch(()=>{})");b.wait_for_timeout(1500);assert not b.evaluate("document.querySelector('#v').paused")

  # 5. The extension reloads under a page that is being metered: one notice, no storm.
  # Notices are ui-kit's one toast now: a host per toast, the text and the button in its shadow root.
  toasts="[...document.querySelectorAll('[data-btr-toast=focus]')].map(h=>h.shadowRoot.querySelector('.root').textContent)"
  for _ in range(12):ask({'type':'focus-tick','seconds':30,'id':'BV1aa411c7mD'})
  b.wait_for_function(overlay,timeout=25000) # blocked again when the update comes
  try:keeper.evaluate("chrome.runtime.reload()")
  except Exception:pass # The extension page goes away with the reload.
  b.wait_for_function(f"()=>{toasts}.some(t=>t.includes('扩展已更新，请刷新页面'))",timeout=20000)
  b.wait_for_function('()=>!('+overlay+')',timeout=3000) # nothing behind its buttons any more: the page is given back
  b.wait_for_timeout(20000);seen=b.evaluate(toasts)
  assert len([t for t in seen if '扩展已更新' in t])==1 and b.evaluate("document.querySelector('[data-btr-toast=focus]').shadowRoot.querySelector('button.primary').textContent")=='刷新',seen
  mine=[e for e in errors if 'focus-guard' in e or 'context invalidated' in e.lower()];assert not mine,mine
  ok('extension reloaded while a video page was open: the block leaves with it, one 扩展已更新，请刷新页面 notice with a 刷新 button, still one 20 s later, no uncaught error from the guard')
  ctx.close()
finally:shutil.rmtree(profile,ignore_errors=True)
(ROOT/'tests/browser-focus-results.json').write_text(json.dumps({'environment':'unpacked extension in Playwright Chromium (headless), B 站 pages served as local fixtures','results':results},ensure_ascii=False,indent=1))
print('TOTAL',len(results))
