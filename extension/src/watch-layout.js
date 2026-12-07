/* Video-page utilities. Mount only extension UI; leave the native player and layout intact. */
(function () {
  'use strict';
  const ui = globalThis.__BTR_UI__, core = globalThis.__BTR_AI_CORE__;
  if (!ui || !core || window.top !== window || globalThis.__BTR_WATCH__) return;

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
  let surface = null, compactAnchor = null, player = null, observedBody = null, rail = null, railWidth;
  let immersive = false, available = false, stopTheme = null;
  const html = document.documentElement;

  const CSS = `
:host{all:initial;display:block;box-sizing:border-box;min-width:0;max-width:100%;margin:12px 0 18px}
:host(.compact){width:min(100%,var(--watch-available,calc(100vw - 24px)));margin:12px 0}
:host([hidden]),[hidden]{display:none!important}
${ui.scoped('.root')}
*{box-sizing:border-box}
.root{
  --watch-paper:var(--bg1,#fff);--watch-line:#e2e6e4;--watch-hover:#f3f6f4;
  --watch-accent:#24574b;--watch-tint:#edf3ef;--watch-text:#202725;--watch-muted:#54605c;
  font:14px/1.45 var(--btr-font);color:var(--watch-text)
}
.root.dark{
  --watch-paper:var(--bg1,#18191b);--watch-line:#373c3a;--watch-hover:#242a28;
  --watch-accent:#a1d7c4;--watch-tint:#25352f;--watch-text:#edf0ee;--watch-muted:#acb8b2
}
.deck{background:var(--watch-paper);border:1px solid var(--watch-line);border-radius:12px}
button{width:100%;border:0;color:inherit;background:transparent;font:inherit;cursor:pointer;text-align:left}
button:focus-visible{outline:2px solid var(--watch-accent);outline-offset:-2px}
.icon,.chevron{display:block;flex:none;width:18px;height:18px}
.chevron{width:15px;height:15px;color:var(--watch-muted);transition:transform var(--btr-fast) ease}
.deck-head{display:flex;align-items:center}
.head{display:flex;flex:1;align-items:center;gap:10px;min-width:0;padding:0 13px;min-height:44px;border-radius:11px;font-weight:600}
.head:hover,.tool:hover{background:var(--watch-hover)}
.head>.icon{color:var(--watch-accent)}
.head>.title{flex:1;min-width:0}
.head[aria-expanded=true]>.chevron{transform:rotate(180deg)}
.compact-entry{display:grid;place-items:center;align-self:stretch;width:auto;padding:2px 9px 2px 2px;border-radius:10px;white-space:nowrap}
.compact-entry>span{display:flex;align-items:center;gap:5px;min-height:29px;padding:0 8px;border-radius:7px;background:var(--watch-tint);color:var(--watch-accent);font-size:12px;font-weight:600}
.compact-entry .icon{width:15px;height:15px}
.compact-entry:hover>span,.assistant-entry:hover{background:color-mix(in srgb,var(--watch-tint) 88%,var(--watch-accent))}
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
    clean: 'M4 6h16M7 12h10m-7 6h4'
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
    const expanded = !!settings[KEY];
    const canLaunch = !!(settings.aiEnabled && settings.aiButton && !assistantOpen);
    refs.head.setAttribute('aria-expanded', String(expanded || assistantOpen));
    refs.content.hidden = !expanded && !assistantOpen;
    refs.tools.hidden = !expanded;
    refs.assistant.hidden = !assistantOpen;
    refs.launch.hidden = !expanded || !canLaunch;
    refs.launch.setAttribute('aria-expanded', String(assistantOpen));
    refs.compactLaunch.hidden = expanded || !canLaunch;
    refs.compactLaunch.setAttribute('aria-expanded', String(assistantOpen));
    const description = verdict ? core.VERDICTS[verdict] : '速览、字幕与追问';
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
    const deckHead = el('div', 'deck-head');
    deckHead.append(head, compactLaunch);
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
    refs = {root, head, content, launch, compactLaunch, description, assistant, tools, note};
  }

  function usableColumn(side) {
    if (!side) return null;
    const rect = side.getBoundingClientRect();
    const left = side.closest('.video-container-v1, .video-container-v2')?.querySelector('.left-container');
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
    return !!(document.fullscreenElement || document.webkitFullscreenElement ||
      document.body?.classList.contains('player-fullscreen-fix') ||
      ['wide', 'web', 'full', 'fullscreen', 'widescreen'].includes(player?.dataset.screen));
  }

  function setAssistantOpen(open) {
    const next = !!open;
    if (assistantOpen === next) return;
    assistantOpen = next;
    refresh();
  }

  function setAssistantVerdict(value) {
    const next = Object.hasOwn(core.VERDICTS, value) ? value : null;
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
    if (body !== observedBody || currentPlayer !== player) {
      modes.disconnect();
      modes.observe(html, {attributes: true, attributeFilter: ['class', 'data-btr-hydrated']});
      if (body) modes.observe(body, {attributes: true, attributeFilter: ['class']});
      if (currentPlayer) modes.observe(currentPlayer, {attributes: true, attributeFilter: ['data-screen']});
    }
    if (body !== observedBody) {
      structure.disconnect();
      if (body) structure.observe(body, {childList: true, subtree: true});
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

  function schedule() {
    if (frame) return;
    frame = requestAnimationFrame(sync);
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

  function sync() {
    frame = 0;
    if (!chrome.runtime?.id) return;
    const before = available, previousMode = immersive, previousTarget = surface;
    if (!core.parseVideoUrl(location.href)) {
      immersive = false;
      available = false;
      surface = compactAnchor = null;
      host?.remove();
      stopTheme?.();
      stopTheme = null;
      modes.disconnect();
      structure.disconnect();
      size.disconnect();
      observedBody = rail = player = null;
    } else {
      const currentRail = document.querySelector(SIDE);
      const currentPlayer = document.querySelector(PLAYER);
      observe(currentRail, currentPlayer);
      immersive = isImmersive();
      const side = usableColumn(currentRail);
      const bar = document.querySelector(TOOLBAR);
      const slot = side ? sidebarSlot(side) : bar?.parentElement ? {target: bar.parentElement, before: bar.nextElementSibling} : null;
      surface = slot?.target || null;
      compactAnchor = side ? null : bar;
      available = !!(ready && html.hasAttribute('data-btr-hydrated') && slot && !immersive);

      if (available) {
        if (!host) create();
        if (!stopTheme) stopTheme = ui.onTheme(dark => refs.root.classList.toggle('dark', dark));
        host.hidden = false;
        host.classList.toggle('compact', !side);
        if (!side) {
          const left = bar.getBoundingClientRect().left;
          host.style.setProperty('--watch-available', `${Math.max(0, Math.floor(innerWidth - Math.max(0, left) - 12))}px`);
        }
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
    focusAssistantTrigger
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
  document.addEventListener('fullscreenchange', schedule);
  document.addEventListener('webkitfullscreenchange', schedule);
  if (window.navigation) navigation.addEventListener('currententrychange', schedule);
  else window.addEventListener('popstate', schedule);
})();
