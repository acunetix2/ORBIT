import QRCode from "qrcode";
import { Eye, RefreshCcw, Smartphone, Wifi } from "lucide-react";
import { useEffect, useState } from "react";
import { api } from "@/shared/api";
import { relativeTime } from "@/shared/format";
import { useAsync } from "@/shared/hooks";
import { toOrbitError } from "@/shared/ipc";
import { ConfirmDialog, useToast } from "@/shared/overlays";
import { Page } from "@/shared/Page";
import { Badge, Button, Card, CardHeader, EmptyState, ErrorState, LoadingBlock, PageHeader, Toggle } from "@/shared/ui";

export default function CompanionPage() {
  const st = useAsync(() => api.companionStatus(), [], 10_000);
  const [busy, setBusy] = useState(false);
  const [qr, setQr] = useState<string | null>(null);
  const [reset, setReset] = useState(false);
  const toast = useToast();
  const s = st.data;

  useEffect(() => {
    if (!s?.pairUrl) return setQr(null);
    void QRCode.toDataURL(s.pairUrl, { margin: 1, width: 260, color: { dark: "#04130a", light: "#ffffff" }, errorCorrectionLevel: "M" }).then(setQr);
  }, [s?.pairUrl]);

  const toggle = async (on: boolean) => {
    setBusy(true);
    try {
      await api.companionSet(on);
      await st.reload();
    } catch (e) {
      toast("error", toOrbitError(e).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Page>
      <PageHeader icon={Smartphone} title="Phone" description="See this PC from your phone on the same Wi-Fi." />
      {st.error && !s ? (
        <ErrorState error={st.error} onRetry={st.reload} />
      ) : !s ? (
        <LoadingBlock rows={4} />
      ) : (
        <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_340px]">
          <Card className="p-5">
            <Toggle label="Phone companion" description={s.running ? (s.url ?? "") : "Off"} checked={s.running} disabled={busy} onChange={(v) => void toggle(v)} />
            {s.running ? (
              <div className="mt-5 flex flex-col items-center gap-4 sm:flex-row sm:items-start">
                <div className="rounded-2xl bg-white p-3 shadow-lg">{qr ? <img src={qr} alt="Pairing QR code" className="size-[220px]" /> : <div className="size-[220px]" />}</div>
                <div className="min-w-0 flex-1 space-y-3 text-[13px] text-fg-muted">
                  <div className="font-display text-base font-semibold text-fg">Scan with your phone camera</div>
                  <ol className="list-decimal space-y-1 pl-5">
                    <li>Phone on the same Wi-Fi as this PC</li>
                    <li>Scan the code</li>
                    <li>If Windows asks, allow ORBIT on private networks</li>
                  </ol>
                  <div className="flex flex-wrap gap-2 pt-1">
                    <Badge icon={Eye}>View only</Badge>
                    <Badge icon={Wifi}>Local network</Badge>
                  </div>
                  <Button variant="ghost" icon={RefreshCcw} onClick={() => setReset(true)}>
                    New code
                  </Button>
                </div>
              </div>
            ) : (
              <div className="mt-6 grid place-items-center rounded-xl border border-dashed border-line py-12 text-center">
                <Smartphone className="size-8 text-fg-subtle" />
                <div className="mt-2 text-[13px] text-fg-muted">CPU, memory, battery, drives and busiest apps, live on your phone.</div>
                <Button className="mt-4" variant="primary" busy={busy} onClick={() => void toggle(true)}>
                  Turn on
                </Button>
              </div>
            )}
          </Card>

          <Card>
            <CardHeader icon={Smartphone} title="Devices" />
            {!s.devices.length ? (
              <EmptyState icon={Smartphone} title="None yet" />
            ) : (
              <ul className="divide-y divide-line">
                {s.devices.map((d) => (
                  <li key={d.id} className="flex items-center gap-3 px-4 py-3">
                    <Smartphone className="size-4 text-fg-subtle" />
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-[13px] text-fg">{d.agent}</div>
                      <div className="text-xs text-fg-subtle">Last seen {relativeTime(d.lastSeen)}</div>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      )}
      <ConfirmDialog
        open={reset}
        onClose={() => setReset(false)}
        onConfirm={async () => {
          await api.companionRotate();
          await st.reload();
          setReset(false);
        }}
        title="Make a new pairing code?"
        confirmLabel="New code"
      >
        Every paired phone will need to scan again.
      </ConfirmDialog>
    </Page>
  );
}
