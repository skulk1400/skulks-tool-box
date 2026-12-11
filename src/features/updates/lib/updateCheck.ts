import {
  isReleaseConfigured,
  normalizeReleaseManifest,
  resolveApkDownloadUrl,
  type ReleaseManifest,
} from '../../../config/release';
import { hasControlOrInvisibleChars } from '../../tools/lib/text';

export const STB_APP_ID = 'ke.skulks.toolbox';
export const UPDATE_CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000; // 6 hours
export const UPDATE_RETRY_FAILURE_MS = 30 * 60 * 1000; // 30 minutes after offline/error
export const UPDATE_SNOOZE_MS = 24 * 60 * 60 * 1000; // "Later" snoozes for 24 h, never forever
export const UPDATE_STATE_STORAGE_KEY = 'stb.updates.state.v1';

export interface RepoCoords { owner: string; repo: string }

export interface UpdateCandidate {
  versionName: string;
  /** Null when only a GitHub tag/body is available without a parseable versionCode or feed asset yet. */
  versionCode: number | null;
  tag: string | null;
  publishedAt: string | null;
  notes: string[];
  downloadUrl: string | null;
  htmlUrl: string | null;
  sha256: string | null;
  sizeBytes: number | null;
  /** CI attaches releases.json next to stb-release.apk; fetching it yields exact versionCode + notes. */
  feedAssetUrl: string | null;
  source: 'feed' | 'github';
}

export type UpdateCheckStatus = 'never' | 'ok' | 'offline' | 'error';

export interface UpdateCheckState {
  lastCheckedAt: number | null;
  lastStatus: UpdateCheckStatus;
  snoozedUntil: number;
  snoozedForCode: number | null;
  /** Once per app launch; the badge/banner remains visible even after the dialog is closed. */
  lastPromptedSession: string | null;
  lastSeenCode: number | null;
  lastKnownLatestCode: number | null;
  etagFeed: string | null;
  etagGithub: string | null;
}

export const DEFAULT_UPDATE_STATE: UpdateCheckState = {
  lastCheckedAt: null,
  lastStatus: 'never',
  snoozedUntil: 0,
  snoozedForCode: null,
  lastPromptedSession: null,
  lastSeenCode: null,
  lastKnownLatestCode: null,
  etagFeed: null,
  etagGithub: null,
};

const OWNER_RE = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?$/;
const REPO_RE = /^[A-Za-z0-9_.-]{1,100}$/;
const SHA256_RE = /^[a-f0-9]{64}$/i;
const MAX_NOTES = 12;

export function repoCoords(manifest: ReleaseManifest): RepoCoords | null {
  if (!isReleaseConfigured(manifest)) return null;
  const { owner, repo } = manifest.github;
  return { owner, repo };
}

export function githubLatestApiUrl(coords: RepoCoords): string | null {
  if (!OWNER_RE.test(coords.owner) || !REPO_RE.test(coords.repo) || coords.owner.includes('YOUR_')) return null;
  return `https://api.github.com/repos/${coords.owner}/${coords.repo}/releases/latest`;
}

function cleanNotes(notes: readonly unknown[]): string[] {
  return notes
    .filter((n): n is string => typeof n === 'string')
    .map((n) => n.replace(/^\s*[-*]\s+/, '').trim())
    .filter(Boolean)
    .slice(0, MAX_NOTES);
}

function cleanSemver(input: string): string {
  return input.trim().replace(/^refs\/tags\//, '').replace(/^v/i, '');
}

/** Strict semver-ish compare (numeric segments, pre-release ranks below release). */
export function compareVersionNames(a: string, b: string): number {
  const parse = (raw: string) => {
    const clean = cleanSemver(raw).split('+')[0] ?? '';
    const [core = '', pre = ''] = clean.split('-', 2);
    const nums = core.split('.').map((part) => (/^\d+$/.test(part) ? Number.parseInt(part, 10) : 0));
    while (nums.length < 3) nums.push(0);
    return { nums, pre };
  };
  const pa = parse(a);
  const pb = parse(b);
  for (let i = 0; i < 3; i++) {
    const diff = (pa.nums[i] ?? 0) - (pb.nums[i] ?? 0);
    if (diff !== 0) return diff > 0 ? 1 : -1;
  }
  if (pa.pre === pb.pre) return 0;
  if (!pa.pre) return 1;
  if (!pb.pre) return -1;
  return pa.pre.localeCompare(pb.pre, 'en', { numeric: true });
}

export function candidateFromManifest(rawManifest: unknown): UpdateCandidate | null {
  const manifest = normalizeReleaseManifest(rawManifest);
  if (manifest.appId !== STB_APP_ID || !isReleaseConfigured(manifest)) return null;
  const latest = manifest.latest;
  if (!latest.publishedAt || !Number.isInteger(latest.versionCode) || latest.versionCode < 1) return null;
  return {
    versionName: cleanSemver(latest.version),
    versionCode: latest.versionCode,
    tag: `v${cleanSemver(latest.version)}`,
    publishedAt: latest.publishedAt,
    notes: cleanNotes(latest.notes),
    downloadUrl: resolveApkDownloadUrl(manifest),
    htmlUrl: `https://github.com/${manifest.github.owner}/${manifest.github.repo}/releases/tag/v${cleanSemver(latest.version)}`,
    sha256: latest.sha256,
    sizeBytes: latest.sizeBytes,
    feedAssetUrl: null,
    source: 'feed',
  };
}

function assetBelongsToRepo(url: unknown, coords: RepoCoords, tag: string, fileName: string): url is string {
  if (typeof url !== 'string' || hasControlOrInvisibleChars(url)) return false;
  try {
    const parsed = new URL(url);
    const expected = `/${coords.owner}/${coords.repo}/releases/download/${encodeURIComponent(tag)}/${encodeURIComponent(fileName)}`;
    return parsed.protocol === 'https:'
      && parsed.hostname === 'github.com'
      && !parsed.username && !parsed.password
      && parsed.pathname === expected;
  } catch {
    return false;
  }
}

/** Parses GitHub REST /releases/latest. versionCode is only trusted from the release body or releases.json asset. */
export function candidateFromGithubLatest(raw: unknown, coords: RepoCoords): UpdateCandidate | null {
  if (!raw || typeof raw !== 'object' || !OWNER_RE.test(coords.owner) || !REPO_RE.test(coords.repo)) return null;
  const value = raw as Record<string, unknown>;
  const tag = typeof value.tag_name === 'string' ? value.tag_name.trim() : '';
  if (!tag || tag.length > 80 || hasControlOrInvisibleChars(tag)) return null;
  const draft = value.draft === true;
  const prerelease = value.prerelease === true;
  if (draft || prerelease) return null;
  const assets = Array.isArray(value.assets) ? value.assets as Array<Record<string, unknown>> : [];
  let feedAssetUrl: string | null = null;
  let downloadUrl: string | null = null;
  let sha256: string | null = null;
  let sizeBytes: number | null = null;
  for (const asset of assets) {
    const name = typeof asset.name === 'string' ? asset.name : '';
    if (name === 'releases.json' && assetBelongsToRepo(asset.browser_download_url, coords, tag, name)) {
      feedAssetUrl = asset.browser_download_url;
    }
    if (/^[A-Za-z0-9_.-]+\.apk$/.test(name) && assetBelongsToRepo(asset.browser_download_url, coords, tag, name)) {
      if (typeof asset.browser_download_url === 'string') downloadUrl = asset.browser_download_url;
      const digest = typeof asset.digest === 'string' ? asset.digest : '';
      const match = /^sha256:([a-f0-9]{64})$/i.exec(digest);
      if (match?.[1]) sha256 = match[1].toLowerCase();
      if (typeof asset.size === 'number' && asset.size > 0) sizeBytes = asset.size;
    }
  }
  const body = typeof value.body === 'string' ? value.body : '';
  const codeMatch = /\(versionCode\s+(\d{1,9})\)/i.exec(body);
  const parsedCode = codeMatch?.[1] ? Number.parseInt(codeMatch[1], 10) : null;
  const versionName = cleanSemver(typeof value.name === 'string' && value.name.trim()
    ? (/\d+\.\d+\.\d+(?:[-+][A-Za-z0-9.-]+)?/.exec(value.name)?.[0] ?? tag)
    : tag);
  const htmlUrl = typeof value.html_url === 'string'
    && value.html_url.startsWith(`https://github.com/${coords.owner}/${coords.repo}/releases/tag/`)
    ? value.html_url
    : `https://github.com/${coords.owner}/${coords.repo}/releases/tag/${encodeURIComponent(tag)}`;
  return {
    versionName,
    versionCode: parsedCode !== null && parsedCode > 0 ? parsedCode : null,
    tag,
    publishedAt: typeof value.published_at === 'string' ? value.published_at : null,
    notes: cleanNotes(body.split(/\r?\n/)),
    downloadUrl,
    htmlUrl,
    sha256,
    sizeBytes,
    feedAssetUrl,
    source: 'github',
  };
}

/** Picks the newer candidate; on equal versionCode keeps the richer feed metadata + GitHub URLs. */
export function preferCandidate(a: UpdateCandidate | null, b: UpdateCandidate | null): UpdateCandidate | null {
  if (!a) return b;
  if (!b) return a;
  const merge = (winner: UpdateCandidate, loser: UpdateCandidate): UpdateCandidate => ({
    ...winner,
    htmlUrl: winner.htmlUrl ?? loser.htmlUrl,
    feedAssetUrl: winner.feedAssetUrl ?? loser.feedAssetUrl,
    downloadUrl: winner.downloadUrl ?? loser.downloadUrl,
    sha256: winner.sha256 ?? loser.sha256,
    sizeBytes: winner.sizeBytes ?? loser.sizeBytes,
    notes: winner.notes.length ? winner.notes : loser.notes,
  });
  const ac = a.versionCode ?? -1;
  const bc = b.versionCode ?? -1;
  if (ac !== bc) return ac > bc ? merge(a, b) : merge(b, a);
  const semver = compareVersionNames(a.versionName, b.versionName);
  if (semver !== 0 && (a.versionCode === null || b.versionCode === null)) return semver > 0 ? merge(a, b) : merge(b, a);
  const score = (c: UpdateCandidate) => (c.sha256 ? 2 : 0) + (c.downloadUrl ? 2 : 0) + (c.notes.length ? 1 : 0) + (c.sizeBytes ? 1 : 0);
  return score(a) >= score(b) ? merge(a, b) : merge(b, a);
}

export function sanitizeUpdateCheckState(raw: unknown): UpdateCheckState {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_UPDATE_STATE };
  const v = raw as Partial<UpdateCheckState>;
  const numOrNull = (n: unknown) => (typeof n === 'number' && Number.isFinite(n) && n >= 0 ? n : null);
  const strOrNull = (s: unknown, max = 160) => (typeof s === 'string' && s.length <= max ? s : null);
  const status: UpdateCheckStatus = v.lastStatus === 'ok' || v.lastStatus === 'offline' || v.lastStatus === 'error' ? v.lastStatus : 'never';
  return {
    lastCheckedAt: numOrNull(v.lastCheckedAt),
    lastStatus: status,
    snoozedUntil: numOrNull(v.snoozedUntil) ?? 0,
    snoozedForCode: numOrNull(v.snoozedForCode),
    lastPromptedSession: strOrNull(v.lastPromptedSession, 80),
    lastSeenCode: numOrNull(v.lastSeenCode),
    lastKnownLatestCode: numOrNull(v.lastKnownLatestCode),
    etagFeed: strOrNull(v.etagFeed),
    etagGithub: strOrNull(v.etagGithub),
  };
}

export function shouldCheckForUpdate(state: UpdateCheckState, currentVersionCode: number, now: number): boolean {
  if (state.lastCheckedAt === null || state.lastStatus === 'never') return true;
  if (state.lastSeenCode !== currentVersionCode) return true; // just upgraded -> revalidate & clear stale prompt
  if (now < state.lastCheckedAt) return true; // clock moved backwards
  const interval = state.lastStatus === 'ok' ? UPDATE_CHECK_INTERVAL_MS : UPDATE_RETRY_FAILURE_MS;
  return now - state.lastCheckedAt >= interval;
}

export type UpdateAvailabilityReason = 'none' | 'up-to-date' | 'newer' | 'unverified-newer' | 'snoozed' | 'already-prompted';

export interface UpdateEvaluation {
  available: boolean;
  /** False only when comparing semver tag because versionCode is not yet known. */
  verifiedCode: boolean;
  shouldPrompt: boolean;
  reason: UpdateAvailabilityReason;
  /** Numeric code used for snooze bookkeeping (null for unverified semver-only candidates). */
  effectiveCode: number | null;
  candidate: UpdateCandidate | null;
}

export function evaluateUpdatePrompt(args: {
  candidate: UpdateCandidate | null;
  currentVersionCode: number;
  currentVersionName: string;
  state: UpdateCheckState;
  now: number;
  sessionId: string;
}): UpdateEvaluation {
  const { candidate, currentVersionCode, currentVersionName, state, now, sessionId } = args;
  const base = { candidate, effectiveCode: candidate?.versionCode ?? null };
  if (!candidate) return { ...base, available: false, verifiedCode: true, shouldPrompt: false, reason: 'none' };
  const verifiedCode = candidate.versionCode !== null;
  const available = verifiedCode
    ? (candidate.versionCode as number) > currentVersionCode
    : compareVersionNames(candidate.versionName, currentVersionName) > 0;
  if (!available) return { ...base, available: false, verifiedCode, shouldPrompt: false, reason: 'up-to-date' };
  const snoozed = state.snoozedForCode === base.effectiveCode && now < state.snoozedUntil;
  if (snoozed) return { ...base, available: true, verifiedCode, shouldPrompt: false, reason: 'snoozed' };
  if (state.lastPromptedSession === sessionId) {
    return { ...base, available: true, verifiedCode, shouldPrompt: false, reason: 'already-prompted' };
  }
  return {
    ...base,
    available: true,
    verifiedCode,
    shouldPrompt: true,
    reason: verifiedCode ? 'newer' : 'unverified-newer',
  };
}

export function markCheckResult(
  state: UpdateCheckState,
  args: { status: UpdateCheckStatus; now: number; currentVersionCode: number; candidate?: UpdateCandidate | null; etagFeed?: string | null; etagGithub?: string | null },
): UpdateCheckState {
  const next: UpdateCheckState = {
    ...state,
    lastCheckedAt: args.now,
    lastStatus: args.status,
    lastSeenCode: args.currentVersionCode,
  };
  if (args.etagFeed !== undefined) next.etagFeed = args.etagFeed;
  if (args.etagGithub !== undefined) next.etagGithub = args.etagGithub;
  const code = args.candidate?.versionCode;
  if (args.status === 'ok' && code) {
    next.lastKnownLatestCode = Math.max(state.lastKnownLatestCode ?? 0, code);
    if (code <= args.currentVersionCode) {
      next.snoozedUntil = 0;
      next.snoozedForCode = null;
    } else if (state.snoozedForCode !== null && code > state.snoozedForCode) {
      next.snoozedUntil = 0; // an even newer build clears the old snooze
      next.snoozedForCode = null;
    }
  }
  return next;
}

export function snoozeUpdate(state: UpdateCheckState, candidate: UpdateCandidate, now: number): UpdateCheckState {
  return { ...state, snoozedUntil: now + UPDATE_SNOOZE_MS, snoozedForCode: candidate.versionCode };
}

export function markPrompted(state: UpdateCheckState, sessionId: string): UpdateCheckState {
  return { ...state, lastPromptedSession: sessionId };
}

export type FetchJsonResult =
  | { status: 'ok'; json: unknown; etag: string | null }
  | { status: 'not-modified'; etag: string | null }
  | { status: 'offline' | 'http-error'; httpStatus?: number };

/** Network helper that never disguises an offline failure as "you're up to date". */
export async function fetchJsonChecked(
  url: string,
  args: { timeoutMs?: number; etag?: string | null; signal?: AbortSignal } = {},
): Promise<FetchJsonResult> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return { status: 'offline' };
  const controller = new AbortController();
  const timeoutMs = args.timeoutMs ?? 9000;
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const outer = args.signal;
  const onOuterAbort = () => controller.abort();
  outer?.addEventListener('abort', onOuterAbort, { once: true });
  try {
    const headers: Record<string, string> = { Accept: 'application/json' };
    if (args.etag) headers['If-None-Match'] = args.etag;
    const response = await fetch(url, { cache: 'no-store', headers, signal: controller.signal });
    const etag = response.headers.get('ETag');
    if (response.status === 304) return { status: 'not-modified', etag: etag ?? args.etag ?? null };
    if (!response.ok) return { status: 'http-error', httpStatus: response.status };
    const json: unknown = await response.json();
    return { status: 'ok', json, etag };
  } catch {
    return { status: 'offline' };
  } finally {
    clearTimeout(timer);
    outer?.removeEventListener('abort', onOuterAbort);
  }
}

export function parseApkSha256Sidecar(text: string): string | null {
  const match = /^\s*([a-f0-9]{64})\s+(?:\*\s*)?([A-Za-z0-9_.-]+\.apk)\s*$/im.exec(text);
  return match?.[1] && SHA256_RE.test(match[1]) ? match[1].toLowerCase() : null;
}
