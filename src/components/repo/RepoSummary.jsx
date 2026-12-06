import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../../hooks/useAuth';
import { buildSummaryContext, summarizeRepo } from '../../services/ai';
import { getFileText } from '../../services/github';
import { friendly } from '../../services/errors';
import { allFilePaths } from '../../lib/tree';
import { Spinner } from '../ui/Spinner';

// Root files that say the most about a project, trimmed before sending.
const MANIFESTS = ['package.json', 'requirements.txt', 'pyproject.toml', 'Cargo.toml', 'go.mod', 'pom.xml', 'build.gradle', 'composer.json', 'Gemfile'];
const MANIFEST_MAX = 3000;

/** "Summarize with AI" card. Runs only on click, so browsing a repo never spends AI quota. */
export default function RepoSummary({ owner, name, repo, branch, tree, languages, readme, demo }) {
  const { user } = useAuth();
  const [state, setState] = useState({ status: 'idle' });

  async function run() {
    setState({ status: 'loading' });
    try {
      const present = MANIFESTS.filter((m) => tree.nodes.get(m)?.type === 'file');
      const manifests = {};
      await Promise.all(present.map(async (m) => {
        const res = await getFileText(owner, name, branch.commitSha, m, { size: tree.nodes.get(m).size, isPrivate: repo.private }).catch(() => null);
        if (res?.text) manifests[m] = res.text.slice(0, MANIFEST_MAX);
      }));
      const context = buildSummaryContext({ repo, languages, readme, paths: allFilePaths(tree), manifests });
      const res = await summarizeRepo({ owner, name, commitSha: branch.commitSha, context });
      setState({ status: 'ready', ...res });
    } catch (error) {
      setState({ status: 'error', error });
    }
  }

  return (
    <section className="ai-card grain" aria-labelledby="ai-h">
      <span className="stamp">AI</span>
      <h3 id="ai-h">What is this repo?</h3>
      {state.status === 'idle' && (
        <>
          <p>A short, plain-English summary: what it does, how it's built, and where to start reading.</p>
          {user && !demo
            ? <button className="btn main" onClick={run}>Summarize with AI</button>
            : <Link className="btn main" to={`/login?next=${encodeURIComponent(`/repo/${owner}/${name}`)}`}>Sign in to summarize</Link>}
          <p className="hand aside">reads the structure, not your secrets</p>
        </>
      )}
      {state.status === 'loading' && <Spinner label="Reading the repo…" />}
      {state.status === 'error' && (
        <>
          <p className="flag r">{friendly(state.error)}</p>
          <button className="btn" onClick={run}>Try again</button>
        </>
      )}
      {state.status === 'ready' && (
        <>
          <div className="ai-text">
            {state.summary.split(/\n{2,}/).map((para, i) => <p key={i}>{para}</p>)}
          </div>
          <p className="mono muted">{state.cached ? 'Cached for this commit' : 'Fresh'} · {branch.commitSha.slice(0, 7)}</p>
        </>
      )}
    </section>
  );
}
