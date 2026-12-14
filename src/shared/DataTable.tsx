import { useVirtualizer } from "@tanstack/react-virtual";
import { ArrowDown, ArrowUp } from "lucide-react";
import { useMemo, useRef, useState, type ReactNode } from "react";
import { cx } from "./ui";

export interface Column<T> {
  id: string;
  header: string;
  width?: string;
  cell: (row: T) => ReactNode;
  /** Value used for sorting; omit to make the column unsortable. */
  sort?: (row: T) => string | number | null | undefined;
  align?: "left" | "right";
}

/** Virtualised, sortable table for dense technical data. */
export function DataTable<T>({
  rows,
  columns,
  rowKey,
  onRowClick,
  selectedKey,
  height = "100%",
  rowHeight = 36,
  empty,
  initialSort,
  rowClassName,
}: {
  rows: T[];
  columns: Column<T>[];
  rowKey: (row: T) => string;
  onRowClick?: (row: T) => void;
  selectedKey?: string | null;
  height?: string | number;
  rowHeight?: number;
  empty?: ReactNode;
  initialSort?: { id: string; dir: "asc" | "desc" };
  rowClassName?: (row: T) => string | undefined;
}) {
  const [sort, setSort] = useState(initialSort);
  const sorted = useMemo(() => {
    const col = columns.find((c) => c.id === sort?.id);
    if (!col?.sort || !sort) return rows;
    const get = col.sort;
    const dir = sort.dir === "asc" ? 1 : -1;
    return [...rows].sort((a, b) => {
      const va = get(a);
      const vb = get(b);
      if (va == null && vb == null) return 0;
      if (va == null) return 1;
      if (vb == null) return -1;
      return (typeof va === "number" && typeof vb === "number" ? va - vb : String(va).localeCompare(String(vb), undefined, { numeric: true })) * dir;
    });
  }, [rows, columns, sort]);

  const parentRef = useRef<HTMLDivElement>(null);
  const virt = useVirtualizer({ count: sorted.length, getScrollElement: () => parentRef.current, estimateSize: () => rowHeight, overscan: 12 });
  const template = columns.map((c) => c.width ?? "minmax(0,1fr)").join(" ");

  return (
    <div className="flex min-h-0 flex-col" style={{ height }} role="table" aria-rowcount={sorted.length}>
      <div className="grid shrink-0 overflow-hidden border-b border-line bg-panel-2/60 text-[11px] font-semibold tracking-wide text-fg-muted uppercase" style={{ gridTemplateColumns: template, scrollbarGutter: "stable" }} role="row">
        {columns.map((c) => {
          const active = sort?.id === c.id;
          return (
            <div key={c.id} role="columnheader" aria-sort={active ? (sort!.dir === "asc" ? "ascending" : "descending") : "none"} className={cx("px-3 py-2", c.align === "right" && "text-right")}>
              {c.sort ? (
                <button
                  className={cx("inline-flex items-center gap-1 uppercase hover:text-fg", active && "text-fg")}
                  onClick={() => setSort({ id: c.id, dir: active && sort!.dir === "asc" ? "desc" : "asc" })}
                >
                  {c.header}
                  {active && (sort!.dir === "asc" ? <ArrowUp className="size-3" /> : <ArrowDown className="size-3" />)}
                </button>
              ) : (
                c.header
              )}
            </div>
          );
        })}
      </div>
      {sorted.length === 0 ? (
        <div className="flex-1">{empty}</div>
      ) : (
        <div ref={parentRef} className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto" style={{ scrollbarGutter: "stable" }}>
          <div style={{ height: virt.getTotalSize(), position: "relative" }}>
            {virt.getVirtualItems().map((vi) => {
              const row = sorted[vi.index];
              const key = rowKey(row);
              return (
                <div
                  key={key}
                  role="row"
                  tabIndex={onRowClick ? 0 : undefined}
                  onClick={() => onRowClick?.(row)}
                  onKeyDown={(e) => {
                    if (onRowClick && (e.key === "Enter" || e.key === " ")) {
                      e.preventDefault();
                      onRowClick(row);
                    }
                  }}
                  className={cx(
                    "absolute inset-x-0 grid items-center border-b border-line/60 text-[13px]",
                    onRowClick && "cursor-pointer hover:bg-panel-2/70",
                    selectedKey === key && "bg-accent-soft hover:bg-accent-soft",
                    rowClassName?.(row),
                  )}
                  style={{ top: vi.start, height: vi.size, gridTemplateColumns: template }}
                >
                  {columns.map((c) => (
                    <div key={c.id} role="cell" className={cx("min-w-0 truncate px-3", c.align === "right" && "text-right")}>
                      {c.cell(row)}
                    </div>
                  ))}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
