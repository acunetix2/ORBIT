import { Lock, ShieldCheck } from "lucide-react";
import { useState } from "react";
import { Button } from "@/shared/ui";
import { OrbitMark, Wordmark } from "./Logo";
import { ROUTES } from "./router";
import { useSettings } from "./settings";

const BLURBS: Record<string, string> = {
  programs: "Every running app with its real icon, CPU and memory.",
  wifi: "Signal, channels, nearby networks, saved passwords and QR sharing.",
  battery: "Health, wear, live charging watts and volts, and power saving options.",
  about: "Processor, cores, graphics, memory modules, drives and firmware.",
  devices: "Keyboards, mice, displays, audio, Bluetooth and printers, detected automatically.",
  tests: "Test the keyboard, camera, microphone, speakers and screen.",
  drivers: "Driver health, and driver updates from Windows Update installed in-app.",
  network: "See which processes talk to the network, and where.",
  usb: "Track USB devices, keep a trust list, get alerts for unknown ones.",
  vuln: "Inventory installed software; sourced vulnerability matching is coming.",
  devmon: "Find what owns a port, launch and stop your project commands.",
  logs: "Import logs or read Windows events; find recurring errors.",
  diagnostics: "Guided DNS, gateway, latency, loss and route tests.",
};

/** First-run explanation of the modules and ORBIT's privacy stance. */
export function Onboarding() {
  const { settings, get, set } = useSettings();
  const [busy, setBusy] = useState(false);
  if (!settings || get("general.onboarded", true)) return null;
  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/70 p-6">
      <div role="dialog" aria-modal="true" aria-label="Welcome to ORBIT" className="w-full max-w-3xl rounded-2xl border border-line-strong bg-panel shadow-2xl">
        <div className="flex items-center gap-4 border-b border-line px-7 py-6">
          <div>
            <div className="flex items-center gap-1">
              <OrbitMark size={46} />
              <Wordmark className="text-[25px]" />
            </div>
            <p className="mt-1 text-[13px] text-fg-muted">One control center for understanding and troubleshooting this computer.</p>
          </div>
        </div>
        <div className="grid gap-x-6 gap-y-3 px-7 py-5 sm:grid-cols-2">
          {ROUTES.filter((r) => ["monitor", "hardware", "tools"].includes(r.group)).map((r) => (
            <div key={r.id} className="flex gap-3">
              <r.icon className="mt-0.5 size-[18px] shrink-0 text-accent" aria-hidden />
              <div>
                <div className="text-[13px] font-medium">{r.label}</div>
                <div className="text-xs text-fg-muted">{BLURBS[r.id]}</div>
              </div>
            </div>
          ))}
        </div>
        <div className="mx-7 grid gap-3 rounded-xl border border-line bg-bg-sunken p-4 text-xs text-fg-muted sm:grid-cols-2">
          <div className="flex gap-2.5">
            <Lock className="mt-0.5 size-4 shrink-0 text-accent" aria-hidden />
            <span>
              <strong className="text-fg">Local by default.</strong> History stays in a database on this PC. Nothing is uploaded, and there is no account.
            </span>
          </div>
          <div className="flex gap-2.5">
            <ShieldCheck className="mt-0.5 size-4 shrink-0 text-accent" aria-hidden />
            <span>
              <strong className="text-fg">Least privilege.</strong> ORBIT runs without administrator rights and tells you when a detail needs them. It never changes your system without asking.
            </span>
          </div>
        </div>
        <div className="flex justify-end gap-2 px-7 py-5">
          <Button
            variant="primary"
            busy={busy}
            onClick={async () => {
              setBusy(true);
              try {
                await set("general.onboarded", true);
              } finally {
                setBusy(false);
              }
            }}
          >
            Get started
          </Button>
        </div>
      </div>
    </div>
  );
}
