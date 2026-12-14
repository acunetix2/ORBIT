import { BarChart3, Bookmark, BookmarkCheck, BookOpen, Clock, X, EyeOff, Info, FileText, FileUp, Layers, ListTree, Lock, Pause, Play, ScrollText, Trash2, TriangleAlert } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api } from "@/shared/api";
import { DataTable } from "@/shared/DataTable";
import { formatBytes, formatDateTime } from "@/shared/format";
import { useAsync, useDebounced } from "@/shared/hooks";
import { toOrbitError, type OrbitError } from "@/shared/ipc";
import { Dialog, DetailPanel, ExportMenu, useToast } from "@/shared/overlays";
import { Page } from "@/shared/Page";
import { RowActions } from "@/shared/ProcessPanel";
import type { PickedFile } from "@/shared/types";
import { Badge, Button, Callout, Card, EmptyState, ErrorState, LoadingBlock, PageHeader, SearchInput, Select, Stat, Tabs, cx } from "@/shared/ui";
import { AdminButton } from "@/shared/Elevation";
import { explain } from "./explain";
import { LogDashboard, Timeline, type Range } from "./LogCharts";
import { detectSensitive, detectSpikes, fromWinEvents, groupEntries, levelRank, parseText, redact, relatedEntries, type Level, type LogEntry } from "./parser";

type Source = { kind: "windows"; channel: string } | { kind: "file"; file: PickedFile };
type View = "entries" | "charts" | "groups" | "bookmarks";

const LEVELS: Level[] = ["critical", "error", "warning", "info", "debug", "unknown"];
const LEVEL_TONE: Record<Level, "critical" | "high" | "medium" | "info" | "neutral"> = { critical: "critical", error: "high", warning: "medium", info: "info", debug: "neutral", unknown: "neutral" };
const CHANNELS = [
  { id: "System", label: "System", note: "Drivers, services, power and hardware." },
  { id: "Application", label: "Application", note: "App crashes, hangs and app-specific events." },
  { id: "Setup", label: "Setup", note: "Windows updates and installations." },
  { id: "Security", label: "Security", note: "Sign-ins and audit events. Needs administrator rights." },
];
const MAX_FILE_BYTES = 50 * 1024 * 1024;

function LevelBadge({ level }: { level: Level }) {
  return <Badge tone={LEVEL_TONE[level]}>{level === "unknown" ? "—" : level[0].toUpperCase() + level.slice(1)}</Badge>;
}

export default function LogAnalyzerPage() {
  const toast = useToast();
  const [source, setSource] = useState<Source>({ kind: "windows", channel: "System" });
  const [entries, setEntries] = useState<LogEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<OrbitError | null>(null);
  const [view, setView] = useState<View>("entries");
  const [query, setQuery] = useState("");
  const q = useDebounced(query.trim().toLowerCase(), 250);
  const [levels, setLevels] = useState<Set<Level>>(new Set(LEVELS));
  const [sel, setSel] = useState<LogEntry | null>(null);
  const [redacted, setRedacted] = useState(false);
  const [sensitive, setSensitive] = useState<{ file: PickedFile; found: string[]; text: string; nextOffset: number } | null>(null);
  const [preImport, setPreImport] = useState(false);
  const [tailing, setTailing] = useState(false);
  const fileState = useRef<{ path: string; offset: number; line: number } | null>(null);
  const bookmarks = useAsync(() => api.logBookmarks(), []);
  const [range, setRange] = useState<Range | null>(null);
  const snap = useAsync(() => api.systemSnapshot(), []);

  // ---- Windows Event Log
  const loadWindows = useCallback(async (channel: string) => {
    setLoading(true);
    setError(null);
    setSel(null);
    setRange(null);
    setTailing(false);
    fileState.current = null;
    try {
      const evs = await api.windowsEvents(channel, 2000);
      setEntries(fromWinEvents(evs));
      setRedacted(false);
    } catch (e) {
      setEntries([]);
      setError(toOrbitError(e));
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => {
    if (source.kind === "windows") void loadWindows(source.channel);
  }, [source, loadWindows]);

  // ---- Files: read in chunks (line-aligned), check for secrets before showing anything.
  const importFile = async () => {
    setPreImport(false);
    const file = await api.pickLogFile().catch((e) => (toast("error", toOrbitError(e).message), null));
    if (!file) return;
    setLoading(true);
    setError(null);
    try {
      let offset = 0;
      let text = "";
      while (offset < Math.min(file.sizeBytes, MAX_FILE_BYTES)) {
        const c = await api.readLogFile(file.path, offset);
        text += c.text;
        if (c.nextOffset <= offset || c.eof) {
          offset = c.nextOffset;
          break;
        }
        offset = c.nextOffset;
      }
      const found = detectSensitive(text);
      if (found.length) setSensitive({ file, found, text, nextOffset: offset });
      else showFile(file, text, offset, false);
    } catch (e) {
      setError(toOrbitError(e));
    } finally {
      setLoading(false);
    }
  };
  const showFile = (file: PickedFile, text: string, offset: number, redact_: boolean) => {
    const parsed = parseText(redact_ ? redact(text) : text);
    setEntries(parsed);
    setRedacted(redact_);
    setSource({ kind: "file", file });
    setRange(null);
    fileState.current = { path: file.path, offset, line: text.split("\n").length };
    setSel(null);
    setSensitive(null);
    if (file.sizeBytes > MAX_FILE_BYTES) toast("info", `Showing the first ${formatBytes(MAX_FILE_BYTES)} of ${formatBytes(file.sizeBytes)}.`);
  };

  // ---- Tail: poll for appended lines (only for files ORBIT was given by the picker).
  useEffect(() => {
    if (!tailing || source.kind !== "file") return;
    const t = window.setInterval(async () => {
      const st = fileState.current;
      if (!st) return;
      try {
        const c = await api.readLogFile(st.path, st.offset);
        if (!c.text) return;
        st.offset = c.nextOffset;
        setEntries((prev) => {
          const more = parseText(redacted ? redact(c.text) : c.text, st.line, prev.length);
          st.line += c.text.split("\n").length - 1;
          return [...prev, ...more].slice(-200_000);
        });
      } catch {
        setTailing(false);
      }
    }, 2000);
    return () => window.clearInterval(t);
  }, [tailing, source, redacted]);

  // Level and search filters apply everywhere; the time range (picked on a chart) narrows the lists.
  const base = useMemo(
    () => entries.filter((e) => levels.has(e.level) && (!q || e.message.toLowerCase().includes(q) || e.source?.toLowerCase().includes(q) || e.eventId === q)),
    [entries, levels, q],
  );
  const filtered = useMemo(() => {
    if (!range) return base;
    return base.filter((e) => {
      const t = e.ts ? Date.parse(e.ts) : NaN;
      return t >= range[0] && t < range[1];
    });
  }, [base, range]);
  const groups = useMemo(() => groupEntries(filtered), [filtered]);
  const spikes = useMemo(() => detectSpikes(entries).spikes, [entries]);
  const count = (l: Level) => entries.filter((e) => e.level === l).length;
  const sourceLabel = source.kind === "windows" ? `Windows ${source.channel} log` : source.file.name;

  const bookmark = async (e: LogEntry) => {
    try {
      await api.bookmarkLog({ source: sourceLabel, ts: e.ts, severity: e.level, provider: e.source, eventId: e.eventId, message: e.message.slice(0, 4000), raw: e.raw.slice(0, 8000) });
      toast("success", "Bookmarked.");
      void bookmarks.reload();
    } catch (x) {
      toast("error", toOrbitError(x).message);
    }
  };

  return (
    <Page scroll={view === "charts"} aside={sel && <EntryPanel entry={sel} all={entries} onClose={() => setSel(null)} onBookmark={bookmark} onPick={setSel} />}>
      <PageHeader
        icon={FileText}
        title="Log Analyzer"
        description="Find recurring errors in logs."
        meta={
          <>
            <span>Source: {sourceLabel}</span>
            {redacted && <Badge tone="violet" icon={EyeOff}>Secrets redacted</Badge>}
          </>
        }
        actions={
          <>
            <Select label="Windows log" value={source.kind === "windows" ? source.channel : ""} onChange={(e) => setSource({ kind: "windows", channel: e.target.value })}>
              {source.kind === "file" && <option value="">Choose…</option>}
              {CHANNELS.map((c) => (
                <option key={c.id} value={c.id}>{c.label}</option>
              ))}
            </Select>
            <Button icon={FileUp} onClick={() => setPreImport(true)}>Open log file…</Button>
            {source.kind === "file" && (
              <Button icon={tailing ? Pause : Play} variant={tailing ? "outline" : "secondary"} onClick={() => setTailing((t) => !t)}>
                {tailing ? "Stop following" : "Follow new lines"}
              </Button>
            )}
            <ExportMenu
              baseName="orbit-log-entries"
              title={`ORBIT log analysis: ${sourceLabel}`}
              notes={redacted ? "Values that looked like secrets were redacted." : undefined}
              disabled={!filtered.length}
              getRows={() => filtered.slice(0, 50_000).map((e) => ({ time: e.ts ?? e.tsRaw, level: e.level, source: e.source, eventId: e.eventId, message: e.message }))}
            />
          </>
        }
      />

      <div className="mb-3 grid grid-cols-5 gap-3">
        <Stat label="Entries" value={entries.length} />
        <Stat label="Critical" value={count("critical")} tone={count("critical") ? "critical" : "neutral"} />
        <Stat label="Errors" value={count("error")} tone={count("error") ? "high" : "neutral"} />
        <Stat label="Warnings" value={count("warning")} tone={count("warning") ? "medium" : "neutral"} />
        <Stat label="Distinct messages" value={groups.length} tone="info" />
      </div>

      {spikes.length > 0 && (
        <div className="mb-3">
          <Callout tone="high" icon={TriangleAlert} title={`${spikes.length} burst${spikes.length > 1 ? "s" : ""} of errors detected`}>
            {spikes.slice(0, 3).map((s) => `${formatDateTime(s.start)}: ${s.count} errors (typical ${s.baseline.toFixed(1)})`).join(" · ")}. Bursts are periods with far more errors than usual for this log.
          </Callout>
        </div>
      )}

      <div className="mb-3 flex flex-wrap items-center gap-3">
        <Tabs value={view} onChange={setView} tabs={[{ id: "entries", label: "Entries", count: filtered.length }, { id: "charts", label: "Charts" }, { id: "groups", label: "Grouped", count: groups.length }, { id: "bookmarks", label: "Bookmarks", count: bookmarks.data?.length }]} />
        <div className="flex items-center gap-1" role="group" aria-label="Filter by level">
          {LEVELS.filter((l) => l !== "unknown" || count("unknown")).map((l) => (
            <button
              key={l}
              aria-pressed={levels.has(l)}
              onClick={() => setLevels((s) => { const n = new Set(s); if (n.has(l)) n.delete(l); else n.add(l); return n; })}
              className={cx("rounded-md border px-2 py-1 text-xs capitalize", levels.has(l) ? "border-line-strong bg-panel-2 text-fg" : "border-line text-fg-subtle line-through")}
            >
              {l === "unknown" ? "No level" : l} <span className="tabular text-fg-subtle">{count(l)}</span>
            </button>
          ))}
        </div>
        {range && (
          <button onClick={() => setRange(null)} className="ml-auto inline-flex items-center gap-1.5 rounded-md border border-accent/40 bg-accent-soft px-2 py-1 text-xs text-fg hover:border-accent" title="Clear the time filter">
            <Clock className="size-3.5 text-accent" aria-hidden />
            {formatDateTime(new Date(range[0]).toISOString())} – {formatDateTime(new Date(range[1]).toISOString())}
            <X className="size-3.5 text-fg-subtle" aria-label="Clear" />
          </button>
        )}
        <SearchInput value={query} onChange={setQuery} placeholder="Search messages, source, event ID…" className={cx("w-72", !range && "ml-auto")} />
      </div>

      {(view === "entries" || view === "groups") && !loading && !error && base.length > 1 && (
        <Card className="mb-3 px-4 py-3">
          <Timeline entries={base} range={range} onRange={setRange} height={64} compact />
        </Card>
      )}

      <Card className={view === "charts" ? undefined : "flex min-h-0 flex-1 flex-col overflow-hidden"}>
        {view === "bookmarks" ? (
          <BookmarksView state={bookmarks} />
        ) : view === "charts" && !loading && !error ? (
          base.length ? (
            <LogDashboard entries={base} range={range} onRange={(r) => { setRange(r); if (r) setView("entries"); }} onSearch={(s) => setQuery(s)} />
          ) : (
            <EmptyState icon={BarChart3} title="Nothing to chart" body="Load a log, or loosen the level and search filters." />
          )
        ) : loading ? (
          <div className="p-5"><LoadingBlock rows={8} label="Reading log…" /></div>
        ) : error ? (
          source.kind === "windows" && source.channel === "Security" && error.kind === "permission_denied" ? (
            <EmptyState
              icon={Lock}
              title="The Security log needs administrator rights"
              body="Windows only lets administrators read sign-in and audit events. ORBIT is running with standard rights. Restart it as administrator to read this log; Windows will ask you to approve."
              action={<AdminButton elevated={snap.data?.elevated} variant="primary" />}
            />
          ) : (
            <ErrorState error={error} onRetry={() => source.kind === "windows" && void loadWindows(source.channel)} />
          )
        ) : view === "entries" ? (
          <DataTable<LogEntry>
            rows={filtered}
            rowKey={(e) => String(e.idx)}
            selectedKey={sel ? String(sel.idx) : null}
            onRowClick={setSel}
            initialSort={source.kind === "windows" ? { id: "ts", dir: "desc" } : undefined}
            columns={[
              { id: "ts", header: "Time", width: "160px", sort: (e) => e.ts ?? "", cell: (e) => <span className="tabular text-xs text-fg-muted">{e.ts ? formatDateTime(e.ts) : e.line != null ? `line ${e.line}` : "—"}</span> },
              { id: "level", header: "Level", width: "96px", sort: (e) => -levelRank(e.level), cell: (e) => <LevelBadge level={e.level} /> },
              { id: "source", header: "Source", width: "minmax(120px,0.7fr)", sort: (e) => e.source ?? "", cell: (e) => <span className="text-fg-muted">{e.source ?? "—"}{e.eventId ? <span className="text-fg-subtle"> · {e.eventId}</span> : null}</span> },
              { id: "msg", header: "Message", width: "minmax(300px,3fr)", cell: (e) => <span className="font-mono text-xs">{e.message}</span> },
              {
                id: "actions",
                header: "",
                width: "72px",
                align: "right",
                cell: (e) => (
                  <RowActions
                    actions={[
                      { icon: BookOpen, label: "Explain", onClick: () => setSel(e) },
                      { icon: Bookmark, label: "Bookmark", onClick: () => void bookmark(e) },
                    ]}
                  />
                ),
              },
            ]}
            empty={<EmptyState icon={ScrollText} title={entries.length ? "No entries match the filters" : "No entries"} body={entries.length ? undefined : "This log is empty or couldn't be parsed."} />}
          />
        ) : (
          <DataTable
            rows={groups}
            rowKey={(g) => g.signature}
            onRowClick={(g) => setSel(entries[g.sampleIdx] ?? null)}
            initialSort={{ id: "count", dir: "desc" }}
            columns={[
              { id: "count", header: "Count", width: "80px", align: "right", sort: (g) => g.count, cell: (g) => <span className="tabular font-semibold">{g.count}</span> },
              { id: "level", header: "Level", width: "96px", sort: (g) => -levelRank(g.level), cell: (g) => <LevelBadge level={g.level} /> },
              { id: "msg", header: "Message pattern", width: "minmax(300px,3fr)", cell: (g) => <span className="font-mono text-xs">{entries[g.sampleIdx]?.message ?? g.signature}</span> },
              { id: "last", header: "Last seen", width: "160px", sort: (g) => g.last ?? "", cell: (g) => <span className="text-xs text-fg-muted">{g.last ? formatDateTime(g.last) : "—"}</span> },
              { id: "why", header: "", width: "36px", cell: (g) => (entries[g.sampleIdx] && explain(entries[g.sampleIdx]) ? <span title="An explanation is available"><BookOpen className="size-4 text-accent" aria-label="Explanation available" /></span> : null) },
            ]}
            empty={<EmptyState icon={Layers} title="Nothing to group" />}
          />
        )}
      </Card>

      <Dialog
        open={preImport}
        onClose={() => setPreImport(false)}
        title="Before you open a log file"
        footer={
          <>
            <Button variant="ghost" onClick={() => setPreImport(false)}>Cancel</Button>
            <Button variant="primary" icon={FileUp} onClick={() => void importFile()}>Choose file</Button>
          </>
        }
      >
        <div className="space-y-3 text-[13px]">
          <p>Log files often contain passwords, tokens, email addresses or customer data.</p>
          <ul className="list-disc space-y-1 pl-5 text-fg-muted">
            <li>The file is read on this PC only and is never uploaded.</li>
            <li>ORBIT checks it for things that look like secrets before showing it and offers to redact them.</li>
            <li>Only entries you bookmark are saved, to ORBIT's local database.</li>
            <li>Up to {formatBytes(MAX_FILE_BYTES)} is loaded. Text and JSON-lines formats are supported.</li>
          </ul>
        </div>
      </Dialog>

      <Dialog
        open={!!sensitive}
        onClose={() => setSensitive(null)}
        title="This file may contain sensitive data"
        footer={
          sensitive && (
            <>
              <Button variant="ghost" onClick={() => setSensitive(null)}>Don't open</Button>
              <Button onClick={() => showFile(sensitive.file, sensitive.text, sensitive.nextOffset, false)}>Show as is</Button>
              <Button variant="primary" icon={EyeOff} onClick={() => showFile(sensitive.file, sensitive.text, sensitive.nextOffset, true)}>Show redacted</Button>
            </>
          )
        }
      >
        <p className="text-[13px]">
          ORBIT found what looks like: <b>{sensitive?.found.join(", ")}</b>.
        </p>
        <p className="mt-2 text-[13px] text-fg-muted">Redacting replaces matched values with [REDACTED] in what ORBIT displays and exports. The file itself is not changed. Detection is pattern-based and can miss things.</p>
      </Dialog>
    </Page>
  );
}

function EntryPanel({ entry, all, onClose, onBookmark, onPick }: { entry: LogEntry; all: LogEntry[]; onClose: () => void; onBookmark: (e: LogEntry) => void; onPick: (e: LogEntry) => void }) {
  const ex = explain(entry);
  const related = useMemo(() => relatedEntries(all, entry), [all, entry]);
  return (
    <DetailPanel open onClose={onClose} title={entry.source ?? "Log entry"} subtitle={entry.ts ? formatDateTime(entry.ts) : entry.line != null ? `Line ${entry.line}` : undefined}>
      <div className="flex items-center gap-2">
        <LevelBadge level={entry.level} />
        {entry.eventId && <Badge>Event {entry.eventId}</Badge>}
        <Button size="sm" variant="ghost" icon={BookmarkCheck} className="ml-auto" onClick={() => onBookmark(entry)}>Bookmark</Button>
      </div>
      <div>
        <div className="mb-1.5 text-xs font-semibold text-fg-muted uppercase">Evidence (original text)</div>
        <pre className="selectable max-h-60 overflow-auto rounded-md bg-bg-sunken p-3 font-mono text-[11.5px] break-all whitespace-pre-wrap">{entry.raw}</pre>
      </div>
      <div>
        <div className="mb-1.5 flex items-center gap-2 text-xs font-semibold text-fg-muted uppercase">
          Explanation <Badge tone="neutral">Rule-based</Badge>
        </div>
        {ex ? (
          <div className="rounded-lg border border-line bg-panel-2/50 p-3.5">
            <div className="text-[13px] font-medium">{ex.title}</div>
            <p className="mt-1 text-xs text-fg-muted">{ex.meaning}</p>
            <ul className="mt-2 list-disc space-y-1 pl-4 text-xs text-fg-muted">
              {ex.checks.map((c) => <li key={c}>{c}</li>)}
            </ul>
            <p className="mt-2 text-[11px] text-fg-subtle">Describes what this pattern usually means. It can't confirm the cause on your PC.</p>
          </div>
        ) : (
          <p className="text-xs text-fg-subtle">No documented rule matches this entry.</p>
        )}
        <p className="mt-2 flex items-center gap-1.5 text-[11px] text-fg-subtle">
          <Info className="size-3.5" aria-hidden /> AI explanations are optional and not set up. ORBIT never sends logs to an online service.
        </p>
      </div>
      {entry.ts && (
        <div>
          <div className="mb-1.5 flex items-center gap-1.5 text-xs font-semibold text-fg-muted uppercase"><ListTree className="size-3.5" aria-hidden /> Warnings and errors within 1 minute</div>
          {related.length === 0 ? (
            <p className="text-xs text-fg-subtle">None.</p>
          ) : (
            <ul className="space-y-1">
              {related.slice(0, 12).map((r) => (
                <li key={r.idx}>
                  <button onClick={() => onPick(r)} className="flex w-full items-start gap-2 rounded px-1.5 py-1 text-left text-xs hover:bg-panel-2">
                    <LevelBadge level={r.level} />
                    <span className="min-w-0 flex-1 truncate">{r.source ? `${r.source}: ` : ""}{r.message}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </DetailPanel>
  );
}

function BookmarksView({ state }: { state: ReturnType<typeof useAsync<import("@/shared/types").LogBookmark[]>> }) {
  const toast = useToast();
  if (state.error) return <ErrorState error={state.error} onRetry={state.reload} />;
  if (!state.data) return <div className="p-5"><LoadingBlock /></div>;
  return (
    <DataTable
      rows={state.data}
      rowKey={(b) => String(b.id)}
      initialSort={{ id: "at", dir: "desc" }}
      columns={[
        { id: "at", header: "Bookmarked", width: "160px", sort: (b) => b.bookmarkedAt, cell: (b) => <span className="text-xs text-fg-muted">{formatDateTime(b.bookmarkedAt)}</span> },
        { id: "src", header: "Log", width: "minmax(120px,0.8fr)", sort: (b) => b.source ?? "", cell: (b) => <span className="text-fg-muted">{b.source ?? "—"}</span> },
        { id: "lvl", header: "Level", width: "96px", cell: (b) => <LevelBadge level={(b.severity as Level) ?? "unknown"} /> },
        { id: "msg", header: "Message", width: "minmax(300px,3fr)", cell: (b) => <span className="font-mono text-xs">{b.message}</span> },
        {
          id: "actions",
          header: "",
          width: "48px",
          align: "right",
          cell: (b) => <RowActions actions={[{ icon: Trash2, label: "Remove bookmark", danger: true, onClick: () => void api.deleteLogBookmark(b.id).then(state.reload, (e) => toast("error", toOrbitError(e).message)) }]} />,
        },
      ]}
      empty={<EmptyState icon={Bookmark} title="No bookmarks" body="Bookmark entries you want to keep. They're saved locally and survive restarts." />}
    />
  );
}
