/* 保存 on any other site: finds what the page's video is made of and gives save-panel.js the list. It reads only what
 * the page itself has already loaded: the address in <video>, or the playlist (m3u8, mpd) its player asked for. When
 * neither can be read, or the video is encrypted, a GIF of the picture on screen is what remains.
 * Injected on a click (save-background.js), never on its own. */
(function (root) {
  'use strict';
  if (root.__BTR_SAVE_WEB__ || !root.__BTR_SAVE_PANEL__) return;
  const S = root.__BTR_UNIVERSAL_STREAM__, core = root.__BTR_SAVE_CORE__;

  /* ---------- what the page has loaded ---------- */
  const LIST = /\.(m3u8|mpd)(?:$|[?#])/i, FILE = /\.(mp4|m4v|webm|mov|m4a|mp3)(?:$|[?#])/i;
  const seen = new Map();
  const note = list => { for (const e of list) if (LIST.test(e.name)) { seen.delete(e.name); seen.set(e.name, e.startTime); } };
  note(performance.getEntriesByType('resource'));
  try { new PerformanceObserver(l => note(l.getEntries())).observe({type: 'resource'}); } catch (_) { /* what is there already has to do */ }

  const area = v => { const r = v.getBoundingClientRect(), w = Math.min(r.right, innerWidth) - Math.max(r.left, 0), h = Math.min(r.bottom, innerHeight) - Math.max(r.top, 0); return w > 0 && h > 0 ? w * h : 0; };
  function videos(node = document, out = []) {
    out.push(...node.querySelectorAll('video'));
    for (const el of node.querySelectorAll('*')) if (el.shadowRoot && !el.dataset.btrFlowOwned) videos(el.shadowRoot, out);
    return out;
  }
  /** The one that was clicked, else the biggest on screen; a playing one goes first. */
  function find(src) {
    const list = videos();
    return (src && list.find(v => v.currentSrc === src || v.src === src)) || list.map(v => [v, (area(v) + 1) * (v.paused ? 1 : 4)]).sort((a, b) => b[1] - a[1])[0]?.[0] || null;
  }

  /** On X every page is called after the site: the post the video is in says more. */
  function post(video) {
    if (!/^(?:www\.|mobile\.)?(?:x|twitter)\.com$/.test(location.hostname)) return null;
    const own = [...(video?.closest('article')?.querySelectorAll('a[href*="/status/"]') || [])].map(a => a.pathname), m = [...own, location.pathname].map(p => /^\/(\w{1,20})\/status\/(\d+)/.exec(p)).find(Boolean);
    return m && {name: `@${m[1]}_${m[2]}`, url: `https://x.com/${m[1]}/status/${m[2]}`};
  }
  function title() {
    const og = document.querySelector('meta[property="og:title"]')?.content?.trim(), t = (og || document.title || location.hostname).trim();
    // "Title | Site", "Title - Site": the last part goes when it is short.
    const m = /^(.{6,}?)\s+[|·–—-]\s+[^|·–—-]{1,24}$/.exec(t);
    return (m ? m[1] : t).slice(0, 110);
  }
  const heightOf = v => +(/x(\d+)$/i.exec(v.resolution || '') || [])[1] || 0;
  const label = (h, bandwidth) => h ? `${h}P` : bandwidth ? `${(bandwidth / 1e6).toFixed(1)} Mbps` : '原画质';
  const get = async url => { const r = await fetch(url, {signal: AbortSignal.timeout(12000)}); if (!r.ok) throw new Error(String(r.status)); return r.text(); };
  const LOCKED = '这个视频加密了，只能录 GIF。', LIVE = '直播没有整段的文件，可以录 GIF。';

  async function readList(url) {
    const text = await get(url);
    if (/\.mpd(?:$|[?#])/i.test(url)) {
      if (/<(?:\w+:)?ContentProtection\b/.test(text)) return {why: LOCKED};
      const mpd = S.parseMpd(text, url, {now: Date.now()});
      if (!mpd?.tracks?.length) return null;
      if (mpd.live) return {why: LIVE};
      const of = type => mpd.tracks.filter(t => t.type === type).sort((a, b) => b.bandwidth - a.bandwidth), v = of('video'), a = of('audio');
      const end = t => { const s = t.segments?.at(-1); return s ? s.start + s.duration : 0; };
      return {seconds: Math.max(0, ...mpd.tracks.map(end)), children: [],
        videos: v.map(t => ({h: t.height || 0, bandwidth: t.bandwidth, sound: a[0]?.bandwidth || 0, src: {type: 'mpd', url, video: t.id, audio: a[0]?.id || ''}})),
        audios: a.map(t => ({bandwidth: t.bandwidth, src: {type: 'mpd', url, audio: t.id}}))};
    }
    const list = S.parseM3u8(text, url);
    if (/#EXT-X-(?:SESSION-)?KEY:[^\n]*(?:SAMPLE-AES|KEYFORMAT="(?!identity)[^"]+")/i.test(text)) return {why: LOCKED};
    if (list?.kind === 'master') {
      const sound = v => list.renditions.find(r => r.type === 'AUDIO' && r.groupId === v.audio && r.url)?.url || '';
      const best = new Map();
      for (const v of [...list.variants].sort((a, b) => b.bandwidth - a.bandwidth)) { const k = heightOf(v) || v.bandwidth; if (!best.has(k)) best.set(k, v); }
      // One look into a stream: a live one has no end to save up to.
      const first = [...best.values()][0], inner = first && await get(first.url).then(t => S.parseM3u8(t, first.url), () => null);
      if (inner?.live) return {why: LIVE};
      const seconds = inner?.segments?.length ? inner.segments.at(-1).start + inner.segments.at(-1).duration : 0;
      const rows = [...best.values()].map(v => ({h: heightOf(v), bandwidth: v.bandwidth, sound: 0, src: {type: 'hls', url: v.url, audio: sound(v)}}));
      return {seconds, videos: rows, audios: rows.length ? [{bandwidth: 0, src: {type: 'hls', url: rows.at(-1).src.url, audio: rows.at(-1).src.audio}}] : [], children: [...list.variants, ...list.renditions].map(x => x.url).filter(Boolean)};
    }
    if (!list?.segments?.length) return null;
    if (list.live) return {why: LIVE};
    const last = list.segments.at(-1);
    return {seconds: last.start + last.duration, videos: [{h: 0, bandwidth: 0, sound: 0, src: {type: 'hls', url, audio: ''}}], audios: [{bandwidth: 0, src: {type: 'hls', url, audio: ''}}], children: []};
  }

  /** Of several playlists: the one as long as the video, and a master before its own parts. */
  async function playlist(video) {
    let why = '';
    const read = (await Promise.all([...seen.keys()].reverse().slice(0, 8).map(u => readList(u).then(r => r && {...r, url: u}, () => null)))).filter(Boolean);
    const parts = new Set(read.flatMap(r => r.children || [])), whole = read.filter(r => { if (r.why) why ||= r.why; return !r.why && r.videos.length && !parts.has(r.url); });
    const d = video?.duration, fits = whole.filter(r => !Number.isFinite(d) || !r.seconds || Math.abs(r.seconds - d) < Math.max(3, d * .03));
    return {list: fits.sort((a, b) => b.videos.length - a.videos.length)[0] || null, why};
  }

  function open(tab = 'video', src = '') {
    const video = find(src), from = post(video), name = from?.name || title(), site = location.hostname.replace(/^www\./, ''), now = video?.currentSrc || video?.src || '';
    const locked = !!video?.mediaKeys;
    const meta = {title: name, comment: from?.url || location.href.split('#')[0], cover: video?.poster || document.querySelector('meta[property="og:image"]')?.content || ''};
    const whole = r => !r || (r.start < .05 && r.end > (video?.duration || Infinity) - .05);
    const clip = r => !whole(r) ? `${name} ${core.clock(r.start).replace(/:/g, '.')}-${core.clock(r.end).replace(/:/g, '.')}` : name;
    const job = (kind, from, r, more) => ({kind, src: from, range: r, name: clip(r), meta, site, here: true, ...more});
    const gif = src => (r, g) => ({...job('gif', src, r), gif: {...g}, meta: undefined});
    root.__BTR_SAVE_PANEL__.open({
      key: `${now}|${location.href}`, title: name, sub: site, cover: '', video, more: false, seconds: video?.duration || 0,
      async load() {
        if (locked) return {videos: [], audios: [], extras: [], none: LOCKED, noAudio: LOCKED};
        if (/^https?:/.test(now) && !LIST.test(now)) {
          const ext = (FILE.exec(now) || [])[1]?.toLowerCase() || 'mp4', plain = !/^(mp4|m4v|mov)$/.test(ext), file = {type: 'url', url: now};
          const bytes = await fetch(now, {method: 'HEAD', signal: AbortSignal.timeout(5000)}).then(r => +r.headers.get('content-length') || 0, () => 0);
          return {
            videos: [{id: 'file', label: video.videoHeight ? `${video.videoHeight}P` : '原画质', note: ext.toUpperCase(), bytes, clip: plain ? false : undefined, job: r => r ? job('mp4', file, r) : job('file', file, undefined, {ext})}],
            audios: plain ? [] : [{id: 'sound', label: '原音轨', note: 'M4A', job: r => job('m4a', file, r)}], extras: [], screenFirst: true, gif: plain ? null : gif(file), noAudio: '这种格式拆不出单独的音轨。'
          };
        }
        let {list, why} = await playlist(video);
        // The browser lists a request once it is over; one that is still under way turns up a moment later.
        for (let n = 0, had = seen.size; n < 4 && !list && !why; n++) {
          await new Promise(r => setTimeout(r, 400));
          if (seen.size !== had) { had = seen.size; ({list, why} = await playlist(video)); }
        }
        if (!list) { const none = why || '没找到能直接存的文件。刷新页面、播放几秒再试，或者录 GIF。'; return {videos: [], audios: [], extras: [], none, noAudio: none}; }
        const seconds = list.seconds || video?.duration || 0;
        return {
          videos: list.videos.map((v, i) => ({id: i, label: label(v.h, v.bandwidth), bytes: core.bytesOf(seconds, v, {bandwidth: v.sound}), job: r => job('mp4', v.src, r)})),
          audios: list.audios.map((a, i) => ({id: i, label: a.bandwidth ? `${Math.round(a.bandwidth / 1000)}K` : '原音轨', note: 'M4A', bytes: core.bytesOf(seconds, a), job: r => job('m4a', a.src, r)})), extras: [],
          screenFirst: true, gif: gif([...list.videos].reverse().find(v => v.h >= 480)?.src || list.videos[0].src)
        };
      }
    }, video ? tab : 'video');
  }
  root.__BTR_SAVE_WEB__ = Object.freeze({open, find});
})(globalThis);
