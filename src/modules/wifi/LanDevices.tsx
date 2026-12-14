// Devices on the network you're connected to: from Windows' neighbour table, and after Scan, every
// device that answers a ping on your subnet.
import { Cpu, Laptop, Monitor, Printer, Radar, Router, Smartphone, Tv } from "lucide-react";
import { useState } from "react";
import { api } from "@/shared/api";
import { useAsync } from "@/shared/hooks";
import { useToast } from "@/shared/overlays";
import type { LanDevice } from "@/shared/types";
import { Badge, Button, EmptyState, ErrorState, LoadingBlock, cx } from "@/shared/ui";

const ICON: Record<LanDevice["kind"], typeof Cpu> = { router: Router, "this-pc": Laptop, phone: Smartphone, computer: Monitor, tv: Tv, printer: Printer, device: Cpu };
const LABEL: Record<LanDevice["kind"], string> = { router: "Router", "this-pc": "This PC", phone: "Phone or tablet", computer: "Computer", tv: "TV or streamer", printer: "Printer", device: "Device" };

export function LanDevices() {
  const toast = useToast();
  const data = useAsync(() => api.lanDevices(false), [], 20_000);
  const [scanning, setScanning] = useState(false);
  const [filter, setFilter] = useState("");
  const [result, setResult] = useState<Awaited<ReturnType<typeof api.lanDevices>> | null>(null);
  const r = result && data.data && Date.parse(result.at) >= Date.parse(data.data.at) ? result : data.data;

  const trust = async (mac: string, on: boolean) => {
    if (!r?.key) return;
    await api.lanTrust(r.key, mac, on).catch(() => false);
    setResult(null);
    void data.reload();
  };

  const scan = async () => {
    setScanning(true);
    try {
      const s = await api.lanDevices(true);
      setResult(s);
      toast("success", `${s.devices.length} device${s.devices.length === 1 ? "" : "s"} on ${s.network}`);
    } catch (e) {
      toast("error", e instanceof Error ? e.message : String(e));
    } finally {
      setScanning(false);
    }
  };

  if (data.error && !r) return <ErrorState error={data.error} onRetry={data.reload} compact />;
  if (!r) return <LoadingBlock label="Reading devices on this network…" />;
  if (!r.ok) return <EmptyState icon={Router} title="Not connected" body="Connect to a Wi-Fi or wired network to see the devices on it." />;

  const q = filter.trim().toLowerCase();
  const list = r.devices.filter((d) => !q || [d.ip, d.mac, d.name ?? "", LABEL[d.kind]].some((x) => x.toLowerCase().includes(q)));

  return (
    <div className="space-y-3 px-2 pb-2">
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-fg-muted">
        <span>
          Network <span className="tabular font-medium text-fg">{r.network}</span>
        </span>
        <span>
          Via <span className="font-medium text-fg">{r.iface}</span>
        </span>
        <span>
          Your IP <span className="tabular font-medium text-fg">{r.ip}</span>
        </span>
        <span className="tabular font-medium text-fg">
          {r.devices.length} device{r.devices.length === 1 ? "" : "s"}
        </span>
        <div className="ml-auto flex items-center gap-2">
          <input
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            placeholder="Filter"
            className="h-8 w-40 rounded-lg border border-line bg-bg-sunken px-2.5 text-xs text-fg outline-none focus:border-accent"
            aria-label="Filter devices"
          />
          <Button
            size="sm"
            icon={Radar}
            busy={scanning}
            disabled={!r.scannable}
            onClick={() => void scan()}
            title={r.scannable ? "Ping every address on this network once so idle devices show up" : "Scanning is only for home or office networks of up to 1,022 addresses"}
          >
            {scanning ? "Scanning…" : "Scan"}
          </Button>
        </div>
      </div>

      {!r.scanned && r.devices.length <= 2 && <p className="text-xs text-fg-subtle">Only devices this PC has talked to recently are listed. Scan to find the rest.</p>}

      <ul className="divide-y divide-line rounded-xl border border-line">
        {list.map((d) => {
          const Icon = ICON[d.kind];
          return (
            <li key={d.ip} className="flex items-center gap-3 px-3 py-2.5">
              <span className={cx("grid size-9 shrink-0 place-items-center rounded-lg", d.kind === "router" ? "bg-accent/15 text-accent" : d.kind === "this-pc" ? "bg-info/15 text-info" : "bg-panel-2 text-fg-muted")}>
                <Icon className="size-4" />
              </span>
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <span className="selectable truncate text-[13px] font-medium text-fg">{d.name ?? LABEL[d.kind]}</span>
                  {d.kind === "router" && <Badge tone="accent">Router</Badge>}
                  {d.kind === "this-pc" && <Badge tone="info">This PC</Badge>}
                  {d.isNew && <Badge tone="medium" title={d.firstSeen ? `First seen ${new Date(d.firstSeen).toLocaleString()}` : undefined}>New</Badge>}
                  {d.trusted && <Badge tone="accent">Trusted</Badge>}
                </div>
                <div className="truncate text-[11px] text-fg-subtle">
                  {d.kind === "router" ? "Default gateway" : d.kind === "this-pc" ? r.adapter || r.iface : d.name ? LABEL[d.kind] : d.kind === "device" ? "Name not shared" : "Guessed from its address"}
                </div>
              </div>
              <span className="selectable tabular w-32 shrink-0 text-xs text-fg">{d.ip}</span>
              <span className="selectable tabular hidden w-40 shrink-0 text-xs text-fg-muted md:block">{d.mac || "–"}</span>
              {r.key && d.kind !== "this-pc" && d.kind !== "router" && d.mac && (
                <Button size="sm" variant="ghost" onClick={() => void trust(d.mac, !d.trusted)} title={d.trusted ? "Stop trusting this device" : "Mark as yours: never shown as new"}>
                  {d.trusted ? "Untrust" : "Trust"}
                </Button>
              )}
              <span className="hidden w-24 shrink-0 lg:block">{d.privateMac && d.kind !== "router" ? <Badge title="This device uses a private, random hardware address (common on phones and laptops)">Private MAC</Badge> : null}</span>
            </li>
          );
        })}
        {!list.length && <li className="px-3 py-8 text-center text-xs text-fg-subtle">No devices match.</li>}
      </ul>
      <p className="text-[11px] text-fg-subtle">
        From Windows' neighbour table{r.scanned ? " after a ping scan" : ""}. Devices that block pings, or networks that keep clients apart (many hotspots and guest Wi-Fi), may not show. Device types are guesses from names.
      </p>
    </div>
  );
}
