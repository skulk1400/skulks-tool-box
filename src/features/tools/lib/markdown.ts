import { escapeHtml, hasControlOrInvisibleChars, unescapeHtml } from './text';

export interface MarkdownRenderResult {
  html: string;
  plainText: string;
  words: number;
  characters: number;
  readingMinutes: number;
  headings: number;
  links: number;
}

function safeHref(raw: string): string | null {
  const href = unescapeHtml(raw.trim());
  if (!href || hasControlOrInvisibleChars(href)) return null;
  // Allow anchors and root/relative paths without scheme-relative // or backslashes.
  if (/^(#|\/(?!\/)|\.\/|\.\.\/)/.test(href) && !href.includes('\\')) return href;
  if (/^https?:\/\//i.test(href) || /^mailto:/i.test(href)) return href;
  return null;
}

function inlineMarkdown(source: string): string {
  // Strip PUA chars so user input can never forge the internal code-span sentinel.
  const cleaned = source.replace(/[\uE000-\uF8FF]/g, '');
  // Stash code spans first so underscores/asterisks inside code are never interpreted.
  const codes: string[] = [];
  let text = cleaned.replace(/(`+)([^`]|[^`][\s\S]*?[^`])\1(?!`)/g, (_match, _ticks: string, body: string) => {
    const content = body.replace(/^ (.*) $/, '$1');
    const idx = codes.push(`<code>${escapeHtml(content)}</code>`) - 1;
    return `\uE000C${idx}\uE001`;
  });

  text = escapeHtml(text);

  // Images become safe links (never remote <img> loads in preview).
  text = text.replace(/!\[([^\]]*)\]\(([^)\s]+)(?:\s+&quot;[^&]*?&quot;)?\)/g, (_m, alt: string, href: string) => {
    const safe = safeHref(href);
    return safe ? `[image: <a href="${escapeHtml(safe)}" target="_blank" rel="noopener noreferrer nofollow">${alt || 'image'}</a>]` : `[image: ${alt}]`;
  });

  text = text.replace(/\[([^\]]+)\]\(([^)\s]+)(?:\s+&quot;[^&]*?&quot;)?\)/g, (_m, label: string, href: string) => {
    const safe = safeHref(href);
    if (safe) return `<a href="${escapeHtml(safe)}" target="_blank" rel="noopener noreferrer nofollow">${label}</a>`;
    // Stash already-escaped fallback so the bare-URL autolinker never re-links a rejected target.
    const idx = codes.push(`${label} (${href})`) - 1;
    return `\uE000C${idx}\uE001`;
  });

  // Autolink bare http(s) URLs that are not already inside an attribute or tag.
  text = text.replace(/(^|[\s(])((?:https?:\/\/)[^\s<)&]+[^\s<)&.,;:!?])/g, (match, lead: string, url: string, offset: number, whole: string) => {
    const before = whole.slice(0, offset + lead.length);
    if (/href="[^"]*$/.test(before) || hasControlOrInvisibleChars(unescapeHtml(url))) return match;
    return `${lead}<a href="${url}" target="_blank" rel="noopener noreferrer nofollow">${url}</a>`;
  });

  text = text
    .replace(/\*\*\*([^\n*]+)\*\*\*/g, '<strong><em>$1</em></strong>')
    .replace(/___([^\n_]+)___/g, '<strong><em>$1</em></strong>')
    .replace(/\*\*([^\n*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/__([^\n_]+)__/g, '<strong>$1</strong>')
    .replace(/(^|[^*\w])\*([^*\n]+)\*(?!\*)/g, '$1<em>$2</em>')
    .replace(/(^|[^_\w])_([^_\n]+)_(?![_\w])/g, '$1<em>$2</em>')
    .replace(/~~([^\n~]+)~~/g, '<del>$1</del>')
    .replace(/ {2,}$/gm, '');

  return text.replace(/\uE000C(\d+)\uE001/g, (_m, idx: string) => codes[Number(idx)] ?? '');
}

export function markdownToPlainText(markdown: string): string {
  return markdown
    .replace(/\r\n?/g, '\n')
    .replace(/^```[^\n]*\n([\s\S]*?)^```/gm, '$1')
    .replace(/^ {0,3}#{1,6}\s+/gm, '')
    .replace(/^ {0,3}>\s?/gm, '')
    .replace(/^ {0,3}(?:[-+*]|\d+[.)])\s+(?:\[[ xX]\]\s+)?/gm, '')
    .replace(/^ {0,3}(?:[-*_]\s*){3,}$/gm, '')
    .replace(/!\[([^\]]*)\]\([^)]+\)/g, '$1')
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, '$1 ($2)')
    .replace(/(`+)(.*?)\1/g, '$2')
    .replace(/(\*\*\*|___|\*\*|__|\*|_|~~)/g, '')
    .replace(/<[^>]*>/g, '')
    .trim();
}

/** Conservative CommonMark-inspired renderer: raw HTML is always escaped, links are allowlisted. */
export function renderMarkdown(input: string): MarkdownRenderResult {
  const source = input.replace(/\r\n?/g, '\n');
  const plainText = markdownToPlainText(source);
  const words = plainText ? plainText.split(/\s+/).filter(Boolean).length : 0;
  const lines = source.split('\n');
  const out: string[] = [];
  let paragraph: string[] = [];
  let listType: 'ul' | 'ol' | null = null;
  let quote: string[] = [];
  let inFence = false;
  let fenceChar = '';
  let codeLines: string[] = [];
  let headings = 0;

  const flushParagraph = () => {
    if (!paragraph.length) return;
    out.push(`<p>${paragraph.map((line) => inlineMarkdown(line)).join('<br>\n')}</p>`);
    paragraph = [];
  };
  const flushList = () => {
    if (!listType) return;
    out.push(`</${listType}>`);
    listType = null;
  };
  const flushQuote = () => {
    if (!quote.length) return;
    out.push(`<blockquote>${quote.map((line) => inlineMarkdown(line)).join('<br>\n')}</blockquote>`);
    quote = [];
  };
  const flushBlocks = () => {
    flushParagraph();
    flushList();
    flushQuote();
  };

  for (const line of lines) {
    const fence = /^ {0,3}(`{3,}|~{3,})\s*([a-z0-9_+-]*)\s*$/i.exec(line);
    if (inFence) {
      if (fence && fence[1][0] === fenceChar && fence[1].length >= 3) {
        out.push(`<pre><code>${escapeHtml(codeLines.join('\n'))}</code></pre>`);
        inFence = false;
        fenceChar = '';
        codeLines = [];
      } else {
        codeLines.push(line);
      }
      continue;
    }
    if (fence) {
      flushBlocks();
      inFence = true;
      fenceChar = fence[1][0];
      codeLines = [];
      continue;
    }

    if (!line.trim()) {
      flushBlocks();
      continue;
    }

    const heading = /^ {0,3}(#{1,6})\s+(.+?)\s*#*\s*$/.exec(line);
    if (heading) {
      flushBlocks();
      const level = heading[1].length;
      headings++;
      out.push(`<h${level}>${inlineMarkdown(heading[2])}</h${level}>`);
      continue;
    }

    if (/^ {0,3}(?:(?:-\s*){3,}|(?:\*\s*){3,}|(?:_\s*){3,})$/.test(line)) {
      flushBlocks();
      out.push('<hr>');
      continue;
    }

    const task = /^ {0,3}[-+*]\s+\[([ xX])\]\s+(.*)$/.exec(line);
    const unordered: RegExpExecArray | null = task ? null : /^ {0,3}[-+*]\s+(.*)$/.exec(line);
    const ordered: RegExpExecArray | null = task || unordered ? null : /^ {0,3}\d{1,9}[.)]\s+(.*)$/.exec(line);
    const listMatch = task ?? unordered ?? ordered;
    if (listMatch) {
      flushParagraph();
      flushQuote();
      const nextType = ordered ? 'ol' : 'ul';
      if (listType !== nextType) {
        flushList();
        out.push(`<${nextType}>`);
        listType = nextType;
      }
      if (task) {
        const checked = task[1].toLowerCase() === 'x';
        out.push(`<li class="task-item"><span aria-label="${checked ? 'done' : 'to do'}">${checked ? '☑' : '☐'}</span> ${inlineMarkdown(task[2])}</li>`);
      } else {
        out.push(`<li>${inlineMarkdown(listMatch[1])}</li>`);
      }
      continue;
    }

    const quoteMatch = /^ {0,3}>\s?(.*)$/.exec(line);
    if (quoteMatch) {
      flushParagraph();
      flushList();
      quote.push(quoteMatch[1]);
      continue;
    }

    flushList();
    flushQuote();
    paragraph.push(line);
  }
  if (inFence) out.push(`<pre><code>${escapeHtml(codeLines.join('\n'))}</code></pre>`);
  flushBlocks();

  const html = out.join('\n');
  const links = (html.match(/<a\s/g) ?? []).length;
  return {
    html,
    plainText,
    words,
    characters: source.length,
    readingMinutes: words === 0 ? 0 : Math.max(1, Math.ceil(words / 220)),
    headings,
    links,
  };
}

/** Standalone HTML for Save-as-PDF / Print in browser, or export as .html. */
export function buildPrintableDocument(title: string, bodyHtml: string, theme: 'light' | 'dark' = 'light'): string {
  const safeTitle = escapeHtml(title.trim() || 'STB Document');
  const dark = theme === 'dark';
  return [
    '<!doctype html>',
    '<html lang="en">',
    '<head>',
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    `<title>${safeTitle}</title>`,
    '<style>',
    `:root{color-scheme:${dark ? 'dark' : 'light'};--bg:${dark ? '#14181d' : '#ffffff'};--fg:${dark ? '#eef2f5' : '#161b20'};--muted:${dark ? '#9aa7b3' : '#5b6772'};--line:${dark ? '#2c3641' : '#d9dfe4'};--accent:#c78600}`,
    '@page{margin:18mm}',
    'body{margin:0 auto;max-width:760px;padding:28px 22px;background:var(--bg);color:var(--fg);font:16px/1.65 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}',
    'h1,h2,h3{line-height:1.25;letter-spacing:-.02em;margin:1.3em 0 .5em}h1:first-child{margin-top:0}',
    'h1{font-size:1.9em}h2{font-size:1.4em;border-bottom:1px solid var(--line);padding-bottom:.25em}h3{font-size:1.15em}',
    'p,ul,ol,blockquote,pre{margin:.75em 0}',
    'a{color:var(--accent);text-decoration:underline;text-underline-offset:2px;overflow-wrap:anywhere}',
    'code{font: .88em/1.5 ui-monospace,SFMono-Regular,Consolas,monospace;background:rgba(128,140,150,.14);padding:1px 5px;border-radius:4px}',
    'pre{background:rgba(128,140,150,.12);border:1px solid var(--line);border-radius:8px;padding:12px 14px;overflow:auto;white-space:pre-wrap;overflow-wrap:anywhere}pre code{background:none;padding:0}',
    'blockquote{border-left:3px solid var(--accent);margin-left:0;padding:.2em 1em;color:var(--muted)}',
    'hr{border:0;border-top:1px solid var(--line);margin:1.6em 0}',
    '.doc-meta{color:var(--muted);font-size:.8em;border-bottom:1px solid var(--line);padding-bottom:10px;margin-bottom:20px}',
    '@media print{body{padding:0;max-width:none;background:#fff;color:#111}.doc-meta{print-color-adjust:exact}a{color:inherit;word-break:break-word}pre,h1,h2,h3,blockquote{break-inside:avoid}}',
    '</style>',
    '</head>',
    '<body>',
    bodyHtml,
    '</body>',
    '</html>',
    '',
  ].join('\n');
}

/**
 * Prints from a same-document iframe so browsers (and Android WebView's PrintManager → Save as PDF)
 * receive the print request without pop-up blockers or cross-origin handle issues.
 */
export function printHtmlDocument(html: string): boolean {
  if (typeof document === 'undefined') return false;
  const frame = document.createElement('iframe');
  frame.setAttribute('aria-hidden', 'true');
  frame.style.cssText = 'position:fixed;right:0;bottom:0;width:1px;height:1px;opacity:0;border:0;pointer-events:none;';
  frame.srcdoc = html;
  let cleaned = false;
  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    frame.remove();
  };
  const timer = window.setTimeout(cleanup, 60_000);
  frame.onload = () => {
    const win = frame.contentWindow;
    if (!win) {
      window.clearTimeout(timer);
      cleanup();
      return;
    }
    win.addEventListener('afterprint', () => {
      window.clearTimeout(timer);
      window.setTimeout(cleanup, 400);
    }, { once: true });
    window.setTimeout(() => {
      try {
        win.focus();
        win.print();
      } catch {
        window.clearTimeout(timer);
        cleanup();
      }
    }, 80);
  };
  document.body.appendChild(frame);
  return true;
}
