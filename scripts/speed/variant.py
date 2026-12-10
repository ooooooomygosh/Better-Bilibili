#!/usr/bin/env python3
"""Variant builds: a copy of the extension directory with a patched manifest, for A/B runs and causal checks.

    python3 scripts/speed/variant.py --out /tmp/btr-delay500 --flag delay-frame=500 --flag probe
    python3 scripts/speed/variant.py --out /tmp/btr-nocss --flag nocss
    python3 scripts/speed/variant.py --out /tmp/btr-tel --flag hold-telemetry=4000
    python3 scripts/speed/variant.py --out /tmp/btr-gate --flag '+src/nav-gate.js@MAIN,start' --patch ../plan/manifest-patches/WP-2.json
    python3 scripts/speed/variant.py --out /tmp/btr-noext --flag noext        # nothing to build; prints the relaunch line

Flags (repeatable):
  probe                localStorage milestones for prerender mode (instrument.js as a MAIN document_start script)
  delay-frame=MS       hold each MediaSource's appends MS ms from its own first append (causal check 1)
  nocss                our stylesheets off (causal check 2)
  hold-telemetry[=MS]  hold data.bilibili.com log sends until hydration or MS (causal check 3; WP-2 step 3)
  +FILE@WORLD,RUNAT[,MATCH|MATCH]   add a content script entry for a file inside the extension (e.g. a new file of
                       another package), WORLD MAIN|ISOLATED, RUNAT start|end|idle; MATCH defaults to www.bilibili.com/*
  noext                no extension at all (relaunch with no --load-extension)

The copy loads only by relaunching a Chrome with --load-extension=<out>. relaunch.sh prints/does that for a
browser profile YOU own. Never relaunch the shared test browser while others are using it.
"""
import argparse, datetime, json, os, shutil

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(os.path.dirname(HERE))
VIDEO = ['https://www.bilibili.com/video/*', 'https://www.bilibili.com/*/video/*', 'https://www.bilibili.com/list/*',
         'https://www.bilibili.com/*/list/*', 'https://www.bilibili.com/bangumi/play/*', 'https://www.bilibili.com/*/bangumi/play/*']
WWW = ['https://www.bilibili.com/*']
RUNAT = {'start': 'document_start', 'end': 'document_end', 'idle': 'document_idle'}


def entry(js, matches, world='MAIN', run_at='document_start'):
    return {'matches': matches, 'js': js, 'run_at': run_at, 'world': world}


def shim(out, name, prefix=''):
    src = open(os.path.join(HERE, 'shims', name)).read()
    os.makedirs(os.path.join(out, 'src'), exist_ok=True)
    rel = 'src/speed-' + name
    with open(os.path.join(out, rel), 'w') as f: f.write(prefix + src)
    return rel


def apply_patch(man, patch):
    """C8 manifest patch: {"add": [entry + optional "position": "first"|"last"|index], "remove": [{"js": file}]}."""
    for e in patch.get('remove', []):
        for cs in man['content_scripts']:
            cs['js'] = [j for j in cs.get('js', []) if j not in e.get('js', [])]
        man['content_scripts'] = [cs for cs in man['content_scripts'] if cs.get('js') or cs.get('css')]
    for e in patch.get('add', []):
        e = dict(e); pos = e.pop('position', 'last'); e.pop('after', None)
        cs = man['content_scripts']
        if pos == 'first': cs.insert(0, e)
        elif isinstance(pos, int): cs.insert(pos, e)
        else: cs.append(e)


def build(src, out, flags, patches=()):
    if 'noext' in flags:
        return {'name': 'noext', 'flags': ['noext'], 'dir': None}
    if os.path.exists(out): shutil.rmtree(out)
    shutil.copytree(src, out, ignore=shutil.ignore_patterns('tests', 'docs', '*.md', '__pycache__', '.DS_Store'))
    mp = os.path.join(out, 'manifest.json')
    man = json.load(open(mp))
    os.makedirs(os.path.join(out, 'src'), exist_ok=True)
    first = []  # entries that must run before every content script of the extension
    added = []
    for f in flags:
        name, _, val = f.partition('=')
        if name == 'probe':
            rel = os.path.join('src', 'speed-probe.js')
            with open(os.path.join(out, rel), 'w') as fh:
                fh.write('globalThis.__SPD_CFG__ = {persist: true};\n' + open(os.path.join(HERE, 'instrument.js')).read())
            first.append(entry([rel], WWW)); added.append(rel)
        elif name == 'delay-frame':
            rel = shim(out, 'delay-frame.js', f'globalThis.__SPD_DELAY_FRAME_MS__ = {int(val or 500)};\n')
            first.append(entry([rel], VIDEO)); added.append(rel)
        elif name == 'hold-telemetry':
            rel = shim(out, 'hold-telemetry.js', f'globalThis.__SPD_HOLD_TELEMETRY_MS__ = {int(val or 4000)};\n')
            first.append(entry([rel], WWW)); added.append(rel)
        elif name == 'nocss':
            for cs in man['content_scripts']: cs.pop('css', None)
            man['content_scripts'] = [cs for cs in man['content_scripts'] if cs.get('js')]
            rel = shim(out, 'nocss.js')
            first.append(entry([rel], ['https://*.bilibili.com/*'])); added.append(rel)
        elif f.startswith('+'):
            spec, _, rest = f[1:].partition('@')
            parts = rest.split(',') if rest else []
            world = (parts[0] if parts else 'MAIN').upper()
            run_at = RUNAT.get(parts[1] if len(parts) > 1 else 'start', 'document_start')
            matches = parts[2].split('|') if len(parts) > 2 else WWW
            if not os.path.exists(os.path.join(out, spec)): raise SystemExit(f'{spec}: not in the extension directory')
            e = entry([spec], matches, world, run_at)
            if world == 'ISOLATED': e.pop('world')
            man['content_scripts'].append(e); added.append(spec)
        else:
            raise SystemExit(f'unknown flag {f}')
    man['content_scripts'] = first + man['content_scripts']
    for p in patches: apply_patch(man, json.load(open(p)))
    man['name'] = man['name'] + ' [speed:' + ','.join(flags) + ']'
    with open(mp, 'w') as fh: json.dump(man, fh, ensure_ascii=False, indent=2)
    meta = {'name': '+'.join(flags) or 'copy', 'flags': list(flags), 'src': os.path.abspath(src), 'patches': [os.path.abspath(p) for p in patches],
            'added': added, 'created': datetime.datetime.now().isoformat(timespec='seconds'), 'dir': os.path.abspath(out)}
    with open(os.path.join(out, 'BTR_VARIANT.json'), 'w') as fh: json.dump(meta, fh, ensure_ascii=False, indent=1)
    return meta


def main(argv=None):
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument('--src', default=os.path.join(REPO, 'extension'))
    p.add_argument('--out', required=True)
    p.add_argument('--flag', action='append', default=[])
    p.add_argument('--patch', action='append', default=[])
    a = p.parse_args(argv)
    meta = build(a.src, a.out, a.flag, a.patch)
    print(json.dumps(meta, ensure_ascii=False, indent=1))
    ext = meta['dir'] or 'none'
    print('\nLoad it in a Chrome profile you own (closes that profile\'s windows):')
    print(f'  scripts/speed/relaunch.sh --profile <your-profile-dir> --ext {ext} --port 9444')
    print(f'Then: python3 scripts/speed/run.py --cdp http://localhost:9444 --ext-dir {ext} --page video -n 12')


if __name__ == '__main__':
    main()
