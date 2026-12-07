/* A cancellable one-shot request to the AI worker, using the same port as video summaries. */
(function () {
  'use strict';
  const disconnected = {ok: false, code: 'gone', error: '扩展后台暂时没有回应。请重试，或刷新页面后再用。'};
  function request(message, signal, timeout = 90000) {
    return new Promise(resolve => {
      const aborted = {ok: false, code: 'aborted', error: '已取消'};
      if (signal?.aborted) { resolve(aborted); return; }
      let port, timer, finished = false;
      const finish = result => {
        if (finished) return;
        finished = true;
        clearTimeout(timer);
        signal?.removeEventListener('abort', cancel);
        try { port?.disconnect(); } catch (_) { /* context was unloaded */ }
        resolve(result);
      };
      const cancel = () => finish(aborted);
      try {
        port = chrome.runtime.connect({name: 'ai-stream'});
        port.onMessage.addListener(reply => {
          if (reply?.id !== 'once') return;
          if (reply.type === 'done') finish(reply.result);
          if (reply.type === 'error') finish({ok: false, code: reply.code, error: reply.message});
        });
        port.onDisconnect.addListener(() => { void chrome.runtime.lastError; finish(disconnected); });
        signal?.addEventListener('abort', cancel, {once: true});
        timer = setTimeout(() => finish({ok: false, code: 'timeout', error: '等候响应超时，请重试。'}), timeout);
        port.postMessage({type: 'request', id: 'once', request: message});
      } catch (_) { finish(disconnected); }
    });
  }
  globalThis.__BTR_AI_CLIENT__ = Object.freeze({request});
})();
