import { Link } from 'react-router-dom';
import { ago, num } from '../../lib/format';
import { compareUrl } from '../../lib/compareUrl';

/** One saved repo in the library grid. */
export default function RepoCard({ saved, onFavorite, onRemove }) {
  const r = saved.repo;
  return (
    <article className="rcard grain">
      {r.language && <span className="stamp">{r.language}</span>}
      <Link className="rcard-link" to={`/repo/${r.owner}/${r.name}`}>
        <span className="mono muted">{r.owner}/</span>
        <h3>{r.name}</h3>
      </Link>
      <p>{r.description || 'No description.'}</p>
      <div className="rcard-foot mono">
        <span>★ {num(r.stars)}</span>
        <span>opened {ago(saved.last_opened_at)}</span>
        {(onFavorite || onRemove) && (
          <span className="rcard-acts">
            {onFavorite && (
              <button className="chip" aria-pressed={saved.is_favorite} onClick={() => onFavorite(saved)} title="Favorite">
                {saved.is_favorite ? '♥' : '♡'}
              </button>
            )}
            <Link className="chip" to={compareUrl(`${r.owner}/${r.name}`)} title={`Compare ${r.name} with another repo`}>⇄</Link>
            {onRemove && <button className="chip" onClick={() => onRemove(saved)} title="Remove from library">Remove</button>}
          </span>
        )}
      </div>
    </article>
  );
}
