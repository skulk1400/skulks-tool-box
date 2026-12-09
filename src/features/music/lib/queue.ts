import type { RepeatMode } from '../types';

export function shuffleArray<T>(items: readonly T[], random: () => number = Math.random): T[] {
  const result = [...items];
  for (let i = result.length - 1; i > 0; i -= 1) {
    const sample = random();
    const roll = Number.isFinite(sample) ? sample : Math.random();
    const j = Math.min(i, Math.max(0, Math.floor(roll * (i + 1))));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}

export function buildInitialOrder(original: readonly string[], startIndex: number, shuffle: boolean, random?: () => number): string[] {
  if (!original.length) return [];
  const safeIndex = Math.min(original.length - 1, Math.max(0, startIndex));
  if (!shuffle) return [...original];
  const first = original[safeIndex];
  const rest = original.filter((_, index) => index !== safeIndex);
  return [first, ...shuffleArray(rest, random)];
}

export function toggleShuffleOrder(
  original: readonly string[],
  currentOrder: readonly string[],
  currentTrackId: string | null,
  enableShuffle: boolean,
  random?: () => number,
): { order: string[]; index: number } {
  if (!currentTrackId) {
    const order = enableShuffle ? shuffleArray(original, random) : [...original];
    return { order, index: order.length ? 0 : -1 };
  }
  if (!enableShuffle) {
    const order = [...original];
    return { order, index: order.indexOf(currentTrackId) };
  }
  const rest = currentOrder.filter((id) => id !== currentTrackId);
  const originalMissing = original.filter((id) => !currentOrder.includes(id) && id !== currentTrackId);
  const order = [currentTrackId, ...shuffleArray([...rest, ...originalMissing], random)];
  return { order, index: 0 };
}

export function nextQueueIndex(length: number, currentIndex: number, repeat: RepeatMode): number | null {
  if (length <= 0) return null;
  if (currentIndex < 0) return 0;
  if (currentIndex + 1 < length) return currentIndex + 1;
  return repeat === 'all' ? 0 : null;
}

export function previousQueueIndex(length: number, currentIndex: number, positionMs: number, repeat: RepeatMode): number | null {
  if (length <= 0) return null;
  const safe = Math.min(length - 1, Math.max(0, currentIndex));
  if (positionMs > 3000) return safe;
  if (safe > 0) return safe - 1;
  return repeat === 'all' ? length - 1 : safe;
}

export function cycleRepeat(mode: RepeatMode): RepeatMode {
  return mode === 'off' ? 'all' : mode === 'all' ? 'one' : 'off';
}

export function insertQueuedIds(
  order: readonly string[],
  currentIndex: number,
  additions: readonly string[],
  placement: 'next' | 'end',
): { order: string[]; added: number } {
  const existing = new Set(order);
  const unique = additions.filter((id) => {
    if (existing.has(id)) return false;
    existing.add(id);
    return true;
  });
  if (!unique.length) return { order: [...order], added: 0 };
  if (!order.length) return { order: unique, added: unique.length };
  if (placement === 'end') return { order: [...order, ...unique], added: unique.length };
  const at = Math.min(order.length, Math.max(0, currentIndex + 1));
  return { order: [...order.slice(0, at), ...unique, ...order.slice(at)], added: unique.length };
}

export function moveQueueItem(order: readonly string[], currentIndex: number, from: number, to: number): { order: string[]; currentIndex: number } {
  if (from < 0 || from >= order.length || to < 0 || to >= order.length || from === to) {
    return { order: [...order], currentIndex };
  }
  const next = [...order];
  const [moved] = next.splice(from, 1);
  next.splice(to, 0, moved);
  let index = currentIndex;
  if (from === currentIndex) index = to;
  else if (from < currentIndex && to >= currentIndex) index -= 1;
  else if (from > currentIndex && to <= currentIndex) index += 1;
  return { order: next, currentIndex: index };
}

export function removeQueueIndex(
  order: readonly string[],
  currentIndex: number,
  removeIndex: number,
): { order: string[]; currentIndex: number; removedCurrent: boolean } {
  if (removeIndex < 0 || removeIndex >= order.length) return { order: [...order], currentIndex, removedCurrent: false };
  const next = order.filter((_, index) => index !== removeIndex);
  if (!next.length) return { order: [], currentIndex: -1, removedCurrent: true };
  if (removeIndex === currentIndex) {
    return { order: next, currentIndex: Math.min(removeIndex, next.length - 1), removedCurrent: true };
  }
  return { order: next, currentIndex: removeIndex < currentIndex ? currentIndex - 1 : currentIndex, removedCurrent: false };
}

export function rebuildOriginalIds(previousOriginal: readonly string[], nextOrder: readonly string[]): string[] {
  const allowed = new Set(nextOrder);
  const retained = previousOriginal.filter((id) => allowed.has(id));
  const retainedSet = new Set(retained);
  return [...retained, ...nextOrder.filter((id) => !retainedSet.has(id))];
}
