// Junk cleaner: temporary files, crash dumps, error reports, thumbnail and browser caches, and
// the Recycle Bin. Scanning only measures. Cleaning runs only for the categories the user ticked
// and confirmed, skips anything in use, never follows links out of a folder, and is logged.
import { lstat, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Db } from "../db/database";
import { recordActivity } from "../db/repo";
import { invalid } from "../lib/errors";
import { ps } from "../platform/powershell";

export type JunkId = "temp" | "wintemp" | "crash" | "wer" | "thumbs" | "shader" | "browser" | "recycle";

export interface JunkCategory {
  id: JunkId;
  label: string;
  detail: string;
  bytes: number;
  items: number;
  /** Only entries older than this many hours are removed (so running installers aren't broken). */
  minAgeHours: number;
  needsAdmin: boolean;
}

const LOCAL = process.env.LOCALAPPDATA ?? join(process.env.USERPROFILE ?? "C:\\Users\\Default", "AppData", "Local");
const WINDIR = process.env.SystemRoot ?? "C:\\Windows";

interface Def {
  id: JunkId;
  label: string;
  detail: string;
  minAgeHours: number;
  needsAdmin?: boolean;
  roots: () => Promise<{ dir: string; match?: RegExp }[]>;
}

async function browserCaches(): Promise<{ dir: string }[]> {
  const bases = [join(LOCAL, "Microsoft", "Edge", "User Data"), join(LOCAL, "Google", "Chrome", "User Data"), join(LOCAL, "BraveSoftware", "Brave-Browser", "User Data")];
  const out: { dir: string }[] = [];
  for (const b of bases) {
    let profiles: string[] = [];
    try {
      profiles = (await readdir(b)).filter((p) => p === "Default" || /^Profile \d+$/.test(p));
    } catch {
      continue;
    }
    for (const p of profiles) for (const c of [["Cache", "Cache_Data"], ["Code Cache"], ["GPUCache"]]) out.push({ dir: join(b, p, ...c) });
  }
  return out;
}

const DEFS: Def[] = [
  { id: "temp", label: "Temporary files", detail: "Your temp folder", minAgeHours: 24, roots: async () => (safeTemp(tmpdir()) ? [{ dir: tmpdir() }] : []) },
  { id: "wintemp", label: "Windows temp", detail: "C:\\Windows\\Temp (most files need administrator rights)", minAgeHours: 24, needsAdmin: true, roots: async () => [{ dir: join(WINDIR, "Temp") }] },
  { id: "crash", label: "Crash dumps", detail: "Memory dumps left by apps that crashed", minAgeHours: 0, roots: async () => [{ dir: join(LOCAL, "CrashDumps") }] },
  { id: "wer", label: "Error reports", detail: "Windows Error Reporting archive and queue", minAgeHours: 0, roots: async () => [{ dir: join(LOCAL, "Microsoft", "Windows", "WER", "ReportArchive") }, { dir: join(LOCAL, "Microsoft", "Windows", "WER", "ReportQueue") }] },
  { id: "thumbs", label: "Thumbnail cache", detail: "Rebuilt by Explorer when needed; files in use are skipped", minAgeHours: 0, roots: async () => [{ dir: join(LOCAL, "Microsoft", "Windows", "Explorer"), match: /^thumbcache_.*\.db$/i }] },
  { id: "shader", label: "DirectX shader cache", detail: "Rebuilt by games and apps when needed", minAgeHours: 0, roots: async () => [{ dir: join(LOCAL, "D3DSCache") }] },
  { id: "browser", label: "Browser caches", detail: "Edge, Chrome and Brave caches (not history, passwords or cookies). Close the browser first for best results.", minAgeHours: 0, roots: browserCaches },
];

const MAX_ENTRIES = 300_000;

/** Never clean a TEMP that points somewhere unusual (a drive root, the profile, Windows itself). */
export function safeTemp(dir: string): boolean {
  return /^[a-z]:\\.+\\(temp|tmp)\\?$/i.test(dir) && !/^[a-z]:\\(windows|users)\\?$/i.test(dir);
}

/** Size of a file or folder tree, never following links. */
async function measure(path: string, budget: { n: number }): Promise<number> {
  if (budget.n-- <= 0) return 0;
  let st;
  try {
    st = await lstat(path);
  } catch {
    return 0;
  }
  if (st.isSymbolicLink()) return 0;
  if (!st.isDirectory()) return st.size;
  let names: string[];
  try {
    names = await readdir(path);
  } catch {
    return 0;
  }
  let sum = 0;
  for (let i = 0; i < names.length; i += 48) {
    const part = await Promise.all(names.slice(i, i + 48).map((n) => measure(join(path, n), budget)));
    for (const v of part) sum += v;
  }
  return sum;
}

/** Top-level entries of a category that are old enough to remove. */
async function entries(def: Def): Promise<string[]> {
  const cutoff = Date.now() - def.minAgeHours * 3600_000;
  const out: string[] = [];
  for (const r of await def.roots()) {
    let names: string[];
    try {
      names = await readdir(r.dir);
    } catch {
      continue;
    }
    for (const n of names) {
      if (r.match && !r.match.test(n)) continue;
      const p = join(r.dir, n);
      try {
        const st = await lstat(p);
        if (def.minAgeHours > 0 && st.mtimeMs > cutoff) continue;
        out.push(p);
      } catch {
        /* gone */
      }
    }
  }
  return out;
}

export async function scan(): Promise<JunkCategory[]> {
  const budget = { n: MAX_ENTRIES };
  const cats: JunkCategory[] = [];
  for (const def of DEFS) {
    const list = await entries(def);
    let bytes = 0;
    for (let i = 0; i < list.length; i += 32) for (const v of await Promise.all(list.slice(i, i + 32).map((p) => measure(p, budget)))) bytes += v;
    cats.push({ id: def.id, label: def.label, detail: def.detail, bytes, items: list.length, minAgeHours: def.minAgeHours, needsAdmin: !!def.needsAdmin });
  }
  try {
    const [r] = await ps<{ n: number; size: number }>("recycle_info", {}, 60_000);
    cats.push({ id: "recycle", label: "Recycle Bin", detail: "Deleted files waiting in the Recycle Bin. Emptying it can't be undone.", bytes: Number(r?.size) || 0, items: Number(r?.n) || 0, minAgeHours: 0, needsAdmin: false });
  } catch {
    /* not available */
  }
  return cats;
}

export interface CleanResult {
  freedBytes: number;
  removed: number;
  skipped: number;
  byCategory: { id: JunkId; freedBytes: number; removed: number; skipped: number }[];
}

export async function clean(db: Db, ids: unknown): Promise<CleanResult> {
  if (!Array.isArray(ids) || !ids.length || ids.length > 10) throw invalid("Pick at least one category.");
  const valid = new Set<JunkId>([...DEFS.map((d) => d.id), "recycle"]);
  const pick = [...new Set(ids)].filter((x): x is JunkId => typeof x === "string" && valid.has(x as JunkId));
  if (!pick.length) throw invalid("Unknown category.");
  const res: CleanResult = { freedBytes: 0, removed: 0, skipped: 0, byCategory: [] };
  for (const id of pick) {
    const c = { id, freedBytes: 0, removed: 0, skipped: 0 };
    if (id === "recycle") {
      const before = await ps<{ n: number; size: number }>("recycle_info", {}, 60_000).catch(() => []);
      await ps("recycle_empty", {}, 120_000);
      const after = await ps<{ n: number; size: number }>("recycle_info", {}, 60_000).catch(() => []);
      c.freedBytes = Math.max(0, (Number(before[0]?.size) || 0) - (Number(after[0]?.size) || 0));
      c.removed = Math.max(0, (Number(before[0]?.n) || 0) - (Number(after[0]?.n) || 0));
      c.skipped = Number(after[0]?.n) || 0;
    } else {
      const def = DEFS.find((d) => d.id === id)!;
      for (const p of await entries(def)) {
        const size = await measure(p, { n: 50_000 });
        try {
          await rm(p, { recursive: true, force: false, maxRetries: 0 });
          c.freedBytes += size;
          c.removed++;
        } catch {
          // In use or protected: a partial removal still freed something.
          const left = await measure(p, { n: 50_000 });
          c.freedBytes += Math.max(0, size - left);
          c.skipped++;
        }
      }
    }
    res.freedBytes += c.freedBytes;
    res.removed += c.removed;
    res.skipped += c.skipped;
    res.byCategory.push(c);
  }
  const mb = (b: number) => `${(b / 1048576).toFixed(b > 1048576 * 10 ? 0 : 1)} MB`;
  recordActivity(db, {
    module: "storage",
    kind: "junk_cleaned",
    severity: "notice",
    title: `Cleaned junk files: ${mb(res.freedBytes)} freed`,
    detail: res.byCategory.map((c) => `${c.id}: ${mb(c.freedBytes)}, ${c.removed} removed, ${c.skipped} skipped (in use or protected)`).join("\n"),
  });
  return res;
}
