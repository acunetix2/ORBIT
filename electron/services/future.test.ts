// Rewind, smart power plan, new-device memory and the ransomware tripwire.
import { closeSync, existsSync, mkdtempSync, openSync, readFileSync, rmSync, writeSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it, vi } from "vitest";

vi.mock("electron", () => ({ app: { getVersion: () => "0", isPackaged: false, getPath: () => "C:\\tmp" }, net: { fetch: vi.fn() }, powerMonitor: { on: vi.fn(), off: vi.fn() } }));
const psMock = vi.fn(async (_n: string) => [] as unknown[]);
vi.mock("../platform/powershell", () => ({ ps: (n: string) => psMock(n) }));
vi.mock("./wifi", () => ({ historySamples: () => [{ t: Date.now(), ssid: "Home", signal: 80, rssi: null, rx: null, tx: null }] }));
vi.mock("./screentime", () => ({ currentApp: () => ({ key: "code", name: "Visual Studio Code", path: null }) }));

import { Db } from "../db/database";
import { DEFAULT_COST_CONFIG, offPeak, powerPlan } from "../lib/costs";
import { day, record, snapshot } from "./rewind";
import { decorate, networkKey, remember, trust } from "./lanwatch";
import * as tripwire from "./tripwire";
import type { LanScan } from "./lan";

describe("rewind", () => {
  it("summarises a minute", () => {
    const s = snapshot(
      90_500,
      [
        { t: 1, cpu: 20, memUsed: 4, memTotal: 8, rxBps: 100, txBps: 50, diskActive: 10, diskReadBps: 0, diskWriteBps: 0 },
        { t: 2, cpu: 40, memUsed: 4, memTotal: 8, rxBps: 300, txBps: 50, diskActive: null, diskReadBps: 0, diskWriteBps: 0 },
      ],
      new Map([
        ["c:\\apps\\brave.exe", 12.34],
        ["c:\\x\\idle.exe", 0.1],
        ["~system", 99],
      ]),
      12.345,
      { percent: 80.6, state: "discharging" },
      { ssid: "Home", signal: 70 },
      "Brave",
    );
    expect(s).toMatchObject({ ts: 60_000, cpu: 30, mem: 50, rx: 400, tx: 100, disk: 10, watts: 12.3, batt: 81, ac: false, ssid: "Home", app: "Brave" });
    expect(s.top).toEqual([{ name: "brave", cpu: 12.3 }]);
  });

  it("records and replays a day with its events", () => {
    const db = new Db(":memory:");
    const now = Date.now();
    const d0 = new Date(now);
    const key = `${d0.getFullYear()}-${String(d0.getMonth() + 1).padStart(2, "0")}-${String(d0.getDate()).padStart(2, "0")}`;
    record(db, now, [{ t: now, cpu: 50, memUsed: 1, memTotal: 2, rxBps: 1, txBps: 1, diskActive: 1, diskReadBps: 0, diskWriteBps: 0 }], null, 10);
    db.run("INSERT INTO activity_event (ts, module, kind, severity, title) VALUES (?, 'usb', 'x', 'warning', 'USB plugged in')", new Date(now).toISOString());
    const d = day(db, key);
    expect(d.minutes).toHaveLength(1);
    expect(d.minutes[0]).toMatchObject({ cpu: 50, mem: 50, ssid: "Home", app: "Visual Studio Code" });
    expect(d.events.map((e) => e.title)).toEqual(["USB plugged in"]);
    expect(d.days).toEqual([key]);
    expect(day(db, "bad input").day).toBe(key);
  });
});

describe("smart power plan", () => {
  it("knows off-peak windows, including past midnight", () => {
    const tou = { enabled: true, start: 22, end: 6, discountPct: 50 };
    expect(offPeak(tou, 23)).toBe(true);
    expect(offPeak(tou, 3)).toBe(true);
    expect(offPeak(tou, 12)).toBe(false);
    expect(offPeak({ ...tou, enabled: false }, 23)).toBe(false);
  });

  it("profiles hours and estimates a saving", () => {
    const minutes = [];
    for (let d = 0; d < 3; d++)
      for (let h = 9; h < 18; h++)
        for (let m = 0; m < 60; m += 10) minutes.push({ ts: new Date(2026, 11, 1 + d, h, m).getTime(), watts: h === 14 ? 60 : 20, batt: 100, ac: true });
    const cfg = { ...DEFAULT_COST_CONFIG, tou: { enabled: true, start: 22, end: 6, discountPct: 50 } };
    const p = powerPlan(minutes, cfg);
    expect(p.days).toBe(3);
    expect(p.peakHours).toContain(14);
    expect(p.activeHours).toEqual([9, 18]);
    expect(p.shiftSaving).toBeGreaterThan(0);
    expect(p.fullChargeShare).toBe(1);
    expect(p.hours[23].offPeak).toBe(true);
    expect(p.hours[23].price).toBeLessThan(p.hours[12].price);
  });
});

describe("new devices", () => {
  const scan = (devices: { ip: string; mac: string; kind?: string }[]): LanScan => ({
    ok: true,
    iface: "Wi-Fi",
    adapter: "",
    network: "192.168.1.0/24",
    ip: "192.168.1.20",
    gateway: "192.168.1.1",
    privateRange: true,
    scannable: true,
    scanned: false,
    at: new Date().toISOString(),
    devices: [{ ip: "192.168.1.1", mac: "AA-AA-AA-AA-AA-01", name: null, kind: "router", privateMac: false, state: "Reachable" }, ...devices.map((d) => ({ ip: d.ip, mac: d.mac, name: null, kind: "device" as const, privateMac: false, state: "Stale" }))],
  });

  it("learns a network quietly, then reports newcomers once", () => {
    const db = new Db(":memory:");
    const t0 = new Date(Date.now() - 3600_000);
    expect(remember(db, scan([{ ip: "192.168.1.5", mac: "BB-00-00-00-00-01" }]), t0)).toEqual([]);
    const fresh = remember(db, scan([{ ip: "192.168.1.5", mac: "BB-00-00-00-00-01" }, { ip: "192.168.1.9", mac: "BB-00-00-00-00-02" }]));
    expect(fresh.map((d) => d.mac)).toEqual(["BB-00-00-00-00-02"]);
    expect(remember(db, scan([{ ip: "192.168.1.9", mac: "BB-00-00-00-00-02" }]))).toEqual([]);
    const dec = decorate(db, scan([{ ip: "192.168.1.9", mac: "BB-00-00-00-00-02" }, { ip: "192.168.1.5", mac: "BB-00-00-00-00-01" }]));
    expect(dec.key).toBe("AA-AA-AA-AA-AA-01");
    expect(dec.devices.find((d) => d.mac === "BB-00-00-00-00-02")?.isNew).toBe(true);
    expect(dec.devices.find((d) => d.mac === "BB-00-00-00-00-01")?.isNew).toBe(false);
    expect(trust(db, "AA-AA-AA-AA-AA-01", "BB-00-00-00-00-02", true)).toBe(true);
    expect(decorate(db, scan([{ ip: "192.168.1.9", mac: "BB-00-00-00-00-02" }])).devices[1].isNew).toBe(false);
    expect(trust(db, "x; DROP", "BB-00-00-00-00-02", true)).toBe(false);
    expect(activityCount(db)).toBe(1);
  });

  it("doesn't announce devices a manual scan finds", () => {
    const db = new Db(":memory:");
    remember(db, scan([]), new Date(Date.now() - 3600_000));
    expect(remember(db, scan([{ ip: "192.168.1.7", mac: "CC-00-00-00-00-01" }]), new Date(), false)).toEqual([]);
    expect(decorate(db, scan([{ ip: "192.168.1.7", mac: "CC-00-00-00-00-01" }])).devices[1].isNew).toBe(false);
    expect(networkKey({ ...scan([]), devices: [] })).toBeNull();
  });
});

const activityCount = (db: Db) => db.get<{ n: number }>("SELECT COUNT(*) AS n FROM activity_event WHERE kind = 'lan_new_device'")!.n;

describe("ransomware tripwire", () => {
  const dir = mkdtempSync(join(tmpdir(), "orbit-trip-"));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it("arms decoys, notices a change, names writers and re-arms; turning off removes them", async () => {
    const db = new Db(":memory:");
    tripwire._reset();
    let n = 0;
    psMock.mockImplementation(async () => {
      n++;
      return [
        { id: 4242, n: "evil.exe", x: "C:\\evil.exe", w: n % 2 ? 1000 : 50_000_000 },
        { id: 7, n: "quiet.exe", x: null, w: 5 },
      ];
    });
    const st = await tripwire.enable(db, [dir, join(dir, "missing")]);
    const decoy = join(dir, tripwire.DECOY_NAME);
    expect(st.files).toHaveLength(1);
    expect(st.files[0].ok).toBe(true);
    expect(existsSync(decoy)).toBe(true);
    expect(await tripwire.check(db)).toBeNull();

    const alerts: tripwire.TripwireAlert[] = [];
    tripwire.onTripped((a) => alerts.push(a));
    // Like an encryptor: open the existing file and overwrite its contents.
    const fd = openSync(decoy, "r+");
    writeSync(fd, "ENCRYPTED");
    closeSync(fd);
    const a = await tripwire.check(db);
    expect(a?.what).toBe("changed");
    expect(a?.suspects.map((s) => s.name)).toEqual(["evil.exe"]);
    expect(alerts).toHaveLength(1);
    // Re-armed with fresh contents, so the next check is quiet.
    expect(readFileSync(decoy).toString().startsWith("ENCRYPTED")).toBe(false);
    expect(await tripwire.check(db)).toBeNull();

    tripwire.stop();
    await tripwire.disable(db);
    expect(existsSync(decoy)).toBe(false);
    expect(tripwire.status(db, false).files).toEqual([]);
  }, 20_000);
});
