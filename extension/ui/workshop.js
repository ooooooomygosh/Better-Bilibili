/* 保存: the offscreen page where files are made, so a save goes on after its tab has moved on and never makes a page
 * stutter. src/save-background.js opens it with a job, hears `workshop-*` messages back, writes the file, and closes the
 * page when nothing is left to do. Two jobs run at a time; more wait their turn. */
(function () {
  'use strict';
  const work = globalThis.__BTR_SAVE_WORK__, AT_ONCE = 2, FRAMES_WITHIN = 30000;
  const jobs = new Map(), queue = [];
  let running = 0;
  const tell = message => chrome.runtime.sendMessage(message).catch(() => {});

  function next() {
    while (running < AT_ONCE && queue.length) {
      const j = jobs.get(queue.shift());
      if (j) { running++; make(j).finally(() => { running--; next(); }); }
    }
  }
  async function make(j) {
    let at = 0, phase = '';
    const report = p => {
      const now = Date.now();
      if (p.phase === phase && now - at < 200 && p.done < 1) return;
      at = now; phase = p.phase;
      tell({type: 'workshop-progress', id: j.id, ...p});
    };
    try {
      const blob = await work.run(j.job, {signal: j.stop.signal, report, frames: j.frames});
      if (j.stop.signal.aborted || jobs.get(j.id) !== j) return;
      j.frames = null;
      j.url = URL.createObjectURL(blob);
      tell({type: 'workshop-done', id: j.id, url: j.url, size: blob.size});
    } catch (e) {
      if (!j.stop.signal.aborted) console.warn('BiliThrottle: save', e);
      tell({type: 'workshop-failed', id: j.id, error: j.stop.signal.aborted ? '' : work.explain(e)});
      drop(j.id);
    }
  }
  function drop(id) {
    const j = jobs.get(id);
    if (!j) return;
    j.stop.abort(); jobs.delete(id); clearTimeout(j.timer);
    if (j.frames) j.frames.length = 0;
    const waiting = queue.indexOf(id);
    if (waiting !== -1) queue.splice(waiting, 1);
    if (j.url) URL.revokeObjectURL(j.url);
  }

  /** The page of a recording may close before it has handed over its pictures. */
  const expect = j => { clearTimeout(j.timer); j.timer = setTimeout(() => { drop(j.id); tell({type: 'workshop-failed', id: j.id, error: ''}); }, FRAMES_WITHIN); };

  chrome.runtime.onMessage.addListener((m, sender, reply) => {
    if (sender.id !== chrome.runtime.id || typeof m?.type !== 'string') return false;
    if (m.type === 'workshop-frames') {
      // From the page itself: the pictures of a recording, a few at a time.
      const j = jobs.get(m.id);
      if (!j?.frames || j.ready || !Array.isArray(m.frames)) { reply({ok: false}); return false; }
      for (const f of m.frames) if (typeof f === 'string' && /^data:image\/(webp|jpeg|png);base64,/.test(f) && j.frames.length < 900) j.frames.push(f);
      if (m.last) {
        if (j.frames.length !== j.job.src.count) {
          drop(j.id); tell({type: 'workshop-failed', id: j.id, error: '录制的画面不完整，请再试一次。'});
          reply({ok: false}); return false;
        }
        j.ready = true; clearTimeout(j.timer); queue.push(m.id); next();
      } else expect(j);
      reply({ok: true});
      return false;
    }
    if (sender.tab) return false;
    if (m.type === 'workshop-run') {
      const j = {id: m.id, job: m.job, stop: new AbortController(), frames: m.job.src.type === 'frames' ? [] : null};
      jobs.set(m.id, j);
      if (!j.frames) { queue.push(m.id); next(); } else expect(j);
      reply({ok: true});
    } else if (m.type === 'workshop-drop') { drop(m.id); reply({ok: true, left: jobs.size}); }
    else if (m.type === 'workshop-ping') reply({ok: true, left: jobs.size});
    return false;
  });
})();
