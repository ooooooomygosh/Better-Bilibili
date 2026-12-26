/* BiliThrottle 场记 (Slate) — the homepage's lead card. Isolated world, document_start, homepage only.
 *
 * B 站's first screen and each AI selection can have a lead: the card with the most danmaku (plays break
 * a tie, or decide where no card shows danmaku), and only when a 2×2 card leaves the rows as full as they would be
 * without it. It is marked data-btr-hero (CSS spans it 2×2 and moves it first with `order`); its plays and danmaku go
 * after its UP line (data-btr-tally, printed by CSS). B 站's card nodes are only marked, never moved or edited.
 *
 * In 换一批 mode B 站's own grid also ends on a full row: home-enhancer.js tops it up with cards of ours (data-btr-fill)
 * and calls lead() in the same frame; whatever overhangs the last full row is marked data-btr-overflow, our cards first.
 * After a warm swap (data-btr-own) B 站's cards are hidden and only ours (data-btr-flow-owned) count.
 *
 * A batch's lead is decided once: it stays with its video while that is in the grid and still fits, whatever B 站 adds
 * later, so the 2×2 card never changes under the pointer. A new batch picks afresh; a Back names the lead it had (hold()).
 *
 * No layout is read: columns come from slate-home.css's breakpoints (5 / 4 / 3 / 2 at 1400 / 1100 / 680 px) and a cell
 * counts unless a mark or a known hidden class says otherwise. So lead() and trim() run in the same task as the change
 * that calls for them, before that frame is drawn and before hydration (mark()), and write only what changes.
 */
(function () {
  'use strict';
  /**
   * Which card leads a batch: the most danmaku, plays breaking a tie; the most plays when no card has a danmaku count.
   * A card needs 2000 plays and must not be a short (< 60 s); fewer than `min` such cards and nothing leads.
   * cards: [{views, danmaku, seconds?, skip?}] → {index, why: 'talk'|'views'|''}; index -1 = none.
   */
  function choose(cards, min = 4) {
    const ok = c => !!c && !c.skip && Number.isFinite(c.views) && c.views >= 2000 && !(c.seconds > 0 && c.seconds < 60);
    const idx = cards.map((c, i) => ok(c) ? i : -1).filter(i => i >= 0);
    if (idx.length < min) return {index: -1, why: ''};
    const dm = i => Number.isFinite(cards[i].danmaku) && cards[i].danmaku > 0 ? cards[i].danmaku : -1;
    const talk = idx.some(i => dm(i) >= 0);
    const best = idx.reduce((a, b) => (talk && dm(b) !== dm(a) ? dm(b) > dm(a) : cards[b].views > cards[a].views) ? b : a);
    return {index: best, why: talk ? 'talk' : 'views'};
  }
  /** Cells left empty after `cards` cards, one of them a 2×2 lead when `lead`: what completes the last row. A lead always
   * stands on two full rows. */
  function rest(cards, lead, columns) {
    if (!(cards > 0) || !(columns > 0)) return 0;
    const used = cards + (lead ? 3 : 0), rows = Math.max(lead ? 2 : 1, Math.ceil(used / columns));
    return rows * columns - used;
  }
  if (typeof module === 'object' && module.exports) { module.exports = {pickLead: choose, rest}; return; }
  const core = globalThis.__BTR_SLATE_CORE__, site = globalThis.__BTR_BILIBILI_SITE__;
  if (!core || window.top !== window || globalThis.__BTR_SLATE_HOME__) return;
  const html = document.documentElement;
  const ITEM = ':scope > :is(.feed-card,.bili-video-card,.bili-feed-card,[data-btr-fill])';
  const on = () => /(^|\s)home(\s|$)/.test(html.getAttribute('data-btr-slate') || '') && /(^|\s)hero(\s|$)/.test(html.getAttribute('data-btr-slate') || '')
    && html.hasAttribute('data-btr-home-clean') && !html.hasAttribute('data-btr-home-fallback');
  const homeOn = () => /(^|\s)home(\s|$)/.test(html.getAttribute('data-btr-slate') || '') && html.hasAttribute('data-btr-home-clean') && !html.hasAttribute('data-btr-home-fallback');
  const isHome = () => site?.isHomePath ? site.isHomePath(location.pathname) : /^\/(?:index\.html)?$/.test(location.pathname);
  if (!isHome()) return;
  const timers = new WeakMap();
  let gridObserver = null, watched = null;

  const text = (root, sel) => root.querySelector(sel)?.textContent.trim() || '';
  /** A count as the card shows it ("110.2万"); our own feed cards may carry a number instead. */
  const shown = (raw, n) => typeof raw === 'string' && raw.trim() ? raw.trim() : Number.isFinite(n) && n > 0 ? core.short(n).join('') : '';
  /** Numbers from a card: our own feed cards carry their data, B 站's are read from the text. */
  function facts(item) {
    if (item.hidden || item.matches('[data-btr-ad],[data-btr-filtered],[data-btr-dup],[data-btr-empty]') || item.closest('[hidden]')) return {skip: true};
    if (owned(item) || isSpare(item)) return {skip: true};
    if (!item.querySelector('.bili-video-card__image--link,a[href*="/video/"]') || item.querySelector('.bili-live-card,.bili-video-card__info--ad')) return {skip: true};
    const c = item.__btrCard || item.querySelector('.feed-card')?.__btrCard;
    if (c) {
      const views = Number(c.viewCount) || core.count(c.views), danmaku = core.count(c.danmaku);
      return {views, danmaku, hours: c.pubdate ? core.hoursSince(c.pubdate) : core.ageHours(c.date), exact: c.pubdate > 0 || core.ageExact(c.date), seconds: Number(c.seconds) || 0,
        viewsText: shown(c.views, views), danmakuText: shown(c.danmaku, danmaku)};
    }
    // One node per stat: the item holds an icon and the number. Also listing the inner --text node read every number
    // twice, so stats[1] was the play count again and every card's danmaku density came out as ×1.0.
    const stats = [...item.querySelectorAll('.bili-video-card__stats--item')].map(n => n.textContent.trim());
    const dur = text(item, '.bili-video-card__stats__duration').split(':').map(Number);
    const seconds = dur.every(Number.isFinite) ? dur.reduce((a, b) => a * 60 + b, 0) : 0;
    const date = text(item, '.bili-video-card__info--date');
    return {views: core.count(stats[0]), danmaku: core.count(stats[1]), hours: core.ageHours(date), exact: core.ageExact(date), seconds,
      viewsText: stats[0] || '', danmakuText: stats[1] || ''};
  }

  /** The lead's plays and danmaku after its UP line ("· 977.8万播放 · 8.1万弹幕"), the numbers B 站's card already
   * shows. An attribute on the card's UP link that slate-home.css prints (::after): written in the same pass as the
   * lead mark, before or after hydration, so the lead never changes its look once painted, and no node is added. */
  const OWNER = '.bili-video-card__info--owner';
  const tallyOf = c => [[c.viewsText, '播放'], [c.danmakuText, '弹幕']].filter(([n]) => n).map(([n, unit]) => `· ${n}${unit}`).join(' ');
  function tally(item, c, retained = false) {
    // Reuse precisely the image URL already selected by the page. Only a
    // decoded CDN poster can tint the caption, never a URL supplied as CSS.
    const img = c && item.querySelector('.bili-video-card__cover img');
    const url = img?.currentSrc || img?.src || '';
    const style = item?.style;
    const art = /^https:\/\/(?:[a-z0-9-]+\.)+hdslb\.com\//i.test(url) ? 'url(' + JSON.stringify(url) + ')' : '';
    if (style && style.getPropertyValue('--btr-lead-art') !== art) style.setProperty('--btr-lead-art', art);
    const owner = item?.querySelector(OWNER);
    if (!retained) for (const n of item?.parentElement?.querySelectorAll(`:scope > * ${OWNER}[data-btr-tally]`) || []) if (n !== owner) n.removeAttribute('data-btr-tally');
    if (!owner) return;
    const t = c ? tallyOf(c) : '';
    if (!t) { if (owner.hasAttribute('data-btr-tally')) owner.removeAttribute('data-btr-tally'); }
    else if (owner.getAttribute('data-btr-tally') !== t) owner.setAttribute('data-btr-tally', t);
  }

  /** 已关注 is about you, so its tag is the one pink tag on a card: mark the grid item (as home-enhancer.js marks ads). */
  function follows(items, show) {
    for (const n of items) {
      const v = show && [...n.querySelectorAll('.bili-video-card__info--icon-text')].some(t => t.textContent.trim() === '已关注');
      if (v !== n.hasAttribute('data-btr-followed')) n.toggleAttribute('data-btr-followed', v);
    }
  }

  /** Columns the grid lays out: under 场记 the breakpoints of slate-home.css (repeat(5|4|3|2) at 1400 / 1100 / 680 px), read
   * from matchMedia, which needs no layout. Elsewhere (classic look) the computed style, as before. */
  const compact = matchMedia('(max-width:679px)'), narrow = matchMedia('(max-width:1099px)'), medium = matchMedia('(max-width:1399px)');
  // Keep these breakpoints in sync with --btr-density-cols in slate-home.css.
  const wide = matchMedia('(min-width:1800px)'), roomy = matchMedia('(min-width:2200px)');
  function breakpointColumns() {
    const density = html.getAttribute('data-btr-density');
    if (compact.matches) return 2;
    if (density === 'large') return narrow.matches ? 2 : medium.matches ? 3 : 4;
    if (density === 'compact') return narrow.matches ? 3 : medium.matches ? 5 : roomy.matches ? 8 : wide.matches ? 7 : 6;
    return narrow.matches ? 3 : medium.matches ? 4 : 5;
  }
  const columns = grid => homeOn() ? breakpointColumns() : getComputedStyle(grid).gridTemplateColumns.split(' ').filter(Boolean).length || 1;
  /* A grid child that takes no cell: our marks (home-enhancer.js hides these), B 站's pieces the 场记 grid hides or
   * positions outside the cells (carousel, floors, the 换一换 button). */
  // B 站's loader skeletons (bare .bili-video-card with a skeleton inside; the ones 换一换 shows while it loads are
  // .feed-card and do take their cells) and its load-more anchor: slate-home.css hides them from the first frame.
  const NO_SLOT = '[data-btr-filtered],[data-btr-dup],[data-btr-empty],[hidden],.recommended-swipe,.floor-single-card,.feed-roll-btn,.flexible-roll-btn,[data-btr-native-refresh],.load-more-anchor,.bili-video-card:not(.feed-card):has(>.bili-video-card__skeleton),style,script,template';
  /** A warm 换一批 swap hides B 站's cards behind data-btr-own on the grid: only ours count there (home-enhancer.js
   * hides every child that is not data-btr-flow-owned by the same rule). */
  const owned = n => !!n.parentElement?.hasAttribute('data-btr-own') && !n.hasAttribute('data-btr-flow-owned');
  /** B 站's own grid: marked data-btr-grid after hydration, found by its place in the markup before (mark()). */
  const native = grid => grid.matches('[data-btr-grid],:is(.recommended-container_floor-aside,.recommended-container,.recommended-container_overseas)>.container') && !grid.closest('[data-btr-flow-owned]');
  // A slot takes a cell unless trim() cut it (data-btr-overflow); lead and trim decide on slots, so a pass does not need
  // to take the cut away first and put it back (every write restyles the card).
  // An ad keeps its cell while 隐藏广告 is off. 页面净化 (clean-core.js) takes two kinds of card out with a rule alone, no
  // mark on the card: 「被插件屏蔽」 placeholders and live rooms.
  const SWEPT = [['data-btr-clean-adblock-tips', ':has(.bili-video-card > div:only-child:not([class*="bili-video-card"]))'],
    ['data-btr-clean-home-live', '.bili-live-card,:has(.bili-live-card,a[href*="live.bilibili.com"])']];
  const swept = n => SWEPT.some(([flag, sel]) => html.hasAttribute(flag) && n.matches(sel));
  const isSlot = n => !n.matches(NO_SLOT) && !owned(n) && !(n.hasAttribute('data-btr-ad') && html.hasAttribute('data-btr-hide-ads')) && !(native(n.parentElement) && swept(n));
  const isCell = n => isSlot(n) && !n.hasAttribute('data-btr-overflow');
  /** Cells the grid fills now: every child that takes part in the layout, by our marks. */
  const cells = grid => [...grid.children].filter(isCell).length;
  /* 无限下滑: home-infinite.js completes the last row of B 站's grid with spare cards of ours. How many it needs follows
   * from B 站's cards and their lead, and the lead follows from B 站's cards, so the spares themselves count for neither:
   * counted, adding them changes the answer that asked for them, and the row is built and taken down for ever. A
   * restored batch's cards (data-btr-own-card) stand for B 站's. */
  const SPARE = '[data-btr-fill]:not([data-btr-own-card])';
  const completes = grid => !!grid && html.hasAttribute('data-btr-infinite') && native(grid);
  const isSpare = n => n.matches(SPARE) && completes(n.parentElement);
  /** Spares the last row of a 无限下滑 grid calls for, and those it has. In our own batches nothing is a spare: every
   * card stays, and `want` is what is missing. null: not a grid whose cells can be counted here. */
  function tail(grid) {
    if (!homeOn() || !(completes(grid) || (html.hasAttribute('data-btr-infinite') && grid?.closest('#btr-flow-feed')))) return null;
    if (grid.hasAttribute('data-btr-stream')) return {want: rest(grid.childElementCount, false, columns(grid)), have: 0};
    const slots = [...grid.children].filter(isSlot), base = slots.filter(n => !n.matches(SPARE));
    return {want: rest(base.length, base.some(n => n.hasAttribute('data-btr-hero')), columns(grid)), have: slots.length - base.length};
  }
  /** A 2×2 lead takes three more cells. Our own batches are sized for it (home-infinite.js): lead when that leaves no
   * more empty cells in the last row than no lead would. B 站's own grid in 换一批 mode is cut to full rows, so the
   * lead only needs two rows' worth of cells; in 无限下滑 mode it keeps growing as it loads, so eight cards are enough
   * there, and fewer follow the rule of our own batches. */
  function fits(grid, eligible) {
    const c = columns(grid), n = [...grid.children].filter(x => isSlot(x) && !isSpare(x)).length, holes = k => (c - k % c) % c;
    // In 换一批 mode the cards past the last full row are cut off (trim): the lead needs two full rows to stand in.
    if (trims(grid)) return n + 3 >= 2 * c;
    return (native(grid) && eligible >= 8) || holes(n + 3) <= holes(n);
  }
  // The lead is drawn first (order:-1). Where the browser can make reading and Tab order follow the drawn order
  // (reading-flow, slate-home.css), any card may lead; elsewhere only the first card can, so keyboard and screen
  // reader order still match what is on screen.
  const FLOW = typeof CSS !== 'undefined' && !!CSS.supports?.('reading-flow', 'grid-order');

  /** B 站's own grid in 换一批 mode ends on a full row: the cards past it are marked data-btr-overflow. Our own
   * batches are sized for their lead, and in 无限下滑 mode home-infinite.js tops the native row up instead. */
  const CARD_ITEM = ITEM.replace(':scope > ', '');
  const trims = grid => native(grid) && !grid.closest('.recommended-container_overseas') && homeOn() && !html.hasAttribute('data-btr-infinite') && !html.hasAttribute('data-btr-ai-feed');
  function trim(grid) {
    const cut = new Set(), c = trims(grid) ? columns(grid) : 0;
    let filled = false;
    if (c >= 2) {
      const kids = [...grid.children].filter(isSlot);
      const hero = kids.find(n => n.hasAttribute('data-btr-hero'));
      const extra = (kids.length + (hero ? 3 : 0)) % c;
      // Only cards go, last first (the lead is drawn first whatever its place; our top-up cards are the last ones); a
      // grid too small to lose them stays.
      const cards = kids.filter(n => n !== hero && n.matches(CARD_ITEM) && (!n.hasAttribute('data-btr-flow-owned') || n.hasAttribute('data-btr-fill')));
      if (extra && cards.length - extra >= c) for (const n of cards.slice(-extra)) cut.add(n);
      // The two reserved rows under the initial two are now real cards.
      // Other feeds use .feed-card for every page, without .bili-feed-card.
      filled = cards.length + (hero ? 4 : 0) - cut.size >= c * 4;
    }
    if (grid.hasAttribute('data-btr-rows-ready') !== filled) grid.toggleAttribute('data-btr-rows-ready', filled);
    // Only what changes is written.
    for (const n of grid.querySelectorAll(':scope > [data-btr-overflow]')) if (!cut.has(n)) n.removeAttribute('data-btr-overflow');
    for (const n of cut) if (!n.hasAttribute('data-btr-overflow')) n.setAttribute('data-btr-overflow', '');
  }

  /** Pick the lead and cut the grid to full rows. Attribute writes only, the same before B 站's hydration (mark()) and
   * after it, so nothing is ever inserted into B 站's Vue tree and the first painted lead is the final one. Nothing is
   * read from the layout in between, so the browser restyles once for the whole pass. */
  function lead(grid, changed) {
    if (!grid?.isConnected) return;
    if (grid.hasAttribute('data-btr-stream')) {
      const active = homeOn();
      for (const n of grid.children) if (n.__btrCard?.followed) n.toggleAttribute('data-btr-followed', active);
      return;
    }
    if (grid !== watched && grid.hasAttribute('data-btr-grid')) watchNative(); // B 站 put another grid in its place
    if (changed && pinned(grid, changed)) { squareUp(grid); return; }
    // A synchronous full pass (including a warm swap) already covers all
    // mutations so far. Future edits still notify both observers normally.
    if (!changed && grid === watched) {
      gridObserver?.takeRecords();
      markObserver?.takeRecords();
    }
    crown(grid);
    trim(grid);
    squareUp(grid);
  }
  /** The cards, the lead or the columns changed what the last row needs: home-infinite.js sets it right in this frame.
   * In the classic look only the layout tells, so it has a look itself. */
  function squareUp(grid) {
    const row = tail(grid);
    if (row ? row.want !== row.have : html.hasAttribute('data-btr-infinite')) document.dispatchEvent(new CustomEvent('btr-slate-row'));
  }
  /** 换一批 mode: cards missing for the least a screen shows, two full rows (more where rows are short). The user's rules
   * can hide nearly all of B 站's batch; home-enhancer.js has fresh cards take the missing cells. */
  function lacks(grid) {
    if (!grid?.isConnected || !trims(grid)) return 0;
    const c = columns(grid);
    return Math.max(0, Math.max(2, Math.ceil(8 / c)) * c - 3 - [...grid.children].filter(isSlot).length);
  }
  /** The video each grid's lead was given to (bvid). It keeps the lead while it is in the grid and fits, whatever node
   * shows it (Vue may replace a card's node) and whatever lands after it. */
  const leads = new WeakMap(), pinnedCards = new WeakMap();
  // A growing feed has a stable lead. On append, follow marks only need to be
  // calculated for the incoming nodes. Validate the actual lead and enough of the
  // current cards to prove fits() before taking this path. A removal, filter
  // change, replaced node or a full re-pick always goes through crown instead.
  function pinned(grid, changed) {
    const item = pinnedCards.get(grid);
    if (!item || !FLOW || !on() || item.parentElement !== grid || !item.hasAttribute('data-btr-hero') ||
        !isCell(item) || !native(grid) || trims(grid) || !leads.get(grid) || bvOf(item) !== leads.get(grid)) return false;
    const selected = facts(item);
    if (selected.skip) return false;
    let valid = 0;
    for (let n = grid.firstElementChild; n; n = n.nextElementSibling) {
      if (n.matches(CARD_ITEM) && !facts(n).skip && ++valid >= 8) break;
    }
    if (valid < 8) return false;
    const fresh = [];
    for (const node of changed) {
      if (node.parentElement !== grid) continue;
      if (node !== item && (node.hasAttribute('data-btr-overflow') || node.hasAttribute('data-btr-hero'))) return false;
      if (node.matches(CARD_ITEM)) fresh.push(node);
    }
    follows(fresh, true);
    tally(item, selected, true);
    return true;
  }
  const bvOf = item => (item.querySelector('a[href*="/video/BV"]')?.getAttribute('href') || '').match(/BV[0-9A-Za-z]{10}/)?.[0] || '';
  function crown(grid) {
    // Under a warm batch B 站's old cards stay mounted, but none compete
    // for the lead or need their descendant labels scanned on each swap.
    const items = grid.hasAttribute('data-btr-own')
      ? [...grid.children].filter(n => n.hasAttribute('data-btr-flow-owned') && n.matches(CARD_ITEM))
      : [...grid.querySelectorAll(ITEM)];
    follows(items, homeOn());
    if (!on()) { for (const n of grid.querySelectorAll(':scope > [data-btr-hero]')) { n.removeAttribute('data-btr-hero'); tally(n, null); } leads.delete(grid); return; }
    const list = items.map(facts), eligible = list.filter(x => !x.skip).length, first = list.findIndex(x => !x.skip);
    const kept = leads.get(grid), at = kept ? items.findIndex((n, i) => !list[i].skip && bvOf(n) === kept) : -1;
    let pick;
    if (at >= 0 && (FLOW || at === first) && fits(grid, eligible)) pick = {index: at, why: items[at].getAttribute('data-btr-hero') || 'talk'};
    else {
      pick = choose(list, 4);
      if (pick.index >= 0 && !fits(grid, eligible)) pick = {index: -1, why: ''};
      if (pick.index >= 0 && !FLOW && pick.index !== first) pick = first >= 0 && Number.isFinite(list[first].views) ? {index: first, why: 'first'} : {index: -1, why: ''};
    }
    const item = items[pick.index];
    if (item) { leads.set(grid, bvOf(item)); pinnedCards.set(grid, item); }
    else { leads.delete(grid); pinnedCards.delete(grid); }
    // The same video keeps the lead when Vue reuses or replaces its node; nothing else is touched then.
    for (const n of grid.querySelectorAll(':scope > [data-btr-hero]')) if (n !== item) { n.removeAttribute('data-btr-hero'); n.style.removeProperty('--btr-lead-art'); if (!item) tally(n, null); }
    if (!item) return;
    if (item.getAttribute('data-btr-hero') !== pick.why) item.setAttribute('data-btr-hero', pick.why);
    tally(item, list[pick.index]);
  }
  function later(grid, ms = 180) {
    if (!grid) return;
    clearTimeout(timers.get(grid));
    timers.set(grid, setTimeout(() => { timers.delete(grid); lead(grid); }, ms));
  }
  /** Lead and cut once the records of this task are in (a microtask: B 站's cards and the marks they get are drawn in
   * the same frame as the cut, so no card shows in a cell it then leaves). Several records in one task: one pass. */
  const queued = new WeakMap();
  function now(grid, records) {
    if (!grid) return;
    let pending = queued.get(grid);
    if (!pending) {
      // A full pass that was due (the mode or the columns changed) is made here, not dropped for a look at one card.
      pending = {changed: timers.has(grid) ? null : new Set()};
      queued.set(grid, pending);
      clearTimeout(timers.get(grid)); timers.delete(grid);
      queueMicrotask(() => { queued.delete(grid); lead(grid, pending.changed); });
    }
    if (!records) { pending.changed = null; return; }
    if (!pending.changed) return;
    for (const r of records) {
      if (r.type === 'childList') {
        for (const n of r.addedNodes) if (n.nodeType === 1) pending.changed.add(n);
        for (const n of r.removedNodes) if (n.nodeType === 1 && n.hasAttribute('data-btr-hero')) { pending.changed = null; return; }
      } else {
        let node = r.target;
        while (node && node.parentElement !== grid) node = node.parentElement;
        if (node) pending.changed.add(node);
      }
    }
  }
  /** A childList record that is about cards. */
  const cardsMoved = records => records.some(r => [...r.addedNodes, ...r.removedNodes].some(n => n.nodeType === 1));

  // B 站's own first screen: re-pick when 换一换 swaps the cards. Two observers, so that what happens inside a card
  // (the hover preview building its player and danmaku) never wakes this script: cards arriving and leaving
  // (childList on the grid only), and the marks they get a moment later (attributes, filtered by the engine).
  let markObserver = null;
  function watchNative() {
    const grid = document.querySelector('[data-btr-grid]');
    if (grid === watched) return;
    gridObserver?.disconnect(); markObserver?.disconnect(); watched = grid;
    if (!grid) return;
    gridObserver = new MutationObserver(records => { if (cardsMoved(records)) now(grid, records); });
    gridObserver.observe(grid, {childList: true});
    // Vue may also keep a card node and give it another video (its cover link changes): that is a new card too.
    markObserver = new MutationObserver(records => { if (records.some(r => r.target.parentElement === grid || (r.attributeName === 'href' && r.target.matches?.('a.bili-video-card__image--link')))) now(grid, records); });
    markObserver.observe(grid, {subtree: true, attributes: true, attributeFilter: ['data-btr-ready', 'data-btr-filtered', 'data-btr-ad', 'data-btr-dup', 'data-btr-empty', 'href']});
    later(grid, 60);
    if (grid.closest('.recommended-container_overseas')) {
      // The native scroll listener has no initial event, and the first response ends in a row that is not full. While
      // that row is on screen, let it make its check: once after hydration, and again in case it was not listening yet.
      const check = () => {
        if (grid !== watched || !homeOn() || html.hasAttribute('data-btr-infinite') || document.prerendering) return false;
        const box = grid.querySelector(':scope > .load-more-anchor')?.getBoundingClientRect();
        if (box && (!box.height || box.top >= innerHeight)) return false;
        if (box) dispatchEvent(new Event('scroll'));
        return true;
      };
      requestAnimationFrame(() => { if (check()) setTimeout(() => { if (check()) setTimeout(check, 1500); }, 600); });
    }
  }
  // Our own batches announce themselves (home-infinite.js fillBatch). After that their cards still change in place:
  // Only topic grids need lead selection. Stream grids are filled by the
  // feed and never get a per-section observer.
  const ownGrids = new WeakSet();
  function watchOwn(grid) {
    if (ownGrids.has(grid)) return;
    ownGrids.add(grid);
    new MutationObserver(records => { if (cardsMoved(records)) now(grid); }).observe(grid, {childList: true});
  }
  // A new batch is announced before its section is in the page (home-infinite.js append): pick once it is, which is
  // before the browser draws it (a microtask runs once append() is done), so no card moves after it lands.
  document.addEventListener('btr-flow-batch', e => { const g = e.detail?.grid; if (!g || g.hasAttribute('data-btr-stream')) return; watchOwn(g); if (g.isConnected) lead(g); else queueMicrotask(() => lead(g)); });
  const all = () => document.querySelectorAll('[data-btr-grid],#btr-flow-feed .btr-grid');
  // Ready / filtered / ad marks arrive as attributes after the cards: one cheap observer on the root's flags.
  const flags = new MutationObserver(() => { if (!isHome()) return; watchNative(); if (watched) later(watched); });
  flags.observe(html, {attributes: true, attributeFilter: ['data-btr-density', 'data-btr-slate', 'data-btr-home-clean', 'data-btr-home-fallback', 'data-btr-home-ui', 'data-btr-infinite', 'data-btr-ai-feed', 'data-btr-hide-ads', ...SWEPT.map(x => x[0])]});
  document.addEventListener('btr-slate-change', () => { if (!isHome()) return; watchNative(); all().forEach(g => later(g, 0)); });
  // A different column count changes whether a 2×2 lead fills its rows, and where the last full row ends.
  let resizeT = 0;
  addEventListener('resize', () => { clearTimeout(resizeT); resizeT = setTimeout(() => { if (isHome() && homeOn()) all().forEach(g => later(g, 0)); }, 250); }, {passive: true});
  // The native grid is marked after hydration, together with html[data-btr-home-ui], which the flags observer above
  // sees: no polling. One look now covers a grid that was already marked when this script ran.
  watchNative();
  document.addEventListener('visibilitychange', () => { if (!document.hidden && watched) later(watched); });

  /** The lead a batch had when the reader left it (a Back that restores it, home-enhancer.js): that video leads again
   * if it is there. '' forgets the grid's lead, so the next pass picks afresh. */
  function hold(grid, bvid) {
    if (!grid) return;
    if (typeof bvid === 'string' && /^BV[0-9A-Za-z]{10}$/.test(bvid)) leads.set(grid, bvid); else leads.delete(grid);
  }
  globalThis.__BTR_SLATE_HOME__ = Object.freeze({lead, pick: choose, mark: grid => lead(grid), hold, columns: breakpointColumns, cells, tail, lacks});
})();
