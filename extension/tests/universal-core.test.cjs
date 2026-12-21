'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
require('../src/universal-core.js');
const core = globalThis.__BTR_UNIVERSAL_CORE__;
const MIB = 1048576;
const req = (over = {}) => ({ url: 'https://cdn.example.com/v/seg1.m4s', method: 'GET', headers: {}, hasBody: false, mode: 'cors', pageHost: 'www.example.com', ...over });

test('classify: explicit long range is accelerated', () => {
  const r = core.classify(req({ url: 'https://cdn.example.com/x', headers: { Range: `bytes=0-${4 * MIB - 1}` } }));
  assert.equal(r.action, 'range');
  assert.deepEqual(r.range, { start: 0, end: 4 * MIB - 1, length: 4 * MIB });
});
test('classify: Headers instances work and short ranges are skipped', () => {
  const h = new Headers({ range: 'bytes=100-1000' });
  assert.equal(core.classify(req({ headers: h })).reason, 'short-range');
  assert.equal(core.classify(req({ headers: new Headers({ range: `bytes=5-${5 + MIB - 1}` }) })).action, 'range');
  assert.equal(core.classify(req({ headers: new Headers({ range: `bytes=5-${5 + MIB - 2}` }) })).action, 'skip');
});
test('classify: open-ended and multi ranges are left alone', () => {
  assert.equal(core.classify(req({ headers: { range: 'bytes=0-' } })).reason, 'range-form');
  assert.equal(core.classify(req({ headers: { range: 'bytes=0-9,20-29' } })).reason, 'range-form');
  assert.equal(core.classify(req({ headers: { range: 'bytes=-500' } })).reason, 'range-form');
});
test('classify: segment-looking GET is probed', () => {
  for (const name of ['a.m4s', 'a.mp4', 'a.m4v', 'a.m4a', 'a.ts', 'a.aac', 'a.webm', 'a.mkv', 'a.cmfv', 'a.cmfa', 'A.TS']) {
    assert.equal(core.classify(req({ url: `https://c.example.com/p/${name}?token=1` })).action, 'probe', name);
  }
  assert.equal(core.classify(req({ url: 'https://c.example.com/range/0-99/seg' })).action, 'probe');
});
test('classify: manifests, APIs, images and range-query URLs are not touched', () => {
  for (const url of ['https://a.com/x.m3u8', 'https://a.com/x.mpd', 'https://a.com/api/v1/list', 'https://a.com/x.json', 'https://a.com/p.jpg',
    'https://a.com/videoplayback.mp4?range=0-999', 'https://a.com/s.m4s?bytes=0-9']) {
    assert.equal(core.classify(req({ url })).action, 'skip', url);
  }
});
test('classify: method, body, scheme, mode, integrity, conditional', () => {
  assert.equal(core.classify(req({ method: 'POST' })).reason, 'method');
  assert.equal(core.classify(req({ hasBody: true })).reason, 'body');
  assert.equal(core.classify(req({ url: 'blob:https://a.com/uuid' })).reason, 'scheme');
  assert.equal(core.classify(req({ url: 'data:video/mp4;base64,AAAA' })).reason, 'scheme');
  assert.equal(core.classify(req({ mode: 'no-cors' })).reason, 'mode');
  assert.equal(core.classify(req({ hasIntegrity: true })).reason, 'integrity');
  assert.equal(core.classify(req({ headers: { 'If-None-Match': '"x"' } })).reason, 'conditional');
  assert.equal(core.classify(req({ headers: { 'if-range': 'x', range: `bytes=0-${2 * MIB}` } })).reason, 'conditional');
});
test('classify: Bilibili pages and hosts are never touched', () => {
  assert.equal(core.classify(req({ pageHost: 'www.bilibili.com' })).reason, 'bilibili');
  assert.equal(core.classify(req({ pageHost: 'player.bilibili.com' })).reason, 'bilibili');
  assert.equal(core.classify(req({ url: 'https://upos-sz.bilivideo.com/a.m4s' })).reason, 'bilibili');
  assert.equal(core.classify(req({ pageHost: 'notbilibili.com.evil.org' })).action, 'probe');
});

test('planPieces: covers the range exactly, evenly, within bounds', () => {
  for (const [len, threads] of [[MIB, 6], [3 * MIB, 4], [20 * MIB, 6], [100 * MIB, 8], [MIB + 1, 16], [700000, 4]]) {
    const start = 12345, pieces = core.planPieces(start, start + len - 1, threads);
    assert.equal(pieces[0].start, start);
    assert.equal(pieces.at(-1).end, start + len - 1);
    let sum = 0;
    pieces.forEach((p, i) => { sum += p.length; assert.equal(p.index, i); assert.equal(p.length, p.end - p.start + 1); if (i) assert.equal(p.start, pieces[i - 1].end + 1); });
    assert.equal(sum, len);
    const sizes = pieces.map(p => p.length);
    assert.ok(Math.max(...sizes) - Math.min(...sizes) <= 1);
    if (pieces.length > 1) assert.ok(Math.min(...sizes) >= 512 * 1024 - 1);
    assert.ok(Math.max(...sizes) <= 8 * MIB + 1 || pieces.length === 1);
  }
  assert.equal(core.planPieces(0, 20 * MIB - 1, 6).length, 6);
  assert.equal(core.planPieces(0, 100 * MIB - 1, 6).length, 13);
  assert.equal(core.planPieces(0, 3 * MIB - 1, 1).length, 1);
  assert.deepEqual(core.planPieces(5, 4, 4), []);
});

test('validatePiece', () => {
  const piece = { start: 100, end: 199, length: 100 };
  const h = o => new Headers(o);
  assert.equal(core.validatePiece(piece, 206, h({ 'content-range': 'bytes 100-199/1000', 'content-length': '100' })).total, 1000);
  assert.equal(core.validatePiece(piece, 200, h({})).reason, 'status-200');
  assert.equal(core.validatePiece(piece, 206, h({ 'content-range': 'bytes 100-198/1000' })).reason, 'content-range');
  assert.equal(core.validatePiece(piece, 206, h({ 'content-range': 'bytes 0-99/1000' })).reason, 'content-range');
  assert.equal(core.validatePiece(piece, 206, h({ 'content-length': '99' })).reason, 'content-length');
  assert.equal(core.validatePiece(piece, 206, h({ 'content-encoding': 'gzip' })).reason, 'encoded');
  assert.deepEqual(core.validatePiece(piece, 206, h({})), { ok: true, total: null });
  assert.equal(core.validatePiece(piece, 503, h({})).reason, 'status-503');
});

test('probeOutcome', () => {
  const h = o => new Headers(o);
  assert.deepEqual(core.probeOutcome(MIB, 200, h({})), { kind: 'whole' });
  assert.deepEqual(core.probeOutcome(MIB, 206, h({ 'content-range': `bytes 0-${MIB - 1}/${5 * MIB}` })), { kind: 'partial', total: 5 * MIB, head: MIB });
  assert.deepEqual(core.probeOutcome(MIB, 206, h({ 'content-range': 'bytes 0-299/300' })), { kind: 'partial', total: 300, head: 300 });
  assert.equal(core.probeOutcome(MIB, 206, h({})).kind, 'fail');
  assert.equal(core.probeOutcome(MIB, 206, h({ 'content-range': 'bytes 0-99/*' })).kind, 'fail');
  assert.equal(core.probeOutcome(MIB, 206, h({ 'content-range': 'bytes 0-99/5000000' })).reason, 'probe-length');
  assert.equal(core.probeOutcome(MIB, 416, h({})).kind, 'fail');
  assert.equal(core.probeOutcome(MIB, 403, h({})).kind, 'fail');
});

test('synthesizeHeaders', () => {
  const src = [['Content-Type', 'video/mp4'], ['Content-Range', 'bytes 0-9/99'], ['Content-Length', '10'], ['Content-Encoding', 'identity'], ['X-A', '1']];
  const part = Object.fromEntries(core.synthesizeHeaders(src, { status: 206, start: 100, end: 299, total: 1000 }).map(([k, v]) => [k.toLowerCase(), v]));
  assert.equal(part['content-range'], 'bytes 100-299/1000');
  assert.equal(part['content-length'], '200');
  assert.equal(part['content-type'], 'video/mp4');
  assert.equal(part['x-a'], '1');
  assert.equal(part['accept-ranges'], 'bytes');
  assert.equal(part['content-encoding'], undefined);
  const full = Object.fromEntries(core.synthesizeHeaders(src, { status: 200, start: 0, end: 999, total: 1000 }).map(([k, v]) => [k.toLowerCase(), v]));
  assert.equal(full['content-range'], undefined);
  assert.equal(full['content-length'], '1000');
  const unknown = Object.fromEntries(core.synthesizeHeaders([], { status: 206, start: 0, end: 9, total: null }).map(([k, v]) => [k.toLowerCase(), v]));
  assert.equal(unknown['content-range'], 'bytes 0-9/*');
});

test('governor: per-host and global caps, FIFO, release, abort', async () => {
  const g = core.createGovernor({ perHost: 2, global: 3, adaptive: false });
  const a1 = await g.acquire('a'), a2 = await g.acquire('a');
  let third = false;
  const a3 = g.acquire('a').then(r => { third = true; return r; });
  const b1 = await g.acquire('b');
  await new Promise(r => setImmediate(r));
  assert.equal(third, false);
  assert.equal(g.running, 3);
  a1();
  const rel3 = await a3;
  assert.equal(third, true);
  a1(); // double release is harmless
  assert.equal(g.running, 3);
  const ctl = new AbortController();
  const waiting = g.acquire('b', ctl.signal);
  ctl.abort(new Error('x'));
  await assert.rejects(waiting, /x/);
  a2(); rel3(); b1();
  assert.equal(g.running, 0);
});

test('governor: adapts, backs off, disables a failing host', () => {
  let now = 0;
  const g = core.createGovernor({ perHost: 6, now: () => now });
  assert.equal(g.limit('h'), 4);
  for (let i = 0; i < 16; i++) g.success('h');
  assert.equal(g.limit('h'), 6);
  g.failure('h'); assert.equal(g.limit('h'), 3);
  g.failure('h'); g.failure('h');
  assert.equal(g.allowed('h'), false);
  now = 61000;
  assert.equal(g.allowed('h'), true);
  g.disable('x', 1000); assert.equal(g.allowed('x'), false); now += 1001; assert.equal(g.allowed('x'), true);
  const fixed = core.createGovernor(core.governorSettings(16));
  assert.equal(fixed.limit('h'), 16);
  assert.deepEqual(core.governorSettings(7), core.governorSettings(0));
});

test('sites: origins, ports, Bilibili excluded', () => {
  assert.equal(core.siteOrigin('https://Example.com/watch?v=1'), 'https://example.com');
  assert.equal(core.siteOrigin('http://127.0.0.1:8123/page'), 'http://127.0.0.1:8123');
  assert.equal(core.siteOrigin('http://example.com'), '');
  assert.equal(core.siteOrigin('https://www.bilibili.com/video/BV1'), '');
  assert.equal(core.siteOrigin('chrome://extensions'), '');
  assert.equal(core.siteOrigin('file:///a.mp4'), '');
  assert.equal(core.sitePattern('http://127.0.0.1:8123'), 'http://127.0.0.1/*');
  assert.equal(core.sitePattern('https://a.example.com'), 'https://a.example.com/*');
  assert.deepEqual(core.normalizeSites(['https://a.com', 'https://A.com/x', 'junk://', 'https://bilibili.com', 5]), ['https://a.com']);
});

test('stats: parallelism is piece time over wall time', () => {
  const s = core.createStats();
  s.done(1000, 400, 100); s.done(1000, 200, 100); s.fallback();
  assert.deepEqual(s.snapshot(), { requests: 2, bytes: 2000, fallbacks: 1, parallel: 3 });
});
