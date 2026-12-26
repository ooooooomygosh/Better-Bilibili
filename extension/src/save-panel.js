/* 保存: the panel. One place for a video, its sound, a GIF of a moment, and whatever else the page has (cover,
 * subtitles, danmaku). It knows nothing about sites: save-bili.js and save-web.js give it a source.
 *
 *   __BTR_SAVE_PANEL__.open(source, tab)
 *   source = {title, sub?, cover?, video: HTMLVideoElement | null, seconds, parts?: n,
 *             load() → {videos: [{id, label, note?, bytes?, job(range)}], audios: [same], extras: [{icon, label, note?, run | job}],
 *                       gif?(range, options) → job | null, note?, noteAudio?, all?(quality id)}}
 * A GIF is cut from the file when the source can say how, and otherwise recorded from the player as it plays. */
(function (root) {
  'use strict';
  if (root.__BTR_SAVE_PANEL__ || !root.__BTR_SAVE__) return;
  const {look, start} = root.__BTR_SAVE__, core = root.__BTR_SAVE_CORE__, {el, icon} = look;
  const TABS = [['video', '视频'], ['audio', '音频'], ['gif', 'GIF'], ['more', '其他']];
  const GIF_MAX = 30, STORE = 'btrSaveGif';

  const CSS = `.w{position:absolute;right:20px;top:84px;width:min(372px,calc(100vw - 24px));max-height:min(660px,calc(100vh - 104px));display:flex;flex-direction:column;overflow:hidden;border-radius:20px;background:var(--card);box-shadow:var(--float);pointer-events:auto;animation:in var(--soft);transform-origin:100% 0;outline:none}
@keyframes in{from{opacity:0;scale:.96}}
.w.out{opacity:0;scale:.98;transition:opacity 140ms ease-in,scale 140ms ease-in}
.h{display:flex;gap:12px;align-items:center;padding:14px 10px 12px 16px;cursor:grab;touch-action:none;user-select:none}.h:active{cursor:grabbing}
.h img{width:72px;height:45px;border-radius:8px;object-fit:cover;background:var(--well);flex:none}
.h div{flex:1;min-width:0}.h b{display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;font-weight:500;line-height:20px;overflow-wrap:anywhere}.h span{display:block;font-size:12px;line-height:17px;color:var(--ink3);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.x{align-self:flex-start;display:grid;place-items:center;width:28px;height:28px;border-radius:8px;color:var(--ink3)}.x:hover{background:var(--hover);color:var(--ink)}
.seg{position:relative;display:grid;grid-auto-flow:column;grid-auto-columns:1fr;padding:2px;border-radius:9px;background:var(--well)}
.seg i{position:absolute;inset:2px auto 2px 2px;width:calc((100% - 4px)/var(--n));border-radius:7px;background:var(--key);box-shadow:0 0 0 .5px rgb(20 20 22/.08),0 1px 2px rgb(20 20 22/.1);transform:translateX(calc(var(--i)*100%));transition:transform var(--snappy)}
.seg button{position:relative;height:28px;border-radius:7px;text-align:center;font-size:13px;font-weight:500;color:var(--ink2);transition:color 150ms}.seg button:is(:hover,[aria-selected=true],[aria-checked=true]){color:var(--ink)}.seg button:disabled{opacity:.4;cursor:default}
.tabs{margin:0 16px}
.b{flex:1;min-height:0;overflow:auto;overscroll-behavior:contain;padding:14px 16px 4px;scrollbar-width:thin}
.l{display:flex;flex-direction:column;border-radius:12px;box-shadow:0 0 0 1px var(--line);overflow:hidden}
.o{display:flex;align-items:center;gap:10px;min-height:42px;padding:8px 12px;transition:background-color 150ms}.o+.o{border-top:1px solid var(--line)}.o:hover{background:var(--hover)}.o:active{background:var(--sel)}.o:focus-visible{outline-offset:-2px}
.o b{font-weight:500}.o span{font-size:12px;color:var(--ink3)}.o em{margin-left:auto;font-style:normal;font-size:12px;color:var(--ink3);font-variant-numeric:tabular-nums}
.o u{width:16px;height:16px;flex:none;border-radius:50%;border:1.5px solid var(--line2);text-decoration:none;transition:border var(--snappy)}.o[aria-checked=true] u{border:5px solid var(--ink)}
.o>svg:first-child{color:var(--ink2)}
.f{display:flex;align-items:center;justify-content:space-between;gap:12px;min-height:34px;margin-top:12px}.f>span{font-size:13px;color:var(--ink2);flex:none}.f .seg{min-width:190px}
.sw{position:relative;width:38px;height:22px;border-radius:99px;background:var(--track);transition:background-color 150ms}.sw::after{content:"";position:absolute;top:2px;left:2px;width:18px;height:18px;border-radius:50%;background:#fff;box-shadow:0 1px 2px rgb(20 20 22/.18);transition:transform var(--snappy)}
.sw[aria-checked=true]{background:var(--ink)}.sw[aria-checked=true]::after{transform:translateX(16px);background:var(--on)}
.g{margin-top:4px}.b>.g:first-child{margin-top:0}
.tr{position:relative;height:36px;margin:6px 8px 2px;touch-action:none;cursor:pointer}.tr::before{content:"";position:absolute;inset:16px -8px;border-radius:2px;background:var(--track)}
.tr i{position:absolute;top:16px;height:4px;background:var(--ink)}
.tr s{position:absolute;top:12px;width:2px;height:12px;margin-left:-1px;border-radius:1px;background:var(--accent);pointer-events:none}
.tr button{position:absolute;top:9px;width:18px;height:18px;margin-left:-9px;border-radius:50%;background:#fff;box-shadow:0 0 0 .5px rgb(20 20 22/.2),0 1px 4px rgb(20 20 22/.24);cursor:grab;transition:scale var(--snappy)}.tr button:active{cursor:grabbing;scale:1.12}.tr button::before{content:"";position:absolute;inset:-9px}
.ti{display:flex;align-items:center;justify-content:space-between;gap:8px}
.ti label{display:flex;align-items:center;gap:6px;font-size:12px;color:var(--ink3)}.ti output{font-size:12px;color:var(--ink2);font-variant-numeric:tabular-nums}
input{font:inherit;color:var(--ink);background:none;border:0;box-shadow:inset 0 0 0 1px var(--line2);border-radius:8px;height:30px;padding:0 8px;min-width:0;outline:none;transition:box-shadow 150ms}input:focus-visible{outline:none}input:focus{box-shadow:inset 0 0 0 1px var(--ink),0 0 0 3px var(--hover)}
.ti input{width:70px;font-size:13px;text-align:center;font-variant-numeric:tabular-nums}.f input{flex:1;max-width:240px}input::placeholder{color:var(--ink3)}
.no{margin:12px 0 0;font-size:12px;line-height:18px;color:var(--ink3)}
.v{padding:36px 12px;text-align:center;color:var(--ink3);font-size:13px}.v button{display:block;margin:10px auto 0;padding:0 12px;height:30px;border-radius:8px;box-shadow:inset 0 0 0 1px var(--line2);color:var(--ink);font-weight:500}.v button:hover{background:var(--hover)}
.sk{height:42px;background:linear-gradient(90deg,transparent,var(--hover),transparent) 0 0/200% 100%;animation:sk 1.4s linear infinite}.sk+.sk{border-top:1px solid var(--line)}@keyframes sk{from{background-position:200% 0}to{background-position:-200% 0}}
.e{padding:12px 16px 16px}.w:has(.e[hidden]) .b{padding-bottom:16px}
.go{display:flex;align-items:center;justify-content:center;gap:8px;width:100%;height:40px;border-radius:12px;background:var(--ink);color:var(--on);font-weight:500;transition:opacity 150ms,scale var(--snappy)}.go:hover{opacity:.88}.go:active{scale:.98}.go:disabled{opacity:.36;cursor:default;scale:1}.go span{opacity:.68;font-size:12px;font-variant-numeric:tabular-nums}
.go.rec{background:var(--well);color:var(--ink)}
@media(max-width:560px){.w{right:12px;top:auto;bottom:12px;transform-origin:50% 100%}}`;

  let current = null;

  /** A row of choices with a sliding thumb. */
  function segment(options, value, pick, role = 'radio', label = '') {
    const s = el('div', 'seg'), thumb = el('i'); s.append(thumb); s.style.setProperty('--n', options.length);
    s.setAttribute('role', role === 'tab' ? 'tablist' : 'radiogroup'); if (label) s.setAttribute('aria-label', label);
    const attr = role === 'tab' ? 'aria-selected' : 'aria-checked';
    const set = v => { const i = options.findIndex(o => o[0] === v); s.style.setProperty('--i', Math.max(0, i)); thumb.hidden = i < 0; [...s.querySelectorAll('button')].forEach((b, k) => { b.setAttribute(attr, String(k === i)); b.tabIndex = k === Math.max(0, i) ? 0 : -1; }); };
    for (const [v, text] of options) { const b = el('button', null, text); b.type = 'button'; b.setAttribute('role', role); b.addEventListener('click', () => { set(v); pick(v); }); s.append(b); }
    s.addEventListener('keydown', e => {
      const list = [...s.querySelectorAll('button:not(:disabled)')], i = list.indexOf(e.target), n = {ArrowRight: i + 1, ArrowDown: i + 1, ArrowLeft: i - 1, ArrowUp: i - 1}[e.key];
      if (n === undefined || i < 0) return;
      e.preventDefault(); const b = list[(n + list.length) % list.length]; b.click(); b.focus();
    });
    set(value);
    return {node: s, set};
  }

  function open(source, tab = 'video') {
    if (current) { if (current.source.key === source.key && source.key) { current.show(tab); return current; } current.close(); }
    const {h, sr, r, top} = look.host('btr-save-panel', CSS), stop = new AbortController(), {signal} = stop, video = source.video;
    const w = el('div', 'w box'); w.setAttribute('role', 'dialog'); w.setAttribute('aria-label', '保存'); w.tabIndex = -1;
    const st = {tab, got: null, error: '', id: {}, clip: false, part: 'one', range: null, gif: {width: 480, fps: 15, caption: ''}, busy: false};
    const length = () => [video?.duration, source.seconds].find(n => Number.isFinite(n) && n > 0) || 0;     // 0: live
    const before = video ? {time: video.currentTime, paused: video.paused} : null;
    let looping = false, touched = false, loading = null;

    /* header */
    const head = el('div', 'h'), names = el('div'), x = el('button', 'x');
    if (source.cover) { const img = el('img'); img.alt = ''; img.referrerPolicy = 'no-referrer'; img.src = source.cover; img.addEventListener('error', () => img.remove()); head.append(img); }
    names.append(el('b', null, source.title || '这个页面的视频')); if (source.sub) names.append(el('span', null, source.sub));
    x.type = 'button'; x.innerHTML = icon('x', 18); x.setAttribute('aria-label', '关闭'); x.addEventListener('click', () => close());
    head.append(names, x);
    const tabs = segment(source.more === false ? TABS.slice(0, 3) : TABS, tab, v => show(v), 'tab', '保存什么'); tabs.node.classList.add('tabs');
    const body = el('div', 'b'), end = el('div', 'e'), go = el('button', 'go'); go.type = 'button'; end.append(go);
    w.append(head, tabs.node, body, end); r.append(w);

    /* the range */
    const clampRange = (a, b, max) => { const L = length() || b, x = Math.max(0, Math.min(a, L - .1)); return {start: x, end: Math.min(L, Math.max(x + .1, Math.min(b, x + max)))}; };
    function startLoop() { looping = true; if (!video) return; touched = true; video.currentTime = st.range.start; video.play().catch(() => {}); }
    function stopLoop() { looping = false; }
    video?.addEventListener('timeupdate', () => {
      if (looping && st.range && (video.currentTime >= st.range.end - .03 || video.currentTime < st.range.start - .6)) video.currentTime = st.range.start;
    }, {signal});
    function rangePicker(max, changed) {
      const box = el('div', 'g'), track = el('div', 'tr'), fill = el('i'), head = el('s'), a = el('button'), b = el('button'), row = el('div', 'ti'), ia = el('input'), ib = el('input'), sum = el('output');
      const L = length(), short = max < 60 && L > max * 2;
      // A GIF is picked in a window around it, or one pixel would be seconds of a long video.
      let win = short ? {from: Math.max(0, Math.min(L - max * 2, st.range.start - max * .6)), to: 0} : {from: 0, to: L};
      if (short) win.to = win.from + max * 2;
      const at = t => (t - win.from) / (win.to - win.from) * 100;
      const text = t => `${core.clock(t)}${short || L < 600 ? `.${Math.floor(t * 10 % 10)}` : ''}`;
      const paint = () => {
        const {start: s, end: e} = st.range;
        if (short && (s < win.from || e > win.to)) { win.from = Math.max(0, Math.min(L - max * 2, s - max * .6)); win.to = win.from + max * 2; }
        a.style.left = `${at(s)}%`; b.style.left = `${at(e)}%`; fill.style.left = `${at(s)}%`; fill.style.width = `${at(e) - at(s)}%`;
        if (sr.activeElement !== ia) ia.value = text(s); if (sr.activeElement !== ib) ib.value = text(e);
        sum.textContent = `${(e - s) < 60 ? `${(e - s).toFixed(1)} 秒` : core.clock(e - s)}`;
        for (const [k, t] of [[a, s], [b, e]]) { k.setAttribute('aria-valuenow', t.toFixed(1)); k.setAttribute('aria-valuetext', text(t)); }
        changed();
      };
      const move = (which, t) => {
        const {start: s, end: e} = st.range;
        st.range = which === 'a' ? clampRange(Math.min(t, e - .1), Math.min(e, t + max), max) : (n => ({start: Math.max(0, Math.min(s, n - .1), n - max), end: n}))(Math.max(.1, Math.min(L, t)));
        paint();
      };
      [[a, 'a', '起点'], [b, 'b', '终点']].forEach(([k, which, label]) => {
        k.type = 'button'; k.setAttribute('role', 'slider'); k.setAttribute('aria-label', label); k.setAttribute('aria-valuemin', '0'); k.setAttribute('aria-valuemax', L.toFixed(1));
        k.addEventListener('keydown', e => { const d = {ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1}[e.key]; if (!d) return; e.preventDefault(); const t = (which === 'a' ? st.range.start : st.range.end) + d * (e.shiftKey ? 1 : .1); move(which, t); if (video) { stopLoop(); touched = true; video.pause(); video.currentTime = which === 'a' ? st.range.start : st.range.end; } });
        k.addEventListener('keyup', e => { if (/^Arrow/.test(e.key)) startLoop(); });
      });
      track.addEventListener('pointerdown', e => {
        if (e.button) return;
        e.preventDefault();
        const box = track.getBoundingClientRect(), time = ev => win.from + Math.max(0, Math.min(1, (ev.clientX - box.left) / box.width)) * (win.to - win.from), t = time(e);
        const which = e.target === a ? 'a' : e.target === b ? 'b' : Math.abs(t - st.range.start) <= Math.abs(t - st.range.end) ? 'a' : 'b';
        (which === 'a' ? a : b).focus({preventScroll: true}); track.setPointerCapture(e.pointerId); stopLoop(); if (video) { touched = true; video.pause(); }
        const drag = ev => { move(which, time(ev)); if (video) video.currentTime = which === 'a' ? st.range.start : st.range.end; };
        drag(e);
        track.addEventListener('pointermove', drag); track.addEventListener('lostpointercapture', () => { track.removeEventListener('pointermove', drag); startLoop(); }, {once: true});
      });
      for (const [inp, which] of [[ia, 'a'], [ib, 'b']]) {
        inp.inputMode = 'decimal'; inp.setAttribute('aria-label', which === 'a' ? '起点时间' : '终点时间');
        const take = () => {
          const t = core.parseClock(inp.value), {start: s, end: e} = st.range;
          // A start typed past the end (or an end before the start) takes the whole piece along.
          if (which === 'a' ? t >= e : t <= s) { st.range = which === 'a' ? clampRange(t, t + e - s, max) : clampRange(t - e + s, Math.max(.1, t), max); paint(); }
          else if (Number.isFinite(t)) move(which, t); else paint();
          startLoop();
        };
        inp.addEventListener('keydown', e => { if (e.key === 'Enter') { inp.blur(); } }); inp.addEventListener('change', take); inp.addEventListener('blur', paint);
      }
      const la = el('label', null, '从'), lb = el('label', null, '到'); la.append(ia); lb.append(ib);
      track.append(fill, head, a, b); row.append(la, sum, lb); box.append(track, row);
      const tick = () => { if (!track.isConnected) return; const t = video ? video.currentTime : -1; head.hidden = !(t >= win.from && t <= win.to); head.style.left = `${at(t)}%`; requestAnimationFrame(tick); };
      requestAnimationFrame(() => { paint(); tick(); });
      return box;
    }

    /* what each tab shows */
    const field = (label, node) => { const f = el('div', 'f'); f.append(el('span', null, label), node); return f; };
    const say = (node, text) => { if (text) node.append(el('p', 'no', text)); };
    function choices(list, key) {
      const box = el('div', 'l'); box.setAttribute('role', 'radiogroup');
      if (!list.some(o => o.id === st.id[key])) st.id[key] = list[0].id;
      const paint = () => [...box.children].forEach((b, i) => { b.setAttribute('aria-checked', String(list[i].id === st.id[key])); b.tabIndex = list[i].id === st.id[key] ? 0 : -1; });
      for (const o of list) {
        const b = el('button', 'o'); b.type = 'button'; b.setAttribute('role', 'radio');
        b.append(el('u'), el('b', null, o.label)); if (o.note) b.append(el('span', null, o.note)); if (o.bytes) b.append(el('em', null, `约 ${core.sizeText(o.bytes)}`));
        b.addEventListener('click', () => { st.id[key] = o.id; paint(); foot(); });
        box.append(b);
      }
      box.addEventListener('keydown', e => { const d = {ArrowDown: 1, ArrowUp: -1}[e.key]; if (!d) return; e.preventDefault(); const bs = [...box.children], n = bs[(bs.indexOf(sr.activeElement) + d + bs.length) % bs.length]; n.click(); n.focus(); });
      paint();
      return box;
    }
    const chosen = key => st.got?.[key === 'video' ? 'videos' : 'audios']?.find(o => o.id === st.id[key]);
    const share = () => st.clip && st.range && length() ? (st.range.end - st.range.start) / length() : 1;

    function render() {
      body.replaceChildren(); body.scrollTop = 0; stopLoop();
      const t = st.tab, got = st.got;
      if (!got && !(t === 'gif' && video)) {
        if (st.error) { const v = el('div', 'v', st.error), b = el('button', null, '重试'); b.type = 'button'; b.addEventListener('click', load); v.append(b); body.append(v); }
        else { const l = el('div', 'l'); for (let i = 0; i < 4; i++) l.append(el('div', 'sk')); l.setAttribute('aria-label', '正在读取'); body.append(l); }
      } else if (t === 'video' || t === 'audio') {
        const list = t === 'video' ? got.videos : got.audios;
        if (!list?.length) body.append(el('div', 'v', t === 'video' ? got.none || '没找到能存的视频。' : got.noAudio || '这个视频没有单独的音轨。'));
        else {
          body.append(choices(list, t));
          if (t === 'video' && got.all && source.parts > 1) body.append(field('分 P', segment([['one', '这一 P'], ['all', `全部 ${source.parts} P`]], st.part, v => { st.part = v; if (v === 'all') st.clip = false; render(); }, 'radio', '分 P').node));
          if (length() > 1 && !(t === 'video' && st.part === 'all') && list[0].clip !== false) {
            const sw = el('button', 'sw'); sw.type = 'button'; sw.setAttribute('role', 'switch'); sw.setAttribute('aria-checked', String(st.clip)); sw.setAttribute('aria-label', '只存一段');
            sw.addEventListener('click', () => { st.clip = !st.clip; if (st.clip) { const s = video?.currentTime || 0; st.range = clampRange(s, s + Math.max(30, length() * .1), Infinity); } render(); });
            body.append(field('只存一段', sw)); if (st.clip) body.append(rangePicker(Infinity, foot));
          }
          say(body, t === 'video' ? got.note : got.noteAudio);
        }
      } else if (t === 'gif') {
        if (!video || !(length() > 0 || video.readyState > 1)) body.append(el('div', 'v', '先让视频播放起来，再来录 GIF。'));
        else {
          const s = length() ? Math.min(video.currentTime, Math.max(0, length() - 1)) : 0;
          // A short video that goes round (X's GIFs) is one piece; of others, the four seconds from here on.
          if (!st.gifRange) st.gifRange = !length() ? {start: 0, end: 4, live: true} : video.loop && length() <= GIF_MAX ? {start: 0, end: length()} : clampRange(s, s + 4, GIF_MAX);
          st.range = st.gifRange;
          if (length()) body.append(rangePicker(GIF_MAX, () => { st.gifRange = st.range; foot(); }));
          else body.append(field('时长', segment([[3, '3 秒'], [5, '5 秒'], [8, '8 秒']], 4, v => { st.gifRange = st.range = {start: 0, end: v, live: true}; foot(); }, 'radio', '时长').node));
          const keep = () => { chrome.storage?.local?.set({[STORE]: {width: st.gif.width, fps: st.gif.fps}}).catch(() => {}); foot(); };
          body.append(field('宽度', segment([[320, '320'], [480, '480'], [640, '640']], st.gif.width, v => { st.gif.width = v; keep(); }, 'radio', '宽度').node));
          body.append(field('流畅度', segment([[10, '省空间'], [15, '标准'], [25, '流畅']], st.gif.fps, v => { st.gif.fps = v; keep(); }, 'radio', '流畅度').node));
          const cap = el('input'); cap.placeholder = '选填，加在画面下方'; cap.maxLength = 80; cap.value = st.gif.caption; cap.setAttribute('aria-label', '文字'); cap.addEventListener('input', () => { st.gif.caption = cap.value; });
          body.append(field('文字', cap));
          if (length()) startLoop();
        }
      } else {
        const list = got?.extras || [];
        if (!list.length) body.append(el('div', 'v', '这里没有别的可存。'));
        else {
          const l = el('div', 'l');
          const line = (name, label, note, fn) => { const b = el('button', 'o'); b.type = 'button'; b.innerHTML = icon(name); b.append(el('b', null, label)); if (note) b.append(el('em', null, note)); b.addEventListener('click', fn); return b; };
          const put = o => line(o.icon, o.label, o.note, () => o.run ? o.run() : start(o.job)), tail = list.filter(o => o.fold);
          for (const o of list) if (!o.fold) l.append(put(o)); else if (o === tail[0]) l.append(line(o.icon, o.fold, `${tail.length} 种`, e => { const rows = tail.map(put); e.currentTarget.replaceWith(...rows); rows[0].focus(); }));
          body.append(l);
        }
      }
      foot();
    }
    /** The one button at the bottom says what it will do, and how big that gets. */
    function foot() {
      const t = st.tab, o = t === 'gif' ? null : chosen(t);
      end.hidden = t === 'more' || (t !== 'gif' && !o);
      go.classList.toggle('rec', st.busy); go.disabled = false;
      if (st.busy) return;
      let label = '', note = '';
      if (t === 'video') { label = st.part === 'all' && st.got?.all ? `保存全部 ${source.parts} P` : '保存视频'; if (o?.bytes && st.part !== 'all') note = `约 ${core.sizeText(o.bytes * share())}`; }
      else if (t === 'audio') { label = '保存音频'; if (o?.bytes) note = `约 ${core.sizeText(o.bytes * share())}`; }
      else if (t === 'gif') {
        label = '保存 GIF'; go.disabled = !video || !st.range;
        if (st.range && video?.videoWidth) { const box = core.evenBox(video.videoWidth, video.videoHeight, st.gif.width), z = core.gifSize({...box, fps: st.gif.fps, seconds: st.range.end - st.range.start}); note = `约 ${core.sizeText(z.low).replace(/ .*/, '')}–${core.sizeText(z.high)}`; if (z.low < 1e6 !== z.high < 1e6) note = `约 ${core.sizeText(z.low)}–${core.sizeText(z.high)}`; }
      }
      go.replaceChildren(document.createTextNode(label)); if (note) go.append(el('span', null, note));
    }
    go.addEventListener('click', async () => {
      if (st.busy === 'rec') { st.stopRec?.(); return; }
      const t = st.tab;
      if (t === 'gif') {
        // Off the screen where the page's video may be read, else out of the file it plays.
        const screen = readable();
        if (!screen && !st.got && !st.error) { go.disabled = true; await loading; if (signal.aborted) return; go.disabled = false; }
        const made = !st.range.live && !(screen && st.got?.screenFirst) && st.got?.gif?.(st.range, st.gif);
        if (made) { close(); start(made); } else record();
        return;
      }
      const o = chosen(t);
      if (!o) return;
      if (t === 'video' && st.part === 'all' && st.got.all) { close(); st.got.all(o.id); return; }
      close(); start(o.job(st.clip ? {...st.range} : undefined));
    });

    /** A video from another server that did not agree to it can be watched but not read (X's GIFs). */
    function readable() {
      try {
        const g = Object.assign(document.createElement('canvas'), {width: 1, height: 1}).getContext('2d');
        g.drawImage(video, 0, 0, 1, 1); g.getImageData(0, 0, 1, 1);
        return true;
      } catch (_) { return false; }
    }
    /** Takes the pictures while the player plays the range once. */
    async function record() {
      const {start: from, end: to, live} = st.range, seconds = to - from, step = 1 / st.gif.fps, frames = [];
      const box = core.evenBox(video.videoWidth, video.videoHeight, st.gif.width), cv = document.createElement('canvas'), g = cv.getContext('2d');
      cv.width = box.width; cv.height = box.height;
      st.busy = 'rec'; stopLoop(); touched = true; foot();
      const rate = video.playbackRate;
      let over = false, problem = '', lastShown = -1;
      const capture = () => new Promise((resolve, reject) => {
        g.drawImage(video, 0, 0, box.width, box.height);
        cv.toBlob(b => b ? resolve(b) : reject(new Error('capture')), 'image/webp', .92);
      });
      const nextFrame = () => new Promise(resolve => {
        const done = () => {
          clearTimeout(timer);
          if (id) video.cancelVideoFrameCallback?.(id);
          signal.removeEventListener('abort', done);
          resolve();
        };
        const id = video.requestVideoFrameCallback?.(done);
        const timer = setTimeout(done, id ? 250 : 16);
        signal.addEventListener('abort', done, {once: true});
      });
      st.stopRec = () => { over = true; };
      try {
        if (!live) {
          video.pause();
          await new Promise(ok => {
            const done = () => {
              clearTimeout(timer); signal.removeEventListener('abort', done); video.removeEventListener('seeked', done); ok();
            };
            const timer = setTimeout(done, 4000);
            signal.addEventListener('abort', done, {once: true}); video.addEventListener('seeked', done, {once: true});
            video.currentTime = from;
          });
        }
        if (signal.aborted) return;
        video.playbackRate = 1;
        await video.play().catch(() => {});
        const zero = live ? video.currentTime : from, t0 = performance.now();
        while (!over && !signal.aborted) {
          const t = video.currentTime - zero;
          if (t >= seconds - .001 || video.ended || performance.now() - t0 > seconds * 4000 + 8000) break;
          if (frames.length * step <= t + .001 && frames.length < 900) {
            // toBlob avoids a base64 conversion on the video's rendering thread.
            const frame = await capture();
            while (frames.length * step <= t + .001 && frames.length < 900) frames.push(frame);
          }
          if (over || signal.aborted) break;
          if (lastShown !== Math.floor(t * 10)) {
            lastShown = Math.floor(t * 10);
            go.replaceChildren(document.createTextNode(`正在录 ${Math.max(0, t).toFixed(1)} / ${seconds.toFixed(1)} 秒`), el('span', null, '点这里停下'));
          }
          await nextFrame();
        }
      } catch (e) { problem = e?.name === 'SecurityError' ? '这个网站不让读取画面。' : '没录到画面，再试一次。'; }
      cv.width = cv.height = 0;
      video.playbackRate = rate; st.busy = false;
      if (signal.aborted) return;
      if (problem || frames.length < 2) { body.querySelector('.no')?.remove(); body.append(el('p', 'no', problem || '没录到画面，再试一次。')); foot(); return; }
      close();
      start({kind: 'gif', src: {type: 'frames', count: frames.length, delay: Math.round(step * 1000)}, gif: {...st.gif}, name: `${source.title || '视频'} ${core.clock(live ? 0 : from).replace(/:/g, '.')}`, site: location.hostname}, {frames});
    }

    function show(t) { st.tab = t; tabs.set(t); if (t === 'video' || t === 'audio') st.range = st.clip ? st.range : null; else st.clip = false; render(); }
    async function load() {
      st.error = ''; st.got = null; render();
      try { const got = await source.load(); if (signal.aborted) return; st.got = got; } catch (e) { if (signal.aborted) return; st.error = e?.message && /[\u4e00-\u9fff]/.test(e.message) ? e.message : '没读到这个视频的信息。'; }
      if (st.tab === 'gif') foot(); else render();
    }
    function close() {
      if (current !== self) return;
      current = null; stopLoop(); stop.abort();
      // The player goes back to where it was.
      if (touched && video && before && length()) { video.currentTime = before.time; if (before.paused) video.pause(); else video.play().catch(() => {}); }
      if (matchMedia('(prefers-reduced-motion: reduce)').matches) h.remove(); else { w.classList.add('out'); setTimeout(() => h.remove(), 150); }
      source.closed?.();
    }

    head.addEventListener('pointerdown', e => {
      if (e.button || e.target.closest('button')) return;
      const a = w.getBoundingClientRect(), dx = e.clientX - a.left, dy = e.clientY - a.top;
      head.setPointerCapture(e.pointerId);
      const move = ev => { w.style.left = `${Math.max(8, Math.min(innerWidth - a.width - 8, ev.clientX - dx))}px`; w.style.top = `${Math.max(8, Math.min(innerHeight - 60, ev.clientY - dy))}px`; w.style.right = w.style.bottom = 'auto'; };
      head.addEventListener('pointermove', move); head.addEventListener('lostpointercapture', () => head.removeEventListener('pointermove', move), {once: true});
    });
    sr.addEventListener('keydown', e => { if (e.key === 'Escape') { e.preventDefault(); close(); } });
    addEventListener('keydown', e => { if (e.key === 'Escape' && !document.fullscreenElement) close(); }, {signal});
    addEventListener('fullscreenchange', () => { top(); }, {signal});

    const self = {source, show, close};
    current = self;
    chrome.storage?.local?.get(STORE).then(s => { const g = s?.[STORE]; if (g) { if ([320, 480, 640].includes(g.width)) st.gif.width = g.width; if ([10, 15, 25].includes(g.fps)) st.gif.fps = g.fps; if (st.tab === 'gif' && !signal.aborted) render(); } }).catch(() => {});
    loading = load(); w.focus({preventScroll: true});
    return self;
  }

  root.__BTR_SAVE_PANEL__ = Object.freeze({open, close: () => current?.close(), get isOpen() { return !!current; }});
})(globalThis);
