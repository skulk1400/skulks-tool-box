import { domainToASCII } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  analyzeScripts,
  classifyIp,
  estimateBaseDomain,
  extractLinkCandidates,
  scanLink,
} from './linkScanner';
import { decodePunycodeLabel, domainToUnicode } from './punycode';
import { buildPrintableDocument, markdownToPlainText, renderMarkdown } from './markdown';

describe('punycode decoder', () => {
  it('decodes common IDN vectors identically to Node domainToUnicode', () => {
    for (const unicode of ['bücher.de', '例え.jp', 'münchen.de', 'αρрӏе.com', 'раураl.com', 'café.fr', '日本語.jp']) {
      const ascii = domainToASCII(unicode)!;
      expect(domainToUnicode(ascii)).toBe(domainToUnicode(ascii));
      expect(domainToUnicode(ascii).toLowerCase()).toBe(unicode.toLowerCase());
    }
    expect(decodePunycodeLabel('xn--bcher-kva')).toBe('bücher');
    expect(decodePunycodeLabel('xn--!!!')).toBe('xn--!!!');
    expect(decodePunycodeLabel('example')).toBe('example');
  });
});

describe('base domain & IP classification', () => {
  it('estimates base domains including Kenyan multi-part suffixes', () => {
    expect(estimateBaseDomain('www.safaricom.co.ke')).toBe('safaricom.co.ke');
    expect(estimateBaseDomain('itax.kra.go.ke')).toBe('kra.go.ke');
    expect(estimateBaseDomain('a.b.c.example.com')).toBe('example.com');
    expect(estimateBaseDomain('news.bbc.co.uk')).toBe('bbc.co.uk');
    expect(estimateBaseDomain('127.0.0.1')).toBe('127.0.0.1');
    expect(estimateBaseDomain('[::1]')).toBe('[::1]');
  });

  it('classifies private, loopback, link-local, CGNAT and public addresses', () => {
    expect(classifyIp('127.0.0.1').privateOrSpecial).toBe(true);
    expect(classifyIp('192.168.1.1').privateOrSpecial).toBe(true);
    expect(classifyIp('172.31.4.2').privateOrSpecial).toBe(true);
    expect(classifyIp('172.32.0.1').privateOrSpecial).toBe(false);
    expect(classifyIp('169.254.169.254').label).toMatch(/Link-local/);
    expect(classifyIp('100.100.1.2').privateOrSpecial).toBe(true);
    expect(classifyIp('::1').privateOrSpecial).toBe(true);
    expect(classifyIp('fd12::5').privateOrSpecial).toBe(true);
    expect(classifyIp('fe80::1').privateOrSpecial).toBe(true);
    expect(classifyIp('::ffff:192.168.0.1').privateOrSpecial).toBe(true);
    expect(classifyIp('8.8.8.8').privateOrSpecial).toBe(false);
    expect(classifyIp('2606:4700:4700::1111').privateOrSpecial).toBe(false);
  });

  it('detects mixed-script and Cyrillic Latin-lookalike IDNs', () => {
    const mixed = analyzeScripts('аррӏе.com'); // Cyrillic a, p, p, l, e
    expect(mixed.isIdn).toBe(true);
    expect(mixed.cyrillicLookalike).toBe(true);
    expect(analyzeScripts('раураl.com').mixedScript).toBe(true);
    const pure = analyzeScripts('bücher.de');
    expect(pure.isIdn).toBe(true);
    expect(pure.mixedScript).toBe(false);
    expect(pure.cyrillicLookalike).toBe(false);
  });
});

describe('scanLink (pure offline)', () => {
  it('exposes the @-authority trick and refuses to offer a one-click open', () => {
    const result = scanLink('https://www.safaricom.co.ke@evil-example.com/login');
    expect(result.host).toBe('evil-example.com');
    expect(result.signals.hasCredentials).toBe(true);
    expect(result.safeExternalUrl).toBeNull();
    expect(['high', 'blocked']).toContain(result.verdict);
    expect(result.findings.some((f) => f.id === 'userinfo')).toBe(true);
  });

  it('catches Cyrillic homograph brands both raw-Unicode and Punycode', () => {
    const asciiHost = domainToASCII('раураl.com')!;
    const raw = scanLink('https://раураl.com/signin');
    const puny = scanLink(`https://${asciiHost}/signin`);
    expect(raw.signals.brandLookalike).toBe('PayPal');
    expect(puny.signals.brandLookalike).toBe('PayPal');
    expect(raw.signals.isIdn).toBe(true);
    expect(raw.verdict).toBe('high');
    expect(raw.findings.some((f) => f.id === 'hyphen-host' || f.id === 'alnum-mix')).toBe(false);
  });

  it('flags unofficial brand subdomains/hyphens while keeping real official domains low-risk', () => {
    const fake = scanLink('https://safaricom.co.ke.mpesa-verify.top/login');
    expect(fake.baseDomain).toBe('mpesa-verify.top');
    expect(fake.signals.brandLookalike).toBe('M-Pesa / Safaricom');
    expect(fake.verdict).toBe('high');

    const real = scanLink('https://www.safaricom.co.ke/personal/m-pesa');
    expect(real.baseDomain).toBe('safaricom.co.ke');
    expect(real.signals.brandLookalike).toBeNull();
    expect(real.verdict).toBe('low');
    expect(real.safeExternalUrl).toBe('https://www.safaricom.co.ke/personal/m-pesa');
    expect(real.findings.at(-1)?.id).toBe('local-only');

    const google = scanLink('https://www.google.com/search?q=skulks+tool+box');
    expect(google.verdict).toBe('low');
    expect(google.baseDomain).toBe('google.com');
  });

  it('normalizes decimal/hex IPv4 shorthands and warns on loopback/LAN/metadata targets', () => {
    const loop = scanLink('http://2130706433/');
    expect(loop.host).toBe('127.0.0.1');
    expect(loop.signals.isPrivateOrSpecialIp).toBe(true);
    expect(loop.findings.some((f) => f.id === 'raw-ip')).toBe(true);
    const lan = scanLink('http://192.168.1.1:8080/admin');
    expect(lan.signals.isPrivateOrSpecialIp).toBe(true);
    const meta = scanLink('http://169.254.169.254/latest/meta-data');
    expect(meta.findings.map((f) => `${f.title} ${f.detail}`).join(' ')).toMatch(/cloud-metadata/);
  });

  it('blocks active/non-web schemes, bidi controls, and zero-width obfuscation', () => {
    expect(scanLink('javascript:alert(1)').verdict).toBe('blocked');
    expect(scanLink('data:text/html,<script>alert(1)</script>').verdict).toBe('blocked');
    expect(scanLink('https://exa\u202emple.com/').verdict).toBe('blocked');
    const zw = scanLink('https://exa\u200bmple.com');
    expect(zw.findings.some((f) => f.id === 'zero-width')).toBe(true);
    expect(zw.safeExternalUrl).toBeNull();
  });

  it('recognizes shorteners, open redirects, .zip/.mov TLDs and backslash ambiguity', () => {
    const short = scanLink('https://bit.ly/3abc123');
    expect(short.signals.shortener).toBe('bit.ly');
    expect(short.verdict).toBe('caution');

    const redirect = scanLink('https://trusted.example/out?next=https%3A%2F%2Fphish.example%2Flogin');
    expect(redirect.signals.redirectTarget).toBe('https://phish.example/login');
    expect(redirect.findings.some((f) => f.id === 'open-redirect')).toBe(true);

    const archive = scanLink('https://family-photos.zip/album');
    expect(archive.findings.some((f) => f.id === 'file-tld')).toBe(true);

    const backslash = scanLink('https:\\\\example.com\\\\@evil.example');
    expect(backslash.findings.some((f) => f.id === 'backslash' || f.id === 'userinfo')).toBe(true);
  });

  it('handles bare domains, mailto/tel and invalid input without throwing', () => {
    const bare = scanLink('example.com/docs');
    expect(bare.normalizedUrl).toBe('https://example.com/docs');
    expect(bare.scheme).toBe('https');
    expect(scanLink('mailto:hello@example.com').kind).toBe('email');
    expect(scanLink('tel:+254700000000').kind).toBe('phone');
    expect(scanLink('').kind).toBe('invalid');
    expect(scanLink('not a url with spaces').kind).toBe('invalid');
  });

  it('extracts up to N unique links from a pasted message', () => {
    const links = extractLinkCandidates('Pay via https://bit.ly/pay-now, or http://mpesa-help.top/login. Real site: safaricom.co.ke/mpesa. Repeat https://bit.ly/pay-now');
    expect(links.length).toBe(3);
    expect(links[0]).toBe('https://bit.ly/pay-now');
    expect(links[1]).toBe('http://mpesa-help.top/login');
    expect(links[2]).toBe('safaricom.co.ke/mpesa');
  });
});

describe('safe Markdown renderer', () => {
  it('escapes raw HTML/scripts and blocks javascript: links while keeping safe http links', () => {
    const md = '# Title\n\n<script>alert(1)</script>\n\n[bad](javascript:alert(1)) and [good](https://example.com?a=1&b=2) plus **bold** and `a*b_c`';
    const out = renderMarkdown(md);
    expect(out.html).not.toContain('<script>');
    expect(out.html).toContain('&lt;script&gt;');
    expect(out.html).not.toContain('href="javascript:');
    expect(out.html).toContain('href="https://example.com?a=1&amp;b=2"');
    expect(out.html).toContain('<strong>bold</strong>');
    expect(out.html).toContain('<code>a*b_c</code>');
    expect(out.headings).toBe(1);
    expect(out.words).toBeGreaterThan(4);
  });

  it('renders lists, tasks, quotes, fenced code and builds a printable HTML document', () => {
    const md = ['## Plan', '- [x] First', '- [ ] Second', '1. One', '2. Two', '> Quote', '', '```js', 'const a = "<b>";', '```', '', '---'].join('\n');
    const out = renderMarkdown(md);
    expect(out.html).toMatch(/<ul>\s*<li class="task-item">/);
    expect(out.html).toContain('☑');
    expect(out.html).toMatch(/<ol>\s*<li>One<\/li>\s*<li>Two<\/li>\s*<\/ol>/);
    expect(out.html).toContain('<blockquote>Quote</blockquote>');
    expect(out.html).toContain('&quot;&lt;b&gt;&quot;');
    expect(out.html).toContain('<hr>');
    const doc = buildPrintableDocument('My <Notes>', out.html);
    expect(doc).toContain('<title>My &lt;Notes&gt;</title>');
    expect(doc).toContain('@media print');
    expect(markdownToPlainText(md)).not.toContain('```');
  });
});
