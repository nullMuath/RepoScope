import { Marked } from 'marked';
import DOMPurify from 'dompurify';
import { highlightSnippet } from './highlight';
import { rawUrl } from '../services/github';

/**
 * Render Markdown to sanitized HTML. Resolves relative image URLs against raw.githubusercontent.com
 * when owner/name/ref are provided, so README screenshots and badges display properly.
 */
export function renderMarkdown(source, { owner, name, ref, baseDir = '' } = {}) {
  if (!source) return '';

  const resolveRel = (href) => {
    if (!href || /^(https?:|data:|mailto:|#)/i.test(href)) return href;
    if (!owner || !name || !ref) return href;
    const clean = href.replace(/^\.\//, '');
    const joined = baseDir ? `${baseDir}/${clean}` : clean;
    // normalize ../ segments
    const parts = [];
    for (const seg of joined.split('/')) {
      if (!seg || seg === '.') continue;
      if (seg === '..') parts.pop();
      else parts.push(seg);
    }
    return rawUrl(owner, name, ref, parts.join('/'));
  };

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
        const src = resolveRel(href);
        const t = title ? ` title="${title.replace(/"/g, '&quot;')}"` : '';
        const alt = (text || '').replace(/"/g, '&quot;');
        return `<img src="${src}" alt="${alt}"${t} loading="lazy" />`;
      },
      link({ href, title, tokens }) {
        const label = this.parser.parseInline(tokens);
        const isExternal = /^https?:/i.test(href || '');
        const t = title ? ` title="${title.replace(/"/g, '&quot;')}"` : '';
        const ext = isExternal ? ' target="_blank" rel="noreferrer"' : '';
        return `<a href="${href || '#'}"${t}${ext}>${label}</a>`;
      },
    },
  });

  const rawHtml = marked.parse(source);
  return DOMPurify.sanitize(rawHtml, {
    ADD_ATTR: ['target', 'rel', 'loading'],
  });
}
