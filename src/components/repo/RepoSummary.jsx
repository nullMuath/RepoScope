import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../../hooks/useAuth';
import { buildSummaryContext, demoSummarizeRepo, parseSummary, summarizeRepo } from '../../services/ai';
import { getFileText } from '../../services/github';
import { friendly } from '../../services/errors';
import { allFilePaths } from '../../lib/tree';
import { Spinner } from '../ui/Spinner';

// Root files that say the most about a project, trimmed before sending.
const MANIFESTS = ['package.json', 'requirements.txt', 'pyproject.toml', 'Cargo.toml', 'go.mod', 'pom.xml', 'build.gradle', 'composer.json', 'Gemfile'];
const MANIFEST_MAX = 3000;

/**
 * Whole-repo AI Summary card + Guided Tour launcher.
 * Runs on click so browsing never spends AI quota unexpectedly.
 * In /demo mode, runs a local preview so visitors can try it without signing in.
 */
export default function RepoSummary({ owner, name, repo, branch, tree, languages, readme, demo, onNavigate, onStartTour, tourLoading }) {
  const { user } = useAuth();
  const [state, setState] = useState({ status: 'idle' });
  const canUseLive = Boolean(user && !demo);

  async function run() {
    setState({ status: 'loading' });
    try {
      const paths = allFilePaths(tree);
      if (demo) {
        const res = await demoSummarizeRepo({ repo, languages, paths });
        setState({ status: 'ready', ...res, parsed: parseSummary(res.summary) });
        return;
      }
      const present = MANIFESTS.filter((m) => tree.nodes.get(m)?.type === 'file');
      const manifests = {};
      await Promise.all(present.map(async (m) => {
        const res = await getFileText(owner, name, branch.commitSha, m, { size: tree.nodes.get(m).size, isPrivate: repo.private }).catch(() => null);
        if (res?.text) manifests[m] = res.text.slice(0, MANIFEST_MAX);
      }));
      const context = buildSummaryContext({ repo, languages, readme, paths, manifests });
      const res = await summarizeRepo({ owner, name, commitSha: branch.commitSha, context });
      setState({ status: 'ready', ...res, parsed: parseSummary(res.summary) });
    } catch (error) {
      setState({ status: 'error', error });
    }
  }

  return (
    <section className="ai-card grain" aria-labelledby="ai-h">
      <span className="stamp">{demo ? 'AI · demo' : 'AI'}</span>
      <h3 id="ai-h">What is this repo?</h3>

      {state.status === 'idle' && (
        <>
          <p>Get a plain-English breakdown of what this project does, how it's structured, and which files to read first — or launch a guided tour.</p>
          <div className="ai-card-acts">
            {(canUseLive || demo) ? (
              <button className="btn main" onClick={run}>✦ Summarize repo</button>
            ) : (
              <Link className="btn main" to={`/login?next=${encodeURIComponent(`/repo/${owner}/${name}`)}`}>Sign in to summarize</Link>
            )}
            {(canUseLive || demo) && onStartTour && (
              <button className="btn" onClick={onStartTour} disabled={tourLoading}>
                {tourLoading ? 'Building tour…' : '▸ Guided tour'}
              </button>
            )}
          </div>
          <p className="hand aside">{demo ? 'try it live — no login needed' : 'reads the structure, not your secrets'}</p>
        </>
      )}

      {state.status === 'loading' && <Spinner label="Reading the repo…" />}

      {state.status === 'error' && (
        <>
          <p className="flag r">{friendly(state.error)}</p>
          <div className="ai-card-acts">
            <button className="btn" onClick={run}>Try again</button>
            {onStartTour && <button className="btn" onClick={onStartTour} disabled={tourLoading}>▸ Guided tour</button>}
          </div>
        </>
      )}

      {state.status === 'ready' && state.parsed && (
        <>
          {state.parsed.paragraphs ? (
            <div className="ai-text">
              {state.parsed.paragraphs.map((para, i) => <p key={i}>{para}</p>)}
            </div>
          ) : (
            <div className="ai-structured">
              {state.parsed.summary && (
                <div className="ai-sec">
                  <span className="mono ai-kicker">Overview</span>
                  <p>{state.parsed.summary}</p>
                </div>
              )}
              {state.parsed.architecture && (
                <div className="ai-sec">
                  <span className="mono ai-kicker">How it’s built</span>
                  <p>{state.parsed.architecture}</p>
                </div>
              )}
              {state.parsed.startHere?.length > 0 && (
                <div className="ai-sec">
                  <span className="mono ai-kicker">Start reading here</span>
                  <ul className="ai-picks">
                    {state.parsed.startHere.map((item) => (
                      <li key={item.path}>
                        <button className="file-chip mono" onClick={() => onNavigate?.(item.path)}>
                          <span>{item.path}</span>
                          <span aria-hidden="true">→</span>
                        </button>
                        <span className="ai-pick-why">{item.reason}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}

          <div className="ai-card-foot">
            {onStartTour && (
              <button className="btn sm main" onClick={onStartTour} disabled={tourLoading}>
                {tourLoading ? 'Building tour…' : '▸ Take guided tour'}
              </button>
            )}
            <p className="mono muted">
              {state.demoPreview ? 'Demo preview' : state.cached ? 'Cached for this commit' : 'Fresh'} · {branch.commitSha.slice(0, 7)}
            </p>
          </div>
        </>
      )}
    </section>
  );
}
