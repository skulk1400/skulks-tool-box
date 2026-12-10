import { useEffect, type ReactNode } from 'react';
import { useRecordToolOpen } from '../hooks/useRecordToolOpen';
import { Check, ClipboardPaste, Copy, FileDown, Share2, Star } from 'lucide-react';
import { useState } from 'react';
import { useMusicData } from '../../music/state/MusicContext';
import { TOOL_BY_ID, type ToolId } from '../catalog';
import { copyPlainText, pasteFromClipboard, saveBinaryFile, saveTextFile, sharePayload } from '../lib/io';
import { formatCompactCount } from '../../music/lib/format';
import { useTools } from '../state/ToolsContext';

interface ToolHeaderProps {
  id: ToolId;
  chip?: ReactNode;
  chipTone?: 'neutral' | 'accent' | 'success' | 'warning';
  actions?: ReactNode;
  details?: ReactNode;
}

export function ToolHeader({ id, chip, chipTone = 'neutral', actions, details }: ToolHeaderProps) {
  useRecordToolOpen(id);
  const tool = TOOL_BY_ID[id];
  const Icon = tool.icon;
  const { usage, isFavorite, toggleFavorite } = useTools();
  const { notify } = useMusicData();
  const opens = usage.entries[id]?.opens ?? 0;
  const favorite = isFavorite(id);

  return (
    <header className="tool-page-header">
      <div className="tool-title-row">
        <span className="tool-icon-tile" aria-hidden="true"><Icon size={22} /></span>
        <div className="tool-title-copy">
          <span className="eyebrow">{tool.slot}</span>
          <h1>{tool.name}</h1>
        </div>
        <div className="tool-header-actions">
          {chip && <span className={`status-chip is-${chipTone}`}>{chip}</span>}
          <button
            type="button"
            className={`icon-button star-toggle ${favorite ? 'is-active' : ''}`}
            aria-pressed={favorite}
            aria-label={favorite ? `Remove ${tool.name} from favorites` : `Pin ${tool.name} to favorites`}
            title={favorite ? 'Remove from favorites' : 'Add to favorites'}
            onClick={() => {
              toggleFavorite(id);
              notify(favorite ? `${tool.name} removed from favorites.` : `${tool.name} pinned to favorites.`, 'info');
            }}
          >
            <Star size={18} fill={favorite ? 'currentColor' : 'none'} />
          </button>
        </div>
      </div>
      <p className="tool-lead">{tool.summary}</p>
      <div className="tool-meta-row">
        <span className="meta-chip"><span className="dot-online" /> Offline</span>
        {opens > 0 && <span className="meta-chip">Opened {formatCompactCount(opens)}×</span>}
        {actions}
        {details && (
          <details className="tool-details">
            <summary>Privacy & limits</summary>
            <div className="tool-details-body">
              <p>{tool.privacy}</p>
              {details}
            </div>
          </details>
        )}
      </div>
    </header>
  );
}

export function FavoriteStarButton({ id }: { id: ToolId }) {
  const { isFavorite, toggleFavorite } = useTools();
  const active = isFavorite(id);
  return (
    <button
      type="button"
      className={`tool-card-star ${active ? 'is-active' : ''}`}
      aria-pressed={active}
      aria-label={active ? `Unfavorite ${TOOL_BY_ID[id].name}` : `Favorite ${TOOL_BY_ID[id].name}`}
      title={active ? 'Remove favorite' : 'Add favorite'}
      onClick={(event) => {
        event.preventDefault();
        event.stopPropagation();
        toggleFavorite(id);
      }}
    >
      <Star size={15} fill={active ? 'currentColor' : 'none'} />
    </button>
  );
}

interface CopyButtonProps {
  text: string;
  label?: string;
  small?: boolean;
  primary?: boolean;
  disabled?: boolean;
  onCopied?: () => void;
}

export function CopyButton({ text, label = 'Copy', small = true, primary = false, disabled = false, onCopied }: CopyButtonProps) {
  const { notify } = useMusicData();
  const [justCopied, setJustCopied] = useState(false);
  useEffect(() => {
    if (!justCopied) return;
    const t = window.setTimeout(() => setJustCopied(false), 1400);
    return () => window.clearTimeout(t);
  }, [justCopied]);
  return (
    <button
      type="button"
      className={`button ${primary ? 'button-primary' : 'button-secondary'} ${small ? 'button-small' : ''}`}
      disabled={disabled || !text}
      onClick={() => void copyPlainText(text).then((result) => {
        notify(result.message, result.status === 'done' ? 'success' : 'warning');
        if (result.status === 'done') {
          setJustCopied(true);
          onCopied?.();
        }
      })}
    >
      {justCopied ? <Check size={14} /> : <Copy size={14} />} {justCopied ? 'Copied' : label}
    </button>
  );
}

export function PasteButton({ onText, label = 'Paste', disabled = false }: { onText: (text: string) => void; label?: string; disabled?: boolean }) {
  const { notify } = useMusicData();
  const [busy, setBusy] = useState(false);
  return (
    <button
      type="button"
      className="button button-ghost button-small"
      disabled={disabled || busy}
      onClick={() => {
        setBusy(true);
        void pasteFromClipboard().then((result) => {
          if (result.ok) onText(result.text);
          notify(result.message, result.ok ? 'success' : 'info');
        }).finally(() => setBusy(false));
      }}
    >
      <ClipboardPaste size={14} /> {busy ? 'Reading…' : label}
    </button>
  );
}

export function SaveTextButton({
  text,
  fileName,
  mimeType = 'text/plain',
  label = 'Save',
  primary = false,
  disabled = false,
}: {
  text: string;
  fileName: string;
  mimeType?: string;
  label?: string;
  primary?: boolean;
  disabled?: boolean;
}) {
  const { notify } = useMusicData();
  const [busy, setBusy] = useState(false);
  return (
    <button
      type="button"
      className={`button ${primary ? 'button-primary' : 'button-secondary'} button-small`}
      disabled={disabled || busy || !text}
      onClick={() => {
        setBusy(true);
        void saveTextFile(text, fileName, mimeType).then((result) => {
          if (result.status !== 'cancelled') notify(result.message, result.status === 'done' ? 'success' : 'warning');
        }).finally(() => setBusy(false));
      }}
    >
      <FileDown size={14} /> {busy ? 'Saving…' : label}
    </button>
  );
}

export function SaveBlobButton({
  blob,
  fileName,
  label = 'Save',
  primary = false,
  disabled = false,
}: {
  blob: Blob | null;
  fileName: string;
  label?: string;
  primary?: boolean;
  disabled?: boolean;
}) {
  const { notify } = useMusicData();
  const [busy, setBusy] = useState(false);
  return (
    <button
      type="button"
      className={`button ${primary ? 'button-primary' : 'button-secondary'} button-small`}
      disabled={disabled || busy || !blob}
      onClick={() => {
        if (!blob) return;
        setBusy(true);
        void saveBinaryFile(blob, fileName).then((result) => {
          if (result.status !== 'cancelled') notify(result.message, result.status === 'done' ? 'success' : 'warning');
        }).finally(() => setBusy(false));
      }}
    >
      <FileDown size={14} /> {busy ? 'Saving…' : label}
    </button>
  );
}

export function SharePayloadButton({
  title,
  text,
  blob,
  fileName,
  label = 'Share',
  disabled = false,
}: {
  title?: string;
  text?: string;
  blob?: Blob | null;
  fileName?: string;
  label?: string;
  disabled?: boolean;
}) {
  const { notify } = useMusicData();
  const [busy, setBusy] = useState(false);
  const empty = !text && !blob;
  return (
    <button
      type="button"
      className="button button-ghost button-small"
      disabled={disabled || busy || empty}
      onClick={() => {
        setBusy(true);
        void sharePayload({ title, text, blob: blob ?? undefined, fileName }).then((result) => {
          if (result.status !== 'cancelled') notify(result.message, result.status === 'done' ? 'success' : 'warning');
        }).finally(() => setBusy(false));
      }}
    >
      <Share2 size={14} /> {busy ? 'Opening…' : label}
    </button>
  );
}

export function ErrorCallout({ message }: { message: string | null }) {
  if (!message) return null;
  return <div className="inline-alert alert-error" role="alert">{message}</div>;
}
