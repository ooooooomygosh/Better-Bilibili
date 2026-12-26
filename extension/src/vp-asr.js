/* 通用播放器 · 字幕 — loaded when the 字幕 menu first opens.
 *
 * Sources, one at a time: the page's own text tracks (restyled; the native rendering is turned off while ours shows),
 * a .srt/.vtt file the viewer picks, or AI 听写. 听写 records the video's sound with captureStream() (works for MSE/blob
 * videos and same-origin or CORS media; the browser refuses other sites' media), cuts it into WAV clips at 16 kHz and
 * sends them to the speech service set in AI 助手 (service worker `ai-asr-chunk`). A time map recorded with the audio
 * turns clip seconds back into media time, so speed changes and pauses keep the lines aligned. For a video with a
 * direct file URL a muted copy plays ahead in the background and transcribes what comes next (预听).
 * Lines can be translated to Chinese with the AI 助手 chat model (`vp-translate`). */
(function () {
  'use strict';
  if (globalThis.__BTR_VP_ASR__) return;
  const RATE = 16000;
  const states = new WeakMap();

  /* ---------- audio helpers ---------- */
  function wav(samples) {
    const buf = new ArrayBuffer(44 + samples.length * 2), v = new DataView(buf);
    const str = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
    str(0, 'RIFF'); v.setUint32(4, 36 + samples.length * 2, true); str(8, 'WAVE'); str(12, 'fmt ');
    v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, RATE, true);
    v.setUint32(28, RATE * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); str(36, 'data'); v.setUint32(40, samples.length * 2, true);
    for (let i = 0; i < samples.length; i++) v.setInt16(44 + i * 2, Math.max(-1, Math.min(1, samples[i])) * 0x7fff, true);
    return new Uint8Array(buf);
  }
  function b64(bytes) {
    let s = '';
    for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return btoa(s);
  }

  /** Records one media element's sound in clips. Each clip carries its own time map (clip sample → media time).
   * Silent stretches while the element is paused or seeking are not recorded. */
  function recorder(el, core, {first = 12, len = 25, skip, onClip, onError}) {
    let stream;
    try { stream = el.captureStream(); } catch (e) { throw new Error(/cross-origin|SecurityError/i.test(`${e?.name} ${e?.message}`) ? 'cross' : 'capture'); }
    let ac = null, src = null, proc = null, stopped = false;
    let raw = [], rawLen = 0, map = core.timeMap(), clipStart = null, clips = 0;
    const flush = () => {
      if (rawLen < (ac?.sampleRate || 48000) * 2.5 || clipStart == null) { raw = []; rawLen = 0; map = core.timeMap(); clipStart = null; return; }
      const all = new Float32Array(rawLen);
      let o = 0;
      for (const r of raw) { all.set(r, o); o += r.length; }
      const pcm = core.resample(all, ac.sampleRate, RATE);
      const clip = {pcm, map, start: clipStart, end: map.mediaAt(pcm.length, RATE)};
      raw = []; rawLen = 0; map = core.timeMap(); clipStart = null; clips++;
      onClip(clip);
    };
    function wire() {
      if (ac || stopped) return;
      const tracks = stream.getAudioTracks();
      if (!tracks.length) return;
      ac = new AudioContext();
      ac.resume().catch(() => {});
      src = ac.createMediaStreamSource(new MediaStream(tracks));
      proc = ac.createScriptProcessor(4096, 2, 1);
      proc.onaudioprocess = e => {
        if (stopped) return;
        if (el.paused || el.seeking || el.ended || (skip && skip(el.currentTime))) { if (rawLen) flush(); return; }
        const ib = e.inputBuffer, a = ib.getChannelData(0), b = ib.numberOfChannels > 1 ? ib.getChannelData(1) : a;
        const mono = new Float32Array(a.length);
        for (let i = 0; i < a.length; i++) mono[i] = (a[i] + b[i]) / 2;
        if (clipStart == null) clipStart = Math.max(0, el.currentTime - a.length / ac.sampleRate * el.playbackRate);
        if (!map.size) map.mark(0, clipStart);
        raw.push(mono); rawLen += mono.length;
        map.mark(Math.round(rawLen / ac.sampleRate * RATE), el.currentTime);
        if (rawLen >= ac.sampleRate * (clips ? len : first)) flush();
      };
      src.connect(proc);
      proc.connect(ac.destination);
    }
    const onSeeking = () => { if (rawLen) flush(); };
    el.addEventListener('seeking', onSeeking);
    stream.addEventListener('addtrack', wire);
    wire();
    const noTrack = setTimeout(() => { if (!ac && !stopped) onError?.(new Error('notrack')); }, 6000);
    return {
      flush,
      stop() {
        stopped = true;
        clearTimeout(noTrack);
        el.removeEventListener('seeking', onSeeking);
        stream.removeEventListener('addtrack', wire);
        try { proc?.disconnect(); src?.disconnect(); } catch (_) {}
        ac?.close().catch(() => {});
        ac = null;
      }
    };
  }

  /* ---------- per-video state ---------- */
  function stateFor(ctx) {
    let s = states.get(ctx.video);
    if (s) return s;
    s = {ctx, source: null, cues: [], trans: new Map(), translate: false, size: 'm', note: '', bad: false, rec: null, lane: null, laneVideo: null,
      ranges: [], inflight: 0, sent: 0, done: 0, silent: 0, ms: [], tracks: null, shown: -1, raf: 0, trackListen: null, el: null, sub: null, pendingTr: new Set()};
    states.set(ctx.video, s);
    const box = ctx.layer('cues');
    box.innerHTML = '<div class="cue" aria-live="off"></div><div class="cue sub"></div>';
    s.el = box.firstElementChild; s.sub = box.lastElementChild;
    ctx.onDestroy(() => { states.delete(ctx.video); stop(s, true); });
    return s;
  }
  function sizeCues(s) {
    const h = s.ctx.video.getBoundingClientRect().height || 360, k = {s: 0.8, m: 1, l: 1.3}[s.size] || 1;
    s.ctx.layer('cues').style.setProperty('--cue-size', `${Math.round(Math.max(14, Math.min(44, h * 0.048)) * k)}px`);
  }
  function render(s) {
    const v = s.ctx.video, core = s.ctx.core;
    const i = core.cueAt(s.cues, v.currentTime);
    if (i === s.shown) return;
    s.shown = i;
    const c = i >= 0 ? s.cues[i] : null;
    s.el.textContent = c ? c[2] : '';
    const tr = c && s.translate ? s.trans.get(cueKey(c)) : '';
    s.sub.textContent = tr && tr !== c[2] ? tr : '';
    s.el.toggleAttribute('data-on', !!c);
    s.sub.toggleAttribute('data-on', !!(tr && tr !== c?.[2]));
    if (c && s.translate && !s.trans.has(cueKey(c))) translateNear(s);
  }
  const cueKey = c => `${c[0]}|${c[2]}`;
  function loop(s) {
    cancelAnimationFrame(s.raf);
    const v = s.ctx.video;
    const step = () => { render(s); if (s.source) s.raf = v.requestVideoFrameCallback ? v.requestVideoFrameCallback(step) : requestAnimationFrame(step); };
    // rVFC only fires while frames are presented; seeks and pauses are caught by the media events below.
    s.raf = v.requestVideoFrameCallback ? v.requestVideoFrameCallback(step) : requestAnimationFrame(step);
    if (!s.events) {
      s.events = () => { s.shown = -2; render(s); };
      for (const ev of ['seeked', 'timeupdate', 'pause']) v.addEventListener(ev, s.events);
    }
  }
  function setCues(s, cues) { s.cues = cues; s.shown = -2; render(s); }

  /* ---------- stop / switch ---------- */
  function stop(s, all) {
    s.rec?.stop(); s.rec = null;
    s.lane?.stop(); s.lane = null;
    if (s.laneVideo) { s.laneVideo.pause(); s.laneVideo.removeAttribute('src'); s.laneVideo.load(); s.laneVideo = null; }
    if (s.tracks) { for (const [t, m] of s.tracks) { try { t.mode = m; } catch (_) {} } s.tracks = null; }
    if (s.trackListen) { s.trackListen(); s.trackListen = null; }
    if (all) {
      const v = s.ctx.video;
      if (s.events) for (const ev of ['seeked', 'timeupdate', 'pause']) v.removeEventListener(ev, s.events);
      s.events = null;
    }
    s.source = null;
    s.ctx.video.cancelVideoFrameCallback?.(s.raf);
    cancelAnimationFrame(s.raf);
    s.cues = []; s.shown = -2;
    s.el.textContent = ''; s.sub.textContent = '';
    s.el.removeAttribute('data-on'); s.sub.removeAttribute('data-on');
    s.ctx.sub.active = false;
    s.ctx.sync();
  }
  function begin(s, source) {
    stop(s);
    s.source = source;
    s.ctx.sub.active = true;
    s.ctx.sync();
    sizeCues(s);
    loop(s);
  }

  /* ---------- page text tracks ---------- */
  function trackList(v) { return [...v.textTracks].filter(t => ['subtitles', 'captions'].includes(t.kind) || !t.kind); }
  function useTrack(s, idx) {
    const v = s.ctx.video, list = trackList(v), t = list[idx];
    if (!t) return;
    begin(s, {kind: 'track', idx});
    s.tracks = [...v.textTracks].map(x => [x, x.mode]);
    for (const x of v.textTracks) if (x !== t && x.mode === 'showing') x.mode = 'disabled';
    t.mode = 'hidden';
    const read = () => {
      const cues = [...(t.cues || [])].map(c => [c.startTime, c.endTime, String(c.text || '').replace(/<[^>]+>/g, '').trim()]).filter(c => c[2]);
      if (cues.length) setCues(s, cues.sort((a, b) => a[0] - b[0]));
    };
    const el = [...v.querySelectorAll('track')].find(x => x.track === t);
    el?.addEventListener('load', read);
    t.addEventListener('cuechange', read);
    s.trackListen = () => { el?.removeEventListener('load', read); t.removeEventListener('cuechange', read); };
    read();
    setTimeout(read, 400);
    note(s, '');
  }

  /* ---------- file ---------- */
  function pickFile(s, menuEl) {
    const input = document.createElement('input');
    input.type = 'file'; input.accept = '.srt,.vtt,text/vtt'; input.hidden = true;
    menuEl.append(input);
    input.addEventListener('change', async () => {
      const f = input.files?.[0];
      input.remove();
      if (!f) return;
      if (f.size > 8 * 1024 * 1024) { note(s, '字幕文件太大了。', true); return; }
      const cues = s.ctx.core.parseSubtitles(await f.text());
      if (!cues.length) { note(s, '这个文件里没有读到字幕。支持 .srt 和 .vtt。', true); return; }
      begin(s, {kind: 'file', name: f.name.slice(0, 60)});
      setCues(s, cues);
      note(s, `已载入 ${cues.length} 句。`);
    }, {once: true});
    input.click();
  }

  /* ---------- AI 听写 ---------- */
  async function startAsr(s) {
    const ctx = s.ctx, v = ctx.video, core = ctx.core;
    let st;
    try { st = await chrome.runtime.sendMessage({type: 'ai-asr-status'}); } catch (_) { st = null; }
    if (!st?.configured) { note(s, `还没有设置语音识别。到 AI 助手设置的「语音识别」选一家服务（硅基流动的 SenseVoice 免费）。`, true, true); return; }
    if (!st.granted) { note(s, `还没有授权访问 ${st.host}。到 AI 助手设置的「语音识别」点「保存并授权」。`, true, true); return; }
    begin(s, {kind: 'asr', provider: st.providerName});
    s.ranges = []; s.sent = 0; s.done = 0; s.silent = 0; s.ms = [];
    const onClip = clip => send(s, clip);
    const onError = e => { if (e.message === 'notrack') note(s, '这个视频没有声音轨道，听写不了。', true); };
    try {
      s.rec = recorder(v, core, {first: 10, len: 25, skip: t => core.covered(s.ranges, t), onClip, onError});
    } catch (e) {
      stop(s);
      note(s, e.message === 'cross' ? '这个视频来自其他网站，浏览器不允许读取它的声音，AI 听写用不了。可以载入字幕文件。' : '这个视频的声音读不出来，AI 听写用不了。', true);
      return;
    }
    note(s, `正在听写（${st.providerName}）。边播边听，第一句大约 10 秒后出现。`);
    if (v.paused) v.play().catch(() => {});
    startLane(s);
  }
  /** 预听: a muted copy of a direct-file video plays ahead and records what comes next. */
  function startLane(s) {
    const v = s.ctx.video, core = s.ctx.core, src = v.currentSrc || v.src;
    if (!/^https?:\/\//.test(src) || !(v.duration > 60) || !Number.isFinite(v.duration)) return;
    const lane = document.createElement('video');
    lane.muted = true; lane.preload = 'auto'; lane.playsInline = true;
    if (v.crossOrigin != null) lane.crossOrigin = v.crossOrigin;
    lane.src = src;
    s.laneVideo = lane;
    const jump = () => {
      // Next uncovered point at least one clip ahead of the viewer.
      let t = v.currentTime + 12;
      for (const r of s.ranges) if (t >= r[0] && t < r[1]) t = r[1];
      if (t >= v.duration - 3) { lane.pause(); return; }
      if (Math.abs(lane.currentTime - t) > 2) lane.currentTime = t;
      lane.play().catch(() => {});
    };
    lane.addEventListener('loadedmetadata', () => {
      try {
        s.lane = recorder(lane, core, {first: 25, len: 25, skip: t => core.covered(s.ranges, t), onClip: clip => { send(s, clip); jump(); }});
      } catch (_) { lane.removeAttribute('src'); lane.load(); s.laneVideo = null; return; }
      jump();
    }, {once: true});
    lane.addEventListener('error', () => { s.lane?.stop(); s.lane = null; s.laneVideo = null; }, {once: true});
  }
  async function send(s, clip) {
    const core = s.ctx.core;
    if (core.rms(clip.pcm) < 2e-4) {
      if (++s.silent >= 2 && !s.cues.length) note(s, '录到的都是静音。视频是不是没有声音，或者网站不让读取？', true);
      return;
    }
    s.ranges = core.addRange(s.ranges, clip.start, clip.end);
    s.sent++;
    s.inflight++;
    status(s);
    const t0 = performance.now();
    let r;
    try {
      r = await chrome.runtime.sendMessage({type: 'ai-asr-chunk', b64: b64(wav(clip.pcm)), mime: 'audio/wav', offset: 0, duration: clip.pcm.length / RATE, title: document.title.slice(0, 120)});
    } catch (e) { r = {ok: false, error: String(e?.message || e)}; }
    s.inflight--;
    if (s.source?.kind !== 'asr') return;
    if (!r?.ok) { note(s, `听写出错：${r?.error || '没有回应'}`, true); s.ranges = s.ranges.filter(x => !(x[0] <= clip.start && x[1] >= clip.end)); return; }
    s.done++;
    s.ms.push(performance.now() - t0);
    const lines = core.alignLines(r.lines, clip.map, RATE);
    s.cues = core.mergeCues(s.cues, lines);
    s.shown = -2; render(s);
    status(s);
    s.ctx.root.dataset.asrCues = String(s.cues.length);
    s.ctx.root.dataset.asrMs = String(Math.round(s.ms[s.ms.length - 1]));
  }
  function status(s) {
    if (s.source?.kind !== 'asr' || s.bad) return;
    const ms = s.ms.length ? s.ms[s.ms.length - 1] : 0;
    note(s, `正在听写（${s.source.provider}）：已识别 ${s.done} 段，${s.cues.length} 句${ms ? `，上一段 ${(ms / 1000).toFixed(1)} 秒返回` : ''}${s.inflight ? '，识别中…' : ''}${s.lane ? '，后台预听中' : ''}。`);
  }

  /* ---------- translation ---------- */
  let trBusy = false;
  async function translateNear(s) {
    if (trBusy || !s.translate || !s.cues.length) return;
    const t = s.ctx.video.currentTime;
    const batch = s.cues.filter(c => c[1] >= t - 2 && !s.trans.has(cueKey(c)) && !s.pendingTr.has(cueKey(c))).slice(0, 40);
    if (!batch.length) return;
    trBusy = true;
    for (const c of batch) s.pendingTr.add(cueKey(c));
    try {
      const r = await chrome.runtime.sendMessage({type: 'vp-translate', lines: batch.map(c => c[2])});
      if (r?.ok) batch.forEach((c, i) => s.trans.set(cueKey(c), r.lines[i] || ''));
      else { note(s, `翻译出错：${r?.error || '没有回应'}`, true); s.translate = false; }
    } catch (e) { note(s, `翻译出错：${e.message}`, true); s.translate = false; }
    for (const c of batch) s.pendingTr.delete(cueKey(c));
    trBusy = false;
    s.shown = -2; render(s);
    if (s.translate && s.ctx.menu.name === 'sub') menu(s.ctx, s.ctx.menu.el);
    if (s.translate) setTimeout(() => translateNear(s), 200);
  }

  /* ---------- menu ---------- */
  function note(s, text, bad = false, settings = false) {
    s.note = text; s.bad = bad; s.settings = settings;
    if (s.ctx.menu.name === 'sub') menu(s.ctx, s.ctx.menu.el);
    else if (bad && text) s.ctx.toast(text, 4200);
  }
  const esc = t => String(t).replace(/[&<>"]/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;'}[c]));
  function menu(ctx, el) {
    const s = stateFor(ctx), v = ctx.video, tracks = trackList(v), src = s.source;
    el.innerHTML = `<h3>字幕</h3>
<button class="item" role="menuitemradio" aria-checked="${!src}" data-sub="off">关闭<small></small></button>
${tracks.map((t, i) => `<button class="item" role="menuitemradio" aria-checked="${src?.kind === 'track' && src.idx === i}" data-sub="track" data-i="${i}">${esc(t.label || t.language || `字幕 ${i + 1}`)}<small>网页自带</small></button>`).join('')}
<button class="item" role="menuitemradio" aria-checked="${src?.kind === 'file'}" data-sub="file">${src?.kind === 'file' ? esc(src.name) : '载入字幕文件…'}<small>.srt .vtt</small></button>
<button class="item" role="menuitemradio" aria-checked="${src?.kind === 'asr'}" data-sub="asr">AI 听写<small>没有字幕时用</small></button>
<div class="sep"></div>
<button class="item" role="menuitemcheckbox" aria-checked="${s.translate}" data-sub="tr" ${src ? '' : 'disabled'}>翻译成中文<small>用 AI 助手的模型</small><span class="sw" aria-hidden="true"></span></button>
<h3 class="gap">字号</h3><div class="seg">${[['s', '小'], ['m', '中'], ['l', '大']].map(([k, l]) => `<button class="chip" role="menuitemradio" aria-checked="${s.size === k}" data-sub="size" data-k="${k}">${l}</button>`).join('')}</div>
${s.note ? `<p class="note${s.bad ? ' bad' : ''}">${esc(s.note)}${s.settings ? ' <a class="link" data-sub="settings">打开设置</a>' : ''}</p>` : ''}`;
    if (!el.__vpSub) {
      el.__vpSub = true;
      el.addEventListener('click', e => {
        const b = e.target.closest('[data-sub]');
        if (!b || b.disabled || ctx.menu.name !== 'sub') return;
        e.stopPropagation();
        const st = stateFor(ctx), k = b.dataset.sub;
        if (k === 'off') { stop(st); note(st, ''); }
        else if (k === 'track') useTrack(st, +b.dataset.i);
        else if (k === 'file') pickFile(st, el);
        else if (k === 'asr') startAsr(st);
        else if (k === 'tr') { st.translate = !st.translate; if (st.translate) { note(st, '正在翻译…'); translateNear(st); } else { st.shown = -2; render(st); } }
        else if (k === 'size') { st.size = b.dataset.k; sizeCues(st); }
        else if (k === 'settings') chrome.runtime.sendMessage({type: 'vp-open-ai-settings'}).catch(() => {});
        menu(ctx, el);
      }, true);
    }
  }

  globalThis.__BTR_VP_ASR__ = {
    menu,
    // Test hooks: start a source without the menu.
    _asr: ctx => startAsr(stateFor(ctx)),
    _track: (ctx, i) => useTrack(stateFor(ctx), i),
    _state: ctx => { const s = stateFor(ctx); return {source: s.source, cues: s.cues.length, shown: s.el.textContent, sub: s.sub.textContent, note: s.note, ranges: s.ranges, ms: s.ms, lane: !!s.lane}; },
    _translate: ctx => { const s = stateFor(ctx); s.translate = true; return translateNear(s); }
  };
})();
