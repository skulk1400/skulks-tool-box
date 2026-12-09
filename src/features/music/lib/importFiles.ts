import type { ImportSummary, MusicTrack } from '../types';
import { saveArtworkBlob, saveAudioBlob } from '../storage/db';
import { clamp } from './format';
import { isSupportedAudioName } from './library';
import { readAudioMetadata } from './metadata';

function fnv1a(text: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(36);
}

function folderFromPath(file: File, explicitFolder?: string): string | undefined {
  if (explicitFolder) return explicitFolder;
  const relative = (file as File & { webkitRelativePath?: string }).webkitRelativePath;
  if (!relative || !relative.includes('/')) return undefined;
  const parts = relative.split('/').filter(Boolean);
  return parts.length > 1 ? parts[parts.length - 2] : parts[0];
}

export async function importBrowserFiles(
  files: readonly File[],
  existing: readonly MusicTrack[],
  options: {
    source?: 'web-file' | 'web-demo';
    folderLabel?: string;
    onProgress?: (done: number, total: number, name: string) => void;
  } = {},
): Promise<{ tracks: MusicTrack[]; summary: ImportSummary }> {
  const candidates = files.filter((file) => file && typeof file.name === 'string');
  const summary: ImportSummary = { added: 0, updated: 0, skipped: 0, unsupported: 0, errors: [] };
  const existingIds = new Set(existing.map((track) => track.id));
  const seenBatch = new Set<string>();
  const tracks: MusicTrack[] = [];
  let cursor = 0;
  let completed = 0;

  const worker = async () => {
    while (cursor < candidates.length) {
      const index = cursor;
      cursor += 1;
      const file = candidates[index];
      options.onProgress?.(completed, candidates.length, file.name);
      try {
        if (!file.size) {
          summary.skipped += 1;
          continue;
        }
        if (!isSupportedAudioName(file.name, file.type)) {
          summary.unsupported += 1;
          if (summary.errors.length < 4) summary.errors.push(`${file.name}: browser decoder likely unsupported`);
          continue;
        }
        const folder = folderFromPath(file, options.folderLabel);
        const id = `web-file:${fnv1a(`${file.name}|${file.size}|${file.lastModified}|${folder ?? ''}`)}`;
        if (seenBatch.has(id) && !existingIds.has(id)) {
          summary.skipped += 1;
          continue;
        }
        seenBatch.add(id);
        const meta = await readAudioMetadata(file, folder);
        await saveAudioBlob(id, file);
        if (meta.artwork) await saveArtworkBlob(id, meta.artwork);
        const now = Date.now();
        const track: MusicTrack = {
          id,
          source: options.source ?? 'web-file',
          title: meta.title,
          artist: meta.artist,
          album: meta.album,
          albumArtist: meta.albumArtist,
          genre: meta.genre,
          year: meta.year,
          trackNumber: meta.trackNumber,
          discNumber: meta.discNumber,
          durationMs: meta.durationMs,
          uri: `idb://${id}`,
          folder,
          fileName: file.name,
          mimeType: file.type || undefined,
          sizeBytes: file.size,
          bitrateKbps: meta.durationMs > 0 ? clamp(Math.round((file.size * 8) / (meta.durationMs / 1000) / 1000), 1, 9999) : undefined,
          dateAdded: existingIds.has(id) ? existing.find((item) => item.id === id)?.dateAdded ?? now : now - (candidates.length - index),
          hasArtwork: Boolean(meta.artwork),
          unsupported: meta.durationMs <= 0,
        };
        if (meta.durationMs <= 0) {
          summary.unsupported += 1;
          if (summary.errors.length < 4) summary.errors.push(`${file.name}: duration unavailable; playback will verify codec support`);
        }
        if (existingIds.has(id)) summary.updated += 1;
        else summary.added += 1;
        tracks.push(track);
      } catch (error) {
        summary.skipped += 1;
        if (summary.errors.length < 4) summary.errors.push(`${file.name}: ${error instanceof Error ? error.message : 'could not import'}`);
      } finally {
        completed += 1;
        options.onProgress?.(completed, candidates.length, file.name);
      }
    }
  };

  const workerCount = Math.min(3, Math.max(1, candidates.length));
  await Promise.all(Array.from({ length: workerCount }, () => worker()));
  return { tracks, summary };
}
