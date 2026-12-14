import { ArrowLeft, Copy, FolderOpen, FolderSearch, HardDrive, History, Layers, Play } from "lucide-react";
import { useMemo, useState } from "react";
import { api } from "@/shared/api";
import { formatBytes, relativeTime } from "@/shared/format";
import { useAsync } from "@/shared/hooks";
import { toOrbitError } from "@/shared/ipc";
import { useToast } from "@/shared/overlays";
import { Page } from "@/shared/Page";
import type { StorageFile, StorageNode, StorageScan } from "@/shared/types";
import { Button, Callout, Card, CardHeader, EmptyState, PageHeader, Stat, Tabs } from "@/shared/ui";

interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
  node: StorageNode;
}

/** Squarified treemap (Bruls et al.): keeps tiles close to square so sizes compare at a glance. */
export function squarify(nodes: StorageNode[], x: number, y: number, w: number, h: number): Rect[] {
  const items = nodes.filter((n) => n.bytes > 0).sort((a, b) => b.bytes - a.bytes);
  const total = items.reduce((s, n) => s + n.bytes, 0);
  if (!total || w <= 0 || h <= 0) return [];
  const scale = (w * h) / total;
  const out: Rect[] = [];
  let row: StorageNode[] = [];
  let box = { x, y, w, h };
  const worst = (r: StorageNode[], side: number) => {
    const areas = r.map((n) => n.bytes * scale);
    const s = areas.reduce((a, b) => a + b, 0);
    return Math.max(...areas.map((a) => Math.max((side * side * a) / (s * s), (s * s) / (side * side * a))));
  };
  const layoutRow = (r: StorageNode[]) => {
    const s = r.reduce((a, n) => a + n.bytes * scale, 0);
    if (box.w >= box.h) {
      const cw = s / box.h;
      let cy = box.y;
      for (const n of r) {
        const ch = (n.bytes * scale) / cw;
        out.push({ x: box.x, y: cy, w: cw, h: ch, node: n });
        cy += ch;
      }
      box = { x: box.x + cw, y: box.y, w: box.w - cw, h: box.h };
    } else {
      const ch = s / box.w;
      let cx = box.x;
      for (const n of r) {
        const cw = (n.bytes * scale) / ch;
        out.push({ x: cx, y: box.y, w: cw, h: ch, node: n });
        cx += cw;
      }
      box = { x: box.x, y: box.y + ch, w: box.w, h: box.h - ch };
    }
  };
  for (const n of items) {
    const side = Math.min(box.w, box.h);
    if (!row.length || worst([...row, n], side) <= worst(row, side)) row.push(n);
    else {
      layoutRow(row);
      row = [n];
    }
  }
  if (row.length) layoutRow(row);
  return out;
}

const HUES = [152, 210, 265, 30, 190, 330, 95, 45, 0, 240];

function Treemap({ nodes, onOpen, total }: { nodes: StorageNode[]; onOpen: (n: StorageNode) => void; total: number }) {
  const W = 1000;
  const H = 420;
  const rects = useMemo(() => squarify(nodes.slice(0, 40), 0, 0, W, H), [nodes]);
  const [hover, setHover] = useState<StorageNode | null>(null);
  return (
    <div className="relative">
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full rounded-lg" style={{ aspectRatio: `${W}/${H}` }} role="img" aria-label="Folder sizes as tiles">
        {rects.map((r, i) => {
          const hue = HUES[i % HUES.length];
          const big = r.w > 90 && r.h > 34;
          return (
            <g key={r.node.path} className="cursor-pointer" onClick={() => onOpen(r.node)} onPointerEnter={() => setHover(r.node)} onPointerLeave={() => setHover(null)}>
              <rect x={r.x + 1.5} y={r.y + 1.5} width={Math.max(0, r.w - 3)} height={Math.max(0, r.h - 3)} rx="6" fill={`hsl(${hue} 70% ${hover === r.node ? 34 : 24}%)`} stroke={`hsl(${hue} 80% 55% / .55)`} style={{ transition: "fill 150ms" }} />
              {big && (
                <>
                  <text x={r.x + 10} y={r.y + 22} fill="white" fontSize="14" fontWeight="600" style={{ pointerEvents: "none" }}>
                    {r.node.name.length > r.w / 8 ? `${r.node.name.slice(0, Math.max(3, Math.floor(r.w / 8) - 1))}…` : r.node.name}
                  </text>
                  {r.h > 50 && (
                    <text x={r.x + 10} y={r.y + 40} fill="white" fillOpacity=".7" fontSize="12" style={{ pointerEvents: "none" }}>
                      {formatBytes(r.node.bytes)} · {((r.node.bytes / total) * 100).toFixed(1)}%
                    </text>
                  )}
                </>
              )}
            </g>
          );
        })}
      </svg>
      <div className="mt-2 h-5 text-xs text-fg-muted">{hover ? `${hover.path} · ${formatBytes(hover.bytes)} · ${hover.files.toLocaleString()} files` : ""}</div>
    </div>
  );
}

function FileList({ files, empty }: { files: StorageFile[]; empty: string }) {
  const toast = useToast();
  if (!files.length) return <div className="px-5 py-6 text-center text-[13px] text-fg-muted">{empty}</div>;
  return (
    <ul className="divide-y divide-line/60">
      {files.map((f) => (
        <li key={f.path} className="flex items-center gap-3 px-5 py-2">
          <div className="min-w-0 flex-1">
            <div className="truncate text-[13px]">{f.path.split("\\").pop()}</div>
            <div className="truncate text-xs text-fg-subtle">
              {f.path} · changed {relativeTime(f.modified)}
            </div>
          </div>
          <span className="tabular text-[13px] font-medium">{formatBytes(f.bytes)}</span>
          <Button size="sm" variant="ghost" icon={FolderOpen} onClick={() => api.revealPath(f.path).catch((e) => toast("error", toOrbitError(e).message))}>
            Show
          </Button>
        </li>
      ))}
    </ul>
  );
}

export default function StoragePage() {
  const prev = useAsync(() => api.storageLast(), []);
  const [scan, setScan] = useState<StorageScan | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [path, setPath] = useState<StorageNode | null>(null);
  const [tab, setTab] = useState<"large" | "old" | "dupes">("large");
  const toast = useToast();
  const data = scan ?? prev.data ?? null;

  const run = async (root?: string) => {
    setBusy(true);
    setErr(null);
    setPath(null);
    try {
      setScan(await api.storageScan(root));
    } catch (e) {
      setErr(toOrbitError(e).message);
    } finally {
      setBusy(false);
    }
  };
  const pick = async () => {
    const dir = await api.pickDirectory().catch(() => null);
    if (dir) void run(dir);
  };
  const dupeWaste = data?.duplicates.reduce((s, d) => s + d.bytes * (d.paths.length - 1), 0) ?? 0;
  const oldBytes = data?.old.reduce((s, f) => s + f.bytes, 0) ?? 0;

  return (
    <Page>
      <PageHeader
        icon={Layers}
        title="Storage map"
        description="What fills your disk. Read-only."
        actions={
          <div className="flex gap-2">
            <Button icon={FolderSearch} onClick={() => void pick()} disabled={busy}>
              Choose folder…
            </Button>
            <Button variant="primary" icon={Play} busy={busy} onClick={() => void run(data?.root)}>
              {data ? "Scan again" : "Scan my user folder"}
            </Button>
          </div>
        }
      />
      {err && (
        <div className="mb-4">
          <Callout tone="critical">{err}</Callout>
        </div>
      )}
      {busy && (
        <div className="mb-4">
          <Callout title="Scanning…">This can take a minute.</Callout>
        </div>
      )}
      {!data ? (
        <Card>
          <EmptyState icon={HardDrive} title="No scan yet"  />
        </Card>
      ) : (
        <>
          <div className="mb-4 grid grid-cols-4 gap-3">
            <Stat label="Scanned" value={formatBytes(data.totalBytes)} sub={`${data.totalFiles.toLocaleString()} files in ${(data.durationMs / 1000).toFixed(0)} s`} icon={HardDrive} tone="accent" />
            <Stat label="Biggest folder" value={data.tree[0]?.name ?? "n/a"} sub={data.tree[0] ? formatBytes(data.tree[0].bytes) : undefined} icon={Layers} tone="info" />
            <Stat label="Untouched for a year (50 MB+)" value={formatBytes(oldBytes)} sub={`${data.old.length} files`} icon={History} tone="medium" />
            <Stat label="Possible duplicate space" value={formatBytes(dupeWaste)} sub={`${data.duplicates.length} sets (same name and size)`} icon={Copy} tone="violet" />
          </div>
          {data.truncated && (
            <div className="mb-4">
              <Callout tone="medium">Scan stopped early; totals are partial.</Callout>
            </div>
          )}
          <Card className="mb-4">
            <CardHeader
              title={path ? path.name : data.root}
              subtitle={path ? `${formatBytes(path.bytes)} · ${path.files.toLocaleString()} files` : `Scanned ${relativeTime(data.scannedAt)}${data.skipped ? ` · ${data.skipped} folders couldn't be read` : ""}`}
              actions={
                <div className="flex gap-2">
                  {path && (
                    <Button size="sm" variant="ghost" icon={ArrowLeft} onClick={() => setPath(null)}>
                      Back
                    </Button>
                  )}
                  <Button size="sm" variant="ghost" icon={FolderOpen} onClick={() => api.revealPath(path?.path ?? data.root).catch((e) => toast("error", toOrbitError(e).message))}>
                    Open in Explorer
                  </Button>
                </div>
              }
            />
            <div className="px-5 pb-4">
              <Treemap nodes={path?.children?.length ? path.children : data.tree} total={path?.bytes ?? data.totalBytes} onOpen={(n) => (n.children?.length ? setPath(n) : void api.revealPath(n.path).catch(() => {}))} />
            </div>
          </Card>
          <Card>
            <CardHeader
              title="Files to review"
              actions={
                <Tabs
                  value={tab}
                  onChange={setTab}
                  tabs={[
                    { id: "large", label: "Largest", count: data.largest.length },
                    { id: "old", label: "Not used in a year", count: data.old.length },
                    { id: "dupes", label: "Possible duplicates", count: data.duplicates.length },
                  ]}
                />
              }
            />
            {tab === "large" && <FileList files={data.largest} empty="No files of 50 MB or more." />}
            {tab === "old" && <FileList files={data.old} empty="No large files untouched for a year." />}
            {tab === "dupes" &&
              (data.duplicates.length ? (
                <ul className="divide-y divide-line/60">
                  {data.duplicates.map((d) => (
                    <li key={d.name + d.bytes} className="px-5 py-2.5">
                      <div className="flex items-center gap-2 text-[13px]">
                        <Copy className="size-4 text-violet" aria-hidden />
                        <span className="font-medium">{d.name}</span>
                        <span className="text-fg-subtle">
                          {formatBytes(d.bytes)} × {d.paths.length}
                        </span>
                      </div>
                      {d.paths.map((p) => (
                        <button key={p} onClick={() => void api.revealPath(p).catch(() => {})} className="block truncate pl-6 text-left text-xs text-fg-muted hover:text-accent hover:underline">
                          {p}
                        </button>
                      ))}
                    </li>
                  ))}
                </ul>
              ) : (
                <div className="px-5 py-6 text-center text-[13px] text-fg-muted">No likely duplicates of 50 MB or more.</div>
              ))}
          </Card>
        </>
      )}
    </Page>
  );
}
