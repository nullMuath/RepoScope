import { analyzeRepoGraph } from './analyzer';
import { flowTerms, rankFiles } from './flow';
import { getFileText } from '../services/github';

/** "where can I find…", "which file has…", "locate…" */
export const isFindQuestion = (q) => /(where (can|do|is|are|does|did)|which (file|files|page|component)|find|locate|search|look for|show me (the )?(code|file|where))/i.test(q);

const clean = (l) => l.trim().replace(/`/g, "'").slice(0, 96);

/**
 * Search the whole repo for the lines a question is about.
 * Returns { terms, hits: [{ path, line, text }] } (best first), or { terms, hits: [] }.
 */
export async function findInRepo({ question, owner, name, repo, branch, tree }) {
  const FILLER = new Set(['find', 'code', 'file', 'files', 'locate', 'search', 'look', 'show', 'page', 'component', 'line', 'lines', 'where', 'section']);
  const t = flowTerms(question);
  const base = t.base.filter((x) => !FILLER.has(x));
  const all = t.all.filter((x) => !FILLER.has(x));
  if (!all.length) return { terms: base, hits: [] };
  const graph = await analyzeRepoGraph({ owner, name, repo, branch, tree });
  const { ranked } = rankFiles(question, graph.nodes);
  const files = ranked.slice(0, 6);
  const out = [];
  await Promise.all(files.map(async ({ node }, fi) => {
    const tn = tree.nodes.get(node.path);
    const res = await getFileText(owner, name, branch.commitSha, node.path, { size: tn?.size, isPrivate: repo.private }).catch(() => null);
    if (!res?.text) return;
    const lines = res.text.split('\n');
    const scored = [];
    lines.forEach((l, i) => {
      const low = l.toLowerCase();
      const distinct = all.filter((t) => low.includes(t));
      if (!distinct.length) return;
      const typed = distinct.filter((t) => base.includes(t)).length;
      scored.push({ path: node.path, line: i + 1, text: clean(l), score: distinct.length + typed * 2 - fi * 0.3 });
    });
    scored.sort((a, b) => b.score - a.score).slice(0, 2).forEach((h) => out.push(h));
  }));
  out.sort((a, b) => b.score - a.score);
  return { terms: base, hits: out.slice(0, 8) };
}

/** Chat text for a find result, using [[path:line]] so each hit is a clickable "jump and highlight". */
export function findAnswer(question, { terms, hits }) {
  if (!hits.length) return `I couldn't find code for that. Try other words${terms.length ? ` than ${terms.map((t) => `“${t}”`).join(', ')}` : ''}.`;
  const lead = `Found ${hits.length} place${hits.length > 1 ? 's' : ''} for ${terms.map((t) => `“${t}”`).join(' + ')}. Click one to jump to it:`;
  return `${lead}\n\n${hits.map((h) => `[[${h.path}:${h.line}]] \`${h.text}\``).join('\n')}`;
}
