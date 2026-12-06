/**
 * File tree model built for big repos.
 *
 * - Children are stored per folder (Map<dirPath, node[]>) and sorted once.
 * - The UI only ever walks *expanded* folders (flatten), so 100k files with everything closed costs nothing.
 * - When GitHub's recursive tree is truncated (very large repos), folders start "unloaded" and are fetched
 *   one level at a time when opened.
 *
 * node: { path, name, type: 'dir' | 'file', size?, sha }
 */

const collator = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });
const byDirThenName = (a, b) => (a.type === b.type ? collator.compare(a.name, b.name) : a.type === 'dir' ? -1 : 1);

const toNode = (e, prefix = '') => {
  const path = prefix ? `${prefix}/${e.path}` : e.path;
  return {
    path,
    name: path.slice(path.lastIndexOf('/') + 1),
    type: e.type === 'tree' ? 'dir' : e.type === 'commit' ? 'submodule' : 'file',
    size: e.size,
    sha: e.sha,
  };
};
const parentOf = (path) => { const i = path.lastIndexOf('/'); return i < 0 ? '' : path.slice(0, i); };

export function createTree() {
  return { children: new Map(), nodes: new Map(), complete: false, fileCount: 0, dirCount: 0 };
}

/** Full recursive listing (not truncated): everything is known up front. */
export function treeFromRecursive(entries) {
  const t = createTree();
  t.children.set('', []);
  for (const e of entries) {
    const n = toNode(e);
    t.nodes.set(n.path, n);
    if (n.type === 'dir') { t.dirCount++; if (!t.children.has(n.path)) t.children.set(n.path, []); } else t.fileCount++;
    const p = parentOf(n.path);
    if (!t.children.has(p)) t.children.set(p, []);
    t.children.get(p).push(n);
  }
  for (const list of t.children.values()) list.sort(byDirThenName);
  t.complete = true;
  return t;
}

/** Add one folder's direct children (lazy mode). Returns a new tree object so React re-renders. */
export function withChildren(t, dirPath, entries) {
  const next = { ...t, children: new Map(t.children), nodes: new Map(t.nodes) };
  const list = entries.map((e) => toNode(e, dirPath)).sort(byDirThenName);
  for (const n of list) next.nodes.set(n.path, n);
  next.children.set(dirPath, list);
  return next;
}

export const isLoaded = (t, dirPath) => t.children.has(dirPath);

/** Visible rows for the current expanded set: [{ node, depth }] */
export function flatten(t, expanded) {
  const rows = [];
  const walk = (dir, depth) => {
    const list = t.children.get(dir);
    if (!list) return;
    for (const node of list) {
      rows.push({ node, depth });
      if (node.type === 'dir' && expanded.has(node.path)) walk(node.path, depth + 1);
    }
  };
  walk('', 0);
  return rows;
}

/** All ancestor folders of a path, outermost first: 'a/b/c.js' -> ['a', 'a/b'] */
export function ancestors(path) {
  const parts = path.split('/');
  const out = [];
  for (let i = 1; i < parts.length; i++) out.push(parts.slice(0, i).join('/'));
  return out;
}

/** Case-insensitive search over every known path. Name matches rank above folder matches. */
export function searchPaths(t, query, limit = 2000) {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const hits = [];
  for (const n of t.nodes.values()) {
    if (n.type !== 'file') continue;
    const p = n.path.toLowerCase();
    const i = p.indexOf(q);
    if (i < 0) continue;
    const inName = i >= p.length - n.name.length;
    hits.push({ node: n, score: (inName ? 0 : 1000) + n.path.length });
    if (hits.length > limit * 4) break;
  }
  hits.sort((a, b) => a.score - b.score);
  return hits.slice(0, limit).map((h) => ({ node: h.node, depth: 0, flat: true }));
}

/** Every file path we know about (for the AI summary context). */
export const allFilePaths = (t) => [...t.nodes.values()].filter((n) => n.type === 'file').map((n) => n.path);
