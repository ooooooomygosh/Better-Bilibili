/* BiliThrottle video facts — isolated world. The feed API carries neither tags nor the picture's shape, so
 * 按标签屏蔽 and 隐藏竖屏视频 look them up per video with B 站's own public endpoints, only while such a
 * rule exists, a few at a time, and remember the answers locally (bounded) so a video is never asked about twice.
 *
 * The cache is a ring of small pages in chrome.storage.local. New answers are collected for a few seconds and
 * written together into the newest page only; when that page is full the oldest one is reused. (2.8 rewrote
 * one item holding every answer after each lookup.)
 */
(function () {
  'use strict';
  if (globalThis.__BTR_TAGS__) return;
  const TAGS = 'https://api.bilibili.com/x/tag/archive/tags', PAGELIST = 'https://api.bilibili.com/x/player/pagelist';
  const LEGACY = 'flowTagCache', HEAD = 'flowFactsHead', RING = 16, PER_PAGE = 250, MAX = RING * PER_PAGE;
  const LANES = 3, TIMEOUT_MS = 8000, FLUSH_MS = 4000, FLUSH_AT = 80;
  const BV = /^BV[0-9A-Za-z]{10}$/;
  const pageKey = i => `flowFacts:${i}`;
  const ringIndex = v => { const n = Math.trunc(Number(v)); return n >= 0 && n < RING ? n : 0; };
  // Keys: "BV…" → tags (array), "BV…/v" → 1 for a portrait video, 0 otherwise.
  const valid = (k, v) => k.endsWith('/v') ? (v === 0 || v === 1) && BV.test(k.slice(0, -2)) : Array.isArray(v) && BV.test(k);
  const mem = new Map(), fresh = new Map(), waiting = [];
  let loaded = null, running = 0, timer = 0, writing = false, legacy = false, ctl = null;

  function load() {
    if (!loaded) loaded = chrome.storage.local.get([LEGACY, HEAD, ...Array.from({length: RING}, (_, i) => pageKey(i))]).then(d => {
      const head = ringIndex(d[HEAD]);
      for (let n = 1; n <= RING; n++) { // Oldest page first, so the newest answers are the last to be forgotten.
        const page = d[pageKey((head + n) % RING)];
        if (page && typeof page === 'object') for (const [k, v] of Object.entries(page)) if (valid(k, v) && !mem.has(k)) mem.set(k, Promise.resolve(v));
      }
      const old = d[LEGACY]; // 2.8's single item: its answers move into the pages with the next write.
      if (old && typeof old === 'object') {
        for (const [k, v] of Object.entries(old).slice(-MAX)) if (valid(k, v) && !mem.has(k)) { mem.set(k, Promise.resolve(v)); fresh.set(k, v); }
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
  async function ask(job) {
    const r = await fetch(`${job.url}?bvid=${job.bvid}`, {credentials: 'include', signal: AbortSignal.timeout?.(TIMEOUT_MS)}); // A hung request cannot hold a lane forever.
    if (!r.ok) { const e = new Error(`HTTP ${r.status}`); e.status = r.status; e.wait = adaptive()?.retryAfter(r.headers.get('retry-after')) || 0; throw e; }
    const j = await r.json();
    if (j?.code !== 0) {
      if (adaptive()?.RISK_CODES.includes(Number(j?.code))) { const e = new Error(String(j?.message || j?.code)); e.code = j.code; throw e; }
      return null; // The video is gone or hidden: no answer, but nothing to slow down for.
    }
    return job.parse(j.data);
  }
  function pump() {
    const c = control();
    // Risk control (or a run of failures): stop asking until the cooldown is over. Cards are kept meanwhile.
    if (c && c.state() === 'open') { for (const job of waiting.splice(0)) { mem.delete(job.key); job.resolve(null); } return; }
    const lanes = c ? c.plan(LANES).lanes : LANES;
    while (running < lanes && waiting.length) {
      const job = waiting.shift(); running++;
      ask(job).then(v => {
        c?.success();
        if (v == null) mem.delete(job.key); else remember(job.key, v); // A failure is asked again next time, not cached.
        job.resolve(v);
      }, e => { c?.failure(adaptive().classify(e), Date.now(), e.wait); mem.delete(job.key); job.resolve(null); }).finally(() => { running--; pump(); });
    }
  }
  async function lookup(key, bvid, url, parse) {
    if (!BV.test(String(bvid))) return null;
    await load();
    if (mem.has(key)) { const p = mem.get(key); mem.delete(key); mem.set(key, p); return p; } // Most recently used last.
    const p = new Promise(resolve => waiting.push({key, bvid, url, parse, resolve}));
    mem.set(key, p);
    while (mem.size > MAX) mem.delete(mem.keys().next().value);
    pump();
    return p;
  }
  const parseTags = data => Array.isArray(data) ? data.map(t => String(t?.tag_name || '').trim()).filter(Boolean).slice(0, 30) : null;
  function parseShape(data) {
    const d = Array.isArray(data) ? data[0]?.dimension : null;
    if (!d) return null;
    const w = Number(d.width), h = Number(d.height);
    return w > 0 && h > 0 && (d.rotate ? w > h : h > w) ? 1 : 0; // rotate: the stored frame lies on its side.
  }

  /** Tags of a video, or null when they could not be read (the card is then kept, never guessed). */
  const get = bvid => lookup(String(bvid), bvid, TAGS, parseTags);
  /** true for a portrait (竖屏) video, false for a landscape one, null when unknown. */
  const vertical = bvid => lookup(`${bvid}/v`, bvid, PAGELIST, parseShape).then(v => v == null ? null : v === 1);
  const all = fn => bvids => Promise.all(bvids.map(b => fn(b).then(v => [b, v]))).then(Object.fromEntries);
  /** The same for many videos at once (resolves when all are known or failed). */
  const many = all(get), verticals = all(vertical);
  globalThis.__BTR_TAGS__ = {get, many, vertical, verticals, flush};
})();
