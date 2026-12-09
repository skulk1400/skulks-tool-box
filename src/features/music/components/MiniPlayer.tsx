import { Pause, Play, SkipForward, Waves } from 'lucide-react';
import { useLocation, useNavigate } from 'react-router-dom';
import { IconButton } from '../../../components/Controls';
import { useMusicData, useOptionalMusicPlayer } from '../state/MusicContext';
import { Artwork } from './Artwork';

export function MiniPlayer() {
  const navigate = useNavigate();
  const location = useLocation();
  const { trackMap } = useMusicData();
  const context = useOptionalMusicPlayer();
  const currentId = context?.player.currentTrackId ?? null;
  if (!context || !currentId || location.pathname === '/music/player') return null;
  const { player, playPause, next } = context;
  const index = Math.max(0, player.currentIndex);
  const backendTrack = player.queue[index] ?? player.queue.find((item) => item.id === currentId);
  const track = trackMap.get(currentId) ?? backendTrack;
  if (!track) return null;
  const duration = player.durationMs || track.durationMs;
  const progress = duration > 0 ? Math.min(100, (player.positionMs / duration) * 100) : 0;

  return (
    <aside className="mini-player" aria-label="Now playing bar">
      <div className="mini-progress" aria-hidden="true"><span style={{ width: `${progress}%` }} /></div>
      <button type="button" className="mini-track" onClick={() => navigate('/music/player')}>
        <Artwork track={track} size="sm" playing={player.isPlaying} eager />
        <span className="mini-copy">
          <strong>{track.title}</strong>
          <small>{player.crossfade.active ? 'Crossfading decks…' : track.artist}</small>
        </span>
      </button>
      {player.crossfade.active && (
        <span className="mini-fade-pill" title="Dual-deck crossfade active">
          <Waves size={13} /> {Math.round(player.crossfade.progress * 100)}%
        </span>
      )}
      <IconButton label={player.isPlaying ? 'Pause' : 'Play'} className="mini-play" onClick={() => void playPause()}>
        {player.isPlaying ? <Pause size={19} fill="currentColor" /> : <Play size={19} fill="currentColor" />}
      </IconButton>
      <IconButton label="Next track" className="mini-next" onClick={() => void next()}>
        <SkipForward size={18} fill="currentColor" />
      </IconButton>
    </aside>
  );
}
