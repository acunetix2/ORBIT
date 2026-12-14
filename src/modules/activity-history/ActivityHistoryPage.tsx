import { History, Trash2 } from "lucide-react";
import { useState } from "react";
import { ROUTES, useNav, type RouteId } from "@/app-shell/router";
import { api } from "@/shared/api";
import { DataTable } from "@/shared/DataTable";
import { formatDateTime, relativeTime } from "@/shared/format";
import { useAsync, useDebounced, useEvent } from "@/shared/hooks";
import { toOrbitError } from "@/shared/ipc";
import { ConfirmDialog, DetailPanel, ExportMenu, useToast } from "@/shared/overlays";
import { Page } from "@/shared/Page";
import type { ActivityEvent } from "@/shared/types";
import { Button, EmptyState, ErrorState, KeyValue, LoadingBlock, PageHeader, SearchInput, Select, SeverityBadge, Card } from "@/shared/ui";

const MODULES: [string, string][] = [
  ["network", "Network Activity"],
  ["usb", "USB Security"],
  ["vuln", "Software"],
  ["drivers", "Drivers"],
  ["devmon", "Local Development"],
  ["logs", "Log Analyzer"],
  ["battery", "Battery"],
  ["diagnostics", "Network Troubleshooter"],
  ["settings", "Settings"],
  ["app", "ORBIT"],
];
const MODULE_LABEL = Object.fromEntries(MODULES);

export default function ActivityHistoryPage() {
  const [query, setQuery] = useState("");
  const q = useDebounced(query.trim(), 250);
  const [module, setModule] = useState("");
  const [severity, setSeverity] = useState("");
  const list = useAsync(() => api.activity({ query: q || undefined, module: module || undefined, limit: 2000 }), [q, module]);
  useEvent("activity://new", () => void list.reload());
  const [sel, setSel] = useState<ActivityEvent | null>(null);
  const [confirm, setConfirm] = useState(false);
  const toast = useToast();
  const { go } = useNav();
  const rows = (list.data ?? []).filter((e) => !severity || e.severity === severity);

  return (
    <Page
      scroll={false}
      aside={
        sel && (
          <DetailPanel open onClose={() => setSel(null)} title={sel.title} subtitle={formatDateTime(sel.ts)}>
            <KeyValue
              items={[
                ["When", `${formatDateTime(sel.ts)} (${relativeTime(sel.ts)})`],
                ["Module", MODULE_LABEL[sel.module] ?? sel.module],
                ["Severity", <SeverityBadge severity={sel.severity} />],
                ["Type", sel.kind.replace(/_/g, " ")],
                ["Recorded by", sel.source === "user" ? "Your action" : "ORBIT"],
              ]}
            />
            {sel.detail && <p className="selectable rounded-md bg-bg-sunken p-3 text-xs break-words whitespace-pre-wrap text-fg-muted">{sel.detail}</p>}
            {ROUTES.some((r) => r.id === sel.module) && (
              <Button onClick={() => go(sel.module as RouteId)}>Open {MODULE_LABEL[sel.module] ?? sel.module}</Button>
            )}
          </DetailPanel>
        )
      }
    >
      <PageHeader
        icon={History}
        title="Activity History"
        description="Everything ORBIT saw and did, stored on this PC."
        actions={
          <>
            <ExportMenu
              baseName="orbit-activity"
              title="ORBIT activity history"
              disabled={!rows.length}
              getRows={() => rows.map((e) => ({ time: e.ts, module: MODULE_LABEL[e.module] ?? e.module, severity: e.severity, event: e.title, detail: e.detail ?? "" }))}
            />
            <Button variant="ghost" icon={Trash2} onClick={() => setConfirm(true)} disabled={!list.data?.length}>
              Clear history
            </Button>
          </>
        }
      />
      <div className="mb-3 flex items-center gap-3">
        <SearchInput value={query} onChange={setQuery} placeholder="Search events…" className="w-72" />
        <Select label="Module" value={module} onChange={(e) => setModule(e.target.value)}>
          <option value="">All modules</option>
          {MODULES.map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </Select>
        <Select label="Severity" value={severity} onChange={(e) => setSeverity(e.target.value)}>
          <option value="">Any severity</option>
          <option value="critical">Critical</option>
          <option value="warning">Warning</option>
          <option value="notice">Notice</option>
          <option value="info">Info</option>
        </Select>
        <span className="ml-auto text-xs text-fg-subtle">{rows.length} events</span>
      </div>
      <Card className="flex min-h-0 flex-1 flex-col overflow-hidden">
        {list.error && !list.data ? (
          <ErrorState error={list.error} onRetry={list.reload} />
        ) : !list.data ? (
          <div className="p-5"><LoadingBlock rows={8} /></div>
        ) : (
          <DataTable<ActivityEvent>
            rows={rows}
            rowKey={(e) => String(e.id)}
            selectedKey={sel ? String(sel.id) : null}
            onRowClick={setSel}
            initialSort={{ id: "ts", dir: "desc" }}
            columns={[
              { id: "ts", header: "Time", width: "170px", sort: (e) => e.ts, cell: (e) => <span className="tabular text-xs text-fg-muted">{formatDateTime(e.ts)}</span> },
              { id: "sev", header: "Severity", width: "110px", sort: (e) => e.severity, cell: (e) => <SeverityBadge severity={e.severity} /> },
              { id: "module", header: "Module", width: "170px", sort: (e) => e.module, cell: (e) => <span className="text-fg-muted">{MODULE_LABEL[e.module] ?? e.module}</span> },
              { id: "title", header: "Event", width: "minmax(300px,3fr)", sort: (e) => e.title, cell: (e) => <span className="font-medium">{e.title}</span> },
            ]}
            empty={<EmptyState icon={History} title="No activity" body={q || module || severity ? "Nothing matches these filters." : "Events appear here as ORBIT runs."} />}
          />
        )}
      </Card>
      <ConfirmDialog
        open={confirm}
        onClose={() => setConfirm(false)}
        danger
        title="Clear activity history?"
        confirmLabel="Clear history"
        onConfirm={async () => {
          try {
            const n = await api.clearHistory("activity");
            toast("success", `Removed ${n} events.`);
            setSel(null);
            await list.reload();
          } catch (e) {
            toast("error", toOrbitError(e).message);
          }
        }}
      >
        This permanently removes every activity event stored on this PC. Other data (USB devices, connection history, bookmarks) is kept. Use Settings › Privacy to clear those.
      </ConfirmDialog>
    </Page>
  );
}
