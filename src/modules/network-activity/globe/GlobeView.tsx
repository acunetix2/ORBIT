import { Crosshair, Globe2, Maximize2, Minus, Plus, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { api } from "@/shared/api";
import { useAsync } from "@/shared/hooks";
import type { FlowRisk } from "@/shared/types";
import { Badge, Button, cx, ErrorState, Select, Tabs } from "@/shared/ui";
import { RISK } from "../NetworkFlow";
import { BY_CODE, groupByCountry, type RiskFilter } from "./geo-math";
import { GlobeScene } from "./scene";

const css = (name: string, fallback: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback;

/** Interactive 3D globe of where this PC's internet connections go. */
export default function GlobeView() {
  const data = useAsync(() => api.networkGeo(), [], 5000);
  const host = useRef<HTMLDivElement>(null);
  const scene = useRef<GlobeScene | null>(null);
  const [filter, setFilter] = useState<RiskFilter>("all");
  const [app, setApp] = useState("");
  const [picked, setPicked] = useState<string | null>(null);
  const [hover, setHover] = useState<{ code: string; x: number; y: number } | null>(null);

  const conns = data.data?.conns ?? [];
  const groups = useMemo(() => groupByCountry(conns, filter, app || null), [conns, filter, app]);
  const apps = useMemo(() => [...new Set(conns.filter((c) => c.country).map((c) => c.app))].sort((a, b) => a.localeCompare(b)), [conns]);
  const local = conns.filter((c) => !c.country).length;

  useEffect(() => {
    const s = new GlobeScene(host.current!, {
      ocean: "#071a12",
      land: "#173a29",
      border: "rgba(120, 220, 170, 0.35)",
      accent: css("--orbit-accent", "#34d399"),
      risk: {
        trusted: css("--orbit-accent", "#34d399"),
        normal: css("--orbit-info", "#38bdf8"),
        unusual: css("--orbit-medium", "#f59e0b"),
        suspicious: css("--orbit-critical", "#f43f5e"),
      },
    });
    s.onHover = (code, x, y) => setHover(code ? { code, x, y } : null);
    s.onPick = (code) => setPicked(code);
    scene.current = s;
    return () => {
      s.dispose();
      scene.current = null;
    };
  }, []);

  useEffect(() => scene.current?.setData(groups, data.data?.home ?? null), [groups, data.data?.home]);

  const sel = picked ? groups.find((g) => g.code === picked) : null;
  const hov = hover ? groups.find((g) => g.code === hover.code) : null;

  return (
    <div className="flex min-h-0 flex-1">
      <div className="relative min-w-0 flex-1 bg-[radial-gradient(ellipse_at_center,#0b1f16_0%,#050a07_70%)]">
        <div ref={host} className="absolute inset-0" />

        <div className="pointer-events-none absolute top-3 left-3 flex flex-wrap items-center gap-2">
          <div className="pointer-events-auto rounded-lg bg-black/45 backdrop-blur-sm">
            <Tabs<RiskFilter> value={filter} onChange={setFilter} tabs={[{ id: "all", label: "All" }, { id: "flagged", label: "Flagged" }, { id: "suspicious", label: "Suspicious" }]} />
          </div>
          <div className="pointer-events-auto">
            <Select label="App" hideLabel value={app} onChange={(e) => setApp(e.target.value)}>
              <option value="">All apps</option>
              {apps.map((a) => (
                <option key={a} value={a}>
                  {a}
                </option>
              ))}
            </Select>
          </div>
        </div>

        <div className="pointer-events-none absolute bottom-3 left-3 flex flex-wrap items-center gap-3 rounded-lg bg-black/45 px-3 py-1.5 text-[11px] text-white/80 backdrop-blur-sm">
          {data.data?.home && (
            <span className="flex items-center gap-1.5">
              <span className="size-2 rounded-full bg-white" />
              You ({BY_CODE.get(data.data.home)?.n ?? data.data.home})
            </span>
          )}
          {(Object.keys(RISK) as FlowRisk[]).map((r) => (
            <span key={r} className="flex items-center gap-1.5">
              <span className="size-2 rounded-full" style={{ background: `var(${RISK[r].cssVar})` }} />
              {RISK[r].label}
            </span>
          ))}
        </div>
        <div className="absolute top-3 right-3 flex flex-col overflow-hidden rounded-lg bg-black/45 text-white/80 backdrop-blur-sm">
          {(
            [
              [Plus, "Zoom in", 0.75],
              [Minus, "Zoom out", 1.33],
              [Maximize2, "Reset zoom", null],
            ] as const
          ).map(([Icon, label, f]) => (
            <button key={label} onClick={() => scene.current?.zoom(f)} title={label} aria-label={label} className="grid size-8 place-items-center hover:bg-white/10 hover:text-white">
              <Icon className="size-4" />
            </button>
          ))}
        </div>
        <button className="absolute right-3 bottom-3 text-[10px] text-white/45 hover:text-white/80" onClick={() => void api.openExternal("https://db-ip.com")}>
          IP geolocation by DB-IP
        </button>

        {hov && hover && (
          <div className="pointer-events-none absolute z-10 max-w-64 rounded-lg border border-line bg-panel/95 px-3 py-2 text-xs shadow-xl backdrop-blur" style={{ left: hover.x + 14, top: hover.y + 10 }}>
            <div className="font-medium text-fg">{hov.name}</div>
            <div className="text-fg-muted">
              {hov.conns.length} connection{hov.conns.length === 1 ? "" : "s"} · {hov.apps.slice(0, 3).join(", ")}
              {hov.apps.length > 3 ? ` +${hov.apps.length - 3}` : ""}
            </div>
          </div>
        )}
        {data.error && !data.data && (
          <div className="absolute inset-0 grid place-items-center p-6">
            <ErrorState error={data.error} onRetry={data.reload} />
          </div>
        )}
        {data.data && !data.data.ready && <div className="absolute top-14 left-3 rounded-lg bg-black/60 px-3 py-2 text-xs text-white/80">Location data missing from this build.</div>}
      </div>

      <aside className="flex w-80 shrink-0 flex-col border-l border-line">
        {sel ? (
          <>
            <div className="flex items-center gap-2 border-b border-line px-4 py-3">
              <Badge>{sel.code}</Badge>
              <span className="min-w-0 flex-1 truncate font-medium text-fg">{sel.name}</span>
              <Button variant="ghost" icon={Crosshair} onClick={() => scene.current?.focus(sel.code)} aria-label="Show on globe" />
              <Button variant="ghost" icon={X} onClick={() => setPicked(null)} aria-label="Close" />
            </div>
            <ul className="min-h-0 flex-1 divide-y divide-line overflow-y-auto">
              {sel.conns.map((c) => (
                <li key={c.id} className="px-4 py-2.5">
                  <div className="flex items-center gap-2">
                    <span className="size-2 shrink-0 rounded-full" style={{ background: `var(${RISK[c.risk].cssVar})` }} />
                    <span className="truncate text-[13px] text-fg">{c.app}</span>
                    <span className="ml-auto shrink-0 text-[11px] text-fg-subtle">{c.service}</span>
                  </div>
                  <div className="selectable mt-0.5 truncate pl-4 text-xs text-fg-muted">{c.host ?? c.org ?? c.remoteAddr}{c.remotePort != null ? `:${c.remotePort}` : ""}</div>
                  {c.risk !== "trusted" && c.risk !== "normal" && <div className="mt-0.5 pl-4 text-[11px] text-fg-subtle">{c.reasons[0]}</div>}
                </li>
              ))}
            </ul>
          </>
        ) : (
          <>
            <div className="flex items-center gap-2 border-b border-line px-4 py-3">
              <Globe2 className="size-4 text-accent" />
              <span className="font-medium text-fg">Countries</span>
              <span className="ml-auto text-xs text-fg-subtle">{groups.length}</span>
            </div>
            <ul className="min-h-0 flex-1 overflow-y-auto">
              {groups.map((g) => (
                <li key={g.code}>
                  <button
                    onClick={() => {
                      setPicked(g.code);
                      scene.current?.focus(g.code);
                    }}
                    className={cx("flex w-full items-center gap-3 px-4 py-2 text-left transition-colors hover:bg-panel-2", hover?.code === g.code && "bg-panel-2")}
                  >
                    <span className="size-2 shrink-0 rounded-full" style={{ background: `var(${RISK[g.risk].cssVar})` }} />
                    <span className="min-w-0 flex-1 truncate text-[13px] text-fg">{g.name}</span>
                    <span className="tabular text-xs text-fg-muted">{g.conns.length}</span>
                  </button>
                </li>
              ))}
              {!groups.length && data.data && <li className="px-4 py-8 text-center text-xs text-fg-subtle">No internet connections</li>}
            </ul>
            {local > 0 && <div className="border-t border-line px-4 py-2 text-[11px] text-fg-subtle">{local} local or unknown not shown</div>}
          </>
        )}
      </aside>
    </div>
  );
}
