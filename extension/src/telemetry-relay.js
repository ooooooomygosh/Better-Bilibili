/* BiliThrottle telemetry relay — isolated world, document_start, video pages (the pages with the playback kernel).
 * The kernel in the page's world (page-hook.js) posts its playback numbers; the popup asks the tab for them
 * ('flow-get-state') and shows speed, buffer and threads. Nothing on the first frame needs it: the listeners go in one
 * task after the document_start pass (which the parser waits on). The kernel posts its numbers every second, and the
 * popup copes with a tab that does not answer yet. Display only: a page message never grants a permission or
 * changes a setting, and every value is clamped and cut to length. The homepage answers 'flow-get-state' itself
 * (home-enhancer.js: 换一批 history, feed state); the two never run on the same page.
 */
(function () {
  'use strict';
  if (globalThis.__BTR_TELEMETRY_RELAY__ || window.top !== window) return;
  globalThis.__BTR_TELEMETRY_RELAY__ = true;
  let telemetry = null, stats = null;
  const n = v => Math.max(0, Math.min(1e15, Number(v) || 0));
  function listen() {
    window.addEventListener('message', e => {
      if (e.source !== window || e.origin !== location.origin || !e.data) return;
      const p = e.data.payload || {};
      if (e.data.channel === '__BTR_FLOW_V1__' && e.data.type === 'telemetry')
        telemetry = {policy: {name: String(p.policy?.name || '').slice(0, 60), cap: n(p.policy?.cap), ahead: n(p.policy?.ahead), decodeWarning: p.policy?.decodeWarning === true},
          ahead: n(p.ahead), stalls: n(p.stalls), bitrate: n(p.bitrate), received: n(p.received), errors: n(p.errors), droppedRatio: n(p.droppedRatio)};
      else if (e.data.channel === '__BILI_RANGE_ACCELERATOR_V1__' && e.data.type === 'stats')
        // lastError feeds the popup's warning line.
        stats = {activeThreads: n(p.activeThreads), totalSpeedBps: n(p.totalSpeedBps), bufferedAhead: n(p.bufferedAhead), quality: String(p.quality || '').slice(0, 30),
          playerState: String(p.playerState || '').slice(0, 30), lastError: String(p.lastError || '').slice(0, 160)};
    });
    chrome.runtime.onMessage.addListener((m, sender, reply) => {
      if (sender.id !== chrome.runtime.id || m?.type !== 'flow-get-state') return false;
      reply({telemetry, stats, historyCount: 0, home: false, feed: null});
      return false;
    });
  }
  setTimeout(listen, 0);
})();
