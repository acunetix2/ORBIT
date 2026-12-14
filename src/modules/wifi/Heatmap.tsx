// Wi-Fi heatmap from the walk test: drag each measured room to where it is in your home (and the
// router, if you like), optionally over a picture of your floor plan. Signal between rooms is filled
// in by inverse-distance weighting: an estimate, best with a measurement in every room.
import { ImagePlus, Router, Trash2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/shared/ui";

export interface HeatSpot {
  room: string;
  signal: number;
  x?: number;
  y?: number;
}

const PLAN_KEY = "orbit.wifiWalk.plan";
const ROUTER_KEY = "orbit.wifiWalk.router";
const MAX_PLAN = 1_500_000;

/** Signal (0..100) to a colour: red -> amber -> green -> teal. */
export function heatColor(v: number): [number, number, number] {
  const stops: [number, [number, number, number]][] = [
    [0, [239, 68, 68]],
    [35, [245, 158, 11]],
    [55, [132, 204, 22]],
    [75, [52, 211, 153]],
    [100, [34, 211, 238]],
  ];
  for (let i = 1; i < stops.length; i++) {
    if (v <= stops[i][0]) {
      const [a, ca] = stops[i - 1];
      const [b, cb] = stops[i];
      const t = (v - a) / (b - a);
      return [0, 1, 2].map((k) => Math.round(ca[k] + (cb[k] - ca[k]) * t)) as [number, number, number];
    }
  }
  return stops[stops.length - 1][1];
}

/** Inverse-distance-weighted estimate at (x, y) from placed spots (coordinates 0..1). */
export function idw(spots: { x: number; y: number; signal: number }[], x: number, y: number, power = 2): number {
  let num = 0;
  let den = 0;
  for (const s of spots) {
    const d2 = (s.x - x) ** 2 + (s.y - y) ** 2;
    if (d2 < 1e-6) return s.signal;
    const w = 1 / d2 ** (power / 2);
    num += w * s.signal;
    den += w;
  }
  return den ? num / den : 0;
}

export function Heatmap({ spots, onMove }: { spots: HeatSpot[]; onMove: (room: string, x: number, y: number) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [drag, setDrag] = useState<string | null>(null);
  const [plan, setPlan] = useState<string | null>(() => localStorage.getItem(PLAN_KEY));
  const [router, setRouter] = useState<{ x: number; y: number } | null>(() => {
    try {
      return JSON.parse(localStorage.getItem(ROUTER_KEY) ?? "null");
    } catch {
      return null;
    }
  });
  const file = useRef<HTMLInputElement>(null);
  const [err, setErr] = useState<string | null>(null);

  // Rooms not placed yet start in a row along the bottom.
  const placed = spots.map((s, i) => ({ ...s, x: s.x ?? 0.1 + ((i % 8) / 8) * 0.8, y: s.y ?? 0.88, placed: s.x != null }));

  useEffect(() => {
    const cv = canvas.current!;
    const W = 160;
    const H = 100;
    cv.width = W;
    cv.height = H;
    const g = cv.getContext("2d")!;
    const img = g.createImageData(W, H);
    const pts = placed.filter((p) => p.placed);
    for (let j = 0; j < H; j++)
      for (let i = 0; i < W; i++) {
        const o = (j * W + i) * 4;
        if (!pts.length) {
          img.data[o + 3] = 0;
          continue;
        }
        const v = idw(pts, (i + 0.5) / W, (j + 0.5) / H);
        const [r, gg, b] = heatColor(v);
        img.data[o] = r;
        img.data[o + 1] = gg;
        img.data[o + 2] = b;
        img.data[o + 3] = plan ? 120 : 170;
      }
    g.putImageData(img, 0, 0);
  }, [placed.map((p) => `${p.room}:${p.x.toFixed(3)}:${p.y.toFixed(3)}:${p.signal}:${p.placed}`).join("|"), plan]);

  const at = (e: { clientX: number; clientY: number }) => {
    const r = box.current!.getBoundingClientRect();
    return { x: Math.max(0.02, Math.min(0.98, (e.clientX - r.left) / r.width)), y: Math.max(0.03, Math.min(0.97, (e.clientY - r.top) / r.height)) };
  };

  const pickPlan = async (f: File | undefined) => {
    setErr(null);
    if (!f) return;
    if (!/^image\/(png|jpeg|webp)$/.test(f.type)) return setErr("Use a PNG, JPEG or WebP picture.");
    const url = await new Promise<string>((res, rej) => {
      const fr = new FileReader();
      fr.onload = () => res(String(fr.result));
      fr.onerror = () => rej(fr.error);
      fr.readAsDataURL(f);
    });
    if (url.length > MAX_PLAN) return setErr("That picture is too large (keep it under about 1 MB).");
    localStorage.setItem(PLAN_KEY, url);
    setPlan(url);
  };

  return (
    <div>
      <div
        ref={box}
        className="relative aspect-[16/10] w-full touch-none overflow-hidden rounded-xl border border-line bg-bg-sunken select-none"
        onPointerMove={(e) => {
          if (!drag) return;
          const p = at(e);
          if (drag === "__router") setRouter(p);
          else onMove(drag, p.x, p.y);
        }}
        onPointerUp={() => {
          if (drag === "__router" && router) localStorage.setItem(ROUTER_KEY, JSON.stringify(router));
          setDrag(null);
        }}
        onPointerLeave={() => setDrag(null)}
      >
        {plan && <img src={plan} alt="" className="pointer-events-none absolute inset-0 size-full object-contain opacity-70" />}
        {!plan && (
          <div className="pointer-events-none absolute inset-0 opacity-30" style={{ backgroundImage: "linear-gradient(var(--orbit-line) 1px, transparent 1px), linear-gradient(90deg, var(--orbit-line) 1px, transparent 1px)", backgroundSize: "40px 40px" }} />
        )}
        <canvas ref={canvas} className="pointer-events-none absolute inset-0 size-full" style={{ imageRendering: "auto", filter: "blur(6px)" }} />

        {router && (
          <button
            className="absolute -translate-x-1/2 -translate-y-1/2 cursor-grab rounded-full border-2 border-white bg-black/70 p-1.5 text-white shadow-lg active:cursor-grabbing"
            style={{ left: `${router.x * 100}%`, top: `${router.y * 100}%` }}
            onPointerDown={(e) => (e.currentTarget.setPointerCapture(e.pointerId), setDrag("__router"))}
            aria-label="Router (drag to place)"
            title="Router"
          >
            <Router className="size-4" />
          </button>
        )}
        {placed.map((p) => {
          const [r, g, b] = heatColor(p.signal);
          return (
            <button
              key={p.room}
              className="absolute flex -translate-x-1/2 -translate-y-1/2 cursor-grab flex-col items-center active:cursor-grabbing"
              style={{ left: `${p.x * 100}%`, top: `${p.y * 100}%` }}
              onPointerDown={(e) => (e.currentTarget.setPointerCapture(e.pointerId), setDrag(p.room))}
              aria-label={`${p.room}, ${p.signal}%: drag to place`}
            >
              <span className="grid size-8 place-items-center rounded-full border-2 border-white text-[11px] font-bold text-black shadow-lg" style={{ background: `rgb(${r},${g},${b})` }}>
                {p.signal}
              </span>
              <span className="mt-1 rounded bg-black/70 px-1.5 py-0.5 text-[10px] whitespace-nowrap text-white">{p.room}</span>
            </button>
          );
        })}
        {!spots.length && <div className="absolute inset-0 grid place-items-center text-[13px] text-fg-muted">Measure a few rooms first, then drag them here.</div>}
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-fg-muted">
        <span>Drag rooms to where they are.</span>
        {placed.some((p) => !p.placed) && <span className="text-medium">Rooms along the bottom aren't placed yet.</span>}
        <div className="ml-auto flex items-center gap-1.5">
          {!router && (
            <Button size="sm" variant="ghost" icon={Router} onClick={() => setRouter({ x: 0.5, y: 0.5 })}>
              Add router
            </Button>
          )}
          <Button size="sm" variant="ghost" icon={ImagePlus} onClick={() => file.current?.click()}>
            {plan ? "Change floor plan" : "Floor plan picture"}
          </Button>
          {plan && (
            <Button size="sm" variant="ghost" icon={Trash2} onClick={() => (localStorage.removeItem(PLAN_KEY), setPlan(null))} aria-label="Remove floor plan" />
          )}
          <input ref={file} type="file" accept="image/png,image/jpeg,image/webp" className="hidden" onChange={(e) => void pickPlan(e.target.files?.[0])} />
        </div>
      </div>
      {err && <p className="mt-1 text-xs text-critical">{err}</p>}
      <div className="mt-2 flex items-center gap-2 text-[10px] text-fg-subtle">
        Weak
        <span className="h-2 w-40 rounded-full" style={{ background: "linear-gradient(90deg, rgb(239,68,68), rgb(245,158,11), rgb(132,204,22), rgb(52,211,153), rgb(34,211,238))" }} />
        Excellent · filled in between rooms (an estimate)
      </div>
    </div>
  );
}
