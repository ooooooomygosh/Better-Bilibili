/* Start the optional surfaces after the site has its own first frame. Search, space and live
 * pages get the keyboard entry, but never a second copy of the homepage or player CSS. */
(function (root) {
  'use strict';
  const ui = root.__BTR_UI__, slate = root.__BTR_SLATE__, need = root.__BTR_NEED__;
  if (window.top !== window || !ui || !need) return;

  // Not at load, even in idle time: the decoration is only seen once someone uses the page (a category or sort
  // switch, the search field and its suggestions, the keyboard), so it loads on the first interaction. Until then
  // the stylesheet draws the static pill and row highlight.
  let armed = false;
  const onFirstUse = () => {
    armed = false;
    for (const t of ['pointerdown', 'keydown', 'focusin']) removeEventListener(t, onFirstUse, true);
    const later = () => typeof requestIdleCallback === 'function' ? requestIdleCallback(() => need('browse').catch(() => {}), {timeout: 2000}) : setTimeout(() => need('browse').catch(() => {}), 200);
    if (document.readyState === 'complete') later();
    else addEventListener('load', later, {once: true});
  };
  const idle = () => {
    if (armed) return;
    armed = true;
    for (const t of ['pointerdown', 'keydown', 'focusin']) addEventListener(t, onFirstUse, {capture: true, passive: true});
  };
  function sync() {
    if (document.prerendering || !ui.isSlate()) return;
    const kind = ui.slateKind();
    if (kind === 'home' || kind === 'watch' || document.documentElement.hasAttribute('data-btr-surface')) need('material').catch(() => {});
    if (kind === 'watch') need('light').catch(() => {});
    const surface = document.documentElement.dataset.btrSurface;
    if (surface === 'article') need('excerpts').catch(() => {});
    // Decoration only (segmented thumb, suggestion highlight): on first use.
    if (/^(?:search|popular|rank)$/.test(surface)) idle();
    if (slate?.settings.slatePalette) need('palette').catch(() => {});
  }
  document.addEventListener('btr-surface-ready', sync);
  if (slate) {
    slate.on(sync);
    if (document.prerendering) document.addEventListener('prerenderingchange', sync, {once: true});
    else sync();
    return;
  }

  // Off www, only load the palette on first use. Never take a slash or an editing shortcut
  // away from a comment, the search field, a live-room textbox or an IME composition.
  const settings = {slateEnabled: true, slatePalette: true, slateMotion: true};
  chrome.storage.sync.get(settings).then(values => Object.assign(settings, values)).catch(() => {});
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'sync') return;
    for (const name of Object.keys(settings)) if (changes[name]) settings[name] = changes[name].newValue !== false;
    if (!settings.slatePalette || !settings.slateEnabled) ui.effects.palette?.close();
  });
  ui.effects.secondary = {settings, kind: 'other', active: ui.isSlate, moving: () => settings.slateMotion, on: ui.onSlate};
  ui.onSlate(sync);
  addEventListener('keydown', e => {
    if (ui.effects.palette || e.repeat || e.isComposing || e.keyCode === 229 || e.shiftKey || e.altKey || e.defaultPrevented) return;
    const combo = e.key.toLowerCase() === 'k' && e.metaKey !== e.ctrlKey;
    if (!combo && !(e.key === '/' && !e.ctrlKey && !e.metaKey)) return;
    if (!ui.isSlate() || !settings.slateEnabled || !settings.slatePalette) return;
    const nativeKey = /mac|iphone|ipad/i.test(navigator.userAgentData?.platform || navigator.platform || '') ? e.metaKey : e.ctrlKey;
    if (!nativeKey && e.composedPath().some(n => n.isContentEditable || n.matches?.('input,textarea,select,[role=textbox],[role=combobox],[role=searchbox],[role=spinbutton]'))) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    need('palette').then(() => ui.effects.palette?.open()).catch(() => {});
  }, true);
})(globalThis);
