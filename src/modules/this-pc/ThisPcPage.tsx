import { Copy, Cpu, HardDrive, Laptop, MemoryStick, Monitor, MonitorCog, Network, RefreshCw } from "lucide-react";
import type { ReactNode } from "react";
import { api } from "@/shared/api";
import { Donut, PALETTE } from "@/shared/InteractiveCharts";
import { formatBytes, formatDateTime } from "@/shared/format";
import { useAsync } from "@/shared/hooks";
import { useToast } from "@/shared/overlays";
import { Page } from "@/shared/Page";
import type { DeviceSpecs } from "@/shared/types";
import { Badge, Button, Card, CardHeader, ErrorState, LoadingBlock, PageHeader, UpdatedAt, cx } from "@/shared/ui";

const ghz = (mhz: number) => (mhz ? `${(mhz / 1000).toFixed(2)} GHz` : "-");
const cache = (kb: number) => (kb >= 1024 ? `${(kb / 1024).toFixed(kb % 1024 ? 1 : 0)} MB` : kb ? `${kb} KB` : "-");
const gb = (b: number) => formatBytes(b, b >= 1024 ** 4 ? 2 : 0);

function Spec({ label, value, hint }: { label: string; value: ReactNode; hint?: ReactNode }) {
  return (
    <div className="flex items-baseline gap-3 border-b border-line/50 py-2 text-[13px] last:border-0">
      <span className="w-40 shrink-0 text-fg-muted">{label}</span>
      <span className="selectable min-w-0 flex-1 font-medium break-words">{value || <span className="font-normal text-fg-subtle">Not reported</span>}</span>
      {hint && <span className="text-xs text-fg-subtle">{hint}</span>}
    </div>
  );
}

/** Plain-text spec sheet for the clipboard. */
function specText(s: DeviceSpecs): string {
  const lines = [
    `${s.system.manufacturer} ${s.system.family ?? s.system.model} (${s.system.model})`,
    `Computer name: ${s.computerName}`,
    `Processor: ${s.cpu.name} - ${s.cpu.cores} cores / ${s.cpu.threads} threads, base ${ghz(s.cpu.baseMhz)}, L2 ${cache(s.cpu.l2KB)}, L3 ${cache(s.cpu.l3KB)}`,
    `Memory: ${gb(s.memory.totalBytes)} total${s.memory.slots ? `, ${s.memory.modules.length} of ${s.memory.slots} slots used` : ""}`,
    ...s.memory.modules.map((m) => `  ${m.slot}: ${gb(m.sizeBytes)} ${m.type ?? ""} ${m.speedMTs ? `${m.speedMTs} MT/s` : ""} ${m.manufacturer} ${m.partNumber}`.replace(/\s+/g, " ")),
    ...s.gpus.map((g) => `Graphics: ${g.name}${g.vramBytes ? ` (${gb(g.vramBytes)})` : ""}, driver ${g.driverVersion}`),
    ...s.storage.map((d) => `Storage: ${d.name} - ${gb(d.sizeBytes)} ${d.media} ${d.bus}, ${d.health}`),
    ...s.displays.map((d) => `Display: ${d.width}x${d.height} @ ${d.refreshHz} Hz${d.sizeInches ? `, ${d.sizeInches}"` : ""}`),
    `OS: ${s.os.name} ${s.os.displayVersion ?? ""} (build ${s.os.build}, ${s.os.architecture})`,
    `BIOS: ${s.bios.vendor} ${s.bios.version}${s.bios.date ? ` (${s.bios.date})` : ""}`,
  ];
  return lines.join("\n");
}

export default function ThisPcPage() {
  const specs = useAsync(() => api.specs(), []);
  const toast = useToast();
  const s = specs.data;

  const copy = async () => {
    if (!s) return;
    await navigator.clipboard.writeText(specText(s));
    toast("success", "Specs copied to the clipboard.");
  };

  return (
    <Page>
      <PageHeader
        icon={Cpu}
        title="This PC"
        description="Hardware inside this PC."
        meta={<UpdatedAt at={specs.updatedAt} loading={specs.loading} />}
        actions={
          <>
            <Button size="sm" icon={Copy} onClick={copy} disabled={!s}>
              Copy specs
            </Button>
            <Button size="sm" variant="ghost" icon={RefreshCw} onClick={() => api.specs(true).then(() => specs.reload())}>
              Re-read
            </Button>
          </>
        }
      />
      {specs.error && !s ? (
        <ErrorState error={specs.error} onRetry={specs.reload} />
      ) : !s ? (
        <LoadingBlock label="Reading hardware (this takes a few seconds the first time)" rows={6} />
      ) : (
        <div className="space-y-4">
          {/* Hero */}
          <Card className="relative overflow-hidden p-6">
            <div aria-hidden className="pointer-events-none absolute -top-24 -right-10 size-72 rounded-full bg-info/10 blur-3xl" />
            <div className="relative flex flex-wrap items-center gap-6">
              <div className="grid size-20 place-items-center rounded-2xl border border-line-strong bg-[linear-gradient(160deg,var(--color-panel-2),var(--color-bg-sunken))]">
                <Laptop className="size-10 text-info" aria-hidden />
              </div>
              <div className="min-w-0 flex-1">
                <div className="text-xs tracking-wide text-fg-subtle uppercase">{s.system.manufacturer}</div>
                <div className="font-display text-2xl font-semibold">{s.system.family ?? s.system.model}</div>
                <div className="mt-1 text-[13px] text-fg-muted">
                  {s.computerName} · {s.system.type ?? "PC"} · Model {s.system.model}
                </div>
              </div>
              <div className="grid grid-cols-2 gap-x-8 gap-y-3 text-[13px] sm:grid-cols-4">
                <Hero label="Processor" value={`${s.cpu.cores} cores`} sub={`${s.cpu.threads} threads`} />
                <Hero label="Memory" value={gb(s.memory.totalBytes)} sub={s.memory.modules[0]?.type ?? ""} />
                <Hero label="Storage" value={gb(s.storage.reduce((a, d) => a + d.sizeBytes, 0))} sub={s.storage.map((d) => d.media).join(" + ")} />
                <Hero label="Graphics" value={s.gpus[0] ? (s.gpus[0].vramBytes ? gb(s.gpus[0].vramBytes) : "Shared") : "-"} sub={s.gpus[0]?.vendor.replace(/ Corporation$/, "") ?? ""} />
              </div>
            </div>
          </Card>

          <div className="grid gap-4 xl:grid-cols-2">
            <Card>
              <CardHeader icon={Cpu} title="Processor" subtitle={s.cpu.name} />
              <div className="px-5 pb-4">
                <CoreGrid cores={s.cpu.cores} threads={s.cpu.threads} />
                <Spec label="Cores / threads" value={`${s.cpu.cores} cores, ${s.cpu.threads} logical processors`} />
                <Spec label="Base speed" value={ghz(s.cpu.baseMhz)} hint={s.cpu.currentMhz ? `now ${ghz(s.cpu.currentMhz)}` : undefined} />
                <Spec label="Cache" value={`L2 ${cache(s.cpu.l2KB)} · L3 ${cache(s.cpu.l3KB)}`} />
                <Spec label="Architecture" value={`${s.cpu.architecture}${s.cpu.socket ? ` · socket ${s.cpu.socket}` : ""}`} />
                <Spec label="Virtualization" value={s.cpu.virtualization == null ? (s.system.hypervisor ? "In use (a hypervisor is running)" : "Not reported") : s.cpu.virtualization ? "Enabled in firmware" : s.system.hypervisor ? "In use (a hypervisor is running)" : "Disabled in firmware"} />
                <Spec label="Identifier" value={s.cpu.identifier} />
              </div>
            </Card>

            <Card>
              <CardHeader icon={MemoryStick} title="Memory" subtitle={`${gb(s.memory.totalBytes)} installed${s.memory.slots ? ` · ${s.memory.modules.length} of ${s.memory.slots} slots used` : ""}${s.memory.maxBytes ? ` · up to ${gb(s.memory.maxBytes)}` : ""}`} />
              <div className="space-y-2 px-5 pb-5">
                {s.memory.modules.map((m, i) => (
                  <div key={i} className="flex items-center gap-3 rounded-lg border border-line bg-bg-sunken/50 px-3 py-2.5">
                    <RamStick color={PALETTE[i % PALETTE.length]} />
                    <div className="min-w-0 flex-1">
                      <div className="text-[13px] font-medium">
                        {gb(m.sizeBytes)} {m.type ?? ""} {m.formFactor ? `· ${m.formFactor}` : ""}
                      </div>
                      <div className="truncate text-xs text-fg-subtle">
                        {m.slot} · {m.manufacturer || "Unknown maker"} {m.partNumber}
                      </div>
                    </div>
                    <div className="tabular text-right text-[13px]">
                      {m.speedMTs ? `${m.speedMTs} MT/s` : "-"}
                      {m.configuredMTs && m.configuredMTs !== m.speedMTs ? <div className="text-xs text-fg-subtle">runs at {m.configuredMTs}</div> : null}
                    </div>
                  </div>
                ))}
                {s.memory.slots && s.memory.slots > s.memory.modules.length && (
                  <div className="rounded-lg border border-dashed border-line px-3 py-2.5 text-xs text-fg-subtle">
                    {s.memory.slots - s.memory.modules.length} empty slot{s.memory.slots - s.memory.modules.length === 1 ? "" : "s"}
                  </div>
                )}
                {s.memory.modules.length === 0 && <div className="text-[13px] text-fg-subtle">Windows didn't list the memory modules.</div>}
              </div>
            </Card>

            <Card>
              <CardHeader icon={MonitorCog} title="Graphics" subtitle={`${s.gpus.length} adapter${s.gpus.length === 1 ? "" : "s"}`} />
              <div className="px-5 pb-4">
                {s.gpus.map((g, i) => (
                  <div key={i} className={cx(i > 0 && "mt-3 border-t border-line pt-3")}>
                    <div className="mb-1 text-[13px] font-semibold">{g.name}</div>
                    <Spec label="Video memory" value={g.vramBytes ? gb(g.vramBytes) : "Shared with system memory"} />
                    <Spec label="Driver" value={`${g.driverVersion}${g.driverDate ? ` (${g.driverDate})` : ""}`} />
                    {g.width > 0 && <Spec label="Current mode" value={`${g.width} × ${g.height} at ${g.refreshHz} Hz`} />}
                  </div>
                ))}
              </div>
            </Card>

            <Card>
              <CardHeader icon={HardDrive} title="Storage" subtitle={`${s.storage.length} drive${s.storage.length === 1 ? "" : "s"}`} />
              <div className="space-y-3 px-5 pb-5">
                {s.storage.map((d, i) => (
                  <div key={i} className="flex items-center gap-3">
                    <Badge tone={d.media === "SSD" ? "info" : "neutral"}>{d.media}</Badge>
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-[13px] font-medium">{d.name}</div>
                      <div className="text-xs text-fg-subtle">
                        {gb(d.sizeBytes)} · {d.bus}
                        {d.firmware ? ` · firmware ${d.firmware}` : ""}
                      </div>
                    </div>
                    <Badge tone={/healthy/i.test(d.health) ? "accent" : "critical"}>{d.health || "Unknown"}</Badge>
                  </div>
                ))}
                {s.volumes.length > 0 && (
                  <div className="flex flex-wrap gap-4 border-t border-line pt-4">
                    {s.volumes.map((v) => (
                      <div key={v.letter} className="flex items-center gap-3">
                        <Donut
                          size={86}
                          thickness={10}
                          label={`Drive ${v.letter}: usage`}
                          format={(b) => formatBytes(b)}
                          segments={[
                            { key: "used", label: "Used", value: v.sizeBytes - v.freeBytes, color: v.freeBytes / v.sizeBytes < 0.1 ? "var(--orbit-critical)" : "var(--orbit-info)" },
                            { key: "free", label: "Free", value: v.freeBytes, color: "var(--orbit-line-strong)" },
                          ]}
                          center={<span className="font-display text-sm font-semibold">{v.letter}:</span>}
                        />
                        <div className="text-xs">
                          <div className="text-[13px] font-medium">{v.label || (v.type === "Removable" ? "Removable" : "Local disk")}</div>
                          <div className="text-fg-subtle">{formatBytes(v.freeBytes)} free of {formatBytes(v.sizeBytes)}</div>
                          <div className="text-fg-subtle">{v.fs}</div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </Card>

            <Card>
              <CardHeader icon={Monitor} title="Displays" />
              <div className="px-5 pb-4">
                {s.displays.map((d, i) => (
                  <div key={i} className={cx(i > 0 && "mt-3 border-t border-line pt-3")}>
                    <div className="mb-1 text-[13px] font-semibold">
                      {d.internal ? "Built-in display" : d.label} {d.sizeInches ? <span className="font-normal text-fg-muted">· {d.sizeInches}"</span> : null}
                    </div>
                    <Spec label="Resolution" value={`${d.width} × ${d.height}`} hint={`scale ${Math.round(d.scale * 100)}%`} />
                    <Spec label="Refresh rate" value={d.refreshHz ? `${d.refreshHz} Hz` : null} />
                    {d.sizeInches && <Spec label="Pixel density" value={`${Math.round(Math.hypot(d.width, d.height) / d.sizeInches)} PPI`} />}
                    {d.year && <Spec label="Panel made" value={String(d.year)} />}
                  </div>
                ))}
              </div>
            </Card>

            <Card>
              <CardHeader icon={Network} title="Network adapters" />
              <div className="px-5 pb-4">
                {s.network.map((n, i) => (
                  <Spec key={i} label={n.name} value={n.description} hint={n.status === "Up" ? n.linkSpeed : n.status} />
                ))}
              </div>
            </Card>

            <Card className="xl:col-span-2">
              <CardHeader icon={Laptop} title="System and firmware" />
              <div className="grid gap-x-8 px-5 pb-4 md:grid-cols-2">
                <div>
                  <Spec label="Windows" value={`${s.os.name}${s.os.displayVersion ? ` ${s.os.displayVersion}` : ""}`} />
                  <Spec label="Build" value={`${s.os.build} · ${s.os.architecture}`} />
                  <Spec label="Installed" value={formatDateTime(s.os.installedAt)} />
                  <Spec label="Last started" value={formatDateTime(s.os.bootAt)} />
                </div>
                <div>
                  <Spec label="Motherboard" value={`${s.board.manufacturer} ${s.board.product}`} />
                  <Spec label="BIOS / UEFI" value={`${s.bios.vendor} ${s.bios.version}`} hint={s.bios.date ?? undefined} />
                  <Spec label="System model" value={s.system.model} />
                  <Spec label="Virtual machine host" value={s.system.hypervisor ? "Hypervisor present" : "No"} />
                </div>
              </div>
            </Card>
          </div>
        </div>
      )}
    </Page>
  );
}

function Hero({ label, value, sub }: { label: string; value: string; sub: string }) {
  return (
    <div>
      <div className="text-xs text-fg-muted">{label}</div>
      <div className="tabular font-display text-lg font-semibold">{value}</div>
      <div className="max-w-[140px] truncate text-[11px] text-fg-subtle">{sub || " "}</div>
    </div>
  );
}

/** One tile per core, split into its hardware threads. */
function CoreGrid({ cores, threads }: { cores: number; threads: number }) {
  const per = Math.max(1, Math.round(threads / Math.max(1, cores)));
  return (
    <div className="mb-3 grid gap-1.5" style={{ gridTemplateColumns: `repeat(${Math.min(cores, 8)}, minmax(0, 1fr))` }} aria-label={`${cores} cores, ${threads} threads`}>
      {Array.from({ length: cores }, (_, c) => (
        <div key={c} className="rounded-md border border-info/30 bg-info-soft p-1.5">
          <div className="mb-1 text-center text-[10px] text-fg-subtle">Core {c + 1}</div>
          <div className="flex gap-1">
            {Array.from({ length: per }, (_, t) => (
              <div key={t} className="h-3 flex-1 rounded-sm bg-info/60" style={{ animation: `orbit-core 2.4s ${(c * per + t) * 0.15}s ease-in-out infinite` }} />
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

function RamStick({ color }: { color: string }) {
  return (
    <svg width="46" height="22" viewBox="0 0 46 22" aria-hidden>
      <rect x="1" y="2" width="44" height="14" rx="2" fill="var(--orbit-panel-2)" stroke={color} />
      {[5, 14, 23, 32].map((x) => (
        <rect key={x} x={x} y="5" width="7" height="8" rx="1" fill={color} opacity="0.7" />
      ))}
      {Array.from({ length: 10 }, (_, i) => (
        <rect key={i} x={3 + i * 4.2} y="16" width="2.4" height="4" fill="#d4a72c" />
      ))}
    </svg>
  );
}
