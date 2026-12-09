import { describe, expect, it } from 'vitest';
import {
  buildInitialOrder,
  cycleRepeat,
  insertQueuedIds,
  moveQueueItem,
  nextQueueIndex,
  previousQueueIndex,
  rebuildOriginalIds,
  removeQueueIndex,
  shuffleArray,
  toggleShuffleOrder,
} from './queue';

function seeded(seed = 7): () => number {
  let state = seed;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 0x1_0000_0000;
  };
}

describe('queue order operations', () => {
  it('samples RNG once per Fisher-Yates swap and tolerates out-of-range samples', () => {
    let calls = 0;
    const rng = () => { calls += 1; return 2.5; };
    const result = shuffleArray(['a', 'b', 'c', 'd'], rng);
    expect(calls).toBe(3);
    expect(result).toHaveLength(4);
    expect(new Set(result)).toEqual(new Set(['a', 'b', 'c', 'd']));
  });

  it('keeps the chosen start track first when building a shuffled order', () => {
    const original = ['a', 'b', 'c', 'd', 'e'];
    const shuffled = buildInitialOrder(original, 2, true, seeded(3));
    expect(shuffled[0]).toBe('c');
    expect([...shuffled].sort()).toEqual([...original].sort());
    expect(buildInitialOrder(original, 99, false)).toEqual(original);
  });

  it('toggles shuffle without losing current playback or newly queued items', () => {
    const original = ['a', 'b', 'c'];
    const current = ['b', 'a', 'd'];
    const on = toggleShuffleOrder(original, current, 'a', true, seeded(11));
    expect(on.index).toBe(0);
    expect(on.order[0]).toBe('a');
    expect([...on.order].sort()).toEqual(['a', 'b', 'c', 'd']);
    const off = toggleShuffleOrder(['a', 'b', 'c', 'd'], on.order, 'd', false);
    expect(off.order).toEqual(['a', 'b', 'c', 'd']);
    expect(off.index).toBe(3);
  });

  it('computes next/previous indices and cycles repeat modes', () => {
    expect(nextQueueIndex(3, 0, 'off')).toBe(1);
    expect(nextQueueIndex(3, 2, 'off')).toBeNull();
    expect(nextQueueIndex(3, 2, 'all')).toBe(0);
    expect(nextQueueIndex(0, 0, 'all')).toBeNull();
    expect(previousQueueIndex(3, 1, 5000, 'off')).toBe(1);
    expect(previousQueueIndex(3, 1, 1200, 'off')).toBe(0);
    expect(previousQueueIndex(3, 0, 1200, 'all')).toBe(2);
    expect(cycleRepeat('off')).toBe('all');
    expect(cycleRepeat('all')).toBe('one');
    expect(cycleRepeat('one')).toBe('off');
  });

  it('deduplicates Play next / Add to queue insertions', () => {
    const order = ['a', 'b', 'c'];
    const next = insertQueuedIds(order, 0, ['x', 'b', 'x', 'y'], 'next');
    expect(next.added).toBe(2);
    expect(next.order).toEqual(['a', 'x', 'y', 'b', 'c']);
    expect(insertQueuedIds(order, 2, ['x'], 'end').order).toEqual(['a', 'b', 'c', 'x']);
    expect(insertQueuedIds([], -1, ['x', 'x'], 'next')).toEqual({ order: ['x'], added: 1 });
    expect(insertQueuedIds(order, 0, ['a'], 'end').added).toBe(0);
  });

  it('tracks currentIndex across moves and removals', () => {
    expect(moveQueueItem(['a', 'b', 'c', 'd'], 2, 0, 3)).toEqual({ order: ['b', 'c', 'd', 'a'], currentIndex: 1 });
    expect(moveQueueItem(['a', 'b', 'c', 'd'], 1, 3, 0)).toEqual({ order: ['d', 'a', 'b', 'c'], currentIndex: 2 });
    expect(moveQueueItem(['a', 'b', 'c'], 1, 1, 2)).toEqual({ order: ['a', 'c', 'b'], currentIndex: 2 });
    expect(removeQueueIndex(['a', 'b', 'c'], 2, 0)).toEqual({ order: ['b', 'c'], currentIndex: 1, removedCurrent: false });
    expect(removeQueueIndex(['a', 'b', 'c'], 2, 2)).toEqual({ order: ['a', 'b'], currentIndex: 1, removedCurrent: true });
    expect(removeQueueIndex(['a'], 0, 0)).toEqual({ order: [], currentIndex: -1, removedCurrent: true });
    expect(rebuildOriginalIds(['c', 'b', 'a'], ['b', 'x'])).toEqual(['b', 'x']);
  });
});
