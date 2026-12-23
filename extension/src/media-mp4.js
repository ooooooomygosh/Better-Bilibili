// Reads and writes MP4 without touching the media itself. demux() turns a progressive or fragmented file into tracks
// with one flat sample list; mux() lays those samples out as an ordinary MP4 (headers first, no fragments) and returns
// the new headers plus byte ranges into the sources, so a 2 GB video never passes through memory.
//
// Time: every track counts in its own ticks. A sample is shown at (cts - edit) / timescale seconds on a clock all
// tracks share. `edit` comes from the input's edit list and is negative for a track that starts late. `trim` is the
// [from, to) part of the media time that the edit list shows (AAC priming lies before it), null when there is no list.
(function installMediaMp4(root) {
  'use strict';

  const WINDOW = 8192;          // one read covers a typical moof and the mdat header behind it
  const MOVIE_SCALE = 90000;    // fine enough that an edit in movie ticks is exact to one audio sample
  const INTERLEAVE = 0.5;       // seconds per chunk
  const PREROLL = 2;            // audio frames kept, hidden, before a cut: a decoder needs them to settle
  const SNAP = 0.0005;          // seconds; a player's clock is rounded, a frame boundary is not
  const PACK = 16 << 20;        // bytes pack() reads at once
  const MAX32 = 0xffffffff;
  const EMPTY = new Uint8Array(0);

  // ---- bytes ----

  const view = u8 => new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  const tag = (u8, at) => String.fromCharCode(u8[at], u8[at + 1], u8[at + 2], u8[at + 3]);
  const latin = text => Uint8Array.from(text, c => c.charCodeAt(0));
  const read64 = (dv, at) => dv.getUint32(at) * 2 ** 32 + dv.getUint32(at + 4);
  const hex = n => n.toString(16).padStart(2, '0');

  function u16(...values) {
    const out = new Uint8Array(values.length * 2);
    values.forEach((v, i) => view(out).setUint16(i * 2, v));
    return out;
  }

  // Negative numbers come out as two's complement.
  function u32(values) {
    const out = new Uint8Array(values.length * 4);
    const dv = view(out);
    for (let i = 0; i < values.length; i++) dv.setUint32(i * 4, values[i]);
    return out;
  }

  const u64 = values => u32(values.flatMap(v => [Math.floor(v / 2 ** 32), v % 2 ** 32]));

  function concat(parts) {
    const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
    let at = 0;
    for (const p of parts) { out.set(p, at); at += p.length; }
    return out;
  }

  const box = (type, ...parts) => concat([u32([parts.reduce((n, p) => n + p.length, 8)]), latin(type), ...parts]);
  const fullBox = (type, version, flags, ...parts) => box(type, u32([version * 2 ** 24 + flags]), ...parts);

  // MSB-first bit reader with the Exp-Golomb codes of H.264/HEVC. Past the end it returns zeros.
  function bitReader(u8) {
    let at = 0;
    const u = n => {
      let v = 0;
      for (; n > 0; n--, at++) v = v * 2 + ((u8[at >> 3] >> (7 - (at & 7))) & 1);
      return v;
    };
    const ue = () => {
      let zeros = 0;
      while (zeros < 32 && !u(1)) zeros++;
      return 2 ** zeros - 1 + u(zeros);
    };
    const se = () => { const v = ue(); return v & 1 ? (v + 1) / 2 : -v / 2; };
    return { u, ue, se, skip: n => { at += n; } };
  }

  // ---- sources ----

  const blobSource = blob => ({
    size: blob.size,
    blob,
    read: async (start, end) => new Uint8Array(await blob.slice(start, end).arrayBuffer())
  });
  const bytesSource = bytes => ({ size: bytes.length, bytes, read: async (start, end) => bytes.subarray(start, end) });

  // ---- reading boxes ----

  function boxHead(data, at, room) {
    const dv = view(data);
    let size = dv.getUint32(at);
    let head = 8;
    if (size === 1 && at + 16 <= data.length) { size = read64(dv, at + 8); head = 16; }
    else if (size === 0) size = room;    // "to the end of the file"
    return { type: tag(data, at + 4), size, head };
  }

  function children(data, at = 0) {
    const list = [];
    while (at + 8 <= data.length) {
      const { type, size, head } = boxHead(data, at, data.length - at);
      if (size < head || at + size > data.length) break;
      list.push({ type, body: data.subarray(at + head, at + size), whole: data.subarray(at, at + size) });
      at += size;
    }
    return list;
  }

  const find = (data, path) => path.split('/').reduce(
    (body, type) => (body && children(body).find(b => b.type === type)?.body) || null, data);

  // Yields the moov and moof boxes of a file and steps over everything else, mdat above all.
  async function* headerBoxes(source) {
    let held = EMPTY;
    let heldAt = 0;
    const get = async (start, length) => {
      const end = Math.min(source.size, start + length);
      if (start < heldAt || end > heldAt + held.length) {
        held = await source.read(start, Math.min(source.size, start + Math.max(length, WINDOW)));
        heldAt = start;
      }
      return held.subarray(start - heldAt, end - heldAt);
    };
    for (let at = 0; at + 8 <= source.size;) {
      const { type, size, head } = boxHead(await get(at, 16), 0, source.size - at);
      if (size < head) return;
      if (type === 'moov' || type === 'moof') {
        const whole = await get(at, size);
        if (whole.length < size) throw new Error('The MP4 is cut short');
        yield { type, at, body: whole.subarray(head) };
      }
      at += size;
    }
  }

  // ---- sample entries and codec strings ----

  // Tag/length/value list of an esds box: {4: decoder config, 5: decoder specific info}.
  function descriptors(data, out = {}) {
    for (let at = 0; at + 2 <= data.length;) {
      const id = data[at++];
      let size = 0;
      for (let more = true; more && at < data.length; at++) { size = size * 128 + (data[at] & 127); more = data[at] > 127; }
      const body = data.subarray(at, at + size);
      out[id] = body;
      if (id === 3) descriptors(body.subarray(3 + (body[2] & 128 ? 2 : 0) + (body[2] & 64 ? 1 + body[3] : 0) + (body[2] & 32 ? 2 : 0)), out);
      if (id === 4) descriptors(body.subarray(13), out);
      at += size;
    }
    return out;
  }

  const AAC_RATES = [96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000, 7350];

  function readAac(asc) {
    const bits = bitReader(asc);
    const objectType = () => { const n = bits.u(5); return n === 31 ? 32 + bits.u(6) : n; };
    const rate = () => { const i = bits.u(4); return i === 15 ? bits.u(24) : AAC_RATES[i]; };
    const type = objectType();
    let sampleRate = rate();
    const layout = bits.u(4);
    if (type === 5 || type === 29) sampleRate = rate();    // HE-AAC: the rate after band replication
    return { codec: `mp4a.40.${type}`, sampleRate, channels: layout === 7 ? 8 : type === 29 ? 2 : layout };
  }

  function hevcCodec(name, c) {
    const compat = [...c.subarray(2, 6)].reduce((v, b, i) => {
      for (let k = 0; k < 8; k++) if (b & (128 >> k)) v += 2 ** (i * 8 + k);
      return v;
    }, 0);
    const limits = [...c.subarray(6, 12)];
    while (limits.length && !limits.at(-1)) limits.pop();
    return [name, ['', 'A', 'B', 'C'][c[1] >> 6] + (c[1] & 31), compat.toString(16),
      (c[1] & 32 ? 'H' : 'L') + c[12], ...limits.map(b => b.toString(16))].join('.');
  }

  // What WebCodecs needs to know, read from a sample entry box.
  function describe(entry, type, isoV1 = false) {
    const name = tag(entry, 4);
    const body = entry.subarray(8);
    const dv = view(body);
    if (name === 'encv' || name === 'enca') throw new Error('The media is encrypted');
    if (type === 'video') {
      const boxes = children(body, 78);
      const config = kind => boxes.find(b => b.type === kind)?.body;
      const info = { codec: name, description: null, width: dv.getUint16(24), height: dv.getUint16(26) };
      const avc = config('avcC'), hevc = config('hvcC'), av1 = config('av1C'), vp9 = config('vpcC');
      const two = n => String(n).padStart(2, '0');
      if (avc) Object.assign(info, { codec: `${name}.${hex(avc[1])}${hex(avc[2])}${hex(avc[3])}`, description: avc });
      else if (hevc) Object.assign(info, { codec: hevcCodec(name === 'hev1' ? name : 'hvc1', hevc), description: hevc });
      else if (av1) info.codec = `av01.${av1[1] >> 5}.${two(av1[1] & 31)}${av1[2] & 128 ? 'H' : 'M'}.${two(av1[2] & 64 ? (av1[2] & 32 ? 12 : 10) : 8)}`;
      else if (vp9) info.codec = `${name}.${two(vp9[4])}.${two(vp9[5])}.${two(vp9[6] >> 4)}`;
      return info;
    }
    // QuickTime files put 16 or 36 more bytes in front of the child boxes.
    const boxes = children(body, 28 + (isoV1 ? 0 : [0, 16, 36][dv.getUint16(8)] || 0));
    const config = kind => [...boxes, ...boxes.filter(b => b.type === 'wave').flatMap(b => children(b.body))].find(b => b.type === kind)?.body;
    const info = { codec: name.toLowerCase(), description: null, channels: dv.getUint16(16), sampleRate: dv.getUint16(24) };
    const esds = config('esds'), flac = config('dfLa');
    if (esds) {
      const { 4: decoder, 5: asc } = descriptors(esds.subarray(4));
      if (decoder?.[0] === 0x69 || decoder?.[0] === 0x6b) info.codec = 'mp3';
      else if (asc?.length) {
        const aac = readAac(asc);
        Object.assign(info, { codec: aac.codec, description: asc, channels: aac.channels || info.channels, sampleRate: aac.sampleRate || info.sampleRate });
      }
    } else if (flac) {
      const bits = bitReader(flac.subarray(4 + 4 + 10));    // full box head, block head, STREAMINFO up to the rate
      Object.assign(info, { sampleRate: bits.u(20), channels: bits.u(3) + 1, description: concat([latin('fLaC'), flac.subarray(4)]) });
    }
    return info;
  }

  // ---- reading tracks ----

  function readEdits(trak, timescale, movieScale) {
    const elst = find(trak, 'edts/elst');
    if (!elst) return { edit: 0, trim: null };
    const dv = view(elst);
    const wide = elst[0] === 1;
    let delay = 0, from = null, to = 0;
    for (let i = 0, at = 8; i < dv.getUint32(4); i++, at += wide ? 20 : 12) {
      const ticks = Math.round((wide ? read64(dv, at) : dv.getUint32(at)) * timescale / movieScale);
      const media = wide ? Number(dv.getBigInt64(at + 8)) : dv.getInt32(at + 4);
      if (media < 0) { if (from === null) delay += ticks; continue; }
      // A list of several cuts is read as one stretch: showing too much is better than losing a part.
      from = from === null ? media : Math.min(from, media);
      to = Math.max(to, ticks ? media + ticks : Infinity);
    }
    return from === null ? { edit: -delay, trim: null } : { edit: from - delay, trim: [from, to] };
  }

  // Reads (count, value) pairs one sample at a time. A table that ends early goes on with its last value.
  function runs(body, fallback) {
    if (!body) return () => fallback;
    const dv = view(body);
    const entries = dv.getUint32(4);
    let entry = 0, left = 0, value = fallback;
    return () => {
      while (!left && entry < entries) {
        left = dv.getUint32(8 + entry * 8);
        value = dv.getInt32(12 + entry * 8);    // signed in both ctts versions, as players read it
        entry++;
      }
      if (left) left--;
      return value;
    };
  }

  function readSampleTable(stbl, allKey) {
    const sizes = find(stbl, 'stsz'), chunkMap = find(stbl, 'stsc');
    const narrow = find(stbl, 'stco'), wide = find(stbl, 'co64'), sync = find(stbl, 'stss');
    if (find(stbl, 'stz2')) throw new Error('Compact sample sizes (stz2) are not supported');
    if (!sizes || !chunkMap || !(narrow || wide)) return [];
    const sizeView = view(sizes), mapView = view(chunkMap), chunkView = view(wide || narrow), syncView = sync && view(sync);
    const fixed = sizeView.getUint32(4), count = sizeView.getUint32(8);
    const chunks = chunkView.getUint32(4), mapEntries = mapView.getUint32(4), syncs = sync ? syncView.getUint32(4) : 0;
    const duration = runs(find(stbl, 'stts'), 0), offset = runs(find(stbl, 'ctts'), 0);
    const samples = [];
    let dts = 0, map = -1, perChunk = 0, nextSync = 0;
    for (let chunk = 0; chunk < chunks && samples.length < count; chunk++) {
      while (map + 1 < mapEntries && mapView.getUint32(8 + (map + 1) * 12) <= chunk + 1) {
        map++;
        perChunk = mapView.getUint32(12 + map * 12);
        if (mapView.getUint32(16 + map * 12) !== mapView.getUint32(16)) throw new Error('The track changes its format half-way');
      }
      let at = wide ? read64(chunkView, 8 + chunk * 8) : chunkView.getUint32(8 + chunk * 4);
      for (let i = 0; i < perChunk && samples.length < count; i++) {
        const n = samples.length;
        while (nextSync < syncs && syncView.getUint32(8 + nextSync * 4) < n + 1) nextSync++;
        const key = allKey || !sync || (nextSync < syncs && syncView.getUint32(8 + nextSync * 4) === n + 1);
        const size = fixed || sizeView.getUint32(12 + n * 4);
        const dur = duration();
        samples.push({ offset: at, size, dts, cts: dts + offset(), dur, key });
        at += size;
        dts += dur;
      }
    }
    return samples;
  }

  function readTrack(trak, movieScale, source) {
    const tkhd = find(trak, 'tkhd'), mdhd = find(trak, 'mdia/mdhd'), hdlr = find(trak, 'mdia/hdlr');
    const stbl = find(trak, 'mdia/minf/stbl'), stsd = stbl && find(stbl, 'stsd');
    const type = hdlr && { vide: 'video', soun: 'audio' }[tag(hdlr, 8)];
    if (!type || !tkhd || !mdhd || !stsd) return null;
    const entries = children(stsd, 8);
    const used = find(stbl, 'stsc');
    const entry = entries[used?.length >= 20 ? view(used).getUint32(16) - 1 : 0] || entries[0];
    if (!entry) return null;
    const head = view(tkhd), media = view(mdhd);
    const at = tkhd[0] === 1 ? 12 : 0;
    const matrix = tkhd.slice(40 + at, 76 + at);
    const turn = Math.atan2(view(matrix).getInt32(4), view(matrix).getInt32(0)) * 2 / Math.PI;
    const timescale = media.getUint32(mdhd[0] === 1 ? 20 : 12) || 1;
    const language = media.getUint16(mdhd[0] === 1 ? 32 : 20);
    return {
      id: head.getUint32(tkhd[0] === 1 ? 20 : 12),
      type,
      width: 0, height: 0, channels: 0, sampleRate: 0,
      ...describe(entry.whole, type, stsd[0] === 1),
      entry: entry.whole.slice(),
      timescale,
      rotation: (Math.round(turn) * 90 + 360) % 360,    // clockwise degrees, for whoever draws the frames
      matrix,                                           // what the output gets, so a mirrored picture stays mirrored
      display: [head.getUint32(76 + at) / 65536, head.getUint32(80 + at) / 65536],
      language: language < 0x400 ? 'und' : String.fromCharCode(...[10, 5, 0].map(s => 96 + ((language >> s) & 31))),
      ...readEdits(trak, timescale, movieScale),
      samples: readSampleTable(stbl, type === 'audio'),
      source
    };
  }

  // Appends the samples of one moof. `state` holds, per track, the trex defaults and the time the next sample gets.
  function readFragment(moof, moofAt, state) {
    let dataEnd = moofAt;
    for (const { body: traf } of children(moof).filter(b => b.type === 'traf')) {
      const tfhd = find(traf, 'tfhd');
      const run = tfhd && state.tracks.get(view(tfhd).getUint32(4));
      if (!run) continue;
      const { track, defaults } = run;
      const dv = view(tfhd);
      const flags = dv.getUint32(0) & 0xffffff;
      let at = 8;
      const optional = (flag, fallback) => (flags & flag ? dv.getUint32((at += 4) - 4) : fallback);
      let base = flags & 0x20000 ? moofAt : dataEnd;    // without the flag, data follows the previous track's
      if (flags & 1) { base = read64(dv, at); at += 8; }
      optional(2);
      const dur = optional(8, defaults.dur), size = optional(16, defaults.size), sampleFlags = optional(32, defaults.flags);
      const tfdt = find(traf, 'tfdt');
      const scale = track.timescale;
      let dts = run.next;
      if (tfdt) {
        dts = (tfdt[0] === 1 ? read64(view(tfdt), 4) : view(tfdt).getUint32(4)) + Math.round(state.shift * scale);
        // A clock that restarts between two HLS segments goes on where it stopped; one shift for all keeps them in sync.
        if (track.samples.length && (dts < run.next - scale || dts > run.next + 10 * scale)) {
          state.shift += (run.next - dts) / scale;
          dts = run.next;
        }
      }
      let data = base;
      for (const { body: trun } of children(traf).filter(b => b.type === 'trun')) {
        const tv = view(trun);
        const has = tv.getUint32(0) & 0xffffff;
        const count = tv.getUint32(4);
        let p = 8;
        const next = (flag, fallback) => (has & flag ? tv.getUint32((p += 4) - 4) : fallback);
        if (has & 1) { data = base + tv.getInt32(p); p += 4; }
        const firstFlags = next(4, null);
        for (let i = 0; i < count; i++) {
          const d = next(0x100, dur), s = next(0x200, size);
          const f = next(0x400, i === 0 && firstFlags !== null ? firstFlags : sampleFlags);
          const shift = next(0x800, 0) | 0;    // signed in both versions
          track.samples.push({ offset: data, size: s, dts, cts: dts + shift, dur: d, key: track.type === 'audio' || !(f & 0x10000) });
          data += s;
          dts += d;
        }
      }
      dataEnd = data;
      run.next = dts;
    }
  }

  async function demux(source) {
    const state = { tracks: new Map(), shift: 0 };
    let tracks = null;
    let fragmented = false;
    for await (const { type, at, body } of headerBoxes(source)) {
      if (type === 'moof') {
        if (tracks) readFragment(body, at, state);
        continue;
      }
      const mvhd = find(body, 'mvhd');
      const movieScale = (mvhd && view(mvhd).getUint32(mvhd[0] === 1 ? 20 : 12)) || 1;
      const found = children(body).filter(b => b.type === 'trak').map(b => readTrack(b.body, movieScale, source)).filter(Boolean);
      if (tracks) {
        // HLS repeats its init segment after a discontinuity. One track holds one format, so another one cannot be joined.
        const same = found.every(t => tracks.some(o => o.id === t.id && o.codec === t.codec && String(o.description) === String(t.description)));
        if (!same) throw new Error('The stream changes its format half-way');
        continue;
      }
      tracks = found;
      const mvex = find(body, 'mvex');
      if (!mvex) break;
      fragmented = true;
      for (const track of tracks) {
        const trex = children(mvex).map(b => b.type === 'trex' && view(b.body)).find(dv => dv && dv.getUint32(4) === track.id);
        const [dur, size, flags] = [12, 16, 20].map(p => (trex ? trex.getUint32(p) : 0));
        const last = track.samples.at(-1);
        state.tracks.set(track.id, { track, defaults: { dur, size, flags }, next: last ? last.dts + last.dur : 0 });
        // The header was written before the fragments, so the length in its edit list cannot be trusted.
        if (track.trim) track.trim[1] = Infinity;
      }
    }
    if (!tracks) throw new Error('Not an MP4: there is no moov box');
    for (const { samples } of tracks) {
      if (samples.some(s => s.offset + s.size > source.size)) throw new Error('The MP4 is cut short');
    }
    return { tracks, ...timeline(tracks), fragmented };
  }

  // ---- time ----

  const clock = (track, ticks) => (ticks - track.edit) / track.timescale;

  // The stretch of media time a track shows, in its ticks.
  function shown(track) {
    let low = Infinity, high = -Infinity;
    for (const { cts, dur } of track.samples) {
      if (cts < low) low = cts;
      if (cts + dur > high) high = cts + dur;
    }
    const from = Math.max(low, track.trim ? track.trim[0] : low);
    const to = Math.min(high, track.trim ? track.trim[1] : high);
    return from < to ? { from, to, high } : { from: low, to: high, high };
  }

  function timeline(tracks) {
    const spans = tracks.filter(t => t.samples.length).map(t => ({ t, ...shown(t) }));
    if (!spans.length) return { start: 0, duration: 0 };
    const start = Math.min(...spans.map(s => clock(s.t, s.from)));
    return { start, duration: Math.max(...spans.map(s => clock(s.t, s.to))) - start };
  }

  // ---- writing ----

  // QuickTime plays HEVC only as hvc1, which promises that the parameter sets are in the header. The data is the same,
  // so the name can change when they are.
  function cleanEntry(entry) {
    const out = entry.slice();
    view(out).setUint16(14, 1);    // data reference: this file
    const name = { hev1: 'hvc1', dvhe: 'dvh1' }[tag(out, 4)];
    const config = name && children(out.subarray(8), 78).find(b => b.type === 'hvcC')?.body;
    if (!config) return out;
    const heads = [];
    for (let i = 0, at = 23; i < config[22]; i++) {
      const count = view(config).getUint16(at + 1);
      if (count) heads.push(at);
      at += 3;
      for (let k = 0; k < count; k++) at += 2 + view(config).getUint16(at);
    }
    if (![32, 33, 34].every(type => heads.some(at => (config[at] & 63) === type))) return out;
    for (const at of heads) config[at] |= 128;    // "this list is complete"
    out.set(latin(name), 4);
    return out;
  }

  function runLength(count, valueAt) {
    const out = [];
    for (let i = 0; i < count; i++) {
      const value = valueAt(i);
      if (out.length && out.at(-1) === value) out[out.length - 2]++;
      else out.push(1, value);
    }
    return out;
  }

  // Picks the samples of one track for the output and puts them on a clock that starts at 0.
  function layTrack(track, { from, to, high }, cut, lead) {
    const all = track.samples;
    let a = 0, b = all.length - 1;
    if (cut) {
      while (b > 0 && all[b].cts >= to) b--;
      if (track.type === 'video') {
        for (let i = 0; i <= b; i++) if (all[i].key && all[i].cts <= from) a = i;
      } else {
        while (a < b && all[a].cts + all[a].dur <= from) a++;
        a = Math.max(0, a - ({ flac: 0, mp3: 4, opus: 4 }[track.codec] ?? PREROLL));    // MP3 borrows bits from earlier frames
      }
    }
    const samples = all.slice(a, b + 1);
    const video = track.type === 'video';
    // A picture that starts after the sound is held from the beginning. An empty stretch in front would be black when the
    // file is opened, and players that ignore such stretches would lose the sync.
    const opening = video && lead ? samples.findIndex(s => s.cts === from) : -1;
    const early = opening < 0 ? 0 : Math.round(lead * track.timescale);
    if (early) { from -= early; lead = 0; }
    const zero = samples[0].dts - early;
    const dts = new Float64Array(samples.length + 1);
    const cts = new Float64Array(samples.length);
    let shift = 0;
    samples.forEach((s, i) => {
      const back = zero + (i <= opening ? early : 0);
      dts[i] = i ? Math.max(s.dts - back, dts[i - 1] + 1) : 0;    // segments may overlap by a few ticks
      cts[i] = s.cts - back;
      if (video) shift = Math.max(shift, dts[i] - cts[i]);
    });
    dts[samples.length] = dts[samples.length - 1] + Math.max(1, samples.at(-1).dur);
    // Composition offsets are written unsigned and the edit list takes the shift back: every player knows that form.
    const offsets = video ? runLength(samples.length, i => cts[i] - dts[i] + shift) : [];
    const mediaTime = from - zero + shift;
    const length = Math.round((to - from) / track.timescale * MOVIE_SCALE);
    const delay = Math.round(lead * MOVIE_SCALE);
    // QuickTime takes AAC without an edit list to start with 2112 samples of encoder delay, so sound always gets one.
    const edits = [...(delay ? [[delay, -1]] : []), ...(!video || delay || mediaTime || to < high ? [[length, mediaTime]] : [])];
    const time = i => lead + (dts[i] - mediaTime) / track.timescale;
    return { track, samples, dts, offsets, edits, total: delay + length, time, chunks: [] };
  }

  // mvhd, tkhd, mdhd and elst have a 64-bit form for times that need it.
  function timed(type, flags, values, isLong, ...rest) {
    return fullBox(type, isLong ? 1 : 0, flags, ...values.map(([v, is64]) => (is64 && isLong ? u64 : u32)([v])), ...rest);
  }

  const UNITY = [65536, 0, 0, 0, 65536, 0, 0, 0, 0x40000000];

  function trakBox(out, index, firstOfType, base, wide) {
    const { track, samples, dts, offsets, edits, total, chunks } = out;
    const video = track.type === 'video';
    const count = samples.length;
    const [width, height] = !video ? [0, 0] : track.display?.[0] ? track.display : [track.width, track.height];
    const lang = /^[a-z]{3}$/.test(track.language || '') ? track.language : 'und';
    const language = [...lang].reduce((n, c) => n * 32 + c.charCodeAt(0) - 96, 0);
    const keys = samples.flatMap((s, i) => (s.key ? [i + 1] : []));
    const perChunk = [];
    chunks.forEach((c, i) => { if (!i || c.count !== chunks[i - 1].count) perChunk.push(i + 1, c.count, 1); });
    const stts = runLength(count, i => dts[i + 1] - dts[i]);
    const long = edits.some(e => Math.max(...e) > 0x7fffffff);
    return box('trak',
      timed('tkhd', firstOfType ? 3 : 2, [[0, true], [0, true], [index + 1], [0], [total, true], [0], [0]], total > MAX32,
        u16(0, video ? 0 : 1, video ? 0 : 256, 0), (video && track.matrix) || u32(UNITY),
        u32([Math.round(width * 65536), Math.round(height * 65536)])),
      ...(edits.length ? [box('edts', fullBox('elst', long ? 1 : 0, 0, u32([edits.length]),
        ...edits.flatMap(e => [(long ? u64 : u32)(e), u16(1, 0)])))] : []),
      box('mdia',
        timed('mdhd', 0, [[0, true], [0, true], [track.timescale], [dts[count], true]], dts[count] > MAX32, u16(language, 0)),
        fullBox('hdlr', 0, 0, u32([0]), latin(video ? 'vide' : 'soun'), u32([0, 0, 0]), latin(video ? 'VideoHandler\0' : 'SoundHandler\0')),
        box('minf',
          video ? fullBox('vmhd', 0, 1, u16(0, 0, 0, 0)) : fullBox('smhd', 0, 0, u16(0, 0)),
          box('dinf', fullBox('dref', 0, 0, u32([1]), fullBox('url ', 0, 1))),
          box('stbl',
            fullBox('stsd', 0, 0, u32([1]), cleanEntry(track.entry)),
            fullBox('stts', 0, 0, u32([stts.length / 2]), u32(stts)),
            ...(offsets.length > 2 || offsets[1] ? [fullBox('ctts', 0, 0, u32([offsets.length / 2]), u32(offsets))] : []),
            ...(video && keys.length < count ? [fullBox('stss', 0, 0, u32([keys.length || 1]), u32(keys.length ? keys : [1]))] : []),
            fullBox('stsc', 0, 0, u32([perChunk.length / 3]), u32(perChunk)),
            fullBox('stsz', 0, 0, u32([0, count]), u32(samples.map(s => s.size))),
            fullBox(wide ? 'co64' : 'stco', 0, 0, u32([chunks.length]), (wide ? u64 : u32)(chunks.map(c => c.at + base))),
            // "Every AAC frame needs the one before it": with this note QuickTime follows the edit list to the sample.
            ...(/^mp4a\.40/.test(track.codec) ? [
              fullBox('sgpd', 1, 0, latin('roll'), u32([2, 1]), u16(-1)),
              fullBox('sbgp', 0, 0, latin('roll'), u32([1, count, 1]))
            ] : [])))));
  }

  // iTunes tags, the ones Finder, QuickTime and music players show. A cover can only be JPEG, PNG or BMP: the caller
  // converts a WebP first, here it is left out.
  function metaBox({ title, artist, comment, date, cover } = {}) {
    const item = (name, kind, bytes) => box(name, box('data', u32([kind, 0]), bytes));
    const items = [['\xa9nam', title], ['\xa9ART', artist], ['\xa9day', date], ['\xa9cmt', comment]]
      .filter(([, text]) => text).map(([name, text]) => item(name, 1, new TextEncoder().encode(String(text))));
    const art = cover?.bytes;
    const kind = art && (art[0] === 0xff && art[1] === 0xd8 ? 13 : art[0] === 0x89 && art[1] === 0x50 ? 14 : art[0] === 0x42 && art[1] === 0x4d ? 27 : 0);
    if (kind) items.push(item('covr', kind, art));
    if (!items.length) return EMPTY;
    return box('udta', fullBox('meta', 0, 0,
      fullBox('hdlr', 0, 0, u32([0]), latin('mdirappl'), u32([0, 0]), [0]), box('ilst', ...items)));
  }

  // start and end are seconds after the first thing shown. With `origin` (seconds on the tracks' own clock) they count
  // from there instead: a part of a DASH video fetched alone keeps the times of the whole one with origin 0.
  function mux({ tracks, start = 0, end = Infinity, origin, meta }) {
    const input = tracks.filter(t => t.samples.length).map(track => ({ track, ...shown(track) }));
    if (!input.length) throw new Error('There is nothing to write');
    const zero = origin ?? timeline(tracks).start;
    let first = zero + start;
    const last = zero + end;
    const video = input.find(t => t.track.type === 'video');
    if (video) {
      // Start on the frame that is on screen at that moment, for the sound too: half a frame cannot be shown.
      const { track, from, to } = video;
      const now = track.edit + (first + SNAP) * track.timescale;
      let best = -Infinity;
      for (const { cts } of track.samples) if (cts > best && cts <= now && cts >= from) best = cts;
      if (best > -Infinity && now < to) first = clock(track, best);
    }
    const out = [];
    for (const { track, from, to, high } of input) {
      const ticks = seconds => Math.round(track.edit + seconds * track.timescale);
      const span = { from: Math.max(from, ticks(first)), to: Math.min(to, ticks(last)), high };
      if (span.from >= span.to) continue;
      const late = clock(track, span.from) - first;
      out.push(layTrack(track, span, span.from > from || span.to < to, span.from === from && late > SNAP ? late : 0));
    }
    if (!out.length) throw new Error('There is nothing between start and end');
    out.sort((x, y) => (y.track.type === 'video') - (x.track.type === 'video'));

    // Long films get longer chunks: Chromium reads a blob of 14 000 slices in 3 s, one of 43 000 in 20.
    const total = Math.max(...out.map(t => t.total));
    const step = Math.max(INTERLEAVE, total / MOVIE_SCALE / 7200);
    const parts = [];
    let size = 0;
    const next = out.map(() => 0);
    while (out.some((t, i) => next[i] < t.samples.length)) {
      const limit = step + Math.min(...out.map((t, i) => (next[i] < t.samples.length ? t.time(next[i]) : Infinity)));
      out.forEach((t, i) => {
        const chunk = { at: size, count: 0 };
        for (; next[i] < t.samples.length && t.time(next[i]) < limit; next[i]++, chunk.count++) {
          const s = t.samples[next[i]];
          const tail = parts.at(-1);
          if (tail && tail.source === t.track.source && tail.end === s.offset) tail.end += s.size;
          else if (s.size) parts.push({ source: t.track.source, start: s.offset, end: s.offset + s.size });
          size += s.size;
        }
        if (chunk.count) t.chunks.push(chunk);
      });
    }

    const audioOnly = out.length === 1 && out[0].track.type === 'audio';
    // A sound entry with a version number is QuickTime's own layout, and readers look at the brand to know it.
    const quicktime = out.some(t => t.track.type === 'audio' && view(t.track.entry).getUint16(16));
    const brands = [...(audioOnly ? ['M4A ', 'mp42', 'isom'] : ['isom', 'iso2', 'mp41']), ...(quicktime ? ['qt  '] : [])];
    const ftyp = box('ftyp', latin(brands[0]), u32([512]), latin(brands.join('')));
    const tags = metaBox(meta);
    const moov = (base, wide) => box('moov',
      timed('mvhd', 0, [[0, true], [0, true], [MOVIE_SCALE], [total, true], [65536]], total > MAX32,
        u16(256, 0, 0, 0, 0, 0), u32([...UNITY, 0, 0, 0, 0, 0, 0, out.length + 1])),
      ...out.map((t, i) => trakBox(t, i, out.findIndex(o => o.track.type === t.track.type) === i, base, wide)), tags);
    const mdat = size + 8 > MAX32 ? concat([u32([1]), latin('mdat'), u64([size + 16])]) : concat([u32([size + 8]), latin('mdat')]);
    const headSize = wide => ftyp.length + moov(0, wide).length + mdat.length;
    const wide = headSize(false) + size > MAX32;
    const head = concat([ftyp, moov(headSize(wide), wide), mdat]);
    return { parts: [head, ...parts], size: head.length + size, duration: total / MOVIE_SCALE };
  }

  // A file made of slices: the browser copies the bytes on disk when it is saved.
  function toBlob(result, type = 'video/mp4') {
    return new Blob(result.parts.map(part => {
      if (!part.source) return part;
      if (part.source.blob) return part.source.blob.slice(part.start, part.end);
      if (part.source.bytes) return part.source.bytes.subarray(part.start, part.end);
      throw new Error('This source is not a blob');
    }), { type });
  }

  // The same for an input that changes between picture and sound at every frame, as progressive files do: 20 minutes of it
  // make 70 000 slices, which Chromium reads in 30 s. Pieces that lie close together are read and joined, 16 MB at a time.
  async function pack(result, type) {
    const { parts } = result;
    const joined = [];
    for (let i = 0, n; i < parts.length; i = n) {
      const { source } = parts[i];
      let { start: low, end: high } = parts[i];
      for (n = i + 1; source && n < parts.length && parts[n].source === source; n++) {
        const start = Math.min(low, parts[n].start), end = Math.max(high, parts[n].end);
        if (end - start > PACK) break;
        [low, high] = [start, end];
      }
      const group = parts.slice(i, n);
      if (n - i < 8) { joined.push(...group); continue; }
      const data = await source.read(low, high);
      joined.push(new Blob(group.map(p => data.subarray(p.start - low, p.end - low))));
    }
    return toBlob({ parts: joined }, type);
  }

  // A track from samples cut out of another container. `chunks` (bytes or blobs) hold their data one after the other.
  function fromSamples(track, chunks) {
    let at = 0;
    const samples = track.samples.map(s => {
      const offset = s.offset ?? at;
      at = offset + s.size;
      return { ...s, offset };
    });
    return {
      id: 1, width: 0, height: 0, channels: 0, sampleRate: 0, rotation: 0, language: 'und', edit: 0, trim: null,
      ...describe(track.entry, track.type), ...track, samples, source: blobSource(new Blob(chunks))
    };
  }

  const api = Object.freeze({
    AAC_RATES, bitReader, blobSource, box, bytesSource, concat, demux, describe, fromSamples, fullBox, latin, mux, pack, timeline, toBlob, u16, u32
  });
  root.__BTR_MP4__ = api;
  if (typeof module === 'object' && module.exports) module.exports = api;
})(globalThis);
