// Live performance feed: the main process samples once a second and keeps the last 60 s.
// This store mirrors that buffer for every page, so graphs stay continuous across navigation.
import { useEffect, useSyncExternalStore } from "react";
import { api } from "./api";
import { isDesktop, on } from "./ipc";
import type { PerfSample } from "./types";

const WINDOW = 60;
let samples: PerfSample[] = [];
const listeners = new Set<() => void>();
let started = false;

function publish(next: PerfSample[]) {
  samples = next;
  listeners.forEach((l) => l());
}

function ensureStarted() {
  if (started || !isDesktop()) return;
  started = true;
  api.perfHistory().then(
    (h) => {
      const last = samples[0]?.t ?? Infinity;
      publish([...h.filter((s) => s.t < last), ...samples].slice(-WINDOW));
    },
    () => {},
  );
  on<PerfSample>("perf://sample", (s) => publish([...samples, s].slice(-WINDOW)));
}

/** The last 60 seconds of performance samples, updated every second. */
export function usePerf(): PerfSample[] {
  useEffect(ensureStarted, []);
  return useSyncExternalStore(
    (l) => (listeners.add(l), () => listeners.delete(l)),
    () => samples,
  );
}
