import { Outlet, useLocation } from 'react-router-dom';
import SiteFooter from './SiteFooter';

/** Page + footer for every page except the landing and login. The header lives in App. */
export default function AppShell() {
  const { pathname } = useLocation();
  // the explorer is a full-height tool: no giant footer under it
  const tool = pathname.startsWith('/repo/') || pathname === '/demo';

  return (
    <div className={`shell ${tool ? 'shell-tool' : ''}`}>
      <main id="top" className="shell-main">
        <Outlet />
      </main>
      {!tool && <SiteFooter giant={false} />}
    </div>
  );
}
