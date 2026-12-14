import { Bell, Database, Download, FileUp, RefreshCw, RotateCw, ExternalLink, FolderOpen, Info, Lock, MapPin, Monitor, ShieldAlert, Settings as SettingsIcon, ShieldCheck, SlidersHorizontal, Trash2 } from "lucide-react";
import { Credits } from "@/shared/Credits";
import { useState, type ReactNode } from "react";
import { Wordmark, OrbitMark } from "@/app-shell/Logo";
import { useNav } from "@/app-shell/router";
import { useSettings } from "@/app-shell/settings";
import { api } from "@/shared/api";
import { formatBytes } from "@/shared/format";
import { useAsync } from "@/shared/hooks";
import { toOrbitError } from "@/shared/ipc";
import { ConfirmDialog, useToast } from "@/shared/overlays";
import { Page } from "@/shared/Page";
import { ADMIN_UNLOCKS, AdminButton, StandardRightsButton } from "@/shared/Elevation";
import { Badge, Button, CapabilityBadge, Card, CardHeader, ErrorState, KeyValue, LoadingBlock, PageHeader, Select, TextInput, Toggle, cx } from "@/shared/ui";

type Section = "general" | "monitoring" | "notifications" | "permissions" | "privacy" | "updates" | "about";
const SECTIONS: { id: Section; label: string; icon: typeof Monitor }[] = [
  { id: "general", label: "General", icon: Monitor },
  { id: "monitoring", label: "Monitoring", icon: SlidersHorizontal },
  { id: "notifications", label: "Notifications", icon: Bell },
  { id: "permissions", label: "Permission Center", icon: ShieldCheck },
  { id: "privacy", label: "Privacy & data", icon: Database },
  { id: "updates", label: "Updates", icon: Download },
  { id: "about", label: "About", icon: Info },
];

export default function SettingsPage() {
  const { param, go } = useNav();
  const section = (SECTIONS.some((s) => s.id === param) ? param : "general") as Section;
  return (
    <Page>
      <PageHeader icon={SettingsIcon} title="Settings" description="Preferences and data." />
      <div className="grid grid-cols-[220px_1fr] gap-6">
        <nav className="space-y-0.5" aria-label="Settings sections">
          {SECTIONS.map((s) => (
            <button
              key={s.id}
              onClick={() => go("settings", s.id)}
              aria-current={section === s.id ? "page" : undefined}
              className={cx("flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-[13px]", section === s.id ? "bg-accent-soft font-medium text-fg" : "text-fg-muted hover:bg-panel-2 hover:text-fg")}
            >
              <s.icon className={cx("size-4", section === s.id && "text-accent")} aria-hidden />
              {s.label}
            </button>
          ))}
        </nav>
        <div className="max-w-3xl space-y-4">
          {section === "general" && <General />}
          {section === "monitoring" && <Monitoring />}
          {section === "notifications" && <Notifications />}
          {section === "permissions" && <Permissions />}
          {section === "privacy" && <Privacy />}
          {section === "updates" && <Updates />}
          {section === "about" && <About />}
        </div>
      </div>
    </Page>
  );
}

function useSetter() {
  const { get, set } = useSettings();
  const toast = useToast();
  const save = (key: string, value: unknown) => set(key, value).catch((e) => toast("error", toOrbitError(e).message));
  return { get, save };
}

function Row({ label, description, children }: { label: string; description?: string; children: ReactNode }) {
  return (
    <div className="flex items-center gap-6 border-b border-line/60 px-5 py-3.5 last:border-0">
      <div className="min-w-0 flex-1">
        <div className="text-[13px] font-medium">{label}</div>
        {description && <div className="mt-0.5 text-xs text-fg-muted">{description}</div>}
      </div>
      <div className="shrink-0">{children}</div>
    </div>
  );
}

function NumberField({ k, min, max, unit }: { k: string; min: number; max: number; unit: string }) {
  const { get, save } = useSetter();
  const [v, setV] = useState(String(get<number>(k, min)));
  const commit = () => {
    const n = Math.round(Number(v));
    if (Number.isFinite(n) && n >= min && n <= max) void save(k, n);
    else setV(String(get<number>(k, min)));
  };
  return (
    <span className="flex items-center gap-2 text-xs text-fg-muted">
      <TextInput value={v} onChange={(e) => setV(e.target.value.replace(/\D/g, ""))} onBlur={commit} onKeyDown={(e) => e.key === "Enter" && commit()} className="w-20 text-right" aria-label={k} />
      {unit}
    </span>
  );
}

const FONTS: { id: string; label: string; note: string; display: string; text: string }[] = [
  { id: "orbit", label: "ORBIT", note: "Space Grotesk headings, Manrope text", display: '"Space Grotesk Variable"', text: '"Manrope Variable"' },
  { id: "windows", label: "Windows", note: "Segoe UI, like the rest of Windows", display: '"Segoe UI Variable Display", "Segoe UI"', text: '"Segoe UI Variable Text", "Segoe UI"' },
  { id: "grotesk", label: "Grotesk", note: "Space Grotesk everywhere", display: '"Space Grotesk Variable"', text: '"Space Grotesk Variable"' },
  { id: "technical", label: "Technical", note: "Monospaced text for a terminal feel", display: '"Space Grotesk Variable"', text: '"JetBrains Mono Variable"' },
];

function FontPicker() {
  const { get, save } = useSetter();
  const current = get("general.font", "orbit");
  return (
    <div className="border-b border-line/60 px-5 py-4">
      <div className="text-[13px] font-medium">Font style</div>
      <div className="mt-0.5 text-xs text-fg-muted">All fonts are bundled with ORBIT and work offline.</div>
      <div role="radiogroup" aria-label="Font style" className="mt-3 grid grid-cols-2 gap-2.5">
        {FONTS.map((f) => (
          <button
            key={f.id}
            role="radio"
            aria-checked={current === f.id}
            onClick={() => void save("general.font", f.id)}
            className={cx("rounded-lg border p-3.5 text-left transition-colors", current === f.id ? "border-accent/60 bg-accent-soft" : "border-line hover:border-line-strong")}
          >
            <div className="flex items-baseline justify-between gap-2">
              <span className="text-[22px] leading-none font-semibold" style={{ fontFamily: f.display }}>Aa 42%</span>
              <span className="text-xs font-medium text-fg-muted">{f.label}</span>
            </div>
            <div className="mt-2 text-xs text-fg-muted" style={{ fontFamily: f.text }}>{f.note}</div>
          </button>
        ))}
      </div>
    </div>
  );
}

function General() {
  const { get, save } = useSetter();
  return (
    <Card>
      <CardHeader title="General" />
      <FontPicker />
      <Row label="Theme">
        <Select hideLabel label="Theme" value={get("general.theme", "dark")} onChange={(e) => void save("general.theme", e.target.value)}>
          <option value="dark">Dark</option>
          <option value="light">Light</option>
          <option value="system">System</option>
        </Select>
      </Row>
      <Row label="Start ORBIT when I sign in"  description="Applies to the installed app only.">
        <Toggle hideLabel label="Start at sign-in" checked={get("general.launchAtStartup", false)} onChange={(v) => void save("general.launchAtStartup", v)} />
      </Row>
      <Row label="Keep running in the background" description="Stay in the tray when closed.">
        <Toggle hideLabel label="Run in background" checked={get("general.runInBackground", true)} onChange={(v) => void save("general.runInBackground", v)} />
      </Row>
      <Row label="Show welcome tour again">
        <Button size="sm" onClick={() => void save("general.onboarded", false)}>Reset</Button>
      </Row>
    </Card>
  );
}

function Monitoring() {
  const { get, save } = useSetter();
  return (
    <>
      <Card>
        <CardHeader title="Network" />
        <Row label="Connection refresh interval">
          <NumberField k="network.refreshSecs" min={2} max={300} unit="seconds" />
        </Row>
        <Row label="Record connection history">
          <Toggle hideLabel label="Record connection history" checked={get("network.historyEnabled", true)} onChange={(v) => void save("network.historyEnabled", v)} />
        </Row>
        <Row label="Look up host names" description="Reverse DNS lookups.">
          <Toggle hideLabel label="Reverse DNS" checked={get("network.resolveHostnames", true)} onChange={(v) => void save("network.resolveHostnames", v)} />
        </Row>
      </Card>
      <Card>
        <CardHeader title="USB and battery" />
        <Row label="Watch for USB changes">
          <Toggle hideLabel label="Watch USB" checked={get("usb.watchEnabled", true)} onChange={(v) => void save("usb.watchEnabled", v)} />
        </Row>
        <Row label="Battery sample interval"  description="How often the battery is recorded for history.">
          <NumberField k="battery.sampleSecs" min={15} max={3600} unit="seconds" />
        </Row>
      </Card>
      <Card>
        <CardHeader title="Machine health" />
        <Row label="Warn when the PC is hotter than">
          <NumberField k="health.tempAlertC" min={60} max={105} unit="°C" />
        </Row>
        <Row label="Automatic network check" description="0 = off.">
          <NumberField k="diagnostics.autoCheckMins" min={0} max={240} unit="minutes" />
        </Row>
      </Card>
      <Card>
        <CardHeader title="Network Troubleshooter" />
        <Row label="Public test targets" description="Comma-separated.">
          <TextInput
            defaultValue={get<string[]>("diagnostics.publicTargets", ["1.1.1.1", "8.8.8.8"]).join(", ")}
            onBlur={(e) => {
              const list = e.target.value.split(",").map((s) => s.trim()).filter(Boolean);
              if (list.length && list.length <= 5) void save("diagnostics.publicTargets", list);
            }}
            className="w-56"
            aria-label="Public test targets"
          />
        </Row>
        <Row label="DNS test domain">
          <TextInput defaultValue={get("diagnostics.dnsTestDomain", "example.com")} onBlur={(e) => e.target.value.trim() && void save("diagnostics.dnsTestDomain", e.target.value.trim())} className="w-56" aria-label="DNS test domain" />
        </Row>
      </Card>
    </>
  );
}

function Notifications() {
  const { get, save } = useSetter();
  return (
    <Card>
      <CardHeader title="Notifications" />
      <Row label="When a USB device is plugged in">
        <Select hideLabel label="When a USB device is plugged in" value={get("usb.onInsert", "open")} onChange={(e) => void save("usb.onInsert", e.target.value)}>
          <option value="open">Open ORBIT on the device</option>
          <option value="notify">Show a notification only</option>
          <option value="off">Do nothing</option>
        </Select>
      </Row>
      <Row label="Untrusted or new USB device">
        <Toggle hideLabel label="USB alerts" checked={get("usb.notifyUntrusted", true)} onChange={(v) => void save("usb.notifyUntrusted", v)} />
      </Row>
      <Row label="Battery alerts">
        <Toggle hideLabel label="Battery alerts" checked={get("battery.notify", true)} onChange={(v) => void save("battery.notify", v)} />
      </Row>
      <Row label="Low battery threshold">
        <NumberField k="battery.lowPercent" min={5} max={50} unit="%" />
      </Row>
      <Row label="High temperature threshold">
        <NumberField k="battery.highTempC" min={30} max={70} unit="°C" />
      </Row>
    </Card>
  );
}

function Permissions() {
  const caps = useAsync(() => api.capabilities(), []);
  const perms = useAsync(() => api.permissions(), [], 15_000);
  const { go } = useNav();
  const groups = new Map<string, NonNullable<typeof caps.data>>();
  for (const c of caps.data ?? []) groups.set(c.module, [...(groups.get(c.module) ?? []), c]);
  const p = perms.data;
  const MODULE_NAME: Record<string, string> = { devmon: "Local Development", vuln: "Software", wifi: "Wi-Fi", programs: "Running Programs", diagnostics: "Network Troubleshooter" };
  return (
    <>
      <Card className={cx("p-5", p?.elevated && "border-high/40")}>
        <div className="flex items-start gap-4">
          <div className={cx("grid size-11 shrink-0 place-items-center rounded-xl", p?.elevated ? "bg-high/15 text-high" : "bg-accent-soft text-accent")}>
            {p?.elevated ? <ShieldAlert className="size-5" aria-hidden /> : <ShieldCheck className="size-5" aria-hidden />}
          </div>
          <div className="min-w-0 flex-1">
            <div className="text-[15px] font-semibold">{!p ? "Checking…" : p.elevated ? "Running as administrator" : "Running with standard user rights"}</div>
            <p className="mt-1 text-xs text-fg-muted">
              {p?.elevated
                ? "ORBIT can see everything below and run fixes without extra prompts. It still asks before every change. Return to standard rights when you're done."
                : "ORBIT works without administrator rights. A few things need them; restart as administrator to unlock them. Windows asks you to approve, and ORBIT never elevates on its own."}
            </p>
            {!p?.elevated && (
              <ul className="mt-2 grid gap-x-6 gap-y-0.5 text-xs text-fg-muted sm:grid-cols-2">
                {ADMIN_UNLOCKS.map((u) => (
                  <li key={u} className="flex items-start gap-1.5"><Lock className="mt-0.5 size-3 shrink-0 text-fg-subtle" aria-hidden />{u}</li>
                ))}
              </ul>
            )}
          </div>
          <div className="shrink-0">{p && (p.elevated ? <StandardRightsButton packaged={p.packaged} /> : <AdminButton variant="primary" />)}</div>
        </div>
      </Card>

      <Card>
        <CardHeader title="Windows permissions" />
        {perms.error ? (
          <div className="px-5 pb-4"><ErrorState error={perms.error} onRetry={perms.reload} compact /></div>
        ) : (
          <>
            <Row label="Location for desktop apps" description="Needed to list nearby Wi-Fi.">
              <span className="flex items-center gap-2">
                <PermBadge on={p?.location ?? null} />
                <Button size="sm" variant="ghost" icon={MapPin} onClick={() => void api.openSystemTool("location")}>Open</Button>
              </span>
            </Row>
            <Row label="Notifications">
              <span className="flex items-center gap-2">
                <PermBadge on={p?.notifications ?? null} />
                <Button size="sm" variant="ghost" icon={ExternalLink} onClick={() => void api.openSystemTool("notifications")}>Open</Button>
              </span>
            </Row>
            <Row label="Start ORBIT when I sign in">
              <span className="flex items-center gap-2">
                <PermBadge on={p?.startAtLogin ?? null} unknownLabel="Installed app only" />
                <Button size="sm" variant="ghost" onClick={() => go("settings", "general")}>Change</Button>
              </span>
            </Row>
          </>
        )}
      </Card>
      {caps.error ? (
        <ErrorState error={caps.error} onRetry={caps.reload} />
      ) : !caps.data ? (
        <LoadingBlock rows={6} />
      ) : (
        [...groups].map(([module, list]) => (
          <Card key={module}>
            <CardHeader title={MODULE_NAME[module] ?? module[0].toUpperCase() + module.slice(1)} />
            {list.map((c) => (
              <Row key={c.feature} label={c.feature} description={c.detail}>
                <span className="flex items-center gap-2">
                  {c.requiresAdmin && <Badge tone="neutral" icon={Lock}>Admin</Badge>}
                  <CapabilityBadge status={c.status} />
                </span>
              </Row>
            ))}
          </Card>
        ))
      )}
    </>
  );
}

function Privacy() {
  const info = useAsync(() => api.storageInfo(), []);
  const { get, save } = useSetter();
  const toast = useToast();
  const [clearing, setClearing] = useState<{ scope: string; label: string } | null>(null);
  const SCOPES: [string, string][] = [
    ["network", "Connection history"],
    ["usb", "USB devices and events"],
    ["battery", "Battery history"],
    ["screentime", "Screen time"],
    ["rewind", "Rewind"],
    ["lan", "Devices seen on your networks"],
    ["hearing", "Listening history"],
    ["diagnostics", "Network checks"],
    ["logs", "Log bookmarks"],
    ["software", "Software inventory"],
    ["activity", "Activity history"],
    ["all", "Everything above"],
  ];
  return (
    <>
      <Card>
        <CardHeader title="What ORBIT stores" subtitle="Local only." />
        {info.error ? (
          <div className="px-5 pb-5"><ErrorState error={info.error} compact /></div>
        ) : !info.data ? (
          <div className="px-5 pb-5"><LoadingBlock rows={3} /></div>
        ) : (
          <div className="px-5 pb-5">
            <KeyValue
              items={[
                ["Database", <span className="selectable font-mono text-xs break-all">{info.data.dbPath}</span>],
                ["Size", formatBytes(info.data.dbBytes)],
                ["Schema version", info.data.schemaVersion],
              ]}
            />
            <div className="mt-3 grid grid-cols-2 gap-x-6 text-xs">
              {info.data.tables.map((t) => (
                <div key={t.table} className="flex justify-between border-b border-line/50 py-1.5">
                  <span className="text-fg-muted">{t.label}</span>
                  <span className="tabular">{t.rows.toLocaleString()}</span>
                </div>
              ))}
            </div>
            <Button size="sm" variant="ghost" icon={FolderOpen} className="mt-3" onClick={() => api.revealPath(info.data!.dbPath).catch((e) => toast("error", toOrbitError(e).message))}>
              Show database file
            </Button>
          </div>
        )}
      </Card>
      <Card>
        <CardHeader title="Retention" />
        <Row label="Keep history for">
          <NumberField k="retention.days" min={1} max={365} unit="days" />
        </Row>
        <Row label="Hearing health" description="Estimates listening dose. Never records audio.">
          <Toggle hideLabel label="Hearing health" checked={get("hearing.enabled", true)} onChange={(v) => void save("hearing.enabled", v)} />
        </Row>
        <Row label="Online vulnerability matching" description="Sends program names and versions to NVD.">
          <Toggle hideLabel label="Online vulnerability matching" checked={get("vuln.onlineMatching", false)} onChange={(v) => void save("vuln.onlineMatching", v)} />
        </Row>
        <Row label="AI log explanations">
          <Toggle hideLabel label="AI explanations" checked={get("logs.aiEnabled", false)} onChange={(v) => void save("logs.aiEnabled", v)} disabled />
        </Row>
      </Card>
      <Card>
        <CardHeader title="Clear data" />
        {SCOPES.map(([scope, label]) => (
          <Row key={scope} label={label}>
            <Button size="sm" variant={scope === "all" ? "danger" : "secondary"} icon={Trash2} onClick={() => setClearing({ scope, label })}>
              Clear
            </Button>
          </Row>
        ))}
      </Card>
      <ConfirmDialog
        open={!!clearing}
        onClose={() => setClearing(null)}
        danger
        title={`Clear ${clearing?.label.toLowerCase()}?`}
        confirmLabel="Clear permanently"
        typeToConfirm={clearing?.scope === "all" ? "CLEAR" : undefined}
        onConfirm={async () => {
          if (!clearing) return;
          try {
            const n = await api.clearHistory(clearing.scope);
            toast("success", `Removed ${n.toLocaleString()} records.`);
            await info.reload();
          } catch (e) {
            toast("error", toOrbitError(e).message);
          }
        }}
      >
        This can't be undone. ORBIT will start collecting again from now on.
      </ConfirmDialog>
    </>
  );
}

function Updates() {
  const { get, save } = useSetter();
  const toast = useToast();
  const st = useAsync(() => api.updateStatus(), [], 3000);
  const [busy, setBusy] = useState<string | null>(null);
  const [confirm, setConfirm] = useState(false);
  const u = st.data;
  const act = async (id: string, fn: () => Promise<unknown>) => {
    setBusy(id);
    try {
      await fn();
    } catch (e) {
      toast("error", toOrbitError(e).message);
    } finally {
      setBusy(null);
      void st.reload();
    }
  };
  return (
    <>
      <Card className="p-5">
        <div className="flex flex-wrap items-center gap-4">
          <div className="grid size-12 place-items-center rounded-xl border border-accent/30 bg-accent-soft">
            <Download className="size-6 text-accent" aria-hidden />
          </div>
          <div className="min-w-0 flex-1">
            <div className="text-[15px] font-semibold">
              {!u ? "Checking…" : u.state === "ready" ? `ORBIT ${u.ready?.version} is ready to install` : u.state === "available" ? `ORBIT ${u.available?.version} is available` : u.state === "checking" ? "Looking for updates…" : u.state === "downloading" ? `Downloading ${Math.round((u.progress ?? 0) * 100)}%` : u.state === "error" ? "Couldn't check for updates" : "ORBIT is up to date"}
            </div>
            <div className="text-xs text-fg-muted">
              You have version {u?.currentVersion ?? "…"}{u?.checkedAt ? ` · checked ${new Date(u.checkedAt).toLocaleString()}` : ""}
              {u?.available ? ` · from ${u.available.source === "feed" ? "your update source" : u.available.source === "downloads" ? "your Downloads folder" : "a file"}` : ""}
            </div>
            {u?.state === "error" && <div className="mt-1 text-xs text-critical">{u.error}</div>}
            {u?.state === "downloading" && (
              <div className="mt-2 h-1.5 w-64 overflow-hidden rounded-full bg-line">
                <div className="h-full bg-accent transition-[width]" style={{ width: `${Math.round((u.progress ?? 0) * 100)}%` }} />
              </div>
            )}
          </div>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="ghost" icon={RefreshCw} busy={busy === "check" || u?.state === "checking"} onClick={() => void act("check", () => api.checkUpdate())}>
              Check now
            </Button>
            {u?.state === "available" && (
              <Button size="sm" variant="primary" icon={Download} busy={busy === "prep"} onClick={() => void act("prep", () => api.prepareUpdate())}>
                {u.available?.source === "feed" ? "Download" : "Prepare update"}
              </Button>
            )}
            {u?.state === "ready" && (
              <Button size="sm" variant="primary" icon={RotateCw} onClick={() => setConfirm(true)}>
                Restart and update
              </Button>
            )}
          </div>
        </div>
        {u?.available?.notes && <p className="mt-3 rounded-lg border border-line bg-bg-sunken/40 p-3 text-xs whitespace-pre-wrap text-fg-muted">{u.available.notes}</p>}
      </Card>
      <Card>
        <CardHeader title="How updates work" />
        <Row label="Check automatically">
          <Toggle hideLabel label="Check automatically" checked={get("updates.autoCheck", true)} onChange={(v) => void save("updates.autoCheck", v)} />
        </Row>
        <Row label="Update source">
          <TextInput
            defaultValue={get("updates.feedUrl", "")}
            placeholder="https://example.com/orbit/latest.json"
            onBlur={(e) => e.target.value.trim() !== get("updates.feedUrl", "") && void save("updates.feedUrl", e.target.value.trim())}
            className="w-80"
            aria-label="Update source"
          />
        </Row>
        <Row label="Install from a file">
          <Button size="sm" icon={FileUp} busy={busy === "file"} onClick={() => void act("file", () => api.pickUpdateFile())}>
            Choose file…
          </Button>
        </Row>
      </Card>
      <ConfirmDialog
        open={confirm}
        onClose={() => setConfirm(false)}
        danger={false}
        title={`Update to ORBIT ${u?.ready?.version}?`}
        confirmLabel="Restart and update"
        onConfirm={async () => {
          try {
            await api.applyUpdate();
          } catch (e) {
            toast("error", toOrbitError(e).message);
          }
        }}
      >
        ORBIT closes, swaps in the new version and opens again in a few seconds. The previous version is kept as a backup and restored automatically if the update can't be copied.
      </ConfirmDialog>
    </>
  );
}

function About() {
  const snap = useAsync(() => api.systemSnapshot(), []);
  return (
    <Card className="p-6">
      <div className="flex items-center gap-1">
        <OrbitMark size={44} />
        <Wordmark className="text-[24px]" />
      </div>
      <p className="mt-2 text-[13px] text-fg-muted">Unified desktop system monitor: network, USB, software, drivers, development ports, logs, battery and network troubleshooting in one place.</p>
      <div className="mt-4">
        <KeyValue
          items={[
            ["Version", snap.data?.orbitVersion ?? "—"],
            ["Computer", snap.data?.hostName ?? "—"],
            ["Windows", snap.data ? `${snap.data.osName} (${snap.data.osVersion})` : "—"],
            ["Processor", snap.data?.cpuBrand ?? "—"],
          ]}
        />
      </div>
      <p className="mt-4 text-xs text-fg-subtle">ORBIT works offline. It doesn't send telemetry, logs or system data anywhere.</p>
      <Credits className="mt-4 border-t border-line pt-4" />
    </Card>
  );
}

function PermBadge({ on, unknownLabel = "Unknown" }: { on: boolean | null; unknownLabel?: string }) {
  if (on == null) return <Badge tone="neutral">{unknownLabel}</Badge>;
  return on ? <Badge tone="accent">On</Badge> : <Badge tone="medium">Off</Badge>;
}
