/* BiliThrottle 空降助手 — skips sponsor / self-promo / intro … segments on B 站 video pages,
 * draws them on the progress bar, offers undo, and lets you submit new segments.
 *
 * Behaviour, categories, server API and privacy model are taken from BilibiliSponsorBlock
 * (https://github.com/hanydd/BilibiliSponsorBlock), Copyright (C) hanydd and BilibiliSponsorBlock
 * contributors, a port of SponsorBlock (https://github.com/ajayyy/SponsorBlock), Copyright (C)
 * Ajay Ramachandran and contributors. Ported from their src/content/{skipScheduler,skipNotification,
 * previewBarManager,segmentSubmission}.ts and rewritten as a plain isolated-world script styled
 * with BiliThrottle's UI kit.
 *
 * Privacy: lookups send only a 4-char sha256 prefix of the BV id (k-anonymity), never cookies.
 * The anonymous submitter id is created only when you first submit, kept in chrome.storage.local
 * (not synced), and sent only with submissions.
 *
 * Licensed under the GNU General Public License v3.0 or later; see LICENSE and THIRD_PARTY_NOTICES.md.
 */
(function () {
  'use strict';
  const sb = globalThis.__BTR_SB_CORE__, ui = globalThis.__BTR_UI__;
  if (!sb || !ui || window.top !== window || globalThis.__BTR_SB__) return;
  globalThis.__BTR_SB__ = true;
  const VERSION = chrome.runtime.getManifest().version;
  let s = sb.settings({}), route = '', bvid = null, cid = null, raw = null, segs = [], done = new Set();
  let video = null, timer = 0, mutedBy = null, poiShown = false, toastSeg = null, draft = null;
  let loading = null, cached = null, toastTimer = 0, initialized = false;
  let host = null, rootEl = null, toastEl = null, bar = null, stopTheme = null;

  const CSS = `
:host{all:initial}
${ui.scoped('.root')}
*{box-sizing:border-box;margin:0}
.root{position:absolute;right:16px;bottom:72px;z-index:80;display:flex;flex-direction:column;align-items:flex-end;gap:8px;pointer-events:none;
  font:13px/1.45 var(--btr-font);color:var(--btr-text1)}
.toast{pointer-events:auto;display:flex;align-items:center;gap:10px;max-width:360px;padding:9px 10px 9px 14px;border-radius:12px;background:var(--btr-bg-float);
  box-shadow:var(--btr-shadow);backdrop-filter:blur(14px);-webkit-backdrop-filter:blur(14px);border:1px solid var(--btr-line)}
.dot{width:10px;height:10px;border-radius:3px;flex:none;box-shadow:0 0 0 1px rgba(0,0,0,.15) inset,0 0 0 1px var(--btr-line)}
.msg{flex:1;min-width:0}.msg b{font-weight:600}.msg small{display:block;color:var(--btr-text3);font-size:12px}
button{font:inherit;font-size:12px;border:0;border-radius:999px;padding:5px 12px;cursor:pointer;background:var(--btr-soft);color:var(--btr-text1);
  transition:background var(--btr-fast) var(--btr-ease),transform var(--btr-fast) var(--btr-ease)}
button:hover{background:var(--btr-soft2)}button:active{transform:scale(.96)}
button.primary{background:var(--btr-brand);color:white}button.primary:hover{background:var(--btr-brand-hover)}
button:focus-visible{outline:2px solid var(--btr-brand-ring);outline-offset:2px}
.x{background:transparent;color:var(--btr-text3);padding:4px 6px}
.timer{position:absolute;left:0;bottom:0;height:2px;background:var(--btr-brand);border-radius:2px;transform-origin:left}
.toast{position:relative;overflow:hidden}
.toast.compact{padding:5px 8px;gap:6px}.toast.compact small{display:none}
.toast.faded:not(:hover):not(:focus-within){opacity:.65}
.card{pointer-events:auto;width:300px;padding:12px 14px;border-radius:14px;background:var(--btr-bg-float);box-shadow:var(--btr-shadow);border:1px solid var(--btr-line);
  backdrop-filter:blur(14px);-webkit-backdrop-filter:blur(14px)}
.card h4{font-size:13px;margin-bottom:6px}.card p{color:var(--btr-text2);font-size:12px}
.cats{display:flex;flex-wrap:wrap;gap:6px;margin:10px 0}
.cats button{display:flex;align-items:center;gap:6px}.cats button[aria-pressed=true]{background:var(--btr-brand-soft);color:var(--btr-brand);box-shadow:0 0 0 1px var(--btr-brand-ring) inset}
.acts{display:flex;justify-content:flex-end;gap:6px}
.err{color:var(--btr-danger)!important}`;

  /* ---------- UI ---------- */
  function playerBox() { return video?.closest('.bpx-player-video-area, .bpx-player-primary-area, .bpx-player-container') || video?.parentElement || null; }
  function ensureHost() {
    const box = playerBox(); if (!box) return false;
    if (host?.isConnected && host.parentElement === box) return true;
    host?.remove();
    stopTheme?.();
    host = document.createElement('div'); host.id = 'btr-sb'; host.dataset.btrFlowOwned = '';
    const shadow = host.attachShadow({mode: 'open'});
    const st = document.createElement('style'); st.textContent = CSS; shadow.append(st);
    rootEl = document.createElement('div'); rootEl.className = 'root'; shadow.append(rootEl);
    if (getComputedStyle(box).position === 'static') box.style.position = 'relative';
    box.append(host);
    stopTheme = ui.onTheme(dark => rootEl.classList.toggle('dark', dark));
    return true;
  }
  const h = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
  function hideToast() {
    clearTimeout(toastTimer);
    const t = toastEl;
    toastEl = toastSeg = null;
    if (t) { t.inert = true; ui.fadeOut(t, ui.MOTION.fast); }
  }
  function styleToast() {
    if (!toastEl) return;
    const applies = scope => scope === 'all' || (scope === 'handled' && toastEl.dataset.kind === 'undo');
    toastEl.classList.toggle('compact', applies(s.sbToastCompact));
    toastEl.classList.toggle('faded', applies(s.sbToastFade));
  }
  function toast(seg, title, sub, actions, seconds) {
    if (!ensureHost()) return;
    hideToast();
    const t = h('div', 'toast'); t.setAttribute('role', 'status'); t.dataset.kind = actions[0]?.kind || '';
    const dot = h('i', 'dot'); dot.style.background = sb.BY_NAME[seg.category]?.color || 'var(--btr-brand)';
    const m = h('div', 'msg'); m.append(h('b', null, title)); if (sub) m.append(h('small', null, sub));
    t.append(dot, m);
    for (const a of actions) { const b = h('button', a.primary ? 'primary' : '', a.label); b.dataset.act = a.kind; b.onclick = e => { e.stopPropagation(); a.fn(); }; t.append(b); }
    const x = h('button', 'x', '✕'); x.setAttribute('aria-label', '关闭'); x.onclick = e => { e.stopPropagation(); if (toastSeg) done.add(toastSeg.UUID); hideToast(); }; t.append(x);
    if (seconds) {
      const bar = h('i', 'timer'); bar.style.width = '100%'; t.append(bar);
      const anim = ui.animate(bar, [{transform: 'scaleX(1)'}, {transform: 'scaleX(0)'}], {duration: seconds * 1000, easing: 'linear', fill: 'forwards'});
      // Hovering holds the toast (and its timer bar); leaving gives it the full time again.
      const expire = () => { if (toastEl === t) hideToast(); };
      toastTimer = setTimeout(expire, seconds * 1000);
      t.addEventListener('pointerenter', () => { if (toastEl === t) { clearTimeout(toastTimer); anim?.pause(); } });
      t.addEventListener('pointerleave', () => {
        if (toastEl !== t) return;
        clearTimeout(toastTimer);
        if (anim) { anim.currentTime = 0; anim.play(); }
        toastTimer = setTimeout(expire, seconds * 1000);
      });
    }
    rootEl.append(t); toastEl = t; toastSeg = seg;
    styleToast();
    ui.animate(t, [{transform: 'translateY(6px) scale(.98)'}, {transform: 'none'}], {duration: ui.MOTION.mid});
  }
  const label = seg => sb.BY_NAME[seg.category]?.label || seg.category;
  const range = seg => `${sb.fmt(seg.start)} – ${sb.fmt(seg.end)}`;

  /* ---------- progress-bar markers ---------- */
  // Markers are laid out against the player's own timeline, not the media: for 充电 / 会员 trial clips the <video> is only a
  // few minutes long while the progress bar spans the whole video (same fix as upstream commit 7305fda).
  function timelineDuration() {
    const txt = document.querySelector('.bpx-player-ctrl-time-duration')?.textContent?.trim() || '';
    const parts = /^\d+(:\d{1,2}){1,2}$/.test(txt) ? txt.split(':').map(Number) : null;
    const shown = parts ? parts.reduce((a, n) => a * 60 + n, 0) : NaN;
    const media = video.duration;
    return Number.isFinite(shown) && shown > 0 && !(Number.isFinite(media) && Math.abs(shown - media) <= 2) ? shown : media;
  }
  function drawBar() {
    bar?.remove(); bar = null;
    if (!s.sbEnabled || !s.sbShowBar || !segs.length || !video) return;
    const d = timelineDuration(); if (!Number.isFinite(d) || d <= 0) return;
    const track = document.querySelector('.bpx-player-progress-schedule') || document.querySelector('.bpx-player-progress');
    if (!track) return;
    if (getComputedStyle(track).position === 'static') track.style.position = 'relative';
    bar = document.createElement('div'); bar.id = 'btr-sb-bar'; bar.dataset.btrFlowOwned = '';
    bar.style.cssText = 'position:absolute;inset:0;pointer-events:none;z-index:3';
    for (const g of segs) {
      if (g.start >= d) continue; // past the end of what this player shows (e.g. a trial clip): nothing to mark
      const m = document.createElement('div'), poi = g.actionType === 'poi';
      const l = Math.min(100, g.start / d * 100), w = poi ? 0 : Math.max(.25, (Math.min(g.end, d) - g.start) / d * 100);
      m.className = 'btr-sb-seg'; m.dataset.category = g.category; m.title = `${label(g)} ${range(g)}`;
      m.style.cssText = `position:absolute;top:0;bottom:0;left:${l}%;${poi ? 'width:4px;margin-left:-2px;border-radius:2px' : `width:${w}%`};background:${sb.BY_NAME[g.category].color};opacity:${g.option === 'show' ? .45 : .8}`;
      bar.append(m);
    }
    track.append(bar);
  }

  /* ---------- skipping ---------- */
  function skip(seg) {
    const from = video.currentTime, to = Math.min(sb.skipTarget(segs, seg, done), video.duration || Infinity);
    for (const g of segs) if (g.start <= to && g.end <= to + .05 && g.end > from && g.actionType === 'skip') done.add(g.UUID);
    done.add(seg.UUID);
    video.currentTime = to;
    toast(seg, `已跳过「${label(seg)}」`, range(seg), [{label: '撤销', kind: 'undo', fn: () => { video.currentTime = seg.start; hideToast(); }}], s.sbToastSeconds);
  }
  function tick() {
    if (!video || !s.sbEnabled || !segs.length) return;
    const t = video.currentTime;
    const r = sb.decide(segs, t, done);
    const shouldMute = r.type === 'mute';
    if (r.type === 'skip') skip(r.seg);
    else if (r.type === 'prompt' && toastSeg !== r.seg) toast(r.seg, `「${label(r.seg)}」`, `${range(r.seg)} · 按 Enter 跳过`, [{label: '跳过', kind: 'skip', primary: true, fn: () => skip(r.seg)}], 0);
    else if (r.type !== 'prompt' && toastEl?.dataset.kind === 'skip') hideToast();
    if (shouldMute && !mutedBy) { mutedBy = r.seg; if (!video.muted) video.muted = true; else mutedBy = 'already'; }
    else if (!shouldMute && mutedBy) { if (mutedBy !== 'already') video.muted = false; mutedBy = null; }
    const poi = segs.find(g => g.actionType === 'poi');
    if (poi && !poiShown && t < poi.start - 1 && !toastEl) {
      poiShown = true;
      toast(poi, `精彩时刻在 ${sb.fmt(poi.start)}`, '空降助手', [{label: '跳过去', kind: 'poi', primary: true, fn: () => { video.currentTime = poi.start; hideToast(); }}], 8);
    }
  }

  /* ---------- data ---------- */
  async function getPages(id, signal) {
    try {
      const r = await fetch(`https://api.bilibili.com/x/player/pagelist?bvid=${id}`, {credentials: 'omit', signal: sb.timedSignal(signal, 8000)});
      if (!r.ok) return null;
      const j = await r.json();
      return j?.code === 0 && Array.isArray(j.data) ? j.data : null;
    } catch (_) { return null; }
  }
  function clearDraft() {
    draft = null;
    rootEl?.querySelector('.card')?.remove();
  }
  async function load(id, part) {
    loading?.abort();
    loading = null;
    releaseMute();
    bvid = id; cid = null; raw = null; segs = []; done = new Set(); poiShown = false;
    hideToast();
    clearDraft();
    document.documentElement.dataset.btrSbSegments = '0';
    drawBar();
    if (!id) return;
    const controller = new AbortController(), {signal} = controller;
    loading = controller;
    if (cached?.id !== id || Date.now() >= cached.until) {
      const [pages, segments] = await Promise.all([
        getPages(id, signal),
        sb.hashPrefix(id).then(px => sb.request(`/api/skipSegments/${px}`, {signal}))
          .then(r => r.status === 200 ? r.json() : r.status === 404 ? [] : null).catch(() => null)
      ]);
      if (signal.aborted) return;
      cached = {id, pages, segments, until: Date.now() + (pages && segments ? 120000 : 0)};
    }
    cid = cached.pages?.[part - 1]?.cid ?? null;
    raw = cached.segments;
    refilter();
  }
  // A mute segment muted the video; give the sound back whenever the segment list is rebuilt or cleared.
  function releaseMute() { if (mutedBy && mutedBy !== 'already' && video) video.muted = false; mutedBy = null; }
  function refilter() {
    releaseMute();
    segs = s.sbEnabled ? sb.pickSegments(raw, bvid, cid, s) : [];
    document.documentElement.dataset.btrSbSegments = String(segs.length);
    drawBar(); tick();
  }

  /* ---------- submission (key ";" marks start, then end) ---------- */
  function openDraft() {
    if (!ensureHost()) return;
    rootEl.querySelector('.card')?.remove();
    const c = h('div', 'card'); c.setAttribute('role', 'dialog'); c.setAttribute('aria-label', '提交空降片段');
    const title = h('h4', null, '提交空降片段'), info = h('p'), cats = h('div', 'cats'), acts = h('div', 'acts');
    const paint = () => { info.textContent = draft.end == null ? `开始 ${sb.fmt(draft.start)}，播放到结束处再按 ; 键（精彩时刻只需开始时间）` : `${sb.fmt(draft.start)} – ${sb.fmt(draft.end)}`; info.className = '';
      for (const b of cats.children) b.setAttribute('aria-pressed', String(b.dataset.c === draft.category)); };
    for (const k of sb.CATEGORIES) { const b = h('button'); b.dataset.c = k.name; const d = h('i', 'dot'); d.style.background = k.color; b.append(d, k.label); b.onclick = () => { draft.category = k.name; paint(); }; cats.append(b); }
    const cancel = h('button', '', '取消'), send = h('button', 'primary', '提交');
    cancel.onclick = () => { draft = null; c.inert = true; ui.fadeOut(c, ui.MOTION.fast); };
    send.onclick = async () => {
      const current = draft, id = bvid, active = loading, part = sb.parsePage(location.href);
      if (!current?.category) { info.textContent = '先选一个分类'; info.className = 'err'; return; }
      if (current.category !== 'poi_highlight' && (current.end == null || current.end - current.start < .5)) {
        info.textContent = '片段太短，或还没标记结束'; info.className = 'err'; return;
      }
      send.disabled = true; info.textContent = '正在提交…';
      const {start, end, category} = current, duration = video?.duration;
      const stillCurrent = () => active === loading && current === draft && active && !active.signal.aborted;
      try {
        const targetCid = cid ?? (await getPages(id, active?.signal))?.[part - 1]?.cid;
        if (!stillCurrent()) return;
        if (targetCid == null) throw new Error('没拿到这个视频的分 P 信息，请重试');
        let {sbUserID} = await chrome.storage.local.get('sbUserID');
        if (!sbUserID) { sbUserID = sb.newUserId(); await chrome.storage.local.set({sbUserID}); }
        if (!stillCurrent()) return;
        const body = sb.submission({bvid: id, cid: targetCid, userID: sbUserID, duration, start, end, category, version: VERSION});
        const r = await sb.request('/api/skipSegments', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body)});
        if (!r.ok) throw new Error(`${r.status} ${(await r.text()).slice(0, 80)}`);
        if (!stillCurrent()) return;
        cached = null;
        load(id, part);
        ui.toast({text: '空降片段已提交', kind: 'ok', timeout: 2500});
      } catch (e) {
        if (stillCurrent()) { info.textContent = `提交失败：${e.message}`; info.className = 'err'; send.disabled = false; }
      }
    };
    acts.append(cancel, send); c.append(title, info, cats, acts); rootEl.append(c); paint();
    ui.animate(c, [{opacity: 0, transform: 'translateY(6px)'}, {opacity: 1, transform: 'none'}], {duration: ui.MOTION.mid});
    draft.repaint = paint;
  }
  function onKey(e) {
    if (!video || !s.sbEnabled || e.ctrlKey || e.metaKey || e.altKey || e.isComposing) return;
    // B 站's comment box is a shadow-DOM component, so look at the real target, not the retargeted host.
    const tg = e.composedPath?.()[0] || e.target; if (tg && (tg.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(tg.tagName))) return;
    if (e.key === 'Enter' && toastEl?.dataset.kind === 'skip' && toastSeg) { e.preventDefault(); e.stopPropagation(); skip(toastSeg); }
    else if (e.key === ';' && bvid) {
      e.preventDefault();
      if (!draft) { draft = {start: video.currentTime, end: null, category: null}; openDraft(); }
      else if (draft.end == null) { draft.end = Math.max(draft.start, video.currentTime); draft.repaint?.(); }
    }
  }

  /* ---------- wiring ---------- */
  function attach(v) {
    if (v === video) return;
    if (video) {
      video.removeEventListener('seeked', tick);
      video.removeEventListener('durationchange', drawBar);
      video.removeEventListener('loadedmetadata', drawBar);
    }
    releaseMute();
    hideToast();
    clearDraft();
    host?.remove();
    stopTheme?.();
    stopTheme = null;
    host = rootEl = null;
    video = v;
    if (!v) return;
    v.addEventListener('seeked', tick); v.addEventListener('durationchange', drawBar); v.addEventListener('loadedmetadata', drawBar);
    drawBar();
  }
  function poll() {
    if (!video?.isConnected) {
      attach(document.querySelector('.bpx-player-video-wrap video, .bpx-player-video-area video, .bpx-player-container video')
        || document.querySelector('video'));
    }
    if (bar && !bar.isConnected) drawBar(); else if (!bar && segs.length && s.sbShowBar) drawBar();
    if (video && !video.paused) tick();
  }
  function syncRoute() {
    if (!initialized) return;
    const path = globalThis.__BTR_BILIBILI_SITE__?.withoutLanguage(location.pathname) || location.pathname;
    const id = s.sbEnabled && /^\/(?:video|list|medialist)\//.test(path) ? sb.parseBvid(location.href) : null;
    const part = sb.parsePage(location.href);
    const next = id ? `${id}:${part}` : '';
    if (next === route) return;
    route = next;
    load(id, part);
    if (id) {
      poll();
      if (!timer) timer = setInterval(poll, 120);
    } else {
      clearInterval(timer);
      timer = 0;
      attach(null);
    }
  }
  if (window.navigation) navigation.addEventListener('currententrychange', syncRoute);
  else window.addEventListener('popstate', syncRoute);
  chrome.storage.sync.get(sb.defaults).then(v => { s = sb.settings(v); initialized = true; syncRoute(); }).catch(() => {});
  chrome.storage.onChanged.addListener((ch, area) => {
    if (area !== 'sync' || !Object.keys(ch).some(k => k in sb.defaults)) return;
    const previous = route;
    s = sb.settings({...s, ...Object.fromEntries(Object.keys(sb.defaults).filter(key => ch[key]).map(key => [key, ch[key].newValue]))});
    syncRoute();
    if (route && route === previous) { refilter(); styleToast(); }
  });
  document.addEventListener('keydown', onKey, true);
})();
