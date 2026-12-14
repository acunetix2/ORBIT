import { AlertTriangle, CheckCircle2, Download, Info, X, XCircle } from "lucide-react";
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { Button, TextInput, cx } from "./ui";
import { exportData } from "./export";
import { toOrbitError } from "./ipc";

// ---------------------------------------------------------------- dialog

export function Dialog({ open, onClose, title, children, footer, width = 480 }: { open: boolean; onClose: () => void; title: string; children: ReactNode; footer?: ReactNode; width?: number }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const prev = document.activeElement as HTMLElement | null;
    const el = ref.current;
    el?.querySelector<HTMLElement>("[data-autofocus], input, button")?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      if (e.key === "Tab" && el) {
        const f = el.querySelectorAll<HTMLElement>("button, input, select, textarea, [tabindex]:not([tabindex='-1'])");
        if (!f.length) return;
        const first = f[0];
        const last = f[f.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      prev?.focus();
    };
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/60 p-4" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div ref={ref} role="dialog" aria-modal="true" aria-label={title} className="w-full rounded-xl border border-line-strong bg-panel shadow-2xl" style={{ maxWidth: width }}>
        <div className="flex items-center justify-between border-b border-line px-5 py-3.5">
          <h2 className="text-[15px] font-semibold">{title}</h2>
          <button onClick={onClose} className="rounded p-1 text-fg-muted hover:bg-panel-2 hover:text-fg" aria-label="Close">
            <X className="size-4" />
          </button>
        </div>
        <div className="max-h-[70vh] overflow-auto px-5 py-4 text-[13px]">{children}</div>
        {footer && <div className="flex justify-end gap-2 border-t border-line px-5 py-3">{footer}</div>}
      </div>
    </div>
  );
}

/**
 * Confirmation for destructive or disruptive actions. With `typeToConfirm`, the user
 * must type the given word before the action is enabled.
 */
export function ConfirmDialog({
  open,
  onClose,
  onConfirm,
  title,
  children,
  confirmLabel,
  danger = true,
  typeToConfirm,
}: {
  open: boolean;
  onClose: () => void;
  onConfirm: () => Promise<void> | void;
  title: string;
  children: ReactNode;
  confirmLabel: string;
  danger?: boolean;
  typeToConfirm?: string;
}) {
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string>();
  useEffect(() => {
    if (open) {
      setTyped("");
      setErr(undefined);
      setBusy(false);
    }
  }, [open]);
  const ok = !typeToConfirm || typed.trim().toLowerCase() === typeToConfirm.toLowerCase();
  return (
    <Dialog
      open={open}
      onClose={busy ? () => {} : onClose}
      title={title}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={busy} data-autofocus>
            Cancel
          </Button>
          <Button
            variant={danger ? "danger" : "primary"}
            disabled={!ok}
            busy={busy}
            onClick={async () => {
              setBusy(true);
              setErr(undefined);
              try {
                await onConfirm();
                onClose();
              } catch (e) {
                setErr(toOrbitError(e).message);
              } finally {
                setBusy(false);
              }
            }}
          >
            {confirmLabel}
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        {danger && (
          <div className="flex items-start gap-2 text-high">
            <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
            <span className="text-fg-muted">This action affects your system and may not be reversible.</span>
          </div>
        )}
        <div className="text-fg-muted">{children}</div>
        {typeToConfirm && (
          <label className="block">
            <span className="mb-1 block text-xs text-fg-muted">
              Type <strong className="font-mono text-fg">{typeToConfirm}</strong> to confirm
            </span>
            <TextInput value={typed} onChange={(e) => setTyped(e.target.value)} className="w-full" autoComplete="off" />
          </label>
        )}
        {err && (
          <div className="rounded-lg border border-critical/30 bg-critical-soft px-3 py-2 text-critical" role="alert">
            {err}
          </div>
        )}
      </div>
    </Dialog>
  );
}

// ---------------------------------------------------------------- detail panel

export function DetailPanel({ open, onClose, title, subtitle, children }: { open: boolean; onClose: () => void; title: ReactNode; subtitle?: ReactNode; children: ReactNode }) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);
  if (!open) return null;
  return (
    <aside className="flex w-[380px] shrink-0 flex-col border-l border-line bg-panel" aria-label="Details">
      <div className="flex items-start gap-2 border-b border-line px-5 py-4">
        <div className="min-w-0 flex-1">
          <h2 className="truncate text-[15px] font-semibold">{title}</h2>
          {subtitle && <div className="mt-0.5 truncate text-xs text-fg-muted">{subtitle}</div>}
        </div>
        <button onClick={onClose} className="rounded p-1 text-fg-muted hover:bg-panel-2 hover:text-fg" aria-label="Close details">
          <X className="size-4" />
        </button>
      </div>
      <div className="min-h-0 flex-1 space-y-5 overflow-auto px-5 py-4">{children}</div>
    </aside>
  );
}

// ---------------------------------------------------------------- toasts

type ToastTone = "success" | "error" | "info";
interface ToastItem {
  id: number;
  tone: ToastTone;
  text: string;
}
const ToastCtx = createContext<(tone: ToastTone, text: string) => void>(() => {});

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const push = useCallback((tone: ToastTone, text: string) => {
    const id = Date.now() + Math.random();
    setItems((s) => [...s.slice(-3), { id, tone, text }]);
    window.setTimeout(() => setItems((s) => s.filter((t) => t.id !== id)), tone === "error" ? 7000 : 4000);
  }, []);
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div className="pointer-events-none fixed right-5 bottom-5 z-[60] flex w-[360px] flex-col gap-2" aria-live="polite">
        {items.map((t) => {
          const Icon = t.tone === "success" ? CheckCircle2 : t.tone === "error" ? XCircle : Info;
          return (
            <div
              key={t.id}
              className={cx(
                "pointer-events-auto flex items-start gap-2.5 rounded-lg border bg-panel px-3.5 py-2.5 text-[13px] shadow-xl",
                t.tone === "success" ? "border-accent/40" : t.tone === "error" ? "border-critical/40" : "border-info/40",
              )}
            >
              <Icon className={cx("mt-0.5 size-4 shrink-0", t.tone === "success" ? "text-accent" : t.tone === "error" ? "text-critical" : "text-info")} aria-hidden />
              <span className="break-words">{t.text}</span>
            </div>
          );
        })}
      </div>
    </ToastCtx.Provider>
  );
}

export const useToast = () => useContext(ToastCtx);

// ---------------------------------------------------------------- export menu

export function ExportMenu({ baseName, getRows, title, notes, disabled }: { baseName: string; getRows: () => Record<string, unknown>[]; title?: string; notes?: string; disabled?: boolean }) {
  const [open, setOpen] = useState(false);
  const toast = useToast();
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    window.addEventListener("mousedown", close);
    return () => window.removeEventListener("mousedown", close);
  }, [open]);
  const run = async (format: "csv" | "json" | "html") => {
    setOpen(false);
    try {
      const path = await exportData(baseName, format, getRows(), { title, notes });
      if (path) toast("success", `Exported to ${path}`);
    } catch (e) {
      toast("error", `Export failed: ${toOrbitError(e).message}`);
    }
  };
  return (
    <div className="relative" ref={ref}>
      <Button icon={Download} onClick={() => setOpen((o) => !o)} disabled={disabled} aria-haspopup="menu" aria-expanded={open}>
        Export
      </Button>
      {open && (
        <div role="menu" className="absolute right-0 z-30 mt-1 w-44 overflow-hidden rounded-lg border border-line-strong bg-panel py-1 shadow-xl">
          {(
            [
              ["csv", "CSV spreadsheet"],
              ["json", "JSON data"],
              ["html", "HTML report"],
            ] as const
          ).map(([f, l]) => (
            <button key={f} role="menuitem" className="block w-full px-3 py-2 text-left text-[13px] hover:bg-panel-2" onClick={() => void run(f)}>
              {l}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
