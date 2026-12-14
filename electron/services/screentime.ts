// Screen time: how long each app was in the foreground, per local day and hour, like a phone's
// screen-time view. Only the foreground process's name, path and description are read (never
// window titles, keystrokes or content). Idle time and a locked screen are not counted.
// Everything stays in the local database (scope "screentime") and follows retention.
import { spawn, type ChildProcess } from "node:child_process";
import { basename } from "node:path";
import { createInterface } from "node:readline";
import { powerMonitor } from "electron";
import type { Db } from "../db/database";
import { getSetting } from "../db/repo";
import { SYS } from "../platform/exec";
import { FOREGROUND_WATCH_SCRIPT } from "../platform/scripts";
import { emit } from "./events";

/** Seconds without keyboard/mouse input after which time stops counting. */
const IDLE_LIMIT_SECS = 120;
/** A gap longer than this between two readings (sleep, stalled watcher) is never counted. */
const MAX_STEP_SECS = 15;
/** Shell surfaces that are not "apps" the user spends time in. */
const IGNORED = new Set(["lockapp", "searchhost", "shellexperiencehost", "startmenuexperiencehost", "applicationframehost", "textinputhost", "searchapp", "idle"]);

export interface ForegroundApp {
  key: string;
  name: string;
  path: string | null;
}

export interface AppUsage {
  key: string;
  name: string;
  path: string | null;
  seconds: number;
}

export interface ScreenTimeSummary {
  day: string;
  totalSecs: number;
  apps: AppUsage[];
  /** Seconds per local hour, 0–23. */
  hours: number[];
  /** The 7 days ending on `day`, oldest first. */
  week: { day: string; seconds: number }[];
  /** Per-day average over the days in `week` that have any use. */
  dailyAverageSecs: number;
  goalMins: number;
  current: ForegroundApp | null;
  tracking: boolean;
}

/** Local calendar day as YYYY-MM-DD. */
/** The app in front right now (null while idle, locked or off). */
export const currentApp = (): ForegroundApp | null => current;

export function dayKey(d: Date): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** Turn one watcher line into an app identity, or null when nothing countable is in front. */
export function parseForeground(line: string): ForegroundApp | null {
  let o: { n?: unknown; x?: unknown; d?: unknown };
  try {
    o = JSON.parse(line);
  } catch {
    return null;
  }
  const proc = typeof o.n === "string" ? o.n.trim() : "";
  if (!proc || IGNORED.has(proc.toLowerCase())) return null;
  const path = typeof o.x === "string" && o.x.length < 1024 ? o.x : null;
  const desc = typeof o.d === "string" ? o.d.trim() : "";
  // A file description such as "Visual Studio Code" reads better than "Code"; some exes have none.
  const name = (desc && desc.length <= 60 ? desc : proc).replace(/[\u0000-\u001f]/g, "");
  const key = (path ?? proc).toLowerCase();
  return { key, name, path };
}

// ------------------------------------------------------------ accumulation
type Bucket = { day: string; hour: number; app: ForegroundApp; seconds: number };
const pending = new Map<string, Bucket>();
let current: ForegroundApp | null = null;
let lastAt = 0;
let locked = false;
let tracking = false;

/** Add elapsed foreground time; split at hour boundaries is unnecessary for 5 s steps. */
export function addTime(app: ForegroundApp, seconds: number, at: Date) {
  const day = dayKey(at);
  const hour = at.getHours();
  const k = `${day}|${hour}|${app.key}`;
  const b = pending.get(k);
  if (b) {
    b.seconds += seconds;
    b.app = app;
  } else pending.set(k, { day, hour, app, seconds });
}

export function flush(db: Db) {
  if (!pending.size) return;
  const rows = [...pending.values()];
  pending.clear();
  db.tx(() => {
    for (const r of rows) {
      const secs = Math.round(r.seconds);
      if (secs <= 0) continue;
      db.run(
        `INSERT INTO app_usage (day, hour, app_key, name, exe_path, seconds) VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(day, hour, app_key) DO UPDATE SET seconds = seconds + excluded.seconds, name = excluded.name, exe_path = excluded.exe_path`,
        r.day,
        r.hour,
        r.app.key,
        r.app.name,
        r.app.path,
        secs,
      );
    }
  });
}

function onReading(db: Db, app: ForegroundApp | null) {
  const now = Date.now();
  const step = lastAt ? (now - lastAt) / 1000 : 0;
  lastAt = now;
  const enabled = getSetting<boolean>(db, "screentime.enabled");
  const idle = powerMonitor.getSystemIdleTime() >= IDLE_LIMIT_SECS || locked;
  const changed = (current?.key ?? null) !== (app?.key ?? null);
  // The step since the previous reading belongs to the app that was in front during it.
  if (enabled && !idle && current && step > 0 && step <= MAX_STEP_SECS) addTime(current, step, new Date(now));
  current = enabled && !idle ? app : null;
  tracking = enabled;
  if (changed) emit("screentime://foreground", current);
}

/** Start the watcher; restarts it if PowerShell exits. Flushes to the database every minute. */
export function start(db: Db): () => void {
  let stopped = false;
  let child: ChildProcess | null = null;
  const onLock = () => {
    locked = true;
  };
  const onUnlock = () => {
    locked = false;
    lastAt = 0; // never count the locked period
  };
  const onSuspend = () => {
    lastAt = 0;
  };
  powerMonitor.on("lock-screen", onLock);
  powerMonitor.on("unlock-screen", onUnlock);
  powerMonitor.on("suspend", onSuspend);
  powerMonitor.on("resume", onSuspend);

  const startChild = () => {
    if (stopped || process.platform !== "win32") return;
    const encoded = Buffer.from(FOREGROUND_WATCH_SCRIPT, "utf16le").toString("base64");
    child = spawn(SYS.powershell, ["-NoLogo", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-EncodedCommand", encoded], {
      windowsHide: true,
      stdio: ["ignore", "pipe", "ignore"],
    });
    createInterface({ input: child.stdout! }).on("line", (l) => {
      try {
        onReading(db, parseForeground(l));
      } catch (e) {
        console.warn("[orbit] screentime:", (e as Error).message);
      }
    });
    child.on("exit", () => {
      child = null;
      lastAt = 0;
      if (!stopped) setTimeout(startChild, 10_000);
    });
  };
  startChild();
  const timer = setInterval(() => {
    try {
      flush(db);
    } catch (e) {
      console.warn("[orbit] screentime flush:", (e as Error).message);
    }
  }, 60_000);

  return () => {
    stopped = true;
    clearInterval(timer);
    powerMonitor.off("lock-screen", onLock);
    powerMonitor.off("unlock-screen", onUnlock);
    powerMonitor.off("suspend", onSuspend);
    powerMonitor.off("resume", onSuspend);
    child?.kill();
    try {
      flush(db);
    } catch {
      /* database may already be closing */
    }
  };
}

// ------------------------------------------------------------ queries
const shiftDay = (day: string, delta: number) => {
  const [y, m, d] = day.split("-").map(Number);
  return dayKey(new Date(y, m - 1, d + delta));
};

export function summary(db: Db, day: string): ScreenTimeSummary {
  flush(db); // include the last minute
  const apps = db
    .all<{ app_key: string; name: string; exe_path: string | null; seconds: number }>(
      `SELECT app_key, MAX(name) AS name, MAX(exe_path) AS exe_path, SUM(seconds) AS seconds
       FROM app_usage WHERE day = ? GROUP BY app_key ORDER BY seconds DESC`,
      day,
    )
    .map((r) => ({ key: r.app_key, name: r.name || basename(r.exe_path ?? r.app_key), path: r.exe_path, seconds: Number(r.seconds) }));
  const hours = new Array<number>(24).fill(0);
  for (const r of db.all<{ hour: number; s: number }>("SELECT hour, SUM(seconds) AS s FROM app_usage WHERE day = ? GROUP BY hour", day)) {
    if (r.hour >= 0 && r.hour < 24) hours[r.hour] = Number(r.s);
  }
  const from = shiftDay(day, -6);
  const byDay = new Map(
    db.all<{ day: string; s: number }>("SELECT day, SUM(seconds) AS s FROM app_usage WHERE day BETWEEN ? AND ? GROUP BY day", from, day).map((r) => [r.day, Number(r.s)]),
  );
  const week = Array.from({ length: 7 }, (_, i) => {
    const d = shiftDay(from, i);
    return { day: d, seconds: byDay.get(d) ?? 0 };
  });
  const used = week.filter((w) => w.seconds > 0);
  return {
    day,
    totalSecs: apps.reduce((a, b) => a + b.seconds, 0),
    apps,
    hours,
    week,
    dailyAverageSecs: used.length ? Math.round(used.reduce((a, b) => a + b.seconds, 0) / used.length) : 0,
    goalMins: getSetting<number>(db, "screentime.dailyGoalMins"),
    current,
    tracking,
  };
}

/** One app's use over the 7 days ending on `day`, for the app detail view. */
export function appWeek(db: Db, key: string, day: string): { day: string; seconds: number }[] {
  const from = shiftDay(day, -6);
  const rows = new Map(
    db
      .all<{ day: string; s: number }>("SELECT day, SUM(seconds) AS s FROM app_usage WHERE app_key = ? AND day BETWEEN ? AND ? GROUP BY day", key, from, day)
      .map((r) => [r.day, Number(r.s)]),
  );
  return Array.from({ length: 7 }, (_, i) => {
    const d = shiftDay(from, i);
    return { day: d, seconds: rows.get(d) ?? 0 };
  });
}
