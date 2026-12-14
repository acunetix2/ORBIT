// App usage: data used per app (download/upload, from Windows' own accounting) and energy per
// app (ORBIT's estimate from CPU time, see costs.ts). Read-only; nothing leaves the PC.
import type { Db } from "../db/database";
import { ps } from "../platform/powershell";
import { SYSTEM_KEY } from "./costs";
import { localDay } from "./forecast";
import { friendlyNames } from "./programs";

export interface AppData {
  key: string;
  name: string;
  path: string | null;
  rx: number;
  tx: number;
}

export interface DataUsage {
  days: number;
  from: string;
  rx: number;
  tx: number;
  apps: AppData[];
}

export interface AppEnergy {
  key: string;
  name: string;
  path: string | null;
  wh: number;
  share: number;
}

export interface EnergyUsage {
  days: number;
  battery: boolean;
  totalWh: number;
  apps: AppEnergy[];
}

const base = (p: string) => p.split(/[\\/]/).pop() ?? p;
const stripExe = (n: string) => n.replace(/\.exe$/i, "");

/** "5319275A.WhatsAppDesktop_cv1g1gvanyjgm" -> "WhatsApp Desktop"; "Microsoft.ZuneMusic" -> "Zune Music". */
export function packageName(id: string): string {
  const fam = id.replace(/_[a-z0-9]{13}$/i, "").replace(/_.*$/, "");
  const last = fam.split(".").pop() || fam;
  return last.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2").trim() || id;
}

const cache = new Map<number, { at: number; v: DataUsage }>();

export async function dataUsage(days: number): Promise<DataUsage> {
  const hit = cache.get(days);
  if (hit && Date.now() - hit.at < 60_000) return hit.v;
  const fromDate = new Date();
  fromDate.setHours(0, 0, 0, 0);
  fromDate.setDate(fromDate.getDate() - (days - 1));
  const rows = await ps<{ id: string; n: string; path: string | null; rx: number; tx: number }>("net_usage", { from: fromDate.toISOString() }, 120_000);
  const merged = new Map<string, AppData>();
  for (const r of rows) {
    const id = String(r.id ?? "");
    const path = r.path || null;
    const key = (path ?? id).toLowerCase() || SYSTEM_KEY;
    const name = !id ? "Windows & system" : path ? stripExe(base(path)) : r.n?.trim() || (id.startsWith("\\") ? stripExe(base(id)) : packageName(id));
    const cur = merged.get(key) ?? { key, name, path, rx: 0, tx: 0 };
    cur.rx += Number(r.rx) || 0;
    cur.tx += Number(r.tx) || 0;
    merged.set(key, cur);
  }
  const apps = [...merged.values()].filter((a) => a.rx + a.tx > 0).sort((a, b) => b.rx + b.tx - (a.rx + a.tx));
  const names = await friendlyNames(apps.slice(0, 120).flatMap((a) => (a.path ? [a.path] : []))).catch(() => new Map<string, string>());
  for (const a of apps) if (a.path) a.name = names.get(a.path.toLowerCase()) ?? a.name;
  const v: DataUsage = { days, from: fromDate.toISOString(), rx: apps.reduce((s, a) => s + a.rx, 0), tx: apps.reduce((s, a) => s + a.tx, 0), apps };
  cache.set(days, { at: Date.now(), v });
  return v;
}

export async function energyUsage(db: Db, days: number, battery: boolean): Promise<EnergyUsage> {
  const from = new Date();
  from.setDate(from.getDate() - (days - 1));
  const rows = db.all<{ key: string; wh: number }>(
    "SELECT key, SUM(value) AS wh FROM metric_daily WHERE metric = ? AND day >= ? GROUP BY key ORDER BY wh DESC",
    battery ? "app_wh_batt" : "app_wh",
    localDay(from),
  );
  const total = rows.reduce((s, r) => s + r.wh, 0);
  const paths = rows.slice(0, 80).map((r) => r.key).filter((k) => /^[a-z]:\\/i.test(k));
  const names = await friendlyNames(paths).catch(() => new Map<string, string>());
  // Several processes of one program (e.g. browser helpers) share a path, so they're one row already.
  const apps = rows.map((r) => {
    const path = /^[a-z]:\\/i.test(r.key) ? r.key : null;
    const name = r.key === SYSTEM_KEY ? "System & screen" : (path && names.get(path)) || stripExe(base(r.key));
    return { key: r.key, name, path, wh: r.wh, share: total ? r.wh / total : 0 };
  });
  return { days, battery, totalWh: total, apps };
}
