const test = require('node:test');
const assert = require('node:assert/strict');
const core = require('../src/slate-watch-core.js');
const outline = require('../src/slate-outline-core.js');
const ai = require('../src/ai-core.js');

// The shape B 站 draws in .bpx-player-pbp (checked on the live player, 2026-12-09): a closed area from the bottom
// edge up to a baseline at y = 80, then one cubic segment per sample, each ending on the sample.
function pbp(ys) {
  let d = 'M 0 100 L 0 80';
  let px = 0, py = 80;
  ys.forEach((y, i) => {
    const x = (i + 1) * (1000 / ys.length);
    d += ` C ${(px + 5).toFixed(1)} ${py.toFixed(1)}, ${(x - 5).toFixed(1)} ${y.toFixed(1)}, ${x.toFixed(1)} ${y.toFixed(1)}`;
    px = x; py = y;
  });
  return `${d} L 1000 100 Z`;
}

test('path end points: absolute and relative commands, implicit line-tos, H/V and Z', () => {
  assert.deepEqual(core.pathPoints('M 0 100 L 0 80 C 5 80, 5 0.8, 10 0.8 L 1000 100 Z'), [{x: 0, y: 100}, {x: 0, y: 80}, {x: 10, y: 0.8}, {x: 1000, y: 100}]);
  assert.deepEqual(core.pathPoints('m10 10 5 5h10v-5l-1-1z'), [{x: 10, y: 10}, {x: 15, y: 15}, {x: 25, y: 15}, {x: 25, y: 10}, {x: 24, y: 9}]);
  assert.deepEqual(core.pathPoints('M1e2,2.5c1,1 2,2 3,3'), [{x: 100, y: 2.5}, {x: 103, y: 5.5}]);
  assert.deepEqual(core.pathPoints(''), []);
  assert.deepEqual(core.pathPoints('M 1 2 C 3 4'), [{x: 1, y: 2}], 'a truncated segment ends the parse');
});

test('pbp samples: closure dropped, density measured from the baseline, in time order', () => {
  const ys = Array.from({length: 100}, (_, i) => (i === 32 ? 0 : 60 + (i % 7)));
  const s = core.pbpSamples(pbp(ys));
  assert.equal(s.length, 101, 'the baseline start plus one sample per segment');
  assert.deepEqual(s[0], {t: 0, v: 0});
  const top = s.reduce((a, b) => (b.v > a.v ? b : a));
  assert.equal(top.v, 1);
  assert.ok(Math.abs(top.t - 0.33) < 1e-9);
  assert.ok(s.every((x, i) => i === 0 || x.t > s[i - 1].t));
  assert.deepEqual(core.pbpSamples('M 0 100 L 0 80 L 1000 80 L 1000 100 Z'), [], 'too few samples');
  assert.deepEqual(core.pbpSamples(pbp(new Array(40).fill(80))), [], 'a flat curve holds nothing');
  assert.deepEqual(core.pbpSamples('nonsense'), []);
});

test('resample, smooth and normalise keep the shape and the range', () => {
  const r = core.resample([{t: 0, v: 0}, {t: 0.5, v: 1}, {t: 1, v: 0}], 5);
  assert.deepEqual(r, [0, 0.5, 1, 0.5, 0]);
  assert.deepEqual(core.resample([], 5), []);
  const sm = core.smooth([0, 0, 4, 0, 0]);
  assert.deepEqual(sm, [0, 1, 2, 1, 0]);
  assert.equal(core.smooth([1, 1, 1], 3).every(x => x === 1), true);
  assert.deepEqual(core.normalise([0, 2, 4]), [0, 0.5, 1]);
  assert.deepEqual(core.normalise([0, 0]), [0, 0]);
});

test('curve path: Catmull-Rom cubic segments inside the box, closed along the bottom', () => {
  const d = core.curvePath([0, 1, 0.5, 0], 300, 20);
  assert.match(d, /^M0,20 C/);
  assert.equal((d.match(/ C/g) || []).length, 3);
  const nums = d.replace(/[MCLZ,]/g, ' ').trim().split(/\s+/).map(Number);
  assert.ok(nums.every(Number.isFinite));
  const ys = nums.filter((_, i) => i % 2 === 1);
  assert.ok(Math.max(...ys) <= 20 && Math.min(...ys) >= 0, 'never below the baseline or above the box');
  assert.ok(d.includes(' 100,1.6'), 'the tallest value reaches 92% of the height');
  assert.match(core.curvePath([0, 1], 10, 10, {closed: true}), / L10,10 L0,10 Z$/);
  assert.equal(core.curvePath([1], 10, 10), '');
});

test('peaks: the highest local maxima, spaced apart, clearly above average', () => {
  const v = new Array(100).fill(1);
  v[20] = 6; v[22] = 5; v[60] = 4; v[90] = 3; v[45] = 1.2;
  const p = core.peaks(v, {count: 3, minGap: 0.08});
  assert.deepEqual(p.map(x => x.i), [20, 60, 90], '22 is too close to 20, 45 is not a real peak');
  assert.ok(p[0].ratio > 5 && p[0].ratio < 6);
  assert.deepEqual(core.peaks(new Array(50).fill(2)), [], 'a flat curve has no peaks');
  assert.deepEqual(core.peaks([0, 0, 0]), []);
  assert.equal(core.peaks(v, {count: 1})[0].i, 20);
});

test('heat: from a pbp path to display values and peaks', () => {
  const ys = Array.from({length: 100}, (_, i) => 70 - 60 * Math.exp(-(((i - 30) / 3) ** 2)) - 40 * Math.exp(-(((i - 75) / 3) ** 2)));
  const h = core.heat(pbp(ys), {points: 200});
  assert.equal(h.values.length, 200);
  assert.equal(Math.max(...h.values), 1);
  assert.equal(h.peaks.length, 2);
  assert.ok(Math.abs(h.peaks[0].t - 0.31) < 0.02 && Math.abs(h.peaks[1].t - 0.76) < 0.02, JSON.stringify(h.peaks));
  assert.ok(h.peaks[0].ratio > h.peaks[1].ratio);
  assert.equal(core.heat('M 0 100 Z'), null);
  assert.equal(core.ratioText(2.36), '×2.4');
  assert.equal(core.ratioText(3), '×3.0');
});

test('clock and chapter readers', () => {
  assert.equal(core.parseClock('14:20'), 860);
  assert.equal(core.parseClock(' 1:02:05 '), 3725);
  assert.ok(Number.isNaN(core.parseClock('--:--')));
  assert.deepEqual(core.viewpoints([{time: '66', title: ' 历史：包衣渊源 '}, {time: 0, title: '总纲'}, {time: 66, title: 'dup'}, {time: 'x', title: 'bad'}, {time: 9, title: ''}]),
    [{from: 0, title: '总纲'}, {from: 66, title: '历史：包衣渊源'}]);
  assert.deepEqual(core.viewpoints(null), []);
});

test('cached AI results: newest of the kinds for this video, none when parts disagree', () => {
  const cache = {v: 1, items: {
    'BV1xx411c7mD:11:brief:m1:subtitle': {text: 'old', at: 1},
    'BV1xx411c7mD:11:brief:m2:subtitle': {text: 'new', at: 5},
    'BV1xx411c7mD:11:outline:m2:subtitle': {text: 'ol', at: 9},
    'BV1xx411c7mD:11:quiz:m2:subtitle': {text: 'q', at: 10},
    'BV1yy411c7mD:22:brief:m2:subtitle': {text: 'other', at: 20},
    'BV1zz411c7mD:1:brief:m:subtitle': {text: 'p1', at: 1},
    'BV1zz411c7mD:2:brief:m:subtitle': {text: 'p2', at: 2},
    'BV1ww411c7mD:3:brief:m:subtitle': {text: '  ', at: 2}
  }};
  assert.equal(core.pickCached(cache, 'BV1xx411c7mD', ['brief', 'verdict']).text, 'new');
  assert.equal(core.pickCached(cache, 'BV1xx411c7mD', ['outline']).text, 'ol');
  assert.equal(core.pickCached(cache, 'BV1zz411c7mD', ['brief']), null, 'two parts cached, the page part is unknown');
  assert.equal(core.pickCached(cache, 'BV1zz411c7mD', ['brief'], '2').text, 'p2');
  assert.equal(core.pickCached(cache, 'BV1ww411c7mD', ['brief']), null, 'empty text');
  assert.equal(core.pickCached(null, 'BV1xx411c7mD', ['brief']), null);
  assert.equal(core.pickCached({v: 2, items: cache.items}, 'BV1xx411c7mD', ['brief']), null);
});

test('速览 line: only where to look, from the picks or else the times the one-liner names', () => {
  assert.deepEqual(core.focusTimes({picks: [{start: 976, end: 1110}, {start: 252, end: 625}, {start: 252}, {start: 1}, {start: 2}]}),
    [{start: 1, end: null}, {start: 2, end: null}, {start: 252, end: 625}], 'sorted, deduplicated, at most three');
  assert.deepEqual(core.focusTimes({picks: []}, [{t: 790, end: null}, {t: 252, end: 625}]), [{start: 252, end: 625}, {start: 790, end: null}]);
  assert.deepEqual(core.focusTimes({picks: [{start: 10, end: 5}]}), [{start: 10, end: null}], 'an end before the start is dropped');
  assert.deepEqual(core.focusTimes(null), []);
  assert.deepEqual(core.focusTimes({verdict: 'full', picks: []}, []), [], 'a verdict alone is no line');
  assert.deepEqual(core.joiners(1), []);
  assert.deepEqual(core.joiners(2), [' 和 ']);
  assert.deepEqual(core.joiners(3), ['、', ' 和 ']);
});

test('publish time, short', () => {
  assert.equal(core.shortDate('2026-12-04 20:00:00', 2026), '12月4日 20:00');
  assert.equal(core.shortDate(' 2026-01-09 08:05 ', 2026), '1月9日 08:05');
  assert.equal(core.shortDate('2024-12-04 20:00:00', 2026), '2024年12月4日');
  assert.equal(core.shortDate('2026-12-04', 2026), '12月4日');
  assert.equal(core.shortDate('3天前', 2026), '');
  assert.equal(core.shortDate(undefined), '');
});

test('chapters: the lane above the progress bar, the chapter under the pointer', () => {
  const ch = (shares, on = -1) => shares.map((share, i) => ({share, state: i === on ? 'on' : i < on ? 'done' : ''}));
  assert.equal(core.laneMode(ch([0.2, 0.3, 0.5]), 1300), 'all');
  assert.equal(core.laneMode(ch([0.02, 0.48, 0.5]), 1300), 'one', 'a 26px chapter has no room for its name');
  assert.equal(core.laneMode(ch(new Array(7).fill(1 / 7)), 3000), 'one');
  assert.equal(core.laneMode([], 1300), 'none');
  assert.equal(core.chapterAt(ch([0.25, 0.25, 0.5]), 0), 0);
  assert.equal(core.chapterAt(ch([0.25, 0.25, 0.5]), 0.3), 1);
  assert.equal(core.chapterAt(ch([0.25, 0.25, 0.5]), 1), 2);
  assert.equal(core.chapterAt([], 0.5), -1);
});

test('rail tabs follow the page: episodes first, AI only when set up, hidden blocks drop their tab; no 工作台 tab', () => {
  assert.deepEqual(core.railTabs({pod: true, podItems: 6, related: true, ai: true, danmaku: true, workspace: true}), ['pod', 'next', 'brief', 'danmaku']);
  assert.deepEqual(core.railTabs({pod: true, podItems: 1, related: true, danmaku: true}), ['next', 'danmaku']);
  assert.deepEqual(core.railTabs({pod: true, podItems: 1, related: false}), ['next'], 'a one-entry collection still sits under 接下来');
  assert.deepEqual(core.railTabs({related: false, workspace: true}), []);
  // A short 选集 list already has the recommendations under it: no second home for them in a 接下来 tab.
  assert.deepEqual(core.railTabs({pod: true, podItems: 5, podShort: true, related: true, danmaku: true}), ['pod', 'danmaku']);
  assert.deepEqual(core.railTabs({pod: true, podItems: 1, podShort: true, related: true}), ['next'], 'a one-entry list is not a 选集 tab');
  assert.deepEqual(core.railTabs({pod: true, podItems: 5, podShort: true, related: true}), ['pod', 'next'], 'never down to one tab: the strip (and 脉络 on it) stays');
  assert.ok(!core.TABS.includes('work'), 'the workbench is only the AI dock now, under 速览');
  assert.deepEqual(core.railShow('next', {podTab: true}), ['related']);
  // A short 选集 list (four or six episodes) has the recommendations under it; a long one fills the column alone.
  assert.deepEqual(core.railShow('pod'), ['pod']);
  assert.deepEqual(core.railShow('pod', {podTab: true, podShort: true}), ['pod', 'related']);
  assert.deepEqual(core.railShow('pod', {podTab: true, podShort: true, related: false}), ['pod'], 'recommendations off: the list alone');
  assert.deepEqual(core.railShow('next'), ['pod', 'related']);
  assert.deepEqual(core.railShow('brief'), ['empty']);
  assert.deepEqual(core.railShow('brief', {aiOpen: true}), ['workspace']);
  assert.deepEqual(core.railShow('danmaku'), ['danmaku']);
  assert.equal(core.pickTab(['pod', 'next', 'brief'], 'brief'), 'brief');
  assert.equal(core.pickTab(['pod', 'next'], 'work'), 'pod', 'a remembered 工作台 falls back to 选集');
  assert.equal(core.pickTab([], 'x'), '');
  assert.deepEqual(Object.keys(core.TAB_LABEL), [...core.TABS]);
});

test('byline: the UP card goes on the toolbar row only when it fits beside the buttons (measured, not assumed)', () => {
  // 1440: a 974px row whose buttons (三连, 分享, 稿件举报, 记笔记, 更多) take 618px; card with 充电 and 已关注 263.8万.
  assert.deepEqual(core.bylineRoom({bar: 974, used: 618, card: 403}), {fits: false, max: 332});
  // The same row with 举报 and 笔记 as icons: the card fits and may grow to the gap before the buttons.
  assert.deepEqual(core.bylineRoom({bar: 974, used: 520, card: 403}), {fits: true, max: 430});
  // 1728: plenty of room.
  assert.equal(core.bylineRoom({bar: 1262, used: 640, card: 390}).fits, true);
  assert.equal(core.bylineRoom({bar: 0, used: 0, card: 100}).fits, false, 'no row measured yet');
  assert.equal(core.bylineRoom({bar: 900, used: 400, card: 0}).fits, false, 'no card');
  assert.equal(core.bylineRoom({bar: 300, used: 400, card: 100}).max, 0);
});

test('选集 list height: down to the column bottom, never under the floor', () => {
  // 1728×1000: the column is 912px tall and the list starts 195px into it.
  assert.equal(core.podHeight({rail: 912, top: 195}), 661);
  assert.equal(core.podHeight({rail: 912, top: 195, reserve: 40}), 677);
  assert.equal(core.podHeight({rail: 812, top: 700}), 240, 'a tall heat block above: the column scrolls instead');
  assert.equal(core.podHeight({}), 240);
  // A scrolling list: whole 40px rows plus its 8px padding at both ends, so no row is cut at the bottom.
  assert.equal(core.podHeight({rail: 912, top: 195, row: 40, pad: 16}), 656);
  assert.equal((core.podHeight({rail: 777, top: 123, row: 40, pad: 16}) - 16) % 40, 0);
});

test('选集 scroll: the current row near the middle, on the row grid', () => {
  // Row 48 of 96 (top 1880) in a 640px window: centred would be 1580, half a row off the grid; it starts at 1600.
  assert.equal(core.podScroll({rowTop: 1880, rowH: 40, view: 640, max: 3200}), 1600);
  // B 站 left it at 1889: the grid puts the top row whole.
  assert.equal(core.podScroll({rowTop: 1889 + 300, rowH: 40, view: 640, max: 3200}) % 40, 0);
  assert.equal(core.podScroll({rowTop: 40, rowH: 40, view: 640, max: 3200}), 0, 'near the start: from the top');
  assert.equal(core.podScroll({rowTop: 3800, rowH: 40, view: 640, max: 3200}), 3200, 'near the end: to the end');
  assert.equal(core.podScroll({rowTop: 400, view: 640, max: 0}), 0, 'nothing to scroll');
});

test('选集 numbers: a 合集 in sections counts on from the sections before', () => {
  assert.equal(core.podFrom('（11/34）', 4), 7, 'tab 11/34, fourth row of its section: rows start at 8');
  assert.equal(core.podFrom('(30/54)', 2), 28);
  assert.equal(core.podFrom('（4/4）', 4), 0);
  assert.equal(core.podFrom('', 3), 0);
  assert.equal(core.podFrom('（2/9）', 5), 0, 'the count is behind the row: unknown, keep the section count');
  assert.equal(core.podFrom('（11/34）', 0), 0, 'the current video is not in the section shown');
});

test('description: B 站 placeholders count as none', () => {
  for (const t of ['', '  ', '-', ' - ', '—', '－', '无', '暂无简介', '...', '\n-\n']) assert.equal(core.blankDesc(t), true, JSON.stringify(t));
  for (const t of ['无聊的一天', '-_-||', 'a', '补一点kz经典歌曲~~']) assert.equal(core.blankDesc(t), false, JSON.stringify(t));
});


test('mini player: docked only while it is at B 站 own bottom-right spot', () => {
  assert.equal(core.miniAtDefault('right: 84px; bottom: 48px;'), true);
  assert.equal(core.miniAtDefault(''), true, 'no inline position: B 站 stylesheet corner');
  assert.equal(core.miniAtDefault('right: 900px; bottom: 48px;'), false, 'dragged to the left');
  assert.equal(core.miniAtDefault('right: 84px; bottom: 600px;'), false, 'dragged up');
  assert.equal(core.miniAtDefault('left: 20px; top: 300px;'), false);
  assert.equal(core.miniAtDefault('width: 360px; right: 20px; bottom: 20px'), true);
});

test('video page CSS: 合集 rows, cards, notices and the one-column left side', () => {
  const css = require('node:fs').readFileSync(require('node:path').join(__dirname, '../src/slate-watch.css'), 'utf8');
  // A collapsed row (.simple-base-item: number, title, stats) has a column for its time, so the time stays on the line.
  // Its number sits in the lead column the 脉络 rows' timecodes use, so both lists' titles start at the same x.
  assert.match(css, /\.video-pod \.simple-base-item\{grid-template-columns:var\(--btr-sl-lead,36px\) minmax\(0,1fr\) auto\}/);
  assert.match(css, /\.video-pod :is\(\.simple-base-item,\.normal-base-item\)\{position:relative;display:grid!important;grid-template-columns:var\(--btr-sl-lead,36px\) minmax\(0,1fr\);/);
  assert.match(css, /html\[data-btr-slate~=watch\]\{--btr-sl-lead:36px;--btr-sl-row-hover:color-mix\(in oklab,var\(--sl-ink\) 4%,transparent\)\}/);
  assert.match(css, /html\[data-btr-slate~=watch\]\[data-btr-sl-lead=long\]\{--btr-sl-lead:48px\}/);
  // Hover tints less than the selected row, in both lists.
  assert.match(css, /\.video-pod :is\(\.simple-base-item,\.normal-base-item\):hover\{background:var\(--btr-sl-row-hover\)!important\}/);
  // 分P inside a 合集 count on their own.
  assert.match(css, /\.page-list>\.page-item::before\{content:"P" counter\(btr-pod-p\)\}/);
  // B 站 pushes the cover link 10px down; the card resets it.
  assert.match(css, /\.video-page-card-small \.video-awesome-img\{top:0!important;left:0!important\}/);
  // Notices on the picture may run to two lines.
  assert.match(css, /\.bpx-player-toast-item\{height:auto!important;min-height:32px/);
  // One column on the player's edges, ordered: player, title, 速览 line, byline, (anything else), card, comments.
  assert.match(css, /\.video-container-v1>\.left-container\{display:flex!important;flex-direction:column!important;align-items:stretch!important\}/);
  const orderOf = sel => Number((css.match(new RegExp(`\\[data-btr-studio\\] \\.left-container>${sel}\\{order:(\\d+)`)) || [])[1]);
  assert.deepEqual(['#playerWrap', '\\.video-info-container', '#btr-sl-verdict', '#arc_toolbar_report', '\\*', '#v_desc', ':is\\(\\.video-tag-container,#btr-sl-more\\)', '#commentapp'].map(orderOf),
    [1, 2, 3, 4, 5, 6, 7, 8]);
  assert.doesNotMatch(css, /grid-template-areas|--btr-sl-desc-h|data-btr-sl-sidestick|#v_desc::before\{content:"简介"/, 'no side column, no 简介 label');
  // B 站's blue fill under the current 合集 section goes.
  assert.match(css, /\.video-pod__slide \.slide-item::before\{content:none!important;background:none!important\}/);
  // The danmaku list sits on the paper: no white panels, no grey footer.
  assert.match(css, /#danmukuBox :is\(\.bpx-player-dm-management,\.bpx-player-dm-function,\.bpx-player-dm-wrap,/);
  // 直播中: the pulsing rings stay inside the avatar.
  assert.match(css, /\.up-panel-container :is\(\.up-avatar-wrap \.live-cycle,\.up-avatar-wrap \.living-tips \.b-img,[^{]*\)\{display:none!important\}/);
  // The reply box edge reads the hairline in both themes.
  assert.match(css, /#commentapp\{--Ga1:var\(--sl-rule-2\)/);
  // The 「UP主觉得很赞」 chip's variables are not defined on an ancestor: that painted B 站's empty tag as a square.
  assert.doesNotMatch(css, /--bili-comment-tag-(bg|color)-(light|dark):/);
  // B 站's grey skeleton under the player does not show through the transparent danmaku bar.
  assert.match(css, /#bilibili-player-placeholder-bottom>\*\{visibility:hidden!important\}/);
  // Recommendation titles keep CJK punctuation off the start of a line.
  assert.match(css, /\.video-page-card-small \.title\{[^}]*word-break:normal!important;line-break:strict!important/);
  // A short 选集 list: the recommendations under it, after a hairline and a quiet 接下来.
  assert.match(css, /\[data-btr-rail-tab=pod\]\[data-btr-rail-show~=related\] \.right-container :is\(\.recommend-list-v1,\.recommend-list-pr\)::before,\n[^{]*\[data-btr-sl-podshort\] \.right-container:has\([^{]*\) :is\(\.recommend-list-v1,\.recommend-list-pr\)::before\{\s*content:"接下来"/,
    'the label under a short list, before and after the strip is live');
  // A scrolling list: padding at both ends and a fade; rows numbered on from earlier sections.
  assert.match(css, /\[data-btr-rail-tab=pod\] \.right-container \.video-pod \.video-pod__body,\n[^{]*\.video-pod__body\{height:auto!important;max-height:max\(240px,var\(--btr-sl-pod-room,250px\) - var\(--btr-sl-outline-h,0px\)\)!important;box-sizing:border-box!important;padding:var\(--sl-s-2,8px\) 0!important\}/);
  assert.match(css, /\[data-btr-sl-podscroll\] \.right-container:has\([^{]*\) \.video-pod \.video-pod__body\{\s*max-height:calc\(16px \+ max\(40px,round\(down,max\(240px,var\(--btr-sl-pod-room,250px\) - var\(--btr-sl-outline-h,0px\)\) - 16px,40px\)\)\)!important;\s*-webkit-mask-image:linear-gradient/);
  assert.match(css, /counter-reset:btr-pod var\(--btr-sl-pod-from,0\)/);
  // The section strip fades only where it has more to scroll to (a scroll timeline).
  assert.match(css, /animation:btr-sl-edges linear both;animation-timeline:scroll\(self inline\)/);
  // A description of "-" is no description; an empty one the server marks itself is none from the first frame.
  // (A description B 站 hides with an inline style is read by slate-watch.js into data-btr-sl-nodesc.)
  assert.match(css, /\[data-btr-sl-nodesc\] \.left-container>#v_desc,\n[^{]*\.left-container:has\(>#v_desc>\.basic-desc-info:empty\)>#v_desc\{display:none!important\}/);
  assert.match(css, /\.left-container:has\(>#v_desc>\.basic-desc-info:empty\)>\.video-tag-container\{margin-top:var\(--sl-s-6,24px\)!important;padding-top:16px!important;border-radius:var\(--sl-r-l\)!important\}/);
  // The resource strip adds no space of its own.
  assert.match(css, /\.left-container>\.video-resource-list\{margin:0!important;padding:0!important\}/);
});

test('moving to another video: nothing fades, the clicked cover fills the black gap, 脉络 turns over with the title', () => {
  const src = require('node:fs').readFileSync(require('node:path').join(__dirname, '../src/slate-watch.js'), 'utf8');
  const css = require('node:fs').readFileSync(require('node:path').join(__dirname, '../src/slate-watch.css'), 'utf8');
  assert.match(src, /if \(!first\) \{ showPoster\(\); settle\(\); \}/);
  assert.doesNotMatch(src + css, /data-btr-sl-swap|data-btr-sl-arrive|awaitSwap|swapFade/, 'no swap fade, no arrival replay');
  // The cover goes only after the player has reset to the next source and has a frame.
  assert.match(src, /posterWait\?\.reset && e\.target instanceof HTMLMediaElement && e\.target\.readyState >= 2/);
  // R2-1 / F3: 脉络's rows are always the decision's own. Until it comes, the rows drawn stay dimmed only while B 站
  // still shows their video; under another video's title the block empties and keeps its place.
  assert.match(src, /if \(!p && outlineDrawn && !sameVideo\(outlineDrawn, pageKey\(\)\) && !turnover && !\(seenVideo && idOf\(\)\?\.key !== videoKey\)\) \{\n\s+outlineEl\.replaceChildren\(\);/);
  assert.match(src, /outlineEl\.classList\.toggle\('stale', \(!o && !!outlineDrawn\) \|\| partBound\(\)\)/);
  // A click on another part's row dims the old part's rows at once, until the address (and the decision) catch up.
  assert.match(src, /partFrom = pageKey\(\); partUntil = performance\.now\(\) \+ 6000;/);
  assert.doesNotMatch(src, /toggle\('stale', \(!o \|\| held\)/, 'a held block shows the new rows, not the old ones dimmed');
  // Only the height is held, only within one video (another part, a later decision) and only while the pointer is in
  // the rail; another video takes its height with B 站's swap. Let go, the block eases to its height once.
  assert.match(src, /const held = !!p && !outlineByUser && outlineH != null && !!outlineDrawn && height !== outlineH && sameVideo\(outlineDrawn, o\.page\) && railHeld\(\) && !early;/);
  assert.match(src, /if \(outlineHeld && !held && p && height !== outlineH && !early && sameVideo\(outlineDrawn, o\.page\)\) easeOutline\(\);/);
  assert.match(src, /if \(!p \|\| held\) \{\n\s+if \(outlineH != null && outlineEl\.style\.height !== `\$\{outlineH\}px`\) outlineEl\.style\.height = `\$\{outlineH\}px`;\n\s+if \(!p\) return;\n\s+\} else \{/);
  assert.match(css, /#btr-sl-outline\.held\{clip-path:inset\(0 0 24px\)\}/);
  // 用 AI 梳理 with the panel already open under 速览 while another tab shows: 速览 comes forward.
  assert.match(src, /globalThis\.__BTR_AI__\?\.open\('outline'\);\n(\s+\/\/[^\n]*\n)+\s+if \(tabMode && tabs\.includes\('brief'\) && tab !== 'brief'\) select\('brief'\);/);
  assert.match(css, /html\[data-btr-slate~=watch\]\[data-btr-sl-railshown\]\[data-btr-rail-tab\] \.right-container #btr-sl-outline\.ease\{transition:height/);
  assert.match(src, /document\.addEventListener\('btr-slate-outline', \(\) => \{ drawOutline\(\);/);
  // The window of rows keeps its place while the pointer is in the rail, and the rows stay the same nodes when only
  // the playing chapter changes.
  assert.match(src, /OUT\.span\(list\?\.length \|\| 0, st\.indexOf\('on'\), p\.rows \|\| OUT\.MAX_ROWS, \{from, hold: railHeld\(\)\}\)/);
  assert.match(src, /if \(sig === outlineSig\) \{/);
  // After a move to another video 脉络 turns over with B 站's title, not before it.
  assert.match(src, /return page && o && o\.page === page && !turnover && !moved \? o : null;/);
  assert.match(src, /if \(!first && id\.bvid !== was\) holdTurnover\(shownTitle\); else endTurnover\(\);/);
  // A tab clicked on the strip drawn before hydration is remembered and shown through memtab at once.
  assert.match(src, /if \(!tabMode\) return byUser && selectEarly\(id\);/);
  assert.match(src, /setAttr\(podTab \? 'data-btr-sl-memtab-pod' : 'data-btr-sl-memtab', id\);/);
  // The list under the pointer: scrolls the reader did not make are undone in the same frame; ours are instant.
  assert.match(src, /else if \(Math\.abs\(b\.scrollTop - podPin\) >= 1\) \{ b\.scrollTo\(\{top: podPin, behavior: 'instant'\}\); return; \}/);
  assert.match(src, /p\.body\.scrollTo\(\{top: p\.to, behavior: 'instant'\}\)/);
  assert.match(css, /\.video-pod__body\{counter-reset:btr-pod var\(--btr-sl-pod-from,0\);[^}]*transition:opacity var\(--sl-dur-2\) var\(--sl-ease-out\)!important;scroll-behavior:auto!important\}/);
});

test('comment components: rules go into their shared sheets, gated on 场记 being on', () => {
  const src = require('node:fs').readFileSync(require('node:path').join(__dirname, '../src/slate-watch.js'), 'utf8');
  const block = src.slice(src.indexOf('const SHEET_RULES'), src.indexOf('const patchedSheets'));
  const rules = [...block.matchAll(/`\$\{ON\}([^`]*)`/g)].map(m => m[1]);
  assert.ok(rules.length >= 10, rules.length);
  assert.match(src, /const ON = ':host-context\(html\[data-btr-slate~=watch\]\)';/);
  assert.ok(rules.some(r => /^ #navbar\{order:-1\}$/.test(r)), '评论 above the vote, level with 简介');
  assert.ok(rules.some(r => /\.tag:not\(:empty\)/.test(r)), 'the empty placeholder tag stays invisible');
  assert.ok(!/rgb\(255, ?102|#?00aeec|0, ?174, ?236/i.test(block), 'no pink or blue vote halves');
});

test('脉络: the plan decides the kind and the exact height from what is known before the first frame', () => {
  const {H} = outline;
  const vp = n => Array.from({length: n}, (_, i) => ({from: i * 60, content: `第 ${i + 1} 段`}));
  // UP主 chapters win over a cached AI outline and over the offer.
  assert.deepEqual(outline.plan({vp: vp(5), idx: {n: 9, notes: 9, t: 1}, ai: true}), {kind: 'up', n: 5, rows: 5, more: 0, notes: false, height: H.cap + 5 * H.row + H.gap});
  assert.equal(outline.plan({vp: vp(5)}).height, 24 + 5 * 32 + 24);
  // Past six rows: six, then 全部 N 段.
  assert.deepEqual(outline.plan({vp: vp(14)}), {kind: 'up', n: 14, rows: 6, more: 14, notes: false, height: 24 + 6 * 32 + 32 + 24});
  // A first chapter after 0:00 gets an 「开头」 row, counted.
  assert.equal(outline.plan({vp: [{from: 30, content: 'a'}, {from: 90, content: 'b'}]}).n, 3);
  // One chapter, none, or not known yet: the cached AI outline, else the offer while AI is usable, else nothing.
  for (const v of [[], vp(1), null]) {
    assert.deepEqual(outline.plan({vp: v, idx: {n: 4, notes: 0, t: 1}}), {kind: 'ai', n: 4, rows: 4, more: 0, notes: false, height: 24 + 4 * 32 + 24});
    assert.deepEqual(outline.plan({vp: v, ai: true}), {kind: 'ask', n: 0, rows: 0, more: 0, notes: false, height: H.ask + H.gap});
    assert.deepEqual(outline.plan({vp: v}), {kind: 'none', n: 0, rows: 0, more: 0, notes: false, height: 0});
  }
  // AI rows carry their notes as a second line when at least half have one; every row is then that tall.
  // Note rows are 48px, so at most four of them before 全部: as tall as six plain rows (272px with 全部).
  assert.deepEqual(outline.plan({idx: {n: 8, notes: 4}}), {kind: 'ai', n: 8, rows: 4, more: 8, notes: true, height: 24 + 4 * 48 + 32 + 24});
  assert.equal(outline.plan({idx: {n: 8, notes: 4}}).height, outline.plan({vp: vp(14)}).height);
  assert.deepEqual(outline.plan({idx: {n: 4, notes: 4}}), {kind: 'ai', n: 4, rows: 4, more: 0, notes: true, height: 24 + 4 * 48 + 24});
  assert.equal(outline.plan({idx: {n: 5, notes: 5}}).more, 5);
  assert.equal(outline.openHeight(outline.plan({idx: {n: 8, notes: 8}})), 24 + 8 * 48 + 32 + 24);
  assert.equal(outline.plan({idx: {n: 8, notes: 3}}).notes, false);
  // No plan is taller than six plain rows and 全部.
  for (let n = 2; n < 30; n++) for (const p of [outline.plan({vp: vp(n)}), outline.plan({idx: {n, notes: n}}), outline.plan({idx: {n, notes: 0}})]) assert.ok(p.height <= 272, JSON.stringify(p));
  // A broken index entry is no outline.
  for (const idx of [{n: 1}, {n: 'x'}, {n: 2.5}, {}, 'junk']) assert.equal(outline.plan({idx, ai: false}).kind, 'none', JSON.stringify(idx));
  // Deterministic, on the 4px grid, opened height lists every row.
  assert.deepEqual(outline.plan({vp: vp(9)}), outline.plan({vp: vp(9)}));
  for (const p of [outline.plan({vp: vp(3)}), outline.plan({idx: {n: 7, notes: 7}}), outline.plan({ai: true})]) assert.equal(p.height % 4, 0, JSON.stringify(p));
  assert.equal(outline.openHeight(outline.plan({vp: vp(14)})), 24 + 14 * 32 + 32 + 24);
  assert.equal(outline.openHeight(outline.plan({vp: vp(3)})), outline.plan({vp: vp(3)}).height);
});

test('脉络: rows in order with the current one in view; the index from the AI cache', () => {
  const list = outline.normalise([{t: 300, title: 'c'}, {from: 0, content: ' a  '}, {time: 120, title: 'b', note: 'nb'}, {from: 120, content: 'dup'}, {from: 'x', content: 'bad'}, {from: 400, content: ''}]);
  assert.deepEqual(list, [{from: 0, title: 'a', note: ''}, {from: 120, title: 'b', note: 'nb'}, {from: 300, title: 'c', note: ''}]);
  assert.deepEqual(outline.states(list, 130), ['done', 'on', '']);
  assert.deepEqual(outline.states(list, 0), ['on', '', '']);
  assert.deepEqual(outline.span(3, 1), [0, 3]);
  assert.deepEqual(outline.span(14, -1), [0, 6], 'before playback from the top');
  assert.deepEqual(outline.span(14, 5), [4, 10], 'one row of what came before the current one');
  assert.deepEqual(outline.span(14, 13), [8, 14], 'the end stays full');
  // The window stays while the playing chapter moves inside it; it turns a page (current second) only at its last row.
  assert.deepEqual(outline.span(14, 5, 6, {from: 4}), [4, 10]);
  assert.deepEqual(outline.span(14, 6, 6, {from: 4}), [4, 10], 'playing on into the next chapter moves only the mark');
  assert.deepEqual(outline.span(14, 8, 6, {from: 4}), [4, 10]);
  assert.deepEqual(outline.span(14, 9, 6, {from: 4}), [8, 14], 'the last row reached: the next page, current second');
  assert.deepEqual(outline.span(14, 2, 6, {from: 4}), [1, 7], 'seeked back before the window');
  assert.deepEqual(outline.span(14, 13, 6, {from: 8}), [8, 14], 'a window at the end keeps its last row');
  assert.deepEqual(outline.span(14, -1, 6, {from: 4}), [4, 10], 'no position yet: where it was');
  // Held (the reader points at the rows): it does not move, whatever plays.
  assert.deepEqual(outline.span(14, 9, 6, {from: 4, hold: true}), [4, 10]);
  assert.deepEqual(outline.span(14, 13, 6, {from: 0, hold: true}), [0, 6]);
  // A start that no longer fits (fewer chapters) is not kept.
  assert.deepEqual(outline.span(8, 7, 6, {from: 5}), [2, 8]);
  assert.deepEqual(outline.span(4, 3, 6, {from: 2, hold: true}), [0, 4]);
  // Playing straight through 14 chapters, the window moves only twice, never by one row.
  let from = null; const starts = [];
  for (let on = 0; on < 14; on++) { const [a] = outline.span(14, on, 6, {from}); if (a !== from) starts.push(a); from = a; }
  assert.deepEqual(starts, [0, 4, 8]);
  const text = '00:00 开场｜先讲背景\n02:00 第一段｜b\n08:00 第二段';
  const cache = {v: 1, items: {
    'BV1AbCdEfGhJ:9:outline:m:subtitle': {text, at: 5, used: 7},
    'BV1AbCdEfGhJ:9:brief:m:subtitle': {text: '结论：挑着看', at: 5},
    'BV1KkKkKkKkK:1:outline:m:subtitle': {text: '00:00 只有一段', at: 9},
    'BV1PpPpPpPpP:1:outline:m:subtitle': {text, at: 1}, 'BV1PpPpPpPpP:2:outline:m:subtitle': {text, at: 2},
    'BV1ZzZzZzZzZ:1:outline:m:subtitle': {text: '01:00 甲｜x\n03:00 乙｜y', at: 3}
  }};
  assert.deepEqual(outline.index(cache, ai.parseOutline), {BV1AbCdEfGhJ: {n: 3, notes: 2, t: 7}, BV1ZzZzZzZzZ: {n: 3, notes: 2, t: 3}},
    'one row too few, parts cached separately and other kinds stay out; a late first chapter counts its 开头 row');
  assert.deepEqual(Object.keys(outline.index(cache, ai.parseOutline, {max: 1})), ['BV1AbCdEfGhJ'], 'the newest first');
  assert.deepEqual(outline.index(null, ai.parseOutline), {});
  // The plan from that index draws exactly as many rows as the cached text holds.
  const idx = outline.index(cache, ai.parseOutline).BV1AbCdEfGhJ;
  assert.equal(outline.plan({idx}).n, outline.normalise(ai.parseOutline(text)).length);
});

test('速览 line: the brief index lists videos whose cached 速览 points at timecodes', () => {
  const cache = {v: 1, items: {
    'BV1AbCdEfGhJ:9:brief:m:subtitle': {text: 'yes', at: 2, used: 4},
    'BV1KkKkKkKkK:9:verdict:m:subtitle': {text: 'no', at: 3},
    'BV1PpPpPpPpP:1:brief:m:subtitle': {text: 'yes', at: 1}, 'BV1PpPpPpPpP:2:brief:m:subtitle': {text: 'yes', at: 2}
  }};
  assert.deepEqual(core.briefIndex(cache, t => t === 'yes'), {BV1AbCdEfGhJ: 4});
  assert.deepEqual(core.briefIndex({}, () => true), {});
  assert.deepEqual(core.briefIndex(cache, () => { throw new Error('x'); }), {});
});

test('description card and 脉络 CSS: final from the first frame', () => {
  const css = require('node:fs').readFileSync(require('node:path').join(__dirname, '../src/slate-watch.css'), 'utf8');
  // Three lines from the server-rendered markup; B 站's toggle never shows; opening is ours.
  assert.match(css, /:not\(\[data-btr-sl-descopen\]\) #v_desc \.basic-desc-info\{display:-webkit-box!important;-webkit-box-orient:vertical!important;-webkit-line-clamp:3!important;\s*height:auto!important;max-height:66px!important;overflow:hidden!important\}/);
  assert.match(css, /\[data-btr-studio\] #v_desc \.toggle-btn\{display:none!important\}/);
  // One card: fill, 12px corners, 16/20 padding, 24px under the byline, 48px above the comments.
  assert.match(css, /\.left-container>#v_desc\{margin:var\(--sl-s-6,24px\) 0 0!important;padding:16px 20px!important;border-radius:var\(--sl-r-l\)!important;background:var\(--sl-fill-well\)!important/);
  assert.match(css, /\.left-container>\.video-tag-container\{margin:0!important;padding:12px 20px 16px!important;border-radius:0 0 var\(--sl-r-l\) var\(--sl-r-l\)!important/);
  assert.match(css, /\.left-container>#commentapp\{margin-top:var\(--sl-s-12,48px\)!important\}/);
  assert.match(css, /\[data-btr-studio\] \.left-container>#arc_toolbar_report\{margin-bottom:0!important\}/);
  // 展开 takes no height: its negative top margin and bottom margin cancel its 22px.
  const more = css.match(/\.left-container>#btr-sl-more\{display:flex;[^}]*\}/)[0];
  const [, top, bottom] = more.match(/margin:(-?\d+)px 0 (\d+)px min\(/).map(Number);
  assert.equal(top + 22 + bottom, 0);
  // D1-11: next to what it opens (64px past the text's measure), on a narrow card 20px in from its right edge.
  assert.match(more, /min\(calc\(100% - 20px\),calc\(var\(--btr-sl-measure,644px\) \+ 84px\)\)/);
  const tagsMore = css.match(/\.video-tag-container \.tag-link\)>#btr-sl-more\{margin-top:(-?\d+)px;margin-bottom:(\d+)px\}/);
  assert.equal(Number(tagsMore[1]) + 22 + Number(tagsMore[2]), 0);
  // The card on both of the column's edges, like the player, the byline and the comment box; inside it one column at a
  // reading measure (the text and tags end 64px or more before its right edge) and 展开 in its bottom-right corner.
  assert.match(css, /\.left-container\{--btr-sl-measure:clamp\(644px,50%,760px\)\}/);
  assert.doesNotMatch(css, /--btr-sl-card-w/, 'no card width of its own');
  assert.match(css, /#v_desc \.basic-desc-info\{max-width:min\(var\(--btr-sl-measure\),100% - 64px\)!important/);
  assert.match(css, /\.video-tag-container \.tag-panel\{height:20px;max-width:min\(var\(--btr-sl-measure\),100% - 64px\);/);
  assert.match(more, /align-self:flex-start;/);
  assert.match(more, /margin:-38px 0 16px min\(calc\(100% - 20px\),calc\(var\(--btr-sl-measure,644px\) \+ 84px\)\);\s*transform:translateX\(-100%\);/);
  assert.doesNotMatch(more, /text-decoration/, 'a control, not drawn like a tag');
  // The byline's lower hairline is clear above a card (still 1px: nothing moves).
  assert.match(css, /\.left-container:has\(>\.video-tag-container \.tag-link\)>#arc_toolbar_report,\n[^{]*>#arc_toolbar_report\{border-bottom-color:transparent!important\}/);
  // A block still being parsed (nothing after it yet) is not drawn until it is whole; the player always is.
  // Each block is named (a :has() in a subject with no class or id would mark every element of the page).
  for (const block of ['#viewbox_report', '.video-info-container', '#arc_toolbar_report', '#v_desc', '.video-tag-container', '#commentapp'])
    assert.ok(css.includes(`#app[data-server-rendered] .left-container>${block}:not(:has(~ *)),`), block);
  assert.doesNotMatch(css, /\.left-container>:not\(#playerWrap\):not\(:has/);
  assert.match(css, /#app\[data-server-rendered\] #arc_toolbar_report:not\(:has\(>\.video-toolbar-right\)\)>\.video-toolbar-left\{visibility:hidden!important\}/);
  // Tag icons in the card's ink, every tag on the 20px row.
  assert.match(css, /\.video-tag-container \.tag-link :is\(svg,\.tag-txt\)\{[^}]*color:inherit!important/);
  assert.match(css, /\.video-tag-container :is\(\.tag-link,\.show-more-btn\)\{[^}]*height:20px!important/);
  // The rail's top is held before the strip and 脉络 are drawn: 脉络's decided height plus the 40px strip and its hairline.
  assert.match(css, /:not\(\[data-btr-rail-tab\]\):not\(\[data-btr-sl-notabs\]\) \.video-container-v1>\.right-container \.right-container-inner::before\{content:"";display:block;flex:none;order:calc\(var\(--btr-sl-up-order,2\) \+ 1\);\s*height:calc\(var\(--btr-sl-outline-h,0px\) \+ 40px\);border-bottom:1px solid var\(--sl-rule\);anchor-name:--btr-sl-reserve\}/);
  // 脉络 and the strip's labels are drawn into that place before Vue has hydrated, in a layer outside B 站's tree laid
  // over it by anchor positioning, then moved into the rail without fading again.
  assert.match(css, /:not\(\[data-btr-rail-tab\]\):not\(\[data-btr-sl-notabs\]\) #btr-sl-railtop\{display:flex;flex-direction:column;position:absolute;position-anchor:--btr-sl-reserve;\s*top:anchor\(top\);left:anchor\(left\);width:anchor-size\(width\);height:anchor-size\(height\)/);
  // Its tabs take clicks (remembered and shown through memtab until the strip is live).
  assert.doesNotMatch(css, /#btr-sl-railtop>#btr-sl-tabs\{pointer-events:none\}/);
  // Nothing of ours has an entrance of its own while the rail comes in (slate.css's one fade covers it): 脉络 fades by
  // itself only as .in (put into a rail already shown), and the nodes brought over from the early layer keep none.
  assert.match(css, /#btr-sl-outline\.in\{animation:btr-sl-fade var\(--sl-dur-3\) var\(--sl-ease-out\) both\}/);
  assert.match(css, /\.right-container :is\(#btr-sl-outline\.still,#btr-sl-tabs\[data-still\]\)\{animation:none!important\}/);
  for (const rule of css.match(/[^{}]*#btr-sl-outline[^{}]*\{[^}]*animation:btr-sl-fade[^}]*\}/g) || []) assert.match(rule, /#btr-sl-outline\.in\{/, rule);
  // 脉络 is exactly the decided height. It lies inside the rail's clip (the column's 2px padding stepped over, no
  // further), its caption on the column's edge.
  const block = css.match(/#btr-sl-railtop>#btr-sl-outline\{display:block;[^}]*\}/)[0];
  assert.match(block, /height:var\(--btr-sl-outline-h,0px\);margin:0 -2px!important;padding:0 2px;overflow:hidden;/);
  assert.match(css, /\.btr-sl-ol\{list-style:none;margin:0 -2px;padding:0\}/);
  assert.match(css, /\.btr-sl-ol button\{[^}]*grid-template-columns:var\(--btr-sl-lead,36px\) minmax\(0,1fr\);[^}]*padding:0 var\(--sl-s-2,8px\);/);
  // Its height eases only once the rail is on screen: a decision made before or during the reveal is drawn at its
  // height in that frame (no slide in view).
  assert.doesNotMatch(block, /transition:height/);
  // And only for the reader's own 全部 / 收起 and for a height held under the pointer being let go (.ease): a decision
  // taken takes its height in one frame, with B 站's content swap, never sliding the list just clicked (F2, F3).
  assert.match(css, /html\[data-btr-slate~=watch\]\[data-btr-sl-railshown\]\[data-btr-rail-tab\] \.right-container #btr-sl-outline\.ease\{transition:height var\(--sl-dur-3\) var\(--sl-ease-out\),opacity var\(--sl-dur-2\) var\(--sl-ease-out\)\}/);
  assert.doesNotMatch(css, /#btr-sl-outline\{transition:height/);
  const wsrc = require('node:fs').readFileSync(require('node:path').join(__dirname, '../src/slate-watch.js'), 'utf8');
  assert.match(wsrc, /if \(b\.classList\.contains\('all'\)\) \{\n\s*\/\/[^\n]*\n\s*easeOutline\(\);/);
  assert.match(wsrc, /function easeOutline\(\) \{\n\s+if \(!outlineEl \|\| !moving\(\)\) return;\n\s+outlineEl\.classList\.add\('ease'\);/);
  assert.equal((wsrc.match(/easeOutline\(\);/g) || []).length, 3, 'eased only for 全部 / 收起, a held height let go, and a part with no 脉络 closing its place');
  for (const [sel, body] of css.matchAll(/([^{}]*)\{([^}]*transition:height[^}]*)\}/g)) assert.match(sel, /\[data-btr-sl-railshown\]/, `a height ease before the reveal: ${sel.trim()} {${body}}`);
  // Fixed row heights matching slate-outline-core H.
  // The caption is one tier: 脉络 and its source in the label type, ink-3, on a 16px line.
  assert.match(css, /\.btr-sl-ol-cap\{[^}]*height:16px;margin:0 0 var\(--sl-s-2,8px\);font:var\(--sl-t-label\);color:var\(--sl-ink-3\)\}/);
  assert.match(css, /\.btr-sl-ol button\{[^}]*height:32px;/);
  assert.match(css, /#btr-sl-outline\.notes \.btr-sl-ol button:not\(\.all\)\{height:48px;/);
  assert.match(css, /#btr-sl-outline\[data-kind=ask\] \.btr-sl-ol-cap\{height:32px;margin:0\}/);
  // The offer is a quiet text button like 全部 N 段, its hit area the line's 32px; no pill.
  const ask = css.match(/\.btr-sl-ol-ask\{[^}]*\}/)[0];
  assert.match(ask, /height:32px;/);
  assert.match(ask, /color:var\(--sl-ink-3\);text-decoration:underline/);
  assert.doesNotMatch(ask, /box-shadow|r-full/);
  // Past, current and coming chapters in three steps; the current one is the selected row, as in 选集, and stays so
  // under the pointer; hover only tints, lighter.
  assert.match(css, /\.btr-sl-ol \.done,\.btr-sl-ol \.done \.tc\{color:var\(--sl-ink-4\)\}/);
  assert.match(css, /\.btr-sl-ol button:hover\{background:var\(--btr-sl-row-hover\);color:var\(--sl-ink\)\}\n\.btr-sl-ol \.on,\.btr-sl-ol \.on:hover\{background:var\(--sl-state-selected\);color:var\(--sl-ink\)\}/);
  assert.match(css, /\.btr-sl-ol \.on::after\{content:"";position:absolute;left:0;top:10px;bottom:10px;width:2px;/);
  assert.deepEqual(outline.H, {cap: 16 + 8, row: 32, note: 48, more: 32, ask: 32, gap: 24});
  // Rules that place blocks under the strip hold before it is drawn too (no 8px jump when it comes in).
  assert.match(css, /html\[data-btr-slate~=watch\]\[data-btr-studio\]:not\(\[data-btr-studio-edit\]\):not\(\[data-btr-sl-notabs\]\) \.right-container:not\(#btr-none\) :is\(\.video-pod,[^)]*\)\{margin-top:var\(--sl-s-2,8px\)!important\}/);
  // No arrival replay of what is already on screen.
  assert.doesNotMatch(css, /data-btr-sl-arrive|btr-sl-sweep|btr-sl-bill/);
});

test('publish time: the value B 站 ends on, in the reader time zone, from the first value written', () => {
  const now = Date.UTC(2026, 11, 10, 12);
  const local = (y, mo, d, h, mi) => {
    const t = new Date(Date.UTC(y, mo - 1, d, h - 8, mi));
    return `${t.getMonth() + 1}月${t.getDate()}日 ${String(t.getHours()).padStart(2, '0')}:${String(t.getMinutes()).padStart(2, '0')}`;
  };
  // The server's text is China time; B 站's script rewrites it in local time. Both give the same short date.
  const ssr = core.pubDate({text: '2026-12-08 18:00:00', ssr: true, now});
  assert.equal(ssr, local(2026, 12, 8, 18, 0));
  const t = new Date(Date.UTC(2026, 11, 8, 10, 0));
  const client = `${t.getFullYear()}-${t.getMonth() + 1}-${t.getDate()} ${t.getHours()}:${String(t.getMinutes()).padStart(2, '0')}:00`;
  assert.equal(core.pubDate({text: client, now}), ssr);
  // The pubdate from the page state wins over any text.
  assert.equal(core.pubDate({epoch: Date.UTC(2026, 11, 8, 10, 0) / 1000, text: 'junk', ssr: true, now}), ssr);
  // Another year: the date only. Nothing usable: ''.
  assert.match(core.pubDate({text: '2024-03-01 12:00:00', ssr: true, now}), /^2024年3月1日$/);
  assert.equal(core.pubDate({text: '昨天', now}), '');
  // The initial state's pubdate, only for the video the state is about.
  const script = 'window.__INITIAL_STATE__={"aid":1,"bvid":"BV1TmsS6DEwP","videoData":{"bvid":"BV1TmsS6DEwP","aid":1,"title":"a \\"pubdate\\":1","pubdate":1795003720,"ctime":1795003720}};';
  assert.equal(core.statePubdate(script, 'BV1TmsS6DEwP'), 1795003720);
  assert.ok(Number.isNaN(core.statePubdate(script, 'BV1AbCdEfGhJ')));
  assert.ok(Number.isNaN(core.statePubdate('nothing', 'BV1TmsS6DEwP')));
});

test('选集 list: the room measured without 脉络, sized by the stylesheet with it', () => {
  // The room does not depend on 脉络: measured with any height of it above the list, the same number.
  assert.equal(core.podRoom({rail: 900, top: 120 + 240, outline: 240}), core.podRoom({rail: 900, top: 120, outline: 0}));
  // podFit is the stylesheet's formula: max(240, room − 脉络), whole 40px rows plus 16px for a scrolled list.
  const css = require('node:fs').readFileSync(require('node:path').join(__dirname, '../src/slate-watch.css'), 'utf8');
  assert.match(css, /max-height:max\(240px,var\(--btr-sl-pod-room,250px\) - var\(--btr-sl-outline-h,0px\)\)!important/);
  const cssLong = (room, ol) => 16 + Math.max(40, Math.floor((Math.max(240, room - ol) - 16) / 40) * 40);
  for (const room of [200, 300, 577, 700, 1003]) for (const ol of [0, 56, 112, 240, 272]) {
    assert.equal(core.podFit({room, outline: ol}), Math.max(240, room - ol));
    assert.equal(core.podFit({room, outline: ol, row: 40, pad: 16}), cssLong(room, ol), `${room} ${ol}`);
  }
  // A list is short (no scrolling) only when its rows and its 16px of padding fit: 16 rows (640px) do not fit 643px.
  assert.equal(core.podShort({content: 640, pad: 16, room: 643, outline: 0}), false);
  assert.equal(core.podShort({content: 627, pad: 16, room: 643, outline: 0}), true);
  assert.equal(core.podShort({content: 200, pad: 16, room: 643, outline: 240}), true);
  assert.equal(core.podShort({content: 400, pad: 16, room: 643, outline: 240}), false);
  for (const room of [300, 643, 700]) for (const ol of [0, 112, 272]) for (let content = 40; content < 800; content += 40)
    assert.equal(core.podShort({content, pad: 16, room, outline: ol}), content + 16 <= core.podFit({room, outline: ol}));
  // B 站's list never animates its height or its scroll; it shows once it is final, with a limit of its own.
  assert.match(css, /:not\(\[data-btr-sl-podready\]\) \.right-container \.video-pod \.video-pod__body\{opacity:0;animation:btr-sl-podlate var\(--sl-dur-2\) var\(--sl-ease-out\) 6s both\}/);
  // A 合集 entry with parts is open from the first frame, as B 站's script opens it.
  assert.match(css, /#app\[data-server-rendered\] \.right-container \.video-pod \.multi-p:has\(>\.simple-base-item\.head\.active\)>\.page-list\{display:block!important\}/);
  // 分P's header (a generic title and a view toggle) goes; the tab carries the count.
  assert.match(css, /\.right-container \.video-pod \.video-pod__header:not\(:has\(a\.title,\.header-bottom\)\)\{display:none!important\}/);
  // Every tab's blocks start 8px under the strip.
  assert.match(css, /:is\(\.video-pod,\.base-video-sections-v1,\.multi-page-v1,\.recommend-list-v1,\.recommend-list-pr,#danmukuBox,#btr-video-workspace\)\{margin-top:var\(--sl-s-2,8px\)!important\}/);
  assert.match(css, /#danmukuBox \.bui-collapse-header\{position:absolute!important;right:0!important;top:-49px!important/);
});

test('title, data line and byline: the same size before and after B 站 script fills them in', () => {
  const css = require('node:fs').readFileSync(require('node:path').join(__dirname, '../src/slate-watch.css'), 'utf8');
  // Every item of the data line is a 20px box; the publish time is too, long or short.
  assert.match(css, /\.video-info-detail-list>\.item\{display:inline-flex!important;align-items:center!important;[^}]*height:20px!important;line-height:20px!important\}/);
  assert.match(css, /html\[data-btr-slate~=watch\] \.video-info-detail-list \.pubdate-ip-text\{display:inline-flex!important;align-items:center;height:20px;line-height:20px;white-space:nowrap\}/);
  assert.match(css, /\.video-info-detail-list :is\(\.view,\.dm,\.copyright\)>svg\{display:none!important\}/);
  // 足迹, 笔记, 举报 and 更多 as icons at the row's end, as wide as what is there (no slot held for them): 更多 last on the
  // player's edge. They are held until B 站 has drawn them (html[data-btr-sl-tbdone]). The like pill and 分享 start
  // the row's buttons, right after the UP card on the byline (--btr-sl-up-w): they are drawn with the row (on the
  // byline from the pass that knows the card's width), and an icon B 站 adds later fills free space, so nothing moves.
  assert.match(css, /#arc_toolbar_report \.video-toolbar-right\{[^}]*justify-content:flex-end!important;[^}]*margin:0 0 0 auto!important;\s*flex:none;width:auto!important;min-width:0!important;box-sizing:border-box\}/);
  assert.doesNotMatch(css, /width:172px/);
  assert.match(css, /\[data-btr-studio\]:not\(\[data-btr-sl-tbdone\]\) #arc_toolbar_report \.video-toolbar-right,\n[^{]*\[data-btr-sl-byline\]:not\(\[data-btr-sl-upw\]\) #arc_toolbar_report \.video-toolbar-left-main\{visibility:hidden;opacity:0;animation:btr-sl-tblate /);
  assert.doesNotMatch(css, /:not\(\[data-btr-sl-tbdone\]\) #arc_toolbar_report \.video-toolbar-left\{/, 'the pill never waits for the icons');
  assert.match(css, /\[data-btr-sl-byline\] #arc_toolbar_report \.video-toolbar-left\{justify-content:flex-start!important;padding-left:calc\(var\(--btr-sl-up-w,0px\) \+ var\(--sl-s-6,24px\)\)!important/);
  const bylineSrc = require('node:fs').readFileSync(require('node:path').join(__dirname, '../src/slate-watch.js'), 'utf8');
  assert.match(bylineSrc, /localSize\(g\.bar\.parentElement, '--btr-sl-up-w', g\.w\);/);
  assert.match(bylineSrc, /localSize\(body\.closest\(RIGHT\), '--btr-sl-pod-room', g\.room\);/);
  assert.match(bylineSrc, /if \(!ready \|\| !node\) return setVar\(key, value\);/);
  assert.match(bylineSrc, /for \(const \[key, node\] of sizeNodes\) node\.style\.removeProperty\(key\);/);
  // A new UP主 after a move inside the page: the card is watched, so the pill's offset follows in the same frame.
  assert.match(bylineSrc, /if \(up\) upWatch\.observe\(up, \{subtree: true, childList: true, characterData: true\}\);/);
  assert.match(css, /@keyframes btr-sl-tblate\{from\{visibility:hidden;opacity:0\}to\{visibility:visible;opacity:1\}\}/, 'a limit of its own if the script never says so');
  assert.match(css, /@starting-style\{\s*html\[data-btr-slate~=watch\]\[data-btr-slate~=motion\]\[data-btr-sl-tbdone\] #arc_toolbar_report \.video-toolbar-right>\*\{opacity:0\}/, 'an icon added later fades in');
  // 分享 belongs to the like pill (8px after it); its count takes its own width (B 站: a 56px box). After hydration the
  // count is an absolutely positioned span inside that box: kept in flow, or the auto width is 0 and the count vanishes.
  assert.match(css, /\.toolbar-left-item-wrap:has\(\.video-share-wrap\)\{margin-left:var\(--sl-s-2,8px\)!important;padding:0!important\}/);
  assert.match(css, /#arc_toolbar_report :is\(\.video-share-info,\.video-share-info-text\)\{position:static!important;width:auto!important;/);
  // The counts in boxes of their own size: a count that lands later does not move the pill's edges.
  assert.match(css, /\.video-toolbar-left-item:not\(\.video-share-wrap\)>\.video-toolbar-item-text\{min-width:44px;text-align:left\}/);
  // Dividers as a background layer (a positioned 1px line at a fractional x drew a second seam).
  assert.doesNotMatch(css, /\.video-toolbar-left-item::before\{content:""/);
  assert.match(css, /:not\(:has\(\.video-share-wrap\)\) \.video-toolbar-left-item\{\s*background:linear-gradient\(var\(--sl-rule-2\),var\(--sl-rule-2\)\) 0 50%\/1px 16px no-repeat!important\}/);
  const wsrc = require('node:fs').readFileSync(require('node:path').join(__dirname, '../src/slate-watch.js'), 'utf8');
  assert.match(wsrc, /const drawn = !!right\?\.querySelector\(':scope > :is\(\.video-complaint, \.video-note, \.travel-trace-entry-root\)'\);/);
  assert.match(wsrc, /return Math\.ceil\(used \+ Math\.max\(RIGHT_MAX, right\) \+ n \* 4 \+ 12\);/, 'the card\'s room counts the icons at their most');
  const orders = ['travel-trace-entry-root', 'video-note', 'video-complaint', 'video-tool-more'].map(c => Number((css.match(new RegExp(`\\.video-toolbar-right>\\.${c}\\{order:(\\d+)\\}`)) || [])[1]));
  assert.deepEqual(orders, [1, 2, 3, 4]);
  // The UP name centred on the 40px line of the avatar and the buttons.
  assert.match(css, /\[data-btr-sl-byline\] \.up-panel-container \.up-info__detail\{min-width:0;margin:0!important\}/);
  assert.doesNotMatch(css, /@media \(max-width:1599px\)\{\s*html\[data-btr-slate~=watch\]\[data-btr-studio\] #arc_toolbar_report/);
  // The UP card's buttons fill a slot of one size from the first frame, from the left, 关注 first (no hole after the
  // name without 充电); placeholders take no room.
  assert.match(css, /\.up-panel-container \.upinfo-btn-panel\{justify-content:flex-start!important;min-width:238px;box-sizing:border-box\}/);
  assert.match(css, /\.upinfo-btn-panel>\.follow-btn\{order:-1;min-width:146px!important\}/);
  assert.match(css, /\.upinfo-btn-panel>\.default-btn:empty\{display:none!important\}/);
  // 下一个 is there whatever 连播 turns out to be.
  assert.match(css, /\.next-play \.video-page-card-small \.info::before\{content:"下一个";display:block;height:16px;/);
  assert.doesNotMatch(css, /:has\(\.switch-btn\.on\) \.video-page-card-small/);
  // A late change of 脉络 eases the held place once the rail is on screen; the first decision takes it at once.
  assert.match(css, /\[data-btr-sl-railshown\][^{]*\.right-container-inner::before\{\s*transition:height var\(--sl-dur-3\) var\(--sl-ease-out\)\}/);
  assert.match(css, /#btr-sl-railtop>#btr-sl-outline\{flex:1 1 auto;height:auto!important;min-height:0\}/);
  // A balanced title breaks between words.
  assert.match(css, /h1\.video-title\{[^}]*text-wrap:balance;max-width:30em;\s*word-break:keep-all;overflow-wrap:anywhere;text-spacing-trim:trim-start\}/);
  // A title opening with 【 starts at the edge on every line, in the rail too.
  // B 站 hangs the same bracket with a text-indent of its own; with both, the bracket left the clamped box and was cut.
  assert.match(css, /\.video-pod__item \.title\{[^}]*text-spacing-trim:trim-start;text-indent:0!important\}/);
  assert.match(css, /\.video-page-card-small \.title\{[^}]*text-spacing-trim:trim-start;text-indent:0!important\}/);
  // The comment sheets: the reply box in the card's well, comment text at a measure.
  const src = require('node:fs').readFileSync(require('node:path').join(__dirname, '../src/slate-watch.js'), 'utf8');
  assert.match(src, /`\$\{ON\} #editor\{background-color:var\(--sl-fill-well\)!important;border-color:transparent!important/);
  assert.match(src, /`\$\{ON\} #content\{max-width:min\(52em,100%\)\}`/);
  assert.match(src, /patchSheets\(comment, '#content'\);/);
});

test('脉络 on a short window: four rows (three with notes), from the height known at document_start', () => {
  const vp = n => Array.from({length: n}, (_, i) => ({from: i * 60, content: `第 ${i + 1} 段`}));
  assert.equal(outline.SHORT_VH, 1000);
  // Under 1000px: four plain rows then 全部; three note rows. At 1000 and over (or unknown): six and four, as before.
  assert.deepEqual(outline.plan({vp: vp(8), vh: 900}), {kind: 'up', n: 8, rows: 4, more: 8, notes: false, height: 24 + 4 * 32 + 32 + 24});
  assert.deepEqual(outline.plan({idx: {n: 8, notes: 8}, vh: 900}), {kind: 'ai', n: 8, rows: 3, more: 8, notes: true, height: 24 + 3 * 48 + 32 + 24});
  assert.deepEqual(outline.plan({vp: vp(4), vh: 900}), {kind: 'up', n: 4, rows: 4, more: 0, notes: false, height: 24 + 4 * 32 + 24});
  assert.equal(outline.plan({vp: vp(5), vh: 999}).rows, 4);
  for (const vh of [1000, 1440, 0, undefined, NaN, 'x']) assert.equal(outline.plan({vp: vp(8), vh}).rows, 6, String(vh));
  assert.equal(outline.plan({idx: {n: 8, notes: 8}, vh: 1080}).rows, 4);
  // The same input gives the same plan (slate-boot.js and slate-watch.js call it with the same window height), and
  // 全部 still opens every row.
  assert.deepEqual(outline.plan({vp: vp(9), vh: 900}), outline.plan({vp: vp(9), vh: 900}));
  assert.equal(outline.openHeight(outline.plan({vp: vp(9), vh: 900})), 24 + 9 * 32 + 32 + 24);
  // The folded window turns pages of four rows.
  assert.deepEqual(outline.span(9, 0, outline.plan({vp: vp(9), vh: 900}).rows), [0, 4]);
  assert.deepEqual(outline.span(9, 3, 4, {from: 0}), [2, 6]);
  // Never taller than 4 rows and 全部 (or 3 note rows and 全部) on a short window: 208 / 224px, 4px grid.
  for (let n = 2; n < 30; n++) {
    for (const p of [outline.plan({vp: vp(n), vh: 800}), outline.plan({idx: {n, notes: n}, vh: 800}), outline.plan({idx: {n, notes: 0}, vh: 800})]) {
      assert.ok(p.height <= 224, JSON.stringify(p));
      assert.equal(p.height % 4, 0);
    }
  }
});

test('脉络 on a later visit: the chapter count remembered per page plans the rows before the player answers', () => {
  const vp = n => Array.from({length: n}, (_, i) => ({from: i * 60, content: `第 ${i + 1} 段`}));
  // While the answer is not known (vp null), a remembered count of two or more plans the UP主's rows at once.
  assert.deepEqual(outline.plan({vpn: 8}), outline.plan({vp: vp(8)}));
  assert.deepEqual(outline.plan({vpn: 8, vh: 900}), outline.plan({vp: vp(8), vh: 900}));
  // The answer itself wins (a different count, or none), and a count under two plans as if nothing were known.
  assert.equal(outline.plan({vp: vp(3), vpn: 8}).n, 3);
  assert.equal(outline.plan({vp: [], vpn: 8, ai: true}).kind, 'ask');
  for (const vpn of [0, 1, null, 2.5, '8']) assert.equal(outline.plan({vpn, idx: {n: 4, notes: 0}}).kind, 'ai', String(vpn));
  // The index: counts after normalise (an added 开头 row counts; one chapter is none), newest first, at most 400.
  assert.equal(outline.vpCount(vp(5)), 5);
  assert.equal(outline.vpCount([{from: 30, content: 'a'}, {from: 90, content: 'b'}]), 3);
  assert.equal(outline.vpCount([{from: 0, content: 'a'}]), 0);
  assert.equal(outline.vpCount(null), 0);
  let idx = outline.remember(null, 'BV1aaaaaaaaa', 5);
  idx = outline.remember(JSON.stringify(idx), 'BV1bbbbbbbbb|2', 0);
  idx = outline.remember(idx, 'BV1aaaaaaaaa', 6);
  assert.deepEqual(Object.keys(idx), ['BV1aaaaaaaaa', 'BV1bbbbbbbbb|2']);
  assert.equal(outline.recall(JSON.stringify(idx), 'BV1aaaaaaaaa'), 6);
  assert.equal(outline.recall(idx, 'BV1bbbbbbbbb|2'), 0);
  assert.equal(outline.recall(idx, 'BV1ccccccccc'), null);
  for (const raw of ['junk', '[1,2]', '{"BV1aaaaaaaaa":-1}', '{"BV1aaaaaaaaa":"5"}', null]) assert.equal(outline.recall(raw, 'BV1aaaaaaaaa'), null, raw);
  let big = {};
  for (let i = 0; i < 450; i++) big = outline.remember(big, `BV${String(i).padStart(10, '0')}`, i % 9);
  assert.equal(Object.keys(big).length, outline.INDEX_MAX);
  assert.equal(Object.keys(big)[0], `BV${String(449).padStart(10, '0')}`, 'the newest first');
  assert.equal(outline.recall(big, `BV${String(0).padStart(10, '0')}`), null, 'the oldest fell off');
  // Bad input leaves the index as it was.
  assert.deepEqual(outline.remember(idx, '', 3), idx);
  assert.deepEqual(outline.remember(idx, 'BV1ddddddddd', -1), idx);
});

test('the frame pass: every script reads before any writes, once per frame, one job per key', () => {
  const studioCore = require('../src/studio-core.js');
  const frames = [], idles = [], laid = [], log = [];
  // A frame: its animation callbacks, then layout, then the pass (after layout, before paint).
  const f = studioCore.makeFrame({raf: fn => frames.push(fn), idle: fn => idles.push(fn), layout: fn => laid.push(fn)});
  const tick = () => { const now = frames.splice(0); now.forEach(fn => fn()); log.push('layout'); laid.splice(0).forEach(fn => fn()); };
  f.request('boot', {read: () => { log.push('boot:read'); return 1; }, write: v => log.push(`boot:write ${v}`)});
  f.request('watch', {read: () => { log.push('watch:read'); return 2; }, write: v => log.push(`watch:write ${v}`)});
  // The same key again in the same frame replaces the first job; one frame callback only.
  f.request('watch', {read: () => { log.push('watch:read2'); return 3; }, write: v => log.push(`watch:write ${v}`)});
  assert.equal(frames.length, 1);
  assert.equal(f.pending(), true);
  tick();
  // After the frame's layout: every read, then every write.
  assert.deepEqual(log, ['layout', 'boot:read', 'watch:read2', 'boot:write 1', 'watch:write 3']);
  assert.equal(f.pending(), false);
  // Asked again from inside a write (or another observer's report): the next frame, set up from its animation
  // callbacks, never from inside this report.
  log.length = 0;
  f.request('a', {read: () => 0, write: () => f.request('a', {read: () => log.push('next'), write: () => {}})});
  tick();
  assert.equal(laid.length, 0);
  assert.equal(frames.length, 1);
  tick();
  assert.deepEqual(log, ['layout', 'layout', 'next']);
  // Without an observer (or in a test without one) the pass runs in the animation callback itself.
  const plain = studioCore.makeFrame({raf: fn => fn(), idle: null, layout: null});
  let wrote = 0;
  plain.request('x', {read: () => 5, write: v => { wrote = v; }});
  assert.equal(wrote, 5);
  // Work that can wait goes to idle time.
  let ran = false;
  f.later(() => { ran = true; });
  assert.equal(ran, false);
  idles.shift()();
  assert.equal(ran, true);
  // The page's scripts share one pass: the second load of the core keeps the first one's.
  assert.equal(studioCore.frame, globalThis.__BTR_FRAME__);
  const src = n => require('node:fs').readFileSync(require('node:path').join(__dirname, `../src/${n}`), 'utf8');
  assert.match(src('studio-core.js'), /const frame = root\.__BTR_FRAME__ \|\| makeFrame\(\);/);
  assert.match(src('slate-watch.js'), /pass\.request\('slate-watch', \{read: readPass, write: writePass\}\)/);
  assert.match(src('watch-layout.js'), /pass\.request\('watch-layout', \{read: measure, write: sync\}\)/);
  // slate-watch.js writes nothing in its read pass, and leaves the comments' sheets and the heat curve to idle time.
  const watch = src('slate-watch.js');
  const read = watch.slice(watch.indexOf('function readPass()'), watch.indexOf('function writePass('));
  assert.doesNotMatch(read, /setAttr|setVar|setProperty|append|insertBefore|remove\(|replaceChildren|newVideo|teardown/);
  assert.match(watch, /if \(!commentsLater\) \{ commentsLater = true; pass\.later\(syncComments\); \}/);
  // Under the layout watch-layout.js takes its column's width from its ResizeObserver, not from a layout read.
  assert.match(src('watch-layout.js'), /if \(globalThis\.__BTR_STUDIO__\?\.active\(\)\) return side === rail && railWidth >= 270 \? side : null;/);
});

test('宽屏 under the layout: the player spans both columns, as tall as the window allows; the columns keep their widths', () => {
  const studioCore = require('../src/studio-core.js');
  for (const [vw, vh] of [[1440, 900], [1728, 1000], [1920, 1080], [2560, 1440], [1280, 720]]) {
    const g = studioCore.geometry({vw, vh, top: 88, title: 100, gutter: 58});
    assert.equal(g.full, g.player + g.gap + g.rail, `${vw}`);
    const bar = vw > 1680 ? 56 : 46;
    const picture = g.fullHeight - bar;
    assert.ok(picture <= Math.round(g.full * 9 / 16), 'never taller than 16:9 at its width');
    assert.ok(picture <= vh - 88 - 20 - bar, 'the whole player in the window');
    assert.ok(picture >= g.height - bar, 'never smaller than the normal player');
  }
  // 宽屏 does not take the card out of the rail when the layout keeps both columns.
  const src = require('node:fs').readFileSync(require('node:path').join(__dirname, '../src/watch-layout.js'), 'utf8');
  assert.match(src, /const kept = screen === 'wide' && !!globalThis\.__BTR_STUDIO__\?\.active\(\);/);
});

test('the mini player stays above B 站 fixed reply bar; comments start on the column edge; the date follows a move', () => {
  const css = require('node:fs').readFileSync(require('node:path').join(__dirname, '../src/slate-watch.css'), 'utf8');
  const src = require('node:fs').readFileSync(require('node:path').join(__dirname, '../src/slate-watch.js'), 'utf8');
  for (const side of ['left', 'right']) {
    assert.match(css, new RegExp(`\\[data-btr-studio=${side}\\]\\[data-btr-sl-minidock\\] \\.bpx-player-container\\[data-screen=mini\\]:not\\(\\[style\\*=left\\],\\[style\\*=top\\]\\)\\{[^}]*bottom:var\\(--sl-s-6,24px\\)!important;\\s*translate:0 min\\(0px,var\\(--sl-s-6,24px\\) - var\\(--btr-sl-mini-lift,0px\\)\\)\\}`));
  }
  // The lift is the bar's height plus 12px, only while the bar is fixed to the window and the player docked.
  assert.match(src, /querySelector\('\.bili-comments-bottom-fixed-wrapper'\)/);
  assert.match(src, /const dock = dockedMini\(\), up = dock && lift > 0;/);
  assert.match(src, /setVar\('--btr-sl-mini-lift', up \? `\$\{lift \+ 12\}px` : ''\);/);
  // It glides (never a jump) both ways, asked for in the frame the bar is first drawn: the bar's insertion asks for the
  // pass. No attribute of its own for the lift any more.
  assert.doesNotMatch(src, /data-btr-sl-minilift/);
  assert.match(css, /\[data-btr-sl-minidock\] \.bpx-player-container\[data-screen=mini\]:not\(\[style\*=left\],\[style\*=top\]\)\{transition:translate var\(--sl-dur-soft,420ms\) var\(--sl-spring-soft/);
  // The lift is a translate, never an animated bottom (no layout per frame).
  assert.doesNotMatch(css, /transition:bottom/);
  assert.match(css, /\[data-btr-studio=left\]\[data-btr-sl-minidock\] \.bpx-player-container\[data-screen=mini\]:not\(\[style\*=left\],\[style\*=top\]\)\{[^}]*border-radius:var\(--sl-r-l\)/);
  assert.match(src, /if \(root\) barWatch\.observe\(root, \{childList: true\}\);/);
  // The reply box runs to the column's right edge, the card's (B 站 takes an 80px lane off its width).
  assert.match(src, /`\$\{ON\} #comment-area\{width:calc\(100% - 64px\)!important\}`/);
  // Comment avatars on the column's edge, their text 16px after (64px lane), replies on the same column.
  assert.match(src, /'#user-avatar': \[\n\s*`\$\{ON\} #user-avatar\{left:0!important\}`,\n\s*`\$\{ON\} #body\{padding-left:64px!important\}`/);
  assert.match(src, /`\$\{ON\} #expander\{padding-left:64px!important\}`/);
  assert.match(src, /`\$\{ON\} #div\{margin-left:64px!important\}`/);
  assert.match(src, /`\$\{ON\} #user-avatar\{width:64px!important;justify-content:flex-start!important\}`/);
  // Every sheet is searched once per key, not on every pass.
  assert.match(src, /if \(seen\.has\(key\)\) continue;/);
  // B 站's new date after a move is written short in the same task (a MutationObserver), not one pass later.
  assert.match(src, /const dateWatch = new MutationObserver\(\(\) => \{ if \(on\) syncDate\(document\.querySelector\(CONTAINER\)\); \}\);/);
  // The rail's reveal (data-btr-sl-railshown) is slate-boot.js's alone.
  assert.doesNotMatch(src, /setAttr\('data-btr-sl-railshown'/);
  // The layout editor's name chip has room above the UP card.
  assert.match(css, /\[data-btr-studio-edit\] \.right-container-inner>\.up-panel-container\{padding-top:var\(--sl-s-6,24px\)!important\}/);
});

test('the rail comes in as one: no entrance of our own before it is shown, and a ready mark once all is final', () => {
  const src = require('node:fs').readFileSync(require('node:path').join(__dirname, '../src/slate-watch.js'), 'utf8');
  // The strip's labels fade by themselves only when the strip is first put into a rail already shown.
  assert.match(src, /:host\(\[data-in\]\) :is\(\.strip,\.auto,\.ind,\.edit\)\{animation:fade /);
  assert.doesNotMatch(src, /\n\.strip,\.auto,\.ind\{animation:/);
  assert.match(src, /else if \(host\.parentNode !== inner && html\.hasAttribute\('data-btr-sl-railshown'\)\) host\.dataset\.in = '';/);
  // 脉络 likewise (.in), once: the class goes when its fade ends.
  assert.match(src, /else if \(!outlineEl\.parentNode && railShown\) outlineEl\.classList\.add\('in'\);/);
  // Once the rail is shown, a block that came in with its fade is marked still: studio.js takes the layout off under
  // 网页全屏 and puts it back after, and the rail's fade (keyed on that attribute) must not replay on 脉络 (RG1-2).
  assert.match(src, /else if \(railShown && !outlineEl\.classList\.contains\('in'\)\) outlineEl\.classList\.add\('still'\);/);
  // It ends as .still: a block that only lost .in would pick up slate.css's rail fade (sl-rail-in) as a new animation
  // and fade in a second time (RG1-2, leaving 网页全屏).
  assert.match(src, /e\.currentTarget\.classList\.replace\('in', 'still'\)/);
  assert.doesNotMatch(src, /classList\.remove\('in'\); \}\)/);
  // Moved out of the early layer before the rail is ready, the strip and 脉络 come in with the rail's fade, not marked
  // as already shown (RG1-4: the strip at full ink a frame before the list).
  assert.match(src, /if \(early\) \{ if \(html\.hasAttribute\('data-btr-sl-railready'\)\) host\.dataset\.still = ''; else delete host\.dataset\.still; \}/);
  assert.match(src, /outlineEl\.classList\.toggle\('still', html\.hasAttribute\('data-btr-sl-railready'\)\)/);
  // railready: after the decision, the list ready, and (with a strip) 脉络 drawn for that decision and the strip in.
  const fn = src.match(/function railReady\(\) \{[\s\S]*?\n {2}\}/)[0];
  assert.match(fn, /if \(!o \|\| !html\.hasAttribute\('data-btr-sl-podready'\)\) return;/);
  assert.match(fn, /host\?\.isConnected && !host\.hidden && outlineEl\?\.isConnected && outlineDrawn === o\.page/);
  assert.match(src, /earlyRail\(box\); railReady\(\);/);
  assert.match(src, /syncPod\(box, g\.pod\);\n {4}railReady\(\);/);
  assert.match(src, /'data-btr-sl-railready', 'data-btr-sl-podshort', 'data-btr-sl-tbdone', 'data-btr-sl-cmcv', 'data-btr-sl-upw'\]/, 'removed on teardown with the other attributes');
  // The list is never shown from a room measured under slate-boot.js's stand-in layout (the rail's height is not
  // final there); the pass after studio.js takes over measures it again.
  assert.match(src, /early: html\.hasAttribute\('data-btr-studio-early'\)/);
  assert.match(src, /const final = !g\.early && \(/);
  // Whether the list shows is read off the layout's attributes, not studio.js's state (whose write comes after this
  // read in the pass where it takes over).
  assert.match(src, /const showing = tabMode \? tab : rail && laid \? firstTab\(rail\) : '';/);
  assert.match(src, /observe\(html, \{attributes: true, attributeFilter: \['data-btr-studio-early'\]\}\)/);
});

test('nothing in the rail or the comments changes after it is first drawn: list scroll, late tabs, icons, comment sheets', () => {
  const fs = require('node:fs'), path = require('node:path');
  const css = fs.readFileSync(path.join(__dirname, '../src/slate-watch.css'), 'utf8');
  const src = fs.readFileSync(path.join(__dirname, '../src/slate-watch.js'), 'utf8');
  // B 站 scrolls the list at hydration (30px under the top): put back in the scroll event, before that frame is painted,
  // unless the reader is scrolling it; held where this script put it (or where the browser stopped it).
  assert.match(src, /podRestore = !readerScrolls\(\);\n\s*podMoved = true; schedule\(false\);/);
  assert.match(src, /if \(Math\.abs\(b\.scrollTop - keep\.top\) >= 1\) b\.scrollTo\(\{top: keep\.top, behavior: 'instant'\}\);/);
  assert.match(src, /restorePod\(\);\n {4}scrollPod\(\);/);
  // No forced reflow in the ambient light's load event.
  assert.doesNotMatch(src, /void img\.offsetWidth/);
  assert.match(src, /podStop = \{body: p\.body, to: p\.to, top: p\.body\.scrollTop\};/);
  assert.match(src, /const stopped = podStop\?\.body === body && podStop\.to === to && Math\.abs\(g\.scroll - podStop\.top\) < 1;/);
  // A press anywhere in the list or its header (a section, the expand button) hands the list to the reader.
  assert.match(src, /const touchPod = e => \{ if \(e\.target\?\.closest\?\.\('\.video-pod'\)\) podTouched = true; \};/);
  // No 工作台 tab: the card is the AI panel's dock under 速览; an open panel brings 速览 onto the strip.
  assert.doesNotMatch(src, /workspaceComing/);
  assert.match(src, /ai: aiUsable \|\| aiOpen,/);
  // 连播 on the early strip too, in the reader's state as B 站 will set it.
  assert.match(src, /const show = \(tabMode \|\| early\) && !!sw && \(tab === 'next' \|\| \(tab === 'pod' && podShort && relatedHere\)\);/);
  assert.match(src, /localStorage\.getItem\('recommend_auto_play'\) !== 'close'/);
  // The pod header's icons are drawn from the first frame; 订阅合集 fades in when B 站 puts it back.
  assert.match(css, /\.video-pod__header \.description \.icon\{display:none!important\}/);
  assert.match(css, /\.pod-expand-btn>svg\{width:16px!important;height:16px!important;background:currentColor;-webkit-mask:url\("data:image\/svg\+xml,/);
  assert.match(css, /\.video-pod__header \.subscribe-btn\{animation:btr-sl-fade /);
  // So are the cards' UP / plays / danmaku icons.
  for (const sel of ['\\.upname svg', '\\.playinfo svg\\.play', '\\.playinfo svg\\.dm']) assert.match(css, new RegExp(`${sel}\\{-webkit-mask-image:url\\("data:image/svg\\+xml,`));
  // The comment sheets are patched as each kind of component is first put in (in the mutation's microtask), and the
  // watching stops once every sheet that always comes is patched.
  assert.match(src, /cmWatch\.observe\(root, \{childList: true, subtree: true\}\);/);
  assert.match(src, /const CM_KEYS = \['#navbar', '#editor', '\.tag', '#content', '#user-avatar', '#div', '#expander-contents'\];/);
  assert.match(src, /if \(cmApp && cmDone\(\)\) \{ cmWatch\.disconnect\(\); cmApp = null; \}/);
  assert.match(src, /watchComments\(\);\n {4}if \(!commentsLater\)/);
});

test('the byline and the player edges: 足迹 as a quiet icon, the danmaku bar on the player edges, 分P numbers once', () => {
  const fs = require('node:fs'), path = require('node:path');
  const css = fs.readFileSync(path.join(__dirname, '../src/slate-watch.css'), 'utf8');
  // 足迹: a 40px ink icon, no badge, no 测试版 tag, the neighbours' hover.
  assert.match(css, /\.travel-trace-entry-root \.travel-trace-entry\{[^}]*width:40px!important;height:40px!important;[^}]*background:none!important;[^}]*color:var\(--sl-ink-3\)!important/);
  assert.match(css, /\.travel-trace-entry>:not\(\.travel-trace-entry-icon\),\n[^{]*\.travel-trace-entry-icon>\*\{display:none!important\}/);
  assert.match(css, /:is\(\.video-toolbar-right-item,\.travel-trace-entry-root \.travel-trace-entry\):hover\{background:var\(--sl-state-hover\)!important;color:var\(--sl-ink\)!important\}/);
  // The native controls stay on the outer edges of one transparent row.
  assert.match(css, /@scope \(html\[data-btr-slate~=watch\],html\[data-btr-surface=playlist\],html\[data-btr-surface=episode\]\)/);
  assert.match(css, /\.bpx-player-sending-bar \{\s*background:transparent!important;[^}]*top:var\(--sl-dm-offset\)!important;[^}]*padding:0 2px!important/);
  assert.match(css, /\.bpx-player-video-inputbar \{[^}]*max-width:var\(--sl-dm-limit\);margin-left:auto!important;[^}]*height:36px!important/);
  // A list whose titles carry their own numbers keeps the number column, empty: every title in the rail starts at one x.
  assert.match(css, /\[data-btr-sl-podnum=own\] \.right-container \.video-pod \.video-pod__list :is\(\.simple-base-item,\.normal-base-item\):not\(\.page-item\)::before\{content:""\}/);
  assert.doesNotMatch(css, /\[data-btr-sl-podnum=own\][^{]*\{grid-template-columns/);
  const t = (titles, from) => core.ownNumbers(titles, from);
  assert.equal(t(['1- 入门Getting Started (32m)', '2- 基本类型Primitive Types (34m)']), true);
  assert.equal(t(['P1 开头', 'P2 中间', 'p3']), true);
  assert.equal(t(['第1集 出发', '第2集 到达']), true);
  assert.equal(t(['01. 前言', '02. 正文']), true);
  assert.equal(t(['（1）上', '(2) 下']), true);
  assert.equal(t(['5、a', '6、b'], 4), true, 'a section counts on from the ones before');
  assert.equal(t(['1', '2']), true);
  for (const titles of [['3D 建模', '2077 年'], ['1984', '2'], ['1-a', '3-b'], ['入门', '2- 基本'], ['1- a'], [], null]) assert.equal(t(titles), false, JSON.stringify(titles));
  assert.equal(t(['3D 建模', '4K 修复'], 2), false, 'a number that runs into the title is part of it');
});

test('C10: html attribute and custom-property writes staged by any script are applied once, at the end of the pass', () => {
  const studioCore = require('../src/studio-core.js');
  const frames = [], records = [];
  const attrs = new Map(), props = new Map();
  const html = {
    hasAttribute: k => attrs.has(k), getAttribute: k => (attrs.has(k) ? attrs.get(k) : null),
    setAttribute: (k, v) => { attrs.set(k, v); records.push(`a:${k}=${v}`); }, removeAttribute: k => { attrs.delete(k); records.push(`a:-${k}`); },
    style: {getPropertyValue: k => props.get(k) || '', setProperty: (k, v) => { props.set(k, v); records.push(`v:${k}=${v}`); }, removeProperty: k => { props.delete(k); records.push(`v:-${k}`); }}
  };
  const f = studioCore.makeFrame({raf: fn => frames.push(fn), idle: null, layout: null, doc: {documentElement: html}});
  const seen = [];
  f.request('a', {read: () => 0, write: () => { f.root({'data-x': ''}, {'--w': '10px'}); seen.push(f.peek('data-x'), records.length); }});
  f.request('b', {read: () => 0, write: () => { f.root({'data-y': '1', 'data-x': ''}); seen.push(records.length); }});
  frames.shift()();
  assert.deepEqual(seen, ['', 0, 0], 'nothing applied while the pass writes; a script reads its staged value back');
  assert.deepEqual(records, ['a:data-x=', 'a:data-y=1', 'v:--w=10px']);
  // Unchanged values are skipped; null / false / '' (for a variable) remove; outside a pass the next one applies.
  records.length = 0;
  f.root({'data-x': '', 'data-y': null}, {'--w': ''});
  assert.equal(records.length, 0);
  assert.equal(frames.length, 1);
  frames.shift()();
  assert.deepEqual(records, ['a:-data-y', 'v:---w']);
  assert.equal(f.peek('data-x'), undefined);
});

test('watch round 5: the rail in one step, no 工作台, the toolbar whole, no poll, cheap light and comments', () => {
  const fs = require('node:fs'), path = require('node:path');
  const css = fs.readFileSync(path.join(__dirname, '../src/slate-watch.css'), 'utf8');
  const src = fs.readFileSync(path.join(__dirname, '../src/slate-watch.js'), 'utf8');
  const wl = fs.readFileSync(path.join(__dirname, '../src/watch-layout.js'), 'utf8');
  // R5: no :has() on <html> over the rail (each one re-matched on any change in the page): anchored on the rail itself.
  assert.doesNotMatch(css, /:has\(\.right-container/);
  assert.ok((css.match(/\.right-container:has\(:is\(\.video-pod \.video-pod__item\+\.video-pod__item/g) || []).length >= 10);
  // R42F-1: a short 选集 list has its recommendations (and their quiet 接下来) under the held strip before hydration.
  assert.match(src, /setAttr\('data-btr-sl-podshort', short \? '' : null\);/);
  assert.match(css, /:not\(\[data-btr-sl-memtab-pod=next\]\):not\(\[data-btr-sl-podshort\]\) \.right-container:has\([^{]*\) :is\(\.recommend-list-v1,\.recommend-list-pr\),/);
  assert.match(css, /\[data-btr-sl-podshort\] \.right-container:has\([^{]*\) \.next-play \.rec-title,/);
  // R42F-2: the early layer is held with the rail and comes in with it, in the same fade, on the same pair.
  assert.match(css, /:not\(\[data-btr-sl-outline\]\[data-btr-sl-railready\]\) #btr-sl-railtop\{visibility:hidden;opacity:0\}/);
  assert.match(css, /\[data-btr-sl-outline\]\[data-btr-sl-railready\] #btr-sl-railtop\{animation:sl-rail-in /);
  assert.doesNotMatch(css, /#btr-sl-railtop\{[^}]*animation:btr-sl-fade/);
  assert.match(css, /#btr-sl-railtop>#btr-sl-tabs\{flex:none;height:41px\}/, 'the 速览 starter hangs below the layer, not into 脉络');
  // A remembered tab this video does not have gives way on <html> before the rail is shown; 工作台 is gone everywhere.
  assert.match(src, /setAttr\(podTab \? 'data-btr-sl-memtab-pod' : 'data-btr-sl-memtab', tab\);/);
  assert.doesNotMatch(css, /memtab(-pod)?=work/);
  assert.match(src, /if \(strip && tab === 'danmaku' && !dmOpened\) return;/);
  // INV-3: the workbench card under the strip is the AI dock only; 调整布局 at the strip's right end.
  // On 场记 the card is the dock only, and not drawn while the assistant is closed (the editor lists no empty card).
  assert.match(wl, /const bare = flags\.includes\('watch'\);/);
  assert.match(wl, /if \(host && available && !immersive\) host\.hidden = bare && !assistantOpen;/);
  assert.match(wl, /\.root\.bare \.deck-head,\.root\.bare \.assistant-entry,\.root\.bare \.tools,\.root\.bare \.note\{display:none!important\}/);
  assert.match(src, /edit\.setAttribute\('aria-label', '调整布局'\);/);
  assert.match(src, /bar\.append\(strip, auto, edit, ind\);/);
  // R8: the workbench watches the container, its parent, the rail and the toolbar's parent, not the whole body.
  assert.match(wl, /structure\.observe\(box, \{childList: true\}\);/);
  assert.match(wl, /if \(currentRail\) structure\.observe\(currentRail, \{childList: true, subtree: true\}\);/);
  assert.match(wl, /\} else if \(body\) structure\.observe\(body, \{childList: true, subtree: true\}\);/, 'only a page without the container');
  // K6: no 1.5s poll; a few settling passes after hydration and after a move.
  assert.doesNotMatch(src, /setInterval\(/);
  assert.match(src, /const SETTLE = \[400, 1200, 2500, 4500, 8000, 12000\];/);
  // R6: the comment threads are contained inside <bili-comments>, never #commentapp (B 站's fixed reply bar lives there).
  assert.match(src, /#feed\{content-visibility:auto;contain-intrinsic-size:auto 1600px\}/);
  assert.doesNotMatch(css, /#commentapp\{[^}]*content-visibility/);
  assert.match(src, /setAttr\('data-btr-sl-cmcv', ''\)/);
  // Ambient light: the 64×36 cover, a 16px blur (no blur on the page above the glass's 28px).
  assert.match(src, /`\$\{base\}@64w_36h_1c\.webp`/);
  assert.match(css, /#btr-sl-ambient img\{[^}]*filter:blur\(16px\) saturate\(1\.3\)/);
  for (const m of css.matchAll(/blur\((\d+)px\)/g)) assert.ok(Number(m[1]) <= 28, m[0]);
  // DS4-4: the docked mini player on the column's right edge, 12px over the reply box itself.
  assert.match(css, /right:calc\(var\(--btr-st-pad-r,24px\) \+ var\(--btr-st-rail,360px\) \+ var\(--btr-st-gap,24px\)\)!important;bottom:/);
  assert.match(src, /const box = bar\.querySelector\('bili-comment-box'\) \|\| bar;/);
  // DS4-5 / DS4-6: section tabs as quiet chips; 脉络 rows in the 选集 titles' 14px.
  assert.match(css, /\.video-pod__slide\{display:flex!important;[^}]*border:0!important\}/);
  assert.match(css, /\.slide-inner>\.slide-item\.active\{color:var\(--sl-ink\)!important;font-weight:500!important;background:var\(--sl-state-selected\)!important\}/);
  assert.doesNotMatch(css, /\.slide-item\.active::after/);
  assert.match(css, /\.btr-sl-ol \.nm\{font:400 14px\/20px var\(--sl-sans\)\}/);
  // M42-4: 脉络's current row starts at the resume point until the player says where it is.
  assert.match(src, /const place = playPlace\(o\);\n\s*placeKnown = place\.known;\n\s*const st = OUT\.states\(list \|\| \[\], place\.t\);/);
  assert.match(src, /if \(!timeKnown && \(e\?\.type === 'seeked' \|\| now\(\) > 0\.5\)\) timeKnown = true;/);
});

test('watch round 5, pass 2: glass on the picture, one player toast at a time, ai-core on demand, bare flags through root()', () => {
  const fs = require('node:fs'), path = require('node:path');
  const css = fs.readFileSync(path.join(__dirname, '../src/slate-watch.css'), 'utf8');
  const src = fs.readFileSync(path.join(__dirname, '../src/slate-watch.js'), 'utf8');
  const wl = fs.readFileSync(path.join(__dirname, '../src/watch-layout.js'), 'utf8');
  // T2: the control bar is built from the C6 tokens (so reduced transparency / more contrast / forced colours reach it)
  // and is no backdrop surface once faded.
  const bar = css.match(/\.bpx-player-control-wrap::before\{\n[^}]*\}/)[0];
  assert.match(bar, /backdrop-filter:var\(--btr-optics,var\(--sl-g-filter-2,/);
  assert.match(bar, /background:radial-gradient\([^;]*var\(--btr-ray,[^;]*linear-gradient\(180deg,color-mix\(in oklab,var\(--sl-amb-accent,transparent\) 26%,transparent\),[^;]*var\(--sl-g-media-tint,/); // round 11b: the video's tint over the media glass
  assert.match(bar, /backdrop-filter:var\(--sl-g-filter-2,/);
  assert.match(bar, /box-shadow:var\(--sl-g-edge-dark,[^;]*\),var\(--sl-g-shadow-2,/);
  assert.match(bar, /border:var\(--sl-g-border,0\)/);
  assert.match(css, /\[data-ctrl-hidden=true\] \.bpx-player-control-wrap::before\{opacity:0;visibility:hidden;\n\s*transition:[^}]*visibility 0s linear var\(--sl-dur-2\)\}/);
  // B 站's notices on the picture are chips without a backdrop filter: at most the capsule and the bar are glass.
  const chip = css.match(/\.bpx-player-container \.bpx-player-toast-item\{[^}]*\}/)[0];
  assert.doesNotMatch(chip, /backdrop-filter/);
  // One toast over the picture: the SponsorBlock prompt holds ui-kit's one toast slot (claimToast), so there is no
  // second mechanism in the stylesheet.
  assert.doesNotMatch(css, /#btr-sb\{/);
  const sbSrc = fs.readFileSync(path.join(__dirname, '../src/sponsorblock.js'), 'utf8');
  assert.match(sbSrc, /releaseSlot = ui\.claimToast\?\.\('btr-sb', \(\) => \{/);
  assert.match(sbSrc, /function hideToast\(\) \{\n\s*cmdWatch\?\.disconnect\(\); cmdWatch = null;\n\s*releaseSlot\?\.\(\); releaseSlot = null;/);
  // ai-core.js: read only when the cache has answers (need() loads it); watch-layout runs without it.
  assert.match(src, /return need\('src\/ai-core\.js'\)\.then\(\(\) => globalThis\.__BTR_AI_CORE__ \|\| null, \(\) => null\);/);
  assert.match(src, /if \(read && OUT && \(ai \|\| !cacheItems\(cache\)\)\) \{/, 'a failed load never empties the mirrors');
  assert.doesNotMatch(wl, /core\.(VERDICTS|parseVideoUrl)|const ui = globalThis\.__BTR_UI__, core/);
  // watch-layout's video test agrees with ai-core parseVideoUrl on the pages it is injected on.
  const ai = require('../src/ai-core.js');
  const BV = new RegExp(wl.match(/const BV = \/(.*)\/i;/)[1], 'i');
  const isVideo = href => { const u = new URL(href); return /\/(video|list|medialist)\//.test(u.pathname) && (BV.test(u.pathname) || /^BV1[0-9A-Za-z]{9}$/.test(u.searchParams.get('bvid') || '')); };
  for (const href of ['https://www.bilibili.com/video/BV1HJWu69EAY/', 'https://www.bilibili.com/video/BV1HJWu69EAY?p=2', 'https://www.bilibili.com/video/av170001/',
    'https://www.bilibili.com/list/ml123?bvid=BV1HJWu69EAY', 'https://www.bilibili.com/list/ml123', 'https://www.bilibili.com/bangumi/play/ep1',
    'https://www.bilibili.com/zh-Hans/video/BV1HJWu69EAY/', 'https://www.bilibili.com/video/BV1HJWu69EA/']) {
    assert.equal(isVideo(href), !!ai.parseVideoUrl(href), href);
  }
  // C10: root() keeps '' as a bare attribute and says so for slate-boot.
  const studioCore = require('../src/studio-core.js');
  assert.equal(studioCore.makeFrame({raf: null, idle: null, layout: null}).rootKeepsEmpty, true);
});

test('the 速览 starter says the length the page was sent with, before and after the player is there', () => {
  const state = 'window.__INITIAL_STATE__={"videoData":{"bvid":"BV1HJWu69EAY","aid":1,"pubdate":1765000000,"duration":612,"pages":[{"duration":300}]}}';
  assert.equal(core.stateDuration(state, 'BV1HJWu69EAY'), 612);
  assert.ok(Number.isNaN(core.stateDuration(state, 'BV1xxxxxxxxx')), 'another video: unknown');
  assert.equal(core.statePubdate(state, 'BV1HJWu69EAY'), 1765000000);
});

test('frame pass: a prerendered page runs its passes on a timer (no frames until it is shown), then on frames again', async () => {
  const studioCore = require('../src/studio-core.js');
  const src = n => require('node:fs').readFileSync(require('node:path').join(__dirname, `../src/${n}`), 'utf8');
  const frames = [], doc = {prerendering: true, documentElement: null};
  const f = studioCore.makeFrame({raf: fn => frames.push(fn), idle: null, layout: fn => fn(), doc});
  const ran = [];
  f.request('a', {read: () => 1, write: v => ran.push(['a', v])});
  f.request('b', {read: () => 2, write: v => ran.push(['b', v])});
  assert.equal(frames.length, 0, 'no animation frame is asked for while prerendering');
  await new Promise(r => setTimeout(r, 40));
  assert.deepEqual(ran, [['a', 1], ['b', 2]], 'every read, then every write, on the timer');
  doc.prerendering = false;
  f.request('a', {read: () => 3, write: v => ran.push(['a', v])});
  assert.equal(frames.length, 1, 'shown: back to the frame');
  frames.shift()();
  assert.deepEqual(ran.at(-1), ['a', 3]);
  assert.match(src('studio-core.js'), /if \(\(doc \|\| globalThis\.document\)\?\.prerendering\) setTimeout\(run, 16\);/);
});

test('宽屏 crossfade: only the reader\'s own click is held; scripted clicks and clicks during a fade go straight to B 站', () => {
  const src = require('node:fs').readFileSync(require('node:path').join(__dirname, '../src/slate-watch.js'), 'utf8');
  const at = src.indexOf("const WIDE_BTN = '.bpx-player-ctrl-wide'");
  assert.ok(at > 0);
  const hold = src.slice(at, src.indexOf('/* ---------- moving to another video', at));
  // The default player size (player-tweaks) clicks the button by script on load; a reader's click right after must
  // not be swallowed by that fade.
  assert.match(hold, /wideTurn \|\| !e\.isTrusted \|\|/);
  assert.doesNotMatch(hold, /stopImmediatePropagation\(\); return;/, 'no click is dropped while a fade runs');
  assert.match(hold, /e\.stopImmediatePropagation\(\);\s*wideTurn = turn;/, 'the held click stops only once its fade has started');
  // R2-5: one picture that moves and scales, never the old and the new frame crossfading (logo and subtitles twice).
  const css = require('node:fs').readFileSync(require('node:path').join(__dirname, '../src/slate-watch.css'), 'utf8');
  assert.match(css, /html\[data-btr-slate~=watch\]:active-view-transition-type\(btr-wide\) \.bpx-player-container \.bpx-player-video-area\{view-transition-name:btr-wide-picture\}/);
  assert.match(css, /html:active-view-transition-type\(btr-wide\)::view-transition-old\(btr-wide-picture\)\{animation:none;opacity:0\}/);
  assert.match(css, /html:active-view-transition-type\(btr-wide\)::view-transition-new\(btr-wide-picture\)\{animation:none;opacity:1\}/);
  assert.match(hold, /types: \['btr-wide'\]/);
});

test('JY2-4: the first 接下来 covers load now, not lazily (a prerendered page starts a lazy one only once shown)', () => {
  const src = require('node:fs').readFileSync(require('node:path').join(__dirname, '../src/slate-watch.js'), 'utf8');
  const d = src.slice(src.indexOf('function decodeCovers(got)'), src.indexOf('/** The early layer once its nodes'));
  assert.match(d, /if \(img\.loading === 'lazy'\) img\.loading = 'eager';\n\s+const done = \(\) => \{ coverDone\.add\(img\); schedule\(false\); \};\n\s+try \{ img\.decode\(\)/);
  assert.match(src, /const PLACE_WAIT = 600, COVER_WAIT = 450, CARD_WAIT = 1200, COVER_POLL = 80;/);
  // Only the first cards in view, read before the rail is shown.
  assert.match(src, /if \(r\.top >= innerHeight \|\| \+\+n > 5\) break;/);
});

test('网页全屏 and back: the rail is held as it is, not taken down and faded in again (RG1-2)', () => {
  const src = require('node:fs').readFileSync(require('node:path').join(__dirname, '../src/slate-watch.js'), 'utf8');
  assert.match(src, /const immersed = \(\) => \['web', 'full', 'fullscreen'\]\.includes\(screenMode\(\)\)/);
  // The hold: while the player covers the page, and after it until studio.js has the layout back (at most HOLD_AFTER).
  const hold = src.match(/function holdRail\(\) \{[\s\S]*?\n {2}\}/)[0];
  assert.match(hold, /if \(immersed\(\)\) \{ immersedAt = performance\.now\(\); return true; \}/);
  assert.match(hold, /if \(studio\(\)\?\.active\(\)\) \{ immersedAt = -1e9; return false; \}/);
  assert.match(src, /if \(ready && !fresh && tabMode && holdRail\(\)\) \{ dirty = true; wasHeld = true; return \{id, box, fresh, g: \{\}, held: true\}; \}/);
  // A held pass touches nothing in the rail; the first pass after it leaves the byline for the next one to measure.
  const write = src.match(/function writePass\(r\) \{[\s\S]*?\n {2}\}/)[0];
  assert.match(write, /if \(r\.held\) \{\n\s+bindVideo\(\); watchPlayer\(\); syncHeat\(\); syncAmbient\(box, null\);[\s\S]*?return;\n\s+\}/);
  assert.match(src, /byline: afterHold \? null : readByline\(box\)/);
  assert.match(src, /if \(g\.again\) schedule\(\);/);
});

test('the shadow sheets drop their transitions while the theme flips (DS-T1-3)', () => {
  const src = require('node:fs').readFileSync(require('node:path').join(__dirname, '../src/slate-watch.js'), 'utf8');
  assert.match(src, /const FLIP = `\$\{FLIP_HOST\},\$\{FLIP_N\},\$\{FLIP_N\}::before,\$\{FLIP_N\}::after\{transition:none!important\}`;/);
  assert.match(src, /\$\{FLIP\}\n`;/, 'in the rail tabs sheet');
  assert.match(src, /const CM_CONTAIN = `[^`]*\$\{FLIP\}`;/, 'in the sheet adopted into the comments root');
  assert.match(src, /if \(!flipped\.has\(sheet\)\) \{ flipped\.add\(sheet\); try \{ sheet\.insertRule\(FLIP, rules\.length\); \}/, 'once into every B 站 comment sheet patched');
});

test('no B 站 blue left on the player: the mini progress line is pink, the danmaku switch badge is ink (DS-W-2, DS-W-3)', () => {
  const css = require('node:fs').readFileSync(require('node:path').join(__dirname, '../src/slate-watch.css'), 'utf8');
  assert.match(css, /:is\(\.bpx-player-progress-schedule-current,\.bpx-player-container\[data-screen=mini\] \.bpx-player-mini-progress-tempo\)\{background:var\(--sl-amb-accent,var\(--sl-pink\)\)!important;transition:background-color [^}]*\}/); // round 11: the video's colour, pink when it has none
  assert.match(css, /\.bpx-player-dm-switch \.bui-danmaku-switch-on path:not\(:first-child\) \{fill:var\(--dm-ink\)!important\}/);
  assert.match(css, /--dm-ink:var\(--btr-page-ink,var\(--sl-ink,/);
});

test('loading state (video page): each blank is laid on its region and leaves on the frame the region arrives', () => {
  const css = require('node:fs').readFileSync(require('node:path').join(__dirname, '../src/slate-watch.css'), 'utf8');
  const i = css.indexOf('@supports (anchor-name:--btr-a) and (top:anchor(top)){\n  html[data-btr-slate~=watch][data-btr-studio]:not([data-btr-studio-edit]) #btr-sl-blank{display:contents}');
  assert.ok(i > 0, 'the blank is drawn only where anchor positioning exists');
  const block = css.slice(i, css.indexOf('\n}\n', i));
  // one anchor per region: the danmaku strip on #playerWrap, the byline, the held rail place, the comments
  for (const [part, anchor] of [['bk-send', '--btr-sl-playerwrap'], ['bk-by', '--btr-sl-byline'], ['bk-rail', '--btr-sl-reserve'], ['bk-cmt', '--btr-sl-cmt']]) {
    assert.match(block, new RegExp(`#btr-sl-blank>\\.${part}\\{position-anchor:${anchor};`), part);
  }
  // the exits: one signal each, the same 180ms as the region's own fade; the rail waits for its pair, as the rail does
  for (const [sig, part] of [['data-btr-sl-sendin', 'bk-send'], ['data-btr-sl-upin', 'bk-by'], ['data-btr-sl-cmtin', 'bk-cmt'], ['data-btr-sl-outline][data-btr-sl-railready', 'bk-rail']]) {
    assert.ok(block.includes(`[${sig}] #btr-sl-blank>.${part}`), part);
  }
  // LD-2/LD-3/J-03: every anchor() / anchor-size() has the layout's own size as its fallback, so a blank whose anchor is
  // not parsed yet (a slow document) or is gone (data-btr-rail-tab takes the held place away) keeps the same rect
  // instead of collapsing to a 4px sliver at its static position; the comments, under the fold, wait far off
  assert.ok(!/anchor\((?:left|top)\)|anchor-size\((?:width|height)\)/.test(block.slice(block.indexOf('\n'))), 'no anchor() without a fallback');
  assert.match(block, /#btr-sl-blank>\.bk-rail\{position-anchor:--btr-sl-reserve;left:anchor\(left,calc\(var\(--btr-fb-r\) \+ 2px\)\);top:anchor\(top,var\(--btr-st-top\)\);\s*width:anchor-size\(width,calc\(var\(--btr-st-rail\) - 4px\)\)/);
  assert.match(block, /\.bk-send\{[^}]*left:anchor\(left,var\(--btr-fb-p\)\);width:anchor-size\(width,var\(--btr-st-player\)\)/);
  assert.match(block, /\.bk-cmt\{[^}]*left:anchor\(left,-9999px\);top:anchor\(top,-9999px\)/);
  assert.match(block, /data-btr-studio=right\] #btr-sl-blank\{--btr-fb-p:calc\(100% - var\(--btr-st-pad-r\) - var\(--btr-st-player\)\);--btr-fb-r:var\(--btr-st-pad\)\}/, 'the reversed layout');
  // J-02: the exits wait half the region's fade so the blank is never gone before the region has started to come in
  assert.match(block, /\.bk-cmt\{animation:sl-ld-leave var\(--sl-ld-d-swap,var\(--sl-dur-2\)\) var\(--sl-ease-out\) var\(--sl-ld-lag,90ms\) both\}/);
  // J-04: a name of its own, so the signal starts a new exit instead of re-timing the 8s limit's (long due by then)
  assert.match(css, /@keyframes sl-ld-leave\{to\{opacity:0;visibility:hidden\}\}/);
  assert.match(block, /:not\(\[data-btr-slate~=motion\]\) #btr-sl-blank\{--sl-ld-lag:0s;--sl-ld-d-swap:0s\}/);
  assert.match(block, /position-visibility:always;animation:sl-ld-out [^;]*var\(--sl-ld-limit,8s\) both/, 'a blank whose region never reports in goes after the limit');
  // the regions come in on the same fade, with a backwards fill only (no stacking context left on B 站's nodes)
  // J-04: each region's own mark guards its fade (slate-boot.js sets it when that fade ends), not the rail's, which cut
  // a region still fading in and left a region arriving later with no fade at all
  assert.match(css, /\[data-btr-sl-sendin\]:not\(\[data-btr-sl-sendshown\]\) \.bpx-player-sending-area\{animation:sl-rail-in var\(--sl-dur-2\) var\(--sl-ease-out\) backwards\}/);
  assert.match(css, /\[data-btr-sl-cmtin\]:not\(\[data-btr-sl-cmtshown\]\) #commentapp\{animation:sl-rail-in var\(--sl-dur-2\) var\(--sl-ease-out\) backwards\}/);
  assert.match(css, /\[data-btr-sl-upin\]:not\(\[data-btr-sl-upshown\]\) :is\(#arc_toolbar_report,\.right-container \.up-panel-container\)\{animation:sl-rail-in/);
  // B 站's white shell under the picture is not drawn until the real bar is there, and never held for good
  assert.match(css, /:not\(\[data-btr-sl-sendin\]\) #playerWrap \.bpx-player-sending-area\{visibility:hidden;animation:sl-ld-unhide 0s 6s both\}/);
  assert.match(css, /@keyframes sl-ld-unhide\{to\{visibility:visible\}\}/);
  // J-04: with motion a blank leaves two frames after its region's fade has started (slate-boot.js marks it), so the
  // region's first frame is painted under it; the signal's exit is the later fallback, immediate without motion
  assert.match(block, /#btr-sl-blank>\[data-btr-out\]\{animation:sl-ld-gone var\(--sl-ld-d-swap,var\(--sl-dur-2\)\) var\(--sl-ease-out\) both!important\}/);
  assert.match(block, /#btr-sl-blank\{--sl-ld-lag:600ms\}/);
  assert.match(block, /@media \(prefers-reduced-motion:reduce\)\{#btr-sl-blank\{--sl-ld-lag:0s!important;--sl-ld-d-swap:0s!important\}\}/);
  const boot = require('node:fs').readFileSync(require('node:path').join(__dirname, '../src/slate-boot.js'), 'utf8');
  assert.match(boot, /requestAnimationFrame\(\(\) => requestAnimationFrame\(\(\) => blank\.setAttribute\('data-btr-out', ''\)\)\)/);
  assert.match(boot, /\/\^sl-ld-\(out\|leave\|gone\)\$\/\.test\(e\.animationName\)/, 'a blank that left either way is removed');
  // land, then settle: the byline and its blank wait at their first frame while the cover is flying
  assert.match(css, /\[data-btr-vt=open\] :is\(#arc_toolbar_report,\.right-container \.up-panel-container,#btr-sl-blank>:is\(\.bk-send,\.bk-by,\.bk-rail,\.bk-cmt\)\)\{animation-play-state:paused!important\}/);
});

test('byline: the UP card is hit-testable above the toolbar row, and no loading layer takes clicks', () => {
  const fs = require('fs'), path = require('path');
  const watch = fs.readFileSync(path.join(__dirname, '../src/slate-watch.css'), 'utf8');
  const slate = fs.readFileSync(path.join(__dirname, '../src/slate.css'), 'utf8');
  const B = 'html[data-btr-slate~=watch][data-btr-sl-byline]';
  // B 站's left column is a stacking context (z-index 1) over the rail, where the fixed UP card lives: the toolbar row's
  // boxes took the clicks meant for the avatar, name and 关注. The row lets clicks through; its button groups do not.
  assert.ok(watch.includes(`${B} .video-container-v1>.left-container{pointer-events:none}`));
  assert.ok(watch.includes(`${B} .video-container-v1>.left-container>:not(#arc_toolbar_report){pointer-events:auto}`));
  assert.ok(watch.includes(`${B} #arc_toolbar_report .video-toolbar-left{pointer-events:none}`));
  assert.ok(watch.includes(`${B} #arc_toolbar_report .video-toolbar-left>*{pointer-events:auto}`));
  // Every layer of ours drawn over the page while it loads or leaves is transparent to the pointer.
  assert.ok(/#btr-sl-blank>\*\{[^}]*pointer-events:none/.test(slate), 'blanks');
  for (const id of ['btr-slate-backing', 'btr-slate-scrim', 'btr-slate-held', 'btr-slate-poster', 'btr-slate-return', 'btr-slate-ghost', 'btr-slate-face']) {
    assert.ok(new RegExp(`#${id}\\{[^}]*pointer-events:none`).test(slate), `#${id} lets the pointer through`);
  }
});
