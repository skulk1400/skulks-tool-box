import { useEffect, useRef, useState } from 'react';
import { Capacitor } from '@capacitor/core';
import { Check, ChevronDown, ChevronUp, Clock3, Copy, ExternalLink, RefreshCw, ShieldCheck, Sparkles } from 'lucide-react';
import version from '../../../../stb.version.json';
import { formatBytesAuto } from '../../phone/lib/webProbe';
import { copyPlainText, openExternalHttpUrl } from '../../tools/lib/io';
import { useUpdates } from '../state/UpdateContext';

function phaseLabel(phase: string | undefined): string {
  switch (phase) {
    case 'downloading': return 'Downloading signed APK…';
    case 'verifying': return 'Verifying SHA-256…';
    case 'cached': return 'Verified APK ready';
    case 'needs-permission': return 'Allow installs, then tap Update';
    case 'installing': return 'Opening Android installer…';
    default: return 'Preparing update…';
  }
}

export function UpdateDialog() {
  const {
    dialogOpen, closeDialog, later, candidate, applyUpdate, install, installError, checking,
  } = useUpdates();
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const panelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!dialogOpen) return;
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') closeDialog(); };
    const onNativeBack = () => closeDialog();
    window.addEventListener('keydown', onKey);
    window.addEventListener('stb:close-modal', onNativeBack);
    panelRef.current?.focus();
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('stb:close-modal', onNativeBack);
    };
  }, [dialogOpen, closeDialog]);

  if (!dialogOpen || !candidate) return null;
  const isNative = Capacitor.isNativePlatform();
  const busy = checking || (install !== null && install.phase !== 'needs-permission');
  const canNativeInstall = candidate.downloadUrl !== null && candidate.sha256 !== null;
  const primaryLabel = isNative && !canNativeInstall ? 'Open release' : 'Update';
  const progressPct = install && install.totalBytes > 0
    ? Math.min(100, Math.round((install.receivedBytes / install.totalBytes) * 100))
    : null;

  const onPrimary = async () => {
    if (isNative && !canNativeInstall) {
      if (candidate.htmlUrl) await openExternalHttpUrl(candidate.htmlUrl);
      return;
    }
    await applyUpdate();
  };

  return (
    <div className="modal-backdrop update-backdrop" data-modal-open="true" role="presentation">
      <div
        ref={panelRef}
        className="modal-panel update-panel"
        role="dialog"
        aria-modal="true"
        aria-labelledby="stb-update-title"
        tabIndex={-1}
      >
        <div className="modal-header">
          <div className="update-title-wrap">
            <span className="update-spark"><Sparkles size={20} /></span>
            <div>
              <h2 id="stb-update-title">New version available</h2>
              <p>v{version.versionName} → <strong>v{candidate.versionName}</strong>{candidate.versionCode ? ` · code ${candidate.versionCode}` : ''}</p>
            </div>
          </div>
          <button type="button" className="icon-button" aria-label="Close update popup (reminds again next launch)" onClick={closeDialog}>×</button>
        </div>

        <div className="modal-body">
          {candidate.notes.length > 0 && (
            <ul className="update-notes">
              {(detailsOpen ? candidate.notes : candidate.notes.slice(0, 3)).map((note, i) => (
                <li key={`${i}-${note.slice(0, 24)}`}><Check size={14} /> <span>{note}</span></li>
              ))}
            </ul>
          )}

          {install && (
            <div className="update-progress" role="status" aria-live="polite">
              <div className="update-progress-top">
                <strong>{phaseLabel(install.phase)}</strong>
                <span>{progressPct !== null ? `${progressPct}%` : formatBytesAuto(install.receivedBytes)}</span>
              </div>
              <div className="update-progress-track">
                <div className="update-progress-fill" style={{ width: `${progressPct ?? (install.phase === 'downloading' ? 12 : 100)}%` }} />
              </div>
              {(install.phase === 'verifying' || install.phase === 'cached' || install.phase === 'installing' || install.phase === 'needs-permission') && (
                <small className="update-verified"><ShieldCheck size={13} /> SHA-256 verified · same STB signing key required by Android</small>
              )}
            </div>
          )}

          {installError && <p className="update-error" role="alert">{installError}</p>}
          {isNative && !canNativeInstall && (
            <p className="field-hint">This release has not published a SHA-256 yet, so STB opens the official GitHub page instead of installing unverified bytes.</p>
          )}

          {detailsOpen && (
            <dl className="spec-list compact update-specs">
              <div><dt>Size</dt><dd>{candidate.sizeBytes ? formatBytesAuto(candidate.sizeBytes) : 'Shown on release page'}</dd></div>
              <div><dt>Published</dt><dd>{candidate.publishedAt ? new Date(candidate.publishedAt).toLocaleString() : '—'}</dd></div>
              <div><dt>Source</dt><dd>{candidate.source === 'feed' ? 'STB release feed + GitHub' : 'GitHub Releases'}</dd></div>
              <div>
                <dt>SHA-256</dt>
                <dd className="mono update-sha">
                  <span>{candidate.sha256 ?? 'Not published yet'}</span>
                  {candidate.sha256 && (
                    <button
                      type="button"
                      className="icon-button"
                      aria-label="Copy APK SHA-256"
                      onClick={() => void copyPlainText(candidate.sha256!, 'APK SHA-256').then(() => { setCopied(true); window.setTimeout(() => setCopied(false), 1500); })}
                    >
                      {copied ? <Check size={14} /> : <Copy size={14} />}
                    </button>
                  )}
                </dd>
              </div>
              {candidate.htmlUrl && (
                <div>
                  <dt>Release page</dt>
                  <dd>
                    <button type="button" className="text-link" onClick={() => void openExternalHttpUrl(candidate.htmlUrl!)}>
                      <ExternalLink size={13} /> GitHub release notes
                    </button>
                  </dd>
                </div>
              )}
            </dl>
          )}

          <p className="update-later-note"><Clock3 size={12} /> Later reminds you in 24 hours. Closing still keeps the update badge.</p>
        </div>

        <div className="modal-footer update-footer">
          <button type="button" className="button button-primary update-cta" disabled={busy} onClick={() => void onPrimary()}>
            {busy && install?.phase === 'downloading' ? <RefreshCw size={16} className="spin" /> : <Sparkles size={16} />}
            {busy && install && install.phase !== 'needs-permission' ? phaseLabel(install.phase) : primaryLabel}
          </button>
          <button type="button" className="button button-secondary" onClick={() => setDetailsOpen((v) => !v)} aria-expanded={detailsOpen}>
            {detailsOpen ? <ChevronUp size={15} /> : <ChevronDown size={15} />} Details
          </button>
          <button type="button" className="button button-ghost" disabled={busy} onClick={later}>Later</button>
        </div>
      </div>
    </div>
  );
}
