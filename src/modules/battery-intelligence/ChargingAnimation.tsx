// Charging animation: a liquid-filled ring whose level is the battery percentage, with bubbles
// rising through it, a spinning energy rim, and the real charging power, voltage and current
// read from the battery driver every few seconds. Shown full-window for a few seconds when the
// charger is plugged in (Settings › Battery › charging animation) and on the Battery page.
import { Zap } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useSettings } from "@/app-shell/settings";
import { api } from "@/shared/api";
import { useAsync, useEvent } from "@/shared/hooks";
import type { BatteryReading } from "@/shared/types";
import { cx } from "@/shared/ui";

/** Smoothly animate a number towards its target (count-up), like a charger readout. */
export function useTween(target: number | null, ms = 900): number | null {
  const [v, setV] = useState<number | null>(target);
  const from = useRef<number | null>(target);
  useEffect(() => {
    if (target == null) return setV(null);
    const start = performance.now();
    const a = from.current ?? 0;
    let raf = 0;
    const step = (t: number) => {
      const k = Math.min(1, (t - start) / ms);
      const e = 1 - Math.pow(1 - k, 3);
      const x = a + (target - a) * e;
      setV(x);
      from.current = x;
      if (k < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [target, ms]);
  return v;
}

/** Colour by charge level: red when low, amber in the middle, green when healthy. */
const levelColor = (p: number) => (p <= 20 ? ["#ff5a5f", "#ff9a5a"] : p <= 50 ? ["#f5b942", "#ffd36a"] : ["#22c55e", "#4ff7a0"]);

export function ChargingRing({ percent, charging, size = 260, fast }: { percent: number; charging: boolean; size?: number; fast?: boolean }) {
  const shown = useTween(percent, 1400) ?? percent;
  const [c1, c2] = levelColor(percent);
  const bubbles = useMemo(
    () =>
      Array.from({ length: 16 }, (_, i) => ({
        left: 18 + ((i * 37) % 64),
        size: 4 + ((i * 7) % 9),
        delay: (i * 0.37) % 3.2,
        dur: 2.4 + ((i * 13) % 10) / 6,
        dx: ((i % 5) - 2) * 6,
      })),
    [],
  );
  const inner = size * 0.78;
  return (
    <div className="relative" style={{ width: size, height: size }}>
      {/* soft glow */}
      <div className="absolute inset-0 rounded-full blur-2xl" style={{ background: `radial-gradient(circle, ${c1}55 0%, transparent 65%)`, animation: charging ? "orbit-glow 2.6s ease-in-out infinite" : undefined }} />
      {/* spinning energy rim */}
      <div
        className="absolute inset-[3%] rounded-full"
        style={{
          background: `conic-gradient(from 0deg, transparent 0deg, ${c2} 60deg, ${c1} 120deg, transparent 200deg, ${c1}66 300deg, transparent 360deg)`,
          mask: "radial-gradient(farthest-side, transparent calc(100% - 7px), #000 calc(100% - 6px))",
          WebkitMask: "radial-gradient(farthest-side, transparent calc(100% - 7px), #000 calc(100% - 6px))",
          animation: charging ? `orbit-spin ${fast ? 1.1 : 2.2}s linear infinite` : undefined,
          opacity: charging ? 1 : 0.35,
        }}
      />
      {/* liquid well */}
      <div
        className="absolute overflow-hidden rounded-full border border-white/10"
        style={{ width: inner, height: inner, left: (size - inner) / 2, top: (size - inner) / 2, background: "radial-gradient(circle at 50% 35%, #16201c, #070b09)" }}
      >
        <div className="absolute inset-x-0 bottom-0 transition-[height] duration-[1400ms] ease-out" style={{ height: `${Math.max(4, shown)}%` }}>
          {/* two offset waves on top of the liquid */}
          {[0, 1].map((w) => (
            <svg
              key={w}
              viewBox="0 0 200 20"
              preserveAspectRatio="none"
              className="absolute -top-[9px] left-0 h-[12px] w-[200%]"
              style={{ animation: charging ? `orbit-wave ${w ? 3.4 : 2.2}s linear infinite` : undefined, opacity: w ? 0.5 : 1 }}
            >
              <path d="M0 10 Q 12.5 0 25 10 T 50 10 T 75 10 T 100 10 T 125 10 T 150 10 T 175 10 T 200 10 V 20 H 0 Z" fill={w ? c2 : c1} />
            </svg>
          ))}
          <div className="absolute inset-0" style={{ background: `linear-gradient(180deg, ${c1}, ${c1}aa 60%, ${c1}66)` }} />
        </div>
        {charging &&
          bubbles.map((b, i) => (
            <span
              key={i}
              className="absolute bottom-0 rounded-full border border-white/40 bg-white/25"
              style={
                {
                  left: `${b.left}%`,
                  width: b.size,
                  height: b.size,
                  "--dx": `${b.dx}px`,
                  "--rise": `-${inner * 0.95}px`,
                  animation: `orbit-bubble ${fast ? b.dur * 0.6 : b.dur}s ${b.delay}s ease-in infinite`,
                } as React.CSSProperties
              }
            />
          ))}
        <div className="absolute inset-0 grid place-items-center">
          <div className="text-center drop-shadow-[0_2px_8px_rgba(0,0,0,0.6)]">
            <div className="tabular font-display leading-none font-semibold text-white" style={{ fontSize: size * 0.2 }}>
              {Math.round(shown)}
              <span style={{ fontSize: size * 0.09 }}>%</span>
            </div>
            {charging && (
              <div className="mt-1 flex items-center justify-center gap-1 text-[12px] font-medium text-white/90">
                <Zap className="size-3.5 fill-current" style={{ animation: "orbit-glow 1.2s ease-in-out infinite" }} aria-hidden /> {fast ? "Fast charging" : "Charging"}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

/** Live charger readings with count-up numbers. */
export function ChargerReadout({ b, compact }: { b: BatteryReading | undefined; compact?: boolean }) {
  const charging = b?.state === "charging";
  const w = useTween(charging ? (b?.energyRateW ?? null) : 0);
  const v = useTween(b?.voltageV ?? null);
  const a = useTween(charging && b?.energyRateW != null && b?.voltageV ? b.energyRateW / b.voltageV : 0);
  const cells: [string, string, string][] = [
    ["Power", w == null ? "-" : w.toFixed(1), "W"],
    ["Voltage", v == null ? "-" : v.toFixed(2), "V"],
    ["Current", a == null ? "-" : a.toFixed(2), "A"],
  ];
  return (
    <div className={cx("grid grid-cols-3 gap-2", compact ? "w-full" : "w-[360px]")}>
      {cells.map(([l, val, u]) => (
        <div key={l} className="rounded-xl border border-white/10 bg-white/[0.04] px-3 py-2 text-center backdrop-blur">
          <div className="text-[11px] text-fg-muted">{l}</div>
          <div className="tabular font-display text-xl font-semibold">
            {val}
            <span className="ml-0.5 text-xs text-fg-muted">{u}</span>
          </div>
        </div>
      ))}
    </div>
  );
}

/** A gentle rising two-note chime (synthesized; optional). */
function chime() {
  const ac = new AudioContext();
  const t = ac.currentTime;
  [659.25, 987.77].forEach((f, i) => {
    const o = ac.createOscillator();
    const g = ac.createGain();
    o.type = "sine";
    o.frequency.value = f;
    g.gain.setValueAtTime(0, t + i * 0.12);
    g.gain.linearRampToValueAtTime(0.18, t + i * 0.12 + 0.02);
    g.gain.exponentialRampToValueAtTime(0.001, t + i * 0.12 + 0.6);
    o.connect(g).connect(ac.destination);
    o.start(t + i * 0.12);
    o.stop(t + i * 0.12 + 0.65);
  });
  window.setTimeout(() => void ac.close(), 1200);
}

/** The charging animation in its own see-through window over other apps (?charge=1). */
export function ChargingPopup() {
  const [b, setB] = useState<BatteryReading | undefined>();
  useEffect(() => {
    document.documentElement.style.background = "transparent";
    document.body.style.background = "transparent";
    let first = true;
    const read = () =>
      void api.battery().then(
        (s) => {
          setB(s.batteries[0]);
          // This window has no settings context: read the sound setting directly.
          if (first && s.batteries[0]) void api.settings().then((st) => st["battery.chargeSound"] === true && chime(), () => {});
          first = false;
        },
        () => {},
      );
    read();
    const id = window.setInterval(read, 1500);
    return () => window.clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  if (!b) return null;
  return (
    <div className="grid h-screen w-screen place-items-center" style={{ animation: "orbit-fade-in 300ms ease-out" }} role="status" aria-label={`Charging, ${b.percent ?? 0} percent`}>
      <div className="flex flex-col items-center gap-4 rounded-[32px] bg-black/55 p-6 text-white backdrop-blur-xl">
        <ChargingRing percent={b.percent ?? 0} charging size={260} fast={(b.energyRateW ?? 0) >= 30} />
        <ChargerReadout b={{ ...b, state: "charging" }} compact />
      </div>
    </div>
  );
}

/** Full-window animation for a few seconds after the charger is plugged in. */
export function ChargingOverlay() {
  const { get } = useSettings();
  const [show, setShow] = useState(false);
  const [b, setB] = useState<BatteryReading | undefined>();
  useEvent<{ onAc: boolean; inApp?: boolean }>("power://source", async ({ onAc, inApp }) => {
    // When ORBIT isn't the window in use, the animation plays over other apps instead (main process).
    if (!onAc || inApp === false || !get<boolean>("battery.chargeAnimation", true)) return;
    try {
      const s = await api.battery();
      if (!s.batteries.length) return;
      setB(s.batteries[0]);
    } catch {
      return;
    }
    if (get<boolean>("battery.chargeSound", false)) chime();
    setShow(true);
  });
  // Charging power takes a moment to settle; refresh the readout while visible.
  useEffect(() => {
    if (!show) return;
    const id = window.setInterval(() => void api.battery().then((s) => setB(s.batteries[0]), () => {}), 1500);
    const hide = window.setTimeout(() => setShow(false), 6500);
    return () => {
      window.clearInterval(id);
      window.clearTimeout(hide);
    };
  }, [show]);
  if (!show || !b) return null;
  const fast = (b.energyRateW ?? 0) >= 30;
  return (
    <div className="fixed inset-0 z-[90] grid place-items-center bg-black/75 backdrop-blur-sm" style={{ animation: "orbit-fade-in 250ms ease-out" }} onClick={() => setShow(false)} role="status" aria-live="polite" aria-label={`Charging, ${b.percent ?? 0} percent`}>
      <div className="flex flex-col items-center gap-6">
        <ChargingRing percent={b.percent ?? 0} charging size={300} fast={fast} />
        <ChargerReadout b={{ ...b, state: "charging" }} />
        <div className="text-xs text-white/50">Click anywhere to close</div>
      </div>
    </div>
  );
}

/** Live card for the Battery page: polls quickly while charging. */
export function ChargingCard() {
  const s = useAsync(() => api.battery(), [], 3000);
  const b = s.data?.batteries[0];
  if (!b) return null;
  const charging = b.state === "charging";
  const fast = (b.energyRateW ?? 0) >= 30;
  const toFull = b.timeToFullSecs;
  return (
    <div className="relative flex flex-wrap items-center gap-8 overflow-hidden rounded-[var(--radius-card)] border border-line bg-[radial-gradient(ellipse_at_left,#0f1d17,var(--orbit-panel)_70%)] p-6">
      <ChargingRing percent={b.percent ?? 0} charging={charging} size={220} fast={fast} />
      <div className="min-w-[280px] flex-1 space-y-4">
        <div>
          <div className="text-xs text-fg-muted">{charging ? "Charging from the adapter" : b.state === "full" ? "Fully charged" : b.state === "discharging" ? "On battery" : "Plugged in, not charging"}</div>
          <div className="font-display text-2xl font-semibold">
            {charging ? (toFull ? `Full in about ${Math.max(1, Math.round(toFull / 60))} min` : fast ? "Fast charging" : "Charging") : b.state === "discharging" && b.timeToEmptySecs ? `${Math.round(b.timeToEmptySecs / 3600)}h ${Math.round((b.timeToEmptySecs % 3600) / 60)}m left` : `${b.percent ?? "-"}%`}
          </div>
        </div>
        <ChargerReadout b={b} compact />
        <div className="text-xs text-fg-subtle">
          Live from the battery driver every 3 s. {b.state === "discharging" && b.energyRateW ? `Using ${b.energyRateW.toFixed(1)} W from the battery.` : ""}
        </div>
      </div>
    </div>
  );
}
