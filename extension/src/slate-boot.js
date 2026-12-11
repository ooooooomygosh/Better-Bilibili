/* BiliThrottle 场记 (Slate) — switches the redesign on before the first paint, and carries a cover from the homepage
 * into the player. Isolated world, document_start, every www.bilibili.com page.
 *
 * slate*.css do nothing until <html data-btr-slate="…">. The last known settings are mirrored in this origin's
 * localStorage, so the attribute is set synchronously, before chrome.storage answers: no flash of B 站's own look.
 *
 * Homepage → video (same tab): a pressed card sinks; on the click our copy of its cover (#btr-slate-held, sharp: the
 * size the player will show, fetched when the pointer rests on the card) travels at once to where the player will be,
 * while the homepage gives way to the video page's paper (#btr-slate-scrim): the card's title where the title will be,
 * blanks for the danmaku bar and the rail, the 场记板 meter. The video page takes one to three seconds to arrive from
 * outside the mainland and Chrome freezes the old page from its capture until the new one is drawn, so the travel and
 * the sheet happen before that, in this document. On the new page the cover
 * ("btr-hero") hands over to the poster in place (or finishes the flight from where it was captured), and a sharper
 * copy replaces the card's 672px one as the page lands. Back (bfcache restore): the picture flies home into its card
 * (flyBack); a homepage that loaded afresh flies to the card's old place while its feed is put back (returnTo), else
 * crossfades. <html data-btr-vt=open|back|late> tells slate.css which way; the capsule travels as "btr-dock". Every
 * other cross-document transition is skipped. Timings are slate.css's --sl-m-* tokens. With less motion (the OS
 * setting, or 动效 off) the sheet is laid all the same and the cover stays where it is; the video page shows the
 * cover in the player's box, unflown. On the video page what has not come yet is drawn as blanks on its final geometry
 * (#btr-sl-blank, from the first frame, retired by data-btr-sl-upin / -sendin / -cmtin / -railready). Back from a
 * video: the press is answered at once (#btr-slate-backing), and a homepage that loads afresh holds the transition
 * until its feed is back (data-btr-vt-wait).
 *
 * Video page, before the first frame, from the mirrored settings: the studio layout's attributes and sizes (studio.js
 * takes over at document_idle), and what slate-watch.js would decide once Vue has hydrated: the UP card on the byline
 * (<html data-btr-sl-byline>), the remembered rail tab (data-btr-sl-memtab), 「脉络」's content and height
 * (data-btr-sl-outline, --btr-sl-outline-h; with slate-watch.js's data-btr-sl-railready the rail is revealed once,
 * data-btr-sl-railshown after the fade), and, read off B 站's server text as it is parsed, the short publish time
 * (--btr-sl-date), a placeholder description (data-btr-sl-nodesc) and the 速览 line's held row (data-btr-sl-vwait).
 * A back button over the capsule's first 44px (#btr-slate-back, never inside B 站's header), and a minimal capsule of
 * our own if B 站's header fails to render.
 *
 * Video page and homepage: the capsule is complete on its first frame (K2). What the last complete header showed
 * (width, search well and placeholder, icons, unread badges and their counts, avatar) is kept per kind of page and
 * drawn until B 站's own are in (#btr-slate-ghost, #btr-slate-face; <html data-btr-slate-face> on the homepage while
 * the whole face is up).
 */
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
  function name(el, n) { if (el) { el.style.viewTransitionName = n; el.setAttribute('data-btr-slate-vt', ''); } }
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
  function put(attrs = {}, vars = {}) {
    if (gather) { Object.assign(gather.attrs, attrs); Object.assign(gather.vars, vars); return; }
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
   * (navigator.deviceMemory under 8 GB) <html data-btr-vt-lite> goes with it: slate.css then drops the full-page blur
   * of the page stepping back, the costliest part of the transition. */
  const LITE = Number(navigator.deviceMemory) > 0 && Number(navigator.deviceMemory) < 8;
  const vtMark = v => put({'data-btr-vt': v, 'data-btr-vt-lite': LITE ? '' : null});
  function unname() {
    document.querySelectorAll('[data-btr-slate-vt]').forEach(n => { n.style.viewTransitionName = ''; n.removeAttribute('data-btr-slate-vt'); });
    put({'data-btr-vt': null, 'data-btr-vt-lite': null, 'data-btr-vt-dock': null, 'data-btr-vt-set': null, 'data-btr-vt-wait': null}, {'--sl-m-dock-dx': null, '--sl-m-dock-dy': null});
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
   * video page's (from the first frame, laid by anchor positioning on B 站's own boxes) and the homepage's sheet (laid
   * on the click, from the studio geometry). Built from a fixed table: no measuring, no layout reads. A blank is only
   * four kinds of mark (.l a line on the baseline where text will be, .w a well, .c a cover well, .r a rule) and the
   * 场记板 meter, whose count slate.css works out from the attributes the page already writes. 「脉络」 draws 12 rows
   * and is clipped to --btr-sl-outline-h by CSS, so its decision needs no script. The rail's list waits for its kind
   * (core.blankKind): 'pod' (40px rows under a 合集 header), 'next' (144×81 cover wells, 97px cards), 'rows' (40px
   * rows); blankKindLate() adds it once the rail's text says. A blank is removed on its animationend, the node with the
   * last one. */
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
    // The real bar (measured): 「n 人正在看」 at 0, the switch and settings icons 24px at 105 and 141, the input well from 177 to
    // the edge (36px, radius 12) with the 发送 button inside its right end.
    bmark(s, 'l t', 0, 'calc(50% - 5px)', 70, 10);
    bmark(s, 'w o', 105, 'calc(50% - 12px)', 24, 24); bmark(s, 'w o', 141, 'calc(50% - 12px)', 24, 24);
    bmark(s, 'w', 177, 'calc(50% - 18px)', 'calc(100% - 177px)', 36);
    bmark(s, 'w w2', 'calc(100% - 66px)', 'calc(50% - 14px)', 58, 28);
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
    const t = (a.closest(CARD) || a).querySelector('.bili-video-card__info--tit');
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
  const NOT_OPEN = '[data-btr-act],.bili-watch-later,.bili-video-card__info--no-interest';
  const NOT_PRESS = `${NOT_OPEN},.v-inline-player button,.v-inline-player [class*="mute"],.btr-inline-mute`;
  let pressed = null;
  const release = () => { pressed?.removeAttribute('data-btr-pressing'); pressed = null; };
  document.addEventListener('pointerdown', e => {
    if (kind !== 'home' || !moving() || e.button !== 0) return;
    const a = e.target.closest?.('a[href]');
    if (!a || !VIDEO_LINK.test(a.href) || e.target.closest(NOT_PRESS)) return;
    release();
    pressed = a.closest('.bili-video-card'); pressed?.setAttribute('data-btr-pressing', '');
    coverOf(a)?.decode?.().catch(() => {}); // decoded before the page is captured, so the flight starts with a picture
    intent(a);
  }, true);
  /* The sharp cover (the held copy is drawn at the player's size, the card's picture is 672px wide): fetched when the
   * pointer rests on a card for a moment (hover intent) or presses it, at the width the player will have times the
   * screen's density, the very URL sharpen() asks for on the video page, so it is one request and the page finds it in
   * the cache. One request per card and size, never a run of them while the pointer sweeps over the feed: only a card
   * the pointer stays on for INTENT_MS, and the last few are kept. */
  const INTENT_MS = 140, intents = new Map();
  let intentCard = null, intentTimer = 0;
  function intent(a) {
    if (kind !== 'home' || !moving() || !sameTab() || navigator.connection?.saveData) return null;
    const img = coverOf(a), place = img && target();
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
    if (kind !== 'home' || e.pointerType === 'touch') return;
    const a = e.target.closest?.('a[href]');
    if (!a || !VIDEO_LINK.test(a.href) || e.target.closest(NOT_PRESS)) return;
    const card = a.closest('.bili-video-card') || a;
    if (card === intentCard) return;
    intentCard = card; clearTimeout(intentTimer);
    intentTimer = setTimeout(() => { if (intentCard === card && card.isConnected) { intent(a); ambIntent(a); } }, INTENT_MS);
  }, true);
  document.addEventListener('pointerout', e => {
    if (intentCard && !intentCard.contains(e.relatedTarget)) { intentCard = null; clearTimeout(intentTimer); }
  }, true);
  document.addEventListener('pointercancel', release, true);
  document.addEventListener('pointerup', e => { if (pressed && !pressed.contains(e.target)) release(); }, true);
  const sameTab = () => !!s.slateSameTab;
  /* The video's colour before its page exists (B6): a card the pointer rests on has its 64x36 cover read once (hdslb
   * answers CORS with *), its colours kept per video (slate-core ambRemember). The video page paints them on its first
   * frame, so the skeleton, the canvas tint and the bloom are the video's from the start, in this tab or a new one. */
  function ambIntent(a) {
    if (navigator.connection?.saveData || core.ambRecall(a.href)) return;
    const img = coverOf(a), src = img && (img.currentSrc || img.src);
    if (!src || !/hdslb\.com/.test(src)) return;
    const pic = new Image(); pic.crossOrigin = 'anonymous'; pic.decoding = 'async';
    pic.src = src.replace(/@[^/]*$/, '') + '@64w_36h_1c.webp';
    pic.decode().then(() => {
      const cv = document.createElement('canvas'); cv.width = 16; cv.height = 9;
      const g = cv.getContext('2d', {willReadFrequently: true}); g.drawImage(pic, 0, 0, 16, 9);
      const d = g.getImageData(0, 0, 16, 9).data, half = side => { const out = []; for (let y = 0; y < 9; y++) for (let x = side ? 8 : 0; x < (side ? 16 : 8); x++) { const i = (y * 16 + x) * 4; out.push(d[i], d[i + 1], d[i + 2], 255); } return core.accentOf(out); };
      const acc = core.accentOf(d);
      core.ambRemember(a.href, acc, acc && half(1), acc && half(0));
    }, () => {});
  }

  /* The click, before the new page can be drawn (slate.css, <html data-btr-leaving>): the homepage gives way to the video
   * page's paper, laid in 180ms, with the clicked card's title where the title will be and the blanks of the danmaku bar
   * and the rail (the rest of what the video page is, drawn on its final geometry, slate-core sheetBoxes); the cover is
   * lifted off the card and travels to where the player will be. The copy shows only once its picture has decoded (a
   * frame, usually): until then the card's own cover is what is seen, so the picture never blinks out; the sharp one
   * (intent) replaces it the moment it has decoded. Without motion it stays where it is (data-btr-leaving=still). */
  let held = null, heldFrom = null, scrim = null, holdTimer = 0, travel = null, dest = null, heldAt = 0;
  function hold(img, src, at, from, still, title = '', sharp = null) {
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
    held.style.setProperty('--sl-m-held-from', String(Math.min(1, Math.max(.9, from || 1))));
    const mine = held;
    html.append(scrim, held);
    put({'data-btr-leaving': still ? 'still' : ''});
    let shown = false;
    const show = () => {
      if (shown || held !== mine) return; shown = true;
      mine.setAttribute('data-btr-ready', '');
      if (still) return;
      // The cover leaves its card: the card keeps an empty well where it was (slate.css, data-btr-lifted).
      img?.closest('.bili-video-card')?.setAttribute('data-btr-lifted', '');
      startTravel(mine, at, from);
    };
    const decoded = pic.decode ? pic.decode() : Promise.resolve();
    decoded.then(show, show);
    setTimeout(show, 150); // a picture that will not decode in time: show what there is
    // Never left standing if the navigation does not happen (stopped, failed, or cancelled by the site).
    holdTimer = setTimeout(abandon, HANDOFF_MS);
    return held;
  }
  /* The travel: transform only, so the compositor runs it while the main thread waits for the network. The copy is laid
   * out at the player's box from here on and the first keyframe puts it back over the card (slate-core travel), so it is
   * a full-size picture scaled down, sharp all the way, and captured at the player's size. Its corners are
   * counter-scaled so they read as the card's at the start and the player's on arrival. */
  function startTravel(el, at, from) {
    const t = dest && el.animate && core.travel(at, dest, {from, rc: px('--sl-r-cover') || 12, rp: px('--sl-m-r-player') || 18});
    if (!t) return;
    // In the same task as the animation: the frame that lays the copy out at the player's size also draws it scaled
    // back onto the card.
    Object.assign(el.style, {left: dest.left + 'px', top: dest.top + 'px', width: dest.width + 'px', height: dest.height + 'px'});
    const opts = {duration: ms('--sl-m-d-fly', 520), easing: getComputedStyle(html).getPropertyValue('--sl-m-ease-fly').trim() || 'cubic-bezier(.3,.1,.1,1)', fill: 'forwards'};
    travel = el.animate(t.frames, opts);
  }
  function unhold() {
    clearTimeout(holdTimer);
    travel?.cancel(); travel = null; dest = null;
    held?.remove(); scrim?.remove(); held = scrim = heldFrom = null;
    document.querySelectorAll('.bili-video-card[data-btr-lifted]').forEach(c => c.removeAttribute('data-btr-lifted'));
    put({'data-btr-leaving': null});
  }
  function abandon() { leavingTo = ''; clearTimeout(waitTimer); waitTimer = 0; backStop(); if (!held) return; unhold(); unname(); release(); try { sessionStorage.removeItem(HANDOFF); } catch (_) {} }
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
    if (!s.slateEnabled || kind !== 'home' || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return release();
    const a = e.target.closest?.('a[href]');
    if (!a || e.target.closest(NOT_OPEN)) return release();
    const m = VIDEO_LINK.exec(a.href);
    if (!m || !sameTab()) return release();
    if (leavingTo && held) { e.preventDefault(); return; }
    leavingTo = a.href;
    const target = a.getAttribute('target');
    if (target !== null && target !== '_self') {
      a.setAttribute('target', '_self');
      setTimeout(() => { if (a.getAttribute('target') === '_self') a.setAttribute('target', target); });
    }
    const img = coverOf(a);
    const cover = img?.currentSrc || img?.src || '';
    const sharp = intent(a);
    const cardTitle = titleOf(a);
    // The cover's box as laid out (offset size: without the press), centred where the pressed card is now.
    const box = img?.closest('.bili-video-card__image') || img, r = box?.getBoundingClientRect();
    let at = {};
    if (r?.width) {
      const w = box.offsetWidth || r.width, h = box.offsetHeight || r.height, x = r.left + r.width / 2, y = r.top + r.height / 2;
      at = {x, y, l: x - w / 2, t: y - h / 2, w, h};
    }
    try {
      // The placeholder the capsule shows now: the video page's well shows the same words through the flight (B 站
      // asks for a trending search on every page, so the snapshot's can differ from the one just seen).
      const ph = (dock()?.querySelector('.center-search-container input')?.getAttribute('placeholder') || '').trim().slice(0, 40);
      // The sharp copy goes along when it has decoded: the poster then starts sharp, not as the card's 672px picture.
      sessionStorage.setItem(HANDOFF, JSON.stringify({id: m[1], cover: sharp?.ready ? sharp.url : cover, at: Date.now(), ph, ...at}));
      // Where the card sat on screen, for the way back when the homepage has to load afresh (returnTo).
      // And where the capsule was: on the way back it glides home from the video page's (dockBack).
      const d = at.w ? dock()?.getBoundingClientRect() : null;
      if (at.w) sessionStorage.setItem(RETURN, JSON.stringify({id: m[1], cover, l: at.l, t: at.t, w: at.w, h: at.h, sy: Math.round(scrollY), at: Date.now(), dock: d?.width ? {l: Math.round(d.left), t: Math.round(d.top)} : null}));
    } catch (_) {}
    unname();
    if (cover && at.w && (!moving() || document.startViewTransition !== undefined)) {
      hold(img, cover, at, r.width / at.w, !moving(), cardTitle, sharp);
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

  /* ---------- every page: only homepage → video and back animate ---------- */
  /** The kind of page a URL leads to, as this script names its own ('home', 'watch', …); '' off www.bilibili.com. */
  function kindOf(url) {
    try { const u = new URL(url); return u.hostname === location.hostname ? core.page(site ? site.withoutLanguage(u.pathname) : u.pathname) : ''; } catch (_) { return ''; }
  }
  addEventListener('pageswap', e => {
    if (!e.viewTransition) return;
    const to = e.activation?.entry?.url || '';
    // Homepage → video: the cover is captured wherever its travel has taken it (the copy, once it shows; else the
    // card's own cover), and the video page goes on from there.
    if (kind === 'home' && held && heldFrom && VIDEO_LINK.test(to) && moving()) {
      const ready = held.hasAttribute('data-btr-ready'), el = ready ? held : heldFrom;
      unname(); name(el, 'btr-hero'); name(dock(), 'btr-dock'); name(slot(), 'btr-dock-slot');
      // From here until the video page is drawn the browser shows a still of this page: the sheet's meter would stop
      // mid-breath and read as a stall. It steps to its second stripe and holds still instead (slate.css,
      // data-btr-swapped on the scrim). The sheet counts as laid (HANDOFF.set) once the paper has had its 180ms: the
      // still is then the video page's own paper and the new page is laid over it (data-btr-vt-set).
      const set = !!scrim && performance.now() - heldAt >= 180;
      scrim?.setAttribute('data-btr-swapped', '');
      const r = (ready ? held : heldFrom.closest('.bili-video-card__image') || heldFrom).getBoundingClientRect();
      try {
        const h = JSON.parse(sessionStorage.getItem(HANDOFF) || 'null');
        if (h && r.width) {
          const placed = !!dest && ['left', 'top', 'width', 'height'].every(k => Math.abs((k === 'left' ? r.left : k === 'top' ? r.top : r[k]) - dest[k]) < 2);
          // Where the capsule is as it leaves: its contents on the video page ride with it from here (dockRide).
          const d = dock()?.getBoundingClientRect(), at = d?.width ? {l: Math.round(d.left), t: Math.round(d.top)} : null;
          sessionStorage.setItem(HANDOFF, JSON.stringify({...h, l: r.left, t: r.top, w: r.width, h: r.height, x: r.left + r.width / 2, y: r.top + r.height / 2, placed, set, dock: at}));
        }
      } catch (_) {}
      return;
    }
    // Video → homepage: the picture goes back into its card. The homepage decides on reveal whether the card is there.
    const here = VIDEO_LINK.exec(location.href);
    if (kind === 'watch' && moving() && here && kindOf(to) === 'home') {
      // What is on screen there: the cover, if it has not handed over yet, else the picture with its black, rounded box
      // (.bpx-player-video-area paints both). Naming only the picture inside it left that box behind in the page's
      // still, a dark panel fading where the player was while the picture flew home (2026-12).
      const pic = document.getElementById('btr-slate-poster') || document.querySelector('#bilibili-player .bpx-player-video-area') || document.querySelector('#bilibili-player .bpx-player-video-wrap') || document.querySelector('#bilibili-player video');
      const r = pic?.getBoundingClientRect();
      if (pic && r.bottom > 0 && r.top < innerHeight) {
        // Where the picture and the capsule leave from: the homepage flies them from there (flyBack, dock offsets).
        const d = dock()?.getBoundingClientRect(), at = d?.width ? {l: Math.round(d.left), t: Math.round(d.top)} : null;
        try { sessionStorage.setItem(BACK, JSON.stringify({id: here[1], at: Date.now(), l: r.left, t: r.top, w: r.width, h: r.height, dock: at})); } catch (_) {}
        unname(); name(pic, 'btr-hero'); name(dock(), 'btr-dock'); name(slot(), 'btr-dock-slot');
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
   * The top of the rail holds the video's outline (slate-watch.js): the UP主's own chapters, else an AI outline already
   * made for this video (cached on this computer), else, while AI is set up, a one-line offer to make one; or nothing.
   * Its height has to be known before the rail is drawn (slate-watch.css reserves it; slate.css keeps the rail undrawn
   * until then, a static rule), so it is decided here from what is at hand, without waiting for Vue or slate-watch.js:
   * the chapters in B 站's player API answer (slate-early.js, <html data-btr-sl-vp>), the outline index and the AI flag
   * slate-watch.js mirrors into localStorage, and the chapter index this script keeps (slate-outline-core remember: how
   * many chapters each part had; slate-core vpRowsRemember: the titles of those that had some), which decides a part
   * opened before at once (when its titles are kept too: slate-core vpForetell). Otherwise the decision waits for the
   * player's answer: on the first video until Vue has hydrated, then 1.5s more (or 2s after the request went out, when
   * that is later), or until a request ended without one; never past 6s from the document's response, which a timer
   * of its own enforces (a late answer never grows 「脉络」 for this view); after a move inside the page 2.4s, or while a
   * request is on its way (<html data-btr-sl-vp-pending>), at
   * most 5s (slate-core outlineWait). Written as <html data-btr-sl-outline=up|ai|ask|none> and --btr-sl-outline-h, from
   * slate-outline-core.js plan() fed the window's height at document_start (the row limit depends on it; every plan of
   * the document gets the same number); a document event 'btr-slate-outline' says so.
   * Once the rail has been drawn with a decision, nothing changes its height for that page that the reader did not ask
   * for (slate-core outlineKeep): chapters that come later stay on the player's progress bar for this view; only the
   * player's own titles for a block of the same size the index foretold, or an AI outline made here, come in. A move to
   * another video or part keeps the old decision on screen until the new one is made, and that one may resize the
   * block (eased, slate-watch.css). */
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
    if (e.pointerType === 'touch') return;
    const t = preTarget(e.target);
    const id = t ? t.join('|') : null;
    if (id === preOver) return;
    preOver = id; clearTimeout(preTimer); preTimer = 0;
    if (t) preTimer = setTimeout(() => { preTimer = 0; if (preOver === id) readAhead(...t); }, PRE_DWELL);
  }, {capture: true, passive: true});
  document.addEventListener('pointerdown', e => { const t = e.button === 0 && preTarget(e.target); if (t) readAhead(...t); }, {capture: true, passive: true});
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
   * part of it final (<html data-btr-sl-railready>); if that script has not said so in time (slate-core railReadyAt: a
   * while after the decision and after parsing), this script says it, so the rail is never held for good. When the fade
   * is over, <html data-btr-sl-railshown> takes every animation off the rail for good: a later rule that names another
   * animation for a moment (the swap fade of a move to another episode) and gives it back would otherwise run the reveal
   * from transparent again, under the pointer. Set when the reveal ends, or shortly after it can have started in case no
   * animation runs (hidden tab, less motion); never before (the eases slate-watch.css keys on it would run unseen). */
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
  const railFading = () => (document.getAnimations?.() || []).some(a => a.animationName === 'sl-rail-in' && a.playState === 'running' && !!a.effect?.target?.closest?.(RAIL));
  document.addEventListener('animationend', e => {
    if (e.animationName !== 'sl-rail-in') return;
    const mark = SETTLED.find(([sel]) => e.target.matches?.(sel));
    if (mark) put({[mark[1]]: ''});
    if (!railFading()) railShown();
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

  /* ---------- a prerendered video page says whether it has settled ----------
   * A card click that finds its page still loading in a prerender activates it at once, and the browser then shows a
   * still of the homepage, whatever state the click's animation was in, until that page can draw its first frame: 0.3-2s
   * of a frozen screen (acceptance J-01). The prerendered page therefore leaves a note in localStorage (the only store
   * a prerender and its opener share before activation): a beat every 150ms while it loads, and ready once the document is parsed (DOMContentLoaded: the load event can
   * be seconds later, held by media) and the main thread has been idle once. The homepage (clickWait) keeps the old page alive, with its
   * paper, cover flight and meter running, until the note says ready, the beats stop (the prerender was dropped) or
   * PRE_WAIT is up, and only then navigates. */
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
    try {
      const n = JSON.parse(localStorage.getItem(PRE + id) || 'null'), age = n ? Date.now() - n.t : Infinity;
      return !n ? '' : n.ready ? (age < 60000 ? 'ready' : '') : age < PRE_DEAD ? 'wait' : '';
    } catch (_) { return ''; }
  }

  /* ---------- video page: B 站's server text, written the way it will stay ----------
   * Two things on the left column are B 站's server text that slate-watch.js (document_idle, often after the first
   * frames) gives its final form: the publish time (the server writes "2026-11-12 16:30:00" in China time; the data
   * line shows the short form in the reader's own zone, slate-watch-core pubDate, drawn by slate-watch.css from
   * --btr-sl-date) and a placeholder description ("-", 无 …: the card then holds the tags alone,
   * <html data-btr-sl-nodesc>). Both are read here as the parser lays them down, before they can be painted, so the
   * first frame already shows what slate-watch.js keeps: the same functions on the same text. The 速览 line's row is held
   * from the start when the brief index (slate-watch.js) has this video (<html data-btr-sl-vwait>). The rail's first
   * appearance starts 「脉络」's limit on this first video. The byline row (the toolbar the UP card is laid onto,
   * <html data-btr-sl-byline>) is held by slate.css until the card itself is parsed (<html data-btr-sl-upin>): the rail
   * comes after the left column in B 站's markup, and on a slow stream the row would stand with an empty slot for the
   * card for a second or more. First document only: after a move inside the page all of this
   * is slate-watch.js's. */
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
    const cmtOut = () => { if (cmt) return; cmt = true; rootWrite({[CMT_IN]: ''}); end(); };
    const probe = () => {
      if (!send) {
        // The bar is the real one once its input is inside a player that has its screen mode (normal, wide, web-full, mini).
        if (document.querySelector('#playerWrap .bpx-player-container[data-screen] .bpx-player-sending-area .bpx-player-dm-input')) sendOut();
      }
      const c = !cmt && document.getElementById('commentapp');
      if (c && c !== box) {
        box = c;
        // B 站's comment element first stands 154px tall (header and input box, or a spinner) and grows to the real list
        // when the answer is in (0.9-3.4s later): the blank stays until it is taller than that, whatever the shadow
        // tree holds. A video with next to no comments is let go by the 8s limit.
        ro ||= new ResizeObserver(() => {
          const el = c.querySelector('bili-comments');
          if ((el?.getBoundingClientRect().height || 0) > 300) cmtOut();
        });
        ro.observe(c);
      }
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
    if (kind === 'watch') syncDock();
    if (!s.slateEnabled || kind !== 'watch') { skip(vt); return; }
    const h = handoff();
    if (!h) { skip(vt); directWell(); return; }
    keepHint(h.ph);
    // Less motion: no flight, but the cover stands in the player's box until it can play (not a black box, JY2-5).
    const still = !moving();
    if (still) skip(vt);
    const r = target();
    if (!r) { skip(vt); return; }
    const img = early?.src === h.cover ? early : document.createElement('img');
    early = null;
    img.id = 'btr-slate-poster'; img.alt = ''; img.decoding = 'sync'; img.src = h.cover;
    Object.assign(img.style, {left: r.left + 'px', top: r.top + 'px', width: r.width + 'px', height: r.height + 'px'});
    if (still) img.style.animation = 'none';
    html.append(img);
    // Settles when the cover is no longer in the air: land() follows the player only from then on.
    let flight = null;
    // It follows the player only from when a flight would have landed: B 站's box is still being built before.
    if (still) flight = new Promise(r => setTimeout(r, ms('--sl-m-d-fly', 520)));
    else if (vt) {
      name(img, 'btr-hero'); name(dock(), 'btr-dock');
      dockRide(h.dock);
      if (h.x !== undefined) origin(h.x, h.y);
      vtMark('open');
      // The cover travelled to this spot before the homepage was captured: it hands over in place (no second
      // flight, no colour dip). Otherwise the flight goes on from wherever it was captured.
      const placed = !!h.placed && Math.abs(h.l - r.left) < 24 && Math.abs(h.t - r.top) < 24 && Math.abs(h.w - r.width) < 48;
      if (placed) { put({'data-btr-vt-placed': ''}); img.style.animation = 'none'; }
      // The homepage's sheet was fully laid when this page's still was taken: the new page is laid over it (slate.css).
      if (h.set) put({'data-btr-vt-set': ''});
      // Always our own flight, placed or not. The copy on the homepage is captured as its laid-out box with the travel's
      // scale on top (256×144 at scale 3.8); the browser's flight would ease the box's size and that scale at the same
      // time, and their product swells to half again the player's size halfway. Ours starts from the captured box as
      // seen on screen, so a cover already in place does not move, and one a little off glides the rest of the way.
      const st = h.w ? fly(h, r, placed) : null;
      guardFlight(vt);
      const began = performance.now();
      flight = vt.finished.catch(() => {}).then(() => {
        once(() => { unname(); put({'data-btr-vt-placed': null}); }); st?.remove();
        // Ended early all the same (guardFlight covers the known causes): the rest is flown on the poster.
        if (!placed && h.w && img.isConnected) return rescue(img, h, r, performance.now() - began);
      });
    } else {
      // The browser gave up waiting (its limit is four seconds): the cover comes up where the player will be.
      img.animate?.([{opacity: 0}, {opacity: 1}], {duration: ms('--sl-dur-2', 180), easing: tok('--sl-ease-out', 'cubic-bezier(.2,.75,.25,1)')});
    }
    land(img, flight, r);
    sharpen(img, h.cover, r);
  }
  /* A video page opened any other way (the address bar, a link from elsewhere, a reload) has no cover to stand in the
   * player's box, and B 站's own box is black with a logo until the first frame (LD-1). The box is laid as a paper well
   * of the same size, followed and handed over exactly like the cover (land), so the blanks around it are not the only
   * thing drawn from the first frame. */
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
  /* The capsule glides from where it was on the homepage to the video page's left edge (the btr-dock group). Our own
   * parts of it (back, search well, face: nodes beside B 站's bar, not in it) ride along: <html data-btr-vt-dock> names
   * them as groups of their own (slate.css, btr-dock-back/-ghost/-face), each starting off by the homepage capsule's
   * offset from this one (--sl-m-dock-dx / -dy) and eased like the capsule, so it arrives with its contents instead of
   * as an empty pill they fade into afterwards. */
  function dockRide(from) {
    if (!from || !Number.isFinite(from.l) || !Number.isFinite(from.t)) return;
    if (![backBtn, ghost, face].some(n => n?.isConnected)) return;
    const left = parseFloat(html.style.getPropertyValue('--btr-st-pad')) || 24, top = DOCK_TOP;
    put({'data-btr-vt-dock': ''}, {'--sl-m-dock-dx': Math.round(from.l - left) + 'px', '--sl-m-dock-dy': Math.round(from.t - top) + 'px'});
  }
  /* Chrome ends a running transition once a captured element is no longer rendered (removed or display:none; moved or
   * hidden it goes on). That cut the arrival to a jump ~300ms in (JY2-1): B 站 mounts the video page's header over its
   * server-rendered one, taking the named capsule out, and our well and face went as its own came in. Until the
   * transition ends the removed subtree is put back, out of the flow, with its replacement hidden under it, and our
   * parts stay (afterFlight). */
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
  function fly(from, to, placed = false) {
    const sx = from.w / to.width, sy = from.h / to.height, n = v => Math.round(v * 1e4) / 1e4;
    const rc = px('--sl-r-cover') || 12;
    const st = document.createElement('style');
    st.id = 'btr-slate-fly';
    // A cover that already travelled to this spot does not move at all: the group stands where the player is, whatever
    // box and scale the capture recorded, and the copy hands over to the poster in place.
    st.textContent = (placed ? 'html[data-btr-slate][data-btr-vt=open]::view-transition-group(btr-hero){animation-name:none}'
      : 'html[data-btr-slate][data-btr-vt=open]::view-transition-group(btr-hero){animation-name:sl-vt-fly;transform-origin:0 0}') +
      'html[data-btr-slate][data-btr-vt=open]::view-transition-image-pair(btr-hero){animation-name:sl-vt-morph-fly}' +
      `@keyframes sl-vt-fly{from{transform:matrix(${n(sx)},0,0,${n(sy)},${n(from.l)},${n(from.t)})}}` +
      `@keyframes sl-vt-morph-fly{from{border-radius:${n(rc / sx)}px/${n(rc / sy)}px;box-shadow:var(--sl-m-shadow-press)}to{border-radius:var(--sl-m-r-player);box-shadow:var(--sl-m-shadow-player)}}`;
    (document.head || html).append(st);
    return st;
  }
  /* The rest of a flight ended early, on the poster: from the captured box on the flight's curve, joined at the point
   * the transition had reached. Transform only, like fly(). */
  function rescue(img, from, to, elapsed) {
    const dur = ms('--sl-m-d-fly', 520), sx = from.w / to.width, sy = from.h / to.height, n = v => Math.round(v * 1e4) / 1e4;
    if (!(elapsed < dur - 100) || !(sx > 0 && sy > 0) || !img.animate) return null;
    const a = img.animate([
      {transformOrigin: '0 0', transform: `matrix(${n(sx)},0,0,${n(sy)},${n(from.l - to.left)},${n(from.t - to.top)})`},
      {transformOrigin: '0 0', transform: 'none'}
    ], {duration: dur, easing: getComputedStyle(html).getPropertyValue('--sl-m-ease-fly').trim() || 'cubic-bezier(.3,.1,.1,1)'});
    a.currentTime = Math.max(0, elapsed);
    return a.finished.catch(() => {});
  }
  /* The way back, the same way (J3): the picture leaves the player's box (recorded on the video page as it went,
   * pageswap) and shrinks into the card's with a transform only, so the compositor runs it however long the homepage
   * takes over its first frames. The browser's own flight animates the box's size on the main thread, which the
   * homepage keeps busy as it is restored: half the flight was never shown and the picture jumped to the card (2026-12).
   * The corners go from the player's, counter-scaled, to the card's; no shadow at the start, where the scale would
   * blow it up. */
  function flyBack(from, to) {
    if (!(from?.w > 0 && from?.h > 0 && to?.width > 0 && to?.height > 0) || !Number.isFinite(from.l) || !Number.isFinite(from.t)) return null;
    const sx = from.w / to.width, sy = from.h / to.height, n = v => Math.round(v * 1e4) / 1e4;
    const rp = px('--sl-m-r-player') || 18;
    const st = document.createElement('style');
    st.id = 'btr-slate-fly';
    st.textContent = 'html[data-btr-slate][data-btr-vt=back]::view-transition-group(btr-hero){animation-name:sl-vt-fly-back;transform-origin:0 0}' +
      'html[data-btr-slate][data-btr-vt=back]::view-transition-image-pair(btr-hero){animation-name:sl-vt-morph-fly-back}' +
      `@keyframes sl-vt-fly-back{from{transform:matrix(${n(sx)},0,0,${n(sy)},${n(from.l)},${n(from.t)})}}` +
      `@keyframes sl-vt-morph-fly-back{from{border-radius:${n(rp / sx)}px/${n(rp / sy)}px;box-shadow:none}to{border-radius:var(--sl-r-cover);box-shadow:var(--sl-m-shadow-rest)}}`;
    (document.head || html).append(st);
    return st;
  }
  /** The capsule glides home from where it was on the video page as one picture with its parts, like the way out
   * (dockRide): the offset from the homepage capsule (recorded on the click) to the video page's (recorded as it left). */
  function dockBack(b) {
    let ret = null;
    try { ret = JSON.parse(sessionStorage.getItem(RETURN) || 'null'); } catch (_) {}
    const from = b?.dock, to = ret?.dock;
    if (!from || !to || ![from.l, from.t, to.l, to.t].every(Number.isFinite)) return;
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
  // Follow the real player while it settles, then hand over once it can show a frame: never before the colour has
  // mostly come back (landing + --sl-m-t-handover), never later than a few seconds.
  // The page is still hydrating, so the player is measured every few frames only, and the cover follows it with a
  // transform (no layout) from where it landed.
  const FRAME_LIMIT = 8000;
  function land(img, flight, at) {
    const started = performance.now();
    const earliest = ms('--sl-m-t-land', 480) + ms('--sl-m-t-handover', 420), fade = ms('--sl-m-d-handover', 320);
    const radius = px('--sl-m-r-player') || 18, n = v => Math.round(v * 1e3) / 1e3;
    let gone = false, flying = !!flight, frames = 0, placed = '', watched = null, framed = false;
    flight?.finally(() => { flying = false; });
    const leave = () => {
      if (gone) return; gone = true;
      const a = img.animate?.([{opacity: 1}, {opacity: 0}], {duration: fade, easing: tok('--sl-ease-in', 'cubic-bezier(.4,0,1,1)'), fill: 'forwards'});
      if (a) a.finished.then(() => img.remove(), () => img.remove()); else img.remove();
    };
    const tick = () => {
      if (gone) return;
      const t = performance.now() - started;
      // Not while the cover is in the air (the flight lands where it was at reveal), and not onto B 站's own
      // layout before the studio layout has moved the player (it would jump twice).
      if (!flying && frames++ % 6 === 0 && (html.hasAttribute('data-btr-studio') || t > 1500)) {
        // Measured in the shared frame pass with the other scripts' reads: the page is busiest now, and a read after
        // another script's write would lay it out once more.
        FRAME.request('slate-boot-cover', {read: () => {
          const wrap = document.querySelector('#bilibili-player .bpx-player-video-area') || document.querySelector('#bilibili-player');
          // One scale that covers the player's box, clipped to it: B 站's own box is not always 16:9, and two scales
          // would stretch the picture.
          const box = wrap?.getBoundingClientRect();
          // While the studio layout is on, B 站's player passes through boxes that are not the laid-out one (a late body
          // showed 1396x785 at x=-26 for ~235 ms, LD-4): the cover stays where it is until the box agrees with the layout.
          if (box && html.hasAttribute('data-btr-studio') && !html.hasAttribute('data-btr-studio-wide')) {
            const g = target();
            if (g && (Math.abs(box.width - g.width) > 8 || Math.abs(box.left - g.left) > 24)) return null;
          }
          return gone ? null : core.fitCover(at, box, radius);
        }, write: f => {
          if (!f || gone || !(f.k * at.width > 200)) return;
          const c = f.clip, tf = `translate(${n(f.x)}px,${n(f.y)}px) scale(${n(f.k)})`;
          if (tf === placed) return;
          placed = tf;
          Object.assign(img.style, {transformOrigin: '0 0', transform: tf, clipPath: `inset(${n(c.top)}px ${n(c.right)}px ${n(c.bottom)}px ${n(c.left)}px round ${n(c.radius)}px)`});
        }});
      }
      // Hand over once the player has PAINTED a frame (requestVideoFrameCallback: readyState 2 only says a frame exists,
      // and B 站 shows its black shell and logo until it has drawn one: 0.2s of it on a prerendered page, up to 2s on a
      // slow one, LD-1). A video that sits paused with its first frame decoded (autoplay off) goes a little later; a page
      // with no video element at all (an error page) after load plus the old 4.5s; never later than FRAME_LIMIT.
      const v = document.querySelector('#bilibili-player video,.bpx-player-video-wrap video');
      if (v && v !== watched) {
        watched = v; framed = false;
        if (v.requestVideoFrameCallback) v.requestVideoFrameCallback(() => { framed = true; });
        else v.addEventListener('playing', () => { framed = true; }, {once: true});
      }
      if ((framed && t > earliest) || (v && v.paused && v.readyState >= 2 && t > 2500) ||
          (!v && t > 4500 && document.readyState === 'complete') || t > FRAME_LIMIT) return leave();
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
    addEventListener('pagehide', leave, {once: true});
  }

  /* ---------- homepage again (bfcache): the picture flies back into its card, which settles ---------- */
  /* A Back that loaded the homepage afresh: its first frame is drawn before the restored feed is in place (home-enhancer.js
   * and home-infinite.js put the cards back, and keep html[data-btr-feed-restore] until they are painted), and a
   * transition that starts then is played over an empty grid: the page seemed to flash and the cards came in as one.
   * So the transition waits, paused (slate.css, <html data-btr-vt-wait>: every animation of its pseudo-elements), with
   * the page the reader left standing whole, until the mark goes (the next frame after it, so the cards are in the
   * frame the new page is captured at), or FEED_WAIT at most. It then plays exactly as it does from the cache. */
  const FEED_WAIT = 1500, FEED = 'data-btr-feed-restore', STAGE = 'data-btr-back-stage';
  function waitFeed(vt) {
    if (!vt || !html.hasAttribute(FEED) || html.hasAttribute(STAGE)) return; // a stage that stands is the page, no wait
    put({'data-btr-vt-wait': ''});
    let over = false, mo = null, cap = 0;
    const go = () => {
      if (over) return; over = true;
      mo?.disconnect(); clearTimeout(cap);
      // Written again at the frame's start, outside the gathered write of the reveal.
      const release = () => put({'data-btr-vt-wait': null});
      requestAnimationFrame(release); setTimeout(release, 120); // a hidden tab draws no frames
    };
    // The saved cards are drawn once the mark goes (grid hydrated) or earlier once the stage stands (home-enhancer.js
    // paints them before B 站 hydrates and hands the same nodes to the grid later): either one releases the wait.
    const ready = () => !html.hasAttribute(FEED) || html.hasAttribute(STAGE);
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
    if (loaded) waitFeed(vt);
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
    const {card, img, box} = (fresh && cardFor(b.id)) || {};
    const r = box?.getBoundingClientRect();
    if (!img || !r.width || r.bottom < 0 || r.top > innerHeight) { skip(vt); return; }
    name(img, 'btr-hero'); name(dock(), 'btr-dock');
    origin(r.left + r.width / 2, r.top + r.height / 2);
    vtMark('back'); dockBack(b);
    const st = flyBack(b, r);
    card.setAttribute('data-btr-landing', '');
    box.addEventListener('animationend', function done(e) { if (e.animationName === 'sl-card-settle') { card.removeAttribute('data-btr-landing'); box.removeEventListener('animationend', done); } });
    setTimeout(() => card.removeAttribute('data-btr-landing'), 2000);
    vt.finished.finally(() => { unname(); st?.remove(); });
  }

  /** The card a link to this video sits in, and its cover's box: the first one drawn. Under a feed put back or swapped
   * by home-infinite.js (grid[data-btr-own]) B 站's own card for the same video can come first in the document, hidden
   * with a zero-size box, and the flight would be skipped for it. */
  function cardFor(id) {
    const link = [...document.querySelectorAll(`a[href*="/video/${id}"]`)].find(a => a.closest('.bili-video-card') && a.getClientRects().length);
    const card = link?.closest('.bili-video-card'), img = card && coverOf(link);
    return img ? {card, img, box: img.closest('.bili-video-card__image') || img} : null;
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
    if (r.t + r.h <= 0 || r.t >= innerHeight || r.l + r.w <= 0 || r.l >= innerWidth) return false;
    const img = document.createElement('img');
    img.id = 'btr-slate-return'; img.alt = ''; img.decoding = 'sync'; img.src = r.cover;
    img.setAttribute('data-btr-flow-owned', ''); img.setAttribute('aria-hidden', 'true');
    Object.assign(img.style, {left: r.l + 'px', top: r.t + 'px', width: r.w + 'px', height: r.h + 'px'});
    html.append(img);
    name(img, 'btr-hero'); name(dock(), 'btr-dock');
    origin(r.l + r.w / 2, r.t + r.h / 2);
    vtMark('back'); dockBack(b);
    const st = flyBack(b, {width: r.w, height: r.h});
    const started = performance.now();
    const leave = () => {
      if (!img.isConnected) return;
      const a = img.animate?.([{opacity: 1}, {opacity: 0}], {duration: ms('--sl-dur-2', 180), easing: tok('--sl-ease-in', 'cubic-bezier(.4,0,1,1)'), fill: 'forwards'});
      if (a) a.finished.then(() => img.remove(), () => img.remove()); else img.remove();
    };
    let frames = 0;
    const tick = () => {
      if (!img.isConnected) return;
      if (performance.now() - started > 3000) return leave();
      // Every few frames, in the shared pass after the frame's own layout (the feed is being built under the copy):
      // the copy gives way once the card is under it.
      if (frames++ % 4 === 0) {
        FRAME.request('slate-boot-return', {read: () => cardFor(id)?.box.getBoundingClientRect() || null, write: q => {
          if (q && Math.abs(q.left - r.l) < 8 && Math.abs(q.top - r.t) < 8 && Math.abs(q.width - r.w) < 8) leave();
        }});
      }
      requestAnimationFrame(tick);
    };
    vt.finished.finally(() => { unname(); st?.remove(); requestAnimationFrame(tick); });
    addEventListener('pagehide', () => img.remove(), {once: true});
    return true;
  }

  /* ---------- the capsule: the way back, its contents from the first frame, a stand-in if B 站's header fails ----------
   * All of these are our own nodes at the start of <body>, never inside B 站's header: its Vue app mounts (video page)
   * or hydrates (homepage) late, and a node of ours in its tree breaks that.
   * Video page: a back button laid over the capsule's first 44px, which slate.css keeps free while
   * <html data-btr-slate-back> is set: while a capsule is there to hold it, never on a page whose header is not parsed
   * yet (a lone chevron was once the whole first frame of a direct open). B 站's header sometimes fails to hydrate and
   * leaves #biliMainHeader empty: two seconds without a header bar and ours stands in; a bar that was there and went (B
   * 站 remounts its header after load, and now and then the remount leaves nothing) is replaced at once.
   * Video page and homepage (K2): the capsule is complete on its first frame. B 站 fills its header in over seconds (the
   * video page mounts it from scratch; the homepage hydrates the server's, and both ask for the trending search and the
   * unread counts afterwards), so what the last complete header showed is kept in localStorage, one snapshot per page
   * kind (btr-slate-dock-w, -search, -face; "-home" for the homepage, whose capsule is centred and has no back button),
   * read once in the task that draws the first frame, and drawn until this page's header is complete:
   *   --sl-dock-min    the capsule's width (slate.css holds the capsule at it until the header is complete);
   *   #btr-slate-ghost the search well with the last placeholder (video page, where B 站's field mounts late; on the
   *                    homepage the well is part of the face, as B 站's server-rendered one is held there);
   *   #btr-slate-face  the brand, the entry icons, the field's magnifier and keycap, the divider, the unread dots and the
   *                    avatar's picture (fetched at document_start), each where the full header had it.
   * B 站's own are drawn under ours, which go in the same frame: replaced in place, never faded in as a second step.
   * The avatar waits until B 站's picture has decoded, an unread dot until B 站's mark is in (4s at most), and B 站's
   * field shows the last placeholder until it has its own. The snapshot is measured in the shared frame pass once the
   * header is complete, and once more a few seconds later, when the placeholder and the unread marks have come. Nothing
   * of the account is read but what the header shows anyone: the public face picture, never a cookie or a token. */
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
  let backing = null, backingTimer = 0;
  function backStart() {
    if (backing) return false;
    backing = document.createElement('div');
    backing.id = 'btr-slate-backing'; backing.setAttribute('aria-hidden', 'true'); backing.setAttribute('data-btr-flow-owned', '');
    backing.append(blankMeter());
    html.append(backing);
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
    clearTimeout(backingTimer);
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
    refresh: apply,
    /** The 「脉络」 decision for this video ({kind, height, video, bvid, vp, idx, ai, plan}), null before it is made. */
    get outline() { return outline ? {...outline} : null; },
    /** Decide again now (slate-watch.js, after the outline index or the AI flag changed); waits for the chapters as before. */
    replan: planOutline
  });
})();
