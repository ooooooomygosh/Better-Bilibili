/* BiliThrottle 场记 (Slate) — the video's own chapters, read as they pass. MAIN world, document_start, www.bilibili.com
 * video and playlist pages, after nav-gate.js and the playback kernel (page-hook.js). It reads B 站's requests through
 * nav-gate's one hook chain (window.__BTR_NET__, contract C9), as page-hook does; only without that chain does it wrap
 * fetch and XMLHttpRequest.open itself.
 *
 * The rail's 「脉络」 block shows the UP主's chapters, and slate-boot.js has to know its height before the rail is
 * drawn. The chapters come in B 站's own player API answer (x/player/wbi/v2, or x/player/v2), which its player asks
 * for one to four seconds after the navigation, mostly before Vue has hydrated. This script only reads that answer: no
 * request of its own, the request and the response pass unchanged (the body is read from a clone). It writes
 *   <html data-btr-sl-vp='[{"from":0,"content":"片头"},…]'>   (at most 60, each name at most 60 characters; '[]': none)
 *   <html data-btr-sl-vp-at="<seconds>">                    (where B 站 resumes this part: its last_play_time when
 *                                                             last_play_cid is this part, else '0'; slate-watch.js
 *                                                             starts 「脉络」's current row there)
 *   <html data-btr-sl-vp-key="<bvid>:<cid>">
 *   <html data-btr-sl-vp-pending>                            (while a player API request is on its way)
 * for the part of the video this page shows. An answer names its video and its part (page_no): B 站 asks for the
 * part it is about to show before it changes the address, so an answer for another video or another part is kept
 * (the last few) and written when the page moves there. On a move to a part with no answer yet, both attributes go
 * until it comes; the pending mark tells slate-boot.js it is coming.
 */
(function (root) {
  'use strict';

  const MAX = 60, TEXT = 60;
  const VP = 'data-btr-sl-vp', VP_KEY = 'data-btr-sl-vp-key', VP_AT = 'data-btr-sl-vp-at', PENDING = 'data-btr-sl-vp-pending';

  /** B 站's player API: //api.bilibili.com/x/player/wbi/v2?… or …/x/player/v2?… (protocol-relative or not). */
  const isPlayerApi = url => /^(?:https?:)?\/\/api\.bilibili\.com\/x\/player\/(?:wbi\/)?v2(?:[?#]|$)/.test(String(url || ''));

  /**
   * The chapters in an answer, trimmed for an attribute: {bvid, aid, cid, page, vp: [{from, content}], at} sorted by
   * time, or null when the answer is not a good one (an error code, no data): then nothing is known yet. at: where B 站
   * resumes this part, in whole seconds (last_play_time is in ms and counts only when last_play_cid is this part's cid;
   * 0 otherwise, and for a reader who is not logged in).
   */
  function viewPoints(payload) {
    const d = payload && payload.code === 0 ? payload.data : null;
    if (!d || typeof d !== 'object') return null;
    const list = Array.isArray(d.view_points) ? d.view_points : [];
    const vp = list.map(p => ({from: Math.max(0, Math.round(Number(p?.from))), content: String(p?.content ?? '').replace(/\s+/g, ' ').trim().slice(0, TEXT)}))
      .filter(p => Number.isFinite(p.from) && p.content).sort((a, b) => a.from - b.from).slice(0, MAX);
    const part = Number(d.page_no), cid = d.cid != null ? String(d.cid) : '';
    const ms = Number(d.last_play_time), at = cid && String(d.last_play_cid ?? '') === cid && ms > 0 ? Math.round(ms / 1000) : 0;
    return {bvid: String(d.bvid || ''), aid: d.aid != null ? String(d.aid) : '', cid, page: Number.isInteger(part) && part > 0 ? part : 0, vp, at};
  }

  /** The video a page URL shows: {bvid} or {aid} from /video/… (any language prefix), or ?bvid= on /list/; p = part.
   * A /video/ address without ?p= shows the first part; a playlist names a part only now and then ('' = any). */
  function videoOf(pathname, search) {
    const q = new URLSearchParams(search || '');
    const m = /\/video\/(?:(BV[0-9A-Za-z]{10})|av(\d+))/i.exec(String(pathname || ''));
    const bvid = m?.[1] || (/^BV[0-9A-Za-z]{10}$/.test(q.get('bvid') || '') ? q.get('bvid') : '');
    const aid = m?.[2] || (/^\d+$/.test(q.get('aid') || '') ? q.get('aid') : '');
    return {bvid, aid, p: q.get('p') || (m ? '1' : '')};
  }
  /** Whether an answer belongs to the video a page shows; a page that names no video takes any. */
  function sameVideo(here, info) {
    if (!info) return false;
    if (here.bvid) return info.bvid === here.bvid;
    if (here.aid) return info.aid === here.aid;
    return true;
  }
  /** Whether an answer is for the part a page shows: same video, and the same part when both say which. */
  function samePart(here, info) {
    return sameVideo(here, info) && (!info.page || !here.p || Number(here.p) === info.page);
  }

  const api = Object.freeze({isPlayerApi, viewPoints, videoOf, sameVideo, samePart, MAX, TEXT, KEEP: 8});
  if (typeof module === 'object' && module.exports) { module.exports = api; return; }
  if (root.top !== root || root.__BTR_SLATE_EARLY__) return;
  root.__BTR_SLATE_EARLY__ = true;

  const html = () => root.document.documentElement;
  const here = () => videoOf(root.location.pathname, root.location.search);
  const pageKey = () => { const h = here(); return `${h.bvid || h.aid}|${h.p}`; };
  // The page the attributes were written for ('' = none), and the last answers heard, newest last.
  let written = '';
  const recent = [];

  /** Write the answer for the part on screen, or clear what was written for another page. Idempotent. */
  function sync() {
    const h = html();
    if (!h) return;
    const at = here(), key = pageKey();
    let info = null;
    for (let i = recent.length - 1; i >= 0 && !info; i--) if (samePart(at, recent[i])) info = recent[i];
    if (info) {
      const value = JSON.stringify(info.vp), id = `${info.bvid}:${info.cid}`, at = String(info.at || 0);
      written = key;
      // The key last: slate-boot.js and slate-watch.js take the others as this part's once it names it.
      if (h.getAttribute(VP) !== value) h.setAttribute(VP, value);
      if (h.getAttribute(VP_AT) !== at) h.setAttribute(VP_AT, at);
      if (h.getAttribute(VP_KEY) !== id) h.setAttribute(VP_KEY, id);
    } else if (written && written !== key) {
      written = '';
      h.removeAttribute(VP); h.removeAttribute(VP_AT); h.removeAttribute(VP_KEY);
    }
  }
  function seen(payload) {
    const info = viewPoints(payload);
    if (!info) return;
    const old = recent.findIndex(r => r.bvid === info.bvid && r.cid === info.cid);
    if (old >= 0) recent.splice(old, 1);
    recent.push(info);
    if (recent.length > api.KEEP) recent.shift();
    sync();
  }
  if (root.navigation?.addEventListener) root.navigation.addEventListener('navigatesuccess', sync);
  root.addEventListener('popstate', sync);

  // Requests on their way: slate-boot.js waits for their answer rather than deciding without the chapters.
  const inflight = new Set();
  function flight(token, on) {
    if (on) inflight.add(token); else inflight.delete(token);
    const h = html();
    if (!h) return;
    if (inflight.size) { if (!h.hasAttribute(PENDING)) h.setAttribute(PENDING, ''); }
    else h.removeAttribute(PENDING);
  }

  /* The answer is read where it passes. On www pages nav-gate.js (contract C9) owns the one wrapper around fetch and
   * XMLHttpRequest: this registers a hook there and wraps nothing itself. A request no hook matches never waits for
   * this one. Without the chain (an older build, a page nav-gate is not listed on) it keeps its own thin wrapper. */
  const FLIGHT_MS = 15000; // a fetch that fails never reaches after(): the mark goes after this long at most
  const hook = {
    name: 'slate-early',
    match: req => req.method === 'GET' && (req.kind === 'fetch' || req.kind === 'xhr') && isPlayerApi(req.url),
    before(req) {
      const token = req.kind === 'xhr' ? req.xhr : {};
      req.state['slate-early'] = token;
      flight(token, true);
      if (req.kind === 'xhr') {
        // However it ends (load, error, abort, timeout); B 站 reuses the object only after that.
        req.xhr.addEventListener('loadend', () => flight(token, false), {once: true});
      } else root.setTimeout(() => flight(token, false), FLIGHT_MS);
    },
    after(req, result) {
      const token = req.state['slate-early'];
      try {
        if (req.kind === 'fetch') {
          if (result?.ok) result.clone().json().then(seen, () => {}).finally(() => flight(token, false));
          else flight(token, false);
          return;
        }
        const t = result.responseType;
        seen(t === 'json' ? result.response : t === '' || t === 'text' ? JSON.parse(result.responseText) : null);
      } catch (_) { if (req.kind === 'fetch') flight(token, false); }
    }
  };
  const net = root.__BTR_NET__;
  if (net && typeof net.use === 'function' && Number(net.version) >= 1) {
    try { net.use(hook); return; } catch (_) { /* fall back to the wrappers below */ }
  }

  // fetch: the answer is read from a clone, after the page already has its response.
  const prevFetch = root.fetch;
  if (typeof prevFetch === 'function') {
    root.fetch = function (input) {
      const pending = prevFetch.apply(this === undefined ? root : this, arguments);
      try {
        const url = typeof input === 'string' || input instanceof URL ? String(input) : String(input?.url || '');
        if (isPlayerApi(url)) {
          const token = {};
          flight(token, true);
          const done = () => flight(token, false);
          pending.then(r => { if (r?.ok) r.clone().json().then(seen, () => {}).finally(done); else done(); }, done);
        }
      } catch (_) {}
      return pending;
    };
  }
  // XMLHttpRequest (what B 站's player uses): only open() is wrapped, to listen for this request's load (and its end,
  // however it ends). The arguments are passed on as they came: open(method, url, undefined) would make the request
  // synchronous.
  const proto = root.XMLHttpRequest?.prototype;
  if (proto && typeof proto.open === 'function') {
    const open = proto.open, listening = new WeakSet();
    const onEnd = function () { flight(this, false); };
    const onLoad = function () {
      try {
        if (!isPlayerApi(this.responseURL)) return;
        const t = this.responseType;
        seen(t === 'json' ? this.response : t === '' || t === 'text' ? JSON.parse(this.responseText) : null);
      } catch (_) {}
    };
    proto.open = function (method, url) {
      try {
        if (isPlayerApi(url)) {
          if (!listening.has(this)) { listening.add(this); this.addEventListener('load', onLoad); this.addEventListener('loadend', onEnd); }
          flight(this, true);
        } else if (inflight.has(this)) flight(this, false); // the same object reused for another request
      } catch (_) {}
      return open.apply(this, arguments);
    };
  }
})(globalThis);
