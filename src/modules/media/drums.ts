// Live drum hits (kick / snare / hi-hat) from what is playing, so a take carries the song's beat as
// well as its notes. Same idea as transcribeDrums in separate.ts, but streaming: a rise in a band's
// energy that stands out from the last half second, and is loud for that band, is a hit.
import type { Engine } from "./engine";

import { BANDS as DRUM_BANDS, LOUD, SHAPE } from "./separate";

export { DRUM_BANDS };

export interface Hit {
  midi: number;
  vel: number;
}

/** Pure part: band energies in, hits out. One instance per stream. widths: FFT bins per band. */
export class OnsetDetector {
  constructor(private widths: number[] = DRUM_BANDS.map(() => 1)) {}

  private prev: number[] = [];
  private hist: number[][] = DRUM_BANDS.map(() => []);
  private peak = DRUM_BANDS.map(() => 0);
  private fluxMax = DRUM_BANDS.map(() => 0);
  private last = DRUM_BANDS.map(() => -Infinity);

  /** energies: linear energy per DRUM_BANDS entry; dt: seconds since the previous call. */
  push(energies: number[], nowMs: number, dt: number): Hit[] {
    const hits: Hit[] = [];
    const decay = Math.exp(-dt / 4); // loudness references fall back over ~4 s
    const keep = Math.max(4, Math.round(0.5 / Math.max(dt, 1e-3)));
    energies.forEach((e, j) => {
      const band = DRUM_BANDS[j];
      const lg = Math.log1p(e * 10);
      const flux = this.prev.length ? Math.max(0, lg - this.prev[j]) : 0;
      const h = this.hist[j];
      const mean = h.length ? h.reduce((a, b) => a + b, 0) / h.length : Infinity;
      this.peak[j] = Math.max(e, this.peak[j] * decay);
      this.fluxMax[j] = Math.max(flux, this.fluxMax[j] * decay);
      const loud = e >= this.peak[j] * LOUD[j];
      const per = (k: number) => energies[k] / this.widths[k];
      const shaped = (j + 1 >= energies.length || per(j) >= SHAPE[j] * per(j + 1)) && (j !== 1 || per(j) >= 0.25 * per(j - 1));
      if (h.length >= 4 && loud && shaped && flux > mean * 1.6 + this.fluxMax[j] * 0.12 && flux > 0.05 && nowMs / 1000 - this.last[j] >= band.minGap) {
        hits.push({ midi: band.midi, vel: Math.max(30, Math.min(127, Math.round(40 + (flux / (this.fluxMax[j] || 1)) * 87))) });
        this.last[j] = nowMs / 1000;
      }
      h.push(flux);
      if (h.length > keep) h.shift();
    });
    this.prev = energies.map((e) => Math.log1p(e * 10));
    return hits;
  }
}

/** Taps the engine (an AnalyserNode passes its input through) and calls onHit for each drum hit. */
export function listenForDrums(engine: Engine, onHit: (h: Hit, nowMs: number) => void, active: () => boolean): () => void {
  const { ctx } = engine;
  const an = new AnalyserNode(ctx, { fftSize: 1024, smoothingTimeConstant: 0, minDecibels: -110, maxDecibels: 0 });
  engine.analyser.connect(an);
  const db = new Float32Array(an.frequencyBinCount);
  const hz = ctx.sampleRate / an.fftSize;
  const bins = DRUM_BANDS.map((b) => [Math.max(1, Math.round(b.lo / hz)), Math.min(db.length - 1, Math.round(b.hi / hz))]);
  const det = new OnsetDetector(bins.map(([a, b]) => b - a + 1));
  let lastMs = performance.now();
  // ~ every 11 ms (the analyser window is 1024 samples, about 23 ms): fine enough for drum timing.
  const id = window.setInterval(() => {
    const now = performance.now();
    const dt = (now - lastMs) / 1000;
    lastMs = now;
    if (!active()) return;
    an.getFloatFrequencyData(db);
    const energies = bins.map(([a, b]) => {
      let e = 0;
      for (let k = a; k <= b; k++) e += 10 ** (db[k] / 20);
      return e;
    });
    for (const h of det.push(energies, now, dt)) onHit(h, now);
  }, 11);
  return () => {
    window.clearInterval(id);
    try {
      engine.analyser.disconnect(an);
    } catch {
      /* already gone with the context */
    }
  };
}
