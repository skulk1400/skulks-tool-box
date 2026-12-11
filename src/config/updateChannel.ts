import { isReleaseConfigured, type ReleaseManifest } from './release';
import type { RepoCoords } from '../features/updates/lib/updateCheck';

const OWNER_RE = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?$/;
const REPO_RE = /^[A-Za-z0-9_.-]{1,100}$/;

/**
 * CI injects VITE_STB_GITHUB_REPO=${{ github.repository }} into web & Android builds because the
 * signed APK is compiled before CI generates public/releases.json. Forks automatically track their
 * own repo; local dev without the env var falls back to a configured /releases.json.
 */
export function parseRepoSlug(raw: string | undefined | null): RepoCoords | null {
  if (!raw) return null;
  const match = /^([^/\s]+)\/([^/\s]+)$/.exec(raw.trim());
  if (!match) return null;
  const owner = match[1] ?? '';
  const repo = (match[2] ?? '').replace(/\.git$/, '');
  if (!OWNER_RE.test(owner) || !REPO_RE.test(repo) || owner.includes('YOUR_')) return null;
  return { owner, repo };
}

export function resolveRepoCoords(manifest?: ReleaseManifest | null, envSlug?: string | null): RepoCoords | null {
  const slug = envSlug !== undefined ? envSlug : (import.meta.env.VITE_STB_GITHUB_REPO as string | undefined);
  const fromEnv = parseRepoSlug(slug);
  if (fromEnv) return fromEnv;
  if (manifest && isReleaseConfigured(manifest)) return { owner: manifest.github.owner, repo: manifest.github.repo };
  return null;
}
