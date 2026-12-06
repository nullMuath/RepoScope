import { useCallback, useEffect, useState } from 'react';
import { getBranch, getLanguages, getRepo, getTree } from '../services/github';
import { treeFromRecursive, withChildren, createTree, ancestors } from '../lib/tree';

/**
 * Loads everything the explorer needs for owner/name at a branch:
 * repo meta, branch head, languages, and the file tree (full, or lazy for huge repos).
 */
export function useRepo(owner, name, ref) {
  const [state, setState] = useState({ status: 'loading', error: null, repo: null, branch: null, languages: null, tree: null, lazy: false });
  const [loadingDirs, setLoadingDirs] = useState(() => new Set());

  useEffect(() => {
    const ac = new AbortController();
    const opts = { signal: ac.signal };
    setState((s) => ({ ...s, status: 'loading', error: null }));
    (async () => {
      try {
        const repo = await getRepo(owner, name, opts);
        const branch = await getBranch(owner, name, ref || repo.default_branch, opts);
        const [languages, full] = await Promise.all([
          getLanguages(owner, name, opts).catch(() => ({})),
          getTree(owner, name, branch.treeSha, true, opts),
        ]);
        let tree, lazy = false;
        if (full.truncated) {
          // Too big for one request: start from the top level, open folders on demand.
          const top = await getTree(owner, name, branch.treeSha, false, opts);
          tree = withChildren(createTree(), '', top.tree);
          lazy = true;
        } else {
          tree = treeFromRecursive(full.tree);
        }
        setState({ status: 'ready', error: null, repo, branch, languages, tree, lazy });
      } catch (error) {
        if (error.name === 'AbortError') return;
        setState((s) => ({ ...s, status: 'error', error }));
      }
    })();
    return () => ac.abort();
  }, [owner, name, ref]);

  /** Lazy mode only: fetch one folder's children. */
  const loadDir = useCallback(async (node) => {
    if (!state.lazy || state.tree?.children.has(node.path)) return;
    setLoadingDirs((s) => new Set(s).add(node.path));
    try {
      const res = await getTree(owner, name, node.sha, false);
      setState((s) => ({ ...s, tree: withChildren(s.tree, node.path, res.tree) }));
    } catch (error) {
      setState((s) => ({ ...s, dirError: error }));
    } finally {
      setLoadingDirs((s) => { const n = new Set(s); n.delete(node.path); return n; });
    }
  }, [owner, name, state.lazy, state.tree]);

  /** Lazy mode only: load every folder above `path` so a deep link can be shown. */
  const reveal = useCallback(async (path) => {
    if (!state.lazy || !state.tree) return;
    let tree = state.tree;
    try {
      for (const dir of ancestors(path)) {
        if (tree.children.has(dir)) continue;
        const node = tree.nodes.get(dir);
        if (!node) return;
        const res = await getTree(owner, name, node.sha, false);
        tree = withChildren(tree, dir, res.tree);
      }
    } finally {
      if (tree !== state.tree) setState((s) => ({ ...s, tree }));
    }
  }, [owner, name, state.lazy, state.tree]);

  return { ...state, loadDir, reveal, loadingDirs };
}
