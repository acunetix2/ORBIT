import {
  AlertOctagon,
  AlertTriangle,
  Ban,
  Check,
  CheckCircle2,
  ChevronDown,
  CircleDashed,
  Info,
  Lock,
  MonitorX,
  RefreshCw,
  Search,
  ShieldAlert,
  type LucideIcon,
} from "lucide-react";
import type { ButtonHTMLAttributes, InputHTMLAttributes, ReactNode, SelectHTMLAttributes } from "react";
import { Children, forwardRef, Fragment, isValidElement, useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { OrbitError } from "./ipc";
import { relativeTime } from "./format";

export const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(" ");

// ---------------------------------------------------------------- surfaces

export function Card({ className, children, ...rest }: { className?: string; children: ReactNode } & React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div className={cx("rounded-[var(--radius-card)] border border-line bg-panel", className)} {...rest}>
      {children}
    </div>
  );
}

export function CardHeader({
  icon: Icon,
  title,
  subtitle,
  actions,
  className,
}: {
  icon?: LucideIcon;
  title: ReactNode;
  subtitle?: ReactNode;
  actions?: ReactNode;
  className?: string;
}) {
  return (
    <div className={cx("flex items-start gap-3 px-5 pt-4 pb-3", className)}>
      {Icon && <Icon className="mt-0.5 size-[18px] shrink-0 text-accent" aria-hidden />}
      <div className="min-w-0 flex-1">
        <h3 className="text-[15px] font-semibold text-fg">{title}</h3>
        {subtitle && <p className="mt-0.5 text-xs text-fg-muted">{subtitle}</p>}
      </div>
      {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
    </div>
  );
}

// ---------------------------------------------------------------- buttons & inputs

type Variant = "primary" | "secondary" | "ghost" | "danger" | "outline";

export const Button = forwardRef<
  HTMLButtonElement,
  ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; size?: "sm" | "md"; icon?: LucideIcon; busy?: boolean }
>(function Button({ variant = "secondary", size = "md", icon: Icon, busy, className, children, disabled, ...rest }, ref) {
  const styles: Record<Variant, string> = {
    // Lit from above: a soft top highlight and a coloured glow instead of flat fills.
    primary:
      "bg-[linear-gradient(180deg,#5cf08f_0%,var(--color-accent)_45%,var(--color-accent-strong)_100%)] text-accent-fg font-semibold border border-[#0b5c2c] shadow-[inset_0_1px_0_rgba(255,255,255,0.35),0_6px_18px_-8px_rgba(34,197,94,0.75)] hover:brightness-110",
    secondary:
      "bg-[linear-gradient(180deg,var(--color-panel-2),var(--color-panel))] text-fg border border-line-strong shadow-[inset_0_1px_0_rgba(255,255,255,0.05)] hover:border-fg-subtle hover:bg-panel-2",
    outline: "border border-accent/60 text-accent bg-accent-soft/30 hover:bg-accent-soft hover:border-accent",
    ghost: "text-fg-muted hover:text-fg hover:bg-panel-2",
    danger:
      "bg-[linear-gradient(180deg,#ff7a7a,var(--color-critical))] text-white font-semibold border border-[#7f1d1d] shadow-[inset_0_1px_0_rgba(255,255,255,0.3),0_6px_18px_-8px_rgba(239,68,68,0.7)] hover:brightness-110",
  };
  return (
    <button
      ref={ref}
      disabled={disabled || busy}
      className={cx(
        "inline-flex items-center justify-center gap-2 rounded-lg whitespace-nowrap select-none outline-none",
        "transition-[background-color,border-color,filter,transform,box-shadow] duration-150 active:translate-y-px active:scale-[0.98]",
        "focus-visible:ring-2 focus-visible:ring-accent/70 focus-visible:ring-offset-2 focus-visible:ring-offset-bg",
        "disabled:pointer-events-none disabled:opacity-45 disabled:shadow-none",
        size === "sm" ? "h-7 px-2.5 text-xs" : "h-9 px-3.5 text-[13px]",
        styles[variant],
        className,
      )}
      {...rest}
    >
      {busy ? <Loader size={16} /> : Icon && <Icon className="size-4" aria-hidden />}
      {children}
    </button>
  );
});

export function TextInput({ className, ...rest }: InputHTMLAttributes<HTMLInputElement>) {
  return (
    <input
      className={cx(
        "h-9 rounded-lg border border-line-strong bg-bg-sunken px-3 text-[13px] text-fg placeholder:text-fg-subtle focus:border-accent focus:outline-none",
        className,
      )}
      {...rest}
    />
  );
}

export function SearchInput({ value, onChange, placeholder = "Search…", className }: { value: string; onChange: (v: string) => void; placeholder?: string; className?: string }) {
  return (
    <label className={cx("relative block", className)}>
      <span className="sr-only">{placeholder}</span>
      <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-fg-subtle" aria-hidden />
      <TextInput value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} className="w-full pl-9" />
    </label>
  );
}

interface SelectOption { value: string; label: ReactNode; text: string; disabled: boolean }

const textOf = (n: ReactNode): string =>
  typeof n === "string" || typeof n === "number" ? String(n) : Array.isArray(n) ? n.map(textOf).join("") : isValidElement<{ children?: ReactNode }>(n) ? textOf(n.props.children) : "";

/** Reads the <option> children so call sites keep the familiar <Select><option/></Select> shape. */
const optionsOf = (children: ReactNode): SelectOption[] =>
  Children.toArray(children).flatMap((c) => {
    if (!isValidElement<{ value?: string | number; children?: ReactNode; disabled?: boolean }>(c)) return [];
    if (c.type === Fragment) return optionsOf(c.props.children);
    const label = c.props.children;
    return [{ value: String(c.props.value ?? textOf(label)), label, text: textOf(label), disabled: !!c.props.disabled }];
  });

/**
 * ORBIT's own dropdown: a button plus a listbox in a portal (so cards and dialogs never clip it).
 * Same API as a native select: value, onChange(e) with e.target.value, <option> children.
 */
export function Select({
  className,
  children,
  label,
  hideLabel,
  value,
  onChange,
  disabled,
}: Pick<SelectHTMLAttributes<HTMLSelectElement>, "className" | "children" | "value" | "onChange" | "disabled"> & { label: string; hideLabel?: boolean }) {
  const options = useMemo(() => optionsOf(children), [children]);
  const current = String(value ?? "");
  const selected = options.find((o) => o.value === current) ?? null;
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const [pos, setPos] = useState<{ left: number; top: number; width: number; up: boolean } | null>(null);
  const btn = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const typed = useRef({ s: "", t: 0 });
  const id = useId();

  const place = useCallback(() => {
    const r = btn.current?.getBoundingClientRect();
    if (!r) return;
    const want = Math.min(options.length * 34 + 10, 300);
    const up = r.bottom + want + 8 > window.innerHeight && r.top > want + 8;
    setPos({ left: r.left, top: up ? r.top - 6 : r.bottom + 6, width: r.width, up });
  }, [options.length]);

  const show = () => {
    if (disabled) return;
    place();
    setActive(Math.max(0, options.findIndex((o) => o.value === current)));
    setOpen(true);
  };
  const close = (refocus = true) => {
    setOpen(false);
    if (refocus) btn.current?.focus();
  };
  const choose = (o: SelectOption) => {
    if (o.disabled) return;
    close();
    if (o.value !== current) onChange?.({ target: { value: o.value }, currentTarget: { value: o.value } } as unknown as React.ChangeEvent<HTMLSelectElement>);
  };

  useEffect(() => {
    if (!open) return;
    const outside = (e: MouseEvent) => {
      const t = e.target as Node;
      if (!btn.current?.contains(t) && !list.current?.contains(t)) close(false);
    };
    const reflow = () => place();
    window.addEventListener("mousedown", outside);
    window.addEventListener("resize", reflow);
    window.addEventListener("scroll", reflow, true);
    return () => {
      window.removeEventListener("mousedown", outside);
      window.removeEventListener("resize", reflow);
      window.removeEventListener("scroll", reflow, true);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, place]);

  useEffect(() => {
    if (open && active >= 0) list.current?.children[active]?.scrollIntoView({ block: "nearest" });
  }, [open, active]);

  const step = (from: number, dir: 1 | -1) => {
    for (let i = 1; i <= options.length; i++) {
      const n = (from + dir * i + options.length) % options.length;
      if (!options[n].disabled) return n;
    }
    return from;
  };

  const onKey = (e: React.KeyboardEvent) => {
    const k = e.key;
    if (!open) {
      if (["ArrowDown", "ArrowUp", "Enter", " "].includes(k)) {
        e.preventDefault();
        show();
      }
      return;
    }
    if (k === "Escape" || k === "Tab") {
      if (k === "Escape") {
        e.preventDefault();
        e.nativeEvent.stopImmediatePropagation(); // don't also close a surrounding dialog
      }
      close(k === "Escape");
    } else if (k === "ArrowDown" || k === "ArrowUp") {
      e.preventDefault();
      setActive((a) => step(a, k === "ArrowDown" ? 1 : -1));
    } else if (k === "Home" || k === "End") {
      e.preventDefault();
      setActive(k === "Home" ? step(-1 + options.length, 1) : step(0, -1));
    } else if (k === "Enter" || k === " ") {
      e.preventDefault();
      if (options[active]) choose(options[active]);
    } else if (k.length === 1) {
      const now = Date.now();
      typed.current = { s: (now - typed.current.t < 700 ? typed.current.s : "") + k.toLowerCase(), t: now };
      const hit = options.findIndex((o) => !o.disabled && o.text.toLowerCase().startsWith(typed.current.s));
      if (hit >= 0) setActive(hit);
    }
  };

  return (
    <div className="inline-flex items-center gap-2 text-xs text-fg-muted">
      <span id={`${id}-l`} className={hideLabel ? "sr-only" : undefined}>
        {label}
      </span>
      <button
        ref={btn}
        type="button"
        role="combobox"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={`${id}-list`}
        aria-labelledby={`${id}-l ${id}-v`}
        aria-activedescendant={open && active >= 0 ? `${id}-o${active}` : undefined}
        disabled={disabled}
        onClick={() => (open ? close() : show())}
        onKeyDown={onKey}
        className={cx(
          "group inline-flex h-9 min-w-[8.5rem] items-center justify-between gap-2 rounded-lg border bg-bg-sunken pr-2 pl-3 text-left text-[13px] text-fg transition-[border-color,box-shadow] outline-none",
          "focus-visible:border-accent focus-visible:shadow-[0_0_0_3px_var(--color-accent-soft)] disabled:cursor-not-allowed disabled:opacity-50",
          open ? "border-accent shadow-[0_0_0_3px_var(--color-accent-soft)]" : "border-line-strong hover:border-fg-subtle",
          className,
        )}
      >
        <span id={`${id}-v`} className="truncate">
          {selected?.label ?? <span className="text-fg-subtle">Choose…</span>}
        </span>
        <ChevronDown className={cx("size-4 shrink-0 text-fg-subtle transition-transform duration-150", open && "rotate-180 text-accent")} aria-hidden />
      </button>
      {open &&
        pos &&
        createPortal(
          <ul
            ref={list}
            id={`${id}-list`}
            role="listbox"
            aria-labelledby={`${id}-l`}
            style={{ left: pos.left, top: pos.top, minWidth: pos.width, transform: pos.up ? "translateY(-100%)" : undefined }}
            className="orbit-pop fixed z-[1000] max-h-[300px] overflow-y-auto rounded-xl border border-line-strong bg-panel p-1 shadow-[0_18px_40px_-12px_rgba(0,0,0,0.7)]"
          >
            {options.map((o, i) => {
              const sel = o.value === current;
              return (
                <li
                  key={o.value}
                  id={`${id}-o${i}`}
                  role="option"
                  aria-selected={sel}
                  aria-disabled={o.disabled || undefined}
                  onMouseEnter={() => !o.disabled && setActive(i)}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => choose(o)}
                  className={cx(
                    "flex h-8 cursor-default items-center gap-2 rounded-lg pr-3 pl-2 text-[13px] whitespace-nowrap select-none",
                    o.disabled ? "text-fg-subtle opacity-60" : i === active ? "bg-panel-2 text-fg" : "text-fg-muted",
                    sel && "text-accent",
                  )}
                >
                  <Check className={cx("size-3.5 shrink-0", sel ? "opacity-100" : "opacity-0")} aria-hidden />
                  {o.label}
                </li>
              );
            })}
          </ul>,
          document.body,
        )}
    </div>
  );
}

export function Toggle({ checked, onChange, label, description, disabled, hideLabel }: { checked: boolean; onChange: (v: boolean) => void; label: string; description?: string; disabled?: boolean; hideLabel?: boolean }) {
  return (
    <label className={cx("flex items-start justify-between gap-4", disabled && "opacity-50")}>
      <span className={hideLabel ? "sr-only" : undefined}>
        <span className="block text-[13px] text-fg">{label}</span>
        {description && <span className="mt-0.5 block text-xs text-fg-muted">{description}</span>}
      </span>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={label}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className={cx("relative mt-0.5 h-5 w-9 shrink-0 rounded-full transition-colors", checked ? "bg-accent" : "bg-line-strong")}
      >
        <span className={cx("absolute top-0.5 left-0 size-4 rounded-full bg-white transition-transform", checked ? "translate-x-4" : "translate-x-0.5")} />
      </button>
    </label>
  );
}

// ---------------------------------------------------------------- badges

export type Tone = "neutral" | "accent" | "info" | "critical" | "high" | "medium" | "violet";

const toneCls: Record<Tone, string> = {
  neutral: "bg-panel-2 text-fg-muted border-line-strong",
  accent: "bg-accent-soft text-accent border-accent/30",
  info: "bg-info-soft text-info border-info/30",
  critical: "bg-critical-soft text-critical border-critical/30",
  high: "bg-high-soft text-high border-high/30",
  medium: "bg-medium-soft text-medium border-medium/30",
  violet: "bg-violet/10 text-violet border-violet/30",
};

export function Badge({ tone = "neutral", icon: Icon, children, title, className }: { tone?: Tone; icon?: LucideIcon; children: ReactNode; title?: string; className?: string }) {
  return (
    <span title={title} className={cx("inline-flex h-[22px] items-center gap-1 rounded-md border px-1.5 text-[11px] font-medium whitespace-nowrap", toneCls[tone], className)}>
      {Icon && <Icon className="size-3" aria-hidden />}
      {children}
    </span>
  );
}

/** Severity is never colour-only: each level carries an icon and a text label. */
export function SeverityBadge({ severity }: { severity: string }) {
  const map: Record<string, [Tone, LucideIcon, string]> = {
    critical: ["critical", AlertOctagon, "Critical"],
    high: ["high", ShieldAlert, "High"],
    warning: ["high", AlertTriangle, "Warning"],
    medium: ["medium", AlertTriangle, "Medium"],
    notice: ["medium", Info, "Notice"],
    low: ["info", Info, "Low"],
    info: ["info", Info, "Info"],
  };
  const [tone, icon, label] = map[severity] ?? ["neutral", Info, severity];
  return (
    <Badge tone={tone} icon={icon}>
      {label}
    </Badge>
  );
}

/** Distinguishes observed facts from derived values, as required throughout the spec. */
export function Provenance({ kind }: { kind: "measured" | "reported" | "estimated" | "inferred" | "heuristic" | "observed" }) {
  const map = {
    measured: ["accent", "Measured", "Read directly from the operating system or hardware."],
    observed: ["accent", "Observed", "Directly observed by ORBIT while running."],
    reported: ["info", "Reported", "Value reported by the device or firmware; ORBIT cannot verify it."],
    estimated: ["medium", "Estimate", "Calculated from other values; treat as approximate."],
    inferred: ["violet", "Inferred", "Context derived from observed data, not directly measured."],
    heuristic: ["high", "Heuristic", "A rule-based flag that deserves a look. It is not proof of a problem."],
  } as const;
  const [tone, label, title] = map[kind];
  return (
    <Badge tone={tone} title={title}>
      {label}
    </Badge>
  );
}

export function CapabilityBadge({ status }: { status: string }) {
  const map: Record<string, [Tone, LucideIcon, string]> = {
    supported: ["accent", CheckCircle2, "Supported"],
    partial: ["medium", CircleDashed, "Partial"],
    permission: ["high", Lock, "Needs admin"],
    unsupported: ["neutral", Ban, "Unsupported"],
    planned: ["info", CircleDashed, "Planned"],
  };
  const [tone, icon, label] = map[status] ?? ["neutral", Info, status];
  return (
    <Badge tone={tone} icon={icon}>
      {label}
    </Badge>
  );
}

// ---------------------------------------------------------------- page structure

export function PageHeader({
  icon: Icon,
  title,
  description,
  actions,
  meta,
}: {
  icon: LucideIcon;
  title: string;
  description: string;
  actions?: ReactNode;
  meta?: ReactNode;
}) {
  return (
    <header className="flex flex-wrap items-start gap-4 pb-5">
      <div className="grid size-11 shrink-0 place-items-center rounded-xl border border-accent/25 bg-accent-soft">
        <Icon className="size-5 text-accent" aria-hidden />
      </div>
      <div className="min-w-0 flex-1">
        <h1 className="font-display text-[22px] leading-tight font-semibold tracking-tight text-fg">{title}</h1>
        <p className="mt-1 max-w-3xl text-[13px] text-fg-muted">{description}</p>
        {meta && <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-fg-subtle">{meta}</div>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </header>
  );
}

export function UpdatedAt({ at, loading, onRefresh }: { at?: number; loading?: boolean; onRefresh?: () => void }) {
  return (
    <span className="inline-flex items-center gap-1.5 text-xs text-fg-subtle">
      {loading && <Loader size={14} />}
      {at ? `Updated ${relativeTime(new Date(at).toISOString())}` : "Loading…"}
      {onRefresh && (
        <button onClick={onRefresh} className="ml-1 rounded p-0.5 text-fg-muted hover:text-fg" aria-label="Refresh now" title="Refresh now">
          <RefreshCw className="size-3.5" />
        </button>
      )}
    </span>
  );
}

export function Stat({ label, value, sub, tone = "neutral", icon: Icon }: { label: string; value: ReactNode; sub?: ReactNode; tone?: "neutral" | "accent" | "info" | "violet" | "high" | "critical" | "medium"; icon?: LucideIcon }) {
  const color = { neutral: "text-fg", accent: "text-accent", info: "text-info", violet: "text-violet", high: "text-high", critical: "text-critical", medium: "text-medium" }[tone];
  return (
    <div className="min-w-0">
      <div className="flex items-center gap-1.5 text-xs text-fg-muted">
        {Icon && <Icon className="size-3.5" aria-hidden />}
        {label}
      </div>
      <div className={cx("tabular mt-1 truncate font-display text-xl font-semibold", color)}>{value}</div>
      {sub && <div className="mt-0.5 truncate text-xs text-fg-subtle">{sub}</div>}
    </div>
  );
}

export function Meter({ value, tone = "accent", label }: { value: number | null; tone?: "accent" | "info" | "violet" | "high" | "critical" | "medium"; label: string }) {
  const bg = { accent: "bg-accent", info: "bg-info", violet: "bg-violet", high: "bg-high", critical: "bg-critical", medium: "bg-medium" }[tone];
  const v = value == null ? 0 : Math.max(0, Math.min(100, value));
  return (
    <div className="h-1.5 w-full overflow-hidden rounded-full bg-line" role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={value ?? undefined}>
      <div className={cx("h-full rounded-full transition-[width] duration-500", bg)} style={{ width: `${v}%` }} />
    </div>
  );
}

// ---------------------------------------------------------------- states

/**
 * ORBIT's activity indicator: twelve rounded bars around a ring, each fading a step behind
 * the previous one so the brightness appears to rotate. Uses currentColor.
 */
export function Loader({ size = 20, className }: { size?: number; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" className={cx("orbit-loader shrink-0", className)} aria-hidden>
      {Array.from({ length: 12 }, (_, i) => (
        <rect
          key={i}
          x="10.75"
          y="1.5"
          width="2.5"
          height="6"
          rx="1.25"
          fill="currentColor"
          transform={`rotate(${i * 30} 12 12)`}
          style={{ animationDelay: `${-((12 - i) % 12) / 12}s` }}
        />
      ))}
    </svg>
  );
}

export function Spinner({ label = "Loading" }: { label?: string }) {
  return (
    <div className="flex items-center gap-2 text-[13px] text-fg-muted" role="status">
      <Loader size={16} className="text-fg" /> {label}…
    </div>
  );
}

export function LoadingBlock({ label, rows = 4 }: { label?: string; rows?: number }) {
  return (
    <div className="flex flex-col items-center justify-center gap-3 p-5 text-fg" role="status" aria-label={label ?? "Loading"} style={{ minHeight: Math.max(96, rows * 36) }}>
      <Loader size={30} />
      {label && <span className="text-xs text-fg-muted">{label}</span>}
    </div>
  );
}

export function EmptyState({ icon: Icon, title, body, action }: { icon: LucideIcon; title: string; body?: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center px-6 py-12 text-center">
      <div className="mb-3 grid size-12 place-items-center rounded-full border border-line-strong bg-panel-2">
        <Icon className="size-5 text-fg-muted" aria-hidden />
      </div>
      <h3 className="text-sm font-semibold text-fg">{title}</h3>
      {body && <div className="mt-1 max-w-md text-[13px] text-fg-muted">{body}</div>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

/** Chooses the right state for an error: permission, unsupported, not-desktop, or failure. */
export function ErrorState({ error, onRetry, compact }: { error: OrbitError; onRetry?: () => void; compact?: boolean }) {
  const map: Record<string, [LucideIcon, string, Tone]> = {
    permission_denied: [Lock, "Permission required", "high"],
    unsupported: [Ban, "Not supported on this system", "neutral"],
    not_desktop: [MonitorX, "Desktop app required", "info"],
    unavailable: [AlertTriangle, "Data unavailable", "medium"],
    not_found: [Info, "Not found", "neutral"],
    invalid_input: [AlertTriangle, "Invalid input", "medium"],
    cancelled: [Info, "Cancelled", "neutral"],
    internal: [AlertOctagon, "Something went wrong", "critical"],
  };
  const [Icon, title, tone] = map[error.kind] ?? map.internal;
  if (compact) {
    return (
      <div className={cx("flex items-start gap-2 rounded-lg border px-3 py-2 text-[13px]", toneCls[tone])} role="alert">
        <Icon className="mt-0.5 size-4 shrink-0" aria-hidden />
        <span>
          <strong className="font-semibold">{title}.</strong> <span className="text-fg-muted">{error.message}</span>
        </span>
      </div>
    );
  }
  return (
    <div className="flex flex-col items-center px-6 py-10 text-center" role="alert">
      <div className={cx("mb-3 grid size-12 place-items-center rounded-full border", toneCls[tone])}>
        <Icon className="size-5" aria-hidden />
      </div>
      <h3 className="text-sm font-semibold text-fg">{title}</h3>
      <p className="mt-1 max-w-lg text-[13px] break-words text-fg-muted">{error.message}</p>
      {onRetry && error.kind !== "not_desktop" && error.kind !== "unsupported" && (
        <Button className="mt-4" size="sm" icon={RefreshCw} onClick={onRetry}>
          Try again
        </Button>
      )}
    </div>
  );
}

export function Callout({ tone = "info", icon: Icon = Info, title, children }: { tone?: Tone; icon?: LucideIcon; title?: string; children: ReactNode }) {
  return (
    <div className={cx("flex items-start gap-2.5 rounded-lg border px-3.5 py-2.5 text-[13px]", toneCls[tone])}>
      <Icon className="mt-0.5 size-4 shrink-0" aria-hidden />
      <div className="text-fg-muted">
        {title && <strong className="mr-1 font-semibold text-fg">{title}</strong>}
        {children}
      </div>
    </div>
  );
}

export function KeyValue({ items }: { items: [string, ReactNode][] }) {
  return (
    <dl className="grid grid-cols-[minmax(110px,auto)_1fr] gap-x-4 gap-y-2 text-[13px]">
      {items.map(([k, v]) => (
        <div key={k} className="contents">
          <dt className="text-fg-muted">{k}</dt>
          <dd className="selectable min-w-0 break-words text-fg">{v ?? <span className="text-fg-subtle">Not available</span>}</dd>
        </div>
      ))}
    </dl>
  );
}

export function Tabs<T extends string>({ value, onChange, tabs }: { value: T; onChange: (v: T) => void; tabs: { id: T; label: string; count?: number }[] }) {
  return (
    <div role="tablist" className="inline-flex rounded-lg border border-line bg-bg-sunken p-0.5">
      {tabs.map((t) => (
        <button
          key={t.id}
          role="tab"
          aria-selected={value === t.id}
          onClick={() => onChange(t.id)}
          className={cx(
            "h-8 rounded-md px-3 text-[13px] transition-colors",
            value === t.id ? "bg-panel-2 font-medium text-fg shadow-sm" : "text-fg-muted hover:text-fg",
          )}
        >
          {t.label}
          {t.count != null && <span className="tabular ml-1.5 text-xs text-fg-subtle">{t.count}</span>}
        </button>
      ))}
    </div>
  );
}
