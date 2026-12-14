// Gaming, Spotify (no network: sign-in pieces and input checks) and the idle visualizer's music check.
import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";

const { fetch } = vi.hoisted(() => ({ fetch: vi.fn() }));
vi.mock("electron", () => ({
  app: { getVersion: () => "0", isPackaged: false, getPath: () => "C:\\tmp" },
  net: { fetch },
  shell: { openExternal: vi.fn() },
  safeStorage: { isEncryptionAvailable: () => true, encryptString: (s: string) => Buffer.from(s), decryptString: (b: Buffer) => b.toString() },
  powerMonitor: { on: vi.fn(), off: vi.fn(), getSystemIdleTime: () => 0, getSystemIdleState: () => "active" },
  powerSaveBlocker: { start: vi.fn(), stop: vi.fn() },
  screen: {},
  BrowserWindow: vi.fn(),
}));
vi.mock("../platform/powershell", () => ({ ps: vi.fn(async () => []) }));
vi.mock("./screentime", () => ({ currentApp: () => null }));

import { Db } from "../db/database";
import { evaluate, isGamePath, pingStats, report } from "./game";
import { call, pkce } from "./spotify";
import { _test } from "./auxwindows";

describe("gaming", () => {
  it("recognises games but not launchers", () => {
    expect(isGamePath("D:\\SteamLibrary\\steamapps\\common\\Counter-Strike Global Offensive\\game\\bin\\win64\\cs2.exe")).toBe(true);
    expect(isGamePath("C:\\Program Files\\Epic Games\\Fortnite\\FortniteGame\\Binaries\\Win64\\FortniteClient-Win64-Shipping.exe")).toBe(true);
    expect(isGamePath("C:\\Program Files (x86)\\Steam\\steam.exe")).toBe(false);
    expect(isGamePath("C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe")).toBe(false);
    expect(isGamePath(null)).toBe(false);
  });

  it("turns readings into checks", () => {
    const c = evaluate({ gameMode: 0, hags: 1, dvr: 1, bgCapture: 1, media: "Native 802.11", link: "866.7 Mbps", gpus: { n: "NVIDIA GeForce RTX 3060", d: "2025-01-02", v: "32.0" } }, { mode: "balanced", onAc: false }, new Date("2026-12-13"));
    const by = Object.fromEntries(c.map((x) => [x.id, x]));
    expect(by.power.state).toBe("warn");
    expect(by.battery.state).toBe("warn");
    expect(by.gamemode).toMatchObject({ state: "warn", fix: "gaming-gamemode" });
    expect(by.hags.state).toBe("info");
    expect(by.capture.state).toBe("warn");
    expect(by.driver.state).toBe("warn");
    expect(by.network.state).toBe("info");
    const good = evaluate({ gameMode: null, hags: 2, dvr: 0, bgCapture: 0, media: "802.3", link: "1 Gbps", gpus: [] }, { mode: "performance", onAc: true });
    expect(good.every((x) => x.state === "good")).toBe(true);
  });

  it("computes ping, jitter and loss", () => {
    const r = pingStats("1.1.1.1", [20, 30, null, 20, 40]);
    expect(r).toMatchObject({ sent: 5, received: 4, avgMs: 28, minMs: 20, maxMs: 40, lossPct: 20 });
    expect(r.jitterMs).toBeCloseTo((10 + 10 + 20) / 3, 1);
  });

  it("reports a session from Rewind's minutes", () => {
    const db = new Db(":memory:");
    const t0 = Date.UTC(2026, 11, 13, 18, 0);
    for (let i = 0; i < 3; i++) db.run("INSERT INTO rewind_minute (ts, data) VALUES (?, ?)", t0 + i * 60_000, JSON.stringify({ cpu: 40 + i * 10, mem: 50, watts: 30, batt: 90 - i, top: [{ name: "cs2", cpu: 30 }] }));
    db.run("INSERT INTO activity_event (ts, module, kind, severity, title) VALUES (?, 'drivers', 'x', 'notice', 'Driver updates found')", new Date(t0 + 60_000).toISOString());
    const r = report(db, { startedAt: t0, game: "cs2" }, t0 + 3 * 60_000);
    expect(r).toMatchObject({ minutes: 3, cpuAvg: 50, cpuMax: 60, memMax: 50, wattsAvg: 30, batteryUsed: 2 });
    expect(r.busiest[0]).toEqual({ name: "cs2", cpu: 90 });
    expect(r.interruptions.map((e) => e.title)).toEqual(["Driver updates found"]);
  });
});

describe("spotify", () => {
  it("makes a valid PKCE pair", () => {
    const { verifier, challenge } = pkce();
    expect(verifier).toMatch(/^[A-Za-z0-9_-]{43,128}$/);
    const expected = createHash("sha256").update(verifier).digest("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    expect(challenge).toBe(expected);
  });

  it("checks ids and uris before calling Spotify", async () => {
    fetch.mockReset();
    await expect(call({ op: "playlist", id: "../../me" })).rejects.toThrow(/Invalid/);
    await expect(call({ op: "queue", uri: "https://evil" })).rejects.toThrow(/Invalid/);
    await expect(call({ op: "play", uris: ["spotify:track:x"] })).rejects.toThrow(/Invalid/);
    await expect(call({ op: "volume", pct: 150 })).rejects.toThrow(/Invalid/);
    await expect(call({ op: "transfer", deviceId: "a b" })).rejects.toThrow(/Invalid/);
    await expect(call({ op: "nope" } as never)).rejects.toThrow();
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe("idle visualizer", () => {
  it("knows music apps", () => {
    expect(_test.MUSIC_APPS.test("Spotify.exe")).toBe(true);
    expect(_test.MUSIC_APPS.test("Microsoft.ZuneMusic_8wekyb3d8bbwe!Microsoft.ZuneMusic")).toBe(true);
    expect(_test.MUSIC_APPS.test("chrome.exe")).toBe(false);
  });
});

describe("wave colour setting", async () => {
  const { validateSetting } = await import("../lib/validate");
  it("accepts presets and colours, rejects anything else", () => {
    expect(() => validateSetting("media.wavesStyle", { preset: "rainbow", c1: "#34d399", c2: "#38bdf8", opacity: 0.5 })).not.toThrow();
    expect(() => validateSetting("media.wavesStyle", { preset: "custom", c1: "red", c2: "#38bdf8", opacity: 0.5 })).toThrow();
    expect(() => validateSetting("media.wavesStyle", { preset: "x", c1: "#000000", c2: "#000000", opacity: 0.5 })).toThrow();
    expect(() => validateSetting("media.wavesStyle", { preset: "fire", c1: "#000000", c2: "#000000", opacity: 2 })).toThrow();
  });
});
