// Running programs, grouped like Task Manager: one row per program (executable), with its processes,
// CPU (from successive samples), memory, friendly name from the file's version info, and window titles.
import { ps } from "../platform/powershell";
import { isProtected, processes } from "./processes";

export interface ProgramProcess {
  pid: number;
  name: string;
  cpuPercent: number | null;
  memoryBytes: number;
  startTime: string | null;
  windowTitle: string | null;
  protected: boolean;
}

export interface ProgramGroup {
  key: string;
  name: string;
  exeName: string;
  exePath: string | null;
  company: string | null;
  kind: "app" | "background" | "windows";
  cpuPercent: number | null;
  memoryBytes: number;
  windowTitle: string | null;
  protected: boolean;
  processes: ProgramProcess[];
}

interface FileMeta {
  d: string;
  c: string;
  pn: string;
}
const meta = new Map<string, FileMeta | null>();
let metaLoading: Promise<void> | null = null;

async function loadMeta(paths: string[]) {
  const missing = paths.filter((p) => !meta.has(p.toLowerCase())).slice(0, 300);
  if (!missing.length) return;
  if (metaLoading) return metaLoading;
  metaLoading = (async () => {
    try {
      const rows = await ps<FileMeta & { x: string }>("file_meta", { paths: missing }, 45_000);
      for (const p of missing) meta.set(p.toLowerCase(), null);
      for (const r of rows) meta.set(r.x.toLowerCase(), { d: r.d, c: r.c, pn: r.pn });
    } catch {
      /* names fall back to the executable name */
    }
  })().finally(() => (metaLoading = null));
  return metaLoading;
}

/** Friendly names (file description or product name) for executables, by lower-case path. */
export async function friendlyNames(paths: string[]): Promise<Map<string, string>> {
  await loadMeta(paths);
  const out = new Map<string, string>();
  for (const p of paths) {
    const m = meta.get(p.toLowerCase());
    const n = m?.d?.trim() || m?.pn?.trim();
    if (n) out.set(p.toLowerCase(), n);
  }
  return out;
}

const windir = (process.env.SystemRoot ?? "C:\\Windows").toLowerCase();
const stripExe = (n: string) => n.replace(/\.exe$/i, "");

export async function list(): Promise<{ observedAt: string; cpuReady: boolean; groups: ProgramGroup[] }> {
  const [, windows] = await Promise.all([processes.refresh(1500), ps<{ id: number; t: string }>("proc_windows", {}, 15_000).catch(() => [])]);
  const titles = new Map(windows.map((w) => [w.id, w.t || null]));
  const all = processes.all();
  // First lookup waits for names (about a second); later ones only add new programs.
  const paths = [...new Set(all.map((r) => r.x).filter((x): x is string => !!x))];
  const pending = loadMeta(paths);
  if (meta.size === 0) await pending;

  const groups = new Map<string, ProgramGroup>();
  let cpuReady = false;
  for (const r of all) {
    if (r.id === 0) continue;
    const info = processes.info(r.id)!;
    if (info.cpuPercent != null) cpuReady = true;
    const key = (r.x ?? r.n).toLowerCase();
    let g = groups.get(key);
    if (!g) {
      const m = r.x ? meta.get(r.x.toLowerCase()) : null;
      const inWindows = r.x ? r.x.toLowerCase().startsWith(windir + "\\") : isProtected(r.id, r.n) || !r.x;
      g = {
        key,
        name: m?.d?.trim() || m?.pn?.trim() || stripExe(r.n),
        exeName: r.n,
        exePath: r.x,
        company: m?.c?.trim() || null,
        kind: inWindows ? "windows" : "background",
        cpuPercent: null,
        memoryBytes: 0,
        windowTitle: null,
        protected: false,
        processes: [],
      };
      groups.set(key, g);
    }
    const title = titles.get(r.id) ?? null;
    g.processes.push({ pid: r.id, name: r.n, cpuPercent: info.cpuPercent, memoryBytes: r.ws, startTime: r.c, windowTitle: title, protected: info.protected });
    g.memoryBytes += r.ws;
    if (info.cpuPercent != null) g.cpuPercent = (g.cpuPercent ?? 0) + info.cpuPercent;
    if (title) {
      g.kind = "app";
      g.windowTitle ??= title;
    }
    if (info.protected) g.protected = true;
  }
  for (const g of groups.values()) g.processes.sort((a, b) => (b.cpuPercent ?? 0) - (a.cpuPercent ?? 0) || b.memoryBytes - a.memoryBytes);
  return { observedAt: new Date().toISOString(), cpuReady, groups: [...groups.values()] };
}
