"""Interaction probes: each one arms a listener in the page, performs a trusted input through CDP (Input.*), and
reads back what the page did. Read-only toward the account: nothing here posts, likes, follows or changes a setting.
A probe that would change a setting (e.g. the homepage mode switch while in 往下刷 mode) skips itself and says why.
"""
import time

COLLECT = r"""
(() => {
  const S = window.__spd || {};
  const nav = performance.getEntriesByType('navigation')[0] || {};
  const bc = document.querySelector('bili-comments');
  return {url: location.href, timeOrigin: performance.timeOrigin, marks: S.marks, fcp: S.fcp, lcp: S.lcp, loaf: S.loaf, cls: S.cls, ev: S.ev,
    root: S.root, ms: S.ms, pageshow: S.pageshow, firstInput: S.firstInput, errors: S.errors, prerenderingAtStart: S.prerenderingAtStart,
    nav: {type: nav.type, responseStart: Math.round(nav.responseStart || 0), requestStart: Math.round(nav.requestStart || 0),
      dcl: Math.round(nav.domContentLoadedEventEnd || 0), load: Math.round(nav.loadEventEnd || 0), activationStart: Math.round(nav.activationStart || 0),
      transferSize: nav.transferSize, decodedBodySize: nav.decodedBodySize, deliveryType: nav.deliveryType,
      notRestoredReasons: nav.notRestoredReasons ? JSON.parse(JSON.stringify(nav.notRestoredReasons)) : null},
    threads: bc && bc.shadowRoot ? bc.shadowRoot.querySelectorAll('bili-comment-thread-renderer').length : -1,
    video: S.videoState ? S.videoState() : null, slate: document.documentElement.getAttribute('data-btr-slate'),
    now: Math.round(performance.now()), title: document.title.slice(0, 60), vw: [innerWidth, innerHeight], focus: document.hasFocus(),
    // What a variant build's shims did (absent in normal builds): the causal checks are judged only when they acted.
    variantState: {delayFrame: globalThis.__spdDelayFrame || null, noCss: typeof globalThis.__spdNoCss === 'function' ? globalThis.__spdNoCss() : null,
      holdTelemetry: globalThis.__spdHoldTelemetry || null}};
})()
"""

# ---------------------------------------------------------------- quick panel: Alt+T → panel painted
# Shared by the paint probes. afterPaint(cb): called from a rAF callback, posts a task that runs right after that
# frame's rendering update (the main-thread paint of everything done before it), and passes its time. A second rAF
# instead would add a whole frame: the old double-rAF stamp put a floor of two frame intervals under every probe.
# frameInterval(cb): the display's frame interval (median rAF delta over 6 frames), recorded with every probe so a
# target in ms can be read in frames.
PAINT_HELPERS = r"""
  const afterPaint = cb => { const ch = new MessageChannel(); ch.port1.onmessage = () => cb(performance.now()); ch.port2.postMessage(0); };
  // withFrame(P, res): resolve once the frame interval is known (the timings are already taken by then).
  const withFrame = (P, res) => r => { const go = () => (P.frameMs || performance.now() > P.fmEnd ? res({...r, frameMs: P.frameMs}) : setTimeout(go, 20)); P.fmEnd = performance.now() + 1000; go(); };
  const frameInterval = cb => { const d = []; let last = null;
    const f = t => { if (last != null) d.push(t - last); last = t; if (d.length < 6) requestAnimationFrame(f); else cb(Math.round(d.sort((a, b) => a - b)[3] * 10) / 10); };
    requestAnimationFrame(f); };
"""

QUICK_ARM = r"""
() => {
""" + PAINT_HELPERS + r"""
  // Alt+T is a chrome.commands shortcut: Chrome takes the key and the service worker messages the content script, so
  // the page usually never sees a keydown. The clock therefore starts when the probe is armed, right before the
  // harness presses the key (one CDP round trip, a few ms, early); a keydown that does reach the page refines it.
  const P = window.__spdQuick = {t0: performance.now()};
  frameInterval(ms => { P.frameMs = ms; });
  P.done = new Promise(res => {
    addEventListener('keydown', e => { if (e.altKey && e.code === 'KeyT') P.t0 = e.timeStamp; }, {capture: true, once: true});
    const end = performance.now() + 4000;
    const tick = () => {
      const host = document.getElementById('btr-quick'), panel = host && host.shadowRoot && host.shadowRoot.querySelector('.panel');
      if (panel && panel.isConnected && panel.getBoundingClientRect().height > 40) {
        // Seen in this frame's rAF, so it is painted in this frame: a task posted now runs right after that paint.
        const tDom = performance.now();
        afterPaint(t => withFrame(P, res)({openToDom: Math.round(tDom - P.t0), openToPaint: Math.round(t - P.t0)}));
        return;
      }
      if (performance.now() > end) return res({error: 'panel did not open within 4 s', host: !!host});
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  return true;
}
"""


def quick(tab):
    tab.call(QUICK_ARM)
    tab.key('t', 'KeyT', 84, modifiers=1)  # Alt+T
    r = tab.eval('window.__spdQuick.done', await_promise=True, timeout=8)
    time.sleep(0.4)
    if r and not r.get('error'): tab.key('t', 'KeyT', 84, modifiers=1); time.sleep(0.3)  # the same shortcut closes it
    return r


# ---------------------------------------------------------------- 换一批: press → new grid painted
REFRESH_FIND = r"""
() => {
  const vis = b => { const r = b.getBoundingClientRect(); return r.width > 10 && r.height > 10 && r.bottom > 0 && r.top < innerHeight && b.checkVisibility(); };
  const roots = [document]; for (const h of document.querySelectorAll('*')) if (h.shadowRoot) roots.push(h.shadowRoot);
  let pick = null, why = 'no 换一批 control on screen';
  for (const r of roots) {
    // Masthead mode switch: in 换一批 mode its pressed segment swaps the batch. Unpressed = 往下刷 mode: pressing it
    // would change the homepage mode setting, so it is never pressed.
    for (const b of r.querySelectorAll('.modes button')) if (/换一批/.test(b.textContent)) {
      if (b.getAttribute('aria-pressed') === 'true') { if (vis(b)) pick = pick || b; } else why = 'homepage is in 往下刷 mode (pressing would change the mode setting)';
    }
    for (const b of r.querySelectorAll('button.refresh')) if (vis(b) && !b.disabled) pick = pick || b;
  }
  if (!pick && why.startsWith('no')) for (const b of document.querySelectorAll('.feed-roll-btn button, button.roll-btn, .flexible-roll-btn button')) if (vis(b)) { pick = b; break; }
  if (!pick) return {skip: why};
  const rc = pick.getBoundingClientRect();
  return {x: rc.left + rc.width / 2, y: rc.top + rc.height / 2, label: pick.textContent.trim().slice(0, 20)};
}
"""

REFRESH_ARM = r"""
() => {
""" + PAINT_HELPERS + r"""
  const cards = () => { const out = [];
    for (const a of document.querySelectorAll('.bili-video-card a[href*="/video/"], .feed-card a[href*="/video/"]')) {
      const r = a.getBoundingClientRect(); if (r.width > 50 && r.bottom > 0 && r.top < innerHeight) { const h = a.href.split('?')[0]; if (!out.includes(h)) out.push(h); }
      if (out.length >= 12) break; }
    return out; };
  const before = cards();
  const P = window.__spdRefresh = {};
  frameInterval(ms => { P.frameMs = ms; });
  P.done = new Promise(res => {
    const armed = setTimeout(() => { removeEventListener('pointerdown', onDown, true); res({error: 'the press never reached the page'}); }, 6000);
    const onDown = e => {
      clearTimeout(armed); removeEventListener('pointerdown', onDown, true);
      // The clock starts at pointerup: a button acts on click, which follows it at once, while the time the button
      // is held down (a CDP round trip here, ~100 ms for a person) is not the page's. pressMs keeps that gap.
      let t0 = e.timeStamp; const tDown = e.timeStamp, end = performance.now() + 8000;
      addEventListener('pointerup', u => { t0 = u.timeStamp; }, {capture: true, once: true});
      // The last DOM write before the grid is seen changed (a microtask after it; the callback does no layout).
      let tMut = null;
      const mo = new MutationObserver(() => { tMut = performance.now(); });
      mo.observe(document.body || document.documentElement, {childList: true, subtree: true, attributes: true, attributeFilter: ['href', 'src']});
      // Checked in each frame's rAF, after that frame's tasks and before its paint: the frame in which the change is
      // first seen is the frame that paints it, and afterPaint stamps the end of that paint.
      const tick = () => {
        const now = cards(), fresh = now.filter(h => !before.includes(h)).length;
        if (now.length >= Math.min(6, before.length) && fresh >= Math.ceil(Math.min(before.length, now.length) / 2)) {
          mo.disconnect();
          const tChange = tMut != null ? tMut : performance.now();
          afterPaint(t => {
            const idleWait = () => { const busy = document.querySelector('[aria-busy="true"]') || [...document.querySelectorAll('*')].some(h => h.shadowRoot && h.shadowRoot.querySelector('[aria-busy="true"]'));
              if (!busy || performance.now() > end) withFrame(P, res)({toChange: Math.round(tChange - t0), toPaint: Math.round(t - t0), toIdle: Math.round(performance.now() - t0), pressMs: Math.round(t0 - tDown), fresh, n: now.length});
              else setTimeout(idleWait, 50); };
            idleWait();
          });
          return;
        }
        if (performance.now() > end) { mo.disconnect(); return res({error: 'grid did not change within 8 s', before: before.length, now: cards().length}); }
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    };
    addEventListener('pointerdown', onDown, true);
  });
  return before.length;
}
"""


def refresh(tab, presses=2, gap=2.5):
    out = {'presses': []}
    for i in range(presses):
        f = tab.call(REFRESH_FIND)
        if f.get('skip'):
            out['skip'] = f['skip']; break
        tab.call(REFRESH_ARM)
        tab.click(f['x'], f['y'])
        r = tab.eval('window.__spdRefresh.done', await_promise=True, timeout=16)
        r['label'] = f.get('label')
        out['presses'].append(r)
        if r.get('error'): break
        time.sleep(gap)
    return out


# ---------------------------------------------------------------- fast scroll: skeleton time on screen
SCROLL_ARM = r"""
(ms) => {
  const SEL = '.bili-video-card__skeleton, .btr-skel, .floor-skeleton, .bili-video-card.is-loading';
  const P = window.__spdScroll = {};
  window.__spd.frames.start();
  const t0 = performance.now(), loaf0 = (window.__spd.loaf || []).length;
  let skel = 0, run = 0, longest = 0, last = t0;
  P.done = new Promise(res => {
    const tick = t => {
      const dt = t - last; last = t;
      let seen = false;
      for (const n of document.querySelectorAll(SEL)) { const r = n.getBoundingClientRect();
        if (r.width > 20 && r.height > 20 && r.bottom > 0 && r.top < innerHeight && n.checkVisibility({checkOpacity: true, checkVisibilityCSS: true})) { seen = true; break; } }
      if (seen) { skel += dt; run += dt; longest = Math.max(longest, run); } else run = 0;
      if (t - t0 < ms) requestAnimationFrame(tick);
      else res({durMs: Math.round(t - t0), skeletonMs: Math.round(skel), longest: Math.round(longest), frames: window.__spd.frames.stop(),
        loaf: (window.__spd.loaf || []).slice(loaf0), y: Math.round(scrollY)});
    };
    requestAnimationFrame(tick);
  });
  return {vh: innerHeight, w: innerWidth};
}
"""


def scroll(tab, seconds=6, vh_per_s=3):
    v = tab.call(SCROLL_ARM, int(seconds * 1000))
    step = 0.05
    dy = v['vh'] * vh_per_s * step
    end = time.time() + seconds
    while time.time() < end:
        tab.send('Input.dispatchMouseEvent', {'type': 'mouseWheel', 'x': v['w'] / 2, 'y': v['vh'] / 2, 'deltaX': 0, 'deltaY': dy})
        time.sleep(step)
    return tab.eval('window.__spdScroll.done', await_promise=True, timeout=seconds + 10)


# ---------------------------------------------------------------- seek: back in buffer, +30 s skip, far seek
SEEK = r"""
async (steps) => {
  const v = document.querySelector('.bpx-player-container video, #bilibili-player video') || document.querySelector('video');
  if (!v) return {error: 'no video'};
  const out = [];
  const wait = (ms) => new Promise(r => setTimeout(r, ms));
  for (const [name, how] of steps) {
    const dur = v.duration || 0, cur = v.currentTime;
    // far: 55 % of the video, or 85 % when 55 % lies within 20 s of the playhead (resumed videos)
    const to = how === 'back' ? Math.max(0, cur - 3) : how === 'skip' ? cur + 30 : Math.abs(dur * 0.55 - cur) > 20 ? dur * 0.55 : dur * 0.85;
    if (!dur || to >= dur - 2) { out.push({name, skip: 'too short'}); continue; }
    const inBuf = (() => { for (let i = 0; i < v.buffered.length; i++) if (v.buffered.start(i) <= to && to < v.buffered.end(i) - 0.5) return true; return false; })();
    let waiting = 0, wStart = null;
    const onW = () => { wStart = performance.now(); }, onP = () => { if (wStart != null) { waiting += performance.now() - wStart; wStart = null; } };
    v.addEventListener('waiting', onW); v.addEventListener('playing', onP); v.addEventListener('canplay', onP);
    const t0 = performance.now();
    const seeked = new Promise(r => v.addEventListener('seeked', () => r(performance.now()), {once: true}));
    const frame = new Promise(r => { if (!v.requestVideoFrameCallback) return r(null);
      const want = (n, m) => (Math.abs(m.mediaTime - to) < 3 ? r(performance.now()) : v.requestVideoFrameCallback(want)); v.requestVideoFrameCallback(want); });
    v.currentTime = to;
    const ts = await Promise.race([seeked, wait(8000).then(() => null)]);
    const tf = await Promise.race([frame, wait(8000).then(() => null)]);
    if (wStart != null) waiting += performance.now() - wStart;
    v.removeEventListener('waiting', onW); v.removeEventListener('playing', onP); v.removeEventListener('canplay', onP);
    out.push({name, from: +cur.toFixed(1), to: +to.toFixed(1), inBuffer: inBuf, toSeeked: ts && Math.round(ts - t0), toFrame: tf && Math.round(tf - t0), waitingMs: Math.round(waiting), paused: v.paused});
    await wait(2500);
  }
  return {steps: out};
}
"""


def seek(tab):
    return tab.call(SEEK, [['back', 'back'], ['skip', 'skip'], ['far', 'far']], timeout=60)


# ---------------------------------------------------------------- playback: dropped frames with controls shown/hidden
PLAYER_RECT = r"""
() => { const a = document.querySelector('.bpx-player-video-area, .bpx-player-container, #bilibili-player');
  if (!a) return null; const r = a.getBoundingClientRect(); return {x: r.left, y: r.top, w: r.width, h: r.height}; }
"""


def playback(tab, seconds=10, controls=True):
    r = tab.call(PLAYER_RECT)
    if not r: return {'error': 'no player'}
    q0 = tab.eval('window.__spd.videoState()')
    tab.eval('window.__spd.frames.start(), 1')
    end = time.time() + seconds; i = 0
    while time.time() < end:
        if controls:  # keep the control bar up: small moves over the picture every 0.7 s
            tab.mouse('mouseMoved', r['x'] + r['w'] * 0.5 + (i % 2) * 8, r['y'] + r['h'] * 0.6)
        elif i == 0:
            tab.mouse('mouseMoved', 5, 5)
        i += 1; time.sleep(0.7)
    frames = tab.eval('window.__spd.frames.stop()')
    q1 = tab.eval('window.__spd.videoState()')
    return {'controls': controls, 'seconds': seconds, 'q0': (q0 or {}).get('q'), 'q1': (q1 or {}).get('q'), 'frames': frames,
            'res': [(q1 or {}).get('w'), (q1 or {}).get('h')]}


# ---------------------------------------------------------------- hover over cards (INP-like event timing for hover)
CARD_RECTS = r"""
(n) => { const out = [];
  for (const a of document.querySelectorAll('.bili-video-card a.bili-video-card__image--link[href*="/video/"], .feed-card a[href*="/video/"]')) {
    const r = a.getBoundingClientRect(); if (r.width > 100 && r.top > 60 && r.bottom < innerHeight - 20 && !a.closest('[data-btr-ad]')) out.push({x: r.left + r.width / 2, y: r.top + r.height / 2});
    if (out.length >= n) break; }
  return out; }
"""


def hover(tab, cards=3, dwell=0.3):
    t0 = tab.now()
    for p in tab.call(CARD_RECTS, cards):
        tab.mouse('mouseMoved', p['x'], p['y']); time.sleep(dwell)
        tab.mouse('mouseMoved', 5, 5); time.sleep(0.25)
    t1 = tab.now()
    return {'ev': tab.eval(f'(window.__spd.ev || []).filter(e => e.t >= {t0} && e.t <= {t1})'), 'from': t0, 'to': t1}


# ---------------------------------------------------------------- history safety probe (read-only)
HISTORY = r"""
async (bvs) => {
  // B站's own history page makes this call. Only the BVs under test are returned; nothing else leaves the page.
  const r = await fetch('https://api.bilibili.com/x/web-interface/history/cursor?ps=30&type=archive', {credentials: 'include'});
  if (r.status === 412) return {status: 412};
  const j = await r.json();
  if (j.code !== 0) return {status: r.status, code: j.code};
  const hits = {};
  for (const it of (j.data && j.data.list) || []) { const bv = it.history && it.history.bvid; if (bvs.includes(bv)) hits[bv] = it.view_at; }
  return {status: r.status, code: 0, n: ((j.data && j.data.list) || []).length, hits};
}
"""


def history(tab, bvs):
    return tab.call(HISTORY, list(bvs), timeout=15)
