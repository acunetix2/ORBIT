import { BatteryCharging, BatteryLow, Cpu, Ear, HardDrive, ShieldAlert, Workflow, Zap } from "lucide-react";
import { useState } from "react";
import { api } from "@/shared/api";
import { relativeTime } from "@/shared/format";
import { useAsync, useEvent } from "@/shared/hooks";
import { toOrbitError } from "@/shared/ipc";
import { ConfirmDialog, useToast } from "@/shared/overlays";
import { Page } from "@/shared/Page";
import type { ActivityEvent, AutomationRule, RuleDef, RuleId } from "@/shared/types";
import { Badge, Card, cx, ErrorState, LoadingBlock, PageHeader, Toggle } from "@/shared/ui";

const ICON: Record<RuleId, typeof Zap> = { battery_saver: BatteryLow, charge_limit: BatteryCharging, high_cpu: Cpu, low_disk: HardDrive, suspicious_conn: ShieldAlert, hearing_limit: Ear };

export default function AutomationPage() {
  const data = useAsync(() => api.automationRules(), []);
  const log = useAsync(() => api.activity({ module: "automation", limit: 30 }), []);
  useEvent<ActivityEvent>("activity://new", (e) => e.module === "automation" && void log.reload());
  const toast = useToast();
  const [confirm, setConfirm] = useState<{ def: RuleDef; next: AutomationRule[] } | null>(null);

  const save = async (next: AutomationRule[]) => {
    try {
      await api.automationSave(next);
      await data.reload();
    } catch (e) {
      toast("error", toOrbitError(e).message);
    }
  };
  const change = (def: RuleDef, patch: Partial<AutomationRule>) => {
    const rules = data.data!.rules.map((r) => (r.id === def.id ? { ...r, ...patch } : r));
    // Rules that change a Windows setting need an explicit yes when turned on.
    if (patch.enabled && def.changesSettings) setConfirm({ def, next: rules });
    else void save(rules);
  };

  return (
    <Page>
      <PageHeader
        icon={Workflow}
        title="Automation"
        description="When-then rules. Off until you turn them on."
      />
      {data.error && !data.data ? (
        <ErrorState error={data.error} onRetry={data.reload} />
      ) : !data.data ? (
        <LoadingBlock rows={6} />
      ) : (
        <div className="grid gap-4 xl:grid-cols-[1.5fr_1fr]">
          <div className="space-y-3">
            {data.data.defs.map((def) => {
              const r = data.data!.rules.find((x) => x.id === def.id)!;
              const Icon = ICON[def.id];
              return (
                <Card key={def.id} className={cx("transition-colors", r.enabled && "border-accent/40")}>
                  <div className="flex items-start gap-4 p-4">
                    <div className={cx("grid size-10 shrink-0 place-items-center rounded-lg border", r.enabled ? "border-accent/40 bg-accent-soft text-accent" : "border-line bg-bg-sunken text-fg-subtle")}>
                      <Icon className="size-5" aria-hidden />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <h3 className="text-[14px] font-semibold">{def.title}</h3>
                        {def.changesSettings && <Badge tone="medium">Changes a Windows setting</Badge>}
                      </div>
                      <div className="mt-1.5 flex flex-wrap items-center gap-2 text-[13px]">
                        <span className="rounded bg-info-soft px-1.5 py-0.5 text-[11px] font-semibold tracking-wide text-info uppercase">When</span>
                        <span className="text-fg-muted">{def.when}</span>
                        {def.unit && (
                          <span className="inline-flex items-center gap-1">
                            <input
                              type="number"
                              min={def.min}
                              max={def.max}
                              key={r.value}
                              defaultValue={r.value}
                              aria-label={`${def.title} threshold`}
                              onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
                              onBlur={(e) => {
                                const v = Math.round(Number(e.target.value));
                                if (Number.isFinite(v) && v >= def.min && v <= def.max && v !== r.value) change(def, { value: v });
                                else e.target.value = String(r.value);
                              }}
                              className="h-7 w-16 rounded-md border border-line-strong bg-bg-sunken px-2 text-right text-[13px] tabular"
                            />
                            <span className="text-fg-muted">{def.unit}</span>
                          </span>
                        )}
                      </div>
                      <div className="mt-1.5 flex flex-wrap items-start gap-2 text-[13px]">
                        <span className="rounded bg-accent-soft px-1.5 py-0.5 text-[11px] font-semibold tracking-wide text-accent uppercase">Then</span>
                        <span className="min-w-0 flex-1 text-fg-muted">{def.then}</span>
                      </div>
                    </div>
                    <Toggle hideLabel label={`${def.title} rule`} checked={r.enabled} onChange={(v) => change(def, { enabled: v })} />
                  </div>
                </Card>
              );
            })}
          </div>
          <Card className="self-start">
            <div className="px-5 pt-4 pb-2 text-[15px] font-semibold">Recent rule activity</div>
            <ul className="divide-y divide-line/60 px-2 pb-2">
              {log.data?.length === 0 && <li className="px-3 py-6 text-center text-[13px] text-fg-muted">No activity yet.</li>}
              {log.data?.map((e) => (
                <li key={e.id} className="flex items-start gap-3 px-3 py-2.5">
                  <span aria-hidden className={cx("mt-1.5 size-2 shrink-0 rounded-full", e.severity === "warning" ? "bg-high" : e.kind.startsWith("rule_o") ? "bg-fg-subtle" : "bg-accent")} />
                  <div className="min-w-0 flex-1">
                    <div className="text-[13px]">{e.title}</div>
                    {e.detail && <div className="text-xs text-fg-subtle">{e.detail}</div>}
                  </div>
                  <span className="shrink-0 text-xs text-fg-subtle tabular">{relativeTime(e.ts)}</span>
                </li>
              ))}
            </ul>
          </Card>
        </div>
      )}
      <ConfirmDialog
        open={!!confirm}
        onClose={() => setConfirm(null)}
        danger={false}
        title={`Turn on "${confirm?.def.title}"?`}
        confirmLabel="Turn on rule"
        onConfirm={async () => {
          if (confirm) await save(confirm.next);
          setConfirm(null);
        }}
      >
        {confirm?.def.then}
      </ConfirmDialog>
    </Page>
  );
}
