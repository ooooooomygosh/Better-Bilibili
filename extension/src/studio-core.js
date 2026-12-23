/* Video-page layout ("studio"): the pure parts — module catalogue, saved preferences and geometry.
 * The player goes to one side at the largest 16:9 size the window height allows; the column beside it
 * takes every pixel that is left. In B 站's 宽屏 the player spans both columns instead, as tall as the window
 * allows, and the two columns follow under it at their usual widths (geometry().full / fullHeight).
 * Also the shared frame pass of the video page's scripts (frame(): every layout read of a frame before any write).
 * Shared by studio.js (content script), slate-boot.js, watch-layout.js, slate-watch.js and the Node tests. */
(function (root) {
  'use strict';

  /** Blocks the user can hide. `rail` blocks can also be reordered; `fixed` ones cannot be hidden. */
  const MODULES = Object.freeze([
    {id: 'up', zone: 'rail', label: 'UP主', sel: '.up-panel-container'},
    {id: 'workspace', zone: 'rail', label: '工作台', sel: '#btr-video-workspace', fixed: true},
    {id: 'danmaku', zone: 'rail', label: '弹幕列表', sel: '#danmukuBox'},
    {id: 'pod', zone: 'rail', label: '选集与合集', sel: ':is(.video-pod,.base-video-sections-v1,.multi-page-v1)'},
    {id: 'related', zone: 'rail', label: '相关推荐', sel: ':is(.recommend-list-v1,.recommend-list-pr)'},
    {id: 'title', zone: 'main', label: '标题', sel: '.video-info-container'},
    {id: 'toolbar', zone: 'main', label: '点赞投币栏', sel: '#arc_toolbar_report'},
    {id: 'tags', zone: 'main', label: '标签', sel: '.video-tag-container'},
    {id: 'desc', zone: 'main', label: '简介', sel: '#v_desc'},
    {id: 'comments', zone: 'main', label: '评论区', sel: '#commentapp'}
  ]);
  const BY_ID = Object.freeze(Object.fromEntries(MODULES.map(m => [m.id, m])));
  const RAIL = Object.freeze(MODULES.filter(m => m.zone === 'rail').map(m => m.id));
  const HIDEABLE = Object.freeze(MODULES.filter(m => !m.fixed && m.id !== 'title' && m.id !== 'related').map(m => m.id));
  // Where the video sits; the column goes on the other side.
  const SIDES = Object.freeze({left: '靠左', right: '靠右'});
  const TITLES = Object.freeze({full: '完整', compact: '精简', hidden: '隐藏'});

  // studioNoticeSeen (was studioIntroSeen): the layout notice is a new message, so the old card's "seen" no longer hides it
  // (logged-in pass 4 never saw it: that profile had dismissed the old card). Shown once, then remembered as before.
  // Related videos share the 净化 switch (cleanVideoRelated) so the two places never disagree.
  const defaults = Object.freeze({
    studioEnabled: true, studioSide: 'left', studioTitle: 'compact', studioRail: 0,
    studioHidden: Object.freeze([]), studioOrder: RAIL, studioNoticeSeen: false
  });
  const KEYS = Object.freeze(Object.keys(defaults));

  const pick = (map, value, fallback) => Object.hasOwn(map, value) ? value : fallback;
  const unique = list => [...new Set(list)];

  /** The rail order with unknown ids dropped and missing ones appended where they sit by default. */
  function order(raw) {
    const seen = unique((Array.isArray(raw) ? raw : []).filter(id => RAIL.includes(id)));
    for (const [i, id] of RAIL.entries()) {
      if (seen.includes(id)) continue;
      // Put a missing block after the nearest default neighbour that is already placed.
      const prev = RAIL.slice(0, i).reverse().find(x => seen.includes(x));
      seen.splice(prev ? seen.indexOf(prev) + 1 : 0, 0, id);
    }
    return seen;
  }

  /** studioEnabled without a choice of the viewer's own goes with 场记: 用回原版 gives B 站's page back, layout and all. */
  function settings(raw = {}) {
    const rail = Number(raw.studioRail);
    return {
      studioEnabled: typeof raw.studioEnabled === 'boolean' ? raw.studioEnabled : raw.slateEnabled !== false,
      studioSide: pick(SIDES, raw.studioSide, defaults.studioSide),
      studioTitle: pick(TITLES, raw.studioTitle, defaults.studioTitle),
      studioRail: Number.isFinite(rail) && rail > 0 ? Math.round(rail) : 0,
      studioHidden: unique((Array.isArray(raw.studioHidden) ? raw.studioHidden : []).filter(id => HIDEABLE.includes(id))),
      studioOrder: order(raw.studioOrder),
      studioNoticeSeen: raw.studioNoticeSeen === true
    };
  }

  /** Move `id` to position `to` (0-based, in the order without it). */
  function move(list, id, to) {
    const rest = order(list).filter(x => x !== id);
    if (!RAIL.includes(id)) return rest;
    rest.splice(Math.max(0, Math.min(rest.length, to)), 0, id);
    return rest;
  }

  // railMin is the floor for a dragged column; on its own the column is 360–400px (a fifth of the window),
  // and it never grows past railCap by itself: beyond that the leftover becomes equal margins.
  const LIMITS = Object.freeze({railMin: 300, railMax: 960, railCap: 600, playerMin: 620, minWidth: 1080, pad: 24});

  /**
   * Sizes for the current window.
   * vw / vh: viewport without scrollbars; top: where the columns start (under B 站's header);
   * title: height of the title block; gutter: room kept free on the right for B 站's floating buttons;
   * rail: the user's dragged column width (0 = automatic);
   * blackGap: B 站's "show black bars" player setting, which makes the player 96px taller.
   * The player never gets taller than the window. Returns null when the window is too narrow for two
   * columns (the page keeps its own layout).
   */
  function geometry({vw, vh, top = 64, title = 0, rail: wanted = 0, blackGap = false, gutter = 0}) {
    if (!(vw >= LIMITS.minWidth) || !(vh > 0)) return null;
    const pad = LIMITS.pad, padRight = Math.max(pad, Math.round(gutter));
    const gap = vw >= 1800 ? 28 : 24;
    const bar = vw > 1680 ? 56 : 46;
    const extra = blackGap ? 96 : 0;
    const inner = vw - pad - padRight - gap;
    const auto = !(wanted > 0);
    const railFloor = auto ? Math.min(400, Math.max(360, Math.round(vw * 0.2))) : Math.min(LIMITS.railMax, Math.max(LIMITS.railMin, wanted));
    if (inner - railFloor < LIMITS.playerMin) return null;
    // Leave 20px under the player so its bottom edge reads as an edge, not a cut.
    const room = vh - top - title - 20 - bar - extra;
    const fit = Math.max(LIMITS.playerMin, Math.floor(Math.max(0, room) * 16 / 9));
    let player = Math.min(fit, inner - railFloor);
    player -= player % 2;
    let rail = auto ? Math.min(LIMITS.railCap, inner - player) : railFloor;
    const spare = inner - player - rail;
    // Centre the two columns: the right-hand lane for B 站's buttons counts towards the right margin.
    const total = pad + padRight + spare;
    const left = Math.min(total - padRight, Math.max(pad, Math.floor(total / 2))), right = total - left;
    const height = Math.round(player * 9 / 16) + bar + extra;
    // 宽屏: the player box spans both columns (full); its picture is 16:9 at that width, but never taller than the
    // window leaves under the header (B 站 then letterboxes it at the sides, inside the same box), so the whole player
    // stays in view. The columns keep their widths: toggling 宽屏 changes only the player's box and what sits under it.
    const full = player + gap + rail;
    const fullPicture = Math.max(0, Math.min(Math.round(full * 9 / 16), vh - top - 20 - bar - extra));
    return {pad: left, padRight: right, gap, top, player, height, rail, auto, full, fullHeight: fullPicture + bar + extra};
  }

  /**
   * The height the player leaves for the title block: the block as measured, less every title line after the first.
   * A two-line title would otherwise shrink the player (and move every column) next to a one-line one at the same
   * window size; the second line may run under the fold instead. Takes the .video-info-container node.
   */
  function titleRoom(info) {
    if (!info?.getBoundingClientRect) return 0;
    const height = info.getBoundingClientRect().height;
    const h1 = info.querySelector?.('h1');
    const line = h1 && typeof getComputedStyle === 'function' ? parseFloat(getComputedStyle(h1).lineHeight) : NaN;
    const extra = line > 0 ? Math.max(0, h1.getBoundingClientRect().height - line) : 0;
    return Math.max(0, Math.round(height - extra));
  }

  /**
   * Whether B 站's server-rendered Vue 2 app has taken over its tree. The video page arrives as HTML under
   * #app[data-server-rendered]; Vue removes the attribute when it starts hydrating, and finishes in the same task.
   * Until then a node of ours anywhere inside #app makes the hydration mismatch, and Vue rebuilds the page into that
   * node (the header empties, the left column turns up inside it, the page stops scrolling). A page without that root
   * counts as hydrated once it is parsed.
   */
  const SSR_ROOT = '#app[data-server-rendered], body > [data-server-rendered]';
  function vueReady(doc = globalThis.document) {
    if (!doc) return true;
    if (doc.readyState === 'loading') return false;
    return !doc.querySelector(SSR_ROOT);
  }

  /**
   * The frame pass shared by the video page's scripts. Each of them used to lay B 站's page out in its own
   * requestAnimationFrame callback, before the browser's own layout of that frame: the first read lays out everything
   * B 站 changed since the last frame (10–20ms on a hydrating page, counted against the script) and a read after
   * another script's write does it again, all in one task. Instead each asks for the next frame with
   * request(key, {read, write}). The pass runs in that frame right after the browser has laid the page out (a
   * ResizeObserver's first report on <html>, which comes after layout and before paint), so the reads cost nothing;
   * every read runs first, then every write with what its read returned, and the frame is painted with the writes in
   * it. A second request with the same key in the same frame replaces the first. The observer is set from a
   * requestAnimationFrame callback, never from inside another observer's report (where it could only be reported a
   * frame later, as a loop error). later(fn) runs work that can wait (nothing on screen depends on it before the next
   * frame) when the page is idle, at most `timeout` ms later. An error in one script's part does not stop the others
   * (it is rethrown on its own afterwards). `raf`, `idle` and `layout` (run a function once after the next layout) are
   * injectable for the tests.
   * root(attrs, vars) (contract C10) stages <html> attribute and custom-property writes: every script's are applied
   * together at the end of the pass, after all its writes (one write site per frame, unchanged values skipped), or in
   * the next pass when staged outside one. null or false removes (a variable also ''; '' sets a bare attribute). peek(name) returns a value staged and
   * not yet applied (undefined when none), so a script reads its own write back within the pass. `doc` is injectable.
   * A prerendered page (speculate.js) is laid out but never rendered until it is shown: no animation frame and no
   * ResizeObserver report come. Its passes run on a timer instead, so the page is in its final arrangement when the
   * reader lands on it, rather than arranging itself (rail tabs, byline, the layout's take-over) in its first frames.
   */
  function afterLayout() {
    if (typeof ResizeObserver !== 'function' || !globalThis.document) return null;
    let then = null;
    const ro = new ResizeObserver(() => { ro.disconnect(); const fn = then; then = null; fn?.(); });
    return fn => {
      const root = document.documentElement;
      if (!root) { fn(); return; }
      then = fn;
      ro.observe(root);
    };
  }
  function makeFrame({raf = globalThis.requestAnimationFrame?.bind(globalThis), idle = globalThis.requestIdleCallback?.bind(globalThis), layout = afterLayout(), doc = null} = {}) {
    const jobs = new Map(), attrs = new Map(), vars = new Map();
    let pending = false, writing = false;
    const raise = e => setTimeout(() => { throw e; });
    const gone = v => v == null || v === false;
    function flush() {
      const html = (doc || globalThis.document)?.documentElement;
      if (!html || (!attrs.size && !vars.size)) { attrs.clear(); vars.clear(); return; }
      for (const [k, v] of attrs) {
        if (gone(v)) { if (html.hasAttribute(k)) html.removeAttribute(k); } else if (html.getAttribute(k) !== String(v)) html.setAttribute(k, String(v));
      }
      for (const [k, v] of vars) {
        if (gone(v) || v === '') { if (html.style.getPropertyValue(k)) html.style.removeProperty(k); } else if (html.style.getPropertyValue(k) !== String(v)) html.style.setProperty(k, String(v));
      }
      attrs.clear(); vars.clear();
    }
    function run() {
      pending = false;
      const list = [...jobs.values()];
      jobs.clear();
      const got = list.map(j => { try { return {v: j.read ? j.read() : undefined}; } catch (e) { raise(e); return null; } });
      writing = true;
      list.forEach((j, i) => { if (got[i] && j.write) { try { j.write(got[i].v); } catch (e) { raise(e); } } });
      writing = false;
      try { flush(); } catch (e) { raise(e); }
    }
    const go = () => (layout ? layout(run) : run());
    function request(key, job) {
      jobs.set(key, job);
      if (pending) return;
      pending = true;
      if ((doc || globalThis.document)?.prerendering) setTimeout(run, 16);
      else if (raf) raf(go); else setTimeout(go, 16);
    }
    return Object.freeze({
      request,
      root(a = {}, v = {}) {
        for (const [k, x] of Object.entries(a || {})) attrs.set(k, x);
        for (const [k, x] of Object.entries(v || {})) vars.set(k, x);
        // Inside a pass's writes the end of the pass applies them; outside one, the next pass does.
        if (!writing && (attrs.size || vars.size)) request('__root', {});
      },
      peek: name => (attrs.has(name) ? attrs.get(name) : vars.has(name) ? vars.get(name) : undefined),
      later(fn, timeout = 1000) {
        if (idle) idle(() => { try { fn(); } catch (e) { raise(e); } }, {timeout});
        else setTimeout(fn, 1);
      },
      /** Whether a frame pass is queued (for the tests). */
      pending: () => pending,
      // root('', …) keeps a bare attribute (only null/false remove it), so presence flags can go through root().
      // slate-boot checks this before routing its own root writes here.
      rootKeepsEmpty: true
    });
  }
  // One pass for every script of the extension's world: this file is loaded at document_start and again at
  // document_idle, and the second load keeps the first one's pass.
  const frame = root.__BTR_FRAME__ || makeFrame();

  const api = Object.freeze({MODULES, BY_ID, RAIL, HIDEABLE, SIDES, TITLES, LIMITS, defaults, KEYS, settings, order, move, geometry, titleRoom, vueReady, SSR_ROOT, makeFrame, frame});
  // Whether this document began with B 站's visitor tickets in the cookie jar (bili_ticket). A first visit has none and
  // is reloaded twice by B 站, ~4-9s in each; the page that stays is born with them. Read once, at document_start
  // (studio.js runs at idle, when a page that is about to reload has its tickets already: too late to tell).
  if (root.__BTR_BORN_TICKET__ === undefined) root.__BTR_BORN_TICKET__ = typeof document === 'object' && /(?:^|; )bili_ticket=/.test(document.cookie || '');
  root.__BTR_FRAME__ = frame;
  root.__BTR_STUDIO_CORE__ = api;
  if (typeof module === 'object') module.exports = api;
})(globalThis);
