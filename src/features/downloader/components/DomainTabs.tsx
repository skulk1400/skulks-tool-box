import { MEDIA_DOMAIN_TABS, classifyMediaDomain, type MediaDomainTab } from '../../tools/lib/linkDomains';

export function DomainTabs({ tab, onChange, urls }: { tab: MediaDomainTab; onChange: (tab: MediaDomainTab) => void; urls: string[] }) {
  const counts = new Map<MediaDomainTab, number>([['all', urls.length]]);
  for (const url of urls) {
    const group = classifyMediaDomain(url).group;
    counts.set(group, (counts.get(group) ?? 0) + 1);
  }
  return (
    <div className="segmented-scroll domain-tabs" role="tablist" aria-label="Filter by site">
      <div className="segmented">
        {MEDIA_DOMAIN_TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={tab === t.id}
            className={tab === t.id ? 'is-active' : ''}
            onClick={() => onChange(t.id)}
          >
            {t.label} <small>{counts.get(t.id) ?? 0}</small>
          </button>
        ))}
      </div>
    </div>
  );
}
