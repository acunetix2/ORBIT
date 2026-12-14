// App usage: battery (energy) per app as rings, and data downloaded/uploaded per app with totals.
import { ArrowDown, ArrowUp, BatteryMedium, Monitor, PieChart, Wifi } from "lucide-react";
import { useMemo, useState } from "react";
import { api } from "@/shared/api";
import { AppIcon } from "@/shared/AppIcon";
import { Ring } from "@/shared/charts";
import { formatBytes } from "@/shared/format";
import { useAsync } from "@/shared/hooks";
import { PALETTE } from "@/shared/InteractiveCharts";
import { Page } from "@/shared/Page";
import type { AppData, AppEnergy } from "@/shared/types";
import { Card, CardHeader, EmptyState, ErrorState, LoadingBlock, PageHeader, Stat, Tabs, TextInput, cx } from "@/shared/ui";

const PERIODS = [
  { id: "1", label: "Today" },
  { id: "7", label: "7 days" },
  { id: "30", label: "30 days" },
] as const;
type Period = (typeof PERIODS)[number]["id"];

const pct = (v: number) => (v >= 0.1 ? `${(v * 100).toFixed(0)}%` : v > 0 ? `${(v * 100).toFixed(1)}%` : "0%");
const wh = (v: number) => (v >= 1000 ? `${(v / 1000).toFixed(2)} kWh` : `${v.toFixed(v < 10 ? 1 : 0)} Wh`);

export default function UsagePage() {
  const [tab, setTab] = useState<"battery" | "data">("battery");
  const [period, setPeriod] = useState<Period>("1");
  return (
    <Page>
      <PageHeader
        icon={PieChart}
        title="App usage"
        description="Battery and data per app."
        actions={
          <>
            <Tabs
              value={tab}
              onChange={setTab}
              tabs={[
                { id: "battery", label: "Battery" },
                { id: "data", label: "Data" },
              ]}
            />
            <Tabs value={period} onChange={setPeriod} tabs={[...PERIODS]} />
          </>
        }
      />
      {tab === "battery" ? <Battery days={Number(period)} /> : <Data days={Number(period)} />}
    </Page>
  );
}

// ------------------------------------------------------------------ battery

function Battery({ days }: { days: number }) {
  const [onBattery, setOnBattery] = useState(false);
  const data = useAsync(() => api.usageEnergy(days, onBattery), [days, onBattery], 60_000);
  const d = data.data;
  return (
    <div className="flex flex-col gap-4">
      <Card className="flex flex-wrap items-center gap-6 p-4">
        <Stat label="Energy used" icon={BatteryMedium} value={d ? wh(d.totalWh) : "–"} sub={onBattery ? "while on battery" : "on battery and plugged in"} />
        <Stat label="Apps" value={d ? String(d.apps.filter((a) => a.key !== "~system").length) : "–"} />
        <div className="ml-auto">
          <Tabs
            value={onBattery ? "batt" : "all"}
            onChange={(v) => setOnBattery(v === "batt")}
            tabs={[
              { id: "all", label: "All power" },
              { id: "batt", label: "On battery" },
            ]}
          />
        </div>
      </Card>
      {data.error && !d ? (
        <ErrorState error={data.error} onRetry={data.reload} />
      ) : !d ? (
        <LoadingBlock rows={3} />
      ) : !d.apps.length ? (
        <EmptyState icon={BatteryMedium} title={onBattery ? "No time on battery yet" : "Collecting"} body="ORBIT measures every minute while it runs. Check back in a few minutes." />
      ) : (
        <>
          <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 2xl:grid-cols-6">
            {d.apps.slice(0, 24).map((a, i) => (
              <EnergyCard key={a.key} a={a} color={a.key === "~system" ? "#64766e" : PALETTE[i % PALETTE.length]} />
            ))}
          </ul>
          <p className="text-xs text-fg-subtle">Estimated: the PC's power (measured by the battery while discharging, otherwise modelled) shared out by each app's CPU time. Screen, Wi-Fi and idle draw are under System &amp; screen. GPU-heavy apps (games, video) use more than shown.</p>
        </>
      )}
    </div>
  );
}

function EnergyCard({ a, color }: { a: AppEnergy; color: string }) {
  const sys = a.key === "~system";
  return (
    <li className="flex flex-col items-center gap-2 rounded-xl border border-line bg-panel p-3 text-center">
      <Ring value={a.share * 100} size={92} stroke={9} color={color} label={`${a.name}: ${pct(a.share)}`}>
        <div className="grid place-items-center gap-0.5">
          {sys ? <Monitor className="size-5 text-fg-muted" aria-hidden /> : <AppIcon path={a.path} size={22} />}
          <span className="tabular text-[13px] font-semibold text-fg">{pct(a.share)}</span>
        </div>
      </Ring>
      <div className="w-full min-w-0">
        <div className="truncate text-[13px] font-medium text-fg" title={a.path ?? a.name}>
          {a.name}
        </div>
        <div className="tabular text-[11px] text-fg-subtle">{wh(a.wh)}</div>
      </div>
    </li>
  );
}

// ------------------------------------------------------------------ data

function Data({ days }: { days: number }) {
  const data = useAsync(() => api.usageData(days), [days], 60_000);
  const [q, setQ] = useState("");
  const d = data.data;
  const apps = useMemo(() => (d?.apps ?? []).filter((a) => !q.trim() || a.name.toLowerCase().includes(q.trim().toLowerCase())), [d, q]);
  const max = Math.max(1, ...(d?.apps ?? []).map((a) => a.rx + a.tx));
  const total = d ? d.rx + d.tx : 0;
  return (
    <div className="flex flex-col gap-4">
      <Card className="grid grid-cols-2 gap-4 p-4 md:grid-cols-4">
        <Stat label="Total data" icon={Wifi} tone="accent" value={d ? formatBytes(total) : "–"} sub={d ? `since ${new Date(d.from).toLocaleDateString()}` : undefined} />
        <Stat label="Downloaded" icon={ArrowDown} value={d ? formatBytes(d.rx) : "–"} />
        <Stat label="Uploaded" icon={ArrowUp} value={d ? formatBytes(d.tx) : "–"} />
        <Stat label="Apps" value={d ? String(d.apps.length) : "–"} />
      </Card>
      {d && d.apps.length > 0 && <TopRings apps={d.apps} total={total} />}
      <Card>
        <CardHeader icon={Wifi} title="Per app" actions={<TextInput value={q} onChange={(e) => setQ(e.target.value)} placeholder="Filter" className="w-48" />} />
        {data.error && !d ? (
          <div className="p-4">
            <ErrorState error={data.error} onRetry={data.reload} />
          </div>
        ) : !d ? (
          <div className="p-4">
            <LoadingBlock rows={6} />
          </div>
        ) : !apps.length ? (
          <EmptyState icon={Wifi} title="No data used" />
        ) : (
          <ul className="divide-y divide-line">
            {apps.slice(0, 200).map((a) => (
              <DataRow key={a.key} a={a} max={max} total={total} />
            ))}
          </ul>
        )}
        <p className="px-4 py-3 text-xs text-fg-subtle">From Windows' own data usage records (all networks, including the local network).</p>
      </Card>
    </div>
  );
}

function TopRings({ apps, total }: { apps: AppData[]; total: number }) {
  return (
    <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
      {apps.slice(0, 6).map((a, i) => {
        const share = total ? (a.rx + a.tx) / total : 0;
        return (
          <li key={a.key} className="flex flex-col items-center gap-2 rounded-xl border border-line bg-panel p-3 text-center">
            <Ring value={share * 100} size={84} stroke={8} color={PALETTE[i % PALETTE.length]} label={`${a.name}: ${pct(share)}`}>
              <div className="grid place-items-center gap-0.5">
                <AppIcon path={a.path} size={20} />
                <span className="tabular text-[12px] font-semibold text-fg">{pct(share)}</span>
              </div>
            </Ring>
            <div className="w-full min-w-0">
              <div className="truncate text-[13px] font-medium text-fg">{a.name}</div>
              <div className="tabular text-[11px] text-fg-subtle">{formatBytes(a.rx + a.tx)}</div>
            </div>
          </li>
        );
      })}
    </ul>
  );
}

function DataRow({ a, max, total }: { a: AppData; max: number; total: number }) {
  const sum = a.rx + a.tx;
  return (
    <li className="flex items-center gap-3 px-4 py-2.5">
      <AppIcon path={a.path} size={22} />
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline gap-2">
          <span className="truncate text-[13px] font-medium text-fg" title={a.path ?? a.key}>
            {a.name}
          </span>
          <span className="tabular ml-auto shrink-0 text-[13px] font-semibold text-fg">{formatBytes(sum)}</span>
        </div>
        <div className="mt-1 flex h-1.5 overflow-hidden rounded-full bg-bg-sunken" style={{ width: `${Math.max(2, (sum / max) * 100)}%` }}>
          <div className="h-full bg-info" style={{ width: `${sum ? (a.rx / sum) * 100 : 0}%` }} />
          <div className="h-full bg-accent" style={{ width: `${sum ? (a.tx / sum) * 100 : 0}%` }} />
        </div>
        <div className="tabular mt-1 flex gap-3 text-[11px] text-fg-subtle">
          <span className="flex items-center gap-0.5">
            <ArrowDown className="size-3 text-info" /> {formatBytes(a.rx)}
          </span>
          <span className="flex items-center gap-0.5">
            <ArrowUp className="size-3 text-accent" /> {formatBytes(a.tx)}
          </span>
          <span className={cx("ml-auto")}>{total ? pct(sum / total) : ""}</span>
        </div>
      </div>
    </li>
  );
}
