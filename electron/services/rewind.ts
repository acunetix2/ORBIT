// Rewind: what the PC was doing, minute by minute, for the last 14 days. Recorded locally from
// samples ORBIT already takes (performance counters, battery, Wi-Fi, the app in front, CPU per
// program); nothing new is collected and nothing leaves the PC.
import type { Db } from "../db/database";
import type { PerfSample } from "./perf";
import * as screentime from "./screentime";
import * as wifi from "./wifi";

export interface RewindMinute {
  ts: number;
  cpu: number | null;
  mem: number | null;
  rx: number;
  tx: number;
  disk: number | null;
  watts: number | null;
  batt: number | null;
  ac: boolean | null;
  ssid: string | null;
  signal: number | null;
  app: string | null;
  top: { name: string; cpu: number }[];
}

export interface RewindEvent {
  ts: number;
  kind: "activity" | "change";
  module: string;
  severity: string;
  title: string;
}

export interface RewindDay {
  day: string;
  minutes: RewindMinute[];
  events: RewindEvent[];
  days: string[];
}

const avg = (xs: (number | null)[]) => {
  const v = xs.filter((x): x is number => x != null && Number.isFinite(x));
  return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null;
};
const round = (v: number | null, d = 1) => (v == null ? null : Math.round(v * 10 ** d) / 10 ** d);
const base = (p: string) => p.split(/[\\/]/).pop()!.replace(/\.exe$/i, "");

/** One minute's snapshot (pure, for tests). */
export function snapshot(
  now: number,
  samples: PerfSample[],
  cpuByProgram: Map<string, number> | null,
  watts: number | null,
  battery: { percent: number | null; state: string | null } | null,
  wifiNow: { ssid: string | null; signal: number | null } | null,
  app: string | null,
): RewindMinute {
  const last = samples[samples.length - 1];
  const top = cpuByProgram
    ? [...cpuByProgram]
        .filter(([k]) => k && !k.startsWith("~"))
        .sort((a, b) => b[1] - a[1])
        .slice(0, 5)
        .filter(([, v]) => v >= 0.5)
        .map(([k, v]) => ({ name: base(k).slice(0, 60), cpu: Math.round(v * 10) / 10 }))
    : [];
  return {
    ts: Math.floor(now / 60_000) * 60_000,
    cpu: round(avg(samples.map((s) => s.cpu))),
    mem: last && last.memTotal > 0 ? round((last.memUsed / last.memTotal) * 100) : null,
    rx: Math.round(samples.reduce((a, s) => a + (s.rxBps ?? 0), 0)),
    tx: Math.round(samples.reduce((a, s) => a + (s.txBps ?? 0), 0)),
    disk: round(avg(samples.map((s) => s.diskActive))),
    watts: round(watts),
    batt: battery?.percent != null ? Math.round(battery.percent) : null,
    ac: battery?.state ? battery.state !== "discharging" : null,
    ssid: wifiNow?.ssid ?? null,
    signal: wifiNow?.signal ?? null,
    app: app ? app.slice(0, 80) : null,
    top,
  };
}

export function record(db: Db, now: number, samples: PerfSample[], cpuByProgram: Map<string, number> | null, watts: number | null) {
  const b = db.get<{ ts: string; percent: number | null; state: string | null }>("SELECT ts, percent, state FROM battery_snapshot ORDER BY ts DESC LIMIT 1");
  const battery = b && now - Date.parse(b.ts) < 10 * 60_000 ? b : null;
  const w = wifi.historySamples().at(-1);
  const wifiNow = w && now - w.t < 120_000 ? { ssid: w.ssid, signal: w.signal } : null;
  const fg = screentime.currentApp();
  const m = snapshot(now, samples, cpuByProgram, watts, battery, wifiNow, fg?.name ?? null);
  const { ts, ...data } = m;
  db.run("INSERT INTO rewind_minute (ts, data) VALUES (?, ?) ON CONFLICT(ts) DO UPDATE SET data = excluded.data", ts, JSON.stringify(data));
}

const localDay = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

/** Everything for one local day: minutes, plus Activity History and system changes in it. */
export function day(db: Db, dayKey: string | null): RewindDay {
  const days = db
    .all<{ ts: number }>("SELECT ts FROM rewind_minute ORDER BY ts")
    .map((r) => localDay(new Date(r.ts)))
    .filter((d, i, a) => a.indexOf(d) === i)
    .reverse();
  const want = dayKey && /^\d{4}-\d{2}-\d{2}$/.test(dayKey) ? dayKey : (days[0] ?? localDay(new Date()));
  const [y, mo, d] = want.split("-").map(Number);
  const from = new Date(y, mo - 1, d).getTime();
  const to = new Date(y, mo - 1, d + 1).getTime();
  const minutes = db.all<{ ts: number; data: string }>("SELECT ts, data FROM rewind_minute WHERE ts >= ? AND ts < ? ORDER BY ts", from, to).flatMap((r) => {
    try {
      return [{ ts: r.ts, ...(JSON.parse(r.data) as Omit<RewindMinute, "ts">) }];
    } catch {
      return [];
    }
  });
  const iso = (t: number) => new Date(t).toISOString();
  const events: RewindEvent[] = [
    ...db
      .all<{ ts: string; module: string; severity: string; title: string }>("SELECT ts, module, severity, title FROM activity_event WHERE ts >= ? AND ts < ? ORDER BY ts LIMIT 500", iso(from), iso(to))
      .map((e) => ({ ts: Date.parse(e.ts), kind: "activity" as const, module: e.module, severity: e.severity, title: e.title })),
    ...db
      .all<{ ts: string; category: string; kind: string; name: string }>("SELECT ts, category, kind, name FROM system_change WHERE ts >= ? AND ts < ? ORDER BY ts LIMIT 300", iso(from), iso(to))
      .map((c) => ({ ts: Date.parse(c.ts), kind: "change" as const, module: c.category, severity: "info", title: `${c.kind === "added" ? "Added" : c.kind === "removed" ? "Removed" : "Changed"}: ${c.name}` })),
  ].sort((a, b) => a.ts - b.ts);
  return { day: want, minutes, events, days: days.length ? days : [want] };
}
