'use strict';
const {test}=require('node:test');const assert=require('node:assert/strict');const fs=require('node:fs');const path=require('node:path');const vm=require('node:vm');
const root=path.join(__dirname,'..');
function load(files=['range-core.js','flow-policy.js','cdn-resolver.js','idm-downloader.js'],extra={}){
 const ctx=vm.createContext({console,URL,Headers,Response,Request,AbortController,DOMException,Uint8Array,ArrayBuffer,performance,setTimeout,clearTimeout,WeakRef,location:{href:'https://www.bilibili.com/video/BV1fixture',origin:'https://www.bilibili.com'},...extra});
 for(const f of files)vm.runInContext(fs.readFileSync(path.join(root,'src',f),'utf8'),ctx,{filename:f});return ctx;
}
const c=load(),range=c.__BILI_RANGE_CORE__,policy=c.__BTR_FLOW_POLICY__,cdn=c.__BILI_CDN_RESOLVER_FACTORY__;
const home=require('../src/home-core.js');
function resolver(urls=['https://a.bilivideo.com/v.m4s']){
 const failures=[];return{failures,urls:()=>urls,ordered:()=>urls,rangeCandidates:()=>urls,startupCandidates:()=>urls,rescueCandidates:()=>urls,allows:()=>true,speed:()=>0,sample(){},success(){},failure(u,e,b){failures.push({u,e,b});}};
}
function requestRange(init){return range.parseRangeHeader(new Headers(init.headers).get('range'));}
function response(r,total=1024*1024,extra={}){return new Response(new Uint8Array(r.length).map((_,i)=>(r.start+i)%251),{status:206,headers:{'content-range':`bytes ${r.start}-${r.end}/${total}`,'content-length':String(r.length),...extra}});}
function makeDownload(ctx,fetch,settings={}){return ctx.__BILI_IDM_DOWNLOADER_FACTORY__.createDownloader({nativeFetch:fetch,getSettings:()=>({autoConcurrency:false,concurrency:8,smartPolicy:false,...settings})});}

test('strict closed byte ranges',()=>{assert.equal(range.parseRangeHeader('bytes=0-0').length,1);for(const s of ['bytes=-10','bytes=1-','bytes=9-2','bytes=1-2,4-5'])assert.equal(range.parseRangeHeader(s),null);});
test('content-range total must exceed end',()=>{assert.equal(range.parseContentRange('bytes 0-2/2'),null);assert.equal(range.parseContentRange('bytes 0-2/3').total,3);});
test('split range covers exactly once for many sizes',()=>{for(let n=1;n<900000;n+=17389){const a=range.splitRange(19,18+n,32);assert.equal(a[0].start,19);assert.equal(a.at(-1).end,18+n);assert.equal(a.reduce((s,p)=>s+p.length,0),n);for(let i=1;i<a.length;i++)assert.equal(a[i].start,a[i-1].end+1);}});
test('concat rejects overflow and truncation',()=>{assert.throws(()=>range.concatChunks([new Uint8Array(5)],4));assert.throws(()=>range.concatChunks([new Uint8Array(2)],4));});
test('CDN hostname boundary and HTTPS validation',()=>{assert.equal(range.isBilibiliMediaUrl('https://bilivideo.com.evil.test/a.m4s'),false);assert.equal(range.isBilibiliMediaUrl('http://a.bilivideo.com/a.m4s'),false);assert.equal(range.isBilibiliMediaUrl('https://a.bilivideo.com/a.m4s'),true);});
test('auto routes retain real original URL and explore both regions',()=>{const rep={baseUrl:'https://original.bilivideo.com/v.m4s?a=1',backupUrl:['https://upos-hz-mirrorakam.akamaized.net/v.m4s?a=1']};const urls=cdn.representationUrls(rep,'auto');assert(urls.includes(rep.baseUrl));assert(urls.includes(rep.backupUrl[0]));assert(urls.some(x=>x.includes('mirrorali.bilivideo')));assert(urls.some(x=>x.includes('mirroraliov.bilivideo')));});
test('custom routes stay within selected hosts',()=>{const urls=cdn.representationUrls({baseUrl:'https://a.bilivideo.com/v.m4s'},'custom',['upos-sz-mirrorali.bilivideo.com']);assert(urls.every(u=>new URL(u).host==='upos-sz-mirrorali.bilivideo.com'));});
test('429 is cooldown, not permanent ban',()=>{let bans=0;const r=cdn.createResolver({baseUrl:'https://a.bilivideo.com/v.m4s'},()=> 'auto',{allows:()=>true,record(){bans++;},success(){}});const u=r.urls()[0];r.failure(u,{status:429,retryAfterMs:12000});assert.equal(bans,0);assert(r.retryAfter(u)>11000);});
test('policy differentiates short videos and high bitrate',()=>{const a=policy.compute({}, {duration:90,bitrate:1000000}),b=policy.compute({}, {duration:500,height:2160,bitrate:15000000});assert.equal(a.cap,8);assert.equal(b.cap,32);assert(a.ahead<b.ahead);});
test('2x playback increases media-seconds buffer within cap',()=>{const a=policy.compute({}, {duration:600,rate:1,bitrate:2000000}),b=policy.compute({}, {duration:600,rate:2,bitrate:2000000});assert.equal(b.ahead,a.ahead*2);});
test('high bitrate buffer obeys estimated memory budget',()=>{const p=policy.compute({memoryBudgetMB:32},{bitrate:25000000,height:2160,duration:600});assert(p.ahead<=9);});
test('economy uses four threads and narrow prefetch window',()=>{const p=policy.compute({strategy:'economy'},{duration:600,height:2160});assert.equal(p.cap,4);assert.equal(p.window,1);assert.equal(p.ahead,12);});
test('hidden paused throttles, hidden playing does not',()=>{assert.equal(policy.compute({}, {hidden:true,paused:true}).cap,4);assert.equal(policy.compute({}, {hidden:true,paused:false}).cap,16);});
test('explicit automatic hard cap honored',()=>{assert.equal(policy.compute({maxAutoThreads:8},{height:2160}).cap,8);});
test('fast-start max buffer is bounded',()=>{assert.equal(policy.compute({strategy:'fast'},{}).startupMax,4);});
test('decode warning requires buffer, not just frame drops',()=>{assert.equal(policy.compute({}, {droppedRatio:.1,ahead:10}).decodeWarning,true);assert.equal(policy.compute({}, {droppedRatio:.1,ahead:0}).decodeWarning,false);});
test('adaptive policy can be disabled',()=>{assert.equal(range.normalizeSettings({smartPolicy:false}).bufferAheadSeconds,45);});
test('default CDN and settings are auto',()=>{assert.equal(range.normalizeSettings({}).mode,'auto');assert.equal(range.normalizeSettings({}).strategy,'auto');});
test('history strips query/tracking and rejects foreign video URLs',()=>{const a=home.card({url:'https://www.bilibili.com/video/BV1test?p=9&token=SECRET',title:'t'});assert.equal(a.url,'https://www.bilibili.com/video/BV1test');assert.equal(home.card({url:'javascript:alert(1)',title:'x'}),null);assert.equal(home.card({url:'https://evil.test/video/BV1test',title:'x'}),null);});
test('history rejects foreign cover and keeps titles as text',()=>{const a=home.card({url:'/video/BV1test',title:'<script>x</script>',image:'https://evil.test/x.jpg'});assert.equal(a.image,'');assert.equal(a.title,'<script>x</script>');});
function batch(n){return[1,2,3].map(i=>({url:`/video/BV${n}item${i}`,title:`视频${n}-${i}`}));}
test('history dedupes same batch',()=>{let h=home.append([],batch(1));h=home.append(h,batch(1));assert.equal(h.length,1);});
test('history bounded to 25 and 7 days',()=>{let h=[];for(let n=0;n<30;n++)h=home.append(h,batch(n));assert.equal(h.length,25);assert.equal(home.history(h,Date.now()+8*86400000).length,0);});
test('history dedupes duplicate cards',()=>{assert.equal(home.cards([batch(1)[0],batch(1)[0]]).length,1);});
test('manifest asks only for storage: no proxy (Chrome rejects it as optional), no broad host permissions',()=>{const m=JSON.parse(fs.readFileSync(path.join(root,'manifest.json')));assert.deepEqual(m.permissions,['storage','alarms','system.memory','scripting','activeTab']);assert.deepEqual(m.optional_permissions,['tabs']);assert(!m.host_permissions);});
test('all manifest and HTML local assets exist',()=>{const m=JSON.parse(fs.readFileSync(path.join(root,'manifest.json')));for(const e of m.content_scripts)for(const file of [...(e.js||[]),...(e.css||[])])assert(fs.existsSync(path.join(root,file)),file);for(const file of [m.background.service_worker,m.options_page,m.action.default_popup])assert(fs.existsSync(path.join(root,file)),file);});
test('valid concurrent download reassembles exact bytes',async()=>{const d=makeDownload(load(),async(_u,init)=>response(requestRange(init)));const r=await d.downloadRange({start:0,end:524287,length:524288},resolver());assert.equal(r.bytes.length,524288);for(let i=0;i<r.bytes.length;i+=109)assert.equal(r.bytes[i],i%251);assert(r.pieceCount>1);});
test('wire requests omit cookies and reject pre-aborted task',async()=>{let calls=0;const d=makeDownload(load(),async(_u,init)=>{calls++;assert.equal(init.credentials,'omit');return response(requestRange(init));});const controller=new AbortController();controller.abort();await assert.rejects(d.downloadRange({start:0,end:99,length:100},resolver(),{signal:controller.signal}));assert.equal(calls,0);});
test('bad ranges rejected before network',async()=>{let calls=0;const d=makeDownload(load(),()=>{calls++;});await assert.rejects(d.downloadRange({start:10,end:0,length:-9},resolver()));await assert.rejects(d.downloadRange({start:0,end:200000000,length:200000001},resolver()));assert.equal(calls,0);});
test('mismatched Content-Range is never delivered',async()=>{const r=resolver(),ctl=new AbortController();const d=makeDownload(load(),async()=>new Response(new Uint8Array(10),{status:206,headers:{'content-range':'bytes 1-10/100'}}));const timer=setTimeout(()=>ctl.abort(),80);try{await assert.rejects(d.downloadRange({start:0,end:9,length:10},r,{signal:ctl.signal}));assert(r.failures.some(x=>x.e.message.includes('Range 校验')));}finally{clearTimeout(timer);}});
test('resource total consistency checked before reading wrong body',async()=>{const r=resolver();let count=0,wrongReads=0;const d=makeDownload(load(),async(_u,init)=>{const range=requestRange(init);if(!count++)return response(range,1000);return{status:206,headers:new Headers({'content-range':`bytes ${range.start}-${range.end}/2000`}),get body(){wrongReads++;throw Error('must not read');}};});await d.downloadRange({start:0,end:99,length:100},r);const ctl=new AbortController(),timer=setTimeout(()=>ctl.abort(),80);try{await assert.rejects(d.downloadRange({start:100,end:199,length:100},r,{signal:ctl.signal}));assert.equal(wrongReads,0);assert(r.failures.some(x=>x.e.message.includes('文件总长度不一致')));}finally{clearTimeout(timer);}});
test('oversize streaming response is canceled rather than accumulated',async()=>{const r=resolver(),ctl=new AbortController();let canceled=0;const d=makeDownload(load(),async(_u,init)=>{const p=requestRange(init);return new Response(new ReadableStream({start(c){c.enqueue(new Uint8Array(p.length+5));},cancel(){canceled++;}}),{status:206,headers:{'content-range':`bytes ${p.start}-${p.end}/10000`}});});const timer=setTimeout(()=>ctl.abort(),100);try{await assert.rejects(d.downloadRange({start:0,end:99,length:100},r,{signal:ctl.signal}));assert(r.failures.some(x=>x.e.message.includes('超过请求范围')));assert(canceled>0);}finally{clearTimeout(timer);} });
test('progressive consumer failure cancels sibling tasks',async()=>{const r=resolver(),events=[];const d=makeDownload(load(),async(_u,init)=>{const p=requestRange(init);return new Promise((resolve,reject)=>{const timer=setTimeout(()=>resolve(response(p,1048576)),p.start===0?5:200);init.signal.addEventListener('abort',()=>{clearTimeout(timer);events.push('abort');reject(init.signal.reason);},{once:true});});});await assert.rejects(d.downloadRange({start:0,end:524287,length:524288},r,{onOrderedChunk(){throw Error('consumer failed');}}),/consumer failed/);await new Promise(r=>setTimeout(r,30));assert(events.length>=2);});
test('automatic concurrency respects economy cap inside downloader',()=>{const x=load();const d=x.__BILI_IDM_DOWNLOADER_FACTORY__.createDownloader({nativeFetch:()=>{},getSettings:()=>({autoConcurrency:true,strategy:'economy'})});assert.equal(d.getConcurrency(),4);});
test('manual thread setting is not overwritten by economy cap',()=>{const d=makeDownload(load(),()=>{}, {concurrency:16,smartPolicy:true,strategy:'economy',autoConcurrency:false});assert.equal(d.getConcurrency(),16);});

test('manual auto cap applies even without smart content policy',()=>{const x=load();const d=x.__BILI_IDM_DOWNLOADER_FACTORY__.createDownloader({nativeFetch:()=>{},getSettings:()=>({autoConcurrency:true,smartPolicy:false,maxAutoThreads:4})});assert.equal(d.getConcurrency(),4);});

test('short 4K videos retain bitrate headroom without a long ahead target',()=>{const p=policy.compute({}, {duration:60,height:2160,bitrate:15000000});assert.equal(p.cap,32);assert(p.ahead<=24);});
test('diagnostic postMessage failure cannot break playback observation',()=>{const x=load(undefined,{postMessage(){throw Error('fixture diagnostic channel failure');}});assert.doesNotThrow(()=>x.__BTR_FLOW_POLICY__.observe({duration:60,playbackRate:1,videoHeight:270,paused:false}, {bandwidth:1000000},{}));});
test('home ad helpers: badge text is exact, API ad items are recognised',()=>{const h=require('../src/home-core.js');
 for(const t of ['广告',' 广告 ','推广','AD'])assert(h.isAdBadge(t),t);for(const t of ['广告人','不是广告','推广曲','','12:34'])assert(!h.isAdBadge(t),t);
 assert(h.isAdItem({goto:'ad'})&&h.isAdItem({goto:'av',is_ad:true})&&h.isAdItem({goto:'av',business_info:{}})&&h.isAdItem({goto:'av',uri:'https://cm.bilibili.com/x'}));
 assert(!h.isAdItem({goto:'av',uri:'https://www.bilibili.com/video/BV1x'}));
 assert(h.AD_SELECTOR.includes('.bili-video-card__stats > .bili-video-card__stats--text'));});

/* ---------- hydration-signal.js: the mark is set inside Vue's own write, no timer polls the page ---------- */
function hydration({app = true, ssr = false, readyState = 'loading', late = false} = {}){
 const attrs=new Map(),observers=[],timers=[],listeners={};
 const el=(id)=>{const a=new Map(),e={id,isConnected:true,parentNode:null,hasAttribute:k=>a.has(k),setAttribute:(k,v)=>{a.set(k,String(v));fire(e);},removeAttribute:k=>{a.delete(k);fire(e);},_a:a};return e;};
 const body={id:'body'};let root=null;
 function fire(target){for(const o of observers)if(o.targets.some(t=>t.node===target&&t.opts.attributes))o.queue=true;}
 class MutationObserver{constructor(f){this.f=f;this.targets=[];this.queue=false;observers.push(this);}observe(node,opts){this.targets.push({node,opts});}disconnect(){this.targets=[];}}
 const flush=()=>{for(const o of [...observers])if(o.queue&&o.targets.length){o.queue=false;o.f([]);}};
 const doc={readyState,documentElement:{setAttribute:(k,v)=>attrs.set(k,v)},getElementById:id=>id==='app'&&root&&root.isConnected?root:null,querySelector:()=>root&&root.isConnected&&root.hasAttribute('data-server-rendered')?root:null,addEventListener:(t,f)=>{(listeners[t]||(listeners[t]=[])).push(f);}};
 const make=()=>{root=el('app');root.parentNode=body;if(ssr)root._a.set('data-server-rendered','true');for(const o of observers)if(o.targets.some(t=>t.opts.subtree))o.queue=true;};
 if(app&&!late)make();
 const ctx={document:doc,MutationObserver,setTimeout:(f,ms)=>{timers.push({f,ms});return timers.length;},clearTimeout:i=>{if(timers[i-1])timers[i-1].f=null;},setInterval:()=>{throw new Error('no polling');},Object,addEventListener:(t,f)=>{(listeners[t]||(listeners[t]=[])).push(f);}};
 ctx.window=ctx;ctx.top=ctx;
 vm.runInNewContext(fs.readFileSync(path.join(root_,'src','hydration-signal.js'),'utf8'),ctx);
 return{attrs,get root(){return root;},make:()=>{make();flush();},flush,fire:t=>{for(const f of listeners[t]||[])f();flush();},timers,set ready(v){doc.readyState=v;},run:ms=>{for(const t of [...timers])if(t.f&&t.ms<=ms){const f=t.f;t.f=null;f();}flush();}};
}
const root_=root;
test('hydration signal: Vue 3 and Vue 2 mark in the write itself, the accessor goes, nothing is polled',()=>{
 const v3=hydration();assert.equal(v3.attrs.get('data-btr-hydrated'),undefined);
 const app={};v3.root.__vue_app__=app;assert.equal(v3.attrs.get('data-btr-hydrated'),'vue','marked synchronously, inside the write');
 assert.equal(v3.root.__vue_app__,app,'the value written reads back');assert.equal(Object.getOwnPropertyDescriptor(v3.root,'__vue_app__').get,undefined,'a plain property from then on');
 assert.equal(Object.getOwnPropertyDescriptor(v3.root,'__vue__'),undefined,'the unused accessor is taken off');
 const v2=hydration({ssr:true});v2.root.__vue__=null;assert.equal(v2.attrs.get('data-btr-hydrated'),undefined,'Vue 2 first clears the old root');
 assert.equal(v2.root.__vue__,null);const vm2={};v2.root.__vue__=vm2;assert.equal(v2.attrs.get('data-btr-hydrated'),'vue2');assert.equal(v2.root.__vue__,vm2);
 // #app parsed later than the script ran: found by the structure observer.
 const late=hydration({late:true});late.make();late.root.__vue_app__={};assert.equal(late.attrs.get('data-btr-hydrated'),'vue');
});
test('hydration signal: backups — the server-rendered mark going, and the load event without a Vue root',()=>{
 const s=hydration({ssr:true});s.ready='interactive';s.root.removeAttribute('data-server-rendered');s.flush();assert.equal(s.attrs.get('data-btr-hydrated'),'vue2','the root lost data-server-rendered once parsed');
 const still=hydration({ssr:true});still.root.removeAttribute('data-server-rendered');still.flush();assert.equal(still.attrs.get('data-btr-hydrated'),undefined,'not while the document is still parsing');
 still.ready='interactive';still.fire('DOMContentLoaded');assert.equal(still.attrs.get('data-btr-hydrated'),'vue2','checked again once parsed');
 // Seen on a cold load of BV1TmsS6DEwP?p=3: load at 1.8 s, Vue hydrated at 3.7 s; a waiting server-rendered root gets 6 s.
 const wait=hydration({ssr:true});wait.ready='complete';wait.fire('load');wait.run(1500);assert.equal(wait.attrs.get('data-btr-hydrated'),undefined,'no mark 1.5 s after load');
 wait.run(4500);assert.equal(wait.attrs.get('data-btr-hydrated'),'load','but not forever');
 const none=hydration({app:false});none.ready='complete';none.fire('load');none.run(1500);assert.equal(none.attrs.get('data-btr-hydrated'),'load','no Vue root: 1.5 s after load');
 const never=hydration({app:false});never.run(12000);assert.equal(never.attrs.get('data-btr-hydrated'),'timeout');
});

/* ---------- lifecycle.js (contract C3, isolated world) ---------- */
test('lifecycle: whenActive waits for a prerendered page to be shown, onRoute hears same-document moves once, afterIdle follows the idle scripts',()=>{
 const docL={},winL={},timers=[];let attrObs=null;
 const doc={prerendering:true,readyState:'loading',documentElement:{hasAttribute:k=>k==='data-btr-hydrated'&&marked},addEventListener:(t,f)=>{(docL[t]||(docL[t]=[])).push(f);}};let marked=false;
 const nav={listeners:[],addEventListener(t,f){this.listeners.push(f);}};
 const ctx={document:doc,location:{pathname:'/video/BV1',search:'',href:'https://www.bilibili.com/video/BV1'},navigation:nav,setTimeout:(f,ms)=>timers.push({f,ms}),
  addEventListener:(t,f)=>{(winL[t]||(winL[t]=[])).push(f);},MutationObserver:class{constructor(f){attrObs=f;}observe(){}disconnect(){}},Object,Set};
 ctx.globalThis=ctx;vm.runInNewContext(fs.readFileSync(path.join(root,'src','lifecycle.js'),'utf8'),ctx);
 const lc=ctx.__BTR_LIFECYCLE__,log=[];
 assert.equal(lc.prerendering,true);lc.whenActive(()=>log.push('a1'));lc.whenActive(()=>{throw new Error('x');});lc.whenActive(()=>log.push('a2'));assert.deepEqual(log,[]);
 doc.prerendering=false;for(const f of docL.prerenderingchange)f();assert.deepEqual(log,['a1','a2'],'in order, one throwing callback does not stop the rest');
 lc.whenActive(()=>log.push('now'));assert.equal(log.at(-1),'now');
 const moves=[];lc.onRoute(i=>moves.push(i.path));const off=lc.onRoute(i=>moves.push('2:'+i.path));assert.equal(nav.listeners.length,1,'one listener for every subscriber');
 ctx.location.search='?p=2';nav.listeners[0]();nav.listeners[0]();off();ctx.location.pathname='/video/BV2';ctx.location.search='';nav.listeners[0]();
 assert.deepEqual(moves,['/video/BV1?p=2','2:/video/BV1?p=2','/video/BV2']);
 lc.whenHydrated(()=>log.push('h'));marked=true;attrObs();assert.equal(log.at(-1),'h');
 lc.afterIdle(()=>log.push('idle'));lc.afterIdle(()=>log.push('idle2'));for(const f of docL.DOMContentLoaded)f();assert.equal(timers.at(-1).ms,250);
 for(const f of winL.load)f();assert.equal(timers.at(-1).ms,100);timers.at(-1).f();timers.at(-2).f();assert.deepEqual(log.slice(-2),['idle','idle2'],'once, whichever timer is first');
 lc.afterIdle(()=>log.push('late'));assert.equal(log.at(-1),'late');
});

test('lifecycle: onShown runs inside prerender activation and a back/forward cache restore, once per event for every subscriber',()=>{
 const docL={},winL={};
 const doc={prerendering:true,readyState:'complete',documentElement:{hasAttribute:()=>false},addEventListener:(t,f)=>{(docL[t]||(docL[t]=[])).push(f);}};
 const ctx={document:doc,location:{pathname:'/',search:'',href:'https://www.bilibili.com/'},setTimeout(){},addEventListener:(t,f)=>{(winL[t]||(winL[t]=[])).push(f);},MutationObserver:class{observe(){}},Object,Set};
 ctx.globalThis=ctx;vm.runInNewContext(fs.readFileSync(path.join(root,'src','lifecycle.js'),'utf8'),ctx);
 const lc=ctx.__BTR_LIFECYCLE__,log=[];
 lc.onShown(i=>log.push('a:'+i.reason));lc.onShown(()=>{throw new Error('x');});const off=lc.onShown(i=>log.push('b:'+i.reason));
 assert.equal(docL.prerenderingchange.length,1);assert.equal(winL.pageshow.length,1,'one listener per event');
 doc.prerendering=false;docL.prerenderingchange[0]();assert.deepEqual(log,['a:activated','b:activated']);
 winL.pageshow[0]({persisted:false});assert.equal(log.length,2,'a fresh load is not a restore');
 off();winL.pageshow[0]({persisted:true});assert.deepEqual(log.slice(2),['a:restored']);
});

// cleaner.js at document_start (the pass the parser waits on): only what the first frame needs. The sheet carries the
// rules switched on for this kind of page (a setting or a same-document move adds more), the mirrored switches apply at
// once, and the chrome.storage read and every listener wait for a task of their own.
test('cleaner: this page\'s rules and the mirrored switches at document_start; storage and listeners one task later',()=>{
 const attrs=new Set(),appended=[],tasks=[],calls=[];let route=null;
 const html={hasAttribute:a=>attrs.has(a),toggleAttribute:(a,on)=>{if(on)attrs.add(a);else attrs.delete(a);},append:n=>{n.isConnected=true;appended.push(n);}};
 const style={dataset:{},textContent:'',isConnected:false};
 const ctx=vm.createContext({window:null,top:null,location:{hostname:'www.bilibili.com',pathname:'/video/BV1xx411c7mD/'},JSON,
  document:{documentElement:html,createElement:()=>style,addEventListener(){},querySelectorAll:()=>[]},
  localStorage:{getItem:k=>k==='btr-clean-flags'?JSON.stringify({cleanVideoAds:true,cleanHomeCarouselAds:true}):null,setItem(){}},
  setTimeout:(fn,ms)=>{tasks.push({fn,ms});return 1;},
  chrome:{storage:{sync:{get:k=>{calls.push('get');return Promise.resolve(k);}},onChanged:{addListener:()=>calls.push('onChanged')}}},
  MutationObserver:class{observe(){}disconnect(){}},requestAnimationFrame:()=>0,cancelAnimationFrame(){}});
 ctx.window=ctx;ctx.top=ctx;ctx.globalThis=ctx;
 ctx.__BTR_LIFECYCLE__={onRoute:fn=>{route=fn;calls.push('route');}};
 for(const f of ['bilibili-site.js','clean-core.js','cleaner.js'])vm.runInContext(fs.readFileSync(path.join(root,'src',f),'utf8'),ctx,{filename:f});
 const core=ctx.__BTR_CLEAN_CORE__;
 assert.deepEqual(appended,[style]);
 assert.match(style.textContent,/\.video-card-ad-small/,'the video page\'s rules');
 assert.doesNotMatch(style.textContent,/recommended-swipe|bili-dyn-ads|brand-ad-list|recommend-list-v1/,'not the homepage\'s, dynamics\' or search\'s, nor a rule that is off');
 assert.ok(attrs.has(core.attr('cleanVideoAds')),'mirrored switch on at once');
 assert.ok(!attrs.has(core.attr('cleanHomeCarouselAds')),'a homepage rule stays off on a video page');
 assert.deepEqual(calls,[],'no storage read and no listener in the document_start pass');
 assert.equal(tasks.length,1);assert.equal(tasks[0].ms,0);
 tasks[0].fn();
 assert.deepEqual(calls,['get','onChanged','route']);
 // B 站's router moves this document to an opus page: its rules join the sheet, once.
 ctx.location.pathname='/opus/123';
 return Promise.resolve().then(()=>new Promise(r=>setImmediate(r))).then(()=>{
  route();
  assert.match(style.textContent,/bili-dyn-ads/);
  const once=style.textContent;route();ctx.location.pathname='/video/BV1/';route();ctx.location.pathname='/opus/123';route();
  assert.equal(style.textContent,once,'a rule\'s text is added once');
  assert.equal((style.textContent.match(/\.video-card-ad-small/g)||[]).length,1);
 });
});

// B1: a video page kept in the back/forward cache must not go on downloading (Chrome evicts it with
// NetworkExceedsBufferLimit). pagehide(persisted) cuts every transfer; pageshow(persisted) asks the same node for the
// bytes still missing. The cut marks no node down, and the range's 60 s limit counts shown time only.
test('downloader parks for the back/forward cache and resumes with only the missing bytes',async()=>{
 const on={};const ctx=load(undefined,{addEventListener(type,fn){(on[type]||=[]).push(fn);}});
 const fire=(type,persisted)=>{for(const fn of on[type]||[])fn({type,persisted});};
 const asked=[];let first=null;
 const d=makeDownload(ctx,async(url,init)=>{
  const p=requestRange(init);asked.push({url,start:p.start,end:p.end});
  if(asked.length>1)return response(p,4096);
  // The first transfer sends 1000 bytes, then stalls until it is cut.
  return new Response(new ReadableStream({start(c){c.enqueue(new Uint8Array(1000).map((_,i)=>(p.start+i)%251));first=c;}}),{status:206,headers:{'content-range':`bytes ${p.start}-${p.end}/4096`,'content-length':String(p.length)}});
 },{concurrency:1});
 const r=resolver(),parking=ctx.__BILI_IDM_DOWNLOADER_FACTORY__.parking;
 const pending=d.downloadRange({start:0,end:2999,length:3000},r);
 for(let i=0;i<50&&!first;i++)await new Promise(res=>setTimeout(res,2));
 assert(first,'the first transfer started');
 fire('pagehide',false);await new Promise(res=>setTimeout(res,10));
 assert.equal(parking.parked,false,'a page that is really leaving is not parked');
 fire('pagehide',true);await new Promise(res=>setTimeout(res,20));
 assert.equal(parking.parked,true);
 assert.equal(asked.length,1,'nothing new starts while the page is in the cache');
 fire('pageshow',true);
 const out=await pending;
 assert.equal(out.bytes.length,3000);
 for(let i=0;i<3000;i+=7)assert.equal(out.bytes[i],i%251);
 assert.deepEqual(asked.map(a=>[a.start,a.end]),[[0,2999],[1000,2999]],'the same node is asked only for the rest');
 assert.equal(asked[1].url,asked[0].url);
 assert.equal(r.failures.length,0,'a cut is not a failure');
});
test('downloader parking: shown-time timeout and a cancel while parked',async()=>{
 const ctx=load(undefined,{addEventListener(){}});const parking=ctx.__BILI_IDM_DOWNLOADER_FACTORY__.parking;
 let fired=0;parking.park();const stop=parking.timeout(()=>fired++,30);
 await new Promise(res=>setTimeout(res,60));
 assert.equal(fired,0,'time in the cache does not count');
 parking.resume();await new Promise(res=>setTimeout(res,10));assert.equal(fired,0);
 await new Promise(res=>setTimeout(res,40));assert.equal(fired,1);stop();
 parking.park();const ctl=new AbortController();const w=parking.wait(ctl.signal);ctl.abort();
 await assert.rejects(w,e=>e.name==='AbortError');parking.resume();
 await parking.wait();
});

test('range queries keep ownership, gap boundaries and LRU order across overlapping writes', () => {
  const cache = range.createRangeCache(12);
  const original = Uint8Array.of(2, 3, 4);
  cache.put('a', 2, original, 20);
  original.fill(99);
  cache.put('a', 7, Uint8Array.of(7, 8), 20);
  cache.put('a', 0, Uint8Array.of(0, 1, 9, 9, 9, 5), 20);
  assert.equal(cache.prefixLength('a', 0, 15), 6);
  assert.equal(cache.prefixLength('a', 6, 8), 0);
  assert.equal(cache.get('a', 0, 8), null);
  cache.put('a', 5, Uint8Array.of(99, 6, 99, 99, 9), 20);
  assert.equal(cache.size, 10);
  for (let start = 0; start <= 10; start++) {
    for (let end = start; end < 13; end++) {
      const expected = Array.from({length: Math.min(10, end + 1) - start}, (_, i) => start + i);
      assert.equal(cache.prefixLength('a', start, end), expected.length);
      assert.deepEqual([...(cache.prefixView('a', start, end)?.bytes || [])], expected);
      const copy = cache.prefix('a', start, end);
      assert.deepEqual([...(copy?.bytes || [])], expected);
      copy?.bytes.fill(0);
      const whole = cache.get('a', start, end);
      const borrowed = cache.getView('a', start, end);
      if (end >= 10) {
        assert.equal(whole, null);
        assert.equal(borrowed, null);
      }
      else {
        assert.deepEqual([...whole.bytes], expected);
        whole.bytes.fill(0);
        assert.deepEqual([...borrowed.bytes], expected);
      }
    }
  }
  cache.clear();
  cache.put('a', 0, Uint8Array.of(1,2,3), 20);
  cache.put('b', 0, Uint8Array.of(4,5,6), 10);
  const view = cache.prefixView('a', 1, 2).bytes;
  assert.equal(view.buffer, cache.prefixView('a', 0, 2).bytes.buffer);
  cache.prefixLength('b', 0, 1);
  cache.setLimit(3);
  assert.equal(cache.get('a', 0, 2), null);
  assert.deepEqual([...view], [2,3]);
  assert.deepEqual([...cache.get('b', 0, 2).bytes], [4,5,6]);
});

test('cache borrows only complete allocations and full misses leave LRU untouched', () => {
  const cache = range.createRangeCache(12);
  const bytes = Uint8Array.of(2, 3, 4);
  cache.put('a', 2, bytes, 12, {takeOwnership: true});
  assert.equal(cache.getView('a', 3, 4).bytes.buffer, bytes.buffer);
  cache.put('b', 0, Uint8Array.of(0, 1, 2, 3).subarray(1), 12, {takeOwnership: true});
  assert.equal(cache.getView('b', 0, 2).bytes.buffer.byteLength, 3);
  assert.equal(cache.getView('a', 2, 5), null);
  cache.setLimit(3);
  assert.equal(cache.get('a', 2, 4), null);
  assert.deepEqual([...cache.get('b', 0, 2).bytes], [1, 2, 3]);
  cache.setLimit(12);
  cache.put('a', 2, bytes, 12, {takeOwnership: true});
  cache.put('a', 0, Uint8Array.of(0, 1, 9, 9, 9, 5), 12, {takeOwnership: true});
  assert.equal(cache.size, 9);
  assert.equal(cache.getView('a', 0, 1).bytes.buffer.byteLength, 2);
  assert.equal(cache.getView('a', 5, 5).bytes.buffer.byteLength, 1);
  assert.deepEqual([...cache.getView('a', 0, 5).bytes], [0, 1, 2, 3, 4, 5]);
});

test('multi-piece downloads copy each network chunk directly into its final range', async () => {
  let copied = 0;
  class Bytes extends Uint8Array {
    set(source, offset) { copied += source.byteLength; super.set(source, offset); }
  }
  const ctx = load(undefined, {Uint8Array: Bytes});
  const start = 213, length = 1024 * 1024 + 13;
  const input = Bytes.from({length}, (_, i) => i % 251);
  const d = makeDownload(ctx, async (_, init) => {
    const r = requestRange(init);
    const offset = r.start - start, end = offset + r.length;
    return new Response(new ReadableStream({
      start(controller) {
        controller.enqueue(input.subarray(offset, offset + 137));
        controller.enqueue(input.subarray(offset + 137, end));
        controller.close();
      }
    }), {status:206, headers:{'Content-Range':`bytes ${r.start}-${r.end}/${start + length}`}});
  });
  const result = await d.downloadRange({start, end:start + length - 1, length}, resolver());
  assert(result.pieceCount > 1);
  assert.deepEqual(result.bytes, input);
  assert.equal(result.bytes.buffer.byteLength, length);
  assert.equal(copied, length);
});

test('a partial piece resumes at the missing tail and keeps ordered delivery exact', async () => {
  const start = 321, length = 1024 * 1024, total = start + length;
  const data = Uint8Array.from({length}, (_, i) => i % 251);
  for (const streamed of [false, true]) {
    const requests = [], delivered = [];
    const d = makeDownload(load(), async (_, init) => {
      const r = requestRange(init);
      requests.push(r);
      const offset = r.start - start;
      const count = r.start === start ? 32768 : r.length;
      return new Response(new ReadableStream({
        start(controller) {
          controller.enqueue(data.subarray(offset, offset + 129));
          controller.enqueue(data.subarray(offset + 129, offset + count));
          controller.close();
        }
      }), {status:206, headers:{'Content-Range':`bytes ${r.start}-${r.end}/${total}`}});
    });
    const result = await d.downloadRange({start, end:total - 1, length}, resolver(), {
      onOrderedChunk: streamed ? (bytes, piece) => {
        assert.equal(piece.index, delivered.length);
        assert.equal(bytes.buffer.byteLength, piece.length);
        delivered.push(bytes);
      } : null
    });
    assert(result.pieceCount > 1);
    assert.equal(requests.length, result.pieceCount + 1);
    const first = requests.find(r => r.start === start);
    assert(requests.some(r => r.start === start + 32768 && r.end === first.end));
    assert.deepEqual(streamed ? range.concatChunks(delivered, length) : result.bytes, data);
  }
});

test('single stream chunk returns only the requested bytes, even for an offset view', async () => {
  for (const chunk of [Uint8Array.of(1,2,3), Uint8Array.of(9,1,2,3,8).subarray(1,4)]) {
    const d = makeDownload(load(), async () => new Response(new ReadableStream({
      start(controller) { controller.enqueue(chunk); controller.close(); }
    }), {status:206, headers:{'Content-Range':'bytes 0-2/10'}}));
    const result = await d.downloadRange({start:0, end:2, length:3}, resolver(), {parallel:false});
    assert.deepEqual([...new Uint8Array(result.bytes.buffer)], [1,2,3]);
    if (chunk.buffer.byteLength === 3) assert.equal(result.bytes.buffer, chunk.buffer);
  }
});

test('resolver refreshes signatures, modes and edited host lists without caching bans', () => {
  const rep = {baseUrl:'https://a.bilivideo.com/v.m4s?token=1', backupUrl:['https://b.bilivideo.com/v.m4s?token=1']};
  const hosts = ['upos-sz-mirrorali.bilivideo.com'];
  let mode = 'auto';
  const bans = cdn.createBanList({limit:1});
  const r = cdn.createResolver(rep, () => mode, bans, () => hosts);
  const check = () => assert.deepEqual([...r.urls()], [...cdn.representationUrls(rep, mode, hosts)]);
  check();
  r.urls().pop();
  check();
  bans.record(rep.baseUrl, 0, new Error('timeout'));
  assert(!r.urls().includes(rep.baseUrl));
  bans.reset();
  check();
  rep.backupUrl[0] = 'https://b.bilivideo.com/v.m4s?token=2';
  check();
  rep.baseUrl = 'https://a.bilivideo.com/v.m4s?token=2';
  check();
  mode = 'custom';
  check();
  hosts[0] = 'upos-sz-mirrorhw.bilivideo.com';
  check();
  hosts.length = 0;
  check();
});

test('warm and player resolvers share host and path measurements but keep signatures and failures local', () => {
  const routes = new Map();
  const resolver = baseUrl => cdn.createResolver({baseUrl}, () => 'auto', null, null, null, routes);
  const first = 'https://a.bilivideo.com/v.m4s?token=1';
  const fresh = 'https://a.bilivideo.com/v.m4s?token=2';
  const warm = resolver(first), player = resolver(fresh);
  assert.equal(player.proven(fresh), false);
  warm.success(first, 1024);
  assert.equal(player.proven(fresh), true);
  assert.equal(player.proven('https://a.bilivideo.com/a.m4s'), false);
  assert.equal(player.proven('https://b.bilivideo.com/v.m4s'), false);
  assert.equal(player.proven('https://a.bilivideo.com/relay/v.m4s'), false);
  warm.failure(first, {status: 429, retryAfterMs: 12000});
  assert(warm.retryAfter(first) > 0);
  assert.equal(player.retryAfter(fresh), 0);
  assert(player.urls().includes(fresh));
  assert(!player.urls().includes(first));
});
