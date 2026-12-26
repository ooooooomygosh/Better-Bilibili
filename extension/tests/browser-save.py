"""保存 in a real (headless) Chromium: the panel on an ordinary page, the pipeline behind it, and the files it leaves.

A local server gives one 24 s clip (H.264 with B-frames and AAC) as a file, as HLS (fMP4, TS, TS with AES-128), and as
two separate fMP4 tracks the way B 站 serves them. Everything saved is opened again with ffprobe, and one frame of each
result is compared with the same moment of the clip: a clip that starts in the wrong place looks fine otherwise.
The extension is a temp copy whose manifest also holds access to 127.0.0.1 (a test cannot click the browser's own menu).
"""
import http.server, json, os, pathlib, re, shutil, socketserver, subprocess, tempfile, threading, time
from playwright.sync_api import sync_playwright

ROOT = pathlib.Path(__file__).resolve().parents[1]
if not shutil.which('ffmpeg'):
    print('SKIP browser-save: ffmpeg is not installed', flush=True); raise SystemExit(0)
results = []
def ok(name, **extra): results.append({'test': name, 'passed': True, **extra}); print('PASS', name, extra or '', flush=True)
tmp = pathlib.Path(tempfile.mkdtemp(prefix='btr-save-'))
SHOTS = os.environ.get('SAVE_SHOTS')

def ff(*a): subprocess.run(['ffmpeg', '-hide_banner', '-loglevel', 'error', '-y', *map(str, a)], check=True)
def probe(f, *a): return json.loads(subprocess.run(['ffprobe', '-v', 'error', '-of', 'json', *a, str(f)], capture_output=True, check=True, text=True).stdout)
m = tmp / 'media'; m.mkdir()
clip = m / 'clip.mp4'
ff('-f', 'lavfi', '-i', 'testsrc2=s=640x360:r=30', '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000', '-t', 24, '-c:v', 'libx264', '-preset', 'veryfast', '-pix_fmt', 'yuv420p', '-g', 60, '-bf', 2, '-c:a', 'aac', '-b:a', '128k', '-movflags', '+faststart', clip)
for d in ('fmp4', 'ts', 'aes', 'dash'): (m / d).mkdir()
ff('-i', clip, '-c', 'copy', '-f', 'hls', '-hls_time', 4, '-hls_playlist_type', 'vod', '-hls_segment_type', 'fmp4', '-hls_segment_filename', m / 'fmp4/s%d.m4s', m / 'fmp4/index.m3u8')
ff('-i', clip, '-c', 'copy', '-f', 'hls', '-hls_time', 4, '-hls_playlist_type', 'vod', '-hls_segment_filename', m / 'ts/s%d.ts', m / 'ts/index.m3u8')
(m / 'aes/key.bin').write_bytes(bytes(range(16))); (tmp / 'key.info').write_text(f'key.bin\n{m / "aes/key.bin"}\n')
ff('-i', clip, '-c', 'copy', '-f', 'hls', '-hls_time', 4, '-hls_playlist_type', 'vod', '-hls_key_info_file', tmp / 'key.info', '-hls_segment_filename', m / 'aes/s%d.ts', m / 'aes/index.m3u8')
for k, s in (('v', '0:v'), ('a', '0:a')): ff('-i', clip, '-map', s, '-c', 'copy', '-movflags', 'frag_keyframe+empty_moov+default_base_moof+global_sidx+negative_cts_offsets', '-frag_duration', 2000000, '-f', 'mp4', m / f'dash/{k}.m4s')
(m / 'master.m3u8').write_text('#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=2500000,RESOLUTION=1280x720\nfmp4/index.m3u8\n#EXT-X-STREAM-INF:BANDWIDTH=900000,RESOLUTION=640x360\nts/index.m3u8\n')
BLOB = '''<!doctype html><meta charset=utf-8><title>%s - 测试站</title><style>body{margin:0;background:%s}video{width:960px}</style><video id=v muted controls></video><script>
fetch('%s').catch(()=>{});fetch('/clip.mp4').then(r=>r.blob()).then(b=>{v.src=URL.createObjectURL(b);v.loop=true;v.play()})</script>'''
PAGES = {'/file.html': '<!doctype html><meta charset=utf-8><title>一段测试视频</title><body style="margin:0;background:#fff"><video id=v muted controls src="/clip.mp4" style="width:960px"></video>',
         '/hls.html': BLOB % ('分段视频', '#111', '/master.m3u8'), '/aes.html': BLOB % ('加密分段', '#fff', '/aes/index.m3u8'), '/none.html': BLOB % ('只有画面', '#fff', '/nothing.m3u8'),
         # A video from another server, without crossorigin: it plays, and its pictures cannot be read (X's GIFs).
         **{f'/far.{e}.html': f'<!doctype html><meta charset=utf-8><title>别处的视频</title><video id=v muted loop autoplay style="width:960px"></video><script>v.src=`http://localhost:${{location.port}}/clip.{e}`</script>' for e in ('mp4', 'webm')}}

class H(http.server.BaseHTTPRequestHandler):
    protocol_version = 'HTTP/1.1'
    def log_message(self, *a): pass
    def do_HEAD(self): self.do_GET(True)
    def do_GET(self, head=False):
        path = self.path.split('?')[0].replace('clip.webm', 'clip.mp4')
        body = PAGES[path].encode() if path in PAGES else (m / path[1:]).read_bytes() if (m / path[1:]).is_file() else None
        if body is None: self.send_response(404); self.send_header('content-length', '0'); self.end_headers(); return
        total, r = len(body), re.match(r'bytes=(\d+)-(\d*)', self.headers.get('range', ''))
        kind = 'text/html; charset=utf-8' if path in PAGES else {'mp4': 'video/mp4', 'm3u8': 'application/vnd.apple.mpegurl'}.get(path.rsplit('.', 1)[-1], 'application/octet-stream')
        if r:
            a, b = int(r[1]), min(int(r[2] or total - 1), total - 1); body = body[a:b + 1]
            self.send_response(206); self.send_header('content-range', f'bytes {a}-{b}/{total}')
        else: self.send_response(200)
        self.send_header('content-type', kind); self.send_header('content-length', str(len(body))); self.send_header('accept-ranges', 'bytes'); self.send_header('access-control-allow-origin', '*'); self.end_headers()
        if not head:
            try: self.wfile.write(body)
            except OSError: pass
class S(socketserver.ThreadingMixIn, http.server.HTTPServer): daemon_threads = True
srv = S(('127.0.0.1', 0), H); threading.Thread(target=srv.serve_forever, daemon=True).start()
BASE = f'http://127.0.0.1:{srv.server_port}'

ext = tmp / 'ext'; shutil.copytree(ROOT, ext, ignore=shutil.ignore_patterns('tests', 'node_modules'))
man = json.loads((ext / 'manifest.json').read_text()); man['host_permissions'].append('http://127.0.0.1/*'); (ext / 'manifest.json').write_text(json.dumps(man))

def picture(f, t, size='160:90'):
    return subprocess.run(['ffmpeg', '-hide_banner', '-loglevel', 'error', '-ss', f'{t:.3f}', '-i', str(f), '-frames:v', '1', '-vf', f'scale={size}', '-pix_fmt', 'gray', '-f', 'rawvideo', '-'], capture_output=True, check=True).stdout
def differs(a, b): return sum(abs(x - y) for x, y in zip(a, b)) / max(1, len(a))
def streams(f): return {s['codec_type']: s for s in probe(f, '-show_streams')['streams']}
def seconds(f): return float(probe(f, '-show_format')['format']['duration'])

with sync_playwright() as p:
    exe = os.environ.get('CHROMIUM_PATH')
    ctx = p.chromium.launch_persistent_context(str(tmp / 'profile'), **({'executable_path': exe} if exe else {'channel': 'chromium'}), headless=False, accept_downloads=True, locale='zh-CN', viewport={'width': 1280, 'height': 800},
        args=['--headless=new', '--mute-audio', '--autoplay-policy=no-user-gesture-required', f'--disable-extensions-except={ext}', f'--load-extension={ext}'], ignore_default_args=['--disable-extensions'])
    sw = ctx.service_workers[0] if ctx.service_workers else ctx.wait_for_event('serviceworker')
    eid = sw.url.split('/')[2]
    time.sleep(1.5)
    for t in ctx.pages[1:]: t.close()
    tool = ctx.new_page(); tool.goto(f'chrome-extension://{eid}/ui/popup.html')
    seen = set()
    def saved(timeout=60):
        """The next finished download: (path, the name it was given)."""
        end = time.time() + timeout
        while time.time() < end:
            if page.errs: raise AssertionError(page.errs)
            for d in tool.evaluate("chrome.downloads.search({})"):
                if d['id'] in seen: continue
                if d['state'] == 'complete': seen.add(d['id']); return pathlib.Path(d['filename']), d
                if d['state'] == 'interrupted': raise AssertionError(d)
            time.sleep(.2)
        raise AssertionError(f'nothing was saved: {page.evaluate(CARDS)}')
    CARDS = "[...document.querySelectorAll('btr-save-cards')].map(h=>h.shadowRoot.querySelector('.s').innerText)"
    def visit(path):
        pg = ctx.new_page(); errs = []; pg.on('pageerror', lambda e: errs.append(str(e))); pg.goto(BASE + path); pg.wait_for_function("document.querySelector('video').readyState>2"); pg.errs = errs; return pg
    def panel(pg, what='video'):
        url = pg.url
        r = tool.evaluate("async ([url,what])=>{const [t]=await chrome.tabs.query({url:url+'*'});return chrome.runtime.sendMessage({type:'save-page',tab:t.id,what})}", [url, what])
        assert r and r['ok'], r
        pg.locator('btr-save-panel .w').wait_for()
        return pg.locator('btr-save-panel')
    def rows(pg):
        try: pg.locator('btr-save-panel .o').first.wait_for(timeout=15000)
        except Exception: raise AssertionError((pg.locator('btr-save-panel .b').inner_text(), pg.evaluate("performance.getEntriesByType('resource').map(e=>e.name)"), pg.evaluate("[v.duration,v.currentSrc]")))
    def shot(pg, name):
        if SHOTS: pathlib.Path(SHOTS).mkdir(parents=True, exist_ok=True); pg.wait_for_timeout(450); pg.screenshot(path=f'{SHOTS}/{name}.png')
    def cards_gone(pg):
        pg.evaluate("document.querySelectorAll('btr-save-cards').forEach(h=>h.shadowRoot.querySelectorAll('.a button:last-child').forEach(b=>b.click()))"); pg.wait_for_timeout(300)

    # 1. a plain file
    page = visit('/file.html'); box = panel(page); shot(page, 'web-video-light')
    assert box.locator('.o b').first.inner_text() == '360P' and 'MP4' in box.locator('.o').first.inner_text(), box.inner_text()
    box.locator('.go').click(); f, d = saved()
    assert f.stat().st_size == clip.stat().st_size, (f.stat().st_size, clip.stat().st_size)
    page.wait_for_function(CARDS + ".join('').includes('已保存')"); shot(page, 'card-done')
    ok('a file is saved untouched', file=pathlib.Path(d['filename']).name)
    cards_gone(page)

    # 2. a part of it, cut without encoding again
    box = panel(page); box.get_by_role('switch', name='只存一段').click()
    for label, v in (('起点时间', '7.3'), ('终点时间', '12.8')): i = box.get_by_label(label); i.fill(v); i.press('Enter')
    shot(page, 'web-clip-light')
    box.locator('.go').click(); f, d = saved(); s = streams(f)
    assert s['video']['codec_name'] == 'h264' and s['audio']['codec_name'] == 'aac' and abs(seconds(f) - 5.5) < .12, (s, seconds(f))
    gap = differs(picture(f, .5), picture(clip, 7.8)); assert gap < 4, gap
    ok('a clip starts and ends where it was set', seconds=round(seconds(f), 2), picture_gap=round(gap, 2))
    cards_gone(page)

    # 3. sound alone
    box = panel(page); box.get_by_role('tab', name='音频').click(); box.locator('.go').click(); f, d = saved(); s = streams(f)
    assert set(s) == {'audio'} and s['audio']['codec_name'] == 'aac' and abs(seconds(f) - 24) < .2, (s, seconds(f))
    ok('the sound alone', kb=round(f.stat().st_size / 1000)); cards_gone(page)

    # 4. a GIF of a moment, recorded from the player, with words under it
    box = panel(page, 'gif'); box.get_by_label('起点时间').fill('3'); box.get_by_label('起点时间').press('Enter'); box.get_by_label('终点时间').fill('5'); box.get_by_label('终点时间').press('Enter')
    box.get_by_label('文字').fill('就是这一刻'); page.wait_for_timeout(300); shot(page, 'web-gif-light')
    box.locator('.go').click(); f, d = saved(); s = streams(f)['video']
    assert s['codec_name'] == 'gif' and s['width'] == 480 and abs(seconds(f) - 2) < .15, (s, seconds(f))
    gap = differs(picture(f, .02), picture(clip, 3.02)); assert gap < 12, gap
    ok('a GIF recorded from the player', kb=round(f.stat().st_size / 1000), frames=s.get('nb_frames'), picture_gap=round(gap, 1)); cards_gone(page)
    assert not page.errs, page.errs; page.close()

    # 4b. a video the page may show but not read: the GIF comes out of its file; with no file to cut, it says so once
    page = visit('/far.mp4.html'); assert page.evaluate("()=>{const g=document.createElement('canvas').getContext('2d');g.drawImage(v,0,0);try{g.getImageData(0,0,1,1);return false}catch(e){return e.name==='SecurityError'}}")
    box = panel(page, 'gif'); a, b = box.get_by_label('起点时间'), box.get_by_label('终点时间'); page.wait_for_timeout(200)
    assert (a.input_value(), b.input_value()) == ('0:00.0', '0:24.0'), (a.input_value(), b.input_value())      # it loops: all of it
    b.fill('2'); b.press('Enter'); a.fill('9'); a.press('Enter')                                              # a start past the end takes the piece along
    assert (a.input_value(), b.input_value()) == ('0:09.0', '0:11.0'), (a.input_value(), b.input_value())
    box.locator('.go').click(); f, d = saved(); s = streams(f)['video']; gap = differs(picture(f, 1), picture(clip, 10))
    assert s['codec_name'] == 'gif' and s['width'] == 480 and s['nb_frames'] == '30' and abs(seconds(f) - 2) < .15 and gap < 4, (gap, seconds(f), s)
    ok('a GIF of a video from another server', frames=s['nb_frames'], picture_gap=round(gap, 1)); assert not page.errs, page.errs; page.close()
    page = visit('/far.webm.html'); box = panel(page, 'gif')
    for _ in range(3): box.locator('.go').click(); box.locator('.no').wait_for(); page.wait_for_timeout(400)
    assert box.locator('.no').all_inner_texts() == ['这个网站不让读取画面。'], box.locator('.no').all_inner_texts()
    ok('what cannot be recorded is said once, however often it is tried'); page.close()

    # 5. HLS: the list of qualities, fMP4 and TS, a clip out of TS, and AES-128
    page = visit('/hls.html'); box = panel(page); rows(page); shot(page, 'web-hls-dark')
    names = box.locator('.o b').all_inner_texts(); assert names == ['720P', '360P'], names
    box.locator('.go').click(); f, d = saved(); s = streams(f); assert set(s) == {'video', 'audio'} and abs(seconds(f) - 24) < .15, (s, seconds(f))
    gap = differs(picture(f, 10), picture(clip, 10)); assert gap < 4, gap
    ok('HLS in fMP4 pieces', file=pathlib.Path(d['filename']).name, picture_gap=round(gap, 2)); cards_gone(page)
    box = panel(page); box.locator('.o').nth(1).click(); box.locator('.go').click(); f, d = saved(); s = streams(f)
    assert s['video']['codec_name'] == 'h264' and s['video']['width'] == 640 and abs(seconds(f) - 24) < .15, (s, seconds(f))
    gap = differs(picture(f, 13), picture(clip, 13)); assert gap < 4, gap
    ok('HLS in TS pieces', picture_gap=round(gap, 2)); cards_gone(page)
    box = panel(page); box.locator('.o').nth(1).click(); box.get_by_role('switch', name='只存一段').click()
    for label, v in (('终点时间', '14'), ('起点时间', '9.5'), ('终点时间', '14')): i = box.get_by_label(label); i.fill(v); i.press('Enter')
    box.locator('.go').click(); f, d = saved(); gap = differs(picture(f, 1), picture(clip, 10.5))
    assert abs(seconds(f) - 4.5) < .15 and gap < 4, (seconds(f), gap)
    ok('a clip out of TS pieces', picture_gap=round(gap, 2)); page.close()
    page = visit('/aes.html'); box = panel(page); rows(page); box.locator('.go').click(); f, d = saved()
    gap = differs(picture(f, 6), picture(clip, 6)); assert gap < 4 and abs(seconds(f) - 24) < .15, (gap, seconds(f)); ok('HLS with AES-128 pieces', picture_gap=round(gap, 2)); page.close()

    # 6. nothing readable: a GIF is what is offered
    page = visit('/none.html'); box = panel(page); page.wait_for_function("document.querySelector('btr-save-panel').shadowRoot.querySelector('.v')?.textContent.includes('GIF')"); ok('no file to be found: says so, offers a GIF'); page.keyboard.press('Escape')
    page.wait_for_function("!document.querySelector('btr-save-panel')"); ok('Escape closes the panel')

    # 7. two tracks, through the worker and the workshop, as B 站's are
    tracks = lambda **k: {'type': 'dash', **{n: {'urls': [f'{BASE}/dash/{f}.m4s'], 'codecs': c, 'bandwidth': 1e6} for n, f, c in (('video', 'v', 'avc1.64001e'), ('audio', 'a', 'mp4a.40.2')) if n in k}}
    def job(j):
        r = tool.evaluate("j=>chrome.runtime.sendMessage({type:'save-start',job:j})", j); assert r and r['ok'], r; return saved()
    f, d = job({'kind': 'mp4', 'src': tracks(video=1, audio=1), 'name': '两条轨道: 合成?', 'meta': {'title': '标题', 'artist': 'UP 主', 'comment': 'https://www.bilibili.com/video/BV1xx411c7mD/'}, 'site': 'bili'})
    s = streams(f); tags = probe(f, '-show_format')['format'].get('tags', {}); gap = differs(picture(f, 17), picture(clip, 17))
    assert set(s) == {'video', 'audio'} and abs(seconds(f) - 24) < .15 and gap < 4 and tags.get('title') == '标题' and tags.get('artist') == 'UP 主', (list(s), seconds(f), gap, tags)
    ok('two tracks become one file with its title', picture_gap=round(gap, 2), tags=tags.get('title'))
    f, d = job({'kind': 'mp4', 'src': tracks(video=1, audio=1), 'name': 'part', 'range': {'start': 11.2, 'end': 15.7}, 'site': 'bili'}); gap = differs(picture(f, 1), picture(clip, 12.2))
    assert abs(seconds(f) - 4.5) < .15 and gap < 4 and f.stat().st_size < clip.stat().st_size / 2, (seconds(f), gap)
    ok('a part of two tracks fetches only that part', picture_gap=round(gap, 2))
    f, d = job({'kind': 'gif', 'src': tracks(video=1), 'name': 'gif', 'range': {'start': 6.4, 'end': 9.4}, 'gif': {'width': 320, 'fps': 15}, 'site': 'bili'}); s = streams(f)['video']; gap = differs(picture(f, 1), picture(clip, 7.4))
    assert int(s['nb_frames']) == 45, s['nb_frames']     # 15 a second, as asked, from a part of a longer video
    assert s['width'] == 320 and abs(seconds(f) - 3) < .15 and gap < 4, (gap, seconds(f), s)     # a software decoder (CI) and a hardware one alike
    ok('a GIF decoded from the file', kb=round(f.stat().st_size / 1000), picture_gap=round(gap, 1))
    f, d = job({'kind': 'file', 'src': {'type': 'text', 'text': '1\r\n00:00:01,000 --> 00:00:02,000\r\n你好\r\n', 'mime': 'text/srt'}, 'name': '字幕', 'ext': 'srt', 'site': 'bili'})
    assert '你好' in f.read_text('utf-8-sig'); ok('text files keep their characters')
    time.sleep(2.5)
    left = tool.evaluate("chrome.runtime.getContexts({contextTypes:['OFFSCREEN_DOCUMENT']}).then(l=>l.length)"); assert left == 0, left; ok('the workshop closes when the work is done')
    ctx.close()
srv.shutdown(); shutil.rmtree(tmp, ignore_errors=True)
(ROOT / 'tests/browser-save-results.json').write_text(json.dumps(results, ensure_ascii=False, indent=1) + '\n')
print(f'{len(results)} checks passed')
