// New-device alerts: every few minutes ORBIT reads Windows' neighbour table for the network it is on
// (no scanning) and remembers each device's hardware address per network. A device never seen before
// on a network ORBIT already knows is reported once. The first visit to a network only records what
// is there, so joining a new network doesn't flood you with "new" devices.
import type { Db } from "../db/database";
import { recordActivity } from "../db/repo";
import * as lan from "./lan";
import type { LanDevice, LanScan } from "./lan";

export interface KnownDevice {
  network: string;
  mac: string;
  ip: string | null;
  name: string | null;
  firstSeen: string;
  lastSeen: string;
  trusted: boolean;
}

/** A network's identity: its router's hardware address (subnets like 192.168.1.0/24 repeat everywhere). */
export function networkKey(scan: LanScan): string | null {
  const router = scan.devices.find((d) => d.kind === "router");
  return router?.mac ? router.mac : null;
}

/** Record a scan; returns devices that are new on a network seen before. Pure apart from the database. */
export function remember(db: Db, scan: LanScan, now = new Date(), alert = true): LanDevice[] {
  const net = networkKey(scan);
  if (!scan.ok || !net) return [];
  const iso = now.toISOString();
  const knownNetwork = !!db.get("SELECT 1 FROM lan_known WHERE network = ? LIMIT 1", net);
  const fresh: LanDevice[] = [];
  db.tx(() => {
    for (const d of scan.devices) {
      if (!d.mac || d.kind === "this-pc") continue;
      const had = db.get<{ mac: string }>("SELECT mac FROM lan_known WHERE network = ? AND mac = ?", net, d.mac);
      if (had) db.run("UPDATE lan_known SET ip = ?, name = COALESCE(?, name), last_seen = ? WHERE network = ? AND mac = ?", d.ip, d.name, iso, net, d.mac);
      else {
        // Found by a manual scan (alert = false): probably always there, so never shown as new.
        db.run("INSERT INTO lan_known (network, mac, ip, name, first_seen, last_seen, quiet) VALUES (?, ?, ?, ?, ?, ?, ?)", net, d.mac, d.ip, d.name, iso, iso, alert ? 0 : 1);
        if (knownNetwork && alert) fresh.push(d);
      }
    }
  });
  for (const d of fresh)
    recordActivity(db, {
      module: "wifi",
      kind: "lan_new_device",
      severity: "notice",
      title: `New device on your network: ${d.name ?? d.ip}`,
      detail: `${d.ip}  ${d.mac}${d.privateMac ? "  (private address; phones change these)" : ""}\nNetwork ${scan.network} via ${scan.iface}`,
    });
  return fresh;
}

export async function sample(db: Db): Promise<LanDevice[]> {
  const scan = await lan.devices(db, false);
  return remember(db, scan);
}

/** A scan with what ORBIT remembers about each device (when first seen here, trusted, new). */
export function decorate(db: Db, scan: LanScan, now = Date.now()) {
  const key = networkKey(scan);
  const netFirst = key ? db.get<{ t: string }>("SELECT MIN(first_seen) AS t FROM lan_known WHERE network = ?", key)?.t : null;
  return {
    ...scan,
    key,
    devices: scan.devices.map((d) => {
      const k = key && d.mac ? db.get<{ first_seen: string; trusted: number; quiet: number }>("SELECT first_seen, trusted, quiet FROM lan_known WHERE network = ? AND mac = ?", key, d.mac) : undefined;
      const first = k ? Date.parse(k.first_seen) : null;
      const isNew = !!first && !!netFirst && first - Date.parse(netFirst) > 60_000 && now - first < 86400_000 && !k?.trusted && !k?.quiet;
      return { ...d, firstSeen: k?.first_seen ?? null, trusted: !!k?.trusted, isNew };
    }),
  };
}

export function known(db: Db): KnownDevice[] {
  return db
    .all<{ network: string; mac: string; ip: string | null; name: string | null; first_seen: string; last_seen: string; trusted: number }>(
      "SELECT network, mac, ip, name, first_seen, last_seen, trusted FROM lan_known ORDER BY last_seen DESC LIMIT 1000",
    )
    .map((r) => ({ network: r.network, mac: r.mac, ip: r.ip, name: r.name, firstSeen: r.first_seen, lastSeen: r.last_seen, trusted: !!r.trusted }));
}

export function trust(db: Db, network: string, mac: string, trusted: boolean) {
  const m = mac.toUpperCase();
  if (!/^[0-9A-F]{2}(-[0-9A-F]{2}){5}$/.test(m) || !/^[0-9A-F]{2}(-[0-9A-F]{2}){5}$/i.test(network)) return false;
  return Number(db.run("UPDATE lan_known SET trusted = ? WHERE network = ? AND mac = ?", trusted ? 1 : 0, network.toUpperCase(), m).changes) > 0;
}
