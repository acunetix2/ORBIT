import { AppWindow, ArrowRight, Cpu, CornerDownLeft, History, Plug, Search, Usb, type LucideIcon } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { api } from "@/shared/api";
import { useDebounced } from "@/shared/hooks";
import { toOrbitError } from "@/shared/ipc";
import type { ActivityEvent, ConnectionsSnapshot, InstalledApp, ListeningPort, UsbOverview } from "@/shared/types";
import { cx } from "@/shared/ui";
import { ROUTES, useNav, type RouteId } from "./router";

interface Hit {
  id: string;
  route: RouteId;
  param?: string;
  kind: string;
  icon: LucideIcon;
  title: string;
  sub?: string;
}

interface Sources {
  conns?: ConnectionsSnapshot;
  ports?: ListeningPort[];
  usb?: UsbOverview;
  apps?: InstalledApp[];
}

/** Ctrl+K palette searching processes, ports, devices, applications, activity and pages. */
export function GlobalSearch({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { go } = useNav();
  const [q, setQ] = useState("");
  const dq = useDebounced(q, 150);
  const [src, setSrc] = useState<Sources>({});
  const [activity, setActivity] = useState<ActivityEvent[]>([]);
  const [errors, setErrors] = useState<string[]>([]);
  const [sel, setSel] = useState(0);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    setQ("");
    setSel(0);
    setErrors([]);
    window.setTimeout(() => input.current?.focus(), 0);
    const fail = (what: string) => (e: unknown) => setErrors((x) => [...x, `${what}: ${toOrbitError(e).message}`]);
    api.connections().then((conns) => setSrc((s) => ({ ...s, conns })), fail("Connections"));
    api.listeningPorts().then((ports) => setSrc((s) => ({ ...s, ports })), fail("Ports"));
    api.usbDevices().then((usb) => setSrc((s) => ({ ...s, usb })), fail("USB"));
    api.softwareCached().then((apps) => setSrc((s) => ({ ...s, apps })), fail("Software"));
  }, [open]);

  useEffect(() => {
    if (!open || dq.trim().length < 2) return setActivity([]);
    api.activity({ query: dq, limit: 8 }).then(setActivity, () => setActivity([]));
  }, [dq, open]);

  const hits = useMemo<Hit[]>(() => {
    const term = dq.trim().toLowerCase();
    const out: Hit[] = [];
    const m = (...v: (string | number | null | undefined)[]) => v.some((x) => x != null && String(x).toLowerCase().includes(term));
    for (const r of ROUTES) if (!term || m(r.label)) out.push({ id: `nav-${r.id}`, route: r.id, kind: "Page", icon: r.icon, title: r.label });
    if (term.length < 2) return out.slice(0, 10);
    const procs = new Map<string, number>();
    for (const c of src.conns?.connections ?? []) if (c.processName && m(c.processName, c.remoteAddr, c.pid)) procs.set(c.processName, (procs.get(c.processName) ?? 0) + 1);
    for (const [name, n] of [...procs].slice(0, 6)) out.push({ id: `proc-${name}`, route: "network", param: name, kind: "Process", icon: Cpu, title: name, sub: `${n} socket${n === 1 ? "" : "s"}` });
    for (const p of (src.ports ?? []).filter((p) => m(p.port, p.processName)).slice(0, 6))
      out.push({ id: `port-${p.protocol}-${p.port}-${p.pid}`, route: "devmon", param: String(p.port), kind: "Port", icon: Plug, title: `${p.protocol} ${p.port}`, sub: p.processName ?? `PID ${p.pid}` });
    for (const d of (src.usb?.devices ?? []).filter((d) => m(d.name, d.manufacturer, d.vendorId, d.productId)).slice(0, 6))
      out.push({ id: `usb-${d.deviceId}`, route: "usb", param: d.deviceId, kind: "USB device", icon: Usb, title: d.name ?? d.deviceId, sub: d.connected ? "Connected" : "Seen before" });
    for (const a of (src.apps ?? []).filter((a) => m(a.name, a.publisher)).slice(0, 6))
      out.push({ id: `app-${a.id}`, route: "vuln", param: a.name, kind: "Application", icon: AppWindow, title: a.name, sub: [a.version, a.publisher].filter(Boolean).join(" · ") });
    for (const e of activity) out.push({ id: `act-${e.id}`, route: "activity", param: dq, kind: "Activity", icon: History, title: e.title, sub: new Date(e.ts).toLocaleString() });
    return out;
  }, [dq, src, activity]);

  useEffect(() => setSel(0), [dq]);
  if (!open) return null;

  const choose = (h: Hit) => {
    go(h.route, h.param ?? null);
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex justify-center bg-black/60 px-4 pt-[11vh] backdrop-blur-[2px]" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div role="dialog" aria-modal="true" aria-label="Search ORBIT" className="h-fit w-full max-w-2xl overflow-hidden rounded-2xl border border-line-strong bg-panel shadow-[0_30px_80px_-20px_rgba(0,0,0,0.8)]">
        <div className="p-3">
          <div className="flex h-12 items-center gap-3 rounded-xl border border-line-strong bg-bg-sunken px-3.5 transition-[border-color,box-shadow] focus-within:border-accent/70 focus-within:shadow-[0_0_0_3px_rgba(46,224,111,0.15)]">
            <Search className="size-[18px] shrink-0 text-accent" aria-hidden />
            <input
              ref={input}
              value={q}
              onChange={(e) => setQ(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Escape") onClose();
                if (e.key === "ArrowDown") (e.preventDefault(), setSel((s) => Math.min(s + 1, hits.length - 1)));
                if (e.key === "ArrowUp") (e.preventDefault(), setSel((s) => Math.max(s - 1, 0)));
                if (e.key === "Enter" && hits[sel]) choose(hits[sel]);
              }}
              placeholder="Search pages, apps, processes, ports, devices…"
              className="h-full min-w-0 flex-1 bg-transparent text-[15px] text-fg outline-none placeholder:text-fg-subtle focus-visible:outline-none"
              aria-label="Search"
            />
            {q && (
              <button onClick={() => (setQ(""), input.current?.focus())} className="rounded px-1.5 text-[11px] text-fg-subtle hover:text-fg">
                Clear
              </button>
            )}
            <kbd className="rounded-md border border-line-strong bg-panel px-1.5 py-0.5 text-[10px] text-fg-subtle">Esc</kbd>
          </div>
        </div>
        <ul className="max-h-[52vh] overflow-auto px-2 pb-2" role="listbox">
          {hits.length === 0 && <li className="px-4 py-8 text-center text-[13px] text-fg-muted">No matches.</li>}
          {hits.map((h, i) => {
            const Icon = h.icon;
            const on = i === sel;
            return (
              <li key={h.id} role="option" aria-selected={on}>
                <button onMouseEnter={() => setSel(i)} onClick={() => choose(h)} className={cx("flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left", on && "bg-accent-soft")}>
                  <span className={cx("grid size-8 shrink-0 place-items-center rounded-lg border", on ? "border-accent/40 bg-accent/10 text-accent" : "border-line bg-bg-sunken text-fg-muted")}>
                    <Icon className="size-4" aria-hidden />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[13.5px] text-fg">{h.title}</span>
                    {h.sub && <span className="block truncate text-xs text-fg-muted">{h.sub}</span>}
                  </span>
                  <span className="shrink-0 rounded-full border border-line px-2 py-0.5 text-[10.5px] text-fg-subtle">{h.kind}</span>
                  <ArrowRight className={cx("size-4 shrink-0 text-accent", !on && "invisible")} aria-hidden />
                </button>
              </li>
            );
          })}
        </ul>
        <div className="flex items-center gap-4 border-t border-line px-4 py-2 text-[11px] text-fg-subtle">
          <span className="flex items-center gap-1">
            <kbd className="rounded border border-line-strong px-1">↑</kbd>
            <kbd className="rounded border border-line-strong px-1">↓</kbd> move
          </span>
          <span className="flex items-center gap-1">
            <CornerDownLeft className="size-3" /> open
          </span>
          {errors.length > 0 && <span className="ml-auto truncate">Some sources unavailable: {errors.join(" · ")}</span>}
        </div>
      </div>
    </div>
  );
}
