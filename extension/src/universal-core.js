(function installUniversalCore(root) {
  "use strict";

  // Pure logic of the 通用视频加速 module (universal-accel.js): which requests are media
  // payload, how a range is cut into pieces, whether a piece answered correctly, and how many
  // connections one host may get. No DOM, no network: unit-tested in node.
  if (root.__BTR_UNIVERSAL_CORE__) return;

  const MIB = 1048576;
  const SEGMENT_EXT_RE = /\.(?:m4s|mp4|m4v|m4a|ts|aac|webm|mkv|cmfv|cmfa)$/i;
  const SEGMENT_PATH_RE = /\/range\/\d/i;
  // The query parameters some CDNs (YouTube's googlevideo, for one) use for a byte range of
  // their own. A request that carries one already names its bytes: leave it alone.
  const RANGE_QUERY_RE = /(?:^|[?&])(?:range|bytes)=/i;
  const BILIBILI_HOST_RE = /(?:^|\.)(?:bilibili\.com|bilibili\.tv|b23\.tv|biliapi\.net|bilivideo\.(?:com|cn)|hdslb\.com)$/i;
  // A header that makes the answer depend on something other than the bytes asked for.
  const CONDITIONAL = ["if-range", "if-match", "if-none-match", "if-modified-since", "if-unmodified-since"];

  const DEFAULTS = Object.freeze({
    minRangeBytes: MIB,        // an explicit Range shorter than this is left alone
    minPieceBytes: 512 * 1024,
    maxPieceBytes: 8 * MIB,
    perHost: 6,
    global: 16,
    maxAheadBytes: 64 * MIB
  });

  function isBilibiliHost(host) { return BILIBILI_HOST_RE.test(String(host || "")); }

  function headerGet(headers, name) {
    if (!headers) return null;
    if (typeof headers.get === "function") return headers.get(name);
    const key = Object.keys(headers).find(k => k.toLowerCase() === name);
    return key === undefined ? null : String(headers[key]);
  }
  function headerNames(headers) {
    if (!headers) return [];
    if (typeof headers.keys === "function") return [...headers.keys()].map(k => String(k).toLowerCase());
    return Object.keys(headers).map(k => k.toLowerCase());
  }

  function parseClosedRange(value) {
    const m = /^bytes=(\d+)-(\d+)$/i.exec(String(value == null ? "" : value).trim());
    if (!m) return null;
    const start = Number(m[1]), end = Number(m[2]);
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || end < start) return null;
    return { start, end, length: end - start + 1 };
  }

  function parseContentRange(value) {
    const m = /^bytes\s+(\d+)-(\d+)\/(\d+|\*)$/i.exec(String(value == null ? "" : value).trim());
    if (!m) return null;
    const start = Number(m[1]), end = Number(m[2]), total = m[3] === "*" ? null : Number(m[3]);
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || end < start) return null;
    if (total !== null && (!Number.isSafeInteger(total) || total <= end)) return null;
    return { start, end, total, length: end - start + 1 };
  }

  function looksLikeSegment(url) {
    if (RANGE_QUERY_RE.test(url.search)) return false;
    return SEGMENT_EXT_RE.test(url.pathname) || SEGMENT_PATH_RE.test(url.pathname);
  }

  // What to do with a request. `req`: { url, method, headers, hasBody, mode, hasIntegrity,
  // pageHost }. `headers` is a Headers or a plain object. The answer is
  //   { action: "range", range }   an explicit single range, long enough to cut
  //   { action: "segment" }        a GET for a segment-looking address that names no range
  //   { action: "skip", reason }   leave it to the browser
  function classify(req, options) {
    const opt = { ...DEFAULTS, ...(options || {}) };
    const skip = reason => ({ action: "skip", reason });
    let url;
    try { url = new URL(String(req.url)); } catch (_error) { return skip("url"); }
    if (url.protocol !== "https:" && url.protocol !== "http:") return skip("scheme");
    if (isBilibiliHost(req.pageHost) || isBilibiliHost(url.hostname)) return skip("bilibili");
    if (String(req.method || "GET").toUpperCase() !== "GET") return skip("method");
    if (req.hasBody) return skip("body");
    if (req.mode === "no-cors" || req.mode === "navigate" || req.mode === "websocket") return skip("mode");
    if (req.hasIntegrity) return skip("integrity");
    const names = headerNames(req.headers);
    if (names.some(name => CONDITIONAL.includes(name))) return skip("conditional");
    if (names.includes("range")) {
      const range = parseClosedRange(headerGet(req.headers, "range"));
      if (!range) return skip("range-form");
      if (range.length < opt.minRangeBytes) return skip("short-range");
      if (RANGE_QUERY_RE.test(url.search)) return skip("range-query");
      return { action: "range", range };
    }
    return looksLikeSegment(url) ? { action: "segment" } : skip("not-media");
  }

  // Cut [start, end] into pieces of an even size: no piece under minPieceBytes, none over
  // maxPieceBytes, about `threads` of them for a range that fits that many. A range that
  // yields a single piece is not worth cutting: the caller checks pieces.length.
  function planPieces(start, end, threads, options) {
    const opt = { ...DEFAULTS, ...(options || {}) };
    const length = end - start + 1;
    if (!(length > 0)) return [];
    const wanted = Math.max(1, Math.min(512, Math.trunc(threads) || 1));
    let size = Math.ceil(length / wanted);
    size = Math.max(opt.minPieceBytes, Math.min(opt.maxPieceBytes, size));
    const count = Math.max(1, Math.min(Math.ceil(length / size), Math.floor(length / opt.minPieceBytes)), Math.ceil(length / opt.maxPieceBytes));
    const base = Math.floor(length / count), extra = length % count;
    const pieces = [];
    let cursor = start;
    for (let index = 0; index < count; index += 1) {
      const n = base + (index < extra ? 1 : 0);
      pieces.push({ index, start: cursor, end: cursor + n - 1, length: n });
      cursor += n;
    }
    return pieces;
  }

  function rangeHeader(start, end) { return `bytes=${start}-${end}`; }

  // Whether one answer is the piece that was asked for. `piece` is the range actually sent.
  // Content-Range may be hidden from a cross-origin page; then only the length can be checked,
  // and the body length is checked again when it has been read.
  function validatePiece(piece, status, headers) {
    if (status !== 206) return { ok: false, reason: `status-${status}` };
    const encoding = headerGet(headers, "content-encoding");
    if (encoding && !/^identity$/i.test(encoding.trim())) return { ok: false, reason: "encoded" };
    const cr = headerGet(headers, "content-range");
    let total = null;
    if (cr !== null) {
      const parsed = parseContentRange(cr);
      if (!parsed || parsed.start !== piece.start || parsed.end !== piece.end) return { ok: false, reason: "content-range" };
      total = parsed.total;
    }
    const cl = headerGet(headers, "content-length");
    if (cl !== null && /^\d+$/.test(cl) && Number(cl) !== piece.length) return { ok: false, reason: "content-length" };
    return { ok: true, total };
  }

  // The headers the page sees on the response we build: the source's, with the body-describing
  // ones replaced. `source` is an iterable of [name, value]. status 206 for an explicit range,
  // 200 for a request that named none.
  const DROP = ["content-range", "content-length", "content-encoding", "transfer-encoding"];
  function synthesizeHeaders(source, { status, start, end, total }) {
    const out = [];
    for (const [name, value] of source || []) if (!DROP.includes(String(name).toLowerCase())) out.push([name, value]);
    if (status === 206) {
      out.push(["Content-Range", `bytes ${start}-${end}/${total == null ? "*" : total}`]);
      out.push(["Content-Length", String(end - start + 1)]);
    } else {
      out.push(["Content-Length", String(total)]);
    }
    if (!out.some(([name]) => String(name).toLowerCase() === "accept-ranges")) out.push(["Accept-Ranges", "bytes"]);
    return out;
  }

  // Connection budget: per host and overall. The per-host limit adapts: it starts low, grows
  // after pieces that went well, halves after a failure, and a host that keeps failing (or
  // ignores Range) is left to the browser for a while.
  // Two queue classes, as in the Bilibili kernel (idm-downloader.js): what the player waits for
  // goes first, in arrival order; read-ahead (`opts.prefetch`) after it, highest priority
  // first, and it never takes the last slot of a host or the last two overall, so a request
  // the player makes always finds a connection soon. `opts` is kept: a read-ahead the player
  // starts waiting for is promoted by clearing `prefetch` and calling kick().
  function createGovernor(options) {
    const opt = { ...DEFAULTS, ...(options || {}) };
    const clock = options && options.now ? options.now : () => Date.now();
    let perHost = opt.perHost, global = opt.global, adaptive = opt.adaptive !== false && !opt.fixed;
    const hosts = new Map();
    let running = 0, seq = 0;
    const queue = [];
    function host(name) {
      let h = hosts.get(name);
      if (!h) { h = { limit: adaptive ? Math.min(4, perHost) : perHost, running: 0, good: 0, bad: 0, offUntil: 0 }; hosts.set(name, h); }
      return h;
    }
    const order = (a, b) => (a.opts.prefetch ? 1 : 0) - (b.opts.prefetch ? 1 : 0)
      || (a.opts.prefetch ? (b.opts.priority || 0) - (a.opts.priority || 0) : 0) || a.seq - b.seq;
    function drain() {
      queue.sort(order);
      for (let i = 0; i < queue.length && running < global;) {
        const item = queue[i], h = host(item.host);
        if (item.signal && item.signal.aborted) { queue.splice(i, 1); item.reject(item.signal.reason); continue; }
        const cap = item.opts.prefetch ? Math.max(1, h.limit - 1) : h.limit;
        if (h.running >= cap || (item.opts.prefetch && running >= Math.max(1, global - 2))) { i += 1; continue; }
        queue.splice(i, 1);
        h.running += 1; running += 1;
        let released = false;
        item.resolve(() => { if (released) return; released = true; h.running -= 1; running -= 1; drain(); });
      }
    }
    return {
      acquire(name, signal, opts) {
        return new Promise((resolve, reject) => {
          if (signal && signal.aborted) { reject(signal.reason); return; }
          const item = { host: name, signal, resolve, reject, opts: opts || {}, seq: seq++ };
          queue.push(item);
          if (signal) signal.addEventListener("abort", () => {
            const at = queue.indexOf(item);
            if (at >= 0) { queue.splice(at, 1); reject(signal.reason); }
          }, { once: true });
          drain();
        });
      },
      kick() { drain(); },
      queued(name) { return queue.filter(item => item.host === name).length; },
      active(name) { return host(name).running; },
      success(name) {
        const h = host(name);
        h.bad = 0;
        if (adaptive && ++h.good >= 8 && h.limit < perHost) { h.limit += 1; h.good = 0; drain(); }
      },
      failure(name) {
        const h = host(name);
        h.good = 0;
        h.limit = Math.max(1, Math.floor(h.limit / 2));
        if (++h.bad >= 3) h.offUntil = clock() + 60000;
      },
      // A host that answers a range with 200.
      disable(name, ms) { host(name).offUntil = clock() + (ms || 600000); },
      allowed(name) { return clock() >= host(name).offUntil; },
      limit(name) { return host(name).limit; },
      configure(next) {
        if (next.perHost) { perHost = Math.max(1, Math.min(32, Math.trunc(next.perHost))); adaptive = next.adaptive !== false && !next.fixed; }
        if (next.global) global = Math.max(1, Math.min(64, Math.trunc(next.global)));
        for (const h of hosts.values()) h.limit = adaptive ? Math.min(h.limit, perHost) : perHost;
        drain();
      },
      get running() { return running; }
    };
  }

  // The thread choice of the options page: 0 for 自动.
  function normalizeThreads(value) {
    const n = Math.trunc(Number(value));
    return n === 4 || n === 8 || n === 16 ? n : 0;
  }
  function governorSettings(threads) {
    const n = normalizeThreads(threads);
    return n ? { perHost: n, global: Math.max(16, n * 2), fixed: true } : { perHost: DEFAULTS.perHost, global: DEFAULTS.global, adaptive: true };
  }

  // A site as stored: its origin ("https://example.com", the form the 通用播放器 shares), lower
  // case. Only ordinary web addresses count, and never Bilibili's own (its kernel owns those pages).
  function siteOrigin(value) {
    if (typeof value !== "string") return "";
    let url;
    try { url = new URL(/^[a-z][a-z\d+.-]*:\/\//i.test(String(value)) ? String(value) : `https://${value}`); } catch (_error) { return ""; }
    if (url.protocol !== "https:" && url.protocol !== "http:") return "";
    if (url.protocol === "http:" && url.hostname !== "localhost" && url.hostname !== "127.0.0.1") return "";
    return isBilibiliHost(url.hostname) ? "" : url.origin.toLowerCase();
  }
  // The match pattern of a site: host only, any port (patterns carry no port).
  function sitePattern(origin) {
    const url = new URL(origin);
    return `${url.protocol}//${url.hostname}/*`;
  }
  function normalizeSites(list) {
    const seen = new Set();
    for (const entry of Array.isArray(list) ? list : []) { const o = siteOrigin(entry); if (o) seen.add(o); }
    return [...seen].slice(0, 200);
  }

  // X serves its files from two more hosts, and answers on two names.
  const X_RE = /^https:\/\/(?:mobile\.)?(?:x|twitter)\.com$/;
  const isX = origin => X_RE.test(String(origin || ""));
  // Everything to ask access for when a site is switched on.
  function sitePatterns(origin) {
    return isX(origin) ? ["https://x.com/*", "https://twitter.com/*", "https://video.twimg.com/*", "https://pbs.twimg.com/*"] : [sitePattern(origin)];
  }
  // What a site starts with. On X that is the save button alone: its feed is not a place for a second player.
  const siteDefaults = origin => isX(origin) ? { accel: false, player: false, save: true } : { accel: true, player: true };

  function createStats() {
    const s = { requests: 0, bytes: 0, fallbacks: 0, pieceMs: 0, wallMs: 0 };
    return {
      done(bytes, pieceMs, wallMs) { s.requests += 1; s.bytes += bytes; s.pieceMs += pieceMs; s.wallMs += Math.max(1, wallMs); },
      fallback() { s.fallbacks += 1; },
      snapshot() {
        return { requests: s.requests, bytes: s.bytes, fallbacks: s.fallbacks,
          // Connections working at once, averaged over the time requests took: 1 means no gain from parallelism.
          parallel: s.wallMs ? Math.round((s.pieceMs / s.wallMs) * 10) / 10 : 0 };
      }
    };
  }

  root.__BTR_UNIVERSAL_CORE__ = Object.freeze({
    DEFAULTS, classify, createGovernor, createStats, governorSettings, isBilibiliHost, isX, normalizeSites,
    normalizeThreads, parseClosedRange, parseContentRange, planPieces, rangeHeader,
    siteDefaults, siteOrigin, sitePattern, sitePatterns, synthesizeHeaders, validatePiece
  });
})(globalThis);
