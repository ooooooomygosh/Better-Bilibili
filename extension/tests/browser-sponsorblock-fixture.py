"""Deterministic unpacked-extension 空降助手 regression. Local H.264 fixture + mocked APIs; nothing leaves the machine.
Covers the community-server path and, since 2.9.0, the sources that need no server: your own marks, uploader
chapters, danmaku pointers and the AI detector (answered by a fake message handler).
Run: python tests/browser-sponsorblock-fixture.py   (set BTR_CHROME to a Chrome for Testing binary to use it headless)."""
import json, os, pathlib, re, sys, tempfile, time, urllib.parse
from playwright.sync_api import sync_playwright
ROOT = pathlib.Path(__file__).resolve().parents[1]
BV, START, END = 'BV1Yo3sz6EbG', 1.0, 4.0
BV_CHAPTER, BV_DANMAKU, BV_AI, BV_PLAIN = 'BV1SVkHzwEPF', 'BV1bFCgzKEfm', 'BV1AiTest001', 'BV1NoServer1'
PAGES = {BV: [11, 22], BV_CHAPTER: [33], BV_DANMAKU: [44], BV_AI: [55], BV_PLAIN: [66]}
CHAPTERS = {'33': [{'type': 2, 'from': 0, 'to': 1.2, 'content': '片头'}, {'type': 2, 'from': 2, 'to': 4.5, 'content': '广告'}, {'type': 2, 'from': 4.5, 'to': 24, 'content': '正片'}],
            '66': [{'type': 2, 'from': 1, 'to': 3, 'content': '恰饭'}]}
DANMAKU = {'44': '<?xml version="1.0" encoding="UTF-8"?><i><maxlimit>3000</maxlimit>'
    '<d p="0.30000,1,25,16777215,1796378902,0,aaaa0001,1,10">空降 0:16</d><d p="0.50000,1,25,16777215,1796378902,0,aaaa0002,2,10">0:16</d>'
    '<d p="0.60000,1,25,16777215,1796378902,0,aaaa0003,3,10">空降坐标 0:16</d><d p="0.90000,1,25,16777215,1796378902,0,aaaa0004,4,10">谢谢 0:16</d>'
    '<d p="3.00000,1,25,16777215,1796378902,0,aaaa0005,5,10">现在是23:23</d><d p="2.00000,1,25,16777215,1796378902,0,aaaa0006,6,10">哈哈哈哈</d></i>'}
MEDIA = (ROOT / 'tests/fixtures/video.mp4').read_bytes()
results = []
lookups, posts, chapters, danmaku, dead = [], [], [], [], []
limited = False
def ok(n): results.append({'test': n, 'passed': True}); print('PASS', n, flush=True)
SR = "document.getElementById('btr-sb')?.shadowRoot"
VIDEO = "document.querySelector('.bpx-player-video-wrap video, video')"
def launch(p):
    args = [f'--disable-extensions-except={ROOT}', f'--load-extension={ROOT}', '--autoplay-policy=no-user-gesture-required', '--no-sandbox', '--mute-audio']
    exe = os.environ.get('BTR_CHROME')
    if exe: return p.chromium.launch_persistent_context(tempfile.mkdtemp(), executable_path=exe, headless=False, viewport={'width': 1400, 'height': 900}, args=['--headless=new', *args])
    return p.chromium.launch_persistent_context(tempfile.mkdtemp(), channel='chromium', headless=True, viewport={'width': 1400, 'height': 900}, args=args)
with sync_playwright() as p:
    ctx = launch(p)
    sw = ctx.service_workers[0] if ctx.service_workers else ctx.wait_for_event('serviceworker', timeout=15000)
    ext = sw.url.split('/')[2]
    sw.evaluate("chrome.storage.sync.set({enabled:false,statsEnabled:false})")
    def fixture(route):
        url = route.request.url; q = urllib.parse.parse_qs(urllib.parse.urlparse(url).query)
        if url.endswith('/fixture.mp4'):
            # Answer byte ranges so the fixture is seekable in every Chromium build.
            a, b = 0, len(MEDIA) - 1
            m = re.match(r'bytes=(\d+)-(\d*)', route.request.headers.get('range', ''))
            if m: a, b = int(m[1]), min(b, int(m[2])) if m[2] else b
            route.fulfill(status=206 if m else 200, body=MEDIA[a:b + 1], headers={'content-type': 'video/mp4', 'accept-ranges': 'bytes', 'content-length': str(b - a + 1),
                **({'content-range': f'bytes {a}-{b}/{len(MEDIA)}'} if m else {})})
        elif '/x/player/pagelist' in url:
            lookups.append(url)
            route.fulfill(content_type='application/json', body=json.dumps({'code': 0, 'data': [{'cid': c, 'duration': 24} for c in PAGES.get(q['bvid'][0], [99])]}))
        elif '/x/player/v2' in url or '/x/player/wbi/v2' in url:
            chapters.append(url)
            route.fulfill(content_type='application/json', body=json.dumps({'code': 0, 'data': {'view_points': CHAPTERS.get(q['cid'][0], [])}}))
        elif '/x/v1/dm/list.so' in url or 'comment.bilibili.com' in url:
            danmaku.append(url)
            if limited: route.fulfill(status=412, content_type='text/html', body='rate limited')
            else: route.fulfill(content_type='text/xml', body=DANMAKU.get(q.get('oid', [''])[0], '<i></i>'))
        elif 'dead.example' in url:
            dead.append(url); route.abort()
        elif '/api/skipSegments' in url and route.request.method == 'POST':
            posts.append({'url': url, 'body': route.request.post_data_json, 'cookie': route.request.headers.get('cookie')})
            route.fulfill(content_type='application/json', body='[]')
        elif '/api/skipSegments/' in url:
            lookups.append(url)
            route.fulfill(content_type='application/json', headers={'access-control-allow-origin': '*'}, body=json.dumps([{'videoID': BV, 'segments': [
                {'UUID': 'fixture-sponsor', 'category': 'sponsor', 'actionType': 'skip', 'cid': 11, 'segment': [START, END]},
                {'UUID': 'fixture-p2', 'category': 'intro', 'actionType': 'skip', 'cid': 22, 'segment': [2, 3]}
            ]}]))
        elif route.request.resource_type == 'document':
            route.fulfill(content_type='text/html; charset=utf-8', body='<html><body><div class="bpx-player-container"><div class="bpx-player-video-wrap"><video muted preload="auto" style="width:800px;height:450px" src="https://www.bilibili.com/fixture.mp4"></video></div><span class="bpx-player-ctrl-time-duration">0:06</span><div class="bpx-player-progress" style="width:800px;height:6px;background:#ccc"><div class="bpx-player-progress-schedule" style="height:6px"></div></div></div></body></html>')
        else: route.fulfill(content_type='application/json', body='{}')
    ctx.route('https://**/*', fixture)
    server_lookups = lambda: [u for u in lookups if '/api/skipSegments/' in u]
    # --- welcome asks, and respects the choice
    welcome = next((pg for pg in ctx.pages if 'welcome.html' in pg.url), None) or ctx.new_page()
    if 'welcome.html' not in welcome.url: welcome.goto(f'chrome-extension://{ext}/ui/welcome.html')
    welcome.wait_for_selector('#sbChoice button[data-sb="0"]')
    welcome.click('#sbChoice button[data-sb="0"]'); welcome.wait_for_timeout(300)
    assert sw.evaluate("chrome.storage.sync.get(['sbEnabled','sbChosen'])") == {'sbEnabled': False, 'sbChosen': True}
    assert welcome.get_attribute('#sbChoice button[data-sb="0"]', 'aria-checked') == 'true'
    welcome.click('#sbChoice button[data-sb="1"]'); welcome.wait_for_timeout(300)
    assert sw.evaluate("chrome.storage.sync.get('sbEnabled')")['sbEnabled'] is True
    ok('first-install welcome introduces 空降助手, asks, and stores the choice (no / yes)')
    # --- local video fixture
    page = ctx.new_page(); errors = []; page.on('pageerror', lambda e: errors.append(str(e)))
    def open_video(bv, query=''):
        page.bring_to_front()
        page.goto(f'https://www.bilibili.com/video/{bv}/{query}', wait_until='domcontentloaded', timeout=60000)
        page.wait_for_function(f"(()=>{{const v={VIDEO};return v&&v.readyState>=1&&v.duration>4}})()", timeout=60000)
    def play_from(t): page.evaluate(f"(()=>{{const v={VIDEO};v.muted=true;v.currentTime={t};v.play().catch(()=>{{}});}})()")
    def now(): return page.evaluate(f"{VIDEO}.currentTime")
    def toast(): return page.evaluate(f"(()=>{{const t={SR}?.querySelector('.toast');return t&&{{title:t.querySelector('b').textContent,sub:t.querySelector('small')?.textContent||'',kind:t.dataset.kind,source:t.dataset.source}}}})()")
    page.goto(f'https://www.bilibili.com/video/{BV}/', wait_until='domcontentloaded', timeout=60000)
    page.wait_for_function("Number(document.documentElement.dataset.btrSbSegments)>=1", timeout=45000)
    first = urllib.parse.urlparse(server_lookups()[0])
    assert first.path == '/api/skipSegments/0000' and 'bsbsb.top' not in first.netloc and BV not in first.geturl(), first
    ok(f'segments fetched from a community server ({first.netloc}) by hash prefix only for {BV} (cid-matched)')
    page.wait_for_function("document.querySelector('.bpx-player-progress-schedule #btr-sb-bar .btr-sb-seg[data-category=sponsor][data-source=server]')", timeout=45000)
    left = page.evaluate("document.querySelector('#btr-sb-bar .btr-sb-seg').style.left")
    ok(f'progress-bar marker drawn inside B 站 progress bar (left={left})')
    page.wait_for_function(f"(()=>{{const v={VIDEO};return v&&v.readyState>=1&&v.duration>4}})()", timeout=60000)
    play_from(START - 0.6)
    page.wait_for_function(f"{SR}?.querySelector('.toast [data-act=undo]')", timeout=8000)
    landed = now()
    assert END <= landed < END + 0.6, landed
    title = page.evaluate(f"{SR}.querySelector('.toast b').textContent")
    assert '赞助' in title, title
    assert '社区' in toast()['sub'], toast()
    # Styling comes from BiliThrottle tokens
    st = page.evaluate(f"(()=>{{const t={SR}.querySelector('.toast'),b={SR}.querySelector('.toast [data-act=undo]'),r={SR}.querySelector('.root');return {{tok:getComputedStyle(r).getPropertyValue('--btr-brand').trim(),font:getComputedStyle(t).fontFamily,radius:getComputedStyle(t).borderRadius}}}})()")
    assert st['tok'] == '#fb7299' and 'PingFang SC' in st['font'] and st['radius'] == '12px', st
    ok(f'playing into the segment skips it on time without a polling timer (landed at {landed:.2f}s); toast "{title}" names the source and uses BiliThrottle tokens')
    page.evaluate(f"{SR}.querySelector('.toast [data-act=undo]').click()")
    page.wait_for_timeout(1500)
    t = now()
    assert START - 0.5 <= t < END - 1, t
    ok(f'undo returns to segment start and does not re-skip (t={t:.1f}s after 1.5 s)')
    # --- popup switch: instant, no reload
    popup = ctx.new_page(); popup.goto(f'chrome-extension://{ext}/ui/popup.html')
    popup.wait_for_selector('#sbEnabled'); assert popup.is_checked('#sbEnabled')
    assert popup.evaluate("getComputedStyle(document.querySelector('#sbEnabled').closest('.switch')).position") != ''
    popup.click('#sbEnabled'); popup.wait_for_timeout(200)
    assert not popup.is_checked('#sbEnabled')
    page.wait_for_function("!document.getElementById('btr-sb-bar')", timeout=3000)
    ok('popup one-click switch turns 空降助手 off and markers vanish without reload')
    popup.click('#sbEnabled')
    page.wait_for_function("document.getElementById('btr-sb-bar')", timeout=8000)
    ok('switching back on restores markers live')
    popup.close()
    count = len(lookups)
    page.bring_to_front()
    page.keyboard.press(';')
    page.wait_for_function(f"{SR}?.querySelector('.card')")
    page.evaluate("history.pushState({}, '', '?p=2')")
    page.wait_for_selector('#btr-sb-bar [data-category=intro]', state='attached')
    assert page.locator('#btr-sb-bar [data-category=sponsor]').count() == 0
    assert page.locator('#btr-sb .card').count() == 0
    assert len(lookups) == count, lookups
    page.evaluate("history.pushState({}, '', '/')")
    page.wait_for_function("!document.getElementById('btr-sb-bar') && document.documentElement.dataset.btrSbSegments==='0'")
    ok('same-video parts reuse the lookup and discard stale markers and drafts')

    # --- your own marks: saved on this machine, effective at once, editable, not submitted unless asked
    local = lambda: sw.evaluate("chrome.storage.local.get('sbLocalSegments')").get('sbLocalSegments') or {}
    def mark(start, end, category):
        page.evaluate(f"(()=>{{const v={VIDEO};v.pause();v.currentTime={start};}})()"); page.wait_for_timeout(250)
        page.keyboard.press(';')
        page.wait_for_function(f"{SR}?.querySelector('.card')")
        page.evaluate(f"{VIDEO}.currentTime={end}"); page.wait_for_timeout(250)
        page.keyboard.press(';')
        page.evaluate(f"{SR}.querySelector('.card .cats button[data-c={category}]').click()")
    open_video(BV)
    page.wait_for_function("Number(document.documentElement.dataset.btrSbSegments)>=1")
    mark(4.6, 5.6, 'selfpromo')
    fields = page.evaluate(f"[...{SR}.querySelectorAll('.card .times input')].map(i=>i.value)")
    assert fields == ['0:04.6', '0:05.6'], fields
    page.evaluate(f"{SR}.querySelector('.card .acts .primary').click()")
    page.wait_for_selector('#btr-sb-bar [data-source=local][data-category=selfpromo]', state='attached')
    saved = local()[BV]['segs']
    assert len(saved) == 1 and saved[0]['cid'] == '11' and abs(saved[0]['start'] - 4.6) < .05 and abs(saved[0]['end'] - 5.6) < .05 and not saved[0].get('submitted'), saved
    assert not posts, posts
    page.wait_for_function(f"!{SR}.querySelector('.card')")
    ok('";" twice + a category saves the mark to chrome.storage.local, shows it on the bar at once, and submits nothing')
    play_from(4.2)
    page.wait_for_function(f"{SR}?.querySelector('.toast [data-act=undo]') && {VIDEO}.currentTime>=5.6", timeout=8000)
    assert toast()['source'] == 'local' and '你的标注' in toast()['sub'], toast()
    ok(f'your own mark is skipped automatically ("{toast()["title"]}" · {toast()["sub"]})')
    # edit the end by typing, then delete from the same card
    page.evaluate(f"(()=>{{const v={VIDEO};v.pause();v.currentTime=0.2;}})()"); page.wait_for_timeout(200)
    page.keyboard.press(';'); page.wait_for_function(f"{SR}?.querySelector('.card .mine li')")
    page.evaluate(f"{SR}.querySelector('.card .mine li button').click()")
    before = now()
    box = page.locator('#btr-sb .card .times input').nth(1)
    box.fill('0:05.9'); box.press('ArrowLeft'); box.press('Enter'); box.blur()
    assert abs(now() - before) < .05, 'typing in the time field must not drive the player'
    page.evaluate(f"{SR}.querySelector('.card .acts .primary').click()")
    page.wait_for_function(f"!{SR}.querySelector('.card')")
    assert abs(local()[BV]['segs'][0]['end'] - 5.9) < .01 and len(local()[BV]['segs']) == 1, local()
    page.keyboard.press(';'); page.wait_for_function(f"{SR}?.querySelector('.card .mine li')")
    page.evaluate(f"{SR}.querySelectorAll('.card .mine li button')[1].click()")
    page.wait_for_function("!document.querySelector('#btr-sb-bar [data-source=local]')")
    assert local() == {}, local()
    page.evaluate(f"{SR}.querySelector('.card .acts button').click()")
    ok('a mark can be edited (typed time) and deleted from the player card; the bar follows')
    sw.evaluate("chrome.storage.sync.set({sbSubmit:true})"); page.wait_for_timeout(300)
    mark(4.6, 5.6, 'interaction')
    page.evaluate(f"{SR}.querySelector('.card .acts .primary').click()")
    page.wait_for_function("document.querySelector('#btr-sb-bar [data-source=local][data-category=interaction]')")
    for _ in range(40):
        if posts and local().get(BV, {}).get('segs', [{}])[0].get('submitted'): break
        page.wait_for_timeout(100)
    body = posts[0]['body']
    assert len(posts) == 1 and body['videoID'] == BV and body['cid'] == '11' and body['segments'][0]['category'] == 'interaction' and not posts[0]['cookie'], posts
    assert local()[BV]['segs'][0].get('submitted') is True, local()
    ok(f'with 「同时提交到社区」 on, the saved mark is also posted once to {urllib.parse.urlparse(posts[0]["url"]).netloc} (no cookies) and flagged as submitted')
    sw.evaluate("chrome.storage.sync.set({sbSubmit:false})"); sw.evaluate("chrome.storage.local.remove('sbLocalSegments')")

    # --- uploader chapters
    open_video(BV_CHAPTER)
    page.wait_for_selector('#btr-sb-bar [data-source=chapter][data-category=sponsor]', state='attached')
    assert page.locator('#btr-sb-bar [data-source=chapter][data-category=intro]').count() == 1 and page.locator('#btr-sb-bar .btr-sb-seg').count() == 2
    assert page.evaluate("document.documentElement.dataset.btrSbChapters") == '3' and any('cid=33' in u for u in chapters)
    play_from(1.5)
    page.wait_for_function(f"{SR}?.querySelector('.toast [data-act=undo]') && {VIDEO}.currentTime>=4.5", timeout=8000)
    assert toast()['source'] == 'chapter' and '章节「广告」' in toast()['sub'], toast()
    ok(f'chapters titled 片头 / 广告 become segments; the ad chapter is skipped ({toast()["sub"]}), the ordinary chapter is left alone')

    # --- danmaku pointers
    # The list is asked for only once the part has played WATCH_S (5) seconds: nothing before that.
    count = len(danmaku)
    open_video(BV_DANMAKU); page.wait_for_timeout(1500)
    assert len(danmaku) == count and page.locator('#btr-sb-bar [data-source=danmaku]').count() == 0, danmaku[count:]
    play_from(0)
    page.wait_for_selector('#btr-sb-bar [data-source=danmaku]', state='attached', timeout=20000)
    asked_at = now()
    assert len(danmaku) == count + 1 and asked_at >= 5, (danmaku[count:], asked_at)
    assert page.evaluate("document.documentElement.dataset.btrSbDanmaku") == '6:4'
    page.wait_for_function(f"{SR}?.querySelector('.toast [data-act=skip]')", timeout=8000)
    shown = toast()
    assert shown['title'] == '跳到 0:16' and '4 条弹幕指路' in shown['sub'], shown
    page.wait_for_timeout(700); assert now() < 15, 'danmaku pointers only prompt by default'
    page.keyboard.press('Enter')
    page.wait_for_function(f"{VIDEO}.currentTime>=16", timeout=5000)
    ok(f'danmaku are asked for once the part has played 5 s (at {asked_at:.1f}s); pointers at the same time become a prompt ("{shown["title"]} · {shown["sub"]}"); Enter jumps there')
    sw.evaluate("chrome.storage.sync.set({sbAct_danmaku:'auto'})"); page.wait_for_timeout(300)
    open_video(BV_DANMAKU)
    page.wait_for_selector('#btr-sb-bar [data-source=danmaku]', state='attached')
    play_from(0.35)
    page.wait_for_function(f"{SR}?.querySelector('.toast [data-act=undo]') && {VIDEO}.currentTime>=16", timeout=8000)
    assert toast()['title'] == '已跳到 0:16', toast()
    sw.evaluate("chrome.storage.sync.set({sbAct_danmaku:'manual'})")
    ok('the danmaku source can be switched to skip automatically')

    # --- AI detector (fake message handler stands in for the AI module)
    sw.evaluate("""() => { globalThis.__aiCalls = []; chrome.runtime.onMessage.addListener((m, s, reply) => {
      if (m?.type !== 'ai-sponsor-detect') return;
      globalThis.__aiCalls.push(m);
      reply(m.bvid === 'BV1AiTest001' ? {ok: true, segments: [{start: 1, end: 4.5, category: 'sponsor', reason: '口播', confidence: .9}]} : {ok: false, error: 'boom'});
    }); }""")
    calls = lambda: sw.evaluate("globalThis.__aiCalls")
    sw.evaluate("chrome.storage.sync.set({sbSrc_ai:true})"); page.wait_for_timeout(300)
    open_video(BV_AI); page.wait_for_timeout(1500)
    assert calls() == [] and page.locator('#btr-sb-bar [data-source=ai]').count() == 0, calls()
    ok('AI source switched on but no API key: the detector is not called')
    sw.evaluate("chrome.storage.local.set({aiConfig:{apiKey:'fixture-key'}})")
    page.wait_for_selector('#btr-sb-bar [data-source=ai][data-category=sponsor]', state='attached')
    assert calls() == [{'type': 'ai-sponsor-detect', 'bvid': BV_AI, 'cid': 55, 'duration': 24}], calls()
    cache = sw.evaluate("chrome.storage.local.get('sbAiCache')")['sbAiCache']
    assert list(cache) == [f'{BV_AI}:55'] and cache[f'{BV_AI}:55']['segments'][0]['end'] == 4.5, cache
    play_from(1.2)
    page.wait_for_function(f"{SR}?.querySelector('.toast [data-act=skip]')", timeout=8000)
    assert toast()['source'] == 'ai' and 'AI' in toast()['sub'], toast()
    open_video(BV_AI)
    page.wait_for_selector('#btr-sb-bar [data-source=ai]', state='attached')
    assert len(calls()) == 1, calls()
    ok('with a key, the detector is asked once per video part, its answer prompts (manual by default) and is reused from the cache on the next visit')
    open_video(BV_DANMAKU)
    page.wait_for_function("globalThis.document && true")
    for _ in range(40):
        if len(calls()) == 2: break
        page.wait_for_timeout(100)
    assert len(calls()) == 2 and page.locator('#btr-sb-bar [data-source=ai]').count() == 0
    page.wait_for_selector('#btr-sb-bar [data-source=danmaku]', state='attached')
    open_video(BV_PLAIN)
    page.wait_for_selector('#btr-sb-bar [data-source=chapter][data-category=sponsor]', state='attached'); page.wait_for_timeout(1200)
    assert len(calls()) == 2, 'a video whose chapters already mark the ad is not sent to the AI'
    ok('a failing detector is skipped quietly; a video with an ad chapter is never sent to it')
    sw.evaluate("chrome.storage.sync.set({sbSrc_ai:false})"); sw.evaluate("chrome.storage.local.remove(['aiConfig'])")

    # --- no server at all: nothing is requested, the other sources still work
    sw.evaluate("chrome.storage.sync.set({sbUseDefaultServers:false})"); page.wait_for_timeout(300)
    count = len(server_lookups())
    open_video(BV_PLAIN)
    page.wait_for_selector('#btr-sb-bar [data-source=chapter]', state='attached')
    open_video(BV); page.wait_for_timeout(1500)
    assert len(server_lookups()) == count, server_lookups()[count:]
    assert page.evaluate("document.documentElement.dataset.btrSbSegments") == '0'
    ok('with no server configured no lookup is sent; chapters keep working')
    sw.evaluate("chrome.storage.sync.set({sbServers:['https://my.example/']})")
    page.wait_for_selector('#btr-sb-bar [data-source=server]', state='attached')
    assert server_lookups()[-1] == 'https://my.example/api/skipSegments/0000', server_lookups()[-1]
    ok('adding a server in settings takes effect on the open page (custom server asked, markers appear)')
    # --- a dead server is asked once, then left alone
    sw.evaluate("chrome.storage.sync.set({sbServers:['https://dead.example']})"); page.wait_for_timeout(300)
    open_video(BV_CHAPTER); page.wait_for_selector('#btr-sb-bar [data-source=chapter]', state='attached')
    for _ in range(30):
        if dead and sw.evaluate("chrome.storage.local.get('sbServerHealth')").get('sbServerHealth'): break
        page.wait_for_timeout(100)
    health = sw.evaluate("chrome.storage.local.get('sbServerHealth')")['sbServerHealth']
    assert len(dead) == 1 and health['https://dead.example']['fails'] == 1, (dead, health)
    open_video(BV); page.wait_for_timeout(1200); open_video(BV_PLAIN); page.wait_for_selector('#btr-sb-bar [data-source=chapter]', state='attached'); page.wait_for_timeout(600)
    assert len(dead) == 1, dead
    ok('an unreachable server gets one request, then rests (no failed request on the following video pages)')

    # --- Bilibili's rate limiter answers 412: the danmaku source rests instead of asking on every page
    # A part not asked for in this tab yet (the tab keeps what a list gave), and no list asked for in the last 30 s.
    limited = True; count = len(danmaku)
    page.evaluate("sessionStorage.removeItem('btr-sb-dm')"); sw.evaluate("chrome.storage.local.remove('sbDanmakuAt')")
    open_video(BV_DANMAKU); play_from(0)
    for _ in range(150):
        if sw.evaluate("chrome.storage.local.get('sbSourceRest')").get('sbSourceRest'): break
        page.wait_for_timeout(100)
    until = sw.evaluate("chrome.storage.local.get('sbSourceRest')")['sbSourceRest']['danmaku']
    assert len(danmaku) == count + 1 and until > time.time() * 1000 + 20 * 60e3, (danmaku[count:], until)
    open_video(BV_PLAIN); page.wait_for_selector('#btr-sb-bar [data-source=chapter]', state='attached'); open_video(BV_DANMAKU); play_from(0); page.wait_for_timeout(6500)
    assert len(danmaku) == count + 1, danmaku[count:]
    assert not any('comment.bilibili.com' in u for u in danmaku)
    ok('when Bilibili answers 412 the danmaku source rests for half an hour: one request, no retry through another address')

    errs = [e for e in errors if 'btr' in e.lower() or 'sponsor' in e.lower()]
    assert not errs, errs
    ok('no page errors from the feature')
    ctx.close()
(ROOT / 'tests/browser-sponsorblock-fixture-results.json').write_text(json.dumps(results, ensure_ascii=False, indent=1))
print(f'{len(results)} passed')
