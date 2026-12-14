import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";

vi.mock("electron", () => ({ app: { getVersion: () => "0.1.0", isPackaged: false, getPath: () => "C:\\tmp" }, net: { fetch: vi.fn() } }));

import { lookupIn, parseTable } from "./geo";

const t = parseTable(readFileSync("electron/data/ip-country.bin"));

describe("offline IP geolocation", () => {
  it("loads the bundled table", () => {
    expect(t.s4.length).toBeGreaterThan(100_000);
    expect(t.s6hi.length).toBeGreaterThan(100_000);
    // Range starts must be sorted for binary search.
    for (let i = 1; i < t.s4.length; i++) if (t.s4[i] <= t.s4[i - 1]) throw new Error(`unsorted at ${i}`);
  });
  it("finds the country of well-known public addresses", () => {
    expect(lookupIn(t, "8.8.8.8")).toBe("US");
    expect(lookupIn(t, "::ffff:8.8.8.8")).toBe("US");
    expect(lookupIn(t, "2001:4860:4860::8888")).toMatch(/^[A-Z]{2}$/); // IPv6 resolves (DB-IP places this block by its own data)
    expect(lookupIn(t, "193.0.6.139")).toBe("NL"); // RIPE NCC, Amsterdam
    expect(lookupIn(t, "196.216.2.1")).toMatch(/^[A-Z]{2}$/); // AFRINIC block
  });
  it("returns nothing for private, reserved or malformed input", () => {
    expect(lookupIn(t, "192.168.1.1")).toBeNull();
    expect(lookupIn(t, "10.0.0.1")).toBeNull();
    expect(lookupIn(t, "not-an-ip")).toBeNull();
    expect(lookupIn(t, "300.1.1.1")).toBeNull();
    expect(lookupIn(t, "1::2::3")).toBeNull();
  });
});
