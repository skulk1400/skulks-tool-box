import { useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, ListMusic, Pencil, Play, Shuffle, Trash2 } from 'lucide-react';
import { EmptyState, IconButton } from '../../../components/Controls';
import { formatLongDuration, totalDurationMs } from '../lib/format';
import { groupAlbums, groupArtists } from '../lib/library';
import { useMusicData } from '../state/MusicContext';
import type { MusicTrack } from '../types';
import { Artwork } from '../components/Artwork';
import { TrackList } from '../components/TrackList';
import { NamePlaylistModal } from '../components/TrackActionsModal';

function safeDecode(value?: string): string {
  if (!value) return '';
  try { return decodeURIComponent(value); } catch { return value; }
}

export function CollectionPage({ kind }: { kind: 'album' | 'artist' | 'playlist' }) {
  const params = useParams<{ key: string }>();
  const key = safeDecode(params.key);
  const navigate = useNavigate();
  const {
    tracks,
    trackMap,
    playlists,
    playTracks,
    renamePlaylist,
    deletePlaylist,
    removeFromPlaylist,
    movePlaylistTrack,
    notify,
  } = useMusicData();
  const [editOpen, setEditOpen] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const album = useMemo(() => kind === 'album' ? groupAlbums(tracks).find((item) => item.key === key) : undefined, [key, kind, tracks]);
  const artist = useMemo(() => kind === 'artist' ? groupArtists(tracks).find((item) => item.key === key) : undefined, [key, kind, tracks]);
  const playlist = kind === 'playlist' ? playlists.find((item) => item.id === key) : undefined;

  if ((kind === 'album' && !album) || (kind === 'artist' && !artist) || (kind === 'playlist' && !playlist)) {
    return (
      <div className="page">
        <EmptyState
          icon={<ListMusic size={25} />}
          title={`${kind === 'playlist' ? 'Playlist' : kind === 'album' ? 'Album' : 'Artist'} not found`}
          description="It may have been removed or its files are no longer in this STB library."
        >
          <Link className="button button-primary" to="/music">Back to STB Music</Link>
        </EmptyState>
      </div>
    );
  }

  const title = kind === 'album' ? album!.title : kind === 'artist' ? artist!.name : playlist!.name;
  const list: MusicTrack[] = kind === 'album'
    ? album!.tracks
    : kind === 'artist'
      ? artist!.tracks
      : playlist!.trackIds.map((id) => trackMap.get(id)).filter((track): track is MusicTrack => Boolean(track));
  const missing = kind === 'playlist' ? playlist!.trackIds.length - list.length : 0;
  const subtitle = kind === 'album'
    ? `${album!.artist}${album!.year ? ` · ${album!.year}` : ''}`
    : kind === 'artist'
      ? `${artist!.albumCount} album${artist!.albumCount === 1 ? '' : 's'}`
      : playlist!.description || `Created ${new Date(playlist!.createdAt).toLocaleDateString()}`;
  const duration = formatLongDuration(totalDurationMs(list.map((track) => track.durationMs)));

  return (
    <div className="page collection-page">
      <div className="collection-nav">
        <button type="button" className="text-button" onClick={() => navigate(-1)}><ArrowLeft size={16} /> Back</button>
        {kind === 'playlist' && (
          <div className="button-row">
            <button type="button" className="button button-ghost button-small" onClick={() => setEditOpen(true)}><Pencil size={14} /> Rename</button>
            <button type="button" className="button button-ghost button-small danger-text" onClick={() => setConfirmDelete(true)}><Trash2 size={14} /> Delete</button>
          </div>
        )}
      </div>

      <header className="collection-hero">
        <Artwork track={list[0]} size="hero" />
        <div className="collection-hero-copy">
          <span className="eyebrow">{kind.toUpperCase()}</span>
          <h1>{title}</h1>
          <p>{subtitle}</p>
          <small>{list.length} track{list.length === 1 ? '' : 's'} · {duration}</small>
          <div className="button-row">
            <button type="button" className="button button-primary" disabled={!list.length} onClick={() => void playTracks(list, 0, { label: title })}>
              <Play size={16} fill="currentColor" /> Play
            </button>
            <button type="button" className="button button-secondary" disabled={!list.length} onClick={() => void playTracks(list, 0, { shuffle: true, label: `${title} · shuffled` })}>
              <Shuffle size={16} /> Shuffle
            </button>
          </div>
        </div>
      </header>

      {missing > 0 && (
        <div className="inline-alert alert-warning">
          {missing} saved track reference{missing === 1 ? ' is' : 's are'} not in the current device/browser library. Re-import or restore files to reconnect them.
        </div>
      )}

      {confirmDelete && kind === 'playlist' && (
        <div className="inline-alert alert-danger inline-confirm">
          <span>Delete “{title}”? Your audio files and other playlists stay untouched.</span>
          <button type="button" className="button button-danger button-small" onClick={() => { deletePlaylist(playlist!.id); notify(`Deleted playlist “${title}”.`, 'info'); navigate('/music?view=playlists', { replace: true }); }}>Delete playlist</button>
          <IconButton label="Keep playlist" onClick={() => setConfirmDelete(false)}>×</IconButton>
        </div>
      )}

      <TrackList
        tracks={list}
        contextLabel={title}
        numbered={kind !== 'artist'}
        showAlbum={kind !== 'album'}
        reorderable={kind === 'playlist'}
        onReorder={kind === 'playlist' ? (from, to) => movePlaylistTrack(playlist!.id, from, to) : undefined}
        onRemoveFromCollection={kind === 'playlist' ? (track) => removeFromPlaylist(playlist!.id, track.id) : undefined}
        emptyTitle="This playlist is empty"
        emptyDescription="Use any track’s ··· menu → Add to playlist to fill it."
      />

      {kind === 'playlist' && (
        <NamePlaylistModal
          open={editOpen}
          title="Rename playlist"
          initialName={playlist!.name}
          submitLabel="Save name"
          onClose={() => setEditOpen(false)}
          onSubmit={(name) => renamePlaylist(playlist!.id, name, playlist!.description)}
        />
      )}
    </div>
  );
}
