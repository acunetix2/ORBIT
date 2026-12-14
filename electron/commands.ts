// Command surface exposed to the renderer (see API_SPEC.md). Each handler validates its
// arguments, delegates to a service, and returns plain JSON. The renderer can only call
// names in this table.
import { app, BrowserWindow, dialog, shell } from "electron";
import { emit } from "./services/events";
import { open, stat, writeFile } from "node:fs/promises";
import { isAbsolute, join } from "node:path";
import type { Db } from "./db/database";
import * as repo from "./db/repo";
import { denied, invalid } from "./lib/errors";
import { optInt, optString, requireInt, requireOneOf, requireString } from "./lib/validate";
import { ps } from "./platform/powershell";
import * as battery from "./services/battery";
import * as capabilities from "./services/capabilities";
import * as diagnostics from "./services/diagnostics";
import * as drivers from "./services/drivers";
import * as driverUpdates from "./services/driverUpdates";
import * as fixes from "./services/fixes";
import * as hardware from "./services/hardware";
import * as health from "./services/health";
import * as managed from "./services/managed";
import * as media from "./services/media";
import * as network from "./services/network";
import * as netflow from "./services/netflow";
import * as automation from "./services/automation";
import * as hearing from "./services/hearing";
import * as privacy from "./services/privacy";
import * as storage from "./services/storage";
import * as perf from "./services/perf";
import * as power from "./services/power";
import * as programs from "./services/programs";
import { processes, terminate } from "./services/processes";
import * as screentime from "./services/screentime";
import * as software from "./services/software";
import * as system from "./services/system";
import * as updater from "./services/updater";
import * as usb from "./services/usb";
import * as vulns from "./services/vulns";
import * as wifi from "./services/wifi";
import * as assistant from "./services/assistant";
import * as boot from "./services/boot";
import * as changes from "./services/changes";
import * as companion from "./services/companion";
import * as forecast from "./services/forecast";
import * as costs from "./services/costs";
import * as usage from "./services/usage";
import * as apps from "./services/apps";
import * as cleanup from "./services/cleanup";
import * as portal from "./services/portal";
import * as geo from "./services/geo";
import * as lyrics from "./services/lyrics";
import * as artwork from "./services/artwork";
import * as lan from "./services/lan";
import * as rewind from "./services/rewind";
import * as game from "./services/game";
import * as aux from "./services/auxwindows";
import * as spotify from "./services/spotify";
import * as tripwire from "./services/tripwire";
import * as lanWatch from "./services/lanwatch";
import * as protection from "./services/protection";
import * as winget from "./services/winget";
import * as tasks from "./services/tasks";

const iconCache = new Map<string, string | null>();

export interface Ctx {
  db: Db;
  dataDir: string;
  window: () => BrowserWindow | null;
  usb: { current: usb.UsbDeviceInfo[] | null; mode: string };
  /** Bring ORBIT to the front on a route (e.g. "usb/<deviceId>"); used by USB insert alerts. */
  reveal: (route: string) => void;
  /** Restart ORBIT with administrator rights (UAC prompt) or back with standard rights. */
  relaunch: (asAdmin: boolean) => Promise<void>;
  /** Quit ORBIT for real (not to the tray); used before an update is applied. */
  quit: () => void;
  /** Show or hide the floating mini bar; returns whether it is now open. */
  toggleMiniBar: (on?: boolean) => boolean;
  openDesk: () => boolean;
}

type Args = Record<string, unknown>;
type Handler = (a: Args, ctx: Ctx) => unknown | Promise<unknown>;

/** Files the user explicitly picked in a dialog. Only these may be read. */
const pickedFiles = new Set<string>();
const MODULES = ["overview", "protection", "screentime", "privacy", "storage", "automation", "report", "startup", "changes", "forecast", "costs", "assistant", "companion", "network", "programs", "wifi", "devices", "media", "power", "profile", "health", "updates", "usb", "vuln", "drivers", "devmon", "logs", "battery", "diagnostics", "settings", "app"] as const;
const SEVERITIES = ["info", "notice", "warning", "critical"] as const;

export const commands: Record<string, Handler> = {
  // ------------------------------------------------------------ system
  system_snapshot: async () => {
    await processes.refresh(5000).catch(() => {});
    return system.snapshot();
  },
  top_processes: async (a) => {
    await processes.refresh(1500);
    return processes.topCpu(optInt(a.limit, "limit", 1, 50, 10));
  },
  capabilities_list: async () => capabilities.list(await system.isElevated()),
  system_disks: () => system.disks(),
  net_throughput: () => {
    const l = perf.latest();
    return { observedAt: new Date(l?.t ?? Date.now()).toISOString(), rxBytesPerSec: l?.rxBps ?? null, txBytesPerSec: l?.txBps ?? null, adapters: 0 };
  },
  perf_history: () => perf.history(),

  // ------------------------------------------------------------ network activity
  network_connections: () => network.snapshot(),
  network_flows: (_a, c) => netflow.flows(c.db),
  network_geo: (_a, c) => geo.connections(c.db),
  tripwire_status: (_a, c) => tripwire.status(c.db, repo.getSetting<boolean>(c.db, "security.tripwire")),
  tripwire_set: async (a, c) => {
    const on = a.on === true;
    repo.setSetting(c.db, "security.tripwire", on);
    return on ? tripwire.enable(c.db, [app.getPath("documents"), app.getPath("desktop"), app.getPath("pictures")]) : tripwire.disable(c.db);
  },
  tripwire_check: async (_a, c) => {
    await tripwire.check(c.db);
    return tripwire.status(c.db, repo.getSetting<boolean>(c.db, "security.tripwire"));
  },
  lan_known: (_a, c) => lanWatch.known(c.db),
  lan_trust: (a, c) => lanWatch.trust(c.db, requireString(a.network, "network", 64), requireString(a.mac, "mac", 17), a.trusted === true),
  // Desktop waves on/off (and whether they stay above other windows); the idle visualizer reads its setting itself.
  // Spotify (the user's own Client ID; sign-in in their browser; playback stays on a Spotify device).
  spotify_status: (_a, c) => {
    const id = repo.getSetting<string>(c.db, "spotify.clientId");
    spotify.configure(c.dataDir, id);
    return { clientId: id, connected: spotify.connected(), redirectUri: spotify.REDIRECT_URI };
  },
  spotify_login: async (_a, c) => {
    spotify.configure(c.dataDir, repo.getSetting<string>(c.db, "spotify.clientId"));
    await spotify.login();
    repo.recordActivity(c.db, { module: "media", kind: "spotify_connect", severity: "notice", title: "Connected to Spotify" });
    return true;
  },
  spotify_logout: (_a, c) => {
    spotify.logout();
    repo.recordActivity(c.db, { module: "media", kind: "spotify_disconnect", severity: "info", title: "Disconnected from Spotify; sign-in removed" });
    return true;
  },
  spotify: (a, c) => {
    spotify.configure(c.dataDir, repo.getSetting<string>(c.db, "spotify.clientId"));
    return spotify.call(a as unknown as spotify.Op);
  },
  spotify_start_app: () => spotify.startDesktopApp(),
  media_waves: (a, c) => {
    repo.setSetting(c.db, "media.desktopWaves", a.on === true);
    if (typeof a.onTop === "boolean") repo.setSetting(c.db, "media.wavesOnTop", a.onTop);
    if (a.edge !== undefined) repo.setSetting(c.db, "media.wavesEdge", requireOneOf(a.edge, "edge", ["bottom", "top", "left", "right"] as const));
    aux.setStrip(c.db, a.on === true);
    return true;
  },
  media_idle_preview: (_a, c) => (aux.openIdle(c.db), true),
  media_idle_close: () => (aux.closeIdle(), true),
  game_status: (_a, c) => game.status(c.db),
  game_start: (a, c) => game.start(c.db, a.boost === true),
  game_end: (_a, c) => game.end(c.db),
  game_ping: (a) => game.ping(requireString(a.target, "target", 253), typeof a.count === "number" ? a.count : 20),
  rewind_day: (a, c) => rewind.day(c.db, typeof a.day === "string" ? a.day : null),
  lan_devices: async (a, c) => {
    const scan = await lan.devices(c.db, a.sweep === true);
    // A scan finds idle devices that aren't new; remember them without announcing them.
    lanWatch.remember(c.db, scan, new Date(), a.sweep !== true);
    return lanWatch.decorate(c.db, scan);
  },
  media_artwork: (a, c) =>
    artwork.find(repo.getSetting<boolean>(c.db, "media.artistOnline"), {
      title: requireString(a.title ?? "", "title", 300),
      artist: requireString(a.artist ?? "", "artist", 300),
    }),
  media_lyrics: (a, c) =>
    lyrics.find(repo.getSetting<boolean>(c.db, "media.lyricsOnline"), {
      title: requireString(a.title ?? "", "title", 300),
      artist: requireString(a.artist ?? "", "artist", 300),
      album: requireString(a.album ?? "", "album", 300),
      duration: typeof a.duration === "number" && a.duration > 0 && a.duration < 36000 ? a.duration : null,
    }),

  // ------------------------------------------------------------ privacy, hearing, storage, automation
  privacy_access: () => privacy.status(),
  hearing_status: (_a, c) => hearing.status(c.db),
  storage_scan: (a) => storage.scan(a.root),
  storage_last: () => storage.lastScan(),
  automation_rules: (_a, c) => ({ defs: automation.RULES, rules: automation.rules(c.db) }),
  automation_save: (a, c) => automation.save(c.db, a.rules),
  desk_open: (_a, c) => c.openDesk(),
  minibar_toggle: (a, c) => c.toggleMiniBar(typeof a.on === "boolean" ? a.on : undefined),
  app_reveal: (a, c) => c.reveal(typeof a.route === "string" && /^[a-z]+$/.test(a.route) ? a.route : "overview"),

  // ------------------------------------------------------------ forecasts, startup, changes, assistant, companion
  forecast_list: (_a, c) => forecast.forecasts(c.db),
  costs_plan: (_a, c) => costs.plan(c.db),
  costs_summary: (_a, c) => costs.summary(c.db),
  usage_data: (a) => usage.dataUsage(optInt(a.days, "days", 1, 60, 1)),
  usage_energy: (a, c) => usage.energyUsage(c.db, optInt(a.days, "days", 1, 365, 1), a.battery === true),
  apps_list: (a) => apps.list(a.force === true),
  apps_uninstall: async (a, c) => {
    const id = requireString(a.id, "id", 400);
    await protection.beforeChange(c.db, "uninstall");
    return apps.uninstall(c.db, id);
  },
  junk_scan: () => cleanup.scan(),
  junk_clean: async (a, c) => {
    await protection.beforeChange(c.db, "cleanup");
    return cleanup.clean(c.db, a.ids);
  },
  // App updates through winget (on the user's click; winget contacts its sources).
  app_updates: (a) => winget.list(a.force === true),
  app_update_install: async (a, c) => {
    const id = requireString(a.id, "id", 128);
    const source = requireOneOf(a.source, "source", ["winget", "msstore"] as const);
    await protection.beforeChange(c.db, "app_update");
    const r = await winget.upgrade(id, source);
    repo.recordActivity(c.db, { module: "apps", kind: "app_update", severity: r.ok ? "notice" : "warning", title: r.message, detail: `${id} (${source})` });
    return r;
  },
  // Protection: Windows' security status and restore points.
  protection_status: () => protection.status(),
  restore_points: () => protection.restorePoints(),
  restore_point_create: (_a, c) => protection.createRestorePoint(c.db, "manual"),
  // Only on the user's click: today's exchange rate (sends just the two currency codes).
  costs_fx: async (a) => {
    const from = requireString(a.from, "from", 3);
    const to = requireString(a.to, "to", 3);
    if (!/^[A-Z]{3}$/.test(from) || !/^[A-Z]{3}$/.test(to)) throw invalid("currency codes must be 3 letters");
    return costs.fetchRate(from, to);
  },
  boot_history: async (a, c) => {
    await boot.sync(c.db).catch(() => {});
    return boot.history(c.db, optInt(a.limit, "limit", 1, 200, 60));
  },
  startup_list: () => boot.startupItems(),
  tasks_list: () => tasks.list(),
  task_set: (a, c) => {
    if (a.confirmation !== "I understand") throw invalid("explicit confirmation is required");
    return tasks.setEnabled(c.db, requireString(a.id, "id", 600), a.enabled === true);
  },
  startup_set: (a, c) => {
    if (a.confirmation !== "I understand") throw invalid("explicit confirmation is required");
    return boot.setStartupEnabled(c.db, requireString(a.id, "id", 80), a.enabled === true);
  },
  changes_timeline: (a, c) => changes.timeline(c.db, optInt(a.days, "days", 1, 365, 30), a.category == null ? null : requireOneOf(a.category, "category", changes.CATEGORIES)),
  changes_scan: (_a, c) => changes.snapshot(c.db),
  assistant_detect: () => assistant.detect(),
  assistant_ask: (a, c) => {
    const id = requireString(a.id, "id", 64);
    if (!/^[\w-]+$/.test(id)) throw invalid("bad id");
    const history = (Array.isArray(a.history) ? a.history : [])
      .slice(-6)
      .filter((m): m is assistant.ChatMessage => !!m && typeof m === "object" && ((m as Args).role === "user" || (m as Args).role === "assistant") && typeof (m as Args).content === "string")
      .map((m) => ({ role: m.role, content: m.content.slice(0, 4000) }));
    return assistant.ask(
      c.db,
      { id, question: requireString(a.question, "question", 2000), history, provider: repo.getSetting<string>(c.db, "ai.provider"), model: repo.getSetting<string>(c.db, "ai.model") },
      (text) => emit("assistant://token", { id, text }),
    );
  },
  assistant_cancel: (a) => assistant.cancel(requireString(a.id, "id", 64)),
  companion_status: () => companion.status(),
  companion_set: async (a, c) => {
    const on = a.enabled === true;
    if (on) {
      const s = await companion.start(c.db, c.dataDir);
      repo.setSetting(c.db, "companion.enabled", true);
      repo.recordActivity(c.db, { module: "companion", kind: "companion_on", severity: "notice", title: "Phone companion turned on (view only, local network)", detail: s.url ?? undefined });
      return s;
    }
    companion.stop();
    repo.setSetting(c.db, "companion.enabled", false);
    repo.recordActivity(c.db, { module: "companion", kind: "companion_off", severity: "info", title: "Phone companion turned off" });
    return companion.status();
  },
  companion_rotate: (_a, c) => companion.rotate(c.db, c.dataDir),
  network_history: (a, c) => network.history(c.db, optInt(a.limit, "limit", 1, 20000, 2000)),
  resolve_hosts: (a, c) => {
    if (!Array.isArray(a.ips)) throw invalid("ips must be a list");
    const ips = a.ips.filter((x): x is string => typeof x === "string").slice(0, 64);
    if (!repo.getSetting<boolean>(c.db, "network.resolveHostnames")) return ips.map((ip) => ({ ip, status: "disabled", hostname: null }));
    return network.resolveHosts(ips);
  },
  process_info: async (a) => {
    const pid = requireInt(a.pid, "pid", 0, 2 ** 31);
    await processes.refresh(1000);
    const info = processes.info(pid);
    if (!info) throw invalid(`process ${pid} is not running`);
    return info;
  },
  terminate_process: async (a, c) => {
    const pid = requireInt(a.pid, "pid", 1, 2 ** 31);
    const name = requireString(a.expectedName, "name", 260);
    const module = requireOneOf(a.module, "module", ["network", "devmon", "programs"] as const);
    try {
      await terminate(pid, name);
      repo.recordActivity(c.db, { module, kind: "process_terminate", severity: "notice", title: `Terminated ${name} (PID ${pid}) at user request`, refId: String(pid) });
    } catch (e) {
      repo.recordActivity(c.db, { module, kind: "process_terminate", severity: "warning", title: `Could not terminate ${name} (PID ${pid})`, detail: (e as Error).message, refId: String(pid) });
      throw e;
    }
  },
  file_icons: async (a) => {
    // Real Windows shell icons (the ones Explorer/Task Manager show) for executables.
    if (!Array.isArray(a.paths)) throw invalid("paths must be a list");
    const paths = a.paths.filter((p): p is string => typeof p === "string" && p.length < 1024 && isAbsolute(p)).slice(0, 64);
    const out: Record<string, string | null> = {};
    await Promise.all(
      paths.map(async (p) => {
        if (iconCache.has(p)) return void (out[p] = iconCache.get(p)!);
        let url: string | null = null;
        try {
          await stat(p);
          const img = await app.getFileIcon(p, { size: "normal" });
          url = img.isEmpty() ? null : img.toDataURL();
        } catch {
          url = null;
        }
        if (iconCache.size > 2000) iconCache.clear();
        iconCache.set(p, url);
        out[p] = url;
      }),
    );
    return out;
  },
  reveal_path: async (a) => {
    const p = requireString(a.path, "path", 1024);
    if (!isAbsolute(p)) throw invalid("path must be absolute");
    await stat(p);
    shell.showItemInFolder(p);
  },
  open_external: async (a) => {
    const url = requireString(a.url, "url", 2048);
    if (!/^https:\/\//i.test(url)) throw invalid("only https links can be opened");
    await shell.openExternal(url);
  },

  // ------------------------------------------------------------ local development
  listening_ports: () => network.listening(managed.runningPids()),
  projects_list: (_a, c) => managed.listProjects(c.db),
  project_save: (a, c) => managed.saveProject(c.db, a.project as managed.Project),
  project_delete: (a, c) => managed.deleteProject(c.db, requireString(a.id, "id", 64)),
  pick_directory: async (_a, c) => {
    const r = await dialog.showOpenDialog(c.window()!, { title: "Choose project directory", properties: ["openDirectory"] });
    return r.canceled ? null : r.filePaths[0] ?? null;
  },
  managed_start: (a, c) => {
    const r = (a.request ?? {}) as Args;
    return managed.start(c.db, {
      projectId: optString(r.projectId, "projectId", 64),
      label: requireString(r.label ?? "", "label", 120),
      commandLine: requireString(r.commandLine, "command", 2000),
      cwd: requireString(r.cwd, "directory", 1024),
    });
  },
  managed_stop: (a, c) => managed.stop(c.db, requireString(a.runId, "runId", 64)),
  managed_list: () => managed.list(),
  managed_output: (a) => managed.output(requireString(a.runId, "runId", 64), a.afterSeq == null ? null : requireInt(a.afterSeq, "afterSeq", 0, Number.MAX_SAFE_INTEGER)),
  managed_remove: (a) => managed.remove(requireString(a.runId, "runId", 64)),
  open_terminal: (a) => managed.openTerminal(requireString(a.directory, "directory", 1024)),

  // ------------------------------------------------------------ battery
  battery_status: () => battery.status(),
  battery_history: (a, c) => battery.history(c.db, optInt(a.hours, "hours", 1, 720, 24)),
  battery_windows_report: async (_a, c) => {
    const path = await battery.windowsReport(c.dataDir);
    const err = await shell.openPath(path);
    if (err) throw invalid(`Report saved to ${path} but could not be opened: ${err}`);
    return path;
  },

  // ------------------------------------------------------------ usb
  usb_devices: async (_a, c) => ({
    devices: usb.list(c.db, c.usb.current),
    watchMode: c.usb.mode,
    enumerated: c.usb.current != null,
    elevated: await system.isElevated(),
  }),
  usb_events: (a, c) => usb.events(c.db, optInt(a.limit, "limit", 1, 5000, 500)),
  usb_set_trust: (a, c) => usb.setTrust(c.db, requireString(a.deviceId, "deviceId", 400), requireString(a.trust, "trust", 20)),
  usb_set_enabled: async (a, c) => {
    if (a.confirmation !== "I understand") throw invalid("explicit confirmation is required");
    const id = requireString(a.deviceId, "deviceId", 400);
    const enabled = a.enabled === true;
    await usb.setEnabled(id, enabled);
    repo.recordActivity(c.db, { module: "usb", kind: enabled ? "device_enabled" : "device_disabled", severity: "notice", title: `${enabled ? "Re-enabled" : "Disabled"} USB device at user request`, detail: id, refId: id });
  },

  // ------------------------------------------------------------ software
  drivers_scan: async (a, c) => {
    const r = await drivers.scan(a.refresh === true);
    if (a.refresh === true) {
      const bad = r.drivers.filter((d) => d.health === "problem").length;
      repo.recordActivity(c.db, { module: "drivers", kind: "drivers_scan", severity: bad ? "warning" : "info", title: bad ? `Driver check: ${bad} device${bad === 1 ? "" : "s"} with problems` : "Driver check: no problems reported", detail: `${r.drivers.length} devices checked` });
    }
    return r;
  },
  open_system_tool: async (a) => {
    // Fixed allowlist of Windows tools and Settings pages; the renderer can't open arbitrary URIs.
    const pages = {
      "windows-update": "ms-settings:windowsupdate",
      "optional-updates": "ms-settings:windowsupdate-optionalupdates",
      "wifi-settings": "ms-settings:network-wifi",
      "wifi-saved": "ms-settings:network-wifisettings",
      "network-status": "ms-settings:network-status",
      "network-advanced": "ms-settings:network-advancedsettings",
      troubleshoot: "ms-settings:troubleshoot",
      location: "ms-settings:privacy-location",
      notifications: "ms-settings:notifications",
      "startup-apps": "ms-settings:startupapps",
      "power-settings": "ms-settings:powersleep",
      "energy-saver": "ms-settings:batterysaver",
      "battery-usage": "ms-settings:batterysaver-usagedetails",
      "bluetooth-settings": "ms-settings:bluetooth",
      "printers-settings": "ms-settings:printers",
      "display-settings": "ms-settings:display",
      "sound-settings": "ms-settings:sound",
      "keyboard-settings": "ms-settings:typing",
      "account-settings": "ms-settings:yourinfo",
      "about-settings": "ms-settings:about",
      "camera-privacy": "ms-settings:privacy-webcam",
      "camera-settings": "ms-settings:camera",
      "mic-privacy": "ms-settings:privacy-microphone",
      "volume-mixer": "ms-settings:apps-volume",
      "graphics-settings": "ms-settings:display-advancedgraphics",
      "night-light": "ms-settings:nightlight",
      "gaming-gamemode": "ms-settings:gaming-gamemode",
      "gaming-captures": "ms-settings:gaming-gamedvr",
      "windows-security": "windowsdefender:",
      "virus-protection": "windowsdefender://threat",
      firewall: "windowsdefender://network",
      "device-security": "windowsdefender://devicesecurity",
      "app-browser": "windowsdefender://appbrowser",
      "device-encryption": "ms-settings:deviceencryption",
    } as const;
    const programs = { "device-manager": ["mmc.exe", ["devmgmt.msc"]], "task-manager": ["Taskmgr.exe", []], "system-protection": ["SystemPropertiesProtection.exe", []], "system-restore": ["rstrui.exe", []] } as const;
    const tool = requireOneOf(a.tool, "tool", [...(Object.keys(programs) as (keyof typeof programs)[]), ...(Object.keys(pages) as (keyof typeof pages)[])] as const);
    if (tool in programs) {
      const { spawn } = await import("node:child_process");
      const sys = join(process.env.SystemRoot ?? "C:\\Windows", "System32");
      const [exe, args] = programs[tool as keyof typeof programs];
      spawn(join(sys, exe), [...args], { detached: true, stdio: "ignore", windowsHide: false }).unref();
    } else {
      await shell.openExternal(pages[tool as keyof typeof pages]);
    }
  },
  software_scan: (_a, c) => software.scan(c.db),
  software_cached: (_a, c) => software.cached(c.db),
  vuln_status: (_a, c) => vulns.status(c.db),
  vuln_findings: (_a, c) => vulns.findings(c.db),
  vuln_check: (a, c) => {
    // Runs in the background; the page follows vuln://progress. Consent turns online matching on (logged).
    if (a.consent === true && !repo.getSetting<boolean>(c.db, "vuln.onlineMatching"))
      repo.recordActivity(c.db, { module: "vuln", kind: "vuln_consent", severity: "notice", title: "Online vulnerability matching turned on", detail: "Recognised program names and versions are sent to the NIST National Vulnerability Database (nvd.nist.gov)." });
    void vulns.check(c.db, { consent: a.consent === true }).catch(() => {});
    return vulns.status(c.db);
  },
  vuln_set_status: (a, c) => vulns.setStatus(c.db, requireString(a.id, "id", 300), requireOneOf(a.status, "status", ["open", "acknowledged", "false_positive"] as const)),

  // ------------------------------------------------------------ running programs
  process_list: () => programs.list(),

  // ------------------------------------------------------------ screen time
  screentime_summary: (a, c) => {
    const day = optString(a.day, "day", 10) ?? screentime.dayKey(new Date());
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) throw invalid("day must be YYYY-MM-DD");
    return screentime.summary(c.db, day);
  },
  screentime_app_week: (a, c) => {
    const day = optString(a.day, "day", 10) ?? screentime.dayKey(new Date());
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) throw invalid("day must be YYYY-MM-DD");
    return screentime.appWeek(c.db, requireString(a.key, "key", 1024), day);
  },

  // ------------------------------------------------------------ this pc, devices, account
  device_specs: (a) => hardware.specs(a.refresh === true),
  peripherals_list: (a) => hardware.peripherals(a.refresh === true),
  user_profile: () => hardware.profile(),

  // ------------------------------------------------------------ media
  media_now_playing: () => media.nowPlaying(),
  media_control: (a) => media.control(a.appId, requireOneOf(a.action, "action", media.MEDIA_ACTIONS)),
  sound_sources: () => media.soundSources(),

  // ------------------------------------------------------------ battery optimization (user actions only)
  power_status: () => power.status(),
  power_set_mode: async (a, c) => {
    const mode = requireOneOf(a.mode, "mode", ["efficiency", "balanced", "performance"] as const);
    await power.setMode(mode);
    repo.recordActivity(c.db, { module: "power", kind: "power_mode", severity: "notice", title: `Power mode set to "${power.MODE_LABEL[mode]}" at user request` });
  },
  power_set_timeout: async (a, c) => {
    const kind = requireOneOf(a.kind, "kind", ["screen", "sleep"] as const);
    const source = requireOneOf(a.source, "source", ["ac", "dc"] as const);
    const minutes = requireInt(a.minutes, "minutes", 0, 300);
    await power.setTimeoutMins(kind, source, minutes);
    repo.recordActivity(c.db, {
      module: "power",
      kind: "power_timeout",
      severity: "notice",
      title: `${kind === "screen" ? "Turn off screen" : "Sleep"} ${source === "dc" ? "on battery" : "when plugged in"}: ${minutes ? `after ${minutes} min` : "never"} (user request)`,
    });
  },
  power_set_brightness: async (a, c) => {
    const level = requireInt(a.level, "level", 0, 100);
    await power.setBrightness(level);
    if (a.record === true) repo.recordActivity(c.db, { module: "power", kind: "brightness", severity: "info", title: `Display brightness set to ${level}% at user request` });
  },

  // ------------------------------------------------------------ driver updates (Windows Update)
  driver_updates: () => driverUpdates.current(),
  driver_updates_check: async (a, c) => {
    const r = await driverUpdates.check();
    if (a.record === true && r.state === "done") {
      const rec = r.updates.filter((u) => u.advice === "recommended").length;
      repo.recordActivity(c.db, { module: "drivers", kind: "driver_updates_check", severity: rec ? "notice" : "info", title: rec ? `${rec} recommended driver update${rec === 1 ? "" : "s"} available` : `Driver updates checked: ${r.updates.length} optional`, detail: r.updates.map((u) => u.title).join("\n").slice(0, 4000) });
    }
    return r;
  },
  driver_update_install: async (a, c) => {
    const id = requireString(a.id, "id", 40);
    const title = driverUpdates.current().updates.find((u) => u.id === id)?.title ?? id;
    await protection.beforeChange(c.db, "driver");
    try {
      const r = await driverUpdates.install(id);
      repo.recordActivity(c.db, { module: "drivers", kind: "driver_update_install", severity: r.ok ? "notice" : "warning", title: r.ok ? `Installed driver update: ${title}` : `Driver update failed: ${title}`, detail: r.message });
      if (r.ok) void drivers.scan(true).catch(() => {});
      return r;
    } catch (e) {
      if ((e as { kind?: string }).kind !== "cancelled") repo.recordActivity(c.db, { module: "drivers", kind: "driver_update_install", severity: "warning", title: `Driver update failed: ${title}`, detail: (e as Error).message });
      throw e;
    }
  },

  // ------------------------------------------------------------ notifications (the top-bar bell)
  notifications_list: (a, c) => {
    const lastSeen = repo.getSetting<number>(c.db, "notifications.lastSeenId");
    const items = c.db.all<repo.ActivityEvent>(
      `SELECT id, ts, module, kind, severity, title, detail, ref_id AS refId, source FROM activity_event
       WHERE severity IN ('notice', 'warning', 'critical') ORDER BY id DESC LIMIT ?`,
      optInt(a.limit, "limit", 1, 100, 30),
    );
    const unread = c.db.get<{ n: number }>("SELECT COUNT(*) AS n FROM activity_event WHERE severity IN ('notice', 'warning', 'critical') AND id > ?", lastSeen)?.n ?? 0;
    return { items, unread: Number(unread), lastSeenId: lastSeen };
  },
  notifications_mark_read: (_a, c) => {
    const max = c.db.get<{ m: number | null }>("SELECT MAX(id) AS m FROM activity_event")?.m ?? 0;
    repo.setSetting(c.db, "notifications.lastSeenId", Number(max));
  },

  // ------------------------------------------------------------ machine health
  health_thermal: (_a, c) => health.thermal(c.db),
  health_report: (_a, c) => health.report(c.db),
  health_cooling: async (a, c) => {
    const on = a.on === true;
    await health.setCooling(c.db, on, optInt(a.cap, "cap", 50, 99, 80));
    repo.recordActivity(c.db, {
      module: "health",
      kind: "cooling_mode",
      severity: "notice",
      title: on ? "Cooling mode on: CPU speed capped and power mode set to best efficiency (user request)" : "Cooling mode off: previous CPU and power settings restored (user request)",
    });
    return health.thermal(c.db);
  },
  maintenance_mark_cleaned: (a, c) => {
    const day = optString(a.day, "day", 10) ?? new Date().toISOString().slice(0, 10);
    repo.setSetting(c.db, "maintenance.lastCleaned", day);
    repo.recordActivity(c.db, { module: "health", kind: "maintenance", severity: "info", title: `Recorded a physical clean on ${day}` });
  },

  // ------------------------------------------------------------ app updates (in place)
  update_status: () => updater.current(),
  update_check: (_a, c) => updater.check(repo.getSetting<string>(c.db, "updates.feedUrl") || null),
  update_prepare: () => updater.prepare((p) => emit("update://progress", { progress: p })),
  update_pick_file: async (_a, c) => {
    const r = await dialog.showOpenDialog(c.window()!, { title: "Choose an ORBIT update", properties: ["openFile"], filters: [{ name: "ORBIT update", extensions: ["asar"] }] });
    if (r.canceled || !r.filePaths[0]) return null;
    return updater.prepareFromFile(r.filePaths[0]);
  },
  update_apply: async (_a, c) => {
    const v = updater.current().ready?.version;
    repo.recordActivity(c.db, { module: "updates", kind: "update_apply", severity: "notice", title: `Updating ORBIT ${app.getVersion()} to ${v} (user request)` });
    await updater.apply(c.quit);
  },

  // ------------------------------------------------------------ wi-fi
  wifi_status: () => wifi.status(),
  wifi_networks: () => wifi.networks(),
  wifi_profiles: () => wifi.profiles(),
  wifi_history: () => wifi.historySamples(),
  wifi_connect: async (a, c) => {
    const profile = requireString(a.profile, "profile", 64);
    try {
      await wifi.connect(profile);
      repo.recordActivity(c.db, { module: "wifi", kind: "wifi_connect", severity: "info", title: `Connected to Wi-Fi network "${profile}" at user request` });
    } catch (e) {
      repo.recordActivity(c.db, { module: "wifi", kind: "wifi_connect", severity: "warning", title: `Could not connect to "${profile}"`, detail: (e as Error).message });
      throw e;
    }
  },
  wifi_key: async (a, c) => {
    const profile = requireString(a.profile, "profile", 64);
    const k = await wifi.wifiKey(profile);
    // The fact is recorded; the password itself never is.
    repo.recordActivity(c.db, { module: "wifi", kind: "wifi_key_viewed", severity: "notice", title: `Viewed the saved password for "${profile}"` });
    return k;
  },
  wifi_qr_parse: (a) => {
    const q = wifi.parseWifiQr(requireString(a.text, "text", 512));
    return q ? { ssid: q.ssid, type: q.type, hasPassword: !!q.password, hidden: q.hidden } : null;
  },
  wifi_add_from_qr: async (a, c) => {
    const r = await wifi.addFromQr(requireString(a.text, "text", 512));
    repo.recordActivity(c.db, { module: "wifi", kind: "wifi_profile_added", severity: "notice", title: `Saved Wi-Fi network "${r.ssid}" from a QR code`, detail: r.message });
    return r;
  },
  wifi_join: async (a, c) => {
    const ssid = requireString(a.ssid, "ssid", 64);
    const password = optString(a.password, "password", 64);
    try {
      const r = await wifi.connectNew(ssid, password);
      // The password goes to Windows' profile store only; it is never logged.
      repo.recordActivity(c.db, { module: "wifi", kind: "wifi_profile_added", severity: "notice", title: `Joined Wi-Fi network "${r.ssid}" at user request`, detail: r.message });
      return r;
    } catch (e) {
      repo.recordActivity(c.db, { module: "wifi", kind: "wifi_connect", severity: "warning", title: `Could not join "${ssid}"`, detail: (e as Error).message });
      throw e;
    }
  },
  wifi_portal_check: () => portal.check(),
  wifi_portal_open: (a, c) => {
    const url = requireString(a.url, "url", 2048);
    portal.open(url, c.window());
    repo.recordActivity(c.db, { module: "wifi", kind: "wifi_portal_opened", severity: "info", title: "Opened a Wi-Fi sign-in page", detail: url.replace(/[?#].*$/, "") });
  },
  wifi_disconnect: async (a, c) => {
    await wifi.disconnect(optString(a.interface, "interface", 64) ?? undefined);
    repo.recordActivity(c.db, { module: "wifi", kind: "wifi_disconnect", severity: "notice", title: "Disconnected Wi-Fi at user request" });
  },

  // ------------------------------------------------------------ fixes & privileges
  fix_run: async (a, c) => {
    const fix = requireOneOf(a.fix, "fix", ["flush_dns", "renew_ip", "reset_network", "restart_wifi", "restart_audio", "restart_camera"] as const);
    await protection.beforeChange(c.db, "fix");
    try {
      const r = await fixes.run(fix);
      repo.recordActivity(c.db, { module: "diagnostics", kind: "fix_run", severity: r.ok ? "notice" : "warning", title: `Quick fix "${fix.replace("_", " ")}" ${r.ok ? "completed" : "reported a problem"}`, detail: r.message });
      return r;
    } catch (e) {
      if ((e as { kind?: string }).kind !== "cancelled") repo.recordActivity(c.db, { module: "diagnostics", kind: "fix_run", severity: "warning", title: `Quick fix "${fix.replace("_", " ")}" failed`, detail: (e as Error).message });
      throw e;
    }
  },
  permissions_status: async () => {
    const { execFile } = await import("node:child_process");
    const reg = (key: string, value: string) =>
      new Promise<string | null>((resolve) =>
        execFile(join(process.env.SystemRoot ?? "C:\\Windows", "System32", "reg.exe"), ["query", key, "/v", value], { windowsHide: true, timeout: 5000 }, (err, out) =>
          resolve(err ? null : (String(out).match(new RegExp(`${value}\\s+REG_\\w+\\s+(.+)`))?.[1]?.trim() ?? null)),
        ),
      );
    const consent = "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\CapabilityAccessManager\\ConsentStore\\location";
    const [loc, locDesktop, toast] = await Promise.all([
      reg(consent, "Value"),
      reg(consent + "\\NonPackaged", "Value"),
      reg("HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\PushNotifications", "ToastEnabled"),
    ]);
    const allow = (v: string | null) => (v == null ? null : v.toLowerCase() === "allow");
    return {
      elevated: await system.isElevated(),
      packaged: app.isPackaged,
      location: allow(loc) === false ? false : allow(locDesktop) ?? allow(loc),
      notifications: toast == null ? true : toast !== "0x0",
      startAtLogin: app.isPackaged ? app.getLoginItemSettings({ args: ["--hidden"] }).openAtLogin : null,
    };
  },
  app_relaunch: async (a, c) => {
    const admin = a.admin === true;
    repo.recordActivity(c.db, { module: "settings", kind: "relaunch", severity: "notice", title: admin ? "Restarting ORBIT as administrator at user request" : "Restarting ORBIT with standard rights" });
    await c.relaunch(admin);
  },

  // ------------------------------------------------------------ logs
  log_pick_file: async (_a, c) => {
    const r = await dialog.showOpenDialog(c.window()!, {
      title: "Import log file",
      properties: ["openFile"],
      filters: [
        { name: "Log files", extensions: ["log", "txt", "jsonl", "ndjson", "json", "out", "err", "csv"] },
        { name: "All files", extensions: ["*"] },
      ],
    });
    const path = r.canceled ? null : r.filePaths[0];
    if (!path) return null;
    const s = await stat(path);
    if (!s.isFile()) throw invalid("not a regular file");
    pickedFiles.add(path);
    return { path, name: path.split(/[\\/]/).pop() ?? path, sizeBytes: s.size };
  },
  log_read_file: async (a) => {
    const path = requireString(a.path, "path", 1024);
    if (!pickedFiles.has(path)) throw denied("ORBIT only reads files you choose in the file dialog");
    const max = optInt(a.maxBytes, "maxBytes", 4096, 16 << 20, 8 << 20);
    let offset = requireInt(a.offset, "offset", 0, Number.MAX_SAFE_INTEGER);
    const fh = await open(path, "r");
    try {
      const size = (await fh.stat()).size;
      const head = Buffer.alloc(2);
      await fh.read(head, 0, 2, 0);
      const utf16 = head[0] === 0xff && head[1] === 0xfe;
      offset = Math.min(offset, size);
      if (utf16 && offset < 2) offset = 2;
      if (utf16 && offset % 2) offset--;
      const len = Math.min(max, size - offset);
      const buf = Buffer.alloc(len);
      await fh.read(buf, 0, len, offset);
      const eof = offset + len >= size;
      let end = len;
      if (!eof) {
        // End on a line boundary so lines are never split between chunks.
        if (utf16) {
          end = 0;
          for (let i = len - 2; i >= 0; i -= 2) if (buf[i] === 0x0a && buf[i + 1] === 0) { end = i + 2; break; }
        } else {
          end = buf.lastIndexOf(0x0a) + 1;
        }
      }
      const text = buf.subarray(0, end).toString(utf16 ? "utf16le" : "utf8").replace(/^﻿/, "");
      return { text, nextOffset: offset + end, sizeBytes: size, eof: eof || end === 0 && len === 0, encoding: utf16 ? "utf-16le" : "utf-8" };
    } finally {
      await fh.close();
    }
  },
  log_windows_events: async (a) => {
    const channel = requireOneOf(a.channel, "channel", ["System", "Application", "Setup", "Security"] as const);
    const max = optInt(a.maxEvents, "maxEvents", 1, 5000, 500);
    const rows = await ps<{ ts: string; lvl: number; id: number; prov: string; rec: number; msg: string | null }>("events", { channel, max }, 120_000);
    return rows.map((r) => ({ ts: r.ts, level: r.lvl, eventId: r.id, provider: r.prov, recordId: r.rec, message: r.msg, channel }));
  },
  log_bookmark: (a, c) => {
    const e = (a.entry ?? {}) as Args;
    const id = Number(
      c.db.run(
        "INSERT INTO log_entry (source_label, ts, severity, provider, event_id, message, raw, note, bookmarked_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
        optString(e.source, "source", 300), optString(e.ts, "ts", 64), optString(e.severity, "severity", 20), optString(e.provider, "provider", 300),
        optString(e.eventId, "eventId", 40), requireString(e.message ?? "", "message", 20000), requireString(e.raw ?? "", "raw", 40000),
        optString(a.note, "note", 2000), new Date().toISOString(),
      ).lastInsertRowid,
    );
    return id;
  },
  log_bookmarks: (_a, c) =>
    c.db.all("SELECT id, source_label AS source, ts, severity, provider, event_id AS eventId, message, raw, note, bookmarked_at AS bookmarkedAt FROM log_entry ORDER BY bookmarked_at DESC LIMIT 1000"),
  log_bookmark_delete: (a, c) => void c.db.run("DELETE FROM log_entry WHERE id = ?", requireInt(a.id, "id", 1, Number.MAX_SAFE_INTEGER)),

  // ------------------------------------------------------------ diagnostics
  diag_interfaces: () => diagnostics.interfaces(),
  diag_dns: (a) => diagnostics.dnsTest(requireString(a.domain, "domain", 253), Array.isArray(a.servers) ? a.servers.filter((s): s is string => typeof s === "string") : []),
  diag_ping: (a) => diagnostics.ping(requireString(a.target, "target", 253), optInt(a.count, "count", 1, 20, 4)),
  diag_tcp: (a) => diagnostics.tcpTest(requireString(a.target, "target", 253), requireInt(a.port, "port", 1, 65535)),
  diag_traceroute: (a) => diagnostics.traceroute(requireString(a.target, "target", 253), optInt(a.maxHops, "maxHops", 1, 40, 30)),
  diag_set_cancel: (a) => diagnostics.setCancel(a.cancelled === true),
  diag_start_run: (a, c) => diagnostics.startRun(c.db, requireString(a.target, "target", 200)),
  diag_add_result: (a, c) =>
    diagnostics.addResult(c.db, {
      runId: requireString(a.runId, "runId", 64),
      test: requireString(a.test, "test", 64),
      target: optString(a.target, "target", 253),
      outcome: requireString(a.outcome, "outcome", 20),
      metric: a.metric,
      message: requireString(a.message, "message", 2000),
    }),
  diag_finish_run: (a, c) =>
    diagnostics.finishRun(c.db, requireString(a.runId, "runId", 64), requireString(a.status, "status", 40), requireString(a.summary, "summary", 2000), requireOneOf(a.severity, "severity", SEVERITIES)),
  diag_runs: (a, c) => diagnostics.recentRuns(c.db, optInt(a.limit, "limit", 1, 200, 20)),

  // ------------------------------------------------------------ activity, settings, privacy, export
  activity_list: (a, c) => repo.listActivity(c.db, optString(a.query, "query", 200), optString(a.module, "module", 40), optInt(a.limit, "limit", 1, 2000, 200)),
  activity_record: (a, c) =>
    repo.recordActivity(c.db, {
      module: requireOneOf(a.module, "module", MODULES),
      kind: requireString(a.kind, "kind", 64),
      severity: requireOneOf(a.severity, "severity", SEVERITIES),
      title: requireString(a.title, "title", 300),
      detail: optString(a.detail, "detail", 4000),
    }),
  settings_get_all: (_a, c) => repo.allSettings(c.db),
  settings_set: (a, c) => {
    const key = requireString(a.key, "key", 80);
    repo.setSetting(c.db, key, a.value);
    // Started at sign-in, ORBIT opens hidden in the tray so it can react to USB devices.
    if (key === "general.launchAtStartup" && app.isPackaged) app.setLoginItemSettings({ openAtLogin: a.value === true, args: ["--hidden"] });
  },
  storage_info: (_a, c) => repo.storageInfo(c.db),
  clear_history: (a, c) => {
    const scope = requireString(a.scope, "scope", 20);
    const n = repo.clearHistory(c.db, scope);
    if (scope !== "activity" && scope !== "all") repo.recordActivity(c.db, { module: "settings", kind: "history_cleared", severity: "notice", title: `Cleared local ${scope} history (${n} records)` });
    if (scope === "usb" || scope === "all") c.usb.current = null;
    return n;
  },
  export_save: async (a, c) => {
    const format = requireOneOf(a.format, "format", ["csv", "json", "html", "txt", "md", "mid", "wav"] as const);
    const content = requireString(a.content, "content", 200 << 20);
    const name = requireString(a.defaultName, "name", 200).replace(/[^A-Za-z0-9._ -]/g, "").slice(0, 100);
    const r = await dialog.showSaveDialog(c.window()!, { title: "Export", defaultPath: name, filters: [{ name: format.toUpperCase(), extensions: [format] }] });
    if (r.canceled || !r.filePath) return null;
    // Binary formats (MIDI) arrive base64-encoded.
    if (format === "mid" || format === "wav") await writeFile(r.filePath, Buffer.from(content, "base64"));
    else await writeFile(r.filePath, content, "utf8");
    repo.recordActivity(c.db, { module: "app", kind: "export", severity: "info", title: `Exported ${r.filePath.split(/[\\/]/).pop()}`, detail: r.filePath });
    return r.filePath;
  },
};
