// Battery optimization: read and (only when the user asks) change the Windows power mode,
// screen-off and sleep timeouts, and display brightness. Every change is a documented Windows
// API or powercfg switch, confirmed in the UI and recorded in Activity History by the caller.
import { execFile } from "node:child_process";
import { invalid, unavailable } from "../lib/errors";
import { SYS } from "../platform/exec";
import { ps } from "../platform/powershell";

export type PowerMode = "efficiency" | "balanced" | "performance";

/** Windows 10/11 power-mode overlay GUIDs (the Settings › Power "Power mode" slider). */
export const MODE_GUID: Record<PowerMode, string> = {
  efficiency: "961cc777-2547-4f9d-8174-7d86181b8a7a",
  balanced: "00000000-0000-0000-0000-000000000000",
  performance: "ded574b5-45a0-4f42-8737-46345c09c238",
};
export const MODE_LABEL: Record<PowerMode, string> = { efficiency: "Best power efficiency", balanced: "Balanced", performance: "Best performance" };

export type TimeoutKind = "screen" | "sleep";
export type PowerSource = "ac" | "dc";

export interface PowerStatus {
  mode: PowerMode | null;
  onAc: boolean;
  energySaver: boolean;
  brightness: number | null;
  /** Minutes; 0 = never. */
  timeouts: Record<TimeoutKind, Record<PowerSource, number | null>>;
}

function powercfg(args: string[]): Promise<string> {
  return new Promise((resolve, reject) =>
    execFile(SYS.powercfg, args, { windowsHide: true, timeout: 15_000 }, (err, out, errOut) => {
      if (err) reject(unavailable(String(errOut || out || err.message).trim().split(/\r?\n/)[0] || "powercfg failed"));
      else resolve(String(out));
    }),
  );
}

/** powercfg /query prints the setting's range first and then the AC and DC values: the last two hex numbers. */
export function parseAcDc(text: string): { ac: number | null; dc: number | null } {
  const hex = [...text.matchAll(/0x([0-9a-f]{8})/gi)].map((m) => parseInt(m[1], 16));
  if (hex.length < 2) return { ac: null, dc: null };
  return { ac: hex[hex.length - 2], dc: hex[hex.length - 1] };
}

const QUERY: Record<TimeoutKind, string[]> = {
  screen: ["/query", "SCHEME_CURRENT", "SUB_VIDEO", "VIDEOIDLE"],
  sleep: ["/query", "SCHEME_CURRENT", "SUB_SLEEP", "STANDBYIDLE"],
};

export async function status(): Promise<PowerStatus> {
  const [[r], screen, sleep] = await Promise.all([
    ps<{ overlay: string | null; ac: number; saver: number; brightness: number | null }>("power_status", {}, 30_000),
    powercfg(QUERY.screen).then(parseAcDc).catch(() => ({ ac: null, dc: null })),
    powercfg(QUERY.sleep).then(parseAcDc).catch(() => ({ ac: null, dc: null })),
  ]);
  const overlay = (r?.overlay ?? "").toLowerCase();
  const mode = (Object.keys(MODE_GUID) as PowerMode[]).find((m) => MODE_GUID[m] === overlay) ?? null;
  const mins = (s: number | null) => (s == null ? null : Math.round(s / 60));
  return {
    mode,
    onAc: r?.ac === 1,
    energySaver: r?.saver === 1,
    brightness: typeof r?.brightness === "number" ? r.brightness : null,
    timeouts: {
      screen: { ac: mins(screen.ac), dc: mins(screen.dc) },
      sleep: { ac: mins(sleep.ac), dc: mins(sleep.dc) },
    },
  };
}

export async function setMode(mode: PowerMode) {
  if (!(mode in MODE_GUID)) throw invalid("Unknown power mode");
  await ps("power_set_mode", { guid: MODE_GUID[mode] }, 30_000);
}

export async function setTimeoutMins(kind: TimeoutKind, source: PowerSource, minutes: number) {
  if (!Number.isInteger(minutes) || minutes < 0 || minutes > 300) throw invalid("Minutes must be 0 (never) to 300");
  const setting = `${kind === "screen" ? "monitor" : "standby"}-timeout-${source}`;
  await powercfg(["/change", setting, String(minutes)]);
}

export async function setBrightness(level: number) {
  if (!Number.isInteger(level) || level < 0 || level > 100) throw invalid("Brightness must be 0-100");
  await ps("brightness_set", { level }, 30_000);
}
