import { Eye, EyeOff, Lock, LockOpen } from "lucide-react";
import { useEffect, useState } from "react";
import { api } from "@/shared/api";
import { toOrbitError } from "@/shared/ipc";
import { Dialog } from "@/shared/overlays";
import type { WifiNetwork } from "@/shared/types";
import { Button, Callout, TextInput } from "@/shared/ui";

const isOpen = (n: WifiNetwork) => /open/i.test(n.authentication ?? "") && /none/i.test(n.encryption ?? "none");
const isEnterprise = (n: WifiNetwork) => /enterprise|802\.1x/i.test(n.authentication ?? "");

/** Join a network that isn't saved: type its password (or confirm an open network). */
export function JoinDialog({ network, onClose, onJoined }: { network: WifiNetwork | null; onClose: () => void; onJoined: (ssid: string, connected: boolean) => void }) {
  const [pw, setPw] = useState("");
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    setPw("");
    setShow(false);
    setError(null);
  }, [network]);
  if (!network) return null;
  const open = isOpen(network);
  const enterprise = isEnterprise(network);
  const valid = open || /^(.{8,63}|[0-9a-fA-F]{64})$/.test(pw);

  const join = async () => {
    setBusy(true);
    setError(null);
    try {
      const r = await api.wifiJoin(network.ssid, open ? null : pw);
      setPw("");
      onJoined(r.ssid, r.connected);
      onClose();
    } catch (e) {
      setError(toOrbitError(e).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open
      onClose={onClose}
      title={`Join ${network.ssid}`}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          {enterprise ? (
            <Button variant="primary" onClick={() => void api.openSystemTool("wifi-settings").catch(() => {})}>
              Open Wi-Fi settings
            </Button>
          ) : (
            <Button variant="primary" busy={busy} disabled={!valid} onClick={() => void join()}>
              Connect
            </Button>
          )}
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <div className="flex items-center gap-2 text-xs text-fg-muted">
          {open ? <LockOpen className="size-4 text-critical" /> : <Lock className="size-4 text-accent" />}
          {network.authentication ?? "Unknown security"}
        </div>
        {enterprise ? (
          <Callout tone="info">This network uses a work or school sign-in. Connect from Windows' Wi-Fi settings.</Callout>
        ) : open ? (
          <Callout tone="medium">Open network: people nearby can see traffic that isn't encrypted. If it's a paid hotspot, ORBIT opens its sign-in page after connecting.</Callout>
        ) : (
          <label className="flex flex-col gap-1 text-xs text-fg-muted">
            Password
            <span className="relative">
              <TextInput
                autoFocus
                type={show ? "text" : "password"}
                value={pw}
                maxLength={64}
                onChange={(e) => setPw(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && valid && void join()}
                className="w-full pr-9"
                spellCheck={false}
                autoComplete="off"
              />
              <button type="button" onClick={() => setShow((s) => !s)} className="absolute top-1/2 right-2 -translate-y-1/2 text-fg-subtle hover:text-fg" aria-label={show ? "Hide password" : "Show password"}>
                {show ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
              </button>
            </span>
            <span className="text-[11px] text-fg-subtle">Saved by Windows like any Wi-Fi network. ORBIT doesn't keep a copy.</span>
          </label>
        )}
        {error && <Callout tone="high">{error}</Callout>}
      </div>
    </Dialog>
  );
}
