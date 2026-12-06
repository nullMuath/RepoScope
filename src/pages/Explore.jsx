import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../hooks/useAuth';
import { useDocumentTitle } from '../hooks/useDocumentTitle';

const CATEGORIES = ['All', 'React & State', 'Build Tools', 'AI & Agents', 'Tiny & Clean', 'CSS & UI'];

const CURATED = [
  {
    owner: 'pmndrs',
    name: 'zustand',
    category: 'React & State',
    language: 'TypeScript',
    stars: '59k',
    demo: true,
    vibe: 'Bear necessities for React state — ultra-clean import graph.',
  },
  {
    owner: 'pmndrs',
    name: 'jotai',
    category: 'React & State',
    language: 'TypeScript',
    stars: '20k',
    vibe: 'Primitive and flexible atomic state management for React.',
  },
  {
    owner: 'sindresorhus',
    name: 'ky',
    category: 'Tiny & Clean',
    language: 'TypeScript',
    stars: '14k',
    vibe: 'Tiny, elegant HTTP client based on the browser Fetch API.',
  },
  {
    owner: 'vitejs',
    name: 'vite',
    category: 'Build Tools',
    language: 'TypeScript',
    stars: '75k',
    vibe: 'Next-generation frontend tooling — instant HMR and ES modules.',
  },
  {
    owner: 'honojs',
    name: 'hono',
    category: 'Tiny & Clean',
    language: 'TypeScript',
    stars: '25k',
    vibe: 'Ultrafast web framework built on Web Standards for edge & Node.',
  },
  {
    owner: 'shadcn-ui',
    name: 'ui',
    category: 'CSS & UI',
    language: 'TypeScript',
    stars: '92k',
    vibe: 'Accessible, composable React UI components you own directly.',
  },
  {
    owner: 'vercel',
    name: 'ai',
    category: 'AI & Agents',
    language: 'TypeScript',
    stars: '16k',
    vibe: 'The AI Toolkit for TypeScript — streaming, tool calls, and agents.',
  },
  {
    owner: 'preactjs',
    name: 'preact',
    category: 'React & State',
    language: 'JavaScript',
    stars: '37k',
    vibe: 'Fast 3kB alternative to React with the same modern API.',
  },
  {
    owner: 'colinhacks',
    name: 'zod',
    category: 'Tiny & Clean',
    language: 'TypeScript',
    stars: '38k',
    vibe: 'TypeScript-first schema validation with static type inference.',
  },
  {
    owner: 'tailwindlabs',
    name: 'tailwindcss',
    category: 'CSS & UI',
    language: 'TypeScript',
    stars: '89k',
    vibe: 'Utility-first CSS framework for rapid UI development.',
  },
  {
    owner: 'langchain-ai',
    name: 'langgraphjs',
    category: 'AI & Agents',
    language: 'TypeScript',
    stars: '3k',
    vibe: 'Build resilient stateful AI agent workflows as graphs.',
  },
  {
    owner: 'evanw',
    name: 'esbuild',
    category: 'Build Tools',
    language: 'Go',
    stars: '39k',
    vibe: 'An extremely fast bundler for the web written in Go.',
  },
];

const LANG_DOT = {
  TypeScript: '#6ea8fe',
  JavaScript: '#ffc65c',
  Go: '#4de3a1',
  CSS: '#c79bff',
};

export default function Explore() {
  const { user } = useAuth();
  const [cat, setCat] = useState('All');
  const [q, setQ] = useState('');
  useDocumentTitle('Explore');

  const items = useMemo(() => CURATED.filter((r) => {
    if (cat !== 'All' && r.category !== cat) return false;
    const hay = `${r.owner}/${r.name} ${r.vibe} ${r.language} ${r.category}`.toLowerCase();
    return hay.includes(q.trim().toLowerCase());
  }), [cat, q]);

  const linkFor = (r, view = '') => {
    if (r.demo && !user) return view === 'graph' ? '/demo?view=graph' : '/demo';
    return `/repo/${r.owner}/${r.name}${view === 'graph' ? '?view=graph' : ''}`;
  };

  return (
    <div className="page">
      <header className="exp-hero">
        <div>
          <span className="mono ai-kicker">CURATED GALAXY</span>
          <h1 className="page-title">Explore<span className="out">.</span></h1>
          <p className="lead">Hand-picked open-source repos with clean architecture — jump straight into their Star Graph or Overview.</p>
        </div>
        {!user && (
          <div className="exp-guest-note">
            <p className="mono muted">Want to explore any repo with AI?</p>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <Link className="btn sm main" to="/demo?view=graph">✦ Try Live Demo Graph</Link>
              <Link className="btn sm" to="/login?next=/explore">Sign in</Link>
            </div>
          </div>
        )}
      </header>

      <div className="exp-controls">
        <div className="exp-cats" role="tablist" aria-label="Categories">
          {CATEGORIES.map((c) => (
            <button
              key={c}
              role="tab"
              aria-selected={cat === c}
              className={`chip ${cat === c ? 'act' : ''}`}
              onClick={() => setCat(c)}
            >
              {c}
            </button>
          ))}
        </div>
        <input
          type="search"
          className="field mono exp-search"
          placeholder="Filter curated repos…"
          aria-label="Filter curated repos"
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
      </div>

      {items.length === 0 && <p className="muted">No repos match that filter.</p>}

      <div className="exp-grid">
        {items.map((r) => (
          <article key={`${r.owner}/${r.name}`} className="exp-card grain">
            <span className="stamp">{r.demo && !user ? 'free demo' : r.category}</span>
            <p className="mono muted exp-owner">{r.owner} /</p>
            <h3>{r.name}</h3>
            <p className="exp-vibe">{r.vibe}</p>
            <div className="exp-meta mono">
              <span className="exp-lang">
                <i style={{ background: LANG_DOT[r.language] || 'var(--lilac)' }} />
                {r.language}
              </span>
              <span>★ {r.stars}</span>
            </div>
            <div className="exp-acts">
              <Link className="btn sm main" to={linkFor(r, 'graph')}>✦ Star Graph</Link>
              <Link className="btn sm" to={linkFor(r)}>Overview</Link>
              <a
                className="btn sm exp-gh"
                href={`https://github.com/${r.owner}/${r.name}`}
                target="_blank"
                rel="noreferrer"
                aria-label={`View ${r.owner}/${r.name} on GitHub`}
              >
                <svg viewBox="0 0 16 16" width="14" height="14" fill="currentColor" aria-hidden="true">
                  <path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82a7.6 7.6 0 0 1 4 0c1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.01 8.01 0 0 0 16 8c0-4.42-3.58-8-8-8z" />
                </svg>
                GitHub ↗
              </a>
            </div>
          </article>
        ))}
      </div>
    </div>
  );
}
