import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  ChevronDown,
  Clock3,
  Gauge,
  Heart,
  ListMusic,
  ListPlus,
  MoreHorizontal,
  Pause,
  Play,
  Plus,
  Repeat,
  Repeat1,
  Shuffle,
  SkipBack,
  SkipForward,
  SlidersHorizontal,
  Waves,
} from 'lucide-react';
import { EmptyState, IconButton } from '../../../components/Controls';
import { Modal } from '../../../components/Modal';
import { formatTime } from '../lib/format';
import { nextQueueIndex } from '../lib/queue';
import { formatSleepCountdown } from '../lib/sleep';
import { useMusicData, useOptionalMusicPlayer } from '../state/MusicContext';
import { Artwork } from '../components/Artwork';
import { SeekBar } from '../components/SeekBar';
import { AddToPlaylistPicker, TrackActionsModal } from '../components/TrackActionsModal';

const SPEEDS = [0.75, 0.9, 1, 1.1, 1.25, 1.5];
const SLEEP_MINUTES = [10, 20, 30, 45, 60];

export function NowPlayingPage() {
  const navigate = useNavigate();
  const { trackMap, favoriteIds, toggleFavorite, notify } = useMusicData();
  const context = useOptionalMusicPlayer();
  const [playlistOpen, setPlaylistOpen] = useState(false);
  const [actionsOpen, setActionsOpen] = useState(false);
  const [speedOpen, setSpeedOpen] = useState(false);
  const [sleepOpen, setSleepOpen] = useState(false);
  const currentId = context?.player.currentTrackId ?? null;

  if (!context || !currentId) {
    return (
      <div className="page narrow-page">
        <header className="subpage-header">
          <IconButton label="Close player" onClick={() => navigate(-1)}><ChevronDown size={21} /></IconButton>
          <strong>Now playing</strong>
          <span className="header-spacer" />
        </header>
        <EmptyState
          title="Nothing loaded on the decks"
          description="Pick a song from STB Music or load the two original test loops to try crossfade."
        >
          <Link to="/music" className="button button-primary"><ListMusic size={16} /> Open STB Music</Link>
        </EmptyState>
      </div>
    );
  }

  const { player, sourceLabel, playPause, next, previous, seekTo, playQueueIndex, toggleShuffle, cycleRepeatMode, enqueue, updateDsp, setSleepTimer } = context;
  const backendTrack = player.queue[player.currentIndex] ?? player.queue.find((item) => item.id === currentId)!;
  const fullTrack = trackMap.get(currentId);
  const track = fullTrack ?? backendTrack;
  const liked = favoriteIds.has(currentId);
  const nextIndex = nextQueueIndex(player.queue.length, player.currentIndex, player.repeatMode);
  const upNext = nextIndex !== null ? player.queue[nextIndex] : null;
  const sleepLabel = formatSleepCountdown(player.sleepTimer);

  return (
    <div className="now-playing-page">
      <header className="player-topbar">
        <IconButton label="Minimize player" onClick={() => navigate(-1)}><ChevronDown size={22} /></IconButton>
        <div>
          <small>PLAYING FROM</small>
          <strong>{sourceLabel}</strong>
        </div>
        <IconButton label="More track actions" onClick={() => fullTrack ? setActionsOpen(true) : setPlaylistOpen(true)}><MoreHorizontal size={21} /></IconButton>
      </header>

      <div className="player-stage">
        <div className="player-art-wrap">
          <Artwork track={track} size="hero" playing={player.isPlaying} eager />
          {player.crossfade.active && (
            <div className="deck-overlap-badge">
              <Waves size={15} /> Dual-deck overlap · {Math.round(player.crossfade.progress * 100)}%
            </div>
          )}
        </div>

        <section className="player-console">
          <div className="now-title-row">
            <div>
              <h1>{track.title}</h1>
              <p>{track.artist} <span>· {track.album}</span></p>
            </div>
            <IconButton label={liked ? 'Remove from Liked' : 'Save to Liked'} className={liked ? 'is-liked' : ''} onClick={() => toggleFavorite(currentId)}>
              <Heart size={22} fill={liked ? 'currentColor' : 'none'} />
            </IconButton>
          </div>

          <SeekBar
            key={currentId}
            positionMs={player.positionMs}
            durationMs={player.durationMs || track.durationMs}
            bufferedMs={player.bufferedMs}
            onSeek={(ms) => void seekTo(ms)}
          />

          {player.error && <div className="inline-alert alert-error" role="alert">{player.error}</div>}

          <div className="main-transport">
            <IconButton label={player.shuffle ? 'Turn shuffle off' : 'Turn shuffle on'} className={player.shuffle ? 'is-mode-active' : ''} onClick={() => void toggleShuffle()}>
              <Shuffle size={20} />
            </IconButton>
            <IconButton label="Previous or restart" className="transport-skip" onClick={() => void previous()}>
              <SkipBack size={26} fill="currentColor" />
            </IconButton>
            <button type="button" className="play-fab" onClick={() => void playPause()} aria-label={player.isPlaying ? 'Pause' : 'Play'} disabled={player.isBuffering && !player.isPlaying}>
              {player.isPlaying ? <Pause size={29} fill="currentColor" /> : <Play size={29} fill="currentColor" />}
            </button>
            <IconButton label="Next track" className="transport-skip" onClick={() => void next()}>
              <SkipForward size={26} fill="currentColor" />
            </IconButton>
            <IconButton label={`Repeat: ${player.repeatMode}`} className={player.repeatMode !== 'off' ? 'is-mode-active' : ''} onClick={() => void cycleRepeatMode()}>
              {player.repeatMode === 'one' ? <Repeat1 size={20} /> : <Repeat size={20} />}
            </IconButton>
          </div>

          <div className="player-tool-row">
            <button type="button" onClick={() => void enqueue([currentId], 'next').then((n) => notify(n ? 'Will play next.' : 'Already queued.', n ? 'success' : 'info'))}>
              <ListPlus size={17} /><span>Play next</span>
            </button>
            <button type="button" onClick={() => setPlaylistOpen(true)}>
              <Plus size={17} /><span>Playlist</span>
            </button>
            <Link to="/music?view=dsp">
              <SlidersHorizontal size={17} /><span>EQ {player.effectivePreampDb < -0.5 ? `(${player.effectivePreampDb.toFixed(1)} dB)` : ''}</span>
            </Link>
            <button type="button" className={player.playbackSpeed !== 1 ? 'is-active' : ''} onClick={() => setSpeedOpen(true)}>
              <Gauge size={17} /><span>{player.playbackSpeed.toFixed(2)}×</span>
            </button>
            <button type="button" className={player.sleepTimer.mode !== 'off' ? 'is-active' : ''} onClick={() => setSleepOpen(true)}>
              <Clock3 size={17} /><span>{sleepLabel ?? 'Sleep'}</span>
            </button>
            <Link to="/music/queue">
              <ListMusic size={17} /><span>Queue</span>
            </Link>
          </div>
        </section>

        <aside className="up-next-card">
          <div className="up-next-heading">
            <span>{player.crossfade.active ? 'FADING INTO' : 'UP NEXT'}</span>
            <Link to="/music/queue">Open queue</Link>
          </div>
          {upNext ? (
            <button type="button" className="up-next-track" onClick={() => void playQueueIndex(nextIndex!)}>
              <Artwork track={trackMap.get(upNext.id) ?? upNext} size="sm" />
              <span><strong>{upNext.title}</strong><small>{upNext.artist}</small></span>
              <time>{formatTime(upNext.durationMs)}</time>
            </button>
          ) : (
            <p className="muted-callout">End of queue. Enable Repeat All to loop back to the first track.</p>
          )}
        </aside>
      </div>

      {fullTrack && (
        <>
          <Modal open={playlistOpen} onClose={() => setPlaylistOpen(false)} title="Add to playlist" variant="sheet">
            <AddToPlaylistPicker tracks={[fullTrack]} onDone={() => setPlaylistOpen(false)} />
          </Modal>
          <TrackActionsModal track={actionsOpen ? fullTrack : null} onClose={() => setActionsOpen(false)} />
        </>
      )}

      <Modal open={speedOpen} onClose={() => setSpeedOpen(false)} title="Playback speed" description="Pitch stays locked while tempo changes." variant="sheet">
        <div className="speed-grid">
          {SPEEDS.map((speed) => (
            <button key={speed} type="button" className={`speed-option ${Math.abs(player.playbackSpeed - speed) < 0.01 ? 'is-active' : ''}`} onClick={() => { updateDsp({ playbackSpeed: speed }); setSpeedOpen(false); }}>
              {speed}×
            </button>
          ))}
        </div>
        <input type="range" min={0.75} max={1.5} step={0.05} value={player.playbackSpeed} aria-label="Custom playback speed" onChange={(event) => updateDsp({ playbackSpeed: Number(event.target.value) })} />
      </Modal>

      <Modal open={sleepOpen} onClose={() => setSleepOpen(false)} title="Sleep timer" description={player.backend === 'android' ? 'Runs in the native playback service even if STB is backgrounded.' : 'Runs while this browser tab remains open.'} variant="sheet">
        <div className="sleep-grid">
          {SLEEP_MINUTES.map((minutes) => (
            <button key={minutes} type="button" className="picker-row" onClick={() => { void setSleepTimer('minutes', minutes); setSleepOpen(false); }}>
              <Clock3 size={18} /><span><strong>{minutes} minutes</strong></span>
            </button>
          ))}
          <button type="button" className="picker-row" onClick={() => { void setSleepTimer('end-of-track'); setSleepOpen(false); }}>
            <Waves size={18} /><span><strong>End of current track</strong><small>Skips crossfade on this boundary</small></span>
          </button>
          <button type="button" className="picker-row" disabled={player.sleepTimer.mode === 'off'} onClick={() => { void setSleepTimer('off'); setSleepOpen(false); }}>
            <Pause size={18} /><span><strong>Turn sleep timer off</strong></span>
          </button>
        </div>
      </Modal>
    </div>
  );
}
