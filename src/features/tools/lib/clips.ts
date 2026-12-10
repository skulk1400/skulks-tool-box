export type ClipKind = 'link' | 'json' | 'code' | 'email' | 'number' | 'text';
export type ClipSource = 'manual' | 'clipboard' | 'android-share' | 'web-share' | 'import';

export interface ClipItem {
  id: string;
  text: string;
  note: string;
  kind: ClipKind;
  source: ClipSource;
  pinned: boolean;
  createdAt: number;
  updatedAt: number;
  copies: number;
}

function stripDisallowedControls(value: string): string {
  let out = '';
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code === 0x0a || code === 0x09 || (code >= 0x20 && code !== 0x7f)) out += value[i];
  }
  return out;
}

export const MAX_CLIP_CHARS = 20_000;
export const MAX_UNPINNED_CLIPS = 120;
export const MAX_TOTAL_CLIPS = 250;

export function classifyClip(text: string): ClipKind {
  const trimmed = text.trim();
  if (/^https?:\/\/\S+$/i.test(trimmed) || /^(?:www\.)?[a-z0-9-]+(?:\.[a-z0-9-]+)+(?:\/\S*)?$/i.test(trimmed)) return 'link';
  if (/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(trimmed)) return 'email';
  if (/^\+?[\d\s().-]{7,22}$/.test(trimmed) && (trimmed.match(/\d/g) ?? []).length >= 7) return 'number';
  if (/^[{[][\s\S]*[}\]]$/.test(trimmed) && trimmed.length <= MAX_CLIP_CHARS) {
    try {
      JSON.parse(trimmed);
      return 'json';
    } catch { /* not JSON */ }
  }
  if (
    /(?:^|\n)\s*(?:const |let |var |function |import |export |def |class |SELECT |<\/?[a-z][^>]*>|#[A-Za-z]|--|\{\s*["']?[a-zA-Z_$]+["']?\s*:)/i.test(trimmed)
    || /=>|;\s*$/m.test(trimmed)
  ) return 'code';
  return 'text';
}

export function normalizeClipText(text: string): string {
  return stripDisallowedControls(text.replace(/\r\n?/g, '\n')).trim();
}

export interface AddClipResult {
  clips: ClipItem[];
  added: ClipItem | null;
  mergedIntoId: string | null;
  evictedCount: number;
}

export function addClip(
  existing: ClipItem[],
  input: { text: string; note?: string; source?: ClipSource; pinned?: boolean },
  now: number,
): AddClipResult {
  const text = normalizeClipText(input.text);
  if (!text) return { clips: existing, added: null, mergedIntoId: null, evictedCount: 0 };
  const clipped = text.slice(0, MAX_CLIP_CHARS);
  const duplicate = existing.find((item) => item.text === clipped);
  if (duplicate) {
    const merged: ClipItem = {
      ...duplicate,
      updatedAt: now,
      pinned: duplicate.pinned || Boolean(input.pinned),
      note: input.note?.trim() ? input.note.trim().slice(0, 160) : duplicate.note,
      source: input.source ?? duplicate.source,
    };
    return {
      clips: sortClips([merged, ...existing.filter((item) => item.id !== duplicate.id)]),
      added: null,
      mergedIntoId: duplicate.id,
      evictedCount: 0,
    };
  }

  const item: ClipItem = {
    id: `cl-${now.toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
    text: clipped,
    note: (input.note ?? '').trim().slice(0, 160),
    kind: classifyClip(clipped),
    source: input.source ?? 'manual',
    pinned: Boolean(input.pinned),
    createdAt: now,
    updatedAt: now,
    copies: 0,
  };
  return { ...enforceClipLimits([item, ...existing]), added: item, mergedIntoId: null };
}

export function sortClips(clips: ClipItem[]): ClipItem[] {
  return [...clips].sort((a, b) => {
    if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
    return b.updatedAt - a.updatedAt;
  });
}

export function enforceClipLimits(clips: ClipItem[]): { clips: ClipItem[]; evictedCount: number } {
  const sorted = sortClips(clips);
  const pinned = sorted.filter((c) => c.pinned).slice(0, MAX_TOTAL_CLIPS - MAX_UNPINNED_CLIPS);
  const unpinned = sorted.filter((c) => !c.pinned).slice(0, MAX_UNPINNED_CLIPS);
  const kept = sortClips([...pinned, ...unpinned]);
  return { clips: kept, evictedCount: Math.max(0, sorted.length - kept.length) };
}

export function filterClips(clips: ClipItem[], query: string, kind: ClipKind | 'all' | 'pinned' = 'all'): ClipItem[] {
  const needle = query.trim().toLowerCase();
  return sortClips(clips).filter((clip) => {
    if (kind === 'pinned' && !clip.pinned) return false;
    if (kind !== 'all' && kind !== 'pinned' && clip.kind !== kind) return false;
    if (!needle) return true;
    return clip.text.toLowerCase().includes(needle) || clip.note.toLowerCase().includes(needle);
  });
}

export function markClipCopied(clips: ClipItem[], id: string, now: number): ClipItem[] {
  return sortClips(clips.map((clip) => (
    clip.id === id ? { ...clip, copies: clip.copies + 1, updatedAt: now } : clip
  )));
}

export function sanitizeClips(raw: unknown): ClipItem[] {
  if (!Array.isArray(raw)) return [];
  const out: ClipItem[] = [];
  const seenIds = new Set<string>();
  const seenTexts = new Set<string>();
  const sources: ClipSource[] = ['manual', 'clipboard', 'android-share', 'web-share', 'import'];
  for (const item of raw) {
    if (out.length >= MAX_TOTAL_CLIPS || !item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    if (typeof obj.text !== 'string') continue;
    const text = normalizeClipText(obj.text).slice(0, MAX_CLIP_CHARS);
    if (!text || seenTexts.has(text)) continue;
    const id = typeof obj.id === 'string' && obj.id && !seenIds.has(obj.id)
      ? obj.id.slice(0, 80)
      : `cl-${out.length}-${Math.random().toString(36).slice(2, 8)}`;
    seenIds.add(id);
    seenTexts.add(text);
    const created = Number.isFinite(Number(obj.createdAt)) ? Number(obj.createdAt) : Date.now();
    out.push({
      id,
      text,
      note: typeof obj.note === 'string' ? obj.note.trim().slice(0, 160) : '',
      kind: classifyClip(text),
      source: sources.includes(obj.source as ClipSource) ? (obj.source as ClipSource) : 'import',
      pinned: Boolean(obj.pinned),
      createdAt: created,
      updatedAt: Number.isFinite(Number(obj.updatedAt)) ? Number(obj.updatedAt) : created,
      copies: Math.max(0, Math.min(100_000, Math.floor(Number(obj.copies) || 0))),
    });
  }
  return enforceClipLimits(out).clips;
}

export interface ClipExportEnvelope {
  app: 'skulks-tool-box';
  kind: 'clip-inbox';
  version: 1;
  exportedAt: string;
  clips: ClipItem[];
}

export function serializeClips(clips: ClipItem[], now = new Date()): string {
  const envelope: ClipExportEnvelope = {
    app: 'skulks-tool-box',
    kind: 'clip-inbox',
    version: 1,
    exportedAt: now.toISOString(),
    clips: sortClips(clips),
  };
  return JSON.stringify(envelope, null, 2) + '\n';
}

export function parseClipsImport(json: string): ClipItem[] {
  if (json.length > 6_000_000) throw new Error('Clip inbox imports are limited to 6 MB.');
  let parsed: unknown;
  try { parsed = JSON.parse(json); } catch { throw new Error('That file is not valid JSON.'); }
  const list = Array.isArray(parsed)
    ? parsed
    : parsed && typeof parsed === 'object' && (parsed as Record<string, unknown>).kind === 'clip-inbox'
      ? (parsed as Record<string, unknown>).clips
      : null;
  if (!Array.isArray(list)) throw new Error('Expected an STB Clip Inbox export ({ kind: "clip-inbox", clips: [...] }) or an array of clips.');
  const clips = sanitizeClips(list);
  if (!clips.length) throw new Error('No non-empty clips were found in that file.');
  return clips;
}

export function mergeClips(existing: ClipItem[], incoming: ClipItem[]): { clips: ClipItem[]; added: number; skipped: number } {
  const byText = new Map(existing.map((c) => [c.text, c]));
  let added = 0;
  let skipped = 0;
  for (const clip of incoming) {
    const current = byText.get(clip.text);
    if (!current) {
      byText.set(clip.text, { ...clip, source: 'import' });
      added++;
    } else {
      skipped++;
      byText.set(clip.text, {
        ...current,
        pinned: current.pinned || clip.pinned,
        copies: Math.max(current.copies, clip.copies),
        note: current.note || clip.note,
      });
    }
  }
  return { ...enforceClipLimits([...byText.values()]), added, skipped };
}
