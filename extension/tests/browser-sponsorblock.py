"""空降助手 end-to-end: the unpacked extension in Chromium on REAL Bilibili video pages.
BV1Yo3sz6EbG carries a known community segment (sponsor 30.0–45.979 s) on the servers listed in sb-core.js.
Also checks that chapters and danmaku are read from Bilibili itself, that no lookup is sent when no server is
configured, the popup switch and the welcome choice.
Run: python tests/browser-sponsorblock.py (needs network and Playwright's Chromium; set BTR_CHROME to use a
Chrome for Testing binary headless). SB_CHAPTER_BV / SB_DANMAKU_BV pick other videos for the source checks."""
import json, os, pathlib, re, sys, tempfile, time, urllib.parse
from playwright.sync_api import sync_playwright
ROOT = pathlib.Path(__file__).resolve().parents[1]
BV, START, END = os.environ.get('SB_BV', 'BV1Yo3sz6EbG'), 30.0, 45.979
CHAPTER_BV, DANMAKU_BV = os.environ.get('SB_CHAPTER_BV', 'BV1bFCgzKEfm'), os.environ.get('SB_DANMAKU_BV', 'BV1SVkHzwEPF')
DEFAULT_SERVERS = json.loads('[' + re.search(r"DEFAULT_SERVERS = Object\.freeze\(\[(.*?)\]\)", (ROOT / 'src/sb-core.js').read_text()).group(1).replace("'", '"') + ']')
results = []
def ok(n): results.append({'test': n, 'passed': True}); print('PASS', n, flush=True)
SR = "document.getElementById('btr-sb')?.shadowRoot"
def launch(p):
    args = [f'--disable-extensions-except={ROOT}', f'--load-extension={ROOT}', '--autoplay-policy=no-user-gesture-required', '--no-sandbox', '--mute-audio']
    exe = os.environ.get('BTR_CHROME')
    if exe: return p.chromium.launch_persistent_context(tempfile.mkdtemp(), executable_path=exe, headless=False, viewport={'width': 1400, 'height': 900}, args=['--headless=new', *args])
    return p.chromium.launch_persistent_context(tempfile.mkdtemp(), channel='chromium', headless=True, viewport={'width': 1400, 'height': 900}, args=args)
with sync_playwright() as p:
    try:
        ctx = launch(p)
        sw = ctx.service_workers[0] if ctx.service_workers else ctx.wait_for_event('serviceworker', timeout=15000)
        ext = sw.url.split('/')[2]
        for pg in list(ctx.pages):
            if 'welcome.html' in pg.url: welcome = pg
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
        # --- real video page
        page = ctx.new_page(); errors = []; page.on('pageerror', lambda e: errors.append(str(e)))
        seen, failed = [], []
        page.on('response', lambda r: seen.append((r.status, r.url)) if any(k in r.url for k in ('/api/skipSegments', '/x/player/v2', '/dm/list.so')) else None)
        page.on('requestfailed', lambda r: failed.append(r.url) if '/api/skipSegments' in r.url else None)
        lookups = lambda: [(st, u) for st, u in seen if '/api/skipSegments/' in u]
        def visit(bv):
            # Overseas IPs are redirected to /zh-Hans/video/… shortly after load: wait until the address stays put.
            page.bring_to_front()
            page.goto(f'https://www.bilibili.com/video/{bv}/', wait_until='domcontentloaded', timeout=60000)
            last, same = page.url, 0
            while same < 6:
                page.wait_for_timeout(500)
                same = same + 1 if page.url == last else 0
                last = page.url
            assert bv in page.url, page.url
        visit(BV)
        page.wait_for_function("Number(document.documentElement.dataset.btrSbSegments)>=1", timeout=45000)
        status, url = lookups()[0]; host = urllib.parse.urlparse(url).netloc
        assert status == 200 and BV not in url and 'bsbsb.top' not in host and not failed, (lookups(), failed)
        ok(f'segments fetched from the live community server {host} by hash prefix for {BV} (cid-matched), no failed lookups')
        page.wait_for_function("document.querySelector('.bpx-player-progress-schedule #btr-sb-bar .btr-sb-seg[data-category=sponsor][data-source=server]')", timeout=45000)
        left = page.evaluate("document.querySelector('#btr-sb-bar .btr-sb-seg').style.left")
        ok(f'progress-bar marker drawn inside B 站 progress bar (left={left})')
        page.wait_for_function("(()=>{const v=document.querySelector('.bpx-player-video-wrap video, video');return v&&v.readyState>=1&&v.duration>60})()", timeout=60000)
        page.evaluate(f"(()=>{{const v=document.querySelector('.bpx-player-video-wrap video, video');v.muted=true;v.currentTime={START+1};v.play().catch(()=>{{}});}})()")
        page.wait_for_function(f"document.querySelector('.bpx-player-video-wrap video, video').currentTime>={END-0.2}", timeout=20000)
        page.wait_for_function(f"{SR}?.querySelector('.toast [data-act=undo]')", timeout=5000)
        title = page.evaluate(f"{SR}.querySelector('.toast b').textContent")
        assert '赞助' in title, title
        # Styling comes from BiliThrottle tokens
        st = page.evaluate(f"(()=>{{const t={SR}.querySelector('.toast'),b={SR}.querySelector('.toast [data-act=undo]'),r={SR}.querySelector('.root');return {{tok:getComputedStyle(r).getPropertyValue('--btr-brand').trim(),font:getComputedStyle(t).fontFamily,radius:getComputedStyle(t).borderRadius}}}})()")
        assert st['tok'] in ('#39745f', '#a2d2be') and 'PingFang SC' in st['font'] and st['radius'] == '12px', st
        ok(f'auto-skipped sponsor segment; toast "{title}" uses BiliThrottle tokens ({st["tok"]}, {st["radius"]})')
        page.evaluate(f"{SR}.querySelector('.toast [data-act=undo]').click()")
        page.wait_for_timeout(1500)
        t = page.evaluate("document.querySelector('.bpx-player-video-wrap video, video').currentTime")
        assert START - 0.5 <= t < END - 1, t
        ok(f'undo returns to segment start and does not re-skip (t={t:.1f}s after 1.5 s)')
        # --- marking by hand on the real player: typing in the card must not trigger B 站's own shortcuts
        V = "document.querySelector('.bpx-player-video-wrap video, video')"
        page.evaluate(f"{V}.pause()"); page.wait_for_timeout(400)
        page.keyboard.press(';')
        page.wait_for_function(f"{SR}?.querySelector('.card .times input')", timeout=5000)
        state = lambda: page.evaluate(f"(()=>{{const v={V};return [v.paused, v.muted, Math.round(v.currentTime*10)/10, !!document.fullscreenElement]}})()")
        before = state()
        box = page.locator('#btr-sb .card .times input').nth(1)
        box.click(); box.type('0:40'); box.press('ArrowRight'); box.press('ArrowLeft'); box.press('Space'); box.type('fmd'); page.wait_for_timeout(600)
        assert state() == before, (before, state())
        page.evaluate(f"{SR}.querySelector('.card .acts button').click()")
        page.wait_for_function(f"!{SR}.querySelector('.card')")
        assert not sw.evaluate("chrome.storage.local.get('sbLocalSegments')").get('sbLocalSegments')
        ok(f'";" opens the mark card on the real player; typing a time (arrows, space, f, m, d) leaves the player alone {before}; cancel saves nothing')
        # --- popup switch: instant, no reload
        popup = ctx.new_page(); popup.goto(f'chrome-extension://{ext}/ui/popup.html')
        popup.wait_for_selector('#sbEnabled'); assert popup.is_checked('#sbEnabled')
        assert popup.evaluate("getComputedStyle(document.querySelector('#sbEnabled').closest('.switch')).position") != ''
        popup.click('.sb-row .switch'); popup.wait_for_timeout(200)
        assert not popup.is_checked('#sbEnabled')
        page.wait_for_function("!document.getElementById('btr-sb-bar')", timeout=3000)
        ok('popup one-click switch turns 空降助手 off and markers vanish without reload')
        popup.click('.sb-row .switch')
        page.wait_for_function("document.getElementById('btr-sb-bar')", timeout=8000)
        ok('switching back on restores markers live')
        popup.close(); page.bring_to_front()
        # --- sources that need no server, read from Bilibili itself (no login)
        def settled(expr, timeout=45000):
            # Overseas IPs get redirected to /zh-Hans/video/…; a value read across that navigation is read again.
            for _ in range(4):
                try: return page.wait_for_function(expr, timeout=timeout).json_value()
                except Exception as e:
                    if 'context was destroyed' not in str(e): raise
            raise AssertionError(f'page kept navigating: {expr}')
        visit(CHAPTER_BV)
        n = settled("Number(document.documentElement.dataset.btrSbChapters)>=1 && document.documentElement.dataset.btrSbChapters")
        assert any(st == 200 and '/x/player/v2' in u and 'w_rid' not in u for st, u in seen), seen
        ok(f'uploader chapters of {CHAPTER_BV} read from the player API without login or wbi signature ({n} chapters)')
        # --- no server configured: no lookup leaves the browser
        sw.evaluate("chrome.storage.sync.set({sbUseDefaultServers:false})"); page.wait_for_timeout(500)
        before = len(lookups())
        visit(BV)
        settled("document.documentElement.dataset.btrSbChapters"); page.wait_for_timeout(1500)
        assert len(lookups()) == before and not failed and settled("document.documentElement.dataset.btrSbSegments") == '0', (lookups()[before:], failed)
        ok('with the built-in servers switched off and none added, the video page sends no segment lookup and nothing fails')
        # --- every built-in server, one at a time, from the page (so CORS is really exercised)
        for server in DEFAULT_SERVERS:
            before = len(lookups())
            sw.evaluate(f"chrome.storage.sync.set({{sbUseDefaultServers:false, sbServers:[{json.dumps(server)}]}})")
            page.wait_for_function("document.querySelector('#btr-sb-bar .btr-sb-seg[data-source=server]')", timeout=20000)
            status, url = lookups()[-1]
            assert len(lookups()) == before + 1 and status == 200 and url.startswith(server + '/api/skipSegments/') and not failed, (lookups()[before:], failed)
            sw.evaluate("chrome.storage.sync.set({sbServers:[]})")
            page.wait_for_function("!document.getElementById('btr-sb-bar')", timeout=8000)
            ok(f'built-in server {server} answers the lookup from a bilibili.com page (CORS ok) with the known segment')
        sw.evaluate("chrome.storage.sync.set({sbUseDefaultServers:true})")
        page.wait_for_function("Number(document.documentElement.dataset.btrSbSegments)>=1", timeout=20000)
        ok('switching the built-in servers back on brings the segment back on the open page')
        # dark mode follow
        page.evaluate("document.documentElement.classList.add('bili_dark')")
        errs = [e for e in errors if 'btr' in e.lower() or 'sponsor' in e.lower()]
        assert not errs, errs
        ok('no page errors from the feature')
        # --- danmaku last: this endpoint is the first one Bilibili rate-limits
        visit(DANMAKU_BV)
        try: got = settled("/^\\d+:\\d+$/.test(document.documentElement.dataset.btrSbDanmaku||'') && document.documentElement.dataset.btrSbDanmaku")
        except Exception: raise AssertionError(f"danmaku not read (412 = Bilibili is rate-limiting this IP, try again later): {[x for x in seen if '/dm/list.so' in x[1]]}")
        total, pointing = got.split(':')
        assert int(total) > 100, total
        ok(f'danmaku of {DANMAKU_BV} read from the public XML list without login ({total} danmaku, {pointing} pointing at a time)')
        ctx.close()
    except Exception as e:
        results.append({'test': 'run aborted', 'passed': False, 'reason': str(e).splitlines()[0][:300]}); print('FAIL', str(e).splitlines()[0][:300], flush=True)
(ROOT / 'tests/browser-sponsorblock-results.json').write_text(json.dumps(results, ensure_ascii=False, indent=1))
print(f"{sum(r['passed'] for r in results)} passed, {sum(not r['passed'] for r in results)} failed")
sys.exit(0 if all(r['passed'] for r in results) else 1)
