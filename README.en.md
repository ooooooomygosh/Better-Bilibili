<div align="center">

<h1>BiliThrottle</h1>

<p><b>3.0 · Slate (场记)</b><br>The bilibili.com home page, video page and header, redrawn in paper and ink.<br>A throttle and a brake for Bilibili.</p>

<p>
<a href="https://github.com/ooooooomygosh/Better-Bilibili/releases/latest"><img src="https://img.shields.io/github/v/release/ooooooomygosh/Better-Bilibili?label=Download&style=for-the-badge&color=141416&labelColor=f3f0ea" alt="Download the latest release"></a>
</p>
<p>
<a href="https://github.com/ooooooomygosh/Better-Bilibili/actions/workflows/ci.yml"><img src="https://github.com/ooooooomygosh/Better-Bilibili/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
<img src="https://img.shields.io/badge/Chrome%20%2F%20Edge-114%2B-4285f4?labelColor=1a1b20" alt="Chrome / Edge 114+">
<img src="https://img.shields.io/badge/install%20permission-storage%20only-43a047?labelColor=1a1b20" alt="Install permission: storage only">
<a href="LICENSE"><img src="https://img.shields.io/badge/License-GPL--3.0-lightgrey?labelColor=1a1b20" alt="GPL-3.0"></a>
</p>

<p align="center">
<img src="docs/media/slate-home.png" width="49%" alt="Slate home page: warm paper, the first card of each batch enlarged">
<img src="docs/media/slate-video.png" width="49%" alt="Slate video page: the player large on one side, outline, episodes and danmaku list on the other">
</p>
<p align="center">
<img src="docs/media/slate-home-dark.png" width="49%" alt="Slate home page, dark">
<img src="docs/media/slate-video-dark.png" width="49%" alt="Slate video page, dark">
</p>
<p align="center"><sub>Covers and titles are blurred.</sub></p>

<p>
<a href="#design">Design</a> ·
<a href="#journey">The journey</a> ·
<a href="#speed">Speed</a> ·
<a href="#clean">Block and clean</a> ·
<a href="#sponsor">Segment skipping</a> ·
<a href="#ai">AI assistant</a> ·
<a href="#play">Playback</a> ·
<a href="#brake">Watch limits</a> ·
<a href="#install">Install</a> ·
<a href="extension/CHANGELOG.md">Changelog (Chinese)</a> ·
<a href="README.md">中文</a>
</p>

</div>

3.0 is the first major version. BiliThrottle began as a set of tools for faster loading, blocking and limits. Now the bilibili.com home page, video page and header are one interface, called Slate: a layout in paper and ink, with the whole path from the home page into a video and back drawn again. Every earlier feature is still here, in a new place. One switch, "场记界面" under "外观与快捷键" in settings, brings back Bilibili's own look. The extension's interface is in Chinese; the switch names below are given as they appear on screen.

<a id="design"></a>

## Design

A slate is the clapperboard on a film set. The interface borrows a few things from it: a paper-like ground, monospaced numerals and timecodes, a clapper bar between batches, and the slate above the side column that fills stripe by stripe while a page loads.

### Paper and ink

The ground is warm paper, near-black in dark mode. Text, icons and buttons are ink only: one layer of paper, one of ink, nothing in between. **Covers and video are the only colour on the page**, so however much is on screen, the eye lands on the content first.

<img src="docs/media/slate-lead.webp" alt="Top of the home page: capsule header, the heading 推荐, the 2×2 lead card and the rest" width="100%">
<img src="docs/media/slate-lead-dark.webp" alt="The same screen in dark" width="100%">

- A card sits one step lighter than the paper, a well one step darker. Two hairlines: the light one separates content, the heavier one outlines controls.
- Hover, selected and pressed are one more layer of ink over whatever is below, never a new hue.
- Content casts no shadow. Only a hovered card lifting and the layers that float over content have one.
- Pink is kept for what needs you: the unread badge, the keyboard focus ring, the small crosses at the ends of the batch rule, the marks in layout editing. Pink is never used for text.
- Numerals and timecodes are monospaced, so they line up and compare at a glance.

### The capsule

The header is one floating capsule. The back button is at its left. Deep in the feed, a "第 N 批 ↑" chip appears on the right and takes you back to the start of that batch. The `/` keycap in the search box is clickable, and so is <kbd>/</kbd> on the keyboard. The watch-limit ring sits at the right end of the capsule, and the quick panel opens from there. There is no floating button in the Slate interface.

<img src="docs/media/slate-header.webp" alt="The capsule header, light and dark: back button, home, search, messages, updates, favourites, history, sign-in, quick panel entry" width="820">

Translucent glass is used only for controls that float over content: the capsule, the player control bar, panels and pop-ups. No page has more than two blurred layers open at once.

<img src="docs/media/slate-quick.webp" alt="The quick panel opened from the right end of the capsule, light and dark" width="100%">

The quick panel has five tabs: 额度 (limits), 首页 (home), 净化 (cleanup), 播放 (playback) and 加速 (speed). <kbd>Alt</kbd>+<kbd>T</kbd> and the extension icon in the browser toolbar open it too.

### One theme everywhere

Bilibili's page, the capsule, the quick panel, pop-ups, the settings page and the AI panel share one light/dark theme. It follows the system by default; the sun/moon button in the capsule switches between light and dark and locks it, so Bilibili's own theme setting no longer matters (its 主题 entry in the avatar menu is hidden). The 配色 setting offers the same three choices. Bilibili's own player, comments and pop-ups follow along, so a dark page never carries a light panel.

<img src="docs/media/slate-popup.webp" alt="The extension pop-up, light and dark" width="640">

### Motion

Motion has one job: to show where things went.

- Click a video on the home page and its cover flies from the card to the player, with the capsule moving along.
- While a video page loads, everything except the video sits on blank paper. Hairlines and pale wells mark where the byline, danmaku bar, side column and comments will land. Content fades in on the spot. Nothing moves, and nothing shimmers.
- At the top of the side column is the slate: six stripes fill as real steps of the page finish, then leave with the blank wells once the page is ready.

<img src="docs/media/slate-loading.webp" alt="A video page while loading: paper with blank wells for the video, byline, danmaku bar and side column, the slate half filled at the top right" width="100%">
<img src="docs/media/slate-board.webp" alt="The slate above the side column: six stripes filling one by one" width="560">

- Opened directly from somewhere other than the home page, the page looks the same from the first frame.
- With the system's "reduce motion" on, or "转场和入场动画" off, nothing animates; things just arrive.

<a id="journey"></a>

## The journey

### Home page

**One enlarged per batch.** In every batch, the most-watched or most-discussed video takes a 2×2 slot as the first card, with its play and danmaku counts underneath. Ads, live streams, videos under a minute and blocked videos are never picked. A clapper bar between batches names the batch number; batches found by AI use a dotted line and carry the topic name.

<img src="docs/media/slate-batch.webp" alt="The clapper bar between batches: a large monospaced batch number 02, a dashed rule, the next batch with its enlarged first card" width="100%">

**No repeats.** Bilibili's first screen, the endless feed, AI topics and the batches after returning to recommendations are checked against each other. A video appears once per page.

**A different taste.** With AI on, the field next to the heading on the home page starts an AI video search, and the results arrive as a new batch below. See [AI assistant](#ai).

On your first visit to the home page you pick a way of browsing. You can change it any time.

| | 换一批 (Refresh) | 往下刷 (Endless) |
|---|---|---|
| For | Picking screen by screen | Scrolling on and on |
| How | "上一批 · 下一批 · 换一批" above the recommendations | Just scroll |
| Going back | Every batch is kept; press "上一批" | Scroll up, everything is still there |

The endless feed uses Bilibili's own cards, with hover preview, Watch Later and "not interested". Batches far from the viewport fold away and come back when you scroll to them, so the page stays light at batch 30; only past 40 batches are the oldest dropped. If Bilibili rate-limits the feed, the extension stops at once and tells you why instead of retrying.

With "在当前标签页打开视频" off, videos from the home page open in a new tab again. <kbd>Ctrl</kbd>/<kbd>⌘</kbd>-click always opens a new tab.

### Video page

**New layout.** Bilibili sizes the player from the window height, so on a wide screen both sides are left empty. Slate puts the video on one side at the largest size the height allows, fully above the fold. The other side is one column with the outline, episodes, up-next and the danmaku list. The column scrolls on its own and stays put while you scroll comments. The title is one line by default. In a 2000×980 window the player goes from 1176 px to 1394 px wide. In a narrow window, or in Bilibili's wide and web-fullscreen modes, the layout steps aside for Bilibili's own.

**The outline (脉络).** At the top of the column, the danmaku-heat curve is replaced by the outline: the uploader's chapters if there are any, otherwise an AI outline that has already been generated, otherwise an "用 AI 梳理" button that asks only when you press it. With none of these the block is absent. When you resume, it stops at the part you are in; click a part to jump there.

<img src="docs/media/slate-rail.webp" alt="The side column: the outline lists the uploader's chapters, episodes below, light and dark" width="100%">

Episodes, collections and up-next switch in one tab strip.

<img src="docs/media/slate-collection.webp" alt="A collection's video page: the column lists the episodes and their lengths" width="100%">

**Opens without jumping.** The first frame of the video page is the final position: player, title, like bar and side column no longer appear and then shift. The column arrives as one piece. When you open a video you have seen before, the outline and episodes are laid out at the heights remembered locally.

**Adjust the layout.** A small card explains it the first time you open a video page. Press the layout icon at the right end of the column's tab strip to start:

- every block is labelled; click the eye to hide it, drag to reorder, drag the divider to change the width;
- the video can sit left or right, and the title can be full, compact or hidden;
- hidden blocks are listed in the bottom bar, one click brings them back;
- <kbd>Esc</kbd> or "完成" leaves. "恢复默认" and "用回原版" both undo.

The command palette and the quick panel's 播放 tab have an entry too.

<img src="docs/media/slate-editor.webp" alt="Layout editing: every block with its name, drag handle and eye, and the bar at the bottom for video position, title and column width" width="100%">

### Command palette

Press <kbd>/</kbd> or <kbd>Ctrl</kbd>/<kbd>⌘</kbd>+<kbd>K</kbd> to search videos, search uploaders, return to a video you watched recently, or run an extension command: switch light/dark, open Watch Later, favourites or history, open the quick panel, go back to Bilibili's own look. <kbd>⌘</kbd>/<kbd>Ctrl</kbd>+<kbd>↵</kbd> opens in a new tab.

<img src="docs/media/slate-palette.webp" alt="The command palette: search field, command list and key hints, light and dark" width="100%">

### Back

The back button at the top left of the capsule returns you to the same batch at the same scroll position, and the cards are not replaced.

- If the browser kept the home page in its cache, the return is instant.
- If it dropped the page (common under memory pressure), the last recommendations are painted on the first frame and the scroll position is already restored. The transition waits for them, so there is no blank flash and no jump from the top. The same holds deep in the endless feed.
- Pressing back gives feedback at once, so a slow page never feels stuck.
- Bilibili opens new tabs from header search, ads and reservation links with a bare `window.open`, which ties the new tab to the home page and stops the browser caching it. The extension makes those tabs let go of the home page, so you can search once and still return from cache. Windows that report back, such as sign-in and payment, are left alone.

<a id="speed"></a>

## Speed

Same machine, same measurement, 2.x against 3.0:

| | 2.x | 3.0 |
|---|---|---|
| First frame of a video | 2.4 s | 1.2 s |
| Largest contentful paint, home page | 2.7 s | 0.8 s |
| First card on the home page | 0.85 s | 0.74 s |
| Extension time on the main thread | baseline | more than halved |
| Code injected into the home page | 1.6 MB | 1.0 MB |

Where it comes from:

- **在后台先打开视频页 (open video pages in the background first)**, on by default. The video pages of the few cards in view are fetched in the background. When the pointer rests on a card or presses it, that page is prepared in full, so it is ready when you click. Under memory pressure the browser skips the second step by itself. The switch is under 加载加速 in settings.
- The cover is fetched at the player's size as soon as the pointer rests on a card, so the flight is sharp.
- The AI panel loads when first used. Comments are fetched while the page is idle and are there when you scroll to them.
- The code injected into the home page went from 1.6 MB to 1.0 MB.

<a id="clean"></a>

## Block and clean

<img src="docs/media/slate-set-block.webp" alt="The block section of the settings page" width="100%">

**Block lists** apply in both home modes. Each refresh filters, then removes repeats, then fills to the column count, so a blocked video leaves no gap.

| Block by | Notes |
|---|---|
| Title keyword | Case- and width-insensitive; write `/抽奖\|开箱/` for a regex |
| Uploader | Card "⋮" → 不想看此 UP 主; stored by UID, so renames don't matter |
| Bilibili tag | Card "⋮" → 按标签屏蔽 |
| Duration, play count, age | For example only 1 minute and up, 10k plays and up, the last 30 days |
| Portrait videos | One switch |
| Allow list | These uploaders and keywords are exempt from every rule |

Lists sync with your browser profile and export and import as JSON. Blocking hides videos inside this extension only; nothing is sent to Bilibili as "not interested".

**Cleanup** is CSS applied before the page renders, so nothing flashes and then disappears.

<img src="docs/media/slate-set-clean.webp" alt="The cleanup section of the settings page: video page, search and feed, one switch each" width="100%">

| Page | What can be turned off |
|---|---|
| Home | Carousel ads, live cards and floors, promo floors for anime, film and courses |
| Video | Ad and promo cards, related videos beside the player, the end-of-video wall, in-player pop-ups, the charge button |
| Header | Trending and suggested searches, unread badges, entries such as the game centre and merchandise, the download-the-app prompt |
| Search and feed | Ad results, shopping cards |
| Site-wide | The "ad blocker detected" notice, login overlays, the "open the app" prompt |

Only the clear ad categories are on by default; the rest is a matter of taste.

**Clean share links.** The Share button on a video page copies the title, a line break and `https://www.bilibili.com/video/BVxxxx/`, without `share_source`, `vd_source` or other tracking parameters. The switch is "分享时复制干净链接" under cleanup, on by default. The rewrite happens only in your browser, on the text about to enter the clipboard, and nothing is uploaded. The buttons that share to Weibo, QQ and other platforms are unchanged.

**No more "ad blocker detected".** With AdGuard, uBlock Origin or similar, Bilibili notices that its bait links are hidden, then inserts an orange bar, "blocked by an extension" placeholder cards and a notice under the carousel. These are hidden by default; the switch is "「检测到广告拦截」提示" under cleanup. Cleanup only adds styles and blocks no requests, so it runs alongside those blockers.

<a id="sponsor"></a>

## Segment skipping (空降助手)

Sponsor reads, intros, outros, like-and-subscribe reminders and other categories, twelve in all, can each be set to skip automatically, skip on request, mark only, or off. Segments are coloured on the progress bar, and the notice after a skip has an undo that returns you to the start. The skip notice is a dark bar like the player's own; when the player shows its own at the same time, only one remains. It also says which source the segment came from.

<img src="docs/media/slate-skip.webp" alt="The skip notice in the player: segment type, time range, source, a skip button and the Enter keycap" width="640">

The original BilibiliSponsorBlock server stopped in December 2026. Since 2.9.0, segments come from five sources, each with its own switch and action:

| Source | Where it comes from | Default |
|---|---|---|
| Your marks | Press <kbd>;</kbd> at the start and end; stored on this device, exportable | Skip automatically |
| Community servers | Two community servers that are still running, or your own address | Per category |
| Uploader's chapters | A chapter titled like an ad, intro or outro | Per category |
| Danmaku pointers | Several viewers posting "空降 2:30" | A "jump to 2:30" notice |
| AI | When nothing else finds an ad, the model you configured reads the subtitles | Off |

<img src="docs/media/slate-set-sponsor.webp" alt="The segment-skipping section of the settings page: sources, each with a switch and an action" width="100%">

A community query sends only the first 4 characters of the BV number's hash and no cookies. Your marks are not uploaded unless you turn on "同时提交到社区".

<a id="ai"></a>

## AI assistant

Off by default. Choose a model provider in settings and enter your own API key, and the video page gets an AI assistant. One click starts it; there is nothing to choose first:

- **Brief**: a verdict card says whether it is worth watching, what it covers, information density, whether the title is true, and who it suits. Below it, a timeline marks the parts worth watching and danmaku peaks; click to jump. The danmaku heat reads only Bilibili's public danmaku and costs no tokens.
- **Outline**: by chapter; click to jump, with the current chapter highlighted during playback.
- **Mind map**: the video as a mind map, with collapsible branches, a larger view, and PNG / SVG download.
- **Self-test**: questions from the content; hint first, then the answer with a timestamp to replay; at the end, the ones you missed.
- **Comments**: reads the top comments and says how people see it, what they argue about, and whether anyone corrects it.
- **Follow-up**: one-click common questions (the three most useful points, plain-language retelling, resources mentioned, what might be wrong, steps to follow, key points in English), or write your own. Times in answers are clickable.
- **Transcript**: full-text search, click a line to jump, copy.

At the top right of the panel you can change the model, the thinking depth, the level of detail and how much transcript is sent. Results export as a web note (with the mind map) or Markdown. The assistant says whether a result rests on the original subtitles, a transcription, the video description or web sources.

<img src="docs/media/slate-set-ai.webp" alt="The AI settings page: status of chat model, speech recognition and web check, provider choice and API key" width="100%">

**Videos without subtitles.** Set a speech-recognition service (DeepSeek, Groq, OpenAI, SiliconFlow, Gemini, or a local Whisper server) and the extension downloads the lowest-bitrate audio track, transcribes it in segments and builds subtitles. DeepSeek transcription can reuse the chat key; subtitle times are estimated from the segments.

**A different taste.** Say what you want in the field on the home page, for example "来点悬疑破案" or "10 分钟内的城市探店". Open "筛选" to set duration, date, order and title exclusions. "搜索详情" lists the search terms actually used, so you can check them on Bilibili. The current recommendations stay until the new topic is ready, and recent topics and filters are kept locally to reuse or clear. A topic card's "找相似视频" drafts the next search for you. "回到推荐" restores Bilibili's own recommendations.

**Web check.** Turn on "允许模型联网搜索" in the AI settings to use DeepSeek's official `deepseek-flash` or Claude's official endpoint for briefs and follow-ups. Answers show the web sources the provider returned.

Presets are included for DeepSeek, OpenAI, Claude, Gemini, Tongyi Qianwen, Zhipu GLM, Kimi, Volcano Ark, SiliconFlow, OpenRouter and local Ollama, and any OpenAI-compatible address works. The key stays in your browser, requests go straight to the endpoint you entered, and the extension has no relay server.

<a id="play"></a>

## Playback

**Faster loading** inherits the download kernel of [Bilibili-thread-ripper](https://github.com/MrTangLuyao/Bilibili-thread-ripper): parallel range requests across several CDN nodes, with buffer and thread count adjusted to duration, bitrate, speed and stalls. Quality switches replace only the video track, so audio and position are not interrupted. If no data arrives within 20 seconds of taking over, or errors repeat, the video goes back to Bilibili's own player. Anime and films have their own switch, and DRM or preview content also goes back.

**Glass control bar.** The player's control bar floats over the picture. In fullscreen and web fullscreen it keeps Bilibili's own look.

**Small extras** are under 播放 in settings and change nothing about Bilibili by default:

| Feature | Notes |
|---|---|
| Autoplay | Follow Bilibili / collections only / stop at the end |
| Remember speed | Keep the last speed across videos and sessions |
| Speed hotkeys | <kbd>Shift</kbd>+<kbd>></kbd> faster, <kbd>Shift</kbd>+<kbd><</kbd> slower |
| Default player size | Wide or web fullscreen |
| Study / cooking modes | The home page becomes a search entry for courses or recipes and related videos fold away; study mode can set a default speed |
| Comment IP region | Shows Bilibili's public region next to the comment time |

### The Slate switches

All in the "场记界面" group under "外观与快捷键" in settings:

| Switch | What it controls |
|---|---|
| 场记界面 | The master switch; off is Bilibili's own look |
| 每批放大一个 | The 2×2 first card of each batch |
| 在当前标签页打开视频 | Videos open in the same tab and the cover flies into the player |
| 转场和入场动画 | Never plays when the system asks for reduced motion |
| 玻璃控制条 | The player control bar floats over the picture |
| 命令面板 | <kbd>/</kbd> or <kbd>Ctrl</kbd>/<kbd>⌘</kbd>+<kbd>K</kbd> |

"视频放一侧，另一侧放工具和推荐" is under 播放, and light/dark is on the same page.

<img src="docs/media/slate-options.webp" alt="The 外观与快捷键 settings page: the six Slate switches and the light/dark choice" width="100%">

<a id="brake"></a>

## Watch limits

The rules borrow from Claude Code's usage windows:

| Limit | How it counts | Default |
|---|---|---|
| 5-hour window | From the second you start watching; resets after 5 hours | 90 minutes |
| Weekly cap | From your first watch of the week; resets after 7 days | 10 hours |
| Videos per window | 10 seconds of playback counts as one | Unlimited |
| Pomodoro | Watch N minutes, rest M minutes | 25 + 5 |

Only real playback in the main player counts, across all tabs. When the limit is reached the video pauses, and the notice says how much you used and when it resets; you can also save the current video to Watch Later. Off by default. The ring that shows your limit is at the right end of the capsule.

<img src="docs/media/slate-limit.webp" alt="The limit-reached notice: leave Bilibili, save to Watch Later, watch 5 more minutes; light and dark" width="720">

**The self-discipline lock** guards against yourself. Once locked, tightening applies at once; loosening (raising a limit, turning one off, unlocking) waits out a cooldown or needs the password. Only a salted PBKDF2 hash of the password is stored, so a friend can set one you don't know. If you forget it, you wait out the cooldown.

<img src="docs/media/slate-set-lock.webp" alt="The self-discipline lock section of the settings page: cooldown, password, start button" width="100%">

**The weekly report** shows how long you watched this week, how much each day, which hours, your top five uploaders, and a comparison with last week. It can make a portrait share card, with uploader names hidden by default. It records even with limits off, stays on your device and is kept for 10 weeks.

<img src="docs/media/slate-report.webp" alt="The weekly report: total time this week, a daily bar chart, top uploaders, hours of the day; sample data" width="720">

<a id="install"></a>

## Install

<!-- Uncomment and fill in once the store listings are live
[Chrome Web Store](https://chromewebstore.google.com/detail/…) · [Edge Add-ons](https://microsoftedge.microsoft.com/addons/detail/…)
-->

Store listings are under review. Until then, a manual install takes a minute:

1. Download `BiliThrottle-3.0.0.zip` from [Releases](https://github.com/ooooooomygosh/Better-Bilibili/releases/latest) and unzip it.
2. Open `chrome://extensions/` (`edge://extensions/` on Edge) and turn on Developer mode at the top right.
3. Click "Load unpacked" and pick the unzipped folder.

A guide page opens after installation. To upgrade from 2.x, copy the new files over the old folder and press "Reload" on the extensions page; settings and records are kept. Manually installed copies show a notice in the pop-up when a new version is out.

| Browser | Support |
|---|---|
| Chrome, Edge 114 and later | Supported |
| Brave, Vivaldi, Arc and other Chromium browsers | Should work, not tested one by one |
| Firefox, Safari | Not supported |

## FAQ

<details><summary><b>I prefer Bilibili's own look</b></summary>

Turn off "场记界面" under "外观与快捷键" in settings, or choose "用回原版" in the command palette. The pink floating button and the video workspace come back. The video-page layout has its own switch: "视频放一侧，另一侧放工具和推荐" under 播放.
</details>

<details><summary><b>Video is black, or keeps loading</b></summary>

Quick panel → 加速 → turn off video acceleration and refresh, or switch the playback kernel to compatibility mode in settings.
</details>

<details><summary><b>The home page reloaded when I came back</b></summary>

Under memory pressure the browser drops cached pages. The extension then paints the last recommendations on the first frame and restores your position, and the transition waits for them, so it looks like a cache hit with one extra background request.
</details>

<details><summary><b>Segment skipping skipped nothing</b></summary>

Not every video has been marked. Check the source switches under 空降助手 in settings; press <kbd>;</kbd> to mark a segment yourself, which takes effect at once.
</details>

<details><summary><b>Does the AI assistant cost money?</b></summary>

The extension is free; the model provider you choose bills you. A 20-minute video is roughly a few thousand to 20,000 tokens, and results are cached locally, so reopening a video costs nothing more. Changing the home topic is about a thousand or two. Speech recognition is billed by audio length; SiliconFlow's SenseVoice is free. Local Ollama costs nothing.
</details>

<details><summary><b>The endless feed says it was rate-limited</b></summary>

Press "切到『稳』再试" in the notice, or press "重试" after a few minutes. The extension stops by itself when rate-limited.
</details>

<details><summary><b>The lock is on and I want to loosen a limit</b></summary>

Loosening is queued and takes effect after the cooldown; with a password set, entering it applies it at once. If you forget the password, wait out the cooldown or reinstall, which clears settings and usage records.
</details>

<details><summary><b>Does it work with AdGuard / uBlock Origin?</b></summary>

Yes. Cleanup only hides with styles and blocks no requests. When Bilibili notices hidden ads it shows an "ad blocker detected" bar and "blocked by an extension" placeholder cards; the extension hides those by default, and you can turn the matching switch off under cleanup if you would rather see them.
</details>

<details><summary><b>Does it work with Bilibili-thread-ripper?</b></summary>

No. Two player takeovers conflict; use one.
</details>

## Privacy

- The only permission required at install is `storage`, and the extension runs only on bilibili.com. There is no analytics and no server.
- Usage, reports, feed history, your segment marks and AI results stay on your device. Block lists and switches live in the browser's sync storage.
- Only these contact hosts other than Bilibili, and each can be turned off: the community segment servers, the AI and speech-recognition endpoints you configure yourself, and the release check on GitHub in manually installed copies.
- Host access for the AI and speech-recognition endpoints is requested by the browser when you save the configuration.
- "在后台先打开视频页" requests video pages ahead of the click: the pages of the few cards in view are prefetched, and one page is prerendered when the pointer rests on a card or presses it. The requests go to bilibili.com only and are the same ones the click would send, just earlier. Watch limits and the weekly report count only real playback in the main player, so pages fetched in the background do not count. Nothing is prefetched when the system asks to save data. The switch is under 加载加速 in settings; with it off, a page is requested only when you open it.
- The clean share link is made in your browser, on the text about to enter the clipboard; nothing is sent anywhere.

Details are in the [privacy notes](extension/docs/PRIVACY.zh-CN.md) (Chinese).

## Development

```
extension/          the extension itself, loadable as unpacked
  src/              content scripts and background
  ui/               pop-up, settings, welcome page, weekly report, AI settings
  tests/            Node unit tests and Chromium regression tests
docs/store/         store listing material
scripts/build.sh    packages into dist/
```

```bash
npm ci && npm run lint                       # catch undefined names
node --test extension/tests/*.test.cjs       # unit tests
python3 scripts/browser-tests.py             # browser regression (needs Playwright)
./scripts/build.sh                           # package
```

When the version in `extension/manifest.json` changes and is pushed to main, GitHub Actions packages and publishes a Release.

## Credits and license

- [MrTangLuyao/Bilibili-thread-ripper](https://github.com/MrTangLuyao/Bilibili-thread-ripper): the faster-loading kernel comes from this project, and this extension is its unofficial MV3 derivative.
- [hanydd/BilibiliSponsorBlock](https://github.com/hanydd/BilibiliSponsorBlock) and [ajayyy/SponsorBlock](https://github.com/ajayyy/SponsorBlock): the skip logic and categories of segment skipping are ported from them. Thanks to hanydd and everyone who has marked a segment.

GPL-3.0-or-later since 2.5.0; 2.4.0 and earlier are MIT. The licence is in [LICENSE](LICENSE); third-party copyrights are in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

Not affiliated with Bilibili, Anthropic or OpenAI.
