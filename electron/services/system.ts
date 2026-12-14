import { latest as perfLatest } from "./perf";
import os from "node:os";
import { run, SYS } from "../platform/exec";
import { ps } from "../platform/powershell";
import { processes } from "./processes";

let elevated: Promise<boolean> | null = null;

/** True when ORBIT runs with a High integrity token (S-1-16-12288). Locale-independent. */
export function isElevated(): Promise<boolean> {
  if (process.platform !== "win32") return Promise.resolve(false);
  elevated ??= run(SYS.whoami, ["/groups"], { timeoutMs: 8000 })
    .then((r) => /S-1-16-12288|S-1-16-16384/.test(r.stdout))
    .catch(() => false);
  return elevated;
}

let prevCpu: { idle: number; total: number } | null = null;
function cpuPercent(): number | null {
  const t = os.cpus().reduce(
    (a, c) => {
      const total = c.times.user + c.times.nice + c.times.sys + c.times.idle + c.times.irq;
      return { idle: a.idle + c.times.idle, total: a.total + total };
    },
    { idle: 0, total: 0 },
  );
  const p = prevCpu;
  prevCpu = t;
  if (!p || t.total <= p.total) return null; // first reading: not enough data yet
  return Math.max(0, Math.min(100, (1 - (t.idle - p.idle) / (t.total - p.total)) * 100));
}

export async function snapshot() {
  const cpu = perfLatest()?.cpu ?? cpuPercent();
  const osName = await osCaption();
  return {
    observedAt: new Date().toISOString(),
    platform: process.platform === "win32" ? "windows" : process.platform,
    osName,
    osVersion: os.release(),
    kernelVersion: os.version(),
    hostName: os.hostname(),
    userName: os.userInfo().username,
    uptimeSecs: Math.floor(os.uptime()),
    cpuBrand: os.cpus()[0]?.model.trim() ?? null,
    cpuCores: os.cpus().length,
    cpuPercent: cpu,
    memTotalBytes: os.totalmem(),
    memUsedBytes: os.totalmem() - os.freemem(),
    processCount: processes.size,
    elevated: await isElevated(),
    orbitVersion: process.env.ORBIT_VERSION ?? "0.1.0",
  };
}

let caption: string | null = null;
async function osCaption(): Promise<string> {
  if (caption) return caption;
  // os.version() gives e.g. "Windows 10 Pro" even on 11; the build number disambiguates.
  const build = Number(os.release().split(".")[2] ?? 0);
  const v = os.version();
  caption = process.platform === "win32" && build >= 22000 ? v.replace("Windows 10", "Windows 11") : v;
  return caption;
}

let diskCache: { at: number; disks: { id: string; label: string | null; fileSystem: string | null; sizeBytes: number; freeBytes: number }[] } | null = null;

export async function disks() {
  if (diskCache && Date.now() - diskCache.at < 60_000) return diskCache.disks;
  const rows = await ps<{ id: string; size: number; free: number; fs: string | null; label: string | null }>("disks");
  diskCache = { at: Date.now(), disks: rows.filter((r) => r.size > 0).map((r) => ({ id: r.id, label: r.label || null, fileSystem: r.fs, sizeBytes: r.size, freeBytes: r.free })) };
  return diskCache.disks;
}


