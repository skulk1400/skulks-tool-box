export type CaseStyle = 'upper' | 'lower' | 'title' | 'camel' | 'snake' | 'kebab' | 'slug';

function wordsOf(input: string): string[] {
  return input
    .replace(/([a-z\d])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .split(/[^A-Za-z0-9\u00C0-\u024F]+/)
    .map((word) => word.trim())
    .filter(Boolean);
}

export function transformCase(input: string, style: Exclude<CaseStyle, 'slug'>): string {
  if (style === 'upper') return input.toUpperCase();
  if (style === 'lower') return input.toLowerCase();
  const words = wordsOf(input);
  if (style === 'title') {
    return input.toLowerCase().replace(/[a-z\u00c0-\u024f][a-z\u00c0-\u024f'’]*/gi, (word) => word[0].toUpperCase() + word.slice(1));
  }
  const lower = words.map((word) => word.toLowerCase());
  if (style === 'snake') return lower.join('_');
  if (style === 'kebab') return lower.join('-');
  return lower
    .map((word, index) => (index === 0 ? word : word[0].toUpperCase() + word.slice(1)))
    .join('');
}

export interface LineCleanupResult {
  output: string;
  before: number;
  after: number;
  removed: number;
}

export function cleanLines(
  input: string,
  options: { trim?: boolean; dropBlank?: boolean; dedupe?: boolean; ignoreCase?: boolean; sort?: 'none' | 'az' | 'numeric' } = {},
): LineCleanupResult {
  const rawLines = input.replace(/\r\n?/g, '\n').split('\n');
  const before = rawLines.filter((line) => line.trim() !== '').length;
  const seen = new Set<string>();
  let lines = rawLines.map((line) => (options.trim ? line.trim() : line));
  if (options.dropBlank) lines = lines.filter((line) => line.trim() !== '');
  if (options.dedupe) {
    lines = lines.filter((line) => {
      const key = options.ignoreCase ? line.toLowerCase() : line;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }
  if (options.sort === 'az') lines = [...lines].sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }));
  if (options.sort === 'numeric') lines = [...lines].sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' }));
  return { output: lines.join('\n'), before, after: lines.length, removed: Math.max(0, before - lines.length) };
}

export type ByteUnit = 'B' | 'KiB' | 'MiB' | 'GiB' | 'TiB' | 'KB' | 'MB' | 'GB' | 'TB';

export const BYTE_UNITS: Record<ByteUnit, number> = {
  B: 1,
  KiB: 1024,
  MiB: 1024 ** 2,
  GiB: 1024 ** 3,
  TiB: 1024 ** 4,
  KB: 1_000,
  MB: 1_000_000,
  GB: 1_000_000_000,
  TB: 1_000_000_000_000,
};

export function convertBytes(value: number, from: ByteUnit): Record<ByteUnit, number> {
  if (!Number.isFinite(value) || value < 0) throw new Error('Enter a non-negative finite number.');
  const bytes = value * BYTE_UNITS[from];
  if (!Number.isFinite(bytes) || bytes > Number.MAX_SAFE_INTEGER * 1024) throw new Error('That value is too large to convert precisely.');
  return (Object.keys(BYTE_UNITS) as ByteUnit[]).reduce((acc, unit) => {
    acc[unit] = bytes / BYTE_UNITS[unit];
    return acc;
  }, {} as Record<ByteUnit, number>);
}

export function formatPrecise(value: number): string {
  if (value === 0) return '0';
  const abs = Math.abs(value);
  if (abs >= 1_000_000_000 || abs < 0.0001) return value.toExponential(4).replace(/\.?0+e/, 'e');
  return Number(value.toPrecision(8)).toLocaleString('en-US', { maximumFractionDigits: 8 });
}

export type NumberBase = 2 | 8 | 10 | 16;

export function convertBase(input: string, from: NumberBase): Record<'bin' | 'oct' | 'dec' | 'hex', string> {
  const cleaned = input.trim().replace(/[\s_]+/g, '');
  if (!cleaned) throw new Error('Enter a whole number first.');
  const negative = cleaned.startsWith('-');
  const unsigned = (negative ? cleaned.slice(1) : cleaned).replace(/^0[bBoOxX]/, '');
  const pattern = from === 2 ? /^[01]+$/ : from === 8 ? /^[0-7]+$/ : from === 10 ? /^\d+$/ : /^[0-9a-f]+$/i;
  if (!pattern.test(unsigned)) throw new Error(`Those digits are not valid base-${from}.`);
  if (unsigned.length > 96) throw new Error('Keep integers under 96 digits.');
  const prefix = from === 16 ? '0x' : from === 8 ? '0o' : from === 2 ? '0b' : '';
  const magnitude = BigInt(prefix + unsigned);
  const value = negative ? -magnitude : magnitude;
  if (value > (1n << 256n) || value < -(1n << 256n)) throw new Error('Keep integers within ±2^256.');
  return { bin: value.toString(2), oct: value.toString(8), dec: value.toString(10), hex: value.toString(16) };
}

export interface TimestampResult {
  epochMs: number;
  isoUtc: string;
  unixSeconds: number;
  unixMilliseconds: number;
  relative: string;
  local: string;
  timeZone: string;
}

export function parseTimestamp(
  input: string,
  options: { unit?: 'auto' | 's' | 'ms'; now?: number; timeZone?: string } = {},
): TimestampResult {
  const raw = input.trim();
  if (!raw) throw new Error('Enter Unix seconds, milliseconds, or an ISO date.');
  const now = options.now ?? Date.now();
  let epochMs: number;
  if (/^-?\d+(?:\.\d+)?$/.test(raw)) {
    const numeric = Number(raw);
    if (!Number.isFinite(numeric)) throw new Error('Invalid numeric timestamp.');
    const unit = options.unit && options.unit !== 'auto'
      ? options.unit
      : Math.abs(numeric) >= 1e11
        ? 'ms'
        : 's';
    epochMs = Math.round(unit === 's' ? numeric * 1000 : numeric);
  } else {
    // Date-only strings are UTC per spec; date-times without zone are local browser time — state that in UI.
    const parsed = Date.parse(raw);
    if (Number.isNaN(parsed)) throw new Error('Could not parse that date. Try ISO like 2026-12-10T06:00:00+03:00 or Unix seconds.');
    epochMs = parsed;
  }
  if (Math.abs(epochMs) > 8.64e15) throw new Error('Timestamp is outside JavaScript’s supported date range.');
  const date = new Date(epochMs);
  const timeZone = options.timeZone || Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  const local = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    year: 'numeric',
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
    timeZoneName: 'short',
  }).format(date);
  return {
    epochMs,
    isoUtc: date.toISOString(),
    unixSeconds: Math.floor(epochMs / 1000),
    unixMilliseconds: epochMs,
    relative: formatRelativeFrom(epochMs - now),
    local,
    timeZone,
  };
}

function formatRelativeFrom(deltaMs: number): string {
  const past = deltaMs < 0;
  const abs = Math.abs(deltaMs);
  const steps: Array<[number, Intl.RelativeTimeFormatUnit]> = [
    [86_400_000 * 365, 'year'],
    [86_400_000 * 30, 'month'],
    [86_400_000, 'day'],
    [3_600_000, 'hour'],
    [60_000, 'minute'],
    [1_000, 'second'],
  ];
  const rtf = new Intl.RelativeTimeFormat('en', { numeric: 'auto' });
  for (const [unitMs, unit] of steps) {
    if (abs >= unitMs || unit === 'second') {
      const amount = Math.round(abs / unitMs) * (past ? -1 : 1);
      return rtf.format(amount, unit);
    }
  }
  return 'now';
}

export function fitWithin(width: number, height: number, maxWidth: number, maxHeight: number): { width: number; height: number; scale: number } {
  if (!(width > 0 && height > 0)) return { width: 1, height: 1, scale: 1 };
  const capW = maxWidth > 0 ? maxWidth : Number.POSITIVE_INFINITY;
  const capH = maxHeight > 0 ? maxHeight : Number.POSITIVE_INFINITY;
  const scale = Math.min(1, capW / width, capH / height);
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
    scale,
  };
}

export function rotatedDimensions(width: number, height: number, deg: 0 | 90 | 180 | 270): { width: number; height: number } {
  return deg === 90 || deg === 270 ? { width: height, height: width } : { width, height };
}
