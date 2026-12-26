"""Real options page inside the installed (unpacked) extension.
Section navigation, URL history and section visibility at 1280×800 and 1920×1200,
the sidebar layout and its narrow fallback; the type scale and button contrast; settings search;
the 高级 folds; the shortcut row; saving and restoring defaults; dark theme.
Set CHROMIUM_PATH to run against a specific Chromium build."""
import pathlib,json,os,tempfile
from playwright.sync_api import sync_playwright
ROOT=pathlib.Path(__file__).resolve().parents[1]
EXE=os.environ.get('CHROMIUM_PATH')
ORDER=['#home','#filter','#clean','#play','#sponsor','#ai','#speed','#save','#reading','#universal','#tabs','#stats','#focus','#lock','#quick','#help']
results=[]
def ok(n):results.append({'test':n,'passed':True});print('PASS',n,flush=True)
def launch(p):
 args=['--no-sandbox','--mute-audio',f'--disable-extensions-except={ROOT}',f'--load-extension={ROOT}']
 if EXE:return p.chromium.launch_persistent_context(profile,executable_path=EXE,headless=False,args=['--headless=new']+args)
 return p.chromium.launch_persistent_context(profile,channel='chromium',headless=True,args=args)
STATE="""()=>({cur:document.querySelector('.toc a[aria-current=true]')?.getAttribute('href'),
  visible:[...document.querySelectorAll('.sec')].filter(e=>e.checkVisibility()).map(e=>'#'+e.id)})"""
# WCAG contrast of an element's text against its background; a translucent fill is blended over what is behind it.
CONTRAST="""sel=>{const rgba=c=>{const v=c.match(/[\\d.]+/g).map(Number),k=c.startsWith('color(')?255:1;return [v[0]*k,v[1]*k,v[2]*k,v[3]??1]}; // color-mix() computes to color(srgb 0–1 …)
 const behind=n=>{let out=[255,255,255];const stack=[];for(let e=n;e;e=e.parentElement){const c=rgba(getComputedStyle(e).backgroundColor);stack.push(c);if(c[3]===1)break;}
  for(const c of stack.reverse())out=out.map((v,i)=>c[i]*c[3]+v*(1-c[3]));return out};
 const lum=c=>{const [r,g,b]=c.slice(0,3).map(v=>{v/=255;return v<=.03928?v/12.92:((v+.055)/1.055)**2.4});return .2126*r+.7152*g+.0722*b};
 return [...document.querySelectorAll(sel)].filter(n=>n.offsetParent).map(n=>{const a=lum(rgba(getComputedStyle(n).color)),b=lum(behind(n));return +((Math.max(a,b)+.05)/(Math.min(a,b)+.05)).toFixed(2)})}"""
VISIBLE="""()=>[...document.querySelectorAll('.sec .set')].filter(r=>r.checkVisibility()).map(r=>r.dataset.key||r.querySelector('.lbl')?.textContent||'')"""
with tempfile.TemporaryDirectory() as profile, sync_playwright() as p:
 ctx=launch(p)
 ctx.set_default_timeout(5500)
 sw=ctx.service_workers[0] if ctx.service_workers else ctx.wait_for_event('serviceworker')
 eid=sw.url.split('/')[2];errors=[]
 # Nothing but the extension's own pages loads.
 ctx.route('**/*',lambda r:r.continue_() if r.request.url.startswith('chrome-extension://') else r.abort())
 def open_options(w,h):
  pg=ctx.new_page();pg.on('pageerror',lambda e:errors.append(str(e)));pg.set_viewport_size({'width':w,'height':h})
  pg.goto(f'chrome-extension://{eid}/ui/options.html');pg.wait_for_timeout(600);return pg
 def section(pg, name):
  pg.locator(f'.toc a[href="#{name}"]').click()
  pg.wait_for_selector(f'#{name}.current')
  assert pg.evaluate(STATE)==dict(cur='#'+name,visible=['#'+name]), (name,pg.evaluate(STATE))
 for w,h in ((1280,800),(1920,1200)):
  pg=open_options(w,h)
  links=pg.locator('.toc a').evaluate_all("links => links.map(link => link.getAttribute('href'))")
  assert links==[s for s in ORDER if s in links] and '#reading' in links and '#save' in links, links
  for target in links:
   section(pg, target[1:])
   assert pg.url.endswith(target)
   assert pg.evaluate("document.scrollingElement === document.documentElement && document.documentElement.scrollWidth<=innerWidth")
  pg.go_back()
  pg.wait_for_selector(links[-2]+'.current')
  pg.go_forward()
  pg.wait_for_selector('#help.current')
  pg.reload()
  pg.wait_for_selector('#help.current')
  section(pg,'home')
  ok(f'{w}×{h}: all {len(links)} sections opened individually, Back, Forward and reload work')
  pg.close()

 # Layout at 1280: fixed sidebar on the left in the agreed order, content column beside it, nothing overlaps.
 pg=open_options(1280,800)
 links=pg.locator('.toc a').evaluate_all("l=>l.map(a=>a.getAttribute('href'))")
 assert links==[x for x in ORDER if x in links] and links[0]=='#home' and links[-1]=='#help' and {'#play','#sponsor','#speed','#quick'}<=set(links),links
 lay=pg.evaluate("""()=>{const r=s=>document.querySelector(s).getBoundingClientRect(),n=r('.toc nav'),w=r('main.wrap'),b=r('.topbar'),s=r('#savebar');
  return {navRight:n.right,navTop:n.top,barBottom:b.bottom,wrapLeft:w.left,wrapWidth:w.width,navCol:[...document.querySelectorAll('.toc a')].every((a,i,l)=>!i||a.getBoundingClientRect().top>l[i-1].getBoundingClientRect().top),
   save:[s.left,s.right],overflow:document.documentElement.scrollWidth-innerWidth,hero:!!document.querySelector('.hero'),h1:document.querySelectorAll('h1').length,
   sections:[...document.querySelectorAll('.sec')].filter(x=>!x.hidden).map(x=>'#'+x.id)}}""")
 assert lay['navRight']<lay['wrapLeft'] and lay['navTop']>=lay['barBottom'] and lay['navCol'] and 640<=lay['wrapWidth']<=800,lay
 assert abs(lay['save'][0]-lay['wrapLeft'])<=1 and lay['overflow']<=0 and not lay['hero'] and lay['h1']==1 and lay['sections']==links,lay
 pg.evaluate("scrollTo(0,2000)");pg.wait_for_timeout(200)
 assert pg.evaluate("(()=>{const n=document.querySelector('.toc nav').getBoundingClientRect();return n.top>0&&n.top<120})()") # the sidebar stays put
 pg.evaluate("scrollTo(0,0)");pg.wait_for_timeout(200)
 ok(f'1280 wide: one plain title bar, sidebar left of a {round(lay["wrapWidth"])}px column, sections in the order {" ".join(links)}, sidebar stays while the page scrolls')

 # Type scale: a label is never smaller than its description, nothing readable is under 12px.
 fs=pg.evaluate("""()=>{const px=n=>parseFloat(getComputedStyle(n).fontSize);
  const rows=[...document.querySelectorAll('.set')].filter(r=>r.querySelector('.lbl')&&r.querySelector('.hint'));
  return {rows:rows.length,inverted:rows.filter(r=>px(r.querySelector('.lbl'))<=px(r.querySelector('.hint'))).length,
   h2:px(document.querySelector('.sec h2')),h3:px(document.querySelector('.group-title')),lbl:px(document.querySelector('.set .lbl')),hint:px(document.querySelector('.set .hint')),body:px(document.body),
   small:[...document.querySelectorAll('main.wrap *,.toc *')].filter(n=>n.offsetParent&&n.childNodes.length&&[...n.childNodes].some(c=>c.nodeType===3&&c.data.trim())&&px(n)<12).map(n=>n.tagName+'.'+n.className).slice(0,5)}}""")
 assert fs['rows']>20 and fs['inverted']==0 and fs['h2']>fs['h3']>fs['lbl']>fs['hint']>=13 and fs['body']==fs['lbl']==14 and not fs['small'],fs
 ok(f'type scale: section {fs["h2"]:g} > group {fs["h3"]:g} > label {fs["lbl"]:g} > description {fs["hint"]:g}px across {fs["rows"]} rows, nothing under 12px')

 # Pink surfaces carry white text at 4.5:1 or better (buttons and switches), in light and dark.
 def contrast(tag):
  section(pg,'ai')
  btn=pg.evaluate(CONTRAST,'.button-link.primary');assert btn and min(btn)>=4.5,(tag,btn)
  section(pg,'home')
  knob=pg.evaluate("""()=>{const lum=c=>{const [r,g,b]=c.match(/[\\d.]+/g).slice(0,3).map(v=>{v/=255;return v<=.03928?v/12.92:((v+.055)/1.055)**2.4});return .2126*r+.7152*g+.0722*b};
   const i=[...document.querySelectorAll('.switch input:checked')].find(n=>n.offsetParent||n.parentElement.offsetParent);if(!i)return 0;const track=lum(getComputedStyle(i.nextElementSibling).backgroundColor),knob=lum(getComputedStyle(i.nextElementSibling,'::after').backgroundColor);return +((Math.max(track,knob)+.05)/(Math.min(track,knob)+.05)).toFixed(2)}""")
  assert knob>=4.5,(tag,knob)
  link=pg.evaluate(CONTRAST,'.toc a[aria-current=true]');assert link and min(link)>=4.5,(tag,link)
  return min(btn),knob,min(link)
 c1=contrast('light')
 ok(f'light: white on the primary button {c1[0]}:1, switch knob on its track {c1[1]}:1, current nav item {c1[2]}:1')

 # 高级 folds are closed, each holds real rows; reserved empty groups are not shown.
 adv=pg.evaluate("[...document.querySelectorAll('details.adv')].filter(d=>!d.hidden).map(d=>[d.closest('.sec').id,d.open,d.querySelectorAll('.set').length])")
 assert len(adv)>=3 and all(not o and n>0 for _,o,n in adv),adv
 assert pg.evaluate("[...document.querySelectorAll('.sec .group')].filter(g=>!g.hidden&&!g.closest('[hidden]')&&g.id!=='lockOn'&&!g.children.length).length")==0
 section(pg,'speed')
 assert pg.locator('#takeover').is_hidden();pg.locator('#speed details.adv>summary').click();assert pg.locator('#takeover').is_visible();pg.locator('#speed details.adv>summary').click()
 ok('高级: closed by default in '+' '.join(f'{s}({n})' for s,_,n in adv)+', opens on click; empty reserved groups stay hidden')

 # Search filters rows by label and description, highlights the hits, opens 高级 for a hit and puts it back after.
 pg.keyboard.press('/');assert pg.evaluate("document.activeElement.id")=='search'
 pg.keyboard.type('悬停');pg.wait_for_timeout(200)
 vis=pg.evaluate(VISIBLE);assert set(vis)=={'homePreview','homePreviewMuted'},vis
 assert pg.evaluate("[...document.querySelectorAll('.toc a')].filter(a=>a.offsetParent).map(a=>a.getAttribute('href'))")==['#home']
 assert pg.locator('#searchCount').inner_text()=='2 项' and pg.evaluate("CSS.highlights.get('btr-hit')?.size")>=2
 pg.locator('#search').fill('播放内核');pg.wait_for_timeout(200)
 assert 'takeover' in pg.evaluate(VISIBLE) and pg.evaluate("document.querySelector('#speed details.adv').open") and pg.locator('#takeover').is_visible()
 pg.locator('#search').fill('不存在的设置项');pg.wait_for_timeout(200)
 assert pg.evaluate(VISIBLE)==[] and pg.locator('#noHit').is_visible() and '不存在的设置项' in pg.locator('#noHit').inner_text()
 pg.locator('#search').press('Escape');pg.wait_for_timeout(200)
 assert pg.locator('#search').input_value()=='' and pg.locator('#noHit').is_hidden() and not pg.evaluate("document.querySelector('#speed details.adv').open")
 assert pg.evaluate("document.querySelectorAll('.miss').length")==0 and pg.evaluate("!CSS.highlights.has('btr-hit')") and pg.evaluate(STATE)['visible']==['#speed']
 ok('search: "/" focuses it; 悬停 leaves exactly the two preview rows and one nav entry, hits are highlighted; a hit inside 高级 opens it; no hit says so; Esc restores everything')

 # Shortcut row: shows the key bound in the browser (from the manifest command), with a way to change it.
 section(pg,'quick')
 keys=pg.locator('#hotkey kbd').all_inner_texts();cmd=pg.evaluate("chrome.runtime.getManifest().commands?.['toggle-quick-panel']?.suggested_key?.default")
 assert cmd=='Alt+T' and (keys in (['Alt','T'],['⌥','T']) or pg.locator('#hotkey').inner_text()=='未设置') and pg.locator('#hotkeyEdit').is_visible(),(cmd,keys)
 assert pg.evaluate("chrome.runtime.getManifest().permissions")==['storage','alarms','system.memory','scripting','activeTab','downloads','offscreen','contextMenus','declarativeNetRequestWithHostAccess']
 ok(f'shortcut: manifest command {cmd}, shown as {"+".join(keys) or "未设置"}, 修改 opens the browser shortcuts page')

 # A change saves by itself; 恢复默认设置 asks first and puts it back.
 section(pg,'home')
 assert pg.evaluate("chrome.storage.sync.get('homeHideBanner').then(v=>v.homeHideBanner)") in (None,False)
 pg.locator('.set[data-key=homeHideBanner] .switch').click();pg.wait_for_timeout(500)
 assert pg.evaluate("chrome.storage.sync.get('homeHideBanner').then(v=>v.homeHideBanner)") is True and '已自动保存' in pg.locator('#saved').inner_text()
 section(pg,'help')
 pg.locator('#restore').click();dlg=pg.locator('[role=dialog]');dlg.wait_for();assert pg.evaluate("document.querySelector('#toc').inert&&document.querySelector('[role=dialog]').contains(document.activeElement)")
 dlg.get_by_role('button',name='恢复默认',exact=True).click();pg.wait_for_timeout(500)
 assert pg.evaluate("chrome.storage.sync.get('homeHideBanner').then(v=>v.homeHideBanner)") is False and not pg.locator('#homeHideBanner').is_checked() and pg.locator('[role=dialog]').count()==0
 ok('a switch saves on change (已自动保存) and 恢复默认设置 confirms in a focus-trapped dialog, then resets it')

 # A block list too long for one chrome.storage.sync item is stored in parts (filter-core): the page shows it
 # whole, edits it whole and clears every part.
 section(pg,'filter')
 PARTS="chrome.storage.sync.get(null).then(v=>Object.keys(v).filter(k=>k.startsWith('filterKeywords')&&v[k].length).sort())"
 LOADED="__BTR_FILTER_CORE__.load(chrome.storage.sync).then(v=>v.filterKeywords.length)"
 pg.evaluate("__BTR_FILTER_CORE__.save(chrome.storage.sync,{filterKeywords:Array.from({length:480},(_,i)=>'不想看的长关键词编号'+String(i).padStart(4,'0'))})");pg.wait_for_timeout(700)
 parts=pg.evaluate(PARTS);assert len(parts)>1 and parts[0]=='filterKeywords',parts
 chips=pg.locator('.list-editor[data-list=filterKeywords] .chiplist li');assert chips.count()==36 and pg.locator('#filterCount').inner_text()=='480 条规则',(chips.count(),pg.locator('#filterCount').inner_text())
 chips.nth(0).locator('button').click();pg.wait_for_timeout(600);assert pg.evaluate(LOADED)==479 and chips.count()==36
 box=pg.locator('.list-editor[data-list=filterKeywords] .add input');box.fill('新加的一条');box.press('Enter');pg.wait_for_timeout(600)
 assert pg.evaluate(LOADED)==480 and pg.evaluate("__BTR_FILTER_CORE__.load(chrome.storage.sync).then(v=>v.filterKeywords.at(-1))")=='新加的一条' and len(pg.evaluate(PARTS))>1
 pg.locator('#filterClear').click();pg.locator('[role=dialog]').get_by_role('button',name='清空',exact=True).click();pg.wait_for_timeout(700)
 assert pg.evaluate(PARTS)==[] and pg.evaluate(LOADED)==0 and pg.locator('#filterCount').inner_text()=='0 条规则',pg.evaluate(PARTS)
 ok(f'a 480-entry keyword list stored in {len(parts)} parts renders one page, loses and gains one entry without losing the rest, and 清空 empties every part')
 pg.close()

 # ---- 2.9: the settings added with 空降助手's sources, the AI 助手, playback habits, filter conditions and updates ----
 SYNC="k=>chrome.storage.sync.get(k).then(v=>v[k])"
 FILT="k=>__BTR_FILTER_CORE__.load(chrome.storage.sync).then(v=>v[k])"
 def setnum(pg,key,val):
  pg.locator('#'+key).fill(str(val));pg.locator('#'+key).press('Tab');pg.wait_for_timeout(450)
 pg=open_options(1280,900)
 # 屏蔽: conditions are typed in minutes and stored in seconds, both ends of the duration in one save; an upper
 # end below the lower one is switched off and said so in place; the allow lists use the same editor as the block lists.
 section(pg,'filter')
 groups=pg.evaluate("[...document.querySelectorAll('#filter .group-title')].map(h=>h.textContent)")
 assert groups==['按内容屏蔽','按条件过滤','白名单','备份与清空'],groups
 setnum(pg,'filterDurationMin',5);assert pg.evaluate(FILT,'filterDurationMin')==300
 setnum(pg,'filterDurationMax',2)
 assert pg.evaluate(FILT,'filterDurationMax')==0 and pg.locator('#filterDurationMax').input_value()=='0' and pg.locator('#filterDurationNote').is_visible() and '比最短时长还短' in pg.locator('#filterDurationNote').inner_text()
 setnum(pg,'filterDurationMax',30);assert pg.evaluate(FILT,'filterDurationMax')==1800 and pg.evaluate(FILT,'filterDurationMin')==300 and pg.locator('#filterDurationNote').is_hidden()
 setnum(pg,'filterViewsMin',1000);setnum(pg,'filterMaxAgeDays',365)
 pg.locator('.set[data-key=filterHideVertical] .switch').click();pg.wait_for_timeout(400)
 assert pg.evaluate(FILT,'filterViewsMin')==1000 and pg.evaluate(FILT,'filterMaxAgeDays')==365 and pg.evaluate(FILT,'filterHideVertical') is True
 assert pg.locator('#filterCount').inner_text()=='5 条规则',pg.locator('#filterCount').inner_text()
 for key,text in (('filterAllowUps','12345678'),('filterAllowKeywords','公开课')):
  box=pg.locator(f'.list-editor[data-list={key}] .add input');box.fill(text);box.press('Enter');pg.wait_for_timeout(500)
 assert pg.evaluate(FILT,'filterAllowKeywords')==['公开课'] and pg.evaluate("__BTR_FILTER_CORE__.load(chrome.storage.sync).then(v=>__BTR_FILTER_CORE__.parseUp(v.filterAllowUps[0]).mid)")=='12345678'
 assert pg.locator('.list-editor[data-list=filterAllowUps] .chiplist li').inner_text().startswith('UID 12345678')
 pg.locator('#filterImport').click();dlg=pg.locator('[role=dialog]');dlg.wait_for()
 dlg.locator('input,textarea').first.fill(json.dumps({'bilithrottleFilters':2,'filterKeywords':['导入的词','/(a+)+b/'],'filterAllowKeywords':['公开课','纪录片']}))
 dlg.get_by_role('button',name='导入',exact=True).click();pg.wait_for_timeout(900)
 said=pg.locator('#saved').inner_text();assert '新增 2 条' in said and '跳过 1 条无效规则' in said,said
 assert pg.evaluate(FILT,'filterKeywords')==['导入的词'] and pg.evaluate(FILT,'filterAllowKeywords')==['公开课','纪录片'] and pg.evaluate(FILT,'filterDurationMin')==300
 pg.locator('#filterClear').click();pg.locator('[role=dialog]').get_by_role('button',name='清空',exact=True).click();pg.wait_for_timeout(700)
 assert pg.evaluate("__BTR_FILTER_CORE__.load(chrome.storage.sync).then(v=>__BTR_FILTER_CORE__.LIST_KEYS.every(k=>!v[k].length))") and pg.evaluate(FILT,'filterDurationMin')==300
 ok('屏蔽: 按内容屏蔽 / 按条件过滤 / 白名单; minutes are stored as seconds, an upper duration below the lower one is switched off and said so in place; allow lists, import (one unsafe pattern refused) and 清空 all go through filter-core')

 section(pg,'play')
 # 播放: autoplay, speed and the default player size.
 pg.locator('#autoplayMode').select_option('off');pg.wait_for_timeout(400)
 assert pg.evaluate(SYNC,'autoplayMode')=='off' and pg.locator('#autoplayStopAtListEnd').is_disabled()
 pg.locator('#autoplayMode').select_option('native');pg.wait_for_timeout(400);assert pg.locator('#autoplayStopAtListEnd').is_enabled()
 pg.locator('.set[data-key=autoplayStopAtListEnd] .switch').click();pg.locator('.set[data-key=speedRemember] .switch').click();pg.locator('.set[data-key=speedSteps] .switch').click()
 pg.locator('#sceneStudySpeed').select_option('1.5');pg.locator('#playerDefaultMode').select_option('wide');pg.wait_for_timeout(600)
 got=pg.evaluate("chrome.storage.sync.get(['autoplayStopAtListEnd','speedRemember','speedSteps','sceneStudySpeed','playerDefaultMode'])")
 assert got=={'autoplayStopAtListEnd':True,'speedRemember':True,'speedSteps':True,'sceneStudySpeed':1.5,'playerDefaultMode':'wide'},got
 assert pg.evaluate("document.querySelector('.set[data-key=sceneStudySpeed]').closest('.group').id")=='scene'
 ok('播放: 自动连播 (播完列表就停 only applies to 跟随 B 站), 记住倍速, 倍速快捷键, 学习模式默认倍速 beside the scene settings, 默认播放器尺寸')

 section(pg,'sponsor')
 # 空降助手: a row per source (switch + what to do with its segments), custom servers, the marks kept on this machine.
 src=pg.evaluate("[...document.querySelectorAll('#sponsor .set[data-key^=sbSrc_]')].map(r=>[r.dataset.key,r.querySelector('input').checked,r.querySelector('select').value])")
 assert src==[['sbSrc_local',True,'auto'],['sbSrc_server',True,'category'],['sbSrc_chapter',True,'category'],['sbSrc_ai',False,'manual'],['sbSrc_danmaku',True,'manual']],src
 assert pg.locator('#sbAct_ai').is_disabled() and pg.locator('#sbDanmakuVotes').is_enabled()
 pg.locator('#sbAct_server').select_option('manual');pg.locator('.set[data-key=sbSrc_danmaku] .switch').click();pg.wait_for_timeout(500)
 assert pg.evaluate(SYNC,'sbAct_server')=='manual' and pg.evaluate(SYNC,'sbSrc_danmaku') is False and pg.locator('#sbAct_danmaku').is_disabled() and pg.locator('#sbDanmakuVotes').is_disabled()
 pg.locator('.set[data-key=sbSrc_danmaku] .switch').click();setnum(pg,'sbDanmakuVotes',99);assert pg.evaluate(SYNC,'sbDanmakuVotes')==50
 pg.locator('.set[data-key=sbSubmit] .switch').click();pg.locator('.set[data-key=sbUseDefaultServers] .switch').click();pg.wait_for_timeout(500)
 assert pg.evaluate(SYNC,'sbSubmit') is True and pg.evaluate(SYNC,'sbUseDefaultServers') is False
 box=pg.locator('#sbServersText');box.fill('https://sb.example.org\nhttp://plain.example.org\nhttps://user:pw@sb.example.net');box.press('Tab');pg.wait_for_timeout(600)
 err=pg.locator('#sbServersTextErr');assert pg.evaluate(SYNC,'sbServers')==['https://sb.example.org'] and err.is_visible() and 'http://plain.example.org' in err.inner_text() and 'sb.example.net' in err.inner_text() and err.inner_text().startswith('这 2 行'),err.inner_text()
 text=pg.evaluate("document.querySelector('#sponsor').innerText");assert 'bsbsb.top' not in text and '社区服务器' in text
 pg.evaluate("(async()=>{const l=__BTR_SB_CORE__.local;await l.add('BV1xx411c7mD',{start:12,end:75,category:'sponsor',p:1},'一个视频');await l.add('BV1xx411c7mD',{start:0,end:8,category:'intro',p:1});await l.add('BV1GJ411x7h7',{start:301,end:342,category:'selfpromo',p:2},'另一个视频')})()");pg.wait_for_timeout(600)
 assert pg.locator('#sbMarks>li').count()==2 and pg.locator('#sbMarks ul li').count()==3 and pg.locator('#sbMarksCount').inner_text().startswith('3 条，在 2 个视频里')
 pg.locator('#sbMarks ul li button').first.click();pg.wait_for_timeout(500);assert pg.evaluate("__BTR_SB_CORE__.local.list().then(l=>l.length)")==2 and pg.locator('#sbMarks ul li').count()==2
 exported=pg.evaluate("__BTR_SB_CORE__.local.exportText()")
 pg.locator('#sbMarksClear').click();pg.locator('[role=dialog]').get_by_role('button',name='清空',exact=True).click();pg.wait_for_timeout(600)
 assert pg.evaluate("__BTR_SB_CORE__.local.list().then(l=>l.length)")==0 and pg.locator('#sbMarksRow').is_hidden() and pg.locator('#sbMarksExport').is_disabled()
 pg.locator('#sbMarksFile').set_input_files({'name':'marks.json','mimeType':'application/json','buffer':exported.encode()})
 pg.wait_for_timeout(700);assert pg.evaluate("__BTR_SB_CORE__.local.list().then(l=>l.length)")==2 and '2' in pg.locator('#saved').inner_text(),pg.locator('#saved').inner_text()
 pg.locator('#sbMarksFile').set_input_files({'name':'other.json','mimeType':'application/json','buffer':b'{"hello":1}'})
 dlg=pg.locator('[role=dialog]');dlg.wait_for();assert dlg.get_by_role('button',name='替换现有标注',exact=True).is_visible();dlg.get_by_role('button',name='合并',exact=True).click()
 pg.wait_for_timeout(600);assert '这不是空降助手的标注文件' in pg.locator('#saved').inner_text() and pg.evaluate("__BTR_SB_CORE__.local.list().then(l=>l.length)")==2
 ok('空降助手: five sources each with a switch and an action (greyed with its source), 弹幕指路门槛 clamped to 50, 同时提交到社区, custom servers saved line by line with the unusable lines named, 你的标注 lists / deletes / clears / imports through sb-core')

 section(pg,'ai')
 # AI 助手: status line, the way to the model page, usage; 加载加速: one select over the two buffer keys.
 assert pg.locator('#aiStatus').inner_text()=='还没配置模型。' and pg.locator('#aiConfig').get_attribute('href')=='ai.html' and pg.locator('#aiButton').is_disabled()
 pg.locator('.set[data-key=aiEnabled] .switch').click();pg.wait_for_timeout(500)
 assert pg.evaluate(SYNC,'aiEnabled') is True and pg.locator('#aiButton').is_enabled() and pg.locator('#aiDefaultTab').input_value()=='brief'
 pg.locator('#aiDefaultTab').select_option('outline');pg.locator('#ai details.adv>summary').click();setnum(pg,'aiBudget',500)
 assert pg.evaluate(SYNC,'aiDefaultTab')=='outline' and pg.evaluate(SYNC,'aiBudget')==2000
 pg.evaluate("chrome.storage.local.set({aiUsage:{input:1200,output:300,requests:4,since:Date.now()}})");pg.wait_for_timeout(500)
 assert '4 次请求' in pg.locator('#aiUsage').inner_text(),pg.locator('#aiUsage').inner_text()
 pg.locator('#aiUsageReset').click();pg.wait_for_timeout(600);assert pg.evaluate("chrome.storage.local.get('aiUsage').then(v=>v.aiUsage)") is None
 section(pg,'speed')
 pg.locator('#speed details.adv>summary').click()
 assert pg.locator('#bufferAhead').input_value()=='auto' and pg.locator('#smoothQualitySwitch').is_checked() and '仅在快捷面板不可用的页面显示' in pg.locator('.set[data-key=floatingButton]').inner_text()
 pg.locator('#bufferAhead').select_option('90');pg.wait_for_timeout(500);assert pg.evaluate("chrome.storage.sync.get(['bufferAheadAuto','bufferAheadSeconds'])")=={'bufferAheadAuto':False,'bufferAheadSeconds':90}
 pg.locator('#bufferAhead').select_option('auto');pg.wait_for_timeout(500);assert pg.evaluate(SYNC,'bufferAheadAuto') is True
 # Settings saved before 2.9 have no bufferAheadAuto: 30 / 90 / 180 were chosen by hand, 45 was the default.
 pg.evaluate("chrome.storage.sync.remove('bufferAheadAuto').then(()=>chrome.storage.sync.set({bufferAheadSeconds:180}))");pg.wait_for_timeout(600);assert pg.locator('#bufferAhead').input_value()=='180'
 pg.evaluate("chrome.storage.sync.set({bufferAheadSeconds:45})");pg.wait_for_timeout(600);assert pg.locator('#bufferAhead').input_value()=='auto'
 ok('AI 助手: status line, a link to the model page, the other switches wait for 开启, budget clamped to 2000, usage shown and reset; 加载加速: 预缓冲时长 writes bufferAheadAuto + bufferAheadSeconds and reads pre-2.9 settings')

 # Every new row can be found by typing its own label into the search box.
 NEW=['homeDensity','filterDurationMin','filterDurationMax','filterViewsMin','filterMaxAgeDays','filterHideVertical','autoplayMode','autoplayStopAtListEnd','speedRemember','speedHold','speedSteps','sceneStudySpeed','playerDefaultMode',
  'sbSrc_local','sbSrc_server','sbSrc_chapter','sbSrc_ai','sbSrc_danmaku','sbDanmakuVotes','sbSubmit','sbUseDefaultServers','aiEnabled','aiButton','aiDefaultTab','aiOneClick','aiAutoRun','aiFeed','aiThinking','aiDetail','aiAsrAuto','aiBudget','smoothQualitySwitch','floatingButton','updateCheck']
 lost=[]
 for k in NEW:
  label=pg.evaluate("k=>document.querySelector(`.set[data-key=${k}] .lbl`).textContent",k)
  pg.locator('#search').fill(label);pg.wait_for_timeout(120)
  if k not in pg.evaluate(VISIBLE) or not pg.locator('#'+k).is_visible():lost.append((k,label))
 for word,sel in (('自定义服务器','#sbServersText'),('标注','#sbMarksExport'),('API Key','#aiConfig'),('预缓冲','#bufferAhead'),('不过滤的 UP 主','.list-editor[data-list=filterAllowUps] .add input'),('白名单','.list-editor[data-list=filterAllowKeywords] .add input'),('立即检查','#updateNow')):
  pg.locator('#search').fill(word);pg.wait_for_timeout(120)
  if not pg.locator(sel).is_visible():lost.append((word,sel))
 assert not lost,lost
 pg.locator('#search').press('Escape');pg.wait_for_timeout(200)
 ok(f'search finds all {len(NEW)} new rows by their own label (a hit inside 高级 opens the fold), and the server box, marks, AI model link, buffer select, allow lists and 立即检查 by keyword')

 # 恢复默认 puts switches and numbers back and leaves what the user typed in or collected.
 section(pg,'filter')
 pg.evaluate("chrome.storage.local.set({aiConfig:{fixture:true},aiProfiles:[{fixture:true}]})")
 box=pg.locator('.list-editor[data-list=filterKeywords] .add input');box.fill('留下来的词');box.press('Enter');pg.wait_for_timeout(500)
 section(pg,'help')
 pg.locator('#restore').click();pg.locator('[role=dialog]').get_by_role('button',name='恢复默认',exact=True).click();pg.wait_for_timeout(900)
 kept=pg.evaluate("Promise.all([chrome.storage.sync.get(['sbServers','autoplayMode','sbAct_server','aiEnabled','speedRemember','bufferAheadAuto']),chrome.storage.local.get(['aiConfig','aiProfiles']),__BTR_SB_CORE__.local.list(),__BTR_FILTER_CORE__.load(chrome.storage.sync)]).then(([s,l,m,f])=>({...s,ai:l,marks:m.length,kw:f.filterKeywords,min:f.filterDurationMin}))")
 assert kept=={'sbServers':['https://sb.example.org'],'autoplayMode':'native','sbAct_server':'category','aiEnabled':False,'speedRemember':False,'bufferAheadAuto':True,'ai':{'aiConfig':{'fixture':True},'aiProfiles':[{'fixture':True}]},'marks':2,'kw':['留下来的词'],'min':0},kept
 pg.evaluate("chrome.storage.local.remove(['aiConfig','aiProfiles']).then(()=>__BTR_SB_CORE__.local.clear()).then(()=>__BTR_FILTER_CORE__.save(chrome.storage.sync,{filterKeywords:[]}))")
 # 更新: sideloaded installs get the reminder switch and a manual check; switching it off says no request is made.
 assert pg.locator('#updateGroup').is_visible() and pg.locator('#updateCheck').is_checked() and pg.locator('#updatePill').is_hidden() and pg.locator('#updateRow').is_hidden()
 pg.locator('.set[data-key=updateCheck] .switch').click();pg.wait_for_timeout(700)
 assert pg.evaluate(SYNC,'updateCheck') is False and '不会联网检查' in pg.locator('#updateState').inner_text() and pg.locator('#updateNow').is_disabled()
 pg.locator('.set[data-key=updateCheck] .switch').click();pg.wait_for_timeout(500)
 ok('恢复默认 resets switches and numbers and keeps custom servers, block lists, marks, aiConfig and aiProfiles; 更新: reminder switch, state line and 立即检查 on a sideloaded install')
 pg.close()

 # With the service worker reporting a newer release and unsaved usage: the top bar and 检查与回退 say so, release
 # notes are shown as plain text, and usage is polled every 30 s (not every 5) while the page is visible.
 STUB="""(()=>{if(!globalThis.chrome?.runtime?.sendMessage)return;const o=chrome.runtime.sendMessage.bind(chrome.runtime);window.calls={};
  chrome.runtime.sendMessage=async m=>{calls[m?.type]=(calls[m?.type]||0)+1;
   if(m?.type==='update-state'||m?.type==='update-check')return window.noUpdates?{supported:false}:{supported:true,enabled:true,current:'2.9.0',checkedAt:Date.now(),failed:false,update:{version:'2.9.1',url:'https://github.com/example/repo/releases/tag/v2.9.1',notes:'<img src=x onerror=alert(1)> 修了一个问题',foundAt:Date.now()}};
   if(m?.type==='focus-check')return {...(await o(m)),saveError:true};
   return o(m)}})()"""
 pg=ctx.new_page();pg.on('pageerror',lambda e:errors.append(str(e)));pg.set_viewport_size({'width':1280,'height':800});pg.add_init_script(STUB)
 pg.goto(f'chrome-extension://{eid}/ui/options.html');pg.wait_for_timeout(900)
 section(pg,'help')
 pill=pg.locator('#updatePill');assert pill.is_visible() and pill.inner_text()=='有新版本 2.9.1' and pg.evaluate("document.querySelector('#updatePill').tagName")=='BUTTON'
 assert pg.locator('#updateTitle').inner_text()=='有新版本 2.9.1' and pg.locator('#updateLink').get_attribute('href')=='https://github.com/example/repo/releases/tag/v2.9.1'
 assert '<img' in pg.locator('#updateNotes').inner_text() and pg.locator('#updateNotes img').count()==0
 assert pg.evaluate("(()=>{const p=document.querySelector('#updatePill').getBoundingClientRect(),s=document.querySelector('.search').getBoundingClientRect();return p.left>=s.right&&p.right<=innerWidth})()")
 section(pg,'focus')
 assert pg.locator('#focusUsage .save-error').is_visible() and pg.locator('#focusUsage .save-error').inner_text()=='用量没能保存，浏览器存储可能已满。'
 n0=pg.evaluate("calls['focus-check']");pg.wait_for_timeout(6500);n1=pg.evaluate("calls['focus-check']");assert n1==n0,(n0,n1)
 pg.close()
 pg=ctx.new_page();pg.on('pageerror',lambda e:errors.append(str(e)));pg.add_init_script('window.noUpdates=true;'+STUB)
 pg.goto(f'chrome-extension://{eid}/ui/options.html');pg.wait_for_timeout(900)
 section(pg,'help')
 assert pg.locator('#updateGroup').is_hidden() and pg.locator('#updateCheck').is_hidden() and pg.locator('#updatePill').is_hidden() and pg.evaluate("[...document.querySelectorAll('#help .group-title')].every(h=>h.hidden||h.textContent!=='更新')")
 ok('a newer release shows as a pill in the top bar and a row in 检查与回退 (notes as plain text); a store install (supported: false) shows neither the row nor the switch; unsaved usage is said in the quota area; usage is not polled every 5 s any more')
 pg.close()

 # Narrow window: the sidebar becomes a strip under the title bar, the page never scrolls sideways.
 pg=open_options(700,800)
 section(pg,'home')
 nar=pg.evaluate("""()=>{const a=[...document.querySelectorAll('.toc a')].map(x=>x.getBoundingClientRect()),w=document.querySelector('main.wrap').getBoundingClientRect();
  return {row:a.every(r=>Math.abs(r.top-a[0].top)<2),above:a[0].bottom<=document.querySelector('.sec.current').getBoundingClientRect().top,left:w.left,width:w.width,overflow:document.documentElement.scrollWidth-innerWidth,sticky:getComputedStyle(document.querySelector('.toc')).position}}""")
 assert nar['row'] and nar['above'] and nar['left']<=24 and nar['width']>=640 and nar['overflow']<=0 and nar['sticky']=='sticky',nar
 pg.locator('.toc a[href="#help"]').click();pg.wait_for_timeout(900)
 assert pg.evaluate(STATE)['cur']=='#help' and pg.evaluate("(()=>{const r=document.querySelector('.toc a[href=\"#help\"]').getBoundingClientRect();return r.left>=0&&r.right<=innerWidth})()")
 ok('700 wide: nav is one horizontal strip above the content, full-width column, no sideways scroll, the current item scrolls into view')
 pg.close()

 # 1280×800, dark theme (跟随系统, the OS is dark): pinned save bar at the window bottom at top and end of the page,
 # nav highlight follows, page is dark.
 pg=ctx.new_page();pg.on('pageerror',lambda e:errors.append(str(e)));pg.set_viewport_size({'width':1280,'height':800});pg.emulate_media(color_scheme='dark')
 pg.goto(f'chrome-extension://{eid}/ui/options.html');pg.wait_for_selector('html[data-theme=dark]',state='attached',timeout=3000);pg.wait_for_timeout(400)
 bg=pg.evaluate("[document.body,document.documentElement].map(n=>getComputedStyle(n).backgroundColor).find(c=>c!=='rgba(0, 0, 0, 0)')");lum=sum(int(x) for x in bg[bg.index('(')+1:bg.index(')')].split(',')[:3])
 assert lum<150,bg
 section(pg,'home')
 pg.locator('.set[data-key=homeHideBanner] .switch').click()
 pg.wait_for_selector('#savebar.shown')
 BAR="(()=>{const r=document.querySelector('#savebar').getBoundingClientRect();return [Math.round(r.bottom),innerHeight,getComputedStyle(document.querySelector('#savebar')).position]})()"
 for y in ('0','document.documentElement.scrollHeight/2','document.documentElement.scrollHeight'):
  pg.evaluate(f"scrollTo(0,{y})");pg.wait_for_timeout(250)
  b=pg.evaluate(BAR);assert b[0]==b[1]-20 and b[2]=='fixed',b
 section(pg,'help')
 section(pg,'home')
 c2=contrast('dark')
 ok(f'1280×800 dark (跟随系统, page background {bg}): save notice fixed 20px above the window bottom at top / middle / end, both 首页 and 检查与回退 work; primary button {c2[0]}:1, switch {c2[1]}:1, current nav item {c2[2]}:1')
 pg.close()
 # Build a realistic large sync list in this temporary profile only. No site is granted access.
 pg=open_options(1280,800)
 section(pg,'universal')
 quota = pg.evaluate("""async () => {
  const sites = Array.from({length:199}, (_,i)=>'https://video'+i+'.example.com');
  const flags = Object.fromEntries(sites.slice(0,130).map(u => [u, {accel:true, player:true}]));
  flags[sites[1]].dark = 'auto'; flags[sites[2]].readerButton = false;
  await chrome.storage.sync.set({universalSites:sites, universalSiteFlags:flags});
  const bytes = () => chrome.storage.sync.getBytesInUse('universalSiteFlags'), before=await bytes();
  const reply = await chrome.runtime.sendMessage({type:'universal-set', origin:'https://video199.example.com', on:true, patch:{reader:true}});
  if(!reply.ok) throw Error(reply.error);
  const blocked = await chrome.runtime.sendMessage({type:'universal-set', origin:'https://overflow.example.com', on:true});
  const {universalSites, universalSiteFlags:f} = await chrome.storage.sync.get(['universalSites','universalSiteFlags']);
  return [before,await bytes(),blocked.ok,universalSites.length,f[sites[1]].dark,f[sites[2]].readerButton,f[universalSites[199]].reader];
 }""")
 assert quota[0]>7200 and quota[1]<512 and quota[2:]==[False,200,'auto',False,True],quota
 pg.wait_for_function("document.querySelectorAll('#uniSites .uni-item').length===200")
 assert pg.locator('#uniSites [data-flag]').count()==0
 pg.locator('#uniQuery').fill('video199.')
 assert pg.locator('#uniSites .uni-item:visible').count()==1
 pg.get_by_role('button',name='管理 video199.example.com').click()
 assert pg.locator('#uniSites [data-flag=reader]').is_checked()
 assert pg.locator('#uniSites [data-flag=reader]').is_disabled()
 assert not pg.evaluate("chrome.scripting.getRegisteredContentScripts().then(s=>s.some(x=>x.id.includes('.example.com')))")
 pg.close()
 ok(f'200 sites, no access granted, search opens only the intended settings; default compaction {quota[0]} to {quota[1]} bytes')
 assert not errors,errors;ok('no uncaught errors on the real options page')
 ctx.close()
(ROOT/'tests/browser-options-results.json').write_text(json.dumps({'environment':'unpacked extension in Playwright Chromium (headless), real options.html','results':results},ensure_ascii=False,indent=1))
print('TOTAL',len(results))
