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
    async read(box, {wait}) {
      const paper = box.querySelector('.paper'), tx = paper.querySelector('.tx'), next = paper.querySelector('em');
      const CHAPTERS = [
        ['第一章 退潮', '退潮以后，灯塔脚下露出一条石头路，路面上全是青黑色的海藻，踩上去像踩着一头睡熟的牲口。', '林渡提着马灯走在前面，每走十步就停下来听一听。', '“你听什么？”身后的孩子问。'],
        ['第二章 借火', '灯是后半夜灭的。海上没有风，火苗自己矮了下去，像一个人慢慢坐到地上。', '林渡摸黑下了九十七级台阶，去敲渔船的舱门。', '“借个火。”他说。']];
      const write = n => [...tx.querySelectorAll('b,p')].forEach((x, i) => { x.textContent = CHAPTERS[n][i]; });
      const sheet = up => paper.animate([{transform: up ? 'translateY(100%)' : 'none'}, {transform: up ? 'none' : 'translateY(100%)'}], {duration: up ? motion.SPRINGS.soft.ms : 260, easing: up ? motion.CURVE.soft : 'ease-in', fill: 'both'});
      write(0);
      if (still()) return;
      for (;;) {
        write(0); sheet(true).pause(); await wait(1200);
        await settle(sheet(true)); await wait(2600);
        next.animate([{transform: 'none'}, {transform: 'scale(.94)'}, {transform: 'none'}], {duration: 260, easing: 'ease-out'});
        await settle(tx.animate([{opacity: 1}, {opacity: 0}], {duration: 120, fill: 'forwards'}));
        write(1); for (const a of tx.getAnimations()) a.cancel();
        tx.animate([{opacity: 0, transform: 'translateY(10px)'}, {opacity: 1, transform: 'none'}], {duration: motion.SPRINGS.soft.ms, easing: motion.CURVE.soft});
        await wait(3000); await settle(sheet(false)); await wait(300);
      }
    },
    async answers(box, {wait}) {
      const roll = box.querySelector('.roll'), at = box.querySelector('em'), stops = [0, ...[...roll.querySelectorAll('section')].slice(1, 3).map(x => x.offsetTop + 2)];
      const go = i => { at.textContent = `第 ${i + 1} / 32 个回答`; };
      go(0);
      if (still()) return;
      for (let y = 0;;) for (let i = 1; i <= stops.length; i++) {
        await wait(2400);
        const from = y; y = stops[i % stops.length]; go(i % stops.length);
        await settle(roll.animate([{transform: `translateY(${-from}px)`}, {transform: `translateY(${-y}px)`}], {duration: 700, easing: motion.CURVE.soft, fill: 'both'}));
      }
    },
    async md(box, {wait}) {
      const lines = [...box.querySelectorAll('p')], done = box.querySelector('.done');
      done.style.opacity = 1;
      if (still()) return;
      for (;;) {
        done.style.opacity = 0;
        lines.forEach((x, i) => x.animate([{opacity: 0, transform: 'translateY(6px)'}, {opacity: 1, transform: 'none'}], {duration: motion.SPRINGS.soft.ms, delay: 200 + i * 150, easing: motion.CURVE.soft, fill: 'backwards'}));
        await wait(1900); done.style.opacity = 1; motion.present(done, true, {origin: '50% 100%'});
        await wait(3200); done.style.opacity = 0; motion.present(done, false, {origin: '50% 100%'}); await wait(500);
      }
    },
    async note(box, {wait}) {
      const rows = [...box.querySelectorAll('p')], AT = [0, .28, .58, .85];
      const on = i => { rows.forEach((r, n) => r.classList.toggle('on', n === i)); box.style.setProperty('--at', Math.max(.02, AT[i])); };
      on(1);
      if (still()) return;
      for (;;) for (const i of [1, 3, 0, 2]) { on(i); await wait(1700); }
    },
    async web(box, {wait}) {
      const steps = [box.querySelector('.q'), ...box.querySelectorAll('.a p'), box.querySelector('ol')];
      if (still()) return;
      for (;;) {
        steps.forEach((x, i) => x.animate([{opacity: 0, transform: 'translateY(8px)'}, {opacity: 1, transform: 'none'}], {duration: motion.SPRINGS.soft.ms, delay: [150, 900, 1600, 2300][i], easing: motion.CURVE.soft, fill: 'backwards'}));
        await wait(7000);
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
    for (const box of node.querySelectorAll('[class*="sc-"]')) { box.scene = play(box, {mode: box.dataset.mode}); io.observe(box); }
  }
  root.__BTR_SCENES__ = Object.freeze({play, watch});
})(globalThis);
