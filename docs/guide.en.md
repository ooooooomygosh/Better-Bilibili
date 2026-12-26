<sub><a href="../README.en.md">← BiliThrottle</a></sub>

# Feature guide

The README shows what each part looks like. This page has every setting and mode in detail. Version 4.2.0.

[Cinema](#design)　·　[Home](#journey)　·　[Filters](#clean)　·　[Segment skipping](#sponsor)　·　[AI](#ai)　·　[Player](#play)　·　[Saving and GIFs](#save)　·　[Watch records](#records)　·　[Watch limits](#brake)　·　[Other sites](#other)　·　[Tab memory saver](#tabs)

<a id="design"></a>

## One cinema, two ways in

Leave a playing video alone for about **three seconds**. The toolbar and recommendations recede as the picture expands. Move the pointer to bring them back. To keep the picture large while using the controls, click **Widescreen**. Press <kbd>Esc</kbd> to leave.

| Original widescreen | Cinema · Auto |
| :---: | :---: |
| ![Black bars on either side of the original player](media/wide.webp) | ![The same frame fitted to the window](media/cinema.webp) |

Cinema fits the entire frame to the window and fills the remaining space with ambient colour. It preserves the aspect ratio of portrait videos and wide films. Black bars encoded into the video stay intact.

- **Size**　Press <kbd>⌘ K</kbd> or <kbd>Ctrl K</kbd> and search for 影院大小. Choose Auto, 90% or 80%. Search for 自动沉浸 to turn off automatic entry.
- **Light**　The default uses the cover without reading video frames. For light that follows the scene, choose 播放 → 取色方式 → 画面 in the quick panel. The extension falls back to the cover above the pixel count of 1080p or when playback struggles.
- **Danmaku**　The input bar sits below the picture with room to breathe. Automatic cinema waits while you compose a comment.

<a id="journey"></a>

## Start on the home page

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="media/home-dark.webp">
  <img src="media/home-light.webp" width="100%" alt="The BiliThrottle home page: a floating capsule toolbar, and the most-watched video of the batch enlarged in the first cell">
</picture>

Choose manual refresh or continuous scrolling. Hovering over a cover prepares the video page. In the same tab, opening a video expands its cover and returning restores the previous position.

The extension skips this transition when Reduce Motion is enabled.

### Keyboard and assistant

Press <kbd>/</kbd>, <kbd>⌘ K</kbd> or <kbd>Ctrl K</kbd> to search videos and creators, change themes or enter cinema. With the [AI assistant](#ai), describe what you want to watch on the home page, read an outline beside the player, search subtitles and jump to a timestamp. AI is off by default and requires your own provider.

Search, categories, series, live streams, favourites and settings share the same design. Choose 用回原版 in the palette to restore the original site while keeping acceleration, filters, segment skipping and watch limits.

### Home page

**Cover size.** With a window at least 1180 pixels wide, use the menu next to 往下刷. At any width, press <kbd>Alt</kbd> + <kbd>T</kbd> and open 首页 → 封面大小. With 场记 enabled, small, standard and large covers fit six, five and four columns at a window width of 1680 pixels. The small size supports up to eight columns on wider screens. Turn off 放大热门封面 for a uniform first screen.

**Continuous scrolling.** Choose 往下刷. A complete row can appear before other requests finish. No batch labels or separators. AI results keep their topic headings. Adjust 预加载目标 to change how much to fetch ahead.

**Recent duplicates.** The first screen, the continuous feed and AI topics share a list of recent recommendations to avoid showing the same videos again.

**A different taste.** With AI on, the field next to the heading on the home page starts an AI video search, and the results arrive as a new batch below. See [AI assistant](#ai).

On your first visit to the home page you pick a way of browsing. You can change it any time.

| | 换一批 (Refresh) | 往下刷 (Endless) |
|---|---|---|
| For | Picking screen by screen | Scrolling on and on |
| How | "上一批 · 下一批 · 换一批" above the recommendations | Just scroll |
| Going back | Press 上一批 to revisit recent pages | Scroll up to revisit recent cards |

The feed supports hover previews, Watch Later and “Not interested”. Distant cards collapse into measured spaces and return as you scroll back. Up to 40 recent groups are retained. The feed pauses and shows a message if the site throttles requests.

With "在当前标签页打开视频" off, videos from the home page open in a new tab again. <kbd>Ctrl</kbd>/<kbd>⌘</kbd>-click always opens a new tab.

### Video page

**New layout.** Bilibili sizes the player from the window height, so on a wide screen both sides are left empty. Slate puts the video on one side at the largest size the height allows, fully above the fold. The other side is one column with the outline, episodes, up-next and the danmaku list. The column scrolls on its own and stays put while you scroll comments. The title is one line by default. In a 2000×980 window the player goes from 1176 px to 1394 px wide. In a narrow window, or in Bilibili's wide and web-fullscreen modes, the layout steps aside for Bilibili's own.

**The outline (脉络).** At the top of the column, the danmaku-heat curve is replaced by the outline: the uploader's chapters if there are any, otherwise an AI outline that has already been generated, otherwise an "用 AI 梳理" button that asks only when you press it. With none of these the block is absent. When you resume, it stops at the part you are in; click a part to jump there.

Episodes, collections and up-next switch in one tab strip.

**Adjust the layout.** A small card explains it the first time you open a video page. Press the layout icon at the right end of the column's tab strip to start:

- every block is labelled; click the eye to hide it, drag to reorder, drag the divider to change the width;
- the video can sit left or right, and the title can be full, compact or hidden;
- hidden blocks are listed in the bottom bar, one click brings them back;
- <kbd>Esc</kbd> or "完成" leaves. "恢复默认" and "用回原版" both undo.

The command palette and the quick panel's 播放 tab have an entry too.


<a id="clean"></a>

## Block and clean

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="media/set-block-dark.webp">
  <img src="media/set-block-light.webp" width="100%" alt="The block section of the settings page">
</picture>

**Block lists** apply in both home modes. Each refresh filters, then removes repeats, then fills to the column count, so a blocked video leaves no gap.

Uploader rules apply as cards appear. Tag and category results are grouped so slow replies do not hold up the page. Filtering the current batch no longer triggers cross-batch deduplication.

| Block by | Notes |
|---|---|
| Title keyword | Case- and width-insensitive; write `/抽奖\|开箱/` for a regex |
| Uploader | Card ⋮ → 屏蔽 UP 主. Uses the uploader ID when available |
| Bilibili tag | Card ⋮ → 按标签屏蔽 |
| Video category | Card ⋮ → 按分区屏蔽. Choose a subcategory or its parent. When names are empty, the extension reads Bilibili’s category IDs using a local lookup table. |
| Duration, play count, age | For example only 1 minute and up, 10k plays and up, the last 30 days |
| Portrait videos | One switch |
| Allow list | These uploaders and keywords are exempt from every rule |

Open the **⋮** menu on a card and choose 重新读取 to retry a lookup. Add or remove recent rules in the quick panel under 首页 → 屏蔽列表. In settings under 屏蔽, you can search, page through and export the complete lists.

Each list can hold 5,000 rules, including up to 500 regular expressions. Up to 500 entries per list sync, subject to byte limits. Additional rules stay on this computer. Export JSON before moving to another device. If every recommendation is filtered, the extension pauses requests and resumes when you relax the rules.

**When signed in**, choosing “Not interested” or manually blocking an uploader, tag or category from a card submits one “Not interested” request for that video. The notice shows whether Bilibili confirmed it. Undo removes the newly added rule and attempts to cancel confirmed feedback. Automatic filtering, list edits and imports send no feedback.

**Cleanup** is CSS applied before the page renders, so nothing flashes and then disappears.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="media/set-clean-dark.webp">
  <img src="media/set-clean-light.webp" width="100%" alt="The cleanup section of the settings page: video page, search and feed, one switch each">
</picture>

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

<p align="center">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="media/skip-dark.webp">
  <img src="media/skip-light.webp" width="56%" alt="The skip notice in the player: segment type, time range, source and an undo button">
</picture>
</p>

The original BilibiliSponsorBlock server stopped in December 2026. Since 2.9.0, segments come from five sources, each with its own switch and action:

| Source | Where it comes from | Default |
|---|---|---|
| Your marks | Press <kbd>;</kbd> at the start and end; stored on this device, exportable | Skip automatically |
| Community servers | Two community servers that are still running, or your own address | Per category |
| Uploader's chapters | A chapter titled like an ad, intro or outro | Per category |
| Danmaku pointers | Several viewers posting "空降 2:30" | A "jump to 2:30" notice |
| AI | When nothing else finds an ad, the model you configured reads the subtitles | Off |

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="media/set-sponsor-dark.webp">
  <img src="media/set-sponsor-light.webp" width="100%" alt="The segment-skipping section of the settings page: sources, each with a switch and an action">
</picture>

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

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="media/set-ai-dark.webp">
  <img src="media/set-ai-light.webp" width="100%" alt="The AI settings page: status of chat model, speech recognition and web check, provider choice and API key">
</picture>

**Videos without subtitles.** Set a speech-recognition service (DeepSeek, Groq, OpenAI, SiliconFlow, Gemini, or a local Whisper server) and the extension downloads the lowest-bitrate audio track, transcribes it in segments and builds subtitles. DeepSeek transcription can reuse the chat key; subtitle times are estimated from the segments.

**A different taste.** Say what you want in the field on the home page, for example "来点悬疑破案" or "10 分钟内的城市探店". Open "筛选" to set duration, date, order and title exclusions. "搜索详情" lists the search terms actually used, so you can check them on Bilibili. The current recommendations stay until the new topic is ready, and recent topics and filters are kept locally to reuse or clear. A topic card's "找相似视频" drafts the next search for you. "回到推荐" restores Bilibili's own recommendations.

**Web check.** Turn on "允许对话模型搜索网页" in the AI settings. DeepSeek's official `deepseek-flash` and Claude's official endpoint search by themselves, for briefs and follow-ups. With any other model, follow-ups use [Keenable](https://keenable.ai): the model writes the search words, the extension fetches the pages, and the answer cites them by number. Only the search words go to Keenable. A key is optional; without one the public allowance is used.

Presets are included for DeepSeek, OpenAI, Claude, Gemini, Tongyi Qianwen, Zhipu GLM, Kimi, Volcano Ark, SiliconFlow, OpenRouter and local Ollama, and any OpenAI-compatible address works. The key stays in your browser, requests go straight to the endpoint you entered, and the extension has no relay server.

<a id="play"></a>

## Playback

**Faster loading** inherits the download kernel of [Bilibili-thread-ripper](https://github.com/MrTangLuyao/Bilibili-thread-ripper): parallel range requests across several CDN nodes, with buffer and thread count adjusted to duration, bitrate, speed and stalls. Quality switches replace only the video track, so audio and position are not interrupted. If no data arrives within 20 seconds of taking over, or errors repeat, the video goes back to Bilibili's own player. Anime and films have their own switch, and DRM or preview content also goes back.

**Glass control bar.** The player's control bar floats over the picture. In fullscreen and web fullscreen it keeps Bilibili's own look.

**Viewing tools.** A clapperboard sits left of the picture-in-picture button in the control bar. It opens a small menu that also works in web fullscreen and fullscreen:

- **Grab a frame**: the current picture at the video's own resolution, copied or saved as PNG.
- **Record a GIF**, **Save**: see [Saving and GIFs](#save).
- **Subtitle stitch**: the first frame whole, then only the subtitle band of each frame you add, stacked into one tall image; band height and position are adjustable, and Bilibili's CC line is drawn in.
- **Mark this moment**: a note and a tick on the progress bar; click it to jump back. Each part and each episode keeps its own marks.
- **A-B loop**: two clicks set the ends; the loop is checked every frame.
- **Danmaku mini window**: the video keeps playing in an always-on-top window with the danmaku still flying; close it and the video returns. Needs Chrome / Edge 116 or later.
- **Zoom**: pinch, or hold <kbd>Ctrl</kbd> and scroll, to zoom into any spot; drag to pan, double-click to reset.
- **Cover** and **ambient light** (off / cover / picture); bangumi pages add **cinema mode**.

**Island HUD.** Volume, speed and seeks show in a small glass capsule above the picture, then fade. Bilibili's own volume and speed hints no longer appear beside it.

**Hold → to fast-forward.** 3× by default; release to go back to the old speed. While holding, ↑ ↓ step through 1.5, 2, 2.5, 3 and 4×, and the small bars in the capsule show which step you are on. The starting speed is in Settings under 播放, where it can also follow Bilibili.

**Speed menu.** Bilibili stops at 2×; here it also has 2.5, 3 and 4×.

**Watched progress and Continue.** Covers on the homepage, search, 热门, 排行, zones, the video page's side column and uploader spaces carry a thin line at the bottom showing how far you got; the homepage's 推荐 row ends with the latest video you left part-way, one click to carry on. The progress comes from your own watch history and is cached on this machine only.

**Small extras** are under 播放 in settings and change nothing about Bilibili by default:

| Feature | Notes |
|---|---|
| Autoplay | Follow Bilibili / collections only / stop at the end |
| Remember speed | Keep the last speed across videos and sessions |
| Held → speed | The speed while <kbd>→</kbd> is held, 3× by default |
| Speed hotkeys | <kbd>Shift</kbd>+<kbd>></kbd> faster, <kbd>Shift</kbd>+<kbd><</kbd> slower |
| Default player size | Wide or web fullscreen |
| Study / cooking modes | The home page becomes a search entry for courses or recipes and related videos fold away; study mode can set a default speed |
| Comment IP region | Shows Bilibili's public region next to the comment time |

### The Slate switches

All in the "场记界面" group under "外观与快捷键" in settings:

| Switch | What it controls |
|---|---|
| 场记界面 | The master switch; off is Bilibili's own look |
| 放大热门封面 | Enlarge a popular cover on the first screen |
| 在当前标签页打开视频 | Videos open in the same tab and the cover flies into the player |
| 转场和入场动画 | Never plays when the system asks for reduced motion |
| 玻璃控制条 | The player control bar floats over the picture |
| 命令面板 | <kbd>/</kbd> or <kbd>Ctrl</kbd>/<kbd>⌘</kbd>+<kbd>K</kbd>; also jumps to a time (`12:30`, `+30s`), opens a zone, previews colours and starts a focus timer |
| 观影工具 | The clapperboard in the control bar: frame grab, subtitle stitch, moments, A-B loop, danmaku mini window, zoom, cover |
| 看过的进度 | The progress line on covers and the homepage's 继续看 |
| 灵动控制岛 | The glass capsule for volume, speed and seeks |
| 卡片 3D 微倾 | Video cards tilt slightly toward the pointer |

"视频放一侧，另一侧放工具和推荐" is under 播放, and light/dark is on the same page.

<a id="save"></a>

## Saving and GIFs

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="media/set-save-dark.webp">
  <img src="media/set-save-light.webp" width="100%" alt="The saving section of the settings page: where to find it, codec, folder and whether to ask each time">
</picture>

**Bilibili video pages.** The save panel opens from the player tools in the control bar, the command palette, the extension icon and the context menu.

| What | Notes |
|---|---|
| Video | MP4 in the qualities your account can normally play, picture and sound joined as they are. Cover, title and original link are written into the file |
| One stretch | Drag two handles, or type the start and end |
| Audio | M4A with its cover |
| Several parts | This part, or all of them |
| Other | [Video note](#read), original cover, subtitles as SRT, danmaku as ASS or XML |

**Record a GIF.** Choose the start and end, the width (320 / 480 / 640) and the smoothness, and add a line of text over the bottom of the picture. The player loops the stretch while you decide, and the button shows roughly how big the file will be. Bangumi and films work too.

**X.** Turn it on once in settings, the welcome page or the extension icon, then refresh X. Every post with media gets a save button. GIFs are saved as `.gif` or as X's own MP4; videos in the quality you pick, as audio only or as a GIF; pictures at original size. It uses data the page has already received and sends no requests of its own to find them.

**Other sites.** Open the extension icon on the site and choose 保存视频 or 录 GIF. Direct, HLS and DASH videos are supported. Right-click a picture to save it as PNG or JPG.

DRM-protected content and YouTube are not supported. Files go to your downloads folder; settings can put them in a 哔哩节流阀 folder or ask every time.

<a id="read"></a>

## Reader and saved articles

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="media/read-dark.webp">
  <img src="media/read-light.webp" width="100%" alt="A chapter of a novel in the reader, with size, typeface, spacing, width and paper open at the top right">
</picture>

Press <kbd>Alt</kbd> + <kbd>R</kbd> on the page, or choose 阅读模式 (Reader) from the toolbar icon or the context menu. The site does not have to be switched on first, and <kbd>Esc</kbd> goes back to the page. The key can be changed in the browser's extension shortcuts.

| Where | How it reads |
|---|---|
| Qidian and other novel sites | Chapter after chapter on the same sheet, with the contents at the top and the next chapter's name at the end |
| Zhihu questions | Answers as one list that goes on loading near the end; the marks at the right jump to any answer |
| Zhihu and Bilibili articles | Text, pictures, formulas, tables and code |
| X threads | One author's run of posts joined into one text |
| Any other page | The main text is found on your computer. When there is none, it says so and leaves the page alone |

| Key | What it does |
|---|---|
| <kbd>←</kbd> <kbd>→</kbd> | Previous or next chapter, or answer |
| <kbd>Space</kbd> | Down. At the end of a chapter, once more opens the next |
| <kbd>+</kbd> <kbd>-</kbd> | Type size |
| <kbd>Esc</kbd> | Back to the page |

**Floating shortcut.** A book button appears on Bilibili articles and supported articles on enabled sites. On another site, press Alt+R once, select 在此站显示阅读按钮 under AA and grant access. You can leave automatic opening off.

**Continuous chapters.** At the end of a novel chapter, the reader loads the next one from a same-origin link. The last five chapters remain available for scrolling back. For login, protected content, dynamic rendering or a failed request, use the original link. Turn 自动续章 off under AA to use manual navigation.

**Translation.** Click 译 to keep the source and translate into Simplified Chinese. Local translation depends on browser support and may require a language pack. For inline Microsoft translation, enter your Azure Translator key and region under 阅读与翻译, then grant access. Only the paragraphs sent for translation go to Microsoft. Usage is billed to your Azure account. The key lasts for the browser session unless you choose to save it on this device. The Google option opens a new tab and shares the article URL, including any query parameters. Use it for public links. Click 停 to remove inline translations.

**Layout.** AA includes size, three typefaces, spacing and five paper colours. Set width between 20% and 100% in 1% steps or click a preset to restore a fixed width. When following the system theme, day and night each keep a paper colour.

**Your place.** Kept on this computer for the last 400 texts. Nothing is kept in incognito windows.

**Open by itself.** Switch it on under AA, or in the toolbar popup. The browser asks once for access to that site. Only pages with a text open; front pages and lists stay as they are.

**Paid and protected chapters.** A chapter you have not bought ends at the preview, with a link to unlock it on the site. Text protected by the site's own font can be read, not copied or saved.

**Save an article.** 存文章 in the toolbar popup, or ··· in the reader. Title, author, date, address and text become one Markdown file; with pictures it is a folder that holds them. 复制正文 puts the same text on the clipboard, ready for an AI.

**Video notes.** First under 其他 in the save panel of a Bilibili video. Description, chapters and subtitles, with every time linked to that second of the video.

<a id="records"></a>

## Watch records

<p align="center">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="media/report-dark.webp">
  <img src="media/report-light.webp" width="88%" alt="Watch records: a year of squares, then each month of this year, the most-watched uploaders and the hours of the day; sample data">
</picture>
</p>

At the top is a whole year, one square a day, darker for longer. Click a square for that day; change the year at the top right.

Below, view by day, week, month or year: total time, number of videos, daily average and longest day, with the previous period in grey beside each bar. The arrows page back. Then come the most-watched uploaders, the hours of the day, and every day's numbers, which export as CSV.

- **Fill in earlier days**　Reads your Bilibili history once and estimates how long you watched before the extension was installed. How far back it goes depends on how much history Bilibili still has. Estimated days are marked and can be removed at any time.
- **Share picture**　A portrait card of the period on screen, with uploader names hidden by default.
- **Weekly note**　The first time you open Bilibili each week, it says how long you watched last week. It can be turned off.

Only real playback in the main player counts; hover previews on the home page do not. Records are kept with watch limits off too, stay on your device, and are kept for five years.

<a id="other"></a>

## Other sites

On any site, open the extension icon and turn on 在这个网站启用 (enable on this site). The browser asks once for access to that site; reload the page after you agree. Each part has its own switch:

- **视频加速** (faster video): read-ahead and parallel ranges.
- **播放器增强** (the player): gestures, speed, super-resolution, subtitles, multi-view and frame strip.
- **深色模式** (dark mode): off, on, or following the system.
- **允许选中和复制** (selection and copying) and **跳过中转、去掉跟踪参数** (direct links).

In settings under 其他网站, search enabled sites by domain, change feature switches and remove access. 看视频 enables video tools and disables automatic reading. 读文章 enables the reader and its shortcut and turns off video tools. Both presets preserve dark mode, copy and link preferences. Refresh open tabs after changing the player or acceleration.

Pages with many videos keep at most eight sets of player controls, prioritizing visible players. Closing a contact sheet releases frame buffers and restores playback.

**Read-ahead.** A web player usually buffers about 30 seconds ahead. BiliThrottle reads the m3u8 or mpd it loads and fetches the next ~90 seconds of segments over several connections. For a player that reads one file by byte range, it reads ahead along the file. The player is served from memory when it asks, and a request that is still in flight is joined, not repeated. When it recognises hls.js, dash.js, shaka or video.js, it raises their buffer goal to about 90 seconds as well, unless the site set a higher one. A single connection that is already fast enough is not split. The segment cache is capped according to device memory at 256 MB at most, evicting what has gone unused longest, and everything is released once the tab has been hidden with the video paused for two minutes. Live streams are read ahead too, following the live window.

**The player.** It takes over the main video on the page with BiliThrottle's control bar:

| Action | Effect |
|---|---|
| Drag sideways | Seek, with a time preview |
| Drag up or down on the left half | Brightness |
| Drag up or down on the right half | Volume |
| Hold the picture | Temporary 2×, 3× or 4× until you let go |
| <kbd>[</kbd> <kbd>]</kbd>, <kbd>Shift</kbd> with <kbd>[</kbd> <kbd>]</kbd>, <kbd>\</kbd> | Step, fine-tune, back to 1× |
| <kbd>←</kbd> <kbd>→</kbd>, <kbd>,</kbd> <kbd>.</kbd> | Jump 5 seconds, step one frame while paused |

Speeds run from 0.25× to 16×, remembered per site, with pitch kept; if the site resets the speed to 1×, it is set back. The bar also has screenshot, A-B loop, picture-in-picture and fullscreen. On sites with full controls of their own, such as YouTube, Vimeo, TED and archive.org, the player runs in lite mode: their controls and shortcuts stay, and a 节流阀 menu appears at the top right. On any site, 用网站的控件 hands control back to the site.

**Super-resolution.** Upscales and sharpens on your GPU with WebGL2. 通用 (general) is FSR 1, for live action; 动画 (animation) is Anime4K, with crisper lines. Four strengths, and a draggable split to compare with the original. 540p to 1440p costs 2–4 ms a frame. For a cross-origin video without CORS the browser refuses pixel access, so a light sharpen is used instead and the menu says why.

**AI subtitles.** The page's own subtitle tracks, and .srt or .vtt files loaded from the menu, get one readable style in small, medium or large, and can be translated into Chinese with the model set in the AI assistant. For a video with no subtitles, the sound is sent to the speech recognition you configured as it plays; a direct video link is transcribed a little ahead. Timing stays right through speed changes and pauses.

**Multi-view.** 多画面 in the bar arranges the videos on the page into one screen: 2×2, one large and three small, or 3×3. You hear the cell you click and the rest are muted; play and pause go together. <kbd>Esc</kbd> exits and puts the page back as it was. 多画面 under 其他网站 in settings opens a separate page where several video links or local files play side by side.

**Frame strip.** Takes 8, 16, 24 or 36 frames, evenly spaced or one per scene change, and lays them out as one sheet. Click a frame to jump there, or save or copy the sheet as an image.

**Dark mode.** The engine is Dark Reader. A site with its own dark theme uses that one; otherwise colours are changed rule by rule, and pictures, videos and covers are left alone. On pages with a lot of CSS the first paint comes a few tens to a few hundred milliseconds later. Other sites embedded in the page, such as ad frames, stay as they are.

**Selection and copying.** Brings back selecting, copying and the context menu where a page has disabled them.

**Direct links.** Outbound links on Zhihu, Juejin, SSPAI, CSDN and others go straight to their destination instead of a "you are leaving" page, and parameters used only for tracking, such as `utm_*`, are removed.

<a id="tabs"></a>

## Tab memory saver

Works across the whole browser. Turn it on from the extension icon or under 标签页省内存 in settings; it is off by default.

- Tabs untouched for longer than the set time (15, 30, 60 or 120 minutes, 30 by default) are put to sleep with the browser's own discard (`chrome.tabs.discard`). The tab stays where it is and reloads when you return.
- The tab you are on, pinned tabs and tabs playing sound are left alone. Sites can be added to a never-sleep list, and half-filled forms can be protected too.
- When free system memory drops below the set share (12% by default), the longest-idle tabs go first, and only tabs idle for at least 3 minutes.
- The extension icon has 现在让其他标签页休眠 (sleep other tabs now) and 这个网站永不休眠 (never sleep this site). Reading tab addresses (the `tabs` permission) is asked for only when you add an exception.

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

<p align="center">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="media/limit-dark.webp">
  <img src="media/limit-light.webp" width="52%" alt="The limit-reached notice: leave Bilibili, save to Watch Later, watch 5 more minutes">
</picture>
</p>

**The self-discipline lock** guards against yourself. Once locked, tightening applies at once; loosening (raising a limit, turning one off, unlocking) waits out a cooldown or needs the password. Only a salted PBKDF2 hash of the password is stored, so a friend can set one you don't know. If you forget it, you wait out the cooldown.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="media/set-lock-dark.webp">
  <img src="media/set-lock-light.webp" width="100%" alt="The self-discipline lock section of the settings page: cooldown, password, start button">
</picture>
