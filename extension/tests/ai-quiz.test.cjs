const test = require('node:test');
const assert = require('node:assert/strict');
const core = require('../src/ai-core.js');

test('quiz is a result tab, a valid default tab and a known kind', () => {
  assert.ok(core.KINDS.includes('quiz'));
  assert.ok(core.RESULT_KINDS.includes('quiz'));
  assert.equal(core.TABS.indexOf('quiz'), core.TABS.indexOf('mindmap') + 1);
  assert.equal(core.TAB_LABEL.quiz, '自测');
  assert.equal(core.settings({aiDefaultTab: 'quiz'}).aiDefaultTab, 'quiz');
});

test('quiz prompt scales with detail and only asks for times when subtitles exist', () => {
  const meta = {title: '地图', duration: 600};
  const withSubs = core.buildPrompt('quiz', {meta, transcript: '[0:05] 河流', detail: 'long'}).messages[0].content;
  assert.match(withSubs, /出 10 道自测题/);
  assert.match(withSubs, /\[分:秒\]/);
  const metaOnly = core.buildPrompt('quiz', {meta, detail: 'short'}).messages[0].content;
  assert.match(metaOnly, /出 4 道自测题/);
  assert.match(metaOnly, /不要写时间/);
});

test('parseQuiz reads cards, times in several brackets, numbering and half-streamed replies', () => {
  const text = '1. Q：河流起了什么作用？\nA：划出城市的边界 [0:05]\n提示：和水有关\n\n**Q:** 桥的作用?\n**A:** 连接两岸【1:20】\n提示: 两岸\n\nQ：最后一题还没答完';
  const cards = core.parseQuiz(text, 600);
  assert.equal(cards.length, 3);
  assert.deepEqual(cards[0], {q: '河流起了什么作用？', a: '划出城市的边界', hint: '和水有关', t: 5});
  assert.equal(cards[1].t, 80);
  assert.equal(cards[1].a, '连接两岸');
  assert.equal(cards[2].a, '');
  // A time past the end of the video is dropped, the answer stays.
  assert.equal(core.parseQuiz('Q：x\nA：y [99:00]', 600)[0].t, null);
  assert.deepEqual(core.parseQuiz('随便说点什么'), []);
});

test('danmakuHeat needs enough danmaku, damps the opening and finds separated peaks', () => {
  assert.equal(core.danmakuHeat([1, 2, 3], 600), null);
  assert.equal(core.danmakuHeat(Array(50).fill(10), 0), null);
  const times = [];
  for (let i = 0; i < 300; i++) times.push((i * 7.3) % 600);
  for (let i = 0; i < 120; i++) times.push(1 + i % 3); // "来了" at the start
  for (let i = 0; i < 150; i++) times.push(300 + i % 8);
  for (let i = 0; i < 90; i++) times.push(480 + i % 6);
  const heat = core.danmakuHeat(times, 600);
  assert.equal(heat.bins.length, 60);
  assert.ok(heat.bins.every(v => v >= 0 && v <= 1));
  const peaks = heat.peaks.map(p => p.t);
  assert.ok(peaks.some(t => Math.abs(t - 300) <= 10), peaks);
  assert.ok(peaks.some(t => Math.abs(t - 480) <= 10), peaks);
  assert.deepEqual(peaks, [...peaks].sort((a, b) => a - b));
  assert.ok(peaks.every((t, i) => !i || t - peaks[i - 1] >= 20));
});

test('notes carry the quiz with links back to the video', () => {
  const sections = {quiz: 'Q：桥的作用？\nA：连接两岸 [0:05]\n提示：两岸'};
  const md = core.buildNotes({meta: {title: '地图', duration: 100}, bvid: 'BV1xx411c7mD', sections});
  assert.match(md, /## 自测\n\n1\. 桥的作用？\n {3}- 答案：连接两岸 \[0:05\]\(https:\/\/www\.bilibili\.com\/video\/BV1xx411c7mD\/\?t=5\)/);
  assert.doesNotMatch(md, /还没有生成/);
  const html = core.buildHtmlNotes({meta: {title: '地图', duration: 100}, bvid: 'BV1xx411c7mD', sections});
  assert.match(html, /<ol class="quiz"><li><b>桥的作用？<\/b><details><summary>看答案<\/summary>/);
});
