import { useEffect, useEffectEvent, useState } from 'react';

export interface KeyedAsync<T> {
  /** The answer for the current key; null while loading, failed or off. */
  value: T | null;
  loading: boolean;
  error: Error | null;
}

interface Options<T> {
  /** A copy already in memory: shown on this very render, and `load` is skipped. */
  cached?: () => T | undefined;
  /** The answer arrived for a key that is no longer wanted. */
  discard?: (value: T) => void;
}

/**
 * Loads one value per `key` (null: nothing to load). The answer is stored with
 * its key, so another key reads as "loading" by itself and a late answer never
 * shows under the wrong one.
 */
export function useKeyedAsync<T>(
  key: string | null,
  load: () => Promise<T>,
  { cached, discard }: Options<T> = {}
): KeyedAsync<T> {
  const [result, setResult] = useState<{ key: string; value: T | null; error: Error | null }>();
  const start = useEffectEvent(() => {
    const hit = cached?.();
    return hit === undefined
      ? { answer: load(), fresh: true }
      : { answer: Promise.resolve(hit), fresh: false };
  });
  const drop = useEffectEvent((value: T) => discard?.(value));

  useEffect(() => {
    if (key === null) return;
    let live = true;
    const { answer, fresh } = start();
    answer.then(
      (value) => {
        if (live) setResult({ key, value, error: null });
        else if (fresh) drop(value);
      },
      (e: unknown) => {
        if (live)
          setResult({ key, value: null, error: e instanceof Error ? e : new Error(String(e)) });
      }
    );
    return () => {
      live = false;
    };
  }, [key]);

  if (key === null) return { value: null, loading: false, error: null };
  if (result?.key === key) return { value: result.value, loading: false, error: result.error };
  const hit = cached?.();
  return { value: hit ?? null, loading: hit === undefined, error: null };
}
