import { Piano as PianoIcon } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Card, CardHeader, Tabs } from "@/shared/ui";
import type { Engine } from "./engine";
import type { NoteRecorder } from "./notes";
import { detectKeys, FIRST_MIDI, KEY_COUNT, keyName, layout, WHITE_COUNT, type KeyRect } from "./keys";

/**
 * An 88-key piano that presses the keys it hears in the current Media source. Notes come from a
 * fine (16k-point) spectrum tapped off the engine (or, for notes files, the exact notes). Notes heard
 * go to the in-memory recorder for export; nothing is saved unless you export it. Keys can also be clicked
 * to play a soft tone.
 */
/** Key height per size: [white-key height / width ratio, max px]. */
const SIZES = { s: [6.4, 150], m: [9, 240], l: [12, 340] } as const;
type Size = keyof typeof SIZES;
const SIZE_KEY = "orbit.piano.size";

export function PianoCard({ engine, recorder, actions }: { engine: Engine | null; recorder?: () => NoteRecorder; actions?: ReactNode }) {
  const wrap = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [held, setHeld] = useState<string[]>([]);
  const manual = useRef(new Set<number>());
  const [size, setSize] = useState<Size>(() => {
    const v = localStorage.getItem(SIZE_KEY);
    return v === "s" || v === "m" || v === "l" ? v : "m";
  });
  const sizeRef = useRef(size);
  const resizeRef = useRef<() => void>(() => {});
  useEffect(() => {
    sizeRef.current = size;
    localStorage.setItem(SIZE_KEY, size);
    resizeRef.current();
  }, [size]);

  useEffect(() => {
    const cv = canvas.current!;
    const box = wrap.current!;
    const g = cv.getContext("2d")!;
    const levels = new Float32Array(KEY_COUNT);
    const target = new Float32Array(KEY_COUNT);
    let keys: KeyRect[] = [];
    let geom = { W: 0, H: 0, kx: 0, ky: 0, kw: 0, kh: 0 };
    let dirty = true;
    let raf = 0;
    let lastHeld = 0;
    const accent = getComputedStyle(document.documentElement).getPropertyValue("--orbit-accent").trim() || "#34d399";

    let big: AnalyserNode | null = null;
    let spec: Float32Array<ArrayBuffer> | null = null;
    const exact = engine?.notes;
    if (engine && !exact) {
      big = new AnalyserNode(engine.ctx, { fftSize: 16384, smoothingTimeConstant: 0.55, minDecibels: -100, maxDecibels: -10 });
      engine.analyser.connect(big);
      spec = new Float32Array(big.frequencyBinCount);
    }

    const resize = () => {
      const dpr = window.devicePixelRatio || 1;
      const W = box.clientWidth;
      const kw = W - 24;
      const [ratio, max] = SIZES[sizeRef.current];
      const kh = Math.round(Math.max(90, Math.min(max, (kw / WHITE_COUNT) * ratio)));
      const H = kh + 30;
      cv.width = Math.round(W * dpr);
      cv.height = Math.round(H * dpr);
      cv.style.height = `${H}px`;
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      geom = { W, H, kx: 12, ky: 20, kw, kh };
      keys = layout(kw, kh);
      dirty = true;
    };
    resizeRef.current = resize;
    const ro = new ResizeObserver(resize);
    ro.observe(box);
    resize();

    const hit = (ev: PointerEvent) => {
      const r = cv.getBoundingClientRect();
      const x = ev.clientX - r.left - geom.kx;
      const y = ev.clientY - r.top - geom.ky;
      if (y < 0 || y > geom.kh) return null;
      for (let i = keys.length - 1; i >= 0; i--) {
        const k = keys[i];
        if (x >= k.x && x < k.x + k.w && y <= k.h) return k.midi;
      }
      return null;
    };
    const down = (ev: PointerEvent) => {
      const m = hit(ev);
      if (m == null) return;
      cv.setPointerCapture(ev.pointerId);
      manual.current.add(m);
      playTone(m);
      dirty = true;
    };
    const up = () => {
      manual.current.clear();
      dirty = true;
    };
    cv.addEventListener("pointerdown", down);
    cv.addEventListener("pointerup", up);
    cv.addEventListener("pointercancel", up);

    const frame = (now: number) => {
      raf = requestAnimationFrame(frame);
      if (exact) {
        target.fill(0);
        for (const m of exact()) if (m >= FIRST_MIDI && m < FIRST_MIDI + KEY_COUNT) target[m - FIRST_MIDI] = 1;
      } else if (big && spec) {
        big.getFloatFrequencyData(spec);
        detectKeys(spec, engine!.ctx.sampleRate / big.fftSize, target);
      } else target.fill(0);
      let active = false;
      for (let i = 0; i < KEY_COUNT; i++) {
        const t = manual.current.has(FIRST_MIDI + i) ? 1 : target[i];
        const v = t > levels[i] ? levels[i] + (t - levels[i]) * 0.65 : levels[i] * 0.86;
        levels[i] = v < 0.02 ? 0 : v;
        if (levels[i] > 0) active = true;
      }
      if (engine && recorder && !(engine.media?.paused ?? false)) recorder().feed(levels, now);
      if (now - lastHeld > 180) {
        lastHeld = now;
        const names: string[] = [];
        for (let i = 0; i < KEY_COUNT; i++) if (levels[i] > 0.45) names.push(keyName(FIRST_MIDI + i));
        setHeld((prev) => (prev.join() === names.join() ? prev : names.slice(0, 8)));
      }
      if (!active && !dirty) return;
      dirty = active;
      draw(g, geom, keys, levels, accent);
    };
    raf = requestAnimationFrame(frame);

    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      cv.removeEventListener("pointerdown", down);
      cv.removeEventListener("pointerup", up);
      cv.removeEventListener("pointercancel", up);
      if (big) {
        try {
          engine!.analyser.disconnect(big);
        } catch {
          // The engine's context may already be closed.
        }
      }
    };
    // The recorder getter is stable (a ref in MediaPage).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [engine]);

  return (
    <Card className="mt-4 overflow-hidden">
      <CardHeader icon={PianoIcon} title="Keyboard"
        actions={
          <div className="flex flex-wrap items-center gap-3">
            <span className="tabular text-xs text-fg-muted">{held.length ? held.join("  ") : "–"}</span>
            <Tabs<Size>
              value={size}
              onChange={setSize}
              tabs={[
                { id: "s", label: "S" },
                { id: "m", label: "M" },
                { id: "l", label: "L" },
              ]}
            />
            {actions}
          </div>
        }
      />
      <div ref={wrap} className="px-0 pb-0">
        <canvas ref={canvas} className="block w-full cursor-pointer touch-none select-none" aria-label="Piano keyboard showing the notes being played" />
      </div>
    </Card>
  );
}

type Geom = { W: number; H: number; kx: number; ky: number; kw: number; kh: number };

function rounded(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  g.beginPath();
  g.moveTo(x, y);
  g.lineTo(x + w, y);
  g.lineTo(x + w, y + h - r);
  g.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  g.lineTo(x + r, y + h);
  g.quadraticCurveTo(x, y + h, x, y + h - r);
  g.closePath();
}

function draw(g: CanvasRenderingContext2D, o: Geom, keys: KeyRect[], levels: Float32Array, accent: string) {
  const { W, H, kx, ky, kw, kh } = o;
  g.clearRect(0, 0, W, H);

  // Cabinet: dark wood, key slip at the front, red felt under the fall board.
  const wood = g.createLinearGradient(0, 0, 0, H);
  wood.addColorStop(0, "#2a1912");
  wood.addColorStop(1, "#140b07");
  g.fillStyle = wood;
  g.fillRect(0, 0, W, H);
  const rail = g.createLinearGradient(0, 0, 0, ky);
  rail.addColorStop(0, "#3a2419");
  rail.addColorStop(0.7, "#1d110b");
  rail.addColorStop(1, "#0d0705");
  g.fillStyle = rail;
  g.fillRect(0, 0, W, ky);
  g.fillStyle = "#6b0f1d";
  g.fillRect(kx - 2, ky - 4, kw + 4, 4);

  const level = (m: number) => levels[m - FIRST_MIDI] ?? 0;
  const ww = kw / WHITE_COUNT;

  // White keys.
  for (const k of keys) {
    if (k.black) continue;
    const p = level(k.midi);
    const dy = p * 2.5;
    const x = kx + k.x + 0.5;
    const y = ky + dy;
    const h = k.h - dy;
    const body = g.createLinearGradient(0, y, 0, y + h);
    body.addColorStop(0, p > 0 ? "#d9d5cb" : "#ebe8e1");
    body.addColorStop(0.08, "#f8f6f1");
    body.addColorStop(0.9, "#fffefb");
    body.addColorStop(0.93, "#dcd8cf");
    body.addColorStop(1, "#c9c4b9");
    g.fillStyle = body;
    rounded(g, x, y, k.w - 1, h, 2.5);
    g.fill();
    if (p > 0) {
      g.save();
      g.fillStyle = accent;
      g.globalAlpha = Math.min(0.55, p * 0.6);
      rounded(g, x, y, k.w - 1, h, 2.5);
      g.fill();
      g.restore();
    }
    if (k.midi % 12 === 0 && ww >= 12) {
      g.fillStyle = p > 0.3 ? "#1f2a24" : "#9a958b";
      g.font = `${Math.min(10, ww * 0.55)}px ui-sans-serif, system-ui`;
      g.textAlign = "center";
      g.fillText(keyName(k.midi).replace("♯", "#"), x + (k.w - 1) / 2, y + h - Math.max(9, h * 0.1));
    }
  }

  // Shadow cast by the fall board onto the keys.
  const sh = g.createLinearGradient(0, ky, 0, ky + 12);
  sh.addColorStop(0, "rgba(0,0,0,0.45)");
  sh.addColorStop(1, "rgba(0,0,0,0)");
  g.fillStyle = sh;
  g.fillRect(kx, ky, kw, 12);

  // Black keys: a body with a lighter, bevelled top surface.
  for (const k of keys) {
    if (!k.black) continue;
    const p = level(k.midi);
    const dy = p * 2;
    const x = kx + k.x;
    const y = ky + dy - 1;
    const h = k.h - dy;
    g.fillStyle = "rgba(0,0,0,0.35)";
    rounded(g, x + 1.5, y, k.w + 1.5, h + 3, 2);
    g.fill();
    const body = g.createLinearGradient(x, 0, x + k.w, 0);
    body.addColorStop(0, "#050505");
    body.addColorStop(0.5, "#1b1b1b");
    body.addColorStop(1, "#050505");
    g.fillStyle = body;
    rounded(g, x, y, k.w, h, 2);
    g.fill();
    const bevel = h * (p > 0 ? 0.06 : 0.11);
    const inset = k.w * 0.11;
    const top = g.createLinearGradient(0, y, 0, y + h - bevel);
    top.addColorStop(0, "#1a1a1a");
    top.addColorStop(0.75, "#343434");
    top.addColorStop(1, "#4a4a4a");
    g.fillStyle = top;
    rounded(g, x + inset, y, k.w - inset * 2, h - bevel, 1.5);
    g.fill();
    if (p > 0) {
      g.save();
      g.globalAlpha = Math.min(0.85, p * 0.9);
      g.fillStyle = accent;
      g.shadowColor = accent;
      g.shadowBlur = 10 * p;
      rounded(g, x + inset, y, k.w - inset * 2, h - bevel, 1.5);
      g.fill();
      g.restore();
    }
  }

  // Key slip in front of the keys.
  const slip = g.createLinearGradient(0, ky + kh, 0, H);
  slip.addColorStop(0, "#0b0604");
  slip.addColorStop(0.3, "#2a1912");
  slip.addColorStop(1, "#1a0f0a");
  g.fillStyle = slip;
  g.fillRect(0, ky + kh, W, H - ky - kh);
}

// ---------------------------------------------------------------- click-to-play tone

let toneCtx: AudioContext | null = null;

function playTone(midi: number) {
  toneCtx ??= new AudioContext({ latencyHint: "interactive" });
  const ctx = toneCtx;
  void ctx.resume();
  const f = 440 * 2 ** ((midi - 69) / 12);
  const t = ctx.currentTime;
  const out = new GainNode(ctx, { gain: 0 });
  out.gain.setValueAtTime(0, t);
  out.gain.linearRampToValueAtTime(0.22, t + 0.006);
  out.gain.exponentialRampToValueAtTime(0.001, t + 1.8);
  const lp = new BiquadFilterNode(ctx, { type: "lowpass", frequency: Math.min(9000, f * 8), Q: 0.3 });
  out.connect(lp).connect(ctx.destination);
  // A few decaying partials give a soft, piano-like tone.
  [1, 2, 3, 4].forEach((n, i) => {
    const osc = new OscillatorNode(ctx, { type: "sine", frequency: f * n * (1 + 0.0004 * n * n) });
    const gn = new GainNode(ctx, { gain: [1, 0.45, 0.2, 0.1][i] });
    osc.connect(gn).connect(out);
    osc.start(t);
    osc.stop(t + 1.9);
  });
}
