import { describe, expect, it } from "vitest";
import { groupByDay } from "./changes/ChangesPage";
import { eta } from "./forecast/ForecastPage";
import { bootSecs } from "./startup/StartupPage";

describe("insight pages", () => {
  it("words a forecast date", () => {
    expect(eta(null)).toBeNull();
    expect(eta(0)).toBe("now");
    expect(eta(1)).toBe("in 1 day");
    expect(eta(20)).toBe("in 20 days");
    expect(eta(150)).toBe("in 5 months");
    expect(eta(900)).toBe("in 2.5 years");
  });

  it("prefers exact boot timings over start-to-sign-in", () => {
    expect(bootSecs({ bootMs: 31000, logonMs: 45000 })).toBe(31);
    expect(bootSecs({ bootMs: null, logonMs: 45000 })).toBe(45);
    expect(bootSecs({ bootMs: null, logonMs: null })).toBeNull();
  });

  it("merges changes and Windows starts newest first, by day", () => {
    const g = groupByDay(
      [
        { id: 1, ts: "2026-12-10T10:00:00", category: "app", kind: "added", name: "A", detail: null },
        { id: 2, ts: "2026-12-11T09:00:00", category: "driver", kind: "changed", name: "B", detail: "1 → 2" },
      ],
      [
        { bootAt: "2026-12-11T08:00:00", ms: 30000 },
        { bootAt: "2026-12-11T07:00:00", ms: 20000 },
      ],
    );
    expect(g.map((x) => x.day)).toEqual(["2026-12-11", "2026-12-10"]);
    expect(g[0].entries.map((e) => (e.boot ? `boot×${e.boot.count}` : e.change!.name))).toEqual(["B", "boot×2"]);
  });
});
