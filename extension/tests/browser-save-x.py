"""保存 on X in a real (headless, muted) Chromium: the button, its menu and the passive hook.

x.com answers a headless browser with 403, so the pages here are a fixture, served on the real addresses by
routing. It copies the skeleton of both front ends that are live: the older one (article[data-testid=tweet],
role=group, icons 18.75 px in a timeline and 22.5 px on a post's page, React's marks on every node, a
virtualised timeline) and the newer one (server-rendered, data-engagement-action, media ids only in posters and
inline scripts, React taking over later). People, posts and ids are invented. In the first part src/save-client.js is
replaced by a stub that writes what it was asked to do on <html>. The second part is the extension as it ships: X is
switched on through the worker, and a GIF is saved from a post and opened again.

BTR_SHOTS=<folder> keeps screenshots.
"""
import http.server, json, os, pathlib, re, shutil, ssl, subprocess, tempfile, threading, time
from playwright.sync_api import sync_playwright

ROOT = pathlib.Path(__file__).resolve().parents[1]
SHOTS = os.environ.get('BTR_SHOTS')
SCRIPTS = ['save-x-core.js', 'save-x-hook.js', 'save-x.js', 'save-client.js']
results = []
def ok(name, **extra):
    results.append({'name': name, **extra})
    print('ok', name, json.dumps(extra, ensure_ascii=False) if extra else '', flush=True)

# ---- posts ------------------------------------------------------------------------------------------------
def user(handle, name): return {'user_results': {'result': {'__typename': 'User', 'rest_id': '7', 'core': {'screen_name': handle, 'name': name}, 'legacy': {}}}}
def variant(vid, size, rate): return {'content_type': 'video/mp4', 'bitrate': rate, 'url': f'https://video.twimg.com/ext_tw_video/{vid}/pu/vid/avc1/{size}/f.mp4?tag=12'}
def video(vid, ms=12000): return {'type': 'video', 'id_str': vid, 'media_url_https': f'https://pbs.twimg.com/ext_tw_video_thumb/{vid}/pu/img/c.jpg', 'original_info': {'width': 1280, 'height': 720},
    'video_info': {'duration_millis': ms, 'variants': [variant(vid, '480x270', 256000), variant(vid, '1280x720', 2176000), variant(vid, '640x360', 832000)]}}
def gif(key): return {'type': 'animated_gif', 'id_str': '1', 'media_url_https': f'https://pbs.twimg.com/tweet_video_thumb/{key}.jpg', 'original_info': {'width': 498, 'height': 280},
    'video_info': {'variants': [{'bitrate': 0, 'content_type': 'video/mp4', 'url': f'https://video.twimg.com/tweet_video/{key}.mp4'}]}}
def photo(key, ext='jpg'): return {'type': 'photo', 'id_str': '1', 'media_url_https': f'https://pbs.twimg.com/media/{key}.{ext}', 'original_info': {'width': 1600, 'height': 900}}
def post(pid, media, words, handle='paper_boat', name='纸船', quote=None):
    p = {'__typename': 'Tweet', 'rest_id': pid, 'core': user(handle, name), 'legacy': {'id_str': pid, 'full_text': words, 'entities': {'media': media}}}
    if media: p['legacy']['extended_entities'] = {'media': media}
    if quote: p['quoted_status_result'] = {'result': quote}; p['legacy']['quoted_status_id_str'] = quote['rest_id']
    return p
POSTS = [
    post('1001', [gif('GifKnown_1')], '河面上的灯，一直在晃'),
    post('1002', [], '今天只写字，没有图'),
    post('1003', [video('501')], '十二秒的潮水'),
    post('1004', [photo('PhA'), photo('PhB', 'png'), photo('PhC')], '三张照片'),
    post('1005', [], '看看这个', quote=post('2001', [video('502', 90000)], '机器人学走路', 'tin_robot', 'Tin')),
    post('1006', [photo('PhD')], '一张照片'),
] + [post(str(1010 + i), [gif(f'Gif{i}')] if i % 2 else [], f'第 {i} 条') for i in range(24)]
# On the page but never in an answer: what the hook missed. Written into the page, so without their file URLs:
# the hook would find those in the inline script.
MISSED = [post('1901', [gif('GifMissed_1')], '钩子没读到的 GIF'), post('1902', [video('599')], '钩子没读到的视频')]
for p in MISSED: p['legacy']['extended_entities']['media'][0]['video_info']['variants'] = []
def timeline(posts): return {'data': {'home': {'home_timeline_urt': {'instructions': [{'type': 'TimelineAddEntries', 'entries': [{'entryId': f"tweet-{p['rest_id']}", 'content': {'itemContent': {'tweet_results': {'result': p}}}} for p in posts]}]}}}}

# ---- the older front end ----------------------------------------------------------------------------------
OLD = r'''<!doctype html><html><head><meta charset="utf-8"><title>X</title><style>
body{margin:0;font:15px/20px -apple-system,"PingFang SC",sans-serif;overflow-y:scroll}
.v{display:flex;flex-direction:column;align-items:stretch;position:relative;min-width:0;min-height:0;flex-shrink:0;box-sizing:border-box;margin:0;padding:0;border:0 solid black}
.row{flex-direction:row}.col{width:100%;max-width:600px;margin:0 auto}
article.v{padding:12px 16px;border-bottom:1px solid var(--line);cursor:pointer;outline-style:none}
button.v{background:none;font:inherit;cursor:pointer;color:inherit}
.bar{margin-top:12px;justify-content:space-between;max-width:600px}.f1{flex:1 1 0%}.start{justify-content:flex-start}
.act{min-height:20px;justify-content:center}.lab{display:flex;flex-direction:row;align-items:center;justify-content:flex-start;white-space:nowrap;line-height:20px;font-size:13px}
.ic{display:inline-flex;position:relative}.halo{position:absolute;inset:0;margin:-8px;border-radius:9999px;transition:background-color .2s}
button:hover .halo{background:rgba(29,155,240,.1)}button:hover .lab{color:rgb(29,155,240)!important}
.ic svg{height:1.25em;fill:none;stroke:currentcolor;stroke-width:2;display:inline-block;vertical-align:text-bottom;font-size:15px}
.big .ic svg{height:1.5em}.big .bar{height:48px;align-items:center;border-block:1px solid var(--line)}
.num{padding:0 4px}.pic{height:110px;border-radius:16px;overflow:hidden;background:#8894}.pic video,.pic img{width:100%;height:100%;object-fit:cover}
.quote{border:1px solid var(--line);border-radius:16px;padding:12px;margin-top:12px}
[aria-modal]{position:fixed;inset:0;display:flex;flex-direction:row;background:rgba(10,10,10,.95);z-index:9}
.left{flex:1;justify-content:space-between}.side{width:350px;background:var(--bg)}
</style></head><body><div id="react-root"></div><script>
const THEMES={light:['rgb(255, 255, 255)','rgb(15, 20, 25)','rgb(83, 100, 113)','rgb(239, 243, 244)'],dim:['rgb(21, 32, 43)','rgb(247, 249, 249)','rgb(139, 152, 165)','rgb(56, 68, 77)'],black:['rgb(0, 0, 0)','rgb(231, 233, 234)','rgb(113, 118, 123)','rgb(47, 51, 54)']};
let grey;
function theme(name){const t=THEMES[name];document.body.style.backgroundColor=t[0];document.body.style.color=t[1];grey=t[2];document.documentElement.style.setProperty('--line',t[3]);document.documentElement.style.setProperty('--bg',t[0]);
  for(const l of document.querySelectorAll('article .lab'))l.style.color=grey}
// Every node React creates carries its mark before it is in the document.
const mark=n=>{n['__reactFiber$k1']={};n['__reactProps$k1']={};return n};
function h(tag,attrs,...kids){const n=mark(document.createElement(tag));for(const[k,v]of Object.entries(attrs||{}))if(k==='style')n.style.cssText=v;else n.setAttribute(k,v);n.append(...kids);return n}
const D={reply:'M4 11a7 7 0 0 1 7-7h2a7 7 0 0 1 0 14l-5 3v-3a7 7 0 0 1-4-7z',retweet:'M4 15V8a2 2 0 0 1 2-2h8M20 9v7a2 2 0 0 1-2 2h-8',like:'M12 20C5 15 3 12 3 9a4.5 4.5 0 0 1 9-1 4.5 4.5 0 0 1 9 1c0 3-2 6-9 11z',views:'M5 21V11M9.7 21V3M14.3 21v-7M19 21V8.500',bookmark:'M5 21V4.500A1.500 1.500 0 0 1 6.500 3h11A1.500 1.500 0 0 1 19 4.500V21l-7-5z',share:'M12 16V4M7 9l5-5 5 5M4 15v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3'};
function svg(name){const s=document.createElementNS('http://www.w3.org/2000/svg','svg');s.setAttribute('viewBox','0 0 24 24');s.setAttribute('aria-hidden','true');s.innerHTML='<g><path d="'+D[name]+'"/></g>';return s}
function act(name,num,color){const lab=h('div',{dir:'ltr',class:'lab',style:'color:'+(color||grey)},h('div',{class:'ic'},h('div',{class:'halo'}),svg(name)));if(num)lab.append(h('div',{class:'num'},h('span',{},num)));
  const b=h('button',{role:'button',type:'button',class:'v act','aria-label':name},lab);if(name!=='share'&&name!=='views')b.setAttribute('data-testid',name);return b}
function bar(color){return h('div',{role:'group','aria-label':'12 replies, 345 reposts, 6789 likes',class:'v row bar'},h('div',{class:'v row f1 start'},act('reply','128',color)),h('div',{class:'v row f1 start'},act('retweet','1.2K',color)),h('div',{class:'v row f1 start'},act('like','34.5K',color)),
  h('div',{class:'v row f1 start'},act('views','1.2M',color)),h('div',{class:'v row start',style:'margin-right:8px'},act('bookmark','',color)),h('div',{class:'v',style:'display:inline-grid;justify-content:inherit;transform:rotate(0deg) scale(1) translate3d(0px,0px,0px)'},act('share','',color)))}
function media(m,href){
  if(m.type==='photo'){const u=m.media_url_https.replace(/\.(\w+)$/,'?format=$1&name=small');const p=h('div',{'data-testid':'tweetPhoto',class:'v pic'},h('img',{alt:'',draggable:'true',src:u}));return href?h('a',{href,role:'link',class:'v'},p):p}
  const v=m.type==='animated_gif'?h('video',{poster:m.media_url_https,src:m.media_url_https.replace('pbs','video').replace('_thumb','').replace('.jpg','.mp4'),muted:'',playsinline:''}):h('video',{poster:m.media_url_https,src:'blob:https://x.com/none',muted:'',playsinline:''});
  return h('div',{'data-testid':'tweetPhoto',class:'v pic'},h('div',{'data-testid':'videoPlayer',class:'v pic'},h('div',{'data-testid':'videoComponent',class:'v pic'},v)))}
function name(p,link){const u=p.core.user_results.result.core,time=h('time',{datetime:'2026-12-01T00:00:00.000Z'},'12月1日');return h('div',{'data-testid':'User-Name',class:'v row',style:'gap:6px'},h('b',{},u.name),h('span',{style:'color:'+grey},'@'+u.screen_name),link?h('a',{href:'/'+u.screen_name+'/status/'+p.rest_id,role:'link'},time):time)}
window.opened=0;
function article(p,big){const u=p.core.user_results.result.core,a=h('article',{'data-testid':'tweet',role:'article',tabindex:'0',class:'v'+(big?' big':'')},name(p,true),h('div',{'data-testid':'tweetText',class:'v'},p.legacy.full_text));
  a.append(h('img',{src:'https://pbs.twimg.com/profile_images/7/a_normal.jpg',alt:'',width:20,height:20}));
  for(const[i,m]of(p.legacy.extended_entities?.media||[]).entries())a.append(media(m,`/${u.screen_name}/status/${p.rest_id}/photo/${i+1}`));
  const q=p.quoted_status_result?.result;if(q)a.append(h('div',{role:'link',tabindex:'0',class:'v quote'},name(q,false),h('div',{'data-testid':'tweetText',class:'v'},q.legacy.full_text),...q.legacy.extended_entities.media.map(m=>media(m))));
  a.append(bar());a.addEventListener('click',()=>{window.opened++});a.addEventListener('keydown',e=>{if(e.key==='Enter')window.opened++});return a}
const root=document.getElementById('react-root'),params=new URLSearchParams(location.search);theme(params.get('theme')||'light');
// Virtualised like X's: a fixed-height box, and only the posts near the window are in the document.
function list(posts){const box=h('div',{class:'v col'});root.append(box);const H=480,live=new Map();box.style.height=posts.length*H+'px';
  const draw=()=>{const from=Math.max(0,Math.floor(scrollY/H)-1),to=Math.min(posts.length,from+Math.ceil(innerHeight/H)+3);
    for(const[i,n]of live)if(i<from||i>=to){n.remove();live.delete(i)}
    for(let i=from;i<to;i++)if(!live.has(i)){const c=h('div',{'data-testid':'cellInnerDiv',class:'v',style:`position:absolute;width:100%;transform:translateY(${i*H}px)`},article(posts[i]));live.set(i,c);box.append(c)}};
  addEventListener('scroll',draw,{passive:true});draw()}
function xhr(url){return new Promise(done=>{const x=new XMLHttpRequest();x.open('GET',url);x.onload=()=>done(x.responseText);x.send()})}
const photoAt=/\/status\/(\d+)\/(?:photo|video)\/(\d+)/.exec(location.pathname),one=/\/status\/(\d+)$/.exec(location.pathname);
(async()=>{
  if(photoAt||one){const id=(photoAt||one)[1],r=await fetch('/i/api/graphql/q1/TweetDetail?id='+id,{headers:{a:'b'}}),j=await r.json();window.answer=j;const p=j.data.home.home_timeline_urt.instructions[0].entries[0].content.itemContent.tweet_results.result;
    if(!photoAt){root.append(h('div',{class:'v col'},article(p,true)));return}
    const left=h('div',{class:'v left'},h('div',{'data-testid':'swipe-to-dismiss',class:'v',style:'height:300px'},...p.legacy.extended_entities.media.map(m=>h('img',{src:m.media_url_https.replace(/\.(\w+)$/,'?format=$1&name=large'),style:'width:200px;height:200px'}))),h('div',{class:'v',style:'width:600px;margin:12px auto'},bar('rgb(255, 255, 255)')));
    root.append(h('div',{role:'dialog','aria-modal':'true'},left,h('div',{class:'v side'},article(p,true))));return}
  const text=await xhr('/i/api/graphql/q0/HomeTimeline?v=1');window.answer=text;
  list([...JSON.parse(text).data.home.home_timeline_urt.instructions[0].entries.map(e=>e.content.itemContent.tweet_results.result),...MISSED]);
})();
</script></body></html>'''.replace('...MISSED', '...' + json.dumps(MISSED, ensure_ascii=False))

# ---- the newer front end: HTML from the server, React's marks 700 ms later --------------------------------
def new_row(): return '<div class="bar">' + ''.join(f'<div class="cell"><button type="button" data-engagement-action="{n}" aria-label="{n}"><svg viewBox="0 0 24 24"><path d="M4 12h16M12 4v16"/></svg>{c}</button></div>' for n, c in (('reply', '12'), ('retweet', '34'), ('like', '1.2K'), ('bookmark', ''), ('share', ''))) + '</div>'
def new_post(pid, poster, words, frame=''): return f'<article><a href="/tin_robot/status/{pid}">12月2日</a><p>{words}</p>' + (f'<div class="pic"><img alt="" src="{poster}"><div role="group"><button data-press-control type="button">播放</button><button type="button">声音</button></div></div>' if poster else '') + frame + new_row() + '</article>'
INLINE = 'self.__q=self.__q||[];self.__q.push(' + json.dumps(json.dumps({'x': post('3002', [video('701', 8000)], '新的页面', 'tin_robot', 'Tin')}, ensure_ascii=False)).replace('/', r'\u002F') + ')'
NEW = '''<!doctype html><html><head><meta charset="utf-8"><title>X</title><style>body{margin:0;font:15px/20px sans-serif;background:#fff}article{max-width:600px;margin:auto;padding:12px 16px;border-bottom:1px solid #eee}.bar{display:flex;margin-top:12px;color:rgb(83, 100, 113)}
.cell{flex:1 1 0;min-width:0}.cell:nth-child(n+4){flex:none;margin-left:8px}.cell button{all:unset;display:flex;align-items:center;gap:4px;height:20px;font-size:13px}.cell svg{width:18.75px;height:18.75px;fill:none;stroke:currentColor;stroke-width:2}.pic img{width:100%;height:160px;background:#8894}</style></head><body><main>''' \
    + new_post('3001', 'https://pbs.twimg.com/tweet_video_thumb/NewGif_1?format=jpg&amp;name=small', '新版的 GIF') + new_post('3002', 'https://pbs.twimg.com/ext_tw_video_thumb/701/pu/img/c?format=jpg&amp;name=small', '新版的视频') + new_post('3003', '', '只有字') \
    + new_post('3004', '', '引用', '<article data-slot="embedded-tweet-frame" data-href="/paper_boat/status/3999"><p>里面</p><div class="pic"><img alt="" src="https://pbs.twimg.com/media/InQuote?format=jpg&amp;name=small"></div></article>') \
    + '</main><script>' + INLINE + '</script><script>window.early=0;setTimeout(()=>{window.early=document.querySelectorAll("[btr-save-x]").length;for(const n of document.querySelectorAll("main, main *"))n["__reactFiber$z"]={}},700)</script></body></html>'

STUB = r'''(() => { const put = (k, v) => { document.documentElement.dataset[k] = JSON.stringify(v); }; const started = [];
globalThis.__BTR_SAVE__ = {
  start: async job => { started.push(job); put('started', started); return { ok: true, id: started.length }; },
  menu(anchor, items, { title } = {}) { document.getElementById('stub-menu')?.remove(); const box = document.createElement('div'); box.id = 'stub-menu'; box.style.cssText = 'position:fixed;left:8px;top:8px;z-index:99;background:#fff;color:#111;padding:8px;border:1px solid #ccc';
    put('menu', { title, items: items.map(i => ({ icon: i.icon, label: i.label, note: i.note || '', job: i.job || null, run: !!i.run })) });
    for (const i of items) { const b = document.createElement('button'); b.textContent = i.label + ' ' + (i.note || ''); b.style.display = 'block'; b.onclick = e => { e.stopPropagation(); box.remove(); if (i.run) i.run(); else if (i.job) globalThis.__BTR_SAVE__.start(i.job); }; box.append(b); }
    document.body.append(box); } }; })();'''

# ---- the extension, with its own registrations of these scripts replaced by ours ---------------------------
tmp = pathlib.Path(tempfile.mkdtemp(prefix='btr-save-x-'))
ext = tmp / 'ext'
shutil.copytree(ROOT, ext, ignore=shutil.ignore_patterns('tests', 'docs', '*.md'))
manifest = json.loads((ext / 'manifest.json').read_text())
kept = [c for c in manifest['content_scripts'] if not any(js.endswith(tuple(SCRIPTS)) for js in c.get('js', []))]
(ext / 'src/save-stub.js').write_text(STUB)
manifest['content_scripts'] = kept + [
    {'matches': ['https://x.com/*'], 'run_at': 'document_start', 'world': 'MAIN', 'js': ['src/save-x-core.js', 'src/save-x-hook.js']},
    # document_end, not start: Chrome runs one file once per frame and run_at, whichever world asked first.
    {'matches': ['https://x.com/*'], 'run_at': 'document_end', 'js': ['src/save-stub.js', 'src/save-x-core.js', 'src/save-x.js']}]
(ext / 'manifest.json').write_text(json.dumps(manifest))

requests, errors = [], []
HOME = json.dumps(timeline(POSTS), ensure_ascii=False)
def serve(route):
    url = route.request.url
    path = url.split('x.com', 1)[1].split('?')[0] if '//x.com' in url else ''
    if '//pbs.twimg.com' in url: return route.fulfill(content_type='image/svg+xml', body='<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360"><rect width="640" height="360" fill="#7a93a8"/></svg>')
    if '//x.com' not in url: return route.fulfill(status=404, body='')
    if path.startswith('/i/api/'):
        requests.append(url)
        if 'TweetDetail' in url: return route.fulfill(json=timeline([p for p in POSTS if p['rest_id'] == url.split('id=')[1]]))
        return route.fulfill(content_type='application/json; charset=utf-8', body=HOME)
    route.fulfill(content_type='text/html; charset=utf-8', body=NEW if path == '/new' else OLD)

# Everything about a row that ours must not disturb, and ours next to it.
ROW = r'''a => { const row = a.querySelector('[role=group],.bar'), host = row.querySelector('[btr-save-x]'), icons = [...row.querySelectorAll('svg')], at = e => { const r = e.getBoundingClientRect(); return {x: r.x, y: r.y + r.height / 2, w: r.width, h: r.height, r: r.right}; };
  const own = host && host.shadowRoot.querySelector('svg'), read = () => ({height: row.getBoundingClientRect().height, last: icons.slice(-2).map(i => at(i).x), over: row.scrollWidth - row.clientWidth, article: a.getBoundingClientRect().height});
  const withOurs = read(); host.style.display = 'none'; const without = read(); host.style.display = '';
  const reply = icons[0], box = at(own), texts = [...row.querySelectorAll('.num span')].map(at), marks = [...icons.map(at), box];
  return {withOurs, without, mine: box, reply: at(reply), next: at(icons.at(-2)), color: getComputedStyle(own).stroke, grey: getComputedStyle(reply).color, clash: texts.some(t => marks.some(m => t.r > m.x && t.x < m.r))}; }'''

def near(a, b, by=.51): return abs(a - b) <= by
exe = os.environ.get('CHROMIUM_PATH') or None
try:
    with sync_playwright() as p:
        ctx = p.chromium.launch_persistent_context(str(tmp / 'profile'), channel=None if exe else 'chromium', executable_path=exe, headless=False,
            args=['--headless=new', '--no-sandbox', '--mute-audio', f'--disable-extensions-except={ext}', f'--load-extension={ext}'], viewport={'width': 900, 'height': 1000})
        ctx.route('**/*', serve)
        pg = ctx.new_page()
        pg.set_default_timeout(10000)
        # Errors in the extension's own world never reach pageerror.
        cdp = ctx.new_cdp_session(pg)
        cdp.on('Runtime.exceptionThrown', lambda e: errors.append(e['exceptionDetails'].get('exception', {}).get('description', 'error')))
        cdp.send('Runtime.enable')
        def shot(name, **kw):
            if SHOTS: pathlib.Path(SHOTS).mkdir(parents=True, exist_ok=True); pg.screenshot(path=f'{SHOTS}/{name}.png', **kw)
        def post_of(pid): return pg.locator('article', has=pg.locator(f'a[href$="/status/{pid}"]')).first
        def button(scope): return scope.locator('[btr-save-x] button')
        def menu_of(scope):
            pg.evaluate('delete document.documentElement.dataset.menu')
            button(scope).click()
            return json.loads(pg.wait_for_function('document.documentElement.dataset.menu').json_value())
        def started(): return json.loads(pg.evaluate("document.documentElement.dataset.started || '[]'"))

        # The timeline.
        pg.goto('https://x.com/home')
        button(post_of('1001')).wait_for()
        pg.wait_for_function("document.querySelectorAll('[btr-save-x]').length >= 3")
        assert button(post_of('1002')).count() == 0, 'a post without media has no button'
        label = button(post_of('1001')).get_attribute('aria-label')
        assert label == '保存图片或视频', label
        ok('posts with media get one button, others none')

        for theme in ('light', 'dim', 'black'):
            pg.evaluate('t => theme(t)', theme)
            pg.wait_for_timeout(350)
            m = post_of('1003').evaluate(ROW)
            assert m['color'] == m['grey'], (theme, m['color'], m['grey'])
            assert near(m['mine']['w'], 18.75) and near(m['mine']['w'], m['reply']['w']) and near(m['mine']['y'], m['reply']['y']), m
            assert m['withOurs'] == m['without'], m
            shot(f'timeline-{theme}', clip={'x': 150, 'y': 0, 'width': 600, 'height': 1000})
        ok('same grey, size and line as X in all three themes, switched in place; bookmark, share and the row stay put', gap=round(m['next']['x'] - m['mine']['r'], 2))

        g = menu_of(post_of('1001'))
        assert [g['title']] + [i['label'] for i in g['items']] == ['保存 GIF', '存为 GIF', '存为 MP4'], g
        pg.locator('#stub-menu button').first.click()
        job = started()[-1]
        assert (job['kind'], job['src']['url'], job['gif'], job['name'], job['site']) == ('gif', 'https://video.twimg.com/tweet_video/GifKnown_1.mp4', {'width': 498, 'fps': 0}, '@paper_boat_1001_1', 'x'), job
        v = menu_of(post_of('1003'))
        assert [i['label'] for i in v['items']] == ['720p', '360p', '270p', '只要音频', '存为 GIF'], v
        button(post_of('1003')).press('Enter')
        assert pg.evaluate('opened') == 0, 'neither a click nor Enter opens the post'
        ok('GIF and video menus; pressing the button does not open the post')

        pg.evaluate('scrollTo(0, 480 * 3)')
        photos = menu_of(post_of('1004'))
        assert [i['label'] for i in photos['items']] == ['全部保存', '第 1 张', '第 2 张', '第 3 张'], photos
        before = len(started())
        pg.locator('#stub-menu button').first.click()
        pg.wait_for_function('n => JSON.parse(document.documentElement.dataset.started).length === n', arg=before + 3)
        assert [j['src']['url'].split('/')[-1] for j in started()[-3:]] == ['PhA?format=jpg&name=orig', 'PhB?format=png&name=orig', 'PhC?format=jpg&name=orig']
        q = menu_of(post_of('1005'))
        assert q['items'][0]['label'] == '720p' and q['items'][0]['job']['name'] == '@tin_robot_2001_1' and not any(i['label'] == '存为 GIF' for i in q['items']), q
        ok('photos: all at once, original files; a quoted video is saved under its own author')

        # Virtualised scrolling, there and back, and a row X replaced by a copy.
        for y in [*range(0, 480 * 32, 1100), 0]:
            pg.evaluate('y => scrollTo(0, y)', y); pg.wait_for_timeout(60)
        bad = pg.evaluate("[...document.querySelectorAll('article')].filter(a => a.querySelectorAll('[btr-save-x]').length !== (a.querySelector('video,img[src*=\"/media/\"]') ? 1 : 0)).length")
        assert bad == 0, bad
        post_of('1001').evaluate("a => { const row = a.querySelector('[role=group]'); row.replaceWith(row.cloneNode(true)); for (const n of a.querySelectorAll('[role=group],[role=group] *')) n['__reactFiber$k1'] = {}; }")
        pg.wait_for_function("(() => { const h = document.querySelectorAll('article')[0].querySelectorAll('[btr-save-x]'); return h.length === 1 && h[0].shadowRoot; })()")
        assert menu_of(post_of('1001'))['title'] == '保存 GIF'
        ok('one button per post after scrolling both ways, and in a row the page copied')

        # What the hook missed.
        pg.evaluate('scrollTo(0, 480 * 30)')
        g = menu_of(post_of('1901'))
        assert g['items'][0]['job']['src']['url'] == 'https://video.twimg.com/tweet_video/GifMissed_1.mp4' and g['items'][0]['job']['name'] == '@paper_boat_1901_1', g
        v = menu_of(post_of('1902'))
        assert [(i['label'], i['note'], i['job']) for i in v['items']] == [('没读到这个视频', '刷新页面后再试', None)], v
        ok('without data a GIF still saves, and a video says what to do')

        # The hook leaves no trace in what the page sees.
        assert len([u for u in requests if 'HomeTimeline' in u]) == 1 and len(requests) == 1, requests
        assert pg.evaluate('answer') == HOME
        assert pg.evaluate("[fetch.name, fetch.length, /native code/.test(Function.prototype.toString.call(fetch)), XMLHttpRequest.prototype.open.name].join()") == 'fetch,1,true,open'
        ok('no request of its own; fetch and XMLHttpRequest look untouched', page_requests=len(requests))

        # Narrow windows.
        for width in (600, 390, 320):
            pg.set_viewport_size({'width': width, 'height': 900})
            pg.goto('https://x.com/home?theme=black')
            # At 320 px it depends on the fonts and the scrollbar whether there is room for one more icon.
            button(post_of('1003')).wait_for(state='attached' if width == 320 else 'visible')
            m = post_of('1003').evaluate(ROW)
            assert m['withOurs']['height'] == m['without']['height'] and m['withOurs']['last'] == m['without']['last'] and m['withOurs']['over'] <= m['without']['over'], (width, m)
            # Without ours in it the row is X's own, crowded or not.
            assert not m['clash'] or (width == 320 and not m['mine']['w']), (width, m)
            if width == 320: assert post_of('1003').evaluate("a => a.querySelector('[role=group]').firstChild.style.flexBasis") == ('auto' if button(post_of('1003')).is_visible() else '')
            shot(f'narrow-{width}', clip={'x': 0, 'y': 0, 'width': width, 'height': 900})
        ok('the row neither grows, wraps nor overlaps at 600, 390 and 320 px')
        pg.set_viewport_size({'width': 270, 'height': 900}); button(post_of('1003')).wait_for(state='hidden')
        assert post_of('1003').evaluate("a => [...a.querySelectorAll('[role=group] > *')].every(c => !c.style.flexBasis && !c.style.flexShrink)")
        pg.set_viewport_size({'width': 600, 'height': 900}); button(post_of('1003')).wait_for()
        ok('with no room at all the button goes, and comes back with the room')
        pg.set_viewport_size({'width': 1100, 'height': 900})
        pg.wait_for_function("!document.querySelector('[role=group]').firstChild.style.flexBasis")

        # Hover, focus, reduced motion.
        pg.goto('https://x.com/home')
        b = button(post_of('1001')); b.wait_for(); b.hover()
        look = "b => { const h = getComputedStyle(b, '::before'), r = b.getBoundingClientRect(); return [getComputedStyle(b).color, h.opacity, h.backgroundColor, parseFloat(h.width) - r.width, h.transitionProperty, h.boxShadow]; }"
        # The tint fades in, and on a slow machine its first frame alone can take longer than the 0.2 s: a picture asks for one.
        for _ in range(100):
            s = b.evaluate(look)
            if s[1] == '1': break
            pg.screenshot(clip={'x': 0, 'y': 0, 'width': 8, 'height': 8}); pg.wait_for_timeout(50)
        shot('hover', clip={'x': 250, 'y': 0, 'width': 600, 'height': 330})
        assert s[:3] == ['rgb(29, 155, 240)', '1', 'rgba(29, 155, 240, 0.1)'] and near(s[3], 16) and s[4] == 'opacity', s
        pg.mouse.move(5, 5); post_of('1001').locator('[data-testid=bookmark]').focus(); pg.keyboard.press('Shift+Tab')
        assert pg.evaluate("document.activeElement.hasAttribute('btr-save-x')"), 'in the tab order, just before bookmark'
        assert '29, 155, 240' in b.evaluate(look)[5]; pg.wait_for_timeout(250); shot('focus', clip={'x': 250, 'y': 0, 'width': 600, 'height': 330})
        pg.emulate_media(reduced_motion='reduce')
        assert b.evaluate("b => [getComputedStyle(b, '::before').transitionProperty, getComputedStyle(b.firstChild).transitionProperty]") == ['none', 'none']
        pg.emulate_media(reduced_motion='no-preference')
        ok('hover tint, focus ring, reduced motion')

        # A post's own page (larger icons, fetch instead of XHR) and the photo viewer.
        pg.goto('https://x.com/paper_boat/status/1003')
        button(post_of('1003')).wait_for()
        m = post_of('1003').evaluate(ROW)
        assert near(m['mine']['w'], 22.5) and near(m['mine']['y'], m['reply']['y']) and m['withOurs'] == m['without'], m
        pg.wait_for_function("true"); assert menu_of(post_of('1003'))['items'][0]['label'] == '720p'
        shot('post-page', clip={'x': 250, 'y': 0, 'width': 600, 'height': 360})
        pg.goto('https://x.com/paper_boat/status/1004/photo/2')
        left = pg.locator('.left'); button(left).wait_for()
        assert pg.locator('[btr-save-x]').count() == 2, 'one in the viewer, one in the post beside it'
        w = left.evaluate(ROW)
        assert w['color'] == 'rgb(255, 255, 255)' == w['grey'], w
        view = menu_of(left)
        assert [view['title']] + [i['label'] for i in view['items']] == ['第 2 张，共 3 张', '存原图', '全部保存'] and '/PhB?format=png' in view['items'][0]['job']['src']['url'], view
        shot('viewer')
        ok('post page at 22.5 px; the viewer offers the photo that is open')

        # The newer front end.
        pg.goto('https://x.com/new')
        button(post_of('3001')).wait_for()
        assert pg.evaluate('early') == 0, 'nothing was added before React took the rows over'
        assert pg.locator('[btr-save-x]').count() == 3 and button(post_of('3003')).count() == 0
        m = post_of('3001').evaluate(ROW.replace('[role=group],.bar', '.bar'))
        assert near(m['mine']['w'], 18.75) and near(m['mine']['y'], m['reply']['y']) and m['withOurs']['height'] == m['without']['height'] and m['withOurs']['last'] == m['without']['last'], m
        g = menu_of(post_of('3001'))
        assert g['items'][0]['job']['src']['url'].endswith('/tweet_video/NewGif_1.mp4') and g['items'][0]['job']['name'] == '@tin_robot_3001_1', g
        v = menu_of(post_of('3002'))
        assert [i['label'] for i in v['items']] == ['720p', '360p', '270p', '只要音频', '存为 GIF'] and v['items'][0]['job']['name'] == '@tin_robot_3002_1', v
        q = menu_of(pg.locator('article', has=pg.locator('a[href$="/status/3004"]')).first)
        assert q['items'][0]['job']['name'] == '@paper_boat_3999_1' and '/InQuote?format=jpg&name=orig' in q['items'][0]['job']['src']['url'], q
        shot('newer', clip={'x': 250, 'y': 0, 'width': 600, 'height': 900})
        ok('the newer front end: rows by data-engagement-action, videos from inline scripts, after hydration only')

        assert not errors, errors
        ok('no page errors')
        ctx.close()

        # ---- as it ships: the site switched on, our menu, our card, a file ------------------------------------
        if shutil.which('ffmpeg') and shutil.which('openssl'):
            media = tmp / 'clip.mp4'
            subprocess.run(['ffmpeg', '-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=s=498x280:r=25', '-t', '3', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', str(media)], check=True)
            subprocess.run(['openssl', 'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2', '-subj', '/CN=video.twimg.com', '-keyout', str(tmp / 'k.pem'), '-out', str(tmp / 'c.pem')], check=True, capture_output=True)
            DATA = media.read_bytes()
            class V(http.server.BaseHTTPRequestHandler):
                protocol_version = 'HTTP/1.1'
                def log_message(self, *a): pass
                def do_GET(self):
                    r = re.match(r'bytes=(\d+)-(\d*)', self.headers.get('range', '')); a, b = (int(r[1]), min(int(r[2] or len(DATA)), len(DATA) - 1)) if r else (0, len(DATA) - 1)
                    self.send_response(206 if r else 200); self.send_header('content-type', 'video/mp4'); self.send_header('content-length', str(b - a + 1))
                    if r: self.send_header('content-range', f'bytes {a}-{b}/{len(DATA)}')
                    self.end_headers(); self.wfile.write(DATA[a:b + 1])
            cdn = http.server.ThreadingHTTPServer(('127.0.0.1', 0), V); tls = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER); tls.load_cert_chain(tmp / 'c.pem', tmp / 'k.pem')
            cdn.socket = tls.wrap_socket(cdn.socket, server_side=True); threading.Thread(target=cdn.serve_forever, daemon=True).start()
            real = tmp / 'real'; shutil.copytree(ROOT, real, ignore=shutil.ignore_patterns('tests', 'docs', '*.md'))
            man = json.loads((real / 'manifest.json').read_text()); man['host_permissions'] += ['https://x.com/*', 'https://twitter.com/*', 'https://video.twimg.com/*', 'https://pbs.twimg.com/*']; (real / 'manifest.json').write_text(json.dumps(man))
            # The browser the suites run in has a rule list of its own; the last one given wins.
            ctx = p.chromium.launch_persistent_context(str(tmp / 'profile2'), channel=None if exe else 'chromium', executable_path=exe, headless=False, accept_downloads=True, locale='zh-CN',
                args=['--headless=new', '--no-sandbox', '--mute-audio', '--ignore-certificate-errors', f'--host-resolver-rules=MAP video.twimg.com:443 127.0.0.1:{cdn.server_port}', f'--disable-extensions-except={real}', f'--load-extension={real}'], viewport={'width': 900, 'height': 1000})
            ctx.route('**/*', serve)
            sw = ctx.service_workers[0] if ctx.service_workers else ctx.wait_for_event('serviceworker')
            tool = ctx.new_page(); tool.goto(sw.url.split('/src/')[0] + '/ui/popup.html')
            r = tool.evaluate("chrome.runtime.sendMessage({type:'universal-set',origin:'https://x.com',on:true})"); assert r and r['ok'], r
            ids = sorted(i.split(':')[1] for i in tool.evaluate("chrome.scripting.getRegisteredContentScripts().then(l=>l.map(s=>s.id))")); assert ids == ['x-hook', 'x-save'], ids
            pg = ctx.new_page(); pg.set_default_timeout(10000); pg.goto('https://x.com/home')
            b = button(post_of('1001')); b.wait_for(); b.click(); menu = pg.locator('btr-save-menu .m'); menu.wait_for(); pg.wait_for_timeout(500); shot('menu')
            assert pg.evaluate("document.querySelector('btr-save-menu').shadowRoot.activeElement?.getAttribute('role')") == 'menuitem'
            menu.get_by_role('menuitem', name=re.compile('GIF')).first.click()
            pg.wait_for_function("document.querySelector('btr-save-cards')?.shadowRoot.textContent.includes('已保存')", timeout=60000); shot('card')
            d = tool.evaluate("chrome.downloads.search({}).then(l=>l[0])"); out = pathlib.Path(d['filename'])
            i = json.loads(subprocess.run(['ffprobe', '-v', 'error', '-of', 'json', '-show_streams', '-show_format', str(out)], capture_output=True, text=True, check=True).stdout)
            assert i['streams'][0]['codec_name'] == 'gif' and i['streams'][0]['width'] == 498 and abs(float(i['format']['duration']) - 3) < .1, i
            ok('as it ships: a GIF post becomes a .gif file', kb=round(out.stat().st_size / 1000), frames=i['streams'][0].get('nb_frames'))
            b.click(); menu.wait_for(); pg.keyboard.press('Escape'); pg.wait_for_function("!document.querySelector('btr-save-menu')"); ok('Escape closes the menu')
            ctx.close(); cdn.shutdown()
finally:
    shutil.rmtree(tmp, ignore_errors=True)
(pathlib.Path(__file__).with_name('browser-save-x-results.json')).write_text(json.dumps(results, ensure_ascii=False, indent=1)) if os.environ.get('BROWSER_RESULTS_DIR') else None
print(f'{len(results)} checks passed')
