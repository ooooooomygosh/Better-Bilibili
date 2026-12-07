/* BiliThrottle keyboard command — service-worker side (loaded with importScripts).
 * The quick panel's shortcut is declared in the manifest (`commands`, default Alt+T), so it can be
 * changed on the browser's own shortcuts page. This file forwards the command to the active tab and
 * tells content scripts which key is bound, so the in-page Alt+T fallback can step aside.
 * Needs no permission: the command event carries the tab, and messages only reach our own content scripts.
 */
(function () {
  'use strict';
  const COMMAND = 'toggle-quick-panel';
  if (typeof chrome === 'undefined' || !chrome.commands?.onCommand) return;

  chrome.commands.onCommand.addListener(async (command, tab) => {
    if (command !== COMMAND) return;
    try {
      const target = tab?.id != null ? tab : (await chrome.tabs.query({active: true, lastFocusedWindow: true}))[0];
      // Tabs without the quick panel (other sites, pages opened before install) have nobody listening.
      if (target?.id != null) await chrome.tabs.sendMessage(target.id, {type: 'flow-quick-toggle'});
    } catch (_) {}
  });

  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (sender.id !== chrome.runtime.id || message?.type !== 'flow-shortcut') return false;
    chrome.commands.getAll()
      .then(all => sendResponse({shortcut: all.find(c => c.name === COMMAND)?.shortcut || ''}), () => sendResponse({}));
    return true;
  });
})();
