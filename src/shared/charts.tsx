import { useId, useMemo, useRef, useState, type ReactNode } from "react";

/** Smooth path through points (Catmull-Rom converted to cubic Beziers, clamped to the plot). */
function smooth(pts: { x: number; y: number }[], top: number, bottom: number): string {
  if (!pts.length) return "";
  let d = `M${pts[0].x.toFixed(1)},${pts[0].y.toFixed(1)}`;
  const clamp = (v: number) => Math.max(top, Math.min(bottom, v));
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[i - 1] ?? pts[i];
    const p1 = pts[i];
    const p2 = pts[i + 1];
    const p3 = pts[i + 2] ?? p2;
    const c1x = p1.x + (p2.x - p0.x) / 6;
    const c1y = clamp(p1.y + (p2.y - p0.y) / 6);
    const c2x = p2.x - (p3.x - p1.x) / 6;
    const c2y = clamp(p2.y - (p3.y - p1.y) / 6);
    d += `C${c1x.toFixed(1)},${c1y.toFixed(1)} ${c2x.toFixed(1)},${c2y.toFixed(1)} ${p2.x.toFixed(1)},${p2.y.toFixed(1)}`;
  }
  return d;
}

export interface AreaSeries {
  values: (number | null)[];
  color: string;
  label: string;
  /** Draw below the baseline (mirrored), e.g. download under upload. */
  mirrored?: boolean;
}

/**
 * Live area chart: smooth gradient-filled lines, a glowing "now" dot, and a hover crosshair
 * that reads out every series at the pointed time. Real samples only; gaps break the line.
 */
export function AreaChart({
  times,
  series,
  max,
  height = 80,
  windowMs = 60_000,
  gapMs = 3500,
  format = (v) => v.toFixed(1),
  label,
  grid = true,
}: {
  times: number[];
  series: AreaSeries[];
  max: number;
  height?: number;
  windowMs?: number;
  gapMs?: number;
  format?: (v: number) => string;
  label: string;
  grid?: boolean;
}) {
  const id = useId().replace(/:/g, "");
  const box = useRef<HTMLDivElement>(null);
  const [hover, setHover] = useState<number | null>(null);
  const W = 600;
  const H = 100;
  const mirrored = series.some((s) => s.mirrored);
  const base = mirrored ? H / 2 : H;
  const span = mirrored ? H / 2 - 2 : H - 4;
  const end = times[times.length - 1] ?? Date.now();
  const start = end - windowMs;

  const drawn = useMemo(() => {
    const x = (t: number) => ((t - start) / windowMs) * W;
    return series.map((s) => {
      const y = (v: number) => base + (s.mirrored ? 1 : -1) * (Math.max(0, Math.min(max, v)) / (max || 1)) * span;
      const segs: { x: number; y: number }[][] = [];
      let cur: { x: number; y: number }[] = [];
      let prevT = -Infinity;
      times.forEach((t, i) => {
        const v = s.values[i];
        if (t < start - gapMs) return;
        if (v == null || !Number.isFinite(v) || t - prevT > gapMs) {
          if (cur.length) segs.push(cur);
          cur = [];
        }
        if (v != null && Number.isFinite(v)) cur.push({ x: x(t), y: y(v) });
        prevT = t;
      });
      if (cur.length) segs.push(cur);
      const top = s.mirrored ? base : 0;
      const bottom = s.mirrored ? H : base;
      const lines = segs.map((seg) => smooth(seg, top, bottom));
      const areas = segs.flatMap((seg, k) => (seg.length > 1 ? [`${lines[k]}L${seg[seg.length - 1].x.toFixed(1)},${base}L${seg[0].x.toFixed(1)},${base}Z`] : []));
      const lastSeg = segs[segs.length - 1];
      const tip = lastSeg?.[lastSeg.length - 1] ?? null;
      return { lines, areas, tip };
    });
  }, [times, series, max, start, windowMs, gapMs, base, span]);

  // Hovered sample index (nearest timestamp to the pointer).
  let hi: number | null = null;
  if (hover != null && times.length) {
    const t = start + hover * windowMs;
    let best = Infinity;
    times.forEach((tt, i) => {
      const d = Math.abs(tt - t);
      if (d < best) {
        best = d;
        hi = i;
      }
    });
  }
  const hx = hi != null ? ((times[hi] - start) / windowMs) * 100 : null;
  const ago = hi != null ? Math.round((end - times[hi]) / 1000) : 0;

  return (
    <div
      ref={box}
      className="relative h-full w-full select-none"
      style={{ height }}
      role="img"
      aria-label={label}
      onPointerMove={(e) => {
        const r = box.current!.getBoundingClientRect();
        setHover(Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)));
      }}
      onPointerLeave={() => setHover(null)}
    >
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="absolute inset-0 size-full overflow-visible">
        <defs>
          {series.map((s, i) => (
            <linearGradient key={i} id={`${id}g${i}`} x1="0" x2="0" y1={s.mirrored ? "1" : "0"} y2={s.mirrored ? "0" : "1"}>
              <stop offset="0%" stopColor={s.color} stopOpacity="0.45" />
              <stop offset="100%" stopColor={s.color} stopOpacity="0" />
            </linearGradient>
          ))}
        </defs>
        {grid &&
          [0.25, 0.5, 0.75].map((f) => <line key={f} x1="0" x2={W} y1={H * f} y2={H * f} stroke="var(--orbit-line)" strokeOpacity={mirrored && f === 0.5 ? 0.9 : 0.45} strokeDasharray={mirrored && f === 0.5 ? undefined : "3 5"} vectorEffect="non-scaling-stroke" />)}
        {drawn.map((d, i) => (
          <g key={i}>
            {d.areas.map((a, k) => (
              <path key={k} d={a} fill={`url(#${id}g${i})`} />
            ))}
            {d.lines.map((l, k) => (
              <path key={k} d={l} fill="none" stroke={series[i].color} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" style={{ filter: `drop-shadow(0 0 3px ${series[i].color})` }} />
            ))}
          </g>
        ))}
      </svg>
      {drawn.map(
        (d, i) =>
          d.tip && (
            <span key={i} className="pointer-events-none absolute size-2 -translate-x-1/2 -translate-y-1/2 rounded-full" style={{ left: `${(d.tip.x / W) * 100}%`, top: `${(d.tip.y / H) * 100}%`, background: series[i].color, boxShadow: `0 0 0 3px color-mix(in srgb, ${series[i].color} 30%, transparent), 0 0 10px ${series[i].color}` }}>
              <span className="absolute inset-0 animate-ping rounded-full" style={{ background: series[i].color, opacity: 0.5 }} />
            </span>
          ),
      )}
      {hx != null && hi != null && (
        <>
          <div className="pointer-events-none absolute inset-y-0 w-px bg-fg/40" style={{ left: `${hx}%` }} />
          <div className={`pointer-events-none absolute top-0 z-10 rounded-md border border-line bg-bg-raised/95 px-2 py-1 text-[11px] whitespace-nowrap shadow-lg backdrop-blur ${hx > 60 ? "-translate-x-[calc(100%+8px)]" : "translate-x-2"}`} style={{ left: `${hx}%` }}>
            <div className="text-fg-subtle">{ago <= 1 ? "now" : `${ago}s ago`}</div>
            {series.map((s, i) => {
              const v = s.values[hi!];
              return (
                <div key={i} className="flex items-center gap-1.5">
                  <span className="size-2 rounded-full" style={{ background: s.color }} />
                  <span className="text-fg-muted">{s.label}</span>
                  <span className="tabular ml-auto pl-2 font-semibold">{v == null ? "n/a" : format(v)}</span>
                </div>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
}

/** 270-degree gauge with a gradient arc, tick marks and a smooth transition between values. */
export function Gauge({ value, color, size = 84, thickness = 8, children, label }: { value: number | null; color: string; size?: number; thickness?: number; children?: ReactNode; label: string }) {
  const id = useId().replace(/:/g, "");
  const r = (size - thickness) / 2 - 3;
  const c = 2 * Math.PI * r;
  const arc = 0.75; // a 270-degree gauge, open at the bottom
  const v = value == null ? 0 : Math.max(0, Math.min(100, value)) / 100;
  return (
    <div className="relative shrink-0" style={{ width: size, height: size }} role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={value ?? undefined}>
      <svg viewBox={`0 0 ${size} ${size}`} className="size-full" style={{ transform: "rotate(135deg)" }}>
        <defs>
          <linearGradient id={`${id}r`} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor={color} stopOpacity="0.55" />
            <stop offset="100%" stopColor={color} />
          </linearGradient>
        </defs>
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--orbit-line)" strokeWidth={thickness} strokeDasharray={`${c * arc} ${c}`} strokeLinecap="round" />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke={`url(#${id}r)`}
          strokeWidth={thickness}
          strokeLinecap="round"
          strokeDasharray={`${c * arc * v} ${c}`}
          style={{ transition: "stroke-dasharray 700ms cubic-bezier(.2,.8,.2,1)", filter: `drop-shadow(0 0 4px ${color})` }}
        />
        {Array.from({ length: 11 }, (_, i) => {
          const a = (i / 10) * arc * 2 * Math.PI;
          const r1 = r + thickness / 2 + 2;
          const r2 = r1 + (i % 5 === 0 ? 3 : 1.5);
          return <line key={i} x1={size / 2 + r1 * Math.cos(a)} y1={size / 2 + r1 * Math.sin(a)} x2={size / 2 + r2 * Math.cos(a)} y2={size / 2 + r2 * Math.sin(a)} stroke="var(--orbit-fg-subtle)" strokeOpacity="0.5" strokeWidth="1" />;
        })}
      </svg>
      <div className="absolute inset-0 grid place-items-center text-center">{children}</div>
    </div>
  );
}

/** Small vertical bars, one per item (e.g. per-core load), with hover titles. */
export function MiniBars({ values, color, max = 100, height = 36, labels }: { values: number[]; color: string; max?: number; height?: number; labels?: string[] }) {
  return (
    <div className="flex items-end gap-[2px]" style={{ height }}>
      {values.map((v, i) => (
        <div key={i} className="relative flex-1 overflow-hidden rounded-sm bg-bg-sunken" style={{ height: "100%" }} title={`${labels?.[i] ?? `#${i + 1}`}: ${v.toFixed(0)}%`}>
          <div className="absolute inset-x-0 bottom-0 rounded-sm" style={{ height: `${Math.max(2, Math.min(100, (v / max) * 100))}%`, background: `linear-gradient(to top, color-mix(in srgb, ${color} 55%, transparent), ${color})`, transition: "height 600ms cubic-bezier(.2,.8,.2,1)" }} />
        </div>
      ))}
    </div>
  );
}

/** Ring gauge for a single percentage (battery health, charge). */
export function Ring({ value, size = 120, stroke = 10, color = "var(--orbit-accent)", children, label }: { value: number | null; size?: number; stroke?: number; color?: string; children?: ReactNode; label: string }) {
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const v = value == null ? 0 : Math.max(0, Math.min(100, value));
  return (
    <div className="relative grid place-items-center" style={{ width: size, height: size }} role="img" aria-label={label}>
      <svg width={size} height={size} className="-rotate-90">
        <circle cx={size / 2} cy={size / 2} r={r} stroke="var(--orbit-line)" strokeWidth={stroke} fill="none" />
        {value != null && (
          <circle cx={size / 2} cy={size / 2} r={r} stroke={color} strokeWidth={stroke} fill="none" strokeDasharray={c} strokeDashoffset={c * (1 - v / 100)} strokeLinecap="round" style={{ transition: "stroke-dashoffset .6s ease" }} />
        )}
      </svg>
      <div className="absolute inset-0 grid place-items-center text-center"><div>{children}</div></div>
    </div>
  );
}
