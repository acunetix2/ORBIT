// Driver health from Windows Plug and Play: installed drivers (Win32_PnPSignedDriver) joined
// with devices Windows reports a problem for (Win32_PnPEntity.ConfigManagerErrorCode).
// Read-only. ORBIT never installs, updates, rolls back or removes drivers.
import { ps } from "../platform/powershell";

export type DriverHealth = "problem" | "attention" | "ok" | "info";

export interface DriverRecord {
  deviceId: string;
  deviceName: string;
  deviceClass: string | null;
  provider: string | null;
  manufacturer: string | null;
  version: string | null;
  date: string | null;
  signed: boolean | null;
  signer: string | null;
  inf: string | null;
  problemCode: number;
  problem: string | null;
  advice: string | null;
  hasDriver: boolean;
  health: DriverHealth;
  reasons: string[];
}

/** Device Manager problem codes (CM_PROB_*) in plain language, with what the user can do. */
export const PROBLEM_CODES: Record<number, { text: string; advice: string; health: DriverHealth }> = {
  1: { text: "Not configured correctly (code 1)", advice: "Update or reinstall the driver from the device manufacturer.", health: "problem" },
  3: { text: "Driver may be corrupted, or the system is low on memory (code 3)", advice: "Restart, then reinstall the driver if the problem remains.", health: "problem" },
  10: { text: "Device cannot start (code 10)", advice: "Install the latest driver from the manufacturer or Windows Update optional updates.", health: "problem" },
  12: { text: "Not enough free resources (code 12)", advice: "Usually a conflict with another device. Check firmware (BIOS/UEFI) settings or contact the manufacturer.", health: "problem" },
  14: { text: "Needs a restart (code 14)", advice: "Restart the computer.", health: "attention" },
  18: { text: "Drivers need reinstalling (code 18)", advice: "Reinstall the driver in Device Manager (Update driver).", health: "problem" },
  19: { text: "Configuration in the registry is incomplete or damaged (code 19)", advice: "Uninstall the device in Device Manager and restart so Windows reinstalls it.", health: "problem" },
  21: { text: "Windows is removing this device (code 21)", advice: "Wait a moment, then refresh. Restart if it persists.", health: "attention" },
  22: { text: "Disabled (code 22)", advice: "The device was disabled on purpose. Enable it in Device Manager if you need it.", health: "info" },
  24: { text: "Not present, not working, or missing drivers (code 24)", advice: "Reconnect the device, or reinstall its driver.", health: "attention" },
  28: { text: "No driver installed (code 28)", advice: "Install the driver from the PC or device manufacturer's support site, or check Windows Update > Advanced options > Optional updates.", health: "problem" },
  29: { text: "Disabled by firmware (code 29)", advice: "Enable the device in the BIOS/UEFI settings if you need it.", health: "info" },
  31: { text: "Not working properly (code 31)", advice: "Update or reinstall the driver.", health: "problem" },
  32: { text: "Driver service is disabled (code 32)", advice: "Reinstall the driver. The start type of its service was changed.", health: "problem" },
  37: { text: "Driver failed to initialise (code 37)", advice: "Reinstall the driver or get a newer version from the manufacturer.", health: "problem" },
  39: { text: "Driver is corrupted or missing (code 39)", advice: "Uninstall the device in Device Manager and reinstall its driver.", health: "problem" },
  41: { text: "Driver loaded but the hardware wasn't found (code 41)", advice: "Reconnect the hardware or reinstall the driver.", health: "problem" },
  43: { text: "Windows stopped the device because it reported problems (code 43)", advice: "Unplug and reconnect it, try another port or cable, and update the driver. Persistent code 43 often means faulty hardware.", health: "problem" },
  45: { text: "Not currently connected (code 45)", advice: "Nothing to do unless you expected it to be connected.", health: "info" },
  47: { text: "Prepared for safe removal (code 47)", advice: "Unplug and reconnect the device to use it again.", health: "info" },
  48: { text: "Blocked because of known compatibility issues (code 48)", advice: "Get an updated driver from the manufacturer.", health: "problem" },
  52: { text: "Driver signature can't be verified (code 52)", advice: "Install a signed driver from the manufacturer. Unsigned drivers are a security risk.", health: "problem" },
};

const OLD_YEARS = 6;
const MS_PROVIDER = /^microsoft$/i;

interface Raw { id: string; name: string; cls: string; provider: string | null; mfr: string; version: string | null; date: string | null; signed: boolean | null; signer: string | null; inf: string | null; code: number; hasDriver: boolean }

export function classify(r: Raw, now = new Date()): DriverRecord {
  const reasons: string[] = [];
  let health: DriverHealth = "ok";
  const known = PROBLEM_CODES[r.code];
  if (r.code) {
    health = known?.health ?? "problem";
    reasons.push(known?.text ?? `Windows reports problem code ${r.code}`);
  }
  if (r.signed === false) {
    health = "problem";
    reasons.push("Driver is not digitally signed");
  }
  // Inbox Microsoft drivers carry a fixed 2006 date, so age is only meaningful for vendor drivers.
  // Some vendors (e.g. Intel chipset INFs) also use placeholder dates such as 1968; ignore pre-2000 dates.
  if (r.date && r.date >= "2000" && r.provider && !MS_PROVIDER.test(r.provider) && health === "ok") {
    const age = (now.getTime() - new Date(r.date).getTime()) / (365.25 * 86400_000);
    if (age > OLD_YEARS) {
      health = "attention";
      reasons.push(`Vendor driver dated ${r.date} (over ${OLD_YEARS} years old). Older isn't necessarily broken, but the manufacturer may have a newer one.`);
    }
  }
  const s = (v: string | null | undefined) => (v && v.trim() ? v.trim() : null);
  return {
    deviceId: r.id,
    deviceName: s(r.name) ?? (r.code ? "Unknown device" : "Unnamed device"),
    deviceClass: s(r.cls),
    provider: s(r.provider),
    manufacturer: s(r.mfr),
    version: s(r.version),
    date: s(r.date),
    signed: r.signed,
    signer: s(r.signer),
    inf: s(r.inf),
    problemCode: r.code,
    problem: r.code ? known?.text ?? `Problem code ${r.code}` : null,
    advice: r.code ? known?.advice ?? "Open the device in Device Manager for details." : r.signed === false ? "Prefer a signed driver from the manufacturer." : null,
    hasDriver: r.hasDriver,
    health,
    reasons,
  };
}

let cache: { at: number; rows: DriverRecord[] } | null = null;

export async function scan(force = false): Promise<{ scannedAt: string; drivers: DriverRecord[] }> {
  if (!force && cache && Date.now() - cache.at < 5 * 60_000) return { scannedAt: new Date(cache.at).toISOString(), drivers: cache.rows };
  const raw = await ps<Raw>("drivers", undefined, 60_000);
  const rows = raw.map((r) => classify(r));
  cache = { at: Date.now(), rows };
  return { scannedAt: new Date(cache.at).toISOString(), drivers: rows };
}
