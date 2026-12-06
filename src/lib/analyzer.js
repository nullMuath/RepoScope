import { getFileText } from '../services/github';
import { allFilePaths } from './tree';

const CODE_RE = /\.(jsx?|tsx?|mjs|cjs|css|scss|py|html)$/i;
const SKIP_RE = /(^|\/)(node_modules|dist|build|coverage|\.git|\.next|\.nuxt|vendor|__pycache__|examples|docs)(\/|$)/i;
const TEST_RE = /(^|\/)(tests?|__tests__|spec|__mocks__)(\/|$)|\.(test|spec)\.[a-z]+$/i;
const CONFIG_RE = /(^|\/)(\.|.*config\.|eslintrc|prettierrc|tsconfig|jsconfig|vitest|jest|babel|rollup|webpack|vite\.config)/i;
const ENTRY_RE = /(^|\/)(main|index|app|server|cli)\.(jsx?|tsx?|mjs|py)$|^package\.json$|^index\.html$/i;

const MAX_FILES = 140;
const CONCURRENCY = 8;

const analysisCache = new Map();

/** Extract relative import specifiers from source code. */
function extractImports(code, path) {
  const specs = new Set();
  if (!code) return [];

  if (/\.(jsx?|tsx?|mjs|cjs)$/i.test(path)) {
    const patterns = [
      /(?:import|export)\s+(?:[\s\S]*?\s+from\s+)?['"]((?:\.{1,2}|@)\/[^'"]+)['"]/g,
      /require\(\s*['"]((?:\.{1,2}|@)\/[^'"]+)['"]\s*\)/g,
      /import\(\s*['"]((?:\.{1,2}|@)\/[^'"]+)['"]\s*\)/g,
    ];
    for (const re of patterns) {
      let m;
      while ((m = re.exec(code)) !== null) specs.add(m[1]);
    }
  } else if (/\.(css|scss)$/i.test(path)) {
    const re = /@import\s+(?:url\()?['"](\.{1,2}\/[^'"]+)['"]/g;
    let m;
    while ((m = re.exec(code)) !== null) specs.add(m[1]);
  } else if (/\.py$/i.test(path)) {
    const re = /^\s*from\s+(\.+[\w.]*)\s+import/gm;
    let m;
    while ((m = re.exec(code)) !== null) {
      const raw = m[1];
      const dots = raw.match(/^\.+/)[0].length;
      const rest = raw.slice(dots).replace(/\./g, '/');
      const prefix = dots === 1 ? './' : '../'.repeat(dots - 1);
      specs.add(prefix + rest);
    }
  } else if (/\.html$/i.test(path)) {
    const re = /<(?:script|link)[^>]+(?:src|href)=['"](?!https?:|\/\/|data:)([^'"]+)['"]/gi;
    let m;
    while ((m = re.exec(code)) !== null) {
      const s = m[1].startsWith('/') ? `.${m[1]}` : m[1].startsWith('.') ? m[1] : `./${m[1]}`;
      specs.add(s);
    }
  }

  return [...specs];
}

/** Resolve an import specifier from `fromPath` to an actual file path in `fileSet`. */
function resolveImport(fromPath, spec, fileSet) {
  let target;
  if (spec.startsWith('@/')) {
    target = `src/${spec.slice(2)}`;
  } else {
    const dir = fromPath.includes('/') ? fromPath.slice(0, fromPath.lastIndexOf('/')) : '';
    const rawParts = (dir ? `${dir}/${spec}` : spec).split('/');
    const norm = [];
    for (const p of rawParts) {
      if (!p || p === '.') continue;
      if (p === '..') norm.pop();
      else norm.push(p);
    }
    target = norm.join('/');
  }

  // Exact match
  if (fileSet.has(target)) return target;

  // TypeScript ESM often writes `./foo.js` pointing to `./foo.ts` or `./foo.tsx`
  const stripped = target.replace(/\.(js|mjs|cjs)$/i, '');
  const candidates = [
    `${stripped}.ts`, `${stripped}.tsx`, `${stripped}.js`, `${stripped}.jsx`,
    `${stripped}.mjs`, `${stripped}.css`, `${stripped}.py`,
    `${target}/index.ts`, `${target}/index.tsx`, `${target}/index.js`, `${target}/index.jsx`,
    `${target}/__init__.py`,
  ];
  for (const c of candidates) {
    if (fileSet.has(c)) return c;
  }
  return null;
}

/** Group folder name used for node coloring. */
function folderOf(path) {
  const parts = path.split('/');
  if (parts.length === 1) return 'root';
  if (parts[0] === 'src' && parts.length >= 3) return `src/${parts[1]}`;
  return parts[0];
}

/**
 * Analyze a repository's source files and build its dependency graph.
 * Results are cached per owner/name@commitSha.
 */
export async function analyzeRepoGraph({ owner, name, repo, branch, tree, onProgress, signal }) {
  const cacheKey = `${owner}/${name}@${branch.commitSha}`;
  if (analysisCache.has(cacheKey)) return analysisCache.get(cacheKey);

  const allPaths = allFilePaths(tree);

  // Pick source files (plus package.json as an architectural anchor), prioritizing src/ & non-test files
  const candidates = allPaths.filter((p) => {
    if (p === 'package.json') return true;
    if (SKIP_RE.test(p)) return false;
    return CODE_RE.test(p);
  });

  candidates.sort((a, b) => {
    const score = (p) => {
      if (p === 'package.json') return 0;
      if (TEST_RE.test(p)) return 4;
      if (p.startsWith('src/')) return 1;
      if (p.includes('/')) return 2;
      return 3;
    };
    return score(a) - score(b) || a.split('/').length - b.split('/').length || a.localeCompare(b);
  });

  const truncated = candidates.length > MAX_FILES;
  const files = candidates.slice(0, MAX_FILES);
  const fileSet = new Set(files);

  const contents = new Map();
  let done = 0;
  onProgress?.({ done: 0, total: files.length });

  // Fetch file contents in parallel batches (uses raw.githubusercontent.com + github.js cache)
  let cursor = 0;
  async function worker() {
    while (cursor < files.length) {
      if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
      const path = files[cursor++];
      const node = tree.nodes.get(path);
      try {
        const res = await getFileText(owner, name, branch.commitSha, path, {
          size: node?.size,
          isPrivate: repo.private,
          signal,
        });
        if (res?.text != null) contents.set(path, res.text);
      } catch (e) {
        if (e.name === 'AbortError') throw e;
      }
      done += 1;
      onProgress?.({ done, total: files.length });
    }
  }

  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, files.length) }, worker));

  const edgeKeys = new Set();
  const edges = [];
  const importsMap = new Map(files.map((f) => [f, []]));
  const importedByMap = new Map(files.map((f) => [f, []]));

  const addEdge = (source, target) => {
    if (!source || !target || source === target) return;
    const key = `${source}->${target}`;
    if (edgeKeys.has(key)) return;
    edgeKeys.add(key);
    edges.push({ source, target });
    importsMap.get(source)?.push(target);
    importedByMap.get(target)?.push(source);
  };

  for (const path of files) {
    const code = contents.get(path);
    if (!code) continue;

    // Connect package.json to detected main/entry files so it anchors the graph
    if (path === 'package.json') {
      for (const candidate of ['src/index.ts', 'src/index.js', 'src/main.jsx', 'src/main.tsx', 'src/App.jsx', 'index.js']) {
        if (fileSet.has(candidate)) addEdge(path, candidate);
      }
      continue;
    }

    const specs = extractImports(code, path);
    for (const spec of specs) {
      const resolved = resolveImport(path, spec, fileSet);
      if (resolved) addEdge(path, resolved);
    }
  }

  const folderCounts = new Map();
  const nodes = files.map((path) => {
    const folder = folderOf(path);
    folderCounts.set(folder, (folderCounts.get(folder) || 0) + 1);
    const imports = importsMap.get(path) || [];
    const importedBy = importedByMap.get(path) || [];
    const fanIn = importedBy.length;
    const fanOut = imports.length;
    const isTest = TEST_RE.test(path);
    const isConfig = CONFIG_RE.test(path);
    const isEntry = ENTRY_RE.test(path);
    const isDead = fanIn === 0 && !isEntry && !isTest && !isConfig;
    const text = contents.get(path) || '';
    const lines = text ? text.split('\n').length : 0;
    // lowercase identifiers/words in the file, so 'Ask the repo' can find what a question is about
    const terms = new Set(text && text.length < 250000 ? (text.toLowerCase().match(/[a-z_][a-z0-9_]{2,}/g) || []).slice(0, 4000) : []);
    return {
      id: path,
      path,
      name: path.split('/').pop(),
      folder,
      fanIn,
      fanOut,
      imports,
      importedBy,
      isEntry,
      isTest,
      isConfig,
      isDead,
      lines,
      terms,
    };
  });

  const folders = [...folderCounts.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([name]) => name);

  const result = {
    nodes,
    edges,
    folders,
    deadCount: nodes.filter((n) => n.isDead).length,
    truncated,
  };

  analysisCache.set(cacheKey, result);
  return result;
}
