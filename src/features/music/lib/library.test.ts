import { describe, expect, it } from 'vitest';
import type { MusicTrack } from '../types';
import {
  albumKeyFor,
  cleanCredit,
  filterTracks,
  groupAlbums,
  groupArtists,
  isSupportedAudioName,
  mergeTracks,
  normalizeSearch,
  sortTracks,
  trackCreditKey,
  trackMatchKey,
} from './library';

function track(patch: Partial<MusicTrack> & Pick<MusicTrack, 'id' | 'title'>): MusicTrack {
  return {
    source: 'web-file',
    artist: 'Artist',
    album: 'Album',
    durationMs: 180_000,
    uri: `idb://${patch.id}`,
    dateAdded: 1000,
    ...patch,
  };
}

describe('library search, sort, grouping & merge', () => {
  it('normalizes accents and cleans unknown credits', () => {
    expect(normalizeSearch('  Kîambu Café ')).toBe('kiambu cafe');
    expect(cleanCredit('<unknown>', 'Unknown artist')).toBe('Unknown artist');
    expect(cleanCredit('  Sauti Sol  ', 'Unknown artist')).toBe('Sauti Sol');
  });

  it('filters across title, credits, album, genre and folder', () => {
    const list = [
      track({ id: '1', title: 'Foundry Pulse', artist: 'STB Bench', album: 'Test Signals', genre: 'Electronic' }),
      track({ id: '2', title: 'Nairobi Rain', artist: 'Amani', album: 'Jioni', folder: 'Music/Live' }),
    ];
    expect(filterTracks(list, 'café')).toHaveLength(0);
    expect(filterTracks([track({ id: '3', title: 'Café Loop' })], 'cafe')).toHaveLength(1);
    expect(filterTracks(list, 'amani   jioni')).toHaveLength(1); // phrase spans adjacent artist + album fields
    expect(filterTracks(list, 'amani electronic')).toHaveLength(0);
    expect(filterTracks(list, 'live').map((t) => t.id)).toEqual(['2']);
    expect(filterTracks(list, 'electronic').map((t) => t.id)).toEqual(['1']);
  });

  it('sorts naturally by title, disc/track, plays and recency', () => {
    const list = [
      track({ id: '10', title: 'Track 10', album: 'B', discNumber: 2, trackNumber: 1, dateAdded: 10 }),
      track({ id: '2', title: 'Track 2', album: 'A', discNumber: 1, trackNumber: 2, dateAdded: 30 }),
      track({ id: '1', title: 'Track 1', album: 'A', discNumber: 1, trackNumber: 1, dateAdded: 20 }),
    ];
    expect(sortTracks(list, 'title').map((t) => t.id)).toEqual(['1', '2', '10']);
    expect(sortTracks(list, 'album').map((t) => t.id)).toEqual(['1', '2', '10']);
    expect(sortTracks(list, 'recent').map((t) => t.id)).toEqual(['2', '1', '10']);
    expect(sortTracks(list, 'plays', { '10': 4, '1': 9 }).map((t) => t.id)).toEqual(['1', '10', '2']);
  });

  it('groups albums by album artist + title and labels multi-artist albums honestly', () => {
    const list = [
      track({ id: 'b', title: 'Second', album: 'Mixtape', albumArtist: 'Various', artist: 'Guest', trackNumber: 2, durationMs: 60_000 }),
      track({ id: 'a', title: 'First', album: 'Mixtape', albumArtist: 'Various', artist: 'Host', trackNumber: 1, year: 2024, durationMs: 90_000 }),
    ];
    const albums = groupAlbums(list);
    expect(albums).toHaveLength(1);
    expect(albums[0].tracks.map((t) => t.id)).toEqual(['a', 'b']);
    expect(albums[0].artist).toBe('Various artists');
    expect(albums[0].year).toBe(2024);
    expect(albums[0].durationMs).toBe(150_000);
    expect(albumKeyFor(list[0])).toBe('various::mixtape');
    const artists = groupArtists(list);
    expect(artists).toHaveLength(1);
    expect(artists[0].albumCount).toBe(1);
  });

  it('folds accents and repeated whitespace in credit & backup signatures', () => {
    const a = trackCreditKey({ title: 'Café   Pulse ', artist: '  AMANI ' });
    const b = trackCreditKey({ title: 'cafe pulse', artist: 'amani' });
    expect(a).toBe(b);
    expect(trackMatchKey({ title: 'Café  Pulse ', artist: 'AMANI', durationMs: 180_400 }))
      .toBe(trackMatchKey({ title: 'cafe pulse', artist: 'amani', durationMs: 180_900 }));
  });

  it('merges by ID, preserves artwork flags, and reports honest rescan counts', () => {
    const unchanged = track({ id: 'm1', source: 'android-media', title: 'Old', hasArtwork: true });
    const existing = [unchanged, track({ id: 'w1', source: 'web-file', title: 'Kept' })];
    const rescan = mergeTracks(existing, [track({ id: 'm1', source: 'android-media', title: 'Old', hasArtwork: true })], ['android-media']);
    expect(rescan).toMatchObject({ added: 0, updated: 0 });

    const merged = mergeTracks(existing, [track({ id: 'm1', source: 'android-media', title: 'New', hasArtwork: false })], ['android-media']);
    expect(merged.added).toBe(0);
    expect(merged.updated).toBe(1);
    expect(merged.tracks.map((t) => t.id).sort()).toEqual(['m1', 'w1']);
    expect(merged.tracks.find((t) => t.id === 'm1')).toMatchObject({ title: 'New', hasArtwork: true });
  });

  it('flags containers browsers commonly cannot decode without implying playback success', () => {
    expect(isSupportedAudioName('song.flac')).toBe(true);
    expect(isSupportedAudioName('voice.opus')).toBe(true);
    expect(isSupportedAudioName('legacy.wma')).toBe(false);
    expect(isSupportedAudioName('sacd.dsf')).toBe(false);
    expect(isSupportedAudioName('notes.txt', 'audio/wav')).toBe(true);
  });
});
