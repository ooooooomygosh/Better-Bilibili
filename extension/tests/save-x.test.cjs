'use strict';
// 保存 on X: the pure half. Every post, name and id here is invented; the shapes are X's.
const test = require('node:test');
const assert = require('node:assert/strict');
const core = require('../src/save-x-core.js');

const mp4 = (id, size, bitrate, kind = 'ext_tw_video') => ({ content_type: 'video/mp4', bitrate, url: `https://video.twimg.com/${kind}/${id}/pu/vid/avc1/${size}/file${size}.mp4?tag=12` });
const hls = id => ({ content_type: 'application/x-mpegURL', url: `https://video.twimg.com/ext_tw_video/${id}/pu/pl/master.m3u8?tag=12` });
const photo = (key, post, handle = 'paper_boat', ext = 'jpg') => ({ type: 'photo', id_str: '9' + post, media_key: '3_9' + post, media_url_https: `https://pbs.twimg.com/media/${key}.${ext}`, original_info: { width: 3000, height: 2000 }, expanded_url: `https://x.com/${handle}/status/${post}/photo/1` });
const video = (id, post, ms = 12500, handle = 'paper_boat') => ({ type: 'video', id_str: id, media_url_https: `https://pbs.twimg.com/ext_tw_video_thumb/${id}/pu/img/cover.jpg`, original_info: { width: 1920, height: 1080 },
  expanded_url: `https://x.com/${handle}/status/${post}/video/1`, video_info: { aspect_ratio: [16, 9], duration_millis: ms, variants: [hls(id), mp4(id, '480x270', 256000), mp4(id, '1920x1080', 10368000), mp4(id, '640x360', 832000), mp4(id, '1280x720', 2176000)] } });
const gif = (key, post, handle = 'paper_boat', w = 498, h = 280) => ({ type: 'animated_gif', id_str: '8' + post, media_url_https: `https://pbs.twimg.com/tweet_video_thumb/${key}.jpg`, original_info: { width: w, height: h },
  expanded_url: `https://x.com/${handle}/status/${post}/photo/1`, video_info: { aspect_ratio: [16, 9], variants: [{ bitrate: 0, content_type: 'video/mp4', url: `https://video.twimg.com/tweet_video/${key}.mp4` }] } });
const oldUser = (screen_name, name) => ({ user_results: { result: { __typename: 'User', rest_id: '77', legacy: { screen_name, name, entities: { description: { urls: [] } } } } } });
const newUser = (screen_name, name) => ({ user_results: { result: { __typename: 'User', rest_id: '77', core: { screen_name, name }, legacy: { entities: { description: { urls: [] } } } } } });
const tweet = (id, media, { user = oldUser('paper_boat', '纸船'), legacy = {}, ...more } = {}) => ({ __typename: 'Tweet', rest_id: id, core: user, ...more,
  legacy: { id_str: id, full_text: `一段文字 https://t.co/abc${id}`, user_id_str: '77', entities: { media, hashtags: [] }, ...(media.length ? { extended_entities: { media } } : {}), ...legacy } });
const timeline = (...results) => ({ data: { home: { home_timeline_urt: { instructions: [{ type: 'TimelineAddEntries', entries: results.map((result, i) => ({ entryId: `tweet-${i}`, content: { itemContent: { itemType: 'TimelineTweet', tweet_results: { result } } } })) }] } } } });
const byId = posts => Object.fromEntries(posts.map(p => [p.id, p]));
const entries = (post, more = {}) => post.media.map((media, index) => ({ media, post, index, quoted: false, ...more }));

test('a timeline: videos, GIFs, photos, both user shapes, and posts without media left out', () => {
  const posts = core.collect(timeline(
    tweet('1001', [video('501', '1001')]),
    tweet('1002', [gif('GaAbC_1x', '1002')], { user: newUser('paper_boat', '纸船') }),
    tweet('1003', [photo('PhOtO-1', '1003'), photo('PhOtO_2', '1003', 'paper_boat', 'png')]),
    tweet('1004', []),
    { __typename: 'TweetTombstone', tombstone: { text: { text: 'This post is unavailable.' } } },
    { __typename: 'TweetWithVisibilityResults', tweet: tweet('1005', [gif('InsideVis', '1005')]) }));
  assert.deepEqual(posts.map(p => p.id), ['1001', '1002', '1003', '1005']);
  const p = byId(posts);
  assert.equal(p[1001].handle, 'paper_boat');
  assert.equal(p[1002].handle, 'paper_boat');
  assert.equal(p[1002].name, '纸船');
  assert.equal(p[1001].text, '一段文字');
  assert.equal(p[1001].media[0].duration, 12.5);
  assert.deepEqual(p[1001].media[0].variants.map(v => `${v.width}x${v.height}`), ['1920x1080', '1280x720', '640x360', '480x270']);
  assert.equal(p[1002].media[0].type, 'gif');
  assert.deepEqual(p[1003].media.map(m => m.type), ['photo', 'photo']);
});

test('quotes, retweets, long posts, and a video borrowed from someone else', () => {
  const quoted = tweet('2001', [video('601', '2001', 9000, 'tin_robot')], { user: newUser('tin_robot', 'Tin') });
  const outer = tweet('2002', [], { quoted_status_result: { result: quoted }, legacy: { quoted_status_id_str: '2001' },
    note_tweet: { note_tweet_results: { result: { text: '很长的正文，比截断的那段完整' } } } });
  const retweet = tweet('2003', [gif('ReTweet', '2004')], { legacy: { retweeted_status_result: { result: tweet('2004', [gif('ReTweet', '2004', 'tin_robot')], { user: newUser('tin_robot', 'Tin') }) } } });
  const borrowed = tweet('2005', [{ ...video('602', '2999', 9000, 'someone_else'), source_status_id_str: '2999' }], { user: {} });
  const p = byId(core.collect(timeline(outer, retweet, borrowed)));
  assert.deepEqual(Object.keys(p).sort(), ['2001', '2002', '2004', '2005']);
  assert.equal(p[2002].quoted, '2001');
  assert.equal(p[2002].media.length, 0);
  assert.equal(p[2002].text, '很长的正文，比截断的那段完整');
  assert.equal(p[2004].handle, 'tin_robot');
  assert.equal(p[2005].handle, '', 'the link of a borrowed video names its owner, not the poster');
});

test('the other shapes: REST globalObjects, media_entities with media_info, media_results, cards, syndication', () => {
  const rest = { globalObjects: { users: { 77: { id_str: '77', screen_name: 'paper_boat', name: '纸船' } }, tweets: { 3001: { id_str: '3001', user_id_str: '77', full_text: 'x', extended_entities: { media: [gif('RestGif', '3001')] } } } } };
  assert.equal(core.collect(rest)[0].handle, 'paper_boat');

  const api = { __typename: 'ApiVideo', duration_millis: 7000, preview_image: { original_img_url: 'https://pbs.twimg.com/amplify_video_thumb/701/img/a.jpg', original_img_width: 720, original_img_height: 1280 },
    variants: [{ content_type: 'video/mp4', bit_rate: 632000, url: 'https://video.twimg.com/amplify_video/701/vid/avc1/320x568/a.mp4' }, { content_type: 'video/mp4', bit_rate: 2176000, url: 'https://video.twimg.com/amplify_video/701/vid/avc1/720x1280/b.mp4' }] };
  const fresh = { data: { tweetResult: { result: { __typename: 'Tweet', rest_id: '3002', core: newUser('tin_robot', 'Tin'), details: { full_text: '新的样子' }, media_entities: [{ media_key: '13_701', media_results: { result: { media_info: api } } },
    { media_info: { __typename: 'ApiImage', original_img_url: 'https://pbs.twimg.com/media/NewPic.png', original_img_width: 800, original_img_height: 600 } },
    { media_info: { __typename: 'ApiGif', preview_image: { original_img_url: 'https://pbs.twimg.com/tweet_video_thumb/NewGif.jpg' }, variants: [{ content_type: 'video/mp4', url: 'https://video.twimg.com/tweet_video/NewGif.mp4' }] } }] } } } };
  const [post, ...rest2] = core.collect(fresh);
  assert.equal(rest2.length, 0, 'media claimed by a post does not come a second time');
  assert.deepEqual([post.id, post.handle, post.text], ['3002', 'tin_robot', '新的样子']);
  assert.deepEqual(post.media.map(m => m.type), ['video', 'photo', 'gif']);
  assert.deepEqual([post.media[0].variants[0].bitrate, post.media[0].duration, post.media[0].width], [2176000, 7, 720]);

  const card = tweet('3003', [], { card: { legacy: { binding_values: [{ key: 'unified_card', value: { type: 'STRING', string_value: JSON.stringify({ type: 'video_website', media_entities: { '13_702': video('702', '3003') } }) } }] } } });
  assert.equal(core.collect(card)[0].media[0].variants.length, 4);
  assert.equal(core.collect({ id_str: '3004', user: { screen_name: 'tin_robot' }, mediaDetails: [gif('Synd', '3004')] })[0].media[0].type, 'gif');
  assert.deepEqual(core.collect({ a: { media_info: api } }).map(p => [p.id, p.media.length]), [['', 1]]);
  assert.deepEqual(core.collect(null), []);
});

test('bodies: skipped without media, read line by line, and scraped out of inline scripts', () => {
  assert.deepEqual(core.read('{"data":{"viewer":{"rest_id":"77"}}}'), []);
  const lines = [JSON.stringify({ data: {}, hasNext: true }), JSON.stringify({ label: 'x', data: tweet('4001', [gif('Line', '4001')]) })].join('\n');
  assert.equal(core.read(`--abc\nContent-Type: application/json\n\n${lines}\n--abc--`)[0].id, '4001');

  const inner = JSON.stringify(tweet('4002', [video('801', '4002')]));
  const script = `self.__p=self.__p||[];self.__p.push(${JSON.stringify(inner).replace(/\//g, '\\u002F')})`;
  const [found] = core.read(script);
  assert.deepEqual([found.id, found.media[0].variants.length, found.media[0].duration], ['', 4, 12.5]);
  const literal = `$R[7]={video_info:{variants:[{bitrate:832000,url:"https:\\/\\/video.twimg.com\\/amplify_video\\/802\\/vid\\/avc1\\/640x360\\/a.mp4?tag=14"},{url:"https:\\/\\/video.twimg.com\\/amplify_video\\/802\\/vid\\/avc1\\/1280x720\\/b.mp4?tag=14"}]}}`;
  assert.deepEqual(core.read(literal)[0].media[0].variants.map(v => v.height), [720, 360]);
});

test('one medium has one name in the page and in the JSON', () => {
  assert.equal(core.mediaKey('https://pbs.twimg.com/ext_tw_video_thumb/55/pu/img/x.jpg:small'), 'video:55');
  assert.equal(core.mediaKey('https://video.twimg.com/ext_tw_video/55/pu/vid/avc1/640x360/x.mp4'), 'video:55');
  assert.equal(core.mediaKey('https://pbs.twimg.com/tweet_video_thumb/G-a_1?format=jpg&name=small'), 'gif:G-a_1');
  for (const url of ['https://pbs.twimg.com/profile_images/1/a.jpg', 'https://pbs.twimg.com/card_img/1/a?format=jpg', 'blob:https://x.com/1', 'https://evil.example/media/abc', undefined]) assert.equal(core.mediaKey(url), '');
  assert.equal(core.gifUrl('https://pbs.twimg.com/tweet_video_thumb/G-a_1.jpg'), 'https://video.twimg.com/tweet_video/G-a_1.mp4');
  assert.equal(core.gifUrl('https://pbs.twimg.com/media/G-a_1.jpg'), '');
  assert.deepEqual(core.photoFile('https://pbs.twimg.com/media/AbC.png'), { url: 'https://pbs.twimg.com/media/AbC?format=png&name=orig', ext: 'png' });
  assert.deepEqual(core.photoFile('https://pbs.twimg.com/media/AbC?format=webp&name=small'), { url: 'https://pbs.twimg.com/media/AbC?format=jpg&name=orig', ext: 'jpg' });
});

test('menus: a GIF, a short and a long video, photos, a missed video', () => {
  const p = byId(core.collect(timeline(tweet('5001', [gif('Menu', '5001')]), tweet('5002', [gif('Wide', '5002', 'paper_boat', 1280, 720)]), tweet('5003', [video('901', '5003')]), tweet('5004', [video('902', '5004', 95000)]),
    tweet('5005', [photo('One', '5005')]), tweet('5006', [photo('A', '5006'), photo('B', '5006', 'paper_boat', 'png'), photo('C', '5006')]))));
  const menu = id => core.menuFor(entries(p[id]));
  const gifMenu = menu(5001);
  assert.deepEqual([gifMenu.title, ...gifMenu.items.map(i => i.label)], ['保存 GIF', '存为 GIF', '存为 MP4']);
  assert.deepEqual(gifMenu.items[0].job, { kind: 'gif', src: { type: 'url', url: 'https://video.twimg.com/tweet_video/Menu.mp4' }, gif: { width: 498, fps: 0 }, ext: 'gif', name: '@paper_boat_5001_1',
    meta: { title: '一段文字', artist: '纸船 (@paper_boat)', comment: 'https://x.com/paper_boat/status/5001', cover: 'https://pbs.twimg.com/tweet_video_thumb/Menu.jpg' }, site: 'x' });
  assert.deepEqual([gifMenu.items[1].job.kind, gifMenu.items[1].job.ext], ['file', 'mp4']);
  assert.equal(menu(5002).items[0].job.gif.width, 640);

  const short = menu(5003).items;
  assert.deepEqual(short.map(i => i.label), ['1080p', '720p', '360p', '270p', '只要音频', '存为 GIF']);
  assert.equal(short[0].note, '约 16 MB');
  assert.match(short[4].job.src.url, /1280x720/);
  assert.equal(short[4].job.kind, 'm4a');
  assert.match(short[5].job.src.url, /480x270/);
  assert.deepEqual([short[5].job.range, short[5].job.gif], [{ start: 0, end: 12.5 }, { width: 480, fps: 15 }]);
  const tall = { media: { ...p[5003].media[0], variants: core.pickVariants([mp4('903', '720x1280', 2176000), mp4('903', '320x568', 632000)]) }, post: p[5003], index: 0 };
  assert.deepEqual([core.itemsFor(tall)[0].label, core.itemsFor(tall).at(-1).job.gif.width], ['720p', 270], 'an upright clip keeps its longer side at 480');
  assert.match(core.itemsFor(tall).at(-1).job.src.url, /320x568/);
  assert.ok(!menu(5004).items.some(i => i.label === '存为 GIF'), 'a long video is not offered as a GIF');

  assert.deepEqual(menu(5005).items.map(i => [i.label, i.job.src.url, i.job.ext]), [['存原图', 'https://pbs.twimg.com/media/One?format=jpg&name=orig', 'jpg']]);
  const many = menu(5006).items;
  assert.deepEqual(many.map(i => i.label), ['全部保存', '第 1 张', '第 2 张', '第 3 张']);
  assert.deepEqual(many[0].jobs.map(j => `${j.name}.${j.ext}`), ['@paper_boat_5006_1.jpg', '@paper_boat_5006_2.png', '@paper_boat_5006_3.jpg']);
  const viewer = core.menuFor(entries(p[5006]), 1);
  assert.deepEqual([viewer.title, ...viewer.items.map(i => i.label)], ['第 2 张，共 3 张', '存原图', '全部保存']);
  assert.match(viewer.items[0].job.src.url, /\/B\?format=png/);

  const missed = core.menuFor([{ media: { type: 'video', poster: '', variants: [], width: 0, height: 0, duration: 0 }, post: { id: '1', handle: 'a' }, index: 0, quoted: false }]);
  assert.deepEqual([missed.items[0].label, missed.items[0].note, missed.items[0].job], ['没读到这个视频', '刷新页面后再试', undefined]);
  assert.equal(core.menuFor([]).items[0].note, '刷新页面后再试');
});

test('menus: several videos open a level down; a quoted post comes after the own medium', () => {
  const [two, quote] = core.collect(timeline(tweet('6001', [video('911', '6001'), video('912', '6001')]), tweet('6002', [photo('Q', '6002', 'tin_robot')], { user: newUser('tin_robot', 'Tin') })));
  const { items } = core.menuFor(entries(two));
  assert.deepEqual(items.map(i => i.label), ['全部保存', '第 1 个…', '第 2 个…']);
  assert.equal(core.menuFor([items[2].entry]).items[0].job.name, '@paper_boat_6001_2');
  const both = core.menuFor([entries(two)[0], ...entries(quote, { quoted: true })]);
  assert.deepEqual(both.items.map(i => i.label), ['1080p', '720p', '360p', '270p', '只要音频', '存为 GIF', '全部保存', '引用的图片']);
  assert.equal(both.items.at(-1).job.name, '@tin_robot_6002_1');
});

test('the store finds by id and by poster, and forgets the oldest', () => {
  const store = core.createStore(3);
  store.add(core.scrape('"https://video.twimg.com/ext_tw_video/1/vid/1280x720/a.mp4"'));
  store.add(core.collect(tweet('7001', [video('1', '7001')])));
  assert.equal(store.find('https://pbs.twimg.com/ext_tw_video_thumb/1/pu/img/z.jpg').post.id, '7001', 'a post beats a loose record');
  store.add(core.collect(timeline(tweet('7002', [gif('g2', '7002')]), tweet('7003', [gif('g3', '7003')]), tweet('7004', [gif('g4', '7004')]))));
  assert.equal(store.size, 3);
  assert.equal(store.post('7001'), null);
  assert.equal(store.find('https://pbs.twimg.com/ext_tw_video_thumb/1/pu/img/z.jpg'), null);
  assert.equal(store.post('7004').media[0].type, 'gif');
});

test('records from the page are rebuilt: only X hosts, only known fields', () => {
  const good = core.collect(tweet('8001', [video('1', '8001')]));
  assert.deepEqual(core.admit(JSON.parse(JSON.stringify(good))), good);
  const [bad] = core.admit([{ id: '1;drop', handle: '../../etc', name: 5, extra: 1, media: [{ type: 'video', poster: 'https://evil.example/a.jpg', variants: [{ url: 'https://evil.example/a.mp4', content_type: 'video/mp4' }, { url: 'https://video.twimg.com.evil.example/a.mp4' }] }, { type: 'exe' }] }]);
  assert.deepEqual(bad, { id: '', quoted: '', handle: '', name: '', text: '', media: [{ type: 'video', poster: '', variants: [], width: 0, height: 0, duration: 0 }] });
  assert.deepEqual(core.admit('nope'), []);
});

test('cheap: a half-megabyte timeline is read in a few milliseconds', () => {
  const body = JSON.stringify(timeline(...Array.from({ length: 200 }, (_, i) => tweet(String(90000 + i), [video(String(i), String(90000 + i)), photo(`p${i}`, String(90000 + i))]))));
  assert.ok(body.length > 400000, String(body.length));
  core.read(body);
  const from = performance.now();
  assert.equal(core.read(body).length, 200);
  const took = performance.now() - from;
  assert.ok(took < 60, `${took.toFixed(1)} ms`);
});
