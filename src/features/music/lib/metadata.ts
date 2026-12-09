import { UNKNOWN_ALBUM, UNKNOWN_ARTIST } from '../constants';
import { cleanCredit } from './library';
import { clamp, parseArtistTitle } from './format';

export interface ParsedAudioMetadata {
  title: string;
  artist: string;
  album: string;
  albumArtist?: string;
  genre?: string;
  year?: number;
  trackNumber?: number;
  discNumber?: number;
  durationMs: number;
  artwork?: Blob;
}

const MAX_TAG_READ = 8 * 1024 * 1024;
const MAX_ARTWORK_BYTES = 10 * 1024 * 1024;

function ascii(bytes: Uint8Array, offset: number, length: number): string {
  let out = '';
  for (let i = offset; i < Math.min(bytes.length, offset + length); i += 1) out += String.fromCharCode(bytes[i]);
  return out;
}

function syncSafe(bytes: Uint8Array, offset: number): number {
  return ((bytes[offset] & 0x7f) << 21) | ((bytes[offset + 1] & 0x7f) << 14) | ((bytes[offset + 2] & 0x7f) << 7) | (bytes[offset + 3] & 0x7f);
}

function u32(view: DataView, offset: number, littleEndian = false): number {
  return offset + 4 <= view.byteLength ? view.getUint32(offset, littleEndian) : 0;
}

function removeUnsynchronisation(bytes: Uint8Array): Uint8Array {
  const out: number[] = [];
  for (let i = 0; i < bytes.length; i += 1) {
    out.push(bytes[i]);
    if (bytes[i] === 0xff && bytes[i + 1] === 0x00 && i + 2 < bytes.length && (bytes[i + 2] === 0x00 || bytes[i + 2] >= 0xe0)) i += 1;
  }
  return new Uint8Array(out);
}

function decodeText(bytes: Uint8Array): string {
  if (!bytes.length) return '';
  const encoding = bytes[0];
  let body = bytes.subarray(1);
  let label = 'utf-8';
  if (encoding === 0) label = 'iso-8859-1';
  else if (encoding === 1) {
    label = body[0] === 0xff && body[1] === 0xfe ? 'utf-16le' : 'utf-16be';
    if ((body[0] === 0xff && body[1] === 0xfe) || (body[0] === 0xfe && body[1] === 0xff)) body = body.subarray(2);
  } else if (encoding === 2) label = 'utf-16be';
  try {
    return new TextDecoder(label).decode(body).replace(/\0+$/g, '').split('\0')[0]?.trim() ?? '';
  } catch {
    return new TextDecoder('utf-8').decode(body).replace(/\0+$/g, '').trim();
  }
}

function decodeLatinOrUtf8Null(bytes: Uint8Array, start: number, encoding: number): { value: string; next: number } {
  if (encoding === 1 || encoding === 2) {
    const b0: number = Number(bytes[start]);
    const b1: number = Number(bytes[start + 1]);
    const little = encoding === 1 && b0 === 0xff && b1 === 0xfe;
    const hasBom = (b0 === 0xff && b1 === 0xfe) || (b0 === 0xfe && b1 === 0xff);
    let i = start + (encoding === 1 && hasBom ? 2 : 0);
    const contentStart = i;
    while (i + 1 < bytes.length && !(bytes[i] === 0 && bytes[i + 1] === 0)) i += 2;
    let value: string;
    try {
      value = new TextDecoder(encoding === 2 ? 'utf-16be' : little ? 'utf-16le' : 'utf-16be').decode(bytes.subarray(contentStart, i));
    } catch {
      value = '';
    }
    return { value, next: Math.min(bytes.length, i + 2) };
  }
  let end = start;
  while (end < bytes.length && bytes[end] !== 0) end += 1;
  const label = encoding === 0 ? 'iso-8859-1' : 'utf-8';
  return { value: new TextDecoder(label).decode(bytes.subarray(start, end)), next: Math.min(bytes.length, end + 1) };
}

function detectImageMime(bytes: Uint8Array, declared = ''): string {
  if (bytes[0] === 0xff && bytes[1] === 0xd8) return 'image/jpeg';
  if (bytes[0] === 0x89 && bytes[1] === 0x50) return 'image/png';
  if (ascii(bytes, 0, 4) === 'RIFF' && ascii(bytes, 8, 4) === 'WEBP') return 'image/webp';
  if (declared.startsWith('image/')) return declared;
  return 'image/jpeg';
}

function toArtwork(bytes: Uint8Array, declaredMime = ''): Blob | undefined {
  if (bytes.length < 32 || bytes.length > MAX_ARTWORK_BYTES) return undefined;
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return new Blob([copy.buffer], { type: detectImageMime(bytes, declaredMime) });
}

function parseTrackPair(value?: string): { trackNumber?: number; discNumber?: number } {
  if (!value) return {};
  const n = Number.parseInt(value.split('/')[0] ?? '', 10);
  return Number.isFinite(n) && n > 0 ? { trackNumber: n } : {};
}

function parseYear(value?: string): number | undefined {
  const match = value?.match(/\b(19\d{2}|20\d{2})\b/);
  return match ? Number(match[1]) : undefined;
}

async function parseId3(file: File): Promise<Partial<ParsedAudioMetadata>> {
  const headerBytes = new Uint8Array(await file.slice(0, 10).arrayBuffer());
  if (headerBytes.length < 10 || ascii(headerBytes, 0, 3) !== 'ID3') return parseId3v1(file);
  const version = headerBytes[3];
  const flags = headerBytes[5];
  const tagSize = syncSafe(headerBytes, 6);
  if (tagSize <= 0 || tagSize > MAX_TAG_READ) return {};
  let bytes: Uint8Array = new Uint8Array(await file.slice(10, 10 + tagSize).arrayBuffer());
  if ((flags & 0x80) !== 0 && version === 3) bytes = removeUnsynchronisation(bytes);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const out: Partial<ParsedAudioMetadata> & Record<string, string | undefined> = {};
  let offset = 0;
  const v22 = version === 2;
  const headerSize = v22 ? 6 : 10;
  while (offset + headerSize <= bytes.length) {
    const id = ascii(bytes, offset, v22 ? 3 : 4);
    if (!/^[A-Z0-9]{3,4}$/.test(id)) break;
    const frameSize = v22
      ? (bytes[offset + 3] << 16) | (bytes[offset + 4] << 8) | bytes[offset + 5]
      : version === 4 ? syncSafe(bytes, offset + 4) : u32(view, offset + 4);
    if (frameSize <= 0 || offset + headerSize + frameSize > bytes.length) break;
    let data: Uint8Array = bytes.subarray(offset + headerSize, offset + headerSize + frameSize);
    if (version === 4 && (bytes[offset + 9] & 0x02) !== 0) data = removeUnsynchronisation(data);
    const text = id.startsWith('T') && id !== 'TXXX' ? decodeText(data) : '';
    if (id === 'TIT2' || id === 'TT2') out.title = text;
    else if (id === 'TPE1' || id === 'TP1') out.artist = text;
    else if (id === 'TPE2' || id === 'TP2') out.albumArtist = text;
    else if (id === 'TALB' || id === 'TAL') out.album = text;
    else if (id === 'TCON' || id === 'TCO') out.genre = text.replace(/^\((\d+)\)/, '');
    else if (id === 'TDRC' || id === 'TYER' || id === 'TYE') out.year = parseYear(text);
    else if (id === 'TRCK' || id === 'TRK') Object.assign(out, parseTrackPair(text));
    else if (id === 'TPOS' || id === 'TPA') {
      const n = Number.parseInt(text.split('/')[0] ?? '', 10);
      if (n > 0) out.discNumber = n;
    } else if ((id === 'APIC' || id === 'PIC') && !out.artwork && data.length > 14) {
      const encoding = data[0];
      if (id === 'PIC') {
        const format = ascii(data, 1, 3).toLowerCase();
        const desc = decodeLatinOrUtf8Null(data, 5, encoding);
        out.artwork = toArtwork(data.subarray(desc.next), format === 'png' ? 'image/png' : 'image/jpeg');
      } else {
        let mimeEnd = 1;
        while (mimeEnd < data.length && data[mimeEnd] !== 0) mimeEnd += 1;
        const mime = new TextDecoder('iso-8859-1').decode(data.subarray(1, mimeEnd));
        const desc = decodeLatinOrUtf8Null(data, Math.min(data.length, mimeEnd + 2), encoding);
        out.artwork = toArtwork(data.subarray(desc.next), mime === 'JPG' ? 'image/jpeg' : mime);
      }
    }
    offset += headerSize + frameSize;
  }
  if (!out.title && !out.artist) return { ...out, ...(await parseId3v1(file)) };
  return out;
}

async function parseId3v1(file: File): Promise<Partial<ParsedAudioMetadata>> {
  if (file.size < 128) return {};
  const bytes = new Uint8Array(await file.slice(file.size - 128).arrayBuffer());
  if (ascii(bytes, 0, 3) !== 'TAG') return {};
  const latin = (start: number, len: number) => new TextDecoder('iso-8859-1').decode(bytes.subarray(start, start + len)).replace(/\0+.*$/s, '').trim();
  const track = bytes[125] === 0 && bytes[126] > 0 ? bytes[126] : undefined;
  return {
    title: latin(3, 30) || undefined,
    artist: latin(33, 30) || undefined,
    album: latin(63, 30) || undefined,
    year: parseYear(latin(93, 4)),
    trackNumber: track,
  };
}

function readVorbisCommentLength(bytes: Uint8Array, view: DataView, start: number): { text: string; next: number } | null {
  if (start + 4 > bytes.length) return null;
  const length = view.getUint32(start, true);
  if (length > bytes.length - start - 4) return null;
  return { text: new TextDecoder().decode(bytes.subarray(start + 4, start + 4 + length)), next: start + 4 + length };
}

async function parseFlac(file: File): Promise<Partial<ParsedAudioMetadata>> {
  const lead = new Uint8Array(await file.slice(0, 4).arrayBuffer());
  if (ascii(lead, 0, 4) !== 'fLaC') return {};
  const limit = Math.min(file.size, MAX_TAG_READ);
  const bytes = new Uint8Array(await file.slice(0, limit).arrayBuffer());
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const out: Partial<ParsedAudioMetadata> = {};
  let offset = 4;
  let last = false;
  while (!last && offset + 4 <= bytes.length) {
    const blockType = bytes[offset] & 0x7f;
    last = (bytes[offset] & 0x80) !== 0;
    const size = (bytes[offset + 1] << 16) | (bytes[offset + 2] << 8) | bytes[offset + 3];
    const start = offset + 4;
    if (start + size > bytes.length) break;
    if (blockType === 0 && size >= 18) {
      const sampleRate = (bytes[start + 10] << 12) | (bytes[start + 11] << 4) | (bytes[start + 12] >> 4);
      const totalSamples = (bytes[start + 12] & 0x0f) * 2 ** 32
        + bytes[start + 13] * 2 ** 24 + bytes[start + 14] * 2 ** 16 + bytes[start + 15] * 2 ** 8 + bytes[start + 16];
      if (sampleRate > 0 && totalSamples > 0) out.durationMs = Math.round((totalSamples / sampleRate) * 1000);
    } else if (blockType === 4) {
      const vendor = readVorbisCommentLength(bytes, view, start);
      if (vendor && vendor.next + 4 <= start + size) {
        const count = view.getUint32(vendor.next, true);
        let cursor = vendor.next + 4;
        for (let i = 0; i < Math.min(count, 500); i += 1) {
          const item = readVorbisCommentLength(bytes, view, cursor);
          if (!item) break;
          cursor = item.next;
          const eq = item.text.indexOf('=');
          if (eq <= 0) continue;
          const key = item.text.slice(0, eq).toUpperCase();
          const value = item.text.slice(eq + 1).trim();
          if (!value) continue;
          if (key === 'TITLE' && !out.title) out.title = value;
          else if (key === 'ARTIST' && !out.artist) out.artist = value;
          else if (key === 'ALBUM' && !out.album) out.album = value;
          else if ((key === 'ALBUMARTIST' || key === 'ALBUM ARTIST') && !out.albumArtist) out.albumArtist = value;
          else if (key === 'GENRE' && !out.genre) out.genre = value;
          else if ((key === 'DATE' || key === 'YEAR') && !out.year) out.year = parseYear(value);
          else if (key === 'TRACKNUMBER' && !out.trackNumber) out.trackNumber = parseTrackPair(value).trackNumber;
          else if (key === 'DISCNUMBER' && !out.discNumber) out.discNumber = Number.parseInt(value, 10) || undefined;
        }
      }
    } else if (blockType === 6 && !out.artwork && size >= 32) {
      const mimeLen = u32(view, start + 4);
      const mimeStart = start + 8;
      const descLenOffset = mimeStart + mimeLen;
      if (descLenOffset + 24 <= start + size) {
        const mime = new TextDecoder().decode(bytes.subarray(mimeStart, descLenOffset));
        const descLen = u32(view, descLenOffset);
        const dataLenOffset = descLenOffset + 4 + descLen + 16;
        const dataLen = u32(view, dataLenOffset);
        const dataStart = dataLenOffset + 4;
        if (dataLen > 0 && dataStart + dataLen <= start + size) out.artwork = toArtwork(bytes.subarray(dataStart, dataStart + dataLen), mime);
      }
    }
    offset = start + size;
  }
  return out;
}

interface BoxHeader { type: string; start: number; size: number; headerSize: number }

async function readBoxHeader(file: File, offset: number, end: number): Promise<BoxHeader | null> {
  if (offset + 8 > end || offset < 0) return null;
  const head = new DataView(await file.slice(offset, Math.min(end, offset + 16)).arrayBuffer());
  let size = head.getUint32(0);
  const type = String.fromCharCode(head.getUint8(4), head.getUint8(5), head.getUint8(6), head.getUint8(7));
  let headerSize = 8;
  if (size === 1) {
    if (head.byteLength < 16) return null;
    const large = head.getBigUint64(8);
    if (large > BigInt(Number.MAX_SAFE_INTEGER)) return null;
    size = Number(large);
    headerSize = 16;
  } else if (size === 0) size = end - offset;
  if (size < headerSize || offset + size > end) return null;
  return { type, start: offset, size, headerSize };
}

async function findChildBoxes(file: File, start: number, end: number, wanted?: Set<string>, depth = 0): Promise<BoxHeader[]> {
  const found: BoxHeader[] = [];
  if (depth > 8) return found;
  let cursor = start;
  let guard = 0;
  while (cursor + 8 <= end && guard < 200) {
    guard += 1;
    const box = await readBoxHeader(file, cursor, end);
    if (!box) break;
    if (!wanted || wanted.has(box.type)) found.push(box);
    cursor += box.size;
  }
  return found;
}

async function parseMp4(file: File): Promise<Partial<ParsedAudioMetadata>> {
  const top = await findChildBoxes(file, 0, file.size, new Set(['moov']));
  const moov = top[0];
  if (!moov) return {};
  const out: Partial<ParsedAudioMetadata> = {};
  const moovChildren = await findChildBoxes(file, moov.start + moov.headerSize, moov.start + moov.size, new Set(['mvhd', 'udta']));
  for (const child of moovChildren) {
    if (child.type === 'mvhd') {
      const view = new DataView(await file.slice(child.start + child.headerSize, Math.min(file.size, child.start + child.size)).arrayBuffer());
      if (view.byteLength >= 20) {
        const version = view.getUint8(0);
        const scale = version === 1 ? view.getUint32(20) : view.getUint32(12);
        const duration = version === 1 && view.byteLength >= 32 ? Number(view.getBigUint64(24)) : view.getUint32(16);
        if (scale > 0 && duration > 0) out.durationMs = Math.round((duration / scale) * 1000);
      }
    } else if (child.type === 'udta') {
      const metas = await findChildBoxes(file, child.start + child.headerSize, child.start + child.size, new Set(['meta']));
      for (const meta of metas) {
        const ilsts = await findChildBoxes(file, meta.start + meta.headerSize + 4, meta.start + meta.size, new Set(['ilst']));
        for (const ilst of ilsts) {
          const items = await findChildBoxes(file, ilst.start + ilst.headerSize, ilst.start + ilst.size);
          for (const item of items.slice(0, 80)) {
            const bytes = new Uint8Array(await file.slice(item.start + item.headerSize, Math.min(file.size, item.start + item.size)).arrayBuffer());
            const dataBoxes = await findChildBoxes(file, item.start + item.headerSize, item.start + item.size, new Set(['data']));
            const dataBox = dataBoxes[0];
            if (!dataBox) continue;
            const payloadOffset = dataBox.start + dataBox.headerSize + 8 - (item.start + item.headerSize);
            const payload = bytes.subarray(Math.max(0, payloadOffset));
            const text = () => new TextDecoder().decode(payload).replace(/\0+$/g, '').trim();
            if (item.type === '\u00a9nam') out.title = text();
            else if (item.type === '\u00a9ART') out.artist = text();
            else if (item.type === 'aART') out.albumArtist = text();
            else if (item.type === '\u00a9alb') out.album = text();
            else if (item.type === '\u00a9gen') out.genre = text();
            else if (item.type === '\u00a9day') out.year = parseYear(text());
            else if (item.type === 'trkn' && payload.length >= 4) out.trackNumber = new DataView(payload.buffer, payload.byteOffset, payload.byteLength).getUint16(2) || undefined;
            else if (item.type === 'disk' && payload.length >= 4) out.discNumber = new DataView(payload.buffer, payload.byteOffset, payload.byteLength).getUint16(2) || undefined;
            else if (item.type === 'covr' && !out.artwork) out.artwork = toArtwork(payload);
          }
        }
      }
    }
  }
  return out;
}

export async function probeAudioDuration(file: Blob): Promise<number> {
  if (typeof document === 'undefined') return 0;
  return new Promise((resolve) => {
    const audio = document.createElement('audio');
    const url = URL.createObjectURL(file);
    let settled = false;
    const finish = (ms: number) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      audio.removeAttribute('src');
      audio.load();
      URL.revokeObjectURL(url);
      resolve(Number.isFinite(ms) && ms > 0 ? Math.round(ms) : 0);
    };
    const timer = setTimeout(() => finish(0), 8000);
    audio.preload = 'metadata';
    audio.onloadedmetadata = () => {
      if (audio.duration === Number.POSITIVE_INFINITY) {
        audio.currentTime = 1e7;
        audio.ontimeupdate = () => finish((audio.duration || 0) * 1000);
        return;
      }
      finish(audio.duration * 1000);
    };
    audio.onerror = () => finish(0);
    audio.src = url;
  });
}

export async function readAudioMetadata(file: File, folder?: string): Promise<ParsedAudioMetadata> {
  const name = file.name.toLowerCase();
  const mime = file.type.toLowerCase();
  let parsed: Partial<ParsedAudioMetadata> = {};
  try {
    if (mime === 'audio/mpeg' || name.endsWith('.mp3') || name.endsWith('.mp2')) parsed = await parseId3(file);
    else if (mime === 'audio/flac' || name.endsWith('.flac')) parsed = await parseFlac(file);
    else if (mime.includes('mp4') || name.endsWith('.m4a') || name.endsWith('.mp4') || name.endsWith('.m4b')) parsed = await parseMp4(file);
  } catch (error) {
    console.debug('[STB] Optional tag parse skipped for', file.name, error);
  }
  const probedDuration = await probeAudioDuration(file);
  const fallback = parseArtistTitle(file.name);
  const rawArtist = parsed.artist || fallback.artist;
  const year = parsed.year && parsed.year >= 1900 && parsed.year <= 2100 ? parsed.year : undefined;
  return {
    title: cleanCredit(parsed.title, fallback.title),
    artist: cleanCredit(rawArtist, UNKNOWN_ARTIST),
    album: cleanCredit(parsed.album, folder ? `${folder}` : UNKNOWN_ALBUM),
    albumArtist: parsed.albumArtist ? cleanCredit(parsed.albumArtist, UNKNOWN_ARTIST) : undefined,
    genre: parsed.genre?.trim() || undefined,
    year,
    trackNumber: parsed.trackNumber && parsed.trackNumber > 0 ? clamp(Math.round(parsed.trackNumber), 1, 9999) : undefined,
    discNumber: parsed.discNumber && parsed.discNumber > 0 ? clamp(Math.round(parsed.discNumber), 1, 99) : undefined,
    durationMs: probedDuration || Math.max(0, Math.round(parsed.durationMs ?? 0)),
    artwork: parsed.artwork,
  };
}
