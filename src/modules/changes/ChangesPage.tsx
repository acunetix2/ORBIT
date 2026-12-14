import { AppWindow, CircuitBoard, Cog, GitCompareArrows, MonitorCog, Power, RefreshCw, Rocket, ShieldCheck, type LucideIcon } from "lucide-react";
import { useMemo, useState } from "react";
import { api } from "@/shared/api";
import { useAsync } from "@/shared/hooks";
import { toOrbitError } from "@/shared/ipc";
import { useToast } from "@/shared/overlays";
import { Page } from "@/shared/Page";
import type { ChangeCategory, ChangeRow } from "@/shared/types";
import { Badge, Button, Card, cx, EmptyState, ErrorState, LoadingBlock, PageHeader, Tabs, type Tone } from "@/shared/ui";

const CAT: Record<ChangeCategory, { label: string; icon: LucideIcon }> = {
  app: { label: "Apps", icon: AppWindow },
  driver: { label: "Drivers", icon: CircuitBoard },
  startup: { label: "Startup", icon: Rocket },
  service: { label: "Services", icon: Cog },
  update: { label: "Updates", icon: ShieldCheck },
  windows: { label: "Windows", icon: MonitorCog },
};
const KIND: Record<ChangeRow["kind"], { label: string; tone: Tone }> = {
  added: { label: "Added", tone: "accent" },
  removed: { label: "Removed", tone: "critical" },
  changed: { label: "Updated", tone: "info" },
};

type Filter = "all" | ChangeCategory;
type Entry = { ts: string; change?: ChangeRow; boot?: { count: number; ms: number[] } };

const localDay = (ts: string) => {
  const d = new Date(ts);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

/** Changes newest first, grouped by local day; each day's Windows starts folded into one line. */
export function groupByDay(changes: ChangeRow[], boots: { bootAt: string; ms: number | null }[]): { day: string; entries: Entry[] }[] {
  const bootDays = new Map<string, Entry>();
  for (const b of boots) {
    const day = localDay(b.bootAt);
    const e = bootDays.get(day) ?? { ts: b.bootAt, boot: { count: 0, ms: [] } };
    e.boot!.count++;
    if (b.ms != null) e.boot!.ms.push(b.ms);
    if (b.bootAt > e.ts) e.ts = b.bootAt;
    bootDays.set(day, e);
  }
  const all: Entry[] = [...changes.map((c) => ({ ts: c.ts, change: c })), ...bootDays.values()].sort((a, b) => b.ts.localeCompare(a.ts));
  const out: { day: string; entries: Entry[] }[] = [];
  for (const e of all) {
    const day = localDay(e.ts);
    if (out.at(-1)?.day !== day) out.push({ day, entries: [] });
    out.at(-1)!.entries.push(e);
  }
  return out;
}

function bootLine(b: { count: number; ms: number[] }) {
  const s = b.ms.map((m) => m / 1000);
  const range = !s.length ? "" : s.length === 1 ? ` · ${s[0].toFixed(1)} s` : ` · ${Math.min(...s).toFixed(1)}–${Math.max(...s).toFixed(1)} s`;
  return `Windows started${b.count > 1 ? ` ${b.count} times` : ""}${range}`;
}

function dayLabel(day: string) {
  const d = new Date(`${day}T12:00:00`);
  const today = new Date();
  const y = new Date(Date.now() - 86400_000);
  if (d.toDateString() === today.toDateString()) return "Today";
  if (d.toDateString() === y.toDateString()) return "Yesterday";
  return d.toLocaleDateString(undefined, { weekday: "long", month: "short", day: "numeric" });
}

export default function ChangesPage() {
  const [filter, setFilter] = useState<Filter>("all");
  const [days, setDays] = useState<"7" | "30" | "90">("30");
  const data = useAsync(() => api.changes(Number(days), filter === "all" ? null : filter), [days, filter]);
  const [scanning, setScanning] = useState(false);
  const toast = useToast();

  const groups = useMemo(() => (data.data ? groupByDay(data.data.changes, filter === "all" ? data.data.boots : []) : []), [data.data, filter]);

  const scan = async () => {
    setScanning(true);
    try {
      const n = await api.changesScan();
      await data.reload();
      toast("info", n ? `${n} change${n === 1 ? "" : "s"} found.` : "No new changes.");
    } catch (e) {
      toast("error", toOrbitError(e).message);
    } finally {
      setScanning(false);
    }
  };

  return (
    <Page>
      <PageHeader
        icon={GitCompareArrows}
        title="What changed"
        description="Installs, updates and new things that run on their own."
        actions={
          <Button variant="secondary" icon={RefreshCw} busy={scanning} onClick={() => void scan()}>
            Check now
          </Button>
        }
      />
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <Tabs<Filter> value={filter} onChange={setFilter} tabs={[{ id: "all", label: "All" }, ...(Object.keys(CAT) as ChangeCategory[]).map((k) => ({ id: k as Filter, label: CAT[k].label }))]} />
        <div className="flex-1" />
        <Tabs value={days} onChange={setDays} tabs={[{ id: "7", label: "7 days" }, { id: "30", label: "30 days" }, { id: "90", label: "90 days" }]} />
      </div>

      {data.error && !data.data ? (
        <ErrorState error={data.error} onRetry={data.reload} />
      ) : !data.data ? (
        <LoadingBlock rows={6} />
      ) : !groups.length ? (
        <Card>
          <EmptyState
            icon={GitCompareArrows}
            title={data.data.tracking ? "Nothing changed" : "First check pending"}
            body={data.data.tracking ? undefined : "Runs a few minutes after ORBIT starts."}
            action={!data.data.tracking ? <Button variant="primary" busy={scanning} onClick={() => void scan()}>Check now</Button> : undefined}
          />
        </Card>
      ) : (
        <div className="space-y-5">
          {groups.map((g) => (
            <section key={g.day}>
              <h2 className="mb-2 text-xs font-semibold tracking-wide text-fg-subtle uppercase">{dayLabel(g.day)}</h2>
              <Card>
                <ul className="divide-y divide-line">
                  {g.entries.map((e, i) => {
                    const time = new Date(e.ts).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
                    if (e.boot)
                      return (
                        <li key={`b${i}`} className="flex items-center gap-3 bg-bg-sunken/50 px-4 py-2">
                          <Power className="size-4 text-fg-subtle" />
                          <span className="flex-1 text-[13px] text-fg-muted">{bootLine(e.boot)}</span>
                          {e.boot.count === 1 && <span className="tabular text-xs text-fg-subtle">{time}</span>}
                        </li>
                      );
                    const c = e.change!;
                    const Icon = CAT[c.category].icon;
                    const k = KIND[c.kind];
                    return (
                      <li key={c.id} className="flex items-center gap-3 px-4 py-2.5">
                        <div className={cx("grid size-8 shrink-0 place-items-center rounded-lg border border-line bg-bg-sunken text-fg-muted")}>
                          <Icon className="size-4" />
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="truncate text-[13.5px] text-fg">{c.name}</div>
                          {c.detail && <div className="truncate text-xs text-fg-subtle">{c.detail}</div>}
                        </div>
                        <Badge tone={k.tone}>{k.label}</Badge>
                        <span className="tabular w-12 text-right text-xs text-fg-subtle">{time}</span>
                      </li>
                    );
                  })}
                </ul>
              </Card>
            </section>
          ))}
        </div>
      )}
    </Page>
  );
}
