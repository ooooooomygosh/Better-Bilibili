'use strict';
const $=id=>document.getElementById(id);
const ui=globalThis.__BTR_UI__,focusCore=globalThis.__BTR_FOCUS_CORE__,homeCore=globalThis.__BTR_HOME_CORE__,lockCore=globalThis.__BTR_LOCK_CORE__,filterCore=globalThis.__BTR_FILTER_CORE__,cleanCore=globalThis.__BTR_CLEAN_CORE__,sbCore=globalThis.__BTR_SB_CORE__,statsCore=globalThis.__BTR_STATS_CORE__,sceneCore=globalThis.__BTR_SCENE_CORE__,tweaks=globalThis.__BTR_PLAYER_TWEAKS_CORE__,studioCore=globalThis.__BTR_STUDIO_CORE__,slateCore=globalThis.__BTR_SLATE_CORE__;
const el=(tag,cls,text)=>{const n=document.createElement(tag);if(cls)n.className=cls;if(text!=null)n.textContent=text;return n;};

/* ---------- settings schema ----------
 * One entry per plain setting; the page renders it, loads it, saves it on change and makes it searchable.
 *   key      storage key (also the control's id)
 *   at       '<section id>.<group>' — a [data-group] mount in options.html; an unknown group is created
 *            at the end of the section (give it a heading with `title`)
 *   adv      true → the row goes into the section's 高级 disclosure instead
 *   type     'switch' | 'select' | 'number' | 'text' | 'password'
 *            'source': a switch plus an action select stored under `act` (空降助手 片段来源)
 *   label, hint
 *   options  select only: [[value, text], …] (values keep the type of the default)
 *   min, max, step, unit   number only
 *   def      default value; only needed when no core module declares the key
 *   area     'sync' (default) | 'local'
 *   reload   true → the status line says the change needs a video-page reload
 *   show     s => bool: the row only applies in that state (still findable by search)
 *   enabled  s => bool: greyed out and inert when false
 *   kw       extra search words
 * Watch-limit keys (focus-core) are saved through the service worker automatically, so the
 * self-discipline lock keeps working for them. */
const TOAST_SCOPE=[['never','关闭'],['handled','自动跳过后'],['all','所有提示']];
// Rows that take their options from a core module are left out when that module is not on the page.
const row=(core,f)=>core?[f]:[];
const FIELDS=[
 // 首页
 {key:'filterDedupe',at:'home.mode',type:'switch',label:'去掉重复推荐',hint:'前几批出现过的视频，换一批后不再显示。',show:s=>!s.homeInfinite},
 {key:'homeHistory',at:'home.mode',type:'switch',label:'可回看上一批',hint:'在本机保存每一批推荐，手滑了能翻回去。',show:s=>!s.homeInfinite},
 {key:'homeInfiniteSize',at:'home.mode',type:'select',label:'每批视频数',hint:'每次请求 12 个，和 B 站一样；一批由 1–3 次请求合并。',options:[[12,'12 个'],[24,'24 个'],[36,'36 个']],show:s=>s.homeInfinite},
 {key:'homePreview',at:'home.mode',type:'select',label:'悬停预览',hint:'鼠标停在封面上时。逐帧预览可以左右移动鼠标拖动画面。',options:[['video','播放视频'],['frames','逐帧预览'],['off','关闭']],show:s=>s.homeInfinite},
 {key:'homePreviewMuted',at:'home.mode',type:'switch',label:'悬停播放静音',hint:'也可以直接点视频右下角的喇叭，会记住。',show:s=>s.homeInfinite,enabled:s=>s.homePreview==='video'},
 {key:'homeEnabled',at:'home.look',type:'switch',label:'首页净化与操作栏',hint:'关掉即恢复 B 站原生首页。'},
 {key:'homeTheme',at:'home.look',type:'select',label:'首页背景',hint:'纯黑只在深色时生效，把背景换成 #000，不动图片和视频。',options:[['native','跟随 B 站'],['oled','纯黑']]},
 {key:'homeHideAds',at:'home.hide',type:'switch',label:'广告卡片',hint:'只认明确的广告标记。'},
 {key:'homeHideCarousel',at:'home.hide',type:'switch',label:'整个大图轮播',hint:'腾出位置给推荐网格。'},
 {key:'homeHideBanner',at:'home.hide',type:'switch',label:'顶部季节横幅'},
 {key:'homeInfiniteThreads',at:'home.mode',adv:true,type:'select',label:'往下刷的同时请求数',hint:'越多越快，也越容易被限流。',options:[[1,'1 · 最稳'],[2,'2 · 默认'],[3,'3 · 最快']]},
 // 屏蔽
 {key:'filterEnabled',at:'filter.main',type:'switch',label:'启用屏蔽规则',hint:'关掉后下面的列表、条件和白名单都先不生效，内容留着。'},
 // Durations are stored in seconds and typed in minutes; the two ends are saved together (see saveDuration).
 {key:'filterDurationMin',at:'filter.cond',type:'number',label:'最短时长',hint:'比这更短的视频不显示，0 表示不限。',min:0,max:1440,step:1,unit:'分钟',scale:60,kw:'时长 短视频',enabled:s=>s.filterEnabled},
 {key:'filterDurationMax',at:'filter.cond',type:'number',label:'最长时长',hint:'比这更长的视频不显示，0 表示不限。',min:0,max:1440,step:1,unit:'分钟',scale:60,kw:'时长 长视频',enabled:s=>s.filterEnabled},
 {key:'filterViewsMin',at:'filter.cond',type:'number',label:'最低播放量',hint:'播放量不到这个数的视频不显示，0 表示不限。',min:0,max:1e9,step:1000,unit:'次',enabled:s=>s.filterEnabled},
 {key:'filterMaxAgeDays',at:'filter.cond',type:'number',label:'只看最近',hint:'发布时间比这更早的视频不显示，0 表示不限。',min:0,max:36500,step:1,unit:'天',kw:'发布时间 老视频',enabled:s=>s.filterEnabled},
 {key:'filterHideVertical',at:'filter.cond',type:'switch',label:'隐藏竖屏视频',hint:'推荐接口不带画面比例，打开后要逐个多查一次，结果缓存在本机。',enabled:s=>s.filterEnabled},
 // 观看额度
 {key:'focusEnabled',at:'focus.main',type:'switch',label:'启用观看额度',hint:'额度用完时暂停视频，到点自动恢复。'},
 {key:'focusWindowMinutes',at:'focus.limits',type:'number',label:'每 5 小时可看',hint:'0 表示不限。',min:0,max:300,step:5,unit:'分钟'},
 {key:'focusWeeklyHours',at:'focus.limits',type:'number',label:'每周可看',hint:'0 表示不限。周额度用完时，5 小时窗口有余量也会暂停。',min:0,max:168,step:1,unit:'小时'},
 {key:'focusWindowVideos',at:'focus.limits',type:'number',label:'每 5 小时可看视频数',hint:'0 表示不限。播放满 10 秒算一个，分 P 算同一个，正在看的可以看完。',min:0,max:500,step:1,unit:'个'},
 {key:'focusStrict',at:'focus.limits',type:'switch',label:'严格模式',hint:'不提供「再看 5 分钟」「再看 1 个」「跳过休息」。'},
 {key:'focusSessionMinutes',at:'focus.pomodoro',type:'number',label:'连续观看',hint:'看满后强制休息，0 表示关闭。暂停超过一个休息时长会重新计时。',min:0,max:240,step:5,unit:'分钟'},
 {key:'focusBreakMinutes',at:'focus.pomodoro',type:'number',label:'休息',min:1,max:120,step:1,unit:'分钟'},
 // 播放
 {key:'sceneStudyComments',at:'play.scene',type:'switch',label:'学习模式保留评论',hint:'想看讨论或做笔记时打开。'},
 ...row(tweaks,{key:'sceneStudySpeed',at:'play.scene',type:'select',label:'学习模式默认倍速',hint:'进入学习模式后，新打开的视频用这个速度。',options:(tweaks?.STUDY_SPEEDS||[]).map(v=>[v,v?`${v}x`:'不改'])}),
 ...row(slateCore,{key:'slateEnabled',at:'quick.slate',type:'switch',label:'场记界面',hint:'把推荐、播放器和工具栏连成一个界面。关闭后恢复 B 站原有布局。',kw:'场记 界面 外观 主题 重设计 皮肤 原版'}),
 ...row(slateCore,{key:'slateHero',at:'quick.slate',type:'switch',label:'每批放大一个',hint:'这批里播放最多、或者弹幕讨论最热的那个，放大占第一格，下面写着它的播放和弹幕数。',enabled:s=>s.slateEnabled,kw:'主角 大卡 推荐'}),
 ...row(slateCore,{key:'slateSameTab',at:'quick.slate',type:'switch',label:'在当前标签页打开视频',hint:'从首页和热门、排行、历史等列表点视频时不开新标签，封面会飞进播放器。按住 Ctrl / ⌘ 点照样开新标签。关掉后都开新标签。',enabled:s=>s.slateEnabled,kw:'新标签 转场 打开方式'}),
 ...row(slateCore,{key:'slateMotion',at:'quick.slate',type:'switch',label:'转场和入场动画',hint:'系统设了「减少动态效果」时一律不播。',enabled:s=>s.slateEnabled,kw:'动画 动效 转场'}),
 ...row(slateCore,{key:'slateGlassPlayer',at:'quick.slate',type:'switch',label:'玻璃控制条',hint:'播放器的控制条浮在画面上。全屏和网页全屏时用 B 站原来的样子。',enabled:s=>s.slateEnabled,kw:'控制条 播放器 玻璃'}),
 ...row(slateCore,{key:'slateLight',at:'quick.slate',type:'switch',label:'环境光',hint:'用视频封面给播放器四周染色，暂停后渐暗。',enabled:s=>s.slateEnabled,kw:'光影 背光 氛围光 氛围灯 ambilight'}),
 ...row(slateCore,{key:'slateLiveLight',at:'quick.slate',type:'switch',label:'跟随画面取色',hint:'仅在本机低频取色。高于 1080p、取色耗时过长或出现掉帧时，自动用回封面。',enabled:s=>s.slateEnabled&&s.slateLight&&s.slateMotion,kw:'实时取色 环境光 性能 卡顿 封面 氛围灯 ambilight'}),
 ...row(slateCore,{key:'slateImmersive',at:'quick.slate',type:'switch',label:'自动进入影院',hint:'播放时静置约 3 秒放大画面，移动鼠标、暂停或滚动即可恢复。点播放器的宽屏键可保持放大，按 Esc 退出。',enabled:s=>s.slateEnabled,kw:'沉浸 专注 隐藏 影院'}),
 ...row(slateCore,{key:'slateCinemaSize',at:'quick.slate',type:'select',label:'影院画面大小',hint:'自动适配浏览器窗口并保留完整画面。自动进入和手动宽屏共用这个尺寸。',options:[['auto','自动适配'],['90','90%'],['80','80%']],enabled:s=>s.slateEnabled&&s.studioEnabled,kw:'沉浸 电影 影院 画幅 画面 缩放 宽屏 黑边'}),
 ...row(slateCore,{key:'slatePalette',at:'quick.slate',type:'switch',label:'命令面板',hint:'按 /、⌘ K 或 Ctrl K 搜视频、切换深浅色。在视频页输入「影院」即可切换影院模式。',enabled:s=>s.slateEnabled,kw:'命令 搜索 快捷键 ctrl k'}),
 ...row({defaults:{slateHud:true}},{key:'slateHud',at:'quick.slate',type:'switch',label:'灵动控制岛',hint:'在播放器上方用玻璃小胶囊显示音量、倍速和跳转；倍速大于 1 时显示「倍速中」。',enabled:s=>s.slateEnabled,kw:'HUD 音量 倍速 跳转 控制岛 hud'}),
 ...row({defaults:{slateTilt:true}},{key:'slateTilt',at:'quick.slate',type:'switch',label:'卡片 3D 微倾',hint:'鼠标停在视频卡片上时，卡片轻轻朝指针倾斜，并有一道跟随的光泽。触屏和「减少动态效果」下不启用。',enabled:s=>s.slateEnabled&&s.slateMotion,kw:'倾斜 视差 光泽 卡片 tilt'}),
 ...row(studioCore,{key:'studioEnabled',at:'play.layout',type:'switch',label:'视频放一侧，另一侧放工具和推荐',hint:'视频按窗口高度放到最大，旁边一栏放工作台、弹幕列表、选集和推荐。想隐藏、排序或调宽度，点视频页工作台右上角的布局图标。关掉就是 B 站原版。',kw:'布局 宽屏 侧栏 排版 隐藏 推荐 弹幕列表'}),
 ...row(studioCore,{key:'studioSide',at:'play.layout',type:'select',label:'视频位置',options:Object.entries(studioCore?.SIDES||{}),enabled:s=>s.studioEnabled}),
 ...row(studioCore,{key:'studioTitle',at:'play.layout',type:'select',label:'视频标题',hint:'精简是一行标题，播放器能再大一些。',options:Object.entries(studioCore?.TITLES||{}),enabled:s=>s.studioEnabled}),
 ...row(tweaks,{key:'autoplayMode',at:'play.autoplay',type:'select',label:'自动连播',hint:'只连播合集：分 P 和合集照常往下播，播完不跳去推荐视频。播完就停：分 P 和合集也不自动播下一个。',options:Object.entries(tweaks?.AUTOPLAY||{}).map(([v,x])=>[v,x.label]),kw:'连播 下一个 推荐'}),
 ...row(tweaks,{key:'autoplayStopAtListEnd',at:'play.autoplay',type:'switch',label:'播完列表就停',hint:'分 P 或合集播到最后一个后，不再跳去推荐视频。',enabled:s=>s.autoplayMode==='native'}),
 ...row(tweaks,{key:'speedRemember',at:'play.speed',type:'switch',label:'记住倍速',hint:'换视频、重新打开都沿用上次的倍速。'}),
 ...row(tweaks,{key:'speedSteps',at:'play.speed',type:'switch',label:'倍速快捷键',hint:'Shift+> 加速、Shift+< 减速，每次 0.25。',kw:'快捷键 加速 减速'}),
 {key:'commentLocation',at:'play.comments',type:'switch',label:'显示评论 IP 属地',hint:'只显示 B 站公开的省份或地区，没有数据时不显示。不查询也不保存精确 IP。'},
 ...row(tweaks,{key:'playerDefaultMode',at:'play.more',type:'select',label:'默认播放器尺寸',hint:'打开视频时自动切到这个尺寸。',options:Object.entries(tweaks?.SCREEN||{}).map(([v,x])=>[v,x.label]),kw:'宽屏 网页全屏'}),
 // 空降助手
 {key:'sbEnabled',at:'sponsor.main',type:'switch',label:'启用空降助手',hint:'改动立即生效，不用刷新。'},
 {key:'sbShowBar',at:'sponsor.main',type:'switch',label:'在进度条上标出片段'},
 {key:'sbMute',at:'sponsor.main',type:'switch',label:'处理「静音」片段',hint:'播放到时自动静音。'},
 ...sbCore.SOURCES.map(x=>({key:sbCore.srcKey(x.name),act:sbCore.actKey(x.name),at:'sponsor.source',type:'source',label:x.label,hint:x.hint+(x.name==='ai'?'。需要先在「AI 助手」里填好模型':'')+'。',kw:'来源'})),
 {key:'sbDanmakuVotes',at:'sponsor.source',type:'number',label:'弹幕指路门槛',hint:'至少几位观众指向同一个时间才算数。',min:2,max:50,step:1,unit:'人',enabled:s=>s[sbCore.srcKey('danmaku')]},
 {key:'sbSubmit',at:'sponsor.marks',type:'switch',label:'同时提交到社区',hint:'标注先存本机，开启后再上传到社区服务器。'},
 {key:'sbUseDefaultServers',at:'sponsor.server',type:'switch',label:'使用内置社区服务器',hint:`关掉后只用你自己填的地址。内置：${sbCore.DEFAULT_SERVERS.map(u=>new URL(u).host).join('、')}。`},
 {key:'sbToastSeconds',at:'sponsor.main',adv:true,type:'number',label:'跳过提示停留',hint:'提示里有「撤销」，可以退回片段开头。',min:1,max:30,step:1,unit:'秒'},
 {key:'sbMinDuration',at:'sponsor.main',adv:true,type:'number',label:'忽略短片段',hint:'短于这个时长的片段不处理，0 表示不忽略。',min:0,max:60,step:1,unit:'秒'},
 {key:'sbToastCompact',at:'sponsor.main',adv:true,type:'select',label:'缩小跳过提示',options:TOAST_SCOPE},
 {key:'sbToastFade',at:'sponsor.main',adv:true,type:'select',label:'淡化跳过提示',options:TOAST_SCOPE},
 // AI 助手 (the model and its key are set on ui/ai.html)
 {key:'aiEnabled',at:'ai.main',type:'switch',label:'开启 AI 助手',hint:'关着时视频页没有 AI 入口，也不发任何请求。',def:false},
 {key:'aiButton',at:'ai.main',type:'switch',label:'在视频页显示 AI 助手按钮',hint:'关掉后仍可从快捷面板打开。',def:true,enabled:s=>s.aiEnabled},
 {key:'aiDefaultTab',at:'ai.main',type:'select',label:'打开面板先看哪一项',options:[['brief','速览'],['outline','大纲'],['mindmap','思维导图'],['quiz','自测'],['comments','评论区']],def:'brief',enabled:s=>s.aiEnabled},
 {key:'aiOneClick',at:'ai.main',type:'switch',label:'点开就生成',hint:'点 AI 助手或切到没生成过的标签，直接开始。',def:true,enabled:s=>s.aiEnabled},
 {key:'aiAutoRun',at:'ai.main',type:'switch',label:'打开视频时自动分析',hint:'自动跑上面选的那一项，结论显示在按钮上，会多花 token。',def:false,enabled:s=>s.aiEnabled},
 {key:'aiFeed',at:'ai.main',type:'switch',label:'首页 AI 找视频',hint:'用一句话找视频，按发布时间和时长等条件筛选。',def:true,enabled:s=>s.aiEnabled},
 {key:'aiThinking',at:'ai.main',adv:true,type:'select',label:'思考',hint:'不思考最快；难的追问可以调高。',options:[['off','不思考'],['low','少想'],['medium','适中'],['high','深想'],['auto','模型默认']],def:'off',enabled:s=>s.aiEnabled},
 {key:'aiDetail',at:'ai.main',adv:true,type:'select',label:'详细程度',options:[['short','简要'],['normal','标准'],['long','详细']],def:'normal',enabled:s=>s.aiEnabled},
 {key:'aiAsrAuto',at:'ai.main',adv:true,type:'switch',label:'没字幕时自动听写',hint:'需要先在 AI 助手设置里配好语音识别。',def:true,enabled:s=>s.aiEnabled},
 {key:'aiBudget',at:'ai.main',adv:true,type:'number',label:'上下文：每次最多送多少字幕',hint:'超过就分几段同时读再汇总。本地小模型建议 8000 左右。',min:2000,max:400000,step:1000,unit:'tokens',def:24000},
 // 加载加速
 {key:'enabled',at:'speed.main',type:'switch',label:'启用视频加速',hint:'出现黑屏时先关掉这里试试。',reload:true},
 {key:'strategy',at:'speed.main',type:'select',label:'观看策略',hint:'自动会按时长、码率、倍速和卡顿调整。',options:[['auto','自动'],['smooth','稳播优先'],['fast','起播优先'],['economy','省流']]},
 {key:'mode',at:'speed.main',type:'select',label:'CDN 路线',hint:'自动会保留原始地址，同时试大陆和海外节点。自定义节点在视频页的高级播放设置里选。',options:[['auto','自动'],['mainland','大陆优先'],['overseas','海外优先'],['custom','自定义']]},
 {key:'liveEnabled',at:'speed.main',type:'switch',label:'直播与回放加速',reload:true},
 {key:'episodeEnabled',at:'speed.main',type:'switch',label:'剧集加速',hint:'番剧和影视只走兼容模式，DRM 和试看交回原生播放器。'},
 {key:'speculatePrerender',at:'speed.main',type:'switch',label:'在后台先打开视频页',hint:'首页上眼前的几张卡片，会先在后台取好视频页；鼠标停在卡片上或按下时，再把那一页整个准备好，点开就能看。电脑内存紧张时，浏览器会跳过后一步。',def:true,kw:'预渲染 预加载 秒开 打开速度'},
 {key:'takeover',at:'speed.main',adv:true,type:'select',label:'播放内核',hint:'全接管由扩展管理媒体缓冲；兼容保留 B 站原生内核，只加速分段下载，缓冲目标和起播门槛由 B 站决定。',options:[['full','全接管'],['compat','兼容']],reload:true},
 {key:'autoConcurrency',at:'speed.main',adv:true,type:'switch',label:'自动线程数'},
 {key:'smartPolicy',at:'speed.main',adv:true,type:'switch',label:'按视频类型和播放状态调整策略'},
 {key:'maxAutoThreads',at:'speed.main',adv:true,type:'select',label:'自动并发上限',hint:'策略可能用得更少，不会为了凑数多发请求。',options:[[4,'4'],[8,'8'],[16,'16'],[32,'32'],[64,'64']]},
 {key:'memoryBudgetMB',at:'speed.main',adv:true,type:'select',label:'预缓冲预算',hint:'按码率换算成缓冲时长，不是浏览器的内存上限；音频、解码器和在途数据另算。',options:[[32,'32 MiB'],[64,'64 MiB'],[96,'96 MiB'],[128,'128 MiB']]},
 {key:'smoothQualitySwitch',at:'speed.main',adv:true,type:'switch',label:'平滑切换清晰度',hint:'换清晰度时只替换画面轨，声音和进度不中断；遇到花屏可以关掉。',def:true,enabled:s=>s.takeover!=='compat'},
 {key:'floatingButton',at:'speed.main',adv:true,type:'switch',label:'播放设置悬浮按钮',hint:'仅在快捷面板不可用的页面显示。',def:true},
 // 外观与快捷键
 {key:'uiTheme',at:'quick.look',type:'select',label:'深浅色',hint:'B 站页面、扩展的面板、弹窗和设置页都用这一个。选浅色或深色就锁定，B 站自己的主题设置不再起作用；页面顶部的太阳 / 月亮按钮改的是同一项。',options:[['system','跟随系统'],['light','浅色'],['dark','深色']]},
 {key:'quickFab',at:'quick.look',type:'switch',label:'显示页面悬浮按钮',hint:'关掉后，从扩展图标或快捷键打开快捷面板。'},
 // 检查与回退
 {key:'updateCheck',at:'help.update',type:'switch',label:'有新版本时提醒我',hint:'仅手动安装的版本每天向 GitHub 查一次，不带任何账号信息。',def:true},
 // 净化: one switch per rule in clean-core; 首页 rules sit with the other homepage cards.
 ...cleanCore.groups().flatMap(({group,rules},i)=>rules.map(r=>({key:r.key,at:group==='首页'?'home.hide':`clean.g${i}`,title:group,type:'switch',label:r.label,hint:r.hint})))
];
const BY_KEY=Object.fromEntries(FIELDS.map(f=>[f.key,f]));
const LOCAL=new Set(FIELDS.filter(f=>f.area==='local').map(f=>f.key));
const declared=area=>Object.fromEntries(FIELDS.filter(f=>'def' in f&&(f.area==='local')===(area==='local')).map(f=>[f.key,f.def]));
const defaults={...declared('sync'),glassIntensity:'frosted',accentMode:'auto',accentTheme:null,enabled:true,liveEnabled:false,episodeEnabled:true,autoConcurrency:true,smartPolicy:true,strategy:'auto',mode:'auto',maxAutoThreads:32,memoryBudgetMB:64,takeover:'full',...homeCore.defaults,...focusCore.defaults,filterEnabled:true,filterDedupe:true,filterDurationMin:0,filterDurationMax:0,filterViewsMin:0,filterMaxAgeDays:0,filterHideVertical:false,...cleanCore.defaults,quickFab:true,uiTheme:'system',...sbCore.defaults,...statsCore.defaults,...sceneCore.defaults,...tweaks?.defaults,...(studioCore?Object.fromEntries(Object.entries(studioCore.defaults).filter(([k])=>k!=='studioNoticeSeen')):{}),...slateCore?.defaults,slateHud:true,slateTilt:true};
const localDefaults=declared('local');
const kind=k=>typeof (k in defaults?defaults[k]:localDefaults[k]);
const known=k=>k in defaults||k in localDefaults;
const LISTS=filterCore.LIST_KEYS,BLOCK=['filterKeywords','filterUps','filterTags','filterZones'],KIND=filterCore.LIST_KIND;
const FOCUS=new Set(Object.keys(focusCore.defaults));

/* ---------- render the schema into the page ---------- */
function fieldRow(f){
 const r=el('div','set'),t=el('div','set-text'),l=el('label','lbl',f.label),c=el('div','set-ctl');let input;
 r.dataset.key=f.key;if(f.kw)r.dataset.kw=f.kw;l.htmlFor=f.key;t.append(l);
 if(f.hint){const h=el('p','hint',f.hint);h.id=f.key+'Hint';t.append(h);}
 if(f.type==='switch'||f.type==='source'){const s=el('span','switch');input=el('input');input.type='checkbox';input.setAttribute('role','switch');s.append(input,el('span'));
  if(f.type==='source'){const a=el('select');a.id=f.act;a.setAttribute('aria-label',`${f.label}的片段怎么处理`);for(const v of sbCore.SOURCE_ACTIONS){const o=el('option',null,sbCore.SOURCE_ACTION_LABEL[v]);o.value=v;a.append(o);}c.append(a);}
  c.append(s);}
 else if(f.type==='select'){input=el('select');for(const[v,text]of f.options){const o=el('option',null,text);o.value=String(v);input.append(o);}c.append(input);}
 else{input=el('input');input.type=f.type;c.append(input);
  if(f.type==='number'){for(const a of ['min','max','step'])if(f[a]!=null)input[a]=String(f[a]);input.inputMode='numeric';}
  else{input.autocomplete='off';input.spellcheck=false;if(f.placeholder)input.placeholder=f.placeholder;}
  if(f.unit)c.append(el('span','unit',f.unit));}
 input.id=f.key;if(f.hint)input.setAttribute('aria-describedby',f.key+'Hint');
 r.append(t,c);return r;
}
function groupFor(f){
 const sec=$(f.at.split('.')[0]),at=f.adv?`${sec.id}.adv`:f.at;
 let g=sec.querySelector(`[data-group="${at}"]`);if(g)return g;
 g=el('div','group');g.dataset.group=at;
 const tail=sec.querySelector(':scope>.adv,:scope>.sec-foot');
 if(f.adv){const d=el('details','adv');d.append(el('summary',null,'高级'),g);const foot=sec.querySelector(':scope>.sec-foot');if(foot)foot.before(d);else sec.append(d);}
 else{if(f.title)g.dataset.title=f.title;if(tail)tail.before(g);else sec.append(g);}
 return g;
}
(function(){
 for(const f of FIELDS){const g=groupFor(f),slot=g.querySelector(':scope>[data-fields]'),row=fieldRow(f);if(slot)slot.before(row);else g.append(row);}
 for(const m of document.querySelectorAll('[data-fields]'))m.remove();
 // Mounts that received nothing are reserved places: hide them, and drop the section (and its nav entry) if it is empty.
 for(const g of document.querySelectorAll('.sec .group')){
  if(!g.children.length){(g.parentElement.matches('.adv')?g.parentElement:g).hidden=true;continue;}
  if(g.dataset.title){const h=el('h3','group-title',g.dataset.title);h.hidden=g.hidden;g.before(h);}
 }
 for(const sec of document.querySelectorAll('.sec'))if(![...sec.querySelectorAll('.group')].some(g=>!g.hidden&&!g.closest('[hidden]')||g.id==='lockOn')){sec.hidden=true;document.querySelector(`.toc a[href="#${sec.id}"]`)?.closest('li').remove();}
 for(const n of document.querySelectorAll('[data-version]'))n.textContent=chrome.runtime.getManifest?.().version||'';
})();
/* ---------- 空降助手分类（由分类表生成） ---------- */
(function(){const box=$('sbCats');if(!box)return;
 for(const c of sbCore.CATEGORIES){const f=el('div','field'),l=el('label'),sw=el('i','sb-swatch'),sel=el('select');
  sel.id=sbCore.key(c.name);l.htmlFor=sel.id;sw.style.background=c.color;l.append(sw,c.label);
  for(const o of sbCore.OPTIONS){if(c.name==='poi_highlight'&&o==='auto')continue;const op=el('option',null,c.name==='jumpscare'&&o==='auto'?'自动静音':sbCore.OPTION_LABEL[o]);op.value=o;sel.append(op);}
  f.append(l,sel);box.append(f);}
 $('sbCatsRow').dataset.kw='分类 '+sbCore.CATEGORIES.map(c=>c.label).join(' ');
})();

/* ---------- in-page dialog (replaces confirm / prompt; focus trap, Esc, labelled) ---------- */
let dialogOpen=null;
function dialog({title,text,ok='确定',cancel='取消',alt='',danger=false,fields=[]}){
 if(dialogOpen)dialogOpen.close(null);
 return new Promise(resolve=>{
  const back=el('div','modal-back'),box=el('div','modal'),h=el('h3',null,title),p=el('p','muted',text||''),acts=el('div','actions'),err=el('p','field-error');
  box.setAttribute('role','dialog');box.setAttribute('aria-modal','true');
  const id='dlg-'+Math.random().toString(36).slice(2);h.id=id+'-t';p.id=id+'-d';box.setAttribute('aria-labelledby',h.id);box.setAttribute('aria-describedby',p.id);
  err.hidden=true;err.setAttribute('role','alert');box.append(h,p);
  const inputs=fields.map(f=>{const l=el('label','field'),i=el('input'),t=el('span',null,f.label);i.type=f.type||'text';i.autocomplete=f.autocomplete||'off';if(f.placeholder)i.placeholder=f.placeholder;if(f.value!=null)i.value=f.value;l.append(t,i);box.append(l);return i;});
  box.append(err);
  const no=el('button',null,cancel),yes=el('button',danger?'primary danger-fill':'primary',ok);no.type=yes.type='button';
  no.hidden=!cancel;acts.append(no);
  if(alt){const other=el('button',null,alt);other.type='button';other.onclick=()=>close('alt');acts.append(other);} // A second way to say yes; resolves 'alt'.
  acts.append(yes);box.append(acts);back.append(box);document.body.append(back);
  const before=document.activeElement;document.querySelector('main')?.setAttribute('inert','');$('toc')?.setAttribute('inert','');
  ui.animate(back,[{opacity:0},{opacity:1}],{duration:ui.MOTION.fast});ui.animate(box,[{opacity:0,transform:'translateY(8px) scale(.98)'},{opacity:1,transform:'none'}],{duration:ui.MOTION.mid});
  const close=v=>{if(dialogOpen!==api)return;dialogOpen=null;document.querySelector('main')?.removeAttribute('inert');$('toc')?.removeAttribute('inert');document.removeEventListener('keydown',key,true);ui.fadeOut(back,ui.MOTION.fast);before?.focus?.({preventScroll:true});resolve(v);};
  const submit=()=>{const vals=inputs.map(i=>i.value);const msg=fields.map((f,k)=>f.check?.(vals[k],vals)).find(Boolean);if(msg){fieldError(inputs[0],null);err.textContent=msg;err.hidden=false;shake(box);return;}close(fields.length?vals:true);};
  const key=e=>{
   if(e.key==='Escape'){e.preventDefault();e.stopPropagation();close(null);}
   else if(e.key==='Enter'&&e.target.tagName==='INPUT'){e.preventDefault();submit();}
   else if(e.key==='Tab'){const f=[...box.querySelectorAll('input,button')].filter(n=>!n.hidden);const i=f.indexOf(document.activeElement);if(e.shiftKey&&i<=0){e.preventDefault();f.at(-1).focus();}else if(!e.shiftKey&&i===f.length-1){e.preventDefault();f[0].focus();}}
  };
  document.addEventListener('keydown',key,true);
  back.addEventListener('pointerdown',e=>{if(e.target===back)close(null);});
  no.onclick=()=>close(null);yes.onclick=submit;
  const api={close};dialogOpen=api;
  (inputs[0]||(danger?no:yes)).focus();
 });
}
function shake(n){ui.animate(n,[{transform:'translateX(0)'},{transform:'translateX(-6px)'},{transform:'translateX(5px)'},{transform:'translateX(-3px)'},{transform:'translateX(0)'}],{duration:320,easing:'ease-out'});}
/** Show an error right under the field it is about (and shake the field); null clears it. */
function fieldError(input,msg){
 const slot=input&&document.getElementById(input.id+'Err')||null;
 if(!slot)return false;
 slot.textContent=msg||'';slot.hidden=!msg;input.toggleAttribute('aria-invalid',!!msg);
 if(msg){shake(input);input.focus();}
 return true;
}

/* ---------- load / save ---------- */
let savingCount=0,cur={};
// The status tab shows while something is being said and then steps away, so it never sits over the rows; an error
// and a save in progress stay until the next word. Reading time grows with the text.
let statusTimer=0;
function status(text,kind){
 const bar=$('savebar');bar.classList.toggle('saving',kind==='saving');bar.classList.toggle('error',kind==='error');
 ui.flash($('saved'),text,kind==='error'?'error':kind==='ok'?'ok':'');
 bar.classList.add('shown');clearTimeout(statusTimer);
 if(kind!=='error'&&kind!=='saving')statusTimer=setTimeout(()=>bar.classList.remove('shown'),Math.max(2400,String(text).length*120));
}
function read(k){
 const n=$(k),t=kind(k);if(t==='boolean')return n.checked;if(t!=='number')return n.value;
 // Number fields are clamped to their declared range, and the field shows what was actually saved.
 const f=BY_KEY[k];let v=Number(n.value);if(!Number.isFinite(v))v=Number(cur[k]??defaults[k]);
 if(n.type==='number'&&f){if(f.min!=null)v=Math.max(f.min,v);if(f.max!=null)v=Math.min(f.max,v);if(String(v)!==n.value)n.value=String(v);}
 return f?.scale?Math.round(v*f.scale):v;
}
function write(k,val){const n=$(k);if(!n||n===document.activeElement&&n.type==='number')return;const sc=BY_KEY[k]?.scale;if(kind(k)==='boolean')n.checked=!!val;else n.value=String(sc?Math.round(Number(val||0)/sc*100)/100:val??'');}
function populate(s){for(const k of [...Object.keys(defaults),...Object.keys(localDefaults)])write(k,s[k]);}
/** Rows that only apply in some state (`show`) or depend on another setting (`enabled`). */
function applyRules(s){
 for(const f of FIELDS){
  const row=document.querySelector(`.set[data-key="${f.key}"]`);if(!row)continue;
  if(f.show)row.classList.toggle('na',!f.show(s));
  if(f.enabled){const on=!!f.enabled(s);row.classList.toggle('off',!on);$(f.key).disabled=!on;}
  if(f.act)$(f.act).disabled=!s[f.key];
 }
 // 预缓冲时长 only applies to the full takeover.
 const compat=s.takeover==='compat';$('bufferAhead').disabled=compat;$('bufferAhead').closest('.set').classList.toggle('off',compat);
}
// Block lists can be split over several storage items; filter-core reads and writes them whole.
const FILTER=new Set(filterCore.KEYS);
async function load(){
 const [s,l,fl]=await Promise.all([chrome.storage.sync.get({...defaults,...filterCore.defaults}),Object.keys(localDefaults).length?chrome.storage.local.get(localDefaults):{},filterCore.load(chrome.storage.sync)]);
 // 跟随 B 站 is gone: a stored 'bili' is 跟随系统, here and (through ui-kit) on every page.
 if(s.uiTheme==='bili'){s.uiTheme='system';chrome.storage.sync.set({uiTheme:'system'}).catch(()=>{});}
 cur={...s,...l,...homeCore.settings(s),...focusCore.settings(s),...fl,...cleanCore.settings(s),...sbCore.settings(s)};
 populate(cur);showMode(cur);showLists(cur);showServers(cur);applyRules(cur);showBuffer().catch(()=>{});
}

// Watch-limit keys go through the service worker so the self-discipline lock can hold back loosening.
async function saveFocus(changes,password){
 const r=await chrome.runtime.sendMessage({type:'focus-set',changes,password});
 if(r?.error)throw new Error(r.error);
 if(r?.lock)renderLock(r.lock);
 const later=Object.values(r?.deferred||{});
 if(later.length){await load();status(`自律锁：放宽的改动已排队，将在 ${focusCore.fmtReset(Math.max(...later))} 生效（或在「自律锁」里输入密码立即生效）。`,'ok');return false;}
 return true;
}
async function save(changes){
 savingCount++;status('正在保存…','saving');
 try{
  const f={},o={},l={},x={};for(const[k,v]of Object.entries(changes))(FOCUS.has(k)?f:LOCAL.has(k)?l:FILTER.has(k)?x:o)[k]=v;
  if(Object.keys(o).length)await chrome.storage.sync.set(o);
  if(Object.keys(l).length)await chrome.storage.local.set(l);
  let dropped=0;
  if(Object.keys(x).length){const r=await filterCore.save(chrome.storage.sync,x);if(!r.ok)throw new Error(r.error||'屏蔽规则没写进去');Object.assign(o,r.values);dropped=Object.values(r.dropped||{}).reduce((n,a)=>n+a.length,0);}
  let plain=true;if(Object.keys(f).length)plain=await saveFocus(f);
  Object.assign(cur,o,l,plain?f:{});applyRules(cur);
  if(Object.keys(x).length&&!dropped)showLists(cur);
  if(Object.keys(f).length)focusUsage();
  if(dropped){showLists(cur);status(`列表放满了，最早的 ${dropped} 条没保存。`,'error');}
  else if(plain){
   const reload=Object.keys(changes).some(k=>BY_KEY[k]?.reload);
   status(reload?'已自动保存。播放内核与加速开关在刷新视频页后生效。':'已自动保存。','ok');
  }
 }catch(e){status(`没保存上：${e.message}`,'error');await load().catch(()=>{});}
 finally{savingCount--;}
}
$('settings').addEventListener('submit',e=>e.preventDefault()); // Enter in a field must not reload the page.
// Every control saves on its own "change" (number fields on blur / Enter, so typing 9 → 90 never saves 9).
document.addEventListener('change',e=>{
 const k=e.target?.id;if(!k||!known(k))return;
 if(k==='filterDurationMin'||k==='filterDurationMax'){saveDuration();return;}
 save({[k]:read(k)});
});
$('restore').onclick=async()=>{
 if(!await dialog({title:'恢复默认设置？',text:'所有开关和选项回到默认值。推荐历史、用量记录、屏蔽规则、自定义服务器、你的标注和 AI 的模型配置不动。',ok:'恢复默认'}))return;
 // Not settings but things the user typed in or collected: custom servers stay (as do the lists, marks and AI config, which are not in `defaults`).
 const back={...defaults,...localDefaults,bufferAheadAuto:true};delete back.sbServers;
 await save(back);await load();
};
$('clearHistory').onclick=async()=>{if(!await dialog({title:'清空推荐历史？',text:'本扩展保存的全部推荐批次都会删除，此操作无法撤销。',ok:'清空',danger:true}))return;try{await chrome.storage.local.set({flowHistoryClearedAt:Date.now()});const all=await chrome.storage.local.get(null);const keys=Object.keys(all).filter(k=>k.startsWith('flowHistory:'));await chrome.storage.local.remove(keys);status(`已清空 ${keys.length} 组推荐历史；之后刷到的推荐仍会记录，关闭「可回看上一批」可停止。`,'ok');}catch(e){status(e.message,'error');}};
$('statsClear').onclick=async()=>{if(!await dialog({title:'清空观看统计？',text:'所有周报数据（每天的时长、视频数、UP 主和踩刹车次数）都会删除，此操作无法撤销。不影响观看额度的用量。',ok:'清空',danger:true}))return;try{const r=await chrome.runtime.sendMessage({type:'stats-clear'});if(r?.error)throw new Error(r.error);status('已清空观看统计。','ok');}catch(e){status(e.message,'error');}};
for(const b of document.querySelectorAll('[data-preset]'))b.onclick=()=>{const[m,w,v,sm,br]=b.dataset.preset.split(',').map(Number);save({focusWindowMinutes:m,focusWeeklyHours:w,focusWindowVideos:v,focusSessionMinutes:sm,focusBreakMinutes:br,focusEnabled:true}).then(load);};
// Changes made elsewhere (popup, quick panel, the lock's own revert) show up here at once.
chrome.storage.onChanged.addListener((changes,area)=>{
 if(area==='sync'&&(Object.keys(changes).some(k=>k in defaults)||filterCore.touches(changes))&&!savingCount)load().catch(()=>{});
 if(area==='local'&&Object.keys(changes).some(k=>k in localDefaults)&&!savingCount)load().catch(()=>{});
 if(area==='local'&&changes.focusLock)refreshLock();
 if(area==='sync'&&(changes.bufferAheadAuto||changes.bufferAheadSeconds)&&!savingCount)showBuffer().catch(()=>{});
 if(area==='local'&&changes[sbCore.LOCAL_KEY])showMarks();
 if(area==='local'&&changes.aiUsage)showAiUsage();
 if(area==='local'&&(changes.aiConfig||changes.aiProfiles)||area==='sync'&&changes.aiEnabled)showAiStatus();
 if(area==='local'&&changes.updateInfo||area==='sync'&&changes.updateCheck)showUpdate();
});

/* ---------- self-discipline lock ---------- */
let lock={locked:false};
const lockSay=(t,k)=>ui.flash($('lockStatus'),t,k);
// Password problems are shown right under the password field (and the field shakes); everything else below the buttons.
function lockErr(e){const m=String(e?.message||e);if(/密码/.test(m)&&!$('lockOn').hidden&&lock.hasPassword&&fieldError($('lockAuth'),m)){$('lockStatus').textContent='';return;}lockSay(m,'error');}
for(const id of ['lockAuth','lockPassword','lockPassword2'])$(id).addEventListener('input',()=>{fieldError($(id),null);if(id==='lockPassword')fieldError($('lockPassword2'),null);});
const send=async m=>{const r=await chrome.runtime.sendMessage(m);if(r?.error)throw new Error(r.error);return r;};
function renderLock(v){
 lock=v||{locked:false};
 $('lockOff').hidden=lock.locked;$('lockOn').hidden=!lock.locked;
 $('lockPill').textContent=lock.locked?'已开启':'未开启';$('lockPill').classList.toggle('plain',!lock.locked);
 document.querySelectorAll('[data-lock-badge]').forEach(n=>n.hidden=!lock.locked);
 if(!lock.locked){if(/排队/.test($('saved').textContent))status('已自动保存。','ok');return;}
 $('lockSummary').textContent=`开启于 ${new Date(lock.createdAt).toLocaleString('zh-CN',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'})} · 冷却期 ${lock.cooldownHours} 小时 · ${lock.hasPassword?'已设置密码':'未设置密码（只能等冷却期）'}${lock.lockoutUntil?` · 密码输错太多次，${focusCore.fmtReset(lock.lockoutUntil)} 后可再试`:''}`;
 if(document.activeElement!==$('lockCooldownOn'))$('lockCooldownOn').value=String(lock.cooldownHours);
 $('lockAuth').closest('.set').hidden=!lock.hasPassword;
 const ul=$('lockPending');ul.replaceChildren();
 const entries=Object.entries(lock.pending||{});
 for(const[k,p]of entries){
  const li=el('li'),t=el('span',null,lockCore.describe(k,p.value)),sm=el('small',null,`${focusCore.fmtReset(p.effectiveAt)} 生效 · 还要 ${focusCore.fmtLeft(p.effectiveAt-Date.now())}`),c=el('button','small','撤销');t.append(sm);
  c.type='button';c.onclick=async()=>{try{renderLock(await send({type:'lock-cancel',key:k}));lockSay('已撤销这项放宽。','ok');await load();}catch(e){lockSay(e.message,'error');}};
  li.append(t,c);ul.append(li);
 }
 $('lockApplyNow').hidden=!(entries.length&&lock.hasPassword);
 // The save bar must not keep saying "queued" once nothing is waiting any more.
 if(!entries.length&&/排队/.test($('saved').textContent))status('已自动保存。','ok');
 $('lockRemove').textContent=lock.pending?.remove?'解除自律锁（已排队）':'解除自律锁';
}
async function refreshLock(){try{renderLock(await send({type:'lock-state'}));}catch(_){}}
$('lockCreate').onclick=async()=>{
 const pw=$('lockPassword').value,pw2=$('lockPassword2').value;
 try{
  if(pw&&pw.length<4){fieldError($('lockPassword2'),'密码至少 4 位。');return;}
  if(pw!==pw2){fieldError($('lockPassword2'),'两次输入的密码不一样。');return;}
  const cd=Number($('lockCooldown').value);
  if(!await dialog({title:'开启自律锁？',text:`开启后，放宽额度要等 ${cd} 小时${pw?'（或输入密码）':''}才生效，包括解除自律锁本身。收紧随时立即生效。`,ok:'开启自律锁'}))return;
  renderLock(await send({type:'lock-create',newPassword:pw,cooldownHours:cd}));
  $('lockPassword').value=$('lockPassword2').value='';
  lockSay('自律锁已开启。收紧随时生效，放宽要等冷却期。','ok');await load();
 }catch(e){lockErr(e);}
};
const auth=()=>$('lockAuth').value;
$('lockCooldownOn').onchange=async e=>{
 try{const r=await send({type:'lock-cooldown',cooldownHours:Number(e.target.value),password:auth()});renderLock(r);
  lockSay(r.deferredAt?`缩短冷却期已排队，将在 ${focusCore.fmtReset(r.deferredAt)} 生效。`:'冷却期已更新。','ok');}
 catch(err){lockErr(err);refreshLock();}
};
$('lockApplyNow').onclick=async()=>{
 const p=lock.pending||{},changes={};for(const[k,x]of Object.entries(p))if(FOCUS.has(k))changes[k]=x.value;
 try{
  if(!auth()){fieldError($('lockAuth'),'请先输入自律锁密码。');return;}
  if(Object.keys(changes).length){const r=await send({type:'focus-set',changes,password:auth()});renderLock(r.lock);}
  if(p.cooldownHours)renderLock(await send({type:'lock-cooldown',cooldownHours:p.cooldownHours.value,password:auth()}));
  if(p.remove)renderLock(await send({type:'lock-remove',password:auth()}));
  $('lockAuth').value='';fieldError($('lockAuth'),null);lockSay('密码正确，等待中的改动已立即生效。','ok');await load();
  status('密码正确，等待中的改动已立即生效。','ok');
 }catch(e){lockErr(e);}
};
$('lockChangePw').onclick=async()=>{
 const had=lock.hasPassword,min=v=>v&&v.length<4?'密码至少 4 位。':!v?'请输入新密码。':null;
 const fields=[...(had?[{label:'当前密码',type:'password',autocomplete:'current-password',check:v=>v?null:'请输入当前密码。'}]:[]),
  {label:had?'新密码（至少 4 位）':'密码（至少 4 位）',type:'password',autocomplete:'new-password',check:min},
  {label:'再输入一次',type:'password',autocomplete:'new-password',check:(v,all)=>v!==all[had?1:0]?'两次输入的密码不一样。':null}];
 const vals=await dialog({title:had?'修改自律锁密码':'设置自律锁密码',text:had?'需要当前密码。忘记密码时只能等冷却期解除自律锁。':'设置后，输入密码可以让放宽立即生效。可以让朋友帮你设一个你不知道的密码。',ok:'保存密码',fields});
 if(!vals)return;
 const current=had?vals[0]:'',next=vals[had?1:0];
 try{renderLock(await send({type:'lock-password',newPassword:next,password:current}));fieldError($('lockAuth'),null);lockSay('密码已更新。','ok');}catch(e){lockErr(e);}
};
$('lockRemove').onclick=async()=>{
 try{
  const pw=auth();
  if(!pw&&!await dialog({title:'排队解除自律锁？',text:`没有输入密码：解除会在 ${lock.cooldownHours} 小时冷却期后生效（忘记密码也走这条路），期间随时可以撤销。${lock.hasPassword?'有密码的话，先在「自律锁密码」里输入即可立即解除。':''}`,ok:'排队解除',danger:true}))return;
  const r=await send({type:'lock-remove',password:pw});renderLock(r);$('lockAuth').value='';fieldError($('lockAuth'),null);
  lockSay(r.locked?`解除已排队，将在 ${focusCore.fmtReset(r.deferredAt)} 生效；期间随时可以撤销。`:'自律锁已解除。','ok');
 }catch(e){lockErr(e);}
};

/* ---------- usage meters: built once, updated in place ---------- */
const meters={};
function meter(id,label){
 if(meters[id])return meters[id];
 const row=el('div','usage-row'),head=el('div','usage-head'),l=el('span',null,label),t=el('b'),track=el('div','meter'),fill=el('i'),foot=el('div','usage-foot');
 head.append(l,t);fill.style.transform='scaleX(0)';track.append(fill);row.append(head,track,foot);
 $('focusUsage').append(row);return(meters[id]={row,t,fill,foot});
}
function paint(id,label,m,f,extra){
 const x=meter(id,label);x.t.textContent=m.limit?`已用 ${m.percent}%`:`已看 ${f.fmt(m.seconds)}`;
 requestAnimationFrame(()=>{x.fill.style.transform=`scaleX(${(m.limit?m.percent:0)/100})`;});
 x.fill.classList.toggle('full',!!(m.limit&&m.seconds>=m.limit));
 x.foot.textContent=(m.limit?`${f.fmt(m.seconds)} / ${f.fmt(m.limit)}`:'不限')+(extra||'')+` · ${f.fmtReset(m.resetAt)}${m.resetAt?' 重置':''}`;
}
async function focusUsage(){try{const r=await chrome.runtime.sendMessage({type:'focus-check'});if(!r||r.error)return;
 let warn=$('focusUsage').querySelector('.save-error');
 if(r.saveError){if(!warn){warn=el('p','field-error save-error','用量没能保存，浏览器存储可能已满。');warn.setAttribute('role','alert');$('focusUsage').prepend(warn);}}else warn?.remove();
 if(!r.window)return;
 paint('w','当前 5 小时窗口',r.window,focusCore,r.videoLimit?` · 视频 ${r.videos}/${r.videoLimit}`:'');paint('k','本周',r.week,focusCore);
 let sn=$('focusUsage').querySelector('.snoozes');if(r.snoozes){if(!sn){sn=el('p','hint snoozes');$('focusUsage').append(sn);}sn.textContent=`这个窗口里已经「再看」了 ${r.snoozes} 次`;}else sn?.remove();
}catch(_){}}

/* ---------- section nav: the section under the middle of the visible area is current ---------- */
const links=[...document.querySelectorAll('.toc nav a')],targets=links.map(a=>document.querySelector(a.getAttribute('href'))).filter(Boolean);
const navLinks=new Map(links.map(a=>[a.hash.slice(1),a]));
const bar=$('savebar'),toc=$('toc');
let navFrame=0,navCurrent=null,navPin=null,layout=null;
// The rules for a current section depend on layout, but its document coordinates
// stay constant through a wheel gesture. Keep those measurements until a section,
// the sticky bar, or the document itself actually changes size.
function measureNav(y){
 const top=Math.max(0,toc.getBoundingClientRect().bottom),bottom=innerHeight-bar.offsetHeight;
 const mid=(top+bottom)/2,span=bottom-mid;
 const sections=[];
 for(const section of targets){
  if(section.hidden||section.classList.contains('miss'))continue;
  const r=section.getBoundingClientRect();
  if(r.height)sections.push({section,start:r.top+y,end:r.bottom+y});
 }
 return {top,bottom,mid,span,limit:document.documentElement.scrollHeight-innerHeight,sections};
}
function navUpdate(){
 navFrame=0;
 if(navPin&&performance.now()<navPin.until){setNav(navPin.target);return;}
 navPin=null;
 const y=scrollY;
 const {top,bottom,mid,span,limit,sections}=layout||(layout=measureNav(y));
 const remaining=limit-y;
 // Over the last half viewport, let the last short sections take their turn.
 const line=y+mid+Math.max(0,span-Math.max(0,remaining));
 let cur=sections[0]?.section;
 for(const {section,start,end} of sections){
  if(start>line)break;
  cur=section;
  if(remaining>=span&&Math.min(end,y+bottom)-Math.max(start,y+top)>span)break;
 }
 if(remaining<=4)cur=sections.at(-1)?.section;
 setNav(cur);
}
function setNav(cur){
 if(cur===navCurrent)return;
 navLinks.get(navCurrent?.id)?.setAttribute('aria-current','false');
 navCurrent=cur;
 const anchor=navLinks.get(cur?.id);
 if(!anchor)return;
 anchor.setAttribute('aria-current','true');
 anchor.scrollIntoView({block:'nearest',inline:'nearest',container:'nearest'});
}
const navSoon=()=>{if(!navFrame)navFrame=requestAnimationFrame(navUpdate);};
const invalidateNav=()=>{layout=null;navSoon();};
addEventListener('scroll',navSoon,{passive:true});
addEventListener('resize',invalidateNav,{passive:true});
addEventListener('scrollend',()=>{navPin=null;navSoon();});
['wheel','touchstart','keydown'].forEach(t=>addEventListener(t,()=>{navPin=null;},{passive:true}));
const sizes=new ResizeObserver(entries=>{
 if(entries.some(e=>e.target===bar))document.body.style.paddingBottom=bar.offsetHeight+'px';
 invalidateNav();
});
for(const node of [bar,toc,document.body,...targets])sizes.observe(node,{box:'border-box'});
for(const a of links)a.addEventListener('click',e=>{
 const t=document.getElementById(a.hash.slice(1));
 if(!t)return;
 e.preventDefault();
 navPin={target:t,until:performance.now()+1300};
 setNav(t);
 t.scrollIntoView({behavior:ui.reduced.matches?'auto':'smooth',block:'start'});
 history.replaceState(null,'',a.hash);
});
for(const d of document.querySelectorAll('details.adv'))d.addEventListener('toggle',invalidateNav);
navUpdate();

/* ---------- search: filter rows by label, description and option text; highlight the hits ---------- */
const search=$('search');
const norm=t=>String(t||'').toLowerCase().replace(/\s+/g,'');
const rowText=r=>norm((r.querySelector('.set-text')||r).textContent+' '+(r.dataset.kw||'')+' '+[...r.querySelectorAll('option,.mode-card b,button')].map(o=>o.textContent).join(' '));
function highlight(q){
 if(!globalThis.CSS?.highlights||typeof Highlight!=='function')return;
 CSS.highlights.delete('btr-hit');if(!q)return;
 const ranges=[];
 for(const box of document.querySelectorAll('.sec:not(.miss) h2,.sec:not(.miss) .group-title:not(.miss),.sec:not(.miss) .set:not(.miss) :is(.lbl,.hint,.mode-card span)')){
  const walker=document.createTreeWalker(box,NodeFilter.SHOW_TEXT);
  for(let n;(n=walker.nextNode());){const text=n.data.toLowerCase();for(let i=text.indexOf(q);i>=0;i=text.indexOf(q,i+q.length)){const r=new Range();r.setStart(n,i);r.setEnd(n,i+q.length);ranges.push(r);}}
 }
 if(ranges.length)CSS.highlights.set('btr-hit',new Highlight(...ranges));
}
function applySearch(){
 const raw=search.value.trim(),q=norm(raw);
 document.body.classList.toggle('searching',!!q);
 let hits=0;
 for(const sec of document.querySelectorAll('.sec')){
  if(sec.hidden)continue;
  const secAll=!q||norm(sec.querySelector('h2').textContent).includes(q);let secHits=0;
  for(const g of sec.querySelectorAll('.group')){
   if(g.hidden||g.closest('[hidden]'))continue;
   const title=g.previousElementSibling?.classList.contains('group-title')?g.previousElementSibling:null;
   const all=secAll||!!title&&norm(title.textContent).includes(q);let n=0;
   for(const r of g.querySelectorAll(':scope>.set')){const hit=all||rowText(r).includes(q);r.classList.toggle('miss',!hit);if(hit&&!r.hidden)n++;}
   g.classList.toggle('miss',!n);title?.classList.toggle('miss',!n);secHits+=n;
  }
  for(const d of sec.querySelectorAll('details.adv')){
   const any=!!d.querySelector('.set:not(.miss)');d.classList.toggle('miss',!any);
   // Open 高级 while it holds a hit; put it back the way the reader left it when the search is cleared.
   if(q&&any){if(!('was' in d.dataset))d.dataset.was=d.open?'1':'';d.open=true;}
   else if('was' in d.dataset){d.open=d.dataset.was==='1';delete d.dataset.was;}
  }
  for(const n of sec.querySelectorAll(':scope>.sec-desc,:scope>.sec-foot'))n.classList.toggle('miss',!secAll);
  sec.classList.toggle('miss',!secHits);
  document.querySelector(`.toc a[href="#${sec.id}"]`)?.closest('li').classList.toggle('miss',!secHits);
  hits+=secHits;
 }
 $('noHit').hidden=!q||hits>0;$('noHit').querySelector('b').textContent=`没有找到「${raw}」`;
 $('searchCount').textContent=q?(hits?`${hits} 项`:''):'';
 highlight(raw.toLowerCase());invalidateNav();
}
search.addEventListener('input',e=>{if(!e.isComposing)applySearch();});
search.addEventListener('keydown',e=>{if(e.key==='Escape'&&!e.isComposing&&search.value){e.preventDefault();search.value='';applySearch();}});
$('searchClear').onclick=()=>{search.value='';applySearch();search.focus();};
// "/" jumps to the search box, like most settings pages.
addEventListener('keydown',e=>{if(e.key!=='/'||e.isComposing||e.ctrlKey||e.metaKey||e.altKey||dialogOpen)return;const t=e.composedPath()[0];if(t?.isContentEditable||/^(INPUT|TEXTAREA|SELECT)$/.test(t?.tagName))return;e.preventDefault();search.focus();search.select();});

/* ---------- 快捷键: shown as bound in the browser; changed on the browser's own shortcuts page ---------- */
async function showHotkey(){
 let keys='Alt+T';
 try{const all=await chrome.commands?.getAll?.();const c=all?.find(c=>c.name==='toggle-quick-panel');if(c)keys=c.shortcut||'';}catch(_){}
 const box=$('hotkey');// 'Alt+T' on Windows / Linux, '⌥T' on macOS: one key cap per key either way.
 const caps=keys.includes('+')?keys.split('+'):keys.match(/[⌃⌥⇧⌘]|[^⌃⌥⇧⌘]+/g)||[];
 box.replaceChildren(...(caps.length?caps.map(k=>el('kbd',null,k.trim())):[el('span','muted','未设置')]));
}
$('hotkeyEdit').onclick=async()=>{
 try{await chrome.tabs.create({url:'chrome://extensions/shortcuts'});}
 catch(_){status('打不开快捷键页面：请在地址栏输入 chrome://extensions/shortcuts（Edge 是 edge://extensions/shortcuts）。','error');}
};
showHotkey();addEventListener('focus',showHotkey);

// Usage and the lock countdown are read while the page is visible, every 30 s; a hidden tab asks nothing, so it
// does not keep the service worker awake.
let usageTimer=0;
function pollUsage(){
 clearInterval(usageTimer);usageTimer=0;if(document.hidden)return;
 const tick=()=>{focusUsage();if(lock.locked)refreshLock();};
 focusUsage();usageTimer=setInterval(tick,30000);
}
document.addEventListener('visibilitychange',pollUsage);
refreshLock();pollUsage();
if(location.hash)requestAnimationFrame(()=>document.querySelector(location.hash)?.scrollIntoView({block:'start'}));

/* ---------- 首页模式 ---------- */
function showMode(st){
 const mode=st.homeInfinite?'infinite':'batch';
 for(const r of document.querySelectorAll('input[name="homeMode"]'))r.checked=st.homeModeChosen!==false||st.homeInfinite?r.value===mode:false;
}
for(const r of document.querySelectorAll('input[name="homeMode"]'))r.addEventListener('change',()=>{if(r.checked)save({homeInfinite:r.value==='infinite',homeModeChosen:true}).then(load);});

/* ---------- 屏蔽：列表、条件、白名单（读写都走 filter-core） ---------- */
let lists=Object.fromEntries(LISTS.map(k=>[k,[]]));
function chipLabel(key,e){const up=KIND[key]==='ups'&&filterCore.parseUp(e);return up?(up.mid?(up.name?`${up.name}（UID ${up.mid}）`:`UID ${up.mid}`):e):key==='filterTags'?`#${e}`:e;}
function showLists(st){
 lists=Object.fromEntries(LISTS.map(k=>[k,st[k]||[]]));
 for(const box of document.querySelectorAll('.list-editor')){
  const key=box.dataset.list,ul=box.querySelector('.chiplist'),items=lists[key];
  ul.replaceChildren(...items.slice().reverse().map(e=>{const li=el('li'),t=el('span',null,chipLabel(key,e)),x=el('button',null,'×');
   x.type='button';x.setAttribute('aria-label',`移除 ${t.textContent}`);
   x.onclick=()=>saveList(key,filterCore.remove(lists[key],e));li.title=e;li.append(t,x);return li;}));
  if(!items.length)ul.append(el('li','none',BLOCK.includes(key)?'还没有规则':'还没有'));
 }
 const n=BLOCK.reduce((a,k)=>a+lists[k].length,0)+['filterDurationMin','filterDurationMax','filterViewsMin','filterMaxAgeDays','filterHideVertical'].filter(k=>st[k]).length;
 $('filterCount').textContent=`${n} 条规则`;
}
async function saveList(key,next){lists[key]=next;showLists({...cur,...lists});await save({[key]:next});showLists(cur);}
for(const box of document.querySelectorAll('.list-editor')){
 const key=box.dataset.list,input=box.querySelector('.add input'),addBtn=box.querySelector('.add button');
 // Not a <form>: the whole page is one form already, and nested forms are dropped by the parser.
 input.addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();add();}});
 addBtn.addEventListener('click',()=>add());
 function add(){
  const v=input.value.trim();if(!v){input.focus();return;}
  const entry=KIND[key]==='ups'&&/^\d{3,20}$/.test(v)?filterCore.upEntry(v):v;
  // These inputs have no error slot of their own: say it in the save bar and shake the field.
  const refuse=msg=>{status(msg,'error');shake(input);input.focus();};
  const bad=KIND[key]==='keywords'&&filterCore.regexProblem(entry);if(bad){refuse(bad);return;}
  const next=filterCore.add(lists[key],entry,KIND[key]);
  if(!next){refuse('已经在列表里了');return;}
  input.value='';saveList(key,next);input.focus();}
}
// 最短 / 最长时长 are one range: both ends go into the same save, and an upper end below the lower one is off.
const durNote=el('p','field-error');durNote.hidden=true;durNote.id='filterDurationNote';durNote.setAttribute('role','status');
document.querySelector('.set[data-key="filterDurationMax"] .set-text')?.append(durNote);
async function saveDuration(){
 const min=read('filterDurationMin'),max=read('filterDurationMax'),empty=max>0&&max<min;
 await save({filterDurationMin:min,filterDurationMax:max});
 if(empty)$('filterDurationMax').value='0';
 durNote.textContent=empty?`最长时长（${max/60} 分钟）比最短时长还短，按不限处理。`:'';durNote.hidden=!empty;
}
$('filterExport').onclick=async()=>{const text=JSON.stringify(filterCore.exportData(await chrome.storage.sync.get([...filterCore.SYNC_KEYS])),null,1);
 try{await navigator.clipboard.writeText(text);status('已把全部屏蔽规则复制到剪贴板，可以粘贴保存或分享。','ok');}
 catch(_){await dialog({title:'导出屏蔽规则',text:'复制下面的内容保存：',fields:[{label:'规则',value:text}],ok:'好',cancel:''});}};
$('filterImport').onclick=async()=>{const r=await dialog({title:'导入屏蔽规则',text:'粘贴之前导出的内容（会合并到现有规则里，不会删掉已有的）。',fields:[{label:'规则',value:''}],ok:'导入'});
 if(!r)return;const raw=Array.isArray(r)?r[0]:r?.values?.[0]??r;let data;try{data=JSON.parse(String(raw));}catch(_){status('没认出这段内容，请粘贴导出的完整文字。','error');return;}
 const m=filterCore.importData(await chrome.storage.sync.get([...filterCore.SYNC_KEYS]),data);if(!m){status('没认出这段内容，请粘贴导出的完整文字。','error');return;}
 if(Object.keys(m.changes).length){await save(m.changes);await load();if($('savebar').classList.contains('error'))return;}
 status(`已导入：新增 ${m.added} 条${m.skipped.length?`，${m.skipped.length} 条写法有误没有导入`:''}。`,'ok');};
$('filterClear').onclick=async()=>{if(!await dialog({title:'清空全部屏蔽规则？',text:'关键词、UP 主、标签和白名单都会删除，此操作无法撤销。时长、播放量这些条件不动。',ok:'清空',danger:true}))return;await save(Object.fromEntries(LISTS.map(k=>[k,[]])));await load();};

/* ---------- 空降助手: custom servers (one per line; lines that cannot be used are named, the rest is saved) ---------- */
const serversBox=$('sbServersText');
function serversError(msg){const slot=$('sbServersTextErr');slot.textContent=msg||'';slot.hidden=!msg;serversBox.toggleAttribute('aria-invalid',!!msg);}
function showServers(s){if(document.activeElement===serversBox||serversBox.hasAttribute('aria-invalid'))return;serversBox.value=(s.sbServers||[]).join('\n');}
serversBox.addEventListener('input',()=>serversError(null));
serversBox.addEventListener('change',async()=>{
 const {servers,invalid}=sbCore.parseServers(serversBox.value),typed=serversBox.value.split(/[\n,，;；\s]+/).filter(Boolean).length;
 await save({sbServers:servers});
 if(invalid.length)serversError(`这 ${invalid.length} 行不是能用的 https 地址，没有保存：${invalid.join('、')}`);
 else if(servers.length>=sbCore.MAX_SERVERS&&typed>servers.length)serversError(`最多 ${sbCore.MAX_SERVERS} 个，多出来的没有保存。`);
 else{serversError(null);if(document.activeElement!==serversBox)serversBox.value=servers.join('\n');}
});

/* ---------- 空降助手: 你的标注 (sb-core keeps them in storage.local; this page only calls its API) ---------- */
const MARKS_PAGE=20;let marksShown=MARKS_PAGE;
async function showMarks(){
 let list=[];try{list=await sbCore.local.list();}catch(_){}
 const videos=new Map();
 for(const g of list){if(!videos.has(g.bvid))videos.set(g.bvid,{title:g.title,segs:[]});videos.get(g.bvid).segs.push(g);}
 $('sbMarksCount').textContent=list.length?`${list.length} 条，在 ${videos.size} 个视频里。不同步，换电脑请先导出。`:'还没有标注。';
 $('sbMarksExport').disabled=$('sbMarksClear').disabled=!list.length;
 const rows=[];let n=0;
 for(const[bvid,v]of videos){
  if(n++>=marksShown)break;
  const li=el('li'),head=el('a','marks-title',v.title||bvid),segs=el('ul');
  head.href=`https://www.bilibili.com/video/${bvid}/`;head.target='_blank';head.rel='noopener';
  for(const g of v.segs.sort((a,b)=>a.p-b.p||a.start-b.start)){
   const row=el('li'),when=el('span','marks-time',(g.p>1?`P${g.p} `:'')+(g.category==='poi_highlight'?sbCore.fmt(g.start):`${sbCore.fmt(g.start)} – ${sbCore.fmt(g.end)}`)),x=el('button',null,'×');
   x.type='button';x.setAttribute('aria-label',`删除 ${v.title||bvid} ${when.textContent} 的标注`);
   x.onclick=async()=>{try{await sbCore.local.remove(g.bvid,g.id);}catch(e){status(`没删掉：${e.message}`,'error');}};
   row.append(when,el('span','marks-cat',sbCore.BY_NAME[g.category]?.label||g.category));
   if(g.submitted)row.append(el('span','marks-sent','已提交'));
   row.append(x);segs.append(row);
  }
  li.append(head,segs);rows.push(li);
 }
 $('sbMarks').replaceChildren(...rows);
 $('sbMarksRow').hidden=!list.length;$('sbMarksMore').hidden=videos.size<=marksShown;$('sbMarksMore').textContent=`显示更多（还有 ${videos.size-marksShown} 个视频）`;
}
$('sbMarksMore').onclick=()=>{marksShown+=MARKS_PAGE*5;showMarks();};
$('sbMarksExport').onclick=async()=>{
 try{
  const a=el('a'),url=URL.createObjectURL(new Blob([await sbCore.local.exportText()],{type:'application/json'}));
  a.href=url;a.download=`空降助手标注-${new Date().toLocaleDateString('sv')}.json`;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),10000);
  status('标注已导出成文件。','ok');
 }catch(e){status(`没导出成：${e.message}`,'error');}
};
$('sbMarksImport').onclick=()=>{$('sbMarksFile').value='';$('sbMarksFile').click();};
$('sbMarksFile').addEventListener('change',async e=>{
 e.stopPropagation();const file=e.target.files[0];if(!file)return;
 try{
  if(file.size>32*1024*1024)throw new Error('文件太大了');
  const text=await file.text(),have=(await sbCore.local.list()).length;let replace=false;
  if(have){const how=await dialog({title:'导入标注',text:`「${file.name}」里的标注怎么放进来？合并会跳过已经有的；替换会先删掉现在的 ${have} 条。`,ok:'合并',alt:'替换现有标注'});if(!how)return;replace=how==='alt';}
  const r=await sbCore.local.importText(text,{replace});
  if(r.added)status(`已导入 ${r.added} 条标注${r.skipped?`，${r.skipped} 条重复或无效的跳过了`:''}。`,'ok');
  else status(r.total?`没有新标注：文件里的 ${r.total} 条都已经有了，或者写法无效。`:'文件里没有标注。','error');
  showMarks();
 }catch(err){status(`没导入：${err.message}`,'error');}
});
$('sbMarksClear').onclick=async()=>{
 if(!await dialog({title:'清空你的标注？',text:'存在这台电脑上的标注都会删除，此操作无法撤销。已经提交到社区的不受影响。',ok:'清空',danger:true}))return;
 try{await sbCore.local.clear();showMarks();status('标注已清空。','ok');}catch(e){status(`没清空：${e.message}`,'error');}
};

/* ---------- AI 助手: status line, usage and cache (the model and key live on ai.html) ---------- */
async function showAiStatus(){
 let r=null;try{r=await chrome.runtime.sendMessage({type:'ai-status'});}catch(_){}
 $('aiStatus').textContent=!r||r.ok===false?'读不到 AI 助手的状态，刷新这个页面再看。':!r.configured?'还没配置模型。':[r.providerName,r.model,r.granted?'已授权':'还没授权访问这个接口'].filter(Boolean).join(' · ');
 $('aiConfig').classList.toggle('primary',!r?.configured||!r.granted);
}
async function showAiUsage(){
 const num=n=>Number(n||0).toLocaleString('en-US');let u=null;
 try{u=(await chrome.storage.local.get('aiUsage')).aiUsage;}catch(_){}
 $('aiUsage').textContent=u&&u.requests?`${num(u.requests)} 次请求，输入 ${num(u.input)}、输出 ${num(u.output)} tokens${u.since?`（从 ${new Date(u.since).toLocaleDateString('zh-CN')} 算起）`:''}`:'还没有用过。';
 $('aiUsageReset').disabled=!(u&&u.requests);
}
$('aiUsageReset').onclick=async()=>{try{const r=await chrome.runtime.sendMessage({type:'ai-usage-reset'});if(r?.ok===false)throw new Error(r.error||'没清掉');status('AI 用量已清零。','ok');}catch(e){status(`没清零：${e.message}`,'error');}showAiUsage();};
$('aiCacheClear').onclick=async()=>{try{const r=await chrome.runtime.sendMessage({type:'ai-cache-clear'});if(r?.ok===false)throw new Error(r.error||'没清掉');status('AI 结果缓存已清空。','ok');}catch(e){status(`没清空：${e.message}`,'error');}};

/* ---------- 预缓冲时长: one select over two keys (bufferAheadAuto, bufferAheadSeconds) ---------- */
async function showBuffer(){
 const b=await chrome.storage.sync.get(['bufferAheadAuto','bufferAheadSeconds']),sec=Number(b.bufferAheadSeconds);
 // Profiles from before the 自动 choice have no bufferAheadAuto: 30 / 90 / 180 were picked by hand, 45 was the default.
 const auto=typeof b.bufferAheadAuto==='boolean'?b.bufferAheadAuto:![30,90,180].includes(sec);
 if(document.activeElement!==$('bufferAhead'))$('bufferAhead').value=auto?'auto':String([30,45,90,180].includes(sec)?sec:45);
}
$('bufferAhead').addEventListener('change',e=>{save(e.target.value==='auto'?{bufferAheadAuto:true}:{bufferAheadAuto:false,bufferAheadSeconds:Number(e.target.value)});});

/* ---------- 更新: only builds installed by hand check GitHub; store installs hide the whole group ---------- */
async function showUpdate(check){
 let r=null;try{r=await chrome.runtime.sendMessage({type:check?'update-check':'update-state'});}catch(_){}
 const g=$('updateGroup'),on=!!r?.supported,u=on&&r.update&&/^https:\/\/github\.com\//.test(r.update.url||'')?r.update:null;
 g.hidden=!on;if(g.previousElementSibling?.classList.contains('group-title'))g.previousElementSibling.hidden=!on;
 $('updatePill').hidden=$('updateRow').hidden=!u;
 if(u){
  $('updatePill').textContent=`有新版本 ${u.version}`;$('updateLink').href=u.url;$('updatePill').title=u.notes||'';
  $('updateTitle').textContent=`有新版本 ${u.version}`;$('updateNotes').textContent=u.notes||'到发布页看更新内容。';
 }
 if(!on)return;
 const at=r.checkedAt?new Date(r.checkedAt).toLocaleString('zh-CN',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'}):'';
 $('updateState').textContent=!r.enabled?'提醒已关闭，不会联网检查。':r.failed?`${at} 没连上 GitHub，稍后会再试。`:at?`${at} 检查过${u?'':'，已经是最新版本'}。`:'还没检查过。';
 $('updateNow').disabled=!r.enabled;
}
// A button, not a link: every <a> in the top bar is a section link (the scroll spy and the tests count on it).
$('updatePill').onclick=()=>{const u=$('updateLink').href;if(/^https:\/\/github\.com\//.test(u))window.open(u,'_blank','noopener');};
$('updateNow').onclick=async()=>{$('updateNow').disabled=true;$('updateState').textContent='正在检查…';await showUpdate(true);};

showMarks();showAiStatus();showAiUsage();showUpdate();
addEventListener('focus',()=>{showAiStatus();showUpdate();});

// One load, after every generated control (schema rows, 空降助手 categories) exists.
load().catch(e=>status(e.message,'error'));
// 主题色: the picker, inline.
try{const h=document.getElementById('accentPicker');if(h&&globalThis.__BTR_THEME_PICKER__)globalThis.__BTR_THEME_PICKER__.open({host:h});}catch(_){}

/* ---------- 外观工坊：一键风格预设 + 玻璃质感强度 + 实时交互预览台 ---------- */
(function initAppearanceWorkshop(){
 const delight=globalThis.__BTR_STUDIO_DELIGHT__;
 if(!delight)return;
 const grid=document.getElementById('scenePresetGrid');
 const glassSeg=document.getElementById('glassIntensitySeg');
 const stage=document.getElementById('stageViewport');
 const themeTag=document.getElementById('stageThemeTag');
 const glassTag=document.getElementById('stageGlassTag');
 const toggleBtn=document.getElementById('stageThemeToggle');
 if(!grid||!stage)return;

 const presetBtns=new Map();
 for(const p of delight.SCENE_PRESETS){
  const btn=document.createElement('button');
  btn.type='button';
  btn.className='scene-preset';
  btn.dataset.presetId=p.id;
  btn.setAttribute('aria-pressed','false');
  const sw=document.createElement('span');sw.className='preset-swatches';sw.setAttribute('aria-hidden','true');
  for(const c of p.swatch){const d=document.createElement('i');d.style.background=c;sw.append(d);}
  const info=document.createElement('span');info.className='preset-info';
  const nm=document.createElement('b');nm.textContent=p.name;
  const tg=document.createElement('small');tg.textContent=p.tagline;
  info.append(nm,tg);
  const check=document.createElement('span');check.className='preset-check';check.setAttribute('aria-hidden','true');check.textContent='✓';
  btn.append(sw,info,check);
  btn.addEventListener('click',async()=>{
   const resolved=delight.resolveScenePreset(p.id);
   if(!resolved)return;
   await save(resolved.settings);
   globalThis.__BTR_ACCENT__?.preview?.(resolved.settings.accentMode,resolved.settings.accentTheme);
   populate(cur);
   syncWorkshop();
   status('已套用「'+p.name+'」风格预设。','ok');
  });
  grid.append(btn);
  presetBtns.set(p.id,btn);
 }

 if(glassSeg){
  for(const b of glassSeg.querySelectorAll('button')){
   b.addEventListener('click',async()=>{
    const g=delight.normalizeGlassIntensity(b.dataset.glass);
    document.documentElement.dataset.btrGlass=g;
    await save({glassIntensity:g});
    syncWorkshop();
   });
  }
 }

 if(toggleBtn){
  toggleBtn.addEventListener('click',async()=>{
   const isDark=document.documentElement.getAttribute('data-theme')==='dark';
   const next=isDark?'light':'dark';
   await save({uiTheme:next});
   populate(cur);
   syncWorkshop();
  });
 }

 function syncWorkshop(){
  const g=delight.normalizeGlassIntensity(cur.glassIntensity);
  document.documentElement.dataset.btrGlass=g;
  const isDark=document.documentElement.getAttribute('data-theme')==='dark';
  stage.dataset.stageTheme=isDark?'dark':'light';
  stage.dataset.stageGlass=g;
  stage.classList.toggle('no-light',cur.slateLight===false);
  stage.classList.toggle('no-glass-player',cur.slateGlassPlayer===false);
  stage.classList.toggle('no-hero',cur.slateHero===false);
  stage.classList.toggle('no-motion',cur.slateMotion===false);

  const ac=globalThis.__BTR_ACCENT__?.current?.();
  const stateForMatch={
   uiTheme:cur.uiTheme||(isDark?'dark':'light'),
   glassIntensity:g,
   accentMode:ac?.mode||cur.accentMode||'auto',
   accentTheme:ac?.theme||cur.accentTheme,
   slateLight:cur.slateLight!==false,
   slateImmersive:Boolean(cur.slateImmersive)
  };
  const matched=delight.matchScenePreset(stateForMatch);
  for(const [id,btn] of presetBtns)btn.setAttribute('aria-pressed',String(id===matched));

  if(glassSeg){
   for(const b of glassSeg.querySelectorAll('button')){
    const on=b.dataset.glass===g;
    b.setAttribute('aria-checked',String(on));
    b.tabIndex=on?0:-1;
   }
  }
  const gInfo=delight.GLASS_INTENSITIES[g];
  if(themeTag)themeTag.textContent=isDark?'深色画布':'浅色暖灰';
  if(glassTag&&gInfo)glassTag.textContent=gInfo.label+'玻璃';
 }

 // Re-sync live preview whenever <html> theme, accent CSS vars, or glass attribute changes (including theme-picker drags!)
 const mo=new MutationObserver(syncWorkshop);
 mo.observe(document.documentElement,{attributes:true,attributeFilter:['style','data-theme','data-btr-accent','data-btr-glass']});
 chrome.storage.onChanged.addListener((_,area)=>{if(area==='sync')setTimeout(syncWorkshop,20);});
 document.addEventListener('change',e=>{if(e.target?.closest?.('#quick'))setTimeout(syncWorkshop,20);});
 setTimeout(syncWorkshop,80);
})();
