import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, ArrowDownToLine, FolderOpen, HardDrive, ListVideo, Play, RefreshCw, Trash2, X } from 'lucide-react';
import { ToolHeader } from '../../tools/components/ToolBits';
import { SegmentedControl, Switch, EmptyState } from '../../../components/Controls';
import { formatBytesAuto } from '../../phone/lib/webProbe';
import { filterByDomainTab, type MediaDomainTab } from '../../tools/lib/linkDomains';
import { useDownloader } from '../state/DownloaderContext';
import { DomainTabs } from '../components/DomainTabs';
import { AUDIO_CONTAINER_NOTE, type DownloadFormatChoice, type DownloadTask } from '../lib/downloadCore';

function statusLabel(task: DownloadTask): string {
  switch (task.status) {
    case 'downloading': return task.totalBytes > 0 ? `${Math.round(task.progress * 100)}% · ${formatBytesAuto(task.receivedBytes)} / ${formatBytesAuto(task.totalBytes)}` : `Downloading · ${formatBytesAuto(task.receivedBytes)}`;
    case 'processing': return 'Extracting / saving…';
    case 'done': return `Saved · ${formatBytesAuto(task.sizeBytes)} · .${task.outputExt}`;
    case 'needs-extractor': return 'Needs extractor port';
    case 'waiting-network': return 'Waiting for connection rules';
    case 'cancelled': return 'Cancelled';
    case 'error': return 'Failed — tap retry';
    default: return 'Queued';
  }
}

export function DownloaderPage() {
  const {
    tasks, settings, updateSettings, env, setTaskFormat, startTask, cancelTask, removeTask, pickFolder, isNative,
  } = useDownloader();
  const [tab, setTab] = useState<MediaDomainTab>('all');
  const [bulkFormat, setBulkFormat] = useState<DownloadFormatChoice>('mp4');
  const filtered = useMemo(() => filterByDomainTab(tasks, tab, (t) => t.url), [tasks, tab]);
  const directQueued = filtered.filter((t) => ['queued', 'waiting-network', 'error', 'cancelled'].includes(t.status) && !(t.status === 'error' && t.outputExt === 'm4a' && !isNative && t.audioOnly));
  const activeCount = tasks.filter((t) => t.status === 'downloading' || t.status === 'processing').length;

  return (
    <div className="page view-stack">
      <ToolHeader
        id="downloader"
        chip={activeCount ? `${activeCount} active` : env.online ? 'Ready' : 'Offline'}
        chipTone={activeCount ? 'accent' : env.online ? 'success' : 'warning'}
        details={<p>{AUDIO_CONTAINER_NOTE} Social extractors (TikTok / YouTube / Instagram watch pages) plug in from your Electron downloader source — no cookies, DRM or login bypass.</p>}
      />

      <section className="tool-card">
        <div className="card-header"><span className="eyebrow"><HardDrive size={13} /> DESTINATION & RULES</span><h2>Save & auto-download</h2></div>
        <div className="settings-row">
          <div>
            <strong>Save folder</strong>
            <small>{settings.destination.label}{env.freeBytes !== null ? ` · ${formatBytesAuto(env.freeBytes)} free` : ''}</small>
          </div>
          <div className="button-row" style={{ margin: 0 }}>
            <button type="button" className="button button-secondary button-small" onClick={() => void pickFolder()}><FolderOpen size={14} /> Choose folder</button>
            {settings.destination.kind === 'saf' && (
              <button type="button" className="button button-ghost button-small" onClick={() => updateSettings({ destination: { kind: 'stb-library', treeUri: null, label: 'STB Library (app storage)' } })}>Use STB Library</button>
            )}
          </div>
        </div>
        <Switch
          checked={settings.autoDownload}
          onChange={(autoDownload) => updateSettings({ autoDownload })}
          label="Auto-download caught links while online"
          description="Applies to links caught/queued in STB (never scrapes a social app's home feed). Files land in Offline Videos."
        />
        {settings.autoDownload && (
          <div className="settings-subgrid">
            <Switch checked={settings.wifiOnly} onChange={(wifiOnly) => updateSettings({ wifiOnly })} label="Wi-Fi only (automatic)" description="Manual taps can still use mobile data." />
            <Switch checked={settings.chargingOnly} onChange={(chargingOnly) => updateSettings({ chargingOnly })} label="Only while charging (automatic)" description="Pauses automatic starts on battery." />
            <div className="settings-row">
              <div><label htmlFor="dl-minfree"><strong>Keep free storage</strong></label><small>Downloads stop before filling your phone.</small></div>
              <select id="dl-minfree" value={settings.minFreeMb} onChange={(e) => updateSettings({ minFreeMb: Number(e.target.value) })}>
                {[128, 256, 512, 1024, 2048].map((mb) => <option key={mb} value={mb}>{mb >= 1024 ? `${mb / 1024} GB` : `${mb} MB`}</option>)}
              </select>
            </div>
            <div className="settings-row">
              <div><label htmlFor="dl-maxfile"><strong>Max size per file</strong></label><small>Safety cap for unexpected huge streams.</small></div>
              <select id="dl-maxfile" value={settings.maxFileMb} onChange={(e) => updateSettings({ maxFileMb: Number(e.target.value) })}>
                {[100, 250, 500, 1024, 2048, 4096].map((mb) => <option key={mb} value={mb}>{mb >= 1024 ? `${mb / 1024} GB` : `${mb} MB`}</option>)}
              </select>
            </div>
          </div>
        )}
      </section>

      <DomainTabs tab={tab} onChange={setTab} urls={tasks.map((t) => t.url)} />

      {filtered.length > 0 && (
        <section className="tool-card catcher-bulk-bar">
          <SegmentedControl<DownloadFormatChoice>
            label="Bulk queue format"
            value={bulkFormat}
            onChange={setBulkFormat}
            options={[{ value: 'mp4', label: 'MP4' }, { value: 'audio', label: 'Audio' }]}
          />
          <button
            type="button"
            className="button button-primary button-small"
            disabled={!directQueued.length}
            onClick={() => directQueued.forEach((t) => { setTaskFormat(t.id, bulkFormat); window.setTimeout(() => void startTask(t.id), 30); })}
          >
            <ArrowDownToLine size={15} /> Start {directQueued.length} direct
          </button>
          <Link to="/offline-videos" className="button button-secondary button-small"><ListVideo size={15} /> Offline Videos</Link>
        </section>
      )}

      {filtered.length === 0 ? (
        <EmptyState
          icon={<ArrowDownToLine size={28} />}
          title="Download queue is empty"
          description="Catch links in Clipboard Catcher or Share → STB, then choose MP4 or Audio per link."
        />
      ) : (
        <div className="download-task-list">
          {filtered.map((task) => {
            const active = task.status === 'downloading' || task.status === 'processing';
            const editable = !active && task.status !== 'done';
            return (
              <article key={task.id} className={`download-task status-${task.status}`}>
                <div className="download-task-top">
                  <span className={`domain-dot group-${task.group}`} />
                  <div className="download-task-title">
                    <strong>{task.title}</strong>
                    <small>{task.domainLabel} · .{task.outputExt}{task.audioOnly ? ' · audio only' : ' · video'}</small>
                  </div>
                  {editable && (
                    <SegmentedControl<DownloadFormatChoice>
                      label={`Format for ${task.title}`}
                      value={task.format}
                      onChange={(fmt) => setTaskFormat(task.id, fmt)}
                      options={[{ value: 'mp4', label: 'MP4' }, { value: 'audio', label: 'Audio' }]}
                    />
                  )}
                </div>
                {(active || task.status === 'done') && (
                  <div className="update-progress-track" aria-hidden="true">
                    <div className="update-progress-fill" style={{ width: `${Math.round((task.status === 'done' ? 1 : task.progress) * 100)}%` }} />
                  </div>
                )}
                <div className="download-task-status">
                  <span>{statusLabel(task)}</span>
                  <div className="button-row" style={{ margin: 0 }}>
                    {task.status === 'done' && !task.audioOnly && (
                      <Link to={`/offline-videos?play=${encodeURIComponent(task.id)}`} className="button button-primary button-small"><Play size={13} /> Watch</Link>
                    )}
                    {task.status === 'done' && task.audioOnly && <span className="status-chip is-success">In Audio tab</span>}
                    {editable && task.status !== 'needs-extractor' && (
                      <button type="button" className="button button-secondary button-small" onClick={() => void startTask(task.id)}>
                        {task.status === 'error' ? <RefreshCw size={13} /> : <ArrowDownToLine size={13} />} {task.status === 'error' ? 'Retry' : 'Download'}
                      </button>
                    )}
                    {active && <button type="button" className="button button-ghost button-small" onClick={() => void cancelTask(task.id)}><X size={13} /> Cancel</button>}
                    {!active && <button type="button" className="icon-button" aria-label={`Delete ${task.title}`} onClick={() => void removeTask(task.id)}><Trash2 size={15} /></button>}
                  </div>
                </div>
                {task.error && (
                  <p className={`download-task-note ${task.status === 'needs-extractor' ? '' : 'is-error'}`}>
                    <AlertTriangle size={13} /> {task.error}
                  </p>
                )}
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
