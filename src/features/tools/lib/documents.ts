export type DocumentFormat = 'markdown' | 'plain';

export interface StbDocument {
  id: string;
  title: string;
  body: string;
  format: DocumentFormat;
  pinned: boolean;
  createdAt: number;
  updatedAt: number;
}

export const MAX_DOCUMENTS = 100;
export const MAX_DOCUMENT_CHARS = 300_000;

export function deriveDocumentTitle(body: string, fallback = 'Untitled note'): string {
  const lines = body.replace(/\r\n?/g, '\n').split('\n');
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const heading = /^#{1,6}\s+(.+?)\s*#*$/.exec(trimmed);
    const raw = (heading?.[1] ?? trimmed)
      .replace(/[*_`~#[\]>]/g, '')
      .replace(/\s+/g, ' ')
      .trim();
    if (raw) return raw.slice(0, 80);
  }
  return fallback;
}

export function createDocument(
  input: { title?: string; body?: string; format?: DocumentFormat },
  now: number,
): StbDocument {
  const body = (input.body ?? '').replace(/\r\n?/g, '\n').slice(0, MAX_DOCUMENT_CHARS);
  return {
    id: `doc-${now.toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
    title: (input.title ?? '').trim().slice(0, 80) || deriveDocumentTitle(body),
    body,
    format: input.format === 'plain' ? 'plain' : 'markdown',
    pinned: false,
    createdAt: now,
    updatedAt: now,
  };
}

export function sortDocuments(docs: StbDocument[]): StbDocument[] {
  return [...docs].sort((a, b) => {
    if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
    return b.updatedAt - a.updatedAt;
  });
}

export function sanitizeDocuments(raw: unknown): StbDocument[] {
  if (!Array.isArray(raw)) return [];
  const out: StbDocument[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (out.length >= MAX_DOCUMENTS || !item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    if (typeof obj.body !== 'string' && typeof obj.title !== 'string') continue;
    const id = typeof obj.id === 'string' && obj.id && !seen.has(obj.id)
      ? obj.id.slice(0, 80)
      : `doc-${out.length}-${Math.random().toString(36).slice(2, 8)}`;
    seen.add(id);
    const body = typeof obj.body === 'string' ? obj.body.replace(/\r\n?/g, '\n').slice(0, MAX_DOCUMENT_CHARS) : '';
    const created = Number.isFinite(Number(obj.createdAt)) ? Number(obj.createdAt) : Date.now();
    out.push({
      id,
      title: (typeof obj.title === 'string' && obj.title.trim() ? obj.title.trim() : deriveDocumentTitle(body)).slice(0, 80),
      body,
      format: obj.format === 'plain' ? 'plain' : 'markdown',
      pinned: Boolean(obj.pinned),
      createdAt: created,
      updatedAt: Number.isFinite(Number(obj.updatedAt)) ? Number(obj.updatedAt) : created,
    });
  }
  return sortDocuments(out);
}

export function importTextDocument(fileName: string, content: string, now: number): StbDocument {
  const ext = /\.(md|markdown|mdown|mkd)$/i.test(fileName) ? 'markdown' : 'plain';
  const stem = fileName.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim();
  const doc = createDocument({ title: stem || undefined, body: content, format: ext }, now);
  if (ext === 'markdown' && content.trim()) {
    const derived = deriveDocumentTitle(content, '');
    if (derived && /^#{1,6}\s/.test(content.trimStart())) return { ...doc, title: derived };
  }
  return doc;
}

export function filterDocuments(docs: StbDocument[], query: string): StbDocument[] {
  const q = query.trim().toLowerCase();
  return sortDocuments(docs).filter((doc) => !q || doc.title.toLowerCase().includes(q) || doc.body.toLowerCase().includes(q));
}
