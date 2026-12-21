/* BiliThrottle 空降助手 — skips sponsor / self-promo / intro … segments on B 站 video pages,
 * draws them on the progress bar, offers undo, and lets you mark segments yourself.
 *
 * Behaviour, categories, server API and privacy model are taken from BilibiliSponsorBlock
 * (https://github.com/hanydd/BilibiliSponsorBlock), Copyright (C) hanydd and BilibiliSponsorBlock
 * contributors, a port of SponsorBlock (https://github.com/ajayyy/SponsorBlock), Copyright (C)
 * Ajay Ramachandran and contributors. Ported from their src/content/{skipScheduler,skipNotification,
 * previewBarManager,segmentSubmission}.ts and rewritten as a plain isolated-world script styled
 * with BiliThrottle's UI kit.
 * Licensed under the GNU General Public License v3.0 or later; see LICENSE and THIRD_PARTY_NOTICES.md.
 *
 * Segments come from five sources, merged by sb-core.js: your own marks (kept on this machine), community
 * servers, uploader chapters, the optional AI detector and danmaku pointers. No server is needed.
 *
 * Privacy: server lookups send only a 4-char sha256 prefix of the BV id (k-anonymity), never cookies.
 * Chapters and danmaku are read from Bilibili itself, without cookies. Your marks stay in chrome.storage.local
 * and are sent to a community server only if you switch that on; the anonymous submitter id is created on the
 * first submission, kept in chrome.storage.local (not synced), and sent only with submissions.
 */
(function () {
  'use strict';
  const sb = globalThis.__BTR_SB_CORE__, src = globalThis.__BTR_SB_SOURCES__, ui = globalThis.__BTR_UI__;
  if (!sb || !src || !ui || window.top !== window || globalThis.__BTR_SB__) return;
  const VERSION = chrome.runtime.getManifest().version;
  let s = sb.settings({}), route = '', bvid = null, cid = null, part = 1, duration = 0, segs = [], done = new Set();
  let lists = {local: [], server: null, chapter: [], ai: [], danmaku: []}, pointers = null, localMap = {}, health = {};
  let video = null, wired = null, house = 0, wake = 0, mutedBy = null, poiShown = false, toastSeg = null, draft = null;
  let loading = null, visit = {}, toastTimer = 0, initialized = false, fetched = '';
  // One toast on screen across the extension (ui.claimToast): the prompt holds the slot while it is up; another toast
  // (a 倍速 hint) takes it over, and the prompt steps back for YIELD_MS (Enter still skips meanwhile), then returns.
  const YIELD_MS = 1600;
  let releaseSlot = null, yieldedAt = -1e9, yieldedSeg = null;
  let host = null, rootEl = null, toastEl = null, bar = null, stopTheme = null;
  // Per-page caches: switching parts or toggling a setting does not ask again.
  let pagesCache = null;
  const serverCache = new Map(), chapterCache = new Map(), danmakuCache = new Map(), aiAnswers = new Map(), aiBusy = new Set(), aiFailed = new Set();
  const remember = (map, k, v) => { map.set(k, v); if (map.size > 24) map.delete(map.keys().next().value); };
  // When Bilibili rate-limits chapters or danmaku, that source rests for half an hour (shared across tabs through
  // chrome.storage.local); any other failure is not retried for the same part on this page.
  const REST_KEY = 'sbSourceRest', REST_MS = 30 * 60e3, gaveUp = new Set();
  let rest = {};
  const resting = name => rest[name] > Date.now();
  function failed(name, partCid, answer) {
    gaveUp.add(`${name}:${partCid}`);
    if (answer === src.LIMITED) { rest = {...rest, [name]: Date.now() + REST_MS}; chrome.storage.local.set({[REST_KEY]: rest}).catch(() => {}); }
  }

  const CSS = `
:host{all:initial}
${ui.scoped('.root')}
*{box-sizing:border-box;margin:0}
.root{position:absolute;right:16px;bottom:72px;z-index:80;display:flex;flex-direction:column;align-items:flex-end;gap:8px;pointer-events:none;
  font:13px/1.45 var(--btr-font);color:var(--btr-text1);transform:translateY(calc(-1 * var(--lift, 0px)));transition:transform var(--btr-mid,.2s) var(--btr-ease,ease)}
.toast{pointer-events:auto;display:flex;align-items:center;gap:10px;max-width:360px;padding:9px 10px 9px 14px;border-radius:12px;background:var(--btr-bg-float);
  box-shadow:var(--btr-shadow);backdrop-filter:blur(14px);-webkit-backdrop-filter:blur(14px);border:1px solid var(--btr-line)}
.dot{width:10px;height:10px;border-radius:3px;flex:none;box-shadow:0 0 0 1px rgba(0,0,0,.15) inset,0 0 0 1px var(--btr-line)}
.msg{flex:1;min-width:0}.msg b{font-weight:600;text-spacing-trim:trim-start}.msg small{display:block;color:var(--btr-text3);font-size:12px;text-wrap:pretty}
/* The colour dot sits on the title's line, whatever the line under it wraps to. The line under it breaks only between
   its parts (a time range, the source), each moving to the next line whole; a part too long for a line ends in an
   ellipsis. The key hint (按 Enter 跳过) is a line of its own, so no separator is ever left at a line's end. A title that
   opens with 「 starts on the same edge as the line under it (the bracket's blank half trimmed). */
.toast>.msg{display:grid;grid-template-columns:10px minmax(0,1fr);column-gap:10px;align-items:center}
.toast>.msg>small{grid-column:2}
.toast.compact>.msg{column-gap:6px}
.msg small .k{display:inline-block;max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;vertical-align:top}
.msg small .k.key{display:block}
button{font:inherit;font-size:12px;border:0;border-radius:999px;padding:5px 12px;cursor:pointer;background:var(--btr-soft);color:var(--btr-text1);
  transition:background var(--btr-fast) var(--btr-ease),transform var(--btr-fast) var(--btr-ease)}
button:hover{background:var(--btr-soft2)}button:active{transform:scale(.96)}button:disabled{opacity:.55;cursor:default}
button.primary{background:var(--btr-brand-fill,var(--btr-brand));color:var(--btr-on-brand,white)}button.primary:hover{background:var(--btr-brand-fill-hover,var(--btr-brand-hover))}
button:focus-visible,input:focus-visible{outline:2px solid var(--btr-brand-ring);outline-offset:2px}
.x{background:transparent;color:var(--btr-text3);padding:4px 6px}
.timer{position:absolute;left:0;bottom:0;height:2px;background:var(--btr-brand);border-radius:2px;transform-origin:left}
.toast{position:relative;overflow:hidden}
.toast.compact{padding:5px 8px;gap:6px}.toast.compact small{display:none}
.toast.faded:not(:hover):not(:focus-within){opacity:.65}
.card{pointer-events:auto;width:308px;padding:12px 14px;border-radius:14px;background:var(--btr-bg-float);box-shadow:var(--btr-shadow);border:1px solid var(--btr-line);
  backdrop-filter:blur(14px);-webkit-backdrop-filter:blur(14px)}
.card h4{font-size:13px;margin-bottom:6px}.card p{color:var(--btr-text2);font-size:12px}
.times{display:flex;align-items:center;gap:6px;margin-top:8px;color:var(--btr-text2);font-size:12px}
.times input{width:66px;font:inherit;font-size:12px;padding:4px 7px;border-radius:8px;border:1px solid var(--btr-line2);background:var(--btr-bg);color:var(--btr-text1)}
.cats{display:flex;flex-wrap:wrap;gap:6px;margin:10px 0}
.cats button{display:flex;align-items:center;gap:6px}.cats button[aria-pressed=true]{background:var(--btr-brand-soft);color:var(--btr-brand-text,var(--btr-brand));box-shadow:0 0 0 1px var(--btr-brand-ring) inset}
.acts{display:flex;justify-content:flex-end;gap:6px}
.mine{list-style:none;margin:0 0 10px;padding:8px 0 0;border-top:1px solid var(--btr-line);display:flex;flex-direction:column;gap:4px;max-height:112px;overflow:auto}
.mine li{display:flex;align-items:center;gap:6px;font-size:12px;color:var(--btr-text2)}.mine span{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.mine button{padding:2px 9px}
.err{color:var(--btr-danger)!important}
/* 场记: the prompt is the player's one toast (T4-dark, as ui-kit's player toasts, in light and dark alike): ink on
   dark glass, a small mark instead of the category colour, the action in quiet white, the Enter key on the button
   itself instead of a second 跳过 in words. Only the toast is dark: the marking card (.card) is paper glass, its
   buttons the kit's own, and its category picker keeps the category colours (it is where they are chosen). */
.root.slate .toast{padding:8px 8px 8px 14px;border-radius:var(--btr-r-md);border:var(--btr-g-border);background:var(--btr-g4-dark-tint);
  -webkit-backdrop-filter:var(--btr-g4-dark-filter);backdrop-filter:var(--btr-g4-dark-filter);box-shadow:var(--btr-g-edge-dark),var(--btr-g-shadow-2);color:var(--btr-g-ink-on-dark);
  font:13px/20px var(--btr-font);font-variant-numeric:tabular-nums}
.root.slate .toast>.msg{grid-template-columns:6px minmax(0,1fr)}
.root.slate .toast .dot{width:6px;height:6px;border-radius:50%;background:currentColor!important;box-shadow:none;opacity:.72}
.root.slate .toast .msg b{font-weight:500}
.root.slate .toast .msg small{color:rgba(255,255,255,.64)}
.root.slate .toast button{background:rgba(255,255,255,.12);color:inherit;font-size:13px}
.root.slate .toast button:hover{background:rgba(255,255,255,.2)}
.root.slate .toast button.primary{display:inline-flex;align-items:center;gap:6px;background:rgba(255,255,255,.16);color:var(--btr-g-ink-on-dark)}
.root.slate .toast button.primary:hover{background:rgba(255,255,255,.24)}
.root.slate .toast button:focus-visible{outline:2px solid rgba(255,255,255,.8)}
.root.slate .kc{padding:0 4px;border-radius:4px;box-shadow:inset 0 0 0 1px rgba(255,255,255,.4);font:500 11px/16px var(--btr-mono,ui-monospace,monospace);color:rgba(255,255,255,.8)}
.root.slate .toast .x{background:transparent;color:rgba(255,255,255,.64)}
.root.slate .toast .x:hover{background:rgba(255,255,255,.12);color:var(--btr-g-ink-on-dark)}
.root.slate .timer{background:rgba(255,255,255,.56)}
/* In B 站's scroll mini player (320×180) the prompt is its action alone, a small pill in the corner: the title, the
   time range and ✕ would cover most of the picture. Enter still skips. */
:host-context(.bpx-player-container[data-screen=mini]) .root{right:8px;bottom:8px}
:host-context(.bpx-player-container[data-screen=mini]) .toast{padding:4px;gap:0}
:host-context(.bpx-player-container[data-screen=mini]) .toast>:is(.msg,.x){display:none}
.root.slate .card{border-radius:var(--btr-r-lg);border:var(--btr-g-border);background:var(--btr-g3-tint);-webkit-backdrop-filter:var(--btr-g3-filter);backdrop-filter:var(--btr-g3-filter);
  box-shadow:var(--btr-g-edge),var(--btr-g-shadow-3)}`;

  /* ---------- UI ---------- */
  function findVideo() {
    return document.querySelector('.bpx-player-video-wrap video, .bpx-player-video-area video, .bpx-player-container video') || document.querySelector('video');
  }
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
    // .dark follows B 站's theme and .slate the look (ui-kit's tokens for either), as on every kit surface.
    stopTheme = ui.skin ? ui.skin(rootEl) : ui.onTheme(dark => rootEl.classList.toggle('dark', dark));
    return true;
  }
  const h = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
  /* B 站's interactive cards in the picture (a vote, a follow, link or score card: command danmaku, .bili-danmaku-x-*)
   * sit where the uploader put them, often the bottom right, where the prompt is. While one is shown under the prompt,
   * the prompt stands just above it (--lift on .root), so neither covers the other; it settles back when the card goes. */
  const CMD_SHOWN = '.bpx-player-cmd-dm-inside .bili-danmaku-x-show';
  let cmdWatch = null;
  function placeToast() {
    if (!rootEl) return;
    const area = host?.parentElement?.getBoundingClientRect(), t = toastEl?.getBoundingClientRect();
    let lift = 0;
    // The prompt's own place without a lift (.root: 16px from the right, 72px from the bottom); not in the mini player.
    if (area && t?.width && !host.parentElement.closest('.bpx-player-container[data-screen=mini]')) {
      const R = area.right - 16, B = area.bottom - 72, L = R - t.width, T = B - t.height;
      for (const c of host.parentElement.querySelectorAll(CMD_SHOWN)) {
        const r = c.getBoundingClientRect();
        if (!r.width || r.right <= L - 8 || r.left >= R + 8 || r.bottom <= T - 8 || r.top >= B + 8) continue;
        lift = Math.max(lift, Math.round(B - r.top + 8));
      }
      // Never above the picture's top: a card that tall is left as it is.
      if (B - lift - t.height < area.top + 8) lift = 0;
    }
    const v = lift ? `${lift}px` : '';
    if (rootEl.style.getPropertyValue('--lift') !== v) v ? rootEl.style.setProperty('--lift', v) : rootEl.style.removeProperty('--lift');
  }
  function watchCards() {
    const wrap = host?.parentElement?.querySelector('.bpx-player-cmd-dm-inside');
    cmdWatch?.disconnect(); cmdWatch = null;
    if (wrap) {
      cmdWatch = new MutationObserver(() => requestAnimationFrame(placeToast));
      cmdWatch.observe(wrap, {childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'style']});
    }
    placeToast();
  }
  function hideToast() {
    cmdWatch?.disconnect(); cmdWatch = null;
    releaseSlot?.(); releaseSlot = null;
    clearTimeout(toastTimer);
    const t = toastEl;
    toastEl = toastSeg = null;
    if (t) { t.inert = true; ui.fadeOut(t, ui.MOTION.fast); }
    // Once it has gone, the next thing shown here (a prompt, the marking card) starts from the usual place.
    setTimeout(() => { if (!toastEl) placeToast(); }, ui.MOTION.fast);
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
    // Takes the one toast slot: the toast on screen goes; another toast later takes it from this one.
    releaseSlot = ui.claimToast?.('btr-sb', () => {
      if (toastEl?.dataset.kind === 'skip') { yieldedAt = performance.now(); yieldedSeg = toastSeg; }
      hideToast();
    }) || null;
    const slate = rootEl.classList.contains('slate');
    const t = h('div', 'toast'); t.setAttribute('role', 'status'); t.dataset.kind = actions[0]?.kind || ''; t.dataset.source = seg.source || '';
    const dot = h('i', 'dot'); dot.style.background = sb.BY_NAME[seg.category]?.color || 'var(--btr-brand)';
    // sub: a line of text, or its parts ([range, source] and a key hint {key}), each kept whole: the line breaks only
    // between them, after the · that joins them, never inside a time range; the key hint is a line of its own.
    const m = h('div', 'msg'); m.append(dot, h('b', null, title));
    if (Array.isArray(sub)) {
      const small = h('small');
      const parts = sub.filter(p => typeof p === 'string'), hint = sub.find(p => p && typeof p === 'object' && p.key);
      parts.forEach((part, i) => { const last = i === parts.length - 1; small.append(h('span', 'k', last ? part : `${part}\u00a0·`)); if (!last) small.append(' '); });
      // 场记 puts the key on the button (a keycap); classic keeps the line.
      if (hint && !slate) small.append(h('span', 'k key', hint.key));
      m.append(small);
    } else if (sub) m.append(h('small', null, sub));
    t.append(m);
    for (const a of actions) {
      const b = h('button', a.primary ? 'primary' : '', a.label); b.dataset.act = a.kind; b.onclick = e => { e.stopPropagation(); a.fn(); };
      if (a.key) { b.setAttribute('aria-keyshortcuts', a.key); if (slate) { const kc = h('span', 'kc', a.key); kc.setAttribute('aria-hidden', 'true'); b.append(kc); } }
      t.append(b);
    }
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
    watchCards();
    ui.animate(t, [{transform: 'translateY(6px) scale(.98)'}, {transform: 'none'}], {duration: ui.MOTION.mid});
  }
  const label = seg => sb.BY_NAME[seg.category]?.label || seg.category;
  const range = seg => `${sb.fmt(seg.start)} – ${sb.fmt(seg.end)}`;
  // Where a segment came from, as the user reads it: 你的标注 / 社区 / 章节「广告」 / AI / 12 条弹幕指路.
  function origin(seg) {
    if (seg.source === 'danmaku') return `${seg.votes} 条弹幕指路`;
    if (seg.source === 'chapter' && seg.title) return `章节「${seg.title}」`;
    return sb.sourceLabel(seg.source) || '社区';
  }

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
  // The track the markers go on. A video with chapters has one schedule per chapter (B 站 draws the gaps between them):
  // the markers are laid over the whole bar then (the schedules' wrap, scaled with them on hover), never into the first
  // chapter's schedule, where every percentage was a share of that chapter alone. The shadow bar's schedules never count.
  function barTrack() {
    const all = [...document.querySelectorAll('.bpx-player-progress-schedule')].filter(n => !n.closest('.bpx-player-shadow-progress-area'));
    return (all.length > 1 && all[0].closest('.bpx-player-progress-schedule-wrap')) || all[0] || document.querySelector('.bpx-player-progress');
  }
  function drawBar() {
    bar?.remove(); bar = null;
    if (!s.sbEnabled || !s.sbShowBar || !segs.length || !video) return;
    const d = timelineDuration(); if (!Number.isFinite(d) || d <= 0) return;
    const track = barTrack();
    if (!track) return;
    if (getComputedStyle(track).position === 'static') track.style.position = 'relative';
    const slate = !!ui.isSlate?.();
    bar = document.createElement('div'); bar.id = 'btr-sb-bar'; bar.dataset.btrFlowOwned = '';
    bar.style.cssText = 'position:absolute;inset:0;pointer-events:none;z-index:3';
    for (const g of segs) {
      if (g.start >= d) continue; // past the end of what this player shows (e.g. a trial clip): nothing to mark
      const m = document.createElement('div'), poi = g.actionType === 'poi';
      const l = Math.min(100, g.start / d * 100), w = poi ? 0 : Math.max(.25, (Math.min(g.end, d) - g.start) / d * 100);
      m.className = 'btr-sb-seg'; m.dataset.category = g.category; m.dataset.source = g.source; m.title = `${label(g)} ${range(g)} · ${origin(g)}`;
      // 场记: one ink on the bar, the category colours stay in the options' legend: a skipped stretch white, one that
      // asks first hatched, one only shown a 2px tick at its start; a highlight a pink pill ringed in white (legible on
      // the played pink and the grey track alike; a pill, not a dot, so the track's hover scale cannot squash it).
      // The track is round-ended and scales on hover (slate-watch.css), so the marks are rounded to match.
      const look = !slate ? `${poi ? 'width:4px;margin-left:-2px;border-radius:2px' : `width:${w}%`};background:${sb.BY_NAME[g.category].color};opacity:${g.option === 'show' ? .45 : .8}`
        : poi ? 'width:4px;margin-left:-2px;border-radius:2px;background:var(--sl-pink);box-shadow:0 0 0 1px rgba(255,255,255,.92)'
          : g.option === 'show' ? 'width:2px;margin-left:-1px;border-radius:1px;background:rgba(255,255,255,.8)'
            : g.option === 'manual' ? `width:${w}%;border-radius:1px;background:repeating-linear-gradient(135deg,rgba(255,255,255,.62) 0 2px,rgba(255,255,255,.14) 2px 4px)`
              : `width:${w}%;border-radius:1px;background:rgba(255,255,255,.62)`;
      m.style.cssText = `position:absolute;top:0;bottom:0;left:${l}%;${look}`;
      bar.append(m);
    }
    track.append(bar);
  }

  /* ---------- skipping ---------- */
  function skip(seg) {
    const from = video.currentTime, to = Math.min(sb.skipTarget(segs, seg, done), video.duration || Infinity);
    for (const g of segs) if (g.start <= to && g.end <= to + .05 && g.end > from && g.actionType === 'skip') done.add(g.UUID);
    done.add(seg.UUID);
    video.dataset.btrSilentSeek = Date.now(); // island HUD: a skip is not a viewer seek
    video.currentTime = to;
    const title = seg.source === 'danmaku' ? `已跳到 ${sb.fmt(to)}` : `已跳过「${label(seg)}」`;
    toast(seg, title, `${range(seg)} · ${origin(seg)}`, [{label: '撤销', kind: 'undo', fn: () => { video.dataset.btrSilentSeek = Date.now(); video.currentTime = seg.start; hideToast(); }}], s.sbToastSeconds);
  }
  function prompt(seg) {
    const title = seg.source === 'danmaku' ? `跳到 ${sb.fmt(seg.end)}` : `「${label(seg)}」`;
    const hint = {key: '按 Enter 跳过'};
    const sub = seg.source === 'danmaku' ? [origin(seg), hint] : [range(seg), origin(seg), hint];
    toast(seg, title, sub, [{label: '跳过', kind: 'skip', primary: true, key: 'Enter', fn: () => skip(seg)}], 0);
  }
  function tick() {
    if (!video || !s.sbEnabled || !segs.length) return;
    const t = video.currentTime;
    const r = sb.decide(segs, t, done);
    const shouldMute = r.type === 'mute';
    if (r.type === 'skip') skip(r.seg);
    // By id: the list is rebuilt whenever a source answers. A prompt another toast took the slot from returns after it.
    else if (r.type === 'prompt' && toastSeg?.UUID !== r.seg.UUID && !(yieldedSeg?.UUID === r.seg.UUID && performance.now() - yieldedAt < YIELD_MS)) prompt(r.seg);
    else if (r.type !== 'prompt' && toastEl?.dataset.kind === 'skip') hideToast();
    if (shouldMute && !mutedBy) { mutedBy = r.seg; if (!video.muted) video.muted = true; else mutedBy = 'already'; }
    else if (!shouldMute && mutedBy) { if (mutedBy !== 'already') video.muted = false; mutedBy = null; }
    const poi = segs.find(g => g.actionType === 'poi');
    if (poi && !poiShown && t < poi.start - 1 && !toastEl) {
      poiShown = true;
      toast(poi, `精彩时刻在 ${sb.fmt(poi.start)}`, origin(poi), [{label: '跳过去', kind: 'poi', primary: true, fn: () => { video.currentTime = poi.start; hideToast(); }}], 8);
    }
  }

  /* ---------- timing: driven by the video, not by a clock ----------
     While there are segments, the video's own events (timeupdate, seeked, play, ratechange) run the check and a single
     timeout is aimed at the next segment edge, so a skip lands on time. A slow housekeeping pass re-finds a replaced
     <video> and redraws markers the player wiped. With no segments there are no listeners and no timers at all. */
  const EVENTS = ['timeupdate', 'seeked', 'play', 'ratechange'];
  function aim() {
    clearTimeout(wake); wake = 0;
    if (!video || video.paused || !segs.length || !s.sbEnabled) return;
    const next = sb.nextBoundary(segs, video.currentTime);
    if (next !== Infinity) wake = setTimeout(onTime, Math.max(0, (next - video.currentTime) / (video.playbackRate || 1) * 1000) + 4);
  }
  function onTime() { tick(); aim(); }
  function unwire() {
    if (wired) { for (const e of EVENTS) wired.removeEventListener(e, onTime); wired.removeEventListener('pause', aim); }
    wired = null; clearTimeout(wake); wake = 0;
  }
  function keep() {
    if (!video?.isConnected) attach(findVideo());
    if (video && wired !== video) { unwire(); for (const e of EVENTS) video.addEventListener(e, onTime); video.addEventListener('pause', aim); wired = video; onTime(); }
    if (!document.hidden && (bar ? !bar.isConnected || bar.parentNode !== barTrack() : s.sbShowBar)) drawBar();
  }
  function wire() {
    const active = s.sbEnabled && segs.length > 0;
    if (active) { if (!house) house = setInterval(keep, 1000); keep(); }
    else { clearInterval(house); house = 0; unwire(); }
  }

  /* ---------- data ---------- */
  async function getPages(id, signal) {
    if (pagesCache?.id === id && Date.now() < pagesCache.until) return pagesCache.pages;
    try {
      const r = await fetch(`https://api.bilibili.com/x/player/pagelist?bvid=${id}`, {credentials: 'omit', signal: sb.timedSignal(signal, 8000)});
      if (!r.ok) return null;
      const j = await r.json();
      const pages = j?.code === 0 && Array.isArray(j.data) ? j.data : null;
      if (pages) pagesCache = {id, pages, until: Date.now() + 120000};
      return pages;
    } catch (_) { return null; }
  }
  function clearDraft() {
    draft = null;
    rootEl?.querySelector('.card')?.remove();
  }
  // A mute segment muted the video; give the sound back whenever the segment list is rebuilt or cleared.
  function releaseMute() { if (mutedBy && mutedBy !== 'already' && video) video.muted = false; mutedBy = null; }
  // What this page found, on <html> for the quick panel (and the tests). Every source's answer rebuilds the list, and
  // most rebuilds change nothing here: an unchanged value is not written again, so <html> is not touched for it.
  function rootMark(key, value) {
    const data = document.documentElement.dataset;
    if (value == null) { if (key in data) delete data[key]; } else if (data[key] !== value) data[key] = value;
  }
  /** Recompute the segment list from whatever the sources have delivered so far. */
  function rebuild() {
    releaseMute();
    if (s.sbEnabled && bvid) {
      lists.local = sb.localFor(localMap, bvid, cid, part);
      lists.danmaku = pointers ? src.danmakuSegments(pointers, {duration: duration || video?.duration || 0, minVotes: s.sbDanmakuVotes}) : [];
      segs = sb.mergeSources(lists, s, {bvid, cid});
    } else segs = [];
    const count = {};
    for (const g of segs) count[g.source] = (count[g.source] | 0) + 1;
    rootMark('btrSbSegments', String(segs.length));
    rootMark('btrSbSources', Object.entries(count).map(([k, n]) => `${k}:${n}`).join(' '));
    wire(); drawBar(); onTime();
    draft?.repaint?.();
  }
  const current = (token, signal) => token === visit && !signal.aborted;
  async function fromServer(id, signal, token) {
    const servers = s.sbSrc_server ? sb.serverList(s) : [];
    if (!servers.length) { lists.server = null; return; } // no server configured: nothing is requested
    const sig = servers.join(' '), hit = serverCache.get(id);
    if (hit && hit.sig === sig && Date.now() < hit.until) { lists.server = hit.data; return rebuild(); }
    const r = await sb.lookup(id, {servers, signal, health}).catch(() => null);
    if (r?.changed) chrome.storage.local.set({[sb.HEALTH_KEY]: health}).catch(() => {});
    if (!r?.ok || !current(token, signal)) return;
    remember(serverCache, id, {sig, data: r.data, until: Date.now() + 120000});
    lists.server = r.data; rebuild();
  }
  async function fromChapters(id, partCid, signal, token) {
    if (!s.sbSrc_chapter) return;
    let points = chapterCache.get(partCid);
    if (!points) {
      if (resting('chapter') || gaveUp.has(`chapter:${partCid}`)) return;
      points = await src.fetchChapters(id, partCid, {signal}).catch(() => null);
      if (signal.aborted) return;
      if (!Array.isArray(points)) return failed('chapter', partCid, points);
      remember(chapterCache, partCid, points);
    }
    if (!current(token, signal)) return;
    rootMark('btrSbChapters', String(points.length));
    lists.chapter = src.chapterSegments(points, {duration}); rebuild();
  }
  // The danmaku list is the heaviest thing asked of B 站 here (hundreds of KB of XML, and its rate limiter answers 412
  // after a run of video loads): it is asked for at most once per part per tab session. What it gave (the pointers and the
  // count, a few hundred bytes) is kept in sessionStorage, so a reload or a return to the video asks nothing.
  const DM_KEY = 'btr-sb-dm', DM_MAX = 24;
  function sessionPointers(partCid) {
    try {
      const v = JSON.parse(sessionStorage.getItem(DM_KEY) || '{}')[`c${partCid}`];
      return v && Array.isArray(v.p) ? Object.assign(v.p, {total: v.n | 0}) : null;
    } catch (_) { return null; }
  }
  function keepPointers(partCid, found) {
    try {
      // Keys are prefixed so they keep insertion order (bare numeric keys sort by value): the oldest go first.
      const all = JSON.parse(sessionStorage.getItem(DM_KEY) || '{}'), k = `c${partCid}`;
      delete all[k];
      all[k] = {p: found, n: found.total | 0};
      const keys = Object.keys(all);
      for (const old of keys.slice(0, Math.max(0, keys.length - DM_MAX))) delete all[old];
      sessionStorage.setItem(DM_KEY, JSON.stringify(all));
    } catch (_) { /* storage full or blocked: the page cache still holds it */ }
  }
  /* Asked for only once WATCH_S seconds of the part have played: a page opened and left, clicks through the rail, a
   * prerendered tab ask nothing, and the intro or ad the pointers lead past is longer than that. At most one list per
   * DM_GAP from this browser (shared across tabs): B 站's limiter counts lists. */
  const WATCH_S = 5, DM_GAP = 30e3, DM_AT = 'sbDanmakuAt';
  function watched(signal) {
    return new Promise(resolve => {
      if (signal.aborted) return resolve(false);
      const played = () => { const r = findVideo()?.played; let t = 0; for (let i = 0; i < (r?.length | 0); i++) t += r.end(i) - r.start(i); return t; };
      const end = ok => { document.removeEventListener('timeupdate', check, true); signal.removeEventListener('abort', off); resolve(ok); };
      const off = () => end(false), check = () => { if (played() >= WATCH_S) end(true); };
      // timeupdate does not bubble; capture sees it from whichever <video> the player has now.
      document.addEventListener('timeupdate', check, true);
      signal.addEventListener('abort', off, {once: true});
      check();
    });
  }
  async function spaced(signal) {
    const last = Number((await chrome.storage.local.get(DM_AT).catch(() => ({})))[DM_AT]) || 0;
    const wait = last + DM_GAP - Date.now();
    if (wait > 0) await new Promise(resolve => { const t = setTimeout(resolve, wait); signal.addEventListener('abort', () => { clearTimeout(t); resolve(); }, {once: true}); });
    if (signal.aborted || resting('danmaku')) return false;
    chrome.storage.local.set({[DM_AT]: Date.now()}).catch(() => {});
    return true;
  }
  async function fromDanmaku(partCid, signal, token) {
    if (!s.sbSrc_danmaku) return;
    let found = danmakuCache.get(partCid) || sessionPointers(partCid);
    if (!found) {
      if (resting('danmaku') || gaveUp.has(`danmaku:${partCid}`)) return;
      if (!await watched(signal) || !await spaced(signal)) return;
      const all = await src.fetchDanmaku(partCid, {signal}).catch(() => null);
      if (signal.aborted) return;
      if (!Array.isArray(all)) return failed('danmaku', partCid, all);
      found = src.danmakuPointers(all);
      found.total = all.length;
      keepPointers(partCid, found);
    }
    remember(danmakuCache, partCid, found);
    if (!current(token, signal)) return;
    rootMark('btrSbDanmaku', `${found.total | 0}:${found.length}`);
    pointers = found; rebuild();
  }
  // The AI detector costs the user money, so it is asked last, once per video part, and only when the cheaper sources
  // found no ad. Its answer (even "nothing") is stored and reused; a missing or failing detector is skipped quietly.
  async function fromAi(id, partCid, length, token) {
    const ref = `${id}:${partCid}`;
    if (!s.sbSrc_ai || aiBusy.has(ref) || aiFailed.has(ref)) return;
    if (!aiAnswers.has(ref)) {
      if (segs.some(g => g.source !== 'danmaku' && (g.category === 'sponsor' || g.category === 'selfpromo'))) return;
      aiBusy.add(ref);
      try {
        const got = await chrome.storage.local.get(['aiConfig', src.AI_CACHE_KEY]);
        if (!got.aiConfig?.apiKey) return;
        const cached = src.aiCacheGet(got[src.AI_CACHE_KEY], ref);
        if (cached.hit) {
          if (cached.touched) chrome.storage.local.set({[src.AI_CACHE_KEY]: cached.touched}).catch(() => {});
          remember(aiAnswers, ref, cached.segments);
        } else {
          const reply = await chrome.runtime.sendMessage({type: 'ai-sponsor-detect', bvid: id, cid: partCid, duration: length});
          if (!reply?.ok) { aiFailed.add(ref); return; }
          const found = src.aiSegments(reply, {duration: length});
          const latest = (await chrome.storage.local.get(src.AI_CACHE_KEY))[src.AI_CACHE_KEY];
          await chrome.storage.local.set({[src.AI_CACHE_KEY]: src.aiCachePut(latest, ref, found)});
          remember(aiAnswers, ref, found);
        }
      } catch (_) { aiFailed.add(ref); return; } finally { aiBusy.delete(ref); }
    }
    if (token !== visit) return;
    lists.ai = aiAnswers.get(ref); rebuild();
  }
  /** Run a callback once the tab is actually being looked at: background tabs do not download danmaku or call the AI. */
  function whenVisible(signal, fn) {
    if (document.visibilityState === 'visible') return fn();
    const go = () => { if (document.visibilityState !== 'visible') return; document.removeEventListener('visibilitychange', go); if (!signal.aborted) fn(); };
    document.addEventListener('visibilitychange', go);
    signal.addEventListener('abort', () => document.removeEventListener('visibilitychange', go), {once: true});
  }
  const fetchKey = () => JSON.stringify([s.sbEnabled, sb.SOURCES.map(x => s[sb.srcKey(x.name)]), sb.serverList(s)]);
  // A prerendered page (speculate.js) asks nothing of B 站 or of the community servers until it is shown (C3): a page
  // the reader never opens must not send a lookup. Chrome holds our fetches in that state anyway; this makes it ours.
  const lifecycle = globalThis.__BTR_LIFECYCLE__;
  /** Ask every enabled source for the current video part. Safe to call again: answers already held are reused. */
  async function gather() {
    loading?.abort();
    loading = null;
    fetched = fetchKey();
    if (!bvid || !s.sbEnabled) return rebuild();
    if (lifecycle?.prerendering) { const token = visit; lifecycle.whenActive(() => { if (token === visit) gather(); }); return; }
    const controller = new AbortController(), {signal} = controller, token = visit, id = bvid;
    loading = controller;
    const server = fromServer(id, signal, token);
    const pages = await getPages(id, signal);
    if (!current(token, signal)) return;
    const page = pages?.[part - 1];
    cid = page?.cid ?? null; duration = Number(page?.duration) || 0;
    rebuild();
    if (cid == null) return;
    const chapters = fromChapters(id, cid, signal, token);
    // Danmaku pointers only fill in for a video the community has not marked: asked once the server has answered
    // (or failed), and not at all when it returned segments.
    whenVisible(signal, () => {
      Promise.allSettled([server, chapters]).then(() => {
        if (!current(token, signal)) return;
        if (!segs.some(g => g.source === 'server' && g.actionType !== 'poi')) fromDanmaku(cid, signal, token);
        fromAi(id, cid, duration, token);
      });
    });
  }
  function load(id, p) {
    releaseMute();
    visit = {};
    bvid = id; part = p; cid = null; duration = 0; segs = []; done = new Set(); poiShown = false; pointers = null;
    lists = {local: [], server: null, chapter: [], ai: [], danmaku: []};
    hideToast();
    clearDraft();
    rootMark('btrSbSegments', '0'); rootMark('btrSbChapters', null); rootMark('btrSbDanmaku', null);
    gather();
  }

  /* ---------- your own marks (key ";" marks the start, then the end) ---------- */
  const videoTitle = () => (document.querySelector('h1.video-title, .video-title')?.textContent || document.title.replace(/_哔哩哔哩.*$/, '')).trim().slice(0, 120);
  const stamp = t => { const m = Math.floor(t / 60), sec = Math.round((t - m * 60) * 10) / 10; return `${m}:${sec < 10 ? '0' : ''}${sec}`; };
  async function submit(id, targetCid, seg) {
    let {sbUserID} = await chrome.storage.local.get('sbUserID');
    if (!sbUserID) { sbUserID = sb.newUserId(); await chrome.storage.local.set({sbUserID}); }
    const body = sb.submission({bvid: id, cid: targetCid, userID: sbUserID, duration: duration || video?.duration, start: seg.start, end: seg.end, category: seg.category, version: VERSION});
    const r = await sb.request('/api/skipSegments', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body)}, {servers: sb.serverList(s)});
    if (!r) throw new Error('没有可用的社区服务器');
    if (!r.ok) throw new Error(`${r.status} ${(await r.text()).slice(0, 80)}`);
  }
  function openDraft() {
    if (!ensureHost()) return;
    rootEl.querySelector('.card')?.remove();
    const c = h('div', 'card'); c.setAttribute('role', 'dialog'); c.setAttribute('aria-label', '标注空降片段');
    const title = h('h4', null, '标注空降片段'), info = h('p'), times = h('div', 'times'), cats = h('div', 'cats'), mine = h('ul', 'mine'), acts = h('div', 'acts');
    const from = h('input'), to = h('input');
    for (const [n, name] of [[from, '开始时间'], [to, '结束时间']]) { n.type = 'text'; n.inputMode = 'decimal'; n.autocomplete = 'off'; n.setAttribute('aria-label', name); }
    times.append('从', from, '到', to);
    from.onchange = () => { const v = sb.parseTime(from.value); if (Number.isFinite(v)) draft.start = v; paint(); };
    to.onchange = () => { const v = sb.parseTime(to.value); if (Number.isFinite(v)) draft.end = v; paint(); };
    // Typing here must not reach B 站's player shortcuts.
    for (const type of ['keydown', 'keyup', 'keypress']) c.addEventListener(type, e => { if (e.target === from || e.target === to) e.stopPropagation(); });
    function paint() {
      if (!draft) return;
      const poi = draft.category === 'poi_highlight';
      info.className = '';
      info.textContent = draft.id ? '改好时间或分类后保存' : draft.end == null && !poi ? `开始 ${sb.fmt(draft.start)}，播放到结束处再按 ; 键（精彩时刻只需开始时间）` : '只存在这台电脑上，保存后马上生效';
      title.textContent = draft.id ? '修改我的标注' : '标注空降片段';
      if (document.activeElement !== host || host.shadowRoot.activeElement !== from) from.value = stamp(draft.start);
      if (document.activeElement !== host || host.shadowRoot.activeElement !== to) to.value = draft.end == null ? '' : stamp(draft.end);
      to.disabled = poi;
      for (const b of cats.children) b.setAttribute('aria-pressed', String(b.dataset.c === draft.category));
      mine.replaceChildren();
      for (const g of sb.localFor(localMap, bvid, cid, part).sort((a, b) => a.start - b.start)) {
        const li = h('li'), dot = h('i', 'dot'), edit = h('button', '', '改'), del = h('button', '', '删');
        dot.style.background = sb.BY_NAME[g.category].color;
        edit.onclick = () => { draft = {...draft, id: g.id, start: g.start, end: g.end, category: g.category}; paint(); };
        del.onclick = async () => { if (draft?.id === g.id) draft.id = null; await sb.local.remove(bvid, g.id).catch(() => {}); };
        del.setAttribute('aria-label', `删除 ${range(g)} 的标注`); edit.setAttribute('aria-label', `修改 ${range(g)} 的标注`);
        li.append(dot, h('span', null, `${range(g)} ${sb.BY_NAME[g.category].label}`), edit, del); mine.append(li);
      }
      mine.hidden = !mine.children.length;
    }
    for (const k of sb.CATEGORIES) { const b = h('button'); b.dataset.c = k.name; const d = h('i', 'dot'); d.style.background = k.color; b.append(d, k.label); b.onclick = () => { draft.category = k.name; paint(); }; cats.append(b); }
    const cancel = h('button', '', '取消'), send = h('button', 'primary', '保存');
    cancel.onclick = () => { draft = null; c.inert = true; ui.fadeOut(c, ui.MOTION.fast); };
    send.onclick = async () => {
      const mark = draft, id = bvid, token = visit, signal = loading?.signal;
      const fail = text => { info.textContent = text; info.className = 'err'; };
      if (!mark?.category) return fail('先选一个分类');
      const poi = mark.category === 'poi_highlight';
      if (!poi && (mark.end == null || mark.end - mark.start < .5)) return fail('片段太短，或还没标记结束');
      send.disabled = true;
      try {
        const targetCid = cid ?? (await getPages(id, signal))?.[part - 1]?.cid ?? null;
        if (token !== visit || mark !== draft) return;
        const fields = {cid: targetCid, p: part, start: mark.start, end: poi ? mark.start : mark.end, category: mark.category};
        let saved = null;
        if (mark.id) await sb.local.update(id, mark.id, fields);
        else saved = await sb.local.add(id, fields, videoTitle());
        if (!mark.id && !saved) throw new Error('本机的标注已经存满了，先到设置里清理一些');
        localMap = await sb.local.load();
        if (token === visit) { draft = null; c.inert = true; ui.fadeOut(c, ui.MOTION.fast); rebuild(); }
        if (!saved || !s.sbSubmit || !sb.serverList(s).length || targetCid == null) return ui.toast({text: '标注已保存，现在就生效', kind: 'ok', timeout: 2500, key: 'btr-sb'});
        try {
          await submit(id, targetCid, saved);
          await sb.local.update(id, saved.id, {submitted: true});
          ui.toast({text: '标注已保存，也提交到社区了', kind: 'ok', timeout: 2500, key: 'btr-sb'});
        } catch (e) {
          ui.toast({text: `标注已保存在本机；提交到社区没成功（${e.message}）`, kind: 'warn', timeout: 5000, key: 'btr-sb'});
        }
      } catch (e) {
        if (token === visit && mark === draft) { fail(`保存失败：${e.message}`); send.disabled = false; }
      }
    };
    acts.append(cancel, send); c.append(title, info, times, cats, mine, acts); rootEl.append(c);
    draft.repaint = paint; paint();
    ui.animate(c, [{opacity: 0, transform: 'translateY(6px)'}, {opacity: 1, transform: 'none'}], {duration: ui.MOTION.mid});
  }
  /** Start a mark at the current position, or set its end when one is open. Same as pressing ";". */
  function mark() {
    if (!video?.isConnected) attach(findVideo());
    if (!video || !s.sbEnabled || !bvid) return false;
    if (!draft) { draft = {start: video.currentTime, end: null, category: null}; openDraft(); }
    else if (draft.end == null) { draft.end = Math.max(draft.start, video.currentTime); draft.repaint?.(); }
    return true;
  }
  function onKey(e) {
    if (!s.sbEnabled || !bvid || e.ctrlKey || e.metaKey || e.altKey || e.isComposing) return;
    // B 站's comment box is a shadow-DOM component, so look at the real target, not the retargeted host.
    const tg = e.composedPath?.()[0] || e.target; if (tg && (tg.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(tg.tagName))) return;
    const asked = toastEl?.dataset.kind === 'skip' ? toastSeg : performance.now() - yieldedAt < YIELD_MS ? yieldedSeg : null;
    if (e.key === 'Enter' && asked && video) { e.preventDefault(); e.stopPropagation(); yieldedSeg = null; skip(asked); }
    else if (e.key === ';' && mark()) e.preventDefault();
  }

  /* ---------- wiring ---------- */
  function attach(v) {
    if (v === video) return;
    if (video) {
      video.removeEventListener('durationchange', drawBar);
      video.removeEventListener('loadedmetadata', drawBar);
    }
    unwire();
    releaseMute();
    hideToast();
    clearDraft();
    host?.remove();
    stopTheme?.();
    stopTheme = null;
    host = rootEl = null;
    video = v;
    if (!v) return;
    v.addEventListener('durationchange', drawBar); v.addEventListener('loadedmetadata', drawBar);
    drawBar();
  }
  function syncRoute() {
    if (!initialized) return;
    const path = globalThis.__BTR_BILIBILI_SITE__?.withoutLanguage(location.pathname) || location.pathname;
    const id = s.sbEnabled && /^\/(?:video|list|medialist)\//.test(path) ? sb.parseBvid(location.href) : null;
    const p = sb.parsePage(location.href);
    const next = id ? `${id}:${p}` : '';
    if (next === route) return;
    route = next;
    load(id, p);
    if (!id) attach(null);
  }
  if (window.navigation) navigation.addEventListener('currententrychange', syncRoute);
  else window.addEventListener('popstate', syncRoute);
  Promise.all([chrome.storage.sync.get(sb.defaults), chrome.storage.local.get([sb.LOCAL_KEY, sb.HEALTH_KEY, REST_KEY])]).then(([v, kept]) => {
    if (kept[REST_KEY] && typeof kept[REST_KEY] === 'object') rest = kept[REST_KEY];
    s = sb.settings(v); localMap = sb.cleanLocal(kept[sb.LOCAL_KEY]);
    if (kept[sb.HEALTH_KEY] && typeof kept[sb.HEALTH_KEY] === 'object') health = kept[sb.HEALTH_KEY];
    initialized = true; syncRoute();
  }).catch(() => {});
  chrome.storage.onChanged.addListener((ch, area) => {
    if (area === 'local') {
      if (ch[sb.HEALTH_KEY]) health = ch[sb.HEALTH_KEY].newValue && typeof ch[sb.HEALTH_KEY].newValue === 'object' ? ch[sb.HEALTH_KEY].newValue : {};
      if (ch[REST_KEY]) rest = ch[REST_KEY].newValue && typeof ch[REST_KEY].newValue === 'object' ? ch[REST_KEY].newValue : {};
      if (ch[sb.LOCAL_KEY]) { localMap = sb.cleanLocal(ch[sb.LOCAL_KEY].newValue); if (route) rebuild(); }
      if (ch.aiConfig && route && initialized) gather();
      return;
    }
    if (area !== 'sync' || !Object.keys(ch).some(k => k in sb.defaults)) return;
    const previous = route;
    s = sb.settings({...s, ...Object.fromEntries(Object.keys(sb.defaults).filter(key => ch[key]).map(key => [key, ch[key].newValue]))});
    syncRoute();
    if (route && route === previous) { if (fetchKey() !== fetched) gather(); else rebuild(); styleToast(); }
  });
  document.addEventListener('keydown', onKey, true);
  // Other BiliThrottle content scripts (the quick panel) share this isolated world and can drive the feature through this handle.
  globalThis.__BTR_SB__ = Object.freeze({mark, segments: () => segs.map(g => ({...g})), state: () => ({bvid, cid, part, duration, sources: {...lists, danmaku: lists.danmaku}})});
})();
