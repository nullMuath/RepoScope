/**
 * Compact Guided Tour bar shown when the user steps into Code view during an active tour.
 * Includes a "✦ Back to Graph" button to return to the floating star-map tour at any time.
 */
export default function GuidedTour({ tour, index, onJump, onClose, onAskFile, onBackToGraph }) {
  if (!tour || !tour.stops?.length) return null;
  const total = tour.stops.length;
  const stop = tour.stops[index] || tour.stops[0];
  const hasPrev = index > 0;
  const hasNext = index < total - 1;

  return (
    <aside className="tour-bar" aria-label="Guided tour">
      <div className="tour-top">
        <div className="tour-meta">
          <span className="tour-badge mono">{tour.demoPreview ? 'DEMO TOUR' : 'TOUR'} · {index + 1} / {total}</span>
          {stop.role && <span className="tour-role mono">{stop.role}</span>}
          <strong className="tour-title">{stop.title}</strong>
          <code className="tour-path">{stop.path}</code>
        </div>
        <div className="tour-controls">
          {onBackToGraph && (
            <button className="btn sm" onClick={onBackToGraph}>
              ✦ Back to Graph
            </button>
          )}
          {onAskFile && (
            <button className="btn sm ai-btn" onClick={onAskFile} title="Ask AI about this stop">
              ✦ Ask AI
            </button>
          )}
          <button className="btn sm" onClick={() => onJump(index - 1)} disabled={!hasPrev} aria-label="Previous stop">
            ← Prev
          </button>
          {hasNext ? (
            <button className="btn sm main" onClick={() => onJump(index + 1)} aria-label="Next stop">
              Next →
            </button>
          ) : (
            <button className="btn sm main" onClick={onClose}>
              Finish ✓
            </button>
          )}
          <button className="btn sm tour-x" onClick={onClose} aria-label="Exit guided tour" title="Exit tour">
            ✕
          </button>
        </div>
      </div>

      <p className="tour-desc">{stop.explanation}</p>

      <div className="tour-dots" role="tablist" aria-label="Tour stops">
        {tour.stops.map((s, i) => (
          <button
            key={s.path}
            role="tab"
            aria-selected={i === index}
            className={`tour-dot ${i === index ? 'act' : i < index ? 'done' : ''}`}
            onClick={() => onJump(i)}
            title={`${i + 1}. ${s.title} (${s.path})`}
          >
            <span className="sr-only">{s.title}</span>
          </button>
        ))}
      </div>
    </aside>
  );
}
