// Gaming: what's costing frames right now, a session boost (Windows power mode, restored after),
// background apps to close (only on your click), a ping test, and a report after you play.
import { AlertTriangle, CheckCircle2, Cpu, Gamepad2, Info, Network, Play, Rocket, Square, X } from "lucide-react";
import { useState } from "react";
import { api } from "@/shared/api";
import { formatBytes, formatTime } from "@/shared/format";
import { useAsync, useTick } from "@/shared/hooks";
import { ConfirmDialog, useToast } from "@/shared/overlays";
import { Page } from "@/shared/Page";
import type { GameReport, PingResult, ProgramGroup } from "@/shared/types";
import { Badge, Button, Card, CardHeader, ErrorState, LoadingBlock, PageHeader, Select, Stat, TextInput, cx } from "@/shared/ui";

const TARGETS = [
  ["1.1.1.1", "Cloudflare (nearest)"],
  ["8.8.8.8", "Google (nearest)"],
  ["custom", "A game server…"],
] as const;

export default function GamingPage() {
  const toast = useToast();
  const st = useAsync(() => api.gameStatus(), [], 10_000);
  const [boost, setBoost] = useState(true);
  const [busy, setBusy] = useState(false);
  const [report, setReport] = useState<GameReport | null>(null);
  const s = st.data;
  useTick(s?.session ? 1000 : 3_600_000);

  const startSession = async () => {
    setBusy(true);
    try {
      await api.gameStart(boost);
      setReport(null);
      await st.reload();
      toast("success", boost ? "Session started. Power mode: Best performance." : "Session started.");
    } catch (e) {
      toast("error", e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  const endSession = async () => {
    setBusy(true);
    try {
      setReport(await api.gameEnd());
      await st.reload();
    } finally {
      setBusy(false);
    }
  };

  const elapsed = s?.session ? Math.floor((Date.now() - Date.parse(s.session.startedAt)) / 1000) : 0;

  return (
    <Page>
      <PageHeader
        icon={Gamepad2}
        title="Gaming"
        description="Find what costs frames, then play."
        actions={s?.playing ? <Badge tone="accent">Playing {s.playing}</Badge> : undefined}
      />
      {st.error && !s ? (
        <ErrorState error={st.error} onRetry={st.reload} />
      ) : !s ? (
        <LoadingBlock rows={4} />
      ) : (
        <div className="space-y-4">
          <Card className="overflow-hidden">
            <div className="flex flex-wrap items-center gap-5 bg-[radial-gradient(ellipse_at_left,rgba(52,211,153,0.15),transparent_60%)] p-5">
              <div className="grid size-14 place-items-center rounded-2xl bg-accent/15 text-accent">
                <Rocket className="size-7" />
              </div>
              <div className="min-w-0 flex-1">
                {s.session ? (
                  <>
                    <div className="font-display text-lg font-semibold text-fg">Session running{s.session.game ? `: ${s.session.game}` : ""}</div>
                    <div className="tabular text-sm text-fg-muted">
                      {Math.floor(elapsed / 60)}:{String(elapsed % 60).padStart(2, "0")} {s.session.boosted && "· Best performance on; restored when you end"}
                    </div>
                  </>
                ) : (
                  <>
                    <div className="font-display text-lg font-semibold text-fg">Game session</div>
                    <label className="mt-1 flex items-center gap-2 text-sm text-fg-muted">
                      <input type="checkbox" checked={boost} onChange={(e) => setBoost(e.target.checked)} className="accent-[var(--color-accent)]" />
                      Boost: switch Windows to Best performance while I play, then back
                    </label>
                  </>
                )}
              </div>
              {s.session ? (
                <Button icon={Square} busy={busy} onClick={() => void endSession()}>
                  End session
                </Button>
              ) : (
                <Button variant="primary" icon={Play} busy={busy} onClick={() => void startSession()}>
                  Start session
                </Button>
              )}
            </div>
          </Card>

          {(report ?? (!s.session ? s.lastReport : null)) && <Report r={(report ?? s.lastReport)!} />}

          <div className="grid gap-4 xl:grid-cols-2">
            <Card>
              <CardHeader icon={CheckCircle2} title="Checks" subtitle="Things that cost frames or add lag." />
              <ul className="divide-y divide-line px-2 pb-2">
                {s.checks.map((c) => (
                  <li key={c.id} className="flex items-start gap-3 px-3 py-2.5">
                    {c.state === "good" ? <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-accent" /> : c.state === "warn" ? <AlertTriangle className="mt-0.5 size-4 shrink-0 text-medium" /> : <Info className="mt-0.5 size-4 shrink-0 text-info" />}
                    <div className="min-w-0 flex-1">
                      <div className="text-[13px] font-medium text-fg">{c.label}</div>
                      <div className="text-xs text-fg-muted">{c.detail}</div>
                    </div>
                    {c.fix && c.state !== "good" && (
                      <Button size="sm" variant="ghost" onClick={() => void api.openSystemTool(c.fix!)}>
                        Open setting
                      </Button>
                    )}
                  </li>
                ))}
              </ul>
            </Card>
            <Hogs playing={s.playing} />
          </div>
          <PingCard />
        </div>
      )}
    </Page>
  );
}

/** Background apps using CPU or memory, biggest first. Ending one always asks first. */
function Hogs({ playing }: { playing: string | null }) {
  const toast = useToast();
  const list = useAsync(() => api.programs(), [], 5000);
  const [ask, setAsk] = useState<ProgramGroup | null>(null);
  const groups = (list.data?.groups ?? [])
    .filter((g) => g.kind !== "windows" && !g.protected && g.name !== playing && !/orbit|electron/i.test(g.exeName))
    .map((g) => ({ g, score: (g.cpuPercent ?? 0) * 4 + g.memoryBytes / 2 ** 28 }))
    .filter((x) => (x.g.cpuPercent ?? 0) >= 1 || x.g.memoryBytes >= 300 * 2 ** 20)
    .sort((a, b) => b.score - a.score)
    .slice(0, 8);

  const endGroup = async (g: ProgramGroup) => {
    let ok = 0;
    for (const p of g.processes.filter((p) => !p.protected)) {
      try {
        await api.terminateProcess(p.pid, p.name, "programs");
        ok++;
      } catch {
        /* already gone or refused */
      }
    }
    toast(ok ? "success" : "error", ok ? `Closed ${g.name}` : `Couldn't close ${g.name}`);
    void list.reload();
  };

  return (
    <Card>
      <CardHeader icon={Cpu} title="Using your PC in the background" subtitle="Close what you don't need while you play." />
      {!list.data ? (
        <LoadingBlock rows={3} />
      ) : (
        <ul className="divide-y divide-line px-2 pb-2">
          {groups.map(({ g }) => (
            <li key={g.key} className="flex items-center gap-3 px-3 py-2">
              <span className="min-w-0 flex-1 truncate text-[13px] text-fg" title={g.exePath ?? g.exeName}>
                {g.name}
                {g.kind === "background" && <span className="ml-2 text-[11px] text-fg-subtle">background</span>}
              </span>
              <span className="tabular w-14 text-right text-xs text-fg-muted">{g.cpuPercent != null ? `${g.cpuPercent.toFixed(0)}%` : "–"}</span>
              <span className="tabular w-20 text-right text-xs text-fg-muted">{formatBytes(g.memoryBytes)}</span>
              <Button size="sm" variant="ghost" icon={X} onClick={() => setAsk(g)}>
                End
              </Button>
            </li>
          ))}
          {!groups.length && <li className="px-3 py-6 text-center text-xs text-fg-subtle">Nothing heavy running in the background.</li>}
        </ul>
      )}
      <ConfirmDialog open={!!ask} onClose={() => setAsk(null)} onConfirm={() => { if (ask) void endGroup(ask); }} title={`Close ${ask?.name ?? ""}?`} confirmLabel="Close it">
        Unsaved work in {ask?.name} is lost. Windows may restart some background apps by itself.
      </ConfirmDialog>
    </Card>
  );
}

function PingCard() {
  const [pick, setPick] = useState<string>("1.1.1.1");
  const [custom, setCustom] = useState("");
  const [busy, setBusy] = useState(false);
  const [r, setR] = useState<PingResult | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const target = pick === "custom" ? custom.trim() : pick;
  const run = async () => {
    setBusy(true);
    setErr(null);
    try {
      setR(await api.gamePing(target, 20));
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  const verdict = !r || r.avgMs == null ? null : r.lossPct >= 5 || r.avgMs > 120 || (r.jitterMs ?? 0) > 30 ? ["Laggy", "critical"] : r.avgMs > 60 || (r.jitterMs ?? 0) > 12 ? ["Playable", "medium"] : ["Great", "accent"];

  return (
    <Card>
      <CardHeader icon={Network} title="Ping test" subtitle="20 pings. Sent only when you click Test." />
      <div className="flex flex-wrap items-end gap-3 px-5 pb-4">
        <Select label="Server" value={pick} onChange={(e) => setPick(e.target.value)} className="w-56">
          {TARGETS.map(([v, l]) => (
            <option key={v} value={v}>
              {l}
            </option>
          ))}
        </Select>
        {pick === "custom" && <TextInput value={custom} onChange={(e) => setCustom(e.target.value)} placeholder="e.g. 185.40.64.65 or a host name" className="w-72" aria-label="Server address" />}
        <Button busy={busy} disabled={!target} onClick={() => void run()}>
          {busy ? "Testing…" : "Test"}
        </Button>
        {err && <span className="text-xs text-critical">{err}</span>}
      </div>
      {r && (
        <div className="grid grid-cols-2 gap-5 border-t border-line px-5 py-4 sm:grid-cols-5">
          <Stat label="Average" value={r.avgMs != null ? `${r.avgMs} ms` : "–"} tone="accent" />
          <Stat label="Jitter" value={r.jitterMs != null ? `${r.jitterMs} ms` : "–"} />
          <Stat label="Best / worst" value={r.minMs != null ? `${r.minMs} / ${r.maxMs} ms` : "–"} />
          <Stat label="Lost" value={`${r.lossPct}%`} tone={r.lossPct ? "critical" : "neutral"} />
          <div className="flex items-center">{verdict && <Badge tone={verdict[1] as "critical" | "medium" | "accent"}>{verdict[0]}</Badge>}</div>
        </div>
      )}
    </Card>
  );
}

function Report({ r }: { r: GameReport }) {
  return (
    <Card>
      <CardHeader icon={Gamepad2} title={`Last session${r.game ? `: ${r.game}` : ""}`} subtitle={`${formatTime(r.startedAt)}–${formatTime(r.endedAt)} · ${r.minutes} min`} />
      <div className="grid grid-cols-2 gap-5 px-5 pb-4 sm:grid-cols-5">
        <Stat label="CPU average" value={r.cpuAvg != null ? `${Math.round(r.cpuAvg)}%` : "–"} sub={r.cpuMax != null ? `peak ${Math.round(r.cpuMax)}%` : undefined} />
        <Stat label="Memory peak" value={r.memMax != null ? `${Math.round(r.memMax)}%` : "–"} />
        <Stat label="Power" value={r.wattsAvg != null ? `${r.wattsAvg} W` : "–"} />
        <Stat label="Battery used" value={r.batteryUsed != null ? `${r.batteryUsed}%` : "–"} />
        <Stat label="Interruptions" value={String(r.interruptions.length)} />
      </div>
      {(r.busiest.length > 0 || r.interruptions.length > 0) && (
        <div className={cx("grid gap-4 border-t border-line px-5 py-4 text-xs", r.interruptions.length ? "md:grid-cols-2" : "")}>
          {r.busiest.length > 0 && (
            <div>
              <div className="mb-1.5 font-medium text-fg-muted">Busiest programs</div>
              {r.busiest.map((b) => (
                <div key={b.name} className="flex justify-between py-0.5 text-fg">
                  <span>{b.name}</span>
                  <span className="tabular text-fg-muted">{b.cpu} s CPU</span>
                </div>
              ))}
            </div>
          )}
          {r.interruptions.length > 0 && (
            <div>
              <div className="mb-1.5 font-medium text-fg-muted">What happened</div>
              {r.interruptions.map((e, i) => (
                <div key={i} className="py-0.5 text-fg">
                  <span className="tabular mr-2 text-fg-subtle">{formatTime(e.at)}</span>
                  {e.title}
                </div>
              ))}
            </div>
          )}
        </div>
      )}
      {r.minutes < 2 && <p className="px-5 pb-4 text-xs text-fg-subtle">Short session: numbers come from once-a-minute history.</p>}
    </Card>
  );
}
