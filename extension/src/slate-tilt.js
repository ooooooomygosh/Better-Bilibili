/* BiliThrottle r16 · 卡片 3D 视差微倾 + 液态光泽 — isolated world, loaded lazily through need('island') after idle.
 * Desktop hover on video cards (homepage, 热门, 排行, 搜索): the card leans at most ±2.5° towards the pointer
 * (perspective(900px) rotateX/Y, written as the independent rotate/transform through CSS variables) and a soft
 * radial sheen follows the cursor over the cover. One delegated pointermove listener, throttled to one frame, no
 * per-card observers; off on touch devices, with prefers-reduced-motion, when 转场和入场动画 is off, and when the
 * setting chrome.storage.sync slateTilt is false (default on).
 */
(function (root) {
  'use strict';
  const core = root.__BTR_ISLAND_CORE__, ui = root.__BTR_UI__;
  if (!core || !ui || root.top !== root || root.__BTR_SLATE_TILT__) return;
  root.__BTR_SLATE_TILT__ = true;

  const doc = root.document, html = doc.documentElement;
  const FINE = root.matchMedia('(hover: hover) and (pointer: fine)');
  const STYLE = 'btr-slate-tilt-css';
  // The element that leans, by page: the card itself.
  const CARD = '.bili-video-card,.video-card,.rank-item';
  const SKIP = '[data-btr-pressing],[data-btr-lifted],[data-btr-leaving]';
  const settings = {slateTilt: true, slateEnabled: true, slateMotion: true};
  let on = false, cur = null, frame = 0, last = null;

  const CSS = `
[data-btr-tilt]{transform:perspective(900px) rotateX(var(--btr-tilt-x,0deg)) rotateY(var(--btr-tilt-y,0deg))!important;
  transition:transform 420ms var(--sl-ease-glass,cubic-bezier(.2,.9,.25,1.1))!important;transform-style:preserve-3d}
[data-btr-tilt=live]{transition:transform 90ms linear!important;will-change:transform}
.bili-video-card__image[data-btr-tilt-sheen],.video-card__content [data-btr-tilt-sheen],.rank-item .img[data-btr-tilt-sheen]{position:relative}
[data-btr-tilt-sheen]::after{content:'';position:absolute;inset:0;z-index:3;pointer-events:none;border-radius:inherit;opacity:0;
  background:radial-gradient(circle 220px at var(--btr-sheen-x,50%) var(--btr-sheen-y,50%),rgba(255,255,255,.26),rgba(255,255,255,.08) 38%,transparent 68%);
  mix-blend-mode:soft-light;transition:opacity 320ms ease}
[data-btr-tilt-sheen=on]::after{opacity:1}
html[data-btr-slate-dark] [data-btr-tilt-sheen]::after{background:radial-gradient(circle 220px at var(--btr-sheen-x,50%) var(--btr-sheen-y,50%),rgba(255,255,255,.2),rgba(255,255,255,.06) 38%,transparent 68%)}
@media (prefers-reduced-motion:reduce){[data-btr-tilt]{transform:none!important}[data-btr-tilt-sheen]::after{display:none}}
@media (prefers-reduced-transparency:reduce){[data-btr-tilt-sheen]::after{display:none}}
`;

  function style(add) {
    let st = doc.getElementById(STYLE);
    if (add && !st) { st = doc.createElement('style'); st.id = STYLE; st.textContent = CSS; (doc.head || html).append(st); }
    if (!add && st) st.remove();
  }

  const sheenOf = card => card.querySelector('.bili-video-card__image,.bili-video-card__cover,.img,.video-card__image') || null;

  function clear(card) {
    if (!card) return;
    card.removeAttribute('data-btr-tilt');
    card.style.removeProperty('--btr-tilt-x'); card.style.removeProperty('--btr-tilt-y');
    const sh = sheenOf(card);
    if (sh) { sh.removeAttribute('data-btr-tilt-sheen'); sh.style.removeProperty('--btr-sheen-x'); sh.style.removeProperty('--btr-sheen-y'); }
  }

  function cardAt(t) {
    if (!(t instanceof root.Element)) return null;
    let card = t.closest(CARD);
    if (!card || html.hasAttribute('data-btr-leaving')) return null;
    // The press / lift / cover-fly marks sit on the outer card, so test it before stepping inside to .bili-video-card__wrap.
    if (card.closest(SKIP) || card.querySelector(SKIP)) return null;
    // On the homepage the card itself does not take a transform (it stays flat however it is set), while the
    // .bili-video-card__wrap inside it does: lean that one.
    const inner = card.querySelector(':scope > .bili-video-card__wrap');
    if (inner) card = inner;
    if (card.closest(SKIP) || !card.querySelector('a[href]')) return null;
    if (html.hasAttribute('data-btr-hover-hold')) return null;
    return card;
  }

  function paint() {
    frame = 0;
    if (!on || !last) return;
    const {x, y, target} = last;
    const card = cardAt(target);
    if (card !== cur) { if (cur) ease(cur); cur = card; }
    if (!card) return;
    const a = core.tiltAngles(x, y, card.getBoundingClientRect());
    card.style.setProperty('--btr-tilt-x', a.rx + 'deg');
    card.style.setProperty('--btr-tilt-y', a.ry + 'deg');
    if (card.getAttribute('data-btr-tilt') !== 'live') {
      card.setAttribute('data-btr-tilt', '');
      // Settle in on the spring, then follow the pointer closely.
      requestAnimationFrame(() => { if (cur === card && card.hasAttribute('data-btr-tilt')) card.setAttribute('data-btr-tilt', 'live'); });
    }
    const sh = sheenOf(card);
    if (sh) {
      const r = sh.getBoundingClientRect();
      sh.style.setProperty('--btr-sheen-x', (r.width ? core.clamp((x - r.left) / r.width, 0, 1) * 100 : 50).toFixed(1) + '%');
      sh.style.setProperty('--btr-sheen-y', (r.height ? core.clamp((y - r.top) / r.height, 0, 1) * 100 : 50).toFixed(1) + '%');
      sh.setAttribute('data-btr-tilt-sheen', 'on');
    }
  }

  function move(e) {
    if (!on || e.pointerType === 'touch') return;
    last = {x: e.clientX, y: e.clientY, target: e.target};
    if (!frame) frame = requestAnimationFrame(paint);
  }
  // Let a card settle flat on the spring, then drop the marks.
  function ease(c) {
    c.style.setProperty('--btr-tilt-x', '0deg'); c.style.setProperty('--btr-tilt-y', '0deg');
    c.setAttribute('data-btr-tilt', '');
    const sh = sheenOf(c);
    if (sh) sh.setAttribute('data-btr-tilt-sheen', '');
    clearSoon(c);
  }
  function leave() {
    last = null;
    if (cur) { const c = cur; cur = null; ease(c); }
  }
  // A press must find the card untransformed: the rect and the cover snapshot for the fly are taken from it.
  function press() {
    last = null;
    if (cur) { const c = cur; cur = null; clear(c); }
  }
  function clearSoon(c) { setTimeout(() => { if (c !== cur) clear(c); }, 440); }
  const out = e => { if (!e.relatedTarget) leave(); };

  function apply() {
    const next = settings.slateTilt !== false && settings.slateEnabled !== false && settings.slateMotion !== false &&
      ui.isSlate() && FINE.matches && !ui.reduced?.matches;
    if (next === on) return;
    on = next;
    if (on) {
      style(true);
      doc.addEventListener('pointermove', move, {passive: true});
      doc.addEventListener('pointerleave', leave, {passive: true});
      doc.addEventListener('pointerdown', press, {passive: true, capture: true});
      root.addEventListener('mouseout', out, {passive: true});
      doc.addEventListener('scroll', leave, {passive: true, capture: true});
    } else {
      style(false);
      doc.removeEventListener('pointermove', move);
      doc.removeEventListener('pointerleave', leave);
      doc.removeEventListener('pointerdown', press, true);
      root.removeEventListener('mouseout', out);
      doc.removeEventListener('scroll', leave, true);
      clear(cur); cur = null; last = null;
    }
  }
  try {
    chrome.storage.sync.get(settings).then(v => { Object.assign(settings, v); apply(); }).catch(() => {});
    chrome.storage.onChanged.addListener((ch, area) => {
      if (area !== 'sync') return;
      for (const k of Object.keys(settings)) if (ch[k]) settings[k] = ch[k].newValue !== false;
      apply();
    });
  } catch (_) {}
  ui.onSlate(apply);
  FINE.addEventListener?.('change', apply);
  ui.reduced?.addEventListener?.('change', apply);
})(typeof globalThis !== 'undefined' ? globalThis : this);
