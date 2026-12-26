'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {create} = require('../src/media-gif.js');

/* A small, strict GIF reader: throws on codes a decoder could not know yet, on missing end codes and on stray bytes. */
function unpack(data, minBits, total) {
  const clear = 1 << minBits, end = clear + 1, px = new Uint8Array(total);
  const prefix = new Uint16Array(4097), suffix = new Uint8Array(4097), first = new Uint8Array(4097), length = new Uint32Array(4097);
  for (let i = 0; i < clear; i++) { suffix[i] = first[i] = i; length[i] = 1; }
  let size = minBits + 1, next = end + 1, prev = -1, acc = 0, bits = 0, n = 0, clears = 0, codes = 0;
  for (let q = 0; ;) {
    if (bits < size) {
      assert.ok(q < data.length, 'image data ends without an end code');
      acc |= data[q++] << bits; bits += 8;
      continue;
    }
    const c = acc & (1 << size) - 1;
    acc >>>= size; bits -= size;
    if (c === clear) { size = minBits + 1; next = end + 1; prev = -1; clears++; continue; }
    if (c === end) { assert.equal(q, data.length, 'bytes after the end code'); break; }
    codes++;
    if (prev >= 0 && next < 4096) {
      assert.ok(c <= next, 'code from the future');
      prefix[next] = prev; first[next] = first[prev]; length[next] = length[prev] + 1;
      suffix[next] = c === next ? first[prev] : first[c];
      next++;
      if (next === 1 << size && size < 12) size++;
    } else assert.ok(c < next, 'code from the future');
    assert.ok(n + length[c] <= total, 'too many pixels');
    for (let i = n + length[c] - 1, k = c; i >= n; i--) { px[i] = suffix[k]; k = prefix[k]; }
    n += length[c]; prev = c;
  }
  assert.equal(n, total, 'missing pixels');
  return {px, clears, codes};
}

function decode(u8) {
  const u16 = i => u8[i] | u8[i + 1] << 8;
  assert.equal(String.fromCharCode(...u8.subarray(0, 6)), 'GIF89a');
  const width = u16(6), height = u16(8), canvas = new Uint8Array(width * height * 4), frames = [];
  let p = 13, gce = null, loop = null;
  const table = flags => u8.subarray(p, p += 3 << (flags & 7) + 1);
  const blocks = () => { const list = []; while (u8[p]) { list.push(u8.subarray(p + 1, p + 1 + u8[p])); p += u8[p] + 1; } p++; return Buffer.concat(list); };
  const global = table(u8[10]);
  while (u8[p] !== 0x3B) {
    const kind = u8[p++];
    if (kind === 0x21) {
      const label = u8[p++], d = blocks();
      if (label === 0xF9) gce = {transparent: d[0] & 1 ? d[3] : -1, delay: d[1] | d[2] << 8};
      else { assert.equal(d.subarray(0, 11).toString(), 'NETSCAPE2.0'); loop = d[12] | d[13] << 8; }
      continue;
    }
    assert.equal(kind, 0x2C);
    const x = u16(p), y = u16(p + 2), w = u16(p + 4), h = u16(p + 6), flags = u8[p + 8]; p += 9;
    assert.ok(w && h && x + w <= width && y + h <= height, 'image inside the canvas');
    const colours = flags & 128 ? table(flags) : global, minBits = u8[p++], image = unpack(blocks(), minBits, w * h);
    let clear = 0;
    image.px.forEach((k, i) => {
      if (k === gce.transparent) { clear++; return; }
      const d = ((y + (i / w | 0)) * width + x + i % w) * 4;
      canvas.set(colours.subarray(k * 3, k * 3 + 3), d); canvas[d + 3] = 255;
    });
    frames.push({x, y, w, h, clear, delay: gce.delay, local: flags >> 7, colours: colours.length / 3, clears: image.clears, codes: image.codes, rgba: canvas.slice()});
  }
  assert.equal(p, u8.length - 1);
  return {width, height, loop, frames};
}

const frame = (w, h, colour) => {
  const f = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) { const c = colour(i % w, i / w | 0); f[i * 4] = c[0]; f[i * 4 + 1] = c[1]; f[i * 4 + 2] = c[2]; f[i * 4 + 3] = 255; }
  return f;
};
const encode = (w, h, list, options = {}) => {
  const gif = create({width: w, height: h, ...options});
  for (const [rgba, ms] of list) gif.add(rgba, ms);
  const file = gif.finish();
  assert.equal(gif.size, file.length);
  return decode(file);
};
const random = seed => n => { seed = Math.imul(seed, 48271) >>> 0; return (seed >>> 8) % n; };
const same = (a, b) => assert.equal(Buffer.compare(Buffer.from(a), Buffer.from(b)), 0);
/** Root mean square error, of single pixels or of the means of 8x8 blocks (what the eye sees of a dithered area). */
function error(a, b, w, h, block = 1) {
  let sum = 0, n = 0;
  for (let y = 0; y + block <= h; y += block) for (let x = 0; x + block <= w; x += block) for (let ch = 0; ch < 3; ch++) {
    let d = 0;
    for (let j = 0; j < block; j++) for (let i = 0; i < block; i++) { const o = ((y + j) * w + x + i) * 4 + ch; d += a[o] - b[o]; }
    sum += (d / (block * block)) ** 2; n++;
  }
  return Math.sqrt(sum / n);
}

test('pictures with few colours come back exactly, at any size and table width', () => {
  for (const [w, h, n] of [[1, 1, 1], [1, 7, 2], [7, 1, 3], [3, 5, 4], [17, 9, 5], [33, 31, 16], [61, 47, 100], [101, 67, 255]]) {
    const r = random(w * h + n), palette = Array.from({length: n}, (_, i) => [i, r(256), r(256)]);
    const list = [0, 1, 2].map(() => frame(w, h, () => palette[r(n)]));
    const gif = encode(w, h, list.map(f => [f, 100]));
    assert.deepEqual([gif.width, gif.height], [w, h]);
    // Identical neighbours are merged, so walk both lists by time.
    let t = 0;
    for (const f of gif.frames) { same(f.rgba, list[t / 10]); t += f.delay; }
    assert.equal(t, 30);
  }
});

test('a still picture is one frame, and near-identical colours in it stay apart', () => {
  const f = frame(40, 20, x => [100 + (x & 1), 100, 100]);
  const gif = encode(40, 20, [[f, 70], [f, 70], [f, 60]]);
  assert.equal(gif.frames.length, 1);
  assert.equal(gif.frames[0].delay, 20);
  same(gif.frames[0].rgba, f);
});

test('gradients: small error per pixel, almost none once the eye averages, and a stable pattern', () => {
  const w = 160, h = 96, sky = shift => frame(w, h, (x, y) => [60 + x / 2 + shift, 90 + y / 2 + shift, 200 - x / 3 + y / 4]);
  const a = sky(0), gif = encode(w, h, [[a, 100], [sky(1), 100], [a, 100]]);
  assert.ok(error(gif.frames[0].rgba, a, w, h) < 3.5, `pixels ${error(gif.frames[0].rgba, a, w, h)}`);
  assert.ok(error(gif.frames[0].rgba, a, w, h, 8) < 1.2, `blocks ${error(gif.frames[0].rgba, a, w, h, 8)}`);
  assert.equal(gif.frames.length, 1, 'one level of flicker is not worth a frame');
  const plain = encode(w, h, [[a, 100]], {dither: false}), few = encode(w, h, [[a, 100]], {colors: 16});
  assert.ok(error(plain.frames[0].rgba, a, w, h) < 3.5);
  assert.equal(few.frames[0].colours, 16);
  assert.ok(error(few.frames[0].rgba, a, w, h, 8) < 5);
});

test('a slow fade is followed all the way: what is skipped never adds up', () => {
  const w = 64, h = 48, at = n => frame(w, h, (x, y) => [40 + x + n, 60 + y * 2 + n, 90 + (x + y) / 2 + n]);
  const list = Array.from({length: 60}, (_, n) => [at(n), 40]), gif = encode(w, h, list);
  let t = 0;
  for (const f of gif.frames) { assert.ok(error(f.rgba, list[t / 4 | 0][0], w, h, 8) < 2.5); t += f.delay; }
  assert.equal(t, 240);
  assert.ok(error(gif.frames.at(-1).rgba, at(59), w, h, 8) < 2.5);
});

test('only the changed box is sent, unchanged pixels in it are transparent', () => {
  const w = 120, h = 80, r = random(5), noise = Array.from({length: w * h}, () => [r(256), r(256), r(256)]);
  const back = (x, y) => noise[y * w + x], spot = (x, y) => (x === 30 && y === 20) || (x === 49 && y === 33);
  const gif = encode(w, h, [[frame(w, h, back), 100], [frame(w, h, (x, y) => spot(x, y) ? back(x, y).map(v => v ^ 128) : back(x, y)), 100]]);
  const [a, b] = gif.frames;
  assert.deepEqual([b.x, b.y, b.w, b.h], [30, 20, 20, 14]);
  assert.equal(b.clear, 20 * 14 - 2);
  for (let i = 0; i < w * h; i++) if (!spot(i % w, i / w | 0)) assert.equal(b.rgba[i * 4], a.rgba[i * 4]);
});

test('a small change after a cut brings a small colour table', () => {
  const w = 64, h = 64, r = random(9), photo = (x, y) => [x * 4, y * 4, (x * y) & 255], other = (x, y) => [255 - y * 3, (x * 7) & 255, x * 2 + y];
  const cut = frame(w, h, other), moved = cut.slice();
  for (let i = 0; i < 6; i++) moved.set([r(256), 0, 255 * (i & 1)], (10 * w + 10 + i) * 4);
  const gif = encode(w, h, [[frame(w, h, photo), 100], [cut, 100], [moved, 100]]);
  assert.deepEqual(gif.frames.map(f => f.local), [0, 1, 1]);
  assert.ok(gif.frames[2].colours <= 16);
});

test('a calm scene after a noisy one gets its own palette', () => {
  const w = 160, h = 96, r = random(4), noise = frame(w, h, () => [r(256), r(256), r(256)]);
  const calm = frame(w, h, (x, y) => [20 + x / 4, 30 + y / 3, 60 + (x + y) / 5]);
  const [, f] = encode(w, h, [[noise, 100], [calm, 100]]).frames;
  assert.equal(f.local, 1);
  assert.ok(error(f.rgba, calm, w, h) < 3, `${error(f.rgba, calm, w, h)}`);
});

test('noise: the code table fills up, is cleared, and every code stays readable', () => {
  const w = 200, h = 150, r = random(3), noise = frame(w, h, () => [r(256), r(256), r(256)]);
  const [f] = encode(w, h, [[noise, 100]]).frames;
  assert.ok(f.codes > 4096 && f.clears > 1);
  assert.equal(f.clear, 0);
  const grey = frame(w, h, () => { const v = r(200); return [v, v, v]; });
  same(encode(w, h, [[grey, 100]]).frames[0].rgba, grey);
  // The table can also be full, or just about to widen, on the very last pixels.
  for (let n = 1; n < 40; n++) { const f = frame(n, 1, () => [r(3), 0, 0]); same(encode(n, 1, [[f, 50]]).frames[0].rgba, f); }
  for (let n = 4090; n < 4110; n++) { const f = frame(n, 1, () => [r(255), 0, 0]); same(encode(n, 1, [[f, 50]]).frames[0].rgba, f); }
});

test('delays are whole hundredths, never under two, and add up to the clip', () => {
  const blink = n => frame(4, 4, () => [n * 37 & 255, 0, 0]);
  for (const [fps, n] of [[10, 20], [12, 24], [15, 45], [23.976, 48], [25, 50], [30, 60], [50, 50], [60, 120], [144, 200]]) {
    const gif = encode(4, 4, Array.from({length: n}, (_, i) => [blink(i), 1000 / fps])), sum = gif.frames.reduce((t, f) => t + f.delay, 0);
    assert.ok(gif.frames.every(f => f.delay >= 2), `${fps} fps`);
    assert.equal(sum, Math.round(n * 100 / fps), `${fps} fps`);
    if (fps <= 50) assert.equal(gif.frames.length, n);
  }
  assert.equal(encode(4, 4, [[blink(1), 1]]).frames[0].delay, 2);
  const long = encode(4, 4, [[blink(1), 1000000]]).frames;
  assert.equal(long.reduce((t, f) => t + f.delay, 0), 100000);
  same(long.at(-1).rgba, blink(1));
});

test('loop count, odd buffers and wrong calls', () => {
  const f = frame(5, 3, x => [x * 9, 0, 0]);
  assert.equal(encode(5, 3, [[f, 50]]).loop, 0);
  assert.equal(encode(5, 3, [[f, 50]], {loop: 3}).loop, 3);
  assert.equal(encode(5, 3, [[f, 50]], {loop: -1}).loop, null);
  const wide = new Uint8Array(f.length + 1);
  wide.set(f, 1);
  same(encode(5, 3, [[wide.subarray(1), 50]]).frames[0].rgba, f);
  assert.throws(() => create({width: 0, height: 5}), RangeError);
  const gif = create({width: 5, height: 3});
  assert.throws(() => gif.finish(), /without frames/);
  assert.throws(() => gif.add(new Uint8Array(4), 50), RangeError);
  gif.add(f, 50);
  assert.equal(gif.finish(), gif.finish());
  assert.throws(() => gif.add(f, 50), /finished/);
});

test('Blob export seals completed frames and preserves the exact bytes, including a final hold', async () => {
  const width = 384, height = 240, pixels = new Uint32Array(width * height), rgba = new Uint8Array(pixels.buffer);
  const raw = create({width, height}), blob = create({width, height, blob: true});
  let seed = 552;
  for (let i = 0; i < 26; i++) {
    for (let p = 0; p < pixels.length; p++) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      pixels[p] = (seed >>> 25) * 0x020202 | 0xff000000;
    }
    raw.add(rgba, 80); blob.add(rgba, 80);
  }
  raw.add(rgba, 600); blob.add(rgba, 600);
  const file = blob.finish();
  assert.equal(file.type, 'image/gif');
  assert.ok(file.size > (2 << 20));
  assert.equal(file.size, blob.size);
  assert.deepEqual(new Uint8Array(await file.arrayBuffer()), raw.finish());
  assert.equal(blob.finish(), file);
});
