// Transparent, explainable heuristics for network activity. Each flag states the rule
// that fired and why it might matter. None is a verdict that something is malicious.
import type { Connection } from "@/shared/types";

export interface Flag {
  id: string;
  level: "info" | "notice";
  title: string;
  why: string;
  pid: number | null;
  processName: string | null;
}

const USER_WRITABLE = [/\\appdata\\local\\temp\\/i, /\\downloads\\/i, /\\windows\\temp\\/i, /\\users\\public\\/i];
const SYSTEM_NAMES = new Set(["system", "svchost.exe", "lsass.exe", "services.exe", "wininit.exe", "spoolsv.exe", "system idle process"]);

export function analyze(conns: Connection[]): Flag[] {
  const flags: Flag[] = [];
  const byPid = new Map<number, Connection[]>();
  for (const c of conns) if (c.pid != null) byPid.set(c.pid, [...(byPid.get(c.pid) ?? []), c]);

  for (const [pid, list] of byPid) {
    const name = list[0].processName;
    const exe = list.find((c) => c.exePath)?.exePath ?? null;
    const outbound = list.filter((c) => c.remoteAddr && c.remoteScope === "public");

    if (exe && outbound.length && USER_WRITABLE.some((r) => r.test(exe))) {
      flags.push({
        id: `temp-${pid}`,
        level: "notice",
        title: `${name} runs from a temporary or download folder and is connected to the internet`,
        why: `Its executable is at ${exe}. Installers and portable tools often run from here, but programs that stay connected from these folders are worth recognising.`,
        pid,
        processName: name,
      });
    }

    const listensEverywhere = list.filter((c) => c.state === "LISTEN" && c.protocol === "TCP" && c.localScope === "unspecified");
    if (listensEverywhere.length && name && !SYSTEM_NAMES.has(name.toLowerCase())) {
      const ports = [...new Set(listensEverywhere.map((c) => c.localPort))].sort((a, b) => a - b);
      flags.push({
        id: `exposed-${pid}`,
        level: "info",
        title: `${name} accepts connections from other devices`,
        why: `It listens on all network interfaces (0.0.0.0 / ::) on port${ports.length > 1 ? "s" : ""} ${ports.slice(0, 6).join(", ")}${ports.length > 6 ? "…" : ""}. Others on the same network can reach it unless Windows Firewall blocks them. Binding to 127.0.0.1 keeps a service local-only.`,
        pid,
        processName: name,
      });
    }

    const remotes = new Set(outbound.map((c) => c.remoteAddr));
    if (remotes.size >= 40) {
      flags.push({
        id: `fanout-${pid}`,
        level: "info",
        title: `${name} is talking to ${remotes.size} different public addresses`,
        why: "Browsers, sync clients and torrent apps do this normally. For other programs, many simultaneous destinations can be unusual.",
        pid,
        processName: name,
      });
    }

    if (!exe && pid > 4 && outbound.length && name && !SYSTEM_NAMES.has(name.toLowerCase())) {
      flags.push({
        id: `nopath-${pid}`,
        level: "info",
        title: `Can't see where ${name} is installed`,
        why: "Windows hides executable paths of services and other users' processes from programs that aren't running as administrator. This is a visibility limit, not a warning sign.",
        pid,
        processName: name,
      });
    }
  }
  return flags.sort((a, b) => (a.level === b.level ? 0 : a.level === "notice" ? -1 : 1));
}

/** Well-known service ports for context only ("inferred", never asserted). */
export const WELL_KNOWN: Record<number, string> = {
  20: "FTP data", 21: "FTP", 22: "SSH", 23: "Telnet", 25: "SMTP", 53: "DNS", 67: "DHCP", 80: "HTTP", 110: "POP3", 123: "NTP",
  135: "RPC", 137: "NetBIOS", 139: "NetBIOS", 143: "IMAP", 443: "HTTPS", 445: "SMB", 465: "SMTPS", 587: "SMTP submission",
  993: "IMAPS", 995: "POP3S", 1900: "SSDP", 3306: "MySQL", 3389: "Remote Desktop", 5353: "mDNS", 5432: "PostgreSQL",
  5355: "LLMNR", 6379: "Redis", 8080: "HTTP alt", 8443: "HTTPS alt", 27017: "MongoDB",
};
