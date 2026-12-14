import { CheckCircle2, CircleAlert, Fan, HeartPulse, Snowflake, Sparkles, Thermometer, Wind } from "lucide-react";
import { useState } from "react";
import { useNav, type RouteId } from "@/app-shell/router";
import { useSettings } from "@/app-shell/settings";
import { AppIcon } from "@/shared/AppIcon";
import { api } from "@/shared/api";
import { useAsync } from "@/shared/hooks";
import { toOrbitError } from "@/shared/ipc";
import { ConfirmDialog, useToast } from "@/shared/overlays";
import { Page } from "@/shared/Page";
import { TaskChart } from "@/shared/TaskChart";
import type { HealthFactor, ThermalStatus } from "@/shared/types";
import { Badge, Button, Callout, Card, CardHeader, ErrorState, LoadingBlock, PageHeader, Select, UpdatedAt, cx } from "@/shared/ui";

const LEVEL = {
  cool: { label: "Cool", tone: "accent", color: "var(--orbit-accent)" },
  warm: { label: "Warm", tone: "info", color: "var(--orbit-info)" },
  hot: { label: "Hot", tone: "high", color: "var(--orbit-high)" },
  critical: { label: "Too hot", tone: "critical", color: "var(--orbit-critical)" },
  unknown: { label: "Not reported", tone: "neutral", color: "var(--orbit-fg-subtle)" },
} as const;

const STATUS_ICON = { good: CheckCircle2, fair: CircleAlert, poor: CircleAlert, unknown: CircleAlert };
const STATUS_COLOR = { good: "text-accent", fair: "text-medium", poor: "text-critical", unknown: "text-fg-subtle" };

const CHECKLIST = [
  { t: "Fan and vents", d: "Shut down, unplug, and blow short bursts of compressed air through the vents. Hold the fan still so it doesn't over-spin." },
  { t: "Keyboard", d: "Turn the laptop upside down and tap gently; use compressed air between keys. A sticky key that stays grey in the keyboard test needs cleaning." },
  { t: "Screen", d: "Power off and wipe with a dry microfibre cloth. Run the display test afterwards to spot dead pixels versus dirt." },
  { t: "Ports", d: "Check USB-C and charging ports for lint with a light; remove it with a wooden toothpick, never metal." },
  { t: "Camera and microphone", d: "Wipe the webcam lens; check the mic grille for dust. Then run the camera and microphone tests." },
];

function Gauge({ c, level }: { c: number | null; level: ThermalStatus["level"] }) {
  const v = c == null ? 0 : Math.max(0, Math.min(1, (c - 20) / 80));
  const L = LEVEL[level];
  const a0 = Math.PI * 0.8;
  const a1 = Math.PI * 2.2;
  const ang = a0 + (a1 - a0) * v;
  const R = 70;
  const pt = (a: number) => [90 + R * Math.cos(a), 90 + R * Math.sin(a)];
  const [sx, sy] = pt(a0);
  const [ex, ey] = pt(a1);
  const [vx, vy] = pt(ang);
  return (
    <svg viewBox="0 0 180 160" className="w-[220px]" role="img" aria-label={`Temperature ${c ?? "unknown"} °C`}>
      <defs>
        <linearGradient id="tg" x1="0" x2="1">
          <stop offset="0" stopColor="#2ee06f" />
          <stop offset="0.55" stopColor="#f5b942" />
          <stop offset="1" stopColor="#ff5a5f" />
        </linearGradient>
      </defs>
      <path d={`M${sx},${sy} A${R},${R} 0 1 1 ${ex},${ey}`} fill="none" stroke="var(--orbit-line)" strokeWidth="12" strokeLinecap="round" />
      {c != null && <path d={`M${sx},${sy} A${R},${R} 0 ${ang - a0 > Math.PI ? 1 : 0} 1 ${vx},${vy}`} fill="none" stroke="url(#tg)" strokeWidth="12" strokeLinecap="round" style={{ transition: "d 600ms" }} />}
      {c != null && <circle cx={vx} cy={vy} r="7" fill={L.color} stroke="var(--orbit-bg)" strokeWidth="3" />}
      <text x="90" y="92" textAnchor="middle" className="fill-[var(--orbit-fg)] font-display" fontSize="34" fontWeight="600">
        {c == null ? "--" : Math.round(c)}
        <tspan fontSize="16" dx="2">°C</tspan>
      </text>
      <text x="90" y="116" textAnchor="middle" fill={L.color} fontSize="13" fontWeight="600">
        {L.label}
      </text>
    </svg>
  );
}

export default function HealthPage() {
  const thermal = useAsync(() => api.thermal(), [], 10_000);
  const report = useAsync(() => api.healthReport(), [], 120_000);
  const top = useAsync(() => api.topProcesses(5), [], 10_000);
  const { go } = useNav();
  const { get, set } = useSettings();
  const toast = useToast();
  const [confirm, setConfirm] = useState<null | boolean>(null);

  const t = thermal.data;
  const r = report.data;
  const last = get<string>("maintenance.lastCleaned", "");
  const interval = get<number>("maintenance.intervalMonths", 6);
  const due = last ? new Date(new Date(last).setMonth(new Date(last).getMonth() + interval)) : null;
  const overdue = due ? due.getTime() < Date.now() : true;
  const hist = t?.history ?? [];

  return (
    <Page>
      <PageHeader
        icon={HeartPulse}
        title="Machine health"
        description="Health, temperature and cooling."
        meta={<UpdatedAt at={thermal.updatedAt} loading={thermal.loading} />}
      />
      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.35fr)]">
        {/* Score */}
        <Card className="p-5">
          {report.error && !r ? (
            <ErrorState error={report.error} onRetry={report.reload} compact />
          ) : !r ? (
            <LoadingBlock label="Checking health" />
          ) : (
            <>
              <div className="flex items-center gap-5">
                <ScoreRing score={r.score} />
                <div>
                  <div className="text-xs text-fg-muted">Overall PC health</div>
                  <div className="font-display text-2xl font-semibold">{r.grade}</div>
                  <div className="mt-1 text-xs text-fg-subtle">{r.factors.filter((f) => f.status === "good").length} of {r.factors.length} checks look good · re-checked automatically</div>
                </div>
              </div>
              <ul className="mt-4 divide-y divide-line/60">
                {r.factors.map((f) => (
                  <FactorRow key={f.id} f={f} onOpen={() => f.route && go(f.route as RouteId)} />
                ))}
              </ul>
            </>
          )}
        </Card>

        {/* Temperature */}
        <div className="space-y-4">
          <Card>
            <CardHeader icon={Thermometer} title="Temperature" />
            {thermal.error && !t ? (
              <div className="px-5 pb-5">
                <ErrorState error={thermal.error} onRetry={thermal.reload} compact />
              </div>
            ) : !t ? (
              <LoadingBlock label="Reading sensors" rows={2} />
            ) : (
              <div className="flex flex-wrap items-center gap-4 px-5 pb-5">
                <Gauge c={t.latest?.maxC ?? null} level={t.level} />
                <div className="min-w-[280px] flex-1">
                  <TaskChart
                    label="Temperature and CPU load over the last hour"
                    times={hist.map((h) => h.t)}
                    series={[
                      { label: "Temperature °C", color: LEVEL[t.level].color, values: hist.map((h) => h.maxC) },
                      { label: "CPU %", color: "var(--orbit-info)", dashed: true, values: hist.map((h) => h.cpu) },
                    ]}
                    windowMs={Math.max(60_000, Math.min(3600_000, (hist[hist.length - 1]?.t ?? 0) - (hist[0]?.t ?? 0)))}
                    max={100}
                    gapMs={30_000}
                    topLeft="°C / CPU %"
                    topRight="100"
                    bottomLeft={hist.length > 6 ? `${Math.round(((hist[hist.length - 1].t - hist[0].t) / 60_000) || 1)} min` : "Collecting…"}
                    height={150}
                    format={(v) => v.toFixed(0)}
                  />
                  <div className="mt-3 flex flex-wrap gap-2 text-xs">
                    {t.zones.map((z) => (
                      <Badge key={z.name} tone={z.throttled ? "high" : "neutral"}>
                        {z.name} {Math.round(z.celsius)} °C{z.throttled ? ` · slowed to ${z.passiveLimit}%` : ""}
                      </Badge>
                    ))}
                    {t.cpuMhz ? <Badge tone="info">CPU {(t.cpuMhz / 1000).toFixed(2)} GHz{t.cpuPerf ? ` · ${t.cpuPerf}% of base` : ""}</Badge> : null}
                  </div>
                </div>
              </div>
            )}
          </Card>

          {/* Cooling */}
          <Card className={cx(t?.cooling.active && "border-info/50")}>
            <CardHeader
              icon={Snowflake}
              title="Cool it down"
              subtitle={t?.cooling.active ? `Cooling mode is on: CPU capped at ${t.cooling.maxStateAc ?? "?"}%` : "Turn on when the PC runs hot or the fan is loud"}
              actions={
                t && (
                  <Button size="sm" variant={t.cooling.active ? "secondary" : "primary"} icon={Snowflake} onClick={() => setConfirm(!t.cooling.active)}>
                    {t.cooling.active ? "Turn off cooling mode" : "Turn on cooling mode"}
                  </Button>
                )
              }
            />
            <div className="grid gap-4 px-5 pb-5 md:grid-cols-2">
              <div className="text-[13px] text-fg-muted">
                Cooling mode caps the processor at 80% of its top speed (this removes turbo boost, the biggest source of heat) and switches Windows to <em>Best power efficiency</em>. Most everyday work feels the same; heavy tasks take a little longer. Turning it off restores your previous settings exactly.
                <div className="mt-2 text-xs text-fg-subtle">
                  Fans: {t?.fans.length ? t.fans.map((f) => `${f.name}${f.rpm ? ` ${f.rpm} rpm` : ""}`).join(", ") : "this PC's firmware doesn't report fan speed to Windows, so ORBIT judges cooling from temperature against load."}
                </div>
              </div>
              <div>
                <div className="mb-1.5 text-xs font-medium text-fg-muted">Using the most CPU now</div>
                <ul className="space-y-1">
                  {(top.data ?? []).map((p) => (
                    <li key={p.pid} className="flex items-center gap-2 text-[13px]">
                      <AppIcon path={p.exePath} size={16} />
                      <span className="min-w-0 flex-1 truncate">{p.name}</span>
                      <span className="tabular text-fg-muted">{p.cpuPercent != null ? `${p.cpuPercent.toFixed(0)}%` : "-"}</span>
                    </li>
                  ))}
                </ul>
                <Button size="sm" variant="ghost" className="mt-2" onClick={() => go("programs")}>
                  Close heavy programs…
                </Button>
              </div>
            </div>
          </Card>
        </div>

        {/* Dust & maintenance */}
        <Card className="xl:col-span-2">
          <CardHeader
            icon={Wind}
            title="Dust, fan and upkeep"
            subtitle={t ? t.dust.detail : "Judged from temperature at light load"}
            actions={
              <Button
                size="sm"
                variant={overdue ? "primary" : "secondary"}
                icon={Sparkles}
                onClick={async () => {
                  await api.markCleaned();
                  await set("maintenance.lastCleaned", new Date().toISOString().slice(0, 10));
                  report.reload();
                  toast("success", "Cleaning recorded. ORBIT will remind you when the next one is due.");
                }}
              >
                I cleaned it today
              </Button>
            }
          />
          <div className="grid gap-5 px-5 pb-5 lg:grid-cols-[260px_minmax(0,1fr)]">
            <div className="space-y-3">
              <div className="flex items-center gap-3 rounded-xl border border-line bg-bg-sunken/40 p-3">
                <Fan className={cx("size-9", t?.dust.verdict === "clean" ? "text-critical" : t?.dust.verdict === "watch" ? "text-medium" : "text-accent")} style={{ animation: "orbit-spin 1.6s linear infinite" }} aria-hidden />
                <div>
                  <div className="text-[13px] font-semibold">{t?.dust.verdict === "clean" ? "Cleaning recommended" : t?.dust.verdict === "watch" ? "Keep an eye on it" : t?.dust.verdict === "ok" ? "Cooling healthy" : "Still learning"}</div>
                  <div className="text-xs text-fg-subtle">{t ? `${t.dust.samples} light-load readings` : ""}</div>
                </div>
              </div>
              <div className="text-[13px]">
                <div className="text-xs text-fg-muted">Last cleaned</div>
                <div className="font-medium">{last ? new Date(last).toLocaleDateString([], { year: "numeric", month: "long", day: "numeric" }) : "Not recorded"}</div>
                <div className={cx("mt-0.5 text-xs", overdue ? "text-medium" : "text-fg-subtle")}>{due ? `${overdue ? "Was due" : "Next due"} ${due.toLocaleDateString([], { month: "long", year: "numeric" })}` : "Record a clean to start reminders"}</div>
              </div>
              <Select label="Remind me every" value={String(interval)} onChange={(e) => void set("maintenance.intervalMonths", Number(e.target.value))}>
                {[3, 6, 9, 12].map((m) => (
                  <option key={m} value={String(m)}>
                    {m} months
                  </option>
                ))}
              </Select>
            </div>
            <ol className="grid gap-2 md:grid-cols-2">
              {CHECKLIST.map((c, i) => (
                <li key={c.t} className="flex gap-3 rounded-lg border border-line p-3">
                  <span className="grid size-6 shrink-0 place-items-center rounded-full bg-accent-soft text-xs font-semibold text-accent">{i + 1}</span>
                  <div>
                    <div className="text-[13px] font-medium">{c.t}</div>
                    <div className="text-xs text-fg-muted">{c.d}</div>
                  </div>
                </li>
              ))}
              <li className="flex items-center gap-2 rounded-lg border border-dashed border-line p-3 text-xs text-fg-muted">
                After cleaning, test the hardware:
                <Button size="sm" variant="ghost" onClick={() => go("tests", "keyboard")}>Keyboard</Button>
                <Button size="sm" variant="ghost" onClick={() => go("tests", "display")}>Screen</Button>
                <Button size="sm" variant="ghost" onClick={() => go("tests", "camera")}>Camera</Button>
              </li>
            </ol>
          </div>
        </Card>
      </div>
      {t?.level === "critical" && (
        <div className="mt-4">
          <Callout tone="critical" title="Your PC is very hot.">
            Save your work. Turn on cooling mode, close heavy programs, and make sure the vents aren't blocked (don't use a laptop on a bed or lap cushion).
          </Callout>
        </div>
      )}

      <ConfirmDialog
        open={confirm != null}
        onClose={() => setConfirm(null)}
        title={confirm ? "Turn on cooling mode?" : "Turn off cooling mode?"}
        confirmLabel={confirm ? "Turn on" : "Turn off"}
        danger={false}
        onConfirm={async () => {
          try {
            await api.setCooling(!!confirm);
            thermal.reload();
            toast("success", confirm ? "Cooling mode on." : "Cooling mode off; previous settings restored.");
          } catch (e) {
            toast("error", toOrbitError(e).message);
          }
        }}
      >
        {confirm
          ? "ORBIT will cap the processor at 80% of its maximum speed and set the power mode to Best power efficiency. You can turn it off at any time to restore your current settings."
          : "ORBIT will restore the processor limit and power mode you had before."}
      </ConfirmDialog>
    </Page>
  );
}

function ScoreRing({ score }: { score: number }) {
  const color = score >= 85 ? "var(--orbit-accent)" : score >= 65 ? "var(--orbit-medium)" : "var(--orbit-critical)";
  const c = 2 * Math.PI * 44;
  return (
    <div className="relative size-[112px]">
      <svg viewBox="0 0 100 100" className="size-full -rotate-90">
        <circle cx="50" cy="50" r="44" fill="none" stroke="var(--orbit-line)" strokeWidth="8" />
        <circle cx="50" cy="50" r="44" fill="none" stroke={color} strokeWidth="8" strokeLinecap="round" strokeDasharray={`${(score / 100) * c} ${c}`} style={{ transition: "stroke-dasharray 900ms cubic-bezier(.2,.8,.2,1)", filter: `drop-shadow(0 0 6px ${color})` }} />
      </svg>
      <div className="absolute inset-0 grid place-items-center">
        <div className="text-center">
          <div className="tabular font-display text-3xl font-semibold">{score}</div>
          <div className="-mt-1 text-[10px] text-fg-subtle">/ 100</div>
        </div>
      </div>
    </div>
  );
}

function FactorRow({ f, onOpen }: { f: HealthFactor; onOpen: () => void }) {
  const Icon = STATUS_ICON[f.status] ?? CircleAlert;
  return (
    <li>
      <button onClick={onOpen} disabled={!f.route} className="flex w-full items-center gap-3 py-2 text-left enabled:hover:bg-panel-2/40">
        <Icon className={cx("size-4 shrink-0", STATUS_COLOR[f.status])} aria-hidden />
        <span className="w-36 shrink-0 text-[13px] font-medium">{f.label}</span>
        <span className="min-w-0 flex-1 truncate text-xs text-fg-muted" title={f.detail}>
          {f.detail}
        </span>
        {f.status !== "unknown" && (
          <span className="h-1.5 w-16 overflow-hidden rounded-full bg-line">
            <span className={cx("block h-full rounded-full", f.status === "good" ? "bg-accent" : f.status === "fair" ? "bg-medium" : "bg-critical")} style={{ width: `${f.score}%` }} />
          </span>
        )}
      </button>
    </li>
  );
}
