import {
  Bluetooth,
  Camera,
  Fingerprint,
  Gamepad2,
  HardDrive,
  Keyboard,
  Mic,
  Monitor,
  MonitorSmartphone,
  Mouse,
  PenTool,
  Printer,
  Speaker,
  type LucideIcon,
} from "lucide-react";
import { useMemo, useState } from "react";
import { useNav } from "@/app-shell/router";
import { api } from "@/shared/api";
import { Donut, PALETTE } from "@/shared/InteractiveCharts";
import { useAsync, useEvent } from "@/shared/hooks";
import { DetailPanel } from "@/shared/overlays";
import { Page } from "@/shared/Page";
import type { Peripheral, PeripheralKind } from "@/shared/types";
import { Badge, Button, Card, EmptyState, ErrorState, KeyValue, LoadingBlock, PageHeader, Tabs, UpdatedAt, cx } from "@/shared/ui";

const KIND: Record<PeripheralKind, { label: string; icon: LucideIcon; test?: string }> = {
  keyboard: { label: "Keyboards", icon: Keyboard, test: "keyboard" },
  pointing: { label: "Mice & touchpads", icon: Mouse },
  touch: { label: "Touch & pen", icon: PenTool },
  display: { label: "Displays", icon: Monitor, test: "display" },
  "audio-out": { label: "Speakers & headphones", icon: Speaker, test: "speakers" },
  "audio-in": { label: "Microphones", icon: Mic, test: "microphone" },
  camera: { label: "Cameras", icon: Camera, test: "camera" },
  bluetooth: { label: "Bluetooth", icon: Bluetooth },
  controller: { label: "Game controllers", icon: Gamepad2 },
  storage: { label: "Storage", icon: HardDrive },
  printer: { label: "Printers", icon: Printer },
  biometric: { label: "Biometrics", icon: Fingerprint },
  other: { label: "Other", icon: MonitorSmartphone },
};

const CONN_LABEL: Record<Peripheral["connection"], string> = {
  usb: "USB",
  bluetooth: "Bluetooth",
  "built-in": "Built-in",
  display: "Display cable",
  network: "Network",
  virtual: "Windows audio",
  unknown: "Other",
};

const CONN_COLOR: Record<Peripheral["connection"], string> = {
  usb: PALETTE[1],
  bluetooth: PALETTE[2],
  "built-in": PALETTE[0],
  display: PALETTE[3],
  network: PALETTE[5],
  virtual: PALETTE[7],
  unknown: "#4b5a53",
};

export default function DevicesPage() {
  const list = useAsync(() => api.peripherals(), [], 60_000);
  const { go } = useNav();
  const [filter, setFilter] = useState<"all" | Peripheral["connection"]>("all");
  const [open, setOpen] = useState<Peripheral | null>(null);
  // Plugging something in refreshes the list straight away (no manual scan).
  useEvent("usb://changed", () => void api.peripherals(true).then(() => list.reload()));

  const devices = list.data?.devices ?? [];
  const shown = filter === "all" ? devices : devices.filter((d) => d.connection === filter);
  const groups = useMemo(() => {
    const m = new Map<PeripheralKind, Peripheral[]>();
    for (const d of shown) m.set(d.kind, [...(m.get(d.kind) ?? []), d]);
    return [...m.entries()];
  }, [shown]);
  const byConn = useMemo(() => {
    const m = new Map<Peripheral["connection"], number>();
    for (const d of devices) m.set(d.connection, (m.get(d.connection) ?? 0) + 1);
    return [...m.entries()].sort((a, b) => b[1] - a[1]);
  }, [devices]);
  const bt = devices.filter((d) => d.kind === "bluetooth" && d.connection === "bluetooth");

  return (
    <Page aside={<Detail device={open} onClose={() => setOpen(null)} onTest={(t) => go("tests", t)} />}>
      <PageHeader
        icon={MonitorSmartphone}
        title="Devices"
        description="Everything connected to this PC."
        meta={<UpdatedAt at={list.updatedAt} loading={list.loading} />}
      />
      {list.error && !list.data ? (
        <ErrorState error={list.error} onRetry={list.reload} />
      ) : !list.data ? (
        <LoadingBlock label="Detecting devices" rows={6} />
      ) : (
        <div className="space-y-4">
          <Card className="flex flex-wrap items-center gap-6 p-5">
            <Donut
              size={150}
              thickness={18}
              label="Devices by connection"
              segments={byConn.map(([c, n]) => ({ key: c, label: CONN_LABEL[c], value: n, color: CONN_COLOR[c] }))}
              selected={filter === "all" ? null : filter}
              onSelect={(k) => setFilter((k as Peripheral["connection"]) ?? "all")}
              center={
                <>
                  <div className="tabular font-display text-2xl font-semibold">{devices.length}</div>
                  <div className="text-[11px] text-fg-subtle">devices</div>
                </>
              }
            />
            <div className="grid min-w-0 flex-1 grid-cols-2 gap-3 sm:grid-cols-4">
              {(Object.keys(KIND) as PeripheralKind[])
                .filter((k) => devices.some((d) => d.kind === k))
                .slice(0, 8)
                .map((k) => {
                  const K = KIND[k];
                  const n = devices.filter((d) => d.kind === k).length;
                  return (
                    <div key={k} className="flex items-center gap-2.5 rounded-lg border border-line bg-bg-sunken/40 px-3 py-2">
                      <K.icon className="size-4 text-accent" aria-hidden />
                      <span className="min-w-0 flex-1 truncate text-[12.5px] text-fg-muted">{K.label}</span>
                      <span className="tabular text-[13px] font-semibold">{n}</span>
                    </div>
                  );
                })}
            </div>
            {bt.length > 0 && (
              <div className="w-full border-t border-line pt-3 text-xs text-fg-muted">
                Bluetooth: {bt.filter((d) => d.connected).length} connected now, {bt.length} paired
              </div>
            )}
          </Card>

          <Tabs
            value={filter}
            onChange={setFilter}
            tabs={[{ id: "all" as const, label: "All", count: devices.length }, ...byConn.map(([c, n]) => ({ id: c, label: CONN_LABEL[c], count: n }))]}
          />

          {groups.length === 0 ? (
            <EmptyState icon={MonitorSmartphone} title="No devices in this view" />
          ) : (
            <div className="grid gap-4 xl:grid-cols-2">
              {groups.map(([kind, items]) => {
                const K = KIND[kind];
                return (
                  <Card key={kind}>
                    <div className="flex items-center gap-2.5 px-5 pt-4 pb-2">
                      <K.icon className="size-[18px] text-accent" aria-hidden />
                      <h3 className="flex-1 text-[15px] font-semibold">{K.label}</h3>
                      {K.test && (
                        <Button size="sm" variant="ghost" onClick={() => go("tests", K.test!)}>
                          Test
                        </Button>
                      )}
                    </div>
                    <ul className="px-2 pb-2">
                      {items.map((d) => (
                        <li key={d.id}>
                          <button onClick={() => setOpen(d)} className={cx("flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left hover:bg-panel-2", open?.id === d.id && "bg-panel-2")}>
                            <span className={cx("size-2 shrink-0 rounded-full", d.problem ? "bg-critical" : d.connected === false ? "bg-fg-subtle" : "bg-accent")} aria-hidden />
                            <span className="min-w-0 flex-1">
                              <span className="block truncate text-[13px] font-medium">{d.name}</span>
                              <span className="block truncate text-xs text-fg-subtle">
                                {[d.manufacturer, d.vendorId && `VID ${d.vendorId}`, d.productId && `PID ${d.productId}`].filter(Boolean).join(" · ") || d.status}
                              </span>
                            </span>
                            {d.isDefault && <Badge tone="info">Default</Badge>}
                            {d.connected != null && <Badge tone={d.connected ? "accent" : "neutral"}>{d.connected ? "Connected" : "Paired"}</Badge>}
                            <Badge>{CONN_LABEL[d.connection]}</Badge>
                          </button>
                        </li>
                      ))}
                    </ul>
                  </Card>
                );
              })}
            </div>
          )}
        </div>
      )}
    </Page>
  );
}

function Detail({ device: d, onClose, onTest }: { device: Peripheral | null; onClose: () => void; onTest: (t: string) => void }) {
  const K = d ? KIND[d.kind] : null;
  return (
    <DetailPanel open={!!d} onClose={onClose} title={d?.name ?? ""} subtitle={K?.label}>
      {d && (
        <div className="space-y-4">
          <KeyValue
            items={[
              ["Status", d.problem ? <span className="text-critical">{d.status} (Windows reports a problem)</span> : d.status],
              ["Connection", CONN_LABEL[d.connection]],
              ...(d.connected != null ? ([["Bluetooth", d.connected ? "Connected now" : "Paired, not connected"]] as [string, string][]) : []),
              ["Manufacturer", d.manufacturer],
              ["Vendor ID", d.vendorId],
              ["Product ID", d.productId],
              ["Driver version", d.driver.version],
              ["Driver provider", d.driver.provider],
              ["Driver date", d.driver.date],
              ["Device instance", <span className="font-mono text-xs break-all">{d.id}</span>],
            ]}
          />
          {K?.test && (
            <Button variant="outline" onClick={() => onTest(K.test!)}>
              Test this {K.label.toLowerCase().replace(/s( &.*)?$/, "")}
            </Button>
          )}
        </div>
      )}
    </DetailPanel>
  );
}
