/* BiliThrottle 场记 (Slate) — the back/forward-cache helper of the homepage and the video page. MAIN world,
 * document_start, www.bilibili.com, before any of B 站's scripts (the manifest loads it there; an inline <script> from
 * the isolated world is refused by the extension's own Content-Security-Policy).
 *
 * Chrome throws a cached page away when one of its BroadcastChannels receives a message, and B 站's reporter channel
 * receives one from every other B 站 page (the video page in this very tab included): so Back reloaded the homepage
 * nearly every time, and the cover had no card to fly home to; the video page kept for Forward goes the same way when
 * the homepage it went back to talks on its channels (2026-12). Each channel becomes a stand-in around a real one,
 * closed while the page sits in the cache and opened again, under the same name and with the same listeners, when it
 * comes back.
 *
 * IndexedDB is the other way out, on both pages. As a page is hidden, B 站's tracker opens its database
 * (MIRROR_TRACK_V2) and starts a write; the page is frozen with that transaction still waiting for its lock, the page
 * shown next (the video page; on Back the homepage, restored, whose tracker writes as it comes back) asks for the same
 * store, and Chrome evicts the cached page to let it through (seen 2026-12: not restored because
 * IsInactiveAndDisallowReactivation, reason kIndexedDBTransactionIsAcquiringLocks; on the homepage for Back, then on
 * the video page for Forward once Back was restored every time). A transaction the page starts while it goes into the
 * cache is aborted before it is frozen (that one tracker record is what is lost), and so is one still running as the
 * page is hidden (pagehide) or frozen. Work done while the page is shown is never touched. An open request made as the
 * page goes (B 站's tracker opens its database in its own pagehide) is left as it is: it can still cost the video page
 * its place now and then.
 *
 * A media segment still arriving as the page goes is the third way out (NetworkExceedsBufferLimit): the homepage's
 * hover preview, and on the video page a request B 站's player starts as the page goes. See mediaPark.
 *
 * Only while the redesign opens videos in this tab (the journey that goes back and forward in one tab): the settings
 * are the ones slate-boot.js mirrors into this origin's localStorage (btr-slate-flags).
 */
(function (root) {
  'use strict';

  /** The shim itself; takes the global so the tests can run it on a stand-in. true once installed. */
  function broadcastShim(g) {
    const Real = g.BroadcastChannel;
    if (typeof Real !== 'function' || Real.__btrShim) return false;
    const live = new Set();
    class Channel extends g.EventTarget {
      #name; #real = null; #closed = false; #onmessage = null; #onmessageerror = null;
      constructor(name) {
        if (arguments.length < 1) throw new TypeError("Failed to construct 'BroadcastChannel': 1 argument required, but only 0 present.");
        super();
        this.#name = String(name);
        this.#open();
        live.add(this);
        this.addEventListener('message', e => this.#onmessage?.call(this, e));
        this.addEventListener('messageerror', e => this.#onmessageerror?.call(this, e));
      }
      #open() {
        const r = new Real(this.#name);
        const forward = type => e => this.dispatchEvent(new g.MessageEvent(type, {data: e.data, origin: e.origin, lastEventId: e.lastEventId}));
        r.onmessage = forward('message'); r.onmessageerror = forward('messageerror');
        this.#real = r;
      }
      get name() { return this.#name; }
      get onmessage() { return this.#onmessage; }
      set onmessage(f) { this.#onmessage = typeof f === 'function' ? f : null; }
      get onmessageerror() { return this.#onmessageerror; }
      set onmessageerror(f) { this.#onmessageerror = typeof f === 'function' ? f : null; }
      postMessage(data) {
        if (this.#closed) throw new (g.DOMException || Error)("Failed to execute 'postMessage' on 'BroadcastChannel': Channel is closed", 'InvalidStateError');
        this.#real?.postMessage(data);
      }
      close() { this.#closed = true; this.#real?.close(); this.#real = null; live.delete(this); }
      /** Shim only: let go of the real channel while the page is cached, take a new one when it is back. */
      __btrPark(on) {
        if (this.#closed) return;
        if (on) { this.#real?.close(); this.#real = null; } else if (!this.#real) this.#open();
      }
    }
    Object.defineProperty(Channel, '__btrShim', {value: true});
    Object.defineProperty(Channel, 'name', {value: 'BroadcastChannel'});
    g.BroadcastChannel = Channel;
    g.addEventListener('pagehide', e => { if (e.persisted) for (const c of live) c.__btrPark(true); });
    g.addEventListener('pageshow', e => { if (e.persisted) for (const c of live) c.__btrPark(false); });
    return true;
  }

  /** IndexedDB transactions let go as the page goes into the cache; takes the global (tests). true once installed. */
  function idbPark(g) {
    const DB = g.IDBDatabase, real = DB?.prototype?.transaction;
    if (typeof real !== 'function' || real.__btrPark) return false;
    const live = new Set();
    let parked = false;
    const stop = t => { if (!live.delete(t)) return; try { t.abort(); } catch (_) { /* already finished */ } };
    // Named and sized as the real one (storeNames, options): transaction.length is 1 there too.
    function transaction(storeNames) {
      const t = real.apply(this, arguments);
      live.add(t);
      const done = () => live.delete(t);
      t.addEventListener('complete', done); t.addEventListener('abort', done);
      // After the task that made it, so the requests it was made for are placed and fail as events, not exceptions.
      if (parked) g.setTimeout(() => stop(t), 0);
      return t;
    }
    Object.defineProperty(transaction, '__btrPark', {value: true});
    DB.prototype.transaction = transaction;
    // Going into the cache, work still running is let go at once, not only when the page is frozen: an abort sent in
    // the moment of freezing can reach the database after the page shown next has asked for the same store (the video
    // page, 2026-12: its player log and tracker writes were still waiting for their lock as it was left). This listener
    // comes before B 站's (document_start), so every transaction here was made in an earlier task.
    g.addEventListener('pagehide', e => { if (!e.persisted) return; parked = true; for (const t of [...live]) stop(t); });
    g.addEventListener('pageshow', e => { if (e.persisted) parked = false; });
    // Fired on the document as the cached page is frozen: nothing may stay waiting for a lock in there.
    g.document?.addEventListener?.('freeze', () => { if (parked) for (const t of [...live]) stop(t); });
    return true;
  }

  /* The homepage's hover preview loads its video in segments of a megabyte or more (XMLHttpRequest, upos / bilivideo
   * hosts, .m4s). One still arriving as the page goes into the cache fills the buffer Chrome allows a cached page and
   * the page is thrown away (NetworkExceedsBufferLimit: 3 of 3 Backs in one run, 2026-12; the reader hovers before
   * clicking). As the page goes, those requests are aborted; one the page makes while it sits in the cache or as it
   * goes is held and sent when it is shown again (an aborted one is never sent). Seen through nav-gate's one hook chain
   * (C9), which this file follows in the manifest; without it, nothing is done.
   * The video page (cut: false) only holds: B 站's player starts a media request from its own pagehide work (core.js,
   * seen 2026-12 while the page went into the cache), which is held until the page is shown again. Its requests already
   * in flight are left alone: an aborted segment can leave B 站's player stalled after the restore, and the worst a
   * late one does is cost the cached page (Forward then loads it again). Our own player's transfers park themselves
   * (idm-downloader.js) and use fetch, which this hook does not see. */
  const MEDIA = /\.m4s(?:[?#]|$)|^https?:\/\/[^/?#]*(?:bilivideo\.(?:com|cn)|akamaized\.net|szbdyd\.com)(?::\d+)?\//i;
  /** Media requests let go as the page goes into the cache; takes the global (tests). true once installed. */
  function mediaPark(g, {cut = true} = {}) {
    const net = g.__BTR_NET__;
    if (typeof net?.use !== 'function') return false;
    const live = new Set();
    let parked = null;
    net.use({
      name: 'slate-bfcache-media',
      match: req => req.kind === 'xhr' && !!req.xhr && MEDIA.test(req.url),
      before: req => {
        const x = req.xhr;
        live.add(x);
        x.addEventListener('loadend', () => live.delete(x), {once: true});
        return parked ? parked.wait : undefined;
      }
    });
    g.addEventListener('pagehide', e => {
      if (!e.persisted) return;
      let open = null;
      parked = {wait: new Promise(r => { open = r; }), open: () => open()};
      if (cut) for (const x of [...live]) { live.delete(x); try { x.abort(); } catch (_) { /* already done */ } }
    });
    g.addEventListener('pageshow', e => { if (e.persisted && parked) { const p = parked; parked = null; p.open(); } });
    return true;
  }

  /** "/" and "/index.html", with or without a language prefix: "/zh-Hans/", and "/zh-Hans" with no slash, which is
   * where B 站 sends readers outside the mainland (without the shim there, every Back to it was a reload). The languages
   * are bilibili-site.js's. */
  const isHome = path => /^\/(?:(?:zh-hans|zh-hant|en|ja|th|vi|id|ar|pt|es|tr|ru|ms)(?:\/|$))?(?:index\.html)?$/i.test(String(path || '/'));

  /** Whether the mirrored settings (btr-slate-flags) want the shim: redesign on and videos opened in this tab.
   * Nothing mirrored yet means the defaults, which have both on. */
  function wanted(raw) {
    let s = null;
    try { s = JSON.parse(raw || 'null'); } catch (_) {}
    return !s || typeof s !== 'object' || (s.slateEnabled !== false && s.slateSameTab !== false);
  }

  /** A video page (/video/…, /list/…), with or without a language prefix: the page Forward goes back to. */
  const isWatch = path => /^\/(?:(?:zh-hans|zh-hant|en|ja|th|vi|id|ar|pt|es|tr|ru|ms)\/)?(?:video|list)\//i.test(String(path || ''));

  const api = Object.freeze({broadcastShim, idbPark, mediaPark, isHome, isWatch, wanted});
  if (typeof module === 'object' && module.exports) { module.exports = api; return; }
  // Chromium creates a separate ready promise in the page and in the isolated
  // world. When Slate opts out of a cross-document transition (e.g. Forward),
  // skipTransition() rejects both. Handle only our navigation's ready promise.
  function onSwap(event) {
    if (event.isTrusted && event.viewTransition && root.document.getElementById('btr-slate-vt')) {
      event.viewTransition.ready.catch(() => {});
    }
  }
  if (root.top === root) {
    root.addEventListener('pageswap', onSwap, true);
    root.addEventListener('pagereveal', onSwap, true);
  }
  const home = isHome(root.location?.pathname);
  if (root.top !== root || !(home || isWatch(root.location?.pathname))) return;
  let raw = null;
  try { raw = root.localStorage.getItem('btr-slate-flags'); } catch (_) {}
  if (wanted(raw)) { broadcastShim(root); idbPark(root); mediaPark(root, {cut: home}); }
})(globalThis);
