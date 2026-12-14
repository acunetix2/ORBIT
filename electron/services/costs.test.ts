import { describe, expect, it, vi } from "vitest";

vi.mock("electron", () => ({ app: { getVersion: () => "0", isPackaged: false, getPath: () => "C:\\tmp" }, net: { fetch: vi.fn() } }));
const history = vi.fn(() => [] as { t: number; cpu: number | null; rxBps: number | null; txBps: number | null }[]);
vi.mock("./perf", () => ({ history: () => history() }));
const procs = vi.fn(async () => [] as { id: number; n: string; x: string | null; t: number }[]);
vi.mock("../platform/powershell", () => ({ ps: (name: string) => (name === "processes" ? procs() : Promise.resolve([])) }));

import { Db } from "../db/database";
import { setSetting } from "../db/repo";
import { DEFAULT_COST_CONFIG, internetCost, kwhPrice, modelWatts, projectMonth, validateCostConfig } from "../lib/costs";
import { _reset, attribute, sample, summary, SYSTEM_KEY } from "./costs";

describe("cost maths", () => {
  it("prices a kWh by the household's band, with levies and VAT", () => {
    const t = DEFAULT_COST_CONFIG.tariff;
    const p = kwhPrice({ ...t, householdKwh: 80 });
    expect(p.band).toBe(1);
    expect(p.perKwh).toBeCloseTo((16.54 * 1.05 + 4.6) * 1.16, 6);
    expect(kwhPrice({ ...t, householdKwh: 20 }).band).toBe(0);
    expect(kwhPrice({ ...t, householdKwh: 500 }).band).toBe(2);
  });

  it("models watts from load", () => {
    const d = { idleW: 10, maxW: 50, screenW: 0 };
    expect(modelWatts(0, d, true)).toBe(10);
    expect(modelWatts(100, d, true)).toBeCloseTo(46);
    expect(modelWatts(0, { idleW: null, maxW: null, screenW: null }, false)).toBe(60);
  });

  it("prices internet by plan", () => {
    expect(internetCost(5e9, 1, 30, { kind: "data", plan: "", monthly: 0, perGb: 100 })).toBe(500);
    expect(internetCost(5e9, 1, 30, { kind: "fibre", plan: "", monthly: 3000, perGb: 0 })).toBe(100);
    expect(internetCost(5e9, 1, 30, { kind: "none", plan: "", monthly: 3000, perGb: 9 })).toBe(0);
  });

  it("projects the month", () => {
    expect(projectMonth(100, [10, 10], 11, 30, 0.5)).toBeCloseTo(100 + 10 * 19.5);
  });

  it("validates settings", () => {
    expect(() => validateCostConfig(DEFAULT_COST_CONFIG)).not.toThrow();
    expect(() => validateCostConfig({ ...DEFAULT_COST_CONFIG, currency: "<script>" })).toThrow();
    expect(() => validateCostConfig({ ...DEFAULT_COST_CONFIG, tariff: { ...DEFAULT_COST_CONFIG.tariff, vatPct: -1 } })).toThrow();
  });
});

describe("energy per app", () => {
  it("gives idle draw to the system and the rest by CPU time", () => {
    const m = attribute(10, 4, new Map([["a", 3], ["b", 1]]));
    expect(m.get(SYSTEM_KEY)).toBe(4);
    expect(m.get("a")).toBeCloseTo(4.5);
    expect(m.get("b")).toBeCloseTo(1.5);
    expect(attribute(10, 4, null).get(SYSTEM_KEY)).toBe(10);
  });
});

describe("cost sampler", () => {
  it("adds energy and data per day and summarises", async () => {
    _reset();
    const db = new Db(":memory:");
    setSetting(db, "costs.config", { ...DEFAULT_COST_CONFIG, device: { idleW: 30, maxW: 30, screenW: 0 }, internet: { kind: "data", plan: "Mobile data", monthly: 0, perGb: 100 } });
    const t0 = new Date(2026, 11, 12, 10, 0, 0).getTime();
    history.mockReturnValue(Array.from({ length: 60 }, (_, i) => ({ t: t0 + 60_000 - i * 1000, cpu: 50, rxBps: 1e6, txBps: 1e5 })));
    procs.mockResolvedValueOnce([{ id: 10, n: "a.exe", x: "C:\\A\\a.exe", t: 0 }, { id: 11, n: "b.exe", x: null, t: 0 }]);
    procs.mockResolvedValueOnce([{ id: 10, n: "a.exe", x: "C:\\A\\a.exe", t: 3e8 }, { id: 11, n: "b.exe", x: null, t: 1e8 }]);
    await sample(db, t0);
    await sample(db, t0 + 60_000);
    const perApp = db.all<{ key: string; value: number }>("SELECT key, value FROM metric_daily WHERE metric = 'app_wh' ORDER BY value DESC");
    expect(perApp.map((r) => r.key)).toEqual([SYSTEM_KEY, "c:\\a\\a.exe", "b.exe"]);
    expect(perApp.reduce((s2, r) => s2 + r.value, 0)).toBeCloseTo(0.5, 6);
    const s = summary(db, new Date(t0 + 60_000));
    expect(s.today.kwh).toBeCloseTo(0.0005, 6); // 30 W for one minute
    expect(s.today.rxBytes).toBe(60e6);
    expect(s.today.txBytes).toBe(6e6);
    expect(s.today.internet).toBeCloseTo(0.066 * 100, 6);
    expect(s.now.source).toBe("estimate");
    expect(s.days).toHaveLength(31);
  });
});
