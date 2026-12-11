export type ToolCategory = 'everyday' | 'files' | 'media' | 'safety' | 'device' | 'dev';

export interface ToolUsageEntry {
  opens: number;
  lastOpenedAt: number;
}

export interface ToolUsageState {
  version: 1;
  favorites: string[];
  entries: Record<string, ToolUsageEntry>;
}

export const EMPTY_TOOL_USAGE: ToolUsageState = { version: 1, favorites: [], entries: {} };
export const MAX_FAVORITES = 12;

export function sanitizeToolUsage(raw: unknown, knownIds: readonly string[]): ToolUsageState {
  if (!raw || typeof raw !== 'object') return { version: 1, favorites: [], entries: {} };
  const known = new Set(knownIds);
  const obj = raw as Record<string, unknown>;
  const favorites: string[] = [];
  if (Array.isArray(obj.favorites)) {
    for (const id of obj.favorites) {
      if (typeof id === 'string' && known.has(id) && !favorites.includes(id) && favorites.length < MAX_FAVORITES) {
        favorites.push(id);
      }
    }
  }
  const entries: Record<string, ToolUsageEntry> = {};
  if (obj.entries && typeof obj.entries === 'object' && !Array.isArray(obj.entries)) {
    for (const [id, value] of Object.entries(obj.entries as Record<string, unknown>)) {
      if (!known.has(id) || !value || typeof value !== 'object') continue;
      const entry = value as Record<string, unknown>;
      const opens = Math.max(0, Math.min(1_000_000, Math.floor(Number(entry.opens) || 0)));
      const lastOpenedAt = Number.isFinite(Number(entry.lastOpenedAt)) ? Math.max(0, Number(entry.lastOpenedAt)) : 0;
      if (opens > 0 || lastOpenedAt > 0) entries[id] = { opens, lastOpenedAt };
    }
  }
  return { version: 1, favorites, entries };
}

export function toggleToolFavorite(state: ToolUsageState, id: string, knownIds: readonly string[]): ToolUsageState {
  if (!knownIds.includes(id)) return state;
  if (state.favorites.includes(id)) {
    return { ...state, favorites: state.favorites.filter((fav) => fav !== id) };
  }
  const favorites = state.favorites.length >= MAX_FAVORITES ? [...state.favorites.slice(1), id] : [...state.favorites, id];
  return { ...state, favorites };
}

export function recordToolOpen(state: ToolUsageState, id: string, now: number, knownIds: readonly string[]): ToolUsageState {
  if (!knownIds.includes(id)) return state;
  const prev = state.entries[id] ?? { opens: 0, lastOpenedAt: 0 };
  return {
    ...state,
    entries: {
      ...state.entries,
      [id]: { opens: Math.min(1_000_000, prev.opens + 1), lastOpenedAt: now },
    },
  };
}

export function mostOpenedIds(state: Pick<ToolUsageState, 'favorites' | 'entries'>, knownIds: readonly string[], limit = 4): string[] {
  return knownIds
    .filter((id) => (state.entries[id]?.opens ?? 0) > 0 && !state.favorites.includes(id))
    .sort((a, b) => {
      const ea = state.entries[a]!;
      const eb = state.entries[b]!;
      return eb.opens - ea.opens || eb.lastOpenedAt - ea.lastOpenedAt || a.localeCompare(b);
    })
    .slice(0, limit);
}

export function recentlyOpenedIds(state: Pick<ToolUsageState, 'favorites' | 'entries'>, knownIds: readonly string[], limit = 4): string[] {
  return knownIds
    .filter((id) => (state.entries[id]?.lastOpenedAt ?? 0) > 0)
    .sort((a, b) => (state.entries[b]?.lastOpenedAt ?? 0) - (state.entries[a]?.lastOpenedAt ?? 0))
    .slice(0, limit);
}

export function rankIds(
  ids: readonly string[],
  query: string,
  meta: Record<string, { name: string; summary: string; keywords: string[] }>,
): string[] {
  const q = query.trim().toLowerCase();
  if (!q) return [...ids];
  const tokens = q.split(/\s+/).filter(Boolean);
  const scored: Array<{ id: string; score: number }> = [];
  for (const id of ids) {
    const item = meta[id];
    if (!item) continue;
    const name = item.name.toLowerCase();
    const summary = item.summary.toLowerCase();
    const keywords = item.keywords.map((k) => k.toLowerCase());
    let score = 0;
    let matchedAll = true;
    for (const token of tokens) {
      if (name === token) score += 100;
      else if (name.startsWith(token)) score += 50;
      else if (name.includes(token)) score += 30;
      else if (keywords.some((k) => k === token)) score += 24;
      else if (keywords.some((k) => k.includes(token))) score += 14;
      else if (summary.includes(token)) score += 6;
      else { matchedAll = false; break; }
    }
    if (matchedAll) scored.push({ id, score });
  }
  return scored.sort((a, b) => b.score - a.score || a.id.localeCompare(b.id)).map((item) => item.id);
}
