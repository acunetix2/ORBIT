import { useCallback, useEffect, useRef, useState } from "react";
import { on, toOrbitError, type OrbitError } from "./ipc";

export interface AsyncState<T> {
  data: T | undefined;
  error: OrbitError | undefined;
  loading: boolean;
  /** Timestamp of the last successful load. */
  updatedAt: number | undefined;
  reload: () => Promise<void>;
}

/**
 * Load data once and optionally on an interval. Polling pauses while the window is
 * hidden so ORBIT stays light in the background.
 */
export function useAsync<T>(fn: () => Promise<T>, deps: unknown[] = [], intervalMs?: number): AsyncState<T> {
  const [data, setData] = useState<T>();
  const [error, setError] = useState<OrbitError>();
  const [loading, setLoading] = useState(true);
  const [updatedAt, setUpdatedAt] = useState<number>();
  const fnRef = useRef(fn);
  fnRef.current = fn;
  const alive = useRef(true);
  const inflight = useRef(false);

  const reload = useCallback(async () => {
    if (inflight.current) return;
    inflight.current = true;
    setLoading(true);
    try {
      const v = await fnRef.current();
      if (!alive.current) return;
      setData(v);
      setError(undefined);
      setUpdatedAt(Date.now());
    } catch (e) {
      if (alive.current) setError(toOrbitError(e));
    } finally {
      inflight.current = false;
      if (alive.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    alive.current = true;
    void reload();
    if (!intervalMs) return () => void (alive.current = false);
    const id = window.setInterval(() => {
      if (document.visibilityState === "visible") void reload();
    }, intervalMs);
    return () => {
      alive.current = false;
      window.clearInterval(id);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, intervalMs]);

  return { data, error, loading, updatedAt, reload };
}

export function useEvent<T>(event: string, handler: (payload: T) => void) {
  const ref = useRef(handler);
  ref.current = handler;
  useEffect(() => on<T>(event, (p) => ref.current(p)), [event]);
}

export function useDebounced<T>(value: T, ms = 200): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const id = window.setTimeout(() => setV(value), ms);
    return () => window.clearTimeout(id);
  }, [value, ms]);
  return v;
}

/** Re-render every `ms` so relative timestamps stay fresh. */
export function useTick(ms = 15000): number {
  const [t, setT] = useState(Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setT(Date.now()), ms);
    return () => window.clearInterval(id);
  }, [ms]);
  return t;
}
