import { describe, expect, it } from "vitest";
import { Analyzer, bandLevels, classify, detectKey, dominantFrequency, estimateBpm, noteOf } from "./analysis";


describe("noteOf", () => {
  it("names A4 and middle C", () => {
    expect(noteOf(440)).toMatchObject({ name: "A", octave: 4, cents: 0 });
    expect(noteOf(261.63)).toMatchObject({ name: "C", octave: 4 });
  });
  it("reports cents off pitch", () => {
    expect(noteOf(445)!.cents).toBe(20);
  });
  it("rejects out-of-range input", () => {
    expect(noteOf(5)).toBeNull();
    expect(noteOf(NaN)).toBeNull();
  });
});

describe("detectKey", () => {
  it("finds C major from a C major scale chroma", () => {
    const c = [1, 0, 0.6, 0, 0.8, 0.6, 0, 0.9, 0, 0.5, 0, 0.4];
    expect(detectKey(c)?.key).toBe("C major");
  });
  it("finds A minor from an A minor triad-weighted chroma", () => {
    const c = new Array(12).fill(0.1);
    c[9] = 1; // A
    c[0] = 0.8; // C
    c[4] = 0.85; // E
    c[2] = 0.3;
    c[7] = 0.3;
    expect(detectKey(c)?.key).toBe("A minor");
  });
  it("returns null for silence", () => {
    expect(detectKey(new Array(12).fill(0))).toBeNull();
  });
});

describe("estimateBpm", () => {
  const pulses = (bpm: number, seconds: number, rate: number) => {
    const env = new Float32Array(seconds * rate);
    const period = (60 / bpm) * rate;
    for (let t = 0; t < env.length; t += period) {
      const i = Math.round(t);
      if (i < env.length) env[i] = 1;
      if (i + 1 < env.length) env[i + 1] = 0.5;
    }
    return env;
  };
  for (const bpm of [90, 120, 128, 150]) {
    it(`detects ${bpm} BPM`, () => {
      const r = estimateBpm(pulses(bpm, 8, 100), 100)!;
      expect(Math.abs(r.bpm - bpm)).toBeLessThan(2.5);
      expect(r.strength).toBeGreaterThan(0.3);
    });
  }
  it("needs enough signal", () => {
    expect(estimateBpm(new Float32Array(100), 100)).toBeNull();
    expect(estimateBpm(new Float32Array(800), 100)).toBeNull();
  });
});

describe("classify", () => {
  const base = { rmsDb: -20, flatness: 0.1, voiceRatio: 0.4, modulation: 0.2, beatStrength: 0 };
  it("silence", () => expect(classify({ ...base, rmsDb: -70 })).toBe("silence"));
  it("noise", () => expect(classify({ ...base, flatness: 0.6 })).toBe("noise"));
  it("music with a beat", () => expect(classify({ ...base, beatStrength: 0.5 })).toBe("music"));
  it("speech", () => expect(classify({ ...base, flatness: 0.3, voiceRatio: 0.8, modulation: 0.7 })).toBe("speech"));
  it("tonal sound without a beat counts as music", () => expect(classify(base)).toBe("music"));
});

/** A synthetic spectrum: everything at -120 dB except a peak at `hz`. */
function spectrum(hz: number, binHz: number, bins = 2048) {
  const f = new Float32Array(bins).fill(-120);
  const i = hz / binHz;
  const k = Math.round(i);
  f[k - 1] = -40;
  f[k] = -20;
  f[k + 1] = -40;
  return f;
}

describe("spectrum helpers", () => {
  const binHz = 48000 / 4096;
  it("finds the dominant frequency within a bin", () => {
    const r = dominantFrequency(spectrum(440, binHz), binHz)!;
    expect(Math.abs(r.hz - 440)).toBeLessThan(binHz / 2);
  });
  it("puts a 100 Hz tone in the bass band", () => {
    const b = bandLevels(spectrum(100, binHz), binHz);
    expect(b[1]).toBe(Math.max(...b));
  });
});

describe("Analyzer", () => {
  it("measures a full-scale sine as about -3 dBFS RMS and recognises silence", () => {
    const a = new Analyzer();
    const n = 2048;
    const sine = new Float32Array(n).map((_, i) => Math.sin((2 * Math.PI * 440 * i) / 48000));
    const silent = new Float32Array(n);
    const freq = spectrum(440, 48000 / 4096);
    const s = a.update({ now: 1000, sampleRate: 48000, freqDb: freq, timeL: sine, timeR: sine, timeK: sine });
    expect(s.rmsDb).toBeCloseTo(-3, 0);
    expect(s.correlation).toBeCloseTo(1, 2);
    expect(s.dominant && noteOf(s.dominant.hz)?.name).toBe("A");
    const q = a.update({ now: 1020, sampleRate: 48000, freqDb: new Float32Array(2048).fill(-140), timeL: silent, timeR: silent, timeK: silent });
    expect(q.dominant).toBeNull();
    expect(q.correlation).toBeNull();
  });
});
