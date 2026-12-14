// App updates through winget (Windows Package Manager), which ships with Windows 10 and 11.
// Lists what winget can upgrade and runs one upgrade the user picked. winget matches installed
// programs to packages by name and publisher, so each row shows the package id it matched.
import { execFile } from "node:child_process";
import { join } from "node:path";
import { AppError, invalid } from "../lib/errors";

const WINGET = join(process.env.LOCALAPPDATA ?? "", "Microsoft", "WindowsApps", "winget.exe");
const ID = /^[A-Za-z0-9][\w.+-]{0,127}$/;
const SOURCES = new Set(["winget", "msstore"]);

export interface AppUpdate {
  name: string;
  id: string;
  version: string;
  available: string;
  source: string;
  /** winget shortened the id in its table, so ORBIT can't name the package exactly. */
  truncated: boolean;
}

export interface AppUpdates {
  available: boolean;
  reason: string | null;
  updates: AppUpdate[];
  checkedAt: string;
}

function run(args: string[], timeoutMs: number): Promise<{ code: number; text: string }> {
  return new Promise((resolve, reject) =>
    execFile(WINGET, args, { windowsHide: true, timeout: timeoutMs, encoding: "buffer", maxBuffer: 8 * 1024 * 1024 }, (err, out) => {
      const e = err as (NodeJS.ErrnoException & { killed?: boolean; code?: number | string }) | null;
      if (e?.code === "ENOENT") return reject(new AppError("unsupported", "winget isn't installed. Get “App Installer” from the Microsoft Store."));
      if (e?.killed) return reject(new AppError("unavailable", "winget didn't finish in time."));
      resolve({ code: typeof e?.code === "number" ? e.code : 0, text: Buffer.from(out ?? Buffer.alloc(0)).toString("utf8") });
    }),
  );
}

/**
 * Parse winget's upgrade table. Column positions come from the header line above the dashed
 * separator, so this works whatever language the headers are in. Progress spinners and the
 * summary lines after the table are ignored. Rows whose id ends in "…" were cut short by winget.
 */
export function parseUpgradeTable(text: string): AppUpdate[] {
  // Progress spinners redraw a line with "\r" (and sometimes backspaces); keep what ends up visible.
  const lines = text.split("\n").map((l) => (l.replace(/\r$/, "").split("\r").pop() ?? "").replace(/^.*[\b]/, ""));
  const sep = lines.findIndex((l) => /^-{20,}\s*$/.test(l));
  if (sep < 1) return [];
  const header = lines[sep - 1];
  const rows: string[] = [];
  for (const l of lines.slice(sep + 1)) {
    if (!l.trim()) break;
    rows.push(l);
  }
  // Candidate column starts: a word start in the header where every row has a space just before.
  const starts: number[] = [];
  for (let i = 0; i < header.length; i++) {
    if (header[i] === " " || (i > 0 && header[i - 1] !== " ")) continue;
    if (i === 0 || rows.every((r) => r.length <= i || r[i - 1] === " ")) starts.push(i);
  }
  if (starts.length < 5) return [];
  const cols = [starts[0], starts[1], starts[2], starts[3], starts[starts.length - 1]];
  const out: AppUpdate[] = [];
  for (const r of rows) {
    const cell = (k: number) => r.slice(cols[k], k + 1 < cols.length ? cols[k + 1] : undefined).trim();
    const [name, id, version, available, source] = [0, 1, 2, 3, 4].map(cell);
    if (!id || !available || !source) continue;
    const truncated = /…|\.\.\.$/.test(id);
    out.push({ name: name.replace(/…$/, "").trim(), id, version, available, source, truncated });
  }
  return out;
}

let cache: { at: number; value: AppUpdates } | null = null;

export async function list(force = false): Promise<AppUpdates> {
  if (process.platform !== "win32") throw new AppError("unsupported", "winget is Windows-only.");
  if (!force && cache && Date.now() - cache.at < 10 * 60_000) return cache.value;
  const { text } = await run(["upgrade", "--accept-source-agreements", "--disable-interactivity"], 120_000);
  const updates = parseUpgradeTable(text)
    // ORBIT itself isn't published on winget; a match is another package with the same name.
    .filter((u) => !/^orbit$/i.test(u.name));
  const value: AppUpdates = {
    available: true,
    reason: updates.length || /-{20,}/.test(text) || /no (installed )?package|no applicable|no available upgrade/i.test(text) ? null : text.trim().split("\n").pop()?.slice(0, 300) || null,
    updates,
    checkedAt: new Date().toISOString(),
  };
  cache = { at: Date.now(), value };
  return value;
}

export interface UpgradeResult {
  ok: boolean;
  exitCode: number;
  message: string;
}

/** Upgrade one package the user picked from the current list. The installer may ask for administrator approval itself. */
export async function upgrade(id: string, source: string): Promise<UpgradeResult> {
  if (!ID.test(id)) throw invalid("Not a winget package id");
  if (!SOURCES.has(source)) throw invalid("Unknown winget source");
  const listed = cache?.value.updates.find((u) => u.id === id && u.source === source);
  if (!listed || listed.truncated) throw invalid("That update isn't in the current list. Check again.");
  const { code } = await run(["upgrade", "--id", id, "--exact", "--source", source, "--silent", "--accept-package-agreements", "--accept-source-agreements", "--disable-interactivity"], 20 * 60_000);
  if (code === 0 && cache) cache.value = { ...cache.value, updates: cache.value.updates.filter((u) => u.id !== id) };
  return {
    ok: code === 0,
    exitCode: code,
    message:
      code === 0
        ? `Updated ${listed.name} to ${listed.available}.`
        : code === -1978335189 || code === 0x8a15002b
          ? `${listed.name} is already up to date.`
          : code === -1978334967 || code === 0x8a150109
            ? `${listed.name} must be closed first. Close it and try again.`
            : `winget couldn't update ${listed.name} (code ${code}). Nothing else was changed.`,
  };
}
