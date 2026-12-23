<div align="center">

<img src="docs/media/icon.png" width="84" alt="">

<h1>哔哩节流阀</h1>

<p><b>把 B 站重新做得好看、好用，也管得住。</b></p>

<p>新的首页和播放页，更快的起播，能存视频和 GIF，也记得你一年看了多少。<br>推特和别的视频网站，同样用得上。</p>

<p><a href="https://github.com/ooooooomygosh/Better-Bilibili/releases/download/v4.0.1/BiliThrottle-4.0.1.zip"><b>下载 4.0.1</b></a>　·　<a href="#install">安装</a>　·　<a href="docs/guide.zh-CN.md">完整说明</a>　·　<a href="extension/CHANGELOG.md">更新日志</a>　·　<a href="README.en.md">English</a></p>

<sub>Chrome / Edge 114+　·　免费开源　·　没有账号，没有统计，没有服务器</sub>

</div>

<br>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/media/motion-flight-dark.webp">
  <img src="docs/media/motion-flight-light.webp" width="100%" alt="在首页点开一个视频，封面展开成播放页里的播放器">
</picture>

<br>

<a id="new"></a>

## 4.0 · 存片

<table>
<tr>
<td width="50%" valign="top">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/media/motion-save-dark.webp">
  <img src="docs/media/motion-save-light.webp" width="100%" alt="在一条带动图的推文下面点保存，选 GIF，文件存进下载文件夹">
</picture>
<h3>推特上的 GIF，点一下就存</h3>
<p>每条推文下面多一个保存按钮。GIF 存成真正的 <code>.gif</code>，视频挑清晰度，图片存原图，一条里有几张就一次存完。</p>
</td>
<td width="50%" valign="top">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/media/motion-clip-dark.webp">
  <img src="docs/media/motion-clip-light.webp" width="100%" alt="保存面板里拖动两个手柄，只截取视频中间的一段">
</picture>
<h3>整个视频，或者只要那一段</h3>
<p>B 站视频存成 MP4，音频存成带封面的 M4A。拖两个手柄就能只存一段，画面和声音原样合并，不重新编码。</p>
</td>
</tr>
<tr>
<td width="50%" valign="top">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/media/motion-heat-dark.webp">
  <img src="docs/media/motion-heat-light.webp" width="100%" alt="一整年的观看记录一格一格亮起来">
</picture>
<h3>一年看了什么，一格一天</h3>
<p>和 GitHub 的提交图一样的格子图。点一格看那一天，按周、月、年往回翻，最多留 5 年。</p>
</td>
<td width="50%" valign="top">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/media/motion-dark-dark.webp">
  <img src="docs/media/motion-dark-light.webp" width="100%" alt="一篇浅色的网页文章从左到右变成深色">
</picture>
<h3>给任何网站一个深色模式</h3>
<p>每个网站单独开。网站自己有深色就用它自己的，没有的由节流阀来做，图片和封面保持原样。</p>
</td>
</tr>
</table>

界面也从头做了一遍：弹窗、设置、快捷面板、播放器菜单和所有扩展页面用同一套组件、同一套动效。[4.0.0 的全部改动 →](extension/CHANGELOG.md)

<br>

<a id="journey"></a>

## 首页

点开视频，封面就地展开成播放器；返回时回到原来的位置。

- **每批放大一个**　播放最多或弹幕最热的视频占 2×2，放在第一格。
- **不再刷到重复的**　前面出现过的视频不会再出现。可以一批一批翻，也可以一直往下滑，刷到第 30 批页面也不会变重。
- **接着看**　看过的封面底部有一条细线，标出你停在哪里。最近一个没看完的，在标题右边点一下就接着放。
- **不想看的不出现**　按关键词、UP 主、标签、分区、时长、播放量屏蔽，空出来的格子会补齐。广告、热搜、红点和各种弹窗在页面画出来之前就藏掉了。

搜索、热门、分区、动态、收藏、番剧、直播和 UP 主空间也沿用这套界面。想看 B 站原来的样子，在命令面板里选「用回原版」。

<br>

<a id="design"></a>

## 播放页

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/media/watch-dark.webp">
  <img src="docs/media/watch-light.webp" width="100%" alt="播放页：视频在左侧放到最大，页面底色取自封面，右上角打开着录 GIF 的面板">
</picture>

视频按窗口高度放到最大，选集、脉络和接下来排在另一侧。页面底色取自封面。静置 3 秒，顶栏和右栏退开，只剩画面；动一下鼠标，它们就回来。右栏的每一块都能藏起、拖动、改宽。

<table>
<tr>
<td width="50%" valign="top">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/media/tools-dark.webp">
  <img src="docs/media/tools-light.webp" width="100%" alt="观影工具菜单：截一帧、录一段 GIF、保存、台词拼图、记下此刻、A-B 循环、弹幕小窗、画面放大、查看封面、环境光">
</picture>
</td>
<td width="50%" valign="top">
<a id="tools"></a>
<h3>观影工具</h3>
<p>控制栏里有一块场记板，全屏时也能用。</p>
<p><b>录一段 GIF</b>　选起止、宽度和流畅度，下方还能加一行字。番剧和电影也能录。</p>
<p><b>台词拼图</b>　第一帧完整，之后每帧只取字幕那一条，拼成一张长图。</p>
<p><b>记下此刻</b>　写一句备注，进度条上留一个刻度，以后点它跳回来。</p>
<p><b>A-B 循环</b>　点两下定起止，扒谱、练舞、学台词都顺手。</p>
<p><b>弹幕小窗</b>　视频进到置顶小窗里继续播，弹幕照样飘。</p>
<p><b>画面放大</b>　双指捏合，放大任意一处。</p>
</td>
</tr>
</table>

<a id="sponsor"></a>

### 空降助手

恰饭、片头片尾、三连提醒等 12 类片段，到点自动跳过，点「撤销」就回到片段开头。片段来自社区标注、UP 主的章节、弹幕里的「空降 2:30」和你自己按 <kbd>;</kbd> 标的。

<p align="center">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/media/skip-dark.webp">
  <img src="docs/media/skip-light.webp" width="56%" alt="播放器右下角的提示：已跳过「赞助/恰饭」，3:20 到 4:22，旁边是撤销按钮">
</picture>
</p>

<br>

<a id="records"></a>

## 观看记录

<p align="center">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/media/report-dark.webp">
  <img src="docs/media/report-light.webp" width="88%" alt="观看记录：一整年的格子图，下面是今年每个月的时长、看得最多的 UP 和一天里的时段">
</picture>
</p>

每天多少、几点在看、看得最多的 UP，都能和上一周、上个月、去年比。B 站的历史可以导进来，补上装扩展以前的日子。还能存一张分享图，默认不露出 UP 主的名字。记录只在你的电脑里。

<a id="brake"></a>

### 观看额度

<table>
<tr>
<td width="50%" valign="top">
<h3>看够了就停</h3>
<p>设一个 5 小时窗口和每周的额度，也可以只开番茄钟。只计真正在播放的时间，几个标签页合起来算。</p>
<p>用完时视频暂停，告诉你几点重置，正在看的可以存到稍后再看。</p>
<h3>自律锁</h3>
<p>锁上以后，收紧立刻生效，放宽要等冷却期或输密码。可以请朋友设一个你不知道的密码。</p>
<p>额度和自律锁默认都是关的。</p>
</td>
<td width="50%" valign="top">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/media/limit-dark.webp">
  <img src="docs/media/limit-light.webp" width="100%" alt="额度用完的提示：已经看了 45 分钟，还有多久重置，可以离开、存到稍后再看或再看 5 分钟">
</picture>
</td>
</tr>
</table>

<br>

<a id="other"></a>

## 其他网站

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/media/site-dark.webp">
  <img src="docs/media/site-light.webp" width="100%" alt="一个普通的视频网站换上节流阀的播放器，倍速面板从 0.25× 到 16×；深色模式下整个网页也变成深色">
</picture>

在任何一个网站点开扩展图标，打开「在这个网站启用」，再挑你要的：

- **播放器**　左右拖动快进，上下拖调亮度和音量，按住画面临时 3 倍速。倍速 0.25–16×，每个网站各记各的。
- **提前缓冲**　后面约 90 秒先取回本机，播放器来要时直接从内存给。
- **超分、AI 字幕、多画面、取帧**　在本机显卡上放大锐化；没有字幕的视频边播边写；一页里几个视频同屏看；一段视频抽成一张拼图。
- **保存**　直链、HLS 和 DASH 视频都能存，右键图片可以存成 PNG 或 JPG。
- **深色模式**　关、开、跟随系统，每个网站单独设。
- **网页小工具**　恢复被禁的选中和复制，跳过「即将离开」的中转页，去掉链接里的跟踪参数。

没启用的网站，一行代码都不注入。

<br>

<a id="ai"></a>

## 命令面板与 AI 助手

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/media/palette-dark.webp">
  <img src="docs/media/palette-light.webp" width="100%" alt="首页上打开的命令面板：左边搜视频，右边是命令">
</picture>

按 <kbd>/</kbd>、<kbd>⌘ K</kbd> 或 <kbd>Ctrl K</kbd>：搜视频和 UP 主，输入 `12:30` 跳到那一刻，输入「番茄钟 25 分钟」开始计时。

<table>
<tr>
<td width="50%" valign="top">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/media/ai-dark.webp">
  <img src="docs/media/ai-light.webp" width="100%" alt="播放器旁的 AI 速览：值不值得看、标题是否属实、适合谁，下面的时间轴标出值得看的几段，示例内容">
</picture>
</td>
<td width="50%" valign="top">
<h3>先看值不值得看</h3>
<p>视频旁边多一个面板。<b>速览</b>说清讲了什么、标题是否属实，时间轴标出值得看的几段。</p>
<p><b>大纲、导图、自测</b>　按章节列要点，整理成思维导图，再出几道题。</p>
<p><b>评论和追问</b>　读热门评论，说清大家在争什么；也可以接着问，回答里的时间都能点。</p>
<p><b>没有字幕也行</b>　配一个语音识别服务，音轨会听写成字幕。</p>
<p>默认关闭。用你自己的 API Key，支持 DeepSeek、OpenAI、Claude、Gemini、通义千问、Kimi、智谱等服务商，也支持本机的 Ollama。Key 只存在你的浏览器里。</p>
</td>
</tr>
</table>

<br>

<a id="speed"></a>

## 速度

<div align="center">
<table>
<tr>
<td align="center" width="25%"><h3>1.1 秒</h3><sub>点开到画面动起来<br>B 站原版 1.8 秒</sub></td>
<td align="center" width="25%"><h3>4.3 秒</h3><sub>存下 48 秒的一段<br>不重新编码</sub></td>
<td align="center" width="25%"><h3>20 → 0 次</h3><sub>弱网下 4 倍速连放<br>三分钟的卡顿</sub></td>
<td align="center" width="25%"><h3>0 次</h3><sub>统计上报<br>没有自己的服务器</sub></td>
</tr>
</table>
</div>

加载内核来自[线程撕裂者](https://github.com/MrTangLuyao/Bilibili-thread-ripper)：几个 CDN 节点分段并发，换清晰度时声音和进度不断，20 秒内拿不到数据就交还 B 站自己的播放器。首页眼前的几张卡片会先预取，鼠标停上去时再把那一页准备好。

<sub>起播：同一台机器，未登录，360P，各 10 次取中位数。保存：同一网络上的一次实测。</sub>

<br>

<a id="install"></a>

## 安装

1. [下载 BiliThrottle-4.0.1.zip](https://github.com/ooooooomygosh/Better-Bilibili/releases/download/v4.0.1/BiliThrottle-4.0.1.zip) 并解压。
2. 打开 `chrome://extensions/` 或 `edge://extensions/`，开启「开发者模式」。
3. 点「加载已解压的扩展程序」，选中直接包含 `manifest.json` 的文件夹。

**升级**　用新文件覆盖原来的文件夹，在扩展管理页点「重新加载」，再刷新已打开的 B 站标签页。不要卸载或换目录，设置和记录都会保留。

支持 Chrome 和 Edge 114 以上。Brave、Vivaldi、Arc 等 Chromium 浏览器应当可用，未逐个测试。Firefox 和 Safari 不支持。

## 隐私

- 默认只在 bilibili.com 上运行。推特和其他网站由你逐个启用，随时可以在设置里撤销。
- 观看记录、进度、标注的片段和 AI 缓存只存在本机。开关和屏蔽列表存在浏览器自带的同步存储里。
- 会联系 B 站以外地址的只有这几处，都可以关：空降助手的社区服务器、你自己配置的 AI 和语音识别接口、新版本检查（GitHub）。
- 保存视频时直接向视频所在的网站取数据，文件在你的浏览器里合成。

每一项权限做什么，见[隐私与权限](extension/docs/PRIVACY.zh-CN.md)。

## 常见问题

<details><summary><b>哪些视频存不了？</b></summary>
<br>

有版权保护（DRM）的内容和 YouTube 不支持。番剧和影视只能录 GIF。B 站视频能存的清晰度，和你的账号平时能看的一样。请只保存你有权使用的内容。
</details>

<details><summary><b>推特上没有保存按钮</b></summary>
<br>

先启用一次：设置「保存与动图」里点「启用」，或者在推特页面点开扩展图标。启用后刷新已经打开的推特页面。
</details>

<details><summary><b>不喜欢新界面，想要 B 站原来的样子</b></summary>
<br>

设置「外观与快捷键」里关掉「场记界面」，或在命令面板选「用回原版」。加载加速、屏蔽、空降、保存和观看额度照常工作。
</details>

<details><summary><b>视频黑屏，或者一直加载</b></summary>
<br>

快捷面板 →「加速」→ 关闭视频加速后刷新，或者在设置里把播放内核切到「兼容模式」。
</details>

<details><summary><b>看不到进度线和「继续看」</b></summary>
<br>

两者都读你自己的观看历史，需要登录 B 站。「继续看」只在窗口宽 1280 以上显示。
</details>

<details><summary><b>AI 助手要花钱吗？</b></summary>
<br>

扩展免费，模型费用由你选的服务商收。一个 20 分钟的视频大约几千到一两万 token，结果存在本机，同一个视频再打开不会重复计费。硅基流动的 SenseVoice 听写免费，本地 Ollama 不花钱。
</details>

<details><summary><b>开了自律锁，又想放宽</b></summary>
<br>

放宽的改动会排队，冷却期过后自动生效。设了密码的话，输入密码立即生效。
</details>

<details><summary><b>能和 AdGuard、uBlock Origin、线程撕裂者一起用吗？</b></summary>
<br>

广告拦截器可以。线程撕裂者不行，两套播放器接管会互相冲突，只开一个。
</details>

更多设置项和细节，都在[完整说明](docs/guide.zh-CN.md)里。

## 开发

扩展本体在 `extension/`，不需要构建，可以直接「加载已解压」。

```bash
npm ci --ignore-scripts && npm run lint      # 检查未定义的名字
node --test extension/tests/*.test.cjs       # 单元测试
npm run verify                               # 单元测试、打包，再用 Playwright 测打包后的扩展
./scripts/build.sh                           # 打包到 dist/
```

`extension/manifest.json` 的版本号变化并推送到 main 后，GitHub Actions 会打包并发布 Release。这一页的截图和动图由 [`scripts/readme`](scripts/readme) 生成。

## 致谢与许可

- [MrTangLuyao/Bilibili-thread-ripper](https://github.com/MrTangLuyao/Bilibili-thread-ripper)（线程撕裂者）：加载加速的内核，本扩展是它的非官方 MV3 衍生版。
- [hanydd/BilibiliSponsorBlock](https://github.com/hanydd/BilibiliSponsorBlock) 和 [ajayyy/SponsorBlock](https://github.com/ajayyy/SponsorBlock)：空降助手的跳过逻辑和分类。感谢每一位标注过片段的人。
- [darkreader/darkreader](https://github.com/darkreader/darkreader)：网页深色模式的引擎。

2.5.0 起以 [GPL-3.0-or-later](LICENSE) 发布，2.4.0 及以前为 MIT。第三方版权见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。

<sub>本项目与哔哩哔哩、X 无关。截图里的封面、标题、UP 主和数据都是为演示画的。</sub>
