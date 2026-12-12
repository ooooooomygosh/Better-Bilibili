/* Regression cases for the cross-document cover handoff. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const core = require('../src/slate-core.js');
const boot = fs.readFileSync(path.join(__dirname, '../src/slate-boot.js'), 'utf8');
const between = (start, end) => boot.slice(boot.indexOf(start), boot.indexOf(end, boot.indexOf(start)));

const tail = new Function(`${between('function tail(', 'function retime(')}; return tail;`)();
const ease = (curve, t) => {
  const [x1, y1, x2, y2] = curve.slice(13, -1).split(',').map(Number);
  const bezier = (u, p, q) => 3 * p * u + (3 * q - 6 * p) * u ** 2 + (3 * p - 3 * q + 1) * u ** 3;
  let u = t;
  for (let n = 0; n < 25; ++n) {
    const dx = (bezier(u + 1e-6, x1, x2) - bezier(u - 1e-6, x1, x2)) / 2e-6;
    u = Math.min(1, Math.max(0, u + (t - bezier(u, x1, x2)) / dx));
  }
  return bezier(u, y1, y2);
};

test('carry the exact unplayed time, position and velocity through a page swap, in either direction', () => {
  assert.equal(tail(520, 520, 'cubic-bezier(.3,.1,.1,1)', true).duration, 160, 'small geometry change after a completed flight');
  for (const curve of ['cubic-bezier(.3,.1,.1,1)', 'cubic-bezier(.9,0,.7,.9)', 'cubic-bezier(.26,.22,.34,1)', 'cubic-bezier(.66,0,.74,.78)']) {
    for (const elapsed of [0, 16.67, 92, 150, 230, 327, 420, 485.1]) {
      const {duration, easing} = tail(elapsed, 520, curve);
      assert.equal(duration + elapsed, 520);
      const start = ease(curve, elapsed / 520);
      const remaining = t => start + (1 - start) * ease(easing, t / duration);
      for (let t = 0; t < duration; t += 1000 / 120) {
        const pixelError = 3840 * Math.abs(ease(curve, (elapsed + t) / 520) - remaining(t));
        assert.ok(pixelError < .05, `${curve} at ${elapsed} + ${t}ms: ${pixelError} CSS pixels of drift`);
      }
      assert.ok(Math.abs(ease(curve, (elapsed + 1) / 520) - remaining(1)) < 1e-5, 'same velocity at the join');
    }
  }
});

test('the interrupted reverse curve follows the forward clock and limits the peak magnification rate', () => {
  const css = fs.readFileSync(path.join(__dirname, '../src/slate.css'), 'utf8');
  const curve = css.match(/--sl-m-ease-fly:(cubic-bezier\([^)]+\))/)[1];
  const inverse = boot.match(/const reversed = time => tail\([^\n]+, '(cubic-bezier\([^)]+\))'/)[1];
  const duration = Number(css.match(/--sl-m-d-fly:(\d+)ms/)[1]);
  let peak = 0;
  for (let i = 1; i <= duration; i++) {
    const v = ease(curve, i / duration);
    assert.ok(Math.abs(v + ease(inverse, 1 - i / duration) - 1) < 1e-8);
    peak = Math.max(peak, (v - ease(curve, (i - 1) / duration)) * duration);
  }
  assert.ok(peak <= 2 && peak > 1, 'the flight should not exceed twice the mean speed');
});

test('a cached press or lift keeps the visible takeoff but never changes the destination bounds', () => {
  class Matrix {
    constructor(values = {a: 1, d: 1, e: 0, f: 0}) { Object.assign(this, values); }
  }
  const measure = new Function('DOMMatrixReadOnly', `${between('function coverPose(', 'function caption(')};return coverPose;`)(Matrix);
  for (const w of [296, 616, 715.1875, 812.25]) {
    const h = w * 9 / 16, l = 48.25, t = 154;
    for (const [s, dx, dy] of [[.985, 0, 0], [.985001, 0, -.52], [1.02, 2, -4], [1, 0, 0]]) {
      const r = {width: w * s, height: h * s, left: l + dx + w * (1 - s) / 2, top: t + dy + h * (1 - s) / 2};
      const transform = s === 1 ? 'none' : {a: s, d: s, e: dx, f: dy};
      const {at, rest} = measure(r, {transform, borderTopLeftRadius: '24px', borderBottomLeftRadius: '0px'});
      assert.deepEqual([at.l, at.t, at.w, at.h, at.rt], [r.left, r.top, r.width, r.height, s * 24]);
      for (const [k, v] of Object.entries({l, t, w, h, rt: 24, rb: 0})) assert.ok(Math.abs(rest[k] - v) < .001);
    }
  }
});

test('the caption follows the returning lower edge at eight viewport sizes, including two-line titles', () => {
  const timing = new Function(`${between('function tail(', 'function retime(')};return captionTime;`)();
  const easing = 'cubic-bezier(.26,.22,.34,1)', duration = 440;
  for (const [start, end, single, wrapped] of [
    [637, 505, 554, 537], [475, 441, 504, 489], [552, 481, 542, 526], [642, 449, 511, 497],
    [696, 465, 527, 511], [726, 495, 559, 542], [908, 550, 613, 594], [978, 612, 676, 657]
  ]) {
    for (const top of [single, wrapped]) {
      const {delay, fade} = timing(start, end, top, {easing, duration});
      const at = t => start + (end - start) * ease(easing, t / duration);
      assert.ok(at(delay) <= top - 4 + .01, 'clear the text before it appears');
      assert.ok(delay >= 154 && delay + fade <= duration);
      assert.ok(delay <= 154 || at(delay - 1) > top - 4 - .01, 'avoid holding for an extra frame');
    }
  }
  const reversal = tail(335, 520, 'cubic-bezier(.66,0,.74,.78)');
  const t = timing(604, 495, 542, reversal);
  assert.ok(t.delay < 185 && 604 - 109 * ease(reversal.easing, t.delay / 185) <= 538);
  assert.equal(timing(604, 495, null, reversal), null);
  assert.equal(timing(604, 495, 542, {duration, easing: 'linear'}), null);
});

test('a pressed or hovered Retina card stays within 0.003 CSS px at a 4K landing size', () => {
  for (const w of [255.33, 296, 303.4, 616, 617.5]) {
    const from = {w, h: w * 9 / 16, l: 48, t: 154};
    const to = {left: 24, top: 88, width: 3840, height: 2160};
    const [x, y] = core.travel(from, to).frames[0].transform.split('scale(')[1].slice(0, -1).split(',').map(Number);
    assert.ok(Math.abs(to.width * x - from.w) < .003);
    assert.ok(Math.abs(to.height * y - from.h) < .003);
  }
});

test('Back uses the exact clicked card even if two visible batches contain the same video', () => {
  const anchor = (id, visible = true) => {
    const card = {querySelector: () => ({closest: () => card})};
    return {closest: () => card, isConnected: true, href: 'https://www.bilibili.com/video/' + id,
      pathname: '/video/' + id, getClientRects: () => visible ? [1] : []};
  };
  const earlier = anchor('av1'), tapped = anchor('av1');
  const doc = {querySelectorAll: () => [anchor('av11'), anchor('av1', false), earlier, tapped]};
  const cardFor = new Function('document', `${between('const VIDEO_LINK =', '// Press:')}${between('function cardFor(', '/* A Back that reloaded')}; return cardFor;`)(doc);
  assert.equal(cardFor('av1', tapped).card, tapped.closest());
  tapped.isConnected = false;
  assert.equal(cardFor('av1', tapped).card, earlier.closest());
  assert.equal(cardFor('"]'), null);
});

test('a fresh pre-render heartbeat in another tab cannot hold a local navigation', () => {
  const doc = {getElementById: () => null}, storage = {getItem: () => JSON.stringify({ready: false, t: Date.now()})};
  const preState = new Function('document', 'localStorage', `const PRE = 'btr-slate-pre:', PRE_DEAD = 700; ${between('const VIDEO_LINK =', 'const CARD =')} ${between('function preState(', '/* ---------- video page: B 站')};return preState;`)(doc, storage);
  assert.equal(preState('BV1SVkHzwEPF'), '');
  doc.getElementById = () => ({textContent: '{"prerender":[{"urls":["https://www.bilibili.com/video/BV1SVkHzwEPF/"]}]}'});
  assert.equal(preState('BV1SVkHzwEPF'), 'wait');
  assert.equal(preState('BV1XX1111111'), '');
  doc.getElementById = () => ({textContent: '{"prerender":[{"urls":["https://www.bilibili.com/video/av1234/"]}]}'});
  assert.equal(preState('av123'), '');
});

test('the end of a Back flight coincides with the first spring frame, including the 616px hero', () => {
  const doc = {head: {append() {}}, createElement: () => ({})};
  const px = name => name === '--sl-m-settle-from' ? .97 : 18;
  const flyBack = new Function('document', 'px', 'ms', `${between('function flyBack(', 'function dockBack(')}; return flyBack;`)(doc, px, () => 520);
  for (const width of [296, 616, 812.25]) {
    const height = width * 9 / 16;
    const style = flyBack({w: 1202, h: 676, l: 24, t: 88}, {left: 48, top: 154, width, height});
    const [sx, , , sy, x, y] = style.textContent.match(/to\{transform:matrix\(([^)]+)\)/)[1].split(',').map(Number);
    assert.equal(sx, .97);
    assert.equal(sy, .97);
    assert.ok(Math.abs(x + sx * width / 2 - 48 - width / 2) < .001);
    assert.ok(Math.abs(y + sy * height / 2 - 154 - height / 2) < .001);
  }
});

test('the interrupted capsule keeps its fractional position when its visual offset is halfway across the page', () => {
  const saved = {getItem: () => JSON.stringify({dock: {l: 706, t: 16}})};
  let vars;
  const dockBack = new Function('sessionStorage', 'RETURN', 'put', `${between('function dockBack(', 'function sharpen(')};return dockBack;`)(
    saved, 'return', (_, v) => { vars = v; });
  dockBack({dock: {l: 465.741, t: 16, time: 108.325}});
  assert.equal(706 + parseFloat(vars['--sl-m-dock-dx']), 465.741);
  assert.equal(parseFloat(vars['--sl-m-dock-dy']), 0);
  saved.getItem = () => JSON.stringify({vw: 1672, dock: {l: 706, t: 16}});
  const resized = new Function('sessionStorage', 'RETURN', 'put', 'innerWidth', 'dock', `${between('function dockBack(', 'function sharpen(')};return dockBack;`)(
    saved, 'return', (_, v) => { vars = v; }, 1366, () => null);
  resized({dock: {l: 24, t: 16}});
  assert.equal(553 + parseFloat(vars['--sl-m-dock-dx']), 24, 'the capsule starts on screen after a window resize');
});

test('a stationary player reuses its geometry and media node, then rechecks a resize or replacement', () => {
  let next, lookups = 0, measured = 0, cancelled = 0;
  const media = () => Object.assign(new EventTarget(), {isConnected: true, paused: true, readyState: 0, requestVideoFrameCallback: () => 5,
    cancelVideoFrameCallback: id => { assert.equal(id, 5); cancelled++; }});
  let video = media();
  const bounds = {top: 88, left: 24, y: 88, x: 24, width: 1202, height: 676};
  const wrap = {getBoundingClientRect: () => ({...bounds})};
  const deps = {
    html: {hasAttribute: n => n === 'data-btr-studio'},
    document: {querySelector: query => { if (query.includes(' video')) { lookups++; return video; } return wrap; }},
    FRAME_LIMIT: 8000, FRAME: {request: (key, job) => job.write(job.read())},
    requestAnimationFrame: fn => { next = fn; }, addEventListener: () => {}, removeEventListener: () => {},
    target: () => { measured++; return bounds; }, pageOf: v => v, videoId: () => 'BV1SVkHzwEPF',
    ms: (_, fallback) => fallback, px: () => 18, moving: () => true, s: {slateEnabled: true}, core
  };
  const land = new Function(...Object.keys(deps), `${between('function land(', '/* ---------- homepage again')};return land;`)(...Object.values(deps));
  const frame = {style: {}};
  land(frame, null, {...bounds});
  for (let i = 0; i < 120; ++i) next();
  assert.deepEqual([lookups, measured, cancelled], [1, 1, 0]);
  assert.deepEqual(frame.style, {}, 'no identity transition when the player and poster already match');
  bounds.width = 1120;
  bounds.height = 630;
  video.isConnected = false;
  video = media();
  for (let i = 0; i < 30; ++i) next();
  assert.deepEqual([lookups, measured, cancelled], [2, 2, 1]);
  assert.match(frame.style.transform, /scale\(0\./);
});

test('a reused video must present its new source before the cover hands over', () => {
  for (const fallback of [false, true]) {
    let next, now = 0, painted, gone = false;
    const video = Object.assign(new EventTarget(), {isConnected: true, readyState: 4, paused: false});
    if (!fallback) video.requestVideoFrameCallback = fn => { painted = fn; return 1; };
    const present = () => fallback ? video.dispatchEvent(new Event('playing')) : painted();
    const deps = {
      html: {hasAttribute: () => false}, document: {querySelector: () => video},
      performance: {now: () => now}, FRAME_LIMIT: 8000, requestAnimationFrame: fn => { next = fn; },
      addEventListener: () => {}, removeEventListener: () => {}, pageOf: v => v, videoId: () => 'BV1SVkHzwEPF',
      ms: (_, value) => value, px: () => 18, s: {slateEnabled: true}
    };
    const land = new Function(...Object.keys(deps), `${between('function land(', '/* ---------- homepage again')};return land;`)(...Object.values(deps));
    const colour = {animationName: 'sl-develop', currentTime: 0, playState: 'running'};
    land({getAnimations: () => fallback ? [] : [colour], remove: () => { gone = true; }}, null, {});
    next(); present();
    Object.assign(colour, {currentTime: 840, playState: 'finished'});
    video.readyState = 0;
    video.dispatchEvent(new Event('emptied'));
    now = 1020;
    const poll = () => { for (let i = 0; i < 4; ++i) next(); };
    poll();
    assert.equal(gone, false, 'do not fade into the empty video');
    video.readyState = 2;
    poll();
    assert.equal(gone, false, 'decoded is not presented');
    video.readyState = 1;
    present(); poll();
    assert.equal(gone, false, 'the callback may arrive before loadeddata');
    video.readyState = 4;
    poll();
    assert.equal(gone, true, 'a finished colour pass must not hold the cover for the eight second safety timeout');
  }
});

test('Edge composites under the poster and the detail fades within the handover budget', () => {
  const css = fs.readFileSync(path.join(__dirname, '../src/slate.css'), 'utf8');
  const alpha = Number(css.match(/@keyframes sl-pad\{from\{opacity:([\d.]+)/)[1]);
  assert.ok(alpha * 255 >= 1 && alpha * 255 < 1.5);
  for (const early of [false, true]) {
    let next, now = 0, present, timing, washed = [];
    const video = Object.assign(new EventTarget(), {
      isConnected: true, readyState: 4, paused: false, seeking: false,
      requestVideoFrameCallback: fn => { present = fn; return 1; }
    });
    const deps = {
      html: {hasAttribute: () => false}, document: {querySelector: () => video},
      performance: {now: () => now}, FRAME_LIMIT: 8000, requestAnimationFrame: fn => { next = fn; },
      addEventListener: () => {}, removeEventListener: () => {}, pageOf: v => v, videoId: () => 1,
      ms: (_, value) => value, px: () => 18, s: {slateEnabled: true}, moving: () => true,
      soften: (_, span) => { washed.push(span); return Math.round(span * .16); }
    };
    const land = new Function(...Object.keys(deps), `${between('function land(', '/* ---------- homepage again')};return land;`)(...Object.values(deps));
    const colour = {animationName: 'sl-develop', currentTime: 0, playState: 'running'};
    land({getAnimations: () => [colour], animate: (_, options) => {
      timing = options; return {finished: Promise.resolve()};
    }, remove() {}}, null, {}, {});
    next();
    const poll = () => { for (let i = 0; i < 4; ++i) next(); };
    now = early ? 250 : 910;
    present();
    colour.currentTime = 440;
    poll();
    assert.equal(timing, undefined, 'wait for the colour pass');
    now = early ? 610 : 930;
    colour.playState = 'finished';
    video.seeking = true;
    poll();
    assert.equal(timing, undefined, 'keep the cover while seeking');
    video.seeking = false;
    poll();
    const total = early ? 145 : 280;
    assert.deepEqual(washed, [total]);
    assert.equal(timing.delay + timing.duration, total);
    assert.equal(timing.delay, early ? 23 : 45);
  }
});

test('the live picture scales once and native motion survives an unsupported keyframe format', () => {
  const source = fs.readFileSync(path.join(__dirname, '../src/slate-material.js'), 'utf8');
  const fn = source.slice(source.indexOf('function scalePicture('), source.indexOf('function stageView('));
  const scalePicture = new Function(`${fn}; return scalePicture;`)();
  const pair = [{width: '960px', height: '540px', transform: 'translate(13px, 36px)'},
    {width: '1440px', height: '810px', transform: 'translate(12px, 10px)'}];
  let frames;
  const effect = {pseudoElement: '::view-transition-group(btr-wide-picture)', getKeyframes: () => pair, setKeyframes: v => { frames = v; }};
  scalePicture({...effect, pseudoElement: '::view-transition-group(root)'});
  scalePicture({...effect, getKeyframes: () => [{}, {}]});
  scalePicture({...effect, getKeyframes: () => [...pair, ...pair]});
  scalePicture({...effect, setKeyframes: () => { throw new TypeError('read only'); }});
  assert.equal(frames, undefined);
  scalePicture(effect);
  assert.deepEqual(frames, [
    {transformOrigin: '0 0', transform: 'translate(13px, 36px) scale(' + 2 / 3 + ',' + 2 / 3 + ')'},
    {transformOrigin: '0 0', transform: 'translate(12px, 10px)'}
  ]);
});

test('only the connected lead reserves a caption layer and its image stays above the title in flight', () => {
  const names = [];
  const caption = new Function('LITE', 'name', 'card', between('function caption(', 'const vtMark =') + ';caption(card);');
  const named = (card, id) => names.push([card, id]);
  const lead = {isConnected: true, closest: sel => sel === '[data-btr-hero]'};
  for (const card of [null, {...lead, isConnected: false}, {...lead, closest: () => false}]) caption(false, named, card);
  caption(true, named, lead);
  assert.deepEqual(names, []);
  caption(false, named, lead);
  assert.deepEqual(names, [[lead, 'btr-caption']]);
  const css = fs.readFileSync(path.join(__dirname, '../src/slate.css'), 'utf8');
  const [, fade, delay] = css.match(/::view-transition-new\(btr-caption\)\{animation:sl-vt-in (\d+)ms (\d+)ms/);
  const duration = Number(css.match(/--sl-m-d-fly-back:(\d+)ms/)[1]);
  assert.ok(Number(delay) > duration / 2 && Number(fade) + Number(delay) < duration);
  assert.match(css, /::view-transition-group\(btr-hero\)\{[^}]*z-index:1/);
  assert.match(css, /::view-transition-old\(btr-caption\)\{animation:sl-vt-out 96ms/);
});

test('a quick handover drops poster detail before the film reaches half strength', () => {
  const code = between('function soften(', '// Hand off when the player has painted');
  assert.doesNotMatch(code, /getImageData|toDataURL|querySelector|requestVideoFrameCallback/);
  const sources = [];
  const layer = {getContext: () => ({drawImage: v => sources.push(v)})};
  let opt;
  const poster = {complete: true, naturalWidth: 2560, before: v => assert.equal(v, layer),
    animate: (_, options) => { opt = options; }};
  const soften = new Function('document', 'LITE', 'moving', code + ';return soften;')(
    {createElement: name => { assert.equal(name, 'canvas'); return layer; }}, false, () => true);
  const delay = soften(poster, 145);
  assert.deepEqual(sources, [poster, layer]);
  assert.ok(layer.width * layer.height <= 2304);
  assert.equal(opt.fill, 'forwards');
  assert.ok(delay > 0 && opt.duration - delay >= 40, 'start revealing the film before the detail disappears');
  assert.ok(opt.duration <= 145 / 2, 'never overlap two sharp subjects in the second half');
});

test('the first frame and softening overlap without reading pixels or sampling video', () => {
  const code = between('function soften(', '// Hand off when the player has painted');
  const events = [];
  const wash = {getContext: () => ({drawImage: source => { events.push(source); }}), remove() { events.push('removed'); }};
  const doc = {createElement: type => { assert.equal(type, 'canvas'); return wash; }};
  const cover = {complete: true, naturalWidth: 1600, before(element) { assert.equal(element, wash); },
    animate(keys, timing) { assert.deepEqual(keys, [{opacity: 1}, {opacity: 0}]); events.push(timing.duration); }};
  const soften = new Function('document', 'LITE', 'moving', 'img', code + ';return soften(img, 280);');
  for (const [lite, motion, image] of [[true, true, cover], [false, false, cover], [false, true, {...cover, complete: false}]]) {
    assert.equal(soften(doc, lite, () => motion, image), 0);
    assert.deepEqual(events, []);
  }
  const delay = soften(doc, false, () => true, cover);
  assert.deepEqual(events.slice(0, 2), [cover, wash]);
  const fall = events[2];
  assert.ok(delay > 0 && delay < 55 && fall > 120 && fall < 150);
  assert.ok(fall - delay > 80, 'at least 80ms of overlap, no pause on a fully defocused poster');
  assert.ok(wash.width * wash.height <= 64 * 36);
  wash.getContext = () => null;
  assert.equal(soften(doc, false, () => true, cover), 0, 'a missing canvas still leaves a normal dissolve');
  wash.getContext = () => ({drawImage() { throw new Error('undecodable'); }});
  assert.equal(soften(doc, false, () => true, cover), 0);
  assert.equal(events.at(-1), 'removed');
});

test('Forward handles the page-world ready rejection only for a trusted Slate navigation', () => {
  const text = fs.readFileSync(path.join(__dirname, '../src/slate-bfcache.js'), 'utf8');
  const source = text.slice(text.indexOf('function onSwap('), text.indexOf('const home = isHome(root.location'));
  const listeners = new Map();
  let on = false, observed = 0;
  const root = {document: {getElementById: name => on && name === 'btr-slate-vt'},
    addEventListener: (name, fn, capture) => { assert.equal(capture, true); listeners.set(name, fn); }};
  root.top = root;
  new Function('root', source)(root);
  assert.deepEqual([...listeners.keys()], ['pageswap', 'pagereveal']);
  const viewTransition = {ready: {catch: fn => { observed++; fn(new Error('skipped')); }}};
  for (const fn of listeners.values()) {
    on = false;
    fn({isTrusted: true, viewTransition});
    on = true;
    fn({isTrusted: true});
    fn({isTrusted: false, viewTransition});
    const n = observed;
    fn({isTrusted: true, viewTransition});
    assert.equal(observed, n + 1);
  }
  assert.equal(observed, 2);
});
