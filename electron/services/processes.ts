// Process table with CPU usage derived from successive samples (no fabricated first reading).
import { cpus } from "node:os";
import { denied, invalid, notFound } from "../lib/errors";
import { ps } from "../platform/powershell";

export interface ProcRow {
  id: number;
  pp: number;
  n: string;
  x: string | null;
  c: string | null;
  ws: number;
  t: number; // total CPU time, 100 ns units
}

export interface ProcessInfo {
  pid: number;
  name: string;
  exePath: string | null;
  parentPid: number | null;
  startTime: string | null;
  memoryBytes: number;
  cpuPercent: number | null;
  status: string;
  pathRestricted: boolean;
  protected: boolean;
}

/** Processes ORBIT never offers to terminate: killing them crashes or logs out Windows. */
const PROTECTED = new Set([
  "system", "system idle process", "idle", "registry", "smss.exe", "csrss.exe", "wininit.exe", "winlogon.exe",
  "services.exe", "lsass.exe", "lsaiso.exe", "svchost.exe", "dwm.exe", "fontdrvhost.exe", "memory compression",
  "secure system", "explorer.exe", "msmpeng.exe",
]);

export const isProtected = (pid: number, name: string) => pid <= 4 || pid === process.pid || PROTECTED.has(name.toLowerCase());

class ProcessTable {
  private rows = new Map<number, ProcRow>();
  private cpu = new Map<number, number>();
  private at = 0;
  private prev: { at: number; t: Map<number, number> } | null = null;
  private loading: Promise<void> | null = null;

  /** Refresh if older than `maxAgeMs`. Concurrent callers share one query. */
  async refresh(maxAgeMs = 2000): Promise<void> {
    if (Date.now() - this.at < maxAgeMs) return;
    if (this.loading) return this.loading;
    this.loading = (async () => {
      const rows = await ps<ProcRow>("processes");
      const at = Date.now();
      const t = new Map(rows.map((r) => [r.id, r.t]));
      this.cpu.clear();
      if (this.prev) {
        const wall = (at - this.prev.at) * 10_000 * cpus().length; // 100 ns units across all cores
        for (const r of rows) {
          const before = this.prev.t.get(r.id);
          if (before != null && wall > 0) this.cpu.set(r.id, Math.max(0, Math.min(100, ((r.t - before) / wall) * 100)));
        }
      }
      this.prev = { at, t };
      this.rows = new Map(rows.map((r) => [r.id, r]));
      this.at = at;
    })().finally(() => (this.loading = null));
    return this.loading;
  }

  get(pid: number) {
    return this.rows.get(pid);
  }
  all() {
    return [...this.rows.values()];
  }
  get size() {
    return this.rows.size;
  }

  info(pid: number): ProcessInfo | null {
    const r = this.rows.get(pid);
    if (!r) return null;
    return {
      pid,
      name: r.n,
      exePath: r.x,
      parentPid: r.pp || null,
      startTime: r.c,
      memoryBytes: r.ws,
      cpuPercent: this.cpu.get(pid) ?? null,
      status: "running",
      pathRestricted: !r.x && pid > 4,
      protected: isProtected(pid, r.n),
    };
  }

  topCpu(n: number): ProcessInfo[] {
    return [...this.cpu.entries()]
      .filter(([pid]) => pid > 4)
      .sort((a, b) => b[1] - a[1])
      .slice(0, n)
      .map(([pid]) => this.info(pid)!)
      .filter(Boolean);
  }

  /** Walk the parent chain to find an ancestor in `pids` (e.g. node.exe under cmd.exe under npm). */
  ancestorIn(pid: number, pids: Map<number, string>): string | null {
    let cur: number | undefined = pid;
    for (let i = 0; i < 8 && cur; i++) {
      const hit = pids.get(cur);
      if (hit) return hit;
      cur = this.rows.get(cur)?.pp;
    }
    return null;
  }
}

export const processes = new ProcessTable();

/**
 * Terminate after re-validating identity: if the PID now belongs to a different program
 * (PID reuse) or to a protected system process, nothing is terminated.
 */
export async function terminate(pid: number, expectedName: string): Promise<void> {
  if (!Number.isInteger(pid) || pid <= 0) throw invalid("invalid PID");
  await processes.refresh(0);
  const p = processes.get(pid);
  if (!p) throw notFound(`process ${pid} is no longer running`);
  if (p.n.toLowerCase() !== expectedName.toLowerCase()) throw invalid(`PID ${pid} now belongs to '${p.n}', not '${expectedName}'. Nothing was terminated.`);
  if (isProtected(pid, p.n)) throw denied(`'${p.n}' is a protected system process; ORBIT will not terminate it.`);
  try {
    process.kill(pid);
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code;
    if (code === "EPERM") throw denied(`Windows refused to terminate '${p.n}' (PID ${pid}). It may be a service or belong to another user and need administrator rights.`);
    if (code === "ESRCH") throw notFound(`process ${pid} already exited`);
    throw e;
  }
}
