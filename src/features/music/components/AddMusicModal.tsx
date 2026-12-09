import { useRef, useState } from 'react';
import { FileAudio, FolderOpen, FolderSearch, HardDrive, Plus, ShieldCheck, Sparkles } from 'lucide-react';
import { Modal } from '../../../components/Modal';
import { Switch } from '../../../components/Controls';
import { useAppSettings } from '../../../app/settings';
import { AUDIO_ACCEPT, MIN_SCAN_DURATION_OPTIONS } from '../constants';
import { useMusicData } from '../state/MusicContext';

export function AddMusicModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const {
    nativeAndroid,
    busy,
    permission,
    tracks,
    scanDevice,
    pickDeviceFiles,
    pickDeviceFolder,
    importFiles,
    loadDemoLoops,
  } = useMusicData();
  const { settings, updateSettings } = useAppSettings();
  const fileInput = useRef<HTMLInputElement>(null);
  const folderInput = useRef<HTMLInputElement>(null);
  const [showFilters, setShowFilters] = useState(false);

  const handleFiles = async (files: FileList | null, folder = false) => {
    if (!files?.length) return;
    const list = [...files];
    const firstPath = (list[0] as File & { webkitRelativePath?: string }).webkitRelativePath;
    const folderName = folder ? (firstPath?.split('/')[0] || 'Selected folder') : undefined;
    await importFiles(list, folderName);
    onClose();
  };

  const runNative = async (action: () => Promise<unknown>) => {
    await action();
    onClose();
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Add music to STB"
      description={nativeAndroid ? 'Play from this phone without copying or uploading your library.' : 'Files stay in this browser’s local storage. Nothing is uploaded.'}
      variant="sheet"
    >
      <input
        ref={fileInput}
        type="file"
        accept={AUDIO_ACCEPT}
        multiple
        hidden
        onChange={(event) => {
          void handleFiles(event.target.files);
          event.currentTarget.value = '';
        }}
      />
      <input
        ref={(node) => {
          folderInput.current = node;
          if (node) node.setAttribute('webkitdirectory', '');
        }}
        type="file"
        multiple
        hidden
        onChange={(event) => {
          void handleFiles(event.target.files, true);
          event.currentTarget.value = '';
        }}
      />

      <div className="import-options">
        {nativeAndroid ? (
          <>
            <button type="button" className="import-option import-option-primary" disabled={busy.active} onClick={() => void runNative(() => scanDevice({ minDurationMs: settings.scanMinDurationMs, musicOnly: settings.scanMusicOnly }))}>
              <span className="import-option-icon"><HardDrive size={22} /></span>
              <span>
                <strong>{tracks.some((track) => track.source === 'android-media') ? 'Rescan this phone' : 'Scan this phone’s music'}</strong>
                <small>
                  {permission?.state === 'granted' ? 'Audio access granted · MediaStore index' : 'Asks for Android Music & audio permission only when tapped'}
                </small>
              </span>
            </button>
            <button type="button" className="filter-disclosure" onClick={() => setShowFilters((value) => !value)} aria-expanded={showFilters}>
              Scan filters · {MIN_SCAN_DURATION_OPTIONS.find((item) => item.value === settings.scanMinDurationMs)?.label ?? '30s+'} · {settings.scanMusicOnly ? 'music only' : 'all indexed audio'}
            </button>
            {showFilters && (
              <div className="filter-box">
                <label className="field-label" htmlFor="scan-min-duration">Minimum clip length</label>
                <select
                  id="scan-min-duration"
                  value={settings.scanMinDurationMs}
                  onChange={(event) => updateSettings({ scanMinDurationMs: Number(event.target.value) })}
                >
                  {MIN_SCAN_DURATION_OPTIONS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
                </select>
                <Switch
                  checked={settings.scanMusicOnly}
                  onChange={(checked) => updateSettings({ scanMusicOnly: checked })}
                  label="Prefer music over system sounds"
                  description="Filters ringtones, notifications and alarms; longer unflagged songs are still kept."
                />
              </div>
            )}
            <div className="import-grid">
              <button type="button" className="import-option" disabled={busy.active} onClick={() => void runNative(pickDeviceFiles)}>
                <span className="import-option-icon"><FileAudio size={21} /></span>
                <span><strong>Pick audio files</strong><small>System file picker · no broad permission</small></span>
              </button>
              <button type="button" className="import-option" disabled={busy.active} onClick={() => void runNative(pickDeviceFolder)}>
                <span className="import-option-icon"><FolderSearch size={21} /></span>
                <span><strong>Add a folder</strong><small>Persisted read access to that folder</small></span>
              </button>
            </div>
          </>
        ) : (
          <>
            <div className="import-grid">
              <button type="button" className="import-option import-option-primary" disabled={busy.active} onClick={() => fileInput.current?.click()}>
                <span className="import-option-icon"><FileAudio size={21} /></span>
                <span><strong>Choose audio files</strong><small>MP3, FLAC, M4A/AAC, Ogg/Opus, WAV</small></span>
              </button>
              <button type="button" className="import-option" disabled={busy.active} onClick={() => folderInput.current?.click()}>
                <span className="import-option-icon"><FolderOpen size={21} /></span>
                <span><strong>Import a folder</strong><small>Chromium, Edge and supporting browsers</small></span>
              </button>
            </div>
            <button
              type="button"
              className="import-option demo-option"
              disabled={busy.active}
              onClick={() => void runNative(() => loadDemoLoops(true))}
            >
              <span className="import-option-icon"><Sparkles size={21} /></span>
              <span>
                <strong>Play the 2 STB Test Bench loops</strong>
                <small>Original 26-second synth loops generated locally—try crossfade & EQ right now</small>
              </span>
            </button>
          </>
        )}
      </div>

      <div className="privacy-note">
        <ShieldCheck size={17} />
        <p>
          <strong>Local first.</strong> Vercel only serves the app shell. Audio never leaves your device; playlists and favorites can be backed up from Settings.
        </p>
      </div>

      {!nativeAndroid && (
        <button type="button" className="button button-primary button-block" disabled={busy.active} onClick={() => fileInput.current?.click()}>
          <Plus size={17} /> Add your own files
        </button>
      )}
    </Modal>
  );
}
