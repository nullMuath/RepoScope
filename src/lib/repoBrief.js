import {
  buildSummaryContext,
  demoGenerateTour,
  demoSummarizeRepo,
  generateTour,
  isLocalAiConfigured,
  parseSummary,
  summarizeRepo,
} from '../services/ai';
import { getFileText } from '../services/github';
import { allFilePaths } from './tree';
import { aiCacheKey, dedupeAi, readAiCache, writeAiCache } from './aiCache';

// Root files that say the most about a project, trimmed before sending.
const MANIFESTS = ['package.json', 'requirements.txt', 'pyproject.toml', 'Cargo.toml', 'go.mod', 'pom.xml', 'build.gradle', 'composer.json', 'Gemfile'];
const MANIFEST_MAX = 3000;

async function fetchManifests({ owner, name, repo, branch, tree }) {
  const present = MANIFESTS.filter((m) => tree.nodes.get(m)?.type === 'file');
  const manifests = {};
  await Promise.all(present.map(async (m) => {
    const res = await getFileText(owner, name, branch.commitSha, m, {
      size: tree.nodes.get(m).size,
      isPrivate: repo.private,
    }).catch(() => null);
    if (res?.text) manifests[m] = res.text.slice(0, MANIFEST_MAX);
  }));
  return manifests;
}

/** Synchronously return a cached whole-repo summary if available. */
export function getCachedRepoBrief(owner, name, commitSha) {
  const hit = readAiCache('summary', owner, name, commitSha);
  if (!hit) return null;
  return { ...hit, cached: true, parsed: parseSummary(hit.summary) };
}

/**
 * Ask for the whole-repo summary. Checks memory + localStorage first so reloading,
 * switching tabs, or reopening a repo from Library makes zero AI requests.
 * Resolves to { parsed, cached, demoPreview }.
 */
export async function loadRepoBrief({ owner, name, repo, branch, tree, languages, readme, demo }) {
  const commitSha = branch?.commitSha;
  const cachedHit = getCachedRepoBrief(owner, name, commitSha);
  if (cachedHit) return cachedHit;

  const key = aiCacheKey('summary', owner, name, commitSha);
  return dedupeAi(key, async () => {
    const again = getCachedRepoBrief(owner, name, commitSha);
    if (again) return again;

    const paths = allFilePaths(tree);
    const localAi = demo ? await isLocalAiConfigured() : false;
    if (demo && !localAi) {
      const res = await demoSummarizeRepo({ repo, languages, paths });
      writeAiCache('summary', owner, name, commitSha, res);
      return { ...res, parsed: parseSummary(res.summary) };
    }
    const manifests = await fetchManifests({ owner, name, repo, branch, tree });
    const context = buildSummaryContext({ repo, languages, readme, paths, manifests });
    const res = await summarizeRepo({ owner, name, commitSha, context });
    writeAiCache('summary', owner, name, commitSha, res);
    return { ...res, parsed: parseSummary(res.summary) };
  });
}

/** Synchronously return a cached guided tour if available. */
export function getCachedRepoTour(owner, name, commitSha) {
  const hit = readAiCache('tour', owner, name, commitSha);
  if (!hit?.stops?.length) return null;
  return { ...hit, cached: true };
}

/**
 * Load or generate the guided tour for a repo commit.
 * Cached in memory + localStorage + deduplicated in-flight so rebuilding never
 * re-requests Gemini on reload or reopen.
 */
export async function loadRepoTour({ owner, name, repo, branch, tree, languages, readme, demo, localAi }) {
  const commitSha = branch?.commitSha;
  const cachedHit = getCachedRepoTour(owner, name, commitSha);
  if (cachedHit) return cachedHit;

  const key = aiCacheKey('tour', owner, name, commitSha);
  return dedupeAi(key, async () => {
    const again = getCachedRepoTour(owner, name, commitSha);
    if (again) return again;

    const paths = allFilePaths(tree);
    if (demo && !localAi) {
      const res = await demoGenerateTour({ repo, paths });
      writeAiCache('tour', owner, name, commitSha, res);
      return res;
    }
    const manifests = await fetchManifests({ owner, name, repo, branch, tree });
    const context = buildSummaryContext({ repo, languages, readme, paths, manifests });
    const res = await generateTour({ owner, name, commitSha, context });
    writeAiCache('tour', owner, name, commitSha, res);
    return res;
  });
}
