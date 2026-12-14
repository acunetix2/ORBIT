// Extra ORBIT windows for music: a full-screen idle visualizer (like a screensaver, only while music
// plays and you're away) and a see-through, click-through wave strip along the bottom of the screen.
// Both load ORBIT's own page with a flag and are hardened like the main window.
import { BrowserWindow, powerMonitor, powerSaveBlocker, screen } from "electron";
import type { Db } from "../db/database";
import { getSetting, recordActivity } from "../db/repo";
import * as media from "./media";

interface Opts {
  preload: string;
  load: (w: BrowserWindow, search: string) => void;
  icon: string | Electron.NativeImage;
  devTools: boolean;
}

let opts: Opts | null = null;
let idleWin: BrowserWindow | null = null;
let stripWin: BrowserWindow | null = null;
let stripEdge: string | null = null;
let blocker: number | null = null;
let watch: ReturnType<typeof setInterval> | null = null;
let closeWatch: ReturnType<typeof setInterval> | null = null;

const MUSIC_APPS = /spotify|deezer|tidal|applemusic|apple music|zunemusic|groove|amazon ?music|youtube ?music|soundcloud|audiomack|boomplay|winamp|foobar|musicbee|aimp/i;

function make(search: string, o: Electron.BrowserWindowConstructorOptions): BrowserWindow {
  const w = new BrowserWindow({
    ...o,
    icon: opts!.icon,
    webPreferences: { preload: opts!.preload, contextIsolation: true, sandbox: true, nodeIntegration: false, webSecurity: true, spellcheck: false, devTools: opts!.devTools, backgroundThrottling: false, autoplayPolicy: "no-user-gesture-required" },
  });
  w.setMenu(null);
  w.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  w.webContents.on("will-navigate", (e) => e.preventDefault());
  opts!.load(w, search);
  return w;
}

/** Is music (not a video) playing somewhere? */
export async function musicPlaying(): Promise<boolean> {
  const sessions = await media.nowPlaying().catch(() => []);
  return sessions.some((s) => s.status === "playing" && (s.kind === "music" || MUSIC_APPS.test(s.appId) || MUSIC_APPS.test(s.appName)));
}

export function openIdle(db: Db) {
  if (idleWin || !opts) return;
  const d = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
  idleWin = make("idlevis=1", { ...d.bounds, frame: false, show: false, skipTaskbar: true, alwaysOnTop: true, backgroundColor: "#000000", title: "ORBIT visualizer", fullscreenable: true });
  idleWin.setAlwaysOnTop(true, "screen-saver");
  idleWin.once("ready-to-show", () => idleWin?.show());
  idleWin.on("closed", () => {
    idleWin = null;
    if (blocker != null) {
      powerSaveBlocker.stop(blocker);
      blocker = null;
    }
    if (closeWatch) clearInterval(closeWatch);
    closeWatch = null;
  });
  if (getSetting<boolean>(db, "media.idleKeepAwake")) blocker = powerSaveBlocker.start("prevent-display-sleep");
  // Any key or mouse movement anywhere closes it (after a moment, so a Preview click doesn't).
  setTimeout(() => {
    if (!idleWin) return;
    closeWatch = setInterval(() => {
      if (powerMonitor.getSystemIdleTime() < 1) closeIdle();
    }, 500);
  }, 2500);
}

export function closeIdle() {
  idleWin?.close();
}

/** Checks every 15 s: opens the visualizer after N idle minutes while music plays (setting media.idleVisualizer). */
export function startIdleWatch(db: Db) {
  if (watch) clearInterval(watch);
  watch = setInterval(() => {
    const mins = getSetting<number>(db, "media.idleVisualizer");
    if (!mins || idleWin) return;
    if (powerMonitor.getSystemIdleState(mins * 60) !== "idle") return; // "active", or "locked": never on the lock screen
    void musicPlaying().then((yes) => yes && !idleWin && openIdle(db));
  }, 15_000);
}

export function setStrip(db: Db, on: boolean) {
  if (!opts) return;
  if (!on) {
    stripWin?.close();
    stripWin = null;
    return;
  }
  const top = getSetting<boolean>(db, "media.wavesOnTop");
  const edge = getSetting<"bottom" | "top" | "left" | "right">(db, "media.wavesEdge");
  if (stripWin && stripEdge === edge) {
    stripWin.setAlwaysOnTop(top, "floating");
    return;
  }
  // A different edge: rebuild the window there.
  stripWin?.destroy();
  stripWin = null;
  stripEdge = edge;
  const wa = screen.getPrimaryDisplay().workArea;
  const t = 120;
  const rect =
    edge === "top"
      ? { x: wa.x, y: wa.y, width: wa.width, height: t }
      : edge === "left"
        ? { x: wa.x, y: wa.y, width: t, height: wa.height }
        : edge === "right"
          ? { x: wa.x + wa.width - t, y: wa.y, width: t, height: wa.height }
          : { x: wa.x, y: wa.y + wa.height - t, width: wa.width, height: t };
  stripWin = make(`strip=1&edge=${edge}`, {
    ...rect,
    frame: false,
    transparent: true,
    backgroundColor: "#00000000",
    hasShadow: false,
    resizable: false,
    movable: false,
    focusable: false,
    skipTaskbar: true,
    show: false,
    title: "ORBIT desktop waves",
  });
  stripWin.setIgnoreMouseEvents(true);
  stripWin.setAlwaysOnTop(top, "floating");
  stripWin.once("ready-to-show", () => stripWin?.showInactive());
  stripWin.on("closed", () => (stripWin = null));
  recordActivity(db, { module: "media", kind: "desktop_waves", severity: "info", title: `Desktop waves on (${edge} edge)` });
}

let chargeWin: BrowserWindow | null = null;
let chargeTimer: ReturnType<typeof setTimeout> | null = null;

/** Charging animation over other apps (when ORBIT isn't the window in use): see-through, click-through, 7 s. */
export function showCharge() {
  if (!opts) return;
  if (chargeTimer) clearTimeout(chargeTimer);
  chargeTimer = setTimeout(() => chargeWin?.close(), 7500);
  if (chargeWin) return;
  const d = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea;
  const w = 440;
  const h = 470;
  chargeWin = make("charge=1", {
    x: Math.round(d.x + (d.width - w) / 2),
    y: Math.round(d.y + (d.height - h) / 2),
    width: w,
    height: h,
    frame: false,
    transparent: true,
    backgroundColor: "#00000000",
    hasShadow: false,
    resizable: false,
    movable: false,
    focusable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    show: false,
    title: "ORBIT charging",
  });
  chargeWin.setIgnoreMouseEvents(true);
  chargeWin.setAlwaysOnTop(true, "screen-saver");
  chargeWin.once("ready-to-show", () => chargeWin?.showInactive());
  chargeWin.on("closed", () => (chargeWin = null));
}

export function init(db: Db, o: Opts) {
  opts = o;
  startIdleWatch(db);
  if (getSetting<boolean>(db, "media.desktopWaves")) setStrip(db, true);
}

export function dispose() {
  if (watch) clearInterval(watch);
  watch = null;
  idleWin?.destroy();
  stripWin?.destroy();
  chargeWin?.destroy();
  if (blocker != null) powerSaveBlocker.stop(blocker);
  blocker = null;
}

export const _test = { MUSIC_APPS };
