"""Chrome trace capture and analysis: main-thread cost per script (ours vs B站), style recalc and layout totals by
window, and GPU task time. Tracing perturbs the page (a few %), so traced runs are reported apart (`--trace`)."""
import base64, collections, json, re

CATS = ['devtools.timeline', 'v8.execute', 'disabled-by-default-devtools.timeline', 'disabled-by-default-devtools.timeline.frame',
        'loading', 'blink.user_timing', 'toplevel', '__metadata']


def start(browser):
    browser.send('Tracing.start', {'traceConfig': {'includedCategories': CATS, 'recordMode': 'recordContinuously'},
                                   'transferMode': 'ReturnAsStream', 'streamFormat': 'json'})


def stop(browser, timeout=60):
    browser.send('Tracing.end')
    done = browser.cdp.wait_event('Tracing.tracingComplete', timeout=timeout)
    if not done or not done.get('stream'): return None
    chunks = []
    while True:
        r = browser.send('IO.read', {'handle': done['stream'], 'size': 4 << 20}, timeout=60)
        d = r.get('data', '')
        chunks.append(base64.b64decode(d).decode('utf-8', 'replace') if r.get('base64Encoded') else d)
        if r.get('eof'): break
    browser.send('IO.close', {'handle': done['stream']})
    t = json.loads(''.join(chunks))
    return t['traceEvents'] if isinstance(t, dict) else t


def key_of(url):
    if not url: return '<no url>'
    m = re.match(r'^(https?|chrome-extension)://([^/]+)(/[^?#]*)?', url)
    if not m: return url[:50]
    host, path = m.group(2), m.group(3) or '/'
    base = path.rsplit('/', 1)[-1]
    if m.group(1) == 'chrome-extension': return 'EXT:' + base
    if 'hdslb' in host or 'bilibili' in host: return 'B:' + re.sub(r'[.-][0-9a-f]{6,}', '', base)
    return 'X:' + host


def analyse(evs, page_url, hyd_ms=None, upto_ms=8000):
    """evs: trace events. page_url: the navigated URL (finds the renderer). hyd_ms: hydration time in page ms."""
    if not evs: return {'error': 'empty trace'}
    path = re.sub(r'^https?://[^/]+', '', page_url).split('?')[0].rstrip('/')
    pid = None
    for e in evs:
        if e.get('name') in ('FrameCommittedInBrowser', 'TracingStartedInBrowser'):
            d = (e.get('args') or {}).get('data') or {}
            frames = d.get('frames') or ([d.get('frame')] if isinstance(d.get('frame'), dict) else [])
            for f in frames + [d]:
                if isinstance(f, dict) and path and path in (f.get('url') or '') and f.get('processId'):
                    pid = f['processId']
    if pid is None:
        c = collections.Counter(e['pid'] for e in evs if e.get('name') == 'navigationStart' and path in json.dumps(e.get('args', {})))
        if c: pid = c.most_common(1)[0][0]
    if pid is None: return {'error': 'renderer not found'}
    tid = next((e['tid'] for e in evs if e.get('ph') == 'M' and e.get('pid') == pid and e.get('name') == 'thread_name'
                and e['args'].get('name') == 'CrRendererMain'), None)
    navs = [e['ts'] for e in evs if e.get('pid') == pid and e.get('name') == 'navigationStart' and path in json.dumps(e.get('args', {}))]
    ts0 = max(navs) if navs else min(e['ts'] for e in evs if e.get('pid') == pid and e.get('ts'))
    rel = lambda ts: (ts - ts0) / 1000
    main = [e for e in evs if e.get('pid') == pid and e.get('tid') == tid and e.get('ph') == 'X' and -200 <= rel(e.get('ts', 0)) <= upto_ms]
    main.sort(key=lambda e: (e['ts'], -e.get('dur', 0)))
    busy = sum(e.get('dur', 0) for e in main if e['name'] in ('RunTask', 'ThreadControllerImpl::RunTask')) / 1000
    by_name = collections.Counter()
    win = collections.Counter()
    for e in main:
        n = e['name']
        if n in ('ParseHTML', 'Layout', 'UpdateLayoutTree', 'Paint', 'MajorGC', 'MinorGC', 'PrePaint', 'Layerize', 'ParseAuthorStyleSheet'):
            by_name[n] += e.get('dur', 0) / 1000
        if n in ('UpdateLayoutTree', 'Layout'):
            short = 'style' if n == 'UpdateLayoutTree' else 'layout'
            if hyd_ms is not None and rel(e['ts']) <= hyd_ms: win[f'preHyd.{short}_ms'] += e.get('dur', 0) / 1000
            win[f'w8s.{short}_ms'] += e.get('dur', 0) / 1000
    js = [e for e in main if e['name'] in ('EvaluateScript', 'FunctionCall', 'v8.evaluateModule', 'v8.compileModule')]
    kept, end = [], -1
    for e in js:  # outermost JS slices only, so nested calls are not counted twice
        if e['ts'] >= end: kept.append(e); end = e['ts'] + e.get('dur', 0)
    per = collections.defaultdict(lambda: {'ms': 0.0, 'n': 0, 'eval_ms': 0.0, 'first_ms': None})
    for e in kept:
        d = e.get('args', {}).get('data', {})
        k = key_of(d.get('url') or d.get('scriptName') or '')
        p = per[k]; p['ms'] += e.get('dur', 0) / 1000; p['n'] += 1
        if e['name'] == 'EvaluateScript': p['eval_ms'] += e.get('dur', 0) / 1000
        if p['first_ms'] is None: p['first_ms'] = round(rel(e['ts']))
    # GPU process: GPUTask slices inside the same window.
    gpu_pid = next((e['pid'] for e in evs if e.get('ph') == 'M' and e.get('name') == 'process_name' and (e.get('args') or {}).get('name') == 'GPU Process'), None)
    gpu = [e.get('dur', 0) / 1000 for e in evs if gpu_pid is not None and e.get('pid') == gpu_pid and e.get('name') == 'GPUTask'
           and e.get('ph') == 'X' and 0 <= rel(e.get('ts', 0)) <= upto_ms]
    ext = {k: v for k, v in per.items() if k.startswith('EXT:')}
    gpu_sorted = sorted(gpu)
    return {'pid': pid, 'busy_ms': round(busy), 'render_ms': {k: round(v) for k, v in by_name.items()},
            'style_ms': round(by_name['UpdateLayoutTree']), 'layout_ms': round(by_name['Layout']),
            'style_layout_by_window': {k: round(v) for k, v in win.items()},
            'js_total_ms': round(sum(v['ms'] for v in per.values())), 'ext_total_ms': round(sum(v['ms'] for v in ext.values())),
            'ext_eval_ms': round(sum(v['eval_ms'] for v in ext.values())),
            'gpu_ms': round(sum(gpu)) if gpu else None, 'gpu_p95': round(gpu_sorted[int(len(gpu_sorted) * .95)], 2) if gpu else None,
            'per_script': {k: {kk: (round(vv, 1) if isinstance(vv, float) else vv) for kk, vv in v.items()}
                           for k, v in sorted(per.items(), key=lambda kv: -kv[1]['ms'])[:40]}}
