"""网页深色 (web-dark.js) and 网页小工具 (web-tools.js) in a real (headless, muted) Chromium with the unpacked extension.

One local TLS server plays three hosts by name (host-resolver-rules, a throwaway certificate):
  site.example.com   the site the viewer switched on; the only host the extension has access to
  cdn.example.net    its stylesheets: open to everyone, open to the site only, or closed
  other.example.org  never switched on: the control
The extension is a temp copy whose manifest holds access to the site (the popup asks for it in a click; a test cannot
answer that prompt). The scripts are registered here through the service worker, so this suite does not depend on how
universal-background.js lists them. The clipboard is Chromium's own headless one, not the computer's.
"""
import base64, http.server, io, json, os, pathlib, shutil, ssl, struct, subprocess, tempfile, threading, time, zlib
from playwright.sync_api import sync_playwright

ROOT = pathlib.Path(__file__).resolve().parents[1]
if not shutil.which('openssl'):
    print('SKIP browser-web: openssl is not installed', flush=True)
    raise SystemExit(0)
SITE, CDN, OTHER = 'https://site.example.com', 'https://cdn.example.net', 'https://other.example.org'
DARK = ['src/web-core.js', 'src/vendor-darkreader.js', 'src/web-dark.js']
TOOLS = ['src/web-core.js', 'src/web-tools.js']
# At document_end: Chrome runs a file once per frame and stage, whatever the world, and web-core.js already ran at document_start.
TOOLS_MAIN = ['src/web-core.js', 'src/web-tools-main.js']
results = []
def ok(name, **extra):
    results.append({'name': name, 'ok': True, **extra}); print('PASS', name, json.dumps(extra, ensure_ascii=False) if extra else '', flush=True)

# ---------------------------------------------------------------- fixtures
def png(w, h, pixel):
    raw = b''.join(b'\0' + b''.join(bytes(pixel(x, y)) for x in range(w)) for y in range(h))
    chunk = lambda t, d: struct.pack('>I', len(d)) + t + d + struct.pack('>I', zlib.crc32(t + d))
    return b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', w, h, 8, 6, 0, 0, 0)) + chunk(b'IDAT', zlib.compress(raw)) + chunk(b'IEND', b'')
LOGO = png(80, 30, lambda x, y: (20, 20, 20, 255) if 10 < x < 70 and 8 < y < 22 and x % 6 < 4 else (0, 0, 0, 0))
PHOTO = png(80, 60, lambda x, y: (220, 40, 40, 255))
CIRCLE = "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='20' height='20'%3E%3Ccircle cx='10' cy='10' r='9'/%3E%3C/svg%3E\")"
CSS = {
    '/slow.css': 'html{background:#fff}body{margin:0;background:#fff;color:#222;font:16px/1.6 sans-serif}.card{margin:20px;padding:20px;background:#f4f6f8;border:1px solid #ddd}.icon{display:inline-block;width:20px;height:20px;background-color:#222}'
                 f'.icon-dot{{-webkit-mask-image:{CIRCLE};mask-image:{CIRCLE}}}.notched{{background:#fff;color:#222;-webkit-mask-image:radial-gradient(circle at 0 0,#0000 8px,#000 9px);mask-image:radial-gradient(circle at 0 0,#0000 8px,#000 9px)}}.ticket{{background:#fff;color:#222}}.ticket-cut{{-webkit-mask-image:{CIRCLE};mask-image:{CIRCLE}}}a{{color:#0645ad}}#fill{{min-height:900px}}',
    '/open.css': '.open{background:#ffffff;color:#111;padding:20px}', '/locked.css': '.locked{background:#ffffff;color:#111;padding:20px}',
    '/uses.css': 'body{margin:0}.hero{background:var(--B0);color:var(--B9);min-height:900px;padding:20px}.badge{color:var(--B0)}', '/names.css': ':root{--B0:#fff;--B9:#111}',
    '/closed.css': 'body{margin:0}.closed{background:#ffffff;color:#111;min-height:1200px;padding:20px}', '/dark.css': 'body{margin:0;background:#101114;color:#ddd;min-height:900px}html.light body{background:#fff;color:#111}'}
PAGE = lambda head, body: f'<!doctype html><html lang="zh"><head><meta charset="utf-8"><title>页面</title>{head}</head><body>{body}</body></html>'
MAIN = PAGE(f'<link rel="stylesheet" href="/slow.css"><link rel="stylesheet" href="{CDN}/open.css"><link rel="stylesheet" href="{CDN}/locked.css"><style id="own">.own{{background:rgb(255,250,240)}}</style>',
    '<header><img id="logo" src="/logo.png" width="80" height="30"></header><p id="text">正文文字，应当清楚。<a id="link" href="/x">链接</a> <i class="icon icon-dot" id="icon"></i></p><div class="card own" id="card">卡片</div>'
    '<div class="ticket ticket-cut" id="ticket">有形状的卡片</div><div class="notched" id="notched">缺角的卡片</div><div class="open" id="open">来自 CDN</div><div class="locked" id="locked">只给本站的 CDN</div><div id="inline" style="background:#fffbe6;color:#333">行内样式</div>'
    '<img id="photo" src="/photo.png" width="80" height="60"><div id="host"></div><iframe id="frame" src="/frame" width="200" height="80"></iframe><div id="fill"></div>'
    '<script>host.attachShadow({mode:"open"}).innerHTML="<style>p{background:#fff;color:#000}</style><p>影子</p>";const later=()=>{const s=document.createElement("style");document.head.append(s);s.sheet.insertRule(".late{background:#fefefe}");const d=document.createElement("div");d.className="late";d.id="late";d.textContent="后来的";document.body.append(d);s.sheet.insertRule(".later{background:#fdfdfd}")}</script>')
PAGES = {
    '/main': MAIN, '/frame': PAGE('<style>body{background:#fff;color:#000}</style>', '小框'), '/closed': PAGE(f'<link rel="stylesheet" href="{CDN}/closed.css">', '<div class="closed"><p id="t">读不到样式表的页面</p><img id="photo" src="/photo.png" width="200" height="150"></div>'),
    '/names': PAGE(f'<link rel="stylesheet" href="{CDN}/uses.css"><link rel="stylesheet" href="{CDN}/names.css">', '<div class="hero" id="hero">颜色变量后到 <span class="badge">1</span></div>'),
    '/dark': PAGE('<link rel="stylesheet" href="/dark.css">', '<p>本来就是深色</p>'),
    '/scheme': PAGE('<meta name="color-scheme" content="light dark"><style>@media (prefers-color-scheme:dark){body{background:#111;color:#eee}}</style>', '<p style="height:900px">跟随系统</p>'),
    '/fade': PAGE('<style>body{background:#fff;color:#222;min-height:900px;transition:background-color .4s,color .4s}</style>', '<p>颜色会渐变的页面</p>'),
    '/csp': PAGE('<link rel="stylesheet" href="/slow.css">', '<div class="card" id="card">严格的 CSP</div><div id="fill"></div>'),
}
COPY = PAGE('<style>body{user-select:none;-webkit-user-select:none}.code{user-select:text;-webkit-user-select:text}button{user-select:none}</style>', '''
<p id="text" style="width:420px;font:18px sans-serif">这是一段不让选中也不让复制的文字，共有不少字。</p><button id="btn">按钮文字</button>
<canvas id="canvas" width="100" height="60"></canvas><div id="editor" contenteditable="true">编辑器里的字</div><input id="nopaste"><input id="otp0" class="otp"><input id="otp1" class="otp"><pre class="code" id="code">1 let a = 1;
2 let b = 2;</pre><button id="copybtn">复制口令</button>
<script>
window.log = [];
const mode = new URLSearchParams(location.search).get('m') || 'block';
for (const t of ['contextmenu', 'selectstart']) document.addEventListener(t, e => { log.push(t + ':' + (e.target.id || e.target.parentElement?.id || '')); e.preventDefault(); });
document.oncontextmenu = () => false; document.body.setAttribute('onselectstart', 'return false');
if (mode === 'mousedown') document.addEventListener('mousedown', e => { if (e.target.id === 'text') e.preventDefault(); });
if (mode === 'keys') document.addEventListener('keydown', e => { if ((e.ctrlKey || e.metaKey) && /^[cv]$/i.test(e.key)) { e.preventDefault(); e.stopImmediatePropagation(); } }, true);
document.addEventListener('copy', e => {
  if (e.target.closest && e.target.closest('#editor')) { e.clipboardData.setData('text/plain', '编辑器自己的内容'); e.preventDefault(); return; }
  const s = String(getSelection());
  if (window.token) { e.clipboardData.setData('text/plain', token); e.preventDefault(); return; }
  if (s.includes('let a')) { e.clipboardData.setData('text/plain', s.replace(/^\\d+ /gm, '')); e.preventDefault(); return; }
  if (mode === 'tail') { e.clipboardData.setData('text/plain', s + '\\n————\\n版权声明：转载请注明出处 https://site.example.com'); e.preventDefault(); }
  else if (mode === 'tailsel') { const d = document.createElement('div'); d.textContent = s + ' 转载请注明出处'; d.style.cssText = 'position:absolute;left:-9999px;user-select:text;-webkit-user-select:text'; document.body.append(d); getSelection().selectAllChildren(d); setTimeout(() => d.remove()); }
  else if (mode === 'stop') { e.stopPropagation(); e.preventDefault(); }
  else e.preventDefault();
});
nopaste.addEventListener('paste', e => e.preventDefault());
otp0.addEventListener('paste', e => { e.preventDefault(); const t = e.clipboardData.getData('text'); otp0.value = t[0]; otp1.value = t[1]; otp1.focus(); });
canvas.addEventListener('contextmenu', () => log.push('canvas menu'));
copybtn.onclick = () => { window.token = '口令 123'; getSelection().removeAllRanges(); document.execCommand('copy'); window.token = null; };
</script>''')
Q = 'https%3A%2F%2Fexample.com%2Fp%3Fa%3D1%26utm_source%3Dx'
LINKS = PAGE('', f'''
<a id="zhihu" href="https://link.zhihu.com/?target={Q}">知乎外链</a> <a id="tco" href="https://t.co/abc"><span>https://</span>example.com/<span>full/path</span><span>…</span></a>
<a id="track" href="/p?id=1&amp;utm_source=a&amp;spm=2">站内</a> <a id="js" href="https://link.zhihu.com/?target=javascript%3Aalert(1)">坏的</a> <a id="late" href="https://example.com/ok">后换的</a>
<a id="untouched" href="https://link.zhihu.com/?target={Q}">没碰过的</a> <button id="opener" onclick="window.open('https://link.csdn.net/?target=https%3A%2F%2Fsite.example.com%2Fframe%3Futm_source%3Dx', '_blank')">脚本打开</button> <button id="plain" onclick="window.open('/frame?a=1')">普通打开</button> <p id="url" style="font:16px monospace;width:600px">https://example.com/p?id=1&amp;utm_source=a</p>
<script>late.addEventListener('mousedown', () => late.href = 'https://www.google.com/url?q=https%3A%2F%2Fexample.com%2Fok&sa=D'); window.opened = []; document.addEventListener('click', e => {{ const a = e.target.closest('a'); if (a) {{ e.preventDefault(); opened.push(a.href); }} }});</script>''')
PAGES['/copy'] = COPY; PAGES['/links'] = LINKS

class Handler(http.server.BaseHTTPRequestHandler):
    protocol_version = 'HTTP/1.1'
    def log_message(self, *a): pass
    def do_GET(self):
        path = self.path.split('?')[0]; origin = self.headers.get('Origin') or ''; host = 'https://' + (self.headers.get('Host') or '').split(':')[0]
        head = {'Cache-Control': 'no-store'}; status = 200
        if path in CSS:
            body, kind = CSS[path].encode(), 'text/css'
            if path == '/slow.css': time.sleep(0.5)
            if path == '/names.css' and 'Referer' not in self.headers: time.sleep(0.4)  # the worker's copy: read after the sheet that uses the names
            if path in ('/open.css', '/uses.css', '/names.css'): head['Access-Control-Allow-Origin'] = '*'
            if path == '/locked.css' and origin == SITE: head['Access-Control-Allow-Origin'] = SITE
            if host == CDN: SEEN.append((path, origin, self.headers.get('Cookie')))
        elif path in PAGES:
            body, kind = PAGES[path].encode(), 'text/html; charset=utf-8'
            if path == '/csp': head['Content-Security-Policy'] = "default-src 'self'; style-src 'self'; script-src 'self'"
        elif path in ('/logo.png', '/photo.png'): body, kind = LOGO if path == '/logo.png' else PHOTO, 'image/png'
        else: body, kind, status = b'', 'text/plain', 404
        self.send_response(status)
        for k, v in {**head, 'Content-Type': kind, 'Content-Length': str(len(body))}.items(): self.send_header(k, v)
        self.end_headers()
        try: self.wfile.write(body)
        except OSError: pass
class Server(http.server.ThreadingHTTPServer):
    daemon_threads = True
    def handle_error(self, *a): pass
SEEN = []

# ---------------------------------------------------------------- run
tmp = pathlib.Path(tempfile.mkdtemp(prefix='btr-web-'))
subprocess.run(['openssl', 'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2', '-subj', '/CN=site.example.com', '-keyout', tmp / 'key.pem', '-out', tmp / 'cert.pem'], check=True, capture_output=True)
tls = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER); tls.load_cert_chain(tmp / 'cert.pem', tmp / 'key.pem')
server = Server(('127.0.0.1', 0), Handler); server.socket = tls.wrap_socket(server.socket, server_side=True)
threading.Thread(target=server.serve_forever, daemon=True).start()

ext = tmp / 'ext'
shutil.copytree(ROOT, ext, ignore=shutil.ignore_patterns('tests', 'docs', '*.md'))
manifest = json.loads((ext / 'manifest.json').read_text()); manifest['host_permissions'] = [SITE + '/*']
(ext / 'manifest.json').write_text(json.dumps(manifest))
worker = ext / 'src/service-worker.js'
if 'web-background.js' not in worker.read_text(): worker.write_text(worker.read_text() + "\nimportScripts('web-background.js');\n")
# Two broken engines: one that throws when it starts, one that takes our whole script down with it.
(ext / 'src/bad-engine.js').write_text("globalThis.DarkReader = {setFetchMethod() {}, enable() { throw new Error('no'); }, disable() {}};")
(ext / 'src/worse-engine.js').write_text("globalThis.DarkReader = {setFetchMethod() { throw new Error('gone'); }};")

LUM = """el => { const c = s => { const v = s / 255; return v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; }, n = s => s.match(/[\\d.]+/g).map(Number);
  const l = ([r, g, b]) => .2126 * c(r) + .7152 * c(g) + .0722 * c(b), cs = getComputedStyle(el); let b = el, bg;
  do { bg = n(getComputedStyle(b).backgroundColor); } while ((bg.length > 3 && bg[3] === 0) && (b = b.parentElement || b.getRootNode().host));
  const f = l(n(cs.color)), g = l(bg); return {bg: g, fg: f, contrast: (Math.max(f, g) + .05) / (Math.min(f, g) + .05), rgb: bg.slice(0, 3)}; }"""

exe = os.environ.get('CHROMIUM_PATH') or None
try:
    with sync_playwright() as p:
        port = server.server_address[1]
        ctx = p.chromium.launch_persistent_context(str(tmp / 'profile'), channel=None if exe else 'chromium', executable_path=exe, headless=False, color_scheme='light', viewport={'width': 1000, 'height': 700}, ignore_https_errors=True,
            args=['--headless=new', '--no-sandbox', '--mute-audio', '--ignore-certificate-errors', f'--disable-extensions-except={ext}', f'--load-extension={ext}',
                  '--host-resolver-rules=' + ','.join(f'MAP {h[8:]}:443 127.0.0.1:{port}' for h in (SITE, CDN, OTHER)) + ',MAP * ~NOTFOUND,EXCLUDE 127.0.0.1,EXCLUDE localhost'])
        ctx.grant_permissions(['clipboard-read', 'clipboard-write'], origin=SITE)
        sw = ctx.service_workers[0] if ctx.service_workers else ctx.wait_for_event('serviceworker')
        errors = []

        def flags(dark=None, webDark=None, **tools):
            f = {**({'dark': dark} if dark else {}), **tools}
            sw.evaluate("""async ([site, f, w]) => { await chrome.storage.sync.set({universalSites: [site], universalSiteFlags: {[site]: {accel: false, player: false, ...f}}}); if (w) await chrome.storage.sync.set({webDark: w}); else await chrome.storage.sync.remove('webDark'); }""", [SITE, f, webDark])
        def register(js, main=None, matches=(SITE + '/*',)):
            sw.evaluate("""async ([js, main, matches]) => { const own = (await chrome.scripting.getRegisteredContentScripts()).map(s => s.id); if (own.length) await chrome.scripting.unregisterContentScripts({ids: own});
              if (js) await chrome.scripting.registerContentScripts([{id: 'web-test', matches, js, world: 'ISOLATED', allFrames: true, runAt: 'document_start', matchOriginAsFallback: true}]);
              if (main) await chrome.scripting.registerContentScripts([{id: 'web-test-main', matches, js: main, world: 'MAIN', allFrames: true, runAt: 'document_end'}]); }""", [js, main, list(matches)])
        def isolated(js='globalThis.__BTR_WEB_DARK__?.state()'):
            return sw.evaluate("""async js => { const [t] = await chrome.tabs.query({active: true, lastFocusedWindow: true}); return (await chrome.scripting.executeScript({target: {tabId: t.id}, func: probe, args: [js]}))[0].result;
              function probe(js) { return js === 'state' ? globalThis.__BTR_WEB_DARK__?.state() : js === 'message' ? chrome.runtime.sendMessage({type: 'web-fetch-css', url: 'nonsense'}).then(r => r.ok) : null; } }""", js)
        state = lambda: isolated('state')
        def until(fn, what, seconds=8):
            end = time.time() + seconds
            while time.time() < end:
                v = fn()
                if v: return v
                time.sleep(0.05)
            raise AssertionError(f'timed out: {what}; last {v!r}; state {state()}')
        def page(path, origin=SITE):
            pg = ctx.new_page(); pg.on('pageerror', lambda e: errors.append(str(e))); pg.goto(origin + path, wait_until='load'); return pg
        lum = lambda pg, sel: pg.locator(sel).evaluate(LUM)
        def mean(shot, box=None):
            from_png = p_image(shot); w, h, px = from_png
            x0, y0, x1, y1 = box or (0, 0, w, h); t = [px[y * w + x] for y in range(y0, y1, 7) for x in range(x0, x1, 7)]
            return [sum(c[i] for c in t) / len(t) for i in range(3)]
        def p_image(data):  # a small PNG reader: 8-bit RGB(A), no interlace
            i, idat = 8, b''
            while i < len(data):
                n, t = struct.unpack('>I4s', data[i:i + 8]); d = data[i + 8:i + 8 + n]; i += 12 + n
                if t == b'IHDR': w, h, _, kind = struct.unpack('>IIBB', d[:10])
                elif t == b'IDAT': idat += d
            bpp = 4 if kind == 6 else 3; raw = zlib.decompress(idat); s = w * bpp; prev = bytearray(s); out = []
            for y in range(h):
                f, line = raw[y * (s + 1)], bytearray(raw[y * (s + 1) + 1:(y + 1) * (s + 1)])
                for x in range(s):
                    a = line[x - bpp] if x >= bpp else 0; b = prev[x]; c = prev[x - bpp] if x >= bpp else 0
                    if f == 1: line[x] = (line[x] + a) & 255
                    elif f == 2: line[x] = (line[x] + b) & 255
                    elif f == 3: line[x] = (line[x] + (a + b) // 2) & 255
                    elif f == 4:
                        q = a + b - c; pa, pb, pc = abs(q - a), abs(q - b), abs(q - c)
                        line[x] = (line[x] + (a if pa <= pb and pa <= pc else b if pb <= pc else c)) & 255
                out += [tuple(line[k:k + 3]) for k in range(0, s, bpp)]; prev = line
            return w, h, out

        # ---- 深色 --------------------------------------------------------------------------------
        flags(); register(None)
        SNAP = """() => [...document.querySelectorAll('html,body,body *:not(script)')].map(e => { const c = getComputedStyle(e); return [e.id || e.localName, c.backgroundColor, c.color, c.borderTopColor, c.filter, c.colorScheme, e.style.cssText, [...e.attributes].map(a => a.name).join()].join('|'); })"""
        pg = page('/main'); plain = pg.evaluate(SNAP); pg.close()

        flags(dark='on'); register(DARK)
        pg = page('/main'); until(lambda: lum(pg, '#open')['bg'] < .1 and lum(pg, '#locked')['bg'] < .1, 'stylesheets of the CDN')
        until(lambda: pg.locator('#logo').evaluate('e => getComputedStyle(e).filter') != 'none', 'the logo')
        got = {s: lum(pg, s) for s in ('#text', '#card', '#open', '#locked', '#inline')}
        assert all(v['bg'] < .06 and v['contrast'] >= 7 for v in got.values()), got
        assert [abs(a - b) <= 4 for a, b in zip(got['#text']['rgb'], (0x16, 0x17, 0x1a))] == [True] * 3, got['#text']
        assert got['#text']['fg'] < .75, 'text is not pure white'
        assert lum(pg, '#link')['contrast'] >= 4.5
        ok('a light page turns dark: own, inline and CDN stylesheets, readable text', background=got['#text']['rgb'], contrast={k: round(v['contrast'], 1) for k, v in got.items()})
        assert ('/open.css', '', None) in [(a, b if not b.startswith('chrome-extension') else '', c) for a, b, c in SEEN] and ('/locked.css', SITE, None) in SEEN, SEEN
        ok('cross-origin stylesheets: through the worker, and from the page where a host answers only its own site; no cookies')
        for s in ('#ticket', '#notched'): assert lum(pg, s)['bg'] < .06 and lum(pg, s)['contrast'] > 7, (s, lum(pg, s))
        assert pg.locator('#icon').evaluate('e => getComputedStyle(e).backgroundColor === getComputedStyle(e).color') and pg.locator('#photo').evaluate('e => getComputedStyle(e).filter') == 'none'
        assert pg.evaluate("(() => { const q = document.querySelector('#host').shadowRoot.querySelector('p'); return getComputedStyle(q).backgroundColor; })()") != 'rgb(255, 255, 255)'
        fr = pg.frame(url=SITE + '/frame'); assert fr.locator('body').evaluate(LUM)['fg'] > .4
        pg.evaluate('later()'); until(lambda: lum(pg, '#late')['bg'] < .06, 'rules added by script')
        assert isolated('message') is False and pg.evaluate('sessionStorage.length + localStorage.length') == 0
        ok('masked icon and dark logo stay visible, photo untouched, shadow root, frame and scripted rules follow; runtime messages and page storage intact')

        flags(dark='on', webDark={'brightness': 100, 'contrast': 92, 'sepia': 90}); before = got['#text']['rgb']
        until(lambda: lum(pg, '#text')['rgb'] != before, 'new settings')
        flags(dark='off')
        until(lambda: state()['mode'] == 'off', 'off'); pg.evaluate("document.querySelector('#late')?.remove(); [...document.head.querySelectorAll('style:not(#own)')].forEach(s => s.remove())")
        now = pg.evaluate(SNAP)
        assert now == plain, [(a, b) for a, b in zip(now, plain) if a != b][:5]
        assert pg.evaluate("document.querySelectorAll('.darkreader, [class^=btr-web], meta[name=darkreader], script[type=\"text/plain\"]').length + [...document.documentElement.attributes].filter(a => a.name.startsWith('data-darkreader')).length") == 0
        flags(dark='on'); until(lambda: lum(pg, '#text')['bg'] < .06, 'on again')
        ok('settings apply live; off gives the page back without a reload, on again works'); pg.close()

        # No light frame while loading: the page before is dark, so every light frame is a flash. The stylesheet takes 0.5 s.
        def lightest(path):
            pg = ctx.new_page(); pg.goto('about:blank'); pg.evaluate("document.documentElement.style.background = '#111'"); pg.wait_for_timeout(150); cdp = ctx.new_cdp_session(pg); frames = []
            def on(e): frames.append(e['data']); cdp.send('Page.screencastFrameAck', {'sessionId': e['sessionId']})
            cdp.on('Page.screencastFrame', on); cdp.send('Page.startScreencast', {'format': 'png', 'maxWidth': 250, 'maxHeight': 175})
            pg.goto(SITE + path, wait_until='load'); pg.wait_for_timeout(700); cdp.send('Page.stopScreencast'); n = [max(mean(base64.b64decode(f))) for f in frames]; pg.close(); return max(n), len(n)
        top, n = lightest('/main'); assert top < 90, (top, n)
        register(None); ctl, _ = lightest('/main'); register(DARK); assert ctl > 200, ctl
        ok('no light frame while the page loads', lightest_frame=round(top), frames=n, without=round(ctl))

        top, n = lightest('/closed'); assert top < 90, (top, n)
        ok('nor when a stylesheet cannot be read and the page is inverted', lightest_frame=round(top), frames=n)
        pg = page('/names'); until(lambda: lum(pg, '#hero')['bg'] < .06, 'names that arrive late'); assert state()['mode'] == 'theme' and lum(pg, '#hero')['contrast'] > 7; pg.wait_for_timeout(600); assert state()['mode'] == 'theme'; pg.close()
        ok('a background named by a variable whose stylesheet is read later')

        pg = page('/csp'); until(lambda: lum(pg, '#card')['bg'] < .06, 'strict CSP'); pg.close()
        ok("works under a strict Content-Security-Policy (style-src 'self')")

        pg = page('/closed'); until(lambda: state()['mode'] == 'inverted', 'fallback')
        shot = pg.screenshot(); box = pg.locator('#photo').bounding_box(); a = mean(shot, (500, 400, 900, 680))
        b = mean(shot, tuple(int(v) for v in (box['x'] + 20, box['y'] + 20, box['x'] + 180, box['y'] + 130)))
        assert max(a) < 45 and b[0] > 150 and b[0] > 2 * b[1], (a, b)
        ok('an unreadable stylesheet: the page is inverted as a whole, pictures keep their colours', ground=[round(v) for v in a], red_photo=[round(v) for v in b]); pg.close()

        pg = page('/dark'); until(lambda: state()['native'], 'a dark page'); pg.wait_for_timeout(600); assert pg.evaluate("document.querySelectorAll('.darkreader').length") == 0 and pg.locator('body').evaluate(LUM)['rgb'] == [16, 17, 20]
        pg.evaluate("document.documentElement.classList.add('light')"); until(lambda: state()['mode'] == 'theme' and pg.locator('body').evaluate(LUM)['bg'] < .06, 'its light theme')
        pg.evaluate("document.documentElement.classList.remove('light')"); until(lambda: state()['mode'] == 'off' and state()['native'], 'its dark theme again'); pg.close()
        ok("a page dark by itself is left alone, also when the viewer switches the page's own theme")

        pg = page('/fade'); until(lambda: pg.locator('body').evaluate(LUM)['bg'] < .06, 'a page that fades its colours'); pg.wait_for_timeout(900); assert state()['mode'] == 'theme', state()
        pg.evaluate("window.lightest = 0; (function look() { lightest = Math.max(lightest, +getComputedStyle(document.body).backgroundColor.match(/[\\d.]+/)[0]); requestAnimationFrame(look); })(); document.documentElement.className = 'theme-b'")
        pg.wait_for_timeout(1800); top = pg.evaluate('lightest'); assert top < 60 and state()['mode'] == 'theme', (top, state()); pg.close()
        ok('a page with colour transitions is measured by its own colours: the theme stays on, no light flash', lightest=top)

        flags(dark='auto'); pg = page('/main'); pg.wait_for_timeout(300); assert state()['mode'] == 'off' and lum(pg, '#text')['bg'] > .9
        pg.emulate_media(color_scheme='dark'); until(lambda: lum(pg, '#card')['bg'] < .06, 'system goes dark')
        pg.emulate_media(color_scheme='light'); until(lambda: lum(pg, '#card')['bg'] > .8, 'system goes light'); pg.close()
        pg = page('/scheme'); pg.emulate_media(color_scheme='dark'); until(lambda: state()['native'] and state()['mode'] == 'off', 'the page answers the system itself'); pg.close()
        ok('auto follows the system live and leaves a page alone that follows it too')

        flags(dark='on'); register(['src/web-core.js', 'src/bad-engine.js', 'src/web-dark.js']); pg = page('/main'); until(lambda: state()['mode'] == 'inverted', 'engine that fails'); pg.close()
        register(['src/web-core.js', 'src/worse-engine.js', 'src/web-dark.js']); pg = page('/closed'); pg.evaluate("document.querySelector('.closed').remove()"); pg.wait_for_timeout(3300)
        assert min(mean(pg.screenshot())) > 250, mean(pg.screenshot()); pg.close()
        ok('a failing engine: the page is inverted instead; a dead script leaves no dark canvas behind')

        register(None); flags(dark='on'); pg = page('/main')
        sw.evaluate("async js => { const [t] = await chrome.tabs.query({active: true, lastFocusedWindow: true}); await chrome.scripting.executeScript({target: {tabId: t.id, allFrames: true}, files: js}); }", DARK)
        until(lambda: lum(pg, '#open')['bg'] < .06 and lum(pg, '#card')['bg'] < .06, 'switched on in an open page'); pg.close()
        ok('switching on in a page that is already open (scripts injected late) needs no reload')

        # ---- 小工具 ------------------------------------------------------------------------------
        flags(copy=True, links=True); register(TOOLS)
        clip = lambda pg: pg.evaluate('navigator.clipboard.readText()')
        TEXT = '这是一段不让选中也不让复制的文字，共有不少字。'
        def drag(pg, sel):
            b = pg.locator(sel).bounding_box(); pg.mouse.move(b['x'] + 1, b['y'] + 12); pg.mouse.down(); pg.mouse.move(b['x'] + 150, b['y'] + 12, steps=4); pg.mouse.move(b['x'] + b['width'] - 2, b['y'] + b['height'] - 4, steps=4); pg.mouse.up()
            return pg.evaluate('String(getSelection())').strip()
        for m in ('block', 'stop', 'tail', 'tailsel', 'mousedown', 'keys'):
            pg = page(f'/copy?m={m}'); pg.wait_for_timeout(100); pg.evaluate("navigator.clipboard.writeText('旧内容')")
            assert drag(pg, '#text') == TEXT, (m, pg.evaluate('String(getSelection())'))
            pg.keyboard.press('ControlOrMeta+c'); until(lambda: clip(pg) == TEXT, f'copy, {m}: {clip(pg)!r}', 3); pg.close()
        ok('selecting by mouse and copying work against user-select, selectstart, mousedown, copy and key blockers; the tail is gone', variants=6)
        register(None); pg = page('/copy'); assert drag(pg, '#text') == ''; pg.close(); register(TOOLS)

        pg = page('/copy'); pg.wait_for_timeout(100)
        for sel in ('#text', '#canvas', '#editor', '#nopaste'): pg.locator(sel).click(button='right')
        log = pg.evaluate('log.filter(x => /menu/.test(x))'); assert log == ['canvas menu', 'contextmenu:canvas', 'contextmenu:editor', 'contextmenu:nopaste'], log
        assert pg.locator('#btn').evaluate('e => getComputedStyle(e).userSelect') == 'none' and drag(pg, '#text') == TEXT and pg.locator('#btn').evaluate('e => getComputedStyle(e).userSelect') == 'none'
        pg.locator('#copybtn').click(); assert clip(pg) == '口令 123'
        pg.evaluate("getSelection().selectAllChildren(document.querySelector('#editor'))"); pg.locator('#editor').focus(); pg.keyboard.press('ControlOrMeta+a'); pg.keyboard.press('ControlOrMeta+c'); assert clip(pg) == '编辑器自己的内容', clip(pg)
        pg.evaluate("document.activeElement.blur(); getSelection().selectAllChildren(document.querySelector('#code'))"); pg.keyboard.press('ControlOrMeta+c'); assert clip(pg).split() == 'let a = 1; let b = 2;'.split(), clip(pg)
        ok("the page's own menus on canvas, editor and field, its copy button, its editor and its tidied code keep working")
        pg.evaluate("navigator.clipboard.writeText('42')"); pg.locator('#nopaste').focus(); pg.keyboard.press('ControlOrMeta+v'); until(lambda: pg.locator('#nopaste').input_value() == '42', 'pasting')
        pg.locator('#otp0').focus(); pg.keyboard.press('ControlOrMeta+v'); pg.wait_for_timeout(200); assert [pg.locator(s).input_value() for s in ('#otp0', '#otp1')] == ['4', '2']
        ok('pasting works in a field that refuses it, and a one-time-code box still spreads its digits')
        flags(links=True); pg.wait_for_timeout(200); pg.evaluate('getSelection().removeAllRanges()'); assert drag(pg, '#text') == ''; pg.close()

        flags(links=True); register(TOOLS, TOOLS_MAIN); pg = page('/links'); pg.wait_for_timeout(100); href = lambda i: pg.locator(i).evaluate('e => e.href')
        for i in ('#zhihu', '#tco', '#track', '#js', '#late'): pg.locator(i).click()
        want = ['https://example.com/p?a=1', 'https://example.com/full/path', SITE + '/p?id=1', 'https://link.zhihu.com/?target=javascript%3Aalert(1)', 'https://example.com/ok']
        assert pg.evaluate('opened') == want, pg.evaluate('opened')
        assert 'link.zhihu.com' in href('#untouched'); pg.locator('#untouched').focus(); assert href('#untouched') == want[0]
        ok('links go straight to their target when pressed or focused; untouched ones and javascript: targets stay as they are')
        for button, address in (('#opener', '/frame'), ('#plain', '/frame?a=1')):
            with ctx.expect_page() as popup: pg.locator(button).click()
            popup.value.wait_for_load_state(); assert popup.value.url == SITE + address, popup.value.url; popup.value.close()
        ok('a detour opened by script (window.open) is skipped too, an ordinary window.open is unchanged')
        assert drag(pg, '#url').startswith('https://example.com/p?id=1&utm'); pg.keyboard.press('ControlOrMeta+c'); until(lambda: clip(pg) == 'https://example.com/p?id=1', f'copied address {clip(pg)!r}', 3)
        flags(); pg.wait_for_timeout(200); pg.evaluate(f"zhihu.href = 'https://link.zhihu.com/?target={Q}'"); pg.locator('#zhihu').click(); assert 'link.zhihu.com' in href('#zhihu'); pg.close()
        ok('a copied address loses its tracking parameters; switched off, nothing is touched')

        pg = page('/main', OTHER); assert lum(pg, '#card')['bg'] > .8 and pg.evaluate("document.querySelectorAll('.darkreader').length") == 0; pg.close()
        assert [e for e in errors if e != 'gone'] == [], errors  # 'gone' is the broken engine above
        ok('a site that was never switched on is untouched; no page errors')
        ctx.close()
finally:
    server.shutdown(); shutil.rmtree(tmp, ignore_errors=True)
print(f'{len(results)} checks passed', flush=True)
