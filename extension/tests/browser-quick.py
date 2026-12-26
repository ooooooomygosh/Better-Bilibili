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
 for f in ['src/bilibili-site.js','src/ui-kit.js','src/home-core.js','src/focus-core.js','src/filter-core.js','src/clean-core.js','src/sb-core.js','src/scene-core.js']:page.add_script_tag(content=(ROOT/f).read_text())
 page.evaluate("chromeMock.runtime.getManifest=()=>({version:'test'});window.sent=[];chromeMock.runtime.sendMessage=async m=>{sent.push(m.type);if(m.type==='focus-check')return {enabled:true,window:{seconds:2700,limit:5400,percent:50,resetAt:Date.now()+3600000,remaining:2700},week:{seconds:7200,limit:36000,percent:20,resetAt:Date.now()+86400000,remaining:28800},videos:3,videoLimit:0,snoozes:0};if(m.type==='lock-state')return window.lockView;if(m.type==='focus-set'){if(window.lockView.locked){const d={};for(const k of Object.keys(m.changes))d[k]=Date.now()+86400000;window.lockView.pending=Object.fromEntries(Object.entries(m.changes).map(([k,v])=>[k,{value:v,requestedAt:Date.now(),effectiveAt:d[k]}]));return {applied:{},deferred:d,lock:window.lockView};}await chromeMock.storage.sync.set(m.changes);return {applied:m.changes,deferred:{}};}if(m.type==='lock-cancel'){delete window.lockView.pending[m.key];return {ok:true};}};window.lockView={locked:false};0")
 page.evaluate("chromeMock.storage.sync.set({focusEnabled:true})")
 # Messages from the service worker (toolbar popup, the browser's keyboard command) and the key it reports as bound.
 page.evaluate("window.msgL=[];chromeMock.runtime.onMessage={addListener:f=>msgL.push(f)};window.shortcut=null;const o0=chromeMock.runtime.sendMessage;chromeMock.runtime.sendMessage=async m=>m.type==='flow-shortcut'?(window.shortcut==null?undefined:{shortcut:window.shortcut}):o0(m);0")
 SEND="t=>{let out;for(const f of msgL)f({type:t},{id:chromeMock.runtime.id},r=>{out=r});return out}"
 # need() as src/need.js provides it in the isolated world: the panel body is imported on first use only.
 page.evaluate("([src,pick])=>{window.needCalls=[];window.__BTR_NEED__=f=>{needCalls.push(f);return new Promise(r=>setTimeout(()=>{new Function(f==='theme-picker'?pick:src)();r()},20))}}",[(ROOT/'src/quick-panel-body.js').read_text(),(ROOT/'src/accent.js').read_text()+';\n'+(ROOT/'src/theme-picker.js').read_text()])
 page.evaluate("code=>new Function('chrome',code)(window.chromeMock)",(ROOT/'src/quick-panel.js').read_text())
 q="document.getElementById('btr-quick').shadowRoot"
 page.wait_for_function(f"{q}?.querySelector('.fab')",timeout=5000)
 assert page.evaluate("document.documentElement.hasAttribute('data-btr-quick')")
 assert page.evaluate(f"{q}.querySelector('.fab .ring').style.display")!='none'
 ok('floating button mounts, shows the 5-hour usage ring and marks the page so the old launcher hides')
 assert page.evaluate("[needCalls.length,typeof window.__BTR_QUICK_BODY__]")==[0,'undefined']
 page.hover(f"#btr-quick >> .fab");page.wait_for_function("typeof window.__BTR_QUICK_BODY__==='function'",timeout=2000)
 page.mouse.move(5,5)
 assert page.evaluate("needCalls")==['src/quick-panel-body.js']
 ok('the panel body is not loaded with the page; hovering the entry imports it once through need()')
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
 assert page.evaluate(f"[...{q}.querySelectorAll('.tabs [role=tab]')].map(b=>b.textContent).join()")=='额度,首页,净化,播放,加速'
 assert page.evaluate(f"{q}.querySelector('.panel').offsetWidth")==348
 ok('Alt+T opens the panel on the tab that fits the page (播放 on a video page); five tabs 额度 首页 净化 播放 加速 in the same 348px panel')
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
 assert page.evaluate(f"{q}.querySelector('.tabs [aria-selected=true]').textContent")=='加速'
 ok('tabs are keyboard-navigable (arrows, roving tabindex, aria-controls)')
 page.evaluate(f"[...{q}.querySelectorAll('.tabs button')].find(b=>b.textContent==='额度').click()");page.wait_for_timeout(400)
 anim=page.evaluate(f"(()=>{{[...{q}.querySelectorAll('.tabs button')].find(b=>b.textContent==='加速').click();return {q}.querySelector('.panel').getAnimations().some(a=>a.effect.getKeyframes().some(k=>'height' in k))}})()")
 assert anim
 page.wait_for_timeout(400)
 assert page.evaluate(f"getComputedStyle({q}.querySelector('.panel')).zIndex")=='1001'
 # The top edge stays put across tab switches (only the bottom edge moves), also mid-animation.
 RECT=f"(()=>{{const r={q}.querySelector('.panel').getBoundingClientRect();return [Math.round(r.top),Math.round(r.height)]}})()"
 seen=[]
 for name in ['额度','首页','加速','额度','加速']:
  page.evaluate(f"[...{q}.querySelectorAll('.tabs button')].find(b=>b.textContent==='{name}').click()")
  for _ in range(4):page.wait_for_timeout(70);seen.append(page.evaluate(RECT))
 tops={t for t,h in seen};heights={h for t,h in seen}
 assert len(tops)==1 and len(heights)>2,(tops,heights)
 ok(f'switching tabs glides the panel height with the top edge fixed (top {tops.pop()}px, heights {min(heights)}–{max(heights)}px); the panel sits under B 站 header popovers (z-index 1001)')
 R=f"{q}.querySelector('.root').classList.contains('dark')"
 assert not page.evaluate(R)
 page.emulate_media(color_scheme='dark');page.wait_for_function(R,timeout=2000)
 page.emulate_media(color_scheme='light');page.wait_for_function(f"!{R}",timeout=2000)
 ok('the OS colour scheme (跟随系统, the default) flips the open panel live, both ways')
 # B 站's own markers, stylesheet and cookie no longer decide: a script that sets them is put back to our answer.
 page.evaluate("document.cookie='DedeUserID=1; path=/';document.cookie='theme_style=dark; path=/';document.documentElement.classList.add('bili_dark')");page.wait_for_timeout(500)
 assert not page.evaluate(R) and not page.evaluate("document.documentElement.classList.contains('bili_dark')")
 page.evaluate("(()=>{const l=document.createElement('link');l.rel='stylesheet';l.id='th';l.href='https://s1.hdslb.com/bfs/seed/jinkela/short/bili-theme/dark.css';document.head.append(l);})()");page.wait_for_timeout(500)
 assert not page.evaluate(R)
 page.evaluate("document.getElementById('th').remove();document.cookie='theme_style=light; path=/'")
 ok("B 站's bili_dark class, bili-theme stylesheet and theme_style cookie do not change the panel; the page class is put back to ours")
 # 完整设置: a just-woken service worker may drop the first request; one real click must still get through.
 page.evaluate("window.optSent=0;const o2=chromeMock.runtime.sendMessage;chromeMock.runtime.sendMessage=async m=>{if(m.type==='flow-open-options'){optSent++;return optSent===1?undefined:{ok:true};}return o2(m);};0")
 fb=page.evaluate(f"(()=>{{const r=[...{q}.querySelectorAll('.foot button')].find(b=>b.textContent==='完整设置').getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2]}})()")
 page.mouse.click(*fb);page.wait_for_function("optSent===2",timeout=4000);page.wait_for_timeout(200)
 assert page.evaluate("optSent")==2 and not page.evaluate("[...document.querySelectorAll('[data-btr-toast]')].map(h=>h.shadowRoot.querySelector('.root')?.textContent||'').some(t=>t.includes('没能打开'))")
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
 ok('加速 tab: load acceleration only; switch and segmented control write settings and re-render live')
 # 播放: 空降助手, 观看场景, 评论 IP 属地 and the clean link, each in the panel's own row style.
 page.evaluate("history.replaceState(null,'','/video/BV1xx411c7mD/?spm_id_from=333.1007&vd_source=abc&p=2');navigator.clipboard.writeText=async t=>{window.copied=t};0")
 page.evaluate(f"[...{q}.querySelectorAll('.tabs button')].find(b=>b.textContent==='播放').click()");page.wait_for_timeout(300)
 subs=page.evaluate(f"[...{q}.querySelectorAll('.body .sub')].map(n=>n.textContent).join()");assert subs=='空降助手,AI 助手,观看场景,播放,外观',subs
 # 外观 → 主题色 → 调整: the theme picker loads on demand (need('theme-picker')) and opens as a dialog; the quick panel gives way.
 adj=f"[...{q}.querySelectorAll('.row')].find(r=>r.querySelector('b')?.textContent==='主题色').querySelector('.act')"
 page.evaluate(f"{adj}.click()");page.wait_for_function("document.getElementById('btr-theme-picker')",timeout=6000);page.wait_for_timeout(300)
 pk=page.evaluate("(()=>{const r=document.getElementById('btr-theme-picker').shadowRoot;return {role:r.querySelector('.tp').getAttribute('role'),seg:[...r.querySelectorAll('.seg button')].map(b=>b.textContent).join(),focus:!!r.activeElement}})()")
 assert pk['role']=='dialog' and pk['seg'].startswith('跟随视频,自己配色') and pk['focus'],pk
 page.evaluate("[...document.getElementById('btr-theme-picker').shadowRoot.querySelectorAll('.seg button')].find(b=>b.textContent==='自己配色').click()");page.wait_for_timeout(200)
 assert page.evaluate("document.getElementById('btr-theme-picker').shadowRoot.querySelectorAll('.dot').length")>=1
 page.keyboard.press('Escape');page.wait_for_function("!document.getElementById('btr-theme-picker')",timeout=3000)
 assert page.evaluate("fixtureStorage.all.sync.accentMode")=='custom'
 page.evaluate("fixtureStorage.all.sync.accentMode='auto'")
 page.evaluate("__BTR_QUICK__.open('play')");page.wait_for_function(f"{q}.querySelector('.panel')",timeout=3000);page.wait_for_timeout(400)
 ok('外观 → 主题色 → 调整 opens the theme picker on a click (loaded on demand, a dialog with focus inside); 自己配色 is stored and Esc closes it')
 page.evaluate(f"{q}.querySelector('#q-sbEnabled').click()");page.wait_for_timeout(200);assert page.evaluate("fixtureStorage.all.sync.sbEnabled")==False
 page.evaluate(f"{q}.querySelector('#q-commentLocation').click()");page.wait_for_timeout(200);assert page.evaluate("typeof fixtureStorage.all.sync.commentLocation")=='boolean'
 copy=f"[...{q}.querySelectorAll('.row .act')].find(b=>b.textContent==='复制')"
 look=page.evaluate(f"(()=>{{const b={copy},c=getComputedStyle(b),r=b.closest('.row');return {{radius:parseFloat(c.borderRadius),font:parseFloat(c.fontSize),family:c.fontFamily===getComputedStyle(r).fontFamily,border:c.borderTopStyle,bg:c.backgroundColor,label:r.querySelector('.t b').textContent,h:b.getBoundingClientRect().height}}}})()")
 assert look['radius']>=6 and look['font']>=12 and look['family'] and look['border']=='solid' and look['bg']!='rgb(239, 239, 239)' and look['label']=='复制干净链接' and look['h']>=28,look
 page.evaluate(f"{copy}.click()");page.wait_for_function("window.copied",timeout=2000)
 page.wait_for_timeout(150);assert page.evaluate("copied")=='https://www.bilibili.com/video/BV1xx411c7mD/?p=2',page.evaluate("copied")
 assert page.evaluate("[...document.querySelectorAll('[data-btr-toast]')].map(h=>h.shadowRoot.querySelector('.root')?.textContent||'').some(t=>t.includes('链接已复制'))")
 page.evaluate(f"[...{q}.querySelectorAll('.seg button')].find(b=>b.textContent==='学习').click()");page.wait_for_timeout(250)
 assert page.evaluate("fixtureStorage.all.sync.sceneMode")=='study'
 page.evaluate(f"[...{q}.querySelectorAll('.tabs button')].find(b=>b.textContent==='首页').click()");page.wait_for_timeout(250)
 assert page.evaluate(f"{q}.querySelector('.body .note')?.textContent.includes('学习')") and page.evaluate(f"![...{q}.querySelectorAll('.body .seg button')].some(b=>b.textContent==='学习')")
 page.evaluate(f"[...{q}.querySelectorAll('.body .note .act')].find(b=>b.textContent==='回到日常').click()");page.wait_for_timeout(250)
 assert page.evaluate("fixtureStorage.all.sync.sceneMode")=='normal' and not page.evaluate(f"!!{q}.querySelector('.body .note')")
 ok('播放 tab: 空降助手 / 观看场景 / 评论 IP 属地 write settings; 复制干净链接 is a styled row action that copies the URL without tracking parameters; 首页 only says which scene is on and offers 回到日常')
 page.evaluate(f"[...{q}.querySelectorAll('.tabs button')].find(b=>b.textContent==='首页').click()");page.wait_for_timeout(200)
 page.evaluate(f"[...{q}.querySelectorAll('.modes button')].find(b=>b.textContent.includes('往下刷')).click()");page.wait_for_timeout(250)
 assert page.evaluate("fixtureStorage.all.sync.homeInfinite")==True and page.evaluate("fixtureStorage.all.sync.homeModeChosen")==True
 assert page.evaluate(f"[...{q}.querySelectorAll('.seg button')].map(b=>b.textContent).join(',')").startswith('小,标准,大,12,24,36,稳,标准,快')
 page.evaluate(f"[...{q}.querySelectorAll('.seg button')].find(b=>b.textContent==='36').click()");page.wait_for_timeout(200)
 assert page.evaluate("fixtureStorage.all.sync.homeInfiniteSize")==36
 ok('首页 tab: turning on 无限下滑 reveals batch size and speed controls')

 # ---- 2.9 ----
 ROW=f"t=>[...{q}.querySelectorAll('.body .row')].find(r=>r.querySelector('.t b').textContent===t)"
 TOASTS="[...document.querySelectorAll('[data-btr-toast]')].map(h=>h.shadowRoot.querySelector('.root')?.textContent||'').join('|')"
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
 # 额度: usage the service worker could not store is said in the panel.
 page.evaluate("window.saveErr=true;(()=>{const o=chromeMock.runtime.sendMessage;chromeMock.runtime.sendMessage=async m=>{const r=await o(m);return m.type==='focus-check'&&window.saveErr&&r?{...r,saveError:true}:r}})()")
 reopen('brake');page.wait_for_timeout(300)
 assert page.evaluate(f"{q}.querySelector('.body .note.warn')?.textContent")=='用量没能保存，浏览器存储可能已满。'
 page.evaluate("window.saveErr=false");reopen('brake');page.wait_for_timeout(300);assert not page.evaluate(f"!!{q}.querySelector('.body .note.warn')")
 page.evaluate(f"[...{q}.querySelectorAll('.tabs button')].find(b=>b.textContent==='首页').click()");page.wait_for_timeout(250)
 ok('额度 tab: 用量没能保存 appears while the service worker reports saveError and goes away after')
 page.evaluate(f"[...{q}.querySelectorAll('.tabs button')].find(b=>b.textContent==='额度').click()");page.wait_for_timeout(300)
 assert page.evaluate(f"{q}.querySelectorAll('.meter').length")==2
 page.evaluate(f"[...{q}.querySelectorAll('.presets button')].find(b=>b.textContent.startsWith('自律')).click()");page.wait_for_timeout(200)
 assert page.evaluate("fixtureStorage.all.sync.focusWindowMinutes")==45 and page.evaluate("fixtureStorage.all.sync.focusWeeklyHours")==5
 assert page.evaluate(f"[...{q}.querySelectorAll('.presets button')].find(b=>b.textContent.startsWith('自律')).getAttribute('aria-pressed')")=='true'
 ok('额度 tab: usage meters and presets apply and highlight')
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
 # ---- 场记: the entry lives in the capsule's trailing slot; elsewhere an ink disc; classic keeps the pink button ----
 page.keyboard.press('Escape');page.wait_for_timeout(400)
 page.evaluate("chromeMock.storage.sync.set({quickFab:true})");page.wait_for_timeout(200)
 page.add_style_tag(content=(ROOT/'src/slate.css').read_text())
 page.evaluate("""(()=>{history.replaceState(null,'','/');window.__BTR_HOME_FEED__={jump:n=>{window.jumpedTo=n}};
  const h=document.createElement('div');h.className='bili-header';h.innerHTML='<div class="bili-header__bar"><ul class="left-entry"><li class="left-entry__item"><a class="left-entry__item-trigger">首页</a></li></ul><div class="center-search-container"><form id="nav-searchform"><input class="nav-search-input"></form></div><ul class="right-entry"><li class="right-entry__item"><a class="right-entry__item-trigger">消息</a></li><li class="header-avatar-wrap"><span>头像</span></li></ul></div>';
  document.body.prepend(h);document.documentElement.setAttribute('data-btr-slate','home');})()""")
 page.wait_for_function("document.getElementById('btr-quick-slot')?.hasAttribute('data-ready')",timeout=3000);page.wait_for_timeout(300)
 S="document.getElementById('btr-quick-slot').shadowRoot"
 BAR="document.querySelector('.bili-header__bar')"
 geo=page.evaluate(f"(()=>{{const b={BAR}.getBoundingClientRect(),e={S}.querySelector('.entry').getBoundingClientRect();return {{bar:[b.left,b.right,b.top],entry:[e.left,e.right,e.top,e.width],pad:getComputedStyle({BAR}).paddingRight,fab:!!{q}.querySelector('.fab'),attr:document.documentElement.getAttribute('data-btr-quick-slot'),ring:!{S}.querySelector('.ring').hasAttribute('hidden')}}}})()")
 assert not geo['fab'] and geo['attr']=='ring' and geo['ring'] and geo['entry'][3]==44,geo
 assert abs(geo['entry'][1]-(geo['bar'][1]-6))<=1 and abs(geo['entry'][2]-(geo['bar'][2]+6))<=1 and geo['pad']=='150px',geo
 ok(f"场记 homepage: no floating button; the entry with the quota ring is the capsule's last 44px, 6px in from its end (capsule {geo['bar'][1]-geo['bar'][0]:.0f}px wide, 150px kept free on the right: the AI button, the theme button and the entry)")
 ex,ey=page.evaluate(f"(()=>{{const r={S}.querySelector('.entry').getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2]}})()")
 page.mouse.click(ex,ey);page.wait_for_function(P,timeout=3000);page.wait_for_timeout(400)
 pg=page.evaluate(f"(()=>{{const p={P}.getBoundingClientRect(),e={S}.querySelector('.entry').getBoundingClientRect(),b={BAR}.getBoundingClientRect();return [Math.round(p.top-b.bottom),Math.round(p.right-e.right),{S}.querySelector('.entry').getAttribute('aria-expanded'),getComputedStyle({P}).backdropFilter,{q}.querySelector('.root').classList.contains('slate')]}})()")
 assert pg[0]==8 and abs(pg[1])<=1 and pg[2]=='true' and 'blur(28px)' in pg[3] and pg[4],pg
 page.mouse.click(ex,ey);page.wait_for_timeout(500)
 assert not page.evaluate(f"!!{P}") and page.evaluate(f"{S}.querySelector('.entry').getAttribute('aria-expanded')")=='false'
 ok('the panel hangs 8px under the capsule, right edges aligned, as a T3 sheet (blur 28); the entry shows it is open, and a second press closes it')
 page.evaluate("document.dispatchEvent(new CustomEvent('btr-feed-batch',{detail:{mode:'infinite',n:3,total:5}}))");page.wait_for_timeout(200)
 chip=page.evaluate(f"(()=>{{const c={S}.querySelector('.batch'),e={S}.querySelector('.entry').getBoundingClientRect(),b={BAR}.getBoundingClientRect();return [c.hidden,c.textContent,document.documentElement.getAttribute('data-btr-quick-slot'),getComputedStyle({BAR}).paddingRight,Math.round(b.right-e.right)]}})()")
 assert not chip[0] and chip[1]=='顶部' and 'batch' in chip[2] and chip[3]=='250px' and chip[4]==6,chip
 page.evaluate(f"{S}.querySelector('.batch').click()");assert page.evaluate("window.jumpedTo")==1
 page.evaluate("document.dispatchEvent(new CustomEvent('btr-feed-batch',{detail:{mode:'infinite',theme:'旅行',n:3,total:5}}))");page.wait_for_timeout(350)
 assert page.evaluate(f"{S}.querySelector('.batch').getAttribute('aria-label')")=='回到第 3 批开头'
 page.evaluate(f"{S}.querySelector('.batch').click()");assert page.evaluate("window.jumpedTo")==3
 page.evaluate("document.dispatchEvent(new CustomEvent('btr-feed-batch',{detail:{mode:'infinite',n:1,total:5}}))");page.wait_for_timeout(200)
 assert page.evaluate(f"{S}.querySelector('.batch').hidden") and page.evaluate("document.documentElement.getAttribute('data-btr-quick-slot')")=='ring'
 ok('the regular stream offers a return to top, only an AI topic shows its page number')
 # R2-6: a jump to the very top drops the chip in the frame the page arrives (home-infinite's batch event comes a
 # frame later), and every painted frame has the slot at the bar's width (read after paint, not in rAF, where the
 # bar's new width is already laid out and the slot's observer has not run yet).
 top=page.evaluate(f"""new Promise(res=>{{const t=document.createElement('div');t.id='tall';t.style.height='4000px';document.body.append(t);scrollTo(0,1500);
  requestAnimationFrame(()=>requestAnimationFrame(()=>{{document.dispatchEvent(new CustomEvent('btr-feed-batch',{{detail:{{mode:'infinite',n:3,total:5}}}}));
   const out=[];const look=tag=>{{const b={BAR}.offsetWidth,s=document.getElementById('btr-quick-slot').getBoundingClientRect().width;out.push([tag,b,Math.round(s),{S}.querySelector('.batch').hidden])}};
   requestAnimationFrame(()=>setTimeout(()=>{{look('chip');scrollTo(0,0);
    requestAnimationFrame(()=>{{const hid={S}.querySelector('.batch').hidden,attr=document.documentElement.getAttribute('data-btr-quick-slot');setTimeout(()=>{{look('top');t.remove();res({{hid,attr,out}})}})}})}}))}}))}})""")
 assert top['hid'] and top['attr']=='ring',top
 assert all(abs(b-s)<=1 for _,b,s,_h in top['out']) and top['out'][0][3] is False and top['out'][1][3] is True,top
 ok(f"a jump to the top takes the shortcut and its room away in the frame the page arrives; painted frames have the slot at the bar's width {top['out']}")
 # The homepage capsule settles to .96 over the first 96px of scroll (slate.css, a scroll timeline on `scale`); the slot
 # runs the same animation about the same centre, so the entry stays on the capsule's end at every point of it.
 page.evaluate("document.documentElement.setAttribute('data-btr-slate','home motion');const t=document.createElement('div');t.id='tall';t.style.height='3000px';document.body.append(t)")
 settle=[]
 for y in (48,200):
  page.evaluate(f"scrollTo(0,{y})");page.wait_for_timeout(250)
  settle.append(page.evaluate(f"(()=>{{const b={BAR}.getBoundingClientRect(),e={S}.querySelector('.entry').getBoundingClientRect();return [Math.round((b.right-e.right)*100)/100,Math.round((e.top-b.top)*100)/100,Math.round(b.width/{BAR}.offsetWidth*1000)/1000]}})()"))
 assert all(abs(a-6*k)<=.6 and abs(t-6*k)<=.6 for a,t,k in settle) and settle[1][2]==.96,settle
 page.evaluate("scrollTo(0,0);document.getElementById('tall').remove();document.documentElement.setAttribute('data-btr-slate','home')");page.wait_for_timeout(200)
 ok(f'through the homepage scroll settle the entry stays 6px (scaled) from the capsule\'s end and top: {settle}')
 # The slot is the bar's box from the bar's first frame (ui-kit follows it, JR-12): B 站 swapping in a wider bar moves
 # the slot in that same frame (our observer runs before any later one, before paint), with no measuring pass between.
 same=page.evaluate("""new Promise(res=>{const old=document.querySelector('.bili-header__bar'),w0=old.offsetWidth,nb=old.cloneNode(true);
  nb.style.setProperty('min-width',(w0+120)+'px','important');
  old.replaceWith(nb);new ResizeObserver((es,o)=>{o.disconnect();res([Math.round(es[0].borderBoxSize[0].inlineSize),document.getElementById('btr-quick-slot').style.getPropertyValue('--btr-q-w'),w0])}).observe(nb,{box:'border-box'})})""")
 assert same[1]==f'{same[0]}px' and same[0]>same[2],same
 ok(f'a bar swapped in by B 站 ({same[2]} → {same[0]}px) carries the slot in the same frame')
 # The flight (MO1-1): forward with the parts' offsets, the slot is a btr-dock-part (slate.css's sl-vt-follow, the
 # pill's path) and the homepage picture stays put and fades with the pill's; Back keeps the browser's morph with both
 # pictures on the capsule's end.
 VT="""(async ([k,dock])=>{const h=document.documentElement;h.setAttribute('data-btr-slate',k==='open'?'watch':'home');h.setAttribute('data-btr-vt',k);if(dock){h.setAttribute('data-btr-vt-dock','');h.style.setProperty('--sl-m-dock-dx','300px')}
  const t=document.startViewTransition(()=>{});await t.ready;const cs=p=>getComputedStyle(h,'::view-transition-'+p+'(btr-dock-slot)');const g=cs('group'),o=cs('old'),n=cs('new');
  const r={g:g.animationName,gd:g.animationDuration,o:o.animationName,oL:o.insetInlineStart,oR:o.insetInlineEnd,oW:o.inlineSize,n:n.animationName,nL:n.insetInlineStart,nR:n.insetInlineEnd};
  t.skipTransition();await t.finished.catch(()=>{});h.removeAttribute('data-btr-vt');h.removeAttribute('data-btr-vt-dock');h.style.removeProperty('--sl-m-dock-dx');h.setAttribute('data-btr-slate','home');return r})"""
 fwd=page.evaluate(VT,['open',True]);back=page.evaluate(VT,['back',False]);backd=page.evaluate(VT,['back',True])
 # (Insets come back resolved in px, and a same-document transition has one width on both sides: the anchoring
 # rules are checked in quick-panel.test.cjs.)
 assert fwd['g']=='sl-vt-follow' and fwd['gd']=='0.52s' and fwd['o']=='sl-vt-out' and fwd['n']=='sl-vt-in',fwd
 assert back['g'].startswith('-ua-view-transition-group-anim') and back['gd']=='0.44s' and back['o']!='sl-vt-out',back
 # Back with the parts' offsets (slate-boot's dockBack): the video page's ring hands over in the swap, as forward.
 assert backd['o']=='sl-vt-out' and backd['gd']=='0.44s',backd
 ok(f"the flight: forward the slot rides the pill's path ({fwd['g']}, the leaving ring hands over in the swap); Back with the capsule's offsets hands over the same way ({backd['o']}), without them it morphs with the capsule, both pictures on its end")
 # A video page opened directly: no capsule yet (no data-btr-slate-back), so the slot is drawn but unseen; it shows
 # in the frame the capsule does.
 hold=page.evaluate("""(()=>{const h=document.documentElement,q=document.getElementById('btr-quick-slot');h.setAttribute('data-btr-slate','watch');
  const a=getComputedStyle(q).visibility;h.setAttribute('data-btr-slate-back','');const b=getComputedStyle(q).visibility;
  h.removeAttribute('data-btr-slate-back');h.setAttribute('data-btr-slate','home');return [a,b,getComputedStyle(q).visibility]})()""")
 assert hold==['hidden','visible','visible'],hold
 ok('a video page with no capsule yet keeps the slot unseen (no lone ring on a first frame); it shows with the capsule, and the homepage never waits')
 page.wait_for_timeout(300)
 snap=page.evaluate("JSON.parse(localStorage.getItem('btr-quick-slot'))")
 assert snap=={'v':1,'on':True,'q':.5},snap
 ok(f'the slot is remembered for the next page\'s first frame: on, ring at {snap["q"]} (no personal data, no width: the homepage slot shows with the bar)')
 page.evaluate("chromeMock.storage.sync.set({quickFab:false})");page.wait_for_timeout(300)
 off=page.evaluate(f"[!!document.getElementById('btr-quick-slot'),document.documentElement.hasAttribute('data-btr-quick-slot'),getComputedStyle({BAR}).paddingRight,JSON.parse(localStorage.getItem('btr-quick-slot')).on]")
 assert off==[True,True,'102px',False],off # the slot stays for the AI and theme buttons
 assert page.evaluate(f"({S}).querySelector('.entry').hidden&&!({S}).querySelector('.theme').hidden"),'the entry button goes, the theme button stays'
 ok('turning the entry off removes its button and the room it took (the theme button stays), and the snapshot says so')
 page.evaluate("chromeMock.storage.sync.set({quickFab:true});document.documentElement.setAttribute('data-btr-slate','other')");page.wait_for_function(f"{q}.querySelector('.fab')",timeout=3000);page.wait_for_timeout(300)
 look=page.evaluate(f"(()=>{{const f={q}.querySelector('.fab'),c=getComputedStyle(f);return [f.offsetWidth,c.backgroundImage,c.backdropFilter,{q}.querySelector('.root').classList.contains('slate'),(()=>{{const s=document.getElementById('btr-quick-slot');return !!s&&getComputedStyle(s).display!=='none'}})()]}})()")
 assert look[0]==44 and look[1]=='none' and 'blur(32px)' in look[2] and look[3] and not look[4],look
 page.evaluate("document.documentElement.removeAttribute('data-btr-slate')");page.wait_for_timeout(300)
 classic=page.evaluate(f"(()=>{{const f={q}.querySelector('.fab'),c=getComputedStyle(f);return [f.offsetWidth,c.backgroundImage,c.backdropFilter,c.backgroundColor,{q}.querySelector('.root').classList.contains('slate'),f.querySelector('svg.icon').getAttribute('stroke-width')]}})()")
 # 场记 off: the same disc from the fallbacks (no slate.css), the kit's icon; the panel itself keeps the classic look.
 assert classic[0]==44 and classic[1]=='none' and 'blur(20px)' in classic[2] and classic[3]=='rgba(255, 255, 255, 0.74)' and not classic[4] and classic[5]=='1.8',classic
 ok('the floating button is one 44px ink disc of T1 glass on every page: other 场记 pages and 场记 off alike')
 # One toast on screen across scripts: a toast another script draws itself (SponsorBlock) claims the slot.
 one=page.evaluate("""(()=>{const ui=__BTR_UI__,log=[];ui.toast('第一条',{key:'a',timeout:0});
  const release=ui.claimToast('sb',i=>log.push('sb closed '+!!i));const afterClaim=document.querySelectorAll('[data-btr-toast]').length;
  ui.toast('第二条',{key:'b',timeout:0});const afterToast=[...document.querySelectorAll('[data-btr-toast]')].map(h=>h.dataset.btrToast);
  const r2=ui.claimToast('sb',()=>log.push('sb2 closed'));r2();ui.toast('第三条',{key:'c',timeout:0});release();
  return {afterClaim,afterToast,log,shown:[...document.querySelectorAll('[data-btr-toast]')].map(h=>h.dataset.btrToast)}})()""")
 assert one['afterClaim']==0 and one['afterToast']==['b'] and one['log']==['sb closed true'] and one['shown']==['c'],one
 ok('one toast at a time across scripts: a claimed toast (SponsorBlock\'s own) closes the one on screen and is closed by the next; a released claim is left alone')
 # (the capsule's AI button warms ai-mode.js when the pointer passes over it; that is a call of its own)
 assert page.evaluate("needCalls.filter(c=>c==='src/quick-panel-body.js').length")==1,page.evaluate("needCalls")
 ok('across every open, tab and look change the body was imported once')
 assert not errors,errors;ok('no uncaught errors')
 browser.close()
(ROOT/'tests/browser-quick-results.json').write_text(json.dumps({'scope':'Mocked chrome.* APIs; real panel markup and CSS in Chromium','results':results},ensure_ascii=False,indent=1))
print('TOTAL',len(results))
