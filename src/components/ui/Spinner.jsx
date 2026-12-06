export function Spinner({ label }) {
  return (
    <span className="spinner-row mono" role="status">
      <span className="spin" /> {label}
    </span>
  );
}

export function FullPageSpinner({ label = 'Loading…' }) {
  return (
    <div className="fullpage">
      <Spinner label={label} />
    </div>
  );
}
