import { BatteryCharging, Battery, Cpu, MemoryStick, Music2, Thermometer, X } from "lucide-react";
import { useEffect, useState } from "react";
import { api } from "@/shared/api";
import type { PerfSample } from "@/shared/types";

/** A thin sparkline for the mini bar. */
function Spark({ values, color }: { values: number[]; color: string }) {
  if (values.length < 2) return <span className="inline-block h-4 w-12" />;
  const pts = values.map((v, i) => `${(i / (values.length - 1)) * 48},${16 - (Math.min(100, Math.max(0, v)) / 100) * 15}`).join(" ");
  return (
    <svg width="48" height="16" aria-hidden className="shrink-0">
      <polyline points={pts} fill="none" stroke={color} strokeWidth="1.5" strokeLinejoin="round" style={{ filter: `drop-shadow(0 0 2px ${color})` }} />
    </svg>
  );
}

/**
 * Floating always-on-top strip: CPU, memory, temperature, battery and what's playing.
 * Drag it anywhere; the ORBIT logo opens the main window.
 */
export default function MiniBar() {
  const [perf, setPerf] = useState<PerfSample[]>([]);
  const [temp, setTemp] = useState<number | null>(null);
  const [bat, setBat] = useState<{ pct: number | null; charging: boolean } | null>(null);
  const [song, setSong] = useState<string | null>(null);

  useEffect(() => {
    document.documentElement.style.background = "transparent";
    document.body.style.background = "transparent";
    let alive = true;
    const fast = async () => {
      const h = await api.perfHistory().catch(() => null);
      if (alive && h) setPerf(h.slice(-30));
    };
    const slow = async () => {
      const [t, b, m] = await Promise.all([api.thermal().catch(() => null), api.battery().catch(() => null), api.mediaNowPlaying().catch(() => null)]);
      if (!alive) return;
      const zs = t?.zones.map((z) => z.celsius).filter((c) => c > 0) ?? [];
      setTemp(zs.length ? Math.max(...zs) : null);
      const bb = b?.batteries[0];
      setBat(bb ? { pct: bb.percent, charging: bb.state === "charging" } : null);
      const playing = m?.find((s) => s.status === "playing") ?? null;
      setSong(playing ? `${playing.title}${playing.artist ? ` · ${playing.artist}` : ""}` : null);
    };
    void fast();
    void slow();
    const a = setInterval(fast, 1000);
    const b = setInterval(slow, 8000);
    return () => {
      alive = false;
      clearInterval(a);
      clearInterval(b);
    };
  }, []);

  const last = perf[perf.length - 1];
  const cpu = last?.cpu ?? null;
  const mem = last?.memTotal ? (last.memUsed / last.memTotal) * 100 : null;
  const tColor = temp == null ? "var(--orbit-fg-subtle)" : temp >= 85 ? "var(--orbit-critical)" : temp >= 70 ? "var(--orbit-medium)" : "var(--orbit-accent)";

  return (
    <div className="flex h-screen w-screen items-center p-[3px]" style={{ WebkitAppRegion: "drag" } as React.CSSProperties}>
      <div className="flex h-full w-full items-center gap-3 rounded-full border border-line-strong bg-[color-mix(in_srgb,var(--orbit-bg)_88%,transparent)] px-2.5 text-[12px] text-fg shadow-[0_6px_24px_-8px_rgba(0,0,0,.8)] backdrop-blur">
        <button
          onClick={() => void api.appReveal()}
          title="Open ORBIT"
          className="grid size-7 shrink-0 place-items-center rounded-full bg-accent-soft font-display text-[13px] font-bold text-accent"
          style={{ WebkitAppRegion: "no-drag" } as React.CSSProperties}
        >
          O
        </button>
        <span className="flex items-center gap-1.5" title="Processor">
          <Cpu className="size-3.5 text-info" aria-hidden />
          <span className="tabular w-8 text-right font-semibold">{cpu == null ? "…" : `${cpu.toFixed(0)}%`}</span>
          <Spark values={perf.map((p) => p.cpu ?? 0)} color="var(--orbit-info)" />
        </span>
        <span className="flex items-center gap-1.5" title="Memory">
          <MemoryStick className="size-3.5 text-violet" aria-hidden />
          <span className="tabular font-semibold">{mem == null ? "…" : `${mem.toFixed(0)}%`}</span>
        </span>
        <span className="flex items-center gap-1" title="Hottest temperature sensor">
          <Thermometer className="size-3.5" style={{ color: tColor }} aria-hidden />
          <span className="tabular font-semibold" style={{ color: tColor }}>
            {temp == null ? "n/a" : `${temp.toFixed(0)}°`}
          </span>
        </span>
        {bat && (
          <span className="flex items-center gap-1" title={bat.charging ? "Charging" : "Battery"}>
            {bat.charging ? <BatteryCharging className="size-3.5 animate-pulse text-accent" aria-hidden /> : <Battery className="size-3.5 text-fg-muted" aria-hidden />}
            <span className="tabular font-semibold">{bat.pct == null ? "…" : `${bat.pct.toFixed(0)}%`}</span>
          </span>
        )}
        <span className="flex min-w-0 flex-1 items-center gap-1.5 text-fg-muted" title={song ?? "Nothing playing"}>
          <Music2 className="size-3.5 shrink-0" aria-hidden />
          <span className="truncate">{song ?? "Nothing playing"}</span>
        </span>
        <button
          onClick={() => void api.miniBarToggle(false)}
          title="Close mini bar"
          aria-label="Close mini bar"
          className="grid size-6 shrink-0 place-items-center rounded-full text-fg-subtle hover:bg-bg-sunken hover:text-fg"
          style={{ WebkitAppRegion: "no-drag" } as React.CSSProperties}
        >
          <X className="size-3.5" />
        </button>
      </div>
    </div>
  );
}
