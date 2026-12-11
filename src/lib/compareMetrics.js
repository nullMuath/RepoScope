/** Comparison metrics and scoring. Pure functions over snapshots, no network or analyzer. */

/* ---------- metrics ---------- */

const DAY = 86400000;
const daysSince = (d) => (d ? Math.max(0, (Date.now() - new Date(d).getTime()) / DAY) : null);

/** Derived numbers used by the scoreboard. */
export function derive(side) {
  const m = side.m;
  const lastPushDays = daysSince(m.pushedAt);
  const ageYears = m.createdAt ? daysSince(m.createdAt) / 365 : null;
  return {
    ...m,
    lastPushDays,
    ageYears,
    issuesPer1k: m.stars ? (m.openIssues / m.stars) * 1000 : m.openIssues,
    importsPerFile: m.sourceFiles ? m.edges / m.sourceFiles : 0,
    deadPct: m.sourceFiles ? (m.dead / m.sourceFiles) * 100 : 0,
    linesPerFile: m.sourceFiles ? m.lines / m.sourceFiles : 0,
    topHubFanIn: side.hubs?.[0]?.fanIn || 0,
  };
}

const fmtDays = (d) => {
  if (d == null) return '–';
  if (d < 1) return 'today';
  if (d < 31) return `${Math.round(d)}d ago`;
  if (d < 365) return `${Math.round(d / 30)}mo ago`;
  return `${(d / 365).toFixed(1)}y ago`;
};
const compact = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 });

/**
 * Scoreboard rows. better: 'high' | 'low' | null (null = different, not better).
 * hint explains what the number means in a few words.
 */
export const METRIC_GROUPS = [
  {
    title: 'Popularity',
    rows: [
      { id: 'stars', label: 'Stars', better: 'high', fmt: (v) => compact.format(v) },
      { id: 'forks', label: 'Forks', better: 'high', fmt: (v) => compact.format(v) },
      { id: 'watchers', label: 'Watchers', better: 'high', fmt: (v) => compact.format(v) },
    ],
  },
  {
    title: 'Health',
    rows: [
      { id: 'lastPushDays', label: 'Last push', better: 'low', absTie: 7, fmt: fmtDays, hint: 'within a week is a tie' },
      { id: 'ageYears', label: 'Age', better: 'high', fmt: (v) => (v == null ? '–' : `${v.toFixed(1)}y`), hint: 'older = more battle-tested' },
      { id: 'issuesPer1k', label: 'Open issues / 1k ★', better: 'low', fmt: (v) => v.toFixed(v < 10 ? 2 : 1), hint: 'issue + PR backlog vs popularity' },
    ],
  },
  {
    title: 'Code shape',
    rows: [
      { id: 'sourceFiles', label: 'Source files', better: null, fmt: (v) => compact.format(v), hint: 'files analyzed' },
      { id: 'lines', label: 'Lines of code', better: null, fmt: (v) => compact.format(v) },
      { id: 'linesPerFile', label: 'Lines / file', better: 'low', fmt: (v) => Math.round(v), hint: 'smaller files read easier' },
      { id: 'importsPerFile', label: 'Imports / file', better: null, fmt: (v) => v.toFixed(2), hint: 'how tightly files are wired' },
      { id: 'deadPct', label: 'Never imported', better: 'low', fmt: (v) => `${Math.round(v)}%`, hint: 'files nothing else imports' },
    ],
  },
];

/** Who wins a row: 'a' | 'b' | null. Within 5% (or equal once rounded for display) counts as a tie. */
export function rowWinner(row, va, vb) {
  if (!row.better || va == null || vb == null) return null;
  const max = Math.max(Math.abs(va), Math.abs(vb));
  if (row.absTie && Math.abs(va - vb) < row.absTie) return null;
  if (max === 0 || Math.abs(va - vb) / max < 0.05 || row.fmt(va) === row.fmt(vb)) return null;
  if (row.better === 'high') return va > vb ? 'a' : 'b';
  return va < vb ? 'a' : 'b';
}

export function scoreboard(a, b) {
  const da = derive(a);
  const db = derive(b);
  let winsA = 0;
  let winsB = 0;
  const groups = METRIC_GROUPS.map((g) => ({
    ...g,
    rows: g.rows.map((row) => {
      const va = da[row.id];
      const vb = db[row.id];
      const win = rowWinner(row, va, vb);
      if (win === 'a') winsA += 1;
      if (win === 'b') winsB += 1;
      return { ...row, va, vb, win };
    }),
  }));
  return { groups, winsA, winsB };
}

/** Rule-based verdict used when the AI isn't available. */
export function quickVerdict(a, b) {
  const { winsA, winsB } = scoreboard(a, b);
  const da = derive(a);
  const db = derive(b);
  const lead = winsA === winsB ? null : winsA > winsB ? a : b;
  const pickA = [];
  const pickB = [];
  (da.stars > db.stars ? pickA : pickB).push('you want the bigger community and more answers online');
  (da.lines < db.lines ? pickA : pickB).push('you want a smaller codebase you can read end to end');
  if (da.lastPushDays != null && db.lastPushDays != null) {
    (da.lastPushDays < db.lastPushDays ? pickA : pickB).push('recent activity matters to you');
  }
  return {
    quick: true,
    verdict: lead
      ? `${lead.name} edges it on the numbers, ${Math.max(winsA, winsB)} to ${Math.min(winsA, winsB)}.`
      : 'Dead even on the numbers. The choice comes down to fit.',
    pickA,
    pickB,
  };
}
