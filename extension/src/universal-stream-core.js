(function installUniversalStreamCore(root) {
  "use strict";

  // Pure logic of 提前缓冲 (universal-readahead.js): what the manifests that pass through the
  // page say (HLS playlists, DASH MPDs), which segments or byte ranges to fetch ahead of the
  // player, a memory store of downloaded bytes, when one connection is fast enough not to
  // split, and how far the players' own buffer goals are raised. No DOM, no network:
  // unit-tested in node.
  //
  // Ideas taken from open-source players and loaders (read, not copied):
  //   p2p-media-loader (Apache-2.0): a prefetch queue that starts at the segment the player
  //     asked for and walks forward through a time window; a memory store with a device limit
  //     that drops what lies behind the playhead first.
  //   hls.js (Apache-2.0): buffer goal = max(8·maxBufferSize / bitrate, maxBufferLength),
  //     capped by maxMaxBufferLength; byte-range requests are "bytes=start-(end-1)".
  //   dash.js (BSD-3-Clause), shaka-player (Apache-2.0), video.js VHS (Apache-2.0): the
  //     buffer settings raised in raise*().
  //   This repository's Bilibili kernel: queue classes served in order with the nearest
  //     deadline first (idm-downloader.js), a reserve sized by navigator.deviceMemory and
  //     dropped when the tab is hidden and paused (native-mse-player.js), disjoint byte
  //     pieces answered only when every byte is held (range-core.js createRangeCache).
  if (root.__BTR_UNIVERSAL_STREAM__) return;

  const MIB = 1048576;
  const DEFAULTS = Object.freeze({
    aheadSeconds: 90,          // what should be downloaded ahead of the playhead, player + store
    minLeadSeconds: 16,        // the store keeps at least this far past the player's request
    maxSegmentsPerTrack: 20000,
    fileChunkMin: 512 * 1024,
    fileChunkMax: 8 * MIB,
    fileAheadBytes: 48 * MIB,  // byte read-ahead of a plain file when its bitrate is unknown
    switchTail: 2,             // segments of a rendition the player left that are kept
    splitMinBytes: 2 * MIB,    // a transfer with less left than this is not worth a second connection
    splitAfterMs: 1000,        // ... nor one that will be over this soon at its current speed
    fastBps: 64 * MIB          // one connection at least this fast is never split (bytes/s)
  });

  // ---- memory budget -----------------------------------------------------------------------
  // min(256 MB, 32 MB per GB of device memory). navigator.deviceMemory is 0.25 … 8 (capped).
  function memoryBudget(deviceMemory) {
    const gb = Number(deviceMemory) > 0 ? Number(deviceMemory) : 4;
    return Math.round(Math.max(32 * MIB, Math.min(256 * MIB, gb * 32 * MIB)));
  }

  // ---- URLs ----------------------------------------------------------------------------------
  function resolve(url, base) {
    try { return new URL(String(url).trim(), base).href; } catch (_error) { return ""; }
  }
  // The key a resource is filed under: its address without the fragment.
  function resourceKey(url) {
    const at = String(url).indexOf("#");
    return at < 0 ? String(url) : String(url).slice(0, at);
  }

  // ---- HLS -----------------------------------------------------------------------------------
  // Attribute list of a tag: KEY=VALUE,KEY="quoted, value"
  function parseAttributes(text) {
    const out = {};
    const re = /([A-Z0-9-]+)=("[^"]*"|[^,]*)/g;
    let m;
    while ((m = re.exec(text))) out[m[1]] = m[2].startsWith("\"") ? m[2].slice(1, -1) : m[2];
    return out;
  }
  function parseByteRangeSpec(value, previousEnd) {
    const m = /^\s*(\d+)(?:@(\d+))?\s*$/.exec(String(value || ""));
    if (!m) return null;
    const length = Number(m[1]);
    const start = m[2] !== undefined ? Number(m[2]) : previousEnd;
    if (!Number.isSafeInteger(length) || length <= 0 || !Number.isSafeInteger(start) || start < 0) return null;
    return { start, end: start + length - 1 };
  }

  // A playlist: { kind: "master", variants, renditions } or { kind: "media", segments, ... }.
  // Segments: { url, range: {start, end} | null, duration, start, sn, map: {url, range} | null }.
  function parseM3u8(text, baseUrl) {
    const lines = String(text || "").replace(/^\uFEFF/, "").split(/\r?\n/);
    if (!lines.length || !/^#EXTM3U/.test(lines[0].trim())) return null;
    if (lines.some(line => line.startsWith("#EXT-X-STREAM-INF"))) {
      const variants = [], renditions = [];
      for (let i = 0; i < lines.length; i += 1) {
        const line = lines[i].trim();
        if (line.startsWith("#EXT-X-STREAM-INF:")) {
          const attrs = parseAttributes(line.slice(18));
          let j = i + 1;
          while (j < lines.length && (!lines[j].trim() || lines[j].trim().startsWith("#"))) j += 1;
          if (j < lines.length) {
            const url = resolve(lines[j].trim(), baseUrl);
            if (url) variants.push({ url, bandwidth: Number(attrs.BANDWIDTH) || 0, audio: attrs.AUDIO || "", codecs: attrs.CODECS || "", resolution: attrs.RESOLUTION || "" });
            i = j;
          }
        } else if (line.startsWith("#EXT-X-MEDIA:")) {
          const attrs = parseAttributes(line.slice(13));
          if (attrs.URI) {
            const url = resolve(attrs.URI, baseUrl);
            if (url) renditions.push({ url, type: String(attrs.TYPE || "").toUpperCase(), groupId: attrs["GROUP-ID"] || "", name: attrs.NAME || "" });
          }
        }
      }
      return { kind: "master", variants, renditions };
    }
    const segments = [];
    let duration = null, range = null, map = null, sequence = 0, time = 0, endList = false, target = 0, type = "";
    let pendingByteRange = null;
    const lastEnd = new Map();   // url -> next byte after the previous byte-range segment of that file
    let discontinuity = false, key = null;   // the key in force: {method, url, iv, format}
    for (const raw of lines) {
      const line = raw.trim();
      if (!line) continue;
      if (line.startsWith("#")) {
        if (line.startsWith("#EXTINF:")) duration = parseFloat(line.slice(8));
        else if (line.startsWith("#EXT-X-BYTERANGE:")) pendingByteRange = line.slice(17);
        else if (line.startsWith("#EXT-X-MEDIA-SEQUENCE:")) sequence = Number(line.slice(22)) || 0;
        else if (line.startsWith("#EXT-X-TARGETDURATION:")) target = Number(line.slice(22)) || 0;
        else if (line.startsWith("#EXT-X-ENDLIST")) endList = true;
        else if (line.startsWith("#EXT-X-PLAYLIST-TYPE:")) type = line.slice(21).trim().toUpperCase();
        else if (line.startsWith("#EXT-X-DISCONTINUITY") && !line.startsWith("#EXT-X-DISCONTINUITY-SEQUENCE")) discontinuity = true;
        else if (line.startsWith("#EXT-X-KEY:")) {
          const attrs = parseAttributes(line.slice(11)), method = attrs.METHOD || "NONE";
          key = method === "NONE" ? null : { method, url: attrs.URI ? resolve(attrs.URI, baseUrl) : "", iv: attrs.IV || "", format: attrs.KEYFORMAT || "identity" };
        } else if (line.startsWith("#EXT-X-MAP:")) {
          const attrs = parseAttributes(line.slice(11));
          const url = attrs.URI ? resolve(attrs.URI, baseUrl) : "";
          map = url ? { url, range: attrs.BYTERANGE ? parseByteRangeSpec(attrs.BYTERANGE, 0) : null } : null;
        }
        continue;
      }
      const url = resolve(line, baseUrl);
      if (!url || !(duration >= 0)) { duration = null; pendingByteRange = null; continue; }
      if (pendingByteRange !== null) {
        range = parseByteRangeSpec(pendingByteRange, lastEnd.get(url) || 0);
        if (range) lastEnd.set(url, range.end + 1);
      } else range = null;
      segments.push({ url, range, duration, start: time, sn: sequence + segments.length, map, discontinuity, ...(key ? { key } : {}) });
      time += duration;
      duration = null; pendingByteRange = null; discontinuity = false;
    }
    return { kind: "media", segments, endList, live: !endList && type !== "VOD", targetDuration: target, mediaSequence: sequence };
  }

  // ---- a small XML reader (MPDs) --------------------------------------------------------------
  // Elements with attributes, children and text; comments, CDATA, declarations and processing
  // instructions are skipped. Namespace prefixes are dropped from names.
  function parseXml(text) {
    const src = String(text || "");
    const top = { name: "#root", attrs: {}, children: [], text: "" };
    const stack = [top];
    const local = name => { const at = name.indexOf(":"); return at < 0 ? name : name.slice(at + 1); };
    const decode = value => value.replace(/&(lt|gt|amp|quot|apos|#\d+|#x[\da-f]+);/gi, (_m, e) => {
      const map = { lt: "<", gt: ">", amp: "&", quot: "\"", apos: "'" };
      if (map[e.toLowerCase()]) return map[e.toLowerCase()];
      const code = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : "";
    });
    let i = 0;
    while (i < src.length) {
      const lt = src.indexOf("<", i);
      if (lt < 0) break;
      if (lt > i) stack[stack.length - 1].text += decode(src.slice(i, lt));
      if (src.startsWith("<!--", lt)) { const end = src.indexOf("-->", lt + 4); i = end < 0 ? src.length : end + 3; continue; }
      if (src.startsWith("<![CDATA[", lt)) {
        const end = src.indexOf("]]>", lt + 9);
        stack[stack.length - 1].text += src.slice(lt + 9, end < 0 ? src.length : end);
        i = end < 0 ? src.length : end + 3; continue;
      }
      if (src[lt + 1] === "?" || src[lt + 1] === "!") { const end = src.indexOf(">", lt); i = end < 0 ? src.length : end + 1; continue; }
      const gt = (() => {
        let q = null;
        for (let k = lt + 1; k < src.length; k += 1) {
          const c = src[k];
          if (q) { if (c === q) q = null; } else if (c === "\"" || c === "'") q = c; else if (c === ">") return k;
        }
        return -1;
      })();
      if (gt < 0) break;
      const body = src.slice(lt + 1, gt);
      i = gt + 1;
      if (body[0] === "/") {
        const name = local(body.slice(1).trim());
        for (let k = stack.length - 1; k > 0; k -= 1) if (stack[k].name === name) { stack.length = k; break; }
        continue;
      }
      const selfClosing = body.endsWith("/");
      const inner = selfClosing ? body.slice(0, -1) : body;
      const nm = /^\s*([^\s/>]+)/.exec(inner);
      if (!nm) continue;
      const el = { name: local(nm[1]), attrs: {}, children: [], text: "" };
      const re = /([^\s=]+)\s*=\s*("([^"]*)"|'([^']*)')/g;
      let m;
      const rest = inner.slice(nm[0].length);
      while ((m = re.exec(rest))) el.attrs[local(m[1])] = decode(m[3] !== undefined ? m[3] : m[4]);
      stack[stack.length - 1].children.push(el);
      if (!selfClosing) stack.push(el);
    }
    return top;
  }
  const kids = (el, name) => (el ? el.children.filter(c => c.name === name) : []);
  const kid = (el, name) => (el ? el.children.find(c => c.name === name) || null : null);

  // xs:duration, as MPDs write it: P1DT2H3M4.5S
  function parseIsoDuration(value) {
    const m = /^\s*(-)?P(?:(\d+(?:\.\d+)?)Y)?(?:(\d+(?:\.\d+)?)M)?(?:(\d+(?:\.\d+)?)D)?(?:T(?:(\d+(?:\.\d+)?)H)?(?:(\d+(?:\.\d+)?)M)?(?:(\d+(?:\.\d+)?)S)?)?\s*$/.exec(String(value || ""));
    if (!m) return null;
    const n = k => Number(m[k] || 0);
    const s = n(2) * 365 * 86400 + n(3) * 30 * 86400 + n(4) * 86400 + n(5) * 3600 + n(6) * 60 + n(7);
    return m[1] ? -s : s;
  }

  // $RepresentationID$, $Number%05d$, $Time$, $Bandwidth$, $$
  function fillTemplate(template, values) {
    return String(template).replace(/\$(RepresentationID|Number|Time|Bandwidth|SubNumber)?(%0(\d+)d)?\$/g, (all, name, _fmt, width) => {
      if (!name) return "$";
      const value = values[name];
      if (value === undefined || value === null) return all;
      const text = String(value);
      return width && name !== "RepresentationID" ? text.padStart(Number(width), "0") : text;
    });
  }

  function contentTypeOf(set, rep) {
    const type = set.attrs.contentType || "";
    if (type) return type.toLowerCase();
    const mime = rep.attrs.mimeType || set.attrs.mimeType || "";
    if (mime) return mime.split("/")[0].toLowerCase();
    const codecs = rep.attrs.codecs || set.attrs.codecs || "";
    if (/^(mp4a|ac-3|ec-3|opus|flac)/i.test(codecs)) return "audio";
    if (/^(stpp|wvtt)/i.test(codecs)) return "text";
    return "video";
  }

  // A DASH manifest: { kind: "mpd", live, tracks }. A track:
  //   { id, group, bandwidth, init: {url, range} | null, segments: [...] }   SegmentTemplate/List
  //   { id, group, bandwidth, file: url, init, indexRange }                    SegmentBase (one file)
  // `now` (ms since epoch) bounds what a live MPD has published.
  function parseMpd(text, baseUrl, options) {
    const opt = { ...DEFAULTS, ...(options || {}) };
    const doc = parseXml(text);
    const mpd = kid(doc, "MPD");
    if (!mpd) return null;
    const live = (mpd.attrs.type || "static") === "dynamic";
    const now = Number.isFinite(opt.now) ? opt.now : Date.now();
    const ast = mpd.attrs.availabilityStartTime ? Date.parse(mpd.attrs.availabilityStartTime) : NaN;
    const total = parseIsoDuration(mpd.attrs.mediaPresentationDuration);
    const baseOf = (el, base) => { const b = kid(el, "BaseURL"); return b && b.text.trim() ? resolve(b.text.trim(), base) || base : base; };
    const mpdBase = baseOf(mpd, baseUrl);
    const tracks = [];
    const periods = kids(mpd, "Period");
    let periodStart = 0;
    periods.forEach((period, pIndex) => {
      if (period.attrs.start) periodStart = parseIsoDuration(period.attrs.start) || 0;
      const next = periods[pIndex + 1];
      const nextStart = next && next.attrs.start ? parseIsoDuration(next.attrs.start) : null;
      let periodDuration = parseIsoDuration(period.attrs.duration);
      if (periodDuration === null && nextStart !== null) periodDuration = nextStart - periodStart;
      if (periodDuration === null && total !== null) periodDuration = total - periodStart;
      const pBase = baseOf(period, mpdBase);
      kids(period, "AdaptationSet").forEach((set, sIndex) => {
        const sBase = baseOf(set, pBase);
        for (const rep of kids(set, "Representation")) {
          const base = baseOf(rep, sBase);
          const id = rep.attrs.id || "";
          const bandwidth = Number(rep.attrs.bandwidth) || 0;
          const group = `${pIndex}:${contentTypeOf(set, rep)}:${set.attrs.id || sIndex}`;
          const track = { id, group, type: contentTypeOf(set, rep), bandwidth, init: null, segments: null, live };
          const values = { RepresentationID: id, Bandwidth: bandwidth };
          const templates = [kid(period, "SegmentTemplate"), kid(set, "SegmentTemplate"), kid(rep, "SegmentTemplate")].filter(Boolean);
          const lists = [kid(set, "SegmentList"), kid(rep, "SegmentList")].filter(Boolean);
          const bases = [kid(period, "SegmentBase"), kid(set, "SegmentBase"), kid(rep, "SegmentBase")].filter(Boolean);
          if (templates.length) {
            const attrs = Object.assign({}, ...templates.map(t => t.attrs));
            const timeline = templates.map(t => kid(t, "SegmentTimeline")).filter(Boolean).pop() || null;
            const scale = Number(attrs.timescale) || 1;
            const pto = Number(attrs.presentationTimeOffset) || 0;
            const startNumber = attrs.startNumber !== undefined ? Number(attrs.startNumber) : 1;
            if (attrs.initialization) track.init = { url: resolve(fillTemplate(attrs.initialization, values), base), range: null };
            const segs = [];
            if (attrs.media && timeline) {
              let t = 0, number = startNumber;
              const ss = kids(timeline, "S");
              for (let k = 0; k < ss.length && segs.length < opt.maxSegmentsPerTrack; k += 1) {
                const s = ss[k];
                if (s.attrs.t !== undefined) t = Number(s.attrs.t);
                const d = Number(s.attrs.d);
                if (!(d > 0)) break;
                let r = Number(s.attrs.r || 0);
                if (r < 0) {
                  const nextT = ss[k + 1] && ss[k + 1].attrs.t !== undefined ? Number(ss[k + 1].attrs.t) : null;
                  const endT = nextT !== null ? nextT : periodDuration !== null ? pto + periodDuration * scale
                    : live && Number.isFinite(ast) ? pto + ((now - ast) / 1000 - periodStart) * scale : t + d;
                  r = Math.max(0, Math.ceil((endT - t) / d) - 1);
                }
                for (let n = 0; n <= r && segs.length < opt.maxSegmentsPerTrack; n += 1) {
                  segs.push({ url: resolve(fillTemplate(attrs.media, { ...values, Number: number, Time: t }), base), range: null,
                    start: periodStart + (t - pto) / scale, duration: d / scale, sn: number });
                  t += d; number += 1;
                }
              }
            } else if (attrs.media && Number(attrs.duration) > 0) {
              const d = Number(attrs.duration) / scale;
              let first = 0, count;
              if (live) {
                if (!Number.isFinite(ast)) count = 0;
                else {
                  // Published by now: the segment that ends before `now`, two durations of slack
                  // for a clock that runs ahead of the server's.
                  const elapsed = (now - ast) / 1000 - periodStart;
                  const last = Math.floor(elapsed / d) - 2;
                  const depth = parseIsoDuration(mpd.attrs.timeShiftBufferDepth);
                  first = Math.max(0, depth !== null ? last - Math.ceil(depth / d) : last - 30);
                  count = Math.max(0, last - first + 1);
                }
              } else count = periodDuration !== null ? Math.ceil(periodDuration / d - 1e-9) : 0;
              count = Math.min(count, opt.maxSegmentsPerTrack);
              for (let n = 0; n < count; n += 1) {
                const number = startNumber + first + n;
                segs.push({ url: resolve(fillTemplate(attrs.media, { ...values, Number: number, Time: Math.round((first + n) * d * scale) + pto }), base),
                  range: null, start: periodStart + (first + n) * d, duration: d, sn: number });
              }
            }
            track.segments = segs;
          } else if (lists.length) {
            const list = lists[lists.length - 1];
            const attrs = Object.assign({}, ...lists.map(l => l.attrs));
            const scale = Number(attrs.timescale) || 1;
            const d = Number(attrs.duration) / scale || 0;
            const init = lists.map(l => kid(l, "Initialization")).filter(Boolean).pop();
            if (init) track.init = { url: init.attrs.sourceURL ? resolve(init.attrs.sourceURL, base) : base, range: parseDashRange(init.attrs.range) };
            const segs = [];
            kids(list, "SegmentURL").forEach((s, n) => {
              const url = s.attrs.media ? resolve(s.attrs.media, base) : base;
              segs.push({ url, range: parseDashRange(s.attrs.mediaRange), start: periodStart + n * d, duration: d, sn: n });
            });
            track.segments = segs;
          } else {
            const sb = bases.length ? Object.assign({}, ...bases.map(b => b.attrs)) : {};
            const init = bases.map(b => kid(b, "Initialization")).filter(Boolean).pop();
            track.file = base;
            track.init = init ? { url: base, range: parseDashRange(init.attrs.range) } : null;
            track.indexRange = parseDashRange(sb.indexRange);
            track.duration = periodDuration;
          }
          tracks.push(track);
        }
      });
      if (periodDuration !== null) periodStart += periodDuration;
    });
    return { kind: "mpd", live, tracks };
  }
  function parseDashRange(value) {
    const m = /^\s*(\d+)-(\d+)\s*$/.exec(String(value || ""));
    if (!m) return null;
    const start = Number(m[1]), end = Number(m[2]);
    return end >= start ? { start, end } : null;
  }

  // ---- byte store ----------------------------------------------------------------------------
  // Downloaded bytes, filed by resource. Each file keeps sorted, disjoint pieces; a request is
  // answered only when the pieces hold every byte of it (never a part). Over the limit, pieces
  // go in the order `rank` gives (lowest first; least recently used by default).
  function createByteStore(limitBytes) {
    let limit = Math.max(0, Number(limitBytes) || 0);
    const files = new Map();
    let size = 0, clock = 0;
    function firstAt(pieces, start) {
      let lo = 0, hi = pieces.length;
      while (lo < hi) { const mid = (lo + hi) >>> 1; if (pieces[mid].end < start) lo = mid + 1; else hi = mid; }
      return lo;
    }
    // How far from `start` the held bytes reach without a gap (the last byte held, or start - 1).
    function reach(key, start, end) {
      const file = files.get(key);
      if (!file) return start - 1;
      const pieces = file.pieces;
      let i = firstAt(pieces, start), at = start;
      while (at <= end && i < pieces.length && pieces[i].start <= at) at = pieces[i++].end + 1;
      return at - 1;
    }
    function remove(file, key, index) {
      const piece = file.pieces[index];
      file.pieces.splice(index, 1);
      size -= piece.bytes.byteLength;
      if (!file.pieces.length) files.delete(key);
    }
    const store = {
      // `meta`: what describes the source answer (headers kept for the page); `total`: the
      // file's length when known.
      put(key, start, bytes, info) {
        const len = bytes.byteLength;
        if (!len || len > limit) return false;
        const end = start + len - 1;
        let file = files.get(key);
        const total = info && Number.isSafeInteger(info.total) ? info.total : null;
        if (file && total !== null && file.total !== null && file.total !== total) { store.drop(key); file = null; }
        if (!file) { file = { total, pieces: [], meta: null }; files.set(key, file); }
        if (total !== null) file.total = total;
        if (info && info.meta) file.meta = info.meta;
        clock += 1;
        const pieces = file.pieces;
        let i = firstAt(pieces, start), at = start;
        while (at <= end) {
          const piece = pieces[i];
          if (piece && piece.start <= at) at = piece.end + 1;
          else {
            const to = piece ? Math.min(piece.start - 1, end) : end;
            const part = at === start && to === end ? bytes : bytes.slice(at - start, to - start + 1);
            pieces.splice(i, 0, { start: at, end: to, bytes: part, used: clock, tag: info && info.tag });
            size += part.byteLength;
            at = to + 1;
          }
          i += 1;
        }
        store.evict();
        return true;
      },
      covers(key, start, end) { return end >= start && reach(key, start, end) >= end; },
      reach,
      file(key) { return files.get(key) || null; },
      read(key, start, end) {
        const file = files.get(key);
        if (!file || !(end >= start) || reach(key, start, end) < end) return null;
        clock += 1;
        const out = new Uint8Array(end - start + 1);
        for (let i = firstAt(file.pieces, start); i < file.pieces.length && file.pieces[i].start <= end; i += 1) {
          const piece = file.pieces[i], from = Math.max(start, piece.start), to = Math.min(end, piece.end);
          out.set(piece.bytes.subarray(from - piece.start, to - piece.start + 1), from - start);
          piece.used = clock;
        }
        return out;
      },
      // Forget [start, end]: the page has it now. Pieces that stick out keep their other part.
      release(key, start, end) {
        const file = files.get(key);
        if (!file) return;
        const pieces = file.pieces;
        for (let i = firstAt(pieces, start); i < pieces.length && pieces[i].start <= end;) {
          const piece = pieces[i];
          const keep = [];
          if (piece.start < start) keep.push({ ...piece, end: start - 1, bytes: piece.bytes.slice(0, start - piece.start) });
          if (piece.end > end) keep.push({ ...piece, start: end + 1, bytes: piece.bytes.slice(end + 1 - piece.start) });
          size -= piece.bytes.byteLength;
          for (const k of keep) size += k.bytes.byteLength;
          pieces.splice(i, 1, ...keep);
          i += keep.length;
        }
        if (!pieces.length) files.delete(key);
      },
      drop(key) {
        const file = files.get(key);
        if (!file) return;
        for (const piece of file.pieces) size -= piece.bytes.byteLength;
        files.delete(key);
      },
      // Drop the pieces `fn(key, piece)` picks.
      dropWhere(fn) {
        for (const [key, file] of [...files]) {
          for (let i = file.pieces.length - 1; i >= 0; i -= 1) if (fn(key, file.pieces[i])) remove(file, key, i);
        }
      },
      evict(rank) {
        const score = rank || store.rank;
        while (size > limit) {
          let worst = null, owner = null, wi = -1, ws = Infinity;
          for (const [key, file] of files) {
            file.pieces.forEach((piece, i) => {
              const s = score ? score(key, piece) : piece.used;
              if (s < ws) { ws = s; worst = piece; owner = key; wi = i; }
            });
          }
          if (!worst) return;
          remove(files.get(owner), owner, wi);
        }
      },
      rank: null,
      setLimit(bytes) { limit = Math.max(0, Number(bytes) || 0); store.evict(); },
      clear() { files.clear(); size = 0; },
      keys() { return [...files.keys()]; },
      get size() { return size; },
      get limit() { return limit; }
    };
    return store;
  }

  // ---- what to fetch next --------------------------------------------------------------------
  // `segments`: a track's list; `from`: index the player asked for; `seconds`: how far past the
  // end of that segment to reach; `bytes`: what may still be spent; `estimate(i)`: the bytes a
  // segment is expected to take; `held(i)`: whether it is downloaded or on its way. Nearest
  // first: the order the player will want them.
  function planSegments(segments, from, seconds, bytes, estimate, held) {
    const out = [];
    let time = 0, spend = 0;
    for (let i = from + 1; i < segments.length; i += 1) {
      if (time >= seconds) break;
      time += Number(segments[i].duration) || 0;
      if (held(i)) continue;
      const cost = Math.max(1, Number(estimate(i)) || 0);
      if (spend + cost > bytes) break;
      spend += cost;
      out.push(i);
    }
    return out;
  }

  // Byte read-ahead of one file: the chunks after `end` up to `aheadBytes`, each `chunk` long,
  // that are not held yet. `total` bounds it when known.
  function planFileChunks(end, aheadBytes, chunk, total, held) {
    const out = [];
    const size = Math.max(DEFAULTS.fileChunkMin, Math.min(DEFAULTS.fileChunkMax, Math.round(chunk) || DEFAULTS.fileChunkMin));
    const last = Number.isSafeInteger(total) ? total - 1 : Infinity;
    for (let at = end + 1; at <= Math.min(last, end + aheadBytes); at += size) {
      const to = Math.min(last, at + size - 1);
      if (!held(at, to)) out.push({ start: at, end: to });
    }
    return out;
  }

  // How far the downloaded segments reach past index `from`, in seconds, without a gap.
  function heldSeconds(segments, from, held) {
    let s = 0;
    for (let i = from + 1; i < segments.length && held(i); i += 1) s += Number(segments[i].duration) || 0;
    return s;
  }

  // ---- one connection or several ----------------------------------------------------------------
  // Measured on the connection already open: `bytes` received in `ms`. Split only a transfer
  // that has enough left, would take long at this speed, and whose one connection is not fast
  // already (above fastBps, or several times what playback needs).
  function shouldSplit({ bytes, ms, remaining, needBps }, options) {
    const opt = { ...DEFAULTS, ...(options || {}) };
    if (!(remaining >= opt.splitMinBytes) || !(ms > 0) || !(bytes > 0)) return false;
    const bps = bytes * 1000 / ms;
    if (bps >= opt.fastBps) return false;
    if (needBps > 0 && bps >= 4 * needBps && remaining / bps * 1000 < 4 * opt.splitAfterMs) return false;
    return remaining / bps * 1000 > opt.splitAfterMs;
  }
  // Where the head connection stops and the extra ones begin: the head keeps the share it
  // will finish in the time the others take for theirs.
  function cutPoint(at, total, connections) {
    const n = Math.max(2, Math.trunc(connections) || 2);
    const left = total - at;
    return at + Math.max(1, Math.floor(left / n));
  }

  // ---- players' buffer goals ---------------------------------------------------------------------
  const GOALS = Object.freeze({
    // hls.js aims for max(8 · maxBufferSize / bitrate, maxBufferLength) seconds, so its byte
    // limit is left as it is: raising it would buffer minutes past the goal on a low bitrate.
    hls: { maxBufferLength: 90, maxMaxBufferLength: 180 },
    dash: { bufferTimeAtTopQuality: 90, bufferTimeAtTopQualityLongForm: 180 },
    shaka: { bufferingGoal: 90 },
    vhs: { GOAL_BUFFER_LENGTH: 60, MAX_GOAL_BUFFER_LENGTH: 120 }
  });
  // Scale goals to the memory budget: a device with less memory buffers less.
  function scaledGoals(budgetBytes) {
    const f = Math.max(0.34, Math.min(1, (Number(budgetBytes) || 256 * MIB) / (256 * MIB)));
    const s = v => Math.round(v * f);
    return {
      hls: { maxBufferLength: s(90), maxMaxBufferLength: s(180) },
      dash: { bufferTimeAtTopQuality: s(90), bufferTimeAtTopQualityLongForm: s(180) },
      shaka: { bufferingGoal: s(90) },
      vhs: { GOAL_BUFFER_LENGTH: s(60), MAX_GOAL_BUFFER_LENGTH: s(120) }
    };
  }
  const raiseValue = (current, goal) => (typeof current === "number" && Number.isFinite(current) && current >= goal ? current : goal);
  // hls.js: `new Hls(config)`. The site's values above ours stay.
  // `defaults`: the library's own (Hls.DefaultConfig), never lowered either.
  function raiseHlsConfig(config, goals, defaults) {
    const g = (goals || GOALS).hls;
    const out = config && typeof config === "object" ? { ...config } : {};
    if (out.lowLatencyMode === true && out.liveSyncDuration !== undefined) return out;
    for (const key of Object.keys(g)) out[key] = raiseValue(out[key] !== undefined ? out[key] : defaults ? defaults[key] : undefined, g[key]);
    if (out.maxMaxBufferLength < out.maxBufferLength) out.maxMaxBufferLength = out.maxBufferLength;
    return out;
  }
  // dash.js: player.updateSettings({streaming: {buffer: {...}}}).
  function raiseDashSettings(settings, goals, current) {
    const g = (goals || GOALS).dash;
    const out = settings && typeof settings === "object" ? { ...settings } : {};
    const streaming = { ...(out.streaming || {}) };
    const buffer = { ...(streaming.buffer || {}) };
    const now = (current && current.streaming && current.streaming.buffer) || {};
    for (const key of Object.keys(g)) buffer[key] = raiseValue(buffer[key] !== undefined ? buffer[key] : now[key], g[key]);
    streaming.buffer = buffer; out.streaming = streaming;
    return out;
  }
  // shaka: player.configure({streaming: {bufferingGoal}}) or configure('streaming.bufferingGoal', n).
  function raiseShakaConfig(config, goals, current) {
    const g = (goals || GOALS).shaka;
    const out = config && typeof config === "object" ? { ...config } : {};
    const streaming = { ...(out.streaming || {}) };
    const now = current && current.streaming ? current.streaming.bufferingGoal : undefined;
    streaming.bufferingGoal = raiseValue(streaming.bufferingGoal !== undefined ? streaming.bufferingGoal : now, g.bufferingGoal);
    out.streaming = streaming;
    return out;
  }
  function raiseVhs(vhs, goals) {
    const g = (goals || GOALS).vhs;
    const out = {};
    for (const key of Object.keys(g)) out[key] = raiseValue(vhs ? vhs[key] : undefined, g[key]);
    if (out.MAX_GOAL_BUFFER_LENGTH < out.GOAL_BUFFER_LENGTH) out.MAX_GOAL_BUFFER_LENGTH = out.GOAL_BUFFER_LENGTH;
    return out;
  }

  // ---- the numbers other parts of the extension read ------------------------------------------
  function statsSnapshot(s) {
    const lookups = s.hits + s.joins + s.misses;
    return {
      aheadSeconds: Math.round((s.playerAhead + s.storeAhead) * 10) / 10,
      aheadSec: Math.round((s.playerAhead + s.storeAhead) * 10) / 10,   // the name the 通用播放器 overlay reads
      playerAheadSeconds: Math.round(s.playerAhead * 10) / 10,
      storeAheadSeconds: Math.round(s.storeAhead * 10) / 10,
      cacheBytes: s.cacheBytes,
      budgetBytes: s.budgetBytes,
      hits: s.hits, joins: s.joins, misses: s.misses,
      hitRate: lookups ? Math.round(((s.hits + s.joins) / lookups) * 1000) / 1000 : 0,
      prefetched: s.prefetched, prefetchBytes: s.prefetchBytes, wasted: s.wasted,
      connections: s.connections,
      sharedLink: Boolean(s.shared)   // three connections at once were no faster than one
    };
  }

  root.__BTR_UNIVERSAL_STREAM__ = Object.freeze({
    DEFAULTS, GOALS, createByteStore, cutPoint, fillTemplate, heldSeconds, memoryBudget, parseIsoDuration,
    parseM3u8, parseMpd, parseXml, planFileChunks, planSegments, raiseDashSettings, raiseHlsConfig,
    raiseShakaConfig, raiseVhs, resolve, resourceKey, scaledGoals, shouldSplit, statsSnapshot
  });
})(globalThis);
