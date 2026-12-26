/* 通用播放器 · 取帧 — a contact sheet of the video: N evenly spaced frames, or one per scene change.
 * A muted copy of the video does the seeking when the video has a direct file URL, so playback is not disturbed;
 * stream-only videos (MSE/blob) are sampled in place and put back where they were. Click a frame to jump there;
 * 保存图片 draws the sheet with time labels into one PNG. Other sites' media can be shown but not exported (the browser
 * taints the canvas); the sheet says so instead of failing. */
(function () {
  'use strict';
  if (globalThis.__BTR_VP_STRIP__) return;
  const sheets = new WeakMap();

  const wait = (el, ev, ms, signal) => new Promise(res => {
    if (signal.aborted) { res(false); return; }
    const done = ok => { clearTimeout(t); signal.removeEventListener('abort', off); el.removeEventListener(ev, on); el.removeEventListener('error', off); res(ok); };
    const on = () => done(true), off = () => done(false), t = setTimeout(() => done(false), ms);
    signal.addEventListener('abort', off, {once: true});
    el.addEventListener(ev, on, {once: true});
    el.addEventListener('error', off, {once: true});
  });
  async function seek(el, t, signal) {
    if (Math.abs(el.currentTime - t) < 0.01 && el.readyState >= 2) return true;
    const p = wait(el, 'seeked', 5000, signal);
    el.currentTime = t;
    return p;
  }

  function build(ctx) {
    const root = ctx.root;
    const el = document.createElement('div');
    el.className = 'sheet';
    el.setAttribute('role', 'dialog');
    el.setAttribute('aria-label', '取帧');
    el.innerHTML = `<header><strong>取帧</strong>
<div class="seg" data-g="mode"><button class="chip" data-mode="even" aria-pressed="true">均匀</button><button class="chip" data-mode="scene" aria-pressed="false">按场景</button></div>
<div class="seg" data-g="n">${[8, 16, 24, 36].map(n => `<button class="chip" data-n="${n}" aria-pressed="${n === 16}">${n}</button>`).join('')}</div>
<span class="grow" style="flex:1"></span><button class="tool primary" data-x="save">保存图片</button><button class="tool" data-x="copy">复制</button><button class="tool" data-x="close" aria-label="关闭">关闭</button></header>
<div class="progress-line"><i></i></div><div class="frames"></div><p class="note" style="margin:0 12px 10px"></p>`;
    root.append(el);
    const s = {ctx, el, n: 16, mode: 'even', frames: [], run: 0, origin: null, tainted: false, ratio: 16 / 9};
    el.addEventListener('pointerdown', e => e.stopPropagation());
    el.addEventListener('wheel', e => e.stopPropagation(), {passive: true});
    el.addEventListener('click', e => {
      e.stopPropagation();
      const b = e.target.closest('button');
      if (!b) return;
      if (b.dataset.mode) { s.mode = b.dataset.mode; mark(el, 'mode', b); run(s); }
      else if (b.dataset.n) { s.n = +b.dataset.n; mark(el, 'n', b); run(s); }
      else if (b.dataset.x === 'close') close(s);
      else if (b.dataset.x === 'save') save(s, false);
      else if (b.dataset.x === 'copy') save(s, true);
      else if (b.dataset.t) {
        if (s.origin) s.origin.t = +b.dataset.t; else ctx.video.currentTime = +b.dataset.t;
        close(s);
        ctx.poke();
      }
    });
    ctx.onDestroy(() => { sheets.delete(ctx.video); close(s); el.remove(); });
    return s;
  }
  const mark = (el, g, b) => { for (const x of el.querySelectorAll(`[data-g=${g}] .chip`)) x.setAttribute('aria-pressed', String(x === b)); };
  const note = (s, t) => { s.el.querySelector('.note').textContent = t || ''; };
  const progress = (s, p) => { s.el.querySelector('.progress-line i').style.transform = `scaleX(${p})`; };

  function open(ctx) {
    let s = sheets.get(ctx.video);
    if (!s) { s = build(ctx); sheets.set(ctx.video, s); }
    run(s);
    const runId = s.run;
    requestAnimationFrame(() => { if (runId === s.run) s.el.setAttribute('data-open', ''); });
    return s;
  }
  function close(s) {
    s.run++;
    reset(s);
    putBack(s);
    s.el.removeAttribute('data-open');
  }
  function reset(s) {
    s.abort?.abort();
    for (const f of s.frames) f.canvas.width = f.canvas.height = 0;
    s.el.querySelector('.frames').replaceChildren();
    s.frames = [];
    delete s.el.dataset.frames;
  }
  function unload(el) {
    el.removeAttribute('src');
    el.load();
  }
  // Where the viewer was before sampling moved the video itself. It belongs to the sheet, not to one run: a run can be
  // cut short (关闭, another mode or count), and the next one must not take a sampling position for the viewer's.
  function putBack(s) {
    const o = s.origin, v = s.ctx.video;
    s.origin = null;
    if (!o || !v.isConnected || o.src !== (v.currentSrc || v.src)) return;
    v.currentTime = o.t;
    if (!o.paused) v.play().catch(() => {});
  }

  async function run(s) {
    reset(s);
    s.abort = new AbortController();
    const id = ++s.run;
    try { await sample(s, id, s.abort.signal); }
    catch (_) { if (id === s.run) note(s, '没能读到画面，等视频加载好再试。'); }
    finally { if (id === s.run) putBack(s); }
  }
  async function sample(s, id, signal) {
    const v = s.ctx.video, core = s.ctx.core, d = v.duration;
    const grid = s.el.querySelector('.frames');
    progress(s, 0);
    if (!(d > 0) || !Number.isFinite(d)) { note(s, '直播或时长未知的视频取不了帧。'); return; }
    s.ratio = v.videoWidth && v.videoHeight ? v.videoWidth / v.videoHeight : 16 / 9;
    const direct = /^https?:\/\//.test(v.currentSrc || v.src);
    let el = v;
    if (direct) {
      el = document.createElement('video');
      el.muted = true; el.preload = 'auto'; el.playsInline = true;
      if (v.crossOrigin != null) el.crossOrigin = v.crossOrigin;
      el.src = v.currentSrc || v.src;
      if (!(await wait(el, 'loadeddata', 8000, signal))) { unload(el); el = v; }
      if (id !== s.run) { if (el !== v) unload(el); return; }
    }
    if (el === v) {
      s.origin ||= {t: v.currentTime, paused: v.paused, src: v.currentSrc || v.src};
      v.pause();
      note(s, '这个视频是分段推流的，取帧时画面会临时跳动，完成后回到原处。');
    } else note(s, '');
    try {
      let times = core.frameTimes(d, s.n);
      if (s.mode === 'scene') {
        const dense = Math.min(160, s.n * 5), probe = document.createElement('canvas');
        probe.width = 48; probe.height = 27;
        const pc = probe.getContext('2d', {willReadFrequently: true});
        let prev = null, diffs = [], blocked = false;
        for (const [i, t] of core.frameTimes(d, dense).entries()) {
          if (id !== s.run) return;
          if (!await seek(el, t, signal) || id !== s.run) break;
          pc.drawImage(el, 0, 0, 48, 27);
          let px;
          try { px = pc.getImageData(0, 0, 48, 27).data; } catch (_) { blocked = true; break; }
          if (prev) { let sum = 0; for (let k = 0; k < px.length; k += 4) sum += Math.abs(px[k] - prev[k]) + Math.abs(px[k + 1] - prev[k + 1]) + Math.abs(px[k + 2] - prev[k + 2]); diffs.push({t, d: sum}); }
          prev = px;
          progress(s, (i + 1) / dense * 0.5);
        }
        if (blocked) note(s, '这个视频来自其他网站，浏览器不让比较画面，已改成均匀取帧。');
        else if (diffs.length) {
          const picks = core.pickScenes(diffs, s.n, Math.max(1, d / (s.n * 4)));
          // Too few cuts (a static talk): fill the gaps evenly.
          times = picks.length >= Math.ceil(s.n / 2) ? picks : [...picks, ...core.frameTimes(d, s.n - picks.length)].sort((a, b) => a - b);
        }
      }
      const tw = Math.max(1, Math.min(320, Math.round(480 * s.ratio))), th = Math.max(1, Math.min(480, Math.round(tw / s.ratio))), base = s.mode === 'scene' ? 0.5 : 0;
      for (const [i, t] of times.entries()) {
        if (id !== s.run) return;
        if (!await seek(el, t, signal)) throw new Error('seek');
        if (id !== s.run) return;
        const c = document.createElement('canvas');
        c.width = tw; c.height = th;
        c.getContext('2d').drawImage(el, 0, 0, tw, th);
        const b = document.createElement('button');
        b.className = 'frame'; b.dataset.t = String(t);
        b.setAttribute('aria-label', `跳到 ${core.formatTime(t)}`);
        const label = document.createElement('span');
        label.textContent = core.formatTime(t, d >= 3600);
        b.append(c, label);
        grid.append(b);
        requestAnimationFrame(() => b.setAttribute('data-on', ''));
        s.frames.push({t, canvas: c});
        progress(s, base + (i + 1) / times.length * (1 - base));
      }
      s.el.dataset.frames = String(s.frames.length);
    } finally {
      if (el !== v) unload(el);
    }
  }

  async function save(s, copy) {
    const core = s.ctx.core, id = s.run;
    if (!s.frames.length) return;
    const g = core.sheetGrid(s.frames.length, s.ratio, 1600), top = 56;
    const c = document.createElement('canvas');
    if (g.height + top > 8192 || (g.height + top) * g.width > 12e6) { note(s, '拼图太高，请选择更少的帧。'); return; }
    c.width = g.width; c.height = g.height + top;
    const x = c.getContext('2d');
    x.fillStyle = '#f4f3f0'; x.fillRect(0, 0, c.width, c.height);
    const font = '-apple-system,"PingFang SC","Hiragino Sans GB","Microsoft YaHei",sans-serif';
    x.fillStyle = '#171922'; x.font = `600 22px ${font}`; x.textBaseline = 'middle';
    x.fillText((document.title || location.hostname).slice(0, 60), g.pad, top / 2 + 4);
    x.fillStyle = '#545969'; x.font = `500 15px ${font}`; x.textAlign = 'right';
    x.fillText(`${location.hostname} · ${core.formatTime(s.ctx.video.duration)} · ${s.frames.length} 帧`, c.width - g.pad, top / 2 + 4);
    x.textAlign = 'left';
    s.frames.forEach((f, i) => {
      const col = i % g.cols, row = Math.floor(i / g.cols);
      const px = g.pad + col * (g.cellW + g.pad), py = top + g.pad + row * (g.cellH + g.label + g.pad);
      x.drawImage(f.canvas, px, py, g.cellW, g.cellH);
      x.fillStyle = '#545969'; x.font = `500 14px ${font}`;
      x.fillText(core.formatTime(f.t, s.ctx.video.duration >= 3600), px, py + g.cellH + g.label / 2 + 2);
    });
    let blob;
    try { blob = await new Promise((res, rej) => { try { c.toBlob(b => (b ? res(b) : rej(new Error('empty'))), 'image/png'); } catch (e) { rej(e); } }); }
    catch (_) { note(s, '这个视频来自其他网站，浏览器不允许导出画面。可以直接看，点一格跳过去。'); s.tainted = true; return; }
    if (id !== s.run) return;
    s.el.dataset.sheet = `${c.width}x${c.height}`;
    if (copy) {
      try { await navigator.clipboard.write([new ClipboardItem({'image/png': blob})]); note(s, '已复制到剪贴板。'); }
      catch (_) { note(s, '没能复制，改用保存图片。'); }
      return;
    }
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${(document.title || 'video').replace(/[\\/:*?"<>|]+/g, ' ').trim().slice(0, 60)} 取帧.png`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
    note(s, '已保存。');
  }

  globalThis.__BTR_VP_STRIP__ = {open};
})();
