// Desk mode: an ambient screen for a second monitor or an idle PC. A big clock, live rings for the
// processor, memory, battery and network, and what's playing. Opens in the app or in its own window.
import { ExternalLink, Maximize, Minimize, Music2, Wifi } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { api } from "@/shared/api";
import { formatBitsPerSec } from "@/shared/format";
import { useAsync, useTick } from "@/shared/hooks";
import { usePerf } from "@/shared/samples";
import { cx } from "@/shared/ui";

function Ring({ value, label, sub, color }: { value: number | null; label: string; sub?: string; color: string }) {
  const r = 52;
  const c = 2 * Math.PI * r;
  const v = value == null ? 0 : Math.max(0, Math.min(100, value));
  return (
    <div className="flex flex-col items-center gap-2">
      <div className="relative size-[clamp(96px,11vw,150px)]">
        <svg viewBox="0 0 120 120" className="size-full -rotate-90">
          <circle cx="60" cy="60" r={r} fill="none" stroke="rgba(255,255,255,0.08)" strokeWidth="8" />
          <circle cx="60" cy="60" r={r} fill="none" stroke={color} strokeWidth="8" strokeLinecap="round" strokeDasharray={c} strokeDashoffset={c * (1 - v / 100)} style={{ transition: "stroke-dashoffset 0.8s ease, stroke 0.8s" }} />
        </svg>
        <div className="absolute inset-0 grid place-items-center">
          <span className="tabular font-display text-[clamp(20px,2.4vw,34px)] font-semibold text-white">{value == null ? "–" : `${Math.round(v)}%`}</span>
        </div>
      </div>
      <div className="text-center">
        <div className="text-[clamp(11px,1vw,14px)] font-medium tracking-wide text-white/70 uppercase">{label}</div>
        {sub && <div className="tabular text-[clamp(10px,0.9vw,12px)] text-white/40">{sub}</div>}
      </div>
    </div>
  );
}

/** The Desk mode route inside ORBIT. */
export default function AmbientPage() {
  return <AmbientScreen />;
}

/** The ambient screen; `bare` when it is the whole window (Desk mode's own window). */
export function AmbientScreen({ bare = false }: { bare?: boolean }) {
  const now = useTick(1000);
  const perf = usePerf();
  const battery = useAsync(() => api.battery(), [], 20_000);
  const wifi = useAsync(() => api.wifiStatus(), [], 15_000);
  const np = useAsync(() => api.mediaNowPlaying(), [], 4000);
  const root = useRef<HTMLDivElement>(null);
  const [full, setFull] = useState(false);
  const [idle, setIdle] = useState(false);

  useEffect(() => {
    const fs = () => setFull(!!document.fullscreenElement);
    document.addEventListener("fullscreenchange", fs);
    // Hide the controls after a few seconds without the mouse moving.
    let t = 0;
    const wake = () => {
      setIdle(false);
      window.clearTimeout(t);
      t = window.setTimeout(() => setIdle(true), 3500);
    };
    wake();
    window.addEventListener("pointermove", wake);
    return () => {
      document.removeEventListener("fullscreenchange", fs);
      window.removeEventListener("pointermove", wake);
      window.clearTimeout(t);
    };
  }, []);
  const toggleFull = () => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void root.current?.requestFullscreen().catch(() => {});
  };

  const d = new Date(now);
  const last = perf[perf.length - 1];
  const mem = last && last.memTotal ? (last.memUsed / last.memTotal) * 100 : null;
  const b = battery.data?.batteries[0];
  const w = wifi.data?.interfaces.find((i) => i.connected);
  const s = np.data?.[0];
  const net = last ? (last.rxBps ?? 0) + (last.txBps ?? 0) : null;
  // Network ring: share of a 100 Mbit/s line, on a log scale so everyday use is visible.
  const netPct = net == null ? null : Math.min(100, (Math.log10(1 + (net * 8) / 1000) / Math.log10(1 + 100_000)) * 100);

  return (
    <div
      ref={root}
      className={cx("relative flex flex-col overflow-hidden bg-black text-white select-none", bare ? "h-screen w-screen" : "h-full min-h-0 flex-1")}
      style={{ cursor: idle ? "none" : undefined }}
    >
      {s?.artwork ? (
        <img src={s.artwork} alt="" className="pointer-events-none absolute inset-0 size-full object-cover opacity-30 blur-3xl saturate-150" style={{ animation: "orbit-drift 60s ease-in-out infinite" }} />
      ) : (
        <div className="pointer-events-none absolute inset-0 opacity-60" style={{ background: "radial-gradient(circle at 20% 20%, #064e3b 0%, transparent 50%), radial-gradient(circle at 80% 80%, #1e1b4b 0%, transparent 55%)", animation: "orbit-drift 60s ease-in-out infinite" }} />
      )}
      <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_center,transparent_0%,rgba(0,0,0,0.7)_100%)]" />

      <div className={cx("absolute top-4 right-4 z-10 flex gap-2 transition-opacity duration-500", idle ? "opacity-0" : "opacity-100")}>
        {!bare && (
          <button onClick={() => void api.deskOpen()} className="flex h-9 items-center gap-2 rounded-full bg-white/10 px-3.5 text-xs hover:bg-white/20" title="Open in its own window, to put on another screen">
            <ExternalLink className="size-3.5" /> Own window
          </button>
        )}
        <button onClick={toggleFull} className="grid size-9 place-items-center rounded-full bg-white/10 hover:bg-white/20" title={full ? "Exit full screen" : "Full screen"} aria-label="Full screen">
          {full ? <Minimize className="size-4" /> : <Maximize className="size-4" />}
        </button>
      </div>

      <div className="relative flex flex-1 flex-col items-center justify-center gap-[4vh] px-8 py-10">
        <div className="text-center">
          <div className="tabular font-display text-[clamp(72px,13vw,220px)] leading-none font-semibold tracking-tight">
            {d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
            <span className="ml-3 align-top text-[0.25em] text-white/40">{String(d.getSeconds()).padStart(2, "0")}</span>
          </div>
          <div className="mt-2 text-[clamp(14px,1.6vw,24px)] text-white/60">{d.toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long" })}</div>
        </div>

        <div className="flex flex-wrap items-start justify-center gap-[clamp(20px,4vw,64px)]">
          <Ring value={last?.cpu ?? null} label="Processor" color="#34d399" />
          <Ring value={mem} label="Memory" color="#38bdf8" />
          <Ring value={b?.percent ?? null} label="Battery" sub={b ? (/dis/i.test(b.state) ? "On battery" : "Plugged in") : "None"} color={(b?.percent ?? 100) < 20 ? "#ef4444" : "#a3e635"} />
          <Ring value={netPct} label="Network" sub={net != null ? formatBitsPerSec(net) : undefined} color="#a78bfa" />
        </div>

        <div className="flex flex-wrap items-center justify-center gap-6 text-[clamp(12px,1.1vw,16px)] text-white/70">
          {w && (
            <span className="flex items-center gap-2">
              <Wifi className="size-4" /> {w.ssid} {w.signalPercent != null && <span className="text-white/40">{w.signalPercent}%</span>}
            </span>
          )}
          {s?.title && (
            <span className="flex max-w-[60vw] items-center gap-3">
              {s.artwork ? <img src={s.artwork} alt="" className="size-10 rounded-md object-cover" /> : <Music2 className="size-4" />}
              <span className="min-w-0 truncate">
                <span className="font-medium text-white">{s.title}</span>
                {s.artist && <span className="text-white/50"> · {s.artist}</span>}
              </span>
            </span>
          )}
        </div>
      </div>
    </div>
  );
}
