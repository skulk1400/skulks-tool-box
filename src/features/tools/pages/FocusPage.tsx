import { useState, type FormEvent } from 'react';
import { BellOff, Check, Crosshair, ExternalLink, Pause, Play, Plus, RotateCcw, SkipForward, Trash2 } from 'lucide-react';
import { Switch } from '../../../components/Controls';
import { useMusicData } from '../../music/state/MusicContext';
import { StbDeviceNative } from '../../phone/native/StbDevicePlugin';
import { formatCountdown, progressFraction, type FocusPhase } from '../lib/focus';
import { isNativeAndroidTools } from '../lib/io';
import { ErrorCallout, ToolHeader } from '../components/ToolBits';
import { useTools } from '../state/ToolsContext';

const PRESETS: Array<{ label: string; focus: number; brk: number }> = [
  { label: '15 / 3', focus: 15, brk: 3 },
  { label: '25 / 5', focus: 25, brk: 5 },
  { label: '50 / 10', focus: 50, brk: 10 },
];

export function FocusPage() {
  const { notify } = useMusicData();
  const {
    focus,
    focusTasks,
    focusNowMs,
    focusRemainingMs,
    focusSuggestedBreak,
    startFocus,
    pauseFocus,
    resetFocus,
    skipFocus,
    configureFocus,
    setFocusAutoAdvance,
    setActiveFocusTask,
    addFocusTask,
    toggleFocusTask,
    deleteFocusTask,
    clearDoneFocusTasks,
  } = useTools();

  const native = isNativeAndroidTools();
  const [taskTitle, setTaskTitle] = useState('');
  const [customFocus, setCustomFocus] = useState(String(focus.focusMinutes));
  const [customBreak, setCustomBreak] = useState(String(focus.breakMinutes));
  const [error, setError] = useState<string | null>(null);

  const running = focus.status === 'running';
  const activeTask = focusTasks.find((task) => task.id === focus.activeTaskId && !task.done) ?? null;
  const openCount = focusTasks.filter((task) => !task.done).length;
  const doneCount = focusTasks.length - openCount;
  const pct = Math.round(progressFraction(focus, focusNowMs) * 100);

  const submitTask = (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    if (!taskTitle.trim()) return;
    const ok = addFocusTask(taskTitle);
    if (ok) setTaskTitle('');
    else setError('Keep task titles short (≤140 chars); list holds up to 100 tasks.');
  };

  const applyCustom = () => {
    const f = Number(customFocus);
    const b = Number(customBreak);
    if (!Number.isFinite(f) || f < 1 || f > 180 || !Number.isFinite(b) || b < 1 || b > 60) {
      setError('Focus length: 1–180 min. Break length: 1–60 min.');
      return;
    }
    setError(null);
    configureFocus(f, b);
    notify('Timer lengths updated.', 'success');
  };

  const switchPhase = (phase: FocusPhase) => {
    if (running) {
      notify('Pause or reset the running timer before switching blocks.', 'info');
      return;
    }
    resetFocus(phase);
  };

  const openDnd = async () => {
    try {
      const result = await StbDeviceNative.openSettings({ target: 'dnd' });
      notify(`Opened ${result.label}${result.fallback ? ' (closest panel on this device)' : ''}. Enable Do Not Disturb there.`, 'info');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Do Not Disturb panel was unavailable.', 'warning');
    }
  };

  const chip = running
    ? `${focus.phase === 'focus' ? 'Focusing' : 'On break'} · ${formatCountdown(focusRemainingMs)}`
    : focus.status === 'paused'
      ? `Paused · ${formatCountdown(focusRemainingMs)}`
      : focus.status === 'completed'
        ? 'Block complete'
        : `${focus.totalSessions} blocks done`;

  return (
    <div className="page focus-page">
      <ToolHeader
        id="focus"
        chip={chip}
        chipTone={running ? 'accent' : focus.status === 'completed' ? 'success' : 'neutral'}
        details={
          <p>
            Uses an absolute end-time, so locking your phone or switching tools does not stretch the timer.
            A soft chime + in-app notice play when STB is open; STB does not run a background alarm service or change DND on its own.
          </p>
        }
        actions={native ? (
          <button type="button" className="button button-secondary button-small" onClick={() => void openDnd()}>
            <BellOff size={14} /> Do Not Disturb <ExternalLink size={12} />
          </button>
        ) : undefined}
      />
      <ErrorCallout message={error} />

      <div className="focus-grid">
        <section className={`tool-card focus-console ${running ? 'is-running' : ''}`}>
          <div className="focus-console-top">
            <div className="segmented" role="group" aria-label="Timer block">
              <button type="button" className={focus.phase === 'focus' ? 'is-active' : ''} onClick={() => switchPhase('focus')}>Focus</button>
              <button type="button" className={focus.phase === 'break' ? 'is-active' : ''} onClick={() => switchPhase('break')}>Break</button>
            </div>
            <span className="field-hint">Cycle {Math.min(4, focus.cycleCount + (focus.phase === 'focus' ? 1 : 0))}/4 · {focus.totalSessions} total</span>
          </div>

          <div className="focus-clock-wrap">
            <div className="focus-clock mono" role="timer" aria-live="off" aria-label={`${formatCountdown(focusRemainingMs)} remaining`}>
              {formatCountdown(focusRemainingMs)}
            </div>
            <p className="focus-active-task">
              {focus.phase === 'break'
                ? `Step away · ${focusSuggestedBreak > focus.breakMinutes ? 'long break suggested next' : 'stretch & water'}`
                : activeTask
                  ? <>On: <strong>{activeTask.title}</strong></>
                  : 'Pick a task below or just start the clock'}
            </p>
          </div>

          <div className="focus-progress" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label="Block progress">
            <span style={{ width: `${pct}%` }} />
          </div>

          <div className="focus-transport">
            <button
              type="button"
              className="button button-primary button-large focus-main-btn"
              onClick={running ? pauseFocus : startFocus}
            >
              {running ? <Pause size={18} /> : <Play size={18} />}
              {running ? 'Pause' : focus.status === 'paused' ? 'Resume' : focus.status === 'completed' ? `Start ${focus.phase}` : `Start ${focus.phase}`}
            </button>
            <button type="button" className="button button-secondary" onClick={() => resetFocus()} title="Reset current block">
              <RotateCcw size={16} /> Reset
            </button>
            <button type="button" className="button button-ghost" onClick={skipFocus} title={focus.phase === 'focus' ? 'End focus early and start break (not counted as a finished block)' : 'Skip break'}>
              <SkipForward size={16} /> {focus.phase === 'focus' ? 'Break' : 'Next focus'}
            </button>
          </div>

          <div className="focus-presets" aria-label="Timer presets">
            {PRESETS.map((preset) => {
              const selected = focus.focusMinutes === preset.focus && focus.breakMinutes === preset.brk;
              return (
                <button
                  key={preset.label}
                  type="button"
                  className={`chip-button ${selected ? 'is-active' : ''}`}
                  disabled={running}
                  onClick={() => {
                    configureFocus(preset.focus, preset.brk);
                    setCustomFocus(String(preset.focus));
                    setCustomBreak(String(preset.brk));
                  }}
                >
                  {preset.label} min
                </button>
              );
            })}
            <details className="focus-custom">
              <summary className="chip-button">Custom</summary>
              <div className="focus-custom-pop">
                <label>Focus min<input type="number" min={1} max={180} value={customFocus} onChange={(e) => setCustomFocus(e.target.value)} disabled={running} /></label>
                <label>Break min<input type="number" min={1} max={60} value={customBreak} onChange={(e) => setCustomBreak(e.target.value)} disabled={running} /></label>
                <button type="button" className="button button-secondary button-small" onClick={applyCustom} disabled={running}>Apply</button>
              </div>
            </details>
          </div>

          <Switch
            checked={focus.autoAdvance}
            onChange={setFocusAutoAdvance}
            label="Auto-start the next block"
            description="Off by default so you decide when to come back from a break."
          />
          <p className="field-hint focus-boundary-note">
            {native
              ? 'Use Do Not Disturb above to silence interruptions from Android while you work.'
              : 'Tip: pair this with your browser/OS Focus or Do Not Disturb mode. On Android, STB adds a one-tap DND panel shortcut.'}
          </p>
        </section>

        <section className="tool-card focus-tasks-card">
          <div className="section-heading-inline">
            <h2>Today&apos;s bench</h2>
            <span className="field-hint">{openCount} open{doneCount ? ` · ${doneCount} done` : ''}</span>
          </div>
          <form className="focus-task-form" onSubmit={submitTask}>
            <input
              type="text"
              value={taskTitle}
              maxLength={140}
              placeholder="One concrete next step…"
              aria-label="New focus task"
              onChange={(event) => setTaskTitle(event.target.value)}
            />
            <button type="submit" className="button button-primary button-small" disabled={!taskTitle.trim()}><Plus size={15} /> Add</button>
          </form>

          {focusTasks.length ? (
            <ul className="focus-task-list">
              {focusTasks.map((task) => (
                <li key={task.id} className={`${task.done ? 'is-done' : ''} ${task.id === focus.activeTaskId && !task.done ? 'is-target' : ''}`}>
                  <button type="button" className="task-check" onClick={() => toggleFocusTask(task.id)} aria-label={task.done ? `Reopen ${task.title}` : `Complete ${task.title}`}>
                    <span className="task-box">{task.done && <Check size={13} />}</span>
                    <span className="task-title">{task.title}</span>
                  </button>
                  {!task.done && (
                    <button
                      type="button"
                      className={`icon-button task-target ${task.id === focus.activeTaskId ? 'is-active' : ''}`}
                      onClick={() => setActiveFocusTask(task.id)}
                      aria-label={task.id === focus.activeTaskId ? `Stop focusing on ${task.title}` : `Focus on ${task.title}`}
                      title="Set as current focus"
                    >
                      <Crosshair size={15} />
                    </button>
                  )}
                  <button type="button" className="icon-button task-delete" onClick={() => deleteFocusTask(task.id)} aria-label={`Delete ${task.title}`}>
                    <Trash2 size={14} />
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <div className="focus-tasks-empty">
              <p>Add 1–3 concrete steps. Tap <Crosshair size={13} /> to pin one under the clock; completing it advances to the next open task.</p>
              <div className="button-row">
                <button type="button" className="chip-button" onClick={() => addFocusTask('Clear inbox for 10 minutes')}>+ Inbox sweep</button>
                <button type="button" className="chip-button" onClick={() => addFocusTask('Write the hardest paragraph first')}>+ Hardest first</button>
              </div>
            </div>
          )}

          {doneCount > 0 && (
            <button type="button" className="text-button" onClick={clearDoneFocusTasks}>Clear {doneCount} completed</button>
          )}
        </section>
      </div>
    </div>
  );
}
