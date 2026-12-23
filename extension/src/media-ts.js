// Reads MPEG-TS, the segments of older HLS streams, into the tracks media-mp4.js reads from MP4, so its mux() can write
// them. TS cuts every frame into 184-byte pieces and separates H.264/HEVC units with start codes, so unlike MP4 the data
// has to be rewritten. It goes out in blobs of a few megabytes, which the browser keeps on disk.
(function installMediaTs(root) {
  'use strict';

  const mp4 = root.__BTR_MP4__ || (typeof require === 'function' ? require('./media-mp4.js') : null);
  const { bitReader, box, concat, fullBox, u16, u32 } = mp4;

  const CLOCK = 90000;
  const WRAP = 2 ** 33;    // time stamps have 33 bits: they start over after 26.5 hours
  const READ = 188 * 20000;
  const FLUSH = 8 << 20;
  const PACKET = 188;
  const KINDS = { 0x1b: 'h264', 0x24: 'hevc', 0x0f: 'aac', 0x03: 'mp3', 0x04: 'mp3' };

  // ---- H.264 and HEVC headers ----

  // Drops the 03 bytes that keep start codes out of the payload.
  const unescape = nal => nal.filter((b, i) => b !== 3 || i < 2 || nal[i - 1] || nal[i - 2]);

  const RATIOS = [[1, 1], [1, 1], [12, 11], [10, 11], [16, 11], [40, 33], [24, 11], [20, 11], [32, 11], [80, 33], [18, 11],
    [15, 11], [64, 33], [160, 99], [4, 3], [3, 2], [2, 1]];

  // Reads `crop` counts in chroma samples: left + right, top + bottom.
  const cropped = (b, chroma, rows) => {
    const [l, r, t, d] = b.u(1) ? [b.ue(), b.ue(), b.ue(), b.ue()] : [0, 0, 0, 0];
    return [(l + r) * (chroma === 1 || chroma === 2 ? 2 : 1), (t + d) * (chroma === 1 ? 2 : 1) * rows];
  };

  function readH264Sps(nal) {
    const data = unescape(nal);
    const b = bitReader(data.subarray(4));
    const sps = { chroma: 1, luma: 0, chromaDepth: 0, high: [100, 110, 122, 244, 44, 83, 86, 118, 128].includes(data[1]) };
    b.ue();
    if (sps.high) {
      sps.chroma = b.ue();
      if (sps.chroma === 3) b.u(1);
      sps.luma = b.ue();
      sps.chromaDepth = b.ue();
      b.u(1);
      const lists = b.u(1) ? (sps.chroma === 3 ? 12 : 8) : 0;
      for (let i = 0; i < lists; i++) {
        for (let k = b.u(1) ? (i < 6 ? 16 : 64) : 0, last = 8, next = 8; k > 0 && next; k--) {
          next = (last + b.se() + 256) % 256;
          last = next;
        }
      }
    }
    b.ue();
    const order = b.ue();
    if (order === 0) b.ue();
    else if (order === 1) { b.u(1); b.se(); b.se(); for (let n = b.ue(); n > 0; n--) b.se(); }
    b.ue();
    b.u(1);
    const columns = b.ue() + 1, units = b.ue() + 1, rows = 2 - b.u(1);
    if (rows === 2) b.u(1);
    b.u(1);
    const [x, y] = cropped(b, sps.chroma, rows);
    Object.assign(sps, { width: columns * 16 - x, height: units * 16 * rows - y });
    if (b.u(1)) {
      if (b.u(1)) {
        const ratio = b.u(8);
        sps.ratio = ratio === 255 ? [b.u(16), b.u(16)] : RATIOS[ratio];
      }
      if (b.u(1)) b.u(1);
      if (b.u(1)) {
        b.u(3);
        sps.fullRange = !!b.u(1);
        if (b.u(1)) sps.color = [b.u(8), b.u(8), b.u(8)];
      }
    }
    return sps;
  }

  const PRIMARIES = { 1: 'bt709', 5: 'bt470bg', 6: 'smpte170m', 9: 'bt2020', 12: 'smpte432' };
  const TRANSFERS = { 1: 'bt709', 6: 'smpte170m', 8: 'linear', 13: 'iec61966-2-1', 16: 'pq', 18: 'hlg' };
  const MATRICES = { 0: 'rgb', 1: 'bt709', 5: 'bt470bg', 6: 'smpte170m', 9: 'bt2020-ncl' };

  // The colours of an H.264 stream for VideoDecoder. A software decoder takes every picture for BT.709 unless it is
  // told, even one marked otherwise. What the stream leaves open is what <video> assumes: BT.601 below 720 lines.
  function avcColor(avcC) {
    if (!(avcC?.[5] & 31)) return undefined;    // the headers travel with the pictures
    const sps = readH264Sps(avcC.subarray(8, 8 + (avcC[6] << 8 | avcC[7])));
    const [p, t, m] = sps.color || [], matrix = MATRICES[m] || (sps.height < 720 ? 'smpte170m' : 'bt709');
    return { primaries: PRIMARIES[p] || (matrix === 'bt709' ? 'bt709' : 'smpte170m'), transfer: TRANSFERS[t] || 'bt709', matrix, fullRange: !!sps.fullRange };
  }

  function readHevcSps(nal) {
    const data = unescape(nal);
    const b = bitReader(data.subarray(2));
    b.u(4);
    const more = b.u(3);
    const sps = { layers: more + 1, nested: b.u(1), profile: data.subarray(3, 15) };
    b.skip(96);
    const present = Array.from({ length: more }, () => b.u(1) * 88 + b.u(1) * 8);
    if (more) b.skip(2 * (8 - more) + present.reduce((n, bits) => n + bits, 0));
    b.ue();
    sps.chroma = b.ue();
    if (sps.chroma === 3) b.u(1);
    const width = b.ue(), height = b.ue();
    const [x, y] = cropped(b, sps.chroma, 1);
    return Object.assign(sps, { width: width - x, height: height - y, luma: b.ue(), chromaDepth: b.ue() });
  }

  function videoEntry(kind, sets) {
    const list = type => sets.filter(s => s.type === type).map(s => s.nal);
    const sized = nals => nals.flatMap(nal => [u16(nal.length), nal]);
    const hevc = kind === 'hevc';
    const [spsList, ppsList] = (hevc ? [33, 34] : [7, 8]).map(list);
    if (!spsList.length || !ppsList.length) throw new Error('The video stream has no parameter sets');
    const sps = (hevc ? readHevcSps : readH264Sps)(spsList[0]);
    const depth = [0xfc | sps.chroma, 0xf8 | sps.luma, 0xf8 | sps.chromaDepth];
    const config = hevc
      ? box('hvcC', [1], sps.profile, [0xf0, 0, 0xfc, ...depth, 0, 0, sps.layers << 3 | sps.nested << 2 | 3, 3],
        ...[32, 33, 34].flatMap(type => [[0x80 | type], u16(list(type).length), ...sized(list(type))]))
      : box('avcC', [1], spsList[0].subarray(1, 4), [0xff, 0xe0 | spsList.length], ...sized(spsList), [ppsList.length], ...sized(ppsList),
        sps.high ? [...depth, 0] : []);
    const [h, v] = sps.ratio?.[0] && sps.ratio[1] ? sps.ratio : [1, 1];
    const entry = box(hevc ? 'hvc1' : 'avc1', u32([0, 1, 0, 0, 0, 0]), u16(sps.width, sps.height), u32([0x480000, 0x480000, 0]), u16(1),
      new Uint8Array(32), u16(24, 0xffff), config, h === v ? [] : box('pasp', u32([h, v])));
    return { entry, display: [sps.width * h / v, sps.height] };
  }

  // ---- pictures ----

  // Calls back with the start and end of every unit between start codes.
  function eachNal(data, from, to, onNal) {
    let start = -1;
    const close = end => {
      while (end > start && !data[end - 1]) end--;
      if (start >= 0 && end > start) onNal(start, end);
    };
    for (let i = from; i + 2 < to;) {
      if (data[i + 2] > 1) i += 3;
      else if (data[i + 2] === 1 && !data[i] && !data[i + 1]) { close(i); start = i += 3; }
      else i++;
    }
    close(to);
  }

  // Writes the pictures of one PES packet. A picture starts with the packet or with an access unit delimiter in it.
  function takeVideo(track, data, from, to, stamp) {
    const hevc = track.kind === 'hevc';
    let nals = [], picture = false, key = false, sets = false;
    const close = () => {
      if (picture) {
        track.add(nals.flatMap(([s, e]) => [u32([e - s]), data.slice(s, e)]), { ...stamp, key });
        track.started ||= key;
        stamp = { ...stamp, dts: null };
      }
      nals = [];
      picture = key = sets = false;
    };
    eachNal(data, from, to, (s, e) => {
      const type = hevc ? data[s] >> 1 & 63 : data[s] & 31;
      if (type === (hevc ? 35 : 9)) return close();
      if (hevc ? type >= 36 && type <= 38 : type >= 10 && type <= 12) return undefined;    // end of stream, filler
      if (hevc ? type >= 32 && type <= 34 : type === 7 || type === 8) {
        // The header gets the sets of the first key frame. A stream that changes them later keeps them with its pictures.
        sets = true;
        const nal = data.slice(s, e);
        const known = track.sets.some(set => set.nal.length === nal.length && set.nal.every((v, i) => v === nal[i]));
        if (!known && track.started) track.mixed = true;
        else if (!known) track.sets.push({ type, nal });
        if (!track.mixed) return undefined;
      }
      if (hevc ? type < 32 : type >= 1 && type <= 5) {
        const slice = !hevc && !picture && sets && bitReader(data.subarray(s + 1, s + 12));
        // An I picture that comes with parameter sets is an entry point of an open GOP stream, though not marked as IDR.
        if (hevc ? type >= 16 && type <= 21 : type === 5 || (slice && (slice.ue(), slice.ue() % 5 === 2))) key = true;
        picture = true;
      }
      return nals.push([s, e]);
    });
    close();
  }

  // ---- sound ----

  const MP3_KBITS = {
    v1l3: [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320], v1l2: [0, 32, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 384],
    v2: [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160]
  };

  function readFrame(kind, d, at) {
    if (d[at] !== 0xff || d[at + 1] < 0xe0) return null;
    if (kind === 'aac') {
      const rate = mp4.AAC_RATES[d[at + 2] >> 2 & 15], head = d[at + 1] & 1 ? 7 : 9;
      const size = (d[at + 3] & 3) << 11 | d[at + 4] << 3 | d[at + 5] >> 5;
      if ((d[at + 1] & 0xf6) !== 0xf0 || !rate || size <= head) return null;
      return { head, size, rate, type: (d[at + 2] >> 6) + 1, channels: (d[at + 2] & 1) << 2 | d[at + 3] >> 6, dur: 1024 };
    }
    const version = d[at + 1] >> 3 & 3, layer = 4 - (d[at + 1] >> 1 & 3), first = version === 3;    // MPEG 1, 2 or 2.5
    const rate = [44100, 48000, 32000][d[at + 2] >> 2 & 3] / [4, NaN, 2, 1][version];
    const kbits = MP3_KBITS[first ? `v1l${layer}` : 'v2']?.[d[at + 2] >> 4];
    if (!rate || !kbits || layer < 2 || layer > 3) return null;
    const dur = layer === 3 && !first ? 576 : 1152;
    const size = Math.floor(dur * 125 * kbits / rate) + (d[at + 2] >> 1 & 1);
    return { head: 0, size, rate, type: first ? 0x6b : 0x69, channels: d[at + 3] >> 6 === 3 ? 1 : 2, dur };
  }

  function takeAudio(track, data, from, to, stamp) {
    const carried = track.rest.length;    // a frame may run over into this packet; the time is that of the first one starting here
    const d = concat([track.rest, data.subarray(from, to)]);
    let at = 0;
    while (at + 7 <= d.length) {
      const frame = readFrame(track.kind, d, at);
      const next = frame && at + frame.size;
      // A sync word can also turn up inside a frame. A real one leads to the next.
      if (!frame || (next + 1 < d.length && (d[next] !== 0xff || d[next + 1] < 0xe0))) { at++; continue; }
      if (next > d.length) break;
      if (!track.format) Object.assign(track, { format: frame, step: frame.dur * CLOCK / frame.rate });
      if (frame.rate !== track.format.rate || frame.channels !== track.format.channels) throw new Error('The sound changes its format half-way');
      track.add([d.slice(at + frame.head, next)], at >= carried ? stamp : { ...stamp, dts: null });
      if (at >= carried) stamp = { ...stamp, dts: null };
      at = next;
    }
    track.rest = d.slice(at);
  }

  function audioEntry(kind, { rate, channels, type }) {
    const item = (id, ...parts) => { const body = concat(parts); return concat([[id, body.length], body]); };
    const config = kind === 'aac' ? item(5, u16(type << 11 | mp4.AAC_RATES.indexOf(rate) << 7 | channels << 3)) : [];
    return box('mp4a', u32([0, 1, 0, 0]), u16(channels || 2, 16, 0, 0, rate % 65536, 0), fullBox('esds', 0, 0,
      item(3, [0, 0, 0], item(4, [kind === 'aac' ? 0x40 : type, 0x15, 0, 0, 0], u32([0, 0]), config), item(6, [2]))));
  }

  // ---- packets ----

  function createTrack(kind) {
    const blobs = [];
    let pieces = [], waiting = 0;
    return {
      kind, video: kind === 'h264' || kind === 'hevc', units: [], format: null, rest: new Uint8Array(0),
      sets: [], started: false, mixed: false, pes: new Uint8Array(1 << 18), length: 0,
      stamp: null, last: null, count: 1, step: 3000,    // time of the last packet, its frames, ticks per frame
      add(bytes, unit) {
        const size = bytes.reduce((n, b) => n + b.length, 0);
        this.units.push({ ...unit, size });
        pieces.push(...bytes);
        waiting += size;
        if (waiting > FLUSH) { blobs.push(new Blob(pieces)); pieces = []; waiting = 0; }
      },
      chunks: () => [...blobs, ...pieces]
    };
  }

  function createDemuxer() {
    const tracks = { video: null, audio: null };
    const programs = new Set();    // packet ids of the program maps
    let streams = new Map();       // packet id → track
    let clock = null, shift = 0;

    // Segments may each start their clock anew. When a track jumps back, or the clock of all leaps ahead, everything that
    // follows moves by one and the same amount, so sound and picture stay in sync. Short holes stay as they are.
    function readStamp(track) {
      const d = track.pes;
      const read = at => (d[at] >> 1 & 7) * 2 ** 30 + (d[at + 1] << 22 | (d[at + 2] >> 1) << 15 | d[at + 3] << 7 | d[at + 4] >> 1);
      track.stamp = { dts: null, pts: null };
      if (!(d[7] & 0x80)) return;
      const pts = read(9);
      let dts = d[7] & 0x40 ? read(14) : pts;
      const lag = (pts - dts + WRAP * 1.5) % WRAP - WRAP / 2;
      clock ??= dts;
      dts += Math.round((clock - dts) / WRAP) * WRAP;
      if (track.last !== null) {
        const passed = dts + shift - track.last;
        if (passed < -0.3 * CLOCK || dts > clock + 10 * CLOCK) shift -= Math.round(passed - track.count * track.step);
        else if (track.video && track.count && passed > 0) track.step = passed / track.count;
      }
      clock = dts;
      track.last = dts + shift;
      track.stamp = { dts: track.last, pts: track.last + lag };
    }

    function finish(track) {
      if (track.length < 9) return;
      if (!track.stamp) readStamp(track);
      const size = track.pes[4] << 8 | track.pes[5];    // pictures may be longer than this field can say
      const end = size && !track.video ? Math.min(track.length, 6 + size) : track.length;
      const before = track.units.length;
      (track.video ? takeVideo : takeAudio)(track, track.pes, 9 + track.pes[8], end, track.stamp);
      track.count = track.units.length - before;
      track.length = 0;
      track.stamp = null;
    }

    function append(track, data, from, to) {
      if (track.length + PACKET > track.pes.length) track.pes = concat([track.pes, new Uint8Array(track.pes.length)]);
      for (let i = from; i < to; i++) track.pes[track.length++] = data[i];    // faster than set() for so few bytes
      if (!track.stamp && track.length >= 19) readStamp(track);
    }

    function readMap(d) {
      const next = new Map();
      const end = (d[1] & 15) << 8 | d[2];
      for (let at = 12 + ((d[10] & 15) << 8 | d[11]); at + 5 <= Math.min(end - 1, d.length); at += 5 + ((d[at + 3] & 15) << 8 | d[at + 4])) {
        const kind = KINDS[d[at]];
        const slot = kind === 'h264' || kind === 'hevc' ? 'video' : 'audio';
        if (!kind || [...next.values()].includes(tracks[slot])) continue;    // the first of each: other languages are left out
        tracks[slot] ||= createTrack(kind);
        if (tracks[slot].kind !== kind) throw new Error('The stream changes its format half-way');
        next.set((d[at + 1] & 31) << 8 | d[at + 2], tracks[slot]);
      }
      streams = next;
    }

    function packet(data, at) {
      const pid = (data[at + 1] & 31) << 8 | data[at + 2], starts = data[at + 1] & 0x40, control = data[at + 3];
      const from = at + 4 + (control & 0x20 ? 1 + data[at + 4] : 0), to = at + PACKET;
      if (!(control & 0x10) || data[at + 1] & 0x80 || from >= to) return;
      const track = streams.get(pid);
      if (track) {
        if (control & 0xc0) throw new Error('The media is encrypted');
        // A large picture may be spread over several PES packets of which only the first has a time.
        const more = starts && track.video && track.length && !(data[from + 7] & 0x80);
        if (starts && !more) finish(track);
        if (starts || track.length) append(track, data, more ? from + 9 + data[from + 8] : from, to);
      } else if (starts && (pid === 0 || programs.has(pid))) {
        const table = data.subarray(from + 1 + data[from], to);    // both tables fit into one packet
        if (table[0] === 2) readMap(table);
        if (table[0] !== 0) return;
        programs.clear();
        for (let p = 8; p + 4 < ((table[1] & 15) << 8 | table[2]); p += 4) programs.add((table[p + 2] & 31) << 8 | table[p + 3]);
      }
    }

    return { tracks, packet, finish() { Object.values(tracks).forEach(track => track && finish(track)); } };
  }

  async function eachPacket(source, onPacket) {
    let held = new Uint8Array(0);
    let found = false;
    for (let pos = 0; pos < source.size; pos += READ) {
      held = concat([held, await source.read(pos, Math.min(source.size, pos + READ))]);
      let at = 0;
      for (; at + PACKET <= held.length; at += PACKET) {
        // Some sites put a picture header in front, and data can get lost: look for the next row of sync bytes.
        if (!found || held[at] !== 0x47) while (at < held.length && [0, 1, 2].some(n => (held[at + n * PACKET] ?? 0x47) !== 0x47)) at++;
        if (at + PACKET > held.length) break;
        found = true;
        onPacket(held, at);
      }
      held = held.slice(at);
    }
    if (!found && source.size >= PACKET) throw new Error('Not an MPEG-TS stream');
  }

  // ---- time ----

  function videoSamples({ units, step, started }) {
    let offset = 0;
    const samples = [];
    for (const { size, dts, pts, key } of units) {
      const previous = samples.at(-1);
      // Nothing can be shown before the first key frame. With intra refresh there is none: take them all.
      if (previous || (dts !== null && (key || !started))) {
        const at = previous ? Math.max(dts ?? previous.dts + Math.round(step), previous.dts + 1) : dts;
        if (previous) previous.dur = at - previous.dts;
        samples.push({ offset, size, dts: at, cts: dts === null ? at + previous.cts - previous.dts : pts, dur: Math.round(step), key: key || !previous });
      }
      offset += size;
    }
    return samples;
  }

  // Sound frames follow each other without a gap, whatever the rounding of the 90 kHz stamps says. Only when the stamps
  // run away by about a frame there really is a hole (time jumps ahead) or an overlap (the frame is left out).
  function audioSamples({ units, format: { rate, dur } }) {
    let offset = 0, wanted = null, next = -Infinity;
    const samples = [];
    for (const { size, dts } of units) {
      if (dts !== null) wanted = dts * rate / CLOCK;
      if (wanted !== null) {
        if (wanted - next > dur) next = Math.round(wanted);
        if (next - wanted < 0.75 * dur) {
          if (samples.length) samples.at(-1).dur = next - samples.at(-1).dts;
          samples.push({ offset, size, dts: next, cts: next, dur, key: true });
          next += dur;
        }
        wanted += dur;
      }
      offset += size;
    }
    return samples;
  }

  // Takes one source or the segments in order. `mixed` on the video track: the picture format changes on the way.
  // Players built on ffmpeg follow that, QuickTime stops there.
  async function demux(input) {
    const demuxer = createDemuxer();
    for (const source of [input].flat()) await eachPacket(source, demuxer.packet);
    demuxer.finish();
    const found = Object.values(demuxer.tracks).filter(track => track?.units.length);
    if (!found.length) throw new Error('The stream has no H.264, HEVC, AAC or MP3 track');
    const tracks = found.map((track, i) => mp4.fromSamples({ id: i + 1, ...(track.video
      ? { type: 'video', timescale: CLOCK, mixed: track.mixed, ...videoEntry(track.kind, track.sets), samples: videoSamples(track) }
      : { type: 'audio', timescale: track.format.rate, entry: audioEntry(track.kind, track.format), samples: audioSamples(track) })
    }, track.chunks()));
    return { tracks, ...mp4.timeline(tracks), fragmented: false };
  }

  const api = Object.freeze({ avcColor, demux });
  root.__BTR_TS__ = api;
  if (typeof module === 'object' && module.exports) module.exports = api;
})(globalThis);
