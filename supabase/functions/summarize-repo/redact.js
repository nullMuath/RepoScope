/** Blank out anything that looks like a credential before text is sent to the AI provider. */
const TOKENS = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g,
  /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/g,
  /\bgh[pousr]_[A-Za-z0-9]{20,}\b/g,
  /\bgithub_pat_[A-Za-z0-9_]{20,}\b/g,
  /\bglpat-[\w-]{20,}/g,
  /\bAIza[\w-]{30,}/g,
  /\b(?:sk|pk|rk)[-_](?:live|test|proj|ant|or)?[-_]?[\w-]{20,}/g,
  /\bxox[abeoprs]-[\w-]{10,}/g,
  /\bsb_(?:secret|publishable)_[\w-]{10,}/g,
  /\beyJ[\w-]{10,}\.[\w-]{10,}\.[\w-]{10,}/g,
];
const URL_LOGIN = /(\b[a-z][a-z\d+.-]*:\/\/[^\s:/@]*:)[^\s@/]+(@)/gi;                       // scheme://user:pass@host
const SECRET = '(?:pass(?:word|wd)?|secret|token|api[_-]?key|private[_-]?key|access[_-]?key|client[_-]?secret|credentials?)';
const QUOTED = new RegExp(`(\\b[\\w.-]*${SECRET}[\\w.-]*["']?\\s*[:=]\\s*)(["'\`])(?!\\$\\{)[^"'\`\\s]{8,}\\2`, 'gi'); // password = "…"
const ENV_LINE = new RegExp(`^((?:\\d+\\| )?\\s*(?:export\\s+)?[A-Z\\d_]*${SECRET}[A-Z\\d_]*=)\\S{6,}$`, 'gim');       // API_KEY=…

export function redact(text) {
  if (typeof text !== 'string' || !text) return '';
  let out = text;
  for (const re of TOKENS) out = out.replace(re, '[hidden]');
  return out.replace(URL_LOGIN, '$1[hidden]$2').replace(QUOTED, '$1$2[hidden]$2').replace(ENV_LINE, '$1[hidden]');
}
