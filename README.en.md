<div align="center">

<img src="docs/media/banner.jpg" alt="BiliThrottle" width="100%">

<h1>BiliThrottle</h1>

<p><b>A throttle and a brake for Bilibili.</b><br>Browsing gets smoother, and stopping gets easier.</p>

<p><a href="README.md">中文</a> · <a href="https://github.com/ooooooomygosh/Better-Bilibili/releases/latest">Download</a> · <a href="extension/CHANGELOG.md">Changelog (Chinese)</a></p>

</div>

BiliThrottle is a Chrome / Edge extension (Manifest V3) for bilibili.com. Its interface is in Chinese.

<p align="center">
<img src="docs/media/slate-home.png" width="49%" alt="Slate home page: paper and ink, the first card of each batch enlarged">
<img src="docs/media/slate-video.png" width="49%" alt="Slate video page: the player large on one side, outline, episodes and danmaku list on the other">
</p>
<p align="center">
<img src="docs/media/slate-home-dark.png" width="49%" alt="Slate home page, dark">
<img src="docs/media/slate-video-dark.png" width="49%" alt="Slate video page, dark">
</p>


## What it does

| | |
|---|---|
| **Slate interface** | A redesign of the home page, video page and header: warm paper (near-black in dark mode), ink-only controls, and covers and video as the only colour on the page. Each batch enlarges its most-watched or most-discussed video to a 2×2 lead card, and no video repeats across batches. At the top of the video column, the Outline (脉络) shows the uploader's chapters, a saved AI outline, or an "Outline with AI" button that only asks when you click it. Press <kbd>/</kbd> or <kbd>Ctrl</kbd>/<kbd>⌘</kbd>+<kbd>K</kbd> for a command palette. One light/dark setting covers Bilibili's pages and every panel of the extension. One switch brings back Bilibili's own look. |
| **Home → video → back** | Clicking a card flies its cover into the player; the cover is fetched at the player's size as soon as the pointer rests on the card, and the video page of the cards in view is prepared in the background (on by default). While the page loads, everything except the video sits on blank paper: hairlines and pale wells where the byline, danmaku bar, side column and comments will land, and a small slate whose six stripes fill as real steps finish. Nothing moves when content arrives. The back button at the left of the floating header returns you to the same batch at the same scroll position. If the browser kept the page, the return is instant; if it dropped it, the recommendations are painted on the first frame and the transition waits for them, so there is no blank flash or reload jump. Tabs that Bilibili opens with a bare `window.open` (header search, ads, reservation links) no longer pin the home page, so the browser keeps caching it. |
| **Endless home feed** | Recommendations keep appending below, using Bilibili's own cards with hover preview and Watch Later. Batches far from the viewport fold away, so the page stays light however far you scroll. A second mode keeps Bilibili's "refresh" button and adds a way back to earlier batches. |
| **Block lists** | Hide videos by title keyword (plain or `/regex/`), uploader or tag; filter by duration, play count and age; hide portrait videos. Allow lists override every rule. Lists sync with your browser profile and export as JSON. |
| **Site-wide cleanup** | Per-item switches for carousel ads, live cards, promo cards, the related videos, the end-of-video wall, in-player pop-ups, header badges and trending searches. CSS only, applied before first paint. The "ad blocker detected" bar and the "blocked by an extension" placeholder cards that Bilibili shows to users of AdGuard and similar blockers are hidden by default. |
| **Clean share links** | The Share button copies the title, a line break and `https://www.bilibili.com/video/BVxxxx/`, without `share_source`, `vd_source` or other tracking parameters. On by default; the switch is "分享时复制干净链接" under cleanup. |
| **Segment skipping (空降助手)** | Sponsor reads, intros, outros and nine more categories are skipped or marked on the progress bar, with one-click undo. Segments come from five sources: your own marks (press <kbd>;</kbd>), community servers, the uploader's chapters, timestamp comments in the danmaku, and optionally an AI pass over the subtitles. |
| **AI assistant** | Off by default. Bring your own API key for a video brief with a verdict card and a clickable timeline of the parts worth watching and danmaku peaks, an outline, mind map, self-test quiz, comment digest, one-click follow-up questions and a searchable transcript. Jump from native chapters or subtitle-backed highlights, draft a question about the current playback position, or open the resizable reader for longer notes. DeepSeek and other speech services can transcribe videos without subtitles. Opt in to web search for briefs and Q&A with DeepSeek's official `deepseek-flash` or Claude. |
| **AI video discovery** | Describe what you want to watch. Set the date, duration, order and title exclusions, inspect the Bilibili search terms, or reopen a recent topic with its filters. The current feed stays visible while the next topic loads. A card's similar video action drafts a new search for you to edit. |
| **Video page layout** | The player sits on one side at the largest size the window height allows, fully above the fold; the column beside it holds the outline, episodes, up-next and the danmaku list (the uploader, the workspace, danmaku, episodes and related videos in the classic look), and scrolls on its own. Hide any block, drag blocks into a new order, drag the divider to change the column width, or put the video on the right. Bilibili's own wide and web-fullscreen modes still work, and one click brings back the original layout. |
| **Video workspace** | In the classic look, the column groups AI, playback, faster loading, cleanup and viewing-budget controls under the uploader by default. In narrow windows it moves below the player toolbar. It yields to wide and fullscreen playback. |
| **Faster loading** | Parallel range requests across several CDN nodes with adaptive buffering, based on [Bilibili-thread-ripper](https://github.com/MrTangLuyao/Bilibili-thread-ripper). Quality switches splice the video track without interrupting audio. Playback falls back to Bilibili's own player when something goes wrong. |
| **Player extras** | Three autoplay modes, remembered speed, speed hotkeys, default wide or web-fullscreen player, study and cooking modes, IP region labels on comments. |
| **Watch limits** | A rolling 5-hour window plus a weekly cap, an optional per-window video count and a Pomodoro timer. Only real playback in the main player counts. |
| **Self-discipline lock** | Once locked, tightening applies at once; loosening waits out a cooldown of 1 hour to 7 days, or needs a password. Only a salted PBKDF2 hash is stored. |
| **Weekly report** | Watch time this week against last week, a daily chart, the hours you watch, your top five uploaders, and a share card. Local only, kept for 10 weeks. |

Open the quick panel with <kbd>Alt</kbd>+<kbd>T</kbd>, the extension icon, or, in the Slate interface, the button at the right end of the floating header. The floating button and the video workspace belong to the classic look, which you get back by turning Slate off.

## Install

Store listings are under review. Until then:

1. Download `BiliThrottle-x.y.z.zip` from [Releases](https://github.com/ooooooomygosh/Better-Bilibili/releases/latest) and unzip it.
2. Open `chrome://extensions` (or `edge://extensions`) and turn on Developer mode.
3. Click "Load unpacked" and pick the unzipped folder.

Chrome or Edge 114 and later. Firefox and Safari are not supported.

## Privacy

The only permission required at install is `storage`, and the extension runs only on bilibili.com. There is no analytics and no server. Usage, reports, feed history, your segment marks and AI results stay on your device. The clean share link is made in the page, on the text about to enter the clipboard; nothing is sent anywhere.

A few features contact hosts other than Bilibili, and each can be turned off: the community segment servers, the AI and speech-recognition endpoints you configure yourself, and a daily GitHub release check in manually installed copies. Host access for those endpoints is an optional permission, requested when you save the configuration. Details are in the [privacy notes](extension/docs/PRIVACY.zh-CN.md) (Chinese).

## License

GPL-3.0-or-later since 2.5.0; 2.4.0 and earlier are MIT. See [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

Not affiliated with Bilibili, Anthropic or OpenAI.
