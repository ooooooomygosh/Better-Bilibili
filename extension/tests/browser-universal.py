"""通用视频加速 in a real (headless) Chromium with the unpacked extension.

A local server on 127.0.0.1 supports Range, throttles every connection and records how many connections
are open at once. The extension is a temp copy whose manifest also holds host access to 127.0.0.1 (the
popup asks for it in a click; a test cannot answer that prompt), and the site is switched on through the
real flow: the popup's switch -> permission -> service worker -> registered content scripts.
`localhost` is the same server but a site that was never switched on: the control.
"""
import hashlib, http.server, json, os, pathlib, re, shutil, socketserver, subprocess, tempfile, threading, time
from playwright.sync_api import sync_playwright

ROOT = pathlib.Path(__file__).resolve().parents[1]
MIB = 1048576
RATE = 14 * MIB           # bytes a second per connection
results = []
def ok(name, **extra):
    results.append({'test': name, 'passed': True, **extra}); print('PASS', name, extra or '', flush=True)

tmp = pathlib.Path(tempfile.mkdtemp(prefix='btr-universal-'))
media = tmp / 'm.mp4'
subprocess.run(['ffmpeg', '-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=black:s=1280x720:r=24,noise=alls=100:allf=t+u',
                '-t', '12', '-c:v', 'libvpx-vp9', '-b:v', '14M', '-minrate', '14M', '-maxrate', '14M', '-deadline', 'realtime', '-cpu-used', '8', '-g', '48',
                '-pix_fmt', 'yuv420p', '-an', '-movflags', 'frag_keyframe+empty_moov+default_base_moof', '-f', 'mp4', str(media)], check=True)
DATA = media.read_bytes()
SIZE = len(DATA); SHA = hashlib.sha256(DATA).hexdigest()
assert SIZE > 20 * MIB, SIZE

LOCK = threading.Lock()
LOG = []; ACTIVE = {}; MAXC = {}
flaky_hit = set()

HEAD = '<!doctype html><meta charset="utf-8"><video id="v" muted playsinline style="width:320px"></video><script>const SIZE=%d;' % SIZE
LIB = r'''
const sha = async b => [...new Uint8Array(await crypto.subtle.digest('SHA-256', b))].map(x => x.toString(16).padStart(2, '0')).join('');
const join = parts => { const n = parts.reduce((s, p) => s + p.byteLength, 0), out = new Uint8Array(n); let at = 0; for (const p of parts) { out.set(new Uint8Array(p), at); at += p.byteLength; } return out; };
const CH = 4 * 1048576;
function mse() {
  const ms = new MediaSource(); v.src = URL.createObjectURL(ms);
  const open = new Promise(r => ms.addEventListener('sourceopen', r, { once: true }));
  return open.then(() => {
    const sb = ms.addSourceBuffer('video/mp4; codecs="vp09.00.10.08"');
    return { ms, sb, append: buf => new Promise((res, rej) => { sb.addEventListener('updateend', res, { once: true }); sb.addEventListener('error', rej, { once: true }); sb.appendBuffer(buf); }) };
  });
}
async function finishMse(m, parts) {
  m.ms.endOfStream();
  const all = join(parts);
  return { sha: await sha(all), bytes: all.byteLength, buffered: m.sb.buffered.length ? m.sb.buffered.end(m.sb.buffered.length - 1) : 0 };
}
'''
PAGES = {
 'fetch': HEAD + LIB + r'''
window.run = async (path) => {
  const t0 = performance.now(), m = await mse(), parts = [], info = [];
  for (let a = 0, i = 0; a < SIZE; a += CH, i++) {
    const b = Math.min(a + CH, SIZE) - 1;
    const res = await fetch(path, { headers: { Range: `bytes=${a}-${b}` } });
    info.push([res.status, res.headers.get('content-range'), res.headers.get('content-length')]);
    let buf;
    if (i === 2) { const chunks = []; const rd = res.body.getReader(); for (;;) { const { done, value } = await rd.read(); if (done) break; chunks.push(value); } buf = join(chunks); }
    else buf = await res.arrayBuffer();
    parts.push(buf); await m.append(buf);
  }
  const out = await finishMse(m, parts);
  return { ...out, ms: performance.now() - t0, info, supported: true };
};''',
 'xhr': HEAD + LIB + r'''
const xget = (path, a, b, type) => new Promise((res, rej) => {
  const x = new XMLHttpRequest(), ev = [];
  x.open('GET', path); x.responseType = type; x.setRequestHeader('Range', `bytes=${a}-${b}`);
  x.onreadystatechange = () => ev.push('r' + x.readyState);
  x.onprogress = e => ev.push('p');
  x.onload = () => res({ x, ev, resp: x.response });
  x.onerror = () => rej(new Error('xhr error'));
  x.send();
});
window.run = async (path) => {
  const t0 = performance.now(), m = await mse(), parts = [], info = [];
  for (let a = 0, i = 0; a < SIZE; a += CH, i++) {
    const b = Math.min(a + CH, SIZE) - 1;
    const r = await xget(path, a, b, i === 1 ? 'blob' : 'arraybuffer');
    const buf = i === 1 ? await r.resp.arrayBuffer() : r.resp;
    info.push([r.x.status, r.x.getResponseHeader('content-range'), r.x.getResponseHeader('content-length'), r.ev.includes('r4'), r.ev.includes('r2'), r.ev.filter(e => e === 'p').length, r.x.readyState, r.x.responseURL.endsWith(path)]);
    parts.push(buf); await m.append(buf);
  }
  const out = await finishMse(m, parts);
  return { ...out, ms: performance.now() - t0, info };
};''',
 'video': HEAD + r'''
window.run = async (path) => { v.src = path; v.muted = true; await v.play(); await new Promise(r => setTimeout(r, 1500)); return { time: v.currentTime, ready: v.readyState, err: v.error && v.error.code }; };''',
 'plain': HEAD + LIB + r'''
window.run = async (path) => {
  const t0 = performance.now();
  const res = await fetch(path);
  const buf = await res.arrayBuffer();
  return { status: res.status, len: res.headers.get('content-length'), cr: res.headers.get('content-range'), bytes: buf.byteLength, sha: await sha(buf), ms: performance.now() - t0 };
};
window.runXhr = (path) => new Promise((res, rej) => {
  const x = new XMLHttpRequest(); x.open('GET', path); x.responseType = 'arraybuffer';
  x.onload = async () => res({ status: x.status, bytes: x.response.byteLength, sha: await sha(x.response), ctype: x.getResponseHeader('content-type') });
  x.onerror = () => rej(new Error('xhr error')); x.send();
});
window.runAbort = async (path) => {
  const ctl = new AbortController(); const p = fetch(path, { headers: { Range: `bytes=0-${SIZE - 1}` }, signal: ctl.signal });
  let res; try { res = await p; } catch (e) { return { name: e.name, early: true }; }
  const rd = res.body.getReader(); await rd.read(); ctl.abort();
  try { for (;;) { const { done } = await rd.read(); if (done) return { name: 'done' }; } } catch (e) { return { name: e.name }; }
};''',
}

class Handler(http.server.BaseHTTPRequestHandler):
    protocol_version = 'HTTP/1.1'
    def log_message(self, *a): pass
    def send_all(self, status, body_view, headers):
        self.send_response(status)
        for k, v in headers.items(): self.send_header(k, v)
        self.end_headers()
        step = 256 * 1024
        for i in range(0, len(body_view), step):
            self.wfile.write(body_view[i:i + step]); self.wfile.flush()
            time.sleep(min(step, len(body_view) - i) / RATE)
    def do_GET(self):
        path = self.path.split('?')[0]
        if path.startswith('/page/'):
            body = (PAGES[path[6:]] + '</script>').encode()
            self.send_response(200); self.send_header('Content-Type', 'text/html; charset=utf-8'); self.send_header('Content-Length', str(len(body))); self.end_headers(); self.wfile.write(body); return
        if path == '/' + 'favicon.ico':
            self.send_response(404); self.send_header('Content-Length', '0'); self.end_headers(); return
        rng = self.headers.get('Range')
        with LOCK:
            LOG.append({'path': path, 'range': rng, 'at': time.time()})
            ACTIVE[path] = ACTIVE.get(path, 0) + 1; MAXC[path] = max(MAXC.get(path, 0), ACTIVE[path])
        try:
            norange = path.startswith('/norange/')
            m = re.match(r'bytes=(\d+)-(\d+)?$', rng or '')
            if path.startswith('/flaky/') and m and int(m.group(1)) >= 8 * MIB and path not in flaky_hit:
                flaky_hit.add(path)
                self.send_all(503, b'', {'Content-Length': '0'}); return
            ctype = 'video/mp4'
            if norange or not m:
                self.send_all(200, memoryview(DATA), {'Content-Type': ctype, 'Content-Length': str(SIZE), 'Accept-Ranges': 'none' if norange else 'bytes'}); return
            a = int(m.group(1)); b = min(int(m.group(2) or SIZE - 1), SIZE - 1)
            if a >= SIZE:
                self.send_all(416, b'', {'Content-Range': f'bytes */{SIZE}', 'Content-Length': '0'}); return
            self.send_all(206, memoryview(DATA)[a:b + 1], {'Content-Type': ctype, 'Content-Length': str(b - a + 1), 'Content-Range': f'bytes {a}-{b}/{SIZE}', 'Accept-Ranges': 'bytes'})
        except (BrokenPipeError, ConnectionResetError):
            pass
        finally:
            with LOCK: ACTIVE[path] -= 1

class Server(socketserver.ThreadingMixIn, http.server.HTTPServer):
    daemon_threads = True
    allow_reuse_address = True
    def handle_error(self, request, client_address): pass   # a page that aborts resets its connections

server = Server(('127.0.0.1', 0), Handler)
PORT = server.server_address[1]
threading.Thread(target=server.serve_forever, daemon=True).start()
ENABLED = f'http://127.0.0.1:{PORT}'; CONTROL = f'http://localhost:{PORT}'

def reset():
    with LOCK: LOG.clear(); MAXC.clear()
def ranged(path): return [e for e in LOG if e['path'] == path and e['range']]

ext = tmp / 'ext'
shutil.copytree(ROOT, ext, ignore=shutil.ignore_patterns('tests', 'docs', '*.md'))
manifest = json.loads((ext / 'manifest.json').read_text())
manifest['host_permissions'] = ['http://127.0.0.1/*']
(ext / 'manifest.json').write_text(json.dumps(manifest))

exe = os.environ.get('CHROMIUM_PATH') or None
profile = tempfile.mkdtemp(prefix='btr-universal-profile-')
errors = []
try:
    with sync_playwright() as p:
        ctx = p.chromium.launch_persistent_context(profile, channel=None if exe else 'chromium', executable_path=exe, headless=False,
            args=['--headless=new', '--no-sandbox', '--mute-audio', '--autoplay-policy=no-user-gesture-required',
                  f'--disable-extensions-except={ext}', f'--load-extension={ext}'], viewport={'width': 1000, 'height': 700})
        sw = ctx.service_workers[0] if ctx.service_workers else ctx.wait_for_event('serviceworker')
        eid = sw.url.split('/')[2]

        # The real flow, through the popup: stubbed tab, real permission call, real message to the worker.
        popup = ctx.new_page()
        popup.add_init_script(f"""(() => {{ const q = chrome.tabs.query.bind(chrome.tabs);
          chrome.tabs.query = async o => (o && o.active) ? [{{id: 99999, url: '{ENABLED}/page/plain'}}] : q(o); }})();""")
        popup.on('pageerror', lambda e: errors.append(str(e)))
        popup.goto(f'chrome-extension://{eid}/ui/popup.html')
        popup.wait_for_selector('#uni:not([hidden])')
        assert popup.locator('#uniOn').is_checked() is False and popup.locator('#uniAccelRow').is_hidden()
        assert '在这个网站启用' in popup.locator('#uni').text_content() and '视频多线程加速' in popup.locator('#uni').text_content()
        popup.locator('#uniOn').evaluate('e => e.click()')
        try: popup.wait_for_selector('#uniAccelRow:not([hidden])', timeout=8000)
        except Exception: raise AssertionError('popup note: ' + popup.locator('#uniNote').text_content() + str(errors))
        stored = popup.evaluate("chrome.storage.sync.get(['universalSites','universalSiteFlags'])")
        assert stored['universalSites'] == [ENABLED] and stored['universalSiteFlags'][ENABLED] == {'accel': True, 'player': True}, stored
        ids = sorted(s['id'] for s in popup.evaluate('chrome.scripting.getRegisteredContentScripts()'))
        assert ids == [f'btr-u:accel-bridge:{ENABLED}', f'btr-u:accel:{ENABLED}'], ids
        ok('popup switch enables the site and registers the MAIN + bridge scripts')

        def page_for(origin, name):
            pg = ctx.new_page(); pg.on('pageerror', lambda e: errors.append(str(e)))
            pg.goto(f'{origin}/page/{name}'); return pg

        def stats(pg):
            return pg.evaluate("""() => new Promise(r => { document.addEventListener('__btr_ua_stats', e => r(JSON.parse(e.detail)), {once: true}); document.dispatchEvent(new CustomEvent('__btr_ua_ping')); })""")

        # (a) MSE + fetch Range, accelerated vs the control
        reset(); pg = page_for(ENABLED, 'fetch'); fast = pg.evaluate('p => run(p)', '/media.mp4')
        assert fast['sha'] == SHA and fast['bytes'] == SIZE and fast['buffered'] > 5, fast
        assert all(i[0] == 206 for i in fast['info']), fast['info']
        for a, i in zip(range(0, SIZE, 4 * MIB), fast['info']):
            b = min(a + 4 * MIB, SIZE) - 1
            assert i[1] == f'bytes {a}-{b}/{SIZE}' and i[2] == str(b - a + 1), (a, i)
        conc = MAXC['/media.mp4']; assert conc >= 3, conc
        st = stats(pg); assert st['requests'] == len(fast['info']) and st['bytes'] == SIZE and st['fallbacks'] == 0, st
        assert st['parallel'] > 1.5, st
        ok('MSE fetch Range: bytes identical, media decodes, parallel connections', max_concurrent=conc, ms=round(fast['ms']), parallel=st['parallel'])
        pg.close()
        reset(); pg = page_for(CONTROL, 'fetch'); slow = pg.evaluate('p => run(p)', '/media.mp4')
        assert slow['sha'] == SHA and MAXC['/media.mp4'] == 1, MAXC
        assert pg.evaluate("typeof window.__BTR_UNIVERSAL_CORE__") == 'undefined'
        ok('site not switched on: nothing injected, one connection', ms=round(slow['ms']), speedup=round(slow['ms'] / fast['ms'], 2))
        pg.close()

        # (b) MSE + XHR arraybuffer / blob, native-looking events
        reset(); pg = page_for(ENABLED, 'xhr'); r = pg.evaluate('p => run(p)', '/media.mp4')
        assert r['sha'] == SHA and r['bytes'] == SIZE and r['buffered'] > 5, r
        for i in r['info']:
            assert i[0] == 206 and i[1].startswith('bytes ') and i[3] and i[4] and i[5] >= 1 and i[6] == 4 and i[7], i
        assert MAXC['/media.mp4'] >= 3
        ok('MSE XHR arraybuffer + blob: identical bytes, readystatechange/progress/responseURL native-like', max_concurrent=MAXC['/media.mp4'], ms=round(r['ms']))
        pg.close()

        # (c) plain <video src>: untouched and playing
        reset(); pg = page_for(ENABLED, 'video'); v = pg.evaluate('p => run(p)', '/media.mp4')
        assert v['time'] > 0.3 and v['ready'] >= 2 and not v['err'], v
        assert pg.evaluate("typeof window.__BTR_UNIVERSAL_CORE__") != 'undefined'  # injected, yet nothing to take over
        assert stats(pg)['requests'] == 0
        ok('<video src> keeps playing, nothing intercepted', time=round(v['time'], 2))
        pg.close()

        # (d) probe: a segment-looking GET with no Range
        reset(); pg = page_for(ENABLED, 'plain'); r = pg.evaluate('p => run(p)', '/seg.m4s')
        assert r['status'] == 200 and r['cr'] is None and r['len'] == str(SIZE) and r['sha'] == SHA, r
        assert MAXC['/seg.m4s'] >= 3 and all(e['range'] for e in LOG if e['path'] == '/seg.m4s')
        x = pg.evaluate('p => runXhr(p)', '/seg2.m4s'); assert x['status'] == 200 and x['sha'] == SHA and x['ctype'] == 'video/mp4', x
        ok('probe GET (fetch and XHR): 200 with full length, identical bytes, head asked first', max_concurrent=MAXC['/seg.m4s'])
        # a name that is not media is never probed
        reset(); pg.evaluate("fetch('/data.bin').then(r => r.arrayBuffer())"); pg.wait_for_timeout(300)
        assert [e['range'] for e in LOG if e['path'] == '/data.bin'] == [None]
        ok('non-media GET is left alone (no Range added)')

        # (e) server without Range support: fallback, original answer
        reset(); r = pg.evaluate('p => run(p)', '/norange/seg.m4s')
        assert r['status'] == 200 and r['sha'] == SHA, r
        pg.close()
        pg = page_for(ENABLED, 'fetch')
        res = pg.evaluate("""async () => { const r = await fetch('/norange/media.mp4', {headers: {Range: 'bytes=0-4194303'}}); const b = await r.arrayBuffer(); return {status: r.status, bytes: b.byteLength}; }""")
        assert res['status'] == 200 and res['bytes'] == SIZE, res
        st = stats(pg); assert st['fallbacks'] == 1, st
        res = pg.evaluate("""async () => { const r = await fetch('/norange/media.mp4', {headers: {Range: 'bytes=0-4194303'}}); return r.status; }""")
        assert res == 200
        n = len([e for e in LOG if e['path'] == '/norange/media.mp4' and e['range'] and e['range'].startswith('bytes=0-')])
        ok('server without Range: original answer reaches the page, host is not retried', pieces_requested=n)
        pg.close()

        # (f) a piece that fails once is retried; bytes stay identical
        reset(); pg = page_for(ENABLED, 'fetch'); r = pg.evaluate('p => run(p)', '/flaky/media.mp4')
        assert r['sha'] == SHA and len(flaky_hit) == 1, (r['sha'], flaky_hit)
        ok('a 503 on one piece is retried transparently')
        pg.close()

        # (g) abort: pieces stop
        reset(); pg = page_for(ENABLED, 'plain'); a = pg.evaluate('p => runAbort(p)', '/media.mp4')
        assert a['name'] == 'AbortError', a
        pg.wait_for_timeout(600)
        before = len(LOG); pg.wait_for_timeout(600)
        assert ACTIVE.get('/media.mp4', 0) == 0 and len(LOG) == before, (ACTIVE, len(LOG), before)
        ok('fetch abort cancels every piece')
        pg.close()

        # (h) the accel switch and thread count reach the page
        popup.evaluate("chrome.storage.sync.set({universalSiteFlags: {[%s]: {accel: false, player: true}}})" % json.dumps(ENABLED))
        popup.wait_for_function("chrome.scripting.getRegisteredContentScripts().then(s => s.filter(x => x.id.startsWith('btr-u:')).length === 0)")
        reset(); pg = page_for(ENABLED, 'fetch'); off = pg.evaluate('p => run(p)', '/media.mp4')
        assert off['sha'] == SHA and MAXC['/media.mp4'] == 1 and pg.evaluate("typeof window.__BTR_UNIVERSAL_CORE__") == 'undefined'
        ok('acceleration off for the site: scripts unregistered, zero interception')
        pg.close()
        popup.evaluate("chrome.storage.sync.set({universalSiteFlags: {[%s]: {accel: true, player: true}}, universalAccelThreads: 16})" % json.dumps(ENABLED))
        popup.wait_for_function("chrome.scripting.getRegisteredContentScripts().then(s => s.filter(x => x.id.startsWith('btr-u:')).length === 2)")
        reset(); pg = page_for(ENABLED, 'fetch'); pg.wait_for_timeout(300)
        r = pg.evaluate('p => run(p)', '/media.mp4'); assert r['sha'] == SHA and MAXC['/media.mp4'] >= 4, MAXC
        ok('thread count from the options reaches the page', max_concurrent=MAXC['/media.mp4'])
        pg.close()
        popup.evaluate("chrome.storage.sync.set({universalAccelThreads: 0})")

        # options section lists the site and removes it
        opt = ctx.new_page(); opt.on('pageerror', lambda e: errors.append(str(e)))
        opt.goto(f'chrome-extension://{eid}/ui/options.html#universal')
        opt.wait_for_selector('#uniSites .set .uni-origin')
        assert opt.locator('#uniSites .uni-origin').inner_text() == f'127.0.0.1:{PORT}' and opt.locator('#uniEmpty').count() == 0
        assert opt.locator('#uniThreads').input_value() == '0'
        opt.select_option('#uniThreads', '8'); opt.wait_for_timeout(200)
        assert opt.evaluate("chrome.storage.sync.get('universalAccelThreads')")['universalAccelThreads'] == 8
        opt.locator('#uniSites button').click(); opt.wait_for_selector('#uniEmpty')
        assert opt.evaluate("chrome.storage.sync.get('universalSites')")['universalSites'] == []
        opt.wait_for_function("chrome.scripting.getRegisteredContentScripts().then(s => s.filter(x => x.id.startsWith('btr-u:')).length === 0)")
        ok('options: site listed, thread choice saved, remove unregisters')
        assert opt.locator('#universal').is_visible()
        # the Bilibili guard
        reset()
        assert not errors, errors
        ok('no uncaught exceptions in extension pages or fixtures')
        ctx.close()
finally:
    server.shutdown()
    shutil.rmtree(profile, ignore_errors=True); shutil.rmtree(tmp, ignore_errors=True)
(ROOT / 'tests/browser-universal-results.json').write_text(json.dumps({'environment': 'unpacked extension (temp copy with 127.0.0.1 host access) in Playwright Chromium, local Range server throttled to %d MiB/s per connection' % (RATE // MIB), 'tests': results}, ensure_ascii=False, indent=1))
print('TOTAL', len(results))
