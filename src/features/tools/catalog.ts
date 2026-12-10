import {
  ArrowLeftRight,
  FileText,
  Music2,
  ShieldCheck,
  Smartphone,
  Timer,
  Clipboard,
  type LucideIcon,
} from 'lucide-react';
import type { ToolCategory } from './lib/usage';
import { mostOpenedIds, rankIds } from './lib/usage';

export type ToolId = 'documents' | 'convert' | 'link-scanner' | 'focus' | 'clips' | 'music' | 'phone';

export interface ToolDefinition {
  id: ToolId;
  name: string;
  shortName: string;
  route: string;
  category: ToolCategory;
  slot: string;
  summary: string;
  icon: LucideIcon;
  keywords: string[];
  privacy: string;
  worksOffline: boolean;
}

export const CATEGORY_LABELS: Record<ToolCategory | 'all', string> = {
  all: 'All',
  everyday: 'Everyday',
  files: 'Files & Text',
  safety: 'Safety',
  media: 'Media',
  device: 'Device',
};

export const TOOL_CATALOG: readonly ToolDefinition[] = [
  {
    id: 'documents',
    name: 'Documents',
    shortName: 'Docs',
    route: '/documents',
    category: 'files',
    slot: '03 · DOCUMENTS',
    summary: 'Notes & Markdown → TXT, HTML or Print / PDF',
    icon: FileText,
    keywords: ['notes', 'markdown', 'writer', 'pdf', 'print', 'html', 'text', 'memo', 'checklist'],
    privacy: 'Drafts stay on this device. Export or print only when you tap.',
    worksOffline: true,
  },
  {
    id: 'convert',
    name: 'Quick Convert',
    shortName: 'Convert',
    route: '/convert',
    category: 'files',
    slot: '04 · CONVERT',
    summary: 'JSON ↔ CSV, Base64, timestamps & image resize',
    icon: ArrowLeftRight,
    keywords: ['json', 'csv', 'base64', 'url encode', 'hex', 'hash', 'sha256', 'timestamp', 'unix', 'image', 'resize', 'webp', 'png', 'jpeg', 'bytes', 'mib', 'base converter', 'case'],
    privacy: 'Text and images are processed in memory on this device — never uploaded.',
    worksOffline: true,
  },
  {
    id: 'link-scanner',
    name: 'Link Scanner',
    shortName: 'Scan Link',
    route: '/link-scanner',
    category: 'safety',
    slot: '05 · LINK SCANNER',
    summary: 'Spot lookalike domains, @-tricks & hidden redirects',
    icon: ShieldCheck,
    keywords: ['phishing', 'url', 'link', 'punycode', 'idn', 'shortener', 'scam', 'safety', 'mpesa', 'redirect', 'ip'],
    privacy: 'Local heuristics only: STB does not fetch the link or send it to a reputation service.',
    worksOffline: true,
  },
  {
    id: 'focus',
    name: 'Focus Mode',
    shortName: 'Focus',
    route: '/focus',
    category: 'everyday',
    slot: '06 · FOCUS',
    summary: 'Task list + focus / break timer that survives lock',
    icon: Timer,
    keywords: ['pomodoro', 'timer', 'tasks', 'todo', 'study', 'work', 'dnd', 'do not disturb', 'break', 'productivity'],
    privacy: 'Tasks and timer state stay local. Android Do Not Disturb opens as a system panel.',
    worksOffline: true,
  },
  {
    id: 'clips',
    name: 'Clip Inbox',
    shortName: 'Clips',
    route: '/clips',
    category: 'everyday',
    slot: '07 · CLIP INBOX',
    summary: 'Pin, search & re-copy snippets you save on purpose',
    icon: Clipboard,
    keywords: ['clipboard', 'snippets', 'paste', 'pin', 'history', 'share', 'copy', 'inbox', 'text builder'],
    privacy: 'Saves only when you tap or share to STB — no background clipboard snooping.',
    worksOffline: true,
  },
  {
    id: 'music',
    name: 'Music',
    shortName: 'Music',
    route: '/music',
    category: 'media',
    slot: '01 · STB MUSIC',
    summary: 'Local player with 10-band EQ & gapless crossfade',
    icon: Music2,
    keywords: ['player', 'audio', 'equalizer', 'eq', 'crossfade', 'playlists', 'songs', 'media3', 'local music'],
    privacy: 'Plays audio files on this device only; no Spotify/DRM catalog access.',
    worksOffline: true,
  },
  {
    id: 'phone',
    name: 'This Phone',
    shortName: 'Phone',
    route: '/phone',
    category: 'device',
    slot: '02 · THIS PHONE',
    summary: 'Honest device report & direct Android settings panels',
    icon: Smartphone,
    keywords: ['device', 'battery', 'storage', 'ram', 'thermal', 'specs', 'settings', 'hardware', 'android', 'diagnostics'],
    privacy: 'Read-only inspection; never reads IMEI, serial, ICCID, MAC or phone numbers.',
    worksOffline: true,
  },
] as const;

export const TOOL_IDS: readonly string[] = TOOL_CATALOG.map((tool) => tool.id);
export const TOOL_BY_ID = Object.fromEntries(TOOL_CATALOG.map((tool) => [tool.id, tool])) as Record<ToolId, ToolDefinition>;
export const TOOL_BY_ROUTE = Object.fromEntries(TOOL_CATALOG.map((tool) => [tool.route, tool])) as Record<string, ToolDefinition>;

export function isToolId(value: string): value is ToolId {
  return Object.prototype.hasOwnProperty.call(TOOL_BY_ID, value);
}

export function searchCatalog(
  query: string,
  category: ToolCategory | 'all',
  usage: { favorites: string[]; entries: Record<string, { opens: number; lastOpenedAt: number }> },
): ToolDefinition[] {
  const pool = TOOL_CATALOG.filter((tool) => category === 'all' || tool.category === category);
  const meta = Object.fromEntries(TOOL_CATALOG.map((tool) => [tool.id, { name: tool.name, summary: tool.summary, keywords: tool.keywords }]));
  const ranked = rankIds(pool.map((tool) => tool.id), query, meta);
  if (query.trim()) return ranked.map((id) => TOOL_BY_ID[id as ToolId]);
  const favRank = new Map(usage.favorites.map((id, index) => [id, index]));
  return [...pool].sort((a, b) => {
    const af = favRank.has(a.id) ? favRank.get(a.id)! : 999;
    const bf = favRank.has(b.id) ? favRank.get(b.id)! : 999;
    if (af !== bf) return af - bf;
    const ao = usage.entries[a.id]?.lastOpenedAt ?? 0;
    const bo = usage.entries[b.id]?.lastOpenedAt ?? 0;
    if (ao !== bo) return bo - ao;
    return TOOL_CATALOG.indexOf(a) - TOOL_CATALOG.indexOf(b);
  });
}

export function mostOpenedTools(
  usage: { favorites: string[]; entries: Record<string, { opens: number; lastOpenedAt: number }> },
  limit = 4,
): ToolDefinition[] {
  return mostOpenedIds(usage, TOOL_IDS, limit).filter(isToolId).map((id) => TOOL_BY_ID[id]);
}
