"""Turn one raw run record (run.py output, or a 2026-12-10 baseline run) into flat metrics.

Every metric is a number (ms, bytes, counts) under a dotted name, so aggregate.py and compare.py can treat them alike.
Time origin is the document's navigation start (performance.timeOrigin); request times are relative to it.
"""
import re
from urllib.parse import urlparse

HYD_KEYS = {'video': 'vue2Hydrated', 'click': 'vue2Hydrated', 'seek': 'vue2Hydrated', 'home': 'vue3App'}


def pct(xs, p):
    xs = sorted(x for x in xs if x is not None)
    if not xs: return None
    k = (len(xs) - 1) * p / 100
    lo = int(k); hi = min(lo + 1, len(xs) - 1)
    return xs[lo] + (xs[hi] - xs[lo]) * (k - lo)


def page_family(kind):
    return 'home' if kind in ('home', 'refresh', 'scroll', 'quick', 'hover') else 'video'


def hydration(run):
    m = run.get('marks') or {}
    fam = page_family(run.get('kind') or run.get('mode') or 'video')
    if fam == 'home': return m.get('vue3App') or m.get('btrHydratedAttr')
    return m.get('vue2Hydrated') or m.get('btrHydratedAttr')


# Records of run.py before 2026-12-10 evening were taken without Runtime.enable: Chrome kept only the innermost
# initiator frame, so a B站 request passing through page-hook.js's fetch/XHR wrapper looked like ours. For them (no
# 'own' field) a request whose innermost extension file is a pass-through wrapper counts as ours only for the requests
# page-hook.js makes itself. The Playwright baseline had full stacks; the same rule leaves its attribution unchanged.
_LEGACY_PASS = {'nav-gate.js', 'page-hook.js', 'live-hook.js', 'replay-hook.js'}
_PAGE_HOOK_OWN = re.compile(r'/x/web-interface/view\?|/x/player/playurl\?|/pgc/player/web/v2/playurl\?')


def is_ours(r):
    if 'own' in r: return bool(r['own'])
    if not r.get('ext'): return False
    return r.get('extfile') not in _LEGACY_PASS or bool(_PAGE_HOOK_OWN.search(r.get('url', '')))


def req_class(r):
    u = r.get('url', ''); p = urlparse(u); host = p.hostname or ''; path = p.path
    t = r.get('type', '')
    if t == 'Document': return 'document'
    if ('.m4s' in path or 'bilivideo' in host or host.startswith('upos-') or 'mcdn' in host or 'szbdyd' in host) and t in ('Fetch', 'XHR', 'Media', 'Other', ''):
        return 'seg-ours' if is_ours(r) else 'seg-bili'
    if host in ('data.bilibili.com', 'cm.bilibili.com') or '/log/web' in path or ('log' in host and 'bilibili' in host): return 'telemetry'
    if 'click-interface' in path or 'heartbeat' in path or '/x/v2/history/report' in path or '/x/report/' in path: return 'report'
    if host.endswith('api.bilibili.com') or host in ('api.vc.bilibili.com', 'api.live.bilibili.com'): return 'api'
    if t == 'Image' or re.search(r'\.(png|jpe?g|webp|avif|gif|svg)(@|$)', path): return 'image'
    if t in ('Script', 'Stylesheet') or re.search(r'\.(js|css|mjs)$', path): return 'bundle'
    if t == 'Font': return 'font'
    if is_ours(r): return 'ours-other'
    return 'other'


def bytes_in(r, lo, hi):
    """Bytes of a request that arrived in [lo, hi] (ms from navigation start). Records with per-arrival chunks count
    what arrived in the window, finished or not; older records only have the total, counted at the request's start."""
    ch = r.get('chunks')
    if ch is not None:
        return sum(n for t, n in ch if lo <= t and (hi is None or t <= hi))
    s = r.get('start')
    if s is None or s < lo or (hi is not None and s > hi): return 0
    return r.get('bytes') or 0


def _win(reqs, upto, lo=-3000):
    """Requests STARTED in the window (.n, hosts) and bytes that ARRIVED in it (.kb)."""
    out = {}
    ours = {'n': 0, 'bytes': 0, 'hosts': set()}
    media_hosts = set()
    for r in reqs:
        s = r.get('start')
        started = s is not None and s >= lo and (upto is None or s <= upto)
        b = bytes_in(r, lo, upto)
        if not started and not b: continue
        c = req_class(r)
        a = out.setdefault(c, [0, 0]); a[0] += started; a[1] += b
        if is_ours(r):
            ours['n'] += started; ours['bytes'] += b
            host = urlparse(r.get('url', '')).hostname
            if started and host: ours['hosts'].add(host)
            if started and host and c == 'seg-ours': media_hosts.add(host)
    flat = {}
    for c, (n, b) in out.items(): flat[f'{c}.n'] = n; flat[f'{c}.kb'] = round(b / 1024)
    flat['all.n'] = sum(v[0] for v in out.values()); flat['all.kb'] = round(sum(v[1] for v in out.values()) / 1024)
    flat['ours.n'] = ours['n']; flat['ours.kb'] = round(ours['bytes'] / 1024); flat['ours.hosts'] = len(ours['hosts'])
    if 'seg-ours' in out: flat['seg-ours.hosts'] = len(media_hosts)  # the kernel's media hosts (WP-1's ≤ 3)
    return flat


def net_metrics(run):
    reqs = run.get('net') or []
    hyd = hydration(run)
    out = {}
    for name, upto in (('preHyd', hyd), ('w8s', 8000), ('visit', None)):
        if name == 'preHyd' and hyd is None: continue
        for k, v in _win(reqs, upto).items(): out[f'net.{name}.{k}'] = v
    # The first 500 ms of OUR media fetching (anchored at the kernel's first segment request, ~1.7 s after navigation
    # in the baseline):
    # how many requests/hosts the kernel opens at once, and what else is in flight then.
    ours = [r['start'] for r in reqs if req_class(r) == 'seg-ours' and r.get('start') is not None and r['start'] >= 0]
    if ours:
        t0 = min(ours); out['net.ours500.at'] = t0
        for k, v in _win(reqs, t0 + 500, lo=t0).items(): out[f'net.ours500.{k}'] = v
    # api.bilibili.com latency while the page loads (0-4 s) and over 8 s.
    for name, hi in (('0to4s', 4000), ('0to8s', 8000)):
        lat = [r['endrel'] - r['start'] for r in reqs if req_class(r) == 'api' and r.get('endrel') is not None
               and 0 <= r['start'] <= hi and 'api.bilibili.com' in r.get('url', '')]
        if lat:
            out[f'api.{name}.n'] = len(lat); out[f'api.{name}.p50'] = round(pct(lat, 50)); out[f'api.{name}.p90'] = round(pct(lat, 90))
            out[f'api.{name}.max'] = max(lat)
    # Late burst: API/telemetry/report requests that took >= 1 s and completed together (300 ms window).
    late = sorted(r['endrel'] for r in reqs if req_class(r) in ('api', 'telemetry', 'report') and r.get('endrel') is not None
                  and r.get('start') is not None and r['start'] >= 0 and r['endrel'] - r['start'] >= 1000)
    burst, j = 0, 0
    for i, e in enumerate(late):
        while late[j] < e - 300: j += 1
        burst = max(burst, i - j + 1)
    out['api.lateBurst'] = burst; out['api.lateBurst10'] = 1 if burst >= 10 else 0
    # Telemetry and report requests per visit (what nav-gate would hold in a prerender).
    tel = {}
    for r in reqs:
        c = req_class(r)
        if c in ('telemetry', 'report'):
            k = re.sub(r'^https?://', '', r.get('url', '')).split('?')[0]
            k = re.sub(r'/\d+$', '', k)[:70]
            tel[k] = tel.get(k, 0) + 1
    run.setdefault('_telemetry_paths', tel)
    return out


def loaf_key(src, typ='', inv=''):
    if not src: return '<' + (typ or '?') + ':' + (inv or '')[:30] + '>'
    m = re.match(r'^(https?|chrome-extension)://([^/]+)(/[^?#]*)?', src)
    if not m: return src[:60]
    host, path = m.group(2), m.group(3) or '/'
    base = path.rsplit('/', 1)[-1]
    if m.group(1) == 'chrome-extension': return 'EXT:' + base
    if 'hdslb' in host or 'bilibili' in host: return host + '/' + re.sub(r'[.-][0-9a-f]{6,}', '', base)
    return host + '/' + base[:40]


def loaf_metrics(loaf, lo=-1e9, hi=8000, prefix='loaf'):
    files = {}; block = 0; frames = 0
    for f in loaf or []:
        if f['start'] < lo or f['start'] > hi: continue
        frames += 1; block += f['block']
        sd = sum(s['dur'] for s in f['scripts']) or 1
        for s in f['scripts']:
            k = loaf_key(s.get('src'), s.get('type'), s.get('inv'))
            a = files.setdefault(k, {'dur': 0, 'block': 0.0, 'forced': 0})
            a['dur'] += s['dur']; a['forced'] += s.get('forced') or 0; a['block'] += f['block'] * s['dur'] / sd
    ours = {k: v for k, v in files.items() if k.startswith('EXT:')}
    out = {f'{prefix}.frames': frames, f'{prefix}.blocking': block,
           f'{prefix}.ours.ms': sum(v['dur'] for v in ours.values()), f'{prefix}.ours.forced': sum(v['forced'] for v in ours.values()),
           f'{prefix}.all.forced': sum(v['forced'] for v in files.values())}
    for k, v in files.items():
        if v['dur'] >= 5: out[f'{prefix}.script.{k}'] = v['dur']
    return out


def cls_metrics(run):
    fcp = run.get('fcp'); hyd = hydration(run)
    tot = ours = ours_fcp = ours_hyd = b = 0.0
    for e in run.get('cls') or []:
        if e.get('input'): continue
        v = e['v']; mine = e.get('by') in ('ours', 'pushed') or any(s.get('ours') for s in e.get('src') or [])
        tot += v
        if mine:
            ours += v
            if fcp is not None and e['t'] >= fcp: ours_fcp += v
            if hyd is not None and e['t'] >= hyd: ours_hyd += v
        else: b += v
    if run.get('cls') is None: return {}
    return {'cls.total': round(tot, 4), 'cls.ours': round(ours, 4), 'cls.bili': round(b, 4), 'cls.oursAfterFcp': round(ours_fcp, 4),
            'cls.oursAfterHyd': round(ours_hyd, 4)}


def event_metrics(ev, prefix='inp', lo=-1e9, hi=1e12):
    if ev is None: return {}
    by = {}; hover = 0
    for e in ev:
        if not (lo <= e['t'] <= hi): continue
        if e['id']: by[e['id']] = max(by.get(e['id'], 0), e['d'])
        if e['n'] in ('pointerover', 'pointerenter', 'mouseover', 'mouseenter', 'pointermove', 'mousemove'): hover = max(hover, e['d'])
    out = {f'{prefix}.interactions': len(by), f'{prefix}.hoverMax': hover}
    if by: out[f'{prefix}.inp'] = max(by.values())
    return out


def perf_at(samples, t):
    best = None
    for s in samples or []:
        m = s.get('m', {})
        if 'Timestamp' not in m or 'NavigationStart' not in m: continue
        rel = (m['Timestamp'] - m['NavigationStart']) * 1000
        if rel <= t: best = m
    return best


def perf_metrics(run):
    out = {}
    samples = run.get('perf') or []
    hyd = hydration(run)
    for name, t in (('preHyd', hyd), ('w8s', 8000), ('end', 1e12)):
        if t is None: continue
        m = perf_at(samples, t)
        if not m: continue
        for k, short in (('RecalcStyleDuration', 'style'), ('LayoutDuration', 'layout'), ('ScriptDuration', 'script'), ('TaskDuration', 'task')):
            if k in m: out[f'cpu.{name}.{short}'] = round(m[k] * 1000)
        for k, short in (('RecalcStyleCount', 'styleN'), ('LayoutCount', 'layoutN')):
            if k in m: out[f'cpu.{name}.{short}'] = m[k]
    last = perf_at(samples, 1e12)
    if last:
        if 'JSHeapUsedSize' in last: out['mem.jsHeapMB'] = round(last['JSHeapUsedSize'] / 2 ** 20, 1)
        if 'Nodes' in last: out['mem.nodes'] = last['Nodes']
    return out


def video_metrics(run):
    out = {}
    v = (run.get('exit') or {}).get('video')
    if v:
        t = v['t']; ahead = 0.0; covered = 0.0
        for s, e in v.get('buffered') or []:
            covered += e - s
            if s - 0.3 <= t <= e: ahead = e - t
        out['exit.atS'] = run['exit'].get('atS'); out['exit.aheadS'] = round(ahead, 1); out['exit.playedS'] = t
        # Segment bytes that had arrived when the buffer was read (the run goes on after that: playback, seek probes).
        # Records without per-arrival bytes or without the read time fall back to every segment byte of the run.
        at = v.get('now')
        reqs = run.get('net') or []
        exact = at is not None and all('chunks' in r for r in reqs)
        seg = sum(bytes_in(r, -1e9, at if exact else None) if exact else (r.get('bytes') or 0) for r in reqs if req_class(r) in ('seg-ours', 'seg-bili'))
        out['exit.segMB'] = round(seg / 1e6, 1)
        out['exit.bytesAtExit'] = 1 if exact else 0
        # Bytes for media beyond the playhead, assuming the downloaded bytes cover the buffered span (first buffered
        # start → last buffered end; a resumed video starts mid-stream) at an even rate. Bytes the kernel holds in JS
        # but has not appended make this an under-estimate of the waste.
        b = v.get('buffered') or []
        span = (b[-1][1] - b[0][0]) if b else 0
        if span <= 0: span = t + ahead
        if span > 0: out['exit.beyondMB'] = round(seg * ahead / span / 1e6, 1)
    pb = run.get('playback')
    if pb and pb.get('q0') and pb.get('q1'):
        d = pb['q1']['dropped'] - pb['q0']['dropped']; n = pb['q1']['total'] - pb['q0']['total']
        out['play.dropped'] = d; out['play.frames'] = n; out['play.droppedPct'] = round(100 * d / n, 2) if n else None
        fr = pb.get('frames') or []
        if fr:
            out['play.raf.p50'] = pct(fr, 50); out['play.raf.p95'] = pct(fr, 95); out['play.raf.over50'] = sum(1 for x in fr if x > 50)
    return out


def probe_metrics(run):
    out = {}
    p = run.get('probes') or {}
    q = p.get('quick')
    if q and q.get('openToPaint') is not None:
        out['quick.openToPaint'] = q['openToPaint']; out['quick.openToDom'] = q.get('openToDom')
        if q.get('frameMs'): out['quick.frameMs'] = q['frameMs']
    rf = p.get('refresh')
    if rf and rf.get('presses'):
        ok = [x for x in rf['presses'] if x.get('toPaint') is not None]
        for i, x in enumerate(ok[:4]): out[f'refresh.press{i + 1}.toPaint'] = x['toPaint']
        if ok:
            out['refresh.toPaint.p50'] = pct([x['toPaint'] for x in ok], 50)
            if len(ok) > 1: out['refresh.warm.toPaint.p50'] = pct([x['toPaint'] for x in ok[1:]], 50)
            out['refresh.toIdle.p50'] = pct([x.get('toIdle') for x in ok], 50)
            fm = [x.get('frameMs') for x in ok if x.get('frameMs')]
            if fm: out['refresh.frameMs'] = pct(fm, 50)
    sc = p.get('scroll')
    if sc and sc.get('durMs'):
        out['scroll.skeletonMs'] = sc['skeletonMs']; out['scroll.skeletonLongest'] = sc['longest']
        fr = sc.get('frames') or []
        if fr: out['scroll.raf.p50'] = pct(fr, 50); out['scroll.raf.p95'] = pct(fr, 95); out['scroll.raf.over50'] = sum(1 for x in fr if x > 50)
        out.update({k.replace('loaf.', 'scroll.loaf.'): v for k, v in loaf_metrics(sc.get('loaf'), prefix='loaf').items() if not k.startswith('loaf.script.')})
    sk = p.get('seek')
    if sk:
        for st in sk.get('steps') or []:
            for k in ('toSeeked', 'toFrame', 'waitingMs'):
                if st.get(k) is not None: out[f"seek.{st['name']}.{k}"] = st[k]
    hv = p.get('hover')
    if hv: out.update(event_metrics(hv.get('ev'), prefix='hover'))
    return out


def env_metrics(run):
    e = run.get('env') or {}
    out = {}
    if e.get('pressureLevel') is not None: out['env.pressureLevel'] = e['pressureLevel']
    if e.get('freePct') is not None: out['env.freePct'] = e['freePct']
    if e.get('otherTabs') is not None: out['env.otherTabs'] = e['otherTabs']
    r = run.get('renderer') or {}
    if r.get('rssMB') is not None: out['mem.rendererRssMB'] = r['rssMB']
    return out


def metrics(run):
    """Flat {name: number} for one run (any kind, any harness version)."""
    m = run.get('marks') or {}
    nav = run.get('nav') or {}
    kind = run.get('kind') or ('video' if run.get('mode') == 'direct' else run.get('mode')) or 'video'
    run['kind'] = kind
    out = {}
    act = nav.get('activationStart') or 0
    lcp = [e[0] for e in run.get('lcp') or [] if e[0] <= 8000]
    rows = {
        'responseStart': nav.get('responseStart'), 'fcp': run.get('fcp'), 'lcp': max(lcp) if lcp else None,
        'dcl': nav.get('dcl') or m.get('dcl'), 'load': nav.get('load') or m.get('load'),
        'playerMount': m.get('playerMount'), 'btrAttach': m.get('btrAttach'),
        'firstFrame': m.get('rvfcFirstFrame'), 'videoRS2': m.get('videoRS2'),
        'hydration': hydration(run), 'btrHydrated': m.get('btrHydratedAttr'),
        'btrTabs': m.get('btrTabs'), 'searchInput': m.get('searchInput'), 'biliComments': m.get('biliComments'),
        'commentThread': m.get('commentThread') or (run.get('marks10') or {}).get('commentThread'),
        'firstCard': m.get('firstCardVisible'), 'btrHomeUi': m.get('btrHomeUi'), 'btrSlate': m.get('btrSlate'),
    }
    for k, v in rows.items():
        if v is not None: out[k] = v
    if m.get('playerVideo') is not None: out['playerVideo'] = m['playerVideo']
    # Two anchors, never mixed. frameAfterVideoEl: from B站's <video> appearing in its player container (what the
    # kernel's findContainer waits for); defined in every run, whoever attaches first. frameAfterBiliMse: from B站's
    # own MediaSource getting both SourceBuffers, only in runs where that happened before our kernel attached
    # (mountIsBiliMse = 1); when the kernel attaches first B站 may never create one, or create it later.
    # Records taken before the playerVideo mark existed carry videoEl (the first <video> anywhere): on B站's video page
    # that is the same element at the same moment (equal in every record that has both).
    ff, pm, att = rows['firstFrame'], rows['playerMount'], rows['btrAttach']
    vel = m.get('playerVideo') if 'playerVideo' in m else m.get('videoEl')
    bili_first = pm is not None and (att is None or pm <= att)
    if ff is not None and vel is not None: out['frameAfterVideoEl'] = ff - vel
    # Only records that watched addSourceBuffer (`ms`) can tell; the Playwright baseline could not.
    if run.get('ms') is not None and (vel is not None or pm is not None): out['mountIsBiliMse'] = 1 if bili_first else 0
    if ff is not None and bili_first: out['frameAfterBiliMse'] = ff - pm
    if pm is not None and not bili_first: out.pop('playerMount', None); out['playerMountAfterAttach'] = pm
    # Variant shims report what they did (run.py COLLECT → variantState): a causal run is judged only if they acted.
    vs = run.get('variantState') or {}
    df = vs.get('delayFrame')
    if df:
        holds = df.get('holds') or []
        out['delay.holds'] = len(holds); out['delay.heldAppends'] = sum(h.get('appends', 0) for h in holds)
        ext = [h for h in holds if h.get('owner') == 'ext']
        out['delay.extHeld'] = 1 if ext else 0
        if ext: out['delay.extHeldAt'] = ext[0].get('heldAt')
    if vs.get('noCss') is not None: out['nocss.disabled'] = vs['noCss']
    ht = vs.get('holdTelemetry')
    if ht: out['holdtel.held'] = ht.get('held', 0)
    if rows['firstFrame'] is not None and rows['btrAttach'] is not None: out['frameAfterAttach'] = rows['firstFrame'] - rows['btrAttach']
    if rows['hydration'] is not None and rows['firstFrame'] is not None: out['hydAfterFrame'] = rows['hydration'] - rows['firstFrame']
    if act: out['activationStart'] = act
    root = run.get('root')
    if root:
        pre = root.get('pre', {})
        out['root.pre.btr'] = pre.get('btr', 0); out['root.pre.style'] = pre.get('style', 0); out['root.pre.vars'] = pre.get('vars', 0)
        out['root.pre.other'] = pre.get('other', 0); out['root.pre.tasks'] = pre.get('tasks', 0)
        out['root.pre.writes'] = pre.get('btr', 0) + pre.get('style', 0)
        a = root.get('all', {}); out['root.all.writes'] = a.get('btr', 0) + a.get('style', 0)
    out.update(loaf_metrics(run.get('loaf'), hi=8000))
    out.update(cls_metrics(run))
    out.update(event_metrics(run.get('ev')))
    out.update(net_metrics(run))
    out.update(perf_metrics(run))
    out.update(video_metrics(run))
    out.update(probe_metrics(run))
    out.update(env_metrics(run))
    bf = run.get('bfcache')
    if bf: out['bfcache.hit'] = 1 if bf.get('hit') else 0
    pr = run.get('prerender')
    if pr:
        out['prerender.activated'] = 1 if pr.get('outcome') == 'activated' else 0
        out['prerender.started'] = 1 if pr.get('started') else 0
        for k in ('clickToActivation', 'fcpAfterActivation', 'lcpAfterActivation', 'frameAfterActivation', 'hydAfterActivation'):
            if pr.get(k) is not None: out[f'prerender.{k}'] = pr[k]
        hl = pr.get('homeDuring') or {}
        if hl.get('loaf') is not None:
            lo = hl.get('from') if hl.get('from') is not None else -1e9
            hi = hl.get('to') if hl.get('to') is not None else 1e12
            out.update(loaf_metrics(hl['loaf'], lo=lo, hi=hi, prefix='prerender.homeLoaf'))
            out.update(event_metrics(hl.get('ev'), prefix='prerender.home', lo=lo, hi=hi))
    tr = run.get('trace')
    if tr and not tr.get('error'):
        for k in ('style_ms', 'layout_ms', 'js_total_ms', 'ext_total_ms', 'gpu_ms', 'gpu_p95'):
            if tr.get(k) is not None: out[f'trace.{k}'] = tr[k]
        for k, v in (tr.get('style_layout_by_window') or {}).items(): out[f'trace.{k}'] = v
        for k, v in (tr.get('per_script') or {}).items():
            if k.startswith('EXT:') and v.get('ms', 0) >= 2: out[f'trace.script.{k}'] = v['ms']
    return {k: v for k, v in out.items() if isinstance(v, (int, float)) and not isinstance(v, bool)}
