'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto'),fs=require('node:fs'),path=require('node:path');
const f=require('../src/feed-core.js'),home=require('../src/home-core.js');
const item=(bvid,x={})=>({goto:'av',bvid,title:'标题 '+bvid,pic:'http://i1.hdslb.com/bfs/archive/abc.jpg',duration:754,pubdate:1759800000,owner:{name:'UP'},stat:{view:123456,danmaku:789},...x});

test('md5 matches node crypto for ASCII, UTF-8 and block boundaries',()=>{for(const s of ['','abc','中文',('x').repeat(55),('y').repeat(56),('z').repeat(64),('w').repeat(1000)])assert.equal(f.md5(s),crypto.createHash('md5').update(s).digest('hex'));});
test('WBI signing reproduces the documented example',()=>{const k={img:'7cd084941338484aae1ad9425b84077c',sub:'4932caff0ff746eab6f01bf08b70ac45'};assert.equal(f.mixinKey(k.img,k.sub),'ea1db124af3c7062474693fa704f4ff8');assert.equal(f.signWbi({foo:'114',bar:'514',zab:1919810},k,1702204169),'bar=514&foo=114&wts=1702204169&zab=1919810&w_rid=8f6f2b5b3d485fe1886cec6a0be8c5d4');});
test('signing strips the characters the web client strips',()=>{const k={img:'7cd084941338484aae1ad9425b84077c',sub:'4932caff0ff746eab6f01bf08b70ac45'};assert.match(f.signWbi({q:"a!b'c(d)e*f"},k,1),/^q=abcdef&wts=1&w_rid=[0-9a-f]{32}$/);});
test('nav response yields keys only when both are 32-hex file names',()=>{assert.deepEqual(f.keysFromNav({data:{wbi_img:{img_url:'https://i0.hdslb.com/bfs/wbi/7cd084941338484aae1ad9425b84077c.png',sub_url:'https://i0.hdslb.com/bfs/wbi/4932caff0ff746eab6f01bf08b70ac45.png'}}}),{img:'7cd084941338484aae1ad9425b84077c',sub:'4932caff0ff746eab6f01bf08b70ac45'});assert.equal(f.keysFromNav({data:{}}),null);assert.equal(f.keysFromNav({data:{wbi_img:{img_url:'x/evil.png',sub_url:'y.png'}}}),null);});
test('concurrent lanes use distinct page indices and requested size',()=>{const a=f.rcmdParams(3,24),b=f.rcmdParams(4,24);assert.equal(a.ps,24);assert.notEqual(a.fresh_idx,b.fresh_idx);assert.notEqual(a.brush,b.brush);});
test('cards keep videos only: ads, live, bad ids, untitled and duplicates are dropped',()=>{const seen=new Set(['BV1aaaaaaaaa']);const out=f.cards([item('BV1aaaaaaaaa'),item('BV1bbbbbbbbb'),item('BV1bbbbbbbbb'),item('BV1ccccccccc',{goto:'live'}),item('BV1ddddddddd',{business_info:{id:1}}),item('BV1eeeeeeeee',{goto:'ad'}),item('notabvid'),item('BV1fffffffff',{title:''}),null,item('BV1ggggggggg',{is_followed:1})],seen);
 assert.deepEqual(out.map(c=>c.bvid),['BV1bbbbbbbbb','BV1ggggggggg']);assert(seen.has('BV1ggggggggg'));assert.equal(out[1].followed,true);assert.equal(out[0].url,'https://www.bilibili.com/video/BV1bbbbbbbbb/'); // the slash form B 站 serves: no 301 hop
 assert.equal(f.videoUrl('BV1bbbbbbbbb'),'https://www.bilibili.com/video/BV1bbbbbbbbb/');});
test('covers are forced to https on hdslb and downscaled; foreign hosts rejected',()=>{assert.equal(f.cover('http://i1.hdslb.com/bfs/archive/abc.jpg'),'https://i1.hdslb.com/bfs/archive/abc.jpg@480w_270h_1c.webp');assert.equal(f.cover('//i0.hdslb.com/a.png@100w.webp'),'https://i0.hdslb.com/a.png@480w_270h_1c.webp');assert.equal(f.cover('https://evil.com/a.jpg'),'');assert.equal(f.cover('javascript:alert(1)'),'');});
test('durations, counts and dates read like B 站',()=>{assert.equal(f.duration(754),'12:34');assert.equal(f.duration(3725),'1:02:05');assert.equal(f.duration(0),'');assert.equal(f.count(999),'999');assert.equal(f.count(123456),'12.3万');assert.equal(f.count(20000),'2万');assert.equal(f.count(150000000),'1.5亿');const now=new Date(2026,9,8,12).getTime();assert.equal(f.date(now/1000-600,now),'10分钟前');assert.equal(f.date(now/1000-7200,now),'2小时前');assert.equal(f.date(new Date(2026,9,5).getTime()/1000,now),'10-5');assert.equal(f.date(new Date(2025,0,2).getTime()/1000,now),'2025-1-2');});
test('risk-control codes pause instead of retrying',()=>{assert.equal(f.classify({code:0}),'ok');assert.equal(f.classify({code:-352}),'risk');assert.equal(f.classify({code:-412}),'risk');assert.equal(f.classify({code:-400}),'error');assert.equal(f.classify(null),'bad');});
test('infinite feed is opt-in and its numbers are clamped',()=>{assert.equal(home.defaults.homeInfinite,false);const s=home.settings({homeInfinite:true,homeInfiniteSize:99,homeInfiniteThreads:9});assert.equal(s.homeInfinite,true);assert.equal(s.homeInfiniteSize,36);assert.equal(home.settings({homeInfiniteSize:30}).homeInfiniteSize,36);assert.equal(home.settings({homeInfiniteSize:20}).homeInfiniteSize,24);assert.equal(home.settings({homeInfiniteSize:5}).homeInfiniteSize,12);assert.equal(s.homeInfiniteThreads,3);assert.equal(home.settings({}).homeInfiniteThreads,2);});
/** The isolated-world scripts the manifest injects into the top frame of `url`, in the order Chrome runs them
 * (document_start entries, then document_idle, each in manifest order; a file already run in this world counts once). */
function isolatedScripts(m,url){
 const glob=g=>new RegExp('^'+g.replace(/[.+?^${}()|[\]\\]/g,'\\$&').replace(/\*/g,'.*')+'$');
 const hit=c=>c.matches.some(x=>glob(x).test(url))&&!(c.exclude_matches||[]).some(x=>glob(x).test(url));
 const out=[];
 for(const at of ['document_start','document_end','document_idle'])for(const c of m.content_scripts)
  if((c.world||'ISOLATED')==='ISOLATED'&&(c.run_at||'document_idle')===at&&hit(c))for(const j of c.js||[])if(!out.includes(j))out.push(j);
 return out;
}
const inOrder=(list,want)=>want.every((j,i)=>list.includes(j)&&(i===0||list.indexOf(want[i-1])<list.indexOf(j)));
test('manifest loads feed core and infinite module before the home enhancer, the homepage bundle stays off video pages',()=>{
 const m=JSON.parse(fs.readFileSync(path.join(__dirname,'../manifest.json'),'utf8'));
 const home=isolatedScripts(m,'https://www.bilibili.com/');
 // bilibili-site.js (language prefixes) and ui-kit.js come first in the same world; then the homepage's own chain.
 assert(inOrder(home,['src/bilibili-site.js','src/home-core.js','src/filter-core.js','src/feed-core.js','src/tag-source.js','src/adaptive-core.js','src/home-infinite.js','src/home-enhancer.js']),home.join(' '));
 assert(inOrder(home,['src/ui-kit.js','src/home-enhancer.js'])&&inOrder(home,['src/slate-core.js','src/slate-home.js']),home.join(' '));
 // home-enhancer.js's first-paint pass waits a few frames for slate-home.js, which is injected right after it.
 assert(home.indexOf('src/slate-home.js')>home.indexOf('src/home-enhancer.js'));
 const video=isolatedScripts(m,'https://www.bilibili.com/video/BV1xx411c7mD');
 for(const j of ['src/home-enhancer.js','src/home-infinite.js','src/slate-home.js'])assert(!video.includes(j),`${j} is not injected on video pages`);
 const css=m.content_scripts.filter(c=>(c.css||[]).includes('src/slate-home.css'));
 assert(css.length===1&&(css[0].exclude_matches||[]).some(x=>x.includes('/video/')),'slate-home.css is homepage-side only');
});
test('quick panel runs in the top frame of every B 站 page after its cores; welcome page assets exist',()=>{const root=path.join(__dirname,'..');const m=JSON.parse(fs.readFileSync(path.join(root,'manifest.json'),'utf8'));
 const cores=['src/ui-kit.js','src/focus-core.js','src/clean-core.js','src/need.js','src/scene-core.js'];
 for(const url of ['https://www.bilibili.com/','https://www.bilibili.com/video/BV1xx411c7mD','https://search.bilibili.com/all?keyword=a','https://space.bilibili.com/1']){
  const list=isolatedScripts(m,url);
  assert(list.includes('src/quick-panel.js'),url);
  for(const c of ['src/home-core.js','src/filter-core.js'])assert.equal(list.includes(c),url==='https://www.bilibili.com/',c+' only on the homepage');
  assert.equal(list.includes('src/sb-core.js'),url.includes('/video/'),'skip helpers run only on playback pages');
  for(const c of cores)assert(list.includes(c)&&list.indexOf(c)<list.indexOf('src/quick-panel.js'),`${c} before quick-panel.js on ${url}`);
 }
 for(const c of m.content_scripts.filter(c=>(c.js||[]).includes('src/quick-panel.js'))){assert(!c.all_frames);assert.equal(c.world||'ISOLATED','ISOLATED');}
 const html=fs.readFileSync(path.join(root,'ui/welcome.html'),'utf8');for(const ref of html.matchAll(/(?:src|href)="([^"#:]+)"/g))assert(fs.existsSync(path.join(root,'ui',ref[1])),ref[1]);assert(fs.readFileSync(path.join(root,'src/service-worker.js'),'utf8').includes('ui/welcome.html'));});
test('every ad shape the web feed API uses is skipped; plain videos with ad-ish titles stay',()=>{
 const ads=[item('BV1aaaaaaaa1',{is_ad:true}),item('BV1aaaaaaaa2',{is_ad:1}),item('BV1aaaaaaaa3',{goto:'ad'}),item('BV1aaaaaaaa4',{business_info:{id:7,is_ad:true}}),
  item('BV1aaaaaaaa5',{ad_info:{creative_id:1}}),item('BV1aaaaaaaa6',{uri:'https://cm.bilibili.com/cm/api/fees/pc/sync/v2?x=1'}),item('BV1aaaaaaaa7',{room_info:{room_id:1}}),item('BV1aaaaaaaa8',{goto:'live'})];
 assert.equal(f.cards(ads).length,0);
 const ok=f.cards([item('BV1bbbbbbbb1',{title:'广告人的一天',owner:{name:'推广'},uri:'https://www.bilibili.com/video/BV1bbbbbbbb1',business_info:null,is_ad:false})]);
 assert.equal(ok.length,1);
});

/* ---------- 2.9.0 ---------- */
test('cards carry plain numbers for the filter rules next to the display strings', () => {
  const [c] = f.cards([item('BV1hhhhhhhhh', {duration: 59, pubdate: 1759800000, stat: {view: 123456, danmaku: 7}})]);
  assert.deepEqual([c.seconds, c.viewCount, c.pubdate, c.duration, c.views], [59, 123456, 1759800000, '00:59', '12.3万']);
  const [u] = f.cards([item('BV1iiiiiiiii', {duration: undefined, pubdate: undefined, stat: {}})]);
  assert.deepEqual([u.seconds, u.viewCount, u.pubdate], [0, -1, 0]); // unknown, so no rule can count it against the card
  assert.equal(f.cards([item('BV1jjjjjjjjj', {stat: {view: 0}})])[0].viewCount, 0);
});
test('a native card\'s own text reads back as numbers (换一批 mode has no API data)', () => {
  assert.deepEqual(['12:34', '1:02:05', '00:07', ' 3:05 ', '', '直播中', '12'].map(f.parseDuration), [754, 3725, 7, 185, 0, 0, 0]);
  assert.deepEqual(['999', '12.3万', '1.5亿', '2万', '1,234', '', '-', '广告', null].map(f.parseCount), [999, 123000, 150000000, 20000, 1234, -1, -1, -1, -1]);
  const now = new Date(2026, 11, 7, 12).getTime(), at = (y, m, d) => Math.floor(new Date(y, m - 1, d, 12).getTime() / 1000);
  assert.equal(f.parseDate('· 3小时前', now), Math.floor((now - 3 * 3600000) / 1000));
  assert.equal(f.parseDate('· 25分钟前', now), Math.floor((now - 25 * 60000) / 1000));
  assert.equal(f.parseDate('昨天', now), Math.floor((now - 86400000) / 1000));
  assert.equal(f.parseDate('刚刚', now), Math.floor(now / 1000));
  assert.equal(f.parseDate('· 12-5', now), at(2026, 12, 5));
  assert.equal(f.parseDate('· 2023-5-1', now), at(2023, 5, 1));
  assert.equal(f.parseDate('12-30', new Date(2026, 0, 3).getTime()), at(2025, 12, 30)); // read in January: last year's December
  // What the overseas homepage prints (seen live on /zh-Hans, 2026-12): "· 3天前", "· 12月3日".
  assert.equal(f.parseDate('· 3天前', now), Math.floor((now - 3 * 86400000) / 1000));
  assert.equal(f.parseDate('· 12月3日', now), at(2026, 12, 3)); assert.equal(f.parseDate('2023年5月1日', now), at(2023, 5, 1));
  assert.equal(f.parseDate('12月30日', new Date(2026, 0, 3).getTime()), at(2025, 12, 30));
  for (const junk of ['', null, '· ', 'yesterday', '13月', '12月', '3日']) assert.equal(f.parseDate(junk, now), 0);
  // What the API formats and what the page shows parse back to the same day.
  assert.equal(f.parseDate('· ' + f.date(at(2026, 3, 9), now), now), at(2026, 3, 9));
});
test('home cards accept language-prefixed video links (overseas homepage) and store the plain address', () => {
  const c = home.card({url: 'https://www.bilibili.com/zh-Hans/video/BV1SVkHzwEPF?trackid=web_pegasus', title: '标题'});
  assert.equal(c.url, 'https://www.bilibili.com/video/BV1SVkHzwEPF');
  assert.equal(home.card({url: '/zh-Hant/video/BV1SVkHzwEPF/', title: 't'}).url, c.url); assert.equal(home.card({url: '/en/video/av170001', title: 't'}).url, 'https://www.bilibili.com/video/av170001');
  for (const bad of ['/zh-Hans/evil/video/BV1SVkHzwEPF', '/a/b/video/BV1SVkHzwEPF', 'https://evil.test/zh-Hans/video/BV1SVkHzwEPF', '/zh-Hans/video/', '/video/BV1SVkHzwEPF/extra']) assert.equal(home.card({url: bad, title: 't'}), null, bad);
  assert.equal(home.key(home.cards([{url: '/zh-Hans/video/BV1SVkHzwEPF', title: 'a'}, {url: '/video/BV1SVkHzwEPF', title: 'a'}])), c.url); // one video, one entry
});
test('home-enhancer and home-infinite keep to the shared conventions', () => {
  const src = n => fs.readFileSync(path.join(__dirname, '../src', n), 'utf8'), en = src('home-enhancer.js'), inf = src('home-infinite.js');
  // Every card link we draw opens the address B 站 serves (/video/<id>/): the bare form costs a 301 round trip first.
  assert.match(en, /a\.href=served\(c\.url\)/); assert.doesNotMatch(inf + src('feed-core.js'), /bilibili\.com\/video\/\$\{(?:c\.)?bvid\}`/);
  assert.match(en, /function el\(tag,cls,text\)/); assert.match(inf, /function el\(tag, cls, text\)/);
  assert.match(en, /site\.withoutLanguage\(location\.pathname\)/); // one rule for /zh-Hans, /zh-Hant, /en …
  assert.doesNotMatch(en, /observe\(document,/); assert.doesNotMatch(en, /adObserver/); // no page-wide observer
  assert.equal((en.match(/local\.get\(null\)/g) || []).length, 1); // only the one-time fallback inside the daily sweep
  // Cards carry no listeners of their own.
  // They are cloned from one built card per hint set (proto), then filled.
  const card = inf.slice(inf.indexOf('function proto(h)'), inf.indexOf('/** The pieces of the card a control sits in. */'));
  assert.ok(card.length > 500); assert.doesNotMatch(card, /addEventListener|bind\(/); assert.match(card, /cloneNode\(true\)/);
  // The next batch is fetched at idle (one batch ahead, no more: plan §6), and a batch appended below the screen skips
  // style, layout and paint until it nears it.
  assert.match(inf, /requestIdleCallback\(run, \{timeout: 1000\}\)/); assert.match(inf, /const AHEAD = 1;/);
  assert.match(inf, /#btr-flow-feed \.btr-batch\[data-btr-cv\]\{content-visibility:auto\}/);
});
test('the last row: how many cards are missing, a 2×2 lead always standing on two full rows',()=>{
 const {rest}=require('../src/slate-home.js');
 // 6 and 7 cards at five columns, with a lead: 9 and 10 cells. Counted without the lead they asked for 4 and 3 spares, and got them back at once.
 assert.deepEqual([5,6,7,8,12].map(n=>rest(n,true,5)),[2,1,0,4,0]);
 assert.deepEqual([1,5,6,10].map(n=>rest(n,false,5)),[4,0,4,0]);
 assert.deepEqual([rest(1,true,4),rest(2,true,2),rest(0,true,5),rest(3,false,0)],[4,1,0,0]);
 // Filled up, nothing is missing any more, whatever the width.
 for(let c=2;c<=5;c++)for(let n=1;n<40;n++)for(const lead of [true,false])assert.equal(rest(n+rest(n,lead,c),lead,c),0,`${n} ${lead} ${c}`);
});
test('场记 lead: the card with the most danmaku leads, plays break a tie, plays alone when no card has danmaku',()=>{
 const {pickLead}=require('../src/slate-home.js');
 const c=(views,danmaku,x={})=>({views,danmaku,seconds:300,...x});
 // The live 1728 first screen: a 14-hour-old 18.7万 / 1117 card used to lead a batch holding 199.3万 / 2951.
 assert.deepEqual(pickLead([c(187000,1117,{hours:14}),c(1993000,2951,{hours:200}),c(120000,800),c(90000,300),c(52000,95)]),{index:1,why:'talk'});
 // Most danmaku beats most plays; a tie on danmaku goes to the one with more plays.
 assert.equal(pickLead([c(4410000,900),c(388300,6908),c(1934000,17000),c(31000,156)]).index,2);
 assert.equal(pickLead([c(50000,700),c(90000,700),c(30000,10),c(20000,5)]).index,1);
 // No danmaku anywhere (NaN or 0): the most watched card.
 assert.deepEqual(pickLead([c(50000,NaN),c(90000,0),c(30000,NaN),c(20000,NaN)]),{index:1,why:'views'});
 // Shorts, skipped (hidden) cards and cards under 2000 plays never lead; fewer than four candidates and nothing does.
 assert.equal(pickLead([c(9e6,9e4,{seconds:45}),c(9e6,9e4,{skip:true}),c(1500,9e4),c(50000,10),c(40000,20),c(30000,30),c(20000,5)]).index,5);
 assert.equal(pickLead([c(50000,10),c(40000,20),c(30000,30)]).index,-1);
});


test('our feed cards print dates the way B 站\'s own cards do, so one feed reads as one list',()=>{
 const {stamp}=require('../src/home-infinite.js');
 const now=new Date(2026,11,10,15,30).getTime(),at=(...a)=>new Date(...a).getTime()/1000;
 assert.equal(stamp(at(2026,11,10,15,29,40),now),'刚刚');
 assert.equal(stamp(at(2026,11,10,15,5),now),'25分钟前');
 assert.equal(stamp(at(2026,11,10,3,30),now),'12小时前');
 assert.equal(stamp(at(2026,11,9,17,54),now),'21小时前'); // under a day is hours, as B 站 prints it
 assert.equal(stamp(at(2026,11,9,9,5),now),'昨天 09:05');
 assert.equal(stamp(at(2026,11,8,9,0),now),'2天前');
 assert.equal(stamp(at(2026,11,4,9,0),now),'6天前');
 assert.equal(stamp(at(2026,11,3,9,0),now),'12月3日');
 assert.equal(stamp(at(2026,0,5,9,0),now),'1月5日');
 assert.equal(stamp(at(2025,10,13,9,0),now),'2025年11月13日');
 for(const junk of [0,-1,NaN,undefined,'x'])assert.equal(stamp(junk,now),'');
 // What the page reads back (filters, the lead's age) understands the new forms.
 for(const s of ['25分钟前','12小时前','2天前','12月3日','2025年11月13日'])assert.ok(f.parseDate(s,now)>0,s);
 // The card renderer prints it from pubdate and keeps the API's short date only as a fallback.
 const inf=fs.readFileSync(path.join(__dirname,'../src/home-infinite.js'),'utf8');
 assert.match(inf,/const date = stamp\(c\.pubdate\) \|\| c\.date;/);
});

test('换一批 keeps the grid at its size: fresh cards top B 站\'s grid up after 换一换, requested only on the press or a shown intent to press',()=>{
 const src=n=>fs.readFileSync(path.join(__dirname,'../src',n),'utf8'),en=src('home-enhancer.js'),inf=src('home-infinite.js'),sh=src('slate-home.js');
 // The feed runs lite in 换一批 mode: no batches of its own, no round() of loading.
 assert.match(en,/lite:\(\)=>!settings\.homeInfinite/);
 assert.match(inf,/if \(loading \|\| paused \|\| isLite\(\)/);
 // stock() is called from begin() (a user's press), and from thicken() when the user's rules left less than two full
 // rows of B 站's batch: at most twice for the same cards under the same rules. The warm screen (场记) only on an intent to press: the pointer
 // resting 80 ms on 换一批 or keyboard focus on it, a press earlier in this tab, or pressing on 30% of the last visits.
 assert.equal((en.match(/infinite\.stock\(/g)||[]).length,2);
 const thicken=en.slice(en.indexOf('function thicken()'),en.indexOf('function thicken()')+1400);
 assert.match(thicken,/if\(!missing\)return;/); assert.match(thicken,/if\(thinTries>=2\)return;\s+thinTries\+\+;\s+infinite\.stock\(/);
 assert.match(en,/if\(!settings\.homeInfinite&&!hold&&filtered\.length\)thinTimer=setTimeout\(thicken,500\)/);
 assert.match(en,/if\(!force&&!pressedHere&&!habit\(\)\)return null;/); assert.match(en,/const PRESS_LOG='flowPressLog', HOVER_MS=80, PRESS_WAIT_MS=2500;/);
 assert.match(en,/pressLog\.length>=5&&pressLog\.reduce\(\(a,b\)=>a\+b,0\)\/pressLog\.length>=\.3/);
 const begin=en.slice(en.indexOf('function begin()'),en.indexOf('function painted()'));
 assert.match(begin,/infinite\.stock\(/);
 // At most three requests of B 站's own size per press, through the adaptive controller.
 const stock=inf.slice(inf.indexOf('function stock(n)'),inf.indexOf('function topUp('));
 assert.match(stock,/ctl\.plan\(/); assert.match(stock,/Math\.min\(3, plan\.requests/); assert.match(stock,/fresh\(r\.items\)/);
 assert.match(inf,/const fresh = items => feed\.cards\(items, seen\)/);
 // At most two rounds, the second only when the first left the buffer short, and never straight after a failed one.
 assert.match(stock,/for \(let round = 0; round < 2 && current\(\); round\+\+\)/); assert.match(stock,/if \(!results\.some\(r => r\.ok\)\) return;/);
 // Repeats stay up until both B 站's cards and ours are in; then repeats go, ours come and the lead is settled together.
 assert.match(en,/mark\(holder,'data-btr-dup',dup&&!only\)/); assert.match(en,/const hold=!!t&&!t\.released/);
 assert.match(en,/if\(moved\)slateLead\(\)/);
 // A card B 站 shows itself is never added, and one of ours that B 站 shows later goes at once; our cards are trimmed
 // before B 站's when a row overhangs.
 const topUp=inf.slice(inf.indexOf('function topUp('),inf.indexOf('function theme()'));
 assert.match(topUp,/const live = natives\(g\);/); assert.match(topUp,/if \(live\.has\(n\.__btrCard\?\.bvid\)\) drop\(n\)/);
 assert.match(sh,/n\.hasAttribute\('data-btr-fill'\)\)\);/);
 // Own batches get their lead before they are drawn.
 assert.match(sh,/queueMicrotask\(\(\) => lead\(g\)\)/);
});

test('a saved snapshot is drawn like the live grid: labelled plays and danmaku, lead first, full rows',()=>{
 const en=fs.readFileSync(path.join(__dirname,'../src/home-enhancer.js'),'utf8');
 const show=en.slice(en.indexOf('function snapshotNums('),en.indexOf('function accept('));
 assert.match(show,/\[n\.views,'播放'\],\[n\.danmaku,'弹幕'\]/);
 assert.match(show,/globalThis\.__BTR_SLATE_HOME__\?\.pick/);
 assert.match(show,/list\.length-extra>=cols/);
 assert.doesNotMatch(show,/\[c\.author,c\.stats\]/); // bare numbers in the meta line
 // The title stays ink on hover in the 场记 look (the shadow root's own blue hover rule is overridden).
 assert.match(en,/:host\(\[data-slate\]\) \.card:hover \.title\{color:var\(--sl-ink\)\}/);
});

test('场记 cards: every card says plays and danmaku in words, the whole title block is the link, the lead never starts a line with ！',()=>{
 const css=fs.readFileSync(path.join(__dirname,'../src/slate-home.css'),'utf8');
 assert.match(css,/stats--item:nth-child\(1 of \.bili-video-card__stats--item\) \.bili-video-card__stats--text::after\{content:"播放"\}/);
 assert.match(css,/stats--item:nth-child\(2 of \.bili-video-card__stats--item\) \.bili-video-card__stats--text::after\{content:"弹幕"\}/);
 assert.match(css,/\.bili-video-card__stats--item :is\(svg,\.bili-video-card__stats--icon\)\{display:none!important\}/);
 // The clamp sits on the <a>, which also covers the 24px kept clear for ⋮; the heading is a plain block.
 assert.match(css,/\.bili-video-card__info--tit a\{display:-webkit-box!important;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow:hidden;max-height:44px;padding-right:24px!important/);
 assert.match(css,/\.bili-video-card__info--tit\{height:auto!important;min-height:0!important;max-height:none!important;display:block!important/);
 // The lead: no keep-all runs that overflow the measure, strict kinsoku.
 const lead=css.slice(css.indexOf('/* -- title: the headline -- */'),css.indexOf('/* -- UP line -- */'));
 assert.doesNotMatch(lead,/word-break:keep-all/); assert.match(lead,/line-break:strict!important/);
 assert.match(lead,/\[data-btr-hero\]\[data-btr-hero\] \.bili-video-card__info--tit a\{display:-webkit-box!important/);
});

test('换一批 never shows a video twice: B 站\'s cards are noted as shown the moment they are seen, spares that repeat them are dropped',()=>{
 const src=n=>fs.readFileSync(path.join(__dirname,'../src',n),'utf8'),en=src('home-enhancer.js'),inf=src('home-infinite.js');
 const natives=inf.slice(inf.indexOf('function natives(g)'),inf.indexOf('/** Cards from the feed API'));
 // Our own cards are not B 站's; every B 站 card goes into the page-level set and into seen; the buffer is pruned, not skipped.
 assert.match(natives,/if \(!a\.closest\('\[data-btr-fill\]'\)\)/); assert.match(natives,/onPage\.add\(b\); seen\.add\(b\);/);
 assert.match(natives,/buffer = buffer\.filter\(c => !onPage\.has\(c\.bvid\)\)/);
 // The page-level set outlives stop(): a later batch never brings back a card an earlier one showed.
 const stop=inf.slice(inf.indexOf('function stop()'),inf.indexOf('return {sync, stop'));
 assert.doesNotMatch(stop,/onPage\.clear/);
 // Every card of ours that goes up is noted too (top-up and the refill after 不感兴趣).
 assert.equal((inf.match(/onPage\.add\(data\.bvid\)/g)||[]).length,2);
 // The enhancer notes what is on screen on every look and at the press, before 换一换 replaces it.
 assert.match(en,/if\(!settings\.homeInfinite\)infinite\?\.note\?\.\(grid\);/);
 const begin=en.slice(en.indexOf('function begin()'),en.indexOf('function painted()'));
 assert.ok(begin.indexOf('infinite.note?.(grid)')>=0&&begin.indexOf('infinite.note?.(grid)')<begin.indexOf('infinite.stock('));
 // While the repeats are held, a card of ours that B 站 now shows goes and the rows are settled in the same frame;
 // the hold ends only once B 站's cards have stayed the same for a frame.
 assert.match(en,/topUp\(false,true\);slateLead\(\);/); assert.match(en,/if\(t\.lost\|\|t\.key===k\)t\.released=true;/);
 // After the swap, a grid change that brings B 站 cards is checked before that frame is drawn.
 assert.match(en,/const landed=cardsLanded\(records\);/); assert.match(en,/batchFill\(\)&&landed\)landFrame=requestAnimationFrame/);
 // Where no fresh card is left, the previous batch's last cards stay rather than the grid losing a row.
 assert.match(inf,/slice\(0, Math\.max\(0, need - usable\)\)/);
});

test('our cards print an hour-long duration as B 站 does (01:35:35), so the two kinds of card agree side by side',()=>{
 const {clock}=require('../src/home-infinite.js');
 assert.equal(clock('1:35:35'),'01:35:35'); assert.equal(clock('12:34:56'),'12:34:56'); assert.equal(clock('05:43'),'05:43');
 assert.equal(clock('00:59'),'00:59'); assert.equal(clock(''),''); assert.equal(clock(undefined),'');
 assert.equal(f.duration(5735),'1:35:35'); // feed-core's own format is unchanged; the cards pad it
 const inf=fs.readFileSync(path.join(__dirname,'../src/home-infinite.js'),'utf8');
 assert.match(inf,/querySelector\('\.bili-video-card__stats__duration'\)\.textContent = clock\(c\.duration\)/);
});

test('屏蔽了 N 个 counts the user\'s rules only; repeats of earlier batches are a quiet tooltip on the time',()=>{
 const en=fs.readFileSync(path.join(__dirname,'../src/home-enhancer.js'),'utf8');
 assert.doesNotMatch(en,/why:'前几批已出现过'/);
 assert.match(en,/if\(hit\)filtered\.push\(\{title:c\.title,why:hit\.label\}\);else if\(dup\)repeats\+\+;/);
 assert.match(en,/t\.title=saved\?'[^']+':repeats\?`已去掉 \$\{repeats\} 个重复`:'';/);
});

test('a saved snapshot keeps each card\'s date and prints it like the live cards; its lead\'s UP line is the live lead\'s',()=>{
 const en=fs.readFileSync(path.join(__dirname,'../src/home-enhancer.js'),'utf8');
 // Reproduce the two helpers from the source and run them.
 const grab=(start,end)=>en.slice(en.indexOf(start),en.indexOf(end,en.indexOf(start)));
 const statsText=new Function(grab('function statsText(','\n  }\n')+'\n  }\nreturn statsText;')();
 const snapshotNums=new Function(grab('function snapshotNums(','\n  }\n')+'\n  }\nreturn snapshotNums;')();
 const s=statsText(['182.5万',' 368 '],1765000123);
 assert.equal(s,'182.5万 · 368 · @1764999600'); // ten-minute steps: a relative date read again later is the same card
 assert.deepEqual(snapshotNums({stats:s}),{views:'182.5万',danmaku:'368',pubdate:1764999600});
 assert.deepEqual(snapshotNums({stats:'182.5万 · 368'}),{views:'182.5万',danmaku:'368',pubdate:0}); // snapshots saved before
 assert.deepEqual(snapshotNums({stats:statsText(['5.1万'],0)}),{views:'5.1万',danmaku:'',pubdate:0});
 assert.ok(home.card({url:'/video/BV1SVkHzwEPF',title:'t',stats:s}).stats.endsWith('@1764999600')); // survives the stored form
 assert.match(en,/if\(date\)meta\.append\(el\('span','date',`· \$\{date\}`\)\);/);
 assert.match(en,/:host\(\[data-slate\]\) \.meta \.date\{flex:none;margin-left:6px;color:var\(--sl-ink-3\)\}/);
 assert.doesNotMatch(en,/\.card\.lead \.meta \.up\{font-weight:500/);
});

test('Back after the browser dropped the homepage: 无限下滑 batches come back once from this tab, as plain checked fields',()=>{
 const inf=fs.readFileSync(path.join(__dirname,'../src/home-infinite.js'),'utf8');
 const back=inf.slice(inf.indexOf("const BACK_KEY = 'btrFlowBack'"),inf.indexOf('/** The grid got wider'));
 assert.match(inf,/listen\(window, 'pagehide', saveBack\);/);
 assert.match(back,/nav\?\.type === 'back_forward'/); assert.match(back,/Date\.now\(\) - snap\.at < BACK_TTL/); assert.match(back,/sessionStorage\.removeItem\(BACK_KEY\); \} catch/);
 // The page can write the same storage: the address is rebuilt from the id, covers must be hdslb, nothing else is read.
 assert.match(back,/url: feed\.videoUrl\(c\.bvid\)/); assert.match(back,/onHost\(c\.cover, \['hdslb\.com'\]\)/);
 assert.doesNotMatch(back,/\.\.\.c\b/); assert.doesNotMatch(back,/innerHTML/);
 // Only where our own batches are: never in 换一批 mode or under a found feed.
 assert.match(inf,/if \(!isLite\(\) && !source\) restoreBack\(\);/); assert.match(back,/if \(!box \|\| isLite\(\) \|\| source \|\| !records\.length\)/);
});

test('first paint is final and the hot paths stay cheap: early attribute pass, batched root writes, no hover-preview wakeups',()=>{
 const src=n=>fs.readFileSync(path.join(__dirname,'../src',n),'utf8'),en=src('home-enhancer.js'),sh=src('slate-home.js'),css=src('slate-home.css');
 // Before hydration only attributes are written, once per frame, and the early pass stops at hydration.
 assert.match(en,/if\(!hydrated\(\)\)\{rootQueue\.set\(name,!!wanted\);if\(!rootFrame\)rootFrame=requestAnimationFrame\(flushRoot\);return;\}/);
 const early=en.slice(en.indexOf('function earlyPass()'),en.indexOf('function hires('));
 assert.match(early,/if\(hydrated\(\)\)\{stop\(\);return;\}/); assert.doesNotMatch(early,/\.(append|before|after|prepend|insertBefore|appendChild)\(/);
 // The grid observer ignores the hover preview's player and the lazy covers; it never watches text.
 assert.match(en,/const PREVIEW='\.v-inline-player,\.bili-video-card__image';/);
 assert.match(en,/gridObserver\.observe\(grid,\{childList:true,subtree:true,attributes:true,attributeFilter:\['href'\]\}\)/);
 // slate-home.js: no polling; under 场记 the column count is arithmetic from the stylesheet's breakpoints.
 assert.doesNotMatch(sh,/setInterval|setTimeout\(watchNative/); assert.match(sh,/narrow\.matches \? 3 : medium\.matches \? 4 : 5/);
 // B 站's server-rendered cards play no entrance; the masthead's height is held from the first paint.
 assert.doesNotMatch(css,/sl-card-in/); assert.match(css,/--btr-mast-h:62px/); assert.match(en,/height:var\(--btr-mast-h,62px\)/);
 // The hover shadow is a pseudo layer's opacity, never a transitioning box-shadow on the cover.
 assert.doesNotMatch(css,/transition:[^;}]*box-shadow[^;}]*\}[^\n]*\n[^\n]*:hover \.bili-video-card__image\{box-shadow/);
 assert.match(css,/\.bili-video-card:hover \.bili-video-card__image--link::before\{opacity:1\}/);
});

test('换一批 review fixes: own batches survive B 站 noise, presses never wait long or skip a batch, history and storage stay consistent',()=>{
 const src=n=>fs.readFileSync(path.join(__dirname,'../src',n),'utf8'),en=src('home-enhancer.js'),inf=src('home-infinite.js'),sh=src('slate-home.js'),css=src('slate-home.css');
 // Our batch ends only when the reader's press went to B 站 and its cards landed; the press keeps its top-up target.
 assert.match(en,/if\(landed&&ownGrid\(\)&&transaction&&!issuingNative\)leaveOwn\(\);/);
 const leave=en.slice(en.indexOf('function leaveOwn()'),en.indexOf('function chooseGrid()'));
 assert.doesNotMatch(leave,/topTarget=0/);
 // Everything of ours in a swapped-in grid shows (placeholders, refill spares), and only B 站's own cards are hidden.
 assert.match(en,/\[data-btr-grid\]\[data-btr-own\] > :not\(\[data-btr-flow-owned\]\)\{display:none!important\}/);
 assert.match(sh,/const owned = n => !!n\.parentElement\?\.hasAttribute\('data-btr-own'\) && !n\.hasAttribute\('data-btr-flow-owned'\);/);
 assert.match(inf,/if \(outer\.hasAttribute\('data-btr-own-card'\)\) ph\.setAttribute\('data-btr-own-card', ''\);/);
 // The batch under a swap is marked as repeats, so B 站's later 换一换 never shows it while its new cards land.
 const swap=en.slice(en.indexOf('function swap(ev)'),en.indexOf('function enter('));
 assert.match(swap,/for\(const h of under\)mark\(h,'data-btr-dup',true\);/);
 // RG1-1: under 场记 a press with no screen ready builds one (or waits for the one on its way) and swaps it in, one step;
 // the old screen stays untouched meanwhile. Only after PRESS_WAIT_MS does it go cold; the build stops taking spare cards.
 const refresh=en.slice(en.indexOf('function refresh(ev)'),en.indexOf('function cold(ev)'));
 assert.match(refresh,/const job=warmUp\(true\);\n    if\(job\) \{\n      waiting=true;render\(\);/);
 assert.match(refresh,/const cap=setTimeout\(go,PRESS_WAIT_MS\);\n      job\.then\(go,go\);/); assert.match(refresh,/infinite\.abortWarm\?\.\(\);cold\(ev\);/);
 assert.doesNotMatch(refresh,/infinite\.warming\?\.\(\)\)/); // no press goes cold just because nothing was being built yet
 // B 站's own 换一换 (its button, its keyboard path) is measured like a cold press of ours.
 assert.match(en,/if\(begin\(\)\)transaction\.cold=event\.timeStamp\|\|performance\.now\(\);/);
 // DS-H-1: the time line sits right before the switch; the take control keeps its place on the outer side.
 assert.match(en,/right\.append\(resume,hist,note,density,modes,ask\);/);
 // DS-H-2: B 站's ⋮ popover is the T3 glass and sits 8px off the ⋮ button (B 站 places it 6px off), on either side.
 assert.match(src('slate-home.css'),/\.bili-video-card__info--popover\{min-width:180px;margin-block:2px;[^}]*background:var\(--sl-g-tint-3\)!important;[^}]*backdrop-filter:var\(--sl-g-filter-3\)/);
 // DS-T1-2: both homepage shadow sheets drop their transitions while <html data-btr-theme-flip> is up.
 for(const f of [en,inf]){assert.match(f,/FLIP_ON ?= ?':host-context\(html\[data-btr-theme-flip\]\)'/);assert.match(f,/\$\{FLIP_ON\},\$\{FLIP_N\},\$\{FLIP_N\}::before,\$\{FLIP_N\}::after\{transition:none!important\}\n`;/);}
 assert.match(inf,/if \(!box \|\| !isLite\(\) \|\| gen !== warmGen\) return warmReady\(\);/);
 // ‹ › settle a painted cold press first, then step from the batch on screen.
 assert.match(en,/function step\(d\) \{\n    commit\(\);/); assert.match(en,/button\('‹',\(\)=>step\(-1\)/); assert.doesNotMatch(en,/show\(index[-+]1\)/);
 // An earlier press's top-up never ends a later press's busy state; settle compares with this page's last batch.
 assert.match(en,/\} else topping=null;/);
 assert.match(en,/const lastCards=\(\)=>\(historyLoaded\?snapshots\.at\(-1\)\?\.cards:pendingAccepts\.at\(-1\)\?\.\[0\]\)\|\|\[\];/);
 // Before <body>, a route sync neither stops the homepage nor gives up a waiting Back restore.
 assert.match(en,/applySkin\(\);\n[^\n]*\n[^\n]*\n    if\(!document\.body\)return;\n    if\(!active\(\)\)\{stopHome\(\);if\(ready\)restoreBatch\(null\);return;\}/);
 // Switching to 往下刷 ends a swapped-in batch: B 站's grid is never left hiding everything.
 assert.match(inf,/for \(const g of document\.querySelectorAll\('\[data-btr-own\]'\)\) g\.removeAttribute\('data-btr-own'\);/);
});

test('first paint, masthead and feed details from the review: gate, no restyle at hydration, take control, ink errors, motion flag',()=>{
 const src=n=>fs.readFileSync(path.join(__dirname,'../src',n),'utf8'),en=src('home-enhancer.js'),inf=src('home-infinite.js'),sh=src('slate-home.js'),css=src('slate-home.css');
 // The SSR grid is held unseen until the pass over the whole grid ran, capped by CSS; then the document observer goes.
 assert.match(en,/html\[data-btr-early-wait\]\[data-btr-home-clean\]:not\(\[data-btr-home-fallback\]\) :is\(\$\{SSR_GRID\}\)\{animation:btr-early-wait \$\{EARLY_CAP_MS\}ms linear!important\}/);
 assert.match(en,/@keyframes btr-early-wait\{from,to\{visibility:hidden\}\}/);
 const early=en.slice(en.indexOf('function earlyPass()'),en.indexOf('function markEarly('));
 // C10: before anything is painted the hold is written at once (with the flag mirror), not in a first-frame write of its own.
 assert.match(early,/if\(!performance\.getEntriesByType\('paint'\)\.length\)root\(\)\.setAttribute\('data-btr-early-wait',''\);else toggle\('data-btr-early-wait',true\);/);
 // The masthead goes up in the same frame as the grid (R2-3): earlyBar() runs right before the release.
 assert.match(early,/early\.obs\.disconnect\(\);\n      if\(ready\)\{earlyBar\(\);release\(\);\}/);
 // Before hydration it hangs off <html> (never inside the tree Vue hydrates), inert, anchored over the kept box, and the
 // 「推荐」 placeholder under it is hidden; at mount the same node moves into place and loses both marks in one task.
 const eb=en.slice(en.indexOf('function earlyBar()'),en.indexOf('const openQuick='));
 assert.match(eb,/if\(bar\|\|!active\(\)\|\|!slateOn\(\)\|\|hydrated\(\)\|\|!document\.body\)return;/);
 assert.match(eb,/bar\.setAttribute\('data-btr-early',''\);bar\.inert=true;/); assert.match(eb,/root\(\)\.append\(bar\);render\(\);theme\(\);/);
 assert.match(en,/if\(bar\.hasAttribute\('data-btr-early'\)\)\{bar\.removeAttribute\('data-btr-early'\);bar\.inert=false;toggle\('data-btr-mast-early',false\);\}\n    if\(bar\.parentNode!==grid\.parentNode/);
 assert.match(en,/btr-toolbar\[data-btr-early\]\{position:absolute!important;position-anchor:--btr-mast;top:anchor\(top\);left:anchor\(left\);width:anchor-size\(width\);/);
 assert.match(eb,/toggle\('data-btr-mast-early',true\);/);
 assert.match(en,/html\[data-btr-mast-early\] \$\{AREA\}::before\{visibility:hidden!important\}/);
 assert.doesNotMatch(en,/html:has\(>btr-toolbar/);
 // The AI feed never places itself next to the masthead while it still hangs off <html>.
 assert.match(en,/place:\(\)=>\(bar\?\.isConnected&&!bar\.hasAttribute\('data-btr-early'\)\?bar:/);
 // The rows B 站's loader fills are held as cover boxes from the first paint (R2-3), as <html>'s ::after so the page
 // B 站 measures (document.body.scrollHeight) stays as short as it was, and only until its first .bili-feed-card is in.
 const rows=css.slice(css.indexOf('@supports (anchor-name:--btr-a) and (top:anchor(top)){\n  html[data-btr-slate~=home][data-btr-home-clean] :is(.recommended-container_floor-aside'),css.indexOf('@keyframes sl-rows-wait'));
 assert.ok(rows.length>200,'the row boxes block is there');
 assert.ok(rows.includes('>.container:where(:not([data-btr-rows-ready],[data-btr-own],:has(>.bili-feed-card),[data-btr-infinite] *)){anchor-name:--btr-rows}'));
 assert.match(en,/html\[data-btr-mast-early\] \$\{AREA\}\{anchor-name:--btr-mast\}/);
 assert.match(sh,/filled = cards\.length \+ \(hero \? 4 : 0\) - cut\.size >= c \* 4/);
 assert.match(rows,/:not\(\[data-btr-home-fallback\],\[data-btr-infinite\],\[data-btr-early-wait\],\[data-btr-history-open\],\[data-btr-ai-feed\]\)/);
 assert.ok(rows.includes(':not(:has(:is(.recommended-container_floor-aside,.recommended-container)>.container:is([data-btr-own],[data-btr-rows-ready]),:is(.recommended-container_floor-aside,.recommended-container)>.container>.bili-feed-card))::after{'),'boxes only until B 站\'s page or an own screen');
 assert.match(rows,/top:calc\(anchor\(bottom\) \+ var\(--rg\)\);left:anchor\(left\);width:anchor-size\(width\);/);
 assert.match(rows,/auto space;/); assert.match(rows,/animation:sl-rows-wait 1ms 10s both/);
 // Nothing in <body> carries the boxes: a ::after of B 站's grid would make the page tall enough to stop its loader.
 assert.doesNotMatch(css,/>\.container(?::[a-z()[\]-]+)*::after\{content/);
 // The breakpoints match the grid's: 5 / 4 / 3 columns at 1400 / 1100 px, gaps 24 × 40 from 1600 px and 20 × 32 below.
 for(const re of [/html\[data-btr-slate~=home\]::after\{--c:5;--g:24px;--rg:40px\}/,/max-width:1599px\)\{html\[data-btr-slate~=home\]::after\{--g:20px;--rg:32px\}\}/,
   /max-width:1399px\)\{html\[data-btr-slate~=home\]::after\{--c:4\}\}/,/max-width:1099px\)\{html\[data-btr-slate~=home\]::after\{--c:3\}\}/])assert.match(css,re);
 // The lead's numbers are an attribute printed by CSS: no node of ours in B 站's grid, nothing that changes at hydration.
 assert.doesNotMatch(sh+css+en,/btr-hero-readout/); assert.doesNotMatch(sh,/ResizeObserver|\.append\(/);
 assert.match(css,/\.bili-video-card__info--owner\[data-btr-tally\]::after\{content:attr\(data-btr-tally\) \/ "";/);
 assert.match(css,/\[data-btr-hero\]\[data-btr-hero\]:has\(\.bili-video-card__info--owner\[data-btr-tally\]\) \.bili-video-card__stats--left\{opacity:0\}/);
 // trim() writes only the marks that change (no clear-and-set every pass).
 const trim=sh.slice(sh.indexOf('function trim(grid)'),sh.indexOf('function lead(grid)'));
 assert.match(trim,/if \(!cut\.has\(n\)\) n\.removeAttribute\('data-btr-overflow'\)/); assert.doesNotMatch(sh,/forEach\(n => n\.removeAttribute\('data-btr-overflow'\)\)/);
 // The take control is in the row from mount (hidden by visibility until there is a second batch to step to, so one
 // batch shows one readout and no dead chevrons, D1-9) and reads as text.
 assert.match(en,/refs\.mHist\.hidden=inf\|\|plain\|\|!settings\.homeHistory;\n[^\n]*\n[^\n]*\n    refs\.mHist\.classList\.toggle\('empty',total<2\);/);
 assert.match(en,/el\('span','sr',n\?`第 \$\{n\} 批，共 \$\{total\} 批`:''\)/); assert.doesNotMatch(en,/mCnt\.setAttribute\('aria-label'/);
 // An error is ink with a pink dot, never pink text.
 assert.match(en,/\.note\.error\{color:var\(--sl-ink-2\)\}/); assert.doesNotMatch(en,/\.note\.error\{color:var\(--sl-pink-ink\)\}/);
 // Our cards inside B 站's grid read the --sl-* tokens too (dark mode wells, placeholders).
 assert.match(css,/html\[data-btr-slate~=home\] :is\(#btr-flow-feed,#btr-flow-fill,\[data-btr-fill\]\)\{--btr-text:var\(--sl-ink\)/);
 // Under 场记 our cards move only with its motion flag, on the cold path as on the warm one.
 assert.match(inf,/function revealAll\(nodes\) \{\n      if \(still\(\) \|\| !nodes\.length \|\| performance\.now\(\) < fastUntil\) return;/);
 // A refill uses the same batched reveal. Observer-delivered cards consult both motion preferences and velocity again.
 assert.match(inf,/revealAll\(added\)/);
 const observer=inf.slice(inf.indexOf('const revealer ='),inf.indexOf('function revealAll(nodes)'));
 assert.match(observer,/const motion = !still\(\) && performance\.now\(\) >= fastUntil/);
 assert.match(observer,/if \(motion && e\.boundingClientRect\.top >= innerHeight \* \.9\) animateIn/);
 assert.doesNotMatch(observer,/getBoundingClientRect/);
});

test('the way back to the homepage (journey J3): the batch, the scroll and the lead come back, and the flight back is not cut short',()=>{
 const src=n=>fs.readFileSync(path.join(__dirname,'../src',n),'utf8'),en=src('home-enhancer.js'),inf=src('home-infinite.js'),css=src('slate-home.css');
 const save=en.slice(en.indexOf('function saveBatchBack()'),en.indexOf('function scanMount()'));
 // pagehide keeps where the reader was, and every card's length in seconds (slate-home.js skips shorts when it picks
 // the lead again from these fields, so a short must not become the lead after Back).
 assert.match(save,/const pos=globalThis\.__BTR_SLATE__\?\.feedPosition;/);
 assert.match(save,/const y=pos\?\.y\?\?Math\.round\(scrollY\),h=pos\?\.h\?\?Math\.round\(document\.documentElement\.scrollHeight\);/);
 assert.equal((save.match(/holdScroll\(y\)/g)||[]).length,2);
 const meta=en.slice(en.indexOf('function metaFrom(node,c)'),en.indexOf('const factStores'));
 assert.match(meta,/seconds:feed\?feed\.parseDuration\(c\.duration\):0/);
 assert.match(save,/meta=metaFrom\(n,c\)/); assert.match(save,/seconds:meta\.seconds,viewCount:meta\.viewCount/);
 // A back/forward load that has the batch: covers decoded from the cache at document_start, the reader's scroll taken
 // in the frame before the page is drawn (and again once the cards are in, unless the reader scrolled meanwhile).
 const start=en.slice(en.indexOf("const BATCH_BACK='btrFlowBatchBack'"),en.indexOf('function restoreBatch(g)'));
 assert.match(start,/if\(recordMode\(b\)\)\{restoreMark\('batch',true\);warmCovers\(b\.cards\);\}\n(?:.*\n){3}      if\(y>0&&h>y&&h<=60000\)\{root\(\)\?\.style\.setProperty\('--btr-restore-h',h\+'px'\);root\(\)\?\.style\.setProperty\('min-height',h\+'px'\);\}\n      backScroll=scrollBack\(y\);/);
 // The overseas grid keeps the reader's height only: no cards, no mark (no promise to returnTo).
 assert.match(save,/mode:'',y,h,cards:\[\]/);
 // A 换一批 screen left before B 站's loader page came (two server-rendered rows) keeps only the scroll: as an own screen
 // it would never be topped up (JY2-6).
 assert.match(save,/const early=mode==='batch'&&!ownGrid\(\)&&!grid\.querySelector\(':scope > \.bili-feed-card'\)&&!!sh\?\.cells\n\s*&&sh\.cells\(grid\)\+\(grid\.querySelector\(':scope > \[data-btr-hero\]'\)\?3:0\)<3\*cols;/);
 assert.match(save,/if\(height\|\|early\)\{sessionStorage\.setItem\(BATCH_BACK/); assert.match(en,/function recordMode\(b\)\{return typeof b\?\.mode==='string'\?b\.mode:'batch';\}/);
 assert.match(start,/@672w_378h_1c_!web-home-common-cover\.avif/); assert.match(inf,/srcset = `\$\{c\.coverBase\}@672w_378h_1c_!web-home-common-cover\.\$\{ext\}`/);
 assert.match(start,/for\(const t of \['wheel','touchstart','keydown','mousedown'\]\)/);
 const restore=en.slice(en.indexOf('function restoreBatch(g)'),en.indexOf('function saveBatchBack()'));
 assert.match(restore,/backScroll\?\.again\(b\.pin,g\);/);
 assert.match(start,/if\(user\)return;[\s\S]*if\(pin\)\{done=true;stop\(\);if\(globalThis\.__BTR_SLATE__\?\.alignCard\?\.\(pin,g\)\)return;\}/);
 // html[data-btr-feed-restore] stays until pagereveal has been dispatched: slate-boot.js's returnTo() reads it there, and
 // the homepage can hydrate before its first frame on a Back. Both restores (换一批 and 无限下滑) keep to it.
 assert.match(restore,/afterReveal\(\(\)=>restoreMark\('batch',false\)\);/);
 // The mark is a token list ("batch" for the first screen, "feed" for 无限下滑's batches); each side removes only its
 // own token, so neither cuts the other's restore short, and the CSS hold matches the token, not the whole value.
 const markFn=en.slice(en.indexOf('function restoreMark(token,on)'),en.indexOf('function warmCovers('));
 assert.match(markFn,/if\(on\)v\.add\(token\);else if\(!v\.delete\(token\)\)return;/);
 assert.match(markFn,/if\(v\.size\)r\.setAttribute\('data-btr-feed-restore',\[\.\.\.v\]\.join\(' '\)\);else r\.removeAttribute\('data-btr-feed-restore'\);/);
 assert.match(inf,/if \(on\) v\.add\('feed'\); else if \(!v\.delete\('feed'\)\) return;/);
 assert.match(en,/html\[data-btr-feed-restore~=batch\]\[data-btr-home-clean\]/); assert.doesNotMatch(en,/data-btr-feed-restore=batch/);
 // JR-11: while held, a card shows only its empty cover box (every other node hidden by name, so B 站's own
 // visibility:visible on the stats layer cannot leak through), and not while the early pass still hides the grid.
 assert.match(en,/\$\{GRIDS\} > :not\(\[data-btr-flow-owned\]\) :not\(\.bili-video-card__image\)\{visibility:hidden!important\}/);
 assert.match(en,/html\[data-btr-feed-restore~=batch\]\[data-btr-home-clean\]:not\(\[data-btr-early-wait\]\) \$\{GRIDS\} > :not\(\[data-btr-flow-owned\]\) \.bili-video-card__image\{visibility:visible!important\}/);
 // The mark promises slate-boot.js that the opened card comes back in place: the record is written only where our
 // cards can stand in for B 站's (never the overseas grid outside 往下刷, a theme feed or the saved-batch view), and a record of one
 // mode is never laid into the other.
 const mode=en.slice(en.indexOf('function backMode()'),en.indexOf('function restoreBatch(g)'));
 assert.match(mode,/\|\|endless\(\)\|\|infinite\?\.source/); // the overseas grid outside 往下刷 (B 站's own endless grid)
 assert.match(mode,/return settings\.homeInfinite\?'feed':swapMode\(\)\?'batch':'';/);
 assert.match(save,/const mode=view\?'':backMode\(\);/); assert.match(save,/if\(!mode&&!height\)\{sessionStorage\.removeItem\(BATCH_BACK\);return;\}/);
 assert.match(save,/JSON\.stringify\(\{at:Date\.now\(\),path:location\.pathname,mode,y,h,lead,cards:/);
 assert.match(restore,/if\(mode&&mode===recordMode\(b\)\)/);
 // 无限下滑: batch 1 comes back before the feed mounts, so the restored batches are deduplicated against the screen the
 // reader saw (nativeLinks reads only our cards under data-btr-own), and the feed lands the reader by its own record.
 assert.match(en,/grid\.setAttribute\('data-btr-grid',''\);restoreBatch\(grid\);ensureBar\(\);/);
 assert.match(en,/nativeLinks:\(\)=>grid\?\[\.\.\.grid\.querySelectorAll\(ownGrid\(\)\?':scope > \[data-btr-flow-owned\] a\[href\*="\/video\/BV"\]'/);
 assert.match(inf,/function restoreCards\(g, list, drawn\) \{\n      if \(source \|\| !g\?\.isConnected\) return \[\];/);
 assert.match(en,/let revealed=!\('onpagereveal' in window\)\|\|performance\.getEntriesByType\('paint'\)\.length>0;\n  addEventListener\('pagereveal',\(\)=>\{revealed=true;\},\{once:true\}\);\n  function afterReveal\(fn\)\{if\(revealed\)fn\(\);else requestAnimationFrame\(fn\);\}/);
 assert.match(inf,/const restored = \(\) => \{ if \(revealed\) unmark\(\); else requestAnimationFrame\(unmark\); \};/);
 // The press lets a playing hover preview go, so the cover the reader sees is the one that flies.
 assert.match(css,/\.bili-video-card\[data-btr-pressing\] :is\(\.v-inline-player,\.btr-inline\)\{opacity:0!important;/);
 // The ⋮ menu is T3 glass from the shared tokens (28px, the largest blur allowed), with no masked rim of its own.
 assert.match(css,/\.btr-menu\{[^}]*backdrop-filter:var\(--sl-g-filter-3\);[^}]*box-shadow:var\(--sl-g-edge\),var\(--sl-g-shadow-3\)!important/);
 assert.doesNotMatch(css,/\.btr-menu::before|\.btr-menu::after|blur\((?:[3-9]\d|\d{3,})px\)/);
 // …with an edge in forced colours (the token is a 1px CanvasText border there, nothing elsewhere).
 assert.match(css,/\.btr-menu\{[^}]*border:var\(--sl-g-border\)!important/);
 // The skeleton sheen runs on the compositor: a transform on its own layer, never background-position.
 assert.match(css,/@keyframes sl-sweep\{to\{transform:translateX\(100%\)\}\}/); assert.doesNotMatch(css,/background-position:/);
 // The capsule's 「第 N 批 ↑」 (ui-kit.js) scrolls through the published feed object.
 assert.match(en,/jump:n=>\{if\(active\(\)\)infinite\?\.jump\?\.\(/); assert.match(inf,/document\.dispatchEvent\(new CustomEvent\('btr-feed-batch', \{detail: \{mode: 'infinite', n: shown, total/);
});

test('the popup\'s playback numbers come from telemetry-relay.js: the homepage script relays nothing and keeps no page listener for it',()=>{
 const en=fs.readFileSync(path.join(__dirname,'../src/home-enhancer.js'),'utf8');
 assert.doesNotMatch(en,/__BTR_FLOW_V1__|__BILI_RANGE_ACCELERATOR_V1__|addEventListener\('message'/);
 assert.match(en,/if\(m\?\.type==='flow-get-state'\)\{reply\(\{telemetry:null,stats:null,historyCount:/);
 const relay=fs.readFileSync(path.join(__dirname,'../src/telemetry-relay.js'),'utf8');
 assert.match(relay,/__BTR_FLOW_V1__/); assert.match(relay,/flow-get-state/);
});

test('after the first paint (round-1 real-page audit): the lead keeps its video, the loader takes no cell, a restored screen keeps every card, nothing floats',()=>{
 const sh=fs.readFileSync(path.join(__dirname,'../src/slate-home.js'),'utf8');
 const en=fs.readFileSync(path.join(__dirname,'../src/home-enhancer.js'),'utf8');
 const inf=fs.readFileSync(path.join(__dirname,'../src/home-infinite.js'),'utf8');
 const css=fs.readFileSync(path.join(__dirname,'../src/slate-home.css'),'utf8');
 // JR-2: the lead is kept by its video while that video is in the grid and still fits; a new batch picks afresh.
 assert.match(sh,/const kept = leads\.get\(grid\), at = kept \? items\.findIndex\(\(n, i\) => !list\[i\]\.skip && bvOf\(n\) === kept\) : -1;/);
 assert.match(sh,/if \(at >= 0 && \(FLOW \|\| at === first\) && fits\(grid, eligible\)\) pick =/);
 assert.match(sh,/Object\.freeze\(\{lead, pick: choose, mark: grid => lead\(grid\), hold,/);
 assert.match(en,/const slateLead=fresh=>\{try\{const sh=globalThis\.__BTR_SLATE_HOME__;if\(fresh===true\)sh\?\.hold\?\.\(grid,''\);/);
 assert.equal((en.match(/slateLead\(true\)/g)||[]).length,2); // the warm swap and B 站's own batch after ours
 // JR-9: B 站's loader skeletons and load-more anchor are no cells and are never drawn; the cut runs in the task the
 // cards land in (a microtask), not 180 ms later.
 assert.match(sh,/\.load-more-anchor,\.bili-video-card:not\(\.feed-card\):has\(>\.bili-video-card__skeleton\)/);
 assert.match(sh,/gridObserver = new MutationObserver\(records => \{ if \(cardsMoved\(records\)\) now\(grid, records\); \}\);/);
 assert.match(sh,/queueMicrotask\(\(\) => \{ queued\.delete\(grid\); lead\(grid, pending\.changed\); \}\)/);
 assert.match(css,/:is\(:is\(\.recommended-container_floor-aside,\.recommended-container\)>\.container>\.load-more-anchor,:is\(\.recommended-container_floor-aside,\.recommended-container,\.recommended-container_overseas\)>\.container>\.bili-video-card:not\(\.feed-card\):has\(>\.bili-video-card__skeleton\)\)\{display:none!important\}/);
 // JR-1: under a batch of ours B 站's hidden cards never cost the reader a card, and the restored screen keeps a
 // window's height so B 站's first-load filler stops; the reader's lead comes back by its video.
 assert.match(inf,/if \(!box \|\| !isLite\(\) \|\| !g\?\.isConnected \|\| g\.hasAttribute\('data-btr-own'\)\) return 0;/);
 assert.match(en,/if\(mode==='batch'\)\{g\.setAttribute\('data-btr-own','back'\);/);
 assert.match(en,/\[data-btr-grid\]\[data-btr-own=back\]\{min-height:100vh\}/);
 assert.match(en,/JSON\.stringify\(\{at:Date\.now\(\),path:location\.pathname,mode,y,h,lead,cards:/);
 assert.match(en,/globalThis\.__BTR_SLATE_HOME__\?\.hold\?\.\(g,typeof b\.lead==='string'\?b\.lead:''\)/);
 // D1-3, JR-10, D1-7, F11, JR-14: nothing floats but the capsule, from document_start (no data-btr-home-ui gate). The
 // side 换一换 only goes unseen (findRefresh presses it by its box).
 assert.match(css,/html\[data-btr-slate~=home\]\[data-btr-home-clean\]:not\(\[data-btr-home-fallback\]\) :is\(\.palette-button-outer,\.palette-button-wrap\)\{display:none!important\}/);
 assert.match(css,/:is\(\.feed-roll-btn,\.flexible-roll-btn\)\{visibility:hidden!important\}/);
 assert.doesNotMatch(css,/\.palette-button-wrap (?:>|:is|\.)/);
 // D1-16: B 站's own ⋮ popover is the same T3 popover with left-aligned 36px rows.
 assert.match(css,/\.bili-video-card__info--popover\{[^}]*backdrop-filter:var\(--sl-g-filter-3\);[^}]*box-shadow:var\(--sl-g-edge\),var\(--sl-g-shadow-3\)!important/);
 assert.match(css,/\.bili-video-card__info--no-interest-panel--item\{display:flex!important;align-items:center!important;justify-content:flex-start!important;min-height:36px;/);
 // F10: a saved batch has no caption row under 场记; the masthead's time line names it.
 assert.match(en,/if\(!slateOn\(\)\)\{const head=el\('header','history-head'\);/);
 assert.match(en,/document\.createTextNode\(saved\?' 的快照':' 更新'\)/);
});

test('the overseas homepage (/zh-Hans): B 站\'s own loader keeps its anchor, and 往下刷 brings the first screen back on Back',()=>{
 const en=fs.readFileSync(path.join(__dirname,'../src/home-enhancer.js'),'utf8');
 const css=fs.readFileSync(path.join(__dirname,'../src/slate-home.css'),'utf8');
 // B 站's scroll loader reads the load-more anchor's box and does nothing while it is all zeros: outside 往下刷 the
 // overseas grid's anchor is never marked empty, and under 场记 it stays measurable and near the next row.
 assert.match(en,/const anchor=!infiniteMode\(\)&&!!g\.closest\('\.recommended-container_overseas'\);/);
 assert.match(en,/const empty=last>=0&&i>last&&!\(anchor&&n\.matches\('\.load-more-anchor'\)\);/);
 assert.match(css,/\.recommended-container_overseas>\.container>\.load-more-anchor\{grid-column:1\/-1!important;height:1px!important;overflow:hidden!important;visibility:hidden!important;pointer-events:none;transform:translateY\(-320px\)\}/);
 assert.doesNotMatch(css,/\.recommended-container_overseas\)>\.container>:is\(\.load-more-anchor/);
 // 往下刷 parks that loader (html[data-btr-infinite]), so the overseas first screen is kept like the mainland one;
 // only 换一批 there (B 站's own endless grid) keeps the height alone.
 assert.match(en,/html\[data-btr-infinite\] \.load-more-anchor\{display:none!important\}/);
 assert.match(en,/if\(!active\(\)\|\|!slateOn\(\)\|\|!grid\?\.isConnected\|\|endless\(\)\|\|infinite\?\.source\|\|!infinite\?\.restoreCards\)return '';/);
 assert.match(en,/const endless=\(\)=>!infiniteMode\(\)&&!!grid\?\.closest\('\.recommended-container_overseas'\);/);
 // D1-8: one word for the mode everywhere the reader sees it.
 assert.match(en,/el\('b',null,'往下刷'\)/); assert.match(en,/opt\('infinite','往下刷',/);
 assert.match(en,/'切换首页模式（换一批 \/ 往下刷）'/);
});

test('one theme on the homepage (T1), the back/forward cache hit (B1) and a prerendered homepage (C3)',()=>{
 const src=n=>fs.readFileSync(path.join(__dirname,'../src',n),'utf8'),en=src('home-enhancer.js'),inf=src('home-infinite.js'),css=src('slate-home.css');
 // T1: the homepage keeps no theme logic of its own. ui-kit's resolver answers once at boot and on every change; the
 // OLED flag, the classic toolbar colours and the feed's placeholders all follow that one answer.
 assert.doesNotMatch(en,/prefers-color-scheme|detectDark|themeObserver|isDark\(/);
 assert.match(en,/ui\?\.onTheme\?\.\(d=>\{lastDark=!!d;theme\(\);\}\);/);
 assert.match(en,/const dark=lastDark; toggle\('data-btr-oled',oledWanted\(\)&&dark\);\n\s*if\(!document\.body\)return;/);
 // 纯黑 from the first frame: the setting is mirrored (never the attribute, which also needs dark) and joined with
 // ui-kit's first answer in the document_start task; until the settings are read the mirror stands in for them.
 assert.match(en,/mirroredOled = f\.oled === true;\n\s*if \(mirroredOled && ui\?\.isDark\?\.\(\)\) root\(\)\?\.setAttribute\('data-btr-oled', ''\);/);
 assert.match(en,/const oledWanted = \(\) => ready \? active\(\) && settings\.homeTheme === 'oled' : mirroredOled;/);
 assert.match(en,/f\.oled = oledWanted\(\);/);
 assert.doesNotMatch(en,/oled:'data-btr-oled'/);
 // Before the settings answer, a DOMContentLoaded stop (not active yet) must not take the mirrored 纯黑 away again.
 assert.match(en,/if\(ready\)toggle\('data-btr-oled',false\);/);
 // A card's numbers come with its cover: B 站's mask transitions `all .2s linear .2s`, visibility included, which drew
 // every first frame (and a Back's restored screen) with bare covers for ~0.2 s. Only its opacity fade is kept.
 assert.match(css,/\.bili-video-card__mask\{background:none!important;border-radius:inherit;transition-property:opacity!important\}/);
 assert.doesNotMatch(inf,/prefers-color-scheme|isDark\(|onTheme/);
 // The Back records carry cards, scroll and lead only: never a colour or a theme.
 for(const rec of [en.match(/JSON\.stringify\(\{at:Date\.now\(\),path:location\.pathname,mode,y,h,lead,cards:[^;]*;/)[0],inf.match(/JSON\.stringify\(\{at: Date\.now\(\), path: location\.pathname, y, off:[^;]*;/)[0]])assert.doesNotMatch(rec,/dark|theme|color|colour/i);
 // B1: into the cache the hovered card hears the pointer leave; back from it every hover effect waits for a real move.
 assert.match(en,/if\(e\.persisted\)letGoHover\(\);/);
 assert.match(en,/window\.addEventListener\('pageshow',e=>\{\s*if\(!e\.persisted\)return;\s*holdHover\(\);releaseScroll\(\);/);
 // A cached page reuses the same grid and toolbar. A missing or detached mount still calls syncRoute.
 assert.match(en,/if\(!active\(\)\|\|!grid\?\.isConnected\|\|!bar\?\.isConnected\|\|grid\.parentNode!==bar\.parentNode\)syncRoute\(\);/);
 assert.match(en,/HOLD_ENDS=\['pointermove','pointerdown','keydown','wheel','touchstart'\]/);
 assert.match(en,/if\(e\.type==='pointermove'&&!e\.movementX&&!e\.movementY\)return;/);
 // A preview that starts itself again while held is paused at once (a capturing 'play' listener), so it fetches nothing.
 assert.match(en,/const still=e=>\{if\(e\.target\?\.closest\?\.\('\.v-inline-player,\.btr-inline'\)\)try\{e\.target\.pause\(\);\}catch\(_\)\{\}\};/);
 assert.match(en,/document\.addEventListener\('play',still,true\);/);
 // Chrome's own enter events at the pointer's last place (no movement) never reach a card while held; the real move
 // that ends the hold inside a card is replayed to it as an enter, so its preview starts as for any hover.
 assert.match(en,/const BOUNDARY=\['pointerover','pointerenter','mouseover','mouseenter'\];/);
 assert.match(en,/const stale=e=>\{if\(e\.isTrusted&&e\.target\?\.closest\?\.\(HOVER_CARD\)\)e\.stopImmediatePropagation\(\);\};/);
 assert.match(en,/for\(const t of BOUNDARY\)addEventListener\(t,stale,true\);/); assert.match(en,/for\(const t of BOUNDARY\)removeEventListener\(t,stale,true\);/);
 assert.match(en,/if\(e\.type==='pointermove'\)enterAt\(e\);/);
 assert.match(en,/html\[data-btr-hover-hold\] :is\(\.v-inline-player,\.btr-inline,\.btr-shot\)\{visibility:hidden!important\}/);
 assert.match(inf,/document\.documentElement\.hasAttribute\('data-btr-hover-hold'\)\) return;/);
 for(const l of css.split('\n').filter(l=>/\.bili-video-card:hover/.test(l)))assert.match(l,/:not\(\[data-btr-hover-hold\]\)|\.bili-video-card:not\(\[data-btr-hover-hold\] \*\):hover/);
 // C3: a prerendered homepage asks B 站 for nothing and writes no history, visit or sweep until it is shown.
 assert.match(inf,/if \(document\.prerendering\) await new Promise\(r => life \? life\.whenActive\(r\)/);
 assert.match(en,/if\(document\.prerendering\)\{if\(!shownWait\)\{shownWait=true;afterShown\(\(\)=>\{shownWait=false;scheduleSave\(\);\}\);\}return;\}/);
 assert.match(en,/afterShown\(\(\)=>idle\(\(\)=>\{if\(logged\)return;/);
 assert.match(en,/afterShown\(\(\)=>sweep\(data\)/);
});

test('a Back the browser did not keep: the restored screen is drawn before hydration, scrolled on the first frame (BK 2-3)',()=>{
 const en=fs.readFileSync(path.join(__dirname,'../src/home-enhancer.js'),'utf8'),inf=fs.readFileSync(path.join(__dirname,'../src/home-infinite.js'),'utf8'),css=fs.readFileSync(path.join(__dirname,'../src/slate-home.css'),'utf8');
 // The saved cards are built by the feed's own builder and drawn on <html> over the server-rendered grid's box, which is
 // found by CSS anchor positioning (no layout is read), never inside Vue's tree.
 assert.match(inf,/function built\(list\)[\s\S]*?make\(cards\)/);
 assert.match(inf,/const nativeReady = \(\) => \{ nativeHints\(\); return !!hints; \};/);
 assert.match(en,/anchor-name:--btr-back\}/);
 assert.match(en,/#btr-flow-feed\[data-btr-stage\]\{position:absolute!important;position-anchor:--btr-back;top:anchor\(top\);left:anchor\(left\);width:anchor-size\(width\)/);
 const stage=en.slice(en.indexOf('function stageMode(g)'),en.indexOf('function restoreBatch(g)'));
 assert.match(stage,/if\(stage\|\|!batchBack\|\|hydrated\(\)/); // never after hydration: nothing is inserted next to Vue's tree
 assert.match(stage,/root\(\)\.append\(wrap\)/); assert.doesNotMatch(stage,/g\.append|g\.before|g\.after|grid\.append/);
 assert.match(stage,/infinite\.nativeReady\(\)/); // B 站's own markup (Vue scope attributes, icons) is copied only once it is in the page
 assert.match(stage,/sh\?\.hold\?\.\(list,[^)]*\);sh\?\.lead\?\.\(list\)/); // the lead the reader saw, by the code the mounted grid uses
 assert.match(stage,/m==='batch'&&!infiniteOn[^;]*!g\.closest\('\.recommended-container_overseas'\)/); assert.match(stage,/ready\?!active\(\):\(!rootHas\('data-btr-home-clean'\)/); // no wait for chrome.storage // the modes restoreBatch restores
 // Hand-over: restoreCards takes the stage's nodes when they are the same videos, the stage goes in the same task.
 assert.match(en,/infinite\.restoreCards\(g,b\.cards,stage\?\.nodes\)/);
 assert.match(inf,/drawn\.every\(\(x, i\) => x\.__btrCard\?\.bvid === cards\[i\]\.bvid\) \? drawn : make\(cards\)/);
 const restore=en.slice(en.indexOf('function restoreBatch(g)'),en.indexOf('/* On a Back the homepage hydrates fast'));
 assert.match(restore,/\n    dropStage\(\);/);
 assert.match(en,/if\(batchBack&&!stage&&sh\)stageBack\(g\);\n      markEarly\(g,whole\);/); // in the frame the grid is first seen, before it is painted
 // The page keeps the height it was left at until the restore is over, so the scroll lands before the first frame.
 assert.match(en,/\bh,lead,cards:/); assert.match(en,/scrollHeight/);
 assert.match(en,/frame=requestAnimationFrame\(look\);\}/);
 assert.match(en,/function releaseHeight\(\)\{root\(\)\?\.style\.removeProperty\('min-height'\);root\(\)\?\.style\.removeProperty\('--btr-restore-h'\);\}/);
 // The height is also kept while 无限下滑's batches are still to be put back (the feed token), up to 6 s.
 assert.match(en,/const release=\(\)=>\{if\(feedPending\(\)&&performance\.now\(\)-t0<6000\)\{setTimeout\(release,150\);return;\}backScroll\?\.end\(\);releaseHeight\(\);releaseScroll\(\);\};\n\s*setTimeout\(release,kept\?1000:3000\)/);
 // BK-1: a deep Back (无限下滑) draws the batches around the reader too, and the feed takes those very sections over.
 assert.match(en,/m==='feed'&&infinite\.stageSections/);
 assert.match(en,/dropDeep\?\.\(\)/);
 assert.match(inf,/function stageSections\(\)/); assert.match(inf,/hs: keep\.map\(r => Math\.round\(r\.sec\.getBoundingClientRect\(\)\.height\)\), rel:/);
 assert.match(inf,/const d = deepDrawn\?\.get\(n\);\n\s*append\(cards, d && d\.bvids\.length === cards\.length/);
 assert.match(inf,/const sec = drawn\?\.sec \|\| el\('section', 'btr-batch'\)/);
 assert.match(en,/html\[data-btr-feed-restore\]\[data-btr-home-clean\] :is\(\$\{SSR_GRID\}\)\{anchor-name:--btr-back\}/);
 // Leaving: the browser's own partial scroll restore is switched off ('manual') and given back after the restore.
 assert.match(en,/function holdScroll\(y\)\{try\{if\(y>0&&history\.scrollRestoration==='auto'\)\{history\.scrollRestoration='manual'/);
 assert.match(en,/history\.scrollRestoration='auto'/);
 // The cards keep rel=noopener (opener-guard: a tab B 站 opens must not share the homepage's browsing context group).
 assert.match(inf,/link\.target = '_blank'; link\.rel = 'noopener'/);
 assert.doesNotMatch(css,/btr-back-stage/);
});
