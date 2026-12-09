import { describe, expect, it } from 'vitest';
import { readAudioMetadata } from './metadata';

const encoder = new TextEncoder();

function makeFile(bytes: Uint8Array, name: string, type: string): File {
  const buffer = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(buffer).set(bytes);
  return new File([buffer], name, { type });
}

function syncSafeBytes(size: number): number[] {
  return [(size >> 21) & 0x7f, (size >> 14) & 0x7f, (size >> 7) & 0x7f, size & 0x7f];
}

function concat(...parts: Array<Uint8Array | number[]>): Uint8Array {
  const arrays = parts.map((p) => (p instanceof Uint8Array ? p : new Uint8Array(p)));
  const total = arrays.reduce((sum, a) => sum + a.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const a of arrays) { out.set(a, offset); offset += a.length; }
  return out;
}

function id3FrameV23(id: string, text: string): Uint8Array {
  const body = concat([3], encoder.encode(text)); // UTF-8 encoding byte for test simplicity
  const size = body.length;
  return concat(encoder.encode(id), [(size >>> 24) & 0xff, (size >>> 16) & 0xff, (size >>> 8) & 0xff, size & 0xff, 0, 0], body);
}

function id3Tag(version: 3 | 4, frames: Uint8Array[]): Uint8Array {
  const body = concat(...frames);
  const header = concat([0x49, 0x44, 0x33, version, 0, 0], syncSafeBytes(body.length));
  const audioTail = new Uint8Array(256);
  return concat(header, body, audioTail);
}

function id3v1Only(): Uint8Array {
  const tag = new Uint8Array(128);
  tag.set(encoder.encode('TAG'), 0);
  tag.set(encoder.encode('Legacy Title'), 3);
  tag.set(encoder.encode('Legacy Artist'), 33);
  tag.set(encoder.encode('Legacy Album'), 63);
  tag.set(encoder.encode('1999'), 93);
  tag[125] = 0;
  tag[126] = 7;
  return concat(new Uint8Array(64), tag);
}

function u24(value: number): number[] {
  return [(value >>> 16) & 0xff, (value >>> 8) & 0xff, value & 0xff];
}

function flacFixture(): Uint8Array {
  const streamInfo = new Uint8Array(34);
  const sampleRate = 44_100;
  const totalSamples = sampleRate * 12; // exactly 12s
  // 20-bit sample rate across bytes 10..12 high nibble; 36-bit total samples across low nibble of 12 + 13..16 (+17 unused high bits)
  streamInfo[10] = (sampleRate >>> 12) & 0xff;
  streamInfo[11] = (sampleRate >>> 4) & 0xff;
  streamInfo[12] = ((sampleRate & 0x0f) << 4) | Math.floor(totalSamples / 2 ** 32) & 0x0f;
  streamInfo[13] = (totalSamples >>> 24) & 0xff;
  streamInfo[14] = (totalSamples >>> 16) & 0xff;
  streamInfo[15] = (totalSamples >>> 8) & 0xff;
  streamInfo[16] = totalSamples & 0xff;

  const leString = (value: string): Uint8Array => {
    const bytes = encoder.encode(value);
    const len = bytes.length;
    return concat([len & 0xff, (len >>> 8) & 0xff, (len >>> 16) & 0xff, (len >>> 24) & 0xff], bytes);
  };
  const comments = ['TITLE=Amber Circuit', 'ARTIST=STB Bench', 'ALBUM=Test Signals', 'DATE=2026', 'TRACKNUMBER=2/2', 'DISCNUMBER=1'];
  const vorbis = concat(
    leString('stb-test'),
    [comments.length, 0, 0, 0],
    ...comments.map(leString),
  );
  return concat(
    encoder.encode('fLaC'),
    [0x00], u24(streamInfo.length), streamInfo,
    [0x84], u24(vorbis.length), vorbis, // last-metadata-block + type 4
    new Uint8Array(32),
  );
}

function fourCC(type: string): Uint8Array {
  // ISO BMFF atom types are 4 raw bytes; '©nam' uses byte 0xA9, not 2-byte UTF-8 '©'.
  const out = new Uint8Array(4);
  for (let i = 0; i < 4; i += 1) out[i] = type.charCodeAt(i) & 0xff;
  return out;
}

function box(type: string, ...children: Array<Uint8Array | number[]>): Uint8Array {
  const payload = concat(...children);
  const size = payload.length + 8;
  return concat([(size >>> 24) & 0xff, (size >>> 16) & 0xff, (size >>> 8) & 0xff, size & 0xff], fourCC(type), payload);
}

function ilstText(type: string, value: string): Uint8Array {
  return box(type, box('data', [0, 0, 0, 1, 0, 0, 0, 0], encoder.encode(value)));
}

function mp4Fixture(): Uint8Array {
  const mvhd = new Uint8Array(28);
  const view = new DataView(mvhd.buffer);
  view.setUint32(12, 1000); // timescale
  view.setUint32(16, 95_500); // duration
  const trknPayload = new Uint8Array([0, 0, 0, 4, 0, 9, 0, 0]);
  const ilst = box(
    'ilst',
    ilstText('\u00a9nam', 'M4A Title'),
    ilstText('\u00a9ART', 'M4A Artist'),
    ilstText('\u00a9alb', 'M4A Album'),
    ilstText('aART', 'M4A Album Artist'),
    box('trkn', box('data', [0, 0, 0, 0, 0, 0, 0, 0], trknPayload)),
  );
  const meta = box('meta', [0, 0, 0, 0], ilst);
  const udta = box('udta', meta);
  const moov = box('moov', box('mvhd', mvhd), udta);
  return concat(box('ftyp', encoder.encode('M4A ')), moov);
}

describe('browser audio tag parser (Node: no HTMLAudio probe)', () => {
  it('reads ID3v2.3 text frames, track/disc pairs and year', async () => {
    const bytes = id3Tag(3, [
      id3FrameV23('TIT2', 'Foundry Pulse'),
      id3FrameV23('TPE1', 'STB Bench'),
      id3FrameV23('TALB', 'Test Signals'),
      id3FrameV23('TPE2', 'Skulk'),
      id3FrameV23('TYER', '2026'),
      id3FrameV23('TRCK', '1/2'),
      id3FrameV23('TPOS', '2/2'),
      id3FrameV23('TCON', '(17)Electronic'),
    ]);
    const file = makeFile(bytes, 'fallback.mp3', 'audio/mpeg');
    const meta = await readAudioMetadata(file, 'Imports');
    expect(meta).toMatchObject({
      title: 'Foundry Pulse', artist: 'STB Bench', album: 'Test Signals',
      albumArtist: 'Skulk', year: 2026, trackNumber: 1, discNumber: 2, genre: 'Electronic', durationMs: 0,
    });
  });

  it('reads ID3v2.4 sync-safe frame sizes', async () => {
    const text = 'Long '.repeat(40) + 'Title'; // > 127 bytes exercises sync-safe byte 2
    const body = concat([3], encoder.encode(text));
    const frame = concat(encoder.encode('TIT2'), syncSafeBytes(body.length), [0, 0], body);
    const file = makeFile(id3Tag(4, [frame]), 'x.mp3', 'audio/mpeg');
    expect((await readAudioMetadata(file)).title).toBe(text);
  });

  it('falls back to ID3v1 and then to filename parsing', async () => {
    const legacy = await readAudioMetadata(makeFile(id3v1Only(), 'x.mp3', 'audio/mpeg'));
    expect(legacy).toMatchObject({ title: 'Legacy Title', artist: 'Legacy Artist', album: 'Legacy Album', year: 1999, trackNumber: 7 });
    const named = await readAudioMetadata(makeFile(new Uint8Array(40), '04 - Amani - Jioni.mp3', 'audio/mpeg'), 'Downloads');
    expect(named).toMatchObject({ title: 'Jioni', artist: 'Amani', album: 'Downloads' });
  });

  it('reads FLAC STREAMINFO duration and Vorbis comments', async () => {
    const file = makeFile(flacFixture(), 'loop.flac', 'audio/flac');
    const meta = await readAudioMetadata(file);
    expect(meta).toMatchObject({ title: 'Amber Circuit', artist: 'STB Bench', album: 'Test Signals', year: 2026, trackNumber: 2, discNumber: 1, durationMs: 12_000 });
  });

  it('reads MP4 mvhd duration and ilst metadata atoms', async () => {
    const file = makeFile(mp4Fixture(), 'song.m4a', 'audio/mp4');
    const meta = await readAudioMetadata(file);
    expect(meta).toMatchObject({
      title: 'M4A Title', artist: 'M4A Artist', album: 'M4A Album',
      albumArtist: 'M4A Album Artist', trackNumber: 4, durationMs: 95_500,
    });
  });
});
