import { describe, expect, it } from 'vitest';
import {
  base64ToText,
  bytesToBase64,
  base64ToBytes,
  hasControlOrInvisibleChars,
  hexToUtf8,
  sanitizeFileName,
  slugify,
  stripControlChars,
  textToBase64,
  utf8ToHex,
  withExtension,
} from './text';

describe('text utilities & control/invisible guards', () => {
  it('detects C0/C1 controls, zero-width, BOM and bidi override/isolate characters', () => {
    expect(hasControlOrInvisibleChars('https://example.com/a?b=1')).toBe(false);
    expect(hasControlOrInvisibleChars('plain text with spaces — ok')).toBe(false);
    expect(hasControlOrInvisibleChars('a\u0000b')).toBe(true);
    expect(hasControlOrInvisibleChars('a\nb')).toBe(true);
    expect(hasControlOrInvisibleChars('pay\u200bpal.com')).toBe(true);
    expect(hasControlOrInvisibleChars('\ufeffhttps://example.com')).toBe(true);
    expect(hasControlOrInvisibleChars('https://example.com/\u202egnp.exe')).toBe(true);
    expect(hasControlOrInvisibleChars('\u2067abc')).toBe(true);
    expect(stripControlChars('a\u0007b\u0000c')).toBe('a-b-c');
  });

  it('sanitizes control bytes, forbidden Windows characters and reserved DOS device names', () => {
    expect(sanitizeFileName('report:\u0001final?.md')).toBe('report-final.md');
    expect(sanitizeFileName('CON.txt')).not.toMatch(/^con(\.|$)/i);
    expect(sanitizeFileName('   ...   ')).toBe('stb-export');
    expect(withExtension('Q1: Budget / Nairobi', 'csv')).toBe('q1-budget-nairobi.csv');
    expect(slugify('  Héllo   World 2026! ')).toBe('hello-world-2026');
  });

  it('round-trips UTF-8, Base64 and Hex including multi-byte characters and attaches error causes', () => {
    const sample = 'STB · Nairobi · 工具箱 · \u0000';
    expect(base64ToText(textToBase64(sample))).toBe(sample);
    expect(hexToUtf8(utf8ToHex(sample))).toBe(sample);
    const bytes = new Uint8Array(4097).map((_, i) => i % 256);
    expect(base64ToBytes(bytesToBase64(bytes))).toEqual(bytes);
    try {
      base64ToText('/+A=');
      expect.unreachable('expected fatal UTF-8 decode to throw');
    } catch (error) {
      expect(error).toBeInstanceOf(Error);
      expect((error as Error).message).toMatch(/not valid UTF-8/i);
      expect((error as Error).cause).toBeInstanceOf(TypeError);
    }
  });
});
