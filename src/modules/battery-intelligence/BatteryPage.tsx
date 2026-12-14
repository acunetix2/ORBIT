import { BatteryCharging, BatteryWarning, FileBarChart, Gauge, Lightbulb, PlugZap } from "lucide-react";
import { useState } from "react";
import { api } from "@/shared/api";
import { Ring } from "@/shared/charts";
import { TaskChart } from "@/shared/TaskChart";
import { formatDuration, num, pct } from "@/shared/format";
import { useAsync } from "@/shared/hooks";
import { toOrbitError } from "@/shared/ipc";
import { ExportMenu, useToast } from "@/shared/overlays";
import { Page } from "@/shared/Page";
import { AppIcon } from "@/shared/AppIcon";
import type { BatteryReading } from "@/shared/types";
import { Badge, Button, Callout, Card, CardHeader, EmptyState, ErrorState, LoadingBlock, PageHeader, Provenance, Select, UpdatedAt } from "@/shared/ui";
import { ChargingCard } from "./ChargingAnimation";
import { PowerOptimization } from "./PowerOptimization";
import { dischargeRatePctPerHour, healthBand, healthPercent, recommendations } from "./health";

const TONE_VAR = { accent: "var(--orbit-accent)", medium: "var(--orbit-medium)", high: "var(--orbit-high)", critical: "var(--orbit-critical)" } as const;
const STATE_LABEL: Record<string, string> = { charging: "Charging", discharging: "On battery", full: "Fully charged", "not-charging": "Plugged in, not charging", unknown: "Unknown" };

function Row({ label, value, kind }: { label: string; value: React.ReactNode; kind?: "measured" | "reported" | "estimated" }) {
  return (
    <div className="flex items-center gap-3 border-b border-line/60 py-2 text-[13px] last:border-0">
      <span className="w-44 shrink-0 text-fg-muted">{label}</span>
      <span className="tabular min-w-0 flex-1 font-medium">{value}</span>
      {kind && !(typeof value === "string" && /^(Not |Needs )/.test(value)) && <Provenance kind={kind} />}
    </div>
  );
}

export default function BatteryPage() {
  const status = useAsync(() => api.battery(), [], 15_000);
  const [hours, setHours] = useState(24);
  const hist = useAsync(() => api.batteryHistory(hours), [hours], 60_000);
  const top = useAsync(() => api.topProcesses(5), [], 10_000);
  const toast = useToast();
  const [reportBusy, setReportBusy] = useState(false);

  const b = status.data?.batteries[0];
  const health = b ? healthPercent(b) : null;
  const band = healthBand(health);
  const rate = hist.data ? dischargeRatePctPerHour(hist.data) : null;
  const tips = b ? recommendations(b, health, (top.data ?? []).map((p) => ({ name: p.name, cpuPercent: p.cpuPercent }))) : [];
  const pts = (hist.data ?? []).filter((p) => p.batteryIndex === 0);
  const span = hours >= 48 ? `${hours / 24} days` : `${hours} hours`;

  const makeReport = async () => {
    setReportBusy(true);
    try {
      const path = await api.batteryWindowsReport();
      await api.revealPath(path);
      toast("success", "Windows battery report created and shown in Explorer.");
    } catch (e) {
      toast("error", toOrbitError(e).message);
    } finally {
      setReportBusy(false);
    }
  };

  return (
    <Page>
      <PageHeader
        icon={BatteryCharging}
        title="Battery Intelligence"
        description="Charge, health and wear."
        meta={<><UpdatedAt at={status.updatedAt} loading={status.loading} onRefresh={status.reload} />{status.data && <span>Source: {status.data.source}</span>}</>}
        actions={
          <>
            <Button icon={FileBarChart} busy={reportBusy} onClick={() => void makeReport()} disabled={!b}>
              Windows battery report
            </Button>
            <ExportMenu
              baseName="orbit-battery-history"
              title="ORBIT battery history"
              disabled={!hist.data?.length}
              getRows={() => (hist.data ?? []).map((p) => ({ time: p.ts, percent: p.percent, state: p.state, rateW: p.energyRateW }))}
            />
          </>
        }
      />

      {status.error && !status.data ? (
        <ErrorState error={status.error} onRetry={status.reload} />
      ) : !status.data ? (
        <LoadingBlock rows={6} />
      ) : !b ? (
        <Card>
          <EmptyState icon={PlugZap} title="No battery detected" body="This PC appears to run on mains power only, or Windows doesn't expose a battery. Nothing to monitor here." />
        </Card>
      ) : (
        <div className="space-y-4">
          <ChargingCard />
          <div className="grid grid-cols-[1fr_1fr_1.4fr] gap-4">
            <Card className="flex flex-col items-center gap-3 p-6">
              <Ring value={b.percent} size={150} stroke={12} label="Charge level">
                <div className="tabular font-display text-3xl font-semibold">{pct(b.percent)}</div>
                <div className="text-xs text-fg-muted">charge</div>
              </Ring>
              <Badge tone={b.state === "discharging" ? "info" : "accent"}>{STATE_LABEL[b.state] ?? b.state}</Badge>
              <p className="text-center text-xs text-fg-muted">
                {b.timeToEmptySecs ? `About ${formatDuration(b.timeToEmptySecs)} remaining (Windows estimate)` : b.timeToFullSecs ? `About ${formatDuration(b.timeToFullSecs)} to full` : b.state === "discharging" ? "Windows hasn't estimated runtime yet" : "On AC power"}
              </p>
            </Card>
            <Card className="flex flex-col items-center gap-3 p-6">
              <Ring value={health} size={150} stroke={12} color={band ? TONE_VAR[band.tone] : undefined} label="Battery health">
                <div className="tabular font-display text-3xl font-semibold">{health == null ? "—" : pct(health)}</div>
                <div className="text-xs text-fg-muted">health</div>
              </Ring>
              {band ? <Badge tone={band.tone}>{band.label}</Badge> : <Badge tone="neutral">Unknown</Badge>}
              <p className="text-center text-xs text-fg-muted">
                {health == null ? "Design capacity isn't available, so health can't be calculated." : `Full-charge capacity ÷ design capacity. Wear: ${pct(100 - health)}.`}
              </p>
            </Card>
            <Card className="px-5 py-3">
              <Row label="Design capacity" value={b.energyDesignWh ? `${num(b.energyDesignWh)} Wh` : "Not available"} kind="reported" />
              <Row label="Full-charge capacity" value={b.energyFullWh ? `${num(b.energyFullWh)} Wh` : "Not available"} kind="reported" />
              <Row label="Current energy" value={b.energyWh ? `${num(b.energyWh)} Wh` : "Not available"} kind="reported" />
              <Row label="Charge / discharge rate" value={b.energyRateW != null ? `${num(Math.abs(b.energyRateW))} W` : "Not reported"} kind="measured" />
              <Row label="Cycle count" value={b.cycleCount ?? "Not reported"} kind="reported" />
              <Row label="Voltage" value={b.voltageV ? `${num(b.voltageV, 2)} V` : "Not reported"} kind="measured" />
              <Row label="Temperature" value={b.temperatureC != null ? `${num(b.temperatureC)} °C` : "Not exposed by this battery"} />
              <Row label="Average drain on battery" value={rate != null ? `${num(rate)} % / hour` : "Needs 20+ min on battery"} kind="estimated" />
              <Row label="Chemistry" value={b.technology ?? "Not reported"} />
              {b.designSource && <p className="pt-2 text-[11px] text-fg-subtle">Design capacity from {b.designSource}.</p>}
            </Card>
          </div>

          <Card>
            <CardHeader
              icon={Gauge}
              title="Charge history"
             
              actions={
                <Select label="Range" value={hours} onChange={(e) => setHours(Number(e.target.value))}>
                  <option value={6}>6 hours</option>
                  <option value={24}>24 hours</option>
                  <option value={168}>7 days</option>
                </Select>
              }
            />
            <div className="px-5 pb-4">
              {pts.length >= 2 ? (
                <TaskChart
                  times={pts.map((p) => new Date(p.ts).getTime())}
                  series={[{ values: pts.map((p) => p.percent), color: "var(--orbit-accent)", label: "Charge" }]}
                  windowMs={hours * 3600_000}
                  now={Date.now()}
                  gapMs={5 * 60_000}
                  max={100}
                  height={140}
                  topLeft="% Charge"
                  topRight="100%"
                  bottomLeft={span}
                  bottomRight="Now"
                  label={`Battery charge over the last ${span}`}
                />
              ) : (
                <EmptyState icon={Gauge} title="Not enough samples yet" body="ORBIT records the battery once a minute. The chart appears after a few minutes." />
              )}
            </div>
          </Card>

          <Card>
            <CardHeader icon={PlugZap} title="Power flow" />
            <div className="px-5 pb-4">
              {pts.some((p) => p.energyRateW != null) ? (
                <TaskChart
                  times={pts.map((p) => new Date(p.ts).getTime())}
                  series={[
                    { values: pts.map((p) => (p.state === "charging" ? p.energyRateW : null)), color: "var(--orbit-accent)", label: "Charging W" },
                    { values: pts.map((p) => (p.state === "discharging" ? p.energyRateW : null)), color: "var(--orbit-high)", label: "Drain W" },
                  ]}
                  windowMs={hours * 3600_000}
                  now={Date.now()}
                  gapMs={5 * 60_000}
                  max={Math.max(10, Math.ceil(Math.max(...pts.map((p) => p.energyRateW ?? 0)) / 10) * 10)}
                  height={110}
                  topLeft="Watts"
                  topRight={`${Math.max(10, Math.ceil(Math.max(...pts.map((p) => p.energyRateW ?? 0)) / 10) * 10)} W`}
                  bottomLeft={span}
                  bottomRight="Now"
                  format={(v) => `${v.toFixed(1)} W`}
                  label="Charging and drain power over time"
                />
              ) : (
                <EmptyState icon={PlugZap} title="No power readings yet" body="The battery driver reports watts while charging or on battery." />
              )}
              {b.cycleCount && health != null && (
                <p className="mt-3 text-xs text-fg-muted">
                  Wear so far: {pct(100 - health)} over {b.cycleCount} charge cycles (about {num((100 - health) / (b.cycleCount / 100), 2)}% per 100 cycles).
                  {health > 80 ? ` At this rate it reaches 80% after roughly ${Math.round(((health - 80) / ((100 - health) / b.cycleCount)))} more cycles.` : " It is below 80% of its design capacity, the usual replacement point."}
                </p>
              )}
            </div>
          </Card>

          <PowerOptimization />

          <div className="grid grid-cols-2 gap-4">
            <Card>
              <CardHeader icon={Lightbulb} title="Recommendations"  subtitle="Each tip shows the observation it is based on." />
              <div className="space-y-3 px-5 pb-5">
                {tips.length === 0 ? (
                  <p className="text-[13px] text-fg-muted">Nothing to suggest right now.</p>
                ) : (
                  tips.map((t) => (
                    <div key={t.id} className="rounded-lg border border-line bg-panel-2/50 p-3.5">
                      <div className="text-[13px] font-medium">{t.title}</div>
                      <p className="mt-1 text-xs text-fg-muted">{t.body}</p>
                      <p className="mt-2 text-[11px] text-fg-subtle">Based on: {t.basis}</p>
                    </div>
                  ))
                )}
              </div>
            </Card>
            <Card>
              <CardHeader icon={BatteryWarning} title="Most active processes" />
              <div className="px-5 pb-5">
                {top.error ? (
                  <ErrorState error={top.error} compact />
                ) : (
                  (top.data ?? []).map((p) => (
                    <div key={p.pid} className="flex items-center gap-3 border-b border-line/60 py-2 text-[13px] last:border-0">
                      <AppIcon path={p.exePath} size={16} />
                      <span className="min-w-0 flex-1 truncate">{p.name}</span>
                      <span className="tabular text-xs text-fg-subtle">PID {p.pid}</span>
                      <span className="tabular w-16 text-right font-medium">{p.cpuPercent == null ? "…" : pct(p.cpuPercent, 1)}</span>
                    </div>
                  ))
                )}
              </div>
            </Card>
          </div>
          {status.data.batteries.length > 1 && <Callout title="Multiple batteries">This PC reports {status.data.batteries.length} batteries. The first is shown.</Callout>}
        </div>
      )}
    </Page>
  );
}

export type { BatteryReading };
