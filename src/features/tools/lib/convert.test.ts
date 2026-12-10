import { domainToASCII, domainToUnicode } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  base64ToText,
  base64ToBytes,
  bytesToBase64,
  escapeHtml,
  hexToUtf8,
  sanitizeFileName,
  sha256Hex,
  slugify,
  textToBase64,
  unescapeHtml,
  utf8ToHex,
  withExtension,
} from './text';
import { csvToJson, detectDelimiter, formatJsonText, jsonToCsv } from './csv';
import {
  cleanLines,
  convertBase,
  convertBytes,
  fitWithin,
  parseTimestamp,
  rotatedDimensions,
  transformCase,
} from './transform';

describe('text & encoding helpers', () => {
  it('slugifies and sanitizes safe file names without path traversal or Windows device names', () => {
    expect(slugify('Résumé — Q4 notes!')).toBe('resume-q4-notes');
    const safe = sanitizeFileName('../../CON:notes?.md');
    expect(safe).not.toMatch(/[<>:"/\\|?*]/);
    expect(safe.endsWith('.md')).toBe(true);
    expect(sanitizeFileName('CON')).toBe('stb-export');
    expect(sanitizeFileName('secret.md... ')).toBe('secret.md');
    expect(withExtension('Quarterly Report.md', 'html')).toBe('quarterly-report.html');
    expect(withExtension('   ', 'json', 'clips')).toBe('clips.json');
  });

  it('escapes HTML and decodes only valid entities', () => {
    expect(escapeHtml(`<img src=x onerror="alert('1')">&`)).toBe('&lt;img src=x onerror=&quot;alert(&#39;1&#39;)&quot;&gt;&amp;');
    expect(unescapeHtml('&lt;b&gt; &#x1f528; &amp; &#0; &bogus;')).toBe('<b> 🔨 & &#0; &bogus;');
  });

  it('round-trips Unicode Base64 and hex, and rejects malformed input cleanly', () => {
    const sample = 'Habari Nairobi 🔨 café — 100%';
    expect(base64ToText(textToBase64(sample))).toBe(sample);
    expect(hexToUtf8(utf8ToHex(sample))).toBe(sample);
    expect(hexToUtf8('68 69:3a')).toBe('hi:');
    expect(() => base64ToText('abc')).toThrow(/Base64/);
    expect(() => base64ToText('/w==')).toThrow(/UTF-8/);
    expect(() => hexToUtf8('abc')).toThrow(/pairs/);
  });

  it('handles >128 KiB Base64 without call-stack overflow', () => {
    const bytes = new Uint8Array(140_000).map((_, i) => (i * 37) & 0xff);
    const round = base64ToBytes(bytesToBase64(bytes));
    expect(round.byteLength).toBe(bytes.byteLength);
    expect(Buffer.compare(Buffer.from(round.buffer, round.byteOffset, round.byteLength), Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength))).toBe(0);
  });

  it('computes standard SHA-256 digests', async () => {
    expect(await sha256Hex('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
    expect(await sha256Hex('')).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
  });

  it('keeps Node punycode sanity vectors available for link tests', () => {
    expect(domainToASCII('bücher.de')).toBe('xn--bcher-kva.de');
    expect(domainToUnicode('xn--bcher-kva.de')).toBe('bücher.de');
  });
});

describe('JSON & CSV conversion', () => {
  it('pretty-prints, minifies, and reports JSON error line/column', () => {
    expect(formatJsonText('{"a":1,"b":[true,null]}', 'pretty')).toBe('{\n  "a": 1,\n  "b": [\n    true,\n    null\n  ]\n}');
    expect(formatJsonText('{ "a": 1 }', 'minify')).toBe('{"a":1}');
    expect(() => formatJsonText('{\n  "a": 1,\n  "b": }\n', 'pretty')).toThrow(/Invalid JSON/i);
  });

  it('exports union-of-keys CSV with RFC-4180 quoting and nested JSON cells', () => {
    const input = JSON.stringify([
      { name: 'Ada, A.', note: 'said "hi"\n twice', tags: ['math', 'code'], age: 36 },
      { name: 'Grace', active: true, age: null },
    ]);
    const result = jsonToCsv(input);
    expect(result.rows).toBe(2);
    expect(result.columns).toBe(5);
    expect(result.output).toContain('"Ada, A."');
    expect(result.output).toContain('"said ""hi""\n twice"');
    expect(result.output).toContain('"[""math"",""code""]"');
    const back = csvToJson(result.output);
    expect(JSON.parse(back.output)).toEqual([
      { name: 'Ada, A.', note: 'said "hi"\n twice', tags: '["math","code"]', age: '36', active: '' },
      { name: 'Grace', note: '', tags: '', age: '', active: 'true' },
    ]);
  });

  it('parses semicolon/tab CSV, duplicate headers, ragged rows and optional type inference losslessly', () => {
    expect(detectDelimiter('id;name;score')).toBe(';');
    const semi = csvToJson('id;id;;code;ok;nothing\r\n001;002;;07;TRUE;null\r\n3;4;5\r\n', { inferTypes: true });
    expect(semi.delimiter).toBe(';');
    expect(semi.warnings.length).toBe(2);
    expect(JSON.parse(semi.output)).toEqual([
      { id: '001', id_2: '002', column_3: '', code: '07', ok: true, nothing: null },
      { id: 3, id_2: 4, column_3: 5, code: '', ok: '', nothing: '' },
    ]);
    const lossless = csvToJson('id,code\n001,0123\n');
    expect(JSON.parse(lossless.output)).toEqual([{ id: '001', code: '0123' }]);
    expect(() => csvToJson('name,note\n"a,"unclosed\n')).toThrow(/closing quote on line 2/);
    expect(() => csvToJson('name,note\n"unclosed\n')).toThrow(/Unclosed/);
  });

  it('supports primitive arrays and rejects non-tabular JSON', () => {
    expect(jsonToCsv('["a","b,c"]').output).toBe('value\r\na\r\n"b,c"\r\n');
    expect(() => jsonToCsv('[]')).toThrow(/empty/);
    expect(() => jsonToCsv('42')).toThrow(/object or an array/);
  });
});

describe('text transforms, bases, bytes & timestamps', () => {
  it('transforms case styles and cleans/sorts/dedupes lines deterministically', () => {
    expect(transformCase('parseHTTPResponse_code', 'camel')).toBe('parseHttpResponseCode');
    expect(transformCase('parseHTTPResponse', 'snake')).toBe('parse_http_response');
    expect(transformCase('Hello world', 'kebab')).toBe('hello-world');
    const cleaned = cleanLines(' beta \n\nalpha\nBeta\nitem10\nitem2\n', { trim: true, dropBlank: true, dedupe: true, ignoreCase: true, sort: 'numeric' });
    expect(cleaned.output).toBe('alpha\nbeta\nitem2\nitem10');
    expect(cleaned.before).toBe(5);
    expect(cleaned.after).toBe(4);
  });

  it('distinguishes IEC (MiB) from SI (MB) byte units', () => {
    const out = convertBytes(5, 'MiB');
    expect(out.KB).toBe(5242.88);
    expect(out.MB).toBeCloseTo(5.24288, 8);
    expect(out.B).toBe(5 * 1024 * 1024);
    expect(() => convertBytes(-1, 'MB')).toThrow(/non-negative/);
  });

  it('converts bases with BigInt precision beyond Number.MAX_SAFE_INTEGER', () => {
    const out = convertBase('0xff', 16);
    expect(out).toEqual({ bin: '11111111', oct: '377', dec: '255', hex: 'ff' });
    expect(convertBase('9007199254740993', 10).hex).toBe('20000000000001');
    expect(convertBase('-1010', 2).dec).toBe('-10');
    expect(convertBase('-0xff', 16).dec).toBe('-255');
    expect(() => convertBase('102', 2)).toThrow(/base-2/);
  });

  it('parses Unix seconds, milliseconds and ISO dates with explicit timezone output', () => {
    const sec = parseTimestamp('1796860800', { now: 1796860800_000, timeZone: 'Africa/Nairobi' });
    expect(sec.unixMilliseconds).toBe(1796860800_000);
    expect(sec.isoUtc).toBe('2026-12-10T00:00:00.000Z');
    expect(sec.local).toContain('03:00:00');
    expect(sec.timeZone).toBe('Africa/Nairobi');
    const ms = parseTimestamp('1796860800000', { unit: 'auto', now: 1796860800_000 });
    expect(ms.epochMs).toBe(sec.epochMs);
    const iso = parseTimestamp('2026-12-10T03:00:00+03:00', { now: 1796860800_000, timeZone: 'UTC' });
    expect(iso.epochMs).toBe(sec.epochMs);
    expect(iso.relative).toMatch(/today|now|in |ago/);
    expect(() => parseTimestamp('not-a-date')).toThrow(/Could not parse/);
  });

  it('computes aspect-preserving image fit and rotation bounds', () => {
    expect(fitWithin(4000, 2000, 1080, 1080)).toEqual({ width: 1080, height: 540, scale: 0.27 });
    expect(fitWithin(800, 600, 1920, 1080)).toEqual({ width: 800, height: 600, scale: 1 });
    expect(rotatedDimensions(1080, 540, 90)).toEqual({ width: 540, height: 1080 });
    expect(rotatedDimensions(1080, 540, 180)).toEqual({ width: 1080, height: 540 });
  });
});
