import { describe, expect, it } from 'vitest';
import { FALLBACK_RELEASE_MANIFEST } from '../../../config/release';
import {
  DEFAULT_UPDATE_STATE,
  UPDATE_CHECK_INTERVAL_MS,
  UPDATE_SNOOZE_MS,
  candidateFromGithubLatest,
  candidateFromManifest,
  compareVersionNames,
  evaluateUpdatePrompt,
  githubLatestApiUrl,
  markCheckResult,
  markPrompted,
  parseApkSha256Sidecar,
  preferCandidate,
  sanitizeUpdateCheckState,
  shouldCheckForUpdate,
  snoozeUpdate,
} from './updateCheck';

const COORDS = { owner: 'skulk1400', repo: 'skulks-tool-box' };
const SHA = 'd47de8de94e7d4ca4dbd40c90142e5afe9afd21296485234c17682f70953c83e';
const NOW = Date.UTC(2026, 11, 10, 12, 0, 0);

const liveFeed = {
  schemaVersion: 1,
  appId: 'ke.skulks.toolbox',
  productName: 'Skulks Tool Box',
  github: { ...COORDS, configured: true },
  latest: {
    version: '0.1.1',
    versionCode: 2,
    publishedAt: '2026-12-10T08:00:00.000Z',
    minAndroid: 'Android 8.0 (API 26)',
    assetName: 'stb-release.apk',
    downloadUrl: 'https://github.com/skulk1400/skulks-tool-box/releases/download/v0.1.1/stb-release.apk',
    sha256: SHA,
    sizeBytes: 2084356,
    notes: ['- Everyday tools', '- Zero new permissions'],
  },
};

const githubLatest = {
  tag_name: 'v0.1.1',
  name: 'Skulks Tool Box 0.1.1',
  draft: false,
  prerelease: false,
  published_at: '2026-12-10T08:00:05Z',
  html_url: 'https://github.com/skulk1400/skulks-tool-box/releases/tag/v0.1.1',
  body: '- Skulks Tool Box (STB) 0.1.1 (versionCode 2) for Android 8.0+ (API 26).\n- Tools bench.',
  assets: [
    {
      name: 'releases.json',
      browser_download_url: 'https://github.com/skulk1400/skulks-tool-box/releases/download/v0.1.1/releases.json',
    },
    {
      name: 'stb-release.apk',
      size: 2084356,
      digest: `sha256:${SHA}`,
      browser_download_url: 'https://github.com/skulk1400/skulks-tool-box/releases/download/v0.1.1/stb-release.apk',
    },
  ],
};

describe('update candidates from real STB feed & GitHub latest', () => {
  it('parses the live CI feed shape (version + versionCode) and fails closed on tampered URLs/appIds', () => {
    const c = candidateFromManifest(liveFeed);
    expect(c).toMatchObject({ versionName: '0.1.1', versionCode: 2, sha256: SHA, source: 'feed' });
    expect(c?.notes[0]).toBe('Everyday tools');
    expect(candidateFromManifest({ ...liveFeed, appId: 'com.evil.clone' })).toBeNull();
    expect(candidateFromManifest({
      ...liveFeed,
      latest: { ...liveFeed.latest, downloadUrl: 'https://evil.example/stb-release.apk' },
    })?.downloadUrl).toBeNull();
    expect(candidateFromManifest(FALLBACK_RELEASE_MANIFEST)).toBeNull();
  });

  it('parses GitHub latest, pins assets to owner/repo/tag, discovers releases.json asset, and rejects drafts/prereleases', () => {
    expect(githubLatestApiUrl(COORDS)).toBe('https://api.github.com/repos/skulk1400/skulks-tool-box/releases/latest');
    const c = candidateFromGithubLatest(githubLatest, COORDS);
    expect(c).toMatchObject({
      versionName: '0.1.1',
      versionCode: 2,
      sha256: SHA,
      sizeBytes: 2084356,
      feedAssetUrl: 'https://github.com/skulk1400/skulks-tool-box/releases/download/v0.1.1/releases.json',
    });
    expect(candidateFromGithubLatest({ ...githubLatest, prerelease: true }, COORDS)).toBeNull();
    const swapped = candidateFromGithubLatest({
      ...githubLatest,
      body: 'No code here',
      assets: [
        { name: 'releases.json', browser_download_url: 'https://github.com/attacker/other/releases/download/v0.1.1/releases.json' },
        { name: 'stb-release.apk', browser_download_url: 'https://github.com/skulk1400/skulks-tool-box/releases/download/v9.9.9/stb-release.apk' },
      ],
    }, COORDS);
    expect(swapped?.feedAssetUrl).toBeNull();
    expect(swapped?.downloadUrl).toBeNull();
    expect(swapped?.versionCode).toBeNull();
  });

  it('prefers higher versionCode and merges feed hash/notes with GitHub URLs on ties', () => {
    const feed = candidateFromManifest(liveFeed)!;
    const gh = candidateFromGithubLatest({ ...githubLatest, body: 'No code in body' }, COORDS)!;
    expect(gh.versionCode).toBeNull();
    const merged = preferCandidate(gh, feed)!;
    expect(merged.source).toBe('feed');
    expect(merged.feedAssetUrl).toBe(gh.feedAssetUrl);
    const newer = preferCandidate(feed, candidateFromManifest({
      ...liveFeed,
      latest: { ...liveFeed.latest, version: '0.2.0', versionCode: 3 },
    }));
    expect(newer?.versionCode).toBe(3);
    expect(parseApkSha256Sidecar(`${SHA}  stb-release.apk\n`)).toBe(SHA);
    expect(parseApkSha256Sidecar('not-a-hash  stb-release.apk')).toBeNull();
  });
});

describe('update cadence & persistent once-per-launch prompt state machine', () => {
  it('checks on first run, after 6h, after failures (30m), and immediately after an upgrade', () => {
    expect(shouldCheckForUpdate(DEFAULT_UPDATE_STATE, 2, NOW)).toBe(true);
    const ok = markCheckResult(DEFAULT_UPDATE_STATE, { status: 'ok', now: NOW, currentVersionCode: 2, candidate: candidateFromManifest(liveFeed) });
    expect(shouldCheckForUpdate(ok, 2, NOW + 1000)).toBe(false);
    expect(shouldCheckForUpdate(ok, 2, NOW + UPDATE_CHECK_INTERVAL_MS)).toBe(true);
    expect(shouldCheckForUpdate(ok, 3, NOW + 1000)).toBe(true);
    const offline = markCheckResult(ok, { status: 'offline', now: NOW, currentVersionCode: 2 });
    expect(shouldCheckForUpdate(offline, 2, NOW + 5 * 60_000)).toBe(false);
    expect(shouldCheckForUpdate(offline, 2, NOW + 31 * 60_000)).toBe(true);
  });

  it('prompts once per launch for newer versionCode, snoozes 24h only, clears snooze on newer code or after upgrade', () => {
    const candidate = candidateFromManifest(liveFeed)!; // code 2, installed code 1
    let state = markCheckResult(DEFAULT_UPDATE_STATE, { status: 'ok', now: NOW, currentVersionCode: 1, candidate });
    const first = evaluateUpdatePrompt({ candidate, currentVersionCode: 1, currentVersionName: '0.1.0', state, now: NOW, sessionId: 's1' });
    expect(first).toMatchObject({ available: true, shouldPrompt: true, reason: 'newer', verifiedCode: true });

    state = markPrompted(state, 's1');
    expect(evaluateUpdatePrompt({ candidate, currentVersionCode: 1, currentVersionName: '0.1.0', state, now: NOW + 1000, sessionId: 's1' }).reason).toBe('already-prompted');
    // Cold start later (not snoozed) -> persistent popup returns.
    expect(evaluateUpdatePrompt({ candidate, currentVersionCode: 1, currentVersionName: '0.1.0', state, now: NOW + 3600_000, sessionId: 's2' }).shouldPrompt).toBe(true);

    state = snoozeUpdate(state, candidate, NOW);
    expect(state.snoozedUntil - NOW).toBe(UPDATE_SNOOZE_MS);
    expect(evaluateUpdatePrompt({ candidate, currentVersionCode: 1, currentVersionName: '0.1.0', state, now: NOW + 3600_000, sessionId: 's3' }).reason).toBe('snoozed');
    expect(evaluateUpdatePrompt({ candidate, currentVersionCode: 1, currentVersionName: '0.1.0', state, now: NOW + UPDATE_SNOOZE_MS + 1, sessionId: 's3' }).shouldPrompt).toBe(true);

    const code3 = candidateFromManifest({ ...liveFeed, latest: { ...liveFeed.latest, version: '0.2.0', versionCode: 3 } })!;
    state = markCheckResult(state, { status: 'ok', now: NOW + 3600_000, currentVersionCode: 1, candidate: code3 });
    expect(state.snoozedUntil).toBe(0);
    state = markCheckResult(state, { status: 'ok', now: NOW + 7200_000, currentVersionCode: 2, candidate });
    expect(state.snoozedForCode).toBeNull();
    expect(evaluateUpdatePrompt({ candidate, currentVersionCode: 2, currentVersionName: '0.1.1', state, now: NOW + 7200_000, sessionId: 's4' }).reason).toBe('up-to-date');
  });

  it('flags semver-only comparisons as unverified and sanitizes hostile persisted state', () => {
    const unverified = candidateFromGithubLatest({ ...githubLatest, tag_name: 'v0.2.0', name: 'Skulks Tool Box 0.2.0', body: 'notes' }, COORDS)!;
    expect(unverified.versionCode).toBeNull();
    const evalResult = evaluateUpdatePrompt({ candidate: unverified, currentVersionCode: 2, currentVersionName: '0.1.1', state: DEFAULT_UPDATE_STATE, now: NOW, sessionId: 's1' });
    expect(evalResult).toMatchObject({ available: true, verifiedCode: false, reason: 'unverified-newer' });
    expect(compareVersionNames('0.2.0', '0.2.0-rc.1')).toBe(1);
    expect(compareVersionNames('v0.10.0', '0.9.9')).toBe(1);
    expect(sanitizeUpdateCheckState({ lastCheckedAt: 'nope', snoozedUntil: -5, lastStatus: 'weird', etagFeed: 'x'.repeat(500) })).toEqual(DEFAULT_UPDATE_STATE);
  });
});
