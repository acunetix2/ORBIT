// The two extra music windows' contents: the idle visualizer (full screen) and the desktop wave strip.
import { useEffect, useMemo, useRef, useState } from "react";
import { api } from "@/shared/api";
import { useAsync, useTick } from "@/shared/hooks";
import { Analyzer } from "./analysis";
import { openSystemAudio, running, type Engine } from "./engine";
import { Visualizer } from "./Visualizer";
import { colorAt, DEFAULT_WAVES, parseEdge, parseStyle, stopsOf, type WaveStyle } from "./waveColors";

function useSystemAudio() {
  const [engine, setEngine] = useState<Engine | null>(null);
  useEffect(() => {
    let e: Engine | null = null;
    let stopped = false;
    void openSystemAudio()
      .then(async (x) => {
        if (stopped) return x.stop();
        // A context made without a click can start suspended (and hear silence): make sure it runs.
        await running(x.ctx);
        e = x;
        setEngine(x);
      })
      .catch(() => {});
    return () => {
      stopped = true;
      e?.stop();
    };
  }, []);
  return engine;
}

/** Full-screen visualizer shown when you're away and music plays. Any key, click or move closes it. */
export function IdleVisualizer() {
  const engine = useSystemAudio();
  const analyzer = useMemo(() => new Analyzer(), []);
  const np = useAsync(() => api.mediaNowPlaying(), [], 5000);
  const now = useTick(1000);
  const s = np.data?.[0];
  useEffect(() => {
    const close = () => void api.mediaIdleClose();
    const t = window.setTimeout(() => {
      window.addEventListener("keydown", close);
      window.addEventListener("pointerdown", close);
    }, 1500);
    return () => {
      window.clearTimeout(t);
      window.removeEventListener("keydown", close);
      window.removeEventListener("pointerdown", close);
    };
  }, []);
  return (
    <div className="relative h-screen w-screen cursor-none overflow-hidden bg-black text-white select-none">
      <Visualizer engine={engine} analyzer={analyzer} mode="orbit" sensitivity={1.3} className="absolute inset-0 size-full" />
      <div className="pointer-events-none absolute top-8 right-10 text-right">
        <div className="tabular font-display text-6xl font-semibold text-white/85">{new Date(now).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</div>
        <div className="mt-1 text-sm text-white/45">{new Date(now).toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long" })}</div>
      </div>
      {s?.title && (
        <div className="pointer-events-none absolute bottom-10 left-10 flex items-center gap-4">
          {s.artwork && <img src={s.artwork} alt="" className="size-20 rounded-xl object-cover shadow-2xl" />}
          <div>
            <div className="font-display text-2xl font-semibold">{s.title}</div>
            <div className="text-white/60">{s.artist}</div>
          </div>
        </div>
      )}
    </div>
  );
}

/** See-through waves along the bottom of the screen; fade away when nothing is playing. */
export function WaveStrip() {
  // Which edge this window sits on (fixed per window; the main process rebuilds it to move it).
  const edge = useMemo(() => parseEdge(new URLSearchParams(window.location.search).get("edge")), []);
  const engine = useSystemAudio();
  const canvas = useRef<HTMLCanvasElement>(null);
  // Colours chosen in Media › Beyond this page; this window has no settings context, so it polls.
  const style = useRef<WaveStyle>(DEFAULT_WAVES);
  useEffect(() => {
    const read = () => void api.settings().then((s) => (style.current = parseStyle(s["media.wavesStyle"])), () => {});
    read();
    const id = window.setInterval(read, 2000);
    return () => window.clearInterval(id);
  }, []);
  useEffect(() => {
    document.documentElement.style.background = "transparent";
    document.body.style.background = "transparent";
  }, []);
  useEffect(() => {
    const cv = canvas.current;
    if (!cv || !engine) return;
    const g = cv.getContext("2d")!;
    const an = engine.analyser;
    const bins = new Uint8Array(an.frequencyBinCount);
    const N = 96;
    const level = new Float32Array(N);
    let alpha = 0;
    let quietFor = 0;
    let raf = 0;
    let last = performance.now();
    const frame = () => {
      raf = requestAnimationFrame(frame);
      const now = performance.now();
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      const dpr = window.devicePixelRatio || 1;
      const W = window.innerWidth;
      const H = window.innerHeight;
      if (cv.width !== Math.round(W * dpr)) (cv.width = Math.round(W * dpr)), (cv.height = Math.round(H * dpr));
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      an.getByteFrequencyData(bins);
      // Log-spaced bands from ~40 Hz to ~12 kHz.
      const hz = engine.ctx.sampleRate / 2 / bins.length;
      let sum = 0;
      for (let i = 0; i < N; i++) {
        const f0 = 40 * Math.pow(300, i / N);
        const f1 = 40 * Math.pow(300, (i + 1) / N);
        let m = 0;
        for (let k = Math.floor(f0 / hz); k <= Math.ceil(f1 / hz) && k < bins.length; k++) m = Math.max(m, bins[k]);
        const v = m / 255;
        level[i] += (v - level[i]) * (v > level[i] ? 0.6 : 0.15);
        sum += level[i];
      }
      quietFor = sum / N < 0.04 ? quietFor + dt : 0;
      alpha += ((quietFor > 3 ? 0 : 1) - alpha) * Math.min(1, dt * 3);
      g.clearRect(0, 0, W, H);
      if (alpha < 0.01) return;
      // Bars run along the edge and grow away from it: along = the edge's length, depth = how far in.
      const vertical = edge === "left" || edge === "right";
      const along = vertical ? H : W;
      const depth = vertical ? W : H;
      const bw = along / N;
      const stops = stopsOf(style.current);
      const op = style.current.opacity;
      for (let i = 0; i < N; i++) {
        // Mirrored so the bass sits in the middle.
        const v = level[Math.abs(i - N / 2) * 2 >= N ? N - 1 : Math.abs(i - N / 2) * 2];
        const h = Math.max(2, v * (depth - 10));
        // Colour by position along the edge; strong at the edge, fading toward the tip.
        const [r, gg, b] = colorAt(stops, i / (N - 1));
        const a0 = `rgba(${r}, ${gg}, ${b}, ${op * alpha})`;
        const a1 = `rgba(${r}, ${gg}, ${b}, ${0.25 * op * alpha})`;
        const p = i * bw + bw * 0.18;
        const thick = bw * 0.64;
        const rad = Math.min(4, bw * 0.3);
        let grad: CanvasGradient;
        g.beginPath();
        if (edge === "bottom") {
          grad = g.createLinearGradient(0, H, 0, H - h);
          g.roundRect(p, H - h, thick, h, rad);
        } else if (edge === "top") {
          grad = g.createLinearGradient(0, 0, 0, h);
          g.roundRect(p, 0, thick, h, rad);
        } else if (edge === "left") {
          grad = g.createLinearGradient(0, 0, h, 0);
          g.roundRect(0, p, h, thick, rad);
        } else {
          grad = g.createLinearGradient(W, 0, W - h, 0);
          g.roundRect(W - h, p, h, thick, rad);
        }
        grad.addColorStop(0, a0);
        grad.addColorStop(1, a1);
        g.fillStyle = grad;
        g.fill();
      }
    };
    frame();
    return () => cancelAnimationFrame(raf);
  }, [engine, edge]);
  return <canvas ref={canvas} style={{ position: "fixed", inset: 0, width: "100vw", height: "100vh", background: "transparent" }} />;
}
