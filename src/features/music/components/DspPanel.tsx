import { useMemo, useState } from 'react';
import { AudioLines, Clock3, Gauge, Info, Minus, Plus, RotateCcw, SlidersHorizontal, Waves } from 'lucide-react';
import { SegmentedControl, Switch } from '../../../components/Controls';
import { EQ_FREQUENCIES, EQ_PRESETS, MAX_EQ_DB, MAX_PREAMP_DB, MIN_EQ_DB, MIN_PREAMP_DB } from '../constants';
import { approximateResponseDb, effectivePreampDb } from '../lib/eq';
import { formatFrequency, formatGain } from '../lib/format';
import { crossfadeGains } from '../lib/crossfade';
import { formatSleepCountdown } from '../lib/sleep';
import { useMusicData, useMusicPlayer } from '../state/MusicContext';
import type { CrossfadeCurve, SleepMode } from '../types';

function ResponseGraph({ bands, bassBoostDb, enabled }: { bands: number[]; bassBoostDb: number; enabled: boolean }) {
  const path = useMemo(() => {
    const points: string[] = [];
    for (let i = 0; i <= 100; i += 1) {
      const hz = 20 * (1000 ** (i / 100));
      const db = enabled ? approximateResponseDb(hz, bands, bassBoostDb) : 0;
      const x = (i / 100) * 600;
      const y = 60 - (db / 16) * 46;
      points.push(`${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`);
    }
    return points.join(' ');
  }, [bands, bassBoostDb, enabled]);
  const area = `${path} L600,60 L0,60 Z`;
  return (
    <svg className="eq-graph" viewBox="0 0 600 120" role="img" aria-label="Approximate equalizer frequency response">
      {[14, 37, 60, 83, 106].map((y) => <line key={y} x1="0" x2="600" y1={y} y2={y} className={y === 60 ? 'graph-zero' : 'graph-grid'} />)}
      <path d={area} className="graph-area" />
      <path d={path} className="graph-line" />
      {EQ_FREQUENCIES.map((hz, i) => {
        const x = ((Math.log10(hz / 20) / Math.log10(1000)) * 600);
        const db = enabled ? approximateResponseDb(hz, bands, bassBoostDb) : 0;
        const y = 60 - (db / 16) * 46;
        return <circle key={hz} cx={x} cy={y} r={Math.abs(bands[i] ?? 0) > 0 ? 3.8 : 2.4} className="graph-dot" />;
      })}
    </svg>
  );
}

function FadePreview({ curve, active }: { curve: CrossfadeCurve; active: boolean }) {
  const paths = useMemo(() => {
    const out: string[] = [];
    const incoming: string[] = [];
    for (let i = 0; i <= 48; i += 1) {
      const gain = active ? crossfadeGains(i / 48, curve) : { outgoing: i < 24 ? 1 : 0, incoming: i < 24 ? 0 : 1 };
      const x = (i / 48) * 240;
      out.push(`${i ? 'L' : 'M'}${x.toFixed(1)},${(44 - gain.outgoing * 36).toFixed(1)}`);
      incoming.push(`${i ? 'L' : 'M'}${x.toFixed(1)},${(44 - gain.incoming * 36).toFixed(1)}`);
    }
    return { out: out.join(' '), incoming: incoming.join(' ') };
  }, [active, curve]);
  return (
    <div className="fade-preview">
      <svg viewBox="0 0 240 48" role="img" aria-label={active ? `${curve} crossfade curve` : 'Direct transition, crossfade off'}>
        <line x1="0" x2="240" y1="44" y2="44" className="graph-grid" />
        <path d={paths.out} className="fade-out-line" />
        <path d={paths.incoming} className="fade-in-line" />
      </svg>
      <div className="fade-legend"><span><i className="legend-out" /> Deck A out</span><span><i className="legend-in" /> Deck B in</span></div>
    </div>
  );
}

const SPEEDS = [0.75, 0.9, 1, 1.1, 1.25, 1.5];
const SLEEP_MINUTES = [10, 20, 30, 45, 60];

export function DspPanel() {
  const { dsp } = useMusicData();
  const {
    player,
    updateDsp,
    applyPreset,
    setBandGain,
    resetEq,
    setSleepTimer,
  } = useMusicPlayer();
  const [selectedBand, setSelectedBand] = useState(5);
  const caps = player.capabilities;
  const preampEffective = effectivePreampDb(dsp);
  const selectedGain = dsp.bands[selectedBand] ?? 0;
  const fadeActive = dsp.crossfadeSeconds > 0;
  const sleepLabel = formatSleepCountdown(player.sleepTimer);

  return (
    <div className="dsp-layout">
      <section className="rack-status">
        <div>
          <span className="eyebrow"><AudioLines size={13} /> ACTIVE AUDIO PATH</span>
          <strong>{caps.backendLabel}</strong>
          <small>
            {caps.eqMode === 'web-10-band'
              ? 'Deck gain → preamp → bass shelf → 10 peaking filters → soft limiter'
              : caps.eqMode === 'android-mapped'
                ? `Dual ExoPlayer · ${caps.hardwareBands.length || 'device'}-band Android AudioEffect mapping${caps.hardwareBands.length ? ` (${caps.minEqDb} to +${caps.maxEqDb} dB)` : ''}`
                : 'Device equalizer unavailable on this audio session'}
          </small>
        </div>
        <span className={`engine-pill ${player.backend === 'android' ? 'native' : ''}`}>
          {player.backend === 'android' ? 'NATIVE' : 'WEB DSP'}
        </span>
      </section>

      <section className="tool-card dsp-card">
        <header className="card-header split">
          <div>
            <span className="eyebrow"><Waves size={13} /> DUAL-DECK TRANSITION</span>
            <h2>Crossfade</h2>
            <p>Overlap the tail of Deck A with the start of Deck B. Set to 0 for direct/gapless advance.</p>
          </div>
          <output className="big-readout">{fadeActive ? `${dsp.crossfadeSeconds.toFixed(dsp.crossfadeSeconds % 1 ? 1 : 0)}s` : 'Off'}</output>
        </header>
        <div className="crossfade-grid">
          <div className="control-stack">
            <div className="slider-heading">
              <label htmlFor="crossfade-seconds">Overlap length</label>
              <span>0–12 sec</span>
            </div>
            <input
              id="crossfade-seconds"
              type="range"
              min={0}
              max={12}
              step={0.5}
              value={dsp.crossfadeSeconds}
              onChange={(event) => updateDsp({ crossfadeSeconds: Number(event.target.value) })}
            />
            <div className="quick-chips" aria-label="Quick crossfade durations">
              {[0, 3, 6, 8, 12].map((seconds) => (
                <button key={seconds} type="button" className={`chip-button ${dsp.crossfadeSeconds === seconds ? 'is-active' : ''}`} onClick={() => updateDsp({ crossfadeSeconds: seconds })}>
                  {seconds === 0 ? 'Off' : `${seconds}s`}
                </button>
              ))}
            </div>
            <SegmentedControl<CrossfadeCurve>
              label="Crossfade curve"
              value={dsp.crossfadeCurve}
              onChange={(curve) => updateDsp({ crossfadeCurve: curve })}
              options={[
                { value: 'equal-power', label: 'Equal power' },
                { value: 'linear', label: 'Linear' },
                { value: 'smooth', label: 'S-curve' },
              ]}
            />
            <p className="field-hint">
              Equal power keeps perceived loudness steadier across unlike songs. Repeat One and End-of-track sleep intentionally skip overlap.
            </p>
          </div>
          <FadePreview curve={dsp.crossfadeCurve} active={fadeActive} />
        </div>
        {player.crossfade.active && (
          <div className="live-fade-banner" role="status">
            <Waves size={16} />
            <span>Crossfading now into <strong>{player.queue.find((item) => item.id === player.crossfade.incomingTrackId)?.title ?? 'next track'}</strong></span>
            <strong>{Math.round(player.crossfade.progress * 100)}%</strong>
          </div>
        )}
      </section>

      <section className="tool-card dsp-card">
        <header className="card-header split">
          <div>
            <span className="eyebrow"><SlidersHorizontal size={13} /> TONE SHAPING</span>
            <h2>Equalizer & headroom</h2>
            <p>Presets are starting points—touch any band to make a custom curve.</p>
          </div>
          <button type="button" className="button button-ghost button-small" onClick={resetEq}><RotateCcw size={15} /> Reset</button>
        </header>

        <Switch
          checked={dsp.eqEnabled}
          onChange={(checked) => updateDsp({ eqEnabled: checked })}
          label={caps.equalizer ? 'Equalizer enabled' : 'Device equalizer not exposed yet'}
          description={caps.equalizer ? 'Applies to both decks so tone stays consistent across a crossfade.' : 'Start a track so Android can attach effects to its audio session.'}
          disabled={!caps.equalizer && player.backend === 'web'}
        />

        <div className="preset-strip" role="group" aria-label="EQ presets">
          {EQ_PRESETS.map((preset) => (
            <button
              key={preset.id}
              type="button"
              title={preset.description}
              className={`preset-chip ${dsp.presetId === preset.id ? 'is-active' : ''}`}
              onClick={() => applyPreset(preset.id)}
            >
              {preset.shortName}
            </button>
          ))}
          {dsp.presetId === 'custom' && <span className="preset-chip is-active">Custom</span>}
        </div>

        <ResponseGraph bands={dsp.bands} bassBoostDb={dsp.bassBoostDb} enabled={dsp.eqEnabled} />

        <div className="eq-bands" role="group" aria-label="10-band equalizer">
          {EQ_FREQUENCIES.map((hz, index) => {
            const gain = dsp.bands[index] ?? 0;
            const selected = selectedBand === index;
            return (
              <div key={hz} className={`eq-band ${selected ? 'is-selected' : ''}`} onPointerDown={() => setSelectedBand(index)}>
                <output>{gain > 0 ? '+' : ''}{gain.toFixed(1)}</output>
                <div className="vertical-slider-shell">
                  <span className="eq-zero-mark" aria-hidden="true" />
                  <input
                    type="range"
                    min={MIN_EQ_DB}
                    max={MAX_EQ_DB}
                    step={0.5}
                    value={gain}
                    disabled={!dsp.eqEnabled}
                    aria-label={`${formatFrequency(hz)} ${hz < 1000 ? 'Hz' : 'kHz'} band`}
                    aria-valuetext={formatGain(gain)}
                    onFocus={() => setSelectedBand(index)}
                    onChange={(event) => setBandGain(index, Number(event.target.value))}
                  />
                </div>
                <small>{formatFrequency(hz)}</small>
              </div>
            );
          })}
        </div>
        <div className="band-precision">
          <span>Band <strong>{formatFrequency(EQ_FREQUENCIES[selectedBand])}{EQ_FREQUENCIES[selectedBand] < 1000 ? ' Hz' : ' kHz'}</strong></span>
          <div>
            <button type="button" className="icon-button" aria-label="Lower selected band by 0.5 dB" onClick={() => setBandGain(selectedBand, Math.max(MIN_EQ_DB, selectedGain - 0.5))}><Minus size={15} /></button>
            <output>{formatGain(selectedGain)}</output>
            <button type="button" className="icon-button" aria-label="Raise selected band by 0.5 dB" onClick={() => setBandGain(selectedBand, Math.min(MAX_EQ_DB, selectedGain + 0.5))}><Plus size={15} /></button>
          </div>
        </div>

        {player.backend === 'android' && caps.hardwareBands.length > 0 && (
          <div className="hardware-map">
            <span>Mapped to this phone’s {caps.hardwareBands.length} hardware bands:</span>
            <div>
              {caps.hardwareBands.map((band) => (
                <span key={band.band} title={`Hardware band ${band.band + 1}`}>
                  {formatFrequency(band.centerHz)}Hz <strong>{band.gainDb > 0 ? '+' : ''}{band.gainDb.toFixed(1)}</strong>
                </span>
              ))}
            </div>
          </div>
        )}

        <div className="tone-controls">
          <div className="control-stack">
            <div className="slider-heading">
              <label htmlFor="preamp">Preamp</label>
              <output>{formatGain(dsp.preampDb)}</output>
            </div>
            <input id="preamp" type="range" min={MIN_PREAMP_DB} max={MAX_PREAMP_DB} step={0.5} value={dsp.preampDb} onChange={(event) => updateDsp({ preampDb: Number(event.target.value) })} />
            <small className="field-hint">Effective deck trim after headroom: <strong>{formatGain(preampEffective)}</strong></small>
          </div>
          <div className="control-stack">
            <div className="slider-heading">
              <label htmlFor="bass-boost">Bass boost shelf</label>
              <output>{formatGain(dsp.bassBoostDb)}</output>
            </div>
            <input
              id="bass-boost"
              type="range"
              min={0}
              max={12}
              step={0.5}
              value={dsp.bassBoostDb}
              disabled={!dsp.eqEnabled || !caps.bassBoost}
              onChange={(event) => updateDsp({ bassBoostDb: Number(event.target.value) })}
            />
            <small className="field-hint">{player.backend === 'android' ? 'Mapped to Android BassBoost strength where supported.' : 'Low-shelf lift centered below ~115 Hz.'}</small>
          </div>
        </div>

        <Switch
          checked={dsp.autoHeadroom}
          onChange={(checked) => updateDsp({ autoHeadroom: checked })}
          label="Auto headroom"
          description="Trims preamp against positive EQ/bass peaks so boosted presets do not slam the output."
        />
        <Switch
          checked={dsp.limiterEnabled && caps.limiter}
          onChange={(checked) => updateDsp({ limiterEnabled: checked })}
          label="Output safety limiter"
          description={caps.limiter ? 'Web Audio fast peak limiter after the EQ chain.' : 'Available in Web DSP now; Android uses auto-headroom plus the device audio effect chain.'}
          disabled={!caps.limiter}
        />
      </section>

      <section className="tool-card dsp-card">
        <header className="card-header">
          <span className="eyebrow"><Gauge size={13} /> TRANSPORT EXTRAS</span>
          <h2>Speed & sleep timer</h2>
        </header>
        <div className="transport-extras-grid">
          <div className="control-stack">
            <div className="slider-heading"><label htmlFor="speed-range">Playback speed</label><output>{dsp.playbackSpeed.toFixed(2)}×</output></div>
            <input id="speed-range" type="range" min={0.75} max={1.5} step={0.05} value={dsp.playbackSpeed} onChange={(event) => updateDsp({ playbackSpeed: Number(event.target.value) })} />
            <div className="quick-chips">
              {SPEEDS.map((speed) => (
                <button key={speed} type="button" className={`chip-button ${Math.abs(dsp.playbackSpeed - speed) < 0.01 ? 'is-active' : ''}`} onClick={() => updateDsp({ playbackSpeed: speed })}>
                  {speed}×
                </button>
              ))}
            </div>
            <small className="field-hint">Pitch preservation is enabled on both engines.</small>
          </div>
          <div className="control-stack">
            <div className="slider-heading">
              <span><Clock3 size={14} /> Sleep timer</span>
              <output>{sleepLabel ?? 'Off'}</output>
            </div>
            <div className="quick-chips wrap">
              <button type="button" className={`chip-button ${player.sleepTimer.mode === 'off' ? 'is-active' : ''}`} onClick={() => void setSleepTimer('off')}>Off</button>
              {SLEEP_MINUTES.map((minutes) => (
                <button
                  key={minutes}
                  type="button"
                  className={`chip-button ${player.sleepTimer.mode === 'minutes' && player.sleepTimer.endsAt && Math.abs((player.sleepTimer.remainingMs ?? 0) - minutes * 60_000) < 60_000 ? 'is-active' : ''}`}
                  onClick={() => void setSleepTimer('minutes', minutes)}
                >
                  {minutes}m
                </button>
              ))}
              <button type="button" className={`chip-button ${player.sleepTimer.mode === 'end-of-track' ? 'is-active' : ''}`} onClick={() => void setSleepTimer(player.sleepTimer.mode === 'end-of-track' ? 'off' : 'end-of-track')}>
                End of track
              </button>
            </div>
            <button type="button" className="text-button" onClick={() => void setSleepTimer((['off', 'minutes', 'end-of-track'] as SleepMode[])[0])} hidden={player.sleepTimer.mode === 'off'}>
              Cancel sleep timer
            </button>
          </div>
        </div>
        <details className="capability-details">
          <summary><Info size={14} /> Platform audio notes</summary>
          <ul>{caps.notes.map((note) => <li key={note}>{note}</li>)}</ul>
        </details>
      </section>
    </div>
  );
}
