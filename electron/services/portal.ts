// Captive portals (hotel, café and paid hotspots): detect one after joining a network, and open
// the hotspot's own sign-in or payment page in a locked-down ORBIT window. ORBIT never sees or
// handles payment details: the page belongs to the hotspot provider.
import { BrowserWindow, net, session } from "electron";
import { invalid } from "../lib/errors";

// Windows' own connectivity probe (what shows "Action needed" in the taskbar).
const PROBE = "http://www.msftconnecttest.com/connecttest.txt";
const EXPECT = "Microsoft Connect Test";

export interface PortalState {
  state: "online" | "portal" | "offline";
  url: string | null;
}

export async function check(): Promise<PortalState> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 8000);
  try {
    const r = await net.fetch(PROBE, { redirect: "manual", signal: ctl.signal, cache: "no-store" });
    if (r.status >= 300 && r.status < 400) {
      const loc = r.headers.get("location");
      return { state: "portal", url: loc && /^https?:\/\//i.test(loc) ? loc : "http://www.msftconnecttest.com/redirect" };
    }
    const body = (await r.text()).trim();
    if (r.ok && body === EXPECT) return { state: "online", url: null };
    // Something answered for the probe: that's the portal intercepting it.
    return { state: "portal", url: "http://www.msftconnecttest.com/redirect" };
  } catch {
    return { state: "offline", url: null };
  } finally {
    clearTimeout(timer);
  }
}

let win: BrowserWindow | null = null;

/** Show the hotspot's page. Sandboxed, no ORBIT APIs, its own throw-away session. */
export function open(url: string, parent: BrowserWindow | null) {
  if (typeof url !== "string" || !/^https?:\/\/[^\s"'<>]+$/i.test(url) || url.length > 2048) throw invalid("That isn't a web address.");
  const ses = session.fromPartition("orbit-portal");
  ses.setPermissionRequestHandler((_wc, _perm, cb) => cb(false));
  ses.setPermissionCheckHandler(() => false);
  ses.removeAllListeners("will-download");
  ses.on("will-download", (e) => e.preventDefault());
  if (win && !win.isDestroyed()) {
    void win.loadURL(url);
    win.focus();
    return;
  }
  win = new BrowserWindow({
    width: 980,
    height: 760,
    title: "Wi-Fi sign-in",
    parent: parent ?? undefined,
    autoHideMenuBar: true,
    backgroundColor: "#ffffff",
    webPreferences: { session: ses, sandbox: true, contextIsolation: true, nodeIntegration: false, webviewTag: false, spellcheck: false },
  });
  win.removeMenu();
  // Pop-ups (some portals open payment in a new tab) load in the same window.
  win.webContents.setWindowOpenHandler(({ url: next }) => {
    if (/^https?:\/\//i.test(next)) void win?.loadURL(next);
    return { action: "deny" };
  });
  win.webContents.on("will-navigate", (e, next) => {
    if (!/^https?:\/\//i.test(next)) e.preventDefault();
  });
  win.on("page-title-updated", (e, t) => {
    e.preventDefault();
    win?.setTitle(`Wi-Fi sign-in · ${t}`.slice(0, 120));
  });
  win.on("closed", () => {
    win = null;
    void ses.clearStorageData();
  });
  void win.loadURL(url);
}
