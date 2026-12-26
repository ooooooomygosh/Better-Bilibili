/* 保存: the parts with no browser in them. File names, what a job may contain, B 站's quality names, danmaku → ASS,
 * subtitles → SRT, and how big a GIF will be. Used by the pages, the service worker and the workshop. */
(function (root) {
  'use strict';

  const KINDS = ['file', 'mp4', 'm4a', 'gif'];
  const defaults = Object.freeze({saveFolder: false, saveAsk: false, saveCodec: 'avc'});
  const settings = (raw = {}) => ({saveFolder: raw.saveFolder === true, saveAsk: raw.saveAsk === true, saveCodec: ['avc', 'hevc', 'av1'].includes(raw.saveCodec) ? raw.saveCodec : 'avc'});

  /* ---------- file names ---------- */
  /** A name every system accepts: no path or reserved characters, no leading dots, at most 120 characters. */
  function fileName(text, fallback = '视频') {
    const s = String(text ?? '').normalize('NFC')
      .replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff]/g, '')
      .replace(/[\\/:*?"<>|]/g, m => ({':': '：', '?': '？', '"': '”', '/': '／', '|': '｜', '*': '＊', '<': '〈', '>': '〉', '\\': '＼'}[m]))
      .replace(/~(?=\.|$)/g, '').replace(/\s+/g, ' ').trim();
    const cut = [...s].slice(0, 120).join('').replace(/^[.\s]+|[.\s]+$/g, '');
    return !cut ? fallback : /^(con|prn|aux|nul|com\d|lpt\d)$/i.test(cut) ? `${cut}_` : cut;
  }
  const EXT = {mp4: 'mp4', m4a: 'm4a', gif: 'gif'};
  const extOf = job => {
    const e = String(job.ext || EXT[job.kind] || '').toLowerCase();
    return /^[a-z0-9]{1,5}$/.test(e) ? e : EXT[job.kind] || 'bin';
  };
  const pathOf = (job, s = defaults) => `${s.saveFolder ? '哔哩节流阀/' : ''}${fileName(job.name)}.${extOf(job)}`;

  /* ---------- jobs ---------- */
  const text = (v, n) => typeof v === 'string' ? v.slice(0, n) : '';
  const num = (v, lo, hi) => { const n = Number(v); return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : null; };
  const web = u => { try { const x = new URL(u); return /^https?:$/.test(x.protocol) && u.length < 8192 ? x.href : ''; } catch (_) { return ''; } };
  const span = r => { const m = /^(\d{1,15})-(\d{1,15})$/.exec(r || ''); return m && +m[2] > +m[1] ? r : ''; };
  const track = t => {
    const urls = (Array.isArray(t?.urls) ? t.urls : []).map(web).filter(Boolean).slice(0, 6);
    return urls.length ? {urls, init: span(t.init), index: span(t.index), codecs: text(t.codecs, 60), bandwidth: num(t.bandwidth, 0, 1e9) || 0} : null;
  };
  /** A job as the rest of the code may use it, rebuilt field by field from what a page sent; or null. */
  function cleanJob(raw) {
    if (!raw || typeof raw !== 'object' || !KINDS.includes(raw.kind)) return null;
    const s = raw.src || {}, type = s.type;
    let src = null;
    if (type === 'url') { const url = web(s.url); if (url) src = {type, url}; }
    else if (type === 'dash') { const video = track(s.video), audio = track(s.audio); if (video || audio) src = {type, video, audio}; }
    else if (type === 'hls' || type === 'mpd') { const url = web(s.url); if (url) src = {type, url, audio: type === 'hls' ? web(s.audio) : text(s.audio, 200), video: text(s.video, 200)}; }
    else if (type === 'frames') src = {type, count: num(s.count, 1, 900) || 1, delay: num(s.delay, 20, 1000) || 100};
    else if (type === 'text' && raw.kind === 'file') src = {type, text: text(s.text, 32 << 20), mime: /^text\/[\w.+-]+$/.test(s.mime) ? s.mime : 'text/plain'};
    if (!src || (raw.kind === 'file' && !['url', 'text'].includes(type))) return null;
    const a = num(raw.range?.start, 0, 1e6), b = num(raw.range?.end, 0, 1e6);
    const job = {kind: raw.kind, src, name: fileName(raw.name), ext: '', site: text(raw.site, 120), page: web(raw.page)};
    job.ext = extOf({...raw, ext: text(raw.ext, 8)});
    if (a != null && b != null && b - a >= .05) job.range = {start: a, end: b};
    if (raw.kind === 'gif') job.gif = {width: Math.round(num(raw.gif?.width, 64, 1280) || 480), fps: num(raw.gif?.fps, 0, 30) || 0, caption: text(raw.gif?.caption, 80).trim()};
    if (raw.meta && typeof raw.meta === 'object') job.meta = {title: text(raw.meta.title, 300), artist: text(raw.meta.artist, 120), comment: text(raw.meta.comment, 300), cover: web(raw.meta.cover)};
    return job;
  }

  /* ---------- sizes ---------- */
  function sizeText(bytes) {
    const n = Number(bytes) || 0;
    return n <= 0 ? '' : n < 1e6 ? `${Math.max(1, Math.round(n / 1e3))} KB` : n < 1e9 ? `${n < 1e7 ? (n / 1e6).toFixed(1).replace(/\.0$/, '') : Math.round(n / 1e6)} MB` : `${(n / 1e9).toFixed(2)} GB`;
  }
  const clock = t => { const s = Math.max(0, Math.floor(t)), h = Math.floor(s / 3600), p = n => String(n).padStart(2, '0'); return `${h ? `${h}:` : ''}${h ? p(Math.floor(s / 60) % 60) : Math.floor(s / 60)}:${p(s % 60)}`; };
  /** "1:02:03", "2:03.5", "95" → seconds; NaN for anything else. */
  const parseClock = v => { const m = /^\s*(?:(?:(\d+)[:：])?(\d+)[:：])?(\d+(?:\.\d+)?)\s*$/.exec(String(v)); return m ? (+m[1] || 0) * 3600 + (+m[2] || 0) * 60 + +m[3] : NaN; };
  /** A rough range for the size of a GIF: how much changes from frame to frame decides, and that is not known yet. */
  function gifSize({width, height, fps, seconds}) {
    const px = width * height * Math.max(1, fps * seconds);
    return {low: px * .1, high: px * .5};
  }
  const evenBox = (w, h, width) => { const k = Math.min(1, width / w, 1920 / h); return {width: Math.max(2, Math.round(w * k)), height: Math.max(2, Math.round(h * k))}; };

  /* ---------- B 站 ---------- */
  const QUALITY = {127: '8K', 126: '杜比视界', 125: 'HDR', 120: '4K', 116: '1080P 60 帧', 112: '1080P 高码率', 80: '1080P', 74: '720P 60 帧', 64: '720P', 32: '480P', 16: '360P', 6: '240P'};
  const AUDIO = {30280: '192K', 30232: '132K', 30216: '64K', 30250: '杜比全景声', 30251: 'Hi-Res 无损'};
  const codecKind = c => /^avc/.test(c) ? 'avc' : /^(hev|hvc|dvh)/.test(c) ? 'hevc' : /^av01/.test(c) ? 'av1' : '';
  const CODEC = {avc: 'H.264', hevc: 'HEVC', av1: 'AV1'};
  const spec = (t, id) => {
    const base = t.segment_base || t.SegmentBase || {};
    return {id, urls: [t.base_url || t.baseUrl, ...(t.backup_url || t.backupUrl || [])].filter(Boolean), codecs: t.codecs || '', bandwidth: t.bandwidth || 0,
      init: base.initialization || base.Initialization || '', index: base.index_range || base.indexRange || '', width: t.width || 0, height: t.height || 0, fps: Number(t.frame_rate || t.frameRate) || 0};
  };
  /** x/player/wbi/playurl → {videos: one per quality in the wanted codec (or the next best), audios, seconds}. */
  function streams(data, prefer = 'avc') {
    const dash = data?.dash;
    if (!dash) return {videos: [], audios: [], seconds: 0};
    const order = [prefer, 'avc', 'hevc', 'av1'], byId = new Map();
    for (const v of dash.video || []) { const t = spec(v, v.id); if (t.urls.length) byId.set(v.id, [...(byId.get(v.id) || []), t]); }
    const videos = [...byId].sort((a, b) => b[0] - a[0]).map(([id, list]) => {
      const best = order.map(k => list.find(t => codecKind(t.codecs) === k)).find(Boolean) || list[0];
      return {...best, label: QUALITY[id] || `${best.height}P`, codec: CODEC[codecKind(best.codecs)] || '', list};
    });
    const raw = [...(dash.flac?.audio ? [dash.flac.audio] : []), ...(dash.dolby?.audio || []), ...[...(dash.audio || [])].sort((a, b) => b.id - a.id)];
    const audios = raw.map(a => ({...spec(a, a.id), label: AUDIO[a.id] || `${Math.round((a.bandwidth || 0) / 1000)}K`})).filter(a => a.urls.length);
    return {videos, audios, seconds: Number(dash.duration) || (Number(data.timelength) || 0) / 1000};
  }
  const bytesOf = (seconds, ...tracks) => tracks.reduce((n, t) => n + (t?.bandwidth || 0) / 8 * seconds, 0);

  /** Subtitle lines [{from, to, content}] → SRT. */
  function toSRT(lines) {
    const t = s => { const ms = Math.max(0, Math.round(s * 1000)), p = (n, w) => String(n).padStart(w, '0'); return `${p(Math.floor(ms / 3600000), 2)}:${p(Math.floor(ms / 60000) % 60, 2)}:${p(Math.floor(ms / 1000) % 60, 2)},${p(ms % 1000, 3)}`; };
    return lines.filter(l => l && String(l.content || '').trim()).map((l, i) => `${i + 1}\r\n${t(+l.from)} --> ${t(Math.max(+l.to, +l.from + .1))}\r\n${String(l.content).replace(/\r?\n/g, '\r\n').trim()}\r\n`).join('\r\n');
  }

  /** B 站's danmaku XML → [{time, mode, size, color, text}]. */
  function parseDanmaku(xml) {
    const decode = s => s.replace(/&(#x?[\da-f]+|lt|gt|amp|quot|apos);/gi, (m, e) => e[0] === '#' ? String.fromCodePoint(Math.min(0x10ffff, /^#x/i.test(e) ? parseInt(e.slice(2), 16) : +e.slice(1)) || 32) : {lt: '<', gt: '>', amp: '&', quot: '"', apos: "'"}[e.toLowerCase()]);
    return [...String(xml).matchAll(/<d p="([^"]*)"[^>]*>([^<]*)<\/d>/g)].map(m => {
      const p = m[1].split(',');
      return {time: +p[0], mode: +p[1], size: +p[2] || 25, color: +p[3] || 0xffffff, text: decode(m[2])};
    }).filter(d => Number.isFinite(d.time) && d.text.trim());
  }
  /** Danmaku as an ASS subtitle a desktop player can show: scrolling, top and bottom ones in lanes that never overlap;
   * what no longer fits on the screen at that moment is left out, as in B 站's own player. */
  function toASS(list, {width = 1920, height = 1080, font = 'PingFang SC, Microsoft YaHei', size = 46, area = .75, roll = 10, hold = 5, title = ''} = {}) {
    const lineHeight = Math.round(size * 1.25), lanes = Math.max(1, Math.floor(height * area / lineHeight)), rolling = Array(lanes).fill(null), top = Array(lanes).fill(0), bottom = Array(lanes).fill(0);
    const wide = s => [...s].reduce((n, c) => n + (c.codePointAt(0) < 0x2e80 ? .56 : 1), 0);
    const t = s => { const cs = Math.max(0, Math.round(s * 100)), p = n => String(n).padStart(2, '0'); return `${Math.floor(cs / 360000)}:${p(Math.floor(cs / 6000) % 60)}:${p(Math.floor(cs / 100) % 60)}.${p(cs % 100)}`; };
    const events = [];
    for (const d of [...list].sort((a, b) => a.time - b.time)) {
      const body = d.text.replace(/[\r\n]+/g, ' ').replace(/\\/g, '＼').replace(/[{}]/g, m => m === '{' ? '｛' : '｝');
      const fs = Math.round(size * (d.size <= 18 ? .72 : d.size >= 36 ? 1.3 : 1)), w = Math.ceil(wide(body) * fs);
      const rgb = d.color & 0xffffff, bgr = ((rgb & 255) << 16 | rgb & 0xff00 | rgb >> 16).toString(16).padStart(6, '0').toUpperCase();
      const style = `${fs === size ? '' : `\\fs${fs}`}${rgb === 0xffffff ? '' : `\\c&H${bgr}&`}`;
      if (d.mode === 4 || d.mode === 5) {
        const used = d.mode === 5 ? top : bottom, lane = used.findIndex(end => end <= d.time);
        if (lane < 0) continue;
        used[lane] = d.time + hold;
        events.push([d.time, d.time + hold, `{\\an${d.mode === 5 ? 8 : 2}\\pos(${width / 2},${d.mode === 5 ? lane * lineHeight : height - lane * lineHeight})${style}}${body}`]);
      } else if (d.mode === 1 || d.mode === 6) {
        // Free: the one before has fully entered, and will have left before this faster (longer) one catches up.
        const speed = (width + w) / roll, lane = rolling.findIndex(r => !r || (r.in <= d.time && r.out <= d.time + width / speed));
        if (lane < 0) continue;
        rolling[lane] = {in: d.time + w / speed, out: d.time + roll};
        const y = lane * lineHeight, [a, b] = d.mode === 1 ? [width, -w] : [-w, width];
        events.push([d.time, d.time + roll, `{\\an7\\move(${a},${y},${b},${y})${style}}${body}`]);
      }
    }
    return `[Script Info]\nTitle: ${String(title).replace(/[\r\n]+/g, ' ')}\nScriptType: v4.00+\nPlayResX: ${width}\nPlayResY: ${height}\nWrapStyle: 2\nScaledBorderAndShadow: yes\n\n[V4+ Styles]\n` +
      'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding\n' +
      `Style: D,${font.split(',')[0].trim()},${size},&H20FFFFFF,&H20FFFFFF,&H60000000,&H60000000,0,0,0,0,100,100,0,0,1,1.6,0,7,0,0,0,1\n\n[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\n` +
      events.map(([a, b, s]) => `Dialogue: 0,${t(a)},${t(b)},D,,0,0,0,,${s}`).join('\n') + '\n';
  }

  /* ---------- 视频笔记 ---------- */
  /** Subtitle lines → paragraphs: a pause, a stop after a few lines, or a new chapter begins the next one. Lines without
   * punctuation (speech recognition) are kept apart by a space. */
  function paragraphs(lines, marks = []) {
    const out = [], cuts = [...marks].sort((a, b) => a - b);
    let p = null, end = 0;
    for (const l of lines) {
      const long = p ? p.text.length : 0, cut = p && cuts.some(c => c > p.from + .5 && c <= l.from + .5);
      if (!p || cut || l.from - end >= 3 || long >= 160 || l.from - p.from >= 60 || (long >= 70 && /[。！？.!?…]$/.test(p.text))) out.push(p = {from: l.from, text: l.text});
      else p.text += `${/[\p{P}]$/u.test(p.text) && !/[\w.,!?;:]$/.test(p.text) ? '' : ' '}${l.text}`;
      end = l.to;
    }
    return out;
  }
  /** A video as Markdown: what it is, its chapters and what is said, every time a link into the video. The front matter is
   * the one 存文章 writes (reader-doc.js). `lines`: {from, to, text}; `chapters`: {t, title}. */
  function videoNote({title, owner = '', site = '哔哩哔哩', url, date = '', seconds = 0, cover = '', desc = '', chapters = [], lines = []}, now = new Date()) {
    const p2 = n => String(n).padStart(2, '0'), day = `${now.getFullYear()}-${p2(now.getMonth() + 1)}-${p2(now.getDate())}`, safe = s => String(s).replace(/[\\`*[\]<]/g, '\\$&');
    const at = t => `[${clock(t)}](${url}${url.includes('?') ? '&' : '?'}t=${Math.floor(t)})`;
    const yaml = [['title', title], ['author', owner], ['published', date], ['source', url], ['site', site], ['duration', seconds > 0 ? clock(seconds) : ''], ['saved', day]].filter(([, v]) => v).map(([k, v]) => `${k}: ${/^\d{4}-\d\d-\d\d$/.test(v) ? v : JSON.stringify(v)}`);
    const list = [...chapters].filter(c => c.title && c.t >= 0).sort((a, b) => a.t - b.t), said = paragraphs(lines, list.map(c => c.t)), para = p => `${at(p.from)} ${safe(p.text)}`;
    const out = [`---\n${yaml.join('\n')}\n---`, `# ${safe(title)}`];
    if (cover) out.push(`![封面](${cover})`);
    // Many uploaders leave '-' there, or write the title again.
    if (!['', '-', title.trim()].includes(desc.trim())) out.push(desc.trim().split(/\r?\n/).map(l => l.trim() ? `> ${safe(l.trim())}  ` : '>').join('\n').replace(/ +$/, ''));
    if (!list.length) { if (said.length) out.push('## 字幕', ...said.map(para)); }
    else {
      out.push(...said.filter(p => p.from < list[0].t - .5).map(para));
      list.forEach((c, i) => out.push(`## ${at(c.t)} ${safe(c.title)}`, ...said.filter(p => p.from >= c.t - .5 && p.from < (list[i + 1]?.t ?? Infinity) - .5).map(para)));
    }
    return `${out.join('\n\n')}\n`;
  }

  const api = Object.freeze({KINDS, defaults, settings, fileName, extOf, pathOf, cleanJob, sizeText, clock, parseClock, gifSize, evenBox, QUALITY, streams, codecKind, bytesOf, toSRT, parseDanmaku, toASS, paragraphs, videoNote});
  root.__BTR_SAVE_CORE__ = api;
  if (typeof module === 'object' && module.exports) module.exports = api;
})(globalThis);
