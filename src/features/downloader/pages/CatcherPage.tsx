import { useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowDownToLine, ClipboardPaste, Link2, Music, Trash2, X } from 'lucide-react';
import { ToolHeader, PasteButton } from '../../tools/components/ToolBits';
import { Switch, SegmentedControl, EmptyState } from '../../../components/Controls';
import { filterByDomainTab, type MediaDomainTab } from '../../tools/lib/linkDomains';
import { useDownloader } from '../state/DownloaderContext';
import { DomainTabs } from '../components/DomainTabs';
import type { DownloadFormatChoice } from '../lib/downloadCore';

export function CatcherPage() {
  const { links, settings, updateSettings, catchText, removeLink, clearLinks, enqueue } = useDownloader();
  const [draft, setDraft] = useState('');
  const [tab, setTab] = useState<MediaDomainTab>('all');
  const [format, setFormat] = useState<DownloadFormatChoice>('mp4');
  const filtered = filterByDomainTab(links, tab, (l) => l.url);

  const catchDraft = () => {
    const added = catchText(draft, 'paste');
    if (added > 0) setDraft('');
  };

  return (
    <div className="page view-stack">
      <ToolHeader
        id="catcher"
        chip={settings.catcherEnabled ? 'Catcher ON' : 'Catcher OFF'}
        chipTone={settings.catcherEnabled ? 'success' : 'neutral'}
      />

      <section className="tool-card">
        <Switch
          checked={settings.catcherEnabled}
          onChange={(catcherEnabled) => updateSettings({ catcherEnabled })}
          label="Automatically catch copied links"
          description="When ON, STB checks the clipboard only as you return to STB (Android 10+ blocks background clipboard reads). No covert polling — Share → STB and Paste always work too."
        />
        <div className="field-label" style={{ marginTop: 12 }}>Paste text or links</div>
        <textarea
          className="code-textarea"
          rows={3}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          placeholder="Paste chat text with TikTok / YouTube / Instagram / direct media links…"
        />
        <div className="button-row">
          <button type="button" className="button button-primary" disabled={!draft.trim()} onClick={catchDraft}>
            <Link2 size={15} /> Catch links
          </button>
          <PasteButton label="Read clipboard" onText={(text) => { catchText(text, 'paste'); }} />
          {links.length > 0 && (
            <button type="button" className="button button-ghost button-small" onClick={clearLinks}><Trash2 size={14} /> Clear inbox</button>
          )}
        </div>
      </section>

      <DomainTabs tab={tab} onChange={setTab} urls={links.map((l) => l.url)} />

      {filtered.length > 0 && (
        <section className="tool-card catcher-bulk-bar">
          <SegmentedControl<DownloadFormatChoice>
            label="Bulk format"
            value={format}
            onChange={setFormat}
            options={[{ value: 'mp4', label: 'MP4 video' }, { value: 'audio', label: 'Audio · MP3/M4A' }]}
          />
          <button type="button" className="button button-primary" onClick={() => enqueue(filtered, format)}>
            <ArrowDownToLine size={16} /> Queue {filtered.length} → Downloader
          </button>
        </section>
      )}

      {filtered.length === 0 ? (
        <EmptyState
          icon={<ClipboardPaste size={28} />}
          title={links.length ? 'No links in this site group' : 'No caught links yet'}
          description="Copy a link with Catcher ON, share a post to STB, or paste links above. Links are grouped by TikTok, YouTube, Instagram and each other domain."
        />
      ) : (
        <div className="caught-list">
          {filtered.map((link) => (
            <article key={link.id} className="caught-row">
              <span className={`domain-dot group-${link.group}`} aria-hidden="true" />
              <div className="caught-main">
                <strong>{link.title}</strong>
                <small>{link.domainLabel} · {link.source}{link.direct ? ' · direct' : ' · page'}</small>
              </div>
              <div className="caught-actions">
                <button type="button" className="chip-button" onClick={() => enqueue([link], 'mp4')} title="Queue MP4 video">MP4</button>
                <button type="button" className="chip-button" onClick={() => enqueue([link], 'audio')} title="Queue audio (MP3 stays MP3, video extracts M4A)"><Music size={13} /></button>
                <button type="button" className="icon-button" aria-label={`Remove ${link.title}`} onClick={() => removeLink(link.id)}><X size={15} /></button>
              </div>
            </article>
          ))}
        </div>
      )}

      <p className="field-hint">
        Social watch pages show “page” until your Electron extractor is ported into STB; direct .mp4/.mp3/CDN links download immediately. Open the <Link to="/downloader" className="text-link">Bulk Downloader</Link> to pick format per item and choose the save folder.
      </p>
    </div>
  );
}
