// "Not working?" row under each hardware test: the Windows pages that usually fix it, and for audio
// and camera a restart of the device or service (UAC prompt, confirmed, logged). Nothing runs by itself.
import { CircuitBoard, MonitorCog, RefreshCw, Settings2, ShieldCheck, Wrench } from "lucide-react";
import { useState } from "react";
import { useNav } from "@/app-shell/router";
import { api } from "@/shared/api";
import { ConfirmDialog, useToast } from "@/shared/overlays";
import type { FixId, SystemTool } from "@/shared/types";
import { Button } from "@/shared/ui";

export type TestId = "keyboard" | "camera" | "microphone" | "speakers" | "response" | "display";

type Item = { label: string; tool?: SystemTool; fix?: FixId; drivers?: true; icon: typeof Wrench; title: string };

const RESTART_AUDIO: Item = { label: "Restart audio", fix: "restart_audio", icon: RefreshCw, title: "Restart the Windows Audio service" };
const DRIVERS: Item = { label: "Drivers", drivers: true, icon: CircuitBoard, title: "Check drivers in ORBIT" };
const DEVMGR: Item = { label: "Device Manager", tool: "device-manager", icon: MonitorCog, title: "Reinstall or roll back a driver" };

const FIXES: Record<TestId, Item[]> = {
  keyboard: [{ label: "Keyboard settings", tool: "keyboard-settings", icon: Settings2, title: "Typing and layout settings" }, DRIVERS, DEVMGR],
  camera: [
    { label: "Camera access", tool: "camera-privacy", icon: ShieldCheck, title: "Let apps (and ORBIT) use the camera" },
    { label: "Restart camera", fix: "restart_camera", icon: RefreshCw, title: "Turn the camera device off and on again" },
    { label: "Camera settings", tool: "camera-settings", icon: Settings2, title: "Windows camera settings" },
    DRIVERS,
    DEVMGR,
  ],
  microphone: [
    { label: "Microphone access", tool: "mic-privacy", icon: ShieldCheck, title: "Let apps (and ORBIT) use the microphone" },
    { label: "Sound settings", tool: "sound-settings", icon: Settings2, title: "Pick the input device and its level" },
    RESTART_AUDIO,
    DRIVERS,
  ],
  speakers: [
    { label: "Sound settings", tool: "sound-settings", icon: Settings2, title: "Pick the output device" },
    { label: "Volume mixer", tool: "volume-mixer", icon: Settings2, title: "Per-app volume and output" },
    RESTART_AUDIO,
    DRIVERS,
  ],
  response: [{ label: "Sound settings", tool: "sound-settings", icon: Settings2, title: "Turn off enhancements, pick the device" }, RESTART_AUDIO, DRIVERS],
  display: [
    { label: "Display settings", tool: "display-settings", icon: Settings2, title: "Resolution, scale, refresh rate" },
    { label: "Graphics", tool: "graphics-settings", icon: Settings2, title: "Advanced graphics settings" },
    { label: "Night light", tool: "night-light", icon: Settings2, title: "Colour tint can look like a fault" },
    DRIVERS,
    DEVMGR,
  ],
};

const CONFIRM: Partial<Record<FixId, string>> = {
  restart_audio: "Sound stops for a few seconds on all apps. Windows asks for administrator approval.",
  restart_camera: "Apps using the camera lose it until reopened. Windows asks for administrator approval.",
};

export function FixBar({ test }: { test: TestId }) {
  const toast = useToast();
  const { go } = useNav();
  const [ask, setAsk] = useState<Item | null>(null);
  const [busy, setBusy] = useState<FixId | null>(null);

  const open = (i: Item) => {
    if (i.drivers) return go("drivers");
    if (i.fix) return setAsk(i);
    if (i.tool) void api.openSystemTool(i.tool).catch((e: Error) => toast("error", e.message));
  };
  const run = async (fix: FixId) => {
    setBusy(fix);
    try {
      const r = await api.runFix(fix);
      toast(r.ok ? "success" : "error", r.message);
    } catch (e) {
      toast("error", e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="mt-4 flex flex-wrap items-center gap-2 rounded-xl border border-line bg-panel px-4 py-3">
      <span className="mr-1 flex items-center gap-2 text-sm font-medium text-fg">
        <Wrench className="size-4 text-accent" />
        Not working?
      </span>
      {FIXES[test].map((i) => (
        <Button key={i.label} size="sm" variant="ghost" icon={i.icon} title={i.title} busy={!!i.fix && busy === i.fix} onClick={() => open(i)}>
          {i.label}
        </Button>
      ))}
      <ConfirmDialog
        open={!!ask}
        onClose={() => setAsk(null)}
        onConfirm={() => {
          const f = ask?.fix;
          setAsk(null);
          if (f) void run(f);
        }}
        title={`${ask?.label ?? ""}?`}
        confirmLabel={ask?.label ?? "Run"}
        danger={false}
      >
        {ask?.fix ? CONFIRM[ask.fix] : null}
      </ConfirmDialog>
    </div>
  );
}
