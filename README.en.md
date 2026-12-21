<div align="center">

<img src="docs/media/icon.png" width="88" alt="">

<h1>BiliThrottle</h1>

<p><b>Bilibili, a little faster, a little cleaner, and a little more restrained.</b></p>

<p>A redesigned home and player　·　Faster start-up　·　Ads and clutter hidden　·　Watch limits that hold</p>

<p><a href="https://github.com/ooooooomygosh/Better-Bilibili/releases/download/v3.6.0/BiliThrottle-3.6.0.zip"><b>Download 3.6.0</b></a>　·　<a href="https://github.com/ooooooomygosh/Better-Bilibili/releases/download/v3.3.0/BiliThrottle-3.3.0-demo.mp4">19 s demo</a>　·　<a href="#install">Install</a>　·　<a href="extension/CHANGELOG.md">Changelog</a>　·　<a href="README.md">简体中文</a></p>

<sub>Chrome / Edge 114+　·　No permission prompt at install　·　No analytics, no server　·　GPL-3.0</sub>

</div>

<br>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/media/home-dark.webp">
  <img src="docs/media/home-light.webp" width="100%" alt="The BiliThrottle home page: the most-watched video of the batch fills the first cell, watched covers carry a thin progress line, and Continue watching sits at the top right">
</picture>

<div align="center">
<table>
<tr>
<td align="center"><h3>1.2 s</h3><sub>First video frame<br>2.4 s in 2.x</sub></td>
<td align="center"><h3>0.8 s</h3><sub>Home page LCP<br>2.7 s in 2.x</sub></td>
<td align="center"><h3>32 ms</h3><sub>Style recalc per second played<br>108 ms in 3.3</sub></td>
<td align="center"><h3>0</h3><sub>Analytics calls<br>no server of its own</sub></td>
</tr>
</table>
</div>

The interface is in Chinese, as is Bilibili. Names in quotes below, such as 继续看, are the labels you will see.

<a id="new"></a>

## 3.6 · Showtime

BiliThrottle now works beyond Bilibili. On any site that plays video, open the extension icon and turn on 在这个网站启用 (enable on this site). The video gets BiliThrottle's player, and the next minute and a half is fetched ahead to your machine.

<picture>
  <img src="docs/media/player.webp" width="100%" alt="A video on another site with BiliThrottle's player: speed, subtitles, super-resolution, multi-view and frame strip in the control bar, and the speed panel open from 0.25× to 16×">
</picture>

- **Read-ahead**　Reads the segment list the page's player loads, pulls the next ~90 seconds over several connections, and serves the player from memory. On a jittery link only slightly wider than the bitrate, three minutes at 4× went from 20 stalls to 0.
- **Gestures and speed**　Drag sideways to seek, drag up or down on the left or right half for brightness or volume, hold the picture for a temporary 3×. Speeds from 0.25× to 16×, remembered per site, with pitch kept.
- **Super-resolution**　Upscales and sharpens on your own GPU, with one algorithm for live action and one for animation, and a draggable split to compare with the original. 540p to 1440p costs 2–4 ms a frame.
- **AI subtitles**　The page's own subtitles get a readable style and can be translated into Chinese. Videos with none are transcribed as they play, through the speech recognition you set up.
- **Multi-view and frame strip**　Several videos on one page share one screen, and you hear the cell you click. The frame strip turns a video into a contact sheet; click a frame to jump there.
- **Tab memory saver**　Tabs untouched for half an hour are put to sleep with the browser's own discard; the one you watch, pinned tabs and tabs playing sound are left alone. Works across the whole browser, off by default.

On sites with full controls of their own, such as YouTube and Vimeo, those controls stay and a 节流阀 menu is added. Every site is granted on its own, and nothing is injected into sites you have not turned on. [Everything in 3.6.0 →](extension/CHANGELOG.md)

<a id="journey"></a>

## Home

Each batch, the video with the most plays or the busiest danmaku is enlarged to 2×2 in the first cell, with its play and danmaku counts underneath. A video you have already seen in an earlier batch does not come back. Filters run first, then the grid is refilled to full columns, so no cell is left empty.

Page through one batch at a time, or keep scrolling. Batches far off screen fold away and unfold when you scroll back, so the page stays light at batch 30.

A thin line at the bottom of a cover marks where you stopped, and a finished video's line runs the full width. At the right end of the 推荐 row is the most recent video you left part-way; one click picks it up where you stopped. The lines also appear in search, Popular, Rankings, channels, the video page sidebar and profiles. Progress comes from your own watch history and is cached only on your device.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/media/seen-dark.webp">
  <img src="docs/media/seen-light.webp" width="100%" alt="The Continue watching pill says 14 minutes left; the covers below carry progress lines of different lengths">
</picture>

Open a video and its cover grows into the player. Go back and it shrinks into the card it came from, at the same scroll position.

<p align="center"><img src="docs/media/guangying-flight.gif" width="640" alt="A cover on the home page grows into the player and shrinks back on return"></p>

<a id="design"></a>

## The video page

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/media/watch-dark.webp">
  <img src="docs/media/watch-light.webp" width="100%" alt="The video page: the player fills the left side, the right column lists the series and what is next, and the page takes on the video's colour">
</picture>

Bilibili sizes its player by the window's height, so a wide screen leaves large empty margins. BiliThrottle puts the video on one side at the largest size the height allows, fully above the fold, and gives the other side to chapters, episodes and what is next, in a column that scrolls on its own. In a 2000×980 window the player grows from 1176 px to 1394 px wide.

- **Auto cinema**　Leave a playing video alone for about three seconds and the toolbar and side column step aside while the picture grows to fit the window and the source's aspect ratio. Portrait and scope films are neither cropped nor stretched. Move the pointer and everything returns.
- **Ambient light**　The page colour comes from the cover, so no video frames are read during playback. To follow the picture instead, set the colour source to 画面 in the quick panel.
- **Chapters**　The uploader's chapters when there are any, otherwise an AI outline you have already generated. Resuming lands on the chapter you were in.
- **Your own layout**　Every block in the side column can be hidden, moved or resized, and the video can sit on the left or the right.

<details>
<summary><b>Bilibili's widescreen and auto cinema, same frame</b></summary>
<br>

| Original widescreen | Auto cinema |
| :---: | :---: |
| ![Original widescreen leaves black bars on both sides](docs/media/wide.webp) | ![The same frame sized to the window and the source](docs/media/cinema.webp) |

</details>

<a id="tools"></a>

## Viewing tools

A clapperboard sits left of the picture-in-picture button in the control bar. It opens a small menu that also works in web fullscreen and fullscreen.

<p align="center"><img src="docs/media/tools.webp" width="66%" alt="The viewing tools menu open in the player: grab a frame, subtitle stitch, mark this moment, A-B loop, danmaku mini window, zoom, cover, ambient light"></p>

- **Grab a frame**　The current picture at the video's own resolution, copied or saved as PNG.
- **Subtitle stitch**　The first frame whole, then only the subtitle band of each frame. Band height and position can be dragged.
- **Mark this moment**　A note and a tick on the progress bar. Click the tick to jump back.
- **A-B loop**　Two clicks set the ends, and the loop is checked every frame. Good for transcribing music, learning a dance or a line.
- **Danmaku mini window**　The video keeps playing in an always-on-top window, danmaku and all.
- **Zoom**　Pinch, or hold <kbd>Ctrl</kbd> and scroll, to zoom into any spot.

Adjust volume, speed or position and a small pill appears above the picture with the value, then fades.

<a id="pages"></a>

## Every page

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/media/pages-dark.webp">
  <img src="docs/media/pages-light.webp" width="100%" alt="Search results and an uploader profile overlapping, both with the same floating toolbar and the same background">
</picture>

Search, Popular, Rankings, channels, uploader profiles, Dynamics, History, Favourites, articles, anime, live and the message centre all wear the home page's floating capsule toolbar. Light mode is warm grey paper; dark mode is layered charcoal. Press the sun and moon button on any page and every tab follows.

To keep Bilibili's own look, choose 用回原版 in the command palette. Faster loading, filters, segment skipping and watch limits keep working.

<a id="ai"></a>

## Command palette and AI assistant

<p align="center">
<img src="docs/media/palette.webp" width="49%" alt="The command palette open on the dark home page">
<img src="docs/media/ai.webp" width="49%" alt="The AI brief beside the player, sample content">
</p>

Press <kbd>/</kbd>, <kbd>⌘ K</kbd> or <kbd>Ctrl K</kbd> for the command palette: search videos and uploaders, type `12:30` or `+30s` to jump there, type a channel name to go to it, or start a focus timer with 番茄钟 25 分钟.

The AI assistant is off by default. Choose a provider in settings and enter your own API key, and the video page gets a panel:

- **Brief**　Whether it is worth watching, what it covers and whether the title holds up, with a timeline of the parts worth seeing.
- **Outline, mind map, self-test**　Key points by chapter, a collapsible mind map, and a few questions on the content.
- **Comments and follow-ups**　What the top comments argue about, and room to ask more. Times in answers are clickable.
- **No subtitles needed**　With a speech-recognition service set, the extension downloads the lowest-bitrate audio track and transcribes it.

Presets cover DeepSeek, OpenAI, Claude, Gemini, Tongyi Qianwen, Zhipu GLM, Kimi, Volcano Ark, SiliconFlow, OpenRouter and local Ollama, and any OpenAI-compatible address works. The key stays in your browser and requests go straight to the endpoint you entered.

<a id="clean"></a>

## Filters and cleanup

**Filters** work on title keywords (`/抽奖|开箱/` is a regular expression), uploaders, Bilibili tags, channels, duration, plays, upload date and portrait videos, with an allow list on top. Add a rule from the **⋮** on any home-page card. When you are signed in, a manual block also sends Bilibili one 不感兴趣 for that video, and the notice lets you undo it.

**Cleanup** hides things with CSS before the page renders, so nothing flashes and then vanishes: carousel ads and promoted floors, video-page ads and the end-screen wall, trending searches and unread dots in the toolbar, shopping cards in search and Dynamics, the sign-in overlay, "open the app" prompts and the "ad blocker detected" notice. Only plain ads are hidden by default.

**Clean share links.** 分享 copies the title and `https://www.bilibili.com/video/BV…/`, without tracking parameters such as `vd_source`.

<a id="sponsor"></a>

## Segment skipping

<p align="center"><img src="docs/media/skip.webp" width="520" alt="The skip notice in the player: segment type, time range, source and a skip button"></p>

Sponsor reads, intros, outros, like-and-subscribe reminders and more, twelve categories in all, can each skip automatically, skip on request, be marked only, or be ignored. After a skip, 撤销 takes you back to the start of the segment.

Segments come from five sources: your own marks (press <kbd>;</kbd>), community servers, the uploader's chapters, danmaku where several viewers wrote "空降 2:30", and optional AI detection. A community query sends only the first four characters of the BV number's hash, and no cookies.

<a id="brake"></a>

## Watch limits

<p align="center"><img src="docs/media/limit.webp" width="100%" alt="The limit-reached notice in light and dark: leave Bilibili, save to Watch Later, five more minutes"></p>

The rules borrow Claude Code's usage windows: a 5-hour window, a weekly allowance, videos per window, and a pomodoro timer. Only real playback in the main player counts, summed across tabs. When time is up the video pauses and tells you how long you watched and when the window resets; you can also save the current video to Watch Later. Off by default.

**Self-control lock**　Once locked, tightening takes effect at once, and loosening waits out a cooldown or needs a password. Ask a friend to set one you do not know.

**Weekly report**　How long you watched this week, day by day, at what hours, and your five most-watched uploaders, against last week. The data stays on your device for ten weeks.

<p align="center">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/media/report-dark.webp">
  <img src="docs/media/report-light.webp" width="74%" alt="The weekly report: time watched, late-night share, brake count, a daily bar chart and top uploaders, sample data">
</picture>
</p>

<a id="speed"></a>

## Speed

- **Video pages open in the background first**　The pages of the few cards in view are prefetched; when the pointer rests on a card or presses it, that page is prerendered, so it is ready when you click. Skipped under memory pressure or when the system asks to save data.
- **Parallel loading**　The kernel comes from [Bilibili-thread-ripper](https://github.com/MrTangLuyao/Bilibili-thread-ripper): range requests across several CDN nodes, with buffering tuned to duration, bitrate, speed and stalls. Quality switches replace only the video track, so sound and position carry on. If no data arrives within 20 seconds, playback goes back to Bilibili's own player.
- **Read-ahead on other sites**　On sites you turn on, the next ~90 seconds are fetched to your machine from the segment list or byte ranges, and the buffer goals of hls.js, dash.js, shaka and video.js are raised to match. A single connection that is already fast enough is not split. Memory is capped by device memory at 256 MB at most, and released after the tab has been hidden with the video paused for two minutes.
- **Loaded on demand**　Each kind of page gets only the scripts it uses. The AI panel, viewing tools and progress lines load when first needed.
- **Light during playback**　The progress bar writes inline styles twenty times a second. 3.4 removed the rule that made each write restyle the whole player, taking style recalculation from about 108 ms to about 32 ms per second.

First frame and LCP were measured on the same machine with the same method, 2.x against 3.0. Filter matching can be re-measured with the [offline benchmark](scripts/speed/filter-bench.py).

<a id="install"></a>

## Install

1. [Download BiliThrottle-3.6.0.zip](https://github.com/ooooooomygosh/Better-Bilibili/releases/download/v3.6.0/BiliThrottle-3.6.0.zip) and extract it.
2. Open `chrome://extensions/` or `edge://extensions/` and turn on Developer mode.
3. Choose **Load unpacked** and select the folder that directly contains `manifest.json`.

**Updating**　Overwrite the original folder with the new files, click **Reload** on the extensions page, then refresh open Bilibili tabs. Keep the same folder rather than reinstalling, so the extension ID, settings and local records stay. The `-store.zip` package is for store submissions.

| Browser | Support |
|---|---|
| Chrome, Edge 114 and later | Supported |
| Brave, Vivaldi, Arc and other Chromium browsers | Should work, not tested one by one |
| Firefox, Safari | Not supported |

## Privacy

- No permission prompt at install, and by default the extension runs only on bilibili.com. Another site is injected only after you grant it from the extension icon on that site; revoke it any time under 其他网站 in settings. No analytics, no server of its own.
- The tab memory saver is off by default. It only uses the browser's own discard, and asks to read tab addresses (`tabs`) only when you add an exception.
- Usage, weekly reports, watch progress, your segment marks and AI results stay on your device. Filters and switches live in the browser's own sync storage.
- Only these reach hosts other than Bilibili, and each can be turned off: the community segment servers, the AI and speech-recognition endpoints you configure, and the release check on GitHub in manually installed copies.
- The browser asks for access to AI and speech-recognition endpoints only when you save that configuration.
- "Open video pages in the background first" requests bilibili.com video pages a moment before your click, the same requests the click would send. Nothing is prefetched when the system asks to save data. The switch is under 加载加速 in settings.

Details are in the [privacy notes](extension/docs/PRIVACY.zh-CN.md) (Chinese).

## FAQ

<details><summary><b>I prefer Bilibili's own look</b></summary>
<br>

Turn off 场记界面 under 外观与快捷键 in settings, or choose 用回原版 in the command palette. The video-page layout has its own switch: 视频放一侧，另一侧放工具和推荐 under 播放.
</details>

<details><summary><b>The video is black, or keeps loading</b></summary>
<br>

Quick panel → 加速 → turn off video acceleration and refresh, or switch the playback kernel to compatibility mode in settings.
</details>

<details><summary><b>I see no progress lines and no Continue watching</b></summary>
<br>

Both read your own watch history, so you need to be signed in to Bilibili. Continue watching shows only in windows at least 1280 px wide. The switch is 看过的进度 in settings.
</details>

<details><summary><b>Segment skipping skipped nothing</b></summary>
<br>

Not every video has been marked. Check the source switches under 空降助手 in settings, or press <kbd>;</kbd> to mark a segment yourself, which takes effect at once.
</details>

<details><summary><b>Does the AI assistant cost money?</b></summary>
<br>

The extension is free; the provider you choose bills for the model. A 20-minute video takes roughly a few thousand to 20,000 tokens, and results are cached locally, so reopening a video costs nothing more. SiliconFlow's SenseVoice transcription is free, and local Ollama costs nothing.
</details>

<details><summary><b>The lock is on and I want to loosen a limit</b></summary>
<br>

Loosening is queued and takes effect after the cooldown; with a password set, entering it applies the change at once. If you forget the password, wait out the cooldown or reinstall, which clears settings and usage records.
</details>

<details><summary><b>Does it work with AdGuard or uBlock Origin?</b></summary>
<br>

Yes. Cleanup only adds styles and blocks no requests. When Bilibili notices hidden ads it shows an "ad blocker detected" notice, which the extension hides by default.
</details>

<details><summary><b>Does it work with Bilibili-thread-ripper?</b></summary>
<br>

No. Two player takeovers conflict, so use one.
</details>

Every setting, the two home-page modes and the video-page layout editor are covered in the [feature guide](docs/guide.en.md).

## Development

```
extension/          the extension, loadable as unpacked
  src/              content scripts and background
  ui/               pop-up, settings, welcome page, weekly report, AI settings
  tests/            Node unit tests and Chromium regression tests
docs/               feature guide, images, store material
scripts/            packaging, checksums, benchmarks
```

```bash
npm ci --ignore-scripts && npm run lint      # catch undefined names
node --test extension/tests/*.test.cjs       # unit tests
npm run verify                               # full gate: unit tests, packaging, then Playwright on the packaged extension
./scripts/build.sh                           # package into dist/
```

Every release runs 843 unit tests and 17 browser regression suites first. When the version in `extension/manifest.json` changes on main, GitHub Actions packages and publishes a Release.

## Credits and license

- [MrTangLuyao/Bilibili-thread-ripper](https://github.com/MrTangLuyao/Bilibili-thread-ripper): the faster-loading kernel comes from this project, and this extension is its unofficial MV3 derivative.
- [hanydd/BilibiliSponsorBlock](https://github.com/hanydd/BilibiliSponsorBlock) and [ajayyy/SponsorBlock](https://github.com/ajayyy/SponsorBlock): the skip logic and categories of segment skipping are ported from them. Thanks to hanydd and everyone who has marked a segment.

GPL-3.0-or-later since 2.5.0; 2.4.0 and earlier are MIT. The licence is in [LICENSE](LICENSE); third-party copyrights are in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

<sub>Not affiliated with Bilibili, Anthropic or OpenAI. Watch progress, the weekly report and AI content in the screenshots are sample data.</sub>
