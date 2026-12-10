import { describe, expect, it } from 'vitest';
import type { ClipItem } from './clips';
import {
  MAX_TOTAL_CLIPS,
  MAX_UNPINNED_CLIPS,
  addClip,
  classifyClip,
  filterClips,
  markClipCopied,
  mergeClips,
  parseClipsImport,
  sanitizeClips,
  serializeClips,
} from './clips';

const T0 = 1_800_000_000_000;

describe('clip classification & inbox', () => {
  it('classifies links, JSON, code, emails, numbers and plain text', () => {
    expect(classifyClip('https://example.com/a?b=1')).toBe('link');
    expect(classifyClip('www.safaricom.co.ke')).toBe('link');
    expect(classifyClip('{"ok":true}')).toBe('json');
    expect(classifyClip('{not json}')).toBe('text');
    expect(classifyClip('const x = 1;')).toBe('code');
    expect(classifyClip('hello@example.co.ke')).toBe('email');
    expect(classifyClip('+254 712 345 678')).toBe('number');
    expect(classifyClip('Buy milk and coffee')).toBe('text');
  });

  it('deduplicates exact text by bumping recency instead of duplicating rows', () => {
    const first = addClip([], { text: '  hello\r\nworld  ', source: 'clipboard' }, T0);
    expect(first.added?.text).toBe('hello\nworld');
    const second = addClip(first.clips, { text: 'other', source: 'manual' }, T0 + 1000);
    const dup = addClip(second.clips, { text: 'hello\nworld', note: 'Keep', pinned: true }, T0 + 2000);
    expect(dup.added).toBeNull();
    expect(dup.mergedIntoId).toBe(first.added!.id);
    expect(dup.clips).toHaveLength(2);
    expect(dup.clips[0]).toMatchObject({ id: first.added!.id, pinned: true, note: 'Keep', updatedAt: T0 + 2000 });
  });

  it('caps unpinned history while preserving pinned clips and total bounds', () => {
    let clips = addClip([], { text: 'pinned forever', pinned: true }, T0).clips;
    for (let i = 0; i < MAX_UNPINNED_CLIPS + 15; i++) {
      clips = addClip(clips, { text: `clip-${i}` }, T0 + i + 1).clips;
    }
    expect(clips).toHaveLength(MAX_UNPINNED_CLIPS + 1);
    expect(clips[0].text).toBe('pinned forever');
    expect(clips.some((c) => c.text === 'clip-0')).toBe(false);
    expect(clips.some((c) => c.text === `clip-${MAX_UNPINNED_CLIPS + 14}`)).toBe(true);

    const sanitized = sanitizeClips(Array.from({ length: MAX_TOTAL_CLIPS + 20 }, (_, i) => ({ id: `i-${i}`, text: `t-${i}`, pinned: true })));
    expect(sanitized.length).toBeLessThanOrEqual(MAX_TOTAL_CLIPS);
  });

  it('filters by kind/pin/query, tracks copy count, and merges imports without duplicates', () => {
    let clips: ClipItem[] = [
      { id: 'a', text: 'https://example.com', note: 'Docs', kind: 'link' as const, source: 'manual' as const, pinned: true, createdAt: T0, updatedAt: T0, copies: 2 },
      { id: 'b', text: 'Buy coffee', note: '', kind: 'text' as const, source: 'manual' as const, pinned: false, createdAt: T0 + 1, updatedAt: T0 + 1, copies: 0 },
    ];
    expect(filterClips(clips, 'docs')).toHaveLength(1);
    expect(filterClips(clips, '', 'link')).toHaveLength(1);
    expect(filterClips(clips, '', 'pinned')[0].id).toBe('a');
    clips = markClipCopied(clips, 'a', T0 + 5);
    expect(clips.find((c) => c.id === 'a')?.copies).toBe(3);

    const json = serializeClips(clips, new Date(T0 + 10));
    const parsed = parseClipsImport(json);
    expect(parsed).toHaveLength(2);
    const merged = mergeClips(clips, [...parsed, { ...parsed[1], id: 'c', text: 'New import', pinned: true }]);
    expect(merged.added).toBe(1);
    expect(merged.skipped).toBe(2);
    expect(merged.clips).toHaveLength(3);
    expect(merged.clips[0].pinned).toBe(true);
    expect(merged.clips.find((c) => c.text === 'New import')?.pinned).toBe(true);

    expect(() => parseClipsImport('{"wrong":1}')).toThrow(/Clip Inbox/);
    expect(() => parseClipsImport('[{"text":""}]')).toThrow(/No non-empty/);
  });
});
