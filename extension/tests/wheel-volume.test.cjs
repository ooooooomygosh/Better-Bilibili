const test = require('node:test');
const assert = require('node:assert/strict');
const {createState, pixels, handUp, PX_PER_STEP, STEP} = require('../src/wheel-volume.js');

const W = (o = {}) => ({deltaX: 0, deltaY: 0, deltaMode: 0, now: 0, ...o});

test('up is louder and down is quieter, in whole percent steps of 2 per 40 px', () => {
  const s = createState();
  assert.deepEqual(s.feed(W({deltaY: -40}), {volume: .5, muted: false}), {volume: .52, muted: false, changed: true});
  assert.deepEqual(createState().feed(W({deltaY: 40}), {volume: .5, muted: false}), {volume: .48, muted: false, changed: true});
  assert.equal(PX_PER_STEP, 40); assert.equal(STEP, .02);
});

test('a trackpad glide sums small deltas; the remainder carries to the next wheel', () => {
  const s = createState(); let v = .5, steps = 0;
  for (let i = 0; i < 25; i++) { // 25 x 4 px = 100 px = two steps and 20 px over
    const out = s.feed(W({deltaY: -4, now: i * 8}), {volume: v, muted: false});
    assert.ok(out); if (out.changed) { steps++; v = out.volume; }
  }
  assert.equal(steps, 2); assert.equal(v, .54);
  const next = s.feed(W({deltaY: -20, now: 25 * 8}), {volume: v, muted: false});
  assert.equal(next.changed, true); assert.equal(next.volume, .56); // 20 + 20 carried
});

test('a mouse notch (100 px) is a 4% step and the count restarts after a pause or a turn', () => {
  const s = createState();
  assert.equal(s.feed(W({deltaY: -100}), {volume: .5, muted: false}).volume, .54);
  // 30 px, a long pause, 30 px: the pause forgets the first
  const t = createState();
  assert.equal(t.feed(W({deltaY: -30, now: 0}), {volume: .5, muted: false}).changed, false);
  assert.equal(t.feed(W({deltaY: -30, now: 1000}), {volume: .5, muted: false}).changed, false);
  // 30 px up, then 30 px down at once: the direction change drops the remainder
  const u = createState();
  u.feed(W({deltaY: -30, now: 0}), {volume: .5, muted: false});
  assert.equal(u.feed(W({deltaY: 30, now: 10}), {volume: .5, muted: false}).changed, false);
});

test('not ours: pinch, modifiers, horizontal swipes, no travel', () => {
  const p = {volume: .5, muted: false};
  for (const w of [{ctrlKey: true, deltaY: -100}, {metaKey: true, deltaY: -100}, {altKey: true, deltaY: -100}, {shiftKey: true, deltaY: -100},
    {deltaX: 90, deltaY: -30}, {deltaX: -90, deltaY: 30}, {deltaY: 0}]) assert.equal(createState().feed(W(w), p), null, JSON.stringify(w));
  // vertical-dominant with a little sideways drift is still ours
  assert.equal(createState().feed(W({deltaX: 10, deltaY: -60}), p).changed, true);
});

test('natural scrolling flips deltaY: the hand moving up is louder either way', () => {
  assert.equal(handUp(-5, false), true); assert.equal(handUp(5, false), false);
  assert.equal(handUp(5, true), true); assert.equal(handUp(-5, true), false);
  assert.equal(createState().feed(W({deltaY: 80, inverted: true}), {volume: .5, muted: false}).volume, .54);
  assert.equal(createState().feed(W({deltaY: 80, inverted: false}), {volume: .5, muted: false}).volume, .46);
});

test('clamped to 0..1, lines and pages are pixels, one event never jumps more than 240 px', () => {
  assert.equal(createState().feed(W({deltaY: -2000}), {volume: .97, muted: false}).volume, 1);
  assert.equal(createState().feed(W({deltaY: 2000}), {volume: .03, muted: false}).volume, 0);
  assert.equal(pixels(3, 1, 800), 48); assert.equal(pixels(1, 2, 700), 240); assert.equal(pixels(-5000, 0), -240);
  assert.equal(createState().feed(W({deltaY: -5000}), {volume: .1, muted: false}).volume, .22); // 240 px = 6 steps
});

test('muted: up unmutes and raises, down leaves it muted (and the wheel is still taken)', () => {
  assert.deepEqual(createState().feed(W({deltaY: -40}), {volume: .3, muted: true}), {volume: .36, muted: false, changed: true}); // unmute lands on a notch, 6%
  assert.deepEqual(createState().feed(W({deltaY: 40}), {volume: .3, muted: true}), {volume: .3, muted: true, changed: false});
});

test('muted at 0: many tiny 6 px trackpad deltas up unmute once 40 px is summed, landing on 6%, then rise smoothly', () => {
  const s = createState(); let p = {volume: 0, muted: true}; const seen = [];
  for (let i = 0; i < 24; i++) {
    const out = s.feed(W({deltaY: -6, now: i * 30}), p);
    assert.ok(out);
    if (out.changed) p = {volume: out.volume, muted: out.muted};
    seen.push(p.muted ? 'm' : p.volume);
  }
  assert.deepEqual(seen.slice(0, 6), ['m', 'm', 'm', 'm', 'm', 'm']); // 36 px: not yet
  assert.equal(seen[6], .06);                                          // 42 px: unmuted, one notch
  assert.equal(p.muted, false);
  assert.ok(p.volume > .06, 'keeps rising after the unmute: ' + p.volume);
  for (let i = 7; i < seen.length; i++) if (seen[i] !== 'm') assert.ok(seen[i] >= seen[i - 1] || seen[i - 1] === 'm');
});

test('muted at 50%: small up deltas unmute and add one notch; a 100 px notch unmutes to +6 too', () => {
  const s = createState(); let p = {volume: .5, muted: true};
  for (let i = 0; i < 8; i++) { const out = s.feed(W({deltaY: -6, now: i * 30}), p); if (out.changed) p = {volume: out.volume, muted: out.muted}; }
  assert.deepEqual(p, {volume: .56, muted: false});
  assert.deepEqual(createState().feed(W({deltaY: -100}), {volume: 0, muted: true}), {volume: .06, muted: false, changed: true});
  assert.deepEqual(createState().feed(W({deltaY: -120}), {volume: .5, muted: true}), {volume: .56, muted: false, changed: true});
  // a big gesture keeps its own larger change
  assert.equal(createState().feed(W({deltaY: -240}), {volume: .2, muted: true}).volume, .32);
  // unmuted, the notch is unchanged
  assert.equal(createState().feed(W({deltaY: -100}), {volume: .5, muted: false}).volume, .54);
});
