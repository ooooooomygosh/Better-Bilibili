"""Installed MV3 test for 标签页省内存: real tabs, real chrome.tabs.discard, headless, local pages only.

Two runs of the same scenario:
  full   a copy of the extension whose manifest grants `tabs`, `scripting` and the local hosts up front (what the user gets
         after clicking the optional grants): whitelist and the unsaved-input guard are live.
  plain  the shipped manifest, no optional grants: tabs.query has no URLs, the core still sleeps idle tabs, and a whitelist
         that cannot be checked makes it sleep nothing.
Idle time is simulated by handing the worker a `now` 40 minutes ahead (sweep({now})); the real alarm path is exercised too.
Total browser memory (resident size of every process that carries the profile path) is measured before and after.
"""
import json, os, pathlib, shutil, subprocess, tempfile, threading, time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from playwright.sync_api import sync_playwright

ROOT = pathlib.Path(__file__).resolve().parents[1]
results = []
def ok(name, **extra):
    results.append({'test': name, 'passed': True, **extra}); print('PASS', name, extra or '', flush=True)

BLOB_MB = 48
def page(n):
    return f'<!doctype html><title>tab {n}</title><body>tab {n}<script>const a=new Float64Array({BLOB_MB}*131072);for(let i=0;i<a.length;i+=512)a[i]=i;window.keep=a</script>'
AUDIO = '<!doctype html><title>audio</title><body>sound<script>const c=new AudioContext(),o=c.createOscillator(),g=c.createGain();g.gain.value=.001;o.connect(g);g.connect(c.destination);o.start();c.resume();addEventListener("click",()=>c.resume())</script>'
FORM = '<!doctype html><title>form</title><body><textarea id=t></textarea><script>window.keep=new Float64Array(2e6)</script>'

class H(BaseHTTPRequestHandler):
    def do_GET(self):
        path = self.path.split('?')[0]
        body = AUDIO if path == '/audio' else FORM if path == '/form' else page(path.strip('/'))
        self.send_response(200); self.send_header('content-type', 'text/html; charset=utf-8'); self.end_headers(); self.wfile.write(body.encode())
    def log_message(self, *a): pass
srv = ThreadingHTTPServer(('127.0.0.1', 0), H); PORT = srv.server_address[1]
threading.Thread(target=srv.serve_forever, daemon=True).start()

def rss_mb(profile, settle=3.0):
    time.sleep(settle)
    xs = []
    for _ in range(3):
        xs.append(_rss(profile)); time.sleep(0.7)
    return sorted(xs)[1]

def _rss(profile):
    out = subprocess.run(['ps', '-axo', 'rss=,command='], capture_output=True, text=True, errors='replace').stdout
    return round(sum(int(l.split(None, 1)[0]) for l in out.splitlines() if profile in l) / 1024)

def patched_copy(dst):
    shutil.copytree(ROOT, dst, ignore=shutil.ignore_patterns('tests', 'docs'))
    m = json.loads((dst / 'manifest.json').read_text())
    m['permissions'] += [p for p in ['tabs', 'scripting'] if p not in m['permissions']]; m.pop('optional_permissions', None)
    m['host_permissions'] = ['https://*/*', 'http://127.0.0.1/*', 'http://localhost/*']
    (dst / 'manifest.json').write_text(json.dumps(m))

IDS = 'async()=>(await chrome.tabs.query({})).map(t=>t.id)'
# A discarded tab can come back under a new id, so tabs are followed by their place in the strip.

def scenario(p, label, ext_dir):
    profile = tempfile.mkdtemp(prefix='btr-ts-')
    exe = os.environ.get('CHROMIUM_PATH') or None
    ctx = p.chromium.launch_persistent_context(profile, executable_path=exe, channel=None if exe else 'chromium', headless=False,
        args=['--headless=new', '--mute-audio', f'--disable-extensions-except={ext_dir}', f'--load-extension={ext_dir}', '--autoplay-policy=no-user-gesture-required'])
    try:
        sw = ctx.service_workers[0] if ctx.service_workers else ctx.wait_for_event('serviceworker')
        time.sleep(1.5)
        for pg in ctx.pages:                       # the install tour opens by itself; close it before counting tabs
            if pg.url.startswith('chrome-extension://') or pg.url == 'about:blank':
                if len(ctx.pages) > 1: pg.close()
        cfg = lambda **kw: sw.evaluate('s=>chrome.storage.sync.set({tabSaver:s})', kw)
        pin = lambda ix, props: sw.evaluate('async a=>{const [t]=await chrome.tabs.query({index:a[0]});return chrome.tabs.update(t.id,a[1])}', [ix, props])
        state = lambda: {t['index']: t for t in sw.evaluate('async()=>(await chrome.tabs.query({})).map(t=>({index:t.index,id:t.id,discarded:t.discarded,pinned:t.pinned,audible:t.audible,active:t.active}))')}
        base, other = f'http://127.0.0.1:{PORT}', f'http://localhost:{PORT}'
        tab, pages = {}, {}
        def open_(url, key):
            before = set(sw.evaluate(IDS)); pg = ctx.new_page(); pg.goto(url); pages[key] = pg
            nid = (set(sw.evaluate(IDS)) - before).pop()
            tab[key] = nid
        for i in range(1, 5): open_(f'{base}/{i}', f'idle{i}')
        open_(f'{base}/pinned', 'pinned'); open_(f'{other}/kept', 'kept'); open_(f'{base}/audio', 'audio'); open_(f'{base}/form', 'form'); open_(f'{base}/front', 'front')
        pages['form'].fill('#t', 'half-written reply')
        pages['audio'].click('body')
        sw.evaluate('id=>chrome.tabs.update(id,{pinned:true})', tab['pinned'])
        sw.evaluate('id=>chrome.tabs.update(id,{active:true})', tab['front'])
        tab = {k: sw.evaluate('async id=>(await chrome.tabs.get(id)).index', i) for k, i in tab.items()}   # pinning moved the strip
        time.sleep(2.0)
        print(f'[{label}] audible:', state()[tab['audio']]['audible'], flush=True)
        far = 'Date.now()+40*60000'
        sweep = lambda extra='': sw.evaluate(f'()=>__BTR_TAB_SAVER__.sweep({{now:{far}{extra}}})')
        asleep = lambda: (lambda st: sorted(k for k, i in tab.items() if st[i]['discarded']))(state())

        # Off by default: nothing happens even 40 minutes on.
        assert sweep()['slept'] == 0 and asleep() == [], 'off by default'
        ok(f'{label}: off by default, nothing sleeps')
        has_alarm = lambda: sw.evaluate('async()=>!!(await chrome.alarms.get("btr-tab-saver"))')
        assert not has_alarm(); ok(f'{label}: no alarm while off')

        before_mb = rss_mb(profile)
        if label == 'full':
            cfg(enabled=True, idleMin=30, pressure=False, guardForms=True, whitelist=['localhost'])
        else:
            cfg(enabled=True, idleMin=30, pressure=False)
        time.sleep(0.5)
        assert has_alarm(), 'alarm exists once on'; ok(f'{label}: turning it on creates the alarm')
        r = sweep()
        time.sleep(1.0)
        slept = asleep()
        expect = ['idle1', 'idle2', 'idle3', 'idle4']
        # Tests run muted, so Chrome may not report the audio tab as audible; then it is just another idle tab.
        # The audible rule itself is covered in tab-saver-core.test.cjs.
        if not state()[tab['audio']]['audible']:
            expect += ['audio']
        if label == 'plain':
            expect += ['kept']   # no addresses, no whitelist set: nothing tells it apart from the others
            expect += ['form']   # no scripting grant: no unsaved-input guard
        assert slept == sorted(expect), (slept, sorted(expect), r)
        for key in ('pinned', 'audio', 'front'):
            if key == 'audio' and 'audio' in expect:
                continue
            assert key not in slept, key
        ok(f'{label}: idle tabs sleep, pinned / audible / active stay awake', slept=slept)
        if label == 'full':
            assert 'kept' not in slept; ok('full: whitelisted host (localhost) stays awake')
            assert 'form' not in slept; ok('full: a tab with typed-in text stays awake')
            # The page really kept its text and is still alive.
            assert pages['form'].input_value('#t') == 'half-written reply'
        after_mb = rss_mb(profile)
        print(f'[{label}] browser memory: {before_mb} MB -> {after_mb} MB ({before_mb - after_mb} MB freed by sleeping {len(slept)} tabs)', flush=True)
        assert after_mb < before_mb, 'memory goes down'
        ok(f'{label}: total browser memory before/after', before_mb=before_mb, after_mb=after_mb, freed_mb=before_mb - after_mb, tabs_slept=len(slept))

        # A sleeping tab wakes when clicked and its page loads again.
        pin(tab['idle1'], {'active': True}); time.sleep(1.5)
        assert not state()[tab['idle1']]['discarded']; ok(f'{label}: a slept tab wakes on click')

        # Right now nothing is idle yet: a sweep at the real time sleeps nothing, however many tabs are open.
        assert sw.evaluate('()=>__BTR_TAB_SAVER__.sweep()')['slept'] == 0; ok(f'{label}: a sweep before the idle time is up does nothing')

        # Manual: 现在让其他标签页休眠 (one window).
        pin(tab['front'], {'active': True}); time.sleep(0.5)
        win = sw.evaluate('async()=>(await chrome.windows.getLastFocused({windowTypes:["normal"]})).id')
        n = sw.evaluate('w=>__BTR_TAB_SAVER__.sleepOthers(w)', win)
        assert 'front' not in asleep() and 'pinned' not in asleep(); ok(f'{label}: 现在让其他标签页休眠 spares the front and the pinned tab', slept_now=n)

        if label == 'plain':
            # A whitelist that cannot be checked protects nothing, so the worker sleeps nothing.
            pin(tab['idle2'], {'active': True}); time.sleep(0.5)
            pin(tab['front'], {'active': True}); time.sleep(0.5)
            cfg(enabled=True, idleMin=30, pressure=False, whitelist=['example.com'])
            before = len(asleep()); sweep(); time.sleep(1)
            assert len(asleep()) == before; ok('plain: a whitelist without the tabs grant makes the worker sleep nothing')

        # Options / popup pages: toggle writes the setting and the worker's alarm follows.
        cfg(enabled=False); time.sleep(0.5)
        assert not has_alarm(); ok(f'{label}: turning it off clears the alarm')
        ext_id = sw.url.split('/')[2]
        errs = []
        op = ctx.new_page(); op.on('pageerror', lambda e: errs.append(str(e))); op.goto(f'chrome-extension://{ext_id}/ui/options.html#tabs'); op.wait_for_selector('#tsOptEnabled', state='attached')
        op.locator('#tsOptEnabled').evaluate('e=>e.click()'); time.sleep(0.6)
        saved = sw.evaluate('async()=>(await chrome.storage.sync.get("tabSaver")).tabSaver')
        assert saved['enabled'] is True and has_alarm(); ok(f'{label}: options switch turns it on (storage + alarm)')
        op.select_option('#tsIdle', '60'); time.sleep(0.4)
        assert sw.evaluate('async()=>(await chrome.storage.sync.get("tabSaver")).tabSaver.idleMin') == 60; ok(f'{label}: options idle time saved')
        assert 'ts-' in op.content() and op.locator('#tsCount').inner_text().endswith('个标签页在休眠'); ok(f'{label}: options shows the sleeping count')
        if label == 'full':
            op.fill('#tsHost', 'https://www.Example.org/x'); op.press('#tsHost', 'Enter'); time.sleep(0.6)
            assert 'example.org' in sw.evaluate('async()=>(await chrome.storage.sync.get("tabSaver")).tabSaver.whitelist') and op.locator('#tsList li').count() == 1
            op.locator('#tsList li button').click(); time.sleep(0.5)
            assert op.locator('#tsList li').count() == 0; ok('full: whitelist add (Enter) and remove in the options page')
        pp = ctx.new_page(); pp.on('pageerror', lambda e: errs.append(str(e))); pp.goto(f'chrome-extension://{ext_id}/ui/popup.html'); pp.wait_for_selector('#tsHint')
        time.sleep(0.5)
        assert '个标签页在休眠' in pp.locator('#tsHint').inner_text() and pp.locator('#tsEnabled').is_checked(); ok(f'{label}: popup row shows count and switch state')
        assert not errs, errs; ok(f'{label}: no script errors on the options and popup pages')
        return {'before_mb': before_mb, 'after_mb': after_mb}
    finally:
        ctx.close(); shutil.rmtree(profile, ignore_errors=True)

mem = {}
with sync_playwright() as p:
    tmp = pathlib.Path(tempfile.mkdtemp(prefix='btr-ts-ext-'))
    try:
        patched_copy(tmp / 'ext')
        mem['full'] = scenario(p, 'full', tmp / 'ext')
        mem['plain'] = scenario(p, 'plain', ROOT)
    finally:
        shutil.rmtree(tmp, ignore_errors=True)
srv.shutdown()
out = ROOT / 'tests/browser-tab-saver-results.json'
out.write_text(json.dumps({'passed': len(results), 'memory_mb': mem, 'results': results}, indent=1, ensure_ascii=False))
print(f'{len(results)} checks passed; memory (MB, resident, all browser processes):', json.dumps(mem))
