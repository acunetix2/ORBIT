import { WalkTest } from "./WalkTest";
import { WifiGlyph } from "./WifiGlyph";
import { WifiMap } from "./WifiMap";
import { JoinDialog } from "./JoinDialog";
import { LanDevices } from "./LanDevices";
import { estimateDistance, fmtMetres } from "./distance";
import { Globe, KeyRound, Lock, LockOpen, MapPin, Radio, QrCode, RefreshCw, Router, Signal, Unplug, Wifi, WifiOff } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { api } from "@/shared/api";
import { num } from "@/shared/format";
import { useAsync, useTick } from "@/shared/hooks";
import { toOrbitError } from "@/shared/ipc";
import { ConfirmDialog, useToast } from "@/shared/overlays";
import { Page } from "@/shared/Page";
import { TaskChart, niceMax } from "@/shared/TaskChart";
import type { WifiInterface, WifiNetwork } from "@/shared/types";
import { WifiKeyDialog, WifiScanDialog } from "./WifiShare";
import { Badge, Button, Callout, Card, CardHeader, EmptyState, ErrorState, KeyValue, LoadingBlock, PageHeader, Provenance, Tabs, UpdatedAt, cx } from "@/shared/ui";

const WINDOW_MS = 10 * 60_000;

/** RSSI is the better measure of radio quality; Windows' % is a rescaled version of it. */
function quality(rssi: number | null, pct: number | null): { label: string; tone: "accent" | "info" | "medium" | "critical"; bars: number } {
  const r = rssi ?? (pct != null ? pct / 2 - 100 : null);
  if (r == null) return { label: "Unknown", tone: "info", bars: 0 };
  if (r >= -55) return { label: "Excellent", tone: "accent", bars: 4 };
  if (r >= -67) return { label: "Good", tone: "accent", bars: 3 };
  if (r >= -75) return { label: "Fair", tone: "medium", bars: 2 };
  return { label: "Weak", tone: "critical", bars: 1 };
}

const WIFI_GEN: Record<string, string> = { "802.11be": "Wi-Fi 7", "802.11ax": "Wi-Fi 6/6E", "802.11ac": "Wi-Fi 5", "802.11n": "Wi-Fi 4", "802.11g": "Wi-Fi 3", "802.11a": "Wi-Fi 2", "802.11b": "Wi-Fi 1" };
const isOpenNet = (n: WifiNetwork) => /open/i.test(n.authentication ?? "") && /none/i.test(n.encryption ?? "none");
const bandOf = (b: { band: string | null; channel: number | null }) => (b.band?.startsWith("2.4") || (b.channel != null && b.channel <= 14) ? "2.4" : b.band?.startsWith("6") ? "6" : "5");

function Bars({ n, className }: { n: number; className?: string }) {
  return (
    <span className={cx("inline-flex items-end gap-[2px]", className)} aria-label={`${n} of 4 bars`}>
      {[1, 2, 3, 4].map((i) => (
        <span key={i} className={cx("w-[3px] rounded-sm", i <= n ? "bg-current" : "bg-line-strong")} style={{ height: 3 + i * 3 }} />
      ))}
    </span>
  );
}

export default function WifiPage() {
  const toast = useToast();
  const now = useTick(5000);
  const status = useAsync(() => api.wifiStatus(), [], 3000);
  const history = useAsync(() => api.wifiHistory(), [], 5000);
  const nets = useAsync(() => api.wifiNetworks(), [], 20_000);
  const profiles = useAsync(() => api.wifiProfiles(), [], 60_000);
  const [tab, setTab] = useState<"map" | "nearby" | "devices" | "saved">("map");
  const [confirmDisconnect, setConfirmDisconnect] = useState(false);
  const [connecting, setConnecting] = useState<string | null>(null);
  const [keyFor, setKeyFor] = useState<string | null>(null);
  const [scan, setScan] = useState(false);
  const [join, setJoin] = useState<WifiNetwork | null>(null);
  const [portalUrl, setPortalUrl] = useState<string | null>(null);

  const st = status.data;
  const iface: WifiInterface | undefined = st?.interfaces.find((i) => i.connected) ?? st?.interfaces[0];
  const q = quality(iface?.rssi ?? null, iface?.signalPercent ?? null);

  const connect = async (profile: string) => {
    setConnecting(profile);
    try {
      await api.wifiConnect(profile);
      toast("success", `Connecting to ${profile}…`);
      setTimeout(() => void status.reload(), 2500);
    } catch (e) {
      toast("error", toOrbitError(e).message);
    } finally {
      setConnecting(null);
    }
  };

  /** Saved networks connect straight away; others ask for a password (or confirm an open one). */
  const tryConnect = (ssid: string) => {
    if (profiles.data?.includes(ssid)) return void connect(ssid);
    const n = nets.data?.networks.find((x) => x.ssid === ssid);
    if (n) setJoin(n);
  };

  // Hotspots that need a sign-in or payment (captive portals): check after each new connection.
  const connectedSsid = iface?.connected ? iface.ssid : null;
  const checkedFor = useRef<string | null>(null);
  const checkPortal = async (auto: boolean) => {
    const r = await api.wifiPortalCheck().catch(() => null);
    if (r?.state === "portal" && r.url) {
      setPortalUrl(r.url);
      if (auto) void api.wifiPortalOpen(r.url).catch(() => {});
    } else setPortalUrl(null);
  };
  useEffect(() => {
    if (!connectedSsid || checkedFor.current === connectedSsid) return;
    checkedFor.current = connectedSsid;
    const t = window.setTimeout(() => void checkPortal(false), 2500);
    return () => window.clearTimeout(t);
  }, [connectedSsid]);

  const samples = history.data ?? [];
  const times = samples.map((s) => s.t);
  const rateMax = niceMax(Math.max(10, ...samples.map((s) => Math.max(s.rx ?? 0, s.tx ?? 0))));

  return (
    <Page>
      <PageHeader
        icon={Wifi}
        title="Wi-Fi"
        description="Connection, signal and networks nearby."
        meta={<UpdatedAt at={status.updatedAt} loading={status.loading} onRefresh={status.reload} />}
        actions={
          <>
            {iface?.connected && (iface.profile || iface.ssid) && <Button icon={KeyRound} onClick={() => setKeyFor(iface.profile || iface.ssid)}>Password & QR</Button>}
            <Button icon={QrCode} onClick={() => setScan(true)}>Scan QR to join</Button>
            {iface?.connected && <Button icon={Unplug} onClick={() => setConfirmDisconnect(true)}>Disconnect</Button>}
          </>
        }
      />
      {portalUrl && (
        <div className="mb-4">
          <Callout tone="medium" icon={Globe} title={`${connectedSsid ?? "This network"} needs you to sign in.`}>
            It may be a paid or login hotspot.{" "}
            <button className="font-medium text-accent underline" onClick={() => void api.wifiPortalOpen(portalUrl)}>
              Open sign-in page
            </button>
          </Callout>
        </div>
      )}

      {status.error && !st ? (
        <ErrorState error={status.error} onRetry={status.reload} />
      ) : !st ? (
        <LoadingBlock rows={6} label="Reading Wi-Fi…" />
      ) : !st.available || !iface ? (
        <Card>
          <EmptyState
            icon={WifiOff}
            title="No Wi-Fi available"
            body={st.reason ?? "Windows didn't report a Wi-Fi adapter."}
            action={<Button icon={RefreshCw} onClick={status.reload}>Check again</Button>}
          />
        </Card>
      ) : (
        <div className="space-y-4">
          <div className="grid gap-4 xl:grid-cols-[minmax(340px,0.9fr)_1.6fr]">
            <Card className="p-5">
              <div className="flex items-start gap-4">
                <div className={cx("grid size-16 shrink-0 place-items-center rounded-2xl border", iface.connected ? "border-accent/30 bg-accent-soft text-accent" : "border-line bg-panel-2 text-fg-subtle")}>
                  {iface.connected ? <Bars n={q.bars} className="h-6 scale-150" /> : <WifiOff className="size-7" aria-hidden />}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="text-xs text-fg-subtle">{iface.connected ? "Connected to" : "Not connected"}</div>
                  <div className="truncate font-display text-[22px] leading-tight font-semibold">{iface.connected ? iface.ssid || "Hidden network" : iface.name}</div>
                  <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                    {iface.connected && <Badge tone={q.tone}>{q.label} signal</Badge>}
                    {iface.radioType && <Badge tone="neutral">{WIFI_GEN[iface.radioType] ?? iface.radioType}</Badge>}
                    {iface.band && <Badge tone="info">{iface.band}</Badge>}
                    {iface.authentication && <Badge tone={/open/i.test(iface.authentication) ? "critical" : "neutral"} icon={/open/i.test(iface.authentication) ? LockOpen : Lock}>{iface.authentication}</Badge>}
                  </div>
                </div>
              </div>
              {iface.connected && (
                <div className="mt-5 grid grid-cols-3 gap-3 border-y border-line py-4">
                  <Metric label="Signal" value={iface.signalPercent != null ? `${iface.signalPercent}%` : "—"} sub={iface.rssi != null ? `${iface.rssi} dBm` : undefined} />
                  <Metric label="Receive rate" value={iface.receiveMbps != null ? num(iface.receiveMbps, 0) : "—"} sub="Mbps link" />
                  <Metric label="Transmit rate" value={iface.transmitMbps != null ? num(iface.transmitMbps, 0) : "—"} sub="Mbps link" />
                </div>
              )}
              <div className="mt-4">
                <KeyValue
                  items={[
                    ["Channel", iface.channel != null ? `${iface.channel} (${iface.band ?? "?"})` : "—"],
                    ["Security", [iface.authentication, iface.cipher].filter(Boolean).join(" · ") || "—"],
                    ["Access point", <span className="font-mono text-xs">{iface.bssid ?? "—"}</span>],
                    ["Adapter", iface.description ?? iface.name],
                    ["State", iface.state],
                  ]}
                />
              </div>
              <p className="mt-3 flex items-center gap-2 text-[11px] text-fg-subtle">
                <Provenance kind="reported" /> Link rate is the radio's negotiated speed, not your internet speed.
              </p>
            </Card>

            <div className="grid gap-4">
              <Card className="p-4">
                <div className="mb-2 flex items-center gap-2 text-[13px] font-semibold"><Signal className="size-4 text-accent" aria-hidden /> Signal strength</div>
                <TaskChart
                  label="Wi-Fi signal strength over the last 10 minutes"
                  times={times}
                  now={now}
                  windowMs={WINDOW_MS}
                  max={100}
                  height={130}
                  gapMs={20_000}
                  topLeft="Signal %"
                  topRight="100%"
                  bottomLeft="10 minutes"
                  series={[{ values: samples.map((s) => s.signal), color: "var(--color-accent)", label: "Signal" }]}
                />
              </Card>
              <Card className="p-4">
                <div className="mb-2 flex items-center gap-2 text-[13px] font-semibold"><Radio className="size-4 text-info" aria-hidden /> Link rate</div>
                <TaskChart
                  label="Wi-Fi receive and transmit link rate over the last 10 minutes"
                  times={times}
                  now={now}
                  windowMs={WINDOW_MS}
                  max={rateMax}
                  height={110}
                  gapMs={20_000}
                  topLeft="Receive (solid) · Transmit (dashed)"
                  topRight={`${rateMax} Mbps`}
                  bottomLeft="10 minutes"
                  series={[
                    { values: samples.map((s) => s.rx), color: "var(--color-info)", label: "Receive" },
                    { values: samples.map((s) => s.tx), color: "var(--color-info)", dashed: true, label: "Transmit" },
                  ]}
                />
              </Card>
            </div>
          </div>

          <Card>
            <CardHeader
              icon={Router}
              title="Networks around you"
             
              actions={<Button size="sm" variant="ghost" icon={RefreshCw} onClick={nets.reload}>Refresh</Button>}
            />
            <div className="px-5 pb-5">
              {nets.data?.locationRequired ? (
                <Callout tone="info" icon={MapPin} title="Windows only lists nearby networks when Location is on">
                  Since Windows 11 24H2, apps can see nearby Wi-Fi only if Location is allowed for desktop apps. ORBIT doesn't use your location.{" "}
                  <button className="text-accent underline" onClick={() => void api.openSystemTool("location")}>Open Location settings</button>
                </Callout>
              ) : nets.error ? (
                <ErrorState error={nets.error} onRetry={nets.reload} compact />
              ) : !nets.data ? (
                <LoadingBlock rows={3} />
              ) : (
                <ChannelChart networks={nets.data.networks} current={iface.bssid} />
              )}
            </div>
          </Card>

          <WalkTest />

          <Card>
            <div className="flex items-center gap-3 px-5 pt-4">
              <Tabs
                value={tab}
                onChange={setTab}
                tabs={[
                  { id: "map", label: "Map", count: nets.data?.networks.length },
                  { id: "nearby", label: "List" },
                  { id: "devices", label: "Devices on this network" },
                  { id: "saved", label: "Saved on this PC", count: profiles.data?.length },
                ]}
              />
              <Button size="sm" variant="ghost" icon={QrCode} className="ml-auto" onClick={() => setScan(true)}>Add by QR code</Button>
            </div>
            <div className="p-3">
              {tab === "map" ? (
                <WifiMap networks={nets.data?.networks ?? []} saved={profiles.data ?? []} currentSsid={iface.connected ? iface.ssid : null} connecting={connecting} onConnect={tryConnect} />
              ) : tab === "nearby" ? (
                <NearbyTable networks={nets.data?.networks ?? []} saved={profiles.data ?? []} currentSsid={iface.connected ? iface.ssid : null} connecting={connecting} onConnect={tryConnect} />
              ) : tab === "devices" ? (
                <LanDevices />
              ) : profiles.error ? (
                <ErrorState error={profiles.error} onRetry={profiles.reload} compact />
              ) : (
                <ul className="divide-y divide-line">
                  {(profiles.data ?? []).map((p) => {
                    const current = iface.connected && (iface.profile === p || iface.ssid === p);
                    const visible = nets.data?.networks.some((n) => n.ssid === p);
                    return (
                      <li key={p} className="flex items-center gap-3 px-2 py-2.5">
                        <Wifi className={cx("size-4", current ? "text-accent" : "text-fg-subtle")} aria-hidden />
                        <span className="min-w-0 flex-1 truncate text-[13px]">{p}</span>
                        {current ? <Badge tone="accent">Connected</Badge> : visible ? <Badge tone="info">In range</Badge> : <span className="text-xs text-fg-subtle">Not in range</span>}
                        <Button size="sm" variant="ghost" icon={KeyRound} onClick={() => setKeyFor(p)} aria-label={`Show password for ${p}`}>Password</Button>
                        {!current && (
                          <Button size="sm" busy={connecting === p} disabled={!!connecting} onClick={() => void connect(p)}>Connect</Button>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          </Card>
        </div>
      )}

      <WifiKeyDialog profile={keyFor} onClose={() => setKeyFor(null)} />
      <JoinDialog
        network={join}
        onClose={() => setJoin(null)}
        onJoined={(ssid, ok) => {
          toast(ok ? "success" : "info", ok ? `Connecting to ${ssid}…` : `Saved ${ssid}. Windows is still connecting.`);
          void profiles.reload();
          setTimeout(() => void status.reload(), 2500);
          checkedFor.current = ssid;
          setTimeout(() => void checkPortal(true), 5000);
        }}
      />
      <WifiScanDialog open={scan} onClose={() => setScan(false)} onJoined={() => (void profiles.reload(), void status.reload())} />
      <ConfirmDialog
        open={confirmDisconnect}
        onClose={() => setConfirmDisconnect(false)}
        danger
        title={`Disconnect from ${iface?.ssid ?? "Wi-Fi"}?`}
        confirmLabel="Disconnect"
        onConfirm={async () => {
          try {
            await api.wifiDisconnect(iface?.name);
            toast("success", "Disconnected. Windows may reconnect automatically if the network is set to.");
            void status.reload();
          } catch (e) {
            toast("error", toOrbitError(e).message);
          }
        }}
      >
        <p>Your internet connection over Wi-Fi stops until you reconnect. Downloads and calls in progress will drop.</p>
      </ConfirmDialog>
    </Page>
  );
}

function Metric({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div>
      <div className="text-[11px] text-fg-subtle">{label}</div>
      <div className="tabular font-display text-xl font-semibold">{value}</div>
      {sub && <div className="text-[11px] text-fg-subtle">{sub}</div>}
    </div>
  );
}

/** Wi-Fi analyzer view: one arc per access point, per band, x = channel, height = signal. */
function ChannelChart({ networks, current }: { networks: WifiNetwork[]; current: string | null }) {
  const aps = networks.flatMap((n) => n.bss.filter((b) => b.channel != null).map((b) => ({ ...b, ssid: n.ssid || "Hidden network", open: isOpenNet(n) })));
  const bands = (["2.4", "5", "6"] as const).filter((b) => b !== "6" || aps.some((a) => bandOf(a) === "6"));
  if (!aps.length) return <EmptyState icon={Router} title="No networks visible" body="Windows hasn't reported any nearby access points yet. It scans every minute or so." />;
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      {bands.map((band) => (
        <BandChart key={band} band={band} aps={aps.filter((a) => bandOf(a) === band)} current={current} />
      ))}
    </div>
  );
}

const PALETTE = ["var(--color-accent)", "var(--color-info)", "var(--color-violet)", "var(--color-medium)", "var(--color-high)", "#2dd4bf", "#f472b6", "#a3e635"];

const CH5 = [36, 40, 44, 48, 52, 56, 60, 64, 100, 104, 108, 112, 116, 120, 124, 128, 132, 136, 140, 144, 149, 153, 157, 161, 165, 169, 173, 177];

function BandChart({ band, aps, current }: { band: "2.4" | "5" | "6"; aps: (WifiNetwork["bss"][number] & { ssid: string; open: boolean })[]; current: string | null }) {
  // 2.4 GHz: channels are 5 MHz apart and a 20 MHz signal spans about ±2 channels.
  // 5 GHz: only the real channels are drawn, evenly spaced (like Wi-Fi analyzer apps); a 40 MHz arc spans ±1 slot.
  const W = 600;
  const H = 150;
  const axis =
    band === "2.4"
      ? { pos: (ch: number) => ch, lo: -1, hi: 15, span: 2, ticks: [1, 3, 5, 7, 9, 11, 13] }
      : band === "5"
        ? {
            pos: (ch: number) => {
              const i = CH5.findIndex((c) => c >= ch);
              return i < 0 ? CH5.length - 1 : i;
            },
            lo: -1.2,
            hi: CH5.length + 0.2,
            span: 1,
            ticks: [36, 44, 52, 60, 100, 116, 132, 149, 165],
          }
        : { pos: (ch: number) => ch, lo: -3, hi: 237, span: 8, ticks: [1, 37, 69, 101, 133, 165, 197, 229] };
  const x = (ch: number, offset = 0) => ((axis.pos(ch) + offset - axis.lo) / (axis.hi - axis.lo)) * W;
  const y = (pct: number) => H - (pct / 100) * (H - 14);
  const span = axis.span;
  const ticks = axis.ticks;
  const colorFor = useMemo(() => {
    const ssids = [...new Set(aps.map((a) => a.ssid))];
    return (s: string) => PALETTE[ssids.indexOf(s) % PALETTE.length];
  }, [aps]);
  return (
    <div>
      <div className="mb-1.5 flex items-center justify-between text-xs">
        <span className="font-semibold">{band} GHz</span>
        <span className="text-fg-subtle">{aps.length} access point{aps.length === 1 ? "" : "s"}</span>
      </div>
      <figure className="rounded-lg border border-line bg-bg-sunken p-2" aria-label={`${band} GHz channels`}>
        <svg viewBox={`0 0 ${W} ${H + 18}`} className="block w-full" role="img">
          {[25, 50, 75, 100].map((p) => (
            <line key={p} x1={0} x2={W} y1={y(p)} y2={y(p)} stroke="var(--color-line)" strokeDasharray="3 4" />
          ))}
          {aps.length === 0 && (
            <text x={W / 2} y={H / 2} textAnchor="middle" className="fill-fg-subtle text-[13px]">No access points on this band</text>
          )}
          {aps
            .slice()
            .sort((a, b) => (a.signalPercent ?? 0) - (b.signalPercent ?? 0))
            .map((a) => {
              const c = colorFor(a.ssid);
              const mine = a.bssid === current;
              const x0 = x(a.channel!, -span);
              const x1 = x(a.channel!, span);
              const top = y(a.signalPercent ?? 0);
              const d = `M${x0},${H} C${x0 + (x1 - x0) * 0.15},${top} ${x1 - (x1 - x0) * 0.15},${top} ${x1},${H}`;
              return (
                <g key={a.bssid}>
                  <title>{`${a.ssid}: channel ${a.channel}, ${a.signalPercent ?? "?"}%${a.open ? ", open (no password)" : ""}`}</title>
                  <path d={d} fill={c} fillOpacity={mine ? 0.22 : 0.09} stroke={c} strokeWidth={mine ? 2.5 : 1.4} />
                  <text x={Math.min(W - 60, Math.max(60, x(a.channel!)))} y={Math.max(11, top - 4)} textAnchor="middle" className="text-[11px] font-medium" fill={c}>
                    {a.ssid.length > 16 ? a.ssid.slice(0, 15) + "…" : a.ssid}
                  </text>
                </g>
              );
            })}
          <line x1={0} x2={W} y1={H} y2={H} stroke="var(--color-line-strong)" />
          {ticks.map((t) => (
            <text key={t} x={x(t)} y={H + 14} textAnchor="middle" className="fill-fg-subtle text-[10px]">{t}</text>
          ))}
        </svg>
      </figure>
    </div>
  );
}

const TONE_VAR = { accent: "var(--color-accent)", info: "var(--color-info)", medium: "var(--color-medium)", critical: "var(--color-critical)" } as const;

function NearbyTable({
  networks,
  saved,
  currentSsid,
  connecting,
  onConnect,
}: {
  networks: WifiNetwork[];
  saved: string[];
  currentSsid: string | null;
  connecting: string | null;
  onConnect: (profile: string) => void;
}) {
  // Stable order: connected first, then by bar count (not raw %, which jitters), then name.
  const rows = networks
    .map((n) => {
      const best = n.bss.reduce((m, b) => Math.max(m, b.signalPercent ?? 0), 0);
      return { n, best, q: quality(null, best), current: !!n.ssid && n.ssid === currentSsid };
    })
    .sort((a, b) => Number(b.current) - Number(a.current) || b.q.bars - a.q.bars || (a.n.ssid || "~").localeCompare(b.n.ssid || "~"));
  if (!rows.length) return <EmptyState icon={Router} title="No networks visible" />;
  return (
    <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2 2xl:grid-cols-3">
      {rows.map(({ n, best, q, current }) => {
        const name = n.ssid || "Hidden network";
        const canConnect = !!n.ssid && !current;
        const isSaved = !!n.ssid && saved.includes(n.ssid);
        const topBss = n.bss.reduce<(typeof n.bss)[number] | null>((m, b) => ((b.signalPercent ?? 0) > (m?.signalPercent ?? -1) ? b : m), null);
        const dist = estimateDistance(best, topBss ? bandOf(topBss) : "2.4");
        const bands = [...new Set(n.bss.map((b) => bandOf(b)))].sort();
        const open = isOpenNet(n);
        const color = TONE_VAR[q.tone];
        return (
          <li
            key={n.ssid || n.bss[0]?.bssid}
            className={cx("flex items-center gap-3 rounded-xl border px-3 py-2.5 transition-colors", current ? "border-accent/50 bg-accent-soft/40" : "border-line bg-bg-sunken hover:border-line-strong")}
            title={`${name} · ${best}% · ${n.authentication ?? "?"} · ${n.bss.length} access point${n.bss.length === 1 ? "" : "s"}`}
          >
            <WifiGlyph level={q.bars} color={color} size={36} locked={!open} />
            <div className="min-w-0 flex-1">
              <div className={cx("truncate text-[13.5px] font-medium", !n.ssid && "text-fg-subtle italic")}>{name}</div>
              <div className="mt-0.5 flex items-center gap-1.5">
                <span className="tabular text-xs font-semibold" style={{ color }}>
                  {best}%
                </span>
                {bands.map((b) => (
                  <span key={b} className="rounded border border-line-strong px-1 text-[10px] text-fg-muted">
                    {b} GHz
                  </span>
                ))}
                {open && <span className="rounded bg-critical-soft px-1 text-[10px] font-medium text-critical">Open</span>}
                <span className="tabular text-[10.5px] text-fg-subtle" title="Estimated from signal strength">~{fmtMetres(dist.m)}</span>
              </div>
            </div>
            {current ? (
              <Badge tone="accent">Connected</Badge>
            ) : canConnect ? (
              <Button size="sm" variant={isSaved ? "secondary" : "ghost"} busy={connecting === n.ssid} disabled={!!connecting} onClick={() => onConnect(n.ssid)}>
                {isSaved || open ? "Connect" : "Join"}
              </Button>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}
