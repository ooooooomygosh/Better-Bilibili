/* Video-page utilities. Mount only extension UI; leave the native player and layout intact.
 * The workbench card 「观看工作台」: the AI assistant's dock (ai-panel.js opens into assistantSlot()), its entry and a few
 * shortcuts. On the 场记 video page (html[data-btr-slate~=watch]) there is no card: the shortcuts live in the quick
 * panel and the capsule, 调整布局 at the tab strip's right end, and only the dock is left, drawn while the assistant is
 * open (under 速览 with the rail tabs, slate-watch.css), so the layout editor never lists an empty card either.
 * Elsewhere (classic) it is the full card. */
(function () {
  'use strict';
  const ui = globalThis.__BTR_UI__;
  if (!ui || window.top !== window || globalThis.__BTR_WATCH__) return;
  // ai-core.js is not needed to run this card: its verdict words come with the AI panel (which loads ai-core.js), so
  // they are read from it when there; whether the page is a video is the same test ai-core parseVideoUrl makes.
  const verdicts = () => globalThis.__BTR_AI_CORE__?.VERDICTS || {};
  const BV = /\/video\/(?:BV1[0-9A-Za-z]{9}|av\d{1,16})(?:\/|$)/i;
  const isVideo = () => /\/(video|list|medialist)\//.test(location.pathname) &&
    (BV.test(location.pathname) || /^BV1[0-9A-Za-z]{9}$/.test(new URLSearchParams(location.search).get('bvid') || ''));

  const KEY = 'videoWorkspace';
  const SIDE = '.right-container, #right-container';
  const INNER = '.right-container-inner';
  const CONTEXT = '.up-panel-container, .up-info-container, #danmukuBox, .danmaku-box, .video-pod-above-modules, .video-pod, .multi-page-v1, .base-video-sections-v1, #multi_page';
  const RELATED = '.recommend-list-v1, .recommend-list-pr, .recommend-list-container, #reco_list, .rec-list';
  const TOOLBAR = '.video-toolbar-container';
  const PLAYER = '.bpx-player-container';
  const ANCHORS = [SIDE, INNER, CONTEXT, '.rcmd-tab', RELATED, TOOLBAR, PLAYER].join(', ');
  const settings = {[KEY]: false, aiEnabled: false, aiButton: true};

  let refs, host, assistantOpen = false, verdict = null, writing = false, frame = 0, ready = false;
  let surface = null, compactAnchor = null, player = null, observedBody = null, rail = null, railWidth, watched = '';
  let immersive = false, available = false, stopTheme = null, observedApp = null;
  const html = document.documentElement;
  const started = performance.now();
  // The card goes into B 站's column only once Vue has hydrated it (studio-core vueReady): inserted earlier, Vue's
  // hydration mismatch rebuilds the page into our node. Never later than 12 s.
  const hydrated = () => (html.hasAttribute('data-btr-hydrated') && (globalThis.__BTR_STUDIO_CORE__?.vueReady?.(document) ?? true)) ||
    performance.now() - started > 12000;
  setTimeout(() => schedule(), 12050);

  const CSS = `
:host{all:initial;display:block;box-sizing:border-box;min-width:0;max-width:100%;margin:12px 0 18px}
:host(.compact){width:min(100%,var(--watch-available,calc(100vw - 24px)));margin:12px 0}
:host([hidden]),[hidden]{display:none!important}
${ui.scoped('.root')}
*{box-sizing:border-box}
.root{
  --watch-paper:var(--btr-bg2);--watch-line:var(--btr-line);--watch-hover:var(--btr-soft2);
  --watch-accent:var(--btr-brand-text);--watch-tint:var(--btr-brand-soft);--watch-text:var(--btr-text1);--watch-muted:var(--btr-text2);
  font:14px/1.45 var(--btr-font);color:var(--watch-text)
}
.root.dark{--watch-paper:var(--btr-soft)}
.deck{background:var(--watch-paper);border-radius:8px}
button{width:100%;border:0;color:inherit;background:transparent;font:inherit;cursor:pointer;text-align:left}
button:focus-visible{outline:2px solid var(--btr-brand-ring);outline-offset:-2px}
.icon,.chevron{display:block;flex:none;width:18px;height:18px}
.chevron{width:15px;height:15px;color:var(--watch-muted);transition:transform var(--btr-fast) ease}
.deck-head{display:flex;align-items:center}
.head{display:flex;flex:1;align-items:center;gap:8px;min-width:0;padding:0 12px;min-height:44px;border-radius:8px;font-weight:600}
.head:hover,.tool:hover{background:var(--watch-hover)}
.head>.icon{color:var(--watch-muted)}
.head>.title{flex:0 1 auto;min-width:0}
.head>.chevron{margin-right:auto}
.head[aria-expanded=true]>.chevron{transform:rotate(180deg)}
.compact-entry{display:grid;place-items:center;align-self:stretch;width:auto;padding:0 2px;border-radius:8px;white-space:nowrap}
.compact-entry>span{display:flex;align-items:center;gap:5px;min-height:30px;padding:0 9px;border-radius:7px;color:var(--watch-muted);font-size:13px;font-weight:500}
.compact-entry:hover>span{background:var(--watch-hover);color:var(--watch-text)}
.compact-entry .icon{width:15px;height:15px}
.layout-entry{display:grid;place-items:center;width:34px;align-self:stretch;margin:6px 6px 6px 0;border-radius:7px;color:var(--watch-muted)}
.layout-entry:hover{background:var(--watch-hover);color:var(--watch-text)}
.layout-entry .icon{width:17px;height:17px}
.assistant-entry:hover{background:color-mix(in srgb,var(--watch-tint) 88%,var(--watch-accent))}
.content{padding:0 9px 8px;min-width:0}
.assistant-entry{
  display:flex;align-items:center;gap:10px;min-height:56px;padding:8px 10px;
  border-radius:8px;background:var(--watch-tint)
}
.assistant-entry .icon{width:19px;height:19px;color:var(--watch-accent)}
.assistant-entry>.chevron{transform:rotate(-90deg)}
.copy{display:grid;flex:1;gap:1px;min-width:0}
.copy strong{font-weight:620}
.copy small{font-size:12px;color:var(--watch-muted)}
.assistant-slot{min-width:0}
.tools{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:2px 4px;padding-top:3px}
.assistant-entry:not([hidden])~.tools{margin-top:5px}
.assistant-slot:not([hidden])~.tools{margin-top:6px;border-top:1px solid var(--watch-line);padding-top:6px}
.tool{display:flex;align-items:center;gap:7px;min-height:38px;padding:3px 7px;border-radius:7px;line-height:1.25}
.tool .icon{width:16px;height:16px;color:var(--watch-muted)}
.tool span{min-width:0;font-size:13px}
.note{padding:2px 10px 8px;margin:0;color:var(--btr-danger);font-size:12px}
/* 场记 (Slate) video page: the card sits on the paper with hairlines, in ink; under its own rail tab the tab is the
   header, so the card opens without its head row. */
.root.slate{--watch-paper:transparent;--watch-line:var(--sl-rule,rgba(20,20,22,.1));--watch-hover:var(--sl-state-hover,rgba(20,20,22,.06));
  --watch-accent:var(--sl-ink,#141416);--watch-tint:transparent;--watch-text:var(--sl-ink,#141416);--watch-muted:var(--sl-ink-3,#5f6168);font:var(--sl-t-meta,400 13px/20px system-ui)}
.root.slate .deck{border-radius:0}
.root.slate .head{font:var(--sl-t-control,500 14px/20px system-ui)}
.root.slate .assistant-entry{box-shadow:inset 0 0 0 1px var(--sl-rule-2,rgba(20,20,22,.18))}
.root.slate .copy strong{font-weight:500}
.root.slate .tool span{font:var(--sl-t-meta,400 13px/20px system-ui)}
.root.slate .note{color:var(--sl-ink,#141416)}
.root.bare .deck-head,.root.bare .assistant-entry,.root.bare .tools,.root.bare .note{display:none!important}
.root.bare .content{padding:0}
@media(any-pointer:coarse){.head,.compact-entry,.tool{min-height:44px}}
@media(prefers-reduced-motion:reduce){.chevron{transition:none}}
`;

  const ICONS = {
    workspace: 'M14 5v14M6 5h12a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2Z',
    chevron: 'm7 10 5 5 5-5',
    ai: 'M10.5 3.5a6.5 6.5 0 0 0 6.5 6.5 6.5 6.5 0 0 0-6.5 6.5A6.5 6.5 0 0 0 4 10a6.5 6.5 0 0 0 6.5-6.5ZM18 14v6m-3-3h6',
    play: 'm7 5 10 7-10 7Z',
    brake: 'M20 12a8 8 0 1 1-16 0 8 8 0 0 1 16 0ZM12 7v5l3 2',
    speed: 'm13 2-7 11h5l-1 9 8-12h-5Z',
    clean: 'M4 6h16M7 12h10m-7 6h4',
    layout: 'M4.5 5.5h15v13h-15zM14 5.5v13M16.5 9h1M16.5 12h1'
  };

  function el(tag, cls, value) {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (value) node.textContent = value;
    return node;
  }

  function icon(name, cls = 'icon') {
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg'), path = document.createElementNS(ns, 'path');
    for (const [key, value] of Object.entries({class: cls, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.65', 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true'})) {
      svg.setAttribute(key, value);
    }
    path.setAttribute('d', ICONS[name]);
    svg.append(path);
    return svg;
  }

  function button(cls, action) {
    const node = el('button', cls);
    node.type = 'button';
    node.addEventListener('click', action);
    return node;
  }

  function refresh() {
    if (!refs) return;
    const flags = (html.getAttribute('data-btr-slate') || '').split(/\s+/);
    const bare = flags.includes('watch');
    refs.root.classList.toggle('slate', flags.includes('watch'));
    refs.root.classList.toggle('bare', bare);
    // On 场记 the card is the assistant's dock and nothing else: with the assistant closed there is nothing to draw.
    if (host && available && !immersive) host.hidden = bare && !assistantOpen;
    const expanded = !!settings[KEY] && !bare;
    const canLaunch = !!(settings.aiEnabled && settings.aiButton && !assistantOpen);
    refs.head.setAttribute('aria-expanded', String(expanded || assistantOpen));
    refs.content.hidden = !expanded && !assistantOpen;
    refs.tools.hidden = !expanded;
    refs.assistant.hidden = !assistantOpen;
    refs.launch.hidden = !expanded || !canLaunch;
    refs.launch.setAttribute('aria-expanded', String(assistantOpen));
    refs.compactLaunch.hidden = expanded || !canLaunch;
    refs.compactLaunch.setAttribute('aria-expanded', String(assistantOpen));
    refs.layout.hidden = !globalThis.__BTR_STUDIO__?.active();
    const description = (verdict && verdicts()[verdict]) || '速览、导图、自测与追问';
    if (refs.description.textContent !== description) refs.description.textContent = description;
  }

  async function toggle() {
    if (writing) return;
    const open = !!settings[KEY] || assistantOpen;
    if (open && assistantOpen) globalThis.__BTR_AI__?.close();
    if (open && !settings[KEY]) {
      setAssistantOpen(false);
      refs.head.focus({preventScroll: true});
      return;
    }
    const next = !open;
    writing = true;
    refs.note.hidden = true;
    settings[KEY] = next;
    refresh();
    if (open) refs.head.focus({preventScroll: true});
    try {
      await chrome.storage.sync.set({[KEY]: next});
    } catch (_) {
      settings[KEY] = !next;
      refresh();
      refs.note.textContent = '未能保存，请重试。';
      refs.note.hidden = false;
    } finally {
      writing = false;
    }
  }

  function create() {
    host = el('btr-video-workspace');
    host.id = 'btr-video-workspace';
    host.dataset.btrFlowOwned = '';
    const root = el('div', 'root');
    const deck = el('section', 'deck');
    deck.setAttribute('aria-label', '观看工作台');
    deck.addEventListener('keydown', event => {
      // The page maps Space to playback. A focused workbench button keeps its native activation.
      if (event.target instanceof HTMLButtonElement && (event.key === ' ' || event.key === 'Enter')) event.stopPropagation();
    });

    const head = button('head', toggle);
    head.setAttribute('aria-controls', 'watch-content');
    head.append(icon('workspace'), el('span', 'title', '观看工作台'), icon('chevron', 'chevron'));
    const openAssistant = () => globalThis.__BTR_AI__?.open();
    const compactLaunch = button('compact-entry', openAssistant);
    compactLaunch.setAttribute('aria-controls', 'watch-assistant');
    const compactCopy = el('span');
    compactCopy.append(icon('ai'), 'AI 助手');
    compactLaunch.append(compactCopy);
    const layout = button('layout-entry', e => globalThis.__BTR_STUDIO__?.edit(true, e.detail === 0));
    layout.setAttribute('aria-label', '调整布局');
    layout.title = '调整布局：隐藏、排序、调宽度';
    layout.append(icon('layout'));
    const deckHead = el('div', 'deck-head');
    deckHead.append(head, compactLaunch, layout);
    const content = el('div', 'content');
    content.id = 'watch-content';

    const launch = button('assistant-entry', openAssistant);
    launch.setAttribute('aria-controls', 'watch-assistant');
    launch.setAttribute('aria-label', 'AI 助手');
    launch.setAttribute('aria-describedby', 'watch-assistant-description');
    const copy = el('span', 'copy');
    const description = el('small');
    description.id = 'watch-assistant-description';
    copy.append(el('strong', '', 'AI 助手'), description);
    launch.append(icon('ai'), copy, icon('chevron', 'chevron'));

    const assistant = el('div', 'assistant-slot');
    assistant.id = 'watch-assistant';
    const tools = el('div', 'tools');
    tools.setAttribute('role', 'group');
    tools.setAttribute('aria-label', '观看工具');
    for (const [name, target] of [['播放与跳过', 'play'], ['加载加速', 'speed'], ['观看额度', 'brake'], ['页面净化', 'clean']]) {
      const tool = button('tool', () => globalThis.__BTR_QUICK__?.open(target));
      tool.append(icon(target), el('span', '', name));
      tools.append(tool);
    }
    const note = el('p', 'note');
    note.hidden = true;
    note.setAttribute('role', 'status');

    content.append(launch, assistant, tools);
    deck.append(deckHead, content, note);
    root.append(deck);
    host.attachShadow({mode: 'open'}).append(el('style', '', CSS), root);
    refs = {root, head, content, launch, compactLaunch, layout, description, assistant, tools, note};
  }

  function usableColumn(side) {
    if (!side) return null;
    // The layout's column can sit on either side of the player, and its width is known from the observer below (read
    // after the browser laid the page out), so nothing is measured here.
    if (globalThis.__BTR_STUDIO__?.active()) return side === rail && railWidth >= 270 ? side : null;
    const rect = side.getBoundingClientRect();
    const left = side.closest('.video-container-v1, .video-container-v2')?.querySelector(':scope > .left-container');
    const leftEdge = left?.getBoundingClientRect().right;
    return rect.width >= 270 && rect.height > 0 && rect.left >= 430 &&
      rect.right <= innerWidth + 2 && (leftEdge == null || leftEdge <= rect.left + 2) ? side : null;
  }

  function sidebarSlot(side) {
    const target = side.querySelector(`:scope > ${INNER}`) || side;
    // Current video pages group the playlist and recommendations together inside .rcmd-tab.
    const rcmd = target.querySelector(':scope > .rcmd-tab');
    const recommendationList = [...(rcmd?.children || [])].find(child => child.matches(RELATED));
    if (recommendationList) return {target: rcmd, before: recommendationList};

    const siblings = [...target.children].filter(node => node !== host);
    let preceding = -1;
    let recommendation = -1;
    for (const [i, child] of siblings.entries()) {
      // Only position against whole site sections, never insert into their Vue-managed children.
      if (child.matches(CONTEXT) || child.querySelector(CONTEXT)) {
        preceding = i;
      } else if (child.matches(RELATED) || child.querySelector(RELATED)) {
        if (recommendation === -1) recommendation = i;
      }
    }
    const index = recommendation > preceding ? recommendation : preceding >= 0 ? preceding + 1 : siblings.length;
    return {target, before: siblings[index] || null};
  }

  function isImmersive() {
    const screen = player?.dataset.screen;
    // 宽屏 under the layout keeps both columns (studio.js lays them out under the wider player): the card stays.
    const kept = screen === 'wide' && !!globalThis.__BTR_STUDIO__?.active();
    return !!(document.fullscreenElement || document.webkitFullscreenElement ||
      document.body?.classList.contains('player-fullscreen-fix') ||
      (!kept && ['wide', 'web', 'full', 'fullscreen', 'widescreen'].includes(screen)));
  }

  function setAssistantOpen(open) {
    const next = !!open;
    if (assistantOpen === next) return;
    assistantOpen = next;
    refresh();
  }

  function setAssistantVerdict(value) {
    const next = Object.hasOwn(verdicts(), value) ? value : null;
    if (verdict === next) return;
    verdict = next;
    refresh();
  }

  function focusAssistantTrigger() {
    if (!available || !host?.isConnected || host.hidden) return;
    const target = [refs.launch, refs.compactLaunch, refs.head].find(node => !node.hidden);
    target?.focus({preventScroll: true});
  }

  const modes = new MutationObserver(schedule);
  const structure = new MutationObserver(records => {
    if (host && !host.isConnected && available) { schedule(); return; }
    for (const {target, addedNodes, removedNodes} of records) {
      if (target === surface || target === compactAnchor?.parentElement) { schedule(); return; }
      for (const node of [...addedNodes, ...removedNodes]) {
        if (node.nodeType === 1 && (node.matches(ANCHORS) || node.querySelector(ANCHORS))) {
          schedule();
          return;
        }
      }
    }
  });
  const size = new ResizeObserver(([entry]) => {
    if (!entry || Math.abs(entry.contentRect.width - railWidth) < 1) return;
    railWidth = entry.contentRect.width;
    schedule();
  });

  function observe(currentRail, currentPlayer) {
    const body = document.body;
    const app = document.getElementById('app');
    if (body !== observedBody || currentPlayer !== player || app !== observedApp) {
      modes.disconnect();
      modes.observe(html, {attributes: true, attributeFilter: ['class', 'data-btr-hydrated', 'data-btr-rail-tab', 'data-btr-slate']});
      if (body) modes.observe(body, {attributes: true, attributeFilter: ['class']});
      if (currentPlayer) modes.observe(currentPlayer, {attributes: true, attributeFilter: ['data-screen']});
      // Vue 2 drops this attribute when it hydrates the page: the moment the card may go in.
      if (app) modes.observe(app, {attributes: true, attributeFilter: ['data-server-rendered']});
      observedApp = app;
    }
    // Only where the card's place can change: the rail's own tree (its blocks come and go), the video container and the
    // node holding it (a column or the container swapped), and the toolbar's parent while the card sits under the
    // toolbar. B 站 changes the rest of the page all the time; the whole body was watched before. A page without the
    // container (another layout) keeps the body-wide watch.
    const box = (currentRail || document.querySelector('.video-container-v1, .video-container-v2'))?.closest('.video-container-v1, .video-container-v2') || null;
    const bar = compactAnchor?.parentElement || null;
    const key = [body, box, box?.parentElement, currentRail, bar];
    if (key.some((n, i) => n !== watched[i])) {
      structure.disconnect();
      if (box) {
        structure.observe(box, {childList: true});
        if (box.parentElement) structure.observe(box.parentElement, {childList: true});
        if (currentRail) structure.observe(currentRail, {childList: true, subtree: true});
        if (bar) structure.observe(bar, {childList: true});
      } else if (body) structure.observe(body, {childList: true, subtree: true});
      watched = key;
    }
    if (currentRail !== rail) {
      size.disconnect();
      railWidth = -1;
      if (currentRail) size.observe(currentRail);
    }
    observedBody = body;
    rail = currentRail;
    player = currentPlayer;
  }

  // One frame pass with the page's other scripts (studio-core frame()): this script's layout reads (only without the
  // layout, where its column is measured) run with theirs, before anyone writes.
  const pass = globalThis.__BTR_FRAME__;
  function schedule() {
    if (frame) return;
    frame = 1;
    if (pass) pass.request('watch-layout', {read: measure, write: sync});
    else requestAnimationFrame(() => sync(measure()));
  }

  function mount({target, before}) {
    if (before === host || (host.parentElement === target && host.nextElementSibling === before)) return;
    if (host.isConnected && typeof target.moveBefore === 'function') {
      target.moveBefore(host, before);
      return;
    }
    let focused = host.shadowRoot.activeElement;
    while (focused?.shadowRoot?.activeElement) focused = focused.shadowRoot.activeElement;
    target.insertBefore(host, before);
    focused?.focus({preventScroll: true});
  }

  /** The frame's layout reads: which column the card can go in and, without one, where the toolbar starts. */
  function measure() {
    frame = 0;
    if (!chrome.runtime?.id || !isVideo()) return null;
    const currentRail = document.querySelector(SIDE);
    const side = usableColumn(currentRail);
    const bar = side ? null : document.querySelector(TOOLBAR);
    return {currentRail, side, bar, barLeft: bar ? bar.getBoundingClientRect().left : 0};
  }

  function sync(m = measure()) {
    frame = 0;
    if (!chrome.runtime?.id) return;
    const before = available, previousMode = immersive, previousTarget = surface;
    if (!m || !isVideo()) {
      immersive = false;
      available = false;
      surface = compactAnchor = null;
      host?.remove();
      stopTheme?.();
      stopTheme = null;
      modes.disconnect();
      structure.disconnect();
      size.disconnect();
      observedBody = rail = player = observedApp = null;
      watched = '';
    } else {
      const {currentRail, side} = m;
      const currentPlayer = document.querySelector(PLAYER);
      const bar = side ? null : m.bar;
      compactAnchor = side ? null : bar;
      observe(currentRail, currentPlayer);
      immersive = isImmersive();
      const slot = side ? sidebarSlot(side) : bar?.parentElement ? {target: bar.parentElement, before: bar.nextElementSibling} : null;
      surface = slot?.target || null;
      available = !!(ready && hydrated() && slot && !immersive);

      if (available) {
        if (!host) create();
        if (!stopTheme) stopTheme = ui.onTheme(dark => refs.root.classList.toggle('dark', dark));
        host.classList.toggle('compact', !side);
        if (!side) host.style.setProperty('--watch-available', `${Math.max(0, Math.floor(innerWidth - Math.max(0, m.barLeft) - 12))}px`);
        mount(slot);
        refresh();
      } else if (host) {
        // Keep any inline assistant mounted during full-width playback so it resumes in the same state.
        if (immersive) host.hidden = true;
        else host.remove();
      }
    }

    if (available !== before || immersive !== previousMode || surface !== previousTarget) {
      window.dispatchEvent(new CustomEvent('btr-watch-layout'));
    }
  }

  globalThis.__BTR_WATCH__ = Object.freeze({
    column: () => !immersive && available && !compactAnchor ? rail : null,
    assistantSlot: () => available ? refs.assistant : null,
    ownsEntry: () => available || immersive,
    isImmersive,
    setAssistantOpen,
    setAssistantVerdict,
    focusAssistantTrigger,
    // The layout editor gives focus back to what opened it: on 场记 that is 调整布局 at the tab strip's end, which
    // slate-watch.js (loaded after this file) takes by cancelling the event.
    focusLayoutTrigger: () => {
      if (!window.dispatchEvent(new CustomEvent('btr-layout-entry-focus', {cancelable: true}))) return;
      if (available && refs?.layout && !refs.layout.hidden) refs.layout.focus({preventScroll: true});
    }
  });

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'sync') return;
    let updated = false;
    for (const k of Object.keys(settings)) {
      if (!changes[k]) continue;
      settings[k] = changes[k].newValue ?? (k === 'aiButton');
      updated = true;
    }
    if (updated) refresh();
  });
  chrome.storage.sync.get(settings).then(values => Object.assign(settings, values)).catch(() => {}).finally(() => {
    ready = true;
    schedule();
  });
  window.addEventListener('resize', schedule, {passive: true});
  window.addEventListener('pageshow', schedule);
  window.addEventListener('btr-studio-change', () => { schedule(); refresh(); });
  document.addEventListener('fullscreenchange', schedule);
  document.addEventListener('webkitfullscreenchange', schedule);
  if (window.navigation) navigation.addEventListener('currententrychange', schedule);
  else window.addEventListener('popstate', schedule);
})();
