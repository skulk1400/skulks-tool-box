import { describe, expect, it } from 'vitest';
import { DEFAULT_DSP } from '../constants';
import type { DspSettings, MusicTrack, Playlist } from '../types';
import { backupFileName, createMusicBackup, isValidBandCount, parseMusicBackup, restoreMusicBackup } from './backup';

const t1: MusicTrack = {
  id: 'android-media:11', source: 'android-media', title: 'Foundry Pulse', artist: 'STB', album: 'Bench',
  durationMs: 26_000, uri: 'content://media/external/audio/media/11', dateAdded: 10,
};
const t2: MusicTrack = {
  id: 'new-device-id', source: 'android-document', title: 'Café Rain', artist: 'Amani', album: 'Jioni',
  durationMs: 200_000, uri: 'content://com.android.providers.media.documents/document/audio%3A99', dateAdded: 20,
};
const t3: MusicTrack = {
  id: 'web-new', source: 'web-file', title: 'Amber Circuit', artist: 'STB', album: 'Bench',
  durationMs: 26_100, uri: 'idb://web-new', dateAdded: 30,
};

const playlist: Playlist = {
  id: 'pl-1', name: 'Night Drive', trackIds: [t1.id, 'old-doc-id', 'old-web-id'], createdAt: 100, updatedAt: 100,
};

const dsp: DspSettings = { ...DEFAULT_DSP, presetId: 'bass', bands: [6, 5, 3, 1, 0, 0, -1, 0, 1, 2], crossfadeSeconds: 8 };

function makeBackupJson(): string {
  const backup = createMusicBackup({
    tracks: [
      t1,
      { ...t2, id: 'old-doc-id' },
      { ...t3, id: 'old-web-id', uri: 'idb://old-web-id' },
    ],
    playlists: [playlist],
    favoriteIds: new Set(['old-doc-id', 'missing-id']),
    dsp,
  });
  return JSON.stringify(backup);
}

describe('STB Music backup v1', () => {
  it('round-trips and resolves by ID, then non-idb URI, then title/artist/duration key', () => {
    const backup = parseMusicBackup(makeBackupJson());
    const restored = restoreMusicBackup(backup, [t1, t2, t3], [], new Set());
    expect(restored.matchedReferences).toBe(4); // 3 playlist refs + 1 live favorite ref (dangling IDs are omitted on export)
    expect(restored.missingReferences).toBe(0);
    expect(restored.playlists).toHaveLength(1);
    expect(restored.playlists[0].trackIds).toEqual([t1.id, t2.id, t3.id]);
    expect([...restored.favoriteIds]).toEqual([t2.id]);
    expect(restored.dsp.crossfadeSeconds).toBe(8);
    expect(restored.dsp.presetId).toBe('bass');
  });

  it('bridges VBR duration bucket edges (±3s) when ID and URI both change across devices', () => {
    const backup = parseMusicBackup(JSON.stringify(createMusicBackup({
      tracks: [{ ...t1, id: 'old-phone:7', uri: 'content://media/7', title: 'Café  Pulse', artist: 'AMANI', durationMs: 180_400 }],
      playlists: [{ ...playlist, trackIds: ['old-phone:7'] }],
      favoriteIds: new Set(['old-phone:7']),
      dsp: DEFAULT_DSP,
    })));
    const onNewPhone = { ...t1, id: 'new-phone:42', uri: 'content://media/42', title: 'Cafe Pulse', artist: 'Amani', durationMs: 181_100 };
    const restored = restoreMusicBackup(backup, [onNewPhone], [], new Set());
    expect(restored.matchedReferences).toBe(2);
    expect(restored.missingReferences).toBe(0);
    expect(restored.playlists[0].trackIds).toEqual(['new-phone:42']);
    expect([...restored.favoriteIds]).toEqual(['new-phone:42']);
  });

  it('never matches browser-local idb:// URIs across browsers; reports them missing if signature differs', () => {
    const backup = parseMusicBackup(makeBackupJson());
    const different = { ...t3, title: 'Completely Different' };
    const restored = restoreMusicBackup(backup, [different], [], new Set());
    expect(restored.missingReferences).toBeGreaterThan(0);
    expect(restored.playlists[0].trackIds).not.toContain(different.id);
  });

  it('is idempotent when restoring the same playlist onto an existing library', () => {
    const backup = parseMusicBackup(makeBackupJson());
    const first = restoreMusicBackup(backup, [t1, t2, t3], [], new Set([t1.id]));
    const second = restoreMusicBackup(backup, [t1, t2, t3], first.playlists, first.favoriteIds);
    expect(second.playlists).toHaveLength(1);
    expect(second.favoriteIds.size).toBe(first.favoriteIds.size);
  });

  it('rejects invalid JSON, wrong product/version and oversized payloads', () => {
    expect(() => parseMusicBackup('{')).toThrow(/valid JSON/);
    expect(() => parseMusicBackup(JSON.stringify({ schemaVersion: 2, product: 'skulks-tool-box' }))).toThrow(/Unsupported/);
    expect(() => parseMusicBackup(JSON.stringify({ schemaVersion: 1, product: 'other-app' }))).toThrow(/Unsupported/);
    expect(() => parseMusicBackup(' '.repeat(12 * 1024 * 1024 + 1))).toThrow(/too large/);
  });

  it('sanitizes untrusted playlist names, refs and DSP values', () => {
    const parsed = parseMusicBackup(JSON.stringify({
      schemaVersion: 1,
      product: 'skulks-tool-box',
      playlists: [{ name: `  ${'x'.repeat(120)}  `, tracks: [null, { title: 'OK', uri: 'content://x', durationMs: -50 }, { bad: true }] }],
      favoriteTracks: 'nope',
      dsp: { ...DEFAULT_DSP, crossfadeSeconds: 500, bands: [1] },
    }));
    expect(parsed.playlists[0].name).toHaveLength(80);
    expect(parsed.playlists[0].tracks).toEqual([{ id: '', uri: 'content://x', title: 'OK', artist: 'Unknown artist', durationMs: 0 }]);
    expect(parsed.dsp.crossfadeSeconds).toBe(12);
    expect(isValidBandCount(parsed.dsp.bands)).toBe(true);
    expect(isValidBandCount([1, 2])).toBe(false);
  });

  it('names backups by UTC date', () => {
    expect(backupFileName(new Date('2026-12-08T21:30:00Z'))).toBe('stb-music-backup-2026-12-08.json');
  });
});
