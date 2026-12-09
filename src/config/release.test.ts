import { describe, expect, it } from 'vitest';
import {
  FALLBACK_RELEASE_MANIFEST,
  githubReleasesUrl,
  githubRepoUrl,
  isReleaseConfigured,
  normalizeReleaseManifest,
  resolveApkDownloadUrl,
} from './release';

const HASH = 'a'.repeat(64);

describe('GitHub Releases manifest resolution', () => {
  it('keeps placeholder repository unconfigured and never invents a download URL', () => {
    expect(isReleaseConfigured(FALLBACK_RELEASE_MANIFEST)).toBe(false);
    expect(resolveApkDownloadUrl(FALLBACK_RELEASE_MANIFEST)).toBeNull();
    expect(resolveApkDownloadUrl({ ...FALLBACK_RELEASE_MANIFEST, latest: { ...FALLBACK_RELEASE_MANIFEST.latest, downloadUrl: 'https://github.com/a/b/releases/latest/download/stb-release.apk' } })).toBeNull();
    expect(githubRepoUrl(FALLBACK_RELEASE_MANIFEST)).toBeNull();
    expect(githubReleasesUrl(FALLBACK_RELEASE_MANIFEST)).toBeNull();
  });

  it('builds a stable latest/download URL once owner is configured', () => {
    const manifest = normalizeReleaseManifest({
      appId: 'ke.skulks.toolbox',
      github: { owner: 'skulk-dev', repo: 'skulks-tool-box', configured: true },
      latest: { version: '0.1.0', versionCode: 2, assetName: 'stb-release.apk', sha256: HASH.toUpperCase() },
    });
    expect(isReleaseConfigured(manifest)).toBe(true);
    expect(resolveApkDownloadUrl(manifest)).toBe('https://github.com/skulk-dev/skulks-tool-box/releases/latest/download/stb-release.apk');
    expect(githubReleasesUrl(manifest)).toBe('https://github.com/skulk-dev/skulks-tool-box/releases');
    expect(manifest.latest.sha256).toBe(HASH);
  });

  it('only accepts HTTPS GitHub-hosted APK URLs and valid SHA-256 hashes', () => {
    const base = {
      github: { owner: 'skulk-dev', repo: 'skulks-tool-box', configured: true },
      latest: { assetName: 'stb-release.apk', downloadUrl: 'https://evil.example/stb-release.apk', sha256: 'not-a-hash' },
    };
    const normalized = normalizeReleaseManifest(base);
    expect(normalized.latest.downloadUrl).toBe('https://evil.example/stb-release.apk');
    // Explicit URL fails allowlist; resolver returns null instead of silently rewriting a tampered URL.
    expect(resolveApkDownloadUrl(normalized)).toBeNull();
    expect(normalized.latest.sha256).toBeNull();

    const http = normalizeReleaseManifest({ ...base, latest: { ...base.latest, downloadUrl: 'http://github.com/x/y.apk' } });
    expect(resolveApkDownloadUrl(http)).toBeNull();

    const goodUrl = 'https://github.com/skulk-dev/skulks-tool-box/releases/download/v0.1.0/stb-release.apk';
    const good = normalizeReleaseManifest({
      ...base,
      latest: { ...base.latest, downloadUrl: goodUrl, sha256: HASH },
    });
    expect(resolveApkDownloadUrl(good)).toBe(goodUrl);
  });

  it('falls back cleanly for malformed payloads', () => {
    const normalized = normalizeReleaseManifest(null);
    expect(normalized).toEqual(FALLBACK_RELEASE_MANIFEST);
    const partial = normalizeReleaseManifest({ latest: { notes: ['ok', 42, 'two'], sizeBytes: -5 } });
    expect(partial.latest.notes).toEqual(['ok', 'two']);
    expect(partial.latest.sizeBytes).toBeNull();
  });
});
