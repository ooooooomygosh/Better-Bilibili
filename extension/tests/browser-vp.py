"""通用播放器 on other sites, end to end in Chromium with the unpacked extension.

Local fixture servers only: pages and media on 127.0.0.1 (the opted-in site), the same media on localhost without CORS
(other sites' media: tainted canvas, no captureStream), and a fake OpenAI-compatible speech + chat server on 127.0.0.1.
Covers: the overlay attaches (also inside an iframe and on an MSE player), keys and gestures change time, speed, volume
and brightness, speed is remembered per site, long-press 3×, 超分 renders sharper than plain upscaling and its split
compare, the cross-origin fallback, the frame strip, page subtitles restyled, AI 听写 producing aligned cues plus
translation, and in-page 多画面 putting the page back exactly. Needs ffmpeg for the fixture clips (skips without it).
Set VP_SHOTS=<dir> to save screenshots."""
import json
import os
import pathlib
import re
import shutil
import socketserver
import subprocess
import sys
import tempfile
import threading
import time
from http.server import SimpleHTTPRequestHandler, BaseHTTPRequestHandler
from playwright.sync_api import sync_playwright, expect

ROOT = pathlib.Path(__file__).resolve().parents[1]
RESULTS = ROOT / 'tests/browser-vp-results.json'
SHOTS = os.environ.get('VP_SHOTS')
FFMPEG = shutil.which('ffmpeg')
if not FFMPEG:
    print('SKIP browser-vp: ffmpeg is not installed', flush=True)
    sys.exit(0)

results = {}


def ok(name, **data):
    results[name] = data or True
    print(f'PASS {name}' + (f' {json.dumps(data, ensure_ascii=False)}' if data else ''), flush=True)


def shot(page, name, **kw):
    if SHOTS:
        pathlib.Path(SHOTS).mkdir(parents=True, exist_ok=True)
        page.screenshot(path=str(pathlib.Path(SHOTS) / name), **kw)


class Threaded(socketserver.ThreadingMixIn, socketserver.TCPServer):
    allow_reuse_address = True
    daemon_threads = True


def media_handler(directory, cors_default):
    class H(SimpleHTTPRequestHandler):
        def __init__(self, *a, **kw):
            super().__init__(*a, directory=directory, **kw)

        def log_message(self, *a):
            pass

        def end_headers(self):
            if cors_default or 'cors=1' in self.path:
                self.send_header('Access-Control-Allow-Origin', '*')
            self.send_header('Accept-Ranges', 'bytes')
            self.send_header('Cache-Control', 'no-store')
            super().end_headers()

        def do_GET(self):
            path = self.translate_path(self.path.split('?')[0])
            rng = self.headers.get('Range')
            if not rng or not os.path.isfile(path):
                return super().do_GET()
            size = os.path.getsize(path)
            m = re.match(r'bytes=(\d*)-(\d*)', rng)
            start = int(m.group(1) or 0)
            end = min(size - 1, int(m.group(2)) if m.group(2) else size - 1)
            self.send_response(206)
            self.send_header('Content-Type', self.guess_type(path))
            self.send_header('Content-Range', f'bytes {start}-{end}/{size}')
            self.send_header('Content-Length', str(end - start + 1))
            self.end_headers()
            with open(path, 'rb') as f:
                f.seek(start)
                left = end - start + 1
                while left > 0:
                    chunk = f.read(min(65536, left))
                    if not chunk:
                        break
                    try:
                        self.wfile.write(chunk)
                    except (BrokenPipeError, ConnectionResetError):
                        return
                    left -= len(chunk)
    return H


asr_log = []


class FakeAi(BaseHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def cors(self):
        self.send_header('Access-Control-Allow-Origin', '*')
        self.send_header('Access-Control-Allow-Headers', '*')
        self.send_header('Access-Control-Allow-Methods', 'POST, GET, OPTIONS')

    def do_OPTIONS(self):
        self.send_response(204)
        self.cors()
        self.end_headers()

    def do_POST(self):
        body = self.rfile.read(int(self.headers.get('Content-Length') or 0))
        if self.path.endswith('/audio/transcriptions'):
            asr_log.append({'bytes': len(body), 'at': time.time(), 'wav': b'RIFF' in body[:2000] and b'WAVE' in body[:2000]})
            time.sleep(0.3)
            out = {'text': '第一句 第二句', 'segments': [{'start': 1.0, 'end': 3.0, 'text': f'第{len(asr_log)}段第一句'}, {'start': 4.0, 'end': 6.0, 'text': f'第{len(asr_log)}段第二句'}]}
            data = json.dumps(out, ensure_ascii=False).encode()
            self.send_response(200)
            self.cors()
            self.send_header('Content-Type', 'application/json')
            self.send_header('Content-Length', str(len(data)))
            self.end_headers()
            self.wfile.write(data)
            return
        if self.path.endswith('/chat/completions'):
            req = json.loads(body or b'{}')
            text = req['messages'][-1]['content']
            lines = json.loads(text[text.index('\n') + 1:])
            reply = json.dumps(['译：' + l for l in lines], ensure_ascii=False)
            self.send_response(200)
            self.cors()
            self.send_header('Content-Type', 'text/event-stream')
            self.end_headers()
            self.wfile.write(f'data: {json.dumps({"choices": [{"delta": {"content": reply}}]}, ensure_ascii=False)}\n\ndata: [DONE]\n\n'.encode())
            return
        self.send_response(404)
        self.cors()
        self.end_headers()


def serve(handler, host):
    srv = Threaded((host, 0), handler)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return srv


def make_media(d):
    run = lambda *a: subprocess.run([FFMPEG, '-hide_banner', '-loglevel', 'error', '-y', *a], check=True)
    src = ['-f', 'lavfi', '-i', 'testsrc2=size=960x540:rate=30', '-f', 'lavfi', '-i', "aevalsrc='0.4*sin(2*PI*440*t)*(0.6+0.4*sin(2*PI*2*t))':s=48000", '-t', '75',
           '-c:v', 'libx264', '-preset', 'ultrafast', '-profile:v', 'baseline', '-level', '3.1', '-pix_fmt', 'yuv420p', '-g', '30', '-crf', '30', '-c:a', 'aac', '-b:a', '64k']
    run(*src, '-movflags', '+faststart', str(d / 'clip.mp4'))
    run('-i', str(d / 'clip.mp4'), '-t', '20', '-c', 'copy', '-movflags', 'frag_keyframe+empty_moov+default_base_moof', str(d / 'frag.mp4'))
    (d / 'subs.vtt').write_text('WEBVTT\n\n00:00:01.000 --> 00:00:03.000\n第一句字幕\n\n00:00:04.000 --> 00:00:06.000\n第二句字幕\n', encoding='utf-8')


PAGES = {
    'plain.html': '<video muted id="v" src="/clip.mp4" controls playsinline style="width:960px;height:540px;display:block;margin:40px"></video><p style="height:1200px">正文</p>',
    'mse.html': '''<video muted id="v" playsinline style="width:960px;height:540px;display:block;margin:40px"></video><script>
const v = document.getElementById('v'), ms = new MediaSource();
v.src = URL.createObjectURL(ms);
ms.addEventListener('sourceopen', async () => {
  const sb = ms.addSourceBuffer('video/mp4; codecs="avc1.42c01f,mp4a.40.2"');
  const buf = await (await fetch('/frag.mp4')).arrayBuffer();
  sb.addEventListener('updateend', () => { try { ms.endOfStream(); } catch (_) {} }, {once: true});
  sb.appendBuffer(buf);
});
</script>''',
    'small.html': '<video muted id="v" src="/clip.mp4" playsinline style="width:440px;height:248px;display:block;margin:40px"></video><video muted id="w" src="/clip.mp4?w" playsinline style="width:320px;height:180px;display:block;margin:40px"></video>',
    'lite.html': '''<div id="p" style="position:relative;width:960px;height:540px;margin:40px"><video muted id="v" src="/clip.mp4" playsinline style="width:100%;height:100%;display:block"></video>
<div id="cover" style="position:absolute;inset:0;z-index:5"></div>
<div id="ui" style="position:absolute;left:0;right:0;bottom:0;height:48px;z-index:6;background:rgba(0,0,0,.5);display:flex;align-items:center;gap:8px;padding:0 12px">
<button id="r2" onclick="document.getElementById('v').playbackRate = 2">2x</button></div></div>''',
    'stack.html': '''<div id="p" style="position:relative;width:960px;height:540px;margin:40px">
<video id="film" src="/clip.mp4" muted playsinline style="position:absolute;inset:0;width:100%;height:100%"></video>
<video id="ad" src="/clip.mp4?ad" muted playsinline loop style="position:absolute;left:48px;top:27px;width:864px;height:486px"></video></div>''',
    'duo.html': '''<div id="p" style="position:relative;width:960px;height:540px;margin:40px">
<video id="film" src="/clip.mp4" muted playsinline style="position:absolute;inset:0;width:100%;height:100%"></video>
<video id="ad" src="/clip.mp4?ad" muted playsinline loop style="position:absolute;left:48px;top:27px;width:864px;height:486px"></video>
<div style="position:absolute;left:0;right:0;bottom:0;height:48px;z-index:6;background:rgba(0,0,0,.5)"><button>播放</button></div></div>''',
    'shadow.html': '''<div id="h"></div><script>document.getElementById('h').attachShadow({mode: 'open'}).innerHTML =
  '<video id="v" src="/clip.mp4" muted playsinline style="width:960px;height:540px;display:block;margin:40px"></video>';</script>''',
    'iframe.html': '<p>外层页面</p><iframe src="/plain.html" width="1060" height="640" allow="fullscreen; autoplay" style="border:0"></iframe>',
    'track.html': '<video muted id="v" src="/clip.mp4" controls playsinline style="width:960px;height:540px;display:block;margin:40px"><track kind="subtitles" src="/subs.vtt" srclang="zh" label="中文" default></video>',
    'tainted.html': '<video muted id="v" src="{OTHER}/clip.mp4" controls playsinline style="width:960px;height:540px;display:block;margin:40px"></video>',
    'multi.html': '''<style>.g{display:flex;flex-wrap:wrap;gap:12px;padding:20px}.g video{width:460px;height:259px;background:#000}</style>
<div class="g"><video id="a" src="/clip.mp4" muted loop autoplay playsinline></video><div><video id="b" src="/clip.mp4?b" muted loop autoplay playsinline style="border:2px solid #333"></video></div>
<video id="c" src="{OTHER}/clip.mp4" muted loop autoplay playsinline></video><p><video id="d" src="{OTHER}/clip.mp4?d" muted loop autoplay playsinline></video></p></div>''',
}


def write_pages(d, other):
    for name, body in PAGES.items():
        (d / name).write_text(f'<!doctype html><html lang="zh-CN" data-btr-vp-test><meta charset="utf-8"><title>{name}</title><body style="margin:0;font:14px system-ui">'
                              + body.replace('{OTHER}', other) + '</body></html>', encoding='utf-8')


def install(tmp):
    ext = pathlib.Path(tmp) / 'ext'
    shutil.copytree(ROOT, ext, ignore=shutil.ignore_patterns('tests', '*.md'))
    m = json.loads((ext / 'manifest.json').read_text())
    # The popup asks for a site at runtime; the fixture grants the local hosts up front.
    m['host_permissions'] = ['http://127.0.0.1/*', 'http://localhost/*']
    (ext / 'manifest.json').write_text(json.dumps(m, ensure_ascii=False))
    return ext


SR = "document.querySelector('btr-vp').shadowRoot"


def contrast(page, rect):
    """WCAG contrast between the text and the chip behind it, read from screen pixels (2x screenshot of `rect`)."""
    import base64
    png = page.screenshot(clip=rect)
    return page.evaluate('''async (b64) => {
      const img = new Image(); img.src = 'data:image/png;base64,' + b64; await img.decode();
      const c = document.createElement('canvas'); c.width = img.width; c.height = img.height;
      const x = c.getContext('2d', {willReadFrequently: true}); x.drawImage(img, 0, 0);
      const d = x.getImageData(0, 0, c.width, c.height).data, L = [];
      const lin = v => { v /= 255; return v <= .03928 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; };
      for (let i = 0; i < d.length; i += 4) L.push(.2126 * lin(d[i]) + .7152 * lin(d[i + 1]) + .0722 * lin(d[i + 2]));
      L.sort((a, b) => a - b);
      const bg = L[Math.floor(L.length * .3)], fg = L[Math.floor(L.length * .985)];
      return {ratio: (fg + .05) / (bg + .05), fg, bg};
    }''', base64.b64encode(png).decode())


def rect_of(page, js):
    return page.evaluate(f"(() => {{ const r = ({js}).getBoundingClientRect(); return {{x: r.x, y: r.y, width: r.width, height: r.height, bottom: r.bottom, right: r.right}}; }})()")


def edge_energy(page, sel_canvas_js):
    return page.evaluate('''([js]) => {
      const host = document.querySelector('btr-vp'), v = document.getElementById('v');
      host.dispatchEvent(new Event('btr-vp-test'));
      const sr = host.shadowRoot.querySelector('canvas.vp-test-snap');
      const w = sr.width, h = sr.height, m = (src) => {
        const c = document.createElement('canvas'); c.width = w; c.height = h;
        const x = c.getContext('2d', {willReadFrequently: true}); x.imageSmoothingQuality = 'low'; x.drawImage(src, 0, 0, w, h);
        const d = x.getImageData(0, 0, w, h).data; let s = 0, n = 0;
        for (let y = 1; y < h - 1; y += 2) for (let i = 1; i < w - 1; i += 2) {
          const k = (y * w + i) * 4, l = d[k] * .3 + d[k + 1] * .59 + d[k + 2] * .11;
          const r = d[k + 4] * .3 + d[k + 5] * .59 + d[k + 6] * .11, b = d[k + w * 4] * .3 + d[k + w * 4 + 1] * .59 + d[k + w * 4 + 2] * .11;
          s += (r - l) ** 2 + (b - l) ** 2; n++;
        }
        return Math.sqrt(s / n);
      };
      return {sr: m(sr), plain: m(v), w, h};
    }''', [sel_canvas_js])


def main():
    with tempfile.TemporaryDirectory(prefix='btr-vp-') as tmp:
        tmp = pathlib.Path(tmp)
        site = tmp / 'site'
        site.mkdir()
        make_media(site)
        other = serve(media_handler(str(site), False), 'localhost')
        other_origin = f'http://localhost:{other.server_address[1]}'
        write_pages(site, other_origin)
        pages = serve(media_handler(str(site), True), '127.0.0.1')
        origin = f'http://127.0.0.1:{pages.server_address[1]}'
        ai = serve(FakeAi, '127.0.0.1')
        ai_base = f'http://127.0.0.1:{ai.server_address[1]}/v1'
        ext = install(tmp)
        exe = os.environ.get('CHROMIUM_PATH') or None
        args = ['--headless=new', '--mute-audio', f'--disable-extensions-except={ext}', f'--load-extension={ext}', '--autoplay-policy=no-user-gesture-required']
        if sys.platform == 'darwin':
            args += ['--use-angle=metal', '--enable-gpu']
        else:
            args += ['--enable-unsafe-swiftshader']
        with sync_playwright() as p:
            ctx = p.chromium.launch_persistent_context(str(tmp / 'profile'), executable_path=exe, channel=None if exe else 'chromium', headless=False,
                                                       args=args, viewport={'width': 1280, 'height': 800}, device_scale_factor=2, locale='zh-CN', accept_downloads=True)
            try:
                run(ctx, origin, other_origin, ai_base)
            finally:
                ctx.close()
        for s in (pages, other, ai):
            s.shutdown()
    RESULTS.write_text(json.dumps(results, ensure_ascii=False, indent=2) + '\n')


def run(ctx, origin, other_origin, ai_base):
    sw = ctx.service_workers[0] if ctx.service_workers else ctx.wait_for_event('serviceworker')
    sw.evaluate('''([o]) => chrome.storage.sync.set({universalSites: [o], universalSiteFlags: {[o]: {accel: false, player: true}},
        enabled: false, statsEnabled: false, focusEnabled: false, aiEnabled: true})''', [origin])
    sw.evaluate('chrome.permissions.contains = async () => true')
    for _ in range(50):
        regs = sw.evaluate('chrome.scripting.getRegisteredContentScripts().then(r => r.map(x => x.id))')
        if any('player' in r for r in regs):
            break
        time.sleep(0.1)
    assert any('player' in r for r in regs), regs
    assert sw.evaluate('JSON.stringify(self.VP_SCRIPTS)') == json.dumps([{'id': 'player', 'js': ['src/vp-boot.js'], 'world': 'ISOLATED', 'allFrames': True, 'runAt': 'document_idle', 'flag': 'player', 'matchOriginAsFallback': True}], separators=(',', ':'))
    ok('the player is registered only for the opted-in site', registrations=regs)

    page = ctx.new_page()
    page.goto(f'{origin}/plain.html')
    host = page.locator('btr-vp')
    expect(host).to_have_count(1, timeout=10000)
    page.wait_for_function("document.getElementById('v').readyState >= 2")
    assert page.evaluate("document.querySelector('btr-vp').dataset.mode") == 'full'
    assert page.evaluate("!document.getElementById('v').hasAttribute('controls')"), 'native controls removed while we own the video'
    geo = page.evaluate('''() => { const a = document.getElementById('v').getBoundingClientRect(), b = document.querySelector('btr-vp').getBoundingClientRect();
        return [a.x - b.x, a.y - b.y, a.width - b.width, a.height - b.height].map(Math.abs).every(d => d < 1); }''')
    assert geo, 'host sits exactly on the video box'
    ok('overlay attaches on a plain <video> and replaces the browser controls')

    page.mouse.move(500, 300)
    bar = page.locator('btr-vp .bar')
    page.wait_for_function("getComputedStyle(document.querySelector('btr-vp').shadowRoot.querySelector('.chrome')).opacity === '1'")
    page.evaluate("document.getElementById('v').pause(); document.getElementById('v').currentTime = 10")
    page.wait_for_function("Math.abs(document.getElementById('v').currentTime - 10) < .1")
    vt = lambda: page.evaluate("document.getElementById('v').currentTime")
    page.keyboard.press('ArrowRight')
    assert abs(vt() - 15) < 0.2, vt()
    page.keyboard.press('ArrowLeft'); page.keyboard.press('ArrowLeft')
    assert abs(vt() - 5) < 0.2, vt()
    rate = lambda: page.evaluate("document.getElementById('v').playbackRate")
    page.keyboard.press(']')
    assert rate() == 1.1
    assert page.evaluate(f"{SR}.querySelector('.hud').hasAttribute('data-on') && {SR}.querySelector('.hud b').textContent") == '1.1×', 'a speed change shows the centred HUD'
    page.keyboard.press(']'); page.keyboard.press(']')
    assert rate() == 1.5 and page.evaluate("document.getElementById('v').preservesPitch")
    page.keyboard.press('Shift+BracketLeft')
    assert abs(rate() - 1.45) < 1e-6, rate()
    page.evaluate("const v = document.getElementById('v'); v.muted = false; v.volume = .5")  # unmuted only inside the page: Chrome runs with --mute-audio
    page.keyboard.press('ArrowDown')
    assert abs(page.evaluate("document.getElementById('v').volume") - 0.45) < 1e-6
    page.keyboard.press('Space')
    page.wait_for_function("!document.getElementById('v').paused")
    page.keyboard.press('Space')
    page.wait_for_function("document.getElementById('v').paused")
    # A site that resets the rate on its own gets answered (three times here), a speed picked with the site's own control is kept.
    time.sleep(1.2)  # a change within a second of the viewer's own input counts as theirs
    page.evaluate("document.getElementById('v').playbackRate = 1")
    page.wait_for_function("document.getElementById('v').playbackRate === 1.45")
    ok('keys: ←/→ seek 5 s, [ ] speed ladder and Shift fine steps with pitch kept, ↓ volume, space; a site resetting the rate is answered')

    # Speed memory per site.
    time.sleep(0.4)
    page.reload()
    expect(page.locator('btr-vp')).to_have_count(1, timeout=10000)
    page.wait_for_function("document.getElementById('v').readyState >= 1")
    page.wait_for_function("document.getElementById('v').playbackRate === 1.45")
    ok('speed is remembered for the site across reloads')

    # Gestures with the mouse: drag right to seek, right-half vertical for volume, left-half for brightness, long-press 3×, wheel.
    page.evaluate("const v = document.getElementById('v'); v.pause(); v.currentTime = 20; v.muted = false; v.volume = .5")
    page.wait_for_function("Math.abs(document.getElementById('v').currentTime - 20) < .1")
    box = page.evaluate("(() => { const r = document.getElementById('v').getBoundingClientRect(); return {x: r.x, y: r.y, w: r.width, h: r.height}; })()")
    cx, cy = box['x'] + box['w'] * 0.4, box['y'] + box['h'] * 0.45
    page.mouse.move(cx, cy); page.mouse.down()
    for i in range(1, 11):
        page.mouse.move(cx + 24 * i, cy)
    hud = page.evaluate("document.querySelector('btr-vp').shadowRoot.querySelector('.hud b').textContent")
    page.mouse.up()
    page.wait_for_function("document.getElementById('v').currentTime > 25")
    seek = vt() - 20
    assert abs(seek - 240 / 960 * 75) < 1.5, seek
    assert '/' in hud, hud
    rx = box['x'] + box['w'] * 0.8
    page.mouse.move(rx, cy + 100); page.mouse.down()
    for i in range(1, 9):
        page.mouse.move(rx, cy + 100 - 20 * i)
    page.mouse.up()
    vol = page.evaluate("document.getElementById('v').volume")
    assert vol > 0.75, vol
    lx = box['x'] + box['w'] * 0.15
    page.mouse.move(lx, cy); page.mouse.down()
    for i in range(1, 6):
        page.mouse.move(lx, cy + 20 * i)
    page.mouse.up()
    flt = page.evaluate("document.getElementById('v').style.filter")
    assert 'brightness(' in flt, flt
    b = float(re.search(r'brightness\(([\d.]+)', flt).group(1))
    assert b < 1, flt
    page.mouse.move(cx, cy); page.mouse.down()
    page.wait_for_function("document.getElementById('v').playbackRate === 3")
    held = page.evaluate("document.querySelector('btr-vp').shadowRoot.querySelector('.hold span').textContent")
    page.mouse.up()
    page.wait_for_function("document.getElementById('v').playbackRate === 1.45")
    v0 = page.evaluate("document.getElementById('v').volume")
    page.mouse.move(cx, cy)
    time.sleep(0.5)
    page.mouse.wheel(0, -100)
    page.wait_for_function(f"document.getElementById('v').volume > {v0} + .04")
    page.evaluate("document.getElementById('v').pause()")
    paused = page.evaluate("document.getElementById('v').paused")
    page.mouse.click(cx, cy)
    page.wait_for_function("!document.getElementById('v').paused")
    ok('gestures: drag to seek with a preview, right-half drag volume, left-half brightness, long-press 3× and back, wheel volume, click to play',
       seekSeconds=round(seek, 2), volume=vol, brightness=b, hold=held, paused_before_click=paused)
    page.mouse.move(cx, cy + 60)
    shot(page, 'overlay.png')

    # 超分: same-origin clip, so WebGL may read it. Rendering must be sharper than a plain bilinear upscale.
    page.evaluate("const v = document.getElementById('v'); v.currentTime = 12; v.pause()")
    page.wait_for_function("Math.abs(document.getElementById('v').currentTime - 12) < .1")
    page.mouse.move(cx, cy)
    page.locator('btr-vp [data-menu=sr]').click()
    page.locator('btr-vp .menu [data-sr=fsr]').click()
    page.wait_for_function("(() => { const c = document.querySelector('btr-vp').shadowRoot.querySelector('.sr canvas'); return c && c.width > 960; })()", timeout=10000)
    page.evaluate("document.getElementById('v').play()")
    time.sleep(2.0)
    page.evaluate("document.getElementById('v').pause()")
    time.sleep(0.3)
    e = edge_energy(page, '')
    assert e['sr'] > e['plain'] * 1.1, e
    # Stats in the menu (reopen to refresh).
    page.mouse.move(cx, cy)
    page.locator('btr-vp [data-menu=sr]').click()
    page.evaluate("document.getElementById('v').play()")
    time.sleep(1.5)
    page.mouse.move(cx, cy)
    page.locator('btr-vp [data-menu=sr]').click()
    stat = page.evaluate("document.querySelector('btr-vp').shadowRoot.querySelector('.menu .stat')?.textContent || ''")
    fps = float(re.search(r'([\d.]+) fps', stat).group(1)) if 'fps' in stat else 0
    gpu = float(re.search(r'GPU ([\d.]+) ms', stat).group(1)) if 'GPU' in stat else -1
    # The panel floats a constant gap above the bar; its rows line up on one inset; the split row is a real switch.
    time.sleep(0.6)  # the card has settled
    geo = page.evaluate(f'''(() => {{ const s = {SR}, m = s.querySelector('.menu').getBoundingClientRect(), b = s.querySelector('.bar').getBoundingClientRect();
        const x = e => Math.round(e.getBoundingClientRect().left - m.left);
        const range = s.querySelector('.menu .slider input');
        return {{gap: b.top - m.bottom, h3: [...s.querySelectorAll('.menu h3')].map(x), seg: [...s.querySelectorAll('.menu .seg')].map(x),
          note: [...s.querySelectorAll('.menu .note, .menu .stat')].map(x), overflowX: s.querySelector('.menu').scrollWidth - s.querySelector('.menu').clientWidth}}; }})()''')
    assert 6 <= geo['gap'] <= 12, geo
    assert len(set(geo['h3'] + geo['note'])) == 1 and len(set(geo['seg'])) == 1 and geo['h3'][0] - geo['seg'][0] == 10, geo
    assert geo['overflowX'] <= 0, geo
    sw_off = page.evaluate(f"(() => {{ const r = {SR}.querySelector('.menu [data-split] .sw').getBoundingClientRect(); return [r.width, r.height]; }})()")
    assert sw_off[0] >= 28 and 16 <= sw_off[1] <= 20, sw_off
    page.locator('btr-vp .menu [data-split]').click()
    page.wait_for_function("!!document.querySelector('btr-vp').shadowRoot.querySelector('[class^=vp-sr-]')")
    page.wait_for_function(f"getComputedStyle({SR}.querySelector('.menu [data-split] .sw'), '::after').transform === 'matrix(1, 0, 0, 1, 12, 0)'")
    assert page.evaluate(f"getComputedStyle({SR}.querySelector('.menu [data-split] .sw'), '::before').opacity") == '1'
    page.mouse.move(cx, cy)
    time.sleep(0.8)  # the compare line has faded in
    tags = []
    for cls in ('l', 'r'):
        r = rect_of(page, f"{SR}.querySelector('.vp-sr-tag-{cls}')")
        assert r['width'] > 20 and r['height'] >= 20, r
        tags.append(round(contrast(page, {k: r[k] for k in ('x', 'y', 'width', 'height')})['ratio'], 1))
    assert min(tags) >= 10, tags  # the brightness gesture dims the picture only, never these chips
    shot(page, 'sr-split.png')
    ok('超分 panel: a constant gap above the bar, one text inset, a switch with a track and a knob, legible 原画/超分 chips', gap=geo['gap'], switch=sw_off, labelContrast=tags)
    page.locator('btr-vp .menu [data-sr=anime]').click()
    time.sleep(1.0)
    page.evaluate("document.getElementById('v').pause()")
    time.sleep(0.3)
    ea = edge_energy(page, '')
    assert ea['sr'] > ea['plain'], ea
    page.locator('btr-vp .menu [data-sr=""]').click()
    page.wait_for_function("!document.querySelector('btr-vp').shadowRoot.querySelector('.sr canvas')")
    ok('超分: FSR renders at device pixels and sharper than plain upscaling, split compare, anime mode, off removes the canvas',
       fsr=round(e['sr'], 2), plain=round(e['plain'], 2), anime=round(ea['sr'], 2), out=f"{e['w']}x{e['h']}", fps=fps, gpuMs=gpu, stat=stat)

    # 取帧: 16 frames by default, then 8; save writes one PNG.
    page.keyboard.press('Escape')
    page.mouse.move(cx, cy)
    page.locator('btr-vp [data-act=strip]').click()
    page.wait_for_function("document.querySelector('btr-vp').shadowRoot.querySelector('.sheet')?.dataset.frames === '16'", timeout=30000)
    shot(page, 'strip.png')
    page.locator('btr-vp .sheet [data-n="8"]').click()
    page.wait_for_function("document.querySelector('btr-vp').shadowRoot.querySelector('.sheet')?.dataset.frames === '8'", timeout=30000)
    with page.expect_download() as dl:
        page.locator('btr-vp .sheet [data-x=save]').click()
    path = dl.value.path()
    png = pathlib.Path(path).read_bytes()
    assert png[:8] == b'\x89PNG\r\n\x1a\n' and len(png) > 50000, len(png)
    sheet = page.evaluate("document.querySelector('btr-vp').shadowRoot.querySelector('.sheet').dataset.sheet")
    page.locator('btr-vp .sheet .frame').nth(2).click()
    page.wait_for_function("Math.abs(document.getElementById('v').currentTime - 75 / 8 * 2.5) < .6")
    ok('取帧: 16 and 8 evenly spaced frames, a contact sheet PNG, clicking a frame seeks there', sheet=sheet, pngBytes=len(png))

    # 截图 (S): same-origin, so a PNG download.
    page.mouse.move(cx, cy)
    with page.expect_download() as dl:
        page.keyboard.press('s')
    assert pathlib.Path(dl.value.path()).read_bytes()[:4] == b'\x89PNG'
    ok('截图 saves a PNG of the current frame')

    # Scrubbing the bar: a frame and the time above the pointer, the playhead follows the drag, the buffered range shows.
    page.goto(f'{origin}/plain.html')
    expect(page.locator('btr-vp')).to_have_count(1, timeout=10000)
    page.wait_for_function("document.getElementById('v').readyState >= 2")
    page.evaluate("const v = document.getElementById('v'); v.pause(); v.currentTime = 1")
    page.mouse.move(500, 300)
    pr = rect_of(page, f"{SR}.querySelector('.prog')")
    page.mouse.move(pr['x'] + pr['width'] * 0.5, pr['y'] + pr['height'] / 2)
    page.wait_for_function(f"!{SR}.querySelector('.tip canvas').hidden", timeout=8000)
    time.sleep(0.3)
    tipr = rect_of(page, f"{SR}.querySelector('.tip')")
    assert tipr['bottom'] <= pr['y'] + 2 and abs(tipr['x'] + tipr['width'] / 2 - (pr['x'] + pr['width'] * 0.5)) < 2, (tipr, pr)
    tip_text = page.evaluate(f"{SR}.querySelector('.tip b').textContent")
    assert tip_text in ('00:37', '00:38'), tip_text
    page.wait_for_function(f"{SR}.querySelectorAll('.buf').length >= 1")
    page.mouse.down()
    seen = []
    for i in range(1, 9):
        page.mouse.move(pr['x'] + pr['width'] * (0.5 - i * 0.04), pr['y'] + pr['height'] / 2)
        time.sleep(0.05)
        seen.append(round(vt(), 1))
    page.mouse.up()
    page.wait_for_function("Math.abs(document.getElementById('v').currentTime - 75 * .18) < .6")
    assert len(set(seen)) >= 3, seen
    shot(page, 'scrub.png', clip={'x': pr['x'] + pr['width'] * 0.18 - 160, 'y': pr['y'] - 150, 'width': 600, 'height': 200})
    ok('scrubbing: a frame preview and the time above the pointer, the video follows the drag, buffered range drawn', tip=tip_text, during=seen)

    # Focus ring, dark appearance, reduced motion, idle hide with the cursor hidden in our fullscreen.
    page.mouse.move(5, 700)
    page.wait_for_function(f"!{SR}.querySelector('.root').hasAttribute('data-chrome')", timeout=6000)
    page.mouse.click(300, 760)
    page.keyboard.press('Shift+Tab')  # back from the text below the video lands on the bar's last button
    ring = page.evaluate(f"(() => {{ const a = {SR}.activeElement; return a ? [a.className, getComputedStyle(a).outlineStyle, {SR}.querySelector('.root').hasAttribute('data-chrome')] : null; }})()")
    assert ring and ring[1] == 'solid' and ring[2], ring
    page.emulate_media(color_scheme='dark')
    page.mouse.move(500, 300)
    page.locator('btr-vp [data-menu=speed]').click()
    card = page.evaluate(f"getComputedStyle({SR}.querySelector('.menu')).backgroundColor")
    assert card == 'rgb(34, 34, 39)', card
    time.sleep(0.5)
    shot(page, 'menu-dark.png', clip={'x': 500, 'y': 100, 'width': 520, 'height': 520})
    page.keyboard.press('Escape')
    # A card closed while it is still opening turns round from where it is (no jump to either end).
    time.sleep(0.4)
    op = f"+getComputedStyle({SR}.querySelector('.menu')).opacity"
    page.locator('btr-vp [data-menu=speed]').click()
    time.sleep(0.06)
    mid = page.evaluate(op)
    page.keyboard.press('Escape')
    # Sampled in the page, frame by frame, so a slow runner's round trips do not count: from the first frame after
    # Escape the card heads back down from wherever it had got to, never jumping to either end.
    back = page.evaluate(f"""() => new Promise(done => {{ const m = {SR}.querySelector('.menu'), out = [];
      const step = () => {{ out.push(+getComputedStyle(m).opacity); if (out.length < 8) requestAnimationFrame(step); else done(out); }};
      step(); }})""")
    assert 0.05 < mid < 1 and 0.05 < back[0] < 1, (mid, back)
    assert all(b <= a + 0.02 for a, b in zip(back, back[1:])) and back[-1] < back[0], (mid, back)
    page.wait_for_function(f"getComputedStyle({SR}.querySelector('.menu')).visibility === 'hidden'", timeout=2000)
    page.emulate_media(color_scheme='light', reduced_motion='reduce')
    page.wait_for_function(f"['none', 'matrix(1, 0, 0, 1, 0, 0)'].includes(getComputedStyle({SR}.querySelector('.menu')).transform)")
    page.emulate_media(reduced_motion='no-preference')
    page.mouse.click(300, 760)
    page.mouse.move(500, 300)
    page.keyboard.press('f')
    page.wait_for_function("!!document.fullscreenElement", timeout=5000)
    page.evaluate("document.getElementById('v').play()")
    page.mouse.move(600, 320)
    page.wait_for_function(f"{SR}.querySelector('.root').hasAttribute('data-chrome')")
    page.wait_for_function(f"!{SR}.querySelector('.root').hasAttribute('data-chrome') && {SR}.querySelector('.root').hasAttribute('data-hide-cursor')", timeout=6000)
    cursor = page.evaluate(f"getComputedStyle({SR}.querySelector('.root')).cursor")
    assert cursor == 'none', cursor
    page.evaluate("document.exitFullscreen()")
    page.wait_for_function("!document.fullscreenElement")
    page.evaluate("document.getElementById('v').pause()")
    ok('focus ring on keyboard focus, dark cards under a dark scheme, reduced motion stills the menu, idle fullscreen hides bar and cursor', card=card)

    # One trace while opening menus and scrubbing: report the longest frame and the longest main-thread task.
    time.sleep(0.5)
    pr = rect_of(page, f"{SR}.querySelector('.prog')")
    cdp = page.context.new_cdp_session(page)
    events = []
    cdp.on('Tracing.dataCollected', lambda e: events.extend(e['value']))
    page.evaluate("window.__raf = []; (function f(t) { window.__raf.push(t); if (window.__raf.length < 100000) requestAnimationFrame(f); })(performance.now())")
    cdp.send('Tracing.start', {'categories': 'devtools.timeline,disabled-by-default-devtools.timeline.frame,toplevel', 'transferMode': 'ReportEvents'})
    page.mouse.move(500, 300)
    for name in ('speed', 'sr', 'more', 'speed'):
        page.locator(f'btr-vp [data-menu={name}]').click()
        time.sleep(0.45)
    page.keyboard.press('Escape')
    time.sleep(0.3)
    pr = rect_of(page, f"{SR}.querySelector('.prog')")
    page.mouse.move(pr['x'] + 40, pr['y'] + pr['height'] / 2)
    page.mouse.down()
    for i in range(30):
        page.mouse.move(pr['x'] + 40 + i * 20, pr['y'] + pr['height'] / 2)
        time.sleep(0.016)
    page.mouse.up()
    time.sleep(0.4)
    done = []
    cdp.on('Tracing.tracingComplete', lambda e: done.append(1))
    cdp.send('Tracing.end')
    for _ in range(100):
        if done:
            break
        time.sleep(0.1)
    raf = page.evaluate("(() => { const a = window.__raf.slice(-400); let m = 0; for (let i = 1; i < a.length; i++) m = Math.max(m, a[i] - a[i - 1]); window.__raf.length = 1e9; return {max: m, n: a.length}; })()")
    main_tid = {(e['pid'], e['tid']) for e in events if e.get('name') == 'thread_name' and e.get('args', {}).get('name') == 'CrRendererMain'}
    if not main_tid:  # no metadata event: the renderer main thread is the one running the page's timer and frame work
        main_tid = {(e['pid'], e['tid']) for e in events if e.get('name') in ('FunctionCall', 'UpdateLayoutTree', 'Paint')}
    names = ('RunTask', 'ThreadControllerImpl::RunTask')
    tasks = sorted((e.get('dur', 0) / 1000 for e in events if e.get('name') in names and (e['pid'], e['tid']) in main_tid and e.get('ph') == 'X'), reverse=True)
    print('trace events', len(events), 'main threads', len(main_tid), 'tasks', len(tasks), flush=True)
    long_task = round(tasks[0] if tasks else 0, 1)
    assert raf['max'] < 120 and long_task < 100, (raf, tasks[:5])
    ok('trace: menus and scrubbing', longestFrameMs=round(raf['max'], 1), frames=raf['n'], longestMainTaskMs=long_task, top5TasksMs=[round(t, 1) for t in tasks[:5]])

    # Small players: ≤ 480 px collapses 字幕/超分/多画面/取帧/截图 into ⋯, every visible button fits in the bar.
    page.goto(f'{origin}/small.html')
    expect(page.locator('btr-vp')).to_have_count(2, timeout=10000)
    page.wait_for_function("[...document.querySelectorAll('video')].every(v => v.readyState >= 1)")
    fits = {}
    for i, vid in enumerate(('v', 'w')):
        r = rect_of(page, f"document.getElementById('{vid}')")
        page.mouse.move(r['x'] + r['width'] / 2, r['y'] + r['height'] / 3)
        hs = f"document.querySelectorAll('btr-vp')[{i}].shadowRoot"
        page.wait_for_function(f"{hs}.querySelector('.root').hasAttribute('data-chrome')")
        time.sleep(0.5)
        fits[vid] = page.evaluate("""(hs) => { const s = document.querySelectorAll('btr-vp')[hs].shadowRoot, b = s.querySelector('.bar').getBoundingClientRect();
            const vis = [...s.querySelectorAll('.bar .btn')].filter(e => e.getClientRects().length);
            return {small: s.querySelector('.root').hasAttribute('data-small'), shown: vis.map(e => e.dataset.act || e.dataset.menu),
              fit: vis.every(e => { const r = e.getBoundingClientRect(); return r.left >= b.left - .5 && r.right <= b.right + .5; })}; }""", i)
        assert fits[vid]['small'] and fits[vid]['fit'], fits
        assert not {'sub', 'sr', 'multi', 'strip', 'shot'} & set(fits[vid]['shown']), fits
        page.locator('btr-vp').nth(i).locator('[data-menu=more]').click()
        items = page.evaluate(f"[...{hs}.querySelectorAll('.menu .item')].map(e => e.dataset.do)")
        assert {'speedmenu', 'submenu', 'srmenu', 'strip', 'shot'} <= set(items), items
        time.sleep(0.5)
        shot(page, f'small-{vid}.png', clip={'x': max(0, r['x'] - 10), 'y': max(0, r['y'] - 10), 'width': r['width'] + 20, 'height': r['height'] + 20})
        page.keyboard.press('Escape')
    ok('small players keep the bar on one line and move the rest into ⋯', **fits)

    # Lite (the site draws its own controls): its shortcuts stay its own, only the speed keys are ours, and a speed
    # picked with the site's own button is kept rather than fought.
    page.goto(f'{origin}/lite.html')
    expect(page.locator('btr-vp')).to_have_count(1, timeout=10000)
    page.wait_for_function("document.getElementById('v').readyState >= 2")
    assert page.evaluate("document.querySelector('btr-vp').dataset.mode") == 'lite'
    page.evaluate("document.getElementById('v').pause()")
    page.mouse.move(500, 300)
    page.keyboard.press('k'); page.keyboard.press('ArrowRight')
    assert page.evaluate("document.getElementById('v').paused && document.getElementById('v').currentTime < 1"), 'lite leaves k and arrows to the site'
    page.keyboard.press('Backslash')
    assert rate() == 1
    page.keyboard.press(']')
    assert rate() == 1.1
    page.keyboard.press('Backslash')
    page.locator('#r2').click()
    time.sleep(1.6)
    assert rate() == 2, rate()
    page.mouse.move(500, 300)
    page.wait_for_function(f"getComputedStyle({SR}.querySelector('.back')).opacity === '1'")
    assert page.evaluate("document.getElementById('p').lastElementChild.tagName") == 'BTR-VP', 'lite sits last in the player box, above the site layers'
    page.locator('btr-vp .back .pill').click()  # Playwright refuses if the site's full-size layer covers it
    time.sleep(0.6)
    lr = page.evaluate(f"(() => {{ const m = {SR}.querySelector('.menu').getBoundingClientRect(), p = {SR}.querySelector('.back .pill').getBoundingClientRect(); return [m.top - p.bottom, m.left - p.left]; }})()")
    assert 4 <= lr[0] <= 14 and abs(lr[1]) < 1.5, lr
    shot(page, 'lite-menu.png', clip={'x': 30, 'y': 30, 'width': 600, 'height': 560})
    page.keyboard.press('Escape')
    page.wait_for_function(f"!{SR}.querySelector('.menu').hasAttribute('data-open')", timeout=2000)
    ok('lite: site shortcuts left alone, speed keys ours, the site\'s own speed button is respected, the menu hangs under its pill, Esc closes it', menuOffset=lr)

    # 字幕 from the page's own track: restyled, native rendering hidden.
    page.goto(f'{origin}/track.html')
    expect(page.locator('btr-vp')).to_have_count(1, timeout=10000)
    page.wait_for_function("document.getElementById('v').readyState >= 1")
    page.mouse.move(500, 300)
    page.locator('btr-vp [data-menu=sub]').click()
    page.locator('btr-vp .menu [data-sub=track]').first.click()
    page.evaluate("const v = document.getElementById('v'); v.pause(); v.currentTime = 1.5")
    page.wait_for_function("document.querySelector('btr-vp').shadowRoot.querySelector('.cue').textContent === '第一句字幕'", timeout=8000)
    assert page.evaluate("document.getElementById('v').textTracks[0].mode") == 'hidden'
    page.evaluate("document.getElementById('v').currentTime = 4.5")
    page.wait_for_function("document.querySelector('btr-vp').shadowRoot.querySelector('.cue').textContent === '第二句字幕'")
    ok('字幕: the page <track> shows in our style and the browser rendering is hidden')

    # AI 听写 with the fake speech server, then translation with the fake chat server.
    sw.evaluate('''([b]) => chrome.storage.local.set({aiAsrConfig: {provider: 'custom', format: 'openai', baseUrl: b, model: 'whisper-1', apiKey: ''},
        aiConfig: {provider: 'custom', format: 'openai', baseUrl: b, model: 'test-model', apiKey: ''}})''', [ai_base])
    page.goto(f'{origin}/plain.html')
    expect(page.locator('btr-vp')).to_have_count(1, timeout=10000)
    page.wait_for_function("document.getElementById('v').readyState >= 2")
    page.evaluate("const v = document.getElementById('v'); v.pause(); v.currentTime = 2")
    page.mouse.move(500, 300)
    page.keyboard.press('Backslash')
    for _ in range(5):
        page.keyboard.press(']')
    page.wait_for_function("document.getElementById('v').playbackRate === 2")
    page.locator('btr-vp [data-menu=sub]').click()
    t0 = time.time()
    page.locator('btr-vp .menu [data-sub=asr]').click()
    page.wait_for_function("+(document.querySelector('btr-vp').shadowRoot.querySelector('.root').dataset.asrCues || 0) >= 2", timeout=40000)
    first = time.time() - t0
    cues = page.evaluate("document.querySelector('btr-vp').shadowRoot.querySelector('.root').dataset.asrCues")
    ms = page.evaluate("+document.querySelector('btr-vp').shadowRoot.querySelector('.root').dataset.asrMs")
    note = page.evaluate("document.querySelector('btr-vp').shadowRoot.querySelector('.menu .note')?.textContent || ''")
    assert asr_log and all(x['wav'] for x in asr_log), asr_log
    # The first clip started at media 2 s and was recorded at 2×: its line at clip 1–3 s lands at media ≈ 4–8 s.
    page.evaluate("document.getElementById('v').pause()")
    page.evaluate("document.getElementById('v').currentTime = 5")
    page.wait_for_function("/段第一句/.test(document.querySelector('btr-vp').shadowRoot.querySelector('.cue').textContent)", timeout=5000)
    shown = page.evaluate("document.querySelector('btr-vp').shadowRoot.querySelector('.cue').textContent")
    page.locator('btr-vp .menu [data-sub=tr]').click()
    page.wait_for_function("/^译：/.test(document.querySelector('btr-vp').shadowRoot.querySelector('.cue.sub').textContent)", timeout=15000)
    tr = page.evaluate("document.querySelector('btr-vp').shadowRoot.querySelector('.cue.sub').textContent")
    shot(page, 'asr.png')
    page.locator('btr-vp .menu [data-sub=off]').click()
    ok('AI 听写: WAV clips from captureStream go to the speech service, lines land at the right media time at 2×, translation shows under them',
       firstCueSeconds=round(first, 1), requests=len(asr_log), lastRoundTripMs=ms, cues=cues, shown=shown, translated=tr, note=note)

    # Other site's media without CORS: 超分 falls back, 截图 and 听写 explain.
    page.goto(f'{origin}/tainted.html')
    expect(page.locator('btr-vp')).to_have_count(1, timeout=10000)
    page.wait_for_function("document.getElementById('v').readyState >= 2")
    page.mouse.move(500, 300)
    page.locator('btr-vp [data-menu=sr]').click()
    page.locator('btr-vp .menu [data-sr=fsr]').click()
    page.wait_for_function("/url\\(/.test(document.getElementById('v').style.filter)", timeout=10000)
    toast = page.evaluate("document.querySelector('btr-vp').shadowRoot.querySelector('.toast').textContent")
    assert '超分' in toast or '不允许' in toast, toast
    assert page.evaluate("!document.querySelector('btr-vp').shadowRoot.querySelector('.sr canvas')")
    page.keyboard.press('Escape')
    page.mouse.move(500, 300)
    page.keyboard.press('s')
    page.wait_for_function("/截不了图/.test(document.querySelector('btr-vp').shadowRoot.querySelector('.toast').textContent)")
    page.locator('btr-vp [data-menu=sub]').click()
    page.locator('btr-vp .menu [data-sub=asr]').click()
    page.wait_for_function("/不允许读取它的声音/.test(document.querySelector('btr-vp').shadowRoot.querySelector('.menu').textContent)")
    page.locator('btr-vp [data-menu=sub]').click()
    page.mouse.move(500, 300)
    page.locator('btr-vp [data-menu=sr]').click()
    page.locator('btr-vp .menu [data-sr=""]').click()
    page.wait_for_function("!/url\\(/.test(document.getElementById('v').style.filter)")
    ok('other sites\' media: 超分 switches to the light sharpen filter and says why, 截图 and AI 听写 explain plainly', toast=toast)

    # MSE player: overlay, keys, and the frame strip sampling in place, then back where it was.
    page.goto(f'{origin}/mse.html')
    expect(page.locator('btr-vp')).to_have_count(1, timeout=10000)
    page.wait_for_function("document.getElementById('v').readyState >= 2 && document.getElementById('v').duration > 5")
    page.evaluate("const v = document.getElementById('v'); v.pause(); v.currentTime = 6")
    page.wait_for_function("Math.abs(document.getElementById('v').currentTime - 6) < .1")
    page.mouse.move(500, 300)
    page.keyboard.press('ArrowRight')
    page.wait_for_function("Math.abs(document.getElementById('v').currentTime - 11) < .2")
    page.locator('btr-vp [data-act=strip]').click()
    page.wait_for_function("document.querySelector('btr-vp').shadowRoot.querySelector('.sheet')?.dataset.frames === '16'", timeout=30000)
    page.wait_for_function("Math.abs(document.getElementById('v').currentTime - 11) < .2", timeout=8000)
    ok('MSE player: overlay and keys work, the strip samples in place and puts the playhead back')

    released = page.evaluate("""() => {
      const s = document.querySelector('btr-vp').shadowRoot.querySelector('.sheet');
      const held = [...s.querySelectorAll('.frame canvas')];
      s.querySelector('[data-n="36"]').click();
      s.querySelector('[data-x=close]').click();
      return held.length === 16 && held.every(c => !c.width && !c.height) && !s.querySelector('.frame');
    }""")
    page.wait_for_timeout(250)
    assert released and page.evaluate("Math.abs(document.getElementById('v').currentTime - 11) < .2")
    ok('restart and immediately close an in-place strip: canvases released and original playhead restored')

    # An ad in a second <video> over the film (TED): one overlay, and it follows whichever plays.
    page.goto(f'{origin}/stack.html')
    page.evaluate("document.getElementById('film').load(); document.getElementById('ad').play()")
    page.wait_for_function("document.querySelectorAll('btr-vp').length === 2", timeout=10000)
    # The ad is drawn a little smaller, so a host's width says whose it is.
    shown = "[...document.querySelectorAll('btr-vp')].filter(h => h.style.display !== 'none').map(h => Math.round(h.getBoundingClientRect().width) === 864 ? 'ad' : 'film')"
    page.wait_for_function(f"(s => s.length === 1 && s[0] === 'ad')({shown})", timeout=4000)
    page.evaluate("document.getElementById('ad').pause(); document.getElementById('ad').remove(); document.getElementById('film').play()")
    page.wait_for_function(f"(s => s.length === 1 && s[0] === 'film')({shown})", timeout=4000)
    ok('two videos stacked in one frame get one overlay, on the one that plays')

    # A player inside a shadow root (archive.org's, web components): media events never reach the document.
    page.goto(f'{origin}/shadow.html')
    page.wait_for_function("!!document.getElementById('h').shadowRoot.querySelector('btr-vp')", timeout=10000)
    ok('overlay attaches to a video inside a shadow root')

    # A SPA replaces the entire player repeatedly without navigation or a click.
    for i in range(12):
        page.evaluate("""i => {
          const host = document.createElement('section');
          host.id = 'h'; host.dataset.n = i;
          const root = host.attachShadow({mode:'open'});
          document.getElementById('h').replaceWith(host);
          const v = document.createElement('video'); v.width = 640; v.height = 360; v.controls = true;
          root.append(v);
        }""", i)
        page.wait_for_function("document.getElementById('h').shadowRoot.querySelectorAll('btr-vp').length === 1", timeout=4000)
    page.evaluate("""() => {
      const h = document.getElementById('h');
      const v = h.shadowRoot.querySelector('video');
      window.oldPlayer = h;
      h.remove();
      window.returningVideo = v;
    }""")
    page.wait_for_function("!oldPlayer.shadowRoot.querySelector('btr-vp') && returningVideo.controls")
    page.evaluate("document.body.append(oldPlayer)")
    page.wait_for_function("!!oldPlayer.shadowRoot.querySelector('btr-vp')")
    ok('a dozen SPA shadow-player swaps release old controls, and a removed player can come back')
    page.evaluate("""() => {
      document.body.replaceChildren();
      for (let i=0; i<12; i++) {
        const box = document.createElement('div');
        box.style.cssText = 'height:420px;position:relative';
        box.innerHTML = '<video width="640" height="360" controls></video>';
        document.body.append(box);
      }
    }""")
    page.wait_for_function("document.querySelectorAll('btr-vp').length === 8")
    for block in ('last', 'first'):
        page.evaluate("k => document.body[k+'ElementChild'].scrollIntoView()", block)
        page.wait_for_function(f"!!document.body.{block}ElementChild.querySelector('btr-vp')", timeout=5000)
        assert page.locator('btr-vp').count() <= 8
    ok('the last and first videos both receive controls in a long page, at most eight live players')

    # Inside an iframe on the opted-in site.
    page.goto(f'{origin}/iframe.html')
    frame = page.frame_locator('iframe')
    expect(frame.locator('btr-vp')).to_have_count(1, timeout=10000)
    ok('overlay attaches inside an iframe of the site')

    # 多画面: four videos (two mirrored, two moved because their media is cross-origin) and the page back exactly.
    page.goto(f'{origin}/multi.html')
    page.wait_for_function("[...document.querySelectorAll('video')].every(v => v.readyState >= 2)")
    expect(page.locator('btr-vp')).to_have_count(4, timeout=10000)
    snap = '''() => { const b = document.body.cloneNode(true); b.querySelectorAll('btr-vp').forEach(x => x.remove());
        return {html: b.innerHTML, vids: [...document.querySelectorAll('video')].map(v => [v.id, v.parentElement.tagName, v.nextElementSibling?.tagName || '', v.getAttribute('style'), v.muted])}; }'''
    before = page.evaluate(snap)
    page.mouse.move(300, 160)
    first = page.locator('btr-vp').first
    if first.locator('[data-act=multi]').is_visible():
        first.locator('[data-act=multi]').click()
    else:  # a narrow player keeps 多画面 in the ⋯ menu
        first.locator('[data-menu=more]').click()
        first.locator('.menu [data-do=multi]').click()
    expect(page.locator('btr-vp-multi')).to_have_count(1, timeout=8000)
    time.sleep(1.0)
    cells = page.evaluate("document.querySelector('btr-vp-multi').shadowRoot.querySelectorAll('video').length")
    shot(page, 'multiview.png')
    page.keyboard.press('Escape')
    expect(page.locator('btr-vp-multi')).to_have_count(0, timeout=5000)
    after = page.evaluate(snap)
    assert after == before, (before, after)
    assert page.evaluate("[...document.querySelectorAll('video')].every(v => !v.paused)")
    ok('多画面: every video on one screen, and the page, parents, styles and mute states are exactly as before after Esc', cells=cells)

    # Two overlays in one player box (lite) stand side by side at its end instead of pushing each other out each second;
    # one the site pushes aside comes back at its full size.
    sw.evaluate("([o]) => chrome.storage.local.set({vpSites: {[o]: {mode: 'lite'}}})", [origin])
    page.goto(f'{origin}/duo.html')
    page.wait_for_function("document.querySelectorAll('btr-vp').length === 2", timeout=10000)
    page.wait_for_function("[...document.querySelectorAll('btr-vp')].every(h => h.dataset.mode === 'lite')", timeout=7000)
    time.sleep(1.2)
    page.evaluate("window.moves = 0; new MutationObserver(r => { moves += r.length; }).observe(document.getElementById('p'), {childList: true})")
    time.sleep(3.3)
    assert page.evaluate('moves') == 0, page.evaluate('moves')
    page.evaluate("document.getElementById('p').append(document.createElement('div'))")
    time.sleep(1.6)
    sizes = page.evaluate("[...document.querySelectorAll('btr-vp')].filter(h => h.style.display !== 'none').map(h => Math.round(h.getBoundingClientRect().width))")
    assert sizes in ([960], [864]) and page.evaluate("document.getElementById('p').lastElementChild.tagName") == 'BTR-VP', sizes
    ok('two overlays in one player box stay where they are; pushed aside by the site, one comes back at full size')

    # The speed is the page's until the viewer picks one; a page that insists on its own wins after four answers.
    sw.evaluate("chrome.storage.local.remove('vpSites')")
    page.goto(f'{origin}/plain.html')
    expect(page.locator('btr-vp')).to_have_count(1, timeout=10000)
    page.wait_for_function("document.getElementById('v').readyState >= 2")
    page.evaluate("document.getElementById('v').playbackRate = 1.25"); time.sleep(.8)
    label = lambda: page.evaluate(f"{SR}.querySelector('[data-menu=speed] .lbl').textContent")
    assert rate() == 1.25 and label() == '1.25×', (rate(), label())
    page.mouse.move(500, 300); page.keyboard.press(']'); chosen = rate(); assert chosen > 1.25, chosen
    page.evaluate("window.wins = 0; setTimeout(() => setInterval(() => { const v = document.getElementById('v'); if (v.playbackRate !== 1) { v.playbackRate = 1; wins++; } }, 1000), 600)")
    time.sleep(7.5); a = page.evaluate('wins'); time.sleep(3)
    assert page.evaluate('wins') == a <= 6 and rate() == 1 and label() == '1×', (a, page.evaluate('wins'), rate(), label())
    ok('the speed a page sets is kept until the viewer picks one; a page that insists every second is left alone after four answers', rounds=a)

    page.close()


if __name__ == '__main__':
    main()
