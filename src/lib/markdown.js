import { Marked } from 'marked';
import DOMPurify from 'dompurify';
import { highlightSnippet } from './highlight';
import { githubUrl, rawUrl } from '../services/github';

const GH_BLOB_RE = /^https?:\/\/(?:www\.)?github\.com\/([^/]+)\/([^/]+)\/(?:blob|raw)\/([^/?#]+)\/(.+)$/i;

const ALERT_TYPES = {
  NOTE: {
    cls: 'note',
    label: 'Note',
    svg: '<svg viewBox="0 0 16 16" width="16" height="16" fill="currentColor" aria-hidden="true"><path d="M0 8a8 8 0 1 1 16 0A8 8 0 0 1 0 8Zm8-6.5a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13ZM6.5 7.75A.75.75 0 0 1 7.25 7h1a.75.75 0 0 1 .75.75v2.75h.25a.75.75 0 0 1 0 1.5h-2a.75.75 0 0 1 0-1.5h.25v-2h-.25a.75.75 0 0 1-.75-.75ZM8 6a1 1 0 1 1 0-2 1 1 0 0 1 0 2Z"></path></svg>',
  },
  TIP: {
    cls: 'tip',
    label: 'Tip',
    svg: '<svg viewBox="0 0 16 16" width="16" height="16" fill="currentColor" aria-hidden="true"><path d="M8 1.5c-2.363 0-4 1.69-4 3.75 0 .984.424 1.625.984 2.304l.214.253c.223.264.47.556.673.848.284.411.537.896.621 1.49a.75.75 0 0 1-1.484.211c-.04-.282-.163-.547-.37-.847a8.456 8.456 0 0 0-.542-.68c-.084-.1-.173-.205-.268-.32C3.201 7.75 2.5 6.766 2.5 5.25 2.5 2.31 4.863 0 8 0s5.5 2.31 5.5 5.25c0 1.516-.701 2.5-1.328 3.259-.095.115-.184.22-.268.319-.207.245-.383.453-.541.681-.208.3-.33.565-.37.847a.751.751 0 0 1-1.485-.212c.084-.593.337-1.078.621-1.489.203-.292.45-.584.673-.848.075-.088.147-.173.213-.253.561-.679.985-1.32.985-2.304 0-2.06-1.637-3.75-4-3.75ZM5.75 12h4.5a.75.75 0 0 1 0 1.5h-4.5a.75.75 0 0 1 0-1.5ZM6 15.25a.75.75 0 0 1 .75-.75h2.5a.75.75 0 0 1 0 1.5h-2.5a.75.75 0 0 1-.75-.75Z"></path></svg>',
  },
  IMPORTANT: {
    cls: 'important',
    label: 'Important',
    svg: '<svg viewBox="0 0 16 16" width="16" height="16" fill="currentColor" aria-hidden="true"><path d="M0 1.75C0 .784.784 0 1.75 0h12.5C15.216 0 16 .784 16 1.75v9.5A1.75 1.75 0 0 1 14.25 13H8.06l-2.573 2.573A1.458 1.458 0 0 1 3 14.543V13H1.75A1.75 1.75 0 0 1 0 11.25Zm1.75-.25a.25.25 0 0 0-.25.25v9.5c0 .138.112.25.25.25h2a.75.75 0 0 1 .75.75v2.19l2.72-2.72a.749.749 0 0 1 .53-.22h6.5a.25.25 0 0 0 .25-.25v-9.5a.25.25 0 0 0-.25-.25Zm7 2.25v2.5a.75.75 0 0 1-1.5 0v-2.5a.75.75 0 0 1 1.5 0ZM9 9a1 1 0 1 1-2 0 1 1 0 0 1 2 0Z"></path></svg>',
  },
  WARNING: {
    cls: 'warning',
    label: 'Warning',
    svg: '<svg viewBox="0 0 16 16" width="16" height="16" fill="currentColor" aria-hidden="true"><path d="M6.457 1.047c.659-1.234 2.427-1.234 3.086 0l6.082 11.378A1.75 1.75 0 0 1 14.082 15H1.918a1.75 1.75 0 0 1-1.543-2.575Zm1.763.707a.25.25 0 0 0-.44 0L1.698 13.132a.25.25 0 0 0 .22.368h12.164a.25.25 0 0 0 .22-.368Zm.53 3.996v2.5a.75.75 0 0 1-1.5 0v-2.5a.75.75 0 0 1 1.5 0ZM9 11a1 1 0 1 1-2 0 1 1 0 0 1 2 0Z"></path></svg>',
  },
  CAUTION: {
    cls: 'caution',
    label: 'Caution',
    svg: '<svg viewBox="0 0 16 16" width="16" height="16" fill="currentColor" aria-hidden="true"><path d="M4.47.22A.749.749 0 0 1 5 0h6c.199 0 .389.079.53.22l4.25 4.25c.141.14.22.331.22.53v6a.749.749 0 0 1-.22.53l-4.25 4.25A.749.749 0 0 1 11 16H5a.749.749 0 0 1-.53-.22L.22 11.53A.749.749 0 0 1 0 11V5c0-.199.079-.389.22-.53Zm.84 1.28L1.5 5.31v5.38l3.81 3.81h5.38l3.81-3.81V5.31L10.69 1.5ZM8 4a.75.75 0 0 1 .75.75v3.5a.75.75 0 0 1-1.5 0v-3.5A.75.75 0 0 1 8 4Zm0 8a1 1 0 1 1 0-2 1 1 0 0 1 0 2Z"></path></svg>',
  },
};

function splitUrlSuffix(href) {
  const m = /^([^?#]*)(\?[^#]*)?(#.*)?$/.exec(href);
  return {
    path: m?.[1] || '',
    query: m?.[2] || '',
    hash: m?.[3] || '',
  };
}

function normalizeRepoPath(rawPath, baseDir) {
  let clean = rawPath.trim();
  try { clean = decodeURIComponent(clean); } catch { /* keep as-is */ }
  const isRootRel = clean.startsWith('/');
  const joined = isRootRel ? clean.slice(1) : (baseDir ? `${baseDir}/${clean}` : clean);
  const parts = [];
  for (const seg of joined.split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..') parts.pop();
    else parts.push(seg);
  }
  return parts.join('/');
}

/** Resolve any image/video URL (relative, root-relative, GitHub blob/raw, protocol-relative) to a direct loadable URL. */
function resolveMediaUrl(href, { owner, name, ref, baseDir = '' }) {
  if (!href) return href;
  const trimmed = href.trim();
  if (!trimmed || /^(data:|blob:|mailto:|#)/i.test(trimmed)) return trimmed;
  if (trimmed.startsWith('//')) return `https:${trimmed}`;

  // Convert https://github.com/owner/repo/blob/ref/path (or /raw/) -> raw.githubusercontent.com
  if (/^https?:/i.test(trimmed)) {
    const ghMatch = GH_BLOB_RE.exec(trimmed);
    if (ghMatch) {
      const [, ghOwner, ghRepo, ghRef, rest] = ghMatch;
      const { path, query, hash } = splitUrlSuffix(rest);
      const cleanQuery = query.replace(/([?&])raw=true(&|$)/i, (_, p1, p2) => (p2 ? p1 : '')).replace(/\?$/, '');
      return `${rawUrl(ghOwner, ghRepo, ghRef, normalizeRepoPath(path, ''))}${cleanQuery}${hash}`;
    }
    return trimmed;
  }

  if (!owner || !name || !ref) return trimmed;
  const { path, query, hash } = splitUrlSuffix(trimmed);
  const norm = normalizeRepoPath(path, baseDir);
  if (!norm) return trimmed;
  return `${rawUrl(owner, name, ref, norm)}${query}${hash}`;
}

/** Rewrite every candidate URL inside an HTML srcset attribute (preserving 1x/2x/800w descriptors). */
function resolveSrcset(srcset, ctx) {
  if (!srcset) return srcset;
  return srcset
    .split(',')
    .map((entry) => {
      const t = entry.trim();
      if (!t) return t;
      const spaceIdx = t.search(/\s/);
      if (spaceIdx === -1) return resolveMediaUrl(t, ctx);
      const url = t.slice(0, spaceIdx);
      const desc = t.slice(spaceIdx);
      return `${resolveMediaUrl(url, ctx)}${desc}`;
    })
    .join(', ');
}

/** Resolve relative Markdown/HTML links to github.com blob/tree URLs so clicking them works like GitHub. */
function resolveLinkUrl(href, { owner, name, ref, baseDir = '' }) {
  if (!href) return '#';
  const trimmed = href.trim();
  if (!trimmed || trimmed.startsWith('#') || /^(https?:|mailto:|tel:)/i.test(trimmed)) return trimmed;
  if (trimmed.startsWith('//')) return `https:${trimmed}`;
  if (!owner || !name || !ref) return trimmed;
  const { path, query, hash } = splitUrlSuffix(trimmed);
  const isDir = path.endsWith('/');
  const norm = normalizeRepoPath(path, baseDir);
  if (!norm) return `${githubUrl(owner, name, ref)}${hash}`;
  return `${githubUrl(owner, name, ref, norm, isDir)}${query}${hash}`;
}

/** GitHub-compatible heading slugifier for anchor links (#installation, #usage, etc.). */
function slugify(text, counts) {
  const base = (text || '')
    .toLowerCase()
    .trim()
    .replace(/[^\p{L}\p{N}\s-]/gu, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '') || 'section';
  const n = counts.get(base) || 0;
  counts.set(base, n + 1);
  return n === 0 ? base : `${base}-${n}`;
}

/**
 * Render GitHub-Flavored Markdown to sanitized HTML with full GitHub parity:
 * - Resolves ALL relative, root-relative, and github.com/blob image & video URLs (including raw HTML <img>, <picture>, <source srcset>, <video>)
 * - Forces dark-mode <picture> sources on RepoScope's dark theme
 * - Adds heading anchor IDs, GitHub alerts ([!NOTE], [!TIP], [!IMPORTANT], [!WARNING], [!CAUTION]),
 *   task lists, collapsible <details>, and scrollable table wrappers
 */
export function renderMarkdown(source, { owner, name, ref, baseDir = '' } = {}) {
  if (!source) return '';

  const ctx = { owner, name, ref, baseDir };

  const marked = new Marked({
    gfm: true,
    breaks: false,
    renderer: {
      code({ text, lang }) {
        const cleanLang = (lang || '').trim().split(/\s+/)[0].toLowerCase();
        const highlighted = highlightSnippet(text, cleanLang);
        return `<pre class="md-code"><code class="hljs${cleanLang ? ` language-${cleanLang}` : ''}">${highlighted}</code></pre>`;
      },
      image({ href, title, text }) {
        const src = resolveMediaUrl(href, ctx);
        const t = title ? ` title="${title.replace(/"/g, '&quot;')}"` : '';
        const alt = (text || '').replace(/"/g, '&quot;');
        return `<img src="${src}" alt="${alt}"${t} loading="lazy" decoding="async" referrerpolicy="no-referrer" />`;
      },
      link({ href, title, tokens }) {
        const label = this.parser.parseInline(tokens);
        const resolved = resolveLinkUrl(href, ctx);
        const isExternal = /^https?:/i.test(resolved);
        const t = title ? ` title="${title.replace(/"/g, '&quot;')}"` : '';
        const ext = isExternal ? ' target="_blank" rel="noreferrer"' : '';
        return `<a href="${resolved}"${t}${ext}>${label}</a>`;
      },
    },
  });

  const rawHtml = marked.parse(source);
  const cleanHtml = DOMPurify.sanitize(rawHtml, {
    ADD_TAGS: ['picture', 'source', 'video', 'details', 'summary', 'kbd', 'mark', 'ins', 'del', 'sup', 'sub', 'abbr', 'samp', 'var', 'figure', 'figcaption', 'center'],
    ADD_ATTR: [
      'target', 'rel', 'loading', 'decoding', 'referrerpolicy',
      'srcset', 'media', 'sizes', 'width', 'height',
      'align', 'valign', 'colspan', 'rowspan', 'open',
      'controls', 'poster', 'playsinline', 'muted', 'loop', 'autoplay',
      'type', 'checked', 'disabled',
    ],
    // a README must not be able to draw a fake login form or cover the page
    FORBID_TAGS: ['form', 'button', 'select', 'option', 'textarea', 'fieldset', 'label', 'style', 'dialog'],
    FORBID_ATTR: ['style'],
  });

  // DOM post-processing for raw HTML media, dark-mode <picture>, alerts, heading IDs, and tables
  if (typeof document === 'undefined') return cleanHtml;
  const tpl = document.createElement('template');
  tpl.innerHTML = cleanHtml;
  const root = tpl.content;

  // 0. Only checkboxes and our own highlighting classes survive from repo-written HTML
  for (const el of root.querySelectorAll('input:not([type="checkbox"])')) el.remove();
  for (const el of root.querySelectorAll('[class]')) {
    const keep = [...el.classList].filter((c) => /^(hljs|md-code$|language-)|_$/.test(c));
    if (keep.length) el.className = keep.join(' '); else el.removeAttribute('class');
  }

  // 1. Rewrite ALL <img> elements (including raw HTML <img>)
  for (const img of root.querySelectorAll('img')) {
    const src = img.getAttribute('src');
    if (src) img.setAttribute('src', resolveMediaUrl(src, ctx));
    const srcset = img.getAttribute('srcset');
    if (srcset) img.setAttribute('srcset', resolveSrcset(srcset, ctx));
    img.setAttribute('loading', 'lazy');
    img.setAttribute('decoding', 'async');
    img.setAttribute('referrerpolicy', 'no-referrer');
  }

  // 2. Rewrite ALL <source> elements inside <picture> and <video>
  for (const srcEl of root.querySelectorAll('source')) {
    const srcset = srcEl.getAttribute('srcset');
    if (srcset) srcEl.setAttribute('srcset', resolveSrcset(srcset, ctx));
    const src = srcEl.getAttribute('src');
    if (src) srcEl.setAttribute('src', resolveMediaUrl(src, ctx));

    // RepoScope uses a dark theme: honor prefers-color-scheme: dark sources even if OS is in light mode
    const media = srcEl.getAttribute('media');
    if (media) {
      if (/prefers-color-scheme\s*:\s*dark/i.test(media)) {
        srcEl.setAttribute('media', 'all');
      } else if (/prefers-color-scheme\s*:\s*light/i.test(media)) {
        srcEl.setAttribute('media', 'not all');
      }
    }
  }

  // 3. Rewrite <video> src / poster
  for (const video of root.querySelectorAll('video')) {
    const src = video.getAttribute('src');
    if (src) video.setAttribute('src', resolveMediaUrl(src, ctx));
    const poster = video.getAttribute('poster');
    if (poster) video.setAttribute('poster', resolveMediaUrl(poster, ctx));
    video.setAttribute('controls', '');
    video.setAttribute('playsinline', '');
  }

  // 4. Rewrite raw HTML <a> links
  for (const a of root.querySelectorAll('a[href]')) {
    const href = a.getAttribute('href');
    const resolved = resolveLinkUrl(href, ctx);
    a.setAttribute('href', resolved);
    if (/^https?:/i.test(resolved)) {
      a.setAttribute('target', '_blank');
      a.setAttribute('rel', 'noreferrer');
    }
  }

  // 5. Add GitHub-compatible IDs to all headings for anchor navigation
  const slugCounts = new Map();
  for (const h of root.querySelectorAll('h1, h2, h3, h4, h5, h6')) {
    if (!h.id) h.id = slugify(h.textContent, slugCounts);
  }

  // 6. Transform GitHub Alerts: > [!NOTE], > [!TIP], > [!IMPORTANT], > [!WARNING], > [!CAUTION]
  for (const bq of root.querySelectorAll('blockquote')) {
    const firstP = bq.querySelector(':scope > p:first-child');
    if (!firstP) continue;
    const match = /^\s*\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]\s*(?:\n|$)/i.exec(firstP.textContent || '');
    if (!match) continue;
    const meta = ALERT_TYPES[match[1].toUpperCase()];
    if (!meta) continue;

    // Strip the [!TYPE] marker from the first paragraph's HTML
    firstP.innerHTML = firstP.innerHTML.replace(/^\s*\[!(?:NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]\s*(?:<br\s*\/?>|\n)?/i, '');
    if (!firstP.innerHTML.trim()) firstP.remove();

    const alertDiv = document.createElement('div');
    alertDiv.className = `markdown-alert markdown-alert-${meta.cls}`;
    const titleP = document.createElement('p');
    titleP.className = 'markdown-alert-title';
    titleP.innerHTML = `${meta.svg}<span>${meta.label}</span>`;
    alertDiv.appendChild(titleP);
    while (bq.firstChild) alertDiv.appendChild(bq.firstChild);
    bq.replaceWith(alertDiv);
  }

  // 7. Mark task list items cleanly so bullets are hidden
  for (const li of root.querySelectorAll('li')) {
    const cb = li.querySelector(':scope > input[type="checkbox"]');
    if (cb) {
      li.classList.add('task-list-item');
      li.parentElement?.classList.add('contains-task-list');
    }
  }

  // 8. Wrap tables in scrollable container so wide tables never overflow
  for (const table of root.querySelectorAll('table')) {
    if (table.parentElement?.classList.contains('md-table-wrap')) continue;
    const wrap = document.createElement('div');
    wrap.className = 'md-table-wrap';
    table.replaceWith(wrap);
    wrap.appendChild(table);
  }

  return tpl.innerHTML;
}
