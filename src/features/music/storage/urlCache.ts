import type { MusicTrack } from '../types';
import { readArtworkBlob, readAudioBlob } from './db';

interface Entry {
  url: string;
  usedAt: number;
}

const audioUrls = new Map<string, Entry>();
const artworkUrls = new Map<string, Entry>();
const failedArtwork = new Set<string>();

function trimCache(cache: Map<string, Entry>, maxEntries: number, pinned: ReadonlySet<string>): void {
  if (cache.size <= maxEntries) return;
  const candidates = [...cache.entries()]
    .filter(([key]) => !pinned.has(key))
    .sort((a, b) => a[1].usedAt - b[1].usedAt);
  while (cache.size > maxEntries && candidates.length) {
    const [key, entry] = candidates.shift()!;
    URL.revokeObjectURL(entry.url);
    cache.delete(key);
  }
}

export async function resolveWebAudioUrl(track: MusicTrack, pinnedIds: readonly string[] = []): Promise<string> {
  if (!track.uri.startsWith('idb://')) return track.uri;
  const existing = audioUrls.get(track.id);
  if (existing) {
    existing.usedAt = Date.now();
    return existing.url;
  }
  const blob = await readAudioBlob(track.id);
  if (!blob) throw new Error(`Audio data for “${track.title}” is no longer available. Re-import the file.`);
  const url = URL.createObjectURL(blob);
  audioUrls.set(track.id, { url, usedAt: Date.now() });
  trimCache(audioUrls, 8, new Set(pinnedIds));
  return url;
}

export async function resolveWebArtworkUrl(track: MusicTrack): Promise<string | null> {
  if (!track.hasArtwork || failedArtwork.has(track.id)) return null;
  const existing = artworkUrls.get(track.id);
  if (existing) {
    existing.usedAt = Date.now();
    return existing.url;
  }
  const blob = await readArtworkBlob(track.id);
  if (!blob) {
    failedArtwork.add(track.id);
    return null;
  }
  const url = URL.createObjectURL(blob);
  artworkUrls.set(track.id, { url, usedAt: Date.now() });
  trimCache(artworkUrls, 160, new Set());
  return url;
}

export function forgetTrackUrls(trackId: string): void {
  [audioUrls, artworkUrls].forEach((cache) => {
    const entry = cache.get(trackId);
    if (entry) URL.revokeObjectURL(entry.url);
    cache.delete(trackId);
  });
  failedArtwork.delete(trackId);
}

export function revokeAllObjectUrls(): void {
  [audioUrls, artworkUrls].forEach((cache) => {
    cache.forEach((entry) => URL.revokeObjectURL(entry.url));
    cache.clear();
  });
}
