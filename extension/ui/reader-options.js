'use strict';
// Configured only in this extension page. A browser session is the default lifetime.
(function readerOptions() {
  const $ = id => document.getElementById(id);
  const key = $('msKey'), region = $('msRegion'), remember = $('msRemember'), save = $('msSave'), clear = $('msRemove'), status = $('msStatus');
  const origin = 'https://api.cognitive.microsofttranslator.com', origins = [origin + '/*'];
  const note = (message, bad = false) => { status.textContent = message; status.classList.toggle('field-error', bad); };
  async function paint() {
    const [{readerAzure: local}, {readerAzure: temp}] = await Promise.all([chrome.storage.local.get('readerAzure'), chrome.storage.session.get('readerAzure')]);
    const saved = temp || local;
    key.value = '';
    key.placeholder = saved ? '已保存，输入新密钥可替换' : '订阅密钥';
    region.value = saved?.region || '';
    remember.checked = !!local && !temp;
    clear.hidden = !saved;
    if (!saved) note('默认仅本次浏览器会话有效。勾选记住后，密钥存到本机扩展存储，不随浏览器同步。');
    else if (!await chrome.permissions.contains({origins})) note('翻译权限已撤回，请重新授权。', true);
    else note(temp ? '已配置，本次会话有效。' : '已配置，密钥仅保存在本机。');
  }
  save.addEventListener('click', async () => {
    const area = region.value.trim().toLowerCase();
    const value = key.value.trim();
    if (!value && clear.hidden) { note('请填写 Azure Translator 密钥。', true); key.focus(); return; }
    if (value && !/^[\x21-\x7e]+$/.test(value)) { note('请检查密钥中是否有空格或无效字符。', true); return; }
    if (area && !/^[a-z0-9-]+$/.test(area)) { note('请填写区域代码，例如 eastasia。', true); return; }
    save.disabled = clear.disabled = true;
    try {
      if (!await chrome.permissions.request({origins})) { note('未获得翻译服务的访问权限。', true); return; }
      const [keep, discard] = remember.checked ? [chrome.storage.local, chrome.storage.session] : [chrome.storage.session, chrome.storage.local];
      const secret = value || (await keep.get('readerAzure')).readerAzure?.key || (await discard.get('readerAzure')).readerAzure?.key;
      if (!secret) { note('请重新填写密钥。', true); return; }
      await keep.set({readerAzure: {key: secret, region: area === 'global' ? '' : area}});
      await discard.remove('readerAzure');
      await paint();
    } catch (_) { note('保存失败，请重试。', true); }
    finally { save.disabled = clear.disabled = false; }
  });
  clear.addEventListener('click', async () => {
    save.disabled = clear.disabled = true;
    try {
      await Promise.all([chrome.storage.local.remove('readerAzure'), chrome.storage.session.remove('readerAzure')]);
      await paint();
      const {sites} = await globalThis.__BTR_SITE__.read();
      await globalThis.__BTR_SITE__.release(origin, sites);
      note('已清除微软翻译配置。');
    } catch (_) { note('请检查是否已清除。', true); }
    finally { save.disabled = clear.disabled = false; }
  });
  paint().catch(() => note('无法读取配置。', true));
})();
