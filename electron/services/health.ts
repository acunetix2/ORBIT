// Machine health: temperatures (ACPI thermal zones through Windows' performance counters, which
// standard users can read), an optional cooling mode the user turns on, and an overall PC health
// score built from what ORBIT already measures. Nothing here changes the system by itself.
import os from "node:os";
import type { Db } from "../db/database";
import { getSetting, setSetting } from "../db/repo";
import { run, SYS } from "../platform/exec";
import { ps } from "../platform/powershell";
import * as battery from "./battery";
import * as driverUpdates from "./driverUpdates";
import * as drivers from "./drivers";
import * as hardware from "./hardware";
import * as power from "./power";

export interface ThermalZone {
  name: string;
  celsius: number;
  /** 100 = not limited; lower means Windows is slowing the CPU to cool it (passive cooling). */
  passiveLimit: number;
  throttled: boolean;
}

export interface ThermalSample {
  t: number;
  /** Hottest zone, °C. */
  maxC: number | null;
  /** CPU utility % (Task Manager's CPU value). */
  cpu: number | null;
  /** CPU speed as % of base clock (over 100 = boosting, under = slowed). */
  perf: number | null;
}

export interface ThermalStatus {
  zones: ThermalZone[];
  fans: { name: string; rpm: number | null; status: string }[];
  cpuMhz: number | null;
  cpuPerf: number | null;
  latest: ThermalSample | null;
  history: ThermalSample[];
  level: "cool" | "warm" | "hot" | "critical" | "unknown";
  alertC: number;
  cooling: { active: boolean; maxStateAc: number | null; maxStateDc: number | null };
  /** Hints about dust/fan wear derived from temperature vs load over the last hour. */
  dust: { verdict: "ok" | "watch" | "clean" | "unknown"; detail: string; samples: number };
}

const history: ThermalSample[] = [];
let lastZones: ThermalZone[] = [];
let lastFans: ThermalStatus["fans"] = [];
let lastMhz: number | null = null;

export const kelvinTenthsToC = (dk: number) => Math.round((dk / 10 - 273.15) * 10) / 10;

export function levelOf(c: number | null, alertC: number): ThermalStatus["level"] {
  if (c == null) return "unknown";
  if (c >= alertC + 5) return "critical";
  if (c >= alertC - 10) return "hot";
  if (c >= 60) return "warm";
  return "cool";
}

/**
 * A PC that runs hot while doing little usually has blocked vents, a dusty heatsink or a tired
 * fan. Look only at samples where the CPU was lightly loaded.
 */
export function dustVerdict(samples: ThermalSample[]): ThermalStatus["dust"] {
  const light = samples.filter((s) => s.maxC != null && s.cpu != null && s.cpu < 20);
  if (light.length < 30) return { verdict: "unknown", detail: "Needs a few more minutes of light use to judge cooling.", samples: light.length };
  const temps = light.map((s) => s.maxC!).sort((a, b) => a - b);
  const median = temps[Math.floor(temps.length / 2)];
  if (median >= 70)
    return { verdict: "clean", detail: `Runs at about ${Math.round(median)} °C even while nearly idle. The vents, fan or heatsink likely need cleaning.`, samples: light.length };
  if (median >= 58)
    return { verdict: "watch", detail: `About ${Math.round(median)} °C at light load: a little warm. Keep the vents clear and plan a clean if it climbs.`, samples: light.length };
  return { verdict: "ok", detail: `About ${Math.round(median)} °C at light load: cooling looks healthy.`, samples: light.length };
}

/** Called by the sampler every 10 s; keeps an hour of samples in memory. */
export async function sample(): Promise<ThermalSample> {
  const [r] = await ps<{ zones: unknown; perf: number | null; mhz: number | null; util: number | null; fans: unknown }>("thermal", {}, 20_000);
  const zones = (Array.isArray(r?.zones) ? r.zones : r?.zones ? [r.zones] : []) as { name: string; dk: number; k: number; passive: number; throttle: number }[];
  lastZones = zones
    .map((z) => ({
      name: String(z.name).replace(/^\\_tz\./i, "").toUpperCase(),
      celsius: z.dk > 0 ? kelvinTenthsToC(z.dk) : kelvinTenthsToC(z.k * 10),
      passiveLimit: z.passive || 100,
      throttled: (z.passive > 0 && z.passive < 100) || z.throttle > 0,
    }))
    .filter((z) => z.celsius > -20 && z.celsius < 150);
  const fans = (Array.isArray(r?.fans) ? r.fans : r?.fans ? [r.fans] : []) as { name: string; rpm: number | null; status: string }[];
  lastFans = fans.map((f) => ({ name: String(f.name || "Fan"), rpm: typeof f.rpm === "number" && f.rpm > 0 ? f.rpm : null, status: String(f.status || "") }));
  lastMhz = typeof r?.mhz === "number" ? r.mhz : null;
  const s: ThermalSample = {
    t: Date.now(),
    maxC: lastZones.length ? Math.max(...lastZones.map((z) => z.celsius)) : null,
    cpu: typeof r?.util === "number" ? Math.min(100, Math.round(r.util * 10) / 10) : null,
    perf: typeof r?.perf === "number" ? Math.round(r.perf) : null,
  };
  history.push(s);
  if (history.length > 360) history.splice(0, history.length - 360);
  return s;
}

async function maxState(): Promise<{ ac: number | null; dc: number | null }> {
  try {
    const out = await run(SYS.powercfg, ["/query", "SCHEME_CURRENT", "SUB_PROCESSOR", "PROCTHROTTLEMAX"], { timeoutMs: 10_000 });
    return power.parseAcDc(out.stdout);
  } catch {
    return { ac: null, dc: null };
  }
}

export async function thermal(db: Db): Promise<ThermalStatus> {
  const latest = history[history.length - 1] ?? null;
  const alertC = getSetting<number>(db, "health.tempAlertC");
  const ms = await maxState();
  return {
    zones: lastZones,
    fans: lastFans,
    cpuMhz: lastMhz,
    cpuPerf: latest?.perf ?? null,
    latest,
    history: history.slice(),
    level: levelOf(latest?.maxC ?? null, alertC),
    alertC,
    cooling: { active: getSetting<boolean>(db, "health.coolingActive"), maxStateAc: ms.ac, maxStateDc: ms.dc },
    dust: dustVerdict(history),
  };
}

async function setMaxState(ac: number, dc: number) {
  const pc = (args: string[]) => run(SYS.powercfg, args, { timeoutMs: 10_000 }).then((r) => {
    if (r.code !== 0) throw new Error(r.stderr || r.stdout || "powercfg failed");
  });
  await pc(["/setacvalueindex", "SCHEME_CURRENT", "SUB_PROCESSOR", "PROCTHROTTLEMAX", String(ac)]);
  await pc(["/setdcvalueindex", "SCHEME_CURRENT", "SUB_PROCESSOR", "PROCTHROTTLEMAX", String(dc)]);
  await pc(["/setactive", "SCHEME_CURRENT"]);
}

/**
 * Cooling mode: cap the CPU at `capPercent` of its maximum speed (which removes turbo boost, the
 * main heat source) and switch the power mode to best efficiency. The previous values are saved
 * and restored when cooling mode is turned off.
 */
export async function setCooling(db: Db, on: boolean, capPercent = 80) {
  const active = getSetting<boolean>(db, "health.coolingActive");
  if (on) {
    if (!active) {
      const cur = await maxState();
      setSetting(db, "health.savedMaxStateAc", Math.max(5, cur.ac ?? 100));
      setSetting(db, "health.savedMaxStateDc", Math.max(5, cur.dc ?? 100));
    }
    await setMaxState(capPercent, capPercent);
    await power.setMode("efficiency").catch(() => {});
    setSetting(db, "health.coolingActive", true);
  } else {
    await setMaxState(getSetting<number>(db, "health.savedMaxStateAc"), getSetting<number>(db, "health.savedMaxStateDc"));
    await power.setMode("balanced").catch(() => {});
    setSetting(db, "health.coolingActive", false);
  }
}

// ------------------------------------------------------------ overall PC health
export interface HealthFactor {
  id: string;
  label: string;
  status: "good" | "fair" | "poor" | "unknown";
  /** 0-100 for this factor. */
  score: number;
  detail: string;
  /** Route in ORBIT where it can be fixed or seen in detail. */
  route: string | null;
}

export interface HealthReport {
  score: number;
  grade: "Excellent" | "Good" | "Fair" | "Needs attention";
  factors: HealthFactor[];
  checkedAt: string;
}

const statusOf = (score: number): HealthFactor["status"] => (score >= 80 ? "good" : score >= 55 ? "fair" : "poor");

export async function report(db: Db): Promise<HealthReport> {
  const factors: HealthFactor[] = [];
  const add = (f: Omit<HealthFactor, "status"> & { status?: HealthFactor["status"] }) => factors.push({ ...f, status: f.status ?? statusOf(f.score) });

  // Temperature (take a reading now if the sampler hasn't run yet)
  if (!history.length) await sample().catch(() => {});
  const t = history[history.length - 1]?.maxC ?? null;
  const alertC = getSetting<number>(db, "health.tempAlertC");
  if (t == null) add({ id: "temp", label: "Temperature", score: 0, status: "unknown", detail: "Windows doesn't report a temperature on this PC.", route: "health" });
  else add({ id: "temp", label: "Temperature", score: t < 60 ? 100 : t < alertC - 10 ? 80 : t < alertC ? 55 : 25, detail: `${Math.round(t)} °C now`, route: "health" });

  // Cooling / dust
  const d = dustVerdict(history);
  add({ id: "cooling", label: "Cooling & dust", score: d.verdict === "ok" ? 100 : d.verdict === "watch" ? 70 : d.verdict === "clean" ? 35 : 0, status: d.verdict === "unknown" ? "unknown" : undefined, detail: d.detail, route: "health" });

  // Battery wear
  try {
    const b = (await battery.status()).batteries[0];
    if (b && b.energyFullWh && b.energyDesignWh) {
      const h = Math.round((b.energyFullWh / b.energyDesignWh) * 100);
      add({ id: "battery", label: "Battery health", score: h >= 80 ? 100 : h >= 65 ? 70 : h >= 50 ? 45 : 20, detail: `${h}% of its original capacity${b.cycleCount ? `, ${b.cycleCount} cycles` : ""}`, route: "battery" });
    } else if (b) add({ id: "battery", label: "Battery health", score: 0, status: "unknown", detail: "Capacity not reported by the battery.", route: "battery" });
  } catch {
    /* no battery */
  }

  // Storage health and space
  try {
    const s = await hardware.specs();
    const bad = s.storage.filter((x) => x.health && !/healthy/i.test(x.health));
    add({ id: "disk", label: "Drive health", score: bad.length ? 20 : s.storage.length ? 100 : 0, status: s.storage.length ? undefined : "unknown", detail: bad.length ? `${bad.map((b) => b.name).join(", ")}: ${bad[0].health}` : `${s.storage.length} drive${s.storage.length === 1 ? "" : "s"} report healthy`, route: "about" });
    const sys = s.volumes.find((v) => v.letter.toUpperCase() === (process.env.SystemDrive ?? "C:")[0]) ?? s.volumes[0];
    if (sys) {
      const free = sys.freeBytes / sys.sizeBytes;
      add({ id: "space", label: "Free space", score: free > 0.2 ? 100 : free > 0.1 ? 65 : free > 0.05 ? 35 : 10, detail: `${Math.round(free * 100)}% free on ${sys.letter}:`, route: "about" });
    }
  } catch {
    /* specs unavailable */
  }

  // Memory pressure
  const memUsed = 1 - os.freemem() / os.totalmem();
  add({ id: "memory", label: "Memory", score: memUsed < 0.75 ? 100 : memUsed < 0.88 ? 70 : 40, detail: `${Math.round(memUsed * 100)}% in use`, route: "programs" });

  // Drivers
  try {
    const dr = await drivers.scan(false);
    const bad = dr.drivers.filter((x) => x.health === "problem").length;
    add({ id: "drivers", label: "Drivers", score: bad === 0 ? 100 : bad <= 2 ? 60 : 30, detail: bad ? `${bad} device${bad === 1 ? "" : "s"} with driver problems` : "No driver problems", route: "drivers" });
  } catch {
    /* drivers unavailable */
  }
  const rec = driverUpdates.current().updates.filter((u) => u.advice === "recommended").length;
  if (driverUpdates.current().checkedAt) add({ id: "updates", label: "Driver updates", score: rec ? 75 : 100, detail: rec ? `${rec} recommended update${rec === 1 ? "" : "s"} waiting` : "Up to date", route: "drivers" });

  // Uptime
  const days = os.uptime() / 86400;
  add({ id: "uptime", label: "Restarted recently", score: days < 7 ? 100 : days < 14 ? 75 : 50, detail: days < 1 ? "Restarted today" : `Running for ${Math.floor(days)} day${Math.floor(days) === 1 ? "" : "s"} without a restart`, route: null });

  // Maintenance
  const last = getSetting<string>(db, "maintenance.lastCleaned");
  const months = getSetting<number>(db, "maintenance.intervalMonths");
  if (!last) add({ id: "maintenance", label: "Physical cleaning", score: 60, detail: "No cleaning recorded yet", route: "health" });
  else {
    const age = (Date.now() - Date.parse(last)) / (30.44 * 86400_000);
    add({ id: "maintenance", label: "Physical cleaning", score: age < months ? 100 : age < months * 1.5 ? 65 : 35, detail: `Cleaned ${age < 1 ? "this month" : `${Math.floor(age)} month${Math.floor(age) === 1 ? "" : "s"} ago`}`, route: "health" });
  }

  const known = factors.filter((f) => f.status !== "unknown");
  const score = known.length ? Math.round(known.reduce((a, f) => a + f.score, 0) / known.length) : 0;
  return { score, grade: score >= 90 ? "Excellent" : score >= 75 ? "Good" : score >= 55 ? "Fair" : "Needs attention", factors, checkedAt: new Date().toISOString() };
}
