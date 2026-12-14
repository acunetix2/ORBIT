import { Laptop } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import type { WifiNetwork } from "@/shared/types";
import { Button, cx } from "@/shared/ui";
import { estimateDistance, fmtMetres } from "./distance";
import { WifiGlyph } from "./WifiGlyph";

/** Stable pseudo-random angle per network, so a network keeps its place between scans. */
function angleOf(key: string): number {
  let h = 2166136261;
  for (let i = 0; i < key.length; i++) h = Math.imul(h ^ key.charCodeAt(i), 16777619);
  return ((h >>> 0) % 3600) / 3600 * Math.PI * 2;
}

/** Distance rings (metres), placed on a log scale out to 100 m. */
const RINGS = [2, 5, 10, 25, 50, 100];
const radiusOf = (m: number) => 0.14 + 0.83 * Math.max(0, Math.min(1, Math.log10(Math.max(1, m)) / 2));
const bandKey = (b: { band: string | null; channel: number | null }) => (b.band?.startsWith("2.4") || (b.channel != null && b.channel <= 14) ? "2.4" : b.band?.startsWith("6") ? "6" : "5");

const levelOf = (pct: number) => (pct >= 75 ? 4 : pct >= 55 ? 3 : pct >= 35 ? 2 : 1);
const colorOf = (pct: number) => (pct >= 55 ? "var(--color-accent)" : pct >= 35 ? "var(--color-medium)" : "var(--color-critical)");
const isOpen = (n: WifiNetwork) => /open/i.test(n.authentication ?? "") && /none/i.test(n.encryption ?? "none");

/**
 * Radar map of nearby Wi-Fi: this PC in the centre, stronger networks closer.
 * Distance comes from signal strength; Windows doesn't report direction, so each network
 * gets a fixed angle of its own.
 */
export function WifiMap({ networks, currentSsid, saved, connecting, onConnect }: { networks: WifiNetwork[]; currentSsid: string | null; saved: string[]; connecting: string | null; onConnect: (ssid: string) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState(520);
  const [sel, setSel] = useState<string | null>(null);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setSize(Math.max(320, Math.min(e.contentRect.width, 600))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const nodes = useMemo(() => {
    const list = networks.map((n) => {
      const top = n.bss.reduce<(typeof n.bss)[number] | null>((m, b) => ((b.signalPercent ?? 0) > (m?.signalPercent ?? -1) ? b : m), null);
      const best = top?.signalPercent ?? 0;
      const key = n.ssid || n.bss[0]?.bssid || "?";
      const dist = estimateDistance(best, top ? bandKey(top) : "2.4");
      return { n, key, best, dist, a: angleOf(key), r: radiusOf(dist.m), current: !!n.ssid && n.ssid === currentSsid };
    });
    // Even spacing in a stable order (by each network's own hash), so labels don't collide
    // and a network keeps roughly the same place as others come and go.
    list.sort((x, y) => x.a - y.a);
    const step = (Math.PI * 2) / Math.max(1, list.length);
    const start = list[0]?.a ?? 0;
    list.forEach((x, i) => {
      x.a = start + i * step;
      // Alternate slightly in and out so neighbours at similar strength don't line up.
      x.r = Math.min(0.97, x.r + (i % 2 ? 0.04 : -0.02));
    });
    return list;
  }, [networks, currentSsid]);

  const R = size / 2 - 34;
  const c = size / 2;
  const picked = nodes.find((x) => x.key === sel) ?? null;

  return (
    <div className="flex flex-col items-center gap-3 lg:flex-row lg:items-start">
      <div ref={box} className="w-full max-w-[620px] flex-1">
        <div className="relative mx-auto select-none" style={{ width: size, height: size }}>
          <svg width={size} height={size} className="absolute inset-0" aria-hidden>
            <defs>
              <radialGradient id="wm-bg">
                <stop offset="0" stopColor="var(--color-accent)" stopOpacity=".14" />
                <stop offset="1" stopColor="var(--color-accent)" stopOpacity="0" />
              </radialGradient>
              <linearGradient id="wm-sweep" x1="0" y1="0" x2="1" y2="0">
                <stop offset="0" stopColor="var(--color-accent)" stopOpacity="0" />
                <stop offset="1" stopColor="var(--color-accent)" stopOpacity=".28" />
              </linearGradient>
            </defs>
            <circle cx={c} cy={c} r={R + 10} fill="url(#wm-bg)" />
            {RINGS.map((m, i) => {
              const rr = radiusOf(m) * R;
              const last = i === RINGS.length - 1;
              return (
                <g key={m}>
                  <circle cx={c} cy={c} r={rr} fill="none" stroke="var(--color-line-strong)" strokeDasharray={last ? undefined : "3 6"} />
                  <text x={c + 4} y={c - rr - 3} fontSize="9.5" fill="var(--color-fg-subtle)">
                    {m} m
                  </text>
                </g>
              );
            })}
            <line x1={c - R} x2={c + R} y1={c} y2={c} stroke="var(--color-line)" />
            <line x1={c} x2={c} y1={c - R} y2={c + R} stroke="var(--color-line)" />
            <g style={{ transformOrigin: `${c}px ${c}px`, animation: "orbit-spin 6s linear infinite" }}>
              <path d={`M${c},${c} L${c + R},${c} A${R},${R} 0 0 0 ${c + R * Math.cos(-0.7)},${c + R * Math.sin(-0.7)} Z`} fill="url(#wm-sweep)" />
            </g>
            {nodes
              .filter((x) => x.current || x.key === sel)
              .map((x) => (
                <line key={x.key} x1={c} y1={c} x2={c + Math.cos(x.a) * x.r * R} y2={c + Math.sin(x.a) * x.r * R} stroke={colorOf(x.best)} strokeWidth="1.5" strokeDasharray="4 4" style={{ animation: "orbit-dash 1s linear infinite" }} />
              ))}
          </svg>
          <div className="absolute grid size-12 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full border border-accent/50 bg-bg-raised shadow-[0_0_24px_-4px_var(--color-accent)]" style={{ left: c, top: c }} title="This PC">
            <Laptop className="size-5 text-accent" aria-hidden />
          </div>
          {nodes.map((x) => {
            const col = colorOf(x.best);
            const name = x.n.ssid || "Hidden";
            return (
              <button
                key={x.key}
                onClick={() => setSel(sel === x.key ? null : x.key)}
                title={`${name} · ${x.best}% · about ${fmtMetres(x.dist.m)}`}
                className={cx("absolute flex -translate-x-1/2 -translate-y-1/2 flex-col items-center transition-[left,top] duration-700", sel && sel !== x.key && "opacity-50")}
                style={{ left: c + Math.cos(x.a) * x.r * R, top: c + Math.sin(x.a) * x.r * R }}
              >
                <span className={cx("grid place-items-center rounded-full border bg-bg-raised/90 p-1 backdrop-blur", x.current ? "border-accent" : "border-line-strong")} style={x.current || sel === x.key ? { boxShadow: `0 0 0 3px color-mix(in srgb, ${col} 25%, transparent), 0 0 18px ${col}` } : undefined}>
                  <WifiGlyph level={levelOf(x.best)} color={col} size={x.current ? 30 : 24} locked={!isOpen(x.n)} />
                </span>
                <span className={cx("mt-0.5 max-w-[110px] truncate rounded px-1 text-[10.5px]", x.current ? "bg-accent-soft font-semibold text-accent" : "text-fg-muted", !x.n.ssid && "italic")}>{name}</span>
              </button>
            );
          })}
        </div>
      </div>
      <div className="w-full shrink-0 lg:w-64">
        {picked ? (
          <div className="rounded-xl border border-line bg-bg-sunken p-3">
            <div className="flex items-center gap-2">
              <WifiGlyph level={levelOf(picked.best)} color={colorOf(picked.best)} size={32} locked={!isOpen(picked.n)} />
              <div className="min-w-0">
                <div className="truncate font-semibold">{picked.n.ssid || "Hidden network"}</div>
                <div className="tabular text-sm font-semibold" style={{ color: colorOf(picked.best) }}>
                  {picked.best}%
                </div>
              </div>
            </div>
            <div className="mt-3 rounded-lg border border-line bg-panel px-3 py-2">
              <div className="text-[11px] text-fg-subtle">Distance (estimate)</div>
              <div className="tabular text-base font-semibold text-fg">About {fmtMetres(picked.dist.m)}</div>
              <div className="tabular text-[11px] text-fg-muted">
                likely {fmtMetres(picked.dist.lo)} – {fmtMetres(picked.dist.hi)}
              </div>
            </div>
            <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs">
              <dt className="text-fg-subtle">Security</dt>
              <dd className={isOpen(picked.n) ? "text-critical" : ""}>{isOpen(picked.n) ? "Open" : picked.n.authentication ?? "?"}</dd>
              <dt className="text-fg-subtle">Bands</dt>
              <dd>{[...new Set(picked.n.bss.map((b) => b.band ?? "?"))].join(", ")}</dd>
              <dt className="text-fg-subtle">Channels</dt>
              <dd>{[...new Set(picked.n.bss.map((b) => b.channel ?? "?"))].join(", ")}</dd>
              <dt className="text-fg-subtle">Access points</dt>
              <dd>{picked.n.bss.length}</dd>
              <dt className="text-fg-subtle">Signal</dt>
              <dd className="tabular">{Math.round(picked.best / 2 - 100)} dBm</dd>
            </dl>
            {picked.current ? (
              <div className="mt-3 text-xs font-medium text-accent">Connected</div>
            ) : picked.n.ssid ? (
              <Button size="sm" variant="primary" className="mt-3 w-full" busy={connecting === picked.n.ssid} disabled={!!connecting} onClick={() => onConnect(picked.n.ssid)}>
                {saved.includes(picked.n.ssid) ? "Connect" : isOpen(picked.n) ? "Connect (open network)" : "Enter password"}
              </Button>
            ) : null}
            <p className="mt-2 text-[11px] text-fg-subtle">Direction isn't known: Windows reports signal strength only. Walls make it look farther.</p>
          </div>
        ) : (
          <div className="space-y-1.5 text-xs">
            {[
              ["var(--color-accent)", "Strong"],
              ["var(--color-medium)", "Fair"],
              ["var(--color-critical)", "Weak"],
            ].map(([col, l]) => (
              <div key={l} className="flex items-center gap-2 text-fg-muted">
                <span className="size-2.5 rounded-full" style={{ background: col, boxShadow: `0 0 6px ${col}` }} />
                {l}
              </div>
            ))}
            <div className="pt-1 text-fg-subtle" title="Distance is estimated from signal strength. Windows doesn't report direction, so each network keeps a fixed angle.">
              Rings show estimated distance. Click a network to connect.
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
