/* BiliThrottle • navigation intent, isolated world. A homepage card gets a prefetch after 60 ms
 * and one bounded prerender after 200–1000 ms. On other pages, document rules follow the
 * browser's own prediction. Invalidate copies on sign-in/theme changes. After a BFCache
 * restore wait for real input. No video or analytics request is made by this script. */
(function (root) {
  'use strict';

  /* ---------------- pure decisions (also loaded by node tests) ---------------- */
  const EXCLUDE = '[data-btr-act],.bili-watch-later,.bili-video-card__info--no-interest,.v-inline-player button,.v-inline-player [class*="mute"],.btr-inline-mute';
  // Set on a card link while the pointer is on one of the EXCLUDE buttons inside it (the rules see only the link).
  const NOSPEC = 'data-btr-nospec';
  const VIDEO_MATCH = 'https://www.bilibili.com/video/*', LIST_MATCH = 'https://www.bilibili.com/list/*';
  const VIDEO_URL = /^https:\/\/www\.bilibili\.com\/(?:[a-z-]+\/)?(?:video|list)\/[^?#]/i;
  // The links slate-boot.js opens in this tab on the 场记 homepage (its VIDEO_LINK); /list/ links keep their new tab.
  const SAME_TAB_LINK = /^https?:\/\/(?:www\.)?bilibili\.com\/(?:[a-z-]+\/)?video\/(?:BV\w{10}|av\d+)/i;
  // cdn-resolver.js MIRROR_HOST_RE; the page can write localStorage too.
  const MIRROR_HOST = /^upos-[a-z0-9-]+\.(?:bilivideo\.com|akamaized\.net)$/i;
  const LIMITS = Object.freeze({gap: 3000, perMinute: 10, misses: 3, minStarted: 10, minHit: 0.3, minMemory: 4,
    hovers: 20, minHovers: 5, minConversion: 0.3, battery: 0.2, scoreTtl: 24 * 3600 * 1000,
    dwellTtl: 10000, pressTtl: 60000, creditWindow: 60000, maxDrift: 8, dwell: 200, longDwell: 1000,
    hoverAt: 60, intentUrls: 2, viewUrls: 2, viewPerPage: 8, settle: 900, inFlight: 3000, refetchGap: 50});

  /** The prefetch rule set; new-tab links are left out unless this page opens them in the same tab. */
  function prefetchRules({blankSameTab = false, eagerness = 'moderate'} = {}) {
    const not = selector_matches => ({not: {selector_matches}});
    const links = blankSameTab
      ? {or: [{href_matches: VIDEO_MATCH}, {and: [{href_matches: LIST_MATCH}, not('[target=_blank]')]}]}
      : {and: [{or: [{href_matches: VIDEO_MATCH}, {href_matches: LIST_MATCH}]}, not('[target=_blank]')]};
    return {prefetch: [{source: 'document', where: {and: [links, not(`${EXCLUDE},[${NOSPEC}]`)]}, eagerness}]};
  }

  /** The homepage's prefetch: the URLs of the cards in view and hovered or pressed last, each once. */
  function prefetchListRules(urls) {
    const list = [...new Set(urls)].slice(-(LIMITS.intentUrls + LIMITS.viewUrls));
    return {prefetch: [{source: 'list', urls: list, eagerness: 'immediate'}]};
  }

  /** One prerender, started now. */
  function prerenderRules(url, {targetHint = ''} = {}) {
    const rule = {source: 'list', urls: [url], eagerness: 'immediate'};
    if (targetHint) rule.target_hint = targetHint;
    return {prerender: [rule]};
  }

  // B 站's spm parts are dotted words ('333.1007', 'tianma.1-2-2', 'click'); anything else is not predicted.
  const SPM_PART = /^[\w.-]{1,64}$/;
  // A video page's address without its trailing slash: B 站 answers it with a 301 to the slash form.
  const BARE_VIDEO = /^(https:\/\/www\.bilibili\.com(?:\/[a-z-]+)?\/video\/(?:BV\w{10}|av\d+))(?=[?#]|$)/i;
  /** The address B 站 serves a video page at (/video/BV… plus the slash): no 301, measured 292 ms. */
  const served = href => typeof href === 'string' ? href.replace(BARE_VIDEO, '$1/') : href;
  /** The URL a click on this link opens once aimClick served it: B 站 appends spm_id_from=<spmid>.<mod>.<idx> while
   * the click is dispatched, as URLSearchParams.append writes it, unless the link has one. */
  function predictUrl(href, data) {
    if (!href) return href;
    href = served(href);
    if (/[?&]spm_id_from=/.test(href)) return href;
    const parts = [data?.spmid, data?.mod, data?.idx];
    if (!parts.every(v => typeof v === 'string' && SPM_PART.test(v))) return href;
    try {
      const u = new URL(href);
      u.searchParams.append('spm_id_from', parts.join('.'));
      return u.href;
    } catch (_) { return href; }
  }

  /** Whether a click to `to` may open the copy at `url` instead: they differ at most in spm_id_from (B 站's analytics
   * tag), the slash, and a t= the inline preview moved on by up to `drift` s (the copy starts that much earlier). */
  function sameNavigation(to, url, drift = 2) {
    let a, b;
    try { a = new URL(served(to)); b = new URL(served(url)); } catch (_) { return false; }
    const ta = Number(a.searchParams.get('t')), tb = Number(b.searchParams.get('t'));
    for (const u of [a, b]) { u.searchParams.delete('spm_id_from'); u.searchParams.delete('t'); }
    if (a.href !== b.href) return false;
    const hasA = /[?&]t=/.test(to), hasB = /[?&]t=/.test(url);
    if (!hasA && !hasB) return true;
    return hasA && hasB && Number.isFinite(ta) && Number.isFinite(tb) && ta >= tb && ta - tb <= drift;
  }
  /** How far (s) the preview can have moved t= in `ms`: as far as it played plus a second, LIMITS.maxDrift at most. */
  const driftFor = ms => Math.min(LIMITS.maxDrift, Math.max(2, Math.ceil(ms / 1000) + 1));

  /** Share of the last 20 hovers that became clicks; null until there are five. */
  function conversion(hovers) {
    const last = (Array.isArray(hovers) ? hovers : []).slice(-LIMITS.hovers);
    if (last.length < LIMITS.minHovers) return null;
    return last.filter(Boolean).length / last.length;
  }

  /** The hover (ms) that starts a prerender: short until this tab's hovers rarely become clicks, then long. */
  function dwellFor(hovers) {
    const c = conversion(hovers);
    return c === null || c >= LIMITS.minConversion ? LIMITS.dwell : LIMITS.longDwell;
  }

  /** '' when a prerender may start now, else why not. The gap and the hit rate hold hovers back, not presses (the
   * strongest sign; a run of presses never shown is what turns prerendering off). */
  function prerenderBlocked(env, stats, now, how = 'dwell') {
    if (!env.flag) return 'setting';
    if (!env.supported) return 'unsupported';
    if (env.saveData) return 'save-data';
    if (typeof env.deviceMemory === 'number' && env.deviceMemory < LIMITS.minMemory) return 'memory';
    if (env.batterySaver) return 'battery';
    if (stats.off) return 'off';
    if (stats.misses >= LIMITS.misses) return 'misses';
    if (how !== 'press' && stats.started >= LIMITS.minStarted && stats.activated / stats.started < LIMITS.minHit) return 'hit-rate';
    const recent = (stats.starts || []).filter(t => now - t < 60000);
    if (how !== 'press' && recent.length && now - Math.max(...recent) < LIMITS.gap) return 'gap';
    if (recent.length >= LIMITS.perMinute) return 'minute';
    return '';
  }

  /** The two best CDN hosts of the kernel's scoreboard (C2): B 站 mirrors with a success in the last day and no failure
   * since, best first. The board's own `at` moves only with the thread level; the hosts' okAt tell freshness. */
  function preconnectHosts(raw, now) {
    let board;
    try { board = typeof raw === 'string' ? JSON.parse(raw) : raw; } catch (_) { return []; }
    if (!board || board.v !== 1 || !Array.isArray(board.hosts)) return [];
    return board.hosts
      .filter(x => x && typeof x.h === 'string' && MIRROR_HOST.test(x.h) && Number(x.okAt) > (Number(x.failAt) || 0) && now - Number(x.okAt) < LIMITS.scoreTtl)
      .slice(0, 2).map(x => x.h.toLowerCase());
  }

  /** The per-tab record after a prerendered page was shown: one more hit, the run of misses ends. */
  function activated(stats) {
    return {...stats, activated: (stats.activated || 0) + 1, misses: 0, pending: false, pendingBlank: false, pendingHow: ''};
  }

  function chromeMajor(nav) {
    const brand = nav?.userAgentData?.brands?.find(b => /^(?:Chromium|Google Chrome)$/.test(b.brand));
    const v = Number(brand?.version || /Chrome\/(\d+)/.exec(nav?.userAgent || '')?.[1] || 0);
    return Number.isFinite(v) ? v : 0;
  }

  /** Where a homepage click goes: the first copy in `ready` ([url, msAgo], prerender first) that is the same page,
   * else the served form; '' leaves the link alone. */
  function aimFor(href, ready) {
    for (const [url, age] of ready) if (url && sameNavigation(href, url, driftFor(age))) return url === href ? '' : url;
    const to = served(href);
    return to === href ? '' : to;
  }

  /** {theme, signedIn} the copies are drawn with after a cookieStore change, or null if it moves neither. */
  function cookiesMoved(seen, e) {
    const next = {...seen};
    let named = false;
    const note = (c, on) => {
      if (c?.name === 'theme_style') { next.theme = on && c.value === 'dark'; named = true; }
      else if (c?.name === 'DedeUserID') { next.signedIn = on; named = true; }
    };
    for (const c of e?.changed || []) note(c, true);
    for (const c of e?.deleted || []) note(c, false);
    if (!named || (seen && next.theme === seen.theme && next.signedIn === seen.signedIn)) return null;
    return next;
  }

  const pure = {EXCLUDE, NOSPEC, VIDEO_URL, SAME_TAB_LINK, LIMITS, prefetchRules, prefetchListRules, prerenderRules, predictUrl, served, sameNavigation, driftFor, aimFor,
    conversion, dwellFor, prerenderBlocked, preconnectHosts, activated, chromeMajor, cookiesMoved};
  if (typeof module === 'object' && module) module.exports = pure;
  const doc = root.document;
  if (!doc || root.top !== root || root.__BTR_SPECULATE__) return;
  root.__BTR_SPECULATE__ = true;

  /* ---------------- this page ---------------- */
  const path = (root.__BTR_BILIBILI_SITE__?.withoutLanguage || (p => p))(location.pathname);
  const kind = location.hostname === 'search.bilibili.com' ? 'search'
    : location.hostname !== 'www.bilibili.com' ? ''
      : /^\/(?:index\.html)?$/.test(path) ? 'home'
        : /^\/(?:video|list)\//.test(path) ? 'watch' : '';
  if (!kind) return;
  const supported = typeof HTMLScriptElement !== 'undefined' && typeof HTMLScriptElement.supports === 'function' && HTMLScriptElement.supports('speculationrules');
  const nav = root.navigator;
  const saveData = () => nav.connection?.saveData === true;

  /* ---------------- per-tab record (sessionStorage; counts and flags only, no addresses) ---------------- */
  // started/activated/misses/off/starts/hovers: the throttles (misses: presses only).
  // pending*: the last prerender, not yet shown. watchNav: what a video link click did here ('full' | 'inplace').
  const KEY = 'btr-spec';
  // Set and removed at once by a prerendered page shown in a new tab; other tabs see it as a 'storage' event.
  const HIT_KEY = 'btr-spec-hit';
  function load() {
    let s = null;
    try { s = JSON.parse(sessionStorage.getItem(KEY) || 'null'); } catch (_) {}
    return {started: 0, activated: 0, misses: 0, pending: false, pendingBlank: false, pendingAt: 0, pendingHow: '', off: false, starts: [], hovers: [], watchNav: '',
      ...(s && typeof s === 'object' ? s : {})};
  }
  function save(s) {
    try { sessionStorage.setItem(KEY, JSON.stringify(s)); } catch (_) {}
  }
  // A prerender shown: the same tab has the source's record (sessionStorage is handed over); a new tab tells it.
  if (doc.prerendering) {
    doc.addEventListener('prerenderingchange', () => {
      const s = load();
      if (s.pending) return save(activated(s));
      try { localStorage.setItem(HIT_KEY, String(Date.now())); localStorage.removeItem(HIT_KEY); } catch (_) {}
    }, {once: true});
  }

  /* ---------------- settings ---------------- */
  const DEFAULTS = Object.freeze({speculatePrerender: true, commentsEarly: true, slateEnabled: true, slateSameTab: true});
  let settings = {...DEFAULTS};
  const blankSameTab = () => kind === 'home' && settings.slateEnabled !== false && settings.slateSameTab !== false;
  const commentsMode = () => settings.commentsEarly === 'force' ? 'force' : settings.commentsEarly === false ? 'off' : 'on';

  function whenActive(fn) {
    if (doc.prerendering) doc.addEventListener('prerenderingchange', fn, {once: true});
    else fn();
  }
  function whenHead(fn) {
    if (doc.head) return fn();
    doc.addEventListener('DOMContentLoaded', fn, {once: true});
  }

  /* ---------------- back/forward cache: hold until the reader moves ---------------- */
  // Set when the page leaves for the cache; cleared by real input after it comes back (see listen()).
  let held = false;

  /* ---------------- 1. prefetch ---------------- */
  // Homepage list: intent = the cards hovered or pressed last, inView = the cards in view (scanView); {url, at} each.
  let prefetchEl = null, prefetchKey = '', intent = [], inView = [];
  const listed = () => inView.concat(intent);
  const playing = () => Array.from(doc.querySelectorAll('video')).some(v => !v.paused && !v.ended);
  function eagerness() {
    if (kind !== 'watch') return 'moderate';
    const how = load().watchNav;
    return how === 'inplace' ? '' : how === 'full' ? 'moderate' : 'conservative';
  }
  function wantedRules() {
    if (!supported || held || saveData() || !doc.head || doc.hidden) return '';
    if (kind === 'home') return listed().length ? JSON.stringify(prefetchListRules(listed().map(x => x.url))) : '';
    const mode = eagerness();
    if (!mode || (kind === 'watch' && playing())) return '';
    return JSON.stringify(prefetchRules({blankSameTab: blankSameTab(), eagerness: mode}));
  }
  function syncPrefetch() {
    const key = wantedRules();
    if (key === prefetchKey) return;
    prefetchKey = key;
    prefetchEl?.remove();
    prefetchEl = null;
    if (!key) return;
    prefetchEl = doc.createElement('script');
    prefetchEl.type = 'speculationrules';
    prefetchEl.id = 'btr-speculation-prefetch';
    prefetchEl.textContent = key;
    doc.head.append(prefetchEl);
  }
  // Homepage: the URL a click opens; whether a copy here can serve it.
  function predicted(a) {
    const card = a.closest('[data-spmid][data-mod][data-idx]');
    return predictUrl(a.href, card ? {spmid: card.dataset.spmid, mod: card.dataset.mod, idx: card.dataset.idx} : null);
  }
  const opensHere = (a, url) => a.target !== '_blank' || (blankSameTab() && SAME_TAB_LINK.test(url));
  function prefetchLink(a, url) {
    if (kind !== 'home' || !opensHere(a, url) || intent.some(x => x.url === url)) return;
    const now = Date.now();
    intent = intent.concat({url, at: now}).slice(-LIMITS.intentUrls);
    // Chrome runs two prefetches at a time: cards in view taken in the last 3 s give way to the hovered one (it
    // queued 4 s behind a stalled one); a later look takes them again.
    inView = inView.filter(x => x.url === url || now - x.at > LIMITS.inFlight);
    syncPrefetch();
  }
  // Two cards in view once the page is still, the lead first: a short hover then finds the HTML here. Only with
  // speculatePrerender on, never hidden, held or Save-Data, 8 per page; cards out of view leave the list.
  let viewTimer = 0, viewCount = 0, heroWatch = null;
  const constrained = () => nav.deviceMemory <= 4 || env.batterySaver || /^(slow-2g|2g|3g)$/.test(nav.connection?.effectiveType);
  function scheduleView() {
    if (kind !== 'home' || !env.flag || !env.supported || doc.readyState !== 'complete' || constrained() || viewCount >= LIMITS.viewPerPage) return;
    clearTimeout(viewTimer);
    viewTimer = setTimeout(scanView, LIMITS.settle);
  }
  function scanView() {
    if (held || doc.hidden || saveData() || !env.flag || constrained() || viewCount >= LIMITS.viewPerPage) return;
    const h = root.innerHeight, w = root.innerWidth, out = [];
    const inside = el => { const r = el.getBoundingClientRect(); return r.width > 0 && r.top >= 0 && r.left >= 0 && r.bottom <= h && r.right <= w; };
    const cards = [...doc.querySelectorAll('[data-btr-hero] .bili-video-card, .bili-video-card[data-btr-hero]'), ...doc.querySelectorAll('.bili-video-card')];
    for (const card of cards) {
      if (out.length >= LIMITS.viewUrls) break;
      const a = card.querySelector('a[href]');
      if (!a || !VIDEO_URL.test(a.href) || !inside(card)) continue;
      const url = predicted(a);
      if (opensHere(a, url) && !out.includes(url)) out.push(url);
    }
    const now = Date.now(), had = new Map(inView.map(x => [x.url, x.at]));
    const fresh = out.filter(u => !had.has(u)).slice(0, LIMITS.viewPerPage - viewCount);
    viewCount += fresh.length;
    if (viewCount >= LIMITS.viewPerPage) heroWatch?.disconnect();
    inView = out.filter(u => had.has(u) || fresh.includes(u)).map(url => ({url, at: had.get(url) || now}));
    syncPrefetch();
  }
  function watchView() {
    if (kind !== 'home' || heroWatch) return;
    root.addEventListener('scrollend', scheduleView, {passive: true});
    root.addEventListener('resize', scheduleView, {passive: true});
    doc.addEventListener('visibilitychange', scheduleView);
    // A new batch shows as a new lead (slate-home.js); without 场记, the next scroll looks.
    heroWatch = new MutationObserver(scheduleView);
    heroWatch.observe(doc.documentElement, {subtree: true, attributes: true, attributeFilter: ['data-btr-hero']});
    // The first look waits for the page's load: its own covers and scripts first.
    if (doc.readyState === 'complete') scheduleView();
    else root.addEventListener('load', scheduleView, {once: true});
  }
  if (kind === 'watch') {
    // Media events do not bubble; the capture phase on the document sees B 站's <video>.
    for (const type of ['playing', 'pause', 'ended', 'emptied']) doc.addEventListener(type, e => { if (e.target?.localName === 'video') syncPrefetch(); }, true);
  }
  // What a same-tab video link click does here, read at window bubble (after B 站's handlers) before the next document
  // can replace this one; a timer covers a click whose propagation was stopped.
  let clicked = null;
  function noteClick(e, a) {
    if (kind !== 'watch' || a.target === '_blank' || a.href.split('#')[0] === location.href.split('#')[0]) return;
    clicked = e;
    setTimeout(() => learnNavigation(e), 0);
  }
  function learnNavigation(e) {
    if (clicked !== e) return;
    clicked = null;
    const s = load();
    const how = e.defaultPrevented ? 'inplace' : 'full';
    if (s.watchNav === how || s.watchNav === 'inplace') return; // in place once is enough to stay off
    s.watchNav = how;
    save(s);
    syncPrefetch();
  }

  /* ---------------- 2. prerender (setting, on; homepage only) ---------------- */
  const env = {flag: false, supported: supported && kind === 'home', saveData: false, deviceMemory: nav.deviceMemory, batterySaver: false};
  let prerenderEl = null, prerenderUrl = '', prerenderAt = 0, prerenderTtl = 0, batteryWatched = false;
  function watchBattery() {
    if (batteryWatched || typeof nav.getBattery !== 'function') return;
    batteryWatched = true;
    nav.getBattery().then(b => {
      const update = () => { env.batterySaver = !b.charging && b.level <= LIMITS.battery; };
      update();
      b.addEventListener('chargingchange', update);
      b.addEventListener('levelchange', update);
    }).catch(() => {});
  }
  // A prerender nobody opens keeps a whole B 站 page alive (memory, its own polling): withdrawn after `ms`.
  function expireIn(ms) {
    clearTimeout(prerenderTtl);
    prerenderTtl = setTimeout(stopPrerender, ms);
  }
  // how: 'press' (pointerdown, a navigation usually follows) or 'dwell' (hover).
  function startPrerender(a, url, how) {
    if (held || doc.hidden || !a.isConnected || !VIDEO_URL.test(url)) return;
    // A press on the card a hover started is the same page, also after the inline preview moved its t= on.
    if (url === prerenderUrl || (how === 'press' && prerenderUrl && sameNavigation(url, prerenderUrl, driftFor(Date.now() - prerenderAt)))) {
      if (how === 'press') {
        expireIn(LIMITS.pressTtl);
        const s = load();
        if (s.pending && s.pendingHow !== 'press') { s.pendingHow = 'press'; save(s); }
      }
      return;
    }
    const now = Date.now();
    const s = load();
    env.saveData = saveData();
    if (prerenderBlocked(env, s, now, how)) return;
    if (how !== 'press' && (doc.readyState !== 'complete' || constrained())) return;
    let targetHint = '';
    if (!opensHere(a, url)) {
      if (chromeMajor(nav) < 138) return; // the prefetch is all such a link gets, and that only when it opens here
      targetHint = '_blank';
    }
    // The previous press was never shown: one more miss; three in a row end it for the session.
    if (s.pending && s.pendingHow === 'press') s.misses += 1;
    if (s.misses >= LIMITS.misses) { s.off = true; s.pending = false; save(s); stopPrerender(); return; }
    s.pending = true;
    s.pendingBlank = !!targetHint;
    s.pendingAt = now;
    s.pendingHow = how;
    s.started += 1;
    s.starts = s.starts.filter(t => now - t < 60000).concat(now);
    save(s);
    stopPrerender();
    prerenderUrl = url;
    prerenderAt = now;
    prerenderEl = doc.createElement('script');
    prerenderEl.type = 'speculationrules';
    prerenderEl.id = 'btr-speculation-prerender';
    prerenderEl.textContent = JSON.stringify(prerenderRules(url, {targetHint}));
    (doc.head || doc.documentElement).append(prerenderEl);
    expireIn(how === 'press' ? LIMITS.pressTtl : LIMITS.dwellTtl);
  }
  function stopPrerender() {
    clearTimeout(prerenderTtl);
    prerenderEl?.remove();
    prerenderEl = null;
    prerenderUrl = '';
  }
  // A new-tab prerender of this tab was shown there (see HIT_KEY).
  function creditNewTab(e) {
    if (e.key !== HIT_KEY || !e.newValue) return;
    const s = load();
    if (!s.pending || !s.pendingBlank || Date.now() - (s.pendingAt || 0) > LIMITS.creditWindow) return;
    save(activated(s));
    stopPrerender(); // used up there; a later press on the same card starts afresh
  }
  // Window bubble (after B 站's rewrite): the link points at the copy or the served form for this click only.
  function aimClick(e) {
    if (e.defaultPrevented || e.button !== 0) return;
    const a = videoLink(e.target);
    if (!a) return;
    const now = Date.now(), plain = !(e.metaKey || e.ctrlKey || e.shiftKey || e.altKey);
    // A modified click opens a new tab, which no copy here serves: it only skips the 301.
    const ready = plain ? [[prerenderUrl, now - prerenderAt], ...listed().map(x => [x.url, now - x.at])] : [];
    const url = aimFor(a.href, ready);
    if (!url) return;
    const was = a.getAttribute('href');
    a.setAttribute('href', url);
    setTimeout(() => { if (a.getAttribute('href') === url) a.setAttribute('href', was); });
  }

  /* ---------------- hover intent, press ---------------- */
  function videoLink(target) {
    const a = target?.closest?.('a[href]');
    if (!a || !VIDEO_URL.test(a.href) || target.closest(EXCLUDE)) return null;
    return a;
  }
  // The card link the pointer is on a button of (NOSPEC): one at a time, cleared as soon as the pointer moves off.
  let marked = null;
  function markControl(target) {
    const a = target?.closest?.(EXCLUDE)?.closest('a[href]') || null;
    if (a === marked) return;
    marked?.removeAttribute(NOSPEC);
    marked = a;
    a?.setAttribute(NOSPEC, '');
  }
  let dwellLink = null, dwellTimer = 0, preconnected = false, hoverLink = null;
  // Once per page; a page without a scoreboard yet looks again on the next hover (one storage read).
  function preconnect() {
    if (preconnected || saveData()) return;
    let raw = null;
    try { raw = localStorage.getItem('BTR.cdnScore'); } catch (_) {}
    const hosts = preconnectHosts(raw, Date.now());
    if (hosts.length) preconnected = true;
    for (const h of hosts) {
      const link = doc.createElement('link');
      link.rel = 'preconnect';
      link.href = `https://${h}`;
      link.crossOrigin = 'anonymous'; // the kernel's segment requests carry no cookies
      (doc.head || doc.documentElement).append(link);
    }
  }
  // 60 ms on a link (not a pointer crossing it): prefetch and preconnect; at 200 ms (dwellFor) a prerender may start.
  const HOVER_AT = LIMITS.hoverAt;
  function onHover(a) {
    const url = a.href;
    // A virtual feed can replace the card without a pointerout. A dwell belongs to
    // that video, including when its inline preview advances the resume time.
    const current = () => dwellLink === a && a.isConnected && !held && !doc.hidden && !saveData()
      && VIDEO_URL.test(a.href) && (a.href === url || sameNavigation(a.href, url, LIMITS.maxDrift));
    if (!current()) return;
    preconnect();
    if (kind === 'home') prefetchLink(a, predicted(a));
    if (!env.flag || !env.supported) return;
    dwellTimer = setTimeout(() => {
      if (!current()) return;
      const s = load();
      const wait = dwellFor(s.hovers) - LIMITS.dwell; // read before this hover counts
      hoverLink = a;
      s.hovers = s.hovers.concat(0).slice(-LIMITS.hovers);
      save(s);
      const go = () => { if (current()) startPrerender(a, predicted(a), 'dwell'); };
      if (wait > 0) dwellTimer = setTimeout(go, wait);
      else go();
    }, LIMITS.dwell - HOVER_AT);
  }
  function pointerOver(target) {
    markControl(target);
    const a = videoLink(target);
    if (a === dwellLink) return;
    clearTimeout(dwellTimer);
    dwellLink = a;
    if (a) {
      const path = a.pathname;
      dwellTimer = setTimeout(() => { if (dwellLink === a && a.pathname === path) onHover(a); }, HOVER_AT);
    }
  }
  function release() {
    if (!held) return;
    held = false;
    syncPrefetch();
    scheduleView();
  }
  function listen() {
    // home-enhancer.js holds the homepage's hover (html[data-btr-hover-hold]) on the same terms after a restore.
    const hoverHeld = () => held || doc.documentElement.hasAttribute('data-btr-hover-hold');
    doc.addEventListener('pointerover', e => {
      if (hoverHeld() || (e.pointerType && e.pointerType !== 'mouse')) return markControl(e.target); // touch has no hover
      pointerOver(e.target);
    }, {capture: true, passive: true});
    // After a back/forward cache restore Chrome may send pointer events at the old position without any movement.
    doc.addEventListener('pointermove', e => {
      if (!held || (!e.movementX && !e.movementY)) return;
      release();
      if (!e.pointerType || e.pointerType === 'mouse') pointerOver(e.target);
    }, {capture: true, passive: true});
    for (const type of ['wheel', 'keydown']) doc.addEventListener(type, release, {capture: true, passive: true});
    doc.addEventListener('pointerout', e => {
      if (!e.relatedTarget) markControl(null);
      if (dwellLink && !dwellLink.contains(e.relatedTarget)) { clearTimeout(dwellTimer); dwellLink = null; }
    }, {capture: true, passive: true});
    doc.addEventListener('pointerdown', e => {
      release();
      // A finger or pen going down on a card is as often the start of a scroll as a tap.
      if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || (e.pointerType && e.pointerType !== 'mouse')) return;
      const a = videoLink(e.target);
      if (!a || kind !== 'home') return;
      // Predicted again: B 站's inline preview may have written a resume time into the link since the hover.
      const url = predicted(a);
      prefetchLink(a, url);
      if (!env.flag) return;
      if (hoverLink === a) {
        const s = load();
        if (s.hovers.length) s.hovers[s.hovers.length - 1] = 1;
        save(s);
        hoverLink = null;
      }
      startPrerender(a, url, 'press');
    }, {capture: true, passive: true});
    if (kind === 'home') root.addEventListener('click', aimClick, {passive: true});
    if (kind === 'watch') {
      doc.addEventListener('click', e => {
        if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
        const a = videoLink(e.target);
        if (a) noteClick(e, a);
      }, {capture: true, passive: true});
      root.addEventListener('click', e => learnNavigation(e), {passive: true});
    }
    root.addEventListener('storage', creditNewTab);
    doc.addEventListener('visibilitychange', () => {
      if (!doc.hidden) return syncPrefetch();
      clearTimeout(dwellTimer);
      clearTimeout(viewTimer);
      stopPrerender();
      syncPrefetch();
      hoverLink = dwellLink = null;
      markControl(null);
    });
    // A rule left in place would match on return the card Chrome still counts as hovered; pageshow covers a page
    // that left unseen.
    const park = e => {
      if (!e.persisted) return;
      held = true;
      stopPrerender();
      clearTimeout(dwellTimer);
      dwellLink = null;
      hoverLink = null;
      intent = [];
      inView = [];
      clearTimeout(viewTimer);
      markControl(null);
      syncPrefetch();
    };
    root.addEventListener('pagehide', park);
    root.addEventListener('pageshow', park);
    watchCookies();
  }

  /* ---------------- 6. copies drawn with other cookies ---------------- */
  let drawnWith = null, refetchTimer = 0;
  function watchCookies() {
    const store = root.cookieStore;
    if (typeof store?.addEventListener !== 'function') return;
    Promise.all([store.get('theme_style'), store.get('DedeUserID')])
      .then(([t, u]) => { drawnWith ??= {theme: t?.value === 'dark', signedIn: !!u}; }, () => {});
    store.addEventListener('change', e => {
      const next = cookiesMoved(drawnWith, e);
      if (next) { drawnWith = next; refetch(); }
    });
  }
  function refetch() {
    stopPrerender();
    const s = load();
    if (s.pending) { s.pending = false; save(s); } // withdrawn here: not a press Chrome refused
    prefetchEl?.remove(); prefetchEl = null; prefetchKey = '';
    for (const x of listed()) x.at = Date.now();
    clearTimeout(refetchTimer);
    // Put back in the same task, Chrome would keep the old copies (measured).
    refetchTimer = setTimeout(syncPrefetch, LIMITS.refetchGap);
  }

  /* ---------------- start ---------------- */
  function apply() {
    env.flag = settings.speculatePrerender !== false;
    if (env.flag) { watchBattery(); if (heroWatch) scheduleView(); else watchView(); }
    else { stopPrerender(); clearTimeout(viewTimer); inView = []; }
    whenHead(syncPrefetch);
    if (kind === 'watch') doc.dispatchEvent(new CustomEvent('btr-comments-early', {detail: commentsMode()}));
  }
  // Not in the document_start pass the parser waits on: nothing here is needed before the settings answer.
  const start = () => whenActive(() => {
    listen();
    try {
      chrome.storage.sync.get(DEFAULTS).then(v => { settings = {...settings, ...v}; apply(); }).catch(apply);
      chrome.storage.onChanged.addListener((changes, area) => {
        if (area !== 'sync' || !Object.keys(changes).some(k => k in DEFAULTS)) return;
        const same = blankSameTab();
        for (const k of Object.keys(changes)) if (k in DEFAULTS) settings[k] = changes[k].newValue ?? DEFAULTS[k];
        if (same !== blankSameTab()) {
          intent = []; inView = [];
          refetch();
        }
        apply();
      });
    } catch (_) { apply(); } // extension reloaded underneath this page: defaults
  });
  setTimeout(start, 0);
})(globalThis);
