// Protection: Windows' own security status (antivirus, firewall, encryption, boot and code
// integrity) read with standard user rights, plus restore points. Nothing here changes a security
// setting: fixes open the matching Windows Security or Settings page.
import type { Db } from "../db/database";
import * as repo from "../db/repo";
import { AppError, invalid } from "../lib/errors";
import { runElevated } from "../platform/elevate";
import { SYS } from "../platform/exec";
import { ps } from "../platform/powershell";
import { RESTORE_POINT_SCRIPT } from "../platform/scripts-protect";
import { isElevated } from "./system";

export type CheckState = "ok" | "warn" | "bad" | "unknown";

export interface ProtectionCheck {
  id: string;
  title: string;
  state: CheckState;
  value: string;
  detail: string | null;
  /** A Windows page that shows or changes this setting (see open_system_tool). */
  fix: string | null;
}

export interface ProtectionStatus {
  observedAt: string;
  score: { ok: number; total: number };
  checks: ProtectionCheck[];
  antivirus: { name: string; on: boolean; upToDate: boolean }[];
  firewall: { name: string; on: boolean }[];
  drives: { drive: string; state: string; protected: boolean | null }[];
}

export interface RawProtection {
  defender: { service: boolean; av: boolean; rt: boolean; behavior: boolean; tamper: boolean; mode: string; sig: string | null; quick: string | null; full: string | null } | null;
  av: { n: string; s: number }[];
  firewall: { n: string; on: boolean }[];
  bitlocker: { d: string; s: number | null }[];
  secureBoot: number | null;
  uac: number | null;
  hvci: number | null;
  sac: number | null;
}

/** Security Center's productState: bit 0x1000 = on, bit 0x10 = definitions out of date. */
export function decodeProductState(s: number): { on: boolean; upToDate: boolean } {
  return { on: (s & 0x1000) !== 0, upToDate: (s & 0x10) === 0 };
}

/** Explorer's System.Volume.BitLockerProtection values. */
export function bitlockerLabel(v: number | null): { state: string; protected: boolean | null } {
  switch (v) {
    case 1:
      return { state: "On", protected: true };
    case 2:
      return { state: "Off", protected: false };
    case 3:
      return { state: "Encrypting", protected: false };
    case 4:
      return { state: "Decrypting", protected: false };
    case 5:
      return { state: "Suspended", protected: false };
    case 6:
      return { state: "On (locked)", protected: true };
    default:
      return { state: "Not available", protected: null };
  }
}

const DAY = 86_400_000;
const ago = (iso: string | null, now: number) => (iso ? Math.max(0, (now - Date.parse(iso)) / DAY) : null);
const days = (d: number) => (d < 1 ? "today" : d < 2 ? "1 day ago" : `${Math.floor(d)} days ago`);

/** Turn raw readings into checks. Pure, so it is unit-tested without Windows. */
export function assess(r: RawProtection, now = Date.now()): ProtectionStatus {
  const checks: ProtectionCheck[] = [];
  const avs = r.av.map((a) => ({ name: a.n, ...decodeProductState(a.s) }));
  const activeAv = avs.find((a) => a.on);
  const d = r.defender;
  const defenderActive = !!d && d.av && !/passive|edr/i.test(d.mode);

  checks.push({
    id: "antivirus",
    title: "Antivirus",
    state: activeAv ? "ok" : avs.length || d ? "bad" : "unknown",
    value: activeAv ? activeAv.name : avs.length || d ? "Off" : "Not reported",
    detail: activeAv ? null : "No antivirus is turned on.",
    fix: "virus-protection",
  });

  if (defenderActive && d) {
    checks.push({ id: "realtime", title: "Real-time protection", state: d.rt ? "ok" : "bad", value: d.rt ? "On" : "Off", detail: d.rt ? null : "Files aren't scanned as they open.", fix: "virus-protection" });
    const sigAge = ago(d.sig, now);
    checks.push({
      id: "definitions",
      title: "Virus definitions",
      state: sigAge == null ? "unknown" : sigAge > 7 ? "bad" : sigAge > 3 ? "warn" : "ok",
      value: sigAge == null ? "Unknown" : `Updated ${days(sigAge)}`,
      detail: sigAge != null && sigAge > 3 ? "Run Windows Update to get new definitions." : null,
      fix: "windows-update",
    });
    checks.push({ id: "tamper", title: "Tamper protection", state: d.tamper ? "ok" : "warn", value: d.tamper ? "On" : "Off", detail: d.tamper ? null : "Other programs can turn Defender off.", fix: "virus-protection" });
    const scans = [ago(d.quick, now), ago(d.full, now)].filter((x): x is number => x != null);
    const lastScan = scans.length ? Math.min(...scans) : null;
    checks.push({
      id: "scan",
      title: "Last scan",
      state: lastScan == null ? "warn" : lastScan > 14 ? "warn" : "ok",
      value: lastScan == null ? "Never" : days(lastScan),
      detail: lastScan == null || lastScan > 14 ? "Run a quick scan in Windows Security." : null,
      fix: "virus-protection",
    });
  } else if (avs.some((a) => a.on && !a.upToDate)) {
    checks.push({ id: "definitions", title: "Virus definitions", state: "bad", value: "Out of date", detail: "Open your antivirus and update it.", fix: null });
  }

  const fw = r.firewall.map((f) => ({ name: f.n, on: f.on }));
  const fwOff = fw.filter((f) => !f.on);
  checks.push({
    id: "firewall",
    title: "Firewall",
    state: !fw.length ? "unknown" : fwOff.length ? "bad" : "ok",
    value: !fw.length ? "Not reported" : fwOff.length ? `Off for ${fwOff.map((f) => f.name).join(", ")}` : "On for all networks",
    detail: null,
    fix: "firewall",
  });

  const drives = r.bitlocker.map((b) => ({ drive: b.d, ...bitlockerLabel(b.s) }));
  const sys = drives.find((x) => /^c:/i.test(x.drive)) ?? drives[0];
  checks.push({
    id: "encryption",
    title: "Drive encryption",
    state: !sys || sys.protected == null ? "unknown" : sys.protected ? "ok" : "warn",
    value: !sys ? "Not reported" : `${sys.drive} ${sys.state}`,
    detail: sys && sys.protected === false ? "A lost or stolen PC can be read without your password." : sys?.protected == null ? "This edition of Windows or this drive may not support BitLocker." : null,
    fix: "device-encryption",
  });

  const flag = (id: string, title: string, v: number | null, offState: CheckState, detail: string, fix: string | null) =>
    checks.push({ id, title, state: v == null ? "unknown" : v === 1 ? "ok" : offState, value: v == null ? "Not reported" : v === 1 ? "On" : "Off", detail: v === 1 || v == null ? null : detail, fix });
  flag("secureboot", "Secure Boot", r.secureBoot, "warn", "Boot-level malware can load before Windows.", null);
  flag("uac", "User Account Control", r.uac, "bad", "Programs can make system changes without asking.", null);
  flag("hvci", "Memory integrity", r.hvci, "warn", "Turn it on in Windows Security › Device security › Core isolation.", "device-security");
  checks.push({
    id: "sac",
    title: "Smart App Control",
    state: r.sac === 1 ? "ok" : r.sac === 2 ? "ok" : "unknown",
    value: r.sac === 1 ? "On" : r.sac === 2 ? "Evaluation" : r.sac === 0 ? "Off" : "Not reported",
    detail: null,
    fix: "app-browser",
  });

  const scored = checks.filter((c) => c.state !== "unknown");
  return {
    observedAt: new Date(now).toISOString(),
    score: { ok: scored.filter((c) => c.state === "ok").length, total: scored.length },
    checks,
    antivirus: avs,
    firewall: fw,
    drives,
  };
}

// Defender's status query alone takes several seconds (much longer on a busy PC), so readings are
// cached for a minute and concurrent requests share one query.
let cached: { at: number; value: ProtectionStatus } | null = null;
let inflight: Promise<ProtectionStatus> | null = null;

export function status(): Promise<ProtectionStatus> {
  if (cached && Date.now() - cached.at < 60_000) return Promise.resolve(cached.value);
  inflight ??= (async () => {
    try {
      const [raw] = await ps<RawProtection>("protection_status", {}, 120_000);
      if (!raw) throw new AppError("unavailable", "Windows didn't return its security status.");
      const value = assess({ ...raw, av: raw.av ?? [], firewall: raw.firewall ?? [], bitlocker: raw.bitlocker ?? [] });
      cached = { at: Date.now(), value };
      return value;
    } finally {
      inflight = null;
    }
  })();
  return inflight;
}

// ------------------------------------------------------------ restore points

export interface RestorePoint {
  id: number;
  description: string;
  createdAt: string;
  type: number;
}

export async function restorePoints(): Promise<{ visible: boolean; points: RestorePoint[] }> {
  if (!(await isElevated())) return { visible: false, points: [] };
  const rows = await ps<{ n: number; d: string; t: number; at: string }>("restore_points", {}, 30_000).catch((e: AppError) => {
    if (e.kind === "permission_denied") return null;
    throw e;
  });
  if (!rows) return { visible: false, points: [] };
  return { visible: true, points: rows.map((r) => ({ id: r.n, description: r.d, createdAt: r.at, type: r.t })).sort((a, b) => b.createdAt.localeCompare(a.createdAt)) };
}

export const REASONS = {
  manual: "ORBIT: Manual restore point",
  cleanup: "ORBIT: Before cleanup",
  uninstall: "ORBIT: Before uninstall",
  driver: "ORBIT: Before driver update",
  fix: "ORBIT: Before quick fix",
  app_update: "ORBIT: Before app update",
} as const;
export type RestoreReason = keyof typeof REASONS;

export interface RestoreResult {
  created: boolean;
  /** Windows made one in the last 24 hours, so it skipped this one. A recent point still exists. */
  skippedRecent: boolean;
  message: string;
}

/** Create a restore point (one administrator prompt). */
export async function createRestorePoint(db: Db, reason: RestoreReason): Promise<RestoreResult> {
  const desc = REASONS[reason];
  if (!desc) throw invalid("Unknown restore point reason");
  const encoded = Buffer.from(RESTORE_POINT_SCRIPT.replace("__ORBIT_RP_DESC__", desc), "utf16le").toString("base64");
  const code = await runElevated(SYS.powershell, `-NoProfile -NonInteractive -ExecutionPolicy Bypass -EncodedCommand ${encoded}`, { wait: true, hidden: true });
  if (code === 5) throw new AppError("unavailable", "System Protection is off for the system drive, so Windows can't make restore points. Turn it on in System Properties › System Protection.");
  if (code !== 0 && code !== 4) throw new AppError("unavailable", `Windows couldn't create a restore point (code ${code}).`);
  const r: RestoreResult =
    code === 0
      ? { created: true, skippedRecent: false, message: "Restore point created." }
      : { created: false, skippedRecent: true, message: "Windows already made a restore point in the last 24 hours, so it kept that one." };
  repo.recordActivity(db, { module: "protection", kind: "restore_point", severity: "notice", title: r.created ? `Created a restore point (${desc.replace("ORBIT: ", "").toLowerCase()})` : "Restore point skipped: one from the last 24 hours exists", detail: desc });
  return r;
}

/**
 * Called before ORBIT changes the system (cleanup, uninstall, driver install, quick fix) when the
 * "Restore point before changes" setting is on. Throws if a point couldn't be made, so nothing
 * changes without the safety net the user asked for.
 */
export async function beforeChange(db: Db, reason: RestoreReason): Promise<void> {
  if (repo.getSetting<boolean>(db, "protection.restoreBeforeChanges") !== true) return;
  try {
    await createRestorePoint(db, reason);
  } catch (e) {
    const err = e as AppError;
    throw new AppError(err.kind ?? "unavailable", `No restore point was made, so nothing was changed. ${err.message} To go ahead without one, turn off "Restore point before changes" on the Protection page.`);
  }
}
