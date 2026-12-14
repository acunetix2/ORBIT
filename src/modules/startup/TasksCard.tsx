// Scheduled tasks outside \Microsoft\: programs that run on a schedule or at sign-in without a
// Run key. Tasks that look unusual (script hosts, encoded commands, temp folders) come first.
import { AlertTriangle, CalendarClock, ChevronDown } from "lucide-react";
import { useState } from "react";
import { api } from "@/shared/api";
import { formatDateTime } from "@/shared/format";
import { useAsync } from "@/shared/hooks";
import { toOrbitError } from "@/shared/ipc";
import { ConfirmDialog, useToast } from "@/shared/overlays";
import type { ScheduledTask } from "@/shared/types";
import { Badge, Card, CardHeader, cx, EmptyState, ErrorState, KeyValue, LoadingBlock, Toggle } from "@/shared/ui";

export function TasksCard() {
  const toast = useToast();
  const tasks = useAsync(() => api.tasksList(), []);
  const [confirm, setConfirm] = useState<ScheduledTask | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const list = tasks.data ?? [];
  const flagged = list.filter((t) => t.concerns.length).length;

  const apply = async (t: ScheduledTask) => {
    try {
      await api.taskSet(t.id, !t.enabled);
      await tasks.reload();
      toast("success", `${t.name} ${t.enabled ? "turned off" : "turned on"}.`);
    } catch (e) {
      const err = toOrbitError(e);
      if (err.kind !== "cancelled") toast("error", err.message);
    }
  };

  return (
    <Card className="mt-4">
      <CardHeader
        icon={CalendarClock}
        title="Scheduled tasks"
        subtitle="Programs that run on a schedule or at sign-in. Windows' own tasks are hidden."
        actions={list.length ? <span className="text-xs text-fg-muted">{flagged ? `${flagged} worth a look · ` : ""}{list.length} tasks</span> : undefined}
      />
      {tasks.error && !tasks.data ? (
        <div className="p-4">
          <ErrorState error={tasks.error} onRetry={tasks.reload} />
        </div>
      ) : !tasks.data ? (
        <div className="p-4">
          <LoadingBlock rows={4} />
        </div>
      ) : !list.length ? (
        <EmptyState icon={CalendarClock} title="No scheduled tasks besides Windows' own" />
      ) : (
        <ul className="divide-y divide-line">
          {list.map((t) => (
            <li key={t.id} className={cx(!t.enabled && "opacity-60")}>
              <div className="flex items-center gap-3 px-4 py-3">
                <button className="min-w-0 flex-1 text-left" onClick={() => setOpen(open === t.id ? null : t.id)} aria-expanded={open === t.id}>
                  <div className="flex flex-wrap items-center gap-2">
                    <ChevronDown className={cx("size-3.5 shrink-0 text-fg-subtle transition-transform", open === t.id && "rotate-180")} aria-hidden />
                    <span className="truncate text-[13.5px] font-medium text-fg">{t.name}</span>
                    {t.atLogon && <Badge tone="info">At sign-in</Badge>}
                    {t.elevated && <Badge>Highest privileges</Badge>}
                    {t.concerns.map((c) => (
                      <Badge key={c} tone="medium" icon={AlertTriangle}>
                        {c}
                      </Badge>
                    ))}
                  </div>
                  <div className="selectable mt-0.5 truncate pl-5 text-xs text-fg-subtle" title={t.command}>
                    {t.command}
                  </div>
                </button>
                <Toggle hideLabel label={`Run task ${t.name}`} checked={t.enabled} onChange={() => setConfirm(t)} />
              </div>
              {open === t.id && (
                <div className="px-9 pb-3">
                  <KeyValue
                    items={[
                      ["Folder", t.path],
                      ["Runs as", t.runAs ?? "—"],
                      ["Author", t.author ?? "—"],
                      ["Triggers", t.triggers.join(", ") || "None"],
                      ["Last run", t.lastRun ? `${formatDateTime(t.lastRun)}${t.lastResult ? ` (result 0x${(t.lastResult >>> 0).toString(16)})` : ""}` : "Never"],
                      ["Next run", t.nextRun ? formatDateTime(t.nextRun) : "—"],
                    ]}
                  />
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      <ConfirmDialog
        open={!!confirm}
        onClose={() => setConfirm(null)}
        onConfirm={async () => {
          if (confirm) await apply(confirm);
          setConfirm(null);
        }}
        title={confirm?.enabled ? `Turn off ${confirm?.name}?` : `Turn on ${confirm?.name}?`}
        confirmLabel={confirm?.enabled ? "Turn off" : "Turn on"}
        danger={false}
      >
        Same as Task Scheduler's Disable and Enable. The task stays, so you can turn it back on. Tasks set up for another account need administrator approval.
      </ConfirmDialog>
    </Card>
  );
}
