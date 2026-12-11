import { ArrowUpCircle, CheckCircle2, RefreshCw, WifiOff } from 'lucide-react';
import { useUpdates } from '../state/UpdateContext';
import version from '../../../../stb.version.json';

export function UpdatesSettingsCard() {
  const { checking, checkNow, status, detail, lastCheckedAt, candidate, evaluation, upToDateConfirmed, openDialog, bannerVisible } = useUpdates();
  const tone = upToDateConfirmed ? 'ok' : status === 'offline' || status === 'error' ? 'warn' : evaluation.available ? 'new' : 'idle';
  return (
    <section className="tool-card" aria-label="Software updates">
      <div className="card-header">
        <span className="eyebrow"><ArrowUpCircle size={13} /> UPDATES</span>
        <h2>Software updates</h2>
      </div>
      <div className={`update-status-line tone-${tone}`}>
        {tone === 'ok' && <CheckCircle2 size={18} />}
        {tone === 'warn' && <WifiOff size={18} />}
        {tone === 'new' && <ArrowUpCircle size={18} />}
        <div>
          <strong>
            {evaluation.available
              ? `v${candidate?.versionName} is available`
              : upToDateConfirmed
                ? `STB v${version.versionName} is the latest published build`
                : status === 'offline'
                  ? 'Offline — update status unknown'
                  : status === 'error'
                    ? 'Could not verify updates'
                    : 'Release channel'}
          </strong>
          <small>{detail}</small>
          {lastCheckedAt && <small>Last checked {new Date(lastCheckedAt).toLocaleString()} · automatic check at most every 6 hours</small>}
        </div>
      </div>
      <div className="button-row">
        <button type="button" className="button button-secondary button-small" disabled={checking} onClick={() => void checkNow()}>
          <RefreshCw size={14} className={checking ? 'spin' : ''} /> {checking ? 'Checking…' : 'Check now'}
        </button>
        {evaluation.available && (
          <button type="button" className="button button-primary button-small" onClick={openDialog}>
            <ArrowUpCircle size={14} /> {bannerVisible ? 'Review update' : 'Snoozed · review anyway'}
          </button>
        )}
      </div>
    </section>
  );
}
