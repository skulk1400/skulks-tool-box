import { useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowDown,
  ArrowUp,
  GripVertical,
  ListPlus,
  Pause,
  Play,
  Repeat,
  Repeat1,
  Save,
  Shuffle,
  Trash2,
  Waves,
  X,
} from 'lucide-react';
import { EmptyState, IconButton } from '../../../components/Controls';
import { formatTime } from '../lib/format';
import { useMusicData, useOptionalMusicPlayer } from '../state/MusicContext';
import { Artwork } from '../components/Artwork';
import { NamePlaylistModal } from '../components/TrackActionsModal';

export function QueuePage() {
  const { trackMap } = useMusicData();
  const context = useOptionalMusicPlayer();
  const [saveOpen, setSaveOpen] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  if (!context) return <div className="page-loading">Starting audio engine…</div>;
  const {
    player,
    sourceLabel,
    playPause,
    playQueueIndex,
    toggleShuffle,
    cycleRepeatMode,
    moveQueue,
    removeQueueAt,
    clearQueue,
    saveQueueAsPlaylist,
  } = context;

  if (!player.queue.length) {
    return (
      <div className="page">
        <header className="page-header">
          <div><span className="eyebrow">PLAYBACK ORDER</span><h1>Queue</h1></div>
        </header>
        <EmptyState title="Your queue is clear" description="Play an album, playlist or song—or use Play next from any track menu.">
          <Link className="button button-primary" to="/music"><ListPlus size={16} /> Browse STB Music</Link>
        </EmptyState>
      </div>
    );
  }

  const currentIndex = Math.max(0, player.currentIndex);
  const current = player.queue[currentIndex];
  const upcoming = player.queue.map((track, index) => ({ track, index })).filter(({ index }) => index > currentIndex);
  const played = player.queue.map((track, index) => ({ track, index })).filter(({ index }) => index < currentIndex);

  return (
    <div className="page queue-page">
      <header className="page-header split">
        <div>
          <span className="eyebrow">PLAYBACK ORDER · {sourceLabel}</span>
          <h1>Queue <span className="title-count">{player.queue.length}</span></h1>
          <p>Reorder upcoming tracks with the arrows or jump straight to any item.</p>
        </div>
        <div className="button-row">
          <button type="button" className="button button-secondary" onClick={() => setSaveOpen(true)}><Save size={16} /> Save as playlist</button>
          <button type="button" className="button button-ghost" disabled={!upcoming.length} onClick={() => void clearQueue(true)}>Clear upcoming</button>
        </div>
      </header>

      <div className="queue-mode-bar">
        <button type="button" className={`chip-button ${player.shuffle ? 'is-active' : ''}`} onClick={() => void toggleShuffle()}>
          <Shuffle size={14} /> Shuffle {player.shuffle ? 'on' : 'off'}
        </button>
        <button type="button" className={`chip-button ${player.repeatMode !== 'off' ? 'is-active' : ''}`} onClick={() => void cycleRepeatMode()}>
          {player.repeatMode === 'one' ? <Repeat1 size={14} /> : <Repeat size={14} />} Repeat {player.repeatMode}
        </button>
        <span className="queue-engine-note">{player.backend === 'android' ? 'Native service keeps this order with screen off' : 'Browser tab controls this order'}</span>
      </div>

      <section className="queue-section">
        <h2>Now playing</h2>
        <div className="queue-row is-current">
          <Artwork track={trackMap.get(current.id) ?? current} size="md" playing={player.isPlaying} />
          <button type="button" className="queue-copy" onClick={() => void playPause()}>
            <strong>{current.title}</strong>
            <small>{current.artist} · {formatTime(player.positionMs)} / {formatTime(player.durationMs || current.durationMs)}</small>
          </button>
          <IconButton label={player.isPlaying ? 'Pause' : 'Play'} className="play-mini-round" onClick={() => void playPause()}>
            {player.isPlaying ? <Pause size={17} fill="currentColor" /> : <Play size={17} fill="currentColor" />}
          </IconButton>
        </div>
      </section>

      <section className="queue-section">
        <h2>Next up <span>{upcoming.length}</span></h2>
        {upcoming.length === 0 && <p className="muted-callout">No tracks after this one{player.repeatMode === 'all' ? '—Repeat All returns to the start.' : '.'}</p>}
        <div className="queue-list">
          {upcoming.map(({ track, index }, offset) => {
            const incoming = player.crossfade.incomingTrackId === track.id && offset === 0;
            return (
              <div key={`${track.id}-${index}`} className={`queue-row ${incoming ? 'is-incoming' : ''}`}>
                <GripVertical size={16} className="queue-grip" aria-hidden="true" />
                <button type="button" className="queue-jump" onClick={() => void playQueueIndex(index)} aria-label={`Play ${track.title} now`}>
                  <Artwork track={trackMap.get(track.id) ?? track} size="sm" />
                </button>
                <button type="button" className="queue-copy" onClick={() => void playQueueIndex(index)}>
                  <strong>{track.title}</strong>
                  <small>{incoming ? `Crossfading in · ${Math.round(player.crossfade.progress * 100)}%` : track.artist}</small>
                </button>
                {incoming && <Waves size={16} className="text-accent" aria-label="Crossfading into this track" />}
                <time>{formatTime(track.durationMs)}</time>
                <div className="queue-item-actions">
                  <IconButton label={`Move ${track.title} earlier`} disabled={offset === 0} onClick={() => void moveQueue(index, index - 1)}><ArrowUp size={15} /></IconButton>
                  <IconButton label={`Move ${track.title} later`} disabled={offset === upcoming.length - 1} onClick={() => void moveQueue(index, index + 1)}><ArrowDown size={15} /></IconButton>
                  <IconButton label={`Remove ${track.title} from queue`} onClick={() => void removeQueueAt(index)}><X size={16} /></IconButton>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {played.length > 0 && (
        <details className="played-history">
          <summary>Played earlier in this order ({played.length})</summary>
          <div className="queue-list">
            {played.map(({ track, index }) => (
              <button type="button" key={`${track.id}-${index}`} className="queue-row history-row" onClick={() => void playQueueIndex(index)}>
                <Artwork track={trackMap.get(track.id) ?? track} size="xs" />
                <span className="queue-copy"><strong>{track.title}</strong><small>{track.artist}</small></span>
                <time>{formatTime(track.durationMs)}</time>
              </button>
            ))}
          </div>
        </details>
      )}

      <div className="queue-danger-zone">
        {confirmClear ? (
          <div className="inline-confirm">
            <span>Stop playback and clear the whole queue?</span>
            <button type="button" className="button button-danger button-small" onClick={() => { void clearQueue(false); setConfirmClear(false); }}>Stop & clear</button>
            <button type="button" className="button button-ghost button-small" onClick={() => setConfirmClear(false)}>Keep queue</button>
          </div>
        ) : (
          <button type="button" className="text-button danger-text" onClick={() => setConfirmClear(true)}><Trash2 size={14} /> Stop and clear entire queue</button>
        )}
      </div>

      <NamePlaylistModal
        open={saveOpen}
        title="Save queue as playlist"
        initialName={sourceLabel === 'Queue' ? '' : `${sourceLabel} mix`}
        submitLabel="Save playlist"
        onClose={() => setSaveOpen(false)}
        onSubmit={(name) => { saveQueueAsPlaylist(name); }}
      />
    </div>
  );
}
