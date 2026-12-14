// Driver updates offered by Windows Update for this PC. The search runs automatically in the
// background (it takes about a minute) and never installs anything; installing one update is a
// user action that goes through Windows' UAC prompt and the Windows Update agent itself.
import { invalid } from "../lib/errors";
import { runElevated } from "../platform/elevate";
import { SYS } from "../platform/exec";
import { psOnce } from "../platform/powershell";
import { DRIVER_UPDATE_INSTALL_SCRIPT, DRIVER_UPDATE_SEARCH_SCRIPT } from "../platform/scripts";

export type UpdateAdvice = "recommended" | "optional" | "caution";

export interface DriverUpdate {
  id: string;
  title: string;
  driverClass: string;
  driverDate: string | null;
  model: string;
  manufacturer: string;
  provider: string;
  sizeBytes: number;
  mayNeedRestart: boolean;
  description: string;
  advice: UpdateAdvice;
  reason: string;
}

export interface DriverUpdateScan {
  state: "idle" | "searching" | "done" | "error";
  checkedAt: string | null;
  updates: DriverUpdate[];
  error: string | null;
}

interface Raw {
  id: string;
  title: string;
  cls: string;
  date: string | null;
  model: string;
  mfr: string;
  provider: string;
  size: number;
  reboot: number;
  desc: string;
}

const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * How to present an offered update. Firmware can't be rolled back like a driver, so it is always
 * "caution". Very old packages (or the 1968 placeholder date) are usually generic drivers that
 * Windows offers for hardware that already works: only worth installing to fix a problem.
 */
export function advise(r: Pick<Raw, "cls" | "date" | "title">, now = new Date()): { advice: UpdateAdvice; reason: string } {
  if (/firmware/i.test(r.cls) || /firmware|bios/i.test(r.title))
    return { advice: "caution", reason: "Firmware update: install only from a reliable power source and only if you need it. Firmware can't be rolled back like a driver." };
  const t = r.date ? Date.parse(r.date) : NaN;
  if (!Number.isFinite(t) || new Date(t).getFullYear() < 2000)
    return { advice: "optional", reason: "No real release date. Usually a generic package; install only if this device has a problem." };
  const years = (now.getTime() - t) / (365.25 * 86400_000);
  if (years > 3) return { advice: "optional", reason: `Released ${Math.floor(years)} years ago. Install only if this device has a problem.` };
  return { advice: "recommended", reason: "Recent driver from the device maker, offered by Windows Update." };
}

export function parse(json: string, now = new Date()): DriverUpdate[] {
  let raw: unknown;
  try {
    raw = JSON.parse(json.trim() || "[]");
  } catch {
    return [];
  }
  const rows = (Array.isArray(raw) ? raw : raw ? [raw] : []) as Raw[];
  return rows
    .filter((r) => r && typeof r.id === "string" && GUID.test(r.id) && typeof r.title === "string")
    .map((r) => ({
      id: r.id,
      title: r.title,
      driverClass: r.cls || "Other",
      driverDate: r.date && !r.date.startsWith("1968") ? r.date : null,
      model: r.model || "",
      manufacturer: r.mfr || "",
      provider: r.provider || "",
      sizeBytes: Number(r.size) || 0,
      mayNeedRestart: Number(r.reboot) > 0,
      description: r.desc || "",
      ...advise(r, now),
    }))
    .sort((a, b) => ["recommended", "caution", "optional"].indexOf(a.advice) - ["recommended", "caution", "optional"].indexOf(b.advice) || (b.driverDate ?? "").localeCompare(a.driverDate ?? ""));
}

let scan: DriverUpdateScan = { state: "idle", checkedAt: null, updates: [], error: null };
let running: Promise<DriverUpdateScan> | null = null;

export const current = () => scan;

/** Search Windows Update (deduplicated; at most one search at a time). */
export function check(): Promise<DriverUpdateScan> {
  if (running) return running;
  scan = { ...scan, state: "searching", error: null };
  running = psOnce(DRIVER_UPDATE_SEARCH_SCRIPT, 5 * 60_000)
    .then((out) => (scan = { state: "done", checkedAt: new Date().toISOString(), updates: parse(out), error: null }))
    .catch((e: Error) => (scan = { ...scan, state: "error", checkedAt: new Date().toISOString(), error: e.message }))
    .finally(() => (running = null));
  return running;
}

export interface InstallResult {
  ok: boolean;
  restartRequired: boolean;
  exitCode: number;
  message: string;
}

export async function install(id: string): Promise<InstallResult> {
  if (!GUID.test(id)) throw invalid("Not a Windows Update id");
  const u = scan.updates.find((x) => x.id === id);
  if (!u) throw invalid("That update is no longer offered. Check again.");
  const script = DRIVER_UPDATE_INSTALL_SCRIPT.replace("__ORBIT_UPDATE_ID__", id.toLowerCase());
  const encoded = Buffer.from(script, "utf16le").toString("base64");
  const code = await runElevated(SYS.powershell, `-NoProfile -NonInteractive -ExecutionPolicy Bypass -EncodedCommand ${encoded}`, { wait: true, hidden: true });
  const ok = code === 0 || code === 3010;
  if (ok) scan = { ...scan, updates: scan.updates.filter((x) => x.id !== id) };
  return {
    ok,
    restartRequired: code === 3010,
    exitCode: code,
    message:
      code === 0
        ? `Installed ${u.title}.`
        : code === 3010
          ? `Installed ${u.title}. Restart Windows to finish.`
          : code === 2
            ? "Windows Update no longer offers this update."
            : code >= 20 && code < 30
              ? "The download from Windows Update failed. Check the connection and try again."
              : `Windows Update could not install it (code ${code}). Nothing else was changed.`,
  };
}
