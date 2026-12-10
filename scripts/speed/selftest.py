#!/usr/bin/env python3
"""Offline self-test of the speed harness: headless Chrome for Testing, a fixture "video page" served through CDP
request interception at https://www.bilibili.com/video/BV1speedtest0/, the MSE fixtures from extension/tests/fixtures.
No network, no real Bilibili page.

    python3 scripts/speed/selftest.py            # all parts
    python3 scripts/speed/selftest.py pure       # metrics / aggregate / compare / variant manifests only

Checks: every page-side probe (player mount vs our attach, rVFC first frame, root html attribute/var writes before
hydration, CLS attribution, INP, LoAF), the network classifier and windows, aggregation and compare, variant
manifests, and in a browser with a variant build loaded: the localStorage probe, delay-frame=500 and hold-telemetry.
"""
import base64, json, os, shutil, sys, tempfile, time

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(os.path.dirname(HERE))
sys.path.insert(0, HERE)
import aggregate, compare, metrics as M, probes, variant  # noqa: E402
from cdp import Browser  # noqa: E402

FIX = os.path.join(REPO, 'extension', 'tests', 'fixtures')
URL = 'https://www.bilibili.com/video/BV1speedtest0/'
results = []


def ok(name):
    results.append(name); print('PASS', name, flush=True)


PAGE = r"""<!doctype html><html><head><title>speed fixture</title></head><body style="margin:0">
<div id="app"><div class="bpx-player-container" style="width:480px;height:270px"><video id="v" muted playsinline width="480" height="270"></video></div>
<div id="content" style="height:1600px"><p class="bili-thing">text</p><button id="press" style="width:200px;height:60px">press</button></div></div>
<script>
const T = window.__fx = {appendCalls: [], updateends: []};
const html = document.documentElement;
html.setAttribute('data-btr-a', '1'); html.setAttribute('data-btr-b', '1'); html.setAttribute('data-btr-a', '2');
html.style.setProperty('--btr-x', '1px'); html.style.setProperty('--btr-y', '2px');
html.setAttribute('lang', 'zh');
setTimeout(() => { html.setAttribute('data-btr-hydrated', 'fixture'); html.setAttribute('data-btr-after', '1'); T.hydAt = performance.now(); }, 900);
setTimeout(() => { const d = document.createElement('div'); d.id = 'btr-shift'; d.style.height = '80px'; document.getElementById('app').prepend(d); }, 400);
setTimeout(() => { const st = document.createElement('style'); st.id = 'btr-head-fixture'; st.textContent = '#btr-none{color:red}'; document.head.append(st); }, 1250);
setTimeout(() => { const d = document.createElement('div'); d.className = 'bili-banner'; d.style.height = '60px'; document.getElementById('content').prepend(d); }, 1300);
setTimeout(function longTask() { const e = performance.now() + 120; while (performance.now() < e); }, 300);
document.getElementById('press').addEventListener('click', () => { const e = performance.now() + 80; while (performance.now() < e); });
setTimeout(() => { T.beaconRet = navigator.sendBeacon('https://data.bilibili.com/log/web?fixture=1', 'x'); T.beaconAt = performance.now(); }, 100);
const ms = new MediaSource(), v = document.getElementById('v'); v.src = URL.createObjectURL(ms);
ms.addEventListener('sourceopen', async () => {
  const vb = ms.addSourceBuffer('video/mp4; codecs="avc1.42C01E"'), ab = ms.addSourceBuffer('audio/mp4; codecs="mp4a.40.2"');
  const [vd, ad] = await Promise.all(['video', 'audio'].map(k => fetch('/__fixture/' + k + '.mp4').then(r => r.arrayBuffer())));
  const app = (sb, d) => new Promise(res => { sb.addEventListener('updateend', () => { T.updateends.push(Math.round(performance.now())); res(); }, {once: true});
    T.appendCalls.push(Math.round(performance.now())); sb.appendBuffer(d); });
  await Promise.all([app(vb, vd), app(ab, ad)]);
  v.play().catch(e => T.playErr = String(e));
});
</script></body></html>"""


HOME_PAGE = r"""<!doctype html><html><head><title>home fixture</title>
<style>.feed{display:grid;grid-template-columns:repeat(4,200px);gap:16px}.bili-video-card{height:200px}.bili-video-card img{width:200px;height:112px;display:block;background:#ccc}
.bili-video-card__skeleton{height:200px;background:#eee}</style></head><body style="margin:0">
<div class="center-search-container"><input></div><div style="height:80px"><button class="refresh" style="width:120px;height:40px">换一批</button></div>
<div id="app"><div class="feed" id="feed"></div><div style="height:400px"></div></div>
<script>
let gen = 0;
const img = 'data:image/svg+xml;utf8,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="200" height="112"><rect width="200" height="112" fill="gray"/></svg>');
const card = i => `<div class="bili-video-card"><a class="bili-video-card__image--link" href="/video/BV1speedtst${gen}${i}/"><img src="${img}"></a><h3>card ${gen}-${i}</h3></div>`;
const feed = document.getElementById('feed');
const fill = (n, append) => { const h = Array.from({length: n}, (_, i) => card(i + (append ? feed.children.length : 0))).join(''); if (append) feed.insertAdjacentHTML('beforeend', h); else feed.innerHTML = h; };
fill(16);
setTimeout(() => { document.getElementById('app').__vue_app__ = {}; }, 300);
const btn = document.querySelector('button.refresh');
btn.addEventListener('click', () => { if (location.search.includes('sync')) { gen++; fill(12); return; }
  btn.setAttribute('aria-busy', 'true'); setTimeout(() => { gen++; fill(12); setTimeout(() => btn.setAttribute('aria-busy', 'false'), 100); }, 150); });
let loading = false;
addEventListener('scroll', () => {
  if (loading || innerHeight + scrollY < document.body.scrollHeight - 300) return;
  loading = true; feed.insertAdjacentHTML('beforeend', '<div class="bili-video-card__skeleton"></div>'.repeat(4));
  setTimeout(() => { for (const s of feed.querySelectorAll('.bili-video-card__skeleton')) s.remove(); fill(8, true); loading = false; }, 300);
});
</script></body></html>"""


def serve(tab, log):
    """Answer every request of the tab from fixtures; anything else fails (no network)."""
    media = {k: base64.b64encode(open(os.path.join(FIX, k + '.mp4'), 'rb').read()).decode() for k in ('video', 'audio')}

    def paused(e, _):
        u = e['request']['url']; rid = e['requestId']
        log.append((time.time(), u))
        try:
            html = PAGE if '/video/' in u and '/__fixture/' not in u else HOME_PAGE if u.split('?')[0] == 'https://www.bilibili.com/' else None
            if html:
                tab.send('Fetch.fulfillRequest', {'requestId': rid, 'responseCode': 200, 'responseHeaders': [{'name': 'Content-Type', 'value': 'text/html; charset=utf-8'}],
                                                  'body': base64.b64encode(html.encode()).decode()})
            elif '/__fixture/' in u:
                k = 'video' if 'video' in u else 'audio'
                tab.send('Fetch.fulfillRequest', {'requestId': rid, 'responseCode': 200, 'responseHeaders': [{'name': 'Content-Type', 'value': 'video/mp4'}], 'body': media[k]})
            elif 'data.bilibili.com' in u:
                tab.send('Fetch.fulfillRequest', {'requestId': rid, 'responseCode': 204, 'responseHeaders': []})
            else:
                tab.send('Fetch.failRequest', {'requestId': rid, 'errorReason': 'Failed'})
        except Exception:
            pass
    tab.on('Fetch.requestPaused', paused)
    tab.send('Fetch.enable', {'patterns': [{'urlPattern': '*'}]})


def load_fixture(b, instrument=True):
    tab = b.new_window(width=900, height=700)
    log = []
    serve(tab, log)
    tab.send('Page.enable')
    if instrument: tab.send('Page.addScriptToEvaluateOnNewDocument', {'source': open(os.path.join(HERE, 'instrument.js')).read()})
    tab.navigate(URL)
    tab.wait_until(2600)
    return tab, log


def part_pure():
    # network classes and windows
    run = {'kind': 'video', 'ms': [], 'marks': {'vue2Hydrated': 2000, 'rvfcFirstFrame': 1500, 'playerMount': 1300}, 'fcp': 900, 'lcp': [[1200, 'img', 1], [9000, 'x', 2]],
           'nav': {'responseStart': 500, 'dcl': 1000},
           'net': [
               {'url': URL, 'type': 'Document', 'start': -5, 'endrel': 500, 'bytes': 80000},
               {'url': 'https://upos-sz-mirrorcos.bilivideo.com/x/1.m4s', 'type': 'Fetch', 'ext': True, 'start': 100, 'endrel': 400, 'bytes': 1 << 20},
               {'url': 'https://cn-gd.bilivideo.com/x/2.m4s', 'type': 'Fetch', 'ext': True, 'start': 300, 'endrel': 2500, 'bytes': 1 << 20},
               {'url': 'https://upos-hz.bilivideo.com/x/3.m4s', 'type': 'XHR', 'ext': False, 'start': 2500, 'endrel': 2600, 'bytes': 1000},
               *[{'url': f'https://api.bilibili.com/x/web-interface/a{i}', 'type': 'Fetch', 'start': 3000, 'endrel': 4100 + i * 10, 'bytes': 100} for i in range(12)],
               {'url': 'https://data.bilibili.com/log/web?x', 'type': 'Ping', 'start': 100, 'endrel': 150, 'bytes': 10},
               {'url': 'https://api.bilibili.com/x/click-interface/web/heartbeat', 'type': 'XHR', 'start': 9000, 'endrel': 9100, 'bytes': 10},
               {'url': 'https://i0.hdslb.com/bfs/a.jpg@100w.webp', 'type': 'Image', 'start': 800, 'endrel': 900, 'bytes': 5000}],
           'loaf': [{'start': 100, 'dur': 120, 'block': 70, 'scripts': [{'src': 'chrome-extension://abc/src/slate-watch.js', 'dur': 60, 'forced': 5},
                                                                     {'src': 'https://s1.hdslb.com/bfs/static/player/main/core.41b213bc.js', 'dur': 40, 'forced': 0}]}],
           'cls': [{'t': 1000, 'v': 0.05, 'input': False, 'by': 'pushed', 'src': [{'node': 'div#app', 'ours': False}]},
                   {'t': 3000, 'v': 0.02, 'input': False, 'by': 'bili', 'src': [{'node': 'p', 'ours': False}]},
                   {'t': 3500, 'v': 0.5, 'input': True, 'by': 'ours', 'src': []}],
           'ev': [{'n': 'pointerdown', 't': 5000, 'd': 40, 'id': 7}, {'n': 'click', 't': 5000, 'd': 96, 'id': 7}, {'n': 'pointerover', 't': 4000, 'd': 24, 'id': 0}],
           'root': {'pre': {'btr': 30, 'style': 5, 'vars': 9, 'other': 2, 'tasks': 11}, 'all': {'btr': 40, 'style': 9}},
           'exit': {'atS': 10, 'video': {'t': 8.0, 'buffered': [[0, 40.0]]}}}
    m = M.metrics(run)
    assert m['net.ours500.at'] == 100 and m['net.ours500.seg-ours.n'] == 2 and m['net.ours500.ours.hosts'] == 2 and m['net.ours500.telemetry.n'] == 1, m
    assert m['net.preHyd.seg-ours.kb'] == 2048 and 'net.preHyd.seg-bili.n' not in m, m
    assert m['net.w8s.seg-bili.n'] == 1 and m['net.visit.report.n'] == 1 and m['net.w8s.telemetry.n'] == 1, m
    assert m['api.0to4s.n'] == 12 and m['api.lateBurst'] == 12 and m['api.lateBurst10'] == 1, m
    assert m['lcp'] == 1200 and m['frameAfterBiliMse'] == 200 and m['mountIsBiliMse'] == 1 and 'frameAfterVideoEl' not in m and m['hydAfterFrame'] == 500
    assert m['loaf.ours.ms'] == 60 and m['loaf.blocking'] == 70 and m['loaf.script.EXT:slate-watch.js'] == 60
    assert m['cls.ours'] == 0.05 and m['cls.bili'] == 0.02 and m['cls.oursAfterFcp'] == 0.05 and m['cls.oursAfterHyd'] == 0
    assert m['inp.inp'] == 96 and m['inp.hoverMax'] == 24 and m['root.pre.writes'] == 35
    assert m['exit.aheadS'] == 32.0 and m['exit.segMB'] == 2.1, m
    ok('metrics: request classes and windows, API latency and late burst, LoAF ours, CLS attribution, INP, root writes, exit buffer')

    # Attribution (run.attribute: innermost frame first). B站 code calling fetch through our wrapper is B站's; our
    # own fetch is ours, also when a B站 callback reached it; a send nav-gate held and replayed is B站's.
    import run as R
    X, P = 'chrome-extension://abc/src/', 'https://s1.hdslb.com/bfs/static/player/main/core.js'
    assert R.attribute([X + 'page-hook.js', P]) is False and R.attribute([X + 'nav-gate.js', X + 'page-hook.js', P]) is False
    assert R.attribute([X + 'page-hook.js', X + 'page-hook.js']) is True and R.attribute([X + 'idm-downloader.js', P]) is True
    assert R.attribute([X + 'nav-gate.js']) is False and R.attribute([P]) is False and R.attribute([]) is False
    assert R.attribute([X + 'idm-downloader.js', X + 'native-mse-player.js']) is True and R.attribute(['', X + 'sb-core.js']) is True
    legacy = {'url': 'https://api.bilibili.com/x/kv-frontend/namespace/data', 'type': 'Fetch', 'ext': True, 'extfile': 'page-hook.js'}
    assert not M.is_ours(legacy) and M.is_ours(dict(legacy, url='https://api.bilibili.com/x/player/playurl?cid=1')) and M.is_ours(dict(legacy, extfile='idm-downloader.js'))
    assert M.is_ours({'own': True, 'ext': False}) and not M.is_ours({'own': False, 'ext': True, 'extfile': 'idm-downloader.js'})
    # Bytes go by arrival: a request started before hydration counts only the bytes that arrived before it; one still
    # in flight counts what it has; media hosts are counted apart from our other hosts.
    seg = lambda host, start, chunks, **kw: {'url': f'https://{host}/x.m4s', 'type': 'Fetch', 'own': True, 'start': start, 'chunks': chunks, 'bytes': sum(n for _, n in chunks), **kw}
    arun = {'kind': 'video', 'marks': {'vue2Hydrated': 1000}, 'net': [
        seg('upos-a.bilivideo.com', 100, [[200, 1024], [900, 1024], [1500, 4096]], endrel=1600),
        seg('upos-b.bilivideo.com', 150, [[400, 2048]], inflight=True, endrel=None),
        {'url': 'https://bsb.prts.cc/api/x', 'type': 'Fetch', 'own': True, 'start': 120, 'chunks': [[300, 10]], 'bytes': 10, 'endrel': 300},
        {'url': 'data:application/wasm;base64,AA', 'type': 'Fetch', 'own': True, 'start': 130, 'chunks': [], 'bytes': 0, 'endrel': 131}],
        'exit': {'atS': 10, 'video': {'t': 1.0, 'now': 1000, 'buffered': [[0, 3.0]]}}}
    am = M.metrics(arun)
    assert am['net.preHyd.seg-ours.kb'] == 4 and am['net.visit.seg-ours.kb'] == 8 and am['net.preHyd.seg-ours.n'] == 2, am
    assert am['net.ours500.seg-ours.hosts'] == 2 and am['net.ours500.ours.hosts'] == 3 and am['net.ours500.ours.n'] == 4, am
    assert am['exit.bytesAtExit'] == 1 and am['exit.segMB'] == round(4096 / 1e6, 1), am
    ok('attribution by who started a request (wrapper pass-through vs our own), legacy one-frame records, bytes by arrival, media hosts, exit bytes at exit time')

    # Mount anchors never mix: kernel first -> no frameAfterBiliMse, frameAfterVideoEl always.
    mk = M.metrics({'kind': 'video', 'ms': [], 'marks': {'playerVideo': 1000, 'btrAttach': 1100, 'playerMount': 1500, 'rvfcFirstFrame': 1400}})
    assert mk['frameAfterVideoEl'] == 400 and mk['mountIsBiliMse'] == 0 and 'frameAfterBiliMse' not in mk and 'playerMount' not in mk and mk['playerMountAfterAttach'] == 1500, mk
    mk = M.metrics({'kind': 'video', 'ms': [], 'marks': {'videoEl': 1000, 'playerMount': 1050, 'btrAttach': 1300, 'rvfcFirstFrame': 2000}})
    assert mk['frameAfterVideoEl'] == 1000 and mk['frameAfterBiliMse'] == 950 and mk['mountIsBiliMse'] == 1, mk
    # Scrolled runs are their own kind; pressure states are split; compare refuses to flag across differing mixes.
    assert aggregate.kind_of({'kind': 'video', 'scroll': 3000}) == 'video-scroll3s' and aggregate.kind_of({'kind': 'video', 'scrollCommentsAt': 2500}) == 'video-scroll2.5s'
    assert aggregate.kind_of({'kind': 'video', 'scroll': None}) == 'video'
    mkrun = lambda ff, lv, lv2=None: {'kind': 'video', 'marks': {'rvfcFirstFrame': ff}, 'env': {'pressureLevel': lv}, **({'env2': {'pressureLevel': lv2}} if lv2 else {})}
    before = aggregate.summarize_runs([mkrun(2000, 1), mkrun(2100, 1), mkrun(3000, 2), mkrun(2050, 1, 2)])
    k = before['kinds']['video']
    assert k['pressure'] == {'normal': 2, 'elevated': 2} and k['byPressure']['normal']['metrics']['firstFrame']['p50'] == 2050, k['pressure']
    after = aggregate.summarize_runs([mkrun(1500, 1), mkrun(1600, 1), mkrun(1550, 1)])
    out = compare.compare(before, after)
    assert 'normal-pressure runs only' in out and 'better' in next(l for l in out.splitlines() if l.strip().startswith('firstFrame ')), out
    after2 = aggregate.summarize_runs([mkrun(1500, 2), mkrun(1600, 4)])
    out = compare.compare(aggregate.summarize_runs([mkrun(2000, 1), mkrun(2100, 1)]), after2)
    assert 'WARNING' in out and 'better' not in out and 'WORSE' not in out, out
    # A delay-frame run whose kernel was never held, or whose frame did not move, is not judged.
    dv = lambda ff, ext: dict(mkrun(ff, 1), variant='probe+delay-frame=500', variantState={'delayFrame': {'holds': [{'owner': 'page', 'appends': 2}] + ([{'owner': 'ext', 'appends': 2, 'heldAt': 1900}] if ext else [])}})
    base = aggregate.summarize_runs([mkrun(2000, 1), mkrun(2100, 1)])
    assert 'INVALID' in compare.compare(base, aggregate.summarize_runs([dv(2100, False), dv(2150, False)]))
    assert 'INVALID' in compare.compare(base, aggregate.summarize_runs([dv(2150, True), dv(2200, True)]))
    good = compare.compare(base, aggregate.summarize_runs([dv(2500, True), dv(2600, True)]))
    assert 'INVALID' not in good and 'valid' in good, good
    # History gate: a failed read is inconclusive and fails the gate; a refused prerender leaves it untested.
    pre = lambda changed, started: {'kind': 'prerender', 'prerender': {'outcome': 'discarded' if started else 'MemoryPressureOnTrigger', 'started': started,
                                                                        'history': {'changed': changed, 'prerenderStarted': started}}}
    rt = lambda *rs: aggregate.summarize_runs(list(rs))['kinds']['prerender']['rates']
    assert rt(pre(None, True))['historyGate'] == 'fail' and rt(pre(None, True))['historyInconclusive'] == 1
    assert rt(pre(False, False))['historyGate'] == 'untested' and rt(pre(False, True))['historyGate'] == 'pass' and rt(pre(True, True))['historyGate'] == 'fail'
    # Prerender outcomes say only what the record shows.
    rr = R.Runner.__new__(R.Runner)
    U = 'https://www.bilibili.com/video/BV1x/'
    lab = lambda st, href: rr.activation({'activationStart': 0, 'url': href or U, 'clickHref': href}, 'BV1x', st, U)['outcome']
    rdy = [{'status': 'Ready', 'url': U}]
    assert lab(rdy, U + '?spm_id_from=333') == 'url-mismatch' and lab(rdy, U) == 'ready-not-activated' and lab(rdy, None) == 'unknown'
    assert lab([], U) == 'not-triggered' and lab(rdy + [{'status': 'Failure', 'prerenderStatus': 'MemoryPressureAfterTriggered', 'url': U}], U) == 'MemoryPressureAfterTriggered'
    ok('mount anchors kept apart, scrolled runs as their own kind, pressure split and like-for-like compare, delay-frame validity, history gate, prerender outcome labels')

    runs = []
    for i, (fcp, frame) in enumerate([(1000, 2000), (1100, 2100), (1200, 2400)]):
        r = json.loads(json.dumps(run)); r['fcp'] = fcp; r['marks']['rvfcFirstFrame'] = frame; r['bfcache'] = {'hit': i != 1, 'reasons': [] if i != 1 else ['UnloadHandler']}
        runs.append(r)
    s = aggregate.summarize_runs(runs)
    st = s['kinds']['video']['metrics']['firstFrame']
    assert st['p50'] == 2100 and st['n'] == 3 and st['max'] == 2400, st
    assert s['kinds']['video']['rates']['bfcacheHitRate'] == 0.667 and s['kinds']['video']['rates']['bfcacheMissReasons'] == {'UnloadHandler': 1}
    s2 = json.loads(json.dumps(s)); s2['kinds']['video']['metrics']['firstFrame']['p50'] = 1800
    out = compare.compare(s, s2, base=s)
    row = next(l for l in out.splitlines() if l.strip().startswith('firstFrame '))
    assert '-300' in row and 'better' in row, row
    s2['kinds']['video']['metrics']['firstFrame']['p50'] = 2600
    assert 'WORSE' in next(l for l in compare.compare(s, s2).splitlines() if l.strip().startswith('firstFrame '))
    ok('aggregate p50/p90/rates and compare deltas (better/WORSE flags, baseline column)')

    tmp = tempfile.mkdtemp(prefix='btr-variant-')
    try:
        src = os.path.join(REPO, 'extension')
        meta = variant.build(src, os.path.join(tmp, 'v'), ['probe', 'delay-frame=500', 'hold-telemetry=3000', 'nocss'])
        man = json.load(open(os.path.join(tmp, 'v', 'manifest.json')))
        first = [cs['js'][0] for cs in man['content_scripts'][:4]]
        assert first == ['src/speed-probe.js', 'src/speed-delay-frame.js', 'src/speed-hold-telemetry.js', 'src/speed-nocss.js'], first
        assert not any(cs.get('css') for cs in man['content_scripts']), 'nocss keeps no css'
        assert all(cs.get('world') == 'MAIN' and cs['run_at'] == 'document_start' for cs in man['content_scripts'][:4])
        assert open(os.path.join(tmp, 'v', 'src', 'speed-delay-frame.js')).read().startswith('globalThis.__SPD_DELAY_FRAME_MS__ = 500;')
        assert meta['flags'] == ['probe', 'delay-frame=500', 'hold-telemetry=3000', 'nocss'] and os.path.exists(os.path.join(tmp, 'v', 'BTR_VARIANT.json'))
        assert not os.path.exists(os.path.join(tmp, 'v', 'tests')), 'tests are not copied'
        orig = json.load(open(os.path.join(src, 'manifest.json')))
        assert len(man['content_scripts']) == len(orig['content_scripts']) + 4 - sum(1 for cs in orig['content_scripts'] if not cs.get('js'))
        variant.build(src, os.path.join(tmp, 'w'), ['+src/page-hook.js@MAIN,start,https://www.bilibili.com/video/*'])
        man2 = json.load(open(os.path.join(tmp, 'w', 'manifest.json')))
        assert man2['content_scripts'][-1] == {'matches': ['https://www.bilibili.com/video/*'], 'js': ['src/page-hook.js'], 'run_at': 'document_start', 'world': 'MAIN'}
        pf = os.path.join(tmp, 'p.json')
        json.dump({'add': [{'matches': ['https://www.bilibili.com/*'], 'js': ['src/page-hook.js'], 'run_at': 'document_start', 'world': 'MAIN', 'position': 'first', 'after': 'first of all'}]}, open(pf, 'w'))
        variant.build(src, os.path.join(tmp, 'x'), [], [pf])
        man3 = json.load(open(os.path.join(tmp, 'x', 'manifest.json')))
        assert man3['content_scripts'][0]['js'] == ['src/page-hook.js'] and 'after' not in man3['content_scripts'][0] and 'position' not in man3['content_scripts'][0]
        assert variant.build(src, os.path.join(tmp, 'y'), ['noext'])['dir'] is None and not os.path.exists(os.path.join(tmp, 'y'))
        ok('variant builds: probe/delay-frame/hold-telemetry/nocss go first in MAIN at document_start; +file entries; C8 patches; noext')
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


def part_browser():
    b = Browser.launch()
    try:
        tab, log = load_fixture(b)
        r = tab.call("""() => { const s = document.getElementById('press').getBoundingClientRect(); return {x: s.left + s.width / 2, y: s.top + s.height / 2}; }""")
        tab.click(r['x'], r['y'])
        time.sleep(0.6)
        d = tab.eval(probes.COLLECT)
        mk = d['marks']
        assert mk.get('playerMount') is not None and mk.get('btrAttach') is None, mk
        assert mk.get('rvfcFirstFrame') is not None and mk['rvfcFirstFrame'] >= mk['playerMount'], mk
        assert mk.get('btrHydratedAttr') is not None and d['ms'][0]['ext'] is False and len(d['ms']) == 2, d['ms']
        ok('player mount (B站-created MediaSource with 2 SourceBuffers + video in .bpx-player-container) and rVFC first frame after it')
        pre, al = d['root']['pre'], d['root']['all']
        assert (pre['btr'], pre['style'], pre['vars'], pre['other']) == (4, 2, 2, 1), pre
        assert al['btr'] == 5 and d['root']['names']['data-btr-a'] == 2, d['root']
        ok('root writes: html attribute and custom-property writes counted before hydration (document_start observer)')
        cls = [e for e in d['cls'] if not e['input']]
        assert any(e['by'] == 'pushed' for e in cls) and any(e['by'] == 'bili' for e in cls), cls
        assert next(e for e in cls if e['by'] == 'pushed')['t'] < next(e for e in cls if e['by'] == 'bili')['t']
        assert not any('btr-head-fixture' in (x.get('pushed') or '') for e in cls for x in e['src']), cls
        assert next(x['pushed'] for e in cls if e['by'] == 'pushed' for x in e['src'] if x['pushed']) == 'div#btr-shift', cls
        ok('CLS attribution: shift pushed by an inserted btr node (blamed node logged) vs a B站 shift 50 ms after our <style> went into <head>')
        m = M.metrics({**d, 'kind': 'video', 'net': []})
        assert m['inp.inp'] >= 80 and m['inp.interactions'] >= 1, m.get('inp.inp')
        assert m['loaf.blocking'] >= 50 and m['cls.ours'] > 0 and m['cls.bili'] > 0, m
        ok('INP from a trusted CDP click (80 ms handler), LoAF of a 120 ms task')
        q = tab.eval('window.__spd.videoState()')
        assert q and q['buffered'] and q['buffered'][0][1] > 20 and q['q'] is not None, q
        tab.eval('window.__spd.frames.start(), 1'); time.sleep(0.5); fr = tab.eval('window.__spd.frames.stop()')
        assert len(fr) >= 10, fr
        ok('video state (buffered ranges, playback quality) and the rAF frame sampler')
        tab.close()
        # The 换一批 probe's own floor, on a grid swapped inside the click handler (the best an implementation can do):
        # press -> the paint of the next frame. The old double-rAF stamp measured 40-82 ms here.
        tab = b.new_window(width=1000, height=800); serve(tab, []); tab.send('Page.enable')
        tab.send('Page.addScriptToEvaluateOnNewDocument', {'source': open(os.path.join(HERE, 'instrument.js')).read()})
        tab.navigate('https://www.bilibili.com/?sync=1'); tab.wait_until(1200)
        rf = probes.refresh(tab, presses=4, gap=0.4)['presses']
        paints = [x['toPaint'] for x in rf]; fm = rf[-1]['frameMs']
        assert all(x is not None for x in paints) and fm, rf
        warm = sorted(paints[1:])  # the first press also pays for the first paint of twelve new covers
        assert warm[len(warm) // 2] <= fm + 8 and warm[-1] <= 2 * fm + 8, (paints, fm)
        # Cross-check against Chrome's own Event Timing of each click (start → next frame presented, 8 ms granularity).
        et = [e['d'] for e in tab.eval("(window.__spd.ev || []).filter(e => e.n === 'click')")]
        assert len(et) == len(paints) and all(abs(a - b) <= 12 for a, b in zip(paints, et)), (paints, et)
        ok(f'换一批 probe floor: synchronous swap -> painted {paints} ms (frame {fm} ms; Event Timing {et}), not two frames plus')
        tab.close()
    finally:
        b.close()


def part_variant():
    tmp = tempfile.mkdtemp(prefix='btr-variant-')
    try:
        out = os.path.join(tmp, 'ext')
        variant.build(os.path.join(REPO, 'extension'), out, ['probe', 'delay-frame=500', 'hold-telemetry=3000'])
        b = Browser.launch(ext_dir=out)
        try:
            time.sleep(1.5)
            sws = [t for t in b.send('Target.getTargets')['targetInfos'] if t['type'] == 'service_worker' and t['url'].startswith('chrome-extension://')]
            assert sws, 'variant extension loaded (service worker running)'
            tab, log = load_fixture(b, instrument=False)
            tab.wait_until(3200)
            fx = tab.eval('window.__fx')
            assert fx['appendCalls'] and fx['updateends'], fx
            held = fx['updateends'][0] - fx['appendCalls'][0]
            assert held >= 450, f'first append held {held} ms'
            df = tab.eval('globalThis.__spdDelayFrame')
            assert df and df['holdMs'] == 500 and df['holds'][0]['owner'] == 'page' and df['holds'][0]['releaseAt'] - df['holds'][0]['heldAt'] == 500, df
            ok(f'variant delay-frame=500: first MediaSource append completes {held} ms after it was made')
            ls = json.loads(tab.eval("localStorage.getItem('BTR.speedProbe')") or '[]')
            assert ls and ls[-1]['url'].startswith(URL) and ls[-1]['marks'].get('btrHydratedAttr') is not None and ls[-1]['marks'].get('playerMount') is not None, ls
            assert ls[-1]['prerenderingAtStart'] is False and 'activationStart' in ls[-1]
            ok('variant probe: milestones persisted to localStorage["BTR.speedProbe"] without DevTools instrumentation')
            assert fx['beaconRet'] is True, fx
            sent = [t for t, u in log if 'data.bilibili.com' in u]
            t_nav = next(t for t, u in log if u.startswith(URL))
            assert sent and (sent[0] - t_nav) * 1000 >= fx['hydAt'] - 100, (sent, fx['hydAt'])
            st = tab.eval('globalThis.__spdHoldTelemetry')
            assert st['held'] == 1 and st['released'] >= fx['hydAt'] - 5, st
            ok(f"variant hold-telemetry: data.bilibili.com beacon held until hydration ({st['released']} ms), sendBeacon returned true")
            q1, q2 = probes.quick(tab), probes.quick(tab)
            assert q1.get('openToPaint') is not None and q2.get('openToPaint') is not None, (q1, q2)
            ok(f"quick panel probe through the Alt+T command path: open→paint {q1['openToPaint']} / {q2['openToPaint']} ms, closed again in between")
            tab.close()
        finally:
            b.close()
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


# A stand-in for our MAIN-world files, for part_pipelines. kernel-fixture.js plays the kernel: it creates its own
# MediaSource 900 ms in and appends to it (after the page's own pipeline started at ~100 ms). It also adds an id-less
# document <style> with an html[data-btr-*] rule, as scene.js does, and calls the page's fetch through two wrappers:
# nav-gate.js (holds /log/ sends 200 ms, then replays them) and page-hook.js (synchronous pass-through, plus one
# request of its own). idm-downloader.js exposes a fetch the page calls back into (a kernel request made from a B站
# callback).
FAKE_EXT = {
    'src/nav-gate.js': """(() => { const prev = window.fetch; window.fetch = function (u, o) {
  if (String(u).includes('/log/')) return new Promise(r => setTimeout(() => r(prev.call(window, u, o)), 200));
  return prev.apply(this, arguments); }; })();""",
    'src/page-hook.js': """(() => { const prev = window.fetch; window.fetch = function (u, o) { return prev.apply(this, arguments); };
  setTimeout(() => prev('/x/player/playurl?cid=1').catch(() => {}), 50); })();""",
    'src/idm-downloader.js': """(() => { const f = window.fetch; window.__kdl = () => f('/seg/1.m4s').catch(() => {}); })();""",
    'src/kernel-fixture.js': """(() => {
  if (!location.pathname.startsWith('/video/')) return;
  const K = window.__kfx = {};
  const st = document.createElement('style'); st.textContent = 'html[data-btr-scene-x] #app{outline:1px solid red}';
  (document.head || document.documentElement).append(st);
  setTimeout(async () => {
    const v = document.createElement('video'); v.muted = true; document.body.append(v);
    const ms = new MediaSource(); v.src = URL.createObjectURL(ms);
    await new Promise(r => ms.addEventListener('sourceopen', r, {once: true}));
    const sb = ms.addSourceBuffer('video/mp4; codecs="avc1.42C01E"');
    const d = await fetch('/__fixture/video.mp4').then(r => r.arrayBuffer());
    sb.addEventListener('updateend', () => { K.updateendAt = performance.now(); }, {once: true});
    K.appendAt = performance.now(); sb.appendBuffer(d);
  }, 900);
})();""",
}
ATTR_PAGE = """<!doctype html><html><head><style>.bili-own{color:blue}</style></head><body><script>
function biliReport() { fetch('/api/x'); fetch('/log/web?a=1'); }
setTimeout(biliReport, 300);
setTimeout(function biliCallback() { window.__kdl && window.__kdl(); }, 400);
</script></body></html>"""


def part_pipelines():
    """delay-frame holds each MediaSource from its own first append (the kernel's included), nocss switches off an
    id-less <style> of ours, and requests are attributed by who started them, through real extension frames."""
    import http.server, threading, run as R
    tmp = tempfile.mkdtemp(prefix='btr-pipe-')
    try:
        src = os.path.join(tmp, 'src-ext'); os.makedirs(os.path.join(src, 'src'))
        for rel, code in FAKE_EXT.items(): open(os.path.join(src, rel), 'w').write(code)
        main = lambda js, m: {'matches': m, 'js': js, 'run_at': 'document_start', 'world': 'MAIN'}
        json.dump({'manifest_version': 3, 'name': 'fixture', 'version': '1.0', 'content_scripts': [
            main(['src/nav-gate.js', 'src/page-hook.js', 'src/idm-downloader.js'], ['http://127.0.0.1/*']),
            main(['src/kernel-fixture.js'], ['https://www.bilibili.com/video/*'])]}, open(os.path.join(src, 'manifest.json'), 'w'))
        ext = os.path.join(tmp, 'ext'); variant.build(src, ext, ['delay-frame=500', 'nocss'])
        b = Browser.launch(ext_dir=ext)
        try:
            time.sleep(1.5)
            tab, log = load_fixture(b, instrument=True)
            tab.wait_until(3500)
            fx, kx = tab.eval('window.__fx'), tab.eval('window.__kfx')
            d = tab.eval(probes.COLLECT)
            holds = d['variantState']['delayFrame']['holds']
            page = next(h for h in holds if h['owner'] == 'page'); kern = next(h for h in holds if h['owner'] == 'ext')
            assert fx['updateends'][0] - fx['appendCalls'][0] >= 450 and page['appends'] >= 2, (fx, holds)
            assert kern['heldAt'] >= 850 and kx['updateendAt'] - kx['appendAt'] >= 450, (kx, holds)
            assert [m['ext'] for m in d['ms']][:2] == [False, False] and d['ms'][2]['ext'] is True, d['ms']
            m = M.metrics({**d, 'kind': 'video', 'net': []})
            assert m['delay.extHeld'] == 1 and m['delay.holds'] == 2 and m['nocss.disabled'] >= 1, m
            media = tab.eval("[...document.querySelectorAll('style')].map(s => [s.id, s.media, s.textContent.slice(0, 20)])")
            assert any(md == 'not all' and 'data-btr-scene' in t for _, md, t in media) and any(i == 'btr-head-fixture' and md == 'not all' for i, md, _ in media), media
            ok(f"delay-frame per MediaSource: page's held from {page['heldAt']} ms, the kernel's from {kern['heldAt']} ms "
               f"({round(kx['updateendAt'] - kx['appendAt'])} ms); nocss switched off {m['nocss.disabled']} styles incl. an id-less html[data-btr-*] one")
            tab.close()

            class H(http.server.BaseHTTPRequestHandler):
                def log_message(self, *a): pass
                def do_GET(self):
                    body = ATTR_PAGE.encode() if self.path == '/' else b'{}'
                    self.send_response(200); self.send_header('Content-Type', 'text/html' if self.path == '/' else 'application/json')
                    self.send_header('Content-Length', str(len(body))); self.end_headers(); self.wfile.write(body)
            srv = http.server.ThreadingHTTPServer(('127.0.0.1', 0), H)
            threading.Thread(target=srv.serve_forever, daemon=True).start()
            try:
                tab = b.new_window(width=800, height=600); tab.send('Page.enable'); net = R.Net(tab)
                tab.navigate(f'http://127.0.0.1:{srv.server_port}/'); tab.wait_until(1500)
                rows = {r['url'].split('/', 3)[-1]: r for r in net.dump(tab.eval('performance.timeOrigin'))}
                got = {k: rows[k]['own'] for k in ('api/x', 'log/web?a=1', 'x/player/playurl?cid=1', 'seg/1.m4s')}
                assert got == {'api/x': False, 'log/web?a=1': False, 'x/player/playurl?cid=1': True, 'seg/1.m4s': True}, (got, {k: (r['nfr'], r['outer']) for k, r in rows.items()})
                assert rows['api/x']['nfr'] >= 2, 'full initiator stacks (Runtime enabled)'
                ok('attribution through real extension frames: B站 fetch via page-hook/nav-gate wrappers (sync and held) is B站\'s; page-hook\'s own and a kernel fetch from a B站 callback are ours')
                tab.close()
            finally:
                srv.shutdown()
        finally:
            b.close()
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


def part_runner():
    """run.py end to end against the fixtures: video (exit buffer, dropped frames, seek), home probes, click + Back."""
    import run as R
    out = tempfile.mkdtemp(prefix='btr-run-')
    a = R.parse(['--page', 'video', '--out', out, '--gap', '0', '--home-wait', '1.5', '--exit-at', '9', '--playback', 'controls', '--seek',
                 '--refresh', '2', '--scroll', '2', '--hover', '2', '--bfcache', '--bv', 'BV1speedtest0'])
    r = R.Runner(a)
    r.browser = Browser.launch()
    base_tab = r.new_tab
    def new_tab(*a, **kw):
        t = base_tab(*a, **kw); serve(t, []); return t
    r.new_tab = new_tab
    r.connect = lambda: None
    try:
        v = r.one('video', 0, 'BV1speedtest0')
        m = v['metrics']
        assert m.get('playerMount') and m.get('firstFrame') and m.get('btrHydrated') and m['root.pre.btr'] == 4, m
        assert v['exit']['atS'] == 9 and 'exit.aheadS' in m and m['play.frames'] > 50 and 'play.raf.p95' in m, (v.get('exit'), v.get('playback'))
        steps = {s['name']: s for s in v['probes']['seek']['steps']}
        assert steps['back'].get('toSeeked') is not None and steps['back']['inBuffer'] is True, steps
        assert len(v['perf']) >= 10 and m['cpu.w8s.style'] >= 0 and m['mem.jsHeapMB'] > 0 and v['renderer'].get('pid'), v['renderer']
        assert m['net.w8s.document.n'] >= 1 and v['env']['chrome'], m
        assert m['exit.bytesAtExit'] == 1 and v['exit']['video']['now'] >= 9000 and v['viewport'] == 'emulate' and v['vw'] == [1728, 1000] and v['focus'] is True, (v['exit'], v.get('vw'))
        ok('run.py video: mount/frame/hydration, root writes, exit buffer, dropped frames + rAF, seek steps, perf samples, renderer, env')
        r.a.trace, r.a.playback, r.a.seek, r.a.exit_at = True, 'none', False, 0
        t = r.one('video', 1, 'BV1speedtest0')
        r.a.trace = False
        assert t['trace'] and not t['trace'].get('error') and t['trace']['busy_ms'] > 0, t['trace']
        assert 'trace.style_ms' in t['metrics'] and 'trace.js_total_ms' in t['metrics'], t['trace']
        ok(f"run.py --trace: renderer found, style {t['trace']['style_ms']} ms, layout {t['trace']['layout_ms']} ms, JS {t['trace']['js_total_ms']} ms")
        h = r.one('home', 0, 'BV1speedtest0')
        p = h['probes']
        assert p['refresh']['presses'][0]['toPaint'] >= p['refresh']['presses'][0]['toChange'] >= 150, p['refresh']
        assert p['scroll']['skeletonMs'] > 0 and p['scroll']['durMs'] >= 1900, {k: v for k, v in p['scroll'].items() if k != 'frames'}
        assert h['metrics'].get('hydration') and h['metrics'].get('firstCard') and 'hover.hoverMax' in h['metrics'] and 'refresh.toPaint.p50' in h['metrics']
        ok('run.py home: 换一批 press→paint, fast-scroll skeleton time, hover event timing, homepage hydration/first card')
        c = r.one('click', 0, 'BV1speedtest0')
        assert c['click']['href'] == URL and c['url'].startswith(URL) and c['metrics'].get('firstFrame') and c['home']['metrics'].get('firstCard'), c.get('click')
        assert 'hit' in c['bfcache'] and isinstance(c['bfcache']['reasons'], list), c['bfcache']
        ok(f"run.py click: homepage card → video page, then Back (bfcache hit={c['bfcache']['hit']} reasons={c['bfcache']['reasons'][:3]})")
        s = aggregate.summarize(out)
        assert set(s['kinds']) == {'video', 'home', 'click'} and s['kinds']['click']['rates']['bfcacheHitRate'] in (0.0, 1.0)
        ok('run directory aggregates into summary.json')
    finally:
        r.browser.close(); shutil.rmtree(out, ignore_errors=True)


def part_prerender():
    """Prerender mode against a local fixture server (speculation rules need a real origin). Chrome may refuse on a
    machine under memory pressure; this test switches that one check off so the activation path is exercised. The
    loaded extension is a variant of an empty extension carrying only the localStorage probe, matched to the fixture
    origin: the activated page's milestones arrive without DevTools ever touching the prerender."""
    import http.server, threading, run as R
    media = {k: open(os.path.join(FIX, k + '.mp4'), 'rb').read() for k in ('video', 'audio')}
    page = PAGE.replace('https://data.bilibili.com/log/web?fixture=1', '/log/web?fixture=1')

    class H(http.server.BaseHTTPRequestHandler):
        def log_message(self, *a): pass
        def do_GET(self):
            body, ctype = (media['video' if 'video' in self.path else 'audio'], 'video/mp4') if '/__fixture/' in self.path else \
                ((page if '/video/' in self.path else HOME_PAGE).encode(), 'text/html; charset=utf-8')
            self.send_response(200); self.send_header('Content-Type', ctype); self.send_header('Content-Length', str(len(body))); self.end_headers(); self.wfile.write(body)
        def do_POST(self): self.send_response(204); self.end_headers()
    class H2(H):
        def do_GET(self):
            if self.path.startswith('/x/web-interface/history/'):  # logged out: the read fails, so the check must not pass
                body = b'{"code": -101, "message": "not logged in"}'
                self.send_response(200); self.send_header('Content-Type', 'application/json'); self.send_header('Content-Length', str(len(body))); self.end_headers(); self.wfile.write(body)
            else: super().do_GET()
    H = H2
    srv = http.server.ThreadingHTTPServer(('127.0.0.1', 0), H)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    base = f'http://127.0.0.1:{srv.server_port}/'
    R.HOME, R.VIDEO = base, base + 'video/{}/'
    hist0 = probes.HISTORY
    probes.HISTORY = probes.HISTORY.replace('https://api.bilibili.com/', base)
    tmp = tempfile.mkdtemp(prefix='btr-pre-')
    empty = os.path.join(tmp, 'empty'); os.makedirs(empty)
    json.dump({'manifest_version': 3, 'name': 'empty', 'version': '1.0', 'content_scripts': []}, open(os.path.join(empty, 'manifest.json'), 'w'))
    ext = os.path.join(tmp, 'ext'); variant.build(empty, ext, ['probe'])
    man = json.load(open(os.path.join(ext, 'manifest.json'))); man['content_scripts'][0]['matches'] = ['http://127.0.0.1/*']
    json.dump(man, open(os.path.join(ext, 'manifest.json'), 'w'))
    out = os.path.join(tmp, 'out')
    r = R.Runner(R.parse(['--page', 'prerender', '--out', out, '--home-wait', '1.5', '--after-activation', '3', '--hold-prerender', '1.5', '--ext-dir', ext, '--discard', '1',
                          '--refresh', '1', '--hover', '1', '--history-probe']))
    assert r.has_probe
    r.browser = Browser.launch(ext_dir=ext, extra_args=['--disable-features=Prerender2MemoryControls']); r.connect = lambda: None
    try:
        def attempt(i, want):
            # Chrome refuses under memory pressure even with its memory controls off (a host condition, reported as
            # such by the harness). Retry a few times so the path under test actually runs.
            for k in range(4):
                p = r.one('prerender', i, f'BV1pre{i}{k}')['prerender']
                if p['outcome'] != 'MemoryPressureOnTrigger': return p
                time.sleep(2)
            return p
        d = attempt(0, 'discarded')
        if d['outcome'] == 'MemoryPressureOnTrigger':
            ok('prerender mode: Chrome refused every attempt with MemoryPressureOnTrigger (host under memory pressure); outcome reported as such')
            return
        assert d['started'] and d['outcome'] == 'discarded' and d['statusAtPeek']['status'] == 'Ready', d
        assert d['homeDuring']['loaf'] is not None and d['homeDuring']['from'] is not None
        assert d['history']['changed'] is None and d['history']['codes'] == [-101, -101], d['history']
        assert d['vw'] and d['vw'][0] > 0 and d['focus'] is not None, d.get('vw')
        rec0 = json.load(open(next(f for f in sorted(__import__('glob').glob(os.path.join(out, 'runs', '*.json'))) if 'prerender-00' in f)))
        assert rec0['probes']['refresh']['presses'][0]['toPaint'] is not None and rec0['probes']['hover']['ev'] is not None, rec0['probes']
        assert rec0['viewport'] == 'window', rec0.get('viewport')  # no emulation to lose at the detach
        ok(f"prerender mode, discard: started while no DevTools session was attached, status replayed at the peek ({d['statusAtPeek']['status']}), then discarded; home probes ran on the page left open")
        p = attempt(1, 'activated')
        if p['outcome'] == 'MemoryPressureOnTrigger':
            assert p['activationStart'] == 0 and p['marks'] and p['marks'].get('btrHydratedAttr') is not None
            ok('prerender mode, activate: refused (memory pressure) → the click loaded the page normally; the build probe still reported its milestones')
            return
        assert p['outcome'] == 'activated' and p['activationStart'] > 0 and p['onVideo'], p
        assert p['clickToActivation'] is not None and 0 <= p['clickToActivation'] < 1000, p
        assert p['marks'] and p['marks'].get('prerenderingchange') is not None and p['marks'].get('btrHydratedAttr') is not None, p
        assert 'fcpAfterActivation' in p and p['fcpAfterActivation'] >= 0, p
        assert p['vw'] == p['vwAfter'] and p['clickHref'] == p['url'] and p['finalUrl'] == p['url'] and p['navName'] == p['url'], p
        ok(f"prerender mode, activate: activation {p['clickToActivation']} ms after the click, FCP +{p['fcpAfterActivation']} ms, milestones from the build's localStorage probe")
        s = aggregate.summarize(out)['kinds']['prerender']['rates']
        assert s['prerenderStarted'] >= 2 and s['prerenderHitRate'] > 0, s
        assert s['historyGate'] == 'fail' and s['historyInconclusive'] == 1, s
        ok(f"prerender rates: {s['prerenderAttempts']} attempts, {s['prerenderStarted']} started, hit rate {s['prerenderHitRate']} (activated / started and meant to be used)")
    finally:
        probes.HISTORY = hist0
        r.browser.close(); srv.shutdown(); shutil.rmtree(tmp, ignore_errors=True)


if __name__ == '__main__':
    which = sys.argv[1:] or ['pure', 'browser', 'variant', 'pipelines', 'runner', 'prerender']
    if 'pure' in which: part_pure()
    if 'browser' in which: part_browser()
    if 'variant' in which: part_variant()
    if 'pipelines' in which: part_pipelines()
    if 'runner' in which: part_runner()
    if 'prerender' in which: part_prerender()
    print('TOTAL', len(results))
