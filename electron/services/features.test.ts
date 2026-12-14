import { describe, expect, it, vi } from "vitest";

// Services that touch Electron at import time get a minimal stand-in.
vi.mock("electron", () => ({
  app: { getVersion: () => "0.1.0", isPackaged: false, getPath: () => "C:\\tmp" },
  net: { fetch: vi.fn() },
  powerMonitor: { on: vi.fn(), off: vi.fn(), getSystemIdleTime: () => 0 },
  screen: { getAllDisplays: () => [] },
}));

import { advise, parse as parseUpdates } from "./driverUpdates";
import { classifyPeripherals, connectionOf } from "./hardware";
import { dustVerdict, kelvinTenthsToC, levelOf } from "./health";
import { parseAcDc } from "./power";
import { dayKey, parseForeground } from "./screentime";
import { compareVersions } from "./updater";
import { buildWifiQr, parseKey, parseWifiQr, profileXml } from "./wifi";

describe("screen time", () => {
  it("parses the foreground watcher line and prefers the file description", () => {
    expect(parseForeground('{"pid":1,"n":"Code","x":"C:\\\\Apps\\\\Code.exe","d":"Visual Studio Code"}')).toEqual({ key: "c:\\apps\\code.exe", name: "Visual Studio Code", path: "C:\\Apps\\Code.exe" });
  });
  it("ignores shell surfaces, empty readings and junk", () => {
    expect(parseForeground('{"n":"LockApp"}')).toBeNull();
    expect(parseForeground("{}")).toBeNull();
    expect(parseForeground("not json")).toBeNull();
  });
  it("keys days by the local calendar", () => {
    expect(dayKey(new Date(2026, 0, 5, 23, 59))).toBe("2026-01-05");
  });
});

describe("peripherals", () => {
  it("works out the connection from the instance id", () => {
    expect(connectionOf("USB\\VID_056A&PID_5144&MI_00\\6&1")).toBe("usb");
    expect(connectionOf("BTHENUM\\DEV_4142DA14EE90\\7&1")).toBe("bluetooth");
    expect(connectionOf("ACPI\\LEN0071\\4&1")).toBe("built-in");
    expect(connectionOf("DISPLAY\\LEN40A9\\4&A")).toBe("display");
  });
  it("keeps real devices and drops Bluetooth services and vendor-defined HID entries", () => {
    const out = classifyPeripherals([
      { cls: "Keyboard", name: "Standard PS/2 Keyboard", id: "ACPI\\LEN0071\\4&1", status: "OK" },
      { cls: "Bluetooth", name: "AMAYA ATW ANC08", id: "BTHENUM\\DEV_4142DA14EE90\\7&1", status: "OK", conn: true },
      { cls: "Bluetooth", name: "AMAYA ATW ANC08", id: "BTHLE\\DEV_4142DA14EE90\\7&2", status: "OK", conn: false },
      { cls: "Bluetooth", name: "Sim Access Service", id: "BTHENUM\\{0000112D-0000}_VID&000100E0\\7&1", status: "OK" },
      { cls: "HIDClass", name: "HID-compliant vendor-defined device", id: "HID\\VID_056A&PID_5144\\7&1", status: "OK" },
      { cls: "HIDClass", name: "HID-compliant touch screen", id: "HID\\VID_056A&PID_5144&MI_00&COL01\\7&9", status: "OK" },
      { cls: "Camera", name: "Integrated Camera", id: "USB\\VID_5986&PID_2113&MI_00\\6&9", status: "OK" },
      { cls: "PrinterQueue", name: "Microsoft Print to PDF", id: "PRINTER\\Microsoft Print to PDF", status: "OK" },
    ]);
    expect(out.map((d) => d.name)).toEqual(["Standard PS/2 Keyboard", "HID-compliant touch screen", "Integrated Camera", "AMAYA ATW ANC08"]);
    const bt = out.find((d) => d.kind === "bluetooth")!;
    expect(bt.connected).toBe(true);
    expect(out.find((d) => d.kind === "camera")).toMatchObject({ vendorId: "5986", productId: "2113", connection: "usb" });
  });
});

describe("power", () => {
  it("reads the AC and DC values from powercfg output (last two hex numbers)", () => {
    const text = "Minimum Possible Setting: 0x00000000\nMaximum Possible Setting: 0xffffffff\nCurrent AC Power Setting Index: 0x000004b0\nCurrent DC Power Setting Index: 0x0000012c";
    expect(parseAcDc(text)).toEqual({ ac: 1200, dc: 300 });
    expect(parseAcDc("nothing")).toEqual({ ac: null, dc: null });
  });
});

describe("driver updates", () => {
  const now = new Date("2026-12-11");
  it("labels firmware as caution, old or placeholder dates as optional, recent vendor drivers as recommended", () => {
    expect(advise({ cls: "Firmware", date: "2026-08-21", title: "Lenovo Ltd. Firmware Driver Update" }, now).advice).toBe("caution");
    expect(advise({ cls: "Display", date: "1968-07-18", title: "Intel display" }, now).advice).toBe("optional");
    expect(advise({ cls: "System", date: "2016-03-01", title: "Old chipset" }, now).advice).toBe("optional");
    expect(advise({ cls: "Monitor", date: "2026-04-22", title: "Lenovo Monitor Driver Update" }, now).advice).toBe("recommended");
  });
  it("parses the search output and rejects entries without a valid id", () => {
    const json = JSON.stringify([
      { id: "a1b2c3d4-0000-1111-2222-333344445555", title: "Lenovo System Driver Update", cls: "System", date: "2026-08-21", mfr: "Lenovo", size: 1000, reboot: 1 },
      { id: "not-a-guid", title: "Bad", cls: "x" },
    ]);
    const r = parseUpdates(json, now);
    expect(r).toHaveLength(1);
    expect(r[0]).toMatchObject({ advice: "recommended", mayNeedRestart: true });
  });
});

describe("wi-fi keys and QR codes", () => {
  it("parses netsh key=clear output", () => {
    const text = 'Profile information\n    Name                   : Home\nConnectivity settings\n    SSID name              : "Home"\nSecurity settings\n    Authentication         : WPA2-Personal\n    Security key           : Present\n    Key Content            : s3cret;pass\n';
    const k = parseKey("Home", text);
    expect(k).toMatchObject({ ssid: "Home", password: "s3cret;pass", open: false });
    expect(k.qr).toBe("WIFI:T:WPA;S:Home;P:s3cret\\;pass;;");
  });
  it("round-trips QR escaping", () => {
    const qr = buildWifiQr('Café;"x"', "p:a,s\\s", "WPA3-Personal")!;
    expect(parseWifiQr(qr)).toEqual({ ssid: 'Café;"x"', type: "SAE", password: "p:a,s\\s", hidden: false });
  });
  it("rejects non-Wi-Fi QR codes and builds safe profile XML", () => {
    expect(parseWifiQr("https://example.com")).toBeNull();
    const xml = profileXml({ ssid: "A<B&C", type: "WPA", password: "pa<ss>word", hidden: false });
    expect(xml).toContain("<name>A&lt;B&amp;C</name>");
    expect(xml).toContain("<keyMaterial>pa&lt;ss&gt;word</keyMaterial>");
    expect(xml).toContain("WPA2PSK");
  });
});

describe("machine health", () => {
  it("converts tenths of kelvin and bands temperature", () => {
    expect(kelvinTenthsToC(3512)).toBeCloseTo(78.1, 1);
    expect(levelOf(45, 90)).toBe("cool");
    expect(levelOf(85, 90)).toBe("hot");
    expect(levelOf(96, 90)).toBe("critical");
  });
  it("judges dust from temperature at light load only", () => {
    const hotIdle = Array.from({ length: 40 }, (_, i) => ({ t: i, maxC: 74, cpu: 5, perf: 90 }));
    expect(dustVerdict(hotIdle).verdict).toBe("clean");
    const busy = Array.from({ length: 40 }, (_, i) => ({ t: i, maxC: 85, cpu: 90, perf: 120 }));
    expect(dustVerdict(busy).verdict).toBe("unknown");
  });
});

describe("updates", () => {
  it("compares versions numerically", () => {
    expect(compareVersions("0.2.0", "0.1.9")).toBe(1);
    expect(compareVersions("0.10.0", "0.9.0")).toBe(1);
    expect(compareVersions("1.0.0", "1.0.0")).toBe(0);
    expect(compareVersions("0.1.0", "0.1.1")).toBe(-1);
  });
});

describe("media", async () => {
  const { appNameOf, toSession, mergeSessions } = await import("./media");
  it("names common media apps", () => {
    expect(appNameOf("Spotify.exe")).toBe("Spotify");
    expect(appNameOf("Microsoft.ZuneMusic_8wekyb3d8bbwe!Microsoft.ZuneMusic")).toBe("Media Player");
    expect(appNameOf("MSEdge")).toBe("Microsoft Edge");
    expect(appNameOf("Contoso.Player_abcdefghijklm!App")).toBe("Player");
  });
  it("maps a Windows media session and rejects unsafe artwork", () => {
    const s = toSession({
      app: "Spotify.exe", current: true, title: "Song", artist: "", albumArtist: "Band", album: "LP", track: 1, genres: ["", "Rock"], type: "Music",
      status: "Playing", pos: 70, start: 0, end: 200, updated: "2026-12-12T00:00:00Z", shuffle: null, repeat: "None",
      canPlayPause: true, canNext: true, canPrev: false, canSeek: false, thumb: "data:text/html;base64,PHNjcmlwdD4=",
    });
    expect(s).toMatchObject({ appName: "Spotify", artist: "Band", kind: "music", status: "playing", positionSec: 70, durationSec: 200, repeat: null, genres: ["Rock"], artwork: null });
    expect(toSession({ app: "x", end: 0, start: 0, pos: 0, thumb: "data:image/png;base64,AAAA" } as never).durationSec).toBeNull();
  });
  it("merges audio sessions per process and drops expired ones", () => {
    const r = mergeSessions(
      {
        masterPeak: 0.5, masterVolume: 0.8, masterMuted: false,
        sessions: [
          { pid: 10, state: 1, peak: 0.1, volume: 1, muted: false, system: false, name: "" },
          { pid: 10, state: 0, peak: 0.4, volume: 1, muted: false, system: false, name: "" },
          { pid: 0, state: 0, peak: 0, volume: 1, muted: false, system: true, name: "@x" },
          { pid: 20, state: 2, peak: 0.9, volume: 1, muted: false, system: false, name: "" },
        ],
      },
      (pid) => (pid === 10 ? { name: "chrome.exe", exePath: "C:\\c\\chrome.exe" } : null),
    );
    expect(r.sources.map((s) => s.name)).toEqual(["Google Chrome", "System sounds"]);
    expect(r.sources[0]).toMatchObject({ peak: 0.4, active: true });
    expect(r.masterVolume).toBe(0.8);
  });
});

describe("vulnerability matching", async () => {
  const { compareVersions, describedRange, matchesVersion, recognize, verify } = await import("./vulns");
  const app = (name: string, version: string, publisher: string | null = null) => ({ id: name, name, normalizedName: name.toLowerCase(), version, publisher, installDate: null, installLocation: null, source: "registry", scannedAt: "" });
  it("compares versions numerically, with pre-release letters lower", () => {
    expect(compareVersions("3.0.10", "3.0.9")).toBe(1);
    expect(compareVersions("1.0", "1.0.0")).toBe(0);
    expect(compareVersions("0.8.6a", "0.8.6")).toBe(-1);
    expect(compareVersions("2.55.0", "2.55.0")).toBe(0);
  });
  it("matches exact versions and ranges, and ignores other products and non-vulnerable entries", () => {
    const m = (criteria: string, extra = {}) => ({ vulnerable: true, criteria, ...extra });
    expect(matchesVersion(m("cpe:2.3:a:videolan:vlc_media_player:0.7.0:*:*:*:*:*:*:*"), "videolan", "vlc_media_player", "3.0.20")).toBeNull();
    expect(matchesVersion(m("cpe:2.3:a:videolan:vlc_media_player:*:*:*:*:*:*:*:*", { versionEndExcluding: "3.0.21" }), "videolan", "vlc_media_player", "3.0.20")).toBe("< 3.0.21");
    expect(matchesVersion(m("cpe:2.3:a:videolan:vlc_media_player:*:*:*:*:*:*:*:*", { versionEndExcluding: "3.0.21" }), "videolan", "vlc_media_player", "3.0.21")).toBeNull();
    expect(matchesVersion(m("cpe:2.3:a:videolan:vlc_media_player:*:*:*:*:*:*:*:*", { versionStartIncluding: "3.0.0", versionEndIncluding: "3.0.20" }), "videolan", "vlc_media_player", "3.0.20")).toBe("≥ 3.0.0, ≤ 3.0.20");
    expect(matchesVersion(m("cpe:2.3:a:videolan:vlc_media_player:*:*:*:*:*:*:*:*"), "videolan", "vlc_media_player", "3.0.20")).toBeNull();
    expect(matchesVersion({ vulnerable: false, criteria: "cpe:2.3:a:videolan:vlc_media_player:3.0.20:*:*:*:*:*:*:*" }, "videolan", "vlc_media_player", "3.0.20")).toBeNull();
    expect(matchesVersion(m("cpe:2.3:a:notepad-plus-plus:notepad\\+\\+:8.5:*:*:*:*:*:*:*"), "notepad-plus-plus", "notepad\\+\\+", "8.5")).toBe("= 8.5");
  });
  it("recognises only exact products and normalises versions", () => {
    const r = recognize([app("VLC media player", "3.0.23"), app("Git", "2.55.0.3"), app("Brave", "159.1.101.63"), app("Python 3.14.7 (64-bit)", "3.14.7150.0", "Python Software Foundation"), app("Python Launcher", "3.14.7150.0", "Python Software Foundation"), app("VLC Helper Tool", "1.0")]);
    expect(r.map((x) => `${x.product}@${x.version}`)).toEqual(["vlc_media_player@3.0.23", "git@2.55.0", "brave@1.101.63", "python@3.14.7"]);
  });
  it("reads version statements from descriptions, but never dates", () => {
    expect(describedRange("VLC media player 3.0.20 and earlier is vulnerable to...", "VLC media player", "3.0.20")).toBe("≤ 3.0.20");
    expect(describedRange("VLC media player 3.0.20 and earlier is vulnerable to...", "VLC media player", "3.0.21")).toBeNull();
    expect(describedRange("Docker Desktop before 4.101.0 allows...", "Docker Desktop", "4.92.0")).toBe("< 4.101.0");
    expect(describedRange("Git for Windows through 2.45.1 lets...", "Git for Windows", "2.55.0")).toBeNull();
    expect(describedRange("ToDesktop before 2024-10-03, as used by Cursor before 2024-10-03...", "Cursor", "3.20.21")).toBeNull();
    expect(describedRange("Cursor before 2024 allows...", "Cursor", "3.20.21")).toBeNull();
  });
  it("verifies NVD results locally and drops loose matches", () => {
    const rec = recognize([app("VLC media player", "3.0.20")])[0];
    const cve = (id: string, cpeMatch: object[], score = 7.8) => ({ id, published: "2024-01-01", lastModified: "2024-01-01", descriptions: [{ lang: "en", value: id }], metrics: { cvssMetricV31: [{ cvssData: { baseScore: score, baseSeverity: score >= 9 ? "CRITICAL" : "HIGH" } }] }, configurations: [{ nodes: [{ cpeMatch }] }] });
    const f = verify(
      [
        cve("CVE-2007-0017", [{ vulnerable: true, criteria: "cpe:2.3:a:videolan:vlc_media_player:0.7.0:*:*:*:*:*:*:*" }]),
        cve("CVE-2024-46461", [{ vulnerable: true, criteria: "cpe:2.3:a:videolan:vlc_media_player:*:*:*:*:*:*:*:*", versionEndExcluding: "3.0.21" }], 9.8),
      ] as never,
      rec,
      "now",
    );
    expect(f.map((x) => x.advisoryId)).toEqual(["CVE-2024-46461"]);
    expect(f[0]).toMatchObject({ severity: "critical", remediation: "Update to 3.0.21 or later.", confidence: "confirmed" });
  });
});

describe("network flow ratings", async () => {
  const { classify, orgOf } = await import("./netflow");
  const conn = (o: object = {}) => ({ processName: "chrome.exe", exePath: "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe", remotePort: 443, remoteScope: "public", pid: 10, ...o }) as never;
  const signed = { status: "Valid", signer: "Google LLC" };
  it("trusts a signed program on TLS to a named host", () => {
    expect(classify(conn(), signed, "lhr25s34-in-f14.1e100.net").risk).toBe("trusted");
    expect(orgOf("lhr25s34-in-f14.1e100.net")).toBe("Google");
  });
  it("flags backdoor ports, temp-folder programs and system-name impostors as suspicious, with reasons", () => {
    expect(classify(conn({ remotePort: 4444 }), signed, null)).toMatchObject({ risk: "suspicious" });
    const tmp = classify(conn({ exePath: "C:\\Users\\a\\AppData\\Local\\Temp\\x.exe", processName: "x.exe" }), { status: "NotSigned", signer: null }, null);
    expect(tmp.risk).toBe("suspicious");
    expect(tmp.reasons.join(" ")).toMatch(/temporary/);
    expect(classify(conn({ processName: "svchost.exe", exePath: "C:\\Users\\a\\svchost.exe" }), null, null).risk).toBe("suspicious");
    expect(classify(conn(), { status: "HashMismatch", signer: null }, null).risk).toBe("suspicious");
  });
  it("marks unsigned programs, odd ports and plain HTTP as unusual, never as malicious", () => {
    expect(classify(conn(), { status: "NotSigned", signer: null }, "example.com").risk).toBe("unusual");
    expect(classify(conn({ remotePort: 8888 }), signed, "example.com").risk).toBe("unusual");
    expect(classify(conn({ remotePort: 80 }), signed, "example.com").risk).toBe("unusual");
    expect(classify(conn({ remoteScope: "private", remotePort: 8888 }), signed, null).risk).toBe("trusted");
  });
});

describe("privacy access records", async () => {
  const { appOf, fileTimeToIso, toRecords } = await import("./privacy");
  it("converts FILETIMEs and rejects zero or nonsense", () => {
    expect(fileTimeToIso("133800000000000000")).toBe("2024-12-30T02:40:00.000Z");
    expect(fileTimeToIso("0")).toBeNull();
    expect(fileTimeToIso("12")).toBeNull();
  });
  it("names packaged and desktop apps", () => {
    expect(appOf("Microsoft.WindowsCamera_8wekyb3d8bbwe", true).app).toBe("WindowsCamera");
    expect(appOf("C:#Program Files#Zoom#bin#Zoom.exe", false)).toEqual({ app: "Zoom", path: "C:\\Program Files\\Zoom\\bin\\Zoom.exe" });
  });
  it("marks a session with a start and no stop as in use", () => {
    const [r] = toRecords([{ cap: "webcam", key: "C:#x#app.exe", packaged: false, value: "Allow", start: "133800000000000000", stop: "0", global: "Allow" }]);
    expect(r).toMatchObject({ inUse: true, app: "app", allowed: true });
  });
});

describe("hearing dose", async () => {
  const { estimateDb, doseSecs, WEEKLY_ALLOWANCE_SECS } = await import("./hearing");
  it("estimates a level only when sound plays", () => {
    expect(estimateDb(1, 1)).toBe(90);
    expect(estimateDb(0.5, 0.5)).toBeCloseTo(78, 0);
    expect(estimateDb(0.001, 1)).toBeNull();
  });
  it("uses the 3 dB exchange rate", () => {
    expect(doseSecs(80, 3600)).toBe(3600);
    expect(doseSecs(83, 3600)).toBeCloseTo(7200);
    expect(WEEKLY_ALLOWANCE_SECS).toBe(144000);
  });
});

describe("storage map and automation rules", async () => {
  const { buildTree } = await import("./storage");
  const { validateRules } = await import("../lib/rules");
  it("nests second-level folders under their parent, biggest first", () => {
    const t = buildTree("C:\\Users\\a", { top: [{ name: "Videos", bytes: 10, files: 1 }, { name: "AppData", bytes: 50, files: 9 }], sub: [{ name: "AppData\\Local", bytes: 40, files: 8 }] });
    expect(t.map((n) => n.name)).toEqual(["AppData", "Videos"]);
    expect(t[0].children?.[0]).toMatchObject({ name: "Local", path: "C:\\Users\\a\\AppData\\Local" });
  });
  it("accepts only known rules with in-range values", () => {
    expect(validateRules([{ id: "battery_saver", enabled: true, value: 20 }])).toHaveLength(1);
    expect(() => validateRules([{ id: "kill_process", enabled: true, value: 1 }])).toThrow();
    expect(() => validateRules([{ id: "battery_saver", enabled: true, value: 99 }])).toThrow();
    expect(() => validateRules([{ id: "battery_saver", enabled: "yes", value: 20 }])).toThrow();
  });
});

describe("now playing: featured session", async () => {
  const { featured, isSelf } = await import("./media");
  it("prefers another app that is playing over ORBIT's own file player", () => {
    const rows = [
      { app: "com.orbit.desktop", current: true, status: "Playing" },
      { app: "Spotify.exe", current: false, status: "Playing" },
    ];
    expect(featured(rows)?.app).toBe("Spotify.exe");
    expect(featured([{ app: "Spotify.exe", current: false, status: "Paused" }, { app: "com.orbit.desktop", current: true, status: "Playing" }])?.app).toBe("com.orbit.desktop");
    expect(isSelf("C:\\Users\\x\\AppData\\Local\\ORBIT\\ORBIT.exe")).toBe(true);
    expect(isSelf("Spotify.exe")).toBe(false);
  });
});
