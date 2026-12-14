// Audio separation and drum transcription, done locally on a decoded file (runs in a worker).
//
//   "beats"   harmonic/percussive separation (median filtering of the spectrogram, Fitzgerald 2010):
//             drums and other hits are short in time and wide in frequency, so a vertical median
//             keeps them and a horizontal median keeps sustained notes and voices.
//   "novocal" centre-channel removal: vocals are usually mixed dead centre, so the parts of the
//             spectrum where left and right agree (above the bass) are turned down.
//   "vocals"  the opposite: what is centred, sustained (not percussive) and above the bass.
//   pitch     phase-vocoder time stretch + resample; optional formant shift for voice presets.
//   drums     onsets in three bands of the percussive part become kick / snare / hi-hat notes.
import type { Note } from "./midi";

export type SepMode = "beats" | "novocal" | "vocals";

// ------------------------------------------------------------------ FFT

/** In-place radix-2 FFT. */
export function fft(re: Float32Array, im: Float32Array, inverse = false) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = ((inverse ? 2 : -2) * Math.PI) / len;
    const wr = Math.cos(ang);
    const wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1;
      let ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const a = i + k;
        const b = a + len / 2;
        const tr = re[b] * cr - im[b] * ci;
        const ti = re[b] * ci + im[b] * cr;
        re[b] = re[a] - tr;
        im[b] = im[a] - ti;
        re[a] += tr;
        im[a] += ti;
        const nr = cr * wr - ci * wi;
        ci = cr * wi + ci * wr;
        cr = nr;
      }
    }
  }
  if (inverse) for (let i = 0; i < n; i++) (re[i] /= n), (im[i] /= n);
}

/** sqrt-Hann: analysis x synthesis = Hann, which overlap-adds to 1 at 50 % overlap. */
function sqrtHann(n: number) {
  const w = new Float32Array(n);
  for (let i = 0; i < n; i++) w[i] = Math.sqrt(0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n));
  return w;
}

const N = 2048;
const HOP = N / 2;

/** Run `each(frameIndex, re[], im[])` over STFT frames of every channel, then overlap-add the edited frames. */
function process(channels: Float32Array[], each: (f: number, re: Float32Array[], im: Float32Array[]) => void, progress?: (p: number) => void): Float32Array[] {
  const len = channels[0].length;
  const frames = Math.ceil(len / HOP) + 1;
  const w = sqrtHann(N);
  const out = channels.map(() => new Float32Array(len));
  const re = channels.map(() => new Float32Array(N));
  const im = channels.map(() => new Float32Array(N));
  for (let f = 0; f < frames; f++) {
    const start = f * HOP - HOP;
    channels.forEach((x, c) => {
      im[c].fill(0);
      for (let i = 0; i < N; i++) {
        const s = start + i;
        re[c][i] = s >= 0 && s < len ? x[s] * w[i] : 0;
      }
      fft(re[c], im[c]);
    });
    each(f, re, im);
    channels.forEach((_, c) => {
      fft(re[c], im[c], true);
      for (let i = 0; i < N; i++) {
        const s = start + i;
        if (s >= 0 && s < len) out[c][s] += re[c][i] * w[i];
      }
    });
    if (progress && f % 200 === 0) progress(f / frames);
  }
  return out;
}

/** Magnitude spectrogram (bins 0..N/2) of the mono mix, frames x bins. */
function monoMagnitudes(channels: Float32Array[]) {
  const len = channels[0].length;
  const frames = Math.ceil(len / HOP) + 1;
  const B = N / 2 + 1;
  const mag = new Float32Array(frames * B);
  const w = sqrtHann(N);
  const re = new Float32Array(N);
  const im = new Float32Array(N);
  for (let f = 0; f < frames; f++) {
    const start = f * HOP - HOP;
    im.fill(0);
    for (let i = 0; i < N; i++) {
      const s = start + i;
      let v = 0;
      if (s >= 0 && s < len) for (const x of channels) v += x[s];
      re[i] = (v / channels.length) * w[i];
    }
    fft(re, im);
    for (let k = 0; k < B; k++) mag[f * B + k] = Math.hypot(re[k], im[k]);
  }
  return { mag, frames, B };
}

/** Running median of `src` (stride-separated series of `count` values) with an odd window. */
function medianFilter(src: Float32Array, dst: Float32Array, offset: number, stride: number, count: number, win: number) {
  const h = win >> 1;
  const buf: number[] = [];
  const at = (i: number) => src[offset + Math.max(0, Math.min(count - 1, i)) * stride];
  for (let i = -h; i <= h; i++) insert(buf, at(i));
  for (let i = 0; i < count; i++) {
    dst[offset + i * stride] = buf[h];
    remove(buf, at(i - h));
    insert(buf, at(i + h + 1));
  }
}
function insert(a: number[], v: number) {
  let lo = 0;
  let hi = a.length;
  while (lo < hi) {
    const m = (lo + hi) >> 1;
    if (a[m] < v) lo = m + 1;
    else hi = m;
  }
  a.splice(lo, 0, v);
}
function remove(a: number[], v: number) {
  let lo = 0;
  let hi = a.length;
  while (lo < hi) {
    const m = (lo + hi) >> 1;
    if (a[m] < v) lo = m + 1;
    else hi = m;
  }
  a.splice(lo, 1);
}

/** Soft mask (0..1) of the percussive part, frames x bins. */
export function percussiveMask(mag: Float32Array, frames: number, B: number, progress?: (p: number) => void): Float32Array {
  const H = new Float32Array(mag.length);
  const P = new Float32Array(mag.length);
  // Harmonic: median along time (~0.4 s); percussive: median along frequency (~350 Hz).
  for (let k = 0; k < B; k++) {
    medianFilter(mag, H, k, B, frames, 17);
    if (progress && k % 64 === 0) progress(0.5 * (k / B));
  }
  for (let f = 0; f < frames; f++) {
    medianFilter(mag, P, f * B, 1, B, 17);
    if (progress && f % 256 === 0) progress(0.5 + 0.5 * (f / frames));
  }
  for (let i = 0; i < mag.length; i++) {
    const p = P[i] * P[i];
    const h = H[i] * H[i];
    P[i] = p + h > 1e-12 ? p / (p + h) : 0;
  }
  return P;
}

/** Drums only (stereo kept). */
export function extractBeats(channels: Float32Array[], progress?: (p: number) => void): Float32Array[] {
  const { mag, frames, B } = monoMagnitudes(channels);
  const mask = percussiveMask(mag, frames, B, (p) => progress?.(p * 0.6));
  return process(
    channels,
    (f, re, im) => {
      for (let c = 0; c < re.length; c++) {
        for (let k = 0; k < B; k++) {
          const m = mask[f * B + k];
          re[c][k] *= m;
          im[c][k] *= m;
          if (k > 0 && k < N / 2) {
            re[c][N - k] *= m;
            im[c][N - k] *= m;
          }
        }
      }
    },
    (p) => progress?.(0.6 + p * 0.4),
  );
}

/** Instrumental: turn down what's centred between left and right, above the bass. */
export function removeVocals(channels: Float32Array[], sampleRate: number, progress?: (p: number) => void): Float32Array[] {
  if (channels.length < 2) throw new Error("Vocal removal needs a stereo file. Try Beats only.");
  const B = N / 2 + 1;
  const lo = Math.round((150 / sampleRate) * N);
  const hi = Math.round((9000 / sampleRate) * N);
  return process(
    [channels[0], channels[1]],
    (_f, re, im) => {
      const [lr, rr] = re;
      const [li, ri] = im;
      for (let k = lo; k < Math.min(B, hi); k++) {
        // How centred this bin is: 1 when left and right are identical, 0 when unrelated or opposite.
        const dot = lr[k] * rr[k] + li[k] * ri[k];
        const pow = lr[k] * lr[k] + li[k] * li[k] + rr[k] * rr[k] + ri[k] * ri[k];
        const centred = pow > 1e-12 ? Math.max(0, (2 * dot) / pow) : 0;
        const g = 1 - centred ** 4 * 0.95;
        for (const [a, b] of [
          [lr, li],
          [rr, ri],
        ]) {
          a[k] *= g;
          b[k] *= g;
          if (k > 0 && k < N / 2) {
            a[N - k] *= g;
            b[N - k] *= g;
          }
        }
      }
    },
    progress,
  );
}

/**
 * Voice only: keep what is centred between left and right (lead vocals sit there), not percussive,
 * and between 120 Hz and 8 kHz. Mono files lose drums and bass only.
 */
export function extractVocals(channels: Float32Array[], sampleRate: number, progress?: (p: number) => void): Float32Array[] {
  const { mag, frames, B } = monoMagnitudes(channels);
  const perc = percussiveMask(mag, frames, B, (p) => progress?.(p * 0.6));
  const hz = sampleRate / N;
  const band = (k: number) => {
    const f = k * hz;
    if (f < 80 || f > 11000) return 0;
    if (f < 120) return (f - 80) / 40;
    if (f > 8000) return (11000 - f) / 3000;
    return 1;
  };
  const stereo = channels.length >= 2;
  const out = process(
    stereo ? [channels[0], channels[1]] : [channels[0]],
    (f, re, im) => {
      for (let k = 0; k < B; k++) {
        let g = band(k) * (1 - perc[f * B + k]) ** 2;
        if (stereo && g > 0) {
          const dot = re[0][k] * re[1][k] + im[0][k] * im[1][k];
          const pow = re[0][k] ** 2 + im[0][k] ** 2 + re[1][k] ** 2 + im[1][k] ** 2;
          g *= pow > 1e-12 ? Math.max(0, (2 * dot) / pow) ** 6 : 0;
        }
        for (let c = 0; c < re.length; c++) {
          re[c][k] *= g;
          im[c][k] *= g;
          if (k > 0 && k < N / 2) {
            re[c][N - k] *= g;
            im[c][N - k] *= g;
          }
        }
      }
    },
    (p) => progress?.(0.6 + p * 0.4),
  );
  return out;
}

// ------------------------------------------------------------------ pitch

/** Voice presets: semitones for pitch and for formants (the vocal tract's resonances). */
export const VOICES = {
  none: { pitch: 0, formant: 0 },
  man: { pitch: -5, formant: -3 },
  woman: { pitch: 5, formant: 3 },
} as const;
export type Voice = keyof typeof VOICES;

/**
 * Shift pitch by `semitones` keeping the length. Formants move by `formant` semitones (default: with
 * the pitch, like a tape speed change; 0 keeps the original voice colour).
 */
export function pitchShift(channels: Float32Array[], semitones: number, formant = semitones, progress?: (p: number) => void): Float32Array[] {
  if (Math.abs(semitones) < 0.01 && Math.abs(formant - semitones) < 0.01) return channels.map((c) => c.slice());
  const n = 2048;
  const ha = 512;
  const hs = Math.max(64, Math.round(ha * 2 ** (semitones / 12)));
  const rr = hs / ha; // the exact stretch, so stretch + resample keeps the length
  const fr = 2 ** (formant / 12);
  const fixFormant = Math.abs(fr - rr) > 1e-3;
  const B = n / 2 + 1;
  const win = new Float32Array(n);
  for (let i = 0; i < n; i++) win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n);
  const len = channels[0].length;
  const frames = Math.ceil((len + n / 2) / ha) + 1;
  const outLen = frames * hs + n;
  const re = new Float32Array(n);
  const im = new Float32Array(n);
  const mag = new Float32Array(B);
  const env = new Float32Array(B);
  const logm = new Float32Array(B);
  const total = channels.length * frames;
  return channels.map((x, c) => {
    const st = new Float32Array(outLen);
    const norm = new Float32Array(outLen);
    const prev = new Float32Array(B);
    const acc = new Float32Array(B);
    for (let f = 0; f < frames; f++) {
      const start = f * ha - n / 2;
      im.fill(0);
      for (let i = 0; i < n; i++) {
        const s = start + i;
        re[i] = s >= 0 && s < len ? x[s] * win[i] : 0;
      }
      fft(re, im);
      for (let k = 0; k < B; k++) {
        const ph = Math.atan2(im[k], re[k]);
        mag[k] = Math.hypot(re[k], im[k]);
        const omega = (2 * Math.PI * k * ha) / n;
        let d = ph - prev[k] - omega;
        d -= 2 * Math.PI * Math.round(d / (2 * Math.PI));
        prev[k] = ph;
        acc[k] = f === 0 ? ph : acc[k] + (omega + d) * rr;
      }
      if (fixFormant) {
        // Spectral envelope: log magnitude smoothed over ~500 Hz, read at the warped frequency.
        for (let k = 0; k < B; k++) logm[k] = Math.log(mag[k] + 1e-9);
        const h = 12;
        let sum = 0;
        let cnt = 0;
        for (let k = 0; k < Math.min(B, h); k++) (sum += logm[k]), cnt++;
        for (let k = 0; k < B; k++) {
          if (k + h < B) (sum += logm[k + h]), cnt++;
          if (k - h - 1 >= 0) (sum -= logm[k - h - 1]), cnt--;
          env[k] = sum / cnt;
        }
        for (let k = 1; k < B; k++) {
          const src = (k * rr) / fr;
          const i0 = Math.floor(src);
          const want = i0 + 1 < B ? env[i0] + (env[i0 + 1] - env[i0]) * (src - i0) : env[B - 1] - 4;
          mag[k] *= Math.exp(Math.max(-2.3, Math.min(2.3, want - env[k])));
        }
      }
      for (let k = 0; k < B; k++) {
        re[k] = mag[k] * Math.cos(acc[k]);
        im[k] = mag[k] * Math.sin(acc[k]);
        if (k > 0 && k < n / 2) {
          re[n - k] = re[k];
          im[n - k] = -im[k];
        }
      }
      fft(re, im, true);
      const o = f * hs;
      for (let i = 0; i < n; i++) {
        st[o + i] += re[i] * win[i];
        norm[o + i] += win[i] * win[i];
      }
      if (progress && f % 256 === 0) progress((c * frames + f) / total);
    }
    // Back to the original length: output index o holds input time (o - n/2) / rr.
    const y = new Float32Array(len);
    for (let t = 0; t < len; t++) {
      const p = t * rr + n / 2;
      const i = Math.floor(p);
      if (i + 1 >= outLen) break;
      const a = norm[i] > 1e-3 ? st[i] / norm[i] : 0;
      const b = norm[i + 1] > 1e-3 ? st[i + 1] / norm[i + 1] : 0;
      y[t] = a + (b - a) * (p - i);
    }
    return y;
  });
}

// ------------------------------------------------------------------ drum transcription

/**
 * Spectral shape test for a hit: per-bin level in its own band against the next band up. A kick is
 * much stronger per bin in the lows than the mids; a snare not clearly weaker in the mids than the highs. A
 * hi-hat (mostly treble) or a noise burst (flat) cannot pass as a kick however loud its low end is.
 */
export const SHAPE = [2, 0.8, 0];
/** A hit reaches this share of its band's loudest moment nearby (hats sit low under snares and cymbals). */
export const LOUD = [0.2, 0.2, 0.08];

export const BANDS = [
  { midi: 36, lo: 35, hi: 130, minGap: 0.1 }, // kick
  { midi: 38, lo: 160, hi: 2500, minGap: 0.1 }, // snare (body and crack)
  { midi: 42, lo: 6000, hi: 14000, minGap: 0.06 }, // hi-hat
];

/** Onsets per band of a (percussive) signal -> drum notes on MIDI channel 10. */
export function transcribeDrums(x: Float32Array, sampleRate: number): Note[] {
  const n = 1024;
  const hop = 256;
  const frames = Math.floor((x.length - n) / hop);
  if (frames < 8) return [];
  const w = sqrtHann(n).map((v) => v * v);
  const re = new Float32Array(n);
  const im = new Float32Array(n);
  const bins = BANDS.map((b) => [Math.max(1, Math.round((b.lo / sampleRate) * n)), Math.min(n / 2, Math.round((b.hi / sampleRate) * n))]);
  const env = BANDS.map(() => new Float32Array(frames));
  const raw = BANDS.map(() => new Float32Array(frames));
  const width = bins.map(([a, b]) => b - a + 1);
  for (let f = 0; f < frames; f++) {
    im.fill(0);
    for (let i = 0; i < n; i++) re[i] = x[f * hop + i] * w[i];
    fft(re, im);
    bins.forEach(([a, b], j) => {
      let e = 0;
      for (let k = a; k <= b; k++) e += Math.hypot(re[k], im[k]);
      raw[j][f] = e;
    });
  }
  // Log level against a floor at 0.1% of the band's loudest frame: a rise out of digital silence
  // (a fade-in, the first note) would otherwise look like the biggest hit in the song.
  raw.forEach((r, j) => {
    const fl = r.reduce((m, v) => Math.max(m, v), 0) * 1e-3 + 1e-9;
    for (let f = 0; f < frames; f++) env[j][f] = Math.log(r[f] + fl);
  });
  const dt = hop / sampleRate;
  const notes: Note[] = [];
  BANDS.forEach((band, j) => {
    const e = env[j];
    const flux = new Float32Array(frames);
    for (let f = 1; f < frames; f++) flux[f] = Math.max(0, e[f] - e[f - 1]);
    // Thresholds follow the music: per 2 s block, against the loudest moment in that block or a
    // neighbour, so a quiet verse keeps its hits and a loud chorus doesn't fire on everything.
    //  - loud: the band's energy must reach 20% of its local peak (leakage from a hit in another
    //    band, say a hi-hat's faint low end, rises from silence but stays far below real hits);
    //  - sharp: the rise must be at least 30% of the biggest local rise (wobbling notes, vibrato,
    //    make small regular rises that a drum hit dwarfs).
    const r = raw[j];
    const peakOf = localMax(r, Math.max(1, Math.round(2 / dt)));
    const fluxPeakOf = localMax(flux, Math.max(1, Math.round(2 / dt)));
    // Adaptive threshold: local mean of the flux over ~0.5 s, plus a floor.
    const W = Math.round(0.25 / dt);
    let sum = 0;
    for (let f = 0; f < Math.min(frames, W); f++) sum += flux[f];
    let last = -Infinity;
    for (let f = 1; f < frames - 1; f++) {
      if (f + W < frames) sum += flux[f + W];
      if (f - W - 1 >= 0) sum -= flux[f - W - 1];
      const mean = sum / (Math.min(frames, f + W + 1) - Math.max(0, f - W));
      const v = flux[f];
      const t = f * dt;
      // Levels over the hit's first ~25 ms (the onset frame and the next three).
      const per = (k: number) => {
        let m = 0;
        for (let g = f; g < Math.min(frames, f + 4); g++) m = Math.max(m, raw[k][g]);
        return m / width[k];
      };
      const loud = per(j) * width[j] >= LOUD[j] * peakOf(f);
      // ...and not just the spill of a much bigger hit in the band below (a kick's attack in the snare band).
      const shaped = (j + 1 >= BANDS.length || per(j) >= SHAPE[j] * per(j + 1)) && (j !== 1 || per(j) >= 0.25 * per(j - 1));
      const local = fluxPeakOf(f) || 1;
      if (loud && shaped && v > mean * 1.6 && v >= local * 0.3 && v >= flux[f - 1] && v > flux[f + 1] && t - last >= band.minGap) {
        notes.push({ t: +t.toFixed(3), d: 0.08, midi: band.midi, vel: Math.max(30, Math.min(127, Math.round(40 + (v / local) * 87))), ch: 9 });
        last = t;
      }
    }
  });
  return notes.sort((a, b) => a.t - b.t);
}

/** Max of xs over fixed blocks of B, read at index f as the max of its block and both neighbours. */
function localMax(xs: Float32Array, B: number) {
  const blocks = new Float32Array(Math.ceil(xs.length / B));
  for (let i = 0; i < xs.length; i++) blocks[Math.floor(i / B)] = Math.max(blocks[Math.floor(i / B)], xs[i]);
  return (f: number) => {
    const b = Math.floor(f / B);
    return Math.max(blocks[b], blocks[b - 1] ?? 0, blocks[b + 1] ?? 0);
  };
}

/**
 * Tempo from drum onsets. Kicks and snares mark the beat, so they count more than hi-hats (which
 * also fall on off-beats). Each candidate period is scored on its first four multiples (a comb), so
 * the true beat, which lines up at 1, 2, 3 and 4 beats, beats a 1.5-beat or half-beat lag.
 */
export function tempoOf(notes: Note[], duration: number): number | null {
  if (notes.length < 8) return null;
  const res = 0.01;
  const len = Math.ceil(duration / res) + 1;
  const train = new Float32Array(len);
  for (const n of notes) train[Math.min(len - 1, Math.round(n.t / res))] += (n.vel / 127) * (n.midi === 42 ? 0.35 : 1);
  // Smooth by +-1 step so hits a frame apart still line up.
  const sm = train.map((v, i) => v + 0.5 * ((train[i - 1] ?? 0) + (train[i + 1] ?? 0)));
  const ac = (lag: number) => {
    let s = 0;
    for (let i = 0; i + lag < len; i++) s += sm[i] * sm[i + lag];
    return s / (len - lag);
  };
  const score = (lag: number) => {
    let s = 0;
    for (let m = 1; m <= 4 && m * lag < len; m++) s += ac(m * lag);
    // Mild preference for 90-140 BPM, where most songs sit.
    const bpm = 60 / (lag * res);
    return s * (1 + 0.15 * Math.exp(-(((bpm - 115) / 40) ** 2)));
  };
  let best = 0;
  let bestLag = 0;
  for (let lag = Math.round(60 / 190 / res); lag <= Math.round(60 / 60 / res); lag++) {
    const s = score(lag);
    if (s > best) [best, bestLag] = [s, lag];
  }
  if (!bestLag) return null;
  // Between grid steps: the peak of a parabola through the best lag and its neighbours.
  const [a, b, c] = [score(bestLag - 1), best, score(bestLag + 1)];
  const shift = a - 2 * b + c < 0 ? Math.max(-0.5, Math.min(0.5, (0.5 * (a - c)) / (a - 2 * b + c))) : 0;
  return Math.round((60 / ((bestLag + shift) * res)) * 10) / 10;
}

// ------------------------------------------------------------------ WAV

export function encodeWav(channels: Float32Array[], sampleRate: number): ArrayBuffer {
  const len = channels[0].length;
  const nc = channels.length;
  // Normalise to -1 dBFS so a quiet stem (e.g. beats only) is still loud enough.
  let peak = 0;
  for (const c of channels) for (let i = 0; i < len; i++) peak = Math.max(peak, Math.abs(c[i]));
  const gain = peak > 0 ? Math.min(4, 0.89 / peak) : 1;
  const buf = new ArrayBuffer(44 + len * nc * 2);
  const v = new DataView(buf);
  const str = (o: number, s: string) => [...s].forEach((ch, i) => v.setUint8(o + i, ch.charCodeAt(0)));
  str(0, "RIFF");
  v.setUint32(4, 36 + len * nc * 2, true);
  str(8, "WAVE");
  str(12, "fmt ");
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, nc, true);
  v.setUint32(24, sampleRate, true);
  v.setUint32(28, sampleRate * nc * 2, true);
  v.setUint16(32, nc * 2, true);
  v.setUint16(34, 16, true);
  str(36, "data");
  v.setUint32(40, len * nc * 2, true);
  let o = 44;
  for (let i = 0; i < len; i++)
    for (let c = 0; c < nc; c++) {
      const s = Math.max(-1, Math.min(1, channels[c][i] * gain));
      v.setInt16(o, s < 0 ? s * 0x8000 : s * 0x7fff, true);
      o += 2;
    }
  return buf;
}
