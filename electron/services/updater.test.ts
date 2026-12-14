import { describe, expect, it, vi } from "vitest";

vi.mock("electron", () => ({ app: { getPath: () => "C:\\tmp", getVersion: () => "0.0.0" }, net: { fetch: vi.fn() } }));

const { swapScript } = await import("./updater");

describe("swapScript", () => {
  const s = swapScript({
    pid: 4242,
    sys: "C:\\Windows",
    target: "C:\\App\\resources\\app.asar",
    ready: "C:\\Data\\updates\\orbit-0.3.0.asar",
    exe: "C:\\App\\ORBIT.exe",
  });

  it("waits for the running app before touching files", () => {
    const lines = s.split("\r\n");
    const wait = lines.findIndex((l) => l.startsWith(":wait"));
    const firstCopy = lines.findIndex((l) => /copy /i.test(l));
    expect(wait).toBeGreaterThanOrEqual(0);
    expect(firstCopy).toBeGreaterThan(wait);
    expect(s).toContain("PID eq 4242");
  });

  it("keeps a backup, starts the app and never folds steps into a loop", () => {
    expect(s).toContain("app.asar.previous");
    expect(s).toContain('start "" "C:\\App\\ORBIT.exe"');
    expect(s).not.toMatch(/for \/l/i);
    // A pipe hangs forever when the script runs detached without a console.
    expect(s).not.toMatch(/\|\s*"[^"]*find\.exe"/i);
  });
});
