import { useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../../hooks/useAuth';

/** Avatar button with Library / Profile / Sign out. Shows "Sign in" when signed out. */
export default function UserMenu() {
  const { user, avatarUrl, displayName, githubLogin, email, signOut } = useAuth();
  const [open, setOpen] = useState(false);
  const ref = useRef(null);
  const navigate = useNavigate();
  const { pathname, search } = useLocation();

  useEffect(() => { setOpen(false); }, [pathname]); // the bar stays mounted between pages

  useEffect(() => {
    if (!open) return;
    const close = (e) => { if (!ref.current?.contains(e.target)) setOpen(false); };
    const esc = (e) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('pointerdown', close);
    document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('pointerdown', close); document.removeEventListener('keydown', esc); };
  }, [open]);

  // already on /login: keep ?next= so signing in still lands where they were headed
  if (!user) return <Link className="btn" to={pathname === '/login' ? pathname + search : '/login'}>Sign in</Link>;

  const sub = githubLogin ? `@${githubLogin}` : email || '';

  return (
    <div className="umenu" ref={ref}>
      <button className="avatar-btn" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        {avatarUrl ? <img src={avatarUrl} alt="" /> : <span>{(displayName[0] || '?').toUpperCase()}</span>}
        <span className="sr-only">Account menu</span>
      </button>
      {open && (
        <div className="umenu-pop" role="menu">
          <div className="umenu-who">
            <p className="umenu-name">{displayName}</p>
            {sub && <p className="mono muted">{sub}</p>}
          </div>
          <Link role="menuitem" to="/library" onClick={() => setOpen(false)}>Library</Link>
          <Link role="menuitem" to="/profile" onClick={() => setOpen(false)}>Profile &amp; Settings</Link>
          <button role="menuitem" className="umenu-signout" onClick={async () => { setOpen(false); await signOut(); navigate('/'); }}>
            Sign out
          </button>
        </div>
      )}
    </div>
  );
}
