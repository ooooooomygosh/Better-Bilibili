"""Recycling of old batches in the infinite feed, delegated card events, the hover preview's request
discipline and a small performance budget, on a B 站-shaped page served at https://www.bilibili.com/ with the
feed / player APIs answered locally (mocked chrome.* storage). Not a logged-in Bilibili E2E test.

BTR_BASELINE_SRC=<a directory holding an older extension/src> also prints the same measurements for that
version (before / after); nothing is asserted about it."""
import json,pathlib,os,time,statistics
from urllib.parse import urlparse,parse_qs
from playwright.sync_api import sync_playwright
ROOT=pathlib.Path(__file__).resolve().parents[1]
BASE=os.environ.get('BTR_BASELINE_SRC')
results=[];numbers={}
def ok(name):results.append({'test':name,'passed':True});print('PASS',name,flush=True)
FIXTURE='''<!doctype html><html><head><meta charset="utf-8"><style>body{margin:0;font:14px sans-serif}main{width:1400px;margin:0 auto}.container{display:grid;grid-template-columns:repeat(5,1fr);gap:20px}.container>.feed-card{height:180px}/* minimal stand-in for Bilibili's own card stylesheet, which the light-DOM cards rely on */.bili-video-card__image{position:relative;border-radius:6px;overflow:hidden}.bili-video-card__image--wrap{position:relative;padding-top:56.25%}.bili-video-card__cover{position:absolute;inset:0}.bili-video-card__cover img,.bili-video-card__cover picture{width:100%;height:100%;object-fit:cover;display:block}.bili-video-card__stats{position:absolute;left:0;right:0;bottom:0;display:flex;justify-content:space-between;padding:6px 8px;color:#fff;font-size:12px;background:linear-gradient(transparent,rgba(0,0,0,.6))}.bili-video-card__stats--left{display:flex;gap:10px}.bili-video-card__info{display:flex;gap:8px;margin-top:10px}.bili-video-card__info--tit{margin:0 0 4px;font-size:15px;line-height:22px;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}.bili-video-card__info--tit a{color:#18191c;text-decoration:none}.bili-video-card__info--bottom,.bili-video-card__info--owner{color:#9499a0;font-size:13px;text-decoration:none}.bili-video-card__info--author{margin-right:6px}.load-more-anchor{height:10px}</style></head><body>
<main class="bili-feed4-layout"><div class="feed2"><section class="recommended-container_floor-aside"><div class="container is-version8"><div class="feed-roll-btn"><button class="roll-btn"><span>换一换</span></button></div></div></section><div class="load-more-anchor"></div></div></main>
<script>const g=document.querySelector('.container');for(let i=0;i<10;i++){const h=document.createElement('div');h.className='feed-card';h.innerHTML=`<div class="bili-video-card"><a href="/video/BV1native0${String(i).padStart(2,'0')}"><img src="data:image/gif;base64,R0lGODlhAQABAAAAACw=" alt=""></a><h3 class="bili-video-card__info--tit"><a href="/video/BV1native0${String(i).padStart(2,'0')}">原生 ${i}</a></h3></div>`;g.append(h);}for(let i=0;i<7;i++){const k=document.createElement('div');k.className='feed-card';k.innerHTML='<div class="bili-video-card is-rcmd"><div class="bili-video-card__skeleton"><div class="bili-video-card__skeleton--cover"></div></div></div>';g.append(k);}</script></body></html>'''
CORS={'access-control-allow-origin':'https://www.bilibili.com','access-control-allow-credentials':'true','content-type':'application/json'}
NAV={'code':-101,'data':{'isLogin':False,'wbi_img':{'img_url':'https://i0.hdslb.com/bfs/wbi/7cd084941338484aae1ad9425b84077c.png','sub_url':'https://i0.hdslb.com/bfs/wbi/4932caff0ff746eab6f01bf08b70ac45.png'}}}
DUP='BV1DUPDUPDUP'
def bv(n):return 'BV1'+format(n,'09d').replace('0','A')
def items(i):
 out=[{'goto':'av','bvid':bv(i*100+k),'cid':7000+i*100+k,'title':f'第 {i} 次请求 · 视频 {k}','pic':'http://i0.hdslb.com/bfs/archive/x.jpg','duration':600+k,'pubdate':int(time.time())-3600,'owner':{'name':f'UP {k}','mid':1000+k},'stat':{'view':12345*(k+1),'danmaku':k}} for k in range(12)]
 out.append({'goto':'av','bvid':DUP,'cid':1,'title':'每次请求都会再来一遍的视频','pic':'http://i0.hdslb.com/bfs/archive/x.jpg','duration':60,'owner':{'name':'UP','mid':1},'stat':{'view':1,'danmaku':1}})
 return out
FEED="document.querySelector('#btr-flow-feed')"
SIDE=f"{FEED}.querySelector('.btr-feed-ui').shadowRoot.querySelector('.side')"
# Scroll by dy and report how far the batch under the middle of the screen is from where a plain scroll puts it.
STEP="""async dy=>{const settle=()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>setTimeout(r,40))));
 const max=document.documentElement.scrollHeight-innerHeight;if(dy<0?scrollY<-dy:max-scrollY<dy)return null;
 const c=document.elementFromPoint(800,450)?.closest('.btr-batch,.btr-older');if(!c)return null;
 const before=c.getBoundingClientRect().top;scrollBy(0,dy);await settle();
 return c.isConnected?Math.abs(c.getBoundingClientRect().top-before+dy):null}"""
SETTLE="new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>setTimeout(r,80))))"
with sync_playwright() as p:
 browser=p.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH','/usr/lib/chromium/chromium'),headless=True,args=['--no-sandbox','--mute-audio'])
 def open_page(src=None,size=24,threads=3,preview='video'):
  src=pathlib.Path(src) if src else ROOT/'src'
  st={'calls':0,'play':0,'shots':0,'pagelist':0,'playscript':[]}
  ctx=browser.new_context(viewport={'width':1600,'height':900})
  ctx.route('https://www.bilibili.com/',lambda r:r.fulfill(status=200,content_type='text/html',body=FIXTURE))
  ctx.route('https://api.bilibili.com/x/web-interface/nav*',lambda r:r.fulfill(status=200,headers=CORS,body=json.dumps(NAV)))
  ctx.route('https://i0.hdslb.com/**',lambda r:r.fulfill(status=200,content_type='image/svg+xml',body='<svg xmlns="http://www.w3.org/2000/svg" width="480" height="270"><rect width="480" height="270" fill="#6c8155"/></svg>'))
  def rcmd(route):
   st['calls']+=1;i=int(parse_qs(urlparse(route.request.url).query)['fresh_idx'][0])
   route.fulfill(status=200,headers=CORS,body=json.dumps({'code':0,'data':{'item':items(i)}}))
  def play(route):
   st['play']+=1;m=st['playscript'].pop(0) if st['playscript'] else 'ok'
   if m=='gone':return route.fulfill(status=200,headers=CORS,body=json.dumps({'code':-404,'message':'啥都木有'}))
   if m=='abort':return route.abort('connectionreset')
   if m=='412':return route.fulfill(status=412,headers=CORS,body='')
   route.fulfill(status=200,headers=CORS,body=json.dumps({'code':0,'data':{'durl':[{'url':'https://upos-sz-mirror08c.bilivideo.com/clip.mp4'}]}}))
  def shot(route):st['shots']+=1;route.fulfill(status=200,headers=CORS,body=json.dumps({'code':0,'data':{'image':['//i0.hdslb.com/bfs/videoshot/x.jpg'],'img_x_len':10,'img_y_len':10,'index':list(range(101))}}))
  def pagelist(route):st['pagelist']+=1;route.fulfill(status=200,headers=CORS,body=json.dumps({'code':0,'data':[{'cid':1,'dimension':{'width':1920,'height':1080,'rotate':0}}]}))
  ctx.route('https://api.bilibili.com/x/web-interface/wbi/index/top/feed/rcmd*',rcmd)
  ctx.route('https://api.bilibili.com/x/player/wbi/playurl*',play)
  ctx.route('https://api.bilibili.com/x/player/videoshot*',shot)
  ctx.route('https://api.bilibili.com/x/player/pagelist*',pagelist)
  ctx.route('https://upos-sz-mirror08c.bilivideo.com/**',lambda r:r.fulfill(status=200,content_type='video/mp4',body=(ROOT/'tests/fixtures/video.mp4').read_bytes()))
  page=ctx.new_page();errors=[];page.on('pageerror',lambda e:errors.append(str(e)))
  page.goto('https://www.bilibili.com/')
  page.add_script_tag(content=(ROOT/'tests/browser-shim.js').read_text())
  for f in ['ui-kit.js','home-core.js','filter-core.js','feed-core.js','adaptive-core.js']:page.add_script_tag(content=(src/f).read_text())
  page.evaluate("s=>chromeMock.storage.sync.set(s)",{'homeInfinite':True,'homeModeChosen':True,'homeInfiniteSize':size,'homeInfiniteThreads':threads,'homePreview':preview})
  page.evaluate("code=>new Function('chrome',code)(window.chromeMock)",(src/'home-infinite.js').read_text())
  page.evaluate("code=>new Function('chrome','crypto',code)(window.chromeMock,{randomUUID:()=> 'fixture-tab-recycle-1234'})",(src/'home-enhancer.js').read_text())
  page.wait_for_function(f"{FEED}?.querySelectorAll('.btr-batch').length>=1",timeout=15000)
  return ctx,page,st,errors
 def newest(page):return page.evaluate("Math.max(1,...[...document.querySelectorAll('#btr-flow-feed .btr-batch')].map(s=>+s.dataset.batch))")
 def load_to(page,n,limit=240):
  t=time.time()
  while newest(page)<n:
   assert time.time()-t<limit,(newest(page),n)
   page.evaluate("scrollTo(0,document.documentElement.scrollHeight)");page.wait_for_timeout(120)
 def hrefs(page,n):return page.evaluate(f"[...document.querySelectorAll('#btr-flow-feed .btr-batch[data-batch=\"{n}\"] a.bili-video-card__image--link')].map(a=>a.getAttribute('href')||a.dataset.btrHref)")
 def parked(page,n):return page.evaluate(f"document.querySelector('#btr-flow-feed .btr-batch[data-batch=\"{n}\"]')?.classList.contains('btr-parked')")
 def shape(page):return page.evaluate("""(()=>{const s=[...document.querySelectorAll('#btr-flow-feed .btr-batch')],pk=s.filter(x=>x.classList.contains('btr-parked'));
  return {n:s.length,parked:pk.length,empty:pk.every(x=>!x.childElementCount&&parseFloat(x.style.height)>100),cards:document.querySelectorAll('#btr-flow-feed .btr-grid>.feed-card').length,
   tops:Object.fromEntries(s.map(x=>[x.dataset.batch,Math.round(x.getBoundingClientRect().top+scrollY)]))}})()""")
 def menu(page,card,item):
  page.evaluate(f"{card}.scrollIntoView({{block:'center'}})");page.evaluate(SETTLE)  # (a scroll closes the menu, so scroll first)
  page.evaluate(f"{card}.querySelector('.bili-video-card__info--no-interest').click()");page.wait_for_timeout(250)
  mb=page.locator('#btr-flow-feed > .btr-menu button',has_text=item).bounding_box();page.mouse.click(mb['x']+mb['width']/2,mb['y']+mb['height']/2);page.wait_for_timeout(300)
 def press(page,sel):
  b=page.locator(sel).first.bounding_box();page.mouse.click(b['x']+b['width']/2,b['y']+b['height']/2)

 # ---------- 1. far batches give up their cards; nothing moves ----------
 ctx,page,st,errors=open_page()
 page.wait_for_function(f"{FEED}.querySelectorAll('.btr-batch').length>=2",timeout=15000)
 first=hrefs(page,2);assert len(first)==10 and len(set(first))==10,len(first)
 assert sum(DUP in h for i in range(2,newest(page)+1) for h in hrefs(page,i))==1
 load_to(page,28);page.evaluate(SETTLE)
 a=shape(page)
 assert a['parked']>=5 and a['empty'] and a['cards']<=15*(a['n']-a['parked']) and a['cards']<=250,a
 assert parked(page,2) and page.evaluate(f"{FEED}.querySelector('.btr-batch[data-batch=\"2\"]').getAttribute('data-batch')")=='2'
 assert page.evaluate(f"{SIDE}===null")
 ok(f"stream sections: {a['parked']} offscreen placeholders, {a['cards']} live cards, no batch counter")
 # Several replies can now finish between two scroll events. Sample at
 # least 24 reverse movements even when the last request ran far ahead.
 worst=0;steps=0
 distance = page.evaluate('scrollY') - 600
 assert distance > 5000, distance
 step = min(500, distance // 24)
 while page.evaluate('scrollY')>600:
  assert steps < 100, 'upward scroll stopped making progress'
  d=page.evaluate(STEP,-step);steps+=1
  if d is not None:worst=max(worst,d)
 page.evaluate("scrollTo(0,0)");page.evaluate(SETTLE);page.wait_for_function(f"!{FEED}.querySelector('.btr-batch[data-batch=\"2\"]').classList.contains('btr-parked')",timeout=3000)
 b=shape(page)
 drift=max(abs(b['tops'][k]-a['tops'][k]) for k in a['tops'])
 assert worst<=1.5 and drift<=2 and steps>20,(worst,drift,steps)
 assert hrefs(page,2)==first and b['parked']>=5 and not parked(page,2) and not parked(page,3),b
 assert page.evaluate(f"[...{FEED}.querySelectorAll('.btr-batch[data-batch=\"2\"] .feed-card')].every(n=>getComputedStyle(n).opacity==='1')")
 ok(f'scrolling back up {steps} steps: batches are rendered again before they come into view, the same cards in the same order; the page never jumps (worst {worst:.1f}px) and no batch changed place ({drift}px)')

 # ---------- 2. 不感兴趣 / 撤销 survive the round trip ----------
 card=lambda i:f"{FEED}.querySelectorAll('.btr-batch[data-batch=\"2\"] .btr-grid>.feed-card')[{i}]"
 bvid=lambda i:page.evaluate(f"{card(i)}.querySelector('.bili-video-card').dataset.bvid")
 gone=bvid(3);menu(page,card(3),'不感兴趣');press(page,'#btr-flow-feed .btr-gone-card button:has-text("知道了")')
 page.wait_for_function(f"!{FEED}.querySelector('.btr-gone-card')",timeout=2000);page.wait_for_timeout(500)
 kept=bvid(6);menu(page,card(6),'不感兴趣');press(page,'#btr-flow-feed .btr-gone-card .undo');page.wait_for_timeout(500)
 assert bvid(6)==kept and page.evaluate(f"!{FEED}.querySelector('.btr-gone-card')")
 waiting=bvid(9);menu(page,card(9),'不感兴趣');assert page.evaluate(f"!!{FEED}.querySelector('.btr-gone-card')")  # left open: no answer yet
 page.mouse.move(5,5)
 load_to(page,newest(page)+1);page.wait_for_function(f"{FEED}.querySelector('.btr-batch[data-batch=\"2\"]').classList.contains('btr-parked')",timeout=8000)
 dis=page.evaluate("fixtureStorage.all.local.flowDislikes");assert gone in dis and waiting in dis and kept not in dis,dis
 page.evaluate("scrollTo(0,0)");page.wait_for_function(f"!{FEED}.querySelector('.btr-batch[data-batch=\"2\"]').classList.contains('btr-parked')",timeout=3000);page.evaluate(SETTLE)
 # A discarded undo leaves room for one more card. A spare may itself still be on the wire.
 page.wait_for_function(f"{FEED}.querySelectorAll('.btr-batch[data-batch=\"2\"] .feed-card').length===10",timeout=3500)
 now=hrefs(page,2)
 assert len(now)==len(set(now))==len(first) and not any(gone in h or waiting in h for h in now) and any(kept in h for h in now),now
 assert page.evaluate(f"!{FEED}.querySelector('.btr-gone-card')")
 everywhere=page.evaluate(f"[...{FEED}.querySelectorAll('a.bili-video-card__image--link')].map(a=>a.getAttribute('href'))");assert len(everywhere)==len(set(everywhere))
 ok('a card hidden with 不感兴趣 stays gone after its batch was emptied and rendered again (also one whose 撤销 offer was still open); a card brought back with 撤销 stays; the original rows are whole and nothing repeats')

 # ---------- 3. rules changed meanwhile apply when a batch comes back ----------
 page.evaluate("chromeMock.storage.sync.set({filterKeywords:['视频 7']})");page.wait_for_timeout(600)
 assert parked(page,9)
 page.evaluate(f"{FEED}.querySelector('.btr-batch[data-batch=\"9\"]').scrollIntoView({{block:'start'}})");page.wait_for_function(f"!{FEED}.querySelector('.btr-batch[data-batch=\"9\"]').classList.contains('btr-parked')",timeout=3000);page.evaluate(SETTLE)
 titles=page.evaluate(f"[...{FEED}.querySelectorAll('.btr-batch .bili-video-card__info--tit')].map(n=>n.textContent)")
 assert titles and not any('视频 7' in t for t in titles),[t for t in titles if '视频 7' in t]
 assert page.evaluate(f"Math.abs({FEED}.querySelector('.btr-batch[data-batch=\"9\"]').getBoundingClientRect().top)")<3
 page.evaluate("chromeMock.storage.sync.set({filterKeywords:[]})");page.wait_for_timeout(300)
 ok('a keyword added while batches were emptied: they come back without the blocked videos, and the batch scrolled to stays at the top of the screen')

 # ---------- 4. exact row continuity across recycling boundaries ----------
 page.evaluate(f"{FEED}.querySelector('.btr-batch[data-batch=\"5\"]').scrollIntoView({{block:'start'}})");page.evaluate(SETTLE)
 assert page.evaluate(f"{SIDE}===null && !{FEED}.querySelector('.btr-divider')")
 gaps=page.evaluate(f"""(()=>{{const s=[...{FEED}.querySelectorAll('.btr-batch:not(.btr-parked) .btr-grid')].filter(g=>g.children.length);
  return s.slice(1).map((g,i)=>Math.round(g.firstElementChild.getBoundingClientRect().top-s[i].lastElementChild.getBoundingClientRect().bottom-parseFloat(getComputedStyle(g).rowGap)));}})()""")
 assert len(gaps)>1 and max(map(abs,gaps))<=1,gaps
 ok('the gap between recycled sections equals the row gap, without pagination UI')

 # ---------- 5. cards carry no listeners ----------
 cdp=ctx.new_cdp_session(page)
 def listeners(c,expr):
  o=c.send('Runtime.evaluate',{'expression':expr})['result']['objectId']
  return c.send('DOMDebugger.getEventListeners',{'objectId':o,'depth':-1})['listeners']
 ls=listeners(cdp,f"{FEED}.querySelector('.btr-feed-list')")
 assert ls==[],sorted({l['type'] for l in ls})
 assert page.evaluate(f"{FEED}.querySelectorAll('.btr-grid>.feed-card').length")>=50
 ok('no event listener on any card, grid or batch: one set on the page serves them all')
 assert errors==[],errors;ctx.close()

 # ---------- 6. hover preview: nothing asked for in passing, clip released, failures asked again ----------
 ctx,page,st,errors=open_page()
 page.wait_for_function(f"{FEED}.querySelectorAll('.btr-batch').length>=2",timeout=15000)
 page.evaluate(f"{FEED}.querySelector('.btr-batch').scrollIntoView({{block:'start'}})");page.wait_for_timeout(900)
 link=lambda i:page.locator('#btr-flow-feed .btr-batch .bili-video-card__image--link').nth(i)
 boxes=[link(i).bounding_box() for i in range(5)]
 for b in boxes:page.mouse.move(b['x']+b['width']/2,b['y']+b['height']/2);page.wait_for_timeout(50)
 page.mouse.move(5,5);page.wait_for_timeout(700)
 assert st['play']==0 and st['pagelist']==0 and st['shots']==0 and page.evaluate(f"!{FEED}.querySelector('.btr-inline')")
 ok('sweeping the pointer across a row of five covers asks B 站 for nothing')
 video=f"{FEED}.querySelector('.btr-inline video')"
 link(0).hover();page.wait_for_function(f"!!{video}?.src.includes('bilivideo.com')",timeout=5000)
 assert st['play']==1 and st['pagelist']==0
 page.evaluate(f"window.clip={video};0")
 page.mouse.move(5,5);page.wait_for_function(f"!{FEED}.querySelector('.btr-inline')",timeout=3000)
 assert page.evaluate("[clip.isConnected,clip.getAttribute('src'),clip.networkState,clip.paused]")==[False,None,0,True]
 link(0).hover();page.wait_for_function(f"!!{video}?.src.includes('bilivideo.com')",timeout=5000);assert st['play']==1
 page.mouse.move(5,5);page.wait_for_function(f"!{FEED}.querySelector('.btr-inline')",timeout=3000)
 ok('resting on a cover asks once; leaving pauses the clip and unloads it (no src, network state empty, out of the page); the address is reused on the next hover')
 st['playscript']=['gone']
 link(1).hover();page.wait_for_timeout(900);assert st['play']==2 and page.evaluate(f"!{FEED}.querySelector('.btr-inline')")
 page.mouse.move(5,5);page.wait_for_timeout(200)
 link(1).hover();page.wait_for_function(f"!!{video}?.src.includes('bilivideo.com')",timeout=5000);assert st['play']==3
 page.mouse.move(5,5);page.wait_for_function(f"!{FEED}.querySelector('.btr-inline')",timeout=3000)
 ok('a failed answer is not remembered: the next hover on the same card asks again')
 st['playscript']=['abort']
 link(2).hover();t=time.time()
 while st['play']<4 and time.time()-t<3:page.wait_for_timeout(20)
 n=st['play'];assert n==4,n
 # The pause is 400–800 ms; the next cover's dwell ends ~150 ms after the failure, well inside it.
 page.mouse.move(5,5);link(3).hover();page.wait_for_timeout(230);assert st['play']==n,'a connection failure is followed by a short pause'
 page.mouse.move(5,5);page.wait_for_timeout(1000)
 link(3).hover();page.wait_for_function(f"!!{video}?.src.includes('bilivideo.com')",timeout=5000);assert st['play']==n+1
 page.mouse.move(5,5);page.wait_for_function(f"!{FEED}.querySelector('.btr-inline')",timeout=3000)
 st['playscript']=['412'];calls=st['calls']
 link(4).hover();page.wait_for_function("fixtureStorage.all.local.flowAdaptive?.openUntil>Date.now()",timeout=4000);page.mouse.move(5,5);n=st['play']
 link(0).hover();page.wait_for_timeout(700);assert page.evaluate(f"!!{video}"),'an address already known still plays'
 page.mouse.move(5,5);page.wait_for_timeout(250)
 link(2).hover();page.wait_for_timeout(700);assert st['play']==n and page.evaluate(f"!{FEED}.querySelector('.btr-inline')")
 page.mouse.move(5,5);page.evaluate("scrollTo(0,document.documentElement.scrollHeight)");page.wait_for_timeout(1500);assert st['calls']==calls,(st['calls'],calls)
 ok('previews go through the feed\'s controller: a connection failure pauses them briefly, HTTP 412 on a preview stops previews and the feed alike until the cooldown is over')
 assert errors==[],errors;ctx.close()

 # ---------- 7. past 40 batches the oldest are forgotten ----------
 ctx,page,st,errors=open_page(size=12,threads=1)
 load_to(page,36)
 worst=0;steps=0;t=time.time()
 while newest(page)<67:
  assert time.time()-t<240
  d=page.evaluate(STEP,400)
  if d is None:page.wait_for_timeout(150)
  else:worst=max(worst,d);steps+=1
 page.evaluate(SETTLE)
 o=page.evaluate(f"""(()=>{{const l={FEED}.querySelector('.btr-feed-list'),o=l.querySelector('.btr-older'),s=[...l.querySelectorAll('.btr-batch')];
  return {{first:l.firstElementChild===o,text:o?.textContent||'',n:s.length,min:Math.min(...s.map(x=>+x.dataset.batch)),counter:!!{SIDE},dup:[...l.querySelectorAll('a')].filter(a=>(a.getAttribute('href')||'').includes('{DUP}')).length,
   color:o&&getComputedStyle(o).color,cards:l.querySelectorAll('.feed-card').length}}}})()""")
 assert o['first'] and o['text']=='更早的推荐已收起' and not o['counter'],o
 gone=o['min']-2;assert gone>=3 and o['n']<=42 and o['n']==newest(page)-o['min']+1 and o['dup']==0,o
 assert worst<=1.5 and steps>=10,(worst,steps)
 ok(f"past 40 batches the oldest {gone} are dropped for good and a note says so; {o['n']} batches (of {newest(page)}) and {o['cards']} cards remain; the page did not jump while they went (worst {worst:.1f}px over {steps} steps); a video seen in a dropped batch is still not shown again")
 page.evaluate("scrollTo(0,0)");page.evaluate(SETTLE);page.wait_for_function(f"!{FEED}.querySelector('.btr-batch').classList.contains('btr-parked')",timeout=3000)
 top=page.evaluate(f"(()=>{{const o={FEED}.querySelector('.btr-older'),r=o.getBoundingClientRect(),s={FEED}.querySelector('.btr-batch');return [r.top>0&&r.bottom<innerHeight,o.nextElementSibling===s,s.querySelectorAll('.feed-card').length,!!{SIDE},document.querySelectorAll('.recommended-container_floor-aside .feed-card:not([data-btr-empty])').length>=10]}})()")
 assert top[0] and top[1] and top[2]>0 and top[2]%5==0 and top[2]==page.evaluate(f"{FEED}.querySelector('.btr-batch').__btrRec.size") and not top[3] and top[4],top
 light=page.evaluate(f"getComputedStyle({FEED}.querySelector('.btr-older')).color")
 page.evaluate("document.documentElement.classList.add('bili_dark');document.documentElement.style.background='#17181a';chromeMock.storage.sync.set({homeTheme:'dark'})");page.wait_for_timeout(500)
 dark=page.evaluate(f"getComputedStyle({FEED}.querySelector('.btr-older')).color")
 numbers['older_note_colors']={'light':light,'dark':dark}
 ok('back at the top: the first batch, then the note, then the oldest batch still kept (rendered again)')
 assert errors==[],errors;ctx.close()

 # ---------- 8. what 30 batches cost ----------
 def measure(src=None):
  ctx,page,st,errors=open_page(src)
  load_to(page,31)
  page.evaluate("scrollTo(0,document.documentElement.scrollHeight-6*innerHeight)")
  last=-1
  while True:
   page.wait_for_timeout(1600);n=newest(page)
   if n==last:break
   last=n
  cdp=ctx.new_cdp_session(page);cdp.send('Performance.enable')
  def metrics():
   return {m['name']:m['value'] for m in cdp.send('Performance.getMetrics')['metrics']}
  for _ in range(3):cdp.send('HeapProfiler.collectGarbage');page.wait_for_timeout(200)
  m0=metrics()
  out={'batches':n-1,'elements':page.evaluate("document.querySelectorAll('*').length"),'feed_cards':page.evaluate(f"{FEED}.querySelectorAll('.feed-card').length"),'images':page.evaluate(f"{FEED}.querySelectorAll('img').length"),
   'nodes':int(m0['Nodes']),'js_listeners':int(m0['JSEventListeners']),'heap_mb':round(m0['JSHeapUsedSize']/1048576,1)}
  card=cdp.send('Runtime.evaluate',{'expression':f"{FEED}.querySelector('.btr-grid>.feed-card')"})['result']['objectId']
  out['listeners_per_card']=len(cdp.send('DOMDebugger.getEventListeners',{'objectId':card,'depth':-1})['listeners'])
  # One full restyle + layout of the page (what a theme switch or a resize costs).
  out['restyle_ms']=round(statistics.median(page.evaluate("(()=>{const m=document.querySelector('main'),r=[];for(let i=0;i<7;i++){const t=performance.now();m.style.fontSize=(14+i/100)+'px';m.offsetHeight;r.push(performance.now()-t);}m.style.fontSize='';return r})()")),2)
  # 150 frames up, 150 frames down, 80px each: main-thread time per frame from the browser's own counters.
  run="async dy=>{const d=[];let last=performance.now();for(let i=0;i<150;i++){await new Promise(r=>requestAnimationFrame(r));const now=performance.now();d.push(now-last);last=now;scrollBy(0,dy);}return d}"
  a=metrics();frames=page.evaluate(run,-80)+page.evaluate(run,80);b=metrics()
  per=lambda k:round((b[k]-a[k])*1000/len(frames),3)
  frames.sort()
  out.update({'scroll_task_ms_per_frame':per('TaskDuration'),'scroll_script_ms_per_frame':per('ScriptDuration'),'scroll_layout_ms_per_frame':per('LayoutDuration'),'scroll_style_ms_per_frame':per('RecalcStyleDuration'),
   'frame_p95_ms':round(frames[int(len(frames)*.95)],1),'frame_max_ms':round(frames[-1],1),'frames_over_25ms':sum(f>25 for f in frames)})
  assert errors==[],errors;ctx.close()
  return out
 now=measure();numbers['now']=now;print('NOW     ',json.dumps(now,ensure_ascii=False),flush=True)
 if BASE:
  before=measure(BASE);numbers['baseline']=before;print('BASELINE',json.dumps(before,ensure_ascii=False),flush=True)
 assert now['feed_cards']<=275 and now['listeners_per_card']==0 and now['js_listeners']<=400 and now['elements']<=16000,now
 ok(f"30 recyclable sections: {now['feed_cards']} cards and {now['elements']} elements in the page, {now['js_listeners']} listeners in all, {now['scroll_task_ms_per_frame']} ms of main-thread work per scrolled frame")
 browser.close()
json.dump({'results':results,'numbers':numbers},open(ROOT/'tests/browser-recycle-results.json','w'),ensure_ascii=False,indent=1)
print('TOTAL',len(results))
