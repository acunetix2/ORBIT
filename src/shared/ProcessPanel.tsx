import { FolderOpen, ShieldOff, XOctagon } from "lucide-react";
import { useState } from "react";
import { api } from "./api";
import { formatBytes, formatDateTime, pct } from "./format";
import { useAsync } from "./hooks";
import { toOrbitError } from "./ipc";
import { ConfirmDialog, DetailPanel, useToast } from "./overlays";
import { Badge, Button, Callout, ErrorState, KeyValue, LoadingBlock } from "./ui";

/**
 * Details for one process, with the two user-initiated actions ORBIT allows: reveal the
 * executable in Explorer, and terminate after explicit confirmation. Nothing here acts
 * automatically.
 */
export function ProcessPanel({ pid, module, onClose, extra }: { pid: number | null; module: "network" | "devmon" | "programs"; onClose: () => void; extra?: React.ReactNode }) {
  const info = useAsync(() => (pid == null ? Promise.resolve(undefined) : api.processInfo(pid)), [pid], 5000);
  const toast = useToast();
  const [confirm, setConfirm] = useState(false);
  const p = info.data;

  return (
    <DetailPanel open={pid != null} onClose={onClose} title={p?.name ?? `PID ${pid}`} subtitle={`Process ${pid}`}>
      {info.error && !p ? (
        <ErrorState error={info.error} onRetry={info.reload} compact />
      ) : !p ? (
        <LoadingBlock rows={5} />
      ) : (
        <>
          <KeyValue
            items={[
              ["PID", p.pid],
              ["Parent PID", p.parentPid ?? "Unknown"],
              ["Started", p.startTime ? formatDateTime(p.startTime) : "Unknown"],
              ["Memory", formatBytes(p.memoryBytes)],
              ["CPU", p.cpuPercent == null ? "Measuring…" : pct(p.cpuPercent, 1)],
              [
                "Executable",
                p.exePath ? (
                  <span className="selectable font-mono text-xs break-all">{p.exePath}</span>
                ) : (
                  <span className="text-fg-subtle">{p.pathRestricted ? "Hidden by Windows (needs administrator)" : "Not available"}</span>
                ),
              ],
            ]}
          />
          {p.protected && (
            <Callout tone="medium" icon={ShieldOff} title="Protected process">
              This is a Windows system process. ORBIT will not offer to end it because doing so can crash or destabilise Windows.
            </Callout>
          )}
          {extra}
          <div className="flex flex-wrap gap-2">
            <Button
              icon={FolderOpen}
              disabled={!p.exePath}
              onClick={() => p.exePath && api.revealPath(p.exePath).catch((e) => toast("error", toOrbitError(e).message))}
            >
              Show in Explorer
            </Button>
            {!p.protected && (
              <Button variant="danger" icon={XOctagon} onClick={() => setConfirm(true)}>
                End process…
              </Button>
            )}
          </div>
          <p className="text-xs text-fg-subtle">
            <Badge tone="neutral">Observed</Badge> Values come from Windows' process table and are refreshed every 5 seconds.
          </p>
          <ConfirmDialog
            open={confirm}
            onClose={() => setConfirm(false)}
            danger
            title={`End ${p.name}?`}
            confirmLabel="End process"
            onConfirm={async () => {
              try {
                await api.terminateProcess(p.pid, p.name, module);
                toast("success", `${p.name} (PID ${p.pid}) was ended.`);
                onClose();
              } catch (e) {
                toast("error", toOrbitError(e).message);
              }
            }}
          >
            <p>
              Ending <b>{p.name}</b> (PID {p.pid}) closes it immediately. Unsaved work in that program will be lost, and any connections or ports it holds will close.
            </p>
            <p className="mt-2 text-fg-muted">ORBIT checks the PID still belongs to {p.name} before ending it. The action is recorded in Activity History.</p>
          </ConfirmDialog>
        </>
      )}
    </DetailPanel>
  );
}

const SYSTEM_PROCS = new Set(["system", "system idle process", "idle", "registry", "smss.exe", "csrss.exe", "wininit.exe", "services.exe", "lsass.exe", "winlogon.exe", "memory compression", "secure system"]);

/** True when ORBIT won't even offer "End process" (the main process re-checks anyway). */
export const isSystemProcess = (pid: number | null, name: string | null) => pid == null || pid <= 4 || SYSTEM_PROCS.has((name ?? "").toLowerCase());

/**
 * "End process" with the same confirmation as the details panel, for use from table rows.
 * Returns a function to request it and the dialog element to render.
 */
export function useEndProcess(module: "network" | "devmon" | "programs", onDone?: () => void) {
  const toast = useToast();
  const [target, setTarget] = useState<{ pid: number; name: string } | null>(null);
  const dialog = (
    <ConfirmDialog
      open={!!target}
      onClose={() => setTarget(null)}
      danger
      title={`End ${target?.name}?`}
      confirmLabel="End process"
      onConfirm={async () => {
        if (!target) return;
        try {
          await api.terminateProcess(target.pid, target.name, module);
          toast("success", `${target.name} (PID ${target.pid}) was ended.`);
          onDone?.();
        } catch (e) {
          toast("error", toOrbitError(e).message);
        }
      }}
    >
      <p>
        Ending <b>{target?.name}</b> (PID {target?.pid}) closes it immediately. Unsaved work in that program will be lost, and its connections and ports will close.
      </p>
      <p className="mt-2 text-fg-muted">ORBIT checks the PID still belongs to {target?.name} before ending it. The action is recorded in Activity History.</p>
    </ConfirmDialog>
  );
  return { request: (pid: number, name: string) => setTarget({ pid, name }), dialog };
}

/** Compact icon buttons for a table row. Clicks don't select the row. */
export function RowActions({ actions }: { actions: { icon: React.ComponentType<{ className?: string }>; label: string; onClick: () => void; danger?: boolean; disabled?: boolean }[] }) {
  return (
    <span className="flex items-center justify-end gap-0.5" onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
      {actions.map((a) => (
        <button
          key={a.label}
          title={a.label}
          aria-label={a.label}
          disabled={a.disabled}
          onClick={a.onClick}
          className={`grid size-7 place-items-center rounded-md text-fg-muted disabled:cursor-not-allowed disabled:opacity-30 ${a.danger ? "hover:bg-critical-soft hover:text-critical" : "hover:bg-panel-2 hover:text-fg"}`}
        >
          <a.icon className="size-4" />
        </button>
      ))}
    </span>
  );
}
