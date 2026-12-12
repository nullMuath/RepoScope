import { getFileText } from '../services/github';
import { allFilePaths } from './tree';

// Broad coverage across programming, scripting, UI/markup, styling, query, shader, IaC, and build languages
const CODE_RE = /\.(jsx?|tsx?|mjs|cjs|mts|cts|vue|svelte|astro|css|scss|sass|less|styl|html?|fxml|xaml|razor|cshtml|erb|ejs|hbs|pug|twig|php|phtml|py|pyw|pyi|java|kt|kts|scala|sc|groovy|gradle|clj|cljs|cljc|cs|fs|fsx|vb|c|h|cc|cpp|cxx|hh|hpp|hxx|m|mm|ino|go|rs|zig|nim|v|d|asm|s|rb|rake|lua|pl|pm|r|jl|swift|dart|ex|exs|erl|hrl|hs|lhs|ml|mli|elm|purs|rkt|scm|lisp|el|sh|bash|zsh|fish|ps1|psm1|bat|cmd|awk|tcl|sql|graphql|gql|proto|prisma|sol|vy|move|cairo|glsl|vert|frag|hlsl|wgsl|tf|tfvars|hcl|nix|cmake|mk|f90|f95|for|cob|cbl|pas|vhd|vhdl|sv|gd|gds|hx|coffee|tex|typ)$/i;

// Root/project manifests & build files that act as architectural anchors
const MANIFEST_RE = /(^|\/)(package\.json|pom\.xml|build\.gradle(\.kts)?|settings\.gradle(\.kts)?|Cargo\.toml|go\.mod|pyproject\.toml|requirements\.txt|setup\.py|composer\.json|Gemfile|Rakefile|pubspec\.yaml|Package\.swift|CMakeLists\.txt|Makefile|GNUmakefile|Justfile|Dockerfile(\.[^/]+)?|docker-compose\.ya?ml|compose\.ya?ml|mix\.exs|Procfile)$|\.(csproj|fsproj|vbproj|sln)$/i;

// Non-text / binary / lock / minified files to always exclude (also used by fallback for docs/config-only repos)
const BINARY_OR_NOISE_RE = /\.(png|jpe?g|gif|webp|ico|avif|bmp|tiff?|svg|woff2?|ttf|otf|eot|mp3|mp4|wav|ogg|webm|mov|avi|pdf|zip|tar|gz|tgz|bz2|xz|7z|rar|jar|war|ear|class|pyc|pyo|pyd|o|obj|so|dll|dylib|exe|bin|dmg|apk|ipa|wasm|db|sqlite3?|parquet|feather|npy|npz|pt|pth|onnx|pb|lock|sum|map|min\.js|min\.css)$/i;
const LOCKFILE_RE = /(^|\/)(package-lock\.json|yarn\.lock|pnpm-lock\.yaml|bun\.lockb?|Cargo\.lock|poetry\.lock|Pipfile\.lock|composer\.lock|Gemfile\.lock|go\.sum|pubspec\.lock|Package\.resolved|flake\.lock|Podfile\.lock|mvnw(\.cmd)?|gradlew(\.bat)?)$/i;

const SKIP_RE = /(^|\/)(node_modules|dist|build|target|out|obj|coverage|\.git|\.next|\.nuxt|\.mvn|\.idea|\.vscode|\.gradle|\.dart_tool|\.venv|venv|vendor|__pycache__|Pods|DerivedData|examples|docs)(\/|$)/i;

const TEST_RE = /(^|\/)(tests?|__tests__|specs?|__mocks__|src\/test)(\/|$)|\.(test|spec)\.[a-z0-9]+$|(^|\/)test_[^/]+\.py$|(_test|_spec)\.(py|go|rb|dart|rs|ex|exs)$|(Tests?|Spec|IT)\.(java|kt|scala|cs|swift|php)$/i;

const CONFIG_RE = /(^|\/)(\.|.*config\.|eslintrc|prettierrc|tsconfig|jsconfig|vitest|jest|babel|rollup|webpack|vite\.config|tailwind\.config|postcss\.config|next\.config|nuxt\.config|svelte\.config|astro\.config|config_utils|settings\.py$|conftest\.py$|application\.(properties|ya?ml)$|pom\.xml$|build\.gradle(\.kts)?$|settings\.gradle(\.kts)?$|Cargo\.toml$|go\.mod$|pyproject\.toml$|composer\.json$|Gemfile$|pubspec\.yaml$|CMakeLists\.txt$|Makefile$|Dockerfile|docker-compose\.ya?ml$|compose\.ya?ml$)|\.(csproj|fsproj|vbproj|sln)$/i;

const ENTRY_RE = /(^|\/)(main|index|app|application|server|program|startup|launcher|entry|cli|launch|run|manage|wsgi|asgi|__init__|__main__|lib|mod|appdelegate|scenedelegate)\.(jsx?|tsx?|mjs|cjs|mts|cts|py|go|rs|java|kt|scala|cs|fs|cpp|cc|c|zig|rb|php|dart|swift|ex|lua)$|(^|\/)(package\.json|pom\.xml|build\.gradle(\.kts)?|Cargo\.toml|go\.mod|pyproject\.toml|composer\.json|Gemfile|pubspec\.yaml|CMakeLists\.txt|Makefile|Dockerfile|index\.html|config\.ru|artisan)$/i;

const CONTENT_ENTRY_RE = /\bpublic\s+static\s+void\s+main\s*\(|\bextends\s+Application\b|\bfun\s+main\s*\(|\bfunc\s+main\s*\(|\bfn\s+main\s*\(|\bint\s+main\s*\(|\bvoid\s+main\s*\(|if\s+__name__\s*==\s*['"]__main__['"]|@main\b|@SpringBootApplication\b/;

const MAX_FILES = 140;
const CONCURRENCY = 8;

const analysisCache = new Map();

function stripExt(name) {
  const i = name.lastIndexOf('.');
  return i > 0 ? name.slice(0, i) : name;
}

function dirname(path) {
  const i = path.lastIndexOf('/');
  return i >= 0 ? path.slice(0, i) : '';
}

function basename(path) {
  const i = path.lastIndexOf('/');
  return i >= 0 ? path.slice(i + 1) : path;
}

function normalizeJoin(baseDir, rel) {
  const rawParts = (baseDir ? `${baseDir}/${rel}` : rel).split('/');
  const norm = [];
  for (const p of rawParts) {
    if (!p || p === '.') continue;
    if (p === '..') norm.pop();
    else norm.push(p);
  }
  return norm.join('/');
}

/** Build repo-wide indexes for resolving non-relative / package / namespace / resource imports. */
function buildRepoIndex(files, contents) {
  const fileSet = new Set(files);
  const byBasename = new Map();
  const byStem = new Map();
  const dirToFiles = new Map();
  const javaPkgToFiles = new Map();
  const javaFqnToFile = new Map();
  const javaFileToPkg = new Map();
  const csNsToFiles = new Map();
  const csFileToNs = new Map();
  const elixirModToFile = new Map();
  const swiftTypeToFile = new Map();

  const pushMap = (map, key, val) => {
    if (!key) return;
    let arr = map.get(key);
    if (!arr) { arr = []; map.set(key, arr); }
    arr.push(val);
  };

  for (const path of files) {
    const base = basename(path);
    const stem = stripExt(base);
    const dir = dirname(path);
    pushMap(byBasename, base, path);
    pushMap(byStem, stem, path);
    if (!TEST_RE.test(path)) pushMap(dirToFiles, dir, path);

    const code = contents.get(path) || '';
    if (!code) continue;

    // JVM: Java, Kotlin, Scala, Groovy
    if (/\.(java|kt|kts|scala|sc|groovy)$/i.test(path)) {
      const pm = code.match(/^\s*package\s+([\w.]+)/m);
      if (pm) {
        const pkg = pm[1];
        javaFileToPkg.set(path, pkg);
        pushMap(javaPkgToFiles, pkg, path);
        javaFqnToFile.set(`${pkg}.${stem}`, path);
      } else {
        javaFqnToFile.set(stem, path);
      }
    }

    // C# / F#
    if (/\.(cs|fs)$/i.test(path)) {
      const nm = code.match(/^\s*namespace\s+([\w.]+)/m);
      if (nm) {
        csFileToNs.set(path, nm[1]);
        pushMap(csNsToFiles, nm[1], path);
      }
    }

    // Elixir
    if (/\.exs?$/i.test(path)) {
      const mm = code.match(/^\s*defmodule\s+([\w.]+)/m);
      if (mm) elixirModToFile.set(mm[1], path);
    }

    // Swift
    if (/\.swift$/i.test(path) && !TEST_RE.test(path)) {
      for (const m of code.matchAll(/^\s*(?:public|open|internal|final)?\s*(?:class|struct|protocol|enum|actor)\s+([A-Z][A-Za-z0-9_]*)/gm)) {
        if (!swiftTypeToFile.has(m[1])) swiftTypeToFile.set(m[1], path);
      }
    }
  }

  return {
    fileSet,
    byBasename,
    byStem,
    dirToFiles,
    javaPkgToFiles,
    javaFqnToFile,
    javaFileToPkg,
    csNsToFiles,
    csFileToNs,
    elixirModToFile,
    swiftTypeToFile,
  };
}

/** Resolve a relative or aliased import specifier from `fromPath` to an actual file path in `fileSet`. */
function resolveRelative(fromPath, spec, fileSet, exts = []) {
  if (!spec) return null;
  let target;
  if (spec.startsWith('@/') || spec.startsWith('~/')) {
    target = `src/${spec.slice(2)}`;
    if (!fileSet.has(target)) {
      const alt = spec.slice(2);
      if (fileSet.has(alt)) return alt;
    }
  } else if (spec.startsWith('/')) {
    target = spec.slice(1);
  } else {
    target = normalizeJoin(dirname(fromPath), spec);
  }

  if (fileSet.has(target)) return target;

  // TypeScript ESM often writes `./foo.js` pointing to `./foo.ts` or `./foo.tsx`
  const stripped = target.replace(/\.(js|mjs|cjs)$/i, '');
  const tryExts = exts.length
    ? exts
    : ['ts', 'tsx', 'js', 'jsx', 'mjs', 'cjs', 'mts', 'cts', 'vue', 'svelte', 'astro', 'css', 'scss', 'sass', 'less', 'py', 'rb', 'php', 'lua', 'dart', 'rs', 'go', 'h', 'hpp', 'c', 'cpp', 'sh', 'fxml', 'xml', 'json'];

  for (const ext of tryExts) {
    if (fileSet.has(`${stripped}.${ext}`)) return `${stripped}.${ext}`;
  }
  const indexCandidates = [
    `${target}/index.ts`, `${target}/index.tsx`, `${target}/index.js`, `${target}/index.jsx`,
    `${target}/index.mjs`, `${target}/__init__.py`, `${target}/mod.rs`, `${target}/init.lua`,
  ];
  for (const c of indexCandidates) {
    if (fileSet.has(c)) return c;
  }
  // SCSS partials: `_foo.scss`
  if (/\.(scss|sass)$/i.test(fromPath)) {
    const dir = dirname(target);
    const base = basename(target);
    const partial = dir ? `${dir}/_${base}` : `_${base}`;
    for (const ext of ['scss', 'sass']) {
      if (fileSet.has(`${partial}.${ext}`)) return `${partial}.${ext}`;
    }
  }
  return null;
}

/** Find a file in `fileSet` matching a path suffix (e.g. `org/app/Foo.java` or `include/bar.h`). */
function resolveBySuffix(suffix, fileSet, files) {
  if (!suffix) return null;
  const clean = suffix.replace(/^\/+/, '');
  if (fileSet.has(clean)) return clean;
  const needle = `/${clean}`;
  for (const f of files) {
    if (f.endsWith(needle)) return f;
  }
  return null;
}

/** Check whether `identifier` appears as a standalone token in `code`. */
function mentionsToken(code, identifier) {
  if (!identifier || identifier.length < 2) return false;
  const re = new RegExp(`\\b${identifier.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`);
  return re.test(code);
}

/** Extract resolved dependency targets for a single file across all supported languages. */
function resolveFileDependencies(path, code, files, idx) {
  const targets = new Set();
  if (!code) return [];
  const { fileSet } = idx;

  // 1. JS / TS / Vue / Svelte / Astro
  if (/\.(jsx?|tsx?|mjs|cjs|mts|cts|vue|svelte|astro)$/i.test(path)) {
    const patterns = [
      /(?:import|export)\s+(?:[\s\S]*?\s+from\s+)?['"]((?:\.{1,2}|@|~)\/[^'"]+)['"]/g,
      /require\(\s*['"]((?:\.{1,2}|@|~)\/[^'"]+)['"]\s*\)/g,
      /import\(\s*['"]((?:\.{1,2}|@|~)\/[^'"]+)['"]\s*\)/g,
    ];
    for (const re of patterns) {
      let m;
      while ((m = re.exec(code)) !== null) {
        const res = resolveRelative(path, m[1], fileSet);
        if (res) targets.add(res);
      }
    }
  }

  // 2. CSS / SCSS / SASS / LESS / Stylus
  if (/\.(css|scss|sass|less|styl)$/i.test(path)) {
    const re = /@(?:import|use|forward)\s+(?:url\()?['"]([^'"]+)['"]/g;
    let m;
    while ((m = re.exec(code)) !== null) {
      if (/^(https?:|\/\/|data:)/i.test(m[1])) continue;
      const spec = m[1].startsWith('.') ? m[1] : `./${m[1]}`;
      const res = resolveRelative(path, spec, fileSet, ['css', 'scss', 'sass', 'less', 'styl']);
      if (res) targets.add(res);
    }
  }

  // 3. HTML / Templates (ERB, EJS, HBS, Twig, Razor, Pug)
  if (/\.(html?|erb|ejs|hbs|twig|razor|cshtml|pug)$/i.test(path)) {
    const re = /<(?:script|link)[^>]+(?:src|href)=['"](?!https?:|\/\/|data:|#)([^'"]+)['"]/gi;
    let m;
    while ((m = re.exec(code)) !== null) {
      const s = m[1].startsWith('/') ? `.${m[1]}` : m[1].startsWith('.') ? m[1] : `./${m[1]}`;
      const res = resolveRelative(path, s, fileSet) || resolveBySuffix(m[1], fileSet, files);
      if (res) targets.add(res);
    }
  }

  // 4. Java / Kotlin / Scala / Groovy
  if (/\.(java|kt|kts|scala|sc|groovy)$/i.test(path)) {
    // Explicit & static & wildcard imports
    const impRe = /^\s*import\s+(?:static\s+)?([\w.*]+)\s*;?/gm;
    let m;
    while ((m = impRe.exec(code)) !== null) {
      const raw = m[1];
      if (raw.endsWith('.*') || raw.endsWith('._')) {
        const pkg = raw.slice(0, -2);
        const pkgFiles = idx.javaPkgToFiles.get(pkg) || [];
        for (const pf of pkgFiles) {
          if (pf !== path && mentionsToken(code, stripExt(basename(pf)))) targets.add(pf);
        }
      } else {
        const direct = idx.javaFqnToFile.get(raw);
        if (direct) {
          targets.add(direct);
        } else {
          // Static import of member (e.g. com.foo.Bar.BAZ -> com.foo.Bar)
          const parent = raw.slice(0, raw.lastIndexOf('.'));
          const staticTarget = idx.javaFqnToFile.get(parent);
          if (staticTarget) targets.add(staticTarget);
        }
      }
    }

    // Same-package references (JVM classes in the same package don't require an import statement)
    const myPkg = idx.javaFileToPkg.get(path);
    if (myPkg) {
      const siblings = idx.javaPkgToFiles.get(myPkg) || [];
      for (const sib of siblings) {
        if (sib !== path && mentionsToken(code, stripExt(basename(sib)))) {
          targets.add(sib);
        }
      }
    }

    // Resource references in Java/JavaFX/Spring (e.g. getResource("main-view.fxml"), "/org/app/styles.css")
    const resRe = /['"]([^'"\s]+\.(?:fxml|css|sql|html?|xml|json))['"]/gi;
    while ((m = resRe.exec(code)) !== null) {
      const ref = m[1].replace(/^\/+/, '');
      const bySuf = resolveBySuffix(ref, fileSet, files);
      if (bySuf) {
        targets.add(bySuf);
      } else {
        const hits = idx.byBasename.get(basename(ref)) || [];
        if (hits.length === 1) targets.add(hits[0]);
      }
    }
  }

  // 5. FXML / XAML
  if (/\.(fxml|xaml)$/i.test(path)) {
    // fx:controller="org.app.musannif.MainController"
    const ctrl = code.match(/fx:controller\s*=\s*['"]([\w.]+)['"]/);
    if (ctrl) {
      const target = idx.javaFqnToFile.get(ctrl[1]) || resolveBySuffix(`${ctrl[1].replace(/\./g, '/')}.java`, fileSet, files);
      if (target) targets.add(target);
    }
    // x:Class="MyApp.MainWindow" (WPF / Avalonia / MAUI)
    const xClass = code.match(/x:Class\s*=\s*['"]([\w.]+)['"]/);
    if (xClass) {
      const cls = xClass[1].split('.').pop();
      const csHit = resolveRelative(path, `./${cls}.xaml.cs`, fileSet) || resolveRelative(path, `./${cls}.cs`, fileSet);
      if (csHit) targets.add(csHit);
    }
    // Stylesheets & fx:include: stylesheets="@styles.css", <URL value="@styles.css"/>, source="child.fxml"
    const refRe = /(?:stylesheets|value|source)\s*=\s*['"]@?([^'"]+\.(?:css|fxml|xaml))['"]/gi;
    let m;
    while ((m = refRe.exec(code)) !== null) {
      const raw = m[1];
      const res = resolveRelative(path, raw.startsWith('.') || raw.startsWith('/') ? raw : `./${raw}`, fileSet)
        || resolveBySuffix(raw, fileSet, files);
      if (res) targets.add(res);
    }
  }

  // 6. Python (both relative AND absolute intra-repo imports)
  if (/\.pyw?$/i.test(path)) {
    // Relative: from .foo import bar
    const relRe = /^\s*from\s+(\.+[\w.]*)\s+import\s+([\w,\s*]+)/gm;
    let m;
    while ((m = relRe.exec(code)) !== null) {
      const raw = m[1];
      const dots = raw.match(/^\.+/)[0].length;
      const rest = raw.slice(dots).replace(/\./g, '/');
      const prefix = dots === 1 ? './' : '../'.repeat(dots - 1);
      const res = resolveRelative(path, prefix + rest, fileSet, ['py']);
      if (res) {
        targets.add(res);
      } else if (!rest) {
        // `from . import foo, bar`
        for (const name of m[2].split(',').map((s) => s.trim().split(/\s+/)[0]).filter(Boolean)) {
          const sub = resolveRelative(path, prefix + name, fileSet, ['py']);
          if (sub) targets.add(sub);
        }
      }
    }
    // Absolute intra-repo: `from pkg.mod import x` or `import pkg.mod`
    const absRe = /^\s*(?:from\s+([a-zA-Z_][\w.]*)\s+import|import\s+([a-zA-Z_][\w.]*))/gm;
    while ((m = absRe.exec(code)) !== null) {
      const mod = (m[1] || m[2]).replace(/\./g, '/');
      const candidates = [
        `${mod}.py`, `${mod}/__init__.py`,
        `src/${mod}.py`, `src/${mod}/__init__.py`,
        `app/${mod}.py`, `app/${mod}/__init__.py`,
      ];
      for (const c of candidates) {
        if (fileSet.has(c)) { targets.add(c); break; }
      }
    }
  }

  // 7. Go
  if (/\.go$/i.test(path)) {
    const specs = new Set();
    for (const m of code.matchAll(/^\s*import\s+(?:[\w._]+\s+)?"([^"]+)"/gm)) specs.add(m[1]);
    for (const block of code.matchAll(/import\s*\(([\s\S]*?)\)/g)) {
      for (const m of block[1].matchAll(/"([^"]+)"/g)) specs.add(m[1]);
    }
    for (const spec of specs) {
      const parts = spec.split('/');
      // Try matching trailing path segments against directories in the repo
      for (let i = 0; i < parts.length; i++) {
        const subDir = parts.slice(i).join('/');
        const dirFiles = idx.dirToFiles.get(subDir);
        if (dirFiles?.length) {
          const goFiles = dirFiles.filter((f) => f.endsWith('.go') && f !== path);
          for (const gf of goFiles.slice(0, 4)) targets.add(gf);
          break;
        }
      }
    }
  }

  // 8. Rust
  if (/\.rs$/i.test(path)) {
    for (const m of code.matchAll(/^\s*(?:pub\s+)?mod\s+([a-zA-Z_]\w*)\s*;/gm)) {
      const res = resolveRelative(path, `./${m[1]}`, fileSet, ['rs']);
      if (res) targets.add(res);
    }
    for (const m of code.matchAll(/^\s*(?:pub\s+)?use\s+(crate|super|self)::([\w:]+)/gm)) {
      const root = m[1];
      const segs = m[2].split('::');
      const base = root === 'crate' ? 'src' : root === 'super' ? normalizeJoin(dirname(path), '..') : dirname(path);
      for (let len = segs.length; len >= 1; len--) {
        const rel = segs.slice(0, len).join('/');
        const p1 = `${base ? `${base}/` : ''}${rel}.rs`;
        const p2 = `${base ? `${base}/` : ''}${rel}/mod.rs`;
        if (fileSet.has(p1)) { targets.add(p1); break; }
        if (fileSet.has(p2)) { targets.add(p2); break; }
      }
    }
  }

  // 9. C / C++ / Objective-C
  if (/\.(c|h|cc|cpp|cxx|hh|hpp|hxx|m|mm|ino)$/i.test(path)) {
    const incRe = /^\s*#(?:include|import)\s*["<]([^">]+)[">]/gm;
    let m;
    while ((m = incRe.exec(code)) !== null) {
      const inc = m[1];
      const res = resolveRelative(path, inc.startsWith('.') ? inc : `./${inc}`, fileSet)
        || resolveBySuffix(inc, fileSet, files);
      if (res) targets.add(res);
    }
  }

  // 10. C# / F#
  if (/\.(cs|fs)$/i.test(path)) {
    const namespaces = new Set();
    const myNs = idx.csFileToNs.get(path);
    if (myNs) namespaces.add(myNs);
    for (const m of code.matchAll(/^\s*(?:using|open)\s+([\w.]+)\s*;?/gm)) {
      namespaces.add(m[1]);
    }
    for (const ns of namespaces) {
      const nsFiles = idx.csNsToFiles.get(ns) || [];
      for (const nf of nsFiles) {
        if (nf !== path && mentionsToken(code, stripExt(basename(nf)))) targets.add(nf);
      }
    }
  }

  // 11. PHP
  if (/\.(php|phtml)$/i.test(path)) {
    for (const m of code.matchAll(/^\s*use\s+([A-Za-z_][\w\\]+)\s*(?:as\s+\w+)?;/gm)) {
      const rel = `${m[1].replace(/\\/g, '/')}.php`;
      const parts = rel.split('/');
      for (let i = 0; i < Math.min(2, parts.length); i++) {
        const hit = resolveBySuffix(parts.slice(i).join('/'), fileSet, files);
        if (hit) { targets.add(hit); break; }
      }
    }
    for (const m of code.matchAll(/\b(?:require|require_once|include|include_once)\s*\(?\s*['"]([^'"]+\.php)['"]/g)) {
      const hit = resolveRelative(path, m[1], fileSet, ['php']) || resolveBySuffix(m[1], fileSet, files);
      if (hit) targets.add(hit);
    }
  }

  // 12. Ruby
  if (/\.(rb|rake)$/i.test(path)) {
    for (const m of code.matchAll(/^\s*require_relative\s+['"]([^'"]+)['"]/gm)) {
      const hit = resolveRelative(path, m[1].startsWith('.') ? m[1] : `./${m[1]}`, fileSet, ['rb']);
      if (hit) targets.add(hit);
    }
    for (const m of code.matchAll(/^\s*require\s+['"]([^'"]+)['"]/gm)) {
      const suf = m[1].endsWith('.rb') ? m[1] : `${m[1]}.rb`;
      const hit = resolveBySuffix(suf, fileSet, files);
      if (hit) targets.add(hit);
    }
  }

  // 13. Dart / Flutter
  if (/\.dart$/i.test(path)) {
    for (const m of code.matchAll(/^\s*(?:import|export|part)\s+['"]([^'"]+)['"]/gm)) {
      const spec = m[1];
      if (spec.startsWith('dart:')) continue;
      if (spec.startsWith('package:')) {
        const afterPkg = spec.replace(/^package:[^/]+\//, '');
        const hit = fileSet.has(`lib/${afterPkg}`) ? `lib/${afterPkg}` : resolveBySuffix(afterPkg, fileSet, files);
        if (hit) targets.add(hit);
      } else {
        const hit = resolveRelative(path, spec.startsWith('.') ? spec : `./${spec}`, fileSet, ['dart']);
        if (hit) targets.add(hit);
      }
    }
  }

  // 14. Swift (same-module type references)
  if (/\.swift$/i.test(path)) {
    for (const [typeName, targetPath] of idx.swiftTypeToFile.entries()) {
      if (targetPath !== path && mentionsToken(code, typeName)) targets.add(targetPath);
    }
  }

  // 15. Elixir
  if (/\.exs?$/i.test(path)) {
    for (const m of code.matchAll(/^\s*(?:alias|import|use|require)\s+([A-Z][\w.]+)/gm)) {
      const hit = idx.elixirModToFile.get(m[1]);
      if (hit) targets.add(hit);
    }
  }

  // 16. Lua
  if (/\.lua$/i.test(path)) {
    for (const m of code.matchAll(/\brequire\s*\(?\s*['"]([^'"]+)['"]\s*\)?/g)) {
      const mod = m[1].replace(/\./g, '/');
      const hit = resolveBySuffix(`${mod}.lua`, fileSet, files) || resolveBySuffix(`${mod}/init.lua`, fileSet, files);
      if (hit) targets.add(hit);
    }
  }

  // 17. Shell scripts
  if (/\.(sh|bash|zsh)$/i.test(path)) {
    for (const m of code.matchAll(/^\s*(?:source|\.)\s+['"]?([^\s'"#]+)['"]?/gm)) {
      const hit = resolveRelative(path, m[1], fileSet, ['sh', 'bash', 'zsh']) || resolveBySuffix(m[1], fileSet, files);
      if (hit) targets.add(hit);
    }
  }

  // 18. Protobuf & GraphQL
  if (/\.proto$/i.test(path)) {
    for (const m of code.matchAll(/^\s*import\s+"([^"]+)";/gm)) {
      const hit = resolveRelative(path, m[1], fileSet, ['proto']) || resolveBySuffix(m[1], fileSet, files);
      if (hit) targets.add(hit);
    }
  }
  if (/\.(graphql|gql)$/i.test(path)) {
    for (const m of code.matchAll(/^\s*#import\s+['"]([^'"]+)['"]/gm)) {
      const hit = resolveRelative(path, m[1], fileSet, ['graphql', 'gql']);
      if (hit) targets.add(hit);
    }
  }

  // 19. Docker Compose -> Dockerfile
  if (/(^|\/)(docker-)?compose\.ya?ml$/i.test(path)) {
    if (fileSet.has('Dockerfile')) targets.add('Dockerfile');
  }

  targets.delete(path);
  return [...targets];
}

/** Group folder name used for node coloring. */
function folderOf(path) {
  const parts = path.split('/');
  if (parts.length === 1) return 'root';
  // Maven/Gradle standard layout: src/main/java/<pkg>/... -> group by meaningful subpackage/resources
  if (parts[0] === 'src' && (parts[1] === 'main' || parts[1] === 'test')) {
    if (parts[2] === 'resources') return 'resources';
    if (['java', 'kotlin', 'scala', 'groovy'].includes(parts[2]) && parts.length >= 5) {
      return parts[parts.length - 2];
    }
  }
  if (parts[0] === 'src' && parts.length >= 3) return `src/${parts[1]}`;
  return parts[0];
}

/** Every path worth drawing on the graph, best candidates first (not capped). */
export function pickGraphFiles(allPaths, sizeOf) {
  // Pick source files + project manifests across all languages, prioritizing src/ & non-test files
  let candidates = allPaths.filter((p) => {
    if (LOCKFILE_RE.test(p)) return false;
    if (MANIFEST_RE.test(p) && !SKIP_RE.test(p)) return true;
    if (SKIP_RE.test(p)) return false;
    if (BINARY_OR_NOISE_RE.test(p)) return false;
    return CODE_RE.test(p);
  });

  // Fallback for docs/config/data-only or uncommon-extension repos so the graph is never empty
  if (candidates.length === 0) {
    candidates = allPaths.filter((p) => {
      if (LOCKFILE_RE.test(p) || SKIP_RE.test(p) || BINARY_OR_NOISE_RE.test(p)) return false;
      const size = sizeOf?.(p);
      return !size || size < 250_000;
    });
  }

  candidates.sort((a, b) => {
    const score = (p) => {
      if (MANIFEST_RE.test(p) && !p.includes('/')) return 0;
      if (TEST_RE.test(p)) return 4;
      if (p.startsWith('src/') || p.startsWith('lib/') || p.startsWith('app/') || p.startsWith('pkg/') || p.startsWith('internal/')) return 1;
      if (p.includes('/')) return 2;
      return 3;
    };
    return score(a) - score(b) || a.split('/').length - b.split('/').length || a.localeCompare(b);
  });
  return candidates;
}

/**
 * Analyze a repository's source files and build its dependency graph.
 * Results are cached per owner/name@commitSha.
 */
export async function analyzeRepoGraph({ owner, name, repo, branch, tree, onProgress, signal }) {
  const cacheKey = `${owner}/${name}@${branch.commitSha}`;
  if (analysisCache.has(cacheKey)) return analysisCache.get(cacheKey);

  const candidates = pickGraphFiles(allFilePaths(tree), (p) => tree.nodes.get(p)?.size);
  const truncated = candidates.length > MAX_FILES;
  const files = candidates.slice(0, MAX_FILES);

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

  const result = { ...buildGraph(files, contents), truncated };
  analysisCache.set(cacheKey, result);
  return result;
}

/** Work out nodes and import links for a set of files whose text is already loaded. */
export function buildGraph(files, contents) {
  const idx = buildRepoIndex(files, contents);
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

  // Detect entry points by filename OR code signature (e.g. Java `public static void main`)
  const detectedEntries = new Set();
  for (const path of files) {
    if (TEST_RE.test(path)) continue;
    const code = contents.get(path) || '';
    if (ENTRY_RE.test(path) || (!MANIFEST_RE.test(path) && CONTENT_ENTRY_RE.test(code))) {
      detectedEntries.add(path);
    }
  }
  const codeEntries = [...detectedEntries].filter((p) => !MANIFEST_RE.test(p) && !CONFIG_RE.test(p));

  for (const path of files) {
    const code = contents.get(path);
    if (!code) continue;

    // Anchor primary build/package manifests (not Dockerfile/compose) to detected entry-point files
    if (MANIFEST_RE.test(path) && !path.includes('/')) {
      if (/^(docker-)?compose\.ya?ml$/i.test(path)) {
        if (idx.fileSet.has('Dockerfile')) addEdge(path, 'Dockerfile');
      } else if (!/^Dockerfile/i.test(path)) {
        for (const entry of codeEntries.slice(0, 6)) {
          addEdge(path, entry);
        }
      }
      continue;
    }

    const targets = resolveFileDependencies(path, code, files, idx);
    for (const target of targets) {
      addEdge(path, target);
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
    const isEntry = detectedEntries.has(path);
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

  // Compute distance from entry points so the graph can flow naturally from where the app starts
  const depthMap = new Map();
  const queue = [];
  for (const n of nodes) {
    if (n.isEntry) {
      depthMap.set(n.id, 0);
      queue.push(n.id);
    }
  }
  while (queue.length) {
    const cur = queue.shift();
    const d = depthMap.get(cur);
    const nexts = [...(importsMap.get(cur) || []), ...(importedByMap.get(cur) || [])];
    for (const nxt of nexts) {
      if (!depthMap.has(nxt)) {
        depthMap.set(nxt, d + 1);
        queue.push(nxt);
      }
    }
  }
  for (const n of nodes) {
    n.depth = depthMap.has(n.id) ? depthMap.get(n.id) : 3;
  }

  return {
    nodes,
    edges,
    folders,
    deadCount: nodes.filter((n) => n.isDead).length,
  };
}

/** Path-only facts, for files that are no longer in the repo. */
export const describePath = (path) => ({
  id: path,
  path,
  name: basename(path),
  folder: folderOf(path),
  isTest: TEST_RE.test(path),
  isConfig: CONFIG_RE.test(path),
  isEntry: !TEST_RE.test(path) && ENTRY_RE.test(path),
});
