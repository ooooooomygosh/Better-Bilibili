(function installSaveXCore(root) {
  "use strict";

  // Pure logic of 保存 on X (save-x-hook.js reads the page's answers in its world, save-x.js puts
  // the button in the page): find the posts and their media in any JSON X sends, choose the files,
  // and write the menu and its jobs. No DOM, no network: unit-tested in node.
  if (root.__BTR_SAVE_X_CORE__) return;

  const GIF_WIDTH = 640;          // an X "GIF" keeps its own size up to this width
  const CLIP_GIF_SIDE = 480;      // the longer side of a GIF cut from a real video, at 15 fps: it has far more frames
  const CLIP_GIF_SECONDS = 20;
  const POST_LIMIT = 600;

  const isObject = v => v !== null && typeof v === "object";
  const text = v => (typeof v === "string" ? v : "");
  const firstText = (...values) => values.find(v => typeof v === "string" && v) || "";
  const number = v => (Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : 0);
  const digits = v => (/^\d{1,25}$/.test(String(v ?? "")) ? String(v) : "");
  const handleOf = v => (/^\w{1,20}$/.test(text(v)) ? v : "");
  // Only X's own file hosts: what the page's world hands over is not trusted further than that.
  const videoUrl = v => (/^https:\/\/video\.twimg\.com\/[^\s"'<>\\]+$/.test(text(v)) ? v : "");
  const imageUrl = v => (/^https:\/\/pbs\.twimg\.com\/[^\s"'<>\\]+$/.test(text(v)) ? v : "");

  /* ---------- URLs ---------- */
  /** One name for a picture, video or GIF whichever of its URLs is seen: the poster in the page and
   *  the mp4 in the JSON share an id. "" for avatars, link cards and everything else. */
  function mediaKey(url) {
    const m = /^https:\/\/(?:pbs|video)\.twimg\.com\/(media|tweet_video(?:_thumb)?|(?:ext_tw|amplify)_video(?:_thumb)?)\/([\w-]+)/.exec(text(url));
    if (!m) return "";
    return (m[1] === "media" ? "photo:" : m[1].startsWith("tweet_video") ? "gif:" : "video:") + m[2];
  }
  /** The mp4 behind a GIF, from its own URL or its poster's. */
  function gifUrl(url) {
    const key = mediaKey(url);
    return key.startsWith("gif:") ? `https://video.twimg.com/tweet_video/${key.slice(4)}.mp4` : "";
  }
  /** The untouched upload. Both ".../ID.jpg" (JSON) and ".../ID?format=jpg&name=small" (page). webp is a
   *  size X makes for the page, never the upload. */
  function photoFile(url) {
    const m = /^https:\/\/pbs\.twimg\.com\/media\/([\w-]+)(?:\.(\w+))?(?:\?([^#]*))?/.exec(text(url));
    if (!m) return null;
    let ext = (/(?:^|&)format=(\w+)/.exec(m[3] || "")?.[1] || m[2] || "jpg").toLowerCase();
    if (ext === "jpeg" || ext === "webp") ext = "jpg";
    return { url: `https://pbs.twimg.com/media/${m[1]}?format=${ext}&name=orig`, ext };
  }

  /* ---------- media ---------- */
  /** The mp4 files of a video, best first. The size is only in the URL (/vid/avc1/1280x720/). */
  function pickVariants(list) {
    const seen = new Set();
    return (Array.isArray(list) ? list : []).map(v => {
      const url = videoUrl(v?.url), size = /\/(\d{2,5})x(\d{2,5})\//.exec(url);
      const mp4 = url && (/mp4/.test(text(v.content_type || v.type)) || /\.mp4(?:\?|$)/.test(url));
      return mp4 && { url, bitrate: number(v.bitrate ?? v.bit_rate), width: size ? Number(size[1]) : number(v.width), height: size ? Number(size[2]) : number(v.height) };
    }).filter(v => v && !seen.has(v.url) && seen.add(v.url))
      .sort((a, b) => b.bitrate - a.bitrate || b.width * b.height - a.width * a.height);
  }

  /** One media object, whichever API it came from: 1.1 and the older GraphQL (video_info,
   *  media_url_https), the newer media_info (ApiVideo / ApiGif / ApiImage), or v2 (variants, duration_ms). */
  function mediaFrom(raw) {
    const m = raw?.media_results?.result || raw?.result || raw;
    if (!isObject(m)) return null;
    const info = isObject(m.media_info) ? m.media_info : m, video = m.video_info || info.video_info || info;
    const variants = pickVariants(video.variants);
    const poster = [m.media_url_https, info.original_img_url, info.preview_image?.original_img_url, m.preview_image_url, m.media_url, m.url]
      .map(imageUrl).find(Boolean) || "";
    const kind = `${text(info.__typename)} ${text(m.type)}`.toLowerCase();
    const type = /gif/.test(kind) || mediaKey(variants[0]?.url || poster).startsWith("gif:") ? "gif"
      : /video/.test(kind) || variants.length ? "video" : photoFile(poster) ? "photo" : "";
    if (!type) return null;
    if (type === "gif" && !variants.length && gifUrl(poster)) variants.push({ url: gifUrl(poster), bitrate: 0, width: 0, height: 0 });
    const size = m.original_info || {};
    return {
      type, poster, variants: type === "photo" ? [] : variants,
      width: number(size.width || info.original_img_width || info.preview_image?.original_img_width || m.width || variants[0]?.width),
      height: number(size.height || info.original_img_height || info.preview_image?.original_img_height || m.height || variants[0]?.height),
      duration: number(video.duration_millis ?? video.duration_ms) / 1000
    };
  }
  const keysOf = m => [...new Set([mediaKey(m.poster), mediaKey(m.variants[0]?.url)])].filter(Boolean);

  /* ---------- posts ---------- */
  const asList = v => (Array.isArray(v) ? v : isObject(v) ? Object.values(v) : []);
  function cardMedia(card) {
    const values = card?.legacy?.binding_values || card?.binding_values;
    const value = Array.isArray(values) ? values.find(b => b?.key === "unified_card")?.value : values?.unified_card;
    const json = text(value?.string_value);
    if (!json.includes("media_entities")) return [];
    try { return asList(JSON.parse(json).media_entities); } catch (_error) { return []; }
  }
  /** The post's own media, from the first place that has any. */
  function mediaList(o, legacy) {
    const places = [legacy.extended_entities?.media, o.extended_entities?.media, o.media_entities, o.media_entities2, legacy.media_entities,
      legacy.media_entities2, o.mediaDetails, legacy.entities?.media];
    return places.map(asList).find(list => list.length) || cardMedia(o.card || legacy.card);
  }
  const unwrap = v => (isObject(v?.result) ? (isObject(v.result.tweet) ? v.result.tweet : v.result) : isObject(v) ? v : null);

  function postFrom(o, users) {
    const legacy = isObject(o.legacy) ? o.legacy : o;
    if (!legacy.extended_entities && !legacy.entities && !o.rest_id && !o.id_str && !o.media_entities && !o.media_entities2 && !o.extended_entities && !o.mediaDetails) return null;
    // A plain retweet repeats the original, which is in the same JSON and is what the page links to.
    if (legacy.retweeted_status_result || legacy.retweeted_status || o.retweeted_status_result) return null;
    const list = mediaList(o, legacy);
    const id = digits(o.rest_id) || digits(legacy.id_str) || digits(o.id_str) || digits(o.id);
    const quote = unwrap(o.quoted_status_result) || unwrap(legacy.quoted_status_result) || unwrap(o.quoted_tweet_results) || unwrap(o.quoted_tweet) || unwrap(legacy.quoted_status);
    const quoted = digits(legacy.quoted_status_id_str) || digits(quote?.rest_id) || digits(quote?.id_str) || digits(quote?.legacy?.id_str);
    // Only things that are posts: users and communities have a rest_id and pictures too.
    const isPost = list.length || (quoted && (text(legacy.full_text) || o.core));
    if (!id || !isPost) return null;
    const user = o.core?.user_results?.result || o.author_results?.result || o.user || legacy.user || users?.[legacy.user_id_str] || {};
    // The link inside a media entity names the author, unless the video was borrowed from another post.
    const linked = new RegExp(`/(\\w{1,20})/status/${id}(?:/|$)`).exec(text(list[0]?.expanded_url));
    return {
      id, quoted,
      handle: handleOf(user.core?.screen_name) || handleOf(user.legacy?.screen_name) || handleOf(user.screen_name) || handleOf(linked?.[1]),
      name: firstText(user.core?.name, user.legacy?.name, user.name).slice(0, 60),
      text: firstText(o.note_tweet?.note_tweet_results?.result?.text, legacy.full_text, legacy.text, o.details?.full_text)
        .replace(/\s*https:\/\/t\.co\/\w+/g, "").replace(/\s+/g, " ").trim().slice(0, 100),
      media: list.map(mediaFrom).filter(Boolean)
    };
  }

  const looseRecord = media => ({ id: "", quoted: "", handle: "", name: "", text: "", media: [media] });
  /** Every post with media (or quoting one) anywhere in `json`. A media object that no post claimed comes
   *  as a post without an id: the page still finds it through its poster. */
  function collect(json) {
    const posts = new Map(), loose = new Map(), known = new Set(), claimed = new Set(), users = json?.globalObjects?.users, stack = [json];
    while (stack.length) {
      const o = stack.pop();
      if (!isObject(o)) continue;
      if (!Array.isArray(o) && !claimed.has(o)) {
        const post = postFrom(o, users);
        if (post) {
          claimed.add(o.legacy);    // it has an id and media too, but not the author
          if (!(posts.get(post.id)?.media.length > post.media.length)) posts.set(post.id, post);
          for (const m of post.media) for (const key of keysOf(m)) known.add(key);
        } else if (o.video_info || o.media_info) {
          const media = mediaFrom(o), key = media && keysOf(media)[0];
          if (key) loose.set(key, looseRecord(media));
        }
      }
      // Pushed backwards so the walk keeps document order; parents come before their children.
      const children = Array.isArray(o) ? o : Object.values(o);
      for (let i = children.length - 1; i >= 0; i--) if (isObject(children[i])) stack.push(children[i]);
    }
    for (const key of known) loose.delete(key);    // entities.media repeats what extended_entities has
    return [...posts.values(), ...loose.values()];
  }

  const mentionsMedia = body => /extended_entities|media_entities|media_info|video_info|mediaDetails/.test(body);

  /** The object that starts at text[at] === "{", by counting braces; null when it is not JSON. */
  function objectAt(body, at) {
    for (let i = at, depth = 0; i < body.length && i < at + 20000; i++) {
      if (body[i] === "{") depth++;
      else if (body[i] === "}" && --depth === 0) { try { return JSON.parse(body.slice(at, i + 1)); } catch (_error) { return null; } }
    }
    return null;
  }
  /** Text that is not one JSON document: X's newer pages carry their first posts inside inline scripts, in a
   *  format of their own and escaped once or twice. The video files are still findable: whole video_info
   *  objects where they are JSON, bare mp4 URLs otherwise, grouped by the id they share with the poster. */
  function scrape(source) {
    const body = String(source).replace(/\\+u002[fF]/g, "/").replace(/\\+u0026/g, "&").replace(/\\+(["/])/g, "$1");
    const found = new Map();
    const add = media => { const key = media && mediaKey(media.variants[0]?.url); if (key && !found.has(key)) found.set(key, media); };
    for (const m of body.matchAll(/"(?:video_info|media_info)"\s*:\s*(?=\{)/g)) {
      const info = objectAt(body, m.index + m[0].length);
      if (info) add(mediaFrom(info.variants && !info.__typename ? { video_info: info } : { media_info: info }));
    }
    const urls = new Map();
    for (const [url] of body.matchAll(/https:\/\/video\.twimg\.com\/(?:ext_tw_video|amplify_video|tweet_video)\/[^\s"'<>\\,)]+?\.mp4(?:\?tag=\d+)?/g)) {
      const key = mediaKey(url);
      if (!found.has(key)) urls.set(key, [...(urls.get(key) || []), { url, content_type: "video/mp4" }]);
    }
    for (const variants of urls.values()) add(mediaFrom({ video_info: { variants } }));
    return [...found.values()].map(looseRecord);
  }

  /** The posts in a response body: one JSON document, or several (one per line, or multipart). */
  function read(body) {
    if (!mentionsMedia(body) && !body.includes("video.twimg.com")) return [];
    try { return collect(JSON.parse(body)); } catch (_error) { /* not one document */ }
    const posts = [];
    for (const line of body.split("\n")) {
      if (line[0] !== "{" || !mentionsMedia(line)) continue;
      try { posts.push(...collect(JSON.parse(line))); } catch (_error) { /* a piece of something else */ }
    }
    return posts.length ? posts : scrape(body);
  }

  /* ---------- the store ---------- */
  /** Records from the page's world, rebuilt field by field: the page could have written the event itself. */
  function admit(records) {
    return (Array.isArray(records) ? records : []).slice(0, POST_LIMIT).filter(isObject).map(p => ({
      id: digits(p.id), quoted: digits(p.quoted), handle: handleOf(p.handle), name: text(p.name).slice(0, 60), text: text(p.text).slice(0, 100),
      media: (Array.isArray(p.media) ? p.media : []).slice(0, 20).filter(m => isObject(m) && /^(?:gif|video|photo)$/.test(m.type)).map(m => ({
        type: m.type, poster: imageUrl(m.poster), variants: pickVariants(asList(m.variants)), width: number(m.width), height: number(m.height), duration: number(m.duration)
      }))
    })).filter(p => p.media.length || (p.id && p.quoted));
  }

  /** The last `limit` posts, found by post id or by any of their media. */
  function createStore(limit = POST_LIMIT) {
    const posts = new Map(), media = new Map();
    let loose = 0;
    function drop(key) {
      const old = posts.get(key);
      posts.delete(key);
      for (const m of old?.media || []) for (const k of keysOf(m)) if (media.get(k)?.post === old) media.delete(k);
    }
    return {
      add(list) {
        for (const post of list) {
          const key = post.id || `loose:${++loose}`;
          drop(key);
          posts.set(key, post);
          post.media.forEach((m, index) => { for (const k of keysOf(m)) if (post.id || !media.has(k)) media.set(k, { post, media: m, index }); });
          if (posts.size > limit) drop(posts.keys().next().value);
        }
      },
      post: id => posts.get(id) || null,
      find: url => media.get(mediaKey(url)) || null,
      get size() { return posts.size; }
    };
  }

  /* ---------- the menu ---------- */
  // An entry is one medium as the menu needs it: {media, post: {id, handle, name, text}, index, quoted}.
  const fileName = e => `@${e.post.handle || "x"}_${e.post.id || mediaKey(e.media.poster || e.media.variants[0]?.url).split(":")[1] || "media"}_${e.index + 1}`;
  function metaOf(e) {
    const { handle, name, id, text: words } = e.post, at = handle ? `@${handle}` : "";
    return { title: words || fileName(e), artist: name && at ? `${name} (${at})` : name || at,
      comment: handle && id ? `https://x.com/${handle}/status/${id}` : "", cover: e.media.poster };
  }
  const job = (e, kind, url, more) => ({ kind, src: { type: "url", url }, ...more, name: fileName(e), meta: metaOf(e), site: "x" });
  const jobs = {
    photo(e) { const file = photoFile(e.media.poster); return job(e, "file", file.url, { ext: file.ext }); },
    video: (e, variant) => job(e, "file", variant.url, { ext: "mp4" }),
    gif: e => job(e, "gif", e.media.variants[0].url, { gif: { width: Math.min(GIF_WIDTH, e.media.width || GIF_WIDTH), fps: 0 }, ext: "gif" }),
    // The smallest file with full-rate sound: X lowers the audio only below 720p.
    audio(e) { const list = e.media.variants; return job(e, "m4a", (list.filter(v => Math.min(v.width, v.height) >= 720).pop() || list[0]).url, { ext: "m4a" }); },
    clipGif(e) {
      const list = e.media.variants, best = list[0], side = Math.max(best.width, best.height);
      const width = side ? Math.round(best.width * Math.min(1, CLIP_GIF_SIDE / side)) : CLIP_GIF_SIDE;
      const source = list.filter(v => v.width >= width).pop() || best;    // no need to decode 1080p for this
      return job(e, "gif", source.url, { gif: { width, fps: 15 }, range: { start: 0, end: e.media.duration }, ext: "gif" });
    }
  };
  /** What 「全部保存」 takes: the original photo, the GIF as a GIF, the best video. */
  const bestJob = e => (e.media.type === "photo" ? jobs.photo(e) : !e.media.variants.length ? null : e.media.type === "gif" ? jobs.gif(e) : jobs.video(e, e.media.variants[0]));

  function sizeNote(v, duration) {
    const mb = v.bitrate * duration / 8e6;
    return mb >= 1 ? `约 ${Math.round(mb)} MB` : mb > 0 ? "不到 1 MB" : v.width ? `${v.width}×${v.height}` : "";
  }
  const MISSING = Object.freeze({ icon: "video", label: "没读到这个视频", note: "刷新页面后再试", missing: true });
  /** The choices for one medium. */
  function itemsFor(e) {
    const { type, variants, duration } = e.media;
    if (type === "photo") { const it = jobs.photo(e); return [{ icon: "image", label: "存原图", note: it.ext.toUpperCase(), job: it }]; }
    // Plain words, no job: pressing it only closes the menu.
    if (!variants.length) return [MISSING];
    if (type === "gif") return [{ icon: "gif", label: "存为 GIF", job: jobs.gif(e) }, { icon: "video", label: "存为 MP4", note: "原文件", job: jobs.video(e, variants[0]) }];
    const labels = new Set(), items = [];
    for (const v of variants) {
      const side = Math.min(v.width, v.height), label = side ? `${side}p` : v.bitrate ? `${(v.bitrate / 1e6).toFixed(1)} Mbps` : "MP4 视频";
      if (labels.has(label)) continue;    // the same size again at a lower bitrate
      labels.add(label);
      items.push({ icon: "video", label, note: sizeNote(v, duration), job: jobs.video(e, v) });
    }
    items.push({ icon: "audio", label: "只要音频", note: "M4A", job: jobs.audio(e) });
    if (duration > 0 && duration <= CLIP_GIF_SECONDS) items.push({ icon: "gif", label: "存为 GIF", job: jobs.clipGif(e) });
    return items;
  }

  const TITLE = { photo: "保存图片", gif: "保存 GIF", video: "保存视频" }, NOUN = { photo: "图片", gif: " GIF", video: "视频" }, ICON = { photo: "image", gif: "gif", video: "video" };
  /** The whole menu for a post: {title, items}. An item holds `job`, `jobs` (start them all) or `entry` (its own
   *  menu one level down). `current` is the index of the medium open in the viewer: its choices come first. */
  function menuFor(entries, current = -1) {
    if (!entries.length) return { title: TITLE.video, items: [MISSING] };
    if (entries.length === 1) return { title: TITLE[entries[0].media.type], items: itemsFor(entries[0]) };
    const unit = entries.every(e => e.media.type === "photo") ? "张" : "个", all = entries.map(bestJob).filter(Boolean);
    const own = entries.filter(e => !e.quoted), others = entries.length - own.length;
    // Straight to the choices of the medium that was meant: the open one, or the post's only one.
    const lead = entries[current] || (own.length === 1 ? own[0] : null), items = lead ? itemsFor(lead) : [];
    if (all.length > 1) items.push({ icon: ICON[entries[0].media.type], label: "全部保存", note: `${all.length} ${unit}`, jobs: all });
    if (entries[current]) return { title: `第 ${current + 1} ${unit}，共 ${entries.length} ${unit}`, items };
    entries.forEach((e, i) => {
      if (e === lead) return;
      const { type, variants } = e.media, noun = NOUN[type];
      const label = e.quoted ? `引用的${noun}${others > 1 ? ` ${i + 1 - own.length}` : ""}` : `第 ${i + 1} ${unit}`;
      if (type === "photo") items.push({ icon: "image", label, note: "存原图", job: jobs.photo(e) });
      else if (!variants.length) items.push({ ...MISSING, label: `${label}没读到` });
      else items.push({ icon: ICON[type], label: `${label}…`, note: e.quoted ? "" : noun.trim(), entry: e });
    });
    return { title: "保存", items };
  }

  const api = Object.freeze({ POST_LIMIT, mediaKey, gifUrl, photoFile, pickVariants, mediaFrom, collect, scrape, read, mentionsMedia, admit, createStore, fileName, itemsFor, menuFor });
  root.__BTR_SAVE_X_CORE__ = api;
  if (typeof module === "object" && module.exports) module.exports = api;
})(globalThis);
