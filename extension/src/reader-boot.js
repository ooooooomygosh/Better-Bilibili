/* 自动进入阅读模式, on a site switched on for it (registered by universal-background.js, after the reader's own files).
 * Runs before the page is drawn: on a chapter or an answer the paper is there first, and the text comes onto it. */
(function (root) {
  'use strict';
  const R = root.__BTR_READER__, core = root.__BTR_READER_CORE__;
  if (root.__BTR_READER_BOOT__ || !R || window.top !== window) return;
  root.__BTR_READER_BOOT__ = true;
  let at = '', busy = false;
  function start() {
    if (busy || at === 'off') return; // still on the page before: looked at again when that is settled
    const r = core.route(location.href);
    if (r.key === at) return;
    at = r.key;
    if (r.kind === 'front') return;
    let left = '', turned = null;
    try { left = sessionStorage.getItem('btr-reader-left'); turned = JSON.parse(sessionStorage.getItem('btr-reader-go') || 'null'); sessionStorage.removeItem('btr-reader-go'); } catch (_) { /* a page without storage */ }
    // The viewer went back to the page here: a reload does not take it away again.
    if (left === r.key && !turned) return;
    busy = true;
    R.open({auto: true, turned: !!turned, title: typeof turned?.title === 'string' ? turned.title.slice(0, 80) : ''}).catch(() => {}).then(() => { busy = false; if (at !== 'off' && !R.on) start(); });
  }
  start();
  // Sites that change the address without a new page.
  root.navigation?.addEventListener('navigatesuccess', () => { if (!R.on) start(); });
  chrome.storage.onChanged.addListener((c, area) => {
    if (area !== 'sync' || !(c.universalSiteFlags || c.universalSites)) return;
    chrome.storage.sync.get({universalSites: [], universalSiteFlags: {}}).then(s => { const on = s.universalSites.includes(location.origin) && s.universalSiteFlags[location.origin]?.reader === true; if (!on) at = 'off'; else if (at === 'off') { at = ''; start(); } }, () => {});
  });
})(globalThis);
