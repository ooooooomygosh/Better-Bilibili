/* 观影工具胶囊 (Moments + Snap Frame + A-B Loop)
 * Compact liquid-glass micro-toolbar on video & bangumi play pages:
 * - 一键无损截帧 (Snap Frame): native-resolution PNG capture, shutter rim flash,
 *   Dynamic-Island preview pill with one-click 复制图片 and 保存 PNG.
 * - 精彩时刻书签 (Moments): timestamp + optional short note in chrome.storage.local
 *   keyed by BV/episode, interactive glass chips with click-to-seek and delete.
 * - A-B 片段循环 (A-B Loop): set A / set B / clear with live range pill. */
(function (root) {
  'use strict';

  const STORAGE_KEY = 'btr_moments_v1';
  const MAX_MOMENTS_PER_VIDEO = 50;
  const MAX_STORED_VIDEOS = 200;
  const MIN_AB_SPAN = 0.5;

  function formatTime(sec) {
    const s = Number.isFinite(sec) && sec > 0 ? Math.floor(sec) : 0;
    const hrs = Math.floor(s / 3600);
    const mins = Math.floor((s % 3600) / 60);
    const rem = s % 60;
    const mm = String(mins).padStart(2, '0');
    const ss = String(rem).padStart(2, '0');
    return hrs > 0 ? `${hrs}:${mm}:${ss}` : `${mm}:${ss}`;
  }

  function formatTimeForFile(sec) {
    return formatTime(sec).replace(/:/g, '-');
  }

  function extractMediaKey(urlStr) {
    try {
      const u = new URL(urlStr, 'https://www.bilibili.com');
      const bvidParam = u.searchParams.get('bvid');
      if (bvidParam && /^BV[0-9A-Za-z]{6,}$/.test(bvidParam)) return bvidParam;
      const p = u.pathname;
      const bv = /\/(BV[0-9A-Za-z]{6,})(?:\/|$)/.exec(p);
      if (bv) return bv[1];
      const av = /\/(av\d+)(?:\/|$)/i.exec(p);
      if (av) return av[1].toLowerCase();
      const ep = /\/play\/(ep\d+|ss\d+)(?:\/|$)/i.exec(p);
      if (ep) return ep[1].toLowerCase();
    } catch { /* ignore */ }
    return 'bili-video';
  }

  function buildSnapFilename(mediaKey, sec) {
    const safeKey = String(mediaKey || 'bili-video').replace(/[^0-9A-Za-z_-]/g, '') || 'bili-video';
    return `${safeKey}_${formatTimeForFile(sec)}.png`;
  }

  /* ---------- A-B Loop pure state machine ---------- */
  function createABLoopState() {
    return {status: 'idle', a: null, b: null};
  }

  function abSetA(t) {
    const val = Number.isFinite(t) && t >= 0 ? t : 0;
    return {status: 'hasA', a: val, b: null};
  }

  function abSetB(state, t) {
    if (!state || state.a == null) return abSetA(t);
    const val = Number.isFinite(t) && t >= 0 ? t : 0;
    let a = state.a;
    let b = val;
    if (b < a) { const tmp = a; a = b; b = tmp; }
    if (b - a < MIN_AB_SPAN) b = a + MIN_AB_SPAN;
    return {status: 'active', a, b};
  }

  function abClear() {
    return createABLoopState();
  }

  function abNextAction(state, currentTime) {
    if (!state || state.status === 'idle') return abSetA(currentTime);
    if (state.status === 'hasA') return abSetB(state, currentTime);
    return abClear();
  }

  function abShouldLoop(state, currentTime) {
    return !!(state && state.status === 'active' && state.a != null && state.b != null &&
      Number.isFinite(currentTime) && currentTime >= state.b - 0.06);
  }

  /* ---------- Moments pure helpers ---------- */
  function normalizeMoments(list) {
    if (!Array.isArray(list)) return [];
    return list
      .filter(m => m && Number.isFinite(Number(m.time)) && Number(m.time) >= 0)
      .map(m => ({
        id: String(m.id || `m_${Math.round(Number(m.time) * 100)}_${m.createdAt || 0}`),
        time: Math.round(Number(m.time) * 10) / 10,
        note: String(m.note || '').trim().slice(0, 80),
        createdAt: Number(m.createdAt) || 0
      }))
      .sort((x, y) => x.time - y.time || x.createdAt - y.createdAt)
      .slice(0, MAX_MOMENTS_PER_VIDEO);
  }

  function addMoment(list, item) {
    const base = normalizeMoments(list);
    const time = Math.round(Math.max(0, Number(item.time) || 0) * 10) / 10;
    const note = String(item.note || '').trim().slice(0, 80);
    const createdAt = Number(item.createdAt) || Date.now();
    const id = String(item.id || `m_${Math.round(time * 10)}_${createdAt}`);
    const next = [...base, {id, time, note, createdAt}]
      .sort((x, y) => x.time - y.time || x.createdAt - y.createdAt);
    if (next.length > MAX_MOMENTS_PER_VIDEO) next.splice(0, next.length - MAX_MOMENTS_PER_VIDEO);
    return next;
  }

  function removeMoment(list, id) {
    return normalizeMoments(list).filter(m => m.id !== id);
  }

  function pruneMomentStore(store, maxVideos) {
    const limit = maxVideos || MAX_STORED_VIDEOS;
    const out = {...(store || {})};
    const keys = Object.keys(out);
    if (keys.length <= limit) return out;
    const ranked = keys.map(k => {
      const arr = Array.isArray(out[k]) ? out[k] : [];
      const latest = arr.reduce((mx, m) => Math.max(mx, Number(m?.createdAt) || 0), 0);
      return {k, latest};
    }).sort((a, b) => a.latest - b.latest);
    for (let i = 0; i < ranked.length - limit; i++) delete out[ranked[i].k];
    return out;
  }

  if (typeof module === 'object' && module.exports) {
    module.exports = {
      MAX_MOMENTS_PER_VIDEO,
      MAX_STORED_VIDEOS,
      MIN_AB_SPAN,
      formatTime,
      formatTimeForFile,
      extractMediaKey,
      buildSnapFilename,
      createABLoopState,
      abSetA,
      abSetB,
      abClear,
      abNextAction,
      abShouldLoop,
      normalizeMoments,
      addMoment,
      removeMoment,
      pruneMomentStore
    };
    return;
  }

  if (root.top !== root || root.__BTR_MOMENTS__) return;

  const ui = root.__BTR_UI__;
  const VIDEO_SEL = '#bilibili-player video, .bpx-player-video-wrap video, .plp-player video';
  const PLAYER_AREA_SEL = '.bpx-player-video-area, #bilibili-player, .plp-player';
  const isWatchOrBangumi = () => /^\/(?:[a-z]{2,3}(?:-[a-z]{4})?(?:-(?:[a-z]{2}|\d{3}))?\/)?(?:video|bangumi\/play|cheese\/play|list|medialist)\//i.test(location.pathname);

  let videoEl = null;
  let mediaKey = extractMediaKey(location.href);
  let lastHref = location.href;
  let dockEl = null;
  let popEl = null;
  let snapEl = null;
  let snapUrl = '';
  let snapTimer = 0;
  let expanded = false;
  let popOpen = false;
  let moments = [];
  let abState = createABLoopState();
  let abTimer = 0;
  let domWatch = null;

  function showToast(text, kind) {
    if (ui && typeof ui.toast === 'function') {
      ui.toast(text, {kind: kind || 'info', timeout: 2200, key: 'btr-moments'});
    }
  }

  function findVideo() {
    const v = document.querySelector(VIDEO_SEL);
    if (v !== videoEl) {
      if (videoEl) videoEl.removeEventListener('timeupdate', onTimeUpdate);
      videoEl = v;
      if (videoEl) videoEl.addEventListener('timeupdate', onTimeUpdate, {passive: true});
    }
    return videoEl;
  }

  /* ---------- Moments Storage ---------- */
  async function loadMoments() {
    try {
      const res = await chrome.storage.local.get({[STORAGE_KEY]: {}});
      const store = res[STORAGE_KEY] || {};
      moments = normalizeMoments(store[mediaKey]);
    } catch {
      moments = [];
    }
    renderMomentsList();
    updateDockBadges();
  }

  async function saveMoments(nextList) {
    moments = normalizeMoments(nextList);
    renderMomentsList();
    updateDockBadges();
    try {
      const res = await chrome.storage.local.get({[STORAGE_KEY]: {}});
      const store = {...(res[STORAGE_KEY] || {})};
      if (moments.length) store[mediaKey] = moments;
      else delete store[mediaKey];
      await chrome.storage.local.set({[STORAGE_KEY]: pruneMomentStore(store)});
    } catch { /* ignore */ }
  }

  /* ---------- A-B Loop ---------- */
  function stopABTimer() {
    if (abTimer) {
      clearInterval(abTimer);
      abTimer = 0;
    }
  }

  function onTimeUpdate() {
    if (!videoEl || abState.status !== 'active') return;
    if (abShouldLoop(abState, videoEl.currentTime)) {
      videoEl.currentTime = abState.a;
      if (videoEl.paused) videoEl.play().catch(() => {});
    }
  }

  function syncABTimer() {
    stopABTimer();
    if (abState.status === 'active') {
      abTimer = setInterval(onTimeUpdate, 120);
    }
  }

  function handleABClick() {
    const v = findVideo();
    if (!v) { showToast('未找到播放中的视频', 'warn'); return; }
    abState = abNextAction(abState, v.currentTime);
    syncABTimer();
    updateDockBadges();
    if (abState.status === 'hasA') {
      showToast(`已标记起点 A · ${formatTime(abState.a)}，再点一次设 B`);
    } else if (abState.status === 'active') {
      v.currentTime = abState.a;
      showToast(`A-B 循环已开启 · ${formatTime(abState.a)} ⇄ ${formatTime(abState.b)}`);
    } else {
      showToast('已关闭 A-B 循环');
    }
  }

  function clearABLoop() {
    if (abState.status === 'idle') return;
    abState = abClear();
    syncABTimer();
    updateDockBadges();
    showToast('已关闭 A-B 循环');
  }

  /* ---------- Snap Frame (一键无损截帧) ---------- */
  function triggerShutterFlash() {
    const area = document.querySelector(PLAYER_AREA_SEL);
    if (!area) return;
    const flash = document.createElement('div');
    flash.className = 'btr-snap-flash';
    flash.dataset.btrFlowOwned = '';
    flash.setAttribute('aria-hidden', 'true');
    area.append(flash);
    setTimeout(() => flash.remove(), 460);
  }

  function dismissSnap() {
    if (snapTimer) { clearTimeout(snapTimer); snapTimer = 0; }
    if (snapEl) { snapEl.remove(); snapEl = null; }
    if (snapUrl) { URL.revokeObjectURL(snapUrl); snapUrl = ''; }
  }

  function showSnapIsland(blob, width, height, timestampSec) {
    dismissSnap();
    snapUrl = URL.createObjectURL(blob);
    const filename = buildSnapFilename(mediaKey, timestampSec);

    const island = document.createElement('div');
    island.id = 'btr-snap-island';
    island.dataset.btrFlowOwned = '';
    island.setAttribute('role', 'status');

    const thumb = document.createElement('img');
    thumb.className = 'btr-snap-thumb';
    thumb.src = snapUrl;
    thumb.alt = '截帧预览';

    const meta = document.createElement('div');
    meta.className = 'btr-snap-meta';
    const title = document.createElement('div');
    title.className = 'btr-snap-title';
    title.textContent = `无损截帧 · ${formatTime(timestampSec)}`;
    const sub = document.createElement('div');
    sub.className = 'btr-snap-sub';
    sub.textContent = `${width}×${height} PNG`;
    meta.append(title, sub);

    const actions = document.createElement('div');
    actions.className = 'btr-snap-actions';

    const copyBtn = document.createElement('button');
    copyBtn.type = 'button';
    copyBtn.className = 'btr-snap-btn btr-snap-btn-primary';
    copyBtn.textContent = '复制图片';
    copyBtn.addEventListener('click', async () => {
      try {
        if (navigator.clipboard && typeof root.ClipboardItem === 'function') {
          await navigator.clipboard.write([new root.ClipboardItem({'image/png': blob})]);
          copyBtn.textContent = '已复制';
          showToast('截帧已复制到剪贴板');
        } else {
          showToast('当前环境不支持直接复制图片，请保存 PNG', 'warn');
        }
      } catch {
        showToast('复制失败，请点击保存 PNG', 'warn');
      }
    });

    const saveBtn = document.createElement('a');
    saveBtn.className = 'btr-snap-btn';
    saveBtn.href = snapUrl;
    saveBtn.download = filename;
    saveBtn.textContent = '保存 PNG';
    saveBtn.addEventListener('click', () => {
      showToast(`正在保存 ${filename}`);
    });

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'btr-snap-close';
    closeBtn.setAttribute('aria-label', '关闭截帧预览');
    closeBtn.textContent = '×';
    closeBtn.addEventListener('click', dismissSnap);

    actions.append(copyBtn, saveBtn, closeBtn);
    island.append(thumb, meta, actions);

    const armTimer = () => {
      if (snapTimer) clearTimeout(snapTimer);
      snapTimer = setTimeout(dismissSnap, 9000);
    };
    island.addEventListener('pointerenter', () => { if (snapTimer) { clearTimeout(snapTimer); snapTimer = 0; } });
    island.addEventListener('pointerleave', armTimer);

    document.body.append(island);
    snapEl = island;
    armTimer();
  }

  function handleSnapClick() {
    const v = findVideo();
    if (!v || !v.videoWidth || !v.videoHeight) {
      showToast('视频画面尚未就绪', 'warn');
      return;
    }
    const w = v.videoWidth;
    const h = v.videoHeight;
    const t = v.currentTime;
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const g = c.getContext('2d');
    if (!g) return;
    try {
      g.drawImage(v, 0, 0, w, h);
      triggerShutterFlash();
      c.toBlob(blob => {
        if (!blob) {
          showToast('当前受保护画面无法截帧', 'warn');
          return;
        }
        showSnapIsland(blob, w, h, t);
      }, 'image/png');
    } catch {
      showToast('当前受保护画面无法截帧', 'warn');
    }
  }

  /* ---------- Moments Popover ---------- */
  function renderMomentsList() {
    if (!popEl) return;
    const listEl = popEl.querySelector('.btr-mom-list');
    const timeEl = popEl.querySelector('.btr-mom-now');
    if (timeEl) {
      const v = findVideo();
      timeEl.textContent = formatTime(v ? v.currentTime : 0);
    }
    if (!listEl) return;
    listEl.textContent = '';
    if (!moments.length) {
      const empty = document.createElement('div');
      empty.className = 'btr-mom-empty';
      empty.textContent = '还没有精彩时刻，点上方记下此刻';
      listEl.append(empty);
      return;
    }
    for (const m of moments) {
      const chip = document.createElement('div');
      chip.className = 'btr-mom-chip';
      chip.tabIndex = 0;
      chip.setAttribute('role', 'button');
      chip.setAttribute('aria-label', `跳转到 ${formatTime(m.time)} ${m.note || '精彩时刻'}`);

      const badge = document.createElement('span');
      badge.className = 'btr-mom-ts';
      badge.textContent = formatTime(m.time);

      const text = document.createElement('span');
      text.className = 'btr-mom-note';
      text.textContent = m.note || '精彩时刻';

      const del = document.createElement('button');
      del.type = 'button';
      del.className = 'btr-mom-del';
      del.setAttribute('aria-label', '删除书签');
      del.textContent = '×';
      del.addEventListener('click', e => {
        e.stopPropagation();
        saveMoments(removeMoment(moments, m.id));
      });

      const seekTo = () => {
        const v = findVideo();
        if (!v) return;
        v.currentTime = m.time;
        chip.classList.remove('btr-mom-ping');
        requestAnimationFrame(() => chip.classList.add('btr-mom-ping'));
        showToast(`已跳转 · ${formatTime(m.time)}${m.note ? ' ' + m.note : ''}`);
      };
      chip.addEventListener('click', seekTo);
      chip.addEventListener('keydown', e => {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); seekTo(); }
      });

      chip.append(badge, text, del);
      listEl.append(chip);
    }
  }

  function ensurePopover() {
    if (popEl && popEl.isConnected) return popEl;
    popEl = document.createElement('div');
    popEl.id = 'btr-moments-pop';
    popEl.dataset.btrFlowOwned = '';
    popEl.hidden = true;

    const head = document.createElement('div');
    head.className = 'btr-mom-head';
    head.innerHTML = '<span class="btr-mom-heading">精彩时刻</span><span class="btr-mom-now">00:00</span>';

    const form = document.createElement('form');
    form.className = 'btr-mom-form';
    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'btr-mom-input';
    input.placeholder = '写一句备注（可选）…';
    input.maxLength = 80;

    const addBtn = document.createElement('button');
    addBtn.type = 'submit';
    addBtn.className = 'btr-mom-add';
    addBtn.textContent = '记下此刻';
    form.append(input, addBtn);

    form.addEventListener('submit', e => {
      e.preventDefault();
      const v = findVideo();
      if (!v) { showToast('未找到视频', 'warn'); return; }
      const note = input.value.trim();
      const t = v.currentTime;
      saveMoments(addMoment(moments, {time: t, note, createdAt: Date.now()}));
      input.value = '';
      showToast(`已保存时刻 · ${formatTime(t)}`);
    });

    const list = document.createElement('div');
    list.className = 'btr-mom-list';

    popEl.append(head, form, list);
    if (dockEl) dockEl.append(popEl);
    renderMomentsList();
    return popEl;
  }

  function togglePopover(force) {
    const p = ensurePopover();
    popOpen = force == null ? !popOpen : !!force;
    p.hidden = !popOpen;
    if (popOpen) {
      const v = findVideo();
      const timeEl = p.querySelector('.btr-mom-now');
      if (timeEl) timeEl.textContent = formatTime(v ? v.currentTime : 0);
      renderMomentsList();
    }
    updateDockBadges();
  }

  /* ---------- Micro-toolbar Dock ---------- */
  function updateDockBadges() {
    if (!dockEl) return;
    dockEl.dataset.expanded = expanded ? '1' : '0';
    const countEl = dockEl.querySelector('.btr-dock-count');
    if (countEl) {
      countEl.textContent = moments.length ? String(moments.length) : '';
      countEl.hidden = !moments.length;
    }
    const momBtn = dockEl.querySelector('[data-act="moments"]');
    if (momBtn) momBtn.setAttribute('aria-expanded', String(popOpen));

    const abBtn = dockEl.querySelector('[data-act="ab"]');
    if (abBtn) {
      abBtn.dataset.state = abState.status;
      abBtn.title = abState.status === 'idle' ? 'A-B 循环：点击设 A 点' :
        abState.status === 'hasA' ? `A 点 ${formatTime(abState.a)}：点击设 B 点` :
        `循环中 ${formatTime(abState.a)} ⇄ ${formatTime(abState.b)}：点击取消`;
    }

    const rangePill = dockEl.querySelector('.btr-ab-range');
    if (rangePill) {
      if (abState.status === 'active') {
        rangePill.hidden = false;
        rangePill.querySelector('.btr-ab-text').textContent = `${formatTime(abState.a)} ⇄ ${formatTime(abState.b)}`;
      } else if (abState.status === 'hasA') {
        rangePill.hidden = false;
        rangePill.querySelector('.btr-ab-text').textContent = `A ${formatTime(abState.a)} → B`;
      } else {
        rangePill.hidden = true;
      }
    }

    const ambiBtn = dockEl.querySelector('[data-act="ambilight"]');
    const ambiApi = root.__BTR_AMBILIGHT__;
    if (ambiBtn && ambiApi) {
      const on = ambiApi.isEnabled();
      ambiBtn.setAttribute('aria-pressed', String(on));
      ambiBtn.dataset.active = on ? '1' : '0';
    }

    const bgBtn = dockEl.querySelector('[data-act="bg-cinema"]');
    const bgApi = root.__BTR_BG_CINEMA__;
    if (bgBtn) {
      const avail = !!(bgApi && bgApi.isAvailable());
      bgBtn.hidden = !avail;
      if (avail) {
        const on = bgApi.isActive();
        bgBtn.setAttribute('aria-pressed', String(on));
        bgBtn.dataset.active = on ? '1' : '0';
      }
    }
  }

  function ensureDock() {
    if (!isWatchOrBangumi()) {
      if (dockEl) dockEl.hidden = true;
      return;
    }
    if (dockEl && dockEl.isConnected) {
      dockEl.hidden = false;
      updateDockBadges();
      return;
    }
    dockEl = document.createElement('div');
    dockEl.id = 'btr-moments-dock';
    dockEl.dataset.btrFlowOwned = '';
    dockEl.dataset.expanded = expanded ? '1' : '0';

    const rangePill = document.createElement('div');
    rangePill.className = 'btr-ab-range';
    rangePill.hidden = true;
    const rangeText = document.createElement('span');
    rangeText.className = 'btr-ab-text';
    const rangeClear = document.createElement('button');
    rangeClear.type = 'button';
    rangeClear.className = 'btr-ab-clear';
    rangeClear.setAttribute('aria-label', '关闭 A-B 循环');
    rangeClear.textContent = '×';
    rangeClear.addEventListener('click', e => { e.stopPropagation(); clearABLoop(); });
    rangePill.append(rangeText, rangeClear);

    const bar = document.createElement('div');
    bar.className = 'btr-dock-bar';

    const mkBtn = (act, label, svg) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'btr-dock-btn';
      b.dataset.act = act;
      b.innerHTML = svg + `<span class="btr-dock-label">${label}</span>`;
      return b;
    };

    const snapBtn = mkBtn('snap', '截帧',
      '<svg viewBox="0 0 20 20" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3.5 7.2A2 2 0 0 1 5.5 5.2h1.4l1-1.7h4.2l1 1.7h1.4a2 2 0 0 1 2 2v7.3a2 2 0 0 1-2 2h-9a2 2 0 0 1-2-2V7.2Z"/><circle cx="10" cy="10.8" r="2.6"/></svg>');
    snapBtn.addEventListener('click', handleSnapClick);

    const momBtn = mkBtn('moments', '书签',
      '<svg viewBox="0 0 20 20" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5.5 3.5h9a1 1 0 0 1 1 1v12l-5.5-3.2L4.5 16.5v-12a1 1 0 0 1 1-1Z"/></svg>');
    const badge = document.createElement('span');
    badge.className = 'btr-dock-count';
    badge.hidden = true;
    momBtn.append(badge);
    momBtn.addEventListener('click', () => togglePopover());

    const abBtn = mkBtn('ab', 'A-B',
      '<svg viewBox="0 0 20 20" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14.5 4.5 17 7l-2.5 2.5"/><path d="M3 10.5V9a2 2 0 0 1 2-2h12"/><path d="M5.5 15.5 3 13l2.5-2.5"/><path d="M17 9.5V11a2 2 0 0 1-2 2H3"/></svg>');
    abBtn.addEventListener('click', handleABClick);

    const ambiBtn = mkBtn('ambilight', '流光',
      '<svg viewBox="0 0 20 20" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10 2.5v2.2M10 15.3v2.2M4.7 4.7l1.5 1.5M13.8 13.8l1.5 1.5M2.5 10h2.2M15.3 10h2.2M4.7 15.3l1.5-1.5M13.8 6.2l1.5-1.5"/><circle cx="10" cy="10" r="3"/></svg>');
    ambiBtn.addEventListener('click', () => {
      const api = root.__BTR_AMBILIGHT__;
      if (!api) return;
      const next = api.toggle();
      updateDockBadges();
      showToast(next ? '已开启动态流光背光' : '已关闭动态流光背光');
    });

    const bgBtn = mkBtn('bg-cinema', '影院',
      '<svg viewBox="0 0 20 20" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2.5" y="4.5" width="15" height="11" rx="2.5"/><path d="M6.5 15.5v1.5M13.5 15.5v1.5"/></svg>');
    bgBtn.hidden = true;
    bgBtn.addEventListener('click', () => {
      const api = root.__BTR_BG_CINEMA__;
      if (api) api.toggle();
    });

    const toggleBtn = document.createElement('button');
    toggleBtn.type = 'button';
    toggleBtn.className = 'btr-dock-toggle';
    toggleBtn.setAttribute('aria-label', '展开或收起观影工具');
    toggleBtn.innerHTML =
      '<svg viewBox="0 0 20 20" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
      '<circle cx="5" cy="10" r="1.4" fill="currentColor" stroke="none"/>' +
      '<circle cx="10" cy="10" r="1.4" fill="currentColor" stroke="none"/>' +
      '<circle cx="15" cy="10" r="1.4" fill="currentColor" stroke="none"/>' +
      '</svg><span class="btr-dock-toggle-text">观影</span>';
    toggleBtn.addEventListener('click', () => {
      expanded = !expanded;
      if (!expanded && popOpen) togglePopover(false);
      updateDockBadges();
    });

    const tools = document.createElement('div');
    tools.className = 'btr-dock-tools';
    tools.append(snapBtn, momBtn, abBtn, ambiBtn, bgBtn);

    bar.append(tools, toggleBtn);
    dockEl.append(rangePill, bar);
    if (document.body) document.body.append(dockEl);
    ensurePopover();
    updateDockBadges();
  }

  function onDocumentPointerDown(e) {
    if (!popOpen || !dockEl) return;
    if (!dockEl.contains(e.target)) togglePopover(false);
  }

  function onRouteCheck() {
    if (location.href !== lastHref) {
      lastHref = location.href;
      const nextKey = extractMediaKey(location.href);
      if (nextKey !== mediaKey) {
        mediaKey = nextKey;
        abState = abClear();
        syncABTimer();
        dismissSnap();
        if (popOpen) togglePopover(false);
        loadMoments();
      }
    }
    findVideo();
    ensureDock();
  }

  function cleanup() {
    stopABTimer();
    dismissSnap();
    if (domWatch) { domWatch.disconnect(); domWatch = null; }
  }

  root.__BTR_AMBILIGHT__?.onChange(updateDockBadges);
  root.__BTR_BG_CINEMA__?.onChange(updateDockBadges);
  document.addEventListener('pointerdown', onDocumentPointerDown, {passive: true});
  document.addEventListener('btr-surface-ready', onRouteCheck, {passive: true});
  addEventListener('popstate', onRouteCheck, {passive: true});
  addEventListener('pagehide', cleanup);

  if (typeof MutationObserver === 'function' && document.body) {
    let scheduled = 0;
    domWatch = new MutationObserver(() => {
      if (scheduled) return;
      scheduled = setTimeout(() => {
        scheduled = 0;
        onRouteCheck();
      }, 360);
    });
    domWatch.observe(document.body, {childList: true, subtree: true});
  }

  ensureDock();
  loadMoments();

  root.__BTR_MOMENTS__ = Object.freeze({
    snap: handleSnapClick,
    togglePopover,
    toggleAB: handleABClick,
    clearAB: clearABLoop,
    getABState: () => ({...abState}),
    getMoments: () => [...moments]
  });
})(globalThis);
