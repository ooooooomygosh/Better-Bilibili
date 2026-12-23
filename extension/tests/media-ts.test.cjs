const test = require('node:test');
const assert = require('node:assert/strict');
const mp4 = require('../src/media-mp4.js');
const ts = require('../src/media-ts.js');
const { bytesSource, concat } = mp4;

// ---- a small TS writer ----

const CODE = [0, 0, 0, 1];
// Headers of real streams: x264 640x360 High with a 4:3 pixel shape, x265 640x360 Main.
const bytes = hex => [...Buffer.from(hex, 'hex')];
const SPS = bytes('6764001eacd940a02ff970e6a0404028000003000800000301e078b16cb0'), PPS = bytes('68ef8fcb');
const START = 9e5;

const nal = (type, seed, size) => [type, ...Array.from({ length: size }, (_, i) => 128 | ((i * 5 + seed) & 127))];    // no zeros, no start codes
const key = seed => [...CODE, 9, 0x10, ...CODE, ...SPS, ...CODE, ...PPS, ...CODE, ...nal(0x65, seed, 400)];
const delta = seed => [...CODE, 9, 0x30, 0, 0, 1, ...nal(0x41, seed, 90)];

function stamp(mark, time) {
  const t = ((time % 2 ** 33) + 2 ** 33) % 2 ** 33, high = Math.floor(t / 2 ** 30), low = t % 2 ** 30;
  return [mark << 4 | high << 1 | 1, low >> 22 & 255, (low >> 14 & 254) | 1, low >> 7 & 255, (low << 1 & 254) | 1];
}
function pes(id, pts, dts, data, sized = true) {
  const times = pts === null ? [] : dts === null ? stamp(2, pts) : [...stamp(3, pts), ...stamp(1, dts)];
  const size = sized ? data.length + 3 + times.length : 0;
  return [0, 0, 1, id, size >> 8, size & 255, 0x80, pts === null ? 0 : dts === null ? 0x80 : 0xc0, times.length, ...times, ...data];
}
function packets(pid, payload, first = true) {
  const out = [];
  for (let at = 0; at < payload.length || !out.length; at += 184) {
    const part = payload.slice(at, at + 184), stuffing = 184 - part.length;
    const field = stuffing ? [stuffing - 1, ...(stuffing > 1 ? [0, ...Array(stuffing - 2).fill(255)] : [])] : [];
    out.push(0x47, (first && !at ? 0x40 : 0) | pid >> 8, pid & 255, (stuffing ? 0x30 : 0x10), ...field, ...part);
  }
  return out;
}
const section = (id, body) => [0, id, 0xb0, body.length + 9, 0, 1, 0xc1, 0, 0, ...body, 0, 0, 0, 0];
const tables = (video = 0x1b, audio = 0x0f, pids = [256, 257]) => [
  ...packets(0, section(0, [0, 1, 0xf0, 0x00])),
  ...packets(4096, section(2, [0xe1, 0, 0xf0, 0, ...[video, audio].flatMap((type, i) => (type ? [type, 0xe0 | pids[i] >> 8, pids[i] & 255, 0xf0, 0] : []))]))];

const adts = (seed, size = 50) => {
  const n = size + 7;
  return [0xff, 0xf1, 0x50, 0x80 | n >> 11, n >> 3 & 255, (n & 7) << 5 | 31, 0xfc, ...Array.from({ length: size }, (_, i) => (i + seed) & 127)];
};

// One second of 25 pictures (I P B B ...) and AAC packets of four frames each.
const DTS = i => i * 3600;
const PTS = i => DTS(i) + (i % 3 === 1 ? 4 : i % 3 === 2 ? 1 : 1) * 3600;
function segment(at, { audio = true, seed = 0, pids = [256, 257] } = {}) {
  const items = [];
  for (let i = 0; i < 25; i++) items.push([DTS(i), packets(pids[0], pes(0xe0, at + PTS(i), at + DTS(i), i ? delta(i + seed) : key(seed), false))]);
  for (let k = 0; audio && k < 11; k++) items.push([k * 4 * 1024 / 44100 * 90000, packets(pids[1], pes(0xc0, at + Math.round(k * 4 * 1024 / 44100 * 90000), null, [0, 1, 2, 3].flatMap(f => adts(k * 4 + f + seed))))]);
  items.sort((a, b) => a[0] - b[0]);
  return Uint8Array.from([...tables(0x1b, audio ? 0x0f : 0, pids), ...items.flatMap(i => i[1])]);
}
const load = (...files) => ts.demux(files.map(bytesSource));
const read = (track, i) => track.source.read(track.samples[i].offset, track.samples[i].offset + track.samples[i].size);
const deltas = list => [...new Set(list.slice(1).map((s, i) => s.dts - list[i].dts))];

test('pictures: length prefixes, avcC, size and pixel shape from the SPS', async () => {
  const { tracks: [video, audio], duration, start } = await load(segment(START));
  assert.deepEqual([video.type, video.codec, video.width, video.height, video.timescale, video.samples.length], ['video', 'avc1.64001e', 640, 360, 90000, 25]);
  assert.deepEqual([video.display, [...video.entry.subarray(-8)]], [[640 * 4 / 3, 360], [0, 0, 0, 4, 0, 0, 0, 3]]);
  assert.deepEqual([...video.description], [1, 0x64, 0, 0x1e, 0xff, 0xe1, 0, SPS.length, ...SPS, 1, 0, PPS.length, ...PPS, 0xfd, 0xf8, 0xf8, 0]);
  const slice = nal(0x65, 0, 400);
  assert.deepEqual([...await read(video, 0)], [0, 0, 401 >> 8, 401 & 255, ...slice]);    // delimiter and parameter sets are gone
  assert.deepEqual([...await read(video, 4)], [0, 0, 0, 91, ...nal(0x41, 4, 90)]);
  assert.deepEqual(video.samples.map(s => s.key).slice(0, 3), [true, false, false]);
  assert.deepEqual(video.samples.slice(0, 4).map(s => [s.dts - START, s.cts - s.dts, s.dur]), [[0, 3600, 3600], [3600, 14400, 3600], [7200, 3600, 3600], [10800, 3600, 3600]]);
  assert.equal(start, START / 90000);
  assert.ok(Math.abs(duration - 27 / 25) < 1e-6, String(duration));    // the last picture shown is number 26
  assert.deepEqual([audio.codec, audio.sampleRate, audio.channels, audio.timescale, audio.samples.length], ['mp4a.40.2', 44100, 2, 44100, 44]);
  assert.deepEqual([...audio.description], [0x12, 0x10]);
  assert.deepEqual([...await read(audio, 5)], adts(5).slice(7));
  assert.deepEqual(deltas(audio.samples), [1024]);    // not the 90 kHz rounding
});

test('mux takes the tracks as they are', async () => {
  const { tracks } = await load(segment(START));
  const result = mp4.mux({ tracks });
  const again = await mp4.demux(mp4.blobSource(mp4.toBlob(result)));
  assert.deepEqual(again.tracks.map(t => t.samples.length), [25, 44]);
  for (const [n, i] of [[0, 0], [0, 24], [1, 0], [1, 43]]) assert.deepEqual(await read(again.tracks[n], i), await read(tracks[n], i));
  // The first picture comes 40 ms after the sound: it is held from the start, the others keep their place.
  const at = (t, i) => (t.samples[i].cts - t.edit) / t.timescale;
  assert.equal(at(again.tracks[0], 0), 0);
  assert.equal(at(again.tracks[0], 1), PTS(1) / 90000);
  assert.equal(at(again.tracks[1], 0), 0);
});

test('segments: continuous, starting anew, after a leap, and over the 33-bit wrap', async () => {
  const second = 90000;
  for (const [name, starts] of Object.entries({
    continuous: [START, START + second, START + 2 * second], anew: [START, START, START],
    leap: [START, START + 5000 * second, START + 5001 * second], wrap: [2 ** 33 - 1.5 * second, 2 ** 33 - second / 2, second / 2]
  })) {
    const { tracks: [video, audio] } = await load(...starts.map((at, i) => segment(at, { seed: i })));
    assert.deepEqual(deltas(video.samples), [3600], name);
    assert.equal(video.samples.length, 75);
    assert.deepEqual(video.samples.flatMap((s, i) => (s.key ? [i] : [])), [0, 25, 50]);
    // Sound that belongs to a segment stays with its pictures to within one frame.
    const at = i => audio.samples[i].dts / 44100 - video.samples[0].dts / 90000;
    const last = audio.samples.length - 1;
    assert.ok(Math.abs(at(last) - (2 + 43 * 1024 / 44100)) < 1024 / 44100, `${name}: ${at(last)}`);
    assert.deepEqual(deltas(audio.samples).filter(d => d < 1000 || d > 2100), [], name);
  }
});

test('other packet ids after a break belong to the same tracks', async () => {
  const { tracks } = await load(segment(START), segment(0, { pids: [300, 301], seed: 9 }));
  assert.deepEqual(tracks.map(t => t.type), ['video', 'audio']);
  assert.equal(tracks[0].samples.length, 50);
});

test('a hole in the pictures stays a hole and moves nothing', async () => {
  const still = (i, at) => packets(256, pes(0xe0, START + at, START + at, i % 2 ? delta(i) : key(i), false));
  const file = Uint8Array.from([...tables(0x1b, 0), ...[0, 3600, 7200, 367200, 370800, 374400].flatMap((at, i) => still(i, at))]);
  const { tracks: [video] } = await load(file);
  assert.deepEqual(video.samples.map(s => s.dts - START), [0, 3600, 7200, 367200, 370800, 374400]);
});

test('junk in front, packets split over reads, a picture over two PES packets, two pictures in one', async () => {
  const junk = Uint8Array.from({ length: 1000 }, (_, i) => (i % 97 === 3 ? 0x47 : i & 63));
  const whole = segment(START, { audio: false });
  assert.equal((await load(concat([junk, whole]))).tracks[0].samples.length, 25);

  const long = key(1);
  const file = Uint8Array.from([...tables(0x1b, 0), ...packets(256, pes(0xe0, START, START, long.slice(0, 300), false)), ...packets(256, pes(0xe0, null, null, long.slice(300), false)),
    ...packets(256, pes(0xe0, START + 3600, START + 3600, [...delta(1), ...delta(2)], false)), ...packets(256, pes(0xe0, START + 10800, START + 10800, delta(3), false))]);
  const { tracks: [video] } = await load(file);
  assert.deepEqual(video.samples.map(s => [s.dts - START, s.size]), [[0, 405], [3600, 95], [7200, 95], [10800, 95]]);
  assert.deepEqual([...await read(video, 0)].slice(4), nal(0x65, 1, 400));
});

test('sound: a frame over two PES packets, a hole, an overlap', async () => {
  const frames = Array.from({ length: 12 }, (_, i) => adts(i));
  const tick = i => START + Math.round(i * 1024 / 44100 * 90000);
  const build = list => Uint8Array.from([...tables(0, 0x0f), ...list.flatMap(([at, data]) => packets(257, pes(0xc0, at, null, data)))]);
  const flat = frames.flat();
  const split = await load(build([[tick(0), flat.slice(0, 200)], [tick(4), flat.slice(200)]]));
  assert.deepEqual([split.tracks[0].samples.length, ...deltas(split.tracks[0].samples)], [12, 1024]);
  assert.deepEqual([...await read(split.tracks[0], 3)], frames[3].slice(7));
  const hole = await load(build([[tick(0), frames[0]], [tick(1), frames[1]], [tick(20), frames[2]]]));
  assert.ok(Math.abs(hole.tracks[0].samples[1].dur - 19 * 1024) <= 1);
  const overlap = await load(build([[tick(0), frames.slice(0, 6).flat()], [tick(3), frames.slice(3, 9).flat()]]));
  assert.deepEqual(deltas(overlap.tracks[0].samples), [1024]);
  assert.equal(overlap.tracks[0].samples.length, 9);
});

test('MP3 and HEVC', async () => {
  const mp3 = seed => [0xff, 0xfb, 0x90, 0x00, ...Array.from({ length: 413 }, (_, i) => (i + seed) & 127)];    // 128 kbit/s, 44100 Hz
  const sound = await load(Uint8Array.from([...tables(0, 3), ...[0, 1, 2].flatMap(i => packets(257, pes(0xc0, START + i * 2351, null, mp3(i))))]));
  assert.deepEqual([sound.tracks[0].codec, sound.tracks[0].samples.length, sound.tracks[0].samples[0].size, ...deltas(sound.tracks[0].samples)], ['mp3', 3, 417, 1152]);

  const vps = bytes('40010c01ffff01600000030090000003000003003f959809'), pps = bytes('4401c073c189');
  const sps = bytes('42010101600000030090000003000003003fa005020171f2e595992930bc05a020000003002000000303c1');
  const file = Uint8Array.from([...tables(0x24, 0), ...packets(256, pes(0xe0, START, START, [vps, sps, pps, [0x26, 1, 0xaf, 9, 9]].flatMap(n => [...CODE, ...n]), false)),
    ...packets(256, pes(0xe0, START + 3000, START + 3000, [...CODE, 0x02, 1, 0xd0, 9, 9], false))]);
  const { tracks: [video] } = await load(file);
  assert.deepEqual([video.codec, video.width, video.height, video.samples.map(s => s.key)], ['hvc1.1.6.L63.90', 640, 360, [true, false]]);
  assert.deepEqual([...video.description.subarray(22, 28)], [3, 0xa0, 0, 1, 0, vps.length]);
});

test('parameter sets that change later stay with the pictures', async () => {
  const other = [...SPS.slice(0, 8), SPS[8] ^ 1, ...SPS.slice(9)];
  const second = [...CODE, ...other, ...CODE, ...PPS, ...CODE, ...nal(0x65, 2, 60)];
  const file = Uint8Array.from([...tables(0x1b, 0), ...packets(256, pes(0xe0, START, START, key(1), false)), ...packets(256, pes(0xe0, START + 3600, START + 3600, second, false))]);
  const { tracks: [video] } = await load(file);
  assert.equal(video.mixed, true);
  assert.equal(video.samples[1].size, 4 + other.length + 4 + PPS.length + 4 + 61);
});

test('input that is not TS, or has nothing in it, is named', async () => {
  await assert.rejects(load(new Uint8Array(1000)), /Not an MPEG-TS/);
  await assert.rejects(load(Uint8Array.from([...tables(6, 6), ...tables(6, 6)])), /no H.264/);
  const locked = segment(START);
  for (let at = 0; at < locked.length; at += 188) if (locked[at + 1] & 1) locked[at + 3] |= 0x80;
  await assert.rejects(load(locked), /encrypted/);
});

test('the colours a decoder is told: what the stream says, else what <video> assumes for its size', () => {
  const colors = hex => { const sps = bytes(hex); return Object.values(ts.avcColor(Uint8Array.from([1, ...sps.slice(1, 4), 0xff, 0xe1, 0, sps.length, ...sps, 1, 0, 0]))).join(' '); };
  // x264: 640x360 unmarked, marked BT.601, with a BT.709 matrix only; 1280x720 unmarked.
  assert.equal(colors('6764001eacd940a02ff970110000030001000003003c0f162d96'), 'smpte170m bt709 smpte170m false');
  assert.equal(colors('6764001eacd940a02ff97016a04040c8000003000800000301e078b16cb0'), 'smpte170m bt709 smpte170m false');
  assert.equal(colors('6764001eacd940a02ff97016a0404028000003000800000301e078b16cb0'), 'bt709 bt709 bt709 false');
  assert.equal(colors('6764001facd9405005bb016a04040480000003008000001e078c18cb'), 'bt709 bt709 bt709 false');
  assert.equal(ts.avcColor(Uint8Array.from([1, 100, 0, 30, 0xff, 0xe0, 0])), undefined, 'headers inside the pictures');
});
