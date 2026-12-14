// Documented battery calculations. Every derived value is an estimate and labelled as such.
import type { BatteryPoint, BatteryReading } from "@/shared/types";

/**
 * Health = full-charge capacity / design capacity (the method Windows' own battery report
 * uses). Wear = 100 - health. Returns null when either capacity is missing.
 */
export function healthPercent(b: Pick<BatteryReading, "energyFullWh" | "energyDesignWh">): number | null {
  if (!b.energyFullWh || !b.energyDesignWh || b.energyDesignWh <= 0) return null;
  return Math.min(100, (b.energyFullWh / b.energyDesignWh) * 100);
}

export function healthBand(health: number | null): { label: string; tone: "accent" | "medium" | "high" | "critical" } | null {
  if (health == null) return null;
  if (health >= 80) return { label: "Good", tone: "accent" };
  if (health >= 60) return { label: "Fair", tone: "medium" };
  if (health >= 40) return { label: "Worn", tone: "high" };
  return { label: "Heavily worn", tone: "critical" };
}

/**
 * Average discharge rate (%/hour) over the most recent continuous discharge stretch in
 * history. Requires at least 20 minutes of data; otherwise null (no guess).
 */
export function dischargeRatePctPerHour(points: BatteryPoint[], batteryIndex = 0): number | null {
  const pts = points.filter((p) => p.batteryIndex === batteryIndex && p.percent != null);
  let end = pts.length - 1;
  while (end >= 0 && pts[end].state !== "discharging") end--;
  if (end < 1) return null;
  let start = end;
  while (start > 0 && pts[start - 1].state === "discharging" && pts[start - 1].percent! >= pts[start].percent!) start--;
  const hours = (new Date(pts[end].ts).getTime() - new Date(pts[start].ts).getTime()) / 3600_000;
  if (hours < 1 / 3) return null;
  const drop = pts[start].percent! - pts[end].percent!;
  return drop > 0 ? drop / hours : null;
}

export interface Tip {
  id: string;
  title: string;
  body: string;
  basis: string;
}

/** Recommendations grounded only in observed values. */
export function recommendations(b: BatteryReading, health: number | null, topCpu: { name: string; cpuPercent: number | null }[]): Tip[] {
  const tips: Tip[] = [];
  if (health != null && health < 60) {
    tips.push({
      id: "wear",
      title: "Capacity has dropped significantly",
      body: "Expect noticeably shorter runtimes than when new. If battery life matters, ask the manufacturer about a replacement. ORBIT's reading is not a hardware diagnostic.",
      basis: `Full-charge capacity is ${health.toFixed(0)}% of design capacity.`,
    });
  }
  if (b.cycleCount != null && b.cycleCount > 800) {
    tips.push({
      id: "cycles",
      title: "High cycle count",
      body: "Many laptop batteries are rated for roughly 300 to 1000 cycles. Check your manufacturer's rating for this model.",
      basis: `Firmware reports ${b.cycleCount} charge cycles.`,
    });
  }
  if (b.state !== "discharging" && b.percent != null && b.percent >= 95) {
    tips.push({
      id: "plugged",
      title: "Kept at full charge on AC",
      body: "Lithium batteries age faster when held at 100%. If your laptop vendor's utility offers a charge limit (often 80%), consider enabling it. ORBIT will not change charging settings.",
      basis: `Battery at ${b.percent}% and ${b.state}.`,
    });
  }
  const busy = topCpu.filter((p) => (p.cpuPercent ?? 0) >= 15);
  if (b.state === "discharging" && busy.length) {
    tips.push({
      id: "cpu",
      title: "Busy processes while on battery",
      body: `High CPU activity drains the battery. Consider closing what you don't need: ${busy.map((p) => p.name).join(", ")}.`,
      basis: "Based on CPU usage in the last few seconds, which is a proxy, not a power measurement.",
    });
  }
  return tips;
}
