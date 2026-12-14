// Running costs of this PC: electricity (measured by the battery when it's discharging, otherwise
// estimated from CPU load) and internet data, kept as one total per local day in metric_daily.
// Nothing leaves the PC.
import { net } from "electron";
import type { Db } from "../db/database";
import { getSetting } from "../db/repo";
import { daysIn, internetCost, kwhPrice, modelWatts, powerPlan, projectMonth, type CostConfig } from "../lib/costs";
import { localDay } from "./forecast";
import { ps } from "../platform/powershell";
import * as rewind from "./rewind";
import * as perf from "./perf";

export interface CostDay {
  day: string;
  kwh: number;
  rxBytes: number;
  txBytes: number;
  power: number;
  internet: number;
}

export interface CostSummary {
  config: CostConfig;
  currency: string;
  perKwh: number;
  band: number;
  now: { watts: number | null; source: "battery" | "estimate" | null; perHour: number | null };
  today: CostDay;
  month: { power: number; internet: number; kwh: number; bytes: number; projectedPower: number; projectedInternet: number };
  perGb: number | null;
  days: CostDay[];
  measuredShare: number;
  since: string | null;
}

const MAX_GAP_S = 120;
let last = 0;
let current: { watts: number; source: "battery" | "estimate" } | null = null;
let prevCpu: Map<number, { t: number; key: string }> | null = null;

interface ProcRow {
  id: number;
  n: string;
  x: string | null;
  t: number;
}

/** CPU seconds per program (exe path, or name when Windows hides the path) since the last call. */
async function cpuByProgram(): Promise<Map<string, number> | null> {
  let rows: ProcRow[];
  try {
    rows = await ps<ProcRow>("processes", {}, 30_000);
  } catch {
    return null;
  }
  const next = new Map<number, { t: number; key: string }>();
  const out = new Map<string, number>();
  for (const r of rows) {
    if (r.id <= 0) continue;
    const key = (r.x || r.n || "").toLowerCase();
    if (!key) continue;
    next.set(r.id, { t: r.t, key });
    const before = prevCpu?.get(r.id);
    if (before && before.key === key && r.t >= before.t) out.set(key, (out.get(key) ?? 0) + (r.t - before.t) / 1e7);
  }
  const first = prevCpu == null;
  prevCpu = next;
  return first ? null : out;
}

/**
 * Split a minute's energy between programs: the idle draw (screen, chipset, Wi-Fi) goes to
 * "System & screen", the rest by each program's share of CPU time.
 */
export function attribute(wh: number, idleWh: number, cpu: Map<string, number> | null): Map<string, number> {
  const out = new Map<string, number>();
  const total = cpu ? [...cpu.values()].reduce((a, b) => a + b, 0) : 0;
  const base = Math.min(wh, Math.max(0, idleWh));
  if (!cpu || total <= 0) {
    out.set(SYSTEM_KEY, wh);
    return out;
  }
  out.set(SYSTEM_KEY, base);
  for (const [k, s] of cpu) if (s > 0) out.set(k, (out.get(k) ?? 0) + ((wh - base) * s) / total);
  return out;
}

export const SYSTEM_KEY = "~system";

function add(db: Db, day: string, metric: string, value: number) {
  if (!(value > 0)) return;
  db.run("INSERT INTO metric_daily (day, metric, key, value) VALUES (?, ?, '', ?) ON CONFLICT(day, metric, key) DO UPDATE SET value = value + excluded.value", day, metric, value);
}

function battery(db: Db, now: number): { has: boolean; dischargeW: number | null } {
  const r = db.get<{ ts: string; state: string; energy_rate_w: number | null }>("SELECT ts, state, energy_rate_w FROM battery_snapshot ORDER BY ts DESC LIMIT 1");
  if (!r) return { has: false, dischargeW: null };
  const fresh = now - Date.parse(r.ts) < 10 * 60_000;
  const w = r.energy_rate_w == null ? null : Math.abs(r.energy_rate_w);
  return { has: true, dischargeW: fresh && r.state === "discharging" && w && w > 0.5 && w < 500 ? w : null };
}

/** Add the energy and data used since the last call, overall and per program. Runs every minute. */
export async function sample(db: Db, now = Date.now()): Promise<number> {
  const cpuNow = await cpuByProgram();
  const dt = last ? Math.min(MAX_GAP_S, (now - last) / 1000) : 0;
  const since = now - (last ? Math.min(MAX_GAP_S * 1000, now - last) : 60_000);
  last = now;
  const samples = perf.history().filter((s) => s.t > since && s.t <= now);
  const cpus = samples.map((s) => s.cpu).filter((c): c is number => c != null);
  const cpu = cpus.length ? cpus.reduce((a, b) => a + b, 0) / cpus.length : 0;
  const cfg = getSetting<CostConfig>(db, "costs.config");
  const b = battery(db, now);
  current = b.dischargeW != null ? { watts: b.dischargeW, source: "battery" } : { watts: modelWatts(cpu, cfg.device, b.has), source: "estimate" };
  if (dt <= 0) return 60_000;
  const day = localDay(new Date(now));
  const wh = (current.watts * dt) / 3600;
  const idleWh = (modelWatts(0, cfg.device, b.has) * dt) / 3600;
  const perApp = attribute(wh, Math.min(idleWh, wh * 0.7), cpuNow);
  db.tx(() => {
    for (const [k, v] of perApp) {
      db.run("INSERT INTO metric_daily (day, metric, key, value) VALUES (?, 'app_wh', ?, ?) ON CONFLICT(day, metric, key) DO UPDATE SET value = value + excluded.value", day, k.slice(0, 400), v);
      if (current!.source === "battery") db.run("INSERT INTO metric_daily (day, metric, key, value) VALUES (?, 'app_wh_batt', ?, ?) ON CONFLICT(day, metric, key) DO UPDATE SET value = value + excluded.value", day, k.slice(0, 400), v);
    }
    add(db, day, "energy_wh", wh);
    if (current!.source === "battery") add(db, day, "energy_measured_s", dt);
    add(db, day, "on_s", dt);
    // One perf sample per second: its rate is the bytes moved in that second.
    add(db, day, "net_rx", samples.reduce((a, s) => a + (s.rxBps ?? 0), 0));
    add(db, day, "net_tx", samples.reduce((a, s) => a + (s.txBps ?? 0), 0));
  });
  try {
    rewind.record(db, now, samples, cpuNow, current.watts);
  } catch (e) {
    console.warn("[orbit] rewind:", (e as Error).message);
  }
  return 60_000;
}

/** Hour-by-hour profile over Rewind's last 14 days, priced with the tariff (and time of use). */
export function plan(db: Db) {
  const cfg = getSetting<CostConfig>(db, "costs.config");
  const minutes = db.all<{ ts: number; data: string }>("SELECT ts, data FROM rewind_minute ORDER BY ts").flatMap((r) => {
    try {
      const d = JSON.parse(r.data) as { watts: number | null; batt: number | null; ac: boolean | null };
      return [{ ts: r.ts, watts: d.watts, batt: d.batt, ac: d.ac }];
    } catch {
      return [];
    }
  });
  return powerPlan(minutes, cfg);
}

export function summary(db: Db, now = new Date()): CostSummary {
  const cfg = getSetting<CostConfig>(db, "costs.config");
  const { perKwh, band } = kwhPrice(cfg.tariff);
  const from = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 30);
  const rows = db.all<{ day: string; metric: string; value: number }>(
    "SELECT day, metric, value FROM metric_daily WHERE key = '' AND metric IN ('energy_wh','net_rx','net_tx','energy_measured_s','on_s') AND day >= ? ORDER BY day",
    localDay(from),
  );
  const byDay = new Map<string, Record<string, number>>();
  for (const r of rows) {
    const d = byDay.get(r.day) ?? {};
    d[r.metric] = r.value;
    byDay.set(r.day, d);
  }
  const dim = (day: string) => daysIn(Number(day.slice(0, 4)), Number(day.slice(5, 7)) - 1);
  const toDay = (day: string): CostDay => {
    const d = byDay.get(day) ?? {};
    const kwh = (d.energy_wh ?? 0) / 1000;
    const rx = d.net_rx ?? 0;
    const tx = d.net_tx ?? 0;
    return { day, kwh, rxBytes: rx, txBytes: tx, power: kwh * perKwh, internet: d.on_s ? internetCost(rx + tx, 1, dim(day), cfg.internet) : 0 };
  };
  const days: CostDay[] = [];
  for (let i = 30; i >= 0; i--) days.push(toDay(localDay(new Date(now.getFullYear(), now.getMonth(), now.getDate() - i))));
  const todayKey = localDay(now);
  const today = days[days.length - 1];
  const monthKey = todayKey.slice(0, 7);
  const inMonth = days.filter((d) => d.day.startsWith(monthKey));
  const sum = (xs: CostDay[], f: (d: CostDay) => number) => xs.reduce((a, d) => a + f(d), 0);
  const recent = days.slice(-8, -1).filter((d) => byDay.get(d.day)?.on_s);
  const dom = now.getDate();
  const nDays = daysIn(now.getFullYear(), now.getMonth());
  const frac = (now.getHours() * 3600 + now.getMinutes() * 60) / 86400;
  const monthPower = sum(inMonth, (d) => d.power);
  const monthBytes = sum(inMonth, (d) => d.rxBytes + d.txBytes);
  const projectedPower = projectMonth(monthPower, recent.map((d) => d.power), dom, nDays, frac);
  const projectedBytes = projectMonth(monthBytes, recent.map((d) => d.rxBytes + d.txBytes), dom, nDays, frac);
  const monthInternet = cfg.internet.kind === "fibre" ? cfg.internet.monthly : sum(inMonth, (d) => d.internet);
  const projectedInternet = cfg.internet.kind === "data" ? (projectedBytes / 1e9) * cfg.internet.perGb : monthInternet;
  const measured = sum(days, (d) => byDay.get(d.day)?.energy_measured_s ?? 0);
  const onTotal = sum(days, (d) => byDay.get(d.day)?.on_s ?? 0);
  const first = db.get<{ day: string }>("SELECT MIN(day) AS day FROM metric_daily WHERE metric = 'on_s'")?.day ?? null;
  return {
    config: cfg,
    currency: cfg.currency,
    perKwh,
    band,
    now: { watts: current?.watts ?? null, source: current?.source ?? null, perHour: current ? (current.watts / 1000) * perKwh : null },
    today,
    month: { power: monthPower, internet: monthInternet, kwh: sum(inMonth, (d) => d.kwh), bytes: monthBytes, projectedPower, projectedInternet },
    perGb: cfg.internet.kind === "data" ? cfg.internet.perGb : cfg.internet.kind === "fibre" && projectedBytes > 1e8 ? cfg.internet.monthly / (projectedBytes / 1e9) : null,
    days,
    measuredShare: onTotal ? measured / onTotal : 0,
    since: first,
  };
}

/** Today's rate from open.er-api.com (free, no key). Called only when the user clicks. */
export async function fetchRate(from: string, to: string): Promise<{ rate: number; asOf: string }> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 9000);
  try {
    const r = await net.fetch(`https://open.er-api.com/v6/latest/${encodeURIComponent(from)}`, { signal: ctl.signal });
    if (!r.ok) throw new Error(`rate service answered ${r.status}`);
    const j = (await r.json()) as { result?: string; rates?: Record<string, unknown>; time_last_update_utc?: string };
    const rate = j.rates?.[to];
    if (j.result !== "success" || typeof rate !== "number" || !(rate > 0)) throw new Error(`no rate for ${from} to ${to}`);
    return { rate, asOf: String(j.time_last_update_utc ?? new Date().toUTCString()).slice(0, 40) };
  } finally {
    clearTimeout(timer);
  }
}

/** For tests. */
export function _reset() {
  last = 0;
  current = null;
  prevCpu = null;
}
