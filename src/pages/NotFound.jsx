import { Link } from 'react-router-dom';
import { useDocumentTitle } from '../hooks/useDocumentTitle';

export default function NotFound() {
  useDocumentTitle('Lost in space');
  return (
    <div className="page narrow nf">
      <p className="mono muted">404</p>
      <h1 className="page-title">Lost in<br /><span className="out">space.</span></h1>
      <p className="lead">This page doesn't exist, or it got deleted and nobody told the imports.</p>
      <Link className="btn main" to="/">Back to home</Link>
      <p className="hand nf-note">rest in peace, wherever you were going</p>
    </div>
  );
}
