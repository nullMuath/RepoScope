import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../../hooks/useAuth';
import { listReposOf, listUserRepos } from '../../services/github';
import { listSavedRepos } from '../../services/db';
import { friendly } from '../../services/errors';
import { parseRepoInput } from '../../lib/validators';
import { ago } from '../../lib/format';

const LOGIN_RE = /^@?([a-z\d](?:[a-z\d-]{0,38}))$/i;
const fromGitHub = (r) => ({ owner: r.owner.login, name: r.name, note: r.pushed_at ? ago(r.pushed_at) : '' });
const idOf = (r) => `${r.owner}/${r.name}`.toLowerCase();

/** "Change repo" in the top bar: your own repos, the ones you opened before, or any link. Keeps the current view. */
export default function RepoSwitcher({ owner, name, view }) {
  const [open, setOpen] = useState(false);
  const box = useRef(null);
  const trigger = useRef(null);

  useEffect(() => {
    if (!open) return undefined;
    const onDown = (e) => { if (!box.current?.contains(e.target)) setOpen(false); };
    const onKey = (e) => { if (e.key === 'Escape') { setOpen(false); trigger.current?.focus(); } };
    document.addEventListener('pointerdown', onDown);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('pointerdown', onDown); document.removeEventListener('keydown', onKey); };
  }, [open]);

  return (
    <div className="rs-box" ref={box}>
      <button ref={trigger} type="button" className="rs-btn mono" onClick={() => setOpen((o) => !o)} aria-expanded={open} aria-haspopup="dialog">
        Change repo <span aria-hidden="true">▾</span>
      </button>
      {open && <SwitcherMenu current={`${owner}/${name}`.toLowerCase()} view={view} onDone={() => setOpen(false)} />}
    </div>
  );
}

function SwitcherMenu({ current, view, onDone }) {
  const { user, githubLogin } = useAuth();
  const navigate = useNavigate();
  const [text, setText] = useState('');
  const [mine, setMine] = useState(null);     // null while loading
  const [recent, setRecent] = useState([]);
  const [found, setFound] = useState(null);   // { login, repos, error }: someone's public repos, by username
  const [active, setActive] = useState(0);
  const list = useRef(null);

  useEffect(() => {
    if (!user) { setMine([]); return undefined; }
    let live = true;
    (async () => {
      let repos = await listUserRepos({ perPage: 100 }).catch(() => []);
      // the GitHub session ends with the browser tab, but public repos can still be listed by username
      if (!repos.length && githubLogin) repos = await listReposOf(githubLogin).catch(() => []);
      if (live) setMine(repos.map(fromGitHub));
    })();
    listSavedRepos()
      .then((rows) => { if (live) setRecent(rows.filter((r) => r.repo).map(({ repo }) => ({ owner: repo.owner, name: repo.name, note: '' }))); })
      .catch(() => {});
    return () => { live = false; };
  }, [user, githubLogin]);

  const q = text.trim();
  const direct = parseRepoInput(q);
  const matches = (r) => idOf(r) !== current && (!q || idOf(r).includes(q.toLowerCase()));
  const mineShown = (mine || []).filter(matches);
  const recentShown = recent.filter((r) => matches(r) && !mineShown.some((m) => idOf(m) === idOf(r)));
  const login = !direct && q.length > 1 ? q.match(LOGIN_RE)?.[1] : null;
  const lookUp = login && mine && !mineShown.length && !recentShown.length ? login : null;

  useEffect(() => {
    setFound(null);
    if (!lookUp) return undefined;
    const ac = new AbortController();
    const id = setTimeout(() => {
      listReposOf(lookUp, { signal: ac.signal })
        .then((repos) => setFound({ repos: repos.map(fromGitHub) }))
        .catch((error) => { if (error.name !== 'AbortError') setFound({ repos: [], error }); });
    }, 450);
    return () => { clearTimeout(id); ac.abort(); };
  }, [lookUp]);

  const sections = [
    direct && { title: 'Open', items: [direct] },
    !direct && mineShown.length > 0 && { title: 'Your GitHub repos', items: mineShown },
    !direct && recentShown.length > 0 && { title: 'Opened before', items: recentShown.slice(0, 12) },
    lookUp && found?.repos.length > 0 && { title: `${lookUp}'s public repos`, items: found.repos.filter((r) => idOf(r) !== current) },
  ].filter(Boolean);
  const flat = sections.flatMap((s) => s.items);
  const at = Math.min(active, flat.length - 1);

  const status = useMemo(() => {
    if (flat.length) return '';
    if (mine === null) return 'Loading your repos…';
    if (lookUp) {
      if (!found) return `Looking for ${lookUp}'s repos…`;
      if (found.error) return found.error.kind === 'not_found' ? `No GitHub user called ${lookUp}.` : friendly(found.error);
      return `${lookUp} has no public repos.`;
    }
    return q ? 'Use owner/repo, a GitHub link or a username.' : 'Type your GitHub username to list your repos, or paste a link.';
  }, [flat.length, mine, lookUp, found, q]);

  const pick = (r) => {
    onDone();
    const params = new URLSearchParams();
    if (view !== 'overview') params.set('view', view);
    if (r.ref) params.set('ref', r.ref);
    const qs = params.toString();
    navigate(`/repo/${r.owner}/${r.name}${qs ? `?${qs}` : ''}`);
  };

  const onKeyDown = (e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const next = Math.max(0, Math.min(flat.length - 1, at + (e.key === 'ArrowDown' ? 1 : -1)));
      setActive(next);
      list.current?.querySelectorAll('button')[next]?.scrollIntoView({ block: 'nearest' });
    } else if (e.key === 'Enter' && flat[at]) {
      e.preventDefault();
      pick(flat[at]);
    }
  };

  let i = -1;
  return (
    <div className="rs-menu" role="dialog" aria-label="Change repo">
      <input
        className="mono"
        autoFocus
        value={text}
        placeholder={user ? 'Search your repos or paste a link' : 'GitHub username, owner/repo or link'}
        aria-label="Repository"
        spellCheck={false}
        autoCapitalize="off"
        autoComplete="off"
        onChange={(e) => { setText(e.target.value); setActive(0); }}
        onKeyDown={onKeyDown}
      />
      <div className="rs-list" ref={list}>
        {sections.map((s) => (
          <section key={s.title}>
            <h3 className="mono">{s.title}</h3>
            {s.items.map((r) => {
              i += 1;
              const n = i;
              return (
                <button key={idOf(r)} type="button" className={n === at ? 'act' : ''} onPointerMove={() => setActive(n)} onClick={() => pick(r)}>
                  <span><small>{r.owner}/</small>{r.name}</span>
                  {r.note && <em className="mono">{r.note}</em>}
                </button>
              );
            })}
          </section>
        ))}
        {status && <p className="rs-status" role="status">{status}</p>}
      </div>
      {!user && <p className="rs-foot">You'll sign in first, then land right on the repo.</p>}
    </div>
  );
}
