import { useCallback, useEffect, useState } from 'react';
import { Capacitor } from '@capacitor/core';
import { Check, Copy, Download, ExternalLink, FileJson, Hash, LoaderCircle, RefreshCw, ShieldAlert, Smartphone } from 'lucide-react';
import { StbMark } from '../brand/StbLogo';
import { GitHubIcon } from '../components/GitHubIcon';
import {
  fetchReleaseManifest,
  githubReleasesUrl,
  githubRepoUrl,
  isReleaseConfigured,
  resolveApkDownloadUrl,
  type ReleaseManifest,
} from '../config/release';
import version from '../../stb.version.json';

export function DownloadPage() {
  const [manifest, setManifest] = useState<ReleaseManifest | null>(null);
  const [loading, setLoading] = useState(true);
  const [copied, setCopied] = useState<'sha' | 'ps' | null>(null);
  const native = Capacitor.isNativePlatform();

  const load = useCallback((signal?: AbortSignal) => {
    setLoading(true);
    void fetchReleaseManifest(signal)
      .then(setManifest)
      .catch(() => undefined)
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    load(controller.signal);
    return () => controller.abort();
  }, [load]);

  const latest = manifest?.latest;
  const apkUrl = manifest ? resolveApkDownloadUrl(manifest) : null;
  const published = Boolean(apkUrl && latest?.publishedAt);
  const configured = Boolean(manifest && isReleaseConfigured(manifest));
  const releasesUrl = manifest ? githubReleasesUrl(manifest) : null;
  const repoUrl = manifest ? githubRepoUrl(manifest) : null;
  const assetName = latest?.assetName ?? 'stb-release.apk';
  const psCommand = published && apkUrl
    ? `$p = Join-Path $env:TEMP "${assetName}"; Invoke-WebRequest -Uri "${apkUrl}" -OutFile $p; (Get-FileHash $p -Algorithm SHA256).Hash.ToLower()`
    : 'Get-FileHash "$HOME\\Downloads\\stb-release.apk" -Algorithm SHA256';

  const copy = (text: string, kind: 'sha' | 'ps') => {
    void navigator.clipboard?.writeText(text).then(() => {
      setCopied(kind);
      window.setTimeout(() => setCopied(null), 2000);
    });
  };

  return (
    <div className="page download-page">
      <header className="download-hero">
        <div className="download-mark"><StbMark size={78} /></div>
        <div>
          <span className="eyebrow"><Smartphone size={13} /> ANDROID · CAPACITOR 9 · {latest?.minAndroid ?? 'Android 8.0 (API 26)'}+</span>
          <h1>Put the toolbox on your phone.</h1>
          <p>
            Everyday tools (Documents, Quick Convert, Link Scanner, Focus & Clip Inbox), native Media3 playback with lock-screen controls, and This Phone inspection—one React codebase. Save & share use Android’s system sheets with zero extra permissions.
          </p>
          <div className="button-row">
            {published && apkUrl ? (
              <a className="button button-primary button-large" href={apkUrl} target="_blank" rel="noreferrer">
                <Download size={18} /> Download {assetName}
              </a>
            ) : releasesUrl ? (
              <a className="button button-secondary button-large" href={releasesUrl} target="_blank" rel="noreferrer">
                <GitHubIcon size={18} /> Open GitHub Releases
              </a>
            ) : (
              <button type="button" className="button button-secondary button-large" disabled>
                {loading ? <LoaderCircle size={18} className="spin-slow" /> : <GitHubIcon size={18} />}
                {loading ? 'Checking releases…' : 'Release feed not connected yet'}
              </button>
            )}
            <button type="button" className="button button-ghost button-large" onClick={() => load()} disabled={loading}>
              <RefreshCw size={16} /> Refresh feed
            </button>
          </div>
        </div>
      </header>

      <section className="release-facts">
        <div><span>Channel</span><strong>{configured ? 'GitHub Releases (public)' : 'Awaiting repository'}</strong></div>
        <div><span>App version</span><strong>v{latest?.version ?? version.versionName}</strong></div>
        <div><span>versionCode</span><strong>{latest?.versionCode ?? version.versionCode}</strong></div>
        <div><span>Package ID</span><strong className="mono">{manifest?.appId ?? version.appId}</strong></div>
        <div><span>Minimum Android</span><strong>{latest?.minAndroid ?? 'Android 8.0 (API 26)'}</strong></div>
        <div><span>Hosted by</span><strong>{configured ? 'GitHub Release asset' : 'Not yet published'}</strong></div>
      </section>

      {native && (
        <div className="inline-alert alert-info">
          You are already inside the native app. To install an update over an existing install, Android requires a higher <code>versionCode</code> and a matching signing key (a debug APK cannot overwrite a release-signed APK without uninstalling).
        </div>
      )}

      {!published && (
        <section className="tool-card release-placeholder">
          <div className="card-header split">
            <div>
              <span className="eyebrow"><GitHubIcon size={13} /> VERSIONED RELEASE FEED</span>
              <h2>Connect GitHub Releases to light up this button</h2>
            </div>
            <span className={`status-badge ${configured ? 'ok' : 'pending'}`}>
              {configured ? 'Repo set · no published APK yet' : 'Awaiting repo config'}
            </span>
          </div>
          <p>
            <code>public/releases.json</code> revalidates on Vercel (<code>max-age=0, must-revalidate</code>), is fetched with <code>no-store</code>, and bypasses the service worker. The included GitHub Action builds the Android APK, uploads it to a tagged Release, records its size and SHA-256, and updates <code>public/releases.json</code> so Vercel redeploys with the new download URL.
          </p>
          <ol className="step-list">
            <li><strong>Set your repository once:</strong> run <code>node scripts/release-manifest.mjs --configure-only --repo &lt;owner&gt;/&lt;repo&gt;</code> (writes <code>public/releases.json</code> with <code>configured: true</code>). After the first publish, CI owns this file—don’t hand-edit it for releases.</li>
            <li><strong>Push to GitHub</strong> and run <code>Build Android APK &amp; publish release</code> (Actions → Run workflow; untick <code>publish</code> for a dry run), or push a <code>v{version.versionName}</code>-style tag matching <code>stb.version.json</code>.</li>
            <li><strong>Verify SHA-256</strong> below after downloading, then allow “Install unknown apps” for your browser/file manager when Android asks.</li>
          </ol>
          {repoUrl && <a className="text-link" href={repoUrl} target="_blank" rel="noreferrer">{repoUrl} <ExternalLink size={12} /></a>}
          <pre className="code-block">{JSON.stringify(manifest ?? { productName: 'Skulks Tool Box', github: { owner: 'YOUR_GITHUB_USERNAME', repo: 'skulks-tool-box', configured: false } }, null, 2)}</pre>
        </section>
      )}

      {published && latest?.notes?.length ? (
        <section className="tool-card">
          <div className="card-header"><span className="eyebrow">RELEASE NOTES · v{latest.version}</span><h2>What’s in this build</h2></div>
          <ul className="check-list">{latest.notes.map((note) => <li key={note}>{note}</li>)}</ul>
        </section>
      ) : null}

      <section className="tool-card">
        <div className="card-header">
          <span className="eyebrow"><Hash size={13} /> INTEGRITY</span>
          <h2>Verify the APK before installing</h2>
        </div>
        <div className="hash-box">
          <span>SHA-256</span>
          <code>{latest?.sha256 ?? 'Published automatically when the first GitHub Release APK is built'}</code>
          {latest?.sha256 && (
            <button type="button" className="icon-button" onClick={() => copy(latest.sha256!, 'sha')} aria-label="Copy SHA-256">
              {copied === 'sha' ? <Check size={16} className="text-accent" /> : <Copy size={16} />}
            </button>
          )}
        </div>
        <p className="field-hint">
          {latest?.sizeBytes ? `Asset size: ${(latest.sizeBytes / 1048576).toFixed(2)} MiB` : 'Size appears here automatically from the release workflow.'}
          {latest?.publishedAt ? ` · Published ${new Date(latest.publishedAt).toLocaleString()}` : ''}
        </p>
        <div className="copy-command">
          <code>{psCommand}</code>
          <button type="button" className="button button-ghost button-small" onClick={() => copy(psCommand, 'ps')}>
            {copied === 'ps' ? <Check size={14} /> : <Copy size={14} />} Copy PowerShell check
          </button>
        </div>
        <div className="button-row">
          <a className="text-link" href="/releases.json" target="_blank" rel="noreferrer"><FileJson size={14} /> Raw /releases.json <ExternalLink size={12} /></a>
          {releasesUrl && <a className="text-link" href={releasesUrl} target="_blank" rel="noreferrer">All releases <ExternalLink size={12} /></a>}
        </div>
        <details className="play-protect-note">
          <summary><ShieldAlert size={14} /> Seeing “app might be harmful” / unknown developer?</summary>
          <div>
            <p>
              Sideloaded APKs from a new signing certificate often trigger a Play Protect <strong>reputation warning</strong> (for example, “Play Protect doesn’t recognize this app’s developer” or “this app might be harmful”). That is different from a <strong>“Harmful app blocked”</strong> alert naming a malware family.
            </p>
            <p>
              Keep Play Protect <strong>on</strong>. Check that the download came from this GitHub repo and matches the SHA-256 above; if you built STB yourself and choose to proceed, use <strong>More details → Install anyway</strong>. Re-installs signed with the same key build reputation over time; switching keys resets it. If Play Protect ever reports a specific detection on a clean CI build, stop and appeal it as a false positive rather than disabling protection.
            </p>
          </div>
        </details>
      </section>

      <section className="tool-card">
        <div className="card-header">
          <span className="eyebrow"><ShieldAlert size={13} /> HONEST PERMISSIONS</span>
          <h2>What the APK can and cannot do</h2>
        </div>
        <div className="permission-grid">
          <div><strong>Music & audio</strong><p>Only requested when you tap “Scan this phone’s music” (Android 13+: <code>READ_MEDIA_AUDIO</code>; through Android 12L: <code>READ_EXTERNAL_STORAGE</code>). File/folder picking uses the system picker without broad access.</p></div>
          <div><strong>Media playback service</strong><p>Runs a foreground <code>mediaPlayback</code> service with a visible notification while audio plays in the background.</p></div>
          <div><strong>Notifications</strong><p>Android 13+ asks separately so media controls can appear reliably. Audio files are never uploaded.</p></div>
          <div><strong>Utilities, save & share</strong><p>Documents, Quick Convert, Link Scanner, Focus and Clip Inbox add <strong>zero</strong> manifest permissions. Saving uses Android’s file picker (SAF), sharing uses the system sheet, clipboard reads happen only when you tap, and Share → STB accepts plain text into Clip Inbox.</p></div>
          <div><strong>This Phone</strong><p>Read-only hardware/storage/battery report plus system settings deep links (including Do Not Disturb). Never reads IMEI, serial, ICCID, MAC address or phone number.</p></div>
          <div><strong>No Spotify catalog</strong><p>STB plays local files you own or have on device. It does not decrypt Spotify streams or apply EQ/crossfade to DRM-protected audio.</p></div>
        </div>
      </section>
    </div>
  );
}
