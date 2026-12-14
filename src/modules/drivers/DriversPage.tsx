import { AlertTriangle, CheckCircle2, CircleAlert, CircuitBoard, Download, Info, PanelRightOpen, RefreshCw, ShieldCheck, ShieldX } from "lucide-react";
import { useMemo, useState } from "react";
import { api } from "@/shared/api";
import { DataTable } from "@/shared/DataTable";
import { formatDateTime, relativeTime } from "@/shared/format";
import { useAsync, useDebounced } from "@/shared/hooks";
import { DetailPanel, ExportMenu } from "@/shared/overlays";
import { Page } from "@/shared/Page";
import { RowActions } from "@/shared/ProcessPanel";
import type { DriverHealth, DriverRecord } from "@/shared/types";
import { DriverUpdates } from "./DriverUpdates";
import { Badge, Button, Callout, Card, EmptyState, ErrorState, KeyValue, LoadingBlock, PageHeader, Provenance, SearchInput, Stat, Tabs } from "@/shared/ui";

type Tab = "issues" | "all" | "updates";

const HEALTH: Record<DriverHealth, { label: string; tone: "critical" | "medium" | "accent" | "neutral"; icon: typeof CheckCircle2 }> = {
  problem: { label: "Problem", tone: "critical", icon: CircleAlert },
  attention: { label: "Check", tone: "medium", icon: AlertTriangle },
  info: { label: "Note", tone: "neutral", icon: Info },
  ok: { label: "OK", tone: "accent", icon: CheckCircle2 },
};
const RANK: Record<DriverHealth, number> = { problem: 0, attention: 1, info: 2, ok: 3 };

export default function DriversPage() {
  const [refresh, setRefresh] = useState(0);
  const scan = useAsync(() => api.drivers(refresh > 0), [refresh]);
  const [tab, setTab] = useState<Tab>("issues");
  const [query, setQuery] = useState("");
  const q = useDebounced(query.trim().toLowerCase());
  const [sel, setSel] = useState<DriverRecord | null>(null);
  const [recCount, setRecCount] = useState(0);

  const all = scan.data?.drivers ?? [];
  const issues = all.filter((d) => d.health !== "ok");
  const rows = useMemo(
    () =>
      (tab === "issues" ? issues : all).filter(
        (d) => !q || [d.deviceName, d.deviceClass, d.provider, d.manufacturer, d.version, d.inf].some((v) => v?.toLowerCase().includes(q)),
      ),
    [tab, all, issues, q],
  );
  const counts = {
    problem: all.filter((d) => d.health === "problem").length,
    attention: all.filter((d) => d.health === "attention").length,
    unsigned: all.filter((d) => d.signed === false).length,
  };

  return (
    <Page
      scroll={false}
      aside={
        sel && (
          <DetailPanel open onClose={() => setSel(null)} title={sel.deviceName} subtitle={sel.deviceClass ?? "Device"}>
            <div className="flex items-center gap-2">
              <HealthBadge h={sel.health} />
              {sel.problemCode > 0 && <span className="text-xs text-fg-muted">Device Manager code {sel.problemCode}</span>}
            </div>
            {sel.problem && (
              <Callout tone={sel.health === "problem" ? "critical" : sel.health === "attention" ? "medium" : "neutral"} title={sel.problem}>
                {sel.advice}
              </Callout>
            )}
            {sel.reasons.filter((r) => r !== sel.problem).map((r) => (
              <p key={r} className="text-xs text-fg-muted">{r}</p>
            ))}
            <KeyValue
              items={[
                ["Driver provider", sel.provider ?? (sel.hasDriver ? "Not reported" : "No driver installed")],
                ["Manufacturer", sel.manufacturer ?? "Not reported"],
                ["Version", sel.version ?? "—"],
                ["Driver date", sel.date ?? "—"],
                ["Signed", sel.signed == null ? "Unknown" : sel.signed ? `Yes (${sel.signer ?? "signer not reported"})` : "No"],
                ["INF file", sel.inf ?? "—"],
                ["Device instance ID", <span className="selectable font-mono text-[11px] break-all">{sel.deviceId}</span>],
              ]}
            />
            <div className="flex flex-wrap gap-2">
              <Button icon={Download} onClick={() => (setSel(null), setTab("updates"))}>Check for driver updates</Button>
            </div>
            <p className="text-xs text-fg-subtle">Driver updates come from Windows Update and install here in ORBIT, with Windows' administrator prompt.</p>
          </DetailPanel>
        )
      }
    >
      <PageHeader
        icon={CircuitBoard}
        title="Drivers"
        description="Driver health and updates."
        meta={
          <>
            <Provenance kind="reported" />
            <span>{scan.data ? `Checked ${relativeTime(scan.data.scannedAt)} (${formatDateTime(scan.data.scannedAt)})` : "Checking…"}</span>
          </>
        }
        actions={
          <>
            <Button size="sm" variant="ghost" icon={RefreshCw} busy={scan.loading} onClick={() => setRefresh((n) => n + 1)}>
              Re-check
            </Button>
            <ExportMenu
              baseName="orbit-drivers"
              title="ORBIT driver check"
              disabled={!rows.length}
              getRows={() => rows.map((d) => ({ device: d.deviceName, class: d.deviceClass, health: d.health, problem: d.problem ?? "", provider: d.provider, version: d.version, date: d.date, signed: d.signed, inf: d.inf }))}
            />
          </>
        }
      />

      <div className="mb-4 grid grid-cols-4 gap-3">
        <Stat label="Devices with problems" value={scan.data ? counts.problem : "…"} tone={counts.problem ? "critical" : "accent"} icon={CircleAlert} />
        <Stat label="Worth checking" value={scan.data ? counts.attention : "…"} tone={counts.attention ? "medium" : "neutral"} icon={AlertTriangle} />
        <Stat label="Unsigned drivers" value={scan.data ? counts.unsigned : "…"} tone={counts.unsigned ? "critical" : "neutral"} icon={counts.unsigned ? ShieldX : ShieldCheck} />
        <Stat label="Drivers checked" value={scan.data ? all.length : "…"} icon={CircuitBoard} />
      </div>

      {scan.data && counts.problem === 0 && counts.attention === 0 && (
        <div className="mb-3">
          <Callout tone="accent" icon={CheckCircle2} title="No driver problems reported">
            Windows reports no problem codes and every driver is signed. Newer versions, if any, are listed under Driver updates.
          </Callout>
        </div>
      )}

      <div className="mb-3 flex items-center gap-3">
        <Tabs value={tab} onChange={setTab} tabs={[{ id: "issues", label: "Needs attention", count: issues.length }, { id: "updates", label: "Driver updates", count: recCount || undefined }, { id: "all", label: "All drivers", count: all.length }]} />
        <SearchInput value={query} onChange={setQuery} placeholder="Device, provider, version, INF…" className="ml-auto w-72" />
      </div>

      <Card className="flex min-h-0 flex-1 flex-col overflow-hidden">
        {tab === "updates" ? (
          <div className="min-h-0 flex-1 overflow-y-auto">
            <DriverUpdates onCount={setRecCount} />
          </div>
        ) : scan.error && !scan.data ? (
          <ErrorState error={scan.error} onRetry={scan.reload} />
        ) : !scan.data ? (
          <div className="grid flex-1 place-items-center">
            <LoadingBlock rows={6} label="Reading drivers from Windows. This takes a few seconds the first time." />
          </div>
        ) : (
          <DataTable<DriverRecord>
            rows={rows}
            rowKey={(d) => d.deviceId}
            selectedKey={sel?.deviceId}
            onRowClick={setSel}
            initialSort={{ id: "health", dir: "asc" }}
            columns={[
              { id: "health", header: "Status", width: "110px", sort: (d) => RANK[d.health], cell: (d) => <HealthBadge h={d.health} /> },
              { id: "device", header: "Device", width: "minmax(220px,1.6fr)", sort: (d) => d.deviceName.toLowerCase(), cell: (d) => <span className="font-medium">{d.deviceName}</span> },
              {
                id: "issue",
                header: "Finding",
                width: "minmax(220px,1.6fr)",
                sort: (d) => d.reasons[0] ?? "",
                cell: (d) => <span className={d.health === "ok" ? "text-fg-subtle" : "text-fg-muted"}>{d.reasons[0] ?? "No issues reported"}</span>,
              },
              { id: "provider", header: "Provider", width: "minmax(120px,0.8fr)", sort: (d) => d.provider ?? "", cell: (d) => <span className="text-fg-muted">{d.provider ?? "—"}</span> },
              { id: "version", header: "Version", width: "130px", sort: (d) => d.version ?? "", cell: (d) => <span className="font-mono text-xs">{d.version ?? "—"}</span> },
              { id: "date", header: "Date", width: "100px", sort: (d) => d.date ?? "", cell: (d) => <span className="text-fg-muted">{d.date ?? "—"}</span> },
              {
                id: "actions",
                header: "Actions",
                width: "80px",
                align: "right",
                cell: (d) => (
                  <RowActions
                    actions={[
                      { icon: PanelRightOpen, label: "Details and advice", onClick: () => setSel(d) },
                      { icon: Download, label: "Driver updates", onClick: () => setTab("updates") },
                    ]}
                  />
                ),
              },
            ]}
            empty={<EmptyState icon={CheckCircle2} title={tab === "issues" ? "Nothing needs attention" : "No drivers found"} body={tab === "issues" ? "Windows reports no driver problems." : undefined} />}
          />
        )}
      </Card>
    </Page>
  );
}

function HealthBadge({ h }: { h: DriverHealth }) {
  const x = HEALTH[h];
  return <Badge tone={x.tone} icon={x.icon}>{x.label}</Badge>;
}
