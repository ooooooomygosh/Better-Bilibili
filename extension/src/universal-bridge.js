(function universalBridge() {
  "use strict";

  // Isolated-world half of 通用视频加速 (universal-accel.js runs in the page's own world and
  // cannot read the extension's storage). Hands settings to the page. Counters stay in the page until
  // the popup requests a sample directly, without waking the worker or writing to storage.
  if (globalThis.__BTR_UA_BRIDGE__ || !chrome?.storage?.sync) return;
  globalThis.__BTR_UA_BRIDGE__ = true;
  const KEYS = { universalSites: [], universalSiteFlags: {}, universalAccelThreads: 0, universalMoreBuffer: true };
  function send() {
    chrome.storage.sync.get(KEYS).then(s => {
      const flags = (s.universalSiteFlags || {})[location.origin] || {};
      document.dispatchEvent(new CustomEvent("__btr_ua_config", { detail: JSON.stringify({ enabled: Array.isArray(s.universalSites) && s.universalSites.includes(location.origin) && flags.accel !== false, threads: s.universalAccelThreads, moreBuffer: s.universalMoreBuffer !== false }) }));
    }).catch(() => {});
  }
  send();
  chrome.storage.onChanged.addListener((changes, area) => { if (area === "sync" && (changes.universalSites || changes.universalSiteFlags || changes.universalAccelThreads || changes.universalMoreBuffer)) send(); });
  chrome.runtime.onConnect.addListener(port => {
    if (port.name !== 'btr-ua-popup' || port.sender?.id !== chrome.runtime.id) return;
    const sample = event => {
      try {
        if (typeof event.detail !== 'string' || event.detail.length > 4096) return;
        const f = JSON.parse(event.detail);
        const num = k => Number.isFinite(f[k]) && f[k] > 0 ? f[k] : 0;
        port.postMessage({bytes: num('bytes'), requests: num('requests'), ahead: num('aheadSeconds') || num('aheadSec'), served: num('hits') + num('joins')});
      } catch (_) { /* page or popup closed */ }
    };
    document.addEventListener('__btr_ua_stats', sample, {once: true});
    try { document.dispatchEvent(new CustomEvent('__btr_ua_ping')); }
    finally { document.removeEventListener('__btr_ua_stats', sample); }
  });
})();
