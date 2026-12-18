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
 const now=Date.now(),[items,s,rc]=await Promise.all([chrome.storage.local.get(st.storageKeys(now)),chrome.storage.sync.get(st.defaults),chrome.storage.sync.get({focusEnabled:false,focusWeeklyHours:10})]);
 runtimeCfg=rc;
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
chrome.storage.sync.onChanged.addListener(c=>{if(c.statsEnabled||c.focusEnabled||c.focusWeeklyHours)load().catch(()=>{});});
if($('saveThrottlePng'))$('saveThrottlePng').onclick=exportThrottleShareCard;
// The page may stay open past midnight or into a new week: redraw from what is in memory once a minute.
setInterval(()=>{if(!document.hidden&&data){data=st.assemble(raw,Date.now());render();}},60000);
document.addEventListener('visibilitychange',()=>{if(!document.hidden)load().catch(()=>{});});
// Hide the tooltip on resize: its position was computed for the old layout.
addEventListener('resize',()=>{$('tip').hidden=true;});
load().catch(e=>{document.body.classList.add('is-empty');$('empty').hidden=false;$('emptyText').textContent=`读取统计失败：${e.message}`;});

/* ---------- 观影时光机 · 本周两环 / 数字块 / 本周记录 / 分享图 PNG ----------
   Every figure is read from the recorded days (stats-core.js) or is a plain unit conversion with its basis written beside it. */
const delight=globalThis.__BTR_STUDIO_DELIGHT__;
let runtimeCfg={focusEnabled:false,focusWeeklyHours:10};

// The week's per-day hour arrays are not part of st.week(); read them from the assembled data.
function weekRecord(v){
 const days=v.W.days.map(d=>({key:d.key,seconds:d.seconds,hours:data?.days?.[d.key]?.h}));
 return {days,hours:v.W.hours,ups:v.W.ups,brakes:v.W.brakes};
}
const summaryOf=v=>delight.computeWeekSummary({seconds:v.W.seconds,hours:v.W.hours,brakes:v.W.brakes},v.Pfull.seconds,runtimeCfg);

function renderDelight(v){
 if(!delight)return;
 const sum=summaryOf(v),notes=delight.computeWeekNotes(weekRecord(v));

 const stage=$('activityRings'),legend=$('ringLegend'),tip=$('ringTip');
 if(stage&&legend){
  const radii=[66,44],sw=14,fills=['var(--ui-accent)','var(--btr-text2)'];
  const s=svg('svg',{viewBox:'0 0 168 168',role:'img','aria-label':sum.rings.map(r=>`${r.label} ${r.valueText}，${r.targetText}`).join('；')});
  const rows=[];
  const showTip=(r,idx)=>{rows.forEach((n,j)=>n.classList.toggle('active',j===idx));if(tip){tip.textContent=`${r.label}：${r.detail}`;tip.hidden=false;}};
  const hideTip=()=>{rows.forEach(n=>n.classList.remove('active'));if(tip)tip.hidden=true;};
  const arcs=[];
  sum.rings.forEach((r,i)=>{
   const geom=delight.ringGeometry(r.progress,radii[i],sw);
   s.append(svg('circle',{class:'ring-track',cx:84,cy:84,r:geom.radius,'stroke-width':sw}));
   if(!r.hasFill)return;
   const arc=svg('circle',{class:'ring-arc',cx:84,cy:84,r:geom.radius,'stroke-width':sw,stroke:fills[i],'stroke-dasharray':String(geom.circumference),'stroke-dashoffset':String(geom.circumference),tabindex:0,'aria-label':`${r.label} ${r.valueText}：${r.detail}`});
   arc.addEventListener('pointerenter',()=>showTip(r,i));arc.addEventListener('pointerleave',hideTip);
   arc.addEventListener('focus',()=>showTip(r,i));arc.addEventListener('blur',hideTip);
   s.append(arc);arcs.push({arc,target:geom.dashOffset});
  });
  const center=el('div','r-rings-center');center.append(el('strong','',sum.center.value),el('span','',sum.center.label));
  stage.replaceChildren(s,center);
  requestAnimationFrame(()=>{arcs.forEach(({arc,target})=>arc.setAttribute('stroke-dashoffset',String(target)));});
  const frag=document.createDocumentFragment();
  sum.rings.forEach((r,i)=>{
   const row=el('div','r-ring-row');
   const dot=el('span','r-ring-dot');dot.style.background=fills[i];
   const meta=el('div','r-ring-meta');meta.append(el('b','',r.label),el('small','',r.targetText));
   const val=el('div','r-ring-val');val.append(el('strong','',r.valueText));
   row.append(dot,meta,val);
   row.addEventListener('pointerenter',()=>showTip(r,i));row.addEventListener('pointerleave',hideTip);
   rows.push(row);frag.append(row);
  });
  legend.replaceChildren(frag);
 }

 const tilesBox=$('weekTiles');
 if(tilesBox){
  const frag=document.createDocumentFragment();
  for(const t of sum.tiles){
   const tile=el('div','fun-tile');
   const n=el('div','fun-num');n.append(document.createTextNode(t.value),el('small','',t.unit));
   tile.append(el('div','fun-head',t.label),n,el('p','fun-sub',t.basis));
   frag.append(tile);
  }
  tilesBox.replaceChildren(frag);
 }

 const list=$('weekNotes');
 if(list){
  list.replaceChildren(...notes.map(n=>{
   const li=el('li');li.append(el('span','note-k',n.label),el('b','note-v',n.value),el('span','note-d',n.detail));return li;
  }));
  $('notesCard').hidden=!notes.length;
 }
}

/** Draw the 分享图 and download it (local canvas only). Ink on paper, one signal colour taken from the page's accent. */
function exportThrottleShareCard(){
 if(!view||!delight)return;
 const v=view,dark=ui.isDark?ui.isDark():document.documentElement.getAttribute('data-theme')==='dark';
 const sum=summaryOf(v);
 const hide=$('hideUps')?$('hideUps').checked:true;
 const notes=delight.computeWeekNotes(weekRecord(v)).filter(n=>!(hide&&n.ups)&&n.id!=='brakes');
 const W=1200,H=760,F=ui.FONT||'system-ui,"PingFang SC","Microsoft YaHei",sans-serif';
 const canvas=document.createElement('canvas');canvas.width=W;canvas.height=H;
 const c=canvas.getContext('2d');if(!c)return;
 const paper=dark?'#121216':'#f4f3f0',ink=dark?'#f5f6f9':'#171922',sub=dark?'#b8bcc8':'#545969',track=dark?'#2b2d36':'#dcdad5';
 let signal='#fb7299';
 try{const a=getComputedStyle(document.documentElement).getPropertyValue('--ui-accent').trim();if(a){c.fillStyle='#000';c.fillStyle=a;if(c.fillStyle!=='#000000')signal=a;}}catch(_){}
 const font=(wt,px)=>{c.font=`${wt} ${px}px ${F}`;};
 c.fillStyle=paper;c.fillRect(0,0,W,H);
 c.textBaseline='alphabetic';c.textAlign='left';
 c.fillStyle=ink;font(600,32);c.fillText('哔哩节流阀 · 本周观看',72,96);
 c.fillStyle=sub;font(400,22);c.fillText(st.range(v.wk),72,134);

 const cx=270,cy=420,radii=[126,88],sw=30,colors=[signal,ink];
 sum.rings.forEach((r,i)=>{
  c.lineWidth=sw;c.lineCap='butt';c.strokeStyle=track;c.beginPath();c.arc(cx,cy,radii[i],0,Math.PI*2);c.stroke();
  if(!r.hasFill)return;
  const g=delight.ringGeometry(r.progress,radii[i],sw);
  c.lineCap='round';c.strokeStyle=colors[i];c.beginPath();c.arc(cx,cy,radii[i],-Math.PI/2,-Math.PI/2+Math.max(.02,g.visual)*Math.PI*2);c.stroke();
 });
 c.textAlign='center';c.fillStyle=ink;font(600,36);c.fillText(sum.center.value,cx,cy+8);
 c.fillStyle=sub;font(400,20);c.fillText(sum.center.label,cx,cy+38);c.textAlign='left';

 let y=206;
 sum.rings.forEach((r,i)=>{
  c.fillStyle=colors[i];c.beginPath();c.arc(500,y+6,8,0,Math.PI*2);c.fill();
  c.fillStyle=ink;font(600,26);c.fillText(r.label,524,y+14);
  c.textAlign='right';font(600,28);c.fillText(r.valueText,1128,y+14);c.textAlign='left';
  c.fillStyle=sub;font(400,19);c.fillText(r.targetText,524,y+44);
  y+=84;
 });
 c.fillStyle=track;c.fillRect(500,y-12,628,2);
 y+=28;
 const lines=[['踩刹车',sum.tiles[0].value+' 次'],...notes.map(n=>[n.label,n.value+(n.id==='up'?' · '+n.detail:'')])].slice(0,5);
 for(const [k,val] of lines){
  c.fillStyle=sub;font(400,21);c.fillText(k,500,y);
  c.fillStyle=ink;font(500,23);c.textAlign='right';
  let t=val;while(c.measureText(t).width>400&&t.length>3)t=t.slice(0,-2);if(t!==val)t+='…';
  c.fillText(t,1128,y);c.textAlign='left';y+=40;
 }
 const conv=sum.tiles.filter(t=>t.id==='films'||t.id==='episodes').map(t=>`≈ ${t.value} ${t.unit}${t.id==='films'?'电影（按 2 小时）':'番剧（按 24 分钟）'}`);
 if(conv.length){c.fillStyle=sub;font(400,19);c.fillText(conv.join('  ·  '),72,H-92);}
 c.fillStyle=sub;font(400,17);c.fillText('哔哩节流阀 BiliThrottle · 数据只存在本机',72,H-52);

 canvas.toBlob(b=>{
  if(!b)return;
  downloadBlob(b,'观看周报-分享图-'+v.wk+'.png');
  const m=$('throttleShareMsg');if(m)ui.flash(m,'已保存「观看周报-分享图-'+v.wk+'.png」。','ok');
 },'image/png');
}
