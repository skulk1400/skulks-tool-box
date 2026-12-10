import { describe, expect, it } from 'vitest';
import {
  createDocument,
  deriveDocumentTitle,
  filterDocuments,
  importTextDocument,
  sanitizeDocuments,
} from './documents';
import {
  EMPTY_TOOL_USAGE,
  mostOpenedIds,
  rankIds,
  recentlyOpenedIds,
  recordToolOpen,
  sanitizeToolUsage,
  toggleToolFavorite,
} from './usage';
import { extensionForImageFormat, mimeForImageFormat } from './image';

const IDS = ['music', 'phone', 'documents', 'convert', 'link-scanner', 'focus', 'clips'] as const;
const T0 = 1_800_000_000_000;

describe('tool usage, favorites & search ranking', () => {
  it('records opens, ranks most-used outside favorites, and keeps recency deterministic', () => {
    let state = EMPTY_TOOL_USAGE;
    state = recordToolOpen(state, 'convert', T0, IDS);
    state = recordToolOpen(state, 'convert', T0 + 10, IDS);
    state = recordToolOpen(state, 'music', T0 + 20, IDS);
    state = recordToolOpen(state, 'link-scanner', T0 + 30, IDS);
    state = toggleToolFavorite(state, 'convert', IDS);
    expect(state.favorites).toEqual(['convert']);
    expect(state.entries.convert.opens).toBe(2);
    expect(mostOpenedIds(state, IDS, 3)).toEqual(['link-scanner', 'music']);
    expect(recentlyOpenedIds(state, IDS, 2)).toEqual(['link-scanner', 'music']);
    expect(toggleToolFavorite(state, 'convert', IDS).favorites).toEqual([]);
    expect(recordToolOpen(state, 'unknown', T0, IDS)).toBe(state);
  });

  it('sanitizes unknown IDs, duplicates and corrupted counters', () => {
    const clean = sanitizeToolUsage({
      favorites: ['music', 'music', 'bogus', 'clips'],
      entries: {
        music: { opens: '4.9', lastOpenedAt: T0 },
        convert: { opens: -5, lastOpenedAt: 'bad' },
        evil: { opens: 99 },
      },
    }, IDS);
    expect(clean.favorites).toEqual(['music', 'clips']);
    expect(clean.entries.music).toEqual({ opens: 4, lastOpenedAt: T0 });
    expect(clean.entries.convert).toBeUndefined();
    expect(clean.entries.evil).toBeUndefined();
  });

  it('ranks exact names, prefixes and keywords above summary matches', () => {
    const meta = {
      'link-scanner': { name: 'Link Scanner', summary: 'Check links before opening', keywords: ['phishing', 'url', 'punycode'] },
      convert: { name: 'Quick Convert', summary: 'Convert text, CSV, JSON and images', keywords: ['base64', 'csv', 'timestamp'] },
      music: { name: 'Music', summary: 'Local audio with EQ and crossfade', keywords: ['player', 'equalizer', 'audio'] },
    };
    expect(rankIds(['music', 'link-scanner', 'convert'], 'link', meta)[0]).toBe('link-scanner');
    expect(rankIds(['music', 'link-scanner', 'convert'], 'csv', meta)).toEqual(['convert']);
    expect(rankIds(['music', 'link-scanner', 'convert'], 'convert json', meta)).toEqual(['convert']);
    expect(rankIds(['music', 'link-scanner', 'convert'], '', meta)).toEqual(['music', 'link-scanner', 'convert']);
  });
});

describe('documents & image format helpers', () => {
  it('derives titles from headings or first text line and sanitizes stored docs', () => {
    expect(deriveDocumentTitle('\n\n## **Trip checklist**\n- Pass')).toBe('Trip checklist');
    expect(deriveDocumentTitle('   ')).toBe('Untitled note');
    const doc = createDocument({ body: '# Shopping\n- Coffee', format: 'markdown' }, T0);
    expect(doc.title).toBe('Shopping');
    expect(filterDocuments([doc], 'coffee')).toHaveLength(1);
    const importedMd = importTextDocument('notes_final-v2.md', '# Real Heading\nBody', T0 + 1);
    expect(importedMd.format).toBe('markdown');
    expect(importedMd.title).toBe('Real Heading');
    const importedTxt = importTextDocument('hello-world.txt', 'Hi', T0 + 2);
    expect(importedTxt).toMatchObject({ title: 'hello world', format: 'plain' });

    const clean = sanitizeDocuments([doc, { id: doc.id }, { body: 'second', updatedAt: T0 + 9 }]);
    expect(clean).toHaveLength(2);
    expect(clean[0].body).toBe('second');
  });

  it('maps image formats to MIME types and honest file extensions', () => {
    expect(mimeForImageFormat('jpeg')).toBe('image/jpeg');
    expect(extensionForImageFormat('jpeg')).toBe('jpg');
    expect(extensionForImageFormat('webp')).toBe('webp');
    expect(extensionForImageFormat('png')).toBe('png');
  });
});
