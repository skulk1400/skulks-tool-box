import { hasControlOrInvisibleChars } from './text';

/** Domain buckets shared by Clipboard Catcher, Bulk Downloader and Offline Videos. */
export type MediaDomainGroup = 'tiktok' | 'youtube' | 'instagram' | 'other';
export type MediaDomainTab = 'all' | MediaDomainGroup;

export const MEDIA_DOMAIN_TABS: ReadonlyArray<{ id: MediaDomainTab; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'tiktok', label: 'TikTok' },
  { id: 'youtube', label: 'YouTube' },
  { id: 'instagram', label: 'Instagram' },
  { id: 'other', label: 'Other' },
];

const GROUP_HOSTS: Record<Exclude<MediaDomainGroup, 'other'>, readonly string[]> = {
  tiktok: ['tiktok.com', 'tiktokv.com', 'tiktokcdn.com', 'douyin.com'],
  youtube: ['youtube.com', 'youtu.be', 'youtube-nocookie.com', 'ytimg.com', 'googlevideo.com', 'yt.be'],
  instagram: ['instagram.com', 'instagr.am', 'ig.me', 'cdninstagram.com'],
};

/** Other social/page hosts whose links normally need an extractor rather than a plain GET. */
const EXTRACTOR_PAGE_HOSTS = [
  'facebook.com', 'fb.watch', 'fb.com', 'threads.net', 'x.com', 'twitter.com', 't.co',
  'reddit.com', 'redd.it', 'vimeo.com', 'twitch.tv', 'dailymotion.com', 'dai.ly',
  'pinterest.com', 'pin.it', 'snapchat.com', 'likee.video', 'kwai.com', 'bilibili.com', 'b23.tv',
];

/** Compact offline multi-part suffix list (not the full Public Suffix List; documented heuristic). */
const MULTI_PART_SUFFIXES = new Set([
  'co.uk', 'org.uk', 'ac.uk', 'gov.uk', 'com.au', 'net.au', 'org.au', 'co.nz', 'co.in', 'net.in', 'org.in',
  'co.ke', 'or.ke', 'ac.ke', 'go.ke', 'ne.ke', 'co.za', 'org.za', 'com.ng', 'com.gh', 'co.tz', 'co.ug', 'com.eg',
  'com.br', 'com.mx', 'com.ar', 'co.jp', 'or.jp', 'co.kr', 'com.sg', 'com.my', 'co.id', 'com.ph', 'com.pk',
  'com.tr', 'com.sa', 'co.il', 'com.pl', 'com.cn', 'com.tw', 'com.hk',
  'github.io', 'vercel.app', 'netlify.app', 'web.app', 'firebaseapp.com', 'appspot.com', 'blogspot.com',
  'workers.dev', 'pages.dev', 'surge.sh', 'onrender.com',
]);

/** Tracking-only query keys stripped for dedupe keys (video ids, timestamps & signed params are kept). */
const TRACKING_PARAMS = /^(?:utm_[a-z0-9_]+|fbclid|gclid|dclid|msclkid|mc_cid|mc_eid|igshid|igsh|si|feature|_t|_r|is_from_webapp|sender_device|web_id|share_app_id|social_share|ref_src|s|spm_id_from)$/i;

const VIDEO_EXT = new Set(['mp4', 'm4v', 'mov', 'webm', 'mkv', '3gp', 'ts']);
const AUDIO_EXT = new Set(['mp3', 'm4a', 'aac', 'flac', 'ogg', 'oga', 'wav', 'opus']);
const FILE_EXT = new Set(['jpg', 'jpeg', 'png', 'webp', 'gif', 'avif', 'pdf', 'zip', 'apk', 'json', 'csv', 'txt', 'md', 'srt', 'vtt']);

const BARE_HOST_RE = /^(?:[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?\.)+[a-z]{2,24}$/i;
const BARE_KNOWN_HOSTS = /^(?:(?:www\.|m\.|vm\.|vt\.)?(?:tiktok\.com|youtube\.com|instagram\.com|youtu\.be|instagr\.am|ig\.me|fb\.watch|redd\.it|b23\.tv|pin\.it|t\.co)(?:[/?#]|$)|(?:[a-z0-9-]+\.)+[a-z]{2,24}(?::\d+)?[/?#])/i;

function hostMatches(host: string, root: string): boolean {
  return host === root || host.endsWith(`.${root}`);
}

export function isIpLikeHost(host: string): boolean {
  const bare = host.replace(/^\[|\]$/g, '').replace(/%[a-z0-9.]+$/i, '');
  const ipv6 = bare.includes(':') && /^[0-9a-f:.]+$/i.test(bare);
  return /^\d{1,3}(?:\.\d{1,3}){3}$/.test(bare) || ipv6 || bare === 'localhost';
}

/** eTLD+1-lite using the documented offline suffix list; IP/localhost return unchanged. */
export function registrableDomain(rawHost: string): string {
  const host = rawHost.trim().toLowerCase().replace(/\.$/, '').replace(/^\[|\]$/g, '');
  if (!host || isIpLikeHost(host)) return host;
  const parts = host.split('.').filter(Boolean);
  if (parts.length <= 2) return host;
  const lastTwo = parts.slice(-2).join('.');
  const lastThree = parts.slice(-3).join('.');
  if (MULTI_PART_SUFFIXES.has(lastThree) && parts.length >= 4) return parts.slice(-4).join('.');
  if (MULTI_PART_SUFFIXES.has(lastTwo)) return lastThree;
  return lastTwo;
}

function cleanToken(raw: string): string {
  const token0 = raw.trim();
  // Never silently strip zero-width/bidi characters inside a link: reject ambiguous tokens.
  if (hasControlOrInvisibleChars(token0)) return '';
  let token = token0;
  // Keep balanced parentheses (e.g. Wikipedia paths), trim sentence/chat punctuation at the end.
  while (token.length > 0) {
    const last = token[token.length - 1];
    if (last === ')') {
      const opens = (token.match(/\(/g) ?? []).length;
      const closes = (token.match(/\)/g) ?? []).length;
      if (closes > opens) { token = token.slice(0, -1); continue; }
      break;
    }
    if (last && /[.,;:!?'"”’»>\]}]/.test(last)) { token = token.slice(0, -1); continue; }
    break;
  }
  return token;
}

function parseCandidate(token: string): URL | null {
  const cleaned = cleanToken(token);
  if (!cleaned || cleaned.length > 8192 || hasControlOrInvisibleChars(cleaned)) return null;
  let candidate = cleaned;
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(candidate)) {
    if (!BARE_KNOWN_HOSTS.test(candidate)) return null;
    candidate = `https://${candidate.replace(/^\/\//, '')}`;
  }
  try {
    const url = new URL(candidate);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
    if (!url.hostname || url.username || url.password || url.host.includes('@')) return null;
    return url;
  } catch {
    return null;
  }
}

/** Extracts http(s) links (or known bare hosts like vt.tiktok.com/…) from shared/chat text. */
export function extractAllHttpUrls(text: string, max = 20): string[] {
  if (!text || max <= 0) return [];
  const tokens = text.split(/[\s<>"'`]+/g);
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of tokens) {
    const trimmed = raw.replace(/^[([{'"“‘«]+/, '');
    const looksLikeUrl = /^https?:\/\//i.test(trimmed) || /^www\./i.test(trimmed) || BARE_KNOWN_HOSTS.test(trimmed);
    if (!looksLikeUrl) continue;
    const url = parseCandidate(trimmed);
    if (!url) continue;
    const value = url.toString();
    if (!seen.has(value)) {
      seen.add(value);
      out.push(value);
      if (out.length >= Math.min(max, 100)) break;
    }
  }
  return out;
}

export function extractFirstHttpUrl(text: string): string | null {
  return extractAllHttpUrls(text, 1)[0] ?? null;
}

export interface MediaDomainInfo {
  group: MediaDomainGroup;
  host: string;
  baseDomain: string;
  /** Stable bucket key: 'tiktok' | 'youtube' | 'instagram' | 'domain:<baseDomain>'. */
  bucketKey: string;
  /** Human label for chips & group headers. */
  label: string;
}

export function classifyMediaDomain(urlOrHost: string): MediaDomainInfo {
  let host = '';
  const directHost = urlOrHost.trim().toLowerCase().replace(/\.$/, '');
  const hasScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(directHost);
  if (!hasScheme && (BARE_HOST_RE.test(directHost) || isIpLikeHost(directHost))) {
    host = directHost;
  } else {
    const parsed = parseCandidate(urlOrHost);
    host = parsed?.hostname.toLowerCase().replace(/\.$/, '') ?? '';
  }
  const baseDomain = registrableDomain(host) || 'unknown';
  for (const group of ['tiktok', 'youtube', 'instagram'] as const) {
    if (GROUP_HOSTS[group].some((root) => hostMatches(host, root))) {
      const label = group === 'tiktok' ? 'TikTok' : group === 'youtube' ? 'YouTube' : 'Instagram';
      return { group, host, baseDomain, bucketKey: group, label };
    }
  }
  return { group: 'other', host, baseDomain, bucketKey: `domain:${baseDomain}`, label: baseDomain };
}

export type DetectedLinkKind = 'video' | 'audio' | 'file' | 'page';

export interface LinkKindInfo {
  kind: DetectedLinkKind;
  /** True when a plain HTTPS download can fetch the resource without a site extractor. */
  direct: boolean;
  /** True for social/watch pages that require the configured extractor engine. */
  extractorRequired: boolean;
  extension: string | null;
  group: MediaDomainGroup;
  baseDomain: string;
}

export function detectLinkKind(rawUrl: string): LinkKindInfo {
  const info = classifyMediaDomain(rawUrl);
  const parsed = parseCandidate(rawUrl);
  const path = parsed?.pathname ?? '';
  const extMatch = /\.([a-z0-9]{2,5})$/i.exec(path);
  const extension = extMatch?.[1]?.toLowerCase() ?? null;
  if (extension && VIDEO_EXT.has(extension)) {
    return { kind: 'video', direct: true, extractorRequired: false, extension, group: info.group, baseDomain: info.baseDomain };
  }
  if (extension && AUDIO_EXT.has(extension)) {
    return { kind: 'audio', direct: true, extractorRequired: false, extension, group: info.group, baseDomain: info.baseDomain };
  }
  if (extension && FILE_EXT.has(extension)) {
    return { kind: 'file', direct: true, extractorRequired: false, extension, group: info.group, baseDomain: info.baseDomain };
  }
  const isGoogleVideoStream = hostMatches(info.host, 'googlevideo.com') && path.includes('videoplayback');
  if (isGoogleVideoStream) {
    return { kind: 'video', direct: true, extractorRequired: false, extension: null, group: info.group, baseDomain: info.baseDomain };
  }
  const socialPage = info.group !== 'other' || EXTRACTOR_PAGE_HOSTS.some((root) => hostMatches(info.host, root));
  return {
    kind: 'page',
    direct: !socialPage,
    extractorRequired: socialPage,
    extension: null,
    group: info.group,
    baseDomain: info.baseDomain,
  };
}

export interface CanonicalMediaUrl {
  normalizedUrl: string;
  /** Tracking-stripped key used to merge duplicate Clipboard Catcher / queue entries. */
  dedupeKey: string;
  info: MediaDomainInfo;
  link: LinkKindInfo;
}

export function canonicalizeMediaUrl(rawUrl: string): CanonicalMediaUrl | null {
  const parsed = parseCandidate(rawUrl);
  if (!parsed) return null;
  parsed.protocol = parsed.protocol.toLowerCase();
  parsed.hostname = parsed.hostname.toLowerCase().replace(/\.$/, '');
  if ((parsed.protocol === 'https:' && parsed.port === '443') || (parsed.protocol === 'http:' && parsed.port === '80')) parsed.port = '';
  const kept: Array<[string, string]> = [];
  for (const [key, value] of parsed.searchParams.entries()) {
    if (!TRACKING_PARAMS.test(key)) kept.push([key, value]);
  }
  parsed.search = '';
  for (const [key, value] of kept) parsed.searchParams.append(key, value);
  const info = classifyMediaDomain(parsed.hostname);
  const dedupeHost = parsed.hostname.replace(/^(?:www|m)\./, '');
  const dedupePath = parsed.pathname.length > 1 ? parsed.pathname.replace(/\/+$/, '') : parsed.pathname;
  const dedupeQuery = [...parsed.searchParams.entries()]
    .sort(([ak, av], [bk, bv]) => ak.localeCompare(bk) || av.localeCompare(bv))
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
    .join('&');
  return {
    normalizedUrl: parsed.toString(),
    dedupeKey: `${dedupeHost}${dedupePath}${dedupeQuery ? `?${dedupeQuery}` : ''}`,
    info,
    link: detectLinkKind(parsed.toString()),
  };
}

export interface DomainBucket<T> {
  key: string;
  group: MediaDomainGroup;
  label: string;
  count: number;
  items: T[];
}

/** Groups link items into TikTok, YouTube, Instagram, then per-base-domain buckets. */
export function groupLinksByDomain<T>(
  items: readonly T[],
  getUrl: (item: T) => string,
): Array<DomainBucket<T>> {
  const buckets = new Map<string, DomainBucket<T>>();
  for (const item of items) {
    const info = classifyMediaDomain(getUrl(item));
    let bucket = buckets.get(info.bucketKey);
    if (!bucket) {
      bucket = { key: info.bucketKey, group: info.group, label: info.label, count: 0, items: [] };
      buckets.set(info.bucketKey, bucket);
    }
    bucket.items.push(item);
    bucket.count++;
  }
  const order: Record<MediaDomainGroup, number> = { tiktok: 0, youtube: 1, instagram: 2, other: 3 };
  return [...buckets.values()].sort((a, b) => {
    if (order[a.group] !== order[b.group]) return order[a.group] - order[b.group];
    return a.label.localeCompare(b.label);
  });
}

export function filterByDomainTab<T>(items: readonly T[], tab: MediaDomainTab, getUrl: (item: T) => string): T[] {
  if (tab === 'all') return [...items];
  return items.filter((item) => classifyMediaDomain(getUrl(item)).group === tab);
}
