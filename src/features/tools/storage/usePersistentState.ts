import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { debounce, readPreference, writePreference } from '../../music/storage/preferences';

export interface PersistentState<T> {
  value: T;
  setValue: (next: T | ((prev: T) => T)) => void;
  hydrated: boolean;
  saveNow: () => void;
}

/**
 * JSON persistence over @capacitor/preferences (works identically in browser localStorage via
 * Capacitor's web implementation and in Android's SharedPreferences).
 * Hydration never overwrites edits made while the first read was in flight.
 */
export function usePersistentState<T>(
  key: string,
  initial: T | (() => T),
  sanitize: (raw: unknown) => T,
  waitMs = 350,
): PersistentState<T> {
  const initialRef = useRef(initial);
  const sanitizeRef = useRef(sanitize);
  sanitizeRef.current = sanitize;

  const [value, setValueState] = useState<T>(() => (
    typeof initialRef.current === 'function' ? (initialRef.current as () => T)() : initialRef.current!
  ));
  const [hydrated, setHydrated] = useState(false);
  const valueRef = useRef(value);
  valueRef.current = value;
  const editedBeforeHydrate = useRef(false);
  const pendingWrite = useRef<T | null>(null);

  const flushNow = useCallback(() => {
    if (pendingWrite.current === null) return;
    const snapshot = pendingWrite.current;
    pendingWrite.current = null;
    void writePreference(key, snapshot);
  }, [key]);

  const debouncedWrite = useMemo(() => debounce((next: T) => {
    pendingWrite.current = next;
    flushNow();
  }, waitMs), [flushNow, waitMs]);

  const saveNow = useCallback(() => {
    debouncedWrite.cancel();
    pendingWrite.current = valueRef.current;
    flushNow();
  }, [debouncedWrite, flushNow]);

  useEffect(() => {
    let active = true;
    editedBeforeHydrate.current = false;
    setHydrated(false);
    void readPreference<unknown>(key).then((raw) => {
      if (!active) return;
      if (raw !== null && !editedBeforeHydrate.current) {
        try {
          setValueState(sanitizeRef.current(raw));
        } catch {
          // Keep defaults on malformed payloads.
        }
      }
      setHydrated(true);
    });
    return () => { active = false; };
  }, [key]);

  useEffect(() => {
    const onHide = () => {
      if (document.visibilityState === 'hidden') saveNow();
    };
    const onPageHide = () => saveNow();
    document.addEventListener('visibilitychange', onHide);
    window.addEventListener('pagehide', onPageHide);
    return () => {
      document.removeEventListener('visibilitychange', onHide);
      window.removeEventListener('pagehide', onPageHide);
      saveNow();
    };
  }, [saveNow]);

  const setValue = useCallback((next: T | ((prev: T) => T)) => {
    editedBeforeHydrate.current = true;
    setValueState((prev) => {
      const resolved = typeof next === 'function' ? (next as (p: T) => T)(prev) : next;
      if (Object.is(resolved, prev)) return prev;
      pendingWrite.current = resolved;
      debouncedWrite(resolved);
      return resolved;
    });
  }, [debouncedWrite]);

  return { value, setValue, hydrated, saveNow };
}
