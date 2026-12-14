// Pure helpers for the network globe (no WebGL), so they can be unit-tested.
import type { FlowRisk, GeoConn } from "@/shared/types";
import raw from "./countries.json";

export interface Country {
  a: string;
  n: string;
  /** Label point [lon, lat]. */
  c: [number, number];
  /** Polygons: rings of flat [lon, lat, lon, lat, …]. */
  p: number[][][];
}

export const COUNTRIES = raw as unknown as Country[];
export const BY_CODE = new Map(COUNTRIES.map((c) => [c.a, c]));

const D = Math.PI / 180;

/** Latitude/longitude to a point on a sphere, matching three.js SphereGeometry's texture layout. */
export function latLonToXyz(lat: number, lon: number, r = 1): [number, number, number] {
  const phi = (90 - lat) * D;
  const theta = (lon + 180) * D;
  return [-r * Math.sin(phi) * Math.cos(theta), r * Math.cos(phi), r * Math.sin(phi) * Math.sin(theta)];
}

/** Great-circle angle between two [lon, lat] points, in radians. */
export function angleBetween(a: [number, number], b: [number, number]): number {
  const [l1, p1] = [a[0] * D, a[1] * D];
  const [l2, p2] = [b[0] * D, b[1] * D];
  const h = Math.sin((p2 - p1) / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin((l2 - l1) / 2) ** 2;
  return 2 * Math.asin(Math.min(1, Math.sqrt(h)));
}

const ORDER: FlowRisk[] = ["suspicious", "unusual", "normal", "trusted"];
export const worstRisk = (a: FlowRisk, b: FlowRisk) => (ORDER.indexOf(a) < ORDER.indexOf(b) ? a : b);

export interface CountryGroup {
  code: string;
  name: string;
  at: [number, number];
  conns: GeoConn[];
  apps: string[];
  risk: FlowRisk;
}

export type RiskFilter = "all" | "flagged" | "suspicious";

/** Connections grouped by destination country, busiest first. */
export function groupByCountry(conns: GeoConn[], filter: RiskFilter = "all", app: string | null = null): CountryGroup[] {
  const m = new Map<string, CountryGroup>();
  for (const c of conns) {
    if (!c.country) continue;
    if (filter === "flagged" && c.risk !== "unusual" && c.risk !== "suspicious") continue;
    if (filter === "suspicious" && c.risk !== "suspicious") continue;
    if (app && c.app !== app) continue;
    const meta = BY_CODE.get(c.country);
    if (!meta) continue;
    let g = m.get(c.country);
    if (!g) m.set(c.country, (g = { code: c.country, name: meta.n, at: meta.c, conns: [], apps: [], risk: "trusted" }));
    g.conns.push(c);
    if (!g.apps.includes(c.app)) g.apps.push(c.app);
    g.risk = worstRisk(g.risk, c.risk);
  }
  return [...m.values()].sort((x, y) => y.conns.length - x.conns.length || x.name.localeCompare(y.name));
}
