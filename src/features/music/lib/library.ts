import { UNKNOWN_ALBUM, UNKNOWN_ARTIST } from '../constants';
import type { LibrarySort, MusicTrack } from './../types';

export interface AlbumGroup {
  key: string;
  title: string;
  artist: string;
  year?: number;
  tracks: MusicTrack[];
  durationMs: number;
}

export interface ArtistGroup {
  key: string;
  name: string;
  tracks: MusicTrack[];
  albumCount: number;
  durationMs: number;
}

export function normalizeSearch(value: string): string {
  return value.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim().replace(/\s+/g, ' ');
}

export function cleanCredit(value: unknown, fallback: string): string {
  if (typeof value !== 'string') return fallback;
  const cleaned = value.trim();
  if (!cleaned || cleaned === '<unknown>' || cleaned.toLowerCase() === 'unknown') return fallback;
  return cleaned;
}

export function filterTracks(tracks: readonly MusicTrack[], query: string): MusicTrack[] {
  const q = normalizeSearch(query);
  if (!q) return [...tracks];
  return tracks.filter((track) => normalizeSearch(`${track.title} ${track.artist} ${track.albumArtist ?? ''} ${track.album} ${track.genre ?? ''} ${track.folder ?? ''}`).includes(q));
}

export function sortTracks(
  tracks: readonly MusicTrack[],
  sort: LibrarySort,
  playCounts: Readonly<Record<string, number>> = {},
): MusicTrack[] {
  const byTitle = (a: MusicTrack, b: MusicTrack) => a.title.localeCompare(b.title, undefined, { numeric: true, sensitivity: 'base' });
  const list = [...tracks];
  switch (sort) {
    case 'artist':
      return list.sort((a, b) => a.artist.localeCompare(b.artist, undefined, { sensitivity: 'base' }) || albumTrackCompare(a, b) || byTitle(a, b));
    case 'album':
      return list.sort((a, b) => a.album.localeCompare(b.album, undefined, { numeric: true, sensitivity: 'base' }) || albumTrackCompare(a, b) || byTitle(a, b));
    case 'recent':
      return list.sort((a, b) => b.dateAdded - a.dateAdded || byTitle(a, b));
    case 'duration':
      return list.sort((a, b) => b.durationMs - a.durationMs || byTitle(a, b));
    case 'plays':
      return list.sort((a, b) => (playCounts[b.id] ?? 0) - (playCounts[a.id] ?? 0) || byTitle(a, b));
    case 'title':
    default:
      return list.sort(byTitle);
  }
}

export function albumTrackCompare(a: MusicTrack, b: MusicTrack): number {
  return (a.discNumber ?? 1) - (b.discNumber ?? 1)
    || (a.trackNumber ?? Number.MAX_SAFE_INTEGER) - (b.trackNumber ?? Number.MAX_SAFE_INTEGER)
    || a.title.localeCompare(b.title, undefined, { numeric: true, sensitivity: 'base' });
}

export function albumKeyFor(track: Pick<MusicTrack, 'album' | 'albumArtist' | 'artist' | 'albumId'>): string {
  const title = cleanCredit(track.album, UNKNOWN_ALBUM);
  const artist = cleanCredit(track.albumArtist || track.artist, UNKNOWN_ARTIST);
  return `${normalizeSearch(artist)}::${normalizeSearch(title)}`;
}

export function groupAlbums(tracks: readonly MusicTrack[]): AlbumGroup[] {
  const map = new Map<string, MusicTrack[]>();
  tracks.forEach((track) => {
    const key = albumKeyFor(track);
    const list = map.get(key) ?? [];
    list.push(track);
    map.set(key, list);
  });
  return [...map.entries()].map(([key, group]) => {
    const sorted = group.sort(albumTrackCompare);
    const first = sorted[0];
    const artists = new Set(sorted.map((t) => cleanCredit(t.artist, UNKNOWN_ARTIST)));
    return {
      key,
      title: cleanCredit(first.album, UNKNOWN_ALBUM),
      artist: artists.size > 1 ? 'Various artists' : cleanCredit(first.albumArtist || first.artist, UNKNOWN_ARTIST),
      year: sorted.find((t) => t.year)?.year,
      tracks: sorted,
      durationMs: sorted.reduce((sum, t) => sum + Math.max(0, t.durationMs), 0),
    };
  }).sort((a, b) => a.title.localeCompare(b.title, undefined, { numeric: true, sensitivity: 'base' }));
}

export function groupArtists(tracks: readonly MusicTrack[]): ArtistGroup[] {
  const map = new Map<string, MusicTrack[]>();
  tracks.forEach((track) => {
    const name = cleanCredit(track.albumArtist || track.artist, UNKNOWN_ARTIST);
    const key = normalizeSearch(name);
    const list = map.get(key) ?? [];
    list.push(track);
    map.set(key, list);
  });
  return [...map.entries()].map(([key, group]) => {
    const sorted = group.sort((a, b) => (b.year ?? 0) - (a.year ?? 0) || albumTrackCompare(a, b));
    return {
      key,
      name: cleanCredit(sorted[0].albumArtist || sorted[0].artist, UNKNOWN_ARTIST),
      tracks: sorted,
      albumCount: new Set(sorted.map(albumKeyFor)).size,
      durationMs: sorted.reduce((sum, t) => sum + Math.max(0, t.durationMs), 0),
    };
  }).sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
}

export function trackCreditKey(track: Pick<MusicTrack, 'title' | 'artist'>): string {
  return `${normalizeSearch(track.title)}|${normalizeSearch(track.artist)}`;
}

export function trackMatchKey(track: Pick<MusicTrack, 'title' | 'artist' | 'durationMs'>): string {
  const bucket = Math.round(Math.max(0, track.durationMs) / 2000);
  return `${trackCreditKey(track)}|${bucket}`;
}

const MERGE_FIELDS = ['uri', 'title', 'artist', 'album', 'albumArtist', 'genre', 'year', 'trackNumber', 'discNumber', 'durationMs', 'folder', 'hasArtwork', 'unsupported'] as const;

function hasTrackChanges(previous: MusicTrack, next: MusicTrack): boolean {
  return MERGE_FIELDS.some((field) => previous[field] !== next[field]);
}

export function mergeTracks(existing: readonly MusicTrack[], incoming: readonly MusicTrack[], replaceSources: readonly MusicTrack['source'][] = []): { tracks: MusicTrack[]; added: number; updated: number } {
  const replace = new Set(replaceSources);
  const existingById = new Map(existing.map((track) => [track.id, track]));
  const kept = existing.filter((track) => !replace.has(track.source));
  const map = new Map(kept.map((track) => [track.id, track]));
  let added = 0;
  let updated = 0;
  incoming.forEach((track) => {
    const previous = existingById.get(track.id);
    if (previous) {
      const merged = { ...track, hasArtwork: track.hasArtwork || previous.hasArtwork, dateAdded: track.dateAdded || previous.dateAdded };
      map.set(track.id, merged);
      if (hasTrackChanges(previous, merged)) updated += 1;
    } else {
      map.set(track.id, track);
      added += 1;
    }
  });
  return { tracks: [...map.values()], added, updated };
}

export function isSupportedAudioName(name: string, mimeType = ''): boolean {
  if (/\.(wma|ape|dsf|dff|mka|aiff?)$/i.test(name)) return false;
  return mimeType.startsWith('audio/') || /\.(mp3|flac|m4a|mp4|aac|ogg|oga|opus|wav|wave|weba)$/i.test(name);
}
