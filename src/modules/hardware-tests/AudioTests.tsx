// Microphone and speaker tests. The microphone level and spectrum are computed live in memory;
// the optional 5-second test recording stays in memory, plays back once, and is discarded.
import { Circle, Mic, MicOff, Play, Speaker, Square, Volume2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Badge, Button, Callout, Card, CardHeader, Select, cx } from "@/shared/ui";
import { Metric } from "./CameraTest";

function useDevices(kind: MediaDeviceKind) {
  const [list, setList] = useState<MediaDeviceInfo[]>([]);
  const refresh = async () => setList((await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === kind));
  useEffect(() => {
    void refresh();
    navigator.mediaDevices.addEventListener("devicechange", refresh);
    return () => navigator.mediaDevices.removeEventListener("devicechange", refresh);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return { list, refresh };
}

const db = (rms: number) => (rms > 0 ? 20 * Math.log10(rms) : -100);

export function MicTest() {
  const devs = useDevices("audioinput");
  const [deviceId, setDeviceId] = useState("default");
  const [stream, setStream] = useState<MediaStream | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [level, setLevel] = useState(-100);
  const [peak, setPeak] = useState(-100);
  const [floor, setFloor] = useState<number | null>(null);
  const [clips, setClips] = useState(0);
  const [rec, setRec] = useState<"idle" | "recording" | "playing">("idle");
  const [left, setLeft] = useState(0);
  const canvas = useRef<HTMLCanvasElement>(null);
  const floorRef = useRef<number[]>([]);

  const stop = () => {
    stream?.getTracks().forEach((t) => t.stop());
    setStream(null);
  };
  useEffect(() => () => stream?.getTracks().forEach((t) => t.stop()), [stream]);

  const start = async (id = deviceId) => {
    stop();
    setError(null);
    setPeak(-100);
    setClips(0);
    setFloor(null);
    floorRef.current = [];
    try {
      const s = await navigator.mediaDevices.getUserMedia({ audio: { deviceId: id ? { exact: id } : undefined, echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
      setStream(s);
      void devs.refresh();
    } catch (e) {
      const n = (e as DOMException).name;
      setError(n === "NotAllowedError" ? "Windows blocked microphone access. Turn on Settings › Privacy & security › Microphone › Let desktop apps access your microphone." : n === "NotReadableError" ? "The microphone is in use by another app or muted by a hardware switch." : (e as Error).message);
    }
  };

  useEffect(() => {
    if (!stream) return;
    const ac = new AudioContext();
    const src = ac.createMediaStreamSource(stream);
    const an = ac.createAnalyser();
    an.fftSize = 2048;
    an.smoothingTimeConstant = 0.75;
    src.connect(an);
    const time = new Float32Array(an.fftSize);
    const freq = new Uint8Array(an.frequencyBinCount);
    let raf = 0;
    let lastUi = 0;
    const draw = (t: number) => {
      an.getFloatTimeDomainData(time);
      an.getByteFrequencyData(freq);
      let sum = 0;
      let clipped = false;
      for (const v of time) {
        sum += v * v;
        if (Math.abs(v) > 0.985) clipped = true;
      }
      const l = db(Math.sqrt(sum / time.length));
      if (t - lastUi > 80) {
        lastUi = t;
        setLevel(l);
        setPeak((p) => Math.max(p, l));
        if (clipped) setClips((c) => c + 1);
        floorRef.current.push(l);
        if (floorRef.current.length > 120) floorRef.current.shift();
        if (floorRef.current.length >= 20) setFloor([...floorRef.current].sort((a, b) => a - b)[Math.floor(floorRef.current.length * 0.1)]);
      }
      const c = canvas.current?.getContext("2d");
      if (c && canvas.current) {
        const { width: W, height: H } = canvas.current;
        c.clearRect(0, 0, W, H);
        const bins = 64;
        const bw = W / bins;
        for (let i = 0; i < bins; i++) {
          // log-spaced bins: speech detail sits in the low end
          const idx = Math.min(freq.length - 1, Math.floor(Math.pow(freq.length, i / bins)));
          const v = freq[idx] / 255;
          const h = Math.max(2, v * H);
          const g = c.createLinearGradient(0, H - h, 0, H);
          g.addColorStop(0, v > 0.9 ? "#ff5a5f" : "#2ee06f");
          g.addColorStop(1, "rgba(76,155,255,0.6)");
          c.fillStyle = g;
          c.fillRect(i * bw + 1, H - h, bw - 2, h);
        }
      }
      raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);
    return () => {
      cancelAnimationFrame(raf);
      void ac.close();
    };
  }, [stream]);

  const record = () => {
    if (!stream) return;
    const mr = new MediaRecorder(stream);
    const chunks: Blob[] = [];
    mr.ondataavailable = (e) => chunks.push(e.data);
    mr.onstop = () => {
      const url = URL.createObjectURL(new Blob(chunks, { type: mr.mimeType }));
      const a = new Audio(url);
      setRec("playing");
      a.onended = () => {
        URL.revokeObjectURL(url);
        setRec("idle");
      };
      void a.play();
    };
    mr.start();
    setRec("recording");
    let n = 5;
    setLeft(n);
    const t = window.setInterval(() => {
      n--;
      setLeft(n);
      if (n <= 0) {
        window.clearInterval(t);
        mr.stop();
      }
    }, 1000);
  };

  const pct = Math.max(0, Math.min(100, ((level + 60) / 60) * 100));
  const judge =
    !stream ? null : peak < -50 ? { tone: "critical" as const, text: "No sound picked up. Check the mute switch or key, or choose another microphone." } : clips > 3 ? { tone: "medium" as const, text: "Your voice is clipping (too loud). Move back a little or lower the input level in Sound settings." } : floor != null && floor > -45 ? { tone: "medium" as const, text: `Noisy background (around ${Math.round(floor)} dB). A fan, traffic or a dusty mic grille can raise the noise floor.` } : peak > -30 ? { tone: "accent" as const, text: "Clear signal with a quiet background. The microphone works well." } : { tone: "medium" as const, text: "Quiet. Speak normally from where you usually sit; if it stays low, raise the input level." };

  return (
    <div className="grid gap-4 xl:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
      <Card className="p-5">
        <div className="mb-4 flex flex-wrap items-center gap-2">
          <div className="min-w-[220px] flex-1">
            <Select label="Microphone" hideLabel value={deviceId} onChange={(e) => (setDeviceId(e.target.value), stream && void start(e.target.value))}>
              {devs.list.length === 0 && <option value="default">Default microphone</option>}
              {devs.list.map((d, i) => (
                <option key={d.deviceId || i} value={d.deviceId}>
                  {d.label || `Microphone ${i + 1}`}
                </option>
              ))}
            </Select>
          </div>
          {stream ? (
            <>
              <Button size="sm" icon={rec === "recording" ? Circle : Play} disabled={rec !== "idle"} onClick={record}>
                {rec === "recording" ? `Recording… ${left}s` : rec === "playing" ? "Playing back…" : "Record 5 s and play back"}
              </Button>
              <Button size="sm" variant="danger" icon={MicOff} onClick={stop}>
                Stop
              </Button>
            </>
          ) : (
            <Button size="sm" variant="primary" icon={Mic} onClick={() => void start()}>
              Start microphone
            </Button>
          )}
        </div>
        <canvas ref={canvas} width={720} height={180} className="h-[180px] w-full rounded-lg border border-line bg-bg-sunken" aria-label="Live microphone spectrum" />
        <div className="mt-4">
          <div className="mb-1 flex justify-between text-xs text-fg-muted">
            <span>Input level</span>
            <span className="tabular">{stream ? `${Math.round(level)} dB` : "-"}</span>
          </div>
          <div className="relative h-3 overflow-hidden rounded-full bg-line">
            <div className={cx("h-full rounded-full transition-[width] duration-75", pct > 92 ? "bg-critical" : pct > 75 ? "bg-medium" : "bg-accent")} style={{ width: `${pct}%` }} />
            {peak > -100 && <div className="absolute top-0 bottom-0 w-0.5 bg-fg" style={{ left: `${Math.max(0, Math.min(100, ((peak + 60) / 60) * 100))}%` }} />}
          </div>
        </div>
      </Card>
      <div className="space-y-4">
        {error && <Callout tone="critical" title="Microphone unavailable.">{error}</Callout>}
        <Card>
          <CardHeader icon={Mic} title="Readings"  subtitle="Speak normally for a few seconds" />
          <div className="grid grid-cols-2 gap-4 px-5 pb-5">
            <Metric label="Peak" value={peak > -100 ? `${Math.round(peak)} dB` : "-"} />
            <Metric label="Background noise" value={floor != null ? `${Math.round(floor)} dB` : "-"} sub={floor != null ? (floor < -55 ? "Quiet" : floor < -45 ? "Some noise" : "Noisy") : ""} />
            <Metric label="Clipping" value={stream ? String(clips) : "-"} sub="times the signal hit the limit" />
            <Metric label="Channels" value={stream ? String(stream.getAudioTracks()[0]?.getSettings().channelCount ?? 1) : "-"} sub={stream ? `${stream.getAudioTracks()[0]?.getSettings().sampleRate ?? ""} Hz` : ""} />
          </div>
        </Card>
        {judge && (
          <Card className="flex items-start gap-2 p-4 text-[13px]">
            <Badge tone={judge.tone}>{judge.tone === "accent" ? "Good" : judge.tone === "medium" ? "Check" : "Problem"}</Badge>
            <span className="text-fg-muted">{judge.text}</span>
          </Card>
        )}
      </div>
    </div>
  );
}

export function SpeakerTest() {
  const devs = useDevices("audiooutput");
  const [sink, setSink] = useState("default");
  const [playing, setPlaying] = useState<string | null>(null);
  const [volume, setVolume] = useState(0.4);
  const ctxRef = useRef<AudioContext | null>(null);
  const stopRef = useRef<(() => void) | null>(null);

  const ctx = async () => {
    const ac = (ctxRef.current ??= new AudioContext());
    const withSink = ac as AudioContext & { setSinkId?: (id: string) => Promise<void> };
    if (withSink.setSinkId && sink !== "default") await withSink.setSinkId(sink).catch(() => {});
    return ac;
  };
  useEffect(() => () => void ctxRef.current?.close(), []);

  const play = async (id: string, pan: number, kind: "tone" | "sweep" | "bass") => {
    stopRef.current?.();
    const ac = await ctx();
    const t = ac.currentTime;
    const o = ac.createOscillator();
    const g = ac.createGain();
    const p = ac.createStereoPanner();
    p.pan.value = pan;
    o.type = "sine";
    const dur = kind === "sweep" ? 6 : 2.2;
    if (kind === "sweep") {
      o.frequency.setValueAtTime(60, t);
      o.frequency.exponentialRampToValueAtTime(12000, t + dur);
    } else if (kind === "bass") {
      o.frequency.setValueAtTime(55, t);
      o.frequency.linearRampToValueAtTime(120, t + dur);
    } else {
      // A pleasant two-note chime per channel.
      o.frequency.setValueAtTime(pan < 0 ? 523.25 : pan > 0 ? 659.25 : 587.33, t);
      o.frequency.setValueAtTime(pan < 0 ? 784 : pan > 0 ? 987.77 : 880, t + 0.6);
    }
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(volume, t + 0.05);
    g.gain.setValueAtTime(volume, t + dur - 0.2);
    g.gain.linearRampToValueAtTime(0, t + dur);
    o.connect(g).connect(p).connect(ac.destination);
    o.start(t);
    o.stop(t + dur);
    setPlaying(id);
    const end = () => setPlaying((cur) => (cur === id ? null : cur));
    o.onended = end;
    stopRef.current = () => {
      try {
        o.stop();
      } catch {
        /* already stopped */
      }
      end();
    };
  };

  const btn = (id: string, label: string, pan: number, kind: "tone" | "sweep" | "bass") => (
    <button
      onClick={() => (playing === id ? stopRef.current?.() : void play(id, pan, kind))}
      className={cx(
        "group flex flex-col items-center gap-2 rounded-xl border p-5 transition-colors",
        playing === id ? "border-accent bg-accent-soft" : "border-line bg-bg-sunken/40 hover:border-line-strong",
      )}
    >
      <span className="relative grid size-16 place-items-center rounded-full border border-line-strong bg-panel-2">
        {playing === id && <span className="absolute inset-0 animate-ping rounded-full border-2 border-accent/60" />}
        {playing === id ? <Square className="size-6 text-accent" /> : <Speaker className="size-7 text-fg-muted group-hover:text-fg" />}
      </span>
      <span className="text-[13px] font-medium">{label}</span>
    </button>
  );

  return (
    <div className="space-y-4">
      <Card className="p-5">
        <div className="mb-4 flex flex-wrap items-center gap-3">
          <div className="min-w-[240px] flex-1">
            <Select label="Output" hideLabel value={sink} onChange={(e) => (setSink(e.target.value), (ctxRef.current = null))}>
              {devs.list.length === 0 && <option value="default">Default speakers</option>}
              {devs.list.map((d, i) => (
                <option key={d.deviceId || i} value={d.deviceId}>
                  {d.label || `Output ${i + 1}`}
                </option>
              ))}
            </Select>
          </div>
          <label className="flex items-center gap-2 text-xs text-fg-muted">
            <Volume2 className="size-4" aria-hidden /> Test volume
            <input type="range" min={0.05} max={0.8} step={0.05} value={volume} onChange={(e) => setVolume(Number(e.target.value))} className="accent-[var(--orbit-accent)]" />
          </label>
        </div>
        <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
          {btn("left", "Left speaker", -1, "tone")}
          {btn("both", "Both", 0, "tone")}
          {btn("right", "Right speaker", 1, "tone")}
          {btn("bass", "Bass check", 0, "bass")}
          {btn("sweep", "Sweep 60 Hz–12 kHz", 0, "sweep")}
        </div>
      </Card>
      <Callout tone="info" title="What to listen for.">
        Each side should play only from its own speaker. During the sweep, a buzz or rattle at some pitch points to a loose part or debris in the speaker grille; a sudden drop in volume points to a worn driver.
      </Callout>
    </div>
  );
}
