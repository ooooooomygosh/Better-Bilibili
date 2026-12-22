(function saveXHook(root) {
  "use strict";

  // Page-world half of 保存 on X. It reads what the page itself receives, and only that: the answers to its
  // own /graphql/ and /i/api/ requests, and the first posts X's newer pages carry inside inline scripts.
  // No request is made, changed or held up here. Reading waits for an idle moment, and only the media of
  // each post (ids, file URLs, sizes) goes to save-x.js, as JSON text in an event on document.
  const core = root.__BTR_SAVE_X_CORE__;
  if (!core || root.__BTR_SAVE_X_HOOK__ || !root.fetch || !root.XMLHttpRequest) return;
  Object.defineProperty(root, "__BTR_SAVE_X_HOOK__", { value: true });

  const WANTED = /\/graphql\/|\/i\/api\//;
  const idle = root.requestIdleCallback ? run => root.requestIdleCallback(run, { timeout: 1200 }) : run => setTimeout(run, 50);
  // Kept only until save-x.js says it is there; from then on it holds the posts.
  let waiting = [], listening = false;
  function send(posts) {
    if (!posts.length) return;
    if (listening) document.dispatchEvent(new CustomEvent("__btr_x_media", { detail: JSON.stringify(posts) }));
    else waiting = waiting.concat(posts).slice(-core.POST_LIMIT);
  }
  document.addEventListener("__btr_x_hello", () => { listening = true; const posts = waiting; waiting = []; send(posts); });
  document.dispatchEvent(new CustomEvent("__btr_x_hook"));

  function take(body) {
    if (typeof body === "string" ? !core.mentionsMedia(body) && !body.includes("video.twimg.com") : !body || typeof body !== "object") return;
    idle(() => { try { send(typeof body === "string" ? core.read(body) : core.collect(body)); } catch (_error) { /* a shape we do not know */ } });
  }

  // Proxies keep name, length and toString() of the originals, and the page's call goes through untouched.
  const wrap = (owner, name, after) => {
    owner[name] = new Proxy(owner[name], { apply(target, self, args) {
      const result = Reflect.apply(target, self, args);
      try { after(self, args, result); } catch (_error) { /* never the page's problem */ }
      return result;
    } });
  };
  const seen = new WeakSet();
  wrap(root.XMLHttpRequest.prototype, "open", (xhr, args) => {
    if (seen.has(xhr) || !WANTED.test(String(args[1]))) return;
    seen.add(xhr);
    xhr.addEventListener("load", () => {
      try {
        if (!WANTED.test(xhr.responseURL)) return;    // the object was reused for something else
        const type = xhr.responseType;
        if (type === "" || type === "text") take(xhr.responseText); else if (type === "json") take(xhr.response);
      } catch (_error) { /* unreadable */ }
    });
  });
  wrap(root, "fetch", (_self, args, promise) => {
    if (!WANTED.test(String(args[0]?.url || args[0]))) return;
    // This runs before the page's own then(), so the body is still whole when it is cloned.
    promise.then(response => {
      if (response.ok && /json|multipart|text\/plain/.test(response.headers.get("content-type") || "")) return response.clone().text().then(take);
    }).catch(() => {});
  });

  // Inline scripts, while the document is still arriving. The last one added may not be complete yet, so it
  // waits for the next one or for the end; a script the page removes again keeps its text.
  let scripts = [];
  function readScripts(all) {
    const ready = all ? scripts : scripts.slice(0, -1);
    scripts = all ? [] : scripts.slice(-1);
    for (const script of ready) if (!script.src && script.textContent.includes("twimg.com")) take(script.textContent);
  }
  const watcher = new MutationObserver(records => {
    for (const r of records) for (const node of r.addedNodes) if (node.localName === "script") scripts.push(node);
    if (scripts.length > 1) readScripts(false);
  });
  if (document.readyState === "loading") {
    watcher.observe(document, { childList: true, subtree: true });
    document.addEventListener("DOMContentLoaded", () => {
      for (const r of watcher.takeRecords()) for (const node of r.addedNodes) if (node.localName === "script") scripts.push(node);
      watcher.disconnect();
      readScripts(true);
    }, { once: true });
  } else { scripts = [...document.scripts]; readScripts(true); }

  // Is this element React's yet? The newer pages arrive as HTML, and a node added to a row before React has
  // taken it over makes React throw the row away. Only this world sees React's mark, so save-x.js asks with an
  // event and reads the answer from its cancelled flag.
  document.addEventListener("__btr_x_ready", event => {
    if (Object.keys(event.target).some(key => key.startsWith("__react"))) event.preventDefault();
  }, true);
})(globalThis);
