// The app's top navigation bar: current page, search, live status chips, the notification bell
// (notices, warnings and alerts from Activity History), an update indicator and the profile menu.
// It is also the window's drag region; the right 150 px stay free for Windows' caption buttons.
import {
  BatteryCharging,
  BatteryMedium,
  Bell,
  BellOff,
  CheckCheck,
  Cpu,
  Download,
  Hourglass,
  MemoryStick,
  PictureInPicture2,
  Search,
  Settings,
  Thermometer,
  UserRound,
  Wifi,
  WifiOff,
  type LucideIcon,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Avatar } from "@/shared/Avatar";
import { api } from "@/shared/api";
import { relativeTime } from "@/shared/format";
import { useAsync, useEvent } from "@/shared/hooks";
import { isDesktop } from "@/shared/ipc";
import type { ActivityEvent, UpdateInfo } from "@/shared/types";
import { cx } from "@/shared/ui";
import { ROUTES, useNav, type RouteId } from "./router";
import { useSettings } from "./settings";

function Chip({ icon: Icon, value, tone, title, onClick }: { icon: LucideIcon; value: string; tone?: "warn" | "bad" | "good"; title: string; onClick: () => void }) {
  return (
    <button
      onClick={onClick}
      title={title}
      className={cx(
        "no-drag flex h-7 items-center gap-1.5 rounded-full border px-2.5 text-[11.5px] transition-colors",
        tone === "bad" ? "border-critical/40 text-critical" : tone === "warn" ? "border-medium/40 text-medium" : "border-line text-fg-muted hover:border-line-strong hover:text-fg",
      )}
    >
      <Icon className={cx("size-3.5", tone === "good" && "text-accent")} aria-hidden />
      <span className="tabular">{value}</span>
    </button>
  );
}

function usePopover() {
  const [open, setOpen] = useState(false);
  const btn = useRef<HTMLButtonElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (!pop.current?.contains(e.target as Node) && !btn.current?.contains(e.target as Node)) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("mousedown", close);
    window.addEventListener("keydown", esc);
    return () => {
      window.removeEventListener("mousedown", close);
      window.removeEventListener("keydown", esc);
    };
  }, [open]);
  const rect = btn.current?.getBoundingClientRect();
  return { open, setOpen, btn, pop, rect };
}

const SEV_DOT: Record<string, string> = { critical: "bg-critical", warning: "bg-high", notice: "bg-info", info: "bg-fg-subtle" };
const MODULE_ROUTE: Record<string, RouteId> = { usb: "usb", network: "network", drivers: "drivers", battery: "battery", wifi: "wifi", diagnostics: "diagnostics", health: "health", power: "battery", updates: "settings", logs: "logs", vuln: "vuln", programs: "programs", devmon: "devmon", protection: "protection", startup: "startup", apps: "apps" };

function NotificationBell() {
  const { go } = useNav();
  const p = usePopover();
  const list = useAsync(() => api.notifications(30), [], 60_000);
  const [ring, setRing] = useState(false);
  useEvent<ActivityEvent>("activity://new", (e) => {
    if (e.severity === "info") return;
    void list.reload();
    setRing(true);
    window.setTimeout(() => setRing(false), 1200);
  });
  const unread = list.data?.unread ?? 0;
  const lastSeen = list.data?.lastSeenId ?? 0;

  const toggle = async () => {
    const next = !p.open;
    p.setOpen(next);
    if (!next && unread) {
      await api.markNotificationsRead();
      void list.reload();
    }
  };

  return (
    <>
      <button
        ref={p.btn}
        onClick={() => void toggle()}
        className={cx("no-drag relative grid size-8 place-items-center rounded-full border transition-colors", p.open ? "border-accent/60 bg-accent-soft text-fg" : "border-line text-fg-muted hover:border-line-strong hover:text-fg")}
        aria-label={`Notifications${unread ? `, ${unread} unread` : ""}`}
        title="Notifications"
      >
        <Bell className="size-4" style={ring ? { animation: "orbit-bell 0.9s ease-in-out" } : undefined} aria-hidden />
        {unread > 0 && (
          <span className="tabular absolute -top-1 -right-1 grid h-4 min-w-4 place-items-center rounded-full bg-critical px-1 text-[10px] font-semibold text-white shadow-[0_0_0_2px_var(--orbit-bg)]">
            {unread > 99 ? "99+" : unread}
          </span>
        )}
      </button>
      {p.open &&
        p.rect &&
        createPortal(
          <div
            ref={p.pop}
            className="fixed z-[70] w-[380px] overflow-hidden rounded-xl border border-line-strong bg-panel shadow-2xl"
            style={{ top: p.rect.bottom + 8, left: Math.min(p.rect.right - 380, window.innerWidth - 390), animation: "orbit-pop 140ms ease-out" }}
            role="dialog"
            aria-label="Notifications"
          >
            <div className="flex items-center justify-between border-b border-line px-4 py-2.5">
              <span className="text-[13px] font-semibold">Notifications</span>
              <button
                className="flex items-center gap-1 text-xs text-fg-muted hover:text-fg"
                onClick={async () => {
                  await api.markNotificationsRead();
                  void list.reload();
                }}
              >
                <CheckCheck className="size-3.5" /> Mark all read
              </button>
            </div>
            <ul className="max-h-[420px] overflow-y-auto">
              {(list.data?.items ?? []).length === 0 && (
                <li className="flex flex-col items-center gap-2 px-4 py-10 text-[13px] text-fg-subtle">
                  <BellOff className="size-6" /> Nothing yet. Alerts about devices, drivers, temperature and updates show up here.
                </li>
              )}
              {(list.data?.items ?? []).map((n) => (
                <li key={n.id}>
                  <button
                    onClick={() => {
                      p.setOpen(false);
                      void api.markNotificationsRead().then(() => list.reload());
                      go(MODULE_ROUTE[n.module] ?? "activity");
                    }}
                    className={cx("flex w-full gap-3 border-b border-line/50 px-4 py-2.5 text-left hover:bg-panel-2", n.id > lastSeen && "bg-accent-soft/30")}
                  >
                    <span className={cx("mt-1.5 size-2 shrink-0 rounded-full", SEV_DOT[n.severity] ?? "bg-fg-subtle")} />
                    <span className="min-w-0 flex-1">
                      <span className="block text-[13px] leading-snug text-fg">{n.title}</span>
                      <span className="mt-0.5 block text-[11px] text-fg-subtle">
                        {relativeTime(n.ts)} · {n.module}
                      </span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
            <button className="w-full px-4 py-2 text-center text-xs text-accent hover:bg-panel-2" onClick={() => (p.setOpen(false), go("activity"))}>
              Open Activity History
            </button>
          </div>,
          document.body,
        )}
    </>
  );
}

function ProfileMenu() {
  const { go } = useNav();
  const p = usePopover();
  const prof = useAsync(() => api.userProfile(), []);
  const { get } = useSettings();
  const name = get<string>("profile.displayName", "") || prof.data?.fullName || prof.data?.userName || "You";
  const items: [string, LucideIcon, RouteId][] = [
    ["Profile", UserRound, "profile"],
    ["Screen time", Hourglass, "screentime"],
    ["This PC", Cpu, "about"],
    ["Settings", Settings, "settings"],
  ];
  return (
    <>
      <button ref={p.btn} onClick={() => p.setOpen(!p.open)} className="no-drag flex items-center gap-2 rounded-full border border-line py-0.5 pr-2.5 pl-0.5 hover:border-line-strong" aria-label="Profile menu">
        <Avatar name={name} picture={prof.data?.pictureDataUrl} size={26} />
        <span className="max-w-[110px] truncate text-xs text-fg-muted">{name.split(" ")[0]}</span>
      </button>
      {p.open &&
        p.rect &&
        createPortal(
          <div ref={p.pop} className="fixed z-[70] w-[240px] overflow-hidden rounded-xl border border-line-strong bg-panel py-1 shadow-2xl" style={{ top: p.rect.bottom + 8, left: p.rect.right - 240, animation: "orbit-pop 140ms ease-out" }} role="menu">
            <div className="flex items-center gap-3 border-b border-line px-3 py-3">
              <Avatar name={name} picture={prof.data?.pictureDataUrl} size={38} />
              <div className="min-w-0">
                <div className="truncate text-[13px] font-semibold">{name}</div>
                <div className="truncate text-[11px] text-fg-subtle">{prof.data ? `${prof.data.accountType}${prof.data.administrator ? " · Admin" : ""}` : ""}</div>
              </div>
            </div>
            {items.map(([label, Icon, route]) => (
              <button key={route} role="menuitem" onClick={() => (p.setOpen(false), go(route))} className="flex w-full items-center gap-2.5 px-3 py-2 text-left text-[13px] text-fg-muted hover:bg-panel-2 hover:text-fg">
                <Icon className="size-4" aria-hidden /> {label}
              </button>
            ))}
          </div>,
          document.body,
        )}
    </>
  );
}

function StatusChips() {
  const { go } = useNav();
  const perf = useAsync(() => api.perfHistory(), [], 2000);
  const bat = useAsync(() => api.battery(), [], 30_000);
  const wifi = useAsync(() => api.wifiStatus(), [], 15_000);
  const th = useAsync(() => api.thermal(), [], 15_000);
  const [charging, setCharging] = useState<boolean | null>(null);
  useEvent<{ onAc: boolean }>("power://source", (e) => {
    setCharging(e.onAc);
    void bat.reload();
  });
  const s = perf.data?.[perf.data.length - 1];
  const b = bat.data?.batteries[0];
  const w = wifi.data?.interfaces.find((i) => i.connected);
  const t = th.data?.latest?.maxC;
  const isCharging = charging ?? b?.state === "charging";
  return (
    <div className="flex items-center gap-1.5">
      {s?.cpu != null && <Chip icon={Cpu} value={`${Math.round(s.cpu)}%`} tone={s.cpu > 90 ? "warn" : undefined} title="CPU use" onClick={() => go("programs")} />}
      {s && <Chip icon={MemoryStick} value={`${Math.round((s.memUsed / s.memTotal) * 100)}%`} tone={s.memUsed / s.memTotal > 0.9 ? "warn" : undefined} title="Memory in use" onClick={() => go("programs")} />}
      {t != null && <Chip icon={Thermometer} value={`${Math.round(t)}°`} tone={th.data?.level === "critical" ? "bad" : th.data?.level === "hot" ? "warn" : undefined} title="Temperature" onClick={() => go("health")} />}
      {b?.percent != null && (
        <Chip icon={isCharging ? BatteryCharging : BatteryMedium} value={`${b.percent}%`} tone={isCharging ? "good" : b.percent <= 15 ? "bad" : b.percent <= 25 ? "warn" : undefined} title={isCharging ? "Charging" : "Battery"} onClick={() => go("battery")} />
      )}
      {wifi.data?.available && <Chip icon={w ? Wifi : WifiOff} value={w ? `${w.signalPercent ?? "?"}%` : "Off"} title={w ? `Wi-Fi: ${w.ssid}` : "Wi-Fi not connected"} onClick={() => go("wifi")} />}
    </div>
  );
}

function UpdateChip() {
  const { go } = useNav();
  const [u, setU] = useState<UpdateInfo | null>(null);
  useEffect(() => {
    if (isDesktop()) void api.updateStatus().then(setU, () => {});
  }, []);
  useEvent<UpdateInfo>("update://available", setU);
  if (!u || (u.state !== "available" && u.state !== "ready")) return null;
  const v = u.ready?.version ?? u.available?.version;
  return (
    <button onClick={() => go("settings", "updates")} className="no-drag flex h-7 items-center gap-1.5 rounded-full bg-accent px-3 text-[11.5px] font-semibold text-accent-fg shadow-[0_0_14px_-2px_var(--orbit-accent)]" title={`ORBIT ${v} is ready`}>
      <Download className="size-3.5" aria-hidden /> Update to {v}
    </button>
  );
}

export function TopBar({ onSearch }: { onSearch: () => void }) {
  const { route } = useNav();
  const def = ROUTES.find((r) => r.id === route);
  const Icon = def?.icon;
  return (
    <header className="drag flex h-12 shrink-0 items-center gap-3 border-b border-line bg-bg/80 pr-[150px] pl-5 backdrop-blur">
      <div className="flex min-w-0 items-center gap-2">
        {Icon && <Icon className="size-4 shrink-0 text-accent" aria-hidden />}
        <span className="truncate text-[13.5px] font-semibold">{def?.label}</span>
      </div>
      <button
        onClick={onSearch}
        className="no-drag group ml-2 flex h-9 w-[220px] min-w-[150px] shrink items-center gap-2 rounded-full border border-line-strong bg-[linear-gradient(180deg,var(--color-panel-2),var(--color-panel))] pr-1.5 pl-3 text-[12.5px] text-fg-muted shadow-[inset_0_1px_0_rgba(255,255,255,0.05)] transition-colors hover:border-accent/50 hover:text-fg xl:w-[300px] 2xl:w-[380px]"
        aria-label="Search ORBIT (Ctrl+K)"
      >
        <Search className="size-4 shrink-0 text-accent" aria-hidden />
        <span className="min-w-0 flex-1 truncate text-left">Search ORBIT</span>
        <kbd className="shrink-0 rounded-full border border-line-strong bg-bg-sunken px-2 py-0.5 text-[10px] text-fg-subtle group-hover:text-fg-muted">Ctrl K</kbd>
      </button>
      <div className="flex-1" />
      {!isDesktop() ? (
        <span className="text-xs text-medium">Browser preview: no system access</span>
      ) : (
        <>
          <div className="hidden lg:block">
            <StatusChips />
          </div>
          <UpdateChip />
          <button
            onClick={() => void api.miniBarToggle()}
            title="Mini bar: CPU, temperature, battery and music in a small window that stays on top"
            aria-label="Toggle mini bar"
            className="no-drag grid size-8 place-items-center rounded-full border border-line text-fg-muted transition-colors hover:border-line-strong hover:text-fg"
          >
            <PictureInPicture2 className="size-4" aria-hidden />
          </button>
          <NotificationBell />
          <ProfileMenu />
        </>
      )}
    </header>
  );
}
