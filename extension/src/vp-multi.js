// 同屏多看（页内）：把页面上的几个 <video> 摆进一个全屏网格。
// 能 captureStream 的走镜像（不碰页面 DOM）；跨源不可捕获的走搬移（原位留占位，关闭时原样放回）。
// 由 chrome.scripting.executeScript 注入隔离世界，依赖 vp-multi-core.js 先注入。
(function () {
  'use strict';
  if (globalThis.__BTR_VP_MULTI__) return;

  const SPRING = 'linear(0,0.04,0.135,0.257,0.385,0.508,0.618,0.713,0.792,0.855,0.903,0.94,0.966,0.985,0.997,1.005,1.009,1.011,1.011,1.01,1.009,1.008,1.007,1.005,1.004,1.003,1.002,1.001,1)';
  const SPRING_MS = 580, STAGGER = 30, FADE_MS = 200;
  const BAR = 48, PAD = 12, GAP = 8;
  const LAYOUT_BUTTONS = [['2x2', '2×2'], ['1+3', '1+3'], ['3x3', '3×3'], ['auto', '自动']];
  const FONT = '-apple-system,"PingFang SC","Hiragino Sans GB","Microsoft YaHei",sans-serif';

  const CSS = `
:host{all:initial}
*{box-sizing:border-box}
.root{position:fixed;inset:0;background:#101115;color:#f4f3f0;font:400 13px/1.4 ${FONT};-webkit-font-smoothing:antialiased;opacity:0;transition:opacity ${FADE_MS}ms ease-out;outline:none;user-select:none;-webkit-user-select:none}
.root.on{opacity:1}
.bar{position:absolute;left:0;right:0;top:0;height:${BAR}px;display:grid;grid-template-columns:1fr auto 1fr;align-items:center;padding:0 ${PAD}px;border-bottom:1px solid rgba(255,255,255,.12)}
.title{font-weight:600;font-size:13px;letter-spacing:.02em}
.title span{font-weight:400;color:rgba(244,243,240,.56);margin-left:6px;font-variant-numeric:tabular-nums}
.seg{display:flex;gap:2px;padding:2px;border:1px solid rgba(255,255,255,.12);border-radius:8px}
.acts{display:flex;justify-content:flex-end;gap:6px}
button{all:unset;box-sizing:border-box;height:28px;padding:0 12px;border-radius:6px;font:500 13px/28px ${FONT};color:rgba(244,243,240,.72);cursor:pointer;white-space:nowrap;transition:background-color 140ms ease-out,color 140ms ease-out}
button:hover{background:rgba(255,255,255,.08);color:#f4f3f0}
button:focus-visible{box-shadow:0 0 0 1px rgba(244,243,240,.6)}
.seg button{height:24px;line-height:24px;padding:0 10px;font-variant-numeric:tabular-nums}
.seg button[aria-pressed="true"]{background:rgba(255,255,255,.14);color:#f4f3f0}
.acts button{border:1px solid rgba(255,255,255,.12)}
.stage{position:absolute;left:${PAD}px;right:${PAD}px;top:${BAR + PAD}px;bottom:${PAD}px}
.cell{position:absolute;border-radius:8px;background:#000;overflow:hidden;cursor:pointer;outline:2px solid transparent;outline-offset:0;transition:outline-color 160ms ease-out}
.cell.focus{outline-color:#fb7299}
.cell[hidden]{display:none}
.media{position:absolute;inset:0}
.media>video{position:absolute!important;inset:0!important;left:0!important;top:0!important;width:100%!important;height:100%!important;min-width:0!important;min-height:0!important;max-width:none!important;max-height:none!important;margin:0!important;padding:0!important;border:0!important;transform:none!important;object-fit:contain!important;opacity:1!important;visibility:visible!important;display:block!important;background:#000!important;filter:none!important;clip-path:none!important}
.hit{position:absolute;inset:0;border-radius:8px;box-shadow:inset 0 0 0 1px rgba(255,255,255,.12)}
.label{position:absolute;left:8px;bottom:8px;display:flex;gap:6px;align-items:baseline;padding:2px 7px;border-radius:4px;background:rgba(16,17,21,.72);font:500 12px/18px ${FONT};color:#f4f3f0;font-variant-numeric:tabular-nums;pointer-events:none}
.label b{font-weight:600}
.label i{font-style:normal;color:rgba(244,243,240,.64)}
@media (prefers-reduced-motion:reduce){.root,.cell,button{transition:none!important}}
`;

  let current = null;

  const core = () => globalThis.__BTR_VP_MULTI_CORE__;
  const reducedMotion = () => { try { return matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (_) { return false; } };
  const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
  const playing = v => !v.paused && !v.ended;
  const safePlay = v => { try { const p = v.play(); if (p && p.catch) p.catch(() => {}); } catch (_) { /* ignore */ } };

  // Same box as the video: size locked, margins/position/flex/grid placement copied.
  const COPY = ['position', 'top', 'right', 'bottom', 'left', 'float', 'clear', 'box-sizing', 'vertical-align',
    'margin-top', 'margin-right', 'margin-bottom', 'margin-left',
    'padding-top', 'padding-right', 'padding-bottom', 'padding-left',
    'border-top-width', 'border-right-width', 'border-bottom-width', 'border-left-width',
    'flex-grow', 'flex-shrink', 'flex-basis', 'align-self', 'justify-self', 'order',
    'grid-row-start', 'grid-row-end', 'grid-column-start', 'grid-column-end', 'transform', 'z-index'];
  function makePlaceholder(v) {
    const cs = getComputedStyle(v), ph = document.createElement('div');
    ph.setAttribute('data-btr-vp-placeholder', '');
    ph.setAttribute('aria-hidden', 'true');
    const s = ph.style;
    let display = cs.display;
    if (display === 'inline') display = 'inline-block';
    s.setProperty('display', display, 'important');
    for (const p of COPY) s.setProperty(p, cs.getPropertyValue(p), 'important');
    for (const side of ['top', 'right', 'bottom', 'left']) {
      s.setProperty('border-' + side + '-style', cs.getPropertyValue('border-' + side + '-style') === 'none' ? 'none' : 'solid', 'important');
      s.setProperty('border-' + side + '-color', 'transparent', 'important');
    }
    for (const [p, v2] of [['width', cs.width], ['height', cs.height]]) {
      s.setProperty(p, v2, 'important');
      s.setProperty('min-' + p, v2, 'important');
      s.setProperty('max-' + p, v2, 'important');
    }
    s.setProperty('background', 'transparent', 'important');
    s.setProperty('pointer-events', 'none', 'important');
    return ph;
  }

  function open(opts) {
    if (current) current.close();
    const C = core();
    if (!C) throw new Error('vp-multi-core.js 未加载');
    opts = opts || {};
    const videos = Array.from(new Set(Array.from(opts.videos || []).filter(v => v && v.tagName === 'VIDEO')));
    let kind = C.KINDS.includes(opts.layout) ? opts.layout : 'auto';
    const motion = !reducedMotion();
    let closed = false, timer = 0;

    if (document.fullscreenElement && document.exitFullscreen) { try { document.exitFullscreen().catch(() => {}); } catch (_) { /* ignore */ } }

    const host = document.createElement('btr-vp-multi');
    host.setAttribute('style', 'all:initial!important;display:block!important;position:fixed!important;inset:0!important;z-index:2147483646!important;contain:strict!important');
    // Closed, so the site cannot reach in; a test fixture marks <html data-btr-vp-test> to read it from the page.
    const shadow = host.attachShadow({mode: document.documentElement.hasAttribute('data-btr-vp-test') ? 'open' : 'closed'});
    const style = el('style'); style.textContent = CSS;
    const root = el('div', 'root'); root.tabIndex = -1;
    root.setAttribute('role', 'dialog'); root.setAttribute('aria-label', '多画面');
    const bar = el('div', 'bar');
    const title = el('div', 'title', '多画面'); const count = el('span', null, String(videos.length)); title.append(count);
    const seg = el('div', 'seg'); seg.setAttribute('role', 'group'); seg.setAttribute('aria-label', '版式');
    const layoutBtns = LAYOUT_BUTTONS.map(([k, label]) => { const b = el('button', null, label); b.type = 'button'; b.dataset.kind = k; seg.append(b); return b; });
    const acts = el('div', 'acts');
    const playBtn = el('button', null, '全部暂停'); playBtn.type = 'button';
    const exitBtn = el('button', null, '退出'); exitBtn.type = 'button'; exitBtn.title = '退出（Esc）';
    acts.append(playBtn, exitBtn);
    bar.append(title, seg, acts);
    const stage = el('div', 'stage');
    root.append(bar, stage);
    shadow.append(style, root);

    // ---- cells ----
    const cells = videos.map((video, i) => {
      const cell = el('div', 'cell'), media = el('div', 'media'), hit = el('div', 'hit'), label = el('div', 'label');
      const num = el('b', null, String(i + 1)), time = el('span', null, ''), dur = el('i', null, '');
      label.append(num, time, dur);
      cell.append(media, hit, label);
      stage.append(cell);
      return {i, video, el: cell, media, time, dur, mode: null, mirror: null, rec: null, rect: null, wasMuted: video.muted};
    });

    function mirrorInto(c) {
      const v = c.video;
      if (typeof v.captureStream !== 'function') return false;
      let stream;
      try { stream = v.captureStream(); } catch (_) { return false; }
      if (!stream) return false;
      const m = document.createElement('video');
      m.muted = true; m.playsInline = true; m.autoplay = true;
      m.setAttribute('muted', ''); m.setAttribute('playsinline', '');
      m.srcObject = stream;
      c.media.append(m);
      safePlay(m);
      c.mirror = m; c.mode = 'mirror';
      return true;
    }
    function moveInto(c) {
      const v = c.video, wasPlaying = playing(v);
      const rec = {parent: v.parentNode, next: v.nextSibling, style: v.getAttribute('style'), ph: null};
      if (rec.parent) { rec.ph = makePlaceholder(v); rec.parent.insertBefore(rec.ph, v); }
      c.media.append(v); // same task as the placeholder insert: the element never leaves the document long enough to pause
      if (wasPlaying && v.paused) safePlay(v);
      c.rec = rec; c.mode = 'move';
    }
    function restore(c) {
      if (c.mirror) { try { c.mirror.pause(); } catch (_) { /* ignore */ } c.mirror.srcObject = null; c.mirror.remove(); c.mirror = null; }
      if (c.mode === 'move' && c.rec) {
        const v = c.video, rec = c.rec, wasPlaying = playing(v);
        if (rec.ph && rec.ph.parentNode) { rec.ph.parentNode.insertBefore(v, rec.ph); rec.ph.remove(); }
        else if (rec.parent && rec.parent.isConnected && (!rec.next || rec.next.parentNode === rec.parent)) rec.parent.insertBefore(v, rec.next);
        else v.remove();
        if (rec.style === null) { if (v.hasAttribute('style')) v.removeAttribute('style'); }
        else if (v.getAttribute('style') !== rec.style) v.setAttribute('style', rec.style);
        if (wasPlaying && v.paused && v.isConnected) safePlay(v);
        c.rec = null;
      }
    }
    // A capture that succeeded but never produces frames (late cross-origin taint, protected media) → move instead.
    function watchMirror(c) {
      setTimeout(() => {
        if (closed || c.mode !== 'mirror' || !c.mirror) return;
        const v = c.video;
        if (v.videoWidth > 0 && v.readyState >= 2 && c.mirror.videoWidth === 0) {
          c.mirror.srcObject = null; c.mirror.remove(); c.mirror = null;
          moveInto(c);
        }
      }, 1500);
    }

    // ---- layout ----
    let order = cells.map(c => c.i);
    function stageSize() { const r = stage.getBoundingClientRect(); return {W: r.width, H: r.height, x: r.left, y: r.top}; }
    function place(animate) {
      const {W, H, x: sx, y: sy} = stageSize();
      const rects = C.layout(kind, order.length, W, H, GAP);
      const firsts = new Map();
      if (animate) for (const c of cells) if (!c.el.hidden && c.rect) { const b = c.el.getBoundingClientRect(); firsts.set(c, {x: b.left - sx, y: b.top - sy, w: b.width, h: b.height}); }
      order.forEach((idx, slot) => {
        const c = cells[idx], r = rects[slot] || null;
        c.rect = r;
        if (!r) { c.el.hidden = true; return; }
        c.el.hidden = false;
        Object.assign(c.el.style, {left: r.x + 'px', top: r.y + 'px', width: r.w + 'px', height: r.h + 'px'});
      });
      for (const b of layoutBtns) b.setAttribute('aria-pressed', String(b.dataset.kind === kind));
      if (!animate) return;
      // FLIP: invert from where each cell is drawn now (mid-flight included), then let the transform spring back.
      const moving = [];
      for (const c of cells) {
        if (!c.rect) continue;
        const f = firsts.get(c), s = c.el.style;
        s.transition = 'none';
        s.transformOrigin = '0 0';
        if (f) s.transform = `translate(${f.x - c.rect.x}px,${f.y - c.rect.y}px) scale(${f.w / (c.rect.w || 1)},${f.h / (c.rect.h || 1)})`;
        else { s.transformOrigin = '50% 50%'; s.transform = 'scale(.96)'; s.opacity = '0'; }
        moving.push(c);
      }
      void stage.offsetWidth;
      for (const c of moving) {
        const s = c.el.style;
        s.transition = `transform ${SPRING_MS}ms ${SPRING},opacity ${FADE_MS}ms ease-out,outline-color 160ms ease-out`;
        s.transform = ''; s.opacity = '';
      }
    }

    // ---- audio focus ----
    let focusIdx = -1;
    function setFocus(idx) {
      if (!cells[idx]) return;
      focusIdx = idx;
      for (const c of cells) {
        const on = c.i === idx;
        c.el.classList.toggle('focus', on);
        if (c.video.muted !== !on) c.video.muted = !on;
      }
    }
    function initialFocus() {
      const f = cells.find(c => c.video === opts.focus) || cells.find(c => !c.video.muted && playing(c.video)) || cells.find(c => playing(c.video)) || cells[0];
      return f ? f.i : -1;
    }

    // ---- ticking labels / play button ----
    function tick() {
      for (const c of cells) {
        c.time.textContent = C.formatTime(c.video.currentTime);
        const d = c.video.duration;
        c.dur.textContent = Number.isFinite(d) && d > 0 ? '/ ' + C.formatTime(d) : '';
      }
      playBtn.textContent = C.syncPlan(cells.map(c => c.video)).action === 'pause' ? '全部暂停' : '全部播放';
    }
    function toggleAll() {
      const plan = C.syncPlan(cells.map(c => c.video));
      for (const i of plan.targets) { const v = cells[i].video; if (plan.action === 'pause') v.pause(); else safePlay(v); }
      tick();
    }

    // ---- events ----
    stage.addEventListener('click', e => { const c = cells.find(x => x.el.contains(e.target)); if (c) setFocus(c.i); });
    stage.addEventListener('dblclick', e => {
      const c = cells.find(x => x.el.contains(e.target));
      if (!c) return;
      const big = kind === '1+3' && order[0] === c.i;
      if (big) return;
      kind = '1+3';
      order = C.swapToFront(order, c.i);
      place(motion);
    });
    seg.addEventListener('click', e => { const b = e.target.closest('button'); if (b) ctl.setLayout(b.dataset.kind); });
    playBtn.addEventListener('click', toggleAll);
    exitBtn.addEventListener('click', () => ctl.close());
    const onKey = e => {
      if (closed) return;
      let handled = true;
      if (e.key === 'Escape') ctl.close();
      else if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
        const visible = order.filter(i => cells[i].rect);
        const n = C.nextFocus(visible, focusIdx, e.key === 'ArrowLeft' ? -1 : 1);
        if (n != null) setFocus(n);
      } else if (e.key === ' ' && !e.target.closest?.('button')) toggleAll();
      else handled = false;
      if (handled) { e.preventDefault(); e.stopImmediatePropagation(); }
    };
    const onResize = () => { if (!closed) place(false); };
    const swallow = e => e.stopPropagation();
    const noScroll = e => e.preventDefault();

    const ctl = {
      close() {
        if (closed) return;
        closed = true;
        if (current === ctl) current = null;
        clearInterval(timer);
        window.removeEventListener('keydown', onKey, true);
        window.removeEventListener('resize', onResize);
        for (const c of cells) restore(c);
        for (const c of cells) if (c.video.muted !== c.wasMuted) c.video.muted = c.wasMuted;
        if (prevFocus && prevFocus.isConnected && typeof prevFocus.focus === 'function') { try { prevFocus.focus({preventScroll: true}); } catch (_) { /* ignore */ } }
        if (motion) { root.classList.remove('on'); setTimeout(() => host.remove(), FADE_MS); } else host.remove();
        if (typeof opts.onClose === 'function') { try { opts.onClose(); } catch (_) { /* caller's problem */ } }
      },
      setLayout(k) {
        if (closed || !C.KINDS.includes(k)) return;
        kind = k;
        place(motion);
      },
      cells() {
        const s = closed ? null : stageSize();
        return cells.map(c => ({video: c.video, mode: c.mode, rect: c.rect && s ? {x: c.rect.x + s.x, y: c.rect.y + s.y, w: c.rect.w, h: c.rect.h} : null}));
      },
      focused() { return cells[focusIdx] ? cells[focusIdx].video : null; }
    };

    // ---- go ----
    const prevFocus = document.activeElement;
    (document.documentElement || document.body).appendChild(host);
    for (const c of cells) { if (!mirrorInto(c)) moveInto(c); else watchMirror(c); }
    for (const t of ['click', 'dblclick', 'mousedown', 'mouseup', 'pointerdown', 'pointerup', 'contextmenu', 'keyup', 'keypress']) host.addEventListener(t, swallow);
    host.addEventListener('wheel', noScroll, {passive: false});
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('resize', onResize);
    place(false);
    setFocus(initialFocus());
    tick();
    timer = setInterval(tick, 250);
    try { root.focus({preventScroll: true}); } catch (_) { /* ignore */ }

    if (motion) {
      for (const c of cells) { const s = c.el.style; s.transformOrigin = '50% 50%'; s.transform = 'scale(.96)'; s.opacity = '0'; s.transition = 'none'; }
      void root.offsetWidth;
      root.classList.add('on');
      let k = 0;
      for (const i of order) {
        const c = cells[i];
        if (!c.rect) continue;
        const d = (k++) * STAGGER, s = c.el.style;
        s.transition = `transform ${SPRING_MS}ms ${SPRING} ${d}ms,opacity ${FADE_MS}ms ease-out ${d}ms,outline-color 160ms ease-out`;
        s.transform = ''; s.opacity = '';
      }
    } else root.classList.add('on');

    current = ctl;
    return ctl;
  }

  globalThis.__BTR_VP_MULTI__ = {open, isOpen: () => !!current};
})();
