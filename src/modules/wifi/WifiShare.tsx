// Show a saved network's password (after confirming) with a QR code phones can scan to join, and
// scan a Wi-Fi QR code with the camera to join a network. Passwords are held only in this dialog's
// memory, hidden again after 30 seconds, and never logged, stored or exported.
import jsQR from "jsqr";
import { Check, Copy, Eye, EyeOff, QrCode, ScanLine } from "lucide-react";
import QRCode from "qrcode";
import { useEffect, useRef, useState } from "react";
import { api } from "@/shared/api";
import { toOrbitError } from "@/shared/ipc";
import { Dialog, useToast } from "@/shared/overlays";
import type { WifiKey } from "@/shared/types";
import { Badge, Button, Callout, Loader } from "@/shared/ui";

export function WifiKeyDialog({ profile, onClose }: { profile: string | null; onClose: () => void }) {
  const [stage, setStage] = useState<"confirm" | "loading" | "shown">("confirm");
  const [key, setKey] = useState<WifiKey | null>(null);
  const [qr, setQr] = useState<string | null>(null);
  const [reveal, setReveal] = useState(false);
  const [left, setLeft] = useState(30);
  const [copied, setCopied] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    if (!profile) {
      setStage("confirm");
      setKey(null);
      setQr(null);
      setReveal(false);
      setErr(null);
    }
  }, [profile]);

  useEffect(() => {
    if (stage !== "shown") return;
    setLeft(30);
    const t = window.setInterval(() => setLeft((n) => (n <= 1 ? (window.clearInterval(t), onClose(), 0) : n - 1)), 1000);
    return () => window.clearInterval(t);
  }, [stage, onClose]);

  const load = async () => {
    setStage("loading");
    try {
      const k = await api.wifiKey(profile!);
      setKey(k);
      if (k.qr) setQr(await QRCode.toDataURL(k.qr, { margin: 1, width: 240, color: { dark: "#04130a", light: "#ffffff" }, errorCorrectionLevel: "M" }));
      setStage("shown");
    } catch (e) {
      setErr(toOrbitError(e).message);
      setStage("confirm");
    }
  };

  return (
    <Dialog
      open={!!profile}
      onClose={onClose}
      title={stage === "shown" ? `${key?.ssid}` : `Show the password for ${profile}?`}
      width={460}
      footer={
        stage === "shown" ? (
          <Button onClick={onClose}>Done ({left}s)</Button>
        ) : (
          <>
            <Button variant="ghost" onClick={onClose}>Cancel</Button>
            <Button variant="primary" icon={Eye} busy={stage === "loading"} onClick={() => void load()}>
              Show password
            </Button>
          </>
        )
      }
    >
      {stage !== "shown" ? (
        <div className="space-y-3 text-[13px] text-fg-muted">
          <p>Make sure nobody is looking at your screen. The password stays on screen for 30 seconds, and ORBIT records only that it was viewed, never the password.</p>
          {err && <Callout tone="critical">{err}</Callout>}
        </div>
      ) : key?.open ? (
        <Callout tone="medium" title="Open network.">This network has no password. Anyone nearby can join it and see unencrypted traffic.</Callout>
      ) : (
        <div className="flex flex-col items-center gap-4">
          {qr ? (
            <div className="rounded-xl bg-white p-2 shadow-[0_0_30px_-8px_var(--orbit-accent)]">
              <img src={qr} alt={`QR code to join ${key?.ssid}`} width={220} height={220} />
            </div>
          ) : (
            <Badge>QR sharing isn't available for enterprise (802.1X) networks</Badge>
          )}
          <p className="text-center text-xs text-fg-muted">Point a phone camera at the code to join {key?.ssid}.</p>
          <div className="flex w-full items-center gap-2 rounded-lg border border-line bg-bg-sunken px-3 py-2">
            <span className="selectable min-w-0 flex-1 truncate font-mono text-[15px]">{key?.password ? (reveal ? key.password : "•".repeat(Math.min(16, key.password.length))) : "Not returned by Windows"}</span>
            {key?.password && (
              <>
                <button className="rounded p-1 text-fg-muted hover:text-fg" onClick={() => setReveal((r) => !r)} aria-label={reveal ? "Hide password" : "Reveal password"}>
                  {reveal ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
                </button>
                <button
                  className="rounded p-1 text-fg-muted hover:text-fg"
                  aria-label="Copy password"
                  onClick={async () => {
                    await navigator.clipboard.writeText(key.password!);
                    setCopied(true);
                    window.setTimeout(() => setCopied(false), 1500);
                  }}
                >
                  {copied ? <Check className="size-4 text-accent" /> : <Copy className="size-4" />}
                </button>
              </>
            )}
          </div>
          <div className="text-[11px] text-fg-subtle">{key?.authentication}</div>
        </div>
      )}
    </Dialog>
  );
}

/** Scan a "WIFI:" QR code with the camera, confirm, then save and join the network. */
export function WifiScanDialog({ open, onClose, onJoined }: { open: boolean; onClose: () => void; onJoined: () => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const [found, setFound] = useState<{ text: string; ssid: string; type: string; hidden: boolean } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const toast = useToast();

  useEffect(() => {
    if (!open) {
      setFound(null);
      setErr(null);
      return;
    }
    let stream: MediaStream | null = null;
    let raf = 0;
    let stopped = false;
    const canvas = document.createElement("canvas");
    (async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment", width: { ideal: 1280 } }, audio: false });
        if (stopped) return stream.getTracks().forEach((t) => t.stop());
        const v = video.current!;
        v.srcObject = stream;
        await v.play().catch(() => {});
        let last = 0;
        const tick = async (t: number) => {
          if (stopped) return;
          if (t - last > 200 && v.videoWidth) {
            last = t;
            canvas.width = v.videoWidth;
            canvas.height = v.videoHeight;
            const c = canvas.getContext("2d", { willReadFrequently: true })!;
            c.drawImage(v, 0, 0);
            const img = c.getImageData(0, 0, canvas.width, canvas.height);
            const code = jsQR(img.data, img.width, img.height, { inversionAttempts: "attemptBoth" });
            if (code?.data && /^WIFI:/i.test(code.data)) {
              const parsed = await api.wifiQrParse(code.data).catch(() => null);
              if (parsed) {
                stream?.getTracks().forEach((tr) => tr.stop());
                setFound({ text: code.data, ...parsed });
                return;
              }
            }
          }
          raf = requestAnimationFrame((x) => void tick(x));
        };
        raf = requestAnimationFrame((x) => void tick(x));
      } catch (e) {
        const n = (e as DOMException).name;
        setErr(n === "NotAllowedError" ? "Windows blocked camera access. Allow desktop apps to use the camera in Windows' privacy settings." : n === "NotFoundError" ? "No camera found on this PC." : (e as Error).message);
      }
    })();
    return () => {
      stopped = true;
      cancelAnimationFrame(raf);
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, [open]);

  const join = async () => {
    if (!found) return;
    setBusy(true);
    try {
      const r = await api.wifiAddFromQr(found.text);
      toast(r.connected ? "success" : "info", r.message);
      onJoined();
      onClose();
    } catch (e) {
      setErr(toOrbitError(e).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={found ? `Join ${found.ssid}?` : "Scan a Wi-Fi QR code"}
      width={520}
      footer={
        found ? (
          <>
            <Button variant="ghost" onClick={() => setFound(null)}>Scan again</Button>
            <Button variant="primary" busy={busy} onClick={() => void join()}>Save and connect</Button>
          </>
        ) : (
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
        )
      }
    >
      {err && <div className="mb-3"><Callout tone="critical">{err}</Callout></div>}
      {found ? (
        <div className="space-y-3 text-[13px]">
          <div className="flex items-center gap-3 rounded-lg border border-accent/40 bg-accent-soft/30 p-3">
            <QrCode className="size-8 text-accent" aria-hidden />
            <div>
              <div className="font-semibold">{found.ssid}</div>
              <div className="text-xs text-fg-muted">{found.type === "nopass" ? "Open network (no password)" : found.type === "SAE" ? "WPA3" : found.type === "WEP" ? "WEP (insecure)" : "WPA2/WPA3"}{found.hidden ? " · hidden" : ""}</div>
            </div>
          </div>
          <p className="text-fg-muted">ORBIT saves this network for your Windows account only and asks Windows to connect. You can remove it later from Saved networks.</p>
        </div>
      ) : (
        <div className="relative aspect-video overflow-hidden rounded-lg bg-black">
          <video ref={video} muted playsInline className="size-full object-cover" />
          <div className="pointer-events-none absolute inset-0 grid place-items-center">
            <div className="relative size-48 rounded-xl border-2 border-accent/80 shadow-[0_0_0_9999px_rgba(0,0,0,0.45)]">
              <ScanLine className="absolute inset-x-0 top-1/2 mx-auto size-48 -translate-y-1/2 text-accent/60" style={{ animation: "orbit-glow 1.4s ease-in-out infinite" }} />
            </div>
          </div>
          {!err && (
            <div className="absolute bottom-2 left-1/2 flex -translate-x-1/2 items-center gap-2 rounded-full bg-black/60 px-3 py-1 text-xs text-white">
              <Loader size={12} /> Hold the code inside the frame
            </div>
          )}
        </div>
      )}
    </Dialog>
  );
}
