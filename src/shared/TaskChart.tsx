import { useMemo, useRef, useState } from "react";

export interface ChartSeries {
  /** One value per timestamp in `times`; null leaves a gap. */
  values: (number | null)[];
  color: string;
  /** Dashed line, as Task Manager draws "Receive" against a solid "Send". */
  dashed?: boolean;
  label: string;
}

/**
 * Performance graph modelled on Windows Task Manager: a framed plot with a 10 x 10 grid
 * whose vertical lines scroll with time, a thin line over a light fill, the newest sample
 * at the right edge, and corner labels for scale and time span. Only real samples are
 * drawn; a gap longer than `gapMs` breaks the line instead of interpolating.
 */
export function TaskChart({
  times,
  series,
  windowMs = 60_000,
  now,
  max,
  height = 120,
  topLeft,
  topRight,
  bottomLeft = "60 seconds",
  bottomRight = "0",
  gapMs = 3500,
  compact,
  label,
  format = (v) => (Math.abs(v) >= 100 ? v.toFixed(0) : v.toFixed(1)),
}: {
  times: number[];
  series: ChartSeries[];
  windowMs?: number;
  now?: number;
  /** Fixed top of the scale. Omit for a "nice" auto scale (returned via topRight callback). */
  max: number;
  height?: number;
  topLeft?: string;
  topRight?: string;
  bottomLeft?: string;
  bottomRight?: string;
  gapMs?: number;
  /** Hide the corner labels (for small cards). */
  compact?: boolean;
  label: string;
  /** Formats a value in the hover tooltip. */
  format?: (v: number) => string;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [hoverX, setHoverX] = useState<number | null>(null);
  const W = 600;
  const H = 100;
  const end = now ?? times[times.length - 1] ?? Date.now();
  const start = end - windowMs;
  const main = series[0]?.color ?? "var(--orbit-accent)";

  const paths = useMemo(() => {
    const x = (t: number) => ((t - start) / windowMs) * W;
    const y = (v: number) => H - (Math.max(0, Math.min(max, v)) / (max || 1)) * H;
    return series.map((s) => {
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
      const line = segs.map((seg) => seg.map((p, k) => `${k ? "L" : "M"}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join("")).join("");
      const area = segs
        .filter((seg) => seg.length > 1)
        .map((seg) => `M${seg[0].x.toFixed(1)},${H}${seg.map((p) => `L${p.x.toFixed(1)},${p.y.toFixed(1)}`).join("")}L${seg[seg.length - 1].x.toFixed(1)},${H}Z`)
        .join("");
      return { ...s, line, area };
    });
  }, [series, times, start, windowMs, max, gapMs]);

  // Vertical grid lines sit at fixed wall-clock instants, so they scroll left like Task Manager's.
  const step = windowMs / 10;
  const verticals: number[] = [];
  for (let t = Math.ceil(start / step) * step; t <= end; t += step) verticals.push(((t - start) / windowMs) * W);

  return (
    <div className="flex min-w-0 flex-col" role="img" aria-label={label}>
      {!compact && (topLeft || topRight) && (
        <div className="mb-1 flex justify-between text-[11px] text-fg-muted">
          <span>{topLeft}</span>
          <span className="tabular">{topRight}</span>
        </div>
      )}
      <div
        ref={box}
        className="relative"
        style={{ height }}
        onMouseMove={(e) => {
          const r = box.current?.getBoundingClientRect();
          if (r) setHoverX(Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)));
        }}
        onMouseLeave={() => setHoverX(null)}
      >
        <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="absolute inset-0 size-full" style={{ border: `1px solid color-mix(in srgb, ${main} 55%, transparent)` }}>
          <g stroke={`color-mix(in srgb, ${main} 16%, transparent)`} strokeWidth="1" vectorEffect="non-scaling-stroke">
            {Array.from({ length: 9 }, (_, i) => (
              <line key={`h${i}`} x1="0" x2={W} y1={((i + 1) * H) / 10} y2={((i + 1) * H) / 10} vectorEffect="non-scaling-stroke" />
            ))}
            {verticals.map((vx) => (
              <line key={`v${vx.toFixed(2)}`} x1={vx} x2={vx} y1="0" y2={H} vectorEffect="non-scaling-stroke" />
            ))}
          </g>
          {paths.map((p, i) => (
            <g key={i}>
              {!p.dashed && <path d={p.area} fill={`color-mix(in srgb, ${p.color} 14%, transparent)`} />}
              <path d={p.line} fill="none" stroke={p.color} strokeWidth="1.5" strokeDasharray={p.dashed ? "5 3" : undefined} vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
            </g>
          ))}
        </svg>
        {hoverX != null && (() => {
          // Nearest real sample to the pointer.
          const t = start + hoverX * windowMs;
          let best = -1;
          let bestD = Infinity;
          times.forEach((tt, i) => {
            const d = Math.abs(tt - t);
            if (d < bestD) {
              bestD = d;
              best = i;
            }
          });
          if (best < 0 || bestD > Math.max(gapMs, windowMs / 60)) return null;
          const px = ((times[best] - start) / windowMs) * 100;
          const ago = Math.round((end - times[best]) / 1000);
          return (
            <>
              <div className="pointer-events-none absolute top-0 bottom-0 w-px bg-fg/40" style={{ left: `${px}%` }} />
              {series.map((s, i) => {
                const v = s.values[best];
                if (v == null || !Number.isFinite(v)) return null;
                return (
                  <div
                    key={i}
                    className="pointer-events-none absolute size-2 -translate-x-1/2 translate-y-1/2 rounded-full ring-2 ring-bg"
                    style={{ left: `${px}%`, bottom: `${(Math.max(0, Math.min(max, v)) / (max || 1)) * 100}%`, background: s.color }}
                  />
                );
              })}
              <div
                className="pointer-events-none absolute top-1 z-10 rounded-md border border-line-strong bg-panel-2/95 px-2 py-1 text-[11px] whitespace-nowrap shadow-lg"
                style={px > 60 ? { right: `${100 - px + 1}%` } : { left: `${px + 1}%` }}
              >
                <div className="text-fg-subtle">{ago <= 1 ? "now" : ago < 120 ? `${ago} s ago` : `${Math.round(ago / 60)} min ago`}</div>
                {series.map((s, i) => (
                  <div key={i} className="flex items-center gap-1.5">
                    <span className="size-2 rounded-full" style={{ background: s.color }} />
                    <span className="text-fg-muted">{s.label}</span>
                    <span className="tabular ml-auto pl-2 font-semibold text-fg">{s.values[best] == null ? "-" : format(s.values[best]!)}</span>
                  </div>
                ))}
              </div>
            </>
          );
        })()}
      </div>
      {!compact && (
        <div className="mt-1 flex justify-between text-[11px] text-fg-subtle">
          <span>{bottomLeft}</span>
          <span>{bottomRight}</span>
        </div>
      )}
    </div>
  );
}

/** A "nice" scale ceiling (1, 2, 5 x 10^n) at or above the peak, Task-Manager style. */
export function niceMax(peak: number, floor = 1): number {
  const v = Math.max(peak * 1.1, floor);
  const p = 10 ** Math.floor(Math.log10(v));
  for (const m of [1, 2, 5, 10]) if (m * p >= v) return m * p;
  return 10 * p;
}
