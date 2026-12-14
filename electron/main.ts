// ORBIT main process: window lifecycle, security hardening, IPC bridge, background samplers.
import { app, BrowserWindow, desktopCapturer, ipcMain, Menu, nativeImage, Notification, screen, session, shell, Tray } from "electron";
import { existsSync } from "node:fs";
import { dirname, isAbsolute, join } from "node:path";
import { pathToFileURL } from "node:url";
import { commands, type Ctx } from "./commands";
import { Db } from "./db/database";
import { getSetting, onActivity, recordActivity, setSetting } from "./db/repo";
import { toAppError } from "./lib/errors";
import { disposePowerShell } from "./platform/powershell";
import { emit, setSender } from "./services/events";
import * as managed from "./services/managed";
import { isElevated } from "./services/system";
import { startSamplers } from "./samplers";
import { runElevated } from "./platform/elevate";
import { AppError } from "./lib/errors";
import { applyInstallOptions, runUninstall } from "./installer/orbit-side";
import * as aux from "./services/auxwindows";

const DEV_URL = !app.isPackaged && process.argv.includes("--dev") ? "http://127.0.0.1:1420" : null;
const distIndex = join(__dirname, "..", "dist", "index.html");
const iconPath = join(__dirname, "..", app.isPackaged ? "dist" : "public", "orbit-icon.png");
// Multi-size .ico for the taskbar: the installed copy next to ORBIT.exe, or the build one in development.
// ORBIT.exe is the stock Electron runtime (unmodified so Smart App Control allows it), so without this
// Windows shows the exe's own Electron icon for pinned buttons and grouped windows.
const icoPath = app.isPackaged ? join(dirname(process.execPath), "orbit.ico") : join(__dirname, "..", "build", "icon.ico");

process.env.ORBIT_VERSION = app.getVersion();
// Dev screenshot mode uses its own profile, so it never collides with (or reveals) an installed ORBIT.
const SHOT_MODE = !app.isPackaged && !!process.env.ORBIT_SCREENSHOT;
if (SHOT_MODE) app.setPath("userData", join(app.getPath("appData"), "orbit-screenshots"));
// End-to-end tests run against a throwaway profile (dev builds only).
if (!app.isPackaged && process.env.ORBIT_E2E_DATA && isAbsolute(process.env.ORBIT_E2E_DATA)) app.setPath("userData", process.env.ORBIT_E2E_DATA);
// The screenshot window sits off-screen; keep Windows from treating it as hidden so animations run.
if (SHOT_MODE) app.commandLine.appendSwitch("disable-features", "CalculateNativeWinOcclusion");
app.setAppUserModelId("com.orbit.desktop");
app.enableSandbox();

if (app.isPackaged && process.argv.includes("--uninstall")) {
  // Started from Settings › Apps: only the uninstall dialog, no window, samplers or database.
  void runUninstall();
} else if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  let win: BrowserWindow | null = null;
  let tray: Tray | null = null;
  let quitting = false;
  let toldAboutTray = false;
  let stopSamplers: (() => void) | null = null;
  // Started at sign-in: stay in the tray until needed (e.g. a USB device is plugged in).
  const startHidden = process.argv.includes("--hidden");

  /** Show ORBIT in front, optionally on a route ("usb/<id>"). Works from the tray too. */
  const reveal = (route?: string) => {
    if (!win) return;
    if (route) emit("app://navigate", { route });
    if (win.isMinimized()) win.restore();
    if (!win.isVisible()) win.show();
    // Windows blocks focus stealing; briefly raising the window is the accepted way to come forward.
    win.setAlwaysOnTop(true);
    win.focus();
    setTimeout(() => win?.setAlwaysOnTop(false), 400);
  };

  app.on("second-instance", () => reveal());

  /**
   * Restart with administrator rights (Windows shows its UAC prompt; cancelling keeps this instance)
   * or back with standard rights (started through Explorer, which runs unelevated).
   */
  const relaunch = async (asAdmin: boolean) => {
    const args = process.argv.slice(1).filter((a) => a !== "--hidden" && a !== "--uninstall");
    const quoted = args.map((a) => (/\s/.test(a) ? `"${a}"` : a)).join(" ");
    if (!asAdmin && !app.isPackaged) throw new AppError("unsupported", "In development, close ORBIT and start it again normally to drop administrator rights.");
    app.releaseSingleInstanceLock();
    try {
      if (asAdmin) await runElevated(process.execPath, quoted, { cwd: process.cwd() });
      else {
        const { spawn } = await import("node:child_process");
        spawn(join(process.env.SystemRoot ?? "C:\\Windows", "explorer.exe"), [process.execPath], { detached: true, stdio: "ignore" }).unref();
      }
    } catch (e) {
      app.requestSingleInstanceLock();
      throw e;
    }
    quitting = true;
    setTimeout(() => app.quit(), 200);
  };

  const isTrustedUrl = (url: string) => (DEV_URL && url.startsWith(DEV_URL)) || url.startsWith(pathToFileURL(join(__dirname, "..", "dist")).href);

  app.whenReady().then(async () => {
    Menu.setApplicationMenu(null);

    // Deny every web permission except, for ORBIT's own pages only: camera/microphone (hardware tests,
    // QR scan, Media visualizer), full screen (display test, visualizer) and system-audio capture
    // (Media visualizer). Each is asked for only when the user starts that feature; nothing is
    // recorded or stored.
    const ALLOWED_PERMS = new Set(["media", "fullscreen", "display-capture"]);
    session.defaultSession.setPermissionRequestHandler((_wc, perm, cb, details) => cb(ALLOWED_PERMS.has(perm) && isTrustedUrl(details.requestingUrl ?? "")));
    // Checks for file:// pages arrive with the bare origin "file:///", so judge them by the page's full URL.
    session.defaultSession.setPermissionCheckHandler((wc, perm, origin, details) => ALLOWED_PERMS.has(perm) && isTrustedUrl(details.requestingUrl || wc?.getURL() || origin || ""));
    // "Listen to system audio": Windows loopback of what's playing. The renderer drops the screen video
    // track immediately and only analyses the audio (levels, spectrum); it is never recorded.
    session.defaultSession.setDisplayMediaRequestHandler((req, cb) => {
      if (!isTrustedUrl(req.frame?.url ?? req.securityOrigin ?? "")) return cb({});
      desktopCapturer
        .getSources({ types: ["screen"], thumbnailSize: { width: 0, height: 0 } })
        .then((sources) => (sources[0] ? cb({ video: sources[0], audio: "loopback" }) : cb({})))
        .catch(() => cb({}));
    });

    const db = new Db(join(app.getPath("userData"), "orbit.db"));
    applyInstallOptions(db);
    if (SHOT_MODE || (!app.isPackaged && process.env.ORBIT_E2E_DATA)) setSetting(db, "general.onboarded", true);
    // Floating mini bar: a small always-on-top window with live vitals. Same renderer, same preload.
    let mini: BrowserWindow | null = null;
    const toggleMiniBar = (on?: boolean): boolean => {
      const open = !!mini && !mini.isDestroyed();
      const want = on ?? !open;
      if (!want) {
        if (open) mini!.close();
        mini = null;
        return false;
      }
      if (open) {
        mini!.showInactive();
        return true;
      }
      const { workArea } = screen.getPrimaryDisplay();
      mini = new BrowserWindow({
        width: 520,
        height: 46,
        x: workArea.x + workArea.width - 540,
        y: workArea.y + 14,
        frame: false,
        resizable: false,
        maximizable: false,
        minimizable: false,
        fullscreenable: false,
        alwaysOnTop: true,
        skipTaskbar: true,
        transparent: true,
        hasShadow: false,
        show: false,
        title: "ORBIT mini bar",
        backgroundColor: "#00000000",
        webPreferences: { preload: join(__dirname, "preload.cjs"), contextIsolation: true, sandbox: true, nodeIntegration: false, webSecurity: true, spellcheck: false, devTools: !app.isPackaged },
      });
      mini.setAlwaysOnTop(true, "floating");
      mini.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
      mini.webContents.on("will-navigate", (e) => e.preventDefault());
      mini.once("ready-to-show", () => mini?.showInactive());
      mini.on("closed", () => (mini = null));
      if (DEV_URL) void mini.loadURL(`${DEV_URL}?mini=1`);
      else void mini.loadFile(distIndex, { search: "mini=1" });
      return true;
    };
    // Desk mode in its own window, to put on a second screen (F11 / the button there goes full screen).
    let desk: BrowserWindow | null = null;
    const openDesk = () => {
      if (desk) {
        desk.show();
        desk.focus();
        return true;
      }
      desk = new BrowserWindow({
        width: 1280,
        height: 760,
        minWidth: 640,
        minHeight: 400,
        title: "ORBIT desk",
        backgroundColor: "#000000",
        autoHideMenuBar: true,
        icon: existsSync(icoPath) ? icoPath : nativeImage.createFromPath(iconPath),
        webPreferences: { preload: join(__dirname, "preload.cjs"), contextIsolation: true, sandbox: true, nodeIntegration: false, webSecurity: true, spellcheck: false, devTools: !app.isPackaged },
      });
      desk.setMenu(null);
      desk.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
      desk.webContents.on("will-navigate", (e) => e.preventDefault());
      desk.on("closed", () => (desk = null));
      if (DEV_URL) void desk.loadURL(`${DEV_URL}?desk=1`);
      else void desk.loadFile(distIndex, { search: "desk=1" });
      return true;
    };
    // Idle visualizer and desktop waves (both off until the user turns them on in Media).
    if (!SHOT_MODE)
      aux.init(db, {
        preload: join(__dirname, "preload.cjs"),
        icon: existsSync(icoPath) ? icoPath : nativeImage.createFromPath(iconPath),
        devTools: !app.isPackaged,
        load: (w, search) => (DEV_URL ? void w.loadURL(`${DEV_URL}?${search}`) : void w.loadFile(distIndex, { search })),
      });
    app.on("before-quit", () => aux.dispose());
    const ctx: Ctx = { db, dataDir: app.getPath("userData"), window: () => win, usb: { current: null, mode: "starting" }, reveal, relaunch, quit: () => { quitting = true; app.quit(); }, toggleMiniBar, openDesk };

    // Tray: ORBIT keeps watching (USB, battery, history) while its window is closed.
    tray = new Tray(nativeImage.createFromPath(iconPath).resize({ width: 16, height: 16 }));
    tray.setToolTip("ORBIT");
    tray.setContextMenu(
      Menu.buildFromTemplate([
        { label: "Open ORBIT", click: () => reveal() },
        { label: "USB Security", click: () => reveal("usb") },
        { label: "Network Activity", click: () => reveal("network") },
        { label: "Mini bar", click: () => toggleMiniBar() },
        { type: "separator" },
        { label: "Quit ORBIT", click: () => { quitting = true; app.quit(); } },
      ]),
    );
    tray.on("click", () => reveal());

    ipcMain.handle("orbit:invoke", async (event, cmd: unknown, args: unknown) => {
      if (!event.senderFrame || !isTrustedUrl(event.senderFrame.url)) return { ok: false, error: { kind: "permission_denied", message: "untrusted sender" } };
      if (typeof cmd !== "string" || !Object.hasOwn(commands, cmd)) return { ok: false, error: { kind: "invalid_input", message: `unknown command ${String(cmd)}` } };
      const a = args && typeof args === "object" && !Array.isArray(args) ? (args as Record<string, unknown>) : {};
      try {
        const data = await commands[cmd](a, ctx);
        return { ok: true, data: data ?? null };
      } catch (e) {
        const err = toAppError(e);
        return { ok: false, error: { kind: err.kind, message: err.message } };
      }
    });

    win = new BrowserWindow({
      width: 1440,
      height: 900,
      minWidth: 1040,
      minHeight: 680,
      show: false,
      title: "ORBIT",
      icon: existsSync(icoPath) ? icoPath : nativeImage.createFromPath(iconPath),
      backgroundColor: "#070b09",
      titleBarStyle: "hidden",
      titleBarOverlay: { color: "#070b09", symbolColor: "#9aaba3", height: 40 },
      webPreferences: {
        preload: join(__dirname, "preload.cjs"),
        contextIsolation: true,
        sandbox: true,
        nodeIntegration: false,
        webSecurity: true,
        spellcheck: false,
        // ORBIT's own pages may start audio analysis/playback right after a click that awaited a
        // device (microphone, loopback); Chromium's gesture window can lapse during that wait.
        autoplayPolicy: "no-user-gesture-required",
        // Screenshot mode renders off-screen; keep timers and painting at full speed there.
        backgroundThrottling: !SHOT_MODE,
        devTools: !app.isPackaged,
      },
    });
    setSender((event, payload) => {
      if (win && !win.isDestroyed()) win.webContents.send("orbit:event", event, payload);
    });
    onActivity((ev) => emit("activity://new", ev));

    // No pop-ups or navigation away from the app; https links open in the default browser.
    win.webContents.setWindowOpenHandler(({ url }) => {
      if (/^https:\/\//i.test(url)) void shell.openExternal(url);
      return { action: "deny" };
    });
    win.webContents.on("will-navigate", (e, url) => {
      if (!isTrustedUrl(url)) e.preventDefault();
    });
    // Screenshot mode (dev only) renders off-screen so a person using the PC can't interfere.
    const shotMode = SHOT_MODE;
    // Pinned taskbar buttons take their icon and relaunch target from these, not from the exe.
    if (process.platform === "win32" && app.isPackaged && existsSync(icoPath))
      win.setAppDetails({ appId: "com.orbit.desktop", appIconPath: icoPath, appIconIndex: 0, relaunchCommand: `"${process.execPath}"`, relaunchDisplayName: "ORBIT" });
    win.once("ready-to-show", () => {
      if (!win) return;
      if (shotMode) {
        win.setSkipTaskbar(true);
        win.setPosition(-6000, 0);
        win.showInactive();
      } else if (!startHidden) win.show();
    });

    // Closing the window keeps ORBIT running in the tray (Settings › General), so it can react to USB devices.
    win.on("close", (e) => {
      if (quitting || shotMode || !getSetting<boolean>(db, "general.runInBackground")) return;
      e.preventDefault();
      win?.hide();
      if (!toldAboutTray && Notification.isSupported()) {
        toldAboutTray = true;
        new Notification({ title: "ORBIT is still running", body: "It keeps watching for USB devices in the background. Right-click the tray icon to quit.", silent: true }).show();
      }
    });
    if (!app.isPackaged) {
      win.webContents.on("console-message", (e) => {
        if (e.level === "warning" || e.level === "error") console.log(`[renderer:${e.level}] ${e.message}`);
      });
    }

    const route = !app.isPackaged ? process.env.ORBIT_ROUTE : undefined;
    if (DEV_URL) await win.loadURL(DEV_URL + (route ? `#/${route}` : ""));
    else {
      // Dev-only: load the page with a flag (e.g. idlevis=1, strip=1, desk=1) to screenshot those windows.
      const search = !app.isPackaged && /^[a-z]+=1(&edge=(top|bottom|left|right))?$/.test(process.env.ORBIT_SCREENSHOT_SEARCH ?? "") ? process.env.ORBIT_SCREENSHOT_SEARCH : undefined;
      await win.loadFile(distIndex, { ...(route ? { hash: `/${route}` } : {}), ...(search ? { search } : {}) });
    }

    // Development aid: capture the window to a PNG and quit (never active in packaged builds).
    const shot = !app.isPackaged ? process.env.ORBIT_SCREENSHOT : undefined;
    if (shot) {
      setTimeout(async () => {
        // Dev-only: click something first (e.g. open a dropdown) — a CSS selector, never arbitrary script.
        const click = process.env.ORBIT_SCREENSHOT_CLICK;
        if (click) {
          await win!.webContents.executeJavaScript(`document.querySelector(${JSON.stringify(click)})?.click()`, true);
          await new Promise((r) => setTimeout(r, Number(process.env.ORBIT_SCREENSHOT_AFTER_CLICK ?? 400)));
        }
        // Dev-only: drop a local file onto the page's drop zone (data-dropzone), e.g. to play a MIDI file.
        const drop = process.env.ORBIT_SCREENSHOT_DROP;
        if (drop) {
          const { readFileSync } = await import("node:fs");
          const name = drop.split(/[\\/]/).pop() ?? "file";
          const b64 = readFileSync(drop).toString("base64");
          await win!.webContents.executeJavaScript(
            `(() => { const b = Uint8Array.from(atob(${JSON.stringify(b64)}), (c) => c.charCodeAt(0)); const dt = new DataTransfer(); dt.items.add(new File([b], ${JSON.stringify(name)})); document.querySelector("[data-dropzone]")?.dispatchEvent(new DragEvent("drop", { dataTransfer: dt, bubbles: true, cancelable: true })); })()`,
            true,
          );
          await new Promise((r) => setTimeout(r, Number(process.env.ORBIT_SCREENSHOT_AFTER_CLICK ?? 400)));
        }
        // Dev-only: then click something on the page the drop opened (a CSS selector).
        const then = process.env.ORBIT_SCREENSHOT_THEN;
        if (then) {
          await win!.webContents.executeJavaScript(`document.querySelector(${JSON.stringify(then)})?.click()`, true);
          await new Promise((r) => setTimeout(r, Number(process.env.ORBIT_SCREENSHOT_AFTER_CLICK ?? 400)));
        }
        const scroll = Number(process.env.ORBIT_SCREENSHOT_SCROLL ?? 0);
        if (scroll > 0) {
          await win!.webContents.executeJavaScript(
            `document.querySelectorAll("main *").forEach((e) => { if (e.scrollHeight > e.clientHeight + 20 && /auto|scroll/.test(getComputedStyle(e).overflowY)) e.scrollTop = ${scroll}; })`,
          );
          await new Promise((r) => setTimeout(r, 300));
        }
        const img = await win!.webContents.capturePage();
        const { writeFileSync } = await import("node:fs");
        writeFileSync(shot, img.toPNG());
        app.quit();
      }, Number(process.env.ORBIT_SCREENSHOT_DELAY ?? 9000));
    }

    recordActivity(db, {
      module: "app",
      kind: "started",
      severity: "info",
      title: "ORBIT started",
      detail: `Version ${app.getVersion()} on Windows; running ${(await isElevated()) ? "as administrator" : "without administrator rights"}`,
    });
    stopSamplers = startSamplers(ctx);

    win.on("closed", () => {
      win = null;
    });
    app.on("before-quit", async () => {
      quitting = true;
      tray?.destroy();
      stopSamplers?.();
      await managed.stopAll();
      disposePowerShell();
      db.close();
    });
  });

  app.on("window-all-closed", () => app.quit());
}
