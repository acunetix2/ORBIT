// The installed ORBIT's half of installation: apply the wizard's choices once, and uninstall itself.
import { app, dialog, nativeImage, shell } from "electron";
import { spawn } from "node:child_process";
import { existsSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { Db } from "../db/database";
import { setSetting } from "../db/repo";
import { OPTIONS_FILE, shortcutPaths, sysTool, UNINSTALL_KEY, UNSAFE_PATH, type InstallOptions } from "./shared";

/** Applies the options chosen in Setup (first start after install or update), then forgets them. */
export function applyInstallOptions(db: Db) {
  if (!app.isPackaged) return;
  const file = join(dirname(process.execPath), OPTIONS_FILE);
  if (!existsSync(file)) return;
  try {
    const o = JSON.parse(readFileSync(file, "utf8")) as Partial<InstallOptions>;
    if (typeof o.runInBackground === "boolean") setSetting(db, "general.runInBackground", o.runInBackground);
    if (typeof o.startAtLogin === "boolean") {
      setSetting(db, "general.launchAtStartup", o.startAtLogin);
      app.setLoginItemSettings({ openAtLogin: o.startAtLogin, args: ["--hidden"] });
    }
  } catch {
    // A damaged options file only means the defaults stay; ORBIT's Settings can change them.
  } finally {
    rmSync(file, { force: true });
  }
}

/** `ORBIT.exe --uninstall`, run from Settings › Apps. Asks first; data is kept unless the user opts in. */
export async function runUninstall() {
  await app.whenReady();
  const dir = dirname(process.execPath);
  const icon = nativeImage.createFromPath(join(dir, "orbit.ico"));
  const isInstall = app.isPackaged && existsSync(join(dir, "ORBIT.exe")) && existsSync(join(dir, "resources", "app.asar"));
  if (!isInstall || UNSAFE_PATH.test(dir.slice(2))) {
    dialog.showMessageBoxSync({ type: "error", title: "Uninstall ORBIT", message: "This copy of ORBIT wasn't installed by Setup, so there is nothing to uninstall.", icon });
    return app.exit(1);
  }
  if (!app.requestSingleInstanceLock()) {
    dialog.showMessageBoxSync({
      type: "warning",
      title: "Uninstall ORBIT",
      message: "ORBIT is still running",
      detail: "Quit it first: right-click the ORBIT icon in the taskbar's notification area and choose Quit ORBIT. Then uninstall again.",
      icon,
    });
    return app.exit(1);
  }

  const userData = app.getPath("userData");
  const answer = await dialog.showMessageBox({
    type: "question",
    title: "Uninstall ORBIT",
    message: "Remove ORBIT from this PC?",
    detail: `This removes the app from ${dir}, its shortcuts, and its start-at-sign-in entry.`,
    checkboxLabel: "Also delete my ORBIT data (activity history, settings, USB trust labels)",
    checkboxChecked: false,
    buttons: ["Uninstall", "Cancel"],
    defaultId: 1,
    cancelId: 1,
    noLink: true,
    icon,
  });
  if (answer.response !== 0) return app.exit(0);

  app.setLoginItemSettings({ openAtLogin: false, args: ["--hidden"] });
  const links = shortcutPaths(app.getPath("appData"), app.getPath("desktop"));
  for (const l of [links.startMenu, links.desktop]) {
    // Only remove shortcuts that point at this install.
    try {
      if (existsSync(l) && shell.readShortcutLink(l).target.toLowerCase().startsWith(dir.toLowerCase())) rmSync(l, { force: true });
    } catch {
      /* unreadable shortcut: leave it */
    }
  }
  await sysTool("reg.exe", ["delete", UNINSTALL_KEY, "/f"]).catch(() => undefined);

  dialog.showMessageBoxSync({
    type: "info",
    title: "Uninstall ORBIT",
    message: "ORBIT has been removed.",
    detail: answer.checkboxChecked ? "Your ORBIT data was deleted too." : `Your ORBIT data is kept in ${userData}.`,
    icon,
  });

  // The running exe can't delete its own folder: a detached cmd removes it once this process has exited.
  const targets = [dir, ...(answer.checkboxChecked && !UNSAFE_PATH.test(userData.slice(2)) ? [userData] : [])];
  const script = `ping -n 3 127.0.0.1 >nul & ${targets.map((t) => `rmdir /s /q "${t}"`).join(" & ")}`;
  spawn(join(process.env.SystemRoot ?? "C:\\Windows", "System32", "cmd.exe"), ["/d", "/c", script], {
    cwd: tmpdir(),
    detached: true,
    stdio: "ignore",
    windowsHide: true,
    windowsVerbatimArguments: true,
  }).unref();
  app.exit(0);
}
