/**
 * Imperative SVG behaviour for the landing page (aurora, hero scope, demo graph, time slider).
 * React renders the markup; this wires it up.
 * Everything is sample data: none of it touches the GitHub API.
 *
 * @param {HTMLElement} root  the .landing element
 * @returns {() => void} cleanup (stops timers, observers, listeners; clears generated SVG)
 */
export function mountLanding(root) {
  const $ = (s) => root.querySelector(s);
  const $$ = (s) => [...root.querySelectorAll(s)];
  const NS = 'http://www.w3.org/2000/svg';
  const reduce = matchMedia('(prefers-reduced-motion:reduce)').matches;
  const mk = (t, a, p) => { const e = document.createElementNS(NS, t); for (const k in a) e.setAttribute(k, a[k]); if (p) p.append(e); return e; };
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const cleanups = [];

  /* ---------- background: sonar ripples in RepoScope violet ---------- */
  function aurora(el, id) {
    const rx = [190, 380, 600, 850, 1130, 1440], op = [.9, .75, .6, .45, .32, .2];
    let s = `<svg viewBox="0 0 1600 900" preserveAspectRatio="xMidYMax slice"><defs>
     <filter id="b${id}" x="-20%" y="-20%" width="140%" height="140%"><feTurbulence type="fractalNoise" baseFrequency=".002 .005" numOctaves="2" seed="${id + 5}" result="t"/><feDisplacementMap in="SourceGraphic" in2="t" scale="30"/><feGaussianBlur stdDeviation="9"/></filter>
     <radialGradient id="h${id}" cx=".5" cy="1" r=".7"><stop offset="0" stop-color="#7b5cff" stop-opacity=".55"/><stop offset=".5" stop-color="#3a1fb0" stop-opacity=".18"/><stop offset="1" stop-color="#3a1fb0" stop-opacity="0"/></radialGradient></defs>
     <rect width="1600" height="900" fill="url(#h${id})"/>
     <g class="breathe" filter="url(#b${id})">`;
    for (let i = rx.length - 1; i >= 0; i--) {
      const r = rx[i], ry = r * .5;
      s += `<g opacity="${op[i]}"><ellipse cx="800" cy="1140" rx="${r}" ry="${ry}" fill="none" stroke="#1e1170" stroke-width="${64 - i * 6}"/><ellipse cx="800" cy="1140" rx="${r}" ry="${ry}" fill="none" stroke="#4a2fd6" stroke-width="${22 - i * 2}"/><ellipse cx="800" cy="1140" rx="${r}" ry="${ry}" fill="none" stroke="#b9a8ff" stroke-width="2.5"/></g>`;
    }
    s += `<ellipse cx="800" cy="900" rx="320" ry="40" fill="#8f6bff" opacity=".35"/></g></svg>`;
    el.innerHTML = s;
  }
  $$('.aurora').forEach((el, i) => aurora(el, i));
  cleanups.push(() => $$('.aurora').forEach((el) => { el.innerHTML = ''; }));

  /** Lets the nodes of an SVG graph be dragged. A press that doesn't move stays a click.
   *  @param svg     the <svg> the nodes live in (for screen → viewBox maths)
   *  @param onMove  (node, x, y) => void, called with viewBox coords while dragging
   *  @returns bind(node, g): wires one node's <g>; node.dragged is true right after a drag */
  function draggable(svg, onMove, onEnd) {
    return (n, g) => {
      g.addEventListener('pointerdown', (e) => {
        if (e.button !== 0) return;
        e.preventDefault(); // no text selection while dragging
        const m =svg.getScreenCTM()?.inverse(); if (!m) return;
        const at = (ev) => new DOMPoint(ev.clientX, ev.clientY).matrixTransform(m);
        const p0 = at(e), ox = n.x - p0.x, oy = n.y - p0.y, sx = e.clientX, sy = e.clientY;
        let moving = false;
        n.dragged = false;
        // listen on window: until the pointer moves, events go to whatever is under it, not the node
        const move = (ev) => {
          if (ev.pointerId !== e.pointerId) return;
          if (!moving && Math.hypot(ev.clientX - sx, ev.clientY - sy) < 4) return;
          if (!moving) { moving = true; n.dragged = true; g.classList.add('drag'); }
          const p = at(ev); onMove(n, p.x + ox, p.y + oy);
        };
        const up = (ev) => {
          if (ev.pointerId !== e.pointerId) return;
          removeEventListener('pointermove', move); removeEventListener('pointerup', up); removeEventListener('pointercancel', up);
          g.classList.remove('drag');
          if (!moving) return;
          // swallow the click that ends a drag, so it doesn't select or clear anything
          const eat = (c) => { c.stopPropagation(); c.preventDefault(); };
          addEventListener('click', eat, { capture: true, once: true });
          setTimeout(() => removeEventListener('click', eat, { capture: true }), 0);
          if (onEnd) onEnd(n);
        };
        addEventListener('pointermove', move); addEventListener('pointerup', up); addEventListener('pointercancel', up);
      });
    };
  }
  /** Obsidian-style graph physics: nodes repel, links act as springs, a faint pull keeps the
   *  composition, and everything drifts to rest. Dragging pins one node; its neighbours follow
   *  through the springs and wobble back when it's released.
   *  items: {x,y,on?,fixed?}  links: {a,b,len,on?}  o.tick runs after each step */
  function physics(items, links, o) {
    const { rep = 2600, k = .045, damp = .74, home = .008, box = [30, 770, 30, 540], tick } = o;
    let raf = 0, live = false;
    items.forEach((n) => { n.hx = n.x; n.hy = n.y; n.vx = n.vy = 0; });
    const run = () => {
      const A = items.filter((n) => n.on !== false);
      for (let i = 0; i < A.length; i++) for (let j = i + 1; j < A.length; j++) {
        const a = A[i], b = A[j], dx = a.x - b.x, dy = a.y - b.y, d2 = Math.max(dx * dx + dy * dy, 400), d = Math.sqrt(d2);
        if (d > 280) continue;
        const f = rep / d2 / d; a.vx += dx * f; a.vy += dy * f; b.vx -= dx * f; b.vy -= dy * f;
      }
      links.forEach((l) => {
        if (l.on === false || l.a.on === false || l.b.on === false) return;
        const dx = l.b.x - l.a.x, dy = l.b.y - l.a.y, d = Math.hypot(dx, dy) || 1, f = k * (d - l.len) / d;
        l.a.vx += dx * f; l.a.vy += dy * f; l.b.vx -= dx * f; l.b.vy -= dy * f;
      });
      let e = 0;
      A.forEach((n) => {
        if (n.fixed) { n.vx = n.vy = 0; return; }
        n.vx += (n.hx - n.x) * home; n.vy += (n.hy - n.y) * home;
        n.vx = Math.max(-7, Math.min(7, n.vx * damp)); n.vy = Math.max(-7, Math.min(7, n.vy * damp));
        n.x = Math.max(box[0], Math.min(box[1], n.x + n.vx)); n.y = Math.max(box[2], Math.min(box[3], n.y + n.vy));
        e += n.vx * n.vx + n.vy * n.vy;
      });
      return e;
    };
    const step = () => {
      const e = run(); tick();
      if (e < .01 && !items.some((n) => n.fixed)) { live = false; return; }
      raf = requestAnimationFrame(step);
    };
    return {
      wake() { if (!live) { live = true; raf = requestAnimationFrame(step); } },
      // pin n under the pointer
      hold(n, x, y) { n.fixed = true; n.x = Math.max(box[0], Math.min(box[1], x)); n.y = Math.max(box[2], Math.min(box[3], y)); this.wake(); },
      drop(n) { n.fixed = false; this.wake(); },
      // settle the layout up front, without animating it
      settle(n = 300, draw = true) { for (let i = 0; i < n; i++) run(); if (draw) tick(); },
      stop() { cancelAnimationFrame(raf); live = false; },
    };
  }
  // a hand-drawn arrow: a gentle curve plus an open head
  function arrow(x1, y1, x2, y2, bendMax = 26) {
    const dx = x2 - x1, dy = y2 - y1, len = Math.hypot(dx, dy) || 1, bend = Math.min(bendMax, len * .22), cx = (x1 + x2) / 2 - dy / len * bend, cy = (y1 + y2) / 2 + dx / len * bend, a = Math.atan2(y2 - cy, x2 - cx), h = Math.min(13, len * .3);
    return `M${x1} ${y1}Q${cx} ${cy} ${x2} ${y2}M${x2 - Math.cos(a - .5) * h} ${y2 - Math.sin(a - .5) * h}L${x2} ${y2}L${x2 - Math.cos(a + .5) * h} ${y2 - Math.sin(a + .5) * h}`;
  }

  /* ---------- hero scope ---------- */
  (function () {
    const svg = $('#scopeSvg'), G = $('#scopeG'), rd = $('#readout'), idle = rd.textContent, all = [], edges = [];
    G.textContent = '';
    // bezel ticks: a short one every 6°, a long one every 30°
    const TK = $('#scopeTicks'); TK.textContent = '';
    for (let d = 0; d < 360; d += 6) {
      const a = d * Math.PI / 180, long = d % 30 === 0, r1 = 350, r2 = long ? 336 : 343;
      mk('line', { class: long ? 'tick l' : 'tick', x1: 400 + Math.cos(a) * r1, y1: 400 + Math.sin(a) * r1, x2: 400 + Math.cos(a) * r2, y2: 400 + Math.sin(a) * r2 }, TK);
    }
    // sweep: thin fading slices trailing a bright leading edge
    const SW = $('#sweep'); SW.textContent = '';
    for (let i = 0; i < 18; i++) {
      const a0 = -(i + 1) * 3 * Math.PI / 180, a1 = -i * 3 * Math.PI / 180;
      mk('path', { d: `M400 400L${400 + Math.cos(a0) * 350} ${400 + Math.sin(a0) * 350}A350 350 0 0 1 ${400 + Math.cos(a1) * 350} ${400 + Math.sin(a1) * 350}Z`, fill: '#8f7bff', 'fill-opacity': (.22 * (1 - i / 18) ** 2).toFixed(3) }, SW);
    }
    mk('line', { x1: 400, y1: 400, x2: 750, y2: 400, stroke: '#cbbcff', 'stroke-width': 1.5, 'stroke-opacity': .9 }, SW);

    const fol = [
      { n: 'src/pages', x: 270, y: 290, c: 'l', f: ['Home.jsx', 'Login.jsx', 'Board.jsx', 'Profile.jsx'] },
      { n: 'src/data', x: 530, y: 290, c: 'f', f: ['api.js', 'supabase.js', 'useUser.js', '.env', 'cache.js'] },
      { n: 'src/ui', x: 535, y: 525, c: 'm', f: ['Button.jsx', 'Navbar.jsx', 'Modal.jsx'] },
      { n: 'scripts', x: 265, y: 525, c: 'n', f: ['seed.js', 'build.sh', 'migrate.sh'] }];
    const place = (n) => { n.g.setAttribute('transform', `translate(${n.x},${n.y})`); };
    const drawEdges = () => edges.forEach((e) => { e.l.setAttribute('x1', e.a.x); e.l.setAttribute('y1', e.a.y); e.l.setAttribute('x2', e.b.x); e.l.setAttribute('y2', e.b.y); });
    const arr = $('#scopeArr'); let envN = null;
    // the annotation always points at .env, wherever it has been dragged
    const drawArr = () => { if (envN) arr.setAttribute('d', arrow(600, 112, envN.x + 10, envN.y - 14, 34)); };
    const bind = draggable(svg, (n, x, y) => sim.hold(n, x, y), (n) => sim.drop(n));
    const node = (x, y, r, cls, label, info, isDir) => {
      const g = mk('g', { class: 'snode', tabindex: 0, role: 'button', 'aria-label': info }, G);
      isDir ? mk('rect', { x: -r, y: -r, width: r * 2, height: r * 2, rx: 3, class: 'sn ' + cls }, g) : mk('circle', { r, class: 'sn ' + cls }, g);
      mk('text', { y: r + 16, class: 'slab', 'text-anchor': 'middle' }, g).textContent = label;
      const n = { g, x, y, r, info, nb: new Set(), kids: [] }; all.push(n); place(n);
      g.onclick = (e) => { e.stopPropagation(); if (!n.dragged) sel(n); n.dragged = false; };
      g.onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); sel(n); } };
      bind(n, g);
      return n;
    };
    const link = (a, b) => { const l = mk('line', { class: 'sedge' }); G.insertBefore(l, G.firstChild); a.nb.add(b); b.nb.add(a); edges.push({ l, a, b, len: a.r + b.r + (a === rootN0() ? 120 : 62) }); };
    const rootN0 = () => all[0];
    const rootN = node(400, 400, 16, 'm', 'root', 'root · 4 folders', true);
    fol.forEach((d) => {
      const dir = node(d.x, d.y, 10 + d.f.length * 2.4, d.c, d.n, d.n + ' · ' + d.f.length + ' files', true);
      link(rootN, dir);
      d.f.forEach((nm, i) => {
        const a = i / d.f.length * Math.PI * 2 + .4, x = d.x + Math.cos(a) * 100, y = d.y + Math.sin(a) * 80, risky = nm === '.env';
        const f = node(x, y, 5 + (i % 3) * 2, risky ? 'r' : d.c, nm, d.n + '/' + nm + (risky ? ' · risk: keys committed to the repo' : ''));
        if (risky) { envN = f; f.g.classList.add('risky'); }
        dir.kids.push(f);
        link(dir, f);
      });
    });
    drawEdges(); drawArr();
    const sim = physics(all, edges, { rep: 1800, k: .08, home: .006, box: [60, 740, 60, 740], tick: () => { all.forEach(place); drawEdges(); drawArr(); } });
    sim.settle();
    cleanups.push(sim.stop);
    function sel(s) {
      all.forEach((n) => { n.g.style.opacity = !s || n === s || s.nb.has(n) ? 1 : .15; });
      edges.forEach((e) => { e.l.style.opacity = !s || e.a === s || e.b === s ? 1 : .12; });
      rd.textContent = s ? s.info : idle;
    }
    svg.onclick = () => sel(null);
    cleanups.push(() => { G.textContent = ''; TK.textContent = ''; SW.textContent = ''; });
  })();

  /* ---------- demo repo (sample data) ---------- */
  const TOTAL = 120, C = { core: '#d9f7ee', page: '#c79bff', data: '#7fb4ff', shared: '#7c8cff', risk: '#ff7a8a' };
  //     id, group, x, y, born, died, risky, summary
  const FILES = [
    ['main.jsx', 'core', 470, 70, 1, 0, 0, 'The front door. Everything starts here.'],
    ['index.css', 'core', 650, 70, 4, 0, 0, 'Styles. "Temporary" since day 4.'],
    ['App.jsx', 'core', 470, 155, 3, 0, 0, 'Every page and its URL lives here.'],
    ['Navbar.jsx', 'shared', 90, 250, 12, 0, 0, 'Top bar with a logout button that sometimes works.'],
    ['Home.jsx', 'page', 230, 250, 15, 0, 0, 'The home page. The second one. The first one does not know yet.'],
    ['Login.jsx', 'page', 370, 250, 28, 0, 0, 'The login form. Security was "a later problem".'],
    ['Dashboard.jsx', 'page', 510, 250, 54, 0, 0, 'Where logged-in people land. Shows your data. Hopefully only yours.'],
    ['Settings.jsx', 'page', 650, 250, 70, 0, 0, 'Change your name and avatar. Also reads passwords.txt, for some reason.'],
    ['old_Home.jsx', 'page', 740, 155, 9, 82, 0, 'The first home page. Replaced by Home.jsx, never deleted.'],
    ['Button.jsx', 'shared', 60, 350, 22, 0, 0, 'One button, used everywhere. Nobody has touched it. Thank goodness.'],
    ['utils.js', 'shared', 190, 350, 18, 0, 0, 'Small helpers. Dates, mostly.'],
    ['helpers.js', 'shared', 310, 350, 24, 0, 0, "utils.js's evil twin. Also dates, mostly."],
    ['AuthContext.jsx', 'data', 430, 350, 30, 0, 0, 'Knows who is logged in. Half the app asks it.'],
    ['useUser.js', 'data', 570, 350, 42, 0, 0, 'Loads the current user. Called nine times per page.'],
    ['final_FINAL_v2.js', 'shared', 90, 455, 98, 98, 0, 'The sequel to final.js. Nothing imports it.'],
    ['.env', 'data', 290, 455, 46, 0, 1, 'Database keys. Committed to GitHub. Bold.'],
    ['supabase.js', 'data', 430, 455, 33, 0, 0, 'The one connection to the database.'],
    ['api.js', 'data', 570, 455, 38, 0, 0, 'Every database call goes through here.'],
    ['passwords.txt', 'data', 700, 455, 62, 0, 1, 'Here is the file that holds your passwords. Be careful!']];
  const IMP = [['main.jsx', 'App.jsx'], ['main.jsx', 'index.css'], ['App.jsx', 'Navbar.jsx'], ['App.jsx', 'Home.jsx'], ['App.jsx', 'Login.jsx'], ['App.jsx', 'Dashboard.jsx'], ['App.jsx', 'Settings.jsx'],
    ['App.jsx', 'old_Home.jsx', 82], ['old_Home.jsx', 'utils.js', 82], ['Navbar.jsx', 'Button.jsx'], ['Home.jsx', 'Button.jsx'], ['Home.jsx', 'utils.js'], ['Home.jsx', 'helpers.js'], ['Login.jsx', 'helpers.js'], ['Login.jsx', 'AuthContext.jsx'],
    ['Dashboard.jsx', 'AuthContext.jsx'], ['Dashboard.jsx', 'useUser.js'], ['Settings.jsx', 'useUser.js'], ['Settings.jsx', 'passwords.txt'], ['useUser.js', 'api.js'], ['api.js', 'supabase.js'], ['AuthContext.jsx', 'supabase.js'], ['supabase.js', '.env'], ['helpers.js', 'utils.js']];
  const NOTES = [
    [1, 'day 1. so innocent.', 'main.jsx'], [4, 'styling. "temporary."', 'index.css'], [9, 'the first home page', 'old_Home.jsx'],
    [15, 'home page number two', 'Home.jsx'], [24, 'utils.js was not enough?', 'helpers.js'], [28, 'security: a later problem', 'Login.jsx'],
    [33, 'database connected!', 'supabase.js'], [46, '.env on GitHub. bold.', '.env'], [62, 'your passwords. be careful!', 'passwords.txt'],
    [70, 'it reads that file. of course.', 'Settings.jsx'], [82, 'rest in peace.', 'old_Home.jsx'], [98, 'there will be a v3', 'final_FINAL_v2.js'],
    [120, '2 secrets. 1 tired human.', 'passwords.txt']];
  const ASKS = [
    { note: 'plain text. so sorry.', steps: [['Settings.jsx', 'Reads the file when the page loads.'], ['passwords.txt', 'Plain text, one password per line.'], ['.env', 'And the database keys sit one folder away.']] },
    { note: '4 files, 1 secret key', steps: [['Login.jsx', 'The form. Sends the email and password on submit.'], ['AuthContext.jsx', 'login() lives here and stores the user.'], ['supabase.js', 'The request goes out through this client.'], ['.env', 'Which reads its keys from here.']] },
    { note: 'these two. nobody will know.', steps: [['old_Home.jsx', 'Replaced by Home.jsx on day 82.'], ['final_FINAL_v2.js', 'Born dead. Nothing has ever imported it.']] }];
  const N = FILES.map(([id, grp, x, y, born, died, risky, sum]) => ({ id, grp, x, y, born, died, risky, sum, name: id }));
  const by = Object.fromEntries(N.map((n) => [n.id, n]));
  const L = IMP.map(([s, t, to]) => ({ s: by[s], t: by[t], to: to || 0, from: Math.max(by[s].born, by[t].born) }));
  N.forEach((n) => { n.inn = L.filter((l) => l.t === n && !l.to).length; n.out = L.filter((l) => l.s === n && !l.to).length; n.r = 9 + n.inn * 3.5; });
  // fake commit log
  let seed = 11;
  const rnd = () => { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 4294967296; };
  const POOL = ['fix', 'fix again', 'why', 'works on my machine', 'wip', 'tiny change', 'revert', 'please work', 'remove console.log', 'it was the semicolon', 'merge conflicts, my favourite', 'delete later'];
  const LOG = [null];
  for (let i = 1; i <= TOTAL; i++) {
    const b = N.find((n) => n.born === i), d = N.find((n) => n.died === i && n.died !== n.born);
    LOG.push({ msg: d ? 'Remove last import of ' + d.name : b ? 'Add ' + b.name : POOL[Math.floor(rnd() * POOL.length)], who: rnd() < .62 ? 'you' : 'friend', hash: Math.floor(rnd() * 0xfffffff).toString(16).padStart(7, '0') });
  }
  const START = Date.parse('2026-09-01'), fmtD = (i) => new Date(START + (i - 1) / (TOTAL - 1) * 80 * 864e5).toLocaleDateString('en', { month: 'short', day: 'numeric' });

  /* ---------- graph ---------- */
  const edgeG = $('#edgeG'), nodeG = $('#nodeG'), arrowG = $('#arrowG'), gnote = $('#gnote'), noteM = $('#noteM'), panel = $('#panel');
  edgeG.textContent = ''; nodeG.textContent = ''; arrowG.textContent = '';
  const mobile = matchMedia('(max-width:700px)');
  L.forEach((l) => { l.el = mk('line', { class: 'edge', 'marker-end': 'url(#ah)' }, edgeG); });
  function layEdges() {
    L.forEach((l) => {
      const dx = l.t.x - l.s.x, dy = l.t.y - l.s.y, len = Math.hypot(dx, dy) || 1;
      l.el.setAttribute('x1', l.s.x + dx / len * l.s.r); l.el.setAttribute('y1', l.s.y + dy / len * l.s.r);
      l.el.setAttribute('x2', l.t.x - dx / len * (l.t.r + 4)); l.el.setAttribute('y2', l.t.y - dy / len * (l.t.r + 4));
    });
  }
  const bindDrag = draggable($('#g'), (n, x, y) => gsim.hold(n, x, y), (n) => gsim.drop(n));
  const gsim = physics(N, L.map((l) => { l.a = l.s; l.b = l.t; l.len = 56 + l.s.r + l.t.r; return l; }), {
    rep: 1300, k: .08, home: .012, box: [24, 776, 24, 536],
    tick: () => { N.forEach((n) => n.g.setAttribute('transform', `translate(${n.x},${n.y})`)); layEdges(); pointAt(pointed, true); },
  });
  cleanups.push(gsim.stop);
  gsim.settle(300, false); // nodes aren't drawn yet; they're created at these positions
  N.forEach((n) => {
    const g = mk('g', { class: 'node', transform: `translate(${n.x},${n.y})`, tabindex: 0, role: 'button', 'aria-label': n.name, style: `--c:${C[n.grp]}` }, nodeG);
    mk('circle', { class: 'halo', r: n.r + 7 }, g);
    const inner = mk('g', {}, g); inner.style.transformBox = 'fill-box'; inner.style.transformOrigin = 'center';
    mk('circle', { class: 'core', r: n.r }, inner);
    mk('path', { class: 'tomb', d: 'M-11 12V-4a11 11 0 0 1 22 0V12z' }, inner); mk('text', { class: 'rip', y: 6 }, inner).textContent = 'RIP';
    const lb = mk('text', { class: 'lbl', y: n.r + 17 }, g); lb.textContent = n.name; if (n.x < 150) { lb.setAttribute('x', -n.r); lb.style.textAnchor = 'start'; }
    n.g = g; n.inner = inner;
    g.onclick = (e) => { e.stopPropagation(); if (!n.dragged) choose(n.id); n.dragged = false; };
    g.onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); choose(n.id); } };
    bindDrag(n, g);
  });
  $('#g').onclick = () => choose(null);
  cleanups.push(() => { edgeG.textContent = ''; nodeG.textContent = ''; arrowG.textContent = ''; });

  let T = TOTAL, sel = null, ask = null, noteI = -1, playing = null, touched = false, prevVis = new Set(N.map((n) => n.id));
  let tab = 'graph';
  const isDead = (n) => n.died && T >= n.died, vis = (n) => n.born <= T;

  const fo = $('#g foreignObject');
  function placeNote(text, id) {
    const t = by[id], W = 210, lines = Math.max(1, Math.ceil(text.length * 13.5 / W)), H = lines * 28 + 6;
    const cands = [0, 36, 72].flatMap((m) => [[-1, -1], [1, -1], [-1, 1], [1, 1], [-1, 0], [1, 0], [0, -1], [0, 1]].map((d) => [...d, m])).map(([sx, sy, m]) => {
      // leave room for the arrow, and for the target's own label when the note goes below it
      const gx = t.r + 48 + m, gy = t.r + 40 + m + (sy > 0 ? 26 : 0);
      let x = sx < 0 ? t.x - gx - W : sx > 0 ? t.x + gx : t.x - W / 2, y = sy < 0 ? t.y - gy - H : sy > 0 ? t.y + gy : t.y - H / 2;
      x = Math.max(8, Math.min(792 - W, x)); y = Math.max(8, Math.min(562 - H, y));
      let pen = 0;
      N.forEach((n) => { if (!vis(n)) return; const hw = Math.max(n.r, n.name.length * 4.2) + 10; if (n.x + hw > x && n.x - hw < x + W && n.y + n.r + 24 > y && n.y - n.r - 10 < y + H) pen += 10; });
      if (x < 10 || y < 10) pen += 1;
      if (sx === 0 && sy > 0) pen += 3; // straight below: the arrow would run through the label
      const d = Math.hypot(x + W / 2 - t.x, y + H / 2 - t.y);
      if (d < t.r + 70) pen += 6; // too close: no room for a readable arrow
      pen += d / 100 + m / 400;
      return { x, y, pen, sx };
    }).sort((a, b) => a.pen - b.pen)[0];
    fo.setAttribute('x', cands.x); fo.setAttribute('y', cands.y); fo.setAttribute('width', W); fo.setAttribute('height', H);
    gnote.style.textAlign = cands.x + W / 2 < t.x - 30 ? 'right' : cands.x + W / 2 > t.x + 30 ? 'left' : 'center';
    const sx = gnote.style.textAlign === 'right' ? cands.x + W + 4 : gnote.style.textAlign === 'left' ? cands.x - 4 : t.x,
      sy = gnote.style.textAlign === 'center' ? (cands.y + H / 2 < t.y ? cands.y + H + 2 : cands.y - 2) : cands.y + H / 2;
    return [sx, sy];
  }
  let pointed = null;
  function pointAt(id, still) {
    arrowG.textContent = ''; N.forEach((n) => n.g.classList.remove('pin')); pointed = id;
    if (!id || !by[id] || !vis(by[id])) return;
    const t = by[id];
    if (mobile.matches) { t.g.classList.add('pin'); return; }
    const [sx, sy] = placeNote(gnote.textContent, id);
    let ex, ey;
    if (sy > t.y + t.r) { // coming from below: land on the node's side, clear of its label
      const side = sx < t.x ? -1 : 1; ex = t.x + side * (t.r + 9); ey = t.y + 3;
    } else {
      const dx = t.x - sx, dy = t.y - sy, len = Math.hypot(dx, dy) || 1; ex = t.x - dx / len * (t.r + 9); ey = t.y - dy / len * (t.r + 9);
    }
    [['arr b', arrow(sx + 2, sy + 3, ex + 2, ey + 2)], ['arr', arrow(sx, sy, ex, ey)]].forEach(([c, d]) => {
      const p = mk('path', { class: c, d, pathLength: 1 }, arrowG);
      if (!reduce && !still) { p.style.strokeDasharray = '1'; p.animate([{ strokeDashoffset: 1 }, { strokeDashoffset: 0 }], { duration: 600, easing: 'ease-out', fill: 'both' }); }
    });
  }
  function setNote(text, target) { gnote.textContent = text; noteM.textContent = text; pointAt(target); }

  function nb(id) { const s = new Set([id]); L.forEach((l) => { if (l.s.id === id) s.add(l.t.id); if (l.t.id === id) s.add(l.s.id); }); return s; }
  function render() {
    const cur = new Set(N.filter(vis).map((n) => n.id));
    const keep = ask ? new Set(ask.steps.map((s) => s[0])) : sel ? nb(sel) : null;
    N.forEach((n) => {
      const v = vis(n); n.g.style.display = v ? '' : 'none';
      n.g.classList.toggle('dead', !!isDead(n)); n.g.classList.toggle('risky', !!n.risky); n.g.classList.toggle('sel', sel === n.id);
      n.g.classList.toggle('hot', T < TOTAL && n.born > T - 5 && n.born <= T && !isDead(n)); n.g.classList.toggle('dim', !!keep && !keep.has(n.id));
      if (v && !prevVis.has(n.id) && !reduce) n.inner.animate([{ transform: 'scale(.5)', opacity: 0 }, { transform: 'scale(1)', opacity: 1 }], { duration: 320, easing: 'ease-out' });
    });
    prevVis = cur;
    const pair = new Set();
    if (ask) ask.steps.forEach((s, i) => { if (i) { pair.add(ask.steps[i - 1][0] + '|' + s[0]); pair.add(s[0] + '|' + ask.steps[i - 1][0]); } });
    L.forEach((l) => {
      const on = l.from <= T && (!l.to || T < l.to) && vis(l.s) && vis(l.t); l.el.style.display = on ? '' : 'none';
      const hi = ask ? pair.has(l.s.id + '|' + l.t.id) : sel && (l.s.id === sel || l.t.id === sel);
      l.el.classList.toggle('hi', !!hi); l.el.classList.toggle('dim', !!keep && !hi);
    });
    layEdges();
    $('#range').value = T;
    const c = LOG[T];
    $('#tl').innerHTML = T >= TOTAL ? '<b>Today</b> · 120 commits · drag back to day one' : `<b>${fmtD(T)}</b> · commit ${T}/${TOTAL} · ${c.hash} "${esc(c.msg)}" by @${c.who}`;
    $('#play').textContent = playing ? '❚❚' : '▶'; $('#play').setAttribute('aria-label', playing ? 'Pause' : 'Play history');
    const dm = $('#dragme'); dm.hidden = touched || !!playing; dm.style.left = ((T - 1) / (TOTAL - 1) * 100) + '%'; dm.style.translate = T > TOTAL * .8 ? '-75% 0' : '-30px 0';
    if (!ask) { let i = 0; NOTES.forEach((n, k) => { if (n[0] <= T) i = k; }); if (i !== noteI || gnote.textContent === '') { noteI = i; setNote(NOTES[i][1], NOTES[i][2]); } }
    renderPanel(); renderWb();
  }

  function renderPanel() {
    if (ask) {
      panel.innerHTML = `<div class="k mono">Ask the repo</div><p class="hand" style="font-size:30px;line-height:1">${esc(ask.q)}</p><ol class="steps">${ask.steps.map(([id, t]) => `<li><b>${esc(id)}</b>${esc(t)}</li>`).join('')}</ol><button class="chip" id="reset" style="align-self:flex-start">← Back to the repo</button>`;
      panel.querySelector('#reset').onclick = () => choose(null); return;
    }
    if (sel) {
      const n = by[sel], imps = L.filter((l) => l.s === n && vis(l.t) && !(l.to && T >= l.to)).map((l) => l.t.id), used = L.filter((l) => l.t === n && vis(l.s) && !(l.to && T >= l.to)).map((l) => l.s.id);
      const chips = (a) => a.length ? `<div class="chips">${a.map((x) => `<button class="chip" data-go="${esc(x)}">${esc(x)}</button>`).join('')}</div>` : '<p class="mono">none</p>';
      const flag = n.risky ? `<div class="flag r">${n.id === '.env' ? 'Secret keys are in the repo history. Rotate them, then remove the file.' : 'Passwords in plain text. Delete it and change every password in it.'}</div>` : isDead(n) ? `<div class="flag d">Dead since commit ${n.died}. Nothing imports it. Safe to delete.</div>` : '<div class="flag o">No problems found in this file.</div>';
      panel.innerHTML = `<div class="k mono">${isDead(n) ? 'Dead file' : 'File'}</div><div class="fname">${esc(n.name)}</div><p>${esc(n.sum)}</p>
      <div class="stats3"><div><span class="k mono">Used by</span><b>${used.length}</b></div><div><span class="k mono">Imports</span><b>${imps.length}</b></div><div><span class="k mono">Born</span><b>#${n.born}</b></div></div>${flag}
      <div><span class="k mono">Used by</span>${chips(used)}</div><div><span class="k mono">Imports</span>${chips(imps)}</div>`;
      panel.querySelectorAll('[data-go]').forEach((b) => { b.onclick = () => choose(b.dataset.go); }); return;
    }
    const vf = N.filter(vis), dead = vf.filter(isDead).length, risk = vf.filter((n) => n.risky).length, files = vf.length - dead, imp = L.filter((l) => l.from <= T && (!l.to || T < l.to) && vis(l.s) && vis(l.t)).length;
    panel.innerHTML = `<div class="k mono">Repository</div><div class="fname">nullmuath/<br>totally-secure-app</div><p>${T >= TOTAL ? 'A small web app with a login page and a few secrets it should not have.' : 'Still being built. Keep dragging.'}</p>
    <div class="stats3"><div><span class="k mono">Files</span><b>${files}</b></div><div><span class="k mono">Imports</span><b>${imp}</b></div><div><span class="k mono">Dead</span><b>${dead}</b></div></div>
    ${risk ? `<div class="flag r">${risk} risky file${risk > 1 ? 's' : ''} found. Click the red dots.</div>` : '<div class="flag o">No risky files yet. Give it time.</div>'}
    <p class="mono" style="color:var(--t3)">Click a file to see what it does, what uses it, and whether it should exist.</p>`;
  }


  /* ---------- workbench: file tree + Overview / Graph / Code tabs ---------- */
  const TREE = [['src', ['main.jsx', 'App.jsx', 'index.css']], ['src/pages', ['Home.jsx', 'Login.jsx', 'Dashboard.jsx', 'Settings.jsx', 'old_Home.jsx']], ['src/ui', ['Navbar.jsx', 'Button.jsx']],
    ['src/lib', ['utils.js', 'helpers.js', 'api.js', 'supabase.js', 'useUser.js', 'AuthContext.jsx']], ['/', ['.env', 'passwords.txt', 'final_FINAL_v2.js']]];
  const pathOf = (id) => { const d = TREE.find(([, fs]) => fs.includes(id))[0]; return d === '/' ? id : d + '/' + id; };
  const CODE = {
    'main.jsx': "import { createRoot } from 'react-dom/client';\nimport App from './App';\nimport './index.css';\n\ncreateRoot(document.getElementById('root')).render(<App />);",
    'App.jsx': "import { Routes, Route } from 'react-router-dom';\nimport Navbar from './ui/Navbar';\nimport Home from './pages/Home';\nimport Login from './pages/Login';\nimport Dashboard from './pages/Dashboard';\n\nexport default function App() {\n  return (\n    <>\n      <Navbar />\n      <Routes>\n        <Route path=\"/\" element={<Home />} />\n        <Route path=\"/login\" element={<Login />} />\n        <Route path=\"/dashboard\" element={<Dashboard />} />\n      </Routes>\n    </>\n  );\n}",
    'Login.jsx': "import { useAuth } from '../lib/AuthContext';\n\nexport default function Login() {\n  const { login } = useAuth();\n  // TODO: validate this. later.\n  const submit = (e) => {\n    e.preventDefault();\n    login(email, password);\n  };\n  return <form onSubmit={submit}>...</form>;\n}",
    'Settings.jsx': "import { useUser } from '../lib/useUser';\n\nexport default function Settings() {\n  const user = useUser();\n  // why does this page need the passwords?\n  const saved = fetch('/passwords.txt').then((r) => r.text());\n  return <h1>Settings for {user.name}</h1>;\n}",
    'supabase.js': "import { createClient } from '@supabase/supabase-js';\n\nexport const supabase = createClient(\n  import.meta.env.VITE_SUPABASE_URL,\n  import.meta.env.VITE_SUPABASE_KEY,\n);",
    'api.js': "import { supabase } from './supabase';\n\nexport const getUser = (id) => supabase.from('users').select('*').eq('id', id).single();\nexport const getPosts = () => supabase.from('posts').select('*');",
    'utils.js': "export const fmtDate = (d) => new Date(d).toLocaleDateString();\nexport const daysAgo = (d) => Math.round((Date.now() - +new Date(d)) / 864e5);",
    '.env': "VITE_SUPABASE_URL=https://example.supabase.co\nVITE_SUPABASE_KEY=sample-key-not-real\nSERVICE_ROLE_KEY=sample-secret-not-real",
    'passwords.txt': "alice: hunter2\nbob: password123\nadmin: admin\n(sample data, none of this is real)"
  };
  const codeOf = (n) => CODE[n.id] || `// ${n.sum}\nexport default function ${n.id.replace(/\W.*$/, '') || 'file'}() {\n  // ...\n}`;
  const treeEl = $('#tree'), ovEl = $('#paneOverview'), cvEl = $('#paneCode');
  const curFile = () => (sel && vis(by[sel]) ? sel : (vis(by['App.jsx']) ? 'App.jsx' : 'main.jsx'));
  function goFile(id, t) { touched = true; playStop(); ask = null; sel = id; noteI = -1; if (t) tab = t; render(); }
  function renderWb() {
    const vf = N.filter(vis), dead = vf.filter(isDead).length, risk = vf.filter((n) => n.risky).length, files = vf.length - dead;
    const imp = L.filter((l) => l.from <= T && (!l.to || T < l.to) && vis(l.s) && vis(l.t)).length;
    $('#wbStats').textContent = `${files} files · ${imp} imports · ${dead} dead`;
    $$('[data-tab]').forEach((b) => { const on = b.dataset.tab === tab; b.classList.toggle('on', on); b.setAttribute('aria-selected', on); });
    $('#paneGraph').hidden = tab !== 'graph'; ovEl.hidden = tab !== 'overview'; cvEl.hidden = tab !== 'code';
    // file tree
    treeEl.innerHTML = '<div class="tsearch mono">Search files…</div>' + TREE.map(([d, fs]) => {
      const rows = fs.filter((id) => vis(by[id])); if (!rows.length) return '';
      return `<div class="tdir mono">▾ ${esc(d)}</div>` + rows.map((id) => { const n = by[id];
        return `<button class="tfile mono ${isDead(n) ? 'd' : ''} ${sel === id ? 'on' : ''}" data-f="${esc(id)}"><i style="background:${n.risky ? C.risk : isDead(n) ? '#9a97b0' : C[n.grp]}"></i>${esc(id)}</button>`; }).join('');
    }).join('');
    treeEl.querySelectorAll('[data-f]').forEach((b) => { b.onclick = () => goFile(b.dataset.f, tab === 'overview' ? 'code' : tab); });
    if (tab === 'overview') {
      const start = ['App.jsx', 'supabase.js', '.env'].filter((id) => vis(by[id]));
      ovEl.innerHTML = `<div class="ov-hero"><p class="mono k">nullmuath / main</p><h4>totally-secure-app</h4>
        <p class="ov-desc">${T >= TOTAL ? 'A small web app with a login page and a few secrets it should not have.' : 'Still being built. Drag the slider to the end.'}</p>
        <div class="ov-chips mono"><span>◆ ${files} files</span><span>⇄ ${imp} imports</span><span>${T >= TOTAL ? 'updated today' : 'commit ' + T + ' of ' + TOTAL}</span></div>
        <div class="ov-btns"><button class="btn main" data-go="graph">✦ Explore graph</button><button class="btn" data-go="code">Read the code</button></div>
        <div class="ov-lang"><i></i><i></i><i></i></div><p class="ov-legend mono"><span>JavaScript 78%</span><span>CSS 17%</span><span>Other 5%</span></p></div>
        ${risk ? `<div class="flag r">${risk} risky file${risk > 1 ? 's' : ''} found. Open the graph and click the red dots.</div>` : '<div class="flag o">No risky files yet. Give it time.</div>'}
        <p class="k mono">Start here</p><div class="ov-grid">${start.map((id) => `<button class="ov-card" data-f="${esc(id)}"><b class="mono">${esc(id)}</b><span>${esc(by[id].sum)}</span></button>`).join('')}</div>`;
      ovEl.querySelectorAll('[data-go]').forEach((b) => { b.onclick = () => { touched = true; tab = b.dataset.go; render(); }; });
      ovEl.querySelectorAll('[data-f]').forEach((b) => { b.onclick = () => goFile(b.dataset.f, 'code'); });
    }
    if (tab === 'code') {
      const n = by[curFile()], lines = codeOf(n).split('\n');
      const bad = n.risky ? '<span class="tag r">risky</span>' : isDead(n) ? '<span class="tag d">dead</span>' : '<span class="tag o">ok</span>';
      cvEl.innerHTML = `<div class="cv-head"><span class="mono">${esc(pathOf(n.id))}</span>${bad}</div><p class="cv-sum">${esc(n.sum)}</p>
        <pre><code>${lines.map((l, i) => `<span class="ln">${i + 1}</span>${esc(l) || ' '}`).join('\n')}</code></pre>`;
    }
  }
  $$('[data-tab]').forEach((b) => { b.onclick = () => { touched = true; tab = b.dataset.tab; render(); }; });

  function choose(id) { ask = null; sel = id === sel ? null : id; noteI = -1; if (sel && !vis(by[sel])) T = TOTAL; render(); }
  function playStop() { clearInterval(playing); playing = null; }
  function startPlay(from) { playStop(); if (from) T = from; playing = setInterval(() => { T++; if (T >= TOTAL) { T = TOTAL; playStop(); } ask = null; render(); }, 260); render(); }
  $('#play').onclick = () => { touched = true; if (playing) { playStop(); render(); } else startPlay(T >= TOTAL ? 1 : T); };
  $('#range').oninput = (e) => { touched = true; playStop(); ask = null; sel = null; T = +e.target.value; render(); };
  $$('.asks [data-q]').forEach((b) => {
    b.onclick = () => {
      touched = true; playStop(); T = TOTAL; sel = null; tab = 'graph'; ask = { ...ASKS[+b.dataset.q], q: b.textContent }; noteI = -1; render();
      setNote(ask.note, ask.steps[ask.steps.length - 1][0]);
      $('#stage').scrollIntoView({ block: 'nearest', behavior: reduce ? 'auto' : 'smooth' });
    };
  });
  // ticks for the big moments
  $('#ticks').innerHTML = N.filter((n) => n.risky || n.died).map((n) => `<i class="${n.risky ? 'r' : 'd'}" style="left:${(n.born - 1) / (TOTAL - 1) * 100}%"></i>`).join('')
    + N.filter((n) => n.died && n.died !== n.born).map((n) => `<i class="d" style="left:${(n.died - 1) / (TOTAL - 1) * 100}%"></i>`).join('');
  render();
  cleanups.push(playStop);

  // play the history once, when the demo scrolls into view
  if (!reduce && 'IntersectionObserver' in window) {
    const io = new IntersectionObserver((es) => { if (es[0].isIntersecting && !touched) { io.disconnect(); startPlay(1); } }, { threshold: .55 });
    io.observe($('#stage'));
    cleanups.push(() => io.disconnect());
  }
  const onMq = () => { noteI = -1; render(); };
  mobile.addEventListener('change', onMq);
  cleanups.push(() => mobile.removeEventListener('change', onMq));

  return () => cleanups.forEach((fn) => fn());
}
