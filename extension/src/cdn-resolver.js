(function installCdnResolver(root) {
  "use strict";

  const core = root.__BILI_RANGE_CORE__;
  if (!core) return;

  const MAINLAND_HOSTS = Object.freeze([
    "upos-sz-mirrorali.bilivideo.com",
    "upos-sz-mirrorhw.bilivideo.com",
    "upos-sz-mirrorbos.bilivideo.com",
    "upos-sz-mirror08c.bilivideo.com",
    "upos-sz-mirrorbd.bilivideo.com",
    "upos-sz-mirror14b.bilivideo.com",
    "upos-sz-estgoss.bilivideo.com",
    "upos-sz-mirrorcos.bilivideo.com",
    "upos-sz-mirrorcoso1.bilivideo.com"
  ]);

  const OVERSEAS_HOSTS = Object.freeze([
    "upos-sz-mirrorcosov.bilivideo.com",
    "upos-sz-mirroraliov.bilivideo.com",
    "cn-hk-eq-01-01.bilivideo.com",
    "cn-hk-eq-01-03.bilivideo.com"
  ]);

  const GLOBAL_HOSTS = Object.freeze([...OVERSEAS_HOSTS, ...MAINLAND_HOSTS]);

  function isAkamaiUrl(value) {
    try { return new URL(value).hostname.toLowerCase().endsWith(".akamaized.net"); }
    catch (_error) { return false; }
  }

  // A P2P or edge-cache relay (an mcdn node, or the mountaintoys.cn caches beside them) wraps
  // the file in its own path and signature. Its address works only on relays: every ordinary
  // node refuses it.
  function isRelayUrl(value) {
    try {
      const url = new URL(value);
      return /(?:^|\.)mcdn\./i.test(url.hostname) || /^\/v1\/resource\//i.test(url.pathname)
        || String(url.searchParams.get("os") || "").toLowerCase() === "mcdn";
    } catch (_error) {
      return false;
    }
  }

  function safeMediaUrl(value) {
    try {
      const url = new URL(String(value));
      return core.isBilibiliMediaUrl(url.href) ? url.href : null;
    } catch (_error) {
      return null;
    }
  }

  function swapOrdinaryHost(rawUrl, targetHost, allowAkamai = false) {
    if (!allowAkamai && isAkamaiUrl(rawUrl)) return null;
    const host = String(targetHost || "").toLowerCase();
    if (core.normalizeCdnHost(host) !== host) return null;
    try {
      const url = new URL(rawUrl);
      // Setting only the host name would keep a non-standard port, such as a peer CDN's
      // :4483, so the port is cleared too.
      url.hostname = host;
      url.port = "";
      return url.href;
    } catch (_error) {
      return null;
    }
  }

  // The custom mode uses only the servers picked in the settings. Without any, it uses the
  // mainland node list.
  function customServers(mode, customHosts) {
    return mode === "custom" && Array.isArray(customHosts) ? customHosts.map(core.normalizeCdnHost).filter(Boolean) : [];
  }

  function representationUrls(representation, mode, customHosts = []) {
    const primary = representation?.baseUrl || representation?.base_url;
    const backup = representation?.backupUrl || representation?.backup_url || representation?.backup_url_list || [];
    const originals = [primary, ...(Array.isArray(backup) ? backup : [])]
      .map(safeMediaUrl)
      .filter(Boolean)
      .filter((value, index, all) => all.indexOf(value) === index);
    const custom = customServers(mode, customHosts);
    const hosts = custom.length ? custom : mode === "auto" ? GLOBAL_HOSTS : mode === "overseas" ? OVERSEAS_HOSTS : MAINLAND_HOSTS;
    // A relay address moved to an ordinary node is refused there, so only ordinary addresses
    // are moved to the other nodes.
    const ordinary = originals.filter((url) => !isRelayUrl(url));
    const donor = ordinary.find((url) => !isAkamaiUrl(url));
    // Some overseas accounts are given nothing but akamaized.net addresses. That used to leave
    // no node at all in mainland mode and a single one in overseas mode. The nodes accept
    // those signatures too, so only in that case the akamaized.net addresses are the donors.
    // Bilibili may hand out an address that every node refuses (HTTP 403) next to one that
    // works, so each of them is tried; the ban list drops the refused one. Node-major order
    // puts every address in the first few requests, so one that every node refuses cannot
    // take all of them.
    const synthetic = (donor
      ? hosts.map((host) => swapOrdinaryHost(donor, host))
      : hosts.flatMap((host) => ordinary.map((url) => swapOrdinaryHost(url, host, true))))
      .map(safeMediaUrl)
      .filter(Boolean);
    const allowedOriginals = mode === "auto" ? originals : custom.length
      ? originals.filter((url) => custom.includes(hostOf(url)))
      : mode === "overseas"
        ? originals.filter((url) => !MAINLAND_HOSTS.includes(hostOf(url)))
        : originals.filter((url) => MAINLAND_HOSTS.includes(hostOf(url)));
    // Bilibili sometimes hands a track out only through relays. No other node can serve it
    // then, so the relays are used whatever the mode, rather than giving the video up.
    const relays = ordinary.length ? [] : originals;
    return [...allowedOriginals, ...synthetic, ...relays].filter((value, index, all) => all.indexOf(value) === index);
  }

  function hostOf(value) {
    try { return new URL(value).hostname.toLowerCase(); }
    catch (_error) { return ""; }
  }

  // The signed address without its node: the same address can be asked of any node.
  function addressOf(value) {
    try {
      const url = new URL(value);
      return url.pathname + url.search;
    } catch (_error) {
      return "";
    }
  }

  // A CDN node that twice fails without sending a single byte is skipped for the
  // rest of the current video. The owner resets the list when the video changes.
  //
  // HTTP 4xx means the node answered and refused the signed address, and either side can be
  // at fault: a node may lack the file, or Bilibili may have handed out an address that every
  // node refuses. What has delivered data decides it. Refused by a node that serves other
  // addresses, the address is dropped; refused where other nodes serve it, the node is.
  // With neither known yet, the reply counts against nobody until one of them delivers.
  function createBanList(options = {}) {
    const limit = Math.max(1, Math.trunc(Number(options.limit)) || 2);
    const emptyReplies = new Map();
    const goodNodes = new Set();
    const goodAddresses = new Set();
    const reported = new Set();
    let banned = new Set();

    function judge(url, error) {
      const strikes = new Map();
      for (const [key, count] of emptyReplies) {
        const [node, address, refused] = key.split("\n");
        // A node that serves other addresses and refuses one that other nodes serve loses only
        // that pair; it is often the fastest node for the addresses it does serve.
        const blamed = !refused ? `node:${node}`
          : goodNodes.has(node) ? (goodAddresses.has(address) ? `pair:${node} ${address}` : `address:${address}`)
            : goodAddresses.has(address) ? `node:${node}` : "";
        if (blamed) strikes.set(blamed, (strikes.get(blamed) || 0) + count);
      }
      banned = new Set([...strikes].filter(([, count]) => count >= limit).map(([key]) => key));
      let added = false;
      for (const key of banned) {
        if (reported.has(key)) continue;
        reported.add(key);
        added = true;
        const isNode = key.startsWith("node:");
        try { options.onBan?.(isNode ? key.slice(5) : hostOf(url), strikes.get(key), error, isNode ? "node" : "address"); } catch (_error) {}
      }
      return added;
    }

    return Object.freeze({
      record(url, receivedBytes, error) {
        if (error?.name === "AbortError" || Number(receivedBytes) > 0) return false;
        const node = hostOf(url);
        if (!node) return false;
        const status = Number(error?.status) || 0;
        const key = `${node}\n${addressOf(url)}\n${status >= 400 && status < 500 ? "refused" : ""}`;
        emptyReplies.set(key, (emptyReplies.get(key) || 0) + 1);
        return judge(url, error);
      },
      success(url) {
        const node = hostOf(url);
        const address = addressOf(url);
        if (!node || (goodNodes.has(node) && goodAddresses.has(address))) return;
        goodNodes.add(node);
        goodAddresses.add(address);
        judge(url, null);
      },
      allows: (url) => !banned.has(`node:${hostOf(url)}`) && !banned.has(`address:${addressOf(url)}`) && !banned.has(`pair:${hostOf(url)} ${addressOf(url)}`),
      allowsNode: (url) => !banned.has(`node:${hostOf(url)}`),
      allowsAddress: (url) => !banned.has(`address:${addressOf(url)}`),
      hosts: () => [...banned].filter((key) => key.startsWith("node:")).map((key) => key.slice(5)),
      reset() {
        emptyReplies.clear();
        goodNodes.clear();
        goodAddresses.clear();
        reported.clear();
        banned = new Set();
      }
    });
  }

  // What this browser learned about the fixed mirror nodes, kept across pages (contract C2):
  // localStorage["BTR.cdnScore"] = {v:1, hosts:[{h,bps,okAt,failAt}], level, at}. Every video
  // used to start by exploring a dozen mirrors from nothing, cold handshakes included. With
  // this, the first requests of a video go to nodes that were fast a moment ago, and the hover
  // preconnect on the homepage (WP-2) knows where to open sockets.
  // Only the fixed mirror names (upos-*) and speeds are kept: no address, no signature, nothing
  // about the account. B站's per-request ISP edges (cn-*) change with every playinfo and are left
  // out. The page's own scripts can read localStorage on this origin, so nothing personal may
  // ever go into it. level is the thread count 自动线程数 had last (idm-downloader.js), valid for
  // LEVEL_TTL_MS after at; hosts expire after SCORE_TTL_MS.
  const SCORE_KEY = "BTR.cdnScore";
  const SCORE_TTL_MS = 24 * 3600 * 1000;
  const LEVEL_TTL_MS = 30 * 60 * 1000;
  const SCORE_TOP = 8;
  const SCORE_SAVE_MS = 5000;
  const MIRROR_HOST_RE = /^upos-[a-z0-9-]+\.(?:bilivideo\.com|akamaized\.net)$/i;
  function createScoreboard(storage = () => root.localStorage) {
    let data = { v: 1, hosts: [], level: 0, at: 0 };
    let timer = null;
    const store = () => { try { return storage() || null; } catch (_error) { return null; } };
    const fresh = (item, now) => Math.max(item.okAt || 0, item.failAt || 0) > now - SCORE_TTL_MS;
    try {
      const parsed = JSON.parse(store()?.getItem(SCORE_KEY) || "null");
      if (parsed?.v === 1 && Array.isArray(parsed.hosts)) {
        const now = Date.now();
        data = {
          v: 1,
          hosts: parsed.hosts.map((item) => ({ h: String(item?.h || "").toLowerCase(), bps: Math.max(0, Number(item?.bps) || 0), okAt: Math.max(0, Number(item?.okAt) || 0), failAt: Math.max(0, Number(item?.failAt) || 0) }))
            .filter((item) => MIRROR_HOST_RE.test(item.h) && fresh(item, now)).slice(0, SCORE_TOP),
          level: Math.max(0, Math.trunc(Number(parsed.level)) || 0),
          at: Math.max(0, Number(parsed.at) || 0)
        };
      }
    } catch (_error) {}
    function save() {
      clearTimeout(timer);
      timer = null;
      try { store()?.setItem(SCORE_KEY, JSON.stringify({ ...data, at: data.at || Date.now() })); } catch (_error) {}
    }
    function schedule() {
      if (!timer) timer = setTimeout(save, SCORE_SAVE_MS);
    }
    // A page that goes away writes what it learned since the last save.
    try { root.addEventListener?.("pagehide", () => { if (timer) save(); }); } catch (_error) {}
    // Usable means: answered last time it was asked, within the day.
    const usable = (item, now) => fresh(item, now) && item.okAt > (item.failAt || 0);
    function rank() {
      const now = Date.now();
      data.hosts.sort((a, b) => Number(usable(b, now)) - Number(usable(a, now)) || b.bps - a.bps || b.okAt - a.okAt);
      data.hosts = data.hosts.filter((item) => fresh(item, now)).slice(0, SCORE_TOP);
    }
    return Object.freeze({
      // bps: a measured speed (0 for none); ok: the node delivered; failed: it delivered nothing.
      record(host, { bps = 0, ok = false, failed = false } = {}) {
        host = String(host || "").toLowerCase();
        if (!MIRROR_HOST_RE.test(host) || (!ok && !failed)) return;
        const now = Date.now();
        let item = data.hosts.find((entry) => entry.h === host);
        if (!item) data.hosts.push(item = { h: host, bps: 0, okAt: 0, failAt: 0 });
        if (bps > 0) item.bps = item.bps ? Math.round(item.bps * 0.7 + bps * 0.3) : Math.round(bps);
        if (ok) item.okAt = now;
        if (failed) item.failAt = now;
        rank();
        schedule();
      },
      // What is known of a node, for ranking only: stale by design, so it is still re-measured.
      seed(host) {
        const item = data.hosts.find((entry) => entry.h === String(host || "").toLowerCase());
        return item && usable(item, Date.now()) ? { bps: item.bps, okAt: item.okAt } : null;
      },
      // The best usable nodes; allowed(host) narrows them to the CDN mode in force.
      top(count = 2, allowed = null) {
        const now = Date.now();
        return data.hosts.filter((item) => usable(item, now) && (!allowed || allowed(item.h))).slice(0, Math.max(0, count)).map((item) => item.h);
      },
      // The last thread count of 自动线程数 while it is recent, otherwise 0.
      level() { return data.level > 0 && Date.now() - data.at < LEVEL_TTL_MS ? data.level : 0; },
      setLevel(threads) {
        const value = Math.max(0, Math.trunc(Number(threads)) || 0);
        data.at = Date.now();
        if (value === data.level) return;
        data.level = value;
        schedule();
      },
      flush: save,
      snapshot: () => JSON.parse(JSON.stringify(data))
    });
  }
  const scoreboard = createScoreboard();

  // Which mirror names a CDN mode allows (custom: the servers picked by hand).
  function modeAllows(mode, customHosts = []) {
    const custom = customServers(mode, customHosts);
    if (custom.length) return (host) => custom.includes(host);
    if (mode === "mainland") return (host) => MAINLAND_HOSTS.includes(host);
    if (mode === "overseas") return (host) => OVERSEAS_HOSTS.includes(host);
    return () => true;
  }

  // How long a measured speed counts. A node in use is measured again with every segment; one
  // that was left out for being slow goes back to the untested ones after this, and gets
  // another try through the exploration slot.
  const MEASUREMENT_TTL_MS = 90000;
  // A media range goes to at most this many nodes (fewer, warmer connections: the start of a
  // video was spread over a dozen mirrors, most of them cold).
  const RANGE_MAX_HOSTS = 4;
  // The first request of a track (init + index) races this many addresses, staggered, and as
  // many more only when none of them has answered after about a second (idm-downloader.js).
  const STARTUP_RACE = 3;

  function createResolver(representation, getMode, bans = null, getCustomHosts = null, board = scoreboard) {
    const health = new Map();
    // What is known about a node's speed, per node and file, without the query. An address
    // with a fresh signature is the same route, so it starts with what its predecessor
    // measured. Failures are not kept here: those belong to the address they happened on.
    const routes = new Map();
    const routeKeys = new Map();
    const routeOf = (url) => {
      let key = routeKeys.get(url);
      if (!key) {
        try {
          const parsed = new URL(url);
          key = `${parsed.host}${parsed.pathname}`;
        } catch (_error) { key = String(url); }
        if (routeKeys.size > 512) routeKeys.clear();
        routeKeys.set(url, key);
      }
      return key;
    };
    // A node this page has not used yet starts from what the scoreboard keeps of it: ranked by
    // that, but stale (lastMeasuredAt 0), so it is measured again before it carries weight.
    const measurement = (url) => {
      const own = routes.get(routeOf(url));
      if (own) return own;
      const seeded = board?.seed(hostOf(url));
      return seeded ? { lastSuccessAt: seeded.okAt, lastMeasuredAt: 0, bps: seeded.bps, seeded: true } : null;
    };
    // Proven on this page: it answered one of this file's requests.
    const proven = (url) => Boolean(routes.get(routeOf(url))?.lastSuccessAt);
    // Only a transfer long enough to measure a speed renews it. The short tail of a resumed
    // piece proves the node works, and must not keep an old speed alive for ever.
    const measuredNow = (url, now = Date.now()) => {
      const item = measurement(url);
      return Boolean(item?.lastMeasuredAt) && now - item.lastMeasuredAt < MEASUREMENT_TTL_MS;
    };
    const bySpeed = (a, b) => {
      const am = measurement(a) || {};
      const bm = measurement(b) || {};
      return Number(Boolean(bm.lastSuccessAt)) - Number(Boolean(am.lastSuccessAt)) || (bm.bps || 0) - (am.bps || 0);
    };
    let cursor = 0;
    let rangeCursor = 0;

    function allUrls() {
      return representationUrls(representation, getMode?.(), getCustomHosts?.() || []);
    }

    // Banned nodes, addresses and node/address pairs are left out. If everything is banned,
    // keep using the full list rather than leaving the video with no download address at all.
    function unbanned(list) {
      if (!bans) return list;
      const allowed = list.filter(bans.allows);
      return allowed.length ? allowed : list;
    }

    function urls() {
      return unbanned(allUrls());
    }

    function ordered(pieceIndex = 0, exclude = new Set()) {
      const now = Date.now();
      const candidates = urls().filter((url) => !exclude.has(url));
      const available = candidates.filter((url) => (health.get(url)?.blockedUntil || 0) <= now);
      const pool = available.length ? available : candidates;
      if (!pool.length) return [];
      const offset = (cursor + pieceIndex) % pool.length;
      const rotated = pool.slice(offset).concat(pool.slice(0, offset));
      cursor = (cursor + 1) % pool.length;
      return rotated;
    }

    // The nodes a media range is spread over. Nodes that delivered (measured now, or known from
    // an earlier answer: the header race's winner, the scoreboard) carry it in speed order; the
    // downloader gives the fast ones the larger share. Only when options.explore is on (the
    // player has a comfortable buffer, ahead >= 15 s) one node nobody has heard from rides along,
    // and the downloader gives it a single trial piece: routes change, so a node left out once
    // is not left out for good, but the start of a video is no time to find out. A range never
    // goes to fewer than two nodes when there are two (no rescue otherwise), nor to more than
    // options.maxHosts (RANGE_MAX_HOSTS by default; three while a video starts).
    // The first range used to go to every node of the mode at once, ~13 in 自动, most of them
    // cold; four ranges more explored them.
    function rangeCandidates(options = {}) {
      const now = Date.now();
      const pool = urls()
        .filter((url) => (health.get(url)?.blockedUntil || 0) <= now)
        .sort(bySpeed);
      if (!pool.length) return urls();
      const width = Math.min(Math.max(2, Math.trunc(Number(options.maxHosts)) || RANGE_MAX_HOSTS), pool.length);
      // Nodes that answered on this page come before nodes only the scoreboard knows: a seeded
      // speed is from another page, maybe another network, and must not push the node that
      // just delivered this file's index out of a three-node start. Seeded speeds only order
      // the seeded nodes among themselves.
      const proven = pool.filter((url) => measuredNow(url, now) || routes.get(routeOf(url))?.lastSuccessAt);
      const seeded = pool.filter((url) => !proven.includes(url) && measurement(url)?.lastSuccessAt);
      const known = [...proven, ...seeded];
      const unknown = pool.filter((url) => !known.includes(url));
      const explore = options.explore !== false && unknown.length > 0;
      const selected = known.slice(0, width - (explore ? 1 : 0));
      if (explore) {
        selected.push(unknown[rangeCursor % unknown.length]);
        rangeCursor = (rangeCursor + 1) % 4096;
      }
      for (const url of pool) {
        if (selected.length >= Math.min(2, width)) break;
        if (!selected.includes(url)) selected.push(url);
      }
      return selected;
    }

    // The first request of a track: Bilibili's own addresses for this file (its baseUrl and
    // backupUrl, the nodes the playinfo itself picked, usually warm and preconnected), and the
    // best node the scoreboard knows, STARTUP_RACE of them; then the rest, which the downloader
    // only starts when none of these has answered for about a second. The custom mode keeps to
    // the picked servers.
    function startupCandidates() {
      const now = Date.now();
      const primary = representation?.baseUrl || representation?.base_url;
      const backup = representation?.backupUrl || representation?.backup_url || representation?.backup_url_list || [];
      const mode = getMode?.();
      const custom = customServers(mode, getCustomHosts?.());
      const originals = custom.length ? [] : [primary, ...(Array.isArray(backup) ? backup : [])]
        .map(safeMediaUrl)
        .filter(Boolean);
      const all = allUrls();
      const allows = modeAllows(mode, getCustomHosts?.() || []);
      const best = (board?.top(SCORE_TOP, allows) || [])
        .map((host) => all.find((url) => hostOf(url) === host))
        .filter(Boolean);
      const first = [...originals.slice(0, STARTUP_RACE - (best.length ? 1 : 0)), ...best.slice(0, 1)];
      const rest = all.slice().sort(bySpeed);
      const candidates = unbanned([...first, ...originals, ...rest]
        .filter((url, index, list) => list.indexOf(url) === index))
        .filter((url) => (health.get(url)?.blockedUntil || 0) <= now);
      return candidates.slice(0, STARTUP_RACE * 2);
    }

    function rescueCandidates() {
      const now = Date.now();
      return urls()
        .filter((url) => (health.get(url)?.blockedUntil || 0) <= now)
        .sort(bySpeed);
    }

    function success(url, bps) {
      bans?.success?.(url);
      const old = measurement(url) || {};
      const now = Date.now();
      const measured = bps > 0;
      board?.record(hostOf(url), { bps: measured ? bps : 0, ok: true });
      health.set(url, { failures: 0, blockedUntil: 0, lastSuccessAt: now });
      routes.set(routeOf(url), {
        lastSuccessAt: now,
        // No speed comes with a transfer too short to measure one; the last one stays, and
        // keeps its age.
        lastMeasuredAt: measured ? now : old.lastMeasuredAt || 0,
        bps: !measured ? old.bps || 0 : old.bps ? old.bps * 0.65 + bps * 0.35 : bps
      });
    }

    // The speed of a transfer that was cut off before its end. It says how fast the node is
    // and nothing more: the address has not proven itself, and earlier failures stay.
    function sample(url, bps) {
      if (!(bps > 0)) return;
      const old = measurement(url) || {};
      routes.set(routeOf(url), {
        lastSuccessAt: old.lastSuccessAt || 0,
        lastMeasuredAt: Date.now(),
        bps: old.bps ? old.bps * 0.65 + bps * 0.35 : bps
      });
    }

    function retryAfter(url) { return Math.max(0, (health.get(url)?.retryUntil || 0) - Date.now()); }

    function failure(url, error, receivedBytes = 0) {
      if (error?.name === "AbortError") return;
      if (![412, 429].includes(error?.status)) bans?.record(url, receivedBytes, error);
      // A node that sent nothing at all (down, unreachable, timed out) counts against it on
      // later pages; a refused address (4xx) says nothing about the node.
      const status = Number(error?.status) || 0;
      if (!(Number(receivedBytes) > 0) && !(status >= 400 && status < 500)) board?.record(hostOf(url), { failed: true });
      const old = health.get(url) || {};
      const failures = (old.failures || 0) + 1;
      health.set(url, {
        ...old,
        failures,
        retryUntil: [412,429].includes(error?.status) ? Date.now() + Math.max(3000, Math.min(60000, Number(error.retryAfterMs) || 6000)) : 0,
        blockedUntil: Date.now() + Math.max(Math.min(60000, Number(error.retryAfterMs) || 0), Math.min(60000, 3000 * (2 ** Math.min(failures, 4))))
      });
    }

    function status() {
      const now = Date.now();
      // A refused address says nothing about its node, so it is left out of the node list.
      const all = allUrls();
      const usable = bans?.allowsAddress ? all.filter(bans.allowsAddress) : all;
      return (usable.length ? usable : all).map((url) => {
        const item = health.get(url) || {};
        const nodeBanned = bans && !(bans.allowsNode ? bans.allowsNode(url) : bans.allows(url));
        return {
          host: new URL(url).hostname,
          state: nodeBanned ? "banned" : (item.blockedUntil || 0) > now ? "blocked" : measurement(url)?.lastSuccessAt ? "healthy" : "untested",
          bps: measurement(url)?.bps || 0
        };
      });
    }

    const allows = (url) => !bans || bans.allows(url);
    // The measured download speed of an address, for weighting piece assignments. 0 when
    // there is none or it has gone stale.
    const speed = (url) => (measuredNow(url) ? measurement(url)?.bps || 0 : 0);
    return Object.freeze({ allows, retryAfter, failure, ordered, proven, rangeCandidates, rescueCandidates, sample, speed, startupCandidates, status, success, urls });
  }

  root.__BILI_CDN_RESOLVER_FACTORY__ = Object.freeze({
    GLOBAL_HOSTS,
    MAINLAND_HOSTS,
    OVERSEAS_HOSTS,
    createBanList,
    createResolver,
    createScoreboard,
    isAkamaiUrl,
    isRelayUrl,
    modeAllows,
    representationUrls,
    scoreboard,
    swapOrdinaryHost
  });
})(globalThis);
