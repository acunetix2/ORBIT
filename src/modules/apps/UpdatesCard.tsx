// App updates through winget. Checking contacts winget's sources, so it runs only on the user's click.
import { ArrowUpCircle, Download, PackageCheck, RefreshCw } from "lucide-react";
import { useState } from "react";
import { api } from "@/shared/api";
import { formatDateTime } from "@/shared/format";
import { toOrbitError } from "@/shared/ipc";
import { ConfirmDialog, useToast } from "@/shared/overlays";
import type { AppUpdate, AppUpdates } from "@/shared/types";
import { Badge, Button, Callout, Card, CardHeader, EmptyState, LoadingBlock } from "@/shared/ui";

export function UpdatesCard() {
  const toast = useToast();
  const [data, setData] = useState<AppUpdates | null>(null);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [target, setTarget] = useState<AppUpdate | null>(null);

  const check = async (force: boolean) => {
    setChecking(true);
    setError(null);
    try {
      setData(await api.appUpdates(force));
    } catch (e) {
      setError(toOrbitError(e).message);
    } finally {
      setChecking(false);
    }
  };

  const install = async (u: AppUpdate) => {
    setBusy(u.id);
    try {
      const r = await api.appUpdateInstall(u.id, u.source);
      toast(r.ok ? "success" : "error", r.message);
      if (r.ok) setData((d) => (d ? { ...d, updates: d.updates.filter((x) => x.id !== u.id) } : d));
    } catch (e) {
      const err = toOrbitError(e);
      if (err.kind !== "cancelled") toast("error", err.message);
    } finally {
      setBusy(null);
    }
  };

  return (
    <Card className="mb-4">
      <CardHeader
        icon={ArrowUpCircle}
        title="Updates"
        subtitle={data ? `Checked ${formatDateTime(data.checkedAt)} with winget` : "Newer versions of your apps, from winget and the Microsoft Store."}
        actions={
          <Button variant={data ? "ghost" : "secondary"} icon={RefreshCw} busy={checking} onClick={() => void check(!!data)}>
            {data ? "Check again" : "Check for updates"}
          </Button>
        }
      />
      {error ? (
        <div className="px-5 pb-4">
          <Callout tone="critical">{error}</Callout>
        </div>
      ) : checking && !data ? (
        <div className="px-5 pb-4">
          <LoadingBlock label="Asking winget (up to a minute)" rows={3} />
        </div>
      ) : !data ? null : !data.updates.length ? (
        <EmptyState icon={PackageCheck} title="Everything winget knows about is up to date" body={data.reason ?? undefined} />
      ) : (
        <>
          <ul className="divide-y divide-line border-t border-line">
            {data.updates.map((u) => (
              <li key={`${u.source}:${u.id}`} className="flex items-center gap-3 px-5 py-2.5">
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[13px] font-medium text-fg">{u.name}</div>
                  <div className="selectable truncate text-[11px] text-fg-subtle" title="The winget package this app was matched to">
                    {u.id}
                  </div>
                </div>
                <span className="tabular hidden text-xs text-fg-muted sm:block">
                  {u.version} → <span className="text-fg">{u.available}</span>
                </span>
                {u.source === "msstore" && <Badge>Store</Badge>}
                <Button size="sm" variant="ghost" icon={Download} busy={busy === u.id} disabled={!!busy || u.truncated} title={u.truncated ? "winget shortened this id; update it with winget directly" : undefined} onClick={() => setTarget(u)}>
                  Update
                </Button>
              </li>
            ))}
          </ul>
          <p className="border-t border-line px-5 py-2.5 text-[11px] text-fg-subtle">winget matches installed apps to packages by name and publisher. Check the package id before updating.</p>
        </>
      )}
      <ConfirmDialog
        open={!!target}
        onClose={() => setTarget(null)}
        onConfirm={async () => {
          const u = target;
          setTarget(null);
          if (u) await install(u);
        }}
        title={`Update ${target?.name ?? ""}?`}
        confirmLabel="Update"
        danger={false}
      >
        winget downloads {target?.id} {target?.available} and runs its installer silently. The installer may ask for administrator approval. Close the app first if it's open.
      </ConfirmDialog>
    </Card>
  );
}
