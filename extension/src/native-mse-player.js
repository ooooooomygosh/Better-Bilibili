(function installNativeMsePlayer(root) {
  "use strict";

  const core = root.__BILI_RANGE_CORE__;
  const sidxTools = root.__BILI_SIDX__;
  const resolverFactory = root.__BILI_CDN_RESOLVER_FACTORY__;
  const downloaderFactory = root.__BILI_IDM_DOWNLOADER_FACTORY__;
  if (!core || !sidxTools || !resolverFactory || !downloaderFactory || !root.MediaSource) return;

  const STARTUP_BUFFER_MIN_SECONDS = 2.5;
  // K14: with the first segment already in memory, or a link known to be fast.
  const STARTUP_BUFFER_FAST_SECONDS = 1.5;
  // The start-up throughput this page measured last over the network (see updateStartupProfile).
  let pageThroughputBps = 0;
  const STARTUP_BUFFER_MAX_SECONDS = 10;
  const STARTUP_RECOVERY_SECONDS = 6;
  const NATIVE_UI_BUFFER_SECONDS = 10;
  const NATIVE_UI_WAIT_MS = 45000;
  const STARTUP_PROTECTION_MS = 20000;
  // How long a wait for data reads as playing to the page (see readsAsPlaying).
  const HOLD_SHOWN_AS_PLAYING_MS = 1500;
  // A pause() made during a wait this close before Bilibili's player puts its own source in
  // place belongs to that switch (see sourceObserver): its reset pauses and changes the source
  // in one go. A pause the viewer pressed this close before an unrelated switch counts as the
  // switch's too.
  const SWITCH_PAUSE_MS = 300;
  // Seeks within this long of the last one wait and start together (see scheduleSeek).
  const SEEK_COALESCE_MS = 140;
  // When the browser's buffer quota is hit: the forward buffer is never brought below the
  // floor, and a full buffer with less than this ahead is a failure, not something to wait out.
  const QUOTA_AHEAD_FLOOR_SECONDS = 8;
  const QUOTA_FATAL_AHEAD_SECONDS = 10;
  // A session that finds its buffer full more than this many times (since it started or
  // last seeked, both tracks together) is given up after all.
  const QUOTA_MAX_WAITS = 8;
  // 平滑切换清晰度: how long the first fragment of the new quality may take to arrive before
  // the session is restarted with that quality instead, the way every change of quality
  // was made before.
  const QUALITY_PREPARE_TIMEOUT_MS = 20000;
  // 二级缓冲: segments the browser's buffer has no room for wait in memory, at most this much
  // for both tracks together; 64 MB for each GB the browser reports, 4 GB when it reports none.
  const RESERVE_MAX_MB = 512;
  const RESERVE_MB_PER_GB = 64;
  const IDLE_RELEASE_MS = 120000;
  const reserveLimitBytes = () => Math.min(RESERVE_MAX_MB, (Number(root.navigator?.deviceMemory) || 4) * RESERVE_MB_PER_GB) * 1024 * 1024;

  // How many seconds of video already played stay in the buffer, for a jump back. It was
  // thirty for every video (up to forty before a removal ran): at 4K that alone is 75 to
  // 100 MB, well past the 内存预算 the viewing policy plans the buffer ahead with. The policy
  // gives the buffer ahead most of the budget; a quarter of it is what the played part may
  // keep, between ten and thirty seconds. With the policy switched off it stays thirty.
  const BACK_BUFFER_MAX_SECONDS = 30;
  const BACK_BUFFER_MIN_SECONDS = 10;
  const BACK_BUFFER_BUDGET_SHARE = 0.25;
  function backBufferSeconds(settings, bytesPerSecond) {
    if (settings?.smartPolicy === false || !(bytesPerSecond > 0)) return BACK_BUFFER_MAX_SECONDS;
    const budget = (Number(settings?.memoryBudgetMB) || 64) * 1024 * 1024;
    return Math.max(BACK_BUFFER_MIN_SECONDS, Math.min(BACK_BUFFER_MAX_SECONDS, Math.floor(budget * BACK_BUFFER_BUDGET_SHARE / bytesPerSecond)));
  }

  function playbackDeadlineAt(segmentStart, currentTime, playbackRate, now = performance.now()) {
    const rate = Math.max(0.25, Math.abs(Number(playbackRate) || 1));
    return now + Math.max(0, (Number(segmentStart) - Number(currentTime)) * 1000 / rate);
  }

  // Bilibili's core keeps the position it saved when it last reloaded its own source (a
  // quality switch, or the retry it makes once BTR replaced the source) and seeks back to
  // it every time the element reports new metadata, until the video ends or the page
  // moves on. Every BTR session starts with new metadata, so after one such reload every
  // drag of the progress bar (each one then started a new session) and every quality switch
  // ended up back at that old position.
  // The moment of its last reload is known here, so its seek can be told from a viewer's
  // and undone. Kept across players: the retake after a fallback is a new player.
  let nativeRestore = { key: "", time: 0 };
  function rememberNativeRestore(key, time) {
    if (Number(time) >= 1) nativeRestore = { key, time: Number(time) };
  }
  const QUALITY_NAMES = Object.freeze({
    127: "8K", 126: "杜比视界", 125: "HDR", 120: "4K", 116: "1080P 60帧",
    112: "1080P 高码率", 80: "1080P", 74: "720P 60帧", 64: "720P",
    32: "480P", 16: "360P", 6: "240P"
  });

  function dashBody(playinfo) {
    return playinfo?.data?.dash ? playinfo.data : playinfo?.result?.dash ? playinfo.result : playinfo;
  }

  function mimeFor(representation, fallbackKind) {
    const mime = representation?.mimeType || representation?.mime_type || `${fallbackKind}/mp4`;
    const codecs = representation?.codecs || representation?.codec;
    return codecs ? `${mime}; codecs="${codecs}"` : mime;
  }

  function frameRate(representation) {
    const raw = String(representation?.frameRate || representation?.frame_rate || "0");
    if (!raw.includes("/")) return Number(raw) || 0;
    const [top, bottom] = raw.split("/").map(Number);
    return bottom ? top / bottom : 0;
  }

  function codecFamily(representation) {
    const codec = String(representation?.codecs || representation?.codec || "").toLowerCase();
    const codecId = Number(representation?.codecid || representation?.codec_id);
    if (codec.startsWith("av01") || codecId === 13) return "av1";
    if (codec.startsWith("hev1") || codec.startsWith("hvc1") || codecId === 12) return "hevc";
    if (codec.startsWith("avc1") || codecId === 7) return "avc";
    return "other";
  }

  function normalizeCodec(value) {
    return ["av1", "hevc", "avc"].includes(value) ? value : "";
  }

  // Upstream #29: native audio preference (newA: 0 ordinary, 1 Dolby, 2 Hi-Res).
  function normalizeAudio(value) {
    const audio = Math.trunc(Number(value)) || 0;
    return audio === 1 || audio === 2 ? audio : 0;
  }

  // Which codecs this machine decodes in hardware. MediaSource.isTypeSupported only says a
  // codec plays: a Mac before the M3, or a PC with an older graphics chip, plays AV1 in
  // software, and at 4K that takes most of a processor while HEVC next to it costs nothing.
  // navigator.mediaCapabilities.decodingInfo tells the two apart (powerEfficient). It
  // answers later, so it is asked ahead of time: for a sample of every codec family at
  // 1080p, 4K and 8K, 30 and 60 frames, one task after this file loads (askSamples: sixteen
  // calls cost ~1 ms, kept out of the document_start pass the parser waits on; the playinfo
  // is a second away), and for the streams of every
  // playinfo as soon as the page has it (warmDecodeInfo). Choosing a stream only reads what
  // has been answered by then.
  // decodeMeasured: answers for real streams, by codec, size and frame rate.
  // decodeSampled: answers for the samples, by codec, size tier and frame rate.
  const decodeMeasured = new Map();
  const decodeSampled = new Map();
  const decodeAsked = new Set();
  const frameTier = (representation) => (frameRate(representation) >= 50 ? 60 : 30);
  function sizeTier(representation) {
    // The longer side, so that a portrait video counts as what it is.
    const side = Math.max(Number(representation?.width) || 0, Number(representation?.height) || 0);
    return side > 4096 ? 4320 : side > 1920 ? 2160 : 1080;
  }
  const measuredKey = (representation) => `${codecFamily(representation)}:${Number(representation?.width) || 0}x${Number(representation?.height) || 0}:${frameTier(representation)}`;
  const sampledKey = (representation) => `${codecFamily(representation)}:${sizeTier(representation)}:${frameTier(representation)}`;

  function askDecodeInfo(representation, store, key) {
    const capabilities = root.navigator?.mediaCapabilities;
    if (typeof capabilities?.decodingInfo !== "function" || codecFamily(representation) === "other") return;
    const width = Number(representation?.width) || 0, height = Number(representation?.height) || 0;
    const asked = `${store === decodeSampled ? "sample" : "stream"}:${key}`;
    if (!width || !height || store.has(key) || decodeAsked.has(asked) || decodeAsked.size >= 512) return;
    decodeAsked.add(asked);
    try {
      return Promise.resolve(capabilities.decodingInfo({
        type: "media-source",
        video: { contentType: mimeFor(representation, "video"), width, height, bitrate: Math.max(1, Number(representation.bandwidth) || 0), framerate: frameRate(representation) || 30 }
      })).then((info) => {
        // A stream it does not play at all says nothing about hardware.
        if (info?.supported) store.set(key, info.powerEfficient === true);
      }, () => {});
    } catch (_error) { return undefined; }
  }

  const DECODE_SAMPLES = [
    ["avc1.640032", 1920, 1080, 4000000], ["avc1.640034", 3840, 2160, 16000000],
    ["hev1.1.6.L150.90", 1920, 1080, 4000000], ["hev1.1.6.L156.90", 3840, 2160, 16000000], ["hev1.1.6.L186.90", 7680, 4320, 40000000],
    ["av01.0.09M.08", 1920, 1080, 4000000], ["av01.0.13M.08", 3840, 2160, 16000000], ["av01.0.17M.08", 7680, 4320, 40000000]
  ];
  function sampleDecodeInfo() {
    const asked = [];
    for (const [codecs, width, height, bandwidth] of DECODE_SAMPLES) {
      for (const rate of [30, 60]) {
        const sample = { mimeType: "video/mp4", codecs, width, height, bandwidth, frameRate: String(rate) };
        const answer = askDecodeInfo(sample, decodeSampled, sampledKey(sample));
        if (answer) asked.push(answer);
      }
    }
    return asked;
  }
  function warmDecodeInfo(playinfo) {
    for (const representation of dashBody(playinfo)?.dash?.video || []) askDecodeInfo(representation, decodeMeasured, measuredKey(representation));
  }

  // What is known now, as one function of a stream: true (hardware), false (software) or
  // undefined (not answered). A player keeps the copy it was made with: an answer that
  // arrives while a video plays must not change its codec halfway.
  function decodeEfficiency() {
    const measured = new Map(decodeMeasured), sampled = new Map(decodeSampled);
    return (representation) => {
      const exact = measured.get(measuredKey(representation));
      return exact !== undefined ? exact : sampled.get(sampledKey(representation));
    };
  }

  // "默认" in the player's 播放策略 menu keeps AV1 > HEVC > AVC among the codecs this machine
  // decodes in hardware, and puts one known to decode in software behind them (in the same
  // order among themselves). Where nothing is known the order is the plain one. A codec
  // picked in that menu comes first whatever it costs; a quality that does not have it
  // falls back to the order above.
  function codecPriority(representation, preferredCodec = "", efficient = null) {
    const family = codecFamily(representation);
    if (preferredCodec && family === preferredCodec) return 8;
    const order = { av1: 3, hevc: 2, avc: 1, other: 0 }[family] || 0;
    return efficient?.(representation) === false ? order : order + 4;
  }

  function qualityLabel(representation) {
    const id = Number(representation?.id);
    const fps = frameRate(representation);
    if (QUALITY_NAMES[id]) {
      const label = QUALITY_NAMES[id];
      return fps >= 50 && !label.includes("60帧") && [120, 80, 64, 32, 16].includes(id)
        ? `${label} ${Math.round(fps)}帧`
        : label;
    }
    const height = Number(representation?.height) || 0;
    const label = height >= 2160 ? "4K" : height ? `${height}P` : `清晰度 ${id || "?"}`;
    return fps >= 50 ? `${label} ${Math.round(fps)}帧` : label;
  }

  function supported(representation, kind) {
    try { return MediaSource.isTypeSupported(mimeFor(representation, kind)); }
    catch (_error) { return false; }
  }

  // The height of each quality, for a quality this browser cannot play in the codecs given.
  const QUALITY_HEIGHTS = Object.freeze({ 127: 4320, 126: 2160, 125: 2160, 120: 2160, 116: 1080, 112: 1080, 80: 1080, 74: 720, 64: 720, 32: 480, 16: 360, 6: 240 });

  // preferredQuality is the quality chosen in the native menu, 0 for 自动. In 自动 the menu shows
  // the quality the native player picked itself (autoQuality, its realQ); the playinfo only
  // names the one it was asked for, which the native player soon leaves (#69). Without it the
  // quality already playing (currentId) stays, then the playinfo's own. preferredCodec is the
  // codec chosen there, "" for "默认". preferredAudio is the audio chosen there (see
  // normalizeAudio).
  // efficient: what decodeEfficiency() returned for this player, or nothing for the plain order.
  function selectRepresentations(playinfo, preferredQuality = 0, preferredCodec = "", preferredAudio = 0, autoQuality = 0, currentId = 0, efficient = null) {
    const body = dashBody(playinfo);
    const dash = body?.dash;
    if (!dash) throw new Error("页面没有 DASH 播放清单");
    const codec = normalizeCodec(preferredCodec);
    const byQuality = new Map();
    for (const representation of (dash.video || []).filter((item) => supported(item, "video"))) {
      const key = Number(representation.id) || `${Number(representation.height) || 0}-${Math.round(frameRate(representation))}`;
      const existing = byQuality.get(key);
      if (!existing || codecPriority(representation, codec, efficient) > codecPriority(existing, codec, efficient) ||
          (codecPriority(representation, codec, efficient) === codecPriority(existing, codec, efficient) && (Number(representation.bandwidth) || 0) > (Number(existing.bandwidth) || 0))) {
        byQuality.set(key, representation);
      }
    }
    const videos = Array.from(byQuality.values()).sort((a, b) =>
      (Number(b.height) || 0) - (Number(a.height) || 0) || frameRate(b) - frameRate(a) ||
      (Number(b.bandwidth) || 0) - (Number(a.bandwidth) || 0));
    // Dolby and Hi-Res sources keep their tracks in dash.dolby.audio / dash.flac.audio;
    // some of them have nothing in dash.audio at all, which used to fail the takeover.
    // Ordinary tracks stay preferred, like the native player's default.
    const audioOf = (list) => [].concat(list || []).filter((item) => supported(item, "audio"))
      .sort((a, b) => (Number(b.bandwidth) || 0) - (Number(a.bandwidth) || 0))[0];
    const picked = { 1: dash.dolby?.audio, 2: dash.flac?.audio }[normalizeAudio(preferredAudio)];
    const audio = audioOf(picked) || audioOf(dash.audio) || audioOf(dash.flac?.audio) || audioOf(dash.dolby?.audio);
    if (!videos.length || !audio) throw new Error("浏览器不支持清单中的视频或音频编码");
    const requestedQuality = Number(body?.quality || body?.qn) || 0;
    const byId = (quality) => (quality ? videos.find((item) => Number(item.id) === quality) : null);
    const chosen = Number(preferredQuality) || 0;
    const shown = chosen ? 0 : Number(autoQuality) || 0;
    // The quality shown, or the best this browser plays at or below its height.
    const shownHeight = shown ? Number((dash.video || []).find((item) => Number(item.id) === shown)?.height) || QUALITY_HEIGHTS[shown] || 0 : 0;
    const preferred = byId(chosen)
      || byId(shown)
      || (shownHeight ? videos.find((item) => (Number(item.height) || 0) <= shownHeight) : null)
      || (!chosen && !shown ? byId(Number(currentId) || 0) : null)
      || byId(requestedQuality)
      || videos.find((item) => (Number(item.height) || 0) <= 2160)
      || videos[0];
    return { audio, dash, preferred, videos };
  }

  function representationUrl(representation) {
    return String(representation?.baseUrl || representation?.base_url || "");
  }

  // The file without its node and signature: a refreshed playinfo names the same file again.
  function representationPath(representation) {
    try { return new URL(representationUrl(representation)).pathname; }
    catch (_error) { return representationUrl(representation); }
  }

  function sameRepresentation(left, right) {
    return Number(left?.id) === Number(right?.id)
      && codecFamily(left) === codecFamily(right)
      && representationPath(left) === representationPath(right);
  }

  function segmentBase(representation) {
    const base = representation?.segment_base || representation?.segmentBase || representation?.SegmentBase || {};
    const init = core.parseByteRange(base.initialization || base.Initialization || base.initialization_range);
    const index = core.parseByteRange(base.index_range || base.indexRange || base.IndexRange);
    if (!init || !index) throw new Error("播放清单缺少初始化或 SIDX 字节范围");
    return { init, index };
  }

  function waitEvent(target, successName, errorName = "error", signal = null) {
    return new Promise((resolve, reject) => {
      const abortReason = () => signal?.reason instanceof Error
        ? signal.reason
        : new DOMException("播放任务已取消", "AbortError");
      const success = () => { cleanup(); resolve(); };
      const failure = () => { cleanup(); reject(new Error(`${successName} 失败`)); };
      const aborted = () => { cleanup(); reject(abortReason()); };
      const cleanup = () => {
        target.removeEventListener(successName, success);
        target.removeEventListener(errorName, failure);
        signal?.removeEventListener("abort", aborted);
      };
      if (signal?.aborted) {
        reject(abortReason());
        return;
      }
      target.addEventListener(successName, success, { once: true });
      target.addEventListener(errorName, failure, { once: true });
      signal?.addEventListener("abort", aborted, { once: true });
    });
  }

  function isBufferedAt(sourceBuffer, time) {
    let ranges;
    try { ranges = sourceBuffer?.buffered; }
    catch (_error) { return false; }
    if (!ranges) return false;
    for (let index = 0; index < ranges.length; index += 1) {
      if (ranges.start(index) <= time + 0.25 && ranges.end(index) >= time - 0.25) return true;
    }
    return false;
  }

  function bufferedEndAt(sourceBuffer, time) {
    let ranges;
    try { ranges = sourceBuffer?.buffered; }
    catch (_error) { return time; }
    if (!ranges) return time;
    for (let index = 0; index < ranges.length; index += 1) {
      if (ranges.start(index) <= time + 0.25 && ranges.end(index) >= time - 0.25) return ranges.end(index);
    }
    return time;
  }

  function bufferedStart(sourceBuffer, fallback) {
    try { return sourceBuffer.buffered.length ? sourceBuffer.buffered.start(0) : fallback; }
    catch (_error) { return fallback; }
  }

  function kbpsAhead(track, from, seconds = 30) {
    let bytes = 0, duration = 0;
    const segments = track?.sidx?.segments;
    if (!segments?.length) return 0;
    for (let i = sidxTools.segmentIndexAt(segments, from); i < segments.length; i += 1) {
      const segment = segments.at(i);
      if (segment.endTime <= from) continue;
      if (segment.startTime >= from + seconds) break;
      bytes += Number(segment.length) || 0;
      duration += Number(segment.durationSeconds) || 0;
    }
    return duration > 0 ? Math.round(bytes * 8 / duration / 1000) : 0;
  }

  function mediaBytesPerSecond(track) {
    const segment = track?.sidx?.segments?.at(track.startupIndex);
    if (segment?.durationSeconds > 0 && segment?.length > 0) return segment.length / segment.durationSeconds;
    return Math.max(0, Number(track?.representation?.bandwidth) || 0) / 8;
  }

  // After a takeover, Bilibili keeps polling detached buffers. Answer with empty
  // ranges even after a hand-back, without changing buffers on other pages.
  let bufferedShimInstalled = false;
  let takeoverSeen = false;
  const ownSourceBuffers = new WeakSet();
  function installBufferedShim() {
    if (bufferedShimInstalled || !root.SourceBuffer) return;
    const descriptor = Object.getOwnPropertyDescriptor(root.SourceBuffer.prototype, "buffered");
    if (!descriptor?.get || !descriptor.configurable) return;
    bufferedShimInstalled = true;
    const emptyRanges = Object.freeze({
      length: 0,
      start() { throw new DOMException("空的缓冲区间", "IndexSizeError"); },
      end() { throw new DOMException("空的缓冲区间", "IndexSizeError"); }
    });
    Object.defineProperty(root.SourceBuffer.prototype, "buffered", {
      ...descriptor,
      get() {
        try {
          return descriptor.get.call(this);
        } catch (error) {
          if (error?.name === "InvalidStateError" && !ownSourceBuffers.has(this) && (takeoverSeen || document.querySelector('[data-btr-mse-active="true"]'))) return emptyRanges;
          throw error;
        }
      }
    });
  }

  // Bilibili's core keeps its own element listeners while BTR plays, and they run against
  // state it never finished initializing: its seek handler reads DVRWindow off a
  // representation info it only fills once its own stream starts, and its buffer checks read
  // 'updating' off a SourceBuffer that left its MediaSource. Both throw into the page on every
  // drag, where its own error reporter picks them up. While a takeover is active these two are
  // swallowed and counted for the diagnostic report; every other error, and every error while
  // Bilibili itself plays, is left untouched. A takeover counts from the moment page-hook.js
  // decides on it and stops the core's own downloads (leftoverGuard(true)), not only once the
  // element has changed hands: the core already throws on the page load in between.
  const nativeLeftovers = { suppressed: 0, last: "" };
  const NATIVE_LEFTOVER_RE = /DVRWindow|reading '?updating'?/;
  let leftoverGuardInstalled = false;
  let takeoverDecided = false;
  function installNativeErrorGuard() {
    if (leftoverGuardInstalled || typeof root.addEventListener !== "function") return;
    leftoverGuardInstalled = true;
    root.addEventListener("error", (event) => {
      if (!NATIVE_LEFTOVER_RE.test(String(event.message || ""))) return;
      let source = null;
      try { source = new URL(String(event.filename || "")); } catch (_error) { return; }
      if (!/(^|\.)hdslb\.com$/i.test(source.hostname) || !/\/player\//i.test(source.pathname)) return;
      if (!takeoverDecided && !document.querySelector('[data-btr-mse-active="true"]')) return;
      nativeLeftovers.suppressed += 1;
      nativeLeftovers.last = String(event.message || "").slice(0, 120);
      event.preventDefault();
      event.stopImmediatePropagation();
    }, true);
    // The same leftovers thrown inside the core's promise chains (its load path) arrive as
    // unhandled rejections, not error events: the error's own top frame has to be the core.
    root.addEventListener("unhandledrejection", (event) => {
      const reason = event.reason;
      if (!NATIVE_LEFTOVER_RE.test(String(reason?.message || ""))) return;
      let source = null;
      try { source = new URL(/\bat .*?\(?(https?:\/\/[^\s)]+?)(?::\d+){0,2}\)?$/m.exec(String(reason?.stack || ""))?.[1] || ""); } catch (_error) { return; }
      if (!/(^|\.)hdslb\.com$/i.test(source.hostname) || !/\/player\//i.test(source.pathname)) return;
      if (!takeoverDecided && !document.querySelector('[data-btr-mse-active="true"]')) return;
      nativeLeftovers.suppressed += 1;
      nativeLeftovers.last = String(reason.message).slice(0, 120);
      event.preventDefault();
      event.stopImmediatePropagation();
    }, true);
  }

  // Upstream #29: do not close the native MediaSource while its buffers are being created.
  const pageMediaSources = new Map();
  const ownMediaSources = new WeakSet();
  const NATIVE_SOURCE_WAIT_MS = 1000;
  let mediaSourceWatchInstalled = false;
  function isMediaSource(object) {
    return typeof root.MediaSource === "function" && object instanceof root.MediaSource;
  }
  function installMediaSourceWatch() {
    if (mediaSourceWatchInstalled || typeof root.URL?.createObjectURL !== "function") return;
    mediaSourceWatchInstalled = true;
    const createObjectURL = root.URL.createObjectURL;
    root.URL.createObjectURL = function (object) {
      const url = createObjectURL.apply(this, arguments);
      if (isMediaSource(object)) {
        pageMediaSources.set(url, object);
        if (pageMediaSources.size > 16) pageMediaSources.delete(pageMediaSources.keys().next().value);
      }
      return url;
    };
  }
  function pageSourceOf(video) {
    return (isMediaSource(video.srcObject) ? video.srcObject : null)
      || pageMediaSources.get(video.src) || pageMediaSources.get(video.currentSrc) || null;
  }
  // Bilibili's core is there but has not started its stream: its MediaSource is still to come.
  function nativeCoreStarting() {
    try {
      const core = root.player?.__core?.();
      if (typeof core?.getCorePlayer !== "function") return false;
      return !core.getCorePlayer()?.getActiveStream?.();
    } catch (_error) { return false; }
  }
  // The element gets its MediaSource from Bilibili's core a moment after it is in the page.
  function waitForPageSource(video, ms) {
    return new Promise((resolve) => {
      let observer = null;
      const finish = (source) => {
        clearTimeout(timer);
        observer?.disconnect();
        video.removeEventListener("loadstart", check);
        resolve(source);
      };
      const check = () => { const source = pageSourceOf(video); if (source) finish(source); };
      const timer = setTimeout(() => finish(null), ms);
      try {
        observer = new root.MutationObserver(check);
        observer.observe(video, { attributes: true, attributeFilter: ["src"] });
      } catch (_error) {}
      video.addEventListener("loadstart", check);
    });
  }
  // The player API can precede both its core and the menu's automatic quality.
  // Wait once per element, even if the native playlist arrives during the wait.
  const firstSources = new WeakMap();
  function pendingFirstSource(video) {
    if (firstSources.has(video)) return firstSources.get(video);
    if (!video || video.src || video.currentSrc || video.srcObject || typeof root.player?.__core !== "function") return null;
    try { if (root.player.__core()) return null; } catch (_error) { return null; }
    const pending = waitForPageSource(video, NATIVE_SOURCE_WAIT_MS).then(() => { firstSources.set(video, null); });
    firstSources.set(video, pending);
    return pending;
  }
  // A mounted core may still be creating its stream and buffers (#29).
  function nativeSourceSettled(video, waitForSource = false) {
    const source = pageSourceOf(video);
    if (!source) {
      if (!waitForSource || !nativeCoreStarting()) return null;
      const until = performance.now() + NATIVE_SOURCE_WAIT_MS;
      return waitForPageSource(video, NATIVE_SOURCE_WAIT_MS)
        .then((found) => (found ? settleSource(found, Math.max(150, until - performance.now())) : undefined));
    }
    return settleSource(source, NATIVE_SOURCE_WAIT_MS);
  }
  function settleSource(source, waitMs) {
    if (!source || ownMediaSources.has(source) || source.readyState !== "open" || source.sourceBuffers.length >= 2) return null;
    return new Promise((resolve) => {
      let grace = null, finished = false;
      const done = () => {
        if (finished) return;
        finished = true;
        clearTimeout(limit); clearTimeout(grace);
        source.sourceBuffers.removeEventListener("addsourcebuffer", added);
        source.removeEventListener("sourceclose", done);
        source.removeEventListener("sourceended", done);
        resolve();
      };
      const added = () => {
        if (source.sourceBuffers.length >= 2) done();
        else if (!grace) grace = setTimeout(done, 150);
      };
      const limit = setTimeout(done, waitMs);
      source.sourceBuffers.addEventListener("addsourcebuffer", added);
      source.addEventListener("sourceclose", done);
      source.addEventListener("sourceended", done);
    });
  }
  // A takeover failure is not evidence that the browser lacks this codec.
  const CODEC_FAILURE_KEYS = new Set(["enableHEVCError", "enableAV1Error", "decodeHEVCError", "decodeAV1Error", "bilibili_decode_error_obj"]);
  const codecFailures = { blocked: 0 };
  let codecFailureGuardInstalled = false;
  function installCodecFailureGuard() {
    const storage = root.Storage?.prototype;
    if (codecFailureGuardInstalled || typeof storage?.setItem !== "function") return;
    codecFailureGuardInstalled = true;
    const setItem = storage.setItem;
    storage.setItem = function (key, value) {
      if (CODEC_FAILURE_KEYS.has(String(key)) && document.querySelector('[data-btr-mse-active="true"]')) {
        codecFailures.blocked += 1;
        return;
      }
      return setItem.apply(this, arguments);
    };
    try {
      if (root.localStorage.getItem("BTR.codecFailuresCleared") !== "1") {
        for (const key of CODEC_FAILURE_KEYS) {
          root.localStorage.removeItem(key); root.sessionStorage.removeItem(key);
        }
        setItem.call(root.localStorage, "BTR.codecFailuresCleared", "1");
      }
    } catch (_error) {}
  }

  // ---- Page-level start path (WP-1). Everything below outlives a single player: the page
  // knows its playinfo long before Bilibili's player mounts, and a retake, a seek or a quality
  // fallback starts a new player or session that wants the same bytes.

  // A file is known by its name: the same file has other hosts and paths (relays) and fresh
  // signatures, and each quality, codec and audio track is a file of its own (as in
  // native-range-transport.js).
  function fileKeyOf(representation) {
    const address = representationUrl(representation);
    try { const path = new URL(address).pathname; return path.slice(path.lastIndexOf("/") + 1) || address; }
    catch (_error) { return address; }
  }

  // Bytes fetched ahead of a session: the head of the first segment that came with the index
  // (K2) and the warm start's first seconds (K1). A session reads them before it asks the
  // network; ranges still on their way are waited for instead of being asked for twice.
  const PAGE_CACHE_BYTES = 8 * 1024 * 1024;
  const pageRanges = typeof core.createRangeCache === "function" ? core.createRangeCache(PAGE_CACHE_BYTES)
    : { get: () => null, prefixView: () => null, prefixLength: () => 0, put() {}, size: 0 };
  const pendingRanges = new Map();
  function registerPending(file, start, end, promise) {
    let list = pendingRanges.get(file);
    if (!list) pendingRanges.set(file, list = new Set());
    const entry = { start, end, promise: promise.catch(() => {}) };
    list.add(entry);
    entry.promise.then(() => {
      list.delete(entry);
      if (!list.size && pendingRanges.get(file) === list) pendingRanges.delete(file);
    });
  }
  function untilAborted(promise, signal) {
    if (!signal) return promise;
    if (signal.aborted) return Promise.reject(signal.reason instanceof Error ? signal.reason : new DOMException("播放任务已取消", "AbortError"));
    return new Promise((resolve, reject) => {
      const aborted = () => reject(signal.reason instanceof Error ? signal.reason : new DOMException("播放任务已取消", "AbortError"));
      signal.addEventListener("abort", aborted, { once: true });
      promise.then(resolve, reject).finally(() => signal.removeEventListener("abort", aborted));
    });
  }
  async function awaitPending(file, start, end, signal) {
    const overlapping = [...(pendingRanges.get(file) || [])].filter((entry) => entry.start <= end && entry.end >= start);
    if (overlapping.length) await untilAborted(Promise.all(overlapping.map((entry) => entry.promise)), signal);
  }

  // One resolver per representation for the whole page: the warm start, every session and
  // every retake ask the same nodes for the same file, and what one of them measured (the
  // header race's winner above all) is what the next one starts from.
  const sharedResolvers = new WeakMap();
  // The API and native playlists have distinct objects and signatures. Share only
  // host/path measurements for the two warmed files, never URLs or failures.
  const warmRoutes = new Map();
  function resolverFor(representation, getSettings, bans) {
    const kept = representation && typeof representation === "object" ? sharedResolvers.get(representation) : null;
    if (kept && kept.bans === (bans || null)) return kept.resolver;
    const settingsOf = () => core.normalizeSettings(getSettings());
    const resolver = resolverFactory.createResolver(representation, () => settingsOf().mode, bans, () => settingsOf().customHosts,
      undefined, warmRoutes.get(fileKeyOf(representation)));
    if (representation && typeof representation === "object") sharedResolvers.set(representation, { bans: bans || null, resolver });
    return resolver;
  }

  // K2: init and index in one request (they are contiguous in Bilibili's segment_base), and at
  // a start from zero the first media bytes with them, half a second of the stream's bitrate,
  // 64-256 KiB: the first segment's head then needs no request of its own.
  const HEAD_MIN_BYTES = 64 * 1024;
  const HEAD_MAX_BYTES = 256 * 1024;
  const COMBINED_HEADER_MAX_BYTES = 2 * 1024 * 1024;
  function headBytesFor(representation, durationSeconds) {
    const bytesPerSecond = Math.max(0, Number(representation?.bandwidth) || 0) / 8;
    const head = Math.max(HEAD_MIN_BYTES, Math.min(HEAD_MAX_BYTES, Math.round(bytesPerSecond * 0.5)));
    // A file that may be shorter than the request would fail its range check (and count
    // against a good node): no head for a very short stream.
    const estimate = bytesPerSecond * Math.max(0, Number(durationSeconds) || 0);
    return estimate >= head * 4 ? head : 0;
  }
  const headerKeyOf = (kind, representation) => `${kind}:${Number(representation?.id) || 0}:${codecFamily(representation)}:${fileKeyOf(representation)}`;
  async function fetchHeaders(kind, representation, resolver, downloader, signal, headBytes) {
    const ranges = segmentBase(representation);
    const start = Math.min(ranges.init.start, ranges.index.start);
    const end = Math.max(ranges.init.end, ranges.index.end);
    let initialization, indexBytes;
    if (end - start + 1 <= COMBINED_HEADER_MAX_BYTES) {
      let combined = null, last = end;
      if (headBytes > 0) {
        last = end + headBytes;
        try {
          combined = await downloader.downloadRange({ start, end: last, length: last - start + 1 }, resolver, { signal, parallel: false, kind: "meta" });
        } catch (error) {
          if (signal?.aborted || error?.name === "AbortError") throw error;
          last = end;
        }
      }
      if (!combined) combined = await downloader.downloadRange({ start, end, length: end - start + 1 }, resolver, { signal, parallel: false, kind: "meta" });
      const bytes = combined.bytes;
      initialization = bytes.slice(ranges.init.start - start, ranges.init.end - start + 1);
      indexBytes = bytes.subarray(ranges.index.start - start, ranges.index.end - start + 1);
      if (last > end && Number.isSafeInteger(combined.total) && bytes.byteLength > end - start + 1) {
        pageRanges.put(fileKeyOf(representation), end + 1, bytes.subarray(end - start + 1), combined.total);
      }
    } else {
      [initialization, indexBytes] = await Promise.all([
        downloader.downloadRange(ranges.init, resolver, { signal, parallel: false, kind: "meta" }).then((result) => result.bytes),
        downloader.downloadRange(ranges.index, resolver, { signal, parallel: false, kind: "meta" }).then((result) => result.bytes)
      ]);
    }
    signal?.throwIfAborted?.();
    const parsed = sidxTools.parseSidx(indexBytes, ranges.index.start, true);
    if (!parsed?.segments?.length) throw new Error(`${kind === "video" ? "视频" : "音频"} SIDX 解析失败`);
    return { initialization, sidx: parsed };
  }
  // The initialization segment and the index of a file never change, and a later session
  // often plays the same file again (a replay, a seek that restarts, a switch back to an
  // earlier quality): one load per file and page, shared by whoever asks while it runs. A load
  // cancelled by the one who started it is started again for the others.
  const headerLoads = new Map();
  const headersDone = new Set();
  async function loadHeadersShared(kind, representation, resolver, downloader, signal, headBytes = 0, attempt = 0) {
    const key = headerKeyOf(kind, representation);
    let entry = headerLoads.get(key);
    if (!entry) {
      entry = fetchHeaders(kind, representation, resolver, downloader, signal, headBytes);
      headerLoads.set(key, entry);
      entry.then(() => headersDone.add(key), () => { if (headerLoads.get(key) === entry) headerLoads.delete(key); });
      while (headerLoads.size > 32) {
        const oldest = headerLoads.keys().next().value;
        headerLoads.delete(oldest);
        headersDone.delete(oldest);
      }
    }
    try {
      return await untilAborted(entry, signal);
    } catch (error) {
      if (signal?.aborted) throw error;
      if (error?.name === "AbortError" && attempt < 2) return loadHeadersShared(kind, representation, resolver, downloader, signal, headBytes, attempt + 1);
      throw error;
    }
  }

  // Limit downloads through hydration so the player and page can load together.
  // A stall lifts the budget at once.
  const BUDGET_CONNECTIONS = 4;
  const BUDGET_START_HOSTS = 3;
  const BUDGET_EARLY_AHEAD_SECONDS = 10;
  const BUDGET_AFTER_HYDRATION_MS = 1000;
  const BUDGET_EARLY_MAX_MS = 6000;
  const startupBudget = (() => {
    const listeners = new Set();
    let phase = "startup", reason = "", timer = null, observer = null;
    const hydrated = () => { try { return root.document?.documentElement?.hasAttribute?.("data-btr-hydrated") === true; } catch (_error) { return false; } };
    function enter(next, why) {
      if (phase === next || phase === "normal") return;
      phase = next;
      reason = why;
      if (next === "normal") {
        clearTimeout(timer);
        observer?.disconnect();
        observer = null;
      }
      for (const listener of listeners) { try { listener(phase, why); } catch (_error) {} }
    }
    function afterHydration() {
      if (phase !== "early") return;
      if (hydrated()) {
        clearTimeout(timer);
        timer = setTimeout(() => enter("normal", "hydrated"), BUDGET_AFTER_HYDRATION_MS);
        return;
      }
      if (observer || typeof root.MutationObserver !== "function" || !root.document?.documentElement) return;
      observer = new root.MutationObserver(() => {
        if (!hydrated()) return;
        observer?.disconnect();
        observer = null;
        afterHydration();
      });
      observer.observe(root.document.documentElement, { attributes: true, attributeFilter: ["data-btr-hydrated"] });
    }
    return Object.freeze({
      phase: () => phase,
      reason: () => reason,
      connections: () => (phase === "normal" ? Infinity : BUDGET_CONNECTIONS),
      hosts: () => (phase === "startup" ? BUDGET_START_HOSTS : undefined),
      // startupTarget: the seconds the start waits for; two more cover the segment boundary.
      aheadCap: (startupTarget) => (phase === "startup" ? Math.max(4, (Number(startupTarget) || 6) + 2)
        : phase === "early" ? BUDGET_EARLY_AHEAD_SECONDS : Infinity),
      firstFrame() {
        if (phase !== "startup") return;
        enter("early", "first frame");
        timer = setTimeout(() => enter("normal", "time"), BUDGET_EARLY_MAX_MS);
        afterHydration();
      },
      lift(why = "lifted") { enter("normal", why); },
      subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); }
    });
  })();

  // Short visits (WP-1 step 6): in 自动 the buffer ahead grows with watch time, RAMP_AHEAD_SECONDS
  // for the first RAMP_WATCH_SECONDS watched, then the configured length. At 4K the default
  // 35-48 s ahead was 50-100 MB pulled in the first minute, most of it wasted by readers who
  // leave after ten seconds. A stall lifts the ramp at once. Kept per video for the page.
  const RAMP_AHEAD_SECONDS = 15;
  const RAMP_WATCH_SECONDS = 30;
  const ramp = { key: "", watched: 0, lastTime: null, lifted: false };
  function rampFor(key) {
    if (ramp.key !== key) Object.assign(ramp, { key, watched: 0, lastTime: null, lifted: false });
    return ramp;
  }
  function rampAhead(key) {
    const state = rampFor(key);
    return state.lifted || state.watched >= RAMP_WATCH_SECONDS ? Infinity : RAMP_AHEAD_SECONDS;
  }

  // The decodingInfo answers for the samples (sampleDecodeInfo) come within milliseconds; the
  // warm start waits for them, at most this long, so it picks the codec the player will.
  const DECODE_READY_MS = 150;
  let decodeSamples = null;
  // The samples are asked once: by the timer set when this file loads, or by the first caller
  // that needs the answers before it.
  function askSamples() {
    if (!decodeSamples) decodeSamples = sampleDecodeInfo();
    return decodeSamples;
  }
  function decodeReady() {
    return Promise.race([Promise.allSettled(askSamples()), new Promise((resolve) => setTimeout(resolve, DECODE_READY_MS))]);
  }

  // Warm the first seconds within limitBytes. Only headers may precede bridge
  // confirmation. Leave a connection free and cancel unused ranges at takeover.
  const WARM_SECONDS = 2.5;
  const WARM_CONNECTIONS = Object.freeze({ video: 2, audio: 1 });
  // A warm download long enough to say how fast the link is.
  const WARM_MEASURE_MIN_BYTES = 256 * 1024;
  // Files whose warm media range arrived (K14 counts only those as a start from memory), and
  // the media ranges still on their way.
  const warmFiles = new Set();
  const warmJobs = new Set();
  // Set once a player has chosen: a warm start whose media was still waiting (for the bridge)
  // starts none, the player fetches its start itself by then.
  let warmClosed = false;
  function releaseWarm(files, time) {
    warmClosed = true;
    for (const job of warmJobs) {
      if (files.includes(job.file) && time >= job.from - 0.25 && time < job.to) continue;
      job.controller.abort(new DOMException("播放器选了别的清晰度或位置，预热已取消", "AbortError"));
      warmJobs.delete(job);
    }
  }
  function warmStart(options) {
    const { playinfo, downloader, signal } = options;
    const getSettings = options.getSettings || (() => ({}));
    const limit = Math.max(0, Number(options.limitBytes) || 4 * 1024 * 1024);
    const startTime = Math.max(0, Number(options.startTime) || 0);
    const preferredQuality = Math.max(0, Number(options.preferredQuality) || 0);
    const selection = selectRepresentations(playinfo, preferredQuality, options.preferredCodec || "", Number(options.preferredAudio) || 0,
      preferredQuality ? 0 : Math.max(0, Number(options.autoQuality) || 0), 0, decodeEfficiency());
    const duration = Number(selection.dash?.duration) || 0;
    const tracks = [["audio", selection.audio], ["video", selection.preferred]];
    const done = (async () => {
      warmRoutes.clear();
      for (const [, item] of tracks) warmRoutes.set(fileKeyOf(item), new Map());
      const resolvers = tracks.map(([, representation]) => resolverFor(representation, getSettings, options.cdnBans));
      const headers = await Promise.all(tracks.map(([kind, representation], index) => loadHeadersShared(kind, representation, resolvers[index], downloader, signal,
        startTime < 0.5 ? headBytesFor(representation, duration) : 0)));
      let spent = 0;
      for (const [index, [, representation]] of tracks.entries()) {
        const ranges = segmentBase(representation);
        spent += ranges.index.end - Math.min(ranges.init.start, ranges.index.start) + 1;
        headers[index].file = fileKeyOf(representation);
        spent += pageRanges.prefixLength(headers[index].file, ranges.index.end + 1, ranges.index.end + HEAD_MAX_BYTES);
      }
      // The span of each track that covers the warm seconds, less what the head already holds.
      const spans = headers.map((header) => {
        const segments = header.sidx.segments;
        let at = sidxTools.segmentIndexAt(segments, startTime);
        const first = segments.at(at);
        if (!first) return null;
        let last = first;
        while (++at < segments.length) {
          const next = segments.at(at);
          if (next.startTime >= startTime + WARM_SECONDS) break;
          last = next;
        }
        const kept = pageRanges.prefixLength(header.file, first.start, last.end);
        return first.start + kept <= last.end ? { start: first.start + kept, end: last.end, from: first.startTime, to: last.endTime } : null;
      });
      // Audio is small and needed as much as video: it goes first, video gets what is left.
      let left = Math.max(0, limit - spent);
      const plan = spans.map((span) => {
        if (!span || left <= 0) return null;
        const end = Math.min(span.end, span.start + left - 1);
        left -= end - span.start + 1;
        return { start: span.start, end, length: end - span.start + 1, from: span.from, to: span.to };
      });
      if (!plan.some(Boolean)) return spent;
      await untilAborted(Promise.resolve(options.confirmed), signal);
      if (warmClosed) return spent;
      const mediaStartedAt = performance.now();
      const work = plan.map((range, index) => {
        if (!range) return Promise.resolve(0);
        const [kind] = tracks[index];
        const file = headers[index].file;
        const controller = new AbortController();
        const job = { file, from: Number(range.from) || 0, to: Number(range.to) || Infinity, controller };
        const abort = () => controller.abort(signal.reason);
        if (signal?.aborted) abort(); else signal?.addEventListener("abort", abort, { once: true });
        warmJobs.add(job);
        const pending = downloader.downloadRange({ start: range.start, end: range.end, length: range.length }, resolvers[index], {
          signal: controller.signal, parallel: true, maxConcurrency: WARM_CONNECTIONS[kind], kind, priority: 90, explore: false, maxHosts: startupBudget.hosts()
        }).then((result) => {
          if (Number.isSafeInteger(result.total)) pageRanges.put(file, range.start, result.bytes, result.total, { takeOwnership: true });
          warmFiles.add(file);
          return range.length;
        }).finally(() => {
          warmJobs.delete(job);
          signal?.removeEventListener("abort", abort);
        });
        registerPending(file, range.start, range.end, pending);
        // A range the player did not want counts as nothing fetched, not as a failure.
        return pending.catch((error) => {
          if (controller.signal.aborted && !signal?.aborted) return 0;
          throw error;
        });
      });
      const media = (await Promise.all(work)).reduce((sum, value) => sum + value, 0);
      // What the link carried, over the warm start's few connections: a floor for the start
      // that follows (K14), never memory speed.
      const elapsed = (performance.now() - mediaStartedAt) / 1000;
      if (media >= WARM_MEASURE_MIN_BYTES && elapsed > 0) pageThroughputBps = media / Math.max(0.05, elapsed);
      return media + spent;
    })();
    done.catch(() => {});
    return { video: selection.preferred, audio: selection.audio, done };
  }

  function createNativePlayer(options) {
    const getSettings = options.getSettings;
    // K15: the normalized settings, made once per settings object and viewing-policy revision.
    // They were rebuilt (and the viewing policy run again) on every timeupdate, every buffer
    // check and for every segment.
    let cfgRaw = null, cfgRevision = -1, cfgValue = null;
    function cfg() {
      const raw = getSettings();
      const revision = root.__BTR_FLOW_POLICY__?.revision || 0;
      if (raw !== cfgRaw || revision !== cfgRevision || !cfgValue) {
        cfgRaw = raw;
        cfgRevision = revision;
        cfgValue = core.normalizeSettings(raw);
      }
      return cfgValue;
    }
    const video = options.container.querySelector("video");
    if (!video) throw new Error("没有找到 B 站原生 video 元素");
    let currentPlayinfo = options.playinfo;
    let preferredQuality = Math.max(0, Math.trunc(Number(options.preferredQuality)) || 0);
    let preferredCodec = normalizeCodec(options.preferredCodec);
    const preferredAudio = normalizeAudio(options.preferredAudio);
    // In 自动, the quality the native player shows (see selectRepresentations).
    let autoQuality = Math.max(0, Math.trunc(Number(options.autoQuality)) || 0);
    // Asked for the streams of later playinfos too; this player chooses by what is known now.
    warmDecodeInfo(currentPlayinfo);
    const efficient = decodeEfficiency();
    let selection = selectRepresentations(currentPlayinfo, preferredQuality, preferredCodec, preferredAudio, autoQuality, 0, efficient);
    // The two representation objects the running session downloads from. Its resolvers keep
    // reading them, so fresh addresses always go into these two and never into a newer
    // selection's copies.
    let selectedVideo = selection.preferred;
    let selectedAudio = selection.audio;
    let sessionStarts = 0;
    let sessionRequests = 0;
    let session = null;
    let destroyed = false;
    let nativeUiReady = typeof options.isNativeUiReady !== "function";
    let uiBufferLimit = 0;
    const uiWaitUntil = performance.now() + NATIVE_UI_WAIT_MS;
    let seekTimer = null;
    let seekAgain = false;
    let seekReloads = 0;
    let seekRequestedAt = 0;
    let nativeRestoresUndone = 0;
    const restoreKey = options.identity?.key || representationPath(selection.preferred) || "";
    if (nativeRestore.key !== restoreKey) nativeRestore = { key: restoreKey, time: 0 };
    let seekStartedAt = 0;
    let seekSettledAt = 0;
    let lastSeekMs = 0;
    let stallsAfterSeek = 0;
    let endedAt = 0;
    function noteSeekSettled() {
      if (!seekStartedAt) return;
      lastSeekMs = performance.now() - seekStartedAt;
      seekStartedAt = 0;
      seekSettledAt = performance.now();
      stallsAfterSeek = 0;
      note("seek settled", `${Math.round(lastSeekMs)} ms`);
    }
    // Headers are loaded once per file and page (loadHeadersShared). This controller ends the
    // loads this player started ahead of its sessions, when it goes.
    const headerController = new AbortController();
    const timeline = [];
    function note(what, detail = "") {
      timeline.push({ at: Math.round(performance.now()), time: Math.round((Number(video.currentTime) || 0) * 10) / 10, what, detail: String(detail) });
      if (timeline.length > 120) timeline.shift();
    }
    const eventController = new AbortController();
    // The viewer's position and intent, as last seen while our source was on the element.
    // Bilibili's player can put its own source for the same video in place at any time, and
    // the element then reads that source's zero and is paused, whatever the viewer had (#54).
    const lastSeen = { time: 0, playing: false };
    // When a pause() made during a wait for data last took back the wish to play.
    let heldPauseAt = -Infinity;
    const sourceObserver = new MutationObserver(() => {
      const candidate = session;
      if (destroyed || !candidate || candidate.disposed || video.src === candidate.objectUrl) return;
      if (candidate.externalSourceDetected) return;
      candidate.externalSourceDetected = true;
      // Bilibili's player pauses the element right before it puts its own source in place.
      // That pause belongs to the switch: read as the viewer's, the retake stayed paused at
      // zero while Bilibili went on showing the video playing (#65). A playing element's own
      // "pause" of that reset never comes in Chrome: the load of the new source drops it.
      const sincePause = performance.now() - heldPauseAt;
      if (sincePause < SWITCH_PAUSE_MS) {
        lastSeen.playing = true;
        note("pause taken as the switch's", `${Math.round(sincePause)} ms before the new source`);
      }
      rememberNativeRestore(restoreKey, lastSeen.time);
      candidate.controller.abort(new DOMException("B站原生播放器正在切换媒体源", "AbortError"));
      clearInterval(candidate.timer);
      clearTimeout(candidate.endRetryTimer);
      sourceObserver.disconnect();
      options.onNativeSourceChange?.({ src: video.currentSrc || video.src || "" });
    });
    const original = {
      src: video.currentSrc || video.src || "",
      srcAttribute: video.getAttribute("src"),
      volume: video.volume,
      muted: video.muted,
      playbackRate: video.playbackRate,
      currentTime: Number(video.currentTime) || 0,
      wasPaused: video.paused
    };

    // Bilibili's play button reads video.paused. While the element waits for data the viewer
    // means to play (the start, a refill, a drag), BTR holds it paused, and the button showed
    // ▶ until the wait was over. To the page the element reads as playing then; BTR itself
    // always reads the real state (elementPaused). A pause() from the page during such a wait
    // would find the element paused already and change nothing, so it records the viewer's
    // pause and tells the page.
    // What the element answers now (its own, or one the page already put in place) is what
    // BTR reads and what comes back when the player goes.
    const ownPaused = Object.getOwnPropertyDescriptor(video, "paused");
    const ownPause = Object.getOwnPropertyDescriptor(video, "pause");
    const ownPlay = Object.getOwnPropertyDescriptor(video, "play");
    let pausedSource = null;
    for (let target = video; target && !pausedSource; target = Object.getPrototypeOf(target)) {
      pausedSource = Object.getOwnPropertyDescriptor(target, "paused") || null;
    }
    const realPaused = pausedSource?.get;
    const realPause = video.pause;
    const realPlay = video.play;
    const reportsIntent = typeof realPaused === "function" && typeof realPause === "function" && typeof realPlay === "function"
      && ownPaused?.configurable !== false && ownPause?.configurable !== false && ownPlay?.configurable !== false;
    const elementPaused = () => (reportsIntent ? realPaused.call(video) : video.paused);
    const pauseElement = () => (reportsIntent ? realPause.call(video) : video.pause());
    function holdingForPlay() {
      const candidate = session;
      return Boolean(candidate && sessionIsCurrent(candidate) && !candidate.externalSourceDetected
        && (!candidate.playbackActivated || candidate.recovering) && candidate.resumeWanted && elementPaused());
    }
    // Only for a moment, though. Bilibili's player reads video.paused when it hears "pause";
    // while the element read as playing it showed the video playing and kept its danmaku
    // running over a picture that did not move, for as long as a slow wait took. A wait that
    // takes longer than a start or a drag usually does is shown for what it is (see
    // beginHold); once the data is in, the video plays on by itself and the page hears that.
    function readsAsPlaying() {
      return holdingForPlay() && performance.now() - session.holdStartedAt < HOLD_SHOWN_AS_PLAYING_MS;
    }
    // While the start loads, Bilibili's core and other scripts play and pause the element too,
    // so a play or pause then is the viewer's only right after a click or a key press. The
    // core starts the element by itself when it hears that the element can play (its autoplay,
    // seen on a real page), also within seconds of a click: a call made while the page handles
    // one of the element's own events is not the viewer's.
    const viewerActed = () => root.navigator?.userActivation?.isActive ?? true;
    const VIEWER_INPUT = /^(click|dblclick|key(down|up|press)|pointer(down|up)|mouse(down|up)|touch(start|end))$/;
    function viewersCall() {
      const current = root.event;
      if (current?.isTrusted && current.target === video && !VIEWER_INPUT.test(current.type)) return false;
      return viewerActed();
    }
    // A viewer who paused while the start loaded means the video to stay paused once it is
    // ready, and the core's autoplay used to start it anyway (#61).
    function holdsBackPlay() {
      const candidate = session;
      return Boolean(candidate && sessionIsCurrent(candidate) && !candidate.playbackActivated
        && !candidate.resumeWanted && candidate.viewerPaused && !viewersCall());
    }
    if (reportsIntent) {
      Object.defineProperty(video, "paused", { configurable: true, get: () => elementPaused() && !readsAsPlaying() });
      Object.defineProperty(video, "pause", {
        configurable: true,
        writable: true,
        value() {
          if (!holdingForPlay()) return pauseElement();
          // While the start loads, a pause() is the viewer's only right after a click or a key
          // press, as for play(). Bilibili's core pauses the element then too: right before
          // it puts its own source in place (#65), and when it puts back the state it had saved.
          if (!session.playbackActivated && !viewersCall()) {
            note("pause not the viewer's", root.event?.type || "no event");
            return;
          }
          const shown = readsAsPlaying();
          heldPauseAt = performance.now();
          session.resumeWanted = false;
          session.viewerPaused = true;
          if (shown) video.dispatchEvent(new Event("pause"));
        }
      });
      Object.defineProperty(video, "play", {
        configurable: true,
        writable: true,
        value() {
          if (!holdsBackPlay()) return realPlay.apply(video, arguments);
          note("play held back", "paused by the viewer during the start");
          // What the browser answers a play() that a pause interrupted.
          return Promise.reject(new DOMException("The play() request was interrupted by a call to pause().", "AbortError"));
        }
      });
    }
    function releaseElement() {
      if (!reportsIntent) return;
      if (ownPaused) Object.defineProperty(video, "paused", ownPaused);
      else delete video.paused;
      if (ownPause) Object.defineProperty(video, "pause", ownPause);
      else delete video.pause;
      if (ownPlay) Object.defineProperty(video, "play", ownPlay);
      else delete video.play;
    }
    // The page's downloader when page-hook.js passes one (the warm start used it, so its
    // connections and measurements carry over); otherwise one of its own.
    const downloader = options.downloader || downloaderFactory.createDownloader({
      getSettings,
      nativeFetch: options.nativeFetch,
      onTransfer: options.onTransfer,
      connectionCap: startupBudget.connections
    });
    // A budget phase that ends lets the downloads widen at once, not at the next range.
    const stopBudgetWatch = startupBudget.subscribe(() => {
      downloader.applySettings?.();
      if (session && sessionIsCurrent(session)) ensureBuffer(session);
    });

    function sessionIsCurrent(candidate) {
      return !destroyed && session === candidate && !candidate.disposed && !candidate.externalSourceDetected;
    }

    function presentedVideo() {
      const boundary = session?.qualityBoundary;
      if (boundary && video.currentTime < boundary.time) return boundary.previous;
      return selectedVideo;
    }

    function publishState(extra = {}) {
      const ahead = session?.tracks?.length ? Math.max(0, Math.min(...session.tracks.map(t => bufferedEndAt(t.sourceBuffer, Number(video.currentTime) || 0))) - (Number(video.currentTime) || 0)) : 0;
      root.__BTR_FLOW_POLICY__?.observe(video, selectedVideo, { ahead, audioBitrate: selectedAudio?.bandwidth });
      const current = Number(video.currentTime) || 0;
      options.onState?.({
        mode: cfg().mode,
        playerState: session?.fatal ? "error" : video.ended ? "ended" : session?.recovering ? "buffering" : session?.playbackActivated ? "ready" : "loading",
        quality: qualityLabel(presentedVideo()),
        codec: codecFamily(presentedVideo()),
        bufferedAhead: session?.tracks?.length
          ? Math.max(0, Math.min(...session.tracks.map((track) => bufferedEndAt(track.sourceBuffer, current))) - current)
          : 0,
        startupTargetSeconds: session?.startupTargetSeconds || 0,
        startupThroughputBps: session?.startupThroughputBps || 0,
        mediaBytesPerSecond: session?.mediaBytesPerSecond || 0,
        startupWaitingEvents: session?.startupWaitingEvents || 0,
        cdnHosts: nodeHealth(),
        ...extra
      });
    }

    // The resolvers' node list parses dozens of addresses; it was built four and more times a
    // second for counters that go out once a second (K15). Once a second is enough.
    let healthAt = -Infinity, healthSession = null, health = [];
    function nodeHealth() {
      const now = performance.now();
      if (session === healthSession && now - healthAt < 1000) return health;
      healthAt = now;
      healthSession = session;
      const resolvers = session ? [session.videoResolver, session.audioResolver] : [];
      health = resolvers.flatMap((resolver) => resolver.status?.() || []);
      return health;
    }

    // A stall or a rebuffer: the start-up budget and the short-visit ramp give way at once.
    function liftStartCaps(why) {
      startupBudget.lift(why);
      const state = rampFor(restoreKey);
      if (!state.lifted) {
        state.lifted = true;
        note("buffer ramp lifted", why);
      }
    }

    async function queuedSourceOperation(candidate, track, operation) {
      const next = track.operation.catch(() => {}).then(async () => {
        if (!sessionIsCurrent(candidate)) return;
        if (track.sourceBuffer.updating) await waitEvent(track.sourceBuffer, "updateend", "error", candidate.controller.signal);
        if (!sessionIsCurrent(candidate)) return;
        return operation();
      });
      track.operation = next;
      return next;
    }

    function append(candidate, track, bytes, signal) {
      return queuedSourceOperation(candidate, track, async () => {
        if (signal.aborted) return;
        try {
          track.sourceBuffer.appendBuffer(bytes);
        } catch (error) {
          // The browser caps how much a SourceBuffer holds (about 150 MB of video in
          // Chromium), which a 4K video can reach at the default 45 seconds ahead
          // (预缓冲时长), and lower qualities at 90 or 180. Freeing played data and asking
          // for less ahead keeps the video playing; failing the append here would hand the
          // whole video back to Bilibili.
          if (error?.name !== "QuotaExceededError") throw error;
          const current = Number(video.currentTime) || 0;
          const ahead = Math.max(0, bufferedEndAt(track.sourceBuffer, current) - current);
          candidate.bufferAheadLimit = Math.max(QUOTA_AHEAD_FLOOR_SECONDS, Math.min(candidate.bufferAheadLimit || Infinity, ahead * 0.75));
          note("buffer quota hit", `${track.kind} keeps ${candidate.bufferAheadLimit.toFixed(0)}s ahead`);
          const behindEnd = Math.max(0, current - 5);
          if (behindEnd > 0 && bufferedStart(track.sourceBuffer, behindEnd) < behindEnd) {
            forgetWritten(track, 0, behindEnd);
            track.sourceBuffer.remove(0, behindEnd);
            await waitEvent(track.sourceBuffer, "updateend", "error", candidate.controller.signal);
          }
          if (!sessionIsCurrent(candidate) || signal.aborted) return;
          try {
            track.sourceBuffer.appendBuffer(bytes);
          } catch (again) {
            if (again?.name !== "QuotaExceededError") throw again;
            // Nothing played is left to free: what is buffered ahead fills the quota by
            // itself. This write ends here so the buffer's queue stays free; the caller
            // keeps the bytes and writes them once playback has used up some of the buffer.
            throw Object.assign(again, { bufferFull: true, aheadSeconds: ahead });
          }
        }
        await waitEvent(track.sourceBuffer, "updateend", "error", candidate.controller.signal);
      });
    }

    // A segment a removal takes out, even in part, has to be downloaded again.
    function forgetWritten(track, start, end) {
      for (const index of track.written) {
        const segment = track.sidx.segments.at(index);
        if (segment.startTime < end && segment.endTime > start) track.written.delete(index);
      }
    }

    // Whether the buffer still holds the whole of a segment this session wrote. Only whole
    // writes count: one cut short by a drag, or cut into since, is downloaded again. With
    // B-frames a video range starts a few frames after the time the index gives (0.1 s for
    // AVC at 30 frames a second).
    function alreadyBuffered(track, index) {
      if (!track.written.has(index)) return false;
      const segment = track.sidx.segments.at(index);
      let ranges;
      try { ranges = track.sourceBuffer.buffered; } catch (_error) { return false; }
      for (let at = 0; at < ranges.length; at += 1) {
        if (ranges.start(at) <= segment.startTime + 0.25 && ranges.end(at) >= segment.endTime - 0.1) return true;
      }
      return false;
    }

    function removeRange(candidate, track, start, end, reopenEnded = false) {
      const canRemove = () => candidate.mediaSource.readyState === "open"
        || (reopenEnded && candidate.mediaSource.readyState === "ended");
      if (end <= start || !canRemove()) return Promise.resolve();
      forgetWritten(track, start, end);
      return queuedSourceOperation(candidate, track, async () => {
        if (!candidate.tracks.includes(track) || !canRemove()) return;
        track.sourceBuffer.remove(start, end);
        await waitEvent(track.sourceBuffer, "updateend", "error", candidate.controller.signal);
      });
    }

    const notedHeaders = new Map();
    // startTime: where the session starts; from zero the first media bytes come along (K2).
    async function loadHeaders(kind, representation, resolver, signal, startTime = Infinity) {
      const key = headerKeyOf(kind, representation);
      const kept = headersDone.has(key);
      // Asked twice per start (preloaded before the attach, then by the track): noted once.
      if (notedHeaders.get(key) !== sessionRequests) {
        notedHeaders.set(key, sessionRequests);
        note(kept ? "headers kept" : "headers requested", kind);
      }
      const header = await loadHeadersShared(kind, representation, resolver, downloader, signal,
        startTime < 0.5 ? headBytesFor(representation, Number(selection?.dash?.duration) || 0) : 0);
      signal?.throwIfAborted?.();
      if (!kept) note("index parsed", `${kind} ${header.sidx.segments.length} segments`);
      return header;
    }

    function makeTrack(kind, representation, resolver, sourceBuffer, sidx, startupIndex) {
      return {
        kind, representation, resolver, sourceBuffer, sidx,
        nextIndex: startupIndex,
        startupIndex,
        complete: false,
        // A seek cancels both tracks, a quality splice only the video track.
        downloads: new AbortController(),
        filling: null,
        started: false,
        startupComplete: false,
        startupScheduled: false,
        followupScheduled: false,
        prefetches: new Map(),
        // The prefetched segments that are in, whole and not yet written: with 二级缓冲 on, a
        // seek keeps those still ahead of it; only the others count as downloads on their way.
        ready: new Set(),
        // The segments written whole in this session (see alreadyBuffered).
        written: new Set(),
        operation: Promise.resolve()
      };
    }

    async function loadTrack(candidate, kind, representation, resolver, sourceBuffer, startTime) {
      const signal = candidate.controller.signal;
      const header = await loadHeaders(kind, representation, resolver, signal, startTime);
      const startupIndex = sidxTools.segmentIndexAt(header.sidx.segments, startTime);
      const track = makeTrack(kind, representation, resolver, sourceBuffer, header.sidx, startupIndex);
      await append(candidate, track, header.initialization, signal);
      return track;
    }

    function segmentDownload(candidate, track, segment, index, downloadOptions = {}) {
      const signal = track.downloads.signal;
      // Read again at every check of the downloader: a new playback rate, or the playhead
      // standing still during a stall, moves the deadline of pieces already on their way.
      const deadlineAt = () => playbackDeadlineAt(segment.startTime, Number(video.currentTime) || candidate.startTime, video.playbackRate);
      // 音频加速 off: an audio segment comes as one piece over one connection, without the
      // race for the first bytes a start opens with; only the video is sped up. Nothing is
      // scheduled in stages then, so the start is told at once that it may go on.
      const plain = track.kind === "audio" && cfg().audioAcceleration === false;
      const startupSegment = index === track.startupIndex && !track.startupComplete;
      // A new node rides along only once the buffer is comfortable (cdn-resolver.js).
      const current = Number(video.currentTime) || candidate.startTime;
      const explore = bufferedEndAt(track.sourceBuffer, current) - current >= 15;
      const fetchRange = (range, onOrderedChunk) => {
        if (plain && downloadOptions.onStartupScheduled) Promise.resolve().then(downloadOptions.onStartupScheduled);
        return downloader.downloadRange(range, track.resolver, {
          signal,
          parallel: true,
          maxConcurrency: plain ? 1 : undefined,
          kind: track.kind,
          priority: downloadOptions.priority,
          deadlineAt,
          explore,
          maxHosts: startupBudget.hosts(),
          startup: !plain && downloadOptions.startup === true,
          onStartupScheduled: plain ? undefined : downloadOptions.onStartupScheduled,
          onOrderedChunk: onOrderedChunk || null
        });
      };
      const file = fileKeyOf(track.representation);
      const onOrderedChunk = downloadOptions.onOrderedChunk || null;
      // What the page fetched ahead of this session (the warm start, the head that came with
      // the index) is used first; ranges still on their way are waited for, not asked again.
      const work = (async () => {
        await awaitPending(file, segment.start, segment.end, signal);
        const head = pageRanges.prefixView(file, segment.start, segment.end);
        if (!head) return fetchRange(segment, onOrderedChunk);
        const kept = head.bytes.byteLength;
        if (kept === segment.length) {
          // K14's short start needs the video's start in memory from the warm start, at least
          // the fast target of it. The audio, or the K2 head that happens to hold a whole
          // small segment, says nothing about whether the link keeps up afterwards.
          if (startupSegment && track.kind === "video" && warmFiles.has(file)
            && (Number(segment.endTime) || 0) - candidate.startTime >= STARTUP_BUFFER_FAST_SECONDS) candidate.warm = true;
          note("segment from memory", `${track.kind} ${Math.round(segment.length / 1024)} KiB`);
          if (!onOrderedChunk) return { bytes: head.bytes, byteLength: segment.length, pieceCount: 0, streamed: false, total: head.total, hosts: [] };
          downloadOptions.onStartupScheduled?.();
          await onOrderedChunk(head.bytes);
          return { bytes: null, byteLength: segment.length, pieceCount: 0, streamed: true, total: head.total, hosts: [] };
        }
        note("segment head from memory", `${track.kind} ${Math.round(kept / 1024)} of ${Math.round(segment.length / 1024)} KiB`);
        const rest = { start: segment.start + kept, end: segment.end, length: segment.length - kept };
        if (onOrderedChunk) {
          // The head is written first (the writes queue in call order); the rest is asked for
          // at once, and its chunks follow the head.
          const headWritten = onOrderedChunk(head.bytes);
          headWritten.catch(() => {});
          const result = await fetchRange(rest, async (bytes) => { await headWritten; return onOrderedChunk(bytes); });
          await headWritten;
          return { ...result, bytes: null, byteLength: segment.length, pieceCount: result.pieceCount + 1, streamed: true };
        }
        const result = await fetchRange(rest, null);
        return { ...result, bytes: core.concatChunks([head.bytes, result.bytes], segment.length), byteLength: segment.length, streamed: false };
      })();
      return work.then(
        (result) => {
          if (!signal.aborted && !result.streamed) track.ready.add(index);
          return { index, result };
        },
        (error) => ({ error, index })
      );
    }

    // Measured once, when the first segments are in. It used to be measured again on every
    // check with the same bytes over a longer time, so the longer the player waited for its
    // target, the slower the network looked and the further the target moved away.
    function updateStartupProfile(candidate) {
      if (candidate.startupProfiled) return candidate.startupTargetSeconds;
      candidate.startupProfiled = candidate.tracks.length > 0 && candidate.tracks.every((track) => track.startupComplete);
      const elapsedSeconds = Math.max(0.25, (performance.now() - candidate.startupStartedAt) / 1000);
      const throughput = candidate.startupCompletedBytes / elapsedSeconds;
      const required = candidate.tracks.reduce((sum, track) => sum + mediaBytesPerSecond(track), 0);
      const ratio = required > 0 ? throughput / required : 0;
      // K14: the video's start came from memory (the warm start), or this page has measured
      // a link three times faster than the stream: playing after 1.5 s is safe. A start from
      // memory says nothing about the link, so only network starts are remembered, and its
      // throughput (memory speed) is no ratio; the link's is what the page measured last (the
      // warm start's own download, an earlier network start), 0 when unknown.
      const link = required > 0 && pageThroughputBps > 0 ? pageThroughputBps / required : 0;
      const warm = Boolean(candidate.warm);
      const fast = warm || link >= 3;
      if (candidate.startupProfiled && !warm) pageThroughputBps = throughput;
      const known = warm ? link : Math.max(ratio, link);
      let target = fast ? STARTUP_BUFFER_FAST_SECONDS : ratio >= 3 ? STARTUP_BUFFER_MIN_SECONDS : ratio >= 1.8 ? 4 : ratio >= 1.25 ? 6 : ratio > 0 ? 8 : 6;
      // 4K on a link not known to carry it with room keeps its long start, warm or not: the
      // warm seconds run out long before eight seconds are buffered over a slow link.
      if ((Number(selectedVideo?.height) || 0) >= 2160 && known < 1.8) target = Math.max(target, 8);
      candidate.startupThroughputBps = throughput;
      candidate.mediaBytesPerSecond = required;
      candidate.startupTargetSeconds = Math.max(target < STARTUP_BUFFER_MIN_SECONDS ? STARTUP_BUFFER_FAST_SECONDS : STARTUP_BUFFER_MIN_SECONDS, Math.min(STARTUP_BUFFER_MAX_SECONDS, cfg().startupMaxSeconds || STARTUP_BUFFER_MAX_SECONDS, target));
      return candidate.startupTargetSeconds;
    }

    function maybeStartStartupPrefetch(candidate) {
      if (candidate.startupPrefetchLaunched || !sessionIsCurrent(candidate) || !candidate.tracks.length) return;
      if (!candidate.tracks.every((track) => track.startupScheduled)) return;
      candidate.startupPrefetchLaunched = true;
      for (const track of candidate.tracks) {
        const index = track.startupIndex + 1;
        track.followupScheduled = true;
        // Once this track has started, its sliding window already owns the next segment.
        if (track.started) continue;
        const segment = track.sidx.segments.at(index);
        if (segment) track.prefetches.set(index, segmentDownload(candidate, track, segment, index, {
          priority: 70
        }));
      }
      ensureBuffer(candidate);
    }

    // How far ahead this session may buffer: the setting, brought down each time the
    // browser's own buffer quota was hit, and to ten seconds while Bilibili's controls load.
    function aheadTarget(candidate) {
      // Controls and thumbnails still need bandwidth while the native UI loads (#28).
      // Keep enough media for startup without filling the whole forward window yet.
      // Stop checking once ready, and stop waiting after NATIVE_UI_WAIT_MS: an upstream
      // layout change cannot cap buffering forever.
      if (!nativeUiReady) nativeUiReady = performance.now() >= uiWaitUntil || Boolean(options.isNativeUiReady());
      uiBufferLimit = nativeUiReady ? 0 : NATIVE_UI_BUFFER_SECONDS;
      return Math.min(cfg().bufferAheadSeconds, candidate.bufferAheadLimit || Infinity, uiBufferLimit || Infinity, startCaps(candidate));
    }

    // The start-up budget's cap and, in 自动, the short-visit ramp (see rampAhead). A length
    // picked by hand is the viewer's and only the budget applies to it.
    function startCaps(candidate) {
      const budget = startupBudget.aheadCap(candidate?.startupTargetSeconds);
      return cfg().bufferAheadAuto === false ? budget : Math.min(budget, rampAhead(restoreKey));
    }

    // The buffer a start or a recovery waits for must be one the tracks can still reach: with
    // the limit brought down to eight seconds, waiting for ten would never end.
    function reachableSeconds(candidate, seconds) {
      return Math.min(seconds, Math.max(0.5, aheadTarget(candidate) - 2));
    }

    // 二级缓冲: once the browser's buffer holds what it can, further segments are downloaded up
    // to the whole 预缓冲时长 and wait in memory, written as playback makes room. Without it
    // the downloads stop where the buffer does, as they always did.
    function downloadTarget(candidate) {
      const settings = cfg();
      // Called in either case: it also refreshes uiBufferLimit, read below.
      const buffer = aheadTarget(candidate);
      return settings.secondaryBuffer ? Math.min(settings.bufferAheadSeconds, uiBufferLimit || Infinity, startCaps(candidate)) : buffer;
    }

    // Bytes of the segments downloaded or on their way and not yet written, both tracks, the
    // ordinary window included; a segment held back by a full buffer (track.held) is not
    // counted.
    function reserveBytes(candidate) {
      let bytes = 0;
      for (const track of candidate.tracks) {
        for (const index of track.prefetches.keys()) bytes += Number(track.sidx.segments.at(index)?.length) || 0;
      }
      return bytes;
    }

    // How many segments of a track are on their way at once, once it has started.
    const fillWindow = (track) => {
      const { prefetchWindow } = cfg();
      return track.kind === "video" ? prefetchWindow : Math.min(4, prefetchWindow + 1);
    };

    // A drag back into the gap before what is still buffered restarts the track there; once
    // it meets the kept range, the segments the buffer already holds are passed over instead
    // of downloaded and written again (a minute back at 4K was hundreds of MB).
    function skipBuffered(track) {
      while (!track.held && track.nextIndex < track.sidx.segments.length && alreadyBuffered(track, track.nextIndex)) {
        track.prefetches.delete(track.nextIndex);
        track.ready.delete(track.nextIndex);
        track.nextIndex += 1;
        track.started = true;
      }
    }

    function scheduleReserve(candidate, track, current) {
      if (candidate.reserveParked) return;
      const target = downloadTarget(candidate);
      const limit = reserveLimitBytes();
      // A few at a time, like the window that fills the buffer, behind its segments.
      let onTheirWay = 0;
      for (const index of track.prefetches.keys()) if (!track.ready.has(index)) onTheirWay += 1;
      for (let index = track.nextIndex; onTheirWay < fillWindow(track); index += 1) {
        const segment = track.sidx.segments.at(index);
        if (!segment || segment.startTime - current >= target) break;
        if (track.prefetches.has(index) || track.held?.index === index || alreadyBuffered(track, index)) continue;
        if (reserveBytes(candidate) + (Number(segment.length) || 0) > limit) break;
        onTheirWay += 1;
        track.prefetches.set(index, segmentDownload(candidate, track, segment, index, { priority: 20 }).then((settled) => {
          // The next one starts as soon as this one is in, not at the next check.
          if (!settled.error && sessionIsCurrent(candidate)) ensureBuffer(candidate);
          return settled;
        }));
      }
    }

    async function fillTrack(candidate, track) {
      // The lock carries its generation: a loop cancelled by a seek must not unlock the loop
      // that replaced it, which would leave two loops downloading the same segments.
      const signal = track.downloads.signal;
      if (track.filling === signal || signal.aborted || track.complete || !sessionIsCurrent(candidate) || candidate.fatal) return;
      track.filling = signal;
      try {
        // During a seek burst currentTime has moved but nextIndex still belongs to the old position.
        while (!seekAgain && sessionIsCurrent(candidate) && !signal.aborted) {
          const current = Number(video.currentTime) || candidate.startTime;
          skipBuffered(track);
          if (track.nextIndex >= track.sidx.segments.length) {
            track.complete = true;
            break;
          }
          if (bufferedEndAt(track.sourceBuffer, current) - current >= aheadTarget(candidate)) {
            if (cfg().secondaryBuffer) scheduleReserve(candidate, track, current);
            break;
          }
          // A sliding window: the next segment starts as soon as one has been appended. Waiting
          // for a whole batch left the connections idle until its slowest segment arrived.
          // After the last drag, overlap one more segment with the target on each playing track.
          const resume = candidate.seekPending && candidate.resumeWanted && !seekTimer;
          const windowSize = track.started ? fillWindow(track) : resume ? Math.min(2, fillWindow(track)) : 1;
          let projectedEnd = bufferedEndAt(track.sourceBuffer, current);
          for (let offset = 0; offset < windowSize; offset += 1) {
            const index = track.nextIndex + offset;
            const segment = track.sidx.segments.at(index);
            if (!segment || projectedEnd - current >= aheadTarget(candidate)) break;
            projectedEnd = segment.endTime;
            if (track.prefetches.has(index) || track.held?.index === index || alreadyBuffered(track, index)) continue;
            const startup = !track.startupComplete && index === track.startupIndex;
            track.prefetches.set(index, segmentDownload(candidate, track, segment, index, {
              priority: startup ? 120 : Math.max(30, 55 - offset * 5),
              startup,
              onStartupScheduled: startup ? () => {
                track.startupScheduled = true;
                maybeStartStartupPrefetch(candidate);
              } : null,
              // The first segment is written piece by piece as it arrives. A full buffer here,
              // with next to nothing buffered yet, ends the download and the takeover as it
              // always did; only whole segments further on are kept and written later.
              onOrderedChunk: startup ? async (bytes) => {
                if (!sessionIsCurrent(candidate) || signal.aborted) return;
                candidate.progressiveAppends += 1;
                await append(candidate, track, bytes, signal);
                ensureBuffer(candidate);
              } : null
            }));
          }
          // A segment the buffer had no room for comes first. The check at the top of this
          // loop let it through, so playback has used up a quarter of what was buffered since.
          const pending = track.held ? null : track.prefetches.get(track.nextIndex);
          if (!track.held && !pending) break;
          const settled = track.held || await pending;
          if (!sessionIsCurrent(candidate) || signal.aborted) break;
          if (!track.held) {
            track.prefetches.delete(settled.index);
            track.ready.delete(settled.index);
          }
          if (settled.error) throw settled.error;
          if (!settled.result.streamed) {
            try {
              await append(candidate, track, settled.result.bytes, signal);
              if (!sessionIsCurrent(candidate) || signal.aborted) break;
              track.held = null;
            } catch (error) {
              // With this little buffered there is nothing left to give up, and waiting
              // would only stall the video: that stays a failure, as it always was.
              if (!sessionIsCurrent(candidate) || signal.aborted) break;
              if (!error?.bufferFull || error.aheadSeconds < QUOTA_FATAL_AHEAD_SECONDS) throw error;
              candidate.quotaWaits += 1;
              if (candidate.quotaWaits > QUOTA_MAX_WAITS) throw error;
              track.held = settled;
              break;
            }
          }
          if (!sessionIsCurrent(candidate) || signal.aborted) break;
          if (!track.startupComplete && settled.index === track.startupIndex) {
            note("first segment in", `${track.kind} ${Math.round(settled.result.byteLength / 1024)} KiB in ${settled.result.pieceCount} pieces`);
            track.startupComplete = true;
            candidate.startupCompletedBytes += settled.result.byteLength;
            updateStartupProfile(candidate);
          }
          track.nextIndex = settled.index + 1;
          track.written.add(settled.index);
          track.started = true;
          options.onSegment?.({ kind: track.kind, bytes: settled.result.byteLength, pieces: settled.result.pieceCount, hosts: settled.result.hosts });
          ensureBuffer(candidate);
        }
      } catch (error) {
        if (!signal.aborted && sessionIsCurrent(candidate)) fatal(candidate, error);
      } finally {
        if (track.filling === signal) track.filling = null;
        maybeEndStream(candidate);
      }
    }

    function maybeEndStream(candidate = session) {
      if (!candidate || !sessionIsCurrent(candidate) || candidate.fatal || candidate.streamEnded || candidate.ending || candidate.videoSplice) return;
      if (!candidate.tracks.length || !candidate.tracks.every((track) => track.complete)) return;
      candidate.ending = true;
      const generation = candidate.generation;
      // A seek inside the session opens a new generation whose tracks are not complete: an
      // end prepared by the old one is dropped.
      const stillWanted = () => generation === candidate.generation && candidate.tracks.every((track) => track.complete);
      Promise.all(candidate.tracks.map((track) => track.operation.catch(() => {}))).then(() => {
        if (!stillWanted()) return;
        if (!sessionIsCurrent(candidate) || candidate.fatal || candidate.streamEnded || candidate.mediaSource.readyState !== "open") return;
        if (candidate.tracks.some((track) => track.sourceBuffer.updating)) {
          candidate.ending = false;
          candidate.endRetryTimer = setTimeout(() => maybeEndStream(candidate), 50);
          return;
        }
        // endOfStream() itself trims the duration to the end of the buffered media. Setting a
        // shorter duration from the SIDX first is refused once coded frames run past it (HEVC
        // frames often end a few milliseconds after the SIDX total), which kept the stream open
        // and left the player buffering at the end forever.
        candidate.mediaSource.endOfStream();
        candidate.streamEnded = true;
        publishState();
      }).catch((error) => {
        if (!stillWanted()) return;
        candidate.ending = false;
        if (sessionIsCurrent(candidate) && error?.name !== "InvalidStateError") fatal(candidate, error);
        else if (sessionIsCurrent(candidate)) {
          // A buffer that just started updating is retried. Say so if it keeps failing.
          candidate.endAttempts = (candidate.endAttempts || 0) + 1;
          if (candidate.endAttempts === 40) {
            note("end of stream failed", `${candidate.endAttempts} attempts: ${String(error?.message || error).slice(0, 160)}`);
          }
          candidate.endRetryTimer = setTimeout(() => maybeEndStream(candidate), candidate.endAttempts < 20 ? 50 : Math.min(2000, 50 * candidate.endAttempts));
        }
      });
    }

    function setCurrentTimeInternal(candidate, target) {
      candidate.internalSeekTarget = Number(target) || 0;
      video.dataset.btrSilentSeek = Date.now(); // read by the isolated-world HUD: no seek pill for the kernel's own seeks
      try { video.currentTime = target; }
      catch (_error) { candidate.internalSeekTarget = null; }
      setTimeout(() => {
        if (sessionIsCurrent(candidate) && candidate.internalSeekTarget === (Number(target) || 0)) candidate.internalSeekTarget = null;
      }, 300);
    }

    // Bilibili's own player core downloads nothing while BTR plays, so it may report errors
    // about that. The stylesheet hides its error panels only while BTR is active; what they
    // said goes to the timeline instead of being lost.
    let reportedNativeError = "";
    function clearNativeErrorOverlay() {
      for (const node of options.container.querySelectorAll(".bpx-player-error-wrap,.bpx-player-error-panel")) {
        const text = String(node.textContent || "").replace(/\s+/g, " ").trim().slice(0, 160);
        if (!text || text === reportedNativeError) continue;
        reportedNativeError = text;
        // Bilibili's own words; the report keeps only their numbers (an error code).
        note("Bilibili error overlay", text);
      }
    }

    // Pauses the element to wait for data. Its "pause" event comes later and only if it was
    // playing; counting those keeps it from being read as the viewer's pause.
    function pauseForData(candidate) {
      if (!elementPaused()) candidate.ownPauses += 1;
      pauseElement();
      beginHold(candidate);
    }

    // A wait for data begins: it reads as playing for a moment, then the page hears "pause"
    // and reads the video as paused, unless the wait is over by then. The pause is BTR's own:
    // the viewer still means the video to play.
    function beginHold(candidate) {
      candidate.holdStartedAt = performance.now();
      clearTimeout(candidate.holdTimer);
      candidate.holdTimer = setTimeout(() => {
        if (!reportsIntent || session !== candidate || !holdingForPlay() || readsAsPlaying()) return;
        candidate.ownPauses += 1;
        video.dispatchEvent(new Event("pause"));
      }, HOLD_SHOWN_AS_PLAYING_MS + 20);
    }

    function attemptAutoplay(candidate) {
      if (candidate.playAttempted || !candidate.resumeWanted || !sessionIsCurrent(candidate)) return;
      candidate.playAttempted = true;
      video.play().then(clearNativeErrorOverlay).catch((error) => {
        // The browser would not start it by itself: a tab opened without a click on the page
        // yet. Nothing told the page, which went on showing the video playing and running the
        // danmaku over a still picture. Now it hears that the video is paused, and its play
        // button starts it.
        if (error?.name !== "NotAllowedError" || !sessionIsCurrent(candidate) || !elementPaused()) return;
        candidate.resumeWanted = false;
        candidate.ownPauses += 1;
        video.dispatchEvent(new Event("pause"));
        note("autoplay refused", String(error?.message || error?.name || "NotAllowedError").slice(0, 160));
      });
    }

    function activateWhenReady(candidate) {
      if (candidate.playbackActivated || !sessionIsCurrent(candidate) || !candidate.tracks.length) return;
      if (!candidate.tracks.every((track) => track.startupComplete && track.followupScheduled)) return;
      // Bilibili may call video.play() as soon as the first appended ranges are
      // decodable, before our larger startup buffer is complete. Treat that
      // visible progress as the new handoff point: activation may seek forward
      // to the captured start time, but must never rewind frames already shown.
      const liveTime = Math.max(0, Number(video.currentTime) || 0);
      const target = Math.max(candidate.startTime, liveTime);
      candidate.startTime = target;
      if (!candidate.tracks.every((track) => isBufferedAt(track.sourceBuffer, target))) return;
      const ends = candidate.tracks.map((track) => bufferedEndAt(track.sourceBuffer, target));
      const required = reachableSeconds(candidate, updateStartupProfile(candidate));
      const remaining = Math.max(0.5, (Number(candidate.mediaSource.duration) || target + required) - target);
      if (Math.min(...ends) - target < Math.max(0.5, Math.min(required, remaining))) return;
      candidate.playbackActivated = true;
      note("ready to play", `needed ${required.toFixed(1)} s buffered`);
      noteSeekSettled();
      candidate.playbackActivatedAt = performance.now();
      if (target - (Number(video.currentTime) || 0) > 0.05) setCurrentTimeInternal(candidate, target);
      // The volume, mute and speed are the element's own by now: whatever the viewer or
      // another script (记忆倍速, #60) set while the start was loading stands.
      clearNativeErrorOverlay();
      attemptAutoplay(candidate);
    }

    // Whether a wait for this many seconds of buffer would end at once: both tracks hold the
    // playhead and as much ahead as the wait asks for (or as the tracks can still reach). A
    // track written to its end has nothing more to come: its last segment can end a little
    // before the duration, and a wait for that last bit never ended near the end of a video.
    function waitIsOver(candidate, seconds) {
      const current = Number(video.currentTime) || candidate.startTime;
      if (!candidate.tracks.every((track) => isBufferedAt(track.sourceBuffer, current))) return false;
      const loading = candidate.tracks.filter((track) => !track.complete);
      if (!loading.length) return true;
      const ahead = Math.min(...loading.map((track) => bufferedEndAt(track.sourceBuffer, current))) - current;
      const remaining = Math.max(0.5, (Number(candidate.mediaSource.duration) || current + seconds) - current);
      return ahead >= Math.min(reachableSeconds(candidate, seconds), remaining);
    }

    function ensureBuffer(candidate = session) {
      noteViewer();
      if (!candidate || !sessionIsCurrent(candidate) || candidate.fatal || !candidate.tracks.length) return;
      if (candidate.qualityBoundary && video.currentTime >= candidate.qualityBoundary.time) candidate.qualityBoundary = null;
      for (const track of candidate.tracks) fillTrack(candidate, track);
      if (candidate.videoSplice || candidate.seekVideoCleanup) return;
      activateWhenReady(candidate);
      const current = Number(video.currentTime) || candidate.startTime;
      const ready = candidate.tracks.every((track) => isBufferedAt(track.sourceBuffer, current));
      const ahead = ready ? Math.max(0, Math.min(...candidate.tracks.map((track) => bufferedEndAt(track.sourceBuffer, current))) - current) : 0;
      // Chromium may advance the audio clock for several seconds after video runs out,
      // before it emits "waiting". That leaves a frozen picture with sound still playing
      // (#45). Protect steady playback too, not only the first twenty seconds of a session.
      const lowWater = Math.max(0.5, Math.abs(Number(video.playbackRate) || 1));
      const remaining = Number(candidate.mediaSource.duration) - current;
      if (candidate.playbackActivated && !candidate.recovering && !elementPaused() && !video.seeking && !video.ended
        && candidate.tracks.some((track) => !track.complete) && remaining > lowWater + 0.25 && ahead < lowWater) {
        candidate.recovering = true;
        candidate.resumeWanted = true;
        candidate.playAttempted = false;
        candidate.recoveryTargetSeconds = Math.max(STARTUP_RECOVERY_SECONDS, candidate.startupTargetSeconds);
        candidate.underflowRebuffers += 1;
        note("rebuffer before underflow", `${ahead.toFixed(2)}s ahead`);
        liftStartCaps("rebuffer");
        pauseForData(candidate);
        if (cfg().autoConcurrency) downloaderFactory.autoConcurrency?.stall("前方缓冲快用完了");
      }
      if (candidate.recovering && ready) {
        if (waitIsOver(candidate, candidate.recoveryTargetSeconds)) {
          candidate.recovering = false;
          // A seek inside the session waits here instead of in activateWhenReady, so this is
          // where the panel's "how long did the jump take" is measured.
          if (candidate.seekPending) {
            candidate.seekPending = false;
            noteSeekSettled();
          }
          note("rebuffer done", `${ahead.toFixed(1)} s ahead`);
          candidate.playAttempted = false;
          attemptAutoplay(candidate);
        }
      }
      publishState();
    }

    function prune(candidate = session) {
      if (!candidate || !sessionIsCurrent(candidate) || candidate.fatal) return;
      const bytesPerSecond = candidate.tracks.reduce((sum, track) => sum + (Number(track.representation?.bandwidth) || 0) / 8, 0);
      const keep = backBufferSeconds(cfg(), bytesPerSecond);
      // Nothing is removed over the first stretch of a video (75 seconds with thirty kept).
      if (video.currentTime < keep * 2.5) return;
      const end = video.currentTime - keep;
      for (const track of candidate.tracks) {
        // A removal waits in the same queue as the appends. Asking for one on every tick put a
        // buffer operation there every 750 ms, so it waits until ten seconds can go at once
        // (half of what is kept, where that is less).
        if (end - bufferedStart(track.sourceBuffer, end) < Math.min(10, keep / 2)) continue;
        removeRange(candidate, track, 0, end).catch(() => {});
      }
    }

    function disposeSession(candidate, detach = true) {
      if (!candidate || candidate.disposed) return;
      candidate.disposed = true;
      candidate.controller.abort(new DOMException("播放任务已取消", "AbortError"));
      clearInterval(candidate.timer);
      clearTimeout(candidate.endRetryTimer);
      clearTimeout(candidate.holdTimer);
      // The segments downloaded and not yet written go with the session: their promises
      // otherwise held the bytes for as long as anything still pointed at the player.
      for (const track of candidate.tracks) {
        track.prefetches.clear();
        track.ready.clear();
        track.held = null;
      }
      if (detach && video.src === candidate.objectUrl) {
        pauseElement();
        video.removeAttribute("src");
        video.load();
      }
      URL.revokeObjectURL(candidate.objectUrl);
    }

    function fatal(candidate, error) {
      if (!sessionIsCurrent(candidate) || candidate.fatal || error?.name === "AbortError") return;
      // A quality splice that breaks the buffer fails the audio writes with it. The splice
      // restarts the session on its own (spliceVideo), so its outcome is awaited: an error
      // that is still there after a splice that went through is reported as usual.
      if (candidate.videoSplice) {
        candidate.videoSplice.then(() => fatal(candidate, error), () => {});
        return;
      }
      candidate.fatal = true;
      candidate.controller.abort(new DOMException("播放内核发生错误", "AbortError"));
      const message = String(error?.message || error).slice(0, 160);
      publishState({ playerState: "error", lastError: message });
      options.onFatal?.(error);
    }

    function makeResolver(representation) {
      return resolverFor(representation, getSettings, options.cdnBans);
    }

    // Pick a keyframe boundary the old buffer can play up to. With no runway (a stall,
    // pause or the last segment), prepare the segment that covers the playhead instead.
    function spliceIndex(track, segments) {
      const current = Number(video.currentTime) || 0;
      const index = sidxTools.segmentIndexAt(segments, current);
      if (elementPaused() || video.seeking) return index;
      const rate = Math.max(0.5, Number(video.playbackRate) || 1);
      const future = sidxTools.segmentIndexAt(segments, current + rate * 0.5) + 1;
      const boundary = segments.at(future)?.startTime ?? Infinity;
      const playableEnd = bufferedEndAt(track.sourceBuffer, current);
      return boundary <= playableEnd + 0.05 && boundary - current <= rate * 8 ? future : index;
    }

    async function spliceVideo(candidate, request, oldTrack) {
      const { representation, resolver, controller } = request;
      const signal = controller.signal;
      const wanted = () => sessionIsCurrent(candidate) && candidate.qualityRequest === request && !signal.aborted;
      const { initialization, sidx } = await loadHeaders("video", representation, resolver, signal);
      const segments = sidx.segments;
      const buffer = oldTrack.sourceBuffer;
      const oldType = mimeFor(oldTrack.representation, "video");
      const newType = mimeFor(representation, "video");
      while (wanted()) {
        const index = spliceIndex(oldTrack, segments);
        const segment = segments.at(index);
        const seekAt = seekRequestedAt;
        const first = await downloader.downloadRange(segment, resolver, {
          signal, kind: "video", parallel: true, priority: 95,
          deadlineAt: () => playbackDeadlineAt(segment.startTime, video.currentTime, video.playbackRate)
        });
        if (!wanted()) return;
        const splice = queuedSourceOperation(candidate, oldTrack, async () => {
          if (!wanted()) return;
          const current = Number(video.currentTime) || 0;
          // The playhead may have moved while the segment was on the wire. A stale result
          // cannot cut out the data the viewer is now watching.
          if (seekAt !== seekRequestedAt) return false;
          if (index !== spliceIndex(oldTrack, segments)) {
            const tooLate = current >= segment.endTime - 0.1;
            const tooFar = segment.startTime > bufferedEndAt(buffer, current) + 0.05;
            const beyondPausedFrame = elementPaused() && segment.startTime > current;
            if (tooLate || tooFar || beyondPausedFrame) return false;
          }
          const track = makeTrack("video", representation, resolver, buffer, sidx, index);
          const previous = presentedVideo();

          // Serialize all video writes through this cut. Audio keeps its buffer, downloads,
          // and write queue. changeType also resets the parser when the codec string differs.
          if (oldType !== newType) buffer.changeType(newType);
          oldTrack.downloads.abort(new DOMException("Video rendition replaced", "AbortError"));
          candidate.generation += 1;
          candidate.streamEnded = false;
          candidate.ending = false;
          clearTimeout(candidate.endRetryTimer);
          // Keep the old frames through this fragment. MSE replaces overlapping frames
          // at their actual presentation timestamps, which can differ from the SIDX cut
          // by several frames when switching between encoders.
          if (segment.endTime < candidate.mediaSource.duration) {
            buffer.remove(segment.endTime, Infinity);
            await waitEvent(buffer, "updateend", "error", candidate.controller.signal);
          }
          // An interrupted progressive write can leave bytes in the parser even after remove().
          if (oldType === newType && candidate.mediaSource.readyState === "open") buffer.abort();
          await append(candidate, track, initialization, track.downloads.signal);
          await append(candidate, track, first.bytes, track.downloads.signal);
          if (!sessionIsCurrent(candidate)) return;
          track.written.add(index);
          track.nextIndex = index + 1;
          track.started = track.startupComplete = true;
          track.switchStart = segment.startTime;
          candidate.tracks[0] = track;
          // What the replaced rendition had downloaded and not yet written is of no use now.
          oldTrack.prefetches.clear();
          oldTrack.ready.clear();
          oldTrack.held = null;
          candidate.videoResolver = resolver;
          selectedVideo = representation;
          candidate.qualityBoundary = { time: segment.startTime, previous };
          options.onSegment?.({ kind: "video", bytes: first.byteLength, pieces: first.pieceCount, hosts: first.hosts });
          note("quality splice", `qn ${Number(representation.id)} at ${segment.startTime.toFixed(2)}s`);
          return true;
        });
        candidate.videoSplice = splice;
        try {
          if (await splice !== false) return;
        } catch (error) {
          if (sessionIsCurrent(candidate)) {
            note("quality splice fallback", String(error?.message || error).slice(0, 160));
            await startSession(selection.preferred, playbackState());
          }
          return;
        } finally {
          if (candidate.videoSplice === splice) candidate.videoSplice = null;
          ensureBuffer(candidate);
          maybeEndStream(candidate);
        }
      }
    }

    function requestVideoSwitch(candidate, track, representation) {
      const request = { representation, controller: new AbortController(), resolver: makeResolver(representation), work: null };
      candidate.qualityRequest = request;
      // The way a quality was changed before the splice existed: a new session at the same
      // position. It is what a splice that cannot be prepared falls back to, so the viewer's
      // choice is still played and nothing waits on a request that will not finish.
      const restart = (why) => {
        if (request.controller.signal.aborted || candidate.qualityRequest !== request || !sessionIsCurrent(candidate)) return;
        note("quality splice fallback", why);
        candidate.qualityRequest = null;
        request.controller.abort(new DOMException("Quality splice given up", "AbortError"));
        return startSession(selection.preferred, playbackState());
      };
      // Not once the buffer is being rewritten: that write ends by itself, either way.
      const timer = setTimeout(() => {
        if (!candidate.videoSplice) Promise.resolve(restart("preparation took too long")).catch(() => {});
      }, QUALITY_PREPARE_TIMEOUT_MS);
      request.work = spliceVideo(candidate, request, track)
        .catch((error) => restart(`preparation failed: ${String(error?.message || error).slice(0, 140)}`))
        .finally(() => {
          clearTimeout(timer);
          if (candidate.qualityRequest === request) candidate.qualityRequest = null;
        });
      return request.work;
    }

    async function startSession(representation, playbackState) {

      downloaderFactory.autoConcurrency?.newSession();
      if (destroyed) return;
      const request = ++sessionRequests;
      // K6: the wait for Bilibili's own source buffers gates only the attach below. The
      // headers of both tracks (and, from zero, the first segment's head) are asked for now.
      for (const [kind, item] of [["video", representation], ["audio", selection.audio]]) {
        loadHeaders(kind, item, makeResolver(item), headerController.signal, Number(playbackState.time) || 0).catch(() => {});
      }
      // The warm start guessed this player's streams and position before it existed; what it
      // guessed wrong stops now instead of holding connections the start needs.
      releaseWarm([fileKeyOf(representation), fileKeyOf(selection.audio)], Number(playbackState.time) || 0);
      const settling = nativeSourceSettled(video, sessionStarts === 0);
      if (settling) {
        const waitedFrom = performance.now();
        await settling;
        note("waited for Bilibili's source buffers", `${Math.round(performance.now() - waitedFrom)} ms`);
        if (destroyed || request !== sessionRequests) return;
      }
      const previous = session;
      // Read once: selection can be replaced by a new playinfo while this session starts.
      const audio = selection.audio;
      selectedVideo = representation;
      selectedAudio = audio;
      sessionStarts += 1;
      // The quality by its id: the label is for the screen (1080P 60帧).
      note("session", `qn ${Number(representation?.id) || 0} ${codecFamily(representation)} from ${Number(playbackState.time || 0).toFixed(1)}`);
      const mediaSource = new MediaSource();
      ownMediaSources.add(mediaSource);
      const objectUrl = URL.createObjectURL(mediaSource);
      const candidate = {
        disposed: false, fatal: false, externalSourceDetected: false, generation: 0,
        seekPending: false, qualityRequest: null, videoSplice: null, qualityBoundary: null,
        controller: new AbortController(), mediaSource, objectUrl,
        timer: null, endRetryTimer: null, tracks: [], ending: false, streamEnded: false,
        playAttempted: false, playbackActivated: false, playbackActivatedAt: 0,
        recovering: false, recoveryTargetSeconds: STARTUP_RECOVERY_SECONDS, bufferAheadLimit: 0, quotaWaits: 0,
        startupCompletedBytes: 0, startupPrefetchLaunched: false, startupStartedAt: performance.now(),
        progressiveAppends: 0, underflowRebuffers: 0,
        startupTargetSeconds: 6, startupThroughputBps: 0, mediaBytesPerSecond: 0,
        startupWaitingEvents: 0, resumeWanted: playbackState.resume, ownPauses: 0, takeoverPause: false, holdStartedAt: 0, holdTimer: null,
        // A start that replaces one the viewer paused (a quality switch while it loads) is
        // one the viewer paused too.
        viewerPaused: Boolean(previous?.viewerPaused && !previous.playbackActivated && !playbackState.resume),
        volume: playbackState.volume, muted: playbackState.muted, playbackRate: playbackState.playbackRate,
        startTime: Math.max(0, Number(playbackState.time) || 0),
        forceStartTime: Boolean(playbackState.forceTime),
        internalSeekTarget: null, metadataAt: 0, restoreUndoneAt: 0,
        // One ban list per video, shared by every quality and by the audio track.
        videoResolver: makeResolver(representation),
        audioResolver: makeResolver(audio)
      };
      candidate.controller.signal.addEventListener("abort", () => {
        for (const track of candidate.tracks) track.downloads.abort(candidate.controller.signal.reason);
        candidate.qualityRequest?.controller.abort(candidate.controller.signal.reason);
      }, { once: true });
      session = candidate;
      if (previous) disposeSession(previous, false);
      // The page locks Bilibili's own downloads now (page-hook.js lockNativeBuffers), before
      // the element changes hands: its core otherwise fetched a second copy of the same start.
      try { options.beforeAttach?.(); } catch (_error) {}
      // The start is a wait for data too.
      beginHold(candidate);
      // The speed the element has now, which may have changed while this start waited for
      // Bilibili's source buffers; the values passed in were read earlier. The load below
      // resets the speed to the default, so it is written back. The volume and mute survive
      // a load and are left alone.
      candidate.playbackRate = video.playbackRate || candidate.playbackRate;
      // Taking the element over pauses it: our pause, also when it follows a click (a
      // recommended video clicked in the page). The load below drops its "pause" event in
      // Chrome, as the standard says; a browser that fires it anyway fires it before the
      // "loadstart" of that load, which ends the wait for it.
      candidate.takeoverPause = !elementPaused();
      pauseElement();
      video.src = objectUrl;
      video.load();
      video.playbackRate = candidate.playbackRate;
      video.dataset.btrMediaEngine = "progressive-mse-0.8-core";
      options.container.dataset.btrMseActive = "true";
      takeoverSeen = true;
      installBufferedShim();
      publishState({ playerState: "loading", quality: qualityLabel(selectedVideo), lastError: "" });
      try {
        if (mediaSource.readyState !== "open") await waitEvent(mediaSource, "sourceopen", "error", candidate.controller.signal);
        if (!sessionIsCurrent(candidate)) return;
        const videoBuffer = mediaSource.addSourceBuffer(mimeFor(representation, "video"));
        const audioBuffer = mediaSource.addSourceBuffer(mimeFor(audio, "audio"));
        ownSourceBuffers.add(videoBuffer);
        ownSourceBuffers.add(audioBuffer);
        const [videoTrack, audioTrack] = await Promise.all([
          loadTrack(candidate, "video", representation, candidate.videoResolver, videoBuffer, candidate.startTime),
          loadTrack(candidate, "audio", audio, candidate.audioResolver, audioBuffer, candidate.startTime)
        ]);
        if (!sessionIsCurrent(candidate)) return;
        candidate.tracks = [videoTrack, audioTrack];
        // A seek made while this session was starting only moves the element's start
        // position and fires no "seeking" event. Only the indexes are loaded so far, so the
        // tracks can simply start from there.
        const requested = Number(video.currentTime) || 0;
        if (!candidate.forceStartTime && requested > 0 && Math.abs(requested - candidate.startTime) > 0.5) {
          candidate.startTime = requested;
          for (const track of candidate.tracks) track.startupIndex = track.nextIndex = sidxTools.segmentIndexAt(track.sidx.segments, requested);
        }
        const duration = Math.max(
          Number(selection.dash.duration) || 0,
          videoTrack.sidx.segments.at(-1)?.endTime || 0,
          audioTrack.sidx.segments.at(-1)?.endTime || 0
        );
        if (duration > 0) mediaSource.duration = duration;
        if ((candidate.forceStartTime || candidate.startTime > 0) && Number.isFinite(mediaSource.duration)) {
          setCurrentTimeInternal(candidate, Math.min(candidate.startTime, Math.max(0, mediaSource.duration - 0.1)));
        }
        candidate.startupStartedAt = performance.now();
        candidate.timer = setInterval(() => { ensureBuffer(candidate); prune(candidate); }, 750);
        ensureBuffer(candidate);
      } catch (error) {
        if (sessionIsCurrent(candidate)) fatal(candidate, error);
      }
    }

    // Seeking inside the running session: the tracks move to the target's segment and the
    // element keeps its MediaSource. Rebuilding the session for every seek reset the element
    // to zero first (video.src + load()) and only then restored the position, so anything
    // else watching the same element — Bilibili's own core, another user script — could catch
    // it at zero and put its own position back. Nothing writes currentTime here at all.
    async function seekWithinSession(candidate, target) {
      candidate.generation += 1;
      // 自动线程数 judges the buffer ahead of the playhead: the new position starts that watch afresh.
      downloaderFactory.autoConcurrency?.newSession();
      candidate.startTime = target;
      candidate.streamEnded = false;
      candidate.ending = false;
      clearTimeout(candidate.endRetryTimer);
      candidate.quotaWaits = 0;
      const keepReady = cfg().secondaryBuffer;
      let videoCleanup = null;
      for (const track of candidate.tracks) {
        track.downloads.abort(new DOMException("已经跳到新的位置", "AbortError"));
        track.downloads = new AbortController();
        // Queued, so it runs after whatever write is in progress and before the new
        // position's first one: the parser forgets any half-written segment.
        queuedSourceOperation(candidate, track, async () => {
          if (candidate.mediaSource.readyState === "open") track.sourceBuffer.abort();
        }).catch(() => {});
        const index = sidxTools.segmentIndexAt(track.sidx.segments, target);
        // 二级缓冲: segments already in memory past the new position are used, not downloaded
        // again; the ones still on their way were cancelled with the old generation.
        const kept = keepReady ? [...track.prefetches].filter(([at]) => at >= index && track.ready.has(at)) : [];
        track.prefetches.clear();
        track.ready.clear();
        for (const [at, entry] of kept) {
          track.prefetches.set(at, entry);
          track.ready.add(at);
        }
        track.held = null;
        track.complete = false;
        track.started = false;
        track.nextIndex = track.startupIndex = index;
        if (target < track.switchStart) {
          // A backward seek can land on frames kept for the handoff. Refill this part
          // with the current rendition too, leaving the audio seek on its usual path.
          const start = track.sidx.segments.at(index).startTime;
          videoCleanup = removeRange(candidate, track, start, track.switchStart, true);
          track.switchStart = start;
          candidate.qualityBoundary = null;
        }
      }
      // Media buffered far from the target only takes room the new position needs.
      const duration = Number(candidate.mediaSource.duration);
      if (Number.isFinite(duration)) {
        for (const track of candidate.tracks) {
          removeRange(candidate, track, 0, Math.max(0, target - 5)).catch(() => {});
          removeRange(candidate, track, target + aheadTarget(candidate) + 30, duration).catch(() => {});
        }
      }
      candidate.resumeWanted = wantsToPlay();
      // Once playing, the wait for the new position is the same wait as a rebuffer.
      if (candidate.playbackActivated) {
        candidate.recovering = true;
        candidate.recoveryTargetSeconds = Math.max(STARTUP_RECOVERY_SECONDS, candidate.startupTargetSeconds);
        candidate.playAttempted = false;
        candidate.seekPending = true;
        pauseForData(candidate);
      }
      if (videoCleanup) {
        candidate.seekVideoCleanup = videoCleanup;
        try { await videoCleanup; }
        finally { if (candidate.seekVideoCleanup === videoCleanup) candidate.seekVideoCleanup = null; }
      }
      ensureBuffer(candidate);
      publishState();
    }

    async function seek() {
      const candidate = session;
      if (!candidate || !sessionIsCurrent(candidate) || !candidate.tracks.length) return;
      if (candidate.videoSplice) await candidate.videoSplice.catch(() => {});
      if (!sessionIsCurrent(candidate)) return;
      const target = Number(video.currentTime) || 0;
      if (candidate.internalSeekTarget !== null && Math.abs(target - candidate.internalSeekTarget) < 0.25) {
        candidate.internalSeekTarget = null;
        return;
      }
      if (candidate.tracks.every((track) => !(target < track.switchStart) && isBufferedAt(track.sourceBuffer, target))) {
        note("seek inside buffer", `to ${target.toFixed(1)}`);
        ensureBuffer(candidate);
        return;
      }
      seekReloads += 1;
      seekStartedAt = seekRequestedAt || performance.now();
      note("seek outside the buffer", target.toFixed(1));
      // A video sent back to its start right after it ended is the player's 单集循环 or its
      // replay button, which mean to play it again. The video is paused at that moment, so
      // without this the next round would stop at the first frame (issue #17); that case keeps
      // the full restart, which owns the intent to play again.
      const restarting = target < 1 && (video.ended || performance.now() - endedAt < 2000);
      if (!restarting && candidate.mediaSource.readyState !== "closed") {
        await seekWithinSession(candidate, target);
        return;
      }
      await startSession(selectedVideo, {
        time: target,
        resume: wantsToPlay() || restarting,
        volume: video.volume,
        muted: video.muted,
        playbackRate: video.playbackRate
      });
    }

    function scheduleSeek() {
      const candidate = session;
      const target = Number(video.currentTime) || 0;
      if (candidate && sessionIsCurrent(candidate) && !candidate.playbackActivated && candidate.metadataAt
        && performance.now() - candidate.metadataAt < 250 && candidate.restoreUndoneAt !== candidate.metadataAt
        && nativeRestore.time && Math.abs(target - nativeRestore.time) < 1 && Math.abs(target - candidate.startTime) >= 0.5) {
        // The core restores once per metadata; a second seek to that position is the viewer's.
        candidate.restoreUndoneAt = candidate.metadataAt;
        nativeRestoresUndone += 1;
        note("native restore undone", `${target.toFixed(1)} -> ${candidate.startTime.toFixed(1)}`);
        setCurrentTimeInternal(candidate, candidate.startTime);
        // Its restore also plays or pauses as things were back then; the viewer's intent wins.
        if (!candidate.resumeWanted && !elementPaused()) pauseElement();
        return;
      }
      // K6: an isolated seek starts at once (it used to wait 140 ms). Once a second one follows
      // within SEEK_COALESCE_MS it is a burst (a held arrow key, a core that seeks twice): the
      // rest wait until the burst has been quiet for SEEK_COALESCE_MS and only its last position
      // starts. Starting one every window instead opened a new start-up range, and aborted it,
      // several times a second for as long as the key was held.
      seekRequestedAt = performance.now();
      const run = () => Promise.resolve().then(seek).catch((error) => { if (session && sessionIsCurrent(session)) fatal(session, error); });
      const quiet = () => {
        seekTimer = null;
        if (!seekAgain || destroyed) return;
        seekAgain = false;
        run();
      };
      if (seekTimer) {
        seekAgain = true;
        clearTimeout(seekTimer);
        seekTimer = setTimeout(quiet, SEEK_COALESCE_MS);
        return;
      }
      seekAgain = false;
      run();
      seekTimer = setTimeout(quiet, SEEK_COALESCE_MS);
    }

    video.addEventListener("loadedmetadata", () => { if (session) session.metadataAt = performance.now(); }, { signal: eventController.signal });
    video.addEventListener("seeking", scheduleSeek, { signal: eventController.signal });
    video.addEventListener("timeupdate", () => {
      countWatched();
      ensureBuffer();
      // 自动线程数 watches the buffer ahead of the playhead while playing.
      const candidate = session;
      if (candidate && sessionIsCurrent(candidate) && candidate.playbackActivated && candidate.tracks.length && cfg().autoConcurrency) {
        const current = Number(video.currentTime) || 0;
        const ahead = Math.max(0, Math.min(...candidate.tracks.map((track) => bufferedEndAt(track.sourceBuffer, current))) - current);
        downloaderFactory.autoConcurrency?.buffer(ahead, !elementPaused() && !video.seeking);
      }
    }, { signal: eventController.signal });
    video.addEventListener("waiting", () => {
      const candidate = session;
      note("waiting", candidate?.playbackActivated ? "after start" : "before start");
      if (candidate && sessionIsCurrent(candidate) && candidate.playbackActivated) {
        candidate.startupWaitingEvents += 1;
        const recoveryTarget = Math.min(STARTUP_BUFFER_MAX_SECONDS, Math.max(STARTUP_RECOVERY_SECONDS, candidate.startupTargetSeconds + 2));
        // With that much already buffered ahead the element waits for its decoder, not for
        // data: a device that decodes the stream too slowly (#58). Pausing for data ended at
        // once and the element waited again, thousands of times a minute, and more threads do
        // not decode any faster.
        // Right after play() the element may report waiting before its first frame although
        // the start is buffered: its readyState trails the append (always so when the start
        // came from memory). That is no stall: with the start target buffered it plays by
        // itself, and pausing for six seconds of data (or lifting the start-up caps) would undo
        // the short start.
        const beforeFirstFrame = Math.abs((Number(video.currentTime) || 0) - candidate.startTime) < 0.1;
        const dataMissing = beforeFirstFrame ? !waitIsOver(candidate, candidate.startupTargetSeconds) : !waitIsOver(candidate, recoveryTarget);
        if (dataMissing && !video.seeking) liftStartCaps("stall");
        if (dataMissing && !video.seeking && !elementPaused() && cfg().autoConcurrency) downloaderFactory.autoConcurrency?.stall("播放卡了一下");
        if (seekSettledAt && performance.now() - seekSettledAt < 15000 && !video.seeking) stallsAfterSeek += 1;
        if (performance.now() - candidate.playbackActivatedAt <= STARTUP_PROTECTION_MS && !candidate.recovering && !video.seeking && dataMissing) {
          candidate.recovering = true;
          candidate.resumeWanted = true;
          candidate.playAttempted = false;
          candidate.recoveryTargetSeconds = recoveryTarget;
          pauseForData(candidate);
        }
        ensureBuffer(candidate);
      }
    }, { signal: eventController.signal });
    // While a session waits for data after a seek or a stall, the element is paused and the
    // session remembers whether the viewer means it to play. Play or pause pressed meanwhile
    // changes that: a second drag used to read the intent from before and leave the video
    // paused for good. The pauses that start such a wait are ours and do not count.
    // While the start loads, Bilibili's player may already have started the element, and a
    // pause the viewer pressed then was lost: once its buffer was ready the start played the
    // video again (#61). Only a play or pause right after a click or a key press counts then
    // (see viewerActed).
    const changesIntent = (candidate) => (candidate.playbackActivated ? candidate.recovering : viewerActed());
    video.addEventListener("play", () => {
      const candidate = session;
      if (candidate && sessionIsCurrent(candidate) && changesIntent(candidate)) candidate.resumeWanted = true;
    }, { signal: eventController.signal });
    video.addEventListener("pause", () => {
      const candidate = session;
      if (!candidate || !sessionIsCurrent(candidate)) return;
      if (candidate.takeoverPause) candidate.takeoverPause = false;
      else if (candidate.ownPauses > 0) candidate.ownPauses -= 1;
      else if (changesIntent(candidate)) {
        candidate.resumeWanted = false;
        candidate.viewerPaused = true;
      }
    }, { signal: eventController.signal });
    // 后台标签页省内存: hidden with the video paused for two minutes, the tab drops its in-memory reserve (二级缓冲) and the warm-start ranges.
    const hiddenNow = () => document.visibilityState === "hidden";
    let idleTimer = 0;
    function wakeReserve() {
      clearTimeout(idleTimer);
      const candidate = session;
      if (candidate?.reserveParked) { candidate.reserveParked = false; if (sessionIsCurrent(candidate)) ensureBuffer(candidate); }
    }
    function armIdleRelease() {
      clearTimeout(idleTimer);
      if (!session || session.reserveParked || !hiddenNow() || !elementPaused()) return;
      idleTimer = setTimeout(() => {
        const candidate = session;
        if (!candidate || !sessionIsCurrent(candidate) || !hiddenNow() || !elementPaused()) return;
        candidate.reserveParked = true;
        for (const track of candidate.tracks) for (const index of [...track.prefetches.keys()]) {
          if (index > track.nextIndex && track.ready.has(index)) { track.prefetches.delete(index); track.ready.delete(index); }
        }
        pageRanges.clear();
      }, IDLE_RELEASE_MS);
    }
    if (typeof document?.addEventListener === "function") {
      document.addEventListener("visibilitychange", () => (hiddenNow() ? armIdleRelease() : wakeReserve()), { signal: eventController.signal });
      video.addEventListener("pause", armIdleRelease, { signal: eventController.signal });
      video.addEventListener("play", wakeReserve, { signal: eventController.signal });
    }
    video.addEventListener("loadstart", () => {
      const candidate = session;
      if (!candidate) return;
      const pauseDropped = candidate.takeoverPause;
      candidate.takeoverPause = false;
      // Chrome dropped the "pause" of a playing element taken over. A start that plays the
      // video does not need it; one that keeps it paused does: the page went on showing the
      // video playing, ran its danmaku over a still picture, and its play button only paused
      // the element again, which changed nothing (#65).
      if (pauseDropped && sessionIsCurrent(candidate) && video.src === candidate.objectUrl && !candidate.resumeWanted && elementPaused()) {
        candidate.ownPauses += 1;
        video.dispatchEvent(new Event("pause"));
      }
    }, { signal: eventController.signal });
    for (const name of ["play", "pause", "seeked"]) video.addEventListener(name, noteViewer, { signal: eventController.signal });
    video.addEventListener("playing", clearNativeErrorOverlay, { signal: eventController.signal });
    // The first frame of this page's first start ends the strict part of the start-up budget.
    video.addEventListener("playing", () => {
      if (session && sessionIsCurrent(session) && session.playbackActivated) startupBudget.firstFrame();
    }, { signal: eventController.signal });
    video.addEventListener("playing", () => note("playing"), { signal: eventController.signal });
    video.addEventListener("ended", () => {
      endedAt = performance.now();
      publishState({ playerState: "ended", bufferedAhead: 0 });
    }, { signal: eventController.signal });

    // Whether the viewer means the video to play. While a session is still loading, or while
    // we paused it ourselves to rebuffer, the element is paused whatever the viewer wants and
    // the session remembers the intent. Reading video.paused then made a second drag of the
    // progress bar, or a quality change during loading, leave the video paused for good.
    function wantsToPlay() {
      const candidate = session;
      if (candidate?.externalSourceDetected) return lastSeen.playing;
      if (candidate && sessionIsCurrent(candidate) && (!candidate.playbackActivated || candidate.recovering)) return Boolean(candidate.resumeWanted);
      return !elementPaused();
    }

    // Where the viewer is in the video. A session that is still starting has just given the
    // element its source, which reads zero until the session has moved it to its start.
    function playbackPosition() {
      const candidate = session;
      if (candidate?.externalSourceDetected) return lastSeen.time;
      const current = Number(video.currentTime) || 0;
      return current === 0 && candidate && sessionIsCurrent(candidate) && !candidate.playbackActivated ? candidate.startTime : current;
    }

    // Watched time for the short-visit ramp: the playhead moving forward while playing, in
    // steps a timeupdate can make (a jump is a seek, not watching).
    function countWatched() {
      const candidate = session;
      const state = rampFor(restoreKey);
      const current = Number(video.currentTime) || 0;
      const moving = candidate && sessionIsCurrent(candidate) && candidate.playbackActivated && !elementPaused() && !video.seeking;
      if (moving && state.lastTime !== null) {
        const step = current - state.lastTime;
        if (step > 0 && step < 2) state.watched += step;
        if (state.watched > 0) startupBudget.firstFrame();
      }
      state.lastTime = moving ? current : null;
    }

    function noteViewer() {
      const candidate = session;
      if (!candidate || !sessionIsCurrent(candidate) || video.src !== candidate.objectUrl) return;
      lastSeen.time = playbackPosition();
      lastSeen.playing = wantsToPlay();
    }

    function playbackState() {
      // A pending source still reports zero and is paused by us. The session already knows
      // its target and intent; the initial autoplay choice must not be made again here.
      return {
        time: playbackPosition(),
        resume: wantsToPlay(),
        volume: video.volume,
        muted: video.muted,
        playbackRate: video.playbackRate || 1
      };
    }

    // The expiry (seconds since the epoch) in an address's signature; 0 when it has none.
    function deadlineOf(representation) {
      try { return Number(new URL(representationUrl(representation)).searchParams.get("deadline")) || 0; }
      catch (_error) { return 0; }
    }

    // Whether a playinfo names, for any file already known, an address that expires sooner.
    function namesOlderAddresses(playinfo) {
      const listed = (item) => {
        const dash = dashBody(item)?.dash;
        return [...(dash?.video || []), ...(dash?.audio || []), ...[].concat(dash?.dolby?.audio || [], dash?.flac?.audio || [])];
      };
      const known = [...listed(currentPlayinfo), selectedVideo, selectedAudio].filter(Boolean);
      return listed(playinfo).some((item) => {
        const deadline = deadlineOf(item);
        return deadline > 0 && known.some((other) => sameRepresentation(other, item) && deadline < deadlineOf(other));
      });
    }

    // A refreshed playinfo names the same files with fresh signatures. The resolvers of a
    // running session keep reading their representation objects, so those objects receive
    // the new addresses; nothing else about the session changes.
    function refreshRepresentationUrls(target, source) {
      if (!target || !source || target === source) return;
      // Bilibili's page and the timed refresh both bring addresses, and the answer that
      // arrives last is not always the newer one.
      if (deadlineOf(source) < deadlineOf(target)) return;
      for (const key of ["baseUrl", "base_url", "backupUrl", "backup_url", "backup_url_list"]) {
        if (source[key] !== undefined) target[key] = source[key];
      }
    }

    // When the earliest signed address of the playing tracks expires, in seconds since the
    // epoch. 0 when no address carries a deadline.
    function urlDeadlineSeconds() {
      let earliest = 0;
      for (const representation of [selectedVideo, selectedAudio]) {
        const deadline = deadlineOf(representation);
        if (deadline > 0 && (!earliest || deadline < earliest)) earliest = deadline;
      }
      return earliest;
    }

    // Whether an address names one of this video's own files, on any node and with any
    // signature: Bilibili's own core asks its nodes for the very files BTR is playing (#49).
    let ownedPaths = { dash: null, paths: new Set() };
    function ownsMediaUrl(url) {
      const dash = selection?.dash;
      if (ownedPaths.dash !== dash) {
        const paths = new Set();
        for (const representation of [].concat(dash?.video || [], dash?.audio || [], dash?.dolby?.audio || [], dash?.flac?.audio || [])) {
          const addresses = [representationUrl(representation)].concat(representation?.backupUrl || representation?.backup_url || representation?.backup_url_list || []);
          for (const address of addresses) {
            try { if (address) paths.add(new URL(String(address)).pathname); } catch (_error) {}
          }
        }
        ownedPaths = { dash, paths };
      }
      try { return ownedPaths.paths.has(new URL(String(url), root.location?.href).pathname); }
      catch (_error) { return false; }
    }

    async function updatePlayinfo(playinfo) {
      if (destroyed) return;
      // A refreshed playinfo names a quality of its own; in 自动 the one playing stays. So does
      // a quality picked by hand that the viewer just left for 自动: the menu goes on showing
      // it there, and the playinfo's own quality is often a lower one (#69).
      const next = selectRepresentations(playinfo, preferredQuality, preferredCodec, preferredAudio, autoQuality, preferredQuality ? 0 : Number(selectedVideo?.id) || 0, efficient);
      // Bilibili's page and the timed refresh both bring playinfos, and the one that arrives
      // last is not always the newer one. An older one is dropped whole: kept as the current
      // playinfo it would hand its addresses to the next session, after a seek or a quality
      // change, although the running session was protected from them. Every file the two
      // name in common counts, not only the quality that is playing.
      if (playinfo !== currentPlayinfo && namesOlderAddresses(playinfo)) return;
      currentPlayinfo = playinfo;
      selection = next;
      await applySelection();
    }

    async function applySelection() {
      const candidate = session;
      const { preferred: nextVideo, audio } = selection;
      const audioChanged = !sameRepresentation(selectedAudio, audio);
      if (!audioChanged) refreshRepresentationUrls(selectedAudio, audio);
      const playing = sameRepresentation(selectedVideo, nextVideo);
      if (playing) refreshRepresentationUrls(selectedVideo, nextVideo);
      const request = candidate?.qualityRequest;
      if (request) {
        if (!audioChanged && sameRepresentation(request.representation, nextVideo)) {
          refreshRepresentationUrls(request.representation, nextVideo);
          return request.work;
        }
        candidate.qualityRequest = null;
        request.controller.abort(new DOMException("Quality request superseded", "AbortError"));
      }
      if (candidate?.videoSplice) {
        // Once the buffer mutation starts, it has to finish before a newer choice can
        // splice again. Read the current choice after that write, not the one we awaited for.
        await candidate.videoSplice.catch(() => {});
        if (sessionIsCurrent(candidate)) return applySelection();
        return;
      }
      if (!audioChanged && playing) return;
      const track = candidate?.tracks[0];
      if (cfg().smoothQualitySwitch
        && !audioChanged && Number(selectedVideo?.id) !== Number(nextVideo?.id)
        && track && candidate.playbackActivated && sessionIsCurrent(candidate)
        && !candidate.fatal && candidate.mediaSource.readyState !== "closed"
        && (mimeFor(selectedVideo, "video") === mimeFor(nextVideo, "video") || typeof track.sourceBuffer.changeType === "function")) {
        return requestVideoSwitch(candidate, track, nextVideo);
      }
      await startSession(nextVideo, playbackState());
    }

    // The native quality menu switches between qualities already in the playinfo without
    // asking for a new one, so the page tells us what was chosen. Choosing the quality that
    // is already playing does not restart anything.
    async function setQuality(quality) {
      const wanted = Math.max(0, Math.trunc(Number(quality)) || 0);
      if (destroyed || wanted === preferredQuality) return;
      preferredQuality = wanted;
      await updatePlayinfo(currentPlayinfo);
    }

    // In 自动 the native player may settle on another quality (see selectRepresentations).
    async function setAutoQuality(quality) {
      const wanted = Math.max(0, Math.trunc(Number(quality)) || 0);
      if (destroyed || wanted === autoQuality) return;
      autoQuality = wanted;
      if (preferredQuality) return;
      await updatePlayinfo(currentPlayinfo);
    }

    // The same for the codec picked in the 播放策略 menu.
    async function setCodec(codec) {
      const wanted = normalizeCodec(codec);
      if (destroyed || wanted === preferredCodec) return;
      preferredCodec = wanted;
      await updatePlayinfo(currentPlayinfo);
    }

    // handBack(video, time, play) asks Bilibili's own player to take the video back; it says
    // false when it cannot, and the old source is put back instead.
    function destroy({ resumeNative = true, handBack = null } = {}) {
      if (destroyed) return;
      // Read while the session still counts: one that is starting knows the viewer's intent.
      const state = playbackState();
      const time = playbackPosition() || original.currentTime;
      destroyed = true;
      releaseElement();
      clearTimeout(seekTimer);
      clearTimeout(idleTimer);
      stopBudgetWatch();
      headerController.abort(new DOMException("播放器已停止", "AbortError"));
      eventController.abort();
      sourceObserver.disconnect();
      if (session) disposeSession(session, true);
      delete video.dataset.btrMediaEngine;
      delete options.container.dataset.btrMseActive;
      if (resumeNative && typeof handBack === "function" && handBack(video, time, state.resume)) {
        // Bilibili's core remembers this position (see nativeRestore).
        rememberNativeRestore(restoreKey, time);
        return;
      }
      if (resumeNative && original.src) {
        // Bilibili's core reloads from here and remembers this position (see nativeRestore).
        rememberNativeRestore(restoreKey, time);
        video.src = original.src;
        video.volume = original.volume;
        video.muted = original.muted;
        // At the speed the viewer has now, not the one from before the takeover.
        video.playbackRate = state.playbackRate;
        video.load();
        video.dataset.btrSilentSeek = Date.now();
        try { video.currentTime = time; } catch (_error) {}
        // A video the viewer paused stays paused. One that was playing goes on once there is
        // something to play: Bilibili's core replaces this old source with a new one, and a
        // play() on the old one held the video back for seconds after the new one was ready
        // (seen on a real page).
        if (!state.resume) return;
        const play = () => {
          clearTimeout(giveUp);
          video.removeEventListener("canplay", play);
          video.play().catch(() => {});
        };
        const giveUp = setTimeout(() => video.removeEventListener("canplay", play), 15000);
        video.addEventListener("canplay", play);
      } else if (resumeNative && original.srcAttribute !== null) {
        video.setAttribute("src", original.srcAttribute);
        video.load();
      }
    }

    if (!document.getElementById("__btr_native_mse_style__")) {
      const style = document.createElement("style");
      style.id = "__btr_native_mse_style__";
      style.textContent = `
        [data-btr-mse-active="true"] .bpx-player-error-wrap,
        [data-btr-mse-active="true"] .bpx-player-error-panel,
        [data-btr-retaking="true"] .bpx-player-error-wrap,
        [data-btr-retaking="true"] .bpx-player-error-panel{display:none!important}
      `;
      (document.head || document.documentElement).append(style);
    }
    sourceObserver.observe(video, { attributes: true, attributeFilter: ["src"] });
    const hasInitialTime = options.initialTime !== undefined && Number.isFinite(Number(options.initialTime));
    const initialTime = hasInitialTime
      ? Math.max(0, Number(options.initialTime))
      : original.currentTime;
    // A video that has not started yet only starts by itself when the player's "自动开播" is on
    // (issue #13); the page passes that setting as options.autoplay.
    const initialResume = options.initialResume !== undefined
      ? Boolean(options.initialResume)
      : !original.wasPaused || (original.currentTime < 1 && options.autoplay !== false);
    lastSeen.time = initialTime;
    lastSeen.playing = initialResume;
    startSession(selectedVideo, {
      // The native player may already have rendered its first frames before the
      // accelerated MediaSource is ready. Preserve that exact position: forcing
      // every handoff below two seconds back to zero produces a visible replay.
      time: initialTime,
      forceTime: hasInitialTime,
      resume: initialResume,
      volume: original.volume,
      muted: original.muted,
      playbackRate: original.playbackRate || 1
    }).catch((error) => { if (session) fatal(session, error); });

    return Object.freeze({
      applySettings() { ensureBuffer(); },
      wantsToPlay,
      playbackPosition,
      destroy,
      setCodec,
      setQuality,
      setAutoQuality,
      updatePlayinfo,
      urlDeadlineSeconds,
      ownsMediaUrl,
      // The qualities this browser plays, each in the codec that would be used, with its
      // bitrate: what the page chooses among for 自动 (driveAutoQuality in page-hook.js).
      playableQualities: () => selection.videos.map((item) => ({ id: Number(item.id) || 0, bandwidth: Number(item.bandwidth) || 0 })).filter((item) => item.id),
      video,
      getDebug: () => ({
        version: "3.5.0",
        architecture: "bilibili-native-ui-progressive-mse-0.8-core",
        quality: qualityLabel(presentedVideo()),
        qualityId: Number(presentedVideo()?.id) || 0,
        qualitySwitching: Boolean(session?.qualityRequest || session?.videoSplice || session?.qualityBoundary),
        // Every quality the playinfo offers, whether this browser plays it or not.
        qualities: [...new Set((selection.dash?.video || []).map((item) => Number(item?.id) || 0).filter(Boolean))].sort((a, b) => b - a),
        // The element's own paused state; video.paused answers for the page (see above).
        elementPaused: elementPaused(),
        preferredQuality,
        autoQuality,
        preferredCodec,
        preferredAudio,
        codecFailuresBlocked: codecFailures.blocked,
        sessionStarts,
        codec: codecFamily(presentedVideo()),
        // Whether the browser says it decodes this stream in hardware; null when it has not said.
        hardwareDecode: efficient(presentedVideo()) ?? null,
        width: Number(presentedVideo()?.width) || 0,
        height: Number(presentedVideo()?.height) || 0,
        frameRate: frameRate(presentedVideo()),
        videoType: mimeFor(presentedVideo(), "video"),
        audioType: mimeFor(selection.audio, "audio"),
        videoBandwidth: Number(selectedVideo?.bandwidth) || 0,
        // The bitrate of the next half minute of the video being played, in kbit/s, from its
        // index. The bandwidth above is an average over the whole video: a busy stretch was
        // measured at nearly three times as much, and 自动 chooses by what is coming.
        videoKbpsAhead: kbpsAhead(session?.tracks?.find((track) => track.kind === "video"), Number(video.currentTime) || session?.startTime || 0),
        audioBandwidth: Number(selection.audio?.bandwidth) || 0,
        currentTime: Number(video.currentTime) || 0,
        mediaSourceState: session?.mediaSource?.readyState || "closed",
        playbackActivated: Boolean(session?.playbackActivated),
        resumeWanted: Boolean(session?.resumeWanted),
        sessionStartTime: session?.startTime || 0,
        startupBufferSeconds: session?.startupTargetSeconds || 0,
        startupWaitingEvents: session?.startupWaitingEvents || 0,
        bufferAheadLimit: session?.bufferAheadLimit || 0,
        // 二级缓冲: the seconds of video waiting in memory, and the bytes downloaded or on
        // their way and not yet written (see reserveBytes).
        reserve: session?.tracks?.length ? {
          seconds: Math.round([...(session.tracks.find((track) => track.kind === "video")?.ready || [])]
            .reduce((sum, index) => sum + (Number(session.tracks.find((track) => track.kind === "video").sidx.segments.at(index)?.durationSeconds) || 0), 0) * 10) / 10,
          bytes: reserveBytes(session),
          parked: Boolean(session.reserveParked),
          limitBytes: reserveLimitBytes()
        } : null,
        uiBufferLimit,
        urlDeadline: urlDeadlineSeconds(),
        // Errors from Bilibili's idle core that were kept out of the page's console.
        nativeLeftoversSuppressed: nativeLeftovers.suppressed,
        lastNativeLeftover: nativeLeftovers.last,
        progressiveAppends: session?.progressiveAppends || 0,
        underflowRebuffers: session?.underflowRebuffers || 0,
        seekReloads,
        nativeRestoresUndone,
        lastSeekMs: Math.round(lastSeekMs),
        stallsAfterSeek,
        timeline: timeline.slice(),
        tracks: (session?.tracks || []).map((track) => ({ kind: track.kind, nextIndex: track.nextIndex, segments: track.sidx.segments.length }))
      })
    });
  }

  installNativeErrorGuard();
  installMediaSourceWatch();
  installCodecFailureGuard();
  setTimeout(askSamples, 0);
  root.__BILI_NATIVE_MSE_PLAYER_FACTORY__ = Object.freeze({
    createNativePlayer, playbackDeadlineAt, qualityLabel, selectRepresentations, warmDecodeInfo, decodeEfficiency, codecPriority, backBufferSeconds,
    // The start path (page-hook.js): the warm start, the page cache it fills, the start-up
    // budget and what the short-visit ramp has counted.
    warmStart, decodeReady, startupBudget, pendingFirstSource,
    // page-hook.js: true from the takeover decision (the core's downloads stopped) until
    // Bilibili's player gets the video back; see installNativeErrorGuard.
    leftoverGuard: (on) => { takeoverDecided = Boolean(on); },
    // What a player calls once it has chosen (startSession); exposed for the tests.
    releaseWarm: (representations, time) => releaseWarm(representations.map(fileKeyOf), Number(time) || 0),
    pageCache: Object.freeze({ size: () => pageRanges.size, has: (representation, start, end) => Boolean(pageRanges.get(fileKeyOf(representation), start, end)) }),
    rampState: () => ({ ...ramp })
  });
})(globalThis);
