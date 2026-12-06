import { NavLink, Link, Outlet, useLocation } from 'react-router-dom';
import { useAuth } from '../../hooks/useAuth';
import RepoLink from './RepoLink';
import UserMenu from './UserMenu';
import SiteFooter from './SiteFooter';
import RateLimitBanner from '../repo/RateLimitBanner';

/** Header + page + footer for every page except the landing and login. */
export default function AppShell() {
  const { user } = useAuth();
  const { pathname } = useLocation();
  // the explorer is a full-height tool: no giant footer under it
  const tool = pathname.startsWith('/repo/') || pathname === '/demo';

  return (
    <div className={`shell ${tool ? 'shell-tool' : ''}`}>
      <header className="app-header">
        <Link className="logo" to={user ? '/dashboard' : '/'}><i />RepoScope</Link>
        <RepoLink />
        <nav>
          {user ? (
            <>
              <NavLink to="/dashboard">Workspace</NavLink>
              <NavLink to="/explore">Explore</NavLink>
              <NavLink to="/compare">Compare</NavLink>
              <NavLink to="/library">Library</NavLink>
            </>
          ) : (
            <>
              <NavLink to="/">Home</NavLink>
              <NavLink to="/explore">Explore</NavLink>
              <NavLink to="/compare">Compare</NavLink>
              <NavLink to="/demo">Demo</NavLink>
            </>
          )}
        </nav>
        <div className="acts"><UserMenu /></div>
      </header>
      <RateLimitBanner />
      <main id="top" className="shell-main">
        <Outlet />
      </main>
      {!tool && <SiteFooter giant={false} />}
    </div>
  );
}
