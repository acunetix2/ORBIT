import { describe, expect, it, vi } from "vitest";

vi.mock("../platform/powershell", () => ({ ps: vi.fn() }));
vi.mock("../db/repo", () => ({ recordActivity: vi.fn() }));
const { parse, isPrivateMac, kindOf, isIpv4 } = await import("./lan");

describe("lan devices", () => {
  it("parses and validates what Windows reports", () => {
    const r = parse({
      ok: true,
      iface: "Wi-Fi",
      desc: "Intel",
      ip: "192.168.1.20",
      prefix: 24,
      gw: "192.168.1.1",
      mac: "40-74-E0-4C-56-AD",
      host: "MYPC",
      private: true,
      sweepable: true,
      swept: true,
      network: "192.168.1.0/24",
      devices: [
        { ip: "192.168.1.1", mac: "a0-b1-c2-d3-e4-f5", state: "Reachable", name: null },
        { ip: "192.168.1.33", mac: "DA-11-22-33-44-55", state: "Stale", name: "Galaxy-S23.lan." },
        { ip: "192.168.1.9", mac: "00-11-22-33-44-55", state: "Stale", name: "DESKTOP-AB12" },
        { ip: "999.1.1.1", mac: "00-11-22-33-44-55", state: "Stale", name: "bad ip" },
        { ip: "192.168.1.10", mac: "<script>", state: "Stale", name: "bad mac" },
      ],
    });
    expect(r.devices.map((d) => [d.ip, d.kind])).toEqual([
      ["192.168.1.1", "router"],
      ["192.168.1.20", "this-pc"],
      ["192.168.1.9", "computer"],
      ["192.168.1.33", "phone"],
    ]);
    expect(r.devices[0].mac).toBe("A0-B1-C2-D3-E4-F5");
    expect(r.devices.find((d) => d.ip === "192.168.1.33")?.name).toBe("Galaxy-S23.lan");
    expect(r.scanned).toBe(true);
  });

  it("accepts a single device object and reports offline", () => {
    expect(parse({ ok: true, ip: "10.0.0.5", gw: "10.0.0.1", devices: { ip: "10.0.0.1", mac: "2A-DE-4E-5B-43-F1", state: "Reachable" } }).devices.map((d) => d.kind)).toEqual(["router", "this-pc"]);
    expect(parse({ ok: false, reason: "offline" })).toMatchObject({ ok: false, reason: "offline", devices: [] });
    expect(parse(undefined).ok).toBe(false);
  });

  it("recognises private MACs, names and addresses", () => {
    expect(isPrivateMac("DA-11-22-33-44-55")).toBe(true);
    expect(isPrivateMac("00-11-22-33-44-55")).toBe(false);
    expect(kindOf("iPhone", false)).toBe("phone");
    expect(kindOf("LivingRoom-TV", false)).toBe("tv");
    expect(kindOf(null, true)).toBe("phone");
    expect(kindOf(null, false)).toBe("device");
    expect(isIpv4("192.168.0.256")).toBe(false);
  });
});
