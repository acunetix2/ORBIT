import type { ReactNode } from "react";

/** Standard scrollable page body with an optional right-hand details panel. */
export function Page({ children, aside, scroll = true }: { children: ReactNode; aside?: ReactNode; scroll?: boolean }) {
  return (
    <div className="flex min-h-0 flex-1">
      <div className={scroll ? "min-w-0 flex-1 overflow-y-auto px-7 pt-4 pb-8" : "flex min-w-0 flex-1 flex-col px-7 pt-4 pb-6"}>{children}</div>
      {aside}
    </div>
  );
}
