import { Link } from 'react-router-dom';

export default function SiteFooter({ giant = true }) {
  return (
    <footer className="site-footer">
      {giant && <div className="giant" aria-hidden="true">RepoScope</div>}
      <nav className="flinks" aria-label="Footer">
        <Link to="/privacy">Privacy policy</Link>
        <Link to="/terms">Terms of use</Link>
        <Link to="/demo">Demo</Link>
        <a href="#top" onClick={(e) => { e.preventDefault(); window.scrollTo({ top: 0, behavior: 'smooth' }); }}>Back to top</a>
      </nav>
      <p className="mono fine">RepoScope is not affiliated with GitHub.</p>
    </footer>
  );
}
