/* 通用播放器 — service worker side (loaded with importScripts from service-worker.js).
 *
 * Sites are opted in one by one, shared with 通用视频加速: chrome.storage.sync `universalSites` (origins) and
 * `universalSiteFlags[origin] = {accel, player}`; the player runs where `player !== false`. Only the tiny
 * vp-boot.js is registered on those sites. It asks for the rest (`vp-load`) when a page really has a video, and the
 * worker injects the named part into that frame: pages without video pay for one small script, and the heavy parts
 * (WebGL, speech, multi-view) arrive on first use.
 *
 * VP_SCRIPTS has the same shape as universal-background.js's UNIVERSAL_SCRIPTS. When that file is loaded first,
 * our entry joins its list and its reconcile() registers both; otherwise this file registers its own entry.
 */
(function () {
  'use strict';
  if (self.__BTR_VP_BG__ || typeof chrome === 'undefined' || !chrome.runtime?.onMessage) return;
  self.__BTR_VP_BG__ = true;

  // matchOriginAsFallback: players often sit in about:srcdoc / blob: frames of the site (MDN's examples, embed builders).
  const VP_SCRIPTS = [{id: 'player', js: ['src/vp-boot.js'], world: 'ISOLATED', allFrames: true, runAt: 'document_idle', flag: 'player', matchOriginAsFallback: true}];
  self.VP_SCRIPTS = VP_SCRIPTS;
  // Parts injected on demand into the frame that asked. Order matters: each file reads the globals of the ones before it.
  const PARTS = Object.freeze({
    ui: ['src/vp-core.js', 'src/vp-style.js', 'src/vp-ui.js'],
    sr: ['src/vp-sr-core.js', 'src/vp-sr.js'],
    asr: ['src/vp-asr.js'],
    multi: ['src/vp-multi-core.js', 'src/vp-multi.js'],
    strip: ['src/vp-strip.js']
  });
  self.VP_PARTS = PARTS;

  const shared = Array.isArray(self.UNIVERSAL_SCRIPTS);
  if (shared) { for (const s of VP_SCRIPTS) if (!self.UNIVERSAL_SCRIPTS.some(u => u.id === s.id)) self.UNIVERSAL_SCRIPTS.push(s); }

  /* ---------- own registration (only when universal-background.js is not there) ---------- */
  const PREFIX = 'btr-vp:';
  const originOf = o => { try { const u = new URL(o); return /^https?:$/.test(u.protocol) && !/(^|\.)bilibili\.com$/i.test(u.hostname) ? u.origin : ''; } catch (_) { return ''; } };
  const patternOf = origin => `${origin}/*`;
  let chain = Promise.resolve();
  function reconcile(refresh) {
    if (shared || !chrome.scripting?.registerContentScripts) return chain;
    chain = chain.then(async () => {
      const s = await chrome.storage.sync.get({universalSites: [], universalSiteFlags: {}});
      const flags = s.universalSiteFlags && typeof s.universalSiteFlags === 'object' ? s.universalSiteFlags : {};
      const want = new Map();
      for (const origin of [...new Set((Array.isArray(s.universalSites) ? s.universalSites : []).map(originOf).filter(Boolean))]) {
        let ok = false;
        try { ok = await chrome.permissions.contains({origins: [patternOf(origin)]}); } catch (_) {}
        if (!ok) continue;
        for (const script of VP_SCRIPTS) {
          if (script.flag && (flags[origin] || {})[script.flag] === false) continue;
          const id = `${PREFIX}${script.id}:${origin}`;
          want.set(id, {id, matches: [patternOf(origin)], js: script.js, world: script.world, allFrames: script.allFrames, runAt: script.runAt, persistAcrossSessions: true,
            ...(script.matchOriginAsFallback ? {matchOriginAsFallback: true} : {})});
        }
      }
      const have = (await chrome.scripting.getRegisteredContentScripts()).filter(r => r.id.startsWith(PREFIX));
      const stale = have.filter(r => refresh || !want.has(r.id)).map(r => r.id);
      if (stale.length) await chrome.scripting.unregisterContentScripts({ids: stale});
      const present = new Set(have.map(r => r.id).filter(id => !stale.includes(id)));
      const add = [...want.values()].filter(r => !present.has(r.id));
      if (add.length) await chrome.scripting.registerContentScripts(add);
    }).catch(e => console.warn('BiliThrottle: player sites', e));
    return chain;
  }
  if (!shared && chrome.scripting?.registerContentScripts) {
    chrome.runtime.onInstalled.addListener(() => reconcile(true));
    chrome.runtime.onStartup.addListener(() => reconcile(false));
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area === 'sync' && (changes.universalSites || changes.universalSiteFlags)) reconcile(false);
    });
    chrome.permissions.onAdded?.addListener(() => reconcile(false));
    chrome.permissions.onRemoved?.addListener(() => reconcile(false));
  }

  /* ---------- messages ---------- */
  const own = sender => sender?.id === chrome.runtime.id;
  const fromExtensionPage = sender => own(sender) && String(sender.url || '').startsWith(chrome.runtime.getURL(''));
  const clip = (v, n) => (typeof v === 'string' ? v.slice(0, n) : '');

  async function load(msg, sender) {
    const files = PARTS[msg.part];
    if (!files || !Number.isInteger(sender.tab?.id)) return {ok: false, error: '不认识的部分。'};
    // sender.origin covers about:srcdoc and blob: frames, whose URL has no origin of its own.
    if (originOf(sender.origin || sender.url || '') === '') return {ok: false, error: '这个页面不能用。'};
    await chrome.scripting.executeScript({target: {tabId: sender.tab.id, frameIds: [sender.frameId || 0]}, files, world: 'ISOLATED'});
    return {ok: true};
  }

  /** Translate subtitle lines to Chinese with the user's chat model (AI 助手 settings). Lines keep their times. */
  async function translate(msg) {
    const quick = self.__BTR_AI_QUICK__;
    if (typeof quick !== 'function') return {ok: false, error: 'AI 助手没有加载。'};
    const lines = (Array.isArray(msg.lines) ? msg.lines : []).slice(0, 120).map(l => clip(String(l ?? ''), 400));
    if (!lines.length) return {ok: true, lines: []};
    const prompt = {
      system: '你是字幕翻译。把每一行翻译成自然、简洁的简体中文口语。已经是中文的行原样保留（繁体转简体）。',
      messages: [{role: 'user', content: `逐行翻译，输出 JSON 数组，长度必须是 ${lines.length}，只输出数组：\n${JSON.stringify(lines)}`}]
    };
    try {
      const raw = await quick(prompt, AbortSignal.timeout(60000));
      const m = String(raw).match(/\[[\s\S]*\]/);
      const out = m ? JSON.parse(m[0]) : null;
      if (!Array.isArray(out)) return {ok: false, error: '模型没有按格式返回译文。'};
      return {ok: true, lines: lines.map((_, i) => clip(String(out[i] ?? ''), 400))};
    } catch (e) {
      return {ok: false, code: e?.code || 'error', error: String(e?.message || e)};
    }
  }

  chrome.runtime.onMessage.addListener((msg, sender, reply) => {
    if (typeof msg?.type !== 'string' || !msg.type.startsWith('vp-') || !own(sender)) return false;
    let job;
    switch (msg.type) {
      case 'vp-load': job = load(msg, sender); break;
      case 'vp-translate': job = translate(msg); break;
      case 'vp-open-multiview': job = chrome.tabs.create({url: chrome.runtime.getURL('ui/multiview.html')}).then(() => ({ok: true})); break;
      case 'vp-open-ai-settings': job = chrome.tabs.create({url: chrome.runtime.getURL('ui/ai.html#asr')}).then(() => ({ok: true})); break;
      case 'vp-reconcile': if (!fromExtensionPage(sender)) return false; job = reconcile(false).then(() => ({ok: true})); break;
      default: return false;
    }
    Promise.resolve(job).then(reply, e => reply({ok: false, error: String(e?.message || e)}));
    return true;
  });
})();
