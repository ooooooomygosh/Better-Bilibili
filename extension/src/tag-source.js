/* BiliThrottle video facts — isolated world. The feed API carries neither tags nor a reliable category, so
 * 按标签屏蔽, 按分区屏蔽 and 隐藏竖屏视频 look them up per video with B 站's own public endpoints, only on demand, a few at a time, and remember the answers locally (bounded) across visits.
 *
 * The cache is a ring of small pages in chrome.storage.local. New answers are collected for a few seconds and
 * written together into the newest page only; when that page is full the oldest one is reused. (2.8 rewrote
 * one item holding every answer after each lookup.)
 */
(function () {
  'use strict';
  if (globalThis.__BTR_TAGS__) return;
  const VIEW = 'https://api.bilibili.com/x/web-interface/view';
  const TAGS = VIEW + '/detail/tag', PAGELIST = 'https://api.bilibili.com/x/player/pagelist';
  const LEGACY = 'flowTagCache', HEAD = 'flowFactsHead', RING = 16, PER_PAGE = 250, MAX = RING * PER_PAGE;
  const LANES = 3, TIMEOUT_MS = 8000, FLUSH_MS = 4000, FLUSH_AT = 80;
  const BV = /^BV[0-9A-Za-z]{10}$/;
  const pageKey = i => `flowFacts:${i}`;
  const ringIndex = v => { const n = Math.trunc(Number(v)); return n >= 0 && n < RING ? n : 0; };
  // Ignore former negative entries: a malformed response used to become an empty array forever.
  // UP identity (/i) is for local feedback only, never part of the on-disk ring.
  const valid = (k, v) => {
    if (k.endsWith('/v')) return (v === 0 || v === 1) && BV.test(k.slice(0, -2));
    return BV.test(k.endsWith('/z2') ? k.slice(0, -3) : k) && Array.isArray(v) &&
      v.length > 0 && v.length <= 30 && v.every(t => typeof t === 'string' && t.trim() && t.length <= 128);
  };
  const mem = new Map(), fresh = new Map(), waiting = [], pending = new Map();
  function cache(key, value) {
    mem.delete(key); mem.set(key, value);
    while (mem.size > MAX) mem.delete(mem.keys().next().value);
  }
  let loaded = null, running = 0, timer = 0, writing = false, legacy = false, ctl = null;

  function load() {
    if (!loaded) loaded = chrome.storage.local.get([LEGACY, HEAD, ...Array.from({length: RING}, (_, i) => pageKey(i))]).then(d => {
      const head = ringIndex(d[HEAD]);
      for (let n = 1; n <= RING; n++) { // Oldest page first, so the newest answers are the last to be forgotten.
        const page = d[pageKey((head + n) % RING)];
        if (page && typeof page === 'object') for (const [k, v] of Object.entries(page)) if (valid(k, v)) cache(k, v);
      }
      const old = d[LEGACY]; // 2.8's single item: its answers move into the pages with the next write.
      if (old && typeof old === 'object') {
        for (const [k, v] of Object.entries(old).slice(-MAX)) if (valid(k, v) && !mem.has(k)) { cache(k, v); fresh.set(k, v); }
        legacy = true; schedule();
      }
    }).catch(() => {});
    return loaded;
  }

  /* ---------- batched writes ---------- */
  // The timer is not pushed back by later answers: a long scroll writes every few seconds, not never.
  function schedule() { if (fresh.size >= FLUSH_AT) flush(); else if (!timer) timer = setTimeout(flush, FLUSH_MS); }
  function remember(key, value) { fresh.set(key, value); schedule(); }
  async function flush() {
    clearTimeout(timer); timer = 0;
    if (writing || (!fresh.size && !legacy)) return;
    writing = true;
    const batch = [...fresh]; fresh.clear();
    let failed = false;
    try {
      let head = ringIndex((await chrome.storage.local.get(HEAD))[HEAD]);
      let page = (await chrome.storage.local.get(pageKey(head)))[pageKey(head)];
      page = page && typeof page === 'object' ? page : {};
      let count = Object.keys(page).length;
      const out = {};
      for (const [k, v] of batch) {
        if (!(k in page) && count >= PER_PAGE) { out[pageKey(head)] = page; head = (head + 1) % RING; page = {}; count = 0; } // The oldest page is reused.
        if (!(k in page)) count++;
        page[k] = v;
      }
      out[pageKey(head)] = page; out[HEAD] = head;
      await chrome.storage.local.set(out);
      if (legacy) { legacy = false; chrome.storage.local.remove(LEGACY).catch(() => {}); }
    } catch (_) {
      failed = true; // Kept for the next write, which the next answer triggers (no retry loop on a full disk).
      if (fresh.size < MAX) for (const [k, v] of batch) if (!fresh.has(k)) fresh.set(k, v);
    } finally { writing = false; if (fresh.size && !failed) schedule(); }
  }
  addEventListener('pagehide', () => { if (fresh.size) flush(); });
  document.addEventListener('visibilitychange', () => { if (document.hidden && fresh.size) flush(); });

  /* ---------- lookups: a few at a time, backing off when B 站 says so ---------- */
  const adaptive = () => globalThis.__BTR_ADAPTIVE__; // Loaded after this file; only needed once a lookup runs.
  const control = () => ctl || (ctl = adaptive()?.create(null, {startLanes: LANES, maxLanes: LANES}) || null);
  async function ask(url, bvid) {
    const r = await fetch(`${url}?bvid=${bvid}`, {credentials: 'include', signal: AbortSignal.timeout?.(TIMEOUT_MS)});
    if (!r.ok) {
      const e = new Error(`HTTP ${r.status}`);
      e.status = r.status; e.wait = adaptive()?.retryAfter(r.headers.get('retry-after')) || 0;
      throw e;
    }
    const j = await r.json();
    if (j?.code !== 0) {
      if (adaptive()?.RISK_CODES.includes(Number(j?.code))) {
        const e = new Error(String(j?.message || j?.code)); e.code = j.code; throw e;
      }
      return null;
    }
    return j.data ?? null;
  }

  const names = list => [...new Set(list.filter(x => typeof x === 'string')
    .map(x => x.trim()).filter(x => x && x.length <= 128))].slice(0, 30);
  function parseTags(data) {
    if (!Array.isArray(data)) return null;
    const tags = names(data.map(t => t?.tag_name));
    return tags.length || !data.length ? tags : null;
  }
  function shape(d) {
    const w = Number(d?.width), h = Number(d?.height);
    if (!(w > 0 && h > 0)) return null;
    return (Number(d.rotate) ? w > h : h > w) ? 1 : 0;
  }
  // B 站 mainland channelConfigMap (/c/game/ and /c/music/), cross-checked with video channelKv.
  // Older uploads: app.bilibili.com/x/v2/region/index children. Snapshot 2026-12-12.
  // Load the packaged [specific, parent] table just once and only for numbered responses.
  let zoneIndex;
  async function zoneNames(view) {
    const modern = Number(view.tid_v2 || view.tidv2);
    const named = names([view.tname_v2, view.tnamev2])[0];
    if (!modern && named) return [named];
    const id = modern || Number(view.tid);
    if (Number.isInteger(id) && id > 0 && (!modern || id >= 1000)) {
      try {
        zoneIndex ||= fetch(chrome.runtime.getURL('src/zones.json')).then(r => r.json());
        const pair = (await zoneIndex)[id];
        if (pair) return pair;
      } catch (_) { zoneIndex = null; }
    }
    // Never substitute an unrelated old category for an unknown modern ID.
    return names([modern ? named : view.tname]);
  }
  async function viewFacts(view, bvid) {
    if (!view || (view.bvid && view.bvid !== bvid)) return {};
    const zones = await zoneNames(view);
    const aid = Number(view.aid), mid = Number(view.owner?.mid), author = String(view.owner?.name || '').trim();
    const identity = Number.isSafeInteger(aid) && aid > 0 && Number.isSafeInteger(mid) && mid > 0
      ? {aid, mid, author} : null;
    return {zones: zones.length ? zones : null, identity, vertical: shape(view.pages?.[0]?.dimension || view.dimension)};
  }

  // The full detail response can be unavailable even when both small endpoints work.
  // Share View across identity and zone reads. Keep tags independent under the same limit.
  const suffix = {tags: '', zones: '/z2', identity: '/i', vertical: '/v'};
  const group = type => type === 'identity' ? 'zones' : type;
  function complete(job, data) {
    for (const [type, value] of Object.entries(data)) {
      const key = job.bvid + suffix[type];
      if (type === 'identity' ? value : valid(key, value)) {
        cache(key, value);
        if (type !== 'identity') remember(key, value);
      }
    }
    pending.delete(job.bvid + suffix[job.type]);
    job.resolve(data);
  }
  async function run(job) {
    const {type, bvid} = job;
    if (type === 'vertical') {
      const pages = await ask(PAGELIST, bvid);
      return {vertical: shape(pages?.[0]?.dimension)};
    }
    if (type === 'tags') return {tags: parseTags(await ask(TAGS, bvid))};
    return viewFacts(await ask(VIEW, bvid), bvid);
  }
  function pump() {
    const c = control();
    if (c?.state() === 'open') { for (const job of waiting.splice(0)) complete(job, {}); return; }
    const lanes = c ? c.plan(LANES).lanes : LANES;
    while (running < lanes && waiting.length) {
      const job = waiting.shift();
      // Queued work can outlive a rule change or an entire feed. One remaining
      // caller (including a menu click) still gets its shared request.
      if (!job.needed.some(fn => !fn || fn())) { complete(job, {}); continue; }
      running++;
      run(job).then(data => {
        // An answer already in flight must not cancel a cooldown from a sibling request.
        if (c && c.state() !== 'open') c.success();
        complete(job, data);
      }, e => {
        if (c && c.state() !== 'open') c.failure(adaptive().classify(e), Date.now(), e.wait);
        complete(job, {});
      }).finally(() => { running--; pump(); });
    }
  }
  async function lookup(type, bvid, options = {}) {
    if (typeof bvid !== 'string' || !BV.test(bvid)) return null;
    await load();
    if (options.needed && !options.needed()) return null;
    const key = bvid + suffix[type], slot = group(type), shared = bvid + suffix[slot];
    if (!options.refresh && mem.has(key)) { const value = mem.get(key); cache(key, value); return value; }
    // The category response usually includes dimensions. Give a zone
    // lookup issued in the same turn first refusal, even if shape came first.
    if (type === 'vertical' && !options.refresh) {
      await Promise.resolve();
      const view = pending.get(bvid + suffix.zones);
      if (view) {
        const value = (await view.promise).vertical;
        if (value != null) return value;
      }
      if (mem.has(key)) return mem.get(key);
    }
    let job = pending.get(shared);
    if (!job) {
      job = {bvid, type: slot, needed: [], priority: 0};
      job.promise = new Promise(resolve => { job.resolve = resolve; });
      pending.set(shared, job);
      if (!waiting.length) Promise.resolve().then(pump);
      waiting.push(job);
    }
    if (!job.needed.includes(options.needed)) job.needed.push(options.needed);
    const priority = options.interactive ? 2 : options.visible ? 1 : 0;
    if (priority > job.priority) {
      job.priority = priority;
      const i = waiting.indexOf(job), at = waiting.findIndex(other => other.priority < priority);
      if (at >= 0 && i > at) waiting.splice(at, 0, ...waiting.splice(i, 1));
    }
    return (await job.promise)[type] ?? null;
  }
  const get = (bvid, options) => lookup('tags', bvid, options);
  const zones = (bvid, options) => lookup('zones', bvid, options);
  const identity = (bvid, options) => lookup('identity', bvid, options);
  const vertical = (bvid, options) => lookup('vertical', bvid, options).then(v => v == null ? null : v === 1);
  const all = fn => (bvids, options) => Promise.all(bvids.map(b => fn(b, options).then(v => [b, v]))).then(Object.fromEntries);
  const many = all(get), zonesMany = all(zones), verticals = all(vertical);
  const retryAfter = () => control()?.remaining() || 0;
  globalThis.__BTR_TAGS__ = {get, many, zones, zonesMany, identity, vertical, verticals, retryAfter, flush};
})();
