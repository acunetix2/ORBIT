// Camera, microphone and location use, as Windows records it in Settings > Privacy & security.
// Windows keeps only the most recent session per app, so ORBIT watches for new sessions and
// writes each one to Activity History, building a timeline over time. Nothing is recorded
// from the devices themselves.
import { basename } from "node:path";
import { recordActivity } from "../db/repo";
import type { Db } from "../db/database";
import { ps } from "../platform/powershell";

export type Capability = "webcam" | "microphone" | "location";

export interface AccessRecord {
  capability: Capability;
  app: string;
  path: string | null;
  packaged: boolean;
  allowed: boolean;
  lastStart: string | null;
  lastStop: string | null;
  inUse: boolean;
  durationSecs: number | null;
}

export interface PrivacyStatus {
  observedAt: string;
  records: AccessRecord[];
  globallyAllowed: Record<Capability, boolean | null>;
}

interface Row {
  cap: Capability;
  key: string;
  packaged: boolean;
  value: string;
  start: string;
  stop: string;
  global: string;
}

const EPOCH_DIFF_MS = 11644473600000;
/** Windows FILETIME (100 ns ticks since 1601) to ISO; 0 or garbage gives null. */
export function fileTimeToIso(ft: string | number | null | undefined): string | null {
  const n = typeof ft === "string" ? Number(ft) : ft;
  if (!n || !Number.isFinite(n) || n <= 0) return null;
  const ms = n / 10000 - EPOCH_DIFF_MS;
  if (ms < Date.UTC(2010, 0, 1) || ms > Date.now() + 86400_000) return null;
  return new Date(ms).toISOString();
}

/** "Microsoft.WindowsCamera_8wekyb3d8bbwe" -> "WindowsCamera"; "C:#Program Files#Zoom#bin#Zoom.exe" -> "Zoom". */
export function appOf(key: string, packaged: boolean): { app: string; path: string | null } {
  if (!packaged) {
    const path = key.replace(/#/g, "\\");
    return { app: basename(path).replace(/\.exe$/i, ""), path };
  }
  const id = key.replace(/_[a-z0-9]{13}$/i, "");
  const parts = id.split(".");
  return { app: parts.length > 1 ? parts.slice(1).join(" ") : id, path: null };
}

export function toRecords(rows: Row[]): PrivacyStatus["records"] {
  return rows
    .map((r): AccessRecord => {
      const { app, path } = appOf(r.key, r.packaged);
      const lastStart = fileTimeToIso(r.start);
      const lastStop = fileTimeToIso(r.stop);
      const inUse = !!lastStart && !lastStop && r.start !== "0";
      return {
        capability: r.cap,
        app,
        path,
        packaged: r.packaged,
        allowed: r.value !== "Deny",
        lastStart,
        lastStop,
        inUse,
        durationSecs: lastStart && lastStop ? Math.max(0, Math.round((Date.parse(lastStop) - Date.parse(lastStart)) / 1000)) : null,
      };
    })
    .sort((a, b) => Number(b.inUse) - Number(a.inUse) || (b.lastStart ?? "").localeCompare(a.lastStart ?? ""));
}

export async function status(): Promise<PrivacyStatus> {
  const rows = await ps<Row>("privacy_access", {}, 20_000);
  const globallyAllowed: PrivacyStatus["globallyAllowed"] = { webcam: null, microphone: null, location: null };
  for (const r of rows) globallyAllowed[r.cap] = r.global ? r.global !== "Deny" : null;
  return { observedAt: new Date().toISOString(), records: toRecords(rows), globallyAllowed };
}

const LABEL: Record<Capability, string> = { webcam: "Camera", microphone: "Microphone", location: "Location" };
let seen: Map<string, string> | null = null;
const live = new Set<string>();

/** Sampler: record each finished (or newly started) session once. Returns the next delay. */
export async function watch(db: Db): Promise<number> {
  const { records } = await status();
  const first = seen == null;
  seen ??= new Map();
  for (const r of records) {
    const k = `${r.capability}|${r.path ?? r.app}`;
    const sig = `${r.lastStart}|${r.lastStop}`;
    if (!first && seen.get(k) !== sig) {
      if (r.inUse && !live.has(k)) {
        recordActivity(db, { module: "privacy", kind: `privacy_${r.capability}_start`, severity: "notice", title: `${LABEL[r.capability]} in use by ${r.app}`, detail: r.path ?? undefined });
      } else if (!r.inUse && r.lastStart && r.lastStop) {
        const d = r.durationSecs ?? 0;
        recordActivity(db, { module: "privacy", kind: `privacy_${r.capability}`, severity: "info", title: `${LABEL[r.capability]} used by ${r.app}`, detail: `${d >= 60 ? `${Math.round(d / 60)} min` : `${d} s`}, from ${new Date(r.lastStart).toLocaleTimeString()}${r.path ? ` · ${r.path}` : ""}` });
      }
    }
    if (r.inUse) live.add(k);
    else live.delete(k);
    seen.set(k, sig);
  }
  return live.size ? 10_000 : 30_000;
}
