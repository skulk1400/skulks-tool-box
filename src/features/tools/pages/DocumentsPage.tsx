import { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  Bold,
  Code,
  FilePlus2,
  FileUp,
  Heading2,
  Italic,
  Link2,
  List,
  ListChecks,
  Pin,
  Plus,
  Printer,
  Quote,
  Search,
  Trash2,
} from 'lucide-react';
import { useMusicData } from '../../music/state/MusicContext';
import {
  MAX_DOCUMENT_CHARS,
  MAX_DOCUMENTS,
  createDocument,
  deriveDocumentTitle,
  filterDocuments,
  importTextDocument,
  sortDocuments,
  type DocumentFormat,
  type StbDocument,
} from '../lib/documents';
import { buildPrintableDocument, printHtmlDocument, renderMarkdown } from '../lib/markdown';
import { escapeHtml, withExtension } from '../lib/text';
import { usePersistentState } from '../storage/usePersistentState';
import { useTools } from '../state/ToolsContext';
import { classifyClip } from '../lib/clips';
import { CopyButton, ErrorCallout, SaveTextButton, SharePayloadButton, ToolHeader } from '../components/ToolBits';

interface DocumentsStore {
  docs: StbDocument[];
  activeId: string | null;
}

const SAMPLE_BODY = `# Field notes

Small tools. **Big momentum.**

- [x] Draft offline note
- [ ] Export or **Print / Save PDF**

> Everything stays on this device until you export or share.

Use \`inline code\`, [links](https://example.com), and fenced blocks:

\`\`\`ts
const local = true;
\`\`\`
`;

function sanitizeStore(raw: unknown): DocumentsStore {
  if (!raw || typeof raw !== 'object') return { docs: [], activeId: null };
  const obj = raw as Record<string, unknown>;
  const list = Array.isArray(raw) ? raw : obj.docs;
  const docs = sortDocuments(
    (Array.isArray(list) ? list : []).flatMap((item) => {
      if (!item || typeof item !== 'object') return [];
      const d = item as Record<string, unknown>;
      if (typeof d.body !== 'string' && typeof d.title !== 'string') return [];
      const now = Date.now();
      const body = typeof d.body === 'string' ? d.body.replace(/\r\n?/g, '\n').slice(0, MAX_DOCUMENT_CHARS) : '';
      return [{
        id: typeof d.id === 'string' && d.id ? d.id.slice(0, 80) : `doc-${Math.random().toString(36).slice(2, 9)}`,
        title: (typeof d.title === 'string' && d.title.trim() ? d.title.trim() : deriveDocumentTitle(body)).slice(0, 80),
        body,
        format: d.format === 'plain' ? 'plain' as const : 'markdown' as const,
        pinned: Boolean(d.pinned),
        createdAt: Number.isFinite(Number(d.createdAt)) ? Number(d.createdAt) : now,
        updatedAt: Number.isFinite(Number(d.updatedAt)) ? Number(d.updatedAt) : now,
      }];
    }),
  ).slice(0, MAX_DOCUMENTS);
  const seen = new Set<string>();
  const unique = docs.filter((d) => (seen.has(d.id) ? false : (seen.add(d.id), true)));
  const activeCandidate = typeof obj.activeId === 'string' ? obj.activeId : null;
  return { docs: unique, activeId: unique.some((d) => d.id === activeCandidate) ? activeCandidate : unique[0]?.id ?? null };
}

type EditorMode = 'write' | 'split' | 'preview';

export function DocumentsPage() {
  const { notify } = useMusicData();
  const [searchParams, setSearchParams] = useSearchParams();
  const store = usePersistentState<DocumentsStore>('stb.tools.documents.v1', { docs: [], activeId: null }, sanitizeStore, 450);
  const { docs, activeId } = store.value;
  const active = docs.find((doc) => doc.id === activeId) ?? null;

  const [query, setQuery] = useState('');
  const [mode, setMode] = useState<EditorMode>('write');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const textRef = useRef<HTMLTextAreaElement>(null);

  // One-shot handoff from Clip Inbox: /documents?clip=<id> creates a note from that snippet.
  const { clips, ready: toolsReady } = useTools();
  const fromClip = searchParams.get('clip');
  const handledClipRef = useRef<string | null>(null);
  const setStoreValue = store.setValue;
  useEffect(() => {
    if (!fromClip || !toolsReady || handledClipRef.current === fromClip) return;
    handledClipRef.current = fromClip;
    setSearchParams({}, { replace: true });
    const clip = clips.find((item) => item.id === fromClip);
    if (!clip) return;
    const format: DocumentFormat = 'markdown';
    const body = classifyClip(clip.text) === 'link'
      ? `[${clip.note || clip.text}](${/^https?:\/\//i.test(clip.text) ? clip.text : `https://${clip.text}`})`
      : classifyClip(clip.text) === 'json'
        ? `\`\`\`json\n${clip.text}\n\`\`\``
        : clip.text;
    const doc = createDocument({ title: clip.note || undefined, body, format }, Date.now());
    setStoreValue((prev) => ({ docs: [doc, ...prev.docs].slice(0, MAX_DOCUMENTS), activeId: doc.id }));
    setMode('write');
    notify('Clip opened as a new note.', 'success');
  }, [fromClip, toolsReady, clips, setSearchParams, setStoreValue, notify]);

  const deferredBody = useDeferredValue(active?.body ?? '');
  const activeFormat = active?.format;
  const rendered = useMemo(() => {
    if (!activeFormat) return null;
    if (activeFormat === 'plain') {
      const text = deferredBody;
      const words = text.trim() ? text.trim().split(/\s+/).length : 0;
      return {
        html: text ? `<p>${escapeHtml(text).replace(/\n{2,}/g, '</p><p>').replace(/\n/g, '<br>')}</p>` : '',
        words,
        readingMinutes: words ? Math.max(1, Math.ceil(words / 220)) : 0,
      };
    }
    const md = renderMarkdown(deferredBody);
    return { html: md.html, words: md.words, readingMinutes: md.readingMinutes };
  }, [activeFormat, deferredBody]);

  const visibleDocs = useMemo(() => filterDocuments(docs, query), [docs, query]);

  const addNew = (body = '', format: DocumentFormat = 'markdown') => {
    if (docs.length >= MAX_DOCUMENTS) {
      notify(`Documents are capped at ${MAX_DOCUMENTS} on this device — export and remove old notes first.`, 'warning');
      return;
    }
    const doc = createDocument({ body, format }, Date.now());
    store.setValue((prev) => ({ docs: [doc, ...prev.docs], activeId: doc.id }));
    setMode('write');
    setError(null);
    window.setTimeout(() => textRef.current?.focus(), 30);
  };

  const patchActive = (patch: Partial<Pick<StbDocument, 'title' | 'body' | 'format'>>) => {
    if (!active) return;
    const now = Date.now();
    store.setValue((prev) => ({
      ...prev,
      docs: sortDocuments(prev.docs.map((doc) => (doc.id === active.id ? { ...doc, ...patch, updatedAt: now } : doc))),
    }));
  };

  const togglePin = (id: string) => {
    store.setValue((prev) => ({
      ...prev,
      docs: sortDocuments(prev.docs.map((doc) => (doc.id === id ? { ...doc, pinned: !doc.pinned } : doc))),
    }));
  };

  const removeDoc = (id: string) => {
    store.setValue((prev) => {
      const rest = prev.docs.filter((doc) => doc.id !== id);
      return { docs: rest, activeId: prev.activeId === id ? rest[0]?.id ?? null : prev.activeId };
    });
    setConfirmDeleteId(null);
    notify('Note removed from this device.', 'info');
  };

  const importFiles = async (files: FileList | null) => {
    if (!files?.length) return;
    setError(null);
    for (const file of Array.from(files).slice(0, 5)) {
      if (file.size > MAX_DOCUMENT_CHARS) {
        setError(`${file.name} exceeds ${Math.round(MAX_DOCUMENT_CHARS / 1000)}k characters.`);
        continue;
      }
      if (!/\.(md|markdown|mdown|mkd|txt|text)$/i.test(file.name) && !file.type.startsWith('text/')) {
        setError(`${file.name}: import plain text (.txt) or Markdown (.md) files.`);
        continue;
      }
      const text = await file.text();
      const doc = importTextDocument(file.name, text, Date.now());
      store.setValue((prev) => ({ docs: [doc, ...prev.docs].slice(0, MAX_DOCUMENTS), activeId: doc.id }));
      notify(`Imported ${file.name}.`, 'success');
    }
  };

  const insertMarkdown = (kind: 'h2' | 'bold' | 'italic' | 'list' | 'task' | 'quote' | 'code' | 'link') => {
    if (!active) return;
    if (active.format !== 'markdown') patchActive({ format: 'markdown' });
    const area = textRef.current;
    const start = area?.selectionStart ?? active.body.length;
    const end = area?.selectionEnd ?? active.body.length;
    const selected = active.body.slice(start, end);
    const lineStart = active.body.lastIndexOf('\n', start - 1) + 1;
    let insert = '';
    let cursorOffset = 0;

    if (kind === 'h2') {
      const lineEndIdx = active.body.indexOf('\n', end);
      const lineEnd = lineEndIdx < 0 ? active.body.length : lineEndIdx;
      const line = active.body.slice(lineStart, lineEnd).replace(/^#{1,6}\s+/, '');
      const nextBody = active.body.slice(0, lineStart) + `## ${line}` + active.body.slice(lineEnd);
      patchActive({ body: nextBody });
      requestAnimationFrame(() => { area?.focus(); area?.setSelectionRange(lineStart + 3, lineStart + 3 + line.length); });
      return;
    }
    switch (kind) {
      case 'bold': insert = `**${selected || 'bold text'}**`; cursorOffset = selected ? insert.length : 2; break;
      case 'italic': insert = `*${selected || 'italic text'}*`; cursorOffset = selected ? insert.length : 1; break;
      case 'code': insert = selected.includes('\n') ? `\`\`\`\n${selected || 'code'}\n\`\`\`` : `\`${selected || 'code'}\``; cursorOffset = selected ? insert.length : 1; break;
      case 'link': insert = `[${selected || 'label'}](https://)`; cursorOffset = selected ? insert.length - 9 : 1; break;
      case 'list': insert = `${start > lineStart ? '\n' : ''}- ${selected || 'List item'}`; cursorOffset = insert.length; break;
      case 'task': insert = `${start > lineStart ? '\n' : ''}- [ ] ${selected || 'Task'}`; cursorOffset = insert.length; break;
      case 'quote': insert = `${start > lineStart ? '\n' : ''}> ${selected || 'Quote'}`; cursorOffset = insert.length; break;
    }
    const nextBody = (active.body.slice(0, start) + insert + active.body.slice(end)).slice(0, MAX_DOCUMENT_CHARS);
    patchActive({ body: nextBody, format: 'markdown' });
    requestAnimationFrame(() => {
      area?.focus();
      const selStart = start + cursorOffset;
      const selEnd = selected && (kind === 'bold' || kind === 'italic') ? selStart + selected.length : selStart;
      area?.setSelectionRange(selStart, selEnd);
    });
  };

  const printOrPdf = () => {
    if (!active || !rendered) return;
    const bodyHtml = `${active.title && !active.body.trimStart().startsWith('# ') ? `<h1>${escapeHtml(active.title)}</h1>` : ''}${rendered.html || '<p></p>'}`;
    const html = buildPrintableDocument(active.title, bodyHtml, 'light');
    const ok = printHtmlDocument(html);
    notify(
      ok ? 'Print dialog opened — choose “Save as PDF” or a printer.' : 'Print is unavailable here; use Save HTML and print from your browser.',
      ok ? 'info' : 'warning',
    );
  };

  const printableHtml = active && rendered
    ? buildPrintableDocument(active.title, `${active.title && !active.body.trimStart().startsWith('# ') ? `<h1>${escapeHtml(active.title)}</h1>` : ''}${rendered.html}`, 'light')
    : '';
  const rawExt = active?.format === 'plain' ? 'txt' : 'md';
  const rawMime = active?.format === 'plain' ? 'text/plain' : 'text/markdown';

  return (
    <div className="page documents-page">
      <ToolHeader
        id="documents"
        chip={`${docs.length} note${docs.length === 1 ? '' : 's'}`}
        chipTone={docs.length ? 'accent' : 'neutral'}
        details={<p>Autosaves up to {MAX_DOCUMENTS} notes ({Math.round(MAX_DOCUMENT_CHARS / 1000)}k characters each). “Print / PDF” opens the device print dialog where you can choose Save as PDF; nothing is generated on a server.</p>}
        actions={
          <>
            <button type="button" className="button button-secondary button-small" onClick={() => fileRef.current?.click()}><FileUp size={14} /> Import</button>
            <button type="button" className="button button-primary button-small" onClick={() => addNew()}><Plus size={14} /> New note</button>
          </>
        }
      />
      <input
        ref={fileRef}
        type="file"
        accept=".md,.markdown,.txt,text/plain,text/markdown"
        multiple
        hidden
        onChange={(event) => { void importFiles(event.currentTarget.files); event.currentTarget.value = ''; }}
      />
      <ErrorCallout message={error} />

      <div className="documents-workbench">
        <aside className="docs-sidebar" aria-label="Saved notes">
          <div className="docs-side-top">
            <label className="search-box">
              <Search size={15} />
              <input type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Filter notes…" aria-label="Filter notes" />
            </label>
            <button type="button" className="icon-button" onClick={() => addNew()} aria-label="New note" title="New note"><FilePlus2 size={17} /></button>
          </div>
          {visibleDocs.length ? (
            <ul className="docs-list">
              {visibleDocs.map((doc) => (
                <li key={doc.id} className={doc.id === activeId ? 'is-active' : ''}>
                  <button type="button" className="doc-select" onClick={() => store.setValue((prev) => ({ ...prev, activeId: doc.id }))}>
                    <strong>{doc.title}</strong>
                    <small>{doc.format === 'plain' ? 'TXT' : 'MD'} · {formatShortDate(doc.updatedAt)}</small>
                  </button>
                  <button type="button" className={`doc-mini-action ${doc.pinned ? 'is-pinned' : ''}`} onClick={() => togglePin(doc.id)} aria-label={doc.pinned ? `Unpin ${doc.title}` : `Pin ${doc.title}`}>
                    <Pin size={13} />
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="docs-empty-hint">{docs.length ? 'No notes match that filter.' : 'No notes yet. Start blank, load a sample, or import .md / .txt.'}</p>
          )}
          {!docs.length && (
            <div className="docs-empty-actions">
              <button type="button" className="button button-secondary button-small button-block" onClick={() => addNew(SAMPLE_BODY)}>Load Markdown sample</button>
            </div>
          )}
        </aside>

        {active ? (
          <section className="doc-editor-card tool-card" aria-label="Note editor">
            <div className="doc-editor-top">
              <input
                type="text"
                className="doc-title-input"
                value={active.title}
                maxLength={80}
                aria-label="Note title"
                placeholder="Note title"
                onChange={(event) => patchActive({ title: event.target.value })}
              />
              <div className="doc-mode-row">
                <div className="segmented" role="group" aria-label="Document format">
                  <button type="button" className={active.format === 'markdown' ? 'is-active' : ''} onClick={() => patchActive({ format: 'markdown' })}>MD</button>
                  <button type="button" className={active.format === 'plain' ? 'is-active' : ''} onClick={() => patchActive({ format: 'plain' })}>TXT</button>
                </div>
                <div className="segmented" role="group" aria-label="Editor view">
                  {(['write', 'split', 'preview'] as const).map((item) => (
                    <button key={item} type="button" className={mode === item ? 'is-active' : ''} onClick={() => setMode(item)}>
                      {item === 'write' ? 'Write' : item === 'split' ? 'Split' : 'Preview'}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {active.format === 'markdown' && mode !== 'preview' && (
              <div className="md-toolbar" role="toolbar" aria-label="Markdown formatting">
                <button type="button" onClick={() => insertMarkdown('h2')} title="Heading"><Heading2 size={15} /><span>H2</span></button>
                <button type="button" onClick={() => insertMarkdown('bold')} title="Bold"><Bold size={15} /><span className="sr-only">Bold</span></button>
                <button type="button" onClick={() => insertMarkdown('italic')} title="Italic"><Italic size={15} /><span className="sr-only">Italic</span></button>
                <span className="toolbar-divider" />
                <button type="button" onClick={() => insertMarkdown('list')} title="Bullet list"><List size={15} /><span className="sr-only">List</span></button>
                <button type="button" onClick={() => insertMarkdown('task')} title="Task item"><ListChecks size={15} /><span className="sr-only">Task</span></button>
                <button type="button" onClick={() => insertMarkdown('quote')} title="Quote"><Quote size={15} /><span className="sr-only">Quote</span></button>
                <button type="button" onClick={() => insertMarkdown('code')} title="Code"><Code size={15} /><span className="sr-only">Code</span></button>
                <button type="button" onClick={() => insertMarkdown('link')} title="Link"><Link2 size={15} /><span className="sr-only">Link</span></button>
                <span className="toolbar-stats">{rendered?.words ?? 0} words{rendered?.readingMinutes ? ` · ${rendered.readingMinutes} min` : ''}</span>
              </div>
            )}

            <div className={`doc-canvas mode-${mode}`}>
              {mode !== 'preview' && (
                <textarea
                  ref={textRef}
                  className="doc-textarea mono-scroll"
                  value={active.body}
                  maxLength={MAX_DOCUMENT_CHARS}
                  spellCheck
                  aria-label="Note content"
                  placeholder={active.format === 'plain' ? 'Type plain text…' : '# Start writing in Markdown…'}
                  onChange={(event) => patchActive({ body: event.target.value })}
                />
              )}
              {mode !== 'write' && (
                <article
                  className={`markdown-preview ${active.format === 'plain' ? 'plain-preview' : ''}`}
                  aria-label="Rendered preview"
                  // HTML is produced solely by our escaping renderer (raw HTML & javascript: links blocked).
                  dangerouslySetInnerHTML={{ __html: rendered?.html || '<p class="preview-empty">Nothing to preview yet.</p>' }}
                />
              )}
            </div>

            <div className="doc-footer-bar">
              <span className="field-hint">Saved locally · {active.body.length.toLocaleString()} chars</span>
              <div className="button-row">
                <CopyButton text={active.body} label="Copy" />
                <SharePayloadButton title={active.title} text={active.body} />
                <SaveTextButton text={active.body} fileName={withExtension(active.title, rawExt, 'note')} mimeType={rawMime} label={`Save .${rawExt}`} />
                {active.format === 'markdown' && (
                  <SaveTextButton text={printableHtml} fileName={withExtension(active.title, 'html', 'note')} mimeType="text/html" label="Save HTML" />
                )}
                <button type="button" className="button button-primary button-small" onClick={printOrPdf}><Printer size={14} /> Print / PDF</button>
              </div>
            </div>

            <div className="doc-danger-row">
              {confirmDeleteId === active.id ? (
                <div className="inline-confirm">
                  <span>Delete “{active.title}” from this device?</span>
                  <button type="button" className="button button-danger button-small" onClick={() => removeDoc(active.id)}>Delete</button>
                  <button type="button" className="button button-ghost button-small" onClick={() => setConfirmDeleteId(null)}>Cancel</button>
                </div>
              ) : (
                <button type="button" className="text-button danger-text" onClick={() => setConfirmDeleteId(active.id)}><Trash2 size={13} /> Delete note</button>
              )}
            </div>
          </section>
        ) : (
          <section className="tool-card doc-welcome">
            <h2>Start a note</h2>
            <p>Write in Markdown or plain text, keep it on this device, then copy, share, save, or print to PDF.</p>
            <div className="button-row">
              <button type="button" className="button button-primary" onClick={() => addNew()}><Plus size={15} /> New blank note</button>
              <button type="button" className="button button-secondary" onClick={() => addNew(SAMPLE_BODY)}>Load sample</button>
            </div>
          </section>
        )}
      </div>
    </div>
  );
}

function formatShortDate(epochMs: number): string {
  const delta = Date.now() - epochMs;
  if (delta < 60_000) return 'just now';
  if (delta < 3_600_000) return `${Math.floor(delta / 60_000)}m ago`;
  if (new Date(epochMs).toDateString() === new Date().toDateString()) {
    return new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit' }).format(epochMs);
  }
  return new Intl.DateTimeFormat('en-GB', { day: '2-digit', month: 'short' }).format(epochMs);
}
