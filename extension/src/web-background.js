/* 网页深色, service worker side (loaded with importScripts from service-worker.js).
 *
 * A page's stylesheet from another host cannot be read by a content script, and the dark theme has to read it. The
 * worker fetches it without cookies and hands the text back: {type: 'web-fetch-css', url} -> {ok, type, text}; for a
 * background image `text` is a data: URL. Hosts that do not allow cross-origin reads answer only when the extension has
 * access to them; otherwise {ok: false} and web-dark.js manages without.
 *
 * Only our own content script in a site with 深色 on is answered, only for CSS and images, never for a private address
 * (core.fetchTarget), and a page cannot use it to fill memory: answers over the cap are dropped while they arrive. */
(function () {
  'use strict';
  if (self.__BTR_WEB_BG__ || typeof chrome === 'undefined' || !chrome.runtime?.onMessage) return;
  self.__BTR_WEB_BG__ = true;
  if (!self.__BTR_WEB_CORE__) importScripts('web-core.js');
  const core = self.__BTR_WEB_CORE__;
  const MIB = 1048576, CAP = {css: 3 * MIB, image: MIB}, TIMEOUT = 15000;

  async function readCapped(response, cap) {
    if (Number(response.headers.get('content-length')) > cap) throw new Error('too large');
    const reader = response.body.getReader(), chunks = [];
    for (let size = 0; ;) {
      const {done, value} = await reader.read();
      if (done) break;
      if ((size += value.byteLength) > cap) { reader.cancel().catch(() => {}); throw new Error('too large'); }
      chunks.push(value);
    }
    return new Uint8Array(await new Blob(chunks).arrayBuffer());
  }
  function base64(bytes) {
    let s = '';
    for (let i = 0; i < bytes.length; i += 8192) s += String.fromCharCode(...bytes.subarray(i, i + 8192));
    return btoa(s);
  }

  async function fetchForPage(address, origin) {
    const store = await chrome.storage.sync.get({universalSites: [], universalSiteFlags: {}});
    if (core.siteFlags(store, origin).dark === 'off') throw new Error('not switched on');
    const url = core.fetchTarget(address, origin);
    if (!url) throw new Error('address refused');
    const response = await fetch(url, {method: 'GET', credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'force-cache', signal: AbortSignal.timeout(TIMEOUT)});
    if (!response.ok || !core.fetchTarget(response.url || url, origin)) throw new Error(`answer refused (${response.status})`);
    const header = response.headers.get('content-type') || '', type = header.split(';')[0].trim().toLowerCase();
    if (type === 'text/css') {
      const bytes = await readCapped(response, CAP.css);
      let decoder;
      try { decoder = new TextDecoder(/charset=["']?([\w-]+)/i.exec(header)?.[1] || 'utf-8'); } catch (_) { decoder = new TextDecoder(); }
      return {ok: true, type, text: decoder.decode(bytes)};
    }
    if (/^image\/[\w.+-]+$/.test(type)) return {ok: true, type, text: `data:${type};base64,${base64(await readCapped(response, CAP.image))}`};
    response.body?.cancel().catch(() => {});
    throw new Error('neither CSS nor an image');
  }

  chrome.runtime.onMessage.addListener((msg, sender, reply) => {
    if (msg?.type !== 'web-fetch-css' || sender?.id !== chrome.runtime.id || !Number.isInteger(sender.tab?.id)) return false;
    // sender.origin also names the site of an about:srcdoc or blob: frame.
    fetchForPage(String(msg.url || ''), sender.origin || '').then(reply, e => reply({ok: false, error: String(e?.message || e)}));
    return true;
  });
})();
