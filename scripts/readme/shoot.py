#!/usr/bin/env python3
"""Pictures for the README and the extension's own guide: shoot.py OUT [home watch tools skip limit quick palette report popup options site]

Real B 站 pages, logged out, with the working tree loaded, in light and in dark. Covers, titles and names are replaced by
drawn ones (covers.svg here and extension/ui/img/covers.svg), so no picture shows anybody's work or face. Runs headless
and muted. compose.py turns the raw shots into docs/media.
"""
import http.server, json, os, re, shutil, subprocess, sys, tempfile, threading
from pathlib import Path
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[2]
EXT, OUT = ROOT / 'extension', Path(sys.argv[1]).resolve()
WANT = set(sys.argv[2:]) or {'home', 'watch', 'tools', 'skip', 'limit', 'quick', 'palette', 'report', 'popup', 'options', 'site'}
VIDEO = 'https://www.bilibili.com/video/BV17nytzBEL9'
SVG = {m[1]: m[0] for f in (EXT / 'ui/img/covers.svg', Path(__file__).with_name('covers.svg')) for m in re.finditer(r'<symbol id="(\w+)".*?</symbol>', f.read_text(), re.S)}
CARDS = [('camp', '周末去山里露营的三天', '山间小厨老周'), ('ramen', '在家复刻一碗豚骨拉面，汤要熬多久', '芝士焗饭研究所'), ('city', '凌晨四点的城市，都有谁醒着', '猫头鹰读书会'),
         ('sea', '一个人开船过海峡，第二次出发', '灯塔以西'), ('cat', '给猫做了一扇朝南的窗', '偷懒的程序员'), ('planet', '土星的光环为什么这么薄', '宇宙尽头的地铁站'),
         ('plant', '窗台上的植物怎么过冬', '慢慢长'), ('record', '黑胶唱片是怎么存下声音的', '阿蓝的电路板'), ('road', '开三千公里，去看一场日出', '灯塔以西'),
         ('lighthouse', '守灯塔的人', '猫头鹰读书会'), ('train', '坐最慢的火车回家', '山间小厨老周'), ('coffee', '一杯手冲咖啡里的十五个变量', '芝士焗饭研究所'),
         ('bike', '花三个月翻新一辆旧自行车', '阿蓝的电路板'), ('cabin', '雪季的小木屋', '慢慢长'), ('computer', '用四十年前的电脑写代码', '偷懒的程序员')]
FACES = ['#c8795a', '#5f7f5b', '#5b8590', '#7d5a6b', '#a48a66', '#46625a']
order = {}


def picture(name):
    symbol = SVG[name]
    return re.sub(r'<symbol id="\w+"', '<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="1000"', symbol).replace('</symbol>', '</svg>')


def cover(url):
    key = re.search(r'/([\w-]{16,})\.', url)
    return CARDS[order.setdefault(key[1] if key else url, len(order)) % len(CARDS)]


def pictures(route):
    url = route.request.url
    if '/bfs/face' in url or '/face/' in url:
        return route.fulfill(content_type='image/svg+xml', body=f'<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96"><rect width="96" height="96" fill="{FACES[sum(map(ord, url)) % 6]}"/><circle cx="48" cy="40" r="17" fill="#fff" opacity=".85"/><path d="M14 96q6-34 34-34t34 34z" fill="#fff" opacity=".85"/></svg>')
    if re.search(r'/bfs/(archive|storyff|new_dyn|live)', url):
        return route.fulfill(content_type='image/svg+xml', headers={'access-control-allow-origin': '*'}, body=picture(cover(url)[0]))
    return route.continue_()


# Every card gets the words that belong to its picture.
WORDS = r'''(table) => { const by = new Map(Object.entries(table)), key = u => (/\/([\w-]{16,})\./.exec(u || '') || [])[1];
  const set = (n, t) => { if (n && n.textContent !== t) { const a = [...n.childNodes].find(c => c.nodeType === 3 && c.data.trim()) || n; a === n ? n.textContent = t : a.data = t; if (n.title) n.title = t; n.style.setProperty('text-indent', '0', 'important'); } };
  for (const img of document.querySelectorAll('img')) { const w = by.get(key(img.currentSrc || img.src)); if (!w) continue;
    const card = img.closest('.bili-video-card,.video-page-card-small,.video-page-operator-card-small,.card-box,.bili-cover-card'); if (!card) continue;
    const first = (...sel) => { for (const s of sel) { const n = card.querySelector(s); if (n) return n; } };
    set(first('.bili-video-card__info--tit a', '.bili-video-card__info--tit', '.info .title', 'p.title', '.title'), w[1]);
    set(first('.bili-video-card__info--author', '.upname .name', '.upname'), w[2]); }
  document.querySelectorAll('.bili-mini-mask,.login-tip,.lt-row,.login-panel-popover,.van-popover').forEach(n => n.remove()); }'''
STAGE = r'''([svg, title, up]) => { const v = document.querySelector('.bpx-player-video-wrap'); if (v && !v.querySelector('.shot')) { const d = document.createElement('div'); d.className = 'shot'; d.style.cssText = 'position:absolute;inset:0;z-index:3;overflow:hidden'; d.innerHTML = svg.replace('width="1600" height="1000"', 'width="100%" height="100%" preserveAspectRatio="xMidYMid slice"'); v.append(d); }
  document.querySelectorAll('.bpx-player-top-wrap,.bpx-player-row-dm-wrap,.bpx-player-subtitle-wrap,.bpx-player-toast-wrap,.bpx-player-state-wrap').forEach(n => { n.style.visibility = 'hidden'; });
  const h = document.querySelector('.video-title'), real = h?.dataset.title, name = window.__up ||= document.querySelector('.up-name')?.textContent.trim();
  const walk = root => { for (const n of root.querySelectorAll('*')) { if (n.shadowRoot) walk(n.shadowRoot); if (root === document || n.children.length) continue; for (const c of n.childNodes) if (c.nodeType === 3 && c.data.trim()) { if (real && c.data.includes(real)) c.data = c.data.replace(real, title); if (name && name !== up && c.data.includes(name)) c.data = c.data.replace(name, up); } } }; walk(document); if (h) { h.textContent = title; h.title = title; } const u = document.querySelector('.up-name'); if (u) u.textContent = up; }'''
SEED = r'''async()=>{const st=self.__BTR_STATS_CORE__,now=Date.now(),out={};let seed=7;const rnd=()=>(seed=(seed*16807)%2147483647)/2147483647;
  const UP=[['3546101','芝士焗饭研究所'],['2208517','阿蓝的电路板'],['1730964','猫头鹰读书会'],['4412078','山间小厨老周'],['987123','宇宙尽头的地铁站'],['5530021','慢慢长'],['660419','偷懒的程序员']];
  for(let i=0;i<430;i++){const k=st.addDays(st.dayKey(now),-i),d=new Date(k+'T12:00:00'),we=[0,6].includes(d.getDay()),season=.55+.45*Math.sin(i/38);
   if(rnd()<.16)continue;const min=Math.round((we?95:48)*season*(.3+rnd()*1.5)+4),h=Array(24).fill(0);let left=min*60;for(const [hr,w] of (we?[[10,.15],[14,.3],[16,.2],[21,.35]]:[[12,.25],[21,.35],[22,.3]])){const x=Math.round(min*60*w);h[hr]+=x;left-=x;}h[22]+=left;
   const up={};let r=min*60;for(let j=0;j<4;j++){const [m,n]=UP[Math.floor(rnd()*rnd()*UP.length)],x=Math.round(r*.45);r-=x;up[m]=[n,(up[m]?.[1]||0)+x];}
   out[st.storageKey(k)]={s:min*60,n:Math.max(1,Math.round(min/9)),h,up,b:rnd()<.12?1:0};}
  await chrome.storage.local.set(out);}'''


def shoot(p, theme):
    order.clear()
    profile = tempfile.mkdtemp(prefix='btr-shoot-')
    ctx = p.chromium.launch_persistent_context(profile, channel='chromium', headless=False, ignore_default_args=['--disable-extensions'], viewport={'width': 1440, 'height': 900}, device_scale_factor=2, locale='zh-CN', color_scheme=theme,
        args=['--headless=new', '--mute-audio', f'--disable-extensions-except={EXT}', f'--load-extension={EXT}'])
    sw = ctx.service_workers[0] if ctx.service_workers else ctx.wait_for_event('serviceworker')
    home = sw.url.split('/src/')[0]
    sw.evaluate("t=>chrome.storage.sync.set({uiTheme:t,homeModeChosen:true,studioNoticeSeen:true,updateCheck:false})", theme)
    ctx.route(re.compile(r'https?://[\w.]*hdslb\.com/.*'), pictures)
    if 'skip' in WANT:
        sw.evaluate("([b, segs]) => Promise.all([chrome.storage.sync.set({sbEnabled: true, sbChosen: true}), chrome.storage.local.set({sbLocalSegments: {[b]: {title: '', segs}}})])", [VIDEO[-12:], [{'id': 'shot0001', 'p': 1, 'start': 200, 'end': 262, 'category': 'sponsor', 'at': 1}]])
    pg = ctx.new_page()

    def words():
        pg.evaluate(WORDS, {k: list(CARDS[i % len(CARDS)]) for k, i in order.items()})

    def shot(name, target=None, **kw):
        pg.wait_for_timeout(250)
        (target or pg).screenshot(path=str(OUT / f'{name}-{theme}.png'), **kw)
        print(name, theme, flush=True)

    def tell(message):
        sw.evaluate("([u,m])=>chrome.tabs.query({url:u}).then(t=>chrome.tabs.sendMessage(t[0].id,m)).catch(()=>{})", ['https://www.bilibili.com/*', message])

    if WANT & {'home', 'quick', 'palette'}:
        pg.goto('https://www.bilibili.com/', wait_until='commit', timeout=60000); pg.wait_for_timeout(7000)
        words()
        for label in ('知道了',):
            b = pg.get_by_text(label, exact=True)
            if b.count(): b.first.click(); pg.wait_for_timeout(500)
        words()
        pg.mouse.move(2, 500); pg.wait_for_timeout(600)
        if 'home' in WANT: shot('home')
        if 'palette' in WANT:
            pg.keyboard.press('/'); pg.wait_for_timeout(1000); words(); shot('palette'); pg.keyboard.press('Escape'); pg.wait_for_timeout(500)
        if 'quick' in WANT:
            tell({'type': 'flow-quick-open', 'tab': 'play'}); pg.wait_for_timeout(1300); words(); shot('quick'); shot('quick-panel', pg.locator('#btr-quick .panel'))
    if WANT & {'watch', 'tools', 'skip', 'limit'}:
        pg.goto(VIDEO, wait_until='commit', timeout=60000); pg.wait_for_timeout(11000)
        order[re.search(r'/([\w-]{16,})\.', pg.evaluate("window.__INITIAL_STATE__.videoData.pic"))[1]] = 0
        pg.evaluate("() => { const v = document.querySelector('video'); v.muted = true; v.pause(); v.currentTime = 116; }"); pg.wait_for_timeout(1500)
        stage = [picture('camp'), CARDS[0][1], CARDS[0][2]]
        words(); pg.evaluate(STAGE, stage)
        if 'watch' in WANT:
            tell({'type': 'save-open', 'tab': 'gif'}); pg.wait_for_timeout(2500); words(); pg.evaluate(STAGE, stage); shot('watch')
            pg.keyboard.press('Escape'); pg.wait_for_timeout(600)
        if 'tools' in WANT:
            pg.mouse.move(500, 400); pg.wait_for_timeout(500)
            r = pg.evaluate("() => { const r = [...document.querySelectorAll('.bpx-player-control-bottom-right > *')].find(n => n.className === 'bpx-player-ctrl-btn').getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; }")
            pg.mouse.click(*r); pg.wait_for_timeout(1200); pg.mouse.move(700, 300); shot('tools'); pg.keyboard.press('Escape')
        if 'skip' in WANT:
            pg.evaluate("() => { const v = document.querySelector('video'); v.currentTime = 199; v.play(); }"); pg.wait_for_timeout(2600); pg.evaluate("() => document.querySelector('video').pause()"); pg.evaluate(STAGE, stage); pg.wait_for_timeout(300); shot('skip')
        if 'limit' in WANT:
            sw.evaluate("() => chrome.storage.sync.set({focusEnabled: true, focusWindowMinutes: 45, focusSessionMinutes: 0})")
            own = ctx.new_page(); own.goto(f'{home}/ui/options.html#focus'); own.evaluate("async () => { for (let i = 0; i < 91; i++) await chrome.runtime.sendMessage({type: 'focus-tick', seconds: 30, id: 'BV1xx411c7mD'}); }"); own.close()
            pg.evaluate("() => document.querySelector('video').play()"); pg.wait_for_timeout(7000); pg.evaluate(STAGE, stage); shot('limit')
    if 'report' in WANT:
        sw.evaluate(SEED); pg.goto(f'{home}/ui/report.html#year/2026-01-01'); pg.wait_for_timeout(1500); shot('report', full_page=True)
    if 'options' in WANT:
        pg.set_viewport_size({'width': 1200, 'height': 820})
        for name in ('home', 'filter', 'clean', 'play', 'sponsor', 'ai', 'save', 'universal', 'focus', 'lock'):
            pg.goto(f'{home}/ui/options.html#{name}'); pg.reload(); pg.wait_for_timeout(900); shot(f'set-{name}')
    if 'popup' in WANT:
        pg.set_viewport_size({'width': 380, 'height': 600}); pg.goto(f'{home}/ui/popup.html'); pg.wait_for_timeout(900); shot('popup')
    ctx.close(); shutil.rmtree(profile, ignore_errors=True)


def shoot_site(p):
    """Another site with the player and 深色模式 on, served from this machine (site.html; the video is one of the drawings)."""
    tmp = Path(tempfile.mkdtemp(prefix='btr-site-')); ext = tmp / 'ext'
    shutil.copytree(EXT, ext, ignore=shutil.ignore_patterns('tests', 'docs'))
    m = json.loads((ext / 'manifest.json').read_text()); m['host_permissions'] = ['http://127.0.0.1/*']; (ext / 'manifest.json').write_text(json.dumps(m))
    b = p.chromium.launch(channel='chromium', args=['--headless=new', '--mute-audio']); pg = b.new_page(viewport={'width': 1280, 'height': 720})
    pg.set_content('<style>body{margin:0}svg{width:100vw;height:100vh;display:block}</style>' + picture('camp').replace('width="1600" height="1000"', '')); pg.screenshot(path=str(tmp / 'f.png')); b.close()
    subprocess.run(['ffmpeg', '-v', 'error', '-loop', '1', '-i', tmp / 'f.png', '-t', '1440', '-r', '2', '-pix_fmt', 'yuv420p', '-c:v', 'libx264', '-preset', 'ultrafast', '-movflags', '+faststart', tmp / 'video.mp4'], check=True)

    class Site(http.server.BaseHTTPRequestHandler):
        def do_GET(self):
            art = re.fullmatch(r'/art/(\w+)\.svg', self.path); video = self.path == '/video.mp4'
            body = (tmp / 'video.mp4').read_bytes() if video else picture(art[1]).encode() if art else Path(__file__).with_name('site.html').read_bytes()
            at = re.match(r'bytes=(\d+)-(\d*)', self.headers.get('Range') or ''); size = len(body)
            self.send_response(206 if at else 200)
            if at: a, z = int(at[1]), int(at[2] or size - 1); body = body[a:z + 1]; self.send_header('Content-Range', f'bytes {a}-{a + len(body) - 1}/{size}')
            for k, v in (('Content-Type', 'video/mp4' if video else 'image/svg+xml' if art else 'text/html; charset=utf-8'), ('Accept-Ranges', 'bytes'), ('Content-Length', str(len(body)))): self.send_header(k, v)
            self.end_headers()
            try: self.wfile.write(body)
            except OSError: pass
        def log_message(self, *a): pass
    server = http.server.ThreadingHTTPServer(('127.0.0.1', 0), Site); threading.Thread(target=server.serve_forever, daemon=True).start()
    site = f'http://127.0.0.1:{server.server_address[1]}'
    ctx = p.chromium.launch_persistent_context(str(tmp / 'profile'), channel='chromium', headless=False, ignore_default_args=['--disable-extensions'], viewport={'width': 1440, 'height': 900}, device_scale_factor=2, locale='zh-CN', color_scheme='light',
        args=['--headless=new', '--mute-audio', f'--disable-extensions-except={ext}', f'--load-extension={ext}'])
    sw = ctx.service_workers[0] if ctx.service_workers else ctx.wait_for_event('serviceworker')
    own = ctx.new_page(); own.goto(sw.url.split('/src/')[0] + '/ui/options.html')
    for theme in ('light', 'dark'):
        own.evaluate("([o, dark, t]) => chrome.storage.sync.set({uiTheme: t}).then(() => chrome.runtime.sendMessage({type: 'universal-set', origin: o, on: true, patch: {accel: true, player: true, dark}}))", [site, 'on' if theme == 'dark' else 'off', theme])
        pg = ctx.new_page(); pg.goto(site + '/'); pg.wait_for_timeout(1800)
        pg.evaluate("() => { const v = document.querySelector('video'); v.currentTime = 552; }"); pg.wait_for_timeout(800)
        pg.mouse.move(600, 500); pg.mouse.move(620, 460); pg.wait_for_timeout(500)
        pg.locator('btr-vp [data-menu=speed]').click(); pg.wait_for_timeout(700)
        pg.screenshot(path=str(OUT / f'site-{theme}.png')); print('site', theme, flush=True); pg.close()
    ctx.close(); server.shutdown(); shutil.rmtree(tmp, ignore_errors=True)


OUT.mkdir(parents=True, exist_ok=True)
with sync_playwright() as p:
    if 'site' in WANT: shoot_site(p)
    for theme in ('light', 'dark') if WANT - {'site'} else ():
        shoot(p, theme)
