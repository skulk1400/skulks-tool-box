import { Preferences } from '@capacitor/preferences';

export async function readPreference<T>(key: string): Promise<T | null> {
  try {
    const { value } = await Preferences.get({ key });
    if (!value) return null;
    return JSON.parse(value) as T;
  } catch (error) {
    console.warn(`[STB] Could not read preference ${key}.`, error);
    return null;
  }
}

export async function writePreference<T>(key: string, value: T): Promise<void> {
  try {
    await Preferences.set({ key, value: JSON.stringify(value) });
  } catch (error) {
    console.warn(`[STB] Could not save preference ${key}.`, error);
  }
}

export function debounce<A extends unknown[]>(fn: (...args: A) => void, waitMs: number): ((...args: A) => void) & { flush: () => void; cancel: () => void } {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let latest: A | null = null;
  const invoke = () => {
    if (!latest) return;
    const args = latest;
    latest = null;
    fn(...args);
  };
  const wrapped = ((...args: A) => {
    latest = args;
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      invoke();
    }, waitMs);
  }) as ((...args: A) => void) & { flush: () => void; cancel: () => void };
  wrapped.flush = () => {
    if (timer) clearTimeout(timer);
    timer = null;
    invoke();
  };
  wrapped.cancel = () => {
    if (timer) clearTimeout(timer);
    timer = null;
    latest = null;
  };
  return wrapped;
}
