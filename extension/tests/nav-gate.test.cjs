"use strict";
// nav-gate.js (contract C9 hook chain, C3 __BTR_ACTIVE__, the prerender activation gate) and comments-early.js (which
// runs after it on video and playlist pages and reads its __BTR_ACTIVE__) run in a vm context with
// stand-ins for fetch, XMLHttpRequest, navigator.sendBeacon, <img>.src and document.prerendering; and the pure parts
// of speculate.js (rules, throttles, the C2 scoreboard read).
const {test}=require("node:test"),assert=require("node:assert/strict"),fs=require("node:fs"),path=require("node:path"),vm=require("node:vm");
const SRC=path.join(__dirname,"../src");
const NAV=fs.readFileSync(path.join(SRC,"nav-gate.js"),"utf8");
const EARLY=fs.readFileSync(path.join(SRC,"comments-early.js"),"utf8");
const spec=require(path.join(SRC,"speculate.js"));

function page({prerendering=false,extra={},docExtra={}}={}){
  const sent=[];
  const listeners={};
  const document={
    prerendering, visibilityState:"visible",
    documentElement:{hasAttribute:()=>false},
    addEventListener(type,fn){(listeners[type]||(listeners[type]=[])).push(fn);},
    removeEventListener(type,fn){listeners[type]=(listeners[type]||[]).filter(f=>f!==fn);},
    dispatch(type,event={}){for(const fn of (listeners[type]||[]).slice())fn(event);},
    ...docExtra
  };
  const responses=new Map();
  function fetch(input){const url=String(input&&input.url||input);sent.push(["fetch",url]);const p=Promise.resolve({url,ok:true});responses.set(url,p);return p;}
  class XMLHttpRequest{
    constructor(){this.l={};}
    open(method,url){this.url=url;}
    send(body){sent.push(["xhr",this.url,body]);}
    abort(){}
    addEventListener(t,fn){(this.l[t]||(this.l[t]=[])).push(fn);}
    load(){for(const fn of this.l.load||[])fn();}
  }
  class Navigator{sendBeacon(url){sent.push(["beacon",String(url)]);return true;}}
  class HTMLImageElement{}
  Object.defineProperty(HTMLImageElement.prototype,"src",{configurable:true,enumerable:true,get(){return this._src||"";},set(v){this._src=v;sent.push(["img",String(v)]);}});
  const ctx={document,fetch,XMLHttpRequest,Navigator,navigator:new Navigator(),HTMLImageElement,URL,Blob,Promise,setTimeout,clearTimeout,performance,
    location:{href:"https://www.bilibili.com/video/BV1xx411c7mD/",pathname:"/video/BV1xx411c7mD/"},module:{exports:{}},addEventListener(){},...extra};
  ctx.globalThis=ctx;ctx.top=ctx;ctx.window=ctx;
  vm.createContext(ctx);
  const original={fetch,open:XMLHttpRequest.prototype.open,send:XMLHttpRequest.prototype.send,beacon:Navigator.prototype.sendBeacon,
    src:Object.getOwnPropertyDescriptor(HTMLImageElement.prototype,"src").set,toString:vm.runInContext("Function.prototype.toString",ctx)};
  const run=()=>{vm.runInContext(NAV,ctx,{filename:"nav-gate.js"});vm.runInContext(EARLY,ctx,{filename:"comments-early.js"});};
  run();
  return {ctx,sent,document,original,responses,run,exports:ctx.module.exports};
}
const tick=()=>new Promise(r=>setImmediate(r));

test("held set: view, history, heartbeat, ad billing and B站 logs only",()=>{
  const {exports:{isHeld}}=page();
  for(const u of ["https://api.bilibili.com/x/click-interface/click/web/h5","https://api.bilibili.com/x/click-interface/web/heartbeat?mid=1",
    "https://api.bilibili.com/x/v2/history/report","https://data.bilibili.com/log/web?000","https://data.bilibili.com/v2/log/web?content_type=pbrequest",
    "https://api.bilibili.com/x/click-interface/click/now","http://api.bilibili.com/x/report/web/heartbeat","https://cm.bilibili.com/cm/api/fees/pc"])assert.ok(isHeld(u),u);
  for(const u of ["https://api.bilibili.com/x/player/wbi/playurl?bvid=1","https://api.bilibili.com/x/v2/reply/wbi/main","https://data.bilibili.com/logo.png",
    "https://api.bilibili.com/x/v2/history/reportx","https://upos-sz-mirrorcos.bilivideo.com/x.m4s","https://cm.bilibili.com/cm/api/fees/pcx",""])assert.ok(!isHeld(u),u);
});

test("a normal page keeps the browser's own functions until something registers",()=>{
  const {ctx,original}=page();
  assert.equal(ctx.fetch,original.fetch);
  assert.equal(ctx.XMLHttpRequest.prototype.send,original.send);
  assert.equal(ctx.Navigator.prototype.sendBeacon,original.beacon);
  assert.equal(ctx.__BTR_ACTIVE__.prerendering,false);
  let ran=0;ctx.__BTR_ACTIVE__.whenActive(()=>ran++);assert.equal(ran,1);
  assert.equal(typeof ctx.__BTR_NET__.nativeFetch,"function");
  assert.equal(ctx.__BTR_NET__.version,1);
});

test("one wrapper per global; name, length and toString match the native ones; a second injection changes nothing",()=>{
  const {ctx,original,run}=page();
  const net=ctx.__BTR_NET__;
  net.use({name:"kernel",match:()=>false});
  const wrapped={fetch:ctx.fetch,open:ctx.XMLHttpRequest.prototype.open,send:ctx.XMLHttpRequest.prototype.send,beacon:ctx.Navigator.prototype.sendBeacon};
  assert.notEqual(wrapped.fetch,original.fetch);
  for(const [k,fn] of Object.entries(wrapped)){
    const o=original[k];
    assert.equal(fn.name,o.name,k);assert.equal(fn.length,o.length,k);
    assert.equal(fn.toString(),o.toString(),k);
    assert.equal(vm.runInContext("Function.prototype.toString",ctx).call(fn),original.toString.call(o),k);
  }
  const ts=vm.runInContext("Function.prototype.toString",ctx);
  assert.notEqual(ts,original.toString);
  assert.equal(ts.toString(),original.toString.toString());
  assert.equal(ts.name,"toString");
  net.use({name:"kernel",match:()=>false});net.use({name:"other",match:()=>false});
  run();
  assert.equal(ctx.fetch,wrapped.fetch);
  assert.equal(ctx.XMLHttpRequest.prototype.send,wrapped.send);
  assert.equal(ctx.__BTR_NET__,net);
  assert.throws(()=>net.use({name:"x"}),/required/);
});

test("unmatched requests go straight through: the native promise itself, XHR sent in the same call",async()=>{
  const {ctx,sent,responses}=page();
  ctx.__BTR_NET__.use({name:"kernel",match:r=>r.url.includes("playurl")});
  const p=ctx.fetch("https://api.bilibili.com/x/web-interface/nav");
  assert.equal(p,responses.get("https://api.bilibili.com/x/web-interface/nav"));
  const x=new ctx.XMLHttpRequest();x.open("GET","/x/web-interface/nav");x.send();
  assert.deepEqual(sent.at(-1),["xhr","/x/web-interface/nav",undefined]);
  assert.equal(ctx.navigator.sendBeacon("https://data.bilibili.com/log/web","a"),true);
  assert.deepEqual(sent.at(-1),["beacon","https://data.bilibili.com/log/web"]);
});

test("matched requests: before at call time, after with the response; a throwing hook never stops the page's request",async()=>{
  const {ctx,sent}=page();
  const seen=[];
  ctx.__BTR_NET__.use({name:"bad",match:()=>{throw new Error("x");}});
  ctx.__BTR_NET__.use({name:"worse",match:()=>true,before:()=>{throw new Error("y");},after:()=>{throw new Error("z");}});
  ctx.__BTR_NET__.use({name:"kernel",match:r=>r.url.includes("playurl"),
    before:r=>{r.state.kernel={at:sent.length};seen.push(["before",r.kind,r.method,r.url]);},
    after:(r,res)=>seen.push(["after",r.kind,res.url||res.url===undefined&&"xhr",r.state.kernel.at])});
  const res=await ctx.fetch("/x/player/wbi/playurl?bvid=1",{method:"get"});
  assert.equal(res.url,"/x/player/wbi/playurl?bvid=1");
  await tick();
  assert.deepEqual(seen[0],["before","fetch","GET","https://www.bilibili.com/x/player/wbi/playurl?bvid=1"]);
  assert.equal(seen[1][0],"after");
  const x=new ctx.XMLHttpRequest();x.open("POST","https://api.bilibili.com/x/player/playurl");x.send("b");
  assert.deepEqual(sent.at(-1),["xhr","https://api.bilibili.com/x/player/playurl","b"]);
  assert.deepEqual(seen[2],["before","xhr","POST","https://api.bilibili.com/x/player/playurl"]);
  x.load();
  assert.equal(seen[3][0],"after");assert.equal(seen[3][1],"xhr");
});

test("hooks registered after a request started are not applied to it; unregister removes a hook",async()=>{
  const {ctx}=page();
  let calls=0;
  const off=ctx.__BTR_NET__.use({name:"a",match:()=>true,after:()=>calls++});
  const p=ctx.fetch("/one");
  ctx.__BTR_NET__.use({name:"b",match:()=>true,after:()=>calls+=10});
  await p;await tick();
  assert.equal(calls,1);
  off();
  await ctx.fetch("/two");await tick();
  assert.equal(calls,11);
});

test("prerendered page: the view/history/telemetry set is held in order and sent on activation; the rest flows",async()=>{
  const {ctx,sent,document,original}=page({prerendering:true});
  assert.equal(ctx.__BTR_ACTIVE__.prerendering,true);
  assert.notEqual(ctx.fetch,original.fetch);
  const order=[];
  ctx.__BTR_ACTIVE__.whenActive(()=>order.push("active:"+sent.length));
  const p1=ctx.fetch("https://api.bilibili.com/x/click-interface/click/web/h5",{method:"POST",body:"aid=1"});
  const x=new ctx.XMLHttpRequest();x.open("POST","https://api.bilibili.com/x/v2/history/report");x.send("progress=0");
  assert.equal(ctx.navigator.sendBeacon("https://data.bilibili.com/v2/log/web?x","payload"),true);
  const img=new ctx.HTMLImageElement();img.src="https://data.bilibili.com/log/web?pixel";
  const p2=ctx.fetch("https://api.bilibili.com/x/click-interface/web/heartbeat",{method:"POST"});
  await ctx.fetch("https://api.bilibili.com/x/player/wbi/v2?cid=1"); // not held
  await tick();
  assert.deepEqual(sent,[["fetch","https://api.bilibili.com/x/player/wbi/v2?cid=1"]]);
  document.prerendering=false;document.dispatch("prerenderingchange");
  assert.equal(ctx.__BTR_ACTIVE__.prerendering,false);
  assert.equal(sent.length,6,"sent synchronously in the prerenderingchange listener");
  assert.deepEqual(order,["active:6"]);
  await p1;await p2;await tick();
  assert.deepEqual(sent.slice(1).map(s=>s[0]+" "+s[1]),[
    "fetch https://api.bilibili.com/x/click-interface/click/web/h5",
    "xhr https://api.bilibili.com/x/v2/history/report",
    "beacon https://data.bilibili.com/v2/log/web?x",
    "img https://data.bilibili.com/log/web?pixel",
    "fetch https://api.bilibili.com/x/click-interface/web/heartbeat"]);
  // The <img> setter is the browser's own again; new sends go straight out.
  assert.equal(Object.getOwnPropertyDescriptor(ctx.HTMLImageElement.prototype,"src").set,original.src);
  ctx.navigator.sendBeacon("https://data.bilibili.com/log/web","late");
  assert.deepEqual(sent.at(-1),["beacon","https://data.bilibili.com/log/web"]);
  let now=0;ctx.__BTR_ACTIVE__.whenActive(()=>now++);assert.equal(now,1);
});

test("a prerender that is never shown sends none of the held requests",async()=>{
  const {ctx,sent}=page({prerendering:true});
  ctx.fetch("https://api.bilibili.com/x/click-interface/click/web/h5",{method:"POST"});
  ctx.navigator.sendBeacon("https://data.bilibili.com/log/web","x");
  const img=new ctx.HTMLImageElement();img.src="https://data.bilibili.com/v2/log/web?p";
  const x=new ctx.XMLHttpRequest();x.open("POST","https://api.bilibili.com/x/click-interface/web/heartbeat");x.send();
  await new Promise(r=>setTimeout(r,30));
  assert.deepEqual(sent,[]);
});

test("activation drops stale or surplus B站 log sends, never view/history/heartbeat; an aborted or reopened held XHR stays unsent",async()=>{
  let now=1000;
  const {ctx,sent,document}=page({prerendering:true,extra:{performance:{now:()=>now}}});
  const old=ctx.fetch("https://data.bilibili.com/log/web?old",{method:"POST"}).then(()=>"sent",e=>e.name);
  ctx.navigator.sendBeacon("https://data.bilibili.com/log/web","old-beacon");
  const oldImg=new ctx.HTMLImageElement();oldImg.src="https://data.bilibili.com/log/web?old-pixel";
  ctx.fetch("https://api.bilibili.com/x/click-interface/click/web/h5",{method:"POST"});
  const a=new ctx.XMLHttpRequest();a.open("POST","https://api.bilibili.com/x/v2/history/report");a.send("aborted");a.abort();
  const b=new ctx.XMLHttpRequest();b.open("POST","https://api.bilibili.com/x/v2/history/report");b.send("first");
  b.open("POST","https://api.bilibili.com/x/v2/history/report?again");
  now+=61000;
  for(let i=0;i<70;i++)ctx.navigator.sendBeacon("https://data.bilibili.com/v2/log/web?n="+i,"x");
  ctx.fetch("https://api.bilibili.com/x/click-interface/web/heartbeat",{method:"POST"});
  document.prerendering=false;document.dispatch("prerenderingchange");
  await tick();
  assert.equal(await old,"TypeError","a dropped fetch fails like a network error");
  const urls=sent.map(x=>x[0]+" "+x[1]);
  assert.ok(urls.includes("fetch https://api.bilibili.com/x/click-interface/click/web/h5"));
  assert.ok(urls.includes("fetch https://api.bilibili.com/x/click-interface/web/heartbeat"));
  assert.ok(!urls.some(u=>/old/.test(u)),"older than 60 s: dropped");
  assert.ok(!urls.some(u=>u.startsWith("xhr")),"aborted / reopened before the hold ended: not sent");
  const logs=urls.filter(u=>u.includes("v2/log/web"));
  assert.equal(logs.length,64);
  assert.equal(logs[0],"beacon https://data.bilibili.com/v2/log/web?n=6","the newest 64 are kept, in order");
});

function commentsPage({visibility="visible",cv="visible",lazy,cmcv=false}={}){
  const calls=[];
  const el={isConnected:true,lazyLoad:true,lazyLoadDP:lazy===false?undefined:{resolve:()=>calls.push("resolve")}};
  const app={isConnected:true,querySelector:s=>s==="bili-comments"?el:null};
  const idle=[];
  // <html>: the attributes nav-gate reads, and attribute observers on it (MutationObserver stand-in).
  const attrs=new Set(cmcv?["data-btr-sl-cmcv"]:[]),observers=new Set();
  class MutationObserver{constructor(fn){this.fn=fn;}observe(){observers.add(this);}disconnect(){observers.delete(this);}}
  const documentElement={hasAttribute:a=>attrs.has(a)};
  const setAttr=a=>{attrs.add(a);for(const o of [...observers])o.fn([{attributeName:a}]);};
  const p=page({extra:{performance:{now:()=>5000},requestIdleCallback:fn=>idle.push(fn),getComputedStyle:()=>({contentVisibility:cv}),MutationObserver},
    docExtra:{visibilityState:visibility,documentElement,getElementById:id=>id==="commentapp"?app:null,querySelector:()=>el}});
  const run=async()=>{await tick();for(const fn of idle.splice(0))fn();await tick();};
  return {...p,el,calls,run,setAttr,observers};
}

test("comments early: after the page is ready, at idle, in a visible tab, through B站's own lazy load; gated on content-visibility",async()=>{
  let c=commentsPage({cv:"auto"});
  c.document.dispatch("btr-comments-early",{detail:"on"});
  await c.run();
  assert.deepEqual(c.calls,["resolve"]);
  c.document.dispatch("btr-comments-early",{detail:"on"});await c.run();
  assert.deepEqual(c.calls,["resolve"],"once per route");

  c=commentsPage();
  c.document.dispatch("btr-comments-early",{detail:"on"});await c.run();
  assert.deepEqual(c.calls,[],"the thread list is not contained: B站's lazy path stays");
  // 场记: containment on <bili-comments>' #feed, announced on <html> (slate-watch.js), not on #commentapp.
  c=commentsPage({cmcv:true});
  c.document.dispatch("btr-comments-early",{detail:"on"});await c.run();
  assert.deepEqual(c.calls,["resolve"],"data-btr-sl-cmcv counts as contained");
  c=commentsPage();
  c.document.dispatch("btr-comments-early",{detail:"on"});await c.run();
  assert.deepEqual(c.calls,[]);
  c.setAttr("data-btr-sl-cmcv");await tick();
  assert.deepEqual(c.calls,["resolve"],"the mark arrives after the page is ready: it starts then");
  assert.equal([...c.observers].length,1,"only the hydration watch is left (it waits for data-btr-hydrated)");
  c=commentsPage();
  c.document.dispatch("btr-comments-early",{detail:"on"});await c.run();
  c.document.dispatch("btr-comments-early",{detail:"off"});
  c.setAttr("data-btr-sl-cmcv");await tick();
  assert.deepEqual(c.calls,[],"switched off while it waited for the mark");
  c=commentsPage();
  c.document.dispatch("btr-comments-early",{detail:"force"});await c.run();
  assert.deepEqual(c.calls,["resolve"]);
  c=commentsPage({cv:"auto"});
  c.document.dispatch("btr-comments-early",{detail:"off"});await c.run();
  assert.deepEqual(c.calls,[]);

  c=commentsPage({cv:"auto",visibility:"hidden"});
  c.document.dispatch("btr-comments-early",{detail:"on"});await c.run();
  assert.deepEqual(c.calls,[],"a background tab waits");
  c.document.visibilityState="visible";c.document.dispatch("visibilitychange");await c.run();
  assert.deepEqual(c.calls,["resolve"]);

  c=commentsPage({cv:"auto"});
  c.document.dispatch("btr-comments-early",{detail:"on"});
  c.document.dispatch("btr-comments-early",{detail:"off"});await c.run();
  assert.deepEqual(c.calls,[],"switched off before it fired");
  c.document.dispatch("btr-comments-early",{detail:"on"});await c.run();
  assert.deepEqual(c.calls,["resolve"],"switched on again on the same video: armed again");

  c=commentsPage({cv:"auto",lazy:false});
  c.document.dispatch("btr-comments-early",{detail:"on"});await c.run();
  assert.equal(c.el.lazyLoad,false,"no deferred yet: lazyLoad=false before the component starts");
});

// A video page that moves between videos without a reload, as B站's router does: the URL changes first (pushState or
// Back), then, about a second later, B站 calls the same <bili-comments>' reload() with the new aid, which starts a new
// lazy wait (a new lazyLoadDP). popstate stands in for both navigatesuccess and popstate.
function movingPage(){
  const calls=[],winL={},idle=[];
  const dp=name=>({name,resolve:()=>calls.push("resolve "+name),reject:()=>calls.push("reject "+name)});
  const el={isConnected:true,lazyLoad:true,lazyLoadDP:dp("A1"),oid:"A"};
  const app={isConnected:true,querySelector:s=>s==="bili-comments"?el:null};
  const attrs=new Set(["data-btr-sl-cmcv","data-btr-hydrated"]);
  class MutationObserver{observe(){}disconnect(){}}
  const location={href:"https://www.bilibili.com/video/BV1A/",pathname:"/video/BV1A/"};
  const t0=Date.now();
  const p=page({extra:{location,performance:{now:()=>5000+Date.now()-t0},requestIdleCallback:fn=>idle.push(fn),getComputedStyle:()=>({contentVisibility:"visible"}),MutationObserver,
    addEventListener:(t,fn)=>{(winL[t]||(winL[t]=[])).push(fn);}},
    docExtra:{documentElement:{hasAttribute:a=>attrs.has(a)},getElementById:id=>id==="commentapp"?app:null,querySelector:()=>el}});
  const go=href=>{const u=new URL(href);location.href=u.href;location.pathname=u.pathname;for(const fn of winL.popstate||[])fn({});};
  const frame=()=>p.document.dispatch("loadeddata",{target:{localName:"video"}});
  const reload=(oid,name)=>{el.oid=oid;if(el.lazyLoadDP)el.lazyLoadDP.reject();el.lazyLoadDP=dp(name);};
  const ready=async()=>{frame();await tick();for(const fn of idle.splice(0))fn();await tick();};
  return {...p,el,calls,go,reload,ready};
}
const wait=ms=>new Promise(r=>setTimeout(r,ms));

test("comments early in a prerendered page: nothing before it is shown; the 4 s fallback counts from then",async()=>{
  let now=10000;const calls=[],idle=[],timers=[];
  const el={isConnected:true,lazyLoad:true,lazyLoadDP:{resolve:()=>calls.push("resolve")}};
  const app={isConnected:true,querySelector:s=>s==="bili-comments"?el:null};
  class MutationObserver{observe(){}disconnect(){}}
  const p=page({prerendering:true,extra:{performance:{now:()=>now},requestIdleCallback:fn=>idle.push(fn),getComputedStyle:()=>({contentVisibility:"auto"}),
    setTimeout:(fn,ms)=>{timers.push({fn,at:now+(ms||0)});return timers.length;},clearTimeout(){},MutationObserver},
    docExtra:{documentElement:{hasAttribute:()=>false},getElementById:id=>id==="commentapp"?app:null}});
  const settle=async()=>{for(let i=0;i<3;i++){await tick();for(const fn of idle.splice(0))fn();}};
  const runTimers=()=>{for(const t of timers.splice(0))if(t.at<=now)t.fn();else timers.push(t);};
  p.document.dispatch("btr-comments-early",{detail:"on"});await settle();
  assert.deepEqual(calls,[],"prerendering: nothing starts");
  // Shown 10 s after the prerender began, before any first frame: the fallback is 4 s from now, not already past.
  p.document.prerendering=false;p.document.dispatch("prerenderingchange");await settle();runTimers();await settle();
  assert.deepEqual(calls,[],"just shown: waits for the first frame or 4 s");
  now+=4001;runTimers();await settle();
  assert.deepEqual(calls,["resolve"],"4 s after it was shown");
});

test("comments early after a move between videos: the new video's own deferred, never the one left behind",async()=>{
  const c=movingPage();
  c.document.dispatch("btr-comments-early",{detail:"on"});
  await c.ready();
  assert.deepEqual(c.calls,["resolve A1"],"first video");
  // 接下来: the URL moves, the new video's first frame comes before B站 reloads the comments.
  c.go("https://www.bilibili.com/video/BV1B/");
  await c.ready();
  assert.deepEqual(c.calls,["resolve A1"],"A's deferred (already released) is not this route's");
  c.reload("B","B1");
  await wait(300);
  assert.deepEqual(c.calls,["resolve A1","reject A1"],"after a move a new deferred settles before it is released");
  await wait(600);
  assert.deepEqual(c.calls,["resolve A1","reject A1","resolve B1"],"released once B站 reloads for B");
  // Back before B站 reloads for the other video: B's deferred, still waiting, is dropped, never resolved.
  c.reload("B","B2");
  c.calls.length=0;
  c.go("https://www.bilibili.com/video/BV1A/");
  assert.equal(c.el.lazyLoadDP,null,"the deferred of the video left behind is dropped when the URL moves");
  await c.ready();
  // B站 reloads twice in a row on Back; the newer deferred is the one that counts.
  c.reload("A","A2");c.reload("A","A3");
  await wait(900);
  assert.deepEqual(c.calls,["reject A2","resolve A3"],"A again (shown before): released again, on A's newest deferred; B2 is neither resolved nor rejected");
  // 分P on the same video: a waiting deferred stays (it is this video's).
  c.reload("A","A4");c.calls.length=0;
  c.go("https://www.bilibili.com/video/BV1A/?p=2");
  assert.equal(c.el.lazyLoadDP.name,"A4");
  await c.ready();await wait(600);
  assert.deepEqual(c.calls,["resolve A4"]);
  // Another move, and B站 reloads a second time 200 ms after the first (seen on Back): one release, on the second
  // deferred, so one reply request for the video instead of two.
  c.go("https://www.bilibili.com/video/BV1B/");c.calls.length=0;
  await c.ready();
  c.reload("B","B3");await wait(200);c.reload("B","B4");
  await wait(900);
  assert.deepEqual(c.calls,["reject A4","reject B3","resolve B4"],"the first deferred of a double reload is never released");
});

test("comments early: nothing is dropped or released when it is off",async()=>{
  const c=movingPage();
  c.document.dispatch("btr-comments-early",{detail:"off"});
  await c.ready();
  c.go("https://www.bilibili.com/video/BV1B/");
  assert.equal(c.el.lazyLoadDP.name,"A1","B站's own lazy path is left alone");
  c.reload("B","B1");await c.ready();await wait(300);
  assert.deepEqual(c.calls,["reject A1"]);
});

test("routes and videos: 分P, playlists and language prefixes",()=>{
  const {exports:{videoOf}}=page();
  assert.equal(videoOf("https://www.bilibili.com/video/BV1xx411c7mD/?p=2"),"BV1xx411c7mD");
  assert.equal(videoOf("https://www.bilibili.com/zh-Hans/video/av170001"),"av170001");
  assert.equal(videoOf("https://www.bilibili.com/list/ml123?bvid=BV1yy&oid=9"),"BV1yy");
  assert.equal(videoOf("https://www.bilibili.com/list/watchlater"),"");
  assert.equal(videoOf("https://www.bilibili.com/v/popular/all"),"");
  const key=href=>{const u=new URL(href);const p=page({extra:{location:{href:u.href,pathname:u.pathname}}});return p.exports.routeKey();};
  assert.equal(key("https://www.bilibili.com/video/BV1xx/?p=2&spm_id_from=1"),"/video/BV1xx?p=2");
  assert.equal(key("https://www.bilibili.com/list/ml1?oid=2&bvid=BV1yy"),"/list/ml1?bvid=BV1yy");
  assert.equal(key("https://www.bilibili.com/list/ml1?bvid=BV1yy&p=3"),"/list/ml1?bvid=BV1yy&p=3");
  assert.notEqual(key("https://www.bilibili.com/list/ml1?bvid=BV1yy"),key("https://www.bilibili.com/list/ml1?bvid=BV1zz"),"a playlist move is a new route");
  assert.equal(key("https://www.bilibili.com/video/BV1xx/?p=1"),key("https://www.bilibili.com/video/BV1xx/"),"?p=1 is the first part");
  assert.equal(key("https://www.bilibili.com/"),"");
});

test("speculate: prefetch rules, new-tab links, exclusions",()=>{
  const r=spec.prefetchRules();
  assert.equal(r.prefetch[0].eagerness,"moderate");
  assert.equal(spec.prefetchRules({eagerness:"conservative"}).prefetch[0].eagerness,"conservative");
  assert.equal(r.prefetch[0].source,"document");
  const [links,controls]=r.prefetch[0].where.and;
  assert.deepEqual(links.and[0].or.map(x=>x.href_matches),["https://www.bilibili.com/video/*","https://www.bilibili.com/list/*"]);
  assert.equal(links.and[1].not.selector_matches,"[target=_blank]");
  assert.match(controls.not.selector_matches,/\[data-btr-nospec\]/);
  // 场记 same tab: slate-boot opens /video/ links here, /list/ ones still in a new tab.
  const same=spec.prefetchRules({blankSameTab:true}).prefetch[0].where.and[0].or;
  assert.deepEqual(same[0],{href_matches:"https://www.bilibili.com/video/*"});
  assert.deepEqual(same[1],{and:[{href_matches:"https://www.bilibili.com/list/*"},{not:{selector_matches:"[target=_blank]"}}]});
  assert.ok(spec.SAME_TAB_LINK.test("https://www.bilibili.com/video/BV1xx411c7mD/?spm=1"));
  assert.ok(!spec.SAME_TAB_LINK.test("https://www.bilibili.com/list/watchlater?bvid=BV1xx411c7mD"));
  assert.deepEqual(spec.prerenderRules("https://www.bilibili.com/video/BV1/"),{prerender:[{source:"list",urls:["https://www.bilibili.com/video/BV1/"],eagerness:"immediate"}]});
  assert.equal(spec.prerenderRules("u",{targetHint:"_blank"}).prerender[0].target_hint,"_blank");
  for(const u of ["https://www.bilibili.com/video/BV1xx411c7mD/","https://www.bilibili.com/list/watchlater?bvid=1","https://www.bilibili.com/zh-Hans/video/BV1/"])assert.ok(spec.VIDEO_URL.test(u),u);
  for(const u of ["https://www.bilibili.com/video/","https://space.bilibili.com/video/BV1","https://www.bilibili.com/v/popular"])assert.ok(!spec.VIDEO_URL.test(u),u);
});

test("speculate: prerender throttles and self-disable",()=>{
  const env={flag:true,supported:true,saveData:false,deviceMemory:8,batterySaver:false};
  const stats={started:0,activated:0,misses:0,off:false,starts:[]};
  const t=100000;
  assert.equal(spec.prerenderBlocked(env,stats,t),"");
  assert.equal(spec.prerenderBlocked({...env,flag:false},stats,t),"setting");
  assert.equal(spec.prerenderBlocked({...env,saveData:true},stats,t),"save-data");
  assert.equal(spec.prerenderBlocked({...env,deviceMemory:2},stats,t),"memory");
  assert.equal(spec.prerenderBlocked({...env,deviceMemory:undefined},stats,t),"");
  assert.equal(spec.prerenderBlocked({...env,batterySaver:true},stats,t),"battery");
  assert.equal(spec.prerenderBlocked(env,{...stats,misses:3},t),"misses");
  assert.equal(spec.prerenderBlocked(env,{...stats,off:true},t),"off");
  assert.equal(spec.prerenderBlocked(env,{...stats,started:10,activated:2},t),"hit-rate");
  assert.equal(spec.prerenderBlocked(env,{...stats,started:10,activated:3},t),"");
  assert.equal(spec.prerenderBlocked(env,{...stats,started:10,activated:2},t,"press"),"","the hit rate holds hovers back; presses answer to the run of misses");
  assert.equal(spec.prerenderBlocked(env,{...stats,starts:[t-2000]},t),"gap");
  assert.equal(spec.prerenderBlocked(env,{...stats,starts:[t-2000]},t,"press"),"","a press is not held back by the gap a hover is");
  assert.equal(spec.prerenderBlocked(env,{...stats,starts:Array.from({length:10},(_,i)=>t-55000+i*5000)},t,"press"),"minute");
  assert.equal(spec.prerenderBlocked(env,{...stats,starts:[t-3100]},t),"");
  assert.equal(spec.prerenderBlocked(env,{...stats,starts:Array.from({length:10},(_,i)=>t-55000+i*5000)},t),"minute");
  assert.deepEqual(spec.activated({started:4,activated:1,misses:2,pending:true,pendingBlank:true,off:false}),{started:4,activated:2,misses:0,pending:false,pendingBlank:false,pendingHow:"",off:false});
  assert.equal(spec.conversion([1,0,1,0]),null);
  assert.equal(spec.conversion([1,0,0,0,0]),0.2);
  assert.equal(spec.conversion([...Array(30).fill(1),...Array(20).fill(0)]),0);
  // JY-2 / JY2-3: a tab with no record yet starts on the 200 ms hover, so the page is ready when the click lands; a
  // tab whose hovers rarely end in a click waits for a 1 s hover. The prefetch starts at 60 ms.
  assert.equal(spec.dwellFor([]),200);
  assert.equal(spec.dwellFor([0,0,0,0]),200);
  assert.equal(spec.dwellFor([1,0,0,0,0,0]),1000);
  assert.equal(spec.dwellFor([1,0,1,0,0,0]),200);
  assert.ok(spec.LIMITS.hoverAt<spec.LIMITS.dwell);
  assert.ok(spec.LIMITS.longDwell>spec.LIMITS.dwell);
});

test("speculate: the URL a homepage card click opens (B站's spm_id_from) and the click aimed at the prerender",()=>{
  const href="https://www.bilibili.com/video/BV14Bnz6GEzv?trackid=web_pegasus_0.router-web-pegasus-2479516-gfll4.1796862122385.65";
  const data={spmid:"333.1007",mod:"tianma.1-1-1",idx:"click"};
  // The string B站's script navigates to (real homepage, 2026-12-10), in the served form aimClick gives the click.
  assert.equal(spec.predictUrl(href,data),spec.served(href)+"&spm_id_from=333.1007.tianma.1-1-1.click");
  assert.equal(spec.predictUrl("https://www.bilibili.com/video/BV1aa411c7mD/",data),"https://www.bilibili.com/video/BV1aa411c7mD/?spm_id_from=333.1007.tianma.1-1-1.click");
  assert.equal(spec.predictUrl("https://www.bilibili.com/video/BV1/?a=1#x",data),"https://www.bilibili.com/video/BV1/?a=1&spm_id_from=333.1007.tianma.1-1-1.click#x");
  const has="https://www.bilibili.com/video/BV1/?spm_id_from=333.788.recommend";
  assert.equal(spec.predictUrl(has,data),has,"a link that already has spm_id_from is what the click opens");
  assert.equal(spec.predictUrl(href,null),spec.served(href));
  assert.equal(spec.predictUrl(href,{...data,idx:""}),spec.served(href));
  assert.equal(spec.predictUrl(href,{...data,mod:"a b"}),spec.served(href),"only B站's dotted words are trusted");
  assert.deepEqual(spec.prefetchListRules(["a","b","a","c"]),{prefetch:[{source:"list",urls:["a","b","c"],eagerness:"immediate"}]},"each URL once");
  assert.equal(spec.prefetchListRules(Array.from({length:9},(_,i)=>"u"+i)).prefetch[0].urls.length,6,"four in view and two hovered at most");
  // R2-7: B站 serves /video/BV… at its slash form and answers the bare one with a 301 (292 ms measured): predicted
  // URLs and the click itself use the served form.
  assert.equal(spec.served("https://www.bilibili.com/video/BV14Bnz6GEzv?trackid=1"),"https://www.bilibili.com/video/BV14Bnz6GEzv/?trackid=1");
  assert.equal(spec.served("https://www.bilibili.com/video/BV14Bnz6GEzv"),"https://www.bilibili.com/video/BV14Bnz6GEzv/");
  assert.equal(spec.served("https://www.bilibili.com/zh-Hans/video/av170001#reply"),"https://www.bilibili.com/zh-Hans/video/av170001/#reply");
  for(const u of ["https://www.bilibili.com/video/BV14Bnz6GEzv/?a=1","https://www.bilibili.com/list/ml1?bvid=BV14Bnz6GEzv","https://www.bilibili.com/video/BV14Bnz6GEzvX","https://search.bilibili.com/video/BV14Bnz6GEzv"])
    assert.equal(spec.served(u),u,u);
  const bare="https://www.bilibili.com/video/BV1aa411c7mD?trackid=x";
  assert.equal(spec.predictUrl(bare,data),"https://www.bilibili.com/video/BV1aa411c7mD/?trackid=x&spm_id_from=333.1007.tianma.1-1-1.click");
  assert.equal(spec.predictUrl(bare+"&spm_id_from=1",data),"https://www.bilibili.com/video/BV1aa411c7mD/?trackid=x&spm_id_from=1");
  // Where the click goes: the prerender, else a prefetched copy, else the served form; '' leaves the link alone.
  const pre=spec.predictUrl(bare,data), clicked=bare+"&spm_id_from=333.1007.tianma.1-1-1.click";
  assert.equal(spec.aimFor(clicked,[[pre,500]]),pre);
  assert.equal(spec.aimFor(clicked,[["",0],[pre,500]]),pre,"a prefetched copy when nothing is prerendered");
  assert.equal(spec.aimFor(clicked,[]),spec.served(clicked),"no copy: just no redirect");
  assert.equal(spec.aimFor(pre,[[pre,500]]),"","already the prerendered URL");
  assert.equal(spec.aimFor("https://www.bilibili.com/video/BV1aa411c7mD/",[]),"");
  assert.equal(spec.aimFor(clicked.replace("BV1aa411c7mD","BV1bb411c7mD"),[[pre,500]]),spec.served(clicked.replace("BV1aa411c7mD","BV1bb411c7mD")),"another video is never aimed at the copy");
  assert.equal(spec.aimFor(clicked+"&t=30",[[pre,500]]),spec.served(clicked+"&t=30"),"a resume time the copy does not have");
  const same=spec.sameNavigation;
  assert.ok(same(href+"&spm_id_from=333.1007.tianma.1-1-1.click",href),"B站 tagged the link after the prerender began");
  assert.ok(same(href,spec.served(href)),"the slash B站 redirects to is the same page");
  assert.ok(same(href+"&spm_id_from=333.1007.tianma.2-1-1.click",href+"&spm_id_from=333.1007.tianma.1-1-1.click"),"another spm value");
  assert.ok(same(href+"&t=8&spm_id_from=1",href+"&t=7&spm_id_from=1"),"the inline preview's resume time moved on 1 s");
  assert.ok(same(href+"&t=9",href+"&t=7"));
  assert.ok(!same(href+"&t=10",href+"&t=7"),"3 s is a different place in the video, unless the press lasted that long");
  assert.ok(same(href+"&t=10",href+"&t=7",spec.driftFor(3000)),"a 3 s press: the preview played 3 s more");
  assert.equal(spec.driftFor(0),2);assert.equal(spec.driftFor(2500),4);assert.equal(spec.driftFor(60000),spec.LIMITS.maxDrift);
  assert.ok(!same(href+"&t=30",href+"&t=7",spec.driftFor(60000)),"never more than maxDrift");
  assert.ok(!same(href+"&t=6",href+"&t=7"),"never later than the reader saw");
  assert.ok(!same(href+"&t=6",href),"a resume time the prerender does not have");
  assert.ok(!same(href.replace("BV14Bnz6GEzv","BV1XnsT6uE58"),href));
  assert.ok(!same(href+"&p=2",href));
  assert.ok(!same("not a url",href));
});

test("speculate: preconnect hosts from the C2 scoreboard",()=>{
  const now=Date.now();
  const board={v:1,at:now-1000,level:8,hosts:[{h:"evil.example.com",bps:1e9,okAt:now},{h:"upos-sz-mirrorcos.bilivideo.com",bps:9e6,okAt:now,failAt:0},{h:"bad host",bps:8e6},
    {h:"upos-sz-mirrorhw.bilivideo.com",bps:7e6,okAt:now-5000,failAt:now},{h:"upos-sz-mirrorbd.bilivideo.com",bps:7e6,okAt:now-25*3600e3},
    {h:"upos-sz-mirrorali.bilivideo.com",bps:6e6,okAt:now},{h:"upos-sz-mirrorcosb.bilivideo.com",bps:5e6},{h:"upos-hz-mirrorakam.akamaized.net",bps:4e6,okAt:now}]};
  assert.deepEqual(spec.preconnectHosts(JSON.stringify(board),now),["upos-sz-mirrorcos.bilivideo.com","upos-sz-mirrorali.bilivideo.com"],
    "only B站 mirrors, healthy, with a success inside 24 h");
  // The board's own `at` moves only with the thread level; the hosts' okAt decide.
  assert.deepEqual(spec.preconnectHosts(JSON.stringify({...board,at:now-30*24*3600e3}),now),["upos-sz-mirrorcos.bilivideo.com","upos-sz-mirrorali.bilivideo.com"]);
  assert.deepEqual(spec.preconnectHosts(JSON.stringify({...board,hosts:board.hosts.map(x=>({...x,okAt:now-25*3600e3}))}),now),[]);
  assert.deepEqual(spec.preconnectHosts("{",now),[]);
  assert.deepEqual(spec.preconnectHosts(null,now),[]);
  assert.equal(spec.chromeMajor({userAgentData:{brands:[{brand:"Not A Brand",version:"99"},{brand:"Chromium",version:"138"}]}}),138);
  assert.equal(spec.chromeMajor({userAgent:"Mozilla/5.0 Chrome/121.0.0.0 Safari/537.36"}),121);
});

test("speculate after a back/forward cache restore: nothing is speculated on the stale hover",()=>{
  const src=fs.readFileSync(path.join(SRC,"speculate.js"),"utf8");
  // Leaving for the cache takes every rule and the prerender out; coming back holds until real input.
  assert.match(src,/root\.addEventListener\('pagehide', park\)/);
  assert.match(src,/root\.addEventListener\('pageshow', park\)/);
  assert.match(src,/if \(!e\.persisted\) return;\s*held = true;\s*stopPrerender\(\);/);
  // The homepage's own hold (home-enhancer.js, html[data-btr-hover-hold]) also keeps hovers from starting anything.
  assert.match(src,/const hoverHeld = \(\) => held \|\| doc\.documentElement\.hasAttribute\('data-btr-hover-hold'\);/);
  assert.match(src,/if \(hoverHeld\(\) \|\|/);
});

test("speculate: a theme or sign-in change drops every copy, which a later task fetches again",()=>{
  const m=spec.cookiesMoved,seen={theme:true,signedIn:true};
  const ch=(...c)=>({changed:c,deleted:[]}),del=(...c)=>({changed:[],deleted:c});
  assert.deepEqual(m(seen,ch({name:"theme_style",value:"light"})),{theme:false,signedIn:true},"switched to light");
  assert.equal(m(seen,ch({name:"theme_style",value:"dark"})),null,"the same theme written again");
  assert.deepEqual(m({theme:false,signedIn:true},del({name:"theme_style"})),null,"no cookie is B站's light");
  assert.deepEqual(m(seen,del({name:"DedeUserID"})),{theme:true,signedIn:false},"signed out");
  assert.equal(m(seen,ch({name:"buvid3",value:"x"},{name:"b_lsid",value:"y"})),null,"other cookies move nothing");
  assert.deepEqual(m(null,ch({name:"theme_style",value:"dark"})),{theme:true},"before the first read: dropped");
  const src=fs.readFileSync(path.join(SRC,"speculate.js"),"utf8");
  const body=src.slice(src.indexOf("function refetch()"),src.indexOf("/* ---------------- start"));
  // Withdrawn now; put back a task later (in the same task Chrome keeps the copy drawn with the old cookie).
  assert.match(body,/stopPrerender\(\);[\s\S]*prefetchEl\?\.remove\(\);\s*prefetchEl = null;\s*prefetchKey = '';/);
  assert.match(body,/setTimeout\(syncPrefetch, LIMITS\.refetchGap\)/);
  assert.ok(spec.LIMITS.refetchGap>0);
  assert.match(body,/if \(s\.pending\) \{ s\.pending = false; save\(s\); \}/,"not counted as a press Chrome refused");
  assert.match(src,/store\.addEventListener\('change'/);
});
