import { describe, expect, it, vi } from "vitest";

vi.mock("../platform/powershell", () => ({ ps: vi.fn(async () => []) }));
vi.mock("../platform/elevate", () => ({ runElevated: vi.fn() }));

import { assess, bitlockerLabel, decodeProductState, type RawProtection } from "./protection";

const NOW = Date.parse("2026-12-14T12:00:00Z");
const daysAgo = (d: number) => new Date(NOW - d * 86_400_000).toISOString();

const healthy: RawProtection = {
  defender: { service: true, av: true, rt: true, behavior: true, tamper: true, mode: "Normal", sig: daysAgo(0.5), quick: daysAgo(1), full: null },
  av: [{ n: "Windows Defender", s: 397568 }],
  firewall: [
    { n: "Domain", on: true },
    { n: "Private", on: true },
    { n: "Public", on: true },
  ],
  bitlocker: [{ d: "C:", s: 1 }],
  secureBoot: 1,
  uac: 1,
  hvci: 1,
  sac: 1,
};

describe("decodeProductState", () => {
  it("reads on and up-to-date bits", () => {
    expect(decodeProductState(397568)).toEqual({ on: true, upToDate: true }); // 0x061100
    expect(decodeProductState(393472)).toEqual({ on: false, upToDate: true }); // 0x060100
    expect(decodeProductState(397584)).toEqual({ on: true, upToDate: false }); // 0x061110
  });
});

describe("bitlockerLabel", () => {
  it("maps Explorer's values", () => {
    expect(bitlockerLabel(1)).toEqual({ state: "On", protected: true });
    expect(bitlockerLabel(2).protected).toBe(false);
    expect(bitlockerLabel(5).state).toBe("Suspended");
    expect(bitlockerLabel(null).protected).toBeNull();
  });
});

describe("assess", () => {
  it("scores a healthy PC as all good", () => {
    const s = assess(healthy, NOW);
    expect(s.checks.filter((c) => c.state !== "ok" && c.state !== "unknown")).toEqual([]);
    expect(s.score.ok).toBe(s.score.total);
    expect(s.checks.find((c) => c.id === "antivirus")?.value).toBe("Windows Defender");
  });

  it("flags firewall off, stale definitions and an unencrypted drive", () => {
    const s = assess({ ...healthy, defender: { ...healthy.defender!, sig: daysAgo(10) }, firewall: [{ n: "Public", on: false }, { n: "Private", on: true }], bitlocker: [{ d: "C:", s: 2 }] }, NOW);
    const by = Object.fromEntries(s.checks.map((c) => [c.id, c]));
    expect(by.firewall.state).toBe("bad");
    expect(by.firewall.value).toBe("Off for Public");
    expect(by.definitions.state).toBe("bad");
    expect(by.encryption.state).toBe("warn");
    expect(s.score.ok).toBeLessThan(s.score.total);
  });

  it("doesn't flag Defender's real-time protection when another antivirus is active", () => {
    const s = assess({ ...healthy, defender: { ...healthy.defender!, rt: false, mode: "Passive Mode" }, av: [{ n: "Other AV", s: 0x041000 }, { n: "Windows Defender", s: 0x060100 }] }, NOW);
    expect(s.checks.find((c) => c.id === "antivirus")).toMatchObject({ state: "ok", value: "Other AV" });
    expect(s.checks.find((c) => c.id === "realtime")).toBeUndefined();
  });

  it("reports unknown, not bad, when Windows gives nothing", () => {
    const s = assess({ defender: null, av: [], firewall: [], bitlocker: [], secureBoot: null, uac: null, hvci: null, sac: null }, NOW);
    expect(s.checks.every((c) => c.state === "unknown")).toBe(true);
    expect(s.score.total).toBe(0);
  });
});
