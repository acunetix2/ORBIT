import { Rocket, ShieldCheck, Timer, TrendingDown, TrendingUp } from "lucide-react";
import { useState } from "react";
import { api } from "@/shared/api";
import { formatBytes } from "@/shared/format";
import { useAsync } from "@/shared/hooks";
import { toOrbitError } from "@/shared/ipc";
import { ConfirmDialog, useToast } from "@/shared/overlays";
import { Page } from "@/shared/Page";
import type { BootRecord, StartupItem } from "@/shared/types";
import { Badge, Button, Card, CardHeader, cx, EmptyState, ErrorState, LoadingBlock, PageHeader, Toggle, type Tone } from "@/shared/ui";
import { TasksCard } from "./TasksCard";

const WEIGHT: Record<StartupItem["weight"], { label: string; tone: Tone }> = {
  high: { label: "Heavy", tone: "critical" },
  medium: { label: "Medium", tone: "medium" },
  low: { label: "Light", tone: "accent" },
  none: { label: "Not running", tone: "neutral" },
};

export const bootSecs = (b: Pick<BootRecord, "bootMs" | "logonMs">) => {
  const ms = b.bootMs ?? b.logonMs;
  return ms == null ? null : ms / 1000;
};

const mean = (a: number[]) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : null);

export default function StartupPage() {
  const boots = useAsync(() => api.bootHistory(40), []);
  const items = useAsync(() => api.startupList(), []);
  const toast = useToast();
  const [confirm, setConfirm] = useState<StartupItem | null>(null);

  const secs = (boots.data ?? []).map(bootSecs).filter((x): x is number => x != null);
  const recent = mean(secs.slice(0, 5));
  const before = mean(secs.slice(5, 10));
  const delta = recent != null && before != null ? recent - before : null;
  const exact = boots.data?.[0]?.source === "exact";

  const apply = async (it: StartupItem) => {
    try {
      await api.startupSet(it.id, !it.enabled);
      await items.reload();
      toast("success", `${it.name} ${it.enabled ? "won't start with Windows" : "will start with Windows"}.`);
    } catch (e) {
      toast("error", toOrbitError(e).message);
    }
  };

  const list = items.data?.items ?? [];
  const on = list.filter((i) => i.enabled).length;

  return (
    <Page>
      <PageHeader
        icon={Rocket}
        title="Startup"
        description="How long Windows takes to start, and what starts with it."
        actions={
          !exact && items.data && !items.data.elevated ? (
            <Button variant="secondary" icon={ShieldCheck} onClick={() => void api.relaunch(true)}>
              Exact timings
            </Button>
          ) : undefined
        }
      />

      <div className="grid gap-3 sm:grid-cols-3">
        <Stat icon={Timer} label="Last start" value={secs[0] != null ? `${secs[0].toFixed(1)} s` : "–"} sub={exact ? "exact" : "to sign-in"} />
        <Stat icon={Timer} label="Average (last 5)" value={recent != null ? `${recent.toFixed(1)} s` : "–"} sub={`${secs.length} starts recorded`} />
        <Stat
          icon={delta != null && delta > 0 ? TrendingUp : TrendingDown}
          label="Trend"
          value={delta == null ? "–" : Math.abs(delta) < 1.5 ? "Steady" : `${delta > 0 ? "+" : "−"}${Math.abs(delta).toFixed(1)} s`}
          sub="vs the 5 before"
          tone={delta != null && delta >= 5 ? "critical" : delta != null && delta >= 1.5 ? "medium" : undefined}
        />
      </div>

      <Card className="mt-4">
        <CardHeader icon={Timer} title="Start-up history" />
        <div className="px-4 pb-4">{boots.error && !boots.data ? <ErrorState error={boots.error} onRetry={boots.reload} /> : !boots.data ? <LoadingBlock rows={3} /> : <BootChart boots={boots.data} />}</div>
      </Card>

      <Card className="mt-4">
        <CardHeader icon={Rocket} title="Startup apps" actions={<span className="text-xs text-fg-muted">{list.length ? `${on} of ${list.length} on` : ""}</span>} />
        {items.error && !items.data ? (
          <div className="p-4">
            <ErrorState error={items.error} onRetry={items.reload} />
          </div>
        ) : !items.data ? (
          <div className="p-4">
            <LoadingBlock rows={5} />
          </div>
        ) : !list.length ? (
          <EmptyState icon={Rocket} title="No startup apps" />
        ) : (
          <ul className="divide-y divide-line">
            {list.map((it) => {
              const w = WEIGHT[it.weight];
              return (
                <li key={it.id} className={cx("flex items-center gap-3 px-4 py-3", !it.enabled && "opacity-60")}>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="truncate text-[13.5px] font-medium text-fg">{it.name}</span>
                      {it.enabled && <Badge tone={w.tone}>{w.label}</Badge>}
                      {it.scope === "machine" && <Badge>All users</Badge>}
                      {it.slowReports > 0 && <Badge tone="medium">Slowed startup ×{it.slowReports}</Badge>}
                    </div>
                    <div className="selectable mt-0.5 truncate text-xs text-fg-subtle" title={it.command}>
                      {it.command}
                    </div>
                  </div>
                  <div className="tabular w-24 text-right text-xs text-fg-muted">{it.memBytes != null ? formatBytes(it.memBytes) : ""}</div>
                  <div title={it.canChange ? undefined : "Needs administrator rights"}>
                    <Toggle hideLabel label={`Start ${it.name} with Windows`} checked={it.enabled} disabled={!it.canChange} onChange={() => setConfirm(it)} />
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </Card>

      <TasksCard />

      <ConfirmDialog
        open={!!confirm}
        onClose={() => setConfirm(null)}
        onConfirm={async () => {
          if (confirm) await apply(confirm);
          setConfirm(null);
        }}
        title={confirm?.enabled ? `Stop ${confirm?.name} starting with Windows?` : `Start ${confirm?.name} with Windows?`}
        confirmLabel={confirm?.enabled ? "Turn off" : "Turn on"}
        danger={false}
      >
        Same switch as Task Manager. You can change it back any time.
      </ConfirmDialog>
    </Page>
  );
}

function Stat({ icon: Icon, label, value, sub, tone }: { icon: typeof Timer; label: string; value: string; sub: string; tone?: "critical" | "medium" }) {
  return (
    <Card className="p-4">
      <div className="flex items-center gap-2 text-xs text-fg-muted">
        <Icon className="size-3.5" />
        {label}
      </div>
      <div className={cx("tabular mt-1 font-display text-2xl font-semibold", tone === "critical" ? "text-critical" : tone === "medium" ? "text-medium" : "text-fg")}>{value}</div>
      <div className="text-xs text-fg-subtle">{sub}</div>
    </Card>
  );
}

function BootChart({ boots }: { boots: BootRecord[] }) {
  const [hover, setHover] = useState<number | null>(null);
  const rows = boots.slice(0, 30).reverse();
  const vals = rows.map(bootSecs);
  const max = Math.max(10, ...vals.filter((x): x is number => x != null)) * 1.1;
  const avg = mean(vals.filter((x): x is number => x != null));
  if (!rows.length) return <EmptyState icon={Timer} title="No starts recorded yet" />;
  const h = hover != null ? rows[hover] : null;
  return (
    <div>
      <div className="relative flex h-40 items-end gap-1" onMouseLeave={() => setHover(null)}>
        {avg != null && <div className="pointer-events-none absolute inset-x-0 border-t border-dashed border-fg-subtle/40" style={{ bottom: `${(avg / max) * 100}%` }} />}
        {rows.map((b, i) => {
          const v = vals[i];
          const slow = v != null && avg != null && v > avg * 1.3;
          return (
            <button
              key={b.bootAt}
              onMouseEnter={() => setHover(i)}
              onFocus={() => setHover(i)}
              className="relative flex h-full min-w-0 flex-1 flex-col justify-end"
              aria-label={`${new Date(b.bootAt).toLocaleString()}: ${v == null ? "unknown" : `${v.toFixed(1)} seconds`}`}
            >
              <div
                className={cx("w-full rounded-t-[3px] transition-colors", slow ? "bg-medium" : "bg-accent", hover === i ? "opacity-100" : "opacity-70")}
                style={{ height: `${v == null ? 2 : Math.max(3, (v / max) * 100)}%` }}
              />
              {b.changes.length > 0 && <span className="absolute -top-0 left-1/2 size-1.5 -translate-x-1/2 rounded-full bg-info" />}
            </button>
          );
        })}
      </div>
      <div className="mt-3 min-h-[44px] rounded-lg bg-bg-sunken px-3 py-2 text-xs text-fg-muted">
        {h ? (
          <>
            <span className="text-fg">{new Date(h.bootAt).toLocaleString(undefined, { weekday: "short", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })}</span>
            {" · "}
            <span className="tabular text-fg">{bootSecs(h)?.toFixed(1) ?? "–"} s</span>
            {h.bootMs != null && h.mainMs != null && <span> · core {(h.mainMs / 1000).toFixed(1)} s, after sign-in {((h.postMs ?? 0) / 1000).toFixed(1)} s</span>}
            {h.changes.length > 0 && <div className="mt-1 truncate">Before this start: {h.changes.map((c) => `${c.kind} ${c.name}`).join(", ")}</div>}
          </>
        ) : (
          <span className="flex items-center gap-3">
            <span className="flex items-center gap-1.5"><span className="size-2 rounded-sm bg-accent" />Normal</span>
            <span className="flex items-center gap-1.5"><span className="size-2 rounded-sm bg-medium" />Slower than usual</span>
            <span className="flex items-center gap-1.5"><span className="size-1.5 rounded-full bg-info" />Changes before it</span>
          </span>
        )}
      </div>
    </div>
  );
}
