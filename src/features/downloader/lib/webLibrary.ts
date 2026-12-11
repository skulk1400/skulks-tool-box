/** Browser offline media store (IndexedDB blobs) + streaming direct downloader with CORS-honest errors. */

const DB_NAME = 'stb-offline-media';
const STORE = 'media';
const objectUrls = new Map<string, string>();

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(new Error('Could not open browser offline storage.'));
  });
}

export async function putWebMedia(id: string, blob: Blob): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).put(blob, id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(new Error('Browser storage write failed — free some site storage.'));
  });
  db.close();
}

export async function getWebMediaUrl(id: string): Promise<string | null> {
  const existing = objectUrls.get(id);
  if (existing) return existing;
  const db = await openDb();
  const blob = await new Promise<Blob | null>((resolve, reject) => {
    const req = db.transaction(STORE, 'readonly').objectStore(STORE).get(id);
    req.onsuccess = () => resolve((req.result as Blob | undefined) ?? null);
    req.onerror = () => reject(new Error('Could not read offline media.'));
  });
  db.close();
  if (!blob) return null;
  const url = URL.createObjectURL(blob);
  objectUrls.set(id, url);
  return url;
}

export async function deleteWebMedia(id: string): Promise<void> {
  const url = objectUrls.get(id);
  if (url) { URL.revokeObjectURL(url); objectUrls.delete(id); }
  const db = await openDb();
  await new Promise<void>((resolve) => {
    const tx = db.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).delete(id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => resolve();
  });
  db.close();
}

export async function webFreeBytesEstimate(): Promise<number | null> {
  try {
    const est = await navigator.storage?.estimate?.();
    if (est?.quota === undefined) return null;
    return Math.max(0, est.quota - (est.usage ?? 0));
  } catch { return null; }
}

export interface WebStreamCallbacks {
  onProgress: (received: number, total: number) => void;
  signal: AbortSignal;
  maxBytes: number;
}

export async function fetchDirectToWebLibrary(taskId: string, url: string, mimeHint: string, cb: WebStreamCallbacks): Promise<number> {
  let response: Response;
  try {
    response = await fetch(url, { signal: cb.signal, mode: 'cors', credentials: 'omit', redirect: 'follow' });
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') throw error;
    throw new Error('This host blocked the browser download (CORS) or you went offline. Direct cross-site media works in the STB Android app.', { cause: error });
  }
  if (!response.ok || !response.body) throw new Error(`Host returned HTTP ${response.status}.`);
  const total = Number(response.headers.get('Content-Length') ?? 0);
  if (total > cb.maxBytes) throw new Error('File exceeds your per-file size limit.');
  const reader = response.body.getReader();
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  let received = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      received += value.byteLength;
      if (received > cb.maxBytes) { await reader.cancel(); throw new Error('File exceeded your per-file size limit mid-download.'); }
      chunks.push(new Uint8Array(value));
      cb.onProgress(received, total);
    }
  }
  const blob = new Blob(chunks, { type: response.headers.get('Content-Type') || mimeHint });
  await putWebMedia(taskId, blob);
  return received;
}
