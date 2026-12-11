import { describe, expect, it } from 'vitest';
import { parseRepoSlug, resolveRepoCoords } from '../../../config/updateChannel';
import type { FetchJsonResult } from './updateCheck';
import { resolveLatestUpdate, sanitizeUpdateCandidate } from './updateService';

const SHA = 'a'.repeat(64);
const COORDS = { owner: 'skulk1400', repo: 'skulks-tool-box' };

function fakeFetch(routes: Record<string, FetchJsonResult>) {
  const calls: string[] = [];
  const fn = async (url: string): Promise<FetchJsonResult> => {
    calls.push(url);
    return routes[url] ?? { status: 'http-error', httpStatus: 404 };
  };
  return { fn, calls };
}

const ghLatest = {
  tag_name: 'v0.2.0',
  name: 'Skulks Tool Box 0.2.0',
  draft: false,
  prerelease: false,
  published_at: '2026-12-12T08:00:00Z',
  html_url: 'https://github.com/skulk1400/skulks-tool-box/releases/tag/v0.2.0',
  body: 'STB 0.2.0 (versionCode 3)\n- Bulk downloader',
  assets: [
    { name: 'releases.json', browser_download_url: 'https://github.com/skulk1400/skulks-tool-box/releases/download/v0.2.0/releases.json' },
    {
      name: 'stb-release.apk',
      size: 2500000,
      digest: `sha256:${SHA}`,
      browser_download_url: 'https://github.com/skulk1400/skulks-tool-box/releases/download/v0.2.0/stb-release.apk',
    },
  ],
};

const feedAsset = {
  schemaVersion: 1,
  appId: 'ke.skulks.toolbox',
  productName: 'Skulks Tool Box',
  github: { ...COORDS, configured: true },
  latest: {
    version: '0.2.0',
    versionCode: 3,
    publishedAt: '2026-12-12T08:00:00Z',
    minAndroid: 'Android 8.0 (API 26)',
    assetName: 'stb-release.apk',
    downloadUrl: 'https://github.com/skulk1400/skulks-tool-box/releases/download/v0.2.0/stb-release.apk',
    sha256: SHA,
    sizeBytes: 2500000,
    notes: ['- Bulk downloader', '- Code Generator'],
  },
};

describe('repo coordinate resolution (CI env vs bundled feed)', () => {
  it('parses owner/repo slugs strictly and prefers CI-injected coordinates for native APKs', () => {
    expect(parseRepoSlug('skulk1400/skulks-tool-box')).toEqual(COORDS);
    expect(parseRepoSlug('skulk1400/skulks-tool-box.git')).toEqual(COORDS);
    expect(parseRepoSlug('YOUR_GITHUB_USERNAME/skulks-tool-box')).toBeNull();
    expect(parseRepoSlug('https://evil.com/x')).toBeNull();
    expect(resolveRepoCoords(null, 'skulk1400/skulks-tool-box')).toEqual(COORDS);
    expect(resolveRepoCoords(null, '')).toBeNull();
  });
});

describe('resolveLatestUpdate orchestration', () => {
  it('native: uses GitHub latest + pinned releases.json asset (skips stale bundled /releases.json)', async () => {
    const { fn, calls } = fakeFetch({
      'https://api.github.com/repos/skulk1400/skulks-tool-box/releases/latest': { status: 'ok', json: { ...ghLatest, body: 'no versionCode here' }, etag: null },
      'https://github.com/skulk1400/skulks-tool-box/releases/download/v0.2.0/releases.json': { status: 'ok', json: feedAsset, etag: null },
    });
    const res = await resolveLatestUpdate({ isNative: true, coords: COORDS, fetchJson: fn });
    expect(res.status).toBe('ok');
    expect(res.candidate).toMatchObject({ versionName: '0.2.0', versionCode: 3, sha256: SHA, sizeBytes: 2500000 });
    expect(res.candidate?.notes).toContain('Bulk downloader');
    expect(calls.some((u) => u === '/releases.json')).toBe(false);
  });

  it('web: merges Vercel /releases.json with GitHub and skips redundant asset fetch when feed is current', async () => {
    const { fn, calls } = fakeFetch({
      '/releases.json': { status: 'ok', json: feedAsset, etag: null },
      'https://api.github.com/repos/skulk1400/skulks-tool-box/releases/latest': { status: 'ok', json: ghLatest, etag: null },
    });
    const res = await resolveLatestUpdate({ isNative: false, coords: COORDS, fetchJson: fn });
    expect(res.candidate?.versionCode).toBe(3);
    expect(calls.filter((u) => u.endsWith('/releases.json') && u.startsWith('https://github.com'))).toHaveLength(0);
  });

  it('rejects a feed asset whose tag does not match the GitHub release tag', async () => {
    const mismatched = { ...feedAsset, latest: { ...feedAsset.latest, version: '9.9.9', versionCode: 99 } };
    const { fn } = fakeFetch({
      'https://api.github.com/repos/skulk1400/skulks-tool-box/releases/latest': { status: 'ok', json: { ...ghLatest, body: 'no code' }, etag: null },
      'https://github.com/skulk1400/skulks-tool-box/releases/download/v0.2.0/releases.json': { status: 'ok', json: mismatched, etag: null },
    });
    const res = await resolveLatestUpdate({ isNative: true, coords: COORDS, fetchJson: fn });
    expect(res.candidate?.versionCode).not.toBe(99);
  });

  it('reports offline vs HTTP error honestly and never returns an up-to-date-looking candidate on total failure', async () => {
    const off = await resolveLatestUpdate({ isNative: true, coords: COORDS, fetchJson: fakeFetch({}).fn });
    expect(off.status).toBe('error');
    expect(off.candidate).toBeNull();
    const offline = await resolveLatestUpdate({
      isNative: true,
      coords: COORDS,
      fetchJson: async () => ({ status: 'offline' }) as FetchJsonResult,
    });
    expect(offline.status).toBe('offline');
    expect(offline.detail).toMatch(/does not mean you are up to date/);
  });

  it('sanitizes persisted candidates, dropping untrusted APK URLs and malformed hashes', () => {
    const good = sanitizeUpdateCandidate({ ...feedAsset.latest, versionName: '0.2.0', source: 'feed' });
    expect(good?.downloadUrl).toContain('github.com/skulk1400');
    const evil = sanitizeUpdateCandidate({
      versionName: '0.2.0',
      versionCode: 3,
      downloadUrl: 'https://evil.com/stb-release.apk',
      sha256: 'zzz',
      source: 'feed',
    });
    expect(evil?.downloadUrl).toBeNull();
    expect(evil?.sha256).toBeNull();
    expect(sanitizeUpdateCandidate('nope')).toBeNull();
  });
});
