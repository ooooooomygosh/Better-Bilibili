/* 保存: from a job to a finished file. Fetches (in parallel byte ranges where the server allows them), reads playlists,
 * joins picture and sound without re-encoding, cuts a range, or draws a GIF. The big pieces live in Blobs, which the
 * browser keeps on disk, so a long film does not fill the memory.
 *
 * Two places run it: ui/workshop.html (offscreen; B 站 and X, which survive leaving the page) and, for other sites, the
 * page's own content script, because their servers answer only to requests that come from that page.
 * Needs media-mp4.js; media-ts.js, media-gif.js, sidx.js and universal-stream-core.js as the job asks. */
(function (root) {
  'use strict';
  const CHUNK = 4 << 20, LANES = 6, TRIES = 4, SEGMENT_LANES = 6, HEAD = 1 << 16, SILENCE = 20000;

  /** An error whose text is meant for the reader. */
  class Problem extends Error { constructor(code, message) { super(message); this.name = 'Problem'; this.code = code; } }
  const LOCKED = () => new Problem('locked', '这个视频有加密保护，存不了。');
  function wait(ms, signal) {
    return new Promise((resolve, reject) => {
      signal?.throwIfAborted();
      const abort = () => { clearTimeout(t); reject(signal.reason); };
      const t = setTimeout(() => { signal?.removeEventListener('abort', abort); resolve(); }, ms);
      signal?.addEventListener('abort', abort, {once: true});
    });
  }

  /** What went wrong, in words. */
  function explain(e) {
    if (e instanceof Problem) return e.message;
    const m = String(e?.message || e);
    if (/encrypted/i.test(m)) return LOCKED().message;
    if (/Not an MP4|Not an MPEG-TS|no H\.264/i.test(m)) return '这个视频的格式暂时存不了。';
    if (/format half-way/i.test(m)) return '这个视频中途换了格式，没法接成一个文件。';
    if (/quota|out of memory|allocation/i.test(m)) return '空间不够，存不下这么大的文件。';
    if (/Failed to fetch|NetworkError|network/i.test(m)) return '网络断了，或者这个网站不让取。';
    return '没存成，再试一次。';
  }

  /* ---------- fetching ---------- */
  /** Bytes so far, over everything this job fetches. The share never goes back when another file's size arrives. */
  function meter(report) {
    let got = 0, total = 0, shown = 0, at = 0;
    return {
      expect(n) { total += n; },
      add(n) {
        got += n;
        const now = Date.now();
        if (now - at < 120 && (!total || got < total)) return;
        at = now; shown = Math.max(shown, total ? Math.min(1, got / total) : 0);
        report({phase: 'fetch', done: shown, bytes: got, total});
      },
      drop(n) { got -= n; }
    };
  }

  // A server may ignore Range. Discard the prefix as it arrives and stop after the
  // requested byte. Spill complete blocks to immutable Blobs instead of retaining a
  // full file of ArrayBuffers on the JS heap until the very last byte.
  async function read(res, signal, m, {skip = 0, take = Infinity, blob = false, expected} = {}) {
    const parts = [], blocks = [], reader = res.body.getReader();
    let size = 0, pending = 0;
    const flush = () => { blocks.push(new Blob(parts)); parts.length = 0; pending = 0; };
    // A server that goes quiet half-way is given up on, so that the next address gets its turn.
    const piece = () => {
      let t;
      return Promise.race([reader.read(), new Promise((_, no) => { t = setTimeout(() => no(new Error('network: stalled')), root.__BTR_SAVE_SILENCE__ || SILENCE); })]).finally(() => clearTimeout(t));
    };
    try {
      for (;;) {
        signal?.throwIfAborted();
        const {done, value} = await piece();
        signal?.throwIfAborted();
        if (done) break;
        if (skip >= value.length) { skip -= value.length; continue; }
        const n = Math.min(take - size, value.length - skip);
        if (n < 0 || (expected != null && size + n > expected)) throw new Error('network: extra bytes');
        const part = skip || n < value.length ? value.slice(skip, skip + n) : value;
        skip = 0;
        parts.push(part); size += n; pending += n; m?.add(n);
        if (blob && pending >= CHUNK) flush();
        if (size >= take) { reader.cancel().catch(() => {}); break; }
      }
      if (skip || (expected != null && size !== expected)) throw new Error('network: short answer');
    } catch (e) { m?.drop(size); reader.cancel().catch(() => {}); throw e; }
    if (blob) {
      if (pending) flush();
      return blocks.length === 1 ? blocks[0] : new Blob(blocks);
    }
    return {parts, size};
  }
  async function joined(res, signal, bounds) {
    const {parts, size} = await read(res, signal, null, bounds);
    if (parts.length === 1 && parts[0].byteLength === parts[0].buffer.byteLength) return parts[0];
    const out = new Uint8Array(size);
    let at = 0;
    for (const p of parts) { out.set(p, at); at += p.length; }
    return out;
  }

  /** One answer, tried again on the other addresses. `use(res)` reads it. */
  async function ask(urls, headers, signal, use) {
    let last = null;
    for (let i = 0; i < Math.max(TRIES, urls.length); i++) {
      signal?.throwIfAborted();
      const quiet = new AbortController(), stop = () => quiet.abort(signal.reason);
      signal?.addEventListener('abort', stop, {once: true});
      const timer = setTimeout(() => quiet.abort(new Error('network: no answer')), 20000);
      try {
        const res = await fetch(urls[i % urls.length], {headers, signal: quiet.signal, credentials: root.__BTR_SAVE_CREDENTIALS__ || 'same-origin'});
        clearTimeout(timer);
        if (!res.ok) { await res.body?.cancel(); throw new Problem(`http-${res.status}`, res.status === 403 || res.status === 401 ? '服务器不让取这个文件，刷新页面再试。' : res.status === 404 || res.status === 410 ? '这个文件已经不在了，刷新页面再试。' : `服务器出错（${res.status}）。`); }
        return await use(res);
      } catch (e) {
        clearTimeout(timer);
        signal?.throwIfAborted();
        last = e;
        if (e.code === 'final') throw e;
        if (i + 1 < Math.max(TRIES, urls.length)) await wait(300 * 2 ** Math.min(i, 3), signal);
      } finally { signal?.removeEventListener('abort', stop); }
    }
    throw last;
  }

  function contentRange(res, from, to) {
    const value = res.headers.get('content-range');
    if (res.status !== 206 || !value) return null;
    const match = /^bytes (\d+)-(\d+)\/(\d+|\*)$/i.exec(value.trim());
    const end = +match?.[2], total = match?.[3] === '*' ? null : +match?.[3];
    if (!match || +match[1] !== from || !Number.isSafeInteger(end) || end < from || end > to ||
        (total !== null && (!Number.isSafeInteger(total) || total <= end))) {
      res.body?.cancel().catch(() => {});
      throw new Error('network: wrong byte range');
    }
    return {end, total};
  }
  /** Bytes [from, to] (inclusive) as one array. */
  async function bytes(urls, from, to, signal) {
    return ask(urls, {Range: `bytes=${from}-${to}`}, signal, async res => {
      const range = contentRange(res, from, to);
      return joined(res, signal, res.status === 206
        ? {expected: range ? range.end - from + 1 : undefined}
        : {skip: from, take: to - from + 1});
    });
  }

  /** A whole file, or its bytes from..to (inclusive), as a Blob. */
  async function download(urls, {from = 0, to = null, signal, m}) {
    let told = 0;
    const expect = n => { m?.expect(n - told); told = n; };     // once per file, however often it is asked for
    const first = await ask(urls, {Range: `bytes=${from}-${to == null ? from + CHUNK - 1 : Math.min(to, from + CHUNK - 1)}`}, signal, async res => {
      const range = contentRange(res, from, Math.min(to ?? Infinity, from + CHUNK - 1));
      if (range?.total != null) {
        const end = Math.min(to ?? Infinity, range.total - 1);
        expect(end - from + 1);
        const blob = await read(res, signal, m, {blob: true, expected: range.end - from + 1});
        return {blob, next: range.end + 1, end, total: range.total};
      }
      // A part of unknown length: most servers do not let another site read Content-Range. One request for all of it.
      if (res.status === 206) { await res.body?.cancel(); return null; }
      return whole(res);
    }) || await ask(urls, {}, signal, whole);
    /** No ranges: the file comes in one go. */
    async function whole(res) {
      const declared = res.headers.has('content-encoding') ? 0 : Number(res.headers.get('content-length'));
      if (res.status === 206 || (declared > 0 && declared <= from)) {
        res.body?.cancel().catch(() => {});
        throw new Error('network: incomplete file');
      }
      const take = to == null ? Infinity : to - from + 1;
      const expected = declared > 0 ? Math.min(take, declared - from) : undefined;
      expect(expected || 0);
      const blob = await read(res, signal, m, {skip: from, take, expected, blob: true});
      return {blob, next: 1, end: 0};
    }
    if (first.next > first.end) return first.blob;
    const count = Math.ceil((first.end - first.next + 1) / CHUNK), out = [];
    let next = 0, failed = false;
    const lane = async () => {
      try {
        while (!failed && next < count) {
          const i = next++, a = first.next + i * CHUNK, b = Math.min(first.end, a + CHUNK - 1);
          out[i] = await ask(urls, {Range: `bytes=${a}-${b}`}, signal, async res => {
            const range = contentRange(res, a, b);
            if (res.status !== 206 || (range && (range.end !== b || (range.total != null && range.total !== first.total)))) {
              res.body?.cancel().catch(() => {});
              throw new Error('network: inconsistent byte range');
            }
            return read(res, signal, m, {blob: true, expected: b - a + 1});
          });
        }
      } catch (e) { failed = true; throw e; }
    };
    await all(Array.from({length: Math.min(LANES, count)}, lane));
    return new Blob([first.blob, ...out]);
  }
  /** Promise.all, but the others have settled too before it fails: nothing keeps running behind an error. */
  async function all(list) {
    const done = await Promise.allSettled(list), bad = done.find(d => d.status === 'rejected');
    if (bad) throw bad.reason;
    return done.map(d => d.value);
  }

  /* ---------- sources → tracks ---------- */
  const mp4 = () => root.__BTR_MP4__;
  const open = async blob => mp4().demux(mp4().blobSource(blob));

  /** The part of a DASH file that covers `range`: its header, then only the pieces needed. */
  async function dashPart(track, range, ctx) {
    const parts = /^(\d+)-(\d+)$/, i = parts.exec(track.init), x = parts.exec(track.index);
    let head, index, init;
    if (i && x) {
      head = await bytes(track.urls, +i[1], +x[2], ctx.signal);
      index = root.__BILI_SIDX__.parseSidx(head.subarray(+x[1] - +i[1]), +x[1]);
      init = head.slice(0, +i[2] - +i[1] + 1);
    } else {
      head = await bytes(track.urls, 0, HEAD - 1, ctx.signal);
      let at = 0;
      const dv = new DataView(head.buffer, head.byteOffset, head.byteLength);
      while (at + 8 < head.length && String.fromCharCode(...head.subarray(at + 4, at + 8)) !== 'sidx') { const n = dv.getUint32(at); if (n < 8) break; at += n; }
      index = at + 8 < head.length ? root.__BILI_SIDX__.parseSidx(head.subarray(at), at) : null;
      init = head.slice(0, at);
    }
    const list = index?.segments?.filter(s => s.endTime > range.start && s.startTime < range.end) || [];
    if (!list.length) return null;
    return new Blob([init, await download(track.urls, {from: list[0].start, to: list.at(-1).end, signal: ctx.signal, m: ctx.m})]);
  }
  async function fromDash(src, range, ctx) {
    const one = async track => {
      if (!track) return [];
      const blob = range && await dashPart(track, range, ctx) || await download(track.urls, {signal: ctx.signal, m: ctx.m});
      return (await open(blob)).tracks;
    };
    const [v, a] = await all([one(src.video), one(src.audio)]);
    return {tracks: [...v.filter(t => t.type === 'video').slice(0, 1), ...a.filter(t => t.type === 'audio').slice(0, 1)], origin: range ? 0 : undefined};
  }

  const text = (url, signal) => ask([url], {}, signal, async r => new TextDecoder().decode(await joined(r, signal)));
  /** Pieces in order, a few at a time. `read(piece)` returns bytes. */
  async function pieces(list, ctx, load) {
    const out = Array(list.length);
    let next = 0, done = 0, failed = false;
    const lane = async () => {
      while (!failed && next < list.length) {
        const i = next++;
        try { out[i] = await load(list[i]); } catch (e) { failed = true; throw e; }
        done++;
        ctx.report({phase: 'fetch', done: done / list.length});
      }
    };
    await all(Array.from({length: Math.min(SEGMENT_LANES, list.length)}, lane));
    return out;
  }
  const piece = (p, signal) => p.range ? bytes([p.url], p.range.start, p.range.end, signal) : ask([p.url], {}, signal, r => joined(r, signal));

  async function hlsList(url, range, ctx) {
    const S = root.__BTR_UNIVERSAL_STREAM__;
    let list = S.parseM3u8(await text(url, ctx.signal), url), audio = '';
    if (list?.kind === 'master') {
      const best = [...list.variants].sort((a, b) => b.bandwidth - a.bandwidth)[0];
      if (!best) throw new Problem('empty', '没找到能存的视频。');
      audio = list.renditions.find(r => r.type === 'AUDIO' && r.groupId === best.audio)?.url || '';
      list = S.parseM3u8(await text(best.url, ctx.signal), best.url);
    }
    if (!list?.segments?.length) throw new Problem('empty', '没找到能存的视频。');
    if (list.live) throw new Problem('live', '直播还没结束，存不了整段。可以录一段 GIF。');
    return {segments: range ? list.segments.filter(s => s.start + s.duration > range.start && s.start < range.end) : list.segments, audio};
  }
  async function hlsBlobs(segments, ctx) {
    if (!segments.length) throw new Problem('empty', '选的这一段里没有内容。');
    const keys = new Map(), maps = new Map();
    const keyOf = k => {
      if (k.method !== 'AES-128' || k.format !== 'identity' || !k.url) throw LOCKED();
      if (!keys.has(k.url)) keys.set(k.url, ask([k.url], {}, ctx.signal, r => joined(r, ctx.signal)).then(b => crypto.subtle.importKey('raw', b, 'AES-CBC', false, ['decrypt'])));
      return keys.get(k.url);
    };
    const data = await pieces(segments, ctx, async s => {
      const raw = await piece(s, ctx.signal);
      if (!s.key) return new Blob([raw]);
      const key = await keyOf(s.key), iv = new Uint8Array(16);
      if (s.key.iv) { const hex = s.key.iv.replace(/^0x/i, '').padStart(32, '0'); for (let i = 0; i < 16; i++) iv[i] = parseInt(hex.substr(i * 2, 2), 16); }
      else new DataView(iv.buffer).setUint32(12, s.sn >>> 0);
      return new Blob([await crypto.subtle.decrypt({name: 'AES-CBC', iv}, key, raw)]);
    });
    const mapped = segments.some(s => s.map);
    if (!mapped) return {ts: data};
    // An advertisement in the middle brings a header of its own: keep the longest part that shares one.
    const groups = new Map();
    segments.forEach((s, i) => { const k = s.map ? `${s.map.url}#${s.map.range?.start ?? ''}` : ''; const g = groups.get(k) || {map: s.map, seconds: 0, parts: []}; g.seconds += s.duration; g.parts.push(data[i]); groups.set(k, g); });
    const main = [...groups.values()].filter(g => g.map).sort((a, b) => b.seconds - a.seconds)[0];
    if (!maps.has(main)) maps.set(main, await piece(main.map, ctx.signal));
    return {mp4: new Blob([maps.get(main), ...main.parts])};
  }
  async function hlsTracks(segments, ctx) {
    const got = await hlsBlobs(segments, ctx);
    if (got.mp4) return (await open(got.mp4)).tracks;
    const lead = new Uint8Array(await got.ts[0].slice(0, 8).arrayBuffer());
    if (String.fromCharCode(...lead.subarray(4, 8)) === 'ftyp') return (await open(new Blob(got.ts))).tracks;
    return (await root.__BTR_TS__.demux(got.ts.map(b => mp4().blobSource(b)))).tracks;
  }
  async function fromHls(src, range, ctx, soundOnly) {
    const main = await hlsList(src.url, range, ctx), sound = src.audio || main.audio;
    const [v, a] = await all([soundOnly && sound ? [] : hlsTracks(main.segments, ctx), sound ? hlsList(sound, range, ctx).then(l => hlsTracks(l.segments, ctx)) : []]);
    // A part fetched alone: its first picture is what the playlist says it is. (Sound in TS starts a little earlier.)
    const lead = v.some(t => t.type === 'video') ? v.filter(t => t.type === 'video') : a.length ? a : v;
    return {tracks: [...v.filter(t => t.type === 'video').slice(0, 1), ...(a.some(t => t.type === 'audio') ? a : v).filter(t => t.type === 'audio').slice(0, 1)], origin: range ? mp4().timeline(lead).start - (main.segments[0]?.start || 0) : undefined};
  }

  async function fromMpd(src, range, ctx, soundOnly) {
    const S = root.__BTR_UNIVERSAL_STREAM__, xml = await text(src.url, ctx.signal);
    if (/<(?:\w+:)?ContentProtection\b/.test(xml)) throw LOCKED();
    const mpd = S.parseMpd(xml, src.url, {now: Date.now()});
    if (!mpd?.tracks?.length) throw new Problem('empty', '没找到能存的视频。');
    if (mpd.live) throw new Problem('live', '直播还没结束，存不了整段。可以录一段 GIF。');
    const pick = (type, id) => { const l = mpd.tracks.filter(t => t.type === type); return l.find(t => t.id === id) || l.sort((a, b) => b.bandwidth - a.bandwidth)[0]; };
    const one = async t => {
      if (!t) return [];
      if (t.file) return (await open(await download([t.file], {signal: ctx.signal, m: ctx.m}))).tracks;
      const list = range ? t.segments.filter(s => s.start + s.duration > range.start && s.start < range.end) : t.segments;
      const init = t.init ? await piece(t.init, ctx.signal) : new Uint8Array();
      const parts = await pieces(list, ctx, async s => new Blob([await piece(s, ctx.signal)]));
      return (await open(new Blob([init, ...parts]))).tracks;
    };
    const [v, a] = await all([soundOnly ? [] : one(pick('video', src.video)), one(pick('audio', src.audio))]);
    return {tracks: [...v.filter(t => t.type === 'video').slice(0, 1), ...a.filter(t => t.type === 'audio').slice(0, 1)], origin: range && mpd.tracks.every(t => !t.file) ? 0 : undefined};
  }

  async function tracksOf(job, ctx) {
    const {src, range} = job, sound = job.kind === 'm4a';
    if (src.type === 'dash') return fromDash(sound ? {audio: src.audio} : job.kind === 'gif' ? {video: src.video} : src, range, ctx);
    if (src.type === 'hls') return fromHls(src, range, ctx, sound);
    if (src.type === 'mpd') return fromMpd(src, range, ctx, sound);
    return {tracks: (await open(await download([src.url], {signal: ctx.signal, m: ctx.m}))).tracks};
  }

  /* ---------- cover ---------- */
  async function coverOf(url, signal) {
    if (!url) return undefined;
    try {
      const blob = await ask([url], {}, signal, async r => new Blob([await joined(r, signal)], {type: r.headers.get('content-type') || ''}));
      if (/^image\/(jpeg|png)$/.test(blob.type) && blob.size < 512 << 10) return {bytes: new Uint8Array(await blob.arrayBuffer()), mime: blob.type};
      const bmp = await createImageBitmap(blob), k = Math.min(1, 1400 / bmp.width), c = new OffscreenCanvas(Math.round(bmp.width * k), Math.round(bmp.height * k));
      try { c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height); } finally { bmp.close(); }
      return {bytes: new Uint8Array(await (await c.convertToBlob({type: 'image/jpeg', quality: .9})).arrayBuffer()), mime: 'image/jpeg'};
    } catch (_) { signal?.throwIfAborted(); return undefined; }
  }

  /* ---------- GIF ---------- */
  function captionOn(g, text, w, h) {
    const max = w * .92;
    let size = Math.max(12, Math.round(Math.min(h * .1, w * .07))), lines = [text];
    const font = () => { g.font = `600 ${size}px "PingFang SC","Microsoft YaHei",system-ui,sans-serif`; };
    font();
    if (g.measureText(text).width > max) {
      const chars = [...text], half = Math.ceil(chars.length / 2), space = text.lastIndexOf(' ', half + 4), cut = space > half - 8 && space > 0 ? [...text.slice(0, space)].length : half;
      lines = [chars.slice(0, cut).join('').trim(), chars.slice(cut).join('').trim()];
      while (size > 10 && lines.some(l => g.measureText(l).width > max)) { size--; font(); }
    }
    g.textAlign = 'center'; g.textBaseline = 'alphabetic'; g.lineJoin = 'round';
    g.lineWidth = Math.max(2, size * .16); g.strokeStyle = 'rgba(0,0,0,.82)'; g.fillStyle = '#fff';
    lines.forEach((l, i) => { const y = h - size * .7 - (lines.length - 1 - i) * size * 1.25; g.strokeText(l, w / 2, y); g.fillText(l, w / 2, y); });
  }

  /** Takes pictures at rising times and writes the GIF at an even rate: a picture stays until the next one is due. */
  function gifWriter({width, height, fps, start, end, caption, report}) {
    const gif = root.__BTR_GIF__.create({width, height, blob: true}), canvas = new OffscreenCanvas(width, height), g = canvas.getContext('2d', {willReadFrequently: true});
    g.imageSmoothingQuality = 'high';
    const count = Math.max(1, Math.round((end - start) * fps)), at = k => Math.round(k * 100 / fps);
    let k = 0, held = null, ticks = 0;
    // A picture that was replaced before it was due is never written.
    const flush = () => { if (held && ticks) gif.add(held, ticks * 10); held = null; ticks = 0; };
    /** The picture on the canvas is right for every frame due before `until`. */
    const stay = until => { while (k < count && start + k / fps < until - 1e-6) { ticks += at(k + 1) - at(k); k++; } report({phase: 'convert', done: k / count}); };
    return {
      get full() { return k >= count; },
      // The decoder delivers frames in presentation order. If the next output instant
      // already belongs to a newer frame, skip the superseded canvas read entirely.
      advance: stay,
      due(until) { return k < count && start + k / fps < until - 1e-6; },
      /** `draw(g)` paints what is shown from `time` on. */
      show(time, draw) {
        if (held) stay(time);
        if (k >= count) return;
        flush();
        g.setTransform(1, 0, 0, 1, 0, 0); draw(g); g.setTransform(1, 0, 0, 1, 0, 0);
        if (caption) captionOn(g, caption, width, height);
        held = g.getImageData(0, 0, width, height).data;
      },
      finish() { stay(Infinity); flush(); return gif.finish(); }
    };
  }

  function drawTurned(g, img, w, h, turn) {
    if (!turn) return void g.drawImage(img, 0, 0, w, h);
    g.translate(w / 2, h / 2); g.rotate(turn * Math.PI / 180);
    if (turn % 180) g.drawImage(img, -h / 2, -w / 2, h, w); else g.drawImage(img, -w / 2, -h / 2, w, h);
  }

  async function gifOf(job, got, ctx) {
    const track = got.tracks.find(t => t.type === 'video');
    if (!track) throw new Problem('no-video', '这里没有画面。');
    const base = got.origin ?? mp4().timeline(got.tracks).start;
    const time = s => (s.cts - track.edit) / track.timescale - base;
    const last = track.samples.reduce((n, s) => Math.max(n, time(s) + s.dur / track.timescale), 0);
    const start = Math.max(0, job.range?.start ?? 0), end = Math.min(last, job.range?.end ?? last);
    if (!(end > start)) throw new Problem('empty', '选的这一段里没有画面。');
    const color = /^avc/.test(track.codec) && root.__BTR_TS__.avcColor(track.description);
    const config = {codec: track.codec, ...(track.description ? {description: track.description} : {}), ...(color ? {colorSpace: color} : {}), codedWidth: track.width, codedHeight: track.height};
    if (!root.VideoDecoder || !(await VideoDecoder.isConfigSupported(config).catch(() => null))?.supported) throw new Problem('codec', '这台电脑解不了这个视频的编码，换一个清晰度试试。');
    const turned = track.rotation % 180 !== 0, box = root.__BTR_SAVE_CORE__.evenBox(turned ? track.height : track.width, turned ? track.width : track.height, job.gif.width);
    // Only a part of a long video may have been fetched: its pictures are counted over its own time.
    const from = track.samples.reduce((n, s) => Math.min(n, time(s)), last), own = track.samples.length / Math.max(.1, last - from), fps = Math.min(job.gif.fps || Math.min(own, 25), own || 25, 33);
    const out = gifWriter({...box, fps, start, end, caption: job.gif.caption, report: ctx.report});
    let first = 0;
    track.samples.forEach((s, i) => { if (s.key && time(s) <= start + 1e-3) first = i; });
    let failed = null, before = null;
    function showUntil(until) {
      if (!before) return;
      try {
        if (out.due(until)) {
          out.show(before.timestamp / 1e6, g => drawTurned(g, before, box.width, box.height, track.rotation));
          out.advance(until);
        }
      } finally { before.close(); before = null; }
    }
    const decoder = new VideoDecoder({
      output(f) {
        try {
          if (failed || ctx.signal?.aborted || out.full) { f.close(); return; }
          const t = f.timestamp / 1e6;
          showUntil(t);
          if (t < end && !out.full) before = f;
          else f.close();
        } catch (e) { failed = e; f.close(); }
      },
      error(e) { failed = e; }
    });
    try {
      decoder.configure(config);
      for (let i = first; i < track.samples.length && !failed && !out.full; i++) {
        const s = track.samples[i];
        if ((s.dts - track.edit) / track.timescale - base > end) break;
        ctx.signal?.throwIfAborted();
        decoder.decode(new EncodedVideoChunk({type: s.key ? 'key' : 'delta', timestamp: Math.round(time(s) * 1e6), data: await track.source.read(s.offset, s.offset + s.size)}));
        while (decoder.decodeQueueSize > 6 && !failed) await wait(4, ctx.signal);
      }
      if (!failed) await decoder.flush();
      ctx.signal?.throwIfAborted();
      if (failed) throw failed;
      showUntil(Infinity);
      return out.finish();
    } finally { before?.close(); if (decoder.state !== 'closed') decoder.close(); }
  }

  /** Pictures a page took of its own player (a site whose stream cannot be read). */
  async function gifOfFrames(job, frames, ctx) {
    if (!frames?.length) throw new Problem('empty', '没录到画面。');
    let out = null, step = job.src.delay / 1000;
    for (let i = 0; i < frames.length; i++) {
      ctx.signal?.throwIfAborted();
      const img = await createImageBitmap(await (await fetch(frames[i])).blob());
      frames[i] = null;
      try {
        ctx.signal?.throwIfAborted();
        const {width, height} = root.__BTR_SAVE_CORE__.evenBox(img.width, img.height, job.gif.width);
        out ||= gifWriter({width, height, fps: 1 / step, start: 0, end: frames.length * step, caption: job.gif.caption, report: ctx.report});
        out.show(i * step, g => g.drawImage(img, 0, 0, width, height));
      } finally { img.close(); }
      if (i % 4 === 3) await wait(0, ctx.signal);
    }
    return out.finish();
  }

  /* ---------- the job ---------- */
  const MIME = {mp4: 'video/mp4', m4a: 'audio/mp4', gif: 'image/gif'};
  /** → Blob. `report({phase, done, bytes?, total?})` hears about it, `frames` are the pictures of a 'frames' job. */
  async function run(job, {signal, report = () => {}, frames} = {}) {
    const ctx = {signal, report, m: meter(report)};
    if (job.kind === 'file') return job.src.type === 'text' ? new Blob([/^text\/x-ssa|srt/.test(job.src.mime) ? '\ufeff' : '', job.src.text], {type: job.src.mime}) : download([job.src.url], {signal, m: ctx.m});
    if (job.src.type === 'frames') return gifOfFrames(job, frames, ctx);
    const got = await tracksOf(job, ctx);
    signal?.throwIfAborted();
    if (job.kind === 'gif') return gifOf(job, got, ctx);
    const tracks = job.kind === 'm4a' ? got.tracks.filter(t => t.type === 'audio') : got.tracks;
    if (!tracks.length) throw new Problem('empty', job.kind === 'm4a' ? '这个视频没有声音。' : '没找到能存的视频。');
    report({phase: 'write', done: 0});
    const cover = await coverOf(job.meta?.cover, signal), r = job.range;
    return mp4().pack(mp4().mux({tracks, ...(got.origin !== undefined ? {origin: got.origin} : {}),
      ...(r ? {start: Math.max(0, r.start), end: r.end} : {}), meta: {...(job.meta || {}), cover}}), MIME[job.kind]);
  }

  root.__BTR_SAVE_WORK__ = Object.freeze({run, explain, download, bytes, Problem, gifWriter});
  if (typeof module === 'object' && module.exports) module.exports = root.__BTR_SAVE_WORK__;
})(globalThis);
