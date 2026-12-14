// Builds the Performance page's device list (CPU, memory, each disk, each network adapter) and
// the series for each from the last 60 s of samples. Pure, so it is unit-tested.
import type { PerfSample } from "@/shared/types";

export type ItemKind = "cpu" | "memory" | "disk" | "network";

export interface PerfItem {
  key: string;
  kind: ItemKind;
  title: string;
  subtitle: string;
  /** Main series (percent for CPU, memory and disk; bytes/s received for network). */
  primary: (number | null)[];
  /** Second series: disk write bytes/s or network bytes/s sent. */
  secondary?: (number | null)[];
  /** Disk read bytes/s (shown with write). */
  tertiary?: (number | null)[];
}

/** "0 C: D:" -> "Disk 0 (C: D:)", as Task Manager labels disks. */
export function diskTitle(id: string): string {
  const [idx, ...letters] = id.trim().split(/\s+/);
  return letters.length ? `Disk ${idx} (${letters.join(" ")})` : `Disk ${idx}`;
}

export function adapterTitle(kind: string, name: string): string {
  if (/wireless/i.test(kind)) return name.toLowerCase() === "wi-fi" ? "Wi-Fi" : `Wi-Fi (${name})`;
  if (/ethernet/i.test(kind)) return /^ethernet/i.test(name) ? name : `Ethernet (${name})`;
  return name;
}

export function buildItems(samples: PerfSample[]): PerfItem[] {
  const items: PerfItem[] = [
    { key: "cpu", kind: "cpu", title: "CPU", subtitle: "Processor", primary: samples.map((s) => s.cpu) },
    { key: "memory", kind: "memory", title: "Memory", subtitle: "In use", primary: samples.map((s) => (s.memTotal ? (s.memUsed / s.memTotal) * 100 : null)) },
  ];
  // Devices seen in any recent sample, newest details first. A second where the counter loop was
  // late (or a device was missing) is a gap in its graph, not a device dropping off the list.
  const disks = new Map<string, NonNullable<PerfSample["disks"]>[number]>();
  const adapters = new Map<string, NonNullable<PerfSample["adapters"]>[number]>();
  for (let i = samples.length - 1; i >= 0; i--) {
    for (const d of samples[i].disks ?? []) if (!disks.has(d.id)) disks.set(d.id, d);
    for (const a of samples[i].adapters ?? []) if (!adapters.has(a.id)) adapters.set(a.id, a);
  }
  const byName = <T extends { id: string }>(m: Map<string, T>) => [...m.values()].sort((x, y) => x.id.localeCompare(y.id, undefined, { numeric: true }));
  for (const d of byName(disks)) {
    const pick = <T,>(f: (x: NonNullable<PerfSample["disks"]>[number]) => T) => samples.map((s) => {
      const m = s.disks?.find((x) => x.id === d.id);
      return m ? f(m) : null;
    });
    items.push({ key: `disk:${d.id}`, kind: "disk", title: diskTitle(d.id), subtitle: d.model ?? "Physical disk", primary: pick((x) => x.active), secondary: pick((x) => x.writeBps), tertiary: pick((x) => x.readBps) });
  }
  for (const a of [...adapters.values()]) {
    const pick = (f: (x: NonNullable<PerfSample["adapters"]>[number]) => number | null) => samples.map((s) => {
      const m = s.adapters?.find((x) => x.id === a.id);
      return m ? f(m) : null;
    });
    items.push({ key: `net:${a.id}`, kind: "network", title: adapterTitle(a.kind, a.name), subtitle: a.description, primary: pick((x) => x.rxBps), secondary: pick((x) => x.txBps) });
  }
  return items;
}

export const lastValue = (v: (number | null)[] | undefined): number | null => {
  if (!v) return null;
  for (let i = v.length - 1; i >= 0; i--) if (v[i] != null) return v[i];
  return null;
};
