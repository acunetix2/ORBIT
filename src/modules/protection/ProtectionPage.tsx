// Protection: Windows' own security status at a glance, and restore points as a safety net
// before ORBIT (or anything else) changes the system. ORBIT reads these settings; changing one
// opens the matching Windows Security or Settings page.
import { AlertTriangle, CheckCircle2, CircleHelp, ExternalLink, History, LifeBuoy, Plus, RefreshCw, Shield, ShieldCheck, XCircle } from "lucide-react";
import { useEffect, useState } from "react";
import { api } from "@/shared/api";
import { formatDateTime } from "@/shared/format";
import { useAsync } from "@/shared/hooks";
import { toOrbitError } from "@/shared/ipc";
import { useToast } from "@/shared/overlays";
import { Page } from "@/shared/Page";
import type { CheckState, ProtectionCheck } from "@/shared/types";
import { Badge, Button, Callout, Card, CardHeader, cx, EmptyState, ErrorState, LoadingBlock, PageHeader, Toggle } from "@/shared/ui";

const STATE: Record<CheckState, { icon: typeof CheckCircle2; className: string; label: string }> = {
  ok: { icon: CheckCircle2, className: "text-accent", label: "Good" },
  warn: { icon: AlertTriangle, className: "text-medium", label: "Check" },
  bad: { icon: XCircle, className: "text-critical", label: "Action needed" },
  unknown: { icon: CircleHelp, className: "text-fg-subtle", label: "Not reported" },
};

export default function ProtectionPage() {
  const toast = useToast();
  const st = useAsync(() => api.protectionStatus(), [], 60_000);
  const rp = useAsync(() => api.restorePoints(), []);
  const settings = useAsync(() => api.settings(), []);
  const [before, setBefore] = useState(false);
  const [creating, setCreating] = useState(false);

  useEffect(() => {
    if (settings.data) setBefore(settings.data["protection.restoreBeforeChanges"] === true);
  }, [settings.data]);

  const s = st.data;
  const issues = s?.checks.filter((c) => c.state === "bad" || c.state === "warn") ?? [];

  const create = async () => {
    setCreating(true);
    try {
      const r = await api.restorePointCreate();
      toast(r.created ? "success" : "info", r.message);
      await rp.reload();
    } catch (e) {
      const err = toOrbitError(e);
      if (err.kind !== "cancelled") toast("error", err.message);
    } finally {
      setCreating(false);
    }
  };

  const setBeforeChanges = async (on: boolean) => {
    setBefore(on);
    try {
      await api.setSetting("protection.restoreBeforeChanges", on);
    } catch (e) {
      setBefore(!on);
      toast("error", toOrbitError(e).message);
    }
  };

  return (
    <Page>
      <PageHeader
        icon={Shield}
        title="Protection"
        description="Windows' security status, and restore points before changes."
        actions={
          <>
            <Button variant="ghost" icon={RefreshCw} onClick={() => void st.reload()} disabled={st.loading}>
              Refresh
            </Button>
            <Button variant="secondary" icon={ExternalLink} onClick={() => void api.openSystemTool("windows-security")}>
              Windows Security
            </Button>
          </>
        }
      />

      {st.error && !s ? (
        <ErrorState error={st.error} onRetry={st.reload} />
      ) : !s ? (
        <LoadingBlock label="Reading security status" rows={6} />
      ) : (
        <>
          <Card className="flex flex-wrap items-center gap-5 p-5">
            <Score ok={s.score.ok} total={s.score.total} />
            <div className="min-w-0 flex-1">
              <div className="font-display text-lg font-semibold text-fg">{issues.length === 0 ? "All checks look good" : `${issues.length} ${issues.length === 1 ? "thing needs" : "things need"} a look`}</div>
              <div className="mt-0.5 text-xs text-fg-muted">
                {s.score.ok} of {s.score.total} checks good · read from Windows {formatDateTime(s.observedAt)}
              </div>
              {issues.length > 0 && (
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {issues.map((c) => (
                    <Badge key={c.id} tone={c.state === "bad" ? "critical" : "medium"}>
                      {c.title}
                    </Badge>
                  ))}
                </div>
              )}
            </div>
          </Card>

          <div className="mt-4 grid gap-3 md:grid-cols-2 xl:grid-cols-3">
            {s.checks.map((c) => (
              <CheckCard key={c.id} check={c} />
            ))}
          </div>

          {(s.drives.length > 1 || s.firewall.length > 0) && (
            <div className="mt-4 grid gap-4 md:grid-cols-2">
              {s.firewall.length > 0 && (
                <Card>
                  <CardHeader icon={ShieldCheck} title="Firewall by network type" />
                  <ul className="divide-y divide-line">
                    {s.firewall.map((f) => (
                      <li key={f.name} className="flex items-center justify-between px-5 py-2.5 text-[13px]">
                        <span className="text-fg">{f.name}</span>
                        <Badge tone={f.on ? "accent" : "critical"}>{f.on ? "On" : "Off"}</Badge>
                      </li>
                    ))}
                  </ul>
                </Card>
              )}
              {s.drives.length > 0 && (
                <Card>
                  <CardHeader icon={ShieldCheck} title="BitLocker by drive" subtitle="As Explorer reports it." />
                  <ul className="divide-y divide-line">
                    {s.drives.map((d) => (
                      <li key={d.drive} className="flex items-center justify-between px-5 py-2.5 text-[13px]">
                        <span className="text-fg">{d.drive}</span>
                        <Badge tone={d.protected ? "accent" : d.protected === false ? "medium" : "neutral"}>{d.state}</Badge>
                      </li>
                    ))}
                  </ul>
                </Card>
              )}
            </div>
          )}
        </>
      )}

      <Card className="mt-4">
        <CardHeader
          icon={LifeBuoy}
          title="Restore points"
          subtitle="Roll Windows back to an earlier state if a change goes wrong. Your files stay as they are."
          actions={
            <>
              <Button variant="ghost" icon={History} onClick={() => void api.openSystemTool("system-restore")}>
                System Restore
              </Button>
              <Button variant="secondary" icon={Plus} onClick={() => void create()} disabled={creating}>
                {creating ? "Creating…" : "Create now"}
              </Button>
            </>
          }
        />
        <div className="border-t border-line px-5 py-3">
          <Toggle
            checked={before}
            onChange={(v) => void setBeforeChanges(v)}
            label="Restore point before changes"
            description="Before Cleanup, uninstalling, app and driver updates, and quick fixes. Asks for administrator approval each time."
          />
        </div>
        <div className="border-t border-line">
          {rp.error && !rp.data ? (
            <div className="p-4">
              <ErrorState error={rp.error} onRetry={rp.reload} compact />
            </div>
          ) : !rp.data ? (
            <div className="p-4">
              <LoadingBlock rows={2} />
            </div>
          ) : !rp.data.visible ? (
            <div className="p-4">
              <Callout title="List needs administrator rights">
                Windows shows existing restore points only to administrators. Creating one still works: Windows asks for approval.{" "}
                <button className="text-accent hover:underline" onClick={() => void api.relaunch(true)}>
                  Restart ORBIT as administrator
                </button>
              </Callout>
            </div>
          ) : !rp.data.points.length ? (
            <EmptyState icon={LifeBuoy} title="No restore points" body="System Protection may be off for the system drive." action={<Button variant="secondary" onClick={() => void api.openSystemTool("system-protection")}>System Protection</Button>} />
          ) : (
            <ul className="divide-y divide-line">
              {rp.data.points.map((p) => (
                <li key={p.id} className="flex items-center justify-between gap-3 px-5 py-2.5 text-[13px]">
                  <span className="min-w-0 truncate text-fg">{p.description || "Restore point"}</span>
                  <span className="shrink-0 text-xs text-fg-muted">{formatDateTime(p.createdAt)}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </Card>
    </Page>
  );
}

function CheckCard({ check: c }: { check: ProtectionCheck }) {
  const s = STATE[c.state];
  const Icon = s.icon;
  return (
    <Card className="flex flex-col p-4">
      <div className="flex items-start gap-3">
        <Icon className={cx("mt-0.5 size-5 shrink-0", s.className)} aria-label={s.label} />
        <div className="min-w-0 flex-1">
          <div className="text-xs text-fg-muted">{c.title}</div>
          <div className="mt-0.5 truncate text-[14px] font-medium text-fg" title={c.value}>
            {c.value}
          </div>
          {c.detail && <p className="mt-1 text-xs text-fg-subtle">{c.detail}</p>}
        </div>
      </div>
      {c.fix && c.state !== "ok" && c.state !== "unknown" && (
        <div className="mt-3 flex justify-end">
          <Button variant="ghost" icon={ExternalLink} onClick={() => void api.openSystemTool(c.fix!)}>
            Open
          </Button>
        </div>
      )}
    </Card>
  );
}

function Score({ ok, total }: { ok: number; total: number }) {
  const pct = total ? ok / total : 0;
  const r = 30;
  const c = 2 * Math.PI * r;
  const color = pct >= 0.9 ? "var(--orbit-accent)" : pct >= 0.7 ? "var(--orbit-medium)" : "var(--orbit-critical)";
  return (
    <svg width={76} height={76} viewBox="0 0 76 76" role="img" aria-label={`${ok} of ${total} checks good`}>
      <circle cx={38} cy={38} r={r} fill="none" stroke="currentColor" strokeWidth={7} className="text-line" />
      <circle cx={38} cy={38} r={r} fill="none" stroke={color} strokeWidth={7} strokeLinecap="round" strokeDasharray={`${c * pct} ${c}`} transform="rotate(-90 38 38)" />
      <text x={38} y={43} textAnchor="middle" className="fill-fg font-display" fontSize={16} fontWeight={600}>
        {ok}/{total}
      </text>
    </svg>
  );
}
