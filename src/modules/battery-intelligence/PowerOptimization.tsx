// Battery optimization: power mode, screen-off and sleep timers, and brightness. Each change is a
// user action, confirmed where it matters, applied through Windows' own power APIs, and recorded in
// Activity History. Nothing changes automatically.
import { Leaf, MonitorOff, Moon, Rocket, Scale, Sun } from "lucide-react";
import { useEffect, useState } from "react";
import { useSettings } from "@/app-shell/settings";
import { api } from "@/shared/api";
import { useAsync } from "@/shared/hooks";
import { toOrbitError } from "@/shared/ipc";
import { ConfirmDialog, useToast } from "@/shared/overlays";
import type { PowerMode } from "@/shared/types";
import { Badge, Card, CardHeader, ErrorState, LoadingBlock, Select, Toggle, cx } from "@/shared/ui";

const MODES: { id: PowerMode; label: string; icon: typeof Leaf; blurb: string }[] = [
  { id: "efficiency", label: "Best power efficiency", icon: Leaf, blurb: "Longest battery life, cooler and quieter. Heavy apps run a little slower." },
  { id: "balanced", label: "Balanced", icon: Scale, blurb: "Windows' default: speed when you need it, saving when you don't." },
  { id: "performance", label: "Best performance", icon: Rocket, blurb: "Fastest, but uses more power and runs warmer." },
];
const TIMES = [1, 2, 3, 5, 10, 15, 20, 30, 45, 60, 120, 0];
const label = (m: number) => (m === 0 ? "Never" : m < 60 ? `${m} min` : `${m / 60} hour${m === 60 ? "" : "s"}`);

export function PowerOptimization() {
  const st = useAsync(() => api.powerStatus(), [], 30_000);
  const toast = useToast();
  const { get, set } = useSettings();
  const [mode, setMode] = useState<PowerMode | null>(null);
  const [bright, setBright] = useState<number | null>(null);
  useEffect(() => setBright(st.data?.brightness ?? null), [st.data?.brightness]);

  const run = async (fn: () => Promise<void>, ok: string) => {
    try {
      await fn();
      toast("success", ok);
      void st.reload();
    } catch (e) {
      toast("error", toOrbitError(e).message);
    }
  };

  const s = st.data;
  const timeout = (kind: "screen" | "sleep", source: "ac" | "dc") => {
    const v = s?.timeouts[kind][source];
    const options = v != null && !TIMES.includes(v) ? [...TIMES, v].sort((a, b) => (a || 1e9) - (b || 1e9)) : TIMES;
    return (
      <Select
        label={source === "dc" ? "On battery" : "Plugged in"}
        value={v == null ? "" : String(v)}
        disabled={v == null}
        onChange={(e) => {
          const m = Number(e.target.value);
          void run(() => api.setPowerTimeout(kind, source, m), `${kind === "screen" ? "Screen" : "Sleep"} ${source === "dc" ? "on battery" : "when plugged in"}: ${label(m)}.`);
        }}
      >
        {v == null && <option value="">Not available</option>}
        {options.map((m) => (
          <option key={m} value={String(m)}>
            {label(m)}
          </option>
        ))}
      </Select>
    );
  };

  return (
    <Card>
      <CardHeader
        icon={Leaf}
        title="Battery optimization"
       
        actions={s && <Badge tone={s.onAc ? "accent" : "info"}>{s.onAc ? "Plugged in" : "On battery"}{s.energySaver ? " · Energy saver on" : ""}</Badge>}
      />
      {st.error && !s ? (
        <div className="px-5 pb-5">
          <ErrorState error={st.error} onRetry={st.reload} compact />
        </div>
      ) : !s ? (
        <LoadingBlock rows={3} />
      ) : (
        <div className="space-y-5 px-5 pb-5">
          <div>
            <div className="mb-2 text-[13px] font-medium">Power mode</div>
            <div className="grid gap-2 md:grid-cols-3">
              {MODES.map((m) => {
                const active = s.mode === m.id;
                return (
                  <button
                    key={m.id}
                    onClick={() => !active && setMode(m.id)}
                    className={cx("flex gap-3 rounded-xl border p-3 text-left transition-colors", active ? "border-accent bg-accent-soft" : "border-line hover:border-line-strong")}
                    aria-pressed={active}
                  >
                    <m.icon className={cx("mt-0.5 size-5 shrink-0", active ? "text-accent" : "text-fg-subtle")} aria-hidden />
                    <span>
                      <span className="block text-[13px] font-medium">{m.label}</span>
                      <span className="block text-xs text-fg-muted">{m.blurb}</span>
                    </span>
                  </button>
                );
              })}
            </div>
            {s.mode == null && <p className="mt-1.5 text-xs text-fg-subtle">Windows uses a custom power mode right now.</p>}
          </div>

          <div className="grid gap-5 md:grid-cols-3">
            <div className="space-y-2">
              <div className="flex items-center gap-2 text-[13px] font-medium">
                <MonitorOff className="size-4 text-fg-subtle" aria-hidden /> Turn off the screen after
              </div>
              {timeout("screen", "dc")}
              {timeout("screen", "ac")}
            </div>
            <div className="space-y-2">
              <div className="flex items-center gap-2 text-[13px] font-medium">
                <Moon className="size-4 text-fg-subtle" aria-hidden /> Sleep after
              </div>
              {timeout("sleep", "dc")}
              {timeout("sleep", "ac")}
            </div>
            <div className="space-y-2">
              <div className="flex items-center gap-2 text-[13px] font-medium">
                <Sun className="size-4 text-fg-subtle" aria-hidden /> Brightness
                <span className="tabular ml-auto text-fg-muted">{bright == null ? "-" : `${bright}%`}</span>
              </div>
              {bright == null ? (
                <p className="text-xs text-fg-subtle">This display's brightness can't be set by Windows (usually an external monitor).</p>
              ) : (
                <>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    step={5}
                    value={bright}
                    aria-label="Brightness"
                    className="w-full accent-[var(--orbit-accent)]"
                    onChange={(e) => {
                      const v = Number(e.target.value);
                      setBright(v);
                      void api.setBrightness(v).catch(() => {});
                    }}
                    onMouseUp={() => bright != null && void api.setBrightness(bright, true).catch(() => {})}
                    onKeyUp={() => bright != null && void api.setBrightness(bright, true).catch(() => {})}
                  />
                  <p className="text-xs text-fg-subtle">The screen is usually the biggest drain. Every 10% lower adds noticeable runtime.</p>
                </>
              )}
            </div>
          </div>

          <div className="grid gap-3 border-t border-line pt-4 md:grid-cols-2">
            <Toggle checked={get<boolean>("battery.chargeAnimation", true)} onChange={(v) => void set("battery.chargeAnimation", v)} label="Charging animation" description="Plays when you plug in." />
            <Toggle checked={get<boolean>("battery.chargeSound", false)} onChange={(v) => void set("battery.chargeSound", v)} label="Charging sound"  description="A soft chime when charging starts." />
          </div>
        </div>
      )}
      <ConfirmDialog
        open={mode != null}
        onClose={() => setMode(null)}
        title={`Switch to ${MODES.find((m) => m.id === mode)?.label}?`}
        confirmLabel="Switch"
        danger={false}
        onConfirm={async () => {
          if (mode) await run(() => api.setPowerMode(mode), `Power mode: ${MODES.find((m) => m.id === mode)?.label}.`);
        }}
      >
        {MODES.find((m) => m.id === mode)?.blurb} You can switch back here at any time.
      </ConfirmDialog>
    </Card>
  );
}
