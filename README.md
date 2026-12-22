<div align="center">

<img src="docs/media/icon.png" width="88" alt="">

<h1>哔哩节流阀</h1>

<p><b>让 B 站快一点，干净一点，也克制一点。</b></p>

<p>重新设计的首页和播放页　·　更快的起播　·　藏掉广告和干扰　·　一份管得住自己的观看额度　·　其他网站的视频也提前缓冲</p>

<p><a href="https://github.com/ooooooomygosh/Better-Bilibili/releases/download/v3.6.0/BiliThrottle-3.6.0.zip"><b>下载 3.6.0</b></a>　·　<a href="https://github.com/ooooooomygosh/Better-Bilibili/releases/download/v3.3.0/BiliThrottle-3.3.0-demo.mp4">19 秒演示</a>　·　<a href="#install">安装</a>　·　<a href="extension/CHANGELOG.md">更新日志</a>　·　<a href="README.en.md">English</a></p>

<sub>Chrome / Edge 114+　·　默认只在 B 站运行　·　没有统计，没有服务器　·　GPL-3.0</sub>

</div>

<br>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/media/home-dark.webp">
  <img src="docs/media/home-light.webp" width="100%" alt="哔哩节流阀的首页：一批推荐里播放最多的视频放大在第一格，看过的视频封面底部有一条进度细线，右上角是「继续看」">
</picture>

<div align="center">
<table>
<tr>
<td align="center"><h3>1.2 秒</h3><sub>视频首帧<br>2.x 是 2.4 秒</sub></td>
<td align="center"><h3>0.8 秒</h3><sub>首页最大内容绘制<br>2.x 是 2.7 秒</sub></td>
<td align="center"><h3>32 ms</h3><sub>播放时每秒样式重算<br>3.3 是 108 ms</sub></td>
<td align="center"><h3>0 次</h3><sub>统计上报<br>没有自己的服务器</sub></td>
</tr>
</table>
</div>

<a id="new"></a>

## 3.6 · 放映

节流阀第一次走出 B 站。在任何一个放视频的网站点开扩展图标，打开「在这个网站启用」：视频换上节流阀的播放器，后面一分半的内容先取回本机。

<picture>
  <img src="docs/media/player.webp" width="100%" alt="其他网站上的视频换上节流阀的播放器：控制栏有倍速、字幕、超分、多画面和取帧，展开的倍速面板从 0.25× 到 16×，下面是长按视频时的临时倍速">
</picture>

- **提前缓冲**　读出网页播放器加载的分段列表，在几条连接上把后面约 90 秒先取回来，播放器来要时直接从内存给。在时快时慢、只比码率宽一点的网络上以 4 倍速连放三分钟，卡顿从 20 次降到 0 次。
- **手势和倍速**　左右拖动快进快退，左右两半上下拖分别调亮度和音量，按住画面临时 3 倍速。倍速 0.25–16×，每个网站各记各的，变速不变调。
- **超分**　在本机显卡上放大锐化，实拍和动画两种算法，拖动中线对比原画。540p 放大到 1440p，每帧 2–4 ms。
- **AI 字幕**　网页自带的字幕换成好读的样式，可以翻成中文。没有字幕的视频，用你设的语音识别边播边写。
- **多画面和取帧**　一页里的几个视频排进同一屏，点哪格听哪格。取帧把一段视频抽成一张拼图，点哪一帧就跳到哪里。
- **标签页省内存**　半小时没碰的标签页交给浏览器休眠，正在看的、固定的、出声的不动。对整个浏览器生效，默认关闭。

YouTube、Vimeo 这类控件齐全的网站，原来的控件不动，只多一个「节流阀」菜单。每个网站单独授权，没开的网站一行代码都不注入。[3.6.0 的全部改动 →](extension/CHANGELOG.md)

<a id="journey"></a>

## 首页

每刷一批，播放最多或弹幕最热的那个视频放大成 2×2，放在第一格，下面写着它的播放和弹幕数。前几批出现过的视频不会再出现。屏蔽规则先过滤，再按列数补齐，格子不会空着。

可以一批一批地翻，也可以一直往下滑。离开屏幕较远的批次会暂时收起，滑回来再展开，刷到第 30 批页面也不会变重。

看过的视频封面底部有一条细线，标出你上次看到哪里，看完的整条画满。「推荐」一行的右边是最近一个没看完的视频，点一下从停下的地方接着放。进度线也出现在搜索、热门、排行、分区、视频页右栏和 UP 主空间，进度取自你自己的观看历史，只在本机缓存。

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/media/seen-dark.webp">
  <img src="docs/media/seen-light.webp" width="100%" alt="「继续看」胶囊写着还剩 14 分钟；下面几张封面底部的细线长短不一，标出各自看到的位置">
</picture>

点开视频，封面展开成播放器；返回时收回原来那张卡片，滚动位置不变。

<p align="center"><img src="docs/media/guangying-flight.gif" width="640" alt="首页封面展开成播放器，返回时收回原卡片"></p>

<a id="design"></a>

## 播放页

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/media/watch-dark.webp">
  <img src="docs/media/watch-light.webp" width="100%" alt="视频页：播放器在左侧放到最大，右栏是合集选集和接下来，页面底色带着视频的颜色">
</picture>

B 站按窗口高度算播放器大小，屏幕一宽，两边就空出一大块。节流阀把视频放到一侧，按窗口高度放到最大，整块露在首屏里；另一侧是脉络、选集和接下来，这一栏自己滚动。2000×980 的窗口里，播放器从 1176 px 宽变成 1394 px。

- **自动沉浸**　播放时静置约 3 秒，顶栏和右栏退到一旁，视频按窗口和原片比例放到最大，竖屏和电影画幅都不裁不拉。动一下鼠标就回来。
- **光影**　页面底色取自封面，播放时不读视频帧。想让它跟着画面变，在快捷面板里把取色方式改成「画面」。
- **脉络**　有 UP 主分段就列分段，没有就用生成过的 AI 大纲。续播时停在你看到的那一段。
- **自己排**　右栏每一块都能藏起、拖动、改宽，视频可以放在左边或右边。

<details>
<summary><b>原宽屏和自动适配，同一帧对比</b></summary>
<br>

| 原宽屏 | 自动适配 |
| :---: | :---: |
| ![原宽屏在左右留有黑边](docs/media/wide.webp) | ![同一帧按窗口和原片比例放大](docs/media/cinema.webp) |

</details>

<a id="tools"></a>

## 观影工具

控制栏画中画按钮左边有一块场记板。点开是一份小菜单，网页全屏和全屏里也能用。

<p align="center"><img src="docs/media/tools.webp" width="66%" alt="播放器里展开的观影工具菜单：截一帧、台词拼图、记下此刻、A-B 循环、弹幕小窗、画面放大、查看封面、环境光"></p>

- **截一帧**　按视频原始分辨率截下当前画面，复制或存成 PNG。
- **台词拼图**　第一帧完整，之后每帧只取字幕那一条；条高和位置可以拖着调。
- **记下此刻**　写一句备注，进度条上留一个刻度，以后点它跳回来。
- **A-B 循环**　点两下定起止，逐帧卡点循环，扒谱、练舞、学台词都顺手。
- **弹幕小窗**　视频进到一个置顶小窗里继续播，弹幕照样飘。
- **画面放大**　双指捏合，或按住 <kbd>Ctrl</kbd> 滚动，放大画面里任意一处。

调音量、倍速或拖进度时，画面上方会浮出一枚小胶囊显示数值，随后淡出。

<a id="pages"></a>

## 每一页

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/media/pages-dark.webp">
  <img src="docs/media/pages-light.webp" width="100%" alt="搜索结果页和 UP 主空间叠在一起，用的是同一只悬浮顶栏和同一套底色">
</picture>

搜索、热门、排行、分区、UP 主空间、动态、历史、收藏、专栏、番剧、直播和消息中心，都换上首页那只悬浮的胶囊顶栏。浅色是暖灰纸面，深色是分层的炭灰。在任何一页点日月按钮，所有标签页一起跟着变。

想保留 B 站原来的样子，在命令面板里选「用回原版」。加载加速、屏蔽、空降和观看额度照常工作。

<a id="ai"></a>

## 命令面板与 AI 助手

<p align="center">
<img src="docs/media/palette.webp" width="49%" alt="深色首页上打开的命令面板">
<img src="docs/media/ai.webp" width="49%" alt="播放器旁的 AI 速览，示例内容">
</p>

按 <kbd>/</kbd>、<kbd>⌘ K</kbd> 或 <kbd>Ctrl K</kbd> 打开命令面板：搜视频和 UP 主，输入 `12:30` 或 `+30s` 跳到那一刻，输入分区名直达分区，输入「番茄钟 25 分钟」开始计时。

AI 助手默认关闭。在设置里选一家服务商、填上自己的 API Key，视频旁就多一个面板：

- **速览**　值不值得看、讲了什么、标题是否属实，下面一条时间轴标出值得看的片段。
- **大纲、导图、自测**　按章节列出要点，整理成可折叠的思维导图，按内容出几道题。
- **评论和追问**　读热门评论，说清大家在争什么；也可以接着问，回答里的时间都能点。
- **没有字幕也行**　配一个语音识别服务，扩展会下载最低码率的音轨，听写成字幕。

内置 DeepSeek、OpenAI、Claude、Gemini、通义千问、智谱 GLM、Kimi、火山方舟、硅基流动、OpenRouter 和本地 Ollama，也可以填任意 OpenAI 兼容地址。Key 只存在你的浏览器里，请求直接发到你填的接口。

<a id="clean"></a>

## 屏蔽与净化

**屏蔽**按标题关键词（写成 `/抽奖|开箱/` 就是正则）、UP 主、B 站标签、分区、时长、播放量、发布时间和竖屏，另有白名单。首页每张卡片的 **⋮** 里就能加。登录后手动屏蔽会顺手向 B 站提交一次「不感兴趣」，提示里可以撤销。

**净化**用 CSS 在页面渲染前藏掉，不会先闪一下再消失：轮播广告和推广楼层、视频页的广告和推荐墙、顶栏热搜和未读红点、搜索和动态里的带货卡片、登录浮层、「打开 App」引导、「检测到广告拦截」提示。默认只开明确的广告类。

**分享即干净链接**。点「分享」复制到的是标题和 `https://www.bilibili.com/video/BV…/`，没有 `vd_source` 这类追踪参数。

<a id="sponsor"></a>

## 空降助手

<p align="center"><img src="docs/media/skip.webp" width="520" alt="播放器里的跳过提示：片段类型、时间范围、来源，一个跳过按钮"></p>

恰饭、片头片尾、三连提醒等 12 类片段，每类可以设成自动跳过、手动跳过、只标记或关闭。跳过后点「撤销」回到片段开头。

片段来自五处：你自己按 <kbd>;</kbd> 标的、社区服务器、UP 主的章节、弹幕里几位观众都发了的「空降 2:30」，以及可选的 AI 识别。查询社区服务器时只发送 BV 号哈希的前 4 位，不带 Cookie。

<a id="brake"></a>

## 观看额度

<p align="center"><img src="docs/media/limit.webp" width="100%" alt="额度用完的提示，浅色和深色：离开 B 站、存到稍后再看、再看 5 分钟"></p>

规则借自 Claude Code 的用量窗口：5 小时窗口、每周额度、每个窗口的视频数和番茄钟。只计主播放器真正在播放的时间，多个标签页合起来算。用完时视频暂停，告诉你已经看了多久、几点重置，也可以把正在看的存到稍后再看。默认关闭。

**自律锁**　锁上后，收紧立即生效，放宽要等冷却期或输入密码。可以请朋友帮你设一个你不知道的密码。

**观看周报**　这周看了多久、每天多少、几点在看、最常看的五位 UP，和上周比一比。数据只存在本机，保留 10 周。

<p align="center">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/media/report-dark.webp">
  <img src="docs/media/report-light.webp" width="74%" alt="观看周报：本周观看时长、深夜占比、踩刹车次数、每天的柱状图和最常看的 UP，演示数据">
</picture>
</p>

<a id="speed"></a>

## 速度

- **先在后台打开视频页**　首页眼前的几张卡片先预取页面；鼠标停在卡片上或按下时，再把那一页预渲染好，点开就能看。内存紧张或开了省流量时自动跳过。
- **多线程加载**　内核来自[线程撕裂者](https://github.com/MrTangLuyao/Bilibili-thread-ripper)：多个 CDN 节点分段并发，按时长、码率、倍速和卡顿调整缓冲。换清晰度只换画面轨，声音和进度不断。20 秒内拿不到数据，就交还 B 站自己的播放器。
- **其他网站提前缓冲**　在你启用的网站上，按分段列表或字节区间把后面约 90 秒先取回本机，hls.js、dash.js、shaka 和 video.js 的缓冲目标一起放宽。单条连接已经够快时不拆分；内存上限按设备内存定，最多 256 MB，标签页隐藏且视频暂停两分钟后释放。
- **按需加载**　每类页面只注入自己用得到的脚本。AI 面板、观影工具和进度线都等到用时才加载。
- **播放时不添负担**　播放器进度条每秒写二十次行内样式。3.4 去掉了会因此重算整个播放器的规则，每秒的样式重算从约 108 ms 降到约 32 ms。

首帧和最大内容绘制在同一台机器上用同一套方法测得，对比的是 2.x 和 3.0。规则匹配可以用[离线基准脚本](scripts/speed/filter-bench.py)复测。

<a id="install"></a>

## 安装

1. [下载 BiliThrottle-3.6.0.zip](https://github.com/ooooooomygosh/Better-Bilibili/releases/download/v3.6.0/BiliThrottle-3.6.0.zip) 并解压。
2. 打开 `chrome://extensions/` 或 `edge://extensions/`，开启「开发者模式」。
3. 点「加载已解压的扩展程序」，选中直接包含 `manifest.json` 的文件夹。

**升级**　用新文件覆盖原来的文件夹，在扩展管理页点「重新加载」，再刷新已打开的 B 站标签页。不要卸载或换目录，这样扩展 ID、设置和本机记录都会保留。`-store.zip` 用于提交商店。

| 浏览器 | 支持情况 |
|---|---|
| Chrome、Edge 114 及以上 | 支持 |
| Brave、Vivaldi、Arc 等 Chromium 浏览器 | 应当可用，未逐个测试 |
| Firefox、Safari | 不支持 |

## 隐私

- 安装后能读取和更改 B 站网页上的内容，默认只在 bilibili.com 上运行。其他网站要你在那个网站点开扩展图标、逐个授权后才会注入，随时可以在设置「其他网站」里撤销。没有统计上报，没有自己的服务器。
- 标签页省内存默认关闭。它只调用浏览器自带的休眠。加白名单时才询问读网址（`tabs`）的权限，打开「保护没提交的输入」时才询问访问其他网站的权限。
- 观看用量、周报、看过的进度、你标的片段和 AI 缓存都只存在本机。屏蔽列表和开关存在浏览器自带的同步存储里。
- 会联系 B 站以外地址的只有这几处，都可以关：空降助手的社区服务器、你自己配置的 AI 和语音识别接口、手动安装版的新版本检查（GitHub）。
- AI 和语音识别需要访问接口的权限，浏览器在你保存配置时才会询问。
- 「在后台先打开视频页」会提前请求 bilibili.com 上的视频页，和你点开时发出的请求相同，只是早一步。开了省流量时不预取，开关在设置「加载加速」里。

完整说明见[隐私说明](extension/docs/PRIVACY.zh-CN.md)。

## 常见问题

<details><summary><b>不喜欢新界面，想要 B 站原来的样子</b></summary>
<br>

设置「外观与快捷键」里关掉「场记界面」，或在命令面板选「用回原版」。视频页的布局可以单独关：设置「播放」里的「视频放一侧，另一侧放工具和推荐」。
</details>

<details><summary><b>视频黑屏，或者一直加载</b></summary>
<br>

快捷面板 →「加速」→ 关闭视频加速后刷新，或者在设置里把播放内核切到「兼容模式」。
</details>

<details><summary><b>看不到进度线和「继续看」</b></summary>
<br>

两者都读你自己的观看历史，需要登录 B 站。「继续看」只在窗口宽 1280 以上显示。开关是设置里的「看过的进度」。
</details>

<details><summary><b>空降助手没有跳过任何片段</b></summary>
<br>

不是每个视频都有人标注。在设置「空降助手」里看各个来源的开关；自己按 <kbd>;</kbd> 标一段，立刻生效。
</details>

<details><summary><b>AI 助手要花钱吗？</b></summary>
<br>

扩展免费，模型费用由你选的服务商收。一个 20 分钟的视频大约几千到一两万 token，结果有本机缓存，同一个视频再打开不会重复计费。硅基流动的 SenseVoice 听写免费，本地 Ollama 不花钱。
</details>

<details><summary><b>开了自律锁，又想放宽</b></summary>
<br>

放宽的改动会排队，冷却期过后自动生效；设了密码的话，输入密码立即生效。忘了密码只能等冷却期，或者卸载重装（会清空设置和用量记录）。
</details>

<details><summary><b>能和 AdGuard、uBlock Origin 一起用吗？</b></summary>
<br>

可以。净化只加样式，不拦截请求。B 站发现广告被藏起来时弹出的「检测到广告拦截」提示，扩展默认替你藏掉。
</details>

<details><summary><b>能和线程撕裂者一起用吗？</b></summary>
<br>

不能。两套播放器接管会互相冲突，只开一个。
</details>

更多设置项、首页两种刷法的区别、视频页布局怎么调，都在[完整功能说明](docs/guide.zh-CN.md)里。

## 开发

```
extension/          扩展本体，可以直接「加载已解压」
  src/              内容脚本与后台
  ui/               弹窗、设置页、欢迎页、周报、AI 设置
  tests/            Node 单元测试和 Chromium 回归测试
docs/               功能说明、配图、应用商店材料
scripts/            打包、校验、性能基准
```

```bash
npm ci --ignore-scripts && npm run lint      # 检查未定义的名字
node --test extension/tests/*.test.cjs       # 单元测试
npm run verify                               # 完整检查：单元测试、打包，再用 Playwright 测打包后的扩展
./scripts/build.sh                           # 打包到 dist/
```

每次发布前跑完全部单元测试和浏览器回归。`extension/manifest.json` 的版本号变化并推送到 main 后，GitHub Actions 会打包并发布 Release。

## 致谢与许可

- [MrTangLuyao/Bilibili-thread-ripper](https://github.com/MrTangLuyao/Bilibili-thread-ripper)（线程撕裂者）：加载加速的内核来自这个项目，本扩展是它的非官方 MV3 衍生版。
- [hanydd/BilibiliSponsorBlock](https://github.com/hanydd/BilibiliSponsorBlock) 和 [ajayyy/SponsorBlock](https://github.com/ajayyy/SponsorBlock)：空降助手的跳过逻辑和分类移植自它们。感谢 hanydd 和每一位标注过片段的人。

2.5.0 起以 [GPL-3.0-or-later](LICENSE) 发布，2.4.0 及以前为 MIT。第三方版权见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。

<sub>本项目与哔哩哔哩官方无关，与 Anthropic、OpenAI 也无关。截图中的观看进度、周报和 AI 内容是示例数据。</sub>
