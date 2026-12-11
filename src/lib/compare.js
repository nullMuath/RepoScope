/**
 * Head-to-head comparison: scanning both repos, turning the scans into a compact
 * serializable snapshot, scoring metrics, and saving comparisons
 * (Supabase when signed in, localStorage otherwise or until 003_comparisons.sql is applied).
 */
import { parseRepoInput } from './validators';
import { treeFromRecursive, allFilePaths } from './tree';
import { analyzeRepoGraph } from './analyzer';
import { getBranch, getFileText, getLanguages, getReadme, getRepo, getTree } from '../services/github';

/* ---------- pair keys and URLs ---------- */

export const repoKey = (owner, name) => `${owner}/${name}`.toLowerCase();

export { compareUrl } from './compareUrl';

/** Parse the splat after /compare/ into two repo refs. */
export function parseCompareSplat(splat) {
  if (!splat) return null;
  const [left, right] = splat.split('...');
  const a = parseRepoInput(left);
  const b = parseRepoInput(right);
  if (!a || !b) return null;
  return { a: `${a.owner}/${a.name}`, b: `${b.owner}/${b.name}` };
}

/**
 * Pull up to two repo refs out of whatever was pasted:
 * "zustand vs jotai" style text, two URLs, "a/b, c/d", "a/b...c/d".
 */
export function extractRepoPair(text) {
  const parts = String(text || '')
    .split(/\s+vs\.?\s+|\.\.\.|[\s,;|]+/i)
    .map((s) => s.trim())
    .filter(Boolean);
  const found = [];
  for (const p of parts) {
    const r = parseRepoInput(p);
    if (r) found.push(`${r.owner}/${r.name}`);
    if (found.length === 2) break;
  }
  return found;
}

/* ---------- scanning ---------- */

const MANIFESTS = ['package.json', 'pyproject.toml', 'Cargo.toml', 'go.mod', 'requirements.txt', 'composer.json', 'Gemfile', 'pom.xml'];

/**
 * Scan one repo. onStep({ step: 'meta'|'tree'|'graph'|'done', done, total }) reports progress.
 * Returns { snapshot, aiContext }.
 */
export async function scanRepo(spec, { onStep, signal } = {}) {
  const parsed = parseRepoInput(spec);
  if (!parsed) throw new Error(`"${spec}" isn't a repo. Use owner/repo or a GitHub link.`);
  const { owner, name } = parsed;

  onStep?.({ step: 'meta' });
  const repo = await getRepo(owner, name, { signal });
  const [branch, languages] = await Promise.all([
    getBranch(repo.owner.login, repo.name, repo.default_branch, { signal }),
    getLanguages(repo.owner.login, repo.name, { signal }).catch(() => ({})),
  ]);
  const o = repo.owner.login;
  const n = repo.name;

  onStep?.({ step: 'tree' });
  const rawTree = await getTree(o, n, branch.treeSha, true, { signal });
  const tree = treeFromRecursive(rawTree.tree || []);

  onStep?.({ step: 'graph', done: 0, total: 0 });
  const graph = await analyzeRepoGraph({
    owner: o, name: n, repo, branch, tree, signal,
    onProgress: ({ done, total }) => onStep?.({ step: 'graph', done, total }),
  });

  const nodes = graph.nodes;
  const lines = nodes.reduce((s, x) => s + (x.lines || 0), 0);
  const hubs = [...nodes].sort((x, y) => y.fanIn - x.fanIn).slice(0, 5)
    .filter((h) => h.fanIn > 0)
    .map((h) => ({ path: h.path, fanIn: h.fanIn, fanOut: h.fanOut }));
  const totalLangBytes = Object.values(languages).reduce((s, v) => s + v, 0) || 1;

  const snapshot = {
    key: repoKey(o, n),
    owner: o,
    name: n,
    fullName: repo.full_name,
    avatar: repo.owner?.avatar_url || '',
    description: repo.description || '',
    htmlUrl: repo.html_url,
    homepage: repo.homepage || '',
    topics: (repo.topics || []).slice(0, 8),
    language: repo.language,
    languages,
    langShare: Object.entries(languages).slice(0, 4).map(([k, v]) => [k, Math.round((v / totalLangBytes) * 100)]),
    license: repo.license?.spdx_id && repo.license.spdx_id !== 'NOASSERTION' ? repo.license.spdx_id : (repo.license?.name || null),
    archived: Boolean(repo.archived),
    defaultBranch: repo.default_branch,
    commitSha: branch.commitSha,
    commitDate: branch.date,
    m: {
      stars: repo.stargazers_count || 0,
      forks: repo.forks_count || 0,
      watchers: repo.subscribers_count ?? repo.watchers_count ?? 0,
      openIssues: repo.open_issues_count || 0,
      createdAt: repo.created_at,
      pushedAt: repo.pushed_at || branch.date,
      totalFiles: tree.fileCount,
      sourceFiles: nodes.length,
      edges: graph.edges.length,
      dead: graph.deadCount || 0,
      lines,
      truncated: Boolean(graph.truncated),
    },
    hubs,
  };

  onStep?.({ step: 'done' });
  const aiContext = await buildAiContext({ owner: o, name: n, repo, branch, tree, snapshot, signal }).catch(() => null);
  return { snapshot, aiContext };
}

/** Compact per-side context for the AI verdict (smaller than the single-repo summary context). */
async function buildAiContext({ owner, name, repo, branch, tree, snapshot, signal }) {
  const paths = allFilePaths(tree)
    .sort((a, b) => a.split('/').length - b.split('/').length || a.localeCompare(b))
    .slice(0, 120);
  const readme = await getReadme(owner, name, branch.commitSha, { signal }).catch(() => null);
  const manifests = {};
  const present = MANIFESTS.filter((m) => tree.nodes.get(m)?.type === 'file').slice(0, 2);
  await Promise.all(present.map(async (m) => {
    const res = await getFileText(owner, name, branch.commitSha, m, { size: tree.nodes.get(m).size, isPrivate: repo.private, signal }).catch(() => null);
    if (res?.text) manifests[m] = res.text.slice(0, 1500);
  }));
  return {
    repo: snapshot.fullName,
    description: snapshot.description,
    topics: snapshot.topics,
    languages: Object.keys(snapshot.languages).slice(0, 6),
    license: snapshot.license,
    readme: (readme || '').slice(0, 2500),
    paths,
    manifests,
    hubs: snapshot.hubs.map((h) => h.path),
  };
}

export { METRIC_GROUPS, derive, rowWinner, scoreboard, quickVerdict } from './compareMetrics';

export {
  listComparisons, getComparison, saveComparison, saveVerdict, deleteComparison, loadPairChat, savePairChat,
} from './compareStore';
