(function installIdmDownloader(root) {
  "use strict";

  const core = root.__BILI_RANGE_CORE__;
  if (!core) return;

  const PIECE_ROUNDS = 3;
  const PIECE_RETRY_WINDOW_MS = 25000;
  // The pause before a piece's next round of addresses: half a second, doubling, at most two.
  const roundPause = (round) => Math.min(2000, 500 * (2 ** (round - 1)));
  // Below this a resumed request saves less than its own round trip costs.
  const RESUME_MIN_BYTES = 32 * 1024;
  // Hedging a piece with a playback deadline (see hedgeDue): a first copy projected to finish
  // this long before the deadline gets no copy yet; one receiving at least HEDGE_PACE of the
  // usual connection speed is on pace; a copy's node measured HEDGE_FASTER times faster than the
  // first copy is receiving is worth a copy anyway.
  const HEDGE_SLACK_MS = 1500;
  const HEDGE_PACE = 0.6;
  const HEDGE_FASTER = 1.5;
  // Queue classes, served in this order: the startup probe and init/index, then startup
  // pieces, then everything else. A class never waits behind a lower one.
  const QUEUE_CRITICAL = 0, QUEUE_STARTUP = 1, QUEUE_ORDINARY = 2;
  // Priority an ordinary request with a playback deadline gains per millisecond of waiting:
  // 20 (a hedge copy's boost) in 0.9 s.
  const QUEUE_AGING_PER_MS = 20 / 900;
  // A shorter transfer is mostly round trip. The tail of a resumed piece can be a few KiB,
  // and counting it would mark down the very node that came to the rescue.
  const SPEED_SAMPLE_MIN_BYTES = 48 * 1024;
  // Steady state in 自动线程数: at most this many connections to one node and in all (four nodes
  // at most, cdn-resolver.js RANGE_MAX_HOSTS). Dozens of connections to one mirror did not
  // download faster than four, they only competed with the page's own requests and looked like
  // a storm to the node. A thread count picked by hand is the viewer's and is kept.
  const PER_HOST_CONNECTIONS = 4;
  const AUTO_MAX_CONNECTIONS = 16;
  // The first request of a track races its addresses this far apart (ms); the next three only
  // start when none of the first has answered by STARTUP_WIDEN_MS.
  const STARTUP_STAGGER_MS = Object.freeze([0, 80, 200]);
  const STARTUP_WIDEN_MS = 1000;

  function abortError(reason) {
    if (reason instanceof Error || reason instanceof DOMException) return reason;
    return new DOMException("播放器任务已取消", "AbortError");
  }

  // Back/forward cache (B1). A page kept in the cache must not go on downloading: Chrome evicts it once the bytes
  // still arriving for it pass its buffer limit (NetworkExceedsBufferLimit), and the next Forward then loads the video
  // page afresh. On pagehide(persisted) every transfer in flight is cut and none starts until pageshow(persisted); then
  // each one asks the same node only for the bytes it was still missing. A cut is not a failure: no node is marked
  // down and no retry round is used up. One gate for every downloader on the page (player, compat transport, warm
  // start), since the page goes into the cache as a whole.
  const parking = (() => {
    const live = new Set();     // controllers of the transfers in flight
    const cut = new WeakSet();  // the ones a park cut (not a cancel, not a timeout)
    let parked = false;
    let waiting = [];
    let parkedAt = 0, parkedMs = 0;  // when the current park began; the time spent in the cache before it
    // performance.now() less the time spent in the cache: what a timeout or retry window should count.
    const clock = () => performance.now() - parkedMs - (parked ? performance.now() - parkedAt : 0);
    // setTimeout in shown time. A frozen page's overdue timers all fire as it comes back, whichever of them and
    // pageshow runs first; this one then waits out what is left of its delay.
    function timeout(fn, ms) {
      let timer = 0;
      const due = clock() + ms;
      const check = () => {
        const left = due - clock();
        if (left > 1) timer = setTimeout(check, left);
        else fn();
      };
      timer = setTimeout(check, ms);
      return () => clearTimeout(timer);
    }
    function park() {
      if (parked) return;
      parked = true;
      parkedAt = performance.now();
      for (const controller of live) {
        cut.add(controller);
        controller.abort(new DOMException("页面进入往返缓存，下载暂停", "AbortError"));
      }
    }
    function resume() {
      if (!parked) return;
      parkedMs += performance.now() - parkedAt;
      parked = false;
      const list = waiting;
      waiting = [];
      for (const go of list) go();
    }
    // Resolves at once on a page that is shown, else at pageshow; rejects when `signal` aborts first.
    function wait(signal) {
      if (!parked) return Promise.resolve();
      return new Promise((resolve, reject) => {
        if (signal?.aborted) { reject(abortError(signal.reason)); return; }
        const go = () => { signal?.removeEventListener("abort", stop); resolve(); };
        const stop = () => { waiting = waiting.filter((item) => item !== go); reject(abortError(signal.reason)); };
        signal?.addEventListener("abort", stop, { once: true });
        waiting.push(go);
      });
    }
    if (typeof root.addEventListener === "function") {
      root.addEventListener("pagehide", (event) => { if (event.persisted) park(); });
      root.addEventListener("pageshow", (event) => { if (event.persisted) resume(); });
    }
    return Object.freeze({
      get parked() { return parked; },
      track(controller) { live.add(controller); return () => live.delete(controller); },
      wasCut: (controller) => cut.has(controller),
      wait, park, resume, clock, timeout
    });
  })();

  class Semaphore {
    constructor(limit) {
      this.limit = limit;
      this.active = 0;
      this.queue = [];
      this.sequence = 0;
      // Connections per node: a request waits while its node has hostCap of them open.
      this.hostCap = Infinity;
      this.hostActive = new Map();
    }

    // The cap per node grows when fewer nodes are wanted than the limit could fill: with one
    // node (a single custom server, a file only Bilibili's relay serves) it may use every
    // connection, with two half of them. The cap is there to spread a range over nodes, not
    // to leave connections idle when there is nowhere else to spread it; a fixed 4 kept such a
    // setup at 4 connections in all, stalls included.
    hostLimit() {
      if (!Number.isFinite(this.hostCap)) return Infinity;
      const hosts = new Set(this.hostActive.keys());
      for (const item of this.queue) if (item.host && !item.signal?.aborted) hosts.add(item.host);
      return Math.max(this.hostCap, Math.ceil(this.limit / Math.max(1, hosts.size)));
    }

    hostFree(entry, cap = this.hostLimit()) {
      return !entry.host || (this.hostActive.get(entry.host) || 0) < cap;
    }

    setLimit(limit) {
      this.limit = Math.max(1, Math.min(512, Math.trunc(limit) || 1));
      this.drain();
    }

    drain() {
      try { this.drainQueue(); } finally { this.onChange?.(this.active, this.limit, this.queue.length); }
    }

    drainQueue() {
      while (this.active < this.limit && this.queue.length) {
        const now = performance.now();
        const urgency = entry => {
          // Read again at every pass: the player's deadline moves with the playhead and the
          // playback rate, and a queued piece may have become due while it waited.
          const deadlineAt = entry.deadline ? entry.deadline() : entry.deadlineAt;
          if (!Number.isFinite(deadlineAt)) return 0;
          const remaining = deadlineAt - now;
          if (remaining <= 0) return 12;
          if (remaining <= 750) return 9;
          if (remaining <= 2000) return 6;
          return 0;
        };
        // A bounded, recomputed boost prevents overdue primaries from sitting behind
        // prefetch work without turning the queue back into strict deadline ordering. A
        // request with a deadline also gains priority while it waits, so a piece queued long
        // ago is not passed over again and again by newer ones of a slightly higher priority;
        // requests without one (compatibility mode, the desktop client) keep the fixed order.
        // Sorting inside the class keeps the startup probe, init and index, and then the
        // startup pieces, ahead of ordinary media whatever the boosts add up to.
        const rank = entry => entry.priority + urgency(entry)
          + (entry.ages ? (now - entry.queuedAt) * QUEUE_AGING_PER_MS : 0);
        this.queue.sort((a, b) => a.queueClass - b.queueClass || rank(b) - rank(a)
          || a.sequence - b.sequence);
        // The most urgent request whose node still has a free connection.
        const cap = this.hostLimit();
        const at = this.queue.findIndex((item) => item.signal?.aborted || this.hostFree(item, cap));
        if (at < 0) return;
        const entry = this.queue.splice(at, 1)[0];
        entry.signal?.removeEventListener("abort", entry.cancel);
        if (entry.signal?.aborted) {
          entry.reject(abortError(entry.signal.reason));
          continue;
        }
        this.active += 1;
        if (entry.host) this.hostActive.set(entry.host, (this.hostActive.get(entry.host) || 0) + 1);
        entry.resolve(() => {
          if (entry.released) return;
          entry.released = true;
          this.active = Math.max(0, this.active - 1);
          if (entry.host) {
            const open = (this.hostActive.get(entry.host) || 1) - 1;
            if (open > 0) this.hostActive.set(entry.host, open); else this.hostActive.delete(entry.host);
          }
          this.drain();
        });
      }
    }

    // deadline: a function giving the clock time playback needs this request, or null; the
    // fixed deadlineAt is what callers without one pass.
    // host: the node the request goes to, for the per-node cap ("" for none).
    acquire(signal, priority = 0, deadlineAt = Infinity, queueClass = QUEUE_CRITICAL, ages = false, deadline = null, host = "") {
      if (signal?.aborted) return Promise.reject(abortError(signal.reason));
      return new Promise((resolve, reject) => {
        const entry = {
          reject,
          resolve,
          signal,
          host: String(host || ""),
          released: false,
          priority: Number(priority) || 0,
          deadlineAt: Number.isFinite(deadlineAt) ? deadlineAt : Infinity,
          deadline,
          queueClass,
          ages,
          queuedAt: performance.now(),
          sequence: this.sequence++
        };
        entry.cancel = () => {
          const index = this.queue.indexOf(entry);
          if (index < 0) return;
          this.queue.splice(index, 1);
          signal.removeEventListener("abort", entry.cancel);
          reject(abortError(signal.reason));
        };
        signal?.addEventListener("abort", entry.cancel, { once: true });
        this.queue.push(entry);
        this.drain();
      });
    }
  }

  // 自动线程数. One controller for the whole page: the thread count starts at 8 and climbs a
  // ladder towards 64 on every sign that the download is not keeping up with playback
  // (the player stalls; a low buffer stops growing while bytes keep arriving; a
  // connection waits too long for its first byte while every slot is busy). Every step up
  // is a trial: ten seconds later the bytes per second must have grown, otherwise the
  // step is taken back to where it started and that level rests for a while — more
  // connections that bring nothing only add risk. A server refusing the load (412, 429)
  // steps it back too, and nothing climbs past a refused level until it has rested. The
  // level is kept across videos on the same page; a new page starts at 8 again.
  const AUTO_LADDER = Object.freeze([8, 12, 16, 24, 32, 48, 64]);
  const AUTO_STARTUP_LEVEL = 2;
  const AUTO_STARTUP_COMFORT_SECONDS = 15;
  const AUTO_STARTUP_MAX_MS = 30000;
  const AUTO_STEP_COOLDOWN_MS = 2500;
  const AUTO_TRIAL_MS = 10000;
  const AUTO_WINDOW_MS = 5000;
  const AUTO_BUCKET_MS = 250;
  const AUTO_REST_MS = 90000;
  const AUTO_PUSHBACK_REST_MS = 180000;
  const AUTO_LOW_BUFFER_SECONDS = 6;
  const AUTO_PRESSURE_MS = 1000;
  const AUTO_ACTIVITY_MS = 1500;

  // initialThreads: the count the last page ended with, when recent (the scoreboard keeps it,
  // cdn-resolver.js); a new page used to start at 8 again and climb the ladder anew.
  // maxThreads: the most connections that can really run. The ladder stops there: a level
  // above it changes nothing on the wire, judgeTrial cannot take it back (the connections never
  // look saturated), and it would be reported, and saved for the next page, as if it ran.
  function createAutoConcurrency({ now = () => performance.now(), initialThreads = 0, maxThreads = Infinity } = {}) {
    const listeners = new Set();
    const topLevel = Math.max(0, AUTO_LADDER.filter((threads) => threads <= maxThreads).length - 1);
    const seededLevel = Math.min(topLevel, Math.max(0, AUTO_LADDER.indexOf(Math.trunc(Number(initialThreads)) || 0)));
    const state = {
      level: seededLevel, changedAt: 0, reason: seededLevel ? "沿用上次的线程数" : "起步", steps: 0, trial: null,
      // level index -> { until, hard }: hard rests (refusals) also cap every level above.
      resting: new Map(),
      buckets: [], lastActivityAt: -Infinity,
      // Time the connections spent saturated: intervals of { from, to } within the window.
      saturated: false, saturatedSince: 0, saturatedSpans: [],
      aheadSamples: [], pressureSince: 0, startup: null
    };
    const threads = () => AUTO_LADDER[state.level];

    function pruneBuckets(at) {
      while (state.buckets.length && at - state.buckets[0].at > AUTO_WINDOW_MS) state.buckets.shift();
    }

    // Bytes per second over the window, from completed pieces only: a hedge copy that lost
    // its race is not delivery.
    function throughput(at = now()) {
      pruneBuckets(at);
      if (!state.buckets.length) return 0;
      const bytes = state.buckets.reduce((sum, item) => sum + item.bytes, 0);
      // Over the time between the first and the last delivery in the window: an idle tail
      // (nothing wanted) is not slowness.
      return bytes * 1000 / Math.max(1000, state.buckets.at(-1).at - state.buckets[0].at + AUTO_BUCKET_MS);
    }

    // The share of the window during which every slot was busy and pieces were queued.
    function saturation(at = now()) {
      const from = at - AUTO_WINDOW_MS;
      state.saturatedSpans = state.saturatedSpans.filter((span) => span.to > from);
      let busy = state.saturatedSpans.reduce((sum, span) => sum + Math.max(0, span.to - Math.max(span.from, from)), 0);
      if (state.saturated) busy += Math.max(0, at - Math.max(state.saturatedSince, from));
      return Math.min(1, busy / AUTO_WINDOW_MS);
    }

    function resting(level, at) {
      const rest = state.resting.get(level);
      if (!rest) return null;
      if (rest.until <= at) { state.resting.delete(level); return null; }
      return rest;
    }

    function setLevel(level, reason, trial) {
      const previous = threads();
      const at = now();
      state.level = level;
      state.changedAt = at;
      state.reason = reason;
      state.steps += 1;
      state.trial = trial || null;
      state.pressureSince = 0;
      for (const listener of listeners) {
        try { listener({ threads: threads(), previous, reason }); } catch (_error) {}
      }
    }

    // Up one level. A level resting after a refusal caps the climb; one resting after a
    // fruitless trial is skipped only by a strong signal (a stall), not by pressure.
    function stepUp(reason, strong) {
      const at = now();
      if (at - state.changedAt < AUTO_STEP_COOLDOWN_MS) return false;
      if (resting(state.level, at)?.hard) return false;
      let next = state.level + 1;
      while (next < AUTO_LADDER.length) {
        const rest = resting(next, at);
        if (!rest) break;
        if (rest.hard || !strong) return false;
        next += 1;
      }
      if (next > topLevel) return false;
      setLevel(next, reason, { from: state.level, level: next, at, baseline: throughput(at), stalled: false });
      state.startup = null;
      return true;
    }

    function startupLevel(at) {
      if (resting(state.level, at)?.hard) return state.level;
      let level = state.level;
      while (level < Math.min(AUTO_STARTUP_LEVEL, topLevel) && !resting(level + 1, at)?.hard) level += 1;
      return level;
    }

    function stepDown(target, restLevel, reason, restMs, hard) {
      state.resting.set(restLevel, { until: now() + restMs, hard });
      if (target >= state.level) return false;
      setLevel(target, reason, null);
      return true;
    }

    // A step up has had its time: did the extra connections deliver? Only judged when the
    // connections were busy meanwhile; an idle download (buffer full) proves nothing, and
    // so does a stall in between. Without any gain the step goes back to where it started.
    function judgeTrial(at) {
      const trial = state.trial;
      if (!trial || at - trial.at < AUTO_TRIAL_MS) return;
      state.trial = null;
      if (trial.stalled || saturation(at) < 0.6 || trial.baseline <= 0) return;
      if (throughput(at) < trial.baseline) {
        stepDown(trial.from, trial.level, `${AUTO_LADDER[trial.level]} 线程没有比 ${AUTO_LADDER[trial.from]} 线程更快`, AUTO_REST_MS, false);
      }
    }

    return Object.freeze({
      ladder: AUTO_LADDER,
      threads,
      subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
      // A piece arrived whole.
      delivered(bytes, at = now()) {
        const last = state.buckets.at(-1);
        if (last && at - last.at < AUTO_BUCKET_MS) last.bytes += bytes;
        else state.buckets.push({ at, bytes });
        pruneBuckets(at);
        judgeTrial(at);
      },
      // Bytes are flowing on some connection right now.
      activity(at = now()) {
        state.lastActivityAt = at;
      },
      // The connections' state whenever it changes.
      demand(active, limit, queued, at = now()) {
        const saturated = active >= limit && queued > 0;
        if (saturated === state.saturated) return;
        if (state.saturated) state.saturatedSpans.push({ from: state.saturatedSince, to: at });
        state.saturated = saturated;
        state.saturatedSince = at;
        saturation(at);
      },
      // The player stalled: more threads at once.
      stall(reason = "播放卡了一下") {
        if (state.trial) state.trial.stalled = true;
        return stepUp(reason, true);
      },
      // The buffer ahead of the playhead, a few times a second while playing. A low buffer
      // that has not grown over the last second although bytes keep arriving, for a whole
      // second, means the connections are too few.
      buffer(ahead, playing, at = now()) {
        state.aheadSamples.push({ at, ahead });
        while (state.aheadSamples.length && at - state.aheadSamples[0].at > AUTO_PRESSURE_MS + AUTO_BUCKET_MS) state.aheadSamples.shift();
        const start = state.startup;
        if (start && at >= start.until) state.startup = null;
        else if (start && ahead >= AUTO_STARTUP_COMFORT_SECONDS && at - state.changedAt >= AUTO_STEP_COOLDOWN_MS) {
          if (state.level > start.base) setLevel(state.level - 1, `开头已经跟上，线程数降到 ${AUTO_LADDER[state.level - 1]}`, null);
          if (state.level <= start.base) state.startup = null;
        }
        const earlier = state.aheadSamples.find((item) => at - item.at >= AUTO_PRESSURE_MS);
        const downloading = at - state.lastActivityAt < AUTO_ACTIVITY_MS;
        const pressed = playing && downloading && ahead < AUTO_LOW_BUFFER_SECONDS && earlier && ahead <= earlier.ahead + 0.05;
        if (!pressed) { state.pressureSince = 0; return false; }
        if (!state.pressureSince) { state.pressureSince = at; return false; }
        if (at - state.pressureSince < AUTO_PRESSURE_MS) return false;
        state.pressureSince = 0;
        return stepUp("缓冲跟不上播放", false);
      },
      // A connection waited too long for its first byte while every slot was busy.
      slow() {
        return saturation() >= 0.6 ? stepUp("连接排队等太久", false) : false;
      },
      // The server refused the load: back one level, and nothing climbs past this one for
      // a while.
      pushback(status) {
        return stepDown(Math.max(0, state.level - 1), state.level, `服务器返回 ${status}`, AUTO_PUSHBACK_REST_MS, true);
      },
      // A new playback session: what the buffer did before means nothing now.
      newSession() {
        const at = now();
        state.aheadSamples.length = 0;
        state.pressureSince = 0;
        state.trial = null;
        state.buckets.length = 0;
        state.saturatedSpans.length = 0;
        if (state.saturated) state.saturatedSince = at;
        const base = state.startup ? state.startup.base : state.level;
        const target = startupLevel(at);
        if (target > state.level) setLevel(target, `开头先用 ${AUTO_LADDER[target]} 线程`, null);
        state.startup = state.level > base ? { base, until: at + AUTO_STARTUP_MAX_MS } : null;
      },
      status() {
        const at = now();
        return {
          threads: threads(), level: state.level, reason: state.reason, steps: state.steps, changedAt: state.changedAt,
          throughputBps: Math.round(throughput(at)), saturation: Math.round(saturation(at) * 100) / 100,
          buckets: state.buckets.length, activityAgeMs: Math.round(at - state.lastActivityAt),
          resting: [...state.resting.entries()].filter(([, rest]) => rest.until > at).map(([level, rest]) => ({ threads: AUTO_LADDER[level], hard: rest.hard, forMs: Math.round(rest.until - at) })),
          trial: state.trial ? { from: AUTO_LADDER[state.trial.from], level: AUTO_LADDER[state.trial.level], ageMs: Math.round(at - state.trial.at), baselineBps: Math.round(state.trial.baseline), stalled: state.trial.stalled } : null,
          startup: state.startup ? { base: AUTO_LADDER[state.startup.base], forMs: Math.round(state.startup.until - at) } : null
        };
      },
      reset() {
        state.level = 0; state.changedAt = 0; state.reason = "起步"; state.steps = 0; state.trial = null;
        state.resting.clear(); state.buckets.length = 0; state.lastActivityAt = -Infinity;
        state.saturated = false; state.saturatedSince = 0; state.saturatedSpans.length = 0;
        state.aheadSamples.length = 0; state.pressureSince = 0; state.startup = null;
      }
    });
  }
  const scoreboard = root.__BILI_CDN_RESOLVER_FACTORY__?.scoreboard || null;
  const autoConcurrency = createAutoConcurrency({ initialThreads: scoreboard?.level() || 0, maxThreads: AUTO_MAX_CONNECTIONS });
  // Every downloader on the page follows the controller's count at once.
  const autoFollowers = new Set();
  autoConcurrency.subscribe(({ threads }) => {
    try { scoreboard?.setLevel(threads); } catch (_error) {}
    for (const ref of autoFollowers) {
      const follow = ref.deref();
      if (follow) follow(); else autoFollowers.delete(ref);
    }
  });

  // options.connectionCap: () => the most connections allowed right now (the player's start-up
  // budget, native-mse-player.js); Infinity or nothing for no cap.
  function createDownloader(options) {
    const nativeFetch = options.nativeFetch || root.fetch.bind(root);
    const getSettings = options.getSettings;
    const connectionCap = () => {
      try { return Math.max(1, Number(options.connectionCap?.()) || Infinity); } catch (_error) { return Infinity; }
    };
    const onTransfer = event => { root.__BTR_FLOW_POLICY__?.transfer(event); return options.onTransfer?.(event) ?? null; };
    const resourceTotals = new WeakMap();
    let policyRevision = -1;
    // The page replaces its settings object when something changes, so the reference
    // tells whether the previous normalization is still valid.
    let rawSettings = null;
    let normalizedSettings = null;
    let autoView = null;
    function config() {
      const raw = getSettings();
      if (raw !== rawSettings || !normalizedSettings || policyRevision !== (root.__BTR_FLOW_POLICY__?.revision || 0)) {
        policyRevision = root.__BTR_FLOW_POLICY__?.revision || 0;
        rawSettings = raw;
        normalizedSettings = core.normalizeSettings(raw);
        autoView = null;
      }
      const cap = connectionCap();
      if (!normalizedSettings.autoConcurrency && !(cap < normalizedSettings.concurrency)) return normalizedSettings;
      // In the automatic mode the thread count is the controller's, everything else the viewer's.
      const threads = Math.min(normalizedSettings.autoConcurrency
        ? Math.min(autoConcurrency.threads(), normalizedSettings.autoThreadCap || 32, AUTO_MAX_CONNECTIONS)
        : normalizedSettings.concurrency, cap);
      if (!autoView || autoView.concurrency !== threads) autoView = { ...normalizedSettings, concurrency: threads };
      return autoView;
    }
    const semaphore = new Semaphore(config().concurrency);
    const limitConnections = () => {
      const settings = config();
      semaphore.hostCap = settings.autoConcurrency ? PER_HOST_CONNECTIONS : Infinity;
      semaphore.setLimit(settings.concurrency);
    };
    const applySettings = limitConnections;
    autoFollowers.add(new WeakRef(applySettings));
    // While the start-up budget holds the connections below the controller's count, a full
    // queue is the budget at work, not a sign that more threads would help: the controller
    // would otherwise climb during every start and keep (and save) a level nobody ran.
    semaphore.onChange = (active, limit, queued) => {
      if (!config().autoConcurrency) return;
      autoConcurrency.demand(active, connectionCap() < autoConcurrency.threads() ? Infinity : limit, queued);
    };

    // What one connection typically delivers here and how long a sub-chunk typically
    // takes. Sub-chunk sizing and the hedge delay follow these measurements.
    const meter = { connectionBps: 0, pieceMs: 0 };
    function recordMeter(bytes, elapsedMs) {
      if (bytes < SPEED_SAMPLE_MIN_BYTES || elapsedMs <= 0) return;
      const bps = bytes * 1000 / elapsedMs;
      meter.connectionBps = meter.connectionBps ? meter.connectionBps * 0.7 + bps * 0.3 : bps;
      meter.pieceMs = meter.pieceMs ? meter.pieceMs * 0.7 + elapsedMs * 0.3 : elapsedMs;
    }

    // A sub-chunk should keep its connection busy for a good part of a second, otherwise
    // request round trips dominate on high-latency routes. 64 KiB stays the floor while
    // the speed is still unknown, and a range still splits into at least one piece per
    // node: the total bandwidth only grows by spreading over hosts, and the hedges
    // against a stalling one need more than a single request to work with.
    function adaptiveMinChunk(settings, rangeLength, pieceLimit, hostCount = 4) {
      if (!meter.connectionBps) return settings.minChunkBytes;
      const target = Math.floor(meter.connectionBps * 0.6 / (64 * 1024)) * 64 * 1024;
      const spread = Math.ceil(rangeLength / Math.max(1, Math.min(Math.max(4, hostCount), pieceLimit)));
      return Math.max(settings.minChunkBytes, Math.min(1024 * 1024, target, spread));
    }

    // A second copy starts once a piece takes clearly longer than pieces have been
    // taking, instead of always waiting the full fixed delay.
    function hedgeDelayMs(settings) {
      return meter.pieceMs
        ? Math.max(250, Math.min(settings.hedgeDelayMs, Math.round(meter.pieceMs * 1.5)))
        : settings.hedgeDelayMs;
    }

    // Whether the second copy of a piece with a playback deadline should start now. Checked
    // every 50 ms once the first copy holds a connection (a copy of a request still queued
    // would only queue as well, and with its higher priority take the connection meant for
    // it). first: the first copy (when it started, bytes received, bytes asked for); the delay
    // counts from its start. copyBps: the measured speed of the copy's node, 0 when unknown.
    // - No data yet, or nothing new for a whole delay (stopped): copy.
    // - A deadline it meets with time to spare at its speed so far: no copy yet, the bandwidth
    //   goes to pieces needed sooner.
    // - The copy's node known to be clearly faster (HEDGE_FASTER times): copy.
    // - Slower than connections usually are, or no usual speed measured yet: copy.
    // - On pace: a copy on a node not known to be HEDGE_FASTER times faster only takes the
    //   next piece's connection and bandwidth; one on a node not measured yet is tried, as
    //   the chance of a faster one. A piece that will miss its deadline even so may spend one
    //   of the range's rescue slots on that node anyway: its measurement can be stale (a node
    //   that was slow a minute ago may have recovered), and waiting for the request to time
    //   out costs far more.
    function hedgeDue(first, delayMs, deadlineAt, copyBps, rescue) {
      const now = performance.now(), ran = now - first.startedAt;
      const got = first.recorder.bytes;
      if (got !== first.seenBytes) {
        first.seenBytes = got;
        first.seenAt = now;
      }
      if (ran < delayMs) return false;
      if (!got || now - first.seenAt >= delayMs) return true;
      const rate = got * 1000 / ran;
      if (now + Math.max(0, first.length - got) * 1000 / rate <= deadlineAt - HEDGE_SLACK_MS) return false;
      if (copyBps > rate * HEDGE_FASTER) return true;
      if (!(meter.connectionBps > 0) || rate < meter.connectionBps * HEDGE_PACE) return true;
      if (!(copyBps > 0)) return true;
      return now + Math.max(0, first.length - got) * 1000 / rate > deadlineAt
        && Boolean(rescue?.claimStale?.());
    }

    // When playback needs a range, as a clock time; Infinity when the caller did not say.
    // options.deadlineAt is that time, options.deadlineMs the time left; either can be a
    // function, read again at every check, so a new playback rate or position also moves the
    // deadline of pieces already on their way.
    function deadlineOf(options) {
      const read = (value, relative) => {
        const ms = Number(value);
        if (value == null || !Number.isFinite(ms)) return Infinity;
        return relative ? performance.now() + Math.max(0, ms) : ms;
      };
      const live = (value, relative) => () => {
        try { return read(value(), relative); } catch (_error) { return Infinity; }
      };
      if (typeof options.deadlineAt === "function") return live(options.deadlineAt, false);
      if (options.deadlineAt != null && Number.isFinite(Number(options.deadlineAt))) {
        const fixed = Number(options.deadlineAt);
        return () => fixed;
      }
      if (typeof options.deadlineMs === "function") return live(options.deadlineMs, true);
      const fixed = read(options.deadlineMs, true);
      return () => fixed;
    }

    // Only measured per-request progress can spend this bounded rescue budget. The second
    // budget is for pieces that will miss their deadline while their copy's node is not
    // measured as HEDGE_FASTER times faster: that measurement can be stale, and a bounded
    // number of such copies per range is far cheaper than waiting for a timeout.
    function createEarlyHedge(limit) {
      return {
        progressRemaining: Math.max(0, limit),
        claimProgress() {
          if (this.progressRemaining <= 0) return false;
          this.progressRemaining -= 1;
          return true;
        },
        // At least one per range, even where no connection is held back (a single-piece
        // download): one request is much cheaper than waiting out a timeout.
        staleRemaining: Math.max(1, limit),
        claimStale() {
          if (this.staleRemaining <= 0) return false;
          this.staleRemaining -= 1;
          return true;
        }
      };
    }

    async function readBody(response, controller, transferId, settings, received, report = onTransfer) {
      if (!response.body?.getReader) {
        const bytes = new Uint8Array(await response.arrayBuffer());
        if (bytes.byteLength > received.expectedLength) throw new RangeError("CDN 返回的字节超过请求范围，已中止");
        received.bytes += bytes.byteLength;
        received.chunks.push(bytes);
        if (settings.autoConcurrency) autoConcurrency.activity();
        report({ phase: "progress", id: transferId, bytes: bytes.byteLength });
        return bytes.byteLength;
      }
      const reader = response.body.getReader();
      // Do not rely on fetch implementations to unblock read() after abort. A
      // pending reader must release its concurrency slot before a quality change.
      const cancelReader = () => { reader.cancel(controller.signal.reason).catch(() => {}); };
      controller.signal.addEventListener("abort", cancelReader, { once: true });
      if (controller.signal.aborted) cancelReader();
      let total = 0;
      let stallTimer = null;
      const armStall = () => {
        clearTimeout(stallTimer);
        stallTimer = setTimeout(() => controller.abort(new DOMException("CDN 子块停止传输", "TimeoutError")), settings.stallTimeoutMs);
      };
      armStall();
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (controller.signal.aborted) throw abortError(controller.signal.reason);
          if (done) break;
          armStall();
          const chunk = value instanceof Uint8Array ? value : new Uint8Array(value);
          total += chunk.byteLength;
          if (total > received.expectedLength) throw new RangeError("CDN 返回的字节超过请求范围，已中止");
          received.bytes += chunk.byteLength;
          // The recorder keeps what a failed attempt already received, so a retry or a
          // hedge copy can ask only for the missing tail.
          received.chunks.push(chunk);
          if (settings.autoConcurrency) autoConcurrency.activity();
          report({ phase: "progress", id: transferId, bytes: chunk.byteLength });
        }
      } catch (error) {
        // Stop the body before releasing its lock, including validation/consumer errors.
        try { await reader.cancel(error); } catch (_) {}
        throw error;
      } finally {
        clearTimeout(stallTimer);
        controller.signal.removeEventListener("abort", cancelReader);
        reader.releaseLock?.();
      }
      return total;
    }

    // XHR exposes the whole buffer. Only reuse an exact, standalone chunk.
    function takeBytes(result, length) {
      const chunks = result.chunks;
      result.chunks = null;
      return chunks.length === 1 && chunks[0].buffer.byteLength === length
        ? chunks[0] : core.concatChunks(chunks, length);
    }

    // begin: called once the request has its connection slot, and returns what to ask for.
    // A copy that waited in the queue resumes from what the first copy has received by then,
    // not from what it had when the copy was queued.
    // onHeaders: called once the node has answered with a valid 206, before the body.
    async function attempt(piece, url, signal, kind, resolver, priority = 0, begin = null,
      deadline = null, observeProgress = null, queueClass = QUEUE_CRITICAL, onHeaders = null) {
      const settings = config();
      const cooldown = resolver.retryAfter?.(url) || 0;
      if (cooldown > 0) await pause(cooldown, signal);
      const deadlineAt = deadline ? deadline() : Infinity;
      let host = "";
      try { host = new URL(url).hostname; } catch (_error) {}
      const release = await semaphore.acquire(signal, priority, deadlineAt, queueClass,
        queueClass === QUEUE_ORDINARY && Number.isFinite(deadlineAt), deadline, host);
      let received = { bytes: 0, chunks: [] };
      if (begin) {
        try {
          const plan = begin();
          piece = plan.part;
          received = plan.recorder;
        } catch (error) {
          release();
          throw error;
        }
      }
      received.expectedLength = piece.length;
      const startedAt = performance.now();
      const report = event => {
        const elapsedMs = Math.max(1, performance.now() - startedAt);
        const bps = received.bytes * 1000 / elapsedMs;
        const remaining = Math.max(0, piece.length - received.bytes);
        const payload = { ...event, receivedBytes: received.bytes, totalBytes: piece.length,
          bps, etaMs: bps > 0 ? Math.round(remaining * 1000 / bps) : null };
        observeProgress?.({ ...payload, elapsedMs });
        return onTransfer(payload);
      };
      const transferId = report({ phase: "start", kind, totalBytes: piece.length, url,
        deadlineAt: Number.isFinite(deadlineAt) ? deadlineAt : null });
      // What arrived before the page went into the back/forward cache (see parking): the next request asks only for
      // the rest. A transfer that waited out a park is not timed (the wait is not the node's).
      let kept = 0, wasParked = false;
      try {
        for (;;) {
          if (parking.parked) {
            wasParked = true;
            try { await parking.wait(signal); } catch (error) { report({ phase: "cancel", id: transferId, error }); throw error; }
          }
          const part = kept ? { index: piece.index, start: piece.start + kept, end: piece.end, length: piece.length - kept } : piece;
          const controller = new AbortController();
          const cancel = () => controller.abort(abortError(signal?.reason));
          if (signal?.aborted) cancel();
          else signal?.addEventListener("abort", cancel, { once: true });
          const untrack = parking.track(controller);
          const firstByteTimer = setTimeout(() => controller.abort(new DOMException("CDN 首字节超时", "TimeoutError")), settings.firstByteTimeoutMs);
          const totalTimer = setTimeout(() => controller.abort(new DOMException("CDN 子块总耗时超限", "TimeoutError")), settings.attemptTimeoutMs);
          try {
            const response = await nativeFetch(url, {
              method: "GET",
              headers: { Range: `bytes=${part.start}-${part.end}` },
              credentials: "omit",
              cache: "no-store",
              mode: "cors",
              referrer: root.location?.href,
              referrerPolicy: "strict-origin-when-cross-origin",
              priority: priority >= 100 ? "high" : "auto",
              signal: controller.signal
            });
            clearTimeout(firstByteTimer);
            const contentRange = core.parseContentRange(response.headers.get("content-range"));
            if (response.status !== 206 || !contentRange || contentRange.start !== part.start || contentRange.end !== part.end) {
              // The status tells a refused signed address (4xx) apart from a node that is down.
              const retry = response.headers.get("retry-after");
              const retryAfterMs = /^\d+$/.test(retry || "") ? Number(retry) * 1000 : Math.max(0, Date.parse(retry || "") - Date.now()) || 0;
              throw Object.assign(new Error(`Range 校验失败：HTTP ${response.status}`), { status: response.status, retryAfterMs });
            }
            // Verify identity BEFORE progressive delivery or reuse of a partial prefix.
            if (!Number.isSafeInteger(contentRange.total)) throw new Error("CDN 未提供可校验的文件总长度");
            const expectedTotal = resourceTotals.get(resolver);
            if (expectedTotal != null && expectedTotal !== contentRange.total) throw new Error("不同 CDN 文件总长度不一致（已在交付前拒绝）");
            const contentLength = response.headers.get("content-length");
            if (contentLength != null && Number(contentLength) !== part.length) throw new Error("CDN Content-Length 与请求范围不符");
            resourceTotals.set(resolver, contentRange.total);
            if (!kept) onHeaders?.(url);
            const length = await readBody(response, controller, transferId, settings, received, report);
            if (length !== part.length) throw new Error(`子块长度不符：${length}/${part.length}`);
            const elapsedMs = Math.max(1, performance.now() - startedAt);
            if (!wasParked) recordMeter(piece.length, elapsedMs);
            resolver.success(url, !wasParked && piece.length >= SPEED_SAMPLE_MIN_BYTES ? piece.length * 1000 / elapsedMs : 0);
            report({ phase: "done", id: transferId });
            return { chunks: received.chunks, total: contentRange.total, url };
          } catch (error) {
            if (parking.wasCut(controller) && !signal?.aborted) {
              // Cut by the park, not by anyone here: keep what came, wait for the page to be shown, ask for the rest.
              kept = received.bytes;
              continue;
            }
            const canceled = error?.name === "AbortError";
            // A copy that lost the race was cut off, not broken, and what it had received by then
            // is a measurement of its node. Without it a slow node is never measured at all: its
            // pieces are always finished by a faster copy first, and an unmeasured node only ever
            // gets trial pieces.
            if (canceled && !wasParked && received.bytes >= SPEED_SAMPLE_MIN_BYTES && typeof resolver.sample === "function") {
              resolver.sample(url, received.bytes * 1000 / Math.max(1, performance.now() - startedAt));
            }
            // Received bytes tell a dead node (0 KiB) apart from a transfer that stalled midway.
            resolver.failure(url, error, received.bytes);
            if (settings.autoConcurrency) {
              if (error?.status === 412 || error?.status === 429) autoConcurrency.pushback(error.status);
              else if (!canceled && error?.name === "TimeoutError" && received.bytes === 0) autoConcurrency.slow();
            }
            report({ phase: canceled ? "cancel" : "error", id: transferId, error });
            throw error;
          } finally {
            clearTimeout(firstByteTimer);
            clearTimeout(totalTimer);
            // Invalid headers can reject before readBody obtains a reader. Stop that
            // response too, otherwise it keeps downloading after releasing the slot.
            controller.abort();
            untrack();
            signal?.removeEventListener("abort", cancel);
          }
        }
      } finally {
        release();
      }
    }

    function pause(delayMs, signal) {
      return new Promise((resolve, reject) => {
        const timer = setTimeout(done, delayMs);
        function done() {
          signal?.removeEventListener("abort", canceled);
          resolve();
        }
        function canceled() {
          clearTimeout(timer);
          reject(abortError(signal.reason));
        }
        if (signal?.aborted) canceled();
        else signal?.addEventListener("abort", canceled, { once: true });
      });
    }

    function pieceCandidates(piece, resolver, preferredUrls, round) {
      const preferred = Array.isArray(preferredUrls) ? preferredUrls : [];
      // The first preferred address is the node this piece was assigned to by speed;
      // only a retry round moves past it.
      const preferredOffset = preferred.length ? round % preferred.length : 0;
      const rotatedPreferred = preferred.slice(preferredOffset).concat(preferred.slice(0, preferredOffset));
      const rescue = (typeof resolver.rescueCandidates === "function" ? resolver.rescueCandidates() : resolver.ordered(piece.index))
        .filter((url) => !rotatedPreferred.includes(url));
      if (typeof resolver.speed === "function") {
        // The copies after the first go to the fastest known nodes, wherever they were
        // listed: a hedge that lands on the slowest node saves nothing.
        const rest = [...rotatedPreferred.slice(1), ...rescue]
          .sort((left, right) => resolver.speed(right) - resolver.speed(left));
        const candidates = rotatedPreferred.length ? [rotatedPreferred[0], ...rest] : rest;
        for (const url of resolver.ordered(piece.index)) {
          if (!candidates.includes(url)) candidates.push(url);
        }
        return candidates;
      }
      const candidates = [];
      const width = Math.max(rotatedPreferred.length, rescue.length);
      for (let index = 0; index < width; index += 1) {
        if (rotatedPreferred[index]) candidates.push(rotatedPreferred[index]);
        if (rescue[index]) candidates.push(rescue[index]);
      }
      for (const url of resolver.ordered(piece.index)) {
        if (!candidates.includes(url)) candidates.push(url);
      }
      return candidates;
    }

    async function downloadPiece(piece, resolver, signal, kind, preferredUrls, startupMode = false, priority = 0,
      deadline = null, earlyHedge = null) {
      const hasDeadline = Boolean(deadline) && Number.isFinite(deadline());
      const deadlineNow = () => (deadline ? deadline() : Infinity);
      const settings = config();
      const allowed = (url) => typeof resolver.allows !== "function" || resolver.allows(url);
      const startup = startupMode === true || startupMode === "probe";
      const probe = startupMode === "probe";
      const startedAt = parking.clock();
      let lastError = null;

      // The longest contiguous run of bytes fetched from the front of this piece so far.
      // A retry or a hedge copy asks only for what is still missing and splices the two
      // halves, instead of downloading the whole piece again. Every kept byte came out
      // of a response whose 206 Content-Range was verified against this piece.
      let prefix = null;
      const keepProgress = (base, recorder) => {
        const bytes = (base?.bytes || 0) + recorder.bytes;
        if (bytes > (prefix?.bytes || 0) && bytes < piece.length) {
          prefix = { bytes, chunks: base ? [...base.chunks, ...recorder.chunks] : recorder.chunks.slice() };
        }
      };
      const liveProgress = (context) => {
        if (!context) return null;
        const chunks = context.recorder.chunks.slice();
        let bytes = context.base?.bytes || 0;
        for (const chunk of chunks) bytes += chunk.byteLength;
        return { bytes, chunks: context.base ? [...context.base.chunks, ...chunks] : chunks };
      };

      // Failing a piece ends acceleration for the whole video, and the list can be as short as
      // one working address. One slow reply must not decide that, so the list is walked again
      // after a pause; node health and bans have changed by then, so it is rebuilt each time.
      for (let round = 0; round < PIECE_ROUNDS; round += 1) {
        if (round) {
          if (parking.clock() - startedAt > PIECE_RETRY_WINDOW_MS) break;
          await pause(roundPause(round), signal);
        }
        const candidates = pieceCandidates(piece, resolver, preferredUrls, round);
        const limit = Math.min(8, candidates.length);
        const batchWidth = probe ? limit : 2;
        const tried = new Set();
        while (tried.size < limit) {
          if (signal?.aborted) throw abortError(signal.reason);
          // A node banned while this piece was waiting is skipped, unless only banned nodes are left.
          const untried = candidates.filter((url) => !tried.has(url));
          const open = untried.filter(allowed);
          const pair = (open.length ? open : untried).slice(0, batchWidth);
          if (!pair.length) break;
          pair.forEach((url) => tried.add(url));
          const controllers = pair.map(() => new AbortController());
          const cancelAll = () => controllers.forEach((controller) => controller.abort(abortError(signal?.reason)));
          if (signal?.aborted) cancelAll();
          else signal?.addEventListener("abort", cancelAll, { once: true });
          // A first copy that is refused at once (HTTP 403) should not leave the piece idle
          // for the rest of the hedge delay.
          let firstFailed = () => {};
          const firstFailure = new Promise((resolve) => { firstFailed = resolve; });
          let firstStartedAt = 0, deadlineDeficitSamples = 0, firstBecameStraggler = () => {};
          const firstStraggler = new Promise((resolve) => { firstBecameStraggler = resolve; });
          const observeFirst = event => {
            if (!hasDeadline || event.phase !== "progress" || !Number.isFinite(event.etaMs)) return;
            const deadlineAt = deadlineNow();
            const missesDeadline = Number.isFinite(deadlineAt)
              && event.etaMs >= Math.max(0, deadlineAt - performance.now());
            const slowerThanPeers = meter.connectionBps > 0 && event.bps < meter.connectionBps * 0.5
              && event.etaMs >= 500;
            const remainingToDeadline = deadlineAt - performance.now();
            deadlineDeficitSamples = Number.isFinite(deadlineAt)
              && event.etaMs - remainingToDeadline >= 250
              ? deadlineDeficitSamples + 1
              : 0;
            // A clearly slow node is rescued immediately. If the whole route is slow,
            // two consecutive deficit samples may spend the same per-range rescue budget
            // (createEarlyHedge).
            if (Number.isFinite(deadlineAt)
              && ((missesDeadline && slowerThanPeers) || deadlineDeficitSamples >= 2)) {
              firstBecameStraggler();
            }
          };
          const contexts = [];
          const attempts = pair.map((url, pairIndex) => (async () => {
            if (pairIndex) await new Promise((resolve, reject) => {
              let timer = null, settled = false, earlyClaimed = false;
              const finish = (operation) => {
                if (settled) return;
                settled = true;
                if (timer) clearTimeout(timer);
                controllers[pairIndex].signal.removeEventListener("abort", canceled);
                operation();
              };
              const measured = hedgeDelayMs(settings);
              const delay = probe ? 0 : startup
                ? Math.min(hasDeadline ? 200 : 250, measured)
                : measured;
              const copyBps = () => (typeof resolver.speed === "function" ? resolver.speed(url) || 0 : 0);
              // A playback-deadline request decides once its first copy has a connection (see
              // hedgeDue); one without a deadline (compatibility mode, the desktop client)
              // keeps the fixed hedge delay (hedgeDelayMs), counted from the moment the piece
              // asked, queue time included.
              const check = () => {
                if (settled) return;
                if (contexts[0] && hedgeDue(contexts[0], delay, deadlineNow(), copyBps(), earlyHedge)) return finish(resolve);
                timer = setTimeout(check, 50);
              };
              if (hasDeadline && !probe) timer = setTimeout(check, 0);
              else timer = setTimeout(() => finish(resolve), delay);
              firstStraggler.then(() => {
                if (settled || probe || earlyClaimed || !earlyHedge?.claimProgress?.()) return;
                earlyClaimed = true;
                if (timer) clearTimeout(timer);
                const grace = Math.max(0, 250 - (performance.now() - firstStartedAt));
                timer = setTimeout(() => finish(resolve), grace);
              });
              firstFailure.then(() => finish(resolve));
              const canceled = () => {
                finish(() => reject(abortError(controllers[pairIndex].signal.reason)));
              };
              if (controllers[pairIndex].signal.aborted) canceled();
              else controllers[pairIndex].signal.addEventListener("abort", canceled, { once: true });
            });
            // Resume from the longest prefix known when the request really starts: an earlier
            // failed attempt, or what the still-running first copy has received by then.
            let base = null;
            const recorder = { bytes: 0, chunks: [] };
            const begin = () => {
              if (!pairIndex) firstStartedAt = performance.now();
              base = prefix && prefix.bytes >= RESUME_MIN_BYTES ? prefix : null;
              if (pairIndex) {
                const live = liveProgress(contexts[0]);
                if (live && live.bytes >= RESUME_MIN_BYTES && live.bytes > (base?.bytes || 0)) base = live;
              }
              if (base && base.bytes >= piece.length) base = null;
              const startedAt = performance.now();
              contexts[pairIndex] = { base, recorder, startedAt, seenBytes: 0, seenAt: startedAt, length: piece.length - (base?.bytes || 0) };
              return {
                recorder,
                part: base
                  ? { index: piece.index, start: piece.start + base.bytes, end: piece.end, length: piece.length - base.bytes }
                  : piece
              };
            };
            try {
              const result = await attempt(piece, url, controllers[pairIndex].signal, kind, resolver,
                priority + (pairIndex ? 20 : 0), begin, deadline, pairIndex ? null : observeFirst,
                probe ? QUEUE_CRITICAL : startup ? QUEUE_STARTUP : QUEUE_ORDINARY);
              if (base) result.chunks = base.chunks.concat(result.chunks);
              return result;
            } catch (error) {
              keepProgress(base, recorder);
              if (!pairIndex) firstFailed();
              throw error;
            }
          })());
          try {
            const winner = await Promise.any(attempts);
            controllers.forEach((controller) => {
              if (!controller.signal.aborted) controller.abort(new DOMException("并发副本已取消", "AbortError"));
            });
            if (settings.autoConcurrency) autoConcurrency.delivered(piece.length);
            return winner;
          } catch (aggregate) {
            lastError = aggregate?.errors?.at?.(-1) || aggregate;
            if (signal?.aborted) throw abortError(signal.reason);
          } finally {
            signal?.removeEventListener("abort", cancelAll);
          }
        }
      }
      throw lastError || new Error("没有可用 CDN");
    }

    // gate: a promise the copy waits for before its own delay (the widened copies, below).
    async function delayedAttempt(piece, url, delayMs, signal, kind, resolver, controller, priority = 0, gate = null, onHeaders = null) {
      const wait = (promise) => new Promise((resolve, reject) => {
        const canceled = () => reject(abortError(controller.signal.reason));
        if (controller.signal.aborted) { canceled(); return; }
        controller.signal.addEventListener("abort", canceled, { once: true });
        promise.then(() => {
          controller.signal.removeEventListener("abort", canceled);
          resolve();
        });
      });
      if (gate) await wait(gate);
      if (delayMs > 0) await wait(new Promise((resolve) => setTimeout(resolve, delayMs)));
      if (signal?.aborted) throw abortError(signal.reason);
      if (controller.signal.aborted) throw abortError(controller.signal.reason);
      return attempt(piece, url, controller.signal, kind, resolver, priority, null, null, null, QUEUE_CRITICAL, onHeaders);
    }

    // The first request of a track, raced. The race is decided by the first node to answer
    // with a valid 206, not by the first whole body: the request carries the first segment's
    // head too (K2, up to 256 KiB), and copies that ran on to the end downloaded it two or
    // three times per track. A node that answered is alive; should its body stall after all,
    // the round fails and the next round asks the others. The first three copies are
    // staggered (a warm node answers before the next copy starts); the rest start after
    // STARTUP_WIDEN_MS without an answer, or as soon as the first three have all failed.
    async function startupAttempt(piece, candidates, resolver, options) {
      const controllers = candidates.map(() => new AbortController());
      const cancelAll = () => controllers.forEach((controller) => {
        if (!controller.signal.aborted) controller.abort(abortError(options.signal?.reason));
      });
      if (options.signal?.aborted) cancelAll();
      else options.signal?.addEventListener("abort", cancelAll, { once: true });
      const firstCount = Math.min(STARTUP_STAGGER_MS.length, candidates.length);
      let openWiden = null;
      const widen = new Promise((resolve) => { openWiden = resolve; });
      const widenTimer = setTimeout(openWiden, STARTUP_WIDEN_MS);
      let firstFailed = 0;
      let answered = "";
      const onHeaders = (url) => {
        if (answered) return;
        answered = url;
        candidates.forEach((other, index) => {
          if (other !== url && !controllers[index].signal.aborted) controllers[index].abort(new DOMException("并发副本已取消", "AbortError"));
        });
      };
      try {
        let winner;
        try {
          winner = await Promise.any(candidates.map((url, index) => {
            const first = index < firstCount;
            const copy = delayedAttempt(
              piece,
              url,
              first ? STARTUP_STAGGER_MS[index] : STARTUP_STAGGER_MS[(index - firstCount) % STARTUP_STAGGER_MS.length],
              options.signal,
              options.kind || "meta",
              resolver,
              controllers[index],
              220,
              first ? null : widen,
              onHeaders
            );
            if (first) copy.catch(() => { if (++firstFailed === firstCount) openWiden(); });
            return copy;
          }));
        } catch (aggregate) {
          if (options.signal?.aborted) throw abortError(options.signal.reason);
          // The copies cut off by the answer are not the reason the race failed.
          const errors = aggregate?.errors || [];
          throw errors.find((error) => error?.name !== "AbortError") || errors.at?.(-1) || aggregate;
        }
        controllers.forEach((controller) => {
          if (!controller.signal.aborted) controller.abort(new DOMException("并发副本已取消", "AbortError"));
        });
        return winner;
      } finally {
        clearTimeout(widenTimer);
        options.signal?.removeEventListener("abort", cancelAll);
      }
    }

    // Which address each piece tries first. The fastest node gets the most pieces, and a node
    // measured at under a twelfth of the best is left out entirely: a piece it starts has to
    // be rescued anyway. Its measurement goes stale after a while, and the resolver's
    // exploration slot then gives it, like any untested node, another try.
    let assignTurn = 0;
    // Trials are counted per resolver: the video and the audio track take turns on this
    // downloader, and one shared count could leave a track without a trial for good.
    const trialStates = new WeakMap();
    function assignPrimaries(urls, resolver, count) {
      if (!urls.length || count <= 0) return [];
      if (urls.length === 1) return new Array(count).fill(urls[0]);
      // Each range opens one node further on, so ranges in flight together do not all
      // send their first pieces to the same node.
      const turn = assignTurn;
      assignTurn = (assignTurn + 1) % 4096;
      const measure = typeof resolver.speed === "function" ? (url) => Math.max(0, Number(resolver.speed(url)) || 0) : () => 0;
      let known = urls.map(measure);
      const positive = known.filter((value) => value > 0);
      if (!positive.length) return Array.from({ length: count }, (_ignored, index) => urls[(index + turn) % urls.length]);
      const top = Math.max(...known);
      const eligible = urls.filter((_url, index) => !known[index] || known[index] >= top / 12);
      if (eligible.length && eligible.length < urls.length) {
        urls = eligible;
        known = urls.map(measure);
      }
      // A node without a measurement is a trial. It gets a piece or two from the end of the
      // range, which are needed last and may take longest, enough to measure it and cheap
      // when it turns out to be slow. With very few pieces there is none to spare.
      const unknown = urls.filter((_url, index) => !known[index]);
      // One trial piece per range: enough to measure a node, cheap when it is slow.
      let trials = Math.min(1, unknown.length, Math.floor(count / 4));
      let trialState = trialStates.get(resolver);
      if (!trialState) trialStates.set(resolver, trialState = { waited: 0, cursor: 0 });
      // Small segments never have a piece to spare, and a node left out for being slow would
      // stay unmeasured for good. Every fourth such range gives up its last piece for a trial.
      if (!trials && unknown.length && count >= 2) {
        trialState.waited += 1;
        if (trialState.waited >= 4) trials = 1;
      }
      if (trials) trialState.waited = 0;
      if (unknown.length) {
        urls = urls.filter((_url, index) => known[index]);
        known = urls.map(measure);
        count -= trials;
      }
      const weights = known.map((value) => Math.max(value, top * 0.05));
      const total = weights.reduce((sum, value) => sum + value, 0);
      // Handed out in turns (smooth weighted round-robin), not in one block per node. The
      // pieces with the lowest numbers get the free connections first, and the player has
      // several segments in flight: with blocks, every segment's first pieces went to the
      // same node and the others sat idle.
      const primaries = [];
      const credit = weights.map(() => 0);
      const order = urls.map((_url, index) => (index + turn) % urls.length);
      for (let index = 0; index < count; index += 1) {
        let best = order[0];
        for (const urlIndex of order) {
          credit[urlIndex] += weights[urlIndex];
          if (credit[urlIndex] > credit[best]) best = urlIndex;
        }
        credit[best] -= total;
        primaries.push(urls[best]);
      }
      for (let index = 0; index < trials; index += 1) primaries.push(unknown[(index + trialState.cursor) % unknown.length]);
      trialState.cursor = (trialState.cursor + trials) % 4096;
      return primaries;
    }

    function preferredFor(primary, urls) {
      return primary ? [primary, ...urls.filter((url) => url !== primary)] : urls;
    }

    // Hands the finished pieces to onOrderedChunk in order: each one as soon as every piece
    // before it has been handed over. done() waits for what has been handed over so far.
    function orderedDelivery(pieces, onOrderedChunk) {
      const ordered = new Array(pieces.length);
      let next = 0;
      let operation = Promise.resolve();
      return {
        add(index, result) {
          ordered[index] = { bytes: takeBytes(result, pieces[index].length), total: result.total };
          operation = operation.then(async () => {
            while (ordered[next]) {
              const item = ordered[next];
              ordered[next] = null;
              await onOrderedChunk(item.bytes, pieces[next], item.total);
              next += 1;
            }
          });
          return operation;
        },
        done: () => operation
      };
    }

    async function downloadStartupRange(range, resolver, options) {
      limitConnections();
      const piece = { index: 0, start: range.start, end: range.end, length: range.length };
      const startedAt = parking.clock();
      let lastError = null;
      const width = STARTUP_STAGGER_MS.length * 2;
      // The addresses that just failed are backing off by the next round, so each round
      // moves on to the next ones.
      for (let round = 0; round < PIECE_ROUNDS; round += 1) {
        if (round) {
          if (parking.clock() - startedAt > PIECE_RETRY_WINDOW_MS) break;
          await pause(roundPause(round), options.signal);
        }
        let candidates = (typeof resolver.startupCandidates === "function" ? resolver.startupCandidates() : resolver.urls())
          .filter((url, index, all) => all.indexOf(url) === index)
          .slice(0, width);
        if (!candidates.length && round) candidates = resolver.ordered(round).slice(0, width);
        if (!candidates.length) break;
        try {
          const winner = await startupAttempt(piece, candidates, resolver, options);
          return {
            bytes: takeBytes(winner, piece.length),
            pieceCount: 1,
            total: winner.total || null,
            hosts: [new URL(winner.url).hostname]
          };
        } catch (error) {
          if (options.signal?.aborted) throw abortError(options.signal.reason);
          lastError = error;
        }
      }
      throw lastError || new Error("没有可用 CDN");
    }

    function startupBudgets(effectiveConcurrency, kind) {
      const rescueReserve = Math.max(1, Math.min(16, Math.ceil(effectiveConcurrency / 8)));
      const mediaBudget = Math.max(1, effectiveConcurrency - rescueReserve);
      const audioBudget = Math.max(1, Math.min(mediaBudget, Math.ceil(effectiveConcurrency / 8)));
      return { rescueReserve, pieceBudget: kind === "audio" ? audioBudget : Math.max(1, mediaBudget - audioBudget) };
    }

    async function downloadProvenStartupRange(range, resolver, options, settings, candidateUrls, provenUrls) {
      const { rescueReserve, pieceBudget } = startupBudgets(settings.concurrency, options.kind);
      const pieces = core.splitRange(range.start, range.end, pieceBudget,
        adaptiveMinChunk(settings, range.length, pieceBudget, provenUrls.length));
      const delivery = orderedDelivery(pieces, options.onOrderedChunk);
      const primaries = assignPrimaries(provenUrls, resolver, pieces.length);
      const earlyHedge = createEarlyHedge(rescueReserve);
      const fallbacks = [...provenUrls, ...candidateUrls.filter((url) => !provenUrls.includes(url))];
      const pendingPieces = pieces.map(async (piece) => {
        const result = await downloadPiece(piece, resolver, options.signal, options.kind || "media",
          preferredFor(primaries[piece.index], fallbacks), true, 120 - Math.min(30, piece.index), options.deadline, earlyHedge);
        await delivery.add(piece.index, result);
        return result;
      });
      options.onStartupScheduled?.();
      const results = await Promise.all(pendingPieces);
      await delivery.done();
      const totals = results.map((item) => item.total).filter(Number.isSafeInteger);
      if (totals.length && totals.some((value) => value !== totals[0])) throw new Error("不同 CDN 返回的文件总长度不一致");
      return {
        bytes: null,
        byteLength: range.length,
        pieceCount: pieces.length,
        streamed: true,
        total: totals[0] || null,
        hosts: [...new Set(results.map((item) => new URL(item.url).hostname))]
      };
    }

    // The first segment of a start. Where a node has already answered for this file (the
    // request for its init and index, cdn-resolver.js proven), the segment's pieces start at
    // once on that node and at most one other (options.maxHosts); the 64 KiB probe raced on
    // several nodes is only for a file no node has answered for yet. That probe was one more
    // round trip on the critical path, on up to eight nodes per track, most of them cold.
    async function downloadStartupMediaRange(range, resolver, options, settings) {
      const effectiveConcurrency = settings.concurrency;
      limitConnections();
      const candidateUrls = (typeof resolver.rangeCandidates === "function" ? resolver.rangeCandidates({ explore: false, maxHosts: options.maxHosts }) : resolver.urls())
        .filter((url, index, all) => all.indexOf(url) === index);
      const provenFirst = typeof resolver.proven === "function" ? candidateUrls.filter((url) => resolver.proven(url)) : [];
      if (provenFirst.length) return downloadProvenStartupRange(range, resolver, options, settings, candidateUrls, provenFirst);
      const headLength = Math.min(range.length, Math.max(64 * 1024, settings.minChunkBytes));
      const head = {
        index: 0,
        start: range.start,
        end: range.start + headLength - 1,
        length: headLength
      };
      const headResult = await downloadPiece(
        head,
        resolver,
        options.signal,
        options.kind || "media",
        candidateUrls,
        "probe",
        220,
        options.deadline
      );
      await options.onOrderedChunk(takeBytes(headResult, head.length), head, headResult.total);
      if (head.end >= range.end) {
        options.onStartupScheduled?.();
        return {
          bytes: null,
          byteLength: range.length,
          pieceCount: 1,
          streamed: true,
          total: headResult.total || null,
          hosts: [new URL(headResult.url).hostname]
        };
      }

      const { rescueReserve, pieceBudget } = startupBudgets(effectiveConcurrency, options.kind);
      const pieces = core.splitRange(
        head.end + 1,
        range.end,
        pieceBudget,
        adaptiveMinChunk(settings, range.end - head.end, pieceBudget, candidateUrls.length)
      ).map((piece, index) => ({ ...piece, index: index + 1 }));
      const delivery = orderedDelivery(pieces, options.onOrderedChunk);
      // The probe measured at least its own winner, so the pieces spread over the nodes by
      // speed at once; the proven address is among each piece's fallbacks, which
      // pieceCandidates orders by measured speed. Only the probe's winner and nodes with a
      // speed measurement carry the first segment: a node whose probe never finished would
      // otherwise get a share of it and hold up the start. The others stay available for
      // rescue, and later ranges try them.
      const measured = typeof resolver.speed === "function" ? (url) => resolver.speed(url) > 0 : () => false;
      const provenUrls = candidateUrls.filter((url) => url === headResult.url || measured(url));
      const primaries = assignPrimaries(provenUrls.length ? provenUrls : [headResult.url], resolver, pieces.length);
      const earlyHedge = createEarlyHedge(rescueReserve);
      const pendingPieces = pieces.map(async (piece, orderedIndex) => {
        const result = await downloadPiece(
          piece,
          resolver,
          options.signal,
          options.kind || "media",
          preferredFor(primaries[orderedIndex], [headResult.url, ...candidateUrls.filter((url) => url !== headResult.url)]),
          true,
          120 - Math.min(30, piece.index),
          options.deadline,
          earlyHedge
        );
        await delivery.add(orderedIndex, result);
        return result;
      });
      options.onStartupScheduled?.();
      const results = await Promise.all(pendingPieces);
      await delivery.done();
      const totals = [headResult, ...results].map((item) => item.total).filter(Number.isSafeInteger);
      if (totals.length && totals.some((value) => value !== totals[0])) throw new Error("不同 CDN 返回的文件总长度不一致");
      return {
        bytes: null,
        byteLength: range.length,
        pieceCount: pieces.length + 1,
        streamed: true,
        total: totals[0] || null,
        hosts: [...new Set([headResult, ...results].map((item) => new URL(item.url).hostname))]
      };
    }

    async function performDownloadRange(range, resolver, options = {}) {
      const settings = config();
      if (options.kind === "meta") return downloadStartupRange(range, resolver, options);
      // One deadline for the whole range, resolved at its boundary: every piece, including work
      // scheduled after the startup probe, refers to the same playback instant.
      const deadline = deadlineOf(options);
      const parallel = options.parallel !== false;
      if (options.startup === true && parallel && typeof options.onOrderedChunk === "function") {
        return downloadStartupMediaRange(range, resolver, { ...options, deadline }, settings);
      }
      // explore and maxHosts come from the player (how much is buffered, the start-up budget);
      // without them the resolver's defaults apply (compatibility mode, the desktop client).
      const preferredUrls = parallel && typeof resolver.rangeCandidates === "function"
        ? resolver.rangeCandidates({ explore: options.explore, maxHosts: options.maxHosts })
        : resolver.urls();
      const globalConcurrency = parallel ? settings.concurrency : 1;
      const requestedConcurrency = Number.isFinite(Number(options.maxConcurrency))
        ? Math.max(1, Math.trunc(Number(options.maxConcurrency)))
        : globalConcurrency;
      const effectiveConcurrency = parallel ? Math.min(globalConcurrency, requestedConcurrency) : 1;
      // Fewer primary pieces than slots is not a hard-reserved connection: it gives a
      // stalled piece's hedge/retry room to start immediately while the other primaries run.
      limitConnections();
      if (!parallel) semaphore.setLimit(globalConcurrency);
      const basePriority = Number.isFinite(Number(options.priority)) ? Number(options.priority) : 50;
      const rescueReserve = parallel && effectiveConcurrency >= 8
        ? Math.min(8, Math.max(1, Math.ceil(effectiveConcurrency / 8)))
        : 0;
      const pieceConcurrency = options.startup === true
        ? Math.max(1, Math.min(22, effectiveConcurrency))
        : Math.max(1, effectiveConcurrency - rescueReserve);
      const pieces = core.splitRange(
        range.start,
        range.end,
        pieceConcurrency,
        parallel ? adaptiveMinChunk(settings, range.length, pieceConcurrency, preferredUrls.length) : Number.MAX_SAFE_INTEGER
      );
      const primaries = parallel ? assignPrimaries(preferredUrls, resolver, pieces.length) : [];
      const earlyHedge = createEarlyHedge(rescueReserve);
      const progressive = typeof options.onOrderedChunk === "function";
      const delivery = progressive && orderedDelivery(pieces, options.onOrderedChunk);
      let bytes = null;
      const results = await Promise.all(pieces.map(async (piece) => {
        const result = await downloadPiece(
          piece,
          resolver,
          options.signal,
          options.kind || "media",
          preferredFor(primaries[piece.index], preferredUrls),
          options.startup === true,
          basePriority - Math.min(20, piece.index),
          deadline,
          earlyHedge
        );
        if (progressive) await delivery.add(piece.index, result);
        else if (pieces.length === 1) bytes = takeBytes(result, range.length);
        else {
          // Only the winning request writes to the final range, including any resumed prefix.
          bytes ??= new Uint8Array(range.length);
          let offset = piece.start - range.start;
          for (const chunk of result.chunks) {
            bytes.set(chunk, offset);
            offset += chunk.byteLength;
          }
          result.chunks = null;
        }
        return result;
      }));
      if (progressive) await delivery.done();
      const totals = results.map((item) => item.total).filter(Number.isSafeInteger);
      if (totals.length && totals.some((value) => value !== totals[0])) throw new Error("不同 CDN 返回的文件总长度不一致");
      return {
        bytes,
        byteLength: range.length,
        pieceCount: pieces.length,
        streamed: progressive,
        total: totals[0] || null,
        hosts: [...new Set(results.map((item) => new URL(item.url).hostname))]
      };
    }

    async function downloadRange(range, resolver, options = {}) {
      if (!range || !Number.isSafeInteger(range.start) || !Number.isSafeInteger(range.end) || range.start < 0 || range.end < range.start || range.length !== range.end - range.start + 1 || range.length > 128 * 1024 * 1024) throw new RangeError("媒体 Range 非法或超过 128 MiB 安全上限");
      const controller = new AbortController();
      const parent = options.signal;
      const cancel = () => controller.abort(parent.reason || new DOMException("播放器已取消", "AbortError"));
      if (parent?.aborted) cancel(); else parent?.addEventListener("abort", cancel, {once:true});
      // Counted in shown time: a range waiting out the back/forward cache has not been slow.
      const stopTimer = parking.timeout(() => controller.abort(new DOMException("媒体分段总等待超时", "TimeoutError")), config().rangeTimeoutMs || 60000);
      try { return await performDownloadRange(range, resolver, {...options, signal: controller.signal}); }
      finally { stopTimer(); parent?.removeEventListener("abort", cancel); controller.abort(new DOMException("分段任务结束，取消同组残留下载", "AbortError")); }
    }

    return Object.freeze({ downloadRange, applySettings, getConcurrency: () => semaphore.limit });
  }

  root.__BILI_IDM_DOWNLOADER_FACTORY__ = Object.freeze({ createDownloader, createAutoConcurrency, autoConcurrency, parking });
})(globalThis);
