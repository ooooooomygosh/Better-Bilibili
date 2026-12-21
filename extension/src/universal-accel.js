(function installUniversalAccel(root) {
  "use strict";

  // 通用视频加速: parallel byte-range downloading for the media requests of any page that
  // plays video. Runs in the page (MAIN world) of the sites the viewer switched it on for.
  // Only requests that are clearly media payload are taken over (universal-core.js decides);
  // the page's player keeps its own buffer, decoder and logic and sees an ordinary answer.
  // Anything that goes wrong before the page has seen a byte is answered by the original
  // request, untouched. Bilibili pages are never touched: the existing kernel owns them.
  const core = root.__BTR_UNIVERSAL_CORE__;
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
  const state = { enabled: true, threads: 0 };
  const governor = core.createGovernor(core.governorSettings(0));
  const stats = core.createStats();

  // ---- settings and statistics, through the isolated bridge (universal-bridge.js) ----------
  const doc = root.document;
  let statsTimer = 0;
  function publishStats() {
    if (statsTimer || !doc) return;
    statsTimer = setTimeout(() => {
      statsTimer = 0;
      try { doc.dispatchEvent(new CustomEvent("__btr_ua_stats", { detail: JSON.stringify(stats.snapshot()) })); } catch (_error) { /* page gone */ }
    }, 1000);
  }
  if (doc) {
    doc.addEventListener("__btr_ua_config", event => {
      try {
        const next = JSON.parse(String(event.detail));
        state.enabled = next.enabled !== false;
        state.threads = core.normalizeThreads(next.threads);
        governor.configure(core.governorSettings(state.threads));
      } catch (_error) { /* keep the current settings */ }
    });
    doc.addEventListener("__btr_ua_ping", publishStats);
  }

  // ---- the download engine ------------------------------------------------------------------
  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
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

  // The first answer of a request that named no range: the head of the file, fetched as a
  // range. Returns a job (the rest follows in pieces), the server's own response (it ignores
  // Range), or null (ask again natively).
  async function probe(ctx) {
    const length = core.DEFAULTS.probeBytes;
    const release = await governor.acquire(ctx.host, ctx.signal);
    const attempt = startAttempt({ signal: ctx.signal }, release);
    let res;
    try {
      res = await nativeFetch(ctx.url, { ...ctx.init, method: "GET", headers: withRange(ctx.headers, 0, length - 1), signal: attempt.controller.signal });
    } catch (error) { attempt.end(); throw error; }
    const outcome = core.probeOutcome(length, res.status, res.headers);
    if (outcome.kind === "whole") { attempt.end(); return { whole: res }; }
    if (outcome.kind === "fail") {
      if (res.body) res.body.cancel().catch(() => {});
      attempt.end();
      if (outcome.reason === "content-range" || outcome.reason === "probe-length") governor.disable(ctx.host, 1800000);
      return null;
    }
    attempt.arm();
    attempt.res = res;
    const head = outcome.head;
    const pieces = [{ index: 0, start: 0, end: head - 1, length: head, pre: attempt }];
    if (outcome.total > head) {
      for (const piece of core.planPieces(head, outcome.total - 1, governor.limit(ctx.host))) pieces.push({ ...piece, index: pieces.length });
    }
    return { job: createJob({ ...ctx, pieces, total: outcome.total }), status: 200, start: 0, end: outcome.total - 1, total: outcome.total };
  }

  // An explicit range, cut into pieces.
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

  // ---- fetch ---------------------------------------------------------------------------------
  function describeFetch(input, init) {
    const isRequest = typeof Request !== "undefined" && input instanceof Request;
    const pick = (key, fallback) => (init && init[key] !== undefined ? init[key] : (isRequest ? input[key] : fallback));
    const url = isRequest ? input.url : new URL(String(input), root.location.href).href;
    const headers = new Headers(init && init.headers !== undefined ? init.headers : (isRequest ? input.headers : undefined));
    const request = {
      url, method: String(pick("method", "GET")).toUpperCase(), headers,
      hasBody: Boolean((init && init.body != null) || (isRequest && input.body != null)),
      mode: pick("mode", "cors"), hasIntegrity: Boolean(pick("integrity", "")), pageHost: root.location.hostname
    };
    const piece = { credentials: pick("credentials", "same-origin"), mode: request.mode };
    for (const key of ["referrer", "referrerPolicy", "cache", "redirect"]) { const v = pick(key, undefined); if (v !== undefined && v !== "") piece[key] = v; }
    return { request, signal: pick("signal", null), init: piece, host: new URL(url).host };
  }

  async function accelerateFetch(info, decision) {
    const controller = new AbortController();
    const unlink = link(info.signal, controller);
    const headers = new Headers(info.request.headers);
    headers.delete("range");
    const ctx = { url: info.request.url, headers, init: info.init, host: info.host, signal: controller.signal, controller, maxAhead: AHEAD };
    try {
      const plan = decision.action === "range" ? rangeJob(ctx, decision.range) : await probe(ctx);
      if (!plan) { unlink(); return null; }
      if (plan.whole) { unlink(); return plan.whole; }
      const { job } = plan;
      const body = jobStream(job);
      job.start();
      const source = await raceReady(job, READY_MS);
      const total = plan.total != null ? plan.total : job.total;
      const end = plan.status === 206 && total != null ? Math.min(plan.end, total - 1) : plan.end;
      const out = core.synthesizeHeaders(source, { status: plan.status, start: plan.start, end, total });
      job.finished.then(unlink, unlink);
      const response = new Response(body, plan.status === 206
        ? { status: 206, statusText: "Partial Content", headers: out } : { status: 200, headers: out });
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

  const interceptedFetch = function fetch(input, init) {
    if (!state.enabled) return nativeFetch(input, init);
    let info, decision;
    try {
      info = describeFetch(input, init);
      decision = core.classify(info.request);
      if (decision.action === "skip" || !governor.allowed(info.host)) return nativeFetch(input, init);
    } catch (_error) { return nativeFetch(input, init); }
    return accelerateFetch(info, decision).then(response => response || nativeFetch(input, init));
  };

  // ---- XMLHttpRequest ------------------------------------------------------------------------
  // Same object, same events and prototype. Only an eligible request (async, arraybuffer or
  // blob, no credentials in open()) gets a synthetic answer, and open() restores the native
  // accessors before the object is reused. A request the engine cannot take is sent natively,
  // before anything was shown to the page.
  const requests = new WeakMap();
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
      requests.set(this, { method: String(method).toUpperCase(), url: new URL(String(url), root.location.href).href,
        async: async !== false, headers: new Headers(), authenticated: rest.some(value => value != null), sending: false, synthetic: false });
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

  function xhrCandidate(xhr, entry, body) {
    if (!state.enabled || !entry || !entry.async || entry.authenticated || body != null) return null;
    if (xhr.responseType !== "arraybuffer" && xhr.responseType !== "blob") return null;
    try {
      const request = { url: entry.url, method: entry.method, headers: entry.headers, hasBody: false, mode: "cors", pageHost: root.location.hostname };
      const decision = core.classify(request);
      const host = new URL(entry.url).host;
      return decision.action === "skip" || !governor.allowed(host) ? null : { decision, host };
    } catch (_error) { return null; }
  }

  proto.send = function send(body) {
    const entry = requests.get(this);
    if (entry && entry.synthetic) throw new DOMException("Call open() before sending again", "InvalidStateError");
    if (this.readyState !== 1) return nativeSend.call(this, body);
    const candidate = xhrCandidate(this, entry, body);
    if (!candidate) return nativeSend.call(this, body);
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
    const fallBack = () => {
      if (!isCurrent(xhr, entry) || entry.started) return;
      clearTimeout(entry.timer);
      entry.sending = false;
      restore(xhr, entry);
      stats.fallback(); publishStats();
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

    const headers = new Headers(entry.headers); headers.delete("range");
    const ctx = { url: entry.url, headers, init: { credentials: xhr.withCredentials ? "include" : "same-origin", mode: "cors" },
      host: candidate.host, controller: new AbortController(), maxAhead: Infinity };
    ctx.signal = ctx.controller.signal;
    const stop = link(entry.controller.signal, ctx.controller);
    (async () => {
      const plan = candidate.decision.action === "range" ? rangeJob(ctx, candidate.decision.range) : await probe(ctx);
      if (!plan) return fallBack();
      if (plan.whole) {
        const res = plan.whole;
        const length = Number(res.headers.get("content-length")) || 0;
        if (!answer(res.status, res.statusText, res.headers)) return;
        const reader = res.body.getReader(), parts = [];
        let loaded = 0;
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          parts.push(value); loaded += value.byteLength; progress(loaded, length);
        }
        const all = new Uint8Array(loaded);
        let at = 0;
        for (const part of parts) { all.set(part, at); at += part.byteLength; }
        return deliver(all, res.headers.get("content-type"));
      }
      const { job } = plan;
      const length = plan.status === 206 ? plan.end - plan.start + 1 : plan.total;
      const collect = jobBuffer(job, plan.start, length, loaded => progress(loaded, length));
      job.start();
      let source;
      try { source = await raceReady(job, READY_MS); } catch (error) {
        job.abort(error);
        if (error && error.fatal) governor.disable(candidate.host, 600000);
        throw error;
      }
      const total = plan.total != null ? plan.total : job.total;
      const end = plan.status === 206 && total != null ? Math.min(plan.end, total - 1) : plan.end;
      const out = new Headers(core.synthesizeHeaders(source, { status: plan.status, start: plan.start, end, total }));
      if (!answer(plan.status, plan.status === 206 ? "Partial Content" : "OK", out)) return job.abort();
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
