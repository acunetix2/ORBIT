import { describe, expect, it, vi } from "vitest";

vi.mock("electron", () => ({
  app: { getVersion: () => "0.1.0", isPackaged: false, getPath: () => "C:\\tmp" },
  net: { fetch: vi.fn() },
  Notification: Object.assign(vi.fn(), { isSupported: () => false }),
  powerMonitor: { on: vi.fn(), off: vi.fn(), getSystemIdleTime: () => 0 },
  screen: { getAllDisplays: () => [] },
}));

import { factsText, parseStreamLine, quickAnswer, type Facts } from "./assistant";
import { pairBoots, processOf, weightOf } from "./boot";
import { diffState, normDate, type Item } from "./changes";
import { describeAgent, isPrivateAddress, lanAddress, tokenMatches } from "./companion";
import { project, theilSen } from "./forecast";

describe("forecast", () => {
  it("fits a straight line and ignores a one-off jump", () => {
    const pts = [0, 1, 2, 3, 4, 5, 6].map((x) => ({ x, y: 100 - 2 * x }));
    pts[3].y = 160; // a big cleanup on one day
    const f = theilSen(pts)!;
    expect(f.slope).toBeCloseTo(-2, 5);
  });

  const days = (vals: number[]) => vals.map((v, i) => ({ day: `2026-11-${String(i + 1).padStart(2, "0")}`, v }));

  it("projects when free space reaches the threshold", () => {
    // 100 GB free, losing 1 GB a day, threshold 10 GB: ~90 days from the first point.
    const p = project(days([100, 99, 98, 97, 96, 95, 94, 93, 92, 91]), 10, true, "2026-11-10");
    expect(p.status).toBe("soon");
    expect(p.etaDays).toBe(81);
    expect(p.perMonth).toBeCloseTo(-30, 5);
  });

  it("keeps learning until there are 3 days over 2+ days", () => {
    expect(project(days([50, 49]), 10, true).status).toBe("learning");
  });

  it("calls a flat or improving series stable", () => {
    expect(project(days([90, 90, 90.1, 90, 90.2]), 80, true, "2026-11-05").status).toBe("stable");
    expect(project(days([90, 91, 92, 93]), 80, true, "2026-11-04").status).toBe("stable");
  });

  it("says urgent when the line is already crossed", () => {
    expect(project(days([5, 4, 3]), 10, true, "2026-11-03").status).toBe("urgent");
  });
});

describe("boot history", () => {
  it("pairs each start with its sign-in and with exact timings when present", () => {
    const rows = [
      { t: "start" as const, at: "2026-12-10T08:00:00Z" },
      { t: "logon" as const, at: "2026-12-10T08:00:25Z" },
      { t: "start" as const, at: "2026-12-11T08:00:00Z" },
      { t: "logon" as const, at: "2026-12-11T08:00:40Z" },
      { t: "diag" as const, at: "2026-12-11T08:03:00Z", start: "2026-12-11T08:00:01Z", boot: 31000, main: 18000, post: 13000 },
    ];
    const b = pairBoots(rows);
    expect(b).toHaveLength(2);
    expect(b[0]).toMatchObject({ bootAt: "2026-12-11T08:00:00.000Z", logonMs: 40000, bootMs: 31000, source: "exact" });
    expect(b[1]).toMatchObject({ logonMs: 25000, bootMs: null, source: "estimate" });
  });

  it("leaves sign-in unknown when it never came", () => {
    expect(pairBoots([{ t: "start", at: "2026-12-10T08:00:00Z" }, { t: "logon", at: "2026-12-10T09:00:00Z" }])[0].logonMs).toBeNull();
  });

  it("finds the program a startup command really runs", () => {
    expect(processOf('"C:\\Program Files\\Microsoft OneDrive\\OneDrive.exe" /background')).toBe("OneDrive");
    expect(processOf('"C:\\Users\\a\\AppData\\Local\\Discord\\Update.exe" --processStart Discord.exe')).toBe("Discord");
    expect(processOf("C:\\Users\\a\\AppData\\Local\\Programs\\DockerDesktop\\Docker Desktop.exe")).toBe("Docker Desktop");
    expect(processOf("C:\\Windows\\system32\\SecurityHealthSystray.exe")).toBe("SecurityHealthSystray");
  });

  it("rates how heavy a running startup app is", () => {
    expect(weightOf(null, null, 1)).toBe("none");
    expect(weightOf(5, 50 * 1024 ** 2, 2)).toBe("low");
    expect(weightOf(5, 150 * 1024 ** 2, 2)).toBe("medium");
    expect(weightOf(600, 50 * 1024 ** 2, 2)).toBe("high");
  });
});

describe("change timeline", () => {
  const m = (o: Record<string, Item>) => new Map(Object.entries(o));
  it("finds added, removed and updated entries", () => {
    const prev = m({ a: { name: "App A", value: "1.0" }, b: { name: "App B", value: "2.0" } });
    const cur = m({ a: { name: "App A", value: "1.1" }, c: { name: "App C", value: "3.0" } });
    expect(diffState("app", prev, cur)).toEqual([
      { category: "app", kind: "changed", name: "App A", detail: "1.0 → 1.1" },
      { category: "app", kind: "added", name: "App C", detail: "3.0" },
      { category: "app", kind: "removed", name: "App B", detail: "2.0" },
    ]);
  });
  it("reads registry and ISO install dates", () => {
    expect(normDate("20241130")).toBe("2024-11-30");
    expect(normDate("2024-11-30")).toBe("2024-11-30");
    expect(normDate("")).toBeNull();
    expect(normDate("yesterday")).toBeNull();
  });
});

const facts: Facts = {
  at: "2026-12-12T10:00:00Z",
  os: "Windows 11",
  cpuPct: 72,
  memUsedPct: 91,
  memTotalGb: 16,
  uptimeDays: 12,
  processCount: 280,
  topApps: [{ name: "Chrome", cpu: 35, memMb: 2400 }],
  health: { score: 70, grade: "Fair", issues: ["Free space: 6% free on C:"] },
  disks: [{ id: "C:", freeGb: 28, sizeGb: 475 }],
  forecasts: [{ label: "Drive C:", status: "soon", current: "28 GB free", eta: "full around 2027-02-01 (~51 days)", perMonth: "-12 GB/month" }],
  battery: { percent: 64, state: "discharging", healthPct: 83, cycles: 310 },
  boots: { lastSecs: 41, avgSecs: 38, prevAvgSecs: 24, exact: false, count: 10 },
  startup: { on: 9, heavy: ["Docker Desktop"] },
  changes: [{ when: "2026-12-10", text: "added app: Docker Desktop (4.37)" }],
  network: { total: 40, suspicious: 0, unusual: 1, flagged: ["tool.exe → 1.2.3.4:4444 (Known backdoor port)"], busiest: ["Chrome (20)"] },
};

describe("Ask ORBIT", () => {
  it("answers 'slow' questions with what's using the PC", () => {
    const a = quickAnswer("Why is my PC so slow?", facts);
    expect(a).toContain("Chrome");
    expect(a).toContain("Memory is 91% full");
    expect(a).toContain("12 days");
    expect(a).toContain("Docker Desktop");
  });
  it("routes disk, battery, change, boot and network questions", () => {
    expect(quickAnswer("when will my disk be full", facts)).toContain("2027-02-01");
    expect(quickAnswer("battery health?", facts)).toContain("83%");
    expect(quickAnswer("what changed recently", facts)).toContain("Docker Desktop");
    expect(quickAnswer("why is boot slow", facts)).toContain("slower than before");
    expect(quickAnswer("is my internet safe", facts)).toContain("4444");
  });
  it("builds the model prompt from facts only", () => {
    const t = factsText(facts);
    expect(t).toContain("Memory 91% of 16 GB");
    expect(t).toContain("Startup time: last 41 s");
    expect(t).not.toMatch(/user ?name|password|@/i);
  });
  it("reads Ollama and LM Studio stream lines", () => {
    expect(parseStreamLine("ollama", '{"message":{"content":"Hi"},"done":false}')).toBe("Hi");
    expect(parseStreamLine("lmstudio", 'data: {"choices":[{"delta":{"content":"Yo"}}]}')).toBe("Yo");
    expect(parseStreamLine("lmstudio", "data: [DONE]")).toBe("");
    expect(parseStreamLine("ollama", "not json")).toBe("");
  });
});

describe("phone companion", () => {
  it("accepts only private-network addresses", () => {
    for (const a of ["192.168.1.20", "10.0.0.5", "172.20.1.1", "::ffff:192.168.0.9", "127.0.0.1", "fe80::1", "fd12:3456::1"]) expect(isPrivateAddress(a)).toBe(true);
    for (const a of ["8.8.8.8", "172.32.0.1", "100.64.0.1", "2001:4860::8888", "", undefined]) expect(isPrivateAddress(a)).toBe(false);
  });
  it("prefers the Wi-Fi/Ethernet address over virtual adapters", () => {
    const ifaces = {
      "vEthernet (WSL)": [{ address: "172.25.0.1", family: "IPv4", internal: false }],
      "Wi-Fi": [{ address: "192.168.1.44", family: "IPv4", internal: false }],
      Loopback: [{ address: "127.0.0.1", family: "IPv4", internal: true }],
    } as unknown as Parameters<typeof lanAddress>[0];
    expect(lanAddress(ifaces)).toBe("192.168.1.44");
    expect(lanAddress({} as Parameters<typeof lanAddress>[0])).toBeNull();
  });
  it("compares the pairing token safely", () => {
    expect(tokenMatches("abc", "abc")).toBe(true);
    expect(tokenMatches("abd", "abc")).toBe(false);
    expect(tokenMatches(undefined, "abc")).toBe(false);
    expect(tokenMatches("abc", "")).toBe(false);
  });
  it("names devices without keeping the full user agent", () => {
    expect(describeAgent("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit Version/18.0 Mobile Safari/604.1")).toBe("iPhone/iPad · Safari");
    expect(describeAgent("Mozilla/5.0 (Linux; Android 15) AppleWebKit Chrome/131.0 Mobile Safari/537.36")).toBe("Android · Chrome");
  });
});

describe("forecast ranges", async () => {
  const { project, projectPeriod, runtimeHistory } = await import("./forecast");
  const days = (vals: number[]) => vals.map((v, i) => ({ day: `2026-11-${String(i + 1).padStart(2, "0")}`, v }));

  it("gives a likely date range around a noisy trend", () => {
    const p = project(days([100, 98.5, 98, 96, 95.5, 94, 93.6, 92, 91.4, 90]), 10, true, "2026-11-10");
    expect(p.etaEarly && p.etaLate).toBeTruthy();
    expect(p.etaEarly! <= p.etaDate!).toBe(true);
    expect(p.etaLate! >= p.etaDate!).toBe(true);
  });

  it("projects a month from typical days, with a range", () => {
    const r = projectPeriod(100, [10, 12, 8, 30, 11], 10);
    expect(r.value).toBe(100 + 11 * 10);
    expect(r.low).toBeLessThan(r.value);
    expect(r.high).toBeGreaterThan(r.value);
    expect(projectPeriod(5, [], 3)).toEqual({ value: 5, low: 5, high: 5 });
  });

  it("works out hours per full charge from discharging readings", () => {
    const at = (h: number) => new Date(Date.UTC(2026, 10, 1, 8 + h)).toISOString();
    const rows = [0, 1, 2, 3].map((h) => ({ ts: at(h), state: "discharging", rate: -10, full: 50 }));
    rows.push({ ts: at(5), state: "charging", rate: 30, full: 50 });
    const r = runtimeHistory(rows);
    expect(r).toHaveLength(1);
    expect(r[0].v).toBe(5);
  });
});
