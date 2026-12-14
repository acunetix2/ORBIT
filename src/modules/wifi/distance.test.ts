import { describe, expect, it } from "vitest";
import { estimateDistance, fmtMetres, pctToDbm } from "./distance";

describe("Wi-Fi distance", () => {
  it("maps quality to dBm", () => {
    expect(pctToDbm(100)).toBe(-50);
    expect(pctToDbm(0)).toBe(-100);
  });
  it("gets farther as signal drops, with a range", () => {
    const near = estimateDistance(95);
    const far = estimateDistance(30);
    expect(near.m).toBeLessThan(far.m);
    expect(far.lo).toBeLessThan(far.m);
    expect(far.hi).toBeGreaterThan(far.m);
    expect(estimateDistance(70).m).toBeGreaterThan(4);
    expect(estimateDistance(70).m).toBeLessThan(15);
  });
  it("formats", () => {
    expect(fmtMetres(2.34)).toBe("2.3 m");
    expect(fmtMetres(42)).toBe("40 m");
  });
});
