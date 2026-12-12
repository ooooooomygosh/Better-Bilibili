"""Block lists, the 2.9 rules (duration, plays, portrait, age, allow list), cross-batch dedupe, the two homepage
modes, tag blocking, the overseas /zh-Hans homepage and 全站净化 on B 站-shaped pages served at
https://www.bilibili.com/ (feed / nav / tag / pagelist APIs answered locally; mocked chrome.* storage).
Not a logged-in Bilibili E2E test."""
import json,pathlib,os,re,time
from urllib.parse import urlparse,parse_qs
from playwright.sync_api import sync_playwright
ROOT=pathlib.Path(__file__).resolve().parents[1]
results=[]
def ok(n):results.append({'test':n,'passed':True});print('PASS',n,flush=True)
CARD=re.search(r"CARD=r'''(.*?)'''",(ROOT/'tests/browser-ads.py').read_text(),re.S).group(1)
HTML='''<!doctype html><html><head><meta charset="utf-8"><style>body{margin:0;font:13px sans-serif}main{width:1400px;margin:0 auto}
.container{display:grid;grid-template-columns:repeat(5,1fr);gap:20px}.bili-video-card__image{aspect-ratio:16/9;background:#99c}</style></head><body>
<main class="bili-feed4-layout"><div class="feed2"><div class="recommended-container_floor-aside"><div class="container is-version8"></div></div><div class="load-more-anchor"></div></div></main>
<script>'''+CARD+'''
window.rolls=0;
window.render=(list)=>{const g=document.querySelector('.container');g.querySelectorAll('.feed-card,.feed-roll-btn').forEach(n=>n.remove());
 const rb=document.createElement('div');rb.className='feed-roll-btn';rb.innerHTML='<button class="roll-btn"><span>换一换</span></button>';rb.querySelector('button').onclick=()=>{rolls++;setTimeout(()=>render(window.next),150)};g.append(rb);
 for(const [id,o] of list)g.append(card(id,o||{}));};
render([['a1',{title:'【原神】新版本前瞻',author:'甲'}],['a2',{title:'做饭教程',author:'乙',owner:'//space.bilibili.com/4242'}],['a3',{title:'猫猫日常'}],['a4',{title:'数码开箱'}],['a5',{title:'旅行 vlog'}],['a6',{title:'钢琴演奏'}],['a7',{title:'游戏实况'}]]);
</script></body></html>'''
CORS={'access-control-allow-origin':'https://www.bilibili.com','access-control-allow-credentials':'true','content-type':'application/json'}
TAGS={}
# With VARIED on, the feed answers with videos the 2.9 rules tell apart (k = position in the answer):
# 2 = 30 s long, 3 = portrait, 5 = 50 plays, 6 = three years old, 7 = 30 s long but by UP 5007, 8 = 2000 s long.
VARIED=[False];PORTRAIT={'BV1n5xxxxxxx'};SHAPES=[]
def rcmd(route):
 q=parse_qs(urlparse(route.request.url).query);i=int(q['fresh_idx'][0])
 items=[]
 for k in range(12):
  bv='BV1'+str(i*100+k).rjust(9,'Q');title=f'批{i} 视频{k}'+(' 原神' if k==1 else '')
  TAGS[bv]=['美食','日常'] if k%4==0 else ['游戏']
  it={'goto':'av','bvid':bv,'id':i*100+k,'title':title,'pic':'http://i0.hdslb.com/bfs/archive/x.jpg','duration':300,'pubdate':int(time.time())-600,'owner':{'name':f'UP{k}','mid':5000+k},'stat':{'view':1,'danmaku':1}}
  if VARIED[0]:
   it['stat']['view']=50 if k==5 else 100000
   if k in (2,7):it['duration']=30
   if k==8:it['duration']=2000
   if k==6:it['pubdate']=int(time.time())-3*365*86400
   if k==3:PORTRAIT.add(bv)
  items.append(it)
 if VARIED[0]=='zh':items.append({'goto':'av','bvid':'BV1z1xxxxxxx','title':'首页已经有的视频','owner':{},'stat':{}})
 route.fulfill(status=200,headers=CORS,body=json.dumps({'code':0,'data':{'item':items}}))
def pagelist(route):
 bv=parse_qs(urlparse(route.request.url).query)['bvid'][0];SHAPES.append(bv);w,h=(1080,1920) if bv in PORTRAIT else (1920,1080)
 route.fulfill(status=200,headers=CORS,body=json.dumps({'code':0,'data':[{'cid':1,'dimension':{'width':w,'height':h,'rotate':0}}]}))
def tags(route):
 bv=parse_qs(urlparse(route.request.url).query)['bvid'][0]
 route.fulfill(status=200,headers=CORS,body=json.dumps({'code':0,'data':[{'tag_name':t} for t in TAGS.get(bv,[])]}))
def boot(page,sync,url='https://www.bilibili.com/'):
 page.goto(url)
 for f in ['tests/browser-shim.js','src/bilibili-site.js','src/ui-kit.js','src/home-core.js','src/filter-core.js','src/feed-core.js','src/adaptive-core.js']:page.add_script_tag(content=(ROOT/f).read_text())
 page.evaluate("s=>chromeMock.storage.sync.set(s)",sync)
 page.evaluate("code=>new Function('chrome',code)(window.chromeMock)",(ROOT/'src/tag-source.js').read_text())
 page.evaluate("code=>new Function('chrome',code)(window.chromeMock)",(ROOT/'src/home-infinite.js').read_text())
 page.evaluate("code=>new Function('chrome','crypto',code)(window.chromeMock,{randomUUID:()=> 'fixture-tab-filter-1234'})",(ROOT/'src/home-enhancer.js').read_text())
with sync_playwright() as p:
 b=p.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH','/usr/lib/chromium/chromium'),headless=True,args=['--no-sandbox'])
 ctx=b.new_context(viewport={'width':1600,'height':900})
 ctx.route('https://www.bilibili.com/',lambda r:r.fulfill(status=200,content_type='text/html',body=HTML))
 ctx.route('https://www.bilibili.com/zh-Hans',lambda r:r.fulfill(status=200,content_type='text/html',body=HTML.replace('recommended-container_floor-aside','recommended-container_overseas')))
 ctx.route('https://api.bilibili.com/x/player/pagelist*',pagelist)
 ctx.route('https://www.bilibili.com/video/**',lambda r:r.fulfill(status=200,content_type='text/html',body='<!doctype html><html><body><div id="slide_ad">ad</div><div class="video-page-game-card-small">game</div><div class="pop-live-small-mode">live</div><div id="keep">keep</div></body></html>'))
 ctx.route('https://api.bilibili.com/x/web-interface/nav*',lambda r:r.fulfill(status=200,headers=CORS,body=json.dumps({'code':0,'data':{'wbi_img':{'img_url':'https://i0.hdslb.com/bfs/wbi/7cd084941338484aae1ad9425b84077c.png','sub_url':'https://i0.hdslb.com/bfs/wbi/4932caff0ff746eab6f01bf08b70ac45.png'}}})))
 ctx.route('https://api.bilibili.com/x/web-interface/wbi/index/top/feed/rcmd*',rcmd)
 ctx.route('https://api.bilibili.com/x/web-interface/view/detail/tag*',tags)
 ctx.route('https://i0.hdslb.com/**',lambda r:r.fulfill(status=200,content_type='image/svg+xml',body='<svg xmlns="http://www.w3.org/2000/svg" width="4" height="3"/>'))
 errors=[]
 # ---------- first visit: the mode chooser ----------
 page=ctx.new_page();page.on('pageerror',lambda e:errors.append(str(e)))
 boot(page,{})
 bar="document.querySelector('#btr-flow-toolbar').shadowRoot"
 page.wait_for_function(f"{bar}?.querySelector('.chooser')",timeout=8000)
 assert page.evaluate(f"{bar}.querySelectorAll('.chooser .opt').length")==2
 ok('first homepage visit asks once: 换一批 or 往下刷')
 page.evaluate(f"{bar}.querySelectorAll('.chooser .opt')[0].click()");page.wait_for_timeout(500)
 assert page.evaluate("fixtureStorage.all.sync.homeModeChosen")==True and page.evaluate("fixtureStorage.all.sync.homeInfinite")==False
 page.wait_for_function(f"!{bar}.querySelector('.chooser')",timeout=3000)
 ok('choosing 换一批 saves the mode and the chooser goes away')
 # ---------- 换一批 mode: block lists on the native grid ----------
 vis=lambda:page.evaluate("[...document.querySelectorAll('.container > .feed-card')].filter(n=>getComputedStyle(n).display!=='none').map(n=>n.querySelector('[data-id]').dataset.id)")
 assert not page.evaluate(f"{bar}.querySelector('.refresh').hidden") and not page.evaluate(f"{bar}.querySelector('.count').hidden")
 assert '换一批模式' in page.evaluate(f"{bar}.querySelector('.mode').textContent")
 ok('换一批 mode shows 上一批 / 批次 / 下一批 / 换一批 and says which mode it is')
 page.evaluate("chromeMock.storage.sync.set({filterKeywords:['原神'],filterUps:['uid:4242']})");page.wait_for_timeout(400)
 v=vis();assert 'a1' not in v and 'a2' not in v and 'a3' in v,v
 assert page.evaluate(f"{bar}.querySelector('.blocked').textContent")=='已屏蔽 2 个'
 tip=page.evaluate(f"{bar}.querySelector('.blocked').title");assert '关键词「原神」' in tip and 'UP 主' in tip,tip
 ok('keyword and UID rules hide native cards at once; the toolbar says 已屏蔽 2 个 and why')
 page.evaluate("chromeMock.storage.sync.set({filterEnabled:false})");page.wait_for_timeout(300)
 assert 'a1' in vis() and page.evaluate(f"{bar}.querySelector('.blocked').hidden")
 page.evaluate("chromeMock.storage.sync.set({filterEnabled:true})");page.wait_for_timeout(300);assert 'a1' not in vis()
 ok('the master switch turns every rule off and back on')
 # dedupe: the next 换一批 repeats a3 and a4
 page.evaluate("window.next=[['a3',{title:'猫猫日常'}],['a4',{title:'数码开箱'}],['b1',{title:'新视频 1'}],['b2',{title:'新视频 2'}],['b3',{title:'新视频 3'}],['b4',{title:'新视频 4'}]]")
 page.wait_for_timeout(900)
 page.evaluate(f"{bar}.querySelector('.refresh').click()")
 page.wait_for_function(f"{bar}.querySelector('.count').textContent==='2 / 2'",timeout=12000)
 v=vis();assert v==['b1','b2','b3','b4'],v
 # Repeats are dropped quietly: they are not blocked by a rule, so the 已屏蔽 count and its tip leave them out.
 assert '前几批已出现过' not in page.evaluate(f"{bar}.querySelector('.blocked').title")
 ok('换一批 drops videos the earlier batches already showed (cross-batch dedupe), without counting them as blocked')
 page.evaluate("chromeMock.storage.sync.set({filterDedupe:false})");page.wait_for_timeout(400)
 assert vis()==['a3','a4','b1','b2','b3','b4'],vis()
 ok('dedupe can be switched off')
 # ---------- 往下刷 mode ----------
 page.evaluate("chromeMock.storage.sync.set({homeInfinite:true,homeInfiniteSize:12,homeInfiniteThreads:1})");page.wait_for_timeout(500)
 for k in ('refresh','count','back','next'):assert page.evaluate(f"{bar}.querySelector('.{'refresh' if k=='refresh' else 'count' if k=='count' else 'toolbar button'}')")!=None
 hidden=page.evaluate(f"['refresh','count'].map(c=>{bar}.querySelector('.'+c).hidden)")
 assert hidden==[True,True],hidden
 assert '往下刷' in page.evaluate(f"{bar}.querySelector('.mode').textContent")
 assert page.evaluate("getComputedStyle(document.querySelector('[data-btr-native-refresh]')||document.body).display")=='none' or not page.evaluate("!!document.querySelector('[data-btr-native-refresh]')")
 ok('往下刷 mode has no 换一批 / 上一批 / 下一批 at all; the toolbar just says it is the infinite feed')
 feed="document.querySelector('#btr-flow-feed')"
 for _ in range(4):page.mouse.wheel(0,2500);page.wait_for_timeout(500)
 page.wait_for_function(f"{feed}?.querySelectorAll('.btr-batch').length>=1",timeout=12000)
 titles=page.evaluate(f"[...{feed}.querySelectorAll('.btr-batch .bili-video-card__info--tit')].map(n=>n.textContent)")
 assert titles and not any('原神' in t for t in titles),titles
 # Batches far above the reader are emptied (recycled), chip and all: any batch still drawn that filtered something says so.
 chips=page.evaluate(f"[...{feed}.querySelectorAll('.btr-batch .btr-chip small')].map(n=>n.textContent)");assert any('已屏蔽' in c for c in chips),chips
 ok('infinite batches never show blocked titles; the batch divider counts what was filtered')
 # tag rule: needs tags, fetched from the tag API before cards are shown
 n0=page.evaluate(f"{feed}.querySelectorAll('.btr-batch').length")
 page.evaluate("chromeMock.storage.sync.set({filterTags:['美食']})")
 page.wait_for_timeout(1200)
 for _ in range(4):page.mouse.wheel(0,3000);page.wait_for_timeout(600)
 page.wait_for_function(f"{feed}.querySelectorAll('.btr-batch').length>{n0}",timeout=12000)
 shown=page.evaluate(f"[...{feed}.querySelectorAll('.btr-grid > .feed-card')].map(n=>n.querySelector('.bili-video-card').dataset.bvid)")
 leaked=[s for s in shown if '美食' in TAGS.get(s,[])];assert not leaked,leaked
 ok('a tag rule looks tags up (B 站 tag API) and keeps those videos out, including cards already on screen')
 # ⋮ → 按标签屏蔽… lists the video's own tags
 page.evaluate("scrollTo(0,0)");page.wait_for_timeout(200)
 page.evaluate(f"{feed}.querySelector('.btr-batch .feed-card').scrollIntoView({{block:'center'}})");page.wait_for_timeout(300)
 page.evaluate(f"{feed}.querySelector('.btr-batch .feed-card .bili-video-card__info--no-interest').click()");page.wait_for_timeout(200)
 page.evaluate(f"[...{feed}.querySelectorAll('.btr-menu button')].find(b=>b.textContent.startsWith('按标签屏蔽')).click()")
 page.wait_for_function(f"[...{feed}.querySelectorAll('.btr-menu button')].some(b=>b.textContent.startsWith('#'))",timeout=5000)
 page.evaluate(f"[...{feed}.querySelectorAll('.btr-menu button')].find(b=>b.textContent==='#游戏').click()");page.wait_for_timeout(600)
 assert '游戏' in page.evaluate("fixtureStorage.all.sync.filterTags"),page.evaluate("fixtureStorage.all.sync.filterTags")
 assert '已屏蔽标签「游戏」' in page.evaluate(f"{feed}.querySelector('.btr-gone')?.textContent||''")
 ok('⋮ → 按标签屏蔽… shows the video\'s tags; one click adds the tag to the synced block list')
 assert not errors,errors
 page.close()
 # ---------- 2.9 rules, 换一批 mode: read back from the native cards' own text ----------
 page=ctx.new_page();page.on('pageerror',lambda e:errors.append(str(e)))
 boot(page,{'homeModeChosen':True,'homeInfinite':False})
 page.wait_for_function(f"!!{bar}?.querySelector('.blocked')",timeout=8000)
 page.evaluate("""window.render2=list=>{const g=document.querySelector('.container');g.querySelectorAll('.feed-card').forEach(n=>n.remove());
  for(const [id,o] of list){const c=card(id,{...o,right:`<span class="bili-video-card__stats__duration">${o.dur}</span>`});c.querySelector('.bili-video-card__stats--text').textContent=o.views;c.querySelector('.bili-video-card__info--date').textContent=o.date;g.append(c);}};
  render2([['n1',{title:'一分钟不到',dur:'00:45',views:'2.1万',date:'· 3小时前'}],['n2',{title:'一个多小时',dur:'1:12:00',views:'50.3万',date:'· 12-1'}],['n3',{title:'没什么人看',dur:'10:00',views:'312',date:'· 昨天'}],
   ['n4',{title:'好几年前的',dur:'08:00',views:'8.8万',date:'· 2021-5-1'}],['n5',{title:'竖着拍的',dur:'05:00',views:'3万',date:'· 11-30'}],['n6',{title:'常看的 UP',dur:'00:30',views:'100',date:'· 2020-1-1',owner:'//space.bilibili.com/777'}],
   ['n7',{title:'钢琴教程 第 3 课',dur:'00:20',views:'1.2万',date:'· 12-2'}],['n8',{title:'普通视频',dur:'12:00',views:'10万',date:'· 12-5'}]])""")
 page.wait_for_timeout(500)
 tip=lambda:page.evaluate(f"{bar}.querySelector('.blocked').title")
 assert vis()==['n1','n2','n3','n4','n5','n6','n7','n8'] and page.evaluate(f"{bar}.querySelector('.blocked').hidden")
 page.evaluate("chromeMock.storage.sync.set({filterDurationMin:60})");page.wait_for_timeout(400)
 assert vis()==['n2','n3','n4','n5','n8'] and '时长不到 1 分钟' in tip(),(vis(),tip())
 page.evaluate("chromeMock.storage.sync.set({filterAllowUps:['uid:777'],filterAllowKeywords:['钢琴教程']})");page.wait_for_timeout(400)
 assert vis()==['n2','n3','n4','n5','n6','n7','n8'],vis()
 ok('最短时长 hides shorter videos by the duration printed on the card; an allowed UP (UID) and an allowed keyword are never hidden')
 page.evaluate("chromeMock.storage.sync.set({filterDurationMax:3600})");page.wait_for_timeout(400);assert vis()==['n3','n4','n5','n6','n7','n8'] and '时长超过' in tip(),(vis(),tip())
 page.evaluate("chromeMock.storage.sync.set({filterViewsMin:1000})");page.wait_for_timeout(400);assert vis()==['n4','n5','n6','n7','n8'] and '播放量不到 1000' in tip(),(vis(),tip())
 page.evaluate("chromeMock.storage.sync.set({filterMaxAgeDays:365})");page.wait_for_timeout(400);assert vis()==['n5','n6','n7','n8'] and '发布超过 365 天' in tip(),(vis(),tip())
 ok('最长时长, 最低播放量 (312 < 1000, 「8.8万」 read as 88000) and 发布天数 (「2021-5-1」) each hide their own card and say why')
 assert SHAPES==[],SHAPES
 page.evaluate("chromeMock.storage.sync.set({filterHideVertical:true})");page.wait_for_function("getComputedStyle(document.querySelector('[data-id=n5]').closest('.feed-card')).display==='none'",timeout=5000)
 assert vis()==['n6','n7','n8'] and '竖屏视频' in tip() and page.evaluate(f"{bar}.querySelector('.blocked').textContent")=='已屏蔽 5 个',(vis(),tip())
 assert sorted(SHAPES)==['BV1n5xxxxxxx','BV1n8xxxxxxx'],SHAPES
 ok('隐藏竖屏视频 asks B 站 for the picture size only once the switch is on, only for cards no other rule hides and never for allowed ones')
 page.evaluate("chromeMock.storage.sync.set({filterDurationMin:0,filterDurationMax:0,filterViewsMin:0,filterMaxAgeDays:0,filterHideVertical:false})");page.wait_for_timeout(400)
 assert vis()==['n1','n2','n3','n4','n5','n6','n7','n8'],vis()
 ok('all five are off at 0 / false: every card is back')
 assert not errors,errors;page.close()
 # ---------- 2.9 rules, 往下刷 mode: from the feed's own numbers ----------
 VARIED[0]=True;del SHAPES[:]
 page=ctx.new_page();page.on('pageerror',lambda e:errors.append(str(e)))
 boot(page,{'homeModeChosen':True,'homeInfinite':True,'homeInfiniteSize':12,'homeInfiniteThreads':1,'filterDurationMin':60,'filterViewsMin':1000,'filterMaxAgeDays':365,'filterHideVertical':True,'filterAllowUps':['uid:5007']})
 for _ in range(6):page.mouse.wheel(0,2500);page.wait_for_timeout(500)
 page.wait_for_function(f"{feed}?.querySelectorAll('.btr-batch').length>=2",timeout=15000)
 ks=lambda:[int(b[-2:].replace('Q','0')) for b in page.evaluate(f"[...{feed}.querySelectorAll('.btr-grid > .feed-card')].map(n=>n.querySelector('.bili-video-card').dataset.bvid)")]
 k=ks();assert k and not set(k)&{2,3,5,6} and 7 in k and 8 in k and 0 in k,k
 chip=page.evaluate(f"{feed}.querySelector('.btr-chip small').textContent");assert '已屏蔽' in chip,chip
 assert SHAPES and not any(b[-1] in '256' for b in SHAPES),SHAPES  # nothing asked about videos another rule already hides
 ok('infinite batches leave out short, rarely played, old and portrait videos (portrait looked up per video, only for the ones still in question); the allowed UP\'s 30-second video stays')
 page.evaluate("chromeMock.storage.sync.set({filterDurationMax:1800})");page.wait_for_function(f"![...{feed}.querySelectorAll('.btr-grid > .feed-card .bili-video-card')].some(n=>n.dataset.bvid.endsWith('8'))",timeout=5000)
 k=ks();assert 8 not in k and 7 in k and 0 in k,k
 ok('a rule switched on later also takes cards already on screen (最长时长 30 分钟)')
 assert not errors,errors;page.close();VARIED[0]=False
 # ---------- the overseas homepage: /zh-Hans, its own container, no 换一换, language-prefixed links ----------
 # (Shape seen live in 2026-12: .recommended-container_overseas > .container with the lazy-load anchor inside the grid.)
 VARIED[0]='zh'
 page=ctx.new_page();page.on('pageerror',lambda e:errors.append(str(e)))
 boot(page,{'filterUps':['uid:4242'],'filterMaxAgeDays':30},url='https://www.bilibili.com/zh-Hans')
 page.evaluate("""(()=>{const g=document.querySelector('.container');g.querySelectorAll('.feed-card,.feed-roll-btn').forEach(n=>n.remove());
  for(const [id,o] of [['z1',{title:'海外首页 1',date:'· 12月3日'}],['z2',{title:'海外首页 2',date:'· 2天前',owner:'//space.bilibili.com/zh-Hans/4242'}],['z3',{title:'海外首页 3',date:'· 10月13日'}],['z4',{title:'海外首页 4',date:'· 16小时前'}]]){
   const c=card(id,{...o,href:`https://www.bilibili.com/zh-Hans/video/BV1${id.padEnd(9,'x')}?trackid=web_pegasus_0`});c.querySelector('.bili-video-card__info--date').textContent=o.date;g.append(c);}
  const a=document.querySelector('.load-more-anchor');g.append(a);})()""")
 page.wait_for_function(f"!!{bar}?.querySelector('.blocked')",timeout=8000)
 page.wait_for_function("getComputedStyle(document.querySelector('[data-id=z2]').closest('.feed-card')).display==='none'",timeout=5000);page.wait_for_timeout(400)
 zv=lambda:page.evaluate("[...document.querySelectorAll('.container > .feed-card:not([data-btr-fill])')].filter(n=>getComputedStyle(n).display!=='none').map(n=>n.querySelector('[data-id]').dataset.id)")
 assert zv()==['z1','z4'],zv()
 # B 站's scroll loader only adds pages here when it finds the load-more anchor's box near the window: the anchor stays.
 assert page.evaluate("(()=>{const a=document.querySelector('.container > .load-more-anchor');return !a.hasAttribute('data-btr-empty')&&getComputedStyle(a).display!=='none'})()")
 t=page.evaluate(f"({{mode:{bar}.querySelector('.mode').textContent,chooser:!!{bar}.querySelector('.chooser'),hidden:['refresh','count','back','next'].map(c=>{bar}.querySelector('.'+c)?.hidden),tip:{bar}.querySelector('.blocked').title}})")
 assert t['mode'].startswith('海外版首页') and not t['chooser'] and t['hidden'][:2]==[True,True] and '发布超过 30 天' in t['tip'] and 'UP 主' in t['tip'],t
 ok('on /zh-Hans (container .recommended-container_overseas, no 换一换) the toolbar mounts without batch buttons and without the mode question, and leaves B 站\'s load-more anchor in place; a UID rule reads space.bilibili.com/zh-Hans/<uid>; 「10月13日」 is read as a date')
 page.evaluate("chromeMock.storage.sync.set({homeInfinite:true,homeModeChosen:true,homeInfiniteSize:12,homeInfiniteThreads:1})");page.wait_for_timeout(500)
 for _ in range(4):page.mouse.wheel(0,2500);page.wait_for_timeout(500)
 page.wait_for_function(f"{feed}?.querySelectorAll('.btr-batch').length>=1",timeout=15000)
 shown=page.evaluate(f"[...{feed}.querySelectorAll('.btr-grid > .feed-card .bili-video-card')].map(n=>n.dataset.bvid)")
 assert shown and 'BV1z1xxxxxxx' not in shown,shown
 assert page.evaluate(f"{feed}.previousElementSibling.matches('.recommended-container_overseas') && getComputedStyle(document.querySelector('.load-more-anchor')).display==='none'")
 assert '往下刷' in page.evaluate(f"{bar}.querySelector('.mode').textContent")
 ok('往下刷 there: our feed follows the overseas container, B 站\'s own lazy loader is parked, and a video already on the homepage under /zh-Hans/video/… is not shown again')
 assert not errors,errors;page.close();VARIED[0]=False
 # ---------- 全站净化 on a video page ----------
 vp=ctx.new_page();vp.on('pageerror',lambda e:errors.append(str(e)))
 vp.goto('https://www.bilibili.com/video/BV1xx411c7mD/')
 vp.add_script_tag(content=(ROOT/'tests/browser-shim.js').read_text());vp.add_script_tag(content=(ROOT/'src/clean-core.js').read_text())
 vp.evaluate("code=>new Function('chrome',code)(window.chromeMock)",(ROOT/'src/cleaner.js').read_text());vp.wait_for_timeout(300)
 d=lambda i:vp.evaluate(f"getComputedStyle(document.querySelector('{i}')).display")
 assert d('#slide_ad')=='none' and d('.video-page-game-card-small')=='none' and d('#keep')!='none'
 assert d('.pop-live-small-mode')!='none'
 ok('video page: ad slots and game cards hidden by default; opt-in rules (小窗直播) stay until switched on')
 vp.evaluate("chromeMock.storage.sync.set({cleanVideoLive:true,cleanVideoAds:false})");vp.wait_for_timeout(300)
 assert d('.pop-live-small-mode')=='none' and d('#slide_ad')!='none'
 assert json.loads(vp.evaluate("localStorage.getItem('btr-clean-flags')"))['cleanVideoLive']==True
 ok('switches apply live and are mirrored for the next page start (no flash)')
 assert not errors,errors;ok('no uncaught errors')
 b.close()
(ROOT/'tests/browser-filter-results.json').write_text(json.dumps({'scope':'B 站-shaped pages; feed / nav / tag APIs answered locally; mocked chrome.*','results':results},ensure_ascii=False,indent=1))
print('TOTAL',len(results))
