<div align="center">

<img src="docs/media/banner.jpg" alt="哔哩节流阀 BiliThrottle：油门帮你踩，刹车也帮你踩" width="100%">

<h1>哔哩节流阀 · BiliThrottle</h1>

<p><b>B 站的油门和刹车。</b><br>想刷的时候一路顺滑，想停的时候有人帮你踩刹车。</p>

<p>
<a href="https://github.com/ooooooomygosh/Better-Bilibili/releases/latest"><img src="https://img.shields.io/github/v/release/ooooooomygosh/Better-Bilibili?label=%E4%B8%8B%E8%BD%BD%E6%9C%80%E6%96%B0%E7%89%88&style=for-the-badge&color=d2376f&labelColor=1a1b20" alt="下载最新版"></a>
</p>
<p>
<a href="https://github.com/ooooooomygosh/Better-Bilibili/actions/workflows/ci.yml"><img src="https://github.com/ooooooomygosh/Better-Bilibili/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
<img src="https://img.shields.io/badge/Chrome%20%2F%20Edge-114%2B-4285f4?labelColor=1a1b20" alt="Chrome / Edge 114+">
<img src="https://img.shields.io/badge/%E5%AE%89%E8%A3%85%E6%9D%83%E9%99%90-%E5%8F%AA%E8%A6%81%20storage-43a047?labelColor=1a1b20" alt="安装权限只要 storage">
<a href="LICENSE"><img src="https://img.shields.io/badge/License-GPL--3.0-lightgrey?labelColor=1a1b20" alt="GPL-3.0"></a>
</p>

<p align="center">
<img src="docs/media/slate-home.png" width="49%" alt="场记界面的首页：纸面、墨色，每批第一格放大">
<img src="docs/media/slate-video.png" width="49%" alt="场记界面的视频页：视频放大在一侧，另一侧是脉络、选集和弹幕列表">
</p>
<p align="center">
<img src="docs/media/slate-home-dark.png" width="49%" alt="场记界面首页，深色">
<img src="docs/media/slate-video-dark.png" width="49%" alt="场记界面视频页，深色">
</p>


<p>
<a href="#home">首页</a> ·
<a href="#clean">屏蔽与净化</a> ·
<a href="#sponsor">空降助手</a> ·
<a href="#ai">AI 助手</a> ·
<a href="#play">播放</a> ·
<a href="#brake">观看额度</a> ·
<a href="#install">安装</a> ·
<a href="extension/CHANGELOG.md">更新日志</a> ·
<a href="README.en.md">English</a>
</p>

</div>

## 它做六件事

<table>
<tr>
<td width="33%" valign="top">
<img src="docs/media/card-feed.jpg" alt="首页无限下滑"><br>
<b>首页刷不到头</b><br>
推荐一批接一批往下接，用的是 B 站原生卡片。滑得再远也不卡。
</td>
<td width="33%" valign="top">
<img src="docs/media/card-clean.jpg" alt="屏蔽与净化"><br>
<b>不想看的不出现</b><br>
按关键词、UP 主、标签、时长、播放量屏蔽；各处广告一项一项关。
</td>
<td width="33%" valign="top">
<img src="docs/media/card-sponsor.jpg" alt="空降助手跳过恰饭片段"><br>
<b>恰饭片段自动跳过</b><br>
社区标注、UP 主章节、弹幕指路、自己的标注，五个来源一起用。
</td>
</tr>
<tr>
<td width="33%" valign="top">
<img src="docs/media/card-ai.jpg" alt="AI 助手判断视频值不值得看"><br>
<b>先问 AI 值不值得看</b><br>
填一个自己的模型 Key，一键出结论、总结和大纲，点时间直接跳转。
</td>
<td width="33%" valign="top">
<img src="docs/media/card-speed.jpg" alt="视频加载加速"><br>
<b>视频加载更快</b><br>
多 CDN 节点分段并发，按网速和码率自动调缓冲。
</td>
<td width="33%" valign="top">
<img src="docs/media/card-limit.jpg" alt="观看额度用完的提示"><br>
<b>到点就停</b><br>
5 小时窗口加每周额度，用完自动暂停。自律锁防止自己随手放宽。
</td>
</tr>
</table>

按 <kbd>Alt</kbd>+<kbd>T</kbd>、点击右下角的悬浮按钮或浏览器里的扩展图标，都可以打开快捷面板。场记界面里没有悬浮按钮，入口在顶栏胶囊的最右边；原版界面的视频页显示观看工作台时也会隐藏悬浮按钮。五个标签：额度、首页、净化、播放、加速。

<p align="center"><img src="docs/media/quick-panel.png" width="100%" alt="快捷面板的五个标签"></p>

<a id="home"></a>

## 首页

**场记界面**。首页和视频页换成暖白纸面（深色时是近黑）、墨色文字，封面和视频是页面上唯一的颜色。顶栏是一条悬浮的胶囊，左上角是返回键，观看额度的小圆环收在里面，快捷面板从最右边打开。每刷一批，播放最多或弹幕讨论最热的那个视频放大占第一格；批次之间的打板写着第几批。视频页右栏顶上是「脉络」：UP 主分段、已有的 AI 大纲，或者一个点了才请求的「用 AI 梳理」。按 <kbd>/</kbd> 或 <kbd>Ctrl</kbd>/<kbd>⌘</kbd>+<kbd>K</kbd> 打开命令面板。不喜欢就在设置「外观与快捷键」的「场记界面」里关掉，回到 B 站原版。

**首页、视频、返回，一路不跳。**

- 从首页点视频，封面从卡片飞进播放器。点卡片前，鼠标一停上去就按播放器的大小取好封面，飞的时候是清楚的。首页上眼前的几张卡片还会先在后台取好视频页（设置「加载加速」里的「在后台先打开视频页」，默认开），点开就能看。
- 视频页加载时，视频以外的部分先铺成纸面：署名行、弹幕栏、右栏和评论区各留一块空白，右栏角上的场记板随真实进度逐格填满，内容到了原地换上。第一帧的位置就是最终的位置，没有东西再挪。
- 点胶囊的返回键回到首页，还是刚才那一批、刚才的位置。浏览器把首页留在缓存里时，返回是瞬间的；缓存被清掉时（内存紧张时常有），推荐在第一帧就画好，滚动位置也在原处，转场等它就位才开始，不会先白一下再重新加载。无限下滑滑得很深时同样。
- B 站在顶栏搜索、广告和预约链接里用裸的 `window.open` 开新标签，开出来的标签会让浏览器不再缓存首页。扩展把这类新标签改成不持有首页，所以搜一次之后返回仍然能走缓存。登录、支付等要回传结果的窗口不动。
- 「在当前标签页打开视频」关掉后，从首页点视频改回新标签；按住 <kbd>Ctrl</kbd>/<kbd>⌘</kbd> 点永远开新标签。

第一次打开 B 站首页时选一种刷法，之后随时可以换。

| | 换一批 | 无限下滑 |
|---|---|---|
| 适合 | 一屏一屏挑着看 | 一口气往下刷 |
| 操作 | 推荐区上方「上一批 · 3/5 · 下一批 · 换一批」 | 只管往下滑 |
| 回看 | 每批都存着，点「上一批」翻回去 | 往上翻，之前的都在 |

<img src="docs/media/feed-infinite.webp" alt="无限下滑：一批接一批，右侧显示第几批" width="100%">

无限下滑用的是 B 站自己的卡片，悬停预览、稍后再看、「不感兴趣」都在。每批之间有分隔条，右侧显示正在看第几批。离开屏幕较远的批次会自动收起，滑回来再还原，所以刷到第 30 批页面也不会变重；超过 40 批后最早的批次才会丢掉。

被 B 站限流时扩展会立刻停下并告诉你原因，不会一直重试。

<a id="clean"></a>

## 屏蔽与净化

<img src="docs/media/filter.jpg" alt="设置页的屏蔽分区" width="100%">

**屏蔽**在两种首页模式下都生效，每次刷新先过滤、再去重、再按列数补齐，被屏蔽的视频不会占位。

| 按什么屏蔽 | 说明 |
|---|---|
| 标题关键词 | 不分大小写和全半角；写成 `/抽奖\|开箱/` 就是正则 |
| UP 主 | 卡片「⋮」→「不想看此 UP 主」，按 UID 记，改名也有效 |
| B 站标签 | 卡片「⋮」→「按标签屏蔽」 |
| 时长、播放量、发布时间 | 比如只看 1 分钟以上、1 万播放以上、最近 30 天的 |
| 竖屏视频 | 一个开关 |
| 白名单 | 这些 UP 主和关键词不受任何规则影响 |

列表跟着浏览器账号同步，可以导出和导入 JSON。屏蔽只在本扩展里隐藏，不会向 B 站发送「不感兴趣」。

**净化**用 CSS 在页面渲染前隐藏，不会先闪一下再消失。

| 页面 | 可以关掉的 |
|---|---|
| 首页 | 轮播广告、直播卡片与楼层、番剧 / 影视 / 课堂推广楼层 |
| 视频页 | 广告与推广卡片、视频旁的相关推荐、播完后的推荐墙、互动弹窗、充电按钮 |
| 顶栏 | 热搜和推荐词、未读红点、游戏中心和会员购等入口、下载客户端 |
| 搜索与动态 | 广告结果、带货卡片 |
| 全站 | 「检测到广告拦截」提示和「被插件屏蔽」占位卡（默认隐藏）、登录浮层、「打开 App」引导 |

默认只打开明确的广告类，其余看个人喜好。可以和 AdGuard、uBlock Origin 一起用。

**分享复制干净链接**。点 B 站视频页的「分享」，复制到的是一行标题、换行、`https://www.bilibili.com/video/BVxxxx/`，没有 `share_source`、`vd_source` 这类追踪参数。开关是「净化」里的「分享时复制干净链接」，默认开；点分享到微博、QQ 等平台的按钮不受影响。

<a id="sponsor"></a>

## 空降助手

<img src="docs/media/sponsor-skip.jpg" alt="自动跳过恰饭片段，提示里可以撤销" width="100%">

恰饭、片头片尾、三连提醒等 12 类片段，每类可以设成自动跳过、手动跳过、仅标记或关闭。进度条上按颜色标出片段，跳过后提示里点「撤销」回到片段开头。

原来的 BilibiliSponsorBlock 服务器在 2026 年 12 月停止了服务。2.9.0 起片段来自五个来源，可以分别开关：

| 来源 | 怎么来的 | 默认 |
|---|---|---|
| 你的标注 | 按 <kbd>;</kbd> 标记开始和结束，存在本机，可导出导入 | 自动跳过 |
| 社区服务器 | 内置两个仍在运行的社区服务器，也可以填自己的地址 | 按分类设置 |
| UP 主的章节 | 章节标题像广告、片头或片尾 | 按分类设置 |
| 弹幕指路 | 几位观众都发了「空降 2:30」 | 提示「跳到 2:30」 |
| AI 识别 | 前面都没给出广告段时，让你配置的模型读字幕找 | 关闭 |

查询社区服务器时只发送 BV 号哈希的前 4 位，不带 Cookie。你的标注默认不上传，打开「同时提交到社区」才会。

<a id="ai"></a>

## AI 助手

<img src="docs/media/ai-panel.jpg" alt="视频右栏的 AI 速览：结论卡、时间轴和值得看的片段，演示画面" width="100%">

默认关闭。在设置里选一家模型服务商、填上自己的 API Key，视频页就多一个「AI 助手」按钮。点一下就开始，不用再选：

- **速览**：一张结论卡写明值不值得看、讲了什么、信息密度、标题是否属实、适合谁；下面一条时间轴标出值得看的片段和弹幕高能时刻，点哪儿跳哪儿。弹幕热度只读 B 站的公开弹幕，不花 token。
- **大纲**：按章节列出，点章节跳过去，播放时高亮当前章节。
- **导图**：整理成思维导图，分支可以折叠、放大，能下载 PNG / SVG。
- **自测**：按视频内容出题，先看提示再翻答案，答案带时间可以回看；做完列出没记住的几题。
- **评论**：读热门评论，说清大家怎么看、在争什么、有没有人纠错。
- **追问**：点一下就问常用问题（最有用的三点、大白话讲一遍、提到的资源、哪里可能说错、照着做的步骤、英文要点），也可以自己写。回答里的时间可以点。
- **字幕**：全文搜索、点句跳转、复制。

面板右上角可以换模型、调思考深浅、详细程度和一次送多少字幕。结果能导出成网页笔记（带导图）或 Markdown。

**没有字幕的视频**，设置一个语音识别服务（DeepSeek、Groq、OpenAI、硅基流动、Gemini，或本机的 Whisper 服务）后，扩展会下载最低码率的音轨，分段识别并生成字幕。DeepSeek 听写可以沿用对话 Key，字幕时间按分段估算。

**首页 AI 找视频**。试试「来点悬疑破案」或「10 分钟内的城市探店」。展开「筛选」可以指定时长、发布时间、排序和要排除的标题词。「搜索详情」列出实际用过的搜索词，可以直接去 B 站看。新专题准备好前保留当前推荐，最近的专题和筛选存在本机，可随时重用或清除。专题卡片的「找相似视频」会帮你起草下一次搜索。

**联网核查**。在 AI 设置里开启「允许模型联网搜索」，用 DeepSeek 官方 `deepseek-flash` 或 Claude 官方接口做速览和追问。回答会显示服务商提供的网页来源。

**观看工作台**（B 站原版界面）。默认在视频旁那一栏的 UP主 下面，位置可以在页面布局里调，一处管理 AI、播放、加载加速、净化和观看额度。窄窗口会移到播放器工具栏下方，宽屏和全屏播放时收起。默认在工作台内阅读 AI 结果，需要更多空间时，点「展开阅读」并拖动窗口右下角。导图也可以单独放大、平移、跳转播放时间。

**想定位片段时**，先看大纲里的 UP 主章节和速览里的带时间重点。追问可以从当前播放位置起草，只在确认发送后请求模型。助手会标明结果依据的是原字幕、听写、视频简介还是联网来源。

内置 DeepSeek、OpenAI、Claude、Gemini、通义千问、智谱 GLM、Kimi、火山方舟、硅基流动、OpenRouter 和本地 Ollama 的预设，也可以填任意 OpenAI 兼容地址。Key 只存在你的浏览器里，请求直接发给你填的接口，扩展没有中转服务器。

<a id="play"></a>

## 播放

**视频页布局**。B 站按窗口高度算播放器大小，屏幕一宽，两边就空出一大块。扩展把视频放到一侧、按窗口高度放到最大，另一侧一栏放脉络、选集、接下来和弹幕列表（原版界面里是 UP主、观看工作台、弹幕列表、选集和推荐）。这一栏自己滚动，往下翻评论时它还在原处。标题默认收成一行，给视频多留点高度。

第一次打开会有一张小卡片说明。之后点右栏标签条最右边的布局图标就能调（原版界面里在工作台右上角）：点眼睛藏起用不上的块（标题、UP主、弹幕列表、选集、推荐、点赞栏、标签、简介、评论区都行），拖着换顺序，拖中间的竖条改宽度，视频也可以放到右边。切到 B 站自己的宽屏或网页全屏时，布局会让开。不喜欢就点「用回原版」，或者在设置的「播放」里关掉。

**加载加速**继承自 [线程撕裂者](https://github.com/MrTangLuyao/Bilibili-thread-ripper) 的下载内核：多个 CDN 节点分段并发，按视频时长、码率、倍速和卡顿情况调整缓冲与线程数。换清晰度时只替换画面轨，声音和进度不中断。接管后 20 秒内拿不到数据，或者连续出错，会把视频交还 B 站自己的播放器。

<p align="center"><img src="docs/media/popup.png" width="640" alt="扩展弹窗：浅色与深色"></p>

**小功能**也在设置页「播放」里，默认不改变 B 站的行为：

| 功能 | 说明 |
|---|---|
| 自动连播 | 跟随 B 站 / 只连播合集 / 播完就停 |
| 记住倍速 | 换视频、重新打开都沿用上次的倍速 |
| 倍速快捷键 | <kbd>Shift</kbd>+<kbd>></kbd> 加速，<kbd>Shift</kbd>+<kbd><</kbd> 减速 |
| 默认播放器尺寸 | 宽屏或网页全屏 |
| 学习 / 美食模式 | 首页换成课程或菜谱的搜索入口，收起相关推荐；学习模式可以设默认倍速 |
| 评论 IP 属地 | 在评论时间旁显示 B 站公开的地区 |

<a id="brake"></a>

## 观看额度

<table>
<tr>
<td width="56%" valign="top">

规则借用了 Claude Code 的用量窗口：

| 额度 | 怎么算 | 默认 |
|---|---|---|
| 5 小时窗口 | 从开始看的那一秒起算，5 小时后重置 | 90 分钟 |
| 每周额度 | 从本周第一次观看起算，7 天后重置 | 10 小时 |
| 每窗口视频数 | 播放满 10 秒算 1 个 | 不限 |
| 番茄钟 | 连续看满 N 分钟，休息 M 分钟 | 25 + 5 |

只计主播放器真正在播放的时间，多个标签页一起算。用完时视频暂停，提示里写明已用多少、几点重置，还可以把正在看的视频存到稍后再看。默认关闭。

</td>
<td width="44%" valign="top">
<img src="docs/media/limit-reached.jpg" alt="额度用完的提示">
</td>
</tr>
</table>

**自律锁**防的是自己。锁上以后，收紧立即生效；放宽（调高额度、关闭额度、解锁）要等冷却期，或者输入密码。密码只存加盐的 PBKDF2 哈希，可以让朋友帮你设一个你不知道的。忘了密码只能等冷却期。

<img src="docs/media/lock.jpg" alt="设置页的自律锁" width="100%">

**观看周报**每周一份：这周看了多久、每天多少、几点在看、最常看的 5 位 UP，和上周比一比。可以生成一张竖版分享图，默认隐藏 UP 主名字。观看额度关着也照样记录，数据只存本机，保留 10 周。

<p align="center"><img src="docs/media/weekly-report.png" width="820" alt="观看周报"></p>

<a id="install"></a>

## 安装

<!-- 上架后把下面两行取消注释并填入链接
[Chrome 应用商店](https://chromewebstore.google.com/detail/…) · [Edge 加载项](https://microsoftedge.microsoft.com/addons/detail/…)
-->

应用商店版本正在审核。现在可以手动安装，一分钟：

1. 到 [Releases](https://github.com/ooooooomygosh/Better-Bilibili/releases/latest) 下载 `BiliThrottle-x.y.z.zip` 并解压。
2. 打开 `chrome://extensions/`（Edge 是 `edge://extensions/`），打开右上角的「开发者模式」。
3. 点「加载已解压的扩展程序」，选解压出来的文件夹。

装好后会打开一页使用指南。升级时把新文件覆盖到原来的文件夹，在扩展页点「重新加载」，设置和记录都会保留。手动安装的版本有新版时会在弹窗里提醒。

| 浏览器 | 支持 |
|---|---|
| Chrome、Edge 114 及以上 | 支持 |
| Brave、Vivaldi、Arc 等 Chromium 浏览器 | 应当可用，没有逐个测试 |
| Firefox、Safari | 不支持 |

## 常见问题

<details><summary><b>视频黑屏，或者一直加载</b></summary>

先确认版本是 2.9.0 或更新：2.8.0 有一个问题会让接管反复中断，4K 视频最明显。仍有问题时，快捷面板 →「加速」→ 关闭视频加速后刷新，或者在设置里把播放内核切到「兼容模式」。
</details>

<details><summary><b>空降助手没有跳过任何片段</b></summary>

不是每个视频都有人标注。可以在设置页「空降助手」看各个来源的开关；自己按 <kbd>;</kbd> 标一段，立刻就生效。
</details>

<details><summary><b>AI 助手要花钱吗？</b></summary>

扩展本身免费，模型的费用由你选的服务商收。一个 20 分钟的视频大约是几千到一两万 token；结果有本机缓存，同一个视频再打开不会重复计费。首页换一次主题大约一两千 token。语音识别按音频时长计费，硅基流动的 SenseVoice 免费。用本地的 Ollama 不花钱。
</details>

<details><summary><b>无限下滑提示被限流</b></summary>

点提示里的「切到『稳』再试」，或者过几分钟点「重试」。扩展被限流后会自己停下。
</details>

<details><summary><b>开了自律锁，又想放宽</b></summary>

放宽的改动会排队，冷却期过后自动生效；设了密码的话输入密码立即生效。忘了密码只能等冷却期，或者卸载重装（会清空设置和用量记录）。
</details>

<details><summary><b>能和 AdGuard / uBlock Origin 一起用吗？</b></summary>

可以。节流阀的净化只加样式隐藏，不拦截请求。B 站发现广告被藏起来时会弹出「检测到广告拦截」的提示条和「被插件屏蔽」的占位卡，扩展默认把它们藏掉；不想藏就在「净化」里关掉对应的开关。
</details>

<details><summary><b>能和线程撕裂者一起用吗？</b></summary>

不行。两套播放器接管会互相冲突，只开一个。
</details>

<details><summary><b>番剧和影视能加速吗？</b></summary>

可以，在设置里有单独的开关；遇到 DRM 或试看内容会交还 B 站自己的播放器。
</details>

## 隐私

- 安装时只需要 `storage` 权限，只在 bilibili.com 上运行。没有统计上报，没有自己的服务器。
- 观看用量、周报、推荐历史、你标注的片段、AI 缓存都只存在本机。屏蔽列表和开关存在浏览器自带的同步存储里。
- 会联系 B 站以外地址的只有这几处，都可以关：空降助手的社区服务器、你自己配置的 AI 接口和语音识别接口、手动安装版本的新版本检查（GitHub）。
- AI 助手和语音识别访问接口的权限，在你保存配置时浏览器才会询问。
- 分享链接的改写只发生在你的浏览器里：扩展改的是即将放进剪贴板的那段文字，什么也不上传。

完整说明见 [隐私说明](extension/docs/PRIVACY.zh-CN.md)。

## 开发

```
extension/          扩展本体，可以直接「加载已解压」
  src/              内容脚本与后台
  ui/               弹窗、设置页、欢迎页、周报、AI 设置
  tests/            Node 单元测试和 Chromium 回归测试
docs/store/         应用商店上架材料
scripts/build.sh    打包到 dist/
```

```bash
npm ci && npm run lint                       # 检查未定义的名字
node --test extension/tests/*.test.cjs       # 单元测试
python3 scripts/browser-tests.py             # 浏览器回归（需要 Playwright）
./scripts/build.sh                           # 打包
```

`extension/manifest.json` 的版本号变化并推送到 main 后，GitHub Actions 会打包并发布 Release。

<a id="credits"></a>

## 致谢与许可

- [MrTangLuyao/Bilibili-thread-ripper](https://github.com/MrTangLuyao/Bilibili-thread-ripper)（线程撕裂者）：加载加速的内核来自这个项目，本扩展是它的非官方 MV3 衍生版。
- [hanydd/BilibiliSponsorBlock](https://github.com/hanydd/BilibiliSponsorBlock) 和 [ajayyy/SponsorBlock](https://github.com/ajayyy/SponsorBlock)：空降助手的跳过逻辑和分类移植自它们。感谢 hanydd 和每一位标注过片段的人。

2.5.0 起以 [GPL-3.0-or-later](LICENSE) 发布，2.4.0 及以前为 MIT。第三方版权见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。

本项目与哔哩哔哩官方无关，与 Anthropic、OpenAI 也无关。
