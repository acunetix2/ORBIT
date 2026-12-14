// Boot history and startup apps. Boot times come from the Windows event logs (exact when ORBIT
// runs as administrator, otherwise "start to sign-in" from the System log). Startup apps come
// from the Run keys and Startup folders; turning one off uses the same StartupApproved switch as
// Task Manager, only when the user asks, and is logged.
import type { Db } from "../db/database";
import { recordActivity } from "../db/repo";
import { denied, invalid } from "../lib/errors";
import { stableId } from "../lib/parsers";
import { ps } from "../platform/powershell";
import { isElevated } from "./system";

type Row =
  | { t: "start" | "logon"; at: string }
  | { t: "diag"; at: string; start: string | null; boot: number; main: number; post: number }
  | { t: "slow"; at: string; id: number; name: string; file: string; total: number; degr: number };

export interface BootRecord {
  bootAt: string;
  /** OS start to user sign-in (includes time spent at the lock screen). */
  logonMs: number | null;
  /** Exact Windows boot timings (Diagnostics-Performance), when readable. */
  bootMs: number | null;
  mainMs: number | null;
  postMs: number | null;
  source: "exact" | "estimate";
}

const MIN = 60_000;

/** Pair each OS start with its first sign-in and, when present, Windows' own boot timing. */
export function pairBoots(rows: Row[]): BootRecord[] {
  const starts = rows.filter((r) => r.t === "start").map((r) => Date.parse(r.at)).sort((a, b) => a - b);
  const logons = rows.filter((r) => r.t === "logon").map((r) => Date.parse(r.at)).sort((a, b) => a - b);
  const diags = rows.filter((r): r is Extract<Row, { t: "diag" }> => r.t === "diag");
  const out: BootRecord[] = [];
  starts.forEach((s, i) => {
    const next = starts[i + 1] ?? Infinity;
    const logon = logons.find((l) => l > s && l < Math.min(next, s + 20 * MIN));
    const d = diags.find((x) => {
      const ref = Date.parse(x.start ?? x.at);
      return x.start ? Math.abs(ref - s) < 3 * MIN : ref > s && ref < Math.min(next, s + 30 * MIN);
    });
    out.push({
      bootAt: new Date(s).toISOString(),
      logonMs: logon != null ? logon - s : null,
      bootMs: d && d.boot > 0 ? d.boot : null,
      mainMs: d && d.main > 0 ? d.main : null,
      postMs: d && d.post > 0 ? d.post : null,
      source: d && d.boot > 0 ? "exact" : "estimate",
    });
  });
  return out.reverse();
}

let slow: Extract<Row, { t: "slow" }>[] = [];
let lastSync = 0;

/** Read the event logs into boot_record (keeps exact timings already stored). */
export async function sync(db: Db, force = false) {
  if (!force && Date.now() - lastSync < 10 * MIN) return;
  lastSync = Date.now();
  const rows = await ps<Row>("boot_times", { max: 60 }, 60_000);
  slow = rows.filter((r): r is Extract<Row, { t: "slow" }> => r.t === "slow");
  db.tx(() => {
    for (const b of pairBoots(rows)) {
      db.run(
        `INSERT INTO boot_record (boot_at, logon_ms, boot_ms, main_ms, post_ms, source) VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(boot_at) DO UPDATE SET logon_ms = COALESCE(excluded.logon_ms, logon_ms),
           boot_ms = COALESCE(excluded.boot_ms, boot_ms), main_ms = COALESCE(excluded.main_ms, main_ms),
           post_ms = COALESCE(excluded.post_ms, post_ms),
           source = CASE WHEN excluded.boot_ms IS NOT NULL THEN 'exact' ELSE source END`,
        b.bootAt, b.logonMs, b.bootMs, b.mainMs, b.postMs, b.source,
      );
    }
  });
}

export interface BootWithChanges extends BootRecord {
  /** Changes recorded between the previous start and this one. */
  changes: { category: string; kind: string; name: string }[];
}

export function history(db: Db, limit = 60): BootWithChanges[] {
  const rows = db.all<{ boot_at: string; logon_ms: number | null; boot_ms: number | null; main_ms: number | null; post_ms: number | null; source: string }>(
    "SELECT * FROM boot_record ORDER BY boot_at DESC LIMIT ?",
    limit,
  );
  return rows.map((r, i) => {
    const prev = rows[i + 1]?.boot_at ?? "0000";
    const changes = db.all<{ category: string; kind: string; name: string }>(
      "SELECT category, kind, name FROM system_change WHERE ts > ? AND ts <= ? ORDER BY ts DESC LIMIT 6",
      prev, r.boot_at,
    );
    return { bootAt: r.boot_at, logonMs: r.logon_ms, bootMs: r.boot_ms, mainMs: r.main_ms, postMs: r.post_ms, source: r.source === "exact" ? "exact" : "estimate", changes };
  });
}

// ---------------------------------------------------------------- startup apps

interface RawItem {
  name: string;
  cmd: string;
  loc: "Run" | "Run32" | "StartupFolder";
  scope: "user" | "machine";
  state: number;
}

export interface StartupItem {
  id: string;
  name: string;
  command: string;
  /** Process name it runs as (no .exe), for matching running programs. */
  process: string | null;
  location: RawItem["loc"];
  scope: RawItem["scope"];
  enabled: boolean;
  running: boolean;
  cpuSecs: number | null;
  memBytes: number | null;
  weight: "high" | "medium" | "low" | "none";
  /** Times Windows reported this app slowing startup (administrator only). */
  slowReports: number;
  canChange: boolean;
}

/** The program a startup command really starts (handles quotes, arguments and Squirrel's --processStart). */
export function processOf(cmd: string): string | null {
  const ps = /--processStart(?:AndWait)?\s+"?([^"\s]+?)(?:\.exe)?"?(?:\s|$)/i.exec(cmd);
  if (ps) return ps[1];
  let path: string;
  const q = /^\s*"([^"]+)"/.exec(cmd);
  if (q) path = q[1];
  else {
    const m = /^\s*(.+?\.(?:exe|com|bat|cmd|lnk))(?:\s|$)/i.exec(cmd);
    path = m ? m[1] : cmd.trim().split(/\s+/)[0] ?? "";
  }
  const base = path.split(/[\\/]/).pop() ?? "";
  return base.replace(/\.(exe|com)$/i, "") || null;
}

/** How heavy a running startup app is now (memory, and CPU per hour since it started). */
export function weightOf(cpuSecs: number | null, memBytes: number | null, hoursRunning: number): StartupItem["weight"] {
  if (cpuSecs == null && memBytes == null) return "none";
  const mem = memBytes ?? 0;
  const cpuPerHour = (cpuSecs ?? 0) / Math.max(hoursRunning, 0.25);
  if (mem > 300 * 1024 ** 2 || cpuPerHour > 60) return "high";
  if (mem > 100 * 1024 ** 2 || cpuPerHour > 10) return "medium";
  return "low";
}

const itemId = (r: RawItem) => `st-${stableId(r.scope, r.loc, r.name)}`;

export async function startupItems(): Promise<{ elevated: boolean; items: StartupItem[] }> {
  const [raw, elevated] = await Promise.all([ps<RawItem>("startup_items", {}, 30_000), isElevated()]);
  const names = [...new Set(raw.map((r) => processOf(r.cmd)).filter((x): x is string => !!x && /^[\w .()-]{1,80}$/.test(x)))];
  const load = names.length ? await ps<{ name: string; cpu: number; ws: number; start: string | null }>("startup_load", { names }, 20_000).catch(() => []) : [];
  const items = raw.map((r): StartupItem => {
    const proc = processOf(r.cmd);
    const mine = load.filter((l) => proc && l.name.toLowerCase() === proc.toLowerCase());
    const cpu = mine.length ? mine.reduce((a, l) => a + l.cpu, 0) : null;
    const mem = mine.length ? mine.reduce((a, l) => a + l.ws, 0) : null;
    const earliest = mine.map((l) => (l.start ? Date.parse(l.start) : Date.now())).sort((a, b) => a - b)[0] ?? Date.now();
    const file = (proc ?? "").toLowerCase();
    return {
      id: itemId(r),
      // Reverse-domain IDs ("com.vendor.app") read better as the program name.
      name: /^[a-z]+(\.[\w-]+){2,}$/i.test(r.name) && proc ? proc : r.name.replace(/\.lnk$/i, "").replace(/_[0-9A-F]{16,}$/i, ""),
      command: r.cmd,
      process: proc,
      location: r.loc,
      scope: r.scope,
      enabled: r.state < 0 || r.state % 2 === 0,
      running: mine.length > 0,
      cpuSecs: cpu,
      memBytes: mem,
      weight: weightOf(cpu, mem, (Date.now() - earliest) / 3_600_000),
      slowReports: file ? slow.filter((s) => s.file.toLowerCase().replace(/\.exe$/, "") === file || s.name.toLowerCase() === file).length : 0,
      canChange: r.scope === "user" || elevated,
    };
  });
  const rank = { high: 0, medium: 1, low: 2, none: 3 };
  items.sort((a, b) => Number(b.enabled) - Number(a.enabled) || rank[a.weight] - rank[b.weight] || a.name.localeCompare(b.name));
  return { elevated, items };
}

export async function setStartupEnabled(db: Db, id: string, enable: boolean) {
  // Re-read the list so only an entry that exists right now can be changed.
  const [raw, elevated] = await Promise.all([ps<RawItem>("startup_items", {}, 30_000), isElevated()]);
  const r = raw.find((x) => itemId(x) === id);
  if (!r) throw invalid("That startup app is no longer listed.");
  if (r.scope === "machine" && !elevated) throw denied("This one is set for all users. Restart ORBIT as administrator to change it.");
  if (!["Run", "Run32", "StartupFolder"].includes(r.loc)) throw invalid("Unknown startup location.");
  await ps("startup_set", { scope: r.scope, loc: r.loc, name: r.name, enable }, 15_000);
  recordActivity(db, {
    module: "startup",
    kind: enable ? "startup_enabled" : "startup_disabled",
    severity: "notice",
    title: `${enable ? "Turned on" : "Turned off"} startup app ${r.name.replace(/\.lnk$/i, "")} at user request`,
    detail: `${r.scope === "user" ? "Current user" : "All users"} · ${r.loc} · ${r.cmd}`,
  });
  return startupItems();
}
