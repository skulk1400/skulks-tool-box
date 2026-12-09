import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Album,
  ArrowRight,
  Check,
  Copy,
  Heart,
  Info,
  ListMusic,
  ListPlus,
  Mic2,
  Play,
  Plus,
  Trash2,
} from 'lucide-react';
import { Modal } from '../../../components/Modal';
import { formatBytes, formatLongDuration, formatTime } from '../lib/format';
import { albumKeyFor, normalizeSearch } from '../lib/library';
import { useMusicData, useMusicPlayer } from '../state/MusicContext';
import type { MusicTrack } from '../types';
import { Artwork } from './Artwork';

export function AddToPlaylistPicker({
  tracks,
  onDone,
}: {
  tracks: readonly MusicTrack[];
  onDone?: () => void;
}) {
  const { playlists, createPlaylist, addToPlaylist, notify } = useMusicData();
  const [newName, setNewName] = useState('');

  const addNew = () => {
    const playlist = createPlaylist(newName, tracks.map((track) => track.id));
    if (!playlist) return;
    setNewName('');
    notify(`Added ${playlist.trackIds.length} track${playlist.trackIds.length === 1 ? '' : 's'} to “${playlist.name}”.`, 'success');
    onDone?.();
  };

  return (
    <div className="playlist-picker">
      <form
        className="inline-create"
        onSubmit={(event) => {
          event.preventDefault();
          addNew();
        }}
      >
        <input
          value={newName}
          onChange={(event) => setNewName(event.target.value)}
          placeholder="New playlist name"
          maxLength={80}
          aria-label="New playlist name"
        />
        <button type="submit" className="button button-secondary" disabled={!newName.trim() || !tracks.length}>
          <Plus size={16} /> Create
        </button>
      </form>
      <div className="picker-list">
        {playlists.length === 0 && <p className="muted-callout">No playlists yet—create your first one above.</p>}
        {playlists.map((playlist) => {
          const allPresent = tracks.length > 0 && tracks.every((track) => playlist.trackIds.includes(track.id));
          return (
            <button
              type="button"
              key={playlist.id}
              className="picker-row"
              disabled={allPresent || !tracks.length}
              onClick={() => {
                const added = addToPlaylist(playlist.id, tracks.map((track) => track.id));
                notify(added ? `Added ${added} track${added === 1 ? '' : 's'} to “${playlist.name}”.` : 'Already in that playlist.', added ? 'success' : 'info');
                onDone?.();
              }}
            >
              <span className="picker-icon"><ListMusic size={18} /></span>
              <span><strong>{playlist.name}</strong><small>{playlist.trackIds.length} tracks</small></span>
              {allPresent ? <Check size={17} className="text-accent" /> : <Plus size={17} />}
            </button>
          );
        })}
      </div>
    </div>
  );
}

export function TrackActionsModal({
  track,
  onClose,
  onRemoveFromCollection,
  collectionName,
}: {
  track: MusicTrack | null;
  onClose: () => void;
  onRemoveFromCollection?: (track: MusicTrack) => void;
  collectionName?: string;
}) {
  const navigate = useNavigate();
  const { favoriteIds, toggleFavorite, removeFromLibrary, notify } = useMusicData();
  const { enqueue } = useMusicPlayer();
  const [view, setView] = useState<'root' | 'playlist' | 'details' | 'remove'>('root');

  useEffect(() => setView('root'), [track?.id]);
  if (!track) return null;
  const liked = favoriteIds.has(track.id);
  const isWebCopy = track.uri.startsWith('idb://');

  const go = (path: string) => {
    onClose();
    navigate(path);
  };

  const titles = { root: 'Track actions', playlist: 'Add to playlist', details: 'Track details', remove: 'Remove from STB?' } as const;

  return (
    <Modal open={Boolean(track)} onClose={onClose} title={titles[view]} variant="sheet">
      <div className="track-modal-summary">
        <Artwork track={track} size="md" />
        <div><strong>{track.title}</strong><span>{track.artist} · {track.album}</span></div>
      </div>

      {view === 'root' && (
        <div className="action-list">
          <button type="button" onClick={() => { void enqueue([track.id], 'next').then((added) => notify(added ? `“${track.title}” will play next.` : 'Already in the queue.', added ? 'success' : 'info')); onClose(); }}>
            <Play size={18} /><span><strong>Play next</strong><small>Insert directly after the current track</small></span><ArrowRight size={16} />
          </button>
          <button type="button" onClick={() => { void enqueue([track.id], 'end').then((added) => notify(added ? `Added “${track.title}” to queue.` : 'Already in the queue.', added ? 'success' : 'info')); onClose(); }}>
            <ListPlus size={18} /><span><strong>Add to queue</strong><small>Append to the end of this session</small></span><ArrowRight size={16} />
          </button>
          <button type="button" onClick={() => setView('playlist')}>
            <ListMusic size={18} /><span><strong>Add to playlist</strong><small>Choose an existing playlist or create one</small></span><ArrowRight size={16} />
          </button>
          <button type="button" onClick={() => { toggleFavorite(track.id); onClose(); }}>
            <Heart size={18} fill={liked ? 'currentColor' : 'none'} className={liked ? 'text-accent' : ''} />
            <span><strong>{liked ? 'Remove from Liked' : 'Save to Liked'}</strong></span>
          </button>
          <button type="button" onClick={() => go(`/music/album/${encodeURIComponent(albumKeyFor(track))}`)}>
            <Album size={18} /><span><strong>Go to album</strong><small>{track.album}</small></span>
          </button>
          <button type="button" onClick={() => go(`/music/artist/${encodeURIComponent(normalizeSearch(track.albumArtist || track.artist))}`)}>
            <Mic2 size={18} /><span><strong>Go to artist</strong><small>{track.albumArtist || track.artist}</small></span>
          </button>
          <button type="button" onClick={() => setView('details')}>
            <Info size={18} /><span><strong>Audio & file details</strong></span>
          </button>
          {onRemoveFromCollection && (
            <button type="button" onClick={() => { onRemoveFromCollection(track); onClose(); }}>
              <Trash2 size={18} /><span><strong>Remove from {collectionName ?? 'this playlist'}</strong><small>Keeps the track in your STB library</small></span>
            </button>
          )}
          <button type="button" className="danger-action" onClick={() => setView('remove')}>
            <Trash2 size={18} /><span><strong>Remove from STB library</strong><small>{isWebCopy ? 'Deletes the browser-stored copy' : 'Hides from STB; never deletes the phone file'}</small></span>
          </button>
        </div>
      )}

      {view === 'playlist' && <AddToPlaylistPicker tracks={[track]} onDone={onClose} />}

      {view === 'details' && (
        <div className="details-stack">
          <dl className="spec-list">
            <div><dt>Title</dt><dd>{track.title}</dd></div>
            <div><dt>Artist</dt><dd>{track.artist}</dd></div>
            <div><dt>Album</dt><dd>{track.album}{track.albumArtist ? ` · ${track.albumArtist}` : ''}</dd></div>
            <div><dt>Length</dt><dd>{formatTime(track.durationMs)} ({formatLongDuration(track.durationMs)})</dd></div>
            {track.trackNumber && <div><dt>Track / disc</dt><dd>{track.trackNumber}{track.discNumber ? ` · Disc ${track.discNumber}` : ''}</dd></div>}
            {track.year && <div><dt>Year</dt><dd>{track.year}</dd></div>}
            {track.genre && <div><dt>Genre / note</dt><dd>{track.genre}</dd></div>}
            <div><dt>Container</dt><dd>{track.fileName?.split('.').pop()?.toUpperCase() ?? track.mimeType ?? 'Audio'}</dd></div>
            <div><dt>Size</dt><dd>{formatBytes(track.sizeBytes)}</dd></div>
            {track.bitrateKbps && <div><dt>Bitrate</dt><dd>~{track.bitrateKbps} kbps</dd></div>}
            {track.sampleRateHz && <div><dt>Sample rate</dt><dd>{(track.sampleRateHz / 1000).toFixed(1)} kHz</dd></div>}
            {track.folder && <div><dt>Folder</dt><dd>{track.folder}</dd></div>}
            <div><dt>Source</dt><dd>{track.source === 'android-media' ? 'Android MediaStore' : track.source === 'android-document' ? 'Android file/folder picker' : track.source === 'web-demo' ? 'Original STB synth loop' : 'Browser IndexedDB'}</dd></div>
            <div><dt>Location ID</dt><dd className="mono wrap-anywhere">{isWebCopy ? `Local browser slot · ${track.fileName ?? track.id}` : track.uri}</dd></div>
          </dl>
          <div className="button-row">
            <button type="button" className="button button-secondary" onClick={() => setView('root')}>Back</button>
            <button
              type="button"
              className="button button-ghost"
              onClick={() => {
                void navigator.clipboard?.writeText(`${track.title} — ${track.artist} (${formatTime(track.durationMs)})`)
                  .then(() => notify('Track credit copied.', 'success'))
                  .catch(() => notify('Clipboard is unavailable in this context.', 'warning'));
              }}
            >
              <Copy size={15} /> Copy credit
            </button>
          </div>
        </div>
      )}

      {view === 'remove' && (
        <div className="confirm-stack">
          <p>
            {isWebCopy
              ? `This removes “${track.title}” and its browser-stored audio copy from STB. Your original file on disk is untouched.`
              : `This removes “${track.title}” from STB’s library, playlists and queue. It does not delete the file from your phone; a full MediaStore scan may add it again.`}
          </p>
          <div className="button-row end">
            <button type="button" className="button button-secondary" onClick={() => setView('root')}>Cancel</button>
            <button type="button" className="button button-danger" onClick={() => { void removeFromLibrary([track.id]); onClose(); }}>
              <Trash2 size={16} /> Remove from STB
            </button>
          </div>
        </div>
      )}
    </Modal>
  );
}

export function BulkPlaylistModal({ tracks, onClose }: { tracks: MusicTrack[]; onClose: () => void }) {
  return (
    <Modal open={tracks.length > 0} onClose={onClose} title={`Add ${tracks.length} track${tracks.length === 1 ? '' : 's'} to playlist`} variant="sheet">
      <AddToPlaylistPicker tracks={tracks} onDone={onClose} />
    </Modal>
  );
}

export function NamePlaylistModal({
  open,
  title,
  initialName = '',
  submitLabel = 'Create playlist',
  onSubmit,
  onClose,
}: {
  open: boolean;
  title: string;
  initialName?: string;
  submitLabel?: string;
  onSubmit: (name: string) => void;
  onClose: () => void;
}) {
  const [name, setName] = useState(initialName);
  useEffect(() => { if (open) setName(initialName); }, [initialName, open]);
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={title}
      footer={(
        <div className="button-row end">
          <button type="button" className="button button-secondary" onClick={onClose}>Cancel</button>
          <button
            type="button"
            className="button button-primary"
            disabled={!name.trim()}
            onClick={() => { onSubmit(name.trim()); onClose(); }}
          >
            {submitLabel}
          </button>
        </div>
      )}
    >
      <form onSubmit={(event) => { event.preventDefault(); if (name.trim()) { onSubmit(name.trim()); onClose(); } }}>
        <label className="field-label" htmlFor="playlist-name">Playlist name</label>
        <input id="playlist-name" value={name} onChange={(event) => setName(event.target.value)} maxLength={80} placeholder="e.g. Late drive, Gym, Nairobi mix" autoComplete="off" />
      </form>
    </Modal>
  );
}
