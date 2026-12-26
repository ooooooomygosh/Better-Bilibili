"""Installed MV3 tests for navigation and B 站 request orchestration (WP-2): speculate.js (the homepage's prefetch of
the URL a card click opens, document rules elsewhere, the prerender on a press (on by default), the click aimed at the
prerendered URL, the hold after a back/forward cache restore, hover preconnect from the CDN scoreboard), nav-gate.js (the one network hook
chain __BTR_NET__, the prerender activation gate, __BTR_ACTIVE__, comments early) and comment-location.js's narrowed
observers; and what loads when (WP-4): hydration-signal.js's synchronous mark and need.js loading the AI panel.
Fresh profile, headless, routed fixtures; every host that is not routed resolves nowhere, so a prefetch Chrome makes
on its own (it bypasses request routing) never reaches the network. Chrome's own view of the rules comes from the
DevTools Preload domain. A prerendered document is stood in for by an init script that makes
document.prerendering true until the test fires prerenderingchange (DevTools-attached tabs cannot prerender).
"""
import base64, json, os, pathlib, re, struct, tempfile
from playwright.sync_api import sync_playwright

ROOT = pathlib.Path(__file__).resolve().parents[1]
results = []
def ok(name):
    results.append({'test': name, 'passed': True}); print('PASS', name, flush=True)

HOME = '''<!doctype html><html><head><meta charset="utf-8"><title>home</title></head><body style="margin:0">
<a id="same" href="https://www.bilibili.com/video/BV1aa411c7mD/?spm_id_from=333.1007" style="display:block;width:320px;height:90px">同页打开</a>
<a id="list" href="/list/watchlater?bvid=BV1cc411c7mD" style="display:block;width:320px;height:90px">稍后再看列表</a>
<a id="blank" href="//www.bilibili.com/video/BV1bb411c7mD/" target="_blank" style="display:block;width:320px;height:90px">新标签</a>
<a id="act" data-btr-act href="/video/BV1dd411c7mD/" style="display:block;width:320px;height:90px">按钮</a>
<a id="other" href="/v/popular/all" style="display:block;width:320px;height:90px">热门</a>
<a id="card" href="/video/BV1ff411c7mD/" style="display:block;width:320px;height:90px"><span id="cardtitle" style="display:block;height:40px">卡片</span><button class="bili-watch-later" id="wl" style="display:block;width:200px;height:40px">稍后再看</button></a>
<a id="blanklist" href="/list/ml123" target="_blank" style="display:block;width:320px;height:60px">收藏夹（新标签）</a>
<div class="feed-card" data-spmid="333.1007" data-mod="tianma.1-1-1" data-idx="click"><a id="tian" href="/video/BV1gg411c7mD/?trackid=web_pegasus_0.t1" style="display:block;width:320px;height:60px">天马卡片</a></div>
<script>
// B 站's homepage script: while the click is dispatched it appends spm_id_from=<spmid>.<mod>.<idx> to a card's link
// (data-rewrite-idx stands in for an idx that changed since the press). Every other click stays on this page.
document.addEventListener('click',e=>{
  const a=e.target.closest('a'),m=a&&a.closest('[data-spmid]');
  if(!m)return e.preventDefault();
  const u=new URL(a.href);u.searchParams.append('spm_id_from',[m.dataset.spmid,m.dataset.mod,m.dataset.rewriteIdx||m.dataset.idx].join('.'));a.href=u.href;
});
</script>
</body></html>'''

# A homepage feed as B 站 draws it: cards whose links lack the slash B 站 301s to (/video/BV…?trackid=…), the batch's
# lead marked by 场记 (data-btr-hero, the third card), one card below the fold, and B 站's click-time spm rewrite.
CARDS = '''<!doctype html><html><head><meta charset="utf-8"><title>feed</title></head><body style="margin:0">
''' + ''.join(f'''<div class="bili-video-card"{' data-btr-hero' if n == 3 else ''} data-spmid="333.1007" data-mod="tianma.1-{n}-{n}" data-idx="click" style="{'margin-top:2400px;' if n == 6 else ''}height:90px">
<a id="c{n}" href="/video/BV1h{n}411c7mD?trackid=t" style="display:block;width:300px;height:80px">卡片 {n}</a></div>''' for n in range(1, 7)) + '''
<script>
document.addEventListener('click',e=>{
  const a=e.target.closest('a'),m=a&&a.closest('[data-spmid]');
  if(!m)return e.preventDefault();
  const u=new URL(a.href);u.searchParams.append('spm_id_from',[m.dataset.spmid,m.dataset.mod,m.dataset.idx].join('.'));a.href=u.href;
});
</script>
</body></html>'''
card_url = lambda n: f'https://www.bilibili.com/video/BV1h{n}411c7mD/?trackid=t&spm_id_from=333.1007.tianma.1-{n}-{n}.click'

WAV = b'RIFF' + struct.pack('<I', 36 + 16000) + b'WAVEfmt ' + struct.pack('<IHHIIHH', 16, 1, 1, 8000, 8000, 1, 8) + b'data' + struct.pack('<I', 16000) + b'\x80' * 16000
WAV_URL = 'data:audio/wav;base64,' + base64.b64encode(WAV).decode()

# A video page as B 站 serves it: a server-rendered #app that hydrates (sets __vue__), the player's <video>, and the
# comment section far below the fold. <bili-comments> behaves like B 站's: lazyLoad is true, initLazyLoad() runs in
# the first update after connect and, while lazyLoad is true, waits on lazyLoadDP (resolved by an
# IntersectionObserver on the element, which ignores a deferred that is gone) before it asks for the replies.
# move=1: B 站's router. A click on #rel pushes the next video's URL and ~1.2 s later reloads the same <bili-comments>
# for it (reload(): the old deferred is rejected, a new lazy wait starts); Back reloads for the first video ~0.6 s
# later, and meanwhile the half-built page is so short that the comment section passes through the viewport.
VIDEO = '''<!doctype html><html><head><meta charset="utf-8"><title>video</title>
<style>body{margin:0}#commentapp{margin-top:3200px;min-height:400px}__CV__</style></head><body>
<div id="app" data-server-rendered="true"><video id="v" width="320" height="180"></video>
<a id="rel" href="/video/BV1ee411c7mD/" style="display:block;width:300px;height:80px">接下来播放</a>
<div class="video-toolbar-container" style="height:40px"></div></div>
<div id="away" style="height:200px"></div>
<div id="commentapp"></div>
<script>
const q=new URLSearchParams(location.search),num=(k,d)=>q.has(k)?Number(q.get(k)):d;
window.__replyAt=0;window.__ssr=performance.now();
class BiliComments extends HTMLElement{
  constructor(){super();this.lazyLoad=true;this.oid='1';}
  connectedCallback(){queueMicrotask(()=>this.load().catch(()=>{}));}
  async initLazyLoad(){
    if(!this.lazyLoad)return;
    let r,j;const dp=this.lazyLoadDP={promise:new Promise((x,y)=>{r=x;j=y;}),resolve:()=>r(),reject:()=>j(new Error('unload'))};
    const io=new IntersectionObserver(es=>{if(es.some(e=>e.isIntersecting)){if(!this.lazyLoadDP)return;this.lazyLoadDP.resolve();this.lazyLoadDP=null;io.disconnect();}});io.observe(this);
    await dp.promise;
  }
  async load(){
    await this.initLazyLoad();
    window.__replyAt=performance.now();(window.__oids=window.__oids||[]).push(this.oid+' '+location.pathname);
    await fetch('https://api.bilibili.com/x/v2/reply/wbi/main?oid='+this.oid+'&type=1&mode=3');
    (this.shadowRoot||this.attachShadow({mode:'open'})).innerHTML='<bili-comment-thread-renderer>'+this.oid+'</bili-comment-thread-renderer>';
  }
  reload(oid){
    if(this.lazyLoadDP){this.lazyLoadDP.reject();this.lazyLoadDP=null;}
    if(this.shadowRoot)this.shadowRoot.innerHTML='';
    this.oid=oid;this.lazyLoad=true;return this.load().catch(()=>{});
  }
}
customElements.define('bili-comments',BiliComments);
const v=document.getElementById('v');
if(q.has('inplace'))document.getElementById('rel').addEventListener('click',e=>{e.preventDefault();history.pushState({},'',e.currentTarget.href);});
if(q.has('move')){
  const cm=()=>document.querySelector('bili-comments'),app=document.getElementById('commentapp');
  let next=0;
  document.getElementById('rel').addEventListener('click',e=>{e.preventDefault();history.pushState({},'',e.currentTarget.href);
    v.src='';v.load();if(num('bframe',1))setTimeout(()=>{v.src='__WAV__';},300);next=setTimeout(()=>cm().reload('2'),1200);});
  addEventListener('popstate',()=>{clearTimeout(next);app.style.marginTop='0px';setTimeout(()=>{app.style.marginTop='';},150);
    v.src='';v.load();setTimeout(()=>{v.src='__WAV__';},300);setTimeout(()=>cm().reload('1'),600);});
}
if(num('frame',1)){v.src='__WAV__';}
setTimeout(()=>{document.getElementById('app').__vue__={};window.__hydratedAt=performance.now();},num('hyd',300));
setTimeout(()=>{document.getElementById('commentapp').append(document.createElement('bili-comments'));},num('mount',200));
</script></body></html>'''.replace('__WAV__', WAV_URL)

# Telemetry the page sends while it loads: beacon, fetch, XHR, pixel, and one request that is not held.
TELEMETRY = '''<!doctype html><html><head><meta charset="utf-8"><title>t</title></head><body><script>
navigator.sendBeacon('https://data.bilibili.com/log/web?n=1','a');
window.__beaconAnswer=navigator.sendBeacon('https://data.bilibili.com/v2/log/web?n=2','b');
fetch('https://api.bilibili.com/x/click-interface/click/web/h5',{method:'POST',body:'aid=1'});
const x=new XMLHttpRequest();x.open('POST','https://api.bilibili.com/x/v2/history/report');x.send('progress=0');
new Image().src='https://data.bilibili.com/log/web?pixel=3';
fetch('https://api.bilibili.com/x/click-interface/web/heartbeat',{method:'POST',body:'played=0'});
fetch('https://api.bilibili.com/x/web-interface/nav');
</script></body></html>'''

# Comments for the badge test: 40 action bars, 120px apart, inside <bili-comments>'s shadow root.
BADGES = '''<!doctype html><html><head><meta charset="utf-8"><title>c</title></head><body style="margin:0">
<div class="reply-item" id="legacy"><div class="reply-info"><span class="t">今天</span></div></div>
<div id="commentapp" style="margin-top:200px"><bili-comments></bili-comments></div>
<script>
const legacy=document.getElementById('legacy');legacy.__vue__={$props:{reply:{reply_control:{location:'IP属地：上海'}}}};
// Vue patches the same .reply-item with the next reply's data (sort, page change): new props, new text.
window.patchLegacy=()=>{legacy.__vue__.$props.reply={reply_control:{location:'IP属地：北京'}};legacy.querySelector('.t').firstChild.data='昨天';};
window.legacyBadge=()=>legacy.querySelector('.btr-comment-location')?.textContent||'';
class Actions extends HTMLElement{get data(){return this.d;}set data(x){this.d=x;this.update();}
 update(){if(!this.shadowRoot)this.attachShadow({mode:'open'}).innerHTML='<div id="pubdate">今天</div>';}}
customElements.define('bili-comment-action-buttons-renderer',Actions);
const root=document.querySelector('bili-comments').attachShadow({mode:'open'});
window.mount=()=>{for(let i=0;i<40;i++){const a=document.createElement('bili-comment-action-buttons-renderer');a.style.cssText='display:block;height:120px';root.append(a);a.data={reply_control:{location:'IP属地：上海'}};}};
window.badged=()=>[...root.querySelectorAll('bili-comment-action-buttons-renderer')].map(a=>!!a.shadowRoot?.querySelector('.btr-comment-location'));
</script></body></html>'''

# Stand-in prerender + a log of the order in which sends reach the browser (installed before nav-gate.js, so the
# functions nav-gate wraps are these spies).
FAKE_PRERENDER = r'''(()=>{if(!/[?&]pre=1/.test(location.search))return;let pre=true;
Object.defineProperty(Document.prototype,'prerendering',{configurable:true,get(){return pre;}});
window.__activate=()=>{pre=false;document.dispatchEvent(new Event('prerenderingchange'));};
const calls=window.__calls=[];const f=window.fetch;window.fetch=function(i){calls.push('fetch '+(i.url||i));return f.apply(this,arguments);};
const send=XMLHttpRequest.prototype.send,open=XMLHttpRequest.prototype.open;
XMLHttpRequest.prototype.open=function(m,u){this.__u=u;return open.apply(this,arguments);};
XMLHttpRequest.prototype.send=function(){calls.push('xhr '+this.__u);return send.apply(this,arguments);};
const b=Navigator.prototype.sendBeacon;Navigator.prototype.sendBeacon=function(u){calls.push('beacon '+u);return b.apply(this,arguments);};
const d=Object.getOwnPropertyDescriptor(HTMLImageElement.prototype,'src');
Object.defineProperty(HTMLImageElement.prototype,'src',{...d,set(v){calls.push('img '+v);d.set.call(this,v);}});})()'''

# Counts the BiliThrottle frames between a page's fetch() call and the browser's fetch.
STACK_SPY = r'''(()=>{if(!/[?&]stack=1/.test(location.search))return;const f=window.fetch;window.__stacks=[];
window.fetch=function(i){if(String(i.url||i).includes('/stack-probe'))window.__stacks.push(new Error().stack);return f.apply(this,arguments);};})()'''

with sync_playwright() as p, tempfile.TemporaryDirectory() as profile:
    exe = os.environ.get('CHROMIUM_PATH') or None
    EXT = ROOT
    ctx = p.chromium.launch_persistent_context(profile, executable_path=exe, channel=None if exe else 'chromium', headless=True,
        args=[f'--disable-extensions-except={EXT}', f'--load-extension={EXT}', '--autoplay-policy=no-user-gesture-required',
              '--host-resolver-rules=MAP * ~NOTFOUND'], viewport={'width': 1280, 'height': 900})
    sw = ctx.service_workers[0] if ctx.service_workers else ctx.wait_for_event('serviceworker')
    base = {'enabled': False, 'sbEnabled': False, 'statsEnabled': False, 'focusEnabled': False, 'quickFab': False, 'homeModeChosen': True,
            'slateEnabled': False, 'aiEnabled': False, 'commentLocation': True}
    sw.evaluate('s=>chrome.storage.sync.set(s)', base)
    def cfg(**kw): sw.evaluate('s=>chrome.storage.sync.set(s)', kw)
    seen = []
    def route(r):
        url, kind = r.request.url, r.request.resource_type
        seen.append((url, kind))
        if kind == 'document':
            if '/video/' in url or '/list/' in url:
                body = TELEMETRY if 'tele=1' in url else VIDEO.replace('__CV__', '#commentapp{content-visibility:auto;contain-intrinsic-size:auto 1600px}' if 'cv=1' in url else '')
                # cmcv=<ms>: the 场记 mark that <bili-comments>' thread list is contained (slate-watch.js sets it once it has
                # adopted its sheet), arriving that long after the start.
                m = re.search(r'[?&]cmcv=(\d+)', url)
                if m: body = body.replace('</body>', f"<script>setTimeout(()=>document.documentElement.setAttribute('data-btr-sl-cmcv',''),{m.group(1)})</script></body>", 1)
            elif '/badges' in url: body = BADGES
            elif 'cards=1' in url: body = CARDS
            else: body = HOME
            return r.fulfill(content_type='text/html; charset=utf-8', body=body)
        r.fulfill(content_type='application/json', body='{"code":0,"data":{}}')
    ctx.route('https://**/*', route)
    ctx.add_init_script(FAKE_PRERENDER)
    ctx.add_init_script(STACK_SPY)
    errors = []
    def open_(url, preload=None):
        page = ctx.new_page(); page.on('pageerror', lambda e: errors.append(str(e)))
        if preload is not None:
            cdp = ctx.new_cdp_session(page)
            cdp.on('Preload.preloadingAttemptSourcesUpdated', lambda e: preload.__setitem__('sources', sorted(x['key']['url'] for x in e['preloadingAttemptSources'])))
            cdp.on('Preload.prefetchStatusUpdated', lambda e: preload.setdefault('prefetch', []).append(e['key']['url']))
            cdp.on('Preload.ruleSetUpdated', lambda e: preload.setdefault('errors', []).append(e['ruleSet'].get('errorType')) if e['ruleSet'].get('errorType') else None)
            cdp.send('Preload.enable'); preload['cdp'] = cdp
        page.goto(url); return page
    rules = lambda page: page.evaluate("[...document.querySelectorAll('script[type=speculationrules]')].map(s=>s.id)")
    eager = lambda page: page.evaluate("JSON.parse(document.getElementById('btr-speculation-prefetch')?.textContent||'null')?.prefetch[0].eagerness||''")
    record = lambda page: page.evaluate("JSON.parse(sessionStorage.getItem('btr-spec')||'{}')")
    replies = lambda: [u for u, _ in seen if '/x/v2/reply/' in u]

    # Chrome can inject separate manifest groups in a different order. A localized path must
    # be recognized before the homepage script chooses whether to start.
    page = open_('https://www.bilibili.com/zh-Hans')
    page.wait_for_function("document.documentElement.hasAttribute('data-btr-home-clean')", timeout=3000)
    page.close()
    ok('installed extension recognizes a localized homepage at document start')

    # ---------- prefetch ----------
    pre = {}
    cfg(speculatePrerender=False)
    page = open_('https://www.bilibili.com/', pre)
    page.wait_for_timeout(600)
    assert rules(page) == [], rules(page)  # nothing until a card is hovered
    for a in ['#blank', '#act', '#other', '#same']: page.hover(a); page.wait_for_timeout(450)
    assert not pre.get('errors'), pre
    assert pre.get('sources') == ['https://www.bilibili.com/video/BV1aa411c7mD/?spm_id_from=333.1007'], pre
    assert pre.get('prefetch') and set(pre['prefetch']) == {'https://www.bilibili.com/video/BV1aa411c7mD/?spm_id_from=333.1007'}, pre
    assert not [u for u, k in seen if 'BV1aa' in u], seen  # Chrome's prefetch bypasses page routing; never a document load
    tian = 'https://www.bilibili.com/video/BV1gg411c7mD/?trackid=web_pegasus_0.t1&spm_id_from=333.1007.tianma.1-1-1.click'
    page.hover('#list'); page.wait_for_timeout(450); page.hover('#tian'); page.wait_for_timeout(15)
    assert 'BV1gg' not in json.dumps(pre.get('sources')), pre  # 60 ms of hover first (a pointer crossing starts nothing)
    page.wait_for_timeout(350)
    assert pre.get('sources') == ['https://www.bilibili.com/list/watchlater?bvid=BV1cc411c7mD', tian], pre  # the last two
    assert eager(page) == 'immediate'
    ok('首页：悬停 60 ms 后预取 B 站点击时真正打开的地址（链接加上卡片的 spm_id_from），只留最近两个；新标签、我们的按钮、非视频链接不预取；Chrome 接受规则')
    # A button inside the card's link (稍后再看): pointer straight onto it and press; the link is marked meanwhile.
    page.hover('#wl'); page.wait_for_timeout(100)
    assert page.evaluate("document.getElementById('card').hasAttribute('data-btr-nospec')")
    page.mouse.down(); page.mouse.up(); page.wait_for_timeout(450)
    assert 'https://www.bilibili.com/video/BV1ff411c7mD/' not in pre.get('prefetch', []), pre
    page.hover('#cardtitle'); page.wait_for_timeout(450)
    assert not page.evaluate("document.getElementById('card').hasAttribute('data-btr-nospec')")
    assert 'https://www.bilibili.com/video/BV1ff411c7mD/' in pre.get('prefetch', []), pre
    page.close()
    ok('卡片链接里的按钮（稍后再看 / 不感兴趣 / 我们的按钮）：指针在按钮上时链接带标记、规则排除它，直接按下按钮不预取；回到卡片本身照常预取')

    cfg(slateEnabled=True, slateSameTab=True)
    pre = {}
    page = open_('https://www.bilibili.com/', pre); page.wait_for_timeout(600)
    blank_video = 'https://www.bilibili.com/video/BV1bb411c7mD/'
    for a in ['#blanklist', '#blank']: page.hover(a); page.wait_for_timeout(450)
    assert pre.get('sources') == [blank_video], pre
    page.close()
    cfg(slateSameTab=False)
    pre = {}
    page = open_('https://www.bilibili.com/', pre); page.wait_for_timeout(600)
    page.hover('#blank'); page.wait_for_timeout(450)
    assert not pre.get('sources'), pre
    page.close(); cfg(slateEnabled=False, slateSameTab=True)
    ok('场记首页「在当前标签页打开视频」时新标签的 /video/ 链接也预取（slate-boot 会在本页打开）；/list/ 新标签链接仍排除；关掉后恢复排除')

    page = ctx.new_page(); cdp = ctx.new_cdp_session(page); cdp.send('Emulation.setDataSaverOverride', {'dataSaverEnabled': True})
    page.goto('https://www.bilibili.com/'); page.wait_for_timeout(900); page.hover('#same'); page.wait_for_timeout(450)
    assert page.evaluate('navigator.connection.saveData') is True and rules(page) == [], rules(page)
    page.close()
    ok('省流量（Save-Data）时不插入任何 speculation rules')

    page = open_('https://www.bilibili.com/video/BV1xx411c7mD/?frame=1')
    page.wait_for_function("!!document.getElementById('btr-speculation-prefetch')")
    page.evaluate("document.getElementById('v').loop=true;document.getElementById('v').play()")
    page.wait_for_function("!document.getElementById('btr-speculation-prefetch')")
    page.evaluate("document.getElementById('v').pause()")
    page.wait_for_function("!!document.getElementById('btr-speculation-prefetch')")
    page.close()
    ok('视频页：暂停时有预取规则，播放时撤下（不和播放抢带宽），暂停后放回')

    page = open_('https://www.bilibili.com/video/BV1xx411c7mD/?frame=0')
    page.wait_for_function("!!document.getElementById('btr-speculation-prefetch')")
    assert eager(page) == 'conservative', eager(page)
    page.click('#rel'); page.wait_for_url('**/BV1ee411c7mD/'); page.wait_for_function("!!document.getElementById('btr-speculation-prefetch')")
    assert record(page).get('watchNav') == 'full' and eager(page) == 'moderate', (record(page), eager(page))
    page.goto('https://www.bilibili.com/video/BV1xx411c7mD/?frame=0&inplace=1'); page.wait_for_function("!!document.getElementById('btr-speculation-prefetch')")
    assert eager(page) == 'moderate'
    page.click('#rel'); page.wait_for_function("!document.getElementById('btr-speculation-prefetch')")
    assert page.url.endswith('/BV1ee411c7mD/') and record(page).get('watchNav') == 'inplace'
    page.goto('https://www.bilibili.com/video/BV1xx411c7mD/?frame=0'); page.wait_for_timeout(800)
    assert rules(page) == [], rules(page)
    page.close()
    ok('视频页：没见过点击效果前只在按下时预取；点视频链接确实换了新页面后改为悬停预取；见到 B 站原地切换（预取的页面用不上）后本标签不再预取')

    # ---------- prerender (off by default) and hover preconnect ----------
    # okAt 1 = "now" when the board is written; at 0: the board's own timestamp is long past (the kernel moves it only
    # with the thread level), which must not matter.
    board = json.dumps({'v': 1, 'at': 0, 'level': 8, 'hosts': [{'h': 'evil.example.com', 'bps': 1e9, 'okAt': 1},
        {'h': 'upos-sz-mirrorcos.bilivideo.com', 'bps': 9e6, 'okAt': 1, 'failAt': 0}, {'h': 'upos-sz-mirrorhw.bilivideo.com', 'bps': 8e6, 'okAt': 1, 'failAt': 2},
        {'h': 'upos-sz-mirrorali.bilivideo.com', 'bps': 7e6, 'okAt': 1}, {'h': 'z.bilivideo.com', 'bps': 1}]}, separators=(',', ':'))
    page = open_('https://www.bilibili.com/'); page.wait_for_timeout(600)
    page.evaluate("b=>{const o=JSON.parse(b),t=Date.now();for(const h of o.hosts){if(h.okAt)h.okAt=t;if(h.failAt)h.failAt=t+1;}localStorage.setItem('BTR.cdnScore',JSON.stringify(o));}", board)
    page.hover('#other'); page.hover('#same'); page.wait_for_timeout(500); page.mouse.down(); page.mouse.up(); page.wait_for_timeout(200)
    pc = page.evaluate("[...document.querySelectorAll('link[rel=preconnect]')].map(l=>l.href+' '+l.crossOrigin)")
    assert pc == ['https://upos-sz-mirrorcos.bilivideo.com/ anonymous', 'https://upos-sz-mirrorali.bilivideo.com/ anonymous'], pc
    assert 'btr-speculation-prerender' not in rules(page), rules(page)
    page.hover('#list'); page.wait_for_timeout(500)
    assert page.evaluate("document.querySelectorAll('link[rel=preconnect]').length") == 2
    page.close()
    ok('悬停视频链接：按内核的 CDN 记分板（C2）预连前两名健康的 B 站镜像（只认 upos 镜像域名、看各节点 24 小时内的成功），每页一次；关掉预渲染后按下也不预渲染')

    sw.evaluate("chrome.storage.sync.remove('speculatePrerender')")  # the default: on
    page = open_('https://www.bilibili.com/'); page.wait_for_timeout(600)
    page.hover('#same'); page.wait_for_timeout(450)
    # JY-2: a 200 ms hover starts it (a tab with no record yet), so the page is ready when the click lands.
    want = {'prerender': [{'source': 'list', 'urls': ['https://www.bilibili.com/video/BV1aa411c7mD/?spm_id_from=333.1007'], 'eagerness': 'immediate'}]}
    pr = page.evaluate("JSON.parse(document.getElementById('btr-speculation-prerender')?.textContent||'null')")
    assert pr == want, pr
    assert record(page)['pendingHow'] == 'dwell', record(page)
    page.mouse.down()  # the press on the same card keeps it
    pr = page.evaluate("JSON.parse(document.getElementById('btr-speculation-prerender')?.textContent||'null')")
    assert pr == want and record(page)['started'] == 1 and record(page)['pendingHow'] == 'press', (pr, record(page))
    page.mouse.up()
    page.hover('#list'); page.mouse.down(); page.mouse.up(); page.wait_for_timeout(100)
    assert 'watchlater' in page.evaluate("document.getElementById('btr-speculation-prerender').textContent")  # a press replaces it at once
    page.hover('#blank'); page.mouse.down(); page.mouse.up()
    major = page.evaluate("Number((navigator.userAgentData?.brands||[]).find(b=>/Chromium|Google Chrome/.test(b.brand))?.version||0)")
    t = page.evaluate("JSON.parse(document.getElementById('btr-speculation-prerender').textContent).prerender[0]")
    assert (t.get('target_hint') == '_blank' and t['urls'] == ['https://www.bilibili.com/video/BV1bb411c7mD/']) if major >= 138 else 'watchlater' in t['urls'][0], (major, t)
    st = record(page)
    assert st['started'] == 3 and st['misses'] == 2 and st['pending'] is True and st['pendingBlank'] is (major >= 138) and len(st['hovers']) >= 1 and 'url' not in json.dumps(st), st
    page.hover('#same'); page.mouse.down(); page.mouse.up()
    st = page.evaluate("JSON.parse(sessionStorage.getItem('btr-spec'))")
    if major >= 138: assert st['off'] is True and 'btr-speculation-prerender' not in rules(page), st
    else: assert st['misses'] == 2 and 'BV1aa' in page.evaluate("document.getElementById('btr-speculation-prerender').textContent"), st
    page.close()
    ok('预渲染（默认开）：悬停约 200 ms 或按下时开始；同一时间一个，按下另一张卡立刻换过去；新标签链接要 Chrome 138 的 target_hint；连续三次按下的都没被打开就本会话停用')

    # A tab whose hovers rarely became clicks (under 30% of five or more) waits for a 1 s hover.
    page = open_('https://www.bilibili.com/'); page.wait_for_timeout(600)
    page.evaluate("sessionStorage.setItem('btr-spec', JSON.stringify({hovers: [1, 0, 0, 0, 0, 0]}))")
    page.hover('#same'); page.wait_for_timeout(500)
    assert 'btr-speculation-prerender' not in rules(page), rules(page)
    page.wait_for_timeout(700)
    assert 'btr-speculation-prerender' in rules(page), rules(page)
    page.close()
    ok('预渲染：悬停多、点开少的标签页要停够 1 秒才开始')

    page = open_('https://www.bilibili.com/'); page.wait_for_timeout(600)
    page.evaluate("document.getElementById('same').dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,composed:true,button:0,pointerType:'touch'}))")
    assert 'btr-speculation-prerender' not in rules(page)
    page.hover('#same'); page.mouse.down(); page.mouse.up()
    assert rules(page) == ['btr-speculation-prefetch', 'btr-speculation-prerender'], rules(page)
    page.evaluate("dispatchEvent(new PageTransitionEvent('pagehide',{persisted:true}))")
    assert rules(page) == [], rules(page)
    page.evaluate("dispatchEvent(new PageTransitionEvent('pageshow',{persisted:true}))")
    # Chrome still counts the pointer as on the card just opened: pointer events without movement start nothing.
    page.evaluate("for(const t of ['pointerover','pointermove'])document.getElementById('list').dispatchEvent(new PointerEvent(t,{bubbles:true,composed:true,pointerType:'mouse'}))")
    page.wait_for_timeout(450)
    assert rules(page) == [], rules(page)
    page.mouse.move(5, 5); page.hover('#list'); page.wait_for_timeout(450)
    assert rules(page) == ['btr-speculation-prefetch'] and 'watchlater' in page.evaluate("document.getElementById('btr-speculation-prefetch').textContent"), rules(page)
    page.close()
    ok('预渲染：手指 / 笔按下（多半是滚动）不启动；页面进往返缓存时撤下全部规则，回来后鼠标真的动了才重新预取')

    # The click lands on the prerendered URL: predicted from the card's spm, and aimed at it when B 站's rewrite differs.
    seen.clear()
    page = open_('https://www.bilibili.com/'); page.wait_for_timeout(600)
    page.evaluate("document.querySelector('.feed-card').dataset.rewriteIdx='other'")
    page.hover('#tian'); page.wait_for_timeout(450); page.mouse.down()
    pr = page.evaluate("JSON.parse(document.getElementById('btr-speculation-prerender')?.textContent||'null')")
    assert pr and pr['prerender'][0]['urls'] == [tian], pr
    with page.expect_navigation(): page.mouse.up()
    docs = [u for u, k in seen if k == 'document' and 'BV1gg' in u]
    assert docs == [tian] and page.url == tian, (docs, page.url)
    page.close()
    ok('首页卡片：预渲染的是 B 站点击时会打开的地址；点击时 B 站改出的地址若只差 spm_id_from，就让这次点击打开预渲染的那个地址')

    # JY2-3: the cards in view are prefetched once the page is still (the lead first, two at most, none below the
    # fold); a hover makes the ones that may still be loading give way. R2-7: the click opens the served (slash) form.
    pre = {}
    page = open_('https://www.bilibili.com/?cards=1', pre); page.wait_for_timeout(1300)
    lst = page.evaluate("JSON.parse(document.getElementById('btr-speculation-prefetch')?.textContent||'null')?.prefetch[0].urls")
    assert lst == [card_url(3), card_url(1)], lst
    assert not pre.get('errors'), pre
    page.hover('#c5'); page.wait_for_timeout(120)
    lst = page.evaluate("JSON.parse(document.getElementById('btr-speculation-prefetch')?.textContent||'null')?.prefetch[0].urls")
    assert lst == [card_url(5)], lst
    # T1: the copies were drawn with the old theme. A switch drops them (prerender too) and the list comes back in a
    # later task, a new element, so Chrome fetches it again; the same value written again changes nothing.
    page.wait_for_timeout(300)
    assert rules(page) == ['btr-speculation-prefetch', 'btr-speculation-prerender'], rules(page)
    page.evaluate("window.__oldRule=document.getElementById('btr-speculation-prefetch');document.cookie='theme_style=dark; path=/'")
    page.wait_for_timeout(300)
    lst = page.evaluate("JSON.parse(document.getElementById('btr-speculation-prefetch')?.textContent||'null')?.prefetch[0].urls")
    assert rules(page) == ['btr-speculation-prefetch'] and lst == [card_url(5)] and page.evaluate("document.getElementById('btr-speculation-prefetch')!==__oldRule"), (rules(page), lst)
    assert record(page)['pending'] is False, record(page)
    page.evaluate("window.__oldRule=document.getElementById('btr-speculation-prefetch');document.cookie='theme_style=dark; path=/'")
    page.wait_for_timeout(300)
    assert page.evaluate("document.getElementById('btr-speculation-prefetch')===__oldRule")
    page.evaluate("document.cookie='theme_style=; path=/; max-age=0'")
    page.close()
    cfg(speculatePrerender=False)
    seen.clear()
    page = open_('https://www.bilibili.com/?cards=1'); page.wait_for_timeout(1300)
    assert rules(page) == [], rules(page)  # the cards in view only with 「在后台先打开视频页」 on
    with page.expect_navigation(): page.click('#c2', delay=20)
    docs = [u for u, k in seen if k == 'document' and 'BV1h2' in u]
    assert docs == [card_url(2)] and page.url == card_url(2), (docs, page.url)
    page.close()
    sw.evaluate("chrome.storage.sync.remove('speculatePrerender')")
    ok('首页：页面静下来后预取眼前的卡片（主卡优先，最多两张，折叠线以下不取，仅在「在后台先打开视频页」开着时）；悬停时还可能在加载的让路；点击打开 B 站实际提供的带斜杠地址，不走 301；B 站换深浅色（theme_style）时撤下预取和预渲染、下一个任务重取，同值重写不动')

    if major >= 138:
        page = open_('https://www.bilibili.com/'); page.wait_for_timeout(600)
        page.hover('#blank'); page.mouse.down(); page.mouse.up()
        assert record(page)['pendingBlank'] is True and 'btr-speculation-prerender' in rules(page)
        other = ctx.new_page(); other.goto('https://www.bilibili.com/')
        # What speculate.js does in the new tab when the prerendered page is shown there (its storage is its own).
        other.evaluate("localStorage.setItem('btr-spec-hit',String(Date.now()));localStorage.removeItem('btr-spec-hit')")
        page.wait_for_function("JSON.parse(sessionStorage.getItem('btr-spec')).activated===1")
        st = record(page)
        assert st['pending'] is False and st['misses'] == 0 and 'btr-speculation-prerender' not in rules(page), st
        other.close(); page.close()
        note = ''
    else:
        note = '（Chrome < 138，无 target_hint，未覆盖）'
    ok('新标签里打开的预渲染：新标签告诉来源标签（localStorage 一闪而过的条目 + storage 事件），来源标签记一次命中，不算未命中' + note)

    page = open_('https://www.bilibili.com/video/BV1xx411c7mD/?frame=1'); page.wait_for_function("!!document.getElementById('btr-speculation-prefetch')")
    page.evaluate("sessionStorage.setItem('btr-spec',JSON.stringify({hovers:[1,1,1,1,1]}))")
    page.hover('#rel'); page.wait_for_timeout(500); page.mouse.down(); page.mouse.up(); page.wait_for_timeout(200)
    assert 'btr-speculation-prerender' not in rules(page)  # B 站 switches videos in place here: never prerender
    page.close()
    page = open_('https://www.bilibili.com/'); page.wait_for_timeout(600)
    page.evaluate("sessionStorage.setItem('btr-spec',JSON.stringify({hovers:[1,1,1,1,1]}))")
    page.hover('#same'); page.wait_for_timeout(500)
    assert 'btr-speculation-prerender' in rules(page)
    page.hover('#other'); page.wait_for_timeout(10300)
    assert 'btr-speculation-prerender' not in rules(page)
    page.close()
    ok('预渲染：只在首页（视频页 B 站原地换视频，用不上）；悬停转化率够高时悬停 200 ms 启动，10 秒内没按下就撤掉')
    cfg(speculatePrerender=False)

    # ---------- the activation gate ----------
    seen.clear()
    page = open_('https://www.bilibili.com/video/BV1xx411c7mD/?tele=1&pre=1'); page.wait_for_timeout(700)
    assert page.evaluate('[document.prerendering, __BTR_ACTIVE__.prerendering, window.__beaconAnswer]') == [True, True, True]
    sent = [u for u, _ in seen if 'bilibili.com/x/' in u or 'data.bilibili.com' in u]
    assert sent == ['https://api.bilibili.com/x/web-interface/nav'], sent
    assert page.evaluate('__calls') == ['fetch https://api.bilibili.com/x/web-interface/nav'], page.evaluate('__calls')
    page.evaluate("window.__order=[];__BTR_ACTIVE__.whenActive(()=>__order.push(__calls.length))")
    page.evaluate('__activate()'); page.wait_for_timeout(600)
    calls = page.evaluate('__calls')
    assert calls == ['fetch https://api.bilibili.com/x/web-interface/nav', 'beacon https://data.bilibili.com/log/web?n=1', 'beacon https://data.bilibili.com/v2/log/web?n=2',
        'fetch https://api.bilibili.com/x/click-interface/click/web/h5', 'xhr https://api.bilibili.com/x/v2/history/report', 'img https://data.bilibili.com/log/web?pixel=3',
        'fetch https://api.bilibili.com/x/click-interface/web/heartbeat'], calls
    assert page.evaluate('[__BTR_ACTIVE__.prerendering, __order]') == [False, [7]]
    got = {u for u, _ in seen}
    for u in ['https://data.bilibili.com/log/web?n=1', 'https://api.bilibili.com/x/click-interface/click/web/h5', 'https://api.bilibili.com/x/v2/history/report',
              'https://data.bilibili.com/log/web?pixel=3', 'https://api.bilibili.com/x/click-interface/web/heartbeat']: assert u in got, (u, seen)
    page.close()
    ok('预渲染中：观看 / 历史 / 心跳 / 日志请求（fetch、XHR、sendBeacon、像素图）全部扣住，sendBeacon 照样答 true；其它请求照常；激活时按原顺序发出，之后 whenActive 回调')
    seen.clear()
    page = open_('https://www.bilibili.com/video/BV1xx411c7mD/?tele=1&pre=1'); page.wait_for_timeout(700); page.close()
    held = [u for u, _ in seen if 'click-interface' in u or 'history' in u or 'data.bilibili.com' in u]
    assert held == [], held
    ok('没被打开的预渲染页一个观看 / 历史 / 日志请求都不发')

    # ---------- one hook chain ----------
    page = open_('https://www.bilibili.com/'); page.wait_for_function("!!window.__BTR_NET__")
    names = "[fetch, XMLHttpRequest.prototype.open, XMLHttpRequest.prototype.send, navigator.sendBeacon].map(f=>Function.prototype.toString.call(f))"
    native = page.evaluate(names)
    assert page.evaluate("fetch===window.__BTR_NET__.nativeFetch||Object.getOwnPropertyNames(fetch).length===2")  # no wrapper yet: the browser's own (length, name)
    # (a bare function result would be called by evaluate: keep the expression's value a number)
    page.evaluate("window.__unhook=__BTR_NET__.use({name:'probe',match:r=>r.url.includes('/stack-probe'),after:(r,res)=>{window.__after=(window.__after||0)+1;}}), 0")
    after = page.evaluate(names)
    assert after == native and all('[native code]' in s for s in after), after
    assert page.evaluate("[fetch.name, fetch.length, String(fetch), Function.prototype.toString.toString(), XMLHttpRequest.prototype.send.name, navigator.sendBeacon.length, Object.getOwnPropertyDescriptor(Navigator.prototype,'sendBeacon').enumerable]") == \
        ['fetch', 1, 'function fetch() { [native code] }', 'function toString() { [native code] }', 'send', 1, True]
    page.evaluate("fetch('/stack-probe').then(()=>0)"); page.wait_for_function('window.__after===1')
    page.close()
    page = open_('https://www.bilibili.com/?stack=1'); page.wait_for_function("!!window.__BTR_NET__")
    page.evaluate("__BTR_NET__.use({name:'probe',match:r=>r.url.includes('/stack-probe')}), 0")
    page.evaluate("fetch('/stack-probe').then(()=>0)"); page.wait_for_function('window.__stacks.length===1')
    stack = page.evaluate('__stacks[0]')
    assert stack.count('nav-gate.js') == 1, stack
    page.close()
    ok('__BTR_NET__：有 hook 才装一层包装；fetch / XHR open·send / sendBeacon 的 name、length、toString 与原生一致；匹配的请求 after 拿到响应')
    hook_src = (ROOT / 'src/page-hook.js').read_text()
    page = open_('https://www.bilibili.com/video/BV1xx411c7mD/?stack=1&frame=0'); page.wait_for_timeout(600)
    page.evaluate("fetch('https://www.bilibili.com/stack-probe').catch(()=>0)"); page.wait_for_function('window.__stacks.length===1')
    stack = page.evaluate('__stacks[0]')
    assert stack.count('nav-gate.js') <= 1, stack
    if '__BTR_NET__' in hook_src:
        assert stack.count('page-hook.js') == 0 and stack.count('nav-gate.js') == 1, stack
        note = '：内核经 __BTR_NET__ 注册，没有第二层包装'
    else:
        note = '（内核尚未迁到 __BTR_NET__：只检查 nav-gate 自己最多一层）'
    page.close()
    ok('视频页：fetch 调用栈里 nav-gate 只有一层' + note)

    # ---------- comments early ----------
    def comments_case(query, mode, expect, wait=5200):
        seen.clear()
        if mode is not None: cfg(commentsEarly=mode)
        page = open_('https://www.bilibili.com/video/BV1xx411c7mD/?' + query)
        page.wait_for_timeout(wait)
        r = replies()
        state = page.evaluate("({reply:__replyAt, hyd:window.__hydratedAt||0, thread:!!document.querySelector('bili-comments')?.shadowRoot?.querySelector('bili-comment-thread-renderer'), y:scrollY})")
        assert state['y'] == 0
        assert bool(r) == expect, (query, mode, r, state)
        page.close(); return state
    comments_case('frame=1', None, False)
    ok('默认（commentsEarly 开）但评论区还没有 content-visibility:auto（WP-6 未上）：不提前加载')
    s = comments_case('frame=1&cmcv=3000', True, True, 5200)
    assert s['thread'] and s['reply'] >= 2900, s
    ok('场记：评论列表在 bili-comments 内部收纳（html[data-btr-sl-cmcv]），标记晚于触发时机才到时，等到它再放行')
    s = comments_case('frame=1&cv=1', True, True, 3000)
    assert s['thread'] and s['reply'] - s['hyd'] < 1500, s
    ok('评论区有 content-visibility:auto 时：首帧 + 水合后空闲时放行 B 站自己的懒加载，不滚动也拿到第一楼（由组件自己发评论请求）')
    s = comments_case('frame=1&mount=1500', 'force', True, 3500)
    assert s['thread'], s
    ok('组件晚于触发时机才挂上：在它开始懒加载前设 lazyLoad=false，同样提前加载')
    seen.clear(); page = open_('https://www.bilibili.com/video/BV1xx411c7mD/?frame=0'); page.wait_for_timeout(2500)
    assert not replies(); page.wait_for_timeout(2600); assert replies(), seen
    page.close()
    ok('没有首帧（不自动播放）时 4 秒后照样提前加载，之前不动')
    comments_case('frame=1&cv=1', False, False, 4600)
    ok('关闭 commentsEarly：保持 B 站原来的懒加载')
    # Moves between videos without a reload (F4): the new video's comments load early once B 站 reloads the element
    # for it; Back drops the deferred still waiting for the video left behind, then loads the first video's again.
    cfg(commentsEarly=True)
    # bframe=0: the next video has no first frame yet, so its release waits for the 4 s fallback and Back finds its
    # deferred still waiting.
    for back_at, bframe, label in ((4000, 1, '停留到评论加载完'), (2500, 0, '新视频的评论还在等就返回')):
        page = open_(f'https://www.bilibili.com/video/BV1xx411c7mD/?frame=1&cmcv=0&move=1&bframe={bframe}')
        page.wait_for_function('window.__oids && window.__oids.length === 1', timeout=6000)
        page.click('#rel'); page.mouse.move(5, 5)
        page.wait_for_timeout(back_at)
        on_b = page.evaluate('[...window.__oids]')
        page.go_back(); page.wait_for_timeout(4500)
        st = page.evaluate("({oids: window.__oids, path: location.pathname, thread: document.querySelector('bili-comments').shadowRoot?.textContent, y: scrollY})")
        assert st['y'] == 0 and st['path'] == '/video/BV1xx411c7mD/', st
        if bframe:
            assert on_b == ['1 /video/BV1xx411c7mD/', '2 /video/BV1ee411c7mD/'], on_b
        else:
            assert on_b == ['1 /video/BV1xx411c7mD/'], on_b
        assert [o for o in st['oids'] if o.startswith('2 ')] == on_b[1:], ('no request for the video left behind after Back', st)
        assert st['oids'][-1] == '1 /video/BV1xx411c7mD/' and st['thread'] == '1', st
        page.close()
        ok(f'同页切换视频（{label}）：新视频的评论在 B 站重载组件后提前加载；返回时丢掉还在等的旧视频请求，回到的视频再提前加载一次')
    cfg(commentsEarly='force')
    seen.clear(); page = ctx.new_page(); page.goto('about:blank')
    hidden = ctx.new_page(); hidden.goto('https://www.bilibili.com/video/BV1xx411c7mD/?frame=1')
    vis = hidden.evaluate('document.visibilityState')
    hidden.wait_for_timeout(2000)
    if vis == 'hidden':
        assert not replies(), seen
        note = '后台标签不加载'
    else:
        note = '（无头模式下标签都算可见，后台标签情形未覆盖）'
    hidden.close(); page.close(); cfg(commentsEarly=True)
    ok('只在可见标签里提前加载' + note)

    # ---------- WP-4: the synchronous hydration mark, need.js (the AI panel only when it is on) ----------
    page = open_('https://www.bilibili.com/video/BV1SVkHzwEPF/?hyd=99999&frame=0')
    page.wait_for_timeout(300)
    assert page.evaluate("document.documentElement.getAttribute('data-btr-hydrated')") is None
    assert page.evaluate("(()=>{const a=document.getElementById('app');a.__vue__=null;const before=document.documentElement.getAttribute('data-btr-hydrated');"
                         "const vm={};a.__vue__=vm;return [before,document.documentElement.getAttribute('data-btr-hydrated'),a.__vue__===vm,"
                         "!!Object.getOwnPropertyDescriptor(a,'__vue__').get,Object.getOwnPropertyDescriptor(a,'__vue_app__')===undefined]})()") == [None, 'vue2', True, False, True]
    page.close()
    ok('水合标记：B 站 Vue 写 #app.__vue__ 的同一个任务里就标上（先写 null 不算），之后访问器换回普通属性，没有轮询')
    loads = []
    def watched(url):
        page = ctx.new_page(); page.on('pageerror', lambda e: errors.append(str(e)))
        cdp = ctx.new_cdp_session(page); cdp.send('Network.enable')
        cdp.on('Network.requestWillBeSent', lambda e: loads.append(e['request']['url']) if e['request']['url'].startswith('chrome-extension://') else None)
        page.goto(url); return page
    ai_page = lambda query='': watched('https://www.bilibili.com/video/BV1SVkHzwEPF/?frame=0' + query)
    page = ai_page(); page.wait_for_timeout(1500)
    assert not page.query_selector('#btr-ai-entry') and not [u for u in loads if '/src/ai-' in u], loads
    page.close()
    cfg(aiEnabled=True)
    page = ai_page(); page.wait_for_selector('#btr-ai-entry', state='attached', timeout=5000)
    ai = sorted({u.split('/src/')[1] for u in loads if '/src/' in u})
    assert ai == ['ai-client.js', 'ai-core.js', 'ai-panel.js', 'feed-core.js', 'sidx.js'], loads
    static_id = sw.url.split('/')[2]
    # Requested by the session's dynamic id (Chrome maps it to the files internally, which DevTools logs as well).
    assert next(u for u in loads if u.endswith('/src/sidx.js')).split('/')[2] != static_id, (static_id, loads)
    cfg(aiEnabled=False); page.wait_for_function("!document.getElementById('btr-ai-entry')", timeout=3000)
    page.close(); loads.clear()
    page = ai_page(); page.wait_for_timeout(1200); assert not loads, loads
    cfg(aiEnabled=True); page.wait_for_selector('#btr-ai-entry', state='attached', timeout=5000); page.close(); cfg(aiEnabled=False)
    ok('AI 面板按需加载：AI 关着时视频页不注入 AI 面板和 ai-core 的代码；开着时页面以扩展内的动态地址导入（use_dynamic_url）并照常出现入口；在别处打开 AI，已开着的视频页随即加载')
    # The quick panel's body on a host other than www (web-accessible on *.bilibili.com), loaded only when the panel is
    # wanted; the in-page settings panel only where a player offers it.
    loads.clear()
    page = watched('https://search.bilibili.com/all?keyword=x'); page.wait_for_timeout(1500)
    assert page.evaluate('typeof window.__BTR_SETTINGS_PANEL__') == 'undefined'
    assert not [u for u in loads if 'quick-panel-body' in u], loads
    page.keyboard.press('Alt+t')
    page.wait_for_function("!!document.getElementById('btr-quick')?.shadowRoot?.querySelector('[role=switch]')", timeout=5000)
    # Once, by the session's dynamic id (DevTools also logs Chrome's internal fetch under the static id).
    assert len([u for u in loads if u.endswith('/src/quick-panel-body.js') and u.split('/')[2] != static_id]) == 1, loads
    page.close()
    page = ai_page(); page.wait_for_timeout(600)
    assert page.evaluate('typeof window.__BTR_SETTINGS_PANEL__') == 'object'
    page.close(); loads.clear()
    ok('快捷面板的主体按需加载：搜索页（www 以外的子域）按 Alt+T 时才以动态地址导入一次；页内「高级播放设置」面板只在播放页注入')

    # ---------- comment-location: narrower observers, badges near the viewport ----------
    page = open_('https://www.bilibili.com/opus/badges')
    page.wait_for_function("document.documentElement.getAttribute('data-btr-comment-location')==='on'")
    page.evaluate('mount()'); page.wait_for_timeout(600)
    b = page.evaluate('badged()')
    assert all(b[:10]) and not any(b[-15:]), b
    page.evaluate('scrollTo(0, document.body.scrollHeight)'); page.wait_for_timeout(500)
    b = page.evaluate('badged()')
    assert all(b[-15:]), b
    page.evaluate('scrollTo(0, 0)'); page.wait_for_function("legacyBadge().includes('上海')")
    page.evaluate('patchLegacy()'); page.wait_for_function("legacyBadge().includes('北京')", timeout=3000)
    page.close()
    ok('评论 IP 属地：只给视口附近（约一屏内）的评论画标签，滚到哪画到哪；旧版评论列表原地换内容时标签跟着换')

    assert not errors, errors
    ok('全程无未捕获异常')
    ctx.close()
(ROOT / 'tests/browser-nav-results.json').write_text(json.dumps({'environment': 'Unpacked MV3 in a fresh headless Chromium profile; routed fixtures (home links, a B站-like video page with a lazy <bili-comments>, a telemetry page); unrouted hosts resolve nowhere; prerendering stood in by an init script', 'results': results}, ensure_ascii=False, indent=2))
print('TOTAL', len(results))
