/** "src/App.jsx:12-18" or "src/App.jsx:12" -> { path, range: { start, end } }. Plain paths have no range. */
export function parseRef(raw) {
  const s = String(raw || '').trim();
  const m = /^(.*?):(\d+)(?:\s*[-–]\s*(\d+))?$/.exec(s);
  if (!m) return { path: s, range: null };
  const start = Math.max(1, Number(m[2]));
  const end = Math.max(start, Number(m[3] || m[2]));
  return { path: m[1], range: { start, end } };
}

/** "12-18" (from the URL) -> { start, end } or null. */
export function parseLines(raw) {
  const m = /^(\d+)(?:-(\d+))?$/.exec(String(raw || ''));
  if (!m) return null;
  const start = Math.max(1, Number(m[1]));
  return { start, end: Math.max(start, Number(m[2] || m[1])) };
}

export const formatLines = (r) => (r ? (r.end > r.start ? `${r.start}-${r.end}` : `${r.start}`) : '');
