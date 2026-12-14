import { describe, expect, it } from "vitest";
import type { GeoConn } from "@/shared/types";
import { angleBetween, BY_CODE, groupByCountry, latLonToXyz } from "./geo-math";

const conn = (id: string, country: string | null, app: string, risk: GeoConn["risk"]): GeoConn => ({
  id, country, app, risk, pid: 1, exePath: null, protocol: "TCP", state: "Established", localPort: 5000, remoteAddr: "1.2.3.4", remotePort: 443,
  scope: "public", host: null, org: null, service: "HTTPS", reasons: [], signer: null, signature: null,
});

describe("globe maths", () => {
  it("puts points on the unit sphere where three.js textures expect them", () => {
    const [x, y, z] = latLonToXyz(0, 0);
    expect(Math.hypot(x, y, z)).toBeCloseTo(1);
    expect(latLonToXyz(90, 0)[1]).toBeCloseTo(1); // north pole is +Y
    expect(latLonToXyz(0, 0)[2]).toBeCloseTo(0); // lon 0 sits on the X axis (seam at -180)
  });
  it("measures great-circle angles", () => {
    expect(angleBetween([0, 0], [180, 0])).toBeCloseTo(Math.PI);
    expect(angleBetween([36.8, -1.3], [36.8, -1.3])).toBeCloseTo(0);
  });
  it("knows countries by ISO code, including small ones", () => {
    expect(BY_CODE.get("KE")?.n).toBe("Kenya");
    expect(BY_CODE.get("SG")).toBeDefined();
  });
  it("groups connections by country with the worst risk, busiest first", () => {
    const g = groupByCountry([conn("1", "US", "Chrome", "trusted"), conn("2", "US", "tool", "unusual"), conn("3", "NL", "Spotify", "normal"), conn("4", null, "x", "trusted")]);
    expect(g.map((x) => [x.code, x.conns.length, x.risk])).toEqual([["US", 2, "unusual"], ["NL", 1, "normal"]]);
    expect(groupByCountry([conn("1", "US", "Chrome", "trusted"), conn("2", "US", "tool", "unusual")], "flagged").map((x) => x.conns.length)).toEqual([1]);
    expect(groupByCountry([conn("1", "US", "Chrome", "trusted"), conn("3", "NL", "Spotify", "normal")], "all", "Spotify").map((x) => x.code)).toEqual(["NL"]);
  });
});
