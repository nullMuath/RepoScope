const NEXT_KEY = 'rs_next';

/** Only allow same-site paths in ?next=, so the login can't be used to bounce people elsewhere. */
export function safeNext(next, fallback = '/dashboard') {
  if (typeof next !== 'string' || !next.startsWith('/')) return fallback;
  try {
    const u = new URL(next, window.location.origin); // also catches "/\evil.com", which browsers read as "//evil.com"
    return u.origin === window.location.origin && !u.pathname.startsWith('//') ? u.pathname + u.search + u.hash : fallback;
  } catch { return fallback; }
}

/** Where to go after GitHub sign-in. Kept in this tab, so repo names never travel in the sign-in links. */
export function rememberNext(next) {
  try { sessionStorage.setItem(NEXT_KEY, safeNext(next)); } catch { /* storage unavailable: go home */ }
}
export function rememberedNext() {
  try { return sessionStorage.getItem(NEXT_KEY); } catch { return null; }
}
export function forgetNext() {
  try { sessionStorage.removeItem(NEXT_KEY); } catch { /* storage unavailable */ }
}
