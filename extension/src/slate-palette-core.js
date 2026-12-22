/* BiliThrottle 场记 (Slate) command palette — pure logic: the command list, fuzzy ranking (Chinese substrings plus
 * a short hand-written pinyin list per command, no pinyin library), what a query is asking for, which key presses
 * belong to a text field, and the two local histories. No DOM, no chrome.*: loaded by slate-palette.js and node tests.
 */
(function (root) {
  'use strict';

  const ALL = Object.freeze(['home', 'watch', 'other']);
  const RECENT_CAP = 30, QUERY_CAP = 8;
  const SEARCH = 'https://search.bilibili.com/all?keyword=', SEARCH_UP = 'https://search.bilibili.com/upuser?keyword=';

  /* kinds: page kinds it shows on; needs: a key of ctx.has that must be true; url: fixed destination. */
  const COMMANDS = Object.freeze([
    {id: 'ask', title: '找一批', sub: '说说想看什么，从 B 站搜一批放到首页', icon: 'ask', kinds: ['home'], needs: 'aiFeed',
      keywords: ['找一批', '想看', '来点', '推荐', '换口味', 'zyp', 'zhaoyipi', 'xk', 'tj', 'tuijian', 'ask']},
    {id: 'cinema', title: '进入影院模式', sub: '保持放大，按 Esc 退出', icon: 'cinema', kinds: ['watch', 'other'], needs: 'cinema',
      keywords: ['影院', '影院模式', '电影模式', '剧院模式', '宽屏', '开电影模式', '开影院模式', '打开影院模式', '退出影院', 'yy', 'dianying', 'cinema', 'theater', 'theatre']},
    {id: 'dark', title: '切换深色', sub: '改的是扩展设置里的深浅色', icon: 'moon', kinds: ALL,
      keywords: ['深色', '浅色', '暗色', '夜间', '夜间模式', '黑色', '主题', '换肤', 'qhsh', 'sh', 'ys', 'yj', 'zt', 'shense', 'yejian', 'dark', 'light', 'theme']},
    {id: 'cinemaSize', title: '影院画面大小', sub: '按窗口自动适配，或缩小到 90%、80%', icon: 'cinema', kinds: ['watch'], needs: 'lighting',
      keywords: ['影院大小', '画面大小', '视频大小', '调整画面', '画幅', '影院缩放', '比例', '自动适配', '缩放', 'size', 'zoom']},
    {id: 'immersion', title: '开启自动沉浸', sub: '播放时静置 3 秒进入影院，移动鼠标恢复', icon: 'immersion', kinds: ['watch'], needs: 'lighting',
      keywords: ['沉浸', '沉浸模式', '自动沉浸', '自动隐藏', '专注播放', 'zen', 'immersive']},
    {id: 'glow', title: '开启环境光', sub: '在播放器四周铺一层柔光，暂停后渐暗', icon: 'glow', kinds: ['watch'], needs: 'lighting',
      keywords: ['画面取色', '封面取色', '环境光', '氛围光', '流光', '背光', 'ambilight', 'ambient', 'glow']},
    {id: 'later', title: '打开稍后再看', sub: '', icon: 'later', kinds: ALL, url: 'https://www.bilibili.com/watchlater/#/list',
      keywords: ['稍后再看', '稍后', '待看', '以后看', '晚点看', 'dkshzk', 'shzk', 'sh', 'dk', 'shaohou', 'later', 'watchlater']},
    {id: 'fav', title: '打开收藏', sub: '', icon: 'star', kinds: ALL,
      keywords: ['收藏', '收藏夹', '我的收藏', 'dksc', 'sc', 'scj', 'shoucang', 'fav', 'favorite']},
    {id: 'history', title: '历史记录', sub: '', icon: 'clock', kinds: ALL, url: 'https://www.bilibili.com/history',
      keywords: ['历史', '看过', '观看记录', '浏览记录', 'lsjl', 'ls', 'gkjl', 'lishi', 'history']},
    {id: 'quick', title: '打开快捷面板', sub: '首页、净化、播放的开关都在这里', icon: 'panel', kinds: ALL, needs: 'quick',
      keywords: ['快捷面板', '面板', '设置', '开关', '节流阀', 'dkkjmb', 'kjmb', 'kj', 'mb', 'sz', 'kuaijie', 'shezhi', 'settings', 'panel']},
    {id: 'save', title: '保存这个视频', sub: '视频、音频、封面、字幕和弹幕', icon: 'save', kinds: ['watch'], needs: 'save',
      keywords: ['保存', '下载', '下载视频', '音频', '封面', '字幕', '弹幕', 'mp4', 'mp3', 'bc', 'xz', 'baocun', 'xiazai', 'save', 'download']},
    {id: 'gif', title: '录一段 GIF', sub: '选一段画面，做成动图', icon: 'gif', kinds: ['watch', 'other'], needs: 'gif',
      keywords: ['动图', 'gif', '录制', '表情包', '截取', 'dt', 'lz', 'dongtu', 'luzhi']},
    {id: 'layout', title: '调整视频页布局', sub: '隐藏、排序、调宽度', icon: 'layout', kinds: ['watch'], needs: 'studio',
      keywords: ['布局', '排版', '侧栏', '宽度', '工作台', 'tzbj', 'bj', 'buju', 'layout']},
    {id: 'brief', title: 'AI 速览这个视频', sub: '要点和章节', icon: 'doc', kinds: ['watch'], needs: 'ai',
      keywords: ['速览', '总结', '摘要', '概括', '要点', '字幕', 'AI', 'ai', 'sl', 'zj', 'zy', 'sulan', 'zongjie', 'summary']},
    {id: 'classic', title: '用回原版', sub: '关掉场记，换回 B 站原来的样子', icon: 'undo', kinds: ALL,
      keywords: ['原版', '旧版', '老样子', '还原', '恢复', '关闭场记', '场记', 'yhyb', 'yb', 'jb', 'yuanban', 'classic', 'off']}
  ].map(c => Object.freeze({...c, keywords: Object.freeze(c.keywords)})));

  const GROUPS = Object.freeze({ask: '找一批', search: '搜索', recent: '最近看过', up: 'UP 主', queries: '最近搜过', cmd: '命令', jump: '直达', look: '外观', focus: '专注观影'});
  const SCOPES = Object.freeze({all: '全部', video: '视频', up: 'UP 主', cmd: '命令'});
  const IN_SCOPE = {all: ['ask', 'search', 'recent', 'up', 'queries', 'cmd'], video: ['ask', 'search', 'recent', 'queries'], up: ['search', 'up'], cmd: ['cmd', 'look', 'focus']};

  /** What people see: whitespace collapsed. */
  const tidy = q => String(q ?? '').replace(/\s+/g, ' ').trim();
  /** What we compare: also full-width folded and lower-cased. */
  const norm = q => tidy(String(q ?? '').normalize('NFKC')).toLowerCase();

  /** Commands that apply to this page, with the dark command named for where it will go. */
  function commands(ctx = {}) {
    const kind = ALL.includes(ctx.kind) ? ctx.kind : 'other', has = ctx.has || {};
    return COMMANDS.filter(c => c.kinds.includes(kind) && (!c.needs || has[c.needs])).map(c => {
      const cmd = {...c};
      if (c.id === 'cinema' && has.wide) { cmd.title = '退出影院模式'; cmd.sub = '恢复常规播放器和右侧栏'; }
      if (c.id === 'immersion' && has.immersive) cmd.title = '关闭自动沉浸';
      if (c.id === 'glow' && has.glow) cmd.title = '关闭环境光';
      if (c.id === 'dark' && has.dark) cmd.title = '切换浅色';
      if (c.id === 'quick' && has.quickKey) cmd.hint = String(has.quickKey);
      if (c.id === 'fav') cmd.url = /^\d{1,20}$/.test(String(has.mid || '')) ? `https://space.bilibili.com/${has.mid}/favlist` : 'https://space.bilibili.com/';
      return cmd;
    });
  }

  /* ---------- ranking ---------- */
  function subsequence(needle, hay) {
    let i = 0;
    for (const ch of hay) if (ch === needle[i] && ++i === needle.length) return true;
    return false;
  }
  function tokenScore(t, item) {
    const title = norm(item.title).replace(/ /g, '');
    let best = 0;
    if (title === t) best = 100;
    else if (title.startsWith(t)) best = 85;
    else if (title.includes(t)) best = 70 - Math.min(10, title.indexOf(t));
    for (const k of item.keywords || []) {
      const kk = norm(k).replace(/ /g, '');
      if (kk === t) best = Math.max(best, 75);
      else if (kk.startsWith(t)) best = Math.max(best, 60);
      else if (t.length >= 2 && kk.includes(t)) best = Math.max(best, 45);
    }
    if (best < 35 && item.sub && norm(item.sub).replace(/ /g, '').includes(t)) best = 35;
    if (!best && t.length >= 2 && subsequence(t, title)) best = 20;
    return best;
  }
  /** [{item, score}] best first; ties keep the input order. Every space-separated word must match. */
  function scored(query, items) {
    const q = norm(query), list = Array.isArray(items) ? items : [];
    if (!q) return list.map((item, i) => ({item, score: 0, i}));
    const words = q.split(' ');
    const out = [];
    list.forEach((item, i) => {
      let total = 0;
      for (const w of words) { const s = tokenScore(w, item); if (!s) return; total += s; }
      out.push({item, score: total / words.length, i});
    });
    return out.sort((a, b) => b.score - a.score || a.i - b.i);
  }
  /** Items that match, best first, at most `limit` per group (or `limits[group]`). An empty query keeps every item. */
  function rank(query, items, opts = {}) {
    const limit = opts.limit ?? 5, limits = opts.limits || {}, used = {};
    const out = [];
    for (const {item} of scored(query, items)) {
      const g = item.group || '', cap = limits[g] ?? limit;
      if ((used[g] || 0) >= cap) continue;
      used[g] = (used[g] || 0) + 1;
      out.push(item);
    }
    return out;
  }

  /* ---------- what the query is asking for ---------- */
  const ASK = /^(?:想看|来点|有没有|找点|推荐)/;
  /** {kind: 'none'|'video'|'ask'|'search', text, id?, url?}. Natural language (long, or "想看…") means "find a batch". */
  function intent(query) {
    const text = tidy(query);
    if (!text) return {kind: 'none', text};
    const bv = /^(?:https?:\/\/(?:www\.|m\.)?bilibili\.com\/video\/)?(bv[0-9a-z]{10})(?:[/?#].*)?$/i.exec(text);
    if (bv) { const id = 'BV' + bv[1].slice(2); return {kind: 'video', text, id, url: `https://www.bilibili.com/video/${id}/`}; }
    const av = /^(?:https?:\/\/(?:www\.|m\.)?bilibili\.com\/video\/)?av(\d{1,12})(?:[/?#].*)?$/i.exec(text);
    if (av) return {kind: 'video', text, id: 'av' + av[1], url: `https://www.bilibili.com/video/av${av[1]}/`};
    if (/^https?:\/\//i.test(text)) return {kind: 'search', text};
    if (ASK.test(text) || Array.from(text.replace(/\s/g, '')).length > 6) return {kind: 'ask', text};
    return {kind: 'search', text};
  }

  /* ---------- key presses ---------- */
  const NOT_TEXT = new Set(['checkbox', 'radio', 'button', 'submit', 'reset', 'range', 'color', 'file', 'image', 'hidden']);
  const TEXT_ROLES = new Set(['textbox', 'searchbox', 'combobox', 'spinbutton']);
  /** True when a key press along this composedPath() goes to something people type into (shadow DOM included). */
  function isTypingTarget(path) {
    for (const n of Array.isArray(path) ? path : [path]) {
      if (!n || typeof n !== 'object') continue;
      if (n.isContentEditable === true) return true;
      const tag = typeof n.tagName === 'string' ? n.tagName.toUpperCase() : '';
      if (!tag) continue;
      if (tag === 'TEXTAREA' || tag === 'SELECT') return true;
      if (tag === 'INPUT' && !NOT_TEXT.has(String(n.type || 'text').toLowerCase())) return true;
      const attr = name => (typeof n.getAttribute === 'function' ? n.getAttribute(name) : n[name]);
      const ce = attr('contenteditable') ?? n.contentEditable;
      if (ce != null && ce !== 'false' && ce !== 'inherit' && ce !== false) return true;
      const role = attr('role');
      if (role && TEXT_ROLES.has(String(role).toLowerCase())) return true;
    }
    return false;
  }

  /* ---------- local histories ---------- */
  /** Recent queries: newest first, no repeats (case and width ignored), at most `cap`. */
  function remember(list, query, cap = QUERY_CAP) {
    const old = (Array.isArray(list) ? list : []).filter(x => typeof x === 'string' && tidy(x)).map(tidy);
    const text = tidy(query).slice(0, 100);
    const key = norm(text);
    const out = text ? [text, ...old.filter(x => norm(x) !== key)] : old;
    return out.filter((x, i, a) => a.findIndex(y => norm(y) === norm(x)) === i).slice(0, cap);
  }
  const BVID = /^BV[0-9A-Za-z]{10}$/;
  /** Recently watched videos: one per bvid, newest first, at most `cap`. Bad entries are dropped. */
  function visit(list, entry, cap = RECENT_CAP) {
    const ok = x => x && typeof x === 'object' && BVID.test(x.bvid) && typeof x.title === 'string' && x.title.trim();
    const old = (Array.isArray(list) ? list : []).filter(ok);
    if (!ok(entry)) return old.slice(0, cap);
    const e = {bvid: entry.bvid, title: tidy(entry.title).slice(0, 200), cover: String(entry.cover || ''), up: tidy(entry.up).slice(0, 60),
      mid: /^\d{1,20}$/.test(String(entry.mid || '')) ? String(entry.mid) : '', at: Number(entry.at) || 0};
    return [e, ...old.filter(x => x.bvid !== e.bvid)].slice(0, cap);
  }

  /** The bvid of a watch page URL (/video/BV…, or ?bvid= on /list/ pages). */
  function bvidOf(href) {
    let u;
    try { u = new URL(String(href)); } catch (_) { return ''; }
    const m = /\/video\/(BV[0-9A-Za-z]{10})/.exec(u.pathname);
    const q = u.searchParams.get('bvid') || '';
    return m ? m[1] : BVID.test(q) ? q : '';
  }
  /** "标题_哔哩哔哩_bilibili" → "标题". */
  const cleanTitle = t => tidy(t).replace(/\s*(?:_哔哩哔哩_bilibili|_哔哩哔哩|_bilibili|-\s*哔哩哔哩.*)$/i, '').trim();
  /** A B 站 cover URL without its resize suffix, https; anything not on hdslb.com → ''. */
  function cover(raw, w = 0, h = 0) {
    let s = String(raw || '').trim();
    if (s.startsWith('//')) s = 'https:' + s;
    s = s.replace(/^http:/, 'https:').replace(/@[^/]*$/, '');
    if (!/^https:\/\/[a-z0-9.-]+\.hdslb\.com\//i.test(s)) return '';
    return w && h ? `${s}@${w}w_${h}h_1c.webp` : s;
  }
  /** "刚刚" / "12 分钟前" / "3 小时前" / "昨天" / "4 天前" / "11月2日". */
  function when(at, now = Date.now()) {
    const t = Number(at);
    if (!(t > 0)) return '';
    const min = Math.max(0, (now - t) / 60000);
    if (min < 1) return '刚刚';
    if (min < 60) return `${Math.floor(min)} 分钟前`;
    if (min < 60 * 24) return `${Math.floor(min / 60)} 小时前`;
    const day = Math.floor(min / 1440);
    if (day === 1) return '昨天';
    if (day < 7) return `${day} 天前`;
    const d = new Date(t);
    return `${d.getMonth() + 1}月${d.getDate()}日`;
  }


  /* ---------- r16 · Spotlight extras: time jumps, 分区直达, 外观预览, 番茄钟 ---------- */
  const island = () => root.__BTR_ISLAND_CORE__ || (typeof module === 'object' && typeof require === 'function' ? require('./slate-island-core.js') : null);
  // 分区直达: the main partitions and their pages (B 站's own channel routes).
  const ZONES = Object.freeze([
    ['动画', 'douga', ['donghua']], ['番剧', 'anime', ['anime', 'fanju', '追番']], ['国创', 'guochuang', ['国产动画']], ['音乐', 'music', ['yinyue']],
    ['舞蹈', 'dance', ['wudao']], ['游戏', 'game', ['youxi']], ['知识', 'knowledge', ['zhishi']], ['科技', 'tech', ['keji']],
    ['运动', 'sports', ['体育']], ['汽车', 'car', ['qiche']], ['生活', 'life', ['shenghuo']], ['美食', 'food', ['meishi']],
    ['动物圈', 'animal', ['动物']], ['鬼畜', 'kichiku', ['guichu']], ['时尚', 'fashion', ['shishang']], ['资讯', 'information', ['zixun']],
    ['娱乐', 'ent', ['yule']], ['影视', 'cinephile', ['yingshi']], ['电影', 'movie', []], ['纪录片', 'documentary', ['jilupian']],
    ['电视剧', 'tv', []], ['综艺', 'variety', ['zongyi']], ['直播', 'live', ['zhibo']]
  ]);
  // These channels live at the top level (/anime/, /movie/ …), not under /v/ (slate-boot.js LIST knows the same paths).
  const TOP_ZONES = new Set(['anime', 'guochuang', 'movie', 'documentary', 'tv', 'variety']);
  function zoneOf(text) {
    const q = norm(text).replace(/^(?:分区|打开分区|去分区|前往分区)\s*|\s*分区$|\s*区$/g, '').trim();
    if (!q || q.length > 6) return null;
    for (const [name, slug, alias] of ZONES) if (q === name || alias.includes(q)) return {name, url: slug === 'live' ? 'https://live.bilibili.com/' : TOP_ZONES.has(slug) ? `https://www.bilibili.com/${slug}/` : `https://www.bilibili.com/v/${slug}`};
    return null;
  }
  const LOOK = /^(?:主题|外观|配色|深色|浅色|暗色|夜间|夜间模式|日间|颜色|theme|dark|light|appearance)$/;
  /** Appearance rows for 「主题 / 深色 / 浅色 / 配色」: the mode, then the curated accent presets. */
  function lookRows(text, has, presets) {
    const q = norm(text);
    if (!LOOK.test(q)) return [];
    const rows = [];
    const mode = (m, title, sub) => rows.push({key: 'look:' + m, group: 'look', type: 'look', look: 'mode', mode: m, icon: m === 'dark' ? 'moon' : m === 'light' ? 'sun' : 'auto', title, sub});
    if (/^(?:深色|暗色|夜间|夜间模式|dark)$/.test(q)) mode('dark', '切换到深色', '选中即可预览，回车应用');
    else if (/^(?:浅色|日间|light)$/.test(q)) mode('light', '切换到浅色', '选中即可预览，回车应用');
    else {
      if (!has.dark) mode('dark', '切换到深色', '选中即可预览，回车应用');
      if (has.dark) mode('light', '切换到浅色', '选中即可预览，回车应用');
      mode('system', '跟随系统', '深浅色跟随系统设置');
    }
    if (has.accent !== false) {
      rows.push({key: 'look:auto', group: 'look', type: 'look', look: 'accent', preset: -1, icon: 'glow', title: '配色：跟随视频', sub: '用封面的颜色'});
      (presets || []).forEach((name, i) => rows.push({key: 'look:p' + i, group: 'look', type: 'look', look: 'accent', preset: i, icon: 'palette', title: '配色：' + name, sub: '选中即可预览，回车应用'}));
    }
    return rows;
  }
  function timerRows(text, timer) {
    const c = island();
    const t = c && c.parseTimerCommand(text);
    if (!t) return [];
    const st = c.normalizeTimer(timer);
    const row = (action, title, sub, minutes) => ({key: 'timer:' + action + (minutes || ''), group: 'focus', type: 'timer', action, minutes: minutes || 0, icon: 'timer', title, sub});
    if (t.action) {
      if (st.status === 'idle') return [];
      if (t.action === 'pause' && st.status !== 'running') return [];
      if (t.action === 'resume' && st.status !== 'paused') return [];
      const names = {pause: '暂停番茄钟', resume: '继续番茄钟', stop: '结束番茄钟', reset: '重置番茄钟'};
      return [row(t.action, names[t.action], '剩余 ' + c.countdown(c.timerLeft(st)))];
    }
    const mins = t.minutes ? [t.minutes] : c.PRESETS;
    const rows = mins.map(m => row('start', `开始 ${m} 分钟观影番茄钟`, st.status === 'idle' ? '到时间提醒你起来活动一下' : '重新开始，替换正在进行的计时', m));
    if (st.status !== 'idle' && !t.minutes) {
      if (st.status === 'running') rows.push(row('pause', '暂停番茄钟', '剩余 ' + c.countdown(c.timerLeft(st))));
      if (st.status === 'paused') rows.push(row('resume', '继续番茄钟', '剩余 ' + c.countdown(c.timerLeft(st))));
      rows.push(row('stop', '结束番茄钟', ''));
    }
    return rows;
  }
  function seekRows(text, has) {
    const c = island();
    if (!c || !has.player) return [];
    const j = c.parseTimeJump(text);
    if (!j) return [];
    const {target, delta} = c.jumpTarget(j, has.time || 0, has.duration || 0);
    if (j.kind === 'by' && Math.abs(delta) < 0.5) return [];
    const title = j.kind === 'at' ? `跳到 ${c.clock(target)}` : `${delta < 0 ? '后退' : '快进'} ${c.seekDelta(delta).slice(1)}`;
    const end = has.duration > 0 ? ' / ' + c.clock(has.duration) : '';
    return [{key: 'seek', group: 'jump', type: 'seek', icon: 'seek', title, sub: `当前 ${c.clock(has.time || 0)}${end} → ${c.clock(target)}${end}`, target, delta}];
  }

  /* ---------- the palette's rows ---------- */
  const enc = encodeURIComponent;
  function videoRows(recent, now) {
    return (Array.isArray(recent) ? recent : []).filter(v => v && BVID.test(v.bvid)).map(v => ({
      key: 'v:' + v.bvid, group: 'recent', type: 'link', title: v.title, sub: [v.up, when(v.at, now)].filter(Boolean).join(' · '),
      thumb: cover(v.cover, 192, 108), url: `https://www.bilibili.com/video/${v.bvid}/`, keywords: [v.up, v.bvid].filter(Boolean)}));
  }
  function upRows(recent) {
    const seen = new Set(), out = [];
    for (const v of Array.isArray(recent) ? recent : []) {
      if (!v?.mid || !v.up || seen.has(v.mid)) continue;
      seen.add(v.mid);
      out.push({key: 'u:' + v.mid, group: 'up', type: 'link', icon: 'user', title: v.up, sub: '最近看过 TA 的视频', url: `https://space.bilibili.com/${v.mid}`, keywords: []});
    }
    return out;
  }
  const cmdRow = c => ({key: 'c:' + c.id, group: 'cmd', type: 'cmd', cmd: c.id, icon: c.icon, title: c.title, sub: c.sub || '', hint: c.hint || '',
    url: c.url || '', keywords: c.keywords});

  /**
   * Everything the palette shows for one state.
   * ctx: {query, scope: 'all'|'video'|'up'|'cmd', kind, has: {aiFeed, quick, studio, ai, dark, mid, quickKey}, recent, queries, asking, now}
   * → {groups: [{id, label, rows}], rows (flat), active (index into rows), intent, empty (message when nothing shows)}
   */
  function build(ctx = {}) {
    const scope = IN_SCOPE[ctx.scope] ? ctx.scope : 'all', want = g => IN_SCOPE[scope].includes(g);
    const kind = ALL.includes(ctx.kind) ? ctx.kind : 'other', has = ctx.has || {}, now = ctx.now ?? Date.now();
    const it = intent(ctx.query), text = it.text;
    const canAsk = !!has.aiFeed && kind === 'home';
    const asking = !!ctx.asking && canAsk;
    const cmds = commands({kind, has}).map(cmdRow).filter(r => !(asking && r.cmd === 'ask'));
    const groups = [];
    const add = (id, rows) => { if (rows.length) groups.push({id, label: GROUPS[id], rows}); };
    let empty = '';
    if (text) {
      const ask = canAsk && want('ask') && it.kind !== 'video'
        ? [{key: 'ask', group: 'ask', type: 'ask', icon: 'ask', title: `找一批：${text}`, sub: '拆成几个搜索词，在 B 站搜完挑一批放到首页', text}] : [];
      const search = [];
      if (want('search')) {
        if (it.kind === 'video' && scope !== 'up') search.push({key: 'open', group: 'search', type: 'link', icon: 'play', title: `打开 ${it.id}`, sub: '直接去这个视频', url: it.url});
        if (scope !== 'up') search.push({key: 'search', group: 'search', type: 'link', icon: 'search', title: `搜索「${text}」`, sub: '', url: SEARCH + enc(text), remember: text});
        if (scope !== 'video') search.push({key: 'search-up', group: 'search', type: 'link', icon: 'user', title: `搜 UP 主「${text}」`, sub: '', url: SEARCH_UP + enc(text), remember: text});
      }
      // r16: direct actions read off the query itself lead the list.
      const seek = want('cmd') || scope === 'all' ? seekRows(text, has) : [];
      const zone = scope !== 'up' && scope !== 'video' && it.kind !== 'video' ? zoneOf(text) : null;
      const jump = [...seek, ...(zone ? [{key: 'zone', group: 'jump', type: 'link', icon: 'zone', title: `打开「${zone.name}」分区`, sub: '直达分区页', url: zone.url}] : [])];
      const look = scope === 'all' || scope === 'cmd' ? lookRows(text, has, ctx.presets) : [];
      const focus = scope === 'all' || scope === 'cmd' ? timerRows(text, ctx.timer) : [];
      const cmdHits = want('cmd') ? scored(text, cmds).slice(0, 5) : [];
      const strong = !asking && cmdHits[0]?.score >= 75;
      add('jump', jump);
      add('look', look);
      add('focus', focus);
      add('ask', ask);
      if (strong) add('cmd', cmdHits.map(h => h.item));
      add('search', search);
      if (want('recent')) add('recent', rank(text, videoRows(ctx.recent, now), {limit: 5}));
      if (want('up')) add('up', rank(text, upRows(ctx.recent), {limit: 3}));
      if (!strong) add('cmd', cmdHits.map(h => h.item));
      if (!groups.length) empty = '没有这个命令';
    } else {
      if (want('recent')) add('recent', videoRows(ctx.recent, now).slice(0, 4));
      if (want('queries') && !asking) add('queries', remember(ctx.queries, '').slice(0, 3).map(q => ({key: 'q:' + q, group: 'queries', type: 'query', icon: 'history', title: q, sub: '', text: q})));
      if (scope === 'up') add('up', upRows(ctx.recent).slice(0, 6));
      if (want('cmd') && !asking) add('cmd', cmds);
      if (asking) empty = '说说想看什么，回车开始找';
      else if (!groups.length) empty = scope === 'up' ? '输入名字搜 UP 主' : scope === 'video' ? '还没有看过的视频，输入关键词搜索' : '';
    }
    const rows = groups.flatMap(g => g.rows);
    // "找一批" leads on the homepage, but a short query still opens the search unless it reads like a request.
    let active = 0;
    if (rows[0]?.type === 'ask' && !(it.kind === 'ask' || asking) && rows.length > 1) active = 1;
    return {groups, rows, active: rows.length ? active : -1, intent: it, empty};
  }

  const api = Object.freeze({COMMANDS, GROUPS, SCOPES, RECENT_CAP, QUERY_CAP, commands, rank, scored, intent, isTypingTarget,
    remember, visit, bvidOf, zoneOf, ZONES, cleanTitle, cover, when, build, norm, tidy});
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.__BTR_SLATE_PALETTE_CORE__ = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
