import { CheckCircle2, CircleHelp, Lock, Power, PowerOff, ShieldAlert, ShieldCheck, Usb } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useNav } from "@/app-shell/router";
import { api } from "@/shared/api";
import { DataTable } from "@/shared/DataTable";
import { formatDateTime, relativeTime } from "@/shared/format";
import { useAsync, useEvent } from "@/shared/hooks";
import { toOrbitError } from "@/shared/ipc";
import { ConfirmDialog, DetailPanel, ExportMenu, useToast } from "@/shared/overlays";
import { Page } from "@/shared/Page";
import { RowActions } from "@/shared/ProcessPanel";
import { PanelRightOpen } from "lucide-react";
import type { Trust, UsbDeviceRecord, UsbEventRecord } from "@/shared/types";
import { Badge, Button, Callout, Card, EmptyState, ErrorState, KeyValue, LoadingBlock, PageHeader, Provenance, SearchInput, Stat, Tabs, UpdatedAt } from "@/shared/ui";
import { useDebounced } from "@/shared/hooks";

type Tab = "connected" | "all" | "history";

const TRUST: Record<Trust, { label: string; tone: "accent" | "critical" | "neutral"; icon: typeof ShieldCheck }> = {
  trusted: { label: "Trusted", tone: "accent", icon: ShieldCheck },
  untrusted: { label: "Untrusted", tone: "critical", icon: ShieldAlert },
  unknown: { label: "Not reviewed", tone: "neutral", icon: CircleHelp },
};

const EVENT_LABEL: Record<UsbEventRecord["kind"], string> = { connected: "Connected", disconnected: "Disconnected", trust_changed: "Trust changed", first_seen: "First seen" };

const na = (v: string | null | undefined, why = "Not reported by the device") => v || <span className="text-fg-subtle">{why}</span>;

export default function UsbSecurityPage() {
  const overview = useAsync(() => api.usbDevices(), [], 15_000);
  const [tab, setTab] = useState<Tab>("connected");
  const [showInfra, setShowInfra] = useState(false);
  const [query, setQuery] = useState("");
  const q = useDebounced(query.trim().toLowerCase());
  const [selected, setSelected] = useState<string | null>(null);
  useEvent("usb://changed", () => void overview.reload());
  // Opened because a device was just plugged in: show it on the Connected tab with its details open.
  const { param } = useNav();
  useEffect(() => {
    if (!param) return;
    setTab("connected");
    setQuery("");
    setSelected(param);
    void overview.reload();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [param]);

  const devices = overview.data?.devices ?? [];
  const visible = useMemo(
    () =>
      devices
        .filter((d) => showInfra || !d.infrastructure)
        .filter((d) => (tab === "connected" ? d.connected : true))
        .filter((d) => !q || [d.name, d.manufacturer, d.vendorId, d.productId, d.deviceClass, d.serial].some((v) => v?.toLowerCase().includes(q))),
    [devices, showInfra, tab, q],
  );
  const user = devices.filter((d) => !d.infrastructure);
  const sel = devices.find((d) => d.deviceId === selected) ?? null;
  const toast = useToast();
  const quickTrust = (d: UsbDeviceRecord, t: Trust) =>
    api.usbSetTrust(d.deviceId, t).then(
      () => {
        toast("success", `${d.name ?? "Device"} marked ${TRUST[t].label.toLowerCase()}.`);
        void overview.reload();
      },
      (e) => toast("error", toOrbitError(e).message),
    );

  return (
    <Page scroll={false} aside={sel && <DeviceDetails device={sel} elevated={!!overview.data?.elevated} onClose={() => setSelected(null)} onChanged={overview.reload} />}>
      <PageHeader
        icon={Usb}
        title="USB Security"
        description="USB devices and trust."
        meta={
          <>
            <UpdatedAt at={overview.updatedAt} loading={overview.loading} onRefresh={overview.reload} />
            {overview.data && <span>Watching: {overview.data.watchMode}</span>}
          </>
        }
        actions={
          <ExportMenu
            baseName="orbit-usb-devices"
            title="ORBIT USB devices"
            disabled={!visible.length}
            getRows={() => visible.map((d) => ({ name: d.name, manufacturer: d.manufacturer, vid: d.vendorId, pid: d.productId, serial: d.serial, class: d.deviceClass, trust: d.trust, connected: d.connected, firstSeen: d.firstSeen, lastSeen: d.lastSeen }))}
          />
        }
      />
      <div className="mb-4 grid grid-cols-4 gap-3">
        <Stat label="Connected now" value={user.filter((d) => d.connected).length} tone="accent" icon={Usb} />
        <Stat label="Not yet reviewed" value={user.filter((d) => d.trust === "unknown").length} tone={user.some((d) => d.trust === "unknown") ? "medium" : "neutral"} icon={CircleHelp} />
        <Stat label="Marked untrusted" value={user.filter((d) => d.trust === "untrusted").length} tone={user.some((d) => d.trust === "untrusted") ? "critical" : "neutral"} icon={ShieldAlert} />
        <Stat label="Known devices" value={user.length} icon={CheckCircle2} />
      </div>
      <div className="mb-3 flex items-center gap-3">
        <Tabs
          value={tab}
          onChange={setTab}
          tabs={[
            { id: "connected", label: "Connected", count: devices.filter((d) => d.connected && (showInfra || !d.infrastructure)).length },
            { id: "all", label: "All seen" },
            { id: "history", label: "History" },
          ]}
        />
        {tab !== "history" && (
          <div className="ml-auto flex items-center gap-3">
            <label className="flex items-center gap-2 text-xs text-fg-muted">
              <input type="checkbox" checked={showInfra} onChange={(e) => setShowInfra(e.target.checked)} className="accent-[var(--orbit-accent)]" />
              Show hubs and controllers
            </label>
            <SearchInput value={query} onChange={setQuery} placeholder="Name, vendor, VID/PID…" className="w-60" />
          </div>
        )}
      </div>
      <Card className="flex min-h-0 flex-1 flex-col overflow-hidden">
        {tab === "history" ? (
          <HistoryTab />
        ) : overview.error && !overview.data ? (
          <ErrorState error={overview.error} onRetry={overview.reload} />
        ) : !overview.data ? (
          <div className="p-5"><LoadingBlock rows={6} /></div>
        ) : (
          <DataTable<UsbDeviceRecord>
            rows={visible}
            rowKey={(d) => d.deviceId}
            selectedKey={selected}
            onRowClick={(d) => setSelected(d.deviceId)}
            initialSort={{ id: "last", dir: "desc" }}
            columns={[
              {
                id: "name",
                header: "Device",
                width: "minmax(220px,1.6fr)",
                sort: (d) => d.name?.toLowerCase(),
                cell: (d) => (
                  <span className="flex items-center gap-2">
                    <span className={d.connected ? "size-1.5 shrink-0 rounded-full bg-accent" : "size-1.5 shrink-0 rounded-full bg-fg-subtle"} aria-label={d.connected ? "Connected" : "Not connected"} />
                    <span className="truncate font-medium">{d.name ?? "Unnamed device"}</span>
                  </span>
                ),
              },
              { id: "mfr", header: "Manufacturer", width: "minmax(140px,1fr)", sort: (d) => d.manufacturer ?? "", cell: (d) => <span className="text-fg-muted">{d.manufacturer ?? "—"}</span> },
              { id: "ids", header: "VID:PID", width: "110px", sort: (d) => `${d.vendorId}:${d.productId}`, cell: (d) => <span className="font-mono text-xs">{d.vendorId && d.productId ? `${d.vendorId}:${d.productId}` : "—"}</span> },
              { id: "class", header: "Class", width: "120px", sort: (d) => d.deviceClass ?? "", cell: (d) => <span className="text-fg-muted">{d.deviceClass ?? "—"}</span> },
              { id: "trust", header: "Trust", width: "130px", sort: (d) => d.trust, cell: (d) => { const t = TRUST[d.trust]; return <Badge tone={t.tone} icon={t.icon}>{t.label}</Badge>; } },
              { id: "first", header: "First seen", width: "150px", sort: (d) => d.firstSeen, cell: (d) => <span className="text-fg-muted">{formatDateTime(d.firstSeen)}</span> },
              {
                id: "actions",
                header: "Actions",
                width: "104px",
                align: "right",
                cell: (d) => (
                  <RowActions
                    actions={[
                      { icon: ShieldCheck, label: d.trust === "trusted" ? "Already trusted" : "Mark trusted", onClick: () => void quickTrust(d, "trusted"), disabled: d.trust === "trusted" },
                      { icon: ShieldAlert, label: d.trust === "untrusted" ? "Already untrusted" : "Mark untrusted", danger: true, onClick: () => void quickTrust(d, "untrusted"), disabled: d.trust === "untrusted" },
                      { icon: PanelRightOpen, label: "Details and device control", onClick: () => setSelected(d.deviceId) },
                    ]}
                  />
                ),
              },
              { id: "last", header: "Last seen", width: "110px", sort: (d) => (d.connected ? "9" : d.lastSeen), cell: (d) => <span className="text-fg-muted">{d.connected ? "Now" : relativeTime(d.lastSeen)}</span> },
            ]}
            empty={<EmptyState icon={Usb} title={tab === "connected" ? "No USB devices connected" : "No devices recorded yet"} body={showInfra ? undefined : "Hubs and controllers are hidden."} />}
          />
        )}
      </Card>
    </Page>
  );
}

function HistoryTab() {
  const events = useAsync(() => api.usbEvents(1000), [], 20_000);
  useEvent("usb://changed", () => void events.reload());
  if (events.error && !events.data) return <ErrorState error={events.error} onRetry={events.reload} />;
  if (!events.data) return <div className="p-5"><LoadingBlock /></div>;
  return (
    <DataTable<UsbEventRecord>
      rows={events.data}
      rowKey={(e) => `${e.deviceId}|${e.ts}|${e.kind}`}
      initialSort={{ id: "ts", dir: "desc" }}
      columns={[
        { id: "ts", header: "Time", width: "180px", sort: (e) => e.ts, cell: (e) => <span className="text-fg-muted">{formatDateTime(e.ts)}</span> },
        { id: "kind", header: "Event", width: "140px", sort: (e) => e.kind, cell: (e) => <Badge tone={e.kind === "connected" || e.kind === "first_seen" ? "info" : "neutral"}>{EVENT_LABEL[e.kind]}</Badge> },
        { id: "name", header: "Device", width: "minmax(200px,1fr)", sort: (e) => e.name ?? "", cell: (e) => <span className="font-medium">{e.name ?? "Unnamed device"}</span> },
      ]}
      empty={<EmptyState icon={Usb} title="No USB events yet" body="Plug in or remove a device while ORBIT is running to see it here." />}
    />
  );
}

function DeviceDetails({ device: d, elevated, onClose, onChanged }: { device: UsbDeviceRecord; elevated: boolean; onClose: () => void; onChanged: () => Promise<void> }) {
  const toast = useToast();
  const [confirm, setConfirm] = useState<null | "disable" | "enable">(null);
  const setTrust = async (t: Trust) => {
    try {
      await api.usbSetTrust(d.deviceId, t);
      toast("success", `${d.name ?? "Device"} marked ${TRUST[t].label.toLowerCase()}.`);
      await onChanged();
    } catch (e) {
      toast("error", toOrbitError(e).message);
    }
  };
  const disabled = d.status?.toLowerCase() === "error" || d.status?.toLowerCase() === "disabled";

  return (
    <DetailPanel open onClose={onClose} title={d.name ?? "Unnamed device"} subtitle={d.connected ? "Connected now" : `Last seen ${relativeTime(d.lastSeen)}`}>
      <div>
        <div className="mb-2 text-xs font-semibold text-fg-muted uppercase">Your decision</div>
        <div className="flex gap-2">
          {(["trusted", "untrusted", "unknown"] as Trust[]).map((t) => (
            <Button key={t} size="sm" variant={d.trust === t ? "outline" : "secondary"} icon={TRUST[t].icon} onClick={() => void setTrust(t)} aria-pressed={d.trust === t}>
              {TRUST[t].label}
            </Button>
          ))}
        </div>
        <p className="mt-2 text-xs text-fg-subtle">Trust is your own label. It doesn't change how Windows treats the device. ORBIT notifies you when an untrusted or unreviewed device is plugged in.</p>
      </div>
      <KeyValue
        items={[
          ["Manufacturer", na(d.manufacturer)],
          ["Vendor ID", na(d.vendorId)],
          ["Product ID", na(d.productId)],
          ["Serial number", na(d.serial, "Not exposed (many devices don't have one)")],
          ["Class", na(d.deviceClass)],
          ["Driver service", na(d.service)],
          ["Windows status", na(d.status)],
          ["First seen", formatDateTime(d.firstSeen)],
          ["Last seen", d.connected ? "Now" : formatDateTime(d.lastSeen)],
          ["Device instance ID", <span className="selectable font-mono text-[11px] break-all">{d.deviceId}</span>],
        ]}
      />
      <p className="text-xs text-fg-subtle">
        <Provenance kind="reported" /> Names and IDs are reported by the device itself and can be spoofed by malicious hardware.
      </p>
      {d.connected && (
        <div className="space-y-2">
          <div className="text-xs font-semibold text-fg-muted uppercase">Device control</div>
          {elevated ? (
            disabled ? (
              <Button icon={Power} onClick={() => setConfirm("enable")}>Re-enable device…</Button>
            ) : (
              <Button variant="danger" icon={PowerOff} onClick={() => setConfirm("disable")}>Disable device…</Button>
            )
          ) : (
            <Callout tone="neutral" icon={Lock} title="Administrator rights needed">
              Disabling a device needs ORBIT to run as administrator. ORBIT runs with standard rights by default, so this is unavailable. You can still mark the device untrusted and unplug it.
            </Callout>
          )}
        </div>
      )}
      <ConfirmDialog
        open={confirm != null}
        onClose={() => setConfirm(null)}
        danger={confirm === "disable"}
        title={confirm === "disable" ? `Disable ${d.name ?? "this device"}?` : `Re-enable ${d.name ?? "this device"}?`}
        confirmLabel={confirm === "disable" ? "Disable device" : "Enable device"}
        typeToConfirm={confirm === "disable" ? "DISABLE" : undefined}
        onConfirm={async () => {
          try {
            await api.usbSetEnabled(d.deviceId, confirm === "enable");
            toast("success", confirm === "disable" ? "Device disabled." : "Device enabled.");
            await onChanged();
          } catch (e) {
            toast("error", toOrbitError(e).message);
          }
        }}
      >
        {confirm === "disable" ? (
          <>
            <p>Windows will stop the driver for this device. If it is your keyboard, mouse or the drive you boot from, you may lose input or data.</p>
            <p className="mt-2 text-fg-muted">To undo: open this device in ORBIT and choose Re-enable, or use Device Manager (right-click the device, then Enable device). Unplugging doesn't re-enable it.</p>
          </>
        ) : (
          <p>Windows will start the driver for this device again.</p>
        )}
      </ConfirmDialog>
    </DetailPanel>
  );
}
