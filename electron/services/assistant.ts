// "Ask ORBIT": answers questions about this PC from ORBIT's own data. With a local model
// (Ollama or LM Studio on this PC: fixed 127.0.0.1 addresses, nothing leaves the machine) it
// writes the answer; without one, built-in answers cover the common questions.
import os from "node:os";
import type { Db } from "../db/database";
import { invalid } from "../lib/errors";
import * as battery from "./battery";
import * as boot from "./boot";
import * as forecast from "./forecast";
import * as health from "./health";
import * as netflow from "./netflow";
import { processes } from "./processes";
import * as programs from "./programs";
import * as system from "./system";

export const PROVIDERS = {
  ollama: { label: "Ollama", base: "http://127.0.0.1:11434" },
  lmstudio: { label: "LM Studio", base: "http://127.0.0.1:1234" },
} as const;
export type ProviderId = keyof typeof PROVIDERS;

// ---------------------------------------------------------------- facts

export interface Facts {
  at: string;
  os: string;
  cpuPct: number | null;
  memUsedPct: number;
  memTotalGb: number;
  uptimeDays: number;
  processCount: number;
  topApps: { name: string; cpu: number; memMb: number }[];
  health: { score: number; grade: string; issues: string[] } | null;
  disks: { id: string; freeGb: number; sizeGb: number }[];
  forecasts: { label: string; status: string; current: string; eta: string | null; perMonth: string | null }[];
  battery: { percent: number | null; state: string; healthPct: number | null; cycles: number | null } | null;
  boots: { lastSecs: number | null; avgSecs: number | null; prevAvgSecs: number | null; exact: boolean; count: number };
  startup: { on: number; heavy: string[] };
  changes: { when: string; text: string }[];
  network: { total: number; suspicious: number; unusual: number; flagged: string[]; busiest: string[] } | null;
}

async function within<T>(p: Promise<T>, ms: number): Promise<T | null> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([p, new Promise<null>((r) => (timer = setTimeout(() => r(null), ms)))]);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

const gb = (b: number) => Math.round((b / 1024 ** 3) * 10) / 10;
const secs = (ms: number | null | undefined) => (ms == null ? null : Math.round(ms / 100) / 10);
const avg = (a: number[]) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : null);
const fmtBytes = (b: number) => (Math.abs(b) >= 1024 ** 3 ? `${gb(b)} GB` : `${Math.round(b / 1024 ** 2)} MB`);

export async function gatherFacts(db: Db): Promise<Facts> {
  await within(processes.refresh(1500), 2500);
  const [snap, progs, rep, disks, fc, bat, startup, flows] = await Promise.all([
    within(system.snapshot(), 3000),
    within(programs.list(), 4000),
    within(health.report(db), 6000),
    within(system.disks(), 3000),
    within(forecast.forecasts(db), 3000),
    within(battery.status(), 4000),
    within(boot.startupItems(), 5000),
    within(netflow.flows(db), 5000),
  ]);
  const boots = boot.history(db, 12);
  const ms = boots.map((b) => b.bootMs ?? b.logonMs).filter((x): x is number => x != null);
  const changes = db.all<{ ts: string; category: string; kind: string; name: string; detail: string | null }>(
    "SELECT ts, category, kind, name, detail FROM system_change WHERE ts >= ? ORDER BY ts DESC LIMIT 25",
    new Date(Date.now() - 14 * 86400_000).toISOString(),
  );
  const b = bat?.batteries[0];
  return {
    at: new Date().toISOString(),
    os: snap?.osName ?? os.version(),
    cpuPct: snap?.cpuPercent ?? null,
    memUsedPct: Math.round((1 - os.freemem() / os.totalmem()) * 100),
    memTotalGb: gb(os.totalmem()),
    uptimeDays: Math.round((os.uptime() / 86400) * 10) / 10,
    processCount: snap?.processCount ?? 0,
    topApps: (progs?.groups ?? [])
      .filter((g) => g.kind !== "windows" || (g.cpuPercent ?? 0) >= 5)
      .sort((x, y) => (y.cpuPercent ?? 0) - (x.cpuPercent ?? 0) || y.memoryBytes - x.memoryBytes)
      .slice(0, 6)
      .map((g) => ({ name: g.name, cpu: Math.round((g.cpuPercent ?? 0) * 10) / 10, memMb: Math.round(g.memoryBytes / 1024 ** 2) })),
    health: rep ? { score: rep.score, grade: rep.grade, issues: rep.factors.filter((f) => f.status === "poor" || f.status === "fair").map((f) => `${f.label}: ${f.detail}`) } : null,
    disks: (disks ?? []).map((d) => ({ id: d.id, freeGb: gb(d.freeBytes), sizeGb: gb(d.sizeBytes) })),
    forecasts: (fc ?? []).map((f) => ({
      label: f.label,
      status: f.status,
      current: f.current == null ? "unknown" : f.unit === "bytes" ? `${fmtBytes(f.current)} free` : `${Math.round(f.current)}%`,
      eta: f.etaDate ? `${f.thresholdLabel} around ${f.etaDate} (~${f.etaDays} days)` : null,
      perMonth: f.perMonth == null ? null : f.unit === "bytes" ? `${f.perMonth < 0 ? "-" : "+"}${fmtBytes(Math.abs(f.perMonth))}/month` : `${f.perMonth > 0 ? "+" : ""}${f.perMonth.toFixed(1)} points/month`,
    })),
    battery: b ? { percent: b.percent, state: b.state, healthPct: b.energyFullWh && b.energyDesignWh ? Math.round((b.energyFullWh / b.energyDesignWh) * 100) : null, cycles: b.cycleCount } : null,
    boots: { lastSecs: secs(ms[0]), avgSecs: secs(avg(ms.slice(0, 5))), prevAvgSecs: secs(avg(ms.slice(5, 10))), exact: boots[0]?.source === "exact", count: boots.length },
    startup: { on: startup?.items.filter((i) => i.enabled).length ?? 0, heavy: (startup?.items ?? []).filter((i) => i.enabled && i.weight === "high").map((i) => i.name).slice(0, 5) },
    changes: changes.map((c) => ({ when: c.ts.slice(0, 10), text: `${c.kind} ${c.category}: ${c.name}${c.detail ? ` (${c.detail})` : ""}` })),
    network: flows
      ? {
          total: flows.conns.length,
          suspicious: flows.counts.suspicious ?? 0,
          unusual: flows.counts.unusual ?? 0,
          flagged: flows.conns.filter((c) => c.risk === "suspicious" || c.risk === "unusual").slice(0, 5).map((c) => `${c.app} → ${c.host ?? c.remoteAddr}:${c.remotePort ?? ""} (${c.reasons[0] ?? c.risk})`),
          busiest: [...flows.conns.reduce((m, c) => m.set(c.app, (m.get(c.app) ?? 0) + 1), new Map<string, number>())].sort((x, y) => y[1] - x[1]).slice(0, 4).map(([a, n]) => `${a} (${n})`),
        }
      : null,
  };
}

/** The facts as compact text for a model prompt (no user name, no window titles, no file contents). */
export function factsText(f: Facts): string {
  const L: string[] = [];
  L.push(`Time: ${f.at}. ${f.os}. Up ${f.uptimeDays} days. ${f.processCount} processes.`);
  L.push(`CPU ${f.cpuPct == null ? "unknown" : `${Math.round(f.cpuPct)}%`}. Memory ${f.memUsedPct}% of ${f.memTotalGb} GB used.`);
  if (f.topApps.length) L.push(`Busiest apps now: ${f.topApps.map((a) => `${a.name} ${a.cpu}% CPU ${a.memMb} MB`).join("; ")}.`);
  if (f.health) L.push(`Health score ${f.health.score}/100 (${f.health.grade}).${f.health.issues.length ? ` Issues: ${f.health.issues.join("; ")}.` : ""}`);
  if (f.disks.length) L.push(`Drives: ${f.disks.map((d) => `${d.id} ${d.freeGb} GB free of ${d.sizeGb} GB`).join("; ")}.`);
  for (const x of f.forecasts) L.push(`Forecast ${x.label}: ${x.status}, now ${x.current}${x.perMonth ? `, trend ${x.perMonth}` : ""}${x.eta ? `, ${x.eta}` : ""}.`);
  if (f.battery) L.push(`Battery ${f.battery.percent ?? "?"}% ${f.battery.state}, health ${f.battery.healthPct ?? "?"}% of design${f.battery.cycles ? `, ${f.battery.cycles} cycles` : ""}.`);
  if (f.boots.count) L.push(`Startup time: last ${f.boots.lastSecs ?? "?"} s, average of last 5 ${f.boots.avgSecs ?? "?"} s, previous 5 ${f.boots.prevAvgSecs ?? "?"} s (${f.boots.exact ? "exact" : "start to sign-in, estimate"}).`);
  L.push(`Startup apps on: ${f.startup.on}.${f.startup.heavy.length ? ` Heavy: ${f.startup.heavy.join(", ")}.` : ""}`);
  if (f.changes.length) L.push(`Recent changes (14 days): ${f.changes.map((c) => `${c.when} ${c.text}`).join("; ")}.`);
  if (f.network) L.push(`Network: ${f.network.total} connections, ${f.network.suspicious} suspicious, ${f.network.unusual} unusual.${f.network.flagged.length ? ` Flagged: ${f.network.flagged.join("; ")}.` : ""} Most connections: ${f.network.busiest.join(", ")}.`);
  return L.join("\n");
}

// ---------------------------------------------------------------- built-in answers

const has = (q: string, re: RegExp) => re.test(q.toLowerCase());

/** Answers to the common questions straight from the facts, for when no local model is set up. */
export function quickAnswer(question: string, f: Facts): string {
  const out: string[] = [];
  const q = question;
  if (has(q, /boot|startup|start up|start-up|turn on|login|sign in/)) {
    out.push("**Startup**");
    if (f.boots.count) {
      out.push(`- Last start: ${f.boots.lastSecs ?? "?"} s (${f.boots.exact ? "exact" : "to sign-in"})`);
      if (f.boots.avgSecs && f.boots.prevAvgSecs) {
        const d = f.boots.avgSecs - f.boots.prevAvgSecs;
        out.push(`- Recent average ${f.boots.avgSecs} s, ${Math.abs(d) < 2 ? "about the same as before" : d > 0 ? `${d.toFixed(1)} s slower than before` : `${(-d).toFixed(1)} s faster than before`}`);
      }
    }
    out.push(`- ${f.startup.on} startup apps on${f.startup.heavy.length ? `; heavy: ${f.startup.heavy.join(", ")}` : ""}`);
  } else if (has(q, /disk|drive|storage|space|full|ssd|wear/)) {
    out.push("**Storage**");
    for (const d of f.disks) out.push(`- ${d.id} ${d.freeGb} GB free of ${d.sizeGb} GB`);
    for (const x of f.forecasts.filter((x) => !/battery/i.test(x.label))) out.push(`- ${x.label}: ${x.eta ?? (x.status === "learning" ? "still learning the trend" : x.status === "unavailable" ? "not reported" : "no trend towards full")}`);
    out.push("Storage map shows what takes the space.");
  } else if (has(q, /battery|charge|charging/)) {
    if (!f.battery) out.push("No battery found on this PC.");
    else {
      out.push("**Battery**");
      out.push(`- ${f.battery.percent ?? "?"}%, ${f.battery.state}`);
      if (f.battery.healthPct != null) out.push(`- Health ${f.battery.healthPct}% of its original capacity${f.battery.cycles ? ` after ${f.battery.cycles} cycles` : ""}`);
      const fb = f.forecasts.find((x) => /battery/i.test(x.label));
      if (fb) out.push(`- ${fb.eta ?? (fb.status === "learning" ? "Forecast is still learning" : "Wearing slowly, no date in sight")}`);
    }
  } else if (has(q, /chang|install|update|broke|broken|new app|since/)) {
    out.push("**Recent changes**");
    if (!f.changes.length) out.push("- Nothing recorded in the last 14 days.");
    for (const c of f.changes.slice(0, 8)) out.push(`- ${c.when}: ${c.text}`);
  } else if (has(q, /internet|network|connection|data|traffic|hack|malware|spy|safe/)) {
    if (!f.network) out.push("Network data isn't available right now.");
    else {
      out.push("**Network**");
      out.push(`- ${f.network.total} connections; ${f.network.suspicious} suspicious, ${f.network.unusual} unusual`);
      for (const x of f.network.flagged) out.push(`- ${x}`);
      out.push(`- Most active: ${f.network.busiest.join(", ")}`);
    }

  } else if (has(q, /slow|lag|freez|hang|sluggish|performance|fast|speed up|cpu|memory|ram/)) {
    out.push("**What's using your PC now**");
    for (const a of f.topApps.slice(0, 4)) out.push(`- ${a.name}: ${a.cpu}% CPU, ${a.memMb} MB`);
    if (f.memUsedPct >= 85) out.push(`- Memory is ${f.memUsedPct}% full; closing the apps above will help most.`);
    if (f.uptimeDays >= 7) out.push(`- Running ${f.uptimeDays} days without a restart; a restart clears leftovers.`);
    if (f.startup.heavy.length) out.push(`- Heavy startup apps: ${f.startup.heavy.join(", ")} (Startup page).`);
    const lowDisk = f.disks.find((d) => d.sizeGb && d.freeGb / d.sizeGb < 0.1);
    if (lowDisk) out.push(`- ${lowDisk.id} has only ${lowDisk.freeGb} GB free.`);
    if (f.health?.issues.length) out.push(`- Health: ${f.health.issues[0]}`);
  } else {
    out.push("**Your PC at a glance**");
    if (f.health) out.push(`- Health ${f.health.score}/100 (${f.health.grade})`);
    out.push(`- CPU ${f.cpuPct == null ? "?" : Math.round(f.cpuPct)}%, memory ${f.memUsedPct}%`);
    for (const i of f.health?.issues.slice(0, 3) ?? []) out.push(`- ${i}`);
  }
  return out.join("\n");
}

// ---------------------------------------------------------------- local models

export async function detect(): Promise<{ id: ProviderId; label: string; running: boolean; models: string[] }[]> {
  const get = async (url: string) => {
    const r = await fetch(url, { signal: AbortSignal.timeout(1500) });
    if (!r.ok) throw new Error(String(r.status));
    return r.json() as Promise<unknown>;
  };
  const [ol, lm] = await Promise.allSettled([get(`${PROVIDERS.ollama.base}/api/tags`), get(`${PROVIDERS.lmstudio.base}/v1/models`)]);
  const names = (v: unknown, list: string, key: string) =>
    Array.isArray((v as Record<string, unknown>)?.[list]) ? ((v as Record<string, unknown[]>)[list].map((m) => String((m as Record<string, unknown>)[key] ?? "")).filter(Boolean).slice(0, 50)) : [];
  return [
    { id: "ollama", label: PROVIDERS.ollama.label, running: ol.status === "fulfilled", models: ol.status === "fulfilled" ? names(ol.value, "models", "name") : [] },
    { id: "lmstudio", label: PROVIDERS.lmstudio.label, running: lm.status === "fulfilled", models: lm.status === "fulfilled" ? names(lm.value, "data", "id") : [] },
  ];
}

const SYSTEM = `You are ORBIT's assistant, built into a Windows system monitor. Answer the user's question about their PC using ONLY the facts below.
Rules: be brief (under 150 words), use short bullet points, name ORBIT pages where they can look or act (Overview, Running Programs, Startup, Forecasts, What changed, Storage map, Battery Intelligence, Network Activity, Machine health).
Never invent numbers. If the facts don't answer it, say what ORBIT would need. Never advise disabling antivirus, the firewall or Windows Update.`;

export interface ChatMessage {
  role: "user" | "assistant";
  content: string;
}

const active = new Map<string, AbortController>();
export const cancel = (id: string) => active.get(id)?.abort();

export async function ask(
  db: Db,
  req: { id: string; question: string; history: ChatMessage[]; provider: string; model: string },
  onToken: (text: string) => void,
): Promise<{ text: string; source: "ai" | "builtin"; model: string | null }> {
  const question = req.question.trim();
  if (!question) throw invalid("Ask a question.");
  const facts = await gatherFacts(db);
  const provider = req.provider in PROVIDERS ? (req.provider as ProviderId) : null;
  if (!provider || !req.model) return { text: quickAnswer(question, facts), source: "builtin", model: null };

  const messages = [
    { role: "system", content: `${SYSTEM}\n\nFacts:\n${factsText(facts)}` },
    ...req.history.slice(-6).map((m) => ({ role: m.role, content: m.content.slice(0, 2000) })),
    { role: "user", content: question },
  ];
  const ctl = new AbortController();
  active.set(req.id, ctl);
  const timeout = setTimeout(() => ctl.abort(), 180_000);
  let text = "";
  try {
    const base = PROVIDERS[provider].base;
    const res =
      provider === "ollama"
        ? await fetch(`${base}/api/chat`, { method: "POST", signal: ctl.signal, headers: { "content-type": "application/json" }, body: JSON.stringify({ model: req.model, messages, stream: true, options: { temperature: 0.2 } }) })
        : await fetch(`${base}/v1/chat/completions`, { method: "POST", signal: ctl.signal, headers: { "content-type": "application/json" }, body: JSON.stringify({ model: req.model, messages, stream: true, temperature: 0.2 }) });
    if (!res.ok || !res.body) throw new Error(`${PROVIDERS[provider].label} answered ${res.status}`);
    const reader = res.body.getReader();
    const dec = new TextDecoder();
    let buf = "";
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      let nl: number;
      while ((nl = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, nl).trim();
        buf = buf.slice(nl + 1);
        const piece = parseStreamLine(provider, line);
        if (piece) {
          text += piece;
          onToken(piece);
        }
      }
    }
    return { text: text.trim() || quickAnswer(question, facts), source: "ai", model: req.model };
  } catch (e) {
    if (ctl.signal.aborted && text) return { text: `${text.trim()} …`, source: "ai", model: req.model };
    // The model isn't reachable: answer from the built-in rules instead of failing.
    const note = `_${PROVIDERS[provider].label} didn't answer (${(e as Error).message}). Built-in answer:_\n\n`;
    return { text: note + quickAnswer(question, facts), source: "builtin", model: null };
  } finally {
    clearTimeout(timeout);
    active.delete(req.id);
  }
}

/** One line of a streamed reply: Ollama sends NDJSON, LM Studio (OpenAI style) sends SSE "data:" lines. */
export function parseStreamLine(provider: ProviderId, line: string): string {
  if (!line) return "";
  try {
    if (provider === "ollama") return String((JSON.parse(line) as { message?: { content?: string } }).message?.content ?? "");
    if (!line.startsWith("data:")) return "";
    const data = line.slice(5).trim();
    if (data === "[DONE]") return "";
    return String((JSON.parse(data) as { choices?: { delta?: { content?: string } }[] }).choices?.[0]?.delta?.content ?? "");
  } catch {
    return "";
  }
}
