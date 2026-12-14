// Live audio analysis for the Media page. Pure functions (unit-tested) plus a small stateful
// Analyzer fed one frame at a time from Web Audio AnalyserNodes. Everything stays in memory.

export const NOTE_NAMES = ["C", "C♯", "D", "D♯", "E", "F", "F♯", "G", "G♯", "A", "A♯", "B"] as const;

/** Nearest equal-tempered note (A4 = 440 Hz) and how far off it is in cents. */
export function noteOf(freq: number): { name: string; octave: number; cents: number; midi: number } | null {
  if (!Number.isFinite(freq) || freq < 16 || freq > 20000) return null;
  const midiF = 69 + 12 * Math.log2(freq / 440);
  const midi = Math.round(midiF);
  return { name: NOTE_NAMES[((midi % 12) + 12) % 12], octave: Math.floor(midi / 12) - 1, cents: Math.round((midiF - midi) * 100), midi };
}

// Krumhansl-Kessler key profiles.
const MAJOR = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
const MINOR = [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];

function pearson(a: ArrayLike<number>, b: ArrayLike<number>, shift: number): number {
  let ma = 0;
  let mb = 0;
  for (let i = 0; i < 12; i++) {
    ma += a[i];
    mb += b[i];
  }
  ma /= 12;
  mb /= 12;
  let num = 0;
  let da = 0;
  let db = 0;
  for (let i = 0; i < 12; i++) {
    const x = a[(i + shift) % 12] - ma;
    const y = b[i] - mb;
    num += x * y;
    da += x * x;
    db += y * y;
  }
  return da && db ? num / Math.sqrt(da * db) : 0;
}

/** Best-matching key for a 12-bin chroma vector (index 0 = C). */
export function detectKey(chroma: ArrayLike<number>): { key: string; tonic: number; mode: "major" | "minor"; confidence: number } | null {
  let total = 0;
  for (let i = 0; i < 12; i++) total += chroma[i];
  if (!(total > 0)) return null;
  const scores: { tonic: number; mode: "major" | "minor"; r: number }[] = [];
  for (let t = 0; t < 12; t++) {
    scores.push({ tonic: t, mode: "major", r: pearson(chroma, MAJOR, t) });
    scores.push({ tonic: t, mode: "minor", r: pearson(chroma, MINOR, t) });
  }
  scores.sort((x, y) => y.r - x.r);
  const best = scores[0];
  // Confidence: how clearly the best key beats the runner-up, scaled into 0..1.
  const confidence = Math.max(0, Math.min(1, best.r * 0.6 + (best.r - scores[1].r) * 4));
  return { key: `${NOTE_NAMES[best.tonic]} ${best.mode}`, tonic: best.tonic, mode: best.mode, confidence };
}

/**
 * Tempo from an onset-strength envelope sampled at `rate` Hz, by autocorrelation in 60–190 BPM
 * with a mild preference for the 90–140 range (where most music sits) and octave folding.
 */
export function estimateBpm(env: ArrayLike<number>, rate: number): { bpm: number; strength: number } | null {
  const n = env.length;
  if (n < rate * 4) return null;
  let mean = 0;
  for (let i = 0; i < n; i++) mean += env[i];
  mean /= n;
  const x = new Float32Array(n);
  let energy = 0;
  for (let i = 0; i < n; i++) {
    x[i] = env[i] - mean;
    energy += x[i] * x[i];
  }
  if (energy <= 1e-12) return null;
  const minLag = Math.floor((60 * rate) / 190);
  const maxLag = Math.ceil((60 * rate) / 60);
  const ac = new Float32Array(maxLag + 2);
  for (let lag = minLag - 1; lag <= maxLag + 1; lag++) {
    let s = 0;
    for (let i = 0; i + lag < n; i++) s += x[i] * x[i + lag];
    ac[lag] = s / energy;
  }
  let best = -1;
  let bestScore = -Infinity;
  for (let lag = minLag; lag <= maxLag; lag++) {
    if (ac[lag] < ac[lag - 1] || ac[lag] < ac[lag + 1]) continue; // local peaks only
    const bpm = (60 * rate) / lag;
    const weight = Math.exp(-0.5 * Math.pow(Math.log2(bpm / 120) / 0.9, 2));
    const score = ac[lag] * (0.6 + 0.4 * weight);
    if (score > bestScore) {
      bestScore = score;
      best = lag;
    }
  }
  if (best < 0) return null;
  // Parabolic interpolation around the peak for sub-sample lag precision.
  const a = ac[best - 1];
  const b = ac[best];
  const c = ac[best + 1];
  const denom = a - 2 * b + c;
  const offset = denom ? Math.max(-0.5, Math.min(0.5, (0.5 * (a - c)) / denom)) : 0;
  let bpm = (60 * rate) / (best + offset);
  while (bpm < 70) bpm *= 2;
  while (bpm > 185) bpm /= 2;
  return { bpm, strength: Math.max(0, Math.min(1, b)) };
}

export type SoundKind = "silence" | "music" | "speech" | "noise";

export interface FrameFeatures {
  rmsDb: number;
  /** Spectral flatness 0 (tonal) … 1 (white noise), over 100 Hz–8 kHz. */
  flatness: number;
  /** Share of energy in the 300–3400 Hz voice band. */
  voiceRatio: number;
  /** Variation of loudness over the last couple of seconds (speech has pauses between syllables). */
  modulation: number;
  /** How regular the beat is (0..1), from the tempo autocorrelation. */
  beatStrength: number;
}

/** Rule-based classification. Heuristic, so the UI labels it as such. */
export function classify(f: FrameFeatures): SoundKind {
  if (f.rmsDb < -58) return "silence";
  if (f.flatness > 0.45) return "noise";
  if (f.beatStrength > 0.3 && f.voiceRatio < 0.85) return "music";
  if (f.voiceRatio > 0.65 && f.modulation > 0.45) return "speech";
  if (f.flatness < 0.22) return "music";
  return "noise";
}

export const BANDS = [
  { id: "sub", label: "Sub", lo: 20, hi: 60 },
  { id: "bass", label: "Bass", lo: 60, hi: 250 },
  { id: "lowmid", label: "Low mid", lo: 250, hi: 500 },
  { id: "mid", label: "Mid", lo: 500, hi: 2000 },
  { id: "highmid", label: "High mid", lo: 2000, hi: 4000 },
  { id: "presence", label: "Presence", lo: 4000, hi: 6000 },
  { id: "air", label: "Air", lo: 6000, hi: 20000 },
] as const;

const dbToPow = (db: number) => Math.pow(10, db / 10);

/** Average level (dB) per band from an AnalyserNode's float frequency data. */
export function bandLevels(freqDb: Float32Array, binHz: number): number[] {
  return BANDS.map((b) => {
    const lo = Math.max(1, Math.floor(b.lo / binHz));
    const hi = Math.min(freqDb.length - 1, Math.ceil(b.hi / binHz));
    let p = 0;
    let n = 0;
    for (let i = lo; i <= hi; i++) {
      p += dbToPow(freqDb[i]);
      n++;
    }
    return n ? 10 * Math.log10(p / n + 1e-20) : -120;
  });
}

/** Strongest frequency between lo and hi Hz, refined by parabolic interpolation. */
export function dominantFrequency(freqDb: Float32Array, binHz: number, lo = 50, hi = 4000): { hz: number; db: number } | null {
  const a = Math.max(2, Math.floor(lo / binHz));
  const b = Math.min(freqDb.length - 2, Math.ceil(hi / binHz));
  let best = -1;
  let bestDb = -Infinity;
  for (let i = a; i <= b; i++)
    if (freqDb[i] > bestDb) {
      bestDb = freqDb[i];
      best = i;
    }
  if (best < 0 || bestDb < -85) return null;
  const y0 = freqDb[best - 1];
  const y1 = freqDb[best];
  const y2 = freqDb[best + 1];
  const d = y0 - 2 * y1 + y2;
  const off = d ? Math.max(-0.5, Math.min(0.5, (0.5 * (y0 - y2)) / d)) : 0;
  return { hz: (best + off) * binHz, db: bestDb };
}

export const formatHz = (hz: number) => (hz >= 1000 ? `${(hz / 1000).toFixed(hz >= 10000 ? 0 : 1)} kHz` : `${Math.round(hz)} Hz`);

// ------------------------------------------------------------ stateful analyzer

export interface AnalysisSnapshot {
  active: boolean;
  rmsDb: number;
  peakDb: number;
  /** Momentary (400 ms) and short-term (3 s) loudness, K-weighted, in LUFS (approximate). */
  momentaryLufs: number | null;
  shortTermLufs: number | null;
  integratedLufs: number | null;
  bpm: number | null;
  beatStrength: number;
  lastBeatAt: number;
  key: string | null;
  keyConfidence: number;
  dominant: { hz: number; db: number } | null;
  kind: SoundKind;
  kindShare: number;
  bands: number[];
  correlation: number | null;
  balance: number | null;
  flatness: number;
  centroidHz: number | null;
  loudnessHistory: { t: number; lufs: number | null }[];
}

export interface FrameInput {
  now: number; // ms
  sampleRate: number;
  freqDb: Float32Array;
  timeL: Float32Array;
  timeR: Float32Array;
  timeK: Float32Array; // K-weighted mono
}

const ENV_RATE = 100; // Hz, onset envelope resampling rate
const ENV_SECONDS = 8;

export class Analyzer {
  private prevMag: Float32Array | null = null;
  private flux: { t: number; v: number }[] = [];
  private kEnergy: { t: number; ms: number }[] = [];
  private rmsHist: { t: number; db: number }[] = [];
  private kinds: { t: number; k: SoundKind }[] = [];
  private chroma = new Float64Array(12);
  private integrated = { sum: 0, n: 0 };
  private lastTempoAt = 0;
  private tempo: { bpm: number; strength: number } | null = null;
  private lastBeat = 0;
  private peakHold = { db: -120, at: 0 };
  private history: { t: number; lufs: number | null }[] = [];
  private lastHistoryAt = 0;
  snapshot: AnalysisSnapshot = Analyzer.empty();

  static empty(): AnalysisSnapshot {
    return {
      active: false,
      rmsDb: -120,
      peakDb: -120,
      momentaryLufs: null,
      shortTermLufs: null,
      integratedLufs: null,
      bpm: null,
      beatStrength: 0,
      lastBeatAt: 0,
      key: null,
      keyConfidence: 0,
      dominant: null,
      kind: "silence",
      kindShare: 0,
      bands: BANDS.map(() => -120),
      correlation: null,
      balance: null,
      flatness: 0,
      centroidHz: null,
      loudnessHistory: [],
    };
  }

  reset() {
    Object.assign(this, new Analyzer());
  }

  update(f: FrameInput): AnalysisSnapshot {
    const { now, freqDb, timeL, timeR, timeK, sampleRate } = f;
    const binHz = sampleRate / (freqDb.length * 2);

    // Levels and stereo image.
    let sl = 0;
    let sr = 0;
    let slr = 0;
    let pk = 0;
    for (let i = 0; i < timeL.length; i++) {
      const l = timeL[i];
      const r = timeR[i];
      sl += l * l;
      sr += r * r;
      slr += l * r;
      pk = Math.max(pk, Math.abs(l), Math.abs(r));
    }
    const ms = (sl + sr) / (2 * timeL.length);
    const rmsDb = 10 * Math.log10(ms + 1e-12);
    const peakDb = 20 * Math.log10(pk + 1e-9);
    if (peakDb > this.peakHold.db || now - this.peakHold.at > 1500) this.peakHold = { db: peakDb, at: now };
    const correlation = sl > 1e-9 && sr > 1e-9 ? slr / Math.sqrt(sl * sr) : null;
    const balance = sl + sr > 1e-9 ? (Math.sqrt(sr) - Math.sqrt(sl)) / (Math.sqrt(sr) + Math.sqrt(sl)) : null;

    // K-weighted loudness (BS.1770-style, single gate).
    let k = 0;
    for (let i = 0; i < timeK.length; i++) k += timeK[i] * timeK[i];
    const kms = k / timeK.length;
    this.kEnergy.push({ t: now, ms: kms });
    while (this.kEnergy.length && now - this.kEnergy[0].t > 3000) this.kEnergy.shift();
    const lufsOf = (win: number) => {
      const xs = this.kEnergy.filter((e) => now - e.t <= win);
      if (!xs.length) return null;
      const m = xs.reduce((s, e) => s + e.ms, 0) / xs.length;
      const v = -0.691 + 10 * Math.log10(m + 1e-12);
      return v < -70 ? null : v;
    };
    const momentary = lufsOf(400);
    const shortTerm = lufsOf(3000);
    if (momentary != null) {
      this.integrated.sum += Math.pow(10, (momentary + 0.691) / 10);
      this.integrated.n++;
    }
    const integratedLufs = this.integrated.n ? -0.691 + 10 * Math.log10(this.integrated.sum / this.integrated.n) : null;

    // Spectrum features: flux (onsets), flatness, voice ratio, centroid, chroma.
    const lo = Math.max(1, Math.floor(30 / binHz));
    const hi = Math.min(freqDb.length - 1, Math.ceil(8000 / binHz));
    const mag = new Float32Array(hi + 1);
    let flux = 0;
    let logSum = 0;
    let powSum = 0;
    let nFlat = 0;
    let voice = 0;
    let all = 0;
    let centroidNum = 0;
    for (let i = lo; i <= hi; i++) {
      const p = dbToPow(freqDb[i]);
      const m = Math.sqrt(p);
      mag[i] = m;
      if (this.prevMag) flux += Math.max(0, m - this.prevMag[i]);
      const hz = i * binHz;
      if (hz >= 100) {
        logSum += Math.log(p + 1e-20);
        powSum += p;
        nFlat++;
      }
      if (hz >= 60) all += p;
      if (hz >= 300 && hz <= 3400) voice += p;
      centroidNum += hz * p;
    }
    this.prevMag = mag;
    const flatness = nFlat && powSum > 0 ? Math.exp(logSum / nFlat) / (powSum / nFlat) : 0;
    const voiceRatio = all > 0 ? voice / all : 0;
    const centroidHz = all > 0 ? centroidNum / all : null;
    const silent = rmsDb < -58;

    this.flux.push({ t: now, v: silent ? 0 : flux });
    while (this.flux.length && now - this.flux[0].t > ENV_SECONDS * 1000) this.flux.shift();

    // Beat: flux well above its recent average.
    const recent = this.flux.filter((x) => now - x.t <= 1000);
    if (recent.length > 10 && !silent) {
      const m = recent.reduce((s, x) => s + x.v, 0) / recent.length;
      const sd = Math.sqrt(recent.reduce((s, x) => s + (x.v - m) ** 2, 0) / recent.length);
      if (flux > m + 1.4 * sd && flux > 1e-4 && now - this.lastBeat > 280) this.lastBeat = now;
    }

    // Tempo once a second from the resampled envelope.
    if (now - this.lastTempoAt > 1000 && this.flux.length > 20) {
      this.lastTempoAt = now;
      const t0 = this.flux[0].t;
      const n = Math.floor(((now - t0) / 1000) * ENV_RATE);
      const env = new Float32Array(Math.max(0, n));
      let j = 0;
      for (let i = 0; i < n; i++) {
        const t = t0 + (i * 1000) / ENV_RATE;
        while (j < this.flux.length - 2 && this.flux[j + 1].t < t) j++;
        const a = this.flux[j];
        const b = this.flux[j + 1] ?? a;
        const u = b.t > a.t ? (t - a.t) / (b.t - a.t) : 0;
        env[i] = a.v + (b.v - a.v) * Math.max(0, Math.min(1, u));
      }
      this.tempo = estimateBpm(env, ENV_RATE);
    }

    // Chroma (65 Hz–2 kHz), slowly decaying so the key reflects the last ~15 s.
    const decay = 0.995;
    for (let c = 0; c < 12; c++) this.chroma[c] *= decay;
    if (!silent) {
      const a = Math.max(1, Math.floor(65 / binHz));
      const b = Math.min(freqDb.length - 1, Math.ceil(2000 / binHz));
      for (let i = a; i <= b; i++) {
        const nn = noteOf(i * binHz);
        if (nn) this.chroma[((nn.midi % 12) + 12) % 12] += dbToPow(freqDb[i]);
      }
    }

    // Loudness variation over 2 s (speech has gaps; sustained music doesn't).
    this.rmsHist.push({ t: now, db: rmsDb });
    while (this.rmsHist.length && now - this.rmsHist[0].t > 2000) this.rmsHist.shift();
    const lin = this.rmsHist.map((x) => Math.pow(10, x.db / 20));
    const lm = lin.reduce((s, v) => s + v, 0) / (lin.length || 1);
    const modulation = lm > 0 ? Math.sqrt(lin.reduce((s, v) => s + (v - lm) ** 2, 0) / (lin.length || 1)) / lm : 0;

    const kind = classify({ rmsDb, flatness, voiceRatio, modulation, beatStrength: this.tempo?.strength ?? 0 });
    this.kinds.push({ t: now, k: kind });
    while (this.kinds.length && now - this.kinds[0].t > 3000) this.kinds.shift();
    const counts = new Map<SoundKind, number>();
    for (const x of this.kinds) counts.set(x.k, (counts.get(x.k) ?? 0) + 1);
    const [topKind, topCount] = [...counts.entries()].sort((a, b) => b[1] - a[1])[0] ?? ["silence", 0];

    const key = topKind === "music" ? detectKey(this.chroma) : null;

    if (now - this.lastHistoryAt >= 1000) {
      this.lastHistoryAt = now;
      this.history.push({ t: now, lufs: shortTerm });
      while (this.history.length && now - this.history[0].t > 120_000) this.history.shift();
    }

    this.snapshot = {
      active: true,
      rmsDb,
      peakDb: this.peakHold.db,
      momentaryLufs: momentary,
      shortTermLufs: shortTerm,
      integratedLufs,
      bpm: topKind === "music" && this.tempo && this.tempo.strength > 0.15 ? this.tempo.bpm : null,
      beatStrength: this.tempo?.strength ?? 0,
      lastBeatAt: this.lastBeat,
      key: key && key.confidence > 0.35 ? key.key : null,
      keyConfidence: key?.confidence ?? 0,
      dominant: silent ? null : dominantFrequency(freqDb, binHz),
      kind: topKind,
      kindShare: this.kinds.length ? topCount / this.kinds.length : 0,
      bands: bandLevels(freqDb, binHz),
      correlation: silent ? null : correlation,
      balance: silent ? null : balance,
      flatness,
      centroidHz: silent ? null : centroidHz,
      loudnessHistory: this.history,
    };
    return this.snapshot;
  }
}
