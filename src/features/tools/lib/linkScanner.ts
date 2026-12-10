import { hasControlOrInvisibleChars } from './text';
import { domainToUnicode } from './punycode';

export type FindingSeverity = 'high' | 'medium' | 'low' | 'info';
export type LinkVerdict = 'blocked' | 'high' | 'caution' | 'low';

export interface LinkFinding {
  id: string;
  severity: FindingSeverity;
  weight: number;
  title: string;
  detail: string;
}

export interface LinkScanResult {
  input: string;
  kind: 'web' | 'email' | 'phone' | 'other-scheme' | 'invalid';
  verdict: LinkVerdict;
  riskScore: number;
  normalizedUrl: string | null;
  safeExternalUrl: string | null;
  displayUrl: string;
  host: string | null;
  unicodeHost: string | null;
  baseDomain: string | null;
  scheme: string | null;
  port: string | null;
  findings: LinkFinding[];
  signals: {
    https: boolean;
    hasCredentials: boolean;
    isIp: boolean;
    isPrivateOrSpecialIp: boolean;
    isIdn: boolean;
    mixedScript: boolean;
    shortener: string | null;
    brandLookalike: string | null;
    redirectTarget: string | null;
    urlCount: number;
  };
  summary: string;
  checkedOffline: true;
}

const MAX_URL_LENGTH = 8192;

const SHORTENERS = new Set([
  'bit.ly', 'bitly.com', 'tinyurl.com', 't.co', 'goo.gl', 'is.gd', 'cutt.ly', 'cutt.us', 'rb.gy', 'shorturl.at',
  'rebrand.ly', 'ow.ly', 'buff.ly', 'tiny.cc', 's.id', 'v.gd', 'soo.gd', 't.ly', 'short.io', 'bl.ink',
  'qr.codes', 'l.wl.co', 'urlshortner.pro', 'adf.ly', 'bc.vc', 'clk.sh', 'linktr.ee',
]);

const FREE_ABUSED_TLDS = new Set(['tk', 'ml', 'ga', 'cf', 'gq']);
const COMMON_LOW_COST_TLDS = new Set(['top', 'xyz', 'click', 'icu', 'cfd', 'sbs', 'quest', 'rest', 'monster', 'buzz']);
const FILE_LIKE_TLDS = new Set(['zip', 'mov', 'apk', 'exe']);

const REDIRECT_PARAMS = new Set([
  'url', 'u', 'next', 'redirect', 'redirect_uri', 'redirect_url', 'redir', 'target', 'dest', 'destination',
  'continue', 'return', 'returnurl', 'return_url', 'r', 'out', 'go', 'link', 'to', 'forward', 'ref_url',
]);

const AUTH_PATH_WORDS = /(?:^|[/_-])(login|log-in|signin|sign-in|verify|verification|password|passwd|reset|wallet|checkout|payment|billing|otp|mfa|2fa|unlock|suspended)(?:[/_?&=.-]|$)/i;

interface BrandRule {
  name: string;
  official: string[];
  lookalikes: RegExp;
}

const BRANDS: BrandRule[] = [
  { name: 'M-Pesa / Safaricom', official: ['safaricom.co.ke', 'mpesa.co.ke', 'vodafone.com', 'vodacom.co.tz', 'm-pesa.africa'], lookalikes: /(?:m-?pesa|rn-?pesa|mp3sa|mpesaa|safaricom|safaric0m|safaricorm)/i },
  { name: 'PayPal', official: ['paypal.com', 'paypal.me', 'paypal-objects.com'], lookalikes: /(?:paypa[l1i]|paypai|pay-pal|paypaI)/ },
  { name: 'Microsoft', official: ['microsoft.com', 'live.com', 'office.com', 'office365.com', 'outlook.com', 'microsoftonline.com', 'windows.net', 'bing.com', 'aka.ms', 'msn.com'], lookalikes: /(?:microsoft|rnicrosoft|micros0ft|outlook-login|office365|0ffice365)/i },
  { name: 'Google', official: ['google.com', 'gmail.com', 'youtube.com', 'gstatic.com', 'googleapis.com', 'googleusercontent.com', 'withgoogle.com'], lookalikes: /(?:g00gle|goog1e|gmail-login|google-verify|google-secure)/i },
  { name: 'Apple', official: ['apple.com', 'icloud.com', 'appleid.apple.com', 'mzstatic.com', 'itunes.apple.com'], lookalikes: /(?:app1e|appleid|icloud-verify|apple-secure|lcloud)/i },
  { name: 'KCB', official: ['kcbgroup.com', 'kcb.co.ke'], lookalikes: /(?:kcb-bank|kcbgroup|kcb-ke|kcbverify)/i },
  { name: 'Equity Bank', official: ['equitygroupholdings.com', 'equitybank.co.ke', 'jengapayment.io'], lookalikes: /(?:equitybank|equity-bank|equitygroup|eqty)/i },
  { name: 'Absa', official: ['absa.africa', 'absa.co.ke', 'absabank.co.ke', 'absa.co.za'], lookalikes: /(?:absa-bank|absa-secure|absakenya)/i },
  { name: 'KRA', official: ['kra.go.ke', 'itax.kra.go.ke'], lookalikes: /(?:itax-kra|kra-itax|kra-portal|kra-refund)/i },
  { name: 'eCitizen', official: ['ecitizen.go.ke'], lookalikes: /(?:ecitizen|e-citizen|ecitzen)/i },
  { name: 'Amazon', official: ['amazon.com', 'amazon.co.uk', 'amazon.de', 'amazon.co.jp', 'amazon.in', 'aws.amazon.com', 'amzn.to'], lookalikes: /(?:amaz0n|arnazon|amazon-secure|amazon-billing)/i },
  { name: 'Netflix', official: ['netflix.com'], lookalikes: /(?:netfl1x|netfIix|netflix-billing|netflix-update)/i },
  { name: 'Meta / Facebook / Instagram', official: ['facebook.com', 'fb.com', 'fb.me', 'instagram.com', 'messenger.com', 'whatsapp.com', 'wa.me', 'meta.com'], lookalikes: /(?:faceb00k|facebo0k|instagrarn|whats-app|whatsapp-verify|fb-security)/i },
  { name: 'Binance', official: ['binance.com', 'binance.us', 'binance.me'], lookalikes: /(?:blnance|binance-verify|binance-support)/i },
  { name: 'DHL', official: ['dhl.com', 'dhl.co.ke', 'dhl.de'], lookalikes: /(?:dhl-express|dhl-parcel|dhl-delivery|dhI)/i },
];

const MULTI_PART_SUFFIXES = new Set([
  'co.ke', 'or.ke', 'ac.ke', 'go.ke', 'ne.ke', 'me.ke', 'sc.ke',
  'co.uk', 'org.uk', 'ac.uk', 'gov.uk', 'me.uk',
  'com.au', 'net.au', 'org.au', 'edu.au', 'gov.au',
  'co.za', 'org.za', 'ac.za', 'gov.za',
  'co.tz', 'or.tz', 'go.tz', 'co.ug', 'go.ug', 'or.ug', 'co.rw', 'ng', 'com.ng', 'org.ng', 'gov.ng',
  'com.gh', 'org.gh', 'gov.gh', 'com.br', 'com.mx', 'com.ar', 'co.in', 'org.in', 'gov.in', 'ac.in',
  'com.sg', 'com.my', 'co.nz', 'org.nz', 'co.jp', 'ne.jp', 'or.jp', 'co.kr', 'com.tr', 'com.cn', 'com.hk',
]);

/** Best-effort base-domain estimate (uses common multi-part suffixes; not a full PSL). */
export function estimateBaseDomain(asciiHost: string): string {
  const host = asciiHost.toLowerCase().replace(/\.$/, '');
  if (!host || isIpHost(host)) return host;
  const labels = host.split('.');
  if (labels.length <= 2) return host;
  const lastTwo = labels.slice(-2).join('.');
  const lastThree = labels.slice(-3).join('.');
  if (MULTI_PART_SUFFIXES.has(lastTwo)) return lastThree;
  if (labels[labels.length - 2].length <= 2 && labels[labels.length - 1].length === 2 && ['co', 'or', 'ac', 'go', 'com', 'net', 'org', 'edu', 'gov'].includes(labels[labels.length - 2])) {
    return lastThree;
  }
  return lastTwo;
}

function isIpv4(host: string): boolean {
  return /^\d{1,3}(?:\.\d{1,3}){3}$/.test(host);
}

function isIpv6(host: string): boolean {
  return host.includes(':');
}

export function isIpHost(host: string): boolean {
  return isIpv4(host) || isIpv6(host);
}

export function classifyIp(host: string): { privateOrSpecial: boolean; label: string | null } {
  const clean = host.replace(/^\[|\]$/g, '').toLowerCase();
  if (clean === 'localhost' || clean.endsWith('.localhost')) return { privateOrSpecial: true, label: 'Loopback hostname' };
  if (isIpv6(clean)) {
    if (clean === '::1') return { privateOrSpecial: true, label: 'IPv6 loopback (::1)' };
    if (clean === '::' ) return { privateOrSpecial: true, label: 'Unspecified IPv6 (::)' };
    if (/^f[cd]/i.test(clean)) return { privateOrSpecial: true, label: 'IPv6 unique-local (fc00::/7)' };
    if (/^fe[89ab]/i.test(clean)) return { privateOrSpecial: true, label: 'IPv6 link-local (fe80::/10)' };
    if (/^ff/i.test(clean)) return { privateOrSpecial: true, label: 'IPv6 multicast' };
    const v4Mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/.exec(clean);
    if (v4Mapped) return classifyIp(v4Mapped[1]);
    return { privateOrSpecial: false, label: null };
  }
  if (!isIpv4(clean)) return { privateOrSpecial: false, label: null };
  const parts = clean.split('.').map((p) => Number(p));
  if (parts.some((n) => n > 255)) return { privateOrSpecial: false, label: null };
  const [a, b] = parts;
  if (a === 0) return { privateOrSpecial: true, label: 'Unspecified / current-network IPv4 (0.0.0.0/8)' };
  if (a === 10) return { privateOrSpecial: true, label: 'Private LAN IPv4 (10.0.0.0/8)' };
  if (a === 127) return { privateOrSpecial: true, label: 'Loopback IPv4 (127.0.0.0/8)' };
  if (a === 169 && b === 254) return { privateOrSpecial: true, label: 'Link-local / cloud-metadata range (169.254.0.0/16)' };
  if (a === 172 && b >= 16 && b <= 31) return { privateOrSpecial: true, label: 'Private LAN IPv4 (172.16.0.0/12)' };
  if (a === 192 && b === 168) return { privateOrSpecial: true, label: 'Private LAN IPv4 (192.168.0.0/16)' };
  if (a === 100 && b >= 64 && b <= 127) return { privateOrSpecial: true, label: 'Carrier-grade NAT (100.64.0.0/10)' };
  if (
    (a === 192 && b === 0 && parts[2] === 2)
    || (a === 198 && (b === 18 || b === 19 || (b === 51 && parts[2] === 100)))
    || (a === 203 && b === 0 && parts[2] === 113)
  ) {
    return { privateOrSpecial: true, label: 'Documentation / benchmark IPv4 range' };
  }
  if (a >= 224) return { privateOrSpecial: true, label: 'Multicast / reserved IPv4' };
  return { privateOrSpecial: false, label: null };
}

type Script = 'latin' | 'cyrillic' | 'greek' | 'other';

function charScript(code: number): Script {
  if ((code >= 0x41 && code <= 0x7a) || (code >= 0xc0 && code <= 0x24f) || (code >= 0x1e00 && code <= 0x1eff)) return 'latin';
  if ((code >= 0x400 && code <= 0x52f) || (code >= 0x2de0 && code <= 0x2dff) || (code >= 0xa640 && code <= 0xa69f)) return 'cyrillic';
  if ((code >= 0x370 && code <= 0x3ff) || (code >= 0x1f00 && code <= 0x1fff)) return 'greek';
  return 'other';
}

const CYRILLIC_LOOKALIKE = /[\u0430\u0441\u0435\u0456\u0458\u043e\u0440\u0455\u0445\u0443\u04cf\u0491]/;

export function analyzeScripts(unicodeHost: string): { isIdn: boolean; mixedScript: boolean; cyrillicLookalike: boolean } {
  const scripts = new Set<Script>();
  let cyrillicLookalike = false;
  for (const ch of unicodeHost.replace(/\./g, '')) {
    const code = ch.codePointAt(0)!;
    const script = charScript(code);
    if (script !== 'other') scripts.add(script);
    if (script === 'cyrillic' && CYRILLIC_LOOKALIKE.test(ch)) cyrillicLookalike = true;
  }
  const hasNonAscii = [...unicodeHost].some((ch) => (ch.codePointAt(0) ?? 0) > 0x7f);
  const mixed = (scripts.has('latin') && (scripts.has('cyrillic') || scripts.has('greek')))
    || (scripts.has('cyrillic') && scripts.has('greek'));
  return { isIdn: hasNonAscii || unicodeHost.toLowerCase().includes('xn--'), mixedScript: mixed, cyrillicLookalike };
}

function matchBrand(host: string, unicodeHost: string, baseDomain: string): { brand: string; official: boolean } | null {
  const mapLookalike = (value: string) => value
    .toLowerCase()
    .replace(/[\u0430]/g, 'a').replace(/[\u0435]/g, 'e').replace(/[\u043e]/g, 'o')
    .replace(/[\u0440]/g, 'p').replace(/[\u0441]/g, 'c').replace(/[\u0445]/g, 'x')
    .replace(/[\u0456]/g, 'i').replace(/[\u0455]/g, 's').replace(/[\u0443]/g, 'y');
  for (const brand of BRANDS) {
    const isOfficial = brand.official.some((official) => baseDomain === estimateBaseDomain(official) && (host === official || host.endsWith(`.${official}`) || baseDomain === official));
    if (isOfficial) continue;
    const asciiBase = estimateBaseDomain(host);
    const label = asciiBase.split('.')[0] ?? '';
    const unicodeBase = estimateBaseDomain(mapLookalike(unicodeHost));
    const unicodeLabel = unicodeBase.split('.')[0] ?? '';
    const labelLooks = brand.lookalikes.test(label) || brand.lookalikes.test(unicodeLabel) || brand.lookalikes.test(host) || brand.lookalikes.test(mapLookalike(unicodeHost));
    if (labelLooks) return { brand: brand.name, official: false };
  }
  return null;
}

function decodeRepeatedly(value: string, rounds = 2): string {
  let current = value;
  for (let i = 0; i < rounds; i++) {
    try {
      const next = decodeURIComponent(current);
      if (next === current) break;
      current = next;
    } catch {
      break;
    }
  }
  return current;
}

function findRedirectTarget(url: URL): { target: string; encodedTwice: boolean; parameter: string } | null {
  for (const [key, value] of url.searchParams.entries()) {
    if (!REDIRECT_PARAMS.has(key.toLowerCase())) continue;
    const once = value;
    const twice = decodeRepeatedly(value, 2);
    const candidate = twice.startsWith('http:') || twice.startsWith('https:') || twice.startsWith('//') ? twice : once;
    if (/^(?:https?:\/\/|\/\/)/i.test(candidate.trim())) {
      return { target: candidate.trim(), encodedTwice: twice !== once, parameter: key };
    }
  }
  // Also inspect raw query when %25 broke URLSearchParams interpretation.
  const raw = /[?&]([a-z_]+)=(https?(?:%3a|:)[^&#]+)/i.exec(url.search);
  if (raw && REDIRECT_PARAMS.has(raw[1].toLowerCase())) {
    const twice = decodeRepeatedly(raw[2], 2);
    if (/^https?:\/\//i.test(twice)) return { target: twice, encodedTwice: twice !== raw[2], parameter: raw[1] };
  }
  return null;
}

export function normalizeCandidate(raw: string): string {
  const trimmed = raw.trim();
  if (/^[a-z][a-z0-9+.-]*:/i.test(trimmed)) {
    // Backslash-before-@ or missing // like https:example.com still parses via URL, keep as-is so URL normalizes it and we flag the raw form.
    return trimmed;
  }
  if (/^\/\//.test(trimmed)) return `https:${trimmed}`;
  return `https://${trimmed}`;
}

/** Pure, offline structural & lookalike analysis. Never fetches DNS, HTTP, or reputation APIs. */
export function scanLink(rawInput: string): LinkScanResult {
  const input = rawInput.trim();
  const findings: LinkFinding[] = [];
  const add = (finding: LinkFinding) => {
    if (!findings.some((f) => f.id === finding.id)) findings.push(finding);
  };

  const signals: LinkScanResult['signals'] = {
    https: false,
    hasCredentials: false,
    isIp: false,
    isPrivateOrSpecialIp: false,
    isIdn: false,
    mixedScript: false,
    shortener: null,
    brandLookalike: null,
    redirectTarget: null,
    urlCount: input ? 1 : 0,
  };

  const finish = (
    kind: LinkScanResult['kind'],
    normalizedUrl: string | null,
    safeExternalUrl: string | null,
    displayUrl: string,
    host: string | null,
    unicodeHost: string | null,
    baseDomain: string | null,
    scheme: string | null,
    port: string | null,
    forceBlocked = false,
  ): LinkScanResult => {
    const score = Math.min(100, findings.reduce((sum, f) => sum + f.weight, 0));
    const blocked = forceBlocked || findings.some((f) => f.severity === 'high' && (f.id === 'dangerous-scheme' || f.id === 'control-chars' || f.id === 'bidi-chars'));
    const verdict: LinkVerdict = blocked ? 'blocked' : score >= 55 ? 'high' : score >= 22 ? 'caution' : 'low';
    const order: Record<FindingSeverity, number> = { high: 0, medium: 1, low: 2, info: 3 };
    const sorted = [...findings].sort((a, b) => order[a.severity] - order[b.severity] || b.weight - a.weight);
    if (!sorted.some((f) => f.severity !== 'info') && kind === 'web') {
      sorted.push({
        id: 'local-only',
        severity: 'info',
        weight: 0,
        title: 'No local red flags — not a safety guarantee',
        detail: 'STB checked structure, spelling and encoding offline. A clean-looking domain can still host phishing or malware; verify the sender and exact domain before entering credentials.',
      });
    }
    const summary = verdict === 'blocked'
      ? 'Do not open in this form.'
      : verdict === 'high'
        ? 'Multiple strong red flags — verify out of band.'
        : verdict === 'caution'
          ? 'Worth a closer look before opening or signing in.'
          : kind === 'web'
            ? 'Clean structure locally; live content was not fetched.'
            : 'Checked locally without contacting any server.';
    return {
      input: rawInput,
      kind,
      verdict,
      riskScore: blocked ? Math.max(80, score) : score,
      normalizedUrl,
      safeExternalUrl: blocked ? null : safeExternalUrl,
      displayUrl,
      host,
      unicodeHost,
      baseDomain,
      scheme,
      port,
      findings: sorted,
      signals,
      summary,
      checkedOffline: true,
    };
  };

  if (!input) {
    add({ id: 'empty', severity: 'high', weight: 0, title: 'Paste a link to inspect', detail: 'Nothing was entered.' });
    return finish('invalid', null, null, '', null, null, null, null, null);
  }

  if (input.length > MAX_URL_LENGTH) {
    add({ id: 'too-long', severity: 'high', weight: 35, title: `Extremely long input (${input.length} characters)`, detail: `STB inspects up to ${MAX_URL_LENGTH.toLocaleString()} characters per link. Very long links are often used to bury the real host.` });
  }

  if ([...input].some((ch) => { const c = ch.charCodeAt(0); return c < 0x20 || c === 0x7f; })) {
    add({ id: 'control-chars', severity: 'high', weight: 60, title: 'Hidden control characters', detail: 'Control bytes can make logs, chats and address bars disagree about where this link goes.' });
  }
  if (/[\u200b-\u200f\u2060\ufeff]/.test(input)) {
    add({ id: 'zero-width', severity: 'high', weight: 35, title: 'Invisible zero-width characters', detail: 'Zero-width spaces or joiners were pasted inside the text — a common copy-paste obfuscation trick.' });
  }
  if (/[\u202a-\u202e\u2066-\u2069]/.test(input)) {
    add({ id: 'bidi-chars', severity: 'high', weight: 60, title: 'Right-to-left override / bidi controls', detail: 'Bidirectional formatting characters can visually reorder file extensions or domain labels.' });
  }

  const candidate = normalizeCandidate(input);
  let url: URL;
  try {
    url = new URL(candidate);
  } catch {
    add({ id: 'unparseable', severity: 'high', weight: 40, title: 'Not a parseable URL', detail: 'Include a valid host such as https://example.com/path. Spaces inside the host are not valid.' });
    return finish('invalid', null, null, input, null, null, null, null, null);
  }

  const scheme = url.protocol.replace(/:$/, '').toLowerCase();
  const isWeb = scheme === 'http' || scheme === 'https';
  signals.https = scheme === 'https';

  if (scheme === 'javascript' || scheme === 'data' || scheme === 'vbscript' || scheme === 'blob' || scheme === 'file' || scheme === 'intent' || scheme === 'content') {
    add({
      id: 'dangerous-scheme',
      severity: 'high',
      weight: 80,
      title: `Non-web ${scheme}: scheme`,
      detail: scheme === 'file' || scheme === 'content'
        ? 'Points at a local/device resource rather than a normal web page.'
        : 'Can execute code, embed active HTML, or hand off to an app intent rather than opening a plain web page.',
    });
    return finish(scheme === 'blob' || scheme === 'file' || scheme === 'content' ? 'other-scheme' : 'invalid', url.href, null, url.href, url.hostname || null, null, null, scheme, null, true);
  }

  if (scheme === 'mailto') return finish('email', url.href, null, url.href, null, null, null, scheme, null);
  if (scheme === 'tel' || scheme === 'sms' || scheme === 'ussd') return finish('phone', url.href, null, url.href, null, null, null, scheme, null);
  if (!isWeb) {
    add({ id: 'non-http', severity: 'medium', weight: 20, title: `${scheme}: link hands off to another app or protocol`, detail: 'Only http:// and https:// links get STB’s full web-host checks.' });
    return finish('other-scheme', url.href, null, url.href, url.hostname || null, url.hostname || null, null, scheme, url.port || null);
  }

  const rawHostPart = /^(?:https?:)?\/\/([^/?#\\]*)/i.exec(candidate)?.[1] ?? '';
  if (candidate.slice(0, 16).includes('\\') || /^https?:\\|^https?:\/[^/]/i.test(candidate) || /\\/.test(rawHostPart) || /\\.*@/.test(candidate.slice(0, candidate.indexOf('/', 9) > 0 ? candidate.indexOf('/', 9) : candidate.length))) {
    add({ id: 'backslash', severity: 'high', weight: 45, title: 'Backslash in URL authority', detail: 'Browsers treat backslashes like slashes in web URLs while many text filters do not — useful for hiding the real host.' });
  }

  const host = url.hostname.replace(/^\[|\]$/g, '').toLowerCase().replace(/\.$/, '');
  const trailingDot = /\.$/.test(url.hostname);
  if (trailingDot) {
    add({ id: 'trailing-dot', severity: 'low', weight: 8, title: 'Trailing dot on hostname', detail: 'A fully-qualified domain dot resolves to the same DNS name, but can bypass naive domain blocklists.' });
  }

  const unicodeHost = domainToUnicode(host) || host;
  const baseDomain = estimateBaseDomain(host);
  const hasUserInfo = Boolean(url.username || url.password) || rawHostPart.includes('@');
  signals.hasCredentials = hasUserInfo;
  if (hasUserInfo) {
    add({
      id: 'userinfo',
      severity: 'high',
      weight: 55,
      title: '“@” authority trick / embedded userinfo',
      detail: `Everything before “@” (${truncate(rawHostPart.split('@').slice(0, -1).join('@') || url.username, 48)}) is treated as a username, not the site. The actual host is ${unicodeHost}.`,
    });
  }

  if (scheme === 'http') {
    const authLike = AUTH_PATH_WORDS.test(url.pathname + url.search);
    add({
      id: 'plain-http',
      severity: authLike ? 'medium' : 'low',
      weight: authLike ? 18 : 8,
      title: authLike ? 'Unencrypted HTTP on a sign-in / payment-like path' : 'Unencrypted HTTP (no TLS)',
      detail: authLike ? 'Anything typed here can be read or modified on the network path.' : 'Traffic is not encrypted; anyone on the network path could alter the page.',
    });
  }
  if (signals.https && AUTH_PATH_WORDS.test(url.pathname) && !hasUserInfo) {
    add({ id: 'auth-path', severity: 'info', weight: 0, title: 'Sign-in / verification style path', detail: 'Legitimate sites use these too — double-check that the base domain is exact before entering a password or OTP.' });
  }

  if (!url.port && /:(?:\d+)?$/.test(rawHostPart.replace(/^\[[^\]]*\]/, '')) && /:\d+$/.test(rawHostPart)) {
    // Default port (:443 on https, :80 on http) was normalized away by URL.
    add({ id: 'default-port', severity: 'info', weight: 0, title: 'Explicit default port', detail: 'The port matches the scheme default and was normalized.' });
  } else if (url.port) {
    const unusual = !['80', '443', '8080', '8443', '3000'].includes(url.port);
    add({ id: 'port', severity: unusual ? 'low' : 'info', weight: unusual ? 8 : 0, title: `Explicit port :${url.port}`, detail: unusual ? 'Non-standard ports are common for admin panels, dev servers and direct IP services.' : 'Common alternate web port; expected on dev or appliance pages.' });
  }

  const ip = isIpHost(host);
  signals.isIp = ip;
  if (ip) {
    const rawLooksNumericShorthand = /^(?:https?:)?\/\/(?:0x[0-9a-f]+|\d+)(?:[/?#]|$)/i.test(candidate) && !rawHostPart.includes('.');
    const ipInfo = classifyIp(host);
    signals.isPrivateOrSpecialIp = ipInfo.privateOrSpecial;
    add({
      id: 'raw-ip',
      severity: ipInfo.privateOrSpecial ? 'medium' : 'low',
      weight: (ipInfo.privateOrSpecial ? 18 : 10) + (rawLooksNumericShorthand ? 20 : 0),
      title: rawLooksNumericShorthand ? `Numeric-shorthand host normalizes to ${host}` : ipInfo.privateOrSpecial ? ipInfo.label! : `Raw ${isIpv6(host) ? 'IPv6' : 'IPv4'} address instead of a domain`,
      detail: rawLooksNumericShorthand
        ? `Decimal/hex single-number IPs are valid in browsers and often used to disguise an address.${ipInfo.label ? ` Resolves to ${ipInfo.label}.` : ''}`
        : ipInfo.privateOrSpecial
          ? `${ipInfo.label}: points at this device, your LAN, or a reserved range rather than a normal public website. Only open if you intentionally run or trust that local service.`
          : 'Cannot show a normal organization domain; verify why a raw IP was shared.',
    });
    if (ipInfo.privateOrSpecial && scheme === 'http') {
      add({ id: 'local-http', severity: 'info', weight: 0, title: 'Local/private target', detail: 'A link sent from outside your network to a private IP cannot reach their server — it would probe your own device or router.' });
    }
  } else {
    const scriptInfo = analyzeScripts(unicodeHost);
    signals.isIdn = scriptInfo.isIdn;
    signals.mixedScript = scriptInfo.mixedScript;
    if (scriptInfo.isIdn) {
      add({
        id: 'idn',
        severity: scriptInfo.mixedScript || scriptInfo.cyrillicLookalike ? 'high' : 'info',
        weight: scriptInfo.mixedScript ? 40 : scriptInfo.cyrillicLookalike ? 30 : 0,
        title: scriptInfo.mixedScript
          ? 'Mixed-script internationalized domain'
          : scriptInfo.cyrillicLookalike
            ? 'IDN contains Cyrillic letters shaped like Latin'
            : 'Internationalized domain name (IDN)',
        detail: `Unicode: ${unicodeHost} · ASCII: ${host}. ${scriptInfo.mixedScript || scriptInfo.cyrillicLookalike ? 'Lookalike letters can spell a familiar brand while resolving to a different domain.' : 'Valid for native-language domains; compare the exact Unicode spelling if unexpected.'}`,
      });
    }

    const shortener = SHORTENERS.has(baseDomain) || SHORTENERS.has(host) ? host : null;
    signals.shortener = shortener;
    if (shortener) {
      add({ id: 'shortener', severity: 'medium', weight: 24, title: `Link shortener / redirect hub (${shortener})`, detail: 'The final destination is hidden until the shortener redirects. STB did not follow it offline.' });
    }

    const brand = matchBrand(host, unicodeHost, baseDomain);
    if (brand) {
      signals.brandLookalike = brand.brand;
      add({
        id: 'brand-lookalike',
        severity: 'high',
        weight: 40,
        title: `${brand.brand} name appears on an unofficial domain`,
        detail: `Base domain is ${baseDomain}. Brand names placed in subdomains, hyphenated labels, or typo spellings do not belong to the brand unless the base domain is official.`,
      });
    }

    const labels = host.split('.');
    if (labels.length >= 5) {
      add({ id: 'deep-subdomains', severity: 'low', weight: 10, title: `${labels.length} domain labels`, detail: 'Long chains like login.brand.secure.example.top push the real base domain out of view on small screens.' });
    }
    // Score human-readable Unicode labels, never the mechanical `xn--` ASCII container.
    const baseLabel = (scriptInfo.isIdn ? estimateBaseDomain(unicodeHost) : baseDomain).split('.')[0] ?? '';
    const hyphenCount = (baseLabel.match(/-/g) ?? []).length;
    if (hyphenCount >= 3 || (hyphenCount >= 2 && AUTH_PATH_WORDS.test(baseLabel.replace(/-/g, '/')))) {
      add({ id: 'hyphen-host', severity: 'low', weight: 10, title: 'Hyphen-stuffed domain label', detail: `“${baseLabel}” strings together multiple action/brand words — common in throwaway phishing kits.` });
    }
    if (!scriptInfo.isIdn && /\d/.test(baseLabel) && /[a-z]/i.test(baseLabel) && /(?:[a-z]\d|\d[a-z])/i.test(baseLabel)) {
      add({ id: 'alnum-mix', severity: 'low', weight: 6, title: 'Mixed letters and digits in domain label', detail: `“${baseLabel}” may be legitimate (e.g. web3) or a leetspeak substitution — read character by character.` });
    }

    const tld = labels[labels.length - 1];
    if (FILE_LIKE_TLDS.has(tld)) {
      add({ id: 'file-tld', severity: 'medium', weight: 22, title: `.${tld} is a real top-level domain, not a file extension`, detail: `A message about “photos.${tld === 'mov' ? 'mov' : 'zip'}” can be a clickable .${tld} website rather than an archive or video.` });
    } else if (FREE_ABUSED_TLDS.has(tld)) {
      add({ id: 'free-tld', severity: 'low', weight: 10, title: `Historically free .${tld} TLD`, detail: 'Not inherently malicious, but free registrations have high historical abuse rates — treat unexpected messages carefully.' });
    } else if (COMMON_LOW_COST_TLDS.has(tld)) {
      add({ id: 'lowcost-tld', severity: 'low', weight: 5, title: `Low-cost .${tld} TLD (weak signal only)`, detail: 'Many legitimate projects use these TLDs; treat this only as a minor context signal alongside everything else.' });
    }
  }

  if (host.length > 60) {
    add({ id: 'long-host', severity: 'low', weight: 10, title: `Long hostname (${host.length} chars)`, detail: 'Long hostnames can hide the base domain off-screen.' });
  }
  if (input.length > 250) {
    add({ id: 'long-url', severity: 'low', weight: 6, title: `Long URL (${input.length} chars)`, detail: 'May just be analytics parameters, or padding to push suspicious parts out of view.' });
  }

  const redirect = findRedirectTarget(url);
  if (redirect) {
    signals.redirectTarget = redirect.target;
    add({
      id: 'open-redirect',
      severity: 'low',
      weight: redirect.encodedTwice ? 18 : 12,
      title: `Redirects via “${redirect.parameter}=”${redirect.encodedTwice ? ' (double-encoded)' : ''}`,
      detail: `Embeds another destination: ${truncate(redirect.target, 90)}. If the first site allows open redirects, its reputation does not protect the final page.`,
    });
  }
  if (/%25[0-9a-f]{2}/i.test(url.pathname + url.search) && !redirect) {
    add({ id: 'double-encoding', severity: 'low', weight: 8, title: 'Double percent-encoding', detail: 'Sequencing like %252e%252e decodes twice across some proxies/servers; inspect decoded paths carefully.' });
  }

  // Opening externally: drop userinfo so nobody accidentally sends credentials or triggers @-confusion.
  const clean = new URL(url.href);
  const safeExternalUrl = !hasUserInfo && !hasControlOrInvisibleChars(input)
    ? clean.href
    : null;
  clean.username = '';
  clean.password = '';

  return finish(
    'web',
    clean.href,
    safeExternalUrl,
    clean.href,
    host,
    unicodeHost,
    baseDomain,
    scheme,
    url.port || null,
  );
}

function truncate(value: string, max: number): string {
  return value.length > max ? `${value.slice(0, max - 1)}…` : value;
}

/** Pulls unique http(s) URLs and bare domain candidates out of pasted message text (up to `limit`). */
export function extractLinkCandidates(text: string, limit = 10): string[] {
  const found: string[] = [];
  const seen = new Set<string>();
  const push = (raw: string) => {
    const cleaned = raw.replace(/[)\]},.;:!?"']+$/g, '');
    const key = cleaned.toLowerCase();
    if (!cleaned || seen.has(key) || found.length >= limit) return;
    seen.add(key);
    found.push(cleaned);
  };
  const urlPattern = /\b(?:https?|ftp|javascript|data|intent|file):[^\s<>"'`]+/gi;
  for (const match of text.matchAll(urlPattern)) push(match[0]);
  if (found.length < limit) {
    const bare = /(?:^|[\s(])(?:[a-z0-9\u00a1-\uffff-]+\.)+(?:com|net|org|io|ke|co\.ke|go\.ke|or\.ke|app|dev|me|info|biz|top|xyz|zip|mov|click|link|ly|to|cc|ru|cn|de|uk|co\.uk)(?::\d{2,5})?(?:\/[^\s<>"'`]*)?/gi;
    for (const match of text.matchAll(bare)) {
      const raw = match[0].trim().replace(/^[([]/, '');
      if (found.some((existing) => existing.includes(raw))) continue;
      push(raw);
    }
  }
  return found;
}
