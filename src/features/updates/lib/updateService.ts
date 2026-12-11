import bundledFeed from '../../../../public/releases.json';
import { isReleaseConfigured, normalizeReleaseManifest } from '../../../config/release';
import { resolveRepoCoords } from '../../../config/updateChannel';
import type { RepoCoords } from './updateCheck';
import {
  candidateFromGithubLatest,
  candidateFromManifest,
  fetchJsonChecked,
  preferCandidate,
  type UpdateCandidate,
} from './updateCheck';

export type { RepoCoords };

export interface UpdateResolution {
  candidate: UpdateCandidate | null;
  status: 'ok' | 'offline' | 'error';
  detail: string;
}

type FetchJson = typeof fetchJsonChecked;

/** Re-validates a persisted candidate before trusting it on an offline cold start. */
export function sanitizeUpdateCandidate(raw: unknown): UpdateCandidate | null {
  if (!raw || typeof raw !== 'object') return null;
  const c = raw as Partial<UpdateCandidate>;
  if (typeof c.versionName !== 'string' || !/^\d+\.\d+\.\d+/.test(c.versionName)) return null;
  const code = typeof c.versionCode === 'number' && Number.isInteger(c.versionCode) && c.versionCode > 0 ? c.versionCode : null;
  const str = (v: unknown) => (typeof v === 'string' && v.length < 2048 ? v : null);
  const trustedApk = (v: unknown): string | null => {
    if (typeof v !== 'string') return null;
    try {
      const u = new URL(v);
      const okPath = /^\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+\/releases\/download\/[^/]+\/[A-Za-z0-9_.-]+\.apk$/.test(u.pathname)
        || /^\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+\/releases\/latest\/download\/[A-Za-z0-9_.-]+\.apk$/.test(u.pathname);
      return u.protocol === 'https:' && u.hostname === 'github.com' && !u.username && !u.password && okPath ? u.toString() : null;
    } catch { return null; }
  };
  const trustedFeed = (v: unknown): string | null => {
    if (typeof v !== 'string') return null;
    try {
      const u = new URL(v);
      return u.protocol === 'https:' && u.hostname === 'github.com' && u.pathname.endsWith('/releases.json') ? u.toString() : null;
    } catch { return null; }
  };
  return {
    versionName: c.versionName,
    versionCode: code,
    tag: str(c.tag),
    publishedAt: str(c.publishedAt),
    notes: Array.isArray(c.notes) ? c.notes.filter((n): n is string => typeof n === 'string').map((n) => n.slice(0, 400)).slice(0, 12) : [],
    downloadUrl: trustedApk(c.downloadUrl),
    htmlUrl: typeof c.htmlUrl === 'string' && c.htmlUrl.startsWith('https://github.com/') ? c.htmlUrl : null,
    sha256: typeof c.sha256 === 'string' && /^[a-f0-9]{64}$/i.test(c.sha256) ? c.sha256.toLowerCase() : null,
    sizeBytes: typeof c.sizeBytes === 'number' && c.sizeBytes > 0 ? c.sizeBytes : null,
    feedAssetUrl: trustedFeed(c.feedAssetUrl),
    source: c.source === 'feed' ? 'feed' : 'github',
  };
}

/**
 * Checks the live web feed (web only) AND GitHub latest, then enriches GitHub with its pinned
 * releases.json asset when versionCode is unknown or newer than the web feed. Never returns
 * "up to date" when every source failed.
 */
export async function resolveLatestUpdate(args: {
  isNative: boolean;
  coords?: RepoCoords | null;
  fetchJson?: FetchJson;
  signal?: AbortSignal;
}): Promise<UpdateResolution> {
  const fetchJson = args.fetchJson ?? fetchJsonChecked;
  const manifest = normalizeReleaseManifest(bundledFeed);
  let coords = args.coords !== undefined ? args.coords : resolveRepoCoords(manifest);
  let webCandidate: UpdateCandidate | null = null;
  let ghCandidate: UpdateCandidate | null = null;
  let enriched: UpdateCandidate | null = null;
  let successes = 0;
  let sawOffline = false;
  let sawHttpError = false;

  const track = (r: Awaited<ReturnType<FetchJson>>): boolean => {
    if (r.status === 'ok' || r.status === 'not-modified') { successes++; return true; }
    if (r.status === 'offline') sawOffline = true;
    else sawHttpError = true;
    return false;
  };

  if (!args.isNative) {
    const r = await fetchJson('/releases.json', { signal: args.signal });
    if (track(r) && r.status === 'ok') {
      webCandidate = candidateFromManifest(r.json);
      if (!coords) {
        const live = normalizeReleaseManifest(r.json);
        if (isReleaseConfigured(live)) coords = { owner: live.github.owner, repo: live.github.repo };
      }
    }
  }
  if (coords) {
    const activeCoords = coords;
    const r = await fetchJson(`https://api.github.com/repos/${activeCoords.owner}/${activeCoords.repo}/releases/latest`, { signal: args.signal });
    if (track(r) && r.status === 'ok') ghCandidate = candidateFromGithubLatest(r.json, activeCoords);
  }

  const gh = ghCandidate as UpdateCandidate | null;
  const web = webCandidate as UpdateCandidate | null;
  if (gh?.feedAssetUrl) {
    const webCode = web?.versionCode ?? -1;
    const ghCode = gh.versionCode ?? Number.MAX_SAFE_INTEGER;
    if (gh.versionCode === null || ghCode > webCode) {
      const r = await fetchJson(gh.feedAssetUrl, { signal: args.signal });
      if (track(r) && r.status === 'ok') {
        const parsed = candidateFromManifest(r.json);
        // Only accept the asset for the exact tag GitHub advertised (prevents cross-tag mixups).
        if (parsed && parsed.tag === gh.tag) enriched = parsed;
      }
    }
  }

  const candidate = preferCandidate(web, preferCandidate(gh, enriched));
  if (successes > 0) {
    return {
      candidate,
      status: 'ok',
      detail: candidate
        ? `Latest published release: v${candidate.versionName}${candidate.versionCode ? ` (code ${candidate.versionCode})` : ''}.`
        : 'Connected to the release channel; no published STB release is available yet.',
    };
  }
  if (sawOffline && !sawHttpError) {
    return { candidate: null, status: 'offline', detail: 'You appear to be offline. STB will retry automatically — this does not mean you are up to date.' };
  }
  return {
    candidate: null,
    status: 'error',
    detail: coords
      ? 'Could not reach the release feed or GitHub Releases right now. STB will retry; check back later.'
      : 'Release channel is not configured in this local build (set VITE_STB_GITHUB_REPO=owner/repo).',
  };
}
