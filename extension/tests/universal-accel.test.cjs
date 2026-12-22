'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const read = f => fs.readFileSync(path.join(__dirname, '..', 'src', f), 'utf8');
const MIB = 1048576;
const sleep = ms => new Promise(r => setTimeout(r, ms));

// The page as universal-accel.js sees it: its own fetch and XHR are the "network" given here.
function page({href, baseURI, fetch}) {
  const opened = [];
  class XHR extends EventTarget {
    open(method, url) { opened.push(url); this.readyState = 1; }
    send() {} abort() {} setRequestHeader() {} getResponseHeader() { return null; } getAllResponseHeaders() { return ''; }
  }
  const document = Object.assign(new EventTarget(), {baseURI: baseURI || href, visibilityState: 'visible', querySelectorAll: () => []});
  const win = Object.assign(new EventTarget(), {fetch, XMLHttpRequest: XHR, ReadableStream, Response, Request, Headers, URL, URLSearchParams, AbortController, AbortSignal,
    DOMException, Event, CustomEvent, ProgressEvent: class extends Event {}, Blob, TextDecoder, TextEncoder, setTimeout, clearTimeout,
    setInterval: (f, t) => { const h = setInterval(f, t); h.unref(); return h; }, clearInterval, queueMicrotask, performance, console, document, navigator: {},
    location: {href, hostname: new URL(href).hostname, origin: new URL(href).origin}});
  const ctx = vm.createContext(win);
  vm.runInContext('globalThis.globalThis = globalThis', ctx);
  for (const f of ['universal-core', 'universal-stream-core', 'universal-goals', 'universal-readahead', 'universal-accel']) vm.runInContext(read(`${f}.js`), ctx, {filename: f});
  return Object.assign(win, {opened});
}

const byteAt = i => (i * 31 + (i >>> 8) * 7 + (i >>> 16)) & 255;
// A file server that is slow enough per connection for the accelerator to split.
function server(total, {chunk = 256 * 1024, ms = 2} = {}) {
  const s = {sent: 0, open: 0, requests: 0};
  s.fetch = async (input, init = {}) => {
    const range = /bytes=(\d+)-(\d+)?/.exec(new Headers(init.headers || {}).get('range') || '');
    const from = range ? +range[1] : 0, to = range && range[2] ? +range[2] : total - 1, signal = init.signal;
    let at = from, over = false;
    const end = () => { if (!over) { over = true; s.open -= 1; } };
    s.requests += 1; s.open += 1;
    const body = new ReadableStream({
      start(c) { if (signal) signal.addEventListener('abort', () => { end(); try { c.error(signal.reason); } catch (_) {} }, {once: true}); },
      async pull(c) {
        if (at > to) { end(); c.close(); return; }
        await sleep(ms);
        if (over) return;
        const n = Math.min(chunk, to - at + 1), out = new Uint8Array(n);
        for (let i = 0; i < n; i += 1) out[i] = byteAt(at + i);
        at += n; s.sent += n;
        c.enqueue(out);
      },
      cancel: end
    }, {highWaterMark: 0});
    const headers = {'content-type': 'video/mp4', 'content-length': String(to - from + 1), 'accept-ranges': 'bytes'};
    if (range) headers['content-range'] = `bytes ${from}-${to}/${total}`;
    return new Response(body, {status: range ? 206 : 200, headers});
  };
  return s;
}
const HREF = 'https://video.example.com/watch';

test('a page that stops reading stops the download, and the connections are given back', async () => {
  // Slow enough per connection (about 20 MiB/s) that the next request to this host asks the governor for a slot too.
  const s = server(400 * MIB, {ms: 12}), w = page({href: HREF, fetch: s.fetch});
  const reader = (await w.fetch('https://cdn.example.com/movie.mp4')).body.getReader();
  await reader.read();
  await sleep(1500);
  const held = s.sent;
  assert.ok(held <= 24 * MIB, `${(held / MIB).toFixed(1)} MiB pulled for one chunk read`);
  await sleep(400);
  assert.equal(s.sent, held, 'still downloading while nobody reads');
  // A paused download must not keep the page's next request to the same host waiting for a connection.
  const next = await Promise.race([w.fetch('https://cdn.example.com/other.mp4').then(r => r.body.getReader().read()), sleep(3000)]);
  assert.ok(next && next.value.byteLength > 0, 'the next request never got a connection');
  await reader.cancel();
  await sleep(50);
  assert.ok(s.open <= 5, `${s.open} connections left open after cancel`);
});

test('reading on after a pause gives every byte once, in order', async () => {
  const total = 40 * MIB, s = server(total, {ms: 12}), w = page({href: HREF, fetch: s.fetch});
  const reader = (await w.fetch('https://cdn.example.com/movie.mp4')).body.getReader();
  let at = 0, wrong = -1;
  for (;;) {
    const {done, value} = await reader.read();
    if (done) break;
    for (let i = 0; i < value.length; i += 997) if (wrong < 0 && value[i] !== byteAt(at + i)) wrong = at + i;
    const before = at;
    at += value.length;
    if (Math.floor(before / (12 * MIB)) !== Math.floor(at / (12 * MIB))) await sleep(1300);
  }
  assert.equal(wrong, -1);
  assert.equal(at, total);
  assert.ok(s.requests > 1, 'the transfer was never split, so this test proves nothing');
});

test('relative addresses are resolved against <base>, for fetch and for XHR', async () => {
  const seen = [];
  const net = async input => {
    const url = new URL(typeof input === 'string' ? input : input.url, 'https://app.example.com/').href;
    seen.push(url);
    return new Response(new Uint8Array(1000), {status: url === 'https://app.example.com/media/clip.mp4' ? 200 : 404, headers: {'content-type': 'video/mp4', 'content-length': '1000'}});
  };
  const w = page({href: 'https://app.example.com/courses/12/lesson', baseURI: 'https://app.example.com/', fetch: net});
  assert.equal((await w.fetch('media/clip.mp4')).status, 200);
  assert.deepEqual([...new Set(seen)], ['https://app.example.com/media/clip.mp4']);
  assert.doesNotMatch(read('universal-accel.js'), /new URL\([^)]*\), root\.location\.href/);
});
