/* 网页小工具, for any site the viewer switched on (isolated world, document_start, every frame; runs after web-core.js).
 *
 *   universalSiteFlags[site].copy    选中、复制、右键、粘贴不受网页限制，复制的文字不带「转载请注明」尾巴
 *   universalSiteFlags[site].links   链接直达：跳过「即将离开」中转页，去掉跟踪参数
 *
 * The listeners sit on window in the capture phase from the first moment, so they run before the page's own. As a rule
 * the page's handler still runs and its effect is repaired afterwards: that keeps tag inputs, one-time-code boxes and
 * copy buttons working. Only where nothing can be repaired later (the menu, the start of a selection) the page does not
 * hear of the event, and only over ordinary content: editors, form fields, canvases, players and app-like widgets keep
 * their own behaviour. Links are looked at when they are pressed or focused, never by scanning the page. */
(function () {
  'use strict';
  const core = globalThis.__BTR_WEB_CORE__;
  if (!core || globalThis.__BTR_WEB_TOOLS__) return;
  globalThis.__BTR_WEB_TOOLS__ = true;

  let flags = {copy: false, links: false};
  const site = window.origin;

  /* ---------- where an event happened ---------- */
  const EDITORS = '[contenteditable]:not([contenteditable="false" i]),[role="textbox"],.monaco-editor,.CodeMirror,.cm-editor,.ace_editor,.ProseMirror,.ql-editor';
  const FIELDS = 'input,textarea,select';
  const APPS = 'canvas,video,audio,embed,object,[role="application"],[role="grid"],[role="treegrid"],[role="tree"],[role="menu"],[role="menubar"],[role="listbox"]';
  const CONTROLS = 'button,summary,[role="button"],[role="tab"],[role="slider"],[role="switch"],[role="separator"],[role="scrollbar"],[role="toolbar"],[draggable="true"]';
  const at = e => { const t = e.composedPath()[0]; return t instanceof Element ? t : t?.parentElement || null; };
  // closest() that also climbs out of shadow roots.
  const inside = (el, selector) => { for (; el; el = el.getRootNode().host) if (el.closest(selector)) return true; return false; };
  const content = el => !!el && document.designMode !== 'on' && !document.pointerLockElement && !inside(el, `${EDITORS},${FIELDS},${APPS}`);
  const words = el => [...el.childNodes].some(n => n.nodeType === Node.TEXT_NODE && n.data.trim().length > 1);
  const hush = e => e.stopImmediatePropagation();

  /* ---------- selecting ---------- */
  // Lifts user-select:none from text, once the viewer presses on text that cannot be selected: most sites use it only
  // to keep controls tidy, and nothing changes there. The id gives the rule more weight than any class of the page.
  const TEXT = '#btr-web-text,html,body,main,article,section,div,p,span,h1,h2,h3,h4,h5,h6,ul,ol,li,dl,dt,dd,table,thead,tbody,tr,td,th,blockquote,pre,code,em,strong,b,i,u,s,small,mark,sub,sup,font,a,figure,figcaption,label,cite,q,time,address';
  const KEEP = `${EDITORS},${FIELDS},${APPS},${CONTROLS}`;
  let lifted = null;
  function lift(el) {
    if (lifted || !el || getComputedStyle(el).userSelect !== 'none') return;
    lifted = document.createElement('style');
    lifted.textContent = `:is(${TEXT}):not(:is(${KEEP}),:is(${KEEP}) *){-webkit-user-select:text!important;user-select:text!important}`;
    (document.head || document.documentElement).append(lifted);
  }

  // A page that cancels mousedown on its text leaves nothing to select with: follow the mouse ourselves. A cursor other
  // than the text one says the text is a handle or a control.
  function follow(e) {
    const caret = (x, y) => { const r = document.caretRangeFromPoint(x, y); return r && [r.startContainer, r.startOffset]; };
    const from = caret(e.clientX, e.clientY), selection = getSelection();
    if (!from) return;
    selection.collapse(...from);
    const move = m => { const to = caret(m.clientX, m.clientY); if (to) try { selection.extend(...to); } catch (_) {} };
    addEventListener('mousemove', move, true);
    addEventListener('mouseup', () => removeEventListener('mousemove', move, true), {capture: true, once: true});
  }

  function onPointerDown(e) {
    const el = at(e);
    if (flags.copy && e.button === 0 && content(el) && !inside(el, CONTROLS) && words(el)) lift(el);
  }
  function onMouseDown(e) {
    const el = at(e);
    if (!flags.copy || e.button !== 0 || e.detail > 1 || !content(el) || inside(el, CONTROLS) || !words(el)) return;
    setTimeout(() => { if (e.defaultPrevented && /^(?:auto|text)$/.test(getComputedStyle(el).cursor)) follow(e); });
  }
  const onSelectStart = e => { const el = at(e); if (flags.copy && content(el) && !inside(el, CONTROLS)) hush(e); };
  const onContextMenu = e => { if (flags.copy && content(at(e))) hush(e); };

  /* ---------- copying ---------- */
  let copy = null, forcing = false;
  // What the viewer selected, as HTML with whole addresses.
  function markup(ranges) {
    const box = document.implementation.createHTMLDocument('').body;
    for (const r of ranges) box.append(r.cloneContents());
    for (const [name, sel] of [['href', 'a[href]'], ['src', 'img[src]']]) for (const el of box.querySelectorAll(sel)) try { el.setAttribute(name, new URL(el.getAttribute(name), document.baseURI).href); } catch (_) {}
    return box.innerHTML;
  }
  function onCopy(e) {
    if (forcing) { hush(e); return; }
    const selection = getSelection(), text = String(selection);
    // Without a selection it is the page's own copy button at work.
    if (!(flags.copy || flags.links) || !text.trim() || !content(at(e))) return;
    const mine = copy = {event: e, text, ranges: Array.from({length: selection.rangeCount}, (_, i) => selection.getRangeAt(i).cloneRange()), done: false};
    // Last in line on the way out, also behind listeners the page put on window meanwhile.
    removeEventListener('copy', afterCopy); addEventListener('copy', afterCopy);
    setTimeout(() => { if (flags.copy && !mine.done && e.defaultPrevented) copyAgain(mine); });
  }
  // The page's handlers have run: `page` is what would land on the clipboard, by its own data or by a changed selection.
  function afterCopy(e) {
    if (copy?.event !== e) return;
    copy.done = true;
    const {text, ranges} = copy, page = e.defaultPrevented ? e.clipboardData.getData('text/plain') : String(getSelection());
    const address = flags.links && !/\s/.test(text.trim()) && core.cleanLink(text.trim());
    if (address) { e.preventDefault(); e.clipboardData.clearData(); e.clipboardData.setData('text/plain', address); return; }
    if (!flags.copy || core.keepPageCopy(text, page)) return;
    e.preventDefault();
    e.clipboardData.clearData();
    e.clipboardData.setData('text/plain', text);
    e.clipboardData.setData('text/html', markup(ranges));
  }
  // The page cancelled the copy and kept the event from us (or cancelled Ctrl+C itself): copy once more without it.
  function copyAgain({text, ranges}) {
    const selection = getSelection();
    if (String(selection) !== text) { selection.removeAllRanges(); for (const r of ranges) selection.addRange(r); }
    forcing = true;
    let ok = false;
    try { ok = document.execCommand('copy'); } catch (_) {}
    forcing = false;
    if (!ok) navigator.clipboard?.writeText(text).catch(() => {});
  }

  /* ---------- keys and pasting ---------- */
  function onKeyDown(e) {
    if (!flags.copy || !(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey) return;
    const el = at(e), key = e.key.toLowerCase();
    if (key === 'v' && el?.matches(FIELDS) && !inside(el, EDITORS)) hush(e);
    else if (key === 'a' && content(el)) lift(document.body);
    else if (key === 'c' && content(el)) {
      const selection = getSelection(), text = String(selection), before = copy;
      if (!text.trim()) return;
      const ranges = Array.from({length: selection.rangeCount}, (_, i) => selection.getRangeAt(i).cloneRange());
      setTimeout(() => { if (e.defaultPrevented && copy === before) copyAgain({text, ranges}); });
    }
  }
  // A field that refuses pasted text. A page that does something with it (spreads a code over six boxes, uploads a
  // picture, makes tags) changes the value, moves on or gets files; then there is nothing to repair.
  function onPaste(e) {
    const el = at(e), text = e.clipboardData?.getData('text/plain');
    if (!flags.copy || !text || e.clipboardData.files.length || !el?.matches('input,textarea') || el.readOnly || el.disabled || inside(el, EDITORS)) return;
    const value = el.value;
    setTimeout(() => {
      if (e.defaultPrevented && el.value === value && el.getRootNode().activeElement === el) document.execCommand('insertText', false, text);
    }, 60);
  }

  /* ---------- links ---------- */
  // The visible text without the lone "…" that short-link sites put behind a complete address.
  function label(a) {
    const walk = document.createTreeWalker(a, NodeFilter.SHOW_TEXT);
    let s = '';
    while (walk.nextNode()) if (walk.currentNode.data.trim() !== '\u2026') s += walk.currentNode.data;
    return s;
  }
  function onLink(e) {
    if (!flags.links) return;
    const a = e.composedPath().find(n => n instanceof HTMLAnchorElement || n instanceof HTMLAreaElement);
    if (!a?.hasAttribute('href')) return;
    const to = core.cleanLink(a.href, [label(a), a.title]);
    if (to) a.href = to;
  }

  const listen = {pointerdown: onPointerDown, mousedown: onMouseDown, selectstart: onSelectStart, copy: onCopy, keydown: onKeyDown, paste: onPaste};
  // Before the press itself (left, middle and right button), when the keyboard arrives, and once more at the click,
  // because some pages put the detour in on mousedown. First in line, also for "copy link address" in the menu.
  for (const type of ['pointerdown', 'focusin', 'click', 'auxclick', 'contextmenu']) addEventListener(type, onLink, true);
  for (const [type, fn] of Object.entries(listen)) addEventListener(type, fn, true);
  addEventListener('contextmenu', onContextMenu, true);

  /* ---------- settings ---------- */
  function read() {
    chrome.storage.sync.get({universalSites: [], universalSiteFlags: {}}).then(store => {
      flags = core.siteFlags(store, site);
      if (!flags.copy) { lifted?.remove(); lifted = null; }
    }, () => {});
  }
  chrome.storage.onChanged.addListener((changes, area) => { if (area === 'sync' && (changes.universalSites || changes.universalSiteFlags)) read(); });
  read();
})();
