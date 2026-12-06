import hljs from 'highlight.js/lib/core';
import javascript from 'highlight.js/lib/languages/javascript';
import typescript from 'highlight.js/lib/languages/typescript';
import xml from 'highlight.js/lib/languages/xml';
import css from 'highlight.js/lib/languages/css';
import scss from 'highlight.js/lib/languages/scss';
import json from 'highlight.js/lib/languages/json';
import markdown from 'highlight.js/lib/languages/markdown';
import python from 'highlight.js/lib/languages/python';
import java from 'highlight.js/lib/languages/java';
import bash from 'highlight.js/lib/languages/bash';
import sql from 'highlight.js/lib/languages/sql';
import yaml from 'highlight.js/lib/languages/yaml';
import go from 'highlight.js/lib/languages/go';
import rust from 'highlight.js/lib/languages/rust';
import cpp from 'highlight.js/lib/languages/cpp';
import diff from 'highlight.js/lib/languages/diff';
import plaintext from 'highlight.js/lib/languages/plaintext';

hljs.registerLanguage('javascript', javascript);
hljs.registerLanguage('typescript', typescript);
hljs.registerLanguage('xml', xml);
hljs.registerLanguage('css', css);
hljs.registerLanguage('scss', scss);
hljs.registerLanguage('json', json);
hljs.registerLanguage('markdown', markdown);
hljs.registerLanguage('python', python);
hljs.registerLanguage('java', java);
hljs.registerLanguage('bash', bash);
hljs.registerLanguage('sql', sql);
hljs.registerLanguage('yaml', yaml);
hljs.registerLanguage('go', go);
hljs.registerLanguage('rust', rust);
hljs.registerLanguage('cpp', cpp);
hljs.registerLanguage('diff', diff);
hljs.registerLanguage('plaintext', plaintext);

const EXT_LANG = {
  js: 'javascript', mjs: 'javascript', cjs: 'javascript', jsx: 'javascript',
  ts: 'typescript', mts: 'typescript', cts: 'typescript', tsx: 'typescript',
  html: 'xml', htm: 'xml', svg: 'xml', xml: 'xml', vue: 'xml', svelte: 'xml',
  css: 'css', scss: 'scss', sass: 'scss', less: 'css',
  json: 'json', jsonc: 'json',
  md: 'markdown', mdx: 'markdown',
  py: 'python', pyw: 'python',
  java: 'java', kt: 'java',
  sh: 'bash', bash: 'bash', zsh: 'bash',
  sql: 'sql',
  yml: 'yaml', yaml: 'yaml', toml: 'yaml',
  go: 'go',
  rs: 'rust',
  c: 'cpp', h: 'cpp', cc: 'cpp', cpp: 'cpp', hpp: 'cpp',
  diff: 'diff', patch: 'diff',
};

const EXT_TONE = {
  js: '#ffc65c', mjs: '#ffc65c', cjs: '#ffc65c',
  jsx: '#7fb4ff', tsx: '#7fb4ff',
  ts: '#6ea8fe', mts: '#6ea8fe',
  css: '#c79bff', scss: '#c79bff',
  html: '#ff7a8a', svg: '#ffb347',
  json: '#4de3a1', yml: '#4de3a1', yaml: '#4de3a1', toml: '#4de3a1',
  md: '#d9f7ee', mdx: '#d9f7ee',
  py: '#7fb4ff', go: '#4de3a1', rs: '#ffb347', java: '#ff7a8a',
  sql: '#c79bff', sh: '#4de3a1',
  png: '#ffb347', jpg: '#ffb347', jpeg: '#ffb347', gif: '#ffb347', webp: '#ffb347', ico: '#ffb347',
};

export const IMAGE_EXTS = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'ico', 'avif']);

export function getExt(path = '') {
  const base = path.split('/').pop() || '';
  const i = base.lastIndexOf('.');
  return i > 0 ? base.slice(i + 1).toLowerCase() : '';
}

export function isImagePath(path = '') {
  return IMAGE_EXTS.has(getExt(path));
}

export function isSvgPath(path = '') {
  return getExt(path) === 'svg';
}

export function isMarkdownPath(path = '') {
  const ext = getExt(path);
  return ext === 'md' || ext === 'mdx';
}

export function fileTone(path = '') {
  return EXT_TONE[getExt(path)] || null;
}

export function languageFor(path = '') {
  return EXT_LANG[getExt(path)] || null;
}

function escapeHtml(s) {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

// Skip highlighting on huge files (>250 KB) to keep rendering instant.
const HIGHLIGHT_MAX = 250_000;

export function highlightCode(text, path = '') {
  if (!text) return '';
  if (text.length > HIGHLIGHT_MAX) return escapeHtml(text);
  const lang = languageFor(path);
  try {
    if (lang && hljs.getLanguage(lang)) {
      return hljs.highlight(text, { language: lang, ignoreIllegals: true }).value;
    }
    return escapeHtml(text);
  } catch {
    return escapeHtml(text);
  }
}

export function highlightSnippet(code, lang) {
  try {
    if (lang && hljs.getLanguage(lang)) {
      return hljs.highlight(code, { language: lang, ignoreIllegals: true }).value;
    }
  } catch { /* fall through */ }
  return escapeHtml(code);
}
