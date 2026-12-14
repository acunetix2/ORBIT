import { BatteryCharging, BatteryMedium, Clock, Cpu, Database, Gauge, HardDrive, Hourglass, MemoryStick, ShieldAlert, Thermometer, TrendingUp, Wallet } from "lucide-react";
import { useNav } from "@/app-shell/router";
import { api } from "@/shared/api";
import { formatBytes } from "@/shared/format";
import { useAsync } from "@/shared/hooks";
import { Page } from "@/shared/Page";
import type { Forecast } from "@/shared/types";
import { Badge, Button, Card, ErrorState, LoadingBlock, PageHeader, type Tone } from "@/shared/ui";

const STATUS: Record<Forecast["status"], { label: string; tone: Tone }> = {
  learning: { label: "Learning", tone: "neutral" },
  stable: { label: "Stable", tone: "accent" },
  ok: { label: "On track", tone: "accent" },
  soon: { label: "Soon", tone: "medium" },
  urgent: { label: "Act now", tone: "critical" },
  unavailable: { label: "Not reported", tone: "neutral" },
};

const ICON: Record<Forecast["kind"], typeof HardDrive> = {
  disk: HardDrive,
  battery: BatteryMedium,
  wear: ShieldAlert,
  money: Wallet,
  data: Database,
  runtime: BatteryCharging,
  today: Clock,
  heat: Thermometer,
  memory: MemoryStick,
  boot: Gauge,
  screen: Hourglass,
};

const GROUPS: { id: Forecast["group"]; label: string; icon: typeof HardDrive }[] = [
  { id: "money", label: "Money and data", icon: Wallet },
  { id: "battery", label: "Battery", icon: BatteryMedium },
  { id: "storage", label: "Storage", icon: HardDrive },
  { id: "performance", label: "Performance", icon: Cpu },
  { id: "habits", label: "Habits", icon: Hourglass },
];

export function value(f: Forecast, v: number | null): string {
  if (v == null) return "–";
  switch (f.unit) {
    case "bytes":
      return formatBytes(v);
    case "money":
      return `${f.currency ?? ""} ${v.toLocaleString(undefined, { maximumFractionDigits: v < 100 ? 2 : 0 })}`.trim();
    case "celsius":
      return `${Math.round(v)} °C`;
    case "seconds":
      return v >= 90 ? `${(v / 60).toFixed(1)} min` : `${Math.round(v)} s`;
    case "hours":
      return `${v.toFixed(1)} h`;
    case "minutes":
      return `${Math.round(v)} min`;
    default:
      return `${Math.round(v)}%`;
  }
}

/** "in 5 months", "in 12 days", "in 2.3 years". */
export function eta(days: number | null): string | null {
  if (days == null) return null;
  if (days <= 0) return "now";
  if (days < 45) return `in ${days} day${days === 1 ? "" : "s"}`;
  if (days < 540) return `in ${Math.round(days / 30.4)} months`;
  return `in ${(days / 365).toFixed(1)} years`;
}

const monthYear = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString(undefined, { month: "short", year: "numeric" });

function headline(f: Forecast): string {
  if (f.headline) return f.headline;
  if (f.status === "unavailable") return f.note ?? "Not reported";
  if (f.projected) return `≈ ${value(f, f.projected.value)} by ${f.projected.by}`;
  if (f.status === "learning") return `Learning · day ${Math.min(f.daysCollected, f.minDays)} of ${f.minDays}`;
  if (f.status === "stable") return "No change in sight";
  const what = f.kind === "disk" ? "Full" : f.kind === "wear" ? "Rated life reached" : `Reaches ${f.thresholdLabel}`;
  return `${what} ${eta(f.etaDays)}`;
}

function sub(f: Forecast): string | null {
  if (f.projected) return `likely ${value(f, f.projected.low)} – ${value(f, f.projected.high)}`;
  if (f.etaEarly && f.etaLate && f.etaEarly !== f.etaLate) return `likely between ${monthYear(f.etaEarly)} and ${monthYear(f.etaLate)}`;
  if (f.etaDate && f.status !== "urgent" && f.kind !== "today") return `around ${monthYear(f.etaDate)}`;
  return null;
}

const confidenceLabel = (f: Forecast) => (f.status === "learning" || f.daysCollected < 3 ? null : f.confidence >= 0.75 ? "High confidence" : f.confidence >= 0.4 ? "Medium confidence" : "Low confidence: values jump around");

export default function ForecastPage() {
  const data = useAsync(() => api.forecasts(), [], 5 * 60_000);
  const { go } = useNav();
  return (
    <Page>
      <PageHeader icon={TrendingUp} title="Forecasts" description="Where your PC, battery, bills and habits are heading." />
      {data.error && !data.data ? (
        <ErrorState error={data.error} onRetry={data.reload} />
      ) : !data.data ? (
        <LoadingBlock rows={4} />
      ) : (
        <div className="space-y-6">
          {GROUPS.map((g) => {
            const list = data.data!.filter((f) => f.group === g.id);
            if (!list.length) return null;
            return (
              <section key={g.id}>
                <h2 className="mb-2 flex items-center gap-2 text-[13px] font-semibold tracking-wide text-fg-muted uppercase">
                  <g.icon className="size-4" />
                  {g.label}
                </h2>
                <div className="grid gap-4 lg:grid-cols-2">
                  {list.map((f) => {
                    const Icon = ICON[f.kind];
                    const s = STATUS[f.status];
                    const conf = confidenceLabel(f);
                    return (
                      <Card key={f.id} className="flex flex-col p-4">
                        <div className="flex items-start gap-3">
                          <div className="grid size-10 shrink-0 place-items-center rounded-lg border border-line bg-bg-sunken text-fg-muted">
                            <Icon className="size-5" />
                          </div>
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-2">
                              <span className="truncate text-[13px] text-fg-muted">{f.label}</span>
                              <Badge tone={s.tone}>{s.label}</Badge>
                            </div>
                            <div className="mt-0.5 font-display text-xl font-semibold text-fg">{headline(f)}</div>
                            {sub(f) && <div className="text-xs text-fg-subtle">{sub(f)}</div>}
                          </div>
                          <div className="text-right">
                            <div className="tabular text-lg font-semibold text-fg">{value(f, f.current)}</div>
                            <div className="text-[11px] text-fg-subtle">{f.projected ? "so far" : f.kind === "disk" ? "free" : f.kind === "battery" ? "capacity" : f.kind === "wear" ? "used" : "now"}</div>
                          </div>
                        </div>
                        <ForecastChart f={f} />
                        <p className="mt-3 text-[13px] leading-relaxed text-fg-muted">{f.explain}</p>
                        {f.advice && f.status !== "stable" && <p className="mt-1.5 text-[13px] leading-relaxed text-fg">{f.advice}</p>}
                        <div className="mt-auto flex flex-wrap items-center gap-x-4 gap-y-1 pt-3 text-xs text-fg-muted">
                          {f.perMonth != null && (
                            <span>
                              Trend <b className="tabular text-fg">{`${f.perMonth < 0 ? "−" : "+"}${value(f, Math.abs(f.perMonth))}`}</b> / month
                            </span>
                          )}
                          {f.daysCollected > 0 && (
                            <span>
                              {f.daysCollected} day{f.daysCollected === 1 ? "" : "s"} of data
                            </span>
                          )}
                          {conf && <span>{conf}</span>}
                          {f.note && f.status !== "unavailable" && <span>{f.note}</span>}
                          {f.action && (
                            <Button size="sm" variant="ghost" className="ml-auto" onClick={() => go(f.action!.route as never)}>
                              {f.action.label}
                            </Button>
                          )}
                        </div>
                      </Card>
                    );
                  })}
                </div>
              </section>
            );
          })}
          <p className="text-xs text-fg-subtle">Forecasts use only what ORBIT has recorded on this PC. They sharpen with every day of history; ranges show where the real date or amount will most likely fall.</p>
        </div>
      )}
    </Page>
  );
}

const DAY = 86400_000;

/** History as a line; the trend (or projection) dashed ahead, with the likely range shaded. */
function ForecastChart({ f }: { f: Forecast }) {
  const W = 560;
  const H = 120;
  const pad = { l: 4, r: 4, t: 8, b: 14 };
  if (f.points.length < 2) {
    return <div className="mt-4 grid h-[120px] place-items-center rounded-lg border border-dashed border-line text-xs text-fg-subtle">{f.status === "unavailable" ? "No data" : "Collecting readings"}</div>;
  }
  // Points are days (YYYY-MM-DD) except "today", which is timestamps.
  const t = (d: string) => (d.length > 10 ? Date.parse(d) : Date.parse(`${d}T12:00:00`));
  const t0 = t(f.points[0].day);
  const tLast = t(f.points.at(-1)!.day);
  const last = f.points.at(-1)!.v;
  let tEnd: number;
  let endV = last;
  let bandLow: number | null = null;
  let bandHigh: number | null = null;
  if (f.projected) {
    // End of the period: month end or Sunday.
    const now = new Date(tLast);
    tEnd = f.kind === "screen" ? tLast + (7 - ((now.getDay() + 6) % 7) - 1) * DAY : new Date(now.getFullYear(), now.getMonth() + 1, 0, 12).getTime();
    tEnd = Math.max(tEnd, tLast + DAY);
    endV = f.projected.value;
    bandLow = f.projected.low;
    bandHigh = f.projected.high;
  } else if (f.kind === "today") {
    tEnd = tLast + Math.max(30 * 60_000, (f.etaDays ?? 0) * DAY);
    endV = f.threshold;
  } else {
    const ahead = f.perMonth == null ? Math.max(1, (tLast - t0) / DAY / 6) : f.etaDays != null ? Math.min(f.etaDays, 730) : 60;
    tEnd = f.perMonth == null ? tLast + ahead * DAY : Math.max(tLast + ahead * DAY, tLast + 14 * DAY);
    endV = f.perMonth != null ? last + ((f.perMonth ?? 0) / 30) * ((tEnd - tLast) / DAY) : last;
  }
  const showThreshold = !f.projected;
  const vals = [...f.points.map((p) => p.v), endV, ...(showThreshold ? [f.threshold] : []), ...(bandLow != null ? [bandLow, bandHigh!] : [])];
  let lo = Math.min(...vals);
  let hi = Math.max(...vals);
  if (f.unit === "%") {
    lo = Math.max(0, lo - 5);
    hi = Math.min(100, hi + 3);
  } else if (f.unit === "celsius" || f.unit === "seconds" || f.unit === "hours") {
    const padV = (hi - lo) * 0.15 || 5;
    lo = Math.max(0, lo - padV);
    hi = hi + padV;
  } else {
    lo = 0;
    hi = hi * 1.08 || 1;
  }
  const x = (ms: number) => pad.l + ((ms - t0) / (tEnd - t0 || 1)) * (W - pad.l - pad.r);
  const y = (v: number) => pad.t + (1 - (v - lo) / (hi - lo || 1)) * (H - pad.t - pad.b);
  const line = f.points.map((p, i) => `${i ? "L" : "M"}${x(t(p.day)).toFixed(1)} ${y(p.v).toFixed(1)}`).join(" ");
  const area = `${line} L${x(tLast).toFixed(1)} ${H - pad.b} L${x(t0).toFixed(1)} ${H - pad.b}Z`;
  const tone = f.status === "urgent" ? "var(--color-critical)" : f.status === "soon" ? "var(--color-medium)" : "var(--color-accent)";
  const label = (ms: number) => (f.kind === "today" ? new Date(ms).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : new Date(ms).toLocaleDateString(undefined, { month: "short", day: f.projected ? "numeric" : undefined }));
  const todayPct = ((x(tLast) / W) * 100).toFixed(1);
  return (
    <div className="mt-4">
      <svg viewBox={`0 0 ${W} ${H}`} className="h-[120px] w-full" preserveAspectRatio="none" role="img" aria-label={`${f.label} history and forecast`}>
        <defs>
          <linearGradient id={`fg-${f.id}`} x1="0" x2="0" y1="0" y2="1">
            <stop offset="0" stopColor={tone} stopOpacity="0.25" />
            <stop offset="1" stopColor={tone} stopOpacity="0" />
          </linearGradient>
        </defs>
        {showThreshold && <line x1={pad.l} x2={W - pad.r} y1={y(f.threshold)} y2={y(f.threshold)} stroke="var(--color-critical)" strokeOpacity="0.5" strokeDasharray="2 4" vectorEffect="non-scaling-stroke" />}
        {bandLow != null && <path d={`M${x(tLast)} ${y(last)} L${x(tEnd)} ${y(bandHigh!)} L${x(tEnd)} ${y(bandLow)} Z`} fill={tone} opacity="0.12" />}
        <path d={area} fill={`url(#fg-${f.id})`} />
        <path d={line} fill="none" stroke={tone} strokeWidth="2" vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
        {(f.perMonth != null || f.projected || f.kind === "today") && <line x1={x(tLast)} y1={y(last)} x2={x(tEnd)} y2={y(endV)} stroke={tone} strokeWidth="1.5" strokeDasharray="5 5" vectorEffect="non-scaling-stroke" opacity="0.8" />}
        <circle cx={x(tLast)} cy={y(last)} r="3" fill={tone} />
      </svg>
      <div className="relative -mt-3 h-4 text-[10px] text-fg-subtle">
        {Number(todayPct) > 14 && <span className="absolute left-0">{label(t0)}</span>}
        <span className="absolute -translate-x-1/2" style={{ left: `${todayPct}%` }}>
          {f.kind === "today" ? "Now" : "Today"}
        </span>
        {Number(todayPct) < 86 && <span className="absolute right-0">{label(tEnd)}</span>}
      </div>
    </div>
  );
}
