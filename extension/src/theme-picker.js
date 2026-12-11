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
  const CSS = ':host{all:initial}' +
    '.tp{font:13px/1.5 system-ui,"PingFang SC","Microsoft YaHei",sans-serif;color:var(--ink,#18181b);width:340px;box-sizing:border-box;padding:16px;border-radius:18px;' +
    'background:var(--bg,rgba(250,249,247,.86));-webkit-backdrop-filter:blur(28px) saturate(180%);backdrop-filter:blur(28px) saturate(180%);' +
    'box-shadow:0 1px 0 rgba(255,255,255,.5) inset,0 0 0 1px rgba(0,0,0,.08),0 24px 60px -16px rgba(0,0,0,.35);display:grid;gap:12px}' +
    '.tp.dark{--ink:#ececef;--sub:#a1a1aa;--bg:rgba(30,30,34,.86);--line:rgba(255,255,255,.12)}' +
    '.fixed{position:fixed;right:24px;top:72px;z-index:2147483600;animation:in var(--sl-dur-pop,340ms) var(--sl-ease-glass,cubic-bezier(.2,.9,.3,1.1))}' +
    '@keyframes in{from{opacity:0;transform:translateY(-6px) scale(.97)}}' +
    'h2{margin:0;font-size:14px;font-weight:600;display:flex;justify-content:space-between;align-items:center}' +
    'button{font:inherit;color:inherit;cursor:pointer;border:0;background:none}' +
    '.seg{display:grid;grid-auto-flow:column;grid-auto-columns:1fr;background:var(--line,rgba(0,0,0,.06));border-radius:10px;padding:2px}' +
    '.seg button{padding:5px 8px;border-radius:8px}.seg button[aria-pressed=true]{background:var(--bg2,#fff);box-shadow:0 1px 3px rgba(0,0,0,.15)}' +
    '.tp.dark .seg button[aria-pressed=true]{--bg2:#3a3a40}' +
    '.field{position:relative;height:150px;border-radius:14px;touch-action:none;overflow:hidden;' +
    'background:linear-gradient(to top,oklch(.7 .04 0/0),oklch(.7 .04 0/0)),linear-gradient(to top,rgba(160,160,165,1),rgba(160,160,165,0)),' +
    'linear-gradient(90deg,oklch(.7 .16 0),oklch(.7 .16 60),oklch(.7 .16 120),oklch(.7 .16 180),oklch(.7 .16 240),oklch(.7 .16 300),oklch(.7 .16 360))}' +
    '.blend{position:absolute;inset:auto 0 0 0;height:22px;border-radius:0 0 14px 14px;pointer-events:none}' +
    '.dot{position:absolute;width:22px;height:22px;margin:-11px 0 0 -11px;border-radius:50%;border:3px solid #fff;box-shadow:0 2px 8px rgba(0,0,0,.35);cursor:grab;padding:0;transition:transform .3s var(--sl-ease-glass,ease)}' +
    '.dot:active{cursor:grabbing;transform:scale(1.15)}.dot:focus-visible{outline:2px solid #fff;outline-offset:3px}' +
    '.row{display:flex;gap:8px;align-items:center;justify-content:space-between}.sub{color:var(--sub,#71717a);font-size:12px}' +
    '.pre{display:flex;gap:6px;flex-wrap:wrap}.pre button{width:30px;height:30px;border-radius:50%;box-shadow:0 0 0 1px var(--line,rgba(0,0,0,.1))}' +
    '.pre button:focus-visible,.seg button:focus-visible,.icon:focus-visible{outline:2px solid currentColor;outline-offset:2px}' +
    '.icon{width:28px;height:28px;border-radius:8px;background:var(--line,rgba(0,0,0,.06))}.icon:disabled{opacity:.35;cursor:default}' +
    'input[type=range]{flex:1;accent-color:var(--acc,#555)}label{display:flex;gap:10px;align-items:center}label span{width:34px}' +
    '[hidden]{display:none!important}' +
    '@media (prefers-reduced-motion:reduce){.fixed{animation:none}.dot{transition:none}}' +
    '@media (prefers-reduced-transparency:reduce){.tp{-webkit-backdrop-filter:none;backdrop-filter:none;background:#f7f6f4}.tp.dark{background:#1e1e22}}' +
    '@media (forced-colors:active){.dot{forced-color-adjust:none}.tp{border:1px solid CanvasText}}';
  let current = null;
  function open(opts) {
    const o = opts || {}, ac = A();
    if (!ac) return null;
    if (current) current.close();
    const host = document.createElement('div'); host.id = 'btr-theme-picker';
    const sh = host.attachShadow({mode: 'open'});
    const st = document.createElement('style'); st.textContent = CSS; sh.append(st);
    const el = (t, cls, txt) => { const e = document.createElement(t); if (cls) e.className = cls; if (txt != null) e.textContent = txt; return e; };
    const cur = ac.current();
    let mode = cur.mode, theme = cur.theme, which = ac.isDark() ? 'dark' : 'light';
    const box = el('div', 'tp' + (o.host ? '' : ' fixed'));
    box.setAttribute('role', o.host ? 'group' : 'dialog'); box.setAttribute('aria-label', '主题色');
    const h = el('h2', null, '主题色'); const x = el('button', 'icon', '×'); x.setAttribute('aria-label', '关闭'); if (!o.host) h.append(x);
    const modeSeg = el('div', 'seg'); modeSeg.setAttribute('role', 'group'); modeSeg.setAttribute('aria-label', '取色方式');
    const mAuto = el('button', null, '跟随视频'), mCustom = el('button', null, '自己配色'); modeSeg.append(mAuto, mCustom);
    const custom = el('div'); custom.style.cssText = 'display:grid;gap:12px';
    const sideSeg = el('div', 'seg'); sideSeg.setAttribute('role', 'group'); sideSeg.setAttribute('aria-label', '编辑哪套配色');
    const sLight = el('button', null, '浅色配色'), sDark = el('button', null, '深色配色'); sideSeg.append(sLight, sDark);
    const field = el('div', 'field'); field.setAttribute('role', 'group'); field.setAttribute('aria-label', '色板：左右是色相，上下是浓淡；方向键移动圆点，Shift 走得更快');
    const blend = el('div', 'blend'); field.append(blend);
    const dotsRow = el('div', 'row'); const dl = el('span', 'sub'); const add = el('button', 'icon', '+'), rem = el('button', 'icon', '−');
    add.setAttribute('aria-label', '加一个颜色'); rem.setAttribute('aria-label', '去掉最后一个颜色');
    const pm = el('span'); pm.style.cssText = 'display:flex;gap:6px'; pm.append(rem, add); dotsRow.append(dl, pm);
    const pre = el('div', 'pre'); pre.setAttribute('role', 'group'); pre.setAttribute('aria-label', '预设');
    const slider = (name, min, max, step, key) => {
      const l = el('label'); const s = el('span', 'sub', name); const r = el('input'); r.type = 'range'; r.min = min; r.max = max; r.step = step; r.setAttribute('aria-label', name);
      r.addEventListener('input', () => { theme[which][key] = +r.value; change(); }); l.append(s, r); return [l, r];
    };
    const [intL, intR] = slider('强度', .3, 1.6, .05, 'int'), [grL, grR] = slider('颗粒', 0, 1, .05, 'grain');
    const live = el('div'); live.setAttribute('aria-live', 'polite'); live.style.cssText = 'position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0)';
    custom.append(sideSeg, field, dotsRow, pre, intL, grL);
    const note = el('p', 'sub', '跟随视频：每个视频按封面取色。自己配色：换成你选的颜色，背景光晕、页面底色、玻璃和强调色一起变。'); note.style.margin = '0';
    box.append(h, modeSeg, custom, note, live); sh.append(box);
    for (const [name, dots] of ac.PRESETS) {
      const b = el('button'); b.setAttribute('aria-label', '预设：' + name); b.title = name;
      b.style.background = dots.length > 1 ? 'linear-gradient(135deg,' + dots.map(d => ac.palette({dots: [d]}, false)['--sl-amb-c1']).join(',') + ')' : ac.palette({dots}, false)['--sl-amb-c1'];
      b.addEventListener('click', () => { theme[which].dots = dots.map(d => ({...d})); mode = 'custom'; change(true); live.textContent = '已换成' + name; });
      pre.append(b);
    }
    let dotEls = [], timer = 0;
    function store() {
      clearTimeout(timer);
      timer = setTimeout(() => { try { chrome.storage.sync.set({accentMode: mode, accentTheme: theme}); } catch (_) {} }, 500); // sync quota: ≤ 2 writes/s
    }
    const label = (d, i) => '颜色 ' + (i + 1) + '：色相 ' + Math.round(d.h) + '°，浓度 ' + Math.round(d.c * 100) + '%';
    function drawDots(rebuild) {
      const ds = theme[which].dots;
      if (rebuild || dotEls.length !== ds.length) {
        const had = sh.activeElement && dotEls.indexOf(sh.activeElement);
        dotEls.forEach(d => d.remove());
        dotEls = ds.map((d, i) => {
          const b = el('button', 'dot'); b.setAttribute('role', 'slider'); b.setAttribute('aria-valuemin', '0'); b.setAttribute('aria-valuemax', '360');
          b.addEventListener('keydown', e => {
            const k = e.shiftKey ? 5 : 1, dd = theme[which].dots[i];
            if (e.key === 'ArrowLeft') dd.h = (dd.h + 360 - 3 * k) % 360; else if (e.key === 'ArrowRight') dd.h = (dd.h + 3 * k) % 360;
            else if (e.key === 'ArrowUp') dd.c = Math.min(1, dd.c + .02 * k); else if (e.key === 'ArrowDown') dd.c = Math.max(0, dd.c - .02 * k);
            else return;
            e.preventDefault(); change();
          });
          b.addEventListener('pointerdown', e => {
            e.preventDefault(); b.focus(); b.setPointerCapture(e.pointerId);
            const mv = ev => { const r = field.getBoundingClientRect(), dd = theme[which].dots[i];
              dd.h = Math.max(0, Math.min(359.9, (ev.clientX - r.left) / r.width * 360)); dd.c = Math.max(0, Math.min(1, 1 - (ev.clientY - r.top) / r.height)); change(); };
            const up = () => { b.removeEventListener('pointermove', mv); b.removeEventListener('pointerup', up); b.removeEventListener('pointercancel', up); };
            b.addEventListener('pointermove', mv); b.addEventListener('pointerup', up); b.addEventListener('pointercancel', up);
          });
          field.append(b); return b;
        });
        if (had >= 0 && dotEls[Math.min(had, dotEls.length - 1)]) dotEls[Math.min(had, dotEls.length - 1)].focus();
      }
      ds.forEach((d, i) => {
        const b = dotEls[i], c = ac.palette({dots: [d]}, which === 'dark')['--sl-amb-accent'];
        b.style.left = (d.h / 360 * 100) + '%'; b.style.top = ((1 - d.c) * 100) + '%'; b.style.background = c;
        b.setAttribute('aria-valuenow', String(Math.round(d.h))); b.setAttribute('aria-valuetext', label(d, i)); b.setAttribute('aria-label', '颜色 ' + (i + 1));
      });
      const p = ac.palette(theme[which], which === 'dark');
      blend.style.background = 'linear-gradient(90deg,' + p['--sl-amb-c1'] + ',' + p['--sl-amb-c2'] + ',' + p['--sl-amb-c3'] + ')';
      box.style.setProperty('--acc', p['--sl-amb-accent']);
      dl.textContent = ds.length + ' 个颜色'; add.disabled = ds.length >= 3; rem.disabled = ds.length <= 1;
    }
    function sync() {
      mAuto.setAttribute('aria-pressed', String(mode !== 'custom')); mCustom.setAttribute('aria-pressed', String(mode === 'custom'));
      sLight.setAttribute('aria-pressed', String(which === 'light')); sDark.setAttribute('aria-pressed', String(which === 'dark'));
      custom.hidden = mode !== 'custom'; intR.value = theme[which].int; grR.value = theme[which].grain;
      box.classList.toggle('dark', ac.isDark());
    }
    function change(rebuild) { drawDots(rebuild); sync(); ac.preview(mode, theme); store(); }
    mAuto.addEventListener('click', () => { mode = 'auto'; change(); live.textContent = '跟随视频'; });
    mCustom.addEventListener('click', () => { mode = 'custom'; change(); live.textContent = '自己配色'; });
    sLight.addEventListener('click', () => { which = 'light'; change(true); });
    sDark.addEventListener('click', () => { which = 'dark'; change(true); });
    add.addEventListener('click', () => { const ds = theme[which].dots; if (ds.length < 3) { ds.push({h: (ds[ds.length - 1].h + 60) % 360, c: .5}); change(true); dotEls[dotEls.length - 1].focus(); } });
    rem.addEventListener('click', () => { const ds = theme[which].dots; if (ds.length > 1) { ds.pop(); change(true); } });
    const prev = document.activeElement;
    const onKey = e => { if (e.key === 'Escape' && !o.host) { e.stopPropagation(); close(); } };
    sh.addEventListener('keydown', onKey);
    x.addEventListener('click', () => close());
    function close() {
      if (current !== api) return; current = null; clearTimeout(timer);
      try { chrome.storage.sync.set({accentMode: mode, accentTheme: theme}); } catch (_) {}
      host.remove(); if (!o.host && prev && prev.focus) try { prev.focus(); } catch (_) {}
    }
    (o.host || document.body || document.documentElement).append(host);
    drawDots(true); sync();
    // accent.js may not have its stored answer yet (an extension page just opened): take storage's, unless already edited.
    let touched = false; box.addEventListener('input', () => { touched = true; }, true); box.addEventListener('keydown', () => { touched = true; }, true); box.addEventListener('pointerdown', () => { touched = true; }, true);
    try {
      chrome.storage.sync.get(['accentMode', 'accentTheme']).then(v => {
        if (touched || current !== api) return;
        mode = v.accentMode === 'custom' ? 'custom' : 'auto'; theme = ac.normalize(v.accentTheme); drawDots(true); sync();
      }, () => {});
    } catch (_) {}
    (mode === 'custom' && dotEls[0] ? dotEls[0] : mode === 'custom' ? mCustom : mAuto).focus();
    const api = {close, root: sh}; current = api; return api;
  }
  root.__BTR_THEME_PICKER__ = Object.freeze({open, close: () => current && current.close()});
})(globalThis);
