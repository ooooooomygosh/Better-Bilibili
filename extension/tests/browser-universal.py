"""通用视频加速 + 提前缓冲 in a real (headless) Chromium with the unpacked extension.

A local server on 127.0.0.1 supports Range and serves every file in one of four network modes, picked
by the first path part:
  /u/  unthrottled (a fast CDN)          /t/  each connection throttled to T_RATE
  /j/  each connection throttled to just above the bitrate, with random pauses (a jittery link)
  /s/  one shared bandwidth cap for all connections, with outages
A second port serves the same files cross-origin (CORS, Content-Range not exposed). Media: a 180 s
H.264 fMP4 HLS stream in two renditions (1 and 4 Mbit/s, 2 s segments), the same segments as a DASH
SegmentTemplate MPD, as one file read by ranges, and as an EXT-X-BYTERANGE playlist. The players are
minimal hls.js-like (XHR) and shaka-like (fetch) MSE players written here; real hls.js is used too when
BTR_HLSJS points to a local copy (npm pack, never shipped).

The extension is a temp copy whose manifest also holds host access to 127.0.0.1 (the popup asks for
it in a click; a test cannot answer that prompt), and the site is switched on through the real flow:
the popup's switch -> permission -> service worker -> registered content scripts. `localhost` is the
same server but a site that was never switched on: the control.
"""
import hashlib, http.server, json, os, pathlib, random, re, shutil, socketserver, statistics, subprocess, tempfile, threading, time
from playwright.sync_api import expect, sync_playwright

ROOT = pathlib.Path(__file__).resolve().parents[1]
if not shutil.which('ffmpeg'):
    print('SKIP browser-universal: ffmpeg is not installed', flush=True)
    raise SystemExit(0)
MIB = 1048576
RATE = 8 * MIB            # legacy paths: bytes a second per connection; slow enough that the head
                          # measures well under the split threshold even when the first writes arrive together
T_RATE = int(1.5 * MIB)   # /t/
results = []
def ok(name, **extra):
    results.append({'test': name, 'passed': True, **extra}); print('PASS', name, extra or '', flush=True)

tmp = pathlib.Path(tempfile.mkdtemp(prefix='btr-universal-'))
# ---- media ------------------------------------------------------------------------------------
media = tmp / 'm.mp4'
subprocess.run(['ffmpeg', '-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=black:s=1280x720:r=24,noise=alls=100:allf=t+u',
                '-t', '12', '-c:v', 'libvpx-vp9', '-b:v', '14M', '-minrate', '14M', '-maxrate', '14M', '-deadline', 'realtime', '-cpu-used', '8', '-g', '48',
                '-pix_fmt', 'yuv420p', '-an', '-movflags', 'frag_keyframe+empty_moov+default_base_moof', '-f', 'mp4', str(media)], check=True)
DATA = media.read_bytes()
SIZE = len(DATA); SHA = hashlib.sha256(DATA).hexdigest()
assert SIZE > 20 * MIB, SIZE

FILES = {}
BITRATE = {'low': 1000_000, 'high': 4000_000}
for name, rate in BITRATE.items():
    out = tmp / 'v' / name; out.mkdir(parents=True)
    subprocess.run(['ffmpeg', '-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=s=640x360:r=24,noise=alls=30:allf=t',
                    '-t', '180', '-c:v', 'libx264', '-preset', 'ultrafast', '-profile:v', 'main', '-level:v', '3.0', '-pix_fmt', 'yuv420p',
                    '-b:v', str(rate), '-minrate', str(rate), '-maxrate', str(rate), '-bufsize', str(rate), '-x264-params', 'nal-hrd=cbr',
                    '-force_key_frames', 'expr:gte(t,n_forced*2)', '-sc_threshold', '0', '-an', '-f', 'hls', '-hls_time', '2',
                    '-hls_playlist_type', 'vod', '-hls_segment_type', 'fmp4', '-hls_fmp4_init_filename', 'init.mp4',
                    '-hls_segment_filename', str(out / 'seg%d.m4s'), str(out / 'index.m3u8')], check=True)
    for f in out.iterdir(): FILES[f'/v/{name}/{f.name}'] = f.read_bytes()
NSEG = len([k for k in FILES if k.startswith('/v/low/seg')])
FILES['/v/master.m3u8'] = b'#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1100000,CODECS="avc1.4d401e"\nlow/index.m3u8\n#EXT-X-STREAM-INF:BANDWIDTH=4200000,CODECS="avc1.4d401e"\nhigh/index.m3u8\n'
FILES['/v/manifest.mpd'] = f'''<?xml version="1.0"?>
<MPD xmlns="urn:mpeg:dash:schema:mpd:2011" type="static" mediaPresentationDuration="PT{NSEG * 2}S" minBufferTime="PT2S" profiles="urn:mpeg:dash:profile:isoff-live:2011">
 <Period><AdaptationSet contentType="video" mimeType="video/mp4" codecs="avc1.4d401e" segmentAlignment="true">
  <SegmentTemplate timescale="1" duration="2" startNumber="0" media="$RepresentationID$/seg$Number$.m4s" initialization="$RepresentationID$/init.mp4"/>
  <Representation id="low" bandwidth="1100000" width="640" height="360"/>
  <Representation id="high" bandwidth="4200000" width="640" height="360"/>
 </AdaptationSet></Period></MPD>'''.encode()
# One file: init + every segment of the low rendition, read by ranges or through EXT-X-BYTERANGE.
parts = [FILES['/v/low/init.mp4']] + [FILES[f'/v/low/seg{i}.m4s'] for i in range(NSEG)]
FILES['/v/all_low.mp4'] = b''.join(parts)
br = ['#EXTM3U', '#EXT-X-VERSION:7', '#EXT-X-TARGETDURATION:2', '#EXT-X-PLAYLIST-TYPE:VOD', f'#EXT-X-MAP:URI="all_low.mp4",BYTERANGE="{len(parts[0])}@0"']
at = len(parts[0])
for p in parts[1:]:
    br += ['#EXTINF:2.0,', f'#EXT-X-BYTERANGE:{len(p)}@{at}', 'all_low.mp4']; at += len(p)
FILES['/v/br.m3u8'] = ('\n'.join(br + ['#EXT-X-ENDLIST']) + '\n').encode()
HASHES = {k: hashlib.sha256(v).hexdigest() for k, v in FILES.items()}
HLSJS = os.environ.get('BTR_HLSJS')
if HLSJS: FILES['/lib/hls.js'] = pathlib.Path(HLSJS).read_bytes()

LOCK = threading.Lock()
LOG = []; ACTIVE = {}; MAXC = {}
flaky_hit = set()
SHARED = {'rate': 0, 'next': 0.0, 'outage': (0, 0), 't0': 0.0}   # /s/: bytes a second for everyone; the last `length` s of every `every` s since t0 is an outage
ONLY = [x for x in os.environ.get('BTR_UNIVERSAL_ONLY', '').split(',') if x]   # run some sections: hls,dash,memory,ranges,fast,stutter,hlsjs,legacy
def want(name): return not ONLY or name in ONLY

# ---- pages ------------------------------------------------------------------------------------
HEAD = '<!doctype html><meta charset="utf-8"><video id="v" muted playsinline style="width:320px"></video><script>const SIZE=%d;' % SIZE
LIB = r'''
const sha = async b => [...new Uint8Array(await crypto.subtle.digest('SHA-256', b))].map(x => x.toString(16).padStart(2, '0')).join('');
const join = parts => { const n = parts.reduce((s, p) => s + p.byteLength, 0), out = new Uint8Array(n); let at = 0; for (const p of parts) { out.set(new Uint8Array(p), at); at += p.byteLength; } return out; };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const CH = 4 * 1048576;
function mse(codec) {
  const ms = new MediaSource(); v.src = URL.createObjectURL(ms);
  const open = new Promise(r => ms.addEventListener('sourceopen', r, { once: true }));
  return open.then(() => {
    const sb = ms.addSourceBuffer(codec || 'video/mp4; codecs="vp09.00.10.08"');
    return { ms, sb, append: buf => new Promise((res, rej) => { sb.addEventListener('updateend', res, { once: true }); sb.addEventListener('error', rej, { once: true }); sb.appendBuffer(buf); }) };
  });
}
async function finishMse(m, parts) {
  m.ms.endOfStream();
  const all = join(parts);
  return { sha: await sha(all), bytes: all.byteLength, buffered: m.sb.buffered.length ? m.sb.buffered.end(m.sb.buffered.length - 1) : 0 };
}
let lastStats = null;
window.addEventListener('btr-universal-stats', e => { lastStats = JSON.parse(e.detail); });
window.btrStats = () => new Promise(r => { const t = setTimeout(() => r(lastStats), 1500); window.addEventListener('btr-universal-stats', e => { clearTimeout(t); r(JSON.parse(e.detail)); }, { once: true }); window.dispatchEvent(new CustomEvent('btr-universal-stats-request')); });
'''
# A minimal adaptive-streaming MSE player: loads the next segment while its buffer is under `goal`
# seconds, like hls.js (XHR, arraybuffer) or shaka (fetch). Counts stalls after playback started.
PLAYER = r'''
const H264 = 'video/mp4; codecs="avc1.4d401e"';
function xget(url, type, range) {
  return new Promise((res, rej) => {
    const x = new XMLHttpRequest(); x.open('GET', url); x.responseType = type;
    if (range) x.setRequestHeader('Range', `bytes=${range[0]}-${range[1]}`);
    x.onload = () => (x.status >= 200 && x.status < 300 ? res(x) : rej(new Error('status ' + x.status)));
    x.onerror = () => rej(new Error('xhr error')); x.send();
  });
}
async function fget(url, range) {
  const r = await fetch(url, range ? { headers: { Range: `bytes=${range[0]}-${range[1]}` } } : undefined);
  if (!r.ok) throw new Error('status ' + r.status);
  return r.arrayBuffer();
}
function parseM3u8(text, base) {
  const out = { segs: [], map: null }; let dur = 0, br = null, last = 0;
  for (const raw of text.split('\n')) {
    const line = raw.trim(); if (!line) continue;
    if (line.startsWith('#EXTINF:')) dur = parseFloat(line.slice(8));
    else if (line.startsWith('#EXT-X-BYTERANGE:')) { const [n, o] = line.slice(17).split('@'); const s = o !== undefined ? +o : last; br = [s, s + (+n) - 1]; last = br[1] + 1; }
    else if (line.startsWith('#EXT-X-MAP:')) { const u = /URI="([^"]+)"/.exec(line)[1], b = /BYTERANGE="(\d+)@(\d+)"/.exec(line); out.map = { url: new URL(u, base).href, range: b ? [+b[2], +b[2] + (+b[1]) - 1] : null }; }
    else if (!line.startsWith('#')) { out.segs.push({ url: new URL(line, base).href, dur, range: br }); br = null; }
  }
  return out;
}
function ahead() { const b = v.buffered, t = v.currentTime; for (let i = 0; i < b.length; i++) if (b.start(i) <= t + 0.3 && b.end(i) > t) return b.end(i) - t; return 0; }
// levels: [{ init: {url, range}, segs: [{url, dur, range}] }]
async function play(levels, o) {
  const via = o.via === 'fetch' ? (u, r) => fget(u, r) : (u, r) => xget(u, 'arraybuffer', r).then(x => x.response);
  const m = await mse(H264);
  const t0 = performance.now();
  const out = { hashes: [], waiting: 0, stallMs: 0, startMs: null, samples: [], requests: 0, maxCache: 0, ended: false, switchedAt: null, seekedAt: null };
  let level = o.level || 0, next = o.from || 0, started = false, stallAt = 0, stop = false;
  v.addEventListener('playing', () => { if (!started) { started = true; out.startMs = performance.now() - t0; } if (stallAt) { out.stallMs += performance.now() - stallAt; stallAt = 0; } });
  out.waits = [];   // [video time, ms since start] of each stall
  v.addEventListener('waiting', () => { if (started && !v.seeking && !stallAt) { out.waiting += 1; stallAt = performance.now(); out.waits.push([+v.currentTime.toFixed(1), Math.round(stallAt - t0)]); } });
  v.addEventListener('ended', () => { out.ended = true; });
  const load = async (seg) => { const buf = await via(seg.url, seg.range); out.requests += 1; if (o.hash) out.hashes.push([seg.url, seg.range, await sha(buf)]); return buf; };
  await m.append(await load(levels[level].init));
  if (o.from) v.currentTime = o.from * 2;
  const sampler = setInterval(() => {
    const s = lastStats || {};
    out.samples.push({ t: Math.round(performance.now() - t0), at: +v.currentTime.toFixed(1), player: +ahead().toFixed(1), ext: s.aheadSeconds ?? null, cache: s.cacheBytes ?? null, budget: s.budgetBytes ?? null, hits: s.hits ?? null });
    if (s.cacheBytes > out.maxCache) out.maxCache = s.cacheBytes;
  }, 500);
  const deadline = o.playFor ? t0 + o.playFor : Infinity;
  (async () => {
    while (!stop) {
      if (o.switchAt && next === o.switchAt.index && level !== o.switchAt.level) { level = o.switchAt.level; out.switchedAt = Date.now() / 1000; await m.append(await load(levels[level].init)); }
      if (o.seekAt && next === o.seekAt.index) { out.seekedAt = Date.now() / 1000; const to = o.seekAt.to; o.seekAt = null; next = to; v.currentTime = to * 2 + 0.05; }
      if (next >= levels[level].segs.length) { if (m.ms.readyState === 'open') m.ms.endOfStream(); break; }
      if (!started || ahead() < (o.goal || 30)) {
        const buf = await load(levels[level].segs[next]);
        await m.append(buf); next += 1;
        if (!started && ahead() >= 1.9) { v.playbackRate = o.rate || 1; v.play().catch(() => {}); }
      } else await sleep(100);
    }
  })().catch(e => { out.error = String(e); });
  while (performance.now() < deadline && !out.ended && !out.error) await sleep(200);
  stop = true; clearInterval(sampler);
  if (stallAt) out.stallMs += performance.now() - stallAt;
  out.wallMs = performance.now() - t0; out.position = v.currentTime; out.loaded = next;
  out.stats = await btrStats();
  v.pause();
  return out;
}
async function hlsLevels(master, viaFetch) {
  const text = viaFetch ? await (await fetch(master)).text() : (await xget(master, 'text')).responseText;
  const urls = text.includes('#EXT-X-STREAM-INF') ? text.split('\n').filter(l => l.trim() && !l.startsWith('#')).map(l => new URL(l.trim(), master).href) : [];
  const lists = urls.length ? urls : [master];
  const levels = [];
  for (const u of lists) {
    const t = viaFetch ? await (await fetch(u)).text() : (await xget(u, 'text')).responseText;
    const p = parseM3u8(t, u);
    levels.push({ init: { url: p.map.url, range: p.map.range }, segs: p.segs });
  }
  return levels;
}
async function dashLevels(mpdUrl) {
  const doc = new DOMParser().parseFromString(await (await fetch(mpdUrl)).text(), 'application/xml');
  const tpl = doc.querySelector('SegmentTemplate'), total = 2 * NSEG;
  const n = Math.ceil(total / +tpl.getAttribute('duration'));
  return [...doc.querySelectorAll('Representation')].map(r => {
    const id = r.getAttribute('id'), fill = s => new URL(s.replace('$RepresentationID$', id), mpdUrl).href;
    return { init: { url: fill(tpl.getAttribute('initialization')), range: null },
      segs: Array.from({ length: n }, (_, i) => ({ url: fill(tpl.getAttribute('media').replace('$Number$', String(i))), dur: 2, range: null })) };
  });
}
window.runHls = async (master, o) => play(await hlsLevels(master, o.via === 'fetch'), o);
window.runDash = async (mpd, o) => play(await dashLevels(mpd), { ...o, via: 'fetch' });
// A player that reads one file by ranges as playback needs it (an MSE player over a plain mp4).
window.runRanges = async (url, o) => {
  const m = await mse(H264), t0 = performance.now(), parts = [];
  let at = 0, total = null, started = false, hits = 0;
  while (performance.now() - t0 < o.playFor) {
    if (total !== null && at >= total) break;
    if (!started || ahead() < (o.goal || 30)) {
      const r = await fetch(url, { headers: { Range: `bytes=${at}-${at + o.chunk - 1}` } });
      const cr = r.headers.get('content-range'); if (cr) total = +cr.split('/')[1];
      const buf = await r.arrayBuffer(); parts.push(buf); at += buf.byteLength;
      await m.append(buf);
      if (!started && ahead() > 2) { started = true; v.play().catch(() => {}); }
    } else await sleep(100);
  }
  const s = await btrStats();
  return { sha: await sha(join(parts)), bytes: at, stats: s, ahead: ahead() };
};
// Every segment one after another, as fast as the network goes (no playback).
window.loadAll = async (master) => {
  const levels = await hlsLevels(master, false), t0 = performance.now();
  for (const seg of levels[0].segs) await xget(seg.url, 'arraybuffer', seg.range);
  return performance.now() - t0;
};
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
 'stream': HEAD + f'const NSEG={NSEG};' + LIB + PLAYER,
 'hlsjs': HEAD + LIB + r'''</script><script src="/lib/hls.js"></script><script>
window.runHlsJs = async (master, ms) => {
  const hls = new Hls(); hls.loadSource(master); hls.attachMedia(v);
  await new Promise(r => hls.on(Hls.Events.MANIFEST_PARSED, r));
  hls.currentLevel = 0; v.muted = true; await v.play().catch(() => {});
  const ahead = () => { const b = v.buffered, t = v.currentTime; for (let i = 0; i < b.length; i++) if (b.start(i) <= t + 0.3 && b.end(i) > t) return b.end(i) - t; return 0; };
  const samples = []; const t0 = performance.now();
  while (performance.now() - t0 < ms) { await sleep(1000); samples.push(+ahead().toFixed(1)); }
  const s = await btrStats();
  const out = { maxBufferLength: hls.config.maxBufferLength, maxMaxBufferLength: hls.config.maxMaxBufferLength, time: v.currentTime, samples, stats: s, err: v.error && v.error.code };
  hls.destroy();
  return out;
};''',
}

# ---- server -----------------------------------------------------------------------------------
JITTER = random.Random(7)
class Handler(http.server.BaseHTTPRequestHandler):
    protocol_version = 'HTTP/1.1'
    def log_message(self, *a): pass
    def cors(self):
        origin = self.headers.get('Origin')
        if origin and self.server.server_address[1] == PORT_B:
            self.send_header('Access-Control-Allow-Origin', origin)   # no Expose-Headers: Content-Range stays hidden
    def do_OPTIONS(self):
        self.send_response(204); self.cors()
        self.send_header('Access-Control-Allow-Headers', 'range, x-token'); self.send_header('Access-Control-Allow-Methods', 'GET')
        self.send_header('Content-Length', '0'); self.end_headers()
    def send_all(self, status, body_view, headers, mode='legacy'):
        self.send_response(status)
        for k, v in headers.items(): self.send_header(k, v)
        self.cors()
        self.end_headers()
        step = 64 * 1024 if mode in ('t', 'j', 's') else 256 * 1024
        for i in range(0, len(body_view), step):
            n = min(step, len(body_view) - i)
            if mode == 's':
                with LOCK:
                    now = time.time(); every, length = SHARED['outage']
                    start = max(now, SHARED['next'])
                    phase = (start - SHARED['t0']) % every if every else 0
                    if every and phase >= every - length: start += every - phase
                    SHARED['next'] = start + n / SHARED['rate']
                time.sleep(max(0, start - now))
            self.wfile.write(body_view[i:i + n]); self.wfile.flush()
            if mode == 'legacy': time.sleep(n / RATE)
            elif mode == 't': time.sleep(n / T_RATE)
            elif mode == 'j':
                time.sleep(n / J['rate'])
                if JITTER.random() < J['p']: time.sleep(J['pause'])
    def do_GET(self):
        path = self.path.split('?')[0]
        if path.startswith('/page/'):
            body = (PAGES[path[6:]] + '</script>').encode()
            self.send_response(200); self.send_header('Content-Type', 'text/html; charset=utf-8'); self.send_header('Content-Length', str(len(body))); self.end_headers(); self.wfile.write(body); return
        if path == '/favicon.ico':
            self.send_response(404); self.send_header('Content-Length', '0'); self.end_headers(); return
        mode = 'legacy'
        m0 = re.match(r'^/([utjs])(/.*)$', path)
        if m0: mode, path = m0.group(1), m0.group(2)
        rng = self.headers.get('Range')
        key = f'{self.server.server_address[1]}{self.path.split("?")[0]}'
        with LOCK:
            LOG.append({'path': path, 'full': self.path.split('?')[0], 'range': rng, 'at': time.time(), 'port': self.server.server_address[1], 'xtoken': self.headers.get('X-Token')})
            ACTIVE[key] = ACTIVE.get(key, 0) + 1; MAXC[key] = max(MAXC.get(key, 0), ACTIVE[key])
        try:
            data = FILES.get(path)
            if path.startswith('/lib/') and data is not None:
                self.send_all(200, memoryview(data), {'Content-Type': 'text/javascript', 'Content-Length': str(len(data))}, 'u'); return
            ctype = 'application/vnd.apple.mpegurl' if path.endswith('.m3u8') else 'application/dash+xml' if path.endswith('.mpd') else 'video/mp4'
            if data is None:
                if path.startswith('/v/'): self.send_all(404, b'', {'Content-Length': '0'}); return
                data = DATA
            norange = path.startswith('/norange/')
            m = re.match(r'bytes=(\d+)-(\d+)?$', rng or '')
            if path.startswith('/flaky/') and m and int(m.group(1)) >= 8 * MIB and path not in flaky_hit:
                flaky_hit.add(path)
                self.send_all(503, b'', {'Content-Length': '0'}); return
            size = len(data)
            if norange or not m:
                self.send_all(200, memoryview(data), {'Content-Type': ctype, 'Content-Length': str(size), 'Accept-Ranges': 'none' if norange else 'bytes'}, mode); return
            a = int(m.group(1)); b = min(int(m.group(2) or size - 1), size - 1)
            if a >= size:
                self.send_all(416, b'', {'Content-Range': f'bytes */{size}', 'Content-Length': '0'}); return
            self.send_all(206, memoryview(data)[a:b + 1], {'Content-Type': ctype, 'Content-Length': str(b - a + 1), 'Content-Range': f'bytes {a}-{b}/{size}', 'Accept-Ranges': 'bytes'}, mode)
        except (BrokenPipeError, ConnectionResetError):
            pass
        finally:
            with LOCK: ACTIVE[key] -= 1

class Server(socketserver.ThreadingMixIn, http.server.HTTPServer):
    daemon_threads = True
    allow_reuse_address = True
    def handle_error(self, request, client_address): pass   # a page that aborts resets its connections

server = Server(('127.0.0.1', 0), Handler)
PORT = server.server_address[1]
server_b = Server(('127.0.0.1', 0), Handler)
PORT_B = server_b.server_address[1]
for s in (server, server_b): threading.Thread(target=s.serve_forever, daemon=True).start()
ENABLED = f'http://127.0.0.1:{PORT}'; CONTROL = f'http://localhost:{PORT}'; CROSS = f'http://127.0.0.1:{PORT_B}'
J = {'rate': 1, 'p': 0, 'pause': 0}

def wait_scripts(pg, *names):
    # On a Promise, wait_for_function can stop at the first poll even if that
    # Promise resolves to false. Evaluate awaits the API before we check the set.
    expected = {f'btr-u:{name}:{ENABLED}' for name in names}
    end = time.monotonic() + 8
    while True:
        actual = {s['id'] for s in pg.evaluate("chrome.scripting.getRegisteredContentScripts()") if s['id'].startswith('btr-u:')}
        if actual == expected: return
        if time.monotonic() >= end:
            raise AssertionError(f'missing scripts {expected - actual}, unexpected scripts {actual - expected}')
        pg.wait_for_timeout(25)

def hold_edit(pg):
    # Hold a single message in this test page while the other page saves a
    # different flag. All other messages and the eventual write use the real worker.
    pg.evaluate("""() => {
        const send = chrome.runtime.sendMessage;
        const gate = new Promise(r => window.releaseEdit = r);
        chrome.runtime.sendMessage = (m, ...args) => {
            if (m.type !== 'universal-set') return send(m, ...args);
            chrome.runtime.sendMessage = send;
            window.savedEdit = gate.then(() => send(m, ...args));
            return window.savedEdit;
        };
    }""")

def release_edit(pg):
    result = pg.evaluate("() => { releaseEdit(); return window.savedEdit; }")
    assert result and result['ok'], result

def reset():
    with LOCK: LOG.clear(); MAXC.clear()
def mc(path, port=None): return MAXC.get(f'{port or PORT}{path}', 0)
def seg_requests(prefix):
    with LOCK: return [e for e in LOG if e['path'].startswith(prefix) and '/seg' in e['path']]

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
        assert popup.locator('#uniOn').is_checked() is False and popup.locator('#uniSubs').is_hidden()
        assert '在这个网站启用' in popup.locator('#uni').text_content() and '视频加速' in popup.locator('#uniSubs').text_content()
        popup.locator('#uniOn').evaluate('e => e.click()')
        try: popup.wait_for_selector('#uniSubs:not([hidden]) #uniAccel', timeout=8000)
        except Exception: raise AssertionError('popup note: ' + popup.locator('#uniNote').text_content() + str(errors))
        stored = popup.evaluate("chrome.storage.sync.get(['universalSites','universalSiteFlags'])")
        assert stored['universalSites'] == [ENABLED] and stored['universalSiteFlags'][ENABLED] == {'accel': True, 'player': True}, stored
        video = ('accel', 'accel-bridge', 'player')
        wait_scripts(popup, *video, 'reader-button')
        ok('popup switch enables the site and registers the MAIN + bridge scripts')

        def page_for(origin, name, device_memory=None):
            pg = ctx.new_page(); pg.on('pageerror', lambda e: errors.append(str(e)))
            if device_memory: pg.add_init_script(f"Object.defineProperty(Navigator.prototype, 'deviceMemory', {{get: () => {device_memory}, configurable: true}})")
            pg.goto(f'{origin}/page/{name}'); return pg

        def stats(pg):
            return pg.evaluate("""() => new Promise(r => { document.addEventListener('__btr_ua_stats', e => r(JSON.parse(e.detail)), {once: true}); document.dispatchEvent(new CustomEvent('__btr_ua_ping')); })""")

        def check_hashes(out):
            bad = []
            for url, rng, digest in out['hashes']:
                path = re.sub(r'^https?://[^/]+/[utjs]', '', url)
                want = HASHES[path] if rng is None else hashlib.sha256(FILES[path][rng[0]:rng[1] + 1]).hexdigest()
                if digest != want: bad.append(url)
            assert not bad and out['hashes'], bad[:5]

        # ---- A. 提前缓冲 ------------------------------------------------------------------------
        if want('hls'):
            # (1) hls.js-like XHR player, cross-origin (CORS, Content-Range hidden), each connection 1.5 MiB/s,
            #     4 Mbit/s rendition at 1x. The target is 90 s ahead (player buffer + read-ahead).
            reset(); pg = page_for(ENABLED, 'stream')
            out = pg.evaluate('([m, o]) => runHls(m, o)', [f'{CROSS}/t/v/master.m3u8', {'level': 1, 'goal': 30, 'playFor': 24000, 'hash': True}])
            assert not out.get('error'), out.get('error')
            check_hashes(out)
            st = out['stats']
            reach = next((s['t'] for s in out['samples'] if (s['ext'] or 0) >= 80), None)
            peak = max((s['ext'] or 0) for s in out['samples'])
            assert st['hits'] + st['joins'] >= 8 and st['prefetched'] >= 20, st
            assert reach is not None, [(s['t'], s['ext']) for s in out['samples']][-10:]
            assert out['waiting'] == 0, out
            assert out['maxCache'] <= st['budgetBytes'], (out['maxCache'], st['budgetBytes'])
            conc = max(mc(f'/t/v/high/seg{i}.m4s', PORT_B) for i in range(NSEG))
            cross_hosts = {e['port'] for e in seg_requests('/v/high')}
            assert cross_hosts == {PORT_B}
            ok('HLS XHR player, cross-origin: segments ahead fetched in parallel, served from memory, bytes identical',
               segments=len(out['hashes']), hits=st['hits'], joins=st['joins'], prefetched=st['prefetched'], hit_rate=st['hitRate'],
               seconds_ahead_peak=peak, reached_80s_after_ms=reach, cache_mb=round(out['maxCache'] / MIB, 1), budget_mb=round(st['budgetBytes'] / MIB))
            # The same player on the control origin: one request per segment, never ahead of the player's goal.
            reset(); pc = page_for(CONTROL, 'stream')
            ctl = pc.evaluate('([m, o]) => runHls(m, o)', [f'{CROSS}/t/v/master.m3u8', {'level': 1, 'goal': 30, 'playFor': 24000, 'hash': True}])
            check_hashes(ctl)
            n_ctl = len(seg_requests('/v/high'))
            assert n_ctl == ctl['loaded'] and pc.evaluate("typeof window.__BTR_UNIVERSAL_CORE__") == 'undefined', (n_ctl, ctl['loaded'])
            ctl_peak = max(s['player'] for s in ctl['samples'])
            ok('site not switched on: nothing injected, one request per segment the player asked for', requests=n_ctl,
               seconds_ahead_peak=ctl_peak, waiting=ctl['waiting'])
            pc.close(); pg.close()

        if want('dash'):
            # (2) DASH (fetch) player: a rendition switch stops the old prefetch; a seek far away starts over.
            reset(); pg = page_for(ENABLED, 'stream')
            out = pg.evaluate('([m, o]) => runDash(m, o)', [f'{ENABLED}/t/v/manifest.mpd', {'level': 1, 'goal': 30, 'playFor': 9000, 'switchAt': {'index': 6, 'level': 0}, 'hash': True}])
            assert not out.get('error'), out.get('error'); check_hashes(out)
            sw_at = out['switchedAt']
            late_high = [e for e in seg_requests('/v/high') if e['at'] > sw_at + 0.3 and int(re.search(r'seg(\d+)', e['path']).group(1)) > 8]
            low_after = [e for e in seg_requests('/v/low') if e['at'] > sw_at]
            assert not late_high, [e['path'] for e in late_high]
            assert len(low_after) >= 10, len(low_after)
            ok('DASH fetch player: rendition switch stops prefetching the old one', high_after_switch=len(late_high), low_after_switch=len(low_after))
            pg.close()
            reset(); pg = page_for(ENABLED, 'stream')
            out = pg.evaluate('([m, o]) => runDash(m, o)', [f'{ENABLED}/t/v/manifest.mpd', {'level': 0, 'goal': 30, 'playFor': 9000, 'seekAt': {'index': 8, 'to': 60}, 'hash': True}])
            assert not out.get('error'), out.get('error'); check_hashes(out)
            sk = out['seekedAt']
            idx = lambda e: int(re.search(r'seg(\d+)', e['path']).group(1))
            old_after = [e for e in seg_requests('/v/low') if e['at'] > sk + 0.3 and idx(e) < 60]
            new_after = [e for e in seg_requests('/v/low') if e['at'] > sk and idx(e) > 60]
            assert not old_after and len(new_after) >= 8, ([e['path'] for e in old_after], len(new_after))
            assert out['stats']['hits'] + out['stats']['joins'] >= 4, out['stats']
            ok('seek far away: prefetch moves to the new position, the old one stops', old_region_after_seek=len(old_after), new_region=len(new_after))
            pg.close()

        if want('memory'):
            # (3) memory cap: a device with 1 GB gets a 32 MB budget; 90 s of 4 Mbit/s would be 45 MB.
            reset(); pg = page_for(ENABLED, 'stream', device_memory=1)
            out = pg.evaluate('([m, o]) => runHls(m, o)', [f'{ENABLED}/t/v/master.m3u8', {'level': 1, 'goal': 30, 'playFor': 15000}])
            budgets = {s['budget'] for s in out['samples'] if s['budget']}
            assert budgets == {32 * MIB}, budgets
            assert 0 < out['maxCache'] <= 32 * MIB, out['maxCache']
            ok('memory budget follows deviceMemory and holds', budget_mb=32, peak_cache_mb=round(out['maxCache'] / MIB, 1))
            pg.close()

        if want('ranges'):
            # (4) a plain file read by ranges, and the same file through EXT-X-BYTERANGE.
            reset(); pg = page_for(ENABLED, 'stream')
            r = pg.evaluate('([u, o]) => runRanges(u, o)', [f'{ENABLED}/t/v/all_low.mp4', {'chunk': 512 * 1024, 'playFor': 12000, 'goal': 30}])
            got = FILES['/v/all_low.mp4'][:r['bytes']]
            assert r['sha'] == hashlib.sha256(got).hexdigest(), r
            assert r['stats']['hits'] + r['stats']['joins'] >= 6 and r['stats']['misses'] <= 2, r['stats']
            # Not the whole file: after 12 s of a 180 s file the read-ahead stops near its ~90 s goal (about 0.6 of the
            # bytes, more where the encoder came in under its bitrate), well short of the end.
            assert r['stats']['prefetchBytes'] < 0.8 * len(FILES['/v/all_low.mp4']) and r['stats']['aheadSeconds'] < 140, r['stats']
            ok('MSE player reading one file by ranges: read ahead by ranges, answers cut from memory, bytes identical',
               bytes_mb=round(r['bytes'] / MIB, 1), hits=r['stats']['hits'], joins=r['stats']['joins'], seconds_ahead=r['stats']['aheadSeconds'])
            pg.close()
            reset(); pg = page_for(ENABLED, 'stream')
            out = pg.evaluate('([m, o]) => runHls(m, o)', [f'{ENABLED}/t/v/br.m3u8', {'level': 0, 'goal': 30, 'playFor': 10000, 'hash': True}])
            assert not out.get('error'), out.get('error'); check_hashes(out)
            assert out['stats']['hits'] + out['stats']['joins'] >= 5, out['stats']
            ok('EXT-X-BYTERANGE playlist: byte-range segments read ahead and served', hits=out['stats']['hits'], joins=out['stats']['joins'])
            pg.close()

        if want('fast'):
            # (5) a fast CDN (unthrottled): never slower than native. The two take turns, so that a busy machine slows both
            # alike, and the lower quartile is compared: other work only ever adds time.
            FILES['/v/big.mp4'] = FILES['/v/high/init.mp4'] + b''.join(FILES[f'/v/high/seg{i}.m4s'] for i in range(40))
            def turns(fn, path, n):
                pages = [(page_for(o, 'stream'), f'{o}{path}', []) for o in (ENABLED, CONTROL)]
                for i in range(n + 1):
                    for pg, url, xs in pages if i % 2 else pages[::-1]:
                        pg.bring_to_front(); x = pg.evaluate(fn, url)
                        if i: xs.append(x)      # the first of each only opens connections
                for pg, *_ in pages: pg.close()
                return [xs for *_, xs in pages]
            low = lambda xs: statistics.quantiles(xs, n=4)[0]
            full = turns("""async u => { const t = performance.now(); const b = await (await fetch(u)).arrayBuffer(); return [performance.now() - t, b.byteLength]; }""", '/u/v/big.mp4', 20)
            assert all(x[1] == len(FILES['/v/big.mp4']) for xs in full for x in xs)
            me, mc_ = (low([x[0] for x in xs]) for xs in full)
            se, sc = map(low, turns('m => loadAll(m)', '/u/v/low/index.m3u8', 6))
            assert me <= mc_ * 1.05 + 15, (me, mc_)
            assert se <= sc * 1.05 + 15, (se, sc)
            ok('fast CDN (unthrottled): a full-file GET and a run of segments are not slower than native',
               full_get_mb=round(len(FILES['/v/big.mp4']) / MIB), full_ms_ext=round(me), full_ms_native=round(mc_), segments_ms_ext=round(se), segments_ms_native=round(sc))

        if want('stutter'):
            # (6) stutter: each connection just above what 4x playback needs, with random pauses.
            need = BITRATE['low'] / 8 * 4
            J.update({'rate': need * 1.15, 'p': 0.05, 'pause': 1.2})
            def stutter(origin):
                reset(); JITTER.seed(11); pg = page_for(origin, 'stream')
                out = pg.evaluate('([m, o]) => runHls(m, o)', [f'{CROSS}/j/v/low/index.m3u8', {'level': 0, 'goal': 30, 'rate': 4, 'playFor': 70000}])
                pg.close(); assert not out.get('error'), out.get('error'); return out
            s_on, s_off = stutter(ENABLED), stutter(CONTROL)
            assert s_on['waiting'] <= 1 and s_on['waiting'] < s_off['waiting'], (s_on['waiting'], s_off['waiting'], s_on.get('stats'), s_on.get('waits'))
            ok('stutter test, per-connection throttle 1.15x the 4x-speed bitrate with random pauses, 180 s at 4x',
               waiting_ext=s_on['waiting'], stall_s_ext=round(s_on['stallMs'] / 1000, 1), waiting_native=s_off['waiting'], stall_s_native=round(s_off['stallMs'] / 1000, 1),
               played_s_ext=round(s_on['position']), played_s_native=round(s_off['position']), start_ms_ext=round(s_on['startMs'] or 0), start_ms_native=round(s_off['startMs'] or 0))
            # One cap for all connections (parallel connections add nothing) with a 4 s outage every 20 s.
            def shared(origin):
                reset(); pg = page_for(origin, 'stream'); SHARED.update({'rate': need * 1.3, 'next': 0.0, 'outage': (20, 4), 't0': time.time()})
                out = pg.evaluate('([m, o]) => runHls(m, o)', [f'{CROSS}/s/v/low/index.m3u8', {'level': 0, 'goal': 30, 'rate': 4, 'playFor': 70000}])
                pg.close(); assert not out.get('error'), out.get('error'); return out
            c_on, c_off = shared(ENABLED), shared(CONTROL)
            # One bottleneck: parallel connections cannot add speed; read-ahead must not cost more than a short stall.
            assert c_on['waiting'] <= c_off['waiting'] + 1 or c_on['stallMs'] <= c_off['stallMs'] + 2000, (c_on['waiting'], c_off['waiting'], c_on.get('stats'), c_on.get('waits'))
            ok('stutter test, one shared cap 1.3x the 4x-speed bitrate with a 4 s outage every 20 s, 180 s at 4x',
               waiting_ext=c_on['waiting'], stall_s_ext=round(c_on['stallMs'] / 1000, 1), waiting_native=c_off['waiting'], stall_s_native=round(c_off['stallMs'] / 1000, 1))

        if want('hlsjs'):
            # (7) real hls.js: its buffer goal is raised (and only on the switched-on site).
            if HLSJS:
                pg = page_for(ENABLED, 'hlsjs'); h = pg.evaluate('([m, ms]) => runHlsJs(m, ms)', [f'{ENABLED}/t/v/master.m3u8', 12000]); pg.close()
                pc = page_for(CONTROL, 'hlsjs'); hc = pc.evaluate('([m, ms]) => runHlsJs(m, ms)', [f'{CONTROL}/t/v/master.m3u8', 12000]); pc.close()
                assert h['maxBufferLength'] == 90 and h['maxMaxBufferLength'] == 600 and hc['maxBufferLength'] == 30, (h, hc)
                assert not h['err'] and h['time'] > 5 and h['stats']['hits'] + h['stats']['joins'] >= 3, h
                ok('real hls.js: buffer goal raised to 90 s, segments served from memory, plays', ahead_ext=h['samples'][-1], ahead_native=hc['samples'][-1],
                   hits=h['stats']['hits'], joins=h['stats']['joins'])

        if want('legacy'):
            # ---- B. splitting and the original behaviour -----------------------------------------------
            # MSE + fetch Range on a per-connection-throttled server: read-ahead and split pieces in parallel.
            reset(); pg = page_for(ENABLED, 'fetch'); fast = pg.evaluate('p => run(p)', '/media.mp4')
            assert fast['sha'] == SHA and fast['bytes'] == SIZE and fast['buffered'] > 5, fast
            assert all(i[0] == 206 for i in fast['info']), fast['info']
            for a, i in zip(range(0, SIZE, 4 * MIB), fast['info']):
                b = min(a + 4 * MIB, SIZE) - 1
                assert i[1] == f'bytes {a}-{b}/{SIZE}' and i[2] == str(b - a + 1), (a, i)
            conc = mc('/media.mp4'); assert conc >= 3, conc
            st = stats(pg); assert st['hits'] + st['joins'] >= 2, st
            ok('MSE fetch Range: bytes identical, media decodes, parallel connections', max_concurrent=conc, ms=round(fast['ms']), hits=st['hits'], joins=st['joins'])
            pg.close()
            reset(); pg = page_for(CONTROL, 'fetch'); slow = pg.evaluate('p => run(p)', '/media.mp4')
            assert slow['sha'] == SHA and mc('/media.mp4') == 1
            ok('control: one connection', ms=round(slow['ms']), speedup=round(slow['ms'] / fast['ms'], 2))
            pg.close()

            reset(); pg = page_for(ENABLED, 'xhr'); r = pg.evaluate('p => run(p)', '/media.mp4')
            assert r['sha'] == SHA and r['bytes'] == SIZE and r['buffered'] > 5, r
            for i in r['info']:
                assert i[0] == 206 and i[1].startswith('bytes ') and i[3] and i[4] and i[5] >= 1 and i[6] == 4 and i[7], i
            assert mc('/media.mp4') >= 3
            ok('MSE XHR arraybuffer + blob: identical bytes, readystatechange/progress/responseURL native-like', max_concurrent=mc('/media.mp4'), ms=round(r['ms']))
            pg.close()

            reset(); pg = page_for(ENABLED, 'video'); v = pg.evaluate('p => run(p)', '/media.mp4')
            assert v['time'] > 0.3 and v['ready'] >= 2 and not v['err'], v
            assert pg.evaluate("typeof window.__BTR_UNIVERSAL_CORE__") != 'undefined'
            ok('<video src> keeps playing, nothing intercepted', time=round(v['time'], 2))
            pg.close()

            # A segment-looking GET with no Range on a slow connection: the head streams at once, the far
            # part comes over extra range connections.
            reset(); pg = page_for(ENABLED, 'plain'); r = pg.evaluate('p => run(p)', '/seg.m4s')
            assert r['status'] == 200 and r['cr'] is None and r['len'] == str(SIZE) and r['sha'] == SHA, r
            reqs = [e['range'] for e in LOG if e['path'] == '/seg.m4s']
            assert reqs[0] is None and len(reqs) >= 3 and all(x for x in reqs[1:]) and mc('/seg.m4s') >= 3, reqs
            x = pg.evaluate('p => runXhr(p)', '/seg2.m4s'); assert x['status'] == 200 and x['sha'] == SHA and x['ctype'] == 'video/mp4', x
            ok('GET with no Range on a slow connection: head streams, tail over extra connections, bytes identical',
               connections=mc('/seg.m4s'), ms=round(r['ms']), native_estimate_ms=round(SIZE / RATE * 1000))
            reset(); pg.evaluate("fetch('/data.bin').then(r => r.arrayBuffer())"); pg.wait_for_timeout(300)
            assert [e['range'] for e in LOG if e['path'] == '/data.bin'] == [None]
            ok('non-media GET is left alone (no Range added)')

            reset(); r = pg.evaluate('p => run(p)', '/norange/seg.m4s')
            assert r['status'] == 200 and r['sha'] == SHA, r
            pg.close()
            pg = page_for(ENABLED, 'fetch')
            res = pg.evaluate("""async () => { const r = await fetch('/norange/media.mp4', {headers: {Range: 'bytes=0-4194303'}}); const b = await r.arrayBuffer(); return {status: r.status, bytes: b.byteLength}; }""")
            assert res['status'] == 200 and res['bytes'] == SIZE, res
            ok('server without Range: the original answer reaches the page')
            pg.close()

            reset(); pg = page_for(ENABLED, 'fetch'); r = pg.evaluate('p => run(p)', '/flaky/media.mp4')
            assert r['sha'] == SHA and len(flaky_hit) == 1, (r['sha'], flaky_hit)
            ok('a 503 on one request ahead is not used; bytes stay identical')
            pg.close()

            reset(); pg = page_for(ENABLED, 'plain'); a = pg.evaluate('p => runAbort(p)', '/media.mp4')
            assert a['name'] == 'AbortError', a
            pg.wait_for_timeout(600)
            before = len(LOG); pg.wait_for_timeout(600)
            assert ACTIVE.get(f'{PORT}/media.mp4', 0) == 0 and len(LOG) == before, (ACTIVE, len(LOG), before)
            ok('fetch abort cancels every connection')
            pg.close()

        # The accel switch and thread count reach the page.
        popup.evaluate("chrome.storage.sync.set({universalSiteFlags: {[%s]: {accel: false, player: true}}})" % json.dumps(ENABLED))
        wait_scripts(popup, 'player', 'reader-button')
        reset(); pg = page_for(ENABLED, 'fetch'); off = pg.evaluate('p => run(p)', '/media.mp4')
        assert off['sha'] == SHA and mc('/media.mp4') == 1 and pg.evaluate("typeof window.__BTR_UNIVERSAL_CORE__") == 'undefined'
        ok('acceleration off for the site: scripts unregistered, zero interception')
        pg.close()
        popup.evaluate("chrome.storage.sync.set({universalSiteFlags: {[%s]: {accel: true, player: true}}, universalAccelThreads: 16})" % json.dumps(ENABLED))
        wait_scripts(popup, *video, 'reader-button')
        reset(); pg = page_for(ENABLED, 'fetch'); pg.wait_for_timeout(300)
        r = pg.evaluate('p => run(p)', '/media.mp4'); assert r['sha'] == SHA and mc('/media.mp4') >= 4, MAXC
        ok('thread count from the options reaches the page', max_concurrent=mc('/media.mp4'))
        pg.close()
        popup.evaluate("chrome.storage.sync.set({universalAccelThreads: 0})")

        # 让播放器多缓冲一些 off: hls.js keeps its own goal.
        if HLSJS:
            popup.evaluate("chrome.storage.sync.set({universalMoreBuffer: false})")
            pg = page_for(ENABLED, 'hlsjs'); pg.wait_for_timeout(300)
            h = pg.evaluate('([m, ms]) => runHlsJs(m, ms)', [f'{ENABLED}/t/v/master.m3u8', 2000]); pg.close()
            assert h['maxBufferLength'] == 30, h
            popup.evaluate("chrome.storage.sync.set({universalMoreBuffer: true})")
            ok('让播放器多缓冲一些 off: the player keeps its own goal')

        # The popup row shows the seconds ahead, from the numbers the page reported.
        popup.evaluate("chrome.storage.session.clear()")
        pg = page_for(ENABLED, 'stream')
        pg.evaluate('([m, o]) => runHls(m, o)', [f'{ENABLED}/t/v/master.m3u8', {'level': 0, 'goal': 30, 'playFor': 6000}])
        session = popup.evaluate("chrome.storage.session.get(null)")
        assert not any(k.startswith('uaStats:') for k in session), 'closed popup still writes per-tab statistics'
        tab_id = popup.evaluate("url => chrome.tabs.query({}).then(ts => ts.find(t => t.url === url)?.id)", pg.url)
        assert tab_id
        row = ctx.new_page()
        row.add_init_script(f"""(() => {{ const q = chrome.tabs.query.bind(chrome.tabs);
          chrome.tabs.query = async o => (o && o.active) ? [{{id: {tab_id}, url: '{ENABLED}/page/stream'}}] : q(o); }})();""")
        row.goto(f'chrome-extension://{eid}/ui/popup.html')
        expect(row.locator('#uniStats')).to_contain_text('提前缓冲了', timeout=15000)
        ok('popup row shows the seconds buffered ahead', text=row.locator('#uniStats').text_content())
        assert not any(k.startswith('uaStats:') for k in popup.evaluate("chrome.storage.session.get(null)"))
        row.close(); pg.close()

        # options: site listed, switches saved, remove unregisters
        opt = ctx.new_page(); opt.on('pageerror', lambda e: errors.append(str(e)))
        opt.goto(f'chrome-extension://{eid}/ui/options.html#universal')
        opt.wait_for_selector('#uniSites .set .uni-origin')
        assert opt.locator('#uniSites .uni-origin').inner_text() == f'127.0.0.1:{PORT}' and opt.locator('#uniEmpty').count() == 0
        assert opt.locator('#uniThreads').input_value() == '0' and opt.locator('#uniMoreBuffer').is_checked()
        opt.select_option('#uniThreads', '8'); opt.wait_for_timeout(200)
        assert opt.evaluate("chrome.storage.sync.get('universalAccelThreads')")['universalAccelThreads'] == 8
        opt.locator('#uniMoreBuffer').evaluate('e => e.click()'); opt.wait_for_timeout(200)
        assert opt.evaluate("chrome.storage.sync.get('universalMoreBuffer')")['universalMoreBuffer'] is False
        opt.locator('#uniMoreBuffer').evaluate('e => e.click()'); opt.wait_for_timeout(200)
        opt.fill('#uniQuery', 'no-such-site')
        assert opt.locator('#uniSites .uni-item').is_hidden()
        opt.fill('#uniQuery', '127.0.0')
        opt.locator('#uniSites [data-action="manage"]').click()
        def switch(flag):
            return opt.locator(f'#uniSites [data-flag="{flag}"]')
        assert switch('player').is_checked() and switch('accel').is_checked() and switch('readerButton').is_checked()
        assert not switch('reader').is_checked()
        opt.locator('#uniSites .uni-preset button').last.click()
        wait_scripts(opt, 'reader', 'reader-button')
        expect(switch('reader')).to_be_checked()
        assert not switch('player').is_checked()
        ok('per-site search and reading preset swap the scripts, retaining the reading button')
        # Simultaneous patches must not overwrite one another.
        opt.evaluate("""o => Promise.all([{copy:true}, {dark:'auto'}, {links:true}].map(p => __BTR_SITE__.update(o, p)))""", ENABLED)
        expect(switch('links')).to_be_checked()
        expect(switch('copy')).to_be_checked()
        expect(switch('dark')).to_have_value('auto')
        opt.locator('#uniSites .uni-preset button').first.click()
        tools = ('web-dark', 'web-tools', 'web-links')
        wait_scripts(opt, *video, *tools, 'reader-button')
        expect(switch('readerButton')).to_be_checked()
        switch('readerButton').evaluate('e => e.click()')
        wait_scripts(opt, *video, *tools)
        saved = opt.evaluate("chrome.storage.sync.get('universalSiteFlags')")['universalSiteFlags'][ENABLED]
        assert saved['links'] and saved['copy'] and saved['dark'] == 'auto' and not saved['readerButton'], saved
        assert opt.locator('#uniSites .uni-controls').is_visible()
        ok('concurrent patches survive switching to video mode, with dark, copy, and links preserved')
        hold_edit(opt)
        switch('readerButton').evaluate('e => e.click()')
        popup.evaluate("o => __BTR_SITE__.update(o, {copy:false})", ENABLED)
        expect(switch('copy')).not_to_be_checked()
        assert switch('readerButton').is_checked(), 'a remote repaint undid a pending local edit'
        release_edit(opt)
        wait_scripts(opt, *video, *tools, 'reader-button')
        expect(popup.locator('#uniReaderButton')).to_be_checked()
        expect(popup.locator('#uniCopy')).not_to_be_checked()
        hold_edit(popup)
        popup.locator('#uniReaderButton').evaluate('e => e.click()')
        opt.evaluate("o => __BTR_SITE__.update(o, {copy:true})", ENABLED)
        expect(popup.locator('#uniCopy')).to_be_checked()
        assert not popup.locator('#uniReaderButton').is_checked(), 'popup lost an edit while the worker was busy'
        release_edit(popup)
        wait_scripts(opt, *video, *tools)
        expect(switch('readerButton')).not_to_be_checked()
        ok('popup and settings keep pending edits visible while the other page saves a different switch')
        opt.evaluate("""() => {
          const send = chrome.runtime.sendMessage;
          chrome.runtime.sendMessage = (...args) => {
            if (args[0].type !== 'universal-set') return send(...args);
            chrome.runtime.sendMessage = send;
            return Promise.resolve({ok:false, error:'save rejected'});
          };
        }""")
        switch('readerButton').evaluate('e => e.click()')
        expect(opt.locator('#uniStatus')).to_have_text('save rejected')
        expect(switch('readerButton')).not_to_be_checked()
        assert switch('copy').is_checked() and switch('links').is_checked()
        ok('a rejected edit restores the saved switch and leaves unrelated changes intact')
        opt.locator('#uniSites [data-action="remove"]').click(); opt.wait_for_selector('#uniEmpty')
        assert opt.evaluate("chrome.storage.sync.get('universalSites')")['universalSites'] == []
        wait_scripts(opt)
        stale = opt.evaluate("o => chrome.runtime.sendMessage({type:'universal-set', origin:o, on:true, edit:true, patch:{links:true}})", ENABLED)
        assert not stale['ok'] and opt.evaluate("chrome.storage.sync.get('universalSites')")['universalSites'] == []
        ok('options: site listed, buffer switch and thread choice saved, remove unregisters')
        assert opt.locator('#universal').is_visible()
        reset()
        assert not errors, errors
        ok('no uncaught exceptions in extension pages or fixtures')
        ctx.close()
finally:
    server.shutdown(); server_b.shutdown()
    shutil.rmtree(profile, ignore_errors=True); shutil.rmtree(tmp, ignore_errors=True)
(ROOT / 'tests/browser-universal-results.json').write_text(json.dumps({'environment': 'unpacked extension (temp copy with 127.0.0.1 host access) in Playwright Chromium; local Range server: legacy paths %d MiB/s per connection, /t/ %.1f MiB/s per connection, /u/ unthrottled, /j/ jittery, /s/ one shared cap; second port cross-origin' % (RATE // MIB, T_RATE / MIB), 'tests': results}, ensure_ascii=False, indent=1))
print('TOTAL', len(results))
