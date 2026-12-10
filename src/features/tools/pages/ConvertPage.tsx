import { useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { ArrowDownUp, ArrowLeftRight, Check, FileUp, ImageDown, RotateCw } from 'lucide-react';
import { Switch } from '../../../components/Controls';
import { formatBytes } from '../../music/lib/format';
import { useMusicData } from '../../music/state/MusicContext';
import { csvToJson, formatJsonText, jsonToCsv, type CsvDelimiter } from '../lib/csv';
import { convertImage, extensionForImageFormat, loadImageFile, type ImageConvertResult, type ImageOutputFormat, type LoadedImage } from '../lib/image';
import { copyPlainText } from '../lib/io';
import {
  base64ToText,
  hexToUtf8,
  sha256Hex,
  textToBase64,
  utf8ToHex,
  withExtension,
} from '../lib/text';
import {
  BYTE_UNITS,
  cleanLines,
  convertBase,
  convertBytes,
  formatPrecise,
  parseTimestamp,
  transformCase,
  type ByteUnit,
  type CaseStyle,
  type NumberBase,
} from '../lib/transform';
import { CopyButton, ErrorCallout, PasteButton, SaveBlobButton, SaveTextButton, SharePayloadButton, ToolHeader } from '../components/ToolBits';
import { useTools } from '../state/ToolsContext';

type ConvertTab = 'table' | 'encode' | 'numbers' | 'image';

function isTab(value: string | null): value is ConvertTab {
  return value === 'table' || value === 'encode' || value === 'numbers' || value === 'image';
}

export function ConvertPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const { clips, ready: toolsReady } = useTools();
  const tabParam = searchParams.get('tab');
  const [tab, setTab] = useState<ConvertTab>(isTab(tabParam) ? tabParam : 'table');
  const [clipHandoff, setClipHandoff] = useState<{ text: string; kind: string } | null>(null);
  const handledClip = useRef<string | null>(null);
  const clipId = searchParams.get('clip');

  useEffect(() => {
    if (isTab(tabParam)) setTab(tabParam);
  }, [tabParam]);

  useEffect(() => {
    if (!clipId || !toolsReady || handledClip.current === clipId) return;
    handledClip.current = clipId;
    const clip = clips.find((item) => item.id === clipId);
    if (!clip) return;
    setClipHandoff({ text: clip.text, kind: clip.kind });
    const nextTab: ConvertTab = clip.kind === 'json' ? 'table' : 'encode';
    setTab(nextTab);
    const next = new URLSearchParams();
    next.set('tab', nextTab);
    setSearchParams(next, { replace: true });
  }, [clipId, toolsReady, clips, setSearchParams]);

  const selectTab = (next: ConvertTab) => {
    setTab(next);
    setSearchParams(next === 'table' ? {} : { tab: next }, { replace: true });
  };

  return (
    <div className="page convert-page">
      <ToolHeader
        id="convert"
        chip="In-memory"
        chipTone="neutral"
        details={
          <p>
            CSV defaults to lossless strings (turn on type inference only when wanted). Canvas image conversion strips EXIF/GPS metadata and keeps only the first frame of animated images.
            Tables are capped at 4 MB of text / 50k rows; images at 32 MB input and 40 MP output to stay reliable on phones.
          </p>
        }
      />

      <div className="segmented segmented-scroll convert-tabs" role="tablist" aria-label="Converter type">
        <button type="button" role="tab" aria-selected={tab === 'table'} className={tab === 'table' ? 'is-active' : ''} onClick={() => selectTab('table')}>JSON ↔ CSV</button>
        <button type="button" role="tab" aria-selected={tab === 'encode'} className={tab === 'encode' ? 'is-active' : ''} onClick={() => selectTab('encode')}>Encode & Text</button>
        <button type="button" role="tab" aria-selected={tab === 'numbers'} className={tab === 'numbers' ? 'is-active' : ''} onClick={() => selectTab('numbers')}>Time & Numbers</button>
        <button type="button" role="tab" aria-selected={tab === 'image'} className={tab === 'image' ? 'is-active' : ''} onClick={() => selectTab('image')}>Image Resize</button>
      </div>

      {tab === 'table' && <TablePanel handoff={clipHandoff?.kind === 'json' ? clipHandoff.text : null} />}
      {tab === 'encode' && <EncodePanel handoff={clipHandoff && clipHandoff.kind !== 'json' ? clipHandoff.text : null} />}
      {tab === 'numbers' && <NumbersPanel />}
      {tab === 'image' && <ImagePanel />}
    </div>
  );
}

/* ---------------- JSON ↔ CSV ---------------- */

type TableMode = 'json-to-csv' | 'csv-to-json' | 'pretty' | 'minify';

function TablePanel({ handoff }: { handoff: string | null }) {
  const [mode, setMode] = useState<TableMode>('json-to-csv');
  const [input, setInput] = useState(handoff ?? '');
  const [output, setOutput] = useState('');
  const [delimiter, setDelimiter] = useState<'auto' | CsvDelimiter>('auto');
  const [inferTypes, setInferTypes] = useState(false);
  const [stats, setStats] = useState<string | null>(null);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (handoff !== null) {
      setInput(handoff);
      setMode('pretty');
      setOutput('');
    }
  }, [handoff]);

  const run = () => {
    setError(null);
    setWarnings([]);
    setStats(null);
    try {
      if (mode === 'pretty' || mode === 'minify') {
        const text = formatJsonText(input, mode);
        setOutput(text);
        setStats(`${text.length.toLocaleString()} chars`);
        return;
      }
      if (mode === 'json-to-csv') {
        const res = jsonToCsv(input, delimiter === 'auto' || delimiter === ',' ? ',' : delimiter);
        setOutput(res.output);
        setStats(`${res.rows.toLocaleString()} rows × ${res.columns} cols`);
        setWarnings(res.warnings);
        return;
      }
      const res = csvToJson(input, { delimiter, inferTypes });
      setOutput(res.output);
      setStats(`${res.rows.toLocaleString()} rows × ${res.columns} cols · delim ${res.delimiter === '\t' ? 'Tab' : res.delimiter}`);
      setWarnings(res.warnings);
    } catch (err) {
      setOutput('');
      setError(err instanceof Error ? err.message : 'Conversion failed.');
    }
  };

  const loadSample = () => {
    const nextMode = mode === 'csv-to-json' ? 'csv-to-json' : 'json-to-csv';
    setMode(nextMode);
    if (nextMode === 'json-to-csv') {
      setInput(JSON.stringify([
        { name: 'Ada', role: 'Engineer', city: 'Nairobi', score: 98, active: true },
        { name: 'Baraka, J.', role: 'Designer', city: 'Mombasa', note: 'Said "ready"\nTuesday' },
      ], null, 2));
    } else {
      setInput('name,qty,price\r\n"Coffee, 1kg",2,1450.50\r\n"Filter ""V60""",1,2200\r\n');
    }
    setOutput('');
    setError(null);
  };

  const loadFile = async (file: File | undefined) => {
    if (!file) return;
    if (file.size > 4_500_000) { setError('Keep table files under 4 MB.'); return; }
    const text = await file.text();
    setInput(text);
    setOutput('');
    setError(null);
    if (/\.csv$/i.test(file.name) || file.type === 'text/csv') setMode('csv-to-json');
    else if (/\.json$/i.test(file.name)) setMode('json-to-csv');
  };

  const isCsvOut = mode === 'json-to-csv';
  const outName = withExtension('converted', isCsvOut ? 'csv' : 'json', 'converted');
  const outMime = isCsvOut ? 'text/csv' : 'application/json';

  return (
    <div className="convert-grid">
      <section className="tool-card convert-pane">
        <div className="convert-pane-head">
          <div className="segmented segmented-scroll" role="group" aria-label="Table operation">
            <button type="button" className={mode === 'json-to-csv' ? 'is-active' : ''} onClick={() => { setMode('json-to-csv'); setOutput(''); }}>JSON → CSV</button>
            <button type="button" className={mode === 'csv-to-json' ? 'is-active' : ''} onClick={() => { setMode('csv-to-json'); setOutput(''); }}>CSV → JSON</button>
            <button type="button" className={mode === 'pretty' ? 'is-active' : ''} onClick={() => { setMode('pretty'); setOutput(''); }}>Format</button>
            <button type="button" className={mode === 'minify' ? 'is-active' : ''} onClick={() => { setMode('minify'); setOutput(''); }}>Minify</button>
          </div>
        </div>
        <div className="convert-options-row">
          {(mode === 'json-to-csv' || mode === 'csv-to-json') && (
            <label className="compact-field">
              <span>Delimiter</span>
              <select value={delimiter} onChange={(e) => setDelimiter(e.target.value as 'auto' | CsvDelimiter)}>
                {mode === 'csv-to-json' && <option value="auto">Auto detect</option>}
                <option value=",">Comma (,)</option>
                <option value=";">Semicolon (;)</option>
                <option value={'\t'}>Tab</option>
                <option value="|">Pipe (|)</option>
              </select>
            </label>
          )}
          {mode === 'csv-to-json' && (
            <Switch checked={inferTypes} onChange={setInferTypes} label="Infer numbers / booleans" description="Off keeps IDs like 001 intact." />
          )}
        </div>
        <div className="pane-toolbar">
          <span className="field-label">Input</span>
          <div className="button-row">
            <PasteButton onText={setInput} />
            <button type="button" className="button button-ghost button-small" onClick={() => fileRef.current?.click()}><FileUp size={14} /> File</button>
            <button type="button" className="button button-ghost button-small" onClick={loadSample}>Sample</button>
            {input && <button type="button" className="button button-ghost button-small" onClick={() => { setInput(''); setOutput(''); }}>Clear</button>}
          </div>
        </div>
        <input ref={fileRef} type="file" accept=".json,.csv,.tsv,.txt,application/json,text/csv,text/plain" hidden onChange={(e) => { void loadFile(e.currentTarget.files?.[0]); e.currentTarget.value = ''; }} />
        <textarea
          className="code-textarea tall"
          value={input}
          spellCheck={false}
          placeholder={mode === 'csv-to-json' ? 'name,qty\n"Coffee, 1kg",2' : '[{"name":"Ada","score":98}]'}
          aria-label="Table input"
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => { if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); run(); } }}
        />
        <button type="button" className="button button-primary button-block" onClick={run} disabled={!input.trim()}>
          <ArrowLeftRight size={15} /> Convert <kbd className="btn-kbd">Ctrl ↵</kbd>
        </button>
      </section>

      <section className="tool-card convert-pane">
        <OutputHeader stats={stats} output={output} fileName={outName} mime={outMime} onSwap={() => {
          if (!output) return;
          setInput(output);
          setOutput('');
          if (mode === 'json-to-csv') setMode('csv-to-json');
          else if (mode === 'csv-to-json') setMode('json-to-csv');
        }} />
        {warnings.length > 0 && (
          <div className="inline-alert alert-warning">
            <ul>{warnings.map((w) => <li key={w}>{w}</li>)}</ul>
          </div>
        )}
        <ErrorCallout message={error} />
        <textarea className="code-textarea tall" readOnly value={output} placeholder="Result appears here — copy, save, or send back as input." aria-label="Conversion output" />
      </section>
    </div>
  );
}

/* ---------------- Encode & Text ---------------- */

type EncodeOp = 'b64-encode' | 'b64-decode' | 'url-encode' | 'url-decode' | 'hex-encode' | 'hex-decode' | 'sha256' | 'case-lines';

const ENCODE_OPS: Array<{ id: EncodeOp; label: string }> = [
  { id: 'b64-encode', label: 'Text → Base64' },
  { id: 'b64-decode', label: 'Base64 → Text' },
  { id: 'url-encode', label: 'URL encode' },
  { id: 'url-decode', label: 'URL decode' },
  { id: 'hex-encode', label: 'Text → Hex' },
  { id: 'hex-decode', label: 'Hex → Text' },
  { id: 'sha256', label: 'SHA-256 digest' },
  { id: 'case-lines', label: 'Case & line cleanup' },
];

function EncodePanel({ handoff }: { handoff: string | null }) {
  const [op, setOp] = useState<EncodeOp>('b64-encode');
  const [input, setInput] = useState(handoff ?? '');
  const [output, setOutput] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [caseStyle, setCaseStyle] = useState<'none' | Exclude<CaseStyle, 'slug'>>('none');
  const [trim, setTrim] = useState(true);
  const [dropBlank, setDropBlank] = useState(true);
  const [dedupe, setDedupe] = useState(false);
  const [ignoreCase, setIgnoreCase] = useState(false);
  const [sort, setSort] = useState<'none' | 'az' | 'numeric'>('none');
  const [lineStats, setLineStats] = useState<string | null>(null);

  useEffect(() => {
    if (handoff !== null) {
      setInput(handoff);
      setOutput('');
      setOp('b64-encode');
    }
  }, [handoff]);

  const run = async () => {
    setError(null);
    setLineStats(null);
    try {
      let out = '';
      switch (op) {
        case 'b64-encode': out = textToBase64(input); break;
        case 'b64-decode': out = base64ToText(input); break;
        case 'url-encode': out = encodeURIComponent(input); break;
        case 'url-decode':
          try { out = decodeURIComponent(input); } catch { throw new Error('Invalid percent-encoding (check %xx sequences).'); }
          break;
        case 'hex-encode': out = utf8ToHex(input); break;
        case 'hex-decode': out = hexToUtf8(input); break;
        case 'sha256': out = await sha256Hex(input); break;
        case 'case-lines': {
          const cased = caseStyle === 'none' ? input : transformCase(input, caseStyle);
          const cleaned = cleanLines(cased, { trim, dropBlank, dedupe, ignoreCase, sort });
          out = cleaned.output;
          setLineStats(`${cleaned.before} non-empty lines → ${cleaned.after} out (${cleaned.removed} removed)`);
          break;
        }
      }
      setOutput(out);
    } catch (err) {
      setOutput('');
      setError(err instanceof Error ? err.message : 'Could not transform text.');
    }
  };

  return (
    <div className="convert-grid">
      <section className="tool-card convert-pane">
        <label className="compact-field">
          <span>Operation</span>
          <select value={op} onChange={(e) => { setOp(e.target.value as EncodeOp); setOutput(''); setError(null); }}>
            {ENCODE_OPS.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
          </select>
        </label>
        {op === 'case-lines' && (
          <div className="case-controls">
            <div className="convert-options-row">
              <label className="compact-field">
                <span>Case</span>
                <select value={caseStyle} onChange={(e) => setCaseStyle(e.target.value as typeof caseStyle)}>
                  <option value="none">Keep case</option>
                  <option value="upper">UPPERCASE</option>
                  <option value="lower">lowercase</option>
                  <option value="title">Title Case</option>
                  <option value="camel">camelCase</option>
                  <option value="snake">snake_case</option>
                  <option value="kebab">kebab-case</option>
                </select>
              </label>
              <label className="compact-field">
                <span>Sort lines</span>
                <select value={sort} onChange={(e) => setSort(e.target.value as typeof sort)}>
                  <option value="none">Keep order</option>
                  <option value="az">A → Z</option>
                  <option value="numeric">Numeric (2 before 10)</option>
                </select>
              </label>
            </div>
            <div className="check-chip-row">
              <CheckChip label="Trim edges" checked={trim} onChange={setTrim} />
              <CheckChip label="Drop blank" checked={dropBlank} onChange={setDropBlank} />
              <CheckChip label="Dedupe" checked={dedupe} onChange={setDedupe} />
              {dedupe && <CheckChip label="Ignore case" checked={ignoreCase} onChange={setIgnoreCase} />}
            </div>
          </div>
        )}
        <div className="pane-toolbar">
          <span className="field-label">Input</span>
          <div className="button-row">
            <PasteButton onText={setInput} />
            {input && <button type="button" className="button button-ghost button-small" onClick={() => { setInput(''); setOutput(''); }}>Clear</button>}
          </div>
        </div>
        <textarea
          className="code-textarea tall"
          value={input}
          spellCheck={false}
          placeholder="Paste text, Base64, hex, URL-encoded text, or one item per line…"
          aria-label="Text to transform"
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => { if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); void run(); } }}
        />
        <button type="button" className="button button-primary button-block" onClick={() => void run()} disabled={!input}>
          <ArrowLeftRight size={15} /> Run <kbd className="btn-kbd">Ctrl ↵</kbd>
        </button>
      </section>

      <section className="tool-card convert-pane">
        <OutputHeader
          stats={op === 'sha256' && output ? 'SHA-256 · hex' : lineStats ?? (output ? `${output.length.toLocaleString()} chars` : null)}
          output={output}
          fileName={withExtension(op === 'sha256' ? 'sha256' : 'text-output', 'txt')}
          mime="text/plain"
          onSwap={op === 'sha256' ? undefined : () => { if (output) { setInput(output); setOutput(''); } }}
        />
        <ErrorCallout message={error} />
        <textarea className="code-textarea tall" readOnly value={output} placeholder="Output" aria-label="Text output" />
      </section>
    </div>
  );
}

function CheckChip({ label, checked, onChange }: { label: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className={`check-chip ${checked ? 'is-checked' : ''}`}>
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      {checked && <Check size={12} />}
      <span>{label}</span>
    </label>
  );
}

function OutputHeader({
  stats,
  output,
  fileName,
  mime,
  onSwap,
}: {
  stats: string | null;
  output: string;
  fileName: string;
  mime: string;
  onSwap?: () => void;
}) {
  return (
    <>
      <div className="pane-toolbar">
        <span className="field-label">Output {stats && <small className="output-stats">{stats}</small>}</span>
        <div className="button-row">
          {onSwap && <button type="button" className="button button-ghost button-small" disabled={!output} onClick={onSwap} title="Use output as next input"><ArrowDownUp size={14} /> Use as input</button>}
          <CopyButton text={output} primary />
        </div>
      </div>
      <div className="button-row output-subactions">
        <SaveTextButton text={output} fileName={fileName} mimeType={mime} />
        <SharePayloadButton title="STB Quick Convert" text={output} />
      </div>
    </>
  );
}

/* ---------------- Time & Numbers ---------------- */

const ZONES = [
  { id: 'device', label: 'Device timezone' },
  { id: 'Africa/Nairobi', label: 'Nairobi (EAT)' },
  { id: 'UTC', label: 'UTC' },
  { id: 'Africa/Lagos', label: 'Lagos (WAT)' },
  { id: 'Europe/London', label: 'London' },
  { id: 'Asia/Dubai', label: 'Dubai (GST)' },
  { id: 'Asia/Kolkata', label: 'India (IST)' },
  { id: 'America/New_York', label: 'New York (ET)' },
];

function NumbersPanel() {
  const [tsInput, setTsInput] = useState(() => String(Math.floor(Date.now() / 1000)));
  const [tsUnit, setTsUnit] = useState<'auto' | 's' | 'ms'>('auto');
  const [zoneChoice, setZoneChoice] = useState('device');
  const [baseInput, setBaseInput] = useState('255');
  const [baseFrom, setBaseFrom] = useState<NumberBase>(10);
  const [sizeInput, setSizeInput] = useState('5');
  const [sizeUnit, setSizeUnit] = useState<ByteUnit>('MiB');

  const ts = useMemo(() => {
    if (!tsInput.trim()) return { error: null as string | null, value: null };
    try {
      return { error: null, value: parseTimestamp(tsInput, { unit: tsUnit, timeZone: zoneChoice === 'device' ? undefined : zoneChoice }) };
    } catch (err) {
      return { error: err instanceof Error ? err.message : 'Invalid timestamp.', value: null };
    }
  }, [tsInput, tsUnit, zoneChoice]);

  const bases = useMemo(() => {
    if (!baseInput.trim()) return { error: null as string | null, value: null };
    try { return { error: null, value: convertBase(baseInput, baseFrom) }; }
    catch (err) { return { error: err instanceof Error ? err.message : 'Invalid integer.', value: null }; }
  }, [baseInput, baseFrom]);

  const sizes = useMemo(() => {
    if (!sizeInput.trim()) return { error: null as string | null, value: null };
    try { return { error: null, value: convertBytes(Number(sizeInput), sizeUnit) }; }
    catch (err) { return { error: err instanceof Error ? err.message : 'Invalid size.', value: null }; }
  }, [sizeInput, sizeUnit]);

  return (
    <div className="numbers-stack">
      <section className="tool-card">
        <div className="card-header split">
          <div><span className="eyebrow">TIMESTAMPS</span><h2>Unix ↔ human date</h2></div>
          <button type="button" className="button button-ghost button-small" onClick={() => { setTsInput(String(Math.floor(Date.now() / 1000))); setTsUnit('s'); }}>Use now</button>
        </div>
        <div className="inline-fields three">
          <label className="compact-field grow">
            <span>Unix s / ms or ISO date</span>
            <input type="text" value={tsInput} onChange={(e) => setTsInput(e.target.value)} placeholder="1796860800 or 2026-12-10T06:00:00+03:00" spellCheck={false} />
          </label>
          <label className="compact-field">
            <span>Numeric unit</span>
            <select value={tsUnit} onChange={(e) => setTsUnit(e.target.value as typeof tsUnit)}>
              <option value="auto">Auto (≥1e11 → ms)</option>
              <option value="s">Seconds</option>
              <option value="ms">Milliseconds</option>
            </select>
          </label>
          <label className="compact-field">
            <span>Display zone</span>
            <select value={zoneChoice} onChange={(e) => setZoneChoice(e.target.value)}>
              {ZONES.map((z) => <option key={z.id} value={z.id}>{z.label}</option>)}
            </select>
          </label>
        </div>
        <ErrorCallout message={ts.error} />
        {ts.value && (
          <>
            <dl className="kv-grid">
              <KeyValue label="Local / chosen zone" value={`${ts.value.local} (${ts.value.timeZone})`} />
              <KeyValue label="ISO · UTC" value={ts.value.isoUtc} mono />
              <KeyValue label="Unix seconds" value={String(ts.value.unixSeconds)} mono copy />
              <KeyValue label="Unix milliseconds" value={String(ts.value.unixMilliseconds)} mono copy />
              <KeyValue label="Relative" value={ts.value.relative} />
            </dl>
            {!/^[+-]?\d+(?:\.\d+)?$/.test(tsInput.trim()) && !/[zZ]|[+-]\d{2}:?\d{2}$/.test(tsInput.trim()) && !/^\d{4}-\d{2}-\d{2}$/.test(tsInput.trim()) && (
              <p className="field-hint">No offset in input: parsed in your device timezone; add <code>Z</code> or <code>+03:00</code> to pin the offset.</p>
            )}
          </>
        )}
      </section>

      <div className="numbers-pair">
        <section className="tool-card">
          <div className="card-header"><span className="eyebrow">INTEGER BASES</span><h2>Bin / Oct / Dec / Hex</h2></div>
          <div className="inline-fields">
            <label className="compact-field grow">
              <span>Whole number (BigInt exact)</span>
              <input type="text" value={baseInput} onChange={(e) => setBaseInput(e.target.value)} spellCheck={false} placeholder="255 or 0xff" />
            </label>
            <label className="compact-field">
              <span>From base</span>
              <select value={baseFrom} onChange={(e) => setBaseFrom(Number(e.target.value) as NumberBase)}>
                <option value={10}>Base 10</option>
                <option value={16}>Base 16</option>
                <option value={2}>Base 2</option>
                <option value={8}>Base 8</option>
              </select>
            </label>
          </div>
          <ErrorCallout message={bases.error} />
          {bases.value && (
            <dl className="kv-grid">
              <KeyValue label="Decimal" value={bases.value.dec} mono copy />
              <KeyValue label="Hex" value={bases.value.hex} mono copy />
              <KeyValue label="Octal" value={bases.value.oct} mono copy />
              <KeyValue label="Binary" value={bases.value.bin} mono copy />
            </dl>
          )}
        </section>

        <section className="tool-card">
          <div className="card-header"><span className="eyebrow">DATA SIZE</span><h2>IEC (MiB) vs SI (MB)</h2></div>
          <div className="inline-fields">
            <label className="compact-field grow">
              <span>Value</span>
              <input type="number" min={0} step="any" value={sizeInput} onChange={(e) => setSizeInput(e.target.value)} />
            </label>
            <label className="compact-field">
              <span>Unit</span>
              <select value={sizeUnit} onChange={(e) => setSizeUnit(e.target.value as ByteUnit)}>
                {(Object.keys(BYTE_UNITS) as ByteUnit[]).map((unit) => <option key={unit} value={unit}>{unit}</option>)}
              </select>
            </label>
          </div>
          <ErrorCallout message={sizes.error} />
          {sizes.value && (
            <dl className="kv-grid">
              {(['KiB', 'MiB', 'GiB', 'KB', 'MB', 'GB', 'B'] as ByteUnit[]).map((unit) => (
                <KeyValue key={unit} label={unit} value={formatPrecise(sizes.value![unit])} mono copy />
              ))}
            </dl>
          )}
        </section>
      </div>
    </div>
  );
}

function KeyValue({ label, value, mono = false, copy = false }: { label: string; value: string; mono?: boolean; copy?: boolean }) {
  const { notify } = useMusicData();
  return (
    <div className="kv-row">
      <dt>{label}</dt>
      <dd className={mono ? 'mono' : ''}>
        <span>{value}</span>
        {copy && (
          <button
            type="button"
            className="kv-copy"
            onClick={() => void copyPlainText(value).then((r) => notify(r.message, r.status === 'done' ? 'success' : 'warning'))}
            aria-label={`Copy ${label}`}
          >
            Copy
          </button>
        )}
      </dd>
    </div>
  );
}

/* ---------------- Image Resize ---------------- */

function ImagePanel() {
  const { notify } = useMusicData();
  const [sourceInfo, setSourceInfo] = useState<{ file: File; width: number; height: number; url: string } | null>(null);
  const loadedRef = useRef<LoadedImage | null>(null);
  const [format, setFormat] = useState<ImageOutputFormat>('jpeg');
  const [quality, setQuality] = useState(0.85);
  const [maxWidth, setMaxWidth] = useState(1920);
  const [maxHeight, setMaxHeight] = useState(1920);
  const [lockAspect, setLockAspect] = useState(true);
  const [exactW, setExactW] = useState(1080);
  const [exactH, setExactH] = useState(1080);
  const [rotation, setRotation] = useState<0 | 90 | 180 | 270>(0);
  const [jpegBg, setJpegBg] = useState('#ffffff');
  const [result, setResult] = useState<(ImageConvertResult & { url: string }) | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => () => {
    loadedRef.current?.close();
    loadedRef.current = null;
  }, []);

  useEffect(() => () => {
    if (sourceInfo?.url) URL.revokeObjectURL(sourceInfo.url);
  }, [sourceInfo?.url]);

  useEffect(() => () => {
    if (result?.url) URL.revokeObjectURL(result.url);
  }, [result?.url]);

  const chooseFile = async (file: File | undefined) => {
    if (!file) return;
    setError(null);
    setBusy(true);
    try {
      const loaded = await loadImageFile(file);
      loadedRef.current?.close();
      loadedRef.current = loaded;
      setResult(null);
      setSourceInfo({ file, width: loaded.width, height: loaded.height, url: URL.createObjectURL(file) });
      setExactW(Math.min(loaded.width, 1920));
      setExactH(Math.min(loaded.height, 1920));
      if (file.type === 'image/png') setFormat('png');
      else if (file.type === 'image/webp') setFormat('webp');
      else setFormat('jpeg');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not read that image.');
    } finally {
      setBusy(false);
    }
  };

  const runConvert = async () => {
    const loaded = loadedRef.current;
    if (!loaded || !sourceInfo) return;
    setError(null);
    setBusy(true);
    try {
      const converted = await convertImage(loaded, {
        format,
        quality,
        maxWidth,
        maxHeight,
        rotation,
        background: jpegBg,
        exactWidth: lockAspect ? undefined : exactW,
        exactHeight: lockAspect ? undefined : exactH,
      });
      setResult({ ...converted, url: URL.createObjectURL(converted.blob) });
      if (converted.format !== converted.requestedFormat) {
        notify(`Browser encoded ${converted.format.toUpperCase()} instead of ${converted.requestedFormat.toUpperCase()} — reported actual format below.`, 'info');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Image conversion failed.');
    } finally {
      setBusy(false);
    }
  };

  const outFileName = sourceInfo && result
    ? withExtension(sourceInfo.file.name, extensionForImageFormat(result.format), 'resized')
    : 'resized.jpg';
  const savings = sourceInfo && result ? Math.round((1 - result.blob.size / Math.max(1, sourceInfo.file.size)) * 100) : 0;

  return (
    <div className="image-workbench">
      <section className="tool-card">
        <div className="pane-toolbar">
          <span className="field-label">Source image</span>
          <button type="button" className="button button-secondary button-small" onClick={() => fileRef.current?.click()} disabled={busy}>
            <FileUp size={14} /> {sourceInfo ? 'Change image' : 'Choose image'}
          </button>
        </div>
        <input ref={fileRef} type="file" accept="image/*" hidden onChange={(e) => { void chooseFile(e.currentTarget.files?.[0]); e.currentTarget.value = ''; }} />
        {sourceInfo ? (
          <div className="image-source-preview">
            <img src={sourceInfo.url} alt="Source preview" />
            <div>
              <strong className="wrap-anywhere">{sourceInfo.file.name}</strong>
              <small>{sourceInfo.width} × {sourceInfo.height} · {formatBytes(sourceInfo.file.size)}</small>
            </div>
          </div>
        ) : (
          <button type="button" className="image-drop-hint" onClick={() => fileRef.current?.click()} disabled={busy}>
            <ImageDown size={24} />
            <span>Pick a photo or screenshot to resize / re-encode locally</span>
          </button>
        )}

        <div className="image-controls">
          <div className="inline-fields three">
            <label className="compact-field">
              <span>Output</span>
              <select value={format} onChange={(e) => setFormat(e.target.value as ImageOutputFormat)}>
                <option value="jpeg">JPEG (small, no alpha)</option>
                <option value="webp">WebP</option>
                <option value="png">PNG (lossless / alpha)</option>
              </select>
            </label>
            <label className="compact-field">
              <span>Max width (px)</span>
              <input type="number" min={16} max={8000} value={maxWidth} onChange={(e) => setMaxWidth(Number(e.target.value))} />
            </label>
            <label className="compact-field">
              <span>Max height (px)</span>
              <input type="number" min={16} max={8000} value={maxHeight} onChange={(e) => setMaxHeight(Number(e.target.value))} />
            </label>
          </div>

          <Switch checked={lockAspect} onChange={setLockAspect} label="Keep aspect ratio (fit inside max box, never upscale)" description="Unlock to enter an exact width & height (may crop ratio / stretch)." />
          {!lockAspect && (
            <div className="inline-fields">
              <label className="compact-field"><span>Exact width</span><input type="number" min={1} max={8000} value={exactW} onChange={(e) => setExactW(Number(e.target.value))} /></label>
              <label className="compact-field"><span>Exact height</span><input type="number" min={1} max={8000} value={exactH} onChange={(e) => setExactH(Number(e.target.value))} /></label>
            </div>
          )}

          {format !== 'png' && (
            <label className="quality-row">
              <span>Quality <strong>{Math.round(quality * 100)}%</strong></span>
              <input type="range" min={0.4} max={1} step={0.05} value={quality} onChange={(e) => setQuality(Number(e.target.value))} />
            </label>
          )}

          <div className="image-extras-row">
            <div className="button-row" role="group" aria-label="Rotation">
              <span className="field-label">Rotate</span>
              {([0, 90, 180, 270] as const).map((deg) => (
                <button key={deg} type="button" className={`chip-button ${rotation === deg ? 'is-active' : ''}`} onClick={() => setRotation(deg)}>
                  {deg === 90 && <RotateCw size={12} />} {deg}°
                </button>
              ))}
            </div>
            {format === 'jpeg' && (
              <label className="compact-field bg-field">
                <span>Alpha background</span>
                <select value={jpegBg} onChange={(e) => setJpegBg(e.target.value)}>
                  <option value="#ffffff">White</option>
                  <option value="#000000">Black</option>
                </select>
              </label>
            )}
          </div>
        </div>

        <ErrorCallout message={error} />
        <button type="button" className="button button-primary button-block" disabled={!sourceInfo || busy} onClick={() => void runConvert()}>
          <ImageDown size={16} /> {busy ? 'Working…' : 'Convert image'}
        </button>
      </section>

      <section className="tool-card image-output-card">
        <div className="card-header split">
          <div><span className="eyebrow">OUTPUT</span><h2>{result ? `${result.width} × ${result.height} · ${result.format.toUpperCase()}` : 'Result preview'}</h2></div>
          {result && sourceInfo && (
            <span className={`status-chip ${savings >= 0 ? 'is-success' : 'is-warning'}`}>
              {savings >= 0 ? `−${savings}%` : `+${Math.abs(savings)}%`} size
            </span>
          )}
        </div>
        {result && sourceInfo ? (
          <>
            <div className="image-result-preview"><img src={result.url} alt="Converted preview" /></div>
            <dl className="spec-list compact">
              <div><dt>Before</dt><dd>{sourceInfo.width} × {sourceInfo.height} · {formatBytes(sourceInfo.file.size)}</dd></div>
              <div><dt>After</dt><dd>{result.width} × {result.height} · {formatBytes(result.blob.size)}</dd></div>
              <div><dt>Metadata</dt><dd>EXIF / GPS stripped by canvas</dd></div>
            </dl>
            <div className="button-row">
              <SaveBlobButton blob={result.blob} fileName={outFileName} primary label="Save image" />
              <SharePayloadButton title={outFileName} blob={result.blob} fileName={outFileName} />
              <CopyButton text={`${outFileName} · ${result.width}×${result.height} · ${formatBytes(result.blob.size)}`} label="Copy specs" />
            </div>
          </>
        ) : (
          <p className="field-hint">Converted preview, exact byte delta and Save / Share appear here.</p>
        )}
      </section>
    </div>
  );
}
