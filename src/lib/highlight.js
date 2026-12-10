import hljs from 'highlight.js/lib/core';
import javascript from 'highlight.js/lib/languages/javascript';
import typescript from 'highlight.js/lib/languages/typescript';
import xml from 'highlight.js/lib/languages/xml';
import css from 'highlight.js/lib/languages/css';
import scss from 'highlight.js/lib/languages/scss';
import less from 'highlight.js/lib/languages/less';
import json from 'highlight.js/lib/languages/json';
import markdown from 'highlight.js/lib/languages/markdown';
import python from 'highlight.js/lib/languages/python';
import java from 'highlight.js/lib/languages/java';
import kotlin from 'highlight.js/lib/languages/kotlin';
import scala from 'highlight.js/lib/languages/scala';
import groovy from 'highlight.js/lib/languages/groovy';
import gradle from 'highlight.js/lib/languages/gradle';
import csharp from 'highlight.js/lib/languages/csharp';
import fsharp from 'highlight.js/lib/languages/fsharp';
import php from 'highlight.js/lib/languages/php';
import ruby from 'highlight.js/lib/languages/ruby';
import swift from 'highlight.js/lib/languages/swift';
import dart from 'highlight.js/lib/languages/dart';
import go from 'highlight.js/lib/languages/go';
import rust from 'highlight.js/lib/languages/rust';
import cpp from 'highlight.js/lib/languages/cpp';
import objectivec from 'highlight.js/lib/languages/objectivec';
import bash from 'highlight.js/lib/languages/bash';
import powershell from 'highlight.js/lib/languages/powershell';
import dos from 'highlight.js/lib/languages/dos';
import sql from 'highlight.js/lib/languages/sql';
import yaml from 'highlight.js/lib/languages/yaml';
import ini from 'highlight.js/lib/languages/ini';
import dockerfile from 'highlight.js/lib/languages/dockerfile';
import makefile from 'highlight.js/lib/languages/makefile';
import cmake from 'highlight.js/lib/languages/cmake';
import lua from 'highlight.js/lib/languages/lua';
import elixir from 'highlight.js/lib/languages/elixir';
import erlang from 'highlight.js/lib/languages/erlang';
import haskell from 'highlight.js/lib/languages/haskell';
import r from 'highlight.js/lib/languages/r';
import perl from 'highlight.js/lib/languages/perl';
import clojure from 'highlight.js/lib/languages/clojure';
import protobuf from 'highlight.js/lib/languages/protobuf';
import graphql from 'highlight.js/lib/languages/graphql';
import glsl from 'highlight.js/lib/languages/glsl';
import nix from 'highlight.js/lib/languages/nix';
import latex from 'highlight.js/lib/languages/latex';
import diff from 'highlight.js/lib/languages/diff';
import plaintext from 'highlight.js/lib/languages/plaintext';

hljs.registerLanguage('javascript', javascript);
hljs.registerLanguage('typescript', typescript);
hljs.registerLanguage('xml', xml);
hljs.registerLanguage('css', css);
hljs.registerLanguage('scss', scss);
hljs.registerLanguage('less', less);
hljs.registerLanguage('json', json);
hljs.registerLanguage('markdown', markdown);
hljs.registerLanguage('python', python);
hljs.registerLanguage('java', java);
hljs.registerLanguage('kotlin', kotlin);
hljs.registerLanguage('scala', scala);
hljs.registerLanguage('groovy', groovy);
hljs.registerLanguage('gradle', gradle);
hljs.registerLanguage('csharp', csharp);
hljs.registerLanguage('fsharp', fsharp);
hljs.registerLanguage('php', php);
hljs.registerLanguage('ruby', ruby);
hljs.registerLanguage('swift', swift);
hljs.registerLanguage('dart', dart);
hljs.registerLanguage('go', go);
hljs.registerLanguage('rust', rust);
hljs.registerLanguage('cpp', cpp);
hljs.registerLanguage('objectivec', objectivec);
hljs.registerLanguage('bash', bash);
hljs.registerLanguage('powershell', powershell);
hljs.registerLanguage('dos', dos);
hljs.registerLanguage('sql', sql);
hljs.registerLanguage('yaml', yaml);
hljs.registerLanguage('ini', ini);
hljs.registerLanguage('dockerfile', dockerfile);
hljs.registerLanguage('makefile', makefile);
hljs.registerLanguage('cmake', cmake);
hljs.registerLanguage('lua', lua);
hljs.registerLanguage('elixir', elixir);
hljs.registerLanguage('erlang', erlang);
hljs.registerLanguage('haskell', haskell);
hljs.registerLanguage('r', r);
hljs.registerLanguage('perl', perl);
hljs.registerLanguage('clojure', clojure);
hljs.registerLanguage('protobuf', protobuf);
hljs.registerLanguage('graphql', graphql);
hljs.registerLanguage('glsl', glsl);
hljs.registerLanguage('nix', nix);
hljs.registerLanguage('latex', latex);
hljs.registerLanguage('diff', diff);
hljs.registerLanguage('plaintext', plaintext);

const EXT_LANG = {
  js: 'javascript', mjs: 'javascript', cjs: 'javascript', jsx: 'javascript',
  ts: 'typescript', mts: 'typescript', cts: 'typescript', tsx: 'typescript',
  html: 'xml', htm: 'xml', svg: 'xml', xml: 'xml', fxml: 'xml', xaml: 'xml',
  csproj: 'xml', fsproj: 'xml', vbproj: 'xml', vue: 'xml', svelte: 'xml', astro: 'xml',
  css: 'css', scss: 'scss', sass: 'scss', less: 'less',
  json: 'json', jsonc: 'json',
  md: 'markdown', mdx: 'markdown',
  py: 'python', pyw: 'python', pyi: 'python',
  java: 'java',
  kt: 'kotlin', kts: 'kotlin',
  scala: 'scala', sc: 'scala',
  groovy: 'groovy', gradle: 'gradle',
  clj: 'clojure', cljs: 'clojure', cljc: 'clojure',
  cs: 'csharp', razor: 'csharp', cshtml: 'csharp',
  fs: 'fsharp', fsx: 'fsharp',
  php: 'php', phtml: 'php',
  rb: 'ruby', rake: 'ruby', erb: 'ruby',
  swift: 'swift',
  dart: 'dart',
  go: 'go',
  rs: 'rust',
  c: 'cpp', h: 'cpp', cc: 'cpp', cpp: 'cpp', cxx: 'cpp', hh: 'cpp', hpp: 'cpp', hxx: 'cpp', ino: 'cpp',
  m: 'objectivec', mm: 'objectivec',
  sh: 'bash', bash: 'bash', zsh: 'bash', fish: 'bash',
  ps1: 'powershell', psm1: 'powershell',
  bat: 'dos', cmd: 'dos',
  sql: 'sql',
  yml: 'yaml', yaml: 'yaml',
  toml: 'ini', ini: 'ini', properties: 'ini', cfg: 'ini', conf: 'ini',
  cmake: 'cmake', mk: 'makefile',
  lua: 'lua',
  ex: 'elixir', exs: 'elixir',
  erl: 'erlang', hrl: 'erlang',
  hs: 'haskell', lhs: 'haskell',
  r: 'r',
  pl: 'perl', pm: 'perl',
  proto: 'protobuf',
  graphql: 'graphql', gql: 'graphql',
  glsl: 'glsl', vert: 'glsl', frag: 'glsl', hlsl: 'glsl', wgsl: 'glsl',
  nix: 'nix',
  tex: 'latex',
  diff: 'diff', patch: 'diff',
};

const NAME_LANG = {
  dockerfile: 'dockerfile',
  makefile: 'makefile',
  gnumakefile: 'makefile',
  'cmakelists.txt': 'cmake',
  gemfile: 'ruby',
  rakefile: 'ruby',
  vagrantfile: 'ruby',
};

const EXT_TONE = {
  js: '#ffc65c', mjs: '#ffc65c', cjs: '#ffc65c',
  jsx: '#7fb4ff', tsx: '#7fb4ff', vue: '#7fb4ff', svelte: '#7fb4ff', astro: '#7fb4ff',
  ts: '#6ea8fe', mts: '#6ea8fe', cts: '#6ea8fe',
  css: '#c79bff', scss: '#c79bff', sass: '#c79bff', less: '#c79bff',
  html: '#ff7a8a', htm: '#ff7a8a', fxml: '#ff7a8a', xaml: '#ff7a8a', xml: '#ff7a8a', svg: '#ffb347',
  json: '#4de3a1', yml: '#4de3a1', yaml: '#4de3a1', toml: '#4de3a1', ini: '#4de3a1',
  md: '#d9f7ee', mdx: '#d9f7ee',
  py: '#7fb4ff', go: '#4de3a1', rs: '#ffb347', java: '#ff7a8a', kt: '#c79bff',
  cs: '#7fb4ff', cpp: '#6ea8fe', c: '#6ea8fe', h: '#6ea8fe', hpp: '#6ea8fe',
  rb: '#ff7a8a', php: '#c79bff', swift: '#ffb347', dart: '#7fb4ff',
  sql: '#c79bff', sh: '#4de3a1', ps1: '#4de3a1', bat: '#4de3a1',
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
  const base = (path.split('/').pop() || '').toLowerCase();
  if (NAME_LANG[base]) return NAME_LANG[base];
  if (base.startsWith('dockerfile.')) return 'dockerfile';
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
