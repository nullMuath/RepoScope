/** Saved comparisons (Supabase when signed in, localStorage otherwise) and per-pair chat history. */
import {
  deleteComparisonRow,
  getComparisonRow,
  isMissingTable,
  listComparisonRows,
  setComparisonVerdict,
  upsertComparisonRow,
} from '../services/db';
import { supabase } from '../services/supabase';

/* ---------- saving ---------- */

const LOCAL_KEY = 'rs_cmp_v1';
const LOCAL_MAX = 30;
let dbUnavailable = false;

function readLocal() {
  try { return JSON.parse(localStorage.getItem(LOCAL_KEY) || '[]'); } catch { return []; }
}
function writeLocal(list) {
  try { localStorage.setItem(LOCAL_KEY, JSON.stringify(list.slice(0, LOCAL_MAX))); } catch { /* quota */ }
}

const canUseDb = (user) => Boolean(user && supabase && !dbUnavailable);

async function withDb(user, dbFn, localFn) {
  if (!canUseDb(user)) return localFn();
  try {
    return await dbFn();
  } catch (e) {
    if (isMissingTable(e)) {
      dbUnavailable = true;
      return localFn();
    }
    throw e;
  }
}

/** Newest first. Each item: { id, repo_a, repo_b, snapshot, verdict, updated_at, local? } */
export function listComparisons(user) {
  return withDb(user, () => listComparisonRows(), () => readLocal());
}

export function getComparison(user, a, b) {
  const ka = a.toLowerCase();
  const kb = b.toLowerCase();
  return withDb(
    user,
    () => getComparisonRow(ka, kb),
    () => readLocal().find((x) => x.repo_a === ka && x.repo_b === kb) || null,
  );
}

export function saveComparison(user, { snapshot, verdict = null }) {
  const row = {
    repo_a: snapshot.a.key,
    repo_b: snapshot.b.key,
    sha_a: snapshot.a.commitSha,
    sha_b: snapshot.b.commitSha,
    snapshot,
    ...(verdict ? { verdict } : {}),
  };
  return withDb(user, () => upsertComparisonRow(user.id, row), () => {
    const list = readLocal().filter((x) => !(x.repo_a === row.repo_a && x.repo_b === row.repo_b));
    const prev = readLocal().find((x) => x.repo_a === row.repo_a && x.repo_b === row.repo_b);
    const item = { id: `local:${row.repo_a}...${row.repo_b}`, verdict: prev?.verdict || null, ...row, updated_at: new Date().toISOString(), local: true };
    writeLocal([item, ...list]);
    return item;
  });
}

export function saveVerdict(user, a, b, verdict) {
  const ka = a.toLowerCase();
  const kb = b.toLowerCase();
  return withDb(user, () => setComparisonVerdict(ka, kb, verdict), () => {
    writeLocal(readLocal().map((x) => (x.repo_a === ka && x.repo_b === kb ? { ...x, verdict } : x)));
  });
}

export function deleteComparison(user, item) {
  if (item.local || String(item.id).startsWith('local:')) {
    writeLocal(readLocal().filter((x) => x.id !== item.id));
    return Promise.resolve();
  }
  return withDb(user, () => deleteComparisonRow(item.id), () => {});
}

/* ---------- follow-up chat (kept per pair in localStorage) ---------- */

const chatKey = (a, b) => `rs_cmp_chat_v1:${a.toLowerCase()}...${b.toLowerCase()}`;
export function loadPairChat(a, b) {
  try { return JSON.parse(localStorage.getItem(chatKey(a, b)) || '[]'); } catch { return []; }
}
export function savePairChat(a, b, messages) {
  try { localStorage.setItem(chatKey(a, b), JSON.stringify(messages.slice(-20))); } catch { /* quota */ }
}
