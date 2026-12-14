// Builds ORBIT's offline geography data. Run with `npm run geo-data` (needs internet once).
//
//   electron/data/ip-country.bin   IP range -> country, from DB-IP "IP to Country Lite"
//                                  (CC BY 4.0, https://db-ip.com). Looked up locally: no IP
//                                  address ever leaves the PC.
//   src/modules/network-activity/globe/countries.json
//                                  Country outlines (Natural Earth 1:110m) and label points for
//                                  every country (1:50m). Public domain, https://naturalearthdata.com
//
// ip-country.bin layout (little endian):
//   "OGEO" | u32 version=1 | u32 n4 | u32 n6 | u16 nc | nc x 2 ASCII country codes
//   n4 x u32 IPv4 range starts (sorted) | n4 x u16 country index (0xFFFF = no data)
//   n6 x (u32 hi, u32 lo) first 64 bits of IPv6 range starts | n6 x u16 country index
import { mkdirSync, writeFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";

const NE = "https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson";

async function get(url) {
  const r = await fetch(url, { headers: { "user-agent": "orbit-build" } });
  if (!r.ok) throw new Error(`${url}: ${r.status}`);
  return Buffer.from(await r.arrayBuffer());
}

async function dbip() {
  const now = new Date();
  for (let back = 0; back < 3; back++) {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - back, 1));
    const ym = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
    try {
      const gz = await get(`https://download.db-ip.com/free/dbip-country-lite-${ym}.csv.gz`);
      console.log(`DB-IP ${ym}: ${(gz.length / 1e6).toFixed(1)} MB`);
      return { csv: gunzipSync(gz).toString("utf8"), ym };
    } catch (e) {
      console.warn(String(e));
    }
  }
  throw new Error("DB-IP download failed");
}

const v4 = (s) => s.split(".").reduce((a, o) => a * 256 + Number(o), 0);
/** First 64 bits of an IPv6 address as [hi, lo] u32s. */
function v6(s) {
  let [head, tail] = s.split("::");
  const h = head ? head.split(":") : [];
  const t = tail !== undefined ? (tail ? tail.split(":") : []) : [];
  const groups = [...h, ...Array(8 - h.length - t.length).fill("0"), ...t].map((g) => parseInt(g || "0", 16));
  return [((groups[0] << 16) | groups[1]) >>> 0, ((groups[2] << 16) | groups[3]) >>> 0];
}

function pack({ csv }) {
  const codes = [];
  const idx = new Map();
  const ci = (c) => {
    if (!idx.has(c)) {
      idx.set(c, codes.length);
      codes.push(c);
    }
    return idx.get(c);
  };
  const r4 = [];
  const r6 = [];
  for (const line of csv.split("\n")) {
    const [a, b, c] = line.trim().split(",");
    if (!c || c === "ZZ") continue;
    if (a.includes(":")) r6.push([v6(a), v6(b), ci(c)]);
    else r4.push([v4(a), v4(b), ci(c)]);
  }
  // Merge neighbours with the same country; mark gaps with 0xFFFF.
  const s4 = [];
  for (const [s, e, c] of r4.sort((x, y) => x[0] - y[0])) {
    const last = s4.at(-1);
    if (last && last.c === c && last.e + 1 === s) last.e = e;
    else {
      if (last && last.e + 1 < s) s4.push({ s: last.e + 1, e: s - 1, c: 0xffff });
      s4.push({ s, e, c });
    }
  }
  // 64-bit prefixes need BigInt: doubles can't hold them exactly.
  const key = ([hi, lo]) => (BigInt(hi) << 32n) | BigInt(lo);
  const split = (k) => [Number(k >> 32n) >>> 0, Number(k & 0xffffffffn) >>> 0];
  const s6 = [];
  for (const [s, e, c] of r6.sort((x, y) => (key(x[0]) < key(y[0]) ? -1 : key(x[0]) > key(y[0]) ? 1 : 0))) {
    const last = s6.at(-1);
    if (last && last.c === c && key(last.e) + 1n >= key(s)) {
      if (key(e) > key(last.e)) last.e = e;
    } else {
      if (last && key(last.e) + 1n < key(s)) s6.push({ s: split(key(last.e) + 1n), e: split(key(s) - 1n), c: 0xffff });
      s6.push({ s, e, c });
    }
  }
  const size = 4 + 4 + 4 + 4 + 2 + codes.length * 2 + s4.length * 6 + s6.length * 10;
  const buf = Buffer.alloc(size);
  let o = 0;
  buf.write("OGEO", o, "ascii"); o += 4;
  buf.writeUInt32LE(1, o); o += 4;
  buf.writeUInt32LE(s4.length, o); o += 4;
  buf.writeUInt32LE(s6.length, o); o += 4;
  buf.writeUInt16LE(codes.length, o); o += 2;
  for (const c of codes) { buf.write(c.padEnd(2).slice(0, 2), o, "ascii"); o += 2; }
  for (const r of s4) { buf.writeUInt32LE(r.s >>> 0, o); o += 4; }
  for (const r of s4) { buf.writeUInt16LE(r.c, o); o += 2; }
  for (const r of s6) { buf.writeUInt32LE(r.s[0], o); buf.writeUInt32LE(r.s[1], o + 4); o += 8; }
  for (const r of s6) { buf.writeUInt16LE(r.c, o); o += 2; }
  console.log(`IPv4 ranges ${s4.length}, IPv6 ranges ${s6.length}, countries ${codes.length}, ${(size / 1e6).toFixed(2)} MB`);
  return buf;
}

const r1 = (n) => Math.round(n * 10) / 10;
const code = (p) => {
  for (const k of ["ISO_A2_EH", "ISO_A2", "WB_A2"]) if (p[k] && /^[A-Z]{2}$/.test(p[k])) return p[k];
  return null;
};

async function countries() {
  const [shapes, labels] = await Promise.all([get(`${NE}/ne_110m_admin_0_countries.geojson`), get(`${NE}/ne_50m_admin_0_countries.geojson`)]);
  const out = new Map();
  for (const f of JSON.parse(labels).features) {
    const a = code(f.properties);
    if (a && !out.has(a)) out.set(a, { a, n: f.properties.NAME, c: [r1(f.properties.LABEL_X), r1(f.properties.LABEL_Y)], p: [] });
  }
  for (const f of JSON.parse(shapes).features) {
    const a = code(f.properties);
    if (!a) continue;
    const polys = f.geometry.type === "Polygon" ? [f.geometry.coordinates] : f.geometry.coordinates;
    const entry = out.get(a) ?? { a, n: f.properties.NAME, c: [r1(f.properties.LABEL_X), r1(f.properties.LABEL_Y)], p: [] };
    entry.p = polys.map((rings) => rings.map((ring) => ring.flatMap(([x, y]) => [r1(x), r1(y)])));
    out.set(a, entry);
  }
  const list = [...out.values()].sort((x, y) => x.a.localeCompare(y.a));
  console.log(`countries.json: ${list.length} countries, ${list.filter((c) => c.p.length).length} with outlines`);
  return list;
}

const ip = await dbip();
mkdirSync("electron/data", { recursive: true });
writeFileSync("electron/data/ip-country.bin", pack(ip));
writeFileSync("electron/data/ip-country.txt", `DB-IP IP to Country Lite ${ip.ym} (CC BY 4.0, https://db-ip.com)\n`);
mkdirSync("src/modules/network-activity/globe", { recursive: true });
const list = await countries();
writeFileSync("src/modules/network-activity/globe/countries.json", JSON.stringify(list));
console.log("done");
