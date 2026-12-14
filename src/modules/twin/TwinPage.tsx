// 3D PC: a live twin of this laptop. Open it up to see the parts; click one for its live readings and
// what you can do about it (cooling mode, battery optimise, brightness, and links to the right page).
// Every change asks first where it matters, is logged, and can be undone here.
import { BatteryCharging, Box, Fan, PackageOpen, Snowflake, Sun, Undo2, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useNav } from "@/app-shell/router";
import { api } from "@/shared/api";
import { formatBitsPerSec, formatBytes } from "@/shared/format";
import { useAsync } from "@/shared/hooks";
import { ConfirmDialog, useToast } from "@/shared/overlays";
import { Page } from "@/shared/Page";
import { usePerf } from "@/shared/samples";
import type { PowerMode } from "@/shared/types";
import { Badge, Button, Card, PageHeader } from "@/shared/ui";
import { TwinScene, type PartId } from "./scene";

const NAMES: Record<PartId, string> = { cpu: "Processor", fan: "Cooling", ram: "Memory", ssd: "Storage", battery: "Battery", wifi: "Wi-Fi", gpu: "Graphics", screen: "Screen" };
const ORDER: PartId[] = ["screen", "cpu", "fan", "ram", "gpu", "ssd", "battery", "wifi"];
const GO: Partial<Record<PartId, [string, string]>> = {
  cpu: ["programs", "Running Programs"],
  ram: ["programs", "Running Programs"],
  ssd: ["cleanup", "Cleanup"],
  battery: ["battery", "Battery Intelligence"],
  wifi: ["diagnostics", "Network Troubleshooter"],
  gpu: ["drivers", "Drivers"],
  fan: ["health", "Machine health"],
};
const OPT_KEY = "orbit.twin.batteryUndo";

export default function TwinPage() {
  const host = useRef<HTMLDivElement>(null);
  const scene = useRef<TwinScene | null>(null);
  const labelEls = useRef<Partial<Record<PartId, HTMLElement | null>>>({});
  const toast = useToast();
  const [picked, setPicked] = useState<PartId | null>(null);
  const [hover, setHover] = useState<PartId | null>(null);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [ask, setAsk] = useState<null | "cool" | "battery">(null);
  const { go } = useNav();
  const perf = usePerf();
  const battery = useAsync(() => api.battery(), [], 15_000);
  const wifi = useAsync(() => api.wifiStatus(), [], 10_000);
  const thermal = useAsync(() => api.thermal(), [], 10_000);
  const power = useAsync(() => api.powerStatus(), [], 15_000);
  const specs = useAsync(() => api.specs(), []);
  const [bright, setBright] = useState<number | null>(null);
  useEffect(() => setBright(power.data?.brightness ?? null), [power.data?.brightness]);

  useEffect(() => {
    const accent = getComputedStyle(document.documentElement).getPropertyValue("--orbit-accent").trim() || "#34d399";
    const s = new TwinScene(host.current!, accent);
    s.onHover = setHover;
    s.onPick = (id) => {
      setPicked(id);
    };
    scene.current = s;
    for (const id of ORDER) s.setLabel(id, labelEls.current[id] ?? null);
    return () => {
      s.dispose();
      scene.current = null;
    };
  }, []);
  useEffect(() => scene.current?.select(picked), [picked]);
  useEffect(() => scene.current?.setOpen(open), [open]);

  const last = perf[perf.length - 1];
  const b = battery.data?.batteries[0];
  const w = wifi.data?.interfaces.find((i) => i.connected);
  const temp = thermal.data?.latest?.cpu ?? thermal.data?.latest?.maxC ?? null;
  const memPct = last && last.memTotal ? (last.memUsed / last.memTotal) * 100 : 0;
  const net = (last?.rxBps ?? 0) + (last?.txBps ?? 0);
  const cooling = thermal.data?.cooling.active ?? false;

  useEffect(() => {
    scene.current?.update({
      cpu: last?.cpu ?? 0,
      temp,
      mem: memPct,
      disk: last?.diskActive ?? 0,
      net,
      battery: b?.percent ?? null,
      charging: !!b && /charg/i.test(b.state) && !/dis/i.test(b.state),
      signal: w?.signalPercent ?? null,
      brightness: bright,
      cooling,
    });
  }, [last, temp, memPct, net, b, w, bright, cooling]);

  const run = async (label: string, f: () => Promise<unknown>, ok: string) => {
    setBusy(label);
    try {
      await f();
      toast("success", ok);
      void thermal.reload();
      void power.reload();
    } catch (e) {
      toast("error", e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  };

  // Battery optimise: power efficiency and a dimmer screen; remembers what to put back.
  const undo = (() => {
    try {
      return JSON.parse(localStorage.getItem(OPT_KEY) ?? "null") as { mode: PowerMode | null; brightness: number | null } | null;
    } catch {
      return null;
    }
  })();
  const optimise = () =>
    run(
      "battery",
      async () => {
        localStorage.setItem(OPT_KEY, JSON.stringify({ mode: power.data?.mode ?? "balanced", brightness: power.data?.brightness ?? null }));
        await api.setPowerMode("efficiency");
        if ((power.data?.brightness ?? 0) > 50) await api.setBrightness(50, true);
      },
      "Battery optimised: power efficiency on, screen dimmed.",
    );
  const undoOptimise = () =>
    run(
      "battery",
      async () => {
        if (undo?.mode) await api.setPowerMode(undo.mode);
        if (undo?.brightness != null) await api.setBrightness(undo.brightness, true);
        localStorage.removeItem(OPT_KEY);
      },
      "Battery settings put back.",
    );

  const sp = specs.data;
  const detail = (id: PartId): { rows: [string, string][]; badge?: string } => {
    switch (id) {
      case "cpu":
        return {
          rows: [
            ["Load", last?.cpu != null ? `${Math.round(last.cpu)}%` : "–"],
            ["Temperature", temp != null ? `${Math.round(temp)} °C` : "Not reported"],
            ["Model", sp?.cpu.name ?? "–"],
            ["Cores / threads", sp ? `${sp.cpu.cores} / ${sp.cpu.threads}` : "–"],
            ["Speed now", thermal.data?.cpuMhz ? `${(thermal.data.cpuMhz / 1000).toFixed(2)} GHz` : "–"],
          ],
          badge: thermal.data?.level && thermal.data.level !== "unknown" ? thermal.data.level : undefined,
        };
      case "fan":
        return {
          rows: [
            ["Fans", thermal.data?.fans.length ? thermal.data.fans.map((f) => (f.rpm ? `${f.rpm} rpm` : f.status)).join(", ") : "Speed not reported by Windows"],
            ["Cooling mode", cooling ? "On" : "Off"],
            ["Dust check", thermal.data?.dust.verdict ?? "–"],
          ],
        };
      case "ram":
        return {
          rows: [
            ["In use", last ? `${formatBytes(last.memUsed)} of ${formatBytes(last.memTotal)}` : "–"],
            ["Used", `${Math.round(memPct)}%`],
            ["Modules", sp ? sp.memory.modules.map((m) => `${formatBytes(m.sizeBytes)} ${m.type ?? ""} ${m.speedMTs ? `${m.speedMTs} MT/s` : ""}`.trim()).join(", ") || "–" : "–"],
          ],
        };
      case "ssd":
        return {
          rows: [
            ["Busy", last?.diskActive != null ? `${Math.round(last.diskActive)}%` : "–"],
            ["Read / write", last ? `${formatBytes(last.diskReadBps ?? 0)}/s · ${formatBytes(last.diskWriteBps ?? 0)}/s` : "–"],
            ["Free", sp ? sp.volumes.map((v) => `${v.letter} ${formatBytes(v.freeBytes)} free`).join(", ") : "–"],
          ],
        };
      case "battery":
        return b
          ? {
              rows: [
                ["Charge", b.percent != null ? `${Math.round(b.percent)}%` : "–"],
                ["State", b.state],
                ["Power", b.energyRateW != null ? `${Math.abs(b.energyRateW).toFixed(1)} W` : "–"],
                ["Health", b.energyFullWh && b.energyDesignWh ? `${Math.round((b.energyFullWh / b.energyDesignWh) * 100)}% of design` : "–"],
                ["Power mode", power.data?.mode ?? "–"],
              ],
            }
          : { rows: [["Battery", "None found (desktop PC)"]] };
      case "wifi":
        return w
          ? {
              rows: [
                ["Network", w.ssid ?? "–"],
                ["Signal", w.signalPercent != null ? `${w.signalPercent}%` : "–"],
                ["Traffic now", formatBitsPerSec(net)],
                ["Link", w.receiveMbps ? `${w.receiveMbps} Mbps` : "–"],
              ],
            }
          : { rows: [["Wi-Fi", "Not connected"]] };
      case "gpu":
        return { rows: (sp?.gpus ?? []).map((g) => [g.name, g.driverDate ? `driver ${g.driverDate}` : ""] as [string, string]).concat(sp?.gpus.length ? [] : [["Graphics", "–"]]) };
      case "screen":
        return {
          rows: [
            ["Display", sp?.displays[0] ? `${sp.displays[0].width}×${sp.displays[0].height} at ${sp.displays[0].refreshHz} Hz` : "–"],
            ["Brightness", bright != null ? `${bright}%` : "Not adjustable from Windows"],
          ],
        };
    }
  };

  const actions = (id: PartId) => {
    if (id === "cpu" || id === "fan")
      return cooling ? (
        <Button size="sm" icon={Fan} busy={busy === "cool"} onClick={() => void run("cool", () => api.setCooling(false), "Cooling mode off: previous settings restored.")}>
          Turn cooling mode off
        </Button>
      ) : (
        <Button size="sm" variant="primary" icon={Snowflake} onClick={() => setAsk("cool")}>
          Cool it down
        </Button>
      );
    if (id === "battery" && b)
      return (
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="primary" icon={BatteryCharging} busy={busy === "battery"} onClick={() => setAsk("battery")}>
            Optimise battery
          </Button>
          {undo && (
            <Button size="sm" icon={Undo2} busy={busy === "battery"} onClick={() => void undoOptimise()}>
              Undo
            </Button>
          )}
        </div>
      );
    if (id === "screen" && bright != null)
      return (
        <label className="flex items-center gap-2 text-xs text-white/70">
          <Sun className="size-4" />
          <input
            type="range"
            min={5}
            max={100}
            value={bright}
            onChange={(e) => setBright(Number(e.target.value))}
            onPointerUp={() => void api.setBrightness(bright ?? 50, true).catch(() => {})}
            onKeyUp={() => void api.setBrightness(bright ?? 50, true).catch(() => {})}
            className="flex-1 accent-[var(--color-accent)]"
            aria-label="Screen brightness"
          />
          <span className="tabular w-9 text-right">{bright}%</span>
        </label>
      );
    return null;
  };

  const shown = picked ?? hover;

  return (
    <Page>
      <PageHeader
        icon={Box}
        title="3D PC"
        description={sp ? `${sp.system.manufacturer} ${sp.system.model}, live.` : "Your PC, live."}
        actions={
          <Button variant={open ? "secondary" : "primary"} icon={PackageOpen} onClick={() => setOpen((v) => !v)} title={open ? "Put the keyboard back" : "Lift the keyboard away to see inside"}>
            {open ? "Close up" : "Open up"}
          </Button>
        }
      />
      <Card className="relative overflow-hidden">
        <div className="relative h-[clamp(440px,72vh,780px)] bg-[radial-gradient(ellipse_at_center,#13221b_0%,#050a07_75%)]">
          <div ref={host} className="absolute inset-0" />
          {ORDER.map((id) => (
            <button
              key={id}
              ref={(el) => {
                labelEls.current[id] = el;
                scene.current?.setLabel(id, el);
              }}
              onClick={() => setPicked(id)}
              className={`absolute top-0 left-0 rounded-full border px-2.5 py-1 text-[11px] font-medium whitespace-nowrap backdrop-blur-sm transition-[opacity,colors] duration-300 ${
                shown === id ? "border-accent bg-accent/25 text-white" : "border-white/15 bg-black/45 text-white/80 hover:text-white"
              }`}
              style={{ opacity: 0 }}
            >
              {NAMES[id]}
              {id === "cpu" && last?.cpu != null && <span className="tabular ml-1.5 text-white/60">{Math.round(last.cpu)}%</span>}
              {id === "ram" && <span className="tabular ml-1.5 text-white/60">{Math.round(memPct)}%</span>}
              {id === "battery" && b?.percent != null && <span className="tabular ml-1.5 text-white/60">{Math.round(b.percent)}%</span>}
              {id === "fan" && cooling && <span className="ml-1.5 text-sky-300">cooling</span>}
            </button>
          ))}

          {!open && !picked && (
            <div className="pointer-events-none absolute bottom-14 left-1/2 -translate-x-1/2 rounded-full bg-black/50 px-4 py-1.5 text-xs text-white/75 backdrop-blur-sm">Open it up to see and control the parts inside</div>
          )}

          {picked && (
            <div className="absolute top-4 right-4 w-80 rounded-xl border border-white/10 bg-black/70 p-4 text-white shadow-2xl backdrop-blur-md">
              <div className="mb-3 flex items-center gap-2">
                <span className="font-display text-base font-semibold">{NAMES[picked]}</span>
                {detail(picked).badge && <Badge tone={detail(picked).badge === "hot" || detail(picked).badge === "critical" ? "critical" : "accent"}>{detail(picked).badge}</Badge>}
                <button className="ml-auto grid size-7 place-items-center rounded-full hover:bg-white/10" onClick={() => setPicked(null)} aria-label="Close">
                  <X className="size-4" />
                </button>
              </div>
              <dl className="space-y-2 text-[13px]">
                {detail(picked).rows.map(([k, v]) => (
                  <div key={k} className="flex gap-3">
                    <dt className="w-28 shrink-0 text-white/55">{k}</dt>
                    <dd className="tabular min-w-0 break-words">{v}</dd>
                  </div>
                ))}
              </dl>
              <div className="mt-4 space-y-2">
                {actions(picked)}
                {GO[picked] && (
                  <Button size="sm" variant="ghost" onClick={() => go(GO[picked]![0] as never)}>
                    Open {GO[picked]![1]}
                  </Button>
                )}
              </div>
            </div>
          )}
          <div className="pointer-events-none absolute bottom-3 left-4 text-[11px] text-white/45">Drag to turn · scroll to zoom · click a part</div>
        </div>
      </Card>

      <ConfirmDialog
        open={ask === "cool"}
        onClose={() => setAsk(null)}
        onConfirm={() => void run("cool", () => api.setCooling(true), "Cooling mode on.")}
        title="Cool it down?"
        confirmLabel="Turn on cooling mode"
        danger={false}
      >
        Caps the processor at 80% speed (no turbo boost, the main source of heat) and switches Windows to best power efficiency. Games and heavy apps run slower. Turn it off here to restore your settings.
      </ConfirmDialog>
      <ConfirmDialog
        open={ask === "battery"}
        onClose={() => setAsk(null)}
        onConfirm={() => void optimise()}
        title="Optimise battery?"
        confirmLabel="Optimise"
        danger={false}
      >
        Switches Windows to best power efficiency{(power.data?.brightness ?? 0) > 50 ? " and dims the screen to 50%" : ""}. Undo puts your previous settings back.
      </ConfirmDialog>
    </Page>
  );
}
