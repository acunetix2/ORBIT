// Every installed app (desktop programs and Store apps) with its logo, updates through winget, and uninstall on request.
import { AppWindow, LayoutGrid, List, RefreshCw, Search, Trash2 } from "lucide-react";
import { useMemo, useState } from "react";
import { api } from "@/shared/api";
import { formatBytes } from "@/shared/format";
import { useAsync } from "@/shared/hooks";
import { toOrbitError } from "@/shared/ipc";
import { ConfirmDialog, useToast } from "@/shared/overlays";
import { Page } from "@/shared/Page";
import type { AppEntry } from "@/shared/types";
import { Badge, Button, Card, EmptyState, ErrorState, LoadingBlock, PageHeader, Select, Tabs, TextInput, cx } from "@/shared/ui";
import { UpdatesCard } from "./UpdatesCard";

type Sort = "name" | "size" | "date";

const dateOf = (d: string | null) => (d && /^\d{8}$/.test(d) ? `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}` : null);

function Logo({ a, size }: { a: AppEntry; size: number }) {
  if (a.icon) return <img src={a.icon} width={size} height={size} alt="" draggable={false} className="shrink-0 rounded-md object-contain" />;
  const hue = [...a.name].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 7);
  return (
    <span className="grid shrink-0 place-items-center rounded-lg font-display font-semibold text-white" style={{ width: size, height: size, fontSize: size * 0.45, background: `linear-gradient(135deg, hsl(${hue} 55% 45%), hsl(${(hue + 40) % 360} 60% 32%))` }} aria-hidden>
      {a.name.replace(/[^A-Za-z0-9]/g, "").slice(0, 1).toUpperCase() || "?"}
    </span>
  );
}

export default function AppsPage() {
  const toast = useToast();
  const [force, setForce] = useState(0);
  const data = useAsync(() => api.appsList(force > 0), [force]);
  const [q, setQ] = useState("");
  const [scope, setScope] = useState<"all" | "desktop" | "store">("all");
  const [sort, setSort] = useState<Sort>("name");
  const [view, setView] = useState<"grid" | "list">("grid");
  const [target, setTarget] = useState<AppEntry | null>(null);

  const apps = useMemo(() => {
    const t = q.trim().toLowerCase();
    const list = (data.data ?? []).filter((a) => (scope === "all" || (scope === "store") === (a.scope === "store")) && (!t || a.name.toLowerCase().includes(t) || (a.publisher ?? "").toLowerCase().includes(t)));
    if (sort === "size") list.sort((a, b) => (b.sizeBytes ?? -1) - (a.sizeBytes ?? -1));
    if (sort === "date") list.sort((a, b) => (dateOf(b.installDate) ?? "").localeCompare(dateOf(a.installDate) ?? ""));
    return list;
  }, [data.data, q, scope, sort]);

  const total = (data.data ?? []).reduce((s, a) => s + (a.sizeBytes ?? 0), 0);

  const uninstall = async () => {
    if (!target) return;
    try {
      const r = await api.appsUninstall(target.id);
      toast("success", r.message);
      setTimeout(() => setForce((n) => n + 1), 4000);
    } catch (e) {
      toast("error", toOrbitError(e).message);
    }
  };

  return (
    <Page>
      <PageHeader
        icon={AppWindow}
        title="Apps"
        description="Everything installed on this PC."
        meta={data.data ? <span>{data.data.length} apps · {formatBytes(total)} reported</span> : undefined}
        actions={
          <Button variant="ghost" icon={RefreshCw} busy={data.loading && !!data.data} onClick={() => setForce((n) => n + 1)}>
            Refresh
          </Button>
        }
      />
      <UpdatesCard />
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <div className="relative w-72">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-fg-subtle" aria-hidden />
          <TextInput value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search apps" className="w-full pl-8" />
        </div>
        <Tabs
          value={scope}
          onChange={setScope}
          tabs={[
            { id: "all", label: "All" },
            { id: "desktop", label: "Desktop" },
            { id: "store", label: "Store" },
          ]}
        />
        <Select label="Sort" hideLabel value={sort} onChange={(e) => setSort(e.target.value as Sort)} className="w-40">
          <option value="name">Name</option>
          <option value="size">Size</option>
          <option value="date">Recently installed</option>
        </Select>
        <div className="ml-auto flex gap-1">
          <Button variant={view === "grid" ? "secondary" : "ghost"} icon={LayoutGrid} onClick={() => setView("grid")} aria-label="Grid" />
          <Button variant={view === "list" ? "secondary" : "ghost"} icon={List} onClick={() => setView("list")} aria-label="List" />
        </div>
      </div>

      {data.error && !data.data ? (
        <ErrorState error={data.error} onRetry={data.reload} />
      ) : !data.data ? (
        <LoadingBlock rows={6} />
      ) : !apps.length ? (
        <EmptyState icon={AppWindow} title="No apps match" />
      ) : view === "grid" ? (
        <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 2xl:grid-cols-6">
          {apps.map((a) => (
            <li key={a.id} className="group relative flex flex-col items-center gap-2 rounded-xl border border-line bg-panel p-4 text-center transition-colors hover:border-line-strong">
              <Logo a={a} size={44} />
              <div className="w-full min-w-0">
                <div className="truncate text-[13px] font-medium text-fg" title={a.name}>
                  {a.name}
                </div>
                <div className="truncate text-[11px] text-fg-subtle">{[a.version, a.sizeBytes ? formatBytes(a.sizeBytes) : null].filter(Boolean).join(" · ") || " "}</div>
              </div>
              {a.canUninstall && (
                <Button size="sm" variant="ghost" icon={Trash2} className="opacity-70 group-hover:opacity-100" onClick={() => setTarget(a)}>
                  Uninstall
                </Button>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <Card>
          <ul className="divide-y divide-line">
            {apps.map((a) => (
              <li key={a.id} className="flex items-center gap-3 px-4 py-2.5">
                <Logo a={a} size={30} />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[13px] font-medium text-fg">{a.name}</div>
                  <div className="truncate text-[11px] text-fg-subtle">{[a.publisher, a.version, dateOf(a.installDate)].filter(Boolean).join(" · ")}</div>
                </div>
                <Badge tone="neutral">{a.scope === "store" ? "Store" : a.scope === "user" ? "Just me" : "All users"}</Badge>
                <span className={cx("tabular w-20 text-right text-xs text-fg-muted")}>{a.sizeBytes ? formatBytes(a.sizeBytes) : "–"}</span>
                {a.canUninstall ? (
                  <Button size="sm" variant="ghost" icon={Trash2} onClick={() => setTarget(a)}>
                    Uninstall
                  </Button>
                ) : (
                  <span className="w-[92px]" />
                )}
              </li>
            ))}
          </ul>
        </Card>
      )}

      <ConfirmDialog open={!!target} onClose={() => setTarget(null)} onConfirm={uninstall} title={`Uninstall ${target?.name ?? ""}?`} confirmLabel="Uninstall">
        {target?.scope === "store"
          ? "The app and its data for your account are removed."
          : "ORBIT opens the app's own uninstaller. Windows may ask for administrator permission. Follow its steps to finish."}{" "}
        This is recorded in Activity History.
      </ConfirmDialog>
    </Page>
  );
}
