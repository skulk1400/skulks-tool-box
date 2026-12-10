/**
 * Minimal RFC 3492 Punycode *decoder* for `xn--` labels so Link Scanner can show and analyze
 * Unicode IDN hostnames in browsers without Node's `url.domainToUnicode`.
 */

const BASE = 36;
const TMIN = 1;
const TMAX = 26;
const SKEW = 38;
const DAMP = 700;
const INITIAL_BIAS = 72;
const INITIAL_N = 128;

function digitValue(code: number): number {
  if (code >= 48 && code <= 57) return code - 22; // 0-9 -> 26..35
  if (code >= 65 && code <= 90) return code - 65; // A-Z -> 0..25
  if (code >= 97 && code <= 122) return code - 97; // a-z -> 0..25
  return BASE;
}

function adapt(delta: number, numPoints: number, firstTime: boolean): number {
  let d = firstTime ? Math.floor(delta / DAMP) : delta >> 1;
  d += Math.floor(d / numPoints);
  let k = 0;
  const limit = Math.floor(((BASE - TMIN) * TMAX) / 2);
  while (d > limit) {
    d = Math.floor(d / (BASE - TMIN));
    k += BASE;
  }
  return k + Math.floor(((BASE - TMIN + 1) * d) / (d + SKEW));
}

export function decodePunycodeLabel(label: string): string {
  const match = /^xn--(.*)$/i.exec(label);
  if (!match) return label;
  const input = match[1];
  const output: number[] = [];
  const basicEnd = input.lastIndexOf('-');
  let index = 0;
  if (basicEnd >= 0) {
    for (let i = 0; i < basicEnd; i++) {
      const code = input.charCodeAt(i);
      if (code >= 128) return label;
      output.push(code);
    }
    index = basicEnd + 1;
  }
  let n = INITIAL_N;
  let i = 0;
  let bias = INITIAL_BIAS;

  try {
    while (index < input.length) {
      const oldi = i;
      let w = 1;
      for (let k = BASE; ; k += BASE) {
        if (index >= input.length) return label;
        const digit = digitValue(input.charCodeAt(index++));
        if (digit >= BASE) return label;
        if (digit > Math.floor((Number.MAX_SAFE_INTEGER - i) / w)) return label;
        i += digit * w;
        const t = k <= bias ? TMIN : k >= bias + TMAX ? TMAX : k - bias;
        if (digit < t) break;
        const factor = BASE - t;
        if (w > Math.floor(Number.MAX_SAFE_INTEGER / factor)) return label;
        w *= factor;
      }
      const outLength = output.length + 1;
      bias = adapt(i - oldi, outLength, oldi === 0);
      const step = Math.floor(i / outLength);
      if (step > 0x10ffff - n) return label;
      n += step;
      i %= outLength;
      if (n >= 0xd800 && n <= 0xdfff) return label;
      output.splice(i, 0, n);
      i++;
    }
    return String.fromCodePoint(...output);
  } catch {
    return label;
  }
}

export function domainToUnicode(asciiHost: string): string {
  return asciiHost
    .split('.')
    .map((label) => (/^xn--/i.test(label) ? decodePunycodeLabel(label) : label))
    .join('.');
}
