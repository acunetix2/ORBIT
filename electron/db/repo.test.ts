import { describe, expect, it } from "vitest";
import { Db } from "./database";
import { MIGRATIONS } from "./migrations";
import { allSettings, applyRetention, clearHistory, getSetting, listActivity, recordActivity, setSetting, shouldNotify, storageInfo } from "./repo";

const fresh = () => new Db(":memory:");

describe("database", () => {
  it("applies migrations", () => {
    const db = fresh();
    expect(db.schemaVersion).toBe(MIGRATIONS.length);
    expect(storageInfo(db).tables.length).toBeGreaterThan(10);
  });

  it("round-trips and validates settings", () => {
    const db = fresh();
    expect(getSetting(db, "retention.days")).toBe(30);
    setSetting(db, "retention.days", 7);
    expect(getSetting(db, "retention.days")).toBe(7);
    expect(() => setSetting(db, "retention.days", 0)).toThrow();
    expect(() => setSetting(db, "bogus", 1)).toThrow();
    expect(allSettings(db)["network.refreshSecs"]).toBe(5);
  });

  it("records, searches and clears activity", () => {
    const db = fresh();
    recordActivity(db, { module: "usb", kind: "connected", severity: "info", title: "USB device connected", detail: "SanDisk" });
    recordActivity(db, { module: "network", kind: "diag", severity: "warning", title: "DNS failure" });
    expect(listActivity(db, null, null, 10)).toHaveLength(2);
    expect(listActivity(db, "sandisk", null, 10)).toHaveLength(1);
    expect(listActivity(db, null, "network", 10)).toHaveLength(1);
    expect(() => clearHistory(db, "bogus")).toThrow();
    expect(clearHistory(db, "activity")).toBe(2);
    expect(listActivity(db, null, null, 10)).toHaveLength(0);
  });

  it("applies retention to old rows only", () => {
    const db = fresh();
    db.run("INSERT INTO activity_event (ts, module, kind, title) VALUES (?, 'app', 'x', 'old')", "2000-01-01T00:00:00.000Z");
    recordActivity(db, { module: "app", kind: "x", severity: "info", title: "new" });
    expect(applyRetention(db)).toBe(1);
    expect(listActivity(db, null, null, 10).map((e) => e.title)).toEqual(["new"]);
  });

  it("rate-limits notifications", () => {
    const db = fresh();
    expect(shouldNotify(db, "usb.untrusted", 60)).toBe(true);
    expect(shouldNotify(db, "usb.untrusted", 60)).toBe(false);
    expect(shouldNotify(db, "battery.low", 60)).toBe(true);
  });
});
