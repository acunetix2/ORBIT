import { ShieldAlert, ShieldCheck } from "lucide-react";
import { useState } from "react";
import { api } from "./api";
import { toOrbitError } from "./ipc";
import { ConfirmDialog, useToast } from "./overlays";
import { Button } from "./ui";

/** What administrator rights add in ORBIT, shown wherever the user is offered elevation. */
export const ADMIN_UNLOCKS = [
  "The Windows Security log (sign-ins and audit events) in Log Analyzer",
  "Program paths and icons for services and other users' processes",
  "Ending programs that belong to services or other users",
  "Disabling and re-enabling USB devices",
  "Network quick fixes without a prompt for each one",
];

/**
 * "Restart as administrator": ORBIT restarts and Windows shows its own UAC prompt.
 * If the prompt is cancelled, ORBIT keeps running with standard rights.
 */
export function AdminButton({ elevated, size = "md", variant = "outline", label }: { elevated?: boolean; size?: "sm" | "md"; variant?: "outline" | "primary" | "secondary"; label?: string }) {
  const toast = useToast();
  const [open, setOpen] = useState(false);
  if (elevated) return null;
  return (
    <>
      <Button size={size} variant={variant} icon={ShieldAlert} onClick={() => setOpen(true)}>
        {label ?? "Restart as administrator"}
      </Button>
      <ConfirmDialog
        open={open}
        onClose={() => setOpen(false)}
        danger={false}
        title="Restart ORBIT as administrator?"
        confirmLabel="Restart as administrator"
        onConfirm={async () => {
          try {
            await api.relaunch(true);
          } catch (e) {
            const err = toOrbitError(e);
            toast(err.kind === "cancelled" ? "info" : "error", err.kind === "cancelled" ? "Still running with standard rights." : err.message);
          }
        }}
      >
        <p>ORBIT will close and start again. Windows will ask you to approve administrator rights. If you decline, nothing changes.</p>
        <p className="mt-3 text-xs font-semibold text-fg-muted uppercase">This adds</p>
        <ul className="mt-1.5 list-disc space-y-1 pl-5 text-fg-muted">
          {ADMIN_UNLOCKS.map((u) => <li key={u}>{u}</li>)}
        </ul>
        <p className="mt-3 text-fg-muted">ORBIT still asks before every change. You can return to standard rights from the Permission Center at any time.</p>
      </ConfirmDialog>
    </>
  );
}

/** Return to standard rights (installed ORBIT only). */
export function StandardRightsButton({ packaged }: { packaged: boolean }) {
  const toast = useToast();
  if (!packaged) return <span className="text-xs text-fg-subtle">Close ORBIT and start it normally to drop administrator rights.</span>;
  return (
    <Button
      variant="secondary"
      icon={ShieldCheck}
      onClick={() => api.relaunch(false).catch((e) => toast("error", toOrbitError(e).message))}
    >
      Restart with standard rights
    </Button>
  );
}
