import { EQ_FREQUENCIES } from '../constants';
import type { DspSettings, MusicBackup, MusicTrack, Playlist } from '../types';
import { sanitizeDsp } from './eq';
import { clamp } from './format';
import { trackCreditKey, trackMatchKey } from './library';

type TrackRef = MusicBackup['favoriteTracks'][number];

function refFrom(track: MusicTrack): TrackRef {
  return {
    id: track.id,
    uri: track.uri,
    title: track.title,
    artist: track.artist,
    durationMs: Math.round(track.durationMs || 0),
  };
}

export function createMusicBackup(args: {
  tracks: readonly MusicTrack[];
  playlists: readonly Playlist[];
  favoriteIds: ReadonlySet<string>;
  dsp: DspSettings;
}): MusicBackup {
  const byId = new Map(args.tracks.map((track) => [track.id, track]));
  const resolveRefs = (ids: readonly string[]) => ids.map((id) => byId.get(id)).filter((track): track is MusicTrack => Boolean(track)).map(refFrom);
  return {
    schemaVersion: 1,
    product: 'skulks-tool-box',
    exportedAt: new Date().toISOString(),
    playlists: args.playlists.map((playlist) => ({
      id: playlist.id,
      name: playlist.name,
      description: playlist.description,
      createdAt: playlist.createdAt,
      updatedAt: playlist.updatedAt,
      tracks: resolveRefs(playlist.trackIds),
    })),
    favoriteTracks: resolveRefs([...args.favoriteIds]),
    dsp: sanitizeDsp(args.dsp),
  };
}

function sanitizeRef(raw: unknown): TrackRef | null {
  if (!raw || typeof raw !== 'object') return null;
  const item = raw as Partial<TrackRef>;
  if (typeof item.title !== 'string' || typeof item.uri !== 'string') return null;
  return {
    id: typeof item.id === 'string' ? item.id.slice(0, 300) : '',
    uri: item.uri.slice(0, 2000),
    title: item.title.trim().slice(0, 300) || 'Unknown title',
    artist: typeof item.artist === 'string' && item.artist.trim() ? item.artist.trim().slice(0, 300) : 'Unknown artist',
    durationMs: typeof item.durationMs === 'number' && Number.isFinite(item.durationMs) ? clamp(Math.round(item.durationMs), 0, 24 * 3600_000) : 0,
  };
}

export function parseMusicBackup(json: string): MusicBackup {
  if (json.length > 12 * 1024 * 1024) throw new Error('That backup is too large to be an STB Music metadata backup.');
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    throw new Error('This file is not valid JSON.');
  }
  if (!raw || typeof raw !== 'object') throw new Error('This is not an STB Music backup.');
  const candidate = raw as Partial<MusicBackup>;
  if (candidate.schemaVersion !== 1 || candidate.product !== 'skulks-tool-box') {
    throw new Error('Unsupported backup format. Expected STB Music schema v1.');
  }
  const playlists = (Array.isArray(candidate.playlists) ? candidate.playlists : []).slice(0, 500).flatMap((item, index): MusicBackup['playlists'] => {
    if (!item || typeof item.name !== 'string') return [];
    const now = Date.now();
    return [{
      id: typeof item.id === 'string' && item.id ? item.id.slice(0, 120) : `restored-${index}`,
      name: item.name.trim().slice(0, 80) || `Playlist ${index + 1}`,
      description: typeof item.description === 'string' ? item.description.trim().slice(0, 240) : undefined,
      createdAt: typeof item.createdAt === 'number' && Number.isFinite(item.createdAt) ? item.createdAt : now,
      updatedAt: now,
      tracks: (Array.isArray(item.tracks) ? item.tracks : []).slice(0, 20_000).map(sanitizeRef).filter((ref): ref is TrackRef => Boolean(ref)),
    }];
  });
  const favoriteTracks = (Array.isArray(candidate.favoriteTracks) ? candidate.favoriteTracks : [])
    .slice(0, 50_000)
    .map(sanitizeRef)
    .filter((ref): ref is TrackRef => Boolean(ref));
  return {
    schemaVersion: 1,
    product: 'skulks-tool-box',
    exportedAt: typeof candidate.exportedAt === 'string' ? candidate.exportedAt : new Date().toISOString(),
    playlists,
    favoriteTracks,
    dsp: sanitizeDsp(candidate.dsp),
  };
}

export interface RestoreSummary {
  playlists: Playlist[];
  favoriteIds: Set<string>;
  dsp: DspSettings;
  matchedReferences: number;
  missingReferences: number;
}

export function restoreMusicBackup(
  backup: MusicBackup,
  tracks: readonly MusicTrack[],
  existingPlaylists: readonly Playlist[],
  existingFavorites: ReadonlySet<string>,
): RestoreSummary {
  const byId = new Map(tracks.map((track) => [track.id, track]));
  const byUri = new Map(tracks.filter((track) => !track.uri.startsWith('idb://')).map((track) => [track.uri, track]));
  const bySignature = new Map<string, MusicTrack>();
  const byCredit = new Map<string, MusicTrack[]>();
  tracks.forEach((track) => {
    const key = trackMatchKey(track);
    if (!bySignature.has(key)) bySignature.set(key, track);
    const credit = trackCreditKey(track);
    const list = byCredit.get(credit) ?? [];
    list.push(track);
    byCredit.set(credit, list);
  });
  // VBR MP3 duration estimates often differ by <2s across MediaStore vs browser probes,
  // straddling a 2s bucket edge; fall back to closest same-title/artist track within 3s.
  const resolveByDuration = (ref: TrackRef): MusicTrack | undefined => {
    if (ref.durationMs <= 0) return undefined;
    let best: MusicTrack | undefined;
    let bestDelta = 3001;
    for (const candidate of byCredit.get(trackCreditKey(ref)) ?? []) {
      if (candidate.durationMs <= 0) continue;
      const delta = Math.abs(candidate.durationMs - ref.durationMs);
      if (delta < bestDelta) {
        best = candidate;
        bestDelta = delta;
      }
    }
    return bestDelta <= 3000 ? best : undefined;
  };
  const resolve = (ref: TrackRef): MusicTrack | undefined => byId.get(ref.id)
    ?? (ref.uri.startsWith('idb://') ? undefined : byUri.get(ref.uri))
    ?? bySignature.get(trackMatchKey(ref))
    ?? resolveByDuration(ref);
  let matchedReferences = 0;
  let missingReferences = 0;
  const resolveIds = (refs: readonly TrackRef[]): string[] => {
    const ids: string[] = [];
    const seen = new Set<string>();
    refs.forEach((ref) => {
      const match = resolve(ref);
      if (!match) {
        missingReferences += 1;
        return;
      }
      matchedReferences += 1;
      if (!seen.has(match.id)) {
        seen.add(match.id);
        ids.push(match.id);
      }
    });
    return ids;
  };
  const now = Date.now();
  const restored = backup.playlists.map((playlist, index): Playlist => ({
    id: `playlist-${now.toString(36)}-${index.toString(36)}`,
    name: playlist.name,
    description: playlist.description,
    trackIds: resolveIds(playlist.tracks),
    createdAt: now,
    updatedAt: now,
  }));
  const favoriteIds = new Set([...existingFavorites, ...resolveIds(backup.favoriteTracks)]);
  const mergedPlaylists = [...existingPlaylists];
  restored.forEach((playlist) => {
    const duplicate = mergedPlaylists.find((item) => item.name.toLowerCase() === playlist.name.toLowerCase() && item.trackIds.join('|') === playlist.trackIds.join('|'));
    if (!duplicate) mergedPlaylists.push(playlist);
  });
  return { playlists: mergedPlaylists, favoriteIds, dsp: sanitizeDsp(backup.dsp), matchedReferences, missingReferences };
}

export function backupFileName(date = new Date()): string {
  return `stb-music-backup-${date.toISOString().slice(0, 10)}.json`;
}

export function isValidBandCount(bands: readonly number[]): boolean {
  return bands.length === EQ_FREQUENCIES.length;
}
