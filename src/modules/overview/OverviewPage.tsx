import {
  Activity,
  ArrowDown,
  ArrowRight,
  ArrowUp,
  BatteryCharging,
  CircuitBoard,
  Clock,
  Code2,
  Cpu,
  FileText,
  HardDrive,
  History,
  MemoryStick,
  MonitorCheck,
  ShieldCheck,
  Usb,
  LayoutGrid,
  Stethoscope,
  Wifi,
  type LucideIcon,
} from "lucide-react";
import { type ReactNode } from "react";
import { useNav, type RouteId } from "@/app-shell/router";
import { api } from "@/shared/api";
import { niceMax } from "@/shared/TaskChart";
import { AreaChart, Gauge } from "@/shared/charts";
import { NetworkFlow } from "../network-activity/NetworkFlow";
import { formatBitsPerSec, formatBytes, formatDuration, greeting, pct, relativeTime } from "@/shared/format";
import { useAsync, useEvent, useTick } from "@/shared/hooks";
import { Page } from "@/shared/Page";
import { usePerf } from "@/shared/samples";
import type { ActivityEvent } from "@/shared/types";
import { Badge, Card, ErrorState, SeverityBadge, cx } from "@/shared/ui";
import { healthBand, healthPercent } from "../battery-intelligence/health";

function MetricCard({ icon: Icon, label, value, gauge, sub, color, onClick, stats, children }: { icon: LucideIcon; label: string; value: ReactNode; gauge: number | null; sub?: ReactNode; color: string; onClick?: () => void; stats?: [string, ReactNode][]; children?: ReactNode }) {
  return (
    <Card className={cx("group relative overflow-hidden transition-colors", onClick && "cursor-pointer hover:border-line-strong")} onClick={onClick}>
      <div aria-hidden className="pointer-events-none absolute -top-16 -right-16 size-40 rounded-full opacity-20 blur-3xl transition-opacity group-hover:opacity-35" style={{ background: color }} />
      <div className="flex items-center gap-2 px-5 pt-4 text-[13px] text-fg-muted">
        <Icon className="size-4" style={{ color }} aria-hidden />
        {label}
      </div>
      <div className="flex items-center gap-4 px-5 pt-2">
        <Gauge value={gauge} color={color} size={82} label={`${label} ${gauge == null ? "unknown" : `${gauge.toFixed(0)} percent`}`}>
          <span className="tabular font-display text-[17px] leading-none font-semibold">{value}</span>
        </Gauge>
        <div className="min-w-0 flex-1 space-y-1">
          {stats?.map(([k, v]) => (
            <div key={k} className="flex items-baseline justify-between gap-2 text-xs">
              <span className="text-fg-subtle">{k}</span>
              <span className="tabular font-medium whitespace-nowrap">{v}</span>
            </div>
          ))}
          {sub && <div className="truncate pt-0.5 text-[11px] text-fg-subtle">{sub}</div>}
        </div>
      </div>
      <div className="mt-2 h-[64px] px-3 pb-3">{children}</div>
    </Card>
  );
}

const statsOf = (vals: (number | null)[]) => {
  const v = vals.filter((x): x is number => x != null && Number.isFinite(x));
  return v.length ? { peak: Math.max(...v), avg: v.reduce((s, x) => s + x, 0) / v.length } : null;
};

function SummaryCard({ icon: Icon, title, route, children, badge }: { icon: LucideIcon; title: string; route: RouteId; children: ReactNode; badge?: ReactNode }) {
  const { go } = useNav();
  return (
    <Card className="flex flex-col">
      <div className="flex items-center gap-2.5 px-5 pt-4 pb-2">
        <Icon className="size-[18px] text-accent" aria-hidden />
        <h2 className="text-[15px] font-semibold">{title}</h2>
        {badge}
        <button onClick={() => go(route)} className="ml-auto inline-flex items-center gap-1 text-[13px] text-accent hover:underline">
          View details <ArrowRight className="size-3.5" aria-hidden />
        </button>
      </div>
      <div className="flex-1 px-5 pb-4">{children}</div>
    </Card>
  );
}

const TONE_TEXT = { accent: "text-accent", medium: "text-medium", high: "text-high", critical: "text-critical" } as const;

const MODULE_ICON: Record<string, LucideIcon> = { drivers: CircuitBoard, network: Activity, usb: Usb, vuln: ShieldCheck, devmon: Code2, logs: FileText, battery: BatteryCharging, diagnostics: Stethoscope, wifi: Wifi, programs: LayoutGrid, app: MonitorCheck, settings: History };

export default function OverviewPage() {
  const { go } = useNav();
  useTick(30_000);
  const sys = useAsync(() => api.systemSnapshot(), [], 3000);
  const disks = useAsync(() => api.disks(), [], 60_000);
  const conns = useAsync(() => api.connections(), [], 10_000);
  const usb = useAsync(() => api.usbDevices(), [], 15_000);
  const ports = useAsync(() => api.listeningPorts(), [], 15_000);
  const runs = useAsync(() => api.managedRuns(), [], 10_000);
  const bat = useAsync(() => api.battery(), [], 30_000);
  const apps = useAsync(() => api.softwareCached(), []);
  const vuln = useAsync(() => api.vulnStatus(), [], 15_000);
  const diag = useAsync(() => api.diagRuns(1), []);
  const bookmarks = useAsync(() => api.logBookmarks(), []);
  const activity = useAsync(() => api.activity({ limit: 8 }), [], 20_000);
  useEvent<ActivityEvent>("activity://new", () => void activity.reload());

  const perf = usePerf();
  const times = perf.map((p) => p.t);
  const cpu = perf.map((p) => p.cpu);
  const mem = perf.map((p) => (p.memTotal ? (p.memUsed / p.memTotal) * 100 : null));
  const disk = perf.map((p) => p.diskActive);
  const rx = perf.map((p) => p.rxBps);
  const tx = perf.map((p) => p.txBps);
  const last = perf[perf.length - 1];
  const netMaxBits = niceMax(Math.max(0, ...rx.map((v) => (v ?? 0) * 8), ...tx.map((v) => (v ?? 0) * 8)), 100_000);

  if (sys.error && !sys.data) return <Page><ErrorState error={sys.error} onRetry={sys.reload} /></Page>;

  const s = sys.data;
  const memPct = last?.memTotal ? (last.memUsed / last.memTotal) * 100 : s && s.memTotalBytes ? (s.memUsedBytes / s.memTotalBytes) * 100 : null;
  const cpuNow = last?.cpu ?? s?.cpuPercent ?? null;
  const sysDisk = disks.data?.find((d) => d.id === "C:") ?? disks.data?.[0];
  const diskPct = sysDisk ? ((sysDisk.sizeBytes - sysDisk.freeBytes) / sysDisk.sizeBytes) * 100 : null;
  const b = bat.data?.batteries[0];
  const health = b ? healthPercent(b) : null;
  const band = healthBand(health);

  const list = conns.data?.connections ?? [];
  const established = list.filter((c) => c.state === "ESTABLISHED" && c.remoteScope !== "loopback");
  const remoteHosts = new Set(established.map((c) => c.remoteAddr)).size;
  const byProc = new Map<string, number>();
  for (const c of established) byProc.set(c.processName ?? "unknown", (byProc.get(c.processName ?? "unknown") ?? 0) + 1);
  const topProcs = [...byProc].sort((a, b) => b[1] - a[1]).slice(0, 3);

  const usbVisible = (usb.data?.devices ?? []).filter((d) => !d.infrastructure);
  const usbConnected = usbVisible.filter((d) => d.connected);
  const usbNew = usbConnected.filter((d) => d.trust === "unknown");
  const usbUntrusted = usbConnected.filter((d) => d.trust === "untrusted");
  const exposed = (ports.data ?? []).filter((p) => p.protocol === "TCP" && (p.bindScope === "unspecified" || p.bindScope === "private") && p.pid !== 4);
  const exposedProcs = new Set(exposed.map((p) => p.processName)).size;
  const runningRuns = (runs.data ?? []).filter((r) => r.status === "running");
  const lastDiag = diag.data?.[0];
  const chart = (values: (number | null)[], color: string, label: string) => <AreaChart times={times} series={[{ values, color, label }]} max={100} height={60} format={(v) => `${v.toFixed(1)}%`} label={`${label}, last 60 seconds`} />;
  const st = (vals: (number | null)[]): [string, ReactNode][] => {
    const x = statsOf(vals);
    return [
      ["Peak", x ? pct(x.peak) : "…"],
      ["Average", x ? pct(x.avg) : "…"],
    ];
  };
  const vc = vuln.data?.counts;
  const vulnTotal = vc ? vc.critical + vc.high + vc.medium + vc.low + vc.unknown : 0;

  return (
    <Page>
      <header className="mb-5 flex items-center gap-5">
        <div className="relative grid size-16 place-items-center rounded-full border border-accent/25 bg-accent-soft">
          <MonitorCheck className="size-7 text-accent" aria-hidden />
        </div>
        <div className="min-w-0 flex-1">
          <h1 className="font-display text-[28px] leading-tight font-semibold tracking-tight">
            {greeting()}
            {s?.userName ? `, ${s.userName}` : ""}
          </h1>
          <p className="mt-0.5 text-[14px] text-fg-muted">
            {s ? (
              <>
                {s.hostName} · {s.osName} · up {formatDuration(s.uptimeSecs)} · {s.processCount || "…"} processes
              </>
            ) : (
              "Reading system snapshot…"
            )}
          </p>
        </div>
      </header>

      <div className="grid grid-cols-2 gap-4 xl:grid-cols-4">
        <MetricCard icon={Cpu} label="CPU" color="var(--orbit-info)" gauge={cpuNow} value={cpuNow == null ? "…" : pct(cpuNow)} stats={st(cpu)} sub={s ? `${s.cpuCores} logical processors` : undefined} onClick={() => go("devmon")}>
          {chart(cpu, "var(--orbit-info)", "CPU")}
        </MetricCard>
        <MetricCard icon={MemoryStick} label="Memory" color="var(--orbit-violet)" gauge={memPct} value={pct(memPct)} stats={[["In use", last ? formatBytes(last.memUsed) : "…"], ["Total", last ? formatBytes(last.memTotal) : "…"]]} sub={statsOf(mem) ? `Peak ${pct(statsOf(mem)!.peak)} in the last minute` : undefined}>
          {chart(mem, "var(--orbit-violet)", "Memory")}
        </MetricCard>
        <MetricCard
          icon={HardDrive}
          label="Disk"
          color="var(--orbit-accent)"
          gauge={last?.diskActive ?? null}
          value={last?.diskActive == null ? "…" : pct(last.diskActive)}
          stats={[
            ["Read", last?.diskReadBps != null ? `${formatBytes(last.diskReadBps)}/s` : "…"],
            ["Write", last?.diskWriteBps != null ? `${formatBytes(last.diskWriteBps)}/s` : "…"],
          ]}
          sub={sysDisk ? `${sysDisk.id} ${pct(diskPct)} full · ${formatBytes(sysDisk.freeBytes)} free` : disks.error?.message}
        >
          {chart(disk, "var(--orbit-accent)", "Disk active time")}
        </MetricCard>
        <MetricCard
          icon={BatteryCharging}
          label="Battery"
          color={b && b.percent != null && b.percent < 20 ? "var(--orbit-critical)" : "var(--orbit-medium)"}
          gauge={b?.percent ?? null}
          value={b ? pct(b.percent) : bat.data ? "None" : "…"}
          stats={[
            ["State", b ? b.state : "…"],
            ["Health", band ? <span className={TONE_TEXT[band.tone]}>{health!.toFixed(0)}%</span> : "…"],
          ]}
          sub={b ? (b.timeToEmptySecs ? `About ${formatDuration(b.timeToEmptySecs)} left (estimate)` : band?.label) : bat.error?.message ?? (bat.data ? "Not detected on this device" : undefined)}
          onClick={() => go("battery")}
        >
          <BatteryBars percent={b?.percent ?? null} charging={!!b && /charg/i.test(b.state) && !/dis/i.test(b.state)} />
        </MetricCard>
      </div>

      <div className="mt-4 grid gap-4 xl:grid-cols-[1.6fr_1fr]">
        <SummaryCard icon={Wifi} title="Network Activity" route="network">
          <div className="flex flex-wrap items-end gap-x-10 gap-y-3">
            <div className="flex items-center gap-2">
              <ArrowUp className="size-5 text-high" aria-hidden />
              <div>
                <div className="tabular font-display text-2xl font-semibold">{formatBitsPerSec(last?.txBps)}</div>
                <div className="text-xs text-fg-muted">Send</div>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <ArrowDown className="size-5 text-info" aria-hidden />
              <div>
                <div className="tabular font-display text-2xl font-semibold">{formatBitsPerSec(last?.rxBps)}</div>
                <div className="text-xs text-fg-muted">Receive</div>
              </div>
            </div>
            <div className="ml-auto grid grid-cols-3 gap-6 text-right">
              <div>
                <div className="tabular text-lg font-semibold">{conns.data ? established.length : "…"}</div>
                <div className="text-[11px] text-fg-muted">Established</div>
              </div>
              <div>
                <div className="tabular text-lg font-semibold">{conns.data ? remoteHosts : "…"}</div>
                <div className="text-[11px] text-fg-muted">Remote hosts</div>
              </div>
              <div>
                <div className="tabular text-lg font-semibold">{conns.data ? list.filter((c) => c.state === "LISTEN").length : "…"}</div>
                <div className="text-[11px] text-fg-muted">Listening</div>
              </div>
            </div>
          </div>
          <div className="mt-3">
            <div className="mb-1 flex justify-between text-[11px] text-fg-subtle">
              <span>↑ Upload · ↓ Download</span>
              <span>Scale {formatBitsPerSec(netMaxBits / 8)}</span>
            </div>
            <AreaChart
              times={times}
              series={[
                { values: tx, color: "var(--orbit-high)", label: "Send" },
                { values: rx, color: "var(--orbit-info)", label: "Receive", mirrored: true },
              ]}
              max={netMaxBits / 8}
              height={130}
              format={(v) => formatBitsPerSec(v)}
              label="Network throughput, last 60 seconds"
            />
          </div>
          {topProcs.length > 0 && (
            <div className="mt-2 text-xs text-fg-muted">
              Most connected: {topProcs.map(([n, k]) => `${n} (${k})`).join(" · ")}
            </div>
          )}
        </SummaryCard>

        <SummaryCard icon={ShieldCheck} title="Security Status" route="usb">
          <ul className="space-y-2.5 text-[13px]">
            <li className="flex items-center gap-2.5">
              <Usb className="size-4 text-fg-subtle" aria-hidden />
              <span className="flex-1">USB devices connected</span>
              <span className="tabular font-semibold">{usb.data ? usbConnected.length : "…"}</span>
              {usbUntrusted.length > 0 && <SeverityBadge severity="warning" />}
            </li>
            <li className="flex items-center gap-2.5">
              <Usb className="size-4 text-fg-subtle" aria-hidden />
              <span className="flex-1">Connected devices not yet reviewed</span>
              <span className="tabular font-semibold">{usb.data ? usbNew.length : "…"}</span>
            </li>
            <li className="flex items-center gap-2.5">
              <Activity className="size-4 text-fg-subtle" aria-hidden />
              <button className="flex-1 text-left hover:underline" onClick={() => go("devmon")}>
                Programs accepting network connections
              </button>
              <span className="tabular font-semibold">{ports.data ? exposedProcs : "…"}</span>
            </li>
            <li className="flex items-center gap-2.5">
              <ShieldCheck className="size-4 text-fg-subtle" aria-hidden />
              <button className="flex-1 text-left hover:underline" onClick={() => go("vuln")}>
                Software inventoried
              </button>
              <span className="tabular font-semibold">{apps.data?.length ? apps.data.length : "Not scanned"}</span>
            </li>
            <li className="flex items-center gap-2.5">
              <ShieldCheck className="size-4 text-fg-subtle" aria-hidden />
              <button className="flex-1 text-left hover:underline" onClick={() => go("vuln")}>
                Known vulnerabilities (NVD)
              </button>
              {!vuln.data ? (
                <span className="text-fg-subtle">…</span>
              ) : !vuln.data.enabled ? (
                <Badge tone="neutral">Off · turn on</Badge>
              ) : vuln.data.state === "checking" ? (
                <Badge tone="info">Checking {vuln.data.progress ? `${vuln.data.progress.done}/${vuln.data.progress.total}` : "…"}</Badge>
              ) : vulnTotal === 0 ? (
                <Badge tone="accent">None found</Badge>
              ) : (
                <span className="flex items-center gap-1">
                  {vc!.critical > 0 && <Badge tone="critical">{vc!.critical} critical</Badge>}
                  {vc!.high > 0 && <Badge tone="high">{vc!.high} high</Badge>}
                  {vc!.medium + vc!.low + vc!.unknown > 0 && <Badge tone="medium">{vc!.medium + vc!.low + vc!.unknown} other</Badge>}
                </span>
              )}
            </li>
            {vc && vc.exploited > 0 && (
              <li className="flex items-center gap-2.5 text-critical">
                <ShieldCheck className="size-4" aria-hidden />
                <span className="flex-1">Actively exploited (CISA KEV)</span>
                <span className="tabular font-semibold">{vc.exploited}</span>
              </li>
            )}
          </ul>
        </SummaryCard>
      </div>

      <div className="mt-4">
        <SummaryCard icon={Activity} title="Live Internet Flow" route="network">
          <NetworkFlow compact onOpen={() => go("network")} />
        </SummaryCard>
      </div>

      <div className="mt-4 grid gap-4 xl:grid-cols-3">
        <SummaryCard icon={Code2} title="Development" route="devmon">
          <div className="grid grid-cols-2 gap-4">
            <div>
              <div className="tabular text-2xl font-semibold">{ports.data ? new Set(ports.data.filter((p) => p.protocol === "TCP").map((p) => p.port)).size : "…"}</div>
              <div className="text-xs text-fg-muted">TCP ports listening</div>
            </div>
            <div>
              <div className="tabular text-2xl font-semibold">{runs.data ? runningRuns.length : "…"}</div>
              <div className="text-xs text-fg-muted">Launched by ORBIT</div>
            </div>
          </div>
          {runningRuns.length > 0 && <div className="mt-2 truncate text-xs text-fg-subtle">{runningRuns.map((r) => r.label).join(" · ")}</div>}
        </SummaryCard>
        <SummaryCard icon={Wifi} title="Network Health" route="diagnostics">
          {lastDiag ? (
            <>
              <div className="text-[13px]">{lastDiag.summary ?? lastDiag.status}</div>
              <div className="mt-1 text-xs text-fg-subtle">Last test {relativeTime(lastDiag.startedAt)}</div>
            </>
          ) : (
            <div className="text-[13px] text-fg-muted">No diagnostics run yet. Open the troubleshooter to test DNS, gateway and internet reachability.</div>
          )}
        </SummaryCard>
        <SummaryCard icon={FileText} title="Logs" route="logs">
          <div className="text-[13px] text-fg-muted">
            {bookmarks.data?.length ? `${bookmarks.data.length} bookmarked finding${bookmarks.data.length === 1 ? "" : "s"}.` : "No findings bookmarked yet."} Import a log file or read Windows events to find recurring errors.
          </div>
        </SummaryCard>
      </div>

      <div className="mt-4 grid gap-4 xl:grid-cols-[1.2fr_1fr]">
        <Card>
          <div className="flex items-center gap-2.5 px-5 pt-4 pb-2">
            <Clock className="size-[18px] text-accent" aria-hidden />
            <h2 className="text-[15px] font-semibold">Recent Activity</h2>
            <button onClick={() => go("activity")} className="ml-auto inline-flex items-center gap-1 text-[13px] text-accent hover:underline">
              View all <ArrowRight className="size-3.5" aria-hidden />
            </button>
          </div>
          <ul className="divide-y divide-line/60 px-2 pb-2">
            {activity.data?.length === 0 && <li className="px-3 py-6 text-center text-[13px] text-fg-muted">Activity from all modules will appear here.</li>}
            {activity.data?.map((e) => {
              const Icon = MODULE_ICON[e.module] ?? History;
              return (
                <li key={e.id} className="flex items-center gap-3 px-3 py-2.5">
                  <span aria-hidden className={cx("size-2 shrink-0 rounded-full", e.severity === "warning" || e.severity === "critical" ? "bg-high" : e.severity === "notice" ? "bg-medium" : "bg-accent")} />
                  <Icon className="size-4 shrink-0 text-fg-subtle" aria-hidden />
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[13px]">{e.title}</div>
                    {e.detail && <div className="truncate text-xs text-fg-subtle">{e.detail}</div>}
                  </div>
                  <span className="shrink-0 text-xs text-fg-subtle tabular">{relativeTime(e.ts)}</span>
                </li>
              );
            })}
          </ul>
        </Card>
        <Card>
          <div className="flex items-center gap-2.5 px-5 pt-4 pb-3">
            <h2 className="text-[15px] font-semibold">Quick Tools</h2>
          </div>
          <div className="grid grid-cols-3 gap-2 px-4 pb-4">
            {(
              [
                [ShieldCheck, "Scan Software", "vuln"],
                [Wifi, "Check Network", "diagnostics"],
                [FileText, "View Logs", "logs"],
                [BatteryCharging, "Battery Health", "battery"],
                [Usb, "Manage USB Devices", "usb"],
                [Code2, "Monitor Development", "devmon"],
              ] as const
            ).map(([Icon, label, route]) => (
              <button key={label} onClick={() => go(route)} className="flex h-[78px] flex-col items-center justify-center gap-1.5 rounded-lg border border-line bg-bg-sunken px-2 text-center text-xs text-fg hover:border-accent/40 hover:bg-accent-soft">
                <Icon className="size-5 text-accent" aria-hidden />
                {label}
              </button>
            ))}
          </div>
        </Card>
      </div>
    </Page>
  );
}

/** Battery level as a row of cells that fill up, with a sweeping shimmer while charging. */
function BatteryBars({ percent, charging }: { percent: number | null; charging: boolean }) {
  const cells = 20;
  const full = percent == null ? 0 : Math.round((percent / 100) * cells);
  const color = percent != null && percent < 20 ? "var(--orbit-critical)" : percent != null && percent < 40 ? "var(--orbit-medium)" : "var(--orbit-accent)";
  return (
    <div className="relative flex h-full items-end gap-[3px] overflow-hidden" role="img" aria-label={percent == null ? "Battery level unknown" : `Battery ${percent.toFixed(0)} percent${charging ? ", charging" : ""}`}>
      {Array.from({ length: cells }, (_, i) => (
        <div
          key={i}
          className="flex-1 rounded-[3px] transition-all duration-700"
          style={{
            height: `${30 + (i / cells) * 70}%`,
            background: i < full ? `linear-gradient(to top, color-mix(in srgb, ${color} 50%, transparent), ${color})` : "var(--orbit-bg-sunken)",
            boxShadow: i < full ? `0 0 6px color-mix(in srgb, ${color} 40%, transparent)` : undefined,
            animation: charging && i === full ? "orbit-blink 1.2s ease-in-out infinite" : undefined,
          }}
        />
      ))}
    </div>
  );
}
