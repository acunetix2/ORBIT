import { describe, expect, it } from "vitest";
import { classify } from "./drivers";

const base = { id: "PCI\\VEN_1", name: "Thing", cls: "SYSTEM", provider: "Intel", mfr: "Intel", version: "1.0", date: "2024-01-01", signed: true, signer: "Microsoft Windows Hardware Compatibility Publisher", inf: "oem1.inf", code: 0, hasDriver: true };
const now = new Date("2026-12-01");

describe("driver classification", () => {
  it("treats a recent signed driver with no problem code as ok", () => {
    expect(classify(base, now).health).toBe("ok");
  });
  it("flags missing drivers (code 28) as a problem with advice", () => {
    const r = classify({ ...base, code: 28, hasDriver: false, provider: null, date: null }, now);
    expect(r.health).toBe("problem");
    expect(r.problem).toMatch(/No driver installed/);
    expect(r.advice).toBeTruthy();
  });
  it("treats a user-disabled device (code 22) as information, not a fault", () => {
    expect(classify({ ...base, code: 22 }, now).health).toBe("info");
  });
  it("flags unsigned drivers", () => {
    expect(classify({ ...base, signed: false }, now).health).toBe("problem");
  });
  it("never calls Microsoft inbox drivers old because of their fixed 2006 date", () => {
    expect(classify({ ...base, provider: "Microsoft", date: "2006-06-21" }, now).health).toBe("ok");
  });
  it("ignores vendor placeholder dates before 2000", () => {
    expect(classify({ ...base, date: "1968-07-18" }, now).health).toBe("ok");
  });
  it("marks old vendor drivers for attention only", () => {
    const r = classify({ ...base, date: "2015-03-01" }, now);
    expect(r.health).toBe("attention");
    expect(r.reasons[0]).toMatch(/2015-03-01/);
  });
  it("falls back gracefully for unknown problem codes", () => {
    const r = classify({ ...base, code: 99 }, now);
    expect(r.health).toBe("problem");
    expect(r.problem).toContain("99");
  });
});
