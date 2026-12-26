"""阅读模式 and 存文章 in a real (headless, muted) Chromium with the unpacked extension.

A local TLS server answers for every host (host-resolver-rules, a throwaway certificate) with the pages of
reader_pages.py. The extension is a temp copy whose manifest holds access to those sites: the popup, the menu and the
shortcut give it by the click itself, which a headless test cannot make.
BTR_SHOTS=folder also writes pictures of the states worth looking at.
"""
import http.server, json, os, pathlib, re, shutil, ssl, subprocess, sys, tempfile, threading, time
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright, expect
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
import reader_pages as R

ROOT = pathlib.Path(__file__).resolve().parents[1]
if not shutil.which('openssl'):
    print('SKIP browser-reader: openssl is not installed', flush=True)
    raise SystemExit(0)
SHOTS = os.environ.get('BTR_SHOTS')
def ok(name, **extra): print('PASS', name, json.dumps(extra, ensure_ascii=False) if extra else '', flush=True)

class Handler(http.server.BaseHTTPRequestHandler):
    protocol_version = 'HTTP/1.1'
    def log_message(self, *a): pass
    def do_GET(self):
        host = (self.headers.get('Host') or '').split(':')[0]; path, query = urlsplit(self.path)[2:4]; SEEN.append((host, path, self.headers.get('Sec-Purpose') or ''))
        page = R.PAGES.get((host, path)); got = page and ('text/html; charset=utf-8', page.encode()) or R.image(host, path, query)
        self.send_response(200 if got else 404)
        body = got[1] if got else b''
        for k, v in {'Content-Type': got[0] if got else 'text/plain', 'Content-Length': str(len(body)), 'Cache-Control': 'max-age=60'}.items(): self.send_header(k, v)
        if host == 'www.zhihu.com': self.send_header('Content-Security-Policy', "default-src * blob:; img-src * data: blob:; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'")
        self.end_headers()
        try: self.wfile.write(body)
        except OSError: pass
class Server(http.server.ThreadingHTTPServer):
    daemon_threads = True
    def handle_error(self, *a): pass
SEEN = []
for n in '999', '888', '777': R.PAGES['www.zhihu.com', f'/question/{n}'] = '<!doctype html><meta charset="utf-8"><title>知乎</title><p>登录后查看</p>' # pages that never bring a text

tmp = pathlib.Path(tempfile.mkdtemp(prefix='btr-reader-'))
subprocess.run(['openssl', 'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2', '-subj', '/CN=reader', '-keyout', tmp / 'key.pem', '-out', tmp / 'cert.pem'], check=True, capture_output=True)
tls = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER); tls.load_cert_chain(tmp / 'cert.pem', tmp / 'key.pem')
server = Server(('127.0.0.1', 0), Handler); server.socket = tls.wrap_socket(server.socket, server_side=True)
threading.Thread(target=server.serve_forever, daemon=True).start()
ext = tmp / 'ext'
shutil.copytree(ROOT, ext, ignore=shutil.ignore_patterns('tests', 'docs', '*.md'))
manifest = json.loads((ext / 'manifest.json').read_text()); manifest['host_permissions'] += ['https://*/*']; (ext / 'manifest.json').write_text(json.dumps(manifest))

STATE = """() => { const h = document.querySelector('btr-reader'); if (!h) return null; const r = h.shadowRoot, q = s => r.querySelector(s), t = q('.t');
  return {title: q('h1')?.textContent ?? '', src: q('.src')?.textContent, by: q('.by')?.textContent || '', n: t?.children.length || 0, text: t?.innerText || '', next: q('.go b')?.textContent || '', no: q('.no')?.textContent || '', lock: q('.lock span')?.textContent || '', cover: !!q('.cv'),
    top: Math.round(q('.s')?.scrollTop || 0), height: q('.s')?.scrollHeight || 0, slot: !!q('slot'), sections: r.querySelectorAll('.sec').length, dark: q('.r').classList.contains('dark'), paper: getComputedStyle(q('.r')).backgroundColor, tip: q('.tip')?.textContent || '', size: q('.a') && getComputedStyle(q('.a')).fontSize, face: q('.a') && getComputedStyle(q('.a')).fontFamily}; }"""
IN = "(s) => document.querySelector('btr-reader').shadowRoot.querySelector(s)"
exe = os.environ.get('CHROMIUM_PATH') or None
core = json.loads(subprocess.run(['node', '-p', "JSON.stringify(require('./src/reader-core.js').PAPERS)"], cwd=ROOT, check=True, capture_output=True, text=True).stdout)
rgb = lambda k: 'rgb({}, {}, {})'.format(*(int(core[k]['paper'][i:i + 2], 16) for i in (1, 3, 5)))
CREAM, DUSK = rgb('cream'), rgb('dusk')
try:
    with sync_playwright() as p:
        ctx = p.chromium.launch_persistent_context(str(tmp / 'profile'), channel=None if exe else 'chromium', executable_path=exe, headless=False, color_scheme='light', viewport={'width': 1280, 'height': 860}, device_scale_factor=2 if SHOTS else 1, locale='zh-CN', accept_downloads=True, downloads_path=str(tmp / 'dl'),
            args=['--headless=new', '--no-sandbox', '--mute-audio', '--ignore-certificate-errors', f'--disable-extensions-except={ext}', f'--load-extension={ext}', f'--host-resolver-rules=MAP *:443 127.0.0.1:{server.server_address[1]}, MAP * ~NOTFOUND, EXCLUDE 127.0.0.1, EXCLUDE localhost'])
        sw = ctx.service_workers[0] if ctx.service_workers else ctx.wait_for_event('serviceworker')
        errors = []; ctx.on('weberror', lambda e: errors.append(str(e.error)[:300]))
        ui = ctx.new_page(); ui.goto(f'chrome-extension://{sw.url.split("/")[2]}/ui/popup.html')

        def visit(host, path):
            pg = ctx.new_page(); pg.on('console', lambda m: m.type in ('error', 'warning') and 'BiliThrottle' in m.text and errors.append(m.text[:300])); pg.goto(f'https://{host}{path}', wait_until='domcontentloaded'); return pg
        def ask(pg, what='toggle'):
            pg.bring_to_front(); r = ui.evaluate("async w => { const [t] = await chrome.tabs.query({active: true}); return chrome.runtime.sendMessage({type: 'reader-page', tab: t.id, what: w}); }", what); assert r and r['ok'], r
        def until(pg, test, why, ms=6000):
            end = time.time() + ms / 1000; s = None
            while time.time() < end:
                try: s = pg.evaluate(STATE)
                except Exception: s = None      # between two pages
                if test(s): return s
                time.sleep(.05)
            raise AssertionError(f'{why}: {json.dumps(s, ensure_ascii=False)[:900]}')
        def read(host, path):
            pg = visit(host, path); ask(pg); return pg, until(pg, lambda s: s and s['n'], f'{host}{path} did not open')
        def click(pg, sel): pg.evaluate(f'(s) => ({IN})(s).click()', sel)
        def card(pg, words):
            for _ in range(60):
                t = pg.evaluate("() => document.querySelector('btr-save-cards')?.shadowRoot.textContent || ''")
                if words in t: return
                time.sleep(.1)
            raise AssertionError(f'{words}: {t}')
        def shot(pg, name):
            if SHOTS: time.sleep(.45); pg.screenshot(path=f'{SHOTS}/{name}.png')
        # Playwright keeps downloads under names of its own: the name asked for is noted on the way.
        sw.evaluate("() => { const real = chrome.downloads.download.bind(chrome.downloads); self.asked = {}; chrome.downloads.download = async o => { const id = await real(o); asked[id] = o.filename; return id; }; }")
        def saved(name):
            for _ in range(120):
                all_ = sw.evaluate("async () => (await chrome.downloads.search({})).map(d => ({state: d.state, file: d.filename, name: asked[d.id] || ''}))")
                for d in all_:
                    if d['state'] == 'complete' and d['name'].endswith(name): return pathlib.Path(d['file']), d['name']
                time.sleep(.1)
            raise AssertionError(f'no {name}: {all_}')

        # ---- 起点
        pg, s = read(*R.QD(0))
        assert (s['title'], s['src'], s['next']) == ('第一章 退潮', '起点中文网 · 灯塔以西', '第二章 旧信号'), s
        assert s['n'] == len(R.ONE) and s['text'].startswith('退潮以后，') and not re.search(r'\d', s['text']), 'the comment counts are out, and so are the indents'
        assert s['by'].startswith('沈北陆 · 2026-12-20 · ') and '潮汐表是真的' in pg.evaluate("() => document.querySelector('btr-reader').shadowRoot.querySelector('.say').textContent")
        assert pg.evaluate("() => getComputedStyle(document.documentElement).overflow") == 'hidden'
        shot(pg, 'novel')
        ok('起点 chapter', paragraphs=s['n'], by=s['by'])

        click(pg, '.aa'); pg.evaluate(f"() => {{ window.panel = ({IN})('.set'); }}"); pg.keyboard.press('+'); pg.keyboard.press('-'); time.sleep(.2)
        assert pg.evaluate(f"() => ({IN})('.set') === panel && panel.isConnected && ({IN})('.set output').textContent") == '19', 'the keys change the size in the open panel'
        shot(pg, 'settings'); click(pg, '.pap button:nth-child(2)'); click(pg, '.seg button:nth-of-type(2)'); click(pg, '.siz button:last-child')
        s = until(pg, lambda s: s['paper'] == CREAM, 'the paper turns cream'); assert s['size'] == '20px' and 'Songti' in s['face'], s
        shot(pg, 'cream')
        pg.emulate_media(color_scheme='dark'); until(pg, lambda s: s['dark'] and s['paper'] == DUSK, 'the system went dark'); assert pg.evaluate(f"() => ({IN})('.pap [aria-checked=true]').dataset.v") == 'dusk'; shot(pg, 'dusk'); pg.emulate_media(color_scheme='light')
        until(pg, lambda s: s['paper'] == CREAM, 'and light again'); pg.keyboard.press('Escape'); assert pg.evaluate(f'() => !({IN})(".set:not(.out)")') and pg.evaluate(STATE), 'Escape closes the settings first'
        assert sw.evaluate("async () => (await chrome.storage.sync.get('reader')).reader") == {'size': 20, 'face': 'serif', 'leading': 'm', 'width': 'm', 'widthPct': 0, 'continuous': True, 'day': 'cream', 'night': 'dusk', 'mode': 'auto'}
        ok('type settings are kept, and follow the system')

        click(pg, '.aa'); click(pg, '.set:not(.out) [aria-label="自动续章"]'); pg.keyboard.press('Escape')
        pg.evaluate(f"() => {{ ({IN})('.s').scrollTop = 420; }}"); s = until(pg, lambda s: '%' in s['no'], 'progress'); time.sleep(1.1)
        before = pg.evaluate("() => performance.timeOrigin"); at = s['top']
        pg.keyboard.press('ArrowRight'); pg.wait_for_url('**/800000002/')
        s = until(pg, lambda s: s and s['n'], 'the next chapter opens as text'); t = pg.evaluate("() => [performance.timeOrigin, performance.now()]")
        assert t[0] != before and s['title'] == '第二章 旧信号' and s['paper'] == CREAM and s['top'] == 0, s
        pg.keyboard.press('ArrowLeft'); pg.wait_for_url('**/800000001/'); s = until(pg, lambda s: s and s['n'] and s['top'], 'back at the place')
        assert abs(s['top'] - at) < 30 and '接着上次' in s['tip'], (s['top'], at, s['tip'])
        ok('chapters turn by a real navigation, and the place is kept', at=at)

        click(pg, '.aa'); click(pg, '.set:not(.out) [aria-label="自动续章"]'); pg.keyboard.press('Escape')
        before = pg.evaluate("() => performance.timeOrigin")
        pg.evaluate(f"() => ({IN})('.s').focus()")
        pg.keyboard.press('End')
        pg.wait_for_function("document.querySelector('btr-reader').shadowRoot.querySelectorAll('article').length === 2", timeout=4000)
        assert pg.evaluate("() => performance.timeOrigin") == before
        assert pg.evaluate(f'() => ({IN})("article + article h1").textContent') == '第二章 旧信号'
        pg.evaluate(f"() => ({IN})('.s').focus()")
        pg.keyboard.press('End')
        pg.wait_for_function("document.querySelector('btr-reader').shadowRoot.querySelector('.wait button')", timeout=4000)
        assert pg.evaluate("document.querySelector('btr-reader').shadowRoot.querySelectorAll('article').length") == 2
        assert pg.evaluate(f'() => ({IN})(".go").href').endswith('/800000003/')
        pg.keyboard.press('ArrowLeft')
        assert pg.evaluate(STATE)['top'] < 50
        pg.keyboard.press('ArrowRight')
        pg.keyboard.press('Escape'); pg.wait_for_url('**/800000002/')
        until(pg, lambda s: s is None, 'Escape leaves')
        assert pg.evaluate("() => getComputedStyle(document.documentElement).overflow") == 'visible'
        ok('continuous reading loads the next chapter in place, stops at a locked chapter, and exits to the right URL')

        # Start from the beginning so restored progress cannot prefetch before manual mode is selected.
        sw.evaluate("chrome.storage.local.remove('readerPos')")
        pg, s = read(*R.QD(0))
        click(pg, '.aa'); click(pg, '[aria-label="自动续章"]'); pg.keyboard.press('Escape')
        pg.evaluate(f"() => ({IN})('.s').focus()")
        pg.keyboard.press('End'); time.sleep(.3); pg.keyboard.press('Space')
        assert pg.evaluate(f'() => ({IN})(".go").classList.contains("ready")'); shot(pg, 'end')
        pg.keyboard.press('Space'); pg.wait_for_url('**/800000002/'); until(pg, lambda s: s and s['n'], 'space turned the page')
        click(pg, '.aa'); click(pg, '[aria-label="自动续章"]'); pg.keyboard.press('Escape')
        ok('manual mode keeps the two-space shortcut')

        time.sleep(.2); pg.set_viewport_size({'width': 2400, 'height': 920})
        click(pg, '.aa')
        pg.evaluate(f'''() => {{const n = ({IN})('.adjust input'); n.value=93; n.dispatchEvent(new Event('input')); n.dispatchEvent(new Event('change'));}}''')
        assert abs(pg.evaluate(f"() => ({IN})('.a').clientWidth") - 2400 * .93) < 10
        shot(pg, 'wide')
        pg.keyboard.press('Escape'); pg.keyboard.press('Escape')
        until(pg, lambda s: s is None, 'exit wide')
        pg.get_by_role('button', name='打开阅读模式').click(timeout=3000)
        until(pg, lambda s: s and s['n'], 'float opens the reader')
        assert abs(pg.evaluate(f"() => ({IN})('.a').clientWidth") - 2400 * .93) < 10
        click(pg, '.aa'); click(pg, '[aria-label="版宽"] [data-v="m"]')
        assert pg.evaluate(f"() => ({IN})('.a').clientWidth") == 720
        pg.close()
        ok('wide reader, saved percent, preset reset and floating entry')

        pg, s = read(*R.QD(3)); assert s['slot'] and pg.evaluate("() => { const m = document.querySelector('main.content'); return m.parentElement.localName === 'btr-reader' && m.getBoundingClientRect().height > 200; }"), s
        shot(pg, 'guarded'); click(pg, '.bar .dots'); time.sleep(.3); assert '防复制' in pg.evaluate("() => document.querySelector('btr-save-menu').shadowRoot.textContent"); pg.keyboard.press('Escape'); time.sleep(.2)
        click(pg, '.bar button'); until(pg, lambda s: s is None, 'left'); assert pg.evaluate("() => { const m = document.querySelector('main.content'); return m.parentElement.className === 'print' && !m.style.cssText && !m.slot; }"), 'the page has its text back'
        ok('a locked chapter says so; a guarded one is shown by the page itself')

        # ---- 知乎
        pg, s = read('www.zhihu.com', '/question/500000001')
        assert s['title'] == '为什么一天会涨两次潮？' and s['sections'] == 2 and '5 个回答' in s['by'] and '1.2万 赞同 · 2026-11-02' in s['text'] and '老周算潮' in s['text'], s
        got = pg.evaluate("""() => { const r = document.querySelector('btr-reader').shadowRoot, q = s => r.querySelector(s); return {img: q('figure img').src, full: q('figure img').dataset.full, cap: q('figcaption').textContent, tex: [...r.querySelectorAll('.tex')].map(t => t.dataset.tex), eq: !!q('.eq'), link: [...r.querySelectorAll('.t a')].find(a => a.textContent.includes('讲义')).href, table: q('table').rows.length, code: q('pre code').textContent.split('\\n').length, lang: q('pre code').dataset.lang, bad: r.querySelectorAll('.t button,.t script,.t noscript,.t [onclick],.t [style]').length}; }""")
        assert got == {'img': 'https://pic1.zhimg.com/sea_1440w.jpg', 'full': 'https://pic1.zhimg.com/sea_r.jpg', 'cap': '退潮后的滩涂，石头路只露出来四个小时', 'tex': ['M', 'd', R.TEX], 'eq': True, 'link': 'https://example.com/tide', 'table': 3, 'code': 6, 'lang': 'python', 'bad': 0}, got
        shot(pg, 'answers')
        for _ in range(14): pg.keyboard.press('End'); time.sleep(.25)
        s = until(pg, lambda s: s['sections'] == 5, 'the rest of the answers came', 9000)
        assert '石头缝里的气泡' in s['text'] and '开通知乎会员' in s['lock'] and pg.evaluate('() => asked') == 3, s
        pg.evaluate(f"() => {{ ({IN})('.s').scrollTop = 0; }}"); time.sleep(.3); pg.keyboard.press('ArrowRight'); time.sleep(.1); pg.keyboard.press('ArrowRight'); time.sleep(.9); s = pg.evaluate(STATE); assert s['no'].startswith('第 ') and s['no'].endswith('/ 5 个回答') and s['top'] > 200, s
        pg.evaluate(f"() => ({IN})('.toc').dispatchEvent(new PointerEvent('pointerenter'))"); shot(pg, 'who'); assert pg.evaluate("() => document.querySelector('btr-reader').shadowRoot.querySelectorAll('.tl button').length") == 5
        ok('知乎: formulas, tables, code, and answers that go on loading', answers=5)

        ctx.grant_permissions(['clipboard-read', 'clipboard-write'], origin='https://www.zhihu.com')
        click(pg, '.bar .dots'); time.sleep(.3); shot(pg, 'menu'); pg.evaluate("() => document.querySelector('btr-save-menu').shadowRoot.querySelector('.i').click()"); time.sleep(.4)
        md = pg.evaluate('() => navigator.clipboard.readText()')
        for want in ['# 为什么一天会涨两次潮？', '## [沙洲](https://www.zhihu.com/question/500000001/answer/11)', '**关键在于引力的差**。离', f'$$\n{R.TEX}\n$$', '| 半日潮 | 两次 | 青岛、厦门 |', '![](https://pic1.zhimg.com/sea_r.jpg)\n\n*退潮后的滩涂', '[这篇讲义](https://example.com/tide)', '```python\nfrom math import cos, pi\n\ndef tide', '<strong>「理想潮位」</strong>', '- 海湾越窄，潮差越大\n  - 钱塘江就是例子', '> 海边的人不看月亮，看石头。']: assert want in md, (want, md)
        ok('复制正文 as Markdown', chars=len(md))

        pg = visit('zhuanlan.zhihu.com', '/p/600000001'); ask(pg, 'md'); f, _ = saved('给海图上色.md')
        text = f.read_text(); assert text.startswith('---\ntitle: "给海图上色"\nauthor: "沙洲"\npublished: 2026-12-01\nsource: "https://zhuanlan.zhihu.com/p/600000001"\nsite: "知乎"\nsaved: 20') and '\n# 给海图上色\n' in text and '```python' in text, text
        assert pg.evaluate(STATE) is None; ok('存为 Markdown without opening the reader')

        # Translation in the isolated world. Exercise cancellation, cleanup and explicit Google handoff offline.
        R.PAGES['blog.example.com', '/sample'] = '<!doctype html><html lang="en"><title>October sky</title><article><h1>October sky</h1>' + ''.join(f'<p>Paragraph {i}. The lights along the shore come on in the early evening. The last boats are returning to the small harbour.</p>' for i in range(30)) + '</article></html>'
        pg, s = read('blog.example.com', '/sample')
        pg.bring_to_front()
        sw.evaluate('''async () => { const [t] = await chrome.tabs.query({active:true, lastFocusedWindow:true});
          await chrome.scripting.executeScript({target:{tabId:t.id},func:()=>{
            Object.defineProperty(globalThis,'Translator',{configurable:true,value:{create:async()=>({
              translate:async t=>'海岸的灯亮了 ' + t.slice(0,12), destroy:()=>{document.documentElement.dataset.destroyed=1}
            })}});
          }});
        }''')
        click(pg, '.tr'); assert pg.evaluate(f"() => ({IN})('.trmenu a').href").startswith('https://translate.google.com/translate?')
        click(pg, '.trmenu button')
        pg.wait_for_function("document.querySelector('btr-reader').shadowRoot.querySelector('.translated')", timeout=3000)
        assert '海岸的灯亮了' in pg.evaluate(STATE)['text'] and 'Paragraph' in pg.evaluate(STATE)['text']
        shot(pg, 'translation')
        click(pg, '.tr')
        assert pg.evaluate(STATE)['text'] == s['text'] and pg.evaluate("document.documentElement.dataset.destroyed") == '1'
        pg.close()
        ok('inline translation preserves the source, cleans up and offers a Google link')

        # Official Translator endpoint stubbed inside this disposable worker. The fixture
        # is the only content ever posted, even with all network access disabled.
        sw.evaluate("""() => {
          const original = self.fetch.bind(self);
          self.testSegments = []; self.msSlow = false;
          self.fetch = (url, opts) => {
            if (!String(url).startsWith('https://api.cognitive.microsofttranslator.com/')) return original(url, opts);
            const entries = JSON.parse(opts.body);
            self.testSegments.push({url, rows:entries, noCookies:opts.credentials === 'omit',
              fixed:opts.redirect === 'error', correct:opts.headers['Ocp-Apim-Subscription-Key'] === 'fixture-value'
               && opts.headers['Ocp-Apim-Subscription-Region'] === 'eastasia'});
            if (self.msSlow) return new Promise((_, no) => opts.signal.addEventListener('abort', () => {self.msStopped=true; no(new Error('cancel'));}));
            return Promise.resolve(Response.json(entries.map(e => ({translations:[{text:'微软测试译文 ' + e.Text.slice(0,12)}]}))));
          };
        }""")
        opts = ctx.new_page()
        opts.goto(f'chrome-extension://{sw.url.split("/")[2]}/ui/options.html#reading')
        opts.locator('#msKey').fill('fixture-value'); opts.locator('#msRegion').fill('eastasia')
        opts.locator('#msSave').click()
        expect(opts.locator('#msStatus')).to_contain_text('已配置', timeout=3000)
        # A grant is shared with the translation feature. Revoking extra website
        # controls must not disable the active translator.
        assert opts.evaluate("""async () => {
          const site = 'https://api.cognitive.microsofttranslator.com';
          await __BTR_SITE__.release(site, []);
          return chrome.permissions.contains({origins:[site+'/*']});
        }""")
        assert not opts.evaluate("chrome.storage.local.get('readerAzure')") and not opts.evaluate("chrome.storage.sync.get('readerAzure')")
        assert opts.locator('#msKey').input_value() == ''
        pg, s = read('blog.example.com', '/sample')
        click(pg, '.tr')
        ms = pg.locator('btr-reader .trmenu .ms[data-ready]')
        ms.wait_for(timeout=3000)
        click(pg, '.trmenu .ms')
        assert not sw.evaluate("testSegments")
        ms.click()
        pg.wait_for_function("document.querySelector('btr-reader').shadowRoot.querySelector('.translated')", timeout=4000)
        reports = sw.evaluate("testSegments")
        assert all(r['noCookies'] and r['correct'] and r['fixed'] and r['url'].endswith('to=zh-Hans') for r in reports)
        assert 0 < sum(len(x['rows']) for x in reports) < s['n']
        assert '微软测试译文' in pg.evaluate(STATE)['text']
        click(pg, '.tr')
        sw.evaluate("self.msSlow = true")
        click(pg, '.tr'); ms.click()
        for _ in range(20):
            if sw.evaluate("testSegments.length") > len(reports): break
            pg.wait_for_timeout(50)
        click(pg, '.tr')
        for _ in range(25):
            if sw.evaluate("self.msStopped"): break
            pg.wait_for_timeout(50)
        assert sw.evaluate("self.msStopped") and pg.evaluate(STATE)['text'] == s['text']
        pg.close()
        opts.bring_to_front(); opts.locator('#msRemove').click()
        expect(opts.locator('#msStatus')).to_contain_text('已清除', timeout=3500)
        assert not opts.evaluate("chrome.storage.session.get('readerAzure')")
        opts.close()
        ok('Microsoft inline translation is explicit, sends visible paragraphs only, cancels in flight and clears the session setting')

        # ---- any other page
        pg, s = read('blog.example.com', '/kitchen-light')
        assert s['title'] == '给厨房换一盏灯' and s['by'].startswith('阿禾 · 2026-10-03') and s['src'] == '木屋笔记' and '热门文章' not in s['text'] and '先断电' in s['text'], s
        assert pg.evaluate("() => { const m = document.querySelector('btr-reader').shadowRoot.querySelector('.tex math'); return m && m.namespaceURI.endsWith('MathML') && !!m.querySelector('mfrac'); }"), 'the formula is drawn'
        shot(pg, 'article'); assert pg.evaluate("() => document.querySelector('btr-reader').shadowRoot.querySelectorAll('.toc s').length") == 3
        pg.evaluate(f"() => ({IN})('figure img').click()"); shot(pg, 'zoom'); pg.keyboard.press('Escape'); assert pg.evaluate(STATE), 'Escape closes the picture, not the reader'
        click(pg, '.bar .dots'); time.sleep(.3); pg.evaluate("() => [...document.querySelector('btr-save-menu').shadowRoot.querySelectorAll('.i')].at(-1).click()")
        pic, at = saved('给厨房换一盏灯/图片/01.png'); f, _ = saved(at.replace('图片/01.png', '给厨房换一盏灯.md')); text = f.read_text()
        assert '![台面上的灯](图片/01.png)' in text and r'$E=\frac{\Phi}{A}$' in text and pic.read_bytes() == R.LAMP, text
        assert '![没修好的一角](https://blog.example.com/gone$&1.png)' in text, 'a picture that cannot be had keeps its address: ' + text
        card(pg, '1 张图片'); shot(pg, 'saved')
        ok('an article anywhere: text, contents, formula, and a folder with its pictures')

        pg, s = read('novel.example.org', '/book/1.html'); assert s['title'] == '第一章 退潮' and s['n'] == len(R.ONE + R.TWO) and s['next'] == '继续读' and not s['text'].startswith('\u00a0'), s
        pg.keyboard.press('ArrowRight'); pg.wait_for_url('**/book/2.html'); s = until(pg, lambda s: s and s['n'], 'a novel site nobody has heard of turns pages too'); assert s['title'] == '第二章 旧信号'
        pg, s = read('novel.example.org', '/private.html'); assert s['slot'], s
        pg = visit('novel.example.org', '/'); ask(pg); card(pg, '点进一篇'); assert pg.evaluate(STATE) is None; shot(pg, 'front')
        ok('small novel sites, a private font, a front page')

        pg, s = read('www.bilibili.com', '/opus/1000000000000000001'); assert s['title'] == '海边的四种石头' and s['by'].startswith('石头记 · 2026-12-08') and '第四种' in s['text'], s
        pg, s = read('x.com', '/shazhou/status/9001'); s = until(pg, lambda s: s['sections'] == 4, 'the thread goes on')
        assert '讲讲潮汐，一共四条。🌊' in s['text'] and '不客气' not in s['text'] and '某人' not in s['text'] and '沙洲 @shazhou · 2026-12-24' in s['by'], s
        shot(pg, 'thread'); ok('B 站专栏 and an X thread')

        # An authorized blog may render only its shell when the entry first runs.
        ui.evaluate("() => chrome.runtime.sendMessage({type: 'universal-set', origin: 'https://blog.example.com', on: true, patch: {accel: false, player: false, reader: false, readerButton: true}})")
        R.PAGES['blog.example.com', '/late'] = '<!doctype html><html lang=en><title>October sky</title><body><main></main></body></html>'
        pg = visit('blog.example.com', '/late')
        pg.wait_for_timeout(550)
        assert not pg.locator('btr-reader-entry').count()
        pg.evaluate("() => {document.querySelector('main').innerHTML = '<article><h1>October sky</h1>' + '<p>The lights along the shore come on in the early evening. The last boats are returning to the small harbour.</p>'.repeat(18) + '</article>'}")
        pg.get_by_role('button', name='打开阅读模式').click(timeout=4000)
        until(pg, lambda s: s and s['n'], 'deferred article')
        pg.keyboard.press('Escape')
        pg.get_by_role('button', name='打开阅读模式').wait_for(timeout=2000)
        ui.evaluate("() => chrome.runtime.sendMessage({type: 'universal-set', origin: 'https://blog.example.com', on: false})")
        pg.locator('btr-reader-entry').wait_for(state='detached', timeout=3000)
        pg.close()
        ok('delayed article appears after page load and shortcut is removed on site opt-out')

        # A site with the floating shortcut alone loads no heavy reader until the first click.
        ui.evaluate("() => chrome.runtime.sendMessage({type: 'universal-set', origin: 'https://www.qidian.com', on: true, patch: {accel: false, player: false, reader: false, readerButton: true}})")
        pages = [(str(810000000 + i), f'海岸第{i}章') for i in range(8)]
        for i, (cid, name) in enumerate(pages):
            R.PAGES['www.qidian.com', f'/chapter/{R.BID}/{cid}/'] = R.chapter(cid, name, R.ONE * 2, pages[i-1] if i else None, pages[i+1] if i+1 < len(pages) else None)
        pg = visit('www.qidian.com', f'/chapter/{R.BID}/{pages[0][0]}/')
        assert pg.evaluate(STATE) is None
        pg.get_by_role('button', name='打开阅读模式').click(timeout=4000)
        until(pg, lambda s: s and s['n'], 'floating shortcut without auto-open')
        for i in range(1, len(pages)):
            pg.evaluate(f"() => {{ const s = ({IN})('.s'); s.scrollTop = s.scrollHeight; }}")
            pg.wait_for_function("t => document.querySelector('btr-reader').shadowRoot.querySelector('article:last-child h1').textContent === t", arg=pages[i][1], timeout=4000)
            assert pg.evaluate("document.querySelector('btr-reader').shadowRoot.querySelectorAll('article').length") == min(i+1, 5)
        assert pg.evaluate(STATE)['title'] == pages[-5][1]
        pg.close()
        ok('floating shortcut without auto-open, eight chapters with at most five mounted')

        # Very short chapters on a tall screen may not generate a scroll event at all.
        for i,(cid,name) in enumerate(pages):
            R.PAGES['www.qidian.com', f'/chapter/{R.BID}/{cid}/'] = R.chapter(cid, name, ['短章正文' * 17], pages[i-1] if i else None, pages[i+1] if i+1 < len(pages) else None)
        pg = visit('www.qidian.com', f'/chapter/{R.BID}/{pages[0][0]}/')
        pg.set_viewport_size({'width':1900, 'height':3200})
        pg.get_by_role('button',name='打开阅读模式').click(timeout=3500)
        pg.wait_for_function("document.querySelector('btr-reader')?.shadowRoot.querySelectorAll('article').length===5", timeout=4500)
        pg.wait_for_timeout(400)
        names = pg.locator('btr-reader article h1').all_text_contents()
        assert names == [p[1] for p in pages[:5]], names
        assert pg.evaluate(STATE)['top'] == 0
        pg.close()
        ok('short chapters fill a tall viewport automatically without evicting the one being read')

        # ---- 自动进入
        ui.evaluate("() => chrome.runtime.sendMessage({type: 'universal-set', origin: 'https://www.qidian.com', on: true, patch: {accel: false, player: false, reader: true}})"); time.sleep(.6)
        pg = visit(*R.QD(0)); s = until(pg, lambda s: s and s['n'], 'opens by itself'); painted = pg.evaluate("() => performance.getEntriesByName('first-contentful-paint')[0]?.startTime || 0")
        pg.keyboard.press('ArrowRight'); pg.wait_for_url('**/800000002/'); s = until(pg, lambda s: s and s['n'], 'and so does the next'); assert s['title'] == '第二章 旧信号'
        pg.keyboard.press('Escape'); until(pg, lambda s: s is None, 'left'); pg.reload(); time.sleep(.8); assert pg.evaluate(STATE) is None, 'left on purpose: a reload does not bring it back'
        pg.get_by_role('button', name='打开阅读模式').click(timeout=3000)
        until(pg, lambda s: s and s['n'], 'floating button after a reload')
        ok('自动进入 and floating entry on a site switched on for it')

        # Paper before the text: a page that never brings one gives way, to Escape at once and by itself after a while.
        ui.evaluate("() => chrome.runtime.sendMessage({type: 'universal-set', origin: 'https://www.zhihu.com', on: true, patch: {accel: false, player: false, reader: true}})"); time.sleep(.6)
        pg = visit('www.zhihu.com', '/question/999'); until(pg, lambda s: s and s['cover'], 'the paper'); pg.keyboard.press('Escape'); until(pg, lambda s: s is None, 'Escape gives the page back', 1000); time.sleep(1); assert pg.evaluate(STATE) is None
        pg = visit('www.zhihu.com', '/question/888'); until(pg, lambda s: s and s['cover'], 'the paper'); until(pg, lambda s: s is None, 'the paper lifts by itself', 6500)
        # The page becomes another one under the paper, or under the open text: the text is never the wrong page's.
        pg = visit('www.zhihu.com', '/question/777'); until(pg, lambda s: s and s['cover'], 'the paper'); pg.evaluate("history.pushState({}, '', '/people/shazhou')"); until(pg, lambda s: s is None, 'another page under the paper', 1500)
        pg = visit('www.zhihu.com', '/question/500000001'); until(pg, lambda s: s and s['n'], 'opens by itself'); pg.evaluate("history.pushState({}, '', '/people/shazhou')"); until(pg, lambda s: s is None, 'another page under the text', 1500)
        assert pg.evaluate("() => getComputedStyle(document.documentElement).overflow") == 'visible'
        ok('the paper gives way to Escape, to time and to another page')
        assert not errors, errors
        ctx.close()
finally:
    server.shutdown(); shutil.rmtree(tmp, ignore_errors=True)
print('browser-reader: all passed', flush=True)
