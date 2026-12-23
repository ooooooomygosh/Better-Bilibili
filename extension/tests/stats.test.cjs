'use strict';
// 观看周报: pure stats core + the service worker as the single writer (chrome.* mocked like sw-lock.test.cjs).
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const st=require('../src/stats-core.js');
const SRC=path.join(__dirname,'../src');
const at=(y,m,d,h=20,mi=0)=>new Date(y,m-1,d,h,mi).getTime();
function play(raw,now,seconds,id='BV1aa411c7mD',up){let s=raw;for(let i=0;i<seconds;i+=5)s=st.tick(s,now+i*1000,5,id,up);return s;}

test('defaults: on, with the weekly notice; only an explicit false turns them off',()=>{
 assert.deepEqual(st.settings({}),{statsEnabled:true,statsWeeklyNotice:true});
 assert.deepEqual(st.settings({statsEnabled:false,statsWeeklyNotice:0}),{statsEnabled:false,statsWeeklyNotice:true});
});

test('day keys are local calendar dates; weeks start on Monday 00:00 local',()=>{
 assert.equal(st.dayKey(at(2026,10,16,23,59)),'2026-10-16');
 assert.equal(st.dayKey(at(2026,10,17,0,0)),'2026-10-17');
 assert.equal(st.weekKey(at(2026,10,12,0,0)),'2026-10-12'); // Monday midnight belongs to the new week
 assert.equal(st.weekKey(at(2026,10,11,23,59)),'2026-10-05'); // Sunday night to the old one
 assert.equal(st.weekKey(at(2026,10,18,12)),'2026-10-12');
 assert.equal(st.weekKey('2026-10-14'),'2026-10-12');
 // Across month / year ends and the DST change dates of many zones: pure date arithmetic, never 24 h steps.
 assert.equal(st.weekKey('2027-01-01'),'2026-12-28');
 assert.equal(st.addDays('2026-03-28',2),'2026-03-30');
 assert.equal(st.addDays('2026-10-24',2),'2026-10-26');
 assert.equal(st.addDays('2026-11-01',-7),'2026-10-25');
 assert.deepEqual(st.weekDays('2026-10-26'),['2026-10-26','2026-10-27','2026-10-28','2026-10-29','2026-10-30','2026-10-31','2026-11-01']);
 assert.equal(st.range('2026-12-28'),'12月28日 – 1月3日');
});

test('ticks add seconds to the day and hour; a video counts once per day after 10 s',()=>{
 const t=at(2026,10,14,21,10);
 let s=play(null,t,5);assert.equal(s.days['2026-10-14'].n,0);
 s=play(s,t+5000,5);assert.equal(s.days['2026-10-14'].n,1);
 s=play(s,t+10000,60);assert.equal(s.days['2026-10-14'].n,1,'same video, same day');
 const d=s.days['2026-10-14'];assert.equal(d.s,70);assert.equal(d.h[21],70);assert.equal(d.h.reduce((a,b)=>a+b),70);
 s=play(s,at(2026,10,15,9),10);assert.equal(s.days['2026-10-15'].n,1,'counted again the next day');
 assert.equal(s.days['2026-10-14'].ids,undefined,'per-video lists are kept for today only');
 assert.equal(st.tick(s,t,9999).days['2026-10-14'].s,100,'a tick is capped at 30 s');
 assert.equal(st.tick(s,t,-5).days['2026-10-14'].s,70);
});

test('uploaders: seconds per mid, latest name wins, junk ignored, capped per day',()=>{
 const t=at(2026,10,14);
 let s=play(null,t,20,'BV1',{mid:'123',name:'  旧名字 '});s=play(s,t+20000,10,'BV1',{mid:'123',name:'新名字'});
 assert.deepEqual(s.days['2026-10-14'].up,{123:['新名字',30]});
 s=st.tick(s,t,5,'BV2',{mid:'abc',name:''});s=st.tick(s,t,5,'BV2',null);assert.equal(Object.keys(s.days['2026-10-14'].up).length,1);
 for(let i=0;i<st.MAX_UPS+10;i++)s=st.tick(s,t+i,5,'BVx'+i,{mid:String(1000+i),name:'UP'+i});
 const ups=s.days['2026-10-14'].up;assert.equal(Object.keys(ups).length,st.MAX_UPS);assert.equal(ups[123][1],30,'the big one stays');
});

test('five years are kept, nothing from the future, corrupt data is ignored',()=>{
 const now=at(2026,10,16);
 assert.equal(st.oldestDay(now),'2021-10-11','the Monday of that week');
 const raw={days:{'2021-10-10':{s:100},'2021-10-11':{s:200,h:'x',up:{'1':['a','NaN']}},'2026-10-17':{s:5},'bad':{s:1},'2026-10-16':{s:'9e9',n:-3}},brake:7,noticed:'nope'};
 const s=st.normalize(raw,now);
 assert.deepEqual(Object.keys(s.days),['2021-10-11','2026-10-16']);
 assert.equal(s.days['2021-10-11'].h.length,24);assert.equal(s.days['2021-10-11'].up['1'][1],0);
 assert.equal(s.days['2026-10-16'].s,86400);assert.equal(s.days['2026-10-16'].n,0);
 assert.equal(s.brake,'');assert.equal(s.noticed,'');
 assert.equal(st.normalize('garbage',now).days&&Object.keys(st.normalize('garbage',now).days).length,0);
});

test('brakes count once per distinct limit / break, however many tabs report it',()=>{
 const t=at(2026,10,14),block={kind:'window',resetAt:t+3600000};
 const tag=st.brakeTag(block);assert.equal(tag,`window:${t+3600000}`);assert.equal(st.brakeTag(null),'');
 let s=st.brake(null,t,tag);s=st.brake(s,t+1000,tag);s=st.brake(s,t+2000,st.brakeTag({kind:'break',until:t+300000}));
 assert.equal(s.days['2026-10-14'].b,2);
});

test('week summary: totals, longest day, peak hour, top 5 UP, same-span cut',()=>{
 let s=null;
 s=play(s,at(2026,10,12,21),600,'BV1',{mid:'1',name:'甲'});
 s=play(s,at(2026,10,14,22),1800,'BV2',{mid:'2',name:'乙'});
 s=play(s,at(2026,10,15,12),300,'BV3',{mid:'1',name:'甲'});
 for(let i=0;i<6;i++)s=play(s,at(2026,10,16,20,i),30,'BVu'+i,{mid:String(10+i),name:'丙'+i});
 const w=st.week(st.normalize(s,at(2026,10,16,23)),'2026-10-12');
 assert.equal(w.seconds,600+1800+300+180);assert.equal(w.videos,3+6);
 assert.deepEqual(w.longest,{key:'2026-10-14',seconds:1800});assert.equal(w.peakHour,22);
 assert.deepEqual(w.ups.slice(0,2).map(u=>[u.name,u.seconds]),[['乙',1800],['甲',900]]);assert.equal(w.ups.length,5);
 assert.equal(w.days.length,7);assert.equal(w.activeDays,4);
 const cut=st.week(s,'2026-10-12',1);assert.equal(cut.seconds,600);assert.equal(cut.days[2].seconds,1800,'bars still show every day');
 assert.equal(st.week(null,'2026-10-12').seconds,0);assert.equal(st.week(null,'2026-10-12').peakHour,-1);
});

test('comparisons say how much more or less, in plain words',()=>{
 const W=s=>({seconds:s});
 const down=st.compare(W(24000),W(33000));assert.equal(down.pct,-27);assert.equal(down.mood,'down');assert.equal(down.text,'比上周少看 2 小时 30 分');
 assert.deepEqual([st.compare(W(10200),W(10000)).mood,st.compare(W(10200),W(10000)).text],['flat','和上周差不多']);
 assert.equal(st.compare(W(13800),W(10000),'上个月').text,'比上个月多看 1 小时 3 分');
 assert.equal(st.compare(W(30000),W(10000),'去年').text,'是去年的 3 倍');
 assert.equal(st.compare(W(500),W(0)).mood,'first');assert.equal(st.compare(W(0),W(0)).mood,'none');
 assert.equal(st.fmt(24000),'6 小时 40 分');assert.equal(st.fmt(7200),'2 小时');assert.equal(st.fmt(2280),'38 分钟');assert.equal(st.fmt(30),'不到 1 分钟');assert.equal(st.fmt(0),'0 分钟');
});

test('periods: keys, steps and names across month and year ends',()=>{
 assert.deepEqual(st.KINDS.map(k=>st.periodKey(k,'2026-12-23')),['2026-12-23','2026-12-21','2026-12-01','2026-01-01']);
 assert.equal(st.stepPeriod('month','2026-12-01',1),'2027-01-01');assert.equal(st.stepPeriod('month','2026-01-01',-1),'2025-12-01');
 assert.equal(st.stepPeriod('year','2026-01-01',-1),'2025-01-01');assert.equal(st.stepPeriod('week','2026-12-28',1),'2027-01-04');assert.equal(st.stepPeriod('day','bad',1),null);
 assert.equal(st.periodDays('month','2028-02-01').length,29);assert.equal(st.periodDays('year','2026-01-01').length,365);
 assert.deepEqual(st.KINDS.map(k=>st.periodName(k,st.periodKey(k,'2026-12-23'))),['2026年12月23日 周三','12月21日 – 12月27日','2026年12月','2026年']);
});

test('a period in progress is compared without today, over the same days, and only with a period recorded from its start',()=>{
 const day=s=>({s,n:1}),days={'2026-10-05':day(3600),'2026-10-06':day(3600),'2026-10-07':day(3600),'2026-10-11':day(9000),'2026-10-12':day(7200),'2026-10-13':day(3600),'2026-10-14':day(60)};
 const p=st.period({days},'week','2026-10-12',at(2026,10,14));
 assert.equal(p.current,true);assert.equal(p.seconds,7200+3600+60);assert.equal(p.elapsed,3);
 assert.equal(p.base,7200,'Monday and Tuesday of last week');assert.equal(p.cmp.text,'截至昨天，比上周同期多看 1 小时');
 assert.equal(st.period({days},'week','2026-10-05',at(2026,10,14)).cmp.text,'','the first week has nothing fair to compare with');
 assert.equal(st.period({days},'week','2026-10-12',at(2026,10,12)).cmp.text,'','Monday: no full day yet');
 const later={days:{...days,'2026-10-19':day(3600)}};
 assert.equal(st.period(later,'week','2026-10-12',at(2026,10,20)).cmp.text,`比上周少看 ${st.fmt(3600*3+9000-7200-3600-60)}`);
});

test('bars: hours, days or months, with the previous period beside them for a week and a year',()=>{
 const now=at(2026,10,14,21),raw={days:{'2025-03-02':{s:500},'2026-03-02':{s:100},'2026-03-09':{s:50},'2026-10-05':{s:30},'2026-10-14':{s:70,h:Object.assign(Array(24).fill(0),{21:70})}}};
 const B=(k,key)=>st.bars(raw,st.period(raw,k,key,now),now);
 assert.equal(B('day','2026-10-14').length,24);assert.equal(B('day','2026-10-14')[21].seconds,70);assert.equal(B('day','2026-10-14')[21].now,true);assert.equal(B('day','2026-10-14')[22].later,true);
 const w=B('week','2026-10-12');assert.equal(w.length,7);assert.equal(w[0].before,30);assert.equal(w[2].now,true);assert.equal(w[3].later,true);
 const m=B('month','2026-10-01');assert.equal(m.length,31);assert.ok(m.every(b=>b.before===0));
 const y=B('year','2026-01-01');assert.equal(y.length,12);assert.equal(y[2].seconds,150);assert.equal(y[2].before,500);assert.equal(y[2].open,'month');assert.equal(y[2].key,'2026-03-01');
});

test('the calendar: whole weeks, cells outside the span empty, month labels, shades from this viewer\'s own days',()=>{
 const days={};for(let i=0;i<40;i++)days[st.addDays('2026-01-05',i)]={s:(i+1)*300,n:1};
 const limits=st.shades({days});assert.equal(limits.length,3);assert.ok(limits[0]<limits[1]&&limits[1]<limits[2]);
 assert.deepEqual(st.shades({days:{}}),[1800,3600,7200]);
 assert.deepEqual([0,30,60,limits[0],limits[1],limits[2]].map(s=>st.shade(s,limits)),[0,0,1,2,3,4]);
 const c=st.calendar({days},'2026-01-01','2026-12-31');
 assert.ok(c.weeks.length===53&&c.weeks.every(w=>w.length===7));
 assert.deepEqual(c.weeks[0].map(x=>x&&x.key),[null,null,null,'2026-01-01','2026-01-02','2026-01-03','2026-01-04']);
 assert.equal(c.weeks.at(-1).at(-1),null);assert.deepEqual(c.months.map(m=>m.label),Array.from({length:12},(_,i)=>`${i+1}月`));
 assert.equal(c.weeks[1][0].seconds,300);assert.equal(c.weeks[1][0].level,1);
});

test('days estimated from the history list: by day last opened, capped by progress, marked, and replaced by real playback',()=>{
 const now=at(2026,10,16),sec=(...a)=>at(...a)/1000,row=(view_at,progress,duration,extra={})=>({view_at,progress,duration,author_mid:12,author_name:'甲',history:{business:'archive'},...extra});
 const d=st.fromHistory([row(sec(2026,9,1,20),-1,600),row(sec(2026,9,1,21),120,900),row(sec(2026,9,2,9),5,900),row(sec(2026,10,16,9),-1,900),row(sec(2020,1,1),-1,900),row(sec(2026,9,3),-1,900,{history:{business:'article'}}),{},null],now);
 assert.deepEqual(Object.keys(d),['2026-09-01'],'too short, today, too old, articles and junk are left out');
 assert.equal(d['2026-09-01'].s,720);assert.equal(d['2026-09-01'].n,2);assert.equal(d['2026-09-01'].e,1);assert.equal(d['2026-09-01'].h[20],600);assert.deepEqual(d['2026-09-01'].up,{12:['甲',720]});
 const mixed=st.tick({days:{'2026-10-16':{s:5000,n:9,e:1}}},now,10,'BV1');assert.equal(mixed.days['2026-10-16'].s,10);assert.equal(mixed.days['2026-10-16'].e,undefined);
});

test('weekly notice: once per week, only with something to report',()=>{
 let s=play(null,at(2026,10,8,21),300);
 const a=st.notice(s,at(2026,10,12,9));assert.equal(a.show,true);assert.equal(a.seconds,300);assert.equal(a.week,'2026-10-05');
 assert.equal(st.notice(a.next,at(2026,10,13,9)).show,false,'already noticed this week');
 const b=st.notice(a.next,at(2026,10,19,9));assert.equal(b.show,false,'nothing watched last week');assert.equal(b.next.noticed,'2026-10-19');
});

const {boot:bootSW}=require('./sw-harness.cjs');
// Statistics as the report reads them: per-day keys (and a legacy blob, if one is still there) put together.
function boot(o){const made=[],sw=bootSW({slow:true,...o});sw.chrome.tabs.create=async x=>{made.push(x.url);};
 return Object.assign(sw,{made,stats:()=>st.assemble(sw.data.local,Date.now()),dayKeys:()=>Object.keys(sw.data.local).filter(k=>k.startsWith(st.DAY_PREFIX))});}

test('service worker: many tabs ticking at once lose nothing (single writer)',async()=>{
 const sw=boot(),tabs=[];
 for(let t=0;t<4;t++)for(let i=0;i<10;i++)tabs.push(sw.send({type:'focus-tick',seconds:5,id:'BVtab'+t,up:{mid:String(100+t),name:'UP'+t}},{id:'ext',tab:{id:t}}));
 await Promise.all(tabs);
 const d=Object.values(sw.stats().days)[0];
 assert.equal(d.s,200);assert.equal(d.n,4);assert.equal(Object.keys(d.up).length,4);assert.ok(Object.values(d.up).every(([,s])=>s===50));
 assert.equal(sw.data.local.focusUsage,undefined,'quota off: its usage is not metered');
 assert.equal(sw.data.local.watchStats,undefined,'no ten-week blob any more');assert.equal(sw.dayKeys().length,1,'one key for today');
});

test('service worker: quota on meters both; a limit counts one brake; statsEnabled off records nothing',async()=>{
 const sw=boot();
 await sw.send({type:'focus-set',changes:{focusEnabled:true,focusWindowMinutes:1,focusSessionMinutes:0}});
 for(let i=0;i<13;i++)await sw.send({type:'focus-tick',seconds:5,id:'BV1'});
 assert.equal(sw.data.local.focusUsage.window.seconds,65);
 const day=()=>Object.values(sw.stats().days)[0];
 assert.equal(day().s,65);assert.equal(day().b,1);
 await sw.send({type:'focus-check',id:'BV1'});await sw.send({type:'focus-check',id:'BV1'});assert.equal(day().b,1,'same limit, counted once');
 assert.equal(day().b,Object.values((await sw.restart().send({type:'focus-check',id:'BV1'}),sw.stats()).days)[0].b,'nor again by the next worker life');
 await sw.chrome.storage.sync.set({statsEnabled:false});await sw.settle();
 await sw.send({type:'focus-tick',seconds:5,id:'BV1'});assert.equal(day().s,65);
 assert.equal(sw.data.local.focusUsage.window.seconds,70,'the quota is unaffected by the stats switch');
});

test('service worker: weekly notice once, clear, and opening the report from a page',async()=>{
 const now=Date.now(),wk=st.weekKey(now),last=st.addDays(wk,-3);
 // A 2.8 install: one `watchStats` blob. The first request moves it to per-day keys.
 const sw=boot({data:{sync:{},local:{watchStats:{v:1,days:{[last]:{s:5400}}}}}});
 const a=await sw.send({type:'stats-notice'},{id:'ext',tab:{id:1}});
 assert.equal(a.show,true);assert.equal(a.seconds,5400);assert.equal(a.range,st.range(st.addDays(wk,-7)));
 assert.equal(sw.data.local.watchStats,undefined);assert.equal(sw.data.local[st.storageKey(last)].s,5400);assert.equal(sw.data.local[st.META_KEY].noticed,wk);
 const b=await sw.send({type:'stats-notice'},{id:'ext',tab:{id:2}});assert.equal(b.show,false,'a second tab stays quiet');
 assert.equal((await sw.restart().send({type:'stats-notice'})).show,false,'and so does the next worker life');
 const off=boot({data:{sync:{statsWeeklyNotice:false},local:{[st.storageKey(last)]:{s:5400}}}});assert.equal((await off.send({type:'stats-notice'})).show,false);
 assert.equal(off.data.local[st.META_KEY],undefined,'switched off: the week is not marked as noticed');
 assert.equal((await sw.send({type:'flow-open-report'})).ok,true);assert.deepEqual(sw.made,['ui/report.html']);
 assert.equal((await sw.send({type:'stats-clear'})).ok,true);
 assert.deepEqual(Object.keys(sw.data.local).filter(k=>/^watch/.test(k)),[],'every statistics key is gone');
 await sw.send({type:'focus-tick',seconds:5,id:'BV1'});assert.equal(Object.values(sw.stats().days)[0].s,5,'recording starts again from zero');
 assert.equal(await sw.send({type:'stats-clear'},{id:'other'}),undefined,'other extensions are ignored');
});

test('report page and stats core are wired into the extension',()=>{
 const root=path.join(__dirname,'..'),m=JSON.parse(fs.readFileSync(path.join(root,'manifest.json'),'utf8'));

 assert.match(fs.readFileSync(path.join(SRC,'service-worker.js'),'utf8'),/importScripts\("focus-core\.js", "lock-core\.js", "stats-core\.js"\)/);
 const html=fs.readFileSync(path.join(root,'ui/report.html'),'utf8');
 for(const s of ['../src/ui-kit.js','../src/stats-core.js','report.js','report.css'])assert.ok(html.includes(s),s);
 assert.match(fs.readFileSync(path.join(root,'ui/options.html'),'utf8'),/id="statsEnabled"[\s\S]*id="statsWeeklyNotice"[\s\S]*id="statsClear"/);
 assert.match(fs.readFileSync(path.join(root,'ui/popup.html'),'utf8'),/id="report"/);
});
