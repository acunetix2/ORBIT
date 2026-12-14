// Shared by the Setup wizard and ORBIT's own uninstaller: where ORBIT is registered and how.
import { execFile } from "node:child_process";
import { join } from "node:path";

export const APP_ID = "com.orbit.desktop";
export const UNINSTALL_KEY = "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\ORBIT";
/** Written by Setup next to ORBIT.exe, applied (and deleted) by ORBIT on its first start. */
export const OPTIONS_FILE = "install-options.json";

export interface InstallOptions {
  runInBackground: boolean;
  startAtLogin: boolean;
}

const sys32 = join(process.env.SystemRoot ?? "C:\\Windows", "System32");

/** Runs a System32 tool with an argument array (no shell), resolving stdout. */
export function sysTool(exe: "reg.exe" | "tasklist.exe" | "taskkill.exe", args: string[]): Promise<string> {
  return new Promise((resolve, reject) =>
    execFile(join(sys32, exe), args, { windowsHide: true, timeout: 15_000 }, (err, out) => (err ? reject(err) : resolve(String(out)))),
  );
}

export function shortcutPaths(appData: string, desktop: string) {
  return {
    startMenu: join(appData, "Microsoft", "Windows", "Start Menu", "Programs", "ORBIT.lnk"),
    desktop: join(desktop, "ORBIT.lnk"),
  };
}

/** Reads a value from ORBIT's uninstall key, or null when ORBIT isn't installed. */
export async function readInstallValue(name: string): Promise<string | null> {
  try {
    const out = await sysTool("reg.exe", ["query", UNINSTALL_KEY, "/v", name]);
    const m = out.match(new RegExp(`${name}\\s+REG_\\w+\\s+(.+)`));
    return m ? m[1].trim() : null;
  } catch {
    return null;
  }
}

/** Characters that would break a quoted path in the uninstall command or a shortcut. */
export const UNSAFE_PATH = /["%<>|?*\r\n]/;
