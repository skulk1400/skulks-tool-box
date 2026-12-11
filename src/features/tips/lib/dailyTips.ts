/** Daily STB tool tips: deterministic rotation, at most one per local day, quiet hours, one optional reminder. */

export interface DailyTip {
  id: string;
  title: string;
  body: string;
  route: string;
  actionLabel: string;
}

export const DAILY_TIPS: readonly DailyTip[] = [
  { id: 'caught-links', title: 'Catch links as you copy', body: 'Turn on Clipboard Catcher, copy a video link, and STB files it under TikTok, YouTube or its domain.', route: '/catcher', actionLabel: 'Open Catcher' },
  { id: 'mp3-or-mp4', title: 'MP4 or MP3, per link', body: 'In Bulk Downloader, switch any queued link between video (MP4) and audio-only (MP3) before saving.', route: '/downloader', actionLabel: 'Open Downloader' },
  { id: 'offline-swipe', title: 'Your own offline reel', body: 'Offline Videos keeps finished downloads in a vertical swipe player — no comments, no data needed.', route: '/offline-videos', actionLabel: 'Watch offline' },
  { id: 'qr-wifi', title: 'Share Wi-Fi without spelling it', body: 'Code Generator builds an offline Wi-Fi QR (or vCard, EAN-13 and Code 128) you can save as PNG/SVG.', route: '/code-generator', actionLabel: 'Make a code' },
  { id: 'curl-fetch', title: 'cURL → fetch, secrets hidden', body: 'Paste a cURL command into Code Generator; STB converts it to fetch and redacts -u passwords by default.', route: '/code-generator?tab=dev', actionLabel: 'Convert cURL' },
  { id: 'lookalike', title: 'Check the real domain', body: 'Link Scanner spots lookalike hosts and @-tricks offline before you open a suspicious M-Pesa or login link.', route: '/link-scanner', actionLabel: 'Scan a link' },
  { id: 'clip-share', title: 'Share text straight to Clips', body: 'Use Android Share → STB on any text to pin it in Clip Inbox without retyping.', route: '/clips', actionLabel: 'Open Clips' },
  { id: 'focus-survives', title: 'Focus timers survive lock', body: 'Focus Mode anchors to the clock, not a counter, so locking your phone never stretches a session.', route: '/focus', actionLabel: 'Start focus' },
  { id: 'markdown-pdf', title: 'Notes → clean PDF', body: 'Write Markdown in Documents, then export TXT/HTML or use Print → Save as PDF.', route: '/documents', actionLabel: 'Write a note' },
  { id: 'csv-json', title: 'Spreadsheet ↔ JSON in one tap', body: 'Quick Convert turns CSV into JSON (and back) entirely on-device — nothing is uploaded.', route: '/convert', actionLabel: 'Convert data' },
  { id: 'eq-presets', title: 'Tune STB Music to your earphones', body: 'Music → EQ & Crossfade has a 10-band EQ and 0–12 s gapless crossfade for local tracks.', route: '/music?view=dsp', actionLabel: 'Open EQ' },
  { id: 'storage-report', title: 'See what is filling your phone', body: 'This Phone shows real storage volumes, battery health and refresh-rate modes read from Android.', route: '/phone', actionLabel: 'Inspect phone' },
  { id: 'saf-folder', title: 'Pick your own download folder', body: 'Choose any SD-card or Downloads folder with Android’s folder picker in Bulk Downloader settings.', route: '/downloader', actionLabel: 'Set folder' },
  { id: 'update-channel', title: 'STB checks its own updates', body: 'STB verifies new releases against GitHub + SHA-256 every 6 hours and never calls an offline phone “up to date”.', route: '/settings', actionLabel: 'Open Settings' },
  { id: 'uuid-v7', title: 'Sortable IDs offline', body: 'Code Generator creates UUID v4 and time-ordered UUID v7 plus unbiased random tokens for your projects.', route: '/code-generator?tab=dev', actionLabel: 'Generate IDs' },
  { id: 'json-zod', title: 'JSON → TypeScript & Zod', body: 'Paste an API response into Code Generator to get typed interfaces and Zod schemas, optional fields included.', route: '/code-generator?tab=dev', actionLabel: 'Infer types' },
];

export interface DailyTipsSettings {
  enabled: boolean;
  /** 24h local delivery time. */
  hour: number;
  minute: number;
  /** Quiet hours window [quietStartHour, quietEndHour), overnight allowed (e.g. 21 -> 8). */
  quietStartHour: number;
  quietEndHour: number;
}

export const DEFAULT_TIPS_SETTINGS: DailyTipsSettings = {
  enabled: true,
  hour: 10,
  minute: 0,
  quietStartHour: 21,
  quietEndHour: 8,
};

export const REMINDER_DELAY_MS = 2 * 60 * 60 * 1000;

export function localDateKey(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/** Stable daily index (FNV-1a over the local date key) so rotation does not repeat adjacent days. */
export function tipForDateKey(dateKey: string, reminderTipId?: string | null): DailyTip {
  if (reminderTipId) {
    const existing = DAILY_TIPS.find((t) => t.id === reminderTipId);
    if (existing) return existing;
  }
  let hash = 0x811c9dc5;
  for (let i = 0; i < dateKey.length; i++) {
    hash ^= dateKey.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return DAILY_TIPS[(hash >>> 0) % DAILY_TIPS.length] ?? DAILY_TIPS[0]!;
}

export function isInQuietHours(date: Date, settings: DailyTipsSettings): boolean {
  const h = date.getHours();
  const start = settings.quietStartHour;
  const end = settings.quietEndHour;
  if (start === end) return false;
  return start < end ? h >= start && h < end : h >= start || h < end;
}

export interface NextTipDelivery {
  at: Date;
  dateKey: string;
  tip: DailyTip;
  isReminder: boolean;
}

function atLocalTime(base: Date, hour: number, minute: number): Date {
  const d = new Date(base);
  d.setHours(hour, minute, 0, 0);
  return d;
}

function moveOutOfQuietHours(candidate: Date, settings: DailyTipsSettings): Date {
  if (!isInQuietHours(candidate, settings)) return candidate;
  const end = new Date(candidate);
  end.setHours(settings.quietEndHour, 0, 0, 0);
  if (end.getTime() <= candidate.getTime()) end.setDate(end.getDate() + 1);
  return end;
}

/**
 * Computes the single next notification. `lastDeliveredKey` enforces <=1 automatic tip per local day;
 * a user-tapped "Remind me later" may reschedule the SAME tip once (+2h) before quiet hours begin.
 */
export function computeNextTipDelivery(args: {
  now: Date;
  settings: DailyTipsSettings;
  lastDeliveredKey: string | null;
  reminder?: { dateKey: string; tipId: string; atMs: number } | null;
}): NextTipDelivery | null {
  const { now, settings, lastDeliveredKey, reminder } = args;
  if (!settings.enabled) return null;

  if (reminder && reminder.dateKey === localDateKey(now) && reminder.atMs > now.getTime()) {
    const at = new Date(reminder.atMs);
    if (!isInQuietHours(at, settings)) {
      return { at, dateKey: reminder.dateKey, tip: tipForDateKey(reminder.dateKey, reminder.tipId), isReminder: true };
    }
    return null; // never break quiet hours for a reminder; tomorrow brings a fresh tip
  }

  for (let dayOffset = 0; dayOffset <= 2; dayOffset++) {
    const day = new Date(now);
    day.setDate(day.getDate() + dayOffset);
    const key = localDateKey(day);
    if (key === lastDeliveredKey) continue;
    let candidate = atLocalTime(day, settings.hour, settings.minute);
    candidate = moveOutOfQuietHours(candidate, settings);
    if (candidate.getTime() <= now.getTime() + 1000) continue;
    if (isInQuietHours(candidate, settings)) continue;
    // Quiet-hours rollover may land the next morning; key it to the actual delivery day so the
    // <=1-per-local-day guarantee and the tip rotation both follow when it really fires.
    const deliveryKey = localDateKey(candidate);
    if (deliveryKey === lastDeliveredKey) continue;
    return { at: candidate, dateKey: deliveryKey, tip: tipForDateKey(deliveryKey), isReminder: false };
  }
  return null;
}

export function scheduleReminder(now: Date, dateKey: string, tipId: string): { dateKey: string; tipId: string; atMs: number } {
  return { dateKey, tipId, atMs: now.getTime() + REMINDER_DELAY_MS };
}

export function sanitizeTipsSettings(raw: unknown): DailyTipsSettings {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_TIPS_SETTINGS };
  const v = raw as Partial<DailyTipsSettings>;
  const hour = (n: unknown, fallback: number) => (typeof n === 'number' && Number.isInteger(n) && n >= 0 && n <= 23 ? n : fallback);
  return {
    enabled: typeof v.enabled === 'boolean' ? v.enabled : true,
    hour: hour(v.hour, 10),
    minute: typeof v.minute === 'number' && Number.isInteger(v.minute) && v.minute >= 0 && v.minute <= 59 ? v.minute : 0,
    quietStartHour: hour(v.quietStartHour, 21),
    quietEndHour: hour(v.quietEndHour, 8),
  };
}

export interface TipsRuntimeState {
  lastDeliveredKey: string | null;
  reminder: { dateKey: string; tipId: string; atMs: number } | null;
}

export function sanitizeTipsRuntime(raw: unknown): TipsRuntimeState {
  if (!raw || typeof raw !== 'object') return { lastDeliveredKey: null, reminder: null };
  const v = raw as Partial<TipsRuntimeState>;
  const key = typeof v.lastDeliveredKey === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v.lastDeliveredKey) ? v.lastDeliveredKey : null;
  const r = v.reminder;
  const reminder = r && typeof r === 'object'
    && typeof r.dateKey === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(r.dateKey)
    && typeof r.tipId === 'string' && DAILY_TIPS.some((t) => t.id === r.tipId)
    && typeof r.atMs === 'number' && Number.isFinite(r.atMs) && r.atMs > 0
    ? { dateKey: r.dateKey, tipId: r.tipId, atMs: r.atMs }
    : null;
  return { lastDeliveredKey: key, reminder };
}
