'use strict';
// 2.10: thinking switches per vendor, mind maps, comment digests, the AI theme feed, speech recognition helpers,
// search cards and the standalone HTML notes.
const test = require('node:test');
const assert = require('node:assert/strict');
const ai = require('../src/ai-core.js');
const feed = require('../src/feed-core.js');

const cfg = (provider, extra = {}) => ai.normalizeConfig({provider, ...ai.PROVIDER_BY_ID[provider], apiKey: 'sk-test-0123456789abcdef', ...extra});

test('thinking: each vendor gets its own switch, "auto" sends nothing', () => {
  for (const p of ai.PROVIDERS) assert.deepEqual(ai.thinkingParams(cfg(p.id), 'auto'), {}, p.id);
  assert.deepEqual(ai.thinkingParams(cfg('deepseek'), 'off'), {thinking: {type: 'disabled'}});
  assert.deepEqual(ai.thinkingParams(cfg('deepseek'), 'high'), {thinking: {type: 'enabled'}});
  const claude = ai.thinkingParams(cfg('anthropic', {model: 'claude-sonnet-5-5'}), 'off');
  assert.equal(claude.output_config?.effort, 'low');
  const gem = ai.thinkingParams(cfg('gemini'), 'off');
  assert.ok(gem['generationConfig.thinkingConfig'] || gem.generationConfig?.thinkingConfig, JSON.stringify(gem));
  // The switch is optional: a 400 on it retries without it.
  const req = ai.buildRequest(cfg('deepseek'), {system: 's', messages: [{role: 'user', content: 'x'}], stream: true, thinking: 'off'});
  assert.deepEqual(req.body.thinking, {type: 'disabled'});
  assert.equal(ai.withoutOptional(req).body.thinking, undefined);
});

test('settings: new defaults, and the 2.9 tab names map to 速览', () => {
  const s = ai.settings({});
  assert.equal(s.aiDefaultTab, 'brief'); assert.equal(s.aiOneClick, true); assert.equal(s.aiThinking, 'off');
  assert.equal(s.aiDetail, 'normal'); assert.equal(s.aiFeed, true); assert.equal(s.aiAsrAuto, true);
  assert.equal(ai.settings({aiDefaultTab: 'verdict'}).aiDefaultTab, 'brief');
  assert.equal(ai.settings({aiDefaultTab: 'summary'}).aiDefaultTab, 'brief');
  assert.equal(ai.settings({aiThinking: 'huge'}).aiThinking, 'off');
});

test('mind map: headings and bullets become a tree with times; the SVG escapes text', () => {
  const md = '# 国债危机\n## 起因 [01:20]\n- 利率上升\n  - 美联储加息 [02:05]\n- 财政赤字\n## 影响\n- 债券<script>alert(1)</script>"贬值"';
  const tree = ai.parseMindmap(md, 1329);
  assert.equal(tree.text, '国债危机');
  assert.equal(tree.children.length, 2);
  assert.equal(tree.children[0].t, 80);
  assert.equal(tree.children[0].children[0].children[0].t, 125);
  const layout = ai.layoutMindmap(tree);
  assert.ok(layout.width > 0 && layout.height > 0);
  assert.equal(layout.links.length, layout.nodes.length - 1);
  const svg = ai.mindmapSvg(layout, {interactive: true});
  assert.ok(svg.startsWith('<svg'));
  assert.ok(!svg.includes('<script>'));
  assert.ok(svg.includes('&lt;script&gt;'));
  assert.ok(svg.includes('data-t="80"'));
  // Collapsing a branch hides its children.
  const id = layout.nodes.find(n => n.depth === 1 && n.count).id;
  assert.ok(ai.layoutMindmap(tree, {collapsed: new Set([id])}).nodes.length < layout.nodes.length);
  assert.ok(ai.mindmapMarkdown(tree).includes('美联储加息'));
  // A reply that is still streaming (half a line) parses without throwing.
  assert.doesNotThrow(() => ai.layoutMindmap(ai.parseMindmap(md.slice(0, 23), 0)));
});

test('comments: replies are parsed, pinned and UP 主 marked, budget respected, no user names', () => {
  const json = {code: 0, data: {upper: {mid: 7, top: {rpid: 1, mid: 7, like: 5, content: {message: '置顶说明'}, member: {uname: '某UP'}}},
    replies: [{rpid: 2, mid: 9, like: 12000, content: {message: '讲得好\n第二行'}, member: {uname: '路人甲'}, replies: [{rpid: 3, mid: 7, like: 30, content: {message: '谢谢'}}]},
      {rpid: 4, mid: 10, like: 3, content: {message: ''}}],
    cursor: {all_count: 345, is_end: false, pagination_reply: {next_offset: 'abc'}}}};
  const pg = ai.parseReplies(json);
  assert.equal(pg.total, 345); assert.equal(pg.next, 'abc'); assert.equal(pg.end, false);
  const list = ai.mergeComments([pg, pg]);
  assert.equal(list.filter(c => c.text === '讲得好 / 第二行').length, 1, 'deduplicated across pages');
  assert.ok(list.find(c => c.top)?.up);
  const text = ai.commentsText(list);
  assert.ok(text.includes('置顶') && text.includes('UP 主') && text.includes('1.2万'));
  assert.ok(!text.includes('路人甲') && !text.includes('某UP'));
  const many = Array.from({length: 400}, (_, i) => ({id: String(i), text: '很长的评论'.repeat(20), like: 1, top: false, up: false, replies: []}));
  assert.ok(ai.estimateTokens(ai.commentsText(many, 2000)) <= 2200);
});

test('theme feed: the plan and the picks are parsed defensively', () => {
  const p = ai.parseFeedPlan('```json\n{"label":"下饭","intent":"轻松","keywords":["下饭视频","吐槽<b>","下饭视频"],"order":"pubdate","days":30,"duration":2,"avoid":"教程，广告"}\n```');
  assert.deepEqual(p.keywords, ['下饭视频', '吐槽b']);
  assert.equal(p.order, 'pubdate'); assert.equal(p.days, 30); assert.equal(p.duration, 2);
  assert.deepEqual(p.avoid, ['教程', '广告']);
  assert.equal(ai.parseFeedPlan('{"keywords":[]}'), null);
  assert.equal(ai.parseFeedPlan('{"keywords":["a"],"days":3,"duration":9,"order":"x"}').days, 0);
  assert.equal(ai.parseFeedPlan('{"keywords":["a"]}').days, 0);
  const picks = ai.parseFeedRank('{"picks":[{"i":2,"score":9,"why":"轻松吐槽，边吃边看<img>"},{"i":2,"score":1},{"i":99,"score":8},{"i":0,"score":7}]}', 5);
  assert.deepEqual([...picks.keys()], [2, 0]);
  assert.ok(!picks.get(2).why.includes('<'));
  const prompt = ai.feedRankPrompt('下饭', {intent: '轻松'}, [{title: 't', author: 'a', duration: '3:00', views: '1万', date: '1-1'}]);
  assert.ok(prompt.messages[0].content.includes('0｜t｜a'));
  assert.ok(ai.feedPlanPrompt('下饭', {used: ['吐槽']}).messages[0].content.includes('吐槽'));
});

test('search cards: <em> marks and entities stripped, durations parsed, ids checked, seen respected', () => {
  const items = [
    {type: 'video', bvid: 'BV1xx411c7mD', id: 99, mid: 5, author: 'UP&amp;主', title: '<em class="keyword">下饭</em>&quot;神&quot;作', pic: '//i0.hdslb.com/bfs/archive/a.jpg', play: 23456, video_review: 120, duration: '1:02:03', pubdate: 1700000000, tag: '美食,吐槽'},
    {type: 'video', bvid: 'not-a-bv', title: 'x'},
    {type: 'ketang', bvid: 'BV1xx411c7mE', title: 'y'},
    {type: 'video', bvid: 'BV1xx411c7mF', title: 'z', pic: 'https://evil.test/a.jpg', play: '--', duration: 75}
  ];
  const seen = new Set();
  const out = feed.searchCards(items, seen);
  assert.equal(out.length, 2);
  assert.equal(out[0].title, '下饭"神"作'); assert.equal(out[0].author, 'UP&主');
  assert.equal(out[0].seconds, 3723); assert.equal(out[0].views, '2.3万'); assert.equal(out[0].aid, 99);
  assert.equal(out[1].cover, ''); assert.equal(out[1].seconds, 75); assert.equal(out[1].viewCount, -1);
  assert.equal(feed.searchCards(items, seen).length, 0);
  const q = feed.searchParams({keyword: '下饭', days: 7, now: 1e12, order: 'pubdate', duration: 2});
  assert.equal(q.order, 'pubdate'); assert.equal(q.duration, 2); assert.equal(q.pubtime_end_s - q.pubtime_begin_s, 7 * 86400);
  assert.equal(feed.searchParams({keyword: 'x', order: 'evil'}).order, 'click');
  assert.equal(feed.searchParams({keyword: 'x'}).pubtime_begin_s, undefined);
});

test('speech recognition: presets, key sharing, config errors, chunking and parsing', () => {
  const groq = ai.normalizeAsrConfig({provider: 'groq'});
  assert.equal(groq.baseUrl, 'https://api.groq.com/openai/v1');
  assert.match(ai.asrConfigError({...groq, model: 'whisper-large-v3-turbo'}), /Key/);
  assert.equal(ai.asrConfigError({...groq, model: 'whisper-large-v3-turbo', apiKey: 'k'}), '');
  assert.match(ai.asrConfigError({provider: 'custom', baseUrl: 'http://example.com/v1', model: 'w'}), /https/);
  assert.equal(ai.asrConfigError({provider: 'custom', baseUrl: 'http://127.0.0.1:8000/v1', model: 'w'}), '');
  assert.equal(ai.normalizeAsrConfig({provider: 'custom', baseUrl: 'https://x.test/v1/audio/transcriptions', model: 'w'}).baseUrl, 'https://x.test/v1');
  // Same origin as the chat model: its key is borrowed; another origin never gets it.
  const sf = {provider: 'siliconflow', model: 'FunAudioLLM/SenseVoiceSmall'};
  assert.equal(ai.asrKey(sf, {provider: 'siliconflow', ...ai.PROVIDER_BY_ID.siliconflow, apiKey: 'main-key'}), 'main-key');
  assert.equal(ai.asrKey({provider: 'groq', model: 'w'}, {provider: 'deepseek', ...ai.PROVIDER_BY_ID.deepseek, apiKey: 'main-key'}), '');
  const segs = Array.from({length: 30}, (_, i) => ({start: 1000 + i * 100000, end: 1000 + (i + 1) * 100000 - 1, startTime: i * 60, endTime: (i + 1) * 60}));
  const chunks = ai.asrChunks(segs, {seconds: 600});
  assert.equal(chunks.length, 3);
  assert.equal(chunks[0].byteStart, 1000); assert.equal(chunks[1].startTime, 600); assert.equal(chunks.at(-1).endTime, 1800);
  assert.ok(ai.asrChunks(segs, {seconds: 6000, maxBytes: 250000}).length >= 10, 'byte cap splits too');
  const lines = ai.parseAsr({segments: [{start: 1.5, end: 3, text: ' 你好 '}, {start: 4, end: 5, text: ''}]}, {offset: 600});
  assert.deepEqual(lines, [{from: 601.5, to: 603, text: '你好'}]);
  const spread = ai.parseAsr({text: '第一句话。第二句话比较长一些！'}, {offset: 120, duration: 120});
  assert.equal(spread.length, 2); assert.equal(spread[0].from, 120); assert.ok(spread[1].from > 120 && spread[1].to <= 240.001);
  const timed = ai.parseTimedTranscript('[00:05] 开场\n00:30 正文\n乱写的一行\n[99:00] 太远', {offset: 300, duration: 300});
  assert.deepEqual(timed.map(l => l.from), [305, 330]);
  const wav = ai.wavBytes(new Float32Array(16000), 16000);
  assert.equal(String.fromCharCode(...wav.slice(0, 4)), 'RIFF');
  assert.equal(wav.length, 44 + 32000);
  assert.deepEqual([...ai.fromBase64(ai.toBase64(wav.slice(0, 100)))], [...wav.slice(0, 100)]);
});

test('HTML notes: standalone, escaped, with the mind map in both themes', () => {
  const html = ai.buildHtmlNotes({meta: {title: '标题<script>', owner: 'UP', duration: 600}, bvid: 'BV1SVkHzwEPF', p: 1,
    sections: {brief: '结论：值得看\n一句话：讲清楚了 [01:00]', outline: '[00:00] 开头 — 引子', mindmap: '', comments: '一句话：大家都说好'},
    model: 'm', date: '2026-12-07', svgLight: '<svg id="l"></svg>', svgDark: '<svg id="d"></svg>'});
  assert.ok(html.startsWith('<!doctype html>') || html.startsWith('<!DOCTYPE html>'));
  assert.ok(!html.includes('标题<script>'));
  assert.ok(html.includes('标题&lt;script&gt;'));
  assert.ok(html.includes('t=60'));
  assert.ok(html.includes('<svg id="l">') && html.includes('<svg id="d">'));
  assert.ok(!/<script\b/i.test(html), 'no scripts in the exported page');
});

test('audio Base64 respects byte offsets, padding, and invalid input', () => {
  const source = Uint8Array.from({length: 65542}, (_, i) => i % 256);
  for (const length of [0, 1, 2, 3, 65537]) {
    const file = source.subarray(3, 3 + length);
    const encoded = Buffer.from(file).toString('base64');
    assert.equal(ai.toBase64(file), encoded);
    assert.deepEqual(ai.fromBase64(encoded), file);
  }
  assert.throws(() => ai.fromBase64('???'), {name: 'InvalidCharacterError'});
});
