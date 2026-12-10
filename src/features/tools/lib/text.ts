const INVALID_FILENAME_PUNCT = /[<>:"/\\|?*]+/g;

/** Strips C0/C1 control characters (except none: callers normalize newlines first when needed). */
export function stripControlChars(input: string): string {
  let out = '';
  for (let i = 0; i < input.length; i++) {
    const code = input.charCodeAt(i);
    if (code < 0x20 || code === 0x7f) out += '-';
    else out += input[i];
  }
  return out;
}

/** True when input contains control bytes, zero-width formatting, BOM, or bidi override/isolate chars. */
export function hasControlOrInvisibleChars(input: string): boolean {
  for (let i = 0; i < input.length; i++) {
    const code = input.charCodeAt(i);
    if (
      code < 0x20 || code === 0x7f
      || (code >= 0x200b && code <= 0x200f)
      || (code >= 0x202a && code <= 0x202e)
      || code === 0x2060
      || (code >= 0x2066 && code <= 0x2069)
      || code === 0xfeff
    ) return true;
  }
  return false;
}

export function slugify(input: string, fallback = 'untitled'): string {
  const slug = input
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/['’]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 72)
    .replace(/-+$/g, '');
  return slug || fallback;
}

/** Keeps the caller's extension when safe; strips path separators, control chars and Windows-ambiguous trailing dots/spaces. */
export function sanitizeFileName(raw: string, fallback = 'stb-export', maxLength = 90): string {
  const cleaned = stripControlChars(raw)
    .replace(INVALID_FILENAME_PUNCT, '-')
    .replace(/\s+/g, ' ')
    .replace(/-{2,}/g, '-')
    .replace(/[ -]+\./g, '.')
    .trim()
    .replace(/^[. -]+|[. -]+$/g, '')
    .slice(0, Math.max(16, maxLength))
    .replace(/[. -]+$/g, '');
  if (!cleaned || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(cleaned)) return fallback;
  return cleaned;
}

export function withExtension(stemOrTitle: string, ext: string, fallback = 'stb-export'): string {
  const safeExt = ext.replace(/^\./, '').toLowerCase();
  const named = sanitizeFileName(stemOrTitle, fallback, 80);
  const withoutKnownExt = named.replace(/\.(md|markdown|txt|html?|json|csv|png|jpe?g|webp)$/i, '');
  const stem = slugify(withoutKnownExt, fallback);
  return `${stem}.${safeExt}`;
}

export function escapeHtml(input: string): string {
  return input
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

const NAMED_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  '#39': "'",
  nbsp: ' ',
};

/** Decodes common named + numeric HTML entities without a DOM parser (safe in workers/tests). */
export function unescapeHtml(input: string): string {
  return input.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos|nbsp);/gi, (whole, entity: string) => {
    const lower = entity.toLowerCase();
    if (lower.startsWith('#x')) {
      const code = Number.parseInt(lower.slice(2), 16);
      return validCodePoint(code) ? String.fromCodePoint(code) : whole;
    }
    if (lower.startsWith('#')) {
      const code = Number.parseInt(lower.slice(1), 10);
      return validCodePoint(code) ? String.fromCodePoint(code) : whole;
    }
    return NAMED_ENTITIES[lower] ?? whole;
  });
}

function validCodePoint(code: number): boolean {
  return Number.isInteger(code) && code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff);
}

export function utf8ToBytes(text: string): Uint8Array {
  return new TextEncoder().encode(text);
}

export function bytesToUtf8(bytes: Uint8Array, fatal = false): string {
  return new TextDecoder('utf-8', { fatal }).decode(bytes);
}

/** Chunked so >64 KiB payloads never hit Function.apply argument limits. */
export function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

export function base64ToBytes(input: string): Uint8Array {
  const compact = input.replace(/\s+/g, '');
  if (!compact) return new Uint8Array(0);
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(compact) || compact.length % 4 !== 0) {
    throw new Error('Invalid Base64: check characters and 4-character padding.');
  }
  const firstEq = compact.indexOf('=');
  if (firstEq >= 0 && firstEq < compact.length - (compact.endsWith('==') ? 2 : 1)) {
    throw new Error('Invalid Base64 padding.');
  }
  let binary: string;
  try {
    binary = atob(compact);
  } catch {
    throw new Error('Invalid Base64 payload.');
  }
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}

export function textToBase64(text: string): string {
  return bytesToBase64(utf8ToBytes(text));
}

export function base64ToText(input: string): string {
  try {
    return bytesToUtf8(base64ToBytes(input), true);
  } catch (error) {
    if (error instanceof TypeError) throw new Error('Decoded bytes are not valid UTF-8 text (it may be a binary file).', { cause: error });
    throw error;
  }
}

export function utf8ToHex(text: string): string {
  return [...utf8ToBytes(text)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

export function hexToUtf8(input: string): string {
  const compact = input.replace(/[\s:_-]+/g, '');
  if (!compact) return '';
  if (compact.length % 2 !== 0 || /[^0-9a-f]/i.test(compact)) {
    throw new Error('Hex input needs pairs of 0–9 / a–f digits.');
  }
  const bytes = new Uint8Array(compact.length / 2);
  for (let i = 0; i < bytes.length; i++) bytes[i] = Number.parseInt(compact.slice(i * 2, i * 2 + 2), 16);
  try {
    return bytesToUtf8(bytes, true);
  } catch {
    throw new Error('Those hex bytes are not valid UTF-8 text.');
  }
}

export async function sha256Hex(text: string): Promise<string> {
  const bytes = utf8ToBytes(text);
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const digest = await globalThis.crypto.subtle.digest('SHA-256', copy.buffer as ArrayBuffer);
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}
