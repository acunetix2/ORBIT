// Charts for Log Analyzer: a stacked timeline (click a bar to filter to that time), level breakdown,
// top sources, and a weekday x hour heatmap of errors and warnings. All drawn from the loaded entries.
import { useMemo, useState } from "react";
import { formatDateTime } from "@/shared/format";
import { cx } from "@/shared/ui";
import type { Level, LogEntry } from "./parser";

export type Range = [number, number];

const STACK = ["critical", "error", "warning", "other"] as const;
type StackKey = (typeof STACK)[number];
const COLOR: Record<StackKey, string> = {
  critical: "var(--color-critical)",
  error: "var(--color-high)",
  warning: "var(--color-medium)",
  other: "var(--color-info)",
};
const LABEL: Record<StackKey, string> = { critical: "Critical", error: "Errors", warning: "Warnings", other: "Info & other" };
const keyOf = (l: Level): StackKey => (l === "critical" || l === "error" || l === "warning" ? l : "other");

const STEPS = [60e3, 5 * 60e3, 15 * 60e3, 30 * 60e3, 3600e3, 3 * 3600e3, 6 * 3600e3, 12 * 3600e3, 86400e3, 7 * 86400e3];

interface Bucket {
  start: number;
  end: number;
  counts: Record<StackKey, number>;
  total: number;
}

export function useBuckets(entries: LogEntry[], target = 60) {
  return useMemo(() => {
    const ts = entries.map((e) => (e.ts ? Date.parse(e.ts) : NaN)).filter(Number.isFinite);
    if (ts.length < 2) return null;
    let min = Infinity;
    let max = -Infinity;
    for (const t of ts) {
      if (t < min) min = t;
      if (t > max) max = t;
    }
    const step = STEPS.find((s) => (max - min) / s <= target) ?? STEPS[STEPS.length - 1];
    const first = Math.floor(min / step) * step;
    const n = Math.max(1, Math.floor((max - first) / step) + 1);
    const buckets: Bucket[] = Array.from({ length: n }, (_, i) => ({ start: first + i * step, end: first + (i + 1) * step, counts: { critical: 0, error: 0, warning: 0, other: 0 }, total: 0 }));
    for (const e of entries) {
      const t = e.ts ? Date.parse(e.ts) : NaN;
      if (!Number.isFinite(t)) continue;
      const b = buckets[Math.min(n - 1, Math.floor((t - first) / step))];
      b.counts[keyOf(e.level)]++;
      b.total++;
    }
    return { buckets, step, min, max, peak: Math.max(1, ...buckets.map((b) => b.total)) };
  }, [entries, target]);
}

const stepLabel = (ms: number) => (ms < 3600e3 ? `${ms / 60e3} min` : ms < 86400e3 ? `${ms / 3600e3} h` : `${ms / 86400e3} day${ms > 86400e3 ? "s" : ""}`);

/** Stacked bars over time. Click a bar to filter to it; click it again (or clear) to remove the filter. */
export function Timeline({ entries, range, onRange, height = 140, compact }: { entries: LogEntry[]; range: Range | null; onRange: (r: Range | null) => void; height?: number; compact?: boolean }) {
  const data = useBuckets(entries, compact ? 90 : 60);
  const [hover, setHover] = useState<number | null>(null);
  if (!data) return <p className="py-6 text-center text-xs text-fg-subtle">These entries have no timestamps to chart.</p>;
  const { buckets, peak, step } = data;
  const W = 1000;
  const H = 100;
  const bw = W / buckets.length;
  const hb = hover != null ? buckets[hover] : null;
  return (
    <div>
      <div className="mb-1 flex h-4 items-center gap-3 text-[11px] text-fg-subtle">
        {hb ? (
          <span className="text-fg-muted">
            {formatDateTime(new Date(hb.start).toISOString())}: <b className="text-fg">{hb.total}</b> entries
            {STACK.filter((k) => hb.counts[k]).map((k) => ` · ${hb.counts[k]} ${LABEL[k].toLowerCase()}`).join("")}
          </span>
        ) : (
          <>
            {STACK.map((k) => (
              <span key={k} className="inline-flex items-center gap-1">
                <span className="size-2 rounded-sm" style={{ background: COLOR[k] }} />
                {LABEL[k]}
              </span>
            ))}
            <span className="ml-auto">Each bar: {stepLabel(step)}{compact ? " · click a bar to filter" : ""}</span>
          </>
        )}
      </div>
      <svg
        viewBox={`0 0 ${W} ${H}`}
        preserveAspectRatio="none"
        className="block w-full cursor-pointer rounded-md bg-bg-sunken"
        style={{ height }}
        role="img"
        aria-label={`Log entries over time, ${buckets.length} bars of ${stepLabel(step)}`}
        onMouseLeave={() => setHover(null)}
      >
        {[0.25, 0.5, 0.75].map((f) => (
          <line key={f} x1={0} x2={W} y1={H * f} y2={H * f} stroke="var(--color-line)" strokeWidth={0.5} vectorEffect="non-scaling-stroke" />
        ))}
        {buckets.map((b, i) => {
          const selected = range && b.start >= range[0] && b.end <= range[1];
          const dim = range && !selected;
          let y = H;
          return (
            <g
              key={b.start}
              onMouseEnter={() => setHover(i)}
              onClick={() => onRange(range && range[0] === b.start && range[1] === b.end ? null : [b.start, b.end])}
              opacity={dim ? 0.3 : 1}
            >
              <rect x={i * bw} y={0} width={bw} height={H} fill={hover === i ? "var(--color-panel-2)" : "transparent"} />
              {STACK.map((k) => {
                const h = (b.counts[k] / peak) * (H - 4);
                if (!h) return null;
                y -= h;
                return <rect key={k} x={i * bw + bw * 0.12} y={y} width={bw * 0.76} height={h} fill={COLOR[k]} rx={Math.min(1.5, bw * 0.1)} />;
              })}
            </g>
          );
        })}
      </svg>
      <div className="mt-1 flex justify-between text-[10.5px] text-fg-subtle">
        <span>{formatDateTime(new Date(buckets[0].start).toISOString())}</span>
        {!compact && <span>{formatDateTime(new Date(buckets[Math.floor(buckets.length / 2)].start).toISOString())}</span>}
        <span>{formatDateTime(new Date(buckets[buckets.length - 1].end).toISOString())}</span>
      </div>
    </div>
  );
}

function LevelDonut({ entries }: { entries: LogEntry[] }) {
  const counts = useMemo(() => {
    const c: Record<StackKey, number> = { critical: 0, error: 0, warning: 0, other: 0 };
    for (const e of entries) c[keyOf(e.level)]++;
    return c;
  }, [entries]);
  const total = Math.max(1, entries.length);
  const R = 42;
  const C = 2 * Math.PI * R;
  let acc = 0;
  return (
    <div className="flex items-center gap-5">
      <svg viewBox="0 0 120 120" className="size-28 shrink-0 -rotate-90" role="img" aria-label="Entries by level">
        <circle cx={60} cy={60} r={R} fill="none" stroke="var(--color-panel-2)" strokeWidth={16} />
        {STACK.map((k) => {
          const len = (counts[k] / total) * C;
          const el = len > 0 && <circle key={k} cx={60} cy={60} r={R} fill="none" stroke={COLOR[k]} strokeWidth={16} strokeDasharray={`${len} ${C - len}`} strokeDashoffset={-acc} />;
          acc += len;
          return el;
        })}
      </svg>
      <ul className="min-w-0 flex-1 space-y-2 text-[12.5px]">
        {STACK.map((k) => (
          <li key={k} className="flex items-center gap-2">
            <span className="size-2.5 shrink-0 rounded-sm" style={{ background: COLOR[k] }} />
            <span className="flex-1 whitespace-nowrap text-fg-muted">{LABEL[k]}</span>
            <span className="tabular font-semibold">{counts[k].toLocaleString()}</span>
            <span className="tabular w-11 text-right text-xs text-fg-subtle">{Math.round((counts[k] / total) * 100)}%</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function TopSources({ entries, onPick }: { entries: LogEntry[]; onPick: (source: string) => void }) {
  const rows = useMemo(() => {
    const m = new Map<string, Record<StackKey, number> & { total: number }>();
    for (const e of entries) {
      const s = e.source ?? "(no source)";
      const r = m.get(s) ?? { critical: 0, error: 0, warning: 0, other: 0, total: 0 };
      r[keyOf(e.level)]++;
      r.total++;
      m.set(s, r);
    }
    // Rank by problems first, then volume: a noisy info source matters less than a failing one.
    return [...m.entries()].sort((a, b) => b[1].critical + b[1].error + b[1].warning - (a[1].critical + a[1].error + a[1].warning) || b[1].total - a[1].total).slice(0, 8);
  }, [entries]);
  const peak = Math.max(1, ...rows.map(([, r]) => r.total));
  if (!rows.length) return <p className="text-xs text-fg-subtle">No sources.</p>;
  return (
    <ul className="space-y-1.5">
      {rows.map(([name, r]) => (
        <li key={name}>
          <button className="group w-full text-left" onClick={() => onPick(name)} title={`Search for ${name}`}>
            <div className="mb-0.5 flex items-baseline justify-between gap-2 text-xs">
              <span className="truncate text-fg-muted group-hover:text-fg">{name}</span>
              <span className="tabular shrink-0 text-fg-subtle">{r.total.toLocaleString()}</span>
            </div>
            <div className="flex h-2 overflow-hidden rounded-full bg-panel-2" style={{ width: `${Math.max(4, (r.total / peak) * 100)}%` }}>
              {STACK.map((k) => r[k] > 0 && <span key={k} style={{ width: `${(r[k] / r.total) * 100}%`, background: COLOR[k] }} />)}
            </div>
          </button>
        </li>
      ))}
    </ul>
  );
}

const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

function Heatmap({ entries }: { entries: LogEntry[] }) {
  const { grid, peak } = useMemo(() => {
    const g = Array.from({ length: 7 }, () => new Array<number>(24).fill(0));
    for (const e of entries) {
      if (!e.ts || (e.level !== "error" && e.level !== "critical" && e.level !== "warning")) continue;
      const d = new Date(e.ts);
      if (Number.isNaN(d.getTime())) continue;
      g[(d.getDay() + 6) % 7][d.getHours()]++;
    }
    return { grid: g, peak: Math.max(1, ...g.flat()) };
  }, [entries]);
  return (
    <div>
      <div className="grid grid-cols-[34px_repeat(24,minmax(0,1fr))] gap-[3px] text-[10.5px] text-fg-subtle">
        {grid.map((row, d) => (
          <div key={d} className="contents">
            <span className="self-center">{DAYS[d]}</span>
            {row.map((v, h) => (
              <span
                key={h}
                title={`${DAYS[d]} ${String(h).padStart(2, "0")}:00: ${v} warning${v === 1 ? "" : "s"}/errors`}
                className="h-5 rounded-[3px]"
                style={{ background: v ? `color-mix(in oklab, var(--color-high) ${Math.round(15 + (v / peak) * 85)}%, var(--color-panel-2))` : "var(--color-panel-2)" }}
              />
            ))}
          </div>
        ))}
        <span />
        {Array.from({ length: 24 }, (_, h) => (
          <span key={h} className="text-center">{h % 3 === 0 ? `${String(h).padStart(2, "0")}:00` : ""}</span>
        ))}
      </div>
      <p className="mt-2 text-[11px] text-fg-subtle">Warnings and errors by day of week and hour (local time). Brighter means more.</p>
    </div>
  );
}

export function LogDashboard({ entries, range, onRange, onSearch }: { entries: LogEntry[]; range: Range | null; onRange: (r: Range | null) => void; onSearch: (q: string) => void }) {
  return (
    <div className="space-y-4 p-5">
      <section>
        <h3 className="mb-2 text-[13px] font-semibold">Entries over time</h3>
        <Timeline entries={entries} range={range} onRange={onRange} height={180} />
      </section>
      <div className="grid gap-4 lg:grid-cols-[minmax(320px,1fr)_1.5fr]">
        <section className={cx("rounded-xl border border-line p-4")}>
          <h3 className="mb-3 text-[13px] font-semibold">By level</h3>
          <LevelDonut entries={entries} />
        </section>
        <section className="rounded-xl border border-line p-4">
          <h3 className="mb-3 text-[13px] font-semibold">Top sources <span className="font-normal text-fg-subtle">· click to search</span></h3>
          <TopSources entries={entries} onPick={onSearch} />
        </section>
      </div>
      <section className="rounded-xl border border-line p-4">
        <h3 className="mb-3 text-[13px] font-semibold">When problems happen</h3>
        <Heatmap entries={entries} />
      </section>
    </div>
  );
}
