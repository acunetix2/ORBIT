import { describe, expect, it } from "vitest";
import {
  isUsbInfrastructure,
  normalizeAppName,
  parseTracertLine,
  parseUsbIds,
  scopeOf,
  stableId,
  summarizePing,
  tcpStateName,
} from "./parsers";
import { splitCommandLine, validHost, validateSetting } from "./validate";

describe("tcpStateName", () => {
  it("converts enum names", () => {
    expect(tcpStateName("Listen")).toBe("LISTEN");
    expect(tcpStateName("Established")).toBe("ESTABLISHED");
    expect(tcpStateName("TimeWait")).toBe("TIME_WAIT");
    expect(tcpStateName("SynReceived")).toBe("SYN_RECEIVED");
    expect(tcpStateName("FinWait1")).toBe("FIN_WAIT_1");
    expect(tcpStateName("DeleteTCB")).toBe("DELETE_TCB");
  });
});

describe("scopeOf", () => {
  it("classifies addresses", () => {
    expect(scopeOf("127.0.0.1")).toBe("loopback");
    expect(scopeOf("192.168.1.10")).toBe("private");
    expect(scopeOf("172.20.0.1")).toBe("private");
    expect(scopeOf("172.32.0.1")).toBe("public");
    expect(scopeOf("8.8.8.8")).toBe("public");
    expect(scopeOf("100.70.1.1")).toBe("cgnat");
    expect(scopeOf("0.0.0.0")).toBe("unspecified");
    expect(scopeOf("fe80::1%12")).toBe("link-local");
    expect(scopeOf("::ffff:10.0.0.1")).toBe("private");
    expect(scopeOf("2606:4700::1111")).toBe("public");
    expect(scopeOf("::1")).toBe("loopback");
    expect(scopeOf("not-an-ip")).toBe("unknown");
  });
});

describe("parseUsbIds", () => {
  it("parses VID/PID/serial", () => {
    expect(parseUsbIds("USB\\VID_0781&PID_5583\\4C530001231115117134")).toEqual({ vendorId: "0781", productId: "5583", serial: "4C530001231115117134" });
  });
  it("does not treat generated instance IDs as serials", () => {
    expect(parseUsbIds("USB\\VID_046D&PID_C52B&MI_00\\7&2A6E5B5C&0&0000")).toEqual({ vendorId: "046D", productId: "C52B", serial: null });
  });
  it("parses USBSTOR", () => {
    expect(parseUsbIds("USBSTOR\\DISK&VEN_SANDISK&PROD_ULTRA_FIT&REV_1.00\\4C530001231115117134&0")).toEqual({
      vendorId: "SANDISK",
      productId: "ULTRA_FIT",
      serial: "4C530001231115117134",
    });
  });
  it("detects hubs and controllers", () => {
    expect(isUsbInfrastructure("USB\\ROOT_HUB30\\4&1", "USB Root Hub (USB 3.0)")).toBe(true);
    expect(isUsbInfrastructure("USB\\VID_1&PID_2\\3", "Generic USB Hub")).toBe(true);
    expect(isUsbInfrastructure("USB\\VID_0781&PID_5583\\4C53", "USB Mass Storage Device")).toBe(false);
  });
});

describe("normalizeAppName", () => {
  it("strips noise and versions", () => {
    expect(normalizeAppName("Mozilla Firefox (x64 en-US)")).toBe("mozilla firefox");
    expect(normalizeAppName("7-Zip 23.01 (x64)")).toBe("7-zip");
    expect(normalizeAppName("Python 3.12.1 (64-bit)")).toBe("python");
    expect(normalizeAppName("Git")).toBe("git");
    expect(normalizeAppName("Node.js")).toBe("node.js");
    expect(normalizeAppName("Microsoft Visual C++ 2015-2022 Redistributable (x64) - 14.38.33130")).toBe("microsoft visual c++ 2015-2022 redistributable");
  });
  it("produces stable ids", () => {
    expect(stableId("Git", "2.43")).toBe(stableId("Git", "2.43"));
    expect(stableId("Git", "2.43")).not.toBe(stableId("Git", "2.44"));
  });
});

describe("summarizePing", () => {
  it("computes loss, min/avg/max and jitter", () => {
    expect(summarizePing([10, null, 20, 30])).toEqual({ sent: 4, received: 3, lossPercent: 25, minMs: 10, avgMs: 20, maxMs: 30, jitterMs: 10 });
    expect(summarizePing([null, null])).toMatchObject({ received: 0, lossPercent: 100, avgMs: null });
  });
});

describe("parseTracertLine", () => {
  it("parses reply hops", () => {
    expect(parseTracertLine("  1    <1 ms    <1 ms    <1 ms  192.168.1.1")).toEqual({ ttl: 1, address: "192.168.1.1", probes: [1, 1, 1], rttMs: 1, status: "reply" });
    expect(parseTracertLine(" 12    25 ms    24 ms    26 ms  1.1.1.1")).toMatchObject({ ttl: 12, rttMs: 24, address: "1.1.1.1" });
  });
  it("parses timeouts in any language", () => {
    expect(parseTracertLine("  3     *        *        *     Request timed out.")).toMatchObject({ ttl: 3, address: null, status: "timeout" });
    expect(parseTracertLine("  3     *        *        *     Zeitüberschreitung der Anforderung.")).toMatchObject({ ttl: 3, address: null });
  });
  it("parses partial replies", () => {
    expect(parseTracertLine("  4     *       31 ms    30 ms  10.20.30.40")).toMatchObject({ probes: [null, 31, 30], rttMs: 30, address: "10.20.30.40" });
  });
  it("ignores headers", () => {
    expect(parseTracertLine("Tracing route to one.one.one.one [1.1.1.1]")).toBeNull();
    expect(parseTracertLine("over a maximum of 30 hops:")).toBeNull();
    expect(parseTracertLine("")).toBeNull();
  });
});

describe("validation", () => {
  it("validates hosts", () => {
    expect(validHost("example.com")).toBe(true);
    expect(validHost("192.168.1.1")).toBe(true);
    expect(validHost("fe80::1")).toBe(true);
    expect(validHost("a b")).toBe(false);
    expect(validHost("x;calc")).toBe(false);
    expect(validHost("-n")).toBe(false);
    expect(validHost("x' or 1=1")).toBe(false);
    expect(validHost("https://example.com")).toBe(false);
  });
  it("splits command lines without a shell", () => {
    expect(splitCommandLine("npm run dev")).toEqual(["npm", "run", "dev"]);
    expect(splitCommandLine('python -m http.server --directory "my site" 8000')).toEqual(["python", "-m", "http.server", "--directory", "my site", "8000"]);
    expect(splitCommandLine("node app.js && calc | more")).toEqual(["node", "app.js", "&&", "calc", "|", "more"]);
    expect(splitCommandLine("echo ''")).toEqual(["echo", ""]);
    expect(() => splitCommandLine("")).toThrow();
    expect(() => splitCommandLine('npm "run')).toThrow();
  });
  it("validates settings", () => {
    expect(() => validateSetting("retention.days", 7)).not.toThrow();
    expect(() => validateSetting("retention.days", 0)).toThrow();
    expect(() => validateSetting("retention.days", "7")).toThrow();
    expect(() => validateSetting("unknown.key", 1)).toThrow();
    expect(() => validateSetting("diagnostics.dnsTestDomain", "example.com; rm -rf /")).toThrow();
    expect(() => validateSetting("diagnostics.publicTargets", ["1.1.1.1", "dns.google"])).not.toThrow();
    expect(() => validateSetting("general.theme", "neon")).toThrow();
  });
});
