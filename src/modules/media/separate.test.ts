import { describe, expect, it } from "vitest";
import { encodeWav, extractBeats, extractVocals, fft, pitchShift, removeVocals, tempoOf, transcribeDrums, VOICES } from "./separate";
import { NoteRecorder } from "./notes";

const SR = 22050;

/** Kicks (low thump) on every beat at the given tempo, with hats (treble noise bursts) on the off-beats. */
function drumLoop(bpm: number, seconds: number) {
  const x = new Float32Array(SR * seconds);
  const beat = 60 / bpm;
  let seed = 1;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1;
  for (let t = 0.1; t < seconds - 0.3; t += beat) {
    const k = Math.round(t * SR);
    for (let i = 0; i < SR * 0.15; i++) x[k + i] += Math.sin(2 * Math.PI * 60 * (i / SR)) * Math.exp(-i / (SR * 0.04));
    const h = Math.round((t + beat / 2) * SR);
    // A hi-hat is mostly treble: noise high-passed by differencing it twice.
    let p1 = 0;
    let p2 = 0;
    for (let i = 0; i < SR * 0.03 && h + i < x.length; i++) {
      const w = rnd();
      const d1 = w - p1;
      x[h + i] += (d1 - p2) * 0.2 * Math.exp(-i / (SR * 0.008));
      p1 = w;
      p2 = d1;
    }
  }
  return x;
}

describe("separate", () => {
  it("fft round-trips", () => {
    const re = Float32Array.from({ length: 64 }, (_, i) => Math.sin(i * 0.3) + (i % 5));
    const orig = re.slice();
    const im = new Float32Array(64);
    fft(re, im);
    fft(re, im, true);
    for (let i = 0; i < 64; i++) expect(re[i]).toBeCloseTo(orig[i], 4);
  });

  it("finds kicks and hats with their timing, and the tempo", () => {
    const x = drumLoop(120, 8);
    const notes = transcribeDrums(x, SR);
    const kicks = notes.filter((n) => n.midi === 36);
    expect(kicks.length).toBeGreaterThanOrEqual(13);
    expect(kicks.length).toBeLessThanOrEqual(17);
    expect(Math.abs(kicks[0].t - 0.1)).toBeLessThan(0.05);
    expect(notes.every((n) => n.ch === 9)).toBe(true);
    // A kick's attack and the hats are not snares.
    expect(notes.filter((n) => n.midi === 38).length).toBeLessThanOrEqual(1);
    const bpm = tempoOf(notes, 8)!;
    expect([60, 120, 240].some((b) => Math.abs(bpm - b) < 3)).toBe(true);
  });

  it("finds the beat, not a 1.5-beat lag, with kick/snare on beats and hats on off-beats", () => {
    const beat = 60 / 110;
    const notes = [];
    for (let b = 0; b < 36; b++) {
      notes.push({ t: b * beat, d: 0.08, midi: b % 2 ? 38 : 36, vel: 100, ch: 9 });
      notes.push({ t: b * beat, d: 0.05, midi: 42, vel: 70, ch: 9 }, { t: (b + 0.5) * beat, d: 0.05, midi: 42, vel: 70, ch: 9 });
    }
    expect(Math.abs(tempoOf(notes, 36 * beat)! - 110)).toBeLessThan(1);
  });

  it("keeps hits and drops a held tone when extracting beats", () => {
    const x = drumLoop(100, 4);
    const tone = Float32Array.from(x, (_, i) => 0.5 * Math.sin(2 * Math.PI * 440 * (i / SR)));
    const mix = Float32Array.from(x, (v, i) => v + tone[i]);
    const [out] = extractBeats([mix]);
    // Energy at 440 Hz in a quiet stretch (between hits) should fall a lot.
    const seg = (a: Float32Array) => {
      let s = 0;
      for (let i = Math.round(SR * 0.35); i < Math.round(SR * 0.65); i++) s += a[i] * a[i];
      return s;
    };
    expect(seg(out)).toBeLessThan(seg(mix) * 0.35);
  });

  it("removes a centred voice but keeps a side instrument", () => {
    const n = SR * 2;
    const voice = Float32Array.from({ length: n }, (_, i) => Math.sin(2 * Math.PI * 700 * (i / SR)));
    const guitar = Float32Array.from({ length: n }, (_, i) => Math.sin(2 * Math.PI * 330 * (i / SR)));
    const L = Float32Array.from(voice, (v, i) => v + guitar[i]);
    const R = Float32Array.from(voice);
    const [l, r] = removeVocals([L, R], SR);
    const rms = (a: Float32Array) => Math.sqrt(a.slice(SR / 2, SR).reduce((s, v) => s + v * v, 0) / (SR / 2));
    expect(rms(r)).toBeLessThan(0.35);
    expect(rms(l)).toBeGreaterThan(0.3);
  });

  it("keeps a centred voice and drops a side instrument and drums for vocals only", () => {
    const n = SR * 2;
    const voice = Float32Array.from({ length: n }, (_, i) => 0.5 * Math.sin(2 * Math.PI * 700 * (i / SR)));
    const guitar = Float32Array.from({ length: n }, (_, i) => 0.5 * Math.sin(2 * Math.PI * 330 * (i / SR)));
    const drums = drumLoop(120, 2);
    const L = Float32Array.from(voice, (v, i) => v + guitar[i] + drums[i]);
    const R = Float32Array.from(voice, (v, i) => v + drums[i] * 0.3);
    const [l] = extractVocals([L, R], SR);
    const tone = (a: Float32Array, hz: number) => {
      let re = 0;
      let im = 0;
      for (let i = SR / 2; i < SR; i++) (re += a[i] * Math.cos((2 * Math.PI * hz * i) / SR)), (im += a[i] * Math.sin((2 * Math.PI * hz * i) / SR));
      return Math.hypot(re, im) / (SR / 4);
    };
    expect(tone(l, 700)).toBeGreaterThan(0.3);
    expect(tone(l, 330)).toBeLessThan(0.1);
  });

  it("shifts pitch by semitones and keeps the length", () => {
    const n = SR;
    const x = Float32Array.from({ length: n }, (_, i) => 0.5 * Math.sin(2 * Math.PI * 440 * (i / SR)));
    const peak = (a: Float32Array) => {
      let best = 0;
      let at = 0;
      for (let hz = 200; hz <= 1200; hz += 5) {
        let re = 0;
        let im = 0;
        for (let i = Math.floor(SR / 4); i < Math.floor((3 * SR) / 4); i++) (re += a[i] * Math.cos((2 * Math.PI * hz * i) / SR)), (im += a[i] * Math.sin((2 * Math.PI * hz * i) / SR));
        if (Math.hypot(re, im) > best) [best, at] = [Math.hypot(re, im), hz];
      }
      return at;
    };
    const [up] = pitchShift([x], 12);
    expect(up.length).toBe(n);
    expect(Math.abs(peak(up) - 880)).toBeLessThanOrEqual(10);
    const [down] = pitchShift([x], -5);
    expect(Math.abs(peak(down) - 440 * 2 ** (-5 / 12))).toBeLessThanOrEqual(10);
    const [man] = pitchShift([x], VOICES.man.pitch, VOICES.man.formant);
    expect(Math.abs(peak(man) - 440 * 2 ** (VOICES.man.pitch / 12))).toBeLessThanOrEqual(10);
    expect(Number.isFinite(man.reduce((a, b) => a + Math.abs(b), 0))).toBe(true);
  });

  it("writes a valid 16-bit WAV header", () => {
    const wav = encodeWav([new Float32Array(100), new Float32Array(100)], 44100);
    const v = new DataView(wav);
    const s = (o: number) => String.fromCharCode(...new Uint8Array(wav, o, 4));
    expect(s(0)).toBe("RIFF");
    expect(s(8)).toBe("WAVE");
    expect(v.getUint16(22, true)).toBe(2);
    expect(v.getUint32(24, true)).toBe(44100);
    expect(v.getUint32(40, true)).toBe(400);
    expect(wav.byteLength).toBe(444);
  });

  it("records drum hits on channel 10 in a take", () => {
    const r = new NoteRecorder();
    r.drum(36, 100, 1000);
    r.drum(38, 90, 1500);
    const t = r.take(2000)!;
    expect(t.notes.map((n) => [n.t, n.midi, n.ch])).toEqual([
      [0, 36, 9],
      [0.5, 38, 9],
    ]);
  });
});

describe("live drum onsets", () => {
  it("fires on each kick pulse, not on a steady level", async () => {
    const { OnsetDetector } = await import("./drums");
    const d = new OnsetDetector();
    const hits: number[] = [];
    // 2 s at 10 ms; kicks every 0.5 s (energy 20 decaying), a constant snare-band hum.
    for (let i = 0; i < 200; i++) {
      const t = i / 100;
      const sinceKick = t % 0.5;
      const kick = 0.2 + 20 * Math.exp(-sinceKick / 0.05);
      for (const h of d.push([kick, 3, 0.1], t * 1000, 0.01)) hits.push(h.midi);
    }
    const kicks = hits.filter((m) => m === 36).length;
    expect(kicks).toBeGreaterThanOrEqual(3);
    expect(kicks).toBeLessThanOrEqual(4);
    expect(hits.filter((m) => m === 38)).toHaveLength(0);
  });
});
