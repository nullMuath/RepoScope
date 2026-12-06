/** Empty / error states that teach the next step. `note` is the hand-written aside. */
export default function EmptyState({ title, children, note, action, tone }) {
  return (
    <div className={`empty ${tone || ''}`}>
      <h3>{title}</h3>
      {children && <p>{children}</p>}
      {action}
      {note && <p className="hand empty-note">{note}</p>}
    </div>
  );
}
