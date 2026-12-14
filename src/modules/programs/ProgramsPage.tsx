import { ChevronRight, Cpu, FolderOpen, LayoutGrid, Lock, MemoryStick, PanelRightOpen, Rows3, XCircle } from "lucide-react";
import { Fragment, useMemo, useState } from "react";
import { api } from "@/shared/api";
import { AppIcon } from "@/shared/AppIcon";
import { AdminButton } from "@/shared/Elevation";
import { formatBytes, formatDateTime, num } from "@/shared/format";
import { useAsync, useDebounced } from "@/shared/hooks";
import { toOrbitError } from "@/shared/ipc";
import { ConfirmDialog, ExportMenu, useToast } from "@/shared/overlays";
import { Page } from "@/shared/Page";
import { ProcessPanel, RowActions, useEndProcess } from "@/shared/ProcessPanel";
import type { ProgramGroup } from "@/shared/types";
import { Badge, Card, EmptyState, ErrorState, LoadingBlock, PageHeader, SearchInput, Select, Stat, Tabs, UpdatedAt, cx } from "@/shared/ui";

type Tab = "app" | "background" | "windows" | "all";
type Sort = "cpu" | "memory" | "name" | "count";

const GRID = "grid grid-cols-[minmax(260px,2.4fr)_minmax(120px,1fr)_96px_110px_64px_104px] items-center gap-x-3";

/** Task Manager-style heat: busier cells get a warmer tint. */
function heat(v: number, max: number) {
  const r = Math.min(1, v / max);
  if (r < 0.02) return undefined;
  return { backgroundColor: `color-mix(in oklab, var(--color-medium) ${Math.round(5 + r * 25)}%, transparent)` };
}

export default function ProgramsPage() {
  const toast = useToast();
  const list = useAsync(() => api.programs(), [], 2500);
  const snap = useAsync(() => api.systemSnapshot(), [], 10_000);
  const [tab, setTab] = useState<Tab>("app");
  const [sort, setSort] = useState<Sort>("cpu");
  const [query, setQuery] = useState("");
  const q = useDebounced(query.trim().toLowerCase());
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [panelPid, setPanelPid] = useState<number | null>(null);
  const [endGroup, setEndGroup] = useState<ProgramGroup | null>(null);
  const endOne = useEndProcess("programs", list.reload);

  const groups = list.data?.groups ?? [];
  const counts = useMemo(() => {
    const c = { app: 0, background: 0, windows: 0, all: groups.length };
    for (const g of groups) c[g.kind]++;
    return c;
  }, [groups]);
  const visible = useMemo(() => {
    const rows = groups
      .filter((g) => tab === "all" || g.kind === tab)
      .filter((g) => !q || [g.name, g.exeName, g.company, g.windowTitle, g.exePath, ...g.processes.map((p) => String(p.pid))].some((v) => v?.toLowerCase().includes(q)));
    const by: Record<Sort, (a: ProgramGroup, b: ProgramGroup) => number> = {
      cpu: (a, b) => (b.cpuPercent ?? -1) - (a.cpuPercent ?? -1) || b.memoryBytes - a.memoryBytes,
      memory: (a, b) => b.memoryBytes - a.memoryBytes,
      name: (a, b) => a.name.localeCompare(b.name),
      count: (a, b) => b.processes.length - a.processes.length,
    };
    return rows.sort(by[sort]);
  }, [groups, tab, q, sort]);

  const totalCpu = groups.reduce((n, g) => n + (g.cpuPercent ?? 0), 0);
  const totalMem = groups.reduce((n, g) => n + g.memoryBytes, 0);
  const procCount = groups.reduce((n, g) => n + g.processes.length, 0);
  // Shade memory against a quarter of installed RAM, so only genuinely heavy programs stand out.
  const memScale = Math.max(1, (snap.data?.memTotalBytes ?? 16 * 1024 ** 3) / 4);
  const elevated = !!snap.data?.elevated;
  const toggle = (k: string) => setOpen((s) => { const n = new Set(s); if (n.has(k)) n.delete(k); else n.add(k); return n; });

  const endAll = async (g: ProgramGroup) => {
    let ended = 0;
    const failed: string[] = [];
    for (const p of g.processes.filter((x) => !x.protected)) {
      try {
        await api.terminateProcess(p.pid, p.name, "programs");
        ended++;
      } catch (e) {
        failed.push(`${p.pid}: ${toOrbitError(e).message}`);
      }
    }
    if (failed.length) toast("error", `Ended ${ended} of ${g.processes.length}. ${failed[0]}`);
    else toast("success", `${g.name} was ended (${ended} process${ended === 1 ? "" : "es"}).`);
    void list.reload();
  };

  return (
    <Page scroll={false} aside={panelPid != null && <ProcessPanel pid={panelPid} module="programs" onClose={() => setPanelPid(null)} />}>
      <PageHeader
        icon={LayoutGrid}
        title="Running Programs"
        description="What's running now."
        meta={
          <>
            <UpdatedAt at={list.updatedAt} loading={list.loading} onRefresh={list.reload} />
            {!elevated && snap.data && <Badge tone="neutral" icon={Lock}>Some service details need admin</Badge>}
          </>
        }
        actions={
          <>
            <AdminButton elevated={elevated || !snap.data} size="md" variant="secondary" />
            <ExportMenu
              baseName="orbit-running-programs"
              title="ORBIT running programs"
              disabled={!groups.length}
              getRows={() => groups.flatMap((g) => g.processes.map((p) => ({ program: g.name, publisher: g.company, type: g.kind, pid: p.pid, process: p.name, cpuPercent: p.cpuPercent, memoryBytes: p.memoryBytes, started: p.startTime, window: p.windowTitle, path: g.exePath })))}
            />
          </>
        }
      />

      <div className="mb-3 grid grid-cols-4 gap-3">
        <Stat label="Apps with windows" value={counts.app} tone="accent" icon={LayoutGrid} />
        <Stat label="Processes" value={procCount || "…"} sub={`${groups.length} programs`} icon={Rows3} />
        <Stat label="CPU in use" value={list.data?.cpuReady ? `${num(Math.min(100, totalCpu), 0)}%` : "…"} sub={list.data?.cpuReady ? "all programs" : "measuring…"} tone="info" icon={Cpu} />
        <Stat label="Memory in use" value={formatBytes(totalMem)} sub={snap.data ? `of ${formatBytes(snap.data.memTotalBytes)}` : undefined} tone="violet" icon={MemoryStick} />
      </div>

      <div className="mb-3 flex flex-wrap items-center gap-3">
        <Tabs
          value={tab}
          onChange={setTab}
          tabs={[
            { id: "app", label: "Apps", count: counts.app },
            { id: "background", label: "Background", count: counts.background },
            { id: "windows", label: "Windows", count: counts.windows },
            { id: "all", label: "All", count: counts.all },
          ]}
        />
        <Select label="Sort by" value={sort} onChange={(e) => setSort(e.target.value as Sort)}>
          <option value="cpu">CPU</option>
          <option value="memory">Memory</option>
          <option value="name">Name</option>
          <option value="count">Process count</option>
        </Select>
        <SearchInput value={query} onChange={setQuery} placeholder="Program, publisher, window, PID…" className="ml-auto w-72" />
      </div>

      <Card className="flex min-h-0 flex-1 flex-col overflow-hidden">
        {list.error && !list.data ? (
          <ErrorState error={list.error} onRetry={list.reload} />
        ) : !list.data ? (
          <div className="p-5"><LoadingBlock rows={10} label="Reading running programs…" /></div>
        ) : (
          <>
            <div className={cx(GRID, "border-b border-line px-4 py-2.5 text-[11px] font-semibold tracking-wide text-fg-subtle uppercase")} style={{ scrollbarGutter: "stable" }}>
              <span className="pl-7">Name</span>
              <span>Publisher</span>
              <span className="text-right">CPU</span>
              <span className="text-right">Memory</span>
              <span className="text-right">Procs</span>
              <span className="text-right">Actions</span>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto" style={{ scrollbarGutter: "stable" }}>
              {visible.length === 0 ? (
                <EmptyState icon={LayoutGrid} title={q ? "No programs match" : "Nothing in this group"} />
              ) : (
                visible.map((g) => {
                  const isOpen = open.has(g.key) || !!q;
                  const many = g.processes.length > 1;
                  const lead = g.processes[0];
                  return (
                    <Fragment key={g.key}>
                      <div
                        className={cx(GRID, "group border-b border-line/60 px-4 text-[13px] hover:bg-panel-2/60", panelPid === lead?.pid && "bg-accent-soft/40")}
                        onClick={() => (many ? toggle(g.key) : setPanelPid(lead.pid))}
                      >
                        <div className="flex min-w-0 items-center gap-2 py-2">
                          <span className={cx("grid size-5 shrink-0 place-items-center text-fg-subtle transition-transform", isOpen && many && "rotate-90", !many && "invisible")}>
                            <ChevronRight className="size-4" aria-hidden />
                          </span>
                          <AppIcon path={g.exePath} size={20} />
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5">
                              <span className="truncate font-medium text-fg">{g.name}</span>
                              {many && <span className="tabular text-xs text-fg-subtle">({g.processes.length})</span>}
                              {g.protected && <span title="Windows system process: ORBIT won't end it"><Lock className="size-3 text-fg-subtle" aria-label="Protected" /></span>}
                            </div>
                            <div className="truncate text-[11.5px] text-fg-subtle">{g.windowTitle ?? g.exeName}</div>
                          </div>
                        </div>
                        <span className="truncate text-xs text-fg-muted">{g.company ?? (g.exePath ? "—" : <span className="text-fg-subtle">Path hidden</span>)}</span>
                        <span className="tabular flex items-center justify-end self-stretch pr-2" style={heat(g.cpuPercent ?? 0, 25)}>
                          {g.cpuPercent == null ? <span className="text-fg-subtle">…</span> : `${num(g.cpuPercent, 1)}%`}
                        </span>
                        <span className="tabular flex items-center justify-end self-stretch pr-2" style={heat(g.memoryBytes, memScale)}>
                          {formatBytes(g.memoryBytes)}
                        </span>
                        <span className="tabular text-right text-fg-muted">{g.processes.length}</span>
                        <RowActions
                          actions={[
                            { icon: PanelRightOpen, label: "Details", onClick: () => setPanelPid(lead.pid) },
                            { icon: FolderOpen, label: "Show in Explorer", disabled: !g.exePath, onClick: () => g.exePath && void api.revealPath(g.exePath) },
                            {
                              icon: XCircle,
                              label: g.protected ? "Protected Windows process" : many ? `End ${g.name} (${g.processes.length} processes)…` : `End ${g.name}…`,
                              danger: true,
                              disabled: g.protected,
                              onClick: () => (many ? setEndGroup(g) : endOne.request(lead.pid, lead.name)),
                            },
                          ]}
                        />
                      </div>
                      {isOpen &&
                        many &&
                        g.processes.map((p) => (
                          <div key={p.pid} className={cx(GRID, "border-b border-line/40 bg-bg-sunken/40 px-4 text-xs", panelPid === p.pid && "bg-accent-soft/40")} onClick={() => setPanelPid(p.pid)}>
                            <div className="flex min-w-0 items-center gap-2 py-1.5 pl-14">
                              <span className="tabular text-fg-subtle">PID {p.pid}</span>
                              <span className="truncate text-fg-muted">{p.windowTitle ?? p.name}</span>
                            </div>
                            <span className="truncate text-fg-subtle">{p.startTime ? `Started ${formatDateTime(p.startTime)}` : ""}</span>
                            <span className="tabular pr-2 text-right">{p.cpuPercent == null ? "…" : `${num(p.cpuPercent, 1)}%`}</span>
                            <span className="tabular pr-2 text-right">{formatBytes(p.memoryBytes)}</span>
                            <span />
                            <RowActions
                              actions={[
                                { icon: PanelRightOpen, label: "Details", onClick: () => setPanelPid(p.pid) },
                                { icon: XCircle, label: p.protected ? "Protected Windows process" : "End this process…", danger: true, disabled: p.protected, onClick: () => endOne.request(p.pid, p.name) },
                              ]}
                            />
                          </div>
                        ))}
                    </Fragment>
                  );
                })
              )}
            </div>
          </>
        )}
      </Card>

      {endOne.dialog}
      <ConfirmDialog
        open={!!endGroup}
        onClose={() => setEndGroup(null)}
        danger
        title={`End ${endGroup?.name}?`}
        confirmLabel={`End ${endGroup?.processes.filter((p) => !p.protected).length ?? 0} processes`}
        onConfirm={async () => { if (endGroup) await endAll(endGroup); }}
      >
        <p>
          This closes every process of <b>{endGroup?.name}</b> immediately. Unsaved work will be lost, and its windows, connections and ports will close.
        </p>
        <p className="mt-2 text-fg-muted">ORBIT checks each PID still belongs to the same program before ending it. Each one is recorded in Activity History.</p>
      </ConfirmDialog>
    </Page>
  );
}
