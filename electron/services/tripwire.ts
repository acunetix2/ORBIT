// Ransomware tripwire. When the user turns it on, ORBIT puts one hidden decoy file in Documents,
// Desktop and Pictures and remembers its fingerprint (SHA-256). Nothing legitimate should ever touch
// them; ransomware that encrypts a folder usually does, early. If a decoy's contents change or it
// disappears, ORBIT raises a critical alert and names the programs writing hardest to disk right then
// as likely suspects. It never ends a program by itself. Turning it off deletes the decoys.
import { createHash, randomBytes } from "node:crypto";
import { existsSync, readFileSync, unlinkSync, watch, writeFileSync, type FSWatcher } from "node:fs";
import { basename, dirname, join } from "node:path";
import { execFile } from "node:child_process";
import type { Db } from "../db/database";
import { recordActivity } from "../db/repo";
import { ps } from "../platform/powershell";

export const DECOY_NAME = "!ORBIT-tripwire (do not open).docx";

export interface TripwireFile {
  path: string;
  folder: string;
  ok: boolean;
  createdAt: string;
}

export interface Suspect {
  pid: number;
  name: string;
  path: string | null;
  writtenBytes: number;
}

export interface TripwireAlert {
  at: string;
  path: string;
  what: "changed" | "deleted";
  suspects: Suspect[];
}

export interface TripwireStatus {
  enabled: boolean;
  files: TripwireFile[];
  lastAlert: TripwireAlert | null;
  checkedAt: string | null;
}

let watchers: FSWatcher[] = [];
let lastAlert: TripwireAlert | null = null;
let checkedAt: string | null = null;
let alerting = false;
let onAlert: (a: TripwireAlert) => void = () => {};

const sha = (b: Buffer) => createHash("sha256").update(b).digest("hex");

/** Decoy contents: a short note (in case someone opens it) and random bytes, so every decoy is unique. */
export function decoyBytes(): Buffer {
  const note = Buffer.from("ORBIT ransomware tripwire. This hidden file is a decoy: if anything changes it, ORBIT warns you. Leave it as it is; turn the tripwire off in ORBIT to remove it.\r\n");
  return Buffer.concat([note, randomBytes(4096)]);
}

const rows = (db: Db) => db.all<{ path: string; sha256: string; created_at: string }>("SELECT path, sha256, created_at FROM tripwire_file ORDER BY path");

function hide(path: string, on: boolean) {
  const attrib = join(process.env.SystemRoot ?? "C:\\Windows", "System32", "attrib.exe");
  return new Promise<void>((resolve) => execFile(attrib, [on ? "+h" : "-h", path], { windowsHide: true, timeout: 10_000 }, () => resolve()));
}

/** Put a decoy in each folder (skipping ones that don't exist) and start watching. */
export async function enable(db: Db, folders: string[]): Promise<TripwireStatus> {
  for (const folder of folders) {
    if (!folder || !existsSync(folder)) continue;
    const path = join(folder, DECOY_NAME);
    if (existsSync(path)) await hide(path, false);
    const bytes = decoyBytes();
    writeFileSync(path, bytes);
    await hide(path, true);
    db.run("INSERT INTO tripwire_file (path, sha256, created_at) VALUES (?, ?, ?) ON CONFLICT(path) DO UPDATE SET sha256 = excluded.sha256, created_at = excluded.created_at", path, sha(bytes), new Date().toISOString());
  }
  recordActivity(db, { module: "security", kind: "tripwire_on", severity: "notice", title: "Ransomware tripwire turned on", detail: rows(db).map((r) => r.path).join("\n") });
  start(db);
  return status(db, true);
}

/** Stop watching and delete the decoys ORBIT made (only files whose fingerprint still matches). */
export async function disable(db: Db): Promise<TripwireStatus> {
  stop();
  for (const r of rows(db)) {
    try {
      if (existsSync(r.path) && sha(readFileSync(r.path)) === r.sha256) {
        await hide(r.path, false);
        unlinkSync(r.path);
      }
    } catch {
      /* leave it; it's harmless */
    }
  }
  db.run("DELETE FROM tripwire_file");
  recordActivity(db, { module: "security", kind: "tripwire_off", severity: "info", title: "Ransomware tripwire turned off; decoys removed" });
  return status(db, false);
}

export function status(db: Db, enabled: boolean): TripwireStatus {
  return {
    enabled,
    files: rows(db).map((r) => ({ path: r.path, folder: basename(dirname(r.path)), ok: intact(r.path, r.sha256) === null, createdAt: r.created_at })),
    lastAlert,
    checkedAt,
  };
}

/** null when the decoy is untouched, otherwise what happened to it. */
function intact(path: string, want: string): "changed" | "deleted" | null {
  if (!existsSync(path)) return "deleted";
  try {
    return sha(readFileSync(path)) === want ? null : "changed";
  } catch {
    // Locked exclusively by something (an encryptor mid-write, or a scanner): look again shortly.
    return null;
  }
}

/** Programs that wrote the most in the last ~2 seconds. */
export async function writers(): Promise<Suspect[]> {
  type Row = { id: number; n: string; x: string | null; w: number };
  const a = await ps<Row>("proc_io", {}, 20_000);
  await new Promise((r) => setTimeout(r, 2000));
  const b = await ps<Row>("proc_io", {}, 20_000);
  const before = new Map(a.map((r) => [r.id, r.w]));
  return b
    .map((r) => ({ pid: r.id, name: r.n, path: r.x || null, writtenBytes: Math.max(0, r.w - (before.get(r.id) ?? r.w)) }))
    .filter((s) => s.writtenBytes > 64 * 1024 && s.pid > 4)
    .sort((x, y) => y.writtenBytes - x.writtenBytes)
    .slice(0, 5);
}

/** Check every decoy now; raise one alert for the first one found tampered. */
export async function check(db: Db): Promise<TripwireAlert | null> {
  checkedAt = new Date().toISOString();
  if (alerting) return null;
  for (const r of rows(db)) {
    const what = intact(r.path, r.sha256);
    if (!what) continue;
    alerting = true;
    try {
      const suspects = await writers().catch(() => []);
      const alert: TripwireAlert = { at: new Date().toISOString(), path: r.path, what, suspects };
      lastAlert = alert;
      recordActivity(db, {
        module: "security",
        kind: "tripwire_alert",
        severity: "critical",
        title: `Ransomware tripwire: a decoy file was ${what}`,
        detail: `${r.path}\nWriting most right now: ${suspects.map((s) => `${s.name} (pid ${s.pid})`).join(", ") || "nothing stood out"}`,
      });
      // Re-arm with a fresh decoy so a second hit is caught too.
      try {
        if (existsSync(r.path)) await hide(r.path, false);
        const bytes = decoyBytes();
        writeFileSync(r.path, bytes);
        await hide(r.path, true);
        db.run("UPDATE tripwire_file SET sha256 = ? WHERE path = ?", sha(bytes), r.path);
      } catch {
        /* the folder may be locked; the next check retries */
      }
      onAlert(alert);
      return alert;
    } finally {
      alerting = false;
    }
  }
  return null;
}

/** Who to tell when a decoy is hit (the samplers: notification + open the page). */
export function onTripped(fn: (a: TripwireAlert) => void) {
  onAlert = fn;
}

export function start(db: Db) {
  stop();
  const dirs = [...new Set(rows(db).map((r) => dirname(r.path)))];
  for (const d of dirs) {
    try {
      const w = watch(d, { persistent: false }, (_e, f) => {
        if (f && String(f).toLowerCase() === DECOY_NAME.toLowerCase()) setTimeout(() => void check(db), 300);
      });
      w.on("error", () => {});
      watchers.push(w);
    } catch {
      /* the periodic check still covers it */
    }
  }
}

export function stop() {
  watchers.forEach((w) => w.close());
  watchers = [];
}

export function _reset() {
  lastAlert = null;
  checkedAt = null;
  alerting = false;
}
