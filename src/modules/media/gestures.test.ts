import { describe, expect, it } from "vitest";
import { GestureDetector, motion } from "./gestures";
import { heatColor, idw } from "../wifi/Heatmap";

describe("gestures", () => {
  const run = (xs: (number | null)[], dt = 66) => {
    const d = new GestureDetector();
    const out: string[] = [];
    xs.forEach((x, i) => {
      const g = d.push(1000 + i * dt, x, x == null ? 0 : 0.1);
      if (g) out.push(g);
    });
    return out;
  };

  it("sees swipes both ways", () => {
    expect(run([0.1, 0.2, 0.3, 0.45, 0.6, 0.75])).toEqual(["swipe-right"]);
    expect(run([0.9, 0.75, 0.6, 0.45, 0.3, 0.2])).toEqual(["swipe-left"]);
  });

  it("sees a wave, and ignores small jitter", () => {
    expect(run([0.4, 0.6, 0.4, 0.6, 0.4, 0.6, 0.4])).toEqual(["wave"]);
    expect(run([0.5, 0.52, 0.49, 0.51, 0.5, 0.52, 0.5, 0.51])).toEqual([]);
  });

  it("cools down after a gesture", () => {
    expect(run([0.1, 0.25, 0.4, 0.55, 0.7, 0.1, 0.25, 0.4, 0.55, 0.7])).toEqual(["swipe-right"]);
  });

  it("measures motion and mirrors x", () => {
    const a = new Uint8Array(64 * 48);
    const b = new Uint8Array(64 * 48);
    for (let y = 0; y < 48; y++) b[y * 64 + 2] = 200; // change at the image's left edge
    const m = motion(a, b);
    expect(m.x).toBeGreaterThan(0.9); // = the user's right
    expect(m.energy).toBeCloseTo(48 / (64 * 48));
    expect(motion(a, a).x).toBeNull();
  });
});

describe("wifi heatmap", () => {
  it("interpolates between rooms and colours by signal", () => {
    const spots = [
      { x: 0, y: 0, signal: 100 },
      { x: 1, y: 0, signal: 0 },
    ];
    expect(idw(spots, 0, 0)).toBe(100);
    expect(idw(spots, 0.5, 0)).toBeCloseTo(50);
    expect(idw(spots, 0.1, 0)).toBeGreaterThan(90);
    expect(heatColor(0)).toEqual([239, 68, 68]);
    expect(heatColor(100)).toEqual([34, 211, 238]);
  });
});

describe("desktop wave colours", async () => {
  const { colorAt, parseStyle, stopsOf, DEFAULT_WAVES } = await import("./waveColors");
  it("blends across stops and reads saved styles safely", () => {
    expect(colorAt(["#000000", "#ffffff"], 0.5)).toEqual([128, 128, 128]);
    expect(colorAt(["#ff0000"], 0.3)).toEqual([255, 0, 0]);
    expect(colorAt(["#000000", "#ffffff"], 2)).toEqual([255, 255, 255]);
    expect(stopsOf({ ...DEFAULT_WAVES, preset: "custom", c1: "#112233", c2: "#445566" })).toEqual(["#112233", "#445566", "#112233"]);
    expect(stopsOf({ ...DEFAULT_WAVES, preset: "rainbow" })).toHaveLength(7);
    expect(parseStyle({ preset: "evil", c1: "red", c2: "#00ff00", opacity: 9 })).toEqual({ ...DEFAULT_WAVES, c2: "#00ff00" });
    expect(parseStyle(null)).toEqual(DEFAULT_WAVES);
  });
});
