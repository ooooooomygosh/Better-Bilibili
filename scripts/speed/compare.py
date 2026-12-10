#!/usr/bin/env python3
"""Compare two measurements (and both against baseline.json).

    python3 scripts/speed/compare.py before.json after.json            # summary.json files or run directories
    python3 scripts/speed/compare.py out/A out/B --kind video --all
    python3 scripts/speed/compare.py baseline.json out/B               # the baseline itself can be "before"
    python3 scripts/speed/compare.py out/A out/B --pressure normal     # only runs at normal memory pressure

Prints p50 and p90 of each metric, the delta after−before (absolute and %), and the delta of after's p50 against the
baseline. Rows whose p50 moved more than --flag % (default 10) are marked; lower is better for every timing, byte,
count and memory metric here, except hit rates (`bfcache.hit`, `prerender.activated`).

Memory pressure (`--pressure auto`, the default): when both sides have runs at normal pressure but their pressure mixes
differ, the normal-pressure runs are compared; when that is not possible the pooled numbers are printed with a
warning and without better/WORSE flags.

A run directory of a `delay-frame=MS` variant is checked before it is judged: the kernel's MediaSource must have been
held and the first frame must have moved by at least 0.8 × MS against "before"; otherwise the comparison says the
delay did not take effect and the causal check cannot be read from it.
"""
import argparse, json, os, re, sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import aggregate  # noqa: E402

HIGHER_IS_BETTER = ('bfcache.hit', 'prerender.activated', 'env.freePct')


def load(p):
    if os.path.isdir(p):
        return aggregate.summarize(p) if os.path.isdir(os.path.join(p, 'runs')) else json.load(open(os.path.join(p, 'summary.json')))
    return json.load(open(p))


def fmt(v):
    if v is None: return '—'
    return f'{v:.3f}' if isinstance(v, float) and abs(v) < 10 else f'{round(v)}'


def pick(k, pressure):
    """The metrics block of one side for a pressure state ('all', 'normal', 'elevated')."""
    if pressure == 'all': return k
    return (k.get('byPressure') or {}).get(pressure)


def choose_pressure(b, a, want):
    """-> (pressure to compare, warning or None, flags allowed)"""
    if want != 'auto':
        if pick(b, want) and pick(a, want): return want, None, True
        return 'all', f'no {want}-pressure runs on both sides; pooled numbers', False
    mb, ma = b.get('pressure') or {}, a.get('pressure') or {}
    known_b = {p: n for p, n in mb.items() if p != 'None'}; known_a = {p: n for p, n in ma.items() if p != 'None'}
    same = set(known_b) == set(known_a) and (len(known_b) <= 1 or all(abs(known_b[p] / sum(known_b.values()) - known_a[p] / sum(known_a.values())) < 0.25 for p in known_b))
    if not known_b or not known_a or same: return 'all', None, True  # the baseline records no pressure: nothing to match
    if pick(b, 'normal') and pick(a, 'normal'):
        return 'normal', f'memory pressure differs (before {mb}, after {ma}): comparing the normal-pressure runs only', True
    return 'all', f'memory pressure differs (before {mb}, after {ma}) and one side has no normal-pressure runs: pooled, not flagged', False


def delay_check(b, a):
    """A delay-frame run is judged only when the hold took effect (the variant name carries its flags)."""
    m = re.search(r'delay-frame=(\d+)', ' '.join((a.get('rates') or {}).get('variants') or []))
    if not m: return None
    hold = int(m.group(1))
    held = (a['metrics'].get('delay.extHeld') or {}).get('p50')
    out = []
    if held != 1: out.append(f'the kernel\'s MediaSource was not held (delay.extHeld p50 = {held})')
    for name in ('firstFrame', 'videoRS2'):
        x, y = (b['metrics'].get(name) or {}).get('p50'), (a['metrics'].get(name) or {}).get('p50')
        if x is not None and y is not None:
            if y - x < 0.8 * hold: out.append(f'{name} moved {round(y - x)} ms, less than 0.8 × {hold} ms')
            break
    return ('INVALID delay-frame run: ' + '; '.join(out) + '. The causal check cannot be read from it.') if out else f'delay-frame={hold}: held and the first frame moved; valid'


def compare(before, after, base=None, kinds=None, all_metrics=False, flag=10.0, pressure='auto'):
    rows = []
    for kind in kinds or sorted(set(before['kinds']) & set(after['kinds'])):
        b0 = before['kinds'].get(kind); a0 = after['kinds'].get(kind)
        if not b0 or not a0: continue
        pz, warn, flags_ok = choose_pressure(b0, a0, pressure)
        b, a = pick(b0, pz), pick(a0, pz)
        z = (base or {}).get('kinds', {}).get(kind, {}).get('metrics', {})
        names = [n for n in aggregate.KEY if n in a['metrics'] or n in b['metrics']]
        if all_metrics: names += sorted((set(a['metrics']) | set(b['metrics'])) - set(names))
        rows.append(f'== {kind}   before n={b["n"]}   after n={a["n"]}' + (f'   [{pz} pressure]' if pz != 'all' else ''))
        if warn: rows.append(f'  WARNING: {warn}')
        dc = delay_check(b0, a0)
        if dc: rows.append(f'  {dc}')
        if dc and dc.startswith('INVALID'): flags_ok = False
        rows.append(f'  {"metric":34s} {"before p50":>10} {"after p50":>10} {"Δ":>8} {"Δ%":>7}   {"before p90":>10} {"after p90":>10}   {"baseline":>9} {"vs base":>8}')
        for n in names:
            sb, sa, sz = b['metrics'].get(n), a['metrics'].get(n), z.get(n)
            if not sb and not sa: continue
            p0 = sb and sb['p50']; p1 = sa and sa['p50']
            d = (p1 - p0) if p0 is not None and p1 is not None else None
            dp = (100 * d / p0) if d is not None and p0 else None
            zb = sz and sz.get('p50')
            dz = (p1 - zb) if p1 is not None and zb is not None else None
            mark = ''
            if flags_ok and dp is not None and abs(dp) >= flag:
                better = (d > 0) == n.startswith(HIGHER_IS_BETTER)
                mark = '  better' if better else '  WORSE'
            rows.append(f'  {n:34s} {fmt(p0):>10} {fmt(p1):>10} {fmt(d):>8} {(f"{dp:+.0f}%" if dp is not None else "—"):>7}   '
                        f'{fmt(sb and sb["p90"]):>10} {fmt(sa and sa["p90"]):>10}   {fmt(zb):>9} {fmt(dz):>8}{mark}')
        ra, rb = a0.get('rates', {}), b0.get('rates', {})
        for key in ('bfcacheHitRate', 'prerenderHitRate', 'prerenderOutcomes', 'historyGate', 'mountIsBiliMseRate', 'runsWithLateBurst10', 'pressureLevels', 'variants'):
            if key in ra or key in rb: rows.append(f'  [{key}] before {rb.get(key)}  after {ra.get(key)}')
    return '\n'.join(rows)


def main(argv=None):
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument('before'); p.add_argument('after')
    p.add_argument('--baseline', default=os.path.join(HERE, 'baseline.json'))
    p.add_argument('--kind', action='append'); p.add_argument('--all', action='store_true')
    p.add_argument('--flag', type=float, default=10.0)
    p.add_argument('--pressure', default='auto', choices=['auto', 'all', 'normal', 'elevated'])
    a = p.parse_args(argv)
    base = json.load(open(a.baseline)) if a.baseline and os.path.exists(a.baseline) else None
    print(compare(load(a.before), load(a.after), base, a.kind, a.all, a.flag, a.pressure))


if __name__ == '__main__':
    main()
