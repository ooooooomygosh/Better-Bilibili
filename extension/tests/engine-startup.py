"""The kernel's start path (WP-1) against a fake network with per-node round-trip times: how many requests and
nodes the start uses, the start-up connection budget, the warm start from window.__playinfo__ (K1), the short-visit
buffer ramp, a prerendered page (K8) and the lock on Bilibili's own core downloads.

Offline: the page is a fixture served by Playwright's router at Bilibili's address (every request is answered here,
nothing reaches the network), the media are the synthetic H.264/AAC fixtures of media-smoke.py played by the real
MediaSource, and fetch is a stub that answers byte ranges after a round trip that depends on the node.
Set BTR_STARTUP_SRC=<dir> to run the same fixture against another copy of extension/src (a before/after number);
the assertions only apply to this copy."""
import base64, json, os, pathlib, struct, sys
from playwright.sync_api import sync_playwright

ROOT = pathlib.Path(__file__).resolve().parents[1]
SRC = pathlib.Path(os.environ.get('BTR_STARTUP_SRC') or ROOT / 'src')
COMPARE = bool(os.environ.get('BTR_STARTUP_SRC'))
results = []
def ok(name, **numbers):
  results.append({'test': name, 'passed': True, **({'numbers': numbers} if numbers else {})})
  print('PASS', name, json.dumps(numbers, ensure_ascii=False) if numbers else '', flush=True)

def representation(name):
  b = (ROOT / 'tests/fixtures' / f'{name}.mp4').read_bytes(); off = 0; init_end = 0; idx = None
  while off + 8 <= len(b):
    n, t = struct.unpack_from('>I4s', b, off)
    if t == b'moov': init_end = off + n - 1
    if t == b'sidx': idx = f'{off}-{off + n - 1}'; break
    if not n: break
    off += n
  codecs = 'mp4a.40.2'
  if name == 'video':
    i = b.index(b'avcC'); codecs = 'avc1.' + b[i + 5:i + 8].hex()
  path = f'/upgcxcode/00/00/1/1-1-{"100023" if name == "video" else "30280"}.m4s'
  rep = {'id': 80 if name == 'video' else 30280, 'baseUrl': f'https://cn-fixture-01.bilivideo.com{path}?deadline=4102444800',
         'backupUrl': [f'https://upos-sz-mirrorcos.bilivideo.com{path}?deadline=4102444800', f'https://upos-sz-mirrorhw.bilivideo.com{path}?deadline=4102444800'],
         'mimeType': f'{name}/mp4', 'codecs': codecs, 'codecid': 7 if name == 'video' else 0,
         'width': 480 if name == 'video' else 0, 'height': 270 if name == 'video' else 0,
         'bandwidth': 620000 if name == 'video' else 64000, 'frameRate': '24',
         'SegmentBase': {'Initialization': f'0-{init_end}', 'indexRange': idx}}
  return path.rsplit('/', 1)[1], base64.b64encode(b).decode(), rep

FILES = {}
VIDEO = representation('video'); AUDIO = representation('audio')
for key, data, _ in (VIDEO, AUDIO): FILES[key] = data
PLAYINFO = {'code': 0, 'data': {'quality': 80, 'timelength': 24000, 'dash': {'duration': 24, 'video': [VIDEO[2]], 'audio': [AUDIO[2]]}}}
BVID = 'BV1warmStart1'
KERNEL = ['range-core.js', 'flow-policy.js', 'cdn-resolver.js', 'sidx.js', 'idm-downloader.js', 'native-mse-player.js', 'runtime-notices.js', 'page-hook.js']

# Before the kernel: the fake network, the prerender switch, the settings mirror, Bilibili's player API stub.
ENV = r'''
(() => {
  const cfg = window.__CFG__;
  const T0 = performance.now();
  const rtt = host => cfg.rtt[host] ?? cfg.rtt['*'];
  const bytesOf = {};
  for (const [name, data] of Object.entries(window.__FILES__)) bytesOf[name] = Uint8Array.from(atob(data), c => c.charCodeAt(0));
  const log = window.__NET__ = {requests: [], inflight: 0, maxInflight: 0, maxInflightBeforeFrame: 0, firstFrameAt: null, mountAt: null};
  window.addEventListener('message', event => {
    if (event.source === window && event.data?.channel === '__BILI_RANGE_ACCELERATOR_V1__' && event.data.type === 'settings') {
      log.settingsAfterMount ??= log.mountAt !== null;
    }
  });
  window.fetch = async (input, init = {}) => {
    const url = new URL(String(input));
    if (cfg.handoff && url.hostname === 'api.bilibili.com') {
      log.playlists ??= [];
      log.playlists.push([url.pathname, url.searchParams.get('cid')]);
      return Response.json(window.fixturePlaylist);
    }
    const name = url.pathname.slice(url.pathname.lastIndexOf('/') + 1);
    const entry = {at: Math.round(performance.now() - T0), host: url.hostname, name, range: null, done: null, aborted: false};
    log.requests.push(entry);
    if (!bytesOf[name]) { entry.done = -1; throw new TypeError('fixture: no such file ' + url.pathname); }
    const range = /^bytes=(\d+)-(\d+)$/.exec(new Headers(init.headers).get('range') || '');
    const bytes = bytesOf[name];
    const start = range ? Number(range[1]) : 0, end = Math.min(bytes.length - 1, range ? Number(range[2]) : bytes.length - 1);
    entry.range = [start, end];
    if (cfg.handoff && log.requests.length === 1) {
      // Bilibili gets its own playlist while the kernel is loading the headers.
      window.fetch('https://api.bilibili.com/x/player/wbi/playurl?bvid=BV1warmStart1&cid=101');
    }
    log.inflight += 1;
    log.maxInflight = Math.max(log.maxInflight, log.inflight);
    if (log.firstFrameAt === null) log.maxInflightBeforeFrame = Math.max(log.maxInflightBeforeFrame, log.inflight);
    try {
      const wait = rtt(url.hostname) + (end - start + 1) / cfg.bytesPerMs;
      await new Promise((resolve, reject) => {
        const timer = setTimeout(resolve, wait);
        init.signal?.addEventListener('abort', () => { if (entry.done !== null) return; clearTimeout(timer); entry.aborted = true; reject(init.signal.reason || new DOMException('aborted', 'AbortError')); }, {once: true});
      });
      entry.done = Math.round(performance.now() - T0);
      return new Response(bytes.slice(start, end + 1), {status: 206, headers: {'Content-Range': `bytes ${start}-${end}/${bytes.length}`, 'Content-Length': String(end - start + 1)}});
    } finally { log.inflight -= 1; }
  };
  window.__T0__ = T0;
  if (cfg.prerender) {
    window.__PRERENDER__ = true;
    Object.defineProperty(Document.prototype, 'prerendering', {configurable: true, get: () => window.__PRERENDER__ === true});
  }
  if (cfg.mirror) localStorage.setItem('BTR.kernel', JSON.stringify({enabled: true, takeover: 'full', mode: 'auto', customHosts: [], rev: 1}));
  if (cfg.scoreboard) localStorage.setItem('BTR.cdnScore', JSON.stringify(cfg.scoreboard));
  window.__TEST_STARTUP_WATCH_MS__ = cfg.watchMs;
  window.__BTR_TEST_STARTUP_WATCH_MS__ = cfg.watchMs;
  // Bilibili's player API, as far as the kernel reads it: the quality menu and its core's buffer controllers.
  const original = function () { return false; };
  const buffers = window.__BUFFERS__ = [{getIsBufferingCompleted: original}, {getIsBufferingCompleted: original}];
  window.__BUFFER_ORIGINAL__ = original;
  const processors = buffers.map((buffer, index) => ({getType: () => (index ? 'audio' : 'video'), getBufferController: () => buffer, getScheduleController: () => null}));
  window.player = {getQuality: () => ({newQ: 0, realQ: 0, newA: 0}), __core: () => ({getCorePlayer: () => ({getActiveStream: () => ({getProcessors: () => processors})})})};
})();
'''

MOUNT = r'''
(() => {
  const cfg = window.__CFG__;
  const mount = () => {
    const host = document.getElementById('bilibili-player');
    const box = document.createElement('div');
    box.className = 'bpx-player-container';
    box.style.cssText = 'width:640px;height:360px';
    const video = document.createElement('video');
    video.muted = true; video.width = 640; video.height = 360;
    const button = document.createElement('div'); button.className = 'bpx-player-ctrl-btn';
    box.append(video, button);
    if (cfg.lateCore) {
      const core = player.__core;
      player.__core = () => { window.__NET__.coreRead = true; return null; };
      window.mountCore = () => {
        player.__core = core;
        player.getQuality = () => ({newQ: 0, realQ: 80, newA: 0});
        video.src = URL.createObjectURL(new MediaSource());
      };
    }
    host.append(box);
    window.__NET__.mountAt = Math.round(performance.now() - window.__T0__);
    window.__NET__.requestsAtMount = window.__NET__.requests.length;
    const frame = () => {
      if (video.currentTime > 0 && !video.paused && window.__NET__.firstFrameAt === null) { window.__NET__.firstFrameAt = Math.round(performance.now() - window.__T0__); return; }
      video.requestVideoFrameCallback(frame);
    };
    video.requestVideoFrameCallback(frame);
    // Where the playhead is against what is buffered, every 250 ms while it plays.
    window.__AHEAD__ = [];
    setInterval(() => {
      const t = video.currentTime; let end = t;
      for (let i = 0; i < video.buffered.length; i++) if (video.buffered.start(i) <= t + .25 && video.buffered.end(i) >= t) end = video.buffered.end(i);
      if (!video.paused) window.__AHEAD__.push([Math.round(t * 10) / 10, Math.round((end - t) * 10) / 10]);
    }, 250);
  };
  setTimeout(mount, cfg.mountMs);
  if (cfg.settingsMs >= 0) setTimeout(() => postMessage({channel: '__BILI_RANGE_ACCELERATOR_V1__', type: 'settings', payload: {enabled: true, takeover: 'full', mode: 'auto', autoConcurrency: true, concurrency: 8}}, '*'), cfg.settingsMs);
  if (cfg.hydrateMs >= 0) setTimeout(() => document.documentElement.setAttribute('data-btr-hydrated', 'vue2'), cfg.hydrateMs);
})();
'''

def html(cfg):
  # nav-gate.js (WP-2, contract C9) goes first when the copy has it and the scenario asks for it.
  names = (['nav-gate.js'] if cfg.get('navGate') and (SRC / 'nav-gate.js').exists() else []) + KERNEL
  scripts = ''.join(f'<script src="/__btr/{name}"></script>' for name in names)
  playlist = 'fixturePlaylist' if cfg.get('handoff') else '__playinfo__'
  return f'''<!doctype html><html><head><meta charset="utf-8">
<script>window.__CFG__={json.dumps(cfg)};</script><script src="/__btr/__files.js"></script><script>{ENV}</script>
{scripts}
<script>window.{playlist}={json.dumps(PLAYINFO)}</script>
<script>window.__INITIAL_STATE__={{"videoData":{{"bvid":"{BVID}","aid":7,"cid":101,"pages":[{{"cid":101}}]}}}}</script>
</head><body><div id="bilibili-player"></div><script>{MOUNT}</script></body></html>'''

FILES_JS = 'window.__FILES__=' + json.dumps(FILES) + ';'

def open_page(browser, cfg):
  context = browser.new_context()
  def route(r):
    url = r.request.url
    if url.startswith('https://www.bilibili.com/__btr/'):
      name = url.rsplit('/', 1)[1]
      body = FILES_JS if name == '__files.js' else (SRC / name).read_text()
      return r.fulfill(status=200, content_type='application/javascript', body=body)
    if url.startswith(f'https://www.bilibili.com/video/{BVID}'):
      return r.fulfill(status=200, content_type='text/html', body=html(cfg))
    return r.abort()
  context.route('**/*', route)
  page = context.new_page()
  errors = []
  page.on('pageerror', lambda e: errors.append(str(e)))
  page.goto(f'https://www.bilibili.com/video/{BVID}/')
  return context, page, errors

BASE = {'rtt': {'cn-fixture-01.bilivideo.com': 40, 'upos-sz-mirrorcos.bilivideo.com': 60, 'upos-sz-mirrorhw.bilivideo.com': 400, '*': 600},
        'bytesPerMs': 4000, 'mirror': True, 'prerender': False, 'watchMs': 20000, 'mountMs': 900, 'settingsMs': 60, 'hydrateMs': 2500}

def net(page): return page.evaluate('window.__NET__')
def report(page): return json.loads(page.evaluate('__biliThreadRipperDebug.report()'))

with sync_playwright() as p:
  browser = p.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH', '/usr/lib/chromium/chromium'), headless=True,
                              args=['--no-sandbox', '--autoplay-policy=no-user-gesture-required'])
  all_errors = []
  summary = {}

  # 1. An ordinary visit: settings known from the mirror, the bridge answers within tens of ms (as on real pages, where
  # the inline playinfo comes 0.2-0.4 s after navigation), the player mounts at 0.9 s.
  context, page, errors = open_page(browser, BASE)
  page.wait_for_function('window.__NET__.firstFrameAt !== null', timeout=15000)
  log = net(page)
  early = [r for r in log['requests'] if r['at'] <= 500]
  before_mount = [r for r in log['requests'] if r['at'] < log['mountAt'] and r['range'] and r['range'][1] > 4096]
  first_frame_after_mount = log['firstFrameAt'] - log['mountAt']
  hosts_early = sorted({r['host'] for r in early})
  summary['visit'] = {'requests_0_500ms': len(early), 'hosts_0_500ms': len(hosts_early), 'max_inflight_before_first_frame': log['maxInflightBeforeFrame'],
                      'media_requests_before_mount': len(before_mount), 'mount_ms': log['mountAt'], 'first_frame_ms': log['firstFrameAt'],
                      'first_frame_after_mount_ms': first_frame_after_mount, 'requests_until_first_frame': len([r for r in log['requests'] if r['at'] <= log['firstFrameAt']])}
  if not COMPARE:
    assert len(early) <= 10 and len(hosts_early) <= 3, (len(early), hosts_early)
    ok('the start asks few nodes: at most 10 requests to at most 3 nodes in the first 500 ms', requests=len(early), hosts=hosts_early)
    assert log['maxInflightBeforeFrame'] <= 4, log['maxInflightBeforeFrame']
    ok('start-up budget: at most 4 connections at once until the first frame', max_inflight=log['maxInflightBeforeFrame'])
    assert before_mount, 'the warm start fetched media before the player mounted'
    rep = report(page)
    assert rep['start']['settings'] in ('mirror', 'bridge') and rep['start']['warm'] and rep['start']['warm']['bytes'] > 0, rep['start']
    assert rep['start']['warm']['bytes'] <= 4 * 1024 * 1024
    timeline = [e['what'] for e in rep.get('timeline', [])]
    assert 'segment from memory' in timeline or 'segment head from memory' in timeline, timeline
    assert next(e['detail'] for e in rep['timeline'] if e['what'] == 'ready to play').startswith('needed 1.5 s'), rep['timeline']
    ok('warm start: the first seconds are in memory before the player mounts, and the takeover plays them from there',
       warm_kib=round(rep['start']['warm']['bytes'] / 1024), media_requests_before_mount=len(before_mount))
    # The kernel's part: from the player's mount to the start being buffered and play() asked for. What follows is the
    # headless decoder's first frame, which varies with the machine's load (reported, loosely bounded).
    ready_at = next(e['at'] for e in rep['timeline'] if e['what'] == 'ready to play') - round(page.evaluate('window.__T0__'))
    assert ready_at - log['mountAt'] <= 300, (ready_at, log['mountAt'])
    assert first_frame_after_mount <= 1500, first_frame_after_mount
    ok('the start is buffered within 300 ms of the player mounting', ready_after_mount_ms=ready_at - log['mountAt'], first_frame_after_mount_ms=first_frame_after_mount)
    # Nothing was asked for twice: every byte range asked before the first frame is distinct.
    asked = [(r['name'], tuple(r['range'])) for r in log['requests'] if r['range'] and r['at'] <= log['firstFrameAt'] and not r['aborted']]
    assert len(asked) == len(set(asked)), asked
    ok('no range is downloaded twice on the way to the first frame')
    locked = page.evaluate('__BUFFERS__.every(b => b.getIsBufferingCompleted() === true)')
    assert locked, 'Bilibili core buffers locked during the takeover'
    page.evaluate("postMessage({channel:'__BILI_RANGE_ACCELERATOR_V1__',type:'settings',payload:{enabled:false}},'*')")
    page.wait_for_function('__BUFFERS__.every(b => b.getIsBufferingCompleted === window.__BUFFER_ORIGINAL__)', timeout=5000)
    ok('Bilibili core buffers are locked while BTR plays and given back when the master switch goes off')
  all_errors += errors; context.close()

  # 1b. The mirror permits header prefetches. Once mounted, the player can fetch
  # its own media while the warm start still waits for the settings message.
  context, page, errors = open_page(browser, {**BASE, 'settingsMs': 1000})
  page.wait_for_function('window.__NET__.firstFrameAt !== null && window.__NET__.settingsAfterMount !== undefined', timeout=15000)
  log = net(page)
  warm_ranges = [r for r in log['requests'][:log['requestsAtMount']] if r['range']]
  warm_media = [r for r in warm_ranges if r['range'][0] > 0]
  summary['late_bridge'] = {'warm_media_before_mount': len(warm_media), 'first_frame_after_mount_ms': log['firstFrameAt'] - log['mountAt']}
  if not COMPARE:
    assert log['settingsAfterMount'], 'the bridge must arrive after the player mounts'
    assert warm_ranges, 'expected header requests before the player mounts'
    assert not warm_media, warm_media
    assert log['firstFrameAt'] - log['mountAt'] <= 1500, log['firstFrameAt'] - log['mountAt']
    # The player started before the bridge: the warm start leaves the media to it, nothing is fetched twice.
    asked = [(r['name'], tuple(r['range'])) for r in log['requests'] if r['range'] and not r['aborted']]
    assert len(asked) == len(set(asked)), asked
    # K14: the start is not counted as one from memory (only the K2 head was there), so it waits for more than 1.5 s.
    ready = next(e['detail'] for e in report(page)['timeline'] if e['what'] == 'ready to play')
    assert 'needed 1.5 s' not in ready, ready
    ok('a late bridge: only headers before mount, then the player fetches each range once',
       first_frame_after_mount_ms=log['firstFrameAt'] - log['mountAt'])
  all_errors += errors; context.close()

  if not COMPARE:
    context, page, errors = open_page(browser, {**BASE, 'handoff': True, 'navGate': True, 'mountMs': 300})
    page.wait_for_function('window.__NET__.firstFrameAt !== null', timeout=15000)
    log = net(page)
    assert log['playlists'] == [['/x/player/playurl', '101'], ['/x/player/wbi/playurl', '101']], log['playlists']
    asked = [(r['name'], tuple(r['range'])) for r in log['requests'] if r['range'] and not r['aborted']]
    assert len(asked) == len(set(asked)), asked
    assert sum(e['what'] == 'took over' for e in report(page)['page']) == 1
    # A new playlist object still knows the host that just served each file's header.
    # Include cancelled probes when counting attempts for the first media bytes.
    for track in (VIDEO, AUDIO):
      media = [r['range'] for r in log['requests'] if r['name'] == track[0] and r['range'][0] > 0]
      assert media and media.count(media[0]) == 1, media
    ok('part metadata and native playlist share header measurements and fetch each segment once')
    all_errors += errors; context.close()

    context, page, errors = open_page(browser, {**BASE, 'lateCore': True, 'mountMs': 300})
    page.wait_for_function('window.__NET__.coreRead')
    assert not page.evaluate('document.querySelector("video").src'), 'attached before the native source'
    page.evaluate('mountCore()')
    page.wait_for_function('window.__NET__.firstFrameAt !== null', timeout=15000)
    events = [e['what'] for e in report(page)['page']]
    assert events.count('took over') == 1 and 'Bilibili replaced the video source' not in events, events
    assert page.evaluate("JSON.parse(localStorage.getItem('BTR.startQn'))?.a") == 80
    ok('a late native core supplies the initial automatic quality before a single takeover')
    all_errors += errors; context.close()

  # 2. The short-visit ramp: in the first 30 s watched, no more than 15 s (+ one 2 s segment) ahead.
  context, page, errors = open_page(browser, {**BASE, 'mountMs': 300, 'settingsMs': 350, 'hydrateMs': 600})
  page.wait_for_function('window.__NET__.firstFrameAt !== null', timeout=15000)
  page.wait_for_timeout(7000)
  ahead = page.evaluate('window.__AHEAD__')
  most = max(a for _, a in ahead) if ahead else 0
  summary['ramp'] = {'max_ahead_s': most, 'samples': len(ahead)}
  if not COMPARE:
    assert 10 <= most <= 17.5, ahead[-12:]
    ok('short-visit ramp: the buffer ahead stays near 15 s in the first seconds watched (the policy would allow 20)', max_ahead_s=most)
  all_errors += errors; context.close()

  # 3. A prerendered page: fetch only (<= 2 MB), no player, no startup watch; activation plays from memory.
  context, page, errors = open_page(browser, {**BASE, 'prerender': True, 'watchMs': 1500, 'mountMs': 300, 'settingsMs': 350, 'hydrateMs': 800})
  page.wait_for_timeout(4500)
  rep = report(page)
  attached = page.evaluate("Boolean(document.querySelector('[data-btr-mse-active=\"true\"]')) || Boolean(document.querySelector('video')?.src)")
  api = [r for r in net(page)['requests'] if 'api.bilibili.com' in r['host']]
  if not COMPARE:
    assert not attached and rep['actualTakeover'] == 'native', (attached, rep['actualTakeover'])
    assert not any(e['what'] == 'slow start' for e in rep['page']), 'startup watch fired while prerendering'
    assert rep['start']['warm'] and 0 < rep['start']['warm']['bytes'] <= 2 * 1024 * 1024, rep['start']['warm']
    assert not api
    ok('prerendered: only the warm start runs (<= 2 MB), no MediaSource, no startup watch, no API call', warm_kib=round(rep['start']['warm']['bytes'] / 1024))
  activated = page.evaluate("""() => { window.__ACTIVATED__ = Math.round(performance.now() - window.__T0__); window.__PRERENDER__ = false;
    document.dispatchEvent(new Event('prerenderingchange')); return window.__ACTIVATED__; }""")
  page.wait_for_function('window.__NET__.firstFrameAt !== null', timeout=15000)
  first = net(page)['firstFrameAt']
  summary['prerender'] = {'activation_to_first_frame_ms': first - activated}
  if not COMPARE:
    assert first - activated <= 500, first - activated
    page.wait_for_timeout(2000)
    assert not any(e['what'] == 'slow start' for e in report(page)['page'])
    ok('prerender activation plays from memory within 500 ms, and the startup watch stays quiet', activation_to_first_frame_ms=first - activated)
  all_errors += errors; context.close()

  # 3b. The same with nav-gate.js in front (C9 hook chain, C3 __BTR_ACTIVE__).
  if (SRC / 'nav-gate.js').exists():
    context, page, errors = open_page(browser, {**BASE, 'navGate': True, 'prerender': True, 'watchMs': 1500, 'mountMs': 300, 'settingsMs': 350, 'hydrateMs': 800})
    page.wait_for_timeout(3000)
    rep = report(page)
    if not COMPARE:
      assert rep['start']['hook'] == 'nav-gate' and rep['actualTakeover'] == 'native' and rep['start']['warm'], rep['start']
    activated = page.evaluate("""() => { const at = Math.round(performance.now() - window.__T0__); window.__PRERENDER__ = false;
      document.dispatchEvent(new Event('prerenderingchange')); return at; }""")
    page.wait_for_function('window.__NET__.firstFrameAt !== null', timeout=15000)
    first = net(page)['firstFrameAt']
    summary['prerender_nav_gate'] = {'activation_to_first_frame_ms': first - activated}
    if not COMPARE:
      assert first - activated <= 500, first - activated
      ok('with nav-gate: the kernel hooks through __BTR_NET__, waits on __BTR_ACTIVE__, and plays from memory on activation', activation_to_first_frame_ms=first - activated)
    all_errors += errors; context.close()

  # 4. A first visit (no mirror yet): the takeover waits for the bridge, and still plays.
  context, page, errors = open_page(browser, {**BASE, 'mirror': False, 'mountMs': 600, 'settingsMs': 200})
  page.wait_for_function('window.__NET__.firstFrameAt !== null', timeout=15000)
  log = net(page)
  summary['first_visit'] = {'first_frame_after_mount_ms': log['firstFrameAt'] - log['mountAt']}
  if not COMPARE:
    assert report(page)['start']['settings'] == 'bridge'
    ok('without the settings mirror the bridge decides, and the start still works', first_frame_after_mount_ms=log['firstFrameAt'] - log['mountAt'])
  all_errors += errors; context.close()

  if not COMPARE:
    assert not all_errors, all_errors
    ok('no uncaught exceptions')
  browser.close()

print(json.dumps(summary, ensure_ascii=False))
if not COMPARE:
  (ROOT / 'tests/engine-startup-results.json').write_text(json.dumps({'scope': 'page-hook + real downloader and MediaSource, fixture page and fake per-node network; no real Bilibili', 'summary': summary, 'results': results}, ensure_ascii=False, indent=1))
print('TOTAL', len(results))
