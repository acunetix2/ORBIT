// In-place updates. An ORBIT update is a new app.asar (the installed ORBIT.exe is the unmodified
// Electron runtime, which Smart App Control allows, plus resources/app.asar). ORBIT finds an update
// in one of three places, verifies it, and on the user's request swaps the file after it exits and
// starts again: no uninstall and no reinstall. Nothing is downloaded or applied automatically.
//
//  1. An update feed (Settings > Updates > Update source): an https URL to latest.json
//     { "version": "0.2.0", "url": "https://.../ORBIT-Update-0.2.0.asar", "sha256": "...", "notes": "..." }
//  2. An "ORBIT-Update-<version>.asar" file in the user's Downloads folder (found automatically).
//  3. A file the user picks.
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { app, net } from "electron";
import { basename, dirname, join } from "node:path";
import { invalid, unavailable } from "../lib/errors";
import { readInstallValue, sysTool, UNINSTALL_KEY, UNSAFE_PATH } from "../installer/shared";

// original-fs treats .asar files as plain files (Electron's fs would open them as folders).
// Outside Electron (unit tests) the plain fs module is the same thing.
const ofs: typeof import("node:fs") = (() => {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return require("original-fs");
  } catch {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return require("node:fs");
  }
})();

export type UpdateSource = "feed" | "downloads" | "file";

export interface UpdateInfo {
  currentVersion: string;
  packaged: boolean;
  checkedAt: string | null;
  state: "idle" | "checking" | "available" | "downloading" | "ready" | "up-to-date" | "error";
  available: { version: string; source: UpdateSource; notes: string | null; sizeBytes: number | null; location: string } | null;
  /** A verified package waiting to be applied. */
  ready: { version: string; path: string } | null;
  progress: number | null;
  error: string | null;
  feedUrl: string | null;
}

const FILE_RE = /^ORBIT-Update-(\d+\.\d+\.\d+)\.asar$/i;

/** -1, 0 or 1. Only plain x.y.z versions are compared. */
export function compareVersions(a: string, b: string): number {
  const pa = a.split(".").map((n) => parseInt(n, 10) || 0);
  const pb = b.split(".").map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < 3; i++) {
    if ((pa[i] ?? 0) !== (pb[i] ?? 0)) return (pa[i] ?? 0) > (pb[i] ?? 0) ? 1 : -1;
  }
  return 0;
}

let info: UpdateInfo = {
  currentVersion: app.getVersion(),
  packaged: app.isPackaged,
  checkedAt: null,
  state: "idle",
  available: null,
  ready: null,
  progress: null,
  error: null,
  feedUrl: null,
};

const pendingDir = () => join(app.getPath("userData"), "updates");
export const current = () => info;

/** Read package.json inside an .asar and check it is ORBIT and newer than this build. */
function inspectPackage(file: string): { version: string } {
  let pkg: { name?: unknown; version?: unknown; main?: unknown };
  try {
    // Electron's own fs reads inside the archive.
    pkg = JSON.parse(require("node:fs").readFileSync(join(file, "package.json"), "utf8"));
  } catch {
    throw invalid("That file isn't an ORBIT update package.");
  }
  if (pkg.name !== "orbit" || typeof pkg.version !== "string" || !/^\d+\.\d+\.\d+$/.test(pkg.version)) throw invalid("That file isn't an ORBIT update package.");
  return { version: pkg.version };
}

function sha256(file: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const h = createHash("sha256");
    ofs.createReadStream(file).on("data", (d) => h.update(d)).on("error", reject).on("end", () => resolve(h.digest("hex")));
  });
}

function findInDownloads(): { version: string; path: string; size: number } | null {
  let best: { version: string; path: string; size: number } | null = null;
  try {
    const dir = app.getPath("downloads");
    for (const name of ofs.readdirSync(dir)) {
      const m = FILE_RE.exec(name);
      if (!m) continue;
      if (!best || compareVersions(m[1], best.version) > 0) best = { version: m[1], path: join(dir, name), size: ofs.statSync(join(dir, name)).size };
    }
  } catch {
    /* Downloads folder unavailable */
  }
  return best;
}

interface Feed {
  version: string;
  url: string;
  sha256: string;
  notes?: string;
  size?: number;
}

async function readFeed(url: string): Promise<Feed | null> {
  const res = await net.fetch(url, { cache: "no-store" });
  if (!res.ok) throw unavailable(`The update source answered ${res.status}.`);
  const j = (await res.json()) as Partial<Feed>;
  if (typeof j.version !== "string" || !/^\d+\.\d+\.\d+$/.test(j.version)) throw unavailable("The update source didn't return a valid version.");
  if (typeof j.url !== "string" || !/^https:\/\//i.test(j.url)) throw unavailable("The update source must point to an https download.");
  if (typeof j.sha256 !== "string" || !/^[0-9a-f]{64}$/i.test(j.sha256)) throw unavailable("The update source didn't include a SHA-256 checksum.");
  return { version: j.version, url: j.url, sha256: j.sha256.toLowerCase(), notes: typeof j.notes === "string" ? j.notes.slice(0, 4000) : undefined, size: typeof j.size === "number" ? j.size : undefined };
}

let feedCache: Feed | null = null;

/** Look for a newer version (feed first, then Downloads). Never downloads the package itself. */
export async function check(feedUrl: string | null): Promise<UpdateInfo> {
  if (info.state === "downloading") return info;
  info = { ...info, state: "checking", error: null, feedUrl };
  try {
    let found: UpdateInfo["available"] = null;
    feedCache = null;
    if (feedUrl) {
      const f = await readFeed(feedUrl);
      if (f && compareVersions(f.version, info.currentVersion) > 0) {
        feedCache = f;
        found = { version: f.version, source: "feed", notes: f.notes ?? null, sizeBytes: f.size ?? null, location: f.url };
      }
    }
    const local = findInDownloads();
    if (local && compareVersions(local.version, info.currentVersion) > 0 && (!found || compareVersions(local.version, found.version) > 0)) {
      found = { version: local.version, source: "downloads", notes: null, sizeBytes: local.size, location: local.path };
    }
    const readyStillNewer = info.ready && compareVersions(info.ready.version, info.currentVersion) > 0 ? info.ready : null;
    info = { ...info, checkedAt: new Date().toISOString(), available: found, ready: readyStillNewer, state: readyStillNewer ? "ready" : found ? "available" : "up-to-date" };
  } catch (e) {
    info = { ...info, checkedAt: new Date().toISOString(), state: "error", error: (e as Error).message };
  }
  return info;
}

/** Copy a candidate package into ORBIT's own folder and verify it. */
async function stage(src: string, expectedSha: string | null): Promise<UpdateInfo> {
  const { version } = inspectPackage(src);
  if (compareVersions(version, info.currentVersion) <= 0) throw invalid(`That package is version ${version}; this ORBIT is already ${info.currentVersion}.`);
  if (expectedSha && (await sha256(src)) !== expectedSha) throw invalid("The download doesn't match its checksum, so it was discarded.");
  ofs.mkdirSync(pendingDir(), { recursive: true });
  const dest = join(pendingDir(), `orbit-${version}.asar`);
  if (src !== dest) ofs.copyFileSync(src, dest);
  inspectPackage(dest);
  info = { ...info, state: "ready", ready: { version, path: dest }, progress: null, error: null };
  return info;
}

/** Get the available update ready to apply (downloads it when it comes from the feed). */
export async function prepare(onProgress: (p: number) => void): Promise<UpdateInfo> {
  const a = info.available;
  if (!a) throw invalid("No update is available. Check again first.");
  try {
    if (a.source === "feed") {
      if (!feedCache) throw invalid("Check for updates again first.");
      info = { ...info, state: "downloading", progress: 0, error: null };
      const res = await net.fetch(feedCache.url);
      if (!res.ok || !res.body) throw unavailable(`The download failed (${res.status}).`);
      const total = Number(res.headers.get("content-length")) || feedCache.size || 0;
      ofs.mkdirSync(pendingDir(), { recursive: true });
      const tmp = join(pendingDir(), "download.part");
      const out = ofs.createWriteStream(tmp);
      let got = 0;
      const reader = res.body.getReader();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        got += value.length;
        if (got > 400 << 20) throw unavailable("The download is larger than any ORBIT package should be.");
        if (!out.write(value)) await new Promise((r) => out.once("drain", r));
        if (total) {
          info = { ...info, progress: Math.min(1, got / total) };
          onProgress(info.progress!);
        }
      }
      await new Promise<void>((r, j) => out.end((e?: Error | null) => (e ? j(e) : r())));
      const r = await stage(tmp, feedCache.sha256);
      ofs.rmSync(tmp, { force: true });
      return r;
    }
    return await stage(a.location, null);
  } catch (e) {
    info = { ...info, state: "error", progress: null, error: (e as Error).message };
    throw e;
  }
}

/** A file the user picked in a dialog. */
export async function prepareFromFile(file: string): Promise<UpdateInfo> {
  if (!/\.asar$/i.test(file)) throw invalid("Choose an ORBIT-Update-<version>.asar file.");
  const r = await stage(file, null);
  return r;
}

/**
 * The swap step as a batch file. A file, not a one-line `cmd /c`: on one line, cmd folds
 * everything after a `for` loop into the loop body, so the old swap ran while ORBIT was still
 * open (and failed) and relaunched the old version. Here the wait is a real loop and each step
 * runs once, in order: wait for ORBIT to exit, keep the old file, copy the new one (retrying while
 * helpers let go), roll back if it never succeeds, start ORBIT, delete the script.
 */
export function swapScript(o: { pid: number; sys: string; target: string; ready: string; exe: string }): string {
  const { pid, sys, target, ready, exe } = o;
  const ping = (n: number) => `"${sys}\\System32\\ping.exe" -n ${n} 127.0.0.1 >nul`;
  return [
    "@echo off",
    "set n=0",
    ":wait",
    // Through a file, not a pipe: started detached with no console, `tasklist | find` never closes
    // the pipe and find waits forever.
    `"${sys}\\System32\\tasklist.exe" /FI "PID eq ${pid}" /NH >"%~dp0orbit-pid.txt" 2>nul`,
    `"${sys}\\System32\\find.exe" "${pid}" "%~dp0orbit-pid.txt" >nul 2>nul || goto swap`,
    "set /a n+=1",
    "if %n% geq 90 goto swap",
    ping(2),
    "goto wait",
    ":swap",
    ping(3),
    `copy /y "${target}" "${target}.previous" >nul`,
    "set tries=0",
    ":copy",
    `copy /y "${ready}" "${target}" >nul && goto ok`,
    "set /a tries+=1",
    `if %tries% lss 10 (${ping(2)} & goto copy)`,
    `copy /y "${target}.previous" "${target}" >nul`,
    "goto start",
    ":ok",
    `del /q "${ready}"`,
    ":start",
    `del /q "%~dp0orbit-pid.txt" 2>nul`,
    `start "" "${exe}"`,
    `(goto) 2>nul & del "%~f0"`,
  ].join("\r\n");
}

/**
 * Swap resources/app.asar for the verified package after ORBIT exits, then start ORBIT again,
 * keeping the previous version as app.asar.previous so a failed copy is rolled back.
 */
export async function apply(quit: () => void) {
  if (!app.isPackaged) throw invalid("Updates apply to the installed ORBIT, not a development build.");
  const ready = info.ready;
  if (!ready || !ofs.existsSync(ready.path)) throw invalid("No verified update is waiting.");
  const exe = process.execPath;
  const target = join(dirname(exe), "resources", "app.asar");
  for (const p of [exe, target, ready.path]) if (UNSAFE_PATH.test(p)) throw invalid("ORBIT's folder path contains characters that can't be used safely for an update.");
  // cmd reads batch files in the console code page, so paths outside ASCII can't be written safely.
  if ([exe, target, ready.path].some((p) => /[^\x20-\x7e]/.test(p))) throw invalid("ORBIT's folder path has characters the update step can't handle. Use the Setup to update instead.");
  const sys = process.env.SystemRoot ?? "C:\\Windows";
  const script = swapScript({ pid: process.pid, sys, target, ready: ready.path, exe });
  const scriptPath = join(pendingDir(), "apply-update.cmd");
  ofs.writeFileSync(scriptPath, script + "\r\n", "utf8");
  // Keep the "Apps" list in Windows Settings showing the right version.
  if (await readInstallValue("InstallLocation")) await sysTool("reg.exe", ["add", UNINSTALL_KEY, "/v", "DisplayVersion", "/t", "REG_SZ", "/d", ready.version, "/f"]).catch(() => {});
  spawn(join(sys, "System32", "cmd.exe"), ["/d", "/c", `"${scriptPath}"`], {
    detached: true,
    stdio: "ignore",
    windowsHide: true,
    windowsVerbatimArguments: true,
  }).unref();
  quit();
}

export const fileLabel = (p: string) => basename(p);
