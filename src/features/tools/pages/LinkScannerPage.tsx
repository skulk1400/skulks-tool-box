import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { AlertTriangle, CheckCircle2, ExternalLink, Globe, Info, ScanLine, ShieldAlert, ShieldCheck } from 'lucide-react';
import { useMusicData } from '../../music/state/MusicContext';
import { openExternalHttpUrl } from '../lib/io';
import { extractLinkCandidates, scanLink, type FindingSeverity, type LinkScanResult } from '../lib/linkScanner';
import { CopyButton, ErrorCallout, PasteButton, ToolHeader } from '../components/ToolBits';

const SAMPLE_SUSPICIOUS = 'https://safaricom.co.ke.mpesa-verify.top/login?next=account';
const SAMPLE_HOMOGRAPH = 'https://раураl.com/signin';
const SAMPLE_AT = 'https://www.microsoft.com@account-check.example/verify';

const VERDICT_META = {
  blocked: { label: 'Blocked', tone: 'danger', Icon: ShieldAlert },
  high: { label: 'High risk signals', tone: 'danger', Icon: ShieldAlert },
  caution: { label: 'Check carefully', tone: 'warning', Icon: AlertTriangle },
  low: { label: 'No local red flags', tone: 'success', Icon: CheckCircle2 },
} as const;

export function LinkScannerPage() {
  const { notify } = useMusicData();
  const [searchParams] = useSearchParams();
  const initial = searchParams.get('url') ?? '';
  const [input, setInput] = useState(initial);
  const [scannedInput, setScannedInput] = useState<string | null>(initial.trim() || null);
  const [error, setError] = useState<string | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [selectedCandidate, setSelectedCandidate] = useState<string | null>(null);

  const result: LinkScanResult | null = useMemo(() => {
    if (!scannedInput) return null;
    try { return scanLink(scannedInput); } catch { return null; }
  }, [scannedInput]);

  const messageCandidates = useMemo(() => {
    if (input.trim().length < 12) return [];
    return extractLinkCandidates(input, 6);
  }, [input]);

  const batchResults = useMemo(() => (
    messageCandidates.length > 1 ? messageCandidates.map((candidate) => ({ candidate, scan: scanLink(candidate) })) : []
  ), [messageCandidates]);

  const runScan = (value = input) => {
    setError(null);
    setConfirmOpen(false);
    setSelectedCandidate(null);
    if (!value.trim()) {
      setError('Paste a link (or a whole message containing links) first.');
      return;
    }
    setScannedInput(value.trim());
  };

  const meta = result ? VERDICT_META[result.verdict] : null;
  const reportText = result ? formatScanReport(result) : '';

  const openInBrowser = async () => {
    if (!result?.safeExternalUrl) return;
    if (result.verdict === 'caution' && !confirmOpen) {
      setConfirmOpen(true);
      return;
    }
    const outcome = await openExternalHttpUrl(result.safeExternalUrl);
    if (outcome.status !== 'done') notify(outcome.message, 'warning');
    setConfirmOpen(false);
  };

  return (
    <div className="page link-scanner-page">
      <ToolHeader
        id="link-scanner"
        chip="Offline check"
        chipTone="neutral"
        details={
          <p>
            Checks URL parsing, <code>@</code> userinfo, IDN/Punycode & mixed-script lookalikes, unofficial brand subdomains,
            shorteners, redirect parameters, raw/private IPs, ports, control/bidi characters and file-like TLDs.
            It does <strong>not</strong> resolve DNS, load the page, or query a blocklist — a “no local red flags” result is never a guarantee of safety.
          </p>
        }
      />

      <section className="tool-card link-input-card">
        <label htmlFor="link-input" className="field-label">Link or message</label>
        <textarea
          id="link-input"
          className="code-textarea"
          rows={3}
          value={input}
          spellCheck={false}
          autoCapitalize="off"
          autoCorrect="off"
          placeholder="https://example.com — or paste a whole SMS / chat message"
          onChange={(event) => setInput(event.target.value)}
          onKeyDown={(event) => {
            if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
              event.preventDefault();
              runScan();
            }
          }}
        />
        <div className="button-row link-input-actions">
          <button type="button" className="button button-primary" onClick={() => runScan()}><ScanLine size={16} /> Scan locally</button>
          <PasteButton onText={(text) => { setInput(text); if (text.trim()) runScan(text); }} />
          {input && <button type="button" className="button button-ghost button-small" onClick={() => { setInput(''); setScannedInput(null); setError(null); setConfirmOpen(false); }}>Clear</button>}
          <details className="sample-menu">
            <summary className="button button-ghost button-small">Try examples</summary>
            <div className="sample-menu-items">
              <button type="button" onClick={() => { setInput(SAMPLE_SUSPICIOUS); runScan(SAMPLE_SUSPICIOUS); }}>Fake M-Pesa subdomain</button>
              <button type="button" onClick={() => { setInput(SAMPLE_HOMOGRAPH); runScan(SAMPLE_HOMOGRAPH); }}>Cyrillic PayPal lookalike</button>
              <button type="button" onClick={() => { setInput(SAMPLE_AT); runScan(SAMPLE_AT); }}>“@” authority trick</button>
              <button type="button" onClick={() => { setInput('http://2130706433/admin'); runScan('http://2130706433/admin'); }}>Numeric loopback IP</button>
            </div>
          </details>
        </div>
        <ErrorCallout message={error} />
      </section>

      {messageCandidates.length > 1 && (
        <section className="tool-card">
          <div className="section-heading-inline">
            <h2>Links found in message ({messageCandidates.length})</h2>
            <span className="field-hint">Tap to inspect one</span>
          </div>
          <div className="candidate-list">
            {batchResults.map(({ candidate, scan }) => (
              <button
                key={candidate}
                type="button"
                className={`candidate-row ${selectedCandidate === candidate || (selectedCandidate === null && scannedInput === candidate) ? 'is-active' : ''}`}
                onClick={() => {
                  setSelectedCandidate(candidate);
                  setScannedInput(candidate);
                  setConfirmOpen(false);
                }}
              >
                <span className={`verdict-dot is-${VERDICT_META[scan.verdict].tone}`} />
                <span className="candidate-url mono">{candidate}</span>
                <span className="candidate-verdict">{scan.verdict === 'low' ? 'Low' : VERDICT_META[scan.verdict].label}</span>
              </button>
            ))}
          </div>
        </section>
      )}

      {result && meta && (
        <>
          <section className={`tool-card verdict-card is-${meta.tone}`} aria-live="polite">
            <div className="verdict-head">
              <span className="verdict-icon"><meta.Icon size={22} /></span>
              <div className="verdict-copy">
                <span className="eyebrow">{result.checkedOffline ? 'LOCAL HEURISTIC · NO NETWORK REQUEST' : ''}</span>
                <h2>{meta.label}</h2>
                <p>{result.summary}</p>
              </div>
              <div className="risk-gauge" aria-label={`Heuristic risk score ${result.riskScore} out of 100`}>
                <strong>{result.riskScore}</strong>
                <small>/ 100</small>
              </div>
            </div>
            <div className="risk-track" aria-hidden="true"><span style={{ width: `${Math.max(4, result.riskScore)}%` }} /></div>

            {(result.host || result.normalizedUrl) && (
              <dl className="link-facts">
                {result.unicodeHost && <div><dt>Host</dt><dd className="mono">{result.unicodeHost}</dd></div>}
                {result.host && result.host !== result.unicodeHost && <div><dt>ASCII (Punycode)</dt><dd className="mono">{result.host}</dd></div>}
                {result.baseDomain && <div><dt>Base domain (est.)</dt><dd className="mono">{result.baseDomain}</dd></div>}
                {result.scheme && <div><dt>Scheme{result.port ? ' & port' : ''}</dt><dd className="mono">{result.scheme}{result.port ? ` · :${result.port}` : ''}</dd></div>}
              </dl>
            )}

            <div className="button-row">
              {result.normalizedUrl && <CopyButton text={result.normalizedUrl} label={result.signals.hasCredentials ? 'Copy without @ userinfo' : 'Copy URL'} />}
              <CopyButton text={reportText} label="Copy report" />
              {result.safeExternalUrl && (result.verdict === 'low' || result.verdict === 'caution') && (
                <button
                  type="button"
                  className={`button button-small ${confirmOpen ? 'button-primary' : 'button-secondary'}`}
                  onClick={() => void openInBrowser()}
                >
                  <ExternalLink size={14} />
                  {result.verdict === 'caution' && !confirmOpen ? 'Open anyway…' : confirmOpen ? `Confirm: open ${result.baseDomain ?? result.host}` : 'Open in browser'}
                </button>
              )}
              {!result.safeExternalUrl && result.kind === 'web' && (
                <span className="field-hint">Direct open disabled for this URL.</span>
              )}
            </div>
          </section>

          <section className="tool-card">
            <div className="section-heading-inline">
              <h2>What STB noticed</h2>
              <span className="field-hint">{result.findings.filter((f) => f.severity !== 'info').length} signal{result.findings.filter((f) => f.severity !== 'info').length === 1 ? '' : 's'}</span>
            </div>
            <ul className="finding-list">
              {result.findings.map((finding) => <FindingRow key={finding.id} severity={finding.severity} title={finding.title} detail={finding.detail} />)}
            </ul>
          </section>
        </>
      )}

      {!result && (
        <section className="tool-card scanner-howto">
          <div className="section-heading-inline"><Globe size={17} className="text-accent" /><h2>Three checks worth a habit</h2></div>
          <ol className="compact-check-list">
            <li><strong>Read right-to-left before the first slash:</strong> in <code>a.b.example.co.ke</code>, the site is <code>example.co.ke</code>.</li>
            <li><strong>Watch <code>@</code> and lookalikes:</strong> everything before <code>@</code> in a URL authority is a username; Cyrillic <code>а</code> looks like Latin <code>a</code>.</li>
            <li><strong>Never share OTPs:</strong> a clean URL check cannot tell whether a real-looking page is a fresh phishing clone.</li>
          </ol>
        </section>
      )}
    </div>
  );
}

function FindingRow({ severity, title, detail }: { severity: FindingSeverity; title: string; detail: string }) {
  const Icon = severity === 'high' ? ShieldAlert : severity === 'medium' ? AlertTriangle : severity === 'low' ? Info : ShieldCheck;
  return (
    <li className={`finding-row is-${severity}`}>
      <Icon size={16} />
      <div>
        <strong>{title}</strong>
        <p>{detail}</p>
      </div>
      <span className="finding-tag">{severity === 'info' ? 'note' : severity}</span>
    </li>
  );
}

function formatScanReport(result: LinkScanResult): string {
  const lines = [
    `STB Link Scanner (offline heuristic) — ${VERDICT_META[result.verdict].label} (${result.riskScore}/100)`,
    `Input: ${result.input}`,
    result.normalizedUrl ? `Normalized: ${result.normalizedUrl}` : null,
    result.unicodeHost ? `Host: ${result.unicodeHost}` : null,
    result.host && result.host !== result.unicodeHost ? `ASCII host: ${result.host}` : null,
    result.baseDomain ? `Base domain (estimate): ${result.baseDomain}` : null,
    `Summary: ${result.summary}`,
    '',
    ...result.findings.map((f) => `- [${f.severity.toUpperCase()}] ${f.title}: ${f.detail}`),
    '',
    'Note: No DNS, page content or live reputation feed was queried.',
  ];
  return lines.filter(Boolean).join('\n');
}
