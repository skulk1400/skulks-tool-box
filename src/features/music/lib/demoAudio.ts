import type { MusicTrack } from '../types';
import { saveArtworkBlob, saveAudioBlob } from '../storage/db';

const SAMPLE_RATE = 22_050;
const DURATION_SECONDS = 26;

function midi(note: number): number {
  return 440 * 2 ** ((note - 69) / 12);
}

function softClip(value: number): number {
  return Math.tanh(value * 1.15) * 0.82;
}

function encodeWav(samples: Float32Array): Blob {
  const dataBytes = samples.length * 2;
  const buffer = new ArrayBuffer(44 + dataBytes);
  const view = new DataView(buffer);
  const text = (offset: number, value: string) => {
    for (let i = 0; i < value.length; i += 1) view.setUint8(offset + i, value.charCodeAt(i));
  };
  text(0, 'RIFF');
  view.setUint32(4, 36 + dataBytes, true);
  text(8, 'WAVE');
  text(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, SAMPLE_RATE, true);
  view.setUint32(28, SAMPLE_RATE * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  text(36, 'data');
  view.setUint32(40, dataBytes, true);
  for (let i = 0; i < samples.length; i += 1) {
    view.setInt16(44 + i * 2, Math.max(-1, Math.min(1, samples[i])) * 0x7fff, true);
  }
  return new Blob([buffer], { type: 'audio/wav' });
}

function seededNoise(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return (state / 0xffffffff) * 2 - 1;
  };
}

function synthesizeFoundryPulse(): Float32Array {
  const length = SAMPLE_RATE * DURATION_SECONDS;
  const out = new Float32Array(length);
  const noise = seededNoise(0x57b0001);
  const bpm = 104;
  const beat = 60 / bpm;
  const bassNotes = [40, 40, 43, 38, 40, 47, 43, 38];
  const chords = [[52, 55, 59], [50, 54, 57], [47, 50, 54], [50, 54, 57]];
  for (let i = 0; i < length; i += 1) {
    const t = i / SAMPLE_RATE;
    const beatPos = t / beat;
    const beatIndex = Math.floor(beatPos);
    const inBeat = (beatPos - beatIndex) * beat;
    const step = Math.floor(beatPos * 2);
    const stepPhase = (beatPos * 2 - step) * (beat / 2);
    let sample = 0;
    if (beatIndex % 2 === 0 || inBeat < 0.09) {
      const kickEnv = Math.exp(-inBeat * 18);
      const phase = 2 * Math.PI * (46 * inBeat + 3.2 * (1 - Math.exp(-inBeat * 28)));
      sample += Math.sin(phase) * kickEnv * 0.58;
    }
    if (step % 2 === 1) sample += noise() * Math.exp(-stepPhase * 75) * 0.12;
    if (beatIndex % 4 === 2) sample += noise() * Math.exp(-inBeat * 24) * 0.16;
    const bassFreq = midi(bassNotes[Math.floor(beatPos / 2) % bassNotes.length]);
    const bassEnv = Math.min(1, stepPhase * 45) * Math.exp(-stepPhase * 5.5);
    sample += (Math.sin(2 * Math.PI * bassFreq * t) + 0.25 * Math.sin(4 * Math.PI * bassFreq * t)) * bassEnv * 0.28;
    const chord = chords[Math.floor(beatPos / 8) % chords.length];
    const chordPhase = (beatPos % 8) * beat;
    const padEnv = Math.min(1, chordPhase * 2.5) * Math.min(1, (8 * beat - chordPhase) * 2.5);
    chord.forEach((note, idx) => {
      const f = midi(note);
      sample += Math.sin(2 * Math.PI * f * t + idx * 0.6) * padEnv * 0.045;
    });
    const edge = Math.min(1, t / 0.03, (DURATION_SECONDS - t) / 0.03);
    out[i] = softClip(sample) * Math.max(0, edge);
  }
  return out;
}

function synthesizeAmberCircuit(): Float32Array {
  const length = SAMPLE_RATE * DURATION_SECONDS;
  const out = new Float32Array(length);
  const noise = seededNoise(0x57b0002);
  const bpm = 118;
  const beat = 60 / bpm;
  const arp = [57, 60, 64, 67, 64, 60, 55, 59, 62, 67, 62, 59];
  for (let i = 0; i < length; i += 1) {
    const t = i / SAMPLE_RATE;
    const pos = (t / beat) * 2;
    const step = Math.floor(pos);
    const dt = (pos - step) * (beat / 2);
    let sample = 0;
    const note = arp[step % arp.length];
    const freq = midi(note);
    const pluck = Math.min(1, dt * 90) * Math.exp(-dt * 9);
    sample += (Math.sin(2 * Math.PI * freq * t) + 0.35 * Math.sin(2 * Math.PI * freq * 2 * t)) * pluck * 0.24;
    const beatPos = t / beat;
    const inBeat = (beatPos - Math.floor(beatPos)) * beat;
    const root = step % 24 < 12 ? 45 : 41;
    sample += Math.sin(2 * Math.PI * midi(root) * t) * Math.exp(-inBeat * 7) * 0.26;
    if (Math.floor(beatPos) % 2 === 0) sample += Math.sin(2 * Math.PI * (55 * inBeat + 2 * (1 - Math.exp(-inBeat * 30)))) * Math.exp(-inBeat * 20) * 0.42;
    sample += noise() * Math.exp(-dt * 95) * 0.07;
    const delayDt = dt + beat * 0.75;
    sample += Math.sin(2 * Math.PI * midi(arp[(step + 9) % arp.length]) * t) * Math.exp(-delayDt * 8) * 0.06;
    const edge = Math.min(1, t / 0.03, (DURATION_SECONDS - t) / 0.03);
    out[i] = softClip(sample) * Math.max(0, edge);
  }
  return out;
}

function demoCover(title: string, variant: 1 | 2): Blob {
  const bars = variant === 1
    ? '<path d="M76 154V86h20v68zm32 0V58h20v96zm32 0V72h20v82zm32 0V96h20v58z" fill="#f2a900"/>'
    : '<path d="M66 132l28-44 28 56 28-72 28 60 22-28" fill="none" stroke="#f2a900" stroke-width="12" stroke-linejoin="round" stroke-linecap="round"/>';
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 256 256"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop stop-color="${variant === 1 ? '#1c252d' : '#261f17'}"/><stop offset="1" stop-color="#0d1013"/></linearGradient></defs><rect width="256" height="256" rx="42" fill="url(#g)"/><path d="M28 196h200" stroke="#33404b" stroke-width="2"/>${bars}<text x="28" y="38" fill="#94a0ab" font-family="system-ui,sans-serif" font-size="12" letter-spacing="2">STB TEST BENCH</text><text x="28" y="226" fill="#f3f5f7" font-family="system-ui,sans-serif" font-size="15" font-weight="700">${title}</text></svg>`;
  return new Blob([svg], { type: 'image/svg+xml' });
}

export async function createDemoTracks(): Promise<MusicTrack[]> {
  const now = Date.now();
  const specs = [
    { id: 'web-demo:foundry-pulse', title: 'Foundry Pulse', bpm: '104 BPM', synth: synthesizeFoundryPulse, variant: 1 as const },
    { id: 'web-demo:amber-circuit', title: 'Amber Circuit', bpm: '118 BPM', synth: synthesizeAmberCircuit, variant: 2 as const },
  ];
  const tracks: MusicTrack[] = [];
  for (const spec of specs) {
    const wav = encodeWav(spec.synth());
    await saveAudioBlob(spec.id, wav);
    await saveArtworkBlob(spec.id, demoCover(spec.title, spec.variant));
    tracks.push({
      id: spec.id,
      source: 'web-demo',
      title: spec.title,
      artist: 'STB Test Bench',
      album: 'Crossfade Lab · Original Loops',
      trackNumber: spec.variant,
      durationMs: DURATION_SECONDS * 1000,
      uri: `idb://${spec.id}`,
      fileName: `${spec.title}.wav`,
      mimeType: 'audio/wav',
      sizeBytes: wav.size,
      bitrateKbps: Math.round((SAMPLE_RATE * 16) / 1000),
      sampleRateHz: SAMPLE_RATE,
      genre: `Synth test loop · ${spec.bpm}`,
      dateAdded: now - (2 - spec.variant) * 1000,
      hasArtwork: true,
    });
  }
  return tracks;
}
