'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const read = f => fs.readFileSync(path.join(__dirname, '..', 'src', f), 'utf8');

const SITE = 'https://www.a.com';
function worker(answer, flags = {dark: 'on'}) {
  const calls = [];
  let listener;
  const ctx = {
    chrome: {runtime: {id: 'me', onMessage: {addListener: f => { listener = f; }}}, storage: {sync: {get: async d => ({...d, universalSites: [SITE], universalSiteFlags: {[SITE]: flags}})}}},
    fetch: async (url, init) => { calls.push({url, init}); const r = await answer(url); Object.defineProperty(r, 'url', {value: r.finalUrl || url}); return r; },
    console, URL, Blob, TextDecoder, AbortSignal, btoa, Uint8Array, importScripts: f => vm.runInContext(read(f), ctx)
  };
  ctx.self = ctx;
  vm.createContext(ctx);
  vm.runInContext(read('web-background.js'), ctx, {filename: 'web-background.js'});
  const sender = {id: 'me', origin: SITE, tab: {id: 1}};
  const ask = (msg, from = sender) => new Promise(done => { if (listener(msg, from, done) === false) done('not ours'); });
  return {ask, calls, sender, get: (url, from) => ask({type: 'web-fetch-css', url}, from)};
}
const css = (text, type = 'text/css', extra = {}) => Object.assign(new Response(text, {headers: {'content-type': type}}), extra);

test('a stylesheet comes back as text, asked for without cookies or referrer', async () => {
  const w = worker(() => css('.a{color:red}', 'text/css; charset=utf-8'));
  const r = await w.get('https://cdn.b.com/a.css#x');
  assert.deepEqual({...r}, {ok: true, type: 'text/css', text: '.a{color:red}'});
  const {url, init} = w.calls[0];
  assert.deepEqual([url, init.method, init.credentials, init.referrerPolicy], ['https://cdn.b.com/a.css', 'GET', 'omit', 'no-referrer']);
  assert.ok(init.signal && !init.headers && !init.body);
});
test('the declared encoding is used, an unknown one is not fatal', async () => {
  const gbk = new Uint8Array([0x2f, 0x2a, 0xd6, 0xd0, 0x2a, 0x2f]);
  assert.equal((await worker(() => css(gbk, 'text/css; charset=GBK')).get('https://cdn.b.com/a.css')).text, '/*中*/');
  assert.equal((await worker(() => css('.a{}', 'text/css; charset=whatever')).get('https://cdn.b.com/a.css')).text, '.a{}');
});
test('an image comes back as a data: address', async () => {
  const r = await worker(() => css(new Uint8Array([137, 80, 78, 71]), 'image/png')).get('https://cdn.b.com/a.png');
  assert.deepEqual({...r}, {ok: true, type: 'image/png', text: 'data:image/png;base64,iVBORw=='});
});
test('nothing else is handed over', async () => {
  for (const type of ['text/html', 'application/json', 'text/plain', 'application/javascript', '']) assert.equal((await worker(() => css('secret', type)).get('https://cdn.b.com/a.css')).ok, false, type);
  assert.equal((await worker(() => new Response('x', {status: 404, headers: {'content-type': 'text/css'}})).get('https://cdn.b.com/a.css')).ok, false);
  assert.equal((await worker(() => { throw new TypeError('Failed to fetch'); }).get('https://cdn.b.com/a.css')).ok, false);
});
test('private, unusual and odd addresses are not even asked', async () => {
  const w = worker(() => css('.a{}'));
  for (const url of ['http://192.168.1.1/a.css', 'https://localhost/a.css', 'file:///a.css', 'data:text/css,a', 'https://b.com:8080/a.css', '']) assert.equal((await w.get(url)).ok, false, url);
  assert.equal(w.calls.length, 0);
  assert.equal((await worker(() => css('.a{}', 'text/css', {finalUrl: 'http://192.168.1.1/a.css'})).get('https://cdn.b.com/a.css')).ok, false, 'nor accepted after a redirect');
});
test('answers over the cap are dropped, whether or not they say their size', async () => {
  const MIB = 1048576;
  let sent = 0;
  const endless = () => new ReadableStream({pull(c) { sent += MIB; c.enqueue(new Uint8Array(MIB)); }});
  assert.equal((await worker(() => css(endless())).get('https://cdn.b.com/a.css')).ok, false);
  assert.ok(sent <= 6 * MIB, `stopped after ${sent / MIB} MiB`);
  assert.equal((await worker(() => new Response('x', {headers: {'content-type': 'image/png', 'content-length': String(2 * MIB)}})).get('https://cdn.b.com/a.png')).ok, false);
  assert.equal((await worker(() => css(new Uint8Array(2 * MIB).fill(32))).get('https://cdn.b.com/a.css')).ok, true);
});
test('only our own content script in a site with the dark theme on', async () => {
  const w = worker(() => css('.a{}'));
  const url = 'https://cdn.b.com/a.css', msg = {type: 'web-fetch-css', url};
  assert.equal(await w.ask(msg, {...w.sender, id: 'someone else'}), 'not ours');
  assert.equal(await w.ask(msg, {id: 'me', origin: SITE}), 'not ours', 'no tab: not a content script');
  assert.equal(await w.ask({type: 'other', url}), 'not ours');
  assert.equal((await w.get(url, {...w.sender, origin: 'https://other.com'})).ok, false);
  for (const flags of [{}, {dark: 'off'}, {dark: true}]) assert.equal((await worker(() => css('.a{}'), flags).get(url)).ok, false, JSON.stringify(flags));
  assert.equal((await worker(() => css('.a{}'), {dark: 'auto'}).get(url)).ok, true);
  assert.equal(w.calls.length, 0);
});
