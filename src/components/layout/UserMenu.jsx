import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '../../hooks/useAuth';

/** Avatar button with Profile / Library / Sign out. Shows "Sign in" when signed out. */
export default function UserMenu() {
  const { user, avatarUrl, displayName, signOut } = useAuth();
  const [open, setOpen] = useState(false);
  const ref = useRef(null);
  const navigate = useNavigate();

  useEffect(() => {
    if (!open) return;
    const close = (e) => { if (!ref.current?.contains(e.target)) setOpen(false); };
    const esc = (e) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('pointerdown', close);
    document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('pointerdown', close); document.removeEventListener('keydown', esc); };
  }, [open]);

  if (!user) return <Link className="btn" to="/login">Sign in</Link>;

  return (
    <div className="umenu" ref={ref}>
      <button className="avatar-btn" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        {avatarUrl ? <img src={avatarUrl} alt="" /> : <span>{displayName[0]}</span>}
        <span className="sr-only">Account menu</span>
      </button>
      {open && (
        <div className="umenu-pop" role="menu">
          <p className="mono umenu-who">{displayName}</p>
          <Link role="menuitem" to="/dashboard" onClick={() => setOpen(false)}>Dashboard</Link>
          <Link role="menuitem" to="/library" onClick={() => setOpen(false)}>Library</Link>
          <Link role="menuitem" to="/profile" onClick={() => setOpen(false)}>Profile</Link>
          <button role="menuitem" onClick={async () => { setOpen(false); await signOut(); navigate('/'); }}>Sign out</button>
        </div>
      )}
    </div>
  );
}
