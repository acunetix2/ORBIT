// Cross-module repository: activity, settings, retention and privacy controls.
import { invalid } from "../lib/errors";
import { SETTING_DEFAULTS, validateSetting } from "../lib/validate";
import { now, type Db } from "./database";

export interface ActivityEvent {
  id: number;
  ts: string;
  module: string;
  kind: string;
  severity: string;
  title: string;
  detail: string | null;
  refId: string | null;
  source: string;
}

export interface NewActivity {
  module: string;
  kind: string;
  severity: "info" | "notice" | "warning" | "critical";
  title: string;
  detail?: string | null;
  refId?: string | null;
}

type Listener = (e: ActivityEvent) => void;
const listeners = new Set<Listener>();
export const onActivity = (l: Listener) => (listeners.add(l), () => listeners.delete(l));

export function recordActivity(db: Db, a: NewActivity): number {
  const ts = now();
  const r = db.run(
    "INSERT INTO activity_event (ts, module, kind, severity, title, detail, ref_id) VALUES (?, ?, ?, ?, ?, ?, ?)",
    ts, a.module, a.kind, a.severity, a.title.slice(0, 300), a.detail?.slice(0, 4000) ?? null, a.refId ?? null,
  );
  const id = Number(r.lastInsertRowid);
  const ev: ActivityEvent = { id, ts, module: a.module, kind: a.kind, severity: a.severity, title: a.title, detail: a.detail ?? null, refId: a.refId ?? null, source: "orbit" };
  for (const l of listeners) l(ev);
  return id;
}

export function listActivity(db: Db, query: string | null, module: string | null, limit: number): ActivityEvent[] {
  const like = query && query.trim() ? `%${query.trim()}%` : null;
  return db.all<ActivityEvent>(
    `SELECT id, ts, module, kind, severity, title, detail, ref_id AS refId, source FROM activity_event
     WHERE (?1 IS NULL OR title LIKE ?1 OR detail LIKE ?1) AND (?2 IS NULL OR module = ?2)
     ORDER BY ts DESC, id DESC LIMIT ?3`,
    like, module, Math.min(Math.max(limit, 1), 2000),
  );
}

// ---------------------------------------------------------------- settings

export function getSetting<T = unknown>(db: Db, key: string): T {
  if (!(key in SETTING_DEFAULTS)) throw invalid(`unknown setting ${key}`);
  const row = db.get<{ value_json: string }>("SELECT value_json FROM app_setting WHERE key = ?", key);
  if (row) {
    try {
      return JSON.parse(row.value_json) as T;
    } catch {
      /* fall through to default */
    }
  }
  return SETTING_DEFAULTS[key] as T;
}

export function allSettings(db: Db): Record<string, unknown> {
  return Object.fromEntries(Object.keys(SETTING_DEFAULTS).map((k) => [k, getSetting(db, k)]));
}

export function setSetting(db: Db, key: string, value: unknown) {
  validateSetting(key, value);
  db.run(
    `INSERT INTO app_setting (key, value_json, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at`,
    key, JSON.stringify(value), now(),
  );
}

// ---------------------------------------------------------------- privacy & retention

const DATA_TABLES: [string, string][] = [
  ["activity_event", "Activity history"],
  ["network_connection", "Network connection history"],
  ["usb_device", "Known USB devices"],
  ["usb_device_event", "USB connection events"],
  ["installed_application", "Installed software inventory"],
  ["vulnerability_finding", "Vulnerability findings"],
  ["managed_project", "Saved projects"],
  ["managed_process", "App-launched process records"],
  ["log_entry", "Bookmarked log entries"],
  ["log_finding", "Saved log findings"],
  ["battery_snapshot", "Battery observations"],
  ["network_diagnostic_run", "Network diagnostic runs"],
  ["network_diagnostic_result", "Network diagnostic results"],
  ["metric_daily", "Forecast history"],
  ["boot_record", "Boot history"],
  ["system_change", "Change timeline"],
  ["rewind_minute", "Rewind (minute history)"],
  ["lan_known", "Devices seen on your networks"],
  ["app_setting", "Settings"],
];

export function storageInfo(db: Db) {
  return {
    dbPath: db.path,
    dbBytes: db.sizeBytes(),
    schemaVersion: db.schemaVersion,
    retentionDays: getSetting<number>(db, "retention.days"),
    tables: DATA_TABLES.map(([table, label]) => ({
      table,
      label,
      rows: Number(db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM ${table}`)!.n),
    })),
  };
}

const SCOPES: Record<string, string[]> = {
  activity: ["activity_event"],
  network: ["network_connection", "process_snapshot"],
  usb: ["usb_device_event", "usb_device"],
  software: ["vulnerability_finding", "installed_application"],
  battery: ["battery_snapshot"],
  diagnostics: ["network_diagnostic_result", "network_diagnostic_run"],
  logs: ["log_entry", "log_finding", "log_source"],
  projects: ["managed_process", "managed_project"],
  screentime: ["app_usage"],
  hearing: ["listening_day"],
  insights: ["metric_daily", "boot_record", "system_change", "system_state"],
  rewind: ["rewind_minute"],
  lan: ["lan_known"],
};

export function clearHistory(db: Db, scope: string): number {
  const tables =
    scope === "all"
      ? Object.entries(SCOPES).filter(([k]) => k !== "projects").flatMap(([, t]) => t).concat(["managed_process"])
      : SCOPES[scope];
  if (!tables) throw invalid(`unknown history scope ${scope}`);
  const n = db.tx(() => tables.reduce((acc, t) => acc + Number(db.run(`DELETE FROM ${t}`).changes), 0));
  db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
  return n;
}

export function applyRetention(db: Db): number {
  const days = Math.min(Math.max(getSetting<number>(db, "retention.days"), 1), 365);
  const cutoff = new Date(Date.now() - days * 86400_000).toISOString();
  const stmts: [string, string][] = [
    ["activity_event", "ts"],
    ["network_connection", "last_seen"],
    ["process_snapshot", "observed_at"],
    ["usb_device_event", "ts"],
    ["battery_snapshot", "ts"],
    ["network_diagnostic_run", "started_at"],
  ];
  let n = 0;
  for (const [t, col] of stmts) n += Number(db.run(`DELETE FROM ${t} WHERE ${col} < ?`, cutoff).changes);
  n += Number(db.run("DELETE FROM managed_process WHERE started_at < ? AND ended_at IS NOT NULL", cutoff).changes);
  // Screen time keeps at least 35 days so the weekly and monthly views stay meaningful.
  const usageCutoff = new Date(Date.now() - Math.max(days, 35) * 86400_000).toISOString().slice(0, 10);
  n += Number(db.run("DELETE FROM app_usage WHERE day < ?", usageCutoff).changes);
  n += Number(db.run("DELETE FROM listening_day WHERE day < ?", usageCutoff).changes);
  // Forecasts need a long history; boots and changes keep at least half a year.
  const longCutoff = new Date(Date.now() - Math.max(days, 180) * 86400_000).toISOString();
  n += Number(db.run("DELETE FROM system_change WHERE ts < ?", longCutoff).changes);
  n += Number(db.run("DELETE FROM boot_record WHERE boot_at < ?", longCutoff).changes);
  n += Number(db.run("DELETE FROM rewind_minute WHERE ts < ?", Date.now() - 14 * 86400_000).changes);
  n += Number(db.run("DELETE FROM metric_daily WHERE day < ?", new Date(Date.now() - 400 * 86400_000).toISOString().slice(0, 10)).changes);
  return n;
}

// ---------------------------------------------------------------- notifications (rate limit)

export function shouldNotify(db: Db, kind: string, defaultIntervalSecs: number): boolean {
  const row = db.get<{ enabled: number; min_interval_secs: number; last_sent_at: string | null }>(
    "SELECT enabled, min_interval_secs, last_sent_at FROM notification_preference WHERE event_kind = ?",
    kind,
  );
  const interval = row?.min_interval_secs ?? defaultIntervalSecs;
  if (row && !row.enabled) return false;
  if (row?.last_sent_at && Date.now() - new Date(row.last_sent_at).getTime() < interval * 1000) return false;
  db.run(
    `INSERT INTO notification_preference (event_kind, enabled, min_interval_secs, last_sent_at) VALUES (?, 1, ?, ?)
     ON CONFLICT(event_kind) DO UPDATE SET last_sent_at = excluded.last_sent_at`,
    kind, interval, now(),
  );
  return true;
}
