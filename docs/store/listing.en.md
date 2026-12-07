# Store listing (English)

The extension's interface is Chinese only, and 2.9.0 ships without `_locales`, so both stores list it in Chinese. This text is for the day an English listing is added (the package then needs `_locales/en/messages.json` and `default_locale` in the manifest). Field notes and the Chinese text are in [submission.zh-CN.md](submission.zh-CN.md).

**Name**

```
BiliThrottle for Bilibili
```

**Short description** (132 characters max)

```
A throttle and a brake for Bilibili: faster video loading, an endless home feed, cleanup, segment skipping, AI summaries, watch limits.
```

**Detailed description**

```
BiliThrottle gives Bilibili a throttle and a brake. Browsing gets smoother, and stopping gets easier.

THROTTLE
- Faster video loading: segments are fetched in parallel from several CDN nodes, with buffering tuned to your connection and the video's bitrate. If anything goes wrong, playback is handed back to Bilibili's own player.
- Endless home feed: recommendations keep appending below, using Bilibili's own cards with hover preview and Watch Later. Old batches fold away so the page stays fast however far you scroll.
- Refresh with history: every reshuffle is kept, so you can go back to the previous batch.

CLEANUP
- Block lists: hide videos by title keyword (plain text or regex), uploader, or tag; filter by duration, play count or age; hide portrait videos. Allow lists override every rule.
- Site-wide cleanup: per-item switches for carousel ads, live cards, promo cards, the end-of-video wall, in-player pop-ups, header badges and trending searches.
- Segment skipping: sponsor reads, intros and outros are skipped automatically, marked on the progress bar, and can be undone with one click. Segments come from community servers, the uploader's own chapters, timestamp comments in the danmaku, and segments you mark yourself.

AI ASSISTANT (optional, off by default)
Bring your own API key (presets for DeepSeek, OpenAI, Claude, Gemini, Qwen, GLM, Kimi, Doubao, SiliconFlow, OpenRouter and local Ollama). On a video page you can then:
- get a verdict on whether the video is worth watching
- read a summary with clickable timestamps
- get a chaptered outline
- ask follow-up questions about the video
- search the transcript and export notes
Your key stays in your browser. Requests go straight to the endpoint you entered; the extension has no server of its own.

BRAKE
- Watch limits: a rolling 5-hour window plus a weekly cap. When the limit is reached the video pauses and tells you when it resets.
- Pomodoro: a forced break after a set stretch of watching.
- Self-discipline lock: once locked, tightening applies at once while loosening waits out a cooldown or needs a password. Ask a friend to set a password you don't know.
- Weekly report: how long you watched, at what hours, and who you watched most, compared with last week. Stored on your device only.

PLAYER EXTRAS
Three autoplay modes, remembered playback speed, speed hotkeys, default wide or web-fullscreen player, study and cooking modes, and IP region labels on comments.

PERMISSIONS AND PRIVACY
Only the "storage" permission is required at install, and the extension runs only on bilibili.com. No data collection, no analytics, no server. Access to an AI endpoint is requested only when you save an AI configuration.

Open source (GPL-3.0): https://github.com/ooooooomygosh/Better-Bilibili
Not affiliated with Bilibili.
```
