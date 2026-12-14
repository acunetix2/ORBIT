// Cleanup: find and remove temporary files, caches and the Recycle Bin. Scan measures only;
// cleaning runs for the ticked categories after confirmation.
import { Eraser, RefreshCw, ShieldAlert, Sparkles } from "lucide-react";
import { useEffect, useState } from "react";
import { api } from "@/shared/api";
import { formatBytes } from "@/shared/format";
import { useAsync } from "@/shared/hooks";
import { toOrbitError } from "@/shared/ipc";
import { ConfirmDialog, useToast } from "@/shared/overlays";
import { Page } from "@/shared/Page";
import type { CleanResult, JunkId } from "@/shared/types";
import { Badge, Button, Callout, Card, ErrorState, LoadingBlock, PageHeader, Stat, cx } from "@/shared/ui";

/** Ticked by default: safe to remove and rebuilt automatically when needed. */
const DEFAULT_ON: JunkId[] = ["temp", "crash", "wer", "shader"];

export default function CleanupPage() {
  const toast = useToast();
  const scan = useAsync(() => api.junkScan(), []);
  const [picked, setPicked] = useState<Set<JunkId>>(new Set(DEFAULT_ON));
  const [confirm, setConfirm] = useState(false);
  const [result, setResult] = useState<CleanResult | null>(null);
  useEffect(() => setResult(null), [scan.data]);

  const cats = scan.data ?? [];
  const chosen = cats.filter((c) => picked.has(c.id));
  const bytes = chosen.reduce((s, c) => s + c.bytes, 0);
  const total = cats.reduce((s, c) => s + c.bytes, 0);

  const toggle = (id: JunkId) =>
    setPicked((p) => {
      const n = new Set(p);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });

  const clean = async () => {
    try {
      const r = await api.junkClean(chosen.map((c) => c.id));
      setResult(r);
      toast("success", `Freed ${formatBytes(r.freedBytes)}`);
      scan.reload();
    } catch (e) {
      toast("error", toOrbitError(e).message);
    }
  };

  return (
    <Page>
      <PageHeader
        icon={Eraser}
        title="Cleanup"
        description="Free space taken by temporary files and caches."
        actions={
          <Button variant="ghost" icon={RefreshCw} busy={scan.loading} onClick={scan.reload}>
            Scan again
          </Button>
        }
      />
      {scan.error && !scan.data ? (
        <ErrorState error={scan.error} onRetry={scan.reload} />
      ) : !scan.data ? (
        <LoadingBlock rows={6} />
      ) : (
        <div className="flex flex-col gap-4">
          <Card className="flex flex-wrap items-center gap-6 p-4">
            <Stat label="Found" value={formatBytes(total)} />
            <Stat label="Selected" tone="accent" value={formatBytes(bytes)} sub={`${chosen.length} categor${chosen.length === 1 ? "y" : "ies"}`} />
            {result && <Stat label="Last clean" icon={Sparkles} value={formatBytes(result.freedBytes)} sub={`${result.removed} removed · ${result.skipped} in use, skipped`} />}
            <div className="ml-auto">
              <Button variant="primary" icon={Eraser} disabled={!chosen.length || bytes <= 0} onClick={() => setConfirm(true)}>
                Clean {formatBytes(bytes)}
              </Button>
            </div>
          </Card>
          <Card>
            <ul className="divide-y divide-line">
              {cats.map((c) => {
                const on = picked.has(c.id);
                return (
                  <li key={c.id}>
                    <label className={cx("flex cursor-pointer items-center gap-3 px-4 py-3 hover:bg-panel-2", c.bytes <= 0 && "opacity-60")}>
                      <input type="checkbox" checked={on} onChange={() => toggle(c.id)} className="size-4 accent-[var(--color-accent)]" />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2 text-[13.5px] font-medium text-fg">
                          {c.label}
                          {c.needsAdmin && <Badge tone="neutral">Admin for most files</Badge>}
                          {c.id === "recycle" && <Badge tone="medium">Can't be undone</Badge>}
                        </div>
                        <div className="truncate text-xs text-fg-muted">
                          {c.detail}
                          {c.minAgeHours > 0 ? ` · older than ${c.minAgeHours} h` : ""}
                        </div>
                      </div>
                      <div className="text-right">
                        <div className="tabular text-[13.5px] font-semibold text-fg">{formatBytes(c.bytes)}</div>
                        <div className="tabular text-[11px] text-fg-subtle">{c.items} item{c.items === 1 ? "" : "s"}</div>
                      </div>
                    </label>
                  </li>
                );
              })}
            </ul>
          </Card>
          <Callout tone="info" icon={ShieldAlert}>
            Files in use are skipped. Your documents, downloads, browser history, passwords and cookies are never touched.
          </Callout>
        </div>
      )}
      <ConfirmDialog open={confirm} onClose={() => setConfirm(false)} onConfirm={clean} title={`Clean ${formatBytes(bytes)}?`} confirmLabel="Clean">
        {chosen.map((c) => c.label).join(", ")} will be deleted. {picked.has("recycle") ? "Emptying the Recycle Bin can't be undone. " : ""}This is recorded in Activity History.
      </ConfirmDialog>
    </Page>
  );
}
