// Cost estimates: electricity (KPLC-style domestic tariff) and internet (fibre plan or per-GB data).
// Pure functions; the numbers are approximate and every rate is editable in the app.
import { invalid } from "./errors";

export interface TariffBand {
  /** Upper limit of the band in kWh per month; null = no limit. */
  upTo: number | null;
  /** Base energy charge per kWh. */
  rate: number;
}

export interface CostConfig {
  currency: string;
  tariff: {
    bands: TariffBand[];
    /** Fuel energy cost, forex and inflation adjustments and levies, per kWh. */
    passThrough: number;
    /** Rural Electrification Programme levy, % of the base energy charge. */
    repPct: number;
    vatPct: number;
    /** The whole home's typical monthly use: picks the band. */
    householdKwh: number;
  };
  /** Power model for when the battery can't measure it. null = pick for this PC. */
  device: { idleW: number | null; maxW: number | null; screenW: number | null };
  internet: { kind: "fibre" | "data" | "none"; plan: string; monthly: number; perGb: number };
  /** Show amounts in another currency: 1 unit of `currency` = `rate` units of `display.currency`. */
  display?: { currency: string; rate: number; asOf: string | null };
  /** Time-of-use pricing, if the user's tariff has it: a cheaper window each day. */
  tou?: { enabled: boolean; start: number; end: number; discountPct: number };
}

/** Rough rates per 1 KES, for when there's no fetched rate (editable on the page). */
export const KES_RATES: Record<string, number> = { KES: 1, USD: 1 / 129, EUR: 1 / 150, GBP: 1 / 174, UGX: 28.4, TZS: 20.5, RWF: 11.1, ZAR: 0.14, NGN: 11.9, INR: 0.68, AED: 0.0285 };

export const DEFAULT_COST_CONFIG: CostConfig = {
  currency: "KES",
  tariff: {
    bands: [
      { upTo: 30, rate: 12.22 },
      { upTo: 100, rate: 16.54 },
      { upTo: null, rate: 19.08 },
    ],
    passThrough: 4.6,
    repPct: 5,
    vatPct: 16,
    householdKwh: 150,
  },
  device: { idleW: null, maxW: null, screenW: null },
  internet: { kind: "fibre", plan: "Home fibre 15 Mbps", monthly: 2999, perGb: 100 },
  display: { currency: "KES", rate: 1, asOf: null },
};

/** Example plans (prices change: the page says to check the provider). */
export const INTERNET_PRESETS = [
  { plan: "Home fibre 15 Mbps", kind: "fibre", monthly: 2999 },
  { plan: "Home fibre 30 Mbps", kind: "fibre", monthly: 4100 },
  { plan: "Home fibre 80 Mbps", kind: "fibre", monthly: 6299 },
  { plan: "Home fibre 500 Mbps", kind: "fibre", monthly: 12499 },
  { plan: "Mobile data", kind: "data", monthly: 0 },
] as const;

const fin = (v: unknown, lo: number, hi: number, field: string) => {
  if (typeof v !== "number" || !Number.isFinite(v) || v < lo || v > hi) throw invalid(`${field} must be a number ${lo}..${hi}`);
  return v;
};
const optW = (v: unknown, field: string) => (v == null ? null : fin(v, 0, 5000, field));

export function validateCostConfig(v: unknown): CostConfig {
  if (!v || typeof v !== "object") throw invalid("costs.config: expected an object");
  const c = v as CostConfig;
  if (typeof c.currency !== "string" || !/^[A-Za-z$€£¥₹ .]{1,6}$/.test(c.currency)) throw invalid("currency: up to 6 letters");
  const t = c.tariff;
  if (!t || !Array.isArray(t.bands) || t.bands.length < 1 || t.bands.length > 8) throw invalid("tariff: 1 to 8 bands");
  t.bands.forEach((b, i) => {
    if (b.upTo !== null) fin(b.upTo, 0, 1e6, `band ${i + 1} limit`);
    fin(b.rate, 0, 1e4, `band ${i + 1} rate`);
  });
  fin(t.passThrough, 0, 1e4, "pass-through charges");
  fin(t.repPct, 0, 100, "REP levy");
  fin(t.vatPct, 0, 100, "VAT");
  fin(t.householdKwh, 0, 1e6, "household use");
  if (!c.device) throw invalid("device: missing");
  optW(c.device.idleW, "idle watts");
  optW(c.device.maxW, "busy watts");
  optW(c.device.screenW, "screen watts");
  const n = c.internet;
  if (!n || !["fibre", "data", "none"].includes(n.kind)) throw invalid("internet: unknown plan type");
  if (typeof n.plan !== "string" || n.plan.length > 60 || /[<>\u0000-\u001f]/.test(n.plan)) throw invalid("internet plan: up to 60 characters");
  fin(n.monthly, 0, 1e7, "monthly price");
  fin(n.perGb, 0, 1e5, "price per GB");
  if (c.display != null) {
    if (typeof c.display.currency !== "string" || !/^[A-Z]{3}$/.test(c.display.currency)) throw invalid("display currency: a 3-letter code");
    fin(c.display.rate, 1e-9, 1e9, "exchange rate");
    if (c.display.asOf != null && (typeof c.display.asOf !== "string" || c.display.asOf.length > 40)) throw invalid("exchange rate date");
  }
  if (c.tou != null) {
    if (typeof c.tou.enabled !== "boolean") throw invalid("time-of-use: enabled must be true or false");
    fin(c.tou.start, 0, 23, "off-peak start hour");
    fin(c.tou.end, 0, 23, "off-peak end hour");
    fin(c.tou.discountPct, 0, 90, "off-peak discount");
  }
  return c;
}

/** Is hour h (0..23) in the off-peak window? The window may wrap past midnight (22 -> 6). */
export function offPeak(tou: CostConfig["tou"], h: number): boolean {
  if (!tou?.enabled || tou.start === tou.end) return false;
  return tou.start < tou.end ? h >= tou.start && h < tou.end : h >= tou.start || h < tou.end;
}

export interface HourUse {
  hour: number;
  /** Average energy used in this hour on days the PC was on then. */
  wh: number;
  /** Share of days (of those recorded) with the PC on in this hour. */
  onShare: number;
  price: number;
  offPeak: boolean;
  /** Minutes plugged in at 98 %+ (battery kept full). */
  fullMinutes: number;
}

export interface PowerPlan {
  hours: HourUse[];
  days: number;
  peakHours: number[];
  /** Suggested Windows Update active hours (when you use the PC). */
  activeHours: [number, number] | null;
  /** Money a month from moving the heaviest peak-time hour into the off-peak window. */
  shiftSaving: number | null;
  fullChargeShare: number | null;
}

/** Hour-of-day profile and advice from minute snapshots (pure, for tests). */
export function powerPlan(minutes: { ts: number; watts: number | null; batt: number | null; ac: boolean | null }[], cfg: CostConfig): PowerPlan {
  const { perKwh } = kwhPrice(cfg.tariff);
  const disc = cfg.tou?.enabled ? 1 - cfg.tou.discountPct / 100 : 1;
  const wh = new Array(24).fill(0);
  const dayHours = Array.from({ length: 24 }, () => new Set<string>());
  const full = new Array(24).fill(0);
  let plugged = 0;
  let pluggedFull = 0;
  const days = new Set<string>();
  for (const m of minutes) {
    const d = new Date(m.ts);
    const h = d.getHours();
    const key = `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
    days.add(key);
    dayHours[h].add(key);
    wh[h] += (m.watts ?? 0) / 60;
    if (m.ac) {
      plugged++;
      if ((m.batt ?? 0) >= 98) (pluggedFull++, full[h]++);
    }
  }
  const nDays = Math.max(1, days.size);
  const hours: HourUse[] = wh.map((v, h) => ({
    hour: h,
    wh: dayHours[h].size ? v / dayHours[h].size : 0,
    onShare: dayHours[h].size / nDays,
    price: perKwh * (offPeak(cfg.tou, h) ? disc : 1),
    offPeak: offPeak(cfg.tou, h),
    fullMinutes: full[h],
  }));
  const used = hours.filter((x) => x.onShare >= 0.3).map((x) => x.hour);
  const peakHours = [...hours].filter((x) => x.wh > 0).sort((a, b) => b.wh * b.onShare - a.wh * a.onShare).slice(0, 3).map((x) => x.hour).sort((a, b) => a - b);
  // Windows allows up to 18 active hours; take the first to last regular hour, capped.
  let activeHours: [number, number] | null = null;
  if (used.length) {
    const start = used[0];
    const end = Math.min(start + 18, used[used.length - 1] + 1) % 24;
    activeHours = [start, end];
  }
  let shiftSaving: number | null = null;
  if (cfg.tou?.enabled && cfg.tou.discountPct > 0) {
    const peak = hours.filter((x) => !x.offPeak).sort((a, b) => b.wh * b.onShare - a.wh * a.onShare)[0];
    if (peak) shiftSaving = ((peak.wh * peak.onShare) / 1000) * perKwh * (cfg.tou.discountPct / 100) * 30;
  }
  return { hours, days: days.size, peakHours, activeHours, shiftSaving, fullChargeShare: plugged >= 60 ? pluggedFull / plugged : null };
}

/** The band the household falls in and the all-in price of one kWh. */
export function kwhPrice(t: CostConfig["tariff"]): { band: number; base: number; perKwh: number } {
  let band = t.bands.findIndex((b) => b.upTo == null || t.householdKwh <= b.upTo);
  if (band < 0) band = t.bands.length - 1;
  const base = t.bands[band].rate;
  const perKwh = (base * (1 + t.repPct / 100) + t.passThrough) * (1 + t.vatPct / 100);
  return { band, base, perKwh };
}

/** Watts for this PC from CPU load, when the battery can't measure it. */
export function modelWatts(cpuPct: number, d: CostConfig["device"], hasBattery: boolean): number {
  const idle = d.idleW ?? (hasBattery ? 7 : 40);
  const max = Math.max(idle, d.maxW ?? (hasBattery ? 40 : 150));
  const screen = d.screenW ?? (hasBattery ? 0 : 20);
  const load = Math.max(0, Math.min(100, cpuPct)) / 100;
  // Power rises faster than linearly with load at the low end (turbo, fans).
  return idle + (max - idle) * Math.sqrt(load) * 0.9 + screen;
}

const GB = 1e9;

/** Internet cost for `bytes` over `days` days. Fibre: the plan's share of the month. */
export function internetCost(bytes: number, days: number, daysInMonth: number, n: CostConfig["internet"]): number {
  if (n.kind === "fibre") return (n.monthly * days) / daysInMonth;
  if (n.kind === "data") return (bytes / GB) * n.perGb;
  return 0;
}

export const daysIn = (y: number, m0: number) => new Date(y, m0 + 1, 0).getDate();

/** Month total from the month so far plus the recent daily average for the days left. */
export function projectMonth(soFar: number, recentDaily: number[], dayOfMonth: number, daysInMonth: number, todayFraction: number): number {
  const avg = recentDaily.length ? recentDaily.reduce((a, b) => a + b, 0) / recentDaily.length : 0;
  return soFar + avg * Math.max(0, daysInMonth - dayOfMonth + 1 - todayFraction);
}
