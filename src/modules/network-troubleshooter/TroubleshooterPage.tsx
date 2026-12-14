import { CheckCircle2, CircleAlert, CircleDashed, ClipboardCopy, Eraser, Globe, Network, Play, RefreshCcw, RotateCcw, Route, Search, Square, Stethoscope, TriangleAlert, Wifi, Wrench, XCircle } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useSettings } from "@/app-shell/settings";
import { api } from "@/shared/api";
import { formatDateTime, num, relativeTime } from "@/shared/format";
import { useAsync, useEvent } from "@/shared/hooks";
import { toOrbitError } from "@/shared/ipc";
import { ExportMenu, useToast } from "@/shared/overlays";
import { Page } from "@/shared/Page";
import type { DnsTest, FixId, Hop, InterfaceInfo, PingStats, TcpTest } from "@/shared/types";
import { ConfirmDialog } from "@/shared/overlays";
import { Badge, Button, Callout, Loader, Card, CardHeader, ErrorState, KeyValue, LoadingBlock, PageHeader, Tabs, TextInput, cx } from "@/shared/ui";
import { diagnose, overallSeverity, type Evidence, type Finding } from "./diagnosis";

type StepState = "pending" | "running" | "done" | "failed" | "skipped";
interface Step { id: string; label: string; state: StepState; detail?: string }
type Tool = "ping" | "dns" | "tcp" | "trace";

const STEP_ICON: Record<StepState, React.ReactNode> = {
  pending: <CircleDashed className="size-4 text-fg-subtle" />,
  running: <Loader size={16} className="text-info" />,
  done: <CheckCircle2 className="size-4 text-accent" />,
  failed: <XCircle className="size-4 text-critical" />,
  skipped: <CircleDashed className="size-4 text-fg-subtle" />,
};
const FINDING_TONE = { critical: "critical", warning: "medium", info: "info", ok: "accent" } as const;
const FINDING_ICON = { critical: CircleAlert, warning: TriangleAlert, info: CircleDashed, ok: CheckCircle2 } as const;

const pingSummary = (p: PingStats) => `${p.received}/${p.sent} replies, ${num(p.lossPercent, 0)}% loss${p.avgMs != null ? `, avg ${num(p.avgMs)} ms` : ""}${p.jitterMs != null ? `, jitter ${num(p.jitterMs)} ms` : ""}`;

export default function TroubleshooterPage() {
  const { get } = useSettings();
  const targets = get<string[]>("diagnostics.publicTargets", ["1.1.1.1", "8.8.8.8"]);
  const domain = get<string>("diagnostics.dnsTestDomain", "example.com");
  const ifaces = useAsync(() => api.interfaces(), [], 30_000);
  const runs = useAsync(() => api.diagRuns(10), []);
  const toast = useToast();

  const [steps, setSteps] = useState<Step[] | null>(null);
  const [findings, setFindings] = useState<Finding[] | null>(null);
  const [evidence, setEvidence] = useState<Evidence | null>(null);
  const [running, setRunning] = useState(false);
  const [finishedAt, setFinishedAt] = useState<string | null>(null);

  const runAll = async () => {
    setRunning(true);
    setFindings(null);
    const list: Step[] = [
      { id: "iface", label: "Network adapters", state: "pending" },
      { id: "wifi", label: "Wi-Fi signal", state: "pending" },
      { id: "gateway", label: "Router (default gateway)", state: "pending" },
      { id: "dns", label: `DNS lookup of ${domain}`, state: "pending" },
      { id: "internet", label: `Internet reachability (${targets.join(", ")})`, state: "pending" },
      { id: "tcp", label: "HTTPS connection (TCP 443)", state: "pending" },
    ];
    setSteps(list);
    const upd = (id: string, state: StepState, detail?: string) => setSteps((s) => s && s.map((x) => (x.id === id ? { ...x, state, detail } : x)));
    const ev: Evidence = {};
    let runId: string | null = null;
    try {
      runId = await api.diagStartRun(targets.join(","));
    } catch {
      /* history is optional; the checks still run */
    }
    const record = (test: string, target: string | null, outcome: string, metric: unknown, message: string) =>
      runId ? api.diagAddResult({ runId, test, target, outcome, metric, message }).catch(() => {}) : undefined;

    try {
      upd("iface", "running");
      const ifs = await api.interfaces();
      ev.interfaces = ifs;
      const def = ifs.find((i) => i.isDefault && i.isUp);
      upd("iface", def ? "done" : "failed", def ? `${def.friendlyName ?? def.name}: ${def.ipv4[0] ?? def.ipv6[0] ?? "no address"}` : "No active adapter with a default route");
      void record("interfaces", null, def ? "ok" : "fail", { count: ifs.length }, def ? `Default adapter ${def.friendlyName ?? def.name}` : "No default route");

      upd("wifi", "running");
      try {
        const ws = await api.wifiStatus();
        const w = ws.interfaces.find((i) => i.connected) ?? null;
        ev.wifi = w;
        if (w) {
          upd("wifi", w.rssi != null && w.rssi < -75 ? "failed" : "done", `${w.ssid || "Hidden network"}: ${w.signalPercent ?? "?"}%${w.rssi != null ? ` (${w.rssi} dBm)` : ""}, ${w.band ?? ""} channel ${w.channel ?? "?"}, link ${w.receiveMbps ?? "?"} Mbps`);
          void record("wifi", w.ssid, w.rssi != null && w.rssi < -75 ? "warn" : "ok", { signal: w.signalPercent, rssi: w.rssi, band: w.band, channel: w.channel }, `signal ${w.signalPercent}%`);
        } else upd("wifi", "skipped", ws.available ? "Wi-Fi isn't connected (using another adapter)" : ws.reason ?? "No Wi-Fi adapter");
      } catch (e) {
        ev.wifi = null;
        upd("wifi", "skipped", toOrbitError(e).message);
      }

      const gw = def?.gatewayIpv4[0] ?? def?.gatewayIpv6[0];
      if (gw) {
        upd("gateway", "running");
        try {
          ev.gatewayPing = await api.ping(gw, 4);
          upd("gateway", ev.gatewayPing.received ? "done" : "failed", `${gw}: ${pingSummary(ev.gatewayPing)}`);
          void record("gateway_ping", gw, ev.gatewayPing.received ? "ok" : "fail", ev.gatewayPing, pingSummary(ev.gatewayPing));
        } catch (e) {
          ev.gatewayPing = null;
          upd("gateway", "failed", toOrbitError(e).message);
        }
      } else upd("gateway", "skipped", "No gateway configured");

      upd("dns", "running");
      try {
        ev.dns = await api.dnsTest(domain, def?.dnsServers ?? []);
        upd("dns", ev.dns.systemResolverOk ? "done" : "failed", ev.dns.systemResolverOk ? `${ev.dns.systemAddresses.slice(0, 2).join(", ")} in ${ev.dns.systemResolverMs} ms` : ev.dns.systemError ?? "Lookup failed");
        void record("dns", domain, ev.dns.systemResolverOk ? "ok" : "fail", ev.dns, ev.dns.systemError ?? "resolved");
      } catch (e) {
        ev.dns = null;
        upd("dns", "failed", toOrbitError(e).message);
      }

      upd("internet", "running");
      ev.publicPings = [];
      for (const t of targets) {
        try {
          const p = await api.ping(t, 4);
          ev.publicPings.push(p);
          void record("public_ping", t, p.received ? "ok" : "fail", p, pingSummary(p));
        } catch {
          /* recorded as missing evidence */
        }
      }
      const anyReply = ev.publicPings.some((p) => p.received > 0);
      upd("internet", anyReply ? "done" : "failed", ev.publicPings.map((p) => `${p.target}: ${pingSummary(p)}`).join(" · ") || "No results");

      upd("tcp", "running");
      ev.publicTcp = [];
      for (const t of [targets[0], domain].filter(Boolean)) {
        try {
          const r = await api.tcpTest(t, 443);
          ev.publicTcp.push(r);
          void record("tcp_443", t, r.connected ? "ok" : "fail", r, r.connected ? `connected in ${r.connectMs} ms` : r.error ?? "failed");
        } catch {
          /* ignore */
        }
      }
      const tcpOk = ev.publicTcp.some((r) => r.connected);
      upd("tcp", tcpOk ? "done" : "failed", ev.publicTcp.map((r) => `${r.target}: ${r.connected ? `connected in ${r.connectMs} ms` : r.error ?? "failed"}`).join(" · "));

      const f = diagnose(ev);
      setEvidence(ev);
      setFindings(f);
      setFinishedAt(new Date().toISOString());
      const sev = overallSeverity(f);
      const summary = f.filter((x) => x.severity !== "ok").map((x) => x.title).join("; ") || "No problems found";
      if (runId) await api.diagFinishRun(runId, "completed", summary, sev).catch(() => {});
    } catch (e) {
      toast("error", toOrbitError(e).message);
      if (runId) await api.diagFinishRun(runId, "failed", toOrbitError(e).message, "warning").catch(() => {});
    } finally {
      setRunning(false);
      void runs.reload();
    }
  };

  const report = () =>
    [
      `ORBIT network check, ${finishedAt ? formatDateTime(finishedAt) : ""}`,
      "",
      ...(steps ?? []).map((s) => `[${s.state}] ${s.label}${s.detail ? `: ${s.detail}` : ""}`),
      "",
      "Findings:",
      ...(findings ?? []).map((f) => `- ${f.title}\n  Evidence: ${f.evidence}${f.nextSteps.length ? `\n  Next: ${f.nextSteps.join(" / ")}` : ""}`),
    ].join("\n");

  // Checks are automatic: the full check runs when the page opens and again every
  // diagnostics.autoCheckMins minutes while it stays open (0 = only on open).
  const runRef = useRef(runAll);
  runRef.current = runAll;
  const runningRef = useRef(running);
  runningRef.current = running;
  const autoMins = get<number>("diagnostics.autoCheckMins", 15);
  useEffect(() => {
    const t0 = window.setTimeout(() => void runRef.current(), 400);
    const every = autoMins > 0 ? window.setInterval(() => !runningRef.current && void runRef.current(), autoMins * 60_000) : undefined;
    return () => {
      window.clearTimeout(t0);
      if (every) window.clearInterval(every);
    };
  }, [autoMins]);

  return (
    <Page>
      <PageHeader
        icon={Stethoscope}
        title="Network Troubleshooter"
        description="Test the path from Wi-Fi to the internet."
        actions={
          <>
            <Button size="sm" variant="ghost" icon={RefreshCcw} busy={running} onClick={() => void runAll()}>
              {running ? "Checking…" : "Re-check"}
            </Button>
            {findings && (
              <>
                <Button icon={ClipboardCopy} onClick={() => navigator.clipboard.writeText(report()).then(() => toast("success", "Report copied."))}>Copy report</Button>
                <ExportMenu
                  baseName="orbit-network-check"
                  title="ORBIT network check"
                  getRows={() => [
                    ...(steps ?? []).map((s) => ({ type: "step", item: s.label, result: s.state, detail: s.detail ?? "" })),
                    ...(findings ?? []).map((f) => ({ type: "finding", item: f.title, result: f.severity, detail: `${f.evidence} | ${f.nextSteps.join(" / ")}` })),
                  ]}
                />
              </>
            )}
          </>
        }
      />

      <div className="grid gap-4 xl:grid-cols-[1.2fr_1fr]">
        <div className="space-y-4">
          <Card>
            <CardHeader icon={Stethoscope} title="Guided check" subtitle={finishedAt ? `Checked automatically ${relativeTime(finishedAt)}${autoMins > 0 ? ` · repeats every ${autoMins} min` : ""}` : "Running six tests in order…"} />
            <div className="px-5 pb-5">
              {!steps ? (
                <LoadingBlock label="Starting the automatic check" rows={3} />
              ) : (
                <ol className="space-y-2">
                  {steps.map((s) => (
                    <li key={s.id} className="flex items-start gap-3 rounded-lg border border-line bg-panel-2/40 px-3.5 py-2.5">
                      <span className="mt-0.5">{STEP_ICON[s.state]}</span>
                      <div className="min-w-0 flex-1">
                        <div className="text-[13px] font-medium">{s.label}</div>
                        {s.detail && <div className="mt-0.5 text-xs break-words text-fg-muted">{s.detail}</div>}
                      </div>
                    </li>
                  ))}
                </ol>
              )}
            </div>
          </Card>

          {findings && (
            <Card>
              <CardHeader icon={Search} title="Findings" />
              <div className="space-y-3 px-5 pb-5">
                {findings.map((f) => {
                  const Icon = FINDING_ICON[f.severity];
                  return (
                    <div key={f.id} className="rounded-lg border border-line bg-panel-2/40 p-3.5">
                      <div className="flex items-center gap-2">
                        <Badge tone={FINDING_TONE[f.severity]} icon={Icon}>{f.severity === "ok" ? "OK" : f.severity[0].toUpperCase() + f.severity.slice(1)}</Badge>
                        <span className="text-[13px] font-medium">{f.title}</span>
                      </div>
                      <p className="mt-1.5 text-xs text-fg-muted"><span className="text-fg-subtle">Evidence:</span> {f.evidence}</p>
                      {f.nextSteps.length > 0 && (
                        <ul className="mt-2 list-disc space-y-0.5 pl-5 text-xs text-fg-muted">
                          {f.nextSteps.map((n) => <li key={n}>{n}</li>)}
                        </ul>
                      )}
                    </div>
                  );
                })}
                {evidence && <p className="text-[11px] text-fg-subtle">Ping uses ICMP, which some networks block; the HTTPS test confirms reachability independently.</p>}
              </div>
            </Card>
          )}

          <ToolsCard />
        </div>

        <div className="space-y-4">
          <QuickFixes />
          <Card>
            <CardHeader icon={Network} title="Network adapters"  subtitle="Read from Windows. The default route is marked." />
            <div className="space-y-3 px-5 pb-5">
              {ifaces.error ? <ErrorState error={ifaces.error} onRetry={ifaces.reload} compact /> : !ifaces.data ? <LoadingBlock rows={3} /> : ifaces.data.filter((i) => !i.isLoopback).map((i) => <InterfaceRow key={i.index} i={i} />)}
            </div>
          </Card>
          <Card>
            <CardHeader icon={Globe} title="Recent checks" />
            <div className="px-5 pb-5">
              {!runs.data?.length ? (
                <p className="text-xs text-fg-subtle">No saved checks yet.</p>
              ) : (
                <ul className="divide-y divide-line/60">
                  {runs.data.map((r) => (
                    <li key={r.id} className="py-2 text-xs">
                      <div className="flex justify-between gap-2">
                        <span className="font-medium">{formatDateTime(r.startedAt)}</span>
                        <Badge tone={r.status === "completed" ? "neutral" : "medium"}>{r.status}</Badge>
                      </div>
                      <div className="mt-0.5 text-fg-muted">{r.summary ?? "—"}</div>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </Card>
          <Callout tone="neutral" title="What these checks can't see">
            Wi-Fi signal quality, problems inside your router or ISP beyond the first unresponsive hop, VPN-internal routing, and individual websites' outages. ICMP-based results can differ
            from real application traffic.
          </Callout>
        </div>
      </div>
    </Page>
  );
}

function InterfaceRow({ i }: { i: InterfaceInfo }) {
  return (
    <div className={cx("rounded-lg border p-3", i.isDefault ? "border-accent/40 bg-accent-soft/40" : "border-line")}>
      <div className="flex items-center gap-2">
        <span className={cx("size-2 rounded-full", i.isUp ? "bg-accent" : "bg-fg-subtle")} aria-label={i.isUp ? "Up" : "Down"} />
        <span className="text-[13px] font-medium">{i.friendlyName ?? i.name}</span>
        {i.isDefault && <Badge tone="accent">Default route</Badge>}
        <span className="ml-auto text-xs text-fg-subtle">{i.kind}</span>
      </div>
      {i.isUp && (
        <div className="mt-2">
          <KeyValue
            items={[
              ["IPv4", i.ipv4.join(", ") || "—"],
              ["Gateway", [...i.gatewayIpv4, ...i.gatewayIpv6].join(", ") || "—"],
              ["DNS servers", i.dnsServers.join(", ") || "—"],
              ["Address from", i.dhcp ? "DHCP (automatic)" : "Static"],
              ["Link speed", i.linkSpeedBps ? `${num(i.linkSpeedBps / 1e6, 0)} Mbps` : "—"],
            ]}
          />
        </div>
      )}
    </div>
  );
}

function ToolsCard() {
  const [tool, setTool] = useState<Tool>("ping");
  const [target, setTarget] = useState("1.1.1.1");
  const [port, setPort] = useState("443");
  const [busy, setBusy] = useState(false);
  const [out, setOut] = useState<{ ping?: PingStats; dns?: DnsTest; tcp?: TcpTest; hops?: Hop[]; error?: string } | null>(null);
  const hops = useRef<Hop[]>([]);
  const [, bump] = useState(0);
  useEvent<Hop>("diag://hop", (h) => {
    if (tool !== "trace" || !busy) return;
    hops.current = [...hops.current.filter((x) => x.ttl !== h.ttl), h].sort((a, b) => a.ttl - b.ttl);
    bump((n) => n + 1);
  });

  const run = async () => {
    const t = target.trim();
    if (!/^[A-Za-z0-9.:_-]+$/.test(t) || t.startsWith("-")) return setOut({ error: "Enter a host name or IP address." });
    setBusy(true);
    setOut(null);
    hops.current = [];
    try {
      if (tool === "ping") setOut({ ping: await api.ping(t, 8) });
      else if (tool === "dns") setOut({ dns: await api.dnsTest(t, []) });
      else if (tool === "tcp") setOut({ tcp: await api.tcpTest(t, Number(port)) });
      else {
        await api.setDiagCancel(false);
        setOut({ hops: await api.traceroute(t, 30) });
      }
    } catch (e) {
      setOut({ error: toOrbitError(e).message });
    } finally {
      setBusy(false);
    }
  };
  const liveHops = out?.hops ?? (busy && tool === "trace" ? hops.current : null);

  return (
    <Card>
      <CardHeader icon={Route} title="Tools"  subtitle="Individual tests against a host you choose." />
      <div className="space-y-3 px-5 pb-5">
        <Tabs value={tool} onChange={(t) => { setTool(t); setOut(null); }} tabs={[{ id: "ping", label: "Ping" }, { id: "dns", label: "DNS lookup" }, { id: "tcp", label: "TCP port" }, { id: "trace", label: "Traceroute" }]} />
        <div className="flex gap-2">
          <TextInput value={target} onChange={(e) => setTarget(e.target.value)} onKeyDown={(e) => e.key === "Enter" && !busy && void run()} placeholder="Host name or IP" className="flex-1" aria-label="Target host" />
          {tool === "tcp" && <TextInput value={port} onChange={(e) => setPort(e.target.value.replace(/\D/g, "").slice(0, 5))} className="w-20" aria-label="Port" />}
          {busy && tool === "trace" ? (
            <Button icon={Square} onClick={() => void api.setDiagCancel(true)}>Stop</Button>
          ) : (
            <Button variant="outline" icon={Play} busy={busy} onClick={() => void run()}>Run</Button>
          )}
        </div>
        {out?.error && <Callout tone="critical" title="Test failed">{out.error}</Callout>}
        {out?.ping && (
          <KeyValue items={[["Address", out.ping.address], ["Replies", `${out.ping.received} of ${out.ping.sent}`], ["Loss", `${num(out.ping.lossPercent, 0)}%`], ["Round trip", out.ping.avgMs != null ? `min ${num(out.ping.minMs)} / avg ${num(out.ping.avgMs)} / max ${num(out.ping.maxMs)} ms` : "No replies"], ["Jitter", out.ping.jitterMs != null ? `${num(out.ping.jitterMs)} ms` : "—"]]} />
        )}
        {out?.dns && (
          <div className="space-y-2">
            <KeyValue items={[["Windows resolver", out.dns.systemResolverOk ? `${out.dns.systemAddresses.join(", ")} (${out.dns.systemResolverMs} ms)` : out.dns.systemError ?? "Failed"]]} />
            {out.dns.servers.map((s) => (
              <div key={s.server} className="flex justify-between text-xs"><span className="font-mono">{s.server}</span><span className="text-fg-muted">{s.outcome}{s.rttMs != null ? ` · ${s.rttMs} ms` : ""}</span></div>
            ))}
          </div>
        )}
        {out?.tcp && (
          <Callout tone={out.tcp.connected ? "accent" : "critical"} title={out.tcp.connected ? `Connected to ${out.tcp.address}:${out.tcp.port} in ${out.tcp.connectMs} ms` : `Could not connect to port ${out.tcp.port}`}>
            {out.tcp.connected ? "Something is accepting connections on this port." : out.tcp.error ?? "No answer."}
          </Callout>
        )}
        {liveHops && (
          <ol className="space-y-1 font-mono text-xs">
            {liveHops.length === 0 && <li className="text-fg-subtle">Waiting for the first hop…</li>}
            {liveHops.map((h) => (
              <li key={h.ttl} className="flex gap-3">
                <span className="w-6 text-right text-fg-subtle">{h.ttl}</span>
                <span className="flex-1">{h.address ?? "* (no reply)"}</span>
                <span className="text-fg-muted">{h.probes.map((p) => (p == null ? "*" : `${p} ms`)).join("  ")}</span>
              </li>
            ))}
          </ol>
        )}
      </div>
    </Card>
  );
}

const FIXES: { id: FixId; icon: typeof Eraser; title: string; body: string; impact: string; danger?: boolean }[] = [
  { id: "flush_dns", icon: Eraser, title: "Flush DNS cache", body: "Clears remembered website addresses. Helps when one site won't load or moved servers.", impact: "Harmless. The next visit to each site does one fresh lookup." },
  { id: "restart_wifi", icon: Wifi, title: "Restart Wi-Fi adapter", body: "Turns the Wi-Fi adapter off and on. Helps when Wi-Fi says connected but nothing loads.", impact: "Wi-Fi drops for about 10 seconds, then reconnects automatically." },
  { id: "renew_ip", icon: RefreshCcw, title: "Renew IP address", body: "Asks your router for a new address. Helps after \"No internet\" or an address conflict.", impact: "All network connections drop for a few seconds. Downloads and calls in progress will break." },
  { id: "reset_network", icon: RotateCcw, title: "Reset network stack", body: "Resets Winsock and TCP/IP to Windows defaults. A last resort for persistent problems.", impact: "Custom TCP/IP settings (static IPs, some VPN settings) may need setting again. Windows must restart to finish.", danger: true },
];


function QuickFixes() {
  const toast = useToast();
  const [confirm, setConfirm] = useState<(typeof FIXES)[number] | null>(null);
  const [busy, setBusy] = useState<FixId | null>(null);
  const [restartNeeded, setRestartNeeded] = useState(false);
  const snap = useAsync(() => api.systemSnapshot(), []);
  const run = async (fix: FixId) => {
    setBusy(fix);
    try {
      const r = await api.runFix(fix);
      toast(r.ok ? "success" : "error", r.message);
      if (r.restartRequired) setRestartNeeded(true);
    } catch (e) {
      const err = toOrbitError(e);
      toast(err.kind === "cancelled" ? "info" : "error", err.message);
    } finally {
      setBusy(null);
    }
  };
  return (
    <Card>
      <CardHeader icon={Wrench} title="Quick fixes" subtitle={snap.data?.elevated ? "Running as administrator: fixes run after you confirm." : "Windows asks you to approve each fix (administrator)."} />
      <div className="space-y-2 px-5 pb-4">
        {restartNeeded && <Callout tone="medium" icon={TriangleAlert} title="Restart Windows to finish the network reset">Until you restart, some connections may not work.</Callout>}
        {FIXES.map((f) => (
          <div key={f.id} className="flex items-center gap-3 rounded-lg border border-line bg-panel-2/40 px-3.5 py-2.5">
            <f.icon className={cx("size-4 shrink-0", f.danger ? "text-high" : "text-accent")} aria-hidden />
            <div className="min-w-0 flex-1">
              <div className="text-[13px] font-medium">{f.title}</div>
              <div className="text-xs text-fg-muted">{f.body}</div>
            </div>
            <Button size="sm" variant={f.danger ? "secondary" : "outline"} busy={busy === f.id} disabled={!!busy} onClick={() => setConfirm(f)}>Run</Button>
          </div>
        ))}
      </div>
      <ConfirmDialog
        open={!!confirm}
        onClose={() => setConfirm(null)}
        danger={!!confirm?.danger}
        title={`${confirm?.title}?`}
        confirmLabel={confirm?.danger ? "Reset network" : "Run fix"}
        typeToConfirm={confirm?.danger ? "RESET" : undefined}
        onConfirm={() => {
          const f = confirm;
          setConfirm(null);
          if (f) void run(f.id);
        }}
      >
        <p>{confirm?.body}</p>
        <p className="mt-2"><b>What happens:</b> <span className="text-fg-muted">{confirm?.impact}</span></p>
        {!snap.data?.elevated && <p className="mt-2 text-fg-muted">Windows will ask you to approve administrator rights for this one command. If you decline, nothing changes.</p>}
        <p className="mt-2 text-xs text-fg-subtle">Recorded in Activity History.</p>
      </ConfirmDialog>
    </Card>
  );
}
