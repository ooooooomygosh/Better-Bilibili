/* BiliThrottle theme picker — 自定义主题色 (t12u, after Zen's gradient picker). Loaded only when opened: need('theme-picker')
 * from the quick panel, a script tag on the options page. It edits what accent.js paints and stores it in
 * chrome.storage.sync (accentMode, accentTheme); every change previews live through __BTR_ACCENT__.preview.
 *   __BTR_THEME_PICKER__.open({host?}) → closes the old one; with host it renders inline (options page), else a dialog.
 * The field: hue across, chroma up. 1–3 dots, dragged with the pointer or moved with the arrow keys (Shift: ×5);
 * each dot is a role=slider whose value text says its hue and chroma. Separate 浅色 / 深色 palettes.
 */
(function (root) {
  'use strict';
  if (root.__BTR_THEME_PICKER__) return;
  const A = () => root.__BTR_ACCENT__;
  // The shared motion tokens (slate.css on the page; ui-kit's springs on the options page, which has no slate.css).
  const M = root.__BTR_UI__?.motion?.CURVE || {};
  const SNAPPY = `var(--sl-spring-snappy,${M.snappy || 'ease-out'})`, SOFT = `var(--sl-spring-soft,${M.soft || 'ease-out'})`, FADE = `var(--sl-ease-fade,${M.fade || 'ease-out'})`;
  const CSS = `
:host{all:initial}:host([data-inline]){display:block;width:100%;min-width:0}
*,*::before,*::after{box-sizing:border-box}
[hidden]{display:none!important}
.tp{--ink:var(--sl-ink,#1b202c);--sub:var(--sl-ink-2,#565d6f);--line:rgb(35 44 65 / .085);--cap:#fff;
  color:var(--ink);font:450 13px/1.5 var(--sl-sans,system-ui,"PingFang SC","Microsoft YaHei",sans-serif);
  font-optical-sizing:auto;display:grid;gap:12px;min-width:0;width:100%;-webkit-font-smoothing:antialiased}
.tp.dark{--ink:var(--sl-ink,#f0f2f9);--sub:var(--sl-ink-2,#bbc1d0);--line:rgb(225 230 255 / .12);--cap:#4b505f}
.fixed{position:fixed;right:24px;top:80px;z-index:2147483600;width:min(348px,calc(100vw - 24px));max-height:calc(100vh - 92px);
  padding:16px;overflow:auto;overscroll-behavior:contain;transform-origin:top right;scrollbar-width:thin;
  border:var(--sl-g-border,0);border-radius:var(--sl-r-panel,24px);background:var(--sl-g-tint-3,rgba(247,249,254,.87));
  background-image:radial-gradient(ellipse 170px 98px at var(--btr-ray,-350px -200px),rgb(255 255 255 / .18),transparent);
  backdrop-filter:var(--sl-g-filter-3,blur(28px) saturate(155%));
  box-shadow:var(--sl-g-edge,inset 0 1px 0 #ffffff7a),var(--sl-g-shadow-3,0 24px 68px -28px rgb(0 0 0 / .46))}
.fixed.dark{background-color:var(--sl-g-tint-3,rgba(24,27,32,.9))}
.fixed:not(.btr-sheet){animation:pop var(--sl-dur-soft,420ms) ${SOFT}}
@keyframes pop{from{opacity:0;transform:translateY(-6px) scale(.96)}}
h2{margin:0;font-size:16px;line-height:24px;font-weight:600;letter-spacing:-.02em;display:flex;justify-content:space-between;align-items:center;user-select:none;touch-action:none;cursor:grab}
h2:active{cursor:grabbing}
button{font:inherit;color:inherit;cursor:pointer;border:0;background:none;transition:scale var(--sl-dur-snappy,240ms) ${SNAPPY},background-color var(--sl-dur-fade,200ms) ${FADE},color var(--sl-dur-fade,200ms) ${FADE}}
button:focus-visible,input:focus-visible{outline:var(--sl-focus-ring,2px solid currentColor);outline-offset:3px}
button:not(:disabled):active{scale:var(--sl-scale-press,.97);transition-duration:var(--sl-dur-press,90ms);transition-timing-function:ease-out}
.seg{isolation:isolate;position:relative;display:grid;grid-auto-flow:column;grid-auto-columns:1fr;background:var(--line);border-radius:999px;padding:3px}
.seg::before{content:'';position:absolute;z-index:-1;inset:3px auto 3px 3px;width:calc(50% - 3px);background:var(--ink);border-radius:inherit;box-shadow:0 1px 4px rgb(0 0 0 / .11)}
.seg.ready::before{transition:transform var(--sl-dur-snappy,240ms) ${SNAPPY}}
.seg:has(button:last-child[aria-pressed=true])::before{transform:translateX(100%)}
.seg button{border-radius:inherit;font-weight:500;padding:6px;color:var(--sub);white-space:nowrap}
.seg button[aria-pressed=true]{color:var(--sl-card,#f9fafc);font-weight:595}
.dark .seg button[aria-pressed=true]{color:var(--sl-card,#181b21)}
.seg button:focus-visible{outline:1.5px solid currentColor;outline-offset:-4px}
.custom{display:grid;gap:12px}
.custom .seg{background:none;border-radius:12px;padding:0;border-bottom:.5px solid transparent}
.custom .seg::before{width:50%;inset:0 auto 0 0;background:var(--line);box-shadow:none}
.custom .seg button[aria-pressed=true]{color:var(--ink)}
.field{position:relative;height:152px;touch-action:none;border-radius:16px;cursor:crosshair;isolation:isolate;user-select:none;
  background:linear-gradient(0deg,oklch(.76 .012 250),transparent 95%),linear-gradient(90deg in oklch increasing hue,oklch(.73 .185 0) 12px,oklch(.73 .185 120),oklch(.73 .185 240),oklch(.73 .185 359.9) calc(100% - 12px));
  box-shadow:inset 0 0 0 .5px var(--line)}
.area{position:absolute;inset:14px;pointer-events:none}
.blend{height:12px;border-radius:8px;margin-top:-6px;box-shadow:inset 0 0 0 .5px var(--line)}
.dot{pointer-events:auto;position:absolute;width:22px;height:22px;margin:-11px 0 0 -11px;border-radius:50%;border:2.5px solid #fff;
  box-shadow:0 2px 8px rgb(0 0 0 / .27),0 0 1px #0004,inset 0 0 0 .5px #0001;cursor:grab;padding:0;touch-action:none}
.dot:focus{z-index:1}.dot:focus-visible{outline:2px solid #fff;outline-offset:3px}
.field .dot:active,.field .dot.moving{cursor:grabbing;z-index:2;scale:1.15}
.row{display:flex;gap:8px;align-items:center;justify-content:space-between}
.sub{color:var(--sub);font-size:12px;line-height:18px}
.pre{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:7px}
.pre button{position:relative;display:grid;justify-items:center;gap:5px;padding:0;border-radius:9px;color:var(--sub);font-size:11px}
.pre button::before{content:'';width:100%;height:26px;border-radius:9px;background:var(--swatch);box-shadow:inset 0 0 0 .5px var(--line);transition:scale var(--sl-dur-snappy,240ms) ${SNAPPY}}
.pre button[aria-pressed=true]::before{outline:1.5px solid var(--ink);outline-offset:1.5px}
.pre button:hover::before{scale:1.055}
.icon{width:28px;height:28px;font-size:17px;line-height:1;display:grid;place-items:center;padding:0 0 1px;border-radius:50%;background:var(--line)}
.icon:hover{background:color-mix(in srgb,var(--ink) 16%,transparent)}
.icon:disabled{opacity:.38;cursor:default}
label{display:flex;gap:12px;align-items:center;font-variant-numeric:tabular-nums}
label span{width:30px}
label output{min-width:34px;text-align:right;font-size:12px;color:var(--sub)}
input[type=range]{appearance:none;flex:1;min-width:0;accent-color:var(--acc,#555);height:24px;margin:0;background:none;cursor:pointer;border-radius:6px}
input[type=range]::-webkit-slider-runnable-track{height:5px;border-radius:5px;background:linear-gradient(90deg,var(--acc) var(--value),var(--line) var(--value))}
input[type=range]::-webkit-slider-thumb{appearance:none;width:18px;height:18px;border-radius:50%;background:white;box-shadow:0 0 0 .5px #1111,0 1px 5px rgb(0 0 0 / .25);margin-top:-6.5px;transition:scale var(--sl-dur-snappy,240ms) ${SNAPPY}}
input[type=range]:active::-webkit-slider-thumb{scale:1.12}
@media(prefers-reduced-motion:reduce){*,*::before,*::after,.fixed:not(.btr-sheet){transition:none!important;animation:none!important}}
@media(prefers-reduced-transparency:reduce),(prefers-contrast:more){.tp.fixed{backdrop-filter:none;background:#f7f8fb}.tp.fixed.dark{background:#181b23}}
@media(forced-colors:active){.dot,.field,.blend,.pre button::before{forced-color-adjust:none}.fixed{border:1px solid CanvasText}.seg button[aria-pressed=true]{background:Highlight;color:HighlightText}input[type=range]{appearance:auto}}
`;
  let current = null, leaving = null;
  function open(opts) {
    const ac = A();
    let o = opts || {};
    if (!ac) return null;
    if (current) current.close();
    if (!o.host && leaving?.host.isConnected) return leaving.resume(o);
    const host = document.createElement('div'); host.id = 'btr-theme-picker';
    host.toggleAttribute('data-inline', !!o.host);
    const sh = host.attachShadow({mode: 'open'});
    const st = document.createElement('style'); st.textContent = CSS; sh.append(st);
    const el = (t, cls, txt) => { const e = document.createElement(t); if (cls) e.className = cls; if (txt != null) e.textContent = txt; return e; };
    const cur = ac.current();
    let mode = cur.mode, theme = cur.theme, which = ac.isDark() ? 'dark' : 'light';
    const effects = root.__BTR_UI__?.effects;
    const box = el('div', 'tp' + (o.host ? '' : effects?.sheet ? ' fixed btr-sheet' : ' fixed'));
    box.setAttribute('role', o.host ? 'group' : 'dialog'); box.setAttribute('aria-label', '主题色');
    const h = el('h2', null, '主题色'); const x = el('button', 'icon', '×'); x.setAttribute('aria-label', '关闭'); if (!o.host) h.append(x);
    const modeSeg = el('div', 'seg'); modeSeg.setAttribute('role', 'group'); modeSeg.setAttribute('aria-label', '取色方式');
    const mAuto = el('button', null, '跟随视频'), mCustom = el('button', null, '自己配色'); modeSeg.append(mAuto, mCustom);
    const custom = el('div', 'custom');
    const sideSeg = el('div', 'seg'); sideSeg.setAttribute('role', 'group'); sideSeg.setAttribute('aria-label', '编辑哪套配色');
    const sLight = el('button', null, '浅色配色'), sDark = el('button', null, '深色配色'); sideSeg.append(sLight, sDark);
    const field = el('div', 'field'); field.setAttribute('role', 'group'); field.setAttribute('aria-label', '色板：左右是色相，上下是浓淡；方向键移动圆点，Shift 走得更快');
    const area = el('div', 'area'), blend = el('div', 'blend'); field.append(area);
    const dotsRow = el('div', 'row'); const dl = el('span', 'sub'); const add = el('button', 'icon', '+'), rem = el('button', 'icon', '−');
    add.setAttribute('aria-label', '加一个颜色'); rem.setAttribute('aria-label', '去掉最后一个颜色');
    const pm = el('span'); pm.style.cssText = 'display:flex;gap:6px'; pm.append(rem, add); dotsRow.append(dl, pm);
    const pre = el('div', 'pre'); pre.setAttribute('role', 'group'); pre.setAttribute('aria-label', '预设');
    const slider = (name, min, max, step, key) => {
      const l = el('label'); const s = el('span', 'sub', name); const r = el('input'); r.type = 'range'; r.min = min; r.max = max; r.step = step; r.setAttribute('aria-label', name);
      const value = el('output');
      value.setAttribute('aria-hidden', 'true');
      r.addEventListener('input', () => { theme[which][key] = +r.value; paintRange(r); schedule(-1); });
      l.append(s, r, value); return [l, r];
    };
    const [intL, intR] = slider('强度', .3, 1.6, .05, 'int'), [grL, grR] = slider('颗粒', 0, 1, .05, 'grain');
    const live = el('div'); live.setAttribute('aria-live', 'polite'); live.style.cssText = 'position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0)';
    custom.append(sideSeg, field, blend, dotsRow, pre, intL, grL);
    const note = el('p', 'sub');
    note.style.margin = '0';
    if (!o.host) box.append(h);
    box.append(modeSeg, custom);
    if (!o.host) box.append(note);
    box.append(live); sh.append(box);
    for (const [name, dots] of ac.PRESETS) {
      const b = el('button', '', name); b.setAttribute('aria-label', '预设：' + name); b.title = name;
      b.style.setProperty('--swatch', dots.length > 1 ? 'linear-gradient(135deg,' + dots.map(d => ac.palette({dots: [d]}, false)['--sl-amb-c1']).join(',') + ')' : ac.palette({dots}, false)['--sl-amb-c1']);
      b.addEventListener('click', () => { theme[which].dots = dots.map(d => ({...d})); mode = 'custom'; change(true); live.textContent = '已换成' + name; });
      pre.append(b);
    }
    let dotEls = [], timer = 0, paintFrame = 0, dirty = false, touched = false, moving = null;
    const notice = text => {
      live.textContent = text;
      if (!o.host) root.__BTR_UI__?.toast?.({title: text, type: 'error'});
      else { note.textContent = text; box.append(note); }
    };
    function commit() {
      clearTimeout(timer);
      timer = 0;
      if (!dirty) return;
      const failed = () => { dirty = true; notice('配色未能保存，请稍后再试'); };
      dirty = false;
      try { Promise.resolve(chrome.storage.sync.set({accentMode: mode, accentTheme: theme})).catch(failed); } catch (_) { failed(); }
    }
    function store() {
      dirty = true;
      clearTimeout(timer);
      timer = setTimeout(commit, 500);
    }
    function paintRange(r) {
      const pct = Math.round(+r.value * 100) + '%';
      r.style.setProperty('--value', ((r.valueAsNumber - Number(r.min)) / (Number(r.max) - Number(r.min)) * 100) + '%');
      r.nextElementSibling.textContent = pct;
      r.setAttribute('aria-valuetext', pct);
    }
    // A single geometry read per gesture and at most one preview per frame, even for
    // a high-rate pen. The colour under the pointer stays exact between storage writes.
    let changedDot = -1;
    function flush() {
      if (!paintFrame) return;
      cancelAnimationFrame(paintFrame);
      paintFrame = 0;
      if (changedDot >= 0) drawDots(false, changedDot);
      ac.preview(mode, theme); store();
      changedDot = -1;
    }
    function schedule(index) {
      touched = true;
      if (index >= 0) changedDot = index;
      if (!paintFrame) paintFrame = requestAnimationFrame(flush);
    }
    field.addEventListener('pointerdown', e => {
      if (moving || !e.isPrimary || e.button !== 0) return;
      e.preventDefault();
      touched = true;
      const r = area.getBoundingClientRect();
      if (!r.width || !r.height) return;
      const ds = theme[which].dots;
      let index = dotEls.indexOf(e.target);
      const direct = index >= 0;
      if (!direct) {
        const distance = d => Math.hypot(d.h / 360 * r.width + r.left - e.clientX, (1 - d.c) * r.height + r.top - e.clientY);
        index = ds.reduce((best, d, i) => distance(d) < distance(ds[best]) ? i : best, 0);
      }
      const d = ds[index], node = dotEls[index];
      node.focus({preventScroll: true});
      node.classList.add('moving');
      field.setPointerCapture(e.pointerId);
      moving = {index, node, r, id: e.pointerId,
        dx: direct ? d.h / 360 * r.width + r.left - e.clientX : 0,
        dy: direct ? (1 - d.c) * r.height + r.top - e.clientY : 0};
      if (!direct) drag(e);
    });
    function drag(e) {
      if (moving?.id !== e.pointerId) return;
      const {r, index, dx, dy} = moving, d = theme[which].dots[index];
      const h = Math.max(0, Math.min(359.9, (e.clientX + dx - r.left) / r.width * 360));
      const c = Math.max(0, Math.min(1, 1 - (e.clientY + dy - r.top) / r.height));
      if (d.h === h && d.c === c) return;
      d.h = h; d.c = c;
      schedule(index);
    }
    field.addEventListener('pointermove', drag, {passive: true});
    function end(e) {
      if (!moving || (e && moving.id !== e.pointerId)) return;
      if (e?.type === 'pointerup') drag(e);
      moving.node.classList.remove('moving');
      moving = null;
      flush();
    }
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) field.addEventListener(type, end);
    const label = (d, i) => '颜色 ' + (i + 1) + '：色相 ' + Math.round(d.h) + '°，浓度 ' + Math.round(d.c * 100) + '%';
    function drawDots(rebuild, changed = -1) {
      const ds = theme[which].dots;
      if (rebuild || dotEls.length !== ds.length) {
        const had = dotEls.indexOf(sh.activeElement);
        dotEls.forEach(d => d.remove());
        dotEls = ds.map((d, i) => {
          const b = el('button', 'dot'); b.setAttribute('role', 'slider'); b.setAttribute('aria-valuemin', '0'); b.setAttribute('aria-valuemax', '360');
          b.addEventListener('keydown', e => {
            const k = e.shiftKey ? 5 : 1, dd = theme[which].dots[i];
            if (e.key === 'ArrowLeft') dd.h = (dd.h + 360 - 3 * k) % 360; else if (e.key === 'ArrowRight') dd.h = (dd.h + 3 * k) % 360;
            else if (e.key === 'ArrowUp') dd.c = Math.min(1, dd.c + .02 * k); else if (e.key === 'ArrowDown') dd.c = Math.max(0, dd.c - .02 * k);
            else if (e.key === 'Home') dd.h = 0;
            else if (e.key === 'End') dd.h = 359.9;
            else return;
            e.preventDefault(); schedule(i);
          });
          b.setAttribute('aria-label', '颜色 ' + (i + 1));
          area.append(b); return b;
        });
        if (had >= 0 && dotEls[Math.min(had, dotEls.length - 1)]) dotEls[Math.min(had, dotEls.length - 1)].focus({preventScroll: true});
      }
      ds.forEach((d, i) => {
        if (changed >= 0 && i !== changed) return;
        const b = dotEls[i], c = ac.palette({dots: [d]}, which === 'dark')['--sl-amb-accent'];
        b.style.left = (d.h / 360 * 100) + '%'; b.style.top = ((1 - d.c) * 100) + '%'; b.style.background = c;
        b.setAttribute('aria-valuenow', String(Math.round(d.h))); b.setAttribute('aria-valuetext', label(d, i));
      });
      const p = ac.palette(theme[which], which === 'dark');
      blend.style.background = 'linear-gradient(90deg,' + p['--sl-amb-c1'] + ',' + p['--sl-amb-c2'] + ',' + p['--sl-amb-c3'] + ')';
      box.style.setProperty('--acc', p['--sl-amb-accent']);
      for (let i = 0; i < ac.PRESETS.length; ++i) {
        const preset = ac.PRESETS[i][1];
        const selected = preset.length === ds.length && preset.every((dot, j) => dot.h === ds[j].h && dot.c === ds[j].c);
        const button = pre.children[i];
        if (button.getAttribute('aria-pressed') !== String(selected)) button.setAttribute('aria-pressed', String(selected));
      }
      if (changed >= 0) return;
      dl.textContent = ds.length + ' 个颜色'; add.disabled = ds.length >= 3; rem.disabled = ds.length <= 1;
    }
    function sync() {
      mAuto.setAttribute('aria-pressed', String(mode !== 'custom')); mCustom.setAttribute('aria-pressed', String(mode === 'custom'));
      sLight.setAttribute('aria-pressed', String(which === 'light')); sDark.setAttribute('aria-pressed', String(which === 'dark'));
      custom.hidden = mode !== 'custom'; intR.value = theme[which].int; grR.value = theme[which].grain;
      box.classList.toggle('dark', ac.isDark());
      paintRange(intR); paintRange(grR);
      note.textContent = mode === 'custom' ? '拖动圆点调整色相与浓淡，方向键可微调。' : '页面底色和强调色随视频封面变化。';
    }
    function change(rebuild) {
      touched = true;
      if (moving) end();
      cancelAnimationFrame(paintFrame); paintFrame = 0; changedDot = -1;
      drawDots(rebuild); sync(); ac.preview(mode, theme); store();
    }
    mAuto.addEventListener('click', () => { mode = 'auto'; change(); live.textContent = '跟随视频'; });
    mCustom.addEventListener('click', () => { mode = 'custom'; change(); live.textContent = '自己配色'; });
    const selectSide = side => {
      if (side === which) return;
      end(); flush();
      which = side; drawDots(true); sync();
    };
    sLight.addEventListener('click', () => selectSide('light'));
    sDark.addEventListener('click', () => selectSide('dark'));
    for (const seg of [modeSeg, sideSeg]) {
      seg.addEventListener('keydown', e => {
        if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
        e.preventDefault();
        const next = e.key === 'ArrowLeft' ? seg.firstChild : seg.lastChild;
        next.click(); next.focus({preventScroll: true});
      });
    }
    add.addEventListener('click', () => { const ds = theme[which].dots; if (ds.length < 3) { ds.push({h: (ds[ds.length - 1].h + 60) % 360, c: .5}); change(true); dotEls[dotEls.length - 1].focus(); } });
    rem.addEventListener('click', () => { const ds = theme[which].dots; if (ds.length > 1) { ds.pop(); change(true); } });
    function focused() {
      let node = document.activeElement;
      while (node?.shadowRoot?.activeElement) node = node.shadowRoot.activeElement;
      return node;
    }
    let prev = focused();
    function key(e) {
      if (e.isComposing || e.keyCode === 229) return;
      e.stopPropagation();
      if (e.key === 'Escape') { e.preventDefault(); close(); }
      if (e.key !== 'Tab') return;
      const nodes = [...box.querySelectorAll('button,input')].filter(n => !n.disabled && !n.closest('[hidden]'));
      if (!nodes.length) return;
      const index = nodes.indexOf(sh.activeElement);
      if ((e.shiftKey && index <= 0) || (!e.shiftKey && index === nodes.length - 1)) {
        e.preventDefault();
        (e.shiftKey ? nodes.at(-1) : nodes[0]).focus();
      }
    }
    function outside(e) { if (!e.composedPath().includes(host)) close(null, false); }
    function place() {
      const right = Math.max(12, Math.min(o.right ?? 24, innerWidth - 360));
      const top = Math.max(12, Math.min(o.top ?? 80, innerHeight - 550));
      box.style.right = right + 'px'; box.style.top = top + 'px';
      box.style.maxHeight = Math.max(96, innerHeight - top - 12) + 'px';
    }
    const watch = () => root.__BTR_UI__?.onTheme?.(dark => box.classList.toggle('dark', dark));
    let follow = watch();
    function finish() { flush(); commit(); }
    function close(start, refocus = true) {
      if (current !== api) return;
      current = null;
      end(); finish(); follow?.();
      removeEventListener('pagehide', finish);
      if (!o.host) {
        removeEventListener('resize', place);
        document.removeEventListener('pointerdown', outside, true);
        if (effects?.popover === box) effects.popover = null;
      }
      host.removeAttribute('id'); box.inert = true;
      if (!o.host && effects?.sheet) {
        const job = {host, resume}; leaving = job;
        effects.sheet(box, false, start).then(done => {
          if (leaving === job) leaving = null;
          if (done) host.remove();
        });
      } else if (!o.host && root.__BTR_UI__?.motion) {
        // The plain look: it leaves faster than it came, toward where it grew from.
        box.style.animation = 'none';
        root.__BTR_UI__.motion.present(box, false, {scale: .97, y: -4}).then(done => { if (done) host.remove(); });
      } else host.remove();
      if (!o.host && refocus && prev?.isConnected) prev.focus?.({preventScroll: true});
    }
    function appear() {
      place();
      addEventListener('resize', place);
      document.addEventListener('pointerdown', outside, true);
      if (effects) effects.popover = box;
      effects?.sheet?.(box, true);
    }
    function resume(next) {
      leaving = null; current = api; o = next; prev = focused();
      host.id = 'btr-theme-picker'; box.inert = false;
      follow = watch(); addEventListener('pagehide', finish);
      appear();
      (mode === 'custom' ? mCustom : mAuto).focus({preventScroll: true});
      return api;
    }
    const api = {close, root: sh}; current = api;
    (o.host || document.body || document.documentElement).append(host);
    addEventListener('pagehide', finish);
    drawDots(true); sync();
    requestAnimationFrame(() => { modeSeg.classList.add('ready'); sideSeg.classList.add('ready'); });
    if (!o.host) {
      sh.addEventListener('keydown', key);
      for (const type of ['keyup', 'keypress']) sh.addEventListener(type, e => e.stopPropagation());
      x.addEventListener('click', () => close());
      effects?.gesture?.(h, box, start => close(start));
      appear();
    }
    // The initial storage answer must not overwrite a colour the user has already picked.
    try {
      chrome.storage.sync.get(['accentMode', 'accentTheme']).then(v => {
        if (touched || current !== api) return;
        mode = v.accentMode === 'custom' ? 'custom' : 'auto'; theme = ac.normalize(v.accentTheme); drawDots(true); sync();
      }, () => {});
    } catch (_) {}
    if (!o.host) (mode === 'custom' ? mCustom : mAuto).focus({preventScroll: true});
    return api;
  }
  root.__BTR_THEME_PICKER__ = Object.freeze({open, close: () => current && current.close()});
})(globalThis);
