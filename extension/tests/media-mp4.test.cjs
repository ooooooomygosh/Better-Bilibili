const test = require('node:test');
const assert = require('node:assert/strict');
const mp4 = require('../src/media-mp4.js');
const { box, fullBox, u16, u32, latin, concat, demux, mux, bytesSource } = mp4;

// ---- a small MP4 writer of its own, so mux() is not checked against itself ----

const zeros = n => new Uint8Array(n);
const avcC = box('avcC', [1, 0x64, 0, 0x1f, 0xff, 0xe1], u16(4), [0x67, 1, 2, 3], [1], u16(2), [0x68, 9]);
const visual = (name, ...config) => box(name, zeros(7), [1], zeros(16), u16(640, 360), zeros(50), ...config);
const asc = [0x12, 0x10];    // AAC-LC, 44100 Hz, stereo
const esds = fullBox('esds', 0, 0, [3, 25, 0, 0, 0, 4, 17, 0x40, 0x15], zeros(11), [5, 2, ...asc], [6, 1, 2]);
const mp4a = box('mp4a', zeros(7), [1], zeros(8), u16(2, 16, 0, 0, 44100, 0), esds);
const hvcC = types => box('hvcC', [1, 1, 0x60, 0, 0, 0, 0x90, 0, 0, 0, 0, 0, 93], zeros(9), [types.length],
  ...types.flatMap(type => [[type], u16(1, 3), [type << 1, 1, 7]]));

const MATRIX = [65536, 0, 0, 0, 65536, 0, 0, 0, 0x40000000];
const QUARTER = [0, 65536, 0, -65536, 0, 0, 360 * 65536, 0, 0x40000000];

function trak({ id, video, entry, timescale, edits, tables, matrix = MATRIX, language = 0x55c4 }) {
  const empty = [fullBox('stts', 0, 0, u32([0])), fullBox('stsc', 0, 0, u32([0])), fullBox('stsz', 0, 0, u32([0, 0])), fullBox('stco', 0, 0, u32([0]))];
  return box('trak',
    fullBox('tkhd', 0, 3, u32([0, 0, id, 0, 0, 0, 0]), u16(0, 0, 0, 0), u32(matrix), u32(video ? [640 * 65536, 360 * 65536] : [0, 0])),
    ...(edits ? [box('edts', fullBox('elst', 0, 0, u32([edits.length, ...edits.flatMap(e => [...e, 65536])])))] : []),
    box('mdia', fullBox('mdhd', 0, 0, u32([0, 0, timescale, 0]), u16(language, 0)),
      fullBox('hdlr', 0, 0, u32([0]), latin(video ? 'vide' : 'soun'), zeros(13)),
      box('minf', box('stbl', fullBox('stsd', 0, 0, u32([1]), entry), ...(tables || empty)))));
}
const mvhd = fullBox('mvhd', 0, 0, u32([0, 0, 1000, 0]), zeros(80));
const init = (traks, trex) => concat([box('ftyp', latin('iso5'), u32([0])),
  box('moov', mvhd, ...traks, box('mvex', ...trex.map(t => fullBox('trex', 0, 0, u32(t)))))]);

// Six pictures I P B B P P: 512 ticks each at 15360, composition offsets that go below zero.
const VIDEO = [[100, 0, true], [40, 1536], [20, 0], [21, -512], [41, 0], [42, 0]].map(([size, offset, key]) => ({ size, offset, key: !!key }));

function videoFragment(sequence, dts, { version = 1, base = true, seed = 0 } = {}) {
  const first = VIDEO.slice(0, 2), rest = VIDEO.slice(2);
  const build = (a, b) => box('moof', fullBox('mfhd', 0, 0, u32([sequence])), box('traf',
    // default-base-is-moof with a default for the duration only; flags come from trex and the first-sample flags
    fullBox('tfhd', 0, base ? 0x20008 : 8, u32([1, 512])),
    version ? fullBox('tfdt', 1, 0, u32([Math.floor(dts / 2 ** 32), dts % 2 ** 32])) : fullBox('tfdt', 0, 0, u32([dts])),
    fullBox('trun', 1, 0xa05, u32([first.length, a, 0x2000000, ...first.flatMap(s => [s.size, s.offset])])),
    fullBox('trun', 1, 0xa01, u32([rest.length, b, ...rest.flatMap(s => [s.size, s.offset])]))));
  const size = build(0, 0).length;
  const data = Uint8Array.from({ length: VIDEO.reduce((n, s) => n + s.size, 0) }, (_, i) => (i * 7 + seed) & 255);
  return concat([fullBox('sidx', 0, 0, zeros(20)), build(size + 8, size + 8 + 140), box('mdat', data)]);
}

function audioFragment(sequence, dts, count, seed = 0) {
  const build = at => box('moof', fullBox('mfhd', 0, 0, u32([sequence])), box('traf',
    fullBox('tfhd', 0, 0x20000, u32([2])), fullBox('tfdt', 0, 0, u32([dts])), fullBox('trun', 0, 1, u32([count, at]))));
  return concat([build(build(0).length + 8), box('mdat', Uint8Array.from({ length: count * 10 }, (_, i) => (i * 3 + seed) & 255))]);
}

// 12 pictures = 0.4 s and 18 AAC frames; edit lists hide the reorder delay and the encoder's priming.
const videoFile = (at = 0, options) => concat([
  init([trak({ id: 1, video: true, entry: visual('avc1', avcC), timescale: 15360, edits: [[0, 512]] })], [[1, 1, 0, 0, 0x1010000]]),
  videoFragment(1, at + 512, options), videoFragment(2, at + 512 + 3072, { ...options, seed: 1 })]);
const audioFile = (at = 0) => concat([
  init([trak({ id: 2, entry: mp4a, timescale: 44100, edits: [[0, 1024]] })], [[2, 1, 1024, 10, 0]]),
  audioFragment(1, at, 9), audioFragment(2, at + 9216, 9, 5)]);

const bytesOf = async part => (part.source ? part.source.read(part.start, part.end) : part);
const write = async result => concat(await Promise.all(result.parts.map(bytesOf)));
const names = (data, at = 0) => {
  const list = [];
  for (const dv = new DataView(data.buffer, data.byteOffset, data.length); at + 8 <= data.length; at += dv.getUint32(at)) list.push(Buffer.from(data.subarray(at + 4, at + 8)).toString('latin1'));
  return list;
};
const inner = (data, path) => path.split('/').reduce((body, type) => {
  const dv = new DataView(body.buffer, body.byteOffset, body.length);
  for (let at = type === 'ilst' ? 4 : 0; at + 8 <= body.length; at += dv.getUint32(at)) {
    if (Buffer.from(body.subarray(at + 4, at + 8)).toString('latin1') === type) return body.subarray(at + 8, at + dv.getUint32(at));
  }
  throw new Error(`no ${type}`);
}, data);
const seconds = (track, s) => (s.cts - track.edit) / track.timescale;
const near = (a, b, tolerance = 1e-4) => assert.ok(Math.abs(a - b) <= tolerance, `${a} is not ${b}`);
const load = async (...files) => (await Promise.all(files.map(f => demux(bytesSource(f))))).flatMap(d => d.tracks);

// Every sample of `b` holds the same bytes, is shown at the same time and has the same key flag as in `a`.
async function sameMedia(a, b, offset = 0) {
  assert.equal(b.samples.length, a.samples.length);
  for (const [i, s] of a.samples.entries()) {
    const t = b.samples[i];
    assert.deepEqual([t.size, t.key], [s.size, s.key]);
    near(seconds(b, t), seconds(a, s) - offset);
    assert.deepEqual(await b.source.read(t.offset, t.offset + t.size), await a.source.read(s.offset, s.offset + s.size));
  }
}

test('fragments: defaults, two runs, negative composition offsets, edit lists', async () => {
  for (const options of [{}, { version: 0, base: false }]) {
    const d = await demux(bytesSource(videoFile(0, options)));
    const [track] = d.tracks;
    assert.equal(d.fragmented, true);
    assert.deepEqual([track.type, track.codec, track.width, track.height, track.timescale, track.language], ['video', 'avc1.64001f', 640, 360, 15360, 'und']);
    assert.deepEqual([...track.description], [...avcC.subarray(8)]);
    assert.equal(track.edit, 512);
    assert.deepEqual(track.samples.map(s => s.dts), Array.from({ length: 12 }, (_, i) => 512 + i * 512));
    assert.deepEqual(track.samples.slice(0, 4).map(s => s.cts - s.dts), [0, 1536, 0, -512]);
    assert.deepEqual(track.samples.map(s => s.key), [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11].map(i => i % 6 === 0));
    near(d.duration, 0.4);
  }
  const [audio] = await load(audioFile());
  assert.deepEqual([audio.codec, audio.channels, audio.sampleRate, ...audio.description], ['mp4a.40.2', 2, 44100, ...asc]);
  assert.deepEqual([audio.samples.length, audio.samples[17].dts, audio.edit, audio.samples.every(s => s.key)], [18, 17408, 1024, true]);
});

test('only headers are read', async () => {
  const file = concat([videoFile(), box('mdat', zeros(3e6)), videoFragment(3, 6656)]);
  let bytes = 0;
  const d = await demux({ size: file.length, read: async (a, b) => { bytes += b - a; return file.subarray(a, b); } });
  assert.equal(d.tracks[0].samples.length, 18);
  assert.ok(bytes < 40000, `${bytes} bytes read`);
});

test('mux writes one ordinary MP4 and loses nothing', async () => {
  const tracks = await load(videoFile(), audioFile());
  const result = mux({ tracks });
  const file = await write(result);
  assert.equal(file.length, result.size);
  assert.deepEqual(names(file), ['ftyp', 'moov', 'mdat']);
  assert.equal(result.parts.filter(p => p.source).length, 4);    // two fragments each: neighbours are one part
  assert.deepEqual(names(inner(file, 'moov')), ['mvhd', 'trak', 'trak']);
  const again = await demux(bytesSource(file));
  assert.equal(again.fragmented, false);
  near(again.duration, result.duration);
  await sameMedia(tracks[0], again.tracks[0]);
  await sameMedia(tracks[1], again.tracks[1]);
  assert.deepEqual(again.tracks.map(t => [t.id, t.codec]), [[1, 'avc1.64001f'], [2, 'mp4a.40.2']]);
  assert.deepEqual(names(inner(file, 'moov/trak/mdia/minf/stbl')), ['stsd', 'stts', 'ctts', 'stss', 'stsc', 'stsz', 'stco']);
  assert.equal(inner(file, 'moov/trak/mdia/minf/stbl/ctts')[0], 0);    // version 0, no negative number in it
  assert.ok(new DataView(inner(file, 'moov/trak/mdia/minf/stbl/ctts').slice(8).buffer).getInt32(4) >= 0);
  // A second pass changes nothing any more.
  const third = await demux(bytesSource(await write(mux({ tracks: again.tracks }))));
  assert.deepEqual(third.tracks.map(({ source, ...t }) => t), again.tracks.map(({ source, ...t }) => t));
});

test('one track without reordering needs neither ctts nor stss', async () => {
  const [audio] = await load(audioFile());
  const file = await write(mux({ tracks: [audio] }));
  assert.equal(Buffer.from(file.subarray(8, 12)).toString(), 'M4A ');
  // The roll group and the edit list keep QuickTime from cutting 2112 samples off the start.
  assert.deepEqual(names(inner(file, 'moov/trak/mdia/minf/stbl')), ['stsd', 'stts', 'stsc', 'stsz', 'stco', 'sgpd', 'sbgp']);
  assert.deepEqual([...inner(file, 'moov/trak/edts/elst')].slice(12, 16), [0, 0, 4, 0]);
});

test('a late clock: both tracks move by the same amount', async () => {
  const tracks = await load(videoFile(15360 * 100), audioFile(44100 * 100 - 2048));
  const again = (await demux(bytesSource(await write(mux({ tracks }))))).tracks;
  const start = 100 - 3072 / 44100;    // the sound is first
  await sameMedia(tracks[1], again[1], start);
  // The picture is held from the start; every later one keeps its place.
  near(Math.min(...again[0].samples.map(s => seconds(again[0], s))), 0);
  for (const i of [1, 3, 11]) near(seconds(again[0], again[0].samples[i]), seconds(tracks[0], tracks[0].samples[i]) - start);
  assert.equal(new Set(again[0].samples.map(s => s.dts)).size, 12);
});

test('a cut starts at a key frame, hides the lead-in and keeps the sound in step', async () => {
  const tracks = await load(videoFile(), audioFile());
  // Pictures are 1/30 s apart, the key frames at 0 and 0.2 s.
  const shown = 8 / 30;
  const result = mux({ tracks, start: shown + 0.01, end: 0.35 });
  const { tracks: [video, audio], duration } = await demux(bytesSource(await write(result)));
  near(duration, 0.35 - shown);
  assert.equal(video.samples[0].key, true);
  assert.equal(video.samples[0].cts, video.edit - 2 * 512);    // two hidden pictures before the first visible one
  near(audio.samples[0].cts - audio.edit, -(shown * 44100 + 1024) % 1024 - 2048, 1);
  const wanted = tracks[1].samples.findIndex(s => s.cts - 1024 + 1024 > shown * 44100);
  assert.deepEqual(await audio.source.read(audio.samples[2].offset, audio.samples[2].offset + 10),
    await tracks[1].source.read(tracks[1].samples[wanted].offset, tracks[1].samples[wanted].offset + 10));
  // A part of a longer video keeps the times of the whole one with origin 0.
  const part = await load(videoFile(15360 * 100), audioFile(44100 * 100));
  const cut = mux({ tracks: part, start: 100 + shown, end: 100.35, origin: 0 });
  near(cut.duration, 0.35 - shown);
  assert.throws(() => mux({ tracks, start: 5 }), /nothing between/i);
  assert.throws(() => mux({ tracks: [] }), /nothing to write/i);
});

function progressive({ co64 = false, edits, matrix, language } = {}) {
  // Chunks of 2, 2 and 1 samples with holes between them; the third sample is a key frame.
  const sizes = [5, 6, 7, 8, 9], data = Uint8Array.from({ length: 60 }, (_, i) => i);
  const at = [16, 30, 50];
  const table = [fullBox('stts', 0, 0, u32([2, 3, 100, 2, 200])), fullBox('ctts', 1, 0, u32([2, 4, -50, 1, 25])), fullBox('stss', 0, 0, u32([2, 1, 3])),
    fullBox('stsc', 0, 0, u32([2, 1, 2, 1, 3, 1, 1])), fullBox('stsz', 0, 0, u32([0, 5, ...sizes])),
    co64 ? fullBox('co64', 0, 0, u32([3, ...at.flatMap(a => [0, a])])) : fullBox('stco', 0, 0, u32([3, ...at]))];
  const wide = concat([u32([1]), latin('mdat'), u32([0, 16 + data.length]), data]);    // 64-bit size
  return concat([wide, box('moov', mvhd, trak({ id: 7, video: true, entry: visual('avc1', avcC), timescale: 1000, tables: table, edits, matrix, language }))]);
}

test('progressive: moov at the end, 64-bit mdat, chunk map, ctts version 1', async () => {
  for (const co64 of [false, true]) {
    const { tracks: [track], fragmented, duration } = await demux(bytesSource(progressive({ co64 })));
    assert.equal(fragmented, false);
    assert.deepEqual(track.samples.map(s => [s.offset, s.size, s.dts, s.cts, s.dur, s.key]), [
      [16, 5, 0, -50, 100, true], [21, 6, 100, 50, 100, false], [30, 7, 200, 150, 100, true], [37, 8, 300, 250, 200, false], [50, 9, 500, 525, 200, false]]);
    near(duration, 0.775);
    const again = await demux(bytesSource(await write(mux({ tracks: [track] }))));
    await sameMedia({ ...track, edit: -50 }, again.tracks[0]);
  }
});

test('edit lists: a late start, hidden priming and an early end', async () => {
  const { tracks: [track] } = await demux(bytesSource(progressive({ edits: [[500, -1], [400, 50]] })));
  assert.deepEqual([track.edit, track.trim], [50 - 500, [50, 450]]);
  const short = (await demux(bytesSource(progressive({ edits: [[400, 50]] })))).tracks;
  const result = mux({ tracks: short });
  near(result.duration, 0.4);
  const again = await demux(bytesSource(await write(result)));
  near(again.duration, 0.4);
  assert.equal(again.tracks[0].samples.length, 5);    // hidden, not lost
});

test('rotation and language survive', async () => {
  const { tracks: [track] } = await demux(bytesSource(progressive({ matrix: QUARTER, language: 0x2a0e })));
  assert.deepEqual([track.rotation, track.language], [90, 'jpn']);
  const file = await write(mux({ tracks: [track] }));
  assert.deepEqual([...inner(file, 'moov/trak/tkhd').subarray(40, 76)], [...u32(QUARTER)]);
  assert.equal((await demux(bytesSource(file))).tracks[0].language, 'jpn');
});

test('hev1 becomes hvc1 only when the header has all parameter sets', async () => {
  const [base] = await load(videoFile());
  const rename = async types => {
    const file = await write(mux({ tracks: [{ ...base, entry: visual('hev1', hvcC(types), box('pasp', u32([4, 3]))) }] }));
    return (await demux(bytesSource(file))).tracks[0];
  };
  const full = await rename([32, 33, 34]);
  assert.equal(full.codec, 'hvc1.1.6.L93.90');
  assert.equal(full.description[23], 0x80 | 32);
  assert.deepEqual(full.entry.subarray(-16), box('pasp', u32([4, 3])));
  assert.equal((await rename([32, 33])).codec, 'hev1.1.6.L93.90');
});

test('codec strings', () => {
  const entry = (name, config) => mp4.describe(visual(name, config), 'video').codec;
  assert.equal(entry('av01', box('av1C', [0x81, 0x08, 0x4c, 0])), 'av01.0.08M.10');
  assert.equal(entry('vp09', fullBox('vpcC', 1, 0, [2, 41, 0xa2])), 'vp09.02.41.10');
  const flac = mp4.describe(box('fLaC', zeros(7), [1], zeros(8), u16(2, 24, 0, 0, 0, 0),
    fullBox('dfLa', 0, 0, [0x80, 0, 0, 34], zeros(10), [0x17, 0x70, 0x03, 0x70], zeros(20))), 'audio');
  assert.deepEqual([flac.codec, flac.sampleRate, flac.channels, Buffer.from(flac.description.subarray(0, 4)).toString()], ['flac', 96000, 2, 'fLaC']);
  assert.throws(() => mp4.describe(visual('encv'), 'video'), /encrypted/);
});

test('tags and cover', async () => {
  const [audio] = await load(audioFile());
  const jpeg = Uint8Array.from([0xff, 0xd8, 0xff, 1, 2, 3]);
  const file = await write(mux({ tracks: [audio], meta: { title: '标题', artist: 'A', comment: 'https://b23.tv/x', date: '2026', cover: { bytes: jpeg, mime: 'image/jpeg' } } }));
  const list = inner(file, 'moov/udta/meta/ilst');
  assert.deepEqual(names(list), ['\xa9nam', '\xa9ART', '\xa9day', '\xa9cmt', 'covr']);
  assert.equal(Buffer.from(inner(list, '\xa9nam/data').subarray(8)).toString(), '标题');
  assert.deepEqual([...inner(list, 'covr/data')], [0, 0, 0, 13, 0, 0, 0, 0, ...jpeg]);
  const webp = await write(mux({ tracks: [audio], meta: { title: 't', cover: { bytes: latin('RIFFxxxxWEBP') } } }));
  assert.deepEqual(names(inner(webp, 'moov/udta/meta/ilst')), ['\xa9nam']);
});

test('more than 4 GB: 64-bit offsets, and nothing is read', async () => {
  const [base] = await load(videoFile());
  const source = { size: 6e9, read: () => assert.fail('mux must not read') };
  const samples = Array.from({ length: 100 }, (_, i) => ({ offset: i * 5e7, size: 5e7, dts: i * 512, cts: i * 512, dur: 512, key: true }));
  const result = mux({ tracks: [{ ...base, edit: 0, trim: null, samples, source }] });
  assert.deepEqual(result.parts.slice(1).map(p => [p.start, p.end]), [[0, 5e9]]);
  const head = result.parts[0];
  assert.equal(result.size, head.length + 5e9);
  const { tracks: [again] } = await demux({ size: result.size, read: async (a, b) => head.slice(a, b) });
  assert.equal(again.samples[99].offset, head.length + 99 * 5e7);
});

test('toBlob joins slices of the sources', async () => {
  const sources = [videoFile(), audioFile()].map(f => mp4.blobSource(new Blob([f])));
  const tracks = (await Promise.all(sources.map(demux))).flatMap(d => d.tracks);
  const result = mux({ tracks });
  const blob = mp4.toBlob(result, 'video/mp4');
  assert.deepEqual([blob.size, blob.type], [result.size, 'video/mp4']);
  assert.deepEqual(new Uint8Array(await blob.arrayBuffer()), await write(result));
});

test('pack joins the small pieces of an interleaved file', async () => {
  // Picture, sound, picture, sound … one sample each, as progressive files have them.
  const tracks = await load(videoFile(), audioFile());
  const pieces = [];
  let at = 0;
  const mixed = tracks.map(t => ({ ...t, samples: [] }));
  for (let i = 0; i < 18; i++) {
    for (const [n, t] of tracks.entries()) {
      if (!t.samples[i]) continue;
      const { offset, size } = t.samples[i];
      pieces.push(await t.source.read(offset, offset + size));
      mixed[n].samples.push({ ...t.samples[i], offset: at });
      at += size;
    }
  }
  const source = mp4.blobSource(new Blob(pieces));
  const result = mux({ tracks: mixed.map(t => ({ ...t, source })) });
  assert.ok(result.parts.length > 20);
  const blob = await mp4.pack(result, 'video/mp4');
  assert.deepEqual([blob.size, blob.type], [result.size, 'video/mp4']);
  assert.deepEqual(new Uint8Array(await blob.arrayBuffer()), await write(result));
});

test('broken input is named', async () => {
  await assert.rejects(demux(bytesSource(latin('G'.repeat(400)))), /no moov/);
  await assert.rejects(demux(bytesSource(videoFile().subarray(0, -100))), /cut short/);
  const other = init([trak({ id: 1, video: true, entry: visual('hvc1', hvcC([32, 33, 34])), timescale: 15360 })], [[1, 1, 0, 0, 0]]);
  await assert.rejects(demux(bytesSource(concat([videoFile(), other]))), /changes its format/);
  assert.equal((await demux(bytesSource(concat([videoFile(), videoFile(0)])))).tracks[0].samples.length, 24);
});

test('a clock that starts again goes on where it stopped', async () => {
  const { tracks: [track] } = await demux(bytesSource(concat([videoFile(15360 * 50), videoFragment(3, 0)])));
  assert.equal(track.samples[12].dts, track.samples[11].dts + 512);
});
