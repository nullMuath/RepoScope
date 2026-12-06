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

  /* ---------- aurora ripples ---------- */
  function aurora(el, id) {
    const rx = [170, 330, 510, 720, 960, 1240], op = [1, .95, .85, .7, .5, .32];
    let s = `<svg viewBox="0 0 1600 900" preserveAspectRatio="xMidYMax slice"><defs>
     <filter id="b${id}" x="-20%" y="-20%" width="140%" height="140%"><feTurbulence type="fractalNoise" baseFrequency=".002 .006" numOctaves="2" seed="${id + 5}" result="t"/><feDisplacementMap in="SourceGraphic" in2="t" scale="38"/><feGaussianBlur stdDeviation="7"/></filter></defs>
     <g class="breathe" filter="url(#b${id})">`;
    for (let i = rx.length - 1; i >= 0; i--) {
      const r = rx[i], ry = r * .55, o = op[i], fill = i < 4 ? `fill="#cfeee6" fill-opacity="${.2 - i * .04}"` : 'fill="none"';
      s += `<g opacity="${o}"><ellipse cx="800" cy="1150" rx="${r}" ry="${ry}" ${fill} stroke="#4326c9" stroke-width="${76 - i * 6}"/><ellipse cx="800" cy="1150" rx="${r}" ry="${ry}" fill="none" stroke="#7fb4ff" stroke-width="${44 - i * 4}"/><ellipse cx="800" cy="1150" rx="${r}" ry="${ry}" fill="none" stroke="#dff7ee" stroke-width="${20 - i * 2}"/><ellipse cx="800" cy="1150" rx="${r - 3}" ry="${ry - 3}" fill="none" stroke="#6f9a14" stroke-width="6"/></g>`;
    }
    s += `<ellipse cx="800" cy="590" rx="210" ry="20" fill="#ffb347" opacity=".95"/><ellipse cx="800" cy="835" rx="90" ry="11" fill="#ffc874" opacity=".85"/></g></svg>`;
    el.innerHTML = s;
  }
  $$('.aurora').forEach((el, i) => aurora(el, i));
  cleanups.push(() => $$('.aurora').forEach((el) => { el.innerHTML = ''; }));

  /* ---------- hero scope ---------- */
  (function () {
    const G = $('#scopeG'), rd = $('#readout'), idle = 'Select a node to inspect it', all = [];
    G.textContent = '';
    const fol = [
      { n: 'src/pages', x: 270, y: 280, c: 'l', f: ['Home.jsx', 'Login.jsx', 'Board.jsx', 'Profile.jsx'] },
      { n: 'src/data', x: 535, y: 265, c: 'f', f: ['api.js', 'supabase.js', 'useUser.js', '.env', 'cache.js'] },
      { n: 'src/ui', x: 545, y: 535, c: 'm', f: ['Button.jsx', 'Navbar.jsx', 'Modal.jsx'] },
      { n: 'scripts', x: 255, y: 535, c: 'n', f: ['seed.js', 'build.sh', 'migrate.sh'] }];
    const node = (x, y, r, cls, label, info, isDir) => {
      const g = mk('g', { tabindex: 0, role: 'button', 'aria-label': info, style: 'cursor:pointer' }, G);
      isDir ? mk('rect', { x: x - r, y: y - r, width: r * 2, height: r * 2, class: 'sn ' + cls }, g) : mk('circle', { cx: x, cy: y, r, class: 'sn ' + cls }, g);
      mk('text', { x, y: y + r + 16, class: 'slab', 'text-anchor': 'middle' }, g).textContent = label;
      const n = { g, info, nb: new Set() }; all.push(n);
      const pick = () => sel(n);
      g.onclick = (e) => { e.stopPropagation(); pick(); };
      g.onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(); } };
      return n;
    };
    const edges = [];
    const link = (a, b, p, q) => { const l = mk('line', { class: 'sedge', x1: p[0], y1: p[1], x2: q[0], y2: q[1] }); G.insertBefore(l, G.firstChild); a.nb.add(b); b.nb.add(a); edges.push({ l, a, b }); };
    const rootN = node(400, 400, 16, 'm', 'root', 'root · 4 folders', true);
    fol.forEach((d) => {
      const dir = node(d.x, d.y, 10 + d.f.length * 2.4, d.c, d.n, d.n + ' · ' + d.f.length + ' files', true);
      link(rootN, dir, [400, 400], [d.x, d.y]);
      d.f.forEach((nm, i) => {
        const a = i / d.f.length * Math.PI * 2 + .4, x = d.x + Math.cos(a) * 108, y = d.y + Math.sin(a) * 86, risky = nm === '.env';
        const f = node(x, y, 5 + (i % 3) * 2, risky ? 'r' : d.c, nm + (risky ? ' !' : ''), d.n + '/' + nm + (risky ? ' · risk: keys committed to the repo' : ''));
        link(dir, f, [d.x, d.y], [x, y]);
      });
    });
    function sel(s) {
      all.forEach((n) => { n.g.style.opacity = !s || n === s || s.nb.has(n) ? 1 : .15; });
      edges.forEach((e) => { e.l.style.opacity = !s || e.a === s || e.b === s ? 1 : .12; });
      rd.textContent = s ? s.info : idle;
    }
    $('#scopeSvg').onclick = () => sel(null);
    cleanups.push(() => { G.textContent = ''; });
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
  N.forEach((n) => {
    const g = mk('g', { class: 'node', transform: `translate(${n.x},${n.y})`, tabindex: 0, role: 'button', 'aria-label': n.name, style: `--c:${C[n.grp]}` }, nodeG);
    mk('circle', { class: 'halo', r: n.r + 7 }, g);
    const inner = mk('g', {}, g); inner.style.transformBox = 'fill-box'; inner.style.transformOrigin = 'center';
    mk('circle', { class: 'core', r: n.r }, inner);
    mk('path', { class: 'tomb', d: 'M-11 12V-4a11 11 0 0 1 22 0V12z' }, inner); mk('text', { class: 'rip', y: 6 }, inner).textContent = 'RIP';
    const lb = mk('text', { class: 'lbl', y: n.r + 17 }, g); lb.textContent = n.name; if (n.x < 150) { lb.setAttribute('x', -n.r); lb.style.textAnchor = 'start'; }
    n.g = g; n.inner = inner;
    g.onclick = (e) => { e.stopPropagation(); choose(n.id); };
    g.onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); choose(n.id); } };
  });
  $('#g').onclick = () => choose(null);
  cleanups.push(() => { edgeG.textContent = ''; nodeG.textContent = ''; arrowG.textContent = ''; });

  let T = TOTAL, sel = null, ask = null, noteI = -1, playing = null, touched = false, prevVis = new Set(N.map((n) => n.id));
  const isDead = (n) => n.died && T >= n.died, vis = (n) => n.born <= T;

  function arrow(x1, y1, x2, y2) {
    const dx = x2 - x1, dy = y2 - y1, len = Math.hypot(dx, dy) || 1, bend = Math.min(26, len * .2), cx = (x1 + x2) / 2 - dy / len * bend, cy = (y1 + y2) / 2 + dx / len * bend, a = Math.atan2(y2 - cy, x2 - cx), h = 13;
    return `M${x1} ${y1}Q${cx} ${cy} ${x2} ${y2}M${x2 - Math.cos(a - .5) * h} ${y2 - Math.sin(a - .5) * h}L${x2} ${y2}L${x2 - Math.cos(a + .5) * h} ${y2 - Math.sin(a + .5) * h}`;
  }
  const fo = $('#g foreignObject');
  function placeNote(text, id) {
    const t = by[id], W = 210, lines = Math.max(1, Math.ceil(text.length * 13.5 / W)), H = lines * 28 + 6;
    const cands = [0, 36, 72].flatMap((m) => [[-1, -1], [1, -1], [-1, 1], [1, 1], [-1, 0], [1, 0], [0, -1], [0, 1]].map((d) => [...d, m])).map(([sx, sy, m]) => {
      const gap = t.r + 34 + m;
      let x = sx < 0 ? t.x - gap - W : sx > 0 ? t.x + gap : t.x - W / 2, y = sy < 0 ? t.y - gap - H + 18 : sy > 0 ? t.y + gap + 6 : t.y - H / 2;
      x = Math.max(8, Math.min(792 - W, x)); y = Math.max(8, Math.min(562 - H, y));
      let pen = 0;
      N.forEach((n) => { if (!vis(n)) return; const hw = Math.max(n.r, n.name.length * 4.2) + 10; if (n.x + hw > x && n.x - hw < x + W && n.y + n.r + 24 > y && n.y - n.r - 10 < y + H) pen += 10; });
      if (x < 10 || y < 10) pen += 1;
      pen += Math.hypot(x + W / 2 - t.x, y + H / 2 - t.y) / 100 + m / 400;
      return { x, y, pen, sx };
    }).sort((a, b) => a.pen - b.pen)[0];
    fo.setAttribute('x', cands.x); fo.setAttribute('y', cands.y); fo.setAttribute('width', W); fo.setAttribute('height', H);
    gnote.style.textAlign = cands.x + W / 2 < t.x - 30 ? 'right' : cands.x + W / 2 > t.x + 30 ? 'left' : 'center';
    const sx = gnote.style.textAlign === 'right' ? cands.x + W + 4 : gnote.style.textAlign === 'left' ? cands.x - 4 : t.x,
      sy = gnote.style.textAlign === 'center' ? (cands.y + H / 2 < t.y ? cands.y + H + 2 : cands.y - 2) : cands.y + H / 2;
    return [sx, sy];
  }
  function pointAt(id) {
    arrowG.textContent = ''; N.forEach((n) => n.g.classList.remove('pin'));
    if (!id || !by[id] || !vis(by[id])) return;
    const t = by[id];
    if (mobile.matches) { t.g.classList.add('pin'); return; }
    const [sx, sy] = placeNote(gnote.textContent, id), dx = t.x - sx, dy = t.y - sy, len = Math.hypot(dx, dy) || 1, ex = t.x - dx / len * (t.r + 10), ey = t.y - dy / len * (t.r + 10);
    [['arr b', arrow(sx + 2, sy + 3, ex + 2, ey + 2)], ['arr', arrow(sx, sy, ex, ey)]].forEach(([c, d]) => {
      const p = mk('path', { class: c, d, pathLength: 1 }, arrowG);
      if (!reduce) { p.style.strokeDasharray = '1'; p.animate([{ strokeDashoffset: 1 }, { strokeDashoffset: 0 }], { duration: 600, easing: 'ease-out', fill: 'both' }); }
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
      if (v && !prevVis.has(n.id) && !reduce) n.inner.animate([{ transform: 'scale(0)', opacity: 0 }, { transform: 'scale(1.15)', opacity: 1 }, { transform: 'scale(1)' }], { duration: 480, easing: 'ease-out' });
    });
    prevVis = cur;
    const pair = new Set();
    if (ask) ask.steps.forEach((s, i) => { if (i) { pair.add(ask.steps[i - 1][0] + '|' + s[0]); pair.add(s[0] + '|' + ask.steps[i - 1][0]); } });
    L.forEach((l) => {
      const on = l.from <= T && (!l.to || T < l.to) && vis(l.s) && vis(l.t); l.el.style.display = on ? '' : 'none';
      const hi = ask ? pair.has(l.s.id + '|' + l.t.id) : sel && (l.s.id === sel || l.t.id === sel);
      l.el.classList.toggle('hi', !!hi); l.el.classList.toggle('dim', !!keep && !hi);
      const dx = l.t.x - l.s.x, dy = l.t.y - l.s.y, len = Math.hypot(dx, dy) || 1;
      l.el.setAttribute('x1', l.s.x + dx / len * l.s.r); l.el.setAttribute('y1', l.s.y + dy / len * l.s.r);
      l.el.setAttribute('x2', l.t.x - dx / len * (l.t.r + 4)); l.el.setAttribute('y2', l.t.y - dy / len * (l.t.r + 4));
    });
    $('#range').value = T;
    const c = LOG[T];
    $('#tl').innerHTML = T >= TOTAL ? '<b>Today</b> · 120 commits · drag back to day one' : `<b>${fmtD(T)}</b> · commit ${T}/${TOTAL} · ${c.hash} "${esc(c.msg)}" by @${c.who}`;
    $('#play').textContent = playing ? '❚❚' : '▶'; $('#play').setAttribute('aria-label', playing ? 'Pause' : 'Play history');
    const dm = $('#dragme'); dm.hidden = touched || !!playing; dm.style.left = ((T - 1) / (TOTAL - 1) * 100) + '%'; dm.style.translate = T > TOTAL * .8 ? '-75% 0' : '-30px 0';
    if (!ask) { let i = 0; NOTES.forEach((n, k) => { if (n[0] <= T) i = k; }); if (i !== noteI || gnote.textContent === '') { noteI = i; setNote(NOTES[i][1], NOTES[i][2]); } }
    renderPanel();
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

  function choose(id) { ask = null; sel = id === sel ? null : id; noteI = -1; if (sel && !vis(by[sel])) T = TOTAL; render(); }
  function playStop() { clearInterval(playing); playing = null; }
  function startPlay(from) { playStop(); if (from) T = from; playing = setInterval(() => { T++; if (T >= TOTAL) { T = TOTAL; playStop(); } ask = null; render(); }, 90); render(); }
  $('#play').onclick = () => { touched = true; if (playing) { playStop(); render(); } else startPlay(T >= TOTAL ? 1 : T); };
  $('#range').oninput = (e) => { touched = true; playStop(); ask = null; sel = null; T = +e.target.value; render(); };
  $$('.asks [data-q]').forEach((b) => {
    b.onclick = () => {
      touched = true; playStop(); T = TOTAL; sel = null; ask = { ...ASKS[+b.dataset.q], q: b.textContent }; noteI = -1; render();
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
