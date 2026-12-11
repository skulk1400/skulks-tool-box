import { describe, expect, it } from 'vitest';
import {
  curlToFetch,
  jsonToTypeScript,
  jsonToZod,
  mockFromSampleJson,
  randomToken,
  scaffold,
  sqlCreateTableToTypes,
  toIdentifiers,
  tokenizeShellLike,
  uuidV4,
  uuidV7,
} from './codegen';

describe('Code Generator: identifiers & JSON -> TS / Zod', () => {
  it('derives safe camel/pascal/kebab/snake/constant identifiers, including reserved words & leading digits', () => {
    expect(toIdentifiers('userProfile-card')).toEqual({
      camel: 'userProfileCard', pascal: 'UserProfileCard', kebab: 'user-profile-card', snake: 'user_profile_card', constant: 'USER_PROFILE_CARD',
    });
    expect(toIdentifiers('class').camel).toBe('classValue');
    expect(toIdentifiers('123 report').kebab).toBe('stb-123-report');
  });

  it('infers nested interfaces, optional keys across array objects, nullable unions and integer Zod types', () => {
    const sample = JSON.stringify([
      { id: 1, 'display-name': 'A', score: 1.5, tags: ['x'], meta: { active: true }, deletedAt: null },
      { id: 2, 'display-name': 'B', tags: [], meta: { active: false, rank: 3 }, deletedAt: '2026-01-01', extra: 'yes' },
    ]);
    const ts = jsonToTypeScript(sample, 'user row');
    expect(ts.code).toContain('export type UserRow = UserRowItem[];');
    expect(ts.code).toContain('"display-name": string;');
    expect(ts.code).toContain('id: number;');
    expect(ts.code).toContain('deletedAt: string | null;');
    expect(ts.code).toContain('extra?: string;');
    expect(ts.code).toContain('rank?: number;');
    const zod = jsonToZod('{ "id": 1, "price": 2.5, "parent": null, "nested": { "ok": true } }', 'Product');
    expect(zod.code).toContain("import { z } from 'zod';");
    expect(zod.code).toContain('id: z.number().int(),');
    expect(zod.code).toContain('price: z.number(),');
    expect(zod.code).toContain('export type Product = z.infer<typeof ProductSchema>;');
    expect(() => jsonToTypeScript('{bad json')).toThrowError(/Invalid JSON/);
  });
});

describe('Code Generator: cURL -> fetch', () => {
  it('handles multiline cURL, --json, headers, method inference and redacts -u credentials by default', () => {
    const curl = `curl 'https://api.example.com/v1/users?limit=5' \\\n  -H 'Authorization: Bearer token-123' \\\n  --json '{"name":"Amina"}' -u admin:hunter2 -k`;
    const res = curlToFetch(curl);
    expect(res.method).toBe('POST');
    expect(res.redactedAuth).toBe(true);
    expect(res.code).toContain('await fetch("https://api.example.com/v1/users?limit=5"');
    expect(res.code).toContain('"Content-Type": "application/json"');
    expect(res.code).toContain('"Authorization": "Basic <REDACTED>"');
    expect(res.code).not.toContain('hunter2');
    expect(res.code).toContain('body: JSON.stringify({"name":"Amina"})');
    expect(res.warnings.join(' ')).toMatch(/insecure/);
  });

  it('supports -G query conversion, multipart form fields, URL credential stripping and shell tokenizer errors', () => {
    const get = curlToFetch('curl -G https://example.com/search -d q=stb -d page=2');
    expect(get.url).toBe('https://example.com/search?q=stb&page=2');
    expect(get.method).toBe('GET');
    expect(get.code).not.toContain('body:');
    const form = curlToFetch('curl https://example.com/upload -F file=@clip.mp4 -F kind=video');
    expect(form.code).toContain('new FormData()');
    expect(form.code).toContain('body: form');
    const creds = curlToFetch('curl https://user:pw@example.com/data');
    expect(creds.url).toBe('https://example.com/data');
    expect(() => tokenizeShellLike("curl 'https://unclosed")).toThrow(/Unclosed quote/);
    expect(() => curlToFetch('curl file:///etc/passwd')).toThrow(/http\(s\)/);
  });
});

describe('Code Generator: SQL, UUIDs, tokens, mocks & scaffolds', () => {
  it('converts CREATE TABLE into a TS interface and typed mock row with bigint warning', () => {
    const res = sqlCreateTableToTypes(`CREATE TABLE public."clip_items" (
      id BIGSERIAL PRIMARY KEY,
      title VARCHAR(120) NOT NULL,
      duration_seconds INTEGER DEFAULT 0,
      price NUMERIC(10,2) NOT NULL,
      is_pinned BOOLEAN NOT NULL DEFAULT FALSE,
      created_at TIMESTAMPTZ NOT NULL,
      meta JSONB,
      CONSTRAINT fk_clip FOREIGN KEY (id) REFERENCES other(id)
    );`);
    expect(res.interfaceName).toBe('ClipItems');
    expect(res.columns).toBe(7);
    expect(res.code).toContain('id: number;');
    expect(res.code).toContain('duration_seconds: number | null;');
    expect(res.code).toContain('meta: Record<string, unknown> | null;');
    expect(res.mockRow).toMatchObject({ title: 'text', is_pinned: true, meta: null });
    expect(res.warnings.join(' ')).toMatch(/2\^53/);
  });

  it('generates RFC 9562 UUID v4 and strictly monotonic UUID v7 within the same millisecond', () => {
    const v4 = uuidV4();
    expect(v4).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    const t = Date.UTC(2026, 11, 10);
    const list = Array.from({ length: 50 }, () => uuidV7(t));
    expect(new Set(list).size).toBe(50);
    expect([...list].sort()).toEqual(list);
    for (const id of list) expect(id[14]).toBe('7');
    expect(list[0]!.slice(0, 8)).toBe((BigInt(t) >> 16n).toString(16).padStart(8, '0'));
  });

  it('generates unbiased tokens in the requested alphabet and validates length', () => {
    expect(randomToken(48, 'hex')).toMatch(/^[0-9a-f]{48}$/);
    expect(randomToken(40, 'digits')).toMatch(/^\d{40}$/);
    expect(randomToken(64, 'base64url')).toMatch(/^[A-Za-z0-9_-]{64}$/);
    expect(() => randomToken(0)).toThrow(/1–512/);
  });

  it('creates deterministic seeded mock rows without producing invalid emails/dates/uuids', () => {
    const sample = JSON.stringify({ id: 10, email: 'a@b.co', joined: '2026-01-01', uuid: '123e4567-e89b-42d3-a456-426614174000', active: true, score: 1.5, role: 'admin' });
    const a = mockFromSampleJson(sample, 3, 7);
    const b = mockFromSampleJson(sample, 3, 7);
    expect(a.code).toBe(b.code);
    const rows = JSON.parse(a.code) as Array<Record<string, unknown>>;
    expect(rows.map((r) => r.id)).toEqual([10, 11, 12]);
    expect(rows.map((r) => r.email)).toEqual(['user1@example.com', 'user2@example.com', 'user3@example.com']);
    expect(rows[2]?.joined).toBe('2026-01-03');
    expect(rows[1]?.active).toBe(false);
    expect(rows.every((r) => r.role === 'admin')).toBe(true);
    expect(scaffold('react-component', 'code generator')).toContain('export function CodeGenerator(');
    expect(scaffold('html-page', 'Demo')).toContain('<!doctype html>');
  });
});
