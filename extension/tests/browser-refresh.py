"""Regression: the real B 站 homepage wraps 换一换 as div.feed-roll-btn > button.roll-btn > svg + span,
inside the recommendation grid, with the click handler on the inner button only. 1.x–2.0.0 clicked
the outer div, so the native refresh never ran and the toolbar timed out. Mocked Chrome APIs; not a
logged-in Bilibili E2E test."""
import json,pathlib,os
from playwright.sync_api import sync_playwright
ROOT=pathlib.Path(__file__).resolve().parents[1]
results=[]
def ok(name):results.append({'test':name,'passed':True});print('PASS',name,flush=True)
FIXTURE='''<!doctype html><html><head><meta charset="utf-8"><style>body{margin:0;font:14px sans-serif}.container{display:grid;grid-template-columns:repeat(5,1fr);gap:20px;width:1400px}.feed-card{height:200px}</style></head><body>
<main><section class="recommended-container_floor-aside"><div class="container is-version8"></div></section></main>
<script>
window.batch=0;window.refreshCalls=0;window.wrapperClicks=0;
const card=(b,i)=>{const h=document.createElement('div');h.className='feed-card';h.innerHTML=`<div class="bili-video-card is-rcmd"><div class="bili-video-card__wrap"><a href="/video/BV${b}refresh${i}" class="bili-video-card__image--link"><picture class="v-img bili-video-card__cover"><img src="data:image/gif;base64,R0lGODlhAQABAAAAACw=" alt=""></picture></a><div class="bili-video-card__info"><h3 class="bili-video-card__info--tit" title="第 ${b} 批 视频 ${i}"><a href="/video/BV${b}refresh${i}">第 ${b} 批 视频 ${i}</a></h3><span class="bili-video-card__info--author">UP ${i}</span></div></div></div>`;return h;};
window.render=()=>{const g=document.querySelector('.container');g.querySelectorAll('.feed-card').forEach(n=>n.remove());const b=++batch;for(let i=0;i<11;i++)g.append(card(b,i));};
const g=document.querySelector('.container');
const swipe=document.createElement('div');swipe.className='recommended-swipe grid-anchor';swipe.textContent='carousel';g.append(swipe);
const wrap=document.createElement('div');wrap.className='feed-roll-btn';
wrap.innerHTML='<button class="primary-btn roll-btn"><svg width="16" height="16" viewBox="0 0 16 16"><path d="M1 1h14v14H1z"/></svg><span>换一换</span></button>';
wrap.addEventListener('click',e=>{if(e.target===wrap)wrapperClicks++;});
wrap.querySelector('button').addEventListener('click',()=>{refreshCalls++;setTimeout(render,200);});
g.append(wrap);render();
</script></body></html>'''
with sync_playwright() as p:
 browser=p.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH','/usr/lib/chromium/chromium'),headless=True,args=['--no-sandbox'])
 page=browser.new_page(viewport={'width':1600,'height':900});errors=[];page.on('pageerror',lambda e:errors.append(str(e)))
 page.set_content(FIXTURE)
 page.add_script_tag(content=(ROOT/'tests/browser-shim.js').read_text());page.add_script_tag(content=(ROOT/'src/home-core.js').read_text());page.add_script_tag(content=(ROOT/'src/filter-core.js').read_text())
 page.evaluate("window.fixtureLocation={pathname:'/',origin:'https://www.bilibili.com',href:'https://www.bilibili.com/',reload:()=>{throw Error('unexpected reload')}}")
 page.evaluate("code=>new Function('chrome','location','crypto',code)(window.chromeMock,window.fixtureLocation,{randomUUID:()=> 'fixture-tab-refresh-1234'})",(ROOT/'src/home-enhancer.js').read_text())
 count=lambda t:page.wait_for_function("t=>document.querySelector('#btr-flow-toolbar')?.shadowRoot.querySelector('.count')?.textContent===t",arg=t,timeout=12000)
 count('1 / 1')
 assert page.evaluate("document.querySelector('.feed-roll-btn').hasAttribute('data-btr-native-refresh')")
 assert not page.locator('.feed-roll-btn').is_visible()
 ok('wrapped native control is found and the whole wrapper is hidden')
 refresh=page.locator('#btr-flow-toolbar').get_by_role('button',name='换一批',exact=True)
 refresh.click();count('2 / 2')
 assert page.evaluate('refreshCalls')==1 and page.evaluate('wrapperClicks')==0
 assert page.evaluate("document.querySelector('.bili-video-card__info--tit a').textContent").startswith('第 2 批')
 ok('toolbar 换一批 reaches the handler on the inner button and records the new batch')
 assert refresh.is_enabled()
 refresh.click();count('3 / 3');assert page.evaluate('refreshCalls')==2
 ok('a second refresh after the hidden wrapper still works')
 status=page.evaluate("document.querySelector('#btr-flow-toolbar').shadowRoot.querySelector('.status').textContent")
 assert status=='',status
 assert not errors,errors;ok('no timeout message and no uncaught errors')
 page.close()
 # ---------- 2.9: other tabs' old history is cleaned up from an index, at most once a day ----------
 # (2.8 read the whole of chrome.storage.local on every page load to find them.)
 DAY=86400000
 def visit(seed,get_keys=False):
  page=browser.new_page(viewport={'width':1600,'height':900});page.on('pageerror',lambda e:errors.append(str(e)))
  page.set_content(FIXTURE)
  for f in ['tests/browser-shim.js','src/home-core.js','src/filter-core.js']:page.add_script_tag(content=(ROOT/f).read_text())
  # Seeded ages are milliseconds before now.
  page.evaluate("""([seed,keys])=>{const now=Date.now(),l=fixtureStorage.all.local;for(const [k,v] of Object.entries(seed))l[k]=typeof v==='number'&&k.startsWith('flowHistory:')?{at:now-v,snapshots:[]}:k==='flowHistoryIndex'?Object.fromEntries(Object.entries(v).map(([a,b])=>[a,now-b])):k==='flowHistorySweptAt'?now-v:v;
   const g=chromeMock.storage.local.get;window.fullReads=0;chromeMock.storage.local.get=(k,cb)=>{if(k===null)fullReads++;return g(k,cb)};
   if(keys)chromeMock.storage.local.getKeys=async()=>Object.keys(l);
   window.fixtureLocation={pathname:'/',origin:'https://www.bilibili.com',href:'https://www.bilibili.com/',reload:()=>{throw Error('unexpected reload')}}}""",[seed,get_keys])
  page.evaluate("code=>new Function('chrome','location','crypto',code)(window.chromeMock,window.fixtureLocation,{randomUUID:()=> 'fixture-tab-refresh-1234'})",(ROOT/'src/home-enhancer.js').read_text())
  page.wait_for_function("document.querySelector('#btr-flow-toolbar')?.shadowRoot.querySelector('.count')?.textContent==='1 / 1'",timeout=12000);page.wait_for_timeout(1200)
  out=page.evaluate("({reads:fullReads,keys:Object.keys(fixtureStorage.all.local).filter(k=>k.startsWith('flowHistory:')).sort(),index:Object.keys(fixtureStorage.all.local.flowHistoryIndex||{}).sort(),swept:Date.now()-(fixtureStorage.all.local.flowHistorySweptAt||0)})")
  page.close();return out
 a=visit({'flowHistory:fresh1':3600000,'flowHistory:fresh2':2*DAY,'flowHistory:old1':8*DAY,'flowHistory:old2':30*DAY,'somethingBig':'x'*20000})
 me=[k for k in a['keys'] if k not in ('flowHistory:fresh1','flowHistory:fresh2')];assert len(me)==1,a
 assert a['reads']==1 and a['keys']==sorted(['flowHistory:fresh1','flowHistory:fresh2']+me) and a['index']==a['keys'] and a['swept']<5000,a
 ok('first run after the update (no index yet): one full read, week-old records of closed tabs removed, the index written')
 b=visit({'flowHistory:fresh1':3600000,'flowHistory:old1':8*DAY,'flowHistoryIndex':{'flowHistory:fresh1':3600000,'flowHistory:old1':8*DAY},'flowHistorySweptAt':3600000})
 assert b['reads']==0 and 'flowHistory:old1' in b['keys'] and b['swept']>3000000 and me[0] in b['index'],b
 ok('later the same day: no full read and no cleanup at all; this tab adds itself to the index')
 c=visit({'flowHistory:fresh1':3600000,'flowHistory:old1':8*DAY,'flowHistoryIndex':{'flowHistory:fresh1':3600000,'flowHistory:old1':8*DAY},'flowHistorySweptAt':2*DAY})
 assert c['reads']==0 and 'flowHistory:old1' not in c['keys'] and 'flowHistory:fresh1' in c['keys'] and 'flowHistory:old1' not in c['index'] and c['swept']<5000,c
 ok('a day later: the cleanup runs from the index alone (no full read)')
 many={f'flowHistory:t{i:02d}':(i+1)*60000 for i in range(26)}
 d=visit({**many,'flowHistory:lost':9*DAY,'flowHistoryIndex':dict(many),'flowHistorySweptAt':2*DAY},get_keys=True)
 assert d['reads']==0 and 'flowHistory:lost' not in d['keys'] and len(d['keys'])<=21 and 'flowHistory:t00' in d['keys'] and 'flowHistory:t25' not in d['keys'] and d['index']==d['keys'],d
 ok('with chrome.storage.local.getKeys (Chrome 130+) a record the index never knew is found by name and removed; only the 20 most recent tabs are kept')
 # ---------- 2.9: no page-wide MutationObserver; nothing at all away from the homepage ----------
 def observers(path):
  page=browser.new_page(viewport={'width':1600,'height':900});page.on('pageerror',lambda e:errors.append(str(e)))
  page.set_content(FIXTURE)
  for f in ['tests/browser-shim.js','src/bilibili-site.js','src/home-core.js','src/filter-core.js']:page.add_script_tag(content=(ROOT/f).read_text())
  page.evaluate("""path=>{window.obs=new Map();const O=MutationObserver.prototype,ob=O.observe,di=O.disconnect;
   const name=t=>t===document?'document':t===document.documentElement?'html':t===document.body?'body':String(t.className||t.tagName).split(' ')[0];
   O.observe=function(t,o){if(!obs.has(this))obs.set(this,[]);obs.get(this).push(name(t)+(o.subtree?'+subtree':''));return ob.call(this,t,o)};
   O.disconnect=function(){obs.delete(this);return di.call(this)};
   window.fixtureLocation={pathname:path,origin:'https://www.bilibili.com',href:'https://www.bilibili.com'+path,reload:()=>{throw Error('unexpected reload')}}}""",path)
  page.evaluate("code=>new Function('chrome','location','crypto',code)(window.chromeMock,window.fixtureLocation,{randomUUID:()=> 'fixture-tab-refresh-1234'})",(ROOT/'src/home-enhancer.js').read_text())
  page.wait_for_timeout(1500)
  out=page.evaluate("({live:[...obs.values()].flat().sort(),bar:!!document.querySelector('#btr-flow-toolbar')})");page.close();return out
 h=observers('/zh-Hans/')
 assert h['bar'] and h['live'] and not any(x in ('document+subtree','html+subtree','body+subtree') for x in h['live']) and 'recommended-container_floor-aside+subtree' in h['live'],h
 v=observers('/video/BV1xx411c7mD/')
 assert v=={'live':[],'bar':False},v
 ok(f"homepage (also /zh-Hans/): the subtree observer sits on the recommendation area ({', '.join(h['live'])}); a video page gets no observer at all")
 assert not errors,errors
 browser.close()
(ROOT/'tests/browser-refresh-results.json').write_text(json.dumps({'scope':'Mocked Chrome APIs, synthetic B 站-shaped markup; not logged-in Bilibili','results':results},ensure_ascii=False,indent=1))
print('TOTAL',len(results))
