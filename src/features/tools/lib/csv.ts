export type CsvDelimiter = ',' | ';' | '\t' | '|';

export interface CsvTableResult {
  output: string;
  rows: number;
  columns: number;
  delimiter: CsvDelimiter;
  warnings: string[];
}

const MAX_TABLE_INPUT_CHARS = 4_000_000;
const MAX_CELLS = 250_000;

function assertSize(input: string): void {
  if (input.length > MAX_TABLE_INPUT_CHARS) throw new Error('Keep table input under 4 MB of text.');
}

export function formatJsonText(input: string, mode: 'pretty' | 'minify'): string {
  if (!input.trim()) throw new Error('Paste some JSON first.');
  assertSize(input);
  try {
    const value: unknown = JSON.parse(input);
    return mode === 'minify' ? JSON.stringify(value) : JSON.stringify(value, null, 2);
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Invalid JSON.';
    const pos = /position (\d+)/i.exec(message);
    if (pos) {
      const index = Math.min(input.length, Number(pos[1]));
      const before = input.slice(0, index);
      const line = before.split('\n').length;
      const col = index - before.lastIndexOf('\n');
      throw new Error(`Invalid JSON near line ${line}, column ${col}. ${message}`, { cause: error });
    }
    throw new Error(`Invalid JSON: ${message}`, { cause: error });
  }
}

function csvCell(value: string, delimiter: CsvDelimiter): string {
  if (value.includes('"') || value.includes(delimiter) || /[\r\n]/.test(value) || /^\s|\s$/.test(value)) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}

function scalarCell(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return JSON.stringify(value) ?? '';
}

export function jsonToCsv(input: string, delimiter: CsvDelimiter = ','): CsvTableResult {
  const formatted = formatJsonText(input, 'minify');
  const parsed: unknown = JSON.parse(formatted);
  const list = Array.isArray(parsed) ? parsed : parsed && typeof parsed === 'object' ? [parsed] : null;
  if (!list) throw new Error('JSON → CSV needs an object or an array of objects (or primitives).');
  if (!list.length) throw new Error('That array is empty — add at least one row.');
  if (list.length > 50_000) throw new Error('Limit is 50,000 rows per conversion.');

  const allPrimitive = list.every((row) => row === null || typeof row !== 'object' || Array.isArray(row));
  const headers: string[] = [];
  const seen = new Set<string>();
  if (allPrimitive) {
    headers.push('value');
  } else {
    for (const row of list) {
      if (row && typeof row === 'object' && !Array.isArray(row)) {
        for (const key of Object.keys(row)) {
          if (!seen.has(key)) {
            seen.add(key);
            headers.push(key);
          }
        }
      } else if (!seen.has('value')) {
        seen.add('value');
        headers.push('value');
      }
    }
  }
  if (!headers.length) headers.push('value');
  if (headers.length > 1_000) throw new Error('Limit is 1,000 columns per conversion.');

  const lines = [headers.map((h) => csvCell(h, delimiter)).join(delimiter)];
  for (const row of list) {
    const record = row && typeof row === 'object' && !Array.isArray(row) ? (row as Record<string, unknown>) : null;
    const cells = headers.map((key) => {
      if (allPrimitive) return csvCell(scalarCell(row), delimiter);
      if (!record) return key === 'value' ? csvCell(scalarCell(row), delimiter) : '';
      return csvCell(key in record ? scalarCell(record[key]) : '', delimiter);
    });
    lines.push(cells.join(delimiter));
  }
  return { output: lines.join('\r\n') + '\r\n', rows: list.length, columns: headers.length, delimiter, warnings: [] };
}

export function detectDelimiter(firstLogicalLine: string): CsvDelimiter {
  const candidates: CsvDelimiter[] = [',', ';', '\t', '|'];
  let best: CsvDelimiter = ',';
  let bestCount = 0;
  for (const candidate of candidates) {
    let count = 0;
    let quoted = false;
    for (let i = 0; i < firstLogicalLine.length; i++) {
      const ch = firstLogicalLine[i];
      if (ch === '"') {
        if (quoted && firstLogicalLine[i + 1] === '"') i++;
        else quoted = !quoted;
      } else if (!quoted && ch === candidate) count++;
    }
    if (count > bestCount) {
      best = candidate;
      bestCount = count;
    }
  }
  return best;
}

function inferScalar(raw: string, wasQuoted: boolean): unknown {
  if (wasQuoted) return raw;
  const trimmed = raw.trim();
  if (trimmed === '') return '';
  if (/^(true|false)$/i.test(trimmed)) return trimmed.toLowerCase() === 'true';
  if (/^null$/i.test(trimmed)) return null;
  // Keep IDs / phone-like / leading-zero strings lossless; only plain JSON numbers without leading zeros.
  if (/^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$/.test(trimmed)) {
    const n = Number(trimmed);
    if (Number.isFinite(n) && Math.abs(n) <= Number.MAX_SAFE_INTEGER) return n;
  }
  return raw;
}

function uniqueHeaders(raw: string[], warnings: string[]): string[] {
  const used = new Map<string, number>();
  let renamed = 0;
  const out = raw.map((header, index) => {
    const base = header.trim() || `column_${index + 1}`;
    const count = (used.get(base) ?? 0) + 1;
    used.set(base, count);
    if (count > 1) renamed++;
    return count === 1 ? base : `${base}_${count}`;
  });
  if (renamed > 0) warnings.push(`${renamed} blank or duplicate header${renamed === 1 ? ' was' : 's were'} given unique names.`);
  return out;
}

export function csvToJson(
  input: string,
  options: { delimiter?: 'auto' | CsvDelimiter; inferTypes?: boolean } = {},
): CsvTableResult {
  assertSize(input);
  const text = input.replace(/^\uFEFF/, '');
  if (!text.trim()) throw new Error('Paste a CSV header row and at least one data row.');

  // Find first complete (unquoted) record for delimiter sniffing.
  let quoted = false;
  let firstEnd = text.length;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '"') {
      if (quoted && text[i + 1] === '"') i++;
      else quoted = !quoted;
    } else if (!quoted && (ch === '\n' || ch === '\r')) {
      firstEnd = i;
      break;
    }
  }
  const delimiter: CsvDelimiter = !options.delimiter || options.delimiter === 'auto'
    ? detectDelimiter(text.slice(0, firstEnd))
    : options.delimiter;

  const records: Array<Array<{ value: string; quoted: boolean }>> = [];
  let row: Array<{ value: string; quoted: boolean }> = [];
  let field = '';
  let fieldQuoted = false;
  let inQuotes = false;
  let justClosedQuote = false;
  let atFieldStart = true;
  let cells = 0;
  const warnings: string[] = [];

  const pushField = () => {
    cells++;
    if (cells > MAX_CELLS) throw new Error('Limit is 250,000 CSV cells per conversion.');
    row.push({ value: field, quoted: fieldQuoted });
    field = '';
    fieldQuoted = false;
    atFieldStart = true;
    justClosedQuote = false;
  };
  const pushRow = () => {
    pushField();
    const isBlank = row.length === 1 && row[0].value === '' && !row[0].quoted;
    if (!isBlank) records.push(row);
    row = [];
  };

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
          justClosedQuote = true;
        }
      } else {
        field += ch;
      }
      continue;
    }
    if (justClosedQuote && ch !== delimiter && ch !== '\n' && ch !== '\r') {
      const line = text.slice(0, i).split('\n').length;
      throw new Error(`Unexpected character after closing quote on line ${line} — escape inner quotes as "".`);
    }
    if (ch === '"' && atFieldStart) {
      inQuotes = true;
      fieldQuoted = true;
      atFieldStart = false;
    } else if (ch === delimiter) {
      pushField();
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      pushRow();
    } else {
      field += ch;
      atFieldStart = false;
    }
  }
  if (inQuotes) throw new Error('Unclosed quoted CSV field — look for a missing closing ".');
  if (field.length > 0 || row.length > 0 || fieldQuoted || justClosedQuote) pushRow();
  if (records.length < 2) throw new Error('Need a header row plus at least one data row.');

  const headers = uniqueHeaders(records[0].map((cell) => cell.value), warnings);
  let ragged = 0;
  const objects = records.slice(1).map((cellsInRow) => {
    if (cellsInRow.length !== headers.length) ragged++;
    const obj: Record<string, unknown> = {};
    for (let c = 0; c < headers.length; c++) {
      const cell = cellsInRow[c];
      obj[headers[c]] = cell
        ? options.inferTypes
          ? inferScalar(cell.value, cell.quoted)
          : cell.value
        : '';
    }
    return obj;
  });
  if (ragged > 0) warnings.push(`${ragged} row${ragged === 1 ? ' had' : 's had'} a different column count; missing cells became "" and extras were ignored.`);

  return {
    output: JSON.stringify(objects, null, 2) + '\n',
    rows: objects.length,
    columns: headers.length,
    delimiter,
    warnings,
  };
}
