// Ransomware tripwire: hidden decoy files that nothing should ever touch. If one changes, ORBIT
// warns you at once and shows who was writing to disk hardest at that moment.
import { FileWarning, ShieldAlert, ShieldCheck, ShieldOff, Siren } from "lucide-react";
import { useState } from "react";
import { useNav } from "@/app-shell/router";
import { api } from "@/shared/api";
import { formatBytes, formatDateTime } from "@/shared/format";
import { useAsync } from "@/shared/hooks";
import { ConfirmDialog, useToast } from "@/shared/overlays";
import { Page } from "@/shared/Page";
import { Badge, Button, Callout, Card, CardHeader, ErrorState, LoadingBlock, PageHeader } from "@/shared/ui";

export default function TripwirePage() {
  const toast = useToast();
  const { go } = useNav();
  const st = useAsync(() => api.tripwireStatus(), [], 15_000);
  const [busy, setBusy] = useState(false);
  const [askOff, setAskOff] = useState(false);
  const s = st.data;

  const set = async (on: boolean) => {
    setBusy(true);
    try {
      await api.tripwireSet(on);
      await st.reload();
      toast("success", on ? "Tripwire armed." : "Tripwire off. Decoys removed.");
    } catch (e) {
      toast("error", e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  const checkNow = async () => {
    setBusy(true);
    try {
      await api.tripwireCheck();
      await st.reload();
    } finally {
      setBusy(false);
    }
  };

  return (
    <Page>
      <PageHeader
        icon={ShieldAlert}
        title="Ransomware tripwire"
        description="Decoy files that warn you the moment something starts encrypting your folders."
        actions={
          s &&
          (s.enabled ? (
            <div className="flex gap-2">
              <Button variant="ghost" busy={busy} onClick={() => void checkNow()}>
                Check now
              </Button>
              <Button variant="ghost" icon={ShieldOff} onClick={() => setAskOff(true)}>
                Turn off
              </Button>
            </div>
          ) : (
            <Button variant="primary" icon={ShieldCheck} busy={busy} onClick={() => void set(true)}>
              Arm tripwire
            </Button>
          ))
        }
      />
      {st.error && !s ? (
        <ErrorState error={st.error} onRetry={st.reload} />
      ) : !s ? (
        <LoadingBlock />
      ) : (
        <div className="space-y-4">
          {s.lastAlert && (
            <Callout tone="critical" title={`A decoy file was ${s.lastAlert.what} at ${formatDateTime(s.lastAlert.at)}`}>
              <p className="mb-2">{s.lastAlert.path}</p>
              {s.lastAlert.suspects.length ? (
                <>
                  <p className="mb-1.5">Writing to disk hardest at that moment (likely suspects, not proof):</p>
                  <ul className="mb-3 space-y-1">
                    {s.lastAlert.suspects.map((p) => (
                      <li key={p.pid} className="flex items-center gap-3">
                        <span className="font-medium">{p.name}</span>
                        <span className="text-xs opacity-70">pid {p.pid}</span>
                        <span className="tabular text-xs opacity-70">{formatBytes(p.writtenBytes)} in 2 s</span>
                        {p.path && <span className="truncate text-xs opacity-60">{p.path}</span>}
                      </li>
                    ))}
                  </ul>
                </>
              ) : (
                <p className="mb-3">No program was writing heavily when ORBIT looked; something may have edited the file once.</p>
              )}
              <p className="mb-3">If you don't recognise the program, disconnect from the internet and end it in Running Programs. Then check your files and backups.</p>
              <Button size="sm" onClick={() => go("programs")}>
                Open Running Programs
              </Button>
            </Callout>
          )}

          <Card>
            <CardHeader icon={s.enabled ? ShieldCheck : ShieldOff} title={s.enabled ? "Armed" : "Off"} actions={s.enabled ? <Badge tone="accent">Watching {s.files.length} decoys</Badge> : undefined} />
            <div className="px-5 pb-5 text-[13px] text-fg-muted">
              {s.enabled ? (
                <ul className="divide-y divide-line rounded-xl border border-line">
                  {s.files.map((f) => (
                    <li key={f.path} className="flex items-center gap-3 px-3 py-2.5">
                      <FileWarning className="size-4 text-fg-subtle" />
                      <span className="w-24 font-medium text-fg">{f.folder}</span>
                      <span className="selectable min-w-0 flex-1 truncate text-xs">{f.path}</span>
                      {f.ok ? <Badge tone="accent">Untouched</Badge> : <Badge tone="critical">Changed</Badge>}
                    </li>
                  ))}
                </ul>
              ) : (
                <div className="space-y-2">
                  <p>Arming puts one hidden decoy file in your Documents, Desktop and Pictures folders. ORBIT watches them, and checks their fingerprint every minute.</p>
                  <p>Ransomware usually encrypts every file in a folder, so it hits a decoy early. Then you get a Windows notification at once and ORBIT names the programs writing hardest to disk. ORBIT never ends a program by itself.</p>
                  <p>The decoys are hidden and harmless. Leave them alone; turning the tripwire off deletes them. Sync apps such as OneDrive may copy them like any other file.</p>
                </div>
              )}
              {s.enabled && s.checkedAt && <p className="mt-3 text-xs text-fg-subtle">Last checked {formatDateTime(s.checkedAt)}.</p>}
            </div>
          </Card>

          <Card className="p-5">
            <div className="flex items-start gap-3 text-[13px] text-fg-muted">
              <Siren className="mt-0.5 size-4 shrink-0 text-medium" />
              <p>A tripwire is an early warning, not a shield. Keep Windows Security's Controlled folder access and an offline or versioned backup as well.</p>
            </div>
          </Card>
        </div>
      )}
      <ConfirmDialog open={askOff} onClose={() => setAskOff(false)} onConfirm={() => void set(false)} title="Turn the tripwire off?" confirmLabel="Turn off" danger={false}>
        ORBIT stops watching and deletes its decoy files.
      </ConfirmDialog>
    </Page>
  );
}
