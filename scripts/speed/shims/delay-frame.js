/* Speed variant `delay-frame=MS` (causal check 1: does B站's hydration follow the first video frame?).
 * MAIN world, document_start, first content script on video pages. Each MediaSource is held on its own: its first
 * SourceBuffer.appendBuffer starts a hold of MS ms, every append to its buffers during the hold is queued per
 * SourceBuffer and replayed in order once it ends (each after the previous `updateend`), and later appends pass
 * straight through. Per MediaSource, because on real pages B站's core creates a MediaSource and appends its init
 * segments ~0.5 s before our kernel attaches its own: a page-wide hold would start (and end) on B站's append and
 * barely delay the kernel's, which produces the frame. Callers see their `updateend` late, as on a slow first byte;
 * `updating` stays false while queued, so a caller that appends again just joins the queue.
 * globalThis.__spdDelayFrame.holds lists each hold: owner (`ext` when the MediaSource was created from an extension
 * script, i.e. our kernel; `page` for B站's), heldAt, releaseAt and the number of appends held. run.py records it; a
 * causal run in which the kernel's hold never happened, or the first frame did not move, is not judged.
 * Test build only; never shipped. */
(() => {
  const HOLD = Number(globalThis.__SPD_DELAY_FRAME_MS__) || 500;
  const SB = window.SourceBuffer, MS = window.MediaSource;
  if (!SB || !MS || SB.prototype.appendBuffer.__spdDelay) return;
  const orig = SB.prototype.appendBuffer, origAdd = MS.prototype.addSourceBuffer;
  const state = globalThis.__spdDelayFrame = {holdMs: HOLD, holds: []};
  const owner = new WeakMap(); // SourceBuffer -> its MediaSource
  const created = new WeakMap(); // MediaSource -> 'ext' | 'page'
  const hold = new WeakMap(); // MediaSource (or a SourceBuffer of unknown parent) -> its entry in state.holds
  const queues = new Map();
  // Who created the MediaSource: an extension script other than this shim on the stack means our kernel.
  const fromExt = () => (new Error().stack || '').split('\n').slice(1, 14)
    .some(l => l.includes('chrome-extension://') && !/\/speed-[\w-]+\.js/.test(l));
  const add = {addSourceBuffer(type) {
    const sb = origAdd.apply(this, arguments);
    try { owner.set(sb, this); if (!created.has(this)) created.set(this, fromExt() ? 'ext' : 'page'); } catch (e) {}
    return sb;
  }}.addSourceBuffer;
  MS.prototype.addSourceBuffer = add;
  const copy = d => (d instanceof ArrayBuffer ? d.slice(0) : ArrayBuffer.isView(d) ? d.slice() : d);
  const drain = sb => {
    const q = queues.get(sb);
    if (!q || !q.length) { queues.delete(sb); return; }
    if (sb.updating) { sb.addEventListener('updateend', () => drain(sb), {once: true}); return; }
    const data = q.shift();
    try {
      orig.call(sb, data);
      sb.addEventListener('updateend', () => drain(sb), {once: true});
    } catch (e) { queues.delete(sb); } // source buffer removed or media source closed meanwhile
  };
  const append = {appendBuffer(data) {
    const now = performance.now();
    const key = owner.get(this) || this;
    let h = hold.get(key);
    if (!h) {
      h = {owner: created.get(key) || (fromExt() ? 'ext' : 'page'), heldAt: Math.round(now), releaseAt: Math.round(now + HOLD), appends: 0};
      hold.set(key, h); if (state.holds.length < 20) state.holds.push(h);
    }
    const q = queues.get(this);
    if (now >= h.releaseAt && !q) return orig.call(this, data);
    h.appends++;
    if (q) { q.push(copy(data)); return; }
    queues.set(this, [copy(data)]);
    setTimeout(() => drain(this), Math.max(0, h.releaseAt - now));
  }}.appendBuffer;
  append.__spdDelay = true;
  SB.prototype.appendBuffer = append;
})();
