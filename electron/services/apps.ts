// Installed apps with their icons, and uninstalling one on the user's request. The uninstall
// command always comes from Windows (the app's own registry entry, or its Store package) as
// looked up here; the renderer only names which app.
import { app, nativeImage } from "electron";
import { existsSync } from "node:fs";
import { isAbsolute } from "node:path";
import type { Db } from "../db/database";
import { recordActivity } from "../db/repo";
import { invalid, notFound } from "../lib/errors";
import { splitCommandLine } from "../lib/validate";
import { join } from "node:path";
import { spawn } from "../platform/exec";
import { ps } from "../platform/powershell";

export interface AppEntry {
  id: string;
  name: string;
  version: string | null;
  publisher: string | null;
  installDate: string | null;
  location: string | null;
  sizeBytes: number | null;
  scope: "user" | "machine" | "store";
  icon: string | null;
  canUninstall: boolean;
}

interface Raw {
  k: string;
  n: string;
  v: string;
  pub: string;
  d: string | null;
  loc: string;
  ico: string | null;
  un: string | null;
  q: string | null;
  sz: number;
  s: "machine" | "machine32" | "user" | "store";
}

let cache: { at: number; raw: Map<string, Raw>; list: AppEntry[] } | null = null;
const blank = (s: string | null | undefined) => (s && s.trim() ? s.trim() : null);

/** "C:\x\app.exe,0" / "\"C:\x\app.ico\"" -> a file that exists, or null. */
export function iconPath(s: string | null): string | null {
  const p = blank(s)?.replace(/^"([^"]+)".*$/, "$1").replace(/,\s*-?\d+$/, "").trim();
  return p && isAbsolute(p) && /\.(exe|ico|dll|png)$/i.test(p) && existsSync(p) ? p : null;
}

async function iconOf(r: Raw): Promise<string | null> {
  try {
    if (r.s === "store") {
      if (!r.ico || !existsSync(r.ico)) return null;
      const img = nativeImage.createFromPath(r.ico);
      return img.isEmpty() ? null : img.resize({ width: 32, height: 32, quality: "best" }).toDataURL();
    }
    const p = iconPath(r.ico);
    if (!p) return null;
    const img = /\.png$/i.test(p) ? nativeImage.createFromPath(p) : await app.getFileIcon(p, { size: "normal" });
    return img.isEmpty() ? null : img.toDataURL();
  } catch {
    return null;
  }
}

/** Store apps whose display name is only a package id ("Clipchamp.Clipchamp") get a readable one. */
export function storeName(n: string): string {
  if (/\s/.test(n) || !/^[\w-]+(\.[\w-]+)+$/.test(n)) return n;
  const last = n.split(".").pop()!;
  return last.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2");
}

const idOf = (r: Raw) => `${r.s}:${r.k}`;

export async function list(force = false): Promise<AppEntry[]> {
  if (cache && !force && Date.now() - cache.at < 5 * 60_000) return cache.list;
  const rows = await ps<Raw>("apps_full", {}, 120_000);
  const raw = new Map<string, Raw>();
  const seen = new Set<string>();
  for (const r of rows) {
    const name = blank(r.n);
    if (!name) continue;
    const dup = `${name.toLowerCase()}|${blank(r.v)}`;
    if (seen.has(dup)) continue;
    seen.add(dup);
    raw.set(idOf(r), r);
  }
  const list = await Promise.all(
    [...raw.values()].map(
      async (r): Promise<AppEntry> => ({
        id: idOf(r),
        name: r.s === "store" ? storeName(r.n.trim()) : r.n.trim(),
        version: blank(r.v),
        publisher: r.s === "store" ? null : blank(r.pub),
        installDate: blank(r.d),
        location: blank(r.loc),
        sizeBytes: r.sz > 0 ? r.sz * 1024 : null,
        scope: r.s === "store" ? "store" : r.s === "user" ? "user" : "machine",
        icon: await iconOf(r),
        canUninstall: r.s === "store" || !!blank(r.un) || !!blank(r.q),
      }),
    ),
  );
  list.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));
  cache = { at: Date.now(), raw, list };
  return list;
}

/** Program + arguments from an UninstallString, without a shell. */
export function parseUninstall(cmd: string): { file: string; args: string[] } {
  const s = cmd.trim();
  const msi = /^"?(?:[a-z]:\\[^"]*\\)?msiexec(?:\.exe)?"?\s+\/[ix]\s*(\{[0-9a-f-]{36}\})/i.exec(s);
  if (msi) return { file: join(process.env.SystemRoot ?? "C:\\Windows", "System32", "msiexec.exe"), args: ["/x", msi[1]] };
  let file: string;
  let rest: string;
  if (s.startsWith('"')) {
    const end = s.indexOf('"', 1);
    if (end < 0) throw invalid("The uninstall command is malformed.");
    file = s.slice(1, end);
    rest = s.slice(end + 1);
  } else {
    // Unquoted paths with spaces: take the shortest prefix that ends in .exe.
    const m = /^(.+?\.exe)(\s.*)?$/i.exec(s);
    if (!m) throw invalid("The uninstall command isn't a program ORBIT can run.");
    file = m[1];
    rest = m[2] ?? "";
  }
  if (!isAbsolute(file) || !/\.exe$/i.test(file)) throw invalid("The uninstall command isn't a program ORBIT can run.");
  return { file, args: rest.trim() ? splitCommandLine(rest.trim()) : [] };
}

/** Start the app's own uninstaller (or remove the Store package). Asked for in the UI first. */
export async function uninstall(db: Db, id: string): Promise<{ started: boolean; message: string }> {
  if (!cache) await list();
  const r = cache!.raw.get(id);
  if (!r) throw notFound("That app is no longer in the list. Refresh and try again.");
  const name = r.n.trim();
  if (r.s === "store") {
    await ps("appx_remove", { pkg: r.k }, 180_000);
    cache = null;
    recordActivity(db, { module: "programs", kind: "app_uninstalled", severity: "notice", title: `Uninstalled ${name}`, detail: `Store app ${r.k}` });
    return { started: true, message: `${name} was removed.` };
  }
  const cmd = blank(r.un) ?? blank(r.q);
  if (!cmd) throw invalid(`${name} has no uninstaller registered. Use Windows Settings › Apps.`);
  const { file, args } = parseUninstall(cmd);
  if (!existsSync(file)) throw notFound(`The uninstaller for ${name} is missing (${file}). Use Windows Settings › Apps.`);
  const child = spawn(file, args, { detached: true, stdio: "ignore", windowsHide: false, shell: false });
  child.on("error", () => {});
  child.unref();
  cache = null;
  recordActivity(db, { module: "programs", kind: "app_uninstall_started", severity: "notice", title: `Started uninstalling ${name}`, detail: [file, ...args].join(" ") });
  return { started: true, message: `${name}'s uninstaller is open. Follow its steps to finish.` };
}
