// Canvas visualizations for the Media page. One requestAnimationFrame loop reads the analysers,
// feeds the Analyzer, and draws the chosen mode. Colours follow ORBIT's palette.
import { useEffect, useRef } from "react";
import type { Analyzer } from "./analysis";
import { FrameBuffers, type Engine } from "./engine";

export type VisMode = "orbit" | "spectrum" | "wave" | "spectrogram" | "stereo";

const ACCENT = [46, 224, 111] as const;
const INFO = [76, 155, 255] as const;
const VIOLET = [160, 123, 255] as const;
const BG = "7,11,9";

const rgba = (c: readonly number[], a: number) => `rgba(${c[0]},${c[1]},${c[2]},${a})`;
const mix = (a: readonly number[], b: readonly number[], t: number) => a.map((v, i) => Math.round(v + (b[i] - v) * t));
/** Green → blue → violet across 0..1. */
const ramp = (t: number) => (t < 0.5 ? mix(ACCENT, INFO, t * 2) : mix(INFO, VIOLET, (t - 0.5) * 2));

// Spectrogram colour map: black → indigo → magenta → orange → yellow.
const HEAT: [number, number, number][] = [
  [4, 6, 8],
  [26, 11, 61],
  [91, 26, 138],
  [194, 48, 122],
  [255, 122, 61],
  [255, 224, 102],
];
function heat(t: number): [number, number, number] {
  const x = Math.max(0, Math.min(0.9999, t)) * (HEAT.length - 1);
  const i = Math.floor(x);
  const u = x - i;
  const a = HEAT[i];
  const b = HEAT[i + 1];
  return [a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u, a[2] + (b[2] - a[2]) * u];
}

/** Log-spaced frequency bands → 0..1 levels. */
function logBands(freqDb: Float32Array, binHz: number, count: number, lo = 35, hi = 16000, floor = -95, ceil = -20): Float32Array {
  const out = new Float32Array(count);
  const ll = Math.log(lo);
  const lh = Math.log(hi);
  for (let b = 0; b < count; b++) {
    const f0 = Math.exp(ll + ((lh - ll) * b) / count);
    const f1 = Math.exp(ll + ((lh - ll) * (b + 1)) / count);
    const i0 = Math.max(1, Math.floor(f0 / binHz));
    const i1 = Math.max(i0, Math.min(freqDb.length - 1, Math.ceil(f1 / binHz)));
    let m = -140;
    for (let i = i0; i <= i1; i++) m = Math.max(m, freqDb[i]);
    // Gentle tilt so highs (naturally quieter) still show.
    const tilt = (b / count) * 10;
    out[b] = Math.max(0, Math.min(1, (m + tilt - floor) / (ceil - floor)));
  }
  return out;
}

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  hue: number;
}

export function Visualizer({
  engine,
  analyzer,
  mode,
  sensitivity,
  className,
}: {
  engine: Engine | null;
  analyzer: Analyzer;
  mode: VisMode;
  sensitivity: number;
  className?: string;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const modeRef = useRef(mode);
  modeRef.current = mode;
  const sensRef = useRef(sensitivity);
  sensRef.current = sensitivity;

  useEffect(() => {
    const cv = canvas.current;
    if (!cv) return;
    const g = cv.getContext("2d", { alpha: false })!;
    let w = 0;
    let h = 0;
    let dpr = 1;
    const buf = engine ? new FrameBuffers(engine) : null;
    const peaks = new Float32Array(128);
    const smooth = new Float32Array(128);
    const particles: Particle[] = [];
    let spectro: HTMLCanvasElement | null = null;
    let lastBeatSeen = 0;
    let angle = 0;
    let lastMode = modeRef.current;
    let raf = 0;
    let prev = performance.now();
    const resize = () => {
      dpr = Math.min(2, window.devicePixelRatio || 1);
      const r = cv.getBoundingClientRect();
      w = Math.max(1, Math.round(r.width * dpr));
      h = Math.max(1, Math.round(r.height * dpr));
      if (cv.width !== w || cv.height !== h) {
        cv.width = w;
        cv.height = h;
        g.fillStyle = `rgb(${BG})`;
        g.fillRect(0, 0, w, h);
        spectro = null;
      }
    };
    const ro = new ResizeObserver(resize);
    ro.observe(cv);
    resize();


    const frame = (now: number) => {
      raf = requestAnimationFrame(frame);
      const dt = Math.min(0.05, (now - prev) / 1000);
      prev = now;
      const m = modeRef.current;
      if (m !== lastMode) {
        lastMode = m;
        g.fillStyle = `rgb(${BG})`;
        g.fillRect(0, 0, w, h);
      }
      if (!engine || !buf) {
        drawIdle(now);
        return;
      }
      buf.read(engine);
      const snap = analyzer.update({ now, sampleRate: engine.ctx.sampleRate, freqDb: buf.freqDb, timeL: buf.timeL, timeR: buf.timeR, timeK: buf.timeK });
      const binHz = engine.ctx.sampleRate / engine.analyser.fftSize;
      const gain = sensRef.current;
      const beat = snap.lastBeatAt > lastBeatSeen;
      if (beat) lastBeatSeen = snap.lastBeatAt;
      const sinceBeat = (now - snap.lastBeatAt) / 1000;
      const pulse = Math.max(0, 1 - sinceBeat * 3.5);

      if (m === "orbit") drawOrbit(binHz, gain, pulse, beat, dt, snap.rmsDb);
      else if (m === "spectrum") drawSpectrum(binHz, gain, dt);
      else if (m === "wave") drawWave(gain);
      else if (m === "spectrogram") drawSpectrogram(binHz, gain);
      else drawStereo(gain, snap.correlation);
    };

    function drawIdle(now: number) {
      g.fillStyle = `rgb(${BG})`;
      g.fillRect(0, 0, w, h);
      const cx = w / 2;
      const cy = h / 2;
      const R = Math.min(w, h) * 0.2;
      g.lineWidth = 1.5 * dpr;
      for (let i = 0; i < 3; i++) {
        g.strokeStyle = rgba(ramp(i / 2), 0.18);
        g.beginPath();
        g.ellipse(cx, cy, R * (1.2 + i * 0.35), R * (0.45 + i * 0.12), -0.35, 0, Math.PI * 2);
        g.stroke();
        const a = now / (1400 + i * 700) + i * 2;
        g.fillStyle = rgba(ramp(i / 2), 0.7);
        g.beginPath();
        g.arc(cx + Math.cos(a) * R * (1.2 + i * 0.35) * Math.cos(-0.35) - Math.sin(a) * R * (0.45 + i * 0.12) * Math.sin(-0.35), cy + Math.cos(a) * R * (1.2 + i * 0.35) * Math.sin(-0.35) + Math.sin(a) * R * (0.45 + i * 0.12) * Math.cos(-0.35), 3 * dpr, 0, Math.PI * 2);
        g.fill();
      }
    }

    function drawOrbit(binHz: number, gain: number, pulse: number, beat: boolean, dt: number, rmsDb: number) {
      // Motion trail.
      g.fillStyle = `rgba(${BG},0.28)`;
      g.fillRect(0, 0, w, h);
      const N = 72;
      const lv = logBands(buf!.freqDb, binHz, N, 35, 14000);
      for (let i = 0; i < N; i++) smooth[i] += (Math.min(1, lv[i] * gain) - smooth[i]) * (lv[i] * gain > smooth[i] ? 0.6 : 0.18);
      let bass = 0;
      for (let i = 0; i < 10; i++) bass += smooth[i];
      bass /= 10;
      const cx = w / 2;
      const cy = h / 2;
      const base = Math.min(w, h) * 0.17;
      const R = base * (1 + bass * 0.22 + pulse * 0.08);
      const loud = Math.max(0, Math.min(1, (rmsDb + 50) / 40));
      angle += dt * (0.15 + loud * 0.9);

      // Glow core.
      const core = g.createRadialGradient(cx, cy, 0, cx, cy, R * 1.1);
      core.addColorStop(0, rgba(ACCENT, 0.32 + pulse * 0.35));
      core.addColorStop(0.55, rgba(INFO, 0.12 + pulse * 0.12));
      core.addColorStop(1, rgba(INFO, 0));
      g.fillStyle = core;
      g.beginPath();
      g.arc(cx, cy, R * 1.1, 0, Math.PI * 2);
      g.fill();
      g.strokeStyle = rgba(ACCENT, 0.55 + pulse * 0.4);
      g.lineWidth = 2 * dpr;
      g.beginPath();
      g.arc(cx, cy, R * 0.62, 0, Math.PI * 2);
      g.stroke();

      // Radial bars, mirrored for symmetry.
      const total = N * 2;
      g.lineCap = "round";
      g.lineWidth = Math.max(2, ((Math.PI * 2 * R) / total) * 0.55);
      for (let k = 0; k < total; k++) {
        const i = k < N ? k : total - 1 - k;
        const v = smooth[i];
        const a = angle + (k / total) * Math.PI * 2 - Math.PI / 2;
        const len = 4 * dpr + v * base * 1.35;
        const c = ramp(i / N);
        g.strokeStyle = rgba(c, 0.35 + v * 0.65);
        g.beginPath();
        g.moveTo(cx + Math.cos(a) * R, cy + Math.sin(a) * R);
        g.lineTo(cx + Math.cos(a) * (R + len), cy + Math.sin(a) * (R + len));
        g.stroke();
      }

      // Tilted orbit rings with planets.
      for (let r = 0; r < 2; r++) {
        const rx = R * (2.05 + r * 0.45);
        const ry = R * (0.55 + r * 0.16);
        const tilt = -0.35 + r * 0.7;
        g.strokeStyle = rgba(r ? VIOLET : INFO, 0.22 + pulse * 0.2);
        g.lineWidth = 1.2 * dpr;
        g.beginPath();
        g.ellipse(cx, cy, rx, ry, tilt, 0, Math.PI * 2);
        g.stroke();
        const a = angle * (r ? -1.6 : 2.2) + r;
        const px = cx + Math.cos(a) * rx * Math.cos(tilt) - Math.sin(a) * ry * Math.sin(tilt);
        const py = cy + Math.cos(a) * rx * Math.sin(tilt) + Math.sin(a) * ry * Math.cos(tilt);
        g.fillStyle = rgba(r ? VIOLET : ACCENT, 0.95);
        g.beginPath();
        g.arc(px, py, (3 + bass * 4) * dpr, 0, Math.PI * 2);
        g.fill();
      }

      // Beat particles.
      if (beat) {
        const n = 18 + Math.round(bass * 30);
        for (let i = 0; i < n; i++) {
          const a = Math.random() * Math.PI * 2;
          const s = (120 + Math.random() * 260) * dpr;
          particles.push({ x: cx + Math.cos(a) * R, y: cy + Math.sin(a) * R, vx: Math.cos(a) * s, vy: Math.sin(a) * s, life: 1, hue: Math.random() });
        }
        if (particles.length > 400) particles.splice(0, particles.length - 400);
      }
      for (let i = particles.length - 1; i >= 0; i--) {
        const p = particles[i];
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.vx *= 0.97;
        p.vy *= 0.97;
        p.life -= dt * 1.1;
        if (p.life <= 0) {
          particles.splice(i, 1);
          continue;
        }
        g.fillStyle = rgba(ramp(p.hue), p.life * 0.9);
        g.beginPath();
        g.arc(p.x, p.y, 1.6 * dpr * (0.5 + p.life), 0, Math.PI * 2);
        g.fill();
      }
    }

    function drawSpectrum(binHz: number, gain: number, dt: number) {
      g.fillStyle = `rgb(${BG})`;
      g.fillRect(0, 0, w, h);
      const N = 96;
      const lv = logBands(buf!.freqDb, binHz, N);
      const padB = 22 * dpr;
      const H = h - padB - 10 * dpr;
      const bw = w / N;
      // Grid.
      g.strokeStyle = "rgba(255,255,255,0.05)";
      g.lineWidth = 1;
      for (let i = 1; i < 4; i++) {
        const y = 10 * dpr + (H * i) / 4;
        g.beginPath();
        g.moveTo(0, y);
        g.lineTo(w, y);
        g.stroke();
      }
      const grad = g.createLinearGradient(0, h - padB, 0, 10 * dpr);
      grad.addColorStop(0, rgba(ACCENT, 0.95));
      grad.addColorStop(0.6, rgba(INFO, 0.95));
      grad.addColorStop(1, rgba(VIOLET, 0.95));
      for (let i = 0; i < N; i++) {
        const v = Math.min(1, lv[i] * gain);
        smooth[i] += (v - smooth[i]) * (v > smooth[i] ? 0.7 : 0.25);
        peaks[i] = Math.max(peaks[i] - dt * 0.6, smooth[i]);
        const bh = smooth[i] * H;
        g.fillStyle = grad;
        g.fillRect(i * bw + bw * 0.15, h - padB - bh, bw * 0.7, bh);
        g.fillStyle = "rgba(255,255,255,0.8)";
        g.fillRect(i * bw + bw * 0.15, h - padB - peaks[i] * H - 2 * dpr, bw * 0.7, 2 * dpr);
      }
      // Frequency labels.
      g.fillStyle = "rgba(200,215,208,0.55)";
      g.font = `${11 * dpr}px Manrope Variable, sans-serif`;
      g.textAlign = "center";
      const ll = Math.log(35);
      const lh = Math.log(16000);
      for (const f of [50, 100, 250, 500, 1000, 2500, 5000, 10000]) {
        const x = ((Math.log(f) - ll) / (lh - ll)) * w;
        g.fillText(f >= 1000 ? `${f / 1000}k` : String(f), x, h - 6 * dpr);
      }
    }

    function drawWave(gain: number) {
      g.fillStyle = `rgba(${BG},0.45)`;
      g.fillRect(0, 0, w, h);
      const L = buf!.timeL;
      const R = buf!.timeR;
      // Trigger on a rising zero crossing so the trace stands still.
      let start = 0;
      for (let i = 1; i < L.length / 2; i++)
        if (L[i - 1] < 0 && L[i] >= 0) {
          start = i;
          break;
        }
      const n = Math.min(L.length - start, 1024);
      const mid = h / 2;
      g.strokeStyle = "rgba(255,255,255,0.06)";
      g.beginPath();
      g.moveTo(0, mid);
      g.lineTo(w, mid);
      g.stroke();
      for (const [data, c, off] of [
        [R, INFO, 0],
        [L, ACCENT, 0],
      ] as const) {
        g.strokeStyle = rgba(c, 0.9);
        g.lineWidth = 2 * dpr;
        g.shadowColor = rgba(c, 0.8);
        g.shadowBlur = 12 * dpr;
        g.beginPath();
        for (let i = 0; i < n; i++) {
          const x = (i / (n - 1)) * w;
          const y = mid - Math.max(-1, Math.min(1, data[start + i] * gain * 1.6)) * (h * 0.42) + off;
          if (i) g.lineTo(x, y);
          else g.moveTo(x, y);
        }
        g.stroke();
      }
      g.shadowBlur = 0;
    }

    function drawSpectrogram(binHz: number, gain: number) {
      if (!spectro || spectro.width !== w || spectro.height !== h) {
        spectro = document.createElement("canvas");
        spectro.width = w;
        spectro.height = h;
        const sg = spectro.getContext("2d")!;
        sg.fillStyle = "rgb(4,6,8)";
        sg.fillRect(0, 0, w, h);
      }
      const sg = spectro.getContext("2d")!;
      const step = Math.max(1, Math.round(2 * dpr));
      sg.drawImage(spectro, -step, 0);
      const col = sg.createImageData(step, h);
      const ll = Math.log(30);
      const lh = Math.log(18000);
      const fd = buf!.freqDb;
      for (let y = 0; y < h; y++) {
        const f = Math.exp(lh - ((lh - ll) * y) / h);
        const i = Math.min(fd.length - 1, Math.max(1, Math.round(f / binHz)));
        const t = Math.max(0, Math.min(1, ((fd[i] + (1 - y / h) * 8 + 100) / 80) * gain));
        const [r, gg, b] = heat(t);
        for (let s = 0; s < step; s++) {
          const o = (y * step + s) * 4;
          col.data[o] = r;
          col.data[o + 1] = gg;
          col.data[o + 2] = b;
          col.data[o + 3] = 255;
        }
      }
      sg.putImageData(col, w - step, 0);
      g.drawImage(spectro, 0, 0);
      g.fillStyle = "rgba(230,240,235,0.6)";
      g.font = `${11 * dpr}px Manrope Variable, sans-serif`;
      g.textAlign = "left";
      for (const f of [100, 500, 1000, 5000, 10000]) {
        const y = ((lh - Math.log(f)) / (lh - ll)) * h;
        g.fillText(f >= 1000 ? `${f / 1000} kHz` : `${f} Hz`, 8 * dpr, y + 4 * dpr);
      }
    }

    function drawStereo(gain: number, correlation: number | null) {
      g.fillStyle = `rgba(${BG},0.2)`;
      g.fillRect(0, 0, w, h);
      const cx = w / 2;
      const cy = h / 2 - 10 * dpr;
      const S = Math.min(w, h) * 0.4;
      g.strokeStyle = "rgba(255,255,255,0.07)";
      g.lineWidth = 1;
      g.beginPath();
      g.moveTo(cx - S, cy);
      g.lineTo(cx + S, cy);
      g.moveTo(cx, cy - S);
      g.lineTo(cx, cy + S);
      g.moveTo(cx - S * 0.7, cy - S * 0.7);
      g.lineTo(cx + S * 0.7, cy + S * 0.7);
      g.moveTo(cx + S * 0.7, cy - S * 0.7);
      g.lineTo(cx - S * 0.7, cy + S * 0.7);
      g.stroke();
      g.fillStyle = "rgba(200,215,208,0.5)";
      g.font = `${11 * dpr}px Manrope Variable, sans-serif`;
      g.textAlign = "center";
      g.fillText("L", cx - S * 0.75, cy - S * 0.75);
      g.fillText("R", cx + S * 0.75, cy - S * 0.75);
      g.fillText("Mono", cx, cy - S - 6 * dpr);
      const L = buf!.timeL;
      const R = buf!.timeR;
      for (let i = 0; i < L.length; i += 2) {
        const l = L[i] * gain * 1.5;
        const r = R[i] * gain * 1.5;
        const x = cx + ((r - l) / Math.SQRT2) * S;
        const y = cy - ((l + r) / Math.SQRT2) * S;
        const c = ramp(Math.min(1, Math.abs(l - r) * 3));
        g.fillStyle = rgba(c, 0.55);
        g.fillRect(x, y, 1.6 * dpr, 1.6 * dpr);
      }
      // Correlation meter: −1 (out of phase) … +1 (mono).
      const mw = Math.min(w * 0.6, 420 * dpr);
      const mx = cx - mw / 2;
      const my = h - 22 * dpr;
      g.fillStyle = "rgba(255,255,255,0.08)";
      g.fillRect(mx, my, mw, 6 * dpr);
      if (correlation != null) {
        const x = mx + ((correlation + 1) / 2) * mw;
        g.fillStyle = correlation < 0 ? "rgb(255,90,95)" : rgba(ACCENT, 1);
        g.fillRect(Math.min(cx, x), my, Math.abs(x - cx), 6 * dpr);
      }
      g.fillStyle = "rgba(200,215,208,0.6)";
      g.textAlign = "left";
      g.fillText("−1", mx - 18 * dpr, my + 7 * dpr);
      g.textAlign = "right";
      g.fillText("+1", mx + mw + 18 * dpr, my + 7 * dpr);
    }

    raf = requestAnimationFrame(frame);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
    };
  }, [engine, analyzer]);

  return <canvas ref={canvas} className={className} aria-label="Audio visualization" role="img" />;
}
