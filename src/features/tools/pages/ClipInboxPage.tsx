import { useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ArrowLeftRight, FileDown, FileUp, FileText, Pin, PinOff, Plus, Search, ShieldCheck, Trash2 } from 'lucide-react';
import { Switch } from '../../../components/Controls';
import { useMusicData } from '../../music/state/MusicContext';
import { filterClips, mergeClips, parseClipsImport, serializeClips, type ClipItem, type ClipKind } from '../lib/clips';
import { pasteFromClipboard } from '../lib/io';
import { extractLinkCandidates } from '../lib/linkScanner';
import { withExtension } from '../lib/text';
import { CopyButton, ErrorCallout, SaveTextButton, SharePayloadButton, ToolHeader } from '../components/ToolBits';
import { useTools } from '../state/ToolsContext';

type KindFilter = ClipKind | 'all' | 'pinned';

const KIND_FILTERS: Array<{ id: KindFilter; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'pinned', label: 'Pinned' },
  { id: 'link', label: 'Links' },
  { id: 'code', label: 'Code' },
  { id: 'json', label: 'JSON' },
  { id: 'email', label: 'Email' },
  { id: 'number', label: 'Numbers' },
  { id: 'text', label: 'Text' },
];

const SOURCE_LABELS: Record<ClipItem['source'], string> = {
  manual: 'Typed',
  clipboard: 'Clipboard tap',
  'android-share': 'Android Share',
  'web-share': 'Web Share',
  import: 'Imported',
};

export function ClipInboxPage() {
  const { notify } = useMusicData();
  const [searchParams, setSearchParams] = useSearchParams();
  const {
    clips,
    saveClip,
    updateClipNote,
    toggleClipPin,
    deleteClip,
    noteClipCopied,
    clearUnpinnedClips,
    replaceClips,
  } = useTools();

  // Installed-PWA Web Share Target (GET /clips?title=...&text=...&url=...) pre-fills for explicit review + save.
  const sharedPrefill = useMemo(() => {
    const parts = [searchParams.get('title'), searchParams.get('text'), searchParams.get('url')].filter(Boolean) as string[];
    const combined = [...new Set(parts.map((p) => p.trim()).filter(Boolean))].join('\n');
    return combined;
  }, [searchParams]);

  const [draft, setDraft] = useState(sharedPrefill);
  const [note, setNote] = useState('');
  const [pinOnSave, setPinOnSave] = useState(false);
  const [query, setQuery] = useState('');
  const [kind, setKind] = useState<KindFilter>('all');
  const [error, setError] = useState<string | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);
  const [editingNoteId, setEditingNoteId] = useState<string | null>(null);
  const [noteDraft, setNoteDraft] = useState('');
  const [expandedIds, setExpandedIds] = useState<Set<string>>(() => new Set());
  const importRef = useRef<HTMLInputElement>(null);

  const filtered = useMemo(() => filterClips(clips, query, kind), [clips, query, kind]);
  const pinnedCount = clips.filter((c) => c.pinned).length;
  const unpinnedCount = clips.length - pinnedCount;

  const commitDraft = (text = draft, source: ClipItem['source'] = 'manual') => {
    setError(null);
    const outcome = saveClip(text, { note, pinned: pinOnSave, source });
    if (!outcome.ok) {
      setError(outcome.message);
      return;
    }
    notify(outcome.message, 'success');
    setDraft('');
    setNote('');
    if (sharedPrefill) setSearchParams({}, { replace: true });
  };

  const pasteAndSave = async () => {
    const result = await pasteFromClipboard();
    if (!result.ok) {
      notify(result.message, 'info');
      return;
    }
    if (draft.trim()) {
      setDraft(result.text);
      notify('Pasted into the capture box — tap Save clip.', 'success');
      return;
    }
    commitDraft(result.text, 'clipboard');
  };

  const importFile = async (file: File | undefined) => {
    if (!file) return;
    setError(null);
    try {
      const incoming = parseClipsImport(await file.text());
      const merged = mergeClips(clips, incoming);
      replaceClips(merged.clips);
      notify(`Imported ${merged.added} new clip${merged.added === 1 ? '' : 's'} (${merged.skipped} duplicates skipped).`, 'success');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not import that file.');
    }
  };

  const toggleExpanded = (id: string) => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  return (
    <div className="page clips-page">
      <ToolHeader
        id="clips"
        chip={`${clips.length} saved${pinnedCount ? ` · ${pinnedCount} pinned` : ''}`}
        chipTone={clips.length ? 'accent' : 'neutral'}
        details={
          <p>
            Keeps up to 120 unpinned clips plus pinned items (250 max, 20k chars each). Exact duplicates bump the existing clip instead of piling up.
            On Android, share text from any app via <strong>Share → Skulk&apos;s Tool Box</strong>. Unpinned history can be cleared without touching pinned clips.
          </p>
        }
        actions={
          <>
            <button type="button" className="button button-secondary button-small" onClick={() => importRef.current?.click()}><FileUp size={14} /> Import</button>
            <SaveTextButton
              text={clips.length ? serializeClips(clips) : ''}
              fileName={withExtension(`stb-clips-${new Date().toISOString().slice(0, 10)}`, 'json', 'stb-clips')}
              mimeType="application/json"
              label="Export"
            />
          </>
        }
      />
      <input
        ref={importRef}
        type="file"
        accept=".json,application/json"
        hidden
        onChange={(event) => { void importFile(event.currentTarget.files?.[0]); event.currentTarget.value = ''; }}
      />
      <ErrorCallout message={error} />

      {sharedPrefill && (
        <div className="inline-alert alert-info">
          Shared text is in the capture box below — review it, then tap <strong>Save clip</strong>.
        </div>
      )}

      <section className="tool-card clip-capture">
        <div className="card-header split">
          <div><span className="eyebrow">QUICK CAPTURE</span><h2>Save a snippet</h2></div>
          <button type="button" className="button button-ghost button-small" onClick={() => void pasteAndSave()}>Paste & save</button>
        </div>
        <textarea
          value={draft}
          rows={3}
          maxLength={20_000}
          placeholder="Paste or type a link, command, address, M-Pesa ref, code…"
          aria-label="New clip text"
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
              event.preventDefault();
              commitDraft();
            }
          }}
        />
        <div className="clip-capture-row">
          <input
            type="text"
            value={note}
            maxLength={160}
            placeholder="Optional label (e.g. Wi-Fi, work)"
            aria-label="Optional clip label"
            onChange={(event) => setNote(event.target.value)}
          />
          <button type="button" className="button button-primary button-small" disabled={!draft.trim()} onClick={() => commitDraft()}>
            <Plus size={15} /> Save clip
          </button>
        </div>
        <Switch
          checked={pinOnSave}
          onChange={setPinOnSave}
          label="Pin new clips"
          description="Pinned clips survive Clear unpinned and stay at the top."
        />
      </section>

      <div className="clip-filter-bar">
        <label className="search-box">
          <Search size={15} />
          <input type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search clips & labels…" aria-label="Search clips" />
        </label>
        <div className="segmented segmented-scroll" role="group" aria-label="Clip kind">
          {KIND_FILTERS.map((item) => (
            <button key={item.id} type="button" className={kind === item.id ? 'is-active' : ''} onClick={() => setKind(item.id)}>{item.label}</button>
          ))}
        </div>
      </div>

      {filtered.length ? (
        <ul className="clip-list">
          {filtered.map((clip) => {
            const expanded = expandedIds.has(clip.id);
            const long = clip.text.length > 220 || clip.text.split('\n').length > 4;
            const links = clip.kind === 'link' ? [clip.text.trim()] : extractLinkCandidates(clip.text, 1);
            return (
              <li key={clip.id} className={`clip-card tool-card ${clip.pinned ? 'is-pinned' : ''}`}>
                <div className="clip-card-head">
                  <div className="clip-badges">
                    <span className="card-chip">{clip.kind}</span>
                    <span className="clip-source">{SOURCE_LABELS[clip.source]} · {formatClipAge(clip.updatedAt)}</span>
                    {clip.copies > 0 && <span className="clip-source">Copied {clip.copies}×</span>}
                  </div>
                  <div className="clip-top-actions">
                    <button
                      type="button"
                      className={`icon-button ${clip.pinned ? 'is-pinned' : ''}`}
                      onClick={() => toggleClipPin(clip.id)}
                      aria-label={clip.pinned ? 'Unpin clip' : 'Pin clip'}
                      title={clip.pinned ? 'Unpin' : 'Pin'}
                    >
                      {clip.pinned ? <PinOff size={15} /> : <Pin size={15} />}
                    </button>
                    <button type="button" className="icon-button" onClick={() => deleteClip(clip.id)} aria-label="Delete clip" title="Delete">
                      <Trash2 size={14} />
                    </button>
                  </div>
                </div>

                <button
                  type="button"
                  className={`clip-body ${clip.kind === 'code' || clip.kind === 'json' ? 'mono' : ''} ${!expanded && long ? 'is-clamped' : ''}`}
                  onClick={() => long && toggleExpanded(clip.id)}
                  aria-expanded={long ? expanded : undefined}
                >
                  {clip.text}
                </button>
                {long && (
                  <button type="button" className="text-button" onClick={() => toggleExpanded(clip.id)}>
                    {expanded ? 'Show less' : `Show all (${clip.text.length.toLocaleString()} chars)`}
                  </button>
                )}

                {editingNoteId === clip.id ? (
                  <div className="clip-note-edit">
                    <input
                      type="text"
                      value={noteDraft}
                      maxLength={160}
                      placeholder="Label"
                      aria-label="Clip label"
                      onChange={(event) => setNoteDraft(event.target.value)}
                    />
                    <button type="button" className="button button-secondary button-small" onClick={() => { updateClipNote(clip.id, noteDraft); setEditingNoteId(null); }}>Save label</button>
                    <button type="button" className="button button-ghost button-small" onClick={() => setEditingNoteId(null)}>Cancel</button>
                  </div>
                ) : (
                  <button type="button" className="clip-note text-button" onClick={() => { setEditingNoteId(clip.id); setNoteDraft(clip.note); }}>
                    {clip.note || '+ Add label'}
                  </button>
                )}

                <div className="button-row clip-actions">
                  <CopyButton text={clip.text} primary label="Copy" onCopied={() => noteClipCopied(clip.id)} />
                  <SharePayloadButton title={clip.note || 'STB Clip'} text={clip.text} />
                  {links[0] && (
                    <Link to={`/link-scanner?url=${encodeURIComponent(links[0])}`} className="button button-ghost button-small">
                      <ShieldCheck size={14} /> Scan link
                    </Link>
                  )}
                  <Link to={`/documents?clip=${encodeURIComponent(clip.id)}`} className="button button-ghost button-small">
                    <FileText size={14} /> To note
                  </Link>
                  <Link to={`/convert?tab=encode&clip=${encodeURIComponent(clip.id)}`} className="button button-ghost button-small">
                    <ArrowLeftRight size={14} /> Convert
                  </Link>
                </div>
              </li>
            );
          })}
        </ul>
      ) : (
        <div className="empty-state">
          <FileDown size={24} className="muted-icon" />
          <h2>{clips.length ? 'No clips match that filter.' : 'Nothing saved yet.'}</h2>
          <p>{clips.length ? 'Try a different kind or clear search.' : 'Save on tap above, or on Android use Share → Skulk\'s Tool Box from any app.'}</p>
          {clips.length > 0 && <button type="button" className="button button-secondary button-small" onClick={() => { setQuery(''); setKind('all'); }}>Reset filter</button>}
        </div>
      )}

      {unpinnedCount > 0 && (
        <div className="clip-footer-bar">
          {confirmClear ? (
            <div className="inline-confirm">
              <span>Remove {unpinnedCount} unpinned clip{unpinnedCount === 1 ? '' : 's'}? {pinnedCount} pinned stay.</span>
              <button type="button" className="button button-danger button-small" onClick={() => { clearUnpinnedClips(); setConfirmClear(false); notify('Unpinned clips cleared.', 'info'); }}>Clear unpinned</button>
              <button type="button" className="button button-ghost button-small" onClick={() => setConfirmClear(false)}>Cancel</button>
            </div>
          ) : (
            <button type="button" className="text-button danger-text" onClick={() => setConfirmClear(true)}><Trash2 size={13} /> Clear {unpinnedCount} unpinned</button>
          )}
        </div>
      )}
    </div>
  );
}

function formatClipAge(epochMs: number): string {
  const diff = Math.max(0, Date.now() - epochMs);
  if (diff < 60_000) return 'just now';
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)}m ago`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)}h ago`;
  if (diff < 7 * 86_400_000) return `${Math.floor(diff / 86_400_000)}d ago`;
  return new Intl.DateTimeFormat('en-GB', { day: '2-digit', month: 'short' }).format(epochMs);
}
