import { useSyncExternalStore } from 'react';

/**
 * Single unified chat store per repository (owner/name@commitSha).
 * Combines whole-repo questions/traces, per-file questions, and line-selection questions
 * into one chronological thread shared across Graph view and Code view.
 */

const STORAGE_PREFIX = 'rs_repo_chat_v1:';
const MAX_MESSAGES = 80;
const EMPTY = Object.freeze([]);

const cache = new Map(); // key -> Message[]
const listeners = new Map(); // key -> Set<() => void>

/** Guests chat in their own thread, so demo answers never mix into (or feed) a signed-in AI chat. */
export const chatThread = (commitSha, live) => (commitSha && !live ? `demo-${commitSha}` : commitSha);

export function repoChatKey(owner, name, commitSha) {
  if (!owner || !name || !commitSha) return '';
  return `${String(owner).toLowerCase()}/${String(name).toLowerCase()}@${String(commitSha)}`;
}

function load(key) {
  if (!key) return EMPTY;
  if (cache.has(key)) return cache.get(key);
  try {
    const raw = localStorage.getItem(STORAGE_PREFIX + key);
    if (raw) {
      const arr = JSON.parse(raw);
      if (Array.isArray(arr)) {
        cache.set(key, arr);
        return arr;
      }
    }
  } catch { /* ignore */ }
  cache.set(key, EMPTY);
  return EMPTY;
}

function persist(key, messages) {
  const trimmed = messages.slice(-MAX_MESSAGES);
  cache.set(key, trimmed);
  try {
    localStorage.setItem(STORAGE_PREFIX + key, JSON.stringify(trimmed));
  } catch { /* ignore quota errors */ }
  const set = listeners.get(key);
  if (set) set.forEach((fn) => fn());
}

export function getRepoChat(owner, name, commitSha) {
  return load(repoChatKey(owner, name, commitSha));
}

export function appendRepoChat(owner, name, commitSha, message) {
  const key = repoChatKey(owner, name, commitSha);
  if (!key || !message) return null;
  const entry = {
    id: message.id || `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    at: message.at || Date.now(),
    ...message,
  };
  const next = [...load(key), entry];
  persist(key, next);
  return entry;
}

export function removeRepoChatItem(owner, name, commitSha, id) {
  const key = repoChatKey(owner, name, commitSha);
  if (!key) return;
  const next = load(key).filter((m) => m.id !== id);
  persist(key, next);
}

export function clearRepoChat(owner, name, commitSha) {
  const key = repoChatKey(owner, name, commitSha);
  if (!key) return;
  persist(key, []);
}

export function useRepoChat(owner, name, commitSha) {
  const key = repoChatKey(owner, name, commitSha);
  return useSyncExternalStore(
    (onStoreChange) => {
      if (!key) return () => {};
      let set = listeners.get(key);
      if (!set) { set = new Set(); listeners.set(key, set); }
      set.add(onStoreChange);
      return () => { set.delete(onStoreChange); };
    },
    () => load(key),
    () => EMPTY,
  );
}
