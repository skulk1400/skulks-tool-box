export interface ReleaseManifest {
  schemaVersion: 1;
  appId: string;
  productName: string;
  github: {
    owner: string;
    repo: string;
    configured: boolean;
  };
  latest: {
    version: string;
    versionCode: number;
    publishedAt: string | null;
    minAndroid: string;
    assetName: string;
    downloadUrl: string | null;
    sha256: string | null;
    sizeBytes: number | null;
    notes: string[];
  };
}

export const FALLBACK_RELEASE_MANIFEST: ReleaseManifest = {
  schemaVersion: 1,
  appId: 'ke.skulks.toolbox',
  productName: 'Skulks Tool Box',
  github: { owner: 'YOUR_GITHUB_USERNAME', repo: 'skulks-tool-box', configured: false },
  latest: {
    version: '0.1.0',
    versionCode: 1,
    publishedAt: null,
    minAndroid: 'Android 8.0 (API 26)',
    assetName: 'stb-release.apk',
    downloadUrl: null,
    sha256: null,
    sizeBytes: null,
    notes: ['Local Music library, playlists, 10-band EQ and crossfade.', 'This Phone hardware report and Android settings shortcuts.'],
  },
};

const OWNER_RE = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?$/;
const REPO_RE = /^[A-Za-z0-9_.-]{1,100}$/;
const ASSET_RE = /^[A-Za-z0-9_.-]+\.apk$/;

export function isReleaseConfigured(manifest: ReleaseManifest): boolean {
  return Boolean(
    manifest.github.configured
      && OWNER_RE.test(manifest.github.owner)
      && REPO_RE.test(manifest.github.repo)
      && !manifest.github.owner.includes('YOUR_'),
  );
}

export function githubRepoUrl(manifest: ReleaseManifest): string | null {
  return isReleaseConfigured(manifest) ? `https://github.com/${manifest.github.owner}/${manifest.github.repo}` : null;
}

export function githubReleasesUrl(manifest: ReleaseManifest): string | null {
  const repo = githubRepoUrl(manifest);
  return repo ? `${repo}/releases` : null;
}

export function resolveApkDownloadUrl(manifest: ReleaseManifest): string | null {
  if (!isReleaseConfigured(manifest)) return null;
  if (manifest.latest.downloadUrl) {
    try {
      const parsed = new URL(manifest.latest.downloadUrl);
      const trustedHost = parsed.hostname === 'github.com' || parsed.hostname.endsWith('.githubusercontent.com');
      if (parsed.protocol === 'https:' && trustedHost && !parsed.username && !parsed.password && parsed.pathname.endsWith('.apk')) {
        return parsed.toString();
      }
    } catch {
      // Fall through to null: never silently substitute a different URL for a tampered explicit URL.
    }
    return null;
  }
  if (!ASSET_RE.test(manifest.latest.assetName)) return null;
  return `https://github.com/${manifest.github.owner}/${manifest.github.repo}/releases/latest/download/${encodeURIComponent(manifest.latest.assetName)}`;
}

export function normalizeReleaseManifest(raw: unknown): ReleaseManifest {
  if (!raw || typeof raw !== 'object') return FALLBACK_RELEASE_MANIFEST;
  const value = raw as Partial<ReleaseManifest>;
  const latest = value.latest ?? FALLBACK_RELEASE_MANIFEST.latest;
  const github = value.github ?? FALLBACK_RELEASE_MANIFEST.github;
  return {
    schemaVersion: 1,
    appId: typeof value.appId === 'string' ? value.appId : FALLBACK_RELEASE_MANIFEST.appId,
    productName: typeof value.productName === 'string' ? value.productName : FALLBACK_RELEASE_MANIFEST.productName,
    github: {
      owner: typeof github.owner === 'string' ? github.owner : '',
      repo: typeof github.repo === 'string' ? github.repo : 'skulks-tool-box',
      configured: Boolean(github.configured),
    },
    latest: {
      version: typeof latest.version === 'string' ? latest.version : FALLBACK_RELEASE_MANIFEST.latest.version,
      versionCode: typeof latest.versionCode === 'number' ? latest.versionCode : 1,
      publishedAt: typeof latest.publishedAt === 'string' ? latest.publishedAt : null,
      minAndroid: typeof latest.minAndroid === 'string' ? latest.minAndroid : 'Android 8.0 (API 26)',
      assetName: typeof latest.assetName === 'string' ? latest.assetName : 'stb-release.apk',
      downloadUrl: typeof latest.downloadUrl === 'string' ? latest.downloadUrl : null,
      sha256: typeof latest.sha256 === 'string' && /^[a-f0-9]{64}$/i.test(latest.sha256) ? latest.sha256.toLowerCase() : null,
      sizeBytes: typeof latest.sizeBytes === 'number' && latest.sizeBytes > 0 ? latest.sizeBytes : null,
      notes: Array.isArray(latest.notes) ? latest.notes.filter((note): note is string => typeof note === 'string').slice(0, 10) : [],
    },
  };
}

export async function fetchReleaseManifest(signal?: AbortSignal): Promise<ReleaseManifest> {
  try {
    const response = await fetch('/releases.json', { cache: 'no-store', signal });
    if (!response.ok) return FALLBACK_RELEASE_MANIFEST;
    return normalizeReleaseManifest(await response.json());
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') throw error;
    return FALLBACK_RELEASE_MANIFEST;
  }
}
