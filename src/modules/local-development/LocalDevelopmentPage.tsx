import { Code2, FolderOpen, Pencil, Play, Plus, Rocket, Search, Square, SquareTerminal, Trash2, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { api } from "@/shared/api";
import { DataTable } from "@/shared/DataTable";
import { formatTime, relativeTime } from "@/shared/format";
import { useAsync, useEvent } from "@/shared/hooks";
import { toOrbitError } from "@/shared/ipc";
import { ConfirmDialog, Dialog, ExportMenu, useToast } from "@/shared/overlays";
import { Page } from "@/shared/Page";
import { isSystemProcess, ProcessPanel, RowActions, useEndProcess } from "@/shared/ProcessPanel";
import { AppIcon } from "@/shared/AppIcon";
import { PanelRightOpen, XOctagon } from "lucide-react";
import type { OutputLine, Project, ProjectProfile, RunInfo } from "@/shared/types";
import { Badge, Button, Callout, Card, CardHeader, EmptyState, ErrorState, LoadingBlock, PageHeader, Select, Stat, Tabs, TextInput, UpdatedAt, cx } from "@/shared/ui";
import { explainPort, groupPorts, type PortGroup } from "./ports";

type Tab = "ports" | "projects";

const PROFILE_TEMPLATES: Record<ProjectProfile, { label: string; command: string }[]> = {
  frontend: [{ label: "Dev server", command: "npm run dev" }],
  backend: [{ label: "API", command: "npm start" }],
  "full-stack": [
    { label: "Web", command: "npm run dev" },
    { label: "API", command: "npm run server" },
  ],
  lab: [{ label: "Jupyter", command: "jupyter lab" }],
  custom: [{ label: "Command", command: "" }],
};

export default function LocalDevelopmentPage() {
  const [tab, setTab] = useState<Tab>("ports");
  const ports = useAsync(() => api.listeningPorts(), [], 5000);
  const runs = useAsync(() => api.managedRuns(), [], 5000);
  const [pid, setPid] = useState<number | null>(null);
  useEvent<RunInfo>("managed://status", () => void runs.reload());

  const groups = useMemo(() => groupPorts(ports.data ?? []), [ports.data]);
  const running = (runs.data ?? []).filter((r) => r.status === "running").length;

  return (
    <Page scroll={false} aside={<ProcessPanel pid={pid} module="devmon" onClose={() => setPid(null)} />}>
      <PageHeader
        icon={Code2}
        title="Local Development"
        description="Ports in use and your dev servers."
        meta={<UpdatedAt at={ports.updatedAt} loading={ports.loading} onRefresh={ports.reload} />}
      />
      <div className="mb-4 grid grid-cols-4 gap-3">
        <Stat label="Listening ports" value={groups.length} tone="accent" />
        <Stat label="Known dev ports in use" value={groups.filter((g) => g.devHint).length} tone="info" />
        <Stat label="Shared by several processes" value={groups.filter((g) => g.conflict).length} tone={groups.some((g) => g.conflict) ? "medium" : "neutral"} />
        <Stat label="Launched by ORBIT" value={running} tone="violet" />
      </div>
      <div className="mb-3">
        <Tabs value={tab} onChange={setTab} tabs={[{ id: "ports", label: "Ports", count: groups.length }, { id: "projects", label: "Projects & runs", count: runs.data?.length }]} />
      </div>
      {tab === "ports" ? (
        <PortsTab groups={groups} state={ports} onOpen={setPid} />
      ) : (
        <ProjectsTab runs={runs.data ?? []} reloadRuns={runs.reload} />
      )}
    </Page>
  );
}

// ---------------------------------------------------------------- ports

function PortsTab({ groups, state, onOpen }: { groups: PortGroup[]; state: ReturnType<typeof useAsync<unknown>>; onOpen: (pid: number) => void }) {
  const [check, setCheck] = useState("");
  const [answer, setAnswer] = useState<string | null>(null);
  const [devOnly, setDevOnly] = useState(false);
  const toast = useToast();
  const end = useEndProcess("devmon", () => void state.reload());
  const rows = devOnly ? groups.filter((g) => g.devHint || g.entries.some((e) => e.launchedByOrbit)) : groups;

  const runCheck = () => {
    const n = Number(check);
    if (!Number.isInteger(n) || n < 1 || n > 65535) return setAnswer("Enter a port number between 1 and 65535.");
    setAnswer(explainPort(n, groups));
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3">
      <Card className="flex items-center gap-3 px-4 py-3">
        <Search className="size-4 text-accent" aria-hidden />
        <span className="text-[13px] font-medium">Check a port</span>
        <TextInput
          value={check}
          onChange={(e) => setCheck(e.target.value.replace(/\D/g, "").slice(0, 5))}
          onKeyDown={(e) => e.key === "Enter" && runCheck()}
          placeholder="e.g. 3000"
          className="w-28"
          aria-label="Port number"
        />
        <Button size="sm" onClick={runCheck}>
          Check
        </Button>
        <p className="min-w-0 flex-1 truncate text-[13px] text-fg-muted" title={answer ?? undefined} aria-live="polite">
          {answer}
        </p>
        <label className="flex items-center gap-2 text-xs text-fg-muted">
          <input type="checkbox" checked={devOnly} onChange={(e) => setDevOnly(e.target.checked)} className="accent-[var(--orbit-accent)]" />
          Dev ports only
        </label>
        <ExportMenu
          baseName="orbit-ports"
          title="ORBIT listening ports"
          disabled={!rows.length}
          getRows={() => rows.flatMap((g) => g.entries.map((e) => ({ protocol: e.protocol, port: e.port, bind: e.bindAddr, process: e.processName, pid: e.pid, path: e.exePath, launchedByOrbit: e.launchedByOrbit, hint: g.devHint ?? "" })))}
        />
      </Card>
      {end.dialog}
      <Card className="flex min-h-0 flex-1 flex-col overflow-hidden">
        {state.error && !state.data ? (
          <ErrorState error={state.error} onRetry={state.reload} />
        ) : !state.data ? (
          <div className="p-5"><LoadingBlock rows={8} /></div>
        ) : (
          <DataTable
            rows={rows}
            rowKey={(g) => g.key}
            onRowClick={(g) => g.pids[0] != null && onOpen(g.pids[0])}
            initialSort={{ id: "port", dir: "asc" }}
            columns={[
              { id: "port", header: "Port", width: "90px", sort: (g) => g.port, cell: (g) => <span className="tabular font-mono font-semibold">{g.port}</span> },
              { id: "proto", header: "Proto", width: "64px", sort: (g) => g.protocol, cell: (g) => <span className="text-fg-muted">{g.protocol}</span> },
              {
                id: "proc",
                header: "Process",
                width: "minmax(180px,1.4fr)",
                sort: (g) => g.entries[0].processName?.toLowerCase(),
                cell: (g) => (
                  <span className="flex items-center gap-2">
                    <AppIcon path={g.entries.find((e) => e.exePath)?.exePath} size={16} />
                    <span className="truncate font-medium">{[...new Set(g.entries.map((e) => e.processName ?? "Unknown"))].join(", ")}</span>
                    <span className="tabular text-xs text-fg-subtle">{g.pids.join(", ")}</span>
                  </span>
                ),
              },
              { id: "bind", header: "Reachable from", width: "150px", sort: (g) => (g.exposed ? 1 : 0), cell: (g) => (g.exposed ? <Badge tone="medium">Network</Badge> : <Badge tone="neutral">This PC only</Badge>) },
              { id: "hint", header: "Commonly used by", width: "minmax(160px,1fr)", sort: (g) => g.devHint ?? "", cell: (g) => <span className="text-fg-muted">{g.devHint ?? "—"}</span> },
              {
                id: "flags",
                header: "Notes",
                width: "190px",
                cell: (g) => (
                  <span className="flex gap-1.5">
                    {g.entries.some((e) => e.launchedByOrbit) ? <Badge tone="violet">Launched by ORBIT</Badge> : <Badge tone="neutral">Detected</Badge>}
                    {g.conflict && <Badge tone="medium" title="More than one process holds this port. That can be normal (IPv4 and IPv6 sockets, or port sharing).">Shared</Badge>}
                  </span>
                ),
              },
              {
                id: "actions",
                header: "Actions",
                width: "136px",
                align: "right",
                cell: (g) => {
                  const e = g.entries[0];
                  const run = g.entries.find((x) => x.launchedByOrbit && x.managedRunId);
                  return (
                    <RowActions
                      actions={[
                        { icon: PanelRightOpen, label: "Details", onClick: () => e.pid != null && onOpen(e.pid), disabled: e.pid == null },
                        { icon: FolderOpen, label: e.exePath ? "Show in Explorer" : "Location hidden by Windows", onClick: () => e.exePath && api.revealPath(e.exePath).catch((x) => toast("error", toOrbitError(x).message)), disabled: !e.exePath },
                        run
                          ? { icon: Square, label: "Stop (launched by ORBIT)", onClick: () => void api.stopManaged(run.managedRunId!).then(state.reload, (x) => toast("error", toOrbitError(x).message)) }
                          : { icon: XOctagon, label: isSystemProcess(e.pid, e.processName) ? "Windows system process: can't be ended here" : "Free this port (end process)…", danger: true, onClick: () => e.pid != null && end.request(e.pid, e.processName ?? `PID ${e.pid}`), disabled: g.pids.length !== 1 || isSystemProcess(e.pid, e.processName) },
                      ]}
                    />
                  );
                },
              },
            ]}
            empty={<EmptyState icon={Code2} title="No listening ports" body={devOnly ? "No known development ports are in use." : "Nothing is listening right now."} />}
          />
        )}
      </Card>
    </div>
  );
}

// ---------------------------------------------------------------- projects & runs

function ProjectsTab({ runs, reloadRuns }: { runs: RunInfo[]; reloadRuns: () => Promise<void> }) {
  const projects = useAsync(() => api.projects(), []);
  const toast = useToast();
  const [editing, setEditing] = useState<Project | null>(null);
  const [deleting, setDeleting] = useState<Project | null>(null);
  const [selectedRun, setSelectedRun] = useState<string | null>(null);

  const start = async (p: Project, label: string, command: string) => {
    try {
      const r = await api.startManaged({ projectId: p.id, label: `${p.name} · ${label}`, commandLine: command, cwd: p.directory });
      setSelectedRun(r.id);
      await reloadRuns();
      if (r.status === "failed_to_start") toast("error", `${label} failed to start. See its output.`);
    } catch (e) {
      toast("error", toOrbitError(e).message);
    }
  };

  const active = runs.find((r) => r.id === selectedRun) ?? runs[0] ?? null;

  return (
    <div className="grid min-h-0 flex-1 grid-cols-[minmax(340px,0.9fr)_1.3fr] gap-3">
      <div className="flex min-h-0 flex-col gap-3 overflow-auto pr-1">
        <div className="flex items-center justify-between">
          <h2 className="text-[13px] font-semibold text-fg-muted uppercase">Projects</h2>
          <Button size="sm" variant="outline" icon={Plus} onClick={() => setEditing({ id: null, name: "", directory: "", profile: "frontend", commands: PROFILE_TEMPLATES.frontend })}>
            Add project
          </Button>
        </div>
        {projects.error ? (
          <ErrorState error={projects.error} onRetry={projects.reload} compact />
        ) : !projects.data ? (
          <LoadingBlock rows={3} />
        ) : projects.data.length === 0 ? (
          <Card>
            <EmptyState
              icon={Rocket}
              title="No projects yet"
              body="Add a project folder and the commands you use to run it. ORBIT launches them without a shell and keeps their output here."
              action={<Button variant="primary" icon={Plus} onClick={() => setEditing({ id: null, name: "", directory: "", profile: "frontend", commands: PROFILE_TEMPLATES.frontend })}>Add project</Button>}
            />
          </Card>
        ) : (
          projects.data.map((p) => (
            <Card key={p.id} className="p-4">
              <div className="flex items-start gap-2">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="truncate font-semibold">{p.name}</span>
                    <Badge tone="neutral">{p.profile}</Badge>
                  </div>
                  <div className="selectable mt-0.5 truncate font-mono text-xs text-fg-subtle" title={p.directory}>{p.directory}</div>
                </div>
                <Button size="sm" variant="ghost" icon={SquareTerminal} aria-label="Open terminal here" title="Open terminal here" onClick={() => api.openTerminal(p.directory).catch((e) => toast("error", toOrbitError(e).message))} />
                <Button size="sm" variant="ghost" icon={Pencil} aria-label="Edit project" title="Edit" onClick={() => setEditing(p)} />
                <Button size="sm" variant="ghost" icon={Trash2} aria-label="Delete project" title="Delete" onClick={() => setDeleting(p)} />
              </div>
              <div className="mt-3 space-y-1.5">
                {p.commands.map((c, i) => {
                  const live = runs.find((r) => r.projectId === p.id && r.label.endsWith(`· ${c.label}`) && r.status === "running");
                  return (
                    <div key={i} className="flex items-center gap-2 rounded-md bg-bg-sunken px-2.5 py-1.5">
                      <span className="w-24 shrink-0 truncate text-xs font-medium">{c.label}</span>
                      <code className="min-w-0 flex-1 truncate text-xs text-fg-muted">{c.command}</code>
                      {live ? (
                        <Button size="sm" variant="secondary" icon={Square} onClick={() => api.stopManaged(live.id).then(reloadRuns, (e) => toast("error", toOrbitError(e).message))}>
                          Stop
                        </Button>
                      ) : (
                        <Button size="sm" variant="outline" icon={Play} disabled={!c.command} onClick={() => void start(p, c.label, c.command)}>
                          Run
                        </Button>
                      )}
                    </div>
                  );
                })}
              </div>
            </Card>
          ))
        )}
      </div>

      <Card className="flex min-h-0 flex-col overflow-hidden">
        <CardHeader icon={SquareTerminal} title="Runs" />
        {runs.length === 0 ? (
          <EmptyState icon={Play} title="Nothing running" body="Run a project command to see its live output here." />
        ) : (
          <>
            <div className="flex gap-1.5 overflow-x-auto border-b border-line px-4 pb-2">
              {runs.map((r) => (
                <button
                  key={r.id}
                  onClick={() => setSelectedRun(r.id)}
                  className={cx("flex shrink-0 items-center gap-2 rounded-md border px-2.5 py-1 text-xs", active?.id === r.id ? "border-accent/50 bg-accent-soft text-fg" : "border-line text-fg-muted hover:text-fg")}
                >
                  <span className={cx("size-1.5 rounded-full", r.status === "running" ? "bg-accent" : r.status === "failed_to_start" ? "bg-critical" : "bg-fg-subtle")} />
                  {r.label}
                </button>
              ))}
            </div>
            {active && <RunConsole run={active} onChanged={reloadRuns} />}
          </>
        )}
      </Card>

      <ProjectDialog project={editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); void projects.reload(); }} />
      <ConfirmDialog
        open={!!deleting}
        onClose={() => setDeleting(null)}
        danger
        title={`Remove ${deleting?.name}?`}
        confirmLabel="Remove project"
        onConfirm={async () => {
          if (!deleting?.id) return;
          await api.deleteProject(deleting.id).catch((e) => toast("error", toOrbitError(e).message));
          setDeleting(null);
          await projects.reload();
        }}
      >
        This only removes the project from ORBIT. Nothing in <span className="font-mono">{deleting?.directory}</span> is touched.
      </ConfirmDialog>
    </div>
  );
}

function RunConsole({ run, onChanged }: { run: RunInfo; onChanged: () => Promise<void> }) {
  const [lines, setLines] = useState<OutputLine[]>([]);
  const toast = useToast();
  const box = useRef<HTMLDivElement>(null);
  const stick = useRef(true);

  useEffect(() => {
    let alive = true;
    setLines([]);
    api.managedOutput(run.id).then((l) => alive && setLines(l), () => {});
    return () => {
      alive = false;
    };
  }, [run.id]);
  useEvent<{ runId: string; line: OutputLine }>("managed://output", (p) => {
    if (p.runId !== run.id) return;
    setLines((ls) => (ls.length && ls[ls.length - 1].seq >= p.line.seq ? ls : [...ls.slice(-1999), p.line]));
  });
  useEffect(() => {
    if (stick.current && box.current) box.current.scrollTop = box.current.scrollHeight;
  }, [lines]);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex flex-wrap items-center gap-2 px-4 py-2 text-xs text-fg-muted">
        <code className="min-w-0 flex-1 truncate">
          {run.program} {run.args.join(" ")}
        </code>
        {run.pid && <span className="tabular">PID {run.pid}</span>}
        <span>Started {relativeTime(run.startedAt)}</span>
        {run.status === "running" ? (
          <Button size="sm" variant="secondary" icon={Square} onClick={() => api.stopManaged(run.id).then(onChanged, (e) => toast("error", toOrbitError(e).message))}>
            Stop
          </Button>
        ) : (
          <>
            <Badge tone={run.status === "exited" && run.exitCode === 0 ? "accent" : run.status === "stopped" ? "neutral" : "critical"}>
              {run.status === "failed_to_start" ? "Failed to start" : run.status === "stopped" ? "Stopped" : `Exited ${run.exitCode ?? ""}`}
            </Badge>
            <Button size="sm" variant="ghost" icon={X} onClick={() => api.removeManaged(run.id).then(onChanged)}>
              Dismiss
            </Button>
          </>
        )}
      </div>
      <div
        ref={box}
        onScroll={(e) => {
          const el = e.currentTarget;
          stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
        }}
        className="selectable min-h-0 flex-1 overflow-auto bg-bg-sunken px-4 py-3 font-mono text-[12px] leading-5"
        role="log"
        aria-label={`Output of ${run.label}`}
      >
        {lines.length === 0 ? (
          <span className="text-fg-subtle">Waiting for output…</span>
        ) : (
          lines.map((l) => (
            <div key={l.seq} className={cx("break-all whitespace-pre-wrap", l.stream === "stderr" ? "text-high" : l.stream === "system" ? "text-info" : "text-fg")}>
              <span className="mr-2 text-fg-subtle select-none">{formatTime(l.ts)}</span>
              {l.text}
            </div>
          ))
        )}
      </div>
    </div>
  );
}

function ProjectDialog({ project, onClose, onSaved }: { project: Project | null; onClose: () => void; onSaved: () => void }) {
  const [draft, setDraft] = useState<Project | null>(project);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    setDraft(project);
    setError(null);
  }, [project]);
  if (!draft) return null;
  const upd = (patch: Partial<Project>) => setDraft({ ...draft, ...patch });

  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      await api.saveProject({ ...draft, commands: draft.commands.filter((c) => c.command.trim()) });
      onSaved();
    } catch (e) {
      setError(toOrbitError(e).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open={!!project}
      onClose={onClose}
      title={draft.id ? "Edit project" : "Add project"}
      width={600}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" busy={busy} onClick={() => void save()} disabled={!draft.name.trim() || !draft.directory}>
            Save project
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <label className="block">
          <span className="mb-1 block text-xs text-fg-muted">Name</span>
          <TextInput value={draft.name} onChange={(e) => upd({ name: e.target.value })} placeholder="My web app" className="w-full" autoFocus />
        </label>
        <div>
          <span className="mb-1 block text-xs text-fg-muted">Folder</span>
          <div className="flex gap-2">
            <TextInput value={draft.directory} readOnly placeholder="Choose a folder…" className="flex-1 font-mono text-xs" aria-label="Project folder" />
            <Button icon={FolderOpen} onClick={() => api.pickDirectory().then((d) => d && upd({ directory: d, name: draft.name || d.split(/[\\/]/).pop() || "" }))}>
              Browse
            </Button>
          </div>
        </div>
        <Select
          label="Profile"
          value={draft.profile}
          onChange={(e) => {
            const profile = e.target.value as ProjectProfile;
            upd({ profile, commands: draft.commands.some((c) => c.command.trim()) && draft.id ? draft.commands : PROFILE_TEMPLATES[profile] });
          }}
        >
          <option value="frontend">Frontend</option>
          <option value="backend">Backend</option>
          <option value="full-stack">Full-stack</option>
          <option value="lab">Data / lab</option>
          <option value="custom">Custom</option>
        </Select>
        <div>
          <span className="mb-1 block text-xs text-fg-muted">Commands</span>
          <div className="space-y-2">
            {draft.commands.map((c, i) => (
              <div key={i} className="flex gap-2">
                <TextInput value={c.label} onChange={(e) => upd({ commands: draft.commands.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)) })} placeholder="Label" className="w-32" aria-label="Command label" />
                <TextInput value={c.command} onChange={(e) => upd({ commands: draft.commands.map((x, j) => (j === i ? { ...x, command: e.target.value } : x)) })} placeholder="npm run dev" className="flex-1 font-mono text-xs" aria-label="Command line" />
                <Button variant="ghost" icon={Trash2} aria-label="Remove command" onClick={() => upd({ commands: draft.commands.filter((_, j) => j !== i) })} />
              </div>
            ))}
            {draft.commands.length < 20 && (
              <Button size="sm" variant="ghost" icon={Plus} onClick={() => upd({ commands: [...draft.commands, { label: "", command: "" }] })}>
                Add command
              </Button>
            )}
          </div>
        </div>
        <Callout tone="info" title="How commands run">
          Commands start directly, without a shell, in the project folder. Pipes, redirects and <code>&amp;&amp;</code> are not supported. Put multi-step logic in an npm script or a batch file instead.
        </Callout>
        {error && <Callout tone="critical" title="Couldn't save">{error}</Callout>}
      </div>
    </Dialog>
  );
}
