#!/usr/bin/env python3
"""Rebuild the measured part of baseline.json from the raw 2026-12-10 baseline runs (the Playwright harness that
preceded run.py). Run records of that harness carry the same marks/net/loaf/lcp fields, minus the probes added
later (player mount, rVFC, CLS, root writes, memory); metrics.py reads both.

    python3 scripts/speed/seed_baseline.py <raw speed dir with runs/ and trace_summary.json>

Only `meta.source`, `kinds` and `trace` are rewritten; `causal`, `targets`, `budgets` and `notes` are kept.
"""
import glob, json, os, re, sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import aggregate  # noqa: E402


def main(src):
    runs = []
    for f in sorted(glob.glob(os.path.join(src, 'runs', '*.json'))):
        name = os.path.basename(f)
        r = json.load(open(f))
        if name.startswith('trace_') or 'marks' not in r: continue
        if name.startswith('home_before_'): r['kind'] = 'home'
        else:
            m = re.match(r'(BV\w+)_(direct|click)_\d+\.json', name)
            if not m: continue
            r['kind'] = 'video' if m.group(2) == 'direct' else 'click'
        r.pop('metrics', None)
        runs.append(r)
    # Direct run 2 of each video scrolled to the comments at 3 s: those six are kind `video-scroll3s` (aggregate.kind_of),
    # so `video` holds the twelve unscrolled loads that run.py reproduces. `video-plan18` keeps all eighteen: the
    # plan's own medians (baseline.md) were taken over them; read it for the numbers before 3 s only.
    plan18 = [dict(json.loads(json.dumps(r)), kind='video-plan18', scroll=None) for r in runs if r['kind'] == 'video']
    s = aggregate.summarize_runs(runs + plan18, {'dir': os.path.abspath(src)})
    path = os.path.join(HERE, 'baseline.json')
    base = json.load(open(path)) if os.path.exists(path) else {}
    base.setdefault('meta', {})['source'] = {'dir': os.path.abspath(src), 'runs': len(runs), 'harness': 'Playwright 1.65.3 over CDP (pre-run.py)'}
    base['kinds'] = s['kinds']
    tr = os.path.join(src, 'trace_summary.json')
    if os.path.exists(tr):
        t = json.load(open(tr))
        base['trace'] = {k: {'busy_ms': v.get('busy_ms'), 'js_total_ms': v.get('js_total_ms'), 'ext_total_ms': v.get('ext_total_ms'),
                             'style_ms': (v.get('render_ms') or {}).get('UpdateLayoutTree'), 'layout_ms': (v.get('render_ms') or {}).get('Layout'),
                             'ext_scripts': {kk: vv['ms'] for kk, vv in (v.get('per_script') or {}).items() if kk.startswith('EXT:') and vv['ms'] >= 2}}
                         for k, v in t.items()}
    with open(path, 'w') as f: json.dump(base, f, ensure_ascii=False, indent=1)
    print(aggregate.table(s))


if __name__ == '__main__':
    main(sys.argv[1] if len(sys.argv) > 1 else '/private/tmp/claude-501/s/861062787220/scratchpad/real/speed')
