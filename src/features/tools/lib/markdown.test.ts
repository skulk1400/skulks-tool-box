import { describe, expect, it } from 'vitest';
import { buildPrintableDocument, markdownToPlainText, renderMarkdown } from './markdown';

describe('Markdown renderer & printable export', () => {
  it('escapes raw HTML/scripts, allowlists links, and never emits remote <img> loads', () => {
    const md = [
      '# Release <script>alert(1)</script>',
      '',
      '[ok](https://example.com) [js](javascript:alert(1)) [rel](/docs)',
      '![tracker](https://evil.example/pixel.png)',
      '`<img src=x onerror=alert(1)>`',
      '',
      '```html',
      '<iframe src="https://evil.example"></iframe>',
      '```',
    ].join('\n');
    const { html, headings, links } = renderMarkdown(md);
    expect(html).not.toContain('<script>');
    expect(html).not.toContain('<img');
    expect(html).not.toContain('<iframe');
    expect(html).toContain('&lt;script&gt;');
    expect(html).toContain('<code>&lt;img src=x onerror=alert(1)&gt;</code>');
    expect(html).toContain('href="https://example.com"');
    expect(html).toContain('href="/docs"');
    expect(html).not.toContain('href="javascript:');
    expect(headings).toBe(1);
    expect(links).toBe(3); // [ok], [rel], [image: tracker]
  });

  it('rejects control, zero-width and bidi characters in link targets', () => {
    const { html } = renderMarkdown('[x](https://example.com/\u200b) [y](https://example.com/\u0001)');
    expect(html).not.toContain('<a ');
    const normal = renderMarkdown('[x](https://example.com/path)');
    expect(normal.html).toContain('href="https://example.com/path"');
  });

  it('renders tasks, bold/italic, quotes and code spans without PUA sentinel injection', () => {
    const md = '- [x] Ship `a_b` **now**\n- [ ] Forged \uE000C0\uE001 literal\n> **note**';
    const { html, words } = renderMarkdown(md);
    expect(html).toContain('<code>a_b</code>');
    expect(html).toContain('aria-label="done"');
    expect(html).toContain('aria-label="to do"');
    expect(html).toContain('Forged C0 literal');
    expect(html).not.toMatch(/\uE000|\uE001/);
    expect(html).toContain('<blockquote>');
    expect(words).toBeGreaterThanOrEqual(6);
    expect(markdownToPlainText('# Hi **there**')).toBe('Hi there');
  });

  it('escapes document titles in standalone printable HTML', () => {
    const doc = buildPrintableDocument('<img src=x onerror=1> & "Notes"', '<p>Body</p>', 'dark');
    expect(doc).toContain('<!doctype html>');
    expect(doc).toContain('&lt;img src=x onerror=1&gt;');
    expect(doc).not.toContain('<title><img');
    expect(doc).toContain('<p>Body</p>');
  });
});
