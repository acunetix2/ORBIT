// Decode an audio file and process it in a worker: a version (beats only, no vocals, vocals only, or
// the original) with an optional pitch / voice change. Results are cached per file for the session;
// nothing is uploaded.
import type { Note } from "./midi";
import type { SepMode } from "./separate";
import SepWorker from "./separate.worker?worker&inline";

export interface Stem {
  file: File;
  drums: Note[];
  bpm: number | null;
}

export interface StemJob {
  mode: SepMode | "orig";
  /** Semitones. */
  pitch: number;
  /** Formant shift in semitones (equal to pitch for a plain key change). */
  formant: number;
}

const MAX_SECONDS = 12 * 60;
const LABEL: Record<StemJob["mode"], string> = { orig: "", beats: "beats only", novocal: "no vocals", vocals: "vocals only" };
const cache = new WeakMap<File, Map<string, Promise<Stem>>>();
let worker: Worker | null = null;
let seq = 0;

export function separate(file: File, job: StemJob, onProgress?: (p: number) => void): Promise<Stem> {
  let per = cache.get(file);
  if (!per) cache.set(file, (per = new Map()));
  const key = `${job.mode}|${job.pitch}|${job.formant}`;
  const hit = per.get(key);
  if (hit) return hit;
  const p = run(file, job, onProgress);
  per.set(key, p);
  p.catch(() => per!.delete(key));
  return p;
}

const sign = (n: number) => (n > 0 ? `+${n}` : String(n));

async function run(file: File, job: StemJob, onProgress?: (p: number) => void): Promise<Stem> {
  const ctx = new OfflineAudioContext(2, 1, 44100);
  let buf: AudioBuffer;
  try {
    buf = await ctx.decodeAudioData(await file.arrayBuffer());
  } catch {
    throw new Error(`${file.name} can't be decoded for separation.`);
  }
  if (buf.duration > MAX_SECONDS) throw new Error("Works on songs up to 12 minutes.");
  const channels = Array.from({ length: Math.min(2, buf.numberOfChannels) }, (_, c) => buf.getChannelData(c).slice());
  worker ??= new SepWorker();
  const w = worker;
  const id = ++seq;
  return new Promise<Stem>((resolve, reject) => {
    const on = (e: MessageEvent) => {
      const m = e.data as { id: number; progress?: number; done?: boolean; wav?: ArrayBuffer; drums?: Note[]; bpm?: number | null; error?: string };
      if (m.id !== id) return;
      if (m.progress != null) return onProgress?.(m.progress);
      w.removeEventListener("message", on);
      if (m.error) return reject(new Error(m.error));
      const base = file.name.replace(/\.[^.]+$/, "");
      const tags = [LABEL[job.mode], job.pitch || job.formant ? `pitch ${sign(job.pitch)}` : ""].filter(Boolean).join(", ");
      resolve({ file: new File([m.wav!], `${base}${tags ? ` (${tags})` : ""}.wav`, { type: "audio/wav" }), drums: m.drums ?? [], bpm: m.bpm ?? null });
    };
    w.addEventListener("message", on);
    w.postMessage({ id, ...job, sampleRate: buf.sampleRate, channels }, channels.map((c) => c.buffer));
  });
}
