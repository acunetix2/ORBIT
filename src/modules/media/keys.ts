// Piano keyboard model and a light-weight note detector for the Media keyboard.
// The detector picks spectral peaks, snaps them to equal-tempered notes and damps peaks that are
// just overtones of a lower note. It is a visual estimate, not a transcription.

export const FIRST_MIDI = 21; // A0
export const LAST_MIDI = 108; // C8
export const KEY_COUNT = LAST_MIDI - FIRST_MIDI + 1; // 88

const BLACK = new Set([1, 3, 6, 8, 10]);
export const isBlack = (midi: number) => BLACK.has(((midi % 12) + 12) % 12);
export const WHITE_COUNT = Array.from({ length: KEY_COUNT }, (_, i) => FIRST_MIDI + i).filter((m) => !isBlack(m)).length; // 52

/** Black keys sit off-centre over the gap, as on a real piano (fraction of the black key width). */
const BLACK_SHIFT: Record<number, number> = { 1: -0.12, 3: 0.12, 6: -0.15, 8: 0, 10: 0.15 };

export interface KeyRect {
  midi: number;
  black: boolean;
  x: number;
  w: number;
  h: number;
}

/** Key rectangles for a keyboard `width` × `height` pixels (white keys first, then black on top). */
export function layout(width: number, height: number): KeyRect[] {
  const ww = width / WHITE_COUNT;
  const bw = ww * 0.58;
  const bh = height * 0.62;
  const whites: KeyRect[] = [];
  const blacks: KeyRect[] = [];
  let wi = 0;
  for (let m = FIRST_MIDI; m <= LAST_MIDI; m++) {
    if (isBlack(m)) {
      const cx = wi * ww + BLACK_SHIFT[m % 12] * bw;
      blacks.push({ midi: m, black: true, x: cx - bw / 2, w: bw, h: bh });
    } else {
      whites.push({ midi: m, black: false, x: wi * ww, w: ww, h: height });
      wi++;
    }
  }
  return [...whites, ...blacks];
}

interface Peak {
  midi: number;
  db: number;
  sal: number;
}

// Overtones 2-6 of a note land this many semitones above it.
const OVERTONES = [12, 19, 24, 28, 31];

/**
 * How strongly each of the 88 keys sounds in this spectrum, 0..1, written into `out`.
 * `freqDb` is an AnalyserNode dB spectrum; `binHz` the width of one bin.
 */
export function detectKeys(freqDb: ArrayLike<number>, binHz: number, out: Float32Array, opts: { floorDb?: number; rangeDb?: number; maxNotes?: number } = {}) {
  const floorDb = opts.floorDb ?? -78;
  const rangeDb = opts.rangeDb ?? 32;
  const maxNotes = opts.maxNotes ?? 10;
  out.fill(0);
  const lo = Math.max(3, Math.floor(38 / binHz));
  const hi = Math.min(freqDb.length - 4, Math.ceil(4300 / binHz));
  let maxDb = -Infinity;
  for (let i = lo; i <= hi; i++) if (freqDb[i] > maxDb) maxDb = freqDb[i];
  if (maxDb < floorDb) return out;

  const peaks: Peak[] = [];
  for (let i = lo; i <= hi; i++) {
    const v = freqDb[i];
    if (v < floorDb || v < maxDb - rangeDb) continue;
    if (!(v > freqDb[i - 1] && v >= freqDb[i + 1] && v > freqDb[i - 2] && v >= freqDb[i + 2])) continue;
    // Must stand out from its surroundings, so broadband noise doesn't light keys.
    const w = Math.max(4, Math.round(i * 0.06));
    let floor = Infinity;
    for (let j = Math.max(0, i - w); j <= Math.min(freqDb.length - 1, i + w); j++) if (freqDb[j] < floor) floor = freqDb[j];
    if (v - floor < 9) continue;
    const a = freqDb[i - 1];
    const c = freqDb[i + 1];
    const den = a - 2 * v + c;
    const off = den === 0 ? 0 : Math.max(-0.5, Math.min(0.5, (0.5 * (a - c)) / den));
    const hz = (i + off) * binHz;
    const midiF = 69 + 12 * Math.log2(hz / 440);
    const midi = Math.round(midiF);
    if (Math.abs(midiF - midi) > 0.4 || midi < FIRST_MIDI || midi > LAST_MIDI) continue;
    const sal = Math.min(1, (v - (maxDb - rangeDb)) / rangeDb);
    const same = peaks.find((p) => p.midi === midi);
    if (same) {
      if (sal > same.sal) Object.assign(same, { db: v, sal });
    } else peaks.push({ midi, db: v, sal });
  }

  peaks.sort((p, q) => p.midi - q.midi);
  for (const p of peaks) {
    for (const q of peaks) {
      if (q.midi >= p.midi) break;
      if (OVERTONES.includes(p.midi - q.midi) && q.sal >= p.sal * 0.45) {
        p.sal *= 0.3;
        break;
      }
    }
  }
  peaks.sort((p, q) => q.sal - p.sal);
  for (const p of peaks.slice(0, maxNotes)) if (p.sal > 0.15) out[p.midi - FIRST_MIDI] = p.sal;
  return out;
}

export const NAMES = ["C", "C♯", "D", "D♯", "E", "F", "F♯", "G", "G♯", "A", "A♯", "B"];
export const keyName = (midi: number) => `${NAMES[midi % 12]}${Math.floor(midi / 12) - 1}`;
