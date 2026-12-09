import type { MusicTrack, Playlist } from '../types';

const DB_NAME = 'skulks-tool-box';
const DB_VERSION = 1;
const LIBRARY_KEY = 'music-library-v1';
const FALLBACK_LIBRARY_KEY = 'stb.music.library.fallback.v1';

export interface LibrarySnapshot {
  tracks: MusicTrack[];
  playlists: Playlist[];
  favoriteIds: string[];
  playCounts: Record<string, number>;
  recentIds: string[];
}

export const EMPTY_LIBRARY: LibrarySnapshot = {
  tracks: [],
  playlists: [],
  favoriteIds: [],
  playCounts: {},
  recentIds: [],
};

let dbPromise: Promise<IDBDatabase | null> | null = null;

function requestToPromise<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('IndexedDB request failed'));
  });
}

function transactionDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('IndexedDB transaction failed'));
    tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'));
  });
}

export function canUseIndexedDb(): boolean {
  return typeof indexedDB !== 'undefined';
}

export function openStbDb(): Promise<IDBDatabase | null> {
  if (!canUseIndexedDb()) return Promise.resolve(null);
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve) => {
    try {
      const request = indexedDB.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains('audio')) db.createObjectStore('audio');
        if (!db.objectStoreNames.contains('artwork')) db.createObjectStore('artwork');
        if (!db.objectStoreNames.contains('library')) db.createObjectStore('library');
        if (!db.objectStoreNames.contains('kv')) db.createObjectStore('kv');
      };
      request.onsuccess = () => {
        request.result.onversionchange = () => request.result.close();
        resolve(request.result);
      };
      request.onerror = () => {
        console.warn('[STB] IndexedDB unavailable; using small-metadata fallback.', request.error);
        resolve(null);
      };
      request.onblocked = () => console.warn('[STB] IndexedDB upgrade blocked by another tab.');
    } catch (error) {
      console.warn('[STB] IndexedDB open failed.', error);
      resolve(null);
    }
  });
  return dbPromise;
}

export async function loadLibrarySnapshot(): Promise<{ snapshot: LibrarySnapshot; persistent: boolean }> {
  const db = await openStbDb();
  if (db) {
    try {
      const tx = db.transaction('library', 'readonly');
      const saved = await requestToPromise(tx.objectStore('library').get(LIBRARY_KEY));
      if (saved && typeof saved === 'object') return { snapshot: normalizeLibrary(saved), persistent: true };
    } catch (error) {
      console.warn('[STB] Failed to read library snapshot.', error);
    }
  }
  try {
    const raw = localStorage.getItem(FALLBACK_LIBRARY_KEY);
    if (raw) return { snapshot: normalizeLibrary(JSON.parse(raw)), persistent: false };
  } catch {
    // Ignore malformed or blocked local storage.
  }
  return { snapshot: structuredClone(EMPTY_LIBRARY), persistent: Boolean(db) };
}

export async function saveLibrarySnapshot(snapshot: LibrarySnapshot): Promise<void> {
  const clean = normalizeLibrary(snapshot);
  const db = await openStbDb();
  if (db) {
    try {
      const tx = db.transaction('library', 'readwrite');
      tx.objectStore('library').put(clean, LIBRARY_KEY);
      await transactionDone(tx);
      return;
    } catch (error) {
      console.warn('[STB] Failed to save library snapshot to IndexedDB.', error);
    }
  }
  try {
    localStorage.setItem(FALLBACK_LIBRARY_KEY, JSON.stringify(clean));
  } catch (error) {
    console.warn('[STB] Local library metadata quota exceeded.', error);
  }
}

function normalizeLibrary(raw: Partial<LibrarySnapshot>): LibrarySnapshot {
  const tracks = Array.isArray(raw.tracks)
    ? raw.tracks.filter((item): item is MusicTrack => Boolean(item && typeof item.id === 'string' && typeof item.uri === 'string' && typeof item.title === 'string'))
    : [];
  const playlists = Array.isArray(raw.playlists)
    ? raw.playlists
        .filter((item): item is Playlist => Boolean(item && typeof item.id === 'string' && typeof item.name === 'string' && Array.isArray(item.trackIds)))
        .map((item) => ({ ...item, trackIds: item.trackIds.filter((id): id is string => typeof id === 'string') }))
    : [];
  const favoriteIds = Array.isArray(raw.favoriteIds) ? raw.favoriteIds.filter((id): id is string => typeof id === 'string') : [];
  const recentIds = Array.isArray(raw.recentIds) ? raw.recentIds.filter((id): id is string => typeof id === 'string').slice(0, 100) : [];
  const playCounts: Record<string, number> = {};
  if (raw.playCounts && typeof raw.playCounts === 'object') {
    Object.entries(raw.playCounts).forEach(([id, count]) => {
      if (typeof count === 'number' && Number.isFinite(count) && count > 0) playCounts[id] = Math.floor(count);
    });
  }
  return { tracks, playlists, favoriteIds, playCounts, recentIds };
}

async function putBlob(storeName: 'audio' | 'artwork', key: string, blob: Blob): Promise<boolean> {
  const db = await openStbDb();
  if (!db) return false;
  const tx = db.transaction(storeName, 'readwrite');
  tx.objectStore(storeName).put(blob, key);
  await transactionDone(tx);
  return true;
}

async function getBlob(storeName: 'audio' | 'artwork', key: string): Promise<Blob | null> {
  const db = await openStbDb();
  if (!db) return null;
  const tx = db.transaction(storeName, 'readonly');
  const value = await requestToPromise(tx.objectStore(storeName).get(key));
  return value instanceof Blob ? value : null;
}

async function deleteBlob(storeName: 'audio' | 'artwork', key: string): Promise<void> {
  const db = await openStbDb();
  if (!db) return;
  const tx = db.transaction(storeName, 'readwrite');
  tx.objectStore(storeName).delete(key);
  await transactionDone(tx);
}

const memoryAudio = new Map<string, Blob>();
const memoryArtwork = new Map<string, Blob>();

export async function saveAudioBlob(trackId: string, blob: Blob): Promise<void> {
  if (!(await putBlob('audio', trackId, blob))) memoryAudio.set(trackId, blob);
}

export async function readAudioBlob(trackId: string): Promise<Blob | null> {
  return (await getBlob('audio', trackId)) ?? memoryAudio.get(trackId) ?? null;
}

export async function removeAudioBlob(trackId: string): Promise<void> {
  memoryAudio.delete(trackId);
  await deleteBlob('audio', trackId);
}

export async function saveArtworkBlob(trackId: string, blob: Blob): Promise<void> {
  if (!(await putBlob('artwork', trackId, blob))) memoryArtwork.set(trackId, blob);
}

export async function readArtworkBlob(trackId: string): Promise<Blob | null> {
  return (await getBlob('artwork', trackId)) ?? memoryArtwork.get(trackId) ?? null;
}

export async function removeArtworkBlob(trackId: string): Promise<void> {
  memoryArtwork.delete(trackId);
  await deleteBlob('artwork', trackId);
}

export async function clearStoredWebAudio(trackIds: readonly string[]): Promise<void> {
  await Promise.all(trackIds.flatMap((id) => [removeAudioBlob(id), removeArtworkBlob(id)]));
}

export async function readKv<T>(key: string): Promise<T | null> {
  const db = await openStbDb();
  if (!db) return null;
  const tx = db.transaction('kv', 'readonly');
  return (await requestToPromise(tx.objectStore('kv').get(key))) as T ?? null;
}

export async function writeKv<T>(key: string, value: T): Promise<boolean> {
  const db = await openStbDb();
  if (!db) return false;
  const tx = db.transaction('kv', 'readwrite');
  tx.objectStore('kv').put(value, key);
  await transactionDone(tx);
  return true;
}

export async function storageEstimate(): Promise<{ usage: number; quota: number } | null> {
  if (typeof navigator === 'undefined' || !navigator.storage?.estimate) return null;
  const estimate = await navigator.storage.estimate();
  return { usage: estimate.usage ?? 0, quota: estimate.quota ?? 0 };
}

export async function requestPersistentStorage(): Promise<boolean> {
  if (typeof navigator === 'undefined' || !navigator.storage?.persist) return false;
  try {
    return await navigator.storage.persist();
  } catch {
    return false;
  }
}
