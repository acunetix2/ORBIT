import { describe, expect, it } from "vitest";
import { detectKeys, FIRST_MIDI, KEY_COUNT, keyName, layout, WHITE_COUNT } from "./keys";

const BIN_HZ = 48000 / 16384;

/** A dB spectrum with a narrow peak for each [hz, dB] tone over a -100 dB floor. */
function spectrum(tones: [number, number][]) {
  const s = new Float32Array(8192).fill(-100);
  for (const [hz, db] of tones) {
    const c = hz / BIN_HZ;
    for (let i = Math.floor(c) - 3; i <= Math.ceil(c) + 3; i++) s[i] = Math.max(s[i], db - 9 * (i - c) ** 2);
  }
  return s;
}
const on = (out: Float32Array) => [...out].flatMap((v, i) => (v > 0.15 ? [keyName(FIRST_MIDI + i)] : []));
const hz = (midi: number) => 440 * 2 ** ((midi - 69) / 12);

describe("piano keyboard", () => {
  it("has 88 keys, 52 white, with black keys over the white gaps", () => {
    const keys = layout(1040, 150);
    expect(keys).toHaveLength(KEY_COUNT);
    expect(WHITE_COUNT).toBe(52);
    const cSharp4 = keys.find((k) => k.midi === 61)!;
    const d4 = keys.find((k) => k.midi === 62)!;
    expect(cSharp4.black).toBe(true);
    expect(cSharp4.x).toBeLessThan(d4.x);
    expect(cSharp4.x + cSharp4.w).toBeGreaterThan(d4.x);
  });

  it("presses A4 for a 440 Hz tone", () => {
    expect(on(detectKeys(spectrum([[440, -30]]), BIN_HZ, new Float32Array(KEY_COUNT)))).toEqual(["A4"]);
  });

  it("finds each note of a C major chord", () => {
    const s = spectrum([60, 64, 67].map((m) => [hz(m), -32] as [number, number]));
    expect(on(detectKeys(s, BIN_HZ, new Float32Array(KEY_COUNT)))).toEqual(["C4", "E4", "G4"]);
  });

  it("doesn't press keys for the overtones of a note", () => {
    const s = spectrum([
      [hz(57), -28],
      [hz(57) * 2, -34],
      [hz(57) * 3, -38],
    ]);
    const out = detectKeys(s, BIN_HZ, new Float32Array(KEY_COUNT));
    expect(out[57 - FIRST_MIDI]).toBeGreaterThan(0.5);
    expect(out[69 - FIRST_MIDI]).toBeLessThan(0.3);
  });

  it("stays quiet on silence", () => {
    expect(on(detectKeys(new Float32Array(8192).fill(-120), BIN_HZ, new Float32Array(KEY_COUNT)))).toEqual([]);
  });
});
