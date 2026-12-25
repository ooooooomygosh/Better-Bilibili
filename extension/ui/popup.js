'use strict';
const $=id=>document.getElementById(id);let tab=null;
const ui=globalThis.__BTR_UI__,f=globalThis.__BTR_FOCUS_CORE__;
const say=(t,k)=>ui.flash($('message'),t,k);
async function init(){
 const s=await chrome.storage.sync.get({enabled:true,strategy:'auto',mode:'auto'});
 $('enabled').checked=s.enabled;$('strategy').value=s.strategy;$('mode').value=s.mode;
 [tab]=await chrome.tabs.query({active:true,currentWindow:true});await update();
}
for(const k of ['enabled','strategy','mode'])$(k).addEventListener('change',async()=>{
 try{
  await chrome.storage.sync.set({[k]:k==='enabled'?$(k).checked:$(k).value});
  if(k!=='enabled')say('已保存，新的请求开始用这个设置。','ok');
  // The player hooks are installed when the page starts, so the master switch needs a reload.
  if(k==='enabled'&&tab?.id&&reachable)$('reload').hidden=false;
 }catch(e){say(e.message,'error');}
});
// 空降助手: the content script listens to storage changes, so this takes effect at once (no reload).
chrome.storage.sync.get({sbEnabled:true}).then(s=>{$('sbEnabled').checked=s.sbEnabled;});
$('sbEnabled').addEventListener('change',async()=>{try{const on=$('sbEnabled').checked;await chrome.storage.sync.set({sbEnabled:on,sbChosen:true});}catch(e){say(e.message,'error');}});
// 悬停预览: the homepage reads these from storage on every hover, so changes apply at once (a playing clip follows too).
const pvSeg=$('homePreview'),pvMute=$('homePreviewMuted');
function pvPaint(mode,muted){for(const b of pvSeg.querySelectorAll('button')){const on=b.dataset.v===mode;b.setAttribute('aria-checked',String(on));b.tabIndex=on?0:-1;}pvMute.checked=muted;pvMute.closest('.pv-mute').classList.toggle('off',mode!=='video');pvMute.disabled=mode!=='video';}
chrome.storage.sync.get({homePreview:'video',homePreviewMuted:true}).then(s=>pvPaint(['frames','off'].includes(s.homePreview)?s.homePreview:'video',s.homePreviewMuted!==false));
for(const b of pvSeg.querySelectorAll('button'))b.addEventListener('click',async()=>{try{await chrome.storage.sync.set({homePreview:b.dataset.v});pvPaint(b.dataset.v,pvMute.checked);say(b.dataset.v==='video'?'悬停时像 B 站一样播放视频。':b.dataset.v==='frames'?'悬停时逐帧预览，左右移动鼠标拖动画面。':'已关闭悬停预览。','ok');}catch(e){say(e.message,'error');}});
pvSeg.addEventListener('keydown',e=>{if(!['ArrowLeft','ArrowRight'].includes(e.key))return;e.preventDefault();const bs=[...pvSeg.querySelectorAll('button')],i=bs.findIndex(b=>b.getAttribute('aria-checked')==='true'),n=bs[(i+(e.key==='ArrowRight'?1:bs.length-1))%bs.length];n.click();n.focus();});
pvMute.addEventListener('change',async()=>{try{await chrome.storage.sync.set({homePreviewMuted:pvMute.checked});say(pvMute.checked?'悬停播放默认静音。':'悬停播放会带声音。','ok');}catch(e){say(e.message,'error');}});
$('reloadBtn').onclick=async()=>{try{await chrome.tabs.reload(tab.id);window.close();}catch(e){say(e.message,'error');}};
$('options').onclick=()=>chrome.runtime.openOptionsPage();
$('quick').onclick=async()=>{try{await chrome.tabs.sendMessage(tab.id,{type:'flow-quick-open'});window.close();}catch(_){say('这个标签页打不开快捷面板。请先打开或刷新 B 站页面。','error');}};
// 保存视频, 录 GIF: the panel opens in the page itself, over its player.
(async()=>{
 const [t]=await chrome.tabs.query({active:true,currentWindow:true}),u=t?.url||'',bili=/^https:\/\/www\.bilibili\.com\/(?:[a-z]{2,3}(?:-[a-z]{2,4})?\/)?(?:video|list|medialist|bangumi\/play)\//i.test(u),other=!!globalThis.__BTR_UNIVERSAL_CORE__?.siteOrigin(u);
 if(!bili&&!other)return;
 $('savePair').hidden=false;if(other)$('uni').append($('savePair'));
 for(const[id,what]of[['saveVideo','video'],['saveGif','gif']])$(id).addEventListener('click',async()=>{
  const r=await chrome.runtime.sendMessage({type:'save-page',tab:t.id,what,bili}).catch(()=>null);
  if(r?.ok)window.close();else say(bili?'这个页面还没准备好，刷新后再试。':'这个页面不让扩展进入。','error');
 });
})().catch(()=>{});
// 阅读模式, 存文章: any web page with a text on it, and B 站's own articles.
(async()=>{
 const [t]=await chrome.tabs.query({active:true,currentWindow:true}),u=t?.url||'',other=!!globalThis.__BTR_UNIVERSAL_CORE__?.siteOrigin(u),article=/^https:\/\/www\.bilibili\.com\/(?:read\/(?:mobile\/)?(?:cv)?\d|opus\/\d)/i.test(u);
 if(!other&&!article)return;
 const pair=$('readPair');pair.hidden=false;if(article){$('readOpen').classList.remove('primary');$('quick').parentElement.after(pair);}
 for(const[id,what]of[['readOpen','toggle'],['readSave','save']])$(id).addEventListener('click',async()=>{
  const r=await chrome.runtime.sendMessage({type:'reader-page',tab:t.id,what}).catch(()=>null);
  if(r?.ok)window.close();else say('这个页面不让扩展进入。','error');
 });
})().catch(()=>{});
let reachable=false,pinged=null;
for(const n of document.querySelectorAll('[data-version]'))n.textContent=chrome.runtime.getManifest().version;
// "更多" stays the way it was left.
const more=$('more');try{more.open=localStorage.getItem('btr-popup-more')==='1';}catch(_){}
more.addEventListener('toggle',()=>{try{localStorage.setItem('btr-popup-more',more.open?'1':'');}catch(_){}});
// Read live from the tab every second: infinite-feed batches (current / loaded) and 换一批 history are different things.
function homeLine(d){
 const f=d.feed,parts=['首页'];
 if(f&&f.loaded>1)parts.push(`往下刷：正在看第 ${f.current} 批，已加载 ${f.loaded} 批${f.paused?'（已暂停）':f.loading?'（加载中…）':''}`);
 else if(f)parts.push('往下刷已开启，快到底自动加载下一批');
 if(d.historyCount>1)parts.push(`换一批记录 ${d.historyCount} 组，可回看`);
 if(parts.length===1)parts.push('打开视频后这里显示下载速度和缓冲');
 return parts.join(' · ');
}
async function update(){
 if(!tab?.id)return;
 let d=null;try{d=await chrome.tabs.sendMessage(tab.id,{type:'flow-get-state'});}catch(_){}
 if(d){
  const s=d.stats,t=d.telemetry;reachable=true;
  // Live numbers only mean something on a playing video; elsewhere show one honest line instead of three dashes.
  const live=!!s&&(Number(s.totalSpeedBps)>0||Number(s.bufferedAhead)>0||Number(s.activeThreads)>0||!!t?.policy?.name);
  $('metrics').hidden=!live;
  if(live){
   ui.effects.numerals($('speed'),(Math.max(0,Number(s.totalSpeedBps)||0)/1048576).toFixed(2));
   ui.effects.numerals($('buffer'),Math.max(0,Number(s.bufferedAhead)||0).toFixed(1));
   ui.effects.numerals($('threads'),Math.max(0,Number(s.activeThreads)||0));
  }
  $('profile').textContent=t?.policy?.name?`${t.policy.name} · 自动并发上限 ${t.policy.cap} · 缓冲目标 ${t.policy.ahead}s`:(d.home?homeLine(d):'这个页面没有正在播放的视频；打开视频后这里显示下载速度和缓冲。');
  $('warning').textContent=t?.policy?.decodeWarning?'缓冲充足但掉帧偏多：更可能是解码问题。可在播放器播放策略中试 HEVC / AVC。':s?.lastError||'';
  return;
 }
 // Only www pages report live state. Live rooms, the mobile site, space, search… still run the quick
 // panel, which answers a ping: the tab is a B 站 page and every switch here works on it.
 if(!pinged?.ok){try{pinged=await chrome.tabs.sendMessage(tab.id,{type:'flow-quick-ping'});}catch(_){pinged=null;}}
 reachable=!!pinged?.ok;$('metrics').hidden=true;$('warning').textContent='';
 $('profile').textContent=reachable?(pinged.host==='live.bilibili.com'?'直播间不显示下载速度，下面的开关照常可用。':'这个页面没有实时数据，下面的开关照常可用。'):'当前标签页没连上扩展。如果已在 B 站，请刷新页面。';
}
// Meters are built once and then updated in place, so the bars glide instead of re-growing.
const meters={};
function meter(id,label){
 if(meters[id])return meters[id];
 const el=document.createElement('div'),head=document.createElement('div'),l=document.createElement('span'),b=document.createElement('b'),bar=document.createElement('div'),i=document.createElement('i'),foot=document.createElement('div');
 head.className='usage-head';l.textContent=label;head.append(l,b);bar.className='meter';i.style.transform='scaleX(0)';bar.append(i);foot.className='usage-foot';el.append(head,bar,foot);
 $('focusUsage').append(el);return(meters[id]={el,b,i,foot});
}
function paint(id,label,m,extra=''){
 const x=meter(id,label);ui.effects.numerals(x.b,m.limit?`${m.percent}%`:f.fmt(m.seconds));
 requestAnimationFrame(()=>{x.i.style.transform=`scaleX(${(m.limit?m.percent:0)/100})`;});
 x.i.classList.toggle('full',!!(m.limit&&m.seconds>=m.limit));
 x.foot.textContent=`${f.fmtReset(m.resetAt)}${m.resetAt?' 重置':''}${extra}`;
}
async function focus(){
 try{
  const [r,lock]=await Promise.all([chrome.runtime.sendMessage({type:'focus-check'}),chrome.runtime.sendMessage({type:'lock-state'})]);
  $('saveError').hidden=!r?.saveError;
  const ll=$('lockline');ll.hidden=!lock?.locked;
  if(lock?.locked){const n=Object.keys(lock.pending||{}).length;ll.textContent=`自律锁开启中 · 放宽需要 ${lock.cooldownHours} 小时冷却${lock.hasPassword?'或密码':''}${n?` · ${n} 项放宽等待生效`:''}`;}
  if(!r||r.error||!r.enabled||!r.window){$('focusUsage').replaceChildren();for(const k in meters)delete meters[k];return;}
  paint('w','5 小时窗口',r.window,r.videoLimit?` · 视频 ${r.videos}/${r.videoLimit}`:'');paint('k','本周',r.week);
 }catch(_){}
}
// A newer release (only where the store does not update the extension by itself): one line at the top, linking to the release page.
chrome.runtime.sendMessage({type:'update-state'}).then(r=>{
 const u=r?.supported&&r.update;if(!u||!/^https:\/\/github\.com\//.test(u.url||''))return;
 $('updateVer').textContent=`有新版本 ${u.version}`;$('updateNotes').textContent=u.notes||'';$('update').href=u.url;$('update').hidden=false;
}).catch(()=>{});
// A toolbar popup normally disappears on blur. Its standalone tab can
// remain open in the background for hours, so never poll while hidden.
let usageTimer=0,statsTimer=0;
function polling() {
 clearInterval(usageTimer);clearInterval(statsTimer);
 if(document.hidden)return;
 focus();
 usageTimer=setInterval(focus,3000);
 statsTimer=setInterval(update,1000);
}
document.addEventListener('visibilitychange',()=>{polling();if(!document.hidden)update();});
init().catch(e=>say(e.message,'error'));
polling();

/* ---------- today, and the last half year a day at a time ---------- */
(function today(){
 const st=globalThis.__BTR_STATS_CORE__,SVG='http://www.w3.org/2000/svg',WEEKS=26,C=10,G=2.6;
 async function paint(){
  const now=Date.now(),key=st.dayKey(now),items=await chrome.storage.local.get(st.storageKeys(now,WEEKS*7+7)),data=st.assemble(items,now);
  const day=n=>Number(data.days[st.addDays(key,n)]?.s)||0,seconds=day(0),m=Math.floor(seconds/60);
  ui.effects.numerals($('todayMin'),m>=60?`${Math.floor(m/60)}:${String(m%60).padStart(2,'0')}`:m);$('todayUnit').textContent=m>=60?'小时':'分钟';
  let sum=0,n=0;for(let i=-7;i<0;i++){sum+=day(i);if(day(i)>=60)n++;}
  $('todaySub').textContent=n?`最近 7 天平均每天 ${st.fmt(sum/7)}`:seconds?'今天是有记录的第一天':'在 B 站看过的时间会记在这里';
  const c=st.calendar(data,st.addDays(st.weekKey(now),-7*(WEEKS-1)),key),svg=document.createElementNS(SVG,'svg');
  svg.setAttribute('viewBox',`0 0 ${WEEKS*(C+G)-G} ${7*(C+G)-G}`);
  c.weeks.forEach((w,x)=>w.forEach((d,y)=>{if(!d)return;const r=document.createElementNS(SVG,'rect');for(const[k,v]of Object.entries({class:'heat','data-l':d.level,x:x*(C+G),y:y*(C+G),width:C,height:C,rx:2.4}))r.setAttribute(k,v);svg.append(r);}));
  $('todayCal').replaceChildren(svg);$('todayCal').setAttribute('aria-label',`最近半年，${Object.values(data.days).filter(d=>d.s>=60).length} 天有观看记录`);
 }
 chrome.storage.local.onChanged.addListener(c=>{if(Object.keys(c).some(k=>k.startsWith(st.DAY_PREFIX)))paint().catch(()=>{});});
 paint().catch(()=>{});
})();
/* ---------- 浅色 / 深色 / 跟随系统 ---------- */
(function theme(){
 const seg=$('theme'),all=[...seg.querySelectorAll('button')];
 const paint=v=>{const cur=v==='light'||v==='dark'?v:'system';for(const b of all){const on=b.dataset.v===cur;b.setAttribute('aria-checked',String(on));b.tabIndex=on?0:-1;}};
 const set=async v=>{try{await chrome.storage.sync.set({uiTheme:v});paint(v);}catch(e){say(e.message,'error');}};
 for(const b of all)b.addEventListener('click',()=>set(b.dataset.v));
 seg.addEventListener('keydown',e=>{const d={ArrowLeft:-1,ArrowRight:1}[e.key];if(!d)return;e.preventDefault();const i=all.findIndex(b=>b.getAttribute('aria-checked')==='true'),n=all[(i+d+3)%3];set(n.dataset.v);n.focus();});
 chrome.storage.sync.get({uiTheme:'system'}).then(s=>paint(s.uiTheme));
 chrome.storage.sync.onChanged.addListener(c=>{if(c.uiTheme)paint(c.uiTheme.newValue);});
})();
