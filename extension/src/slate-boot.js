/* 场记 • www, isolated document_start. Synchronously mirror the layout and theme for
 * first paint. Same-tab navigation hands the clicked cover, playback geometry and
 * capsule to the next document. On return, use the original card in BFCache or
 * its saved screen position while the feed is restored. Extra UI stays outside
 * B 站's Vue tree. See slate.css for the motion tokens and reduced-motion path. */
(function () {
  'use strict';
  const core = globalThis.__BTR_SLATE_CORE__, site = globalThis.__BTR_BILIBILI_SITE__, ui = globalThis.__BTR_UI__;
  if (!core || window.top !== window || globalThis.__BTR_SLATE__) return;

  const FLAGS = 'btr-slate-flags', HANDOFF = 'btr-slate-handoff', BACK = 'btr-slate-back', HANDOFF_MS = 12000;
  // The opened card's place on the homepage (per tab), for a Back that does not come from the back/forward cache.
  const RETURN = 'btr-slate-return';
  // The video layout's settings the landing spot depends on, mirrored like FLAGS: the cover flies before studio.js
  // (document_idle) has read them.
  // studioHidden: whether the UP card and the toolbar show at all decides the byline before the first frame.
  const LAYOUT = 'btr-slate-layout', LAYOUT_KEYS = ['studioEnabled', 'studioSide', 'studioTitle', 'studioRail', 'studioHidden'];
  // The capsule's width once B 站's full header has mounted, so the server-rendered mini header does not grow in steps.
  const DOCK_W = 'btr-slate-dock-w';
  // Where the full header's search field starts in the capsule (px from its left edge): its well is drawn there until
  // B 站's own comes in.
  const DOCK_SEARCH = 'btr-slate-dock-search';
  // Where the full header's brand, entry icons and avatar sit in the capsule, and the icons themselves (slate-core
  // faceParts): drawn there from the first frame until B 站's own are in.
  const DOCK_FACE = 'btr-slate-dock-face';
  const html = document.documentElement;
  // Easing from the motion tokens (slate.css: springs sampled into linear()), the literal only where the sheet is missing.
  const tok = (name, fb) => getComputedStyle(html).getPropertyValue(name).trim() || fb;
  /* The frame pass the video page's scripts share (studio-core.js, loaded just before this file: every read of a frame
   * first, then every write, so B 站's page is laid out once for all of them), and its queue for work that can wait. */
  const FRAME = globalThis.__BTR_FRAME__ || {request: (key, job) => requestAnimationFrame(() => job.write?.(job.read?.())), later: fn => setTimeout(fn, 1)};
  // Leftovers of earlier versions: a 14-day, every-tab new-tab switch and a per-tab count of missed cache restores.
  // Cleared a few seconds on, not in the task that decides the first frame.
  setTimeout(() => { try { localStorage.removeItem('btr-slate-no-bfcache'); sessionStorage.removeItem('btr-slate-misses'); sessionStorage.removeItem('btr-slate-left-home'); } catch (_) {} }, 5000);
  /* The capsule's place, slate.css's :root tokens --sl-dock-top and --sl-dock-h (slate.test.cjs keeps them in step):
   * constants there, so the first frame's layout is worked out without asking for the page's style in the
   * document_start task (K6), which would build the style of every stylesheet right there. */
  const DOCK_TOP = 16, DOCK_H = 56;
  const listeners = new Set();
  const studioCore = globalThis.__BTR_STUDIO_CORE__;
  // The two mirrors as last read or written: each is rewritten only when what it holds would change.
  let mirrored = null, laidOut = null;
  let s = core.settings(read()), kind = '', motionStyle = null;
  let layout = studioCore?.settings ? studioCore.settings(readLayout()) : {studioEnabled: true, studioSide: 'left', studioTitle: 'compact', studioRail: 0, studioHidden: []};

  function read() { try { mirrored = localStorage.getItem(FLAGS); return JSON.parse(mirrored || 'null') || {}; } catch (_) { return {}; } }
  function mirror() { const t = JSON.stringify(s); if (t === mirrored) return; try { localStorage.setItem(FLAGS, t); mirrored = t; } catch (_) {} }
  function readLayout() { try { laidOut = localStorage.getItem(LAYOUT); return JSON.parse(laidOut || 'null') || {}; } catch (_) { return {}; } }
  function mirrorLayout(raw) {
    if (!studioCore?.settings) return;
    const next = studioCore.settings({...layout, ...raw});
    layout = next;
    const t = JSON.stringify(Object.fromEntries(LAYOUT_KEYS.map(k => [k, next[k]])));
    if (t === laidOut) return;
    try { localStorage.setItem(LAYOUT, t); laidOut = t; } catch (_) {}
  }
  const path = () => site ? site.withoutLanguage(location.pathname) : location.pathname;
  const reduced = () => ui?.reduced?.matches || (typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches);
  const moving = () => s.slateEnabled && s.slateMotion && !reduced();
  /** A motion token from slate.css in ms ("520ms" / ".52s"), or the fallback before the stylesheet is in. Tokens are
   * constants, so each is read once: a later read can land inside B 站's task after it changed the page (the header
   * mounting) and would make the browser work out the whole page's style right there. */
  const tokens = new Map();
  function ms(name, fallback) {
    if (tokens.has(name)) return tokens.get(name);
    const v = getComputedStyle(html).getPropertyValue(name).trim();
    const n = parseFloat(v);
    if (!Number.isFinite(n)) return fallback;
    tokens.set(name, v.endsWith('ms') ? n : n * 1000);
    return tokens.get(name);
  }
  const dock = () => document.querySelector('.bili-header__bar');
  /* The capsule's trailing slot (ui-kit.js, our node over the bar's end): named with the bar as the page is captured,
   * so the leaving page's ring travels with its capsule instead of staying behind in the page's picture. The arriving
   * page names its own (ui-kit.js, under html[data-btr-vt]). */
  const slot = () => document.getElementById('btr-quick-slot');
  const named = new Map();
  function name(el, n) {
    if (!el) return;
    if (!named.has(el)) named.set(el, el.style.viewTransitionName);
    el.style.viewTransitionName = n;
  }
  /* C10: every <html> attribute and custom-property write of this script goes through one of two doors (each write to
   * <html> rechecks the whole page's style):
   *   put(attrs, vars)       now: at document_start (nothing laid out yet, and the first frame has it), in a view
   *                          transition's own events (the new page is captured right after), and for a decision a rule
   *                          or another script waits on at once.
   *   rootWrite(attrs, vars) staged into the shared frame pass (__BTR_FRAME__.root, studio-core.js), written with every
   *                          other script's at its end, unchanged values skipped: what the parser lays down and what a
   *                          pass measured.
   * {name: value}; null or false removes; '' is a bare attribute. Variables go before attributes, so an attribute that
   * shows something finds its sizes in place. Inside once(fn) every put() is gathered and written at its end (last
   * value wins): a handler that sheds one state and takes on another writes each name once. */
  let gather = null;
  function once(fn) {
    if (gather) return fn();
    gather = {attrs: {}, vars: {}};
    try { return fn(); } finally { const g = gather; gather = null; put(g.attrs, g.vars); }
  }
  // Several variables at once go in as one style attribute: built on a detached declaration from <html>'s own inline
  // style, so B 站's inline properties stay as they are, and the page sees one change instead of one per variable.
  let scratch = null;
  // Position the snapshots in their own tree. Writing these four values on
  // <html> invalidates the whole feed twice, at reveal and at cleanup.
  const snapshotKeys = ['--sl-m-ox', '--sl-m-oy', '--sl-m-dock-dx', '--sl-m-dock-dy'];
  let snapshotStyle = null;
  const positions = new Map();
  function snapshots(vars) {
    const ordinary = {...vars};
    for (const k of snapshotKeys) {
      if (!(k in ordinary)) continue;
      const v = ordinary[k];
      if (v) positions.set(k, v); else positions.delete(k);
      delete ordinary[k];
    }
    if (positions.size) {
      snapshotStyle ||= document.createElement('style');
      snapshotStyle.textContent = `html[data-btr-vt]::view-transition{${[...positions].map(([k, v]) => k + ':' + v).join(';')}}`;
      if (!snapshotStyle.isConnected) (document.head || html).append(snapshotStyle);
    } else {
      snapshotStyle?.remove();
      snapshotStyle = null;
    }
    return ordinary;
  }
  function put(attrs = {}, vars = {}) {
    if (gather) { Object.assign(gather.attrs, attrs); Object.assign(gather.vars, vars); return; }
    if (snapshotKeys.some(k => k in vars)) vars = snapshots(vars);
    // Only the incoming dock has individually moving parts. A wildcard
    // selector depending on an <html> flag would rematch every descendant.
    if (attrs['data-btr-vt-dock'] === '') for (const node of named.keys()) {
      if (node.style.viewTransitionName === 'btr-dock') node.setAttribute('data-btr-slate-vt', 'ride');
    }
    const off = v => v == null || v === false || v === '';
    const moved = Object.entries(vars).filter(([k, v]) => off(v) ? !!html.style.getPropertyValue(k) : html.style.getPropertyValue(k) !== v);
    if (moved.length === 1) { const [k, v] = moved[0]; if (off(v)) html.style.removeProperty(k); else html.style.setProperty(k, v); }
    else if (moved.length > 1) {
      scratch ||= document.createElement('i').style;
      scratch.cssText = html.style.cssText;
      for (const [k, v] of moved) { if (off(v)) scratch.removeProperty(k); else scratch.setProperty(k, v); }
      html.setAttribute('style', scratch.cssText);
    }
    for (const [k, v] of Object.entries(attrs)) {
      if (v == null || v === false) { if (html.hasAttribute(k)) html.removeAttribute(k); } else if (html.getAttribute(k) !== v) html.setAttribute(k, v);
    }
  }
  // Without the shared pass (studio-core.js missing: never expected on www pages) the staged writes go out at the next
  // frame, or after a moment in a hidden tab.
  const rootQ = {attrs: {}, vars: {}};
  let rootQueued = null;
  function rootFlush() {
    if (!rootQueued) return;
    cancelAnimationFrame(rootQueued.f); clearTimeout(rootQueued.t); rootQueued = null;
    const {attrs, vars} = rootQ;
    rootQ.attrs = {}; rootQ.vars = {};
    put(attrs, vars);
  }
  function rootWrite(attrs = {}, vars = {}) {
    if (typeof FRAME.root === 'function' && FRAME.rootKeepsEmpty) { FRAME.root(attrs, vars); return; }
    Object.assign(rootQ.attrs, attrs); Object.assign(rootQ.vars, vars);
    rootQueued ||= {f: requestAnimationFrame(rootFlush), t: setTimeout(rootFlush, 100)};
  }
  /* The view transition's direction (slate.css <html data-btr-vt=open|back|late>). On a machine with little memory
   * (navigator.deviceMemory under 8 GB) <html data-btr-vt-lite> goes with it: slate.css then skips the focus effect
   * on the departing frame, and the poster dissolves without an extra layer. */
  const LITE = Number(navigator.deviceMemory) > 0 && Number(navigator.deviceMemory) < 8;
  // A restored tab may still be halfway through the press or hover.
  // View-transition surfaces have unscaled CSS dimensions. Invert the
  // cover's centre scale and lift once, keeping subpixel row heights.
  function coverPose(r, cs) {
    const m = cs.transform === 'none' ? new DOMMatrixReadOnly() : new DOMMatrixReadOnly(cs.transform);
    const w = r.width / (m.a || 1), h = r.height / (m.d || 1);
    const x = r.left + r.width / 2, y = r.top + r.height / 2;
    const rt = parseFloat(cs.borderTopLeftRadius), rb = parseFloat(cs.borderBottomLeftRadius);
    return {
      at: {x, y, l: r.left, t: r.top, w: r.width, h: r.height, rt: rt * m.a, rb: rb * m.a},
      rest: {l: x - m.e - w / 2, t: y - m.f - h / 2, w, h, rt, rb}
    };
  }
  // A lead has its own coloured title and play button below the picture.
  // Capture that layer separately. Fading the parent on the way back also
  // fades its nested cover, exposing a blurred video until the last frame.
  function caption(card, returning = false) {
    if (LITE || !card?.isConnected || !card.closest('[data-btr-hero]')) return null;
    // Read with the cover, before assigning any transition names.
    const title = returning && card.querySelector('.bili-video-card__info--tit a');
    const top = title ? title.getBoundingClientRect().top : null;
    name(card, 'btr-caption');
    return top;
  }
  const vtMark = v => put({'data-btr-vt': v, 'data-btr-vt-lite': LITE ? '' : null});
  function unname() {
    for (const [node, previous] of named) {
      node.style.viewTransitionName = previous; node.removeAttribute('data-btr-slate-vt');
    }
    named.clear();
    put({'data-btr-vt': null, 'data-btr-vt-lite': null, 'data-btr-vt-dock': null, 'data-btr-vt-set': null, 'data-btr-vt-wait': null}, {'--sl-m-ox': null, '--sl-m-oy': null, '--sl-m-dock-dx': null, '--sl-m-dock-dy': null});
  }
  /** Skip a transition without leaving its promises rejected and unhandled (a console error each time). */
  function skip(vt) { if (!vt) return; vt.ready?.catch(() => {}); vt.finished?.catch(() => {}); vt.updateCallbackDone?.catch(() => {}); vt.skipTransition(); }
  const origin = (x, y) => put({}, {'--sl-m-ox': Math.round(x) + 'px', '--sl-m-oy': Math.round(y) + 'px'});

  function apply() {
    kind = core.page(path());
    const value = core.flag(s, kind);
    put({'data-btr-slate': value || null});
    // @view-transition is a document-level rule: it cannot be scoped by an attribute, so it is added or removed.
    if (moving() && !motionStyle) {
      motionStyle = document.createElement('style'); motionStyle.id = 'btr-slate-vt';
      motionStyle.textContent = '@view-transition{navigation:auto}';
      (document.head || html).append(motionStyle);
    } else if (!moving() && motionStyle) { motionStyle.remove(); motionStyle = null; }
    for (const f of listeners) { try { f(s, kind); } catch (_) {} }
    document.dispatchEvent(new CustomEvent('btr-slate-change'));
  }
  /* Every <html> write of the document_start task after the redesign flag (theme, early layout, rail tab, capsule
   * sizes, 速览 hold) is gathered and goes out as one style write in a microtask right after this script, still in the
   * task that decides the first frame (C10); it also ends the gathering if anything below throws. Queued before the
   * flag is written, it runs before the observers waiting for the flag hear of it (ui-kit.js's slot reads
   * --sl-dock-min). Nothing here reads back what it gathers: geometry() measures under data-btr-slate (ungathered)
   * and its own lent attributes, and the outline is planned a task later. */
  queueMicrotask(() => { const g = gather; gather = null; if (g) put(g.attrs, g.vars); });
  apply();
  gather = {attrs: {}, vars: {}};
  // Dark or light is ui-kit's one answer (T1: 深浅色, else B 站's choice from its markers or cookie, asked again when the
  // page comes back from the cache or out of a prerender): given at once at document_start, so the first frame wears
  // it, and synchronously on every change. A later change comes with <html data-btr-theme-flip> in the same write (no
  // colour transition starts, so nothing is seen half in the old theme), gone two frames on, or once B 站's swapped
  // bili-theme sheet has loaded (about 50 ms uncached; only its load event tells), 600 ms at most.
  let themed = false, flipping = 0, flipRun = 0;
  function flip(dark) {
    if (!themed || html.hasAttribute('data-btr-slate-dark') === !!dark) { themed = true; return {}; }
    cancelAnimationFrame(flipping);
    const run = ++flipRun;
    const sheets = [...document.querySelectorAll('link[rel~="stylesheet"][href*="bili-theme/"]')].filter(l => /bili-theme\/(light|dark)(?![\w-])/i.test(l.getAttribute('href') || ''));
    const loaded = sheets.length ? new Promise(r => {
      for (const l of sheets) { l.addEventListener('load', r, {once: true}); l.addEventListener('error', r, {once: true}); }
      setTimeout(r, 600);
    }) : null;
    const done = () => { if (run === flipRun) put({'data-btr-theme-flip': null}); };
    flipping = requestAnimationFrame(() => { flipping = requestAnimationFrame(() => { flipping = 0; if (loaded) loaded.then(done); else done(); }); });
    return {'data-btr-theme-flip': ''};
  }
  if (ui?.onTheme) ui.onTheme(dark => put({'data-btr-slate-dark': dark ? '' : null, ...flip(dark)}));
  // The back/forward-cache helper of the homepage and the video page (BroadcastChannels and IndexedDB work let go while
  // cached) is slate-bfcache.js, which the manifest runs in the page's own world before B 站's scripts; it reads the
  // settings mirrored above.

  const layoutDefaults = Object.fromEntries(LAYOUT_KEYS.map(k => [k, studioCore?.defaults?.[k]]).filter(([, v]) => v !== undefined));
  /* The stored settings confirm the mirror one task after document_start (the first frame is drawn from the mirror;
   * the answer comes back later anyway), and only a difference is acted on: the echo of unchanged settings used to
   * run every page's settings pass once more (K6, C10). */
  const fromStorage = v => {
    const next = core.settings(v), was = JSON.stringify(layout);
    mirrorLayout(v);
    const moved = JSON.stringify(next) !== JSON.stringify(s);
    s = next; mirror();
    if (moved) apply(); else if (JSON.stringify(layout) !== was) preLayout();
  };
  setTimeout(() => { try {
    chrome.storage.sync.get({...core.defaults, ...layoutDefaults}).then(fromStorage).catch(() => {});
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== 'sync') return;
      if (LAYOUT_KEYS.some(k => k in changes)) mirrorLayout(Object.fromEntries(LAYOUT_KEYS.filter(k => k in changes).map(k => [k, changes[k].newValue])));
      if (!Object.keys(changes).some(k => k in core.defaults)) return;
      const next = {...s};
      for (const k of Object.keys(changes)) if (k in core.defaults) next[k] = changes[k].newValue;
      s = core.settings(next); mirror(); apply();
    });
  } catch (_) { /* extension reloaded underneath this page */ } });
  // Single-page moves (video → video, homepage ↔ elsewhere on B 站's router). B 站 changes the address inside its own
  // long tasks (a request's callback): what follows a move is done at the next frame, where the style it costs is
  // worked out once with the frame's own instead of being forced in the middle of B 站's task. The frame is drawn
  // after it, so nothing is seen in between. A hidden tab gets no frames: a timer stands in.
  let applyQueued = null;
  function applySoon() {
    if (applyQueued) return;
    const run = () => { if (!applyQueued) return; cancelAnimationFrame(applyQueued.f); clearTimeout(applyQueued.t); applyQueued = null; apply(); };
    applyQueued = {f: requestAnimationFrame(run), t: setTimeout(run, 250)};
  }
  // The route bus of lifecycle.js (one Navigation API listener for every script); without it, our own listeners.
  const LC = globalThis.__BTR_LIFECYCLE__;
  if (LC?.onRoute) LC.onRoute(applySoon);
  else {
    if (globalThis.navigation?.addEventListener) navigation.addEventListener('navigatesuccess', applySoon);
    addEventListener('popstate', applySoon);
  }

  /* ---------- blanks: what waits is drawn as a blank, on the geometry it will have ----------
   * One node, #btr-sl-blank, holds a blank per waiting region (slate.css / slate-watch.css draw and retire them): the
   * video page's (from the first frame, anchored on B 站's own boxes) and the homepage's sheet (laid on the click from
   * the studio geometry). Built from a fixed table, with no layout reads. Four marks (.l text line, .w well, .c cover
   * well, .r rule) and the 场记板 meter, counted by slate.css from attributes the page already writes. 「脉络」 draws 12
   * rows, clipped to --btr-sl-outline-h. The rail's list waits for its kind (core.blankKind): 'pod' (40px rows under a
   * 合集 header), 'next' (144×81 cover wells, 97px cards), 'rows' (40px rows); blankKindLate() adds it once the rail's
   * text says. A blank goes on its animationend, the node with the last one. */
  const BW = [.78, .62, .9, .7, .84, .56, .74, .88, .66, .8, .6, .86];
  const cssPx = v => typeof v === 'number' ? v + 'px' : v;
  const bmark = (box, cls, x, y, w, h) => {
    const i = document.createElement('i');
    i.className = cls;
    i.style.cssText = `left:${cssPx(x)};top:${cssPx(y)};width:${cssPx(w)}` + (h ? `;height:${cssPx(h)}` : '');
    box.append(i);
    return i;
  };
  const bline = (box, x, base, w) => bmark(box, 'l', x, base, w);
  const bdiv = cls => { const d = document.createElement('div'); if (cls) d.className = cls; return d; };
  // A calm progress pill (one step of the load per sixth), not a clapper's stripes.
  function blankMeter() {
    const m = document.createElement('span'); m.className = 'bk-meter';
    m.append(document.createElement('b'));
    return m;
  }
  /* The real cards' own box (measured on the settled rail): cover 128x72 at the card's top-left + 8px, radius 8; info 12px
   * to its right (140px), two 20px title lines (second ~60%), one 16px meta line under them; pitch 95. The marks are
   * bars as thick as the text is tall, round-ended: title 12px on each 20px line, meta 10px on its 16px line. */
  const frac = f => 'calc((100% - 152px) * ' + f.toFixed(2) + ')';
  const bar = (box, x, y, w, h) => bmark(box, 'l t', x, y, w, h);
  function blankList(kind) {
    const list = bdiv('bk-list');
    const delay = (el, k) => { el.style.setProperty('--sk-d', (150 + Math.min(k, 9) * 30) + 'ms'); return el; };
    if (kind !== 'next') {
      if (kind === 'pod') { const h = bdiv(); h.style.height = '80px'; bar(h, 0, 21, 56, 12); bar(h, 0, 49, 88, 12); list.append(delay(h, 0)); }
      for (let k = 0; k < 22; k++) {
        const row = bdiv();
        bar(row, 6, 15, 8, 10); bar(row, 50, 15, Math.round(250 * BW[k % BW.length]), 10); bar(row, 'calc(100% - 37px)', 15, 33, 10);
        list.append(delay(row, k + 1));
      }
    } else {
      for (let k = 0; k < 10; k++) {
        const c = bdiv(), first = k === 0, t = first ? 39 : 0;   // the first row carries the 接下来 heading above its cover
        c.style.height = first ? '134px' : '95px';
        if (first) { c.style.marginTop = '8px'; bmark(c, 'r', 0, 0, '100%'); bar(c, 0, 14, 44, 12); }
        bmark(c, 'c', 0, 8 + t, 128, 72);
        bar(c, 140, 8 + t + 4, frac(.8 + .15 * BW[k % BW.length]), 12);
        bar(c, 140, 8 + t + 24, frac(.42 + .22 * BW[(k + 5) % BW.length]), 12);
        bar(c, 140, 8 + t + 47, frac(.3 + .12 * BW[(k + 2) % BW.length]), 10);
        list.append(delay(c, k));
      }
    }
    return list;
  }
  function blankRail(kind) {
    const r = bdiv('bk-rail'), ol = bdiv('bk-ol');
    bar(ol, 0, 8, 24, 12);
    const rows = bdiv('bk-olr'); ol.append(rows);
    for (let k = 0; k < 12; k++) { bar(rows, 6, 32 * k + 11, 33, 10); bar(rows, 50, 32 * k + 11, Math.round(150 * BW[(k + 3) % BW.length]), 10); }
    const st = bdiv('bk-strip');
    bar(st, 0, 14, 52, 12); bar(st, 70, 14, 40, 12);
    bmark(st, 'r', 0, 40, '100%');
    r.append(blankMeter(), ol, st);
    if (kind) r.append(blankList(kind));
    return r;
  }
  function blankSend() {
    const s = bdiv('bk-send');
    // Same inset, width cap and switch pitch as the native row it hands over to.
    bmark(s, 'l t', 2, 'calc(50% - 5px)', 70, 10);
    bmark(s, 'w o', 93, 'calc(50% - 12px)', 24, 24); bmark(s, 'w o', 129, 'calc(50% - 12px)', 24, 24);
    bmark(s, 'w', 'calc(100% - 2px - var(--sl-dm-span))', 'calc(50% - 18px)', 'var(--sl-dm-span)', 36);
    bmark(s, 'w w2', 'calc(100% - 67px)', 'calc(50% - 15px)', 62, 30);
    return s;
  }
  function blankByline() {
    const b = bdiv('bk-by');
    bmark(b, 'r', 0, 0, '100%');
    bmark(b, 'w o', 0, 12, 40, 40);
    bar(b, 52, 22, 96, 12); bar(b, 52, 42, 64, 10);
    return b;
  }
  function blankComments() {
    const c = bdiv('bk-cmt');
    bar(c, 0, 4, 28, 12); bar(c, 40, 4, 36, 12); bar(c, 88, 4, 60, 12);
    bmark(c, 'w o', 0, 47, 48, 48); bmark(c, 'w', 64, 46, 'calc(100% - 64px)', 50);
    for (let k = 0; k < 5; k++) {
      const y = 128 + 104 * k;
      bmark(c, 'w o', 0, y, 40, 40);
      bline(c, 56, y + 15, 64);
      bline(c, 56, y + 42, Math.round(900 * BW[k + 2] * .7));
      bline(c, 56, y + 68, 112);
    }
    return c;
  }
  const BLANK_PARTS = {send: blankSend, byline: blankByline, comments: blankComments};
  function btrBlank({kind = '', parts = ['send', 'byline', 'rail', 'comments']} = {}) {
    const n = document.createElement('div');
    n.id = 'btr-sl-blank';
    n.setAttribute('aria-hidden', 'true');
    if (kind) n.dataset.kind = kind;
    for (const p of parts) n.append(p === 'rail' ? blankRail(kind) : BLANK_PARTS[p]());
    n.addEventListener('animationend', e => {
      if (!/^sl-ld-(out|leave|gone)$/.test(e.animationName) || e.target.parentNode !== n) return;
      e.target.remove();
      if (!n.firstElementChild) n.remove();
    });
    return n;
  }
  /** The rail's list, once its kind is known: drawn once and faded in (.late); a later call changes nothing. */
  function blankKindLate(n, kind) {
    const r = n?.querySelector('.bk-rail');
    if (!r || n.dataset.kind || !kind) return;
    n.dataset.kind = kind;
    const l = blankList(kind); l.classList.add('late'); r.append(l);
  }

  /* ---------- homepage: press, open in this tab and hand the cover over ---------- */
  const VIDEO_LINK = /^https?:\/\/(?:www\.)?bilibili\.com\/(?:[a-z-]+\/)?video\/(BV[\w]{10}|av\d+)/i;
  const CARD = '.bili-video-card,.feed-card,.video-card,.bili-live-card,[data-btr-fill]';
  /** The clicked card's title, for the sheet laid on the click. */
  function titleOf(a) {
    const t = (kind === 'home' ? a.closest(CARD) || a : cardOf(a)).querySelector('.bili-video-card__info--tit' + (kind === 'home' ? '' : ',[class*=title]'));
    return (t?.getAttribute('title') || t?.textContent || a.getAttribute('title') || '').replace(/\s+/g, ' ').trim().slice(0, 120);
  }
  function coverOf(a) {
    const card = a.closest(CARD) || a;
    return card.querySelector('.bili-video-card__cover img,picture img,.v-img img,img');
  }
  // Press: the card sinks and the hover zoom lets go (slate.css, [data-btr-pressing]). Held through the navigation,
  // so the flight starts from the pressed card, not the hovered one.
  // Controls on a card that are not a way into the video: 稍后再看, 不感兴趣, our own card actions. A press on a hover
  // preview's own buttons (mute) is not one either: slate-home.css hides a playing preview under [data-btr-pressing], so
  // the cover that flies is the one under the pointer, and that must not happen for a press that only mutes it.
  // r15: www list pages hand over too, once slate-material.js has their sheet rules (listFlight). Other origins cannot.
  const LIST = /^\/(?:v\/|c\/|history|watchlater|account\/history|anime|guochuang|movie|tv|documentary|variety|mooc)/i;
  const flies = () => kind === 'home' || (kind === 'other' && !!ui?.effects?.listFlight && LIST.test(path()));
  const cardOf = a => kind === 'home' ? a.closest('.bili-video-card') : a.closest(CARD + ',.history-card,.rank-item,.video-item') || a;
  function coverFor(a) { // the widest landscape picture: a list card holds avatars and badges too
    if (kind === 'home') return coverOf(a);
    let best = null, area = 0;
    for (const img of cardOf(a).querySelectorAll('img')) {
      const r = img.getBoundingClientRect(), k = r.width / (r.height || 1);
      if (r.width > 95 && k > 1.2 && k < 2.1 && r.width * r.height > area) { best = img; area = r.width * r.height; }
    }
    return best;
  }
  const NOT_OPEN = '[data-btr-act],.bili-watch-later,.bili-video-card__info--no-interest';
  const NOT_PRESS = `${NOT_OPEN},.v-inline-player button,.v-inline-player [class*="mute"],.btr-inline-mute`;
  let pressed = null, selected = null;
  const primary = e => e.button === 0 && !e.shiftKey && !e.metaKey && !e.ctrlKey && !e.altKey;
  const hoverOK = () => s.slateEnabled && !document.hidden && !html.hasAttribute('data-btr-hover-hold');
  const release = () => { pressed?.removeAttribute('data-btr-pressing'); pressed = null; };
  document.addEventListener('pointerdown', e => {
    if (!flies() || !moving() || !primary(e) || e.pointerType === 'touch') return;
    const a = e.target.closest?.('a[href]');
    if (!a || !VIDEO_LINK.test(a.href) || e.target.closest(NOT_PRESS)) return;
    release();
    pressed = cardOf(a); pressed?.setAttribute('data-btr-pressing', '');
    coverFor(a)?.decode?.().catch(() => {}); // decoded before the page is captured, so the flight starts with a picture
    intent(a);
  }, true);
  // Warm the player-sized URL that sharpen() will use. Keep four decoded
  // covers at most and ignore brief pointer crossings.
  const INTENT_MS = 140, intents = new Map();
  let intentCard = null, intentTimer = 0;
  function intent(a) {
    if (!flies() || !moving() || !sameTab() || navigator.connection?.saveData) return null;
    const img = coverFor(a), place = img && target();
    if (!place) return null;
    const url = core.coverAt?.(img.currentSrc || img.src, place.width * Math.min(2, devicePixelRatio || 1));
    if (!url) return null;
    let e = intents.get(url);
    if (e) return e;
    const pic = new Image();
    // The memory cache keys on the CORS mode and referrer policy: the same as the card's own picture.
    for (const k of ['crossorigin', 'referrerpolicy']) if (img.hasAttribute(k)) pic.setAttribute(k, img.getAttribute(k));
    pic.decoding = 'async'; pic.src = url;
    e = {url, pic, ready: false};
    pic.decode().then(() => { e.ready = true; }, () => { intents.delete(url); });
    intents.set(url, e);
    if (intents.size > 4) intents.delete(intents.keys().next().value);
    return e;
  }
  document.addEventListener('pointerover', e => {
    if (!flies() || !hoverOK() || e.pointerType === 'touch') return;
    const a = e.target.closest?.('a[href]');
    if (!a || !VIDEO_LINK.test(a.href) || e.target.closest(NOT_PRESS)) {
      if (intentCard) { intentCard = null; clearTimeout(intentTimer); }
      return;
    }
    const card = cardOf(a) || a;
    if (card === intentCard) return;
    intentCard = card; clearTimeout(intentTimer);
    const path = a.pathname;
    intentTimer = setTimeout(() => {
      if (intentCard === card && a.isConnected && a.pathname === path && VIDEO_LINK.test(a.href) && hoverOK()) { intent(a); ambIntent(a); }
    }, INTENT_MS);
  }, true);
  document.addEventListener('pointerout', e => {
    if (intentCard && !intentCard.contains(e.relatedTarget)) { intentCard = null; clearTimeout(intentTimer); }
  }, true);
  document.addEventListener('pointercancel', release, true);
  // Dragging a link, a swallowed click and an OS-level interruption need not
  // produce a click at the window. Never leave the card pressed after them.
  document.addEventListener('pointerup', e => {
    if (!pressed) return;
    if (!pressed.contains(e.target)) return release();
    const card = pressed;
    setTimeout(() => { if (pressed === card && !held) release(); });
  }, true);
  document.addEventListener('dragstart', release, true);
  addEventListener('blur', () => { if (!held) release(); });
  const sameTab = () => !!s.slateSameTab;
  /* The video's colour before its page exists (B6): a card the pointer rests on has its 64x36 cover read once (hdslb
   * answers CORS with *), its colours kept per video (slate-core ambRemember). The video page paints them on its first
   * frame, so the skeleton, the canvas tint and the bloom are the video's from the start, in this tab or a new one. */
  function ambIntent(a) {
    if (!s.slateEnabled || navigator.connection?.saveData || core.ambRecall(a.href)) return;
    const img = coverFor(a), src = img && (img.currentSrc || img.src);
    if (!src || !/^https:\/\/i\d\.hdslb\.com\/bfs\//i.test(src)) return;
    const href = a.href;
    const pic = new Image(); pic.crossOrigin = 'anonymous'; pic.decoding = 'async';
    pic.src = src.replace(/@[^/]*$/, '') + '@64w_36h_1c.webp';
    pic.decode().then(() => {
      const cv = document.createElement('canvas'); cv.width = 16; cv.height = 9;
      const g = cv.getContext('2d', {willReadFrequently: true}); g.drawImage(pic, 0, 0, 16, 9);
      const d = g.getImageData(0, 0, 16, 9).data, half = side => { const out = []; for (let y = 0; y < 9; y++) for (let x = side ? 8 : 0; x < (side ? 16 : 8); x++) { const i = (y * 16 + x) * 4; out.push(d[i], d[i + 1], d[i + 2], 255); } return core.accentOf(out); };
      const acc = core.accentOf(d);
      core.ambRemember(href, acc, acc && half(1), acc && half(0));
    }, () => {});
  }

  // The paper, title and rail placeholders occupy the final player geometry.
  // The card keeps its own image until the travelling copy is decoded.
  let held = null, heldFrom = null, lifted = null, scrim = null, holdTimer = 0, travel = null, captionFade = null, dest = null, heldAt = 0;
  function hold(img, src, at, still, title = '', sharp = null) {
    unhold();
    scrim = document.createElement('div'); scrim.id = 'btr-slate-scrim';
    held = document.createElement('div'); held.id = 'btr-slate-held';
    heldFrom = img; heldAt = performance.now();
    // Where the player will be, with the sheet's boxes: one geometry for the sheet and the flight. Without one (no
    // studio layout) only the paper is laid.
    dest = target();
    const boxes = dest && core.sheetBoxes({dest, bar: dest.bar, gap: dest.gap, rail: dest.rail, side: layout.studioSide, vh: innerHeight});
    if (boxes) {
      const sheet = btrBlank({kind: 'next', parts: ['send', 'rail']});
      const place = (n, b) => { if (n) Object.assign(n.style, {left: b.left + 'px', top: b.top + 'px', width: b.width + 'px', ...(b.height ? {height: b.height + 'px'} : {})}); };
      place(sheet.querySelector('.bk-send'), boxes.send);
      place(sheet.querySelector('.bk-rail'), boxes.rail);
      if (title && layout.studioTitle !== 'hidden') {
        const h = document.createElement('h1');
        h.className = 'btr-sl-sheet-title'; h.textContent = title;
        place(h, boxes.title);
        scrim.append(h);
      }
      scrim.append(sheet);
    }
    // A new <img> for the very URL the card shows, fetched the same way (CORS mode and referrer policy are part of
    // the memory cache's key): it is complete at once.
    const pic = document.createElement('img');
    for (const a of ['crossorigin', 'referrerpolicy']) if (img?.hasAttribute(a)) pic.setAttribute(a, img.getAttribute(a));
    pic.alt = ''; pic.decoding = 'sync'; pic.src = sharp?.ready ? sharp.url : src;
    held.append(pic);
    // Not decoded yet when the click came: the card's picture is what shows, and this one takes over as it is ready.
    if (sharp && !sharp.ready) sharp.pic.decode().then(() => { if (held === mine && pic.isConnected) pic.src = sharp.url; }, () => {});
    for (const n of [scrim, held]) { n.setAttribute('data-btr-flow-owned', ''); n.setAttribute('aria-hidden', 'true'); }
    Object.assign(held.style, {left: at.l + 'px', top: at.t + 'px', width: at.w + 'px', height: at.h + 'px'});
    held.style.setProperty('--sl-m-held-from', '1');
    held.style.borderRadius = corners(at);
    const mine = held;
    // Read tokens before showing the sheet. Touching computed style in the
    // decode callback would synchronously lay out the sheet and feed again.
    const flight = !still && dest && held.animate ? {
      radius: px('--sl-m-r-player') || 18,
      duration: ms('--sl-m-d-fly', 520),
      easing: tok('--sl-m-ease-fly', 'cubic-bezier(.26,.22,.34,1)')
    } : null;
    html.append(scrim, held);
    put({'data-btr-leaving': still ? 'still' : ''});
    let shown = false;
    const show = () => {
      if (shown || held !== mine) return; shown = true;
      mine.setAttribute('data-btr-ready', '');
      if (still) return;
      // The cover leaves its card: the card keeps an empty well where it was (slate.css, data-btr-lifted).
      lifted = kind === 'home' ? img?.closest('.bili-video-card') : img;
      lifted?.setAttribute('data-btr-lifted', '');
      if (flight) startTravel(mine, at, flight);
    };
    const decoded = pic.decode ? pic.decode() : Promise.resolve();
    decoded.then(show, show);
    setTimeout(show, 150); // a picture that will not decode in time: show what there is
    // Never left standing if the navigation does not happen (stopped, failed, or cancelled by the site).
    holdTimer = setTimeout(abandon, HANDOFF_MS);
    return held;
  }
  // Draw a player-sized image scaled back to the precise card box. Counter-scale
  // both pairs of corners independently, including the lead's square bottom edge.
  function corners(at, sx = 1, sy = 1) {
    const top = Number.isFinite(at.rt) ? at.rt : px('--sl-r-cover') || 16, bottom = Number.isFinite(at.rb) ? at.rb : top;
    const row = scale => [top, top, bottom, bottom].map(v => (v / scale).toFixed(2) + 'px').join(' ');
    return row(sx) + ' / ' + row(sy);
  }
  function startTravel(el, at, flight) {
    const t = dest && core.travel(at, dest, {rp: flight.radius});
    if (!t) return;
    t.frames[0].borderRadius = corners(at, at.w / dest.width, at.h / dest.height);
    // In the same task as the animation: the frame that lays the copy out at the player's size also draws it scaled
    // back onto the card.
    Object.assign(el.style, {left: dest.left + 'px', top: dest.top + 'px', width: dest.width + 'px', height: dest.height + 'px'});
    const opts = {duration: flight.duration, easing: flight.easing, fill: 'forwards'};
    travel = el.animate(t.frames, opts);
    // Match the cover's clock, including an Escape partway through a slow
    // navigation. The label is visible only near the card end of the trip.
    if (!LITE && lifted?.closest('[data-btr-hero]')) {
      captionFade = lifted.animate([{opacity: 1, easing: 'ease-in-out'}, {opacity: 0, offset: .25}, {opacity: 0}],
        {duration: opts.duration, fill: 'forwards'});
    }
  }
  function unhold() {
    clearTimeout(holdTimer);
    travel?.cancel(); travel = null; dest = null;
    captionFade?.cancel(); captionFade = null;
    held?.remove(); scrim?.remove(); held = scrim = heldFrom = null;
    lifted?.removeAttribute('data-btr-lifted'); lifted = null;
    put({'data-btr-leaving': null});
  }
  function abandon() {
    leavingTo = ''; clearTimeout(waitTimer); waitTimer = 0; backStop(); release();
    if (!held || travel?.playbackRate < 0) return;
    unname();
    try { sessionStorage.removeItem(HANDOFF); } catch (_) {}
    // Escape during a slow navigation: reverse the live transform in place.
    // A new click can take over even before this animation finishes.
    if (!moving() || document.hidden || !(travel?.currentTime > 16)) return unhold();
    const back = travel;
    const rate = (back.playbackRate || 1) * 1.55;
    const duration = Math.min(back.currentTime, ms('--sl-m-d-fly', 520)) / rate;
    if (captionFade) {
      captionFade.currentTime = back.currentTime;
      captionFade.playbackRate = -rate;
      captionFade.play();
    }
    scrim.animate([{}, {opacity: 0}], {duration, fill: 'forwards'});
    back.playbackRate = -rate; back.play();
    back.finished.then(() => { if (back === travel) unhold(); }, () => {});
  }
  addEventListener('keydown', e => { if (e.key === 'Escape') abandon(); }, true); // Esc stops the navigation too
  if (globalThis.navigation?.addEventListener) navigation.addEventListener('navigateerror', abandon);

  /* Bubble phase on window: B 站's own handlers on the card have run, so a click one of them cancelled is left
   * alone (defaultPrevented). The link itself then opens the video, in this tab: its target (_blank) is set to _self
   * for this click and given back right after, so the navigation is the anchor's own and a page Chrome prerendered for
   * it (speculate.js) can be activated, which location.assign() would not do. A second click while the page is being
   * left (a double click) is swallowed: it would start the navigation and the flight over again. Middle, ⌘ and Ctrl
   * clicks are left to the browser (a new tab, no flight). */
  let leavingTo = '';
  addEventListener('click', e => {
    if (proceeding) return;
    if (!s.slateEnabled || !flies() || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return release();
    const a = e.target.closest?.('a[href]');
    if (!a || e.target.closest(NOT_PRESS) || a.hasAttribute('download')) return release();
    const m = VIDEO_LINK.exec(a.href);
    if (!m || !sameTab()) return release();
    if (leavingTo && held) { e.preventDefault(); return; }
    leavingTo = a.href;
    selected = new WeakRef(a);
    const target = a.getAttribute('target');
    if (target !== null && target !== '_self') {
      a.setAttribute('target', '_self');
      setTimeout(() => { if (a.getAttribute('target') === '_self') a.setAttribute('target', target); });
    }
    const img = coverFor(a);
    const cover = img?.currentSrc || img?.src || '';
    const sharp = intent(a);
    const cardTitle = titleOf(a);
    // Lift the *visible* rectangle even mid-hover. Undo both hover translation
    // and press scale for the return, preserving fractional row heights.
    const box = img?.closest('.bili-video-card__image') || img, r = box?.getBoundingClientRect();
    const {at = {}, rest} = r?.width && r.height ? coverPose(r, getComputedStyle(box)) : {};
    try {
      // The placeholder the capsule shows now: the video page's well shows the same words through the flight (B 站
      // asks for a trending search on every page, so the snapshot's can differ from the one just seen).
      const ph = (dock()?.querySelector('.center-search-container input')?.getAttribute('placeholder') || '').trim().slice(0, 40);
      // The sharp copy goes along when it has decoded: the poster then starts sharp, not as the card's 672px picture.
      sessionStorage.setItem(HANDOFF, JSON.stringify({id: m[1], cover: sharp?.ready ? sharp.url : cover, at: Date.now(), ph, ...at}));
      // Where the card sat on screen, for the way back when the homepage has to load afresh (returnTo).
      // And where the capsule was: on the way back it glides home from the video page's (dockBack).
      const d = at.w ? dock()?.getBoundingClientRect() : null;
      if (at.w && kind === 'home') sessionStorage.setItem(RETURN, JSON.stringify({id: m[1], cover, ...rest, vw: innerWidth, vh: innerHeight, sy: Math.round(scrollY), at: Date.now(), dock: d?.width ? {l: Math.round(d.left), t: Math.round(d.top)} : null}));
    } catch (_) {}
    unname();
    if (cover && at.w && (!moving() || document.startViewTransition !== undefined)) {
      hold(img, cover, at, !moving(), cardTitle, sharp);
      // The page the browser would activate is still loading: the navigation waits for it (clickWait), the sheet and the
      // flight play meanwhile on a page that is alive, not on a still taken 30ms after the press.
      if (preState(m[1]) === 'wait') { e.preventDefault(); clickWait(m[1], a.href); }
    } else release();
  });
  let waitTimer = 0, proceeding = false;
  function clickWait(id, url) {
    const t0 = performance.now();
    const step = () => {
      waitTimer = 0;
      if (!held) return;
      if (preState(id) === 'wait' && performance.now() - t0 < PRE_WAIT) { waitTimer = setTimeout(step, 40); return; }
      // The navigation the click would have been: a link of our own, in this tab, so a prerendered page can be activated.
      const l = document.createElement('a');
      l.href = url; l.target = '_self'; l.style.display = 'none';
      html.append(l);
      proceeding = true;
      try { l.click(); } finally { proceeding = false; l.remove(); }
    };
    waitTimer = setTimeout(step, 40);
  }
  // Back from bfcache: the old names would make the next flight start from the wrong card. Only then: on a fresh
  // load pageshow comes after pagereveal, while the arriving flight still needs its names. One root write for all of
  // it (C10). The card left :hover behind is home-enhancer.js's (letGoHover / holdHover).
  addEventListener('pageshow', e => {
    if (!e.persisted) return;
    once(() => { leavingTo = ''; unhold(); unname(); release(); });
  });
  // Into the cache at rest (pageswap has captured the leaving state by now): a restored page's first frame can be what
  // was last committed before the freeze, and it showed the lifted cover over the dimmed grid (JY2-2).
  addEventListener('pagehide', e => {
    if (!e.persisted || kind !== 'home' || !(held || pressed || html.hasAttribute('data-btr-leaving'))) return;
    once(() => { unhold(); release(); });
  });
  addEventListener('pagehide', e => { if (e.persisted && kind !== 'home' && held) { unhold(); release(); } });

  /* ---------- every page: only homepage → video and back animate ---------- */
  /** The kind of page a URL leads to, as this script names its own ('home', 'watch', …); '' off www.bilibili.com. */
  function kindOf(url) {
    try { const u = new URL(url); return u.hostname === location.hostname ? core.page(site ? site.withoutLanguage(u.pathname) : u.pathname) : ''; } catch (_) { return ''; }
  }
  // A quick Back can interrupt a live cross-document transition. The browser
  // discards its pseudo-elements *before* pageswap. Read their actual transform
  // on navigate, and use it only if the swap follows immediately.
  let pivot = null, departure = null, feedPosition = null, cachedPin = null;
  // On activation Edge invalidates :active-view-transition on both roots.
  // Reading boxes in pageswap at that point forces a full style pass. Get
  // stable geometry during navigation, before activation, and leave an
  // interrupted flight or a moving/changed player on the live path.
  function prepareBack() {
    if (html.hasAttribute('data-btr-quiet') || html.hasAttribute('data-btr-studio-wide') ||
        html.hasAttribute('data-btr-vt') || document.getElementById('btr-slate-poster')) return;
    const pic = document.querySelector('#bilibili-player .bpx-player-video-area');
    const wrap = pic?.closest('#playerWrap');
    if (!wrap || wrap.getAnimations?.().some(a => a.playState === 'running' || a.pending)) return;
    const r = pic.getBoundingClientRect();
    if (!r.width || !r.height) return;
    const bar = dock();
    departure = {pic, bar, r, d: bar?.getBoundingClientRect(), at: performance.now()};
  }
  const invalidateDeparture = () => { departure = feedPosition = null; };
  addEventListener('scroll', invalidateDeparture, {passive: true});
  addEventListener('resize', invalidateDeparture, {passive: true});
  addEventListener('pageshow', invalidateDeparture);
  addEventListener('btr-studio-change', invalidateDeparture);
  const turning = () => pivot && performance.now() - pivot.at < 64;
  globalThis.navigation?.addEventListener?.('navigate', e => {
    pivot = departure = null;
    if (kind !== 'watch' || !moving() || kindOf(e.destination.url) !== 'home') return;
    if (html.dataset.btrVt !== 'open') return prepareBack();
    const cs = getComputedStyle(html, '::view-transition-group(btr-hero)');
    if (cs.transform === 'none') return;
    const motions = document.getAnimations(), motion = motions.find(a => a.animationName === 'sl-vt-fly');
    const m = new DOMMatrixReadOnly(cs.transform);
    const width = m.a * parseFloat(cs.width), height = m.d * parseFloat(cs.height);
    if (!(width > 0 && height > 0)) return;
    pivot = {at: performance.now(), left: m.e, top: m.f, width, height, bottom: m.f + height};
    if (motion) pivot.progress = ms('--sl-m-d-fly', 520) - motion.effect.getComputedTiming().duration + motion.currentTime;
    const bar = getComputedStyle(html, '::view-transition-group(btr-dock)');
    if (bar.transform !== 'none') {
      const base = new DOMMatrixReadOnly(bar.transform);
      const [dx, dy] = bar.translate.split(' ').map(parseFloat);
      pivot.dock = {l: base.e + (dx || 0), t: base.f + (dy || 0), time: motions.find(a => a.animationName === 'sl-vt-follow')?.currentTime};
    }
  });
  addEventListener('pageswap', e => {
    if (!e.viewTransition) return;
    const to = e.activation?.entry?.url || '';
    // Homepage → video: the cover is captured wherever its travel has taken it (the copy, once it shows; else the
    // card's own cover), and the video page goes on from there.
    if (flies() && held && heldFrom && VIDEO_LINK.test(to) && moving()) {
      const ready = held.hasAttribute('data-btr-ready'), el = ready ? held : heldFrom;
      // Read the final composited pose before tagging the outgoing layers.
      const r = (ready ? held : heldFrom.closest('.bili-video-card__image') || heldFrom).getBoundingClientRect();
      const bar = dock(), d = bar?.getBoundingClientRect();
      feedPosition = {y: Math.round(scrollY), h: Math.round(html.scrollHeight), at: performance.now()};
      // Inertial scrolling can outlive the click. Keep the card and the
      // feed at the same instant even if navigation waited for a response.
      try {
        const q = JSON.parse(sessionStorage.getItem(RETURN) || 'null');
        if (q && q.id === VIDEO_LINK.exec(to)?.[1] && Number.isFinite(q.sy)) {
          if (q.sy !== feedPosition.y) {
            q.t += q.sy - feedPosition.y;
            q.sy = feedPosition.y;
            sessionStorage.setItem(RETURN, JSON.stringify(q));
          }
          if (q.t + q.h > 0 && q.t < innerHeight) feedPosition.pin = {id: q.id, t: q.t, vw: q.vw, vh: q.vh};
        }
      } catch (_) {}
      cachedPin = feedPosition.pin || null;
      // From here until the video page is drawn the browser shows a still of this page: the sheet's meter would stop
      // mid-breath and read as a stall. It steps to its second stripe and holds still instead (slate.css,
      // data-btr-swapped on the scrim). The sheet counts as laid (HANDOFF.set) after its 250ms fade: the
      // still is then the video page's own paper and the new page is laid over it (data-btr-vt-set).
      const set = !!scrim && performance.now() - heldAt >= 250;

      try {
        const h = JSON.parse(sessionStorage.getItem(HANDOFF) || 'null');
        if (h && r.width) {
          const placed = !!dest && ['left', 'top', 'width', 'height'].every(k => Math.abs((k === 'left' ? r.left : k === 'top' ? r.top : r[k]) - dest[k]) < 2);
          // Where the capsule is as it leaves: its contents on the video page ride with it from here (dockRide).
          const at = d?.width ? {l: Math.round(d.left), t: Math.round(d.top)} : null;
          const elapsed = ready && travel?.playbackRate > 0 ? travel.currentTime : 0;
          if (ready) {
            const cs = getComputedStyle(held), k = r.width / (held.offsetWidth || r.width);
            h.rt = parseFloat(cs.borderTopLeftRadius) * k; h.rb = parseFloat(cs.borderBottomLeftRadius) * k;
          }
          sessionStorage.setItem(HANDOFF, JSON.stringify({...h, l: r.left, t: r.top, w: r.width, h: r.height, x: r.left + r.width / 2, y: r.top + r.height / 2, elapsed, placed, set, dock: at}));
        }
      } catch (_) {}
      scrim?.setAttribute('data-btr-swapped', '');
      unname(); caption(lifted || heldFrom.closest('.bili-video-card'));
      name(el, 'btr-hero'); name(bar, 'btr-dock'); name(slot(), 'btr-dock-slot');
      return;
    }
    // Video → homepage: the picture goes back into its card. The homepage decides on reveal whether the card is there.
    const here = VIDEO_LINK.exec(location.href);
    if (kind === 'watch' && moving() && here && kindOf(to) === 'home') {
      // What is on screen there: the cover, if it has not handed over yet, else the picture with its black, rounded box
      // (.bpx-player-video-area paints both). Naming only the picture inside it left that box behind in the page's
      // still, a dark panel fading where the player was while the picture flew home (2026-12).
      const pic = document.getElementById('btr-slate-poster') || document.querySelector('#bilibili-player .bpx-player-video-area') || document.querySelector('#bilibili-player .bpx-player-video-wrap') || document.querySelector('#bilibili-player video');
      const bar = dock();
      const saved = departure && pic === departure.pic && bar === departure.bar && performance.now() - departure.at < 96 ? departure : null;
      departure = null;
      const r = turning() ? pivot : saved?.r || pic?.getBoundingClientRect();
      if (pic && r.bottom > 0 && r.top < innerHeight) {
        // Where the picture and the capsule leave from: the homepage flies them from there (flyBack, dock offsets).
        const d = saved ? saved.d : bar?.getBoundingClientRect(), at = r.dock || (d?.width ? {l: Math.round(d.left), t: Math.round(d.top)} : null);
        try { sessionStorage.setItem(BACK, JSON.stringify({id: here[1], at: Date.now(), l: r.left, t: r.top, w: r.width, h: r.height, progress: r.progress, poster: pic.id === 'btr-slate-poster', dock: at})); } catch (_) {}
        unname(); name(pic, 'btr-hero'); name(bar, 'btr-dock'); name(slot(), 'btr-dock-slot');
        // B 站's server-drawn stand-in for the player (#bilibili-player-placeholder-top, black, rounded) lies under it
        // for the life of the page: with the picture lifted out of the page's still it was left there, a dark panel
        // fading where the player had been while the picture flew home (JY-3). It leaves the still too; the page kept
        // for Forward gets it back as it is shown again.
        const stand = document.getElementById('bilibili-player-placeholder-top');
        if (stand) {
          const was = [stand.style.getPropertyValue('visibility'), stand.style.getPropertyPriority('visibility')];
          stand.style.setProperty('visibility', 'hidden', 'important');
          addEventListener('pageshow', () => { if (was[0]) stand.style.setProperty('visibility', ...was); else stand.style.removeProperty('visibility'); }, {once: true});
        }
        return;
      }
    }
    if (kind !== 'watch' && kindOf(to) === 'other' && moving() && !held) return; // to a list page: a cross-fade (reveal)
    skip(e.viewTransition);
  });

  /* ---------- video page: the cover lands where the player will be ---------- */
  function handoff() {
    let h = null;
    try { h = JSON.parse(sessionStorage.getItem(HANDOFF) || 'null'); sessionStorage.removeItem(HANDOFF); } catch (_) {}
    if (!h || Date.now() - h.at > HANDOFF_MS || !h.cover || !location.pathname.includes(h.id)) return null;
    return h;
  }
  // Start loading the cover as soon as the document exists (it is in the HTTP cache): the sooner it has decoded, the
  // likelier the first captured frame already shows it. A prerendered page has no handoff yet (the click comes after it
  // was made, and its sessionStorage is the opener's only from activation on): it looks again when it is activated.
  let early = null;
  function preloadCover() {
    try {
      const h = JSON.parse(sessionStorage.getItem(HANDOFF) || 'null');
      if (!early && kind === 'watch' && moving() && h?.cover && location.pathname.includes(h.id)) { early = new Image(); early.decoding = 'sync'; early.src = h.cover; early.decode?.().catch(() => {}); }
    } catch (_) {}
  }
  // lifecycle.js (C3): now on a normal page, at activation on a prerendered one.
  if (LC?.whenActive) LC.whenActive(preloadCover);
  else { preloadCover(); if (document.prerendering) document.addEventListener('prerenderingchange', preloadCover, {once: true}); }
  /** The studio layout's geometry (studio-core.js) fed what the page has so far: the same numbers studio.js
   * (document_idle) will settle on. Measured against the settled layout from 1280 to 2560 wide. On the homepage
   * (the travel's destination) there are no columns yet: the capsule's height and a one-line title. The title block
   * counts one line however long the title is (studio-core titleRoom): the player's size never depends on it. */
  const px = n => parseFloat(getComputedStyle(html).getPropertyValue(n)) || 0;
  function geometry() {
    // Without the layout the player stays in B 站's own box, which this script cannot know before it is built.
    if (!layout.studioEnabled || !studioCore?.geometry) return null;
    const box = kind === 'watch' ? document.querySelector('.video-container-v1') : null, info = box?.querySelector('.left-container .video-info-container');
    // Measure under the layout's own attributes (the reader's side and title), as the page will be once studio.js
    // has run; set and taken off again before anything is painted.
    const lent = box ? [['data-btr-studio', layout.studioSide], ['data-btr-studio-title', layout.studioTitle]].filter(([k]) => !html.hasAttribute(k)) : [];
    for (const [k, v] of lent) html.setAttribute(k, v);
    const top = box ? Math.round(box.getBoundingClientRect().top + scrollY) : DOCK_TOP * 2 + DOCK_H;
    // A hidden title leaves 16px (studio.js); before the title is parsed, the block with one line.
    const title = layout.studioTitle === 'hidden' ? 16 : info ? (studioCore.titleRoom ? studioCore.titleRoom(info) : Math.round(info.getBoundingClientRect().height)) : titleGuess();
    for (const [k] of lent) html.removeAttribute(k);
    let blackGap = false;
    try { const m = JSON.parse(localStorage.getItem('bpx_player_profile'))?.media; blackGap = m?.hideBlackGap != null && !m.hideBlackGap; } catch (_) {}
    const vw = html.clientWidth || innerWidth;
    // No lane for B 站's floating stack, which 场记 does not draw: studio.js counts none there either (D1-5).
    return studioCore.geometry({vw, vh: innerHeight, top, title, rail: layout.studioRail, blackGap, gutter: 0});
  }
  /** The title block under the player before it exists (slate-watch.css) as titleRoom counts it: 32px above, one
   * line of the headline (40px, 36px under 1600px), the 28px data row. */
  function titleGuess() {
    const vw = html.clientWidth || innerWidth;
    return 32 + (vw >= 1600 ? 40 : 36) + 28;
  }
  /** Where the player will be once the layout has placed it. */
  function target() {
    const g = geometry();
    if (!g) return null;
    const vw = html.clientWidth || innerWidth;
    // On the right the player's right edge keeps the right padding (studio.js: the row is reversed).
    const left = layout.studioSide === 'right' ? vw - g.padRight - g.player : g.pad;
    const height = Math.round(g.player * 9 / 16);
    // bar, gap and rail: the strip under the picture, the space between the columns and the rail's width, which the
    // homepage's sheet lays its blanks by (hold).
    return {left, top: g.top, width: g.player, height, bar: g.height - height, gap: g.gap, rail: g.rail};
  }

  /* The first frame of a video page in the studio layout. studio.js runs at document_idle, after the first frame
   * has been drawn (and shown live by the transition): until it takes over, the layout's attributes and sizes come
   * from here, and slate.css carries its core rules while <html data-btr-studio-early> is set. studio.js keeps or
   * drops the attributes once its settings are known (it removes them when the layout does not apply, e.g. 网页全屏);
   * <html data-btr-studio-early> goes as soon as it has decided. */
  const STUDIO_VARS = ['pad', 'pad-r', 'gap', 'top', 'stick', 'player', 'height', 'rail'];
  const BYLINE = 'data-btr-sl-byline';
  const ANCHORS = typeof CSS !== 'undefined' && !!CSS.supports?.('anchor-name: --btr-a') && !!CSS.supports?.('top: anchor(top)');
  let preLaid = false, decided = false, bylineTried = false, bylineSet = false;
  const studioActive = () => !!globalThis.__BTR_STUDIO__?.active?.();
  const earlyWanted = () => !decided && kind === 'watch' && s.slateEnabled && /\/video\/(?:BV|av)/i.test(location.pathname) && !studioActive();
  /* At document_start (`now`) in this task: nothing is laid out yet, so measuring costs nothing and the first frame
   * has the layout. Later (the settings came, a move inside the page) in the shared frame pass, after the frame's own
   * layout, so it forces none inside B 站's task. */
  function preLayout(now = false) {
    if (now) layEarly(measureEarly(), true);
    else FRAME.request('slate-boot', {read: measureEarly, write: layEarly});
  }
  /** The read half: the geometry and the capsule's foot, or null when the early layout does not apply. */
  function measureEarly() {
    const g = earlyWanted() ? geometry() : null;
    return g && {g, stick: DOCK_TOP + DOCK_H};
  }
  /** The write half: at document_start now (put), in the frame pass staged with the pass's other root writes
   * (rootWrite). Either skips what is already so (the same values come again with every settings echo). */
  function layEarly(m, now = false) {
    if (!m || !earlyWanted()) { if (preLaid) endEarly(); return; }
    const {g, stick} = m;
    preLaid = true;
    // The blocks hidden in the editor (studioHidden) are not drawn either (slate.css, under data-btr-studio-early).
    const hide = Array.isArray(layout.studioHidden) && layout.studioHidden.length ? layout.studioHidden.join(' ') : null;
    const attrs = {'data-btr-studio-early': '', 'data-btr-studio': layout.studioSide, 'data-btr-studio-title': layout.studioTitle, 'data-btr-studio-hide': hide}, vars = {};
    const v = {pad: g.pad, 'pad-r': g.padRight, gap: g.gap, top: g.top, stick, player: g.player, height: g.height, rail: g.rail};
    for (const k of STUDIO_VARS) vars[`--btr-st-${k}`] = `${v[k]}px`;
    // The UP card on the byline (slate-watch.css, anchor positioning) from the first frame, when the player is wide
    // enough for it to fit as a rule; slate-watch.js measures once Vue has hydrated and takes it off when it does not
    // fit. Once per document: after that the attribute is slate-watch.js's alone.
    if (!bylineTried) {
      bylineTried = true;
      if (core.bylineEarly({anchors: ANCHORS, player: g.player, hidden: layout.studioHidden})) { attrs[BYLINE] = ''; bylineSet = true; }
    }
    (now ? put : rootWrite)(attrs, vars);
  }
  /** studio.js has decided (or never came): its own sheet, attributes and sizes stand, or none at all. */
  function endEarly() {
    decided = true;
    if (!preLaid) return;
    preLaid = false;
    // Now, not staged: studio.js writes these attributes itself, and a removal applied after its write would undo it.
    put({'data-btr-studio-early': null});
    if (studioActive()) return;
    if (blank) { blank.remove(); blank = false; }
    const attrs = {'data-btr-studio': null, 'data-btr-studio-title': null, 'data-btr-studio-hide': null};
    if (bylineSet) { attrs[BYLINE] = null; bylineSet = false; }
    put(attrs, Object.fromEntries(STUDIO_VARS.map(k => [`--btr-st-${k}`, null])));
  }
  preLayout(true);
  addEventListener('btr-studio-change', endEarly);

  /* The rail tab slate-watch.js will choose is the one remembered for this tab (sessionStorage, one for videos in a
   * collection, one for the rest): mirrored onto <html> so slate-watch.css shows only that tab's blocks from the
   * first frame. */
  const MEMTAB = [['data-btr-sl-memtab', 'btr-slate-rail-tab'], ['data-btr-sl-memtab-pod', 'btr-slate-rail-tab-pod']];
  // The two remembered tabs as last read: the first for a video on its own, the second for one in a list of episodes.
  const memTabs = {plain: '', pod: ''};
  function syncMemTab() {
    const on = kind === 'watch' && s.slateEnabled, attrs = {};
    for (const [attr, key] of MEMTAB) {
      let v = '';
      if (on) try { v = core.memTab(sessionStorage.getItem(key)); } catch (_) {}
      attrs[attr] = v || null;
      memTabs[attr.endsWith('-pod') ? 'pod' : 'plain'] = v;
    }
    put(attrs);
  }
  syncMemTab();

  /* ---------- video page: what the rail's 「脉络」 holds, decided before the rail is drawn ----------
   * Prefer B 站's chapters, then a cached outline, then the AI prompt,
   * then an empty slot. Decide from slate-early.js and the local indices
   * before the rail appears. outlineWait bounds the request and outlineKeep
   * preserves the chosen height for this visit. A same-size chapter update
   * or an explicit user action can replace the content. Keep the previous
   * slot during a SPA move until the new decision is ready.
   * Use the document's initial height for every plan. Publish
   * data-btr-sl-outline, --btr-sl-outline-h and the btr-slate-outline event. */
  const VP = 'data-btr-sl-vp', VP_KEY = 'data-btr-sl-vp-key', VP_PENDING = 'data-btr-sl-vp-pending', HYDRATED = 'data-btr-hydrated';
  const OUTLINE = 'data-btr-sl-outline', OUTLINE_H = '--btr-sl-outline-h', OUTLINE_IDX = 'btr-slate-outline-idx', AI_FLAG = 'btr-slate-ai';
  const VP_IDX = 'btr-slate-vp-idx', VP_ROWS = 'btr-slate-vp-rows', VP_DROP = 'btr-slate-vp-drop';
  // The window's height as the document starts: the planner shows fewer rows in a short window, and every plan of this
  // document (here and in slate-watch.js, which gets it with the decision) uses this one number, whatever the window
  // does later, so the reserved place and the drawn block always agree.
  const VH = innerHeight;
  let outline = null, outlinePage = '', outlineFrom = 0, outlineFirst = false, outlineTimer = 0, staleKey = null, hydratedAt = -1, railAt = -1;
  // For the page being decided: whether (and when) a player API request was seen for it, and what the chapter index
  // foretells.
  let asked = false, askedAt = -1, foretold = null, shownPage = '';
  /* The first video's wait counts from the document's response, not from the navigation: a server slow to answer must
   * not use the wait up before the page exists. A prerendered page counts from its activation (the reader arrives then). */
  const navEntry = performance.getEntriesByType?.('navigation')?.[0];
  let docAt = Math.max(0, Number(navEntry?.responseStart) || 0);
  const videoId = () => (/^\/video\/(BV[0-9A-Za-z]{10}|av\d+)/i.exec(path()) || [])[1] || '';
  const partOf = () => new URLSearchParams(location.search).get('p') || '1';
  const pageOf = id => `${id}|${partOf()}`;
  // The video this document was loaded for: its wait is timed from the document's response (docAt).
  const bootPage = videoId() ? pageOf(videoId()) : '';
  const OUT = () => globalThis.__BTR_SLATE_OUTLINE__;
  /** What the chapter index knows of a part (slate-core vpForetell): [] for none, the kept titles, or null. */
  function foretell(key) {
    try {
      const out = OUT();
      if (!out?.recall) return null;
      // The titles are the larger store: read only for a part the index says had chapters.
      const n = out.recall(localStorage.getItem(VP_IDX), key);
      return core.vpForetell(n, n >= 2 ? core.vpRowsRecall(localStorage.getItem(VP_ROWS), key) : null, out.vpCount);
    } catch (_) { return null; }
  }
  /** The chapter index learns what the player said about a part (out of the way of the page's own work). A part kept
   * with chapters is marked as having none only when the same cid answers so on two views (slate-core vpLearn): one
   * answer without view_points once decided a chapter video 「none」 on its next view. */
  function remember(key, vp, cid) {
    FRAME.later(() => {
      try {
        const out = OUT();
        if (!out?.remember) return;
        const raw = localStorage.getItem(VP_IDX), n = out.vpCount(vp);
        const marks = core.vpMarks(localStorage.getItem(VP_DROP));
        const learn = core.vpLearn({had: out.recall(raw, key), n, cid, marked: Object.hasOwn(marks, key) ? marks[key] : null});
        const kept = core.vpMarkSet(marks, key, learn.mark);
        if (kept !== null) { if (kept === '{}') localStorage.removeItem(VP_DROP); else localStorage.setItem(VP_DROP, kept); }
        if (!learn.write) return;
        const idx = JSON.stringify(out.remember(raw, key, n));
        if (idx !== raw) localStorage.setItem(VP_IDX, idx);
        const rows = core.vpRowsRemember(localStorage.getItem(VP_ROWS), key, vp);
        if (rows) localStorage.setItem(VP_ROWS, rows);
      } catch (_) { /* storage full or off: the next view simply waits for the player again */ }
    });
  }
  /* 脉络 read ahead (J-11). The page a click opens decides 「脉络」 from the player's answer, which its player asks for
   * about 0.9s after the video plays: until then the rail stays a blank. A video card hovered 150ms (a homepage card, a
   * related one, a collection's or a multi-part list's row) or pressed has that answer asked here instead, from
   * www.bilibili.com with the reader's own cookies (x/player/pagelist for the part's cid when the row does not carry it,
   * then x/player/v2, B 站's unsigned twin of the wbi one), and kept (slate-core vpPreKeep) for planOutline to take as
   * foretold. Once per part per document, at most 12 a minute, not with Save-Data, not for a part already known. */
  const VP_PRE = 'btr-slate-vp-pre', PRE_DWELL = 150, PRE_PER_MIN = 12, PRE_API = 'https://api.bilibili.com/x/player/';
  const preAsked = new Set();
  let preTimes = [], preTimer = 0, preOver = null;
  const preRecall = key => { try { return core.vpPreRecall(localStorage.getItem(VP_PRE), key, Date.now()); } catch (_) { return null; } };
  const preJson = async url => {
    const r = await fetch(url, {credentials: 'include', signal: AbortSignal.timeout(6000)});
    return r.ok ? r.json() : null;
  };
  async function readAhead(bvid, part, cid) {
    if (!s.slateEnabled || navigator.connection?.saveData || !/^BV[0-9A-Za-z]{10}$/.test(bvid)) return;
    const tag = cid ? `${bvid}#${cid}` : core.vpKey(bvid, part);
    if (preAsked.has(tag) || (!cid && (preRecall(tag) !== null || foretell(tag) !== null))) return;
    const now = Date.now();
    preTimes = preTimes.filter(t => now - t < 60000);
    if (preTimes.length >= PRE_PER_MIN) return;
    preAsked.add(tag); preTimes.push(now);
    try {
      if (!cid) {
        const list = (await preJson(`${PRE_API}pagelist?bvid=${bvid}`))?.data;
        cid = Array.isArray(list) ? String((list.find(p => String(p?.page) === String(part)) || list[0])?.cid || '') : '';
        if (!cid) return;
      }
      const info = core.vpPrePoints(await preJson(`${PRE_API}v2?bvid=${bvid}&cid=${encodeURIComponent(cid)}`));
      if (!info || info.bvid !== bvid || info.cid !== String(cid)) return;
      const key = core.vpKey(bvid, String(info.page || part));
      localStorage.setItem(VP_PRE, core.vpPreKeep(localStorage.getItem(VP_PRE), key, info.vp, Date.now()));
    } catch (_) { /* offline, refused, storage off: the page waits for its player as before */ }
  }
  /** The part a hovered or pressed element opens: [bvid, part, cid], or null. */
  function preTarget(el) {
    if (el.closest?.(NOT_PRESS)) return null;
    const row = el.closest?.('.video-pod__item[data-key]');
    if (row) {
      const k = row.getAttribute('data-key') || '';
      if (row.classList.contains('active')) return null;
      if (/^BV[0-9A-Za-z]{10}$/.test(k)) return [k, '1', ''];
      const here = videoId();
      return /^\d{1,20}$/.test(k) && /^BV/i.test(here) ? [here, '', k] : null;
    }
    const a = el.closest?.('a[href*="/video/BV"]');
    if (!a || a.closest('[data-btr-act],.bili-watch-later')) return null;
    let u;
    try { u = new URL(a.href, location.href); } catch (_) { return null; }
    const m = /^https:\/\/www\.bilibili\.com\/(?:[a-z-]+\/)?video\/(BV[0-9A-Za-z]{10})/i.exec(u.origin + u.pathname);
    if (!m) return null;
    const part = u.searchParams.get('p') || '1';
    return m[1] === videoId() && part === partOf() ? null : [m[1], part, ''];
  }
  document.addEventListener('pointerover', e => {
    if (e.pointerType === 'touch' || !hoverOK()) return;
    const el = e.target, t = preTarget(el);
    const id = t ? t.join('|') : null;
    if (id === preOver) return;
    preOver = id; clearTimeout(preTimer); preTimer = 0;
    if (t) preTimer = setTimeout(() => {
      preTimer = 0;
      if (preOver === id && el.isConnected && hoverOK() && preTarget(el)?.join('|') === id) readAhead(...t);
    }, PRE_DWELL);
  }, {capture: true, passive: true});
  document.addEventListener('pointerdown', e => {
    const t = primary(e) && e.pointerType !== 'touch' && preTarget(e.target);
    if (t) readAhead(...t);
  }, {capture: true, passive: true});
  const cancelIntent = () => {
    intentCard = preOver = null;
    clearTimeout(intentTimer); clearTimeout(preTimer);
  };
  document.addEventListener('pointerleave', cancelIntent);
  document.addEventListener('visibilitychange', () => { if (document.hidden) cancelIntent(); });
  addEventListener('pagehide', cancelIntent);
  let learnt = '';
  function planOutline(records) {
    clearTimeout(outlineTimer); outlineTimer = 0;
    const now = performance.now();
    if (hydratedAt < 0 && html.hasAttribute(HYDRATED)) hydratedAt = now;
    const id = kind === 'watch' && s.slateEnabled ? videoId() : '';
    if (!id) {
      outline = null; outlinePage = ''; shownPage = '';
      put({[OUTLINE]: null, [RAIL_SHOWN]: null}, {[OUTLINE_H]: null});
      clearTimeout(readyTimer); readyTimer = 0; decidedAt = -1;
      return;
    }
    const page = pageOf(id), store = core.vpKey(id, partOf());
    if (page !== outlinePage) {
      outlineFirst = !outlinePage && page === bootPage;
      // Another part of the same video: the answer on <html> is the old part's until a new one replaces it.
      staleKey = outlinePage ? html.getAttribute(VP_KEY) : null;
      outlinePage = page;
      outlineFrom = outlineFirst ? docAt : now;
      asked = false; askedAt = -1;
      foretold = foretell(store);
      if (foretold === null) foretold = preRecall(store);
    }
    // slate-early.js writes a key only for the part the address shows at that moment: one written just now (this call
    // comes from the observer below) is this page's, whichever of the two scripts heard of the move first.
    if (Array.isArray(records) && records.some(r => r.attributeName === VP_KEY)) staleKey = null;
    const pending = html.hasAttribute(VP_PENDING);
    // A request that came and went between two calls still counts (the observer hands over every change).
    if (pending || (Array.isArray(records) && records.some(r => r.attributeName === VP_PENDING))) { if (!asked) askedAt = now; asked = true; }
    const key = html.getAttribute(VP_KEY);
    const vp = key && key === staleKey ? null : core.vpFor(html.getAttribute(VP), key, id);
    if (vp && learnt !== `${store}|${key}|${html.getAttribute(VP)}`) { learnt = `${store}|${key}|${html.getAttribute(VP)}`; remember(store, vp, String(key).split(':')[1] || ''); }
    const known = vp || foretold;
    const wait = core.outlineWait({known: known !== null, waited: now - outlineFrom, pending, ended: outlineFirst && asked && !pending, first: outlineFirst,
      hydratedFor: hydratedAt < 0 ? -1 : now - hydratedAt, askedFor: askedAt < 0 ? -1 : now - askedAt});
    // Woken earlier by the observer when the answer comes, a request goes out or ends, or Vue has hydrated.
    if (wait > 0) { outlineTimer = setTimeout(planOutline, wait + 20); return; }
    const bvid = /^BV/i.test(id) ? id : key && key !== staleKey ? key.split(':')[0] : '';
    let idx = null, ai = false;
    try { idx = core.outlineEntry(localStorage.getItem(OUTLINE_IDX), bvid); ai = localStorage.getItem(AI_FLAG) === '1'; } catch (_) {}
    let plan = null;
    // The planner's whole input, kept on the decision: slate-watch.js plans again from exactly this when it has to.
    // vpn stays null: this script plans from titles (the player's, or the ones the index kept), never from a count alone.
    const input = {vp: known, vpn: null, idx, ai, vh: VH};
    try { plan = OUT()?.plan?.(input) || null; } catch (_) {}
    // Without the planner (never expected) the rail is still revealed, with nothing reserved.
    const k = plan?.kind || 'none', h = Math.max(0, Math.round(Number(plan?.height) || 0));
    const next = {kind: k, height: h, page, video: id, bvid, ...input, plan, foretold: !vp};
    const prev = outline?.page === page ? outline : null;
    if (core.outlineKeep(prev, next, shownPage === page) === 'prev') return;
    const changed = !outline || outline.kind !== next.kind || outline.height !== next.height || outline.page !== page || JSON.stringify(outline.vp) !== JSON.stringify(next.vp);
    outline = next;
    if (!html.hasAttribute(OUTLINE)) decidedAt = now;
    // Now: the event below and slate-watch.js read it at once; the size goes in with the attribute that shows it.
    put({[OUTLINE]: next.kind}, {[OUTLINE_H]: `${next.height}px`});
    if (railUp()) shownPage = page;
    if (changed) document.dispatchEvent(new CustomEvent('btr-slate-outline', {detail: {...outline}}));
    railCap(); railSoon();
  }

  /* The rail fades in once per document (slate.css), as one, when the decision is written and slate-watch.js has every
   * part of it final (<html data-btr-sl-railready>), or when slate-core railReadyAt says it waited long enough, so the
   * rail is never held for good. After the fade <html data-btr-sl-railshown> takes every animation off the rail: a rule
   * that lends it another animation for a moment (an episode's swap fade) would otherwise replay the reveal under the
   * pointer. Set when the reveal ends, or shortly after it can have started (hidden tab, less motion); never before. */
  const RAIL_SHOWN = 'data-btr-sl-railshown', RAIL_READY = 'data-btr-sl-railready', RAIL = '.video-container-v1>.right-container .right-container-inner';
  let railTimer = 0, readyTimer = 0, decidedAt = -1, loadedAt = document.readyState === 'loading' ? -1 : performance.now();
  const revealing = () => kind === 'watch' && html.hasAttribute(OUTLINE) && html.hasAttribute(RAIL_READY);
  /** The rail is on screen (or starts its fade in this frame) with the decision written: from here on it is kept. */
  const railUp = () => revealing() && (railAt >= 0 || !!document.querySelector(RAIL));
  function railShown() { if (revealing()) put({[RAIL_SHOWN]: ''}); }
  /** The fallback: the rail is there, decided and ready, and no fade has ended 800ms on. */
  function railSoon() {
    if (railTimer || html.hasAttribute(RAIL_SHOWN) || !revealing()) return;
    railTimer = setTimeout(() => { railTimer = 0; if (document.querySelector(RAIL)) railShown(); }, 800);
  }
  /** The limit on waiting for slate-watch.js, armed once a decision is there. */
  function railCap() {
    if (readyTimer || !html.hasAttribute(OUTLINE) || html.hasAttribute(RAIL_READY)) return;
    const at = core.railReadyAt({decidedAt, loadedAt});
    if (at < 0) return; // armed again at DOMContentLoaded
    readyTimer = setTimeout(() => {
      readyTimer = 0;
      if (kind === 'watch' && html.hasAttribute(OUTLINE)) put({[RAIL_READY]: ''});
    }, Math.max(0, at - performance.now()));
  }
  if (loadedAt < 0) document.addEventListener('DOMContentLoaded', () => { loadedAt = performance.now(); railCap(); }, {once: true});
  new MutationObserver(() => {
    if (!html.hasAttribute(RAIL_READY)) return;
    clearTimeout(readyTimer); readyTimer = 0;
    if (railUp() && outline?.page === outlinePage && outlinePage) shownPage = outlinePage;
    railSoon();
  })
    .observe(html, {attributes: true, attributeFilter: [RAIL_READY]});
  /* Each region that fades in on sl-rail-in (the byline, the danmaku bar, the comments: slate-watch.css) is marked once
   * its own fade has ended, so a move inside the page never replays it; that guard used to be the rail's mark, which cut
   * a region still fading in (the danmaku bar 15ms in) and left a region arriving later with no fade at all (the
   * comments). The rail's own mark waits until no part of the rail is fading: any sl-rail-in ending used to set it (J-04). */
  const SETTLED = [['#arc_toolbar_report', 'data-btr-sl-upshown'], ['.bpx-player-sending-area', 'data-btr-sl-sendshown'], ['#commentapp', 'data-btr-sl-cmtshown']];
  // Several fades finish together. Read one subtree after layout, before
  // applying any region flags. A read after each flag restyled the page.
  const railFading = () => document.querySelector(RAIL)?.getAnimations?.({subtree: true})
    .some(a => a.animationName === 'sl-rail-in' && a.playState === 'running');
  function settleRail() {
    if (!revealing() || html.hasAttribute(RAIL_SHOWN) || afterFlight(settleRail)) return;
    FRAME.request('slate-rail-end', {read: railFading, write: active => { if (!active) railShown(); }});
  }
  document.addEventListener('animationend', e => {
    if (e.animationName !== 'sl-rail-in') return;
    const mark = SETTLED.find(([sel]) => e.target.matches?.(sel));
    if (mark) rootWrite({[mark[1]]: ''});
    settleRail();
  }, true);
  /* A blank leaves once its region's first frame is on screen: two frames after the region's fade has started (a frame
   * callback runs only when the page is free to draw). Left to the signal alone, the blank's exit ran on the compositor
   * while B 站's hydration kept the region's first frame from being painted, and plain paper showed between the two
   * (J-02 again, 30-130ms on a busy page). slate-watch.css keeps the signal's exit as a later fallback. The UP card is
   * a node of the rail that comes in with the byline, so the byline is matched first. */
  const BLANK_OF = [['#arc_toolbar_report, .right-container .up-panel-container', 'bk-by'], ['.bpx-player-sending-area', 'bk-send'], ['#commentapp', 'bk-cmt']];
  document.addEventListener('animationstart', e => {
    if (e.animationName !== 'sl-rail-in') return;
    const part = BLANK_OF.find(([sel]) => e.target.matches?.(sel))?.[1] || (e.target.closest?.(RAIL) || e.target.id === 'btr-sl-railtop' ? 'bk-rail' : '');
    const blank = part && document.querySelector('#btr-sl-blank>.' + part);
    if (!blank || blank.hasAttribute('data-btr-out')) return;
    requestAnimationFrame(() => requestAnimationFrame(() => blank.setAttribute('data-btr-out', '')));
  }, true);
  /** The rail has come in (first document): a decision already made is on screen from its first frame. */
  function railSeen() { railAt = performance.now(); if (railUp() && outline?.page === outlinePage && outlinePage) shownPage = outlinePage; railSoon(); }

  new MutationObserver(planOutline).observe(html, {attributes: true, attributeFilter: [VP, VP_KEY, VP_PENDING, HYDRATED]});
  // The first plan in the next task, not in the one that decides the first frame (K6: the chapter index's titles are
  // the largest store read here): the rail is parsed long after, and slate.css keeps it undrawn until the decision.
  setTimeout(planOutline, 0);
  // The hard limit, whatever else happens (an exception above, a planner that never loaded): the rail is held by a
  // static rule, so it must not wait for an event that may not come. Counted from the response (docAt), like the wait;
  // a prerendered page arms it again from its activation.
  let capTimer = 0;
  function armCap() {
    clearTimeout(capTimer);
    capTimer = setTimeout(() => {
      try { if (!html.hasAttribute(OUTLINE)) planOutline(); } catch (_) {}
      if (kind === 'watch' && s.slateEnabled && videoId() && !html.hasAttribute(OUTLINE)) {
        decidedAt = performance.now();
        put({[OUTLINE]: 'none'}, {[OUTLINE_H]: '0px'});
        railCap(); railSoon();
      }
    }, Math.max(0, core.VP_LAST + 250 + docAt - performance.now()));
  }
  if (bootPage) armCap();
  /* A prerendered page made its document_start decisions up to a minute before the reader came (hover 10s, press 60s,
   * speculate.js). On activation they are made again from what is true now, before the page is first shown: the
   * mirrored settings and layout (another tab may have changed them), the remembered rail tab (this tab's
   * sessionStorage is the page's only from activation on). The theme is ui-kit's to check (ui.onTheme). Nothing is
   * written when nothing changed. */
  function activated() {
    docAt = Math.max(docAt, Number(performance.getEntriesByType?.('navigation')?.[0]?.activationStart) || performance.now());
    if (outlineFirst && outlinePage === bootPage) outlineFrom = docAt;
    // Not gathered with once(): the outline's planning reads back what it writes.
    const next = core.settings({...s, ...read()}), lay = readLayout();
    const moved = JSON.stringify(next) !== JSON.stringify(s);
    const laid = !!studioCore?.settings && LAYOUT_KEYS.some(k => k in lay && JSON.stringify(lay[k]) !== JSON.stringify(layout[k]));
    if (laid) layout = studioCore.settings({...layout, ...lay});
    if (moved) { s = next; apply(); } else { syncMemTab(); if (laid) preLayout(); }
    if (bootPage && !html.hasAttribute(OUTLINE)) { armCap(); planOutline(); }
    // The capsule's snapshot as it is now (another tab may have kept a newer one), and its avatar, which is not fetched
    // for a page the reader might never see.
    if (capsulePage()) put({}, dockVars());
  }
  // lifecycle.js's shown-again bus (C3), inside prerenderingchange and so before the first frame shown.
  if (document.prerendering) {
    if (LC?.onShown) { const off = LC.onShown(({reason}) => { if (reason !== 'activated') return; off(); activated(); }); }
    else document.addEventListener('prerenderingchange', activated, {once: true});
  }

  /* ---------- readiness of a prerendered video ----------
   * Keep the homepage flight live if the matching prerender still cannot paint.
   * A loading document heartbeats until DOMContentLoaded and one idle callback.
   * A discarded page stops beating, and the hard cap also releases the click. */
  const PRE = 'btr-slate-pre:', PRE_BEAT = 150, PRE_DEAD = 700, PRE_WAIT = 2200;
  if (document.prerendering && kind === 'watch' && videoId() && s.slateEnabled) {
    const key = PRE + videoId();
    let ready = false, beat = 0;
    const note = () => { try { localStorage.setItem(key, JSON.stringify({t: Date.now(), ready})); } catch (_) {} };
    note(); beat = setInterval(note, PRE_BEAT);
    const settle = () => {
      const done = () => { ready = true; clearInterval(beat); note(); };
      if (globalThis.requestIdleCallback) requestIdleCallback(done, {timeout: 400}); else setTimeout(done, 100);
    };
    if (document.readyState !== 'loading') settle(); else document.addEventListener('DOMContentLoaded', settle, {once: true});
    // Shown: the note has done its work (a ready one would also be ignored after a minute).
    document.addEventListener('prerenderingchange', () => { clearInterval(beat); try { localStorage.removeItem(key); } catch (_) {} }, {once: true});
  }
  /** What the homepage knows of a prerender of this video: 'wait' (loading, beating), 'ready', or '' (none, or dead). */
  function preState(id) {
    // localStorage is shared by tabs. Never wait for a copy owned by another tab.
    try {
      const raw = document.getElementById('btr-speculation-prerender')?.textContent;
      if (!raw || VIDEO_LINK.exec(JSON.parse(raw).prerender?.[0]?.urls?.[0])?.[1] !== id) return '';
      const n = JSON.parse(localStorage.getItem(PRE + id) || 'null'), age = n ? Date.now() - n.t : Infinity;
      return !n ? '' : n.ready ? (age < 60000 ? 'ready' : '') : age < PRE_DEAD ? 'wait' : '';
    } catch (_) { return ''; }
  }

  /* ---------- video page: B 站's server text, written the way it will stay ----------
   * slate-watch.js (document_idle, often after the first frames) gives two pieces of server text their final form: the
   * publish time ("2026-11-12 16:30:00", China time → slate-watch-core pubDate in the reader's zone, drawn from
   * --btr-sl-date) and a placeholder description ("-", 无 …: <html data-btr-sl-nodesc>, the card holds the tags alone).
   * Both are read here as the parser lays them down, with the same functions, so the first frame already shows the
   * final text. The 速览 row is held from the start when the brief index has this video (<html data-btr-sl-vwait>); the
   * rail's first appearance starts 「脉络」's limit. slate.css holds the byline row (<html data-btr-sl-byline>) until the
   * UP card is parsed (<html data-btr-sl-upin>): the rail comes first in B 站's markup, and a slow stream would show an
   * empty slot for a second or more. First document only; after a move inside the page it is all slate-watch.js's. */
  const DATE_TEXT = '.video-info-detail-list .pubdate-ip-text', BRIEF_IDX = 'btr-slate-brief-idx';
  /** Whether the parser is done with a node: something follows it or one of its ancestors in the document. */
  const parsed = n => { for (let e = n; e && e !== html; e = e.parentNode) if (e.nextSibling) return true; return document.readyState !== 'loading'; };
  const UP_NAME = ':is(.up-name, .staff-name, .membersinfo-normal .header)';
  // A single UP's card ends with its follow / charge buttons: on a stalled stream it stood with its avatar alone for 3.6s
  // and then widened by 314px (2026-12). The 联合投稿 card is drawn once its first name is in.
  const UP_REST = '.upinfo-btn-panel';
  /* ---------- video page: the blank (from the first frame) and the signals that retire its parts ----------
   * #btr-sl-blank is a child of <body> (never inside B 站's tree: Vue hydrates #app and would meet it), laid by anchor
   * positioning on B 站's own server-rendered boxes (slate-watch.css), from the first frame: the danmaku bar's, the
   * byline's, the rail's (with the 场记板), the comments'. Only where the studio layout is (the one place its geometry is
   * known at document_start) and anchor positioning is there; else nothing is drawn. Each blank leaves in the frame its
   * region arrives, on the region's own fade, when the page says so: data-btr-sl-upin (the UP card parsed),
   * -sendin (the real danmaku bar), -cmtin (the comments' list has come), data-btr-sl-outline + -railready (the rail).
   * A region that never reports in goes after 8s on its own (CSS). */
  let blank = null, blankPod = null;
  function watchBlank() {
    if (blank !== null || !document.body || kind !== 'watch' || !s.slateEnabled) return;
    if (!ANCHORS || !layout.studioEnabled || !/\/video\/(?:BV|av)/i.test(location.pathname)) { blank = false; return; }
    // Known before the rail is parsed only when both remembered tabs lead to the same list.
    const a = core.blankKind({tab: memTabs.plain, pod: false}), b = core.blankKind({tab: memTabs.pod, pod: true});
    blank = btrBlank({kind: a && a === b ? a : ''});
    document.body.append(blank);
  }
  /** The rail's server text says whether this is a collection (a list of two or more): the list is added then. */
  function blankKindOfRail() {
    const rail = document.querySelector(RAIL);
    if (!rail || !(parsed(rail) || document.readyState !== 'loading')) return;
    const pod = !!rail.querySelector(POD_LIST);
    blankKindLate(blank, core.blankKind({tab: pod ? memTabs.pod : memTabs.plain, pod}));
  }
  const POD_LIST = '.video-pod .video-pod__item+.video-pod__item,.video-pod .page-item+.page-item,.base-video-sections-v1 .video-episode-card+.video-episode-card';
  const SEND_IN = 'data-btr-sl-sendin', CMT_IN = 'data-btr-sl-cmtin';
  let armed = false;
  /** The danmaku bar and the comments report in. B 站 builds its bar in three steps (a white shell, a grey one, the real
   * bar with 「n人正在看」 and the input): slate-watch.css keeps it undrawn until the input is there, under the blank. The
   * comments' element stands as a spinner until its list has come. Each has a limit after load (6s, 8s) so nothing is
   * held for good. Written once each, staged into the shared pass (C10). */
  function armSignals() {
    if (armed) return;
    armed = true;
    let send = html.hasAttribute(SEND_IN), cmt = html.hasAttribute(CMT_IN), mo = null, ro = null, box = null;
    const end = () => { if (send && cmt) { mo?.disconnect(); ro?.disconnect(); } };
    const sendOut = () => { if (send) return; send = true; rootWrite({[SEND_IN]: ''}); end(); };
    const cmtOut = () => { if (cmt) return; cmt = true; ro?.disconnect(); rootWrite({[CMT_IN]: ''}); end(); };
    const probe = () => {
      if (!send) {
        // The bar is the real one once its input is inside a player that has its screen mode (normal, wide, web-full, mini).
        if (document.querySelector('#playerWrap .bpx-player-container[data-screen] .bpx-player-sending-area .bpx-player-dm-input')) sendOut();
      }
      if (cmt) return;
      const app = document.getElementById('commentapp');
      if (box && app?.contains(box)) return;
      ro?.disconnect();
      box = null;
      const el = app?.querySelector('bili-comments');
      if (!el) return;
      // Observe the list itself. A geometry read on its parent forced
      // another style pass during hydration and retained replaced nodes.
      ro ||= new ResizeObserver(entries => {
        for (const item of entries) {
          if (item.target === box && (item.borderBoxSize?.[0]?.blockSize ?? item.contentRect.height) > 300) cmtOut();
        }
      });
      box = el;
      ro.observe(el, {box: 'border-box'});
    };
    const afterLoad = (wait, fn) => { if (document.readyState === 'complete') setTimeout(fn, wait); else addEventListener('load', () => setTimeout(fn, wait), {once: true}); };
    afterLoad(6000, sendOut); afterLoad(8000, cmtOut);
    if (send && cmt) return;
    mo = new MutationObserver(probe);
    mo.observe(html, {childList: true, subtree: true});
    probe();
  }
  // A move inside the page to a video (from the homepage by B 站's router): the regions are held the same way, and the
  // player is not built from nothing for the first time here, so the limits above are what retire them if it is not.
  listeners.add(() => { if (kind === 'watch' && s.slateEnabled) armSignals(); });
  const UP_IN = 'data-btr-sl-upin', UP_CARD = '.video-container-v1>.right-container .right-container-inner>:is(.up-panel-container,.members-info-container)';
  let upSent = false;
  const upIn = () => { if (!upSent && !html.hasAttribute(UP_IN)) { upSent = true; rootWrite({[UP_IN]: ''}); } };
  function parseWatch() {
    const wcore = globalThis.__BTR_SLATE_WATCH_CORE__, id = videoId();
    if (kind === 'watch' && s.slateEnabled) armSignals();
    // Only a video page holds its byline for the card (slate.css); another kind of page is given the mark when a move
    // inside it leads to one (the settings pass below), not at document_start (C10).
    if (kind !== 'watch' || !s.slateEnabled || !id || document.readyState !== 'loading') { if (kind === 'watch') upIn(); return; }
    // The index is a JSON object keyed by BV id (slate-watch.js): looked up as text, not parsed, in this task (K6).
    if (/^BV[0-9A-Za-z]{10}$/.test(id)) try { if ((localStorage.getItem(BRIEF_IDX) || '').includes(`"${id}":`)) put({'data-btr-sl-vwait': ''}); } catch (_) {}
    let date = !wcore?.pubDate, desc = !wcore?.blankDesc, up = false, bar = false;
    const look = () => {
      if (kind !== 'watch' || !s.slateEnabled) date = desc = up = bar = true;
      watchBlank();
      // The capsule's back button, search well and face go in with the server-rendered bar, so the first frame that
      // paints the pill paints its contents too (they waited for DOMContentLoaded: an empty pill for up to 2s).
      // (A microtask: the dock's state is declared further down this file, after this first look.)
      if (!bar && document.querySelector('.bili-header__bar')) { bar = true; queueMicrotask(syncDock); }
      if (!date) {
        const n = document.querySelector(DATE_TEXT);
        if (n && parsed(n)) {
          date = true;
          const t = wcore.pubDate({text: n.textContent, ssr: true});
          if (t) rootWrite({'data-btr-sl-date': ''}, {'--btr-sl-date': JSON.stringify(t)});
        }
      }
      if (!desc) {
        const d = document.getElementById('v_desc');
        if (d && parsed(d)) {
          desc = true;
          if (d.style.display === 'none' || wcore.blankDesc((d.querySelector('.basic-desc-info') || d).textContent)) rootWrite({'data-btr-sl-nodesc': ''});
        }
      }
      if (railAt < 0 && document.querySelector(RAIL)) railSeen();
      if (blank && !blank.dataset.kind) blankKindOfRail();
      // The card is drawn (slate.css holds it, with the row, until <html data-btr-sl-upin>) once its name and buttons are
      // in, which can be long before the parser is past it on a slow stream.
      if (!up) { const n = document.querySelector(UP_CARD); if (n && (parsed(n) || (n.querySelector(UP_NAME) && (n.matches('.members-info-container') || n.querySelector(UP_REST))))) up = true; }
      if (up) upIn();
      if (date && desc && up && bar && railAt >= 0 && (!blank || blank.dataset.kind || !blank.isConnected)) watcher.disconnect();
    };
    const watcher = new MutationObserver(look);
    watcher.observe(html, {childList: true, subtree: true});
    document.addEventListener('DOMContentLoaded', () => { look(); upIn(); watcher.disconnect(); }, {once: true});
    look();
  }
  parseWatch();
  // studio.js never came (switched off by an older build, or failed): the early layout cannot stay without it. When it
  // is there it decides itself, once its settings are known, however late that is.
  addEventListener('load', () => setTimeout(() => { if (preLaid && !globalThis.__BTR_STUDIO__) endEarly(); }, 4000), {once: true});
  let revealed = false;
  // Every root write of the reveal (direction, origin, the capsule's offsets, placed) goes out as one (C10).
  addEventListener('pagereveal', e => once(() => reveal(e)));
  function reveal(e) {
    const vt = e.viewTransition, first = !revealed;
    revealed = true;
    if (kind === 'home') return backHome(vt, first);
    if (vt && kind === 'other' && moving() && /^(home|other)$/.test(kindOf(navigation?.activation?.from?.url || ''))) { vtMark('late'); return vt.finished.finally(() => once(unname)); }
    if (kind === 'watch') syncDock();
    if (!s.slateEnabled || kind !== 'watch') { skip(vt); return; }
    const h = handoff();
    if (!h && !first) return skip(vt); // BFCache Forward already has its player.
    if (!h) { skip(vt); directWell(); return; }
    keepHint(h.ph);
    // Less motion: no flight, but the cover stands in the player's box until it can play (not a black box, JY2-5).
    const still = !moving();
    if (still) skip(vt);
    const r = target();
    if (!r) { skip(vt); return; }
    const cover = early?.src === h.cover ? early : document.createElement('img');
    early = null;
    cover.alt = ''; cover.decoding = 'sync'; cover.src = h.cover;
    const img = document.createElement('div');
    img.id = 'btr-slate-poster'; img.setAttribute('aria-hidden', 'true'); img.append(cover);
    Object.assign(img.style, {left: r.left + 'px', top: r.top + 'px', width: r.width + 'px', height: r.height + 'px'});
    if (still) img.style.animation = 'none';
    html.append(img);
  // Follow the hydrated player only after the cover has landed.
    let flight = null;
    if (still) flight = new Promise(r => setTimeout(r, ms('--sl-m-d-fly', 520)));
    else if (vt) {
      name(img, 'btr-hero'); name(dock(), 'btr-dock');
      dockRide(h.dock);
      if (h.x !== undefined) origin(h.x, h.y);
      vtMark('open');
  // Even a permanent scrollbar can move the destination enough to require a short correction.
      const placed = !!h.placed && Math.max(Math.abs(h.l - r.left), Math.abs(h.t - r.top), Math.abs(h.w - r.width), Math.abs(h.h - r.height)) < .25;
      if (h.placed) { put({'data-btr-vt-placed': ''}); img.style.animation = 'none'; }
      // The homepage's sheet was fully laid when this page's still was taken: the new page is laid over it (slate.css).
      if (h.set) put({'data-btr-vt-set': ''});
  // Animate the visible rectangle once. Interpolating both its size and its scale would overshoot.
      const st = h.w ? fly(h, r, placed) : null;
      guardFlight(vt);
      const began = performance.now();
      flight = vt.finished.catch(() => {}).then(() => {
        once(() => { unname(); put({'data-btr-vt-placed': null}); }); st?.remove();
        // Ended early all the same (guardFlight covers the known causes): the rest is flown on the poster.
        if (turning()) return;
        if (!placed && h.w && img.isConnected) return rescue(img, h, r, performance.now() - began);
      });
    } else {
      // The browser gave up waiting (its limit is four seconds): the cover comes up where the player will be.
      img.animate?.([{opacity: 0}, {opacity: 1}], {duration: ms('--sl-dur-2', 180), easing: tok('--sl-ease-out', 'cubic-bezier(.2,.75,.25,1)')});
    }
    land(img, flight, r, cover);
    sharpen(cover, h.cover, r);
  }
  // Direct links have no travelling cover. Hold a placeholder over the loading logo until the first frame.
  function directWell() {
    if (!s.slateEnabled || !layout.studioEnabled || document.getElementById('btr-slate-poster')) return;
    const r = target();
    if (!r) return;
    const well = document.createElement('div');
    well.id = 'btr-slate-poster'; well.setAttribute('aria-hidden', 'true');
    Object.assign(well.style, {left: r.left + 'px', top: r.top + 'px', width: r.width + 'px', height: r.height + 'px', background: 'var(--sl-ld-poster)', animation: 'none'});
    html.append(well);
    land(well, null, r);
  }
  // The back button, search and avatar live outside the header. Move them with it across the page swap.
  function dockRide(from) {
    if (!from || !Number.isFinite(from.l) || !Number.isFinite(from.t)) return;
    if (![backBtn, ghost, face].some(n => n?.isConnected)) return;
    const left = parseFloat(html.style.getPropertyValue('--btr-st-pad')) || 24, top = DOCK_TOP;
    put({'data-btr-vt-dock': ''}, {'--sl-m-dock-dx': Math.round(from.l - left) + 'px', '--sl-m-dock-dy': Math.round(from.t - top) + 'px'});
  }
  // Hydration replaces the header mid-flight. Keep the captured node rendered until the transition ends.
  let arriving = null;
  const later = new Set();
  /** Run fn once the arrival's transition is over (true), or say there is none (false). Each fn is queued once. */
  const afterFlight = fn => {
    if (!arriving) return false;
    if (!later.has(fn)) { later.add(fn); arriving.then(() => { later.delete(fn); fn(); }); }
    return true;
  };
  function guardFlight(vt) {
    const done = vt.finished.catch(() => {});
    arriving = done.then(() => { arriving = null; });
    const bar = dock(), host = document.getElementById('biliMainHeader');
    if (!bar || !host?.contains(bar)) return;
    const kept = [], waiting = [];
    const mo = new MutationObserver(records => {
      for (const r of records) for (const n of r.removedNodes) {
        if (n.nodeType !== 1 || n.isConnected || !(n === bar || n.contains(bar))) continue;
        n.style.setProperty('position', 'fixed', 'important'); n.style.setProperty('pointer-events', 'none', 'important');
        r.target.insertBefore(n, r.nextSibling?.parentNode === r.target ? r.nextSibling : null);
        n.setAttribute('aria-hidden', 'true'); kept.push(n);
      }
      if (!kept.length) return;
      for (const b of document.querySelectorAll('.bili-header__bar')) {
        if (b === bar || waiting.includes(b)) continue;
        b.style.setProperty('visibility', 'hidden', 'important'); waiting.push(b);
      }
    });
    mo.observe(host, {childList: true, subtree: true});
    done.then(() => {
      mo.disconnect();
      for (const n of kept) n.remove();
      for (const b of waiting) b.style.removeProperty('visibility');
      if (kept.length) syncDock();
    });
  }
  /* The browser's own flight animates width and height, which needs the main thread, and the video page keeps that
   * busy while it loads: the cover would stop mid-air. This one moves and scales only, so the compositor runs it.
   * The corners are counter-scaled so they read as the card's at the start and the player's at the end. */
  // Split the original cubic at the recorded clock, then normalise its right
  // segment. Replaying the whole ease would brake mid-flight and accelerate again.
  function tail(elapsed, duration, easing, arrived = false) {
    if (arrived) return {duration: 160, easing: 'cubic-bezier(.2,.75,.25,1)'};
    if (!(elapsed > 0 && elapsed < duration)) return {duration, easing};
    const points = curvePoints(easing);
    if (!points) return {duration, easing};
    const [x1, y1, x2, y2] = points;
    const u = solveAxis(elapsed / duration, x1, x2), v = 1 - u;
    const split = (a, b) => {
      const p = 3 * u * v * (v * a + u * b) + u ** 3;
      const norm = n => Math.min(1, Math.max(0, (n - p) / Math.max(1e-12, 1 - p))).toFixed(5);
      return [norm(v * v * a + 2 * u * v * b + u * u), norm(v * b + u)];
    };
    const x = split(x1, x2), y = split(y1, y2);
    return {duration: duration - elapsed, easing: `cubic-bezier(${x[0]},${y[0]},${x[1]},${y[1]})`};
  }
  function curvePoints(easing) {
    const points = /^cubic-bezier\(([-\d.,\s]+)\)$/.exec(easing)?.[1].split(',').map(Number);
    return points?.length === 4 && points.every(v => v >= 0 && v <= 1) ? points : null;
  }
  function solveAxis(value, a, b) {
    let lo = 0, hi = 1;
    for (let i = 0; i < 20; i++) {
      const u = (lo + hi) / 2, v = 1 - u;
      if (3 * u * v * (v * a + u * b) + u ** 3 < value) lo = u;
      else hi = u;
    }
    return (lo + hi) / 2;
  }
  // A tall player can cover the title longer than a short one. Invert
  // the distance axis to find the first clear frame on this exact path.
  // Keep the title behind the first handoff from the film to the card.
  function captionTime(start, end, top, {duration, easing}) {
    const points = curvePoints(easing);
    if (!points || ![start, end, top, duration].every(Number.isFinite) || duration <= 0 || end >= top) return null;
    const [x1, y1, x2, y2] = points;
    const gap = Math.min(4, (top - end) / 2);
    const distance = start > end ? Math.max(0, (start - top + gap) / (start - end)) : 0;
    const u = solveAxis(distance, y1, y2), v = 1 - u;
    const time = 3 * u * v * (v * x1 + u * x2) + u ** 3;
    const delay = Math.ceil(duration * Math.max(.35, time));
    return {delay, fade: Math.round(Math.min(152, Math.max(90, duration - delay)))};
  }
  function retime(st, t) {
    st.textContent += `html[data-btr-slate][data-btr-vt]::view-transition-group(btr-hero),html[data-btr-slate][data-btr-vt]::view-transition-image-pair(btr-hero){animation-duration:${t.duration}ms;animation-timing-function:${t.easing}}`;
  }
  function fly(from, to, placed = false) {
    const sx = from.w / to.width, sy = from.h / to.height, n = v => Math.round(v * 1e6) / 1e6;
    const radius = corners(from, sx, sy);
    const st = document.createElement('style');
    st.id = 'btr-slate-fly';
    // A cover that already travelled to this spot does not move at all: the group stands where the player is, whatever
    // box and scale the capture recorded, and the copy hands over to the poster in place.
    // A constant shadow on the transformed group scales with the image. Animating
    // a 90px shadow on the changing clip forced the whole player to repaint.
    st.textContent = (placed ? 'html[data-btr-slate][data-btr-vt=open]::view-transition-group(btr-hero){animation-name:none}'
      : 'html[data-btr-slate][data-btr-vt=open]::view-transition-group(btr-hero){animation-name:sl-vt-fly;transform-origin:0 0;border-radius:var(--sl-m-r-player);box-shadow:var(--sl-shadow-lift)}') +
      'html[data-btr-slate][data-btr-vt=open]::view-transition-image-pair(btr-hero){animation-name:sl-vt-morph-fly}' +
      `@keyframes sl-vt-fly{from{transform:matrix(${n(sx)},0,0,${n(sy)},${n(from.l)},${n(from.t)})}}` +
      `@keyframes sl-vt-morph-fly{from{border-radius:${radius}}to{border-radius:var(--sl-m-r-player)}}`;
    if (!placed && from.elapsed > 0) {
      const t = tail(from.elapsed, ms('--sl-m-d-fly', 520), tok('--sl-m-ease-fly', 'cubic-bezier(.26,.22,.34,1)'), from.placed);
      retime(st, t);
    }
    (document.head || html).append(st);
    return st;
  }
  /* The rest of a flight ended early, on the poster: from the captured box on the flight's curve, joined at the point
   * the transition had reached. Transform only, like fly(). */
  function rescue(img, from, to, elapsed) {
    const dur = ms('--sl-m-d-fly', 520), sx = from.w / to.width, sy = from.h / to.height, n = v => Math.round(v * 1e6) / 1e6;
    const easing = getComputedStyle(html).getPropertyValue('--sl-m-ease-fly').trim() || 'cubic-bezier(.26,.22,.34,1)';
    const timing = from.elapsed > 0 ? tail(from.elapsed, dur, easing, from.placed) : {duration: dur, easing};
    if (!(elapsed < timing.duration - 100) || !(sx > 0 && sy > 0) || !img.animate) return null;
    const a = img.animate([
      {transformOrigin: '0 0', transform: `matrix(${n(sx)},0,0,${n(sy)},${n(from.l - to.left)},${n(from.t - to.top)})`},
      {transformOrigin: '0 0', transform: 'none'}
    ], timing);
    a.currentTime = Math.max(0, elapsed);
    return a.finished.catch(() => {});
  }
  /* The way back, the same way (J3): the picture leaves the player's box (recorded on the video page as it went,
   * pageswap) and shrinks into the card's with a transform only, so the compositor runs it however long the homepage
   * takes over its first frames. The browser's own flight animates the box's size on the main thread, which the
   * homepage keeps busy as it is restored: half the flight was never shown and the picture jumped to the card (2026-12).
   * The corners go from the player's, counter-scaled, to the card's; no shadow at the start, where the scale would
   * blow it up. */
  function flyBack(from, to, style, labelTop) {
    if (!(from?.w > 0 && from?.h > 0 && to?.width > 0 && to?.height > 0) || !Number.isFinite(from.l) || !Number.isFinite(from.t)) return null;
    const sx = from.w / to.width, sy = from.h / to.height, n = v => Math.round(v * 1e6) / 1e6;
    const rp = px('--sl-m-r-player') || 18;
    // The live card settles at .97 about its centre. Our FLIP uses 0 0, so
    // include the centre displacement in the final matrix (9.24 px at 616).
    const settle = px('--sl-m-settle-from') || 1;
    const landing = to.top + to.height * (1 + settle) / 2;
    const end = Number.isFinite(to.left) && Number.isFinite(to.top)
      ? `to{transform:matrix(${settle},0,0,${settle},${n(to.left + to.width * (1 - settle) / 2)},${n(to.top + to.height * (1 - settle) / 2)})}` : '';
    const st = style || document.createElement('style');
    st.id = 'btr-slate-fly';
    st.textContent = 'html[data-btr-slate][data-btr-vt=back]::view-transition-group(btr-hero){animation-name:sl-vt-fly-back;transform-origin:0 0}' +
      'html[data-btr-slate][data-btr-vt=back]::view-transition-image-pair(btr-hero){animation-name:sl-vt-morph-fly-back}' +
      `@keyframes sl-vt-fly-back{from{transform:matrix(${n(sx)},0,0,${n(sy)},${n(from.l)},${n(from.t)})}${end}}` +
      `@keyframes sl-vt-morph-fly-back{from{border-radius:${n(rp / sx)}px/${n(rp / sy)}px;box-shadow:none}to{border-radius:var(--sl-r-cover);box-shadow:var(--sl-m-shadow-rest)}}`;
    const duration = ms('--sl-m-d-fly', 520);
    const reversed = time => tail(duration - Math.max(70, time), duration, 'cubic-bezier(.66,0,.74,.78)');
    const interrupted = from.progress > 0 && reversed(from.progress);
    if (interrupted) retime(st, interrupted);
    if (Number.isFinite(labelTop)) {
      const t = captionTime(from.t + from.h, landing, labelTop, interrupted || {
        duration: ms('--sl-m-d-fly-back', 440), easing: tok('--sl-m-ease-fly', 'cubic-bezier(.26,.22,.34,1)')
      });
      if (t) st.textContent += `html[data-btr-vt=back]::view-transition-new(btr-caption){animation-delay:${t.delay}ms;animation-duration:${t.fade}ms}`;
    }
    if (from.poster) st.textContent += 'html[data-btr-slate][data-btr-vt=back]::view-transition-old(btr-hero){animation:none}';
    if (from.dock?.time > 0) {
      const t = reversed(from.dock.time);
      const group = 'html[data-btr-slate][data-btr-vt=back][data-btr-vt-dock]::view-transition-group';
      st.textContent += `${group}(btr-dock),${group}(*.btr-dock-part){animation-duration:${t.duration}ms;animation-timing-function:${t.easing}}`;
    }
    if (!style) (document.head || html).append(st);
    return st;
  }
  /** The capsule glides home from where it was on the video page as one picture with its parts, like the way out
   * (dockRide): the offset from the homepage capsule (recorded on the click) to the video page's (recorded as it left). */
  function dockBack(b) {
    let ret = null;
    try { ret = JSON.parse(sessionStorage.getItem(RETURN) || 'null'); } catch (_) {}
    const from = b?.dock, to = ret?.dock;
    if (!from || !to || ![from.l, from.t, to.l, to.t].every(Number.isFinite)) return;
    if (ret.vw && ret.vw !== innerWidth) {
      const bar = dock()?.getBoundingClientRect();
      to.l = Math.round(bar?.width ? bar.left : to.l + (innerWidth - ret.vw) / 2);
    }
    if (from.time > 0) return put({'data-btr-vt-dock': ''}, {'--sl-m-dock-dx': (from.l - to.l) + 'px', '--sl-m-dock-dy': (from.t - to.t) + 'px'});
    put({'data-btr-vt-dock': ''}, {'--sl-m-dock-dx': Math.round(from.l - to.l) + 'px', '--sl-m-dock-dy': Math.round(from.t - to.t) + 'px'});
  }
  /* The flight's picture is the homepage card's copy (672px wide), drawn in a box twice that size or more: a sharper
   * copy of the same cover, sized to the box, is fetched as the page lands (an image, at low priority) and swapped in
   * place once it has decoded, while the poster is still up. */
  function sharpen(img, cover, box) {
    const url = core.coverAt?.(cover, box.width * Math.min(2, devicePixelRatio || 1));
    if (!url) return;
    const pic = new Image();
    pic.decoding = 'async'; pic.fetchPriority = 'low'; pic.src = url;
    pic.decode().then(() => { if (img.isConnected) img.src = url; }, () => {});
  }
  // A title baked into a thumbnail is often at a different position in the film.
  // Take the detail out of just the thumbnail first. The tiny backing uses
  // its own colour, with no read back, full-size blur or video capture.
  function soften(cover, duration) {
    if (!cover?.complete || !cover.naturalWidth || LITE || !moving() || !cover.animate || duration <= 0) return 0;
    const wash = document.createElement('canvas');
    wash.width = 64; wash.height = 36;
    try {
      const ctx = wash.getContext('2d');
      if (!ctx) return 0;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(cover, 0, 0, wash.width, wash.height);
      // Pad the small texture so the blur cannot pick up a transparent border.
      ctx.filter = 'blur(2.75px)';
      ctx.drawImage(wash, -6, -3, 76, 42);
      // Start revealing the film while the last thumbnail detail fades.
      // Two consecutive fades left a visible pause on the wash alone.
      const delay = duration * .16;
      cover.before(wash);
      cover.animate([{opacity: 1}, {opacity: 0}], {duration: duration * .49, easing: 'ease-in-out', fill: 'forwards'});
      return delay;
    } catch (_) { wash.remove(); return 0; }
  }
  // Hand off when the player has painted, after the flight and colour return.
  const FRAME_LIMIT = 8000;
  function land(img, flight, at, cover) {
    const started = performance.now(), page = pageOf(videoId());
    let frameId = null, develop;
    let early = false;
    const painted = () => { framed = true; early = performance.now() - started <= earliest; };
    const unsubscribe = () => {
      if (frameId != null) watched?.cancelVideoFrameCallback?.(frameId);
      watched?.removeEventListener('emptied', unsubscribe);
      watched?.removeEventListener('playing', painted);
      frameId = watched = null;
      early = framed = false;
    };
    const earliest = ms('--sl-m-t-land', 480) + ms('--sl-m-t-handover', 160), fade = ms('--sl-m-d-handover', 280);
    const radius = px('--sl-m-r-player') || 18, n = v => Math.round(v * 1e3) / 1e3;
    let gone = false, flying = !!flight, frames = 0, settled = null, watched = null, framed = false;
    flight?.finally(() => { flying = false; });
    const leave = event => {
      if (gone) return; gone = true;
      const ready = cover && watched?.readyState >= 2 && (framed || watched.paused) && pageOf(videoId()) === page;
      const quick = ready && early && !watched.paused && !watched.seeking;
      unsubscribe();
      removeEventListener('pagehide', leave);
      if (event?.type === 'pagehide') return img.remove();
      if (!img.animate || !moving()) return img.remove();
      // Even a fast handover may cross two unrelated faces or titles.
      const span = quick ? Math.min(fade, 145) : fade;
      const delay = ready ? soften(cover, span) : 0;
      const a = img.animate([{opacity: 1}, {opacity: 0}], {
        delay, duration: span - delay, easing: 'cubic-bezier(.38,0,.56,1)', fill: 'forwards'
      });
      a.finished.then(() => img.remove(), () => img.remove());
    };
    const tick = () => {
      if (gone) return;
      if (++frames % 4 !== 1) return requestAnimationFrame(tick);
      if (!s.slateEnabled || pageOf(videoId()) !== page) return leave();
      const t = performance.now() - started;
      // Ignore transient player boxes during hydration and flight.
      if (!flying && frames % 8 === 1 && (html.hasAttribute('data-btr-studio') || t > 1500)) {
        // Measured in the shared frame pass with the other scripts' reads: the page is busiest now, and a read after
        // another script's write would lay it out once more.
        FRAME.request('slate-boot-cover', {read: () => {
          const wrap = document.querySelector('#bilibili-player .bpx-player-video-area') || document.querySelector('#bilibili-player');
          // One scale that covers the player's box, clipped to it: B 站's own box is not always 16:9, and two scales
          // would stretch the picture.
          const box = wrap?.getBoundingClientRect();
          if (!box || gone || (settled && box.x === settled.x && box.y === settled.y && box.width === settled.width && box.height === settled.height)) return null;
          // While the studio layout is on, B 站's player passes through boxes that are not the laid-out one (a late body
          // showed 1396x785 at x=-26 for ~235 ms, LD-4): the cover stays where it is until the box agrees with the layout.
          if (box && html.hasAttribute('data-btr-studio') && !html.hasAttribute('data-btr-studio-wide')) {
            const g = target();
            if (g && (Math.abs(box.width - g.width) > 8 || Math.abs(box.left - g.left) > 24)) return null;
          }
          const first = !settled;
          settled = box;
          // Do not start a transform or a clip when the overlay is already
          // in place. A later resize back to this size still needs to run.
          if (first && at.left === box.left && at.top === box.top && at.width === box.width && at.height === box.height) return null;
          return core.fitCover(at, box, radius);
        }, write: f => {
          if (!f || gone || !(f.k * at.width > 200)) return;
          const c = f.clip, tf = `translate(${n(f.x)}px,${n(f.y)}px) scale(${Math.round(f.k * 1e6) / 1e6})`;
          const clipPath = `inset(${n(c.top)}px ${n(c.right)}px ${n(c.bottom)}px ${n(c.left)}px round ${n(c.radius)}px)`;
          // The permanent scrollbar or the real title can arrive after pagereveal.
          // Ease that final adjustment instead of jumping on the first live frame.
          img.style.transition = moving() ? 'transform 160ms var(--sl-ease-out),clip-path 160ms var(--sl-ease-out)' : 'none';
          Object.assign(img.style, {transformOrigin: '0 0', transform: tf, clipPath});
        }});
      }
      // LD-1: a decoded frame can still be behind the black loading shell. Wait for presentation.
      // B 站 may also reuse this node for another source. Forget the old frame on emptied.
      const v = watched?.isConnected ? watched : document.querySelector('#bilibili-player video,.bpx-player-video-wrap video');
      if (v !== watched) {
        unsubscribe();
        watched = v;
        v?.addEventListener('emptied', unsubscribe);
        if (v?.requestVideoFrameCallback) frameId = v.requestVideoFrameCallback(painted);
        else v?.addEventListener('playing', painted, {once: true});
      }
      if (!flying) {
        if (develop === undefined) develop = img.getAnimations?.().find(a => a.animationName === 'sl-develop') || null;
        // A finished animation stops advancing at 600ms. Use the document
        // clock for the remaining hold while the decoded picture settles.
        const shown = develop?.playState === 'finished' ? t : develop?.currentTime ?? t;
        // A running film can take over once the flight and colour pass
        // finish. A late decode still gets the gentler two-layer dissolve.
        const done = early && (!develop || develop.playState === 'finished') && !v?.paused;
        if ((v?.readyState >= 2 && !v.seeking && ((framed && (done || shown > earliest)) || (v.paused && t > 2500))) ||
            (!v && t > 4500 && document.readyState === 'complete') || t > FRAME_LIMIT) return leave();
      }
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
    addEventListener('pagehide', leave, {once: true});
  }

  /* ---------- homepage again (BFCache or a restored feed) ----------
   * A reload can paint before the original feed has been restored. Hold the
   * transition until the saved stage or hydrated grid can be captured. */
  const FEED_WAIT = 1500, FEED = 'data-btr-feed-restore', STAGE = 'data-btr-back-stage';
  let reanchor = null;
  // A resized deep feed initially stages only its first screen. Wait for
  // the actual destination before letting the cover fly.
  function stagedFor(id) {
    return html.hasAttribute(STAGE) && (!id || (/^\w+$/.test(id) &&
      !!document.querySelector(`#btr-flow-feed[data-btr-stage] a[href*="/video/${id}"]`)));
  }
  function waitFeed(vt, id) {
    if (!vt || !html.hasAttribute(FEED) || stagedFor(id)) return;
    put({'data-btr-vt-wait': ''});
    let over = false, mo = null, cap = 0;
    const go = () => {
      if (over) return; over = true;
      mo?.disconnect(); clearTimeout(cap);
      reanchor?.(); reanchor = null;
      // Written again at the frame's start, outside the gathered write of the reveal.
      const release = () => put({'data-btr-vt-wait': null});
      requestAnimationFrame(release); setTimeout(release, 120); // a hidden tab draws no frames
    };
    // The saved cards are drawn once the mark goes (grid hydrated) or earlier once the stage stands (home-enhancer.js
    // paints them before B 站 hydrates and hands the same nodes to the grid later): either one releases the wait.
    const ready = () => !html.hasAttribute(FEED) || stagedFor(id);
    // The wait is lifted inside the callback itself as well: under a long hydration task the rAF and timer writes in go()
    // run late (the flight sat paused ~700 ms at CPU x4); they stay as the backup.
    mo = new MutationObserver(() => { if (ready()) { put({'data-btr-vt-wait': null}); go(); } });
    mo.observe(html, {attributes: true, attributeFilter: [FEED, STAGE]});
    cap = setTimeout(go, FEED_WAIT);
    vt.finished.then(go, go);
  }
  function backHome(vt, loaded) {
    let b = null;
    try { b = JSON.parse(sessionStorage.getItem(BACK) || 'null'); sessionStorage.removeItem(BACK); } catch (_) {}
    if (!vt) return;
    if (loaded) waitFeed(vt, b?.id);
    const fresh = b && Date.now() - b.at < HANDOFF_MS && moving();
    // The homepage had to load afresh (not from the cache; Chrome also drops cached pages when memory runs low). When
    // the feed puts the same cards back where they were, the picture flies to the card's old place (returnTo).
    // Otherwise its cards are still being laid out and the lead card is not chosen yet, so nothing flies into it:
    // the capsule glides home and the pages crossfade.
    if (fresh && loaded && returnTo(vt, b)) return;
    if (fresh && loaded) {
      name(dock(), 'btr-dock');
      vtMark('late');
      vt.finished.finally(unname);
      return;
    }
    const {card, img, box} = (fresh && cardFor(b.id, selected?.deref())) || {};
    if (box && cachedPin?.id === b.id) alignCard(cachedPin, card);
    const visible = box?.getBoundingClientRect();
    if (!img || !visible?.width || visible.bottom < 0 || visible.top > innerHeight) { skip(vt); return; }
    const {rest} = coverPose(visible, getComputedStyle(box));
    const r = {left: rest.l, top: rest.t, width: rest.w, height: rest.h};
    const labelTop = caption(card, true);
    name(img, 'btr-hero'); name(dock(), 'btr-dock');
    origin(rest.l + rest.w / 2, rest.t + rest.h / 2);
    vtMark('back'); dockBack(b);
    const st = flyBack(b, r, null, labelTop);
    if (st) st.textContent += `html[data-btr-vt=back]::view-transition-image-pair(btr-hero){--sl-r-cover:${corners(rest)}}`;
    card.setAttribute('data-btr-landing', '');
    box.addEventListener('animationend', function done(e) { if (e.animationName === 'sl-card-settle') { card.removeAttribute('data-btr-landing'); box.removeEventListener('animationend', done); } });
    setTimeout(() => {
      const settling = box.getAnimations?.().find(a => a.animationName === 'sl-card-settle');
      if (settling) settling.finished.then(() => {}, () => card.removeAttribute('data-btr-landing'));
      else card.removeAttribute('data-btr-landing');
    }, 2000);
    vt.finished.finally(() => { unname(); st?.remove(); });
  }

  /** The card a link to this video sits in, and its cover's box: the first one drawn. Under a feed put back or swapped
   * by home-infinite.js (grid[data-btr-own]) B 站's own card for the same video can come first in the document, hidden
   * with a zero-size box, and the flight would be skipped for it. */
  function cardFor(id, chosen) {
    if (!/^\w+$/.test(id)) return null;
    const valid = a => a.closest('.bili-video-card') && a.getClientRects().length;
    const link = chosen?.isConnected && VIDEO_LINK.exec(chosen.href)?.[1] === id && valid(chosen) ? chosen
      : [...document.querySelectorAll(`a[href*="/video/${id}"]`)].find(a => valid(a) && (!a.pathname || a.pathname.split('/video/')[1]?.split('/')[0] === id));
    const card = link?.closest('.bili-video-card'), img = card && coverOf(link);
    return img ? {card, img, box: img.closest('.bili-video-card__image') || img} : null;
  }
  // Absolute scroll offsets only survive the same grid. After a resize
  // remember the card's row on screen, clamped to the usable viewport.
  function alignCard(pin, scope, deep = false) {
    const same = pin?.vw === innerWidth && pin?.vh === innerHeight;
    if (!scope || !pin || (same && !deep) ||
        !Number.isFinite(pin.t) || typeof pin.id !== 'string' || !/^(?:BV[0-9A-Za-z]{10}|av\d+)$/.test(pin.id)) return false;
    const link = scope.querySelector(`a[href*="/video/${pin.id}"]`);
    const box = link?.closest('.bili-video-card')?.querySelector('.bili-video-card__image');
    const r = box?.getBoundingClientRect();
    if (!r?.width || !r.height) return false;
    if (!Number.isFinite(pin.vh) || pin.t < -pin.vh || pin.t > pin.vh) return false;
    // Back can resume inside the press animation. Anchor on the
    // unpressed picture, just as the transition's landing pose does.
    const {rest} = coverPose(r, getComputedStyle(box));
    const top = same ? pin.t : Math.max(0, Math.min(innerHeight - rest.h - 12, Math.max(82, pin.t)));
    if (Math.abs(rest.t - top) >= .5) scrollTo({top: scrollY + rest.t - top, behavior: 'instant'});
    return true;
  }

  /* A Back that reloaded the homepage, while the feed puts the cards it showed back in place (home-infinite.js
   * restores the tab's last feed and scroll position on a back/forward load, and marks <html data-btr-feed-restore>
   * before the first frame). The cards are not there yet when the page is first drawn, so the picture flies to a
   * copy of the cover laid where the card was on screen (#btr-slate-return, recorded on the click); the copy stays
   * until the card is under it, or three seconds at most, and then gives way to it. */
  function returnTo(vt, b) {
    const id = b.id;
    let r = null;
    try { r = JSON.parse(sessionStorage.getItem(RETURN) || 'null'); } catch (_) {}
    if (!html.hasAttribute('data-btr-feed-restore') || !r || r.id !== id || !r.cover || !(r.w > 0 && r.h > 0)) return false;
    const resized = r.vw !== innerWidth || r.vh !== innerHeight;
    if (r.t + r.h <= 0 || r.t >= (r.vh || innerHeight) || r.l + r.w <= 0 || r.l >= (r.vw || innerWidth)) return false;
    const img = document.createElement('img');
    img.id = 'btr-slate-return'; img.alt = ''; img.decoding = 'sync'; img.src = r.cover;
    img.style.borderRadius = corners(r);
    img.setAttribute('data-btr-flow-owned', ''); img.setAttribute('aria-hidden', 'true');
    Object.assign(img.style, {left: r.l + 'px', top: r.t + 'px', width: r.w + 'px', height: r.h + 'px'});
    html.append(img);
    name(img, 'btr-hero'); name(dock(), 'btr-dock');
    origin(r.l + r.w / 2, r.t + r.h / 2);
    vtMark('back'); dockBack(b);
    const st = flyBack(b, {width: r.w, height: r.h});
    const radius = () => { if (st) st.textContent += `html[data-btr-vt=back]::view-transition-image-pair(btr-hero){--sl-r-cover:${corners(r)}}`; };
    radius();
    // If the player moved to a different display, the saved grid may have
    // different columns. Update the destination before releasing waitFeed().
    if (resized) {
      const refit = () => {
        const found = cardFor(id);
        if (found) alignCard(r, found.card);
        const box = found?.box, q = box?.getBoundingClientRect();
        if (!q?.width || !q.height || !st || q.bottom <= 0 || q.top >= innerHeight) {
          // No verifiable target (blocked or filtered). Fade the pages
          // instead of leaving an orphan copy at the old window position.
          img.remove(); st?.remove();
          once(() => { unname(); name(dock(), 'btr-dock'); vtMark('late'); });
          return;
        }
        Object.assign(r, coverPose(q, getComputedStyle(box)).rest);
        Object.assign(img.style, {left: r.l + 'px', top: r.t + 'px', width: r.w + 'px', height: r.h + 'px', borderRadius: corners(r)});
        origin(r.l + r.w / 2, r.t + r.h / 2);
        flyBack(b, {width: r.w, height: r.h}, st);
        radius();
      };
      if (stagedFor(id)) refit();
      else reanchor = refit;
    }
    let started = 0, leaving = false;
    const leave = () => {
      if (!img.isConnected || leaving) return;
      leaving = true;
      const a = img.animate?.([{opacity: 1}, {opacity: 0}], {duration: ms('--sl-dur-2', 180), easing: tok('--sl-ease-in', 'cubic-bezier(.4,0,1,1)'), fill: 'forwards'});
      if (a) a.finished.then(() => img.remove(), () => img.remove()); else img.remove();
    };
    let frames = 0;
    const tick = () => {
      if (!img.isConnected || leaving) return;
      started ||= performance.now();
      if (performance.now() - started > 3000) return leave();
      // Every few frames, in the shared pass after the frame's own layout (the feed is being built under the copy):
      // the copy gives way once the card is under it.
      if (frames++ % 4 === 0) {
        FRAME.request('slate-boot-return', {read: () => cardFor(id)?.box.getBoundingClientRect() || null, write: q => {
          if ((!html.hasAttribute(FEED) && performance.now() - started > 300) ||
              (q && Math.abs(q.left - r.l) < 8 && Math.abs(q.top - r.t) < 8 && Math.abs(q.width - r.w) < 8)) leave();
        }});
      }
      requestAnimationFrame(tick);
    };
    vt.finished.finally(() => { reanchor = null; unname(); st?.remove(); requestAnimationFrame(tick); });
    addEventListener('pagehide', () => img.remove(), {once: true});
    return true;
  }

  /* ---------- the capsule: the way back, its contents from the first frame, a stand-in if B 站's header fails ----------
   * These overlays are body siblings, outside Vue. Reserve the back button's
   * 44px only after a header exists. Use the fallback after a 2s no-show or
   * immediately if a previously mounted header disappears.
   * K2: the per-page local snapshot of the last visible header supplies
   * --sl-dock-min, #btr-slate-ghost (search) and #btr-slate-face (icons,
   * dots and avatar). Hand off in place as each real part becomes ready.
   * Read the public face, never a cookie or token. Measure once the header
   * is complete and again after the placeholder and unread counts settle. */
  const SVG = d => `<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" focusable="false"><path fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" d="${d}"/></svg>`;
  const MAGNIFIER = 'm20 20-4.2-4.2M10.8 17.6a6.8 6.8 0 1 0 0-13.6 6.8 6.8 0 0 0 0 13.6Z';
  const TV = 'M3.73252 2.67094C3.33229 2.28484 3.33229 1.64373 3.73252 1.25764C4.11291 0.890684 4.71552 0.890684 5.09591 1.25764L7.21723 3.30403C7.27749 3.36218 7.32869 3.4261 7.37081 3.49407H10.5789C10.6211 3.4261 10.6723 3.36218 10.7325 3.30403L12.8538 1.25764C13.2342 0.890684 13.8368 0.890684 14.2172 1.25764C14.6175 1.64373 14.6175 2.28484 14.2172 2.67094L13.364 3.49407H14C16.2091 3.49407 18 5.28493 18 7.49407V12.9996C18 15.2087 16.2091 16.9996 14 16.9996H4C1.79086 16.9996 0 15.2087 0 12.9996V7.49406C0 5.28492 1.79086 3.49407 4 3.49407H4.58579L3.73252 2.67094ZM4 5.42343C2.89543 5.42343 2 6.31886 2 7.42343V13.0702C2 14.1748 2.89543 15.0702 4 15.0702H14C15.1046 15.0702 16 14.1748 16 13.0702V7.42343C16 6.31886 15.1046 5.42343 14 5.42343H4ZM5 9.31747C5 8.76519 5.44772 8.31747 6 8.31747C6.55228 8.31747 7 8.76519 7 9.31747V10.2115C7 10.7638 6.55228 11.2115 6 11.2115C5.44772 11.2115 5 10.7638 5 10.2115V9.31747ZM12 8.31747C11.4477 8.31747 11 8.76519 11 9.31747V10.2115C11 10.7638 11.4477 11.2115 12 11.2115C12.5523 11.2115 13 10.7638 13 10.2115V9.31747C13 8.76519 12.5523 8.31747 12 8.31747Z'; // B 站's own 首页 glyph
  let backBtn = null, ghost = null, face = null, faceAll = false, standIn = null, standInTimer = 0, headerWatch = null, watchedHeader = null, barSeen = false;
  const capsulePage = () => (kind === 'watch' || kind === 'home') && s.slateEnabled;
  /** A snapshot key for a kind of page: the homepage keeps its own. */
  const dockKey = (key, k = kind) => k === 'home' ? `${key}-home` : key;
  /* Pressing back is answered at once. A homepage that has to load afresh takes 0.3–3s to arrive, and the video goes on
   * playing meanwhile: with nothing on screen to say the press was heard it looked frozen, then jumped. The video
   * page's paper is laid over it with the 场记板 standing at its first stripe (slate.css: <html data-btr-backing> and
   * #btr-slate-backing with one meter), after 200ms of nothing, so a page that comes out of the cache at once never
   * shows it. It goes with the page (pagehide, pageshow), or after 12s if the navigation does not happen. A second press
   * while it is up does nothing: it would go back twice. */
  let backing = null, backingTimer = 0, backingWait = 0;
  function backStart() {
    if (backing) return false;
    backing = document.createElement('div');
    backing.id = 'btr-slate-backing'; backing.setAttribute('aria-hidden', 'true'); backing.setAttribute('data-btr-flow-owned', '');
    // A quick return never needs to construct or paint a viewport-sized
    // placeholder. On a slow one, reveal it at the original 200ms mark.
    backingWait = setTimeout(() => {
      if (!backing || document.hidden) return;
      backing.append(blankMeter());
      backing.style.animationDelay = '0s';
      html.append(backing);
    }, 200);
    // The press is kept on the button: the paper below waits 200ms (a page out of the cache never shows it), and a miss
    // that answers within 120ms unloads this page before that, leaving 0.3s of a screen that looked untouched (BK-2).
    // The button stays in the look of the press until the page goes; it is part of the capsule's still.
    if (backBtn?.isConnected) { backBtn.style.setProperty('background', 'var(--sl-state-press)'); backBtn.style.setProperty('color', 'var(--sl-ink)'); backBtn.style.setProperty('transform', 'scale(var(--sl-scale-press))'); }
    put({'data-btr-backing': ''});
    backingTimer = setTimeout(backStop, 12000);
    return true;
  }
  function backStop() {
    if (!backing) return;
    clearTimeout(backingTimer); clearTimeout(backingWait);
    backing.remove(); backing = null;
    for (const k of ['background', 'color', 'transform']) backBtn?.style.removeProperty(k);
    put({'data-btr-backing': null});
  }
  addEventListener('pagehide', backStop);
  addEventListener('pageshow', backStop);
  // B 站 moves between videos (the right rail, 接下来) with pushState, in the same document. Back from there is a
  // same-document traversal: this page never unloads, so neither pagehide nor pageshow comes and the paper would stay
  // over the video for good, with the button dead (a second press is ignored while it is up). popstate is the end of
  // that kind of Back.
  addEventListener('popstate', backStop);
  function goBack() {
    const nav = globalThis.navigation;
    if (!backStart()) return;
    let prev;
    try { if (nav?.currentEntry && typeof nav.currentEntry.index === 'number' && nav.currentEntry.index >= 0) prev = nav.currentEntry.index > 0; } catch (_) {}
    if (core.backAction({prev, length: history.length, referrer: document.referrer, origin: location.origin}) === 'back') history.back();
    else location.assign(location.origin + '/');
  }
  function makeBack() {
    const b = document.createElement('button');
    b.type = 'button'; b.id = 'btr-slate-back'; b.title = '返回'; b.setAttribute('aria-label', '返回');
    b.setAttribute('data-btr-flow-owned', '');
    b.innerHTML = SVG('m15 5-7 7 7 7');
    b.addEventListener('click', e => { e.preventDefault(); goBack(); });
    return b;
  }
  function makeStandIn() {
    const nav = document.createElement('nav');
    nav.id = 'btr-slate-dock'; nav.setAttribute('aria-label', '导航'); nav.setAttribute('data-btr-flow-owned', '');
    nav.innerHTML = `<a class="btr-sl-brand" href="${location.origin}/"><svg viewBox="0 0 18 18" width="24" height="24" aria-hidden="true" focusable="false"><path fill="currentColor" fill-rule="evenodd" d="${TV}"/></svg><span>首页</span></a>` +
      '<form class="btr-sl-find" role="search" action="https://search.bilibili.com/all" method="get">' + SVG(MAGNIFIER) +
      '<input name="keyword" type="search" placeholder="搜索" aria-label="搜索" autocomplete="off" enterkeyhint="search"></form>';
    return nav;
  }
  function watchHeader() {
    const h = document.getElementById('biliMainHeader');
    if (h === watchedHeader) return;
    headerWatch?.disconnect(); watchedHeader = h;
    if (!h) return;
    headerWatch ||= new MutationObserver(() => syncDock());
    headerWatch.observe(h, {childList: true});
  }
  function syncDock() {
    const on = capsulePage() && !!document.body;
    if (!on) {
      backBtn?.remove(); ghost?.remove(); ghost = null; dropFace(true); standIn?.remove(); standIn = null; clearTimeout(standInTimer); standInTimer = 0;
      headerWatch?.disconnect(); watchedHeader = null; barWatch?.disconnect(); watchedBar = null;
      put({'data-btr-slate-back': null});
      return;
    }
    const bar = document.querySelector('.bili-header__bar');
    if (kind === 'watch') {
      if (bar) { barSeen = true; standIn?.remove(); standIn = null; clearTimeout(standInTimer); standInTimer = 0; }
      else if (!standIn && !standInTimer) {
        if (barSeen) console.info('[BiliThrottle] header bar gone after load', {readyState: document.readyState, headerChildren: document.getElementById('biliMainHeader')?.childElementCount ?? -1});
        standInTimer = setTimeout(() => {
          standInTimer = 0;
          if (kind === 'watch' && !document.querySelector('.bili-header__bar') && document.body) {
            standIn = makeStandIn();
            if (backBtn?.parentNode === document.body) backBtn.after(standIn); else document.body.prepend(standIn);
          }
          syncDock();
        }, barSeen ? 250 : 2000);
      }
      backBtn ||= makeBack();
      if (backBtn.parentNode !== document.body) document.body.prepend(backBtn);
      // Shown with a capsule under it, or in the moment between a header that went and our stand-in.
      put({'data-btr-slate-back': bar || standIn || (standInTimer && barSeen) ? '' : null});
    } else if (backBtn?.isConnected || standIn) {
      backBtn?.remove(); standIn?.remove(); standIn = null; clearTimeout(standInTimer); standInTimer = 0;
      put({'data-btr-slate-back': null});
    }
    if (bar) { watchBar(bar); measureSoon(); }
    syncGhost(bar);
    watchHeader();
  }
  const hasSearch = bar => !!bar?.querySelector('.center-search-container input');
  const inside = (p, q) => p.x >= q.x && p.y >= q.y && p.x + p.w <= q.x + q.w && p.y + p.h <= q.y + q.h;
  /** The well's contents: B 站's magnifier is a part of the face (its own size and stroke) when the snapshot has it,
   * else ours; the last placeholder where B 站's field draws its own. */
  function fillWell(el, parts) {
    const well = parts.find(p => p.k === 'search');
    if (!well || !parts.some(p => p.k === 'svg' && inside(p, well))) el.innerHTML = SVG(MAGNIFIER);
    if (well?.t) { const span = document.createElement('span'); span.textContent = well.t; el.append(span); }
  }
  const ghostLater = () => syncGhost(dock());
  /** Our search well and face, as long as B 站's header lacks its own. */
  function syncGhost(bar) {
    // Not during the arrival's transition: the well and the face are named parts of it.
    if (afterFlight(ghostLater)) return;
    const on = capsulePage(), parts = on ? faceParts() : [];
    lendHint(bar);
    const want = kind === 'watch' && on && !!bar && !!dockSearch && !hasSearch(bar);
    if (want && !ghost) {
      ghost = document.createElement('div');
      ghost.id = 'btr-slate-ghost'; ghost.setAttribute('aria-hidden', 'true'); ghost.setAttribute('data-btr-flow-owned', '');
      fillWell(ghost, parts);
      backBtn ? backBtn.after(ghost) : document.body.prepend(ghost);
    } else if (!want && ghost) {
      // B 站's field is in: ours goes in the same frame (it is drawn where the field is, so nothing moves or fades).
      ghost.remove(); ghost = null;
    }
    // The face stays until the header is complete (its entries and avatar can come in after the search field).
    const all = on && !!bar && !fullBar(bar) && parts.length > 0;
    if (all && !(face && faceAll)) {
      dropFace(true);
      face = makeFace(parts); faceAll = true;
      (ghost || backBtn?.isConnected) ? (ghost || backBtn).after(face) : document.body.prepend(face);
    } else if (!all && face && faceAll) dropFace(false, bar);
    // The homepage's server-rendered entries are held under it (slate.css) while the whole face is drawn.
    put({'data-btr-slate-face': kind === 'home' && face && faceAll ? '' : null});
  }
  /* The field gets the last placeholder until B 站 has its own (it asks for a trending search after mounting the field:
   * 1.4–4.8s of an empty field, 2026-12). An attribute on B 站's input, not a node: Vue sets its own value over it
   * when it has one. */
  const lent = new WeakSet();
  /* B 站's Vue writes its own trending text into the field after the handoff (1-4 s after landing, or already at
   * activation on a prerendered page), which crossfaded the capsule from X to Y (J-04). The homepage's text is pinned
   * for PIN_MS; the pin lets go once the reader is in the field. */
  const PIN_MS = 12000, pinSeen = new WeakSet();
  let pinned = '', pinUntil = 0;
  function lendHint(bar) {
    const input = bar?.querySelector('.center-search-container input');
    if (input && pinned && !pinSeen.has(input)) {
      pinSeen.add(input);
      const fix = () => {
        if (Date.now() < pinUntil && document.activeElement !== input && input.getAttribute('placeholder') !== pinned) input.setAttribute('placeholder', pinned);
      };
      fix();
      new MutationObserver(fix).observe(input, {attributes: true, attributeFilter: ['placeholder']});
    }
    if (!input || lent.has(input) || input.getAttribute('placeholder')) return;
    const t = faceParts().find(p => p.k === 'search')?.t;
    if (!t) return;
    lent.add(input);
    input.setAttribute('placeholder', t);
  }
  /** The placeholder the homepage capsule showed as the card was opened (HANDOFF): the well and B 站's field show it. */
  function keepHint(t) {
    if (typeof t !== 'string' || !t || /[<>]/.test(t)) return;
    const well = faceParts().find(p => p.k === 'search');
    if (well) well.t = t.slice(0, 40);
    let span = ghost?.querySelector('span');
    if (ghost && !span) { span = document.createElement('span'); ghost.append(span); }
    if (span) span.textContent = t.slice(0, 40);
    pinned = t.slice(0, 40); pinUntil = Date.now() + PIN_MS;
    lendHint(document.querySelector('.bili-header__bar'));
  }
  /* The face, taken off once B 站's header is complete, or `now` (the page changed, the reader went into the field). */
  let faceHold = 0, faceWaited = false, dotWatch = null;
  const MARK = '.right-entry :is([class*="red-num"],[class*="red-point"])';
  function dropFace(now, bar) {
    if (!face) return;
    const end = () => {
      if (afterFlight(end)) return;
      clearTimeout(faceHold); faceHold = 0; faceWaited = false; dotWatch?.disconnect(); dotWatch = null;
      face?.remove(); face = null; faceAll = false;
      put({'data-btr-slate-face': null});
    };
    if (now || !bar) { end(); return; }
    if (faceHold || dotWatch) return;
    // B 站's avatar is mounted but its picture is not drawn yet: ours stays over it until it is (else the circle shows
    // empty for a few frames: 140ms seen, 2026-12), 1.5s at most.
    const pic = bar.querySelector('.header-avatar-wrap img');
    if (!faceWaited && pic && !(pic.complete && pic.naturalWidth > 0) && typeof pic.decode === 'function') {
      faceWaited = true;
      const go = () => { if (!faceHold) return; clearTimeout(faceHold); faceHold = 0; dropFace(false, bar); };
      faceHold = setTimeout(go, 1500);
      pic.decode().then(go, go);
      return;
    }
    // The rest goes now; each unread badge stays until B 站's own is in at its place (it asks for the counts once the
    // header is up: they came 1.2s later, and one entry's up to 0.9s after another's), 4s at most. Matched in the
    // shared frame pass by where they sit, not in B 站's task that added the mark.
    const dots = [...face.children].filter(n => n.classList.contains('btr-sl-face-dot'));
    if (dots.length) {
      face.replaceChildren(...dots); faceAll = false;
      put({'data-btr-slate-face': null});
      const look = () => {
        if (!bar.isConnected) return end();
        if (!bar.querySelector(MARK)) return;
        FRAME.request('slate-boot-dots', {read: () => face ? landed(bar) : null, write: done => {
          if (!face || !done) return;
          for (const d of done) d.remove();
          if (!face.children.length) end();
        }});
      };
      dotWatch = new MutationObserver(look);
      dotWatch.observe(bar, {childList: true, subtree: true, attributes: true, attributeFilter: ['class']});
      faceHold = setTimeout(end, 4000);
      look();
      return;
    }
    end();
  }
  // The reader went into the field before the header was complete: B 站's own is shown at once.
  document.addEventListener('focusin', e => { if (face && e.target?.closest?.('.bili-header__bar')) dropFace(true); }, true);
  let faceRead = null, faceKind = '';
  /** The remembered face for this kind of page, checked (slate-core faceParts); read once per document and kind, the
   * first time in the task that draws the first frame, before anything can measure and replace it. */
  function faceParts() {
    if (faceRead && faceKind === kind) return faceRead;
    faceKind = kind;
    try { faceRead = core.faceParts?.(localStorage.getItem(dockKey(DOCK_FACE))) || []; } catch (_) { faceRead = []; }
    return faceRead;
  }
  const SVG_NS = 'http://www.w3.org/2000/svg';
  const svgFrom = ([tag, attrs, kids]) => {
    const n = document.createElementNS(SVG_NS, tag);
    for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
    for (const c of kids) n.append(svgFrom(c));
    return n;
  };
  /** Our drawing of the capsule's contents, each where the full header had it; the well first, under its parts. */
  function makeFace(parts) {
    const box = document.createElement('div');
    box.id = 'btr-slate-face'; box.setAttribute('aria-hidden', 'true'); box.setAttribute('data-btr-flow-owned', '');
    for (const p of [...parts].sort((a, b) => (b.k === 'search') - (a.k === 'search'))) {
      let n;
      if (p.k === 'search') {
        if (kind !== 'home') continue; // the video page's well is the ghost: it goes as soon as B 站's field is in
        n = document.createElement('div');
        fillWell(n, parts);
      } else if (p.k === 'svg') { n = svgFrom(p.svg); n.removeAttribute('width'); n.removeAttribute('height'); }
      else if (p.k === 'glyph') n = svgFrom(['svg', {viewBox: '0 0 18 18'}, [['path', {fill: 'currentColor', 'fill-rule': 'evenodd', d: TV}, []]]]);
      else if (p.k === 'avatar' && p.src) {
        // The picture the header showed last time, fetched at document_start (facePic): decoded with the frame.
        n = document.createElement('img'); n.alt = ''; n.decoding = 'sync'; n.src = p.src;
      } else { n = document.createElement('span'); if (p.t) n.textContent = p.t; }
      n.setAttribute('class', `btr-sl-face-${p.k}`);
      Object.assign(n.style, {left: p.x + 'px', top: p.y + 'px', width: p.w + 'px', height: p.h + 'px'});
      box.append(n);
    }
    return box;
  }
  /** Whether B 站's header is complete: its search field and the avatar (or 登录) are in. Until then slate.css holds the
   * capsule at the remembered width (--sl-dock-min as its maximum too), so a header still filling in never widens it. */
  const fullBar = bar => !!bar.querySelector(':is(.header-avatar-wrap,.header-avatar-unlogin-wrap)') && !!bar.querySelector('.center-search-container input');
  /** The face's unread badges B 站's own now cover (the same place, within a few px). Read in the frame pass. */
  function landed(bar) {
    const at = [...bar.querySelectorAll(MARK)].map(m => m.getBoundingClientRect()).filter(r => r.width);
    return [...face.children].filter(d => { const r = d.getBoundingClientRect(); return at.some(m => Math.abs(m.left - r.left) < 6 && Math.abs(m.top - r.top) < 6); });
  }
  /* The header's own entries come in deep inside the bar, seconds after it is mounted: watched until it is complete,
   * so its width is measured as soon as it is. */
  let barWatch = null, watchedBar = null;
  function watchBar(bar) {
    if (bar === watchedBar) return;
    barWatch?.disconnect(); watchedBar = bar;
    if (fullBar(bar)) return;
    barWatch ||= new MutationObserver(() => {
      if (!watchedBar) return;
      if (hasSearch(watchedBar)) { lendHint(watchedBar); if (ghost) syncGhost(watchedBar); }
      if (fullBar(watchedBar)) { barWatch.disconnect(); if (face) syncGhost(watchedBar); measureSoon(); }
    });
    barWatch.observe(bar, {childList: true, subtree: true});
  }
  /* Measured in the shared frame pass, not inside B 站's task that mounted the header (that would force its layout
   * there), and only once it is complete; once more a few seconds on, for the placeholder and the unread marks. */
  let measuring = false, measured = null, again = false;
  function measureSoon() {
    const bar = document.querySelector('.bili-header__bar');
    if (measuring || !bar || bar === measured || !fullBar(bar) || !capsulePage()) return;
    measuring = true;
    const k = kind;
    FRAME.request('slate-boot-dock', {read: () => {
      measuring = false;
      const b = document.querySelector('.bili-header__bar'), m = b && kind === k && capsulePage() ? dockSize(b) : null;
      if (m) { measured = b; m.kind = k; } // once per header: B 站 mounts a new one when it remounts
      return m;
    }, write: keepDock});
  }
  /** The full header's width (search, entries, avatar or 登录 all mounted) and where its search field starts. The
   * homepage's capsule settles to a smaller scale as the page scrolls (slate.css): every offset is taken back to its
   * own size. */
  function dockSize(bar) {
    if (!fullBar(bar)) return null;
    const b = bar.getBoundingClientRect(), k = bar.offsetWidth > 0 ? b.width / bar.offsetWidth : 1;
    if (!b.width) return null;
    let right = b.left;
    for (const c of bar.children) { const r = c.getBoundingClientRect(); if (r.width) right = Math.max(right, r.right); }
    const w = Math.round((right - b.left) / k + (parseFloat(getComputedStyle(bar).paddingRight) || 0));
    const f = bar.querySelector('#nav-searchform')?.getBoundingClientRect(), x = f?.width ? Math.round((f.left - b.left) / k) : 0;
    return {w, x, face: faceOf(bar, b, k)};
  }
  /** The brand, the entry icons and the avatar (or 登录) as they sit in the complete header, for slate-core faceParts. */
  function faceOf(bar, b, k = 1) {
    const parts = [];
    const at = (kind, el, extra) => {
      const r = el?.getBoundingClientRect();
      if (r?.width && r.height) parts.push({k: kind, x: Math.round((r.left - b.left) / k), y: Math.round((r.top - b.top) / k), w: Math.round(r.width / k), h: Math.round(r.height / k), ...extra});
    };
    const visible = list => [...list].find(n => n.getBoundingClientRect().width > 0);
    const brand = bar.querySelector('.left-entry .left-entry__item-trigger');
    at('glyph', visible(brand?.querySelectorAll('.big-logo, svg') || []));
    const word = visible(brand?.querySelectorAll('.trigger-text, .default-entry span') || []);
    // B 站's wordmark variant leaves the label empty and slate.css writes 首页 into it (::before), so both variants have
    // the same width: the label is read from there too. This runs in the measuring pass, which reads layout anyway.
    const label = word && (word.textContent.trim() || (getComputedStyle(word, '::before').content.match(/^"(.*)"$/)?.[1] || ''));
    if (label) at('text', word, {t: label.slice(0, 8)});
    for (const icon of bar.querySelectorAll('.right-entry .right-entry__item-trigger svg.trigger-icon, .right-entry .right-entry__outside svg')) {
      const svg = core.svgData?.(icon);
      if (svg) at('svg', icon, {svg});
    }
    // Unread marks on the entries (B 站's red dot or count), drawn where the mark was, with its count: the next page's
    // first frame shows the badge as it was left, and B 站's own lands on it (a stale count is put right then, 1–4s on).
    for (const mark of bar.querySelectorAll(MARK)) { const t = mark.textContent.trim(); at('dot', mark, core.faceCount?.(t) ? {t} : {}); }
    const login = bar.querySelector('.header-avatar-unlogin-entry');
    if (login) at('login', login, {t: login.textContent.trim().slice(0, 8)});
    else {
      const pic = visible(bar.querySelectorAll('.header-avatar-wrap :is(img, picture, .bili-avatar), .header-avatar-wrap--container'));
      // The public face picture the header shows, as an https URL on B 站's image host (slate-core faceSrc), or none.
      const img = pic?.matches?.('img') ? pic : pic?.querySelector?.('img');
      let src = img?.currentSrc || img?.src || '';
      if (src.startsWith('//')) src = 'https:' + src;
      at('avatar', pic, core.faceSrc?.(src) ? {src} : {});
    }
    // The search field's well and its placeholder (a trending search B 站 fills in), its magnifier at B 站's own size
    // and stroke, and the palette's keycap (slate-palette.js) at its end.
    const form = bar.querySelector('#nav-searchform'), input = bar.querySelector('.center-search-container input');
    const t = (input?.getAttribute('placeholder') || input?.getAttribute('title') || '').trim().slice(0, 40);
    at('search', form, t ? {t} : {});
    const glass = form?.querySelector('.nav-search-btn svg'), svg = glass && core.svgData?.(glass);
    if (svg) at('svg', glass, {svg});
    const key = form?.querySelector('.btr-sl-kbd');
    if (key && key.getBoundingClientRect().width) at('key', key, {t: key.textContent.trim().slice(0, 8)});
    // The hairline before the entries (slate.css draws it as the entries' ::before: a box of its own to measure is
    // not there, so it is placed from its style, at the start of the entries, centred on their height).
    const entries = bar.querySelector('.right-entry'), line = entries && getComputedStyle(entries, '::before');
    if (line && line.content !== 'none' && line.display !== 'none') {
      const r = entries.getBoundingClientRect(), w = parseFloat(line.width) || 1, h = parseFloat(line.height) || 20;
      if (r.width) parts.push({k: 'rule', x: Math.round((r.left - b.left) / k + (parseFloat(line.marginLeft) || 0)), y: Math.round((r.top - b.top) / k + (r.height / k - h) / 2), w: Math.max(1, Math.round(w)), h: Math.round(h)});
    }
    return core.faceParts?.(parts) || [];
  }
  /** Kept for the next page of the same kind. */
  function keepDock(m) {
    if (!m) return;
    const {w, x, kind: k} = m;
    if (m.face?.length) {
      try {
        const key = dockKey(DOCK_FACE, k), was = localStorage.getItem(key);
        const f = JSON.stringify(core.faceKeep ? core.faceKeep(was, m.face) : m.face);
        if (was !== f) localStorage.setItem(key, f);
      } catch (_) {}
    }
    // Once more when the late parts (the placeholder, the unread marks) have come.
    if (!again) { again = true; setTimeout(() => { measured = null; measureSoon(); }, 4000); }
    if (k !== kind) return;
    // Written in the frame pass that measured them, with its other root writes.
    if (k === 'watch' && x > 40 && x < 400 && String(x) !== dockSearch) {
      dockSearch = String(x);
      rootWrite({}, {'--sl-dock-search-x': x + 'px'});
      try { localStorage.setItem(DOCK_SEARCH, dockSearch); } catch (_) {}
    }
    if (!(w > 200) || String(w) === dockMin) return;
    dockMin = String(w);
    rootWrite({}, {'--sl-dock-min': w + 'px'});
    try { localStorage.setItem(dockKey(DOCK_W, k), dockMin); } catch (_) {}
  }
  /* The snapshot's sizes for this kind of page, inline on <html>: at document_start, in the task before the first frame
   * (the capsule in slate.css and its trailing slot in ui-kit.js take their first-frame width from them), and again in
   * the frame pass after a move to another kind of page. The avatar's picture is fetched now, so it is decoded by the
   * time the face is drawn (an empty circle for a frame otherwise); on a prerendered page only once it is shown. */
  let dockMin = '', dockSearch = '', dockKind = '', facePic = null;
  function dockVars() {
    dockKind = kind;
    dockMin = dockSearch = '';
    if (capsulePage()) {
      try { dockMin = String(Number(localStorage.getItem(dockKey(DOCK_W))) || ''); if (kind === 'watch') dockSearch = String(Number(localStorage.getItem(DOCK_SEARCH)) || ''); } catch (_) {}
      const a = !document.prerendering && faceParts().find(p => p.k === 'avatar' && p.src);
      if (a && facePic?.src !== a.src) { facePic = new Image(); facePic.decoding = 'async'; facePic.src = a.src; facePic.decode?.().catch(() => {}); }
    }
    return {'--sl-dock-min': dockMin ? dockMin + 'px' : null, '--sl-dock-search-x': dockSearch ? dockSearch + 'px' : null};
  }
  if (capsulePage()) put({}, dockVars()); else dockKind = kind;
  /* The homepage's header is in B 站's server HTML: the face goes in with it, in the frame that first paints the bar
   * (the video page does the same from parseWatch). */
  if (kind === 'home' && s.slateEnabled && document.readyState === 'loading') {
    const seen = new MutationObserver(() => { if (document.querySelector('.bili-header__bar')) { seen.disconnect(); queueMicrotask(syncDock); } });
    seen.observe(html, {childList: true, subtree: true});
    document.addEventListener('DOMContentLoaded', () => seen.disconnect(), {once: true});
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', syncDock, {once: true}); else syncDock();
  addEventListener('load', () => { syncDock(); setTimeout(syncDock, 3000); }, {once: true});
  listeners.add(() => {
    if (dockKind !== kind) rootWrite({}, dockVars());
    if (kind === 'watch' && document.readyState !== 'loading') upIn();
    if (document.body) syncDock();
    preLayout(); syncMemTab(); planOutline();
  });

  // First frame of a video page: the colours remembered for it (ambIntent, or the last visit), unless the reader chose
  // their own (accent.js, data-btr-accent=custom). slate-watch.js reads the cover again and changes them only if they differ.
  if (!html.hasAttribute('data-btr-accent')) {
    const pal = core.ambPalette(core.ambRecall(location.pathname), !!ui?.isDark?.());
    if (pal) put({}, pal); // one style write, through the file's one root writer
  }
  globalThis.__BTR_SLATE__ = Object.freeze({
    get settings() { return {...s}; }, get kind() { return kind; },
    active: () => !!html.getAttribute('data-btr-slate'), moving,
    on(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    refresh: apply, alignCard, afterFlight,
    get feedPosition() { return feedPosition && performance.now() - feedPosition.at < 800 ? {...feedPosition} : null; },
    /** The 「脉络」 decision for this video ({kind, height, video, bvid, vp, idx, ai, plan}), null before it is made. */
    get outline() { return outline ? {...outline} : null; },
    /** Decide again now (slate-watch.js, after the outline index or the AI flag changed); waits for the chapters as before. */
    replan: planOutline
  });
})();
