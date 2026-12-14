// Forecasting: keep one value per day for the things that change slowly (free space, battery health
// and runtime, drive wear, CPU heat, memory pressure, start-up time), fit a robust trend (Theil-Sen)
// and project when each will cross a meaningful line, with a likely range from the spread of the
// trend. Month-to-date things (bills, data, screen time) are projected to the end of the period with
// a range from how much your days vary. Everything is local; each forecast explains itself and says
// what to do.
import type { Db } from "../db/database";
import { getSetting } from "../db/repo";
import type { CostConfig } from "../lib/costs";
import { ps } from "../platform/powershell";
import * as battery from "./battery";
import * as costs from "./costs";
import * as health from "./health";
import * as system from "./system";

export interface ForecastPoint {
  day: string;
  v: number;
}

export type ForecastKind = "disk" | "battery" | "wear" | "money" | "data" | "runtime" | "today" | "heat" | "memory" | "boot" | "screen";
export type ForecastUnit = "bytes" | "%" | "money" | "celsius" | "seconds" | "hours" | "minutes";
export type ForecastGroup = "storage" | "battery" | "money" | "performance" | "habits";

export interface Forecast {
  id: string;
  kind: ForecastKind;
  group: ForecastGroup;
  label: string;
  unit: ForecastUnit;
  /** For money: the currency (after any display conversion). */
  currency?: string;
  current: number | null;
  threshold: number;
  thresholdLabel: string;
  /** Change per 30 days (same unit as current), or null while learning. */
  perMonth: number | null;
  etaDays: number | null;
  etaDate: string | null;
  /** Likely range for the date (trend forecasts). */
  etaEarly: string | null;
  etaLate: string | null;
  /** For end-of-period projections: the expected value and its likely range. */
  projected?: { value: number; low: number; high: number; by: string } | null;
  status: "learning" | "stable" | "ok" | "soon" | "urgent" | "unavailable";
  /** 0..1: how well a straight line explains the history. */
  confidence: number;
  daysCollected: number;
  points: ForecastPoint[];
  note: string | null;
  /** One or two sentences on what this means, and what to do. */
  explain: string;
  advice: string | null;
  action: { route: string; label: string } | null;
  /** Server-written headline for kinds the page can't phrase itself. */
  headline?: string;
  /** Days of history needed before a date is forecast. */
  minDays: number;
}

const DAY_MS = 86400_000;
export const localDay = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const dayNum = (day: string) => Date.parse(`${day}T12:00:00Z`) / DAY_MS;
const quantile = (xs: number[], q: number) => {
  const s = [...xs].sort((a, b) => a - b);
  if (!s.length) return 0;
  const i = (s.length - 1) * q;
  const lo = Math.floor(i);
  return s[lo] + (s[Math.min(s.length - 1, lo + 1)] - s[lo]) * (i - lo);
};

/** Median of pairwise slopes: a straight-line trend that one-off jumps (a big cleanup) barely move. */
export function theilSen(pts: { x: number; y: number }[]): { slope: number; intercept: number; r2: number; slopeLow: number; slopeHigh: number } | null {
  if (pts.length < 2) return null;
  const slopes: number[] = [];
  for (let i = 0; i < pts.length; i++) for (let j = i + 1; j < pts.length; j++) if (pts[j].x !== pts[i].x) slopes.push((pts[j].y - pts[i].y) / (pts[j].x - pts[i].x));
  if (!slopes.length) return null;
  const slope = quantile(slopes, 0.5);
  const intercept = quantile(
    pts.map((p) => p.y - slope * p.x),
    0.5,
  );
  const mean = pts.reduce((a, p) => a + p.y, 0) / pts.length;
  const ssTot = pts.reduce((a, p) => a + (p.y - mean) ** 2, 0);
  const ssRes = pts.reduce((a, p) => a + (p.y - (slope * p.x + intercept)) ** 2, 0);
  const r2 = ssTot === 0 ? 1 : Math.max(0, 1 - ssRes / ssTot);
  // The middle two-thirds of the pairwise slopes: a plain-language "likely range" for the trend.
  return { slope, intercept, r2, slopeLow: quantile(slopes, 1 / 6), slopeHigh: quantile(slopes, 5 / 6) };
}

/**
 * Project a daily series to a threshold. `falling` = the value heads down towards the threshold
 * (free space, battery health); otherwise up (wear, heat). Needs 3+ days spread over 2+ days.
 */
export function project(points: ForecastPoint[], threshold: number, falling: boolean, today = localDay()) {
  const pts = points.map((p) => ({ x: dayNum(p.day), y: p.v }));
  const span = pts.length ? pts[pts.length - 1].x - pts[0].x : 0;
  const none = { etaEarly: null, etaLate: null };
  if (pts.length < 3 || span < 2) return { status: "learning" as const, perMonth: null, etaDays: null, etaDate: null, confidence: 0, ...none };
  const fit = theilSen(pts)!;
  const current = points[points.length - 1].v;
  const perMonth = fit.slope * 30;
  const towards = falling ? fit.slope < 0 : fit.slope > 0;
  const already = falling ? current <= threshold : current >= threshold;
  const gap = Math.abs(current - threshold) || 1;
  if (already) return { status: "urgent" as const, perMonth, etaDays: 0, etaDate: today, confidence: fit.r2, ...none };
  // A trend that moves less than 0.5% of the gap per month is "stable", not a forecast.
  if (!towards || Math.abs(perMonth) < gap * 0.005) return { status: "stable" as const, perMonth, etaDays: null, etaDate: null, confidence: fit.r2, ...none };
  const t0 = dayNum(today);
  const cross = (slope: number) => {
    if (falling ? slope >= 0 : slope <= 0) return null;
    // From today's fitted value, at this slope.
    const fitted = fit.slope * t0 + fit.intercept;
    return Math.max(0, Math.round((threshold - fitted) / slope));
  };
  const xCross = (threshold - fit.intercept) / fit.slope;
  const etaDays = Math.max(0, Math.round(xCross - t0));
  const date = (d: number | null) => (d == null ? null : new Date((t0 + d) * DAY_MS).toISOString().slice(0, 10));
  // Steeper slope = sooner. For falling series the steeper slope is the lower one.
  const soon = cross(falling ? fit.slopeLow : fit.slopeHigh);
  const late = cross(falling ? fit.slopeHigh : fit.slopeLow);
  const status = etaDays < 30 ? ("urgent" as const) : etaDays < 120 ? ("soon" as const) : ("ok" as const);
  return { status, perMonth, etaDays, etaDate: date(etaDays), confidence: fit.r2, etaEarly: date(soon != null ? Math.min(soon, etaDays) : etaDays), etaLate: late == null ? null : date(Math.max(late, etaDays)) };
}

/**
 * End-of-period projection: so far + remaining days at your typical daily amount, with a range from
 * how much your days vary (25th to 75th percentile of recent days).
 */
export function projectPeriod(soFar: number, daily: number[], remainingDays: number) {
  const usable = daily.filter((v) => Number.isFinite(v) && v >= 0);
  if (!usable.length) return { value: soFar, low: soFar, high: soFar };
  const typical = quantile(usable, 0.5);
  return { value: soFar + typical * remainingDays, low: soFar + quantile(usable, 0.25) * remainingDays, high: soFar + quantile(usable, 0.75) * remainingDays };
}

// ---------------------------------------------------------------- collection

function upsert(db: Db, metric: string, key: string, value: number, day = localDay()) {
  db.run("INSERT INTO metric_daily (day, metric, key, value) VALUES (?, ?, ?, ?) ON CONFLICT(day, metric, key) DO UPDATE SET value = excluded.value", day, metric, key, value);
}
function upsertMax(db: Db, metric: string, key: string, value: number, day = localDay()) {
  db.run("INSERT INTO metric_daily (day, metric, key, value) VALUES (?, ?, ?, ?) ON CONFLICT(day, metric, key) DO UPDATE SET value = MAX(value, excluded.value)", day, metric, key, value);
}

/** Record today's values (called hourly; the last reading of the day wins, or the highest for heat). */
export async function recordDaily(db: Db) {
  try {
    for (const d of await system.disks()) {
      const key = d.id.replace(/[^A-Za-z]/g, "").toUpperCase();
      if (!key) continue;
      upsert(db, "disk_free", key, d.freeBytes);
      upsert(db, "disk_size", key, d.sizeBytes);
    }
  } catch {
    /* disks unavailable */
  }
  try {
    const b = (await battery.status()).batteries[0];
    if (b?.energyFullWh && b.energyDesignWh) upsert(db, "battery_health", "0", (b.energyFullWh / b.energyDesignWh) * 100);
  } catch {
    /* no battery */
  }
  try {
    const t = await health.sample();
    if (t.maxC != null && t.maxC > 0 && t.maxC < 130) upsertMax(db, "temp_max", "cpu", t.maxC);
  } catch {
    /* no thermal sensors reported */
  }
  try {
    for (const w of await ps<{ name: string; wear: number | null }>("disk_wear", {}, 30_000)) if (w.wear != null) upsert(db, "disk_wear", w.name.slice(0, 120), w.wear);
  } catch {
    /* wear needs administrator rights on most PCs */
  }
}

function series(db: Db, metric: string, key: string, days: number): ForecastPoint[] {
  const since = localDay(new Date(Date.now() - days * DAY_MS));
  return db.all<{ day: string; value: number }>("SELECT day, value FROM metric_daily WHERE metric = ? AND key = ? AND day >= ? ORDER BY day", metric, key, since).map((r) => ({ day: r.day, v: r.value }));
}

/** Battery history ORBIT already keeps (battery_snapshot), one point per day, so the forecast starts with data. */
function batteryHistory(db: Db, days: number): ForecastPoint[] {
  const since = new Date(Date.now() - days * DAY_MS).toISOString();
  const rows = db.all<{ ts: string; full: number; design: number }>(
    "SELECT ts, energy_full_wh AS full, energy_design_wh AS design FROM battery_snapshot WHERE battery_index = 0 AND ts >= ? AND energy_full_wh > 0 AND energy_design_wh > 0 ORDER BY ts",
    since,
  );
  const byDay = new Map<string, number>();
  for (const r of rows) byDay.set(localDay(new Date(r.ts)), (r.full / r.design) * 100);
  return [...byDay].map(([day, v]) => ({ day, v }));
}

/** Hours a full battery lasts, per day: full capacity ÷ the average draw while on battery. */
export function runtimeHistory(rows: { ts: string; state: string | null; rate: number | null; full: number | null }[]): ForecastPoint[] {
  const by = new Map<string, { w: number[]; full: number }>();
  for (const r of rows) {
    if (r.state !== "discharging" || r.rate == null || !r.full) continue;
    const w = Math.abs(r.rate);
    if (w < 1 || w > 300) continue;
    const day = localDay(new Date(r.ts));
    const e = by.get(day) ?? { w: [], full: r.full };
    e.w.push(w);
    e.full = r.full;
    by.set(day, e);
  }
  return [...by]
    .filter(([, e]) => e.w.length >= 3)
    .map(([day, e]) => ({ day, v: Math.round((e.full / quantile(e.w, 0.5)) * 10) / 10 }))
    .sort((a, b) => a.day.localeCompare(b.day));
}

type Base = Omit<Forecast, "perMonth" | "etaDays" | "etaDate" | "etaEarly" | "etaLate" | "status" | "confidence" | "daysCollected" | "minDays">;
const LEARNING = { status: "learning" as const, perMonth: null, etaDays: null, etaDate: null, confidence: 0, etaEarly: null, etaLate: null };
/**
 * Slow-moving things (battery health, wear, heat, memory, start-up) need a week before a date is
 * forecast; free space moves fast enough for three days. A shaky trend (fit under 25%) is never
 * "act now": it's shown as "soon" with its low confidence.
 */
function build(base: Base, falling: boolean, minDays = 7): Forecast {
  const span = base.points.length >= 2 ? dayNum(base.points.at(-1)!.day) - dayNum(base.points[0].day) + 1 : base.points.length;
  const enough = base.points.length >= Math.min(3, minDays) && span >= minDays;
  const p = enough ? project(base.points, base.threshold, falling) : LEARNING;
  const status = p.status === "urgent" && p.confidence < 0.25 && (p.etaDays ?? 0) > 0 ? ("soon" as const) : p.status;
  return { ...base, ...p, status, daysCollected: base.points.length, minDays };
}

export async function forecasts(db: Db): Promise<Forecast[]> {
  const out: Forecast[] = [];

  // ---- storage
  const keys = db.all<{ key: string }>("SELECT DISTINCT key FROM metric_daily WHERE metric = 'disk_free' ORDER BY key").map((r) => r.key);
  for (const key of keys) {
    const points = series(db, "disk_free", key, 90);
    const size = db.get<{ value: number }>("SELECT value FROM metric_daily WHERE metric = 'disk_size' AND key = ? ORDER BY day DESC LIMIT 1", key)?.value ?? 0;
    if (!size) continue;
    // "Full" = less than 3% or 2 GB left, whichever is more: Windows struggles below that.
    const threshold = Math.max(2 * 1024 ** 3, size * 0.03);
    out.push(
      build(
        {
          id: `disk-${key}`,
          kind: "disk",
          group: "storage",
          label: `Drive ${key}:`,
          unit: "bytes",
          current: points.at(-1)?.v ?? null,
          threshold,
          thresholdLabel: "full",
          points,
          note: null,
          explain: `Free space on ${key}: each day's last reading. "Full" means under 3% (or 2 GB) left, when Windows updates fail and the PC slows down.`,
          advice: "Clear temporary files and the Recycle Bin, or move videos and downloads to another drive.",
          action: { route: "cleanup", label: "Open Cleanup" },
        },
        true,
        3,
      ),
    );
  }
  const wearKeys = db.all<{ key: string }>("SELECT DISTINCT key FROM metric_daily WHERE metric = 'disk_wear'").map((r) => r.key);
  for (const key of wearKeys) {
    const points = series(db, "disk_wear", key, 365);
    out.push(
      build(
        {
          id: `wear-${key}`,
          kind: "wear",
          group: "storage",
          label: key,
          unit: "%",
          current: points.at(-1)?.v ?? null,
          threshold: 100,
          thresholdLabel: "rated life",
          points,
          note: null,
          explain: "How much of the drive's rated write life is used, as the drive reports it. Drives often keep working past 100%, but failures become likelier.",
          advice: "Keep a backup. Past 90%, plan a replacement.",
          action: { route: "storage", label: "Open Storage map" },
        },
        false,
      ),
    );
  }
  if (!wearKeys.length)
    out.push({
      id: "wear",
      kind: "wear",
      group: "storage",
      label: "Drive wear",
      unit: "%",
      current: null,
      threshold: 100,
      thresholdLabel: "rated life",
      perMonth: null,
      etaDays: null,
      etaDate: null,
      etaEarly: null,
      etaLate: null,
      status: "unavailable",
      confidence: 0,
      daysCollected: 0,
      points: [],
      note: "Needs admin",
      minDays: 7,
      explain: "Windows only shares drive wear with programs running as administrator.",
      advice: null,
      action: null,
    });

  // ---- battery
  const merged = new Map<string, number>();
  for (const p of batteryHistory(db, 180)) merged.set(p.day, p.v);
  for (const p of series(db, "battery_health", "0", 180)) merged.set(p.day, p.v);
  const bpts = [...merged].sort(([a], [b]) => a.localeCompare(b)).map(([day, v]) => ({ day, v }));
  if (bpts.length) {
    const cur = bpts.at(-1)!.v;
    // The next step down: 80% (noticeably shorter), then 60, 40, 20.
    const threshold = [80, 60, 40, 20].find((t) => cur > t) ?? 10;
    out.push(
      build(
        {
          id: "battery",
          kind: "battery",
          group: "battery",
          label: "Battery health",
          unit: "%",
          current: cur,
          threshold,
          thresholdLabel: `${threshold}% capacity`,
          points: bpts,
          note: null,
          explain: `How much charge the battery holds compared with new. Below ${threshold}% you'll notice it running out sooner.`,
          advice: "Heat and sitting at 100% wear batteries fastest: use a charge limit if your laptop has one, and keep vents clear.",
          action: { route: "battery", label: "Open Battery" },
        },
        true,
      ),
    );
  }
  const snaps = db.all<{ ts: string; state: string | null; rate: number | null; full: number | null; percent: number | null }>(
    "SELECT ts, state, energy_rate_w AS rate, energy_full_wh AS full, percent FROM battery_snapshot WHERE battery_index = 0 AND ts >= ? ORDER BY ts",
    new Date(Date.now() - 90 * DAY_MS).toISOString(),
  );
  const rpts = runtimeHistory(snaps);
  if (rpts.length) {
    out.push(
      build(
        {
          id: "runtime",
          kind: "runtime",
          group: "battery",
          label: "Battery life per charge",
          unit: "hours",
          current: rpts.at(-1)!.v,
          threshold: 2,
          thresholdLabel: "under 2 hours",
          points: rpts,
          note: null,
          explain: "Hours a full battery lasts the way you use the PC: full capacity divided by your typical draw on battery. It falls as the battery ages and as apps get heavier.",
          advice: "Lower brightness, close background apps and use Best power efficiency on battery.",
          action: { route: "usage", label: "See what drains it" },
        },
        true,
      ),
    );
  }
  // Today: when the charge reaches 20% at the current rate (only while on battery).
  const last = snaps.at(-1);
  if (last && last.state === "discharging" && last.percent != null && last.rate && last.full && Date.now() - Date.parse(last.ts) < 15 * 60_000) {
    const whNow = (last.percent / 100) * last.full;
    const wh20 = 0.2 * last.full;
    const hrs = Math.max(0, (whNow - wh20) / Math.abs(last.rate));
    const at = new Date(Date.now() + hrs * 3600_000);
    const today = snaps.filter((s) => localDay(new Date(s.ts)) === localDay() && s.percent != null);
    out.push({
      id: "today",
      kind: "today",
      group: "battery",
      label: "Today's charge",
      unit: "%",
      current: last.percent,
      threshold: 20,
      thresholdLabel: "20%",
      perMonth: null,
      // Fractional days until 20% (the page draws the line out to it).
      etaDays: hrs / 24,
      etaDate: localDay(at),
      etaEarly: null,
      etaLate: null,
      status: last.percent <= 20 ? "urgent" : hrs < 1 ? "soon" : "ok",
      confidence: 1,
      daysCollected: 1,
      points: today.map((s) => ({ day: s.ts, v: s.percent! })),
      note: null,
      minDays: 0,
      headline: last.percent <= 20 ? "Charge now" : `20% at ${at.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`,
      explain: `At the current draw (${Math.abs(last.rate).toFixed(1)} W) the battery reaches 20% in about ${hrs >= 1 ? `${hrs.toFixed(1)} hours` : `${Math.round(hrs * 60)} minutes`}. Heavier work brings that forward.`,
      advice: hrs < 1 ? "Plug in soon, or switch to Best power efficiency." : null,
      action: { route: "battery", label: "Open Battery" },
    });
  }

  // ---- money and data: this month, projected to the end of the month
  try {
    const s = costs.summary(db);
    const cfg = getSetting<CostConfig>(db, "costs.config");
    const rate = cfg.display?.rate ?? 1;
    const currency = cfg.display?.currency ?? s.currency;
    const now = new Date();
    const monthKey = localDay(now).slice(0, 7);
    const inMonth = s.days.filter((d) => d.day.startsWith(monthKey));
    const remaining = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate() - now.getDate() + (1 - (now.getHours() * 60 + now.getMinutes()) / 1440);
    const recent = s.days.slice(-15, -1).filter((d) => d.kwh > 0 || d.rxBytes + d.txBytes > 0);
    const endLabel = new Date(now.getFullYear(), now.getMonth() + 1, 0).toLocaleDateString(undefined, { day: "numeric", month: "short" });
    if (inMonth.length) {
      let cum = 0;
      const cpts = inMonth.map((d) => ({ day: d.day, v: (cum += (d.power + d.internet) * rate) }));
      const soFar = cpts.at(-1)!.v;
      const pr = projectPeriod(
        soFar,
        recent.map((d) => (d.power + d.internet) * rate),
        remaining,
      );
      out.push({
        id: "bill",
        kind: "money",
        group: "money",
        label: "This month's electricity + internet",
        unit: "money",
        currency,
        current: soFar,
        threshold: pr.value,
        thresholdLabel: "projected",
        perMonth: null,
        etaDays: null,
        etaDate: null,
        etaEarly: null,
        etaLate: null,
        projected: recent.length >= 3 ? { ...pr, by: endLabel } : null,
        minDays: 3,
        status: recent.length >= 3 ? "ok" : "learning",
        confidence: recent.length >= 7 ? 0.8 : 0.4,
        daysCollected: recent.length,
        points: cpts,
        note: null,
        explain:
          recent.length >= 3
            ? `So far this month, plus the rest of the month at your typical day (from the last ${recent.length} days). The range covers quieter and busier days. This PC only, at your tariff.`
            : "So far this month for this PC, at your tariff. A month-end projection appears after 3 days of use.",
        advice: null,
        action: { route: "costs", label: "Open Costs" },
      });
      let cb = 0;
      const dpts = inMonth.map((d) => ({ day: d.day, v: (cb += d.rxBytes + d.txBytes) }));
      const dpr = projectPeriod(
        dpts.at(-1)!.v,
        recent.map((d) => d.rxBytes + d.txBytes),
        remaining,
      );
      out.push({
        id: "data",
        kind: "data",
        group: "money",
        label: "This month's data",
        unit: "bytes",
        current: dpts.at(-1)!.v,
        threshold: dpr.value,
        thresholdLabel: "projected",
        perMonth: null,
        etaDays: null,
        etaDate: null,
        etaEarly: null,
        etaLate: null,
        projected: recent.length >= 3 ? { ...dpr, by: endLabel } : null,
        minDays: 3,
        status: recent.length >= 3 ? "ok" : "learning",
        confidence: recent.length >= 7 ? 0.8 : 0.4,
        daysCollected: recent.length,
        points: dpts,
        note: null,
        explain: "Downloads and uploads on this PC this month, projected to the end of the month at your typical day.",
        advice: cfg.internet.kind === "data" ? "On a data plan, big updates and cloud sync are the usual surprises: check App usage." : null,
        action: { route: "usage", label: "See which apps" },
      });
    }
  } catch {
    /* costs not ready */
  }

  // ---- performance
  const heat = series(db, "temp_max", "cpu", 120);
  if (heat.length)
    out.push(
      build(
        {
          id: "heat",
          kind: "heat",
          group: "performance",
          label: "Hottest each day",
          unit: "celsius",
          current: heat.at(-1)!.v,
          threshold: 95,
          thresholdLabel: "throttling heat",
          points: heat,
          note: null,
          explain: "The highest temperature Windows reported each day. A slow climb over weeks usually means dust in the fan or dried thermal paste; near 95 °C the processor slows itself down.",
          advice: "Clean the vents and fan, keep the laptop off soft surfaces, and try Cooling mode on hot days.",
          action: { route: "health", label: "Open Machine health" },
        },
        false,
      ),
    );
  const memRows = db.all<{ ts: number; data: string }>("SELECT ts, data FROM rewind_minute WHERE ts >= ?", Date.now() - 14 * DAY_MS);
  const memBy = new Map<string, number[]>();
  for (const r of memRows) {
    try {
      const m = (JSON.parse(r.data) as { mem: number | null }).mem;
      if (m == null) continue;
      const d = localDay(new Date(r.ts));
      (memBy.get(d) ?? memBy.set(d, []).get(d)!).push(m);
    } catch {
      /* skip */
    }
  }
  const mpts = [...memBy]
    .filter(([, v]) => v.length >= 30)
    .map(([day, v]) => ({ day, v: Math.round(quantile(v, 0.95) * 10) / 10 }))
    .sort((a, b) => a.day.localeCompare(b.day));
  if (mpts.length)
    out.push(
      build(
        {
          id: "memory",
          kind: "memory",
          group: "performance",
          label: "Memory at busy times",
          unit: "%",
          current: mpts.at(-1)!.v,
          threshold: 90,
          thresholdLabel: "90% (slowdowns)",
          points: mpts,
          note: null,
          explain: "How full memory gets in your busiest moments each day (95th percentile, from Rewind). Past 90% Windows starts swapping to disk and everything feels slower.",
          advice: "Close tabs and apps you aren't using, remove start-up apps you don't need, or add RAM if your laptop allows it.",
          action: { route: "startup", label: "Open Startup" },
        },
        false,
      ),
    );
  const boots = db.all<{ boot_at: string; boot_ms: number | null; logon_ms: number | null }>("SELECT boot_at, boot_ms, logon_ms FROM boot_record WHERE boot_at >= ? ORDER BY boot_at", new Date(Date.now() - 180 * DAY_MS).toISOString());
  const bootBy = new Map<string, number[]>();
  for (const b of boots) {
    const ms = b.boot_ms ?? b.logon_ms;
    if (!ms || ms <= 0 || ms > 30 * 60_000) continue;
    const d = localDay(new Date(b.boot_at));
    (bootBy.get(d) ?? bootBy.set(d, []).get(d)!).push(ms / 1000);
  }
  const bpts2 = [...bootBy].map(([day, v]) => ({ day, v: Math.round(quantile(v, 0.5)) })).sort((a, b) => a.day.localeCompare(b.day));
  if (bpts2.length)
    out.push(
      build(
        {
          id: "boot",
          kind: "boot",
          group: "performance",
          label: "Start-up time",
          unit: "seconds",
          current: bpts2.at(-1)!.v,
          threshold: 90,
          thresholdLabel: "90 s (slow)",
          points: bpts2,
          note: null,
          explain: "How long Windows takes from power-on until it's ready, as Windows records it. It creeps up as more apps start with Windows.",
          advice: "Turn off start-up apps you don't need right after signing in.",
          action: { route: "startup", label: "Open Startup" },
        },
        false,
      ),
    );

  // ---- habits: screen time this week
  try {
    const now = new Date();
    const dow = (now.getDay() + 6) % 7; // Monday = 0
    const monday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - dow);
    const rows = db.all<{ day: string; s: number }>("SELECT day, SUM(seconds) AS s FROM app_usage WHERE day >= ? GROUP BY day ORDER BY day", localDay(new Date(monday.getTime() - 28 * DAY_MS)));
    const week = rows.filter((r) => r.day >= localDay(monday));
    if (rows.length >= 2) {
      let cum = 0;
      const spts = week.map((r) => ({ day: r.day, v: Math.round(((cum += r.s) / 3600) * 10) / 10 }));
      const soFar = spts.at(-1)?.v ?? 0;
      const past = rows.filter((r) => r.day < localDay(now)).map((r) => r.s / 3600);
      const remaining = 7 - dow - (now.getHours() * 60 + now.getMinutes()) / 1440;
      const pr = projectPeriod(soFar, past.slice(-21), remaining);
      const lastWeek = rows.filter((r) => r.day >= localDay(new Date(monday.getTime() - 7 * DAY_MS)) && r.day < localDay(monday)).reduce((a, r) => a + r.s / 3600, 0);
      out.push({
        id: "screen",
        kind: "screen",
        group: "habits",
        label: "Screen time this week",
        unit: "hours",
        current: soFar,
        threshold: pr.value,
        thresholdLabel: "projected",
        perMonth: null,
        etaDays: null,
        etaDate: null,
        etaEarly: null,
        etaLate: null,
        projected: past.length >= 3 ? { ...pr, by: "Sunday" } : null,
        minDays: 3,
        status: past.length >= 3 ? "ok" : "learning",
        confidence: past.length >= 7 ? 0.8 : 0.4,
        daysCollected: past.length,
        points: spts,
        note: lastWeek > 0 ? `Last week: ${lastWeek.toFixed(1)} h` : null,
        explain: `Active time at this PC so far this week, plus the rest of the week at your typical day.${lastWeek > 0 ? ` Last week was ${lastWeek.toFixed(1)} hours.` : ""}`,
        advice: null,
        action: { route: "screentime", label: "Open Screen time" },
      });
    }
  } catch {
    /* no screen time yet */
  }

  return out;
}
