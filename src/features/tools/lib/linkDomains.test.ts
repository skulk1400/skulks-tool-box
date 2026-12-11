import { describe, expect, it } from 'vitest';
import {
  canonicalizeMediaUrl,
  classifyMediaDomain,
  detectLinkKind,
  extractAllHttpUrls,
  extractFirstHttpUrl,
  filterByDomainTab,
  groupLinksByDomain,
  registrableDomain,
} from './linkDomains';

describe('Clipboard Catcher / Downloader domain grouping', () => {
  it('extracts links from noisy shared text and trims chat punctuation without breaking balanced parens', () => {
    const shared = 'Watch this https://vt.tiktok.com/ZS8abc123/ 🔥 and (https://youtu.be/dQw4w9WgXcQ?si=xyz&t=12). Also www.instagram.com/reel/C9abcDEF/!';
    expect(extractAllHttpUrls(shared)).toEqual([
      'https://vt.tiktok.com/ZS8abc123/',
      'https://youtu.be/dQw4w9WgXcQ?si=xyz&t=12',
      'https://www.instagram.com/reel/C9abcDEF/',
    ]);
    expect(extractFirstHttpUrl('wiki https://en.wikipedia.org/wiki/Rust_(programming_language).')).toBe(
      'https://en.wikipedia.org/wiki/Rust_(programming_language)',
    );
    expect(extractFirstHttpUrl('no links here, just notes.txt and file.mp4')).toBeNull();
    expect(extractFirstHttpUrl('bad https://user:pass@tiktok.com/@x/video/1')).toBeNull();
  });

  it('uses suffix-safe host matching so lookalike domains never inherit a trusted brand bucket', () => {
    expect(classifyMediaDomain('https://vm.tiktok.com/ZMabc/').group).toBe('tiktok');
    expect(classifyMediaDomain('https://tiktok.com.evil.example/@x/video/1').group).toBe('other');
    expect(classifyMediaDomain('https://nottiktok.com/x').baseDomain).toBe('nottiktok.com');
    expect(classifyMediaDomain('https://music.youtube.com/watch?v=abc').group).toBe('youtube');
    expect(classifyMediaDomain('https://youtu.be/abc').bucketKey).toBe('youtube');
    expect(classifyMediaDomain('https://l.instagram.com/?u=https://example.com').group).toBe('instagram');
    expect(classifyMediaDomain('https://cdn.example.co.ke/v.mp4').baseDomain).toBe('example.co.ke');
    expect(registrableDomain('192.168.1.20')).toBe('192.168.1.20');
    expect(registrableDomain('sub.domain.vercel.app')).toBe('domain.vercel.app');
  });

  it('groups All / TikTok / YouTube / Instagram and per-domain "other" buckets deterministically', () => {
    const urls = [
      'https://vt.tiktok.com/a/',
      'https://www.tiktok.com/@u/video/1',
      'https://youtu.be/1',
      'https://instagram.com/reel/x/',
      'https://media.example.com/a.mp4',
      'https://cdn.example.com/b.mp4',
      'https://files.other.org/c.mp3',
    ];
    const buckets = groupLinksByDomain(urls.map((url, id) => ({ id, url })), (x) => x.url);
    expect(buckets.map((b) => [b.key, b.count])).toEqual([
      ['tiktok', 2],
      ['youtube', 1],
      ['instagram', 1],
      ['domain:example.com', 2],
      ['domain:other.org', 1],
    ]);
    expect(filterByDomainTab(urls, 'tiktok', (x) => x)).toHaveLength(2);
    expect(filterByDomainTab(urls, 'all', (x) => x)).toHaveLength(7);
    expect(filterByDomainTab(urls, 'other', (x) => x)).toHaveLength(3);
  });

  it('distinguishes direct downloadable media from social watch pages that need an extractor', () => {
    expect(detectLinkKind('https://cdn.site.com/clip.MP4?sig=abc')).toMatchObject({ kind: 'video', direct: true, extractorRequired: false, extension: 'mp4' });
    expect(detectLinkKind('https://cdn.site.com/song.mp3')).toMatchObject({ kind: 'audio', direct: true, extractorRequired: false });
    expect(detectLinkKind('https://www.tiktok.com/@user/video/735000')).toMatchObject({ kind: 'page', direct: false, extractorRequired: true, group: 'tiktok' });
    expect(detectLinkKind('https://www.youtube.com/watch?v=abc')).toMatchObject({ kind: 'page', extractorRequired: true, group: 'youtube' });
    expect(detectLinkKind('https://example.com/article')).toMatchObject({ kind: 'page', extractorRequired: false, group: 'other' });
  });

  it('canonicalizes tracking params for dedupe while preserving video ids, timestamps and signed CDN params', () => {
    const a = canonicalizeMediaUrl('https://www.YouTube.com/watch?v=abc123&si=share99&utm_source=chat&t=42');
    const b = canonicalizeMediaUrl('https://m.youtube.com/watch?t=42&utm_medium=x&v=abc123');
    expect(a).not.toBeNull();
    expect(b).not.toBeNull();
    expect(a!.dedupeKey).toBe(b!.dedupeKey);
    expect(a!.normalizedUrl).toContain('t=42');
    expect(a!.normalizedUrl).toContain('v=abc123');
    expect(a!.normalizedUrl).not.toContain('si=');
    const cdn = canonicalizeMediaUrl('https://cdn.example.com/v.mp4?Expires=999&Signature=AbC&Key-Pair-Id=K1&utm_campaign=x');
    expect(cdn!.normalizedUrl).toContain('Signature=AbC');
    expect(cdn!.normalizedUrl).not.toContain('utm_campaign');
    expect(canonicalizeMediaUrl('https://tiktok.com\u200b/@x/video/1')).toBeNull();
  });
});
