import { memo, useEffect, useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  CheckSquare,
  Heart,
  ListMusic,
  MoreHorizontal,
  Play,
  Plus,
  Square,
  TriangleAlert,
  X,
} from 'lucide-react';
import { EmptyState, IconButton } from '../../../components/Controls';
import { formatTime } from '../lib/format';
import { useMusicData, useMusicPlayer } from '../state/MusicContext';
import type { MusicTrack } from '../types';
import { Artwork } from './Artwork';
import { BulkPlaylistModal, TrackActionsModal } from './TrackActionsModal';

interface TrackListProps {
  tracks: readonly MusicTrack[];
  contextLabel: string;
  showAlbum?: boolean;
  numbered?: boolean;
  reorderable?: boolean;
  onReorder?: (from: number, to: number) => void;
  onRemoveFromCollection?: (track: MusicTrack) => void;
  emptyTitle?: string;
  emptyDescription?: string;
  emptyAction?: React.ReactNode;
}

function codecBadge(track: MusicTrack): string | null {
  const ext = track.fileName?.split('.').pop()?.toUpperCase();
  if (ext && ['FLAC', 'WAV', 'OPUS', 'ALAC', 'M4A', 'OGG'].includes(ext)) return ext;
  return track.sampleRateHz && track.sampleRateHz >= 88_200 ? 'HI-RES' : null;
}

const TrackRow = memo(function TrackRow({
  track,
  displayIndex,
  isCurrent,
  isPlaying,
  isLiked,
  showAlbum,
  numbered,
  selected,
  selectionMode,
  reorderable,
  canMoveUp,
  canMoveDown,
  onPlay,
  onSelect,
  onLike,
  onMore,
  onMoveUp,
  onMoveDown,
}: {
  track: MusicTrack;
  displayIndex: number;
  isCurrent: boolean;
  isPlaying: boolean;
  isLiked: boolean;
  showAlbum: boolean;
  numbered: boolean;
  selected: boolean;
  selectionMode: boolean;
  reorderable: boolean;
  canMoveUp: boolean;
  canMoveDown: boolean;
  onPlay: () => void;
  onSelect: () => void;
  onLike: () => void;
  onMore: () => void;
  onMoveUp: () => void;
  onMoveDown: () => void;
}) {
  const badge = codecBadge(track);
  return (
    <div
      className={`track-row ${isCurrent ? 'is-current' : ''} ${selected ? 'is-selected' : ''}`}
      data-track-id={track.id}
      onDoubleClick={(event) => {
        if (!selectionMode && !(event.target instanceof HTMLButtonElement)) onPlay();
      }}
    >
      {selectionMode ? (
        <button type="button" className="row-check" onClick={onSelect} aria-label={`${selected ? 'Deselect' : 'Select'} ${track.title}`}>
          {selected ? <CheckSquare size={19} className="text-accent" /> : <Square size={19} />}
        </button>
      ) : (
        <button type="button" className="row-leading" onClick={onPlay} aria-label={`Play ${track.title}`}>
          {numbered && <span className="track-number">{isCurrent ? '▶' : displayIndex + 1}</span>}
          <Artwork track={track} size="sm" playing={isCurrent && isPlaying} />
        </button>
      )}

      <button type="button" className="track-main" onClick={selectionMode ? onSelect : onPlay}>
        <span className="track-title-line">
          <strong>{track.title}</strong>
          {track.unsupported && <TriangleAlert size={13} className="text-warning" aria-label="Duration or codec needs playback check" />}
        </span>
        <span className="track-subline">
          <span>{track.artist}</span>
          {badge && <em className="codec-badge">{badge}</em>}
          {!showAlbum && track.album && <span className="mobile-album"> · {track.album}</span>}
        </span>
      </button>

      {showAlbum && <span className="track-album-cell" title={track.album}>{track.album}</span>}

      {reorderable && (
        <span className="row-reorder">
          <IconButton label={`Move ${track.title} up`} disabled={!canMoveUp} onClick={onMoveUp}><ArrowUp size={15} /></IconButton>
          <IconButton label={`Move ${track.title} down`} disabled={!canMoveDown} onClick={onMoveDown}><ArrowDown size={15} /></IconButton>
        </span>
      )}

      <span className="track-duration">{track.durationMs > 0 ? formatTime(track.durationMs) : '--:--'}</span>
      {!selectionMode && (
        <IconButton label={isLiked ? `Unlike ${track.title}` : `Like ${track.title}`} className={`row-like ${isLiked ? 'is-liked' : ''}`} onClick={onLike}>
          <Heart size={16} fill={isLiked ? 'currentColor' : 'none'} />
        </IconButton>
      )}
      <IconButton label={`More actions for ${track.title}`} onClick={onMore}><MoreHorizontal size={18} /></IconButton>
    </div>
  );
});

export function TrackList({
  tracks,
  contextLabel,
  showAlbum = true,
  numbered = false,
  reorderable = false,
  onReorder,
  onRemoveFromCollection,
  emptyTitle = 'No tracks here yet',
  emptyDescription = 'Add music or adjust your search to see tracks.',
  emptyAction,
}: TrackListProps) {
  const { favoriteIds, playTracks, toggleFavorite, notify } = useMusicData();
  const { player: playerSnapshot, enqueue } = useMusicPlayer();
  const [actionTrack, setActionTrack] = useState<MusicTrack | null>(null);
  const [selectionMode, setSelectionMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [playlistModalTracks, setPlaylistModalTracks] = useState<MusicTrack[]>([]);
  const [limit, setLimit] = useState(120);

  useEffect(() => {
    setLimit(120);
    setSelectedIds(new Set());
    setSelectionMode(false);
  }, [tracks]);

  const selectedTracks = useMemo(() => tracks.filter((track) => selectedIds.has(track.id)), [selectedIds, tracks]);
  const visible = tracks.slice(0, limit);

  if (!tracks.length) {
    return <EmptyState title={emptyTitle} description={emptyDescription}>{emptyAction}</EmptyState>;
  }

  const toggleSelected = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  return (
    <div className="track-list-wrap">
      <div className="list-utility-bar">
        <span>{tracks.length} track{tracks.length === 1 ? '' : 's'}</span>
        <div className="list-utility-actions">
          {tracks.length > 1 && (
            <button type="button" className={`chip-button ${selectionMode ? 'is-active' : ''}`} onClick={() => { setSelectionMode((value) => !value); setSelectedIds(new Set()); }}>
              {selectionMode ? <X size={14} /> : <CheckSquare size={14} />}
              {selectionMode ? 'Done' : 'Select'}
            </button>
          )}
          <button type="button" className="chip-button" onClick={() => void playTracks(tracks, 0, { label: contextLabel })}>
            <Play size={14} fill="currentColor" /> Play all
          </button>
        </div>
      </div>

      {selectionMode && (
        <div className="bulk-bar">
          <strong>{selectedTracks.length} selected</strong>
          <div>
            <button type="button" className="chip-button" disabled={!selectedTracks.length} onClick={() => { void playTracks(selectedTracks, 0, { label: `${selectedTracks.length} selected tracks` }); setSelectionMode(false); }}>
              <Play size={14} /> Play
            </button>
            <button type="button" className="chip-button" disabled={!selectedTracks.length} onClick={() => void enqueue(selectedTracks.map((track) => track.id), 'next').then((n) => notify(n ? `Queued ${n} track${n === 1 ? '' : 's'} to play next.` : 'Those tracks are already queued.', n ? 'success' : 'info'))}>
              <Plus size={14} /> Play next
            </button>
            <button type="button" className="chip-button" disabled={!selectedTracks.length} onClick={() => setPlaylistModalTracks(selectedTracks)}>
              <ListMusic size={14} /> Playlist
            </button>
            <button type="button" className="chip-button subtle" onClick={() => setSelectedIds(selectedIds.size === tracks.length ? new Set() : new Set(tracks.map((track) => track.id)))}>
              {selectedIds.size === tracks.length ? 'Clear' : 'All'}
            </button>
          </div>
        </div>
      )}

      <div className={`track-list ${showAlbum ? 'with-album' : ''}`} role="list" aria-label={contextLabel}>
        {visible.map((track, index) => {
          const isCurrent = playerSnapshot.currentTrackId === track.id;
          return (
            <TrackRow
              key={track.id}
              track={track}
              displayIndex={index}
              isCurrent={Boolean(isCurrent)}
              isPlaying={Boolean(isCurrent && playerSnapshot.isPlaying)}
              isLiked={favoriteIds.has(track.id)}
              showAlbum={showAlbum}
              numbered={numbered}
              selected={selectedIds.has(track.id)}
              selectionMode={selectionMode}
              reorderable={Boolean(reorderable && onReorder && !selectionMode)}
              canMoveUp={index > 0}
              canMoveDown={index < tracks.length - 1}
              onPlay={() => void playTracks(tracks, index, { label: contextLabel })}
              onSelect={() => toggleSelected(track.id)}
              onLike={() => toggleFavorite(track.id)}
              onMore={() => setActionTrack(track)}
              onMoveUp={() => onReorder?.(index, index - 1)}
              onMoveDown={() => onReorder?.(index, index + 1)}
            />
          );
        })}
      </div>

      {limit < tracks.length && (
        <div className="load-more-row">
          <button type="button" className="button button-secondary" onClick={() => setLimit((value) => value + 180)}>
            Show {Math.min(180, tracks.length - limit)} more · {tracks.length - limit} remaining
          </button>
        </div>
      )}

      <TrackActionsModal
        track={actionTrack}
        onClose={() => setActionTrack(null)}
        onRemoveFromCollection={onRemoveFromCollection}
        collectionName={contextLabel}
      />
      <BulkPlaylistModal tracks={playlistModalTracks} onClose={() => setPlaylistModalTracks([])} />
    </div>
  );
}
