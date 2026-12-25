/* 看过的进度: a thin line at the bottom of a video cover showing how far the owner got, like YouTube's, on the
 * B 站 pages that show none (home feed, the video page's rail, search, 热门/排行/分区, space video lists).
 *
 * Data: the owner's own history (api.bilibili.com/x/web-interface/history/cursor, up to 4 pages of 30) reduced to
 * {bvid: [fraction, viewAt]} in chrome.storage.local (key btrSeen), refreshed at most every 10 minutes and when a tab
 * becomes visible after that. Logged out (no DedeUserID cookie): no request, no line. API error: nothing, retry later.
 *
 * Marking: B 站's cards are Vue-owned, so nothing is inserted. The outermost positioned box that has the cover's size
 * gets data-btr-seen="42" (or "done"); seen.js's own constructed stylesheet draws the line with ::after. A card is
 * keyed on its current link, so a recycled card follows its new video. Work happens in one requestAnimationFrame pass
 * after a change in a card list (the observers sit on the list parents, never on body), so playback costs nothing.
 *
 * Setting: chrome.storage.sync slateSeen (default on), only while the 场记 look is on. */
(function (root) {
  'use strict';
  const core = root.__BTR_SEEN_CORE__, ui = root.__BTR_UI__, lc = root.__BTR_LIFECYCLE__;
  const doc = root.document;
  if (!core || !doc || root.__BTR_SEEN__) return;

  const prefs = {slateSeen: true};
  const ATTR = 'data-btr-seen', VIA = 'data-btr-seen-via', LINK = 'a[href*="/video/BV"]';
  let cards = new WeakMap();             // link element -> {href, host}
    const observers = new Set();
  let watched = new WeakSet();           // list parents that already have an observer
  let map = {}, haveData = false, on = false, loaded = false, raf = 0, inflight = false, sheet = null, style = null;
  let retryTimers = [], routeOff = null;

  /* ---------- the stylesheet ---------- */
  function addSheet() {
    if (sheet || style) return;
    try {
      sheet = new CSSStyleSheet();
      sheet.replaceSync(core.sheet());
      doc.adoptedStyleSheets = [...doc.adoptedStyleSheets, sheet];
    } catch {
      sheet = null;
      style = doc.createElement('style');
      style.textContent = core.sheet();
      (doc.head || doc.documentElement).appendChild(style);
    }
  }
  function dropSheet() {
    if (sheet) { doc.adoptedStyleSheets = doc.adoptedStyleSheets.filter(s => s !== sheet); sheet = null; }
    if (style) { style.remove(); style = null; }
  }

  /* ---------- finding the cover box ---------- */
  const box = el => {
    const r = el.getBoundingClientRect(), c = getComputedStyle(el);
    return {w: r.width, h: r.height, pos: c.position, tag: el.tagName, r: parseFloat(c.borderBottomLeftRadius) || 0, el};
  };
  /** Reads only: {el, via} for the card behind link `a`, null when it has no usable cover, undefined when not laid out yet. */
  function hostOf(a) {
    const img = a.querySelector('img') || a.querySelector('picture');
    if (!img) return undefined;
    const first = box(img);
    if (first.w === 0 || first.h === 0) return undefined;           // not laid out (yet): look again later
    if (!core.isCover(first.w, first.h)) return null;
    const boxes = [first];
    for (let el = img.parentElement, n = 0; el && n < 8; el = el.parentElement, n++) {
      const b = box(el);
      boxes.push(b);
      if (Math.abs(b.w - first.w) > 2 || Math.abs(b.h - first.h) > 2) break;
    }
    const i = core.pickHost(boxes);
    if (i < 0) return null;
    const el = boxes[i].el;
    if (el.hasAttribute(ATTR)) return {el, via: el.getAttribute(VIA) || ''}; // our own line is on it: that side is ours
    // The line is the host's ::after, or its ::before when that is taken (the 场记 watch rail draws a glow on ::after).
    const via = getComputedStyle(el, '::after').content === 'none' ? '' : getComputedStyle(el, '::before').content === 'none' ? 'before' : null;
    return via === null ? null : {el, via};
  }

  /** The element whose children are the cards of one list (3+ siblings that each hold a video link). */
  function listParentOf(host) {
    for (let el = host, n = 0; el && el.parentElement && n < 9; el = el.parentElement, n++) {
      const p = el.parentElement;
      if (p === doc.body || p === doc.documentElement || p.children.length < 3) continue;
      let hits = 0;
      for (let i = 0; i < p.children.length && i < 8 && hits < 3; i++) if (p.children[i].querySelector(LINK)) hits++;
      if (hits >= 3) return p;
    }
    return null;
  }

  /* ---------- the pass ---------- */
  function scan() {
    raf = 0;
    if (!on || !haveData) return;
    const links = doc.querySelectorAll(LINK);
    const fresh = [];
    // Reads first: a link is looked at again only when its href changed (a recycled card) or it had no cover yet.
    for (const a of links) {
      const href = a.getAttribute('href');
      const rec = cards.get(a);
      if (rec && rec.href === href && (rec.host === null || rec.host.el.isConnected)) { fresh.push([a, rec, rec.host, false]); continue; }
      const host = hostOf(a);
      if (host === undefined) continue;
      fresh.push([a, rec, host, true]);
    }
    // Writes.
    for (const [a, rec, host, changed] of fresh) {
      const href = a.getAttribute('href');
      if (changed) {
        if (rec && rec.host && (!host || rec.host.el !== host.el)) unmark(rec.host.el);
        cards.set(a, {href, host});
      }
      if (!host) continue;
      const el = host.el, lv = core.levelOf(map, core.bvidOf(href));
      if (lv) {
        if (el.getAttribute(ATTR) !== lv) el.setAttribute(ATTR, lv);
        if (host.via && el.getAttribute(VIA) !== host.via) el.setAttribute(VIA, host.via);
      } else unmark(el);
      if (changed) watch(el);
    }
  }
  function unmark(el) {
    if (el.hasAttribute(ATTR)) el.removeAttribute(ATTR);
    if (el.hasAttribute(VIA)) el.removeAttribute(VIA);
  }
  function schedule() {
    if (raf || !on) return;
    raf = requestAnimationFrame(scan);
  }
  function watch(host) {
    const p = listParentOf(host);
    if (!p || watched.has(p)) return;
    watched.add(p);
    const mo = new MutationObserver(schedule);
    mo.observe(p, {childList: true, subtree: true, attributes: true, attributeFilter: ['href']});
    observers.add(mo);
  }
  function clearMarks() {
    for (const el of doc.querySelectorAll(`[${ATTR}]`)) unmark(el);
  }

  /* ---------- data ---------- */
  const store = chrome.storage.local;
  const cookie = () => { try { return doc.cookie; } catch { return ''; } };
  async function readCache() { try { return core.cleanCache((await store.get({[core.KEY]: null}))[core.KEY]); } catch { return null; } }
  async function fetchAll() {
    let tail = '';
    const entries = [];
    for (let page = 0; page < core.MAX_PAGES; page++) {
      const res = await fetch(core.pageUrl(tail), {credentials: 'include'});
      if (!res.ok) throw new Error('http ' + res.status);
      const got = core.parsePage(await res.json());
      if (!got) throw new Error('api');
      entries.push(...got.entries);
      if (!got.next) break;
      tail = got.next;
    }
    return entries;
  }
  function apply(cache) {
    map = cache ? cache.m : {};
    haveData = true;
    schedule();
  }
  async function refresh(force) {
    if (!on || inflight) return;
    const ck = cookie();
    if (!core.loggedIn(ck)) return;
    const user = core.userOf(ck);
    const cache = await readCache();
    if (!on) return;
    if (cache && cache.u === user) apply(cache);
    const now = Date.now();
    if (!force && !core.stale(cache, now, user)) return;
    if (core.pending(cache, now)) return;
    inflight = true;
    try {
      const base = cache && cache.u === user ? cache : {t: 0, u: user, m: {}};
      await store.set({[core.KEY]: {...base, p: now}}).catch(() => {});
      const entries = await fetchAll();
      const fresh = {t: Date.now(), u: user, m: core.toMap(entries)};
      await store.set({[core.KEY]: fresh}).catch(() => {});
      if (on) apply(fresh);
    } catch {
      // A failed refresh leaves what was shown as it was; the next page load or visible tab tries again.
      await store.set({[core.KEY]: {...(cache && cache.u === user ? cache : {t: 0, u: user, m: {}}), p: 0}}).catch(() => {});
    } finally { inflight = false; }
  }

  /* ---------- on / off ---------- */
  let hiddenAt = 0;
  function onVisible() {
    if (doc.hidden) { hiddenAt = Date.now(); return; }
    if (on && hiddenAt && Date.now() - hiddenAt >= core.TTL) refresh(false);
    else schedule();
  }
  function start() {
    if (on) return;
    if (!core.loggedIn(cookie())) return;
    on = true;
    addSheet();
    doc.addEventListener('visibilitychange', onVisible);
    routeOff = lc?.onRoute?.(() => { for (const t of [150, 900]) retryTimers.push(setTimeout(schedule, t)); });
    refresh(false);
    // The first cards arrive after hydration; look again a few times while the page settles.
    for (const t of [700, 2000, 5000]) retryTimers.push(setTimeout(schedule, t));
  }
  function stop() {
    if (!on) return;
    on = false;
    if (raf) { cancelAnimationFrame(raf); raf = 0; }
    for (const t of retryTimers) clearTimeout(t);
    retryTimers = [];
    for (const mo of observers) mo.disconnect();
    observers.clear();
    doc.removeEventListener('visibilitychange', onVisible);
    routeOff?.(); routeOff = null;
    clearMarks();
    dropSheet();
    haveData = false;
    watched = new WeakSet(); cards = new WeakMap(); // the observers are gone: a later start observes the list parents again
  }
  const want = () => loaded && prefs.slateSeen !== false && (!ui?.isSlate || ui.isSlate());
  const sync = () => (want() ? start() : stop());

  let booted = false;
  function boot() {
    if (booted) return;
    booted = true;
    chrome.storage.sync.get(prefs).then(v => { Object.assign(prefs, v); loaded = true; sync(); }).catch(() => {});
    ui?.onSlate?.(() => sync());
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area === 'local' && on && changes[core.KEY]) {
        // Another tab refreshed the history: show its data here too.
        const c = core.cleanCache(changes[core.KEY].newValue);
        if (c && c.u === core.userOf(cookie()) && c.t > 0 && Object.keys(c.m).length) apply(c);
        return;
      }
      if (area !== 'sync' || !('slateSeen' in changes)) return;
      prefs.slateSeen = changes.slateSeen.newValue ?? true;
      sync();
    });
  }
  // On B 站's own pages the Vue tree is safe to touch after hydration; where there is no signal (search, space) the
  // script already runs at document_idle.
  if (lc?.whenHydrated && doc.location.hostname === 'www.bilibili.com') { lc.whenHydrated(boot); setTimeout(boot, 4000); } else boot();
  root.__BTR_SEEN__ = Object.freeze({rescan: schedule});
})(globalThis);
