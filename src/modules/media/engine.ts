// Audio sources for the Media visualizer. Each builds a small Web Audio graph that only measures
// the sound (AnalyserNodes); nothing is recorded, stored or sent anywhere.
//
//   source ─┬─ analyser (mono, 4096-point spectrum)
//           ├─ splitter ─ left / right analysers (waveform, stereo image)
//           ├─ high-pass 38 Hz ─ high-shelf +4 dB @ 1.5 kHz ─ K analyser (loudness)
//           └─ speakers (audio files only; live sources would echo)

export type SourceKind = "system" | "mic" | "file";

export interface Engine {
  kind: SourceKind;
  label: string;
  ctx: AudioContext;
  analyser: AnalyserNode;
  left: AnalyserNode;
  right: AnalyserNode;
  kWeighted: AnalyserNode;
  /** Present for files: what plays it (an audio element, or the notes player). */
  media: Transport | null;
  /** Notes files only: the exact MIDI notes sounding right now (the keyboard shows these). */
  notes?: () => number[];
  stop(): void;
}

/** Play/pause/seek for a file source; an HTMLAudioElement fits this shape. */
export interface Transport {
  paused: boolean;
  ended: boolean;
  currentTime: number;
  duration: number;
  play(): Promise<void> | void;
  pause(): void;
  addEventListener(type: "ended", fn: () => void, opts?: { once?: boolean }): void;
}

/** A context created after an await can start suspended (autoplay policy); make sure it runs. */
export async function running(ctx: AudioContext) {
  if (ctx.state !== "running") await ctx.resume().catch(() => {});
}

export function build(ctx: AudioContext, src: AudioNode, mono: boolean) {
  const analyser = new AnalyserNode(ctx, { fftSize: 4096, smoothingTimeConstant: 0.72, minDecibels: -100, maxDecibels: -10 });
  const left = new AnalyserNode(ctx, { fftSize: 2048, smoothingTimeConstant: 0 });
  const right = new AnalyserNode(ctx, { fftSize: 2048, smoothingTimeConstant: 0 });
  const kWeighted = new AnalyserNode(ctx, { fftSize: 2048, smoothingTimeConstant: 0 });
  const hp = new BiquadFilterNode(ctx, { type: "highpass", frequency: 38, Q: 0.5 });
  const shelf = new BiquadFilterNode(ctx, { type: "highshelf", frequency: 1500, gain: 4 });
  src.connect(analyser);
  src.connect(hp).connect(shelf).connect(kWeighted);
  if (mono) {
    src.connect(left);
    src.connect(right);
  } else {
    const split = new ChannelSplitterNode(ctx, { numberOfOutputs: 2 });
    src.connect(split);
    split.connect(left, 0);
    split.connect(right, 1);
  }
  return { analyser, left, right, kWeighted };
}

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** What Windows is playing, through its audio loopback (no screen is captured: the video track is dropped). */
export async function openSystemAudio(): Promise<Engine> {
  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: true });
  } catch (e) {
    throw new Error(`Windows didn't share the system audio (${message(e)}).`);
  }
  stream.getVideoTracks().forEach((t) => {
    t.stop();
    stream.removeTrack(t);
  });
  if (!stream.getAudioTracks().length) throw new Error("Windows didn't provide a system audio stream on this PC.");
  const ctx = new AudioContext({ latencyHint: "interactive" });
  const src = ctx.createMediaStreamSource(stream);
  const nodes = build(ctx, src, false);
  await running(ctx);
  return {
    kind: "system",
    label: "System audio",
    ctx,
    ...nodes,
    media: null,
    stop: () => {
      stream.getTracks().forEach((t) => t.stop());
      void ctx.close();
    },
  };
}

export async function openMicrophone(deviceId?: string): Promise<Engine> {
  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: { deviceId: deviceId ? { exact: deviceId } : undefined, echoCancellation: false, noiseSuppression: false, autoGainControl: false },
    });
  } catch (e) {
    throw new Error(`The microphone isn't available (${message(e)}). Check Windows Settings › Privacy › Microphone.`);
  }
  const track = stream.getAudioTracks()[0];
  const ctx = new AudioContext({ latencyHint: "interactive" });
  const src = ctx.createMediaStreamSource(stream);
  const mono = (track.getSettings().channelCount ?? 1) < 2;
  const nodes = build(ctx, src, mono);
  await running(ctx);
  return {
    kind: "mic",
    label: track.label || "Microphone",
    ctx,
    ...nodes,
    media: null,
    stop: () => {
      stream.getTracks().forEach((t) => t.stop());
      void ctx.close();
    },
  };
}

export const AUDIO_FILE_RE = /\.(mp3|wav|ogg|oga|opus|flac|m4a|aac|webm|mp4)$/i;

export async function openFile(file: File): Promise<Engine> {
  if (!file.type.startsWith("audio/") && !file.type.startsWith("video/") && !AUDIO_FILE_RE.test(file.name)) throw new Error(`${file.name} isn't an audio file.`);
  const url = URL.createObjectURL(file);
  const media = new Audio();
  media.src = url;
  media.preload = "auto";
  const ctx = new AudioContext({ latencyHint: "playback" });
  const src = ctx.createMediaElementSource(media);
  const nodes = build(ctx, src, false);
  src.connect(ctx.destination);
  try {
    await new Promise<void>((resolve, reject) => {
      media.addEventListener("loadedmetadata", () => resolve(), { once: true });
      media.addEventListener("error", () => reject(new Error(`${file.name} can't be played (unsupported format).`)), { once: true });
    });
    await running(ctx);
    await media.play();
  } catch (e) {
    media.pause();
    URL.revokeObjectURL(url);
    void ctx.close();
    throw e;
  }
  return {
    kind: "file",
    label: file.name.replace(/\.[^.]+$/, ""),
    ctx,
    ...nodes,
    media,
    stop: () => {
      media.pause();
      media.removeAttribute("src");
      media.load();
      URL.revokeObjectURL(url);
      void ctx.close();
    },
  };
}

/** Reusable buffers for one frame of analysis. */
export class FrameBuffers {
  freqDb: Float32Array<ArrayBuffer>;
  timeL: Float32Array<ArrayBuffer>;
  timeR: Float32Array<ArrayBuffer>;
  timeK: Float32Array<ArrayBuffer>;
  constructor(e: Engine) {
    this.freqDb = new Float32Array(e.analyser.frequencyBinCount);
    this.timeL = new Float32Array(e.left.fftSize);
    this.timeR = new Float32Array(e.right.fftSize);
    this.timeK = new Float32Array(e.kWeighted.fftSize);
  }
  read(e: Engine) {
    e.analyser.getFloatFrequencyData(this.freqDb);
    e.left.getFloatTimeDomainData(this.timeL);
    e.right.getFloatTimeDomainData(this.timeR);
    e.kWeighted.getFloatTimeDomainData(this.timeK);
    // Silence comes back as -Infinity; keep the maths finite.
    for (let i = 0; i < this.freqDb.length; i++) if (!Number.isFinite(this.freqDb[i])) this.freqDb[i] = -140;
  }
}
