// Network Activity + listening ports: socket table enriched with process identity,
// local connection history and background reverse DNS.
import { promises as dns } from "node:dns";
import { isIP } from "node:net";
import { now, type Db } from "../db/database";
import { recordActivity } from "../db/repo";
import { scopeOf, tcpStateName, type Scope } from "../lib/parsers";
import { ps } from "../platform/powershell";
import { processes } from "./processes";
import { isElevated } from "./system";

interface SockRow {
  p: "TCP" | "UDP";
  la: string;
  lp: number;
  ra?: string;
  rp?: number;
  s?: string;
  id: number;
}

export interface Connection {
  protocol: "TCP" | "UDP";
  family: "IPv4" | "IPv6";
  localAddr: string;
  localPort: number;
  remoteAddr: string | null;
  remotePort: number | null;
  state: string;
  pid: number | null;
  processName: string | null;
  exePath: string | null;
  remoteScope: Scope | null;
  localScope: Scope;
}

export interface ConnectionsSnapshot {
  observedAt: string;
  connections: Connection[];
  elevated: boolean;
  restrictedPaths: number;
  source: string;
}

let cache: { at: number; snap: ConnectionsSnapshot } | null = null;
let inflight: Promise<ConnectionsSnapshot> | null = null;

/** Socket snapshot; callers within `maxAgeMs` share the same reading. */
export function snapshot(maxAgeMs = 1500): Promise<ConnectionsSnapshot> {
  if (cache && Date.now() - cache.at < maxAgeMs) return Promise.resolve(cache.snap);
  if (inflight) return inflight;
  inflight = (async () => {
    const [rows] = await Promise.all([ps<SockRow>("sockets"), processes.refresh(2000)]);
    let restricted = 0;
    const connections = rows.map((r): Connection => {
      const pid = r.id;
      const proc = processes.get(pid);
      const name = pid === 0 ? "System Idle Process" : pid === 4 ? "System" : proc?.n ?? null;
      const exe = proc?.x ?? null;
      if (!exe && pid > 4) restricted++;
      const unspecRemote = r.p === "UDP" || ((r.ra === "0.0.0.0" || r.ra === "::") && !r.rp);
      return {
        protocol: r.p,
        family: isIP(r.la) === 6 ? "IPv6" : "IPv4",
        localAddr: r.la,
        localPort: r.lp,
        remoteAddr: unspecRemote ? null : r.ra ?? null,
        remotePort: unspecRemote ? null : r.rp ?? null,
        state: r.p === "UDP" ? "LISTEN" : tcpStateName(r.s ?? "Unknown"),
        pid,
        processName: name,
        exePath: exe,
        remoteScope: unspecRemote || !r.ra ? null : scopeOf(r.ra),
        localScope: scopeOf(r.la),
      };
    });
    const snap: ConnectionsSnapshot = {
      observedAt: now(),
      connections,
      elevated: await isElevated(),
      restrictedPaths: restricted,
      source: "Windows TCP/IP stack via Get-NetTCPConnection / Get-NetUDPEndpoint",
    };
    cache = { at: Date.now(), snap };
    return snap;
  })().finally(() => (inflight = null));
  return inflight;
}

/** Upsert outbound connections into history; returns process names never seen before. */
export function recordHistory(db: Db, snap: ConnectionsSnapshot): string[] {
  const firstTime = new Set<string>();
  db.tx(() => {
    for (const c of snap.connections) {
      if (!c.remoteAddr || c.remotePort == null || c.remoteScope === "loopback" || c.remoteScope === "unspecified") continue;
      const name = c.processName ?? "(unknown process)";
      if (!db.get("SELECT 1 AS x FROM network_connection WHERE process_name = ? LIMIT 1", name)) firstTime.add(name);
      db.run(
        `INSERT INTO network_connection (process_name, exe_path, last_pid, protocol, remote_addr, remote_port, last_state, first_seen, last_seen)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?8)
         ON CONFLICT(process_name, protocol, remote_addr, remote_port) DO UPDATE SET
           last_seen = excluded.last_seen, last_pid = excluded.last_pid, last_state = excluded.last_state,
           exe_path = COALESCE(excluded.exe_path, network_connection.exe_path), observations = network_connection.observations + 1`,
        name, c.exePath, c.pid, c.protocol, c.remoteAddr, c.remotePort, c.state, snap.observedAt,
      );
    }
  });
  return [...firstTime];
}

export function noteNewProcesses(db: Db, names: string[]) {
  for (const n of names.slice(0, 5)) {
    recordActivity(db, {
      module: "network",
      kind: "first_connection",
      severity: "info",
      title: `${n} made its first observed network connection`,
      detail: "Observed fact: first time ORBIT has recorded this process with a remote endpoint. Not a security verdict.",
      refId: n,
    });
  }
}

export function history(db: Db, limit: number) {
  return db.all(
    `SELECT process_name AS processName, exe_path AS exePath, last_pid AS lastPid, protocol, remote_addr AS remoteAddr,
            remote_port AS remotePort, last_state AS lastState, first_seen AS firstSeen, last_seen AS lastSeen, observations
     FROM network_connection ORDER BY last_seen DESC LIMIT ?`,
    Math.min(Math.max(limit, 1), 20000),
  );
}

// ---------------------------------------------------------------- reverse DNS

const dnsCache = new Map<string, string | null>();
const dnsInflight = new Map<string, Promise<void>>();

export async function resolveHosts(ips: string[]) {
  const list = ips.slice(0, 64);
  for (const ip of list) {
    if (!isIP(ip) || dnsCache.has(ip) || dnsInflight.has(ip)) continue;
    const p = dns
      .reverse(ip)
      .then((names) => void dnsCache.set(ip, names[0] ?? null))
      .catch(() => void dnsCache.set(ip, null))
      .finally(() => dnsInflight.delete(ip));
    dnsInflight.set(ip, p);
  }
  // Wait briefly; unfinished lookups are reported as pending and served from cache later.
  await Promise.race([Promise.allSettled(list.map((ip) => dnsInflight.get(ip))), new Promise((r) => setTimeout(r, 2000))]);
  return list.map((ip) => {
    if (!isIP(ip)) return { ip, status: "invalid", hostname: null };
    if (!dnsCache.has(ip)) return { ip, status: "pending", hostname: null };
    const h = dnsCache.get(ip);
    return h ? { ip, status: "resolved", hostname: h } : { ip, status: "no_record", hostname: null };
  });
}

// ---------------------------------------------------------------- listening ports

export async function listening(managedPids: Map<number, string>) {
  const snap = await snapshot();
  const seen = new Set<string>();
  return snap.connections
    .filter((c) => c.state === "LISTEN")
    .filter((c) => {
      const k = `${c.protocol}|${c.localAddr}|${c.localPort}|${c.pid}`;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    })
    .map((c) => {
      const run = c.pid ? processes.ancestorIn(c.pid, managedPids) : null;
      return {
        protocol: c.protocol,
        family: c.family,
        port: c.localPort,
        bindAddr: c.localAddr,
        bindScope: c.localScope,
        pid: c.pid,
        processName: c.processName,
        exePath: c.exePath,
        launchedByOrbit: !!run,
        managedRunId: run,
      };
    })
    .sort((a, b) => a.port - b.port || a.protocol.localeCompare(b.protocol));
}
