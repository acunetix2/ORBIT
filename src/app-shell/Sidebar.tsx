import { ChevronDown, ShieldAlert, ShieldCheck } from "lucide-react";
import { useState } from "react";
import { Credits } from "@/shared/Credits";
import { useAsync } from "@/shared/hooks";
import { api } from "@/shared/api";
import { cx } from "@/shared/ui";
import { OrbitMark, Wordmark } from "./Logo";
import { ROUTES, useNav } from "./router";

export function Sidebar() {
  const { route, go } = useNav();
  const sys = useAsync(() => api.systemSnapshot(), [], 60_000);
  const groups: [string, typeof ROUTES][] = [
    ["Main", ROUTES.filter((r) => r.group === "main")],
    ["Monitor", ROUTES.filter((r) => r.group === "monitor")],
    ["Hardware", ROUTES.filter((r) => r.group === "hardware")],
    ["Tools", ROUTES.filter((r) => r.group === "tools")],
    ["System", ROUTES.filter((r) => r.group === "system")],
  ];
  // Collapsed groups, remembered on this PC. The group holding the current page always shows.
  const [closed, setClosed] = useState<Set<string>>(() => {
    try {
      return new Set(JSON.parse(localStorage.getItem("orbit.sidebar.closed") ?? "[]") as string[]);
    } catch {
      return new Set();
    }
  });
  const toggle = (label: string) =>
    setClosed((c) => {
      const n = new Set(c);
      if (n.has(label)) n.delete(label);
      else n.add(label);
      localStorage.setItem("orbit.sidebar.closed", JSON.stringify([...n]));
      return n;
    });
  return (
    <nav aria-label="Main" className="relative flex w-[248px] shrink-0 flex-col overflow-hidden border-r border-line bg-bg-sunken">
      {/* Soft corner glow echoing the brand; purely decorative. */}
      <div aria-hidden className="pointer-events-none absolute -bottom-24 -left-16 size-72 rounded-full bg-accent/[0.06] blur-3xl" />
      <div className="drag flex h-[76px] items-center gap-1 px-5 pt-2">
        <OrbitMark size={40} />
        <Wordmark />
      </div>
      <div className="relative flex-1 overflow-y-auto px-3 pb-3">
        {groups.map(([label, items]) => {
          const hasActive = items.some((r) => r.id === route);
          const open = !closed.has(label) || hasActive;
          return (
          <div key={label} className="mt-2">
            <button
              onClick={() => toggle(label)}
              aria-expanded={open}
              className="group/h flex w-full items-center gap-1 rounded-md px-3 pb-1.5 text-[10.5px] font-semibold tracking-[0.12em] text-fg-subtle uppercase hover:text-fg-muted"
              title={hasActive ? "Holds the page you're on" : open ? `Collapse ${label}` : `Expand ${label}`}
            >
              <span className="flex-1 text-left">{label}</span>
              {!open && <span className="tabular mr-1 text-[10px] tracking-normal normal-case">{items.length}</span>}
              <ChevronDown className={cx("size-3.5 transition-transform duration-200", !open && "-rotate-90")} aria-hidden />
            </button>
            <div className={cx("grid transition-[grid-template-rows] duration-200 ease-out", open ? "grid-rows-[1fr]" : "grid-rows-[0fr]")}>
            <ul className="space-y-0.5 overflow-hidden" inert={!open}>
              {items.map((r) => {
                const active = route === r.id;
                const Icon = r.icon;
                return (
                  <li key={r.id}>
                    <button
                      onClick={() => go(r.id)}
                      aria-current={active ? "page" : undefined}
                      className={cx(
                        "group relative flex h-9 w-full items-center gap-3 rounded-lg px-3 text-left text-[13.5px] transition-colors",
                        active ? "bg-accent-soft font-medium text-fg" : "text-fg-muted hover:bg-panel hover:text-fg",
                      )}
                    >
                      {active && <span aria-hidden className="absolute top-2 bottom-2 left-0 w-[3px] rounded-full bg-accent" />}
                      <Icon className={cx("size-[18px] shrink-0", active ? "text-accent" : "text-fg-subtle group-hover:text-fg-muted")} aria-hidden />
                      <span className="truncate">{r.label}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
            </div>
          </div>
          );
        })}
      </div>
      <div className="relative border-t border-line p-4">
        {sys.data ? (
          <button
            onClick={() => go("settings", "permissions")}
            className="flex w-full items-center gap-2.5 rounded-lg border border-line bg-panel px-3 py-2 text-left hover:border-line-strong"
            title="Open the Permission Center"
          >
            {sys.data.elevated ? <ShieldAlert className="size-4 text-high" aria-hidden /> : <ShieldCheck className="size-4 text-accent" aria-hidden />}
            <span className="min-w-0">
              <span className="block text-xs font-medium text-fg">{sys.data.elevated ? "Running as administrator" : "Least privilege"}</span>
              <span className="block truncate text-[11px] text-fg-subtle">{sys.data.elevated ? "Full visibility; use with care" : "Standard user rights · local only"}</span>
            </span>
          </button>
        ) : (
          <div className="text-[11px] text-fg-subtle">ORBIT {sys.error?.kind === "not_desktop" ? "· browser preview" : ""}</div>
        )}
        <Credits compact className="mt-2.5 px-1" />
      </div>
    </nav>
  );
}
