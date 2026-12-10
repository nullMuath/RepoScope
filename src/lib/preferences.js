const PREFS_KEY = 'rs_prefs_v1';

export const DEFAULT_PREFS = {
  defaultView: 'overview', // 'overview' | 'graph' | 'code'
  codeFontSize: '13',      // '12' | '13' | '15'
  codeWrap: false,
  reduceMotion: false,
};

export function loadPreferences() {
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    if (!raw) return { ...DEFAULT_PREFS };
    return { ...DEFAULT_PREFS, ...JSON.parse(raw) };
  } catch {
    return { ...DEFAULT_PREFS };
  }
}

export function savePreferences(next) {
  const merged = { ...DEFAULT_PREFS, ...next };
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(merged));
  } catch { /* ignore storage quota errors */ }
  applyPreferences(merged);
  return merged;
}

export function applyPreferences(prefs = loadPreferences()) {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  root.style.setProperty('--code-size', `${prefs.codeFontSize || '13'}px`);
  root.dataset.codeWrap = prefs.codeWrap ? 'true' : 'false';
  root.dataset.reduceMotion = prefs.reduceMotion ? 'true' : 'false';
}
