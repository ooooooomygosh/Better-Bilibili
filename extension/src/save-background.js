/* 保存 — service worker side (loaded with importScripts from service-worker.js).
 *
 * A page asks with `save-start` {job}. Files that already are what the reader wants go straight to chrome.downloads;
 * everything else is made in ui/workshop.html (offscreen) and then handed to chrome.downloads as a blob: address. The
 * page hears `save-progress` {id, phase, done, bytes?, total?, state, error?, file?}. What is going on is kept in
 * storage.session, because this worker may be stopped and started again in the middle of it. */
(function () {
  'use strict';
  if (self.__BTR_SAVE_BG__ || typeof chrome === 'undefined' || !chrome.runtime?.onMessage) return;
  self.__BTR_SAVE_BG__ = true;
  if (!self.__BTR_SAVE_CORE__) importScripts('save-core.js');
  const core = self.__BTR_SAVE_CORE__, PAGE = 'ui/workshop.html', KEY = 'btrSaves', MENU = 'btr-save-';

  /* ---------- what is going on ---------- */
  let saves = null, writing = Promise.resolve();
  async function all() { return saves ||= (async () => (await chrome.storage.session.get(KEY))[KEY] || {})(); }
  function keep() { writing = writing.then(async () => chrome.storage.session.set({[KEY]: await all()})).catch(() => {}); return writing; }
  function tell(save, message) {
    if (!Number.isInteger(save?.tab)) return;
    chrome.tabs.sendMessage(save.tab, {type: 'save-progress', id: save.id, ...message}, {frameId: save.frame || 0}).catch(() => {});
  }

  /* ---------- the workshop ---------- */
  const toShop = m => chrome.runtime.sendMessage(m).catch(() => null);
  let opening = null;
  async function isOpen() {
    if (!chrome.runtime.getContexts) return !!(await toShop({type: 'workshop-ping'}));
    return (await chrome.runtime.getContexts({contextTypes: ['OFFSCREEN_DOCUMENT']})).length > 0;
  }
  function openShop() {
    return opening ||= (async () => {
      if (await isOpen()) return;
      await chrome.offscreen.createDocument({url: PAGE, reasons: ['BLOBS'], justification: '把视频的画面和声音合成一个文件，或者做成 GIF。'});
    })().finally(() => { opening = null; });
  }
  async function closeShop() {
    const left = Object.values(await all()).some(s => s.shop);
    if (left || opening || !chrome.offscreen) return;
    const r = await toShop({type: 'workshop-ping'});
    if (r && !r.left && !opening && !Object.values(await all()).some(s => s.shop)) await chrome.offscreen.closeDocument().catch(() => {});
  }
  /** B 站's video servers want to be asked from bilibili.com. Only this extension's own requests carry the header. */
  async function introduce() {
    await chrome.declarativeNetRequest?.updateSessionRules({removeRuleIds: [7101], addRules: [{
      id: 7101, priority: 1,
      condition: {initiatorDomains: [chrome.runtime.id], requestDomains: ['bilivideo.com', 'bilivideo.cn', 'akamaized.net', 'hdslb.com'], resourceTypes: ['xmlhttprequest', 'other']},
      action: {type: 'modifyHeaders', requestHeaders: [{header: 'referer', operation: 'set', value: 'https://www.bilibili.com/'}, {header: 'origin', operation: 'remove'}]}
    }]}).catch(e => console.warn('BiliThrottle: save', e));
  }

  /* ---------- a save ---------- */
  const options = async () => core.settings(await chrome.storage.sync.get(core.defaults));
  async function toDisk(save, url) {
    if (save.writing || save.download != null || save.ended) return;
    save.writing = true;
    const s = await options();
    if (save.ended) return;
    const id = await chrome.downloads.download({url, filename: core.pathOf(save.job, s), conflictAction: 'uniquify', saveAs: s.saveAsk});
    if (save.ended) { await chrome.downloads.cancel(id).catch(() => {}); return; }
    save.download = id;
    delete save.writing;
    await keep();
    watch(save);
  }
  async function start(raw, sender) {
    const job = core.cleanJob(raw);
    if (!job) return {ok: false, error: '这个存不了。'};
    // Only the output name and destination survive a service worker restart.
    // Keep article text, subtitle payloads and media URLs out of session storage.
    const id = crypto.randomUUID(), shop = job.kind !== 'file' || job.src.type !== 'url';
    const save = {id, tab: sender.tab?.id, frame: sender.frameId, job: {name: job.name, kind: job.kind, ext: job.ext}, shop};
    (await all())[id] = save;
    await keep();
    try {
      if (!shop) await toDisk(save, job.src.url);
      else {
        await Promise.all([openShop(), introduce()]);
        const r = await toShop({type: 'workshop-run', id, job});
        if (!r?.ok) throw new Error('workshop');
      }
      return {ok: true, id};
    } catch (e) {
      await finish(save);
      return {ok: false, error: /user cancel/i.test(String(e?.message)) ? '' : '没能开始，再试一次。'};
    }
  }
  async function finish(save, message) {
    if (save.ended) return;
    save.ended = true;
    const list = await all();
    delete list[save.id];
    if (message) tell(save, message);
    await keep();
    if (save.shop) { await toShop({type: 'workshop-drop', id: save.id}); setTimeout(closeShop, 1500); }
  }
  async function cancel(id) {
    const save = (await all())[id];
    if (!save) return;
    const done = finish(save, {state: 'cancelled'});
    if (save.download != null) await chrome.downloads.cancel(save.download).catch(() => {});
    await done;
  }

  const REASON = {USER_CANCELED: '', FILE_NO_SPACE: '磁盘满了。', FILE_ACCESS_DENIED: '没有写入这个文件夹的权限。', FILE_NAME_TOO_LONG: '文件名太长。', SERVER_FORBIDDEN: '服务器不让取这个文件，刷新页面再试。', SERVER_UNAUTHORIZED: '服务器不让取这个文件，刷新页面再试。', SERVER_BAD_CONTENT: '这个文件已经不在了，刷新页面再试。'};
  async function onDisk(save) {
    const [d] = await chrome.downloads.search({id: save.download}).catch(() => []);
    if (save.ended) return true;
    if (!d) { await finish(save, {state: 'error', error: '没存成，再试一次。'}); return true; }
    if (d.state === 'complete') { await finish(save, {state: 'done', file: d.filename, size: d.fileSize, download: d.id}); return true; }
    if (d.state === 'interrupted') { const text = REASON[d.error] ?? '下载中断了，再试一次。'; await finish(save, text ? {state: 'error', error: text} : {state: 'cancelled'}); return true; }
    tell(save, {state: 'running', phase: save.shop ? 'write' : 'fetch', done: d.totalBytes > 0 ? d.bytesReceived / d.totalBytes : 0, bytes: d.bytesReceived, total: Math.max(0, d.totalBytes)});
    return false;
  }
  // chrome.downloads tells the end, not the way there: look twice a second while a direct download runs.
  const watching = new Set();
  async function watch(save) {
    if (watching.has(save.id)) return;
    watching.add(save.id);
    try { while ((await all())[save.id] && !(await onDisk(save))) await new Promise(r => setTimeout(r, 500)); } finally { watching.delete(save.id); }
  }
  chrome.downloads?.onChanged.addListener(async d => {
    if (!d.state) return;
    const save = Object.values(await all()).find(s => s.download === d.id);
    if (save) { if (watching.has(save.id)) return; onDisk(save); }
  });

  chrome.runtime.onMessage.addListener((m, sender, reply) => {
    if (typeof m?.type !== 'string' || sender.id !== chrome.runtime.id) return false;
    if (m.type === 'save-start') { start(m.job, sender).then(reply, () => reply({ok: false, error: '没能开始，再试一次。'})); return true; }
    if (m.type === 'save-cancel') { cancel(String(m.id)).then(() => reply({ok: true})); return true; }
    // The popup's 保存本页视频 and the site player's menu.
    if (m.type === 'save-page') {
      const ours = String(sender.url || '').startsWith(chrome.runtime.getURL('ui/')), tab = ours ? m.tab : sender.tab?.id, what = m.what === 'gif' ? 'gif' : 'video';
      if (!Number.isInteger(tab)) { reply({ok: false}); return false; }
      (ours && m.bili ? chrome.tabs.sendMessage(tab, {type: 'save-open', tab: what}) : openPanel(tab, ours ? undefined : sender.frameId || 0, what))
        .then(() => reply({ok: true}), e => { console.warn('BiliThrottle: save', e); reply({ok: false}); });
      return true;
    }
    if (m.type === 'save-show') { if (Number.isInteger(m.download)) chrome.downloads.show(m.download); return false; }
    // The pipeline itself, for a site whose servers answer only to its own pages (save-client.js runs it there).
    if (m.type === 'save-tools' && Number.isInteger(sender.tab?.id)) {
      chrome.scripting.executeScript({target: {tabId: sender.tab.id, frameIds: [sender.frameId || 0]}, files: ['src/sidx.js', 'src/universal-stream-core.js', 'src/media-mp4.js', 'src/media-ts.js', 'src/media-gif.js', 'src/save-core.js', 'src/save-work.js']})
        .then(() => reply({ok: true}), () => reply({ok: false}));
      return true;
    }
    if (sender.tab || !m.type.startsWith('workshop-') || !String(sender.url || '').startsWith(chrome.runtime.getURL(PAGE))) return false;
    all().then(async list => {
      const save = list[m.id];
      if (!save || save.ended) { toShop({type: 'workshop-drop', id: m.id}); return; }
      if (m.type === 'workshop-progress') tell(save, {state: 'running', phase: m.phase, done: m.done, bytes: m.bytes, total: m.total});
      else if (m.type === 'workshop-failed') finish(save, m.error ? {state: 'error', error: m.error} : {state: 'cancelled'});
      else if (m.type === 'workshop-done') toDisk(save, m.url).catch(() => finish(save, {state: 'error', error: '没能写入下载文件夹。'}));
    });
    return false;
  });

  /* ---------- right click ---------- */
  // On any page: a picture as PNG or JPG (many sites serve only WebP or AVIF), and the page's video. The click itself
  // gives this extension that one page, for that moment.
  const WEB = ['http://*/*', 'https://*/*'];
  const ITEMS = [
    {id: `${MENU}png`, title: '图片存为 PNG', contexts: ['image']},
    {id: `${MENU}jpg`, title: '图片存为 JPG', contexts: ['image']},
    {id: `${MENU}video`, title: '保存视频…', contexts: ['video']},
    {id: `${MENU}gif`, title: '录一段 GIF…', contexts: ['video']},
    // Answered in reader-background.js. The only item on a plain page, so it stands in the menu itself.
    {id: 'btr-reader', title: '阅读模式', contexts: ['page']}
  ];
  function menus() {
    chrome.contextMenus?.removeAll(() => { for (const i of ITEMS) chrome.contextMenus.create({...i, documentUrlPatterns: WEB}, () => void chrome.runtime.lastError); });
  }
  chrome.runtime.onInstalled.addListener(menus);
  chrome.runtime.onStartup.addListener(menus);

  const PANEL = ['src/universal-stream-core.js', 'src/save-core.js', 'src/save-client.js', 'src/save-panel.js', 'src/save-web.js'];
  /** The frame whose video is the biggest: many pages put their player in a frame. */
  async function frameWithVideo(tabId) {
    const found = await chrome.scripting.executeScript({target: {tabId, allFrames: true}, func: () => Math.max(0, ...[...document.querySelectorAll('video')].map(v => v.clientWidth * v.clientHeight))}).catch(() => []);
    return found.filter(f => f.result > 0).sort((a, b) => b.result - a.result)[0]?.frameId || 0;
  }
  /** Opens the save panel in a page that has no script of ours. Needs access to the page: a click on the icon or the menu. */
  async function openPanel(tab, frame, tabName, at) {
    const target = {tabId: tab, frameIds: [frame ?? await frameWithVideo(tab)]};
    await chrome.scripting.executeScript({target, files: PANEL});
    await chrome.scripting.executeScript({target, func: (t, s) => globalThis.__BTR_SAVE_WEB__?.open(t, s), args: [tabName, at || '']});
  }
  chrome.contextMenus?.onClicked.addListener(async (info, tab) => {
    const what = String(info.menuItemId).startsWith(MENU) ? String(info.menuItemId).slice(MENU.length) : '';
    if (!what || !Number.isInteger(tab?.id)) return;
    try {
      if (what === 'png' || what === 'jpg') {
        await chrome.scripting.executeScript({target: {tabId: tab.id, frameIds: [info.frameId || 0]}, files: ['src/save-core.js', 'src/save-client.js']});
        await chrome.scripting.executeScript({target: {tabId: tab.id, frameIds: [info.frameId || 0]}, func: (u, t) => globalThis.__BTR_SAVE__?.image(u, t), args: [info.srcUrl || '', what]});
      } else if (/^https:\/\/www\.bilibili\.com\//.test(tab.url || '')) chrome.tabs.sendMessage(tab.id, {type: 'save-open', tab: what === 'gif' ? 'gif' : 'video'}).catch(() => {});
      else await openPanel(tab.id, info.frameId, what === 'gif' ? 'gif' : 'video', info.srcUrl);
    } catch (e) { console.warn('BiliThrottle: save', e); }
  });
})();
