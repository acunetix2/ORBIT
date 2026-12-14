import { AppWindow, type LucideIcon } from "lucide-react";
import { useEffect, useState } from "react";
import { api } from "./api";
import { isDesktop } from "./ipc";

// Real Windows icons for executables, fetched in batches from the main process and cached
// for the session. Falls back to a neutral glyph when Windows hides the path or has no icon.
const cache = new Map<string, string | null>();
const waiting = new Map<string, Set<() => void>>();
let queued: Set<string> = new Set();
let timer: number | null = null;

function flush() {
  timer = null;
  const batch = [...queued].slice(0, 64);
  batch.forEach((p) => queued.delete(p));
  if (queued.size) timer = window.setTimeout(flush, 30);
  api.fileIcons(batch).then(
    (r) => batch.forEach((p) => settle(p, r[p] ?? null)),
    () => batch.forEach((p) => settle(p, null)),
  );
}
function settle(p: string, v: string | null) {
  cache.set(p, v);
  waiting.get(p)?.forEach((cb) => cb());
  waiting.delete(p);
}

function useFileIcon(path: string | null | undefined): string | null {
  const [, bump] = useState(0);
  useEffect(() => {
    if (!path || cache.has(path) || !isDesktop()) return;
    const cb = () => bump((n) => n + 1);
    const set = waiting.get(path) ?? new Set();
    set.add(cb);
    waiting.set(path, set);
    queued.add(path);
    timer ??= window.setTimeout(flush, 30);
    return () => void set.delete(cb);
  }, [path]);
  return path ? cache.get(path) ?? null : null;
}

export function AppIcon({ path, size = 18, fallback: Fallback = AppWindow, className }: { path: string | null | undefined; size?: number; fallback?: LucideIcon; className?: string }) {
  const url = useFileIcon(path);
  return url ? (
    <img src={url} width={size} height={size} alt="" aria-hidden draggable={false} className={`shrink-0 ${className ?? ""}`} style={{ imageRendering: "auto" }} />
  ) : (
    <Fallback className={`shrink-0 text-fg-subtle ${className ?? ""}`} style={{ width: size, height: size }} aria-hidden />
  );
}
