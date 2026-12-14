import { describe, expect, it } from "vitest";
import type { BatteryPoint, Connection, DnsTest, InterfaceInfo, ListeningPort, PingStats } from "@/shared/types";
import { toCsv } from "@/shared/export";
import { dischargeRatePctPerHour, healthBand, healthPercent, recommendations } from "./battery-intelligence/health";
import { explain } from "./log-analyzer/explain";
import { detectSensitive, detectSpikes, fromWinEvents, groupEntries, levelFrom, parseText, redact, signatureOf } from "./log-analyzer/parser";
import { analyze } from "./network-activity/heuristics";
import { diagnose } from "./network-troubleshooter/diagnosis";
import { explainPort, groupPorts } from "./local-development/ports";

describe("log parser", () => {
  it("parses JSON Lines with levels and timestamps", () => {
    const [e] = parseText('{"time":"2024-05-01T10:00:00Z","level":"error","msg":"db down","logger":"api"}');
    expect(e).toMatchObject({ level: "error", message: "db down", source: "api", ts: "2024-05-01T10:00:00.000Z", line: 1 });
  });
  it("parses pino numeric levels", () => {
    expect(levelFrom(50)).toBe("critical");
    expect(levelFrom(40)).toBe("error");
    expect(levelFrom(30)).toBe("warning");
  });
  it("parses plain text with ISO timestamps and levels", () => {
    const [e] = parseText("2024-05-01 10:00:00,123 WARN [main] cache miss for key 42");
    expect(e.level).toBe("warning");
    expect(e.ts).toBe(new Date("2024-05-01T10:00:00.123").toISOString());
  });
  it("parses Apache timestamps", () => {
    const [e] = parseText('127.0.0.1 - - [10/Oct/2024:13:55:36 +0000] "GET / HTTP/1.1" 500 12');
    expect(e.ts).toBe("2024-10-10T13:55:36.000Z");
  });
  it("joins stack trace continuation lines and preserves raw text", () => {
    const text = "2024-05-01T10:00:00Z ERROR boom\n    at foo (a.js:1:1)\n    at bar (b.js:2:2)\n2024-05-01T10:00:01Z INFO ok";
    const es = parseText(text);
    expect(es).toHaveLength(2);
    expect(es[0].raw).toContain("at bar");
    expect(es[1].line).toBe(4);
  });
  it("normalises signatures so similar messages group", () => {
    expect(signatureOf("timeout after 3000ms connecting to 10.0.0.5:5432")).toBe(signatureOf("timeout after 1500ms connecting to 10.0.0.9:5432"));
    const groups = groupEntries(parseText("ERROR user 1 failed\nERROR user 2 failed\nERROR user 3 failed\nINFO hi"));
    expect(groups[0]).toMatchObject({ count: 3, level: "error" });
  });
  it("detects error spikes and ignores steady noise", () => {
    const lines: string[] = [];
    for (let m = 0; m < 30; m++) lines.push(`2024-05-01T10:${String(m).padStart(2, "0")}:00Z ERROR steady`);
    for (let k = 0; k < 20; k++) lines.push(`2024-05-01T10:15:${String(k).padStart(2, "0")}Z ERROR burst`);
    const { spikes } = detectSpikes(parseText(lines.join("\n")));
    expect(spikes).toHaveLength(1);
    expect(spikes[0].count).toBe(21);
  });
  it("maps Windows events and explains known IDs", () => {
    const [e] = fromWinEvents([{ ts: "2024-01-01T00:00:00Z", level: 1, eventId: 41, provider: "Microsoft-Windows-Kernel-Power", recordId: 1, message: "The system has rebooted without cleanly shutting down first.", channel: "System" }]);
    expect(e.level).toBe("critical");
    expect(explain(e)?.rule).toBe("win-kernel-power-41");
  });
  it("explains common error text but not unknown text", () => {
    expect(explain(parseText("Error: listen EADDRINUSE: address already in use :::3000")[0])?.rule).toBe("eaddrinuse");
    expect(explain(parseText("INFO everything is fine")[0])).toBeNull();
  });
  it("detects and redacts secrets", () => {
    const s = "login password=hunter22 token: Bearer abcdefghijklmnopqrstuvwxyz api_key=AKIAABCDEFGHIJKLMNOP user bob@example.com";
    expect(detectSensitive(s)).toEqual(expect.arrayContaining(["password", "bearer token", "AWS access key", "email address"]));
    const r = redact(s);
    expect(r).not.toContain("hunter22");
    expect(r).not.toContain("abcdefghijklmnop");
    expect(r).not.toContain("bob@example.com");
  });
});

const conn = (p: Partial<Connection>): Connection => ({
  protocol: "TCP", family: "IPv4", localAddr: "192.168.1.2", localPort: 50000, remoteAddr: "93.184.216.34", remotePort: 443,
  state: "ESTABLISHED", pid: 100, processName: "app.exe", exePath: "C:\\Program Files\\App\\app.exe", remoteScope: "public", localScope: "private", ...p,
});

describe("network heuristics", () => {
  it("flags temp-folder executables with internet connections", () => {
    const f = analyze([conn({ exePath: "C:\\Users\\me\\AppData\\Local\\Temp\\x.exe", processName: "x.exe" })]);
    expect(f.map((x) => x.id)).toContain("temp-100");
  });
  it("flags services listening on all interfaces, but not system ones", () => {
    const f = analyze([
      conn({ state: "LISTEN", localAddr: "0.0.0.0", localScope: "unspecified", remoteAddr: null, remotePort: null, remoteScope: null, localPort: 3000 }),
      conn({ pid: 4, processName: "System", state: "LISTEN", localAddr: "0.0.0.0", localScope: "unspecified", remoteAddr: null, remotePort: null, remoteScope: null, localPort: 445 }),
    ]);
    expect(f.filter((x) => x.id.startsWith("exposed"))).toHaveLength(1);
  });
  it("does not flag ordinary connections", () => {
    expect(analyze([conn({})])).toEqual([]);
  });
});

describe("battery health", () => {
  it("computes health from full vs design capacity", () => {
    expect(healthPercent({ energyFullWh: 23.05, energyDesignWh: 54.06 })).toBeCloseTo(42.64, 1);
    expect(healthPercent({ energyFullWh: null, energyDesignWh: 50 })).toBeNull();
    expect(healthBand(42.6)?.label).toBe("Worn");
    expect(healthBand(90)?.label).toBe("Good");
  });
  it("needs 20+ minutes of discharge before estimating a rate", () => {
    const p = (min: number, pct: number, state = "discharging"): BatteryPoint => ({ ts: new Date(Date.UTC(2024, 0, 1, 10, min)).toISOString(), batteryIndex: 0, percent: pct, state, energyRateW: null, temperatureC: null });
    expect(dischargeRatePctPerHour([p(0, 80), p(10, 78)])).toBeNull();
    expect(dischargeRatePctPerHour([p(0, 90, "charging"), p(5, 80), p(35, 70)])).toBeCloseTo(20, 5);
  });
  it("grounds recommendations in observed values", () => {
    const tips = recommendations({ index: 0, vendor: null, model: null, serial: null, technology: null, state: "full", percent: 99, energyWh: 23, energyFullWh: 23, energyDesignWh: 54, energyRateW: 0, voltageV: 16.7, temperatureC: null, cycleCount: 1161, timeToEmptySecs: null, timeToFullSecs: null, designSource: null }, 42.6, []);
    expect(tips.map((t) => t.id)).toEqual(["wear", "cycles", "plugged"]);
  });
});

const iface = (p: Partial<InterfaceInfo>): InterfaceInfo => ({
  index: 1, name: "Wi-Fi", friendlyName: "Wi-Fi", description: null, kind: "Ethernet 802.3", mac: null, ipv4: ["192.168.1.29 / 255.255.255.0"], ipv6: [],
  gatewayIpv4: ["192.168.1.1"], gatewayIpv6: [], dnsServers: ["192.168.1.1"], isUp: true, isLoopback: false, isDefault: true, dhcp: true, linkSpeedBps: null, ...p,
});
const ping = (p: Partial<PingStats>): PingStats => ({ target: "1.1.1.1", address: "1.1.1.1", sent: 4, received: 4, lossPercent: 0, minMs: 10, avgMs: 12, maxMs: 15, jitterMs: 2, samples: [], statuses: [], ...p });
const dnsOk: DnsTest = { domain: "example.com", systemResolverOk: true, systemResolverMs: 20, systemAddresses: ["1.2.3.4"], systemError: null, servers: [{ server: "192.168.1.1", outcome: "answered", rttMs: 10, answers: ["1.2.3.4"] }] };

describe("network diagnosis", () => {
  it("reports healthy networks as such", () => {
    const f = diagnose({ interfaces: [iface({})], gatewayPing: ping({ target: "192.168.1.1" }), dns: dnsOk, publicPings: [ping({})] });
    expect(f[0].id).toBe("ok");
  });
  it("detects DNS failure distinct from connectivity", () => {
    const f = diagnose({ interfaces: [iface({})], dns: { ...dnsOk, systemResolverOk: false, systemError: "ENOTFOUND", servers: [{ server: "192.168.1.1", outcome: "timeout", rttMs: null, answers: [] }] }, publicTcp: [{ target: "1.1.1.1", port: 443, address: "1.1.1.1", connected: true, connectMs: 20, error: null }] });
    expect(f.find((x) => x.id === "dns-fail")?.severity).toBe("critical");
    expect(f.find((x) => x.id === "no-internet")).toBeUndefined();
  });
  it("does not treat blocked ping as an outage when TCP works", () => {
    const f = diagnose({ interfaces: [iface({})], publicPings: [ping({ received: 0, lossPercent: 100, avgMs: null })], publicTcp: [{ target: "1.1.1.1", port: 443, address: "1.1.1.1", connected: true, connectMs: 20, error: null }] });
    expect(f.map((x) => x.id)).toContain("icmp-blocked");
    expect(f.map((x) => x.id)).not.toContain("no-internet");
  });
  it("detects self-assigned addresses and loss", () => {
    const f = diagnose({ interfaces: [iface({ ipv4: ["169.254.10.2 / 255.255.0.0"] })], publicPings: [ping({ received: 3, lossPercent: 25 })] });
    expect(f.map((x) => x.id)).toEqual(expect.arrayContaining(["apipa", "loss-1.1.1.1"]));
  });
});

describe("ports", () => {
  const lp = (p: Partial<ListeningPort>): ListeningPort => ({ protocol: "TCP", family: "IPv4", port: 3000, bindAddr: "127.0.0.1", bindScope: "loopback", pid: 10, processName: "node.exe", exePath: null, launchedByOrbit: false, managedRunId: null, ...p });
  it("groups, hints and detects shared ports", () => {
    const g = groupPorts([lp({}), lp({ pid: 11, family: "IPv6", bindAddr: "::1" }), lp({ port: 445, pid: 4, processName: "System", bindAddr: "0.0.0.0", bindScope: "unspecified" })]);
    expect(g).toHaveLength(2);
    expect(g[1]).toMatchObject({ port: 3000, conflict: true, devHint: "React / Next.js / Express", exposed: false });
    expect(g[0].exposed).toBe(true);
    expect(explainPort(3000, g)).toContain("node.exe");
    expect(explainPort(1234, g)).toContain("free");
  });
});

describe("export", () => {
  it("escapes CSV and neutralises formula injection", () => {
    expect(toCsv([{ a: '=HYPERLINK("x")', b: "x,y" }])).toBe('a,b\r\n"\'=HYPERLINK(""x"")","x,y"');
  });
});
