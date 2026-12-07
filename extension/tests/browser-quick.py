"""Quick panel regression: real markup and CSS in Chromium with mocked chrome.* APIs."""
import json,pathlib,os
from playwright.sync_api import sync_playwright
ROOT=pathlib.Path(__file__).resolve().parents[1]
results=[]
def ok(name):results.append({'test':name,'passed':True});print('PASS',name,flush=True)
with sync_playwright() as p:
 browser=p.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH','/usr/lib/chromium/chromium'),headless=True,args=['--no-sandbox'])
 ctx=browser.new_context(viewport={'width':1400,'height':900})
 ctx.route('https://www.bilibili.com/**',lambda r:r.fulfill(status=200,content_type='text/html',body='<!doctype html><html><body style="margin:0;background:#fff"><h1>video</h1></body></html>'))
 ctx.route('https://s1.hdslb.com/bfs/seed/jinkela/short/bili-theme/**',lambda r:r.fulfill(status=200,content_type='text/css',body=':root{--bg1:#17181A}body{background:#17181a}' if '/dark' in r.request.url else ':root{--bg1:#FFFFFF}body{background:#fff}'))
 page=ctx.new_page();errors=[];page.on('pageerror',lambda e:errors.append(str(e)))
 page.goto('https://www.bilibili.com/video/BV1xx411c7mD/')
 page.add_script_tag(content=(ROOT/'tests/browser-shim.js').read_text())
 page.evaluate("window.chrome=window.chromeMock;0")  # as in the isolated world: ui-kit sees chrome.storage
 for f in ['src/ui-kit.js','src/home-core.js','src/focus-core.js','src/filter-core.js','src/clean-core.js','src/sb-core.js','src/scene-core.js']:page.add_script_tag(content=(ROOT/f).read_text())
 page.evaluate("chromeMock.runtime.getManifest=()=>({version:'test'});window.sent=[];chromeMock.runtime.sendMessage=async m=>{sent.push(m.type);if(m.type==='focus-check')return {enabled:true,window:{seconds:2700,limit:5400,percent:50,resetAt:Date.now()+3600000,remaining:2700},week:{seconds:7200,limit:36000,percent:20,resetAt:Date.now()+86400000,remaining:28800},videos:3,videoLimit:0,snoozes:0};if(m.type==='lock-state')return window.lockView;if(m.type==='focus-set'){if(window.lockView.locked){const d={};for(const k of Object.keys(m.changes))d[k]=Date.now()+86400000;window.lockView.pending=Object.fromEntries(Object.entries(m.changes).map(([k,v])=>[k,{value:v,requestedAt:Date.now(),effectiveAt:d[k]}]));return {applied:{},deferred:d,lock:window.lockView};}await chromeMock.storage.sync.set(m.changes);return {applied:m.changes,deferred:{}};}if(m.type==='lock-cancel'){delete window.lockView.pending[m.key];return {ok:true};}};window.lockView={locked:false};0")
 page.evaluate("chromeMock.storage.sync.set({focusEnabled:true})")
 # Messages from the service worker (toolbar popup, the browser's keyboard command) and the key it reports as bound.
 page.evaluate("window.msgL=[];chromeMock.runtime.onMessage={addListener:f=>msgL.push(f)};window.shortcut=null;const o0=chromeMock.runtime.sendMessage;chromeMock.runtime.sendMessage=async m=>m.type==='flow-shortcut'?(window.shortcut==null?undefined:{shortcut:window.shortcut}):o0(m);0")
 SEND="t=>{let out;for(const f of msgL)f({type:t},{id:chromeMock.runtime.id},r=>{out=r});return out}"
 page.evaluate("code=>new Function('chrome',code)(window.chromeMock)",(ROOT/'src/quick-panel.js').read_text())
 q="document.getElementById('btr-quick').shadowRoot"
 page.wait_for_function(f"{q}?.querySelector('.fab')",timeout=5000)
 assert page.evaluate("document.documentElement.hasAttribute('data-btr-quick')")
 assert page.evaluate(f"{q}.querySelector('.fab .ring').style.display")!='none'
 ok('floating button mounts, shows the 5-hour usage ring and marks the page so the old launcher hides')
 page.wait_for_function(f"{q}.querySelector('.tip')",timeout=4000)
 page.evaluate(f"{q}.querySelector('.tip button').click()")
 assert page.evaluate("fixtureStorage.all.local.flowQuickTipSeen")==True
 ok('first-run hint appears once and is remembered when dismissed')
 page.evaluate("(()=>{const i=document.createElement('input');i.id='typing';document.body.append(i);i.focus();})()")
 page.keyboard.press('Alt+t');page.wait_for_timeout(300)
 assert not page.evaluate(f"!!{q}.querySelector('.panel')")
 page.evaluate("document.getElementById('typing').blur()")
 ok('Alt+T is ignored while typing in an input')
 page.keyboard.press('Alt+t');page.wait_for_function(f"{q}.querySelector('.panel')",timeout=3000)
 sel=page.evaluate(f"{q}.querySelector('.tabs [aria-selected=true]').textContent")
 assert sel=='播放',sel
 assert page.evaluate(f"[...{q}.querySelectorAll('.tabs [role=tab]')].map(b=>b.textContent).join()")=='刹车,首页,净化,播放,油门'
 assert page.evaluate(f"{q}.querySelector('.panel').offsetWidth")==348
 ok('Alt+T opens the panel on the tab that fits the page (播放 on a video page); five tabs 刹车 首页 净化 播放 油门 in the same 348px panel')
 P=f"{q}.querySelector('.panel')"
 RECT=f"(()=>{{const r={P}.getBoundingClientRect();return [Math.round(r.top),Math.round(r.bottom),Math.round(r.right)]}})()"
 page.wait_for_timeout(500);r0=page.evaluate(RECT);page.evaluate("document.body.style.height='3000px'");page.mouse.wheel(0,400);page.wait_for_timeout(500);r1=page.evaluate(RECT);page.mouse.wheel(0,-400);page.wait_for_timeout(300)
 assert r0==r1,(r0,r1)
 # Alt+T again closes it, with focus on the panel itself and on a control inside the shadow root.
 assert page.evaluate(f"{q}.activeElement==={P}")
 page.keyboard.press('Alt+t');page.wait_for_function(f"!{P}",timeout=2000)
 page.keyboard.press('Alt+t');page.wait_for_function(P,timeout=3000)
 page.evaluate(f"{q}.querySelector('.tabs [aria-selected=true]').focus()");page.keyboard.press('Alt+t');page.wait_for_function(f"!{P}",timeout=2000)
 # Pressed twice quickly (the second one lands while it is still opening): ends up closed.
 page.keyboard.press('Alt+t');page.keyboard.press('Alt+t');page.wait_for_timeout(700);assert not page.evaluate(f"!!{P}")
 # A page handler that swallows keydown on document (like a video player) doesn't break the toggle.
 page.evaluate("document.addEventListener('keydown',e=>{if(e.code==='KeyT')e.stopImmediatePropagation()},true);0")
 page.keyboard.press('Alt+t');page.wait_for_function(P,timeout=3000);page.keyboard.press('Alt+t');page.wait_for_function(f"!{P}",timeout=2000)
 page.keyboard.press('Alt+t');page.wait_for_function(P,timeout=3000)
 ok('Alt+T is a toggle (focus on the panel, inside the shadow root, quick double press, page key handlers); the open panel does not move on scroll')
 page.evaluate(f"{q}.querySelector('.tabs [aria-selected=true]').focus()");page.keyboard.press('ArrowLeft');page.wait_for_timeout(150)
 assert page.evaluate(f"{q}.querySelector('.tabs [aria-selected=true]').textContent")=='净化'
 assert page.evaluate(f"{q}.activeElement?.textContent")=='净化'
 assert page.evaluate(f"[...{q}.querySelectorAll('.tabs [role=tab]')].map(b=>b.tabIndex).join()")=='-1,-1,0,-1,-1'
 assert page.evaluate(f"!!{q}.getElementById({q}.querySelector('.tabs [aria-selected=true]').getAttribute('aria-controls'))")
 page.keyboard.press('ArrowRight');page.wait_for_timeout(150)
 assert page.evaluate(f"{q}.querySelector('.tabs [aria-selected=true]').textContent")=='播放'
 page.keyboard.press('ArrowRight');page.wait_for_timeout(150)
 assert page.evaluate(f"{q}.querySelector('.tabs [aria-selected=true]').textContent")=='油门'
 ok('tabs are keyboard-navigable (arrows, roving tabindex, aria-controls)')
 page.evaluate(f"[...{q}.querySelectorAll('.tabs button')].find(b=>b.textContent==='刹车').click()");page.wait_for_timeout(400)
 anim=page.evaluate(f"(()=>{{[...{q}.querySelectorAll('.tabs button')].find(b=>b.textContent==='油门').click();return {q}.querySelector('.panel').getAnimations().some(a=>a.effect.getKeyframes().some(k=>'height' in k))}})()")
 assert anim
 page.wait_for_timeout(400)
 assert page.evaluate(f"getComputedStyle({q}.querySelector('.panel')).zIndex")=='1001'
 # The top edge stays put across tab switches (only the bottom edge moves), also mid-animation.
 RECT=f"(()=>{{const r={q}.querySelector('.panel').getBoundingClientRect();return [Math.round(r.top),Math.round(r.height)]}})()"
 seen=[]
 for name in ['刹车','首页','油门','刹车','油门']:
  page.evaluate(f"[...{q}.querySelectorAll('.tabs button')].find(b=>b.textContent==='{name}').click()")
  for _ in range(4):page.wait_for_timeout(70);seen.append(page.evaluate(RECT))
 tops={t for t,h in seen};heights={h for t,h in seen}
 assert len(tops)==1 and len(heights)>2,(tops,heights)
 ok(f'switching tabs glides the panel height with the top edge fixed (top {tops.pop()}px, heights {min(heights)}–{max(heights)}px); the panel sits under B 站 header popovers (z-index 1001)')
 R=f"{q}.querySelector('.root').classList.contains('dark')"
 assert not page.evaluate(R)
 page.evaluate("document.documentElement.classList.add('bili_dark')");page.wait_for_function(R,timeout=2000)
 page.evaluate("document.documentElement.classList.remove('bili_dark')");page.wait_for_function(f"!{R}",timeout=2000)
 ok('homepage-style switch (html.bili_dark) flips the open panel live, both ways')
 page.evaluate("(()=>{const l=document.createElement('link');l.rel='stylesheet';l.id='th';l.href='https://s1.hdslb.com/bfs/seed/jinkela/short/bili-theme/light.css';document.head.append(l);})()");page.wait_for_timeout(400)
 assert not page.evaluate(R)
 page.evaluate("document.getElementById('th').href='https://s1.hdslb.com/bfs/seed/jinkela/short/bili-theme/dark.css'");page.wait_for_function(R,timeout=2500)
 page.evaluate("document.getElementById('th').href='https://s1.hdslb.com/bfs/seed/jinkela/short/bili-theme/light.css'");page.wait_for_function(f"!{R}",timeout=2500)
 page.evaluate("document.getElementById('th').remove()")
 ok('video-page-style switch (bili-theme stylesheet href swap) flips the open panel live, both ways')
 page.evaluate("document.documentElement.classList.add('bili_dark')");page.wait_for_function("fixtureStorage.all.local.biliTheme?.dark===true",timeout=2500)
 page.evaluate("document.documentElement.classList.remove('bili_dark')");page.wait_for_function("fixtureStorage.all.local.biliTheme?.dark===false",timeout=2500)
 ok('the detected B 站 theme is recorded in storage.local (biliTheme) for the extension pages to follow')
 # 完整设置: a just-woken service worker may drop the first request; one real click must still get through.
 page.evaluate("window.optSent=0;const o2=chromeMock.runtime.sendMessage;chromeMock.runtime.sendMessage=async m=>{if(m.type==='flow-open-options'){optSent++;return optSent===1?undefined:{ok:true};}return o2(m);};0")
 fb=page.evaluate(f"(()=>{{const r=[...{q}.querySelectorAll('.foot button')].find(b=>b.textContent==='完整设置').getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2]}})()")
 page.mouse.click(*fb);page.wait_for_function("optSent===2",timeout=4000);page.wait_for_timeout(200)
 assert page.evaluate("optSent")==2 and page.evaluate(f"!{q}.querySelector('.toast')||!{q}.querySelector('.toast').textContent.includes('没能打开')")
 ok('完整设置 works on the first click: waits for the service worker answer and retries once when it is dropped')
 # A translucent B 站 header popover over the panel: the panel fades out, and back when it closes.
 page.evaluate("""(()=>{const h=document.createElement('div');h.className='bili-header__bar';h.style.cssText='position:fixed;top:0;left:0;right:0;height:64px;z-index:1002;background:#fff';
  const a=document.createElement('div');a.id='av';a.style.cssText='position:absolute;right:20px;top:10px;width:40px;height:40px';
  const pop=document.createElement('div');pop.className='v-popover';pop.style.cssText='position:fixed;right:10px;top:64px;width:360px;height:800px;display:none;background:rgba(255,255,255,.6);backdrop-filter:blur(10px)';
  h.append(a,pop);document.body.append(h);})();0""")
 panelOp=f"getComputedStyle({q}.querySelector('.panel')).opacity"
 page.mouse.move(*fb);page.wait_for_timeout(100)
 page.hover('#av');page.evaluate("document.querySelector('.v-popover').style.display='block'");page.wait_for_function(f"{q}.querySelector('.panel').classList.contains('veiled')",timeout=2000);page.wait_for_timeout(350)
 assert float(page.evaluate(panelOp))<.05,page.evaluate(panelOp)
 page.evaluate("document.querySelector('.v-popover').style.display='none'");page.mouse.move(200,500);page.wait_for_function(f"!{q}.querySelector('.panel').classList.contains('veiled')",timeout=2000);page.wait_for_timeout(350)
 assert page.evaluate(panelOp)=='1'
 # Short window with a fixed header: the panel's top stays below the header and the body scrolls inside.
 page.keyboard.press('Escape');page.wait_for_timeout(400);page.set_viewport_size({'width':1400,'height':520})
 page.evaluate("__BTR_QUICK__.open('brake')");page.wait_for_function(f"{q}.querySelector('.panel')",timeout=3000);page.wait_for_timeout(500)
 geo=page.evaluate(f"(()=>{{const p={q}.querySelector('.panel'),b={q}.querySelector('.body'),r=p.getBoundingClientRect();return [r.top,document.querySelector('.bili-header__bar').getBoundingClientRect().bottom,b.scrollHeight>b.clientHeight,getComputedStyle(b).overflowY]}})()")
 assert geo[0]>=geo[1]+8-0.5 and geo[0]>=64 and geo[2] and geo[3]=='auto',geo
 page.keyboard.press('Escape');page.wait_for_timeout(400);page.set_viewport_size({'width':1400,'height':900})
 page.evaluate("__BTR_QUICK__.open('speed')");page.wait_for_function(f"{q}.querySelector('.panel')",timeout=3000);page.wait_for_timeout(400)
 ok('panel top is clamped below the B 站 header (≥64px) with max-height and internal scroll')
 page.evaluate("document.querySelector('.bili-header__bar').remove()")
 ok('a B 站 header popover over the panel fades the panel out smoothly, and it comes back when the popover closes')
 assert page.evaluate(f"[...{q}.querySelectorAll('.wide')].some(b=>b.textContent.includes('高级播放设置'))")
 page.evaluate(f"{q}.querySelector('#q-enabled').click()");page.wait_for_timeout(200)
 assert page.evaluate("fixtureStorage.all.sync.enabled")==False
 page.evaluate(f"[...{q}.querySelectorAll('.seg button')].find(b=>b.textContent==='海外').click()");page.wait_for_timeout(200)
 assert page.evaluate("fixtureStorage.all.sync.mode")=='overseas'
 assert page.evaluate(f"[...{q}.querySelectorAll('.seg button')].find(b=>b.textContent==='海外').getAttribute('aria-pressed')")=='true'
 assert page.evaluate(f"!{q}.querySelector('#q-sbEnabled')&&!{q}.querySelector('#q-commentLocation')&&![...{q}.querySelectorAll('.seg button')].some(b=>b.textContent==='学习')")
 ok('油门 tab: load acceleration only; switch and segmented control write settings and re-render live')
 # 播放: 空降助手, 观看场景, 评论 IP 属地 and the clean link, each in the panel's own row style.
 page.evaluate("history.replaceState(null,'','/video/BV1xx411c7mD/?spm_id_from=333.1007&vd_source=abc&p=2');navigator.clipboard.writeText=async t=>{window.copied=t};0")
 page.evaluate(f"[...{q}.querySelectorAll('.tabs button')].find(b=>b.textContent==='播放').click()");page.wait_for_timeout(300)
 subs=page.evaluate(f"[...{q}.querySelectorAll('.body .sub')].map(n=>n.textContent).join()");assert subs=='空降助手,AI 助手,观看场景,播放',subs
 page.evaluate(f"{q}.querySelector('#q-sbEnabled').click()");page.wait_for_timeout(200);assert page.evaluate("fixtureStorage.all.sync.sbEnabled")==False
 page.evaluate(f"{q}.querySelector('#q-commentLocation').click()");page.wait_for_timeout(200);assert page.evaluate("typeof fixtureStorage.all.sync.commentLocation")=='boolean'
 copy=f"[...{q}.querySelectorAll('.row .act')].find(b=>b.textContent==='复制')"
 look=page.evaluate(f"(()=>{{const b={copy},c=getComputedStyle(b),r=b.closest('.row');return {{radius:parseFloat(c.borderRadius),font:parseFloat(c.fontSize),family:c.fontFamily===getComputedStyle(r).fontFamily,border:c.borderTopStyle,bg:c.backgroundColor,label:r.querySelector('.t b').textContent,h:b.getBoundingClientRect().height}}}})()")
 assert look['radius']>=6 and look['font']>=12 and look['family'] and look['border']=='solid' and look['bg']!='rgb(239, 239, 239)' and look['label']=='复制干净链接' and look['h']>=28,look
 page.evaluate(f"{copy}.click()");page.wait_for_function("window.copied",timeout=2000)
 page.wait_for_timeout(150);assert page.evaluate("copied")=='https://www.bilibili.com/video/BV1xx411c7mD/?p=2',page.evaluate("copied")
 assert page.evaluate(f"[...{q}.querySelectorAll('.toast')].some(t=>t.textContent.includes('链接已复制'))")
 page.evaluate(f"[...{q}.querySelectorAll('.seg button')].find(b=>b.textContent==='学习').click()");page.wait_for_timeout(250)
 assert page.evaluate("fixtureStorage.all.sync.sceneMode")=='study'
 page.evaluate(f"[...{q}.querySelectorAll('.tabs button')].find(b=>b.textContent==='首页').click()");page.wait_for_timeout(250)
 assert page.evaluate(f"{q}.querySelector('.body .note')?.textContent.includes('学习')") and page.evaluate(f"![...{q}.querySelectorAll('.body .seg button')].some(b=>b.textContent==='学习')")
 page.evaluate(f"[...{q}.querySelectorAll('.body .note .act')].find(b=>b.textContent==='回到日常').click()");page.wait_for_timeout(250)
 assert page.evaluate("fixtureStorage.all.sync.sceneMode")=='normal' and not page.evaluate(f"!!{q}.querySelector('.body .note')")
 ok('播放 tab: 空降助手 / 观看场景 / 评论 IP 属地 write settings; 复制干净链接 is a styled row action that copies the URL without tracking parameters; 首页 only says which scene is on and offers 回到日常')
 page.evaluate(f"[...{q}.querySelectorAll('.tabs button')].find(b=>b.textContent==='首页').click()");page.wait_for_timeout(200)
 page.evaluate(f"[...{q}.querySelectorAll('.modes button')].find(b=>b.textContent.includes('无限下滑')).click()");page.wait_for_timeout(250)
 assert page.evaluate("fixtureStorage.all.sync.homeInfinite")==True and page.evaluate("fixtureStorage.all.sync.homeModeChosen")==True
 assert page.evaluate(f"[...{q}.querySelectorAll('.seg button')].map(b=>b.textContent).join(',')").startswith('12,24,36,稳,标准,快')
 page.evaluate(f"[...{q}.querySelectorAll('.seg button')].find(b=>b.textContent==='36').click()");page.wait_for_timeout(200)
 assert page.evaluate("fixtureStorage.all.sync.homeInfiniteSize")==36
 ok('首页 tab: turning on 无限下滑 reveals batch size and speed controls')

 # ---- 2.9 ----
 ROW=f"t=>[...{q}.querySelectorAll('.body .row')].find(r=>r.querySelector('.t b').textContent===t)"
 TOASTS=f"[...{q}.querySelectorAll('.toast')].map(t=>t.textContent).join('|')"
 def reopen(tab):
  page.keyboard.press('Escape');page.wait_for_timeout(400);page.evaluate(f"__BTR_QUICK__.open('{tab}')");page.wait_for_function(P,timeout=3000);page.wait_for_timeout(350)
 def setnum(key,val):
  page.evaluate(f"(()=>{{const i={q}.querySelector('#q-{key}');i.value='{val}';i.dispatchEvent(new Event('change'))}})()");page.wait_for_timeout(350)
 # 首页: duration limits typed in minutes (stored in seconds, both ends in one save) and 隐藏竖屏视频, under the block lists.
 setnum('filterDurationMin',5);assert page.evaluate("fixtureStorage.all.sync.filterDurationMin")==300
 setnum('filterDurationMax',2)
 assert page.evaluate("fixtureStorage.all.sync.filterDurationMax")==0 and page.evaluate(f"{q}.querySelector('#q-filterDurationMax').value")=='0' and '比最短时长还短' in page.evaluate(TOASTS)
 setnum('filterDurationMax',30);assert page.evaluate("[fixtureStorage.all.sync.filterDurationMin,fixtureStorage.all.sync.filterDurationMax]")==[300,1800]
 page.evaluate(f"{q}.querySelector('#q-filterHideVertical').click()");page.wait_for_timeout(250);assert page.evaluate("fixtureStorage.all.sync.filterHideVertical")==True
 assert page.evaluate(f"({ROW})('启用屏蔽规则').querySelector('.t span').textContent").startswith('3 条规则')
 assert not page.evaluate(f"!!{q}.querySelector('#q-filterViewsMin')") and not page.evaluate(f"!!{q}.querySelector('#q-filterMaxAgeDays')")
 ok('首页 tab: 最短 / 最长时长 (minutes → seconds, saved together; an upper end below the lower one is switched off with a toast) and 隐藏竖屏视频; the other conditions stay in the full settings')
 # The overseas homepage has no 换一换: the 换一批 card is greyed out with one line saying why, its two switches are gone.
 page.evaluate("chromeMock.storage.sync.set({homeInfinite:false})");page.wait_for_timeout(250)
 assert page.evaluate(f"!!{q}.querySelector('#q-homeHistory')") and not page.evaluate(f"!!{q}.querySelector('.body .note')")
 page.evaluate("history.replaceState(null,'','/');document.body.insertAdjacentHTML('beforeend','<div class=\"recommended-container_overseas\"></div>')")
 reopen('home')
 sea=page.evaluate(f"(()=>{{const b=[...{q}.querySelectorAll('.modes button')];return {{off:b[0].disabled,checked:b.map(x=>x.getAttribute('aria-checked')),other:b[1].disabled,note:{q}.querySelector('.body .note')?.textContent||'',history:!!{q}.querySelector('#q-homeHistory'),rules:!!{q}.querySelector('#q-filterEnabled')}}}})()")
 assert sea['off'] and not sea['other'] and sea['checked']==['false','false'] and '海外版首页没有「换一换」' in sea['note'] and not sea['history'] and sea['rules'],sea
 page.evaluate(f"{q}.querySelectorAll('.modes button')[1].click()");page.wait_for_timeout(300)
 assert page.evaluate("fixtureStorage.all.sync.homeInfinite")==True and page.evaluate(f"{q}.querySelectorAll('.modes button')[1].getAttribute('aria-checked')")=='true' and page.evaluate(f"!!{q}.querySelector('#q-homePreviewMuted')")
 page.evaluate("document.querySelector('.recommended-container_overseas').remove();history.replaceState(null,'','/video/BV1xx411c7mD/')")
 ok('首页 tab on the overseas homepage: 换一批 is disabled and unselected with a one-line reason, 无限下滑 still works, block rules stay')
 # 净化: the 顶栏 group and its four rules are there.
 reopen('clean')
 subs=page.evaluate(f"[...{q}.querySelectorAll('.body .sub')].map(n=>n.textContent)");assert subs==['视频页','搜索与动态','全站','顶栏'],subs
 assert page.evaluate(f"['cleanSearchTrending','cleanHeaderBadges','cleanHeaderEntries','cleanDownloadEntry','cleanVideoEndWall','cleanVideoPopups','cleanVideoCharge'].every(k=>{q}.querySelector('#q-'+k))")
 page.evaluate(f"{q}.querySelector('#q-cleanHeaderBadges').click()");page.wait_for_timeout(250);assert page.evaluate("fixtureStorage.all.sync.cleanHeaderBadges")==True
 ok('净化 tab: 视频页 / 搜索与动态 / 全站 / 顶栏, the seven rules added in 2.9 are switches like the rest')
 # 播放: what 空降助手 found on this video, 标记片段, the AI 助手 switch and entry, 自动连播 and 记住倍速.
 page.evaluate("(()=>{const d=document.documentElement.dataset;d.btrSbSegments='3';d.btrSbSources='server:2 chapter:1';window.marks=0;window.__BTR_SB__={mark:()=>{marks++;return true}};window.aiOpened=0;window.__BTR_AI__={open:()=>{aiOpened++;return true}}})()")
 page.evaluate("chromeMock.storage.sync.set({sbEnabled:true})");reopen('play')
 assert page.evaluate(f"({ROW})('跳过恰饭和片头').querySelector('.t span').textContent")=='本视频 3 个片段：社区 2、章节 1'
 page.evaluate(f"({ROW})('标记片段').querySelector('.act').click()");page.wait_for_function(f"!{P}",timeout=2000);assert page.evaluate("marks")==1
 reopen('play')
 page.evaluate(f"({ROW})('打开 AI 助手').querySelector('.act').click()");page.wait_for_timeout(250)
 assert page.evaluate("aiOpened")==0 and '先打开上面的「AI 助手」开关' in page.evaluate(TOASTS) and page.evaluate(f"!!{P}")
 page.evaluate(f"{q}.querySelector('#q-aiEnabled').click()");page.wait_for_timeout(300);assert page.evaluate("fixtureStorage.all.sync.aiEnabled")==True
 assert page.evaluate(f"({ROW})('打开 AI 助手').querySelector('.t span').textContent")=='在当前视频旁边打开'
 page.evaluate(f"({ROW})('打开 AI 助手').querySelector('.act').click()");page.wait_for_function(f"!{P}",timeout=2000);assert page.evaluate("aiOpened")==1
 page.evaluate("delete window.__BTR_AI__;sent.length=0");reopen('play')
 page.evaluate(f"({ROW})('打开 AI 助手').querySelector('.act').click()");page.wait_for_timeout(500);assert 'ai-open-panel' in page.evaluate("sent")
 reopen('play')
 auto=f"({ROW})('自动连播')"
 lay=page.evaluate(f"(()=>{{const r={auto},g=r.querySelector('.seg');return {{labels:[...g.querySelectorAll('button')].map(b=>b.textContent),seg:g.getBoundingClientRect().width,row:r.getBoundingClientRect().width,below:g.getBoundingClientRect().top>=r.querySelector('.t').getBoundingClientRect().bottom}}}})()")
 assert lay['labels']==['跟随 B 站','只连合集','播完就停'] and lay['below'] and lay['seg']>=lay['row']-8,lay
 page.evaluate(f"[...{auto}.querySelectorAll('.seg button')].find(b=>b.textContent==='播完就停').click()");page.wait_for_timeout(300)
 assert page.evaluate("fixtureStorage.all.sync.autoplayMode")=='off' and page.evaluate(f"{auto}.querySelector('.t span').textContent")=='每个视频播完都停下' and page.evaluate(f"[...{auto}.querySelectorAll('.seg button')].find(b=>b.textContent==='播完就停').getAttribute('aria-pressed')")=='true'
 page.evaluate(f"{q}.querySelector('#q-speedRemember').click()");page.wait_for_timeout(250);assert page.evaluate("fixtureStorage.all.sync.speedRemember")==True
 assert page.evaluate(f"{q}.querySelector('.fab')?.className.split(' ')[0]")=='fab'
 ok('播放 tab: segment count by source, 标记片段 calls the marker and closes the panel, 打开 AI 助手 waits for the switch then opens it (directly, or through the service worker), 自动连播 on its own line, 记住倍速')
 # 刹车: usage the service worker could not store is said in the panel.
 page.evaluate("window.saveErr=true;(()=>{const o=chromeMock.runtime.sendMessage;chromeMock.runtime.sendMessage=async m=>{const r=await o(m);return m.type==='focus-check'&&window.saveErr&&r?{...r,saveError:true}:r}})()")
 reopen('brake');page.wait_for_timeout(300)
 assert page.evaluate(f"{q}.querySelector('.body .note.warn')?.textContent")=='用量没能保存，浏览器存储可能已满。'
 page.evaluate("window.saveErr=false");reopen('brake');page.wait_for_timeout(300);assert not page.evaluate(f"!!{q}.querySelector('.body .note.warn')")
 page.evaluate(f"[...{q}.querySelectorAll('.tabs button')].find(b=>b.textContent==='首页').click()");page.wait_for_timeout(250)
 ok('刹车 tab: 用量没能保存 appears while the service worker reports saveError and goes away after')
 page.evaluate(f"[...{q}.querySelectorAll('.tabs button')].find(b=>b.textContent==='刹车').click()");page.wait_for_timeout(300)
 assert page.evaluate(f"{q}.querySelectorAll('.meter').length")==2
 page.evaluate(f"[...{q}.querySelectorAll('.presets button')].find(b=>b.textContent.startsWith('自律')).click()");page.wait_for_timeout(200)
 assert page.evaluate("fixtureStorage.all.sync.focusWindowMinutes")==45 and page.evaluate("fixtureStorage.all.sync.focusWeeklyHours")==5
 assert page.evaluate(f"[...{q}.querySelectorAll('.presets button')].find(b=>b.textContent.startsWith('自律')).getAttribute('aria-pressed')")=='true'
 ok('刹车 tab: usage meters and presets apply and highlight')
 page.evaluate(f"window.keepMeter={q}.querySelector('.meter')")
 page.evaluate("chromeMock.storage.sync.set({quality:80})");page.wait_for_timeout(250)
 assert page.evaluate(f"window.keepMeter==={q}.querySelector('.meter')")
 ok('unrelated storage changes patch the panel in place instead of rebuilding it')
 page.evaluate("window.lockView={locked:true,hasPassword:false,cooldownHours:24,pending:{},approved:{}}")
 page.keyboard.press('Escape');page.wait_for_timeout(400)
 page.evaluate("__BTR_QUICK__.open('brake')");page.wait_for_function(f"{q}.querySelector('.panel')",timeout=3000)
 page.evaluate(f"[...{q}.querySelectorAll('.presets button')].find(b=>b.textContent.startsWith('适中')).click()");page.wait_for_timeout(400)
 assert page.evaluate("fixtureStorage.all.sync.focusWindowMinutes")==45
 assert page.evaluate(f"[...{q}.querySelectorAll('button')].some(b=>b.textContent==='撤销')"),page.evaluate(f"{q}.querySelector('.panel').innerText")
 ok('with the self-discipline lock on, loosening presets are deferred and listed with an undo button')
 page.evaluate("window.lockView.hasPassword=true;const o=chromeMock.runtime.sendMessage;chromeMock.runtime.sendMessage=async m=>m.type==='focus-set'&&m.password?(m.password==='right'?{applied:{},deferred:{}}:{error:'密码不对（还可以再试 4 次）。'}):o(m);0")
 page.keyboard.press('Escape');page.wait_for_timeout(400);page.evaluate("__BTR_QUICK__.open('brake')");page.wait_for_function(f"{q}.querySelector('.lock form input')",timeout=3000)
 page.evaluate(f"(()=>{{const i={q}.querySelector('.lock form input');i.value='wrong';{q}.querySelector('.lock form').requestSubmit();}})()");page.wait_for_timeout(400)
 e=page.evaluate(f"(()=>{{const e={q}.querySelector('.lock .pwerr');return e&&!e.hidden&&e.textContent}})()")
 assert e and '密码不对' in e,e
 assert page.evaluate(f"{q}.querySelector('.lock form input').getAttribute('aria-invalid')")=='true'
 page.evaluate("window.lockView={locked:false}")
 ok('wrong lock password shows inline right under the field (aria-invalid), the form stays put')
 page.keyboard.press('Escape');page.wait_for_timeout(400)
 assert not page.evaluate(f"!!{q}.querySelector('.panel')")
 page.evaluate(f"{q}.querySelector('.fab').click()");page.wait_for_function(f"{q}.querySelector('.panel')",timeout=3000)
 page.mouse.click(200,400);page.wait_for_timeout(400)
 assert not page.evaluate(f"!!{q}.querySelector('.panel')")
 ok('Esc and outside clicks close the panel; the button reopens it')
 # The keyboard command (manifest `commands`) arrives as a message; one press toggles once whichever path sees it.
 page.evaluate(SEND,'flow-quick-toggle');page.wait_for_function(P,timeout=3000);page.wait_for_timeout(500)
 page.evaluate(SEND,'flow-quick-toggle');page.wait_for_function(f"!{P}",timeout=2000);page.wait_for_timeout(500)
 page.keyboard.press('Alt+t');page.evaluate(SEND,'flow-quick-toggle');page.wait_for_function(P,timeout=3000);page.wait_for_timeout(600);assert page.evaluate(f"!!{P}")
 page.evaluate(SEND,'flow-quick-toggle');page.keyboard.press('Alt+t');page.wait_for_timeout(700);assert not page.evaluate(f"!!{P}")
 # Rebound in the browser: the page stops answering Alt+T and the button's tooltip names the new key. macOS reports ⌥T.
 page.evaluate("window.shortcut='Ctrl+Shift+Y';document.dispatchEvent(new Event('visibilitychange'))");page.wait_for_function(f"{q}.querySelector('.fab').title.includes('Ctrl+Shift+Y')",timeout=2000)
 page.keyboard.press('Alt+t');page.wait_for_timeout(500);assert not page.evaluate(f"!!{P}")
 page.evaluate(SEND,'flow-quick-toggle');page.wait_for_function(P,timeout=3000);page.wait_for_timeout(500);page.evaluate(SEND,'flow-quick-toggle');page.wait_for_function(f"!{P}",timeout=2000);page.wait_for_timeout(500)
 page.evaluate("window.shortcut='⌥T';document.dispatchEvent(new Event('visibilitychange'))");page.wait_for_function(f"{q}.querySelector('.fab').title.includes('⌥T')",timeout=2000)
 page.keyboard.press('Alt+t');page.wait_for_function(P,timeout=3000);page.wait_for_timeout(500);page.keyboard.press('Alt+t');page.wait_for_function(f"!{P}",timeout=2000);page.wait_for_timeout(500)
 pong=page.evaluate(SEND,'flow-quick-ping');assert pong=={'ok':True,'host':'www.bilibili.com'},pong
 ok('browser command: toggles through the service-worker message, never twice with the page key; a rebound key silences the page Alt+T; ⌥T (macOS) keeps it; the popup ping answers with the host')
 # B 站's dock: looked for on scroll only until it is found, then the button is re-placed once per scroll.
 page.evaluate("""(()=>{const d=document.createElement('div');d.className='palette-button-wrap';d.style.cssText='position:fixed;right:20px;bottom:40px;width:44px;height:180px';document.body.append(d);
  window.dockReads=0;const g=d.getBoundingClientRect.bind(d);d.getBoundingClientRect=()=>{dockReads++;return g()};})();0""")
 page.mouse.move(300,400);page.mouse.wheel(0,60);page.wait_for_timeout(400)
 assert page.evaluate(f"parseFloat({q}.querySelector('.fab').style.bottom)")>=236,page.evaluate(f"{q}.querySelector('.fab').style.bottom")
 page.evaluate("dockReads=0;window.scrollFrames=0;addEventListener('scroll',()=>{scrollFrames++},{passive:true});scrollTo({top:1800,behavior:'smooth'})")
 page.wait_for_function("scrollY>=1790",timeout=5000);page.wait_for_timeout(400);reads,frames=page.evaluate("[dockReads,scrollFrames]");assert frames>=8 and reads<=2,(reads,frames)
 page.evaluate("document.querySelector('.palette-button-wrap').remove()")
 ok(f'the button starts above B 站\'s dock and stops measuring it on every scroll frame once found ({reads} read over one smooth scroll of {frames} frames)')
 page.evaluate("chromeMock.storage.sync.set({quickFab:false})");page.wait_for_timeout(200)
 assert not page.evaluate(f"!!{q}.querySelector('.fab')")
 page.evaluate("__BTR_QUICK__.open('home')");page.wait_for_function(f"{q}.querySelector('.panel')",timeout=3000)
 ok('hiding the floating button keeps the panel reachable programmatically (popup / toolbar)')
 assert not errors,errors;ok('no uncaught errors')
 browser.close()
(ROOT/'tests/browser-quick-results.json').write_text(json.dumps({'scope':'Mocked chrome.* APIs; real panel markup and CSS in Chromium','results':results},ensure_ascii=False,indent=1))
print('TOTAL',len(results))
