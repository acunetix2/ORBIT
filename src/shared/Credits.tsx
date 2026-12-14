import { api } from "./api";
import { cx } from "./ui";

export const AUTHOR = "acunetix2";
export const GITHUB = { handle: "acunetix2", url: "https://github.com/acunetix2" };
export const ITCH = { label: "ORBIT on itch.io", url: "https://acunetix2.itch.io/orbit" };

export function GitHubLogo({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 16 16" className={className} aria-hidden>
      <path
        fill="currentColor"
        d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0 0 16 8c0-4.42-3.58-8-8-8Z"
      />
    </svg>
  );
}

/** itch.io's storefront mark (simplified): an awning over a shop front. */
export function ItchLogo({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden>
      <rect width="24" height="24" rx="5" fill="#FA5C5C" />
      <path fill="#fff" d="M5.2 5.5h13.6l1.7 3.1v1.1a1.9 1.9 0 0 1-3.4 1.1 1.9 1.9 0 0 1-3.2 0 1.9 1.9 0 0 1-3.2 0 1.9 1.9 0 0 1-3.2 0 1.9 1.9 0 0 1-3.4-1.1V8.6l1.7-3.1Z" />
      <path fill="#fff" d="M5.4 11.9a2.9 2.9 0 0 0 2.7-.4 2.9 2.9 0 0 0 3.9.3 2.9 2.9 0 0 0 3.9-.3 2.9 2.9 0 0 0 2.7.4v5.3c0 .8-.6 1.3-1.4 1.3H6.8c-.8 0-1.4-.5-1.4-1.3v-5.3Z" />
      <path fill="#FA5C5C" d="M10.2 13.6h3.6c.5 0 .8.4.8.8v4.1H9.4v-4.1c0-.4.3-.8.8-.8Z" />
    </svg>
  );
}

/** "Built by acunetix2" with GitHub and itch.io links. */
export function Credits({ compact, className }: { compact?: boolean; className?: string }) {
  const open = (url: string) => void api.openExternal(url).catch(() => {});
  const link = "flex items-center gap-1.5 rounded-md text-fg-muted hover:text-fg";
  return (
    <div className={cx("flex flex-wrap items-center gap-x-3 gap-y-1", compact ? "text-[11px]" : "text-xs", className)}>
      <span className="text-fg-subtle">
        Built by <span className="font-medium text-fg">{AUTHOR}</span>
      </span>
      <button className={link} onClick={() => open(GITHUB.url)} title={`GitHub @${GITHUB.handle}`}>
        <GitHubLogo className={cx(compact ? "size-3.5" : "size-4", "text-fg")} />
        {!compact && <span>GitHub</span>}
      </button>
      <button className={link} onClick={() => open(ITCH.url)} title={ITCH.label}>
        <ItchLogo className={compact ? "size-3.5" : "size-4"} />
        {!compact && <span>itch.io</span>}
      </button>
    </div>
  );
}
