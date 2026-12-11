import { useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  Bell,
  Check,
  Download,
  FileDown,
  FileUp,
  Info,
  LockKeyhole,
  Music2,
  Palette,
  RotateCcw,
  ShieldCheck,
  SlidersHorizontal,
  Trash2,
} from 'lucide-react';
import { ACCENTS, DEFAULT_APP_SETTINGS, useAppSettings, type AccentId, type ThemeMode } from '../app/settings';
import { StbWordmark } from '../brand/StbLogo';
import { GitHubIcon } from '../components/GitHubIcon';
import { SegmentedControl, Switch } from '../components/Controls';
import { MIN_SCAN_DURATION_OPTIONS } from '../features/music/constants';
import { StbMusicNative } from '../features/music/native/StbMusicPlugin';
import { useMusicData, useMusicPlayer } from '../features/music/state/MusicContext';
import { formatBytes } from '../features/music/lib/format';
import { estimateWebStorage, formatBytesAuto } from '../features/phone/lib/webProbe';
import { useTools } from '../features/tools/state/ToolsContext';
import { UpdatesSettingsCard } from '../features/updates/components/UpdatesSettingsCard';
import { DailyTipsSettingsCard } from '../features/tips/components/DailyTipsSettingsCard';
import version from '../../stb.version.json';

export function SettingsPage() {
  const { settings, updateSettings } = useAppSettings();
  const { usage, resetToolUsage, clips } = useTools();
  const {
    nativeAndroid,
    tracks,
    playlists,
    favoriteIds,
    exportBackup,
    importBackup,
    notify,
  } = useMusicData();
  const { resetEq } = useMusicPlayer();
  const [searchParams] = useSearchParams();
  const fileRef = useRef<HTMLInputElement>(null);
  const aboutRef = useRef<HTMLElement>(null);
  const tipsRef = useRef<HTMLElement>(null);
  const [webQuota, setWebQuota] = useState<{ usage: number | null; quota: number | null } | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);

  useEffect(() => {
    if (searchParams.get('section') === 'about') aboutRef.current?.scrollIntoView({ block: 'start' });
    if (searchParams.get('section') === 'tips') tipsRef.current?.scrollIntoView({ block: 'start' });
  }, [searchParams]);

  useEffect(() => {
    if (nativeAndroid) return;
    void estimateWebStorage().then((result) => setWebQuota({ usage: result.usageBytes, quota: result.quotaBytes }));
  }, [nativeAndroid, tracks.length]);

  const askPersistentStorage = async () => {
    try {
      if (!navigator.storage?.persist) {
        notify('This browser does not expose persistent-storage requests.', 'warning');
        return;
      }
      const granted = await navigator.storage.persist();
      const next = await estimateWebStorage();
      setWebQuota({ usage: next.usageBytes, quota: next.quotaBytes });
      notify(granted ? 'Browser granted persistent storage for STB.' : 'Browser kept best-effort storage; keep a metadata backup.', granted ? 'success' : 'info');
    } catch {
      notify('Persistent storage request was blocked by the browser.', 'warning');
    }
  };

  return (
    <div className="page settings-page">
      <header className="page-header">
        <span className="eyebrow">TOOLBOX PREFERENCES</span>
        <h1>Settings</h1>
        <p>Saved locally on this device. No account or cloud sync required.</p>
      </header>

      <section className="tool-card">
        <div className="card-header"><span className="eyebrow"><Palette size={13} /> FOUNDRY SHELL</span><h2>Appearance</h2></div>
        <div className="settings-row">
          <div><strong>Theme</strong><small>Dark is the default foundry finish; light keeps steel contrast.</small></div>
          <SegmentedControl<ThemeMode>
            label="Theme"
            value={settings.theme}
            onChange={(theme) => updateSettings({ theme })}
            options={[{ value: 'dark', label: 'Dark' }, { value: 'light', label: 'Light' }, { value: 'system', label: 'System' }]}
          />
        </div>
        <div className="accent-options" role="radiogroup" aria-label="Accent color">
          {ACCENTS.map((accent) => (
            <button
              key={accent.id}
              type="button"
              role="radio"
              aria-checked={settings.accent === accent.id}
              className={`accent-option ${settings.accent === accent.id ? 'is-active' : ''}`}
              onClick={() => updateSettings({ accent: accent.id as AccentId })}
            >
              <span className="accent-swatch" style={{ background: accent.swatch }} />
              <span><strong>{accent.name}</strong><small>{accent.description}</small></span>
              {settings.accent === accent.id && <Check size={17} />}
            </button>
          ))}
        </div>
        <Switch
          checked={settings.compactRows}
          onChange={(compactRows) => updateSettings({ compactRows })}
          label="Compact track rows"
          description="Fits more songs on screen without shrinking touch targets below comfortable size."
        />
        <Switch
          checked={settings.reduceMotion}
          onChange={(reduceMotion) => updateSettings({ reduceMotion })}
          label="Reduce motion"
          description="Stops playing-bar animation, spinning disc and non-essential transitions."
        />
      </section>

      <section className="tool-card">
        <div className="card-header"><span className="eyebrow"><SlidersHorizontal size={13} /> STB MUSIC</span><h2>Library & audio defaults</h2></div>
        <div className="settings-row">
          <div>
            <label htmlFor="settings-scan-min"><strong>Minimum scan duration</strong></label>
            <small>{nativeAndroid ? 'Used when scanning Android MediaStore.' : 'Applies to MediaStore scans in the Android APK.'}</small></div>
          <select id="settings-scan-min" value={settings.scanMinDurationMs} onChange={(event) => updateSettings({ scanMinDurationMs: Number(event.target.value) })}>
            {MIN_SCAN_DURATION_OPTIONS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
          </select>
        </div>
        <Switch
          checked={settings.scanMusicOnly}
          onChange={(scanMusicOnly) => updateSettings({ scanMusicOnly })}
          label="Prefer music during phone scans"
          description="Skips ringtones, notifications and alarms while keeping longer unflagged songs."
        />
        <div className="settings-row">
          <div><strong>Equalizer curve & presets</strong><small>Reset the 10-band curve and bass boost to Flat. Crossfade length and speed are kept.</small></div>
          <button type="button" className="button button-secondary button-small" onClick={() => { resetEq(); notify('EQ reset to Flat.', 'success'); }}>
            <RotateCcw size={14} /> Reset EQ
          </button>
        </div>
        {nativeAndroid && (
          <div className="settings-row">
            <div><strong>Media notification permission</strong><small>Android 13+ uses notifications for ongoing background playback controls.</small></div>
            <button
              type="button"
              className="button button-secondary button-small"
              onClick={() => void StbMusicNative.requestNotificationPermission().then((result) => {
                const granted = result.state === 'granted' || result.state === 'not-required';
                notify(
                  granted
                    ? 'Notifications allowed (or not required on this Android version).'
                    : 'Notifications are off; enable them from STB app settings if background controls disappear.',
                  granted ? 'success' : 'warning',
                );
              }).catch((error: unknown) => notify(error instanceof Error ? error.message : 'Notification prompt unavailable.', 'error'))}
            >
              <Bell size={14} /> Check notifications
            </button>
          </div>
        )}
        <Link to="/music?view=dsp" className="text-link"><Music2 size={14} /> Open EQ & Crossfade rack</Link>
      </section>

      <section className="tool-card">
        <div className="card-header"><span className="eyebrow"><ShieldCheck size={13} /> PORTABILITY</span><h2>Backup & local storage</h2></div>
        <p className="field-hint" style={{ marginTop: 0 }}>
          Backups contain <strong>playlists ({playlists.length})</strong>, <strong>liked tracks ({favoriteIds.size})</strong> and <strong>DSP settings</strong> as track references—not your audio files. Restore matches by ID, then URI, then title + artist + length.
        </p>
        <div className="button-row">
          <button type="button" className="button button-primary" onClick={() => void exportBackup()}>
            <FileDown size={16} /> Export STB Music backup
          </button>
          <button type="button" className="button button-secondary" onClick={() => fileRef.current?.click()}>
            <FileUp size={16} /> Restore from JSON
          </button>
          <input
            ref={fileRef}
            type="file"
            accept=".json,application/json"
            hidden
            onChange={(event) => {
              const file = event.currentTarget.files?.[0];
              if (file) void importBackup(file);
              event.currentTarget.value = '';
            }}
          />
        </div>
        {!nativeAndroid && webQuota && (
          <div className="quota-box">
            <div>
              <strong>Browser storage for this origin</strong>
              <small>{formatBytesAuto(webQuota.usage)} used · {formatBytesAuto(webQuota.quota)} quota across {tracks.length} tracks</small>
            </div>
            <button type="button" className="button button-ghost button-small" onClick={() => void askPersistentStorage()}><LockKeyhole size={14} /> Request persistent storage</button>
          </div>
        )}
        <div className="settings-row">
          <div>
            <strong>Tools home · favorites & open counts</strong>
            <small>{usage.favorites.length} favorite{usage.favorites.length === 1 ? '' : 's'} · {Object.keys(usage.entries).length} tools opened · {clips.length} saved clips</small>
          </div>
          <button
            type="button"
            className="button button-ghost button-small"
            disabled={!usage.favorites.length && !Object.keys(usage.entries).length}
            onClick={() => { resetToolUsage(); notify('Favorites and “Opened N×” counts cleared. Clips and notes are untouched.', 'info'); }}
          >
            <RotateCcw size={14} /> Reset favorites & counts
          </button>
        </div>
        {confirmReset ? (
          <div className="inline-confirm">
            <span>Reset STB appearance and scan filters to defaults? Music, playlists, notes, clips and DSP are untouched.</span>
            <button type="button" className="button button-secondary button-small" onClick={() => { updateSettings(DEFAULT_APP_SETTINGS); setConfirmReset(false); notify('Toolbox preferences reset.', 'success'); }}>Reset preferences</button>
            <button type="button" className="button button-ghost button-small" onClick={() => setConfirmReset(false)}>Cancel</button>
          </div>
        ) : (
          <button type="button" className="text-button danger-text" onClick={() => setConfirmReset(true)}><Trash2 size={14} /> Reset toolbox preferences</button>
        )}
      </section>

      <DailyTipsSettingsCard ref={tipsRef} />

      <UpdatesSettingsCard />

      <section ref={aboutRef} id="about" className="tool-card about-card">
        <div className="about-brand">
          <StbWordmark />
          <span className="version-pill">v{version.versionName} · code {version.versionCode}</span>
        </div>
        <p>
          Skulks Tool Box is a local-first utility bench: <strong>01 STB Music</strong>, <strong>02 This Phone</strong>, <strong>03 Documents</strong>, <strong>04 Quick Convert</strong>, <strong>05 Link Scanner</strong>, <strong>06 Focus Mode</strong> <strong>07 Clip Inbox</strong>, <strong>08 Clipboard Catcher</strong>, <strong>09 Bulk Downloader</strong>, <strong>10 Offline Videos</strong> and <strong>11 Code Generator</strong>. One React + TypeScript + Vite codebase runs on Vercel and inside Capacitor on Android.
        </p>
        <dl className="spec-list compact">
          <div><dt>Package ID</dt><dd className="mono">{version.appId}</dd></div>
          <div><dt>Bootstrap revision</dt><dd className="mono">{version.bootstrapId}</dd></div>
          <div><dt>Engine</dt><dd>{nativeAndroid ? 'Android Media3 ExoPlayer + platform AudioEffects' : 'Web Audio API · dual deck'}</dd></div>
          <div><dt>Library footprint</dt><dd>{tracks.length} tracks · {formatBytes(tracks.reduce((sum, track) => sum + (track.sizeBytes ?? 0), 0))} of referenced files</dd></div>
        </dl>
        <div className="about-boundary">
          <Info size={16} />
          <p>
            <strong>Integration boundary:</strong> STB plays local audio you own or have access to on the device. It does not access Spotify’s DRM catalog, rip streams, or apply EQ/crossfade to another app’s protected audio. Future legal services can plug in behind the <code>AudioBackend</code> / track-source contract without changing this guarantee.
          </p>
        </div>
        <div className="button-row">
          <Link to="/" className="button button-secondary button-small">All tools</Link>
          <Link to="/download" className="button button-secondary button-small"><Download size={14} /> Android APK & releases</Link>
          <Link to="/phone" className="button button-ghost button-small"><Info size={14} /> This Phone</Link>
          <a className="button button-ghost button-small" href="/releases.json" target="_blank" rel="noreferrer"><GitHubIcon size={14} /> Release metadata</a>
        </div>
      </section>
    </div>
  );
}
