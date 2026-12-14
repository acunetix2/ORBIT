// "What changed?": an hourly inventory of installed apps, drivers, startup apps, auto-start
// services and Windows updates, compared with the previous one. Differences go to
// system_change. On the first run each list is only remembered, except that apps and updates
// with an install date in the last 90 days are back-filled so the timeline isn't empty.
import { now, type Db } from "../db/database";
import { recordActivity } from "../db/repo";
import { ps } from "../platform/powershell";
import * as drivers from "./drivers";

export const CATEGORIES = ["app", "driver", "startup", "service", "update", "windows"] as const;
export type Category = (typeof CATEGORIES)[number];

export interface Item {
  name: string;
  value: string;
  /** Install date (YYYY-MM-DD), when the source knows it; used to back-fill the first run. */
  date?: string | null;
}

export interface Change {
  category: Category;
  kind: "added" | "removed" | "changed";
  name: string;
  detail: string | null;
}

/** Differences between two inventories of one category. */
export function diffState(category: Category, prev: Map<string, Item>, cur: Map<string, Item>): Change[] {
  const out: Change[] = [];
  for (const [k, c] of cur) {
    const p = prev.get(k);
    if (!p) out.push({ category, kind: "added", name: c.name, detail: c.value || null });
    else if (p.value !== c.value) out.push({ category, kind: "changed", name: c.name, detail: `${p.value || "–"} → ${c.value || "–"}` });
  }
  for (const [k, p] of prev) if (!cur.has(k)) out.push({ category, kind: "removed", name: p.name, detail: p.value || null });
  return out;
}

/** "20241130" or "2024-11-30" → "2024-11-30"; anything else → null. */
export function normDate(d: string | null | undefined): string | null {
  if (!d) return null;
  const m = /^(\d{4})-?(\d{2})-?(\d{2})/.exec(d.trim());
  if (!m) return null;
  const s = `${m[1]}-${m[2]}-${m[3]}`;
  return Number.isNaN(Date.parse(s)) ? null : s;
}

async function inventory(category: Category): Promise<Map<string, Item>> {
  const m = new Map<string, Item>();
  switch (category) {
    case "app":
      for (const r of await ps<{ n: string; v: string; d: string | null; s: string }>("apps", {}, 120_000)) {
        const name = r.n?.trim();
        if (name) m.set(`${name.toLowerCase()}|${r.s.startsWith("msix") ? "store" : "desktop"}`, { name, value: r.v?.trim() ?? "", date: normDate(r.d) });
      }
      break;
    case "driver":
      for (const d of (await drivers.scan(false)).drivers) if (d.hasDriver && d.version) m.set(d.deviceId, { name: d.deviceName, value: d.version });
      break;
    case "startup":
      for (const r of await ps<{ name: string; loc: string; scope: string; state: number }>("startup_items", {}, 30_000))
        m.set(`${r.scope}|${r.loc}|${r.name}`, { name: r.name.replace(/\.lnk$/i, ""), value: r.state < 0 || r.state % 2 === 0 ? "on" : "off" });
      break;
    case "service":
      for (const r of await ps<{ name: string; display: string }>("auto_services", {}, 30_000)) m.set(r.name, { name: r.display || r.name, value: "" });
      break;
    case "update":
    case "windows":
      for (const r of await ps<{ id: string; desc: string; on: string | null }>("win_updates", {}, 60_000)) {
        if (r.id === "__os") {
          if (category === "windows") m.set("build", { name: "Windows", value: r.desc });
        } else if (category === "update") m.set(r.id, { name: `${r.id}${r.desc ? ` · ${r.desc}` : ""}`, value: "", date: normDate(r.on) });
      }
      break;
  }
  return m;
}

function load(db: Db, category: Category): Map<string, Item> {
  const m = new Map<string, Item>();
  for (const r of db.all<{ key: string; value: string }>("SELECT key, value FROM system_state WHERE category = ?", category)) {
    try {
      const v = JSON.parse(r.value) as { n: string; v: string };
      m.set(r.key, { name: v.n, value: v.v });
    } catch {
      /* skip a damaged row */
    }
  }
  return m;
}

const BACKFILL_DAYS = 90;
let running = false;

/** Take a fresh inventory of every category and record what changed. */
export async function snapshot(db: Db): Promise<number> {
  if (running) return 0;
  running = true;
  let total = 0;
  try {
    for (const category of CATEGORIES) {
      let cur: Map<string, Item>;
      try {
        cur = await inventory(category);
      } catch {
        continue; // one source failing never blocks the others
      }
      if (!cur.size) continue;
      const prev = load(db, category);
      const ts = now();
      const rows: (Change & { ts: string })[] = [];
      if (!prev.size) {
        const since = Date.now() - BACKFILL_DAYS * 86400_000;
        for (const it of cur.values()) if (it.date && Date.parse(it.date) >= since) rows.push({ category, kind: "added", name: it.name, detail: it.value || null, ts: new Date(`${it.date}T12:00:00`).toISOString() });
      } else rows.push(...diffState(category, prev, cur).map((c) => ({ ...c, ts })));
      db.tx(() => {
        for (const r of rows) db.run("INSERT INTO system_change (ts, category, kind, name, detail) VALUES (?, ?, ?, ?, ?)", r.ts, r.category, r.kind, r.name.slice(0, 300), r.detail?.slice(0, 300) ?? null);
        db.run("DELETE FROM system_state WHERE category = ?", category);
        for (const [k, it] of cur) db.run("INSERT INTO system_state (category, key, value) VALUES (?, ?, ?)", category, k.slice(0, 400), JSON.stringify({ n: it.name, v: it.value }));
      });
      // New things that run on their own are worth a line in Activity History.
      if (prev.size && (category === "startup" || category === "service"))
        for (const r of rows.filter((x) => x.kind === "added"))
          recordActivity(db, { module: "changes", kind: `${category}_added`, severity: "notice", title: `New ${category === "startup" ? "startup app" : "auto-start service"}: ${r.name}` });
      total += rows.length;
    }
  } finally {
    running = false;
  }
  return total;
}

export function timeline(db: Db, days: number, category: string | null) {
  const since = new Date(Date.now() - days * 86400_000).toISOString();
  const changes = db.all<Change & { id: number; ts: string }>(
    `SELECT id, ts, category, kind, name, detail FROM system_change WHERE ts >= ? ${category ? "AND category = ?" : ""} ORDER BY ts DESC LIMIT 2000`,
    ...(category ? [since, category] : [since]),
  );
  const boots = db.all<{ bootAt: string; ms: number | null }>("SELECT boot_at AS bootAt, COALESCE(boot_ms, logon_ms) AS ms FROM boot_record WHERE boot_at >= ? ORDER BY boot_at DESC", since);
  const tracked = db.get<{ n: number }>("SELECT COUNT(DISTINCT category) AS n FROM system_state")?.n ?? 0;
  return { changes, boots, tracking: tracked > 0 };
}
