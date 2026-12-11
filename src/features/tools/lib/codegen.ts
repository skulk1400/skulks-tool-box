/** Offline Dev & Data generator core for STB Code Generator (deterministic, no network, no eval). */

const RESERVED = new Set([
  'break', 'case', 'catch', 'class', 'const', 'continue', 'debugger', 'default', 'delete', 'do', 'else',
  'enum', 'export', 'extends', 'false', 'finally', 'for', 'function', 'if', 'import', 'in', 'instanceof',
  'new', 'null', 'return', 'super', 'switch', 'this', 'throw', 'true', 'try', 'typeof', 'var', 'void',
  'while', 'with', 'yield', 'let', 'static', 'await', 'implements', 'interface', 'package', 'private',
  'protected', 'public',
]);

export interface Identifiers { camel: string; pascal: string; kebab: string; snake: string; constant: string }

export function toIdentifiers(input: string): Identifiers {
  const words = input
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean)
    .map((w) => w.toLowerCase());
  const safe = words.length ? words : ['untitled'];
  if (/^\d/.test(safe[0] ?? '')) safe.unshift('stb');
  const pascalRaw = safe.map((w) => w[0]!.toUpperCase() + w.slice(1)).join('');
  const camelRaw = (safe[0] ?? 'stb') + safe.slice(1).map((w) => w[0]!.toUpperCase() + w.slice(1)).join('');
  return {
    camel: RESERVED.has(camelRaw) ? `${camelRaw}Value` : camelRaw,
    pascal: RESERVED.has(pascalRaw.toLowerCase()) && pascalRaw.toLowerCase() === pascalRaw ? `${pascalRaw}Model` : pascalRaw,
    kebab: safe.join('-'),
    snake: safe.join('_'),
    constant: safe.join('_').toUpperCase(),
  };
}

function validIdent(key: string): boolean {
  return /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(key) && !RESERVED.has(key);
}

function tsKey(key: string): string {
  return validIdent(key) ? key : JSON.stringify(key);
}

// ---------------------------------------------------------------------------
// JSON -> TypeScript interfaces / Zod schemas (shape-merging arrays of objects)
// ---------------------------------------------------------------------------

interface ObjShape { kind: 'object'; fields: Map<string, { shape: Shape; present: number }>; count: number }
interface ArrShape { kind: 'array'; element: Shape }
interface PrimUnion { kind: 'prims'; kinds: PrimKind[] }
type PrimKind = 'string' | 'number' | 'int' | 'boolean' | 'null' | 'unknown';
type Shape = PrimUnion | ObjShape | ArrShape;

function prim(...kinds: PrimKind[]): PrimUnion { return { kind: 'prims', kinds: [...new Set(kinds)] }; }
function isPrim(s: Shape): s is PrimUnion { return typeof s === 'object' && s.kind === 'prims'; }

function emptyObject(): ObjShape { return { kind: 'object', fields: new Map(), count: 0 }; }

function shapeOf(value: unknown, depth: number, budget: { nodes: number }): Shape {
  if (depth > 12 || budget.nodes > 600) return prim('unknown');
  budget.nodes++;
  if (value === null) return prim('null');
  if (typeof value === 'string') return prim('string');
  if (typeof value === 'boolean') return prim('boolean');
  if (typeof value === 'number') return prim(Number.isInteger(value) ? 'int' : 'number');
  if (Array.isArray(value)) {
    let element: Shape | null = null;
    for (const item of value.slice(0, 200)) {
      const next = shapeOf(item, depth + 1, budget);
      element = element === null ? next : mergeShapes(element, next);
    }
    return { kind: 'array', element: element ?? prim('unknown') };
  }
  if (typeof value === 'object') {
    const obj = emptyObject();
    obj.count = 1;
    for (const [key, val] of Object.entries(value as Record<string, unknown>).slice(0, 120)) {
      obj.fields.set(key, { shape: shapeOf(val, depth + 1, budget), present: 1 });
    }
    return obj;
  }
  return prim('unknown');
}

function isObj(s: Shape): s is ObjShape { return typeof s === 'object' && s.kind === 'object'; }
function isArr(s: Shape): s is ArrShape { return typeof s === 'object' && s.kind === 'array'; }

function mergeShapes(a: Shape, b: Shape): Shape {
  if (isObj(a) && isObj(b)) {
    const merged = emptyObject();
    merged.count = a.count + b.count;
    const keys = new Set([...a.fields.keys(), ...b.fields.keys()]);
    for (const key of keys) {
      const fa = a.fields.get(key);
      const fb = b.fields.get(key);
      if (fa && fb) merged.fields.set(key, { shape: mergeShapes(fa.shape, fb.shape), present: fa.present + fb.present });
      else if (fa) merged.fields.set(key, { shape: fa.shape, present: fa.present });
      else if (fb) merged.fields.set(key, { shape: fb.shape, present: fb.present });
    }
    return merged;
  }
  if (isArr(a) && isArr(b)) return { kind: 'array', element: mergeShapes(a.element, b.element) };
  if (isPrim(a) && isPrim(b)) {
    const kinds = [...new Set([...a.kinds, ...b.kinds])];
    return prim(...(kinds.includes('int') && kinds.includes('number') ? kinds.filter((k) => k !== 'int') : kinds));
  }
  return prim('unknown'); // object + primitive / array + scalar mismatches stay explicitly unknown
}

/** Keeps primitive unions (e.g. string | null) instead of collapsing them to unknown. */
type TypeNode =
  | { t: 'prim'; kinds: PrimKind[] }
  | { t: 'obj'; shape: ObjShape }
  | { t: 'arr'; element: TypeNode };

function toTypeNode(shape: Shape): TypeNode {
  if (isPrim(shape)) return { t: 'prim', kinds: shape.kinds };
  if (isArr(shape)) return { t: 'arr', element: toTypeNode(shape.element) };
  return { t: 'obj', shape };
}

function mergeTypeNodes(a: TypeNode | null, b: TypeNode): TypeNode {
  if (!a) return b;
  if (a.t === 'prim' && b.t === 'prim') {
    const kinds = [...new Set([...a.kinds, ...b.kinds])];
    if (kinds.includes('int') && kinds.includes('number')) {
      return { t: 'prim', kinds: kinds.filter((k) => k !== 'int') };
    }
    return { t: 'prim', kinds };
  }
  if (a.t === 'obj' && b.t === 'obj') return { t: 'obj', shape: mergeShapes(a.shape, b.shape) as ObjShape };
  if (a.t === 'arr' && b.t === 'arr') return { t: 'arr', element: mergeTypeNodes(a.element, b.element) };
  return { t: 'prim', kinds: ['unknown'] };
}

function nodeOf(value: unknown, depth: number, budget: { nodes: number }): TypeNode {
  if (depth > 12 || budget.nodes > 600) return { t: 'prim', kinds: ['unknown'] };
  budget.nodes++;
  if (Array.isArray(value)) {
    let element: TypeNode | null = null;
    for (const item of value.slice(0, 200)) element = mergeTypeNodes(element, nodeOf(item, depth + 1, budget));
    return { t: 'arr', element: element ?? { t: 'prim', kinds: ['unknown'] } };
  }
  return toTypeNode(shapeOf(value, depth, budget));
}

export interface CodegenResult { code: string; declarations: number; warnings: string[] }

export function jsonToTypeScript(input: string, rootName = 'Root'): CodegenResult {
  const { node, ids, warnings } = parseJsonRoot(input, rootName);
  const emitted = new Map<ObjShape, string>();
  const blocks: string[] = [];
  const usedNames = new Set<string>();

  const nameFor = (shape: ObjShape, hint: string): string => {
    const existing = emitted.get(shape);
    if (existing) return existing;
    const base = toIdentifiers(hint).pascal || 'Model';
    let name = base;
    let n = 2;
    while (usedNames.has(name)) name = `${base}${n++}`;
    usedNames.add(name);
    emitted.set(shape, name);
    const lines = [`export interface ${name} {`];
    for (const [key, field] of shape.fields) {
      const optional = field.present < shape.count;
      lines.push(`  ${tsKey(key)}${optional ? '?' : ''}: ${render(nodeOfShape(field.shape), key)};`);
    }
    lines.push('}');
    blocks.push(lines.join('\n'));
    return name;
  };

  const nodeOfShape = (shape: Shape): TypeNode => toTypeNode(shape);

  const renderPrim = (kinds: PrimKind[]): string => {
    const mapped = kinds.map((k) => (k === 'int' ? 'number' : k));
    const unique = [...new Set(mapped)];
    const order = ['string', 'number', 'boolean', 'unknown', 'null'];
    unique.sort((a, b) => order.indexOf(a) - order.indexOf(b));
    return unique.join(' | ') || 'unknown';
  };

  const render = (n: TypeNode, hint: string): string => {
    if (n.t === 'prim') return renderPrim(n.kinds);
    if (n.t === 'arr') {
      const inner = render(n.element, `${hint}Item`);
      return n.element.t === 'prim' && n.element.kinds.length > 1 ? `Array<${inner}>` : `${inner}[]`;
    }
    return nameFor(n.shape, hint);
  };

  const rootType = node.t === 'obj' ? nameFor(node.shape, ids.pascal) : render(node, ids.pascal);
  const header = rootType === ids.pascal ? '' : `export type ${ids.pascal} = ${rootType};\n\n`;
  if (blocks.length === 0 && node.t !== 'prim') warnings.push('Input had no fields to infer.');
  return {
    code: `${header}${blocks.reverse().join('\n\n')}\n`.trimStart(),
    declarations: blocks.length + (header ? 1 : 0),
    warnings,
  };
}

export function jsonToZod(input: string, rootName = 'Root'): CodegenResult {
  const { node, ids, warnings } = parseJsonRoot(input, rootName);
  const schemas: string[] = [];
  const emitted = new Map<ObjShape, string>();
  const usedNames = new Set<string>();

  const render = (n: TypeNode, hint: string): string => {
    if (n.t === 'arr') return `z.array(${render(n.element, `${hint}Item`)})`;
    if (n.t === 'prim') {
      if (n.kinds.length === 0) return 'z.unknown()';
      const [first, ...rest] = n.kinds;
      let expr = primZod(first ?? 'unknown');
      for (const k of rest) {
        if (k === 'null') expr = `${expr}.nullable()`;
        else if ((first === 'int' && k === 'number') || (first === 'number' && k === 'int')) expr = 'z.number()';
        else expr = `z.union([${n.kinds.map(primZod).join(', ')}])`;
      }
      return expr;
    }
    const existing = emitted.get(n.shape);
    if (existing) return existing;
    const base = `${toIdentifiers(hint).pascal}Schema`;
    let name = base;
    let i = 2;
    while (usedNames.has(name)) name = `${base}${i++}`;
    usedNames.add(name);
    emitted.set(n.shape, name);
    const fields = [...n.shape.fields.entries()].map(([key, field]) => {
      const inner = render(toTypeNode(field.shape), key);
      const optional = field.present < n.shape.count ? '.optional()' : '';
      return `  ${tsKey(key)}: ${inner}${optional},`;
    });
    schemas.push(`export const ${name} = z.object({\n${fields.join('\n')}\n});`);
    return name;
  };

  const rootExpr = node.t === 'obj' ? render(node, ids.pascal) : render(node, ids.pascal);
  const rootNameSchema = `${ids.pascal}Schema`;
  const needsAlias = rootExpr !== rootNameSchema;
  const body = [...schemas.reverse()];
  if (needsAlias) body.push(`export const ${rootNameSchema} = ${rootExpr};`);
  body.push(`export type ${ids.pascal} = z.infer<typeof ${rootNameSchema}>;`);
  return { code: `import { z } from 'zod';\n\n${body.join('\n\n')}\n`, declarations: body.length, warnings };
}

function primZod(k: PrimKind): string {
  switch (k) {
    case 'string': return 'z.string()';
    case 'int': return 'z.number().int()';
    case 'number': return 'z.number()';
    case 'boolean': return 'z.boolean()';
    case 'null': return 'z.null()';
    default: return 'z.unknown()';
  }
}

function parseJsonRoot(input: string, rootName: string): { node: TypeNode; ids: Identifiers; warnings: string[] } {
  if (input.trim().length > 2_000_000) throw new Error('Code Generator accepts up to 2 MB of JSON per run.');
  let value: unknown;
  try {
    value = JSON.parse(input);
  } catch (error) {
    throw new Error(`Invalid JSON: ${error instanceof Error ? error.message : 'parse error'}`, { cause: error });
  }
  const warnings: string[] = [];
  const budget = { nodes: 0 };
  const node = nodeOf(value, 0, budget);
  if (budget.nodes > 600) warnings.push('Deep/large structure truncated at 600 nodes or depth 12 (remaining fields use unknown).');
  return { node, ids: toIdentifiers(rootName), warnings };
}

// ---------------------------------------------------------------------------
// cURL -> fetch (parses flags only; never executes anything; redacts -u by default)
// ---------------------------------------------------------------------------

export interface CurlFetchResult { code: string; method: string; url: string; warnings: string[]; redactedAuth: boolean }

export function tokenizeShellLike(input: string): string[] {
  const normalized = input.replace(/\\\r?\n/g, ' ').replace(/\^\r?\n/g, ' ').trim();
  const tokens: string[] = [];
  let current = '';
  let quote: '"' | "'" | null = null;
  let hasToken = false;
  for (let i = 0; i < normalized.length; i++) {
    const ch = normalized[i]!;
    if (quote === "'") {
      if (ch === "'") quote = null;
      else current += ch;
      continue;
    }
    if (quote === '"') {
      if (ch === '"') { quote = null; continue; }
      if (ch === '\\' && i + 1 < normalized.length && /["\\$`]/.test(normalized[i + 1]!)) {
        current += normalized[++i]!;
        continue;
      }
      current += ch;
      continue;
    }
    if (ch === "'" || ch === '"') { quote = ch; hasToken = true; continue; }
    if (ch === '\\' && i + 1 < normalized.length) { current += normalized[++i]!; hasToken = true; continue; }
    if (/\s/.test(ch)) {
      if (hasToken || current) { tokens.push(current); current = ''; hasToken = false; }
      continue;
    }
    current += ch;
    hasToken = true;
  }
  if (quote) throw new Error('Unclosed quote in cURL command.');
  if (hasToken || current) tokens.push(current);
  return tokens;
}

export function curlToFetch(input: string, options: { includeAuth?: boolean } = {}): CurlFetchResult {
  const tokens = tokenizeShellLike(input);
  if (tokens[0]?.toLowerCase() === 'curl') tokens.shift();
  if (!tokens.length) throw new Error('Paste a cURL command starting with curl …');
  const warnings: string[] = [];
  const headers = new Map<string, string>();
  const formFields: Array<[string, string]> = [];
  let method = '';
  let url = '';
  let data: string | null = null;
  const dataChunks: string[] = [];
  let isJsonFlag = false;
  let asGet = false;
  let redactedAuth = false;
  let prelude = '';

  const needValue = (flag: string, i: number): string => {
    const v = tokens[i + 1];
    if (v === undefined) throw new Error(`cURL flag ${flag} is missing its value.`);
    return v;
  };

  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i]!;
    if (tok === '-X' || tok === '--request') { method = needValue(tok, i).toUpperCase(); i++; }
    else if (tok === '-H' || tok === '--header') {
      const raw = needValue(tok, i); i++;
      const colon = raw.indexOf(':');
      if (colon <= 0) { warnings.push(`Ignored malformed header "${raw.slice(0, 40)}".`); continue; }
      headers.set(raw.slice(0, colon).trim(), raw.slice(colon + 1).trim());
    } else if (['-d', '--data', '--data-raw', '--data-binary', '--data-ascii'].includes(tok)) {
      dataChunks.push(needValue(tok, i)); i++;
      if (!method) method = 'POST';
    } else if (tok === '--json') {
      data = needValue(tok, i); i++;
      if (!method) method = 'POST';
      isJsonFlag = true;
    } else if (tok === '-F' || tok === '--form') {
      const raw = needValue(tok, i); i++;
      const eq = raw.indexOf('=');
      if (eq > 0) formFields.push([raw.slice(0, eq), raw.slice(eq + 1)]);
      if (!method) method = 'POST';
    } else if (tok === '-u' || tok === '--user') {
      const cred = needValue(tok, i); i++;
      if (options.includeAuth) headers.set('Authorization', `Basic ${utf8ToB64(cred)}`);
      else { headers.set('Authorization', 'Basic <REDACTED>'); redactedAuth = true; }
      warnings.push(options.includeAuth
        ? 'Basic credentials were embedded into the generated code — rotate them if you share this snippet.'
        : 'cURL -u credentials were redacted as Basic <REDACTED>. Fill them from a secret store at runtime.');
    } else if (tok === '-A' || tok === '--user-agent') { headers.set('User-Agent', needValue(tok, i)); i++; warnings.push('Browsers restrict the User-Agent header; it is ignored in browser fetch.'); }
    else if (tok === '-e' || tok === '--referer') { headers.set('Referer', needValue(tok, i)); i++; }
    else if (tok === '--url') { url = needValue(tok, i); i++; }
    else if (tok === '-G' || tok === '--get') { asGet = true; }
    else if (tok === '-k' || tok === '--insecure') { warnings.push('cURL --insecure was NOT carried over: never disable TLS verification in generated code.'); }
    else if (tok === '--compressed') { warnings.push('Browsers handle Content-Encoding automatically; --compressed needs no option.'); }
    else if (tok === '-L' || tok === '--location' || tok === '-s' || tok === '--silent' || tok === '-S' || tok === '--show-error') { /* defaults match fetch */ }
    else if (tok === '-o' || tok === '--output' || tok === '--max-time' || tok === '--connect-timeout' || tok === '--retry') { i++; warnings.push(`cURL ${tok} has no direct browser fetch equivalent; handle it in app code.`); }
    else if (tok.startsWith('-')) { warnings.push(`Unsupported cURL flag ${tok} was ignored.`); }
    else if (!url) { url = tok; }
  }

  if (dataChunks.length) data = dataChunks.join('&');
  if (!url) throw new Error('No URL found in the cURL command.');
  const hasScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(url);
  if (hasScheme && !/^https?:\/\//i.test(url)) throw new Error('Only http(s) cURL commands are converted.');
  let parsed: URL;
  try { parsed = new URL(hasScheme ? url : `https://${url}`); } catch (error) {
    throw new Error('Could not parse the cURL URL.', { cause: error });
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') throw new Error('Only http(s) cURL commands are converted.');
  if (parsed.username || parsed.password) {
    parsed.username = ''; parsed.password = '';
    warnings.push('Credentials embedded in the URL were removed from the generated snippet.');
  }
  if (asGet && data) {
    for (const [k, v] of new URLSearchParams(data)) parsed.searchParams.append(k, v);
    data = null;
    method = 'GET';
  }
  if (!method) method = 'GET';

  let bodyExpr: string | null = null;
  if (formFields.length) {
    const lines = formFields.map(([k, v]) => `form.append(${JSON.stringify(k)}, ${v.startsWith('@') ? `fileInput.files[0] /* ${v.slice(1)} */` : JSON.stringify(v)});`);
    bodyExpr = 'form';
    headers.delete('Content-Type');
    prelude = `const form = new FormData();\n${lines.join('\n')}\n\n`;
    warnings.push('multipart/form-data boundary is set automatically; Content-Type header was left to fetch.');
  } else if (data !== null) {
    if (isJsonFlag) {
      headers.set('Content-Type', 'application/json');
      headers.set('Accept', 'application/json');
      try { bodyExpr = `JSON.stringify(${JSON.stringify(JSON.parse(data))})`; } catch { bodyExpr = JSON.stringify(data); }
    } else {
      bodyExpr = JSON.stringify(data);
      if (!headers.has('Content-Type') && /^[[{]/.test(data.trim())) {
        headers.set('Content-Type', 'application/json');
        try { bodyExpr = `JSON.stringify(${JSON.stringify(JSON.parse(data))})`; } catch { bodyExpr = JSON.stringify(data); }
      }
    }
  }

  const headerObj = Object.fromEntries(headers.entries());
  const init: Record<string, unknown> = { method };
  if (headers.size) init.headers = headerObj;
  if (bodyExpr !== null) init.body = bodyExpr === 'form' ? '__FORM__' : bodyExpr;
  const initLines = [`  method: ${JSON.stringify(method)},`];
  if (headers.size) initLines.push(`  headers: ${JSON.stringify(headerObj, null, 2).replace(/\n/g, '\n  ')},`);
  if (data !== null && bodyExpr !== null) initLines.push(`  body: ${bodyExpr},`);
  else if (bodyExpr === 'form') initLines.push('  body: form,');
  const code = `${typeof prelude === 'string' ? prelude : ''}const response = await fetch(${JSON.stringify(parsed.toString())}, {\n${initLines.join('\n')}\n});\n\nif (!response.ok) {\n  throw new Error(\`Request failed: \${response.status} \${response.statusText}\`);\n}\nconst data = await response.json(); // use .text() / .blob() for non-JSON responses\n`;
  return { code, method, url: parsed.toString(), warnings: [...new Set(warnings)], redactedAuth };
}

function utf8ToB64(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin);
}

// ---------------------------------------------------------------------------
// SQL CREATE TABLE -> TypeScript + typed mock row
// ---------------------------------------------------------------------------

export interface SqlGenResult { interfaceName: string; tableName: string; code: string; mockRow: Record<string, unknown>; columns: number; warnings: string[] }

function splitTopLevel(input: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let quote: string | null = null;
  let start = 0;
  for (let i = 0; i < input.length; i++) {
    const ch = input[i]!;
    if (quote) {
      if (ch === quote) {
        if (input[i + 1] === quote) { i++; continue; }
        quote = null;
      }
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') { quote = ch; continue; }
    if (ch === '(') depth++;
    else if (ch === ')') depth--;
    else if (ch === ',' && depth === 0) { parts.push(input.slice(start, i).trim()); start = i + 1; }
  }
  const tail = input.slice(start).trim();
  if (tail) parts.push(tail);
  return parts;
}

export function sqlCreateTableToTypes(sql: string, interfaceName?: string): SqlGenResult {
  const warnings: string[] = [];
  const match = /CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?((?:"[^"]+"|`[^`]+`|\[[^\]]+\]|[A-Za-z0-9_$]+)(?:\s*\.\s*(?:"[^"]+"|`[^`]+`|\[[^\]]+\]|[A-Za-z0-9_$]+))*)\s*\(([\s\S]+)\)\s*;?\s*$/i.exec(sql.trim());
  if (!match) throw new Error('Expected a single CREATE TABLE name (column type, …); statement.');
  const rawPart = match[1]!.split('.').pop()?.trim() ?? match[1]!;
  const tableName = rawPart.replace(/^["'`[]|["'`\]]$/g, '');
  const name = toIdentifiers(interfaceName?.trim() || tableName).pascal;
  const lines = [`export interface ${name} {`];
  const mockRow: Record<string, unknown> = {};
  let columns = 0;
  const usedKeys = new Set<string>();

  for (const part of splitTopLevel(match[2]!)) {
    if (/^(?:CONSTRAINT\b|PRIMARY\s+KEY\b|FOREIGN\s+KEY\b|UNIQUE\s*\(|CHECK\s*\(|KEY\s*\(|INDEX\s*\()/i.test(part)) continue;
    const colMatch = /^\s*("([^"]+)"|`([^`]+)`|\[([^\]]+)\]|([A-Za-z_][A-Za-z0-9_]*))\s+(DOUBLE\s+PRECISION|CHARACTER\s+VARYING|BIT\s+VARYING|TIMESTAMP(?:\s+(?:WITH|WITHOUT)\s+TIME\s+ZONE)?|TIME(?:\s+(?:WITH|WITHOUT)\s+TIME\s+ZONE)?|[A-Za-z]+)(?:\s+UNSIGNED)?\s*(?:\([^)]*\))?([\s\S]*)$/i.exec(part);
    if (!colMatch) { warnings.push(`Skipped unrecognized column definition: ${part.slice(0, 60)}`); continue; }
    const colName = colMatch[2] ?? colMatch[3] ?? colMatch[4] ?? colMatch[5] ?? 'column';
    const sqlType = (colMatch[6] ?? '').toUpperCase().replace(/\s+/g, ' ');
    const rest = (colMatch[7] ?? '').toUpperCase();
    const required = /NOT\s+NULL/.test(rest) || /PRIMARY\s+KEY/.test(rest);
    let ts = 'unknown';
    let mock: unknown = null;
    if (/^(?:BIGINT|INT8|BIGSERIAL|SERIAL8)/.test(sqlType)) {
      ts = 'number'; mock = 1;
      warnings.push(`"${colName}" is ${sqlType}: values above 2^53-1 need bigint/string at runtime.`);
    } else if (/^(?:INT|INTEGER|SMALLINT|TINYINT|MEDIUMINT|SERIAL)/.test(sqlType)) { ts = 'number'; mock = 1; }
    else if (/^(?:DECIMAL|NUMERIC|REAL|FLOAT|DOUBLE|MONEY)/.test(sqlType)) { ts = 'number'; mock = 9.99; }
    else if (/^(?:BOOL)/.test(sqlType)) { ts = 'boolean'; mock = true; }
    else if (/^(?:TIMESTAMP|DATETIME|DATE|TIME)/.test(sqlType)) { ts = 'string'; mock = sqlType.startsWith('DATE') && !sqlType.startsWith('DATETIME') ? '2026-01-01' : '2026-01-01T00:00:00.000Z'; }
    else if (/^(?:JSON)/.test(sqlType)) { ts = 'Record<string, unknown>'; mock = {}; }
    else if (/^(?:UUID)/.test(sqlType)) { ts = 'string'; mock = '00000000-0000-4000-8000-000000000001'; }
    else if (/^(?:BLOB|BYTEA|BINARY|VARBINARY)/.test(sqlType)) { ts = 'Uint8Array'; mock = null; }
    else if (/^(?:CHAR|VARCHAR|TEXT|NCHAR|NVARCHAR|NTEXT|CLOB|ENUM|SET|STRING)/.test(sqlType)) { ts = 'string'; mock = colName.toLowerCase().includes('email') ? 'user@example.com' : 'text'; }
    else warnings.push(`"${colName}" uses unmapped SQL type "${sqlType}" → unknown.`);

    let key = colName;
    let suffix = 2;
    while (usedKeys.has(key)) key = `${colName}_${suffix++}`;
    usedKeys.add(key);
    lines.push(`  ${tsKey(key)}: ${ts}${required ? '' : ' | null'};`);
    mockRow[key] = required ? mock : null;
    columns++;
  }
  if (!columns) throw new Error('No column definitions found inside CREATE TABLE.');
  lines.push('}');
  return { interfaceName: name, tableName, code: `${lines.join('\n')}\n`, mockRow, columns, warnings };
}

// ---------------------------------------------------------------------------
// UUID v4 / UUID v7 (RFC 9562, monotonic per ms) & unbiased random tokens
// ---------------------------------------------------------------------------

function randomBytes(length: number): Uint8Array {
  const out = new Uint8Array(length);
  crypto.getRandomValues(out);
  return out;
}

function bytesToUuid(bytes: Uint8Array): string {
  const hex = [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

export function uuidV4(): string {
  const bytes = randomBytes(16);
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x40;
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
  return bytesToUuid(bytes);
}

let lastV7Ms = 0;
let v7Seq = 0n; // 74-bit rand_a (12) + rand_b (62)

export function uuidV7(nowMs = Date.now()): string {
  const clamped = Math.max(0, Math.min(0xffffffffffff, Math.floor(nowMs)));
  let ms = Math.max(clamped, lastV7Ms);
  if (ms === lastV7Ms) {
    v7Seq = (v7Seq + 1n) & ((1n << 74n) - 1n);
    if (v7Seq === 0n) ms += 1; // extremely unlikely overflow: advance logical clock
  } else {
    const rnd = randomBytes(10);
    let acc = 0n;
    for (const b of rnd) acc = (acc << 8n) | BigInt(b);
    v7Seq = acc & ((1n << 74n) - 1n);
  }
  lastV7Ms = ms;
  const bytes = new Uint8Array(16);
  let time = BigInt(ms);
  for (let i = 5; i >= 0; i--) { bytes[i] = Number(time & 0xffn); time >>= 8n; }
  const randA = Number((v7Seq >> 62n) & 0xfffn);
  bytes[6] = 0x70 | ((randA >> 8) & 0x0f);
  bytes[7] = randA & 0xff;
  let randB = v7Seq & ((1n << 62n) - 1n);
  for (let i = 15; i >= 9; i--) { bytes[i] = Number(randB & 0xffn); randB >>= 8n; }
  bytes[8] = 0x80 | Number((v7Seq >> 56n) & 0x3fn);
  return bytesToUuid(bytes);
}

export type TokenCharset = 'hex' | 'base64url' | 'alphanumeric' | 'digits';

export function randomToken(length = 32, charset: TokenCharset = 'base64url'): string {
  if (!Number.isInteger(length) || length < 1 || length > 512) throw new Error('Token length must be 1–512 characters.');
  const alphabets: Record<TokenCharset, string> = {
    hex: '0123456789abcdef',
    base64url: 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_',
    alphanumeric: 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789',
    digits: '0123456789',
  };
  const alphabet = alphabets[charset];
  const limit = Math.floor(256 / alphabet.length) * alphabet.length; // rejection sampling: no modulo bias
  let out = '';
  while (out.length < length) {
    for (const byte of randomBytes(Math.min(64, (length - out.length) * 2))) {
      if (byte >= limit) continue;
      out += alphabet[byte % alphabet.length];
      if (out.length === length) break;
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Seeded mock JSON from a sample object & minimal scaffolds
// ---------------------------------------------------------------------------

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function mockFromSampleJson(input: string, count = 5, seed = 42): { code: string; rows: number; warnings: string[] } {
  if (!Number.isInteger(count) || count < 1 || count > 200) throw new Error('Mock row count must be 1–200.');
  let sample: unknown;
  try { sample = JSON.parse(input); } catch (error) {
    throw new Error(`Invalid sample JSON: ${error instanceof Error ? error.message : 'parse error'}`, { cause: error });
  }
  if (!sample || typeof sample !== 'object' || Array.isArray(sample)) throw new Error('Provide a single JSON object as the sample row.');
  const rand = mulberry32(seed);
  const warnings: string[] = ['Strings outside id/name/email/url patterns are copied unchanged; adjust domain rules as needed.'];

  const vary = (value: unknown, key: string, index: number): unknown => {
    const n = index + 1;
    if (typeof value === 'number') {
      const isId = /(?:^|_)(?:id|count|qty|quantity|age|stock)$/i.test(key);
      if (isId && Number.isInteger(value)) return Math.max(0, Math.floor(value)) + index;
      const delta = Number.isInteger(value) ? index : Math.round(rand() * 1000) / 100;
      return value >= 0 ? Math.max(0, Number((value + delta).toFixed(4))) : Number((value - delta).toFixed(4));
    }
    if (typeof value === 'boolean') return index % 2 === 0 ? value : !value;
    if (typeof value === 'string') {
      if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value) || /email/i.test(key)) return `user${n}@example.com`;
      if (/^\d{4}-\d{2}-\d{2}/.test(value)) {
        const base = Date.parse(value);
        if (Number.isFinite(base)) return value.includes('T') ? new Date(base + index * 86_400_000).toISOString() : new Date(base + index * 86_400_000).toISOString().slice(0, 10);
      }
      if (/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value) || /uuid/i.test(key)) {
        return `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
      }
      if (/^(?:id|.*_id|slug|code)$/i.test(key)) return `${value.replace(/\d+$/, '')}${n}`;
      if (/^(?:name|title|label|username|first_?name|last_?name)$/i.test(key)) return `${value} ${n}`;
      return value;
    }
    if (Array.isArray(value)) return value.map((v, i) => vary(v, `${key}_${i}`, index));
    if (value && typeof value === 'object') {
      return Object.fromEntries(Object.entries(value as Record<string, unknown>).map(([k, v]) => [k, vary(v, k, index)]));
    }
    return value;
  };

  const rows = Array.from({ length: count }, (_, i) => vary(sample, '', i));
  return { code: `${JSON.stringify(rows, null, 2)}\n`, rows: count, warnings };
}

export type ScaffoldKind = 'react-component' | 'html-page' | 'foundry-tool-card';

export function scaffold(kind: ScaffoldKind, rawName: string): string {
  const ids = toIdentifiers(rawName);
  if (kind === 'react-component') {
    return `interface ${ids.pascal}Props {\n  title?: string;\n}\n\nexport function ${ids.pascal}({ title = '${ids.pascal}' }: ${ids.pascal}Props) {\n  return (\n    <section className="tool-card" aria-label={title}>\n      <h2>{title}</h2>\n    </section>\n  );\n}\n`;
  }
  if (kind === 'foundry-tool-card') {
    return `import { ToolHeader } from '../components/ToolBits';\n\n// 1) Add '${ids.kebab}' to ToolId + TOOL_CATALOG in features/tools/catalog.ts\n// 2) Register the lazy route in src/main.tsx\nexport function ${ids.pascal}Page() {\n  return (\n    <div className="page view-stack">\n      <ToolHeader id="convert" />\n      <section className="tool-card">\n        <h2>${ids.pascal}</h2>\n        {/* primary input -> action -> result (runs fully offline) */}\n      </section>\n    </div>\n  );\n}\n`;
  }
  return `<!doctype html>\n<html lang="en">\n<head>\n  <meta charset="utf-8">\n  <meta name="viewport" content="width=device-width, initial-scale=1">\n  <title>${ids.pascal}</title>\n  <style>\n    :root { color-scheme: dark; font-family: system-ui, sans-serif; }\n    body { margin: 0; min-height: 100dvh; display: grid; place-items: center; background: #0d1013; color: #e8edf2; }\n  </style>\n</head>\n<body>\n  <main>\n    <h1>${ids.pascal}</h1>\n  </main>\n</body>\n</html>\n`;
}
