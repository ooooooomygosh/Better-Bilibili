"""Minimal Chrome DevTools Protocol client for the speed harness (Python standard library only).

Why not Playwright: Playwright's connect_over_cdp attaches to every page of the browser (other people's tabs too) and
its attachment makes Chrome refuse prerendering (PrerenderingDisabledByDevTools). The harness only ever attaches to
the windows it creates itself, so a raw CDP connection is both gentler on a shared browser and able to measure
speculation rules.

    b = Browser.connect('http://localhost:9333')     # waits and retries while Chrome is being relaunched
    tab = b.new_window(slot=2, width=1728, height=1000)
    tab.send('Page.enable'); tab.navigate('https://www.bilibili.com/')
    tab.eval('document.title'); tab.close(); b.close()
"""
import base64, glob, json, os, queue, shutil, socket, subprocess, sys, tempfile, threading, time, urllib.parse, urllib.request


class Gone(Exception):
    """The browser connection closed (Chrome quit or was relaunched by someone else)."""


class CDPError(Exception):
    pass


class _WebSocket:
    """RFC 6455 client, text frames only, enough for CDP (no extensions, no TLS)."""

    def __init__(self, url, timeout=10):
        u = urllib.parse.urlparse(url)
        self.sock = socket.create_connection((u.hostname, u.port or 80), timeout=timeout)
        key = base64.b64encode(os.urandom(16)).decode()
        path = u.path + ('?' + u.query if u.query else '')
        req = (f'GET {path} HTTP/1.1\r\nHost: {u.hostname}:{u.port}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n'
               f'Sec-WebSocket-Key: {key}\r\nSec-WebSocket-Version: 13\r\n\r\n')
        self.sock.sendall(req.encode())
        head = b''
        while b'\r\n\r\n' not in head:
            chunk = self.sock.recv(1)
            if not chunk: raise Gone('handshake closed')
            head += chunk
        if b' 101 ' not in head.split(b'\r\n', 1)[0]: raise Gone('handshake refused: ' + head[:80].decode(errors='replace'))
        self.sock.settimeout(None)
        self.wlock = threading.Lock()

    def _recv_exact(self, n):
        buf = bytearray()
        while len(buf) < n:
            chunk = self.sock.recv(n - len(buf))
            if not chunk: raise Gone('socket closed')
            buf += chunk
        return bytes(buf)

    def send_text(self, text):
        data = text.encode()
        head = bytearray([0x81])
        n = len(data)
        if n < 126: head.append(0x80 | n)
        elif n < 65536: head.append(0x80 | 126); head += n.to_bytes(2, 'big')
        else: head.append(0x80 | 127); head += n.to_bytes(8, 'big')
        mask = os.urandom(4)
        head += mask
        masked = bytes(b ^ mask[i % 4] for i, b in enumerate(data)) if n < 4096 else _mask_fast(data, mask)
        with self.wlock:
            try: self.sock.sendall(bytes(head) + masked)
            except OSError as e: raise Gone(str(e))

    def _send_frame(self, opcode, payload=b''):
        mask = os.urandom(4)
        frame = bytes([0x80 | opcode, 0x80 | len(payload)]) + mask + bytes(b ^ mask[i % 4] for i, b in enumerate(payload))
        with self.wlock:
            try: self.sock.sendall(frame)
            except OSError: pass

    def recv_message(self):
        parts = []
        while True:
            b1, b2 = self._recv_exact(2)
            fin, op, n = b1 & 0x80, b1 & 0x0F, b2 & 0x7F
            if n == 126: n = int.from_bytes(self._recv_exact(2), 'big')
            elif n == 127: n = int.from_bytes(self._recv_exact(8), 'big')
            if b2 & 0x80: mask = self._recv_exact(4)
            payload = self._recv_exact(n) if n else b''
            if b2 & 0x80: payload = bytes(b ^ mask[i % 4] for i, b in enumerate(payload))
            if op == 8: raise Gone('close frame')
            if op == 9: self._send_frame(10, payload); continue
            if op == 10: continue
            parts.append(payload)
            if fin: return b''.join(parts).decode('utf-8', errors='replace')

    def close(self):
        try: self._send_frame(8)
        except Exception: pass
        try: self.sock.close()
        except Exception: pass


def _mask_fast(data, mask):
    # XOR with a repeated 4-byte key through int arithmetic: big CDP messages (scripts) stay cheap to send.
    m = (mask * (len(data) // 4 + 1))[:len(data)]
    return (int.from_bytes(data, 'big') ^ int.from_bytes(m, 'big')).to_bytes(len(data), 'big')


class CDP:
    """One browser-level connection. Sessions (flattened) are addressed with sid=. Event handlers run on a
    dispatch thread, so a handler may itself call send()."""

    def __init__(self, ws_url):
        self.ws = _WebSocket(ws_url)
        self.ids = iter(range(1, 1 << 62))
        self.pending = {}
        self.handlers = {}
        self.closed = None
        self.events = queue.Queue()
        threading.Thread(target=self._read, daemon=True).start()
        threading.Thread(target=self._dispatch, daemon=True).start()

    def _read(self):
        try:
            while True:
                m = json.loads(self.ws.recv_message())
                if 'id' in m:
                    p = self.pending.get(m['id'])
                    if p: p['res'] = m; p['evt'].set()
                else:
                    self.events.put(m)
        except Exception as e:
            self.closed = str(e) or 'closed'
            for p in list(self.pending.values()): p['evt'].set()
            self.events.put(None)

    def _dispatch(self):
        while True:
            m = self.events.get()
            if m is None: return
            for fn, sid in list(self.handlers.get(m.get('method'), [])):
                if sid is None or sid == m.get('sessionId'):
                    try: fn(m.get('params', {}), m.get('sessionId'))
                    except Exception as e: print('cdp handler error', m.get('method'), repr(e)[:200], file=sys.stderr)

    def send(self, method, params=None, sid=None, timeout=30):
        if self.closed: raise Gone(self.closed)
        i = next(self.ids)
        p = self.pending[i] = {'evt': threading.Event()}
        msg = {'id': i, 'method': method, 'params': params or {}}
        if sid: msg['sessionId'] = sid
        self.ws.send_text(json.dumps(msg))
        ok = p['evt'].wait(timeout)
        self.pending.pop(i, None)
        if self.closed and 'res' not in p: raise Gone(self.closed)
        if not ok: raise CDPError(f'{method}: timeout after {timeout}s')
        r = p['res']
        if 'error' in r: raise CDPError(f"{method}: {r['error'].get('message')} {r['error'].get('data', '')}".strip())
        return r.get('result', {})

    def on(self, method, fn, sid=None):
        self.handlers.setdefault(method, []).append((fn, sid))
        return (method, fn, sid)

    def off(self, handle):
        method, fn, sid = handle
        try: self.handlers[method].remove((fn, sid))
        except (KeyError, ValueError): pass

    def wait_event(self, method, pred=None, sid=None, timeout=15):
        box, evt = [], threading.Event()

        def fn(params, s):
            if not evt.is_set() and (pred is None or pred(params)): box.append(params); evt.set()
        h = self.on(method, fn, sid)
        try:
            evt.wait(timeout)
        finally:
            self.off(h)
        if self.closed and not box: raise Gone(self.closed)
        return box[0] if box else None

    def close(self):
        self.ws.close()


def browser_ws_url(http_endpoint):
    with urllib.request.urlopen(http_endpoint.rstrip('/') + '/json/version', timeout=5) as r:
        v = json.load(r)
    u = urllib.parse.urlparse(v['webSocketDebuggerUrl'])
    h = urllib.parse.urlparse(http_endpoint)
    # /json/version may answer with "localhost" or 127.0.0.1; keep the host the caller reached.
    return u._replace(netloc=f'{h.hostname}:{h.port or u.port}').geturl()


class Browser:
    def __init__(self, cdp, endpoint, proc=None, profile=None):
        self.cdp, self.endpoint, self.proc, self.profile = cdp, endpoint, proc, profile
        self.loads = 0

    @classmethod
    def connect(cls, endpoint='http://localhost:9333', retries=4, wait=15):
        """Connect to a running Chrome. Another process may be relaunching it: wait `wait` s and retry."""
        last = None
        for i in range(retries + 1):
            try:
                return cls(CDP(browser_ws_url(endpoint)), endpoint)
            except Exception as e:
                last = e
                if i < retries:
                    print(f'[cdp] {endpoint} not reachable ({repr(e)[:80]}); retrying in {wait}s', file=sys.stderr, flush=True)
                    time.sleep(wait)
        raise Gone(f'cannot connect to {endpoint}: {last!r}')

    @classmethod
    def launch(cls, ext_dir=None, headless=True, extra_args=()):
        """Start a private Chrome for Testing (offline self-tests). Never used against the shared browser."""
        exe = chrome_path()
        profile = tempfile.mkdtemp(prefix='btr-speed-')
        args = [exe, f'--user-data-dir={profile}', '--remote-debugging-port=0', '--no-first-run', '--no-default-browser-check',
                '--mute-audio', '--autoplay-policy=no-user-gesture-required', '--disable-background-timer-throttling',
                '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows', '--no-sandbox', *extra_args]
        if headless: args.append('--headless=new')
        if ext_dir:
            args += [f'--load-extension={ext_dir}', f'--disable-extensions-except={ext_dir}',
                     '--disable-features=DisableLoadExtensionCommandLineSwitch']
        proc = subprocess.Popen(args + ['about:blank'], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        port_file = os.path.join(profile, 'DevToolsActivePort')
        for _ in range(150):
            if os.path.exists(port_file):
                lines = open(port_file).read().split()
                if lines:
                    endpoint = f'http://127.0.0.1:{lines[0]}'
                    try: return cls(CDP(browser_ws_url(endpoint)), endpoint, proc, profile)
                    except Exception: pass
            time.sleep(0.1)
        proc.kill()
        raise Gone('Chrome for Testing did not start')

    def send(self, method, params=None, timeout=30):
        return self.cdp.send(method, params, timeout=timeout)

    def version(self):
        return self.send('Browser.getVersion')

    def page_targets(self):
        return [t for t in self.send('Target.getTargets').get('targetInfos', []) if t.get('type') == 'page']

    def new_window(self, slot=2, width=1728, height=1000, url='about:blank', emulate=True):
        return Tab(self, slot=slot, width=width, height=height, url=url, emulate=emulate)

    def attach(self, target_id):
        return Tab(self, target_id=target_id)

    def close(self):
        try: self.cdp.close()
        except Exception: pass
        if self.proc:
            self.proc.terminate()
            try: self.proc.wait(5)
            except Exception: self.proc.kill()
            shutil.rmtree(self.profile, ignore_errors=True)


class Tab:
    """A page target the harness owns: its own window (Target.createTarget newWindow), or an attachment to a
    target it created earlier (e.g. an activated prerender)."""

    def __init__(self, browser, slot=2, width=1728, height=1000, url='about:blank', target_id=None, emulate=True):
        self.b, self.cdp = browser, browser.cdp
        self.owned = target_id is None
        if target_id is None:
            target_id = self.cdp.send('Target.createTarget', {'url': url, 'newWindow': True})['targetId']
        self.target_id = target_id
        self.sid = self.cdp.send('Target.attachToTarget', {'targetId': target_id, 'flatten': True})['sessionId']
        if self.owned:
            # Same window placement as the shared harness (bt.py): on the MacBook display, never the external one.
            try:
                w = self.cdp.send('Browser.getWindowForTarget', {'targetId': target_id})
                x, y = 1940 + (slot % 4) * 40, 80 + (slot % 4) * 30
                self.cdp.send('Browser.setWindowBounds', {'windowId': w['windowId'], 'bounds': {'left': x, 'top': y, 'width': 1600, 'height': 980}})
            except CDPError:
                pass
            # Session-scoped: both overrides end when this session detaches (prerender mode, which therefore passes
            # emulate=False and measures at the window's own size).
            if not emulate: return
            self.send('Emulation.setDeviceMetricsOverride', {'width': width, 'height': height, 'deviceScaleFactor': 0, 'mobile': False,
                                                              'screenWidth': width, 'screenHeight': height})
            # Playwright (used for the 2026-12-10 baseline) emulates focus too; B站's player checks document focus.
            try: self.send('Emulation.setFocusEmulationEnabled', {'enabled': True})
            except CDPError: pass

    def send(self, method, params=None, timeout=30):
        return self.cdp.send(method, params, sid=self.sid, timeout=timeout)

    def on(self, method, fn):
        return self.cdp.on(method, fn, sid=self.sid)

    def wait_event(self, method, pred=None, timeout=15):
        return self.cdp.wait_event(method, pred, sid=self.sid, timeout=timeout)

    def eval(self, expr, await_promise=False, timeout=30):
        r = self.send('Runtime.evaluate', {'expression': expr, 'returnByValue': True, 'awaitPromise': await_promise,
                                           'userGesture': False, 'timeout': int(timeout * 1000)}, timeout=timeout + 5)
        if 'exceptionDetails' in r:
            d = r['exceptionDetails']
            raise CDPError('page exception: ' + str((d.get('exception') or {}).get('description') or d.get('text'))[:400])
        return r.get('result', {}).get('value')

    def call(self, fn_source, *args, await_promise=True, timeout=30):
        """Evaluate `(fn_source)(...args)` with JSON-serialisable args."""
        return self.eval(f'({fn_source})(...{json.dumps(list(args))})', await_promise=await_promise, timeout=timeout)

    def navigate(self, url):
        self.b.loads += 1
        r = self.send('Page.navigate', {'url': url})
        if r.get('errorText'): raise CDPError('navigate: ' + r['errorText'])
        return r

    def now(self):
        try: return self.eval('performance.now()')
        except CDPError: return None

    def wait_until(self, ms, cap_s=40):
        """Wait until performance.now() of the current document reaches `ms`."""
        end = time.time() + cap_s
        while time.time() < end:
            n = self.now()
            if n is not None and n >= ms: return n
            time.sleep(min(0.5, max(0.05, ((ms - n) / 1000) if n is not None else 0.3)))
        return self.now()

    def mouse(self, kind, x, y, **kw):
        self.send('Input.dispatchMouseEvent', {'type': kind, 'x': x, 'y': y, **kw})

    def click(self, x, y):
        self.mouse('mouseMoved', x, y)
        self.mouse('mousePressed', x, y, button='left', buttons=1, clickCount=1)
        self.mouse('mouseReleased', x, y, button='left', buttons=0, clickCount=1)

    def key(self, key, code, vk, modifiers=0):
        base = {'key': key, 'code': code, 'windowsVirtualKeyCode': vk, 'nativeVirtualKeyCode': vk, 'modifiers': modifiers}
        self.send('Input.dispatchKeyEvent', {'type': 'rawKeyDown', **base})
        self.send('Input.dispatchKeyEvent', {'type': 'keyUp', **base})

    def close(self):
        try:
            if self.owned: self.cdp.send('Target.closeTarget', {'targetId': self.target_id})
            else: self.cdp.send('Target.detachFromTarget', {'sessionId': self.sid})
        except Exception:
            pass


def chrome_path():
    """Chrome for Testing from Playwright's cache (the release browser gate uses the same build), or CHROMIUM_PATH."""
    if os.environ.get('CHROMIUM_PATH'): return os.environ['CHROMIUM_PATH']
    home = os.path.expanduser('~')
    pats = [f'{home}/Library/Caches/ms-playwright/chromium-*/chrome-mac*/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing',
            f'{home}/.cache/ms-playwright/chromium-*/chrome-linux*/chrome']
    for pat in pats:
        hits = sorted(glob.glob(pat))
        if hits: return hits[-1]
    raise FileNotFoundError('no Chrome for Testing found; set CHROMIUM_PATH')
