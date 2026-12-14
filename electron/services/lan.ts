// Devices on the network this PC is connected to. Reads Windows' neighbour (ARP) table; a scan
// (only on a click) first pings each address of a private subnet once so idle devices show up.
// No traffic is read. MACs and names come from the network, so they are treated as untrusted text.
import type { Db } from "../db/database";
import { recordActivity } from "../db/repo";
import { ps } from "../platform/powershell";

export interface LanDevice {
  ip: string;
  mac: string;
  name: string | null;
  kind: "router" | "this-pc" | "phone" | "computer" | "tv" | "printer" | "device";
  /** Locally administered MAC: a phone or laptop using a private (random) address. */
  privateMac: boolean;
  state: string;
}

export interface LanScan {
  ok: boolean;
  reason?: "offline" | "noip";
  iface: string;
  adapter: string;
  network: string;
  ip: string;
  gateway: string;
  privateRange: boolean;
  scannable: boolean;
  scanned: boolean;
  devices: LanDevice[];
  at: string;
}

interface Row {
  ok: boolean;
  reason?: string;
  iface?: string;
  desc?: string;
  ip?: string;
  prefix?: number;
  gw?: string;
  mac?: string;
  host?: string;
  private?: boolean;
  sweepable?: boolean;
  swept?: boolean;
  network?: string;
  devices?: { ip?: string; mac?: string; state?: string; name?: string | null }[] | { ip?: string; mac?: string; state?: string; name?: string | null };
}

const IPV4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;
const MAC = /^[0-9A-F]{2}(-[0-9A-F]{2}){5}$/i;
const text = (v: unknown, max = 120) => (typeof v === "string" ? v.replace(/[\u0000-\u001f]/g, "").trim().slice(0, max) : "");

export function isIpv4(v: string) {
  const m = IPV4.exec(v);
  return !!m && m.slice(1).every((x) => Number(x) <= 255);
}

/** Second hex digit 2, 6, A or E: a locally administered (often randomised) address. */
export function isPrivateMac(mac: string) {
  return MAC.test(mac) && (parseInt(mac.slice(0, 2), 16) & 0x02) === 0x02;
}

/** A best guess from the device's network name. */
export function kindOf(name: string | null, privateMac: boolean): LanDevice["kind"] {
  const n = (name ?? "").toLowerCase();
  if (/iphone|ipad|android|galaxy|pixel|redmi|xiaomi|huawei|oppo|vivo|tecno|infinix|itel|oneplus|nokia|-phone|phone-/.test(n)) return "phone";
  if (/desktop-|laptop-|macbook|imac|-pc\b|^pc-|thinkpad|surface|notebook/.test(n)) return "computer";
  if (/tv|chromecast|roku|firestick|fire-tv|bravia|webos|tizen|android-tv/.test(n)) return "tv";
  if (/printer|epson|canon|hp[-_]?[0-9a-f]{6}|brother|laserjet|deskjet/.test(n)) return "printer";
  return privateMac ? "phone" : "device";
}

const ipNum = (ip: string) => ip.split(".").reduce((a, x) => a * 256 + Number(x), 0);

export function parse(r: Row | undefined, now = new Date()): LanScan {
  const empty: LanScan = { ok: false, iface: "", adapter: "", network: "", ip: "", gateway: "", privateRange: false, scannable: false, scanned: false, devices: [], at: now.toISOString() };
  if (!r || !r.ok) return { ...empty, reason: r?.reason === "noip" ? "noip" : "offline" };
  const ip = isIpv4(text(r.ip)) ? text(r.ip) : "";
  const gateway = isIpv4(text(r.gw)) ? text(r.gw) : "";
  const list = Array.isArray(r.devices) ? r.devices : r.devices ? [r.devices] : [];
  const devices: LanDevice[] = [];
  const seen = new Set<string>();
  for (const d of list) {
    const dip = text(d.ip);
    const mac = text(d.mac).toUpperCase();
    if (!isIpv4(dip) || !MAC.test(mac) || seen.has(dip)) continue;
    seen.add(dip);
    const name = text(d.name, 253).replace(/\.$/, "") || null;
    const pm = isPrivateMac(mac);
    devices.push({ ip: dip, mac, name, privateMac: pm, state: text(d.state, 20), kind: dip === gateway ? "router" : kindOf(name, pm) });
  }
  const selfMac = text(r.mac).toUpperCase();
  if (ip && !seen.has(ip)) devices.push({ ip, mac: MAC.test(selfMac) ? selfMac : "", name: text(r.host, 63) || null, privateMac: isPrivateMac(selfMac), state: "Self", kind: "this-pc" });
  const order = { router: 0, "this-pc": 1 } as Record<string, number>;
  devices.sort((a, b) => (order[a.kind] ?? 2) - (order[b.kind] ?? 2) || ipNum(a.ip) - ipNum(b.ip));
  return {
    ok: true,
    iface: text(r.iface, 80),
    adapter: text(r.desc, 120),
    network: text(r.network, 20),
    ip,
    gateway,
    privateRange: !!r.private,
    scannable: !!r.sweepable,
    scanned: !!r.swept,
    devices,
    at: now.toISOString(),
  };
}

let last: LanScan | null = null;

/** sweep: ping the subnet first (logged). Without it, just what Windows already knows. */
export async function devices(db: Db, sweep: boolean): Promise<LanScan> {
  if (!sweep && last && Date.now() - Date.parse(last.at) < 15_000) return last;
  const [row] = await ps<Row>("lan_devices", { sweep }, sweep ? 90_000 : 30_000);
  const res = parse(row);
  // Devices a scan found stay in Windows' neighbour table for a while, so plain refreshes keep showing them.
  last = res;
  if (sweep && res.ok) recordActivity(db, { module: "wifi", kind: "lan_scan", severity: "info", title: `Scanned ${res.network} for devices: ${res.devices.length} found`, detail: res.iface });
  return res;
}
