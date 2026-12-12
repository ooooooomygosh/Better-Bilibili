const test = require('node:test');
const assert = require('node:assert/strict');
const core = require('../src/slate-palette-core.js');

const ids = list => list.map(x => x.id || x.key);
const cmds = (kind, has = {}) => core.commands({kind, has});

test('commands follow the page and what the page has', () => {
  assert.deepEqual(ids(cmds('other')), ['dark', 'later', 'fav', 'history', 'classic']);
  assert.deepEqual(ids(cmds('watch', {quick: true, studio: true, ai: true})), ['dark', 'later', 'fav', 'history', 'quick', 'layout', 'brief', 'classic']);
  // 找一批 only on the homepage, and only with the AI feed there.
  assert.ok(!ids(cmds('home')).includes('ask'));
  assert.equal(ids(cmds('home', {aiFeed: true}))[0], 'ask');
  assert.ok(!ids(cmds('watch', {aiFeed: true})).includes('ask'));
  assert.equal(cmds('other', {dark: true}).find(c => c.id === 'dark').title, '切换浅色');
  assert.equal(cmds('other', {mid: '123'}).find(c => c.id === 'fav').url, 'https://space.bilibili.com/123/favlist');
  assert.equal(cmds('other', {mid: 'x"><'}).find(c => c.id === 'fav').url, 'https://space.bilibili.com/');
  assert.equal(cmds('other', {quick: true, quickKey: 'Alt+T'}).find(c => c.id === 'quick').hint, 'Alt+T');
});

test('ranking matches Chinese substrings, pinyin initials and in-order characters', () => {
  const all = cmds('watch', {quick: true, studio: true, ai: true});
  assert.equal(core.rank('稍后', all)[0].id, 'later');
  assert.equal(core.rank('shzk', all)[0].id, 'later');
  assert.equal(core.rank('sc', all)[0].id, 'fav');
  assert.equal(core.rank('收藏', all)[0].id, 'fav');
  assert.equal(core.rank('夜间', all)[0].id, 'dark');
  assert.equal(core.rank('原版', all)[0].id, 'classic');
  assert.equal(core.rank('总结', all)[0].id, 'brief');
  assert.equal(core.rank('稍后看', all)[0].id, 'later', 'characters in order, with a gap');
  assert.equal(core.rank('ＳＣ', all)[0].id, 'fav', 'full-width input is folded');
  assert.deepEqual(core.rank('完全不相关', all), []);
  // Every word must match.
  assert.deepEqual(ids(core.rank('打开 收藏', all)), ['fav']);
});

test('ranking is stable, puts the title ahead of keywords, and caps each group', () => {
  const items = [
    {id: 'a', group: 'x', title: '甲乙', keywords: ['丙']},
    {id: 'b', group: 'x', title: '丙丁', keywords: []},
    {id: 'c', group: 'x', title: '丙戊', keywords: []},
    {id: 'd', group: 'y', title: '丙', keywords: []}
  ];
  assert.deepEqual(ids(core.rank('丙', items)), ['d', 'b', 'c', 'a']);
  assert.deepEqual(ids(core.rank('丙', items, {limit: 1})), ['d', 'b']);
  assert.deepEqual(ids(core.rank('丙', items, {limits: {x: 2}})), ['d', 'b', 'c']);
  // An empty query keeps the order.
  assert.deepEqual(ids(core.rank('  ', items)), ['a', 'b', 'c', 'd']);
  const same = [{id: 1, title: '视频'}, {id: 2, title: '视频'}, {id: 3, title: '视频'}];
  assert.deepEqual(ids(core.rank('视频', same, {limit: 9})), [1, 2, 3]);
});

test('intent: requests become 找一批, short words a search, ids a video', () => {
  assert.deepEqual(core.intent(''), {kind: 'none', text: ''});
  assert.equal(core.intent('原神').kind, 'search');
  assert.equal(core.intent('想看猫').kind, 'ask');
  assert.equal(core.intent('来点下饭的').kind, 'ask');
  assert.equal(core.intent('有没有讲芯片的').kind, 'ask');
  assert.equal(core.intent('找点轻松的').kind, 'ask');
  assert.equal(core.intent('推荐').kind, 'ask');
  assert.deepEqual(core.intent('  下饭的美食  探店 '), {kind: 'ask', text: '下饭的美食 探店'});
  assert.equal(core.intent('美食探店吃').kind, 'search', 'six characters or fewer is a search');
  assert.equal(core.intent('一二三四五六七').kind, 'ask');
  const v = core.intent('bv1GJ411x7h7');
  assert.equal(v.kind, 'video');
  assert.equal(v.url, 'https://www.bilibili.com/video/BV1GJ411x7h7/');
  assert.equal(core.intent('https://www.bilibili.com/video/BV1GJ411x7h7/?p=2').id, 'BV1GJ411x7h7');
  assert.equal(core.intent('av170001').url, 'https://www.bilibili.com/video/av170001/');
  assert.equal(core.intent('https://example.com/some/long/path').kind, 'search');
});

test('typing targets: fields, contenteditable and shadow DOM paths', () => {
  const doc = {}, win = {};
  assert.equal(core.isTypingTarget([{tagName: 'INPUT', type: 'text'}, {tagName: 'BODY'}, doc, win]), true);
  assert.equal(core.isTypingTarget([{tagName: 'input'}]), true, 'no type means text');
  assert.equal(core.isTypingTarget([{tagName: 'INPUT', type: 'checkbox'}]), false);
  assert.equal(core.isTypingTarget([{tagName: 'INPUT', type: 'range'}]), false);
  assert.equal(core.isTypingTarget([{tagName: 'TEXTAREA'}]), true);
  assert.equal(core.isTypingTarget([{tagName: 'SELECT'}]), true);
  assert.equal(core.isTypingTarget([{tagName: 'DIV', isContentEditable: true}]), true);
  assert.equal(core.isTypingTarget([{tagName: 'SPAN'}, {tagName: 'DIV', contenteditable: 'true'}]), true);
  assert.equal(core.isTypingTarget([{tagName: 'DIV', contenteditable: 'false'}]), false);
  assert.equal(core.isTypingTarget([{tagName: 'DIV', role: 'textbox'}]), true);
  // The comment box lives in nested shadow roots: the path goes through hosts and shadow roots.
  const shadowRoot = {host: {}}, host = {tagName: 'BILI-COMMENTS'};
  assert.equal(core.isTypingTarget([{tagName: 'TEXTAREA'}, shadowRoot, host, {tagName: 'BODY'}, doc, win]), true);
  assert.equal(core.isTypingTarget([{tagName: 'BUTTON'}, shadowRoot, host, {tagName: 'BODY'}, doc, win]), false);
  assert.equal(core.isTypingTarget([{tagName: 'DIV', getAttribute: n => (n === 'contenteditable' ? '' : null)}]), true, 'an empty attribute means editable');
  assert.equal(core.isTypingTarget([]), false);
  assert.equal(core.isTypingTarget(null), false);
});

test('recent queries: newest first, no repeats, at most eight', () => {
  let q = [];
  for (const w of ['猫', '狗', 'Minecraft', '猫']) q = core.remember(q, w);
  assert.deepEqual(q, ['猫', 'Minecraft', '狗']);
  assert.deepEqual(core.remember(q, 'minecraft'), ['minecraft', '猫', '狗'], 'case is ignored');
  assert.deepEqual(core.remember(q, '   '), q);
  for (let i = 0; i < 20; i++) q = core.remember(q, 'q' + i);
  assert.equal(q.length, core.QUERY_CAP);
  assert.equal(q[0], 'q19');
  assert.deepEqual(core.remember(['a', 'A', 3, null, ' b '], ''), ['a', 'b'], 'stored junk is cleaned');
});

test('recently watched: one entry per video, newest first, capped', () => {
  const v = n => ({bvid: 'BV1GJ411x7h' + n, title: '视频 ' + n, up: 'UP', mid: '42', cover: '', at: n});
  let list = [];
  for (let i = 0; i < 9; i++) list = core.visit(list, v(i));
  list = core.visit(list, {...v(3), title: '视频 3 新标题', at: 99});
  assert.equal(list.length, 9);
  assert.equal(list[0].title, '视频 3 新标题');
  assert.equal(list.filter(x => x.bvid === v(3).bvid).length, 1);
  for (let i = 0; i < 40; i++) list = core.visit(list, {bvid: 'BV1xx411c' + String(i).padStart(3, '0'), title: 't', at: i});
  assert.equal(list.length, core.RECENT_CAP);
  assert.equal(list[0].bvid, 'BV1xx411c039');
  assert.deepEqual(core.visit([{bvid: 'nope', title: 'x'}, null], {bvid: 'BV1GJ411x7h7', title: ''}), [], 'bad entries are dropped');
  assert.equal(core.visit([], {...v(1), mid: 'evil'})[0].mid, '');
});

test('page helpers: bvid, title and cover', () => {
  assert.equal(core.bvidOf('https://www.bilibili.com/video/BV1GJ411x7h7/?spm_id_from=333'), 'BV1GJ411x7h7');
  assert.equal(core.bvidOf('https://www.bilibili.com/list/watchlater?bvid=BV1GJ411x7h7&oid=1'), 'BV1GJ411x7h7');
  assert.equal(core.bvidOf('https://www.bilibili.com/'), '');
  assert.equal(core.bvidOf('not a url'), '');
  assert.equal(core.cleanTitle('猫猫合集_哔哩哔哩_bilibili'), '猫猫合集');
  assert.equal(core.cleanTitle('  猫猫  合集 '), '猫猫 合集');
  assert.equal(core.cover('//i0.hdslb.com/bfs/archive/a.jpg@100w_100h_1c.png'), 'https://i0.hdslb.com/bfs/archive/a.jpg');
  assert.equal(core.cover('http://i2.hdslb.com/bfs/archive/a.jpg', 192, 108), 'https://i2.hdslb.com/bfs/archive/a.jpg@192w_108h_1c.webp');
  assert.equal(core.cover('https://evil.example.com/a.jpg'), '');
  const now = new Date(2026, 11, 9, 14, 0).getTime();
  assert.equal(core.when(now - 20e3, now), '刚刚');
  assert.equal(core.when(now - 12 * 60e3, now), '12 分钟前');
  assert.equal(core.when(now - 3 * 3600e3, now), '3 小时前');
  assert.equal(core.when(now - 30 * 3600e3, now), '昨天');
  assert.equal(core.when(now - 4 * 86400e3, now), '4 天前');
  assert.equal(core.when(new Date(2026, 10, 2).getTime(), now), '11月2日');
});

test('build: 找一批 leads on the homepage, a short query still selects the search', () => {
  const has = {aiFeed: true, quick: true};
  let m = core.build({query: '原神', kind: 'home', has});
  assert.deepEqual(m.groups.map(g => g.label), ['找一批', '搜索']);
  assert.equal(m.rows[m.active].key, 'search');
  assert.equal(m.rows[m.active].url, 'https://search.bilibili.com/all?keyword=%E5%8E%9F%E7%A5%9E');
  assert.equal(m.rows[2].url, 'https://search.bilibili.com/upuser?keyword=%E5%8E%9F%E7%A5%9E');
  m = core.build({query: '来点下饭的美食探店', kind: 'home', has});
  assert.equal(m.rows[m.active].type, 'ask');
  assert.equal(m.rows[m.active].text, '来点下饭的美食探店');
  // No AI feed, or not the homepage: no 找一批.
  assert.ok(!core.build({query: '来点下饭的美食探店', kind: 'home', has: {}}).groups.some(g => g.id === 'ask'));
  assert.ok(!core.build({query: '来点下饭的美食探店', kind: 'watch', has}).groups.some(g => g.id === 'ask'));
  // After the 找一批 command, any text is a request.
  assert.equal(core.build({query: '猫', kind: 'home', has, asking: true}).rows[0].type, 'ask');
  assert.equal(core.build({query: '猫', kind: 'home', has, asking: true}).active, 0);
});

test('build: a strong command match moves ahead of the search; scopes narrow the groups', () => {
  const recent = [{bvid: 'BV1GJ411x7h7', title: '猫猫合集', up: '老番茄', mid: '546195', cover: '', at: 1}];
  let m = core.build({query: '稍后', kind: 'other', has: {}, recent});
  assert.equal(m.rows[m.active].cmd, 'later');
  assert.equal(m.rows[m.active].url, 'https://www.bilibili.com/watchlater/#/list');
  m = core.build({query: '番茄', kind: 'other', has: {}, recent});
  assert.deepEqual(m.groups.map(g => g.id), ['search', 'recent', 'up']);
  assert.equal(m.groups[1].rows[0].url, 'https://www.bilibili.com/video/BV1GJ411x7h7/');
  assert.equal(m.groups[2].rows[0].url, 'https://space.bilibili.com/546195');
  m = core.build({query: '番茄', scope: 'up', kind: 'other', has: {}, recent});
  assert.deepEqual(m.rows.map(r => r.key), ['search-up', 'u:546195']);
  m = core.build({query: '番茄', scope: 'video', kind: 'other', has: {}, recent});
  assert.deepEqual(m.rows.map(r => r.key), ['search', 'v:BV1GJ411x7h7']);
  m = core.build({query: '番茄', scope: 'cmd', kind: 'other', has: {}, recent});
  assert.deepEqual(m.rows, []);
  assert.equal(m.active, -1);
  assert.equal(m.empty, '没有这个命令');
  m = core.build({query: 'BV1GJ411x7h7', kind: 'home', has: {aiFeed: true}});
  assert.equal(m.rows[m.active].key, 'open');
  assert.ok(!m.groups.some(g => g.id === 'ask'));
});

test('build: the empty palette shows recent videos, recent queries and the commands', () => {
  const recent = [{bvid: 'BV1GJ411x7h7', title: '猫猫合集', up: '老番茄', mid: '546195', cover: '//i0.hdslb.com/bfs/archive/a.jpg', at: 1}];
  const m = core.build({query: '', kind: 'watch', has: {studio: true}, recent, queries: ['猫', '狗', '鸟', '鱼']});
  assert.deepEqual(m.groups.map(g => g.label), ['最近看过', '最近搜过', '命令']);
  assert.equal(m.groups[0].rows[0].thumb, 'https://i0.hdslb.com/bfs/archive/a.jpg@192w_108h_1c.webp');
  assert.equal(m.groups[1].rows.length, 3);
  assert.ok(m.groups[2].rows.some(r => r.cmd === 'layout'));
  assert.equal(m.active, 0);
  assert.equal(core.build({query: '', scope: 'up', kind: 'other', has: {}}).empty, '输入名字搜 UP 主');
});

test('the palette is a T3 glass sheet over a plain 40% scrim, on the same spring as slate.css', () => {
  const fs = require('node:fs'), path = require('node:path');
  const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'slate-palette.js'), 'utf8');
  const css = fs.readFileSync(path.join(__dirname, '..', 'src', 'slate.css'), 'utf8');
  const token = name => { const m = css.match(new RegExp(`${name}:([^;]+);`)); assert.ok(m, name); return m[1].trim(); };
  const dialog = src.slice(src.indexOf('\ndialog{'), src.indexOf('dialog[open]'));
  assert.match(dialog, /background:var\(--sl-g-tint-3,/);
  assert.match(dialog, /backdrop-filter:var\(--sl-g-filter-3,blur\(28px\)/);
  assert.match(dialog, /border-radius:var\(--sl-r-panel,24px\)/);
  // The contrast scrim dims the document and filters nothing: the sheet is the one backdrop surface of the modal.
  const scrim = src.match(/dialog::backdrop\{([^}]*)\}/)[1];
  assert.match(scrim, /^background:var\(--sl-g-scrim,[^)]*\.4\)\)$/);
  assert.equal(token('--sl-g-scrim'), 'rgb(12 16 28 / .28)');
  assert.match(token('--sl-g-blur-3'), /^36px$/);
  // One spring, written twice: the stylesheet's token and the script animation's copy.
  assert.equal(src.match(/const SPRING = '([^']+)'/)[1], token('--sl-ease-glass'));
  assert.equal(String(Number(src.match(/const GLASS_FROM = ([\d.]+)/)[1])), String(Number(token('--sl-glass-from'))));
  assert.match(src, /\{duration: 360, easing: SPRING\}/);
  assert.match(src, /@media \(forced-colors:active\)\{dialog\{border:1px solid CanvasText/);
});

test('one theme (T1): the palette paints from the page\'s answer and its command changes what decides it', () => {
  const fs = require('node:fs'), path = require('node:path');
  const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'slate-palette.js'), 'utf8');
  // No theme logic of its own: colours and color-scheme come in with the tokens from <html>, no listener, no class.
  const dialog = src.slice(src.indexOf('\ndialog{'), src.indexOf('dialog[open]'));
  assert.match(dialog, /color-scheme:var\(--sl-scheme,light\)/);
  assert.doesNotMatch(src, /dialog\.dark|onTheme|prefers-color-scheme|paintTheme/);
  assert.match(src, /const isDark = \(\) => secondary \? ui\.isDark\(\) : html\.hasAttribute\('data-btr-slate-dark'\);/);
  // The command: the extension's own 配色 wins over B 站's switch (ui-kit's resolver); following B 站, B 站's switch.
  // The setting is read from ui-kit's resolver (themeMode, its synchronous mirror) and changed through it
  // (setThemeMode): no storage reads or theme state of the palette's own.
  const toggle = src.slice(src.indexOf('function toggleTheme('), src.indexOf('function classic('));
  assert.match(src, /const ownTheme = \(\) => OWN_THEME\.includes\(ui\.themeMode\?\.\(\)\);/);
  assert.match(toggle, /if \(ownTheme\(\)\) \{/);
  assert.match(toggle, /ui\.setThemeMode\(before \? 'light' : 'dark'\)/);
  assert.ok(toggle.indexOf('ownTheme()') < toggle.indexOf('sw.click()'), 'the setting is checked before B 站\'s switch is used');
  assert.match(src, /const OWN_THEME = \['light', 'dark', 'system'\];/);
  assert.doesNotMatch(src, /uiTheme|themePref/);
  assert.match(src, /ownTheme: ownTheme\(\)/);
  // Named for what it changes.
  assert.equal(cmds('home').find(c => c.id === 'dark').sub, '用 B 站自己的主题开关');
  assert.equal(cmds('home', {ownTheme: true}).find(c => c.id === 'dark').sub, '改的是扩展设置里的深浅色');
  assert.equal(cmds('home', {ownTheme: true, dark: true}).find(c => c.id === 'dark').title, '切换浅色');
});

test('a prerendered video page is not recorded as watched until it is shown (C3)', () => {
  const fs = require('node:fs'), path = require('node:path');
  const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'slate-palette.js'), 'utf8');
  const fn = src.slice(src.indexOf('function scheduleRecord('), src.indexOf('async function record('));
  assert.match(fn, /^function scheduleRecord\(\) \{\n\s*\/\/[^\n]*\n\s*if \(document\.prerendering\) \{ whenActive\(scheduleRecord\); return; \}/);
  assert.match(src, /if \(LC\?\.whenActive\) LC\.whenActive\(go\); else document\.addEventListener\('prerenderingchange', go, \{once: true\}\);/);
});

test('a recent video without a cover, or whose cover fails to load, shows a play glyph, never a bare well (F-002)', () => {
  const fs = require('node:fs'), path = require('node:path');
  const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'slate-palette.js'), 'utf8');
  assert.match(src, /const noCover = \(\) => \{ th\.replaceChildren\(\); th\.classList\.add\('none'\); th\.innerHTML = ICONS\.later; \};/);
  assert.match(src, /img\.addEventListener\('error', noCover, \{once: true\}\)/);
  assert.match(src, /else noCover\(\);/);
  assert.doesNotMatch(src, /img\.loading = 'lazy'/); // a few rows: a lazy image under the fold of the list could stay unloaded
  assert.match(src, /\.thumb\.none\{display:grid;place-items:center/);
  const m = core.build({recent: [{bvid: 'BV1xx411c7mD', title: '无封面', cover: '', at: 1}], query: '', scope: '', kind: 'home', now: 2});
  assert.equal(m.groups[0].rows[0].thumb, '');
});
