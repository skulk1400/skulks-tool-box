import { useEffect, useState, type CSSProperties } from 'react';
import { formatTime } from '../lib/format';

export function SeekBar({
  positionMs,
  durationMs,
  bufferedMs = 0,
  onSeek,
  showTimes = true,
  label = 'Playback position',
}: {
  positionMs: number;
  durationMs: number;
  bufferedMs?: number;
  onSeek: (positionMs: number) => void;
  showTimes?: boolean;
  label?: string;
}) {
  const max = Math.max(0, Math.floor(durationMs));
  const [draft, setDraft] = useState<number | null>(null);
  useEffect(() => setDraft(null), [durationMs]);
  const value = draft ?? Math.min(max, Math.max(0, positionMs));
  const progress = max > 0 ? Math.min(100, (value / max) * 100) : 0;
  const buffered = max > 0 ? Math.min(100, (Math.min(bufferedMs, max) / max) * 100) : 0;
  const commit = () => {
    if (draft !== null) onSeek(draft);
    setDraft(null);
  };

  return (
    <div className="seek-wrap">
      <div
        className="seek-control"
        style={{ '--seek-progress': `${progress}%`, '--seek-buffered': `${buffered}%` } as CSSProperties}
      >
        <div className="seek-rail" aria-hidden="true"><span className="seek-buffer" /><span className="seek-fill" /></div>
        <input
          type="range"
          min={0}
          max={Math.max(1, max)}
          step={250}
          value={max > 0 ? value : 0}
          disabled={max <= 0}
          aria-label={label}
          aria-valuetext={`${formatTime(value)} of ${formatTime(max)}`}
          onChange={(event) => setDraft(Number(event.target.value))}
          onPointerUp={commit}
          onPointerCancel={() => setDraft(null)}
          onKeyUp={commit}
          onBlur={commit}
        />
      </div>
      {showTimes && (
        <div className="seek-times">
          <span>{formatTime(value)}</span>
          <span>{max > 0 ? `-${formatTime(Math.max(0, max - value))}` : '--:--'}</span>
        </div>
      )}
    </div>
  );
}
