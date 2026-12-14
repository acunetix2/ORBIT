import { describe, expect, it } from "vitest";
import type { PerfSample } from "@/shared/types";
import { adapterTitle, buildItems, diskTitle, lastValue } from "./items";

const sample = (t: number, extra: Partial<PerfSample> = {}): PerfSample => ({
  t,
  cpu: 10,
  memUsed: 4,
  memTotal: 16,
  rxBps: 0,
  txBps: 0,
  diskActive: 1,
  diskReadBps: 0,
  diskWriteBps: 0,
  ...extra,
});

describe("buildItems", () => {
  it("lists CPU, memory, each disk and each adapter", () => {
    const disks = [{ id: "0 C:", model: "NVMe", active: 6, readBps: 100, writeBps: 200 }];
    const adapters = [{ id: "x", name: "Wi-Fi", description: "Intel", kind: "Wireless80211", linkBps: 3e8, rxBps: 1000, txBps: 50 }];
    const items = buildItems([sample(1), sample(2, { disks, adapters })]);
    expect(items.map((i) => i.title)).toEqual(["CPU", "Memory", "Disk 0 (C:)", "Wi-Fi"]);
    expect(items[1].primary).toEqual([25, 25]);
    // The disk is missing from the first sample: a gap, not a zero.
    expect(items[2].primary).toEqual([null, 6]);
    expect(items[3].secondary).toEqual([null, 50]);
  });
});

describe("labels", () => {
  it("names disks and adapters like Task Manager", () => {
    expect(diskTitle("0 C: D:")).toBe("Disk 0 (C: D:)");
    expect(diskTitle("2")).toBe("Disk 2");
    expect(adapterTitle("Wireless80211", "Wi-Fi")).toBe("Wi-Fi");
    expect(adapterTitle("Ethernet", "VMware Network Adapter VMnet8")).toBe("Ethernet (VMware Network Adapter VMnet8)");
    expect(lastValue([1, 2, null])).toBe(2);
  });
});

describe("late samples", () => {
  it("keeps devices listed when the newest sample has no device data", () => {
    const disks = [{ id: "0 C:", model: "NVMe", active: 6, readBps: 1, writeBps: 2 }];
    const items = buildItems([sample(1, { disks }), sample(2)]);
    expect(items.map((i) => i.title)).toContain("Disk 0 (C:)");
    expect(items[2].primary).toEqual([6, null]);
  });
});
