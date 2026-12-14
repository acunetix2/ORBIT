// Interactive charts shared across modules: a ring (donut) chart with hover and selection and a
// bar chart with tooltips. Plain SVG, keyboard reachable, no chart library.
import { useState, type ReactNode } from "react";
import { cx } from "./ui";

/** Categorical palette, distinct on the dark theme; "rest" is always the neutral last colour. */
export const PALETTE = ["#2ee06f", "#4c9bff", "#a07bff", "#f5b942", "#ff7a59", "#2dd4bf", "#f472b6", "#a3e635", "#60a5fa", "#fb923c"];
export const REST_COLOR = "#4b5a53";

export interface DonutSegment {
  key: string;
  label: string;
  value: number;
  color: string;
  icon?: ReactNode;
}

function arc(cx0: number, cy0: number, r: number, a0: number, a1: number) {
  const p = (a: number) => [cx0 + r * Math.cos(a), cy0 + r * Math.sin(a)];
  const [x0, y0] = p(a0);
  const [x1, y1] = p(a1);
  return `M${x0.toFixed(2)},${y0.toFixed(2)}A${r},${r} 0 ${a1 - a0 > Math.PI ? 1 : 0} 1 ${x1.toFixed(2)},${y1.toFixed(2)}`;
}

/**
 * Ring chart. Hovering a segment (or its legend row) lifts it and shows its share in the centre;
 * clicking selects it (click again to clear).
 */
export function Donut({
  segments,
  size = 220,
  thickness = 26,
  format = (v) => String(v),
  center,
  selected,
  onSelect,
  label,
}: {
  segments: DonutSegment[];
  size?: number;
  thickness?: number;
  format?: (v: number) => string;
  center?: ReactNode;
  selected?: string | null;
  onSelect?: (key: string | null) => void;
  label: string;
}) {
  const [hover, setHover] = useState<string | null>(null);
  const total = segments.reduce((a, s) => a + Math.max(0, s.value), 0);
  const r = (size - thickness) / 2 - 6;
  const c = size / 2;
  const gap = segments.length > 1 ? 0.025 : 0;
  let a = -Math.PI / 2;
  const focus = hover ?? selected ?? null;
  const focused = segments.find((s) => s.key === focus);

  return (
    <div className="relative shrink-0" style={{ width: size, height: size }}>
      <svg viewBox={`0 0 ${size} ${size}`} className="size-full" role="img" aria-label={label}>
        <circle cx={c} cy={c} r={r} fill="none" stroke="var(--orbit-line)" strokeWidth={thickness} />
        {total > 0 &&
          segments.map((s) => {
            const span = (Math.max(0, s.value) / total) * Math.PI * 2;
            const a0 = a + (span > gap * 2 ? gap : 0);
            const a1 = a + span - (span > gap * 2 ? gap : 0);
            a += span;
            if (span <= 0) return null;
            const active = focus === s.key;
            const dim = focus != null && !active;
            const mid = (a0 + a1) / 2;
            const lift = active ? 5 : 0;
            const d = span >= Math.PI * 2 - 0.001 ? null : arc(c, c, r, a0, a1);
            return (
              <g
                key={s.key}
                transform={`translate(${(Math.cos(mid) * lift).toFixed(2)},${(Math.sin(mid) * lift).toFixed(2)})`}
                style={{ transition: "transform 180ms cubic-bezier(.2,.8,.2,1), opacity 180ms" }}
                opacity={dim ? 0.35 : 1}
                onMouseEnter={() => setHover(s.key)}
                onMouseLeave={() => setHover(null)}
                onClick={() => onSelect?.(selected === s.key ? null : s.key)}
                className={onSelect ? "cursor-pointer" : undefined}
              >
                {d ? (
                  <path d={d} fill="none" stroke={s.color} strokeWidth={active ? thickness + 4 : thickness} strokeLinecap="butt" style={{ transition: "stroke-width 180ms" }} />
                ) : (
                  <circle cx={c} cy={c} r={r} fill="none" stroke={s.color} strokeWidth={thickness} />
                )}
                <title>{`${s.label}: ${format(s.value)} (${Math.round((s.value / total) * 100)}%)`}</title>
              </g>
            );
          })}
      </svg>
      <div className="pointer-events-none absolute inset-0 grid place-items-center text-center">
        <div className="max-w-[60%]">
          {focused ? (
            <>
              <div className="truncate text-[11.5px] text-fg-muted">{focused.label}</div>
              <div className="tabular font-display text-xl font-semibold text-fg">{format(focused.value)}</div>
              <div className="text-[11px] text-fg-subtle">{total ? Math.round((focused.value / total) * 100) : 0}%</div>
            </>
          ) : (
            center
          )}
        </div>
      </div>
    </div>
  );
}

/** Legend rows that drive the same hover/selection as the ring. */
export function DonutLegend({
  segments,
  format,
  selected,
  onSelect,
  max = 8,
}: {
  segments: DonutSegment[];
  format: (v: number) => string;
  selected?: string | null;
  onSelect?: (key: string | null) => void;
  max?: number;
}) {
  const total = segments.reduce((a, s) => a + s.value, 0) || 1;
  return (
    <ul className="min-w-0 flex-1 space-y-1">
      {segments.slice(0, max).map((s) => (
        <li key={s.key}>
          <button
            onClick={() => onSelect?.(selected === s.key ? null : s.key)}
            className={cx(
              "flex w-full items-center gap-2.5 rounded-md px-2 py-1.5 text-left text-[13px] transition-colors",
              selected === s.key ? "bg-panel-2" : "hover:bg-panel-2/60",
            )}
          >
            <span className="size-2.5 shrink-0 rounded-full" style={{ background: s.color }} />
            {s.icon}
            <span className="min-w-0 flex-1 truncate">{s.label}</span>
            <span className="tabular text-fg-muted">{format(s.value)}</span>
            <span className="tabular w-9 text-right text-[11px] text-fg-subtle">{Math.round((s.value / total) * 100)}%</span>
          </button>
        </li>
      ))}
    </ul>
  );
}

export interface Bar {
  key: string;
  label: string;
  value: number;
  /** Optional stacked parts (sum = value) drawn bottom-up in their colours. */
  parts?: { value: number; color: string }[];
  muted?: boolean;
}

/** Vertical bars with a hover tooltip, an optional goal/average line and click-to-select. */
export function BarChart({
  bars,
  height = 160,
  color = "var(--orbit-accent)",
  format = (v) => String(v),
  max,
  line,
  selected,
  onSelect,
  label,
  showLabels = true,
  labelEvery = 1,
}: {
  bars: Bar[];
  height?: number;
  color?: string;
  format?: (v: number) => string;
  max?: number;
  line?: { value: number; label: string };
  selected?: string | null;
  onSelect?: (key: string) => void;
  label: string;
  showLabels?: boolean;
  labelEvery?: number;
}) {
  const [hover, setHover] = useState<number | null>(null);
  const top = Math.max(max ?? 0, line?.value ?? 0, ...bars.map((b) => b.value), 1);
  const h = (v: number) => (Math.max(0, v) / top) * 100;
  return (
    <div className="w-full" role="img" aria-label={label}>
      <div className="relative flex items-end gap-[3px]" style={{ height }} onMouseLeave={() => setHover(null)}>
        {line && line.value > 0 && (
          <div className="pointer-events-none absolute inset-x-0 z-10 border-t border-dashed border-fg-subtle/70" style={{ bottom: `${h(line.value)}%` }}>
            <span className="absolute -top-4 right-0 rounded bg-bg/80 px-1 text-[10px] text-fg-subtle">{line.label}</span>
          </div>
        )}
        {bars.map((b, i) => {
          const active = hover === i || selected === b.key;
          return (
            <div
              key={b.key}
              className={cx("relative flex h-full min-w-0 flex-1 flex-col justify-end", onSelect && "cursor-pointer")}
              onMouseEnter={() => setHover(i)}
              onClick={() => onSelect?.(b.key)}
            >
              <div
                className="flex w-full flex-col-reverse overflow-hidden rounded-t-[3px] transition-[height,opacity,filter] duration-300"
                style={{ height: `${h(b.value)}%`, minHeight: b.value > 0 ? 2 : 0, opacity: b.muted && !active ? 0.45 : 1, filter: active ? "brightness(1.25)" : undefined }}
              >
                {b.parts?.length ? (
                  b.parts.map((p, k) => <div key={k} style={{ height: `${(p.value / (b.value || 1)) * 100}%`, background: p.color }} />)
                ) : (
                  <div className="h-full" style={{ background: color }} />
                )}
              </div>
              {hover === i && (
                <div className="pointer-events-none absolute bottom-full left-1/2 z-20 mb-1 -translate-x-1/2 rounded-md border border-line-strong bg-panel-2 px-2 py-1 text-[11px] whitespace-nowrap shadow-lg">
                  <span className="text-fg-muted">{b.label}</span> <span className="tabular font-semibold text-fg">{format(b.value)}</span>
                </div>
              )}
            </div>
          );
        })}
      </div>
      {showLabels && (
        <div className="mt-1.5 flex gap-[3px]">
          {bars.map((b, i) => (
            <div key={b.key} className={cx("min-w-0 flex-1 overflow-visible text-center text-[10.5px] whitespace-nowrap", selected === b.key ? "font-semibold text-fg" : "text-fg-subtle")}>
              {i % labelEvery === 0 ? b.label : ""}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
