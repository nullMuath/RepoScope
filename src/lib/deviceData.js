const KEEP = new Set(['rs_prefs_v1']); // display preferences hold nothing personal

function removeKeys(storage, match) {
  try { for (const k of Object.keys(storage)) if (match(k)) storage.removeItem(k); } catch { /* storage unavailable */ }
}

/** Remove everything this app saved on the device: repo data, chats, AI answers, recent searches. Used on sign-out. */
export function clearDeviceData() {
  removeKeys(localStorage, (k) => k.startsWith('rs_') && !KEEP.has(k));
  removeKeys(sessionStorage, (k) => k.startsWith('rs_') || k.startsWith('explore:'));
}
