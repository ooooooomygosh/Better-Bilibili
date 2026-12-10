#!/usr/bin/env python3
"""BiliThrottle speed harness: measure real Bilibili pages through a Chrome DevTools endpoint.

    python3 scripts/speed/run.py --page video,click,home -n 12
    python3 scripts/speed/run.py --page video -n 6 --exit-at 10 --playback controls --seek
    python3 scripts/speed/run.py --page home --quick --refresh 2 --scroll 6 --hover 3
    python3 scripts/speed/run.py --page click --bfcache -n 6
    python3 scripts/speed/run.py --page prerender -n 10 --spec moderate [--discard 3 --history-probe]
    python3 scripts/speed/run.py --page click -n 6 --viewport window      # like-for-like with prerender attempts

Works only in windows it opens itself (Target.createTarget newWindow) and tolerates the browser being relaunched by
another process (waits 15 s and retries the run). It never reloads the extension and never changes a setting.
See scripts/speed/README.md for every metric and the variant-build workflow.
"""
import argparse, datetime, json, os, re, subprocess, sys, threading, time

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from cdp import Browser, Gone, CDPError, Tab  # noqa: E402
import probes, metrics as M, trace as T, aggregate  # noqa: E402

INSTRUMENT = open(os.path.join(HERE, 'instrument.js')).read()
# The baseline set (2026-12-10). Ordinary public videos, already in the test account's history from the baseline.
DEFAULT_BVS = ['BV17nytzBEL9', 'BV1kXyzzLEpn', 'BV1TmsS6DEwP', 'BV1Ggy7zvEks', 'BV1jByeznELB', 'BV1z1yYzdERG']
HOME = 'https://www.bilibili.com/'
VIDEO = 'https://www.bilibili.com/video/{}/'  # module-level so the offline self-test can point both at a fixture server
STOP = {'reason': None}
LOADS = {'video': 1, 'seek': 1, 'click': 2, 'bfcache': 3, 'home': 1, 'refresh': 1, 'scroll': 1, 'quick': 1, 'hover': 1, 'prerender': 2}


def ext_file(u):
    return u.split('?')[0].rsplit('/', 1)[-1] if u.startswith('chrome-extension://') else None


def attribute(frames):
    """Is a request ours, given its initiator frames (innermost first, async parents appended)?

    Our MAIN-world hooks wrap the page's own fetch/XHR/sendBeacon, so a B站 request made through them has one of our
    files as its innermost frame. What decides is who called the request function: walking outward from the innermost
    frame and skipping the pass-through wrappers, the first other frame is an extension file (ours: the kernel, also
    when a B站 callback reached it) or a page script (B站's). A stack of wrapper frames only is page-hook.js's own
    request (view, playurl), except when it is nav-gate.js alone: nav-gate never requests anything itself, so that is
    a page request it held and sent later. Needs full stacks: Chrome captures only the innermost frame unless Runtime
    is enabled on the session (Net does)."""
    nz = [u for u in frames if u]
    if not nz: return False
    for u in nz:
        f = ext_file(u)
        if f is None: return False
        if f not in PASS_THROUGH: return True
    return not {ext_file(u) for u in nz} <= WRAP_ONLY


# Files that wrap the page's own request functions (C9, and the hold-telemetry variant shim). page-hook.js also makes
# a few requests of its own (view, playurl); those have only extension frames and stay ours.
PASS_THROUGH = {'nav-gate.js', 'page-hook.js', 'live-hook.js', 'replay-hook.js', 'speed-hold-telemetry.js'}
WRAP_ONLY = {'nav-gate.js', 'speed-hold-telemetry.js'}


class Net:
    """Network log of one tab (all documents it shows). Ported from the baseline harness.

    Bytes are kept per arrival time (Network.dataReceived, binned to 50 ms), so a byte window counts what arrived in
    it, whatever the request's start, and a request still in flight counts what it has received so far."""

    def __init__(self, tab):
        self.req = {}
        # Runtime.enable makes Chrome capture full initiator stacks (otherwise one frame: the innermost, which for a
        # request passing through our fetch/XHR wrapper is our wrapper). Playwright, used for the baseline, enables it too.
        tab.send('Runtime.enable')
        tab.send('Network.enable', {'maxTotalBufferSize': 0, 'maxResourceBufferSize': 0})
        tab.on('Network.requestWillBeSent', self._rws)
        tab.on('Network.responseReceived', self._rr)
        tab.on('Network.dataReceived', self._dr)
        tab.on('Network.loadingFinished', self._lf)
        tab.on('Network.loadingFailed', self._lfail)

    def reset(self): self.req = {}

    def _rws(self, e, _):
        ini = e.get('initiator', {}); frames = []; st = ini.get('stack')
        while st:
            frames += [f.get('url', '') for f in st.get('callFrames', [])]; st = st.get('parent')
        nz = [u for u in frames if u]
        self.req[e['requestId']] = {'url': e['request']['url'][:300], 'method': e['request']['method'], 'type': e.get('type', ''),
                                    'wall': e['wallTime'], 'ts': e['timestamp'], 'end': None, 'bytes': 0, 'dr': 0, 'status': None, 'chunks': {},
                                    'own': attribute(frames), 'nfr': len(nz),
                                    'ext': bool(nz) and all(u.startswith('chrome-extension://') for u in nz),
                                    'extfile': next((ext_file(u) for u in frames if u.startswith('chrome-extension://')), ''),
                                    'outer': (ext_file(nz[-1]) or nz[-1].split('?')[0][-60:]) if nz else '',
                                    'ini': ini.get('type'), 'redir': e['requestId'] in self.req}

    def _rr(self, e, _):
        r = self.req.get(e['requestId'])
        if r:
            r['status'] = e['response'].get('status'); r['type'] = e.get('type', r['type'])
            if r['status'] == 412: STOP['reason'] = 'HTTP 412 ' + r['url'][:100]

    def _add(self, r, ts, n):
        if n <= 0: return
        b = int((ts - r['ts']) * 20)  # 50 ms bins after the request's start
        r['chunks'][b] = r['chunks'].get(b, 0) + n; r['dr'] += n

    def _dr(self, e, _):
        r = self.req.get(e['requestId'])
        if r: self._add(r, e['timestamp'], e.get('encodedDataLength', 0))

    def _lf(self, e, _):
        r = self.req.get(e['requestId'])
        if r:
            r['end'] = e['timestamp']
            # Some responses (cache, service worker) report their size only here: put the rest at the end.
            self._add(r, e['timestamp'], e.get('encodedDataLength', 0) - r['dr'])
            r['bytes'] = r['dr']

    def _lfail(self, e, _):
        r = self.req.get(e['requestId'])
        if r: r['end'] = e['timestamp']; r['failed'] = e.get('errorText'); r['bytes'] = r['dr']

    def dump(self, time_origin_ms):
        out = []
        for r in list(self.req.values()):
            start = r['wall'] * 1000 - time_origin_ms
            end = start + (r['end'] - r['ts']) * 1000 if r['end'] else None
            row = {k: v for k, v in r.items() if k not in ('wall', 'ts', 'end', 'dr', 'chunks')}
            row |= {'start': round(start), 'endrel': round(end) if end is not None else None,
                    'chunks': [[round(start + b * 50 + 25), n] for b, n in sorted(r['chunks'].items())]}
            if not r['end']: row['bytes'] = r['dr']; row['inflight'] = True
            out.append(row)
        return out


class Sampler:
    """Performance.getMetrics every 500 ms: style/layout/script totals and JS heap over the visit."""

    def __init__(self, tab):
        self.tab, self.samples, self.on = tab, [], False
        tab.send('Performance.enable', {'timeDomain': 'timeTicks'})

    def start(self):
        self.samples, self.on = [], True
        threading.Thread(target=self._loop, daemon=True).start()

    def _loop(self):
        while self.on:
            try:
                m = {x['name']: x['value'] for x in self.tab.send('Performance.getMetrics', timeout=5).get('metrics', [])}
                self.samples.append({'m': m})
            except Exception:
                pass
            time.sleep(0.5)

    def stop(self):
        self.on = False
        try: self.samples.append({'m': {x['name']: x['value'] for x in self.tab.send('Performance.getMetrics', timeout=5).get('metrics', [])}})
        except Exception: pass
        return self.samples


def sh(cmd):
    try: return subprocess.run(cmd, capture_output=True, text=True, timeout=10).stdout
    except Exception: return ''


def env(browser, own_targets=()):
    e = {'chrome': browser.version().get('product')}
    lvl = sh(['sysctl', '-n', 'kern.memorystatus_vm_pressure_level']).strip()
    e['pressureLevel'] = int(lvl) if lvl.isdigit() else None  # 1 normal, 2 warn, 4 critical (macOS)
    m = re.search(r'free percentage:\s*(\d+)', sh(['memory_pressure', '-Q']) or '')
    e['freePct'] = int(m.group(1)) if m else None
    pages = browser.page_targets()
    e['otherTabs'] = len([p for p in pages if p['targetId'] not in own_targets])
    e['otherBiliTabs'] = len([p for p in pages if p['targetId'] not in own_targets and 'bilibili.com' in p.get('url', '')])
    sws = [t['url'] for t in browser.send('Target.getTargets').get('targetInfos', []) if t.get('type') == 'service_worker' and t['url'].startswith('chrome-extension://')]
    e['extensionWorkers'] = sws[:4]
    return e


def proc_cpu(browser):
    try:
        return {p['id']: p['cpuTime'] for p in browser.send('SystemInfo.getProcessInfo', timeout=10).get('processInfo', []) if p.get('type') == 'renderer'}
    except CDPError:
        return {}


def renderer_of(before, after):
    """The renderer whose CPU time grew most during the visit is the one that loaded the page."""
    best = max(after, key=lambda pid: after[pid] - before.get(pid, 0), default=None)
    if best is None: return {}
    rss = sh(['ps', '-o', 'rss=', '-p', str(best)]).strip()
    return {'pid': best, 'cpuS': round(after[best] - before.get(best, 0), 2), 'rssMB': round(int(rss) / 1024) if rss.isdigit() else None}


def wait_new_doc(tab, path_re, cap=20):
    """After a click: wait until the tab shows a fresh document whose path matches."""
    end = time.time() + cap
    while time.time() < end:
        try:
            r = tab.eval('[location.pathname, performance.now(), !!window.__spd]')
            if r and re.search(path_re, r[0]) and r[1] < 8000: return True
        except CDPError:
            pass
        time.sleep(0.15)
    return False


PICK_CARD = r"""
(href) => {
  const links = [...document.querySelectorAll('a.bili-video-card__image--link[href*="/video/"]')].filter(a => {
    const r = a.getBoundingClientRect(); return r.top > 60 && r.top < innerHeight - 160 && r.width > 100 && !a.closest('[data-btr-ad],.bili-video-card__info--ad'); });
  const a = links[0]; if (!a) return {err: 'no card', n: document.querySelectorAll('a.bili-video-card__image--link').length};
  const c = a.closest('.bili-video-card') || a.parentElement, orig = a.href;
  // Point the card at the video under test, same tab (the baseline measured same-tab navigation too).
  if (href) for (const x of c.querySelectorAll('a[href*="/video/"]')) { x.href = href; x.target = '_self'; }
  a.setAttribute('data-spd-card', '');
  const r = a.getBoundingClientRect();
  return {orig, href: a.href, x: r.left + r.width / 2, y: r.top + r.height / 2, vw: [innerWidth, innerHeight], focus: document.hasFocus()};
}
"""


PRERENDER_ARM = r"""
(cfg) => {
  // Runs in the homepage. The rule goes in now for hover-triggered eagerness, or 300 ms later for immediate/eager
  // (so the harness has detached by then). The click or the discard happens from the page at cfg.at.
  const a = document.querySelector('a[data-spd-card]');
  const ins = () => { const s = document.createElement('script'); s.type = 'speculationrules'; s.id = 'spd-rule';
    s.textContent = JSON.stringify({prerender: [{source: 'list', urls: [cfg.url], eagerness: cfg.spec}]}); document.head.append(s);
    window.__spdPre.ruleAt = Math.round(performance.now()); };
  window.__spdPre = {armedAt: Math.round(performance.now())};
  if (cfg.spec === 'immediate' || cfg.spec === 'eager') setTimeout(ins, 300); else ins();
  setTimeout(() => {
    if (cfg.act === 'discard') { const r = document.getElementById('spd-rule'); if (r) r.remove(); window.__spdPre.discardedAt = Math.round(performance.now()); return; }
    // The click time and the href actually clicked (B站's handlers may rewrite it, e.g. add spm_id_from): a list rule
    // matches only its exact URL, so the activated page's reader compares them.
    try { localStorage.setItem('BTR.speedProbe.click', JSON.stringify({at: performance.timeOrigin + performance.now(), href: a.href, rule: cfg.url})); } catch (e) {}
    a.click();
  }, cfg.at);
  return window.__spdPre;
}
"""

PRERENDER_READ = r"""
(async () => {
  const n = performance.getEntriesByType('navigation')[0] || {};
  const get = k => { try { const v = localStorage.getItem(k); localStorage.removeItem(k); return v; } catch (e) { return null; } };
  const ls = get('BTR.speedProbe'), click = get('BTR.speedProbe.click');
  const fcp = (performance.getEntriesByName('first-contentful-paint')[0] || {}).startTime;
  const lcp = await new Promise(res => { let last = null; try { new PerformanceObserver(l => { for (const e of l.getEntries()) last = e.startTime; })
    .observe({type: 'largest-contentful-paint', buffered: true}); } catch (e) {} setTimeout(() => res(last), 100); });
  const v = document.querySelector('video'), q = v && v.getVideoPlaybackQuality ? v.getVideoPlaybackQuality() : null;
  let c = null; try { c = JSON.parse(click); } catch (e) {}
  if (typeof c === 'number') c = {at: c};
  return {url: location.href, timeOrigin: performance.timeOrigin, activationStart: Math.round(n.activationStart || 0), ls: ls ? JSON.parse(ls) : null,
    clickAt: c && c.at != null ? Number(c.at) : null, clickHref: c && c.href || null, navName: n.name || null, navType: n.type || null,
    fcp: fcp == null ? null : Math.round(fcp), lcp: lcp == null ? null : Math.round(lcp), vw: [innerWidth, innerHeight], focus: document.hasFocus(),
    hydrated: document.documentElement.getAttribute('data-btr-hydrated'), frames: q ? q.totalVideoFrames : null, pre: window.__spdPre || null};
})()
"""


def safe(rec, name, fn, *args, **kw):
    """A probe that fails records its error; it never fails (and so never repeats) the page load."""
    try:
        return fn(*args, **kw)
    except Gone:
        raise
    except Exception as e:
        rec.setdefault('probeErrors', {})[name] = repr(e)[:200]
        print(f'  probe {name} failed: {repr(e)[:160]}', flush=True)
        return {'error': repr(e)[:200]}


class Runner:
    def __init__(self, a):
        self.a = a
        self.browser = None
        self.loads = 0
        self.out = a.out
        os.makedirs(os.path.join(self.out, 'runs'), exist_ok=True)
        self.variant = None
        if a.ext_dir:
            vf = os.path.join(a.ext_dir, 'BTR_VARIANT.json')
            self.variant = json.load(open(vf)) if os.path.exists(vf) else {'name': os.path.basename(a.ext_dir.rstrip('/'))}
        self.has_probe = bool(self.variant and 'probe' in (self.variant.get('flags') or []))

    def connect(self):
        if self.browser:
            try: self.browser.send('Browser.getVersion', timeout=5); return
            except Exception: self.lost()
        self.browser = Browser.connect(self.a.cdp)
        self.browser.loads = self.loads  # the page-load count survives a reconnect

    def lost(self):
        if self.browser: self.loads = self.browser.loads
        self.browser = None

    def new_tab(self, kind=None):
        # Prerender attempts detach at the trigger, which drops every session-scoped override (viewport, focus): they
        # always run at the window's own size, and `--viewport window` runs any kind that way for a like-for-like
        # comparison. Every record keeps innerWidth/innerHeight and document.hasFocus() (`vw`, `focus`).
        emulate = self.a.viewport == 'emulate' and kind != 'prerender'
        tab = self.browser.new_window(slot=self.a.slot, width=self.a.width, height=self.a.height, emulate=emulate)
        tab.send('Page.enable')
        tab.send('Page.addScriptToEvaluateOnNewDocument', {'source': INSTRUMENT})
        return tab

    def base_record(self, kind, i, bv):
        return {'kind': kind, 'i': i, 'bv': bv, 'variant': (self.variant or {}).get('name', self.a.variant or 'loaded'),
                'extDir': self.a.ext_dir, 'cdp': self.a.cdp, 'started': datetime.datetime.now().isoformat(timespec='seconds'), 'probes': {}}

    # ------------------------------------------------------------------ visits
    def visit(self, tab, rec, net, sampler, url=None, click_from_home=False):
        """Load a page (directly or by clicking a homepage card) and collect everything up to 8 s."""
        cpu0 = proc_cpu(self.browser)
        if click_from_home:
            tab.navigate(HOME)
            time.sleep(0.3); tab.wait_until(self.a.home_wait * 1000)
            home = tab.eval(probes.COLLECT); home['net'] = net.dump(home['timeOrigin'])
            home['kind'] = 'home'; home['metrics'] = M.metrics(home)
            rec['home'] = home  # the baseline's homepage numbers were taken exactly here (5 s, before the click)
            pick = tab.call(PICK_CARD, url)
            if not pick or pick.get('err'): raise CDPError('click: ' + json.dumps(pick))
            rec['click'] = pick
            net.reset(); sampler.start()
            if self.a.trace: T.start(self.browser)
            tab.click(pick['x'], pick['y']); self.browser.loads += 1
            if not wait_new_doc(tab, r'/video/'): raise CDPError('click did not reach the video page')
        else:
            net.reset(); sampler.start()
            if self.a.trace: T.start(self.browser)
            tab.navigate(url)
            time.sleep(0.3)
        if self.a.scroll_comments_at and rec['kind'] != 'home':
            # As the baseline's direct run 2 did: bring the comment section into view at S ms.
            tab.wait_until(self.a.scroll_comments_at)
            rec['scrollCommentsAt'] = self.a.scroll_comments_at
            rec['scrolledAt'] = tab.eval("""(() => { const c = document.querySelector('#commentapp') || document.querySelector('bili-comments');
              if (c) c.scrollIntoView({block: 'start'}); else scrollTo(0, 1400); return [Math.round(performance.now()), !!c]; })()""")
        tab.wait_until(8000)
        if self.a.trace:
            first = tab.eval(probes.COLLECT)
            evs = T.stop(self.browser)
            rec['trace'] = T.analyse(evs, first['url'], M.hydration({'kind': rec['kind'], 'marks': first.get('marks') or {}}))
        return cpu0

    def finish(self, tab, rec, net, sampler, cpu0):
        if self.a.hold: tab.wait_until(self.a.hold * 1000, cap_s=self.a.hold + 30)
        d = tab.eval(probes.COLLECT)
        rec.update(d)
        rec['net'] = net.dump(d['timeOrigin'])
        rec['perf'] = sampler.stop()
        rec['renderer'] = renderer_of(cpu0, proc_cpu(self.browser))

    def run_video(self, tab, rec, net, sampler, url, click=False):
        cpu0 = self.visit(tab, rec, net, sampler, url, click_from_home=click)
        a = self.a
        if a.exit_at:
            tab.wait_until(a.exit_at * 1000)
            # `now` dates the read, so metrics.py counts only the segment bytes that had arrived by then.
            rec['exit'] = {'atS': a.exit_at, 'video': safe(rec, 'exit', tab.eval, '(s => s && {...s, now: Math.round(performance.now())})(window.__spd.videoState())')}
        if a.playback != 'none' and rec['kind'] in ('video', 'click', 'seek'):
            rec['playback'] = safe(rec, 'playback', probes.playback, tab, seconds=10, controls=(a.playback == 'controls'))
        if a.seek or rec['kind'] == 'seek':
            rec['probes']['seek'] = safe(rec, 'seek', probes.seek, tab)
        self.finish(tab, rec, net, sampler, cpu0)
        if a.bfcache or rec['kind'] == 'bfcache':
            rec['bfcache'] = safe(rec, 'bfcache', self.back, tab)

    def back(self, tab):
        """Video → homepage Back: restored from the back/forward cache or loaded again?"""
        reasons = []
        h = tab.on('Page.backForwardCacheNotUsed', lambda e, _: reasons.append(e))
        hist = tab.send('Page.getNavigationHistory')
        prev = hist['entries'][hist['currentIndex'] - 1]
        tab.send('Page.navigateToHistoryEntry', {'entryId': prev['id']})
        time.sleep(2.5)
        self.browser.cdp.off(h)
        r = tab.eval('({url: location.href, pageshow: (window.__spd || {}).pageshow, ' +
                     'nrr: (() => { const n = performance.getEntriesByType("navigation")[0]; return n && n.notRestoredReasons ? JSON.parse(JSON.stringify(n.notRestoredReasons)) : null; })()})')
        ps = (r or {}).get('pageshow') or []
        hit = bool(ps and ps[-1].get('persisted'))
        if not hit: self.browser.loads += 1
        flat = []
        def tree(n):  # BackForwardCacheNotRestoredExplanationTree: {url, explanations, children}
            for x in (n or {}).get('explanations') or []: flat.append(f"{x.get('type')}:{x.get('reason')}")
            for c in (n or {}).get('children') or []: tree(c)
        for e in reasons:
            for x in e.get('notRestoredExplanations') or []: flat.append(f"{x.get('type')}:{x.get('reason')}")
            tree(e.get('notRestoredExplanationsTree'))
        return {'hit': hit, 'url': (r or {}).get('url'), 'reasons': sorted(set(x for x in flat if x))[:20], 'nrr': (r or {}).get('nrr')}

    def run_home(self, tab, rec, net, sampler):
        cpu0 = self.visit(tab, rec, net, sampler, HOME)
        a, kind = self.a, rec['kind']
        if a.quick or kind == 'quick': rec['probes']['quick'] = safe(rec, 'quick', probes.quick, tab); time.sleep(0.5)
        if a.hover or kind == 'hover': rec['probes']['hover'] = safe(rec, 'hover', probes.hover, tab, cards=a.hover or 3)
        if a.refresh or kind == 'refresh': rec['probes']['refresh'] = safe(rec, 'refresh', probes.refresh, tab, presses=a.refresh or 2)
        if a.scroll or kind == 'scroll': rec['probes']['scroll'] = safe(rec, 'scroll', probes.scroll, tab, seconds=a.scroll or 6)
        self.finish(tab, rec, net, sampler, cpu0)

    # ------------------------------------------------------------------ prerender attempt (no DevTools at trigger time)
    # The tab runs without viewport/focus emulation (new_tab): detaching would drop them mid-hover and reflow the grid
    # under the pointer, and the activated page would be measured at another size than it was armed at.
    # Chrome refuses to start a prerender while any DevTools session is attached to the initiating tab
    # (PrerenderingDisabledByDevTools); a session that attaches once the prerender runs does not stop it or its
    # activation. So: load the homepage, point a card at the video, arm the page (rule + a scheduled click or
    # discard), hover the card and detach at once. Chrome triggers (moderate = ~200 ms of hover) with nothing
    # attached. 1.5 s later the harness attaches again and stays: Preload.enable replays the attempt's status and
    # reports the rest (Ready, Success, or Failure with Chrome's reason); the homepage's long frames and event timings
    # while the prerender ran are read just before the click; after activation the page's activationStart, paint
    # timings and, in a variant build with the probe, the milestones in localStorage["BTR.speedProbe"] are read.
    def run_prerender(self, tab, rec, bv, discard):
        a, b = self.a, self.browser
        url = VIDEO.format(bv)
        tab.navigate(HOME); time.sleep(0.3); tab.wait_until(a.home_wait * 1000)
        if a.history_probe: rec['historyBefore'] = safe(rec, 'historyBefore', probes.history, tab, [bv])
        pick = tab.call(PICK_CARD, url)
        if not pick or pick.get('err'): raise CDPError('prerender: ' + json.dumps(pick))
        act_in = int((1.5 + a.hold_prerender) * 1000)
        armed = tab.call(PRERENDER_ARM, {'url': url, 'spec': a.spec, 'act': 'discard' if discard else 'click', 'at': act_in})
        t_arm = time.time()
        tab.mouse('mouseMoved', pick['x'], pick['y'])  # hover intent; `moderate` fires ~200 ms later, after the detach
        b.cdp.send('Target.detachFromTarget', {'sessionId': tab.sid})
        pr = {'url': url, 'spec': a.spec, 'probeIn': 'build' if self.has_probe else 'none (activation timings and paint entries only)', 'armedAt': armed,
              'vw': pick.get('vw'), 'focus': pick.get('focus'), 'cardHref': pick.get('href')}
        time.sleep(1.5)
        fin = Tab(b, target_id=tab.target_id)
        statuses = []
        fin.on('Preload.prerenderStatusUpdated', lambda e, _: statuses.append(
            {'w': round((time.time() - t_arm) * 1000), **{k: e.get(k) for k in ('status', 'prerenderStatus', 'disallowedMojoInterface')}, 'url': e.get('key', {}).get('url')}))
        try:
            fin.send('Preload.enable'); time.sleep(0.25)
            mine = lambda: [x for x in statuses if x.get('url') == url]
            pr['statusAtPeek'] = (mine() or [None])[-1]
            pr['started'] = bool(mine() and mine()[-1]['status'] in ('Ready', 'Running', 'Pending', 'Success'))
            if pr['started']: b.loads += 1
            time.sleep(max(0, act_in / 1000 - 0.3 - (time.time() - t_arm)))
            try: home = fin.eval('({loaf: (window.__spd || {}).loaf, ev: (window.__spd || {}).ev, now: performance.now(), pre: window.__spdPre})')
            except CDPError: home = {}
            pr['homeDuring'] = {'from': (home.get('pre') or {}).get('ruleAt'), 'to': home.get('now'), 'loaf': home.get('loaf'), 'ev': home.get('ev')}
            time.sleep(max(0, act_in / 1000 - (time.time() - t_arm)) + a.after_activation)
            pr['statuses'] = mine()
            pr['statusesOther'] = [x for x in statuses if x.get('url') != url][:10]  # e.g. a rewritten click URL
            ready = next((x for x in mine() if x['status'] == 'Ready'), None)
            if ready: pr['readyBy'] = ready['w']  # an upper bound when the status was replayed at the attach
            if discard:
                pr['outcome'] = 'discarded' if pr['started'] else ((mine()[-1].get('prerenderStatus') or mine()[-1].get('status')) if mine() else 'not-triggered')
                if a.history_probe:
                    time.sleep(10)
                    after = safe(rec, 'historyAfter', probes.history, fin, [bv]) or {}; before = rec.get('historyBefore') or {}
                    h = pr['history'] = {'before': (before.get('hits') or {}).get(bv), 'after': (after.get('hits') or {}).get(bv),
                                         'codes': [before.get('code'), after.get('code')], 'prerenderStarted': pr['started']}
                    # Only two successful reads (code 0) can show "unchanged"; a failed read is inconclusive, never a pass.
                    h['changed'] = (h['before'] != h['after']) if before.get('code') == 0 and after.get('code') == 0 else None
                    if 412 in (before.get('status'), after.get('status')) or -352 in (before.get('code'), after.get('code')): STOP['reason'] = 'history probe: 412/-352'
                # The homepage is still open after a discard: the home probes run here without another page load.
                if a.quick: rec['probes']['quick'] = safe(rec, 'quick', probes.quick, fin); time.sleep(0.5)
                if a.hover: rec['probes']['hover'] = safe(rec, 'hover', probes.hover, fin, cards=a.hover)
                if a.refresh: rec['probes']['refresh'] = safe(rec, 'refresh', probes.refresh, fin, presses=a.refresh)
                if a.scroll: rec['probes']['scroll'] = safe(rec, 'scroll', probes.scroll, fin, seconds=a.scroll)
            else:
                r = fin.eval(PRERENDER_READ, await_promise=True, timeout=10)
                if not r.get('activationStart'): b.loads += 1  # refused or cancelled: the click loaded the page normally
                pr.update(self.activation(r, bv, mine(), url))
        finally:
            b.cdp.send('Target.detachFromTarget', {'sessionId': fin.sid})
        rec['prerender'] = pr
        rec['env2'] = env(b, [tab.target_id])

    def activation(self, r, bv, statuses, rule_url=None):
        act = r.get('activationStart') or 0
        marks = None
        for x in reversed(r.get('ls') or []):
            if bv in (x.get('url') or ''): marks = x.get('marks'); break
        out = {'activationStart': act, 'onVideo': bv in (r.get('url') or ''), 'marks': marks, 'fcpRaw': r.get('fcp'), 'lcpRaw': r.get('lcp'),
               'hydratedAttr': r.get('hydrated'), 'videoFrames': r.get('frames'), 'finalUrl': r.get('url'), 'clickHref': r.get('clickHref'),
               'navName': r.get('navName'), 'navType': r.get('navType'), 'vwAfter': r.get('vw'), 'focusAfter': r.get('focus')}
        if act > 0:
            out['outcome'] = 'activated'
            if r.get('clickAt'): out['clickToActivation'] = round(r['timeOrigin'] + act - r['clickAt'])
            if r.get('fcp') is not None: out['fcpAfterActivation'] = r['fcp'] - act
            if r.get('lcp') is not None: out['lcpAfterActivation'] = r['lcp'] - act
            m = marks or {}
            if m.get('rvfcFirstFrame') is not None: out['frameAfterActivation'] = m['rvfcFirstFrame'] - act
            h = m.get('vue2Hydrated') or m.get('btrHydratedAttr')
            if h is not None: out['hydAfterActivation'] = h - act
        else:
            fail = next((x for x in reversed(statuses) if x.get('status') == 'Failure'), None)
            ready = any(x.get('status') == 'Ready' for x in statuses)
            href = r.get('clickHref')
            if fail: out['outcome'] = fail.get('prerenderStatus') or 'Failure'
            elif not statuses: out['outcome'] = 'not-triggered'
            # The page navigated to another URL than the rule's (a rewritten href): the list rule cannot match it.
            elif href and rule_url and href != rule_url: out['outcome'] = 'url-mismatch'
            # Ready, the URLs matched, yet no activation and no reason: Chrome reports a cancellation only to the
            # homepage, which the click replaced (eviction under memory pressure looks the same). Not attributable to
            # the click path from this record alone.
            elif ready and href: out['outcome'] = 'ready-not-activated'
            else: out['outcome'] = 'unknown'
        return out

    # ------------------------------------------------------------------ driver
    def one(self, kind, i, bv):
        a = self.a
        rec = self.base_record(kind, i, bv)
        tab = self.new_tab(kind)
        rec['viewport'] = 'emulate' if (self.a.viewport == 'emulate' and kind != 'prerender') else 'window'
        try:
            rec['env'] = env(self.browser, [tab.target_id])
            if kind == 'prerender':
                self.run_prerender(tab, rec, bv, discard=i < a.discard)
            else:
                net, sampler = Net(tab), Sampler(tab)
                if kind in ('video', 'seek'): self.run_video(tab, rec, net, sampler, VIDEO.format(bv))
                elif kind in ('click', 'bfcache'): self.run_video(tab, rec, net, sampler, VIDEO.format(bv), click=True)
                else: self.run_home(tab, rec, net, sampler)
        finally:
            tab.close()
        rec['metrics'] = M.metrics(rec)
        name = f'{kind}-{i:02d}' + (f'-{bv}' if kind not in ('home', 'refresh', 'scroll', 'quick', 'hover') else '')
        with open(os.path.join(self.out, 'runs', name + '.json'), 'w') as f: json.dump(rec, f, ensure_ascii=False)
        return rec

    def main(self):
        a = self.a
        self.connect()
        kinds = a.page.split(',')
        bvs = a.bv.split(',') if a.bv else DEFAULT_BVS
        k = 0
        for kind in kinds:
            for i in range(a.n):
                if STOP['reason']: print('STOPPED:', STOP['reason'], flush=True); return 2
                if a.max_loads and self.browser.loads + LOADS.get(kind, 2) > a.max_loads:
                    print(f'page-load budget reached ({self.browser.loads}/{a.max_loads}); stopping', flush=True); return 0
                bv = bvs[k % len(bvs)]; k += 1
                for attempt in range(3):
                    try:
                        self.connect()
                        rec = self.one(kind, i, bv)
                        mm = rec['metrics']
                        show = ['responseStart', 'fcp', 'lcp', 'playerVideo', 'firstFrame', 'frameAfterVideoEl', 'hydration', 'btrTabs', 'firstCard', 'cls.ours', 'loaf.blocking',
                                'root.pre.writes', 'net.ours500.seg-ours.n', 'net.ours500.seg-ours.hosts', 'net.preHyd.seg-ours.kb', 'delay.extHeld', 'api.0to4s.p50', 'quick.openToPaint',
                                'refresh.toPaint.p50', 'scroll.skeletonMs', 'exit.aheadS', 'play.droppedPct', 'bfcache.hit', 'mem.rendererRssMB']
                        line = ' '.join(f'{s}={mm[s]}' for s in show if s in mm)
                        extra = ''
                        if rec.get('prerender'): extra = ' outcome=' + str(rec['prerender'].get('outcome'))
                        if (rec.get('probes', {}).get('refresh') or {}).get('skip'): extra += ' refresh-skipped=' + rec['probes']['refresh']['skip']
                        print(f'[{kind} {i} {bv}] loads={self.browser.loads} {line}{extra}', flush=True)
                        break
                    except Gone as e:
                        print(f'[{kind} {i}] browser connection lost ({e}); waiting 15 s for a relaunch', flush=True)
                        self.lost(); time.sleep(15)
                    except CDPError as e:
                        # Not repeated: a page load that failed for a page reason would fail again, and costs B站 a load.
                        print(f'[{kind} {i}] error (not retried): {str(e)[:200]}', flush=True)
                        break
                time.sleep(a.gap)
        return 0


def parse(argv=None):
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument('--page', default='video', help='comma list: video, click, home, refresh, scroll, seek, quick, hover, bfcache, prerender')
    p.add_argument('-n', type=int, default=3, help='runs per page kind')
    p.add_argument('--bv', help='comma list of BV ids (default: the baseline set)')
    p.add_argument('--cdp', default='http://localhost:9333', help='DevTools HTTP endpoint of the browser to drive')
    p.add_argument('--ext-dir', help='the extension directory that browser loaded (a variant build carries BTR_VARIANT.json)')
    p.add_argument('--variant', help='label for the loaded build when --ext-dir is not a variant build')
    p.add_argument('--out', help='output directory (default scripts/speed/out/<time>-<pages>)')
    p.add_argument('--viewport', default='emulate', choices=['emulate', 'window'],
                   help='emulate: --width x --height with focus emulation (the baseline); window: the window as it is (prerender always)')
    p.add_argument('--slot', type=int, default=2); p.add_argument('--width', type=int, default=1728); p.add_argument('--height', type=int, default=1000)
    p.add_argument('--home-wait', type=float, default=5, help='seconds on the homepage before a card click')
    p.add_argument('--gap', type=float, default=4, help='seconds between runs (be gentle with Bilibili)')
    p.add_argument('--max-loads', type=int, default=0, help='stop before exceeding this many page loads')
    p.add_argument('--trace', action='store_true', help='record a Chrome trace for the first 8 s (style/layout/script/GPU)')
    p.add_argument('--hold', type=float, default=0, help='keep the page open until this many seconds (whole-visit totals, e.g. 60)')
    p.add_argument('--exit-at', type=float, default=0, help='read the buffer ahead of the playhead at this second (e.g. 10)')
    p.add_argument('--playback', default='none', choices=['none', 'controls', 'hidden'], help='10 s of dropped-frame counting')
    p.add_argument('--seek', action='store_true', help='video: back-seek, +30 s skip, far seek')
    p.add_argument('--bfcache', action='store_true', help='click: go Back to the homepage afterwards')
    p.add_argument('--scroll-comments-at', type=int, default=0, metavar='MS',
                   help='video/click: scroll the comments into view at MS (the baseline did 3000 in direct run 2); summarized as <kind>-scroll<S>s')
    p.add_argument('--quick', action='store_true'); p.add_argument('--refresh', type=int, default=0)
    p.add_argument('--scroll', type=float, default=0); p.add_argument('--hover', type=int, default=0)
    p.add_argument('--spec', default='moderate', choices=['moderate', 'immediate', 'eager', 'conservative'])
    p.add_argument('--discard', type=int, default=0, help='prerender: the first N attempts are discarded instead of activated')
    p.add_argument('--history-probe', action='store_true', help='prerender: read-only history check around discarded attempts')
    p.add_argument('--prerender-wait', type=float, default=10); p.add_argument('--hold-prerender', type=float, default=3)
    p.add_argument('--after-activation', type=float, default=7)
    a = p.parse_args(argv)
    if not a.out:
        a.out = os.path.join(HERE, 'out', datetime.datetime.now().strftime('%Y%m%d-%H%M%S') + '-' + a.page.replace(',', '+'))
    return a


if __name__ == '__main__':
    args = parse()
    r = Runner(args)
    code = 0
    try:
        code = r.main()
    finally:
        try:
            s = aggregate.summarize(args.out)
            print(aggregate.table(s))
            print('wrote', os.path.join(args.out, 'summary.json'))
        except Exception as e:
            print('aggregate failed:', repr(e)[:200])
        if r.browser: r.browser.close()
    sys.exit(code)
