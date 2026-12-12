import * as d3 from 'd3';

const overlap = (a, b) => a.some(([s1, e1]) => b.some(([s2, e2]) => s1 < e2 && s2 < e1));

/**
 * Give deleted files a spot around today's nodes, which never move: that keeps the graph calm while scrubbing.
 * Files that never existed at the same time may sit closer together. Moved files start where their new version is.
 */
export function placeGhosts(ghosts, heads, lifeOf) {
  if (!ghosts.length) return;
  const byId = new Map(heads.map((n) => [n.id, n]));
  const mean = (list) => ({ x: d3.mean(list, (n) => n.x) || 0, y: d3.mean(list, (n) => n.y) || 0 });
  const mid = mean(heads);
  const reach = Math.max(160, d3.quantile(heads.map((n) => Math.hypot(n.x - mid.x, n.y - mid.y)).sort(d3.ascending), 0.8) || 0);
  const folders = d3.group(heads, (n) => n.folder);
  const lost = [...new Set(ghosts.map((g) => g.folder).filter((f) => !folders.has(f)))];
  const home = new Map(lost.map((f, i) => {
    const a = (i / lost.length) * Math.PI * 2 - Math.PI / 2;
    return [f, { x: mid.x + Math.cos(a) * reach * 0.75, y: mid.y + Math.sin(a) * reach * 0.75 }];
  }));
  for (const [f, list] of folders) home.set(f, mean(list));

  const successor = (g) => { // follow a.js -> b.js -> c.js to the file that is still here
    let p = g.life.movedTo;
    for (let i = 0; p && i < 20; i++) { if (byId.has(p)) return byId.get(p); p = lifeOf(p)?.movedTo; }
    return null;
  };
  const free = [];
  ghosts.forEach((g, i) => {
    const s = successor(g);
    if (s) { g.x = s.x; g.y = s.y; g.pinned = true; return; }
    const h = home.get(g.folder), a = i * 2.4, r = 24 + 13 * Math.sqrt(i); // golden-angle spiral: no randomness, same layout every time
    g.x = h.x + Math.cos(a) * r; g.y = h.y + Math.sin(a) * r;
    free.push(g);
  });
  const others = [...heads.map((n) => ({ n, spans: lifeOf(n.id)?.spans || [[0, Infinity]] })), ...ghosts.map((n) => ({ n, spans: n.life.spans }))];
  const gaps = new Map(free.map((g) => [g, others.filter((o) => o.n !== g).map((o) => ({ n: o.n, min: overlap(g.life.spans, o.spans) ? 84 : 40 }))]));
  for (let k = 0; k < 90; k++) {
    for (const g of free) {
      const h = home.get(g.folder);
      let dx = (h.x - g.x) * 0.015, dy = (h.y - g.y) * 0.015;
      for (const { n, min } of gaps.get(g)) {
        const ex = g.x - n.x, ey = g.y - n.y, d = Math.hypot(ex, ey) || 0.1;
        if (d < min) { const push = ((min - d) / d) * 0.45; dx += (ex || 0.1) * push; dy += ey * push; }
      }
      const len = Math.hypot(dx, dy), cap = len > 30 ? 30 / len : 1;
      g.x += dx * cap; g.y += dy * cap;
    }
  }
}

/** Draws the past on top of the live graph: deleted files, and the links as they were at the current step. */
export function createHistoryLayer(svgEl, { heads, ghosts, radius, colorOf, linkPath, onSelect, onHover }) {
  const svg = d3.select(svgEl);
  const world = svg.select('g.sg-world');
  svg.classed('is-history', true);
  const byId = new Map([...heads, ...ghosts].map((n) => [n.id, n]));

  const linkG = world.insert('g', 'g.sg-nodes').attr('class', 'sg-hlinks');
  let link = linkG.selectAll('path');

  const ghostG = world.select('g.sg-nodes').append('g').attr('class', 'sg-ghosts');
  const ghost = ghostG.selectAll('g').data(ghosts, (d) => d.id).join('g').attr('class', 'sg-node sg-ghost h-off').style('cursor', 'pointer');
  ghost.append('circle').attr('class', 'sg-halo').attr('r', (d) => radius(d) + 6).attr('fill', 'none');
  ghost.append('circle').attr('class', 'sg-ring').attr('r', (d) => radius(d) + 12).attr('fill', 'none');
  ghost.append('circle').attr('class', 'sg-dot').attr('r', radius).attr('fill', colorOf);
  ghost.append('text').attr('class', 'sg-label').attr('dy', (d) => radius(d) + 18).attr('text-anchor', 'middle').text((d) => d.name);

  const node = world.selectAll('.sg-node');
  const mark = node.append('g').attr('class', 'h-mark');
  mark.append('circle').attr('class', 'h-ring').attr('r', (d) => radius(d) + 5);
  mark.append('path').attr('class', 'h-cross').attr('d', 'M-4,-4L4,4M4,-4L-4,4');

  const redraw = () => {
    link.attr('d', linkPath);
    ghost.attr('transform', (d) => `translate(${d.x},${d.y})`);
  };

  ghost
    .on('click', (event, d) => { event.stopPropagation(); onSelect(d.id); })
    .on('mouseenter', (_, d) => onHover(d))
    .on('mouseleave', () => onHover(null))
    .call(d3.drag().on('drag', (event, d) => { d.x = event.x; d.y = event.y; redraw(); }));
  redraw();

  let first = true;
  return {
    redraw,
    update(view) {
      node.each(function paint(d) {
        const m = view.marks.get(d.id);
        const visible = view.alive.has(d.id) || m === 'gone';
        const cl = this.classList;
        const entering = visible && cl.contains('h-off');
        cl.toggle('h-off', !visible);
        cl.toggle('h-enter', entering && !first);
        cl.toggle('h-born', m === 'born');
        cl.toggle('h-mod', m === 'mod');
        cl.toggle('h-gone', m === 'gone');
      });
      link = linkG.selectAll('path')
        .data(view.edges.map((e) => ({ source: byId.get(e.source), target: byId.get(e.target) })).filter((e) => e.source && e.target), (e) => `${e.source.id}>${e.target.id}`)
        .join((enter) => enter.append('path').attr('class', first ? 'sg-link' : 'sg-link h-enter'));
      first = false;
      redraw();
    },
    destroy() {
      svg.classed('is-history', false);
      linkG.remove();
      ghostG.remove();
      mark.remove();
      node.classed('h-off h-enter h-born h-mod h-gone', false);
    },
  };
}
