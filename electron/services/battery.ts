// Battery Intelligence: readings from WMI (Win32_Battery + root\wmi battery classes),
// design capacity from WMI or Windows' own `powercfg /batteryreport /xml`.
import { readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { now, type Db } from "../db/database";
import { getSetting, recordActivity } from "../db/repo";
import { unavailable } from "../lib/errors";
import { run, SYS } from "../platform/exec";
import { ps } from "../platform/powershell";

interface Raw {
  i: number;
  name: string | null;
  pct: number | null;
  bs: number | null;
  rt: number | null;
  chem: number | null;
  mv: number | null;
  cr: number | null;
  dr: number | null;
  rc: number | null;
  charging: boolean | null;
  discharging: boolean | null;
  online: boolean | null;
  full: number | null;
  cycles: number | null;
  design: number | null;
  mfr: string | null;
}

export interface BatteryReading {
  index: number;
  vendor: string | null;
  model: string | null;
  serial: string | null;
  technology: string | null;
  state: string;
  percent: number | null;
  energyWh: number | null;
  energyFullWh: number | null;
  energyDesignWh: number | null;
  energyRateW: number | null;
  voltageV: number | null;
  temperatureC: number | null;
  cycleCount: number | null;
  timeToEmptySecs: number | null;
  timeToFullSecs: number | null;
  designSource: string | null;
}

const CHEM: Record<number, string> = { 1: "Other", 3: "Lead acid", 4: "Nickel cadmium", 5: "Nickel metal hydride", 6: "Lithium-ion", 7: "Zinc air", 8: "Lithium polymer" };
const mWh = (v: number | null | undefined) => (v && v > 0 ? v / 1000 : null);

let designCache: { at: number; data: { id: string; manufacturer: string | null; design: number | null; full: number | null; cycles: number | null; chemistry: string | null }[] } | null = null;

/** Parse `powercfg /batteryreport /xml` (works without administrator rights). */
export function parsePowercfgXml(xml: string) {
  const out: { id: string; manufacturer: string | null; design: number | null; full: number | null; cycles: number | null; chemistry: string | null }[] = [];
  const batteries = xml.match(/<Battery>[\s\S]*?<\/Battery>/g) ?? [];
  const tag = (b: string, t: string) => b.match(new RegExp(`<${t}>([^<]*)</${t}>`))?.[1]?.trim() ?? null;
  for (const b of batteries) {
    const num = (t: string) => {
      const v = Number(tag(b, t));
      return Number.isFinite(v) && v > 0 ? v : null;
    };
    out.push({ id: tag(b, "Id") ?? "", manufacturer: tag(b, "Manufacturer"), design: num("DesignCapacity"), full: num("FullChargeCapacity"), cycles: num("CycleCount"), chemistry: tag(b, "Chemistry") });
  }
  return out;
}

async function powercfgDesign() {
  if (designCache && Date.now() - designCache.at < 12 * 3600_000) return designCache.data;
  const file = join(tmpdir(), `orbit-battery-${process.pid}.xml`);
  try {
    await run(SYS.powercfg, ["/batteryreport", "/xml", "/output", file], { timeoutMs: 30_000 });
    const xml = await readFile(file, "utf8");
    designCache = { at: Date.now(), data: parsePowercfgXml(xml) };
  } catch {
    designCache = { at: Date.now(), data: [] };
  } finally {
    await rm(file, { force: true }).catch(() => {});
  }
  return designCache.data;
}

export async function status() {
  const raw = await ps<Raw>("battery", {}, 30_000);
  const needDesign = raw.some((r) => !r.design);
  const pc = needDesign ? await powercfgDesign() : [];
  const batteries: BatteryReading[] = raw.map((r, k) => {
    const alt = pc[k];
    const design = r.design ?? alt?.design ?? null;
    const charging = r.charging === true || r.bs === 6 || r.bs === 7 || r.bs === 8 || r.bs === 9;
    const discharging = r.discharging === true || r.bs === 1;
    const full = r.full ?? alt?.full ?? null;
    const state = charging ? "charging" : discharging ? "discharging" : r.online && r.pct != null && r.pct >= 95 ? "full" : r.online ? "not charging" : "unknown";
    const rateMw = discharging ? r.dr : charging ? r.cr : null;
    // Win32_Battery reports 71582788 minutes when it cannot estimate.
    const runtimeMin = r.rt != null && r.rt > 0 && r.rt < 71582788 && discharging ? r.rt : null;
    const toFull = charging && r.cr && r.cr > 0 && full && r.rc != null ? ((full - r.rc) / r.cr) * 3600 : null;
    return {
      index: r.i,
      vendor: r.mfr?.trim() || alt?.manufacturer || null,
      model: r.name?.trim() || alt?.id || null,
      serial: null,
      technology: r.chem ? CHEM[r.chem] ?? null : alt?.chemistry ?? null,
      state,
      percent: r.pct,
      energyWh: mWh(r.rc),
      energyFullWh: mWh(full),
      energyDesignWh: mWh(design),
      energyRateW: rateMw != null && rateMw > 0 ? rateMw / 1000 : rateMw === 0 ? 0 : null,
      voltageV: r.mv && r.mv > 0 ? r.mv / 1000 : null,
      temperatureC: null, // Windows does not expose battery temperature to applications.
      cycleCount: r.cycles != null && r.cycles > 0 ? r.cycles : alt?.cycles ?? null,
      timeToEmptySecs: runtimeMin != null ? runtimeMin * 60 : null,
      timeToFullSecs: toFull != null && toFull > 0 ? toFull : null,
      designSource: r.design ? "WMI BatteryStaticData" : alt?.design ? "powercfg battery report" : null,
    };
  });
  return { observedAt: now(), batteries, source: "Windows battery driver via WMI (Win32_Battery, root\\wmi Battery*)" };
}

export function record(db: Db, batteries: BatteryReading[]) {
  const ts = now();
  db.tx(() => {
    for (const b of batteries) {
      db.run(
        `INSERT INTO battery_snapshot (ts, battery_index, percent, state, energy_wh, energy_full_wh, energy_design_wh, energy_rate_w, voltage_v, temperature_c, cycle_count)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        ts, b.index, b.percent, b.state, b.energyWh, b.energyFullWh, b.energyDesignWh, b.energyRateW, b.voltageV, b.temperatureC, b.cycleCount,
      );
    }
  });
}

export function history(db: Db, hours: number) {
  const cutoff = new Date(Date.now() - Math.min(Math.max(hours, 1), 24 * 30) * 3600_000).toISOString();
  return db.all(
    `SELECT ts, battery_index AS batteryIndex, percent, state, energy_rate_w AS energyRateW, temperature_c AS temperatureC
     FROM battery_snapshot WHERE ts >= ? ORDER BY ts ASC LIMIT 20000`,
    cutoff,
  );
}

export function evaluateAlerts(db: Db, batteries: BatteryReading[]): { kind: string; title: string; body: string }[] {
  if (!getSetting<boolean>(db, "battery.notify")) return [];
  const low = getSetting<number>(db, "battery.lowPercent");
  const hot = getSetting<number>(db, "battery.highTempC");
  const out: { kind: string; title: string; body: string }[] = [];
  for (const b of batteries) {
    if (b.state === "discharging" && b.percent != null && b.percent <= low) out.push({ kind: "battery.low", title: "Battery low", body: `Battery at ${b.percent}% and discharging.` });
    if (b.temperatureC != null && b.temperatureC >= hot) out.push({ kind: "battery.hot", title: "Battery temperature high", body: `Battery reports ${b.temperatureC.toFixed(1)} °C (threshold ${hot} °C).` });
  }
  return out;
}

export function alertActivity(db: Db, a: { kind: string; title: string; body: string }) {
  recordActivity(db, { module: "battery", kind: a.kind, severity: "warning", title: a.title, detail: a.body });
}

/** Generate Windows' HTML battery report and return its path. */
export async function windowsReport(dir: string): Promise<string> {
  const path = join(dir, "windows-battery-report.html");
  const r = await run(SYS.powercfg, ["/batteryreport", "/output", path], { timeoutMs: 60_000 });
  if (r.code !== 0) throw unavailable(`powercfg failed: ${r.stderr.trim() || r.stdout.trim()}`);
  return path;
}
