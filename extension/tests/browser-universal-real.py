"""提前缓冲 on public test streams (network-dependent, run by hand; not part of browser-tests.py).

Each stream plays for PLAY_S seconds at 1x in headless Chromium, once on a page of a site that has
通用视频加速 switched on and once on a control page, one after the other. Every 2 s the page records
how far ahead the player has buffered, and what the extension reports (player buffer + read-ahead in
memory). Stalls are `waiting` events after playback started. The players are the real libraries,
loaded from local copies given by environment variables (npm pack into a temp dir; never shipped):
  BTR_HLSJS=.../hls.js/dist/hls.js  BTR_DASHJS=.../dashjs/dist/modern/umd/dash.all.min.js
  BTR_SHAKA=.../shaka-player/dist/shaka-player.compiled.js
Writes browser-universal-real-results.json next to this file.
"""
import http.server, json, os, pathlib, shutil, socketserver, statistics, tempfile, threading
from playwright.sync_api import sync_playwright

ROOT = pathlib.Path(__file__).resolve().parents[1]
PLAY_S = int(os.environ.get('BTR_PLAY_S', '60'))
STREAMS = [
    ('hls.js · Mux test stream (HLS, TS)', 'hls', 'https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8'),
    ('dash.js · Akamai bbb_30fps (DASH SegmentTemplate)', 'dash', 'https://dash.akamaized.net/akamai/bbb_30fps/bbb_30fps.mpd'),
    ('shaka · Sintel (DASH, 888 s)', 'shaka', 'https://storage.googleapis.com/shaka-demo-assets/sintel/dash.mpd'),
]
ONLY = [x for x in os.environ.get('BTR_REAL_ONLY', '').split(',') if x]
LIBS = {'hls': os.environ.get('BTR_HLSJS'), 'dash': os.environ.get('BTR_DASHJS'), 'shaka': os.environ.get('BTR_SHAKA')}

PAGE = r'''<!doctype html><meta charset="utf-8"><video id="v" muted playsinline style="width:320px"></video><script src="/lib/%s.js"></script><script>
const sleep = ms => new Promise(r => setTimeout(r, ms));
let lastStats = null;
// Every media request the player makes, timed to its last byte: [url tail, ms].
const reqs = []; const pageFetch = window.fetch;
window.fetch = function (input, init) {
  const url = String(input && input.url || input), t = performance.now();
  return pageFetch.apply(this, arguments).then(r => { r.clone().arrayBuffer().then(b => reqs.push([url.split('/').slice(-2).join('/'), Math.round(performance.now() - t), b.byteLength]), () => {}); return r; });
};
window.addEventListener('btr-universal-stats', e => { lastStats = JSON.parse(e.detail); });
const ahead = () => { const b = v.buffered, t = v.currentTime; for (let i = 0; i < b.length; i++) if (b.start(i) <= t + 0.3 && b.end(i) > t) return b.end(i) - t; return 0; };
window.run = async (kind, url, seconds) => {
  let player, goal = null;
  if (kind === 'hls') { player = new Hls(); player.loadSource(url); player.attachMedia(v); goal = player.config.maxBufferLength; }
  if (kind === 'dash') { player = dashjs.MediaPlayer().create(); player.initialize(v, url, true); goal = player.getSettings().streaming.buffer.bufferTimeAtTopQualityLongForm; }
  if (kind === 'shaka') { player = new shaka.Player(); await player.attach(v); await player.load(url); goal = player.getConfiguration().streaming.bufferingGoal; }
  const t0 = performance.now(); let started = null, waiting = 0, stallAt = 0, stallMs = 0;
  v.addEventListener('playing', () => { if (started === null) started = performance.now() - t0; if (stallAt) { stallMs += performance.now() - stallAt; stallAt = 0; } });
  v.addEventListener('waiting', () => { if (started !== null && !stallAt) { waiting += 1; stallAt = performance.now(); } });
  v.muted = true; v.play().catch(() => {});
  const samples = [];
  while (performance.now() - t0 < seconds * 1000) { await sleep(2000); samples.push([+ahead().toFixed(1), lastStats ? lastStats.aheadSeconds : null]); }
  if (stallAt) stallMs += performance.now() - stallAt;
  const s = await new Promise(r => { const t = setTimeout(() => r(lastStats), 1500); window.addEventListener('btr-universal-stats', e => { clearTimeout(t); r(JSON.parse(e.detail)); }, { once: true }); window.dispatchEvent(new CustomEvent('btr-universal-stats-request')); });
  const out = { goal, startMs: started === null ? null : Math.round(started), waiting, stallMs: Math.round(stallMs), position: +v.currentTime.toFixed(1), samples, stats: s, error: v.error && v.error.code,
    requests: reqs.length, slowest: [...reqs].sort((a, b) => b[1] - a[1]).slice(0, 4) };
  try { player.destroy ? await player.destroy() : player.reset(); } catch (e) {}
  return out;
};
</script>'''

class Handler(http.server.BaseHTTPRequestHandler):
    protocol_version = 'HTTP/1.1'
    def log_message(self, *a): pass
    def do_GET(self):
        path = self.path.split('?')[0]
        if path.startswith('/lib/'):
            body = pathlib.Path(LIBS[path[5:-3]]).read_bytes(); ctype = 'text/javascript'
        elif path.startswith('/page/'):
            body = (PAGE % path[6:]).encode(); ctype = 'text/html; charset=utf-8'
        else:
            self.send_response(404); self.send_header('Content-Length', '0'); self.end_headers(); return
        self.send_response(200); self.send_header('Content-Type', ctype); self.send_header('Content-Length', str(len(body))); self.end_headers(); self.wfile.write(body)
class Server(socketserver.ThreadingMixIn, http.server.HTTPServer):
    daemon_threads = True
server = Server(('127.0.0.1', 0), Handler); PORT = server.server_address[1]
threading.Thread(target=server.serve_forever, daemon=True).start()
ENABLED = f'http://127.0.0.1:{PORT}'; CONTROL = f'http://localhost:{PORT}'

tmp = pathlib.Path(tempfile.mkdtemp(prefix='btr-universal-real-'))
ext = tmp / 'ext'
shutil.copytree(ROOT, ext, ignore=shutil.ignore_patterns('tests', 'docs', '*.md'))
manifest = json.loads((ext / 'manifest.json').read_text()); manifest['host_permissions'] = ['http://127.0.0.1/*']
(ext / 'manifest.json').write_text(json.dumps(manifest))
profile = tempfile.mkdtemp(prefix='btr-universal-real-profile-')
results = []
try:
    with sync_playwright() as p:
        ctx = p.chromium.launch_persistent_context(profile, channel='chromium', headless=False,
            args=['--headless=new', '--no-sandbox', '--mute-audio', '--autoplay-policy=no-user-gesture-required',
                  f'--disable-extensions-except={ext}', f'--load-extension={ext}'])
        sw = ctx.service_workers[0] if ctx.service_workers else ctx.wait_for_event('serviceworker')
        sw.evaluate("o => chrome.storage.sync.set({universalSites: [o], universalSiteFlags: {[o]: {accel: true, player: true}}})", ENABLED)
        sw.evaluate("() => new Promise(r => { const t = setInterval(async () => { if ((await chrome.scripting.getRegisteredContentScripts()).length >= 2) { clearInterval(t); r(); } }, 100); })")
        for name, kind, url in STREAMS:
            if ONLY and kind not in ONLY: continue
            if not LIBS[kind]: print('SKIP', name, '(no local copy of the player)'); continue
            row = {'stream': name, 'url': url, 'seconds': PLAY_S}
            for label, origin in (('ext', ENABLED), ('native', CONTROL)):
                pg = ctx.new_page(); pg.goto(f'{origin}/page/{kind}')
                try: out = pg.evaluate('([k, u, s]) => run(k, u, s)', [kind, url, PLAY_S])
                except Exception as e: out = {'error': str(e)[:300]}
                pg.close()
                if 'samples' in out:
                    out['player_ahead_median'] = statistics.median(x[0] for x in out['samples'])
                    out['player_ahead_last'] = out['samples'][-1][0]
                    ext_ahead = [x[1] for x in out['samples'] if x[1] is not None]
                    out['ext_ahead_last'] = ext_ahead[-1] if ext_ahead else None
                    out['samples'] = [x[0] for x in out['samples']]
                row[label] = out
            print(json.dumps(row, ensure_ascii=False), flush=True)
            results.append(row)
        ctx.close()
finally:
    server.shutdown()
    shutil.rmtree(profile, ignore_errors=True); shutil.rmtree(tmp, ignore_errors=True)
(ROOT / 'tests/browser-universal-real-results.json').write_text(json.dumps({'environment': f'Playwright Chromium headless, real network, {PLAY_S} s at 1x per run, extension on (switched-on site) then off (control site)', 'streams': results}, ensure_ascii=False, indent=1))
