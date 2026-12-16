/* Round 15 · workflow B. Sliding pieces for the browse pages: one thumb glides
 * between the items of a segmented control (search categories and sorts, the
 * popular entries, rank tabs), and one highlight follows the keyboard or the
 * pointer through the search suggestion list. Everything is decoration: no
 * native node is moved or re-parented, clicks and keys stay B 站's. Loaded only
 * where the manifest lists it; the stylesheet already draws a static pill. */
(function (root) {
  'use strict';
  if (typeof module === 'object' && module.exports) { module.exports = {}; return; }
  if (window !== window.top) return;
  const html = document.documentElement;
  const ROUTES = new Set(['search', 'popular', 'rank', 'channel', 'catalog', 'course', 'index']);

  const GROUPS = [
    {route: 'search', box: '.search-tabs .vui_tabs--nav', item: ':scope > .vui_tabs--nav-item', on: '.vui_tabs--nav-item-active'},
    {route: 'search', box: '.search-condition-row', item: ':scope > .vui_button--tab', on: '.vui_button--active'},
    {route: 'popular', box: '.nav-tabs', item: ':scope > .nav-tabs__item', on: '.nav-tabs__item--active'},
    {route: 'rank', box: '.nav-tabs', item: ':scope > .nav-tabs__item', on: '.nav-tabs__item--active'},
    {route: 'rank', box: '.rank-tab', item: ':scope > li', on: '.rank-tab--active'}
  ];
  const ROW_BOX = '.search-input-wrap .suggestions';
  const ROW = '.suggest-item,.trending-item';
  const PANEL = '.search-input-wrap .search-panel';

  const route = () => html.getAttribute('data-btr-surface') || '';
  const active = () => ROUTES.has(route());
  let queued = 0;
  const groups = new Set();

  function thumbOf(box) {
    let t = box.querySelector(':scope > .btr-b-thumb');
    if (!t) {
      t = document.createElement('span');
      t.className = 'btr-b-thumb';
      t.setAttribute('aria-hidden', 'true');
      box.prepend(t);
    }
    return t;
  }

  function place(box, g) {
    const items = [...box.querySelectorAll(g.item)];
    const on = items.find(el => el.matches(g.on));
    const thumb = thumbOf(box);
    if (!on || !box.getClientRects().length) {
      thumb.style.opacity = '';
      if (!on) box.removeAttribute('data-btr-b-ready');
      return;
    }
    // Wrapped rows (rank tabs on narrow screens) keep the per-item pill.
    const top = items[0] && items[0].offsetTop;
    if (items.some(el => Math.abs(el.offsetTop - top) > 2)) {
      box.removeAttribute('data-btr-b-seg');
      return;
    }
    box.setAttribute('data-btr-b-seg', '');
    const x = on.offsetLeft, y = on.offsetTop, w = on.offsetWidth, h = on.offsetHeight;
    if (!w || !h) return;
    const base = Math.max(box.clientWidth, x + w);
    const fresh = !box.hasAttribute('data-btr-b-ready');
    if (fresh) box.setAttribute('data-btr-b-fresh', '');
    box.style.setProperty('--btr-b-w', base + 'px');
    box.style.setProperty('--btr-b-h', h + 'px');
    box.style.setProperty('--btr-b-x', x + 'px');
    box.style.setProperty('--btr-b-y', y + 'px');
    box.style.setProperty('--btr-b-r', Math.max(0, base - w) + 'px');
    box.setAttribute('data-btr-b-ready', '');
    if (fresh) requestAnimationFrame(() => requestAnimationFrame(() => box.removeAttribute('data-btr-b-fresh')));
  }

  const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(() => schedule()) : null;

  function syncGroups() {
    const r = route();
    for (const box of groups) if (!box.isConnected) { groups.delete(box); ro?.unobserve(box); }
    for (const g of GROUPS) {
      if (g.route !== r) continue;
      for (const box of document.querySelectorAll(g.box)) {
        if (!groups.has(box)) { groups.add(box); ro?.observe(box); }
        place(box, g);
      }
    }
  }

  /* Suggestion rows: the highlight is one layer that moves to the active row. */
  const hoverRow = new WeakMap();
  function syncRows() {
    if (route() !== 'search') return;
    for (const box of document.querySelectorAll(ROW_BOX)) {
      let hi = box.querySelector(':scope > .btr-b-rowhi');
      if (!hi) {
        hi = document.createElement('span');
        hi.className = 'btr-b-rowhi';
        hi.setAttribute('aria-hidden', 'true');
        box.prepend(hi);
      }
      box.setAttribute('data-btr-b-rows', '');
      const rows = [...box.querySelectorAll(ROW)];
      const target = hoverRow.get(box) && box.contains(hoverRow.get(box)) ? hoverRow.get(box)
        : rows.find(el => el.classList.contains('active'));
      if (!target) { hi.removeAttribute('data-on'); continue; }
      const was = hi.hasAttribute('data-on');
      if (!was) hi.setAttribute('data-jump', '');
      hi.style.setProperty('--btr-b-y', target.offsetTop + 'px');
      hi.style.setProperty('--btr-b-h', target.offsetHeight + 'px');
      hi.setAttribute('data-on', '');
      if (!was) requestAnimationFrame(() => requestAnimationFrame(() => hi.removeAttribute('data-jump')));
    }
    for (const panel of document.querySelectorAll(PANEL)) {
      if (panel.querySelector(':scope > .btr-b-keys') || !panel.children.length) continue;
      const keys = document.createElement('div');
      keys.className = 'btr-b-keys';
      keys.setAttribute('aria-hidden', 'true');
      keys.innerHTML = '<span><kbd>↑</kbd><kbd>↓</kbd>选择</span><span><kbd>↵</kbd>搜索</span><span><kbd>Esc</kbd>关闭</span>';
      panel.appendChild(keys);
    }
  }

  /* The results step back while the field is focused or its panel is open (the stylesheet's [data-btr-b-dim]). */
  function syncDim() {
    const on = route() === 'search' && (!!document.activeElement?.matches('.search-input-el') ||
      [...document.querySelectorAll(PANEL)].some(p => p.children.length && p.style.display !== 'none' && p.getClientRects().length));
    if (on !== html.hasAttribute('data-btr-b-dim')) html.toggleAttribute('data-btr-b-dim', on);
  }

  function run() {
    queued = 0;
    if (!active()) return;
    try { syncGroups(); syncRows(); syncDim(); } catch (e) { /* decoration only */ }
  }
  function schedule() {
    if (!active()) { html.removeAttribute('data-btr-b-dim'); return; }
    if (queued) return;
    queued = requestAnimationFrame(run);
  }

  const mo = new MutationObserver(records => {
    for (const m of records) {
      const t = m.target;
      if (t instanceof Element && t.closest('.btr-b-thumb,.btr-b-rowhi,.btr-b-keys')) continue;
      schedule();
      return;
    }
  });

  document.addEventListener('pointerover', e => {
    const row = e.target instanceof Element && e.target.closest(ROW);
    const box = row && row.closest(ROW_BOX);
    if (!box) return;
    hoverRow.set(box, row);
    schedule();
  }, {passive: true});
  document.addEventListener('pointerout', e => {
    const row = e.target instanceof Element && e.target.closest(ROW);
    const box = row && row.closest(ROW_BOX);
    if (!box) return;
    if (e.relatedTarget instanceof Node && box.contains(e.relatedTarget)) return;
    hoverRow.delete(box);
    schedule();
  }, {passive: true});
  document.addEventListener('keyup', e => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    // The keyboard takes over from a pointer resting on a row: B 站 moves
    // .active, but the pointer has not moved, so its last row would win.
    for (const box of document.querySelectorAll(ROW_BOX)) hoverRow.delete(box);
    schedule();
  }, {passive: true});
  document.addEventListener('focusin', schedule, {passive: true});
  document.addEventListener('focusout', schedule, {passive: true});
  document.addEventListener('btr-surface-ready', schedule);
  window.addEventListener('resize', schedule, {passive: true});
  document.fonts?.ready.then(schedule).catch(() => {});

  mo.observe(html, {attributes: true, attributeFilter: ['data-btr-surface']});
  mo.observe(document.body || html, {childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'style']});
  schedule();
})(globalThis);
