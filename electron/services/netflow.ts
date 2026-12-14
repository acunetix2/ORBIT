// Live network flow: who on this PC is talking to whom, over which service, and how much each
// connection deserves a second look. Built from connection metadata only (process, signature,
// remote address and port, reverse DNS); ORBIT never reads what is inside the traffic, and most
// of it is encrypted anyway. Ratings are explainable rules, never a verdict of "malicious".
import { isAbsolute } from "node:path";
import { getSetting } from "../db/repo";
import type { Db } from "../db/database";
import { ps } from "../platform/powershell";
import { resolveHosts, snapshot, type Connection } from "./network";

export type Risk = "trusted" | "normal" | "unusual" | "suspicious";

export interface Signature {
  status: string; // Valid | NotSigned | HashMismatch | NotTrusted | UnknownError | Error
  signer: string | null;
}

export interface FlowConn {
  id: string;
  pid: number | null;
  app: string;
  exePath: string | null;
  protocol: "TCP" | "UDP";
  state: string;
  localPort: number;
  remoteAddr: string;
  remotePort: number | null;
  scope: string;
  host: string | null;
  org: string | null;
  service: string;
  risk: Risk;
  reasons: string[];
  signer: string | null;
  signature: string | null;
}

export interface FlowSnapshot {
  observedAt: string;
  elevated: boolean;
  conns: FlowConn[];
  counts: Record<Risk, number>;
}

export const SERVICES: Record<number, string> = {
  20: "FTP data", 21: "FTP", 22: "SSH", 23: "Telnet", 25: "SMTP (mail)", 53: "DNS", 80: "HTTP (unencrypted web)", 110: "POP3 (mail)", 123: "NTP (time)",
  143: "IMAP (mail)", 443: "HTTPS (encrypted web)", 445: "SMB (file sharing)", 465: "SMTPS (mail)", 587: "SMTP (mail)", 853: "DNS over TLS", 993: "IMAPS (mail)",
  995: "POP3S (mail)", 1433: "SQL Server", 1883: "MQTT", 1935: "RTMP (streaming)", 3306: "MySQL", 3389: "Remote Desktop", 3478: "STUN/TURN (calls)",
  5222: "XMPP (chat)", 5228: "Google push", 5353: "mDNS", 5432: "PostgreSQL", 5900: "VNC", 6379: "Redis", 7680: "Windows Delivery Optimization", 8080: "HTTP (alt)",
  8443: "HTTPS (alt)", 8883: "MQTT (TLS)", 9000: "HTTP (alt)", 27017: "MongoDB",
};

/** Remote ports that ordinary apps use. Anything else on the public internet is "non-standard". */
const COMMON = new Set([53, 80, 123, 443, 465, 587, 853, 993, 995, 22, 1935, 3478, 3479, 3480, 3481, 5222, 5223, 5228, 7680, 8080, 8443, 8883, 9000, 19302, 19303, 19304, 19305, 19306, 19307, 19308, 19309, 50000]);

/** Ports strongly associated with backdoors, botnets and anonymity networks. */
const BAD_PORTS: Record<number, string> = {
  4444: "the default port of Metasploit reverse shells",
  1337: "a port popular with backdoors",
  31337: "a classic backdoor port",
  12345: "the NetBus remote-access trojan's port",
  27374: "the SubSeven trojan's port",
  6666: "IRC, often used by botnets",
  6667: "IRC, often used by botnets",
  6697: "IRC over TLS, often used by botnets",
  9001: "a Tor relay port",
  9030: "a Tor directory port",
  9050: "the Tor client port",
  9150: "the Tor Browser port",
};

const USER_WRITABLE = [/\\appdata\\local\\temp\\/i, /\\windows\\temp\\/i, /\\downloads\\/i, /\\users\\public\\/i, /\\\$recycle\.bin\\/i];
const SYSTEM_NAMES = new Set(["svchost.exe", "lsass.exe", "csrss.exe", "services.exe", "winlogon.exe", "smss.exe", "wininit.exe", "spoolsv.exe", "explorer.exe", "taskhostw.exe", "dllhost.exe", "rundll32.exe"]);

const ORGS: [RegExp, string][] = [
  [/1e100\.net$|google(usercontent|apis|video)?\.com$|gstatic\.com$|googlevideo\.com$/i, "Google"],
  [/amazonaws\.com$|aws\.com$/i, "Amazon AWS"],
  [/cloudfront\.net$/i, "Amazon CloudFront"],
  [/akamai(technologies|edge)?\.(com|net)$|akamaitechnologies|\.akam\.net$/i, "Akamai CDN"],
  [/microsoft\.com$|msedge\.net$|azure(edge|fd)?\.(com|net)$|windows\.(com|net)$|live\.com$|office(365)?\.(com|net)$|msn\.com$|bing\.com$|trafficmanager\.net$|skype\.com$|xboxlive\.com$/i, "Microsoft"],
  [/fbcdn\.net$|facebook\.com$|whatsapp\.(net|com)$|instagram\.com$/i, "Meta"],
  [/cloudflare(-dns)?\.(com|net)$/i, "Cloudflare"],
  [/github(usercontent)?\.com$/i, "GitHub"],
  [/anthropic\.com$|claude\.ai$/i, "Anthropic"],
  [/openai\.com$/i, "OpenAI"],
  [/spotify\.(com|net)$|spotifycdn/i, "Spotify"],
  [/discord(app)?\.(com|net|gg)$/i, "Discord"],
  [/fastly\.net$/i, "Fastly CDN"],
  [/steam(content|powered|static)?\.com$|valve\.net$/i, "Valve (Steam)"],
  [/apple\.com$|icloud\.com$/i, "Apple"],
  [/brave\.com$|bravesoftware\.com$/i, "Brave"],
  [/opera(software)?\.(com|net)$/i, "Opera"],
  [/zoom\.us$/i, "Zoom"],
  [/linode|digitalocean|hetzner|ovh\.net|contabo|vultr/i, "Cloud hosting"],
];

export function orgOf(host: string | null): string | null {
  if (!host) return null;
  for (const [re, name] of ORGS) if (re.test(host.replace(/\.$/, ""))) return name;
  return null;
}

/** The rating for one connection, with every reason that contributed. */
export function classify(c: Pick<Connection, "processName" | "exePath" | "remotePort" | "remoteScope" | "pid">, sig: Signature | null, host: string | null): { risk: Risk; reasons: string[] } {
  const bad: string[] = [];
  const odd: string[] = [];
  const good: string[] = [];
  const exe = c.exePath ?? "";
  const name = (c.processName ?? "").toLowerCase();
  const publicNet = c.remoteScope === "public";

  if (exe && USER_WRITABLE.some((r) => r.test(exe))) bad.push(`Runs from a temporary or download folder (${exe}). Malware often starts from these folders; installers do too.`);
  if (exe && SYSTEM_NAMES.has(name) && !/^[a-z]:\\windows\\/i.test(exe)) bad.push(`Uses the name of a Windows system program (${c.processName}) but runs from outside the Windows folder.`);
  if (c.remotePort != null && BAD_PORTS[c.remotePort]) bad.push(`Connects to port ${c.remotePort}, ${BAD_PORTS[c.remotePort]}.`);
  if (sig && (sig.status === "HashMismatch" || sig.status === "NotTrusted")) bad.push(`Its digital signature is ${sig.status === "HashMismatch" ? "broken (the file was changed after signing)" : "not trusted by Windows"}.`);

  if (sig?.status === "NotSigned") odd.push("The program isn't digitally signed, so its publisher can't be verified.");
  if (publicNet && c.remotePort != null && !COMMON.has(c.remotePort) && !BAD_PORTS[c.remotePort]) odd.push(`Uses a non-standard port (${c.remotePort}) on the internet.`);
  if (publicNet && !host && sig?.status === "NotSigned") odd.push("The destination has no public name (reverse DNS) and the program isn't signed.");
  if (!exe && SYSTEM_NAMES.has(name)) good.push("Windows system process (Windows hides its location unless ORBIT runs as administrator).");

  if (sig?.status === "Valid") good.push(`Signed by ${sig.signer ?? "a trusted publisher"}.`);
  if (c.remotePort != null && (c.remotePort === 443 || c.remotePort === 853 || c.remotePort === 993 || c.remotePort === 995 || c.remotePort === 465)) good.push("Encrypted (TLS) connection.");
  if (host) good.push(`Destination identified as ${host}${orgOf(host) ? ` (${orgOf(host)})` : ""}.`);
  if (!publicNet) good.push("Stays on your local network.");
  if (c.remotePort === 80) odd.push("Plain HTTP: anyone on the network path could read this traffic.");

  if (bad.length) return { risk: "suspicious", reasons: [...bad, ...odd] };
  if (odd.length) return { risk: "unusual", reasons: [...odd, ...good] };
  if (sig?.status === "Valid" && (host || !publicNet)) return { risk: "trusted", reasons: good };
  return { risk: "normal", reasons: good.length ? good : ["Nothing stands out about this connection."] };
}

const sigCache = new Map<string, Signature>();
let sigJob: Promise<void> | null = null;

/** Starts checking signatures of programs not seen yet; results land in the cache for the next poll. */
function refreshSignatures(paths: string[]) {
  if (sigJob) return;
  const todo = [...new Set(paths)].filter((p) => p && isAbsolute(p) && p.length < 1024 && !sigCache.has(p)).slice(0, 40);
  if (!todo.length) return;
  sigJob = ps<{ path: string; status: string; signer: string | null }>("signatures", { paths: todo }, 60_000)
    .then((rows) => {
      for (const r of rows) sigCache.set(r.path, { status: r.status, signer: r.signer });
    })
    .catch(() => {})
    .finally(() => {
      for (const p of todo) if (!sigCache.has(p)) sigCache.set(p, { status: "Error", signer: null });
      sigJob = null;
    });
}

const within = <T,>(p: Promise<T>, ms: number, fallback: T) => Promise.race([p, new Promise<T>((r) => setTimeout(() => r(fallback), ms))]);

export async function flows(db: Db): Promise<FlowSnapshot> {
  const snap = await snapshot(1500);
  const live = snap.connections.filter((c) => c.remoteAddr && c.remoteScope !== "loopback" && c.remoteScope !== "unspecified" && c.state !== "LISTEN" && c.state !== "TIME_WAIT");
  refreshSignatures(live.map((c) => c.exePath ?? "").filter(Boolean));
  const sigs = sigCache;
  const names = getSetting<boolean>(db, "network.resolveHostnames") ? await within(resolveHosts([...new Set(live.filter((c) => c.remoteScope === "public").map((c) => c.remoteAddr!))]), 2000, []) : [];
  const hostOf = new Map(names.filter((n) => n.hostname).map((n) => [n.ip, n.hostname as string]));
  const counts: Record<Risk, number> = { trusted: 0, normal: 0, unusual: 0, suspicious: 0 };
  const conns = live.map((c): FlowConn => {
    const sig = c.exePath ? sigs.get(c.exePath) ?? null : null;
    const host = hostOf.get(c.remoteAddr!) ?? null;
    const { risk, reasons } = classify(c, sig, host);
    counts[risk]++;
    return {
      id: `${c.protocol}|${c.localPort}|${c.remoteAddr}|${c.remotePort}|${c.pid}`,
      pid: c.pid,
      app: c.processName ?? (c.pid ? `PID ${c.pid}` : "Unknown"),
      exePath: c.exePath,
      protocol: c.protocol,
      state: c.state,
      localPort: c.localPort,
      remoteAddr: c.remoteAddr!,
      remotePort: c.remotePort,
      scope: c.remoteScope ?? "unknown",
      host,
      org: orgOf(host),
      service: c.remotePort != null ? SERVICES[c.remotePort] ?? `Port ${c.remotePort}` : c.protocol,
      risk,
      reasons,
      signer: sig?.signer ?? null,
      signature: sig?.status ?? null,
    };
  });
  return { observedAt: snap.observedAt, elevated: snap.elevated, conns, counts };
}
