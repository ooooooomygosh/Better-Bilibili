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
  say(k==='enabled'?($(k).checked?'已开启视频加速。':'已关闭视频加速。'):'已保存。新的请求会使用更新后的策略。','ok');
  // The player hooks are installed when the page starts, so the master switch needs a reload.
  if(k==='enabled'&&tab?.id&&reachable)$('reload').hidden=false;
 }catch(e){say(e.message,'error');}
});
// 空降助手: the content script listens to storage changes, so this takes effect at once (no reload).
chrome.storage.sync.get({sbEnabled:true}).then(s=>{$('sbEnabled').checked=s.sbEnabled;});
$('sbEnabled').addEventListener('change',async()=>{try{const on=$('sbEnabled').checked;await chrome.storage.sync.set({sbEnabled:on,sbChosen:true});say(on?'空降助手已开启，当前视频立即生效。':'空降助手已关闭。','ok');}catch(e){say(e.message,'error');}});
// 悬停预览: the homepage reads these from storage on every hover, so changes apply at once (a playing clip follows too).
const pvSeg=$('homePreview'),pvMute=$('homePreviewMuted');
function pvPaint(mode,muted){for(const b of pvSeg.querySelectorAll('button')){const on=b.dataset.v===mode;b.setAttribute('aria-checked',String(on));b.tabIndex=on?0:-1;}pvMute.checked=muted;pvMute.closest('.pv-mute').classList.toggle('off',mode!=='video');pvMute.disabled=mode!=='video';}
chrome.storage.sync.get({homePreview:'video',homePreviewMuted:true}).then(s=>pvPaint(['frames','off'].includes(s.homePreview)?s.homePreview:'video',s.homePreviewMuted!==false));
for(const b of pvSeg.querySelectorAll('button'))b.addEventListener('click',async()=>{try{await chrome.storage.sync.set({homePreview:b.dataset.v});pvPaint(b.dataset.v,pvMute.checked);say(b.dataset.v==='video'?'悬停时像 B 站一样播放视频。':b.dataset.v==='frames'?'悬停时逐帧预览，左右移动鼠标拖动画面。':'已关闭悬停预览。','ok');}catch(e){say(e.message,'error');}});
pvSeg.addEventListener('keydown',e=>{if(!['ArrowLeft','ArrowRight'].includes(e.key))return;e.preventDefault();const bs=[...pvSeg.querySelectorAll('button')],i=bs.findIndex(b=>b.getAttribute('aria-checked')==='true'),n=bs[(i+(e.key==='ArrowRight'?1:bs.length-1))%bs.length];n.click();n.focus();});
pvMute.addEventListener('change',async()=>{try{await chrome.storage.sync.set({homePreviewMuted:pvMute.checked});say(pvMute.checked?'悬停播放默认静音。':'悬停播放会带声音。','ok');}catch(e){say(e.message,'error');}});
$('reloadBtn').onclick=async()=>{try{await chrome.tabs.reload(tab.id);window.close();}catch(e){say(e.message,'error');}};
$('options').onclick=()=>chrome.runtime.openOptionsPage();
$('report').onclick=async()=>{try{await chrome.tabs.create({url:chrome.runtime.getURL('ui/report.html')});window.close();}catch(e){say(e.message,'error');}};
$('quick').onclick=async()=>{try{await chrome.tabs.sendMessage(tab.id,{type:'flow-quick-open'});window.close();}catch(_){say('这个标签页打不开快捷面板。请先打开或刷新 B 站页面。','error');}};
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

/* ---------- 液态玻璃迷你仪表板 ---------- */
(function initPopupDelight(){
 const st=globalThis.__BTR_STATS_CORE__,delight=globalThis.__BTR_STUDIO_DELIGHT__,sc=globalThis.__BTR_SCENE_CORE__;
 if(!st||!delight)return;
 const SVG='http://www.w3.org/2000/svg';
 const svgEl=(tag,attrs)=>{const n=document.createElementNS(SVG,tag);for(const[k,v]of Object.entries(attrs||{}))n.setAttribute(k,String(v));return n;};

 function paintThemePills(val){
  const cur=val==='light'||val==='dark'?val:'system';
  for(const b of document.querySelectorAll('#popupThemePills button')){
   const on=b.dataset.themeVal===cur;
   b.setAttribute('aria-checked',String(on));
   b.tabIndex=on?0:-1;
  }
 }

 function paintPresetPills(activeId){
  for(const b of document.querySelectorAll('#popupPresetPills button')){
   b.setAttribute('aria-pressed',String(b.dataset.quickPreset===activeId));
  }
 }

 async function refreshHero(){
  try{
   const now=Date.now();
   const [items,s]=await Promise.all([
    chrome.storage.local.get(st.storageKeys(now)),
    chrome.storage.sync.get({enabled:true,strategy:'auto',sbEnabled:true,sceneMode:'normal',uiTheme:'system',glassIntensity:'frosted',accentMode:'auto',accentTheme:null,slateLight:true,slateImmersive:false})
   ]);
   document.documentElement.dataset.btrGlass=delight.normalizeGlassIntensity(s.glassIntensity);
   paintThemePills(s.uiTheme);
   paintPresetPills(delight.matchScenePreset(s));

   const modeObj=sc?.MODES?.[sc.mode(s.sceneMode)]||{label:'日常'};
   const badge=$('popupModeBadge');
   if(badge)badge.textContent=modeObj.label+'模式';

   const assembled=st.assemble(items,now);
   const todayKey=st.dayKey(now);
   const dayKeys=[];
   for(let i=6;i>=0;i--)dayKeys.push(st.addDays(todayKey,-i));
   const daySecs=dayKeys.map(k=>Number(assembled.days?.[k]?.s)||0);
   const todayRec=assembled.days?.[todayKey]||{s:0,n:0,b:0,h:Array(24).fill(0)};
   const todayEst=delight.estimateSavings({seconds:todayRec.s,videos:todayRec.n,brakes:todayRec.b,activeDays:todayRec.s>=60?1:0,hours:todayRec.h},s);

   const mbNode=$('popupSavedMB'),minNode=$('popupTodayMin');
   if(mbNode)mbNode.textContent=String(Math.round(todayEst.savedMB));
   if(minNode)minNode.textContent='今日 '+Math.round((todayRec.s||0)/60)+' 分钟';

   // Compact Activity Ring (today's saved MB vs 35 MB daily milestone)
   const ringHost=$('popupRing');
   if(ringHost){
    const geom=delight.ringGeometry(todayEst.savedMB>0?Math.max(0.08,todayEst.savedMB/35):0.06,18,4.5);
    const sv=svgEl('svg',{viewBox:'0 0 46 46',width:46,height:46});
    const defs=svgEl('defs'),gr=svgEl('linearGradient',{id:'p-ring-g',x1:'0%',y1:'0%',x2:'100%',y2:'100%'});
    gr.append(svgEl('stop',{offset:'0%','stop-color':'#34d399'}),svgEl('stop',{offset:'100%','stop-color':'#06b6d4'}));
    defs.append(gr);sv.append(defs);
    sv.append(svgEl('circle',{class:'p-ring-track',cx:23,cy:23,r:geom.radius,'stroke-width':4.5}));
    const arc=svgEl('circle',{class:'p-ring-arc',cx:23,cy:23,r:geom.radius,'stroke-width':4.5,stroke:'url(#p-ring-g)','stroke-dasharray':geom.circumference,'stroke-dashoffset':geom.circumference});
    sv.append(arc);
    const lbl=document.createElement('span');lbl.className='p-ring-pct';lbl.textContent=Math.min(999,geom.pct)+'%';
    ringHost.replaceChildren(sv,lbl);
    requestAnimationFrame(()=>{arc.setAttribute('stroke-dashoffset',String(geom.dashOffset));});
   }

   // 7-day Sparkline
   const sparkHost=$('popupSpark');
   if(sparkHost){
    const sp=delight.sparklinePoints(daySecs,78,28,4);
    const sv=svgEl('svg',{viewBox:'0 0 78 28',width:78,height:28});
    const defs=svgEl('defs'),gr=svgEl('linearGradient',{id:'p-spark-fill',x1:'0%',y1:'0%',x2:'0%',y2:'100%'});
    gr.append(svgEl('stop',{offset:'0%','stop-color':'var(--ui-accent)','stop-opacity':'0.34'}),svgEl('stop',{offset:'100%','stop-color':'var(--ui-accent)','stop-opacity':'0'}));
    defs.append(gr);sv.append(defs);
    sv.append(svgEl('path',{d:sp.areaPath,fill:'url(#p-spark-fill)'}));
    sv.append(svgEl('path',{d:sp.linePath,fill:'none',stroke:'var(--ui-accent)','stroke-width':'2','stroke-linecap':'round','stroke-linejoin':'round'}));
    const last=sp.points[sp.points.length-1];
    if(last)sv.append(svgEl('circle',{cx:last.x,cy:last.y,r:2.6,fill:'var(--ui-accent)'}));
    sparkHost.replaceChildren(sv);
   }
  }catch(_){}
 }

 for(const b of document.querySelectorAll('#popupThemePills button')){
  b.addEventListener('click',async()=>{
   try{
    const val=b.dataset.themeVal;
    await chrome.storage.sync.set({uiTheme:val});
    paintThemePills(val);
    say(val==='light'?'已切到浅色外观。':val==='dark'?'已切到深色外观。':'外观已设为跟随系统。','ok');
   }catch(e){say(e.message,'error');}
  });
 }

 for(const b of document.querySelectorAll('#popupPresetPills button')){
  b.addEventListener('click',async()=>{
   const preset=delight.resolveScenePreset(b.dataset.quickPreset);
   if(!preset)return;
   try{
    await chrome.storage.sync.set(preset.settings);
    globalThis.__BTR_ACCENT__?.preview?.(preset.settings.accentMode,preset.settings.accentTheme);
    document.documentElement.dataset.btrGlass=preset.settings.glassIntensity;
    paintThemePills(preset.settings.uiTheme);
    paintPresetPills(preset.id);
    say('已切换为「'+preset.name+'」风格。','ok');
   }catch(e){say(e.message,'error');}
  });
 }

 chrome.storage.onChanged.addListener((_,area)=>{if(area==='sync'||area==='local')refreshHero();});
 refreshHero();
})();
