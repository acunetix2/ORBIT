import { describe, expect, it, vi } from "vitest";

vi.mock("electron", () => ({ app: { getFileIcon: vi.fn() }, nativeImage: { createFromPath: vi.fn() }, net: { fetch: vi.fn() }, BrowserWindow: vi.fn(), session: {} }));
vi.mock("../platform/powershell", () => ({ ps: vi.fn(async () => []) }));

const { parseUninstall } = await import("./apps");
const { safeTemp } = await import("./cleanup");
const { packageName } = await import("./usage");

describe("uninstall commands", () => {
  it("runs msiexec for MSI products", () => {
    const r = parseUninstall("MsiExec.exe /I{12345678-1234-1234-1234-123456789ABC}");
    expect(r.file.toLowerCase()).toMatch(/system32\\msiexec\.exe$/);
    expect(r.args).toEqual(["/x", "{12345678-1234-1234-1234-123456789ABC}"]);
  });
  it("splits quoted and unquoted paths without a shell", () => {
    expect(parseUninstall('"C:\\Program Files\\App\\unins000.exe" /SILENT')).toEqual({ file: "C:\\Program Files\\App\\unins000.exe", args: ["/SILENT"] });
    expect(parseUninstall("C:\\Program Files\\App\\uninstall.exe --remove")).toEqual({ file: "C:\\Program Files\\App\\uninstall.exe", args: ["--remove"] });
  });
  it("refuses anything that isn't an absolute .exe", () => {
    expect(() => parseUninstall("cmd /c del C:\\x")).toThrow();
    expect(() => parseUninstall("rundll32 shell32.dll,Control_RunDLL")).toThrow();
  });
});

describe("cleanup safety", () => {
  it("only cleans a folder that is really a temp folder", () => {
    expect(safeTemp("C:\\Users\\me\\AppData\\Local\\Temp")).toBe(true);
    expect(safeTemp("C:\\")).toBe(false);
    expect(safeTemp("C:\\Users")).toBe(false);
    expect(safeTemp("C:\\Users\\me")).toBe(false);
    expect(safeTemp("D:\\Data")).toBe(false);
  });
});

describe("app names", () => {
  it("names Store packages", () => {
    expect(packageName("5319275A.WhatsAppDesktop_cv1g1gvanyjgm")).toBe("Whats App Desktop");
    expect(packageName("Microsoft.ZuneMusic_8wekyb3d8bbwe")).toBe("Zune Music");
  });
});
