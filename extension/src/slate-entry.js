/* Optional surfaces after the site's first frame. */
(function (root) {
  'use strict';
  const ui = root.__BTR_UI__, slate = root.__BTR_SLATE__, need = root.__BTR_NEED__;
  if (window.top !== window || !ui || !need) return;
  // r16 island pieces (HUD, focus timer, card tilt): each only on the pages that use it, after load, off the load path.
  const asked = new Set();
  const island = name => {
    if (asked.has(name)) return;
    asked.add(name);
    const go = () => setTimeout(() => need(name).catch(() => asked.delete(name)), 1500);
    if (document.readyState === 'complete') go(); else addEventListener('load', go, {once: true});
  };

  // Decoration only: loads on first interaction.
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
    island('island-timer');
    if (kind === 'watch' || document.documentElement.dataset.btrSurface === 'episode') island('island-hud');
    if (kind === 'home' || /^(?:search|popular|rank)$/.test(document.documentElement.dataset.btrSurface || '')) island('island-tilt');
    const surface = document.documentElement.dataset.btrSurface;
    if (kind === 'watch' || surface === 'episode' || surface === 'playlist') {
      const go = () => need('cinema').catch(() => {});
      if (typeof requestIdleCallback === 'function') requestIdleCallback(go, {timeout: 2500}); else setTimeout(go, 300);
    }
    if (surface === 'article') need('excerpts').catch(() => {});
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
