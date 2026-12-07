/* A reversible video-page layout. Vue keeps ownership of the player, title, comments and sidebar. */
(function () {
  'use strict';
  const ui = globalThis.__BTR_UI__, core = globalThis.__BTR_AI_CORE__;
  if (!ui || !core || window.top !== window || globalThis.__BTR_WATCH__) return;

  const KEY = 'videoWorkspace';
  let settings = {[KEY]: false, aiEnabled: false, aiButton: true}, refs = null, host = null, writing = false;
  const page = document.documentElement;
  const layout = document.createElement('style');
  layout.dataset.btrFlowOwned = '';
  layout.textContent = `
html[data-btr-watch]{--bt-watch-surface:#fff;--bt-watch-line:#e6e8ea;--bt-watch-background:#f5f6f8;--bt-watch-shadow:0 1px 2px #1927350b}
html[data-btr-watch][data-btr-watch-dark]{--bt-watch-surface:#232428;--bt-watch-line:#35373d;--bt-watch-background:#17181b;--bt-watch-shadow:0 1px 2px #0003}
html[data-btr-watch] body{background-color:var(--bt-watch-background)}
html[data-btr-watch] :is(.video-container-v1,.video-container-v2) :is(.video-info-container,#v_desc,.video-toolbar-container,#commentapp){
  box-sizing:border-box;background:var(--bt-watch-surface);border:1px solid var(--bt-watch-line);border-radius:14px;box-shadow:var(--bt-watch-shadow)
}
html[data-btr-watch] :is(.video-container-v1,.video-container-v2) .video-info-container{height:auto;padding:14px 16px;margin:12px 0}
html[data-btr-watch] :is(.video-container-v1,.video-container-v2) h1.video-title{font-size:clamp(20px,1.65vw,27px);line-height:1.3;white-space:normal;overflow-wrap:anywhere}
html[data-btr-watch] :is(.video-container-v1,.video-container-v2) :is(#v_desc,.video-toolbar-container,#commentapp){margin-top:12px;padding:12px 16px}
html[data-btr-watch] :is(.video-container-v1,.video-container-v2) .bpx-player-container[data-screen="normal"]{border-radius:12px;box-shadow:0 8px 22px #0d162025}
@media(max-width:720px){html[data-btr-watch] :is(.video-container-v1,.video-container-v2) :is(.video-info-container,#v_desc,.video-toolbar-container,#commentapp){padding:10px;border-radius:10px}}
`;

  const CSS = `
:host{all:initial;display:block;margin:10px 0 12px;min-width:0}
${ui.scoped('.root')}
*{box-sizing:border-box}[hidden]{display:none!important}
.root{font:13px/1.5 var(--btr-font);color:var(--btr-text1)}
.deck{border:1px solid var(--btr-line);border-radius:14px;background:var(--btr-bg);overflow:hidden}
.head{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:9px 11px}
.head b{font-size:13px;font-weight:650;letter-spacing:.01em}
.deck[data-on] .head{padding:11px 12px 10px;background:linear-gradient(115deg,var(--btr-brand-soft),var(--btr-bg) 86%)}
.body{padding:0 10px 10px}
.body slot{display:block;margin-top:2px}.body slot::slotted(btr-ai-entry){margin:0 0 5px}
.shortcuts{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:5px;margin:5px 0 10px}
.tools{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:6px}
button{font:inherit;color:inherit;cursor:pointer;border:1px solid var(--btr-line);border-radius:8px;background:var(--btr-bg2);min-height:32px;padding:4px 6px}
button:hover{color:var(--btr-brand-text);border-color:var(--btr-brand-ring)}
button:focus-visible{outline:2px solid var(--btr-brand-ring);outline-offset:2px}
.head button{min-height:28px;padding:3px 9px;font-size:12px;white-space:nowrap}
.head button[aria-pressed=true]{background:var(--btr-brand-soft);color:var(--btr-brand-text)}
.note{padding:0 12px 9px;margin:0;color:var(--btr-danger);font-size:12px}
`;
  const el = (tag, cls, value) => {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (value) node.textContent = value;
    return node;
  };
  function button(text, action) {
    const b = el('button', '', text); b.type = 'button'; b.addEventListener('click', action); return b;
  }
  const quick = tab => globalThis.__BTR_QUICK__?.open(tab);
  function refresh() {
    const on = !!settings[KEY];
    refs.deck.toggleAttribute('data-on', on);
    refs.toggle.setAttribute('aria-pressed', String(on));
    const label = on ? '恢复原布局' : '启用工作台';
    if (refs.toggle.textContent !== label) refs.toggle.textContent = label;
    refs.body.hidden = !on;
    refs.shortcuts.hidden = !settings.aiEnabled || !settings.aiButton;
    page.toggleAttribute('data-btr-watch', on && host.isConnected);
  }
  function mount(target) {
    if (!host) {
      host = el('btr-video-workspace'); host.id = 'btr-video-workspace'; host.dataset.btrFlowOwned = '';
      const root = el('div', 'root'), deck = el('section', 'deck'), head = el('div', 'head'), body = el('div', 'body');
      deck.setAttribute('aria-label', '观看工作台');
      const note = el('p', 'note'); note.hidden = true; note.setAttribute('role', 'status');
      const toggle = button('启用工作台', async () => {
        if (writing) return;
        writing = true; note.hidden = true;
        try { const next = !settings[KEY]; await chrome.storage.sync.set({[KEY]: next}); settings[KEY] = next; refresh(); }
        catch (_) { note.textContent = '布局设置未保存，请重试。'; note.hidden = false; }
        finally { writing = false; }
      });
      head.append(el('b', '', '观看工作台'), toggle);
      const slot = el('slot');
      const shortcuts = el('div', 'shortcuts'); shortcuts.setAttribute('aria-label', 'AI 助手快捷入口');
      for (const [title, tab] of [['速览', 'brief'], ['导图', 'mindmap'], ['字幕', 'transcript']]) {
        shortcuts.append(button(title, () => globalThis.__BTR_AI__?.open(tab)));
      }
      const tools = el('div', 'tools'); tools.setAttribute('aria-label', '观看工具');
      for (const [title, tab] of [['播放与跳过', 'play'], ['观看额度', 'brake'], ['播放加速', 'speed'], ['页面净化', 'clean']]) {
        tools.append(button(title, () => quick(tab)));
      }
      body.append(slot, shortcuts, tools); deck.append(head, body, note); root.append(deck);
      const sh = host.attachShadow({mode: 'open'}); sh.append(el('style', '', CSS), root);
      ui.onTheme(d => { root.classList.toggle('dark', d); page.toggleAttribute('data-btr-watch-dark', d); });
      refs = {deck, toggle, body, shortcuts};
    }
    if (host.parentElement !== target) target.prepend(host);
    if (!layout.isConnected) page.append(layout);
    refresh();
  }

  function column() {
    const side = document.querySelector('.right-container, #right-container'), r = side?.getBoundingClientRect();
    return r && r.width >= 270 && r.left >= 400 && r.right <= innerWidth + 2 ? side : null;
  }
  let timer;
  function sync() {
    clearTimeout(timer);
    if (!core.parseVideoUrl(location.href)) { host?.remove(); page.removeAttribute('data-btr-watch'); return; }
    const side = column();
    const toolbar = document.querySelector('.video-toolbar-container')?.parentElement;
    if (page.hasAttribute('data-btr-hydrated') && (side || toolbar)) {
      if (side) mount(side);
      else {
        const bar = toolbar.querySelector('.video-toolbar-container');
        if (bar && host?.previousElementSibling !== bar) { mount(toolbar); bar.after(host); }
      }
    }
    if (chrome.runtime?.id) timer = setTimeout(sync, 750);
  }
  chrome.storage.sync.get(settings).then(value => { settings = value; sync(); }).catch(() => {});
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'sync') return;
    for (const k of [KEY, 'aiEnabled', 'aiButton']) if (changes[k]) settings[k] = changes[k].newValue;
    if (refs) refresh();
    sync();
  });
  window.addEventListener('resize', sync, {passive: true});
  if (window.navigation) navigation.addEventListener('currententrychange', sync);
  else window.addEventListener('popstate', sync);
  globalThis.__BTR_WATCH__ = Object.freeze({column, slot: () => settings[KEY] && host?.isConnected && host.parentElement === column() ? host : null});
})();
