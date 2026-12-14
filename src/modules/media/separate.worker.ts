// Runs audio separation and pitch shifting off the main thread. Buffers are transferred, not copied.
import { encodeWav, extractBeats, extractVocals, pitchShift, removeVocals, tempoOf, transcribeDrums, type SepMode } from "./separate";

interface Job {
  id: number;
  mode: SepMode | "orig";
  pitch: number;
  formant: number;
  sampleRate: number;
  channels: Float32Array[];
}

const post = (m: unknown, transfer: Transferable[] = []) => (self as unknown as Worker).postMessage(m, transfer);

self.onmessage = (e: MessageEvent<Job>) => {
  const { id, mode, pitch, formant, sampleRate, channels } = e.data;
  const shifting = pitch !== 0 || formant !== 0;
  const share = shifting ? (mode === "orig" ? 0 : 0.6) : 1;
  const progress = (p: number) => post({ id, progress: p * share });
  try {
    let out =
      mode === "beats"
        ? extractBeats(channels, progress)
        : mode === "novocal"
          ? removeVocals(channels, sampleRate, progress)
          : mode === "vocals"
            ? extractVocals(channels, sampleRate, progress)
            : channels;
    let drums: ReturnType<typeof transcribeDrums> = [];
    let bpm: number | null = null;
    if (mode === "beats") {
      const mono = new Float32Array(out[0].length);
      for (const c of out) for (let i = 0; i < mono.length; i++) mono[i] += c[i] / out.length;
      drums = transcribeDrums(mono, sampleRate);
      bpm = tempoOf(drums, mono.length / sampleRate);
    }
    if (shifting) out = pitchShift(out, pitch, formant, (p) => post({ id, progress: share + p * (1 - share) }));
    const wav = encodeWav(out, sampleRate);
    post({ id, done: true, wav, drums, bpm }, [wav]);
  } catch (err) {
    post({ id, error: err instanceof Error ? err.message : String(err) });
  }
};
