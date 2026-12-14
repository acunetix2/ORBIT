// Performance: Task Manager's detail view. One graph per device (CPU, memory, each disk, each
// network adapter) from the same 1 s samples the rest of ORBIT uses; last 60 seconds, in memory only.
import { Cpu, Gauge, HardDrive, MemoryStick, Network } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { formatBitsPerSec, formatBytes } from "@/shared/format";
import { Page } from "@/shared/Page";
import { usePerf } from "@/shared/samples";
import { niceMax, TaskChart } from "@/shared/TaskChart";
import { Card, cx, KeyValue, LoadingBlock, PageHeader, Provenance } from "@/shared/ui";
import { buildItems, lastValue, type ItemKind, type PerfItem } from "./items";

const ICON: Record<ItemKind, typeof Cpu> = { cpu: Cpu, memory: MemoryStick, disk: HardDrive, network: Network };
const COLOR: Record<ItemKind, string> = { cpu: "var(--color-info)", memory: "var(--color-violet)", disk: "var(--color-accent)", network: "var(--color-high)" };

const pct = (v: number | null) => (v == null ? "—" : `${Math.round(v)}%`);
const bps = (v: number | null) => (v == null ? "—" : `${formatBytes(v)}/s`);

function headline(it: PerfItem): string {
  if (it.kind === "network") return `↓ ${formatBitsPerSec(lastValue(it.primary))}  ↑ ${formatBitsPerSec(lastValue(it.secondary))}`;
  return pct(lastValue(it.primary));
}

export default function PerformancePage() {
  const samples = usePerf();
  const items = useMemo(() => buildItems(samples), [samples]);
  const [sel, setSel] = useState("cpu");
  useEffect(() => {
    if (items.length && !items.some((i) => i.key === sel)) setSel("cpu");
  }, [items, sel]);
  const item = items.find((i) => i.key === sel) ?? items[0];
  const times = samples.map((s) => s.t);
  const last = samples[samples.length - 1];

  return (
    <Page>
      <PageHeader icon={Gauge} title="Performance" description="Every disk and network adapter, second by second." meta={<><Provenance kind="measured" /> Windows performance counters · last 60 seconds</>} />
      {!samples.length || !item ? (
        <LoadingBlock label="Collecting samples" rows={6} />
      ) : (
        <div className="grid gap-4 lg:grid-cols-[260px_minmax(0,1fr)]">
          <Card className="h-fit p-1.5">
            <ul role="listbox" aria-label="Devices">
              {items.map((it) => {
                const Icon = ICON[it.kind];
                const max = it.kind === "network" ? niceMax(Math.max(1, ...it.primary.map((v) => v ?? 0), ...(it.secondary ?? []).map((v) => v ?? 0)), 1024) : 100;
                return (
                  <li key={it.key}>
                    <button
                      role="option"
                      aria-selected={it.key === item.key}
                      onClick={() => setSel(it.key)}
                      className={cx("flex w-full items-center gap-3 rounded-lg px-2.5 py-2 text-left transition-colors", it.key === item.key ? "bg-accent-soft" : "hover:bg-bg-sunken")}
                    >
                      <Spark values={it.primary.slice(-30)} max={max} color={COLOR[it.kind]} />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5 text-[13px] font-medium text-fg">
                          <Icon className="size-3.5 shrink-0 text-fg-muted" aria-hidden />
                          <span className="truncate">{it.title}</span>
                        </div>
                        <div className="tabular truncate text-[11.5px] text-fg-muted">{headline(it)}</div>
                      </div>
                    </button>
                  </li>
                );
              })}
            </ul>
          </Card>
          <Detail item={item} times={times} now={last?.t} memUsed={last?.memUsed ?? null} memTotal={last?.memTotal ?? null} />
        </div>
      )}
    </Page>
  );
}

function Detail({ item: it, times, now, memUsed, memTotal }: { item: PerfItem; times: number[]; now?: number; memUsed: number | null; memTotal: number | null }) {
  const color = COLOR[it.kind];
  if (it.kind === "network") {
    const peak = Math.max(1, ...it.primary.map((v) => v ?? 0), ...(it.secondary ?? []).map((v) => v ?? 0));
    const max = niceMax(peak, 1024);
    return (
      <Card className="p-5">
        <Title item={it} />
        <TaskChart
          label={`${it.title} receive and send over the last 60 seconds`}
          times={times}
          now={now}
          max={max}
          height={240}
          topLeft="Throughput · receive (solid) · send (dashed)"
          topRight={formatBitsPerSec(max)}
          format={(v) => formatBitsPerSec(v)}
          series={[
            { values: it.primary, color, label: "Receive" },
            { values: it.secondary ?? [], color, dashed: true, label: "Send" },
          ]}
        />
        <div className="mt-4">
          <KeyValue items={[["Receive", formatBitsPerSec(lastValue(it.primary))], ["Send", formatBitsPerSec(lastValue(it.secondary))], ["Adapter", it.subtitle]]} />
        </div>
      </Card>
    );
  }
  if (it.kind === "disk") {
    const peak = Math.max(1, ...(it.secondary ?? []).map((v) => v ?? 0), ...(it.tertiary ?? []).map((v) => v ?? 0));
    const max = niceMax(peak, 1024 * 1024);
    return (
      <Card className="p-5">
        <Title item={it} />
        <TaskChart label={`${it.title} active time over the last 60 seconds`} times={times} now={now} max={100} height={170} topLeft="Active time" topRight="100%" series={[{ values: it.primary, color, label: "Active time" }]} format={(v) => `${v.toFixed(0)}%`} />
        <div className="mt-4">
          <TaskChart
            label={`${it.title} read and write speed over the last 60 seconds`}
            times={times}
            now={now}
            max={max}
            height={120}
            topLeft="Transfer rate · read (solid) · write (dashed)"
            topRight={`${formatBytes(max)}/s`}
            format={(v) => `${formatBytes(v)}/s`}
            series={[
              { values: it.tertiary ?? [], color: "var(--color-info)", label: "Read" },
              { values: it.secondary ?? [], color: "var(--color-info)", dashed: true, label: "Write" },
            ]}
          />
        </div>
        <div className="mt-4">
          <KeyValue items={[["Active time", pct(lastValue(it.primary))], ["Read", bps(lastValue(it.tertiary))], ["Write", bps(lastValue(it.secondary))], ["Model", it.subtitle]]} />
        </div>
      </Card>
    );
  }
  return (
    <Card className="p-5">
      <Title item={it} />
      <TaskChart label={`${it.title} use over the last 60 seconds`} times={times} now={now} max={100} height={260} topLeft={it.kind === "cpu" ? "% Utilization" : "Memory in use"} topRight="100%" series={[{ values: it.primary, color, label: it.title }]} format={(v) => `${v.toFixed(0)}%`} />
      <div className="mt-4">
        <KeyValue
          items={
            it.kind === "memory"
              ? [["In use", memUsed != null ? formatBytes(memUsed) : "—"], ["Total", memTotal != null ? formatBytes(memTotal) : "—"], ["Use", pct(lastValue(it.primary))]]
              : [["Utilization", pct(lastValue(it.primary))]]
          }
        />
      </div>
    </Card>
  );
}

function Title({ item }: { item: PerfItem }) {
  return (
    <div className="mb-3 flex items-baseline justify-between gap-3">
      <h2 className="font-display text-lg font-semibold text-fg">{item.title}</h2>
      <span className="truncate text-xs text-fg-muted">{item.subtitle}</span>
    </div>
  );
}

function Spark({ values, max, color }: { values: (number | null)[]; max: number; color: string }) {
  const W = 56;
  const H = 28;
  const n = Math.max(values.length - 1, 1);
  const pts = values.map((v, i) => `${(i / n) * W},${H - (Math.min(v ?? 0, max) / max) * (H - 2) - 1}`).join(" ");
  return (
    <svg width={W} height={H} className="shrink-0 rounded border border-line bg-bg-sunken" aria-hidden>
      <polyline points={pts} fill="none" stroke={color} strokeWidth={1.4} />
    </svg>
  );
}
