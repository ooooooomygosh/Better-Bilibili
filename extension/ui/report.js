'use strict';
// 观看周报: reads the per-day statistics in chrome.storage.local (written only by the service worker; see
// stats-core.js for the layout, including the 2.8 `watchStats` blob that may not have been moved yet) and draws the week.
const $=id=>document.getElementById(id);
const ui=globalThis.__BTR_UI__,st=globalThis.__BTR_STATS_CORE__;
const SVG='http://www.w3.org/2000/svg',WD='一二三四五六日';
let loadSequence=0;
let raw={},data=null,cfg=st.settings({}),offset=0,view=null,shareView=null;
const pad=n=>String(n).padStart(2,'0');
// "1h05m" / "38m": compact labels for bars and tiles; full sentences use st.fmt.
const short=sec=>{const m=Math.round(sec/60);return m<60?`${m}m`:`${Math.floor(m/60)}h${m%60?pad(m%60)+'m':''}`;};
const md=key=>{const[,mo,d]=key.split('-').map(Number);return `${mo}月${d}日`;};
const el=(tag,cls,text)=>{const n=document.createElement(tag);if(cls)n.className=cls;if(text!=null)n.textContent=text;return n;};
const svg=(tag,attrs={},text)=>{const n=document.createElementNS(SVG,tag);for(const[k,v]of Object.entries(attrs))n.setAttribute(k,v);if(text!=null)n.textContent=text;return n;};

async function load(){
 const sequence=++loadSequence;
 const now=Date.now(),[items,s,rc]=await Promise.all([chrome.storage.local.get(st.storageKeys(now)),chrome.storage.sync.get(st.defaults),chrome.storage.sync.get({enabled:true,strategy:'auto',sbEnabled:true,glassIntensity:'frosted'})]);
 runtimeCfg=rc;document.documentElement.dataset.btrGlass=delight?delight.normalizeGlassIntensity(rc.glassIntensity):'frosted';
 if(sequence!==loadSequence)return;
 raw=items;data=st.assemble(raw,now);cfg=st.settings(s);readWeekHash();render();
}

function readWeekHash(){
 const requested=location.hash.slice(1),current=st.weekKey(Date.now());
 if(st.weekKey(requested)!==requested||requested>current){offset=0;return;}
 // Calendar weeks can include a DST change; round the timestamp difference to weeks.
 const n=Math.round((new Date(requested+'T12:00:00')-new Date(current+'T12:00:00'))/(7*86400000));
 offset=Math.max(-(st.WEEKS_KEPT-1),Math.min(0,n));
}
readWeekHash();
addEventListener('hashchange',()=>{readWeekHash();if(data)render();});
function selectWeek(next){
 offset=Math.max(-(st.WEEKS_KEPT-1),Math.min(0,next));
 history.replaceState(null,'',location.pathname+(offset?'#'+st.addDays(st.weekKey(Date.now()),offset*7):''));render();
}
function compute(){
 const now=Date.now(),wk=st.addDays(st.weekKey(now),7*offset),cur=offset===0,today=cur?(new Date(now).getDay()+6)%7:6;
 const prevWk=st.addDays(wk,-7),W=st.week(data,wk,today),Pfull=st.week(data,prevWk,6);
 // In-progress days are excluded on BOTH sides. A half-finished Sunday must not be
 // compared to last Sunday's full day and presented as a fall in viewing.
 const upto=cur?today-1:6,compared=st.week(data,wk,upto),P=st.week(data,prevWk,upto);
 const cmp=st.compare(compared,P,cur);
 if(cur)cmp.text=today===0?'本周刚开始，明天再比较完整日的观看时长':`截至昨天，${cmp.text}`;
 return {wk,cur,today,W,P,Pfull,cmp};
}

function render(){
 const previous=view;
 const v=view=compute(),{W,P,Pfull,cmp,cur,today}=v;
 const changedWeek=previous?.wk!==v.wk;
 if(changedWeek)$('tip').hidden=true;
 $('range').textContent=`${offset===0?'本周':offset===-1?'上周':`${-offset} 周前`} · ${st.range(v.wk)}`;
 $('current').hidden=cur;$('paused').hidden=cfg.statsEnabled;$('exportCSV').disabled=!W.seconds;
 $('prev').disabled=offset<=-(st.WEEKS_KEPT-1);$('next').disabled=offset>=0;
 const empty=!W.seconds&&!Pfull.seconds;
 document.body.classList.toggle('is-empty',empty);$('empty').hidden=!empty;$('share').disabled=empty;
 if(empty){
  $('emptyTitle').textContent=cfg.statsEnabled?(cur?'这周还没有观看记录':'这一周没有观看记录'):'观看统计已关闭';
  $('emptyText').textContent=cfg.statsEnabled?'在 B 站看视频时会自动记录真实播放时长（只存在这台电脑上）。看满 1 分钟，这里就会出现你的周报。':'在设置里打开「观看统计」后，B 站上的真实播放时长会记在这台电脑上，每周一份周报。';
  return;
 }
 $('label').textContent=cur?(today<6?'本周到目前为止':'本周观看'):offset===-1?'上周观看':'这一周观看';
 const minutes=Math.floor(W.seconds/60),hoursSeen=Math.floor(minutes/60);
 const number=ui.effects.numerals;
 if(hoursSeen)number($('total'),hoursSeen,'小时',minutes%60,'分');
 else number($('total'),minutes,'分钟');
 $('line').textContent=cmp.text;
 const span=cur?'上周同期（不含今天）':'上周';
 $('delta').textContent=P.seconds?`${cmp.mood==='flat'?'≈':cmp.delta<0?'↓':'↑'} ${Math.abs(cmp.pct)}% · ${span} ${st.fmt(P.seconds)}`:'';
 number($('videos'),W.videos,'个视频');
 number($('avg'),short(W.seconds/(today+1)));
 const li=W.longest?W.days.findIndex(d=>d.key===W.longest.key):-1;
 if(li>=0)number($('longest'),'周'+WD[li],short(W.longest.seconds));
 else number($('longest'),'—');
 number($('brakes'),W.brakes,'次');
 // Storage updates during playback should leave unrelated charts, focus,
 // and tooltip state alone. A changed week always refreshes the labels.
 const diff=(a,b)=>changedWeek||JSON.stringify(a)!==JSON.stringify(b);
 if(diff(previous?.W.days,W.days)||diff(previous?.Pfull.days,Pfull.days)||today!==previous?.today)bars(v,changedWeek);
 if(diff(previous?.W.ups,W.ups))ups(W,changedWeek);
 if(diff(previous?.W.hours,W.hours))hours(W);
 renderDelight(v);
}

function bars({W,Pfull,cur,today},changedWeek){
 const box=$('bars'),w=640,h=230,L=40,B=30,T=24,gw=(w-L)/7,bw=Math.min(21,gw*.3);
 const focusIndex=[...box.querySelectorAll('.hit')].indexOf(document.activeElement);
 box.classList.toggle('enter',changedWeek);
 const top=Math.max(3600,...W.days.map(d=>d.seconds),...Pfull.days.map(d=>d.seconds));
 const hrs=Math.ceil(top/3600),step=hrs>6?2:1,maxS=Math.ceil(hrs/step)*step*3600,y=s=>T+(h-T-B)*(1-s/maxS);
 const s=svg('svg',{viewBox:`0 0 ${w} ${h}`,role:'img','aria-label':`每天观看时长：${W.days.map((d,i)=>`周${WD[i]} ${st.fmt(d.seconds)}`).join('，')}`});
 const defs=svg('defs'),gr=svg('linearGradient',{id:'r-grad',x1:0,y1:0,x2:0,y2:1});gr.append(svg('stop',{offset:0,'stop-color':'#ff8cae'}),svg('stop',{offset:1,'stop-color':'#fb7299'}));defs.append(gr);s.append(defs);
 const g=svg('g',{class:'grid'});
 for(let k=0;k<=maxS/3600;k+=step){g.append(svg('line',{x1:L,x2:w,y1:y(k*3600),y2:y(k*3600)}),svg('text',{x:L-8,y:y(k*3600)+4,'text-anchor':'end'},`${k}h`));}
 s.append(g);
 // A 4px-rounded top, square at the baseline.
 const bar=(x,s0,cls)=>{const top=y(s0),bh=y(0)-top,r=Math.min(4,bh);return svg('path',{class:cls,d:`M${x},${y(0)}V${top+r}Q${x},${top} ${x+r},${top}H${x+bw-r}Q${x+bw},${top} ${x+bw},${top+r}V${y(0)}Z`});};
 W.days.forEach((d,i)=>{
  const cx=L+gw*i+gw/2,future=cur&&i>today,pd=Pfull.days[i];
  const hit=svg('rect',{class:'hit',x:L+gw*i,y:T-14,width:gw,height:h-T,tabindex:0,'aria-label':`周${WD[i]} ${md(d.key)}：本周 ${st.fmt(d.seconds)}，上周 ${st.fmt(pd.seconds)}`});
  const hl=svg('rect',{class:'hl',x:L+gw*i+4,y:T-14,width:gw-8,height:h-T-B+14,rx:10});
  s.append(hl);
  if(pd.seconds>0)s.append(bar(cx-bw-1,pd.seconds,'last'));
  if(!future&&d.seconds>0){const mark=bar(cx+2,d.seconds,'cur top');mark.style.animationDelay=`${i*25}ms`;s.append(mark);if(d.seconds>=60)s.append(svg('text',{class:'val',x:cx+1+bw/2,y:y(d.seconds)-7,'text-anchor':'middle'},short(d.seconds)));}
  if(future)s.append(svg('rect',{class:'future',x:cx+1,y:y(0)-18,width:bw,height:18,rx:4}));
  s.append(svg('text',{class:`day${cur&&i===today?' today':''}`,x:cx,y:h-8,'text-anchor':'middle'},cur&&i===today?'今天':`周${WD[i]}`));
  s.append(hit); // On top of the bars, so the whole column is the hover target.
  const show=()=>{hl.classList.add('on');const t=$('tip'),r=box.getBoundingClientRect(),pr=box.parentElement.getBoundingClientRect(),k=r.width/w;
   t.replaceChildren(el('b',null,`周${WD[i]} · ${md(d.key)}`),el('span',null,future?'还没到':`本周 ${st.fmt(d.seconds)} · ${d.videos} 个视频`),el('br'),el('span',null,`上周 ${st.fmt(pd.seconds)}`));
   t.hidden=false;
   const half=t.offsetWidth/2+8;
   t.style.left=`${Math.max(half,Math.min(pr.width-half,r.left-pr.left+cx*k))}px`;
   t.style.top=`${r.top-pr.top+Math.min(y(Math.max(d.seconds,pd.seconds)),y(0)-20)*k-12}px`;};
  const hide=()=>{hl.classList.remove('on');$('tip').hidden=true;};
  hit.addEventListener('pointerenter',show);hit.addEventListener('pointerleave',hide);hit.addEventListener('focus',show);hit.addEventListener('blur',hide);
 });
 $('tip').hidden=true;
 box.replaceChildren(s);
 if(focusIndex>=0)box.querySelectorAll('.hit')[focusIndex]?.focus({preventScroll:true});
}

function ups(W,changedWeek){
 const ol=$('ups');
 const active=ol.contains(document.activeElement)?document.activeElement.href:'';
 ol.classList.toggle('enter',changedWeek);
 ol.replaceChildren();
 if(!W.ups.length){ol.append(el('li','none','这周还没认出 UP 主。番剧、直播或页面上没有 UP 主信息时不记录。'));return;}
 const max=W.ups[0].seconds||1;
 W.ups.forEach((u,i)=>{
  const li=el('li'),a=el('a','name',u.name);a.href=`https://space.bilibili.com/${u.mid}`;a.target='_blank';a.rel='noopener';
  const bar=el('div','bar'),fill=el('i');fill.style.width=`${Math.max(4,u.seconds/max*100)}%`;fill.style.animationDelay=`${i*60}ms`;bar.append(fill);
  li.append(el('span','rank',String(i+1)),a,el('span','t',st.fmt(u.seconds)),bar);ol.append(li);if(active&&active===a.href)a.focus({preventScroll:true});
 });
}

const MOODS=[[0,6,'深夜'],[6,12,'早晨'],[12,18,'午后'],[18,22,'晚间'],[22,24,'夜间']];
function hours(W){
 const box=$('hours'),max=Math.max(...W.hours)||1;box.replaceChildren();
 W.hours.forEach((v,h)=>{const i=el('i'),b=el('b');b.style.opacity=v?String(Math.max(.12,v/max)):'0';i.title=`${h}:00–${h+1}:00 · ${st.fmt(v)}`;i.append(b);box.append(i);});
 const p=W.peakHour;$('peak').textContent=p>=0?`最常在 ${p}:00–${p+1}:00 看 · ${MOODS.find(([a,b])=>p>=a&&p<b)[2]}`:'';
 box.setAttribute('aria-label',p>=0?`观看最多的时段：${p} 点到 ${p+1} 点`:'没有记录');
}

/* ---------- share card: 1080 × 1440 PNG ---------- */
function drawCard(cv,hide){
 const {W,P,Pfull,cmp,cur,today,wk}=shareView||view,c=cv.getContext('2d'),w=1080,h=1440,F=ui.FONT;
 const font=(wt,px)=>{c.font=`${wt} ${px}px ${F}`;};
 const rr=(x,y,ww,hh,r)=>{c.beginPath();c.roundRect(x,y,ww,hh,r);};
 c.clearRect(0,0,w,h);c.letterSpacing='0px';c.textAlign='left';c.textBaseline='alphabetic';
 const g=c.createLinearGradient(0,0,w*.65,h);g.addColorStop(0,'#1a2035');g.addColorStop(.55,'#59366a');g.addColorStop(1,'#843152');c.fillStyle=g;c.fillRect(0,0,w,h);
 const edge=c.createRadialGradient(1050,40,0,1050,40,650);edge.addColorStop(0,'rgba(252,132,161,.62)');edge.addColorStop(1,'rgba(252,132,161,0)');c.fillStyle=edge;c.fillRect(0,0,w,h);

 c.fillStyle='#ffe3ec';font(800,26);c.letterSpacing='5px';c.fillText('BILITHROTTLE · 哔哩节流阀',90,126);c.letterSpacing='0px';
 c.fillStyle='#fff';font(800,74);c.fillText('我的 B 站观看周报',86,222);
 c.fillStyle='rgba(255,255,255,.9)';font(500,34);c.fillText(`${st.range(wk)}${cur&&today<6?' · 截至今天':''}`,90,282);
 // White card
 c.save();c.shadowColor='rgba(110,30,70,.28)';c.shadowBlur=60;c.shadowOffsetY=24;c.fillStyle='#fff';rr(60,336,960,994,48);c.fill();c.restore();
 const X=120,R=960;
 c.fillStyle='#606675';font(600,32);c.fillText(cur?(today<6?'本周到目前为止':'本周看了'):'这一周看了',X,430);
 // Big total, numbers dark, units pink
 const m=Math.floor(W.seconds/60),parts=m>=60?[[String(Math.floor(m/60)),1],['小时',0],[String(m%60),1],['分',0]]:[[String(m),1],['分钟',0]];
 const measure=parts.reduce((width,[text,numeric])=>{font(numeric?760:640,numeric?176:56);return width+c.measureText(text).width+(numeric?6:22);},0);
 const factor=Math.min(1,(R-X+16)/measure);
 let x=X-6;for(const[t,num]of parts){c.fillStyle=num?'#171922':'#b42459';font(num?760:640,(num?176:56)*factor);c.fillText(t,x,602);x+=c.measureText(t).width+(num?6:22)*factor;}
 // Delta pill
 if(P.seconds){
  const t=`${cmp.mood==='flat'?'≈':cmp.delta<0?'↓':'↑'} ${Math.abs(cmp.pct)}%   ${cur?'上周同期（不含今天）':'上周'} ${st.fmt(P.seconds)}`;
  font(700,30);const tw=c.measureText(t).width;c.fillStyle='rgba(251,114,153,.13)';rr(X,640,tw+48,58,29);c.fill();c.fillStyle='#aa2356';c.fillText(t,X+24,680);
 }
 // One-liner, shrunk to fit
 let px=38;font(800,px);while(c.measureText(cmp.text).width>R-X&&px>20){px-=2;font(800,px);}
 c.fillStyle='#18191c';c.fillText(cmp.text,X,786);
 // Mini bar chart: this week (pink) next to last week (grey)
 const top=Math.max(1,...W.days.map(d=>d.seconds),...Pfull.days.map(d=>d.seconds)),bt=850,bb=1040,gw=(R-X)/7,bw=34;
 c.strokeStyle='#eceef0';c.lineWidth=2;c.beginPath();c.moveTo(X,bb+1);c.lineTo(R,bb+1);c.stroke();
 W.days.forEach((d,i)=>{
  const cx=X+gw*i+gw/2,pd=Pfull.days[i],hb=s=>Math.max(s>0?8:0,(bb-bt)*s/top);
  if(pd.seconds){c.fillStyle='#e9ebee';const hh=hb(pd.seconds);rr(cx-bw-3,bb-hh,bw,hh,[8,8,0,0]);c.fill();}
  if(d.seconds&&!(cur&&i>today)){const gg=c.createLinearGradient(0,bb-hb(d.seconds),0,bb);gg.addColorStop(0,'#ff8cae');gg.addColorStop(1,'#fb7299');c.fillStyle=gg;const hh=hb(d.seconds);rr(cx+3,bb-hh,bw,hh,[8,8,0,0]);c.fill();}
  c.fillStyle=cur&&i===today?'#fb7299':'#61666d';font(cur&&i===today?800:500,28);c.textAlign='center';c.fillText(cur&&i===today?'今天':WD[i],cx,1088);c.textAlign='left';
 });
 font(500,22);c.fillStyle='#606675';c.textAlign='right';c.fillText('上周',R,bt-14);let lx=R-c.measureText('上周').width-30;c.fillStyle='#e9ebee';rr(lx,bt-32,18,18,4);c.fill();
 c.fillStyle='#606675';c.fillText('本周',lx-14,bt-14);lx-=14+c.measureText('本周').width+28;c.fillStyle='#fb7299';rr(lx,bt-32,18,18,4);c.fill();c.textAlign='left';
 // Stats row
 c.fillStyle='#eceef0';c.fillRect(X,1124,R-X,2);
 const li=W.longest?W.days.findIndex(d=>d.key===W.longest.key):-1;
 const cells=[[`${W.videos}`,' 个','看了视频'],[li>=0?`周${WD[li]}`:'—','',li>=0?`最长一天 · ${short(W.longest.seconds)}`:'最长一天'],[`${W.brakes}`,' 次','踩刹车']];
 cells.forEach(([v,u,l],i)=>{const cx=X+(R-X)/3*i;c.fillStyle='#18191c';font(800,52);c.fillText(v,cx,1200);const vw=c.measureText(v).width;c.fillStyle='#61666d';font(600,28);c.fillText(u,cx+vw,1200);c.fillStyle='#606675';font(500,24);c.fillText(l,cx,1240);});
 // Top UP
 const up=W.ups[0];c.fillStyle='#fff4f8';rr(X-4,1262,R-X+8,48,24);c.fill();
 font(600,26);c.fillStyle='#aa2356';const lead='最常看的 UP';c.fillText(lead,X+18,1295);const lw=c.measureText(lead).width;
 c.fillStyle='#18191c';font(700,26);let name=hide?'已隐藏':up?up.name:'暂无';
 const tail=!hide&&up?`  ·  ${st.fmt(up.seconds)}`:'',room=R-X-lw-60;while(c.measureText(name+tail).width>room&&name.length>1)name=name.slice(0,-2)+'…';
 c.fillText(name+tail,X+lw+42,1295);
 // Footer
 c.fillStyle='rgba(255,255,255,.92)';font(600,26);c.textAlign='center';c.fillText('哔哩节流阀 BiliThrottle · github.com/ooooooomygosh/Better-Bilibili',w/2,1396);c.textAlign='left';
}
const blob=cv=>new Promise((res,rej)=>cv.toBlob(b=>b?res(b):rej(new Error('生成图片失败')),'image/png'));
const shareSay=(t,k)=>ui.flash($('shareMsg'),t,k);
let before=null;
function openShare(){shareView=structuredClone(view);before=document.activeElement;$('shareBack').hidden=false;$('shareMsg').textContent='';$('shareTextFallback').hidden=true;drawCard($('card'),$('hideUps').checked);document.querySelector('main').inert=true;document.querySelector('header').inert=true;$('download').focus();
 ui.animate($('shareBack').firstElementChild,[{opacity:0,transform:'translateY(10px) scale(.98)'},{opacity:1,transform:'none'}],{duration:ui.MOTION.mid});}
function closeShare(){$('shareBack').hidden=true;document.querySelector('main').inert=false;document.querySelector('header').inert=false;before?.focus?.();shareView=null;}
$('share').onclick=openShare;$('closeShare').onclick=closeShare;
$('shareBack').addEventListener('click',e=>{if(e.target===$('shareBack'))closeShare();});
document.addEventListener('keydown',e=>{
 if($('shareBack').hidden)return;
 if(e.key==='Escape'){e.preventDefault();closeShare();}
 if(e.key==='Tab'){
  const items=[...$('shareBack').querySelectorAll('button,input,textarea')].filter(n=>!n.disabled&&!n.hidden),first=items[0],last=items.at(-1);
  if(e.shiftKey&&document.activeElement===first){e.preventDefault();last.focus();}
  else if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first.focus();}
 }
});
$('hideUps').onchange=()=>{try{localStorage.setItem('btr-report-hide-v2',$('hideUps').checked?'1':'0');}catch(_){}drawCard($('card'),$('hideUps').checked);$('shareTextFallback').hidden=true;$('shareTextFallback').value='';};
$('hideUps').checked=true;
try{$('hideUps').checked=localStorage.getItem('btr-report-hide-v2')!=='0';}catch(_){}
$('download').onclick=async()=>{try{const wk=(shareView||view).wk,b=await blob($('card')),a=document.createElement('a');a.href=URL.createObjectURL(b);a.download=`哔哩节流阀-观看周报-${wk}.png`;a.click();setTimeout(()=>URL.revokeObjectURL(a.href),4000);shareSay('已开始下载。','ok');}catch(e){shareSay(e.message,'error');}};
$('copy').onclick=async()=>{
 try{if(!navigator.clipboard?.write||typeof ClipboardItem!=='function')throw new Error('unsupported');await navigator.clipboard.write([new ClipboardItem({'image/png':blob($('card'))})]);shareSay('已复制，去粘贴吧 ✨','ok');}
 catch(_){shareSay('浏览器没允许复制图片，请用「下载」保存后再发。','error');}
};
function downloadBlob(b,name){const a=document.createElement('a');a.href=URL.createObjectURL(b);a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(a.href),4000);}
$('copyText').onclick=async()=>{
 const v=shareView||view,text=st.shareText(v.W,{hideUps:$('hideUps').checked,comparison:v.cmp.text});
 try{await navigator.clipboard.writeText(text);shareSay('文字已复制，可以直接粘贴分享。','ok');}
 catch(_){const box=$('shareTextFallback');box.value=text;box.hidden=false;box.focus();box.select();shareSay('无法自动复制，请复制下方已选中的文字。','error');}
};
$('systemShare').hidden=typeof navigator.share!=='function';
$('systemShare').onclick=async()=>{
 try{
  const wk=shareView.wk;
  const file=new File([await blob($('card'))],`观看周报-${wk}.png`,{type:'image/png'});
  if(!navigator.canShare?.({files:[file]})){shareSay('此浏览器不支持图片分享，请下载或复制。','error');return;}
  await navigator.share({files:[file],title:'我的 B 站观看周报'});
  shareSay('已完成系统分享。','ok');
 }catch(e){if(e.name!=='AbortError')shareSay('系统分享不可用，请下载或复制。','error');}
};
$('exportCSV').onclick=()=>{const v=compute();downloadBlob(new Blob([st.weekCSV(v.W,v.today)],{type:'text/csv;charset=utf-8'}),`观看周报-${v.wk}.csv`);};
$('current').onclick=()=>selectWeek(0);
$('prev').onclick=()=>selectWeek(offset-1);$('next').onclick=()=>selectWeek(offset+1);
// A tick changes one day key: patch it in and redraw, without reading the ten weeks again. Other local keys
// (首页历史, the quota's usage …) are ignored, and settings are listened for in their own area.
const ours=k=>k===st.LEGACY_KEY||k===st.META_KEY||k.startsWith(st.DAY_PREFIX);
chrome.storage.local.onChanged.addListener(c=>{
 let hit=false;
 for(const k of Object.keys(c)){if(!ours(k))continue;hit=true;if('newValue' in c[k])raw[k]=c[k].newValue;else delete raw[k];}
 if(hit&&data){data=st.assemble(raw,Date.now());render();}
});
chrome.storage.sync.onChanged.addListener(c=>{if(c.statsEnabled||c.enabled||c.strategy||c.sbEnabled||c.glassIntensity)load().catch(()=>{});});
if($('saveThrottlePng'))$('saveThrottlePng').onclick=exportThrottleShareCard;
// The page may stay open past midnight or into a new week: redraw from what is in memory once a minute.
setInterval(()=>{if(!document.hidden&&data){data=st.assemble(raw,Date.now());render();}},60000);
document.addEventListener('visibilitychange',()=>{if(!document.hidden)load().catch(()=>{});});
// Hide the tooltip on resize: its position was computed for the old layout.
addEventListener('resize',()=>{$('tip').hidden=true;});
load().catch(e=>{document.body.classList.add('is-empty');$('empty').hidden=false;$('emptyText').textContent=`读取统计失败：${e.message}`;});

/* ---------- 观影时光机 · 活力三环 / 省流趣味换算 / 成就徽章馆 / 节流分享卡 PNG ---------- */
const delight=globalThis.__BTR_STUDIO_DELIGHT__;
let runtimeCfg={enabled:true,strategy:'auto',sbEnabled:true,glassIntensity:'frosted'};

const ICON_PATHS={
 film:'M4 6a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2zM8 4v16M16 4v16M4 9h4M4 15h4M16 9h4M16 15h4',
 music:'M9 18V6l11-2v12M9 18a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0ZM20 16a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0Z',
 book:'M4 5.5A2.5 2.5 0 0 1 6.5 3H20v16H6.5A2.5 2.5 0 0 0 4 21.5zM4 5.5v16M8 7h8M8 11h6',
 bolt:'M13 2 4.5 13H12l-1 9 8.5-11H12z',
 spark:'M12 3l2.2 5.8L20 11l-5.8 2.2L12 19l-2.2-5.8L4 11l5.8-2.2z',
 shield:'M12 3 5 6v6c0 4.6 3 7.7 7 9 4-1.3 7-4.4 7-9V6zM9.5 12.2l1.8 1.8 3.6-3.8',
 moon:'M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5Z',
 droplet:'M12 3s6 6.6 6 11a6 6 0 1 1-12 0c0-4.4 6-11 6-11Z',
 flame:'M12 3c2.5 3.2 5 5.4 5 9.2A5 5 0 1 1 7 12.2c0-2 .9-3.6 2-5 .3 1.4 1.1 2.2 2 2.4-.3-2.4.4-4.7 1-6.6Z',
 compass:'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Zm3.2-12.2-1.8 4.6-4.6 1.8 1.8-4.6z'
};

function makeIcon(name){
 const s=svg('svg',{viewBox:'0 0 24 24',fill:'none',stroke:'currentColor','stroke-width':'1.8','stroke-linecap':'round','stroke-linejoin':'round','aria-hidden':'true'});
 s.append(svg('path',{d:ICON_PATHS[name]||ICON_PATHS.spark}));
 return s;
}

function renderDelight(v){
 if(!delight)return;
 const rings=delight.computeActivityRings(v.W,v.Pfull,runtimeCfg);
 const fun=delight.computeFunEquivalents(v.W,runtimeCfg);
 const ach=delight.computeAchievements(v.W,runtimeCfg);

 // 1. Concentric Activity Rings
 const stage=$('activityRings'),legend=$('ringLegend'),tip=$('ringTip');
 if(stage&&legend){
  const radii=[68,50,32],sw=13;
  const s=svg('svg',{viewBox:'0 0 168 168',role:'img','aria-label':'观影活力三环：'+rings.map(r=>r.label+' '+r.pct+'%').join('，')});
  const defs=svg('defs');
  rings.forEach((r,i)=>{
   const g=svg('linearGradient',{id:'ring-grad-'+i,x1:'0%',y1:'0%',x2:'100%',y2:'100%'});
   g.append(svg('stop',{offset:'0%','stop-color':r.colorStart}),svg('stop',{offset:'100%','stop-color':r.colorEnd}));
   defs.append(g);
  });
  s.append(defs);
  const arcs=[];
  const rows=[];
  const showTip=(r,idx)=>{
   rows.forEach((n,j)=>n.classList.toggle('active',j===idx));
   if(!tip)return;
   tip.textContent=r.label+' '+r.pct+'% · '+r.detail;
   tip.hidden=false;
  };
  const hideTip=()=>{
   rows.forEach(n=>n.classList.remove('active'));
   if(tip)tip.hidden=true;
  };
  rings.forEach((r,i)=>{
   const geom=delight.ringGeometry(r.progress,radii[i],sw);
   s.append(svg('circle',{class:'ring-track',cx:84,cy:84,r:geom.radius,'stroke-width':sw}));
   const arc=svg('circle',{
    class:'ring-arc',cx:84,cy:84,r:geom.radius,'stroke-width':sw,
    stroke:'url(#ring-grad-'+i+')',
    'stroke-dasharray':String(geom.circumference),
    'stroke-dashoffset':String(geom.circumference),
    tabindex:0,
    'aria-label':r.label+' '+r.pct+'%：'+r.detail
   });
   arc.style.color=r.colorStart;
   arc.addEventListener('pointerenter',()=>showTip(r,i));
   arc.addEventListener('pointerleave',hideTip);
   arc.addEventListener('focus',()=>showTip(r,i));
   arc.addEventListener('blur',hideTip);
   s.append(arc);
   arcs.push({arc,target:geom.dashOffset});
  });
  const avgPct=Math.round(rings.reduce((a,r)=>a+Math.min(100,r.pct),0)/rings.length);
  const center=el('div','r-rings-center');
  center.append(el('strong','',avgPct+'%'),el('span','','综合活力'));
  stage.replaceChildren(s,center);
  requestAnimationFrame(()=>{arcs.forEach(({arc,target})=>{arc.setAttribute('stroke-dashoffset',String(target));});});

  const frag=document.createDocumentFragment();
  rings.forEach((r,i)=>{
   const row=el('div','r-ring-row');
   const dot=el('span','r-ring-dot');dot.style.background=r.colorStart;dot.style.color=r.colorStart;
   const meta=el('div','r-ring-meta');meta.append(el('b','',r.label),el('small','',r.targetText));
   const val=el('div','r-ring-val');val.append(el('strong','',r.valueText),el('span','',r.pct+'%'));
   row.append(dot,meta,val);
   row.addEventListener('pointerenter',()=>showTip(r,i));
   row.addEventListener('pointerleave',hideTip);
   rows.push(row);
   frag.append(row);
  });
  legend.replaceChildren(frag);
 }

 // 2. Fun Equivalents
 const funBox=$('funEquivalents');
 if(funBox){
  const frag=document.createDocumentFragment();
  for(const item of fun){
   const tile=el('div','fun-tile');
   const head=el('div','fun-head');
   const ic=el('span','fun-icon');ic.append(makeIcon(item.icon));
   head.append(ic,el('span','',item.title));
   const num=el('div','fun-num');num.append(document.createTextNode(item.value),el('small','',item.unit));
   tile.append(head,num,el('p','fun-sub',item.subtitle));
   frag.append(tile);
  }
  funBox.replaceChildren(frag);
 }

 // 3. Achievements Gallery
 const badgeBox=$('badgeGrid'),badgeCount=$('badgeCount');
 if(badgeCount)badgeCount.textContent='已解锁 '+ach.unlockedCount+' / '+ach.totalCount;
 if(badgeBox){
  const frag=document.createDocumentFragment();
  for(const b of ach.badges){
   const card=el('div','badge-card tier-'+b.tier+(b.unlocked?' unlocked':' locked'));
   const emb=el('div','badge-emblem');emb.append(makeIcon(b.icon));
   const body=el('div','badge-body');
   const title=el('div','badge-title');
   title.append(el('span','',b.name),el('span','badge-tag',b.unlocked?'已解锁':'未解锁'));
   const bar=el('div','badge-bar');const fill=el('i');fill.style.width=Math.round(b.progress*100)+'%';bar.append(fill);
   body.append(title,el('p','badge-desc',b.desc),bar,el('p','badge-prog',b.progressText));
   card.append(emb,body);
   frag.append(card);
  }
  badgeBox.replaceChildren(frag);
 }
}

/** Draw and immediately download an Apple-style liquid-glass 「节流分享卡」 PNG (100% local Canvas). */
function exportThrottleShareCard(){
 if(!view||!delight)return;
 const v=view;
 const dark=document.documentElement.getAttribute('data-theme')==='dark';
 const rings=delight.computeActivityRings(v.W,v.Pfull,runtimeCfg);
 const fun=delight.computeFunEquivalents(v.W,runtimeCfg);
 const ach=delight.computeAchievements(v.W,runtimeCfg);
 const est=delight.estimateSavings(v.W,runtimeCfg);

 const W=1200,H=760;
 const canvas=document.createElement('canvas');
 canvas.width=W;canvas.height=H;
 const ctx=canvas.getContext('2d');
 if(!ctx)return;

 const rrect=(x,y,w,h,r)=>{
  ctx.beginPath();
  ctx.moveTo(x+r,y);ctx.arcTo(x+w,y,x+w,y+h,r);ctx.arcTo(x+w,y+h,x,y+h,r);
  ctx.arcTo(x,y+h,x,y,r);ctx.arcTo(x,y,x+w,y,r);ctx.closePath();
 };

 // Background canvas: warm grey #f4f3f0 (light) or layered charcoal #121216 (dark)
 ctx.fillStyle=dark?'#121216':'#f4f3f0';
 ctx.fillRect(0,0,W,H);

 // Ambient accent blooms
 const g1=ctx.createRadialGradient(W*0.86,H*0.14,20,W*0.86,H*0.14,520);
 g1.addColorStop(0,dark?'rgba(139,92,246,0.34)':'rgba(99,136,214,0.22)');
 g1.addColorStop(1,'transparent');
 ctx.fillStyle=g1;ctx.fillRect(0,0,W,H);

 const g2=ctx.createRadialGradient(W*0.14,H*0.88,20,W*0.14,H*0.88,460);
 g2.addColorStop(0,dark?'rgba(236,72,153,0.24)':'rgba(251,114,153,0.18)');
 g2.addColorStop(1,'transparent');
 ctx.fillStyle=g2;ctx.fillRect(0,0,W,H);

 // Main liquid-glass shell
 rrect(48,44,W-96,H-88,36);
 ctx.fillStyle=dark?'rgba(26,28,36,0.82)':'rgba(255,255,255,0.78)';
 ctx.fill();
 ctx.strokeStyle=dark?'rgba(255,255,255,0.14)':'rgba(255,255,255,0.92)';
 ctx.lineWidth=2;ctx.stroke();

 const ink=dark?'#f4f5f8':'#181a20';
 const sub=dark?'#a6adb9':'#5a6170';
 const soft=dark?'rgba(255,255,255,0.06)':'rgba(24,26,32,0.045)';

 // Header brand & week range
 ctx.fillStyle=ink;
 ctx.font='700 32px system-ui,"PingFang SC","Microsoft YaHei",sans-serif';
 ctx.fillText('哔哩节流阀 · 观影时光机',92,116);
 ctx.fillStyle=sub;
 ctx.font='500 20px system-ui,"PingFang SC","Microsoft YaHei",sans-serif';
 ctx.fillText(st.range(v.wk)+' · 本机隐私统计',92,152);

 // Top badge pill
 const topB=ach.topBadge;
 const pillText=(topB&&topB.unlocked?'★ 成就：'+topB.name:'◎ 成就解锁 '+ach.unlockedCount+'/'+ach.totalCount);
 ctx.font='600 18px system-ui,"PingFang SC","Microsoft YaHei",sans-serif';
 const pw=ctx.measureText(pillText).width+42;
 rrect(W-92-pw,84,pw,44,22);
 ctx.fillStyle=dark?'rgba(251,114,153,0.22)':'rgba(251,114,153,0.14)';
 ctx.fill();
 ctx.fillStyle=dark?'#fda4af':'#d6336c';
 ctx.fillText(pillText,W-92-pw+21,112);

 // Left: Activity Rings
 const cx=260,cy=410,radii=[122,88,54],sw=24;
 rings.forEach((r,i)=>{
  const geom=delight.ringGeometry(r.progress,radii[i],sw);
  ctx.beginPath();ctx.arc(cx,cy,radii[i],0,Math.PI*2);
  ctx.strokeStyle=dark?'rgba(255,255,255,0.09)':'rgba(24,26,32,0.08)';
  ctx.lineWidth=sw;ctx.stroke();

  const start=-Math.PI/2;
  const end=start+Math.max(0.05,geom.visual)*Math.PI*2;
  const rg=ctx.createLinearGradient(cx-radii[i],cy-radii[i],cx+radii[i],cy+radii[i]);
  rg.addColorStop(0,r.colorStart);rg.addColorStop(1,r.colorEnd);
  ctx.beginPath();ctx.arc(cx,cy,radii[i],start,end);
  ctx.strokeStyle=rg;ctx.lineCap='round';ctx.lineWidth=sw;ctx.stroke();
 });
 const avgPct=Math.round(rings.reduce((a,r)=>a+Math.min(100,r.pct),0)/rings.length);
 ctx.textAlign='center';
 ctx.fillStyle=ink;ctx.font='700 40px system-ui,"PingFang SC",sans-serif';
 ctx.fillText(avgPct+'%',cx,cy+10);
 ctx.fillStyle=sub;ctx.font='500 17px system-ui,"PingFang SC",sans-serif';
 ctx.fillText('综合活力',cx,cy+36);
 ctx.textAlign='left';

 // Right: 3 ring metrics + 2x2 highlight tiles
 rings.forEach((r,i)=>{
  const y=210+i*76;
  rrect(448,y,660,62,18);ctx.fillStyle=soft;ctx.fill();
  ctx.beginPath();ctx.arc(478,y+31,8,0,Math.PI*2);ctx.fillStyle=r.colorStart;ctx.fill();
  ctx.fillStyle=ink;ctx.font='600 22px system-ui,"PingFang SC",sans-serif';
  ctx.fillText(r.label,502,y+39);
  ctx.fillStyle=sub;ctx.font='400 17px system-ui,"PingFang SC",sans-serif';
  ctx.fillText(r.targetText,620,y+38);
  ctx.textAlign='right';ctx.fillStyle=ink;ctx.font='700 24px system-ui,"PingFang SC",sans-serif';
  ctx.fillText(r.valueText,1084,y+39);ctx.textAlign='left';
 });

 const tiles=[
  {k:'本周观看',v:st.fmt(v.W.seconds)},
  {k:'估算省流',v:est.savedMB>=1024?(Math.round(est.savedMB/102.4)/10)+' GB':Math.round(est.savedMB)+' MB'},
  {k:fun[0].title,v:fun[0].value+' '+fun[0].unit},
  {k:fun[2].title,v:fun[2].value+' '+fun[2].unit}
 ];
 tiles.forEach((t,i)=>{
  const col=i%2,row=Math.floor(i/2);
  const x=448+col*338,y=456+row*104;
  rrect(x,y,322,90,20);ctx.fillStyle=soft;ctx.fill();
  ctx.fillStyle=sub;ctx.font='500 17px system-ui,"PingFang SC",sans-serif';
  ctx.fillText(t.k,x+22,y+33);
  ctx.fillStyle=ink;ctx.font='700 28px system-ui,"PingFang SC",sans-serif';
  ctx.fillText(t.v,x+22,y+70);
 });

 // Footer
 ctx.fillStyle=sub;ctx.font='500 16px system-ui,"PingFang SC",sans-serif';
 ctx.fillText('BiliThrottle · 数据完全存放在本机浏览器，零上传',92,H-78);

 canvas.toBlob(b=>{
  if(!b)return;
  downloadBlob(b,'节流分享卡-'+v.wk+'.png');
  const m=$('throttleShareMsg');
  if(m)ui.flash(m,'已保存「节流分享卡-'+v.wk+'.png」。','ok');
 },'image/png');
}
