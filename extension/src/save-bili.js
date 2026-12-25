/* 保存 on B 站: tells save-panel.js what this video has. Qualities come from the same request B 站's player makes
 * (x/player/wbi/playurl) with the viewer's own sign-in, so the list is what this account can play and nothing more.
 * 番剧 and 影视 are licensed programmes: there only a short GIF of the picture on screen is offered. */
(function (root) {
  'use strict';
  if (root.__BTR_SAVE_BILI__ || !root.__BTR_SAVE_PANEL__) return;
  const core = root.__BTR_SAVE_CORE__, feed = root.__BTR_FEED_CORE__, ai = root.__BTR_AI_CORE__, save = root.__BTR_SAVE__;
  const API = 'https://api.bilibili.com/x/';
  const https = u => String(u || '').replace(/^(?:http:)?\/\//, 'https://');
  const problem = (text, refused) => Object.assign(new Error(text), {refused: !!refused});

  async function api(url) {
    let r, j;
    try { r = await fetch(url, {credentials: 'include', signal: AbortSignal.timeout(12000)}); } catch (_) { throw problem('没连上 B 站，检查一下网络。'); }
    // Risk control: stop here, no retries and no workarounds.
    if (r.status === 412 || r.status === 429) throw problem('B 站暂时拒绝了请求，过一会儿再试。', true);
    try { j = await r.json(); } catch (_) { throw problem('B 站返回的内容看不懂。'); }
    if (j?.code === -352 || j?.code === -412) throw problem('B 站暂时拒绝了请求，过一会儿再试。', true);
    return j;
  }
  let keys = null;
  async function wbiKeys() {
    if (keys) return keys;
    try {
      const {flowWbiKeys: c} = await chrome.storage.local.get('flowWbiKeys');
      if (c && Date.now() - c.at < 12 * 3600000 && /^[0-9a-f]{32}$/.test(c.img) && /^[0-9a-f]{32}$/.test(c.sub)) return (keys = {img: c.img, sub: c.sub});
    } catch (_) {}
    const k = feed.keysFromNav(await api(feed.NAV));
    if (!k) throw problem('没拿到 B 站的签名密钥，过一会儿再试。');
    chrome.storage.local.set({flowWbiKeys: {...k, at: Date.now()}}).catch(() => {});
    return (keys = k);
  }

  const player = () => document.querySelector('.bpx-player-container video, .bilibili-player-video video, video');
  const episode = () => /\/bangumi\/play\//.test(location.pathname);
  /** The video of this page; in a list it is the one playing now. */
  function here() {
    const v = ai.parseVideoUrl(location.href);
    if (v?.bvid || v?.aid) return v;
    const link = document.querySelector('meta[itemprop="url"],link[rel="canonical"]'), at = ai.parseVideoUrl(link?.content || link?.href || '');
    return at || null;
  }
  const pick = async () => core.settings(await chrome.storage.sync.get(core.defaults));

  async function playurl(d, cid, codec) {
    const r = await api(`${API}player/wbi/playurl?${feed.signWbi({bvid: d.bvid, avid: d.aid, cid, qn: 127, fnval: 4048, fnver: 0, fourk: 1}, await wbiKeys())}`);
    if (r?.code !== 0) throw problem(r?.message ? `B 站没给播放地址：${r.message}` : 'B 站没给播放地址。');
    return {...core.streams(r.data, codec), raw: r.data};
  }

  async function info(v) {
    const r = await api(`${API}web-interface/view?${v.bvid ? `bvid=${v.bvid}` : `aid=${v.aid}`}`), d = r?.data;
    if (r?.code !== 0 || !d?.bvid) throw problem(r?.message ? `没拿到视频信息：${r.message}` : '没拿到视频信息。');
    const pages = Array.isArray(d.pages) && d.pages.length ? d.pages : [{cid: d.cid, page: 1, part: '', duration: d.duration}];
    return {bvid: d.bvid, aid: d.aid, title: String(d.title || ''), owner: String(d.owner?.name || ''), desc: String(d.desc || ''), date: Number(d.pubdate) > 0 ? new Date(d.pubdate * 1000) : null, cover: https(d.pic), pages, page: pages[v.p - 1] || pages[0], exclusive: d.is_upower_exclusive === true && d.is_upower_play !== true};
  }
  const nameOf = (d, page) => d.pages.length > 1 ? `${d.title} - P${String(page.page).padStart(2, '0')}${page.part && page.part !== d.title ? ` ${page.part}` : ''}` : d.title;
  const metaOf = (d, page) => ({title: nameOf(d, page), artist: d.owner, comment: `https://www.bilibili.com/video/${d.bvid}/${page.page > 1 ? `?p=${page.page}` : ''}`, cover: d.cover});
  const clipName = (name, r) => r ? `${name} ${core.clock(r.start).replace(/:/g, '.')}-${core.clock(r.end).replace(/:/g, '.')}` : name;
  const plain = t => t && {urls: t.urls, init: t.init, index: t.index, codecs: t.codecs, bandwidth: t.bandwidth};

  function open(tab = 'video') {
    const video = player();
    if (episode()) {
      const title = document.querySelector('h1,[class*=mediainfo_mediaTitle]')?.textContent?.trim() || document.title.replace(/[-_].*$/, '').trim();
      return root.__BTR_SAVE_PANEL__.open({key: location.pathname, title, sub: '番剧和影视可以录 GIF', video, more: false, seconds: video?.duration || 0,
        load: async () => ({videos: [], audios: [], extras: [], none: '番剧和影视有版权保护，这里只能录 GIF。', noAudio: '番剧和影视有版权保护，这里只能录 GIF。'})}, 'gif');
    }
    const v = here();
    if (!v) return null;
    const box = {title: document.querySelector('h1.video-title,.video-info-title,h1')?.textContent?.trim() || document.title.replace(/_哔哩哔哩.*$/, ''), sub: '', cover: '', parts: 0};
    let ready = null;
    const first = () => ready ||= info(v).catch(e => { ready = null; throw e; });
    const source = {
      key: `${v.bvid || v.aid}:${v.p}`, get title() { return box.title; }, get sub() { return box.sub; }, get cover() { return box.cover; }, get parts() { return box.parts; }, video, seconds: video?.duration || 0,
      async load() {
        const d = await first(), {page} = d, name = nameOf(d, page), meta = metaOf(d, page), {saveCodec} = await pick();
        if (d.exclusive) throw problem('这是充电专属视频，没有权限就存不了。');
        const s = await playurl(d, page.cid, saveCodec), seconds = s.seconds || page.duration, sound = s.audios.find(a => a.id < 30250 || a.id === 30280) || s.audios[0];
        const signedIn = /(?:^|;\s*)DedeUserID=\d+/.test(document.cookie);
        const job = (kind, src, range, extra) => ({kind, src, range, name: clipName(name, range), meta, site: 'bili', ...extra});
        // A GIF comes from H.264 when there is one: every machine decodes it.
        const forGif = [...s.videos].reverse().map(q => q.list.find(t => core.codecKind(t.codecs) === 'avc') || q).find(t => t.width >= 640) || s.videos[0];
        const soft = u => api(u).catch(() => null), [p2, dm] = await Promise.all([soft(`${API}player/wbi/v2?${feed.signWbi({aid: d.aid, bvid: d.bvid, cid: page.cid}, await wbiKeys())}`), soft(`${API}v2/dm/view?aid=${d.aid}&oid=${page.cid}&type=1`)]);
        const subs = ai.subtitleList([p2?.data?.subtitle?.subtitles, dm?.data?.subtitle?.subtitles], d.aid, String(page.cid));
        const file = (ext, url, label) => ({kind: 'file', src: {type: 'url', url}, name: label ? `${name} ${label}` : name, ext, site: 'bili'});
        const words = (ext, mime, text, label) => save.start({kind: 'file', src: {type: 'text', text, mime}, name: label ? `${name}.${label}` : name, ext, site: 'bili'});
        const made = async (what, why, run) => { try { await run(); } catch (e) { save.failed(what, /[一-龥]/.test(e?.message) ? e.message : why, () => made(what, why, run)); } };
        const danmaku = async () => { const r = await fetch(`https://comment.bilibili.com/${page.cid}.xml`, {signal: AbortSignal.timeout(20000)}); if (!r.ok) throw problem('没拿到弹幕。'); return r.text(); };
        const chapters = (Array.isArray(p2?.data?.view_points) ? p2.data.view_points : []).map(c => ({t: Number(c?.from) || 0, title: String(c?.content || '').trim()}));
        const linesOf = async x => { const r = await fetch(x.url, {credentials: 'omit', signal: AbortSignal.timeout(20000)}); if (!r.ok) throw problem('没拿到字幕，刷新页面再试。'); return r.json(); };
        /** 视频笔记: what it is, its chapters and what is said, in the format 存文章 writes. */
        const note = async () => {
          const sub = ai.pickSubtitle(subs), lines = sub ? ai.subtitleLines(await linesOf(sub)) : [], pad = n => String(n).padStart(2, '0');
          const text = core.videoNote({title: meta.title, owner: d.owner, url: meta.comment, date: d.date ? `${d.date.getFullYear()}-${pad(d.date.getMonth() + 1)}-${pad(d.date.getDate())}` : '', seconds, cover: d.cover, desc: d.desc, chapters, lines});
          await save.start({kind: 'file', src: {type: 'text', text, mime: 'text/markdown'}, name, ext: 'md', site: 'bili'});
        };
        const has = [chapters.length ? '章节' : '', subs.length ? '字幕' : ''].filter(Boolean).join('和');
        const got = {
          videos: s.videos.map(q => ({id: q.id, label: q.label, note: [q.codec, q.id < 116 && q.fps > 45 ? `${Math.round(q.fps)} 帧` : ''].filter(Boolean).join(' · '), bytes: core.bytesOf(seconds, q, sound), job: r => job('mp4', {type: 'dash', video: plain(q), audio: plain(sound)}, r)})),
          audios: s.audios.map(a => ({id: a.id, label: a.label, note: a.id === 30251 ? 'FLAC' : a.id === 30250 ? 'E-AC-3' : 'AAC', bytes: core.bytesOf(seconds, a), job: r => job('m4a', {type: 'dash', audio: plain(a)}, r)})),
          gif: forGif ? (r, g) => ({...job('gif', {type: 'dash', video: plain(forGif)}, r), gif: {...g}, meta: undefined}) : null,
          extras: [
            {icon: 'text', label: `视频笔记${has ? ` · 带${has}` : ''}`, note: 'Markdown', run: () => made(`${name}.md`, '没整理成，刷新页面再试。', note)},
            {icon: 'image', label: '封面', note: '原图', job: file((/\.(png|webp|gif)$/i.exec(d.cover) || [])[1] || 'jpg', d.cover, '封面')},
            ...subs.map((x, i) => ({icon: 'text', fold: i && x.ai && !/zh/.test(x.lan) && '字幕 · 自动翻译的其他语言', label: `字幕 · ${x.label || x.lan}`, note: 'SRT', run: () => made(`${name}.${x.lan}.srt`, '没拿到字幕，刷新页面再试。', async () => { const lines = (await linesOf(x)).body; if (!lines?.length) throw problem('这份字幕是空的。'); return words('srt', 'text/srt', core.toSRT(lines), x.lan); })})),
            {icon: 'danmaku', label: '弹幕字幕', note: 'ASS', run: () => made(`${name}.弹幕.ass`, '没拿到弹幕，过一会儿再试。', async () => { const list = core.parseDanmaku(await danmaku()); if (!list.length) throw problem('这个视频还没有弹幕。'); return words('ass', 'text/x-ssa', core.toASS(list, {title: name}), '弹幕'); })},
            {icon: 'danmaku', label: '弹幕原文件', note: 'XML', job: file('xml', `https://comment.bilibili.com/${page.cid}.xml`)}
          ],
          note: signedIn ? '' : '登录后能存更高的清晰度。',
          all: async (id, list = d.pages) => {
            const missed = [];
            let why = '';
            for (const [i, pg] of list.entries()) {
              try {
                const t = pg.cid === page.cid ? s : await playurl(d, pg.cid, saveCodec), q = t.videos.find(x => x.id <= id) || t.videos.at(-1), a = t.audios.find(x => x.id < 30250 || x.id === 30280) || t.audios[0];
                await save.start({kind: 'mp4', src: {type: 'dash', video: plain(q), audio: plain(a)}, name: nameOf(d, pg), meta: metaOf(d, pg), site: 'bili'});
              } catch (e) {
                why = /[一-龥]/.test(e?.message) ? e.message : '没读到播放地址。';
                // Turned away: asking for the other parts would only make it worse.
                if (e?.refused) { missed.push(...list.slice(i)); break; }
                missed.push(pg);
              }
              await new Promise(r => setTimeout(r, 600));
            }
            if (missed.length) save.failed(d.title, `${missed.slice(0, 4).map(p => `P${p.page}`).join('、')}${missed.length > 4 ? ` 等 ${missed.length} 个` : ''}没存下来。${why}`, () => got.all(id, missed));
          }
        };
        return got;
      }
    };
    // The names are on the page already; the cover and the parts take one request, asked before the panel is drawn.
    return first().then(d => { box.title = nameOf(d, d.page); box.sub = [d.owner, core.clock(d.page.duration)].filter(Boolean).join(' · '); box.cover = `${d.cover}@320w_200h_1c.webp`; box.parts = d.pages.length; }, () => {}).then(() => root.__BTR_SAVE_PANEL__.open(source, tab));
  }

  root.__BTR_SAVE_BILI__ = Object.freeze({open});
})(globalThis);
