import { Link, NavLink } from 'react-router-dom';
import { useAuth } from '../../hooks/useAuth';
import RepoLink from './RepoLink';
import UserMenu from './UserMenu';

// The same links in the same order for everyone. Guests who open Library are asked to sign in first.
const linksFor = (user) => [['/', 'Home'], [user ? '/dashboard' : '/explore', 'Explore'], ['/compare', 'Compare'], ['/library', 'Library'], ['/demo', 'Demo']];

/** The one top bar, rendered once in App above every route. */
export default function SiteHeader() {
  const { user, loading } = useAuth();

  return (
    <header className="app-header">
      <Link className="logo" to="/"><i /><span>RepoScope</span></Link>
      <RepoLink />
      {/* wait for the session, so signed-in people don't see the guest links flash by */}
      {!loading && (
        <>
          <nav aria-label="Main">
            {linksFor(user).map(([to, label]) => <NavLink key={to} to={to}>{label}</NavLink>)}
          </nav>
          <div className="acts"><UserMenu /></div>
        </>
      )}
    </header>
  );
}
