/* MAIN world. Render the region Bilibili includes in the comment data. */
(function () {
  'use strict';
  const core = globalThis.__BTR_COMMENT_CORE__;
  if (!core || globalThis.__BTR_COMMENT_LOCATION__) return;
  globalThis.__BTR_COMMENT_LOCATION__ = true;

  const ACTIONS = 'bili-comment-action-buttons-renderer';
  const LEGACY = '.reply-item,.sub-reply-item';
  const RENDERERS = `bili-comment-renderer,bili-comment-reply-renderer,${ACTIONS},${LEGACY}`;
  const HOSTS = `${RENDERERS},bili-comments,bili-comment-thread-renderer,bili-comment-replies-renderer`;
  const LOCATION = '#location,.reply-location,.reply-ip-location,.ip-location';
  const ATTR = 'data-btr-comment-location';
  const observers = new Map(), badges = new Map(), dirty = new Set(), pending = new Map();
  let enabled = false, frame = 0, retry = 0, prune = false;
  let attempted = new WeakSet();

  function clearBadge(node) {
    badges.get(node)?.remove();
    badges.delete(node);
  }

  function paint(node) {
    const scope = node.shadowRoot || node;
    const belongsHere = el => {
      const owner = el?.closest(RENDERERS);
      return owner === node || (!owner && scope !== node);
    };
    const own = selector => Array.from(scope.querySelectorAll(selector)).find(belongsHere);
    const actions = node.localName === ACTIONS;
    // Modern pages put their dates and public data in the actions component.
    if (!actions && Array.from(scope.querySelectorAll(ACTIONS)).some(el => belongsHere(el.parentElement))) {
      clearBadge(node);
      return;
    }
    const vue = node.__vue__;
    const props = vue?.vnode?.props || vue?.$props;
    const reply = (actions ? node.data : node.__data) || props?.subReply || props?.reply || vue?.reply;
    const native = own(LOCATION);
    const nativeLabel = core.locationLabel(native?.textContent);
    const label = core.locationLabel(reply?.reply_control?.location) || nativeLabel;
    const date = actions ? own('#pubdate') : null;
    const target = date?.parentElement || own('#info,.reply-info,.sub-reply-info,.info');
    if (!label || !target || (nativeLabel && native.getClientRects().length && getComputedStyle(native).visibility === 'visible')) {
      clearBadge(node);
      return;
    }
    let badge = badges.get(node);
    if (badge?.parentNode !== target) {
      clearBadge(node);
      badge = document.createElement('span');
      badge.className = 'btr-comment-location';
      badge.style.cssText = 'display:inline-block;margin-inline-start:8px;color:var(--text3,#9499a0);font-size:12px;font-weight:400;white-space:normal';
      badge.title = 'B 站公开的评论 IP 属地';
      if (date) date.after(badge);
      else target.append(badge);
      badges.set(node, badge);
    }
    if (badge.textContent !== label) badge.textContent = label;
  }

  function queuePaint() {
    if (!enabled || frame || (!dirty.size && !prune)) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      if (prune) {
        prune = false;
        for (const [scope, observer] of observers) {
          if (scope !== document && !(scope.host || scope).isConnected) {
            observer.disconnect();
            observers.delete(scope);
          }
        }
        for (const node of badges.keys()) if (!node.isConnected) clearBadge(node);
      }
      for (const node of dirty) if (node.isConnected) {
        try { paint(node); } catch (_) { clearBadge(node); }
      }
      dirty.clear();
    });
  }

  function retryShadows() {
    if (retry || !pending.size) return;
    retry = setTimeout(() => {
      retry = 0;
      const now = performance.now();
      for (const [node, until] of pending) {
        if (node.isConnected && node.shadowRoot) register(node);
        else if (!node.isConnected || now >= until) pending.delete(node);
      }
      queuePaint();
      retryShadows();
    }, 120);
  }

  function register(node) {
    if (node.matches(RENDERERS)) dirty.add(node);
    if (node.shadowRoot) {
      pending.delete(node);
      observe(node.shadowRoot);
    } else if (node.matches(LEGACY)) {
      observe(node);
    } else if (!attempted.has(node) && pending.size < 200) {
      attempted.add(node);
      pending.set(node, performance.now() + 1200);
      retryShadows();
    }
  }

  function discover(node) {
    if (node.matches?.(HOSTS)) register(node);
    for (const el of node.querySelectorAll?.(HOSTS) || []) register(el);
  }

  function observe(scope) {
    if (observers.has(scope)) return;
    const observer = new MutationObserver(records => {
      for (const record of records) {
        const target = record.target.nodeType === Node.ELEMENT_NODE ? record.target : record.target.parentElement;
        if (target?.closest('.btr-comment-location')) continue;
        if (!record.removedNodes.length && record.addedNodes.length &&
            Array.from(record.addedNodes).every(node => node.matches?.('.btr-comment-location'))) continue;
        const owner = target?.closest(RENDERERS) || scope.host;
        if (owner?.matches(RENDERERS)) dirty.add(owner);
        for (const node of record.addedNodes) discover(node);
        for (const node of record.removedNodes) {
          if (node.matches?.(HOSTS) || node.querySelector?.(HOSTS)) prune = true;
        }
      }
      queuePaint();
    });
    observers.set(scope, observer);
    const options = {childList: true, subtree: true};
    if (scope !== document) Object.assign(options, {characterData: true, attributes: true, attributeFilter: ['class', 'hidden', 'style']});
    observer.observe(scope, options);
    for (const node of scope.querySelectorAll(HOSTS)) register(node);
  }

  // Lit can update the reply data without changing the DOM (for example after sorting).
  // Watch only the known comment components and preserve their original update methods.
  for (const name of ['bili-comment-renderer', 'bili-comment-reply-renderer', ACTIONS]) {
    customElements.whenDefined(name).then(({prototype}) => {
      const update = prototype.update;
      if (typeof update !== 'function') return;
      prototype.update = function (...args) {
        const result = Reflect.apply(update, this, args);
        if (enabled && this.isConnected) {
          try { register(this); queuePaint(); } catch (_) {}
        }
        return result;
      };
    }).catch(() => {});
  }

  function sync() {
    const on = document.documentElement.getAttribute(ATTR) === 'on';
    if (on === enabled) return;
    enabled = on;
    if (enabled) {
      observe(document);
      queuePaint();
    } else {
      cancelAnimationFrame(frame);
      clearTimeout(retry);
      frame = retry = 0;
      prune = false;
      for (const observer of observers.values()) observer.disconnect();
      observers.clear();
      for (const node of badges.keys()) clearBadge(node);
      dirty.clear();
      pending.clear();
      attempted = new WeakSet();
    }
  }
  new MutationObserver(sync).observe(document.documentElement, {attributes: true, attributeFilter: [ATTR]});
  sync();
})();
