/* 阅读模式 and 存文章, service worker side (loaded with importScripts from service-worker.js).
 *
 * Opened from the popup, the page's right-click menu or the shortcut: that click is what gives this extension the page
 * (activeTab), and the grant lasts while the tab stays on the same site, so the next chapter opens as text as well. A site
 * switched to 自动进入阅读模式 has the same files registered (universal-background.js) and needs none of this. */
(function () {
  'use strict';
  if (self.__BTR_READER_BG__ || typeof chrome === 'undefined' || !chrome.scripting || !chrome.runtime?.onMessage) return;
  self.__BTR_READER_BG__ = true;
  if (!self.__BTR_READER_CORE__) importScripts('reader-core.js');
  if (!self.__BTR_SAVE_CORE__) importScripts('save-core.js');
  const FILES = ['src/web-core.js', 'src/save-core.js', 'src/save-client.js', 'src/reader-core.js', 'src/reader-doc.js', 'src/reader.js'];
  const ENTRY = ['src/reader-core.js', 'src/reader-entry.js'];
  self.UNIVERSAL_SCRIPTS?.push({id: 'reader-button', js: ENTRY, world: 'ISOLATED', allFrames: false, runAt: 'document_idle', live: true, when: (f, origin) => f.readerButton ?? !self.__BTR_UNIVERSAL_CORE__?.isX(origin)});
  const save = self.__BTR_SAVE_CORE__, pause = ms => new Promise(ok => setTimeout(ok, ms));
  self.UNIVERSAL_SCRIPTS?.push({id: 'reader', js: [...FILES, 'src/reader-boot.js'], world: 'ISOLATED', allFrames: false, runAt: 'document_start', live: true, when: f => f.reader === true});

  /** `what`: 'toggle' the reader, or save the page's text: 'md' alone, 'all' with its pictures, 'save' whichever fits. */
  async function run(tabId, what) {
    const target = {tabId};
    await chrome.scripting.executeScript({target, files: what === 'toggle' ? [...FILES, 'src/reader-entry.js'] : FILES});
    await chrome.scripting.executeScript({target, func: w => { const r = globalThis.__BTR_READER__; if (w === 'toggle') r?.toggle(); else r?.keep(w); }, args: [what]});
  }

  /** The reader is turning the page: as soon as the new one is there, cover it and open the text. */
  async function next(tabId, title, origin, previous) {
    const target = {tabId}, end = Date.now() + 15000;
    for (let attempt = 0; Date.now() < end; attempt++) {
      await pause(attempt < 8 ? 50 : attempt < 18 ? 125 : 400);
      // Target only the next document of this site, even if another navigation races this one.
      const [r] = await chrome.scripting.executeScript({target, injectImmediately: true, func: () => ({site: location.origin, ready: !!globalThis.__BTR_READER__})}).catch(() => []);
      if (!r || r.documentId === previous) continue;
      if (r.result?.site !== origin || r.result.ready) return;
      const dest = {tabId, documentIds: [r.documentId]};
      await chrome.scripting.executeScript({target: dest, injectImmediately: true, files: [...FILES, 'src/reader-entry.js']});
      await chrome.scripting.executeScript({target: dest, injectImmediately: true, func: t => { globalThis.__BTR_READER__?.open({auto: true, turned: true, title: t}); }, args: [title]});
      return;
    }
  }

  /* ---------- an article with its pictures ---------- */
  const text64 = s => { const b = new TextEncoder().encode(s); let out = ''; for (let i = 0; i < b.length; i += 8192) out += String.fromCharCode(...b.subarray(i, i + 8192)); return btoa(out); };
  async function ended(id) {
    for (const end = Date.now() + 90000; Date.now() < end; await pause(200)) {
      const [d] = await chrome.downloads.search({id});
      if (!d || d.state === 'interrupted') return false;
      if (d.state === 'complete') return true;
    }
    await chrome.downloads.cancel(id).catch(() => {});
    return false;
  }
  async function folder(m) {
    const {saveFolder} = save.settings(await chrome.storage.sync.get(save.defaults)), dir = `${saveFolder ? '哔哩节流阀/' : ''}${save.fileName(m.name, '文章')}`;
    const files = (Array.isArray(m.files) ? m.files : []).filter(f => /^https?:\/\//.test(f?.url) && /^\d{2,4}\.[a-z]{3,4}$/.test(f?.name)).slice(0, 400);
    let text = String(m.text || ''), missed = 0;
    const queue = [...files], one = async () => {
      for (let f; (f = queue.shift());) {
        const id = await chrome.downloads.download({url: f.url, filename: `${dir}/图片/${f.name}`, conflictAction: 'overwrite', saveAs: false}).catch(() => null);
        if (id != null && await ended(id)) continue;
        // A picture that cannot be had keeps its address.
        missed++; text = text.replaceAll(`](图片/${f.name})`, () => `](${f.url.replace(/[()\s]/g, c => encodeURIComponent(c).replace('(', '%28').replace(')', '%29'))})`);
      }
    };
    await Promise.all([one(), one(), one(), one()]);
    const download = await chrome.downloads.download({url: `data:text/markdown;charset=utf-8;base64,${text64(text)}`, filename: `${dir}/${save.fileName(m.name, '文章')}.md`, conflictAction: 'uniquify', saveAs: false});
    if (!await ended(download)) throw new Error('markdown');
    return {ok: true, missed, download};
  }

  /** 自动打开: asked for in the reader itself. The browser puts its own question about the site, and takes it only in the
   * moment of the click: nothing may be waited for before it. A site already allowed is not asked about again. */
  async function always(m, sender) {
    const site = self.BTR_SITES, origin = site?.origin(sender.origin || sender.url || '');
    if (!origin) return {ok: false};
    if (m.on && !await chrome.permissions.request({origins: [site.pattern(origin)]})) return {ok: false, refused: true};
    await site.flag(origin, m.type === 'reader-button' ? 'readerButton' : 'reader', m.on === true);
    return {ok: true};
  }

  /* Optional Microsoft Translator. Only this worker sees the key during translation.
   * The reader opens the port on a user click. Disconnecting also cancels an in-flight fetch. */
  const azure = 'https://api.cognitive.microsofttranslator.com';
  async function azureConfig() {
    const temp = (await chrome.storage.session.get('readerAzure')).readerAzure;
    const config = temp || (await chrome.storage.local.get('readerAzure')).readerAzure;
    return config?.key && await chrome.permissions.contains({origins: [azure + '/*']}) ? config : null;
  }
  chrome.runtime.onConnect?.addListener(port => {
    const sender = port.sender;
    if (port.name !== 'btr-reader-ms' || sender?.id !== chrome.runtime.id || sender.frameId !== 0 ||
        !Number.isInteger(sender.tab?.id) || !/^https?:\/\//.test(sender.url || '')) return;
    let current = null, closed = false;
    port.onDisconnect.addListener(() => { closed = true; current?.abort(); });
    const respond = result => { if (!closed) try { port.postMessage(result); } catch (_) { /* reader closed */ } };
    port.onMessage.addListener(async texts => {
      if (closed || current || !Array.isArray(texts) || !texts.length || texts.length > 8 ||
          texts.some(s => typeof s !== 'string' || !s || s.length > 4000) ||
          texts.reduce((n, t) => n + t.length, 0) > 8000) { respond({error: 'input'}); return; }
      const stop = current = new AbortController(), timer = setTimeout(() => stop.abort(), 15000);
      try {
        const cfg = await azureConfig();
        if (!cfg) { respond({error: 'config'}); return; }
        const headers = {'Content-Type': 'application/json', 'Ocp-Apim-Subscription-Key': cfg.key};
        if (cfg.region) headers['Ocp-Apim-Subscription-Region'] = cfg.region;
        const res = await fetch(azure + '/translate?api-version=3.0&to=zh-Hans', {
          method: 'POST', credentials: 'omit', referrerPolicy: 'no-referrer', redirect: 'error',
          body: JSON.stringify(texts.map(Text => ({Text}))), headers, signal: stop.signal
        });
        if (!res.ok) {
          res.body?.cancel().catch(() => {});
          respond({error: res.status === 429 ? 'quota' : [401, 403].includes(res.status) ? 'key' : 'network'});
          return;
        }
        const data = await res.json(), lines = data.map(item => item.translations?.[0]?.text);
        if (lines.length !== texts.length || lines.some(t => typeof t !== 'string' || !t)) throw new Error('empty');
        respond({lines});
      } catch (_) { respond({error: 'network'}); }
      finally { clearTimeout(timer); current = null; }
    });
  });

  chrome.runtime.onMessage.addListener((m, sender, reply) => {
    if (typeof m?.type !== 'string' || !m.type.startsWith('reader-') || sender.id !== chrome.runtime.id) return false;
    const answer = p => { Promise.resolve(p).then(r => reply({ok: true, ...r}), e => { console.warn('BiliThrottle: reader', e); reply({ok: false}); }); return true; };
    const tab = sender.tab?.id;
    if (m.type === 'reader-page' && String(sender.url || '').startsWith(chrome.runtime.getURL('ui/')) && Number.isInteger(m.tab)) return answer(run(m.tab, ['toggle', 'md', 'all', 'save'].includes(m.what) ? m.what : 'toggle'));
    if (!Number.isInteger(tab) || sender.frameId) return false;
    if (m.type === 'reader-ms-status') return answer(azureConfig().then(cfg => ({configured: !!cfg})));
    if (m.type === 'reader-ms-settings') return answer(chrome.tabs.create({url: chrome.runtime.getURL('ui/options.html#reading')}).then(() => ({})));
    if (m.type === 'reader-tools') return answer(chrome.scripting.executeScript({target: {tabId: tab}, files: ['src/vendor-webxtract.js']}).then(() => ({})));
    if (m.type === 'reader-go') { reply({ok: true}); next(tab, String(m.title || '').slice(0, 80), sender.origin, sender.documentId).catch(e => console.warn('BiliThrottle: reader', e)); return false; }
    if (m.type === 'reader-folder') return answer(folder(m));
    if (m.type === 'reader-open-here') return answer(run(tab, 'toggle'));
    if (m.type === 'reader-always' || m.type === 'reader-button') { always(m, sender).then(reply, e => reply({ok: false, error: String(e?.message || e)})); return true; }
    return false;
  });

  chrome.commands?.onCommand.addListener(async (command, tab) => {
    if (command !== 'open-reader') return;
    try { const t = tab?.id != null ? tab : (await chrome.tabs.query({active: true, lastFocusedWindow: true}))[0]; if (t?.id != null) await run(t.id, 'toggle'); } catch (_) { /* a page of the browser itself */ }
  });
  // The item itself is made with the others, in save-background.js.
  chrome.contextMenus?.onClicked.addListener((info, tab) => { if (info.menuItemId === 'btr-reader' && Number.isInteger(tab?.id)) run(tab.id, 'toggle').catch(e => console.warn('BiliThrottle: reader', e)); });
})();
