// Plays a notes file (MIDI or ORBIT notes JSON) with a small built-in synth: a piano-like voice for
// melodic channels and synthesized drums for channel 10. The output runs through the same
// analysers as any other source, so the visualizer, tempo/key analysis and keyboard all work.
import { build, running, type Engine, type Transport } from "./engine";
import { backingBeat, DRUM_CH, type Note, type Song } from "./midi";

const LOOKAHEAD = 0.2;
const TICK_MS = 40;

export class SongPlayer extends EventTarget implements Transport {
  readonly ctx: AudioContext;
  readonly master: GainNode;
  readonly song: Song;
  readonly hasDrums: boolean;
  private all: Note[];
  private beat: Note[];
  private beatOn: boolean;
  private offset = 0;
  private startedAt = 0;
  private timer = 0;
  private next = 0;
  private voices = new Set<AudioScheduledSourceNode>();
  private noise: AudioBuffer;
  paused = true;
  ended = false;

  constructor(ctx: AudioContext, song: Song) {
    super();
    this.ctx = ctx;
    this.song = song;
    this.master = new GainNode(ctx, { gain: 0.5 });
    const comp = new DynamicsCompressorNode(ctx, { threshold: -14, ratio: 4 });
    this.master.connect(comp);
    this.out = comp;
    this.hasDrums = song.notes.some((n) => n.ch === DRUM_CH);
    this.beat = backingBeat(song.bpm, song.duration, song.timeSig[0] || 4);
    this.beatOn = !this.hasDrums;
    this.all = this.merge();
    this.noise = new AudioBuffer({ length: ctx.sampleRate, numberOfChannels: 1, sampleRate: ctx.sampleRate });
    const d = this.noise.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  }

  readonly out: AudioNode;

  get duration() {
    return this.song.duration;
  }
  get currentTime() {
    return this.paused ? this.offset : Math.max(0, Math.min(this.duration, this.offset + this.ctx.currentTime - this.startedAt));
  }
  set currentTime(t: number) {
    const was = !this.paused;
    this.halt();
    this.offset = Math.max(0, Math.min(this.duration, t));
    this.ended = false;
    if (was) void this.play();
  }

  /** The generated beat under songs that have no drums of their own. */
  get beatEnabled() {
    return this.beatOn;
  }
  setBeat(on: boolean) {
    const at = this.currentTime;
    const was = !this.paused;
    this.halt();
    this.beatOn = on;
    this.all = this.merge();
    this.offset = at;
    if (was) void this.play();
  }

  private merge() {
    return this.beatOn ? [...this.song.notes, ...this.beat].sort((a, b) => a.t - b.t) : this.song.notes;
  }

  async play() {
    if (!this.paused) return;
    if (this.ended || this.offset >= this.duration) this.offset = 0;
    this.ended = false;
    await running(this.ctx);
    this.paused = false;
    this.startedAt = this.ctx.currentTime + 0.05;
    this.next = lowerBound(this.all, this.offset);
    this.tick();
    this.timer = window.setInterval(() => this.tick(), TICK_MS);
  }

  pause() {
    if (this.paused) return;
    this.halt();
  }

  private halt() {
    if (!this.paused) this.offset = this.currentTime;
    this.paused = true;
    window.clearInterval(this.timer);
    const t = this.ctx.currentTime;
    for (const v of this.voices) {
      try {
        v.stop(t + 0.02);
      } catch {
        // Already stopped.
      }
    }
    this.voices.clear();
  }

  private tick() {
    const pos = this.offset + this.ctx.currentTime - this.startedAt;
    if (pos >= this.duration) {
      this.halt();
      this.offset = this.duration;
      this.ended = true;
      this.dispatchEvent(new Event("ended"));
      return;
    }
    const until = pos + LOOKAHEAD;
    while (this.next < this.all.length && this.all[this.next].t < until) {
      const n = this.all[this.next++];
      if (n.t < pos - 0.05) continue;
      const at = this.startedAt + (n.t - this.offset);
      if (n.ch === DRUM_CH) this.drum(n, at);
      else this.voice(n, at);
    }
  }

  /** MIDI notes sounding now (drums excluded). */
  notes(): number[] {
    if (this.paused && !this.offset) return [];
    const pos = this.currentTime;
    const out: number[] = [];
    const ns = this.song.notes;
    for (let i = Math.min(ns.length, lowerBound(ns, pos + 0.001)) - 1; i >= 0 && ns[i].t > pos - 12; i--) {
      const n = ns[i];
      if (n.ch !== DRUM_CH && n.t <= pos && pos < n.t + n.d) out.push(n.midi);
    }
    return out;
  }

  private track(n: AudioScheduledSourceNode) {
    this.voices.add(n);
    n.onended = () => this.voices.delete(n);
  }

  private voice(n: Note, at: number) {
    const ctx = this.ctx;
    const f = 440 * 2 ** ((n.midi - 69) / 12);
    const len = Math.min(4, Math.max(0.12, n.d));
    const v = (n.vel / 127) * 0.32;
    const env = new GainNode(ctx, { gain: 0 });
    env.gain.setValueAtTime(0, at);
    env.gain.linearRampToValueAtTime(v, at + 0.006);
    env.gain.exponentialRampToValueAtTime(v * 0.35, at + Math.min(0.6, len));
    env.gain.setTargetAtTime(0.0001, at + len, 0.09);
    const lp = new BiquadFilterNode(ctx, { type: "lowpass", frequency: Math.min(10000, f * 7 + 300), Q: 0.4 });
    env.connect(lp).connect(this.master);
    const end = at + len + 0.5;
    [1, 2, 3].forEach((h, i) => {
      const osc = new OscillatorNode(ctx, { type: i === 0 ? "triangle" : "sine", frequency: f * h * (1 + 0.0004 * h * h) });
      const g = new GainNode(ctx, { gain: [1, 0.35, 0.12][i] });
      osc.connect(g).connect(env);
      osc.start(at);
      osc.stop(end);
      this.track(osc);
    });
  }

  private noiseHit(at: number, vel: number, type: BiquadFilterType, freq: number, decay: number) {
    const src = new AudioBufferSourceNode(this.ctx, { buffer: this.noise });
    const f = new BiquadFilterNode(this.ctx, { type, frequency: freq, Q: 0.8 });
    const g = new GainNode(this.ctx, { gain: 0 });
    g.gain.setValueAtTime(vel, at);
    g.gain.exponentialRampToValueAtTime(0.0001, at + decay);
    src.connect(f).connect(g).connect(this.master);
    src.start(at, Math.random() * 0.5);
    src.stop(at + decay + 0.02);
    this.track(src);
  }

  private thump(at: number, vel: number, from: number, to: number, decay: number) {
    const osc = new OscillatorNode(this.ctx, { type: "sine", frequency: from });
    osc.frequency.setValueAtTime(from, at);
    osc.frequency.exponentialRampToValueAtTime(to, at + decay * 0.6);
    const g = new GainNode(this.ctx, { gain: 0 });
    g.gain.setValueAtTime(vel, at);
    g.gain.exponentialRampToValueAtTime(0.0001, at + decay);
    osc.connect(g).connect(this.master);
    osc.start(at);
    osc.stop(at + decay + 0.02);
    this.track(osc);
  }

  /** General MIDI percussion, roughly: kicks, snares, toms, hats, cymbals. */
  private drum(n: Note, at: number) {
    const v = n.vel / 127;
    const m = n.midi;
    if (m === 35 || m === 36) this.thump(at, v * 1.1, 150, 42, 0.32);
    else if (m === 38 || m === 40 || m === 37 || m === 39) {
      this.thump(at, v * 0.4, 220, 160, 0.1);
      this.noiseHit(at, v * 0.55, "bandpass", m === 39 ? 1500 : 2200, m === 39 ? 0.12 : 0.18);
    } else if (m === 42 || m === 44) this.noiseHit(at, v * 0.25, "highpass", 8000, 0.05);
    else if (m === 46) this.noiseHit(at, v * 0.25, "highpass", 7500, 0.28);
    else if (m === 49 || m === 51 || m === 52 || m === 55 || m === 57 || m === 59) this.noiseHit(at, v * 0.22, "highpass", 5500, m === 51 || m === 59 ? 0.35 : 1.1);
    else if (m >= 41 && m <= 50) this.thump(at, v * 0.8, 90 + (m - 41) * 18, 60 + (m - 41) * 10, 0.3);
    else this.noiseHit(at, v * 0.2, "bandpass", 3000, 0.08);
  }

  dispose() {
    this.halt();
  }
}

function lowerBound(ns: Note[], t: number) {
  let lo = 0;
  let hi = ns.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (ns[mid].t < t) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

export async function openSong(song: Song, label: string): Promise<Engine & { player: SongPlayer }> {
  if (!song.notes.length) throw new Error(`${label} has no notes to play.`);
  const ctx = new AudioContext({ latencyHint: "playback" });
  const player = new SongPlayer(ctx, song);
  const nodes = build(ctx, player.out, false);
  player.out.connect(ctx.destination);
  await player.play();
  return {
    kind: "file",
    label: song.name || label,
    ctx,
    ...nodes,
    media: player,
    notes: () => player.notes(),
    player,
    stop: () => {
      player.dispose();
      void ctx.close();
    },
  };
}
