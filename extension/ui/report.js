'use strict';
// 观看记录: reads the per-day records in chrome.storage.local (written only by the service worker; see stats-core.js)
// and draws a year of days, then one day, week, month or year of them.
const $=id=>document.getElementById(id);
const ui=globalThis.__BTR_UI__,st=globalThis.__BTR_STATS_CORE__;
let raw={},data=null,cfg=st.settings({}),view=null,limits=null,loads=0;
let kind='week',key=st.weekKey(Date.now()),year='';           // year '': the last twelve months
const el=(tag,cls,text)=>{const n=document.createElement(tag);if(cls)n.className=cls;if(text!=null)n.textContent=text;return n;};
const md=k=>`${+k.slice(5,7)}月${+k.slice(8)}日`;
const weekday=k=>st.WEEKDAY[(new Date(k+'T12:00:00').getDay()+6)%7];
const full=k=>`${k.slice(0,4)===st.dayKey(Date.now()).slice(0,4)?'':k.slice(0,4)+'年'}${md(k)} ${weekday(k)}`;
// "1h05m" / "38m": for small places; sentences use st.fmt.
const short=s=>{const m=Math.round(s/60);return m<60?`${m}m`:`${Math.floor(m/60)}h${m%60?String(m%60).padStart(2,'0')+'m':''}`;};

async function load(){
 const turn=++loads,[items,s]=await Promise.all([chrome.storage.local.get(st.storageKeys(Date.now())),chrome.storage.sync.get(st.defaults)]);
 if(turn!==loads)return;
 raw=items;cfg=st.settings(s);if(!data)follow();refresh();
}
function refresh(){data=st.assemble(raw,Date.now());limits=st.shades(data);render();}

/* The address names what is shown: #week/2026-12-21, #month/2026-12-01 … A bare date is a week (the weekly notice). */
function readAddress(){
 const [a,b]=location.hash.slice(1).split('/'),now=Date.now(),k=b?a:'week',d=b||a;
 if(!st.KINDS.includes(k)||st.periodKey(k,d)!==d||d>st.dayKey(now)||d<st.oldestDay(now))return;
 kind=k;key=d;
}
readAddress();
addEventListener('hashchange',()=>{readAddress();follow();if(data)render();});
/** Show another period; the address follows without adding to the history. */
function show(k,at){
 const now=Date.now(),d=st.periodKey(k,at);
 kind=k;key=d>st.dayKey(now)?st.periodKey(k,now):d;
 history.replaceState(null,'',`#${kind}/${key}`);
 follow();render();
}

/** The year above follows a period it does not hold. */
function follow(){
 const now=Date.now(),current=st.dayKey(now).slice(0,4),y=key.slice(0,4);
 if(kind==='year'?y!==current:!year&&key<st.addDays(st.weekKey(now),-7*52)||year&&year!==y)year=y===current?'':y;
}

function render(){
 const now=Date.now(),was=view,p=view=st.period(data,kind,key,now),empty=!st.hasData(data),moved=!was||was.kind!==p.kind||was.key!==p.key;
 document.body.classList.toggle('is-empty',empty);$('empty').hidden=!empty;$('share').disabled=!p.seconds;
 $('paused').hidden=cfg.statsEnabled||empty;
 if(empty){$('emptyTitle').textContent=cfg.statsEnabled?'还没有观看记录':'观看记录已关闭';$('emptyText').textContent=cfg.statsEnabled?'在 B 站看满 1 分钟，这里就会有第一格。':'到设置里打开以后，在 B 站看了多久会记在这台电脑上。';}
 calendar();fillState();
 if(empty)return;
 for(const b of $('kinds').children)if(b.dataset.kind)b.setAttribute('aria-pressed',String(b.dataset.kind===kind));
 $('name').textContent=p.current&&kind!=='day'?`${p.nowName} · ${p.name}`:p.current?`今天 · ${md(key)}`:p.name;
 $('today').hidden=p.current;$('next').disabled=p.current;$('prev').disabled=st.stepPeriod(kind,key,-1)<st.periodKey(kind,st.oldestDay(now));
 $('today').textContent={day:'回到今天',week:'回到本周',month:'回到本月',year:'回到今年'}[kind];
 const m=Math.floor(p.seconds/60),n=ui.effects.numerals;
 if(m>=60)n($('total'),Math.floor(m/60),'小时',m%60,'分');else n($('total'),m,'分钟');
 $('line').textContent=p.cmp.text||(p.seconds?'':'这段时间没有记录');
 facts(p);
 if(moved||JSON.stringify([was.days,was.prev.days,was.hours])!==JSON.stringify([p.days,p.prev.days,p.hours]))bars(p,moved);
 if(moved||JSON.stringify(was.ups)!==JSON.stringify(p.ups))ups(p);
 hours(p);rows(p);
}

function facts(p){
 const list=[['视频',p.videos,'个']];
 if(kind!=='day'){
  list.push(['平均每天',short(p.seconds/p.elapsed),'']);
  if(p.longest)list.push(['最长一天',short(p.longest.seconds),kind==='week'?weekday(p.longest.key):md(p.longest.key)]);
 }
 if(p.brakes||kind==='week')list.push(['踩刹车',p.brakes,'次']);
 $('facts').replaceChildren(...list.map(([k,v,u])=>{const d=el('div'),dd=el('dd',null,String(v));if(u)dd.append(el('small',null,u));d.append(el('dt',null,k),dd);return d;}));
}

/* ---------- one tooltip for every mark ---------- */
const tip=$('tip');
function showTip(at,title,...lines){
 tip.replaceChildren(el('b',null,title),...lines.filter(Boolean).flatMap((t,i)=>i?[el('br'),el('span',null,t)]:[el('span',null,t)]));tip.hidden=false;
 const r=at.getBoundingClientRect(),w=tip.offsetWidth,h=tip.offsetHeight,x=Math.max(8,Math.min(innerWidth-w-8,r.left+r.width/2-w/2)),above=r.top-h-8>64;
 tip.style.transform=`translate(${Math.round(x+scrollX)}px,${Math.round((above?r.top-h-8:r.bottom+8)+scrollY)}px)`;
}
const hideTip=()=>{tip.hidden=true;};
/** Tooltips by delegation: `text(node)` answers [title, ...lines] for a mark matching `sel` inside `box`. */
function tips(box,sel,text){
 const on=e=>{const n=e.target.closest?.(sel);if(n&&box.contains(n)){const t=text(n);if(t)showTip(n,...t);}else hideTip();};
 box.addEventListener('pointerover',on);box.addEventListener('pointerleave',hideTip);
 box.addEventListener('focusin',e=>{if(e.target.matches(':focus-visible'))on(e);});box.addEventListener('focusout',hideTip);
}
addEventListener('scroll',hideTip,{passive:true});addEventListener('resize',hideTip);

/* ---------- the year ---------- */
let calKey='',cursor='';
function calendar(){
 const now=Date.now(),today=st.dayKey(now),first=st.firstDay(data),thisYear=+today.slice(0,4),firstYear=first?+first.slice(0,4):thisYear;
 const from=year?`${year}-01-01`:st.addDays(st.weekKey(now),-7*52),to=year?(+year===thisYear?today:`${year}-12-31`):today;
 const c=st.calendar(data,from,to,limits),cells=c.weeks.flat().filter(Boolean),box=$('cal');
 const seconds=cells.reduce((n,d)=>n+d.seconds,0),active=cells.filter(d=>d.seconds>=60).length;
 $('yearTitle').textContent=year?`${year}年`:'最近一年';
 $('yearLine').textContent=seconds?`${active} 天里看了 ${st.fmt(Math.round(seconds/3600)>=10?Math.round(seconds/3600)*3600:seconds)}`:'';
 $('calNote').textContent=cells.some(d=>d.estimated)?'较早的一部分按 B 站历史估算':'';
 // Years to pick from: this one back to the first record, at most four beside 最近一年.
 const years=['',...Array.from({length:Math.min(4,thisYear-firstYear+1)},(_,i)=>String(thisYear-i))],yb=$('years');
 yb.hidden=years.length<3;
 if(yb.dataset.years!==years.join()){yb.dataset.years=years.join();yb.replaceChildren(...years.map(y=>{const b=el('button',null,y||'最近一年');b.type='button';b.dataset.year=y;return b;}));}
 for(const b of yb.children)if('year' in b.dataset)b.setAttribute('aria-pressed',String(b.dataset.year===year));
 // Same span and same shape: only the shades can have changed.
 const shape=`${from}|${to}`;
 if(calKey!==shape){
  const enter=!calKey;calKey=shape;cursor=cells.some(d=>d.key===cursor)?cursor:cells.at(-1)?.key||'';
  const f=document.createDocumentFragment();
  for(const m of c.months){const n=el('span','m',m.label);n.style.gridColumn=`${m.at+2} / span 3`;f.append(n);}
  for(const [i,t] of [[0,'一'],[2,'三'],[4,'五']]){const n=el('span','w',t);n.style.gridRow=String(i+2);f.append(n);}
  c.weeks.forEach((w,x)=>w.forEach((d,y)=>{if(!d)return;const n=el('button','d');n.type='button';n.dataset.k=d.key;n.style.gridArea=`${y+2}/${x+2}`;n.style.setProperty('--i',x);f.append(n);}));
  box.classList.toggle('enter',enter);box.replaceChildren(f);
  box.style.gridTemplateColumns=`28px repeat(${Math.max(53,c.weeks.length)},minmax(11px,1fr))`;
  if(enter)setTimeout(()=>box.classList.remove('enter'),900);
  box.parentElement.scrollLeft=box.parentElement.scrollWidth;
 }
 const by=new Map(cells.map(d=>[d.key,d])),span=new Set(kind==='year'?[]:st.periodDays(kind,key));
 for(const n of box.querySelectorAll('.d')){
  const d=by.get(n.dataset.k);n.dataset.l=d.level;n.__d=d;n.tabIndex=d.key===cursor?0:-1;
  n.classList.toggle('on',(kind==='day'||kind==='week')&&span.has(d.key));
  n.setAttribute('aria-label',`${full(d.key)}，${d.seconds?st.fmt(d.seconds):'没有记录'}`);
 }
}
$('years').addEventListener('click',e=>{const b=e.target.closest('button');if(!b)return;year=b.dataset.year;if(kind==='year')show('year',year?`${year}-01-01`:Date.now());else calendar();});
tips($('cal'),'.d',n=>[full(n.__d.key),n.__d.seconds?`${n.__d.estimated?'约 ':''}${st.fmt(n.__d.seconds)} · ${n.__d.videos} 个视频`:'没有记录']);
$('cal').addEventListener('click',e=>{const n=e.target.closest('.d');if(!n)return;cursor=n.dataset.k;show('day',cursor);});
$('cal').addEventListener('keydown',e=>{
 const step={ArrowLeft:-7,ArrowRight:7,ArrowUp:-1,ArrowDown:1}[e.key];if(!step||!e.target.dataset.k)return;
 e.preventDefault();e.stopPropagation();
 const n=$('cal').querySelector(`[data-k="${st.addDays(e.target.dataset.k,step)}"]`);if(!n)return;
 e.target.tabIndex=-1;n.tabIndex=0;cursor=n.dataset.k;n.focus();
});

/* ---------- the bars of one period ---------- */
const STEPS=[600,900,1800,3600,7200,10800,18000,36000,72000,108000,180000,360000];
function bars(p,moved){
 const list=st.bars(data,p,Date.now()),box=$('bars'),old=list.some(b=>b.before>0);
 const top=Math.max(kind==='day'?600:1800,...list.map(b=>Math.max(b.seconds,b.before||0))),step=STEPS.find(s=>top/s<=4)||360000,max=Math.ceil(top/step)*step;
 $('axis').replaceChildren(...Array.from({length:max/step+1},(_,i)=>{const s=el('span'),v=(max/step-i)*step;s.style.top=`${i/(max/step)*100}%`;if(v)s.append(el('b',null,v%3600?`${v/60} 分`:`${v/3600} 小时`));return s;}));
 // The same kind of period keeps its columns, so the bars glide from one to the next.
 const keep=box.dataset.kind===kind&&box.children.length===list.length;
 if(!keep){box.dataset.kind=kind;box.replaceChildren(...list.map(()=>{const c=el('button','col'),pair=el('span','pair');c.type='button';pair.append(el('i','old'),el('i'));c.append(pair,el('em'));return c;}));}
 const every=kind==='day'?3:kind==='month'?(innerWidth<760?5:2):1;
 const paint=()=>list.forEach((b,i)=>{
  const c=box.children[i],[o,n]=c.firstChild.children,h=s=>`${s>0?Math.max(1.2,s/max*100):0}%`;
  o.hidden=!(b.before>0);o.style.height=h(b.before||0);n.style.height=h(b.seconds);
  c.className=`col${b.now?' now':''}${b.estimated?' est':''}`;c.disabled=b.later||!b.open;c.__b=b;
  c.lastChild.textContent=b.now&&kind==='week'?'今天':i%every?'':b.label;
  const name=kind==='day'?`${i}:00–${i+1}:00`:kind==='year'?b.label:full(b.key);
  c.setAttribute('aria-label',`${name}，${b.later?'还没到':st.fmt(b.seconds)}`);c.__name=name;
 });
 if(keep||ui.reduced.matches||!moved)paint();else{box.offsetWidth;requestAnimationFrame(paint);}
 $('barLegend').hidden=!old;$('keyCur').textContent=p.current?p.nowName:kind==='week'?'这一周':kind==='month'?'这个月':kind==='year'?'这一年':'这一天';
 $('keyOld').textContent={day:'前一天',week:'前一周',month:'前一个月',year:'前一年'}[kind];
}
tips($('bars'),'.col',c=>{const b=c.__b;return b&&[c.__name,b.later?'还没到':`${b.estimated?'约 ':''}${st.fmt(b.seconds)}${b.videos?` · ${b.videos} 个视频`:''}`,b.before?`${$('keyOld').textContent} ${st.fmt(b.before)}`:''];});
$('bars').addEventListener('click',e=>{const b=e.target.closest('.col')?.__b;if(b?.open){hideTip();show(b.open,b.key);}});

function ups(p){
 const ol=$('ups');
 if(!p.ups.length){ol.replaceChildren(el('li','none',p.seconds?'这段时间没有认出 UP 主。番剧和直播不记 UP。':'没有记录。'));return;}
 ol.replaceChildren(...p.ups.map(u=>{
  const li=el('li'),a=el('a',null,u.name),bar=el('div','meter'),i=el('i');a.href=`https://space.bilibili.com/${u.mid}`;a.target='_blank';a.rel='noopener';
  i.style.transform=`scaleX(${Math.max(.01,u.seconds/p.ups[0].seconds)})`;bar.append(i);li.append(a,el('span','t',st.fmt(u.seconds)),bar);return li;
 }));
}

const PART=[[0,5,'深夜'],[5,9,'清晨'],[9,12,'上午'],[12,14,'中午'],[14,18,'下午'],[18,23,'晚上'],[23,24,'深夜']];
function hours(p){
 const max=Math.max(...p.hours)||1,q=p.peakHour,box=$('hours');
 if(box.children.length!==24)box.replaceChildren(...Array.from({length:24},()=>el('i')));
 p.hours.forEach((s,h)=>{const i=box.children[h];i.dataset.l=s?Math.min(4,1+Math.floor(s/max*3.999)):0;i.__h=[`${h}:00–${h+1}:00`,s?st.fmt(s):'没有记录'];});
 $('peak').textContent=q>=0?`${PART.find(([a,b])=>q>=a&&q<b)[2]} ${q} 点到 ${q+1} 点看得最多`:'没有记录';
 // Counted, never judged.
 const notes=[];
 if(kind!=='day'&&p.activeDays){
  notes.push(['没看的日子',`${p.elapsed-p.activeDays} 天`]);
  notes.push(['23 点以后还在看',`${p.lateDays} 天`]);
  const by=Array(7).fill(0);p.days.slice(0,p.elapsed).forEach(d=>{by[(new Date(d.key+'T12:00:00').getDay()+6)%7]+=d.seconds;});
  if(kind!=='week')notes.push(['看得最多的是',st.WEEKDAY[by.indexOf(Math.max(...by))]]);
 }
 $('notes').replaceChildren(...notes.map(([k,v])=>{const li=el('li');li.append(el('span',null,k),el('b',null,v));return li;}));
}
tips($('hours'),'i',n=>n.__h);

function rows(p){
 if(!document.querySelector('.r-table').open)return;
 const list=p.days.slice(0,p.elapsed).filter(d=>d.seconds||kind!=='year').reverse();
 $('rows').replaceChildren(...list.map(d=>{const tr=el('tr');tr.append(el('td',null,full(d.key)),el('td',null,`${d.estimated?'约 ':''}${st.fmt(d.seconds)}`),el('td',null,String(d.videos)),el('td',null,String(d.brakes)));return tr;}));
}
document.querySelector('.r-table').addEventListener('toggle',()=>{if(view)rows(view);});

$('kinds').addEventListener('click',e=>{const k=e.target.closest('button')?.dataset.kind;if(!k||k===kind)return;
 // Going finer lands on today if the shown period holds it, else on its last day; going coarser keeps the place.
 const now=st.dayKey(Date.now()),days=st.periodDays(kind,key);show(k,st.KINDS.indexOf(k)>st.KINDS.indexOf(kind)?key:days.includes(now)?now:days.at(-1));});
$('prev').onclick=()=>show(kind,st.stepPeriod(kind,key,-1));$('next').onclick=()=>show(kind,st.stepPeriod(kind,key,1));
$('today').onclick=()=>show(kind,Date.now());
document.addEventListener('keydown',e=>{
 if(!$('shareBack').hidden||e.metaKey||e.ctrlKey||e.altKey||/^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)||document.body.classList.contains('is-empty'))return;
 if(e.key==='ArrowLeft'&&!$('prev').disabled)$('prev').click();else if(e.key==='ArrowRight'&&!$('next').disabled)$('next').click();
});

/* ---------- 补上以前的记录: the reader's own history list, read page by page with their own login ---------- */
let filling=null;
function fillState(){
 if(filling)return;
 $('fillUndo').hidden=!Object.values(data?.days||{}).some(d=>d.e);
}
const fillSay=t=>{$('fillText').textContent=t;};
$('fillGo').onclick=async()=>{
 if(filling){filling.stop=true;return;}
 filling={stop:false};$('fillGo').textContent='停下';$('fillUndo').hidden=true;
 const list=[];let end='',whole=false;
 try{
  const api='https://api.bilibili.com/x/web-interface/history/cursor';let cur={max:0,view_at:0,business:''};
  for(let page=0;page<400&&!filling.stop;page++){
   const r=await fetch(`${api}?ps=30&max=${Number(cur.max)||0}&view_at=${Number(cur.view_at)||0}&business=${encodeURIComponent(cur.business||'')}`,{credentials:'include'}),j=await r.json();
   if(j.code===-101){end='先在这个浏览器里登录 B 站，再来补。';break;}
   if(j.code!==0||!j.data){end=page?'':'B 站没有给出历史，过一会儿再试。';break;}
   const got=j.data.list||[];if(!got.length){whole=true;break;}
   list.push(...got);cur=j.data.cursor||{};
   fillSay(`读到 ${md(st.dayKey(got.at(-1).view_at*1000))}，${list.length} 个视频`);
   if(!cur.view_at||cur.view_at*1000<new Date(st.oldestDay(Date.now())).getTime()){whole=true;break;}
   await new Promise(r=>setTimeout(r,250));
  }
  const days=st.fromHistory(list,Date.now());
  // Stopped half-way: the earliest day was only partly read, and half a day is not an estimate.
  if(!whole)delete days[Object.keys(days).sort()[0]];
  if(!end&&Object.keys(days).length){
   const r=await chrome.runtime.sendMessage({type:'stats-import',days});if(!r?.ok)throw new Error(r?.error||'没有存下来');
   end=r.days?`补上了 ${r.days} 天。`:'这些日子都已经有记录了。';
  }
  fillSay(end||'历史里没有可以补的日子。');
 }catch(e){fillSay(`没有补成：${e.message}`);}
 filling=null;$('fillGo').textContent='再读一遍';await load().catch(()=>{});
};
$('fillUndo').onclick=async()=>{const r=await chrome.runtime.sendMessage({type:'stats-import',undo:true}).catch(()=>null);if(r?.ok){fillSay(`去掉了 ${r.days} 天的估算。`);await load().catch(()=>{});}};

/* ---------- share image: 1080 × 1440, paper and ink with the reader's colour for the data ---------- */
let shared=null,before=null;
function drawCard(cv,hide){
 const p=shared,c=cv.getContext('2d'),W=1080,H=1440,X=88,R=W-X,F=ui.FONT||'system-ui,"PingFang SC","Microsoft YaHei",sans-serif';
 const css=getComputedStyle(document.documentElement),probe=el('i');probe.style.display='none';document.body.append(probe);
 const color=v=>{probe.style.color=v;return getComputedStyle(probe).color;};
 const paper=color('var(--btr-bg2)'),ink=color('var(--btr-text1)'),sub=color('var(--btr-text2)'),line=color('var(--btr-line2)'),mark=color('var(--ui-accent)'),track=color('var(--ui-track)'),heat=[0,1,2,3,4].map(i=>color(`var(--heat-${i})`));
 probe.remove();void css;
 const font=(w,px)=>{c.font=`${w} ${px}px ${F}`;},text=(t,x,y,w,px,col,align='left')=>{font(w,px);c.fillStyle=col;c.textAlign=align;c.fillText(t,x,y);c.textAlign='left';return c.measureText(t).width;};
 const box=(x,y,w,h,r,col)=>{c.fillStyle=col;c.beginPath();c.roundRect(x,y,w,h,r);c.fill();};
 c.textBaseline='alphabetic';c.fillStyle=paper;c.fillRect(0,0,W,H);
 text('我的 B 站观看记录',X,136,500,30,sub);text(p.name,X,204,600,54,ink);
 const m=Math.floor(p.seconds/60),parts=m>=60?[[Math.floor(m/60),1],['小时',0],[m%60,1],['分',0]]:[[m,1],['分钟',0]];
 let x=X-6;for(const[t,big]of parts)x+=text(String(t),x,432,600,big?168:44,ink)+(big?10:26);
 if(p.cmp.text)text(p.cmp.text,X,498,400,32,sub);
 // The chart: a year as days, anything shorter as bars.
 const T=590,B=930;
 if(p.kind==='year'){
  const cal=st.calendar(data,p.key,`${p.key.slice(0,4)}-12-31`,limits),half=Math.ceil(cal.weeks.length/2),gap=6,s=(R-X-gap*(half-1))/half;
  cal.weeks.forEach((w,i)=>w.forEach((d,j)=>{if(d)box(X+(i%half)*(s+gap),T-20+Math.floor(i/half)*(7*(s+gap)+34)+j*(s+gap),s,s,5,heat[d.level]);}));
 }else{
  const list=st.bars(data,p,Date.now()),top=Math.max(60,...list.map(b=>b.seconds)),g=(R-X)/list.length,bw=Math.min(64,g*.66);
  c.strokeStyle=line;c.lineWidth=2;c.beginPath();c.moveTo(X,B+1);c.lineTo(R,B+1);c.stroke();
  list.forEach((b,i)=>{const h=b.seconds?Math.max(6,(B-T)*b.seconds/top):0,cx=X+g*(i+.5);if(h)box(cx-bw/2,B-h,bw,h,[Math.min(10,h),Math.min(10,h),0,0],mark);
   const every=list.length>20?5:1;if(!(i%every))text(b.label,cx,B+44,400,26,sub,'center');});
 }
 const cells=[['视频',`${p.videos} 个`],['平均每天',st.fmt(p.seconds/p.elapsed)],['最长一天',p.longest?`${md(p.longest.key)}`:'—']];
 if(p.kind==='day')cells.splice(1,2,['踩刹车',`${p.brakes} 次`]);
 cells.forEach(([k,v],i)=>{const cx=X+(R-X)/3*i;text(k,cx,1080,400,26,sub);text(v,cx,1126,600,36,ink);});
 c.fillStyle=line;c.fillRect(X,1176,R-X,2);
 const up=p.ups[0];
 if(up&&!hide){text('看得最多的 UP',X,1234,400,26,sub);let name=up.name;font(600,36);while(c.measureText(name).width>600&&name.length>2)name=name.slice(0,-2)+'…';text(name,X,1282,600,36,ink);text(st.fmt(up.seconds),R,1282,400,30,sub,'right');}
 text('哔哩节流阀',X,1372,600,26,ink);text('github.com/ooooooomygosh/Better-Bilibili',R,1372,400,24,sub,'right');
 void track;
}
const blob=cv=>new Promise((res,rej)=>cv.toBlob(b=>b?res(b):rej(new Error('图片没有生成')),'image/png'));
const shareSay=(t,k)=>ui.flash($('shareMsg'),t,k);
function saveBlob(b,name){const a=el('a');a.href=URL.createObjectURL(b);a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(a.href),4000);}
const fileName=ext=>`观看记录-${({day:'日',week:'周',month:'月',year:'年'})[(shared||view).kind]}-${(shared||view).key}.${ext}`;
function openShare(){shared=structuredClone(view);before=document.activeElement;$('shareBack').hidden=false;$('shareMsg').textContent='';$('shareTextFallback').hidden=true;drawCard($('card'),$('hideUps').checked);
 document.querySelector('main').inert=document.querySelector('header').inert=true;$('download').focus();
 ui.animate($('shareBack').firstElementChild,[{opacity:0,transform:'translateY(10px) scale(.98)'},{opacity:1,transform:'none'}],{duration:ui.MOTION.mid});}
function closeShare(){$('shareBack').hidden=true;document.querySelector('main').inert=document.querySelector('header').inert=false;before?.focus?.();shared=null;}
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
try{$('hideUps').checked=localStorage.getItem('btr-report-hide-v2')!=='0';}catch(_){}
$('hideUps').onchange=()=>{try{localStorage.setItem('btr-report-hide-v2',$('hideUps').checked?'1':'0');}catch(_){}drawCard($('card'),$('hideUps').checked);$('shareTextFallback').hidden=true;$('shareTextFallback').value='';};
$('download').onclick=async()=>{try{saveBlob(await blob($('card')),fileName('png'));shareSay('已保存。','ok');}catch(e){shareSay(e.message,'error');}};
$('copy').onclick=async()=>{
 try{if(!navigator.clipboard?.write||typeof ClipboardItem!=='function')throw new Error('unsupported');await navigator.clipboard.write([new ClipboardItem({'image/png':blob($('card'))})]);shareSay('图片已复制。','ok');}
 catch(_){shareSay('浏览器没有允许复制图片，保存下来再发吧。','error');}
};
$('copyText').onclick=async()=>{
 const text=st.shareText(shared||view,{hideUps:$('hideUps').checked});
 try{await navigator.clipboard.writeText(text);shareSay('文字已复制。','ok');}
 catch(_){const box=$('shareTextFallback');box.value=text;box.hidden=false;box.focus();box.select();shareSay('浏览器没有允许复制，下面的文字已选中，按 ⌘C / Ctrl+C。','error');}
};
$('exportCSV').onclick=()=>saveBlob(new Blob([st.toCSV(view)],{type:'text/csv;charset=utf-8'}),fileName('csv'));

// A tick changes one day key: patch it in and redraw, without reading the years again.
const ours=k=>k===st.LEGACY_KEY||k===st.META_KEY||k.startsWith(st.DAY_PREFIX);
chrome.storage.local.onChanged.addListener(c=>{
 let hit=false;
 for(const k of Object.keys(c)){if(!ours(k))continue;hit=true;if('newValue' in c[k])raw[k]=c[k].newValue;else delete raw[k];}
 if(hit&&data&&!filling)refresh();
});
chrome.storage.sync.onChanged.addListener(c=>{if(c.statsEnabled)load().catch(()=>{});});
// The page may stay open past midnight: a period that was "now" moves on with the clock.
let day=st.dayKey(Date.now());
setInterval(()=>{const now=Date.now();if(document.hidden||!data||st.dayKey(now)===day)return;const was=st.periodKey(kind,day);day=st.dayKey(now);if(key===was)key=st.periodKey(kind,now);refresh();},30000);
document.addEventListener('visibilitychange',()=>{if(!document.hidden)load().catch(()=>{});});
load().catch(e=>{document.body.classList.add('is-empty');$('empty').hidden=false;$('emptyText').textContent=`没有读出来：${e.message}`;});
