#!/usr/bin/env python3
"""Moving pictures for the README: record.py OUT [flight save read answers md note web]

Frames come from Chrome's own screencast, stamped with their real times, and are written as animated WebP (img2webp).
`flight` is the real B 站 home page opening a video; the others are the scenes of 新手引导 and 新东西
(motion-clip, motion-dark and motion-heat are scenes of 4.0: record them from that tag).
Everything on screen is replaced by the drawings, as in shoot.py. Headless and muted.
"""
import base64, io, json, re, shutil, subprocess, sys, tempfile
from pathlib import Path
from PIL import Image, ImageDraw
sys.argv, ARGS = [sys.argv[0], sys.argv[1], 'none'], sys.argv
from shoot import CARDS, EXT, VIDEO, WORDS, order, picture, pictures  # noqa: E402  (shoot.py does nothing for 'none')
from playwright.sync_api import sync_playwright

OUT = Path(ARGS[1]).resolve(); WANT = ARGS[2:] or ['flight', 'save', 'read', 'answers', 'md', 'note', 'web']


def corners(size, radius):
    big = Image.new('L', (size[0] * 3, size[1] * 3), 0); ImageDraw.Draw(big).rounded_rectangle((0, 0, size[0] * 3 - 1, size[1] * 3 - 1), radius * 3, 255)
    return big.resize(size, Image.LANCZOS)


class Film:
    def __init__(self, page, width, height):
        self.cdp, self.frames = page.context.new_cdp_session(page), []
        self.cdp.on('Page.screencastFrame', self.got)
        self.cdp.send('Page.startScreencast', {'format': 'png', 'maxWidth': width, 'maxHeight': height, 'everyNthFrame': 1})

    def got(self, e):
        self.frames.append((e['metadata']['timestamp'], e['data']))
        try: self.cdp.send('Page.screencastFrameAck', {'sessionId': e['sessionId']})
        except Exception: pass  # the last ones arrive while the page closes

    def save(self, path, fps, crop=None, length=None, width=None, quality=82, radius=0, exact=False):
        self.cdp.send('Page.stopScreencast'); tmp = Path(tempfile.mkdtemp(prefix='btr-film-'))
        t0 = self.frames[0][0]; end = min(self.frames[-1][0], t0 + (length or 1e9)); n = int((end - t0) * fps); at, last, spans = 0, None, []
        for i in range(n):  # a steady clock: the newest frame at each tick, repeated ones merged
            while at + 1 < len(self.frames) and self.frames[at + 1][0] <= t0 + i / fps: at += 1
            if self.frames[at][1] == last: spans[-1][1] += 1
            else: last = self.frames[at][1]; spans.append([last, 1])
        cmd = ['img2webp', '-loop', '0', '-kmin', '9', '-kmax', '17']
        for i, (data, ticks) in enumerate(spans):
            f, im = tmp / f'{i:04}.png', Image.open(io.BytesIO(base64.b64decode(data))).convert('RGB')
            if crop: im = im.crop(crop)
            if width: im = im.resize((width, round(im.height * width / im.width)), Image.LANCZOS)
            if radius: im.putalpha(corners(im.size, radius))
            im.save(f, compress_level=1)
            cmd += ['-d', str(round(1000 * ticks / fps)), *(['-lossless'] if exact else ['-lossy', '-q', str(quality)]), '-m', '4', str(f)]
        subprocess.run(cmd + ['-o', str(path)], check=True, stdout=subprocess.DEVNULL); shutil.rmtree(tmp)
        print(path.name, len(self.frames), 'frames in,', len(spans), 'out,', path.stat().st_size // 1024, 'KB', flush=True)


def context(p, theme, size, scale):
    # The screencast answers in CSS pixels under Playwright's own scaling, so 2x has to come from Chrome itself.
    how = {'no_viewport': True} if scale > 1 else {'viewport': size}
    ctx = p.chromium.launch_persistent_context(tempfile.mkdtemp(prefix='btr-film-'), channel='chromium', headless=False, ignore_default_args=['--disable-extensions'], locale='zh-CN', color_scheme=theme, **how,
        args=['--headless=new', '--mute-audio', f'--force-device-scale-factor={scale}', f"--window-size={size['width']},{size['height']}", f'--disable-extensions-except={EXT}', f'--load-extension={EXT}'])
    sw = ctx.service_workers[0] if ctx.service_workers else ctx.wait_for_event('serviceworker')
    sw.evaluate("t=>chrome.storage.sync.set({uiTheme:t,homeModeChosen:true,studioNoticeSeen:true,updateCheck:false,sbChosen:true})", theme)
    return ctx, sw.url.split('/src/')[0]


def scenes(p, theme, names):
    ctx, home = context(p, theme, {'width': 1280, 'height': 900}, 2)
    for name in names:
        pg = ctx.new_page(); pg.goto(f"{home}/ui/{'welcome' if name == 'save' else 'whatsnew'}.html"); pg.wait_for_timeout(500)
        box = pg.locator(f'.sc-{name}').first; well = box.evaluate_handle("n => { let w = n; while (w.parentElement && !w.classList.contains('n-art')) w = w.parentElement; return w; }").as_element()
        well.evaluate("n => { const item = n.closest('.n-item'); item.parentElement.replaceChildren(item); item.style.cssText = 'display:block;width:520px;border:0;border-radius:0;opacity:1;translate:0'; n.style.cssText = 'width:520px;height:360px'; if (n.querySelector('.sc-save,.sc-read')) n.firstElementChild.style.zoom = .8; n.scrollIntoView({block: 'center', behavior: 'instant'}); }"); pg.wait_for_timeout(400); r = well.bounding_box()
        film = Film(pg, 2560, 1800); pg.wait_for_timeout(9000)
        film.save(OUT / f'motion-{name}-{theme}.webp', 30, crop=tuple(round(v * 2) for v in (r['x'], r['y'], r['x'] + r['width'], r['y'] + r['height'])), length=8, radius=40, exact=name != 'save')
        pg.close()
    ctx.close()


def flight(p, theme):
    order.clear(); ctx, _ = context(p, theme, {'width': 1280, 'height': 800}, 1)
    
    def art_for(route):  # on the video page the picture follows from the address, so the page can name it at once
        key = re.search(r'/([\w-]{16,})\.', route.request.url)
        if key and '/video/' in (route.request.frame.url or ''): order.setdefault(key[1], sum(map(ord, key[1])) % (len(CARDS) - 1) + 1)
        return pictures(route)
    ctx.route(re.compile(r'https?://[\w.]*hdslb\.com/.*'), art_for)
    art = base64.b64encode(picture(CARDS[0][0]).encode()).decode()
    ctx.expose_function('__card', lambda key: order.setdefault(key, len(order)) % len(CARDS))
    ctx.add_init_script("""(() => { const WORDS = %s, CARDS = %s, map = {}, css = document.createElement('style');
      css.textContent = `.bpx-player-video-wrap{background:url(data:image/svg+xml;base64,%s) center/cover!important}.bpx-player-video-wrap video,.bpx-player-video-wrap bwp-video,.bpx-player-row-dm-wrap,.bpx-player-top-wrap,.bpx-player-state-wrap,.bpx-player-toast-wrap{opacity:0!important}.bili-mini-mask,.login-tip,.lt-row{display:none!important}`;
      const put = () => { if (document.documentElement && !css.isConnected) document.documentElement.append(css); }; put(); new MutationObserver(put).observe(document, {childList: true, subtree: true});
      setInterval(async () => { const video = location.pathname.includes('/video/');
        if (video) { const h = document.querySelector('.video-title'), u = document.querySelector('.up-name'), d = document.querySelector('.up-description'); if (h && h.textContent !== CARDS[0][1]) { h.textContent = CARDS[0][1]; h.style.textIndent = 0; } if (u && u.textContent !== CARDS[0][2]) u.textContent = CARDS[0][2]; if (d) d.textContent = '在山里做饭'; }
        for (const i of document.images) { const k = (/\\/([\\w-]{16,})\\./.exec(i.currentSrc || i.src) || [])[1]; if (k && /bfs.(archive|storyff)/.test(i.src) && !(k in map)) map[k] = CARDS[video ? [...k].reduce((n, c) => n + c.charCodeAt(0), 0) %% (CARDS.length - 1) + 1 : await __card(k)]; } WORDS(map); }, 40); })()"""
      % (WORDS, json.dumps(CARDS, ensure_ascii=False), art))
    pg = ctx.new_page(); pg.goto('https://www.bilibili.com/', wait_until='commit', timeout=60000); pg.wait_for_timeout(8000)
    b = pg.get_by_text('知道了', exact=True)
    if b.count(): b.first.click()
    card = pg.locator('.bili-video-card', has_text=CARDS[0][1]).first; box = card.bounding_box()
    pg.mouse.move(1277, 500); pg.wait_for_timeout(1200)
    film = Film(pg, 1280, 800); pg.wait_for_timeout(700)
    pg.mouse.move(box['x'] + 90, box['y'] + 60, steps=14); pg.wait_for_timeout(350)
    card.locator('a').first.evaluate("a => { a.target = '_self'; a.click(); }"); pg.wait_for_url('**/video/**', wait_until='commit'); pg.wait_for_timeout(3600)
    film.save(OUT / f'motion-flight-{theme}.webp', 30, width=1200, quality=82, radius=20); ctx.close()


OUT.mkdir(parents=True, exist_ok=True)
with sync_playwright() as p:
    for theme in ('light', 'dark'):
        if 'flight' in WANT: flight(p, theme)
        if [n for n in WANT if n != 'flight']: scenes(p, theme, [n for n in WANT if n != 'flight'])
