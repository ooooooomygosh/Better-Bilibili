(function installUniversalAccel(root) {
  "use strict";

  // 通用视频加速 for any page that plays video. Runs in the page (MAIN world) of the sites the
  // viewer switched it on for. Three things, all at the network level, so the page's player
  // keeps its own buffer, decoder and logic and sees ordinary answers:
  //   1. 提前缓冲 (universal-readahead.js): while the player fetches one segment, the ones after
  //      it are fetched in parallel and answered from memory when the player asks.
  //   2. A transfer that runs slowly on one connection gets more: the head keeps streaming on
  //      the page's own request while the far part of the file comes over extra range
  //      connections (as IDM does). A connection that is fast already is left alone, so a fast
  //      CDN sees the page's request unchanged.
  //   3. Manifests that pass through are read (never changed) so (1) knows what comes next.
  // Anything that goes wrong before the page has seen a byte is answered by the original
  // request, untouched. Bilibili pages are never touched: the existing kernel owns them.
  const core = root.__BTR_UNIVERSAL_CORE__;
  const stream = root.__BTR_UNIVERSAL_STREAM__;
  const KEY = Symbol.for("btr.universal-accel");
  if (!core || root[KEY] || !root.fetch || !root.XMLHttpRequest || !root.ReadableStream) return;
  if (core.isBilibiliHost(root.location && root.location.hostname)) return;
  root[KEY] = true;

  const nativeFetch = root.fetch.bind(root);
  const proto = root.XMLHttpRequest.prototype;
  const nativeOpen = proto.open, nativeSend = proto.send, nativeAbort = proto.abort;
  const nativeSetHeader = proto.setRequestHeader, nativeGetHeader = proto.getResponseHeader;
  const nativeGetHeaders = proto.getAllResponseHeaders;

  const STALL_MS = 8000, READY_MS = 12000, TRIES = 3;
  const MEASURE_MS = 300, MEASURE_BYTES = 1048576;
  // What a split transfer may hold for the page: a little when the page is not reading, up to the memory budget while
  // it waits for bytes that are still on their way.
  const HOLD_IDLE = 16 * 1048576, HOLD_WAITING = stream ? stream.memoryBudget(root.navigator && root.navigator.deviceMemory) : HOLD_IDLE;
  const LET_GO_MS = 1000;
  const state = { enabled: true, threads: 0 };
  const governor = core.createGovernor(core.governorSettings(0));
  const stats = core.createStats();

  // ---- settings and statistics, through the isolated bridge (universal-bridge.js) ----------
  // The page and the 通用播放器 overlay read the same numbers: `btr-universal-stats` on window,
  // detail a JSON string (statsSnapshot in universal-stream-core.js; the overlay reads aheadSec,
  // cacheBytes and connections); dispatching
  // `btr-universal-stats-request` on window asks for one at once.
  const doc = root.document;
  let statsTimer = 0, readahead = null, lastAhead = null;
  function emitStats(forPopup = false) {
    const merged = { aheadSec: 0, cacheBytes: 0, connections: 0, ...stats.snapshot(), ...(lastAhead || {}) };
    const detail = JSON.stringify(merged);
    if (forPopup) try { doc.dispatchEvent(new CustomEvent("__btr_ua_stats", { detail })); } catch (_error) { /* page gone */ }
    try { root.dispatchEvent(new CustomEvent("btr-universal-stats", { detail })); } catch (_error) { /* page gone */ }
  }
  function publishStats() {
    if (statsTimer || !doc) return;
    statsTimer = setTimeout(() => { statsTimer = 0; emitStats(); }, 1000);
  }
  if (doc) {
    doc.addEventListener("__btr_ua_config", event => {
      try {
        const next = JSON.parse(String(event.detail));
        state.enabled = next.enabled !== false;
        state.threads = core.normalizeThreads(next.threads);
        governor.configure(core.governorSettings(state.threads));
        if (readahead) readahead.setEnabled(state.enabled);
      } catch (_error) { /* keep the current settings */ }
    });
    doc.addEventListener("__btr_ua_ping", () => { if (readahead) lastAhead = readahead.snapshot(); emitStats(true); });
  }
  root.addEventListener("btr-universal-stats-request", () => { if (readahead) lastAhead = readahead.snapshot(); emitStats(); });

  // ---- the download engine ------------------------------------------------------------------
  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
  // As the browser resolves it: a page with <base href> does not resolve against its own address.
  const absolute = url => new URL(String(url), root.document && root.document.baseURI || root.location.href).href;
  function fatal(message) { const error = new Error(message); error.fatal = true; return error; }
  function withRange(headers, start, end) {
    const copy = new Headers(headers);
    copy.set("Range", core.rangeHeader(start, end));
    return copy;
  }

  function createJob(spec) {
    const job = {
      url: spec.url, headers: spec.headers, init: spec.init, host: spec.host, signal: spec.signal,
      controller: spec.controller, pieces: spec.pieces, sink: null, error: null, pieceMs: 0,
      t0: performance.now(), started: 0, emitIndex: 0, maxAhead: spec.maxAhead || Infinity,
      total: spec.total == null ? null : spec.total, firstHeaders: null, waiters: []
    };
    job.ready = new Promise((resolve, reject) => { job.resolveReady = resolve; job.rejectReady = reject; });
    job.ready.catch(() => {});
    job.completion = new Promise(resolve => { job.resolveDone = resolve; });
    job.wake = () => {
      if (job.error || job.pieces.every(p => p.done)) job.resolveDone();
      const list = job.waiters; job.waiters = [];
      for (const fn of list) fn();
    };
    job.wait = () => new Promise(resolve => job.waiters.push(resolve));
    job.fail = error => {
      if (job.error) return;
      job.error = error;
      job.rejectReady(error);
      job.controller.abort(error);
      job.wake();
    };
    job.abort = reason => job.fail(reason instanceof Error || reason instanceof DOMException ? reason : new DOMException("已取消", "AbortError"));
    job.pump = () => {
      while (!job.error && job.started < job.pieces.length && job.started - job.emitIndex < job.maxAhead) {
        const piece = job.pieces[job.started++];
        const pre = piece.pre;
        piece.pre = null;
        runPiece(job, piece, pre).then(() => { piece.done = true; }, error => job.fail(error)).then(job.wake);
      }
    };
    for (const piece of job.pieces) { piece.received = 0; piece.queue = []; piece.emitted = 0; piece.done = false; }
    job.start = () => job.pump();
    job.finished = job.completion.then(() => {
      if (job.error) return;
      stats.done(job.pieces.reduce((n, p) => n + p.received, 0), job.pieceMs, performance.now() - job.t0);
      publishStats();
    });
    return job;
  }

  // One attempt owns one connection slot and one AbortController, and ends with both released.
  function startAttempt(job, release) {
    const controller = new AbortController();
    const abort = () => controller.abort(job.signal.reason);
    job.signal.addEventListener("abort", abort, { once: true });
    const attempt = {
      controller, res: null, t0: performance.now(), timer: 0,
      arm() { clearTimeout(attempt.timer); attempt.timer = setTimeout(() => controller.abort(new DOMException("下载停滞", "TimeoutError")), STALL_MS); },
      end() { clearTimeout(attempt.timer); job.signal.removeEventListener("abort", abort); release(); }
    };
    attempt.arm();
    return attempt;
  }

  async function runPiece(job, piece, pre) {
    let lastError = null;
    for (let tries = 0; tries < TRIES; tries += 1) {
      let attempt = null;
      try {
        if (job.signal.aborted) throw job.signal.reason;
        if (pre) { attempt = pre; pre = null; attempt.arm(); }
        else attempt = startAttempt(job, await governor.acquire(job.host, job.signal));
        const from = piece.start + piece.received;
        if (from > piece.end) { piece.length = piece.received; return; }
        let res = attempt.res;
        if (!res) {
          res = await nativeFetch(job.url, { ...job.init, method: "GET", headers: withRange(job.headers, from, piece.end), signal: attempt.controller.signal });
          if (res.status === 416) {
            // Past the end of the file: the range asked for more than there is.
            const at = /\/(\d+)\s*$/.exec(res.headers.get("content-range") || "");
            if (at && from >= Number(at[1])) {
              if (res.body) res.body.cancel().catch(() => {});
              piece.length = piece.received; piece.end = piece.start + piece.received - 1;
              if (job.total == null) job.total = Number(at[1]);
              return;
            }
          }
          let verdict = core.validatePiece({ start: from, end: piece.end, length: piece.end - from + 1 }, res.status, res.headers);
          if (!verdict.ok && verdict.reason === "content-range") {
            // The last piece of a range that runs past the end of the file comes back short.
            const got = core.parseContentRange(res.headers.get("content-range"));
            if (got && got.start === from && got.end < piece.end && got.total !== null && got.end === got.total - 1) {
              piece.end = got.end; piece.length = got.end - piece.start + 1;
              verdict = { ok: true, total: got.total };
            }
          }
          if (!verdict.ok) {
            if (res.body) res.body.cancel().catch(() => {});
            // 200, a wrong range or an encoded body will not get better by asking again; 5xx and 429 might.
            if (!/^status-(?:429|5\d\d)$/.test(verdict.reason)) throw fatal(verdict.reason);
            throw new Error(verdict.reason);
          }
          if (verdict.total != null && job.total == null) job.total = verdict.total;
        }
        if (piece.index === 0 && !job.firstHeaders) { job.firstHeaders = res.headers; job.resolveReady(res.headers); }
        attempt.arm();
        const reader = res.body.getReader();
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          attempt.arm();
          if (piece.received + value.byteLength > piece.length) throw fatal("piece-overrun");
          job.sink(piece, value, piece.received);
          piece.received += value.byteLength;
          job.wake();
        }
        if (piece.received !== piece.length) throw new Error("piece-short");
        job.pieceMs += performance.now() - attempt.t0;
        governor.success(job.host);
        return;
      } catch (error) {
        if (job.signal.aborted) throw job.signal.reason;
        lastError = error;
        governor.failure(job.host);
        if (error && error.fatal) throw error;
      } finally {
        if (attempt) attempt.end();
      }
      await sleep(150 * (tries + 1));
    }
    throw lastError || new Error("piece-failed");
  }

  // Sends the job's bytes to the page as a stream, in order. Pieces still downloading when the
  // page reads stay in memory; a page that reads slowly holds the downloads back (maxAhead).
  function jobStream(job) {
    job.sink = (piece, chunk) => { piece.queue.push(chunk); };
    return new ReadableStream({
      async pull(controller) {
        for (;;) {
          if (job.error) throw job.error;
          const piece = job.pieces[job.emitIndex];
          if (!piece) { controller.close(); return; }
          if (piece.queue.length) {
            const chunk = piece.queue.shift();
            piece.emitted += chunk.byteLength;
            controller.enqueue(chunk);
            return;
          }
          if (piece.done) { job.emitIndex += 1; job.pump(); continue; }
          await job.wait();
        }
      },
      cancel(reason) { job.abort(reason); }
    }, { highWaterMark: 0 });
  }

  // For XHR: everything lands in one buffer, pieces in any order. `base` is the file offset of byte 0.
  function jobBuffer(job, base, length, onProgress) {
    const target = new Uint8Array(length);
    let received = 0;
    job.sink = (piece, chunk, at) => {
      target.set(chunk, piece.start - base + at);
      received += chunk.byteLength;
      onProgress(received);
    };
    return async () => {
      await job.completion;
      if (job.error) throw job.error;
      const size = job.pieces.reduce((n, p) => n + p.received, 0);
      return size === length ? target : target.slice(0, size);
    };
  }

  // An explicit range on a host known to be slow per connection, cut into pieces at once.
  function rangeJob(ctx, range) {
    const cut = core.planPieces(range.start, range.end, governor.limit(ctx.host));
    if (cut.length < 2) return null;
    return { job: createJob({ ...ctx, pieces: cut }), status: 206, start: range.start, end: range.end, total: null };
  }

  const AHEAD = Math.max(2, Math.min(24, Math.floor(core.DEFAULTS.maxAheadBytes / core.DEFAULTS.maxPieceBytes)));

  function raceReady(job, ms) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(fatal("ready-timeout")), ms);
      job.ready.then(headers => { clearTimeout(timer); resolve(headers); }, error => { clearTimeout(timer); reject(error); });
    });
  }

  function link(signal, controller) {
    if (!signal) return () => {};
    const abort = () => controller.abort(signal.reason);
    if (signal.aborted) { abort(); return () => {}; }
    signal.addEventListener("abort", abort, { once: true });
    return () => signal.removeEventListener("abort", abort);
  }

  // ---- one connection first, more only when it is slow ----------------------------------------
  // The page's own request goes out at once. Its answer streams to the page while its speed is
  // measured; if the rest would take long at that speed (core shouldSplit), the far part of the
  // body is asked for over extra range connections. The head connection stops where they begin
  // only once every one of them has answered correctly; until then, and if any of them fails,
  // the head simply carries on to the end. Bytes go to the page in order, from whichever
  // connection holds them first. A page that stops reading stops the download soon after, as it
  // would stop its own request.
  async function headTail(info, range) {
    const controller = new AbortController();
    const unlink = link(info.signal, controller);
    const host = info.host;
    let release = null, res;
    try {
      release = await governor.acquire(host, controller.signal);
      res = await nativeFetch(info.request.url, { ...info.init, method: "GET", headers: info.request.headers, signal: controller.signal });
    } catch (error) {
      if (release) release();
      unlink();
      if (info.signal && info.signal.aborted) throw info.signal.reason;
      return null;
    }
    const tBody = performance.now();
    const cl = res.headers.get("content-length");
    const length = cl !== null && /^\d+$/.test(cl) ? Number(cl) : null;
    const plain = res.body && length !== null && !res.headers.get("content-encoding");
    const fits = range ? res.status === 206 && length === range.end - range.start + 1 : res.status === 200;
    if (!plain || !fits || length < stream.DEFAULTS.splitMinBytes * 1.5 || !governor.allowed(host)) {
      // Not something to split: the page gets the server's answer to its own request.
      release();
      if (res.body && length !== null && readahead) measurePassthrough(res, host);
      return res;
    }
    const first = range ? range.start : 0, last = first + length - 1;
    const need = readahead ? readahead.needBps(info.request.url, range) : 0;
    const t0 = performance.now();
    const head = { at: first, stopAt: last + 1, queue: [], done: false, reader: res.body.getReader() };
    const tails = [];
    let emitAt = first, failure = null, decided = false, cut = false, waiter = null, busy = 0;
    const tailController = new AbortController();
    const stopTails = () => tailController.abort(new DOMException("已取消", "AbortError"));
    controller.signal.addEventListener("abort", stopTails, { once: true });
    const wake = () => { const w = waiter; waiter = null; if (w) w(); };
    let held = 0;
    const parked = new Set();
    const unpark = () => { const list = [...parked]; parked.clear(); for (const go of list) go(); };
    const keep = (source, start, bytes) => { source.queue.push({ start, bytes }); held += bytes.byteLength; };
    const drop = source => { const c = source.queue.shift(); held -= c.bytes.byteLength; return c; };
    // Whether the connection reading `at`..`end` has to wait. The one that holds what the page is waiting for never does.
    const full = (at, end) => at <= end && held >= (waiter ? HOLD_WAITING : HOLD_IDLE) && !(waiter && at <= emitAt && emitAt <= end);
    // Resolves when it may read on, with the time it waited. A long wait gives its slot to other requests.
    async function room(at, end, signal, letGo) {
      if (signal.aborted || !full(at, end)) return 0;
      const t = performance.now(), timer = letGo ? setTimeout(letGo, LET_GO_MS) : 0;
      while (!signal.aborted && full(at, end)) await new Promise(resolve => parked.add(resolve));
      clearTimeout(timer);
      return performance.now() - t;
    }
    controller.signal.addEventListener("abort", unpark, { once: true });
    tailController.signal.addEventListener("abort", unpark, { once: true });
    const fail = error => { if (!failure) { failure = error; controller.abort(error); } wake(); };

    function decide() {
      decided = true;
      const ms = performance.now() - tBody, got = head.at - first;
      if (!stream.shouldSplit({ bytes: got, ms, remaining: last + 1 - head.at, needBps: need })) return;
      const n = Math.max(2, governor.limit(host));
      const cutAt = stream.cutPoint(head.at, last + 1, n);
      const pieces = core.planPieces(cutAt, last, n - 1);
      if (!pieces.length) return;
      for (const p of pieces) { const tail = { ...p, received: 0, queue: [], ok: false, done: false }; tails.push(tail); runTail(tail); }
      stats.split = (stats.split || 0) + 1;
    }
    function checkCut() {
      if (cut || !tails.length || !tails.every(t => t.ok)) return;
      cut = true;
      head.stopAt = Math.max(tails[0].start, head.at);
    }
    async function runTail(tail) {
      for (let tries = 0; tries < TRIES; tries += 1) {
        let slot = null, timer = 0;
        const attempt = new AbortController();
        const abort = () => attempt.abort(tailController.signal.reason);
        tailController.signal.addEventListener("abort", abort, { once: true });
        const arm = () => { clearTimeout(timer); timer = setTimeout(() => attempt.abort(new DOMException("下载停滞", "TimeoutError")), STALL_MS); };
        try {
          const from = tail.start + tail.received;
          if (from > tail.end) { tail.done = true; wake(); return; }
          // Room may have run out while it queued for a slot: the slot goes back, or a paused download would keep taking
          // the host's connections one piece after another.
          for (;;) {
            await room(from, tail.end, tailController.signal);
            slot = await governor.acquire(host, attempt.signal);
            if (!full(from, tail.end)) break;
            slot();
            slot = null;
          }
          arm();
          const r = await nativeFetch(info.request.url, { ...info.init, method: "GET", headers: withRange(info.request.headers, from, tail.end), signal: attempt.signal });
          const verdict = core.validatePiece({ start: from, end: tail.end, length: tail.end - from + 1 }, r.status, r.headers);
          if (!verdict.ok) {
            if (r.body) r.body.cancel().catch(() => {});
            throw /^status-(?:429|5\d\d)$/.test(verdict.reason) ? new Error(verdict.reason) : fatal(verdict.reason);
          }
          if (!tail.ok) { tail.ok = true; checkCut(); }
          const reader = r.body.getReader(), t1 = performance.now();
          let got = 0, idle = 0;
          for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            clearTimeout(timer);
            if (tail.received + value.byteLength > tail.length) throw fatal("piece-overrun");
            keep(tail, tail.start + tail.received, value);
            tail.received += value.byteLength; got += value.byteLength;
            wake();
            idle += await room(tail.start + tail.received, tail.end, tailController.signal, slot);
            arm();
          }
          if (tail.received !== tail.length) throw new Error("piece-short");
          const ms = performance.now() - t1 - idle;
          busy += ms;
          if (readahead) readahead.noteTransfer(host, got, ms);
          governor.success(host);
          tail.done = true; wake();
          return;
        } catch (error) {
          if (tailController.signal.aborted) return;
          governor.failure(host);
          if (!cut) { stopTails(); for (const t of tails) t.dead = true; wake(); return; }   // the head still covers it
          if (error && error.fatal) { fail(error); return; }
        } finally {
          clearTimeout(timer);
          tailController.signal.removeEventListener("abort", abort);
          if (slot) slot();
        }
        await sleep(150 * (tries + 1));
      }
      fail(new Error("piece-failed"));
    }
    (async () => {
      let idle = 0;
      try {
        for (;;) {
          if (head.at >= head.stopAt) { head.reader.cancel().catch(() => {}); break; }
          const { done, value } = await head.reader.read();
          if (done) break;
          let v = value;
          if (head.at + v.byteLength > head.stopAt) v = v.subarray(0, head.stopAt - head.at);
          keep(head, head.at, v);
          head.at += v.byteLength;
          if (!decided && (performance.now() - tBody >= MEASURE_MS || head.at - first >= MEASURE_BYTES)) decide();
          wake();
          idle += await room(head.at, head.stopAt - 1, controller.signal, release);
        }
        if (head.at <= last && head.at < head.stopAt) throw new Error("head-short");
        if (readahead) readahead.noteTransfer(host, head.at - first, performance.now() - tBody - idle);
        head.done = true; wake();
      } catch (error) {
        if (!controller.signal.aborted) fail(error);
      } finally { release(); }
    })();
    // Whichever source holds `emitAt` first.
    function take() {
      for (const source of [head, ...tails]) {
        const q = source.queue;
        while (q.length && q[0].start + q[0].bytes.byteLength <= emitAt) drop(source);
        if (q.length && q[0].start <= emitAt) {
          const c = drop(source);
          return c.start === emitAt ? c.bytes : c.bytes.subarray(emitAt - c.start);
        }
      }
      return null;
    }
    const body = new ReadableStream({
      async pull(out) {
        for (;;) {
          if (failure) throw failure;
          if (emitAt > last) {
            out.close(); stopTails(); unlink();
            if (tails.length) stats.done(length, busy + (performance.now() - tBody), performance.now() - t0);
            publishStats();
            return;
          }
          const chunk = take();
          if (chunk) { emitAt += chunk.byteLength; out.enqueue(chunk); unpark(); return; }
          // Still to come from the head, or from a tail connection whose part holds it.
          const headCan = !head.done && head.at <= emitAt && emitAt < head.stopAt;
          const tailCan = tails.some(t => !t.dead && !t.done && t.start <= emitAt && emitAt <= t.end);
          if (!headCan && !tailCan) throw new Error("gap");
          await new Promise(resolve => { waiter = resolve; unpark(); });
        }
      },
      cancel(reason) { controller.abort(reason); stopTails(); unlink(); }
    }, { highWaterMark: 0 });
    const response = new Response(body, { status: res.status, statusText: res.statusText, headers: res.headers });
    Object.defineProperty(response, "url", { value: res.url || info.request.url, configurable: true });
    return response;
  }
  // A response handed over as it is: its speed is still worth knowing.
  function measurePassthrough(res, host) {
    const t = performance.now();
    const cl = Number(res.headers.get("content-length")) || 0;
    if (cl < 256 * 1024 || cl > 32 * 1048576) return;
    // The finished transfer is all that is needed; the clone shares the network read.
    try {
      const copy = res.clone();
      copy.arrayBuffer().then(b => readahead.noteTransfer(host, b.byteLength, performance.now() - t), () => {});
    } catch (_error) { /* body used */ }
  }

  // ---- read-ahead ----------------------------------------------------------------------------
  if (stream && root.__BTR_UNIVERSAL_READAHEAD__) {
    readahead = root.__BTR_UNIVERSAL_READAHEAD__.create({ nativeFetch, governor, core, stream,
      publish(snapshot) { lastAhead = snapshot; emitStats(); } });
  }
  function answerBody(answer) {
    const bytes = answer.bytes;
    if (!(answer.pace > 0) || bytes.byteLength < 128 * 1024) return bytes;
    // Paced: the player measures the network by how fast its answers arrive.
    let at = 0;
    const step = 64 * 1024, t0 = performance.now();
    return new ReadableStream({
      async pull(out) {
        if (at >= bytes.byteLength) { out.close(); return; }
        const due = t0 + (at / answer.pace) * 1000 - performance.now();
        if (due > 4) await sleep(due);
        const next = Math.min(bytes.byteLength, at + step);
        out.enqueue(bytes.slice(at, next));
        at = next;
      }
    }, { highWaterMark: 0 });
  }
  function answerResponse(answer, url) {
    const response = new Response(answerBody(answer), { status: answer.status, statusText: answer.statusText, headers: answer.headers });
    Object.defineProperty(response, "url", { value: url, configurable: true });
    return response;
  }

  // ---- fetch ---------------------------------------------------------------------------------
  function describeFetch(input, init) {
    const isRequest = typeof Request !== "undefined" && input instanceof Request;
    const pick = (key, fallback) => (init && init[key] !== undefined ? init[key] : (isRequest ? input[key] : fallback));
    const url = isRequest ? input.url : absolute(input);
    const headers = new Headers(init && init.headers !== undefined ? init.headers : (isRequest ? input.headers : undefined));
    const request = {
      url, method: String(pick("method", "GET")).toUpperCase(), headers,
      hasBody: Boolean((init && init.body != null) || (isRequest && input.body != null)),
      mode: pick("mode", "cors"), hasIntegrity: Boolean(pick("integrity", "")), pageHost: root.location.hostname
    };
    const piece = { credentials: pick("credentials", "same-origin"), mode: request.mode === "same-origin" ? "same-origin" : "cors" };
    for (const key of ["referrer", "referrerPolicy", "cache", "redirect"]) { const v = pick(key, undefined); if (v !== undefined && v !== "") piece[key] = v; }
    return { request, signal: pick("signal", null), init: piece, host: new URL(url).host };
  }
  function eligible(request) {
    if (request.method !== "GET" || request.hasBody || request.hasIntegrity) return false;
    if (request.mode === "no-cors" || request.mode === "navigate" || request.mode === "websocket") return false;
    return /^https?:/i.test(request.url) && !core.isBilibiliHost(new URL(request.url).hostname);
  }
  function abortable(promise, signal) {
    if (!signal) return promise;
    if (signal.aborted) return Promise.reject(signal.reason);
    return new Promise((resolve, reject) => {
      const onAbort = () => reject(signal.reason);
      signal.addEventListener("abort", onAbort, { once: true });
      promise.then(v => { signal.removeEventListener("abort", onAbort); resolve(v); }, e => { signal.removeEventListener("abort", onAbort); reject(e); });
    });
  }

  // Manifests are read on their way to the page; media answers say how long the file is.
  function observe(promise, url) {
    if (!readahead) return promise;
    return promise.then(res => {
      try {
        readahead.observeResponse(res.url || url, res.status, res.headers);
        if (res.ok && readahead.isManifest(res.url || url, res.headers.get("content-type"))) {
          const length = Number(res.headers.get("content-length"));
          if (!(length > 8 * 1048576)) return res.clone().text().then(text => { readahead.observeManifest(res.url || url, text); return res; }, () => res);
        }
      } catch (_error) { /* leave it */ }
      return res;
    });
  }

  async function accelerate(info, decision) {
    const host = info.host;
    if (!governor.allowed(host)) return null;
    const rate = readahead ? readahead.hostRate(host) : 0;
    if (decision.action === "range") {
      const length = decision.range.length;
      // Known speed: one connection that finishes this soon, or is fast, is left alone.
      if (rate && (rate >= stream.DEFAULTS.fastBps || length / rate * 1000 <= stream.DEFAULTS.splitAfterMs)) return null;
      if (rate) return splitRange(info, decision.range);
      return headTail(info, { start: decision.range.start, end: decision.range.end });
    }
    if (rate && rate >= stream.DEFAULTS.fastBps) return null;
    return headTail(info, null);
  }

  async function splitRange(info, range) {
    const controller = new AbortController();
    const unlink = link(info.signal, controller);
    const headers = new Headers(info.request.headers);
    headers.delete("range");
    const ctx = { url: info.request.url, headers, init: info.init, host: info.host, signal: controller.signal, controller, maxAhead: AHEAD };
    try {
      const plan = rangeJob(ctx, range);
      if (!plan) { unlink(); return null; }
      const { job } = plan;
      const body = jobStream(job);
      job.start();
      const source = await raceReady(job, READY_MS);
      const total = job.total;
      const end = total != null ? Math.min(plan.end, total - 1) : plan.end;
      const out = core.synthesizeHeaders(source, { status: 206, start: plan.start, end, total });
      job.finished.then(unlink, unlink);
      const response = new Response(body, { status: 206, statusText: "Partial Content", headers: out });
      Object.defineProperty(response, "url", { value: info.request.url, configurable: true });
      return response;
    } catch (error) {
      controller.abort(error);
      unlink();
      if (info.signal && info.signal.aborted) throw info.signal.reason;
      if (error && error.fatal) governor.disable(info.host, 600000);
      stats.fallback();
      publishStats();
      return null;
    }
  }

  function proceed(input, init, info) {
    let decision;
    try { decision = core.classify(info.request); } catch (_error) { decision = { action: "skip" }; }
    if (decision.action === "skip") return observe(nativeFetch(input, init), info.request.url);
    return accelerate(info, decision).then(response => {
      if (!response) return observe(nativeFetch(input, init), info.request.url);
      if (readahead) readahead.observeResponse(response.url || info.request.url, response.status, response.headers);
      return response;
    }, error => {
      if (info.signal && info.signal.aborted) throw error;
      return observe(nativeFetch(input, init), info.request.url);
    });
  }

  const interceptedFetch = function fetch(input, init) {
    if (!state.enabled) return nativeFetch(input, init);
    let info;
    try {
      info = describeFetch(input, init);
      if (!eligible(info.request)) return nativeFetch(input, init);
    } catch (_error) { return nativeFetch(input, init); }
    let pending = null;
    try { pending = readahead && readahead.request({ url: info.request.url, method: "GET", headers: info.request.headers, template: info.init }); } catch (_error) { pending = null; }
    if (!pending) return proceed(input, init, info);
    return abortable(pending, info.signal).then(answer => (answer ? answerResponse(answer, info.request.url) : proceed(input, init, info)),
      error => { if (info.signal && info.signal.aborted) throw error; return proceed(input, init, info); });
  };

  // ---- XMLHttpRequest ------------------------------------------------------------------------
  // Same object, same events and prototype. Only an eligible request (async, arraybuffer or
  // blob, no credentials in open()) gets a synthetic answer, and open() restores the native
  // accessors before the object is reused. A request the engine cannot take is sent natively,
  // before anything was shown to the page. Native requests are watched for manifests and
  // for the speed of their connection.
  const requests = new WeakMap();
  const watched = new WeakSet();
  const fields = ["readyState", "status", "statusText", "response", "responseText", "responseURL"];
  function emit(xhr, type, progress) { xhr.dispatchEvent(progress ? new ProgressEvent(type, progress) : new Event(type)); }
  function restore(xhr, entry) {
    if (!entry || !entry.synthetic) return;
    for (const key of fields) {
      const descriptor = entry.descriptors[key];
      if (descriptor) Object.defineProperty(xhr, key, descriptor); else delete xhr[key];
    }
    entry.synthetic = false;
  }
  const isCurrent = (xhr, entry) => requests.get(xhr) === entry && entry.sending;
  function begin(xhr, entry) {
    if (entry.started) return;
    entry.started = true;
    emit(xhr, "loadstart", { lengthComputable: false, loaded: 0, total: 0 });
  }
  function finish(xhr, entry, type) {
    if (!isCurrent(xhr, entry)) return;
    clearTimeout(entry.timer);
    begin(xhr, entry);
    if (!isCurrent(xhr, entry)) return;
    entry.sending = false;
    entry.state = 4;
    emit(xhr, "readystatechange");
    if (requests.get(xhr) !== entry || entry.state !== 4) return;
    const size = entry.size || 0;
    const progress = { lengthComputable: type === "load", loaded: type === "load" ? size : 0, total: type === "load" ? size : 0 };
    emit(xhr, type, progress);
    if (requests.get(xhr) === entry) emit(xhr, "loadend", progress);
  }
  function clearAnswer(entry) {
    entry.status = 0; entry.statusText = ""; entry.responseUrl = ""; entry.body = null; entry.size = 0; entry.responseHeaders = new Headers();
  }
  // A native request that finished: a manifest is read, a long transfer timed.
  function watchNative(xhr) {
    if (watched.has(xhr)) return;
    watched.add(xhr);
    xhr.addEventListener("readystatechange", () => {
      const entry = requests.get(xhr);
      if (!readahead || !entry || entry.synthetic || xhr.readyState !== 4 || !state.enabled) return;
      try {
        const url = xhr.responseURL || entry.url;
        const headers = new Headers();
        for (const name of ["content-type", "content-range", "content-length"]) { const v = nativeGetHeader.call(xhr, name); if (v !== null) headers.set(name, v); }
        readahead.observeResponse(url, xhr.status, headers);
        if (xhr.status >= 200 && xhr.status < 300 && readahead.isManifest(url, headers.get("content-type"))) {
          const type = xhr.responseType;
          const text = type === "" || type === "text" ? xhr.responseText
            : type === "arraybuffer" && xhr.response ? new TextDecoder().decode(xhr.response)
            : type === "document" && xhr.response ? new XMLSerializer().serializeToString(xhr.response) : "";
          if (text) readahead.observeManifest(url, text);
        }
        const size = Number(headers.get("content-length")) || 0;
        if (entry.sentAt && size >= 256 * 1024) readahead.noteTransfer(new URL(url).host, size, performance.now() - entry.sentAt);
      } catch (_error) { /* a response we cannot read */ }
    });
  }

  proto.open = function open(method, url, async = true, ...rest) {
    const previous = requests.get(this);
    requests.delete(this);
    if (previous) {
      previous.sending = false;
      clearTimeout(previous.timer);
      if (previous.controller) previous.controller.abort();
      restore(this, previous);
    }
    const result = nativeOpen.call(this, method, url, async, ...rest);
    try {
      requests.set(this, { method: String(method).toUpperCase(), url: absolute(url),
        async: async !== false, headers: new Headers(), authenticated: rest.some(value => value != null), sending: false, synthetic: false });
      // Before the page's own handlers, which it sets after open(): the manifest is read first.
      if (state.enabled && readahead) watchNative(this);
    } catch (_error) { /* an address the URL parser rejects stays native */ }
    return result;
  };
  proto.setRequestHeader = function setRequestHeader(name, value) {
    const entry = requests.get(this);
    if (entry && entry.synthetic) throw new DOMException("Call open() before sending again", "InvalidStateError");
    const result = nativeSetHeader.call(this, name, value);
    if (entry) entry.headers.append(name, value);
    return result;
  };
  proto.getResponseHeader = function getResponseHeader(name) {
    const entry = requests.get(this);
    return entry && entry.synthetic ? (entry.state >= 2 ? entry.responseHeaders.get(name) : null) : nativeGetHeader.call(this, name);
  };
  proto.getAllResponseHeaders = function getAllResponseHeaders() {
    const entry = requests.get(this);
    return entry && entry.synthetic ? (entry.state >= 2 ? [...entry.responseHeaders].map(([k, v]) => `${k}: ${v}\r\n`).join("") : "") : nativeGetHeaders.call(this);
  };
  proto.abort = function abort() {
    const entry = requests.get(this);
    if (!entry || !entry.synthetic) return nativeAbort.call(this);
    clearAnswer(entry);
    if (entry.sending) {
      entry.controller.abort();
      finish(this, entry, "abort");
    }
    if (requests.get(this) === entry && !entry.sending) entry.state = 0;
  };

  // What the engine can do for this request: an answer from memory (`pending`), a split
  // range (`decision`), or nothing (null).
  function xhrCandidate(xhr, entry, body) {
    if (!state.enabled || !entry || !entry.async || entry.authenticated || body != null || entry.method !== "GET") return null;
    const binary = xhr.responseType === "arraybuffer" || xhr.responseType === "blob";
    try {
      const host = new URL(entry.url).host;
      if (!/^https?:/i.test(entry.url) || core.isBilibiliHost(new URL(entry.url).hostname)) return null;
      const template = { credentials: xhr.withCredentials ? "include" : "same-origin", mode: "cors" };
      const pending = readahead ? readahead.request({ url: entry.url, method: "GET", headers: entry.headers, template }) : null;
      if (pending && binary) return { pending, host };
      if (!binary) return null;
      const decision = core.classify({ url: entry.url, method: entry.method, headers: entry.headers, hasBody: false, mode: "cors", pageHost: root.location.hostname });
      if (decision.action !== "range" || !governor.allowed(host)) return null;
      // Only a range on a connection known to be slow is split; the rest goes out as it is.
      const rate = readahead ? readahead.hostRate(host) : 0;
      if (!rate || rate >= stream.DEFAULTS.fastBps || decision.range.length / rate * 1000 <= stream.DEFAULTS.splitAfterMs) return null;
      return { decision, host };
    } catch (_error) { return null; }
  }

  proto.send = function send(body) {
    const entry = requests.get(this);
    if (entry && entry.synthetic) throw new DOMException("Call open() before sending again", "InvalidStateError");
    if (this.readyState !== 1) return nativeSend.call(this, body);
    const candidate = xhrCandidate(this, entry, body);
    if (!candidate) { if (entry) entry.sentAt = performance.now(); return nativeSend.call(this, body); }
    const xhr = this;
    entry.sending = true; entry.synthetic = true; entry.state = 1; entry.started = false;
    clearAnswer(entry);
    entry.controller = new AbortController();
    entry.descriptors = Object.fromEntries(fields.map(key => [key, Object.getOwnPropertyDescriptor(xhr, key)]));
    const type = xhr.responseType;
    Object.defineProperties(xhr, {
      readyState: { configurable: true, get: () => entry.state },
      status: { configurable: true, get: () => entry.status },
      statusText: { configurable: true, get: () => entry.statusText },
      response: { configurable: true, get: () => entry.state === 4 ? entry.body : null },
      responseText: { configurable: true, get() { throw new DOMException("The value is only accessible if the object's 'responseType' is '' or 'text'", "InvalidStateError"); } },
      responseURL: { configurable: true, get: () => entry.responseUrl }
    });
    if (xhr.timeout > 0) entry.timer = setTimeout(() => {
      if (!isCurrent(xhr, entry)) return;
      entry.controller.abort();
      clearAnswer(entry);
      finish(xhr, entry, "timeout");
    }, xhr.timeout);
    const fallBack = counted => {
      if (!isCurrent(xhr, entry) || entry.started) return;
      clearTimeout(entry.timer);
      entry.sending = false;
      restore(xhr, entry);
      if (counted !== false) { stats.fallback(); publishStats(); }
      entry.sentAt = performance.now();
      nativeSend.call(xhr, body);
    };
    const answer = (status, statusText, headers) => {
      begin(xhr, entry);
      if (!isCurrent(xhr, entry)) return false;
      entry.status = status; entry.statusText = statusText; entry.responseUrl = entry.url;
      entry.responseHeaders = headers; entry.state = 2;
      emit(xhr, "readystatechange");
      return isCurrent(xhr, entry);
    };
    let lastProgress = 0;
    const progress = (loaded, total) => {
      if (!isCurrent(xhr, entry) || !entry.started) return;
      const now = performance.now();
      if (now - lastProgress < 40 && loaded !== total) return;
      lastProgress = now;
      entry.state = 3; emit(xhr, "readystatechange");
      if (isCurrent(xhr, entry)) emit(xhr, "progress", { lengthComputable: total > 0, loaded, total: total || 0 });
    };
    const deliver = (bytes, contentType) => {
      if (!isCurrent(xhr, entry)) return;
      entry.size = bytes.byteLength;
      entry.body = type === "blob" ? new Blob([bytes], { type: contentType || "" })
        : (bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength ? bytes.buffer : bytes.slice().buffer);
      finish(xhr, entry, "load");
    };

    if (candidate.pending) {
      candidate.pending.then(async result => {
        if (!isCurrent(xhr, entry)) return;
        if (!result) return fallBack(false);
        const headers = new Headers(result.headers);
        if (!answer(result.status, result.statusText, headers)) return;
        const size = result.bytes.byteLength;
        if (result.pace > 0 && size >= 128 * 1024) {
          // Paced like the network it came from, so the player's bandwidth estimate holds.
          const t0 = performance.now();
          for (let at = 0; at < size;) {
            at = Math.min(size, at + 64 * 1024);
            const due = t0 + (at / result.pace) * 1000 - performance.now();
            if (due > 4) await sleep(due);
            if (!isCurrent(xhr, entry)) return;
            progress(at, size);
          }
        } else progress(size, size);
        deliver(result.bytes, headers.get("content-type"));
      }, () => fallBack(false));
      return undefined;
    }

    const headers = new Headers(entry.headers); headers.delete("range");
    const ctx = { url: entry.url, headers, init: { credentials: xhr.withCredentials ? "include" : "same-origin", mode: "cors" },
      host: candidate.host, controller: new AbortController(), maxAhead: Infinity };
    ctx.signal = ctx.controller.signal;
    const stop = link(entry.controller.signal, ctx.controller);
    (async () => {
      const plan = rangeJob(ctx, candidate.decision.range);
      if (!plan) return fallBack();
      const { job } = plan;
      const length = plan.end - plan.start + 1;
      const collect = jobBuffer(job, plan.start, length, loaded => progress(loaded, length));
      job.start();
      let source;
      try { source = await raceReady(job, READY_MS); } catch (error) {
        job.abort(error);
        if (error && error.fatal) governor.disable(candidate.host, 600000);
        throw error;
      }
      const total = job.total;
      const end = total != null ? Math.min(plan.end, total - 1) : plan.end;
      const out = new Headers(core.synthesizeHeaders(source, { status: 206, start: plan.start, end, total }));
      if (!answer(206, "Partial Content", out)) return job.abort();
      deliver(await collect(), out.get("content-type"));
    })().catch(() => {
      if (!isCurrent(xhr, entry)) return;
      if (!entry.started) return fallBack();
      clearAnswer(entry);
      finish(xhr, entry, "error");
    }).finally(stop);
  };

  root.fetch = interceptedFetch;
})(globalThis);
