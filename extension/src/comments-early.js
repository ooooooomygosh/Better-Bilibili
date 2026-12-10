/* BiliThrottle comments early — MAIN world, document_start, www video and playlist pages only (it was part 4 of
 * nav-gate.js; split off so the homepage and other www pages do not carry it). Runs after nav-gate.js and reads its
 * window.__BTR_ACTIVE__ (contract C3): nothing starts in a prerendered page before it is shown, and the 4 s fallback
 * counts from the moment it is shown.
 * B 站's <bili-comments> loads only when it scrolls into view, so a reader who scrolls at 3 s waits another 2 s for the
 * first thread. After the first frame and hydration (or 4 s, since autoplay may be off), at idle and only in a visible
 * tab, its own lazy load is released (lazyLoadDP.resolve(), or lazyLoad=false before it starts). B 站's component makes
 * its own request; nothing here calls the reply API. Once per route. The switch comes from speculate.js (isolated
 * world, it reads the settings) as a 'btr-comments-early' event: 'on' starts only once the thread list is contained
 * (so the loaded threads cost no layout off-screen): <html data-btr-sl-cmcv> from slate-watch.js (content-visibility
 * on <bili-comments>' #feed), or content-visibility:auto on #commentapp; 'force' skips that check (tests, bench
 * variants), anything else is off. Both internals are feature-detected; when B 站 renames them this does nothing and
 * its own lazy path runs as before.
 * Moves between videos without a reload (接下来, 选集, Back): B 站 keeps the one <bili-comments> and calls its reload()
 * with the new aid about a second after the URL changes, which starts a new lazy wait (a new lazyLoadDP). Each route is
 * released once, on that route's own deferred: one that was already released, or that was waiting when the URL
 * changed, belongs to the video left behind and is never resolved here. A deferred still waiting for the video left
 * behind is dropped when the URL moves to another video (lazyLoadDP = null; B 站's own observer then ignores it and its
 * next reload starts afresh), so a page that briefly scrolls the comments into view mid-move cannot load the left
 * video's threads under the new one.
 */
(function (root) {
  'use strict';
  if (root.__BTR_COMMENTS_EARLY__ || root.top !== root) return;
  root.__BTR_COMMENTS_EARLY__ = true;
  const doc = root.document;
  // nav-gate.js's C3 gate; a page without it (a test page, an older build) counts as shown.
  const active = root.__BTR_ACTIVE__ || {prerendering: false, whenActive: fn => fn()};

  /* ---------------- page milestones: first frame, hydration ---------------- */
  // The first frame is the first media 'loadeddata' after the route started (media events do not bubble; the capture
  // phase on the document sees every <video>).
  const html = doc?.documentElement;
  const milestones = {frameAt: 0, routeAt: 0, listeners: new Set()};
  const hydrated = () => !!html?.hasAttribute('data-btr-hydrated');
  const tell = () => { for (const fn of [...milestones.listeners]) fn(); };
  doc?.addEventListener('loadeddata', e => {
    if (e.target?.localName !== 'video' || milestones.frameAt) return;
    milestones.frameAt = performance.now();
    tell();
  }, true);
  if (html && typeof MutationObserver === 'function') {
    const mo = new MutationObserver(() => { if (hydrated()) { mo.disconnect(); tell(); } });
    mo.observe(html, {attributes: true, attributeFilter: ['data-btr-hydrated']});
  }
  // Resolves when the route has its first frame and the page has hydrated, or `limit` ms after the route started.
  function pageReady(limit) {
    return new Promise(resolve => {
      const check = () => {
        if ((milestones.frameAt && hydrated()) || performance.now() - milestones.routeAt >= limit) {
          milestones.listeners.delete(check);
          clearTimeout(timer);
          resolve();
          return true;
        }
        return false;
      };
      const timer = setTimeout(check, Math.max(0, limit - (performance.now() - milestones.routeAt)) + 1);
      if (!check()) milestones.listeners.add(check);
    });
  }
  const idle = timeout => new Promise(resolve => {
    if (typeof root.requestIdleCallback === 'function') root.requestIdleCallback(() => resolve(), {timeout});
    else setTimeout(resolve, 50);
  });
  const visible = () => new Promise(resolve => {
    if (doc.visibilityState === 'visible') return resolve();
    const on = () => { if (doc.visibilityState !== 'visible') return; doc.removeEventListener('visibilitychange', on); resolve(); };
    doc.addEventListener('visibilitychange', on);
  });

  /* ---------------- comments early ---------------- */
  const WATCH = /^\/(?:[a-z-]+\/)?(?:video|list)\//i;
  const early = {mode: 'off', armed: '', done: '', moved: false};
  // The video a URL shows: the id in /video/<id>, or a playlist's ?bvid= (the list path stays the same while the
  // list plays on). '' off the watch pages or when the URL does not say.
  function videoOf(href) {
    try {
      const u = new URL(href);
      if (!WATCH.test(u.pathname)) return '';
      return u.pathname.match(/\/video\/([^/?#]+)/i)?.[1] || u.searchParams.get('bvid') || '';
    } catch (_) { return ''; }
  }
  // The route: path, the playlist's video and the part (?p=), so 分P and list moves count as new routes. ?p=1 is the
  // first part, the same route as no ?p (B 站 adds it with replaceState).
  function routeKey() {
    const path = root.location?.pathname || '';
    if (!WATCH.test(path)) return '';
    let part = '', bvid = '';
    try { const q = new URL(root.location.href).searchParams; part = q.get('p') || ''; bvid = q.get('bvid') || ''; } catch (_) {}
    if (part === '1') part = '';
    return path.replace(/\/+$/, '') + (bvid && !/\/video\//i.test(path) ? '?bvid=' + bvid : '') + (part ? (bvid ? '&' : '?') + 'p=' + part : '');
  }
  // Deferreds this script released, or found on the element when the URL moved: none of them is this route's.
  const spent = new WeakSet();
  const dpOf = el => { try { const dp = el.lazyLoadDP; return dp && typeof dp.resolve === 'function' ? dp : null; } catch (_) { return null; } };
  // Releases B 站's own lazy load for this route; false when its deferred is not there (yet).
  function release(el) {
    try {
      const dp = dpOf(el);
      if (dp && !spent.has(dp)) { spent.add(dp); dp.resolve(); return true; }
      // Before the first load starts (never after a move: B 站 reloads with its own lazyLoad prop).
      if (!dp && !early.moved && el.lazyLoad === true) el.lazyLoad = false;
    } catch (_) {}
    return false;
  }
  function startComments(el, key) {
    // The deferred appears when the component starts its lazy wait: on the first route a moment after it mounts,
    // after a move when B 站 reloads it for the new video (about a second after the URL changed, sometimes after the
    // new first frame). Each look is two property reads; it stops at the first release, on a new route, or after
    // 2 s (first route) / 15 s (after a move). After a move B 站 sometimes reloads twice in a row (the second reload
    // rejects the first deferred). Releasing the first one then cost a second reply request for the same video, about
    // 0.5 s later (seen on Back). So after a move a deferred is released only once it has stayed for SETTLE ms, and
    // the look goes on 1.5 s past a release for a newer one.
    const moved = early.moved, every = moved ? 250 : 200, SETTLE = 400;
    let tries = 0, last = moved ? 60 : 10, seen = null, seenAt = 0;
    const settled = () => {
      if (!moved) return true;
      const dp = dpOf(el), now = performance.now();
      if (dp !== seen) { seen = dp; seenAt = now; }
      return !!dp && now - seenAt >= SETTLE;
    };
    const again = () => {
      if (!el.isConnected || routeKey() !== key || (early.mode !== 'on' && early.mode !== 'force')) return;
      if (settled() && release(el)) {
        if (!moved) return;
        last = Math.min(last, tries + 6);
      }
      if (++tries < last) setTimeout(again, every);
    };
    again();
  }
  const commentsEl = () => (doc.getElementById?.('commentapp') || doc).querySelector?.('bili-comments') || null;
  // The URL moved to another video: whatever deferred the element holds now was made for the video left behind.
  function leaveVideo() {
    const el = commentsEl(), dp = el && dpOf(el);
    if (!dp) return;
    if (!spent.has(dp)) { spent.add(dp); try { el.lazyLoadDP = null; } catch (_) {} }
  }
  // Loaded threads must not join every layout while the reader watches at the top (WP-6 R6). The 场记 video page
  // contains the thread list inside <bili-comments> (its #feed, content-visibility:auto) and says so with
  // <html data-btr-sl-cmcv>; containment on #commentapp itself would make it the containing block of B 站's fixed
  // reply bar, but a page that does contain it there counts as well.
  const CONTAINED = 'data-btr-sl-cmcv';
  const contained = app => !!html?.hasAttribute(CONTAINED) || (!!app && getComputedStyle(app).contentVisibility === 'auto');
  let containWait = null;
  // The mark arrives once B 站 has created <bili-comments> and slate-watch has adopted its sheet, which can be after
  // the page is ready: wait for that one attribute (not for long), then try again.
  function whenContained(key) {
    if (containWait || !html || typeof MutationObserver !== 'function') return;
    const mo = new MutationObserver(() => {
      if (!html.hasAttribute(CONTAINED)) return;
      stop();
      if (early.mode === 'on') triggerComments(key);
    });
    const stop = () => { mo.disconnect(); clearTimeout(timer); containWait = null; };
    const timer = setTimeout(stop, 20000);
    mo.observe(html, {attributes: true, attributeFilter: [CONTAINED]});
    containWait = stop;
  }
  function triggerComments(key) {
    if (routeKey() !== key || early.done === key) return;
    const app = doc.getElementById('commentapp');
    if (early.mode !== 'force' && !contained(app)) return whenContained(key);
    early.done = key;
    const found = () => (app && app.isConnected ? app : doc).querySelector('bili-comments');
    const el = found();
    if (el) return startComments(el, key);
    // Not mounted yet: watch only the comment container when there is one, and not for long.
    const scope = app?.isConnected ? app : doc.body || html;
    if (!scope || typeof MutationObserver !== 'function') return;
    const mo = new MutationObserver(() => {
      const next = found();
      if (!next) return;
      mo.disconnect(); clearTimeout(stop);
      startComments(next, key);
    });
    mo.observe(scope, {childList: true, subtree: true});
    const stop = setTimeout(() => mo.disconnect(), 20000);
  }
  function armComments() {
    if (early.mode !== 'on' && early.mode !== 'force') return;
    const key = routeKey();
    if (!key || early.armed === key || early.done === key) return;
    early.armed = key;
    active.whenActive(() => {
      pageReady(4000).then(visible).then(() => idle(800)).then(() => {
        if (early.mode === 'on' || early.mode === 'force') triggerComments(key);
        else if (early.armed === key) early.armed = ''; // switched off meanwhile: switching on again re-arms
      });
    });
  }
  doc?.addEventListener('btr-comments-early', e => {
    early.mode = typeof e.detail === 'string' ? e.detail : 'off';
    if (early.mode !== 'on' && early.mode !== 'force') { early.armed = ''; containWait?.(); }
    armComments();
  });
  // B 站 moves between videos and parts without reloading: a new route waits for its own first frame (or 4 s), and
  // is released again even if it was shown before (A → B → Back to A reloads A's comments).
  let lastKey = routeKey(), lastVideo = videoOf(root.location?.href || '');
  const routeChanged = () => {
    const key = routeKey();
    if (key === lastKey) return;
    const video = videoOf(root.location?.href || '');
    if ((early.mode === 'on' || early.mode === 'force') && video && video !== lastVideo) leaveVideo();
    lastKey = key; lastVideo = video;
    early.moved = true; early.armed = ''; early.done = '';
    milestones.frameAt = 0;
    milestones.routeAt = performance.now();
    containWait?.();
    armComments();
  };
  if (root.navigation?.addEventListener) root.navigation.addEventListener('navigatesuccess', routeChanged);
  root.addEventListener?.('popstate', routeChanged);


  // A prerendered page: the reader arrives on activation, and the 4 s fallback counts from then. Registered before any
  // arming, so it runs first among the callbacks that waited.
  if (active.prerendering) active.whenActive(() => { milestones.routeAt = performance.now(); });

  if (typeof module === 'object' && module) module.exports = Object.assign(module.exports || {}, {routeKey, videoOf});
})(globalThis);
