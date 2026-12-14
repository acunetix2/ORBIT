// Driver updates from Windows Update, searched automatically and installed inside ORBIT (with the
// Windows administrator prompt). Recommended updates come first; old generic packages and firmware
// are labelled so they aren't installed without a reason.
import { CheckCircle2, Download, RefreshCw, RotateCcw, ShieldAlert } from "lucide-react";
import { useEffect, useState } from "react";
import { api } from "@/shared/api";
import { formatBytes, relativeTime } from "@/shared/format";
import { useAsync } from "@/shared/hooks";
import { toOrbitError } from "@/shared/ipc";
import { ConfirmDialog, useToast } from "@/shared/overlays";
import type { DriverUpdate } from "@/shared/types";
import { Badge, Button, Callout, EmptyState, ErrorState, Loader, cx } from "@/shared/ui";

const ADVICE = {
  recommended: { label: "Recommended", tone: "accent" as const },
  optional: { label: "Only if needed", tone: "neutral" as const },
  caution: { label: "Firmware: caution", tone: "high" as const },
};

export function DriverUpdates({ onCount }: { onCount?: (n: number) => void }) {
  const st = useAsync(() => api.driverUpdates(), [], 4000);
  const toast = useToast();
  const [confirm, setConfirm] = useState<DriverUpdate | null>(null);
  const [installing, setInstalling] = useState<string | null>(null);
  const [restart, setRestart] = useState(false);
  const s = st.data;

  // Checks run by themselves: on first open if Windows Update hasn't been searched yet.
  useEffect(() => {
    if (s && s.state === "idle") void api.checkDriverUpdates(true).then(() => st.reload());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [s?.state]);
  useEffect(() => onCount?.(s?.updates.filter((u) => u.advice === "recommended").length ?? 0), [s, onCount]);

  const install = async (u: DriverUpdate) => {
    setInstalling(u.id);
    try {
      const r = await api.installDriverUpdate(u.id);
      toast(r.ok ? "success" : "error", r.message);
      if (r.restartRequired) setRestart(true);
    } catch (e) {
      toast("error", toOrbitError(e).message);
    } finally {
      setInstalling(null);
      void st.reload();
    }
  };

  if (st.error && !s) return <ErrorState error={st.error} onRetry={st.reload} />;
  const searching = !s || s.state === "searching" || s.state === "idle";

  return (
    <div className="space-y-3 p-4">
      <div className="flex items-center gap-3 text-[13px]">
        {searching ? (
          <>
            <Loader size={18} /> <span className="text-fg-muted">Searching Windows Update for driver updates. This takes about a minute and downloads nothing.</span>
          </>
        ) : (
          <span className="text-fg-muted">
            {s.state === "error" ? "The last search failed." : `${s.updates.length} driver update${s.updates.length === 1 ? "" : "s"} offered`} · checked {relativeTime(s.checkedAt)} · re-checked automatically every 12 hours
          </span>
        )}
        <Button size="sm" variant="ghost" icon={RefreshCw} className="ml-auto" disabled={searching} onClick={() => void api.checkDriverUpdates(true).then(() => st.reload())}>
          Re-check
        </Button>
      </div>
      {restart && (
        <Callout tone="medium" icon={RotateCcw} title="Restart needed.">
          Windows finishes installing the driver when the PC restarts.
        </Callout>
      )}
      {s?.state === "error" && <Callout tone="critical" title="Windows Update didn't answer.">{s.error}</Callout>}
      {s && s.state === "done" && s.updates.length === 0 && <EmptyState icon={CheckCircle2} title="Drivers are up to date" body="Windows Update has no driver updates for this PC." />}
      <ul className="space-y-2">
        {s?.updates.map((u) => {
          const a = ADVICE[u.advice];
          return (
            <li key={u.id} className={cx("flex flex-wrap items-center gap-3 rounded-xl border p-3.5", u.advice === "recommended" ? "border-accent/35 bg-accent-soft/20" : "border-line")}>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-[13px] font-semibold">{u.title}</span>
                  <Badge tone={a.tone}>{a.label}</Badge>
                  {u.mayNeedRestart && <Badge>May need restart</Badge>}
                </div>
                <div className="mt-0.5 text-xs text-fg-muted">
                  {[u.driverClass, u.manufacturer || u.provider, u.driverDate && `released ${u.driverDate}`, u.sizeBytes ? formatBytes(u.sizeBytes) : null].filter(Boolean).join(" · ")}
                </div>
                <div className="mt-1 text-xs text-fg-subtle">{u.reason}</div>
              </div>
              <Button size="sm" variant={u.advice === "recommended" ? "primary" : "secondary"} icon={u.advice === "caution" ? ShieldAlert : Download} busy={installing === u.id} disabled={!!installing} onClick={() => setConfirm(u)}>
                {installing === u.id ? "Installing…" : "Install"}
              </Button>
            </li>
          );
        })}
      </ul>
      <ConfirmDialog
        open={!!confirm}
        onClose={() => setConfirm(null)}
        title={`Install ${confirm?.title}?`}
        confirmLabel="Install"
        danger={confirm?.advice === "caution"}
        typeToConfirm={confirm?.advice === "caution" ? "FIRMWARE" : undefined}
        onConfirm={() => {
          const u = confirm!;
          setConfirm(null);
          void install(u);
        }}
      >
        <p>ORBIT asks Windows Update to download and install this driver. Windows will show its administrator prompt. Keep the PC plugged in until it finishes.</p>
        {confirm?.advice === "caution" && <p className="mt-2 text-critical">Firmware changes the device's own software and can't be rolled back. Don't turn the PC off while it installs. Type FIRMWARE to continue.</p>}
        {confirm?.advice === "optional" && <p className="mt-2">This is an older or generic package. If the device already works, you don't need it.</p>}
      </ConfirmDialog>
    </div>
  );
}
