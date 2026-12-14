// Network Troubleshooter: user-triggered tests that return raw evidence. The renderer's
// deterministic `diagnosis` module turns evidence into symptoms and next steps.
import { spawn, type ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import { promises as dns, Resolver } from "node:dns";
import { isIP, Socket } from "node:net";
import { createInterface } from "node:readline";
import { now, type Db } from "../db/database";
import { recordActivity } from "../db/repo";
import { AppError, invalid } from "../lib/errors";
import { parseTracertLine, summarizePing, type TraceHop } from "../lib/parsers";
import { requireHost } from "../lib/validate";
import { SYS } from "../platform/exec";
import { ps } from "../platform/powershell";
import { emit } from "./events";

let cancelled = false;
let activeTrace: ChildProcess | null = null;
export function setCancel(v: boolean) {
  cancelled = v;
  if (v) activeTrace?.kill();
}

// ---------------------------------------------------------------- interfaces

export async function interfaces() {
  const rows = await ps<{
    idx: number; desc: string | null; fn: string | null; mac: string | null; ip: (string | null)[]; sub: (string | null)[];
    gw: (string | null)[]; dns: (string | null)[]; dhcp: boolean; status: number | null; speed: number | null; type: string | null; def: boolean;
  }>("interfaces");
  const clean = (a: (string | null)[] | null | undefined) => (a ?? []).filter((x): x is string => !!x);
  return rows
    .map((r) => {
      const ips = clean(r.ip);
      const subs = clean(r.sub);
      return {
        index: r.idx,
        name: r.fn ?? r.desc ?? `Interface ${r.idx}`,
        friendlyName: r.fn,
        description: r.desc,
        kind: r.type ?? "Unknown",
        mac: r.mac,
        ipv4: ips.filter((a) => isIP(a) === 4).map((a, i) => (subs[i] ? `${a} / ${subs[i]}` : a)),
        ipv6: ips.filter((a) => isIP(a) === 6),
        gatewayIpv4: clean(r.gw).filter((a) => isIP(a) === 4),
        gatewayIpv6: clean(r.gw).filter((a) => isIP(a) === 6),
        dnsServers: clean(r.dns),
        isUp: r.status === 2 || r.status == null,
        isLoopback: false,
        isDefault: r.def,
        dhcp: r.dhcp,
        linkSpeedBps: r.speed && r.speed < 9e15 ? r.speed : null,
      };
    })
    .sort((a, b) => Number(b.isDefault) - Number(a.isDefault) || a.index - b.index);
}

// ---------------------------------------------------------------- DNS

const DNS_CODES: Record<string, string> = { ENOTFOUND: "nxdomain", ESERVFAIL: "servfail", EREFUSED: "refused", ETIMEOUT: "timeout", ENODATA: "no_a_records", ECONNREFUSED: "refused" };

export async function dnsTest(domainIn: string, servers: string[]) {
  const domain = requireHost(domainIn);
  const t0 = performance.now();
  let systemAddresses: string[] = [];
  let systemError: string | null = null;
  try {
    systemAddresses = [...new Set((await dns.lookup(domain, { all: true })).map((a) => a.address))].sort();
  } catch (e) {
    systemError = (e as NodeJS.ErrnoException).code ?? (e as Error).message;
  }
  const systemResolverMs = performance.now() - t0;
  const results = await Promise.all(
    servers.filter((s) => isIP(s)).slice(0, 6).map(async (server) => {
      const r = new Resolver({ timeout: 2000, tries: 1 });
      r.setServers([server]);
      const t = performance.now();
      try {
        const answers = await new Promise<string[]>((res, rej) => r.resolve4(domain, (err, a) => (err ? rej(err) : res(a))));
        return { server, outcome: "answered", rttMs: performance.now() - t, answers };
      } catch (e) {
        const code = (e as NodeJS.ErrnoException).code ?? "";
        const outcome = DNS_CODES[code] ?? "error";
        return { server, outcome, rttMs: outcome === "timeout" ? null : performance.now() - t, answers: [] as string[] };
      }
    }),
  );
  return { domain, systemResolverOk: !systemError, systemResolverMs, systemAddresses, systemError, servers: results };
}

// ---------------------------------------------------------------- ping / tcp / traceroute

export async function ping(targetIn: string, count: number) {
  const target = requireHost(targetIn);
  if (cancelled) throw new AppError("cancelled", "cancelled");
  const n = Math.min(Math.max(Math.trunc(count) || 4, 1), 20);
  const rows = await ps<{ code: number | null; ms: number | null; addr: string | null; res: number | null }>("ping", { target, count: n }, 5000 + n * 2000);
  if (rows.length && rows.every((r) => r.res != null && r.res !== 0)) throw new AppError("unavailable", `could not resolve ${target}`);
  const samples = rows.map((r) => (r.code === 0 ? r.ms ?? 0 : null));
  return {
    target,
    address: rows.find((r) => r.addr)?.addr ?? target,
    ...summarizePing(samples),
    samples,
    statuses: rows.map((r) => (r.code === 0 ? "success" : r.code === 11010 ? "timed_out" : r.code === 11013 ? "ttl_expired" : r.code === 11003 || r.code === 11002 ? "dest_unreachable" : r.code == null ? "no_response" : `status_${r.code}`)),
  };
}

export function tcpTest(targetIn: string, port: number) {
  const target = requireHost(targetIn);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw invalid("port must be 1..65535");
  return new Promise<{ target: string; port: number; address: string | null; connected: boolean; connectMs: number | null; error: string | null }>((resolve) => {
    const s = new Socket();
    const t = performance.now();
    const done = (connected: boolean, error: string | null) => {
      const address = s.remoteAddress ?? null;
      s.destroy();
      resolve({ target, port, address, connected, connectMs: connected ? performance.now() - t : null, error });
    };
    s.setTimeout(3000, () => done(false, "timed out after 3 s"));
    s.once("connect", () => done(true, null));
    s.once("error", (e: NodeJS.ErrnoException) => done(false, e.code ?? e.message));
    s.connect({ host: target, port });
  });
}

/** Route diagnostics via Windows' tracert (signed system tool, argument array, numeric output). */
export function traceroute(targetIn: string, maxHops: number): Promise<TraceHop[]> {
  const target = requireHost(targetIn);
  const hopsMax = Math.min(Math.max(Math.trunc(maxHops) || 30, 1), 40);
  return new Promise((resolve, reject) => {
    const hops: TraceHop[] = [];
    const child = spawn(SYS.tracert, ["-d", "-h", String(hopsMax), "-w", "1000", target], { windowsHide: true, shell: false });
    activeTrace = child;
    createInterface({ input: child.stdout }).on("line", (l) => {
      const h = parseTracertLine(l);
      if (h) {
        hops.push(h);
        emit("diag://hop", h);
      }
    });
    child.on("error", (e) => reject(new AppError("unavailable", `tracert: ${e.message}`)));
    child.on("close", () => {
      activeTrace = null;
      if (cancelled) reject(new AppError("cancelled", "traceroute cancelled"));
      else if (hops.length === 0) reject(new AppError("unavailable", `tracert could not trace ${target} (name resolution may have failed)`));
      else resolve(hops);
    });
  });
}

// ---------------------------------------------------------------- persistence

export function startRun(db: Db, target: string) {
  cancelled = false;
  const id = randomUUID();
  db.run("INSERT INTO network_diagnostic_run (id, started_at, target, status) VALUES (?, ?, ?, 'running')", id, now(), target.slice(0, 200));
  return id;
}

export function addResult(db: Db, r: { runId: string; test: string; target: string | null; outcome: string; metric: unknown; message: string }) {
  if (!["pass", "warn", "fail", "skipped", "error"].includes(r.outcome)) throw invalid("bad outcome");
  db.run(
    "INSERT INTO network_diagnostic_result (run_id, ts, test, target, outcome, metric_json, message) VALUES (?, ?, ?, ?, ?, ?, ?)",
    r.runId, now(), String(r.test).slice(0, 64), r.target, r.outcome, JSON.stringify(r.metric ?? null).slice(0, 20000), String(r.message).slice(0, 2000),
  );
}

export function finishRun(db: Db, runId: string, status: string, summary: string, severity: "info" | "notice" | "warning" | "critical") {
  db.run("UPDATE network_diagnostic_run SET finished_at = ?, status = ?, summary = ? WHERE id = ?", now(), status.slice(0, 40), summary.slice(0, 2000), runId);
  recordActivity(db, { module: "diagnostics", kind: "run_finished", severity, title: `Network diagnostics ${status}`, detail: summary, refId: runId });
}

export function recentRuns(db: Db, limit: number) {
  return db.all(
    "SELECT id, started_at AS startedAt, finished_at AS finishedAt, target, status, summary FROM network_diagnostic_run ORDER BY started_at DESC LIMIT ?",
    Math.min(Math.max(limit, 1), 200),
  );
}
