import { Activity, Eye, Globe2, Info, Lock, Radar, Unplug } from "lucide-react";
import { useEffect, useMemo, useRef, useState, Suspense, lazy } from "react";
import { api } from "@/shared/api";
import { DataTable, type Column } from "@/shared/DataTable";
import { endpoint, formatDateTime, relativeTime } from "@/shared/format";
import { useAsync, useDebounced } from "@/shared/hooks";
import { ExportMenu } from "@/shared/overlays";
import { Page } from "@/shared/Page";
import { isSystemProcess, ProcessPanel, RowActions, useEndProcess } from "@/shared/ProcessPanel";
import { AppIcon } from "@/shared/AppIcon";
import { FolderOpen, PanelRightOpen, XOctagon } from "lucide-react";
import { toOrbitError } from "@/shared/ipc";
import { useToast } from "@/shared/overlays";
import type { Connection, HistoryRow, ResolveResult } from "@/shared/types";
import { Badge, Button, Callout, Card, EmptyState, ErrorState, LoadingBlock, PageHeader, Provenance, SearchInput, Select, Stat, Tabs, UpdatedAt } from "@/shared/ui";
import { useSettings } from "@/app-shell/settings";
import { analyze, WELL_KNOWN } from "./heuristics";
import { NetworkFlow } from "./NetworkFlow";

// three.js loads only when the Globe tab opens.
const GlobeView = lazy(() => import("./globe/GlobeView"));

type Tab = "globe" | "flow" | "live" | "processes" | "history" | "observations";

const SCOPE_TONE = { public: "info", private: "neutral", loopback: "neutral", "link-local": "neutral", multicast: "violet", unspecified: "medium", cgnat: "neutral", unknown: "neutral" } as const;

const SCOPE_LABEL: Record<string, string> = { public: "Internet", private: "Local network", loopback: "This PC", "link-local": "Link-local", multicast: "Multicast", unspecified: "All interfaces", cgnat: "Carrier NAT", unknown: "Unknown" };

const connKey = (c: Connection) => `${c.protocol}|${c.localAddr}|${c.localPort}|${c.remoteAddr}|${c.remotePort}|${c.pid}`;

function StateBadge({ state }: { state: string }) {
  const tone = state === "ESTABLISHED" ? "accent" : state === "LISTEN" ? "info" : state.includes("WAIT") ? "neutral" : "neutral";
  return <Badge tone={tone}>{state === "LISTEN" ? "Listening" : state === "ESTABLISHED" ? "Established" : state.replace(/_/g, " ").toLowerCase()}</Badge>;
}

export default function NetworkActivityPage() {
  const { get } = useSettings();
  const interval = get<number>("network.refreshSecs", 5) * 1000;
  const snap = useAsync(() => api.connections(), [], interval);
  const [tab, setTab] = useState<Tab>("globe");
  const [query, setQuery] = useState("");
  const q = useDebounced(query.trim().toLowerCase());
  const [state, setState] = useState("active");
  const [scope, setScope] = useState("all");
  const [pid, setPid] = useState<number | null>(null);
  const [names, setNames] = useState<Map<string, ResolveResult>>(new Map());
  const reverseDns = get<boolean>("network.resolveHostnames", true);
  const namesRef = useRef(names);
  namesRef.current = names;

  const toast = useToast();
  const end = useEndProcess("network", () => void snap.reload());
  const actionsFor = (rowPid: number | null, name: string | null, exe: string | null) => (
    <RowActions
      actions={[
        { icon: PanelRightOpen, label: "Details", onClick: () => rowPid != null && setPid(rowPid), disabled: rowPid == null },
        { icon: FolderOpen, label: exe ? "Show in Explorer" : "Location hidden by Windows", onClick: () => exe && api.revealPath(exe).catch((e) => toast("error", toOrbitError(e).message)), disabled: !exe },
        { icon: XOctagon, label: isSystemProcess(rowPid, name) ? "Windows system process: can't be ended here" : "End process…", danger: true, onClick: () => rowPid != null && end.request(rowPid, name ?? `PID ${rowPid}`), disabled: isSystemProcess(rowPid, name) },
      ]}
    />
  );
  const conns = snap.data?.connections ?? [];
  const filtered = useMemo(
    () =>
      conns.filter((c) => {
        if (state === "active" && !(c.state === "ESTABLISHED" || c.state === "LISTEN" || c.protocol === "UDP")) return false;
        if (state === "established" && c.state !== "ESTABLISHED") return false;
        if (state === "listening" && !(c.state === "LISTEN" || (c.protocol === "UDP" && !c.remoteAddr))) return false;
        if (scope !== "all" && c.remoteScope !== scope) return false;
        if (!q) return true;
        const host = c.remoteAddr ? names.get(c.remoteAddr)?.hostname ?? "" : "";
        return [c.processName, c.exePath, c.localAddr, String(c.localPort), c.remoteAddr, String(c.remotePort ?? ""), c.state, host, String(c.pid ?? "")]
          .some((v) => v?.toLowerCase().includes(q));
      }),
    [conns, state, scope, q, names],
  );

  // Reverse-DNS public remotes in the background (cached main-side). Can be disabled in Settings.
  useEffect(() => {
    if (!reverseDns) return;
    const ips = [...new Set(conns.filter((c) => c.remoteAddr && c.remoteScope === "public" && !namesRef.current.has(c.remoteAddr)).map((c) => c.remoteAddr!))].slice(0, 64);
    if (!ips.length) return;
    let alive = true;
    api.resolveHosts(ips).then((rs) => {
      const done = rs.filter((r) => r.status !== "pending");
      if (!alive || !done.length) return;
      setNames((m) => {
        const n = new Map(m);
        for (const r of done) n.set(r.ip, r);
        return n;
      });
    }, () => {});
    return () => {
      alive = false;
    };
  }, [conns, reverseDns]);

  const stats = useMemo(() => {
    const est = conns.filter((c) => c.state === "ESTABLISHED");
    return {
      established: est.length,
      listening: conns.filter((c) => c.state === "LISTEN").length,
      remotes: new Set(est.filter((c) => c.remoteScope === "public").map((c) => c.remoteAddr)).size,
      processes: new Set(conns.map((c) => c.pid)).size,
    };
  }, [conns]);
  const flags = useMemo(() => analyze(conns), [conns]);

  const columns: Column<Connection>[] = [
    {
      id: "proc",
      header: "Process",
      width: "minmax(160px,1.3fr)",
      sort: (c) => c.processName?.toLowerCase(),
      cell: (c) => (
        <span className="flex items-center gap-2">
          <AppIcon path={c.exePath} size={16} />
          <span className="truncate font-medium">{c.processName ?? <span className="text-fg-subtle">Unknown</span>}</span>
          <span className="tabular text-xs text-fg-subtle">{c.pid ?? ""}</span>
        </span>
      ),
    },
    { id: "proto", header: "Proto", width: "64px", sort: (c) => c.protocol, cell: (c) => <span className="text-fg-muted">{c.protocol}</span> },
    { id: "local", header: "Local", width: "minmax(130px,1fr)", sort: (c) => c.localPort, cell: (c) => <span className="tabular font-mono text-xs">{endpoint(c.localAddr, c.localPort)}</span> },
    {
      id: "remote",
      header: "Remote",
      width: "minmax(200px,1.6fr)",
      sort: (c) => c.remoteAddr ?? "",
      cell: (c) => {
        if (!c.remoteAddr) return <span className="text-fg-subtle">—</span>;
        const host = names.get(c.remoteAddr)?.hostname;
        const svc = c.remotePort != null ? WELL_KNOWN[c.remotePort] : undefined;
        return (
          <span className="flex min-w-0 items-center gap-2" title={host ?? undefined}>
            <span className="tabular truncate font-mono text-xs">{endpoint(c.remoteAddr, c.remotePort)}</span>
            {host && <span className="truncate text-xs text-fg-muted">{host}</span>}
            {svc && !host && <span className="text-xs text-fg-subtle">{svc}</span>}
          </span>
        );
      },
    },
    { id: "scope", header: "Scope", width: "118px", sort: (c) => c.remoteScope ?? c.localScope, cell: (c) => { const s = c.remoteScope ?? c.localScope; return <Badge tone={SCOPE_TONE[s]}>{SCOPE_LABEL[s] ?? s}</Badge>; } },
    { id: "state", header: "State", width: "118px", sort: (c) => c.state, cell: (c) => (c.protocol === "UDP" ? <span className="text-xs text-fg-subtle">UDP</span> : <StateBadge state={c.state} />) },
    { id: "actions", header: "Actions", width: "104px", align: "right", cell: (c) => actionsFor(c.pid, c.processName, c.exePath) },
  ];

  const processRows = useMemo(() => {
    const m = new Map<string, { pid: number | null; name: string; exePath: string | null; total: number; established: number; listening: number; remotes: Set<string> }>();
    for (const c of filtered) {
      const k = String(c.pid);
      const r = m.get(k) ?? { pid: c.pid, name: c.processName ?? "Unknown", exePath: c.exePath, total: 0, established: 0, listening: 0, remotes: new Set<string>() };
      r.total++;
      if (c.state === "ESTABLISHED") r.established++;
      if (c.state === "LISTEN") r.listening++;
      if (c.remoteAddr && c.remoteScope === "public") r.remotes.add(c.remoteAddr);
      m.set(k, r);
    }
    return [...m.values()];
  }, [filtered]);

  return (
    <Page aside={<ProcessPanel pid={pid} module="network" onClose={() => setPid(null)} />} scroll={false}>
      <PageHeader
        icon={Activity}
        title="Network Activity"
        description="Who your PC talks to. Contents are never read."
        meta={
          <>
            <UpdatedAt at={snap.updatedAt} loading={snap.loading} onRefresh={snap.reload} />
            <Provenance kind="observed" />
            {snap.data && !snap.data.elevated && snap.data.restrictedPaths > 0 && (
              <Badge tone="neutral" icon={Lock} title="Windows hides the executable path of some system processes from non-administrator apps.">
                {snap.data.restrictedPaths} paths hidden without admin
              </Badge>
            )}
          </>
        }
        actions={
          <ExportMenu
            baseName="orbit-connections"
            title="ORBIT network connections"
            notes="Snapshot of the Windows TCP/UDP table. Hostnames are reverse-DNS lookups and may be missing or differ from the name the program used."
            disabled={!filtered.length}
            getRows={() =>
              filtered.map((c) => ({
                process: c.processName, pid: c.pid, path: c.exePath, protocol: c.protocol, local: endpoint(c.localAddr, c.localPort),
                remote: endpoint(c.remoteAddr, c.remotePort), hostname: c.remoteAddr ? names.get(c.remoteAddr)?.hostname ?? "" : "", scope: c.remoteScope ?? c.localScope, state: c.state,
              }))
            }
          />
        }
      />

      <div className="mb-4 grid grid-cols-4 gap-3">
        <Stat label="Established" value={stats.established} tone="accent" icon={Activity} />
        <Stat label="Public remote hosts" value={stats.remotes} tone="info" icon={Globe2} />
        <Stat label="Listening sockets" value={stats.listening} tone="violet" icon={Radar} />
        <Stat label="Processes with sockets" value={stats.processes} icon={Eye} />
      </div>

      <div className="mb-3 flex flex-wrap items-center gap-3">
        <Tabs
          value={tab}
          onChange={setTab}
          tabs={[
            { id: "globe", label: "Globe" },
            { id: "flow", label: "Live flow" },
            { id: "live", label: "Connections", count: filtered.length },
            { id: "processes", label: "By process", count: processRows.length },
            { id: "history", label: "History" },
            { id: "observations", label: "Observations", count: flags.length },
          ]}
        />
        {(tab === "live" || tab === "processes") && (
          <div className="ml-auto flex items-center gap-2">
            <SearchInput value={query} onChange={setQuery} placeholder="Process, IP, port, host…" className="w-64" />
            <Select label="State" value={state} onChange={(e) => setState(e.target.value)}>
              <option value="active">Active (no TIME_WAIT)</option>
              <option value="established">Established</option>
              <option value="listening">Listening</option>
              <option value="all">All states</option>
            </Select>
            <Select label="Remote scope" value={scope} onChange={(e) => setScope(e.target.value)}>
              <option value="all">Any remote</option>
              <option value="public">Internet</option>
              <option value="private">Local network</option>
              <option value="loopback">This PC</option>
            </Select>
          </div>
        )}
      </div>

      {end.dialog}
      <Card className="flex min-h-0 flex-1 flex-col overflow-hidden">
        {tab === "globe" ? (
          <Suspense fallback={<div className="p-5"><LoadingBlock rows={8} /></div>}>
            <GlobeView />
          </Suspense>
        ) : tab === "flow" ? (
          <NetworkFlow />
        ) : snap.error && !snap.data ? (
          <ErrorState error={snap.error} onRetry={snap.reload} />
        ) : !snap.data ? (
          <div className="p-5"><LoadingBlock rows={8} /></div>
        ) : tab === "live" ? (
          <DataTable
            rows={filtered}
            columns={columns}
            rowKey={connKey}
            onRowClick={(c) => c.pid != null && setPid(c.pid)}
            selectedKey={null}
            initialSort={{ id: "proc", dir: "asc" }}
            empty={<EmptyState icon={Unplug} title="No matching connections" body="Try a different search or state filter." />}
          />
        ) : tab === "processes" ? (
          <DataTable
            rows={processRows}
            rowKey={(r) => String(r.pid)}
            onRowClick={(r) => r.pid != null && setPid(r.pid)}
            initialSort={{ id: "est", dir: "desc" }}
            columns={[
              { id: "name", header: "Process", width: "minmax(180px,1.2fr)", sort: (r) => r.name.toLowerCase(), cell: (r) => <span className="flex items-center gap-2"><AppIcon path={r.exePath} size={16} /><span className="truncate font-medium">{r.name}</span> <span className="tabular text-xs font-normal text-fg-subtle">{r.pid}</span></span> },
              { id: "path", header: "Executable", width: "minmax(200px,2fr)", cell: (r) => <span className="font-mono text-xs text-fg-muted">{r.exePath ?? "—"}</span> },
              { id: "est", header: "Established", width: "110px", align: "right", sort: (r) => r.established, cell: (r) => <span className="tabular">{r.established}</span> },
              { id: "remotes", header: "Internet hosts", width: "120px", align: "right", sort: (r) => r.remotes.size, cell: (r) => <span className="tabular">{r.remotes.size}</span> },
              { id: "listen", header: "Listening", width: "100px", align: "right", sort: (r) => r.listening, cell: (r) => <span className="tabular">{r.listening}</span> },
              { id: "total", header: "Sockets", width: "90px", align: "right", sort: (r) => r.total, cell: (r) => <span className="tabular">{r.total}</span> },
              { id: "actions", header: "Actions", width: "104px", align: "right", cell: (r) => actionsFor(r.pid, r.name, r.exePath) },
            ]}
            empty={<EmptyState icon={Unplug} title="No matching processes" />}
          />
        ) : tab === "history" ? (
          <HistoryTab />
        ) : (
          <ObservationsTab flags={flags} onOpen={setPid} />
        )}
      </Card>
    </Page>
  );
}

function HistoryTab() {
  const hist = useAsync(() => api.connectionHistory(3000), [], 30_000);
  const [query, setQuery] = useState("");
  const q = useDebounced(query.trim().toLowerCase());
  const rows = useMemo(
    () => (hist.data ?? []).filter((r) => !q || [r.processName, r.remoteAddr, String(r.remotePort), r.exePath].some((v) => v?.toLowerCase().includes(q))),
    [hist.data, q],
  );
  if (hist.error && !hist.data) return <ErrorState error={hist.error} onRetry={hist.reload} />;
  if (!hist.data) return <div className="p-5"><LoadingBlock /></div>;
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex items-center gap-3 border-b border-line px-4 py-2.5">
        <Info className="size-4 text-info" aria-hidden />
        <p className="flex-1 text-xs text-fg-muted">
          Remote endpoints ORBIT has observed while running, sampled every few seconds. Very short connections between samples are not captured. Retention follows your privacy settings.
        </p>
        <SearchInput value={query} onChange={setQuery} placeholder="Filter history…" className="w-56" />
        <ExportMenu
          baseName="orbit-connection-history"
          title="ORBIT connection history"
          disabled={!rows.length}
          getRows={() => rows.map((r) => ({ process: r.processName, path: r.exePath, protocol: r.protocol, remote: endpoint(r.remoteAddr, r.remotePort), firstSeen: r.firstSeen, lastSeen: r.lastSeen, observations: r.observations }))}
        />
      </div>
      <DataTable<HistoryRow>
        rows={rows}
        rowKey={(r) => `${r.processName}|${r.protocol}|${r.remoteAddr}|${r.remotePort}`}
        initialSort={{ id: "last", dir: "desc" }}
        columns={[
          { id: "proc", header: "Process", width: "minmax(160px,1fr)", sort: (r) => r.processName.toLowerCase(), cell: (r) => <span className="flex items-center gap-2"><AppIcon path={r.exePath} size={16} /><span className="truncate font-medium">{r.processName}</span></span> },
          { id: "remote", header: "Remote", width: "minmax(200px,1.4fr)", sort: (r) => r.remoteAddr, cell: (r) => <span className="font-mono text-xs">{endpoint(r.remoteAddr, r.remotePort)}</span> },
          { id: "first", header: "First seen", width: "170px", sort: (r) => r.firstSeen, cell: (r) => <span className="text-fg-muted">{formatDateTime(r.firstSeen)}</span> },
          { id: "last", header: "Last seen", width: "130px", sort: (r) => r.lastSeen, cell: (r) => <span className="text-fg-muted">{relativeTime(r.lastSeen)}</span> },
          { id: "obs", header: "Samples", width: "90px", align: "right", sort: (r) => r.observations, cell: (r) => <span className="tabular">{r.observations}</span> },
        ]}
        empty={<EmptyState icon={Activity} title="No history yet" body="ORBIT records remote endpoints as it samples. Leave it running for a few minutes." />}
      />
    </div>
  );
}

function ObservationsTab({ flags, onOpen }: { flags: ReturnType<typeof analyze>; onOpen: (pid: number) => void }) {
  return (
    <div className="min-h-0 flex-1 space-y-3 overflow-auto p-5">
      <Callout tone="info" title="What these are">
        Transparent rules, not verdicts. Each observation names the rule that fired and why it can matter. Plenty of legitimate software triggers them. ORBIT never blocks
        connections or ends programs on its own.
      </Callout>
      {flags.length === 0 ? (
        <EmptyState icon={Eye} title="Nothing noteworthy" body="No rule matched the current connections." />
      ) : (
        flags.map((f) => (
          <div key={f.id} className="flex items-start gap-3 rounded-lg border border-line bg-panel-2/50 p-4">
            <Provenance kind="heuristic" />
            <div className="min-w-0 flex-1">
              <div className="text-[13px] font-medium">{f.title}</div>
              <p className="mt-1 text-xs text-fg-muted">{f.why}</p>
            </div>
            {f.pid != null && (
              <Button size="sm" onClick={() => onOpen(f.pid!)}>
                Inspect
              </Button>
            )}
          </div>
        ))
      )}
    </div>
  );
}
