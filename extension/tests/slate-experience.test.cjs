const test = require('node:test');
const assert = require('node:assert/strict');
const {spring, rubber, displacement} = require('../src/slate-material.js');
const {project, activeEdges, eligible, overBudget} = require('../src/slate-light.js');
const {route, groupOf} = require('../src/slate-surface.js');
const {settings} = require('../src/slate-core.js');
const {cinemaFrame, cinemaPose} = require('../src/slate-watch-core.js');
const {build} = require('../src/slate-palette-core.js');
const {withoutLanguage} = require('../src/bilibili-site.js');

test('an interrupted sheet inherits its position and velocity at 60, 120 and 240 Hz', () => {
  for (const hz of [60, 120, 240]) {
    for (let frame = 1; frame < .38 * hz; frame++) {
      const {x, v} = spring(0, 0, 1, frame / hz);
      const turn = spring(x, v, 0, 0);
      assert.ok(Math.abs(turn.x - x) < 1e-8);
      assert.ok(Math.abs(turn.v - v) < 1e-8);
      const h = 1e-6;
      assert.ok(Math.abs((spring(x, v, 0, h).x - x) / h - v) < .001);
      const rest = spring(x, v, 0, .75);
      assert.ok(Math.abs(rest.x) < .00001);
      assert.ok(Math.abs(rest.v) < .0001);
    }
  }
});
test('drag follows the hand near zero, then resists without crossing its bound', () => {
  for (const limit of [16, 58]) {
    assert.ok(Math.abs(rubber(.001, limit) - .001) < 1e-6);
    let prev = 0;
    for (const d of [1, 4, 9, 16, 40, 80, 2048]) {
      const r = rubber(d, limit);
      assert.ok(r > prev && r < limit && r < d);
      assert.equal(rubber(-d, limit), -r);
      prev = r;
    }
  }
});
test('the glass map leaves the centre and the text area alone and bends opposite rims symmetrically', () => {
  for (const [w, h, scale, r] of [[412, 56, 1, 28], [768, 38, .66, 26], [900, 28, .5, 16]]) {
    const data = new Uint8ClampedArray(w * h * 4);
    displacement(data, w, h, scale, r);
    const p = (x,y) => [...data.slice((y*w+x)*4, (y*w+x)*4+4)];
    assert.deepEqual(p(w/2,h/2), [128,128,0,255]);
    const left = p(0, h/2), right = p(w-1,h/2), top = p(w/2,0), bottom = p(w/2,h-1);
    assert.ok(left[0]>128 && right[0]<128 && left[2]>135);
    assert.ok(top[1]>128 && bottom[1]<128 && top[2]>135);
    assert.equal(left[0]+right[0], 256);
    assert.equal(top[1]+bottom[1], 256);
    assert.ok(left[2]>p(3,h/2)[2]);
  }
});

function picture(colour) {
  const data = new Uint8ClampedArray(32*18*4);
  for (let y=0;y<18;y++) for (let x=0;x<32;x++) data.set([...colour(x,y),255], (y*32+x)*4);
  return data;
}
test('projected light keeps left and right colours, skipping black mattes in pairs only', () => {
  const pixels = picture((x,y) => x<2 || x>=30 || y<3 || y>=15 ? [0,0,0] : x<16 ? [245,20,17] : [21,79,248]);
  assert.deepEqual(activeEdges(pixels), {x:2,y:3});
  const out = new Uint8ClampedArray(10*6*4);
  project(pixels,out,1);
  assert.equal(out[0],255);
  assert.ok(out[2]<10 && out[3]>80);
  assert.ok(out[36]<10 && out[38]===255);
  assert.deepEqual(activeEdges(picture(x => x<5 ? [0,0,0] : [96,96,96])), {x:0,y:0});
});
test('the controls follow instantaneous bottom luminance while the surrounding light decays', () => {
  const out = new Uint8ClampedArray(240);
  const white=picture(()=>[255,255,255]), black=picture(()=>[0,0,0]);
  assert.ok(Math.abs(project(white,out,1)-1)<1e-6);
  assert.ok(out.every(v => v===255));
  assert.equal(project(black,out,.4),0);
  assert.equal(out[3],153);
  project(black,out,1);
  assert.ok(out.every(v=>v===0));
  const lightAbove=picture((_,y) => y<9 ? [255,255,255] : [16,16,16]);
  assert.ok(project(lightAbove,out,1)<.07);
});
test('the cover is the default, including on upgrade from an enabled legacy glow', () => {
  for (const old of [{}, {slateLight:true}, {slateLiveLight:'true'}]) {
    assert.equal(settings(old).slateLight,true);
    assert.equal(settings(old).slateLiveLight,false);
  }
  assert.equal(settings({slateLight:false}).slateLight,false);
  assert.equal(settings({slateLiveLight:true}).slateLiveLight,true);
});
test('video light respects the decoder surface size and stops after a slow read', () => {
  for (const dims of [[0,0],[1920,0],[NaN,1080],[3840,2160],[1921,1080],[1440,2560]]) assert.equal(eligible(...dims),false);
  for (const dims of [[1920,1080],[1080,1920],[1280,720]]) assert.equal(eligible(...dims),true);
  assert.equal(overBudget(1.99,3),false);
  assert.equal(overBudget(2,1.99),false);
  assert.equal(overBudget(2,2),true);
  assert.equal(overBudget(3.99,0),false);
  assert.equal(overBudget(4,0),true);
});
test('motion, light, immersion and the palette are independent of each other', () => {
  const s = settings({slateMotion:false,slateLight:false,slatePalette:true,slateImmersive:'off'});
  assert.equal(s.slateMotion,false);
  assert.equal(s.slateLight,false);
  assert.equal(s.slatePalette,true);
  assert.equal(s.slateImmersive,true);
  assert.equal(settings({slateImmersive:false}).slateLight,true);
});
test('automatic and pinned cinema fit the decoded picture, not the sending row or a 16:9 stage', () => {
  for (const [vw,vh] of [[1672,937],[970,886],[1080,574],[913,1098],[2072,933],[2560,1440]]) {
    for (const [width,height] of [[1920,1080],[3840,2160],[540,960],[1280,960],[1920,804],[720,720]]) {
      for (const size of ['auto','80','90']) {
        const {x,y,w,h,edge} = cinemaFrame(vw,vh,width,height,size);
        const ratio = size === 'auto' ? 1 : Number(size)/100;
        assert.ok(Math.abs(w*height/h-width) < 1e-7);
        assert.ok(Math.abs(2*x+w-vw) < 1e-7 && Math.abs(2*y+h-vh) < 1e-7);
        assert.ok(Math.abs(Math.max(w/(vw-2*edge),h/(vh-2*edge))-ratio) < 1e-7);
        for (const [boxW,boxH] of [[1214,683],[1624,783],[865,486.5625]]) {
          const {zoom,trimX,trimY} = cinemaPose({w,h},boxW,boxH);
          assert.ok(Math.abs((boxW-2*trimX)*zoom-w)<=1);
          assert.ok(Math.abs((boxH-2*trimY)*zoom-h)<=1);
          assert.ok(!trimX || !trimY);
        }
      }
    }
  }
  assert.equal(cinemaFrame(0,0,1920,1080),null);
  assert.equal(cinemaPose(null,1214,683),null);
  assert.deepEqual(cinemaFrame(1672,937,0,NaN),cinemaFrame(1672,937,16,9));
});
test('the cinema preference recognises only stable uncropped presets', () => {
  for (const s of [true,0,-1,190,'400%','fill','auto',null]) assert.equal(settings({slateCinemaSize:s}).slateCinemaSize,'auto');
  for (const s of ['80','90']) assert.equal(settings({slateCinemaSize:s}).slateCinemaSize,s);
});
test('mainland browsing, collections, theatre and reader routes choose one local stylesheet', () => {
  const pages = [
    ['www','/v/popular/all/','popular','browse'],['www','/v/popular/rank/all','rank','browse'],
    ['www','/v/knowledge/','channel','browse'],['www','/anime/','catalog','browse'],
    ['www','/movie/','catalog','browse'],['www','/cheese/','course','browse'],
    ['search','/all','search','browse'],['t','/','activity','library'],
    ['www','/history','history','library'],['www','/watchlater/','later','library'],
    ['space','/2/video','space','library'],['space','/2/favlist','fav','library'],
    ['space','/2/relation/follow','follow','library'],['www','/list/watchlater','playlist','theatre'],
    ['www','/bangumi/play/ep1','episode','theatre'],['www','/bangumi/media/md1/','media','theatre'],
    ['live','/','live','theatre'],['live','/blanc/25','room','theatre'],
    ['www','/read/home','article','reader'],['www','/read/cv33','reader','reader'],
    ['www','/opus/2','opus','reader'],['t','/237','opus','reader']
  ];
  for (const [sub,path,name,group] of pages) {
    const host = sub+'.bilibili.com';
    assert.equal(route(host,withoutLanguage(path)),name,host+path);
    assert.equal(route(host,withoutLanguage('/zh-Hans'+path)),name,host+path);
    assert.equal(groupOf(name),group);
  }
});
test('native home, studio, sign-in, account and payment are outside secondary layouts', () => {
  for (const path of ['/','/index.html','/video/BV17nytzBEL9/','/account/']) assert.equal(route('www.bilibili.com',path),'');
  for (const host of ['passport','account','pay','member']) assert.equal(route(host+'.bilibili.com','/history'),'');
});
test('the primary action follows Chinese playback terms and available player controls', () => {
  for (const [query,cmd] of [['电影模式','cinema'],['开影院模式','cinema'],['自动沉浸','immersion'],['影院大小','cinemaSize'],['画面大小','cinemaSize'],['环境光','glow'],['切换深色','dark']]) {
    const model=build({kind:'watch',has:{cinema:true,lighting:true},query});
    assert.equal(model.rows[model.active].cmd,cmd,query);
  }
  const episode=build({kind:'other',query:'退出影院',has:{cinema:true,wide:true}});
  assert.equal(episode.rows[episode.active].title,'退出影院模式');
  const library=build({kind:'other',query:'电影模式',has:{}});
  assert.equal(library.rows[library.active].type,'link');
});

test('small fluctuations across a luminance threshold do not pulse the controls', () => {
  const {glassBand} = require('../src/slate-light.js');
  let band = glassBand(.45,-1);
  assert.equal(band,2);
  for (let i=0; i<60; ++i) {
    band = glassBand(i%2===0 ? .514 : .491, band);
    assert.equal(band,2);
  }
  assert.equal(glassBand(.56,band),3);
  assert.equal(glassBand(.49,3),3);
  assert.equal(glassBand(0,5),0);
  assert.equal(glassBand(1,0),5);
});
test('only excerpt placeholders and raw link runs are abbreviated, preserving the reading text', () => {
  const {excerpt} = require('../src/slate-excerpts.js');
  assert.equal(excerpt('原来的摘要。'),null);
  assert.equal(excerpt('[图片] [图片] [图片]'),'图文');
  assert.equal(excerpt('[图片] 新片速览 [图片] 今日上映。'),'新片速览 今日上映。');
  assert.equal(excerpt('https://www.bilibili.com/read/cv123 https://www.bilibili.com/read/cv123'),'www.bilibili.com');
  assert.equal(excerpt('https://www.bilibili.com/read/cv123 上文的后续'),'上文的后续');
});

test('cover playback schedules no sampling, and a real-time request yields on interaction, 4K and slow reads', () => {
  const fs = require('node:fs'), vm = require('node:vm'), path = require('node:path');
  const source = fs.readFileSync(path.join(__dirname, '../src/slate-light.js'), 'utf8');
  const timers = new Map(), events = new Map(), videoEvents = new Map();
  let active, observe, changed, onFrame, t = 0, serial = 0, reads = 0, canvases = 0, cost = 1, dropped = 0;
  const flags = new Set(['data-btr-studio']);
  const prefs = {...settings({}), slateImmersive:false};
  const doc = {
    documentElement: {hasAttribute: k => flags.has(k)}, addEventListener() {}, getElementById() {}, querySelector() {},
    createElement(tag) {
      assert.equal(tag,'canvas'); canvases++;
      return {setAttribute() {}, remove() {}, getContext: () => ({
        createImageData: (w,h) => ({data:new Uint8ClampedArray(w*h*4)}),
        drawImage() { reads++; t += cost; }, getImageData: () => ({data:picture(()=>[200,150,120])}), putImageData() {}
      })};
    }
  };
  const ui = {reduced:{addEventListener() {}}, effects:{}};
  const video = {videoWidth:1920, videoHeight:1080, readyState:4, isConnected:true, paused:false,
    addEventListener: (k,f) => videoEvents.set(k,f), closest: () => null,
    requestVideoFrameCallback(f) { onFrame=f; return ++serial; }, cancelVideoFrameCallback() { onFrame=null; },
    getVideoPlaybackQuality: () => ({droppedVideoFrames:dropped})};
  const layer = {isConnected:true, dataset:{}, toggleAttribute() {}, removeAttribute() {}, querySelector() {}, append() {}};
  const world = {__BTR_UI__:ui, __BTR_SLATE__:{active:()=>true, moving:()=>true, kind:'watch', settings:prefs, on: f => { changed=f; }},
    __BTR_SLATE_WATCH__:{observeMedia: f => { active=f; }}, document:doc, performance:{now:()=>t}, AbortController,
    matchMedia:()=>({matches:false,addEventListener() {}}), addEventListener:(k,f)=>events.set(k,f),
    IntersectionObserver:class {constructor(f) { observe=f; } observe() {} disconnect() {}},
    clearTimeout: id=>timers.delete(id), setTimeout(f,ms) { timers.set(++serial,{f,ms}); return serial; }};
  vm.runInNewContext(source,world);
  const next = () => {
    assert.equal(timers.size,1);
    const [id,x]=[...timers][0];
    timers.delete(id);t+=x.ms;x.f();
    if (onFrame) { const f=onFrame; onFrame=null; f(t); }
    return x.ms;
  };
  active(video,layer,'a');observe([{target:video,isIntersecting:true}]);
  for (let i=0;i<4;i++) { videoEvents.get('playing')(); videoEvents.get('resize')(); }
  assert.deepEqual([timers.size,reads,canvases],[0,0,0]);
  prefs.slateLiveLight=true;changed();
  flags.delete('data-btr-studio');events.get('btr-studio-change')();
  assert.equal(timers.size,0);
  flags.add('data-btr-studio');events.get('btr-studio-change')();
  assert.equal(next(),2100); assert.equal(reads,1); assert.equal(ui.effects.lightSource(),'live');
  events.get('pointermove')({type:'pointermove',timeStamp:t});
  assert.equal(next(),280); assert.equal(reads,1);
  next();assert.equal(reads,2);
  video.videoWidth=3840; video.videoHeight=2160; videoEvents.get('resize')();
  assert.equal(timers.size,0);assert.equal(ui.effects.lightSource(),'large');
  video.videoWidth=1280;video.videoHeight=720;videoEvents.get('resize')();
  cost=6; next(); assert.equal(ui.effects.lightSource(),'cover');
  video.paused=true;videoEvents.get('pause')();video.paused=false;videoEvents.get('play')();
  assert.equal(timers.size,0);
  prefs.slateLiveLight=false;changed();prefs.slateLiveLight=true;changed();
  cost=1;next();assert.equal(ui.effects.lightSource(),'live');
  dropped++;next();
  assert.equal(timers.size,0);assert.equal(reads,4);
  assert.equal(ui.effects.lightSource(),'cover');
  active(video,layer,'b');observe([{target:video,isIntersecting:true}]);
  assert.equal(next(),2100);assert.equal(ui.effects.lightSource(),'live');
  video.paused=true;videoEvents.get('pause')();assert.equal(timers.size,0);
  assert.equal(layer.dataset.frameLight,'paused');
});

test('a stale cover fade never overwrites the current video or a custom accent', () => {
  const src = require('node:fs').readFileSync(require('node:path').join(__dirname,'../src/slate-watch.js'),'utf8');
  const fn = src.slice(src.indexOf('let swapT = 0;'),src.indexOf('const accentOf = globalThis.'));
  let swap = false, picker = false, tone = 'A', run = null;
  const html = {getAttribute:()=>picker?'custom':'auto',setAttribute:()=>{swap=true;},removeAttribute:()=>{swap=false;},
    style:{getPropertyValue:()=>tone,setProperty:(_,v)=>{tone=v;}}};
  const [paint,leave,replace] = new Function('html','setTimeout','clearTimeout','matchMedia',
    "let on=true, cover='cover', videoKey='one';"+fn+";return [v=>swapPalette({'--sl-amb-c1':v}),cancelPalette,()=>videoKey='two'];")(
      html,f=>{run=f;return 1;},()=>{run=null;},()=>({matches:false}));
  paint('B');assert.ok(swap);paint('A');assert.equal(run,null);assert.ok(!swap);
  paint('B');picker=true;run();assert.equal(tone,'A');assert.ok(!swap);
  picker=false;paint('C');replace();run();assert.equal(tone,'A');
  paint('D');run();assert.equal(tone,'D');
  paint('E');leave();assert.equal(run,null);assert.ok(!swap);
});
