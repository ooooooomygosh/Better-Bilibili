'use strict';
// The moving pictures of 新手引导 and 新东西: play(box) returns {start, stop}. Each is a loop that ends at the next wait
// once it is stopped, and a still picture when the reader asked for reduced motion.
(function scenes(root) {
  const ui = root.__BTR_UI__, {motion} = ui, still = () => ui.reduced.matches, OFF = {};
  const COVERS = ['camp', 'ramen', 'city', 'sea', 'cat', 'planet', 'plant', 'record', 'road'];
  const put = (node, id) => node.querySelector('use').setAttribute('href', `img/covers.svg#${id}`);
  const settle = animation => animation.finished.catch(() => {});
  const spring = (node, render) => motion.spring(node, 1, render, {start: {x: 0, v: 0}});

  const SCENES = {
    async home(box, {wait}, show) {
      const grid = box.querySelector('.grid'), swap = box.querySelector('.swap'), infinite = show.mode === 'infinite';
      let at = 6;
      const next = () => COVERS[at++ % COVERS.length];
      box.dataset.mode = show.mode;
      while (grid.children.length > 6) grid.lastChild.remove();
      if (still()) return;
      if (infinite) for (let i = 0; i < 6; i++) { const c = grid.children[0].cloneNode(true); put(c, next()); grid.append(c); }
      for (;;) {
        await wait(infinite ? 900 : 1500);
        if (infinite) {
          const step = grid.children[3].offsetTop - grid.children[0].offsetTop;
          await spring(grid, x => ({transform: `translateY(${-step * x}px)`}));
          for (const c of [...grid.children].slice(0, 3)) { put(c, next()); grid.append(c); }
          continue;
        }
        swap.animate([{transform: 'scale(1)'}, {transform: 'scale(.93)'}, {transform: 'scale(1)'}], {duration: 320, easing: 'ease-out'});
        await wait(120);
        [...grid.children].forEach(async (c, i) => {
          const out = c.animate([{opacity: 1}, {opacity: 0}], {duration: 110, delay: i * 26, fill: 'forwards'});
          await settle(out); put(c, next()); out.cancel();
          c.animate([{opacity: 0, transform: 'translateY(8px)'}, {opacity: 1, transform: 'none'}], {duration: motion.SPRINGS.soft.ms, easing: motion.CURVE.soft});
        });
        await wait(700);
      }
    },
    async time(box, {tween}, show, presets) {
      const p = presets[show.preset], free = !p.focusEnabled, b = box.querySelector('.num b'), [week, rest] = box.querySelectorAll('li'), arc = box.querySelector('.fill');
      const from = parseInt(b.textContent, 10) || 0, to = p.focusWindowMinutes;
      box.classList.toggle('free', free);
      arc.style.strokeDasharray = free ? '0 100' : `${to / 3} 100`; arc.style.opacity = free ? 0 : 1;
      box.querySelector('.num span').textContent = free ? '' : '分钟';
      box.querySelector('.num small').textContent = free ? '不限制' : '每 5 小时';
      week.textContent = free ? '看了多久，照样记着' : `每周 ${p.focusWeeklyHours} 小时`;
      rest.textContent = free ? '' : `看 ${p.focusSessionMinutes} 分钟，歇 ${p.focusBreakMinutes} 分钟`;
      if (free || still()) b.textContent = free ? '∞' : to;
      else await tween(420, k => { b.textContent = Math.round(from + (to - from) * (1 - (1 - k) ** 3)); });
    },
    async skip(box, {wait, tween}, show) {
      const A = .42, B = .66, at = x => box.style.setProperty('--at', x.toFixed(4)), run = (a, b, ms) => tween(ms, k => at(a + (b - a) * k));
      const state = (ad, said) => { box.classList.toggle('in-ad', ad); box.classList.toggle('said', said); };
      if (still()) { at(show.skip ? B : (A + B) / 2); state(!show.skip, show.skip); return; }
      for (;;) {
        state(false, false);
        await run(.2, A, 1500);
        state(!show.skip, show.skip); await run(A, B, show.skip ? 170 : 1900);
        if (!show.skip) state(false, false);
        await run(B, .92, 2000);
        state(false, false);
        await wait(400);
      }
    },
    async save(box, {wait}) {
      const art = box.querySelector('.pic .cv'), [btn, menu, done, gif] = ['.btn', '.menu', '.done', '.menu p'].map(s => box.querySelector(s));
      const set = (m, d) => { menu.style.opacity = m; done.style.opacity = d; };
      const open = (node, on, origin) => { node.style.opacity = on ? 1 : 0; motion.present(node, on, {origin}); };
      btn.classList.toggle('hot', still()); gif.classList.remove('on'); set(still() ? 1 : 0, 0);
      if (still()) return;
      if (!art.getAnimations().length) art.animate([{transform: 'scale(1.08) translate(-1.6%,0) rotate(-.6deg)'}, {transform: 'scale(1.08) translate(1.6%,-1%) rotate(.6deg)'}], {duration: 1500, iterations: Infinity, direction: 'alternate', easing: 'ease-in-out'});
      for (;;) {
        await wait(1100); btn.classList.add('hot');
        await wait(350); open(menu, true, '90% 100%');
        await wait(800); gif.classList.add('on');
        await wait(450); open(menu, false); btn.classList.remove('hot');
        await wait(350); gif.classList.remove('on'); open(done, true, '50% 100%');
        await wait(2600); open(done, false);
        await wait(500);
      }
    },
    async clip(box, {wait, tween}) {
      const out = box.querySelectorAll('.out span'), go = box.querySelector('.go'), T = 484, clock = s => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
      const range = (a, b) => { box.style.setProperty('--a', a); box.style.setProperty('--b', b); out[0].textContent = clock(a * T); out[1].textContent = clock(b * T); };
      const tab = i => { box.dataset.tab = i; box.style.setProperty('--tab', i); go.textContent = ['保存视频', '保存音频', '保存 GIF'][i]; };
      tab(0); range(.24, .62);
      if (still()) return;
      const ease = k => k < .5 ? 4 * k ** 3 : 1 - (2 - 2 * k) ** 3 / 2;
      for (;;) {
        tab(0); range(0, 1); await wait(900);
        await tween(900, k => range(.24 * ease(k), 1)); await wait(150);
        await tween(900, k => range(.24, 1 - .38 * ease(k))); await wait(1200);
        tab(1); await wait(1300);
        tab(2); await tween(700, k => range(.24 + .1 * ease(k), .62 - .16 * ease(k))); await wait(1800);
      }
    },
    async heat(box) {
      if (!box.children.length) {
        // A made-up half year: quiet weeks, a busy month, more on weekends.
        let seed = 11; const rnd = () => (seed = seed * 16807 % 2147483647) / 2147483647;
        for (let w = 0; w < 24; w++) for (let d = 0; d < 7; d++) { const i = document.createElement('i'), v = (.35 + .65 * Math.max(0, Math.sin(w / 3.4))) * (d > 4 ? 1 : .55) * rnd() * 1.35; i.style.setProperty('--v', v < .12 ? 0 : [22, 45, 70, 100][Math.min(3, Math.floor(v * 4))]); box.append(i); }
      }
      if (still()) return;
      [...box.children].forEach((n, i) => n.animate([{opacity: 0, transform: 'scale(.4)'}, {opacity: 1, transform: 'none'}], {duration: motion.SPRINGS.soft.ms, delay: Math.floor(i / 7) * 28 + (i % 7) * 14, easing: motion.CURVE.soft, fill: 'backwards'}));
    },
    async dark(box, {wait, tween}) {
      const cut = x => box.style.setProperty('--cut', x), ease = k => (1 - Math.cos(Math.PI * k)) / 2;
      cut(.5);
      if (still()) return;
      for (;;) { cut(1); await wait(700); await tween(1500, k => cut(1 - ease(k))); await wait(1500); await tween(1200, k => cut(ease(k))); }
    },
    async copy(box, {wait, tween}) {
      const ok = box.querySelector('.ok'), sel = x => box.style.setProperty('--sel', x);
      sel(1); ok.style.opacity = 1;
      if (still()) return;
      ok.style.opacity = 0;
      for (;;) {
        sel(0); await wait(900); await tween(900, sel); await wait(350);
        ok.style.opacity = 1; motion.present(ok, true, {y: 8});
        await wait(1900); ok.style.opacity = 0; motion.present(ok, false, {y: 8}); await wait(300);
      }
    }
  };

  function play(box, show = {}, extra) {
    const run = box && SCENES[/\bsc-(\w+)/.exec(box.className)[1]];
    let turn = 0;
    return {
      stop() { turn++; },
      async start() {
        if (!run) return;
        const mine = ++turn, wait = ms => new Promise((r, no) => setTimeout(() => mine === turn ? r() : no(OFF), ms));
        const tween = async (ms, draw) => { const t0 = performance.now(); for (let k = 0; k < 1;) { await new Promise(requestAnimationFrame); if (mine !== turn) throw OFF; k = Math.min(1, (performance.now() - t0) / ms); draw(k); } };
        try { await run(box, {wait, tween}, show, extra); } catch (e) { if (e !== OFF) throw e; }
      }
    };
  }
  /** Play every picture under `node` while it can be seen. */
  function watch(node = document) {
    const io = new IntersectionObserver(list => { for (const e of list) e.isIntersecting ? e.target.scene.start() : e.target.scene.stop(); }, {threshold: .35});
    for (const box of node.querySelectorAll('[class*="sc-"]')) { box.scene = play(box); io.observe(box); }
  }
  root.__BTR_SCENES__ = Object.freeze({play, watch});
})(globalThis);
