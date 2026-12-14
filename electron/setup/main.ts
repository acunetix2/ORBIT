// ORBIT Setup: an installation wizard that runs on the stock Electron runtime (allowed by Smart App
// Control), copies that runtime plus ORBIT's app.asar into the chosen folder, and registers ORBIT
// for the current user. No admin rights, no PowerShell, no shell strings.
// When ORBIT is already installed it offers an update instead: a patch (only app.asar and the icon
// are replaced) when the installed runtime is identical, otherwise a full in-place refresh. User data
// in %APPDATA% and the user's shortcut/start-up choices are kept either way.
import { app, BrowserWindow, dialog, ipcMain, nativeImage, shell } from "electron";
import { spawn } from "node:child_process";
import type * as FS from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, parse, relative, resolve } from "node:path";
import { APP_ID, OPTIONS_FILE, readInstallValue, shortcutPaths, sysTool, UNINSTALL_KEY, UNSAFE_PATH, type InstallOptions } from "../installer/shared";

// Electron's fs treats *.asar files as folders; the installer must copy them as plain files.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const fs: typeof FS = require("original-fs");

const runtimeDir = dirname(process.execPath);
const payloadDir = join(process.resourcesPath, "payload");
const version = (() => {
  try {
    return (JSON.parse(fs.readFileSync(join(payloadDir, "version.json"), "utf8")) as { version: string }).version;
  } catch {
    return app.getVersion();
  }
})();
const icon = nativeImage.createFromPath(join(payloadDir, "orbit.ico"));

// Keep Setup's own Chromium profile out of %APPDATA%.
app.setPath("userData", join(app.getPath("temp"), "orbit-setup"));
app.setAppUserModelId(`${APP_ID}.setup`);
app.enableSandbox();

interface Plan {
  files: { from: string; to: string; size: number }[];
  bytes: number;
}

/** Everything to copy: the runtime (minus Setup's own app), the exe as ORBIT.exe, and ORBIT itself. */
function plan(dest: string): Plan {
  const files: Plan["files"] = [];
  const walk = (dir: string) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, e.name);
      const rel = relative(runtimeDir, full);
      if (rel === "resources") {
        // Only Electron's own resources, never Setup's app or the payload folder.
        for (const r of fs.readdirSync(full, { withFileTypes: true })) {
          if (r.isFile() && r.name !== "app.asar") files.push({ from: join(full, r.name), to: join(dest, "resources", r.name), size: fs.statSync(join(full, r.name)).size });
        }
        continue;
      }
      if (dir === runtimeDir && e.name === "README.txt") continue; // Setup's own instructions
      if (e.isDirectory()) walk(full);
      else if (full === process.execPath) files.push({ from: full, to: join(dest, "ORBIT.exe"), size: fs.statSync(full).size });
      else files.push({ from: full, to: join(dest, rel), size: fs.statSync(full).size });
    }
  };
  walk(runtimeDir);
  for (const [from, to] of [
    ["app.asar", join("resources", "app.asar")],
    ["orbit.ico", "orbit.ico"],
  ]) {
    files.push({ from: join(payloadDir, from), to: join(dest, to), size: fs.statSync(join(payloadDir, from)).size });
  }
  return { files, bytes: files.reduce((n, f) => n + f.size, 0) };
}

/** Turns what the user typed or picked into the real install folder, or explains why it can't be used. */
function resolveDest(input: unknown): string {
  if (typeof input !== "string" || !input.trim()) throw new Error("Choose a folder to install ORBIT in.");
  let d = resolve(input.trim());
  if (!isAbsolute(input.trim()) || !/^[a-zA-Z]:\\/.test(d)) throw new Error("Use a full folder path on a drive, like C:\\Users\\you\\Apps\\ORBIT.");
  if (d.length > 180) throw new Error("That path is too long. Choose a shorter folder.");
  if (UNSAFE_PATH.test(d.slice(2))) throw new Error('Folder names can\'t contain " % < > | ? or *.');
  const lower = d.toLowerCase();
  const windir = (process.env.SystemRoot ?? "C:\\Windows").toLowerCase();
  if (lower === windir || lower.startsWith(windir + "\\")) throw new Error("ORBIT can't be installed inside the Windows folder.");
  if (lower.startsWith(runtimeDir.toLowerCase())) throw new Error("Choose a folder outside the Setup folder.");
  // Never install into (and later uninstall) a drive root or an unrelated folder that already has files.
  if (d === parse(d).root) d = join(d, "ORBIT");
  else if (fs.existsSync(d) && fs.readdirSync(d).length > 0 && !fs.existsSync(join(d, "ORBIT.exe"))) d = join(d, "ORBIT");
  return d;
}

async function orbitRunning(): Promise<boolean> {
  try {
    const out = await sysTool("tasklist.exe", ["/FI", "IMAGENAME eq ORBIT.exe", "/FO", "CSV", "/NH"]);
    return /"ORBIT\.exe"/i.test(out);
  } catch {
    return false;
  }
}

/** Marker the wizard looks for to offer "Close ORBIT and continue". */
const RUNNING = "ORBIT_RUNNING";
const runningError = () => new Error(`${RUNNING}: ORBIT is running. Setup needs to close it before updating.`);

/** Closes ORBIT at the user's explicit request (the wizard asks first): only ORBIT.exe, never anything else. */
async function closeOrbit(): Promise<boolean> {
  // ORBIT may live in the tray, where a polite close only hides the window; so end it outright.
  // Its database is write-ahead logged, so nothing already saved is lost.
  try {
    await sysTool("taskkill.exe", ["/IM", "ORBIT.exe", "/T", "/F"]);
  } catch {
    /* not running, or already gone */
  }
  for (let i = 0; i < 20; i++) {
    if (!(await orbitRunning())) return true;
    await new Promise((r) => setTimeout(r, 250));
  }
  return false;
}

/** -1, 0 or 1 comparing dotted versions numerically. */
function compareVersions(a: string, b: string): number {
  const pa = a.split(/[.+-]/).map((n) => parseInt(n, 10) || 0);
  const pb = b.split(/[.+-]/).map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d) return Math.sign(d);
  }
  return 0;
}

/** True when the installed Electron runtime matches Setup's byte-for-byte in size, so only ORBIT's own files need replacing. */
function patchable(dest: string): boolean {
  try {
    for (const f of plan(dest).files) {
      if (f.to.endsWith(join("resources", "app.asar")) || f.to.endsWith("orbit.ico")) continue;
      if (!fs.existsSync(f.to) || fs.statSync(f.to).size !== f.size) return false;
    }
    return true;
  } catch {
    return false;
  }
}

function freeBytes(dir: string): number | null {
  try {
    let probe = dir;
    while (!fs.existsSync(probe) && dirname(probe) !== probe) probe = dirname(probe);
    const s = fs.statfsSync(probe);
    return s.bavail * s.bsize;
  } catch {
    return null;
  }
}

interface InstallRequest extends InstallOptions {
  dir: string;
  desktopShortcut: boolean;
  startMenuShortcut: boolean;
}

type Progress = (p: { step: string; done: number; total: number; file?: string }) => void;

/** Replaces a file through a temporary copy, keeping the old one as <name>.previous until the swap succeeds. */
async function swapFile(from: string, to: string) {
  const tmp = `${to}.new`;
  const prev = `${to}.previous`;
  await fs.promises.copyFile(from, tmp);
  if (fs.existsSync(prev)) fs.rmSync(prev, { force: true });
  if (fs.existsSync(to)) fs.renameSync(to, prev);
  try {
    fs.renameSync(tmp, to);
  } catch (e) {
    if (fs.existsSync(prev)) fs.renameSync(prev, to);
    fs.rmSync(tmp, { force: true });
    throw e;
  }
}

async function register(dest: string, bytes: number, fresh: boolean) {
  const exe = join(dest, "ORBIT.exe");
  const values: [string, "REG_SZ" | "REG_DWORD", string][] = [
    ["DisplayName", "REG_SZ", "ORBIT"],
    ["DisplayVersion", "REG_SZ", version],
    ["Publisher", "REG_SZ", "ORBIT"],
    ["DisplayIcon", "REG_SZ", join(dest, "orbit.ico")],
    ["InstallLocation", "REG_SZ", dest],
    ["UninstallString", "REG_SZ", `"${exe}" --uninstall`],
    ["EstimatedSize", "REG_DWORD", String(Math.round(bytes / 1024))],
    ["NoModify", "REG_DWORD", "1"],
    ["NoRepair", "REG_DWORD", "1"],
  ];
  if (fresh) values.push(["InstallDate", "REG_SZ", new Date().toISOString().slice(0, 10).replaceAll("-", "")]);
  for (const [name, type, data] of values) await sysTool("reg.exe", ["add", UNINSTALL_KEY, "/v", name, "/t", type, "/d", data, "/f"]);
}

/**
 * Updates the existing install in place. Patch when the runtime is unchanged (only app.asar and the
 * icon are swapped, with the old app.asar kept as a fallback); otherwise refresh every file.
 * Leaves the user's shortcuts as they chose them (only refreshing ones that exist) and their settings.
 */
async function update(progress: Progress) {
  const dest = existingDir();
  if (!dest) throw new Error("ORBIT isn't installed on this account any more. Go back and choose Install.");
  if (await orbitRunning()) throw runningError();
  const p = plan(dest);

  if (patchable(dest)) {
    const files = p.files.filter((f) => f.to.endsWith(join("resources", "app.asar")) || f.to.endsWith("orbit.ico"));
    const total = files.reduce((n, f) => n + f.size, 0);
    let done = 0;
    progress({ step: "Patching ORBIT", done, total });
    for (const f of files) {
      await swapFile(f.from, f.to);
      done += f.size;
      progress({ step: "Patching ORBIT", done, total, file: basename(f.to) });
    }
    fs.writeFileSync(join(dest, "version.txt"), `ORBIT ${version}\n`);
    progress({ step: "Updating the Settings › Apps entry", done, total });
    await register(dest, p.bytes, false);
    progress({ step: "Done", done: total, total });
    return { dest, patched: true };
  }

  const free = freeBytes(dest);
  if (free !== null && free < p.bytes * 0.5) throw new Error(`Not enough free space on ${parse(dest).root}. The update needs about ${mb(p.bytes)}.`);
  let done = 0;
  let last = 0;
  for (const f of p.files) {
    fs.mkdirSync(dirname(f.to), { recursive: true });
    if (f.to.endsWith(join("resources", "app.asar"))) await swapFile(f.from, f.to);
    else await fs.promises.copyFile(f.from, f.to);
    done += f.size;
    if (done - last > 2_000_000 || done === p.bytes) {
      last = done;
      progress({ step: "Updating files", done, total: p.bytes, file: basename(f.to) });
    }
  }
  fs.writeFileSync(join(dest, "version.txt"), `ORBIT ${version}\n`);
  progress({ step: "Refreshing shortcuts", done, total: p.bytes });
  const links = shortcutPaths(app.getPath("appData"), app.getPath("desktop"));
  const link = { target: join(dest, "ORBIT.exe"), cwd: dest, icon: join(dest, "orbit.ico"), iconIndex: 0, appUserModelId: APP_ID, description: "ORBIT: unified desktop system monitor" };
  for (const path of [links.startMenu, links.desktop]) if (fs.existsSync(path)) shell.writeShortcutLink(path, "replace", link);
  progress({ step: "Updating the Settings › Apps entry", done, total: p.bytes });
  await register(dest, p.bytes, false);
  progress({ step: "Done", done: p.bytes, total: p.bytes });
  return { dest, patched: false };
}

let existingDir: () => string | null = () => null;

async function install(req: InstallRequest, progress: Progress) {
  const dest = resolveDest(req.dir);
  if (await orbitRunning()) throw runningError();
  const p = plan(dest);
  const free = freeBytes(dest);
  if (free !== null && free < p.bytes * 1.05) throw new Error(`Not enough free space on ${parse(dest).root}. ORBIT needs ${mb(p.bytes)}.`);

  progress({ step: "Preparing the folder", done: 0, total: p.bytes });
  // Updating: replace the previous version's files entirely (user data lives in %APPDATA%, not here).
  if (fs.existsSync(join(dest, "ORBIT.exe"))) fs.rmSync(dest, { recursive: true, force: true, maxRetries: 3 });
  fs.mkdirSync(dest, { recursive: true });

  let done = 0;
  let last = 0;
  for (const f of p.files) {
    fs.mkdirSync(dirname(f.to), { recursive: true });
    await fs.promises.copyFile(f.from, f.to);
    done += f.size;
    if (done - last > 2_000_000 || done === p.bytes) {
      last = done;
      progress({ step: "Copying files", done, total: p.bytes, file: basename(f.to) });
    }
  }

  progress({ step: "Saving your choices", done, total: p.bytes });
  const options: InstallOptions = { runInBackground: !!req.runInBackground, startAtLogin: !!req.startAtLogin };
  fs.writeFileSync(join(dest, OPTIONS_FILE), JSON.stringify(options));
  fs.writeFileSync(join(dest, "version.txt"), `ORBIT ${version}\n`);

  progress({ step: "Creating shortcuts", done, total: p.bytes });
  const links = shortcutPaths(app.getPath("appData"), app.getPath("desktop"));
  const link = { target: join(dest, "ORBIT.exe"), cwd: dest, icon: join(dest, "orbit.ico"), iconIndex: 0, appUserModelId: APP_ID, description: "ORBIT: unified desktop system monitor" };
  for (const [want, path] of [
    [req.startMenuShortcut, links.startMenu],
    [req.desktopShortcut, links.desktop],
  ] as const) {
    if (want) {
      fs.mkdirSync(dirname(path), { recursive: true });
      if (!shell.writeShortcutLink(path, "replace", link) && !shell.writeShortcutLink(path, "create", link)) throw new Error(`Couldn't create the shortcut ${path}.`);
    } else fs.rmSync(path, { force: true });
  }

  progress({ step: "Registering ORBIT in Settings › Apps", done, total: p.bytes });
  await register(dest, p.bytes, true);

  progress({ step: "Done", done: p.bytes, total: p.bytes });
  return { dest };
}

const mb = (b: number) => `${Math.round(b / 1048576)} MB`;

let win: BrowserWindow | null = null;
let busy = false;

app.whenReady().then(async () => {
  const existing = await readInstallValue("InstallLocation");
  const existingVersion = existing ? await readInstallValue("DisplayVersion") : null;
  const defaultDir = existing && fs.existsSync(join(existing, "ORBIT.exe")) ? existing : join(process.env.LOCALAPPDATA ?? join(homedir(), "AppData", "Local"), "Programs", "ORBIT");

  const trusted = (url: string) => url.startsWith("file:") && url.includes("/index.html");
  const handle = (name: string, fn: (arg: unknown) => unknown) =>
    ipcMain.handle(`setup:${name}`, async (e, arg: unknown) => {
      if (!e.senderFrame || !trusted(e.senderFrame.url)) throw new Error("untrusted sender");
      return fn(arg);
    });

  existingDir = () => (existing && fs.existsSync(join(existing, "ORBIT.exe")) ? existing : null);

  handle("info", async () => {
    const bytes = plan(defaultDir).bytes;
    const dir = existingDir();
    return {
      version,
      defaultDir,
      bytes,
      running: await orbitRunning(),
      existing: dir
        ? { dir, version: existingVersion, compare: existingVersion ? compareVersions(version, existingVersion) : 1, patch: patchable(dir), patchBytes: fs.statSync(join(payloadDir, "app.asar")).size }
        : null,
    };
  });
  handle("isRunning", () => orbitRunning());
  handle("closeOrbit", () => closeOrbit());
  handle("checkDir", (dir) => {
    try {
      const d = resolveDest(dir);
      return { ok: true, dir: d, free: freeBytes(d) };
    } catch (e) {
      return { ok: false, error: (e as Error).message };
    }
  });
  handle("pickDir", async (current) => {
    const r = await dialog.showOpenDialog(win!, {
      title: "Choose where to install ORBIT",
      defaultPath: typeof current === "string" ? current : defaultDir,
      properties: ["openDirectory", "createDirectory"],
    });
    if (r.canceled || !r.filePaths[0]) return null;
    try {
      return resolveDest(r.filePaths[0]);
    } catch {
      return r.filePaths[0];
    }
  });
  handle("install", async (req) => {
    if (busy) throw new Error("Already installing");
    // A new install needs the Terms of Use and Privacy Notice accepted in the wizard.
    if ((req as { agreedTerms?: unknown })?.agreedTerms !== true) throw new Error("The terms weren't accepted, so ORBIT wasn't installed.");
    busy = true;
    try {
      return await install(req as InstallRequest, (p) => win?.webContents.send("setup:progress", p));
    } catch (e) {
      throw new Error((e as NodeJS.ErrnoException).code === "EBUSY" || (e as NodeJS.ErrnoException).code === "EPERM" ? `${RUNNING}: A file is in use. ORBIT may still be open.` : (e as Error).message);
    } finally {
      busy = false;
    }
  });
  handle("update", async () => {
    if (busy) throw new Error("Already updating");
    busy = true;
    try {
      return await update((p) => win?.webContents.send("setup:progress", p));
    } catch (e) {
      const code = (e as NodeJS.ErrnoException).code;
      throw new Error(code === "EBUSY" || code === "EPERM" ? `${RUNNING}: A file is in use. ORBIT may still be open.` : (e as Error).message);
    } finally {
      busy = false;
    }
  });
  handle("launch", (dir) => {
    const exe = join(resolveDest(dir), "ORBIT.exe");
    if (fs.existsSync(exe)) spawn(exe, [], { detached: true, stdio: "ignore", cwd: dirname(exe) }).unref();
    setTimeout(() => app.quit(), 300);
  });
  handle("window", (action) => {
    if (action === "minimize") win?.minimize();
    if (action === "close" && !busy) app.quit();
  });

  win = new BrowserWindow({
    width: 780,
    height: 580,
    resizable: false,
    maximizable: false,
    fullscreenable: false,
    frame: false,
    show: false,
    title: "ORBIT Setup",
    icon,
    backgroundColor: "#070b09",
    webPreferences: {
      preload: join(__dirname, "preload.cjs"),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      devTools: !app.isPackaged,
      // Screenshot mode renders off-screen; keep it painting and animating there.
      backgroundThrottling: !process.env.ORBIT_SETUP_SHOT,
    },
  });
  win.removeMenu();
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  win.webContents.on("will-navigate", (e) => e.preventDefault());
  win.on("close", (e) => {
    if (busy) e.preventDefault();
  });
  win.once("ready-to-show", () => win?.show());
  await win.loadFile(join(__dirname, "index.html"));

  // Dev only: run the real install without the UI (ORBIT_SETUP_AUTO=<folder>), report to ORBIT_SETUP_AUTO_OUT.
  if (process.env.ORBIT_SETUP_AUTO && process.env.ORBIT_SETUP_AUTO_OUT) {
    const steps: string[] = [];
    let result: unknown;
    try {
      result = await install(
        { dir: process.env.ORBIT_SETUP_AUTO, desktopShortcut: false, startMenuShortcut: false, startAtLogin: false, runInBackground: true },
        (p) => (steps.at(-1) === p.step ? undefined : steps.push(p.step)),
      );
    } catch (e) {
      result = { error: (e as Error).message };
    }
    fs.writeFileSync(process.env.ORBIT_SETUP_AUTO_OUT, JSON.stringify({ result, steps }, null, 2));
    return app.quit();
  }

  // Dev only: render a page off-screen and save a PNG (scripts/build-setup.mjs --shot).
  if (process.env.ORBIT_SETUP_SHOT) {
    win.setPosition(-6000, 0);
    win.showInactive();
    await win.webContents.executeJavaScript(`window.__goto && window.__goto(${JSON.stringify(process.env.ORBIT_SETUP_PAGE ?? "welcome")})`);
    await new Promise((r) => setTimeout(r, 900));
    fs.writeFileSync(process.env.ORBIT_SETUP_SHOT, (await win.webContents.capturePage()).toPNG());
    app.quit();
  }
});

app.on("window-all-closed", () => app.quit());
