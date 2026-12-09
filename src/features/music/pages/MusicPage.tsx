import { useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  Album as AlbumIcon,
  ArrowDownWideNarrow,
  AudioLines,
  Disc3,
  History,
  ListMusic,
  Mic2,
  Pause,
  Play,
  Plus,
  Search,
  ShieldCheck,
  Shuffle,
  SlidersHorizontal,
  Smartphone,
  Sparkles,
  Waves,
  X,
} from 'lucide-react';
import { EmptyState, IconButton, SegmentedControl } from '../../../components/Controls';
import { StbMark } from '../../../brand/StbLogo';
import { formatLongDuration, totalDurationMs } from '../lib/format';
import { filterTracks, groupAlbums, groupArtists, sortTracks } from '../lib/library';
import { useMusicData, useOptionalMusicPlayer } from '../state/MusicContext';
import type { LibrarySort, MusicTrack, MusicView } from '../types';
import { AddMusicModal } from '../components/AddMusicModal';
import { Artwork } from '../components/Artwork';
import { DspPanel } from '../components/DspPanel';
import { TrackList } from '../components/TrackList';
import { NamePlaylistModal } from '../components/TrackActionsModal';

const VIEWS: readonly MusicView[] = ['songs', 'albums', 'artists', 'playlists', 'favorites', 'dsp'];

function parseView(value: string | null): MusicView {
  return VIEWS.includes(value as MusicView) ? (value as MusicView) : 'songs';
}

export function MusicPage() {
  const {
    ready,
    nativeAndroid,
    persistentMetadata,
    tracks,
    trackMap,
    playlists,
    favoriteIds,
    playCounts,
    recentIds,
    busy,
    playTracks,
    createPlaylist,
    loadDemoLoops,
  } = useMusicData();
  const playerContext = useOptionalMusicPlayer();
  const [searchParams, setSearchParams] = useSearchParams();
  const view = parseView(searchParams.get('view'));
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<LibrarySort>('title');
  const [addOpen, setAddOpen] = useState(false);
  const [newPlaylistOpen, setNewPlaylistOpen] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null);

  const setView = (next: MusicView) => {
    setSearchParams(next === 'songs' ? {} : { view: next }, { preventScrollReset: true });
  };

  const searched = useMemo(() => filterTracks(tracks, query), [query, tracks]);
  const sortedSongs = useMemo(() => sortTracks(searched, sort, sort === 'plays' ? playCounts : undefined), [playCounts, searched, sort]);
  const albums = useMemo(() => groupAlbums(searched), [searched]);
  const artists = useMemo(() => groupArtists(searched), [searched]);
  const filteredPlaylists = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q ? playlists.filter((item) => `${item.name} ${item.description ?? ''}`.toLowerCase().includes(q)) : playlists;
  }, [playlists, query]);
  const likedTracks = useMemo(() => {
    const liked = [...favoriteIds].reverse().map((id) => trackMap.get(id)).filter((track): track is MusicTrack => Boolean(track));
    return filterTracks(liked, query);
  }, [favoriteIds, query, trackMap]);
  const recentTracks = useMemo(() => recentIds.map((id) => trackMap.get(id)).filter((track): track is MusicTrack => Boolean(track)).slice(0, 8), [recentIds, trackMap]);
  const libraryDuration = useMemo(() => formatLongDuration(totalDurationMs(tracks.map((track) => track.durationMs))), [tracks]);
  const player = playerContext?.player;
  const currentTrack = player?.currentTrackId ? trackMap.get(player.currentTrackId) ?? player.queue[player.currentIndex] : null;

  if (!ready) {
    return (
      <div className="music-boot">
        <StbMark size={54} />
        <strong>Opening STB Music…</strong>
        <span>Restoring local library and audio graph</span>
      </div>
    );
  }

  return (
    <div className="page music-page">
      <header className="music-hero-header">
        <div className="music-heading">
          <span className="module-kicker"><AudioLines size={14} /> MODULE 01 · STB MUSIC</span>
          <h1>Your music, on two decks.</h1>
          <p>
            {tracks.length
              ? `${tracks.length.toLocaleString()} track${tracks.length === 1 ? '' : 's'} · ${libraryDuration}${player ? ` · ${player.capabilities.backendLabel}` : ''}`
              : 'Local library playback with real crossfade, 10-band EQ, playlists and zero uploads.'}
          </p>
        </div>
        <div className="music-header-actions">
          <button type="button" className="button button-primary" onClick={() => setAddOpen(true)} disabled={busy.active}>
            <Plus size={17} /> Add music
          </button>
          <button
            type="button"
            className="button button-secondary"
            disabled={!searched.length || busy.active}
            onClick={() => void playTracks(searched, 0, { shuffle: true, label: query ? `Shuffle · “${query}”` : 'Shuffle all songs' })}
          >
            <Shuffle size={16} /> Shuffle
          </button>
        </div>
      </header>

      {!nativeAndroid && (
        <div className="platform-strip">
          <Smartphone size={16} />
          <span>Web mode uses dual-deck Web Audio. For screen-off playback, MediaStore scanning and lock-screen controls, install the Android APK.</span>
          <Link to="/download">Get STB for Android</Link>
        </div>
      )}

      {!persistentMetadata && (
        <div className="inline-alert alert-warning">
          This browser blocked IndexedDB. Imported audio may only survive until this tab closes; export a metadata backup from Settings.
        </div>
      )}

      {busy.active && (
        <div className="busy-banner" role="status" aria-live="polite">
          <div><strong>{busy.label}</strong><span>{busy.total ? `${busy.done} / ${busy.total}` : 'Working…'}</span></div>
          <progress value={busy.total ? busy.done : undefined} max={busy.total || undefined} />
        </div>
      )}

      {tracks.length > 0 && (
        <div className="music-toolbar">
          <SegmentedControl<MusicView>
            label="Music library sections"
            scrollable
            value={view}
            onChange={setView}
            options={[
              { value: 'songs', label: 'Songs', count: tracks.length },
              { value: 'albums', label: 'Albums', count: albums.length },
              { value: 'artists', label: 'Artists', count: artists.length },
              { value: 'playlists', label: 'Playlists', count: playlists.length },
              { value: 'favorites', label: 'Liked', count: favoriteIds.size },
              { value: 'dsp', label: 'EQ & Crossfade' },
            ]}
          />
          {view !== 'dsp' && (
            <div className="music-filters">
              <div className="search-box">
                <Search size={16} aria-hidden="true" />
                <input
                  ref={searchRef}
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder={`Filter ${view === 'favorites' ? 'liked songs' : view}…`}
                  aria-label="Filter music library"
                />
                {query && <IconButton label="Clear search" onClick={() => { setQuery(''); searchRef.current?.focus(); }}><X size={15} /></IconButton>}
              </div>
              {view === 'songs' && (
                <label className="sort-select">
                  <ArrowDownWideNarrow size={15} aria-hidden="true" />
                  <span className="sr-only">Sort songs</span>
                  <select value={sort} onChange={(event) => setSort(event.target.value as LibrarySort)}>
                    <option value="title">Title A–Z</option>
                    <option value="artist">Artist</option>
                    <option value="album">Album & track #</option>
                    <option value="recent">Recently added</option>
                    <option value="plays">Most played</option>
                    <option value="duration">Longest first</option>
                  </select>
                </label>
              )}
              {view === 'playlists' && (
                <button type="button" className="button button-secondary button-small" onClick={() => setNewPlaylistOpen(true)}>
                  <Plus size={15} /> New playlist
                </button>
              )}
            </div>
          )}
        </div>
      )}

      {tracks.length === 0 && view !== 'dsp' ? (
        <section className="music-welcome">
          <div className="welcome-deck-card">
            <div className="welcome-card-top">
              <span className="eyebrow"><StbMark size={18} bare /> DECK A + DECK B</span>
              <span className="status-dot">READY</span>
            </div>
            <h2>Build your first session</h2>
            <p>
              {nativeAndroid
                ? 'Scan Music & audio on this phone, or grant access to just the files/folders you choose.'
                : 'Load your own MP3, FLAC, M4A, Ogg/Opus or WAV files—or hear the crossfade immediately with two original STB synth loops.'}
            </p>
            <div className="welcome-actions">
              <button type="button" className="button button-primary button-large" onClick={() => setAddOpen(true)} disabled={busy.active}>
                <Plus size={18} /> {nativeAndroid ? 'Add or scan music' : 'Choose your audio'}
              </button>
              {!nativeAndroid && (
                <button type="button" className="button button-secondary button-large" onClick={() => void loadDemoLoops(true)} disabled={busy.active}>
                  <Sparkles size={17} /> Play STB test loops
                </button>
              )}
            </div>
            <div className="welcome-feature-grid">
              <div><Waves size={18} /><strong>0–12s crossfade</strong><span>Equal-power, linear or S-curve</span></div>
              <div><SlidersHorizontal size={18} /><strong>10-band EQ</strong><span>13 presets, bass shelf & headroom</span></div>
              <div><ListMusic size={18} /><strong>Real queue & playlists</strong><span>Play next, reorder, backup</span></div>
              <div><ShieldCheck size={18} /><strong>No uploads</strong><span>Your audio stays on your device</span></div>
            </div>
          </div>
          <div className="welcome-side">
            <span className="eyebrow">BUILT INTO V0.1</span>
            <ul className="check-list">
              <li>Gapless advance when crossfade is off (native ExoPlayer)</li>
              <li>Shuffle, Repeat All / One, play counts & recent history</li>
              <li>Sleep timer by minutes or end of current track</li>
              <li>0.75×–1.5× speed with pitch preservation</li>
              <li>{nativeAndroid ? 'Background service, audio focus & headset controls' : 'Browser Media Session keys where supported'}</li>
            </ul>
            <button type="button" className="text-button" onClick={() => setView('dsp')}>
              Inspect the DSP rack before adding audio →
            </button>
          </div>
        </section>
      ) : (
        <>
          {view === 'songs' && (
            <div className="view-stack">
              {!query && recentTracks.length > 0 && (
                <section className="recent-section">
                  <div className="section-heading-inline"><h2><History size={16} /> Jump back in</h2></div>
                  <div className="recent-rail">
                    {recentTracks.map((track) => {
                      const active = player?.currentTrackId === track.id;
                      return (
                        <button
                          type="button"
                          key={track.id}
                          className={`recent-card ${active ? 'is-current' : ''}`}
                          onClick={() => {
                            if (active) void playerContext?.playPause();
                            else void playTracks(tracks, tracks.findIndex((item) => item.id === track.id), { label: 'Recent plays' });
                          }}
                        >
                          <Artwork track={track} size="md" playing={Boolean(active && player?.isPlaying)} />
                          <span><strong>{track.title}</strong><small>{track.artist}</small></span>
                          {active && player?.isPlaying ? <Pause size={15} /> : <Play size={15} fill="currentColor" />}
                        </button>
                      );
                    })}
                  </div>
                </section>
              )}
              <TrackList
                tracks={sortedSongs}
                contextLabel={query ? `Search · ${query}` : 'All songs'}
                emptyTitle="No matching songs"
                emptyDescription={`Nothing in your library matches “${query}”. Try artist, album or folder.`}
                emptyAction={<button type="button" className="button button-secondary" onClick={() => setQuery('')}>Clear filter</button>}
              />
            </div>
          )}

          {view === 'albums' && (
            albums.length ? (
              <div className="collection-grid">
                {albums.map((album) => (
                  <article key={album.key} className="collection-card">
                    <Link to={`/music/album/${encodeURIComponent(album.key)}`} className="collection-art-link">
                      <Artwork track={album.tracks[0]} size="lg" />
                    </Link>
                    <div className="collection-card-copy">
                      <Link to={`/music/album/${encodeURIComponent(album.key)}`}><strong>{album.title}</strong></Link>
                      <span>{album.artist}{album.year ? ` · ${album.year}` : ''}</span>
                      <small>{album.tracks.length} track{album.tracks.length === 1 ? '' : 's'} · {formatLongDuration(album.durationMs)}</small>
                    </div>
                    <IconButton label={`Play ${album.title}`} className="card-play" onClick={() => void playTracks(album.tracks, 0, { label: album.title })}>
                      <Play size={16} fill="currentColor" />
                    </IconButton>
                  </article>
                ))}
              </div>
            ) : <EmptyState icon={<AlbumIcon size={25} />} title="No matching albums" description="Clear your filter to see all albums." />
          )}

          {view === 'artists' && (
            artists.length ? (
              <div className="artist-grid">
                {artists.map((artist) => (
                  <article key={artist.key} className="artist-card">
                    <Link to={`/music/artist/${encodeURIComponent(artist.key)}`} className="artist-avatar">
                      <Artwork track={artist.tracks[0]} size="lg" />
                    </Link>
                    <div>
                      <Link to={`/music/artist/${encodeURIComponent(artist.key)}`}><strong>{artist.name}</strong></Link>
                      <span>{artist.albumCount} album{artist.albumCount === 1 ? '' : 's'} · {artist.tracks.length} track{artist.tracks.length === 1 ? '' : 's'}</span>
                    </div>
                    <IconButton label={`Play ${artist.name}`} onClick={() => void playTracks(artist.tracks, 0, { label: artist.name })}><Play size={16} fill="currentColor" /></IconButton>
                  </article>
                ))}
              </div>
            ) : <EmptyState icon={<Mic2 size={25} />} title="No matching artists" description="Clear your filter to see all artists." />
          )}

          {view === 'playlists' && (
            <div className="view-stack">
              {filteredPlaylists.length ? (
                <div className="playlist-grid">
                  {filteredPlaylists.map((playlist) => {
                    const list = playlist.trackIds.map((id) => trackMap.get(id)).filter((track): track is MusicTrack => Boolean(track));
                    return (
                      <article key={playlist.id} className="playlist-card">
                        <Link to={`/music/playlist/${playlist.id}`} className="playlist-card-main">
                          <Artwork track={list[0]} size="md" />
                          <span>
                            <strong>{playlist.name}</strong>
                            <small>{list.length} track{list.length === 1 ? '' : 's'}{playlist.description ? ` · ${playlist.description}` : ''}</small>
                          </span>
                        </Link>
                        <IconButton label={`Play ${playlist.name}`} disabled={!list.length} onClick={() => void playTracks(list, 0, { label: playlist.name })}>
                          <Play size={16} fill="currentColor" />
                        </IconButton>
                      </article>
                    );
                  })}
                </div>
              ) : (
                <EmptyState icon={<ListMusic size={25} />} title={query ? 'No matching playlists' : 'Make a playlist for any job'} description={query ? 'Try a different playlist name.' : 'Create one here, from any track menu, or save the current queue.'}>
                  {!query && <button type="button" className="button button-primary" onClick={() => setNewPlaylistOpen(true)}><Plus size={16} /> New playlist</button>}
                </EmptyState>
              )}
            </div>
          )}

          {view === 'favorites' && (
            <TrackList
              tracks={likedTracks}
              contextLabel="Liked songs"
              emptyTitle={query ? 'No liked songs match' : 'No liked songs yet'}
              emptyDescription={query ? 'Try another search.' : 'Tap the heart on any track or in the player to keep it here.'}
            />
          )}
        </>
      )}

      {view === 'dsp' && playerContext && <DspPanel />}

      {currentTrack && view !== 'dsp' && tracks.length > 0 && (
        <div className="now-playing-inline-hint">
          <Disc3 size={15} className={player?.isPlaying ? 'spin-slow' : ''} />
          <span>{player?.isPlaying ? 'Playing' : 'Paused'}: <strong>{currentTrack.title}</strong></span>
          <Link to="/music/player">Open player</Link>
        </div>
      )}

      <AddMusicModal open={addOpen} onClose={() => setAddOpen(false)} />
      <NamePlaylistModal
        open={newPlaylistOpen}
        title="New playlist"
        onClose={() => setNewPlaylistOpen(false)}
        onSubmit={(name) => { createPlaylist(name); }}
      />
      <span className="sr-only" aria-live="polite">{tracks.length ? `${tracks.length} tracks in library` : ''}</span>
    </div>
  );
}
