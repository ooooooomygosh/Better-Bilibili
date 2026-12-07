"""Toolbar popup, 悬停预览 settings and the welcome page in the real installed extension.
Popup: the common switches on top, the rest under 更多, readable sizes at 380 wide, and an honest state
line on pages that report no live data (live rooms, the mobile site) instead of "refresh the page".
悬停预览: popup segmented control + mute switch, options page fields, welcome mention; all write
chrome.storage.sync instantly.
Set CHROMIUM_PATH to run against a specific Chromium build."""
import pathlib,json,os,tempfile
from playwright.sync_api import sync_playwright
ROOT=pathlib.Path(__file__).resolve().parents[1]
EXE=os.environ.get('CHROMIUM_PATH')
results=[]
def ok(n):results.append({'test':n,'passed':True});print('PASS',n,flush=True)
def launch(p):
 args=['--no-sandbox','--mute-audio',f'--disable-extensions-except={ROOT}',f'--load-extension={ROOT}']
 if EXE:return p.chromium.launch_persistent_context(tempfile.mkdtemp(),executable_path=EXE,headless=False,args=['--headless=new']+args)
 return p.chromium.launch_persistent_context(tempfile.mkdtemp(),channel='chromium',headless=True,args=args)
BLANK='<!doctype html><html><head><title>t</title></head><body><h1>page</h1></body></html>'
with sync_playwright() as p:
 ctx=launch(p)
 sw=ctx.service_workers[0] if ctx.service_workers else ctx.wait_for_event('serviceworker')
 eid=sw.url.split('/')[2];errors=[]
 # Nothing but the extension's own pages and blank stand-ins for B 站 loads.
 ctx.route('**/*',lambda r:r.continue_() if r.request.url.startswith('chrome-extension://') else r.abort())
 ctx.route('https://*.bilibili.com/**',lambda r:r.fulfill(status=200,content_type='text/html',body=BLANK) if r.request.resource_type=='document' else r.abort())
 get=lambda:sw.evaluate("chrome.storage.sync.get({homePreview:'video',homePreviewMuted:true})")
 def popup(tab_id=None):
  pg=ctx.new_page();pg.on('pageerror',lambda e:errors.append(str(e)));pg.set_viewport_size({'width':380,'height':700})
  # Opened as a tab, the popup would ask about itself; point it at the tab under test, as the toolbar does.
  if tab_id is not None:pg.add_init_script(f"if(globalThis.chrome?.tabs)chrome.tabs.query=async()=>[{{id:{tab_id}}}]")
  pg.goto(f'chrome-extension://{eid}/ui/popup.html');pg.wait_for_timeout(700);return pg
 pg=popup()
 lay=pg.evaluate("""()=>{const px=n=>parseFloat(getComputedStyle(n).fontSize),top=s=>document.querySelector(s).getBoundingClientRect().top;
  const text=[...document.querySelectorAll('body *')].filter(n=>n.offsetParent&&[...n.childNodes].some(c=>c.nodeType===3&&c.data.trim()));
  return {order:['#enabled','#sbEnabled','.scene-controls','#quick','#more'].map(top),rows:[...document.querySelectorAll('.p-list:not(.pv-block) .lbl')].map(n=>n.textContent),
   more:document.querySelector('#more').open,inMore:['#homePreview','#homePreviewMuted','#strategy','#mode'].every(s=>document.querySelector('#more').contains(document.querySelector(s))),
   hidden:['#homePreview','#strategy','#mode'].every(s=>!document.querySelector(s).checkVisibility()),
   lbl:px(document.querySelector('.p-row .lbl')),hint:px(document.querySelector('.p-row .hint')),min:Math.min(...text.map(px)),overflow:document.documentElement.scrollWidth-innerWidth,
   emoji:/\\p{Extended_Pictographic}/u.test(document.body.innerText),version:document.querySelector('[data-version]').textContent}}""")
 assert lay['order']==sorted(lay['order']) and lay['rows'][:2]==['视频加速','空降助手'] and not lay['more'] and lay['inMore'] and lay['hidden'],lay
 assert lay['lbl']==14 and lay['lbl']>lay['hint']>=12 and lay['min']>=12 and lay['overflow']<=0 and not lay['emoji'] and lay['version'],lay
 assert '没连上扩展' in pg.locator('#profile').inner_text() and pg.locator('#reload').is_hidden() and pg.locator('#metrics').is_hidden()
 assert pg.locator('#update').is_hidden() and pg.locator('#saveError').is_hidden()
 assert pg.evaluate("getComputedStyle(document.querySelector('.p-status')).borderRadius === getComputedStyle(document.querySelector('.p-list')).borderRadius")
 ok(f'popup at 380: 视频加速, 空降助手, 观看场景 and 打开快捷面板 on top, the rest folded under 更多; label {lay["lbl"]:g}px over description {lay["hint"]:g}px, nothing under 12px; a tab without the extension says so')
 pg.close()

 # Pages that report no live state still run the quick panel: the popup says what the page is, never "refresh".
 for url,want in (('https://live.bilibili.com/22625025','直播间不显示下载速度'),('https://m.bilibili.com/','这个页面没有实时数据')):
  before=set(sw.evaluate("chrome.tabs.query({}).then(t=>t.map(x=>x.id))"))
  site=ctx.new_page();site.goto(url);site.wait_for_function("document.getElementById('btr-quick')",timeout=8000)
  tab_id=(set(sw.evaluate("chrome.tabs.query({}).then(t=>t.map(x=>x.id))"))-before).pop()
  pg=popup(tab_id);line=pg.locator('#profile').inner_text()
  assert want in line and '刷新' not in line and '没连上' not in line and pg.locator('#reload').is_hidden(),(url,line)
  pg.locator('#enabled').evaluate("n=>n.click()");pg.wait_for_timeout(250);assert pg.locator('#reload').is_visible() # the switch works here: offer the reload it needs
  pg.locator('#enabled').evaluate("n=>n.click()");pg.wait_for_timeout(150)
  pg.locator('#quick').click();site.wait_for_function("document.getElementById('btr-quick').shadowRoot.querySelector('.panel')",timeout=4000)
  site.set_viewport_size({'width':320,'height':360})
  site.wait_for_function("""() => {
    const root = document.querySelector('#btr-quick').shadowRoot;
    const panel = root.querySelector('.panel');
    const r = panel.getBoundingClientRect();
    return r.left >= 11 && r.right <= innerWidth - 11 && r.bottom <= innerHeight &&
      getComputedStyle(root.querySelector('.fab')).visibility === 'hidden';
  }""")
  assert site.evaluate("""() => getComputedStyle(document.querySelector('#btr-quick').shadowRoot.querySelector('.root')).getPropertyValue('--btr-brand').trim()""") in ('#39745f','#a2d2be')
  pg.close() if not pg.is_closed() else None;site.close()
 ok('quick panel fits a 320×360 viewport; its floating button yields while the panel is open')
 ok('popup on a live room and on the mobile site: says the page has no live numbers and that the switches work, opens the quick panel there; no "refresh the page" claim')

 # A newer release (sideloaded installs) is one line at the very top; usage that could not be stored is said above the meters.
 STUB="""(()=>{if(!globalThis.chrome?.runtime?.sendMessage)return;const o=chrome.runtime.sendMessage.bind(chrome.runtime);
  chrome.runtime.sendMessage=async m=>m?.type==='update-state'?{supported:true,enabled:true,current:'2.9.0',checkedAt:Date.now(),failed:false,update:{version:'2.9.1',url:'https://github.com/example/repo/releases/tag/v2.9.1',notes:'<b>修了</b>一个问题',foundAt:Date.now()}}
   :m?.type==='focus-check'?{...(await o(m)),saveError:true}:o(m)})()"""
 pg=ctx.new_page();pg.on('pageerror',lambda e:errors.append(str(e)));pg.set_viewport_size({'width':380,'height':700});pg.add_init_script(STUB)
 pg.goto(f'chrome-extension://{eid}/ui/popup.html');pg.wait_for_timeout(700)
 up=pg.locator('#update');assert up.is_visible() and pg.locator('#updateVer').inner_text()=='有新版本 2.9.1' and up.get_attribute('href')=='https://github.com/example/repo/releases/tag/v2.9.1' and up.get_attribute('target')=='_blank'
 assert pg.locator('#updateNotes').inner_text()=='<b>修了</b>一个问题' and pg.locator('#updateNotes b').count()==0
 assert pg.evaluate("document.querySelector('#update').getBoundingClientRect().bottom<=document.querySelector('#profile').getBoundingClientRect().top&&document.documentElement.scrollWidth<=innerWidth")
 assert pg.locator('#saveError').is_visible() and pg.locator('#saveError').inner_text()=='用量没能保存，浏览器存储可能已满。'
 ok('popup: 有新版本 x.y.z with a link to the release at the top (notes as plain text, hidden when there is none); 用量没能保存 shows while the service worker reports it')
 pg.close()

 pg=popup()
 assert pg.get_by_role('radiogroup',name='悬停预览').is_hidden()
 pg.locator('#more>summary').click();pg.wait_for_timeout(150)
 seg=pg.get_by_role('radiogroup',name='悬停预览')
 assert seg.get_by_role('radio',name='视频播放').get_attribute('aria-checked')=='true'
 assert pg.locator('#homePreviewMuted').is_checked()
 seg.get_by_role('radio',name='逐帧').click();pg.wait_for_timeout(150)
 assert get()['homePreview']=='frames';assert pg.locator('#homePreviewMuted').is_disabled()
 seg.get_by_role('radio',name='关闭').click();pg.wait_for_timeout(150);assert get()['homePreview']=='off'
 seg.get_by_role('radio',name='关闭').press('ArrowRight');pg.wait_for_timeout(150);assert get()['homePreview']=='video'
 pg.locator('label[for=homePreviewMuted]').click();pg.wait_for_timeout(150);assert get()['homePreviewMuted'] is False
 assert '带声音' in pg.locator('#message').inner_text()
 box=pg.locator('.pv-block').bounding_box();assert box and box['width']<=380 and pg.evaluate("document.documentElement.scrollWidth<=innerWidth")
 pg.reload();pg.wait_for_timeout(400);assert not pg.locator('#homePreviewMuted').is_checked() and pg.evaluate("document.querySelector('#more').open")
 ok('popup: 更多 opens (and stays open next time); 悬停预览 segmented (视频播放 / 逐帧 / 关闭, keyboard arrows) and 悬停播放静音 switch save instantly and persist')
 pg.goto(f'chrome-extension://{eid}/ui/options.html');pg.wait_for_timeout(600)
 assert pg.locator('#homePreview option[value=off]').count()==1
 assert not pg.locator('#homePreviewMuted').is_checked()
 ok('options page: 悬停预览 has 关闭, mute switch reflects the stored value')
 pg.set_viewport_size({'width':1280,'height':800});pg.goto(f'chrome-extension://{eid}/ui/welcome.html');pg.wait_for_timeout(500)
 body=pg.inner_text('body');assert '悬停预览' in body
 # The guide names the quick panel's five tabs, and its layout does not depend on the screenshots' own size.
 assert pg.locator('.w-where li b').all_inner_texts()==['刹车','首页','净化','播放','油门'],pg.locator('.w-where li b').all_inner_texts()
 wl=pg.evaluate("""()=>{const px=n=>parseFloat(getComputedStyle(n).fontSize),imgs=[...document.images].filter(i=>/img\\//.test(i.getAttribute('src')));
  const text=[...document.querySelectorAll('body *')].filter(n=>n.offsetParent&&[...n.childNodes].some(c=>c.nodeType===3&&c.data.trim()));
  return {min:Math.min(...text.map(px)),overflow:document.documentElement.scrollWidth-innerWidth,emoji:/\\p{Extended_Pictographic}/u.test(document.body.innerText),
   imgs:imgs.length,framed:imgs.every(i=>{const c=getComputedStyle(i);return c.objectFit==='cover'&&getComputedStyle(i.parentElement).aspectRatio!=='auto'}),choices:['#modes','#presets','#sbChoice','#aiChoice'].every(s=>document.querySelector(s).offsetParent),
   steps:[...document.querySelectorAll('.w-steps .w-card')].map(c=>[c.querySelector('h3').firstChild.textContent.trim(),(c.querySelector(':scope>p').textContent.match(/。/g)||[]).length,c.querySelectorAll('button').length])}}""")
 assert wl['min']>=12 and wl['overflow']<=0 and not wl['emoji'] and wl['imgs']>=4 and wl['framed'] and wl['choices'],wl
 assert wl['steps']==[['怎么刷首页',1,2],['每天看多少',1,4],['要不要跳过恰饭',1,2],['要不要 AI 助手',1,1]],wl['steps']
 sbp=pg.locator('#sbCard>p').inner_text();assert '社区服务器、UP 主章节、弹幕指路和你自己的标注' in sbp and 'bsbsb' not in body,sbp
 assert '填一个自己的模型 API Key，就能一键判断视频值不值得看、总结、列大纲。'==pg.locator('#aiCard>p').inner_text() and '默认关着' in pg.locator('#aiState').inner_text()
 assert sw.evaluate("chrome.storage.sync.get('aiEnabled').then(v=>v.aiEnabled)") in (None,False)
 with ctx.expect_page() as made:pg.locator('#aiSetup').click()
 ai=made.value;ai.wait_for_load_state();assert ai.url==f'chrome-extension://{eid}/ui/ai.html',ai.url
 assert ai.locator('.ai-bar a.button-link').inner_text()=='完整设置' and ai.locator('#aiEnabled').count()==1 and not ai.locator('#aiEnabled').is_checked();ai.close()
 ok('welcome page: four first choices, one sentence and a control each (首页模式, 观看额度, 空降助手, AI 助手 → 去配置 opens the model page, off by default), the five quick-panel tabs, 悬停预览 mentioned; screenshots sit in fixed-ratio frames, nothing under 12px')
 assert not errors,errors
 ctx.close()
json.dump(results,open(ROOT/'tests/browser-preview-settings-results.json','w'),ensure_ascii=False,indent=1)
print(len(results),'passed')
