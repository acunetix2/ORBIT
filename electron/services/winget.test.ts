import { describe, expect, it } from "vitest";
import { parseUpgradeTable } from "./winget";

const TABLE = [
  "Name                                                         Id                               Version        Available       Source",
  "------------------------------------------------------------------------------------------------------------------------------------",
  "Burp Suite 2026.9.2                                          PortSwigger.BurpSuite            2026.9.2       2026.11.3       winget",
  "CapCut                                                       XP9KN75RRB9NHS                   9.5.0.4050     10.0.0.4298     msstore",
  "Microsoft Build of OpenJDK  21.0.12.1+1 (x64)                Microsoft.OpenJDK.21             21.0.12.101    21.0.13.103     winget",
  "Some Very Long Application Name That Winget Cuts Short Here… Vendor.SomeVeryLongPackageIdent… 1.0            2.0             winget",
  "4 upgrades available.",
  "",
].join("\r\n");

describe("parseUpgradeTable", () => {
  it("reads every row by column position", () => {
    const r = parseUpgradeTable(TABLE);
    expect(r).toHaveLength(4);
    expect(r[0]).toEqual({ name: "Burp Suite 2026.9.2", id: "PortSwigger.BurpSuite", version: "2026.9.2", available: "2026.11.3", source: "winget", truncated: false });
    expect(r[1].source).toBe("msstore");
    expect(r[2].name).toBe("Microsoft Build of OpenJDK  21.0.12.1+1 (x64)");
  });

  it("marks ids winget shortened", () => {
    expect(parseUpgradeTable(TABLE)[3].truncated).toBe(true);
  });

  it("works with translated headers and a spinner before the table", () => {
    const de = TABLE.replace("Name    ", "Name    ").replace("Available", "Verfügbar").replace("Source", "Quelle ");
    expect(parseUpgradeTable("   - \r   \\ \r" + de)).toHaveLength(4);
  });

  it("returns nothing when there is no table", () => {
    expect(parseUpgradeTable("No installed package found matching input criteria.")).toEqual([]);
  });
});
