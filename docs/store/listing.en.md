# Store listing (English)

The extension's interface is Chinese only, and 2.9.0 ships without `_locales`, so both stores list it in Chinese. This text is for the day an English listing is added (the package then needs `_locales/en/messages.json` and `default_locale` in the manifest). Field notes and the Chinese text are in [submission.zh-CN.md](submission.zh-CN.md).

**Name**

```
BiliThrottle for Bilibili
```

**Short description** (132 characters max)

```
A throttle and a brake for Bilibili: faster video loading, an endless home feed, cleanup, segment skipping, AI briefs and mind maps, watch limits.
```

**Detailed description**

```
BiliThrottle gives Bilibili a throttle and a brake. Browsing gets smoother, and stopping gets easier.

A NEW LOOK (optional, one switch)
- Home page, video page and header on warm paper and ink; covers and video are the only colour. Each batch enlarges its most-watched or most-discussed video.
- Click a card and its cover flies into the player; the back button in the header returns you to the same batch at the same scroll position, without a flash or a reload.
- While a video page loads, everything except the video sits on blank paper and fills in place, so nothing jumps.
- The player takes the largest size the window allows; the column beside it holds the outline, episodes, up-next and the danmaku list, in the order you choose.
- Command palette on / or Ctrl/Cmd+K.

THROTTLE
- Faster video loading: segments are fetched in parallel from several CDN nodes, with buffering tuned to your connection and the video's bitrate. If anything goes wrong, playback is handed back to Bilibili's own player.
- Endless home feed: recommendations keep appending below, using Bilibili's own cards with hover preview and Watch Later. Old batches fold away so the page stays fast however far you scroll.
- Refresh with history: every reshuffle is kept, so you can go back to the previous batch.

CLEANUP
- Block lists: hide videos by title keyword (plain text or regex), uploader, or tag; filter by duration, play count or age; hide portrait videos. Allow lists override every rule.
- Site-wide cleanup: per-item switches for carousel ads, live cards, promo cards, the end-of-video wall, in-player pop-ups, header badges and trending searches.
- Clean share links: the Share button copies the title and a video link without tracking parameters.
- The "ad blocker detected" bar and placeholder cards that Bilibili shows to users of AdGuard and similar blockers are hidden.
- Segment skipping: sponsor reads, intros and outros are skipped automatically, marked on the progress bar, and can be undone with one click. Segments come from community servers, the uploader's own chapters, timestamp comments in the danmaku, and segments you mark yourself.

AI ASSISTANT (optional, off by default)
Bring your own API key (presets for DeepSeek, OpenAI, Claude, Gemini, Qwen, GLM, Kimi, Doubao, SiliconFlow, OpenRouter and local Ollama). On a video page you can then:
- with one click, see whether the video is worth watching, what it says and which parts to watch
- get a chaptered outline or a collapsible mind map, with clickable timestamps
- read a digest of the hot comments
- ask follow-up questions about the video
- transcribe videos that have no subtitles from their audio track (Groq, OpenAI, SiliconFlow, Gemini or your own Whisper server)
- export notes as a standalone web page or Markdown
On the homepage, type what you feel like watching ("something to watch over dinner", "true crime") and the feed turns into that theme: the model plans the searches, picks the videos that fit and says why.
Your key stays in your browser. Requests go straight to the endpoint you entered; the extension has no server of its own.

BRAKE
- Watch limits: a rolling 5-hour window plus a weekly cap. When the limit is reached the video pauses and tells you when it resets.
- Pomodoro: a forced break after a set stretch of watching.
- Self-discipline lock: once locked, tightening applies at once while loosening waits out a cooldown or needs a password. Ask a friend to set a password you don't know.
- Weekly report: how long you watched, at what hours, and who you watched most, compared with last week. Stored on your device only.

PLAYER EXTRAS
Three autoplay modes, remembered playback speed, speed hotkeys, default wide or web-fullscreen player, study and cooking modes, and IP region labels on comments.

PERMISSIONS AND PRIVACY
By default the extension runs only on bilibili.com. Any other site has to be switched on by you, one at a time, and the browser asks first. No data collection, no analytics, no server. Access to an AI or speech-recognition endpoint is requested only when you save that configuration.

Open source (GPL-3.0): https://github.com/ooooooomygosh/Better-Bilibili
Not affiliated with Bilibili.
```
