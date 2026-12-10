#!/usr/bin/env python3
"""Aggregate a run directory into summary.json: per page kind, every metric's n / p50 / p90 / min / max, plus the
rates that only make sense over many runs (bfcache hit rate, prerender outcomes and hit rate, late-burst runs).

    python3 scripts/speed/aggregate.py scripts/speed/out/<dir>
"""
import collections, datetime, glob, json, os, sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import metrics as M  # noqa: E402

# Printed first, in this order; everything else follows alphabetically with --all.
KEY = ['responseStart', 'fcp', 'lcp', 'dcl', 'playerVideo', 'playerMount', 'mountIsBiliMse', 'btrAttach', 'firstFrame', 'videoRS2', 'frameAfterVideoEl', 'frameAfterBiliMse', 'hydration',
       'hydAfterFrame', 'btrHydrated', 'btrTabs', 'biliComments', 'commentThread', 'searchInput', 'firstCard', 'btrHomeUi',
       'cls.total', 'cls.ours', 'cls.oursAfterFcp', 'inp.inp', 'loaf.blocking', 'loaf.all.forced',
       'root.pre.writes', 'root.pre.btr', 'root.pre.vars', 'root.pre.tasks',
       'cpu.preHyd.style', 'cpu.preHyd.layout', 'cpu.w8s.style', 'cpu.w8s.layout', 'cpu.w8s.script',
       'net.ours500.at', 'net.ours500.seg-ours.n', 'net.ours500.seg-ours.hosts', 'net.ours500.ours.n', 'net.ours500.ours.hosts', 'net.ours500.all.n', 'net.preHyd.seg-ours.kb', 'net.w8s.seg-ours.kb', 'net.visit.all.n', 'net.visit.ours.n',
       'net.w8s.api.n', 'net.w8s.telemetry.n', 'api.0to4s.p50', 'api.0to4s.p90', 'api.lateBurst',
       'exit.aheadS', 'exit.beyondMB', 'play.droppedPct', 'play.raf.p95', 'mem.jsHeapMB', 'mem.rendererRssMB',
       'quick.openToPaint', 'refresh.toPaint.p50', 'refresh.warm.toPaint.p50', 'scroll.skeletonMs', 'scroll.raf.p95',
       'seek.back.toFrame', 'seek.skip.toFrame', 'seek.far.toFrame', 'hover.hoverMax', 'bfcache.hit',
       'prerender.activated', 'prerender.started', 'prerender.clickToActivation', 'prerender.fcpAfterActivation', 'prerender.frameAfterActivation',
       'prerender.homeLoaf.blocking', 'trace.style_ms', 'trace.layout_ms', 'trace.ext_total_ms', 'trace.gpu_p95',
       'delay.extHeld', 'delay.heldAppends', 'nocss.disabled']


def pressure_of(r):
    """'normal' or 'elevated' (macOS warn/critical at the start or the end of the run), None when not recorded (the
    Playwright baseline). Chrome prerenders, discards and caches differently under pressure: the plan reports both
    states separately, so summaries keep a split and compare.py compares like with like."""
    lv = [x for x in ((r.get('env') or {}).get('pressureLevel'), (r.get('env2') or {}).get('pressureLevel')) if x is not None]
    if not lv: return None
    return 'elevated' if max(lv) > 1 else 'normal'


def stat(xs):
    xs = [x for x in xs if x is not None]
    if not xs: return None
    r = lambda v: round(v, 4) if isinstance(v, float) and abs(v) < 10 else round(v)
    return {'n': len(xs), 'p50': r(M.pct(xs, 50)), 'p90': r(M.pct(xs, 90)), 'min': r(min(xs)), 'max': r(max(xs))}


def kind_of(r):
    """Page kind; a run that scrolled to the comments at S s (run.py --scroll-comments-at, or the baseline's `scroll`)
    is its own kind, `<kind>-scrollSs`: the scroll loads B站's replies and changes everything after it."""
    k = r.get('kind', 'video')
    at = r.get('scrollCommentsAt') or (r.get('scroll') if isinstance(r.get('scroll'), (int, float)) else None)
    return f'{k}-scroll{at / 1000:g}s' if at else k


def summarize_runs(runs, meta=None):
    by = collections.defaultdict(list)
    # The homepage a click run started from counts as a homepage run (the baseline measured the homepage this way).
    runs = list(runs) + [dict(r['home'], kind='home', fromClick=True, env=r.get('env')) for r in runs if isinstance(r.get('home'), dict) and r['home'].get('metrics')]
    for r in runs:
        if 'marks' in r or 'metrics' not in r: r['metrics'] = M.metrics(r)  # from the raw record, so metric fixes apply to old runs
        by[kind_of(r)].append(r)
    kinds = {}
    for kind, rs in by.items():
        names = sorted({k for r in rs for k in r['metrics']})
        k = {'n': len(rs), 'metrics': {n: stat([r['metrics'].get(n) for r in rs]) for n in names}}
        split = collections.defaultdict(list)
        for r in rs: split[pressure_of(r)].append(r)
        k['pressure'] = {str(p): len(v) for p, v in split.items()}
        if any(p for p in split):
            k['byPressure'] = {p: {'n': len(v), 'metrics': {n: stat([r['metrics'].get(n) for r in v]) for n in names}} for p, v in split.items() if p}
        rates = {}
        bf = [r['bfcache'] for r in rs if r.get('bfcache')]
        if bf:
            rates['bfcacheHitRate'] = round(sum(1 for x in bf if x.get('hit')) / len(bf), 3)
            rates['bfcacheMissReasons'] = dict(collections.Counter(x for b in bf if not b.get('hit') for x in b.get('reasons') or []))
        pr = [r['prerender'] for r in rs if r.get('prerender')]
        if pr:
            oc = collections.Counter(p.get('outcome') for p in pr)
            # Hit rate = activated / prerenders that started and were meant to be used (discards are excluded).
            meant = [p for p in pr if p.get('started') and p.get('outcome') != 'discarded']
            rates['prerenderOutcomes'] = dict(oc)
            rates['prerenderStarted'] = sum(1 for p in pr if p.get('started'))
            rates['prerenderHitRate'] = round(sum(1 for p in meant if p.get('outcome') == 'activated') / len(meant), 3) if meant else 0.0
            rates['prerenderAttempts'] = len(pr)
            hist = [p['history'] for p in pr if p.get('history')]
            if hist:
                rates['historyChecks'] = len(hist)
                rates['historyChangedByDiscarded'] = sum(1 for h in hist if h.get('changed'))
                rates['historyInconclusive'] = sum(1 for h in hist if h.get('changed') is None)
                started = [h for h in hist if h.get('prerenderStarted')]
                # The safety gate before prerender (1b): every check conclusive, none changed, and at least one
                # around a prerender that actually started (a refused attempt proves nothing).
                rates['historyGate'] = ('fail' if rates['historyChangedByDiscarded'] or rates['historyInconclusive'] else
                                        'pass' if started else 'untested')
        mb = [r['metrics']['mountIsBiliMse'] for r in rs if 'mountIsBiliMse' in r['metrics']]
        if mb: rates['mountIsBiliMseRate'] = f'{sum(mb)}/{len(mb)}'
        lb = [r['metrics'].get('api.lateBurst10') for r in rs if 'api.lateBurst10' in r['metrics']]
        if lb: rates['runsWithLateBurst10'] = f'{sum(lb)}/{len(lb)}'
        envs = [r.get('env') or {} for r in rs]
        rates['pressureLevels'] = dict(collections.Counter(str(e.get('pressureLevel')) for e in envs))
        rates['chrome'] = sorted({str(e.get('chrome')) for e in envs})
        rates['variants'] = sorted({str(r.get('variant')) for r in rs})
        tel = collections.Counter()
        for r in rs:
            for p, c in (r.get('_telemetry_paths') or {}).items(): tel[p] += c
        if tel: rates['telemetryPerRun'] = {p: round(c / len(rs), 1) for p, c in tel.most_common(12)}
        k['rates'] = rates
        kinds[kind] = k
    return {'meta': {'created': datetime.datetime.now().isoformat(timespec='seconds'), **(meta or {})}, 'kinds': kinds}


def load_runs(d):
    out = []
    for f in sorted(glob.glob(os.path.join(d, 'runs', '*.json'))):
        with open(f) as fh: out.append(json.load(fh))
    return out


def summarize(d):
    s = summarize_runs(load_runs(d), {'dir': os.path.abspath(d)})
    with open(os.path.join(d, 'summary.json'), 'w') as f: json.dump(s, f, ensure_ascii=False, indent=1)
    return s


def table(s, all_metrics=False):
    lines = []
    for kind, k in s['kinds'].items():
        lines.append(f'== {kind}  n={k["n"]}  {json.dumps(k.get("rates", {}), ensure_ascii=False)[:400]}')
        names = [n for n in KEY if n in k['metrics']] + (sorted(n for n in k['metrics'] if n not in KEY) if all_metrics else [])
        for n in names:
            st = k['metrics'][n]
            if st: lines.append(f'  {n:34s} p50 {st["p50"]!s:>9}  p90 {st["p90"]!s:>9}  n {st["n"]}')
    return '\n'.join(lines)


if __name__ == '__main__':
    d = sys.argv[1]
    print(table(summarize(d), '--all' in sys.argv))
