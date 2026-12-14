// Media: see and analyse sound. A live visualizer for what the PC is playing, the microphone or
// an audio file; tempo, key, loudness, pitch and sound type; what Windows says is playing (with
// play/pause/skip); and which apps are making sound right now.
import { AudioLines, AudioWaveform, Hand, MonitorPlay, Disc3, Download, Drum, FileAudio, Gauge, Maximize, Mic, Minimize, Minus, Music2, Pause, Play, Plus, Radio, Repeat, Shuffle, SkipBack, SkipForward, Speaker, Square, Volume2, VolumeX, Waves } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { api } from "@/shared/api";
import { useAsync, useTick, type AsyncState } from "@/shared/hooks";
import { useToast } from "@/shared/overlays";
import { Page } from "@/shared/Page";
import type { ArtworkResult, MediaSession, SoundSource } from "@/shared/types";
import { Badge, Button, Callout, Card, CardHeader, EmptyState, PageHeader, Provenance, Select, Tabs, cx } from "@/shared/ui";
import { Analyzer, BANDS, formatHz, noteOf, type AnalysisSnapshot, type SoundKind } from "./analysis";
import { AUDIO_FILE_RE, openFile, openMicrophone, openSystemAudio, type Engine, type SourceKind, type Transport } from "./engine";
import { parseMidi, parseNotesJson } from "./midi";
import { NoteRecorder, type Take } from "./notes";
import { openSong, SongPlayer } from "./synth";
import { TakeExport } from "./Takes";
import { listenForDrums } from "./drums";
import { startGestures, type Gesture } from "./gestures";
import { parseStyle, PRESETS, swatch, type WaveEdge, type WavePreset, type WaveStyle } from "./waveColors";
import { separate, type Stem, type StemJob } from "./stems";
import { VOICES, type SepMode, type Voice } from "./separate";
import { toBase64 } from "./notes";
import { Visualizer, type VisMode } from "./Visualizer";
import { HearingCard } from "./HearingCard";
import { LyricsCard } from "./Lyrics";
import { PianoCard } from "./Piano";
import { useSettings } from "@/app-shell/settings";

const MODES: { id: VisMode; label: string }[] = [
  { id: "orbit", label: "Orbit" },
  { id: "spectrum", label: "Spectrum" },
  { id: "wave", label: "Waveform" },
  { id: "spectrogram", label: "Spectrogram" },
  { id: "stereo", label: "Stereo" },
];

const KIND_LABEL: Record<SoundKind, string> = {
  silence: "Silence",
  music: "Music",
  speech: "Speech",
  noise: "Noise / ambient",
};
const KIND_ICON: Record<SoundKind, typeof Music2> = {
  silence: VolumeX,
  music: Music2,
  speech: Mic,
  noise: Waves,
};

/** Notes files: MIDI, karaoke MIDI and ORBIT notes JSON. */
const NOTES_FILE_RE = /\.(mid|midi|kar|json)$/i;

async function openAny(file: File): Promise<Engine> {
  if (!NOTES_FILE_RE.test(file.name)) return openFile(file);
  if (file.size > 20 << 20) throw new Error(`${file.name} is too large for a notes file.`);
  const label = file.name.replace(/\.[^.]+$/, "").replace(/\.orbit-notes$/, "");
  let song;
  try {
    song = /\.json$/i.test(file.name) ? parseNotesJson(await file.text()) : parseMidi(await file.arrayBuffer());
  } catch (e) {
    throw new Error(`${file.name} can't be read (${e instanceof Error ? e.message : String(e)}).`);
  }
  return openSong(song, label);
}

const mmss = (s: number | null | undefined) => {
  if (s == null || !Number.isFinite(s)) return "–:––";
  const m = Math.floor(s / 60);
  return `${m}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
};

export default function MediaPage() {
  const toast = useToast();
  const analyzer = useMemo(() => new Analyzer(), []);
  const np = useAsync(() => api.mediaNowPlaying(), [], 2500);
  const [engine, setEngine] = useState<Engine | null>(null);
  const [starting, setStarting] = useState<SourceKind | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [mode, setMode] = useState<VisMode>("orbit");
  const [sensitivity, setSensitivity] = useState(1.2);
  const [snap, setSnap] = useState<AnalysisSnapshot>(Analyzer.empty());
  const [full, setFull] = useState(false);
  const [dragging, setDragging] = useState(false);
  const stage = useRef<HTMLDivElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const engineRef = useRef<Engine | null>(null);

  const stop = useCallback(() => {
    engineRef.current?.stop();
    engineRef.current = null;
    setEngine(null);
    analyzer.reset();
    setSnap(Analyzer.empty());
  }, [analyzer]);

  // The audio file you opened (not a separated version of it), for Original / No vocals / Beats only.
  const [source, setSource] = useState<File | null>(null);
  const [look, setLook] = useState<Look>(PLAIN);

  const start = useCallback(
    async (kind: SourceKind, file?: File, keepSource = false) => {
      setError(null);
      if (!keepSource) {
        setSource(kind === "file" && file && !NOTES_FILE_RE.test(file.name) ? file : null);
        setLook(PLAIN);
      }
      setStarting(kind);
      try {
        const e = kind === "system" ? await openSystemAudio() : kind === "mic" ? await openMicrophone() : await openAny(file!);
        engineRef.current?.stop();
        analyzer.reset();
        engineRef.current = e;
        setEngine(e);
        e.media?.addEventListener("ended", () => setSnap((s) => ({ ...s })));
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        setStarting(null);
      }
    },
    [analyzer],
  );

  // Notes heard, per song: a new take starts when the source or the song changes.
  const rec = useRef(new NoteRecorder());
  const [takes, setTakes] = useState<Take[]>([]);
  const songTitle = engine?.kind === "file" ? engine.label : np.data?.[0]?.title ? [np.data[0].artist, np.data[0].title].filter(Boolean).join(" - ") : null;
  const newTake = useCallback(() => {
    const t = rec.current.take(performance.now());
    if (t) setTakes((xs) => [t, ...xs].slice(0, 5));
    rec.current = new NoteRecorder();
  }, []);
  useEffect(() => {
    if (!rec.current.empty) newTake();
    rec.current.name = songTitle;
  }, [songTitle, engine, newTake]);
  const getRec = useCallback(() => rec.current, []);
  const [selectTake, setSelectTake] = useState<number | null>(null);
  const addTake = useCallback((t: Take) => {
    setTakes((xs) => [t, ...xs].slice(0, 5));
    setSelectTake(t.startedAt);
  }, []);

  // Drum hits go into the take too (notes files already carry their exact drums, so not for those).
  useEffect(() => {
    if (!engine || engine.notes) return;
    const media = engine.media;
    return listenForDrums(engine, (h, now) => rec.current.drum(h.midi, h.vel, now), () => !media || (!media.paused && !media.ended));
  }, [engine]);

  // Release the microphone / loopback as soon as you leave the page.
  useEffect(() => () => engineRef.current?.stop(), []);

  // Listen to system audio as soon as the page opens (Settings key media.autoListen). Only system
  // audio starts by itself; the microphone always waits for a click.
  const { get: getSetting, set: setSettingValue } = useSettings();
  const autoListen = getSetting<boolean>("media.autoListen", true);
  const autoTried = useRef(false);
  useEffect(() => {
    if (!autoListen || autoTried.current || engineRef.current) return;
    autoTried.current = true;
    void start("system");
  }, [autoListen, start]);

  // Numbers on the page refresh ~7 times a second; the canvas runs at full frame rate.
  useEffect(() => {
    if (!engine) return;
    const id = window.setInterval(() => {
      const s = analyzer.snapshot;
      setSnap({ ...s });
      rec.current.note(s.key, s.bpm, performance.now());
    }, 140);
    return () => window.clearInterval(id);
  }, [engine, analyzer]);

  useEffect(() => {
    const on = () => setFull(document.fullscreenElement === stage.current);
    document.addEventListener("fullscreenchange", on);
    return () => document.removeEventListener("fullscreenchange", on);
  }, []);
  const toggleFull = () => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void stage.current?.requestFullscreen().catch(() => toast("info", "Full screen isn't available right now."));
  };

  const pickFile = (files: FileList | null) => {
    const f = files?.[0];
    if (!f) return;
    if (!AUDIO_FILE_RE.test(f.name) && !NOTES_FILE_RE.test(f.name) && !f.type.startsWith("audio/") && !f.type.startsWith("video/")) {
      setError(`${f.name} isn't an audio or notes file.`);
      return;
    }
    void start("file", f);
  };

  return (
    <Page>
      <PageHeader icon={AudioLines} title="Media" description="Visualize and measure sound." />

      <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_360px]">
        {/* ------------------------------------------------ visualizer + lyrics */}
        <div className="flex min-w-0 flex-col gap-4">
          <Card className="flex flex-col overflow-hidden">
            <div className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-3">
              <SourceButton icon={Speaker} label="System audio" active={engine?.kind === "system"} busy={starting === "system"} onClick={() => void start("system")} />
              <SourceButton icon={Mic} label="Microphone" active={engine?.kind === "mic"} busy={starting === "mic"} onClick={() => void start("mic")} />
              <SourceButton icon={FileAudio} label="File" active={engine?.kind === "file"} busy={starting === "file"} onClick={() => fileInput.current?.click()} />
              <input ref={fileInput} type="file" accept="audio/*,video/mp4,video/webm,.flac,.m4a,.opus,.mid,.midi,.kar,.json" className="hidden" onChange={(e) => (pickFile(e.target.files), (e.target.value = ""))} />
              <div className="flex-1" />
              {engine && (
                <Button variant="ghost" icon={Square} onClick={stop}>
                  Stop
                </Button>
              )}
            </div>

            <div
              ref={stage}
              data-dropzone
              className={cx("relative bg-[#070b09]", full ? "h-screen w-screen" : "h-[clamp(360px,58vh,600px)]")}
              onDragOver={(e) => {
                e.preventDefault();
                setDragging(true);
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDragging(false);
                pickFile(e.dataTransfer.files);
              }}
            >
              <Visualizer engine={engine} analyzer={analyzer} mode={mode} sensitivity={sensitivity} className="absolute inset-0 size-full" />

              {!engine && (
                <div className="absolute inset-0 grid place-items-center p-6">
                  <div className="max-w-md rounded-2xl border border-line/70 bg-bg/70 p-5 text-center backdrop-blur-sm">
                    <div className="font-display text-base font-semibold text-fg">Pick something to listen to</div>
                    <p className="mt-1 text-xs text-fg-muted">
                      <b className="text-fg">System audio</b> visualizes whatever is playing (Spotify, YouTube, games). <b className="text-fg">Microphone</b> shows sounds around you. Or drop an audio, MIDI or notes file
                      here.
                    </p>
                    <div className="mt-4 flex flex-wrap justify-center gap-2">
                      <Button variant="primary" icon={Speaker} busy={starting === "system"} onClick={() => void start("system")}>
                        Listen to system audio
                      </Button>
                      <Button variant="secondary" icon={Mic} busy={starting === "mic"} onClick={() => void start("mic")}>
                        Microphone
                      </Button>
                    </div>
                  </div>
                </div>
              )}
              {dragging && (
                <div className="pointer-events-none absolute inset-3 grid place-items-center rounded-xl border-2 border-dashed border-accent/70 bg-accent/5 text-sm font-medium text-accent">
                  Drop an audio, MIDI or notes file
                </div>
              )}

              {engine && (
                <div className={cx("pointer-events-none absolute left-3 flex flex-wrap items-center gap-1.5", engine.media ? "bottom-16" : "bottom-3")}>
                  <span className="flex items-center gap-1.5 rounded-full bg-black/55 px-2.5 py-1 text-[11px] text-white">
                    <span className="size-1.5 animate-pulse rounded-full bg-accent" />
                    {engine.kind === "system" ? "Listening to system audio" : engine.kind === "mic" ? `Microphone · ${engine.label}` : engine.label}
                  </span>
                  {snap.bpm && <span className="tabular rounded-full bg-black/55 px-2.5 py-1 text-[11px] text-white">{Math.round(snap.bpm)} BPM</span>}
                  {snap.key && <span className="rounded-full bg-black/55 px-2.5 py-1 text-[11px] text-white">{snap.key}</span>}
                </div>
              )}

              <div className="absolute top-3 right-3 flex items-center gap-1.5">
                <div className="rounded-lg bg-black/45 backdrop-blur-sm">
                  <Tabs value={mode} onChange={setMode} tabs={MODES} />
                </div>
                <button
                  onClick={toggleFull}
                  className="grid size-9 place-items-center rounded-lg bg-black/45 text-white/80 backdrop-blur-sm hover:text-white"
                  title={full ? "Exit full screen (Esc)" : "Full screen"}
                  aria-label={full ? "Exit full screen" : "Full screen"}
                >
                  {full ? <Minimize className="size-4" /> : <Maximize className="size-4" />}
                </button>
              </div>

              {engine?.media && <FileTransport media={engine.media} />}
            </div>

            {source && engine?.kind === "file" && (
              <StemBar
                source={source}
                look={look}
                onPlay={async (l, stem) => {
                  setLook(l);
                  const was = engineRef.current?.media;
                  const at = was && !was.ended && was.currentTime < was.duration - 1 ? was.currentTime : 0;
                  await start("file", stem?.file ?? source, true);
                  const media = engineRef.current?.media;
                  if (media && at > 0) media.currentTime = at;
                }}
                onBeatTake={addTake}
              />
            )}

            <div className="flex flex-wrap items-center gap-x-5 gap-y-2 px-4 py-3 text-xs text-fg-muted">
              <label className="flex items-center gap-2">
                Sensitivity
                <input type="range" min={0.5} max={3} step={0.1} value={sensitivity} onChange={(e) => setSensitivity(Number(e.target.value))} className="w-32 accent-[var(--color-accent)]" aria-label="Sensitivity" />
                <span className="tabular w-8 text-fg">{sensitivity.toFixed(1)}×</span>
              </label>
              <label className="flex items-center gap-2">
                <input type="checkbox" checked={autoListen} onChange={(e) => void setSettingValue("media.autoListen", e.target.checked)} className="accent-[var(--color-accent)]" />
                Listen automatically
              </label>
            </div>
            {error && (
              <div className="px-4 pb-4">
                <Callout tone="high" title="Couldn't start.">
                  {error}
                </Callout>
              </div>
            )}
          </Card>
          <LyricsCard session={np.data?.[0] ?? null} />
        </div>

        {/* ------------------------------------------------ right column */}
        <div className="flex min-w-0 flex-col gap-4">
          <NowPlaying np={np} />
          <GestureCard session={np.data?.[0] ?? null} engine={engine} onDone={() => window.setTimeout(() => void np.reload(), 450)} />
          <BeyondCard />
          <SoundSourcesCard />
          <HearingCard />
        </div>
      </div>

      <PianoCard engine={engine} recorder={getRec} actions={<TakeExport recorder={getRec} takes={takes} onNew={newTake} select={selectTake} />} />

      {/* ------------------------------------------------ analysis */}
      <div className="mt-4 grid grid-cols-2 gap-3 md:grid-cols-3 2xl:grid-cols-6">
        <Tile
          icon={Disc3}
          label="Tempo"
          value={snap.bpm ? `${Math.round(snap.bpm)}` : "–"}
          unit={snap.bpm ? "BPM" : ""}
          sub={snap.bpm ? `beat clarity ${Math.round(snap.beatStrength * 100)}%` : snap.active ? "needs a steady beat" : "not listening"}
        >
          <BeatDot at={snap.lastBeatAt} />
        </Tile>
        <Tile icon={Music2} label="Musical key" value={snap.key ?? "–"} sub={snap.key ? `confidence ${Math.round(snap.keyConfidence * 100)}%` : snap.active ? "listening for harmony…" : "not listening"} />
        <Tile
          icon={Gauge}
          label="Loudness"
          value={snap.shortTermLufs != null ? snap.shortTermLufs.toFixed(1) : "–"}
          unit={snap.shortTermLufs != null ? "LUFS" : ""}
          sub={snap.active ? `peak ${snap.peakDb > -100 ? snap.peakDb.toFixed(1) : "–"} dBFS${snap.peakDb > -0.3 ? " · clipping" : ""}` : "not listening"}
          tone={snap.peakDb > -0.3 ? "critical" : undefined}
        />
        <PitchTile snap={snap} />
        <Tile
          icon={KIND_ICON[snap.kind]}
          label="Sound type"
          value={snap.active ? KIND_LABEL[snap.kind] : "–"}
          sub={snap.active ? `${Math.round(snap.kindShare * 100)}% of the last 3 s` : "not listening"}
          badge={<Provenance kind="heuristic" />}
        />
        <Tile
          icon={Radio}
          label="Stereo width"
          value={snap.correlation == null ? "–" : snap.correlation > 0.95 ? "Mono" : snap.correlation > 0.6 ? "Narrow" : snap.correlation > 0.2 ? "Wide" : snap.correlation >= 0 ? "Very wide" : "Out of phase"}
          sub={snap.correlation == null ? "not listening" : `correlation ${snap.correlation.toFixed(2)} · ${balanceText(snap.balance)}`}
          tone={snap.correlation != null && snap.correlation < 0 ? "critical" : undefined}
        />
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader icon={AudioWaveform} title="Frequency balance" />
          <div className="px-5 pb-5">
            <div className="flex h-36 items-end gap-2">
              {BANDS.map((b, i) => {
                const v = Math.max(0, Math.min(1, (snap.bands[i] + 100) / 75));
                return (
                  <div key={b.id} className="flex h-full min-w-0 flex-1 flex-col items-center justify-end gap-1.5">
                    <div className="tabular text-[10px] text-fg-subtle">{snap.active ? `${Math.round(snap.bands[i])}` : ""}</div>
                    <div className="relative w-full flex-1 overflow-hidden rounded-md bg-bg-sunken">
                      <div className="absolute inset-x-0 bottom-0 rounded-md bg-gradient-to-t from-accent via-info to-violet transition-[height] duration-150" style={{ height: `${v * 100}%` }} />
                    </div>
                    <div className="truncate text-[11px] text-fg-muted">{b.label}</div>
                    <div className="text-[10px] text-fg-subtle">{b.hi >= 20000 ? `${b.lo / 1000}k+` : `${b.lo >= 1000 ? `${b.lo / 1000}k` : b.lo}–${b.hi >= 1000 ? `${b.hi / 1000}k` : b.hi}`}</div>
                  </div>
                );
              })}
            </div>
            <p className="mt-3 text-xs text-fg-muted">{bandAdvice(snap)}</p>
          </div>
        </Card>
        <Card>
          <CardHeader icon={Gauge} title="Loudness over time" />
          <div className="px-5 pb-5">
            <LoudnessChart points={snap.loudnessHistory} />
            <div className="mt-3 grid grid-cols-3 gap-3 text-xs">
              <Mini label="Momentary" value={snap.momentaryLufs != null ? `${snap.momentaryLufs.toFixed(1)} LUFS` : "–"} />
              <Mini label="Short-term (3 s)" value={snap.shortTermLufs != null ? `${snap.shortTermLufs.toFixed(1)} LUFS` : "–"} />
              <Mini label="Since start" value={snap.integratedLufs != null ? `${snap.integratedLufs.toFixed(1)} LUFS` : "–"} />
            </div>
            <p className="mt-3 text-xs text-fg-subtle">
              K-weighted like broadcast loudness meters (approximate). Streaming services aim for about −14 LUFS. Measured on the signal, before your speaker volume, so it isn't how loud the room is.
            </p>
          </div>
        </Card>
      </div>

      <div className="mt-4">
        <Callout tone="info" title="Private by design.">
          Sound is measured live in memory and never recorded, saved or uploaded. System audio uses Windows' own loopback (ORBIT drops the screen part immediately), and listening stops as soon as you press Stop or leave
          this page.
        </Callout>
      </div>
    </Page>
  );
}

function balanceText(b: number | null) {
  if (b == null) return "";
  if (Math.abs(b) < 0.08) return "centred";
  return `${Math.round(Math.abs(b) * 100)}% ${b > 0 ? "right" : "left"}`;
}

function bandAdvice(s: AnalysisSnapshot): string {
  if (!s.active || s.kind === "silence") return "Start listening to see how the sound's energy spreads from deep bass to airy highs.";
  const [sub, bass, , mid, , , air] = s.bands;
  if (bass - mid > 18) return "Bass-heavy: the low end dominates. Typical of electronic and hip-hop, or a bass boost on your speakers.";
  if (mid - bass > 10) return "Mid-forward: voices and instruments stand out more than the bass. Small laptop speakers often sound like this.";
  if (air < -85 && s.kind !== "speech") return "Little high-frequency content: may be a low-bitrate stream or a muffled recording.";
  if (sub > -60) return "Strong sub-bass: you'll feel it more than hear it on most laptop speakers.";
  return "Balanced: energy is spread fairly evenly across the range.";
}

// ------------------------------------------------------------ pieces

function SourceButton({ icon: Icon, label, active, busy, onClick }: { icon: typeof Mic; label: string; active: boolean; busy: boolean; onClick: () => void }) {
  return (
    <button
      data-source={label}
      onClick={onClick}
      disabled={busy}
      className={cx(
        "flex h-9 items-center gap-2 rounded-lg border px-3 text-[13px] transition-colors",
        active ? "border-accent/50 bg-accent-soft font-medium text-accent" : "border-line bg-bg-sunken text-fg-muted hover:border-line-strong hover:text-fg",
        busy && "opacity-60",
      )}
      aria-pressed={active}
    >
      <Icon className="size-4" />
      {label}
    </button>
  );
}

function Tile({ icon: Icon, label, value, unit, sub, tone, badge, children }: { icon: typeof Mic; label: string; value: string; unit?: string; sub: string; tone?: "critical"; badge?: ReactNode; children?: ReactNode }) {
  return (
    <Card className="relative p-4">
      <div className="flex items-center gap-1.5 text-xs text-fg-muted">
        <Icon className="size-3.5" />
        {label}
        {badge && <span className="ml-auto">{badge}</span>}
      </div>
      <div className={cx("mt-1.5 truncate font-display text-2xl font-semibold tracking-tight", tone === "critical" ? "text-critical" : "text-fg")}>
        {value}
        {unit && <span className="ml-1 text-sm font-medium text-fg-muted">{unit}</span>}
      </div>
      <div className="mt-0.5 truncate text-[11px] text-fg-subtle">{sub}</div>
      {children}
    </Card>
  );
}

function PitchTile({ snap }: { snap: AnalysisSnapshot }) {
  const n = snap.dominant ? noteOf(snap.dominant.hz) : null;
  return (
    <Tile
      icon={AudioLines}
      label="Dominant pitch"
      value={n ? `${n.name}${n.octave}` : "–"}
      sub={snap.dominant && n ? `${formatHz(snap.dominant.hz)} · ${n.cents >= 0 ? "+" : ""}${n.cents} cents` : snap.active ? "no clear tone" : "not listening"}
    >
      {n && (
        <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-bg-sunken" title="How far the strongest tone is from the nearest note">
          <div
            className={cx("h-full rounded-full", Math.abs(n.cents) < 10 ? "bg-accent" : "bg-medium")}
            style={{
              marginLeft: `${50 + Math.min(0, n.cents)}%`,
              width: `${Math.max(2, Math.abs(n.cents))}%`,
            }}
          />
        </div>
      )}
    </Tile>
  );
}

function BeatDot({ at }: { at: number }) {
  const [, force] = useState(0);
  useEffect(() => {
    let raf = 0;
    const loop = () => {
      force((x) => (x + 1) % 1000);
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, []);
  const v = at ? Math.max(0, 1 - (performance.now() - at) / 250) : 0;
  return <span className="absolute top-4 right-4 size-3 rounded-full bg-accent" style={{ opacity: 0.2 + v * 0.8, transform: `scale(${1 + v * 0.6})` }} aria-hidden />;
}

function Mini({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg border border-line bg-bg-sunken px-3 py-2">
      <div className="text-fg-subtle">{label}</div>
      <div className="tabular mt-0.5 font-medium text-fg">{value}</div>
    </div>
  );
}

function LoudnessChart({ points }: { points: { t: number; lufs: number | null }[] }) {
  const W = 600;
  const H = 120;
  const lo = -50;
  const hi = -5;
  const now = points.at(-1)?.t ?? 0;
  const x = (t: number) => W - ((now - t) / 120_000) * W;
  const y = (v: number) => H - ((Math.max(lo, Math.min(hi, v)) - lo) / (hi - lo)) * H;
  let d = "";
  let pen = false;
  for (const p of points) {
    if (p.lufs == null) {
      pen = false;
      continue;
    }
    d += `${pen ? "L" : "M"}${x(p.t).toFixed(1)},${y(p.lufs).toFixed(1)}`;
    pen = true;
  }
  return (
    <div className="relative">
      <svg viewBox={`0 0 ${W} ${H}`} className="h-32 w-full" preserveAspectRatio="none" role="img" aria-label="Short-term loudness over the last two minutes">
        {[-40, -30, -20, -10].map((v) => (
          <line key={v} x1={0} x2={W} y1={y(v)} y2={y(v)} stroke="currentColor" className="text-line" strokeWidth={1} vectorEffect="non-scaling-stroke" />
        ))}
        <line x1={0} x2={W} y1={y(-14)} y2={y(-14)} stroke="var(--color-info)" strokeDasharray="4 4" strokeWidth={1} vectorEffect="non-scaling-stroke" opacity={0.7} />
        {d && <path d={d} fill="none" stroke="var(--color-accent)" strokeWidth={2} vectorEffect="non-scaling-stroke" strokeLinejoin="round" />}
      </svg>
      <div className="pointer-events-none absolute inset-y-0 left-1 flex flex-col justify-between py-0.5 text-[10px] text-fg-subtle">
        <span>−5</span>
        <span>−50 LUFS</span>
      </div>
      <div className="mt-1 flex justify-between text-[10px] text-fg-subtle">
        <span>2 minutes ago</span>
        <span className="text-info">− − −14 LUFS streaming target</span>
        <span>now</span>
      </div>
    </div>
  );
}

function FileTransport({ media }: { media: Transport }) {
  useTick(250);
  const playing = !media.paused && !media.ended;
  return (
    <div className="absolute inset-x-3 bottom-3 flex items-center gap-3 rounded-xl bg-black/55 px-3 py-2 text-white backdrop-blur-sm">
      <button
        onClick={() => (media.paused || media.ended ? void media.play() : media.pause())}
        className="grid size-8 shrink-0 place-items-center rounded-full bg-white/15 hover:bg-white/25"
        aria-label={playing ? "Pause" : "Play"}
      >
        {playing ? <Pause className="size-4" /> : <Play className="size-4" />}
      </button>
      <span className="tabular w-10 text-right text-[11px] text-white/70">{mmss(media.currentTime)}</span>
      <input
        type="range"
        min={0}
        max={Number.isFinite(media.duration) ? media.duration : 0}
        step={0.1}
        value={media.currentTime}
        onChange={(e) => (media.currentTime = Number(e.target.value))}
        className="min-w-0 flex-1 accent-[var(--color-accent)]"
        aria-label="Position"
      />
      <span className="tabular w-10 text-[11px] text-white/70">{mmss(media.duration)}</span>
      {media instanceof SongPlayer && (
        <button
          onClick={() => media.setBeat(!media.beatEnabled)}
          className={cx("shrink-0 rounded-full px-2.5 py-1 text-[11px]", media.beatEnabled ? "bg-accent/80 text-black" : "bg-white/15 hover:bg-white/25")}
          title={media.hasDrums ? "Add a backing beat on top of the file's drums" : "Backing beat at the file's tempo"}
        >
          Beat
        </button>
      )}
    </div>
  );
}

// ------------------------------------------------------------ now playing

function NowPlaying({ np }: { np: AsyncState<MediaSession[]> }) {
  const toast = useToast();
  const now = useTick(1000);
  const [busy, setBusy] = useState<string | null>(null);
  const sessions = np.data ?? [];
  const [pick, setPick] = useState<string | null>(null);
  const s: MediaSession | undefined = sessions.find((x) => x.appId === pick) ?? sessions[0];

  const act = async (action: "play_pause" | "next" | "previous") => {
    if (!s) return;
    setBusy(action);
    try {
      const ok = await api.mediaControl(s.appId, action);
      if (!ok) toast("info", `${s.appName} didn't accept that right now.`);
      window.setTimeout(() => void np.reload(), 450);
    } catch (e) {
      toast("error", e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  };

  // Artist photo (and a cover when Windows has none): online, only after you turn it on.
  const { get: getSetting, set: setSetting } = useSettings();
  const artOnline = getSetting<boolean>("media.artistOnline", false);
  const [art, setArt] = useState<ArtworkResult | null>(null);
  const title = s?.title ?? "";
  const artist = s?.artist ?? "";
  useEffect(() => {
    setArt(null);
    if (!artOnline || (!title && !artist)) return;
    let live = true;
    api
      .artwork({ title, artist })
      .then((r) => live && setArt(r))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [artOnline, title, artist]);
  const cover = s?.artwork ?? art?.cover ?? null;

  let pos = s?.positionSec ?? null;
  if (s && pos != null && s.status === "playing" && s.positionAt) pos = Math.min(s.durationSec ?? Infinity, pos + Math.max(0, (now - Date.parse(s.positionAt)) / 1000));
  const progress = s && pos != null && s.durationSec ? Math.min(1, pos / s.durationSec) : null;

  return (
    <Card className="overflow-hidden">
      <CardHeader icon={Disc3} title="Now playing" />
      {!s ? (
        <div className="px-5 pb-5">
          <EmptyState
            icon={Music2}
            title={np.loading && !np.data ? "Checking…" : "Nothing is playing"}
            body={np.error ? np.error.message : "Play music or a video in any app that shows in the Windows volume flyout (Spotify, browsers, Media Player…) and it appears here."}
          />
        </div>
      ) : (
        <div className="px-5 pb-5">
          <div className="flex gap-4">
            <div className="relative size-24 shrink-0 overflow-hidden rounded-xl border border-line bg-bg-sunken">
              {cover ? (
                <img src={cover} alt="" className="size-full object-cover" />
              ) : (
                <div className="grid size-full place-items-center">
                  <Music2 className="size-8 text-fg-subtle" />
                </div>
              )}
              {s.status === "playing" && (
                <span className="absolute right-1.5 bottom-1.5 flex h-3 items-end gap-[2px]">
                  {[0, 1, 2].map((i) => (
                    <span
                      key={i}
                      className="w-[3px] rounded-sm bg-accent"
                      style={{
                        height: "100%",
                        animation: `orbit-wave 0.9s ${i * 0.15}s ease-in-out infinite`,
                      }}
                    />
                  ))}
                </span>
              )}
            </div>
            <div className="min-w-0 flex-1">
              <div className="truncate font-display text-[15px] font-semibold text-fg" title={s.title}>
                {s.title || "Untitled"}
              </div>
              <div className="mt-0.5 flex min-w-0 items-center gap-2">
                {art?.artistImage && <img src={art.artistImage} alt="" title={art.artist} className="size-7 shrink-0 rounded-full border border-line object-cover" />}
                <span className="truncate text-[13px] text-fg-muted">{s.artist || "Unknown artist"}</span>
                {!artOnline && (s.artist || s.title) && (
                  <button
                    onClick={() => void setSetting("media.artistOnline", true)}
                    className="shrink-0 rounded-full border border-line px-2 py-0.5 text-[11px] text-fg-muted hover:border-accent hover:text-fg"
                    title="Sends the artist and song title to Deezer to fetch the photo and cover"
                  >
                    Show artist photo
                  </button>
                )}
              </div>
              {s.album && <div className="truncate text-xs text-fg-subtle">{s.album}</div>}
              <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                <Badge tone="info">{s.appName}</Badge>
                {s.kind !== "unknown" && <Badge>{s.kind}</Badge>}
                {s.shuffle && <Badge icon={Shuffle}>Shuffle</Badge>}
                {s.repeat && <Badge icon={Repeat}>Repeat {s.repeat}</Badge>}
                {artOnline && (
                  <button onClick={() => void setSetting("media.artistOnline", false)} className="text-[11px] text-fg-subtle hover:text-fg" title="Stop fetching artist photos from Deezer">
                    {art?.source ? `Photo: ${art.source} · ` : ""}Turn off
                  </button>
                )}
              </div>
            </div>
          </div>
          {progress != null && (
            <div className="mt-4">
              <div className="h-1.5 overflow-hidden rounded-full bg-bg-sunken">
                <div className="h-full rounded-full bg-gradient-to-r from-accent to-info transition-[width] duration-1000 ease-linear" style={{ width: `${progress * 100}%` }} />
              </div>
              <div className="tabular mt-1 flex justify-between text-[11px] text-fg-subtle">
                <span>{mmss(pos)}</span>
                <span>{mmss(s.durationSec)}</span>
              </div>
            </div>
          )}
          <div className="mt-3 flex items-center justify-center gap-2">
            <IconBtn label="Previous" icon={SkipBack} disabled={!s.canPrevious || !!busy} onClick={() => void act("previous")} />
            <button
              onClick={() => void act("play_pause")}
              disabled={!s.canPlayPause || !!busy}
              className="grid size-11 place-items-center rounded-full bg-accent text-accent-fg shadow-[0_6px_18px_-8px_var(--color-accent)] transition-transform hover:brightness-110 active:scale-95 disabled:opacity-40"
              aria-label={s.status === "playing" ? "Pause" : "Play"}
            >
              {s.status === "playing" ? <Pause className="size-5" /> : <Play className="ml-0.5 size-5" />}
            </button>
            <IconBtn label="Next" icon={SkipForward} disabled={!s.canNext || !!busy} onClick={() => void act("next")} />
          </div>
          {sessions.length > 1 && (
            <div className="mt-4 border-t border-line pt-3">
              <div className="mb-1.5 text-[11px] text-fg-subtle">Also playing</div>
              <div className="flex flex-wrap gap-1.5">
                {sessions
                  .filter((x) => x.appId !== s.appId)
                  .map((x) => (
                    <button
                      key={x.appId}
                      onClick={() => setPick(x.appId)}
                      className="max-w-full truncate rounded-full border border-line bg-bg-sunken px-2.5 py-1 text-[11px] text-fg-muted hover:text-fg"
                      title={`${x.title} · ${x.appName}`}
                    >
                      {x.appName}: {x.title || "untitled"}
                    </button>
                  ))}
              </div>
            </div>
          )}
        </div>
      )}
    </Card>
  );
}

function IconBtn({ label, icon: Icon, disabled, onClick }: { label: string; icon: typeof Play; disabled: boolean; onClick: () => void }) {
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      title={label}
      className="grid size-9 place-items-center rounded-full text-fg-muted transition-colors hover:bg-panel-2 hover:text-fg disabled:opacity-35"
    >
      <Icon className="size-4.5" />
    </button>
  );
}

// ------------------------------------------------------------ sound sources

function SoundSourcesCard() {
  const src = useAsync(() => api.soundSources(), [], 900);
  const list = (src.data?.sources ?? []).filter((s) => s.active || s.peak > 0.001).slice(0, 8);
  const idle = (src.data?.sources ?? []).filter((s) => !s.active && s.peak <= 0.001);
  const paths = [...new Set((src.data?.sources ?? []).map((s) => s.exePath).filter((p): p is string => !!p))].sort();
  const icons = useAsync(() => (paths.length ? api.fileIcons(paths) : Promise.resolve({} as Record<string, string | null>)), [paths.join("|")]);
  const d = src.data;

  return (
    <Card>
      <CardHeader icon={Volume2} title="Apps making sound" />
      <div className="px-5 pb-5">
        {d && (
          <div className="mb-3 flex items-center gap-3 rounded-lg border border-line bg-bg-sunken px-3 py-2">
            {d.masterMuted ? <VolumeX className="size-4 text-critical" /> : <Volume2 className="size-4 text-fg-muted" />}
            <div className="min-w-0 flex-1">
              <div className="flex justify-between text-[11px] text-fg-muted">
                <span>Speakers</span>
                <span className="tabular">{d.masterMuted ? "muted" : d.masterVolume != null ? `volume ${Math.round(d.masterVolume * 100)}%` : ""}</span>
              </div>
              <LevelBar value={d.masterPeak} />
            </div>
          </div>
        )}
        {src.error && !d ? (
          <p className="text-xs text-fg-muted">{src.error.message}</p>
        ) : !list.length ? (
          <p className="py-3 text-center text-xs text-fg-muted">{src.loading && !d ? "Checking…" : "No app is playing sound right now."}</p>
        ) : (
          <ul className="space-y-2.5">
            {list.map((s) => (
              <SourceRow key={s.pid} s={s} icon={s.exePath ? (icons.data?.[s.exePath] ?? null) : null} />
            ))}
          </ul>
        )}
        {idle.length > 0 && (
          <p className="mt-3 text-[11px] text-fg-subtle">
            Quiet:{" "}
            {idle
              .map((s) => s.name)
              .slice(0, 6)
              .join(", ")}
            {idle.length > 6 ? ` +${idle.length - 6}` : ""}
          </p>
        )}
      </div>
    </Card>
  );
}

function SourceRow({ s, icon }: { s: SoundSource; icon: string | null }) {
  return (
    <li className="flex items-center gap-2.5">
      <div className="grid size-7 shrink-0 place-items-center overflow-hidden rounded-md bg-bg-sunken">
        {icon ? <img src={icon} alt="" className="size-5" /> : s.system ? <Speaker className="size-3.5 text-fg-subtle" /> : <AudioLines className="size-3.5 text-fg-subtle" />}
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex items-center justify-between gap-2 text-[12px]">
          <span className="truncate text-fg">{s.name}</span>
          <span className="tabular shrink-0 text-[11px] text-fg-subtle">{s.muted ? "muted" : `${Math.round(s.volume * 100)}%`}</span>
        </div>
        <LevelBar value={s.muted ? 0 : s.peak} />
      </div>
    </li>
  );
}

function LevelBar({ value }: { value: number }) {
  // Perceptual scale: show peak in dB from −60 to 0.
  const db = value > 0 ? 20 * Math.log10(value) : -100;
  const v = Math.max(0, Math.min(1, (db + 60) / 60));
  return (
    <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-panel-2">
      <div className={cx("h-full rounded-full transition-[width] duration-200", v > 0.95 ? "bg-critical" : v > 0.8 ? "bg-medium" : "bg-accent")} style={{ width: `${v * 100}%` }} />
    </div>
  );
}

// ------------------------------------------------------------ separation

/** What you hear from an audio file: a version of it, a voice preset and a key change. */
interface Look {
  mode: "orig" | SepMode;
  voice: Voice;
  semis: number;
}
const PLAIN: Look = { mode: "orig", voice: "none", semis: 0 };
const jobOf = (l: Look): StemJob => ({ mode: l.mode, pitch: VOICES[l.voice].pitch + l.semis, formant: VOICES[l.voice].formant + l.semis });
const isPlain = (l: Look) => l.mode === "orig" && l.voice === "none" && l.semis === 0;

const STEM_TABS: { id: "orig" | SepMode; label: string }[] = [
  { id: "orig", label: "Original" },
  { id: "novocal", label: "No vocals" },
  { id: "vocals", label: "Vocals only" },
  { id: "beats", label: "Beats only" },
];
const VOICE_TABS: { id: Voice; label: string }[] = [
  { id: "none", label: "Normal" },
  { id: "man", label: "Man" },
  { id: "woman", label: "Woman" },
];

/** Versions, voice and pitch for an audio file, worked out on this PC. */
function StemBar({ source, look, onPlay, onBeatTake }: { source: File; look: Look; onPlay: (l: Look, stem: Stem | null) => Promise<void>; onBeatTake: (t: Take) => void }) {
  const toast = useToast();
  const [busy, setBusy] = useState<{ what: string; p: number } | null>(null);
  const [stem, setStem] = useState<Stem | null>(null);
  useEffect(() => setStem(null), [source]);

  const get = async (job: StemJob, what: string) => {
    setBusy({ what, p: 0 });
    try {
      return await separate(source, job, (p) => setBusy({ what, p }));
    } finally {
      setBusy(null);
    }
  };
  const fail = (e: unknown) => toast("error", e instanceof Error ? e.message : String(e));

  const choose = async (next: Look) => {
    if (busy || (next.mode === look.mode && next.voice === look.voice && next.semis === look.semis)) return;
    const what =
      next.mode !== look.mode
        ? { orig: "Loading", beats: "Separating beats", novocal: "Removing vocals", vocals: "Isolating vocals" }[next.mode]
        : next.voice !== look.voice
          ? "Changing voice"
          : "Changing pitch";
    try {
      const st = isPlain(next) ? null : await get(jobOf(next), what);
      setStem(st);
      await onPlay(next, st);
    } catch (e) {
      fail(e);
    }
  };

  const saveWav = async () => {
    if (!stem) return;
    try {
      const path = await api.exportSave(stem.file.name, toBase64(new Uint8Array(await stem.file.arrayBuffer())), "wav");
      if (path) toast("success", `Saved ${path.split(/[\\/]/).pop()}`);
    } catch (e) {
      fail(e);
    }
  };

  const beatNotes = async () => {
    try {
      const st = await get({ mode: "beats", pitch: 0, formant: 0 }, "Finding the beat");
      if (!st.drums.length) return toast("info", "No clear drum hits in this song.");
      const duration = st.drums.reduce((m, n) => Math.max(m, n.t + n.d), 0);
      const name = `${source.name.replace(/\.[^.]+$/, "")} (beat)`;
      onBeatTake({ name, startedAt: Date.now(), bpm: st.bpm ?? 120, timeSig: [4, 4], duration, notes: st.drums, key: null, flow: [] });
      toast("success", `${st.drums.length} drum hits${st.bpm ? ` · ${Math.round(st.bpm)} BPM` : ""} - export as MIDI or JSON below.`);
    } catch (e) {
      fail(e);
    }
  };

  const step = (d: number) => void choose({ ...look, semis: Math.max(-12, Math.min(12, look.semis + d)) });

  return (
    <div data-stems className="flex flex-col gap-2 border-t border-line px-4 py-3">
      <div className="flex flex-wrap items-center gap-2">
        <Tabs value={look.mode} onChange={(m) => void choose({ ...look, mode: m })} tabs={STEM_TABS} />
        <Tabs value={look.voice} onChange={(v) => void choose({ ...look, voice: v })} tabs={VOICE_TABS} />
        <div className="flex h-9 items-center rounded-lg border border-line bg-bg-sunken" title="Key change in semitones">
          <button onClick={() => step(-1)} disabled={!!busy || look.semis <= -12} className="grid h-full w-8 place-items-center text-fg-muted hover:text-fg disabled:opacity-40" aria-label="Pitch down">
            <Minus className="size-3.5" />
          </button>
          <span className="tabular w-16 text-center text-[13px] text-fg">{look.semis ? `${look.semis > 0 ? "+" : ""}${look.semis} st` : "Pitch"}</span>
          <button onClick={() => step(1)} disabled={!!busy || look.semis >= 12} className="grid h-full w-8 place-items-center text-fg-muted hover:text-fg disabled:opacity-40" aria-label="Pitch up">
            <Plus className="size-3.5" />
          </button>
        </div>
      </div>
      <div className="flex min-h-8 flex-wrap items-center gap-2">
        {busy ? (
          <span className="flex items-center gap-2 text-xs text-fg-muted">
            <span className="h-1.5 w-32 overflow-hidden rounded-full bg-bg-sunken">
              <span className="block h-full bg-accent transition-[width]" style={{ width: `${Math.round(busy.p * 100)}%` }} />
            </span>
            {busy.what} {Math.round(busy.p * 100)}%
          </span>
        ) : (
          <>
            {stem && !isPlain(look) && (
              <Button size="sm" variant="ghost" icon={Download} onClick={() => void saveWav()} title="Save what you hear as a WAV file">
                Save WAV
              </Button>
            )}
            <Button size="sm" variant="ghost" icon={Drum} onClick={() => void beatNotes()} title="Write the song's drum hits as notes (kick, snare, hi-hat) you can export and play back">
              Beat to notes
            </Button>
          </>
        )}
      </div>
    </div>
  );
}

// ------------------------------------------------------------ gestures

const GESTURE_LABEL: Record<Gesture, string> = { "swipe-right": "Next", "swipe-left": "Previous", wave: "Play / pause" };

/** Swipe or wave at the webcam to control playback. The camera is on only while this is switched on. */
function GestureCard({ session, engine, onDone }: { session: MediaSession | null; engine: Engine | null; onDone: () => void }) {
  const toast = useToast();
  const [on, setOn] = useState(false);
  const [last, setLast] = useState<{ g: Gesture; at: number } | null>(null);
  useTick(on ? 1000 : 3_600_000);
  const preview = useRef<HTMLCanvasElement>(null);
  const target = useRef({ session, engine });
  target.current = { session, engine };

  useEffect(() => {
    if (!on) return;
    let stop: (() => void) | null = null;
    let cancelled = false;
    const act = (g: Gesture) => {
      setLast({ g, at: Date.now() });
      const { session: s, engine: e } = target.current;
      const media = e?.media;
      // An audio file playing in ORBIT: wave plays/pauses it, swipes skip 10 seconds.
      if (media && !media.ended) {
        if (g === "wave") void (media.paused ? media.play() : media.pause());
        else media.currentTime = Math.max(0, media.currentTime + (g === "swipe-right" ? 10 : -10));
        return;
      }
      if (!s) return;
      void api
        .mediaControl(s.appId, g === "wave" ? "play_pause" : g === "swipe-right" ? "next" : "previous")
        .then(onDone)
        .catch(() => {});
    };
    startGestures(act, preview.current)
      .then((s) => (cancelled ? s() : (stop = s)))
      .catch((e: unknown) => {
        setOn(false);
        toast("error", `Camera unavailable (${e instanceof Error ? e.message : String(e)}).`);
      });
    return () => {
      cancelled = true;
      stop?.();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [on]);

  return (
    <Card className="overflow-hidden">
      <CardHeader
        icon={Hand}
        title="Gestures"
        subtitle="Swipe or wave at the camera."
        actions={
          <Button size="sm" variant={on ? "secondary" : "ghost"} onClick={() => setOn((v) => !v)}>
            {on ? "Turn off" : "Turn on"}
          </Button>
        }
      />
      {on ? (
        <div className="flex items-center gap-4 px-5 pb-5">
          <div className="relative overflow-hidden rounded-lg border border-line">
            <canvas ref={preview} width={160} height={120} className="block h-[90px] w-[120px] bg-black" aria-label="Camera preview" />
            <span className="absolute top-1 left-1 flex items-center gap-1 rounded bg-black/60 px-1.5 py-0.5 text-[10px] text-white">
              <span className="size-1.5 rounded-full bg-red-500" /> Camera on
            </span>
          </div>
          <div className="min-w-0 space-y-1 text-xs text-fg-muted">
            <div>
              Swipe right <span className="text-fg">Next</span>
            </div>
            <div>
              Swipe left <span className="text-fg">Previous</span>
            </div>
            <div>
              Wave <span className="text-fg">Play / pause</span>
            </div>
            {last && Date.now() - last.at < 4000 && <div className="pt-1 font-medium text-accent">{GESTURE_LABEL[last.g]}</div>}
          </div>
        </div>
      ) : (
        <p className="px-5 pb-5 text-xs text-fg-subtle">Uses the camera only while on. Frames stay in memory; nothing is recorded.</p>
      )}
    </Card>
  );
}

// ------------------------------------------------------------ idle visualizer & desktop waves

/** Music visuals outside this page: a full-screen visualizer when you're away, and waves on a screen edge. */
function BeyondCard() {
  const toast = useToast();
  const { get, set } = useSettings();
  const idle = get<number>("media.idleVisualizer", 0);
  const awake = get<boolean>("media.idleKeepAwake", false);
  const waves = get<boolean>("media.desktopWaves", false);
  const onTop = get<boolean>("media.wavesOnTop", false);
  const edge = get<WaveEdge>("media.wavesEdge", "bottom");
  const style = parseStyle(get<unknown>("media.wavesStyle", null));
  const [colours, setColours] = useState(false);
  const fail = (e: unknown) => toast("error", e instanceof Error ? e.message : String(e));
  const setStyle = (p: Partial<WaveStyle>) => void set("media.wavesStyle", { ...style, ...p }).catch(fail);
  const apply = (on: boolean, p: { onTop?: boolean; edge?: WaveEdge } = {}) => void api.mediaWaves(on, p.onTop, p.edge).catch(fail);
  return (
    <Card>
      <CardHeader icon={MonitorPlay} title="Beyond this page" />
      <div className="space-y-3 px-5 pb-4 text-[13px]">
        <div className="flex items-center gap-2" title="Full screen while music plays and you're away; any key or mouse move closes it. Never over videos or the lock screen.">
          <span className="flex-1 font-medium text-fg">Idle visualizer</span>
          <Select label="Idle visualizer" hideLabel value={String(idle)} onChange={(e) => void set("media.idleVisualizer", Number(e.target.value)).catch(fail)} className="w-32">
            <option value="0">Off</option>
            {[2, 5, 10, 15].map((m) => (
              <option key={m} value={m}>
                After {m} min
              </option>
            ))}
          </Select>
          <Button size="sm" variant="ghost" onClick={() => void api.mediaIdlePreview().catch(fail)}>
            Preview
          </Button>
        </div>
        {idle > 0 && (
          <label className="flex items-center gap-2 text-xs text-fg-muted">
            <input type="checkbox" checked={awake} onChange={(e) => void set("media.idleKeepAwake", e.target.checked).catch(fail)} className="accent-[var(--color-accent)]" />
            Keep the screen on while it shows
          </label>
        )}

        <div className="flex items-center gap-2 border-t border-line pt-3" title="See-through waves on a screen edge while sound plays. Clicks pass through them.">
          <span className="flex-1 font-medium text-fg">Desktop waves</span>
          <input
            type="checkbox"
            role="switch"
            checked={waves}
            onChange={(e) => {
              void set("media.desktopWaves", e.target.checked);
              apply(e.target.checked);
            }}
            className="size-4 accent-[var(--color-accent)]"
            aria-label="Desktop waves"
          />
        </div>
        {waves && (
          <>
            <div className="grid grid-cols-4 gap-1 rounded-lg border border-line bg-bg-sunken p-0.5 text-xs" role="group" aria-label="Screen edge">
              {(["bottom", "top", "left", "right"] as WaveEdge[]).map((e) => (
                <button
                  key={e}
                  onClick={() => {
                    void set("media.wavesEdge", e);
                    apply(true, { edge: e });
                  }}
                  className={cx("h-7 rounded-md capitalize", edge === e ? "bg-panel-2 font-medium text-fg" : "text-fg-muted hover:text-fg")}
                >
                  {e}
                </button>
              ))}
            </div>
            <div className="flex items-center gap-3 text-xs text-fg-muted">
              <label className="flex items-center gap-1.5" title="Otherwise only on the desktop, behind your apps">
                <input
                  type="checkbox"
                  checked={onTop}
                  onChange={(e) => {
                    void set("media.wavesOnTop", e.target.checked);
                    apply(true, { onTop: e.target.checked });
                  }}
                  className="accent-[var(--color-accent)]"
                />
                Above other windows
              </label>
              <button onClick={() => setColours((v) => !v)} className="ml-auto flex items-center gap-1.5 hover:text-fg" aria-expanded={colours}>
                <span className="h-3 w-8 rounded-sm" style={{ background: swatch(style) }} />
                Colours
              </button>
            </div>
            {colours && (
              <div className="space-y-2 rounded-lg border border-line p-2.5">
                <div className="flex flex-wrap gap-1.5">
                  {(Object.keys(PRESETS) as Exclude<WavePreset, "custom">[]).map((p) => (
                    <button
                      key={p}
                      onClick={() => setStyle({ preset: p })}
                      title={PRESETS[p].label}
                      aria-label={PRESETS[p].label}
                      className={cx("h-6 w-10 rounded-md border-2", style.preset === p ? "border-fg" : "border-transparent")}
                      style={{ background: swatch({ ...style, preset: p }) }}
                    />
                  ))}
                  <button
                    onClick={() => setStyle({ preset: "custom" })}
                    title="My colours"
                    aria-label="My colours"
                    className={cx("h-6 w-10 rounded-md border-2", style.preset === "custom" ? "border-fg" : "border-line")}
                    style={{ background: swatch({ ...style, preset: "custom" }) }}
                  />
                </div>
                {style.preset === "custom" && (
                  <div className="flex items-center gap-3 text-xs text-fg-muted">
                    <label className="flex items-center gap-1.5">
                      <input type="color" value={style.c1} onChange={(e) => setStyle({ c1: e.target.value })} className="size-6 cursor-pointer rounded border-0 bg-transparent p-0" aria-label="Edge colour" />
                      Edges
                    </label>
                    <label className="flex items-center gap-1.5">
                      <input type="color" value={style.c2} onChange={(e) => setStyle({ c2: e.target.value })} className="size-6 cursor-pointer rounded border-0 bg-transparent p-0" aria-label="Middle colour" />
                      Middle
                    </label>
                  </div>
                )}
                <label className="flex items-center gap-2 text-xs text-fg-muted">
                  Brightness
                  <input type="range" min={0.15} max={1} step={0.05} value={style.opacity} onChange={(e) => setStyle({ opacity: Number(e.target.value) })} className="min-w-0 flex-1 accent-[var(--color-accent)]" />
                  <span className="tabular w-9 text-right">{Math.round(style.opacity * 100)}%</span>
                </label>
              </div>
            )}
          </>
        )}
      </div>
    </Card>
  );
}
