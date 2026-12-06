import { buildSummaryContext, demoSummarizeRepo, parseSummary, summarizeRepo } from '../services/ai';
import { getFileText } from '../services/github';
import { allFilePaths } from './tree';

// Root files that say the most about a project, trimmed before sending.
const MANIFESTS = ['package.json', 'requirements.txt', 'pyproject.toml', 'Cargo.toml', 'go.mod', 'pom.xml', 'build.gradle', 'composer.json', 'Gemfile'];
const MANIFEST_MAX = 3000;

/**
 * Ask for the whole-repo summary. Demo mode runs a local preview; otherwise it calls the
 * summarize-repo edge function (which caches per commit and enforces the daily limit).
 * Resolves to { parsed, cached, demoPreview }.
 */
export async function loadRepoBrief({ owner, name, repo, branch, tree, languages, readme, demo }) {
  const paths = allFilePaths(tree);
  if (demo) {
    const res = await demoSummarizeRepo({ repo, languages, paths });
    return { ...res, parsed: parseSummary(res.summary) };
  }
  const present = MANIFESTS.filter((m) => tree.nodes.get(m)?.type === 'file');
  const manifests = {};
  await Promise.all(present.map(async (m) => {
    const res = await getFileText(owner, name, branch.commitSha, m, { size: tree.nodes.get(m).size, isPrivate: repo.private }).catch(() => null);
    if (res?.text) manifests[m] = res.text.slice(0, MANIFEST_MAX);
  }));
  const context = buildSummaryContext({ repo, languages, readme, paths, manifests });
  const res = await summarizeRepo({ owner, name, commitSha: branch.commitSha, context });
  return { ...res, parsed: parseSummary(res.summary) };
}
