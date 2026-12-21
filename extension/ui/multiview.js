// 同屏多看 · 扩展页：贴地址、选本地文件、从标签页挑视频，网格同屏播放。
(function () {
  'use strict';
  const C = globalThis.__BTR_VP_MULTI_CORE__;
  const $ = id => document.getElementById(id);
  const GAP = 8, SPRING_MS = 580, FADE_MS = 200, STAGGER = 30;
  const SPRING = getComputedStyle(document.documentElement).getPropertyValue('--spring').trim() || 'ease-out';
  const LAYOUT_KEY = 'btr.vpMulti.layout';
  const QUEUE_KEY = 'vpMultiQueue';
  const hasChrome = typeof chrome !== 'undefined' && chrome && chrome.runtime && chrome.runtime.id;
  const motion = () => !matchMedia('(prefers-reduced-motion: reduce)').matches;

  const stage = $('stage'), empty = $('empty'), count = $('count'), playAll = $('playAll');
  const sheet = $('sheet'), addToggle = $('addToggle'), urls = $('urls'), status = $('status'), tabList = $('tabList');
  const layoutBtns = Array.from(document.querySelectorAll('#layouts button'));

  let kind = 'auto';
  try { const k = localStorage.getItem(LAYOUT_KEY); if (C.KINDS.includes(k)) kind = k; } catch (_) { /* private mode */ }
  const items = []; // display order
  let focused = null, seq = 0;

  // ---------- helpers ----------
  const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
  function say(text) { status.textContent = text || ''; }
  const probe = document.createElement('video');
  const canHls = () => !!probe.canPlayType('application/vnd.apple.mpegurl');
  function safePlay(v) {
    let p;
    try { p = v.play(); } catch (_) { return; }
    // No user gesture yet (queue on load): fall back to muted playback; a click on the cell brings the sound back.
    if (p && p.catch) p.catch(() => { if (!v.muted) { v.muted = true; v.play().catch(() => {}); } });
  }

  // ---------- items ----------
  function add(spec) {
    const src = String(spec.src || '');
    if (!src) return null;
    if (!spec.file && items.some(it => it.src === src)) { say('这个视频已经在里面了'); return null; }
    if (C.mediaKind(spec.name || src) === 'm3u8' && !canHls()) { say('这个浏览器不能直接播放 m3u8'); return null; }
    const it = {id: ++seq, src, title: spec.title || '', time: Number(spec.time) || 0, objectUrl: spec.file ? src : null, volumeUntil: 0};
    const cell = el('div', 'cell'), v = document.createElement('video');
    v.playsInline = true; v.preload = 'auto'; v.muted = true; v.loop = false;
    const hit = el('div', 'hit'), label = el('div', 'label'), err = el('div', 'err');
    it.num = el('b'); it.clock = el('span'); it.dur = el('i'); it.name = el('em');
    label.append(it.num, it.clock, it.dur, it.name);
    const x = el('button', 'x', '×'); x.type = 'button'; x.title = '移除'; x.setAttribute('aria-label', '移除');
    cell.append(v, hit, label, err, x);
    Object.assign(it, {el: cell, video: v, err, rect: null});
    v.addEventListener('loadedmetadata', () => { if (it.time > 0 && it.time < (v.duration || Infinity)) v.currentTime = it.time; }, {once: true});
    v.addEventListener('error', () => { err.textContent = '这个地址播放不了'; });
    x.addEventListener('click', e => { e.stopPropagation(); remove(it); });
    cell.addEventListener('click', () => setFocus(it, true));
    cell.addEventListener('dblclick', e => { if (e.target === x) return; toFront(it); });
    cell.addEventListener('wheel', e => {
      e.preventDefault();
      v.volume = C.wheelVolume(v.volume, e.deltaY);
      it.volumeUntil = Date.now() + 1200;
      tick();
    }, {passive: false});
    v.src = src;
    stage.append(cell);
    items.push(it);
    if (!focused) setFocus(it, false); else v.muted = true;
    safePlay(v);
    place(true);
    return it;
  }
  function remove(it) {
    const i = items.indexOf(it);
    if (i < 0) return;
    items.splice(i, 1);
    it.video.pause();
    it.video.removeAttribute('src'); it.video.load();
    if (it.objectUrl) URL.revokeObjectURL(it.objectUrl);
    it.el.remove();
    if (focused === it) { focused = null; if (items[0]) setFocus(items[Math.min(i, items.length - 1)], false); }
    place(true);
  }
  function setFocus(it, gesture) {
    focused = it;
    for (const o of items) {
      const on = o === it;
      o.el.classList.toggle('focus', on);
      o.video.muted = !on;
    }
    if (gesture && it.video.paused) safePlay(it.video);
  }
  function toFront(it) {
    const i = items.indexOf(it);
    if (kind === '1+3' && i === 0) return;
    if (i > 0) { items[i] = items[0]; items[0] = it; }
    setKind('1+3');
  }

  // ---------- layout ----------
  function setKind(k) {
    if (!C.KINDS.includes(k)) return;
    kind = k;
    try { localStorage.setItem(LAYOUT_KEY, k); } catch (_) { /* ignore */ }
    place(true);
  }
  function place(animate) {
    animate = animate && motion();
    const sr = stage.getBoundingClientRect();
    const rects = C.layout(kind, items.length, sr.width, sr.height, GAP);
    const firsts = new Map();
    if (animate) for (const it of items) if (it.rect && !it.el.hidden) { const b = it.el.getBoundingClientRect(); firsts.set(it, {x: b.left - sr.left, y: b.top - sr.top, w: b.width, h: b.height}); }
    items.forEach((it, slot) => {
      const r = rects[slot] || null;
      it.rect = r;
      it.el.hidden = !r;
      if (r) Object.assign(it.el.style, {left: r.x + 'px', top: r.y + 'px', width: r.w + 'px', height: r.h + 'px'});
    });
    for (const b of layoutBtns) b.setAttribute('aria-pressed', String(b.dataset.kind === kind));
    empty.hidden = items.length > 0;
    count.textContent = String(items.length);
    tick();
    if (!animate) return;
    const moving = [];
    let fresh = 0;
    for (const it of items) {
      if (!it.rect) continue;
      const f = firsts.get(it), s = it.el.style;
      s.transition = 'none';
      if (f) { s.transformOrigin = '0 0'; s.transform = `translate(${f.x - it.rect.x}px,${f.y - it.rect.y}px) scale(${f.w / (it.rect.w || 1)},${f.h / (it.rect.h || 1)})`; moving.push([it, 0]); }
      else { s.transformOrigin = '50% 50%'; s.transform = 'scale(.96)'; s.opacity = '0'; moving.push([it, (fresh++) * STAGGER]); }
    }
    void stage.offsetWidth;
    for (const [it, d] of moving) {
      const s = it.el.style;
      s.transition = `transform ${SPRING_MS}ms ${SPRING} ${d}ms,opacity ${FADE_MS}ms ease-out ${d}ms,outline-color 160ms ease-out`;
      s.transform = ''; s.opacity = '';
    }
  }

  // ---------- ticking ----------
  function tick() {
    const now = Date.now();
    items.forEach((it, i) => {
      const v = it.video, d = v.duration;
      it.num.textContent = String(i + 1);
      it.clock.textContent = C.formatTime(v.currentTime);
      it.dur.textContent = Number.isFinite(d) && d > 0 ? '/ ' + C.formatTime(d) : '';
      it.name.textContent = now < it.volumeUntil ? '音量 ' + Math.round(v.volume * 100) + '%' : it.title;
    });
    playAll.textContent = C.syncPlan(items.map(it => it.video)).action === 'pause' ? '全部暂停' : '全部播放';
  }
  function toggleAll() {
    const plan = C.syncPlan(items.map(it => it.video));
    for (const i of plan.targets) { const v = items[i].video; if (plan.action === 'pause') v.pause(); else safePlay(v); }
    tick();
  }

  // ---------- sheet ----------
  function setSheet(open) {
    sheet.hidden = !open;
    addToggle.setAttribute('aria-expanded', String(open));
    if (open) setTimeout(() => urls.focus({preventScroll: true}), 30);
  }
  function addUrls() {
    const {ok, bad} = C.parseUrlLines(urls.value);
    let added = 0, hlsBlocked = false;
    for (const o of ok) {
      if (o.kind === 'm3u8' && !canHls()) { hlsBlocked = true; continue; }
      if (add({src: o.src, title: titleFromUrl(o.src)})) added++;
    }
    if (hlsBlocked) say('这个浏览器不能直接播放 m3u8');
    else if (bad.length) say('这几行不是 http(s) 地址：' + bad.slice(0, 3).join('，') + (bad.length > 3 ? ' 等' : ''));
    else if (added) say('');
    if (added) { urls.value = bad.join('\n'); if (!bad.length && !hlsBlocked) setSheet(false); }
  }
  function titleFromUrl(src) {
    try { const u = new URL(src); return decodeURIComponent(u.pathname.split('/').filter(Boolean).pop() || u.hostname); } catch (_) { return src; }
  }
  function addFiles(list) {
    let n = 0;
    for (const f of Array.from(list || [])) {
      if (f.type && !f.type.startsWith('video/') && !/\.(mkv|mov|m4v|mp4|webm|m3u8)$/i.test(f.name)) continue;
      if (add({src: URL.createObjectURL(f), title: f.name, name: f.name, file: true})) n++;
    }
    if (n) setSheet(false);
  }

  // ---------- from tabs ----------
  function ask(tabId) {
    return new Promise(resolve => {
      let done = false;
      const t = setTimeout(() => { done = true; resolve(null); }, 600);
      try {
        chrome.tabs.sendMessage(tabId, {type: 'vp-list'}, r => {
          void chrome.runtime.lastError;
          if (done) return;
          done = true; clearTimeout(t); resolve(r || null);
        });
      } catch (_) { if (!done) { done = true; clearTimeout(t); resolve(null); } }
    });
  }
  async function listTabs() {
    if (!hasChrome || !chrome.tabs) { say('只有在扩展里打开这个页面时才能读取标签页'); return; }
    say('正在找视频…');
    tabList.hidden = true; tabList.textContent = '';
    let tabs = [];
    try { tabs = await chrome.tabs.query({}); } catch (_) { tabs = []; }
    const self = await new Promise(r => { try { chrome.tabs.getCurrent(t => { void chrome.runtime.lastError; r(t || null); }); } catch (_) { r(null); } });
    tabs = tabs.filter(t => t.id != null && (!self || t.id !== self.id) && !/^(chrome|edge|chrome-extension|about|devtools):/.test(t.url || ''));
    const answers = await Promise.all(tabs.map(t => ask(t.id).then(r => [t, r])));
    let n = 0;
    for (const [tab, r] of answers) {
      const vids = r && Array.isArray(r.videos) ? r.videos : [];
      for (const v of vids) {
        if (!v || !/^https?:/i.test(String(v.src || ''))) continue;
        n++;
        const li = el('li'), b = el('button'), t = el('span', 't', v.title || tab.title || titleFromUrl(v.src));
        let host = '';
        try { host = new URL(tab.url || v.src).hostname; } catch (_) { /* ignore */ }
        t.append(el('small', null, host));
        const d = Number(v.duration);
        b.append(t, el('span', 'd', Number.isFinite(d) && d > 0 ? C.formatTime(d) : '直播'));
        b.type = 'button';
        if (items.some(it => it.src === v.src)) b.disabled = true;
        b.addEventListener('click', () => {
          if (add({src: v.src, title: v.title || tab.title || '', time: v.time})) b.disabled = true;
        });
        li.append(b); tabList.append(li);
      }
    }
    tabList.hidden = n === 0;
    say(n ? '' : '打开的标签页里没有能直接添加的视频');
  }

  // ---------- queue from the in-page menu ----------
  function takeQueue(list) {
    if (!Array.isArray(list) || !list.length) return;
    for (const q of list) if (q && /^https?:/i.test(String(q.src || ''))) add({src: q.src, title: q.title, time: q.time});
    try { chrome.storage.local.remove(QUEUE_KEY); } catch (_) { /* ignore */ }
  }
  function readQueue() {
    return new Promise(resolve => {
      if (!hasChrome || !chrome.storage) { resolve(); return; }
      try { chrome.storage.local.get(QUEUE_KEY, r => { void chrome.runtime.lastError; takeQueue(r && r[QUEUE_KEY]); resolve(); }); } catch (_) { resolve(); }
    });
  }

  // ---------- wiring ----------
  for (const b of layoutBtns) b.addEventListener('click', () => setKind(b.dataset.kind));
  playAll.addEventListener('click', toggleAll);
  addToggle.addEventListener('click', () => setSheet(sheet.hidden));
  $('addUrls').addEventListener('click', addUrls);
  urls.addEventListener('keydown', e => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); addUrls(); } });
  $('pickFiles').addEventListener('click', () => $('files').click());
  $('files').addEventListener('change', e => { addFiles(e.target.files); e.target.value = ''; });
  $('fromTabs').addEventListener('click', listTabs);
  document.addEventListener('keydown', e => {
    const typing = e.target.closest && e.target.closest('textarea,input');
    if (e.key === 'Escape' && !sheet.hidden) { setSheet(false); e.preventDefault(); return; }
    if (typing) return;
    if (e.key === ' ' && !(e.target.closest && e.target.closest('button'))) { e.preventDefault(); toggleAll(); }
    else if ((e.key === 'ArrowRight' || e.key === 'ArrowLeft') && items.length) {
      const visible = items.filter(it => it.rect);
      const n = C.nextFocus(visible, focused, e.key === 'ArrowLeft' ? -1 : 1);
      if (n) setFocus(n, true);
      e.preventDefault();
    }
  });
  let dragDepth = 0;
  const hasFiles = e => e.dataTransfer && Array.from(e.dataTransfer.types || []).some(t => t === 'Files' || t === 'text/uri-list');
  document.addEventListener('dragenter', e => { if (!hasFiles(e)) return; dragDepth++; $('drop').hidden = false; e.preventDefault(); });
  document.addEventListener('dragover', e => { if (hasFiles(e)) e.preventDefault(); });
  document.addEventListener('dragleave', () => { dragDepth = Math.max(0, dragDepth - 1); if (!dragDepth) $('drop').hidden = true; });
  document.addEventListener('drop', e => {
    e.preventDefault(); dragDepth = 0; $('drop').hidden = true;
    const dt = e.dataTransfer;
    if (dt.files && dt.files.length) addFiles(dt.files);
    else { const text = dt.getData('text/uri-list') || dt.getData('text/plain'); for (const o of C.parseUrlLines(text).ok) add({src: o.src, title: titleFromUrl(o.src)}); }
  });
  window.addEventListener('resize', () => place(false));
  window.addEventListener('pagehide', () => { for (const it of items) if (it.objectUrl) URL.revokeObjectURL(it.objectUrl); });
  if (hasChrome && chrome.storage && chrome.storage.onChanged) {
    chrome.storage.onChanged.addListener((ch, area) => { if (area === 'local' && ch[QUEUE_KEY] && Array.isArray(ch[QUEUE_KEY].newValue)) takeQueue(ch[QUEUE_KEY].newValue); });
  }
  setInterval(tick, 250);

  place(false);
  readQueue().then(() => { if (!items.length) setSheet(true); });
})();
