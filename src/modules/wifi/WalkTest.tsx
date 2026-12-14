import { Footprints, MapPin, Trash2 } from "lucide-react";
import { useState } from "react";
import { api } from "@/shared/api";
import { relativeTime } from "@/shared/format";
import { Button, Card, CardHeader, Tabs, cx } from "@/shared/ui";
import { Heatmap } from "./Heatmap";

interface Spot {
  room: string;
  ssid: string | null;
  band: string | null;
  signal: number;
  rssi: number | null;
  rate: number | null;
  at: string;
  /** Where the room is on the heatmap (0..1), once placed. */
  x?: number;
  y?: number;
}

const KEY = "orbit.wifiWalk";
const load = (): Spot[] => {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    return Array.isArray(v) ? v.slice(0, 40) : [];
  } catch {
    return [];
  }
};

export const quality = (s: number) => (s >= 75 ? { label: "Excellent", color: "var(--orbit-accent)" } : s >= 55 ? { label: "Good", color: "var(--orbit-info)" } : s >= 35 ? { label: "Fair", color: "var(--orbit-medium)" } : { label: "Weak", color: "var(--orbit-critical)" });

/**
 * Walk test: carry the laptop to each room, name it, and measure. Signal is averaged over a few
 * seconds because a single reading jumps around. Results stay on this PC (browser storage).
 */
export function WalkTest() {
  const [spots, setSpots] = useState<Spot[]>(load);
  const [room, setRoom] = useState("");
  const [busy, setBusy] = useState<number | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [view, setView] = useState<"list" | "map">("list");

  const persist = (s: Spot[]) => {
    setSpots(s);
    localStorage.setItem(KEY, JSON.stringify(s));
  };
  const measure = async () => {
    const name = room.trim().slice(0, 40) || `Spot ${spots.length + 1}`;
    setErr(null);
    const reads: { signal: number; rssi: number | null; rate: number | null; ssid: string | null; band: string | null }[] = [];
    for (let i = 0; i < 6; i++) {
      setBusy(i + 1);
      const st = await api.wifiStatus().catch(() => null);
      const w = st?.interfaces.find((x) => x.connected);
      if (w?.signalPercent != null) reads.push({ signal: w.signalPercent, rssi: w.rssi, rate: w.receiveMbps, ssid: w.ssid, band: w.band });
      await new Promise((r) => setTimeout(r, 1600));
    }
    setBusy(null);
    if (!reads.length) return setErr("Not connected to Wi-Fi, so there's nothing to measure.");
    const avg = (f: (r: (typeof reads)[number]) => number | null) => {
      const v = reads.map(f).filter((x): x is number => x != null);
      return v.length ? Math.round(v.reduce((a, b) => a + b, 0) / v.length) : null;
    };
    const spot: Spot = { room: name, ssid: reads[0].ssid, band: reads[reads.length - 1].band, signal: avg((r) => r.signal)!, rssi: avg((r) => r.rssi), rate: avg((r) => r.rate), at: new Date().toISOString() };
    // Re-measuring a room keeps where it was placed on the map.
    const old = spots.find((s) => s.room === name);
    persist([{ ...spot, x: old?.x, y: old?.y }, ...spots.filter((s) => s.room !== name)]);
    setRoom("");
  };
  const sorted = [...spots].sort((a, b) => b.signal - a.signal);
  const weakest = sorted[sorted.length - 1];

  return (
    <Card>
      <CardHeader
        icon={Footprints}
        title="Wi-Fi walk test"
        subtitle="Measure signal in each room."
        actions={
          <Tabs
            value={view}
            onChange={setView}
            tabs={[
              { id: "list", label: "List" },
              { id: "map", label: "Heatmap" },
            ]}
          />
        }
      />
      <div className="flex gap-2 px-5">
        <input
          value={room}
          onChange={(e) => setRoom(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && !busy && void measure()}
          placeholder="Room name, e.g. Kitchen"
          maxLength={40}
          className="h-9 flex-1 rounded-lg border border-line-strong bg-bg-sunken px-3 text-[13px]"
          aria-label="Room name"
        />
        <Button variant="primary" icon={MapPin} busy={busy != null} onClick={() => void measure()}>
          {busy ? `Measuring ${busy}/6…` : "Measure here"}
        </Button>
      </div>
      {err && <div className="px-5 pt-2 text-xs text-critical">{err}</div>}
      {view === "map" ? (
        <div className="px-5 py-4">
          <Heatmap spots={spots} onMove={(room, x, y) => persist(spots.map((s) => (s.room === room ? { ...s, x, y } : s)))} />
        </div>
      ) : (
      <ul className="space-y-2 px-5 py-4">
        {sorted.length === 0 && <li className="text-center text-[13px] text-fg-muted">No rooms measured yet.</li>}
        {sorted.map((s) => {
          const q = quality(s.signal);
          return (
            <li key={s.room} className="group flex items-center gap-3">
              <span className="w-28 shrink-0 truncate text-[13px] font-medium" title={s.room}>
                {s.room}
              </span>
              <div className="relative h-6 flex-1 overflow-hidden rounded-md bg-bg-sunken">
                <div className="absolute inset-y-0 left-0 rounded-md transition-all duration-700" style={{ width: `${s.signal}%`, background: `linear-gradient(90deg, color-mix(in srgb, ${q.color} 35%, transparent), ${q.color})`, boxShadow: `0 0 10px color-mix(in srgb, ${q.color} 40%, transparent)` }} />
                <span className="absolute inset-y-0 left-2 flex items-center text-[11px] font-semibold text-white mix-blend-difference">
                  {s.signal}% {s.rssi != null ? `· ${s.rssi} dBm` : ""} {s.rate ? `· ${s.rate} Mbps` : ""}
                </span>
              </div>
              <span className={cx("w-16 text-right text-xs font-medium")} style={{ color: q.color }}>
                {q.label}
              </span>
              <span className="w-20 text-right text-[11px] text-fg-subtle">{relativeTime(s.at)}</span>
              <button onClick={() => persist(spots.filter((x) => x.room !== s.room))} aria-label={`Remove ${s.room}`} className="text-fg-subtle opacity-0 group-hover:opacity-100 hover:text-critical">
                <Trash2 className="size-3.5" />
              </button>
            </li>
          );
        })}
      </ul>
      )}
      {sorted.length >= 2 && weakest && weakest.signal < 55 && (
        <div className="border-t border-line px-5 py-3 text-[13px] text-fg-muted">
          <b className="text-fg">{weakest.room}</b> is weakest ({weakest.signal}%). Try moving the router or adding a mesh point.
        </div>
      )}
    </Card>
  );
}
