(function installUniversalReadahead(root) {
  "use strict";

  // 提前缓冲 for any page that plays video (MAIN world, created by universal-accel.js). The
  // player asks for one segment or byte range at a time; while it does, the segments and
  // ranges that follow are downloaded in parallel and kept in memory, and the player's later
  // requests for them are answered from memory at once. Nothing here needs a second CDN: the
  // gain is that the next minute of the same video is already on its way, several pieces at a
  // time, before the player asks.
  //
  // Which segments follow comes from the manifests that pass through the page (HLS playlists,
  // DASH MPDs; universal-stream-core.js parses them). A plain file read by ranges (MSE players,
  // DASH SegmentBase) is read ahead by ranges. Prefetches mirror the player's own request
  // (credentials, headers, referrer policy). A prefetch that fails, answers with something
  // else than the bytes asked for, or stalls while the player waits is simply not used: the
  // player's request then goes out as it would have. Only complete, checked answers are served.
  if (root.__BTR_UNIVERSAL_READAHEAD__) return;

  const STALL_MS = 3000;          // a prefetch the player waits for that receives nothing this long is dropped
  const PREFETCH_STALL_MS = 10000;
  const IDLE_RELEASE_MS = 120000; // hidden and paused this long: the memory is given back
  const MIN_FILE_REQUEST = 64 * 1024;
  const MAX_INFLIGHT_PER_TRACK = 4;
  const MEDIA_CTYPE_RE = /^(?:video|audio)\/|^application\/(?:mp4|vnd\.apple\.mpegurl|x-mpegurl|dash\+xml)|mp2t/i;
  const MEDIA_EXT_RE = /\.(?:m4s|mp4|m4v|m4a|ts|aac|webm|mkv|cmfv|cmfa|mp3|ogg|opus|flac|mov)$/i;
  const MANIFEST_EXT_RE = /\.(?:m3u8|mpd)$/i;
  const MANIFEST_CTYPE_RE = /mpegurl|dash\+xml/i;

  function create(deps) {
    const { nativeFetch, governor, core, stream } = deps;
    const now = () => performance.now();
    const doc = root.document;
    const opt = { aheadSeconds: stream.DEFAULTS.aheadSeconds, minLead: stream.DEFAULTS.minLeadSeconds, switchTail: stream.DEFAULTS.switchTail };
    const budget = () => deps.budgetBytes || stream.memoryBudget(root.navigator && root.navigator.deviceMemory);
    const store = stream.createByteStore(budget());
    const tracks = new Map();     // segment lists: HLS media playlists, DASH representations
    const segIndex = new Map();   // segment key -> { track, i }
    const renditions = new Map(); // playlist address -> { group, bandwidth, type } from an HLS master
    const fileInfo = new Map();   // file key -> { group, bandwidth, type, duration } from an MPD (SegmentBase)
    const files = new Map();      // file key -> state of a file read by ranges
    const mediaKeys = new Set();  // files that answered with a media type
    const noRangeHosts = new Set();
    const failed = new Map();     // job key -> until when it is not asked for again
    const active = new Map();     // group -> the track or file the player plays now
    const jobs = new Set();
    const hostRates = new Map();  // host -> bytes/s of one connection (EWMA)
    // A SPA can show hundreds of videos without a navigation. The byte budget
    // covers payloads, but manifests, request templates and URL indexes need limits too.
    const remember = (map, key, value, max) => {
      map.delete(key);
      if (map.size >= max) map.delete(map.keys().next().value);
      if (map instanceof Set) map.add(key);
      else map.set(key, value);
    };
    function retire(entity) {
      if (active.get(entity.group) === entity) active.delete(entity.group);
      for (const job of [...jobs]) if (job.track === entity || job.file === entity) abortJob(job);
      if (entity.kind === "segments") dropTrackPieces(entity, () => false);
      else store.drop(entity.key);
      entity.template = null;
    }
    function unindex(track) {
      for (const key of track.keys) if (segIndex.get(key)?.track === track) segIndex.delete(key);
    }
    function trimTracks(keep) {
      while (tracks.size > 32 || (segIndex.size > 40000 && tracks.size > 1)) {
        const candidates = [...tracks.values()].filter(t => t !== keep);
        const stale = candidates.find(t => active.get(t.group) !== t) || candidates[0];
        retire(stale); unindex(stale); tracks.delete(stale.id);
      }
    }
    const s = { hits: 0, joins: 0, misses: 0, prefetched: 0, prefetchBytes: 0, servedBytes: 0, wasted: 0, switches: 0, seeks: 0 };
    // Aggregate speed of everything this page downloads through the engine, and the same split
    // by how many connections were open: one, or three and more. When three connections do not
    // beat one, the link is shared (one bottleneck), not throttled per connection.
    const meter = { active: 0, since: 0, busy: 0, bytes: 0, rate: 0, area: 0, mark: 0, single: 0, multi: 0 };
    let enabled = true, parked = false, idleTimer = 0, changed = true;

    // ---- throughput ------------------------------------------------------------------------
    function meterArea() { const t = now(); meter.area += meter.active * (t - meter.mark); meter.mark = t; }
    function meterStart() { meterArea(); if (meter.active++ === 0) meter.since = now(); }
    function meterEnd() { meterArea(); if (--meter.active === 0) meter.busy += now() - meter.since; }
    const ewma = (old, sample) => (old ? 0.7 * old + 0.3 * sample : sample);
    function meterBytes(n) {
      meter.bytes += n;
      const busy = meter.busy + (meter.active ? now() - meter.since : 0);
      if (busy >= 250) {
        meterArea();
        const sample = meter.bytes * 1000 / busy, open = meter.area / busy;
        meter.rate = ewma(meter.rate, sample);
        if (open < 1.5) meter.single = ewma(meter.single, sample);
        else if (open >= 2.5) meter.multi = ewma(meter.multi, sample);
        meter.bytes = 0; meter.busy = 0; meter.area = 0; meter.since = now();
      }
    }
    // How many downloads at once. Parallel connections pay off when each one is limited on its
    // own; on a link with one bottleneck they only split it, and the segment the player needs
    // next arrives later. So, once playback runs and its buffer is short: two at a time, nearest
    // first, and one when three at once have proved no faster than one.
    const isShared = () => meter.single > 0 && meter.multi > 0 && meter.multi < 1.4 * meter.single;
    function inflightCap(track) {
      const ahead = playerAhead();
      if (ahead >= 32) return MAX_INFLIGHT_PER_TRACK;
      const players = videos().filter(v => v.readyState >= 2);
      if (!players.length) return MAX_INFLIGHT_PER_TRACK;
      // Judge the cushion in wall-clock seconds, including at 2x or 4x. When
      // parallel transfers barely keep up, let the closest piece finish alone
      // once, to measure whether the connections actually share one bottleneck.
      const speed = Math.max(1, ...players.map(v => v.playbackRate || 1));
      if (ahead >= 8 * speed) return MAX_INFLIGHT_PER_TRACK;
      const duration = track?.segments[track.lastIndex]?.duration;
      if (!meter.single && meter.multi && duration && track.count >= 3 && meter.multi < 1.5 * speed * track.avgBytes / duration) return 1;
      if (isShared()) return 1;
      return ahead >= 8 ? MAX_INFLIGHT_PER_TRACK : 2;
    }
    function noteConnection(host, bytes, ms) {
      if (bytes < 256 * 1024 || !(ms > 0)) return;
      const sample = bytes * 1000 / ms, old = hostRates.get(host);
      remember(hostRates, host, old ? 0.6 * old + 0.4 * sample : sample, 128);
    }

    // ---- what the player is doing ----------------------------------------------------------
    function videos() { try { return doc ? [...doc.getElementsByTagName("video")] : []; } catch (_error) { return []; } }
    function playerAhead() {
      let best = 0;
      for (const v of videos()) {
        try {
          const t = v.currentTime, b = v.buffered;
          for (let i = 0; i < b.length; i += 1) if (b.start(i) <= t + 0.25 && b.end(i) > t) best = Math.max(best, b.end(i) - t);
        } catch (_error) { /* detached */ }
      }
      return best;
    }
    function bufferedEnd() {
      let end = 0;
      for (const v of videos()) { try { const b = v.buffered; if (b.length) end = Math.max(end, b.end(b.length - 1)); } catch (_error) { /* detached */ } }
      return end;
    }
    function mainDuration() {
      let d = 0;
      for (const v of videos()) if (Number.isFinite(v.duration) && v.duration > d) d = v.duration;
      return d;
    }
    const playing = () => videos().some(v => !v.paused && !v.ended);
    // How many renditions the player can pick from for this group (bitrate ladder).
    function ladderSize(group) {
      let listed = 0, loaded = 0, files = 0;
      for (const r of renditions.values()) if (r.group === group) listed += 1;
      for (const t of tracks.values()) if (t.group === group) loaded += 1;
      for (const f of fileInfo.values()) if (f.group === group) files += 1;
      return Math.max(listed, loaded) + files;
    }
    // Seconds to fetch ahead. With a bitrate ladder the player may still be climbing it, and all
    // that was fetched for a rendition it leaves is thrown away; so the lead grows with each
    // request the player makes on the same rendition, full after RAMP_REQUESTS.
    const RAMP_REQUESTS = 6;
    function leadSeconds(entity) {
      const full = Math.max(opt.minLead, opt.aheadSeconds - playerAhead());
      if (!entity || entity.steady >= RAMP_REQUESTS || ladderSize(entity.group) < 2) return full;
      return Math.min(full, opt.minLead + (opt.aheadSeconds - opt.minLead) * entity.steady / RAMP_REQUESTS);
    }

    // ---- keys ------------------------------------------------------------------------------
    const segKey = (url, range) => `${stream.resourceKey(url)}|${range ? `${range.start}-${range.end}` : ""}`;
    function parseRange(value) {
      if (value == null) return null;
      const m = /^bytes=(\d+)-(\d*)$/i.exec(String(value).trim());
      if (!m) return undefined;
      const start = Number(m[1]), end = m[2] === "" ? null : Number(m[2]);
      if (!Number.isSafeInteger(start) || (end !== null && (!Number.isSafeInteger(end) || end < start))) return undefined;
      return { start, end };
    }
    const hostOf = url => { try { return new URL(url).host; } catch (_error) { return ""; } };

    // ---- manifests -------------------------------------------------------------------------
    function isManifest(url, ctype) {
      try { if (MANIFEST_EXT_RE.test(new URL(url).pathname)) return true; } catch (_error) { /* not a URL */ }
      return MANIFEST_CTYPE_RE.test(String(ctype || ""));
    }
    function guessType(segments) {
      const sample = segments.slice(0, 3).map(x => { try { return new URL(x.url).pathname; } catch (_error) { return ""; } });
      return sample.length && sample.every(p => /\.(?:aac|m4a|mp3|ac3|ec3|cmfa)$/i.test(p)) ? "audio" : "main";
    }
    function setSegments(id, info, segments, live) {
      if (segments.length > 40000) return;
      let track = tracks.get(id);
      if (!track) {
        track = { id, kind: "segments", group: info.group, type: info.type, bandwidth: info.bandwidth || 0, segments: [], keys: [], lastIndex: null, lastKey: "", lastSn: null, template: null, lastAt: 0, avgBytes: 0, count: 0 };
        tracks.set(id, track);
      }
      unindex(track);
      track.group = info.group; track.type = info.type; track.bandwidth = info.bandwidth || track.bandwidth;
      track.segments = segments; track.live = live;
      track.keys = segments.map(x => segKey(x.url, x.range));
      track.keys.forEach((key, i) => segIndex.set(key, { track, i }));
      trimTracks(track);
      if (track.lastKey) {
        const at = segIndex.get(track.lastKey);
        // A live window that slid past the last segment asked for: all it lists comes after it.
        track.lastIndex = at && at.track === track ? at.i : track.lastSn !== null ? segments.findIndex(x => x.sn === track.lastSn) : null;
        if (track.lastIndex !== null && track.lastIndex < 0) track.lastIndex = segments.length && track.lastSn < segments[0].sn ? -1 : null;
      }
      changed = true;
      if (track.lastIndex !== null && active.get(track.group) === track) pump(track);
    }
    function observeManifest(url, text) {
      if (!enabled) return;
      const body = String(text || "");
      try {
        if (/^\uFEFF?#EXTM3U/.test(body)) {
          const list = stream.parseM3u8(body, url);
          if (!list) return;
          if (list.kind === "master") {
            for (const v of list.variants) remember(renditions, stream.resourceKey(v.url), { group: "hls:main", type: "main", bandwidth: v.bandwidth }, 256);
            for (const r of list.renditions) {
              if (r.type === "SUBTITLES" || r.type === "CLOSED-CAPTIONS") continue;
              remember(renditions, stream.resourceKey(r.url), { group: r.type === "AUDIO" ? `hls:audio:${r.groupId}` : "hls:main", type: r.type === "AUDIO" ? "audio" : "main", bandwidth: 0 }, 256);
            }
            return;
          }
          const id = stream.resourceKey(url);
          const info = renditions.get(id) || { group: `hls:${guessType(list.segments)}`, type: guessType(list.segments), bandwidth: 0 };
          setSegments(id, info, list.segments, list.live);
        } else if (/<MPD[\s>]/.test(body)) {
          const mpd = stream.parseMpd(body, url, { now: Date.now() });
          if (!mpd) return;
          for (const t of mpd.tracks) {
            if (t.type === "text" || t.type === "image") continue;
            const info = { group: `dash:${t.group}`, type: t.type, bandwidth: t.bandwidth };
            if (t.segments) setSegments(`${stream.resourceKey(url)}#${t.group}#${t.id}`, info, t.segments, mpd.live);
            else if (t.file) remember(fileInfo, stream.resourceKey(t.file), { ...info, duration: t.duration }, 256);
          }
        }
      } catch (_error) { /* a manifest we cannot read: no read-ahead for it */ }
    }
    function observeResponse(url, status, headers) {
      if (!enabled || !headers) return;
      try {
        const key = stream.resourceKey(url);
        const ctype = headers.get("content-type") || "";
        if (MEDIA_CTYPE_RE.test(ctype) && !MANIFEST_CTYPE_RE.test(ctype)) remember(mediaKeys, key, null, 1024);
        const cr = core.parseContentRange(headers.get("content-range"));
        if (status === 206 && cr && cr.total !== null) { const f = files.get(key); if (f) f.total = cr.total; }
      } catch (_error) { /* headers we cannot read */ }
    }

    // ---- jobs ------------------------------------------------------------------------------
    // One prefetch: a segment or a byte range of a file, downloaded whole and checked before
    // anything is kept.
    function startJob(spec) {
      const controller = new AbortController();
      const job = { ...spec, controller, received: 0, startedAt: 0, progressAt: now(), state: "queued",
        opts: { prefetch: true, priority: spec.priority || 0 } };
      job.done = (async () => {
        let release = null, counted = false;
        try {
          release = await governor.acquire(spec.host, controller.signal, job.opts);
          job.state = "running"; job.startedAt = now(); job.progressAt = job.startedAt;
          meterStart(); counted = true;
          const headers = new Headers(spec.template.headers || undefined);
          headers.delete("range");
          if (spec.end !== null) headers.set("Range", core.rangeHeader(spec.start, spec.end));
          const init = { method: "GET", headers, signal: controller.signal, credentials: spec.template.credentials || "same-origin", mode: "cors" };
          for (const k of ["referrer", "referrerPolicy", "cache", "redirect"]) if (spec.template[k]) init[k] = spec.template[k];
          if (spec.distance > 2) init.priority = "low";
          const res = await nativeFetch(spec.url, init);
          const cr = core.parseContentRange(res.headers.get("content-range"));
          let total = null, expect = null;
          if (spec.end === null) {
            if (res.status !== 200) throw new Error(`status-${res.status}`);
          } else {
            if (res.status === 200) { remember(noRangeHosts, spec.host, null, 128); throw new Error("no-range"); }
            if (res.status !== 206) throw new Error(`status-${res.status}`);
            if (cr) {
              if (cr.start !== spec.start || cr.end > spec.end) throw new Error("content-range");
              total = cr.total; expect = cr.end - cr.start + 1;
            }
          }
          const cl = res.headers.get("content-length");
          if (expect === null && cl !== null && /^\d+$/.test(cl) && !res.headers.get("content-encoding")) expect = Number(cl);
          if (spec.end !== null && expect !== null && expect > spec.end - spec.start + 1) throw new Error("content-length");
          // A server can ignore Range, misstate its size, or stream forever.
          // Bound all in-progress bodies too, before copying a completed one.
          if (expect !== null && expect > store.limit) throw new Error("oversize");
          const reader = res.body.getReader(), parts = [];
          for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            job.received += value.byteLength;
            if (controller.signal.aborted || (expect !== null && job.received > expect) || outstanding() > store.limit) throw new Error("overrun");
            parts.push(value); job.progressAt = now(); meterBytes(value.byteLength);
            if (spec.end !== null && job.received > spec.end - spec.start + 1) throw new Error("overrun");
          }
          if (expect !== null && job.received !== expect) throw new Error("short");
          if (!job.received) throw new Error("empty");
          const bytes = new Uint8Array(job.received);
          let at = 0;
          for (const p of parts) { bytes.set(p, at); at += p.byteLength; }
          if (spec.end === null) total = bytes.byteLength;
          else if (total === null && spec.file && bytes.byteLength < spec.end - spec.start + 1) total = spec.start + bytes.byteLength;
          noteConnection(spec.host, bytes.byteLength, now() - job.startedAt);
          if (controller.signal.aborted) return false;
          const meta = [...res.headers].filter(([k]) => !/^(?:content-range|content-length|content-encoding|transfer-encoding)$/i.test(k));
          if (!store.put(spec.key, spec.start, bytes, { total, meta, tag: spec.tag })) return false;
          if (spec.file && total !== null) spec.file.total = total;
          if (spec.track) {
            const t = spec.track;
            t.count += 1; t.avgBytes = t.avgBytes ? t.avgBytes + (bytes.byteLength - t.avgBytes) / Math.min(t.count, 8) : bytes.byteLength;
          }
          s.prefetched += 1; s.prefetchBytes += bytes.byteLength;
          governor.success(spec.host);
          job.state = "ok";
          return true;
        } catch (_error) {
          job.state = "fail";
          if (!controller.signal.aborted) {
            controller.abort();
            governor.failure(spec.host);
            remember(failed, jobKey(spec.key, spec.start, spec.end), now() + 30000, 512);
          }
          return false;
        } finally {
          if (counted) meterEnd();
          if (release) release();
          jobs.delete(job);
          changed = true;
          if (!job.waited && !parked) setTimeout(() => (job.track ? pump(job.track) : job.file && pumpFile(job.file)), 0);
        }
      })();
      jobs.add(job);
      return job;
    }
    const jobKey = (key, start, end) => `${key}|${start}|${end}`;
    function recentlyFailed(key, start, end) {
      const until = failed.get(jobKey(key, start, end));
      if (until === undefined) return false;
      if (until > now()) return true;
      failed.delete(jobKey(key, start, end));
      return false;
    }
    function abortJob(job) { if (job.state === "queued" || job.state === "running") { job.controller.abort(); job.state = "fail"; jobs.delete(job); } }
    function jobFor(key, start, end) {
      for (const job of jobs) if (job.key === key && job.start === start && job.end === end) return job;
      return null;
    }
    function jobCovering(key, at) {
      for (const job of jobs) if (job.key === key && job.end !== null && job.start <= at && at <= job.end) return job;
      return null;
    }

    // ---- planning --------------------------------------------------------------------------
    function outstanding(reserve = false) {
      let n = 0;
      for (const job of jobs) n += reserve ? Math.max(job.estimate || 0, job.received) : job.received;
      return n;
    }
    const budgetLeft = () => store.limit - store.size - outstanding(true);
    function estimateSegment(track, i) {
      const seg = track.segments[i];
      if (seg.range) return seg.range.end - seg.range.start + 1;
      if (track.avgBytes) return track.avgBytes * 1.2;
      if (track.bandwidth) return track.bandwidth / 8 * (seg.duration || 4);
      return 2 * 1048576;
    }
    function segmentHeld(track, i) {
      const seg = track.segments[i], key = stream.resourceKey(seg.url);
      if (seg.range) return store.covers(key, seg.range.start, seg.range.end) || Boolean(jobFor(key, seg.range.start, seg.range.end)) || recentlyFailed(key, seg.range.start, seg.range.end);
      const f = store.file(key);
      return Boolean((f && f.total !== null && store.covers(key, 0, f.total - 1)) || jobFor(key, 0, null)) || recentlyFailed(key, 0, null);
    }
    function fitBudget() { const b = budget(); if (b !== store.limit) store.setLimit(b); }
    function pump(track) {
      fitBudget();
      if (!enabled || parked || track.lastIndex === null || active.get(track.group) !== track || !track.template) return;
      const running = [...jobs].filter(j => j.track === track).length, cap = inflightCap(track);
      if (running >= cap) return;
      const plan = stream.planSegments(track.segments, track.lastIndex, leadSeconds(track), Math.max(0, budgetLeft()),
        i => estimateSegment(track, i), i => segmentHeld(track, i));
      for (const i of plan.slice(0, cap - running)) {
        const seg = track.segments[i];
        const host = hostOf(seg.url);
        if (seg.range && noRangeHosts.has(host)) continue;
        startJob({ url: seg.url, key: stream.resourceKey(seg.url), host, start: seg.range ? seg.range.start : 0, end: seg.range ? seg.range.end : null,
          track, sn: seg.sn, tag: { track, sn: seg.sn }, template: track.template, distance: i - track.lastIndex,
          priority: -(i - track.lastIndex), estimate: estimateSegment(track, i) });
      }
    }
    // Bytes a second of playback of a file read by ranges: the manifest's bandwidth; else what
    // the player has used so far (bytes asked for over seconds buffered); else size over duration.
    function fileBps(file) {
      if (file.bandwidth) return file.bandwidth / 8;
      const end = bufferedEnd();
      if (end > 4 && file.lastEnd > 0) return (file.lastEnd + 1) / end;
      const d = file.duration || mainDuration();
      return file.total && d > 0 ? file.total / d : 0;
    }
    function fileAheadBytes(file) {
      const seconds = leadSeconds(file), bps = fileBps(file);
      return bps ? seconds * bps : stream.DEFAULTS.fileAheadBytes * seconds / opt.aheadSeconds;
    }
    function fileHeld(file, start, end) {
      if (recentlyFailed(file.key, start, end)) return true;
      const reach = store.reach(file.key, start, end);
      for (let at = reach + 1; at <= end;) {
        const job = jobCovering(file.key, at);
        if (!job) return false;
        at = job.end + 1;
      }
      return true;
    }
    function pumpFile(file) {
      fitBudget();
      if (!enabled || parked || file.lastEnd === null || active.get(file.group) !== file || !file.template || noRangeHosts.has(file.host)) return;
      const running = [...jobs].filter(j => j.file === file).length, cap = inflightCap();
      if (running >= cap) return;
      const ahead = Math.max(2 * file.chunk, Math.min(fileAheadBytes(file), Math.max(0, budgetLeft())));
      const plan = stream.planFileChunks(file.lastEnd, ahead, file.chunk, file.total, (a, b) => fileHeld(file, a, b));
      for (const c of plan.slice(0, cap - running)) {
        if (budgetLeft() < c.end - c.start + 1) break;
        const distance = Math.ceil((c.start - file.lastEnd) / file.chunk);
        startJob({ url: file.url, key: file.key, host: file.host, start: c.start, end: c.end, file, tag: { file, start: c.start },
          template: file.template, distance, priority: -distance, estimate: c.end - c.start + 1 });
      }
    }

    // ---- the player's requests ---------------------------------------------------------------
    // Pieces and jobs of a segment list are told apart by sequence number: indexes move when a
    // live playlist slides.
    function dropTrackPieces(track, keep) {
      store.dropWhere((_key, piece) => piece.tag && piece.tag.track === track && !keep(piece.tag.sn));
    }
    function onSegment(track, i, template) {
      const prev = active.get(track.group);
      if (prev && prev !== track) {
        // The player changed rendition: keep only a short tail of the old one.
        s.switches += 1;
        const keepTo = prev.kind === "segments" && prev.lastSn !== null ? prev.lastSn + opt.switchTail : -Infinity;
        for (const job of [...jobs]) if ((job.track === prev && job.sn > keepTo) || (job.file && job.file === prev)) abortJob(job);
        if (prev.kind === "segments") dropTrackPieces(prev, sn => sn <= keepTo);
      }
      if (prev !== track) track.steady = 0;
      track.steady = (track.steady || 0) + 1;
      tracks.delete(track.id); tracks.set(track.id, track);
      active.set(track.group, track);
      if (track.lastIndex !== null && (i < track.lastIndex || i > track.lastIndex + windowCount(track) + 1)) {
        // A seek: what was fetched for the old position is of no use.
        s.seeks += 1;
        const from = track.segments[i].sn, to = track.segments[Math.min(track.segments.length - 1, i + windowCount(track))].sn;
        for (const job of [...jobs]) if (job.track === track && (job.sn < from || job.sn > to)) abortJob(job);
        dropTrackPieces(track, sn => sn >= from && sn <= to);
      }
      track.lastIndex = i; track.lastKey = track.keys[i]; track.lastSn = track.segments[i].sn;
      track.template = template; track.lastAt = now();
      dropTrackPieces(track, sn => sn >= track.lastSn);
      changed = true;
    }
    function windowCount(track) {
      let t = 0, n = 0;
      for (let k = (track.lastIndex || 0) + 1; k < track.segments.length && t < opt.aheadSeconds * 1.5; k += 1) { t += track.segments[k].duration || 0; n += 1; }
      return n;
    }
    function onFile(key, url, range, template) {
      let file = files.get(key);
      const info = fileInfo.get(key);
      if (!file) {
        file = { key, url, host: hostOf(url), kind: "file", group: info ? info.group : `file:${key}`, type: info ? info.type : "main",
          bandwidth: info ? info.bandwidth : 0, duration: info ? info.duration : 0, total: null, lastStart: null, lastEnd: null, chunk: 0, template: null, lastAt: 0 };
        if (files.size >= 32) {
          const first = files.values().next().value;
          retire(first); files.delete(first.key);
        }
        files.set(key, file);
      }
      const end = range.end !== null ? range.end : file.total !== null ? file.total - 1 : null;
      if (end === null || end - range.start + 1 < MIN_FILE_REQUEST) return;
      const prev = active.get(file.group);
      if (prev && prev !== file) {
        s.switches += 1;
        for (const job of [...jobs]) if (job.file === prev || job.track === prev) abortJob(job);
        if (prev.kind === "file") store.drop(prev.key);
      }
      if (prev !== file) file.steady = 0;
      file.steady = (file.steady || 0) + 1;
      files.delete(key); files.set(key, file);
      active.set(file.group, file);
      if (file.lastEnd !== null) {
        const ahead = fileAheadBytes(file) + 2 * file.chunk;
        if (range.start > file.lastEnd + ahead || end < file.lastStart) {
          s.seeks += 1;
          for (const job of [...jobs]) if (job.file === file && (job.end < range.start || job.start > end + ahead)) abortJob(job);
          store.dropWhere((k, piece) => k === key && (piece.end < range.start || piece.start > end + ahead));
        }
      }
      file.lastStart = range.start; file.lastEnd = end; file.url = url; file.template = template; file.lastAt = now();
      file.chunk = Math.max(stream.DEFAULTS.fileChunkMin, Math.min(stream.DEFAULTS.fileChunkMax, end - range.start + 1));
      if (range.start > 0) store.release(key, 0, range.start - 1);
      changed = true;
    }

    // An answer from memory: { status, statusText, headers, bytes, pace }.
    function answerFrom(key, start, end, whole, group) {
      const file = store.file(key);
      if (!file) return null;
      const bytes = store.read(key, start, end);
      if (!bytes) return null;
      const total = file.total;
      const headers = core.synthesizeHeaders(file.meta || [], whole ? { status: 200, total: bytes.byteLength } : { status: 206, start, end, total });
      store.release(key, start, end);
      s.servedBytes += bytes.byteLength;
      changed = true;
      // Several renditions to choose from: hand the bytes over at the speed they came in, so
      // the player's own bandwidth estimate stays true. A single rendition gets them at once.
      let pace = 0;
      if (group && ladderSize(group) > 1) pace = meter.rate;
      return { status: whole ? 200 : 206, statusText: whole ? "OK" : "Partial Content", headers, bytes, pace };
    }
    function waitFor(list, finish) {
      for (const job of list) {
        job.waited = true;
        if (job.opts.prefetch) { job.opts.prefetch = false; job.progressAt = now(); }
      }
      governor.kick();
      return new Promise(resolve => {
        let settled = false;
        const timer = setInterval(() => {
          const stalled = list.find(job => (job.state === "running" || job.state === "queued") && now() - job.progressAt > STALL_MS);
          if (stalled) {
            // Avoid paying for the same bytes twice during a short outage if
            // playback still has a cushion. Give a stalled job at most 2s extra.
            if (!stalled.grace && stalled.received > 0 && playerAhead() > 2) {
              stalled.grace = true; stalled.progressAt += 2000;
              return;
            }
            settled = true; clearInterval(timer);
            for (const job of list) abortJob(job);
            resolve(null);
          }
        }, 250);
        Promise.all(list.map(job => job.done)).then(() => {
          if (settled) return;
          clearInterval(timer);
          resolve(finish());
        });
      });
    }
    function lookup(key, range, group) {
      if (!range) {
        const file = store.file(key);
        if (file && file.total !== null && store.covers(key, 0, file.total - 1)) { s.hits += 1; return Promise.resolve(answerFrom(key, 0, file.total - 1, true, group)); }
        const job = jobFor(key, 0, null);
        if (!job) return null;
        s.joins += 1;
        return waitFor([job], () => {
          const f = store.file(key);
          return f && f.total !== null ? answerFrom(key, 0, f.total - 1, true, group) : null;
        });
      }
      const file = store.file(key);
      let end = range.end;
      if (end === null) { if (!file || file.total === null) return null; end = file.total - 1; }
      if (file && file.total !== null) end = Math.min(end, file.total - 1);
      if (store.covers(key, range.start, end)) { s.hits += 1; return Promise.resolve(answerFrom(key, range.start, end, false, group)); }
      const list = [];
      for (let at = store.reach(key, range.start, end) + 1; at <= end;) {
        const job = jobCovering(key, at);
        if (!job) return null;
        list.push(job);
        at = Math.max(job.end, store.reach(key, job.end + 1, end)) + 1;
      }
      s.joins += 1;
      return waitFor(list, () => {
        const f = store.file(key);
        let e = range.end === null ? (f && f.total !== null ? f.total - 1 : null) : range.end;
        if (e === null) return null;
        if (f && f.total !== null) e = Math.min(e, f.total - 1);
        return store.covers(key, range.start, e) ? answerFrom(key, range.start, e, false, group) : null;
      });
    }

    // Called for each GET the page sends through fetch or XHR. Returns a promise of an answer
    // from memory (null: send the request as usual), or null when there is nothing to wait for.
    function request(req) {
      if (!enabled) return null;
      let range;
      try {
        if (String(req.method || "GET").toUpperCase() !== "GET") return null;
        const headers = req.headers;
        for (const name of ["if-range", "if-match", "if-none-match", "if-modified-since", "if-unmodified-since"]) if (headers.has(name)) return null;
        range = parseRange(headers.get("range"));
        if (range === undefined) return null;
      } catch (_error) { return null; }
      const url = req.url, key = stream.resourceKey(url);
      const at = segIndex.get(segKey(url, range && range.end !== null ? range : null));
      const isFile = !at && range && (fileInfo.has(key) || mediaKeys.has(key) || MEDIA_EXT_RE.test(safePath(url)));
      if (!at && !isFile) return null;
      if (parked) wake();
      const template = { ...req.template, headers: [...req.headers].filter(([k]) => k.toLowerCase() !== "range") };
      let answer = null, after = null;
      if (at) {
        onSegment(at.track, at.i, template);
        answer = lookup(key, range && range.end !== null ? range : null, at.track.group);
        after = () => pump(at.track);
      } else {
        onFile(key, url, range, template);
        answer = lookup(key, range, null);
        const file = files.get(key);
        after = () => pumpFile(file);
      }
      if (!answer) s.misses += 1;
      // Let a cold player's own request enter the network queue before its followers.
      if (at && !answer && at.track.steady === 1 && doc) setTimeout(after, 0);
      else after();
      armTicker();
      return answer;
    }
    function safePath(url) { try { return new URL(url).pathname; } catch (_error) { return ""; } }

    // What one connection to `host` has delivered lately (bytes/s), or 0 when unknown; and
    // what playback of `url` needs, when a manifest said.
    function hostRate(host) { return hostRates.get(host) || 0; }
    function needBps(url, range) {
      const key = stream.resourceKey(url);
      const f = fileInfo.get(key);
      if (f && f.bandwidth) return f.bandwidth / 8;
      const at = segIndex.get(segKey(url, range || null));
      return at && at.track.bandwidth ? at.track.bandwidth / 8 : 0;
    }

    // ---- memory and lifetime -----------------------------------------------------------------
    // Over the budget, what goes first: pieces of renditions not playing, then the farthest ahead.
    store.rank = (_key, piece) => {
      const tag = piece.tag;
      if (!tag) return piece.used - 1e12;
      const owner = tag.track || tag.file;
      if (!owner || active.get(owner.group) !== owner) return piece.used - 1e12;
      return tag.track ? -tag.sn : -tag.start / 1048576;
    };
    function clearAll() {
      clearTimeout(ticker); ticker = 0;
      for (const job of [...jobs]) abortJob(job);
      store.clear();
      changed = true;
    }
    function park() { parked = true; clearAll(); }
    function wake() { clearTimeout(idleTimer); if (!parked) { armTicker(); return; } parked = false; armTicker(); for (const t of active.values()) (t.kind === "file" ? pumpFile(t) : pump(t)); }
    function armIdle() {
      clearTimeout(idleTimer);
      if (!doc || doc.visibilityState !== "hidden" || playing()) return;
      idleTimer = setTimeout(() => { if (doc.visibilityState === "hidden" && !playing()) park(); }, IDLE_RELEASE_MS);
    }
    if (doc) {
      doc.addEventListener("visibilitychange", () => (doc.visibilityState === "hidden" ? armIdle() : wake()));
      doc.addEventListener("pause", armIdle, true);
      doc.addEventListener("play", wake, true);
      doc.addEventListener("seeking", () => { changed = true; }, true);
    }
    if (typeof root.addEventListener === "function") root.addEventListener("pagehide", () => clearAll());

    // ---- numbers for the popup and the 通用播放器 -----------------------------------------------
    function storeAhead() {
      let min = Infinity;
      for (const t of active.values()) {
        if (now() - t.lastAt > 60000 || t.type === "text") continue;
        let sec = 0;
        if (t.kind === "segments") {
          sec = t.lastIndex === null ? 0 : stream.heldSeconds(t.segments, t.lastIndex, i => {
            const seg = t.segments[i], key = stream.resourceKey(seg.url);
            if (seg.range) return store.covers(key, seg.range.start, seg.range.end);
            const f = store.file(key);
            return Boolean(f && f.total !== null && store.covers(key, 0, f.total - 1));
          });
        } else if (t.lastEnd !== null) {
          const bytes = store.reach(t.key, t.lastEnd + 1, Number.MAX_SAFE_INTEGER) - t.lastEnd;
          const bps = fileBps(t);
          sec = bps ? bytes / bps : 0;
        }
        min = Math.min(min, sec);
      }
      return Number.isFinite(min) ? min : 0;
    }
    function snapshot() {
      const running = [...jobs].filter(j => j.state === "running").length;
      return stream.statsSnapshot({
        playerAhead: playerAhead(), storeAhead: storeAhead(), cacheBytes: store.size, budgetBytes: store.limit,
        hits: s.hits, joins: s.joins, misses: s.misses, prefetched: s.prefetched, prefetchBytes: s.prefetchBytes,
        wasted: Math.max(0, s.prefetchBytes - s.servedBytes - store.size), connections: governor.running || running,
        shared: isShared()
      });
    }
    // Every second while a video plays (and once after anything changed): keep read-ahead
    // going as the player's own buffer drains, and tell whoever listens.
    // Pages with no stream and paused, settled players have no periodic timer.
    let ticker = 0;
    function armTicker() {
      if (ticker || !enabled || parked || !active.size) return;
      ticker = setTimeout(tick, 1000);
      ticker.unref?.();
    }
    function tick() {
      ticker = 0;
      if (!enabled || parked) return;
      const isPlaying = playing();
      if (isPlaying) for (const t of active.values()) {
        if (now() - t.lastAt < 60000) (t.kind === "file" ? pumpFile(t) : pump(t));
      }
      if (isPlaying || changed || jobs.size) { changed = false; if (deps.publish) deps.publish(snapshot()); }
      if (isPlaying || jobs.size) armTicker();
    }

    return {
      request, observeManifest, observeResponse, isManifest, hostRate, needBps, snapshot,
      get rate() { return meter.rate; },
      get shared() { return isShared(); },
      setEnabled(on) {
        enabled = on !== false;
        if (enabled) { armTicker(); return; }
        clearTimeout(idleTimer);
        clearAll();
        for (const map of [tracks, segIndex, files, active, fileInfo, renditions, failed, mediaKeys, noRangeHosts, hostRates]) map.clear();
      },
      setAhead(seconds) { if (seconds > 0) opt.aheadSeconds = seconds; },
      noteTransfer: noteConnection,
      _debug: { store, jobs, tracks, files, active, segIndex, park, wake }
    };
  }

  root.__BTR_UNIVERSAL_READAHEAD__ = Object.freeze({ create });
})(globalThis);
