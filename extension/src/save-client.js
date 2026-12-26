/* 保存, in the page: the menu a save button opens, the card that follows a save, and `start()`, which hands a job to
 * the service worker. Works on any site and brings its own look (the values of src/ui-kit.js, which only B 站's pages
 * load), inside shadow roots in the top layer: over full screen, and out of reach of the page's styles.
 *
 *   __BTR_SAVE__.start(job, {frames?}) → Promise<{ok, id?, error?}>
 *   __BTR_SAVE__.menu(anchor, items, {title}) — item {icon, label, note?, job?, run?}
 *   __BTR_SAVE__.image(url, 'png' | 'jpg')
 *   __BTR_SAVE__.failed(name, text, again?) · saved(name, note, download?)   a card for something done elsewhere
 *   __BTR_SAVE__.look — {css, icon, dark, host} for the other panels of this feature
 * A job may say `here: true`: its files answer only to this page, so the work is done here (save-work.js, on demand). */
(function (root) {
  'use strict';
  if (root.__BTR_SAVE__) return;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');

  /* ---------- look ---------- */
  const SNAPPY = 'linear(0,.05,.166,.31,.457,.593,.709,.804,.877,.931,.968,.993,1.008,1.016,1.02,1.02,1.018,1.015,1.012,1.009,1.007,1.005,1.003,1.002,1)';
  const SOFT = 'linear(0,.043,.146,.276,.41,.535,.644,.734,.806,.861,.903,.934,.956,.972,.982,.99,.995,.998,1,1.001,1.002,1.002,1.002,1.002,1.001,1.001,1.001,1)';
  const CSS = `:host{all:initial}*{box-sizing:border-box;margin:0}[hidden]{display:none!important}
.r{--card:#fefefd;--well:#f2f1ee;--key:#fff;--ink:#19191b;--ink2:#4f4f55;--ink3:#66666c;--line:rgb(20 20 22/.09);--line2:rgb(20 20 22/.17);--hover:rgb(20 20 22/.05);--sel:rgb(20 20 22/.075);--on:#fefefd;--accent:#fb7299;--mark:#b42459;--ok:#23855a;--bad:#c4343c;--track:#dddcd8;
--float:0 0 0 .5px rgb(20 20 22/.12),0 24px 48px -20px rgb(20 20 22/.3),0 4px 12px -4px rgb(20 20 22/.1);--snappy:240ms ${SNAPPY};--soft:360ms ${SOFT};
font:400 14px/20px -apple-system,BlinkMacSystemFont,"PingFang SC","HarmonyOS Sans SC","Microsoft YaHei","Segoe UI",sans-serif;color:var(--ink);-webkit-font-smoothing:antialiased;text-align:left;color-scheme:light}
.r.dark{--card:#1f1f22;--well:#2a2a2d;--key:#48484c;--ink:#f5f4f2;--ink2:#bfbec2;--ink3:#9b9aa0;--line:rgb(255 255 255/.09);--line2:rgb(255 255 255/.17);--hover:rgb(255 255 255/.06);--sel:rgb(255 255 255/.1);--on:#1c1c1e;--mark:#ff9fbc;--ok:#4cc38a;--bad:#ff7a80;--track:#46464a;--float:0 0 0 .5px rgb(255 255 255/.12),0 24px 48px -20px rgb(0 0 0/.8),0 4px 12px -4px rgb(0 0 0/.5);color-scheme:dark}
button{all:unset;box-sizing:border-box;font:inherit;cursor:pointer;-webkit-tap-highlight-color:transparent}
button:focus-visible,input:focus-visible{outline:2px solid var(--mark);outline-offset:2px}
svg{display:block;flex:none;fill:none;stroke:currentColor;stroke-width:1.6;stroke-linecap:round;stroke-linejoin:round}
@media (prefers-reduced-motion:reduce){*,*::before,*::after{animation:none!important;transition:none!important}}
@media (forced-colors:active){.box{border:1px solid CanvasText}}`;
  const PATHS = {
    gif: 'M4 6.5A2.5 2.5 0 0 1 6.5 4h11A2.5 2.5 0 0 1 20 6.5v11a2.5 2.5 0 0 1-2.5 2.5h-11A2.5 2.5 0 0 1 4 17.5zM10 10.2a2 2 0 1 0 0 3.6V12.2H9M12.6 9.8v4.4M15 14.2V9.8h2.2M15 12h1.8',
    video: 'M4 7.5A2.5 2.5 0 0 1 6.5 5h11A2.5 2.5 0 0 1 20 7.5v9a2.5 2.5 0 0 1-2.5 2.5h-11A2.5 2.5 0 0 1 4 16.5zM10.3 9.2v5.6l4.6-2.8z',
    audio: 'M9 17.5a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0Zm0 0V6l11-2v11.5m0 0a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0Z',
    image: 'M4 6.5A2.5 2.5 0 0 1 6.5 4h11A2.5 2.5 0 0 1 20 6.5v11a2.5 2.5 0 0 1-2.5 2.5h-11A2.5 2.5 0 0 1 4 17.5zM4.5 16.5 9 12l3.5 3.5 2.5-2.5 4.5 4.5M15.8 8.7h.01',
    text: 'M4 6.5A2.5 2.5 0 0 1 6.5 4h11A2.5 2.5 0 0 1 20 6.5v11a2.5 2.5 0 0 1-2.5 2.5h-11A2.5 2.5 0 0 1 4 17.5zM7.5 13h4m2.5 0h2.5M7.5 16h2m2.5 0h4.5',
    danmaku: 'M5.5 5h13A2.5 2.5 0 0 1 21 7.5v8a2.5 2.5 0 0 1-2.5 2.5H12l-4 3v-3H5.5A2.5 2.5 0 0 1 3 15.5v-8A2.5 2.5 0 0 1 5.5 5ZM8 9.5h8m-6 4h7',
    down: 'M12 4v11m0 0-4.2-4.2M12 15l4.2-4.2M5 19.5h14', check: 'm5.5 12.5 4.2 4.2 8.8-9', warn: 'M12 8v4.8m0 3.2h.01M12 3.5a8.5 8.5 0 1 0 0 17 8.5 8.5 0 0 0 0-17Z', x: 'm7 7 10 10M17 7 7 17', go: 'm9.5 6.5 5.5 5.5-5.5 5.5'
  };
  const icon = (name, size = 20) => `<svg viewBox="0 0 24 24" width="${size}" height="${size}" aria-hidden="true"><path d="${PATHS[name] || PATHS.down}"/></svg>`;

  /** Light or dark as the page is now: B 站's answer where ui-kit has one, else what is painted behind the text. */
  function dark() {
    const sheet = root.__BTR_READER__?.dark();
    if (sheet != null) return sheet;
    const kit = root.__BTR_UI__?.isDark;
    if (kit) return !!kit();
    for (const el of [document.body, document.documentElement]) {
      const m = el && getComputedStyle(el).backgroundColor.match(/[\d.]+/g)?.map(Number);
      if (m && (m.length < 4 || m[3] > .5)) return m[0] * .2126 + m[1] * .7152 + m[2] * .0722 < 110;
    }
    return matchMedia('(prefers-color-scheme: dark)').matches;
  }
  const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
  /** A shadow root in the top layer with the look on `.r`. `top()` puts it back above a player that went full screen. */
  function host(tag, css) {
    const h = document.createElement(tag), sr = h.attachShadow({mode: 'open'}), r = el('div', `r${dark() ? ' dark' : ''}`);
    h.popover = 'manual'; h.dataset.btrFlowOwned = '';
    // It has a dark look of its own: 网页深色 (web-dark.js) finds shadow roots by this property and would recolour it again.
    Object.defineProperty(h, 'shadowRoot', {value: null});
    h.style.cssText = 'all:initial;position:fixed;inset:0;width:auto;height:auto;margin:0;padding:0;border:0;background:none;overflow:visible;pointer-events:none;z-index:2147483647';
    const st = el('style', null, CSS + css); sr.append(st, r);
    const top = () => { try { if (h.matches(':popover-open')) h.hidePopover(); h.showPopover(); } catch (_) { /* no popover: the z-index has to do */ } };
    document.documentElement.append(h); top();
    // Keys typed here are not the page's shortcuts.
    for (const t of ['keydown', 'keyup', 'keypress']) h.addEventListener(t, e => e.stopPropagation());
    return {h, sr, r, top};
  }

  /* ---------- the menu ---------- */
  const MENU = `.m{position:absolute;pointer-events:auto;min-width:216px;max-width:min(340px,calc(100vw - 16px));max-height:min(440px,calc(100vh - 16px));overflow:auto;overscroll-behavior:contain;padding:4px;border-radius:12px;background:var(--card);box-shadow:var(--float);animation:in var(--soft)}
@keyframes in{from{opacity:0;scale:.94}}
.m.out{opacity:0;scale:.97;transition:opacity 120ms ease-in,scale 120ms ease-in}
.t{padding:8px 10px 6px;font-size:12px;line-height:16px;color:var(--ink3);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.i{display:flex;align-items:center;gap:10px;width:100%;min-height:36px;padding:6px 10px;border-radius:8px}
.i:hover,.i:focus-visible{background:var(--hover);outline:none}.i:focus-visible{box-shadow:inset 0 0 0 2px var(--mark)}.i:active{background:var(--sel)}
.i svg{color:var(--ink2)}.i b{flex:1;min-width:0;font-weight:400;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.i span{flex:none;font-size:12px;color:var(--ink3);font-variant-numeric:tabular-nums}`;
  let shut = null;
  function menu(anchor, items, {title = ''} = {}) {
    shut?.(false);
    const {h, sr, r} = host('btr-save-menu', MENU), box = el('div', 'm box');
    box.setAttribute('role', 'menu'); if (title) { box.setAttribute('aria-label', title); box.append(el('div', 't', title)); }
    const close = (back = true) => {
      if (shut !== close) return;
      shut = null; stop.abort();
      if (reduced.matches) h.remove(); else { box.classList.add('out'); setTimeout(() => h.remove(), 130); }
      if (back) (anchor.shadowRoot?.querySelector('button') || anchor).focus?.({preventScroll: true});
    };
    shut = close;
    for (const it of items) {
      const b = el('button', 'i'); b.type = 'button'; b.setAttribute('role', 'menuitem');
      b.innerHTML = icon(it.icon); b.append(el('b', null, it.label)); if (it.note) b.append(el('span', null, it.note));
      b.addEventListener('click', () => { close(false); if (it.run) it.run(); else if (it.job) start(it.job); });
      box.append(b);
    }
    r.append(box);
    // Under the button, or above it when there is more room there; the menu grows out of the button's corner.
    const a = anchor.getBoundingClientRect(), w = box.offsetWidth, hgt = box.offsetHeight, below = innerHeight - a.bottom, up = below < hgt + 12 && a.top > below;
    const x = Math.max(8, Math.min(innerWidth - w - 8, a.right - w)), y = up ? Math.max(8, a.top - hgt - 6) : Math.min(innerHeight - hgt - 8, a.bottom + 6);
    box.style.left = `${x}px`; box.style.top = `${Math.max(8, y)}px`; box.style.transformOrigin = `${Math.round(a.left + a.width / 2 - x)}px ${up ? '100%' : '0'}`;
    const stop = new AbortController(), {signal} = stop, rows = [...box.querySelectorAll('.i')];
    sr.addEventListener('keydown', e => {
      const i = rows.indexOf(sr.activeElement), n = {ArrowDown: i + 1, ArrowUp: i - 1, Home: 0, End: rows.length - 1}[e.key];
      if (n !== undefined) { e.preventDefault(); rows[(n + rows.length) % rows.length]?.focus(); }
      else if (e.key === 'Escape' || e.key === 'Tab') { e.preventDefault(); close(); }
    }, {signal});
    addEventListener('pointerdown', e => { if (e.composedPath()[0] !== h && !e.composedPath().includes(h)) close(false); }, {capture: true, signal});
    addEventListener('scroll', e => { if (!e.composedPath?.().includes(h)) close(false); }, {capture: true, passive: true, signal});
    for (const t of ['resize', 'blur', 'popstate']) addEventListener(t, () => close(false), {signal});
    rows[0]?.focus({preventScroll: true});
  }

  /* ---------- the cards ---------- */
  const CARDS = `.s{position:absolute;left:20px;bottom:20px;display:flex;flex-direction:column;gap:8px;width:min(340px,calc(100vw - 40px))}
.c{position:relative;display:grid;grid-template-columns:20px minmax(0,1fr) auto;gap:2px 12px;align-items:center;padding:12px 10px 14px 14px;border-radius:12px;background:var(--card);box-shadow:var(--float);pointer-events:auto;overflow:hidden;animation:up var(--soft)}
@keyframes up{from{opacity:0;translate:0 12px}}
.c.out{opacity:0;translate:-12px 0;transition:opacity 160ms ease-in,translate 160ms ease-in}
.c>svg{grid-row:1/3;color:var(--ink2)}.c.done>svg{color:var(--ok)}.c.error>svg{color:var(--bad)}
.n{font-weight:500;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.d{grid-column:2;font-size:12px;line-height:17px;color:var(--ink3);font-variant-numeric:tabular-nums}
.a{grid-column:3;grid-row:1/3;display:flex;align-items:center;gap:2px}
.a button{display:grid;place-items:center;min-width:28px;height:28px;border-radius:8px;color:var(--ink3);transition:background-color 150ms,color 150ms}.a button:hover{background:var(--hover);color:var(--ink)}
.a .w{padding:0 10px;font-size:13px;font-weight:500;color:var(--ink)}
.p{position:absolute;inset:auto 0 0;height:3px;background:var(--line)}.p i{display:block;height:100%;background:var(--accent);transform-origin:0 50%;transform:scaleX(var(--v,0));transition:transform 260ms linear}
.p.wait i{width:34%;transform:none;animation:go 1.3s ease-in-out infinite}@keyframes go{from{translate:-100%}to{translate:300%}}
.c:is(.done,.error) .p{opacity:0;transition:opacity 200ms}`;
  let stack = null;
  const cards = new Map();
  function card(job) {
    if (!stack?.h.isConnected) { stack = host('btr-save-cards', CARDS); const s = el('div', 's'); s.setAttribute('role', 'status'); stack.r.append(s); stack.s = s; }
    else { stack.top(); stack.r.classList.toggle('dark', dark()); }
    const c = el('div', 'c box'), name = el('div', 'n', job.name), note = el('div', 'd', '正在准备'), acts = el('div', 'a'), bar = el('div', 'p wait');
    bar.append(el('i')); name.title = job.name;
    c.insertAdjacentHTML('afterbegin', icon(job.kind === 'gif' ? 'gif' : job.kind === 'm4a' ? 'audio' : 'down'));
    c.append(name, note, acts, bar); stack.s.append(c);
    let timer = 0, state = 'running', cancel = () => {};
    const button = (text, label, fn) => { const b = el('button', text ? 'w' : '', text || null); b.type = 'button'; if (!text) b.innerHTML = icon('x', 18); if (label) b.setAttribute('aria-label', label); b.addEventListener('click', fn); acts.append(b); return b; };
    const leave = () => { clearTimeout(timer); if (reduced.matches) c.remove(); else { c.classList.add('out'); setTimeout(() => c.remove(), 170); } setTimeout(() => { if (stack && !stack.s.childElementCount) { stack.h.remove(); stack = null; } }, 200); };
    const later = ms => { clearTimeout(timer); timer = setTimeout(leave, ms); };
    c.addEventListener('pointerenter', () => clearTimeout(timer)); c.addEventListener('pointerleave', () => { if (state !== 'running') later(2500); });
    button('', '取消', () => cancel());
    const set = (cls, mark) => { state = cls; c.classList.add(cls); c.querySelector('svg').outerHTML = icon(mark); acts.replaceChildren(); };
    const core = root.__BTR_SAVE_CORE__, size = n => core ? core.sizeText(n) : '';
    return {
      onCancel(fn) { cancel = fn; },
      progress({phase, done = 0, bytes, total}) {
        if (state !== 'running') return;
        const gif = job.kind === 'gif', p = phase === 'fetch' ? done * (gif ? .4 : .97) : phase === 'convert' ? .4 + done * .59 : .98;
        bar.classList.toggle('wait', phase === 'fetch' && !done && !total); c.style.setProperty('--v', p.toFixed(3));
        note.textContent = phase === 'convert' ? `正在做成 GIF ${Math.round(done * 100)}%` : phase === 'write' ? '正在写入文件' : done || total ? `正在下载 ${Math.round(done * 100)}%${total > 1e6 ? ` · ${size(bytes)} / ${size(total)}` : ''}` : bytes ? `正在下载 ${size(bytes)}` : '正在下载';
      },
      done({size: n, download, note: more} = {}) {
        set('done', 'check'); note.textContent = ['已保存', n ? size(n) : '', more].filter(Boolean).join(' · ');
        if (download != null) button('打开文件夹', '', () => { chrome.runtime.sendMessage({type: 'save-show', download}).catch(() => {}); leave(); });
        button('', '关闭', leave); later(6000);
      },
      fail(text, again) {
        set('error', 'warn'); note.textContent = text || '没存成，再试一次。'; c.setAttribute('role', 'alert');
        if (again) button('重试', '', () => { leave(); again(); });
        button('', '关闭', leave); later(15000);
      },
      leave
    };
  }
  addEventListener('fullscreenchange', () => stack?.top());

  /* ---------- a save ---------- */
  chrome.runtime.onMessage.addListener(m => {
    if (m?.type !== 'save-progress') return false;
    const s = cards.get(m.id);
    if (!s) return false;
    if (m.state === 'running') s.card.progress(m);
    else { cards.delete(m.id); if (m.state === 'done') s.card.done(m); else if (m.state === 'cancelled') s.card.leave(); else s.failed(m.error); }
    return false;
  });
  const send = m => { try { return chrome.runtime.sendMessage(m).catch(() => null); } catch (_) { return Promise.resolve(null); } };

  /** Makes the file in this page and saves it as a link would. */
  async function here(job, c, again) {
    const stop = new AbortController();
    c.onCancel(() => { stop.abort(); c.leave(); });
    try {
      if (!root.__BTR_SAVE_WORK__ && !(await send({type: 'save-tools'}))?.ok) throw new Error('tools');
      const blob = await root.__BTR_SAVE_WORK__.run(job, {signal: stop.signal, report: c.progress});
      stop.signal.throwIfAborted();
      put(blob, `${root.__BTR_SAVE_CORE__.fileName(job.name)}.${root.__BTR_SAVE_CORE__.extOf(job)}`);
      c.done({size: blob.size});
      return {ok: true};
    } catch (e) {
      if (stop.signal.aborted) return {ok: false, error: ''};
      const error = root.__BTR_SAVE_WORK__?.explain(e) || '没存成，刷新页面再试一次。';
      c.fail(error, again);
      return {ok: false, error};
    }
  }
  function put(blob, name) {
    const a = document.createElement('a'), url = URL.createObjectURL(blob);
    a.href = url; a.download = name; a.style.display = 'none';
    document.documentElement.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  }

  // chrome.runtime uses JSON. Only the current packet needs a string copy of its images.
  function frameURL(frame) {
    if (typeof frame === 'string') return frame;
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(frame);
    });
  }
  async function start(job, {frames} = {}) {
    const c = card(job), again = () => start(job, {frames});
    if (job.here && job.kind !== 'file') return here(job, c, again);
    let cancelled = false;
    c.onCancel(() => { cancelled = true; c.leave(); });
    const r = await send({type: 'save-start', job: {...job, page: location.origin}});
    if (cancelled) { if (r?.ok) await send({type: 'save-cancel', id: r.id}); return {ok: false, error: ''}; }
    if (!r?.ok) { if (r?.error === '') c.leave(); else c.fail(r ? r.error : '扩展更新过了，刷新页面再试。', r ? again : null); return r || {ok: false, error: '刷新页面再试。'}; }
    // A server that only answers its own pages turns the browser's download away: fetch the file from here.
    cards.set(r.id, {card: c, failed: text => { if (job.here) { c.leave(); here(job, card(job), again); } else c.fail(text, again); }});
    c.onCancel(() => { cancelled = true; send({type: 'save-cancel', id: r.id}); });
    if (frames) try {
      for (let i = 0; i < frames.length && cards.has(r.id) && !cancelled; i += 6) {
        const packet = await Promise.all(frames.slice(i, i + 6).map(frameURL));
        if (cancelled) break;
        const ack = await send({type: 'workshop-frames', id: r.id, frames: packet, last: i + 6 >= frames.length});
        if (!ack?.ok) throw new Error('frames');
      }
    } catch (_) {
      if (!cancelled && cards.delete(r.id)) {
        send({type: 'save-cancel', id: r.id});
        c.fail('录制的画面没能传完，请重试。', again);
      }
      return {ok: false};
    }
    return r;
  }

  /* ---------- a picture in another format ---------- */
  async function image(url, type) {
    const mime = type === 'png' ? 'image/png' : 'image/jpeg', path = (() => { try { const p = decodeURIComponent(new URL(url, location.href).pathname.split('/').pop()); return p.replace(/\.\w{1,5}$/, ''); } catch (_) { return ''; } })();
    const shown = [...document.images].find(i => i.currentSrc === url || i.src === url), name = (path.length > 3 && !/^[\w-]{28,}$/.test(path) ? path : shown?.alt?.trim() || document.title || path || '图片').slice(0, 80);
    const c = card({kind: 'file', name});
    try {
      const blob = await (await fetch(url)).blob(), img = new Image();
      img.src = URL.createObjectURL(blob);
      try { await img.decode(); } finally { URL.revokeObjectURL(img.src); }
      const cv = document.createElement('canvas'), g = (cv.width = img.naturalWidth || 1024, cv.height = img.naturalHeight || 1024, cv.getContext('2d'));
      if (type !== 'png') { g.fillStyle = '#fff'; g.fillRect(0, 0, cv.width, cv.height); }
      g.drawImage(img, 0, 0, cv.width, cv.height);
      const out = await new Promise(ok => cv.toBlob(ok, mime, .94));
      if (!out) throw new Error('canvas');
      put(out, `${root.__BTR_SAVE_CORE__.fileName(name, '图片')}.${type}`); c.done({size: out.size});
    } catch (_) {
      // The picture's server does not let the page read it: the original file is still there to be saved.
      c.leave();
      if (/^https?:/.test(url)) start({kind: 'file', src: {type: 'url', url}, name, ext: (/\.(png|jpe?g|webp|avif|gif|svg|bmp)(?:$|[?#])/i.exec(url) || [])[1] || 'jpg', site: location.hostname});
      else card({kind: 'file', name}).fail('这张图片取不到。');
    }
  }

  /** Something that could not even start says so where a finished save would. */
  const failed = (name, text, again) => { card({kind: 'file', name}).fail(text, again); };
  /** Files that did not go through `start`. */
  const saved = (name, note, download) => { card({kind: 'file', name}).done({note, download}); };

  root.__BTR_SAVE__ = Object.freeze({start, failed, saved, menu, image, look: Object.freeze({css: CSS, icon, dark, host, el})});
})(globalThis);
