(function universalBridge() {
  "use strict";

  // Isolated-world half of 通用视频加速 (universal-accel.js runs in the page's own world and
  // cannot read the extension's storage). Hands the site's settings to it, and forwards what
  // it counted to the background for the popup.
  if (globalThis.__BTR_UA_BRIDGE__ || !chrome?.storage?.sync) return;
  globalThis.__BTR_UA_BRIDGE__ = true;
  const KEYS = { universalSiteFlags: {}, universalAccelThreads: 0, universalMoreBuffer: true };
  function send() {
    chrome.storage.sync.get(KEYS).then(s => {
      const flags = (s.universalSiteFlags || {})[location.origin] || {};
      document.dispatchEvent(new CustomEvent("__btr_ua_config", { detail: JSON.stringify({ enabled: flags.accel !== false, threads: s.universalAccelThreads, moreBuffer: s.universalMoreBuffer !== false }) }));
    }).catch(() => {});
  }
  send();
  chrome.storage.onChanged.addListener((changes, area) => { if (area === "sync" && (changes.universalSiteFlags || changes.universalAccelThreads || changes.universalMoreBuffer)) send(); });
  document.addEventListener("__btr_ua_stats", event => {
    try { chrome.runtime.sendMessage({ type: "universal-stats", stats: JSON.parse(String(event.detail)) }).catch(() => {}); } catch (_error) { /* context gone */ }
  });
  // The popup was opened after the page counted: ask for a fresh number.
  chrome.runtime.onMessage.addListener(message => { if (message?.type === "universal-stats-ping") document.dispatchEvent(new CustomEvent("__btr_ua_ping")); return false; });
})();
