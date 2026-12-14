import { describe, expect, it } from "vitest";
import { extent } from "./hardware-tests/FrequencyTest";
import { letter } from "./report/ReportPage";
import { squarify } from "./storage/StoragePage";

describe("renderer helpers for the new pages", () => {
  it("squarified treemap fills the box exactly", () => {
    const n = (name: string, bytes: number) => ({ name, path: name, bytes, files: 1 });
    const r = squarify([n("a", 60), n("b", 30), n("c", 10)], 0, 0, 100, 50);
    expect(r).toHaveLength(3);
    expect(r.reduce((s, x) => s + x.w * x.h, 0)).toBeCloseTo(5000);
    expect(r[0].node.name).toBe("a");
  });
  it("frequency extent stops at the first -10 dB point either side of 1 kHz", () => {
    const pts = [
      { hz: 100, db: -80, snr: 20 },
      { hz: 200, db: -55, snr: 20 },
      { hz: 1000, db: -50, snr: 20 },
      { hz: 8000, db: -58, snr: 20 },
      { hz: 16000, db: -75, snr: 20 },
    ];
    expect(extent(pts)).toEqual({ low: 200, high: 8000 });
  });
  it("grades scores into letters", () => {
    expect([95, 85, 72, 61, 40].map(letter).join("")).toBe("ABCDE");
  });
});
