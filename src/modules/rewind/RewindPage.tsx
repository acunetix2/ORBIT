// Rewind: scrub or play back any minute of the last 14 days. What was running, how busy the PC was,
// network, battery and Wi-Fi, and what ORBIT noticed around that time. All from local history.
import { AppWindow, BatteryCharging, Cpu, History, MemoryStick, Pause, Play, SkipBack, SkipForward, Wifi, ArrowDownUp, Zap } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { api } from "@/shared/api";
import { formatBytes } from "@/shared/format";
import { useAsync } from "@/shared/hooks";
import { Page } from "@/shared/Page";
import type { RewindDay, RewindMinute } from "@/shared/types";
import { Badge, Button, Card, CardHeader, EmptyState, ErrorState, LoadingBlock, PageHeader, Select, Stat, cx } from "@/shared/ui";

const DAY_MIN = 1440;
const hhmm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
const minuteOf = (ts: number) => {
  const d = new Date(ts);
  return d.getHours() * 60 + d.getMinutes();
};
const dayLabel = (day: string) => {
  const [y, m, d] = day.split("-").map(Number);
  const date = new Date(y, m - 1, d);
  const today = new Date();
  const diff = Math.round((new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime() - date.getTime()) / 86400_000);
  return diff === 0 ? "Today" : diff === 1 ? "Yesterday" : date.toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" });
};
const SEV: Record<string, string> = { critical: "var(--orbit-critical)", high: "var(--orbit-high)", warning: "var(--orbit-medium)", notice: "var(--orbit-info)" };

export default function RewindPage() {
  const [day, setDay] = useState<string | undefined>(undefined);
  const data = useAsync(() => api.rewindDay(day), [day], day ? undefined : 60_000);
  const r = data.data;

  return (
    <Page>
      <PageHeader
        icon={History}
        title="Rewind"
        description="Replay any minute of the last 14 days."
        actions={
          r && (
            <Select label="Day" hideLabel value={r.day} onChange={(e) => setDay(e.target.value)} className="w-48">
              {r.days.map((d) => (
                <option key={d} value={d}>
                  {dayLabel(d)}
                </option>
              ))}
            </Select>
          )
        }
      />
      {data.error && !r ? <ErrorState error={data.error} onRetry={data.reload} /> : !r ? <LoadingBlock label="Loading history…" /> : <Player r={r} live={!day || day === r.days[0]} />}
    </Page>
  );
}

function Player({ r, live }: { r: RewindDay; live: boolean }) {
  // Minute index -> sample (gaps where the PC was off or asleep).
  const byMin = useMemo(() => {
    const a: (RewindMinute | null)[] = new Array(DAY_MIN).fill(null);
    for (const m of r.minutes) a[minuteOf(m.ts)] = m;
    return a;
  }, [r]);
  const lastMin = r.minutes.length ? minuteOf(r.minutes[r.minutes.length - 1].ts) : 0;
  const firstMin = r.minutes.length ? minuteOf(r.minutes[0].ts) : 0;
  const [at, setAt] = useState<number | null>(null);
  const cur = at ?? lastMin;
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(10);
  const [span, setSpan] = useState(DAY_MIN);
  useEffect(() => setAt(null), [r.day]);

  // Play: advance through recorded minutes; `speed` minutes per second.
  useEffect(() => {
    if (!playing) return;
    const id = window.setInterval(() => {
      setAt((a) => {
        const n = (a ?? firstMin) + 1;
        if (n > lastMin) {
          setPlaying(false);
          return lastMin;
        }
        return n;
      });
    }, 1000 / speed);
    return () => window.clearInterval(id);
  }, [playing, speed, firstMin, lastMin]);

  // Nearest recorded minute at or before the cursor.
  let snap: RewindMinute | null = null;
  for (let m = cur; m >= Math.max(0, cur - 5) && !snap; m--) snap = byMin[m];
  const near = r.events.filter((e) => Math.abs(minuteOf(e.ts) - cur) <= 15);

  if (!r.minutes.length)
    return (
      <Card className="p-6">
        <EmptyState icon={History} title="Nothing recorded yet" body="ORBIT records a snapshot every minute while it runs. Come back in a few minutes." />
      </Card>
    );

  const step = (d: number) => {
    setPlaying(false);
    let m = cur + d;
    while (m > 0 && m < DAY_MIN - 1 && !byMin[m]) m += Math.sign(d);
    setAt(Math.max(0, Math.min(DAY_MIN - 1, m)));
  };

  return (
    <div className="space-y-4">
      <Card className="p-4">
        <div className="mb-3 flex flex-wrap items-center gap-3">
          <div className="tabular font-display text-3xl font-semibold text-fg">{hhmm(cur)}</div>
          {live && at == null && <Badge tone="accent">Live</Badge>}
          {!snap && <Badge>PC off or asleep</Badge>}
          <div className="ml-auto flex items-center gap-1.5">
            <Button size="sm" variant="ghost" icon={SkipBack} onClick={() => step(-1)} aria-label="Previous minute" />
            <Button size="sm" icon={playing ? Pause : Play} onClick={() => (setAt((a) => (a == null || a >= lastMin ? firstMin : a)), setPlaying((p) => !p))}>
              {playing ? "Pause" : "Play"}
            </Button>
            <Button size="sm" variant="ghost" icon={SkipForward} onClick={() => step(1)} aria-label="Next minute" />
            <Select label="Speed" hideLabel value={String(speed)} onChange={(e) => setSpeed(Number(e.target.value))} className="w-24">
              {[2, 10, 30, 60].map((s) => (
                <option key={s} value={s}>
                  {s}×
                </option>
              ))}
            </Select>
            {at != null && live && (
              <Button size="sm" variant="ghost" onClick={() => (setPlaying(false), setAt(null))}>
                Now
              </Button>
            )}
          </div>
        </div>
        <Timeline byMin={byMin} events={r.events} cur={cur} span={span} onSeek={(m) => (setPlaying(false), setAt(m))} />
        <div className="mt-2 flex justify-end">
          <div className="inline-flex rounded-lg border border-line bg-bg-sunken p-0.5 text-xs" role="group" aria-label="Zoom">
            {[
              [DAY_MIN, "Day"],
              [240, "4 h"],
              [60, "1 h"],
            ].map(([v, l]) => (
              <button key={v} onClick={() => setSpan(v as number)} className={cx("h-7 rounded-md px-2.5", span === v ? "bg-panel-2 font-medium text-fg" : "text-fg-muted hover:text-fg")}>
                {l}
              </button>
            ))}
          </div>
        </div>
      </Card>

      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_380px]">
        <Card className="p-5">
          <div className="grid grid-cols-2 gap-5 sm:grid-cols-3 lg:grid-cols-4">
            <Stat icon={Cpu} label="CPU" value={snap?.cpu != null ? `${Math.round(snap.cpu)}%` : "–"} tone="accent" />
            <Stat icon={MemoryStick} label="Memory" value={snap?.mem != null ? `${Math.round(snap.mem)}%` : "–"} tone="info" />
            <Stat icon={ArrowDownUp} label="Network" value={snap ? formatBytes(snap.rx + snap.tx) : "–"} sub={snap ? `↓ ${formatBytes(snap.rx)}  ↑ ${formatBytes(snap.tx)}` : undefined} tone="violet" />
            <Stat icon={Zap} label="Power" value={snap?.watts != null ? `${snap.watts} W` : "–"} />
            <Stat icon={BatteryCharging} label="Battery" value={snap?.batt != null ? `${snap.batt}%` : "–"} sub={snap?.ac == null ? undefined : snap.ac ? "Plugged in" : "On battery"} />
            <Stat icon={Wifi} label="Wi-Fi" value={snap?.ssid ?? "–"} sub={snap?.signal != null ? `${snap.signal}% signal` : undefined} />
            <Stat icon={AppWindow} label="In front" value={snap?.app ?? "–"} />
            <Stat label="Disk busy" value={snap?.disk != null ? `${Math.round(snap.disk)}%` : "–"} />
          </div>
          <div className="mt-6">
            <div className="mb-2 text-xs font-medium text-fg-muted">Busiest programs that minute</div>
            {snap?.top.length ? (
              <ul className="space-y-1.5">
                {snap.top.map((p) => {
                  const max = snap!.top[0].cpu || 1;
                  return (
                    <li key={p.name} className="flex items-center gap-3 text-[13px]">
                      <span className="w-44 truncate text-fg">{p.name}</span>
                      <span className="h-2 flex-1 overflow-hidden rounded-full bg-bg-sunken">
                        <span className="block h-full rounded-full bg-accent" style={{ width: `${(p.cpu / max) * 100}%` }} />
                      </span>
                      <span className="tabular w-20 text-right text-xs text-fg-muted">{p.cpu.toFixed(1)} s CPU</span>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className="text-xs text-fg-subtle">Nothing busy.</p>
            )}
          </div>
        </Card>

        <Card>
          <CardHeader icon={History} title="Around this time" />
          <ul className="max-h-96 divide-y divide-line overflow-y-auto px-2 pb-2">
            {near.map((e, i) => (
              <li key={i}>
                <button className="flex w-full items-start gap-3 rounded-lg px-3 py-2 text-left hover:bg-panel-2" onClick={() => (setPlaying(false), setAt(minuteOf(e.ts)))}>
                  <span className="tabular mt-0.5 w-11 shrink-0 text-xs text-fg-subtle">{hhmm(minuteOf(e.ts))}</span>
                  <span className="mt-1.5 size-2 shrink-0 rounded-full" style={{ background: SEV[e.severity] ?? "var(--orbit-fg-subtle)" }} />
                  <span className="min-w-0 text-[13px] text-fg">{e.title}</span>
                </button>
              </li>
            ))}
            {!near.length && <li className="px-3 py-6 text-center text-xs text-fg-subtle">Nothing noted within 15 minutes.</li>}
          </ul>
        </Card>
      </div>
    </div>
  );
}

/** 24 hours: CPU (area), memory (line), network (bars), events (ticks). Click or drag to seek. */
function Timeline({ byMin, events, cur, span, onSeek }: { byMin: (RewindMinute | null)[]; events: RewindDay["events"]; cur: number; span: number; onSeek: (m: number) => void }) {
  // Visible window: the whole day, or `span` minutes centred on the cursor.
  const x0 = span >= DAY_MIN ? 0 : Math.max(0, Math.min(DAY_MIN - span, cur - span / 2));
  const ticks = Array.from({ length: 9 }, (_, i) => Math.round(x0 + (span * i) / 8));
  const svg = useRef<SVGSVGElement>(null);
  const dragging = useRef(false);
  const H = 120;
  const netMax = Math.max(1, ...byMin.map((m) => (m ? m.rx + m.tx : 0)));
  const path = (f: (m: RewindMinute) => number | null, area: boolean) => {
    let d = "";
    let open = false;
    let startX = 0;
    let lastX = 0;
    for (let i = 0; i < DAY_MIN; i++) {
      const m = byMin[i];
      const v = m ? f(m) : null;
      if (v == null) {
        if (open && area) d += `L${lastX},${H}L${startX},${H}Z`;
        open = false;
        continue;
      }
      const y = H - (Math.max(0, Math.min(100, v)) / 100) * (H - 8);
      if (!open) {
        d += area ? `M${i},${H}L${i},${y}` : `M${i},${y}`;
        startX = i;
        open = true;
      } else d += `L${i},${y}`;
      lastX = i;
    }
    if (open && area) d += `L${lastX},${H}L${startX},${H}Z`;
    return d;
  };
  const seek = (clientX: number) => {
    const r = svg.current!.getBoundingClientRect();
    onSeek(Math.max(0, Math.min(DAY_MIN - 1, Math.round(x0 + ((clientX - r.left) / r.width) * span))));
  };
  return (
    <div>
      <svg
        ref={svg}
        viewBox={`${x0} 0 ${span} ${H}`}
        preserveAspectRatio="none"
        className="h-36 w-full cursor-crosshair touch-none rounded-lg bg-bg-sunken"
        onPointerDown={(e) => {
          dragging.current = true;
          (e.target as Element).setPointerCapture?.(e.pointerId);
          seek(e.clientX);
        }}
        onPointerMove={(e) => dragging.current && seek(e.clientX)}
        onPointerUp={() => (dragging.current = false)}
        role="slider"
        aria-label="Time of day"
        aria-valuemin={0}
        aria-valuemax={DAY_MIN - 1}
        aria-valuenow={cur}
        aria-valuetext={hhmm(cur)}
        tabIndex={0}
        onKeyDown={(e) => {
          if (e.key === "ArrowLeft") onSeek(Math.max(0, cur - (e.shiftKey ? 15 : 1)));
          if (e.key === "ArrowRight") onSeek(Math.min(DAY_MIN - 1, cur + (e.shiftKey ? 15 : 1)));
        }}
      >
        {ticks.slice(1, -1).map((m) => (
          <line key={m} x1={m} x2={m} y1={0} y2={H} stroke="var(--orbit-line)" strokeWidth={1} vectorEffect="non-scaling-stroke" />
        ))}
        {byMin.map((m, i) => (m && m.rx + m.tx > 0 ? <rect key={i} x={i} width={1} y={H - ((m.rx + m.tx) / netMax) * 40} height={((m.rx + m.tx) / netMax) * 40} fill="var(--orbit-violet)" opacity={0.45} /> : null))}
        <path d={path((m) => m.cpu, true)} fill="var(--orbit-accent)" opacity={0.28} />
        <path d={path((m) => m.cpu, false)} fill="none" stroke="var(--orbit-accent)" strokeWidth={1.5} vectorEffect="non-scaling-stroke" />
        {byMin.map((m, i) =>
          m && m.cpu != null && !byMin[i - 1] && !byMin[i + 1] ? <rect key={`p${i}`} x={i - 0.5} width={Math.max(1, span / 300)} y={H - (m.cpu / 100) * (H - 8)} height={(m.cpu / 100) * (H - 8)} fill="var(--orbit-accent)" opacity={0.6} /> : null,
        )}
        <path d={path((m) => m.mem, false)} fill="none" stroke="var(--orbit-info)" strokeWidth={1.2} strokeDasharray="4 3" vectorEffect="non-scaling-stroke" />
        {events.map((e, i) => (
          <line key={i} x1={minuteOf(e.ts)} x2={minuteOf(e.ts)} y1={0} y2={10} stroke={SEV[e.severity] ?? "var(--orbit-fg-subtle)"} strokeWidth={2} vectorEffect="non-scaling-stroke" />
        ))}
        <line x1={cur} x2={cur} y1={0} y2={H} stroke="var(--orbit-fg)" strokeWidth={2} vectorEffect="non-scaling-stroke" />
      </svg>
      <div className="mt-1 flex justify-between text-[10px] text-fg-subtle">
        {ticks.map((m) => (
          <span key={m}>{m >= DAY_MIN ? "24:00" : hhmm(m)}</span>
        ))}
      </div>
      <div className={cx("mt-2 flex flex-wrap gap-4 text-[11px] text-fg-muted")}>
        <span className="flex items-center gap-1.5">
          <span className="h-2 w-3 rounded-sm bg-accent/60" /> CPU
        </span>
        <span className="flex items-center gap-1.5">
          <span className="h-0.5 w-3 bg-info" /> Memory
        </span>
        <span className="flex items-center gap-1.5">
          <span className="h-2 w-3 rounded-sm bg-violet/50" /> Network
        </span>
        <span className="flex items-center gap-1.5">
          <span className="h-2 w-0.5 bg-medium" /> Events
        </span>
      </div>
    </div>
  );
}
