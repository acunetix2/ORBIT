// Offline IP -> country for the network globe. The table (DB-IP "IP to Country Lite", CC BY 4.0)
// ships inside ORBIT and is searched locally: no address is ever sent to a lookup service.
// Format: see scripts/geo-data.mjs.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Db } from "../db/database";
import { sysTool } from "../installer/shared";
import * as netflow from "./netflow";

export interface GeoTable {
  codes: string[];
  s4: Uint32Array;
  c4: Uint16Array;
  s6hi: Uint32Array;
  s6lo: Uint32Array;
  c6: Uint16Array;
}

export function parseTable(buf: Buffer): GeoTable {
  if (buf.toString("ascii", 0, 4) !== "OGEO" || buf.readUInt32LE(4) !== 1) throw new Error("not an ORBIT geo table");
  const n4 = buf.readUInt32LE(8);
  const n6 = buf.readUInt32LE(12);
  const nc = buf.readUInt16LE(16);
  let o = 18;
  const codes: string[] = [];
  for (let i = 0; i < nc; i++, o += 2) codes.push(buf.toString("ascii", o, o + 2));
  // Copy into typed arrays (the file offsets aren't 4-byte aligned).
  const s4 = new Uint32Array(n4);
  for (let i = 0; i < n4; i++, o += 4) s4[i] = buf.readUInt32LE(o);
  const c4 = new Uint16Array(n4);
  for (let i = 0; i < n4; i++, o += 2) c4[i] = buf.readUInt16LE(o);
  const s6hi = new Uint32Array(n6);
  const s6lo = new Uint32Array(n6);
  for (let i = 0; i < n6; i++, o += 8) {
    s6hi[i] = buf.readUInt32LE(o);
    s6lo[i] = buf.readUInt32LE(o + 4);
  }
  const c6 = new Uint16Array(n6);
  for (let i = 0; i < n6; i++, o += 2) c6[i] = buf.readUInt16LE(o);
  return { codes, s4, c4, s6hi, s6lo, c6 };
}

function ipv4(s: string): number | null {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(s);
  if (!m) return null;
  const o = m.slice(1).map(Number);
  return o.some((x) => x > 255) ? null : ((o[0] << 24) >>> 0) + (o[1] << 16) + (o[2] << 8) + o[3];
}

/** First 64 bits of an IPv6 address as [hi, lo], or null. */
function ipv6(s: string): [number, number] | null {
  const a = s.split("%")[0].toLowerCase();
  if (!/^[0-9a-f:.]+$/.test(a) || (a.match(/::/g) ?? []).length > 1) return null;
  const [head, tail] = a.split("::");
  const h = head ? head.split(":") : [];
  const t = tail !== undefined ? (tail ? tail.split(":") : []) : [];
  if (h.length + t.length > 8 || (tail === undefined && h.length !== 8 && !a.includes("."))) return null;
  const g = [...h, ...Array(Math.max(0, 8 - h.length - t.length)).fill("0"), ...t].slice(0, 4).map((x) => parseInt(x || "0", 16));
  if (g.some((x) => !Number.isFinite(x) || x > 0xffff)) return null;
  return [((g[0] << 16) | g[1]) >>> 0, ((g[2] << 16) | g[3]) >>> 0];
}

/** ISO country code for an IP address, or null (private, unknown, malformed). */
export function lookupIn(t: GeoTable, ip: string): string | null {
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip);
  const n = ipv4(mapped ? mapped[1] : ip);
  let c = 0xffff;
  if (n != null) {
    let lo = 0;
    let hi = t.s4.length - 1;
    let best = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (t.s4[mid] <= n) {
        best = mid;
        lo = mid + 1;
      } else hi = mid - 1;
    }
    if (best >= 0) c = t.c4[best];
  } else {
    const v = ipv6(ip);
    if (!v) return null;
    let lo = 0;
    let hi = t.s6hi.length - 1;
    let best = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      const le = t.s6hi[mid] < v[0] || (t.s6hi[mid] === v[0] && t.s6lo[mid] <= v[1]);
      if (le) {
        best = mid;
        lo = mid + 1;
      } else hi = mid - 1;
    }
    if (best >= 0) c = t.c6[best];
  }
  return c === 0xffff ? null : (t.codes[c] ?? null);
}

let table: GeoTable | null | undefined;
function load(): GeoTable | null {
  if (table !== undefined) return table;
  const file = join(__dirname, "ip-country.bin");
  try {
    table = existsSync(file) ? parseTable(readFileSync(file)) : null;
  } catch {
    table = null;
  }
  return table;
}

export const lookup = (ip: string) => {
  const t = load();
  return t ? lookupIn(t, ip) : null;
};

/** The country Windows is set to (Settings > Time & language > Region), used as "you are here". */
let home: string | null | undefined;
async function homeRegion(): Promise<string | null> {
  if (home !== undefined) return home;
  try {
    const out = await sysTool("reg.exe", ["query", "HKCU\\Control Panel\\International\\Geo", "/v", "Name"]);
    home = /Name\s+REG_SZ\s+([A-Z]{2})\b/.exec(out)?.[1] ?? null;
  } catch {
    home = null;
  }
  return home;
}

export async function connections(db: Db) {
  const [snap, h] = await Promise.all([netflow.flows(db), homeRegion()]);
  const ready = load() != null;
  return {
    observedAt: snap.observedAt,
    home: h,
    ready,
    conns: snap.conns.map((c) => ({ ...c, country: c.scope === "public" && ready ? lookup(c.remoteAddr) : null })),
  };
}
