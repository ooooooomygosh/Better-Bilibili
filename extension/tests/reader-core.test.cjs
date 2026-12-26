'use strict';
// 阅读模式: which pages it knows, the type settings, 上一章 / 下一章, lengths, places and dates. The page side is in browser-reader.py.
const test = require('node:test'), assert = require('node:assert/strict');
const c = require('../src/reader-core.js');

test('the pages it knows, and the ones that are only a list', () => {
  const r = u => { const {site, kind, key} = c.route(u); return [site, kind, key]; };
  assert.deepEqual(r('https://www.qidian.com/chapter/1035420986/730944635/'), ['qidian', 'novel', 'qidian:1035420986:730944635']);
  assert.deepEqual(r('https://m.qidian.com/chapter/1035420986/730944635'), r('https://www.qidian.com/chapter/1035420986/730944635/'), 'one place for the phone page and the desktop page');
  assert.deepEqual(r('https://www.qidian.com/book/1035420986/'), ['', 'front', 'qidian.com/book/1035420986']);
  assert.deepEqual(r('https://www.zhihu.com/question/500000001?utm_source=x'), ['zhihu', 'answers', 'zhihu:q:500000001']);
  assert.deepEqual(r('https://www.zhihu.com/question/500000001/answer/11'), ['zhihu', 'answers', 'zhihu:q:500000001:11']);
  assert.deepEqual(r('https://zhuanlan.zhihu.com/p/25228075'), ['zhihu', 'article', 'zhihu:p:25228075']);
  assert.equal(r('https://www.zhihu.com/hot')[1], 'front');
  assert.deepEqual(r('https://www.bilibili.com/read/cv10404720/?from=search'), ['bili', 'article', 'bili:cv10404720']);
  assert.deepEqual(r('https://www.bilibili.com/opus/1000000000000000001'), ['bili', 'article', 'bili:1000000000000000001']);
  assert.deepEqual(r('https://x.com/shazhou/status/9001?s=20'), ['x', 'thread', 'x:9001']);
  assert.equal(r('https://x.com/home')[1], 'front');
  assert.deepEqual(r('https://blog.example.com/a/?utm_medium=mail&id=3&spm=1.2'), ['', '', 'blog.example.com/a?id=3'], 'tracking parameters do not make another place');
  assert.equal(r('https://example.com/')[1], 'front'); assert.equal(r('https://example.com/?p=12')[1], '');
  assert.equal(c.route('not an address').key, '');
});

test('settings: anything unknown falls back, one swatch per half of the day', () => {
  assert.deepEqual(c.settings(null), c.defaults);
  assert.deepEqual(c.settings({size: 99, face: 'comic', leading: 'l', day: 'dusk', night: 'white', mode: 1}), {...c.defaults, size: c.SIZE.max, leading: 'l'});
  assert.equal(c.settings({widthPct: 12}).widthPct, 20);
  assert.equal(c.settings({widthPct: 146}).widthPct, 100);
  assert.equal(c.settings({widthPct: 87.8}).widthPct, 88);
  assert.equal(c.settings({widthPct: '80%'}).widthPct, 0);
  assert.equal(c.settings({}).continuous, true);
  assert.equal(c.settings({continuous: false}).continuous, false);
  let s = c.settings({});
  s = c.pickPaper(s, 'cream', false); assert.deepEqual([s.day, s.mode, c.paperOf(s, false), c.paperOf(s, true)], ['cream', 'auto', 'cream', 'dusk']);
  s = c.pickPaper(s, 'black', false); assert.deepEqual([s.night, s.mode, c.paperOf(s, false)], ['black', 'night', 'black'], 'a dark paper picked by day is shown at once');
  assert.equal(c.pickPaper(s, 'green', false), s);
});

test('every paper is readable: 7:1 for the text, 4.5:1 for the small print', () => {
  const lum = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16) / 255).map(v => v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4).reduce((n, v, i) => n + v * [.2126, .7152, .0722][i], 0);
  const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m); return (x + .05) / (y + .05); };
  for (const [k, p] of Object.entries(c.PAPERS)) {
    assert.ok(ratio(p.ink, p.paper) >= 7, `${k}: ${ratio(p.ink, p.paper)}`);
    for (const on of ['paper', 'card']) for (const ink of ['ink2', 'ink3']) assert.ok(ratio(p[ink], p[on]) >= 4.5, `${k} ${ink} on ${on}: ${ratio(p[ink], p[on]).toFixed(2)}`);
  }
});

test('上一章 and 下一章, whatever the site calls them', () => {
  const s = t => { const r = c.step(t); return r && [r.dir, c.stepLabel(r), r.title]; };
  assert.deepEqual(s('下一章'), ['next', '下一章', '']); assert.deepEqual(s('« 上一页'), ['prev', '上一页', '']);
  assert.deepEqual(s('下一篇：给海图上色'), ['next', '下一篇', '给海图上色']); assert.deepEqual(s('下一節 >>'), ['next', '下一节', '']);
  assert.deepEqual(s('Next chapter →'), ['next', '下一章', '']); assert.deepEqual(s('Previous'), ['prev', '上一篇', '']);
  for (const no of ['下一步', '目录', '上一章和下一章都在这里', 'next steps for the team', '', null]) assert.equal(s(no), null, String(no));
});

test('the chapter, the book and the site out of a tab title', () => {
  const t = (title, ...heads) => { const r = c.chapterTitle(title, heads); return [r.title, r.book, r.site]; };
  assert.deepEqual(t('第一章 退潮_灯塔以西_小书屋', '小书屋', '第一章 退潮'), ['第一章 退潮', '灯塔以西', '小书屋']);
  assert.deepEqual(t('灯塔以西最新章节_第一章 退潮_小书屋', '第一章 退潮'), ['第一章 退潮', '灯塔以西', '小书屋']);
  assert.deepEqual(t('《灯塔以西》第一章 退潮 在线阅读', '第一章 退潮'), ['第一章 退潮', '灯塔以西', '']);
  assert.deepEqual(t('只有标题', '别的'), ['只有标题', '', '']);
});

test('lengths are counted as 字, and as words in other languages', () => {
  const zh = c.count('月亮 Moon 拉着海水，2 次。');
  assert.deepEqual(zh, {cjk: 7, words: 2}); assert.ok(c.isCJK(zh)); assert.equal(c.lengthText(zh), '9 字');
  assert.equal(c.lengthText(c.count("Don't look at the well-known 3.5 km")), '7 词');
  assert.equal(c.lengthText({cjk: 12345, words: 0}), '1.2 万字'); assert.equal(c.minutes({cjk: 4800, words: 0}), 10); assert.equal(c.minutes({cjk: 3, words: 0}), 1);
});

test('places: the latest are kept, and the top of a page is no place', () => {
  let all = c.remember(null, 'a', 12, .5, 1);
  assert.deepEqual(all, {a: [12, .5, 1]});
  all = c.remember(all, 'a', 0, 0, 2); assert.deepEqual(all, {});
  for (let i = 0; i < 450; i++) all = c.remember(all, `k${i}`, 1, 0, i);
  assert.equal(Object.keys(all).length, 400); assert.ok(all.k449 && !all.k0);
});

test('dates as the sites write them', () => {
  assert.equal(c.day('2022.10.07 10:24'), '2022-10-07'); assert.equal(c.day('编辑于 2017-04-25 21:29'), '2017-04-25'); assert.equal(c.day('编辑于 2026年12月8日 20:31'), '2026-12-08');
  assert.equal(c.day('昨天 12:00'), ''); assert.equal(c.day('版本 2022.40.99'), ''); assert.equal(c.day('2026-12-24T12:00:00.000Z'), '2026-12-24');
});

test('reader shortcut follows site choices, including a save-only X grant', () => {
  assert.equal(c.showButton('https://www.qidian.com'), true);
  assert.equal(c.showButton('https://x.com', {save: true}), false);
  assert.equal(c.showButton('https://mobile.twitter.com', {readerButton: true}), true);
  assert.equal(c.showButton('https://blog.example.org', {readerButton: false}), false);
});
