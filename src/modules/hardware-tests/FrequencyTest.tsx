import { AudioWaveform, Play, Square } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button, Callout, Card, CardHeader } from "@/shared/ui";

/** Third-octave centre frequencies from 50 Hz to 16 kHz. */
export const FREQS = [50, 63, 80, 100, 125, 160, 200, 250, 315, 400, 500, 630, 800, 1000, 1250, 1600, 2000, 2500, 3150, 4000, 5000, 6300, 8000, 10000, 12500, 16000];

interface Point {
  hz: number;
  db: number | null;
  /** Tone minus background noise; under 6 dB the point is unreliable. */
  snr: number;
}

const fmtHz = (hz: number) => (hz >= 1000 ? `${hz / 1000}k` : `${hz}`);

/** Where the response first falls 10 dB under the 1 kHz reference, scanning outwards. */
export function extent(points: Point[]): { low: number | null; high: number | null } {
  const ok = points.filter((p) => p.db != null && p.snr >= 6) as (Point & { db: number })[];
  const ref = ok.find((p) => p.hz === 1000)?.db;
  if (ref == null) return { low: null, high: null };
  let low: number | null = ok[0]?.hz ?? null;
  for (let i = ok.findIndex((p) => p.hz === 1000); i >= 0; i--) {
    if (ok[i].db < ref - 10) break;
    low = ok[i].hz;
  }
  let high: number | null = null;
  for (let i = ok.findIndex((p) => p.hz === 1000); i < ok.length; i++) {
    if (ok[i].db < ref - 10) break;
    high = ok[i].hz;
  }
  return { low, high };
}

function Chart({ points, active }: { points: Point[]; active: number | null }) {
  const W = 800;
  const H = 240;
  const x = (hz: number) => ((Math.log10(hz) - Math.log10(40)) / (Math.log10(20000) - Math.log10(40))) * W;
  const ref = points.find((p) => p.hz === 1000)?.db ?? Math.max(...points.map((p) => p.db ?? -200));
  const y = (db: number) => H / 2 - ((db - ref) / 30) * (H / 2 - 10);
  const good = points.filter((p) => p.db != null);
  const line = good.map((p, i) => `${i ? "L" : "M"}${x(p.hz).toFixed(1)},${Math.max(4, Math.min(H - 4, y(p.db!))).toFixed(1)}`).join("");
  return (
    <svg viewBox={`0 0 ${W} ${H + 20}`} className="w-full" role="img" aria-label="Frequency response, decibels relative to 1 kHz">
      <defs>
        <linearGradient id="fr-fill" x1="0" x2="0" y1="0" y2="1">
          <stop offset="0" stopColor="var(--orbit-accent)" stopOpacity=".35" />
          <stop offset="1" stopColor="var(--orbit-accent)" stopOpacity="0" />
        </linearGradient>
      </defs>
      {[
        [40, 250, "Bass", "var(--orbit-violet)"],
        [250, 4000, "Mids", "var(--orbit-info)"],
        [4000, 20000, "Treble", "var(--orbit-high)"],
      ].map(([a, b, l, c]) => (
        <g key={l as string}>
          <rect x={x(a as number)} y={0} width={x(b as number) - x(a as number)} height={H} fill={c as string} opacity=".05" />
          <text x={x(a as number) + 6} y={14} fontSize="11" fill={c as string} opacity=".8">
            {l}
          </text>
        </g>
      ))}
      {[-20, -10, 0, 10, 20].map((d) => (
        <g key={d}>
          <line x1="0" x2={W} y1={y(ref + d)} y2={y(ref + d)} stroke="var(--orbit-line)" strokeDasharray={d ? "3 5" : undefined} />
          <text x={W - 4} y={y(ref + d) - 3} fontSize="10" textAnchor="end" fill="var(--orbit-fg-subtle)">
            {d > 0 ? `+${d}` : d} dB
          </text>
        </g>
      ))}
      {[50, 100, 200, 500, 1000, 2000, 5000, 10000, 16000].map((hz) => (
        <text key={hz} x={x(hz)} y={H + 14} fontSize="10" textAnchor="middle" fill="var(--orbit-fg-subtle)">
          {fmtHz(hz)}
        </text>
      ))}
      {good.length > 1 && <path d={`${line}L${x(good[good.length - 1].hz)},${H}L${x(good[0].hz)},${H}Z`} fill="url(#fr-fill)" />}
      {good.length > 1 && <path d={line} fill="none" stroke="var(--orbit-accent)" strokeWidth="2.5" strokeLinejoin="round" style={{ filter: "drop-shadow(0 0 4px var(--orbit-accent))" }} />}
      {good.map((p) => (
        <circle key={p.hz} cx={x(p.hz)} cy={Math.max(4, Math.min(H - 4, y(p.db!)))} r="3.5" fill={p.snr >= 6 ? "var(--orbit-accent)" : "var(--orbit-fg-subtle)"}>
          <title>{`${fmtHz(p.hz)} Hz: ${(p.db! - ref).toFixed(1)} dB${p.snr < 6 ? " (too close to background noise)" : ""}`}</title>
        </circle>
      ))}
      {active != null && <line x1={x(active)} x2={x(active)} y1={0} y2={H} stroke="var(--orbit-fg)" strokeOpacity=".5" />}
    </svg>
  );
}

/**
 * Plays a tone at each third-octave frequency through the speakers and measures it with the
 * microphone. It shows the speakers, room and microphone together, which is what you hear on calls.
 * Audio is analysed live and never recorded.
 */
export function FrequencyTest() {
  const [points, setPoints] = useState<Point[]>([]);
  const [active, setActive] = useState<number | null>(null);
  const [state, setState] = useState<"idle" | "running" | "done" | "error">("idle");
  const [err, setErr] = useState<string | null>(null);
  const stop = useRef(false);
  const cleanup = useRef<() => void>(() => {});
  useEffect(() => () => cleanup.current(), []);

  const run = async () => {
    stop.current = false;
    setErr(null);
    setPoints([]);
    setState("running");
    let stream: MediaStream | null = null;
    let ctx: AudioContext | null = null;
    cleanup.current = () => {
      stop.current = true;
      stream?.getTracks().forEach((t) => t.stop());
      void ctx?.close().catch(() => {});
    };
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
      ctx = new AudioContext();
      await ctx.resume();
      const an = ctx.createAnalyser();
      an.fftSize = 16384;
      an.smoothingTimeConstant = 0;
      ctx.createMediaStreamSource(stream).connect(an);
      const bins = new Float32Array(an.frequencyBinCount);
      const binHz = ctx.sampleRate / an.fftSize;
      const levelAt = (hz: number) => {
        an.getFloatFrequencyData(bins);
        const c = Math.round(hz / binHz);
        let m = -Infinity;
        for (let k = Math.max(0, c - 3); k <= Math.min(bins.length - 1, c + 3); k++) m = Math.max(m, bins[k]);
        return m;
      };
      const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
      // Background noise at each frequency, before any tone plays.
      await wait(300);
      const noise: number[] = FREQS.map(() => -Infinity);
      for (let r = 0; r < 4; r++) {
        FREQS.forEach((hz, i) => (noise[i] = Math.max(noise[i], levelAt(hz))));
        await wait(120);
      }
      const out: Point[] = [];
      for (let i = 0; i < FREQS.length && !stop.current; i++) {
        const hz = FREQS[i];
        setActive(hz);
        const osc = ctx.createOscillator();
        const g = ctx.createGain();
        osc.frequency.value = hz;
        g.gain.setValueAtTime(0, ctx.currentTime);
        g.gain.linearRampToValueAtTime(0.3, ctx.currentTime + 0.04);
        osc.connect(g).connect(ctx.destination);
        osc.start();
        await wait(180);
        const reads: number[] = [];
        for (let r = 0; r < 4; r++) {
          reads.push(levelAt(hz));
          await wait(60);
        }
        g.gain.linearRampToValueAtTime(0, ctx.currentTime + 0.04);
        osc.stop(ctx.currentTime + 0.06);
        const db = reads.sort((a, b) => a - b)[Math.floor(reads.length / 2)];
        out.push({ hz, db: Number.isFinite(db) ? db : null, snr: Number.isFinite(db) ? db - noise[i] : 0 });
        setPoints([...out]);
        await wait(90);
      }
      setActive(null);
      setState(stop.current ? "idle" : "done");
    } catch (e) {
      setErr((e as Error)?.name === "NotAllowedError" ? "Microphone access was blocked. Allow it in Windows Settings › Privacy & security › Microphone." : "Couldn't open the microphone or speakers.");
      setState("error");
    } finally {
      cleanup.current();
      setActive(null);
    }
  };

  const { low, high } = extent(points);
  const unreliable = points.filter((p) => p.snr < 6).length;

  return (
    <Card>
      <CardHeader
        icon={AudioWaveform}
        title="Frequency response"
        subtitle="Bass to treble, speakers to mic."
        actions={
          state === "running" ? (
            <Button icon={Square} onClick={() => cleanup.current()}>
              Stop
            </Button>
          ) : (
            <Button variant="primary" icon={Play} onClick={() => void run()}>
              {state === "done" ? "Run again" : "Start test"}
            </Button>
          )
        }
      />
      <div className="px-5 pb-4">
        <div className="mb-3">
          <Callout>Speakers at half volume, quiet room. Nothing is recorded.</Callout>
        </div>
        <Chart points={points.length ? points : FREQS.map((hz) => ({ hz, db: null, snr: 0 }))} active={active} />
        {state === "done" && (
          <div className="mt-3 grid gap-2 text-[13px] sm:grid-cols-3">
            <div className="rounded-lg border border-line p-3">
              <div className="text-xs text-fg-subtle">Usable bass down to</div>
              <div className="font-display text-xl font-semibold">{low ? `${fmtHz(low)} Hz` : "n/a"}</div>
              <div className="text-xs text-fg-muted">{low == null ? "" : low <= 80 ? "Deep bass: good speakers." : low <= 200 ? "Typical for laptop speakers." : "Thin sound: little bass."}</div>
            </div>
            <div className="rounded-lg border border-line p-3">
              <div className="text-xs text-fg-subtle">Treble up to</div>
              <div className="font-display text-xl font-semibold">{high ? `${fmtHz(high)} Hz` : "n/a"}</div>
              <div className="text-xs text-fg-muted">{high == null ? "" : high >= 10000 ? "Clear, detailed highs." : high >= 5000 ? "Highs roll off early (often the microphone)." : "Muffled: speakers or mic struggle with treble."}</div>
            </div>
            <div className="rounded-lg border border-line p-3">
              <div className="text-xs text-fg-subtle">Reliability</div>
              <div className="font-display text-xl font-semibold">{unreliable ? `${points.length - unreliable}/${points.length}` : "All points"}</div>
              <div className="text-xs text-fg-muted">{unreliable ? `${unreliable} tones too quiet (grey). Turn up and rerun.` : "All tones clear."}</div>
            </div>
          </div>
        )}
        {err && <div className="mt-3 text-[13px] text-critical">{err}</div>}
      </div>
    </Card>
  );
}
