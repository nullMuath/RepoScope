import { useDocumentTitle } from '../../hooks/useDocumentTitle';

/** Shared layout for the privacy policy and terms: sticky contents on the left, text on the right. */
export default function LegalPage({ title, updated, sections, intro }) {
  useDocumentTitle(title);
  return (
    <div className="legal">
      <aside className="legal-side">
        <p className="mono muted">Last updated {updated}</p>
        <nav aria-label="On this page">
          <ol>
            {sections.map((s) => <li key={s.id}><a href={`#${s.id}`}>{s.title}</a></li>)}
          </ol>
        </nav>
      </aside>
      <article className="legal-body">
        <h1 className="page-title">{title}</h1>
        {intro && <p className="lead">{intro}</p>}
        {sections.map((s) => (
          <section key={s.id} id={s.id}>
            <h2>{s.title}</h2>
            {s.body}
          </section>
        ))}
      </article>
    </div>
  );
}
