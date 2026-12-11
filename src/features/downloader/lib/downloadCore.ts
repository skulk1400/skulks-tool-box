import { canonicalizeMediaUrl, detectLinkKind, extractAllHttpUrls, type DetectedLinkKind, type MediaDomainGroup, type MediaDomainTab } from '../../tools/lib/linkDomains';
import { sanitizeFileName } from '../../tools/lib/text';

export type DownloadFormatChoice = 'mp4' | 'audio';
export type LinkCatchSource = 'clipboard' | 'share' | 'paste' | 'manual';
export type DownloadStatus = 'queued' | 'waiting-network' | 'needs-extractor' | 'downloading' | 'processing' | 'done' | 'error' | 'cancelled';

export interface CaughtLink {
  id: string;
  url: string;
  dedupeKey: string;
  host: string;
  baseDomain: string;
  group: MediaDomainGroup;
  bucketKey: string;
  domainLabel: string;
  kind: DetectedLinkKind;
  direct: boolean;
  extractorRequired: boolean;
  extension: string | null;
  caughtAt: number;
  source: LinkCatchSource;
  title: string;
}

export interface DownloadTask {
  id: string;
  linkId: string;
  url: string;
  group: MediaDomainGroup;
  bucketKey: string;
  domainLabel: string;
  title: string;
  format: DownloadFormatChoice;
  /** Actual container written: mp4 / mp3 / m4a / original file ext. Never mislabeled. */
  outputExt: string;
  audioOnly: boolean;
  status: DownloadStatus;
  progress: number; // 0..1
  receivedBytes: number;
  totalBytes: number;
  error: string | null;
  createdAt: number;
  updatedAt: number;
  finishedAt: number | null;
  /** Native DownloadManager id or web job id for reconciliation/cancel. */
  engineJobId: string | null;
  /** Playable reference: native absolute file path / SAF uri, or web IndexedDB key. */
  localRef: string | null;
  playbackPath: string | null;
  sizeBytes: number;
  durationSec: number | null;
}

export interface DownloaderSettings {
  catcherEnabled: boolean;
  autoDownload: boolean;
  wifiOnly: boolean;
  chargingOnly: boolean;
  minFreeMb: number;
  maxFileMb: number;
  defaultFormat: DownloadFormatChoice;
  destination: { kind: 'stb-library' | 'saf'; treeUri: string | null; label: string };
}

export const DEFAULT_DOWNLOADER_SETTINGS: DownloaderSettings = {
  catcherEnabled: false,
  autoDownload: false,
  wifiOnly: true,
  chargingOnly: false,
  minFreeMb: 512,
  maxFileMb: 1024,
  defaultFormat: 'mp4',
  destination: { kind: 'stb-library', treeUri: null, label: 'STB Library (app storage)' },
};

export const MAX_CAUGHT_LINKS = 500;
export const MAX_TASKS = 200;

export const AUDIO_CONTAINER_NOTE = 'Audio choice: links that are already MP3 stay .mp3. For MP4/video sources, STB losslessly extracts the original audio track to .m4a (AAC) — Android has no built-in MP3 encoder, and STB never renames M4A to fake an .mp3.';

function makeId(prefix: string, now: number, seed: string): string {
  let hash = 0;
  for (let i = 0; i < seed.length; i++) hash = (Math.imul(hash, 31) + seed.charCodeAt(i)) | 0;
  return `${prefix}_${now.toString(36)}_${(hash >>> 0).toString(36)}`;
}

export function caughtLinkFromUrl(rawUrl: string, source: LinkCatchSource, now: number): CaughtLink | null {
  const canonical = canonicalizeMediaUrl(rawUrl);
  if (!canonical) return null;
  const kind = detectLinkKind(canonical.normalizedUrl);
  const pathPart = (() => {
    try {
      const segments = new URL(canonical.normalizedUrl).pathname.split('/').filter(Boolean);
      const last = segments.at(-1) ?? canonical.info.baseDomain;
      return decodeURIComponent(last).replace(/\.[a-z0-9]{2,5}$/i, '').replace(/[-_]+/g, ' ').trim();
    } catch { return canonical.info.baseDomain; }
  })();
  const title = (pathPart || canonical.info.baseDomain).slice(0, 90);
  return {
    id: makeId('lnk', now, canonical.dedupeKey),
    url: canonical.normalizedUrl,
    dedupeKey: canonical.dedupeKey,
    host: canonical.info.host,
    baseDomain: canonical.info.baseDomain,
    group: canonical.info.group,
    bucketKey: canonical.info.bucketKey,
    domainLabel: canonical.info.label,
    kind: kind.kind,
    direct: kind.direct,
    extractorRequired: kind.extractorRequired,
    extension: kind.extension,
    caughtAt: now,
    source,
    title,
  };
}

/** Extracts every http(s) link in shared/copied text, deduped against the existing inbox (newest first). */
export function catchLinksFromText(
  existing: readonly CaughtLink[],
  text: string,
  source: LinkCatchSource,
  now: number,
): { links: CaughtLink[]; added: CaughtLink[]; duplicates: number } {
  const seen = new Set(existing.map((l) => l.dedupeKey));
  const added: CaughtLink[] = [];
  let duplicates = 0;
  for (const raw of extractAllHttpUrls(text, 20)) {
    const link = caughtLinkFromUrl(raw, source, now + added.length);
    if (!link) continue;
    if (seen.has(link.dedupeKey)) { duplicates++; continue; }
    seen.add(link.dedupeKey);
    added.push(link);
  }
  if (!added.length) return { links: [...existing], added, duplicates };
  return { links: [...added, ...existing].slice(0, MAX_CAUGHT_LINKS), added, duplicates };
}

/** Determines the real output container for a task — audio never lies about being MP3. */
export function resolveOutputPlan(link: Pick<CaughtLink, 'extension' | 'kind'>, format: DownloadFormatChoice): { outputExt: string; audioOnly: boolean } {
  const ext = (link.extension ?? '').toLowerCase();
  if (format === 'audio') {
    if (ext === 'mp3') return { outputExt: 'mp3', audioOnly: true };
    if (['m4a', 'aac', 'ogg', 'oga', 'opus', 'wav', 'flac'].includes(ext)) return { outputExt: ext, audioOnly: true };
    // MP4/WebM/MOV or social video page -> native lossless audio-track extraction to AAC/M4A.
    return { outputExt: 'm4a', audioOnly: true };
  }
  if (link.kind === 'audio' && ext) return { outputExt: ext, audioOnly: true }; // an MP3 link in MP4 mode stays audio
  if (ext === 'webm' || ext === 'mkv' || ext === 'mov') return { outputExt: ext, audioOnly: false };
  return { outputExt: 'mp4', audioOnly: false };
}

export function buildOutputFileName(title: string, domainLabel: string, outputExt: string, id: string): string {
  const base = sanitizeFileName(`${domainLabel} - ${title}`, 'stb-media').replace(/\.[A-Za-z0-9]{1,5}$/, '').slice(0, 80);
  const suffix = id.slice(-5);
  return `${base} [${suffix}].${outputExt}`;
}

export function createTaskFromLink(link: CaughtLink, format: DownloadFormatChoice, now: number): DownloadTask {
  const plan = resolveOutputPlan(link, format);
  const id = makeId('dl', now, `${link.dedupeKey}:${format}`);
  const needsExtractor = link.extractorRequired && !link.direct;
  return {
    id,
    linkId: link.id,
    url: link.url,
    group: link.group,
    bucketKey: link.bucketKey,
    domainLabel: link.domainLabel,
    title: link.title,
    format,
    outputExt: plan.outputExt,
    audioOnly: plan.audioOnly,
    status: needsExtractor ? 'needs-extractor' : 'queued',
    progress: 0,
    receivedBytes: 0,
    totalBytes: 0,
    error: needsExtractor
      ? `${link.domainLabel} watch pages need the STB extractor ported from your Electron app. Direct .mp4/.mp3/CDN stream links download today.`
      : null,
    createdAt: now,
    updatedAt: now,
    finishedAt: null,
    engineJobId: null,
    localRef: null,
    playbackPath: null,
    sizeBytes: 0,
    durationSec: null,
  };
}

export function taskFileName(task: Pick<DownloadTask, 'title' | 'domainLabel' | 'outputExt' | 'id'>): string {
  return buildOutputFileName(task.title, task.domainLabel, task.outputExt, task.id);
}

export interface AutoDownloadContext {
  online: boolean;
  metered: boolean | null; // null = unknown (web without Network Information API)
  onWifi: boolean | null;
  charging: boolean | null;
  freeBytes: number | null;
  expectedBytes?: number | null;
}

/** Evaluates whether auto-download may start now; manual taps can override wifi/charging but never storage. */
export function evaluateDownloadGuards(
  settings: DownloaderSettings,
  env: AutoDownloadContext,
  mode: 'auto' | 'manual',
): { allowed: boolean; reasons: string[] } {
  const reasons: string[] = [];
  if (!env.online) reasons.push('You are offline. Queued links will wait for a connection.');
  if (mode === 'auto' && !settings.autoDownload) reasons.push('Auto-download is off — tap Download on any queued link.');
  if (settings.wifiOnly && mode === 'auto') {
    if (env.onWifi === false || env.metered === true) reasons.push('Wi-Fi only is on: waiting for an unmetered Wi-Fi connection.');
  }
  if (settings.chargingOnly && mode === 'auto' && env.charging === false) {
    reasons.push('“Only while charging” is on: plug in to start automatic downloads.');
  }
  const minFree = Math.max(64, settings.minFreeMb) * 1024 * 1024;
  const maxFile = Math.max(16, settings.maxFileMb) * 1024 * 1024;
  if (env.expectedBytes && env.expectedBytes > maxFile) {
    reasons.push(`File is larger than your ${settings.maxFileMb} MB per-file limit.`);
  }
  if (env.freeBytes !== null) {
    const needed = minFree + (env.expectedBytes ?? 0);
    if (env.freeBytes < needed) {
      reasons.push(`Storage guard: keep ${settings.minFreeMb} MB free (only ${Math.floor(env.freeBytes / 1048576)} MB available).`);
    }
  }
  return { allowed: reasons.length === 0, reasons };
}

/** Offline Videos vertical feed: finished video items only (audio lives in STB Music / audio tab). */
export function buildOfflineFeed(tasks: readonly DownloadTask[], tab: MediaDomainTab = 'all'): DownloadTask[] {
  return tasks
    .filter((t) => t.status === 'done' && !t.audioOnly && t.localRef)
    .filter((t) => tab === 'all' || t.group === tab)
    .sort((a, b) => (b.finishedAt ?? b.updatedAt) - (a.finishedAt ?? a.updatedAt));
}

export function buildOfflineAudio(tasks: readonly DownloadTask[]): DownloadTask[] {
  return tasks
    .filter((t) => t.status === 'done' && t.audioOnly && t.localRef)
    .sort((a, b) => (b.finishedAt ?? b.updatedAt) - (a.finishedAt ?? a.updatedAt));
}

const GROUPS = new Set<MediaDomainGroup>(['tiktok', 'youtube', 'instagram', 'other']);
const STATUSES = new Set<DownloadStatus>(['queued', 'waiting-network', 'needs-extractor', 'downloading', 'processing', 'done', 'error', 'cancelled']);

export function sanitizeCaughtLinks(raw: unknown): CaughtLink[] {
  if (!Array.isArray(raw)) return [];
  const out: CaughtLink[] = [];
  const seen = new Set<string>();
  for (const item of raw.slice(0, MAX_CAUGHT_LINKS)) {
    if (!item || typeof item !== 'object') continue;
    const rebuilt = caughtLinkFromUrl(String((item as CaughtLink).url ?? ''), 'manual', Number((item as CaughtLink).caughtAt) || Date.now());
    if (!rebuilt || seen.has(rebuilt.dedupeKey)) continue;
    seen.add(rebuilt.dedupeKey);
    const original = item as CaughtLink;
    out.push({
      ...rebuilt,
      id: typeof original.id === 'string' && original.id.length < 80 ? original.id : rebuilt.id,
      source: ['clipboard', 'share', 'paste', 'manual'].includes(original.source) ? original.source : 'manual',
      title: typeof original.title === 'string' && original.title.trim() ? original.title.slice(0, 90) : rebuilt.title,
    });
  }
  return out;
}

export function sanitizeTasks(raw: unknown): DownloadTask[] {
  if (!Array.isArray(raw)) return [];
  const out: DownloadTask[] = [];
  for (const item of raw.slice(0, MAX_TASKS)) {
    if (!item || typeof item !== 'object') continue;
    const t = item as Partial<DownloadTask>;
    if (typeof t.id !== 'string' || typeof t.url !== 'string' || !/^https?:\/\//i.test(t.url)) continue;
    const group = GROUPS.has(t.group as MediaDomainGroup) ? t.group as MediaDomainGroup : 'other';
    out.push({
      id: t.id.slice(0, 80),
      linkId: typeof t.linkId === 'string' ? t.linkId : '',
      url: t.url,
      group,
      bucketKey: typeof t.bucketKey === 'string' ? t.bucketKey : `domain:${group}`,
      domainLabel: typeof t.domainLabel === 'string' ? t.domainLabel.slice(0, 80) : group,
      title: typeof t.title === 'string' ? t.title.slice(0, 90) : 'STB media',
      format: t.format === 'audio' ? 'audio' : 'mp4',
      outputExt: typeof t.outputExt === 'string' && /^[a-z0-9]{2,5}$/i.test(t.outputExt) ? t.outputExt.toLowerCase() : 'mp4',
      audioOnly: Boolean(t.audioOnly),
      status: STATUSES.has(t.status as DownloadStatus) ? t.status as DownloadStatus : 'queued',
      progress: typeof t.progress === 'number' ? Math.max(0, Math.min(1, t.progress)) : 0,
      receivedBytes: typeof t.receivedBytes === 'number' && t.receivedBytes > 0 ? t.receivedBytes : 0,
      totalBytes: typeof t.totalBytes === 'number' && t.totalBytes > 0 ? t.totalBytes : 0,
      error: typeof t.error === 'string' ? t.error.slice(0, 500) : null,
      createdAt: typeof t.createdAt === 'number' ? t.createdAt : Date.now(),
      updatedAt: typeof t.updatedAt === 'number' ? t.updatedAt : Date.now(),
      finishedAt: typeof t.finishedAt === 'number' ? t.finishedAt : null,
      engineJobId: typeof t.engineJobId === 'string' ? t.engineJobId : null,
      localRef: typeof t.localRef === 'string' ? t.localRef : null,
      playbackPath: typeof t.playbackPath === 'string' ? t.playbackPath : null,
      sizeBytes: typeof t.sizeBytes === 'number' && t.sizeBytes > 0 ? t.sizeBytes : 0,
      durationSec: typeof t.durationSec === 'number' ? t.durationSec : null,
    });
  }
  return out;
}

export function sanitizeDownloaderSettings(raw: unknown): DownloaderSettings {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_DOWNLOADER_SETTINGS };
  const v = raw as Partial<DownloaderSettings>;
  const mb = (n: unknown, fallback: number, min: number, max: number) => (typeof n === 'number' && Number.isFinite(n) ? Math.max(min, Math.min(max, Math.round(n))) : fallback);
  const dest = v.destination;
  const isSaf = dest?.kind === 'saf' && typeof dest.treeUri === 'string' && dest.treeUri.startsWith('content://');
  return {
    catcherEnabled: Boolean(v.catcherEnabled),
    autoDownload: Boolean(v.autoDownload),
    wifiOnly: typeof v.wifiOnly === 'boolean' ? v.wifiOnly : true,
    chargingOnly: Boolean(v.chargingOnly),
    minFreeMb: mb(v.minFreeMb, 512, 64, 8192),
    maxFileMb: mb(v.maxFileMb, 1024, 16, 8192),
    defaultFormat: v.defaultFormat === 'audio' ? 'audio' : 'mp4',
    destination: isSaf
      ? { kind: 'saf', treeUri: dest!.treeUri!, label: typeof dest!.label === 'string' ? dest!.label.slice(0, 120) : 'Chosen folder' }
      : { kind: 'stb-library', treeUri: null, label: 'STB Library (app storage)' },
  };
}
