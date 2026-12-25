<div align="center">

<img src="docs/media/icon.png" width="84" alt="">

<h1>BiliThrottle</h1>

<p><b>Bilibili, redrawn: nicer to look at, quicker to use, easier to put down.</b></p>

<p>A new home page and player, faster start-up, one-click saving of videos and GIFs, and a year of what you watched.<br>Novels, Zhihu and articles open as a clean page to read.</p>

<p><a href="https://github.com/ooooooomygosh/Better-Bilibili/releases/download/v4.1.1/BiliThrottle-4.1.1.zip"><b>Download 4.1.1</b></a>　·　<a href="#install">Install</a>　·　<a href="docs/guide.en.md">Feature guide</a>　·　<a href="extension/CHANGELOG.md">Changelog</a>　·　<a href="README.md">简体中文</a></p>

<sub>Chrome / Edge 114+　·　Free and open source　·　No account, no analytics, no server</sub>

</div>

<br>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/media/motion-flight-dark.webp">
  <img src="docs/media/motion-flight-light.webp" width="100%" alt="Opening a video from the home page: the cover expands into the player on the video page">
</picture>

The interface is in Chinese, as Bilibili is. Chinese names below are the labels you will see.

<br>

<a id="new"></a>

## 4.1 · Open the book

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/media/read-dark.webp">
  <img src="docs/media/read-light.webp" width="100%" alt="A chapter of a novel in the reader, with size, typeface, spacing, width and paper open at the top right">
</picture>

Press <kbd>Alt</kbd> + <kbd>R</kbd> on a novel, a Zhihu question or any article, and the text is set on a clean sheet of paper. It keeps your place, and follows the system into the dark.

<table>
<tr>
<td width="50%" valign="top">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/media/motion-read-dark.webp">
  <img src="docs/media/motion-read-light.webp" width="100%" alt="A sheet of paper covers a busy page, then turns to the next chapter">
</picture>
<h3>Chapter after chapter, on one sheet</h3>
<p>Qidian novels turn with <kbd>←</kbd> <kbd>→</kbd>, or just keep pressing space. Next time you are back on the same line. Other novel sites work too.</p>
</td>
<td width="50%" valign="top">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/media/motion-answers-dark.webp">
  <img src="docs/media/motion-answers-light.webp" width="100%" alt="The answers to a Zhihu question scroll by as one list">
</picture>
<h3>Zhihu answers as one long read</h3>
<p>A question reads from top to bottom, and more answers join before you reach the end. Formulas, tables and code are all there.</p>
</td>
</tr>
<tr>
<td width="50%" valign="top">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/media/motion-md-dark.webp">
  <img src="docs/media/motion-md-light.webp" width="100%" alt="An article writes itself out as Markdown and is saved">
</picture>
<h3>Keep articles and threads</h3>
<p>Text, pictures, author and date saved as Markdown, X threads and Bilibili articles included. One click copies clean text for an AI.</p>
</td>
<td width="50%" valign="top">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/media/motion-note-dark.webp">
  <img src="docs/media/motion-note-light.webp" width="100%" alt="Times in a video note light up and the video follows">
</picture>
<h3>A video, as a note</h3>
<p>Chapters and subtitles saved as Markdown. Every time is a link back to that second of the video.</p>
</td>
</tr>
</table>

[Everything in 4.1.1 →](extension/CHANGELOG.md)

<br>

<a id="journey"></a>

## Home

Open a video and its cover expands into the player. Go back and you are where you were.

- **One big card per batch**　The video with the most plays or the busiest danmaku takes a 2×2 cell.
- **No repeats**　A video you have already been shown does not come back. Page through batches, or scroll on; the thirtieth batch is as light as the first.
- **Pick up where you left off**　A thin line under each cover marks where you stopped. The latest unfinished video waits beside the heading.
- **Out of sight**　Filter by keyword, uploader, tag, category, length or plays, and the grid closes the gaps. Ads, trending searches, red dots and pop-ups are hidden before the page is drawn.

Search, Popular, categories, the feed, favourites, bangumi, live and channel pages share the same look. For Bilibili's own, choose 用回原版 in the command palette.

<br>

<a id="design"></a>

## Player

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/media/watch-dark.webp">
  <img src="docs/media/watch-light.webp" width="100%" alt="The video page: the picture at its largest on the left, page colour taken from the cover, and the GIF panel open at the top right">
</picture>

The picture is as large as the window height allows, with episodes, the outline and what comes next on the other side. The page takes its colour from the cover. After three still seconds the toolbar and sidebar step back and only the picture is left; move the pointer and they return. Every block in the sidebar can be hidden, dragged and resized.

<table>
<tr>
<td width="50%" valign="top">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/media/tools-dark.webp">
  <img src="docs/media/tools-light.webp" width="100%" alt="The player tools menu: capture a frame, record a GIF, save, caption collage, mark this moment, A-B loop, danmaku window, zoom, cover, ambient light">
</picture>
</td>
<td width="50%" valign="top">
<a id="tools"></a>
<h3>Player tools</h3>
<p>Behind the clapperboard in the control bar, in full screen too.</p>
<p><b>Record a GIF</b>　Choose start, end, width and smoothness, and add a line of text. Bangumi and films work as well.</p>
<p><b>Caption collage</b>　The first frame whole, then only the caption strip of each one after it, in one tall picture.</p>
<p><b>Mark this moment</b>　Leave a note and a tick on the progress bar, and click it to come back.</p>
<p><b>A-B loop</b>　Two clicks set the ends. Good for transcribing music, dance practice and learning lines.</p>
<p><b>Danmaku window</b>　The video moves into an always-on-top window, comments still flying.</p>
<p><b>Zoom</b>　Pinch to enlarge any part of the picture.</p>
</td>
</tr>
</table>

<a id="sponsor"></a>

### Segment skipping

Sponsor reads, intros, outros and like-and-subscribe reminders, 12 kinds in all, are skipped when they come up. 撤销 takes you back to the start of the segment. Segments come from the community, the uploader's chapters, timestamps viewers post in danmaku, and the ones you mark with <kbd>;</kbd>.

<p align="center">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/media/skip-dark.webp">
  <img src="docs/media/skip-light.webp" width="56%" alt="A notice at the bottom right of the player: sponsor segment 3:20 to 4:22 skipped, with an undo button">
</picture>
</p>

<br>

<a id="save"></a>

## Saving

<table>
<tr>
<td width="50%" valign="top">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/media/motion-save-dark.webp">
  <img src="docs/media/motion-save-light.webp" width="100%" alt="Saving the GIF of a post on X with the button under it">
</picture>
<h3>GIFs from X, in one click</h3>
<p>Every post gets a save button. GIFs are saved as real <code>.gif</code> files, videos in the quality you pick, pictures at original size, and a post with several is saved in one go.</p>
</td>
<td width="50%" valign="top">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/media/motion-clip-dark.webp">
  <img src="docs/media/motion-clip-light.webp" width="100%" alt="Two handles in the save panel keep only the middle of a video">
</picture>
<h3>The whole video, or just that part</h3>
<p>Bilibili videos become MP4, audio becomes M4A with its cover. Drag two handles to keep one stretch. Picture and sound are joined as they are, with no re-encoding.</p>
</td>
</tr>
</table>

<br>

<a id="records"></a>

## Watch records

<p align="center">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/media/report-dark.webp">
  <img src="docs/media/report-light.webp" width="88%" alt="Watch records: a year of squares, then each month of this year, the most-watched uploaders and the hours of the day">
</picture>
</p>

How long each day, at what hours, and which uploaders most, compared with last week, last month or last year. Import your Bilibili history to fill in the days before you installed the extension. There is a picture to share, with uploader names hidden unless you show them. The records stay on your computer.

<a id="brake"></a>

### Watch limits

<table>
<tr>
<td width="50%" valign="top">
<h3>Enough is enough</h3>
<p>Set a five-hour window and a weekly allowance, or only a pomodoro timer. Only time actually playing counts, added up across tabs.</p>
<p>When it runs out the video pauses and tells you when it resets. The one you were watching can go to Watch Later.</p>
<h3>The lock</h3>
<p>Once locked, tighter limits apply at once and looser ones wait for a cooldown or a password. A friend can set one you don't know.</p>
<p>Limits and the lock are off until you turn them on.</p>
</td>
<td width="50%" valign="top">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/media/limit-dark.webp">
  <img src="docs/media/limit-light.webp" width="100%" alt="The limit notice: 45 minutes watched, time until reset, and buttons to leave, save for later or watch five more minutes">
</picture>
</td>
</tr>
</table>

<br>

<a id="other"></a>

## Other sites

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/media/site-dark.webp">
  <img src="docs/media/site-light.webp" width="100%" alt="An ordinary video site with BiliThrottle's player and its speed panel from 0.25× to 16×; in dark mode the whole page is dark too">
</picture>

On any site, open the extension icon, turn on 在这个网站启用, and pick what you want:

- **Player**　Drag sideways to seek, up and down for brightness and volume, hold the picture for a temporary 3×. Speeds from 0.25× to 16×, remembered per site.
- **Read-ahead**　About 90 seconds are fetched to your machine in advance and served from memory.
- **Super-resolution, AI subtitles, multi-view, frame strip**　Upscale on your own GPU, transcribe videos that have no subtitles, watch several videos of a page on one screen, or turn a clip into a contact sheet.
- **Saving**　Direct, HLS and DASH videos. Right-click a picture to save it as PNG or JPG.
- **Reader and saved articles**　Work without switching the site on. Sites you read often can open in the reader by themselves.
- **Dark mode**　Off, on or following the system, per site.
- **Page tools**　Bring back text selection and copying, skip "you are leaving" pages, and strip tracking parameters from links.

Nothing at all is injected into sites you have not turned on.

<br>

<a id="ai"></a>

## Command palette and AI assistant

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/media/palette-dark.webp">
  <img src="docs/media/palette-light.webp" width="100%" alt="The command palette over the home page: video search on the left, commands on the right">
</picture>

Press <kbd>/</kbd>, <kbd>⌘ K</kbd> or <kbd>Ctrl K</kbd> to search videos and uploaders, type `12:30` to jump there, or 番茄钟 25 分钟 to start a timer.

<table>
<tr>
<td width="50%" valign="top">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/media/ai-dark.webp">
  <img src="docs/media/ai-light.webp" width="100%" alt="The AI brief beside the player: worth watching or not, whether the title is accurate, who it suits, and a timeline of the parts worth seeing; sample content">
</picture>
</td>
<td width="50%" valign="top">
<h3>Know before you watch</h3>
<p>A panel beside the video. The <b>brief</b> says what it covers and whether the title is honest, and marks the parts worth seeing on a timeline.</p>
<p><b>Outline, mind map, quiz</b>　Points by chapter, a map you can fold, and a few questions.</p>
<p><b>Comments and follow-ups</b>　What people are arguing about, and answers whose timestamps you can click. With web checks on, a follow-up looks things up and cites the pages.</p>
<p><b>No subtitles needed</b>　With a speech-recognition service set up, the audio is transcribed.</p>
<p>Off by default. It uses your own API key with DeepSeek, OpenAI, Claude, Gemini, Qwen, Kimi, GLM and others, or Ollama on your machine. The key stays in your browser.</p>
</td>
</tr>
</table>

<br>

<a id="speed"></a>

## Speed

<div align="center">
<table>
<tr>
<td align="center" width="25%"><h3>1.1 s</h3><sub>From opening to moving picture<br>1.8 s on plain Bilibili</sub></td>
<td align="center" width="25%"><h3>4.3 s</h3><sub>To save a 48-second clip<br>no re-encoding</sub></td>
<td align="center" width="25%"><h3>20 → 0</h3><sub>Stalls in three minutes at 4×<br>on a weak link</sub></td>
<td align="center" width="25%"><h3>0</h3><sub>Analytics calls<br>no server of its own</sub></td>
</tr>
</table>
</div>

The loading kernel comes from [Bilibili-thread-ripper](https://github.com/MrTangLuyao/Bilibili-thread-ripper): segments arrive from several CDN nodes at once, quality changes keep sound and position, and if no data comes within 20 seconds the video is handed back to Bilibili's own player. The home page prefetches the few cards in view and prepares a page when the pointer rests on its card.

<sub>Start-up: same machine, signed out, 360P, median of 10 runs each. Saving: one measured run on the same network.</sub>

<br>

<a id="install"></a>

## Install

1. [Download BiliThrottle-4.1.1.zip](https://github.com/ooooooomygosh/Better-Bilibili/releases/download/v4.1.1/BiliThrottle-4.1.1.zip) and unzip it.
2. Open `chrome://extensions/` or `edge://extensions/` and turn on developer mode.
3. Choose "Load unpacked" and select the folder that directly contains `manifest.json`.

**Upgrading**　Replace the files in the same folder, press reload on the extensions page, then refresh open Bilibili tabs. Do not uninstall or move the folder, and your settings and records are kept.

Chrome and Edge 114 or later are supported. Brave, Vivaldi, Arc and other Chromium browsers should work but are not tested one by one. Firefox and Safari are not supported.

## Privacy

- By default the extension runs only on bilibili.com. X and other sites are turned on by you, one at a time, and can be revoked in settings.
- Watch records, progress, marked segments and AI results stay on your device. Switches and filters live in the browser's own sync storage.
- Only these reach hosts other than Bilibili, and each can be turned off: the community segment servers, the AI and speech-recognition endpoints you configure, and the release check on GitHub.
- Saving fetches data straight from the site the video is on, and the file is put together in your browser.

What each permission is for is listed in [privacy and permissions](extension/docs/PRIVACY.zh-CN.md) (Chinese).

## FAQ

<details><summary><b>What can't be saved?</b></summary>
<br>

DRM-protected content and YouTube are not supported. Bangumi and films can only be recorded as GIFs. Bilibili videos are saved in the qualities your account can normally play. Save only what you have the right to use.
</details>

<details><summary><b>Can I read paid chapters and articles behind a login?</b></summary>
<br>

Whatever your account can read. A chapter you have not bought ends at the site's own preview, and the reader sends you to the page to unlock it. Some chapters are protected with a font of the site's own: those can be read, not copied or saved.
</details>

<details><summary><b>There is no save button on X</b></summary>
<br>

Turn it on once: 启用 under 保存与动图 in settings, or from the extension icon while you are on X. Then refresh X tabs that were already open.
</details>

<details><summary><b>I prefer Bilibili's own look</b></summary>
<br>

Turn off 场记界面 under 外观与快捷键 in settings, or choose 用回原版 in the command palette. Faster loading, filters, skipping, saving and watch limits keep working.
</details>

<details><summary><b>The video is black, or keeps loading</b></summary>
<br>

Quick panel → 加速 → turn off video acceleration and refresh, or switch the playback kernel to compatibility mode in settings.
</details>

<details><summary><b>I see no progress lines and no Continue watching</b></summary>
<br>

Both read your own watch history, so you need to be signed in to Bilibili. Continue watching shows only in windows at least 1280 px wide.
</details>

<details><summary><b>Does the AI assistant cost money?</b></summary>
<br>

The extension is free; the provider you choose bills for the model. A 20-minute video takes roughly a few thousand to 20,000 tokens, and results are kept locally, so reopening a video costs nothing more. SiliconFlow's SenseVoice transcription is free, and local Ollama costs nothing.
</details>

<details><summary><b>The lock is on and I want to loosen a limit</b></summary>
<br>

Loosening is queued and takes effect after the cooldown. With a password set, entering it applies the change at once.
</details>

<details><summary><b>Does it work with AdGuard, uBlock Origin or Bilibili-thread-ripper?</b></summary>
<br>

Ad blockers, yes. Bilibili-thread-ripper, no: two player takeovers conflict, so use one.
</details>

Every setting is covered in the [feature guide](docs/guide.en.md).

## Development

The extension lives in `extension/`, needs no build step and can be loaded unpacked as it is.

```bash
npm ci --ignore-scripts && npm run lint      # catch undefined names
node --test extension/tests/*.test.cjs       # unit tests
npm run verify                               # unit tests, packaging, then Playwright on the packaged extension
./scripts/build.sh                           # package into dist/
```

When the version in `extension/manifest.json` changes on main, GitHub Actions packages and publishes a Release. The pictures and animations on this page are made by [`scripts/readme`](scripts/readme).

## Credits and license

- [MrTangLuyao/Bilibili-thread-ripper](https://github.com/MrTangLuyao/Bilibili-thread-ripper): the loading kernel. This extension is its unofficial MV3 derivative.
- [hanydd/BilibiliSponsorBlock](https://github.com/hanydd/BilibiliSponsorBlock) and [ajayyy/SponsorBlock](https://github.com/ajayyy/SponsorBlock): the skip logic and categories. Thanks to everyone who has marked a segment.
- [darkreader/darkreader](https://github.com/darkreader/darkreader): the dark mode engine.
- [taehnkim/webxtract](https://github.com/taehnkim/webxtract): finds the main text of any page, on your own computer.

GPL-3.0-or-later since 2.5.0; 2.4.0 and earlier are MIT. The licence is in [LICENSE](LICENSE); third-party copyrights are in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

<sub>Not affiliated with Bilibili or X. Covers, titles, uploaders and figures in the pictures were drawn for this page.</sub>
