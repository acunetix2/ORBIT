// Turns what the keyboard hears into notes (a "take"), and a take into a chord flow and a printable
// report. Everything stays in memory until you export it.
import { DRUM_CH, type Note, type Song } from "./midi";
import { FIRST_MIDI, KEY_COUNT, keyName } from "./keys";

const ON = 0.5;
const OFF = 0.2;
const MAX_NOTES = 50_000;

export interface Take extends Song {
  startedAt: number;
}

/** Note on/off from the keyboard's per-key levels (0..1), with times relative to the first note. */
export class NoteRecorder {
  private open = new Map<number, { t: number; peak: number }>();
  private t0: number | null = null;
  private wall = 0;
  notes: Note[] = [];
  flow: { t: number; key: string | null; bpm: number | null }[] = [];
  name: string | null = null;

  get empty() {
    return this.notes.length === 0 && this.open.size === 0;
  }

  /** Seconds since the first note. */
  private rel(ms: number) {
    return (ms - (this.t0 ?? ms)) / 1000;
  }

  feed(levels: Float32Array, nowMs: number) {
    for (let i = 0; i < KEY_COUNT; i++) {
      const l = levels[i];
      const o = this.open.get(i);
      if (o) {
        if (l > o.peak) o.peak = l;
        if (l < OFF) this.close(i, nowMs);
      } else if (l >= ON && this.notes.length < MAX_NOTES) {
        if (this.t0 == null) {
          this.t0 = nowMs;
          this.wall = Date.now();
        }
        this.open.set(i, { t: this.rel(nowMs), peak: l });
      }
    }
  }

  private close(i: number, nowMs: number) {
    const o = this.open.get(i)!;
    this.open.delete(i);
    const d = this.rel(nowMs) - o.t;
    if (d < 0.05) return;
    this.notes.push({ t: o.t, d, midi: FIRST_MIDI + i, vel: Math.max(20, Math.min(127, Math.round(o.peak * 127))), ch: 0 });
  }

  /** A drum hit (GM number, ch 10) heard at nowMs. */
  drum(midi: number, vel: number, nowMs: number) {
    if (this.notes.length >= MAX_NOTES) return;
    if (this.t0 == null) {
      this.t0 = nowMs;
      this.wall = Date.now();
    }
    this.notes.push({ t: this.rel(nowMs), d: 0.1, midi, vel: Math.max(20, Math.min(127, Math.round(vel))), ch: DRUM_CH });
  }

  /** Key and tempo as the analyser sees them; kept once a second when something changes. */
  note(key: string | null, bpm: number | null, nowMs: number) {
    if (this.t0 == null) return;
    const t = this.rel(nowMs);
    const last = this.flow[this.flow.length - 1];
    const b = bpm ? Math.round(bpm) : null;
    if (last && (t - last.t < 1 || (last.key === key && last.bpm === b))) return;
    this.flow.push({ t: +t.toFixed(2), key, bpm: b });
  }

  /** The take so far (open notes closed at now). */
  take(nowMs: number): Take | null {
    const notes = [...this.notes];
    for (const [i, o] of this.open) {
      const d = this.rel(nowMs) - o.t;
      if (d >= 0.05) notes.push({ t: o.t, d, midi: FIRST_MIDI + i, vel: Math.round(o.peak * 127), ch: 0 });
    }
    if (!notes.length) return null;
    notes.sort((a, b) => a.t - b.t || a.midi - b.midi);
    const bpms = this.flow.map((f) => f.bpm).filter((b): b is number => !!b);
    return {
      name: this.name,
      startedAt: this.wall,
      bpm: bpms.length ? median(bpms) : 120,
      timeSig: [4, 4],
      duration: notes.reduce((m, n) => Math.max(m, n.t + n.d), 0),
      notes,
      key: mode(this.flow.map((f) => f.key).filter((k): k is string => !!k)),
      flow: [...this.flow],
    };
  }
}

function median(xs: number[]) {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
}

function mode(xs: string[]): string | null {
  const c = new Map<string, number>();
  for (const x of xs) c.set(x, (c.get(x) ?? 0) + 1);
  let best: string | null = null;
  let n = 0;
  for (const [k, v] of c) if (v > n) [best, n] = [k, v];
  return best;
}

// ------------------------------------------------------------------ chords

const PC = ["C", "C♯", "D", "E♭", "E", "F", "F♯", "G", "A♭", "A", "B♭", "B"];

/** Best major/minor triad for a 12-bin pitch-class weight vector, or null when nothing fits. */
export function chordOf(w: number[]): string | null {
  const total = w.reduce((a, b) => a + b, 0);
  if (total <= 0) return null;
  let best: string | null = null;
  let score = 0;
  for (let r = 0; r < 12; r++) {
    for (const [third, suffix] of [
      [4, ""],
      [3, "m"],
    ] as const) {
      const s = w[r] * 1.1 + w[(r + third) % 12] + w[(r + 7) % 12] * 0.9;
      if (s > score) [score, best] = [s, PC[r] + suffix];
    }
  }
  return score / total >= 0.5 ? best : null;
}

/** Pitch-class weights (duration × velocity) of the notes overlapping [a, b). */
export function weights(notes: Note[], a: number, b: number) {
  const w = new Array(12).fill(0);
  for (const n of notes) {
    if (n.ch === DRUM_CH) continue;
    const o = Math.min(b, n.t + n.d) - Math.max(a, n.t);
    if (o > 0) w[n.midi % 12] += o * (n.vel / 127);
  }
  return w;
}

export interface Bar {
  t: number;
  chords: (string | null)[];
}

/** Chord per beat, grouped into bars. */
export function chordFlow(song: Pick<Song, "notes" | "bpm" | "duration" | "timeSig">): Bar[] {
  const beat = 60 / (song.bpm > 0 ? song.bpm : 120);
  const per = song.timeSig[0] || 4;
  const bars: Bar[] = [];
  const melodic = song.notes.filter((n) => n.ch !== DRUM_CH);
  for (let t = 0; t < song.duration && bars.length < 2000; t += beat * per) {
    const chords: (string | null)[] = [];
    for (let b = 0; b < per; b++) chords.push(chordOf(weights(melodic, t + b * beat, t + (b + 1) * beat)));
    bars.push({ t, chords });
  }
  return bars;
}

// ------------------------------------------------------------------ report

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const mmss = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

export function reportHtml(song: Song, when = new Date()): string {
  const melodic = song.notes.filter((n) => n.ch !== DRUM_CH);
  const title = song.name || "Untitled";
  const lo = melodic.reduce((m, n) => Math.min(m, n.midi), 127);
  const hi = melodic.reduce((m, n) => Math.max(m, n.midi), 0);
  const hist = new Array(12).fill(0);
  for (const n of melodic) hist[n.midi % 12] += n.d;
  const histMax = Math.max(...hist, 1e-9);
  const counts = new Map<number, number>();
  for (const n of melodic) counts.set(n.midi, (counts.get(n.midi) ?? 0) + 1);
  const top = [...counts].sort((a, b) => b[1] - a[1]).slice(0, 10);
  const bars = chordFlow(song);

  // Piano roll.
  const pxs = Math.max(6, Math.min(60, 2400 / Math.max(1, song.duration)));
  const rows = melodic.length ? hi - lo + 1 : 1;
  const rh = Math.max(3, Math.min(9, 360 / rows));
  const W = Math.ceil(song.duration * pxs) + 40;
  const H = rows * rh + 20;
  const rects = melodic
    .slice(0, 20000)
    .map((n) => `<rect x="${(40 + n.t * pxs).toFixed(1)}" y="${((hi - n.midi) * rh).toFixed(1)}" width="${Math.max(1.5, n.d * pxs).toFixed(1)}" height="${(rh - 0.6).toFixed(1)}" rx="1" fill="#10b981" fill-opacity="${(0.35 + (n.vel / 127) * 0.65).toFixed(2)}"/>`)
    .join("");
  const cLines: string[] = [];
  for (let m = lo; m <= hi; m++) if (m % 12 === 0) cLines.push(`<line x1="40" x2="${W}" y1="${(hi - m + 1) * rh}" y2="${(hi - m + 1) * rh}" stroke="#ddd"/><text x="2" y="${(hi - m + 1) * rh - 1}" font-size="9" fill="#888">${keyName(m)}</text>`);
  const ticks: string[] = [];
  const step = song.duration > 240 ? 30 : song.duration > 60 ? 10 : 5;
  for (let s = 0; s <= song.duration; s += step) ticks.push(`<text x="${40 + s * pxs}" y="${H - 4}" font-size="9" fill="#888">${mmss(s)}</text>`);

  const stat = (k: string, v: string) => `<div class="s"><div class="k">${k}</div><div class="v">${esc(v)}</div></div>`;
  const flowRows = (song.flow ?? [])
    .slice(0, 400)
    .map((f) => `<tr><td>${mmss(f.t)}</td><td>${esc(f.key ?? "–")}</td><td>${f.bpm ?? "–"}</td></tr>`)
    .join("");
  const barRows = bars
    .map((b, i) => `<tr><td>${i + 1}</td><td>${mmss(b.t)}</td>${b.chords.map((c) => `<td class="c">${c ? esc(c) : "·"}</td>`).join("")}</tr>`)
    .join("");
  const noteRows = melodic
    .slice(0, 3000)
    .map((n) => `<tr><td>${n.t.toFixed(2)}</td><td>${keyName(n.midi)}</td><td>${n.midi}</td><td>${n.d.toFixed(2)}</td><td>${n.vel}</td></tr>`)
    .join("");

  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>${esc(title)} · notes</title>
<style>
body{font:14px/1.5 system-ui,Segoe UI,sans-serif;color:#1b1f1d;max-width:1100px;margin:32px auto;padding:0 20px}
h1{font-size:24px;margin:0}h2{font-size:16px;margin:28px 0 8px}.m{color:#6b7280;font-size:12px}
.g{display:grid;grid-template-columns:repeat(auto-fit,minmax(140px,1fr));gap:10px;margin-top:16px}
.s{border:1px solid #e5e7eb;border-radius:10px;padding:10px}.k{font-size:11px;color:#6b7280;text-transform:uppercase;letter-spacing:.04em}.v{font-size:18px;font-weight:600}
table{border-collapse:collapse;width:100%;font-size:12px}td,th{border-bottom:1px solid #eee;padding:4px 6px;text-align:left;font-variant-numeric:tabular-nums}
td.c{font-weight:600}.roll{overflow-x:auto;border:1px solid #e5e7eb;border-radius:10px;padding:8px}
.h{display:flex;gap:6px;align-items:flex-end;height:110px}.h div{flex:1;text-align:center;font-size:11px}.h span{display:block;background:#10b981;border-radius:4px 4px 0 0}
.scroll{max-height:420px;overflow:auto}@media print{.scroll{max-height:none}}
</style></head><body>
<h1>${esc(title)}</h1>
<div class="m">Notes heard by ORBIT · ${esc(when.toLocaleString())}. Notes are estimated from the sound and may include harmonics or miss quiet parts.</div>
<div class="g">${stat("Length", mmss(song.duration))}${stat("Key", song.key ?? "–")}${stat("Tempo", `${Math.round(song.bpm)} BPM`)}${stat("Notes", String(melodic.length))}${stat("Range", melodic.length ? `${keyName(lo)} – ${keyName(hi)}` : "–")}${stat("Bars", String(bars.length))}</div>
<h2>Piano roll</h2><div class="roll"><svg width="${W}" height="${H}" xmlns="http://www.w3.org/2000/svg">${cLines.join("")}${rects}${ticks.join("")}</svg></div>
<h2>Notes used</h2><div class="h">${hist.map((v, i) => `<div><span style="height:${Math.round((v / histMax) * 90)}px"></span>${PC[i]}</div>`).join("")}</div>
<p class="m">Most played: ${top.map(([m, c]) => `${keyName(m)} (${c})`).join(", ") || "–"}</p>
<h2>Chord flow</h2><div class="scroll"><table><tr><th>Bar</th><th>Time</th>${Array.from({ length: song.timeSig[0] || 4 }, (_, i) => `<th>Beat ${i + 1}</th>`).join("")}</tr>${barRows}</table></div>
${flowRows ? `<h2>Key and tempo over time</h2><div class="scroll"><table><tr><th>Time</th><th>Key</th><th>BPM</th></tr>${flowRows}</table></div>` : ""}
<h2>All notes</h2><div class="scroll"><table><tr><th>Start (s)</th><th>Note</th><th>MIDI</th><th>Length (s)</th><th>Velocity</th></tr>${noteRows}</table></div>
${melodic.length > 3000 ? `<p class="m">First 3,000 of ${melodic.length} notes shown. Export MIDI for all of them.</p>` : ""}
</body></html>`;
}

export function toBase64(bytes: Uint8Array) {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
