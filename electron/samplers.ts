// Background collectors. Each one reads its interval from settings, and a failing OS
// source never takes down the app or the other collectors.
import { Notification, powerMonitor } from "electron";
import type { Ctx } from "./commands";
import { applyRetention, getSetting, recordActivity, shouldNotify } from "./db/repo";
import * as battery from "./services/battery";
import * as driverUpdates from "./services/driverUpdates";
import { emit } from "./services/events";
import * as hardware from "./services/hardware";
import * as health from "./services/health";
import * as network from "./services/network";
import * as perf from "./services/perf";
import * as screentime from "./services/screentime";
import * as updater from "./services/updater";
import * as usb from "./services/usb";
import * as vulns from "./services/vulns";
import * as automation from "./services/automation";
import * as hearing from "./services/hearing";
import * as privacy from "./services/privacy";
import * as wifi from "./services/wifi";
import * as boot from "./services/boot";
import * as changes from "./services/changes";
import * as companion from "./services/companion";
import * as forecast from "./services/forecast";
import * as costs from "./services/costs";
import * as tripwire from "./services/tripwire";
import * as lanWatch from "./services/lanwatch";
import * as aux from "./services/auxwindows";

const log = (m: string, e: unknown) => console.warn(`[orbit] ${m}:`, (e as Error)?.message ?? e);

function notify(ctx: Ctx, kind: string, intervalSecs: number, title: string, body: string) {
  if (!Notification.isSupported() || !shouldNotify(ctx.db, kind, intervalSecs)) return;
  new Notification({ title, body, silent: false }).show();
}

function loop(fn: () => Promise<number>) {
  let stopped = false;
  const tick = async () => {
    if (stopped) return;
    let delay = 60_000;
    try {
      delay = await fn();
    } catch (e) {
      log("sampler", e);
    }
    if (!stopped) setTimeout(tick, delay);
  };
  setTimeout(tick, 2000);
  return () => void (stopped = true);
}

/**
 * A user-facing USB device was plugged in. Depending on Settings › Notifications:
 * "open" brings ORBIT to the front on USB Security with the device selected,
 * "notify" shows a Windows notification (click opens the device), "off" does neither.
 * Hubs, controllers and other infrastructure entries never trigger this.
 */
function onUsbInserted(ctx: Ctx, changes: usb.UsbChange[], alerts: { title: string; body: string }[]) {
  const arrived = changes.filter((c) => c.kind === "connected" && !c.infrastructure);
  if (!arrived.length) return;
  const mode = getSetting<string>(ctx.db, "usb.onInsert");
  if (mode === "off") return;
  // A composite device (e.g. a keyboard with a hub) arrives as several entries; describe it once.
  const main = arrived.find((c) => c.trust === "untrusted") ?? arrived.find((c) => c.firstTime) ?? arrived[0];
  const route = `usb/${encodeURIComponent(main.deviceId)}`;
  const name = main.name ?? "USB device";
  const title = alerts[0]?.title ?? (main.trust === "trusted" ? `Trusted USB device connected: ${name}` : `USB device connected: ${name}`);
  const body = alerts[0]?.body ?? (main.trust === "trusted" ? "You marked this device as trusted." : "Open ORBIT to review it.");
  if (mode === "open") ctx.reveal(route);
  if (Notification.isSupported()) {
    const n = new Notification({ title, body, silent: mode === "open" });
    n.on("click", () => ctx.reveal(route));
    n.show();
  }
}

export function startSamplers(ctx: Ctx): () => void {
  const stops: (() => void)[] = [];

  // Ransomware tripwire (only when the user turned it on): watch the decoys, and check them every minute.
  const onTrip = (a: tripwire.TripwireAlert) => {
    ctx.reveal("tripwire");
    if (Notification.isSupported()) {
      const n = new Notification({ title: "Possible ransomware: a decoy file was " + a.what, body: a.suspects[0] ? `Writing most right now: ${a.suspects[0].name}. Open ORBIT to review.` : "Open ORBIT to review.", urgency: "critical" });
      n.on("click", () => ctx.reveal("tripwire"));
      n.show();
    }
  };
  tripwire.onTripped(onTrip);
  if (getSetting<boolean>(ctx.db, "security.tripwire")) tripwire.start(ctx.db);
  stops.push(() => tripwire.stop());
  stops.push(
    loop(async () => {
      if (getSetting<boolean>(ctx.db, "security.tripwire")) await tripwire.check(ctx.db);
      return 60_000;
    }),
  );

  // New devices on the local network (Windows' neighbour table; no scanning), every 5 minutes.
  stops.push(
    loop(async () => {
      const fresh = await lanWatch.sample(ctx.db);
      if (fresh.length && getSetting<boolean>(ctx.db, "lan.newDeviceAlerts"))
        notify(ctx, "lan_new_device", 60, fresh.length === 1 ? "New device on your network" : `${fresh.length} new devices on your network`, fresh.map((d) => `${d.name ?? d.ip} (${d.mac})`).join(", "));
      return 5 * 60_000;
    }),
  );

  // 1 s performance counters for the live graphs (memory only, never persisted).
  stops.push(perf.start());
  // Wi-Fi signal history (memory only): every 5 s while an adapter exists, every minute otherwise.
  stops.push(loop(() => wifi.sample()));

  // Screen time: foreground app per day/hour (local only; idle and locked time not counted).
  stops.push(screentime.start(ctx.db));

  // Charger plugged in / unplugged: the charging animation plays inside ORBIT when it's the window in
  // use, otherwise in a small see-through window over other apps (Settings › Battery › charging animation).
  const onAc = () => {
    const w = ctx.window();
    const inApp = !!w && w.isVisible() && !w.isMinimized() && w.isFocused();
    emit("power://source", { onAc: true, inApp });
    if (!inApp && getSetting<boolean>(ctx.db, "battery.chargeAnimation")) aux.showCharge();
  };
  const onBattery = () => emit("power://source", { onAc: false });
  powerMonitor.on("on-ac", onAc);
  powerMonitor.on("on-battery", onBattery);
  stops.push(() => {
    powerMonitor.off("on-ac", onAc);
    powerMonitor.off("on-battery", onBattery);
  });

  // Driver updates from Windows Update: searched automatically (5 minutes after start, then
  // every 12 hours). Searching never downloads or installs anything.
  let firstUpdateCheck = true;
  stops.push(
    loop(async () => {
      if (firstUpdateCheck) {
        firstUpdateCheck = false;
        return 5 * 60_000;
      }
      const before = new Set(driverUpdates.current().updates.map((u) => u.id));
      const r = await driverUpdates.check();
      const fresh = r.updates.filter((u) => u.advice === "recommended" && !before.has(u.id));
      if (r.state === "done" && fresh.length) {
        recordActivity(ctx.db, {
          module: "drivers",
          kind: "driver_updates_found",
          severity: "notice",
          title: `${fresh.length} recommended driver update${fresh.length === 1 ? "" : "s"} available`,
          detail: fresh.map((u) => u.title).join("\n"),
        });
      }
      return 12 * 3600_000;
    }),
  );

  // Temperatures every 10 s (memory only); warn once per 30 minutes when the PC runs too hot.
  stops.push(
    loop(async () => {
      const s = await health.sample();
      const limit = getSetting<number>(ctx.db, "health.tempAlertC");
      if (s.maxC != null && s.maxC >= limit && shouldNotify(ctx.db, "temp_high", 1800)) {
        recordActivity(ctx.db, { module: "health", kind: "temp_high", severity: "warning", title: `PC is running hot: ${Math.round(s.maxC)} °C`, detail: "Open Machine health to turn on cooling mode or see which apps are using the CPU." });
        if (Notification.isSupported()) {
          const n = new Notification({ title: `PC is running hot (${Math.round(s.maxC)} °C)`, body: "Open ORBIT to cool it down." });
          n.on("click", () => ctx.reveal("health"));
          n.show();
        }
      }
      return 10_000;
    }),
  );

  // ORBIT updates: look for a newer version (feed or Downloads) at start and every 6 hours.
  // Finding one only shows it in the top bar; downloading and installing wait for the user.
  stops.push(
    loop(async () => {
      if (!getSetting<boolean>(ctx.db, "updates.autoCheck")) return 3600_000;
      const before = updater.current().available?.version;
      const r = await updater.check(getSetting<string>(ctx.db, "updates.feedUrl") || null);
      if (r.available && r.available.version !== before) {
        recordActivity(ctx.db, { module: "updates", kind: "update_available", severity: "notice", title: `ORBIT ${r.available.version} is available`, detail: "Open Settings > Updates to install it. Your data and settings are kept." });
        emit("update://available", r);
      }
      return 6 * 3600_000;
    }),
  );

  // Network connection history.
  let first = true;
  stops.push(
    loop(async () => {
      const secs = Math.max(5, getSetting<number>(ctx.db, "network.refreshSecs"));
      if (getSetting<boolean>(ctx.db, "network.historyEnabled")) {
        const snap = await network.snapshot(secs * 500);
        const fresh = network.recordHistory(ctx.db, snap);
        if (!first) network.noteNewProcesses(ctx.db, fresh);
        first = false;
      }
      return secs * 1000;
    }),
  );

  // Battery observations and threshold alerts.
  stops.push(
    loop(async () => {
      const s = await battery.status();
      if (s.batteries.length === 0) return 600_000; // desktop: check rarely
      battery.record(ctx.db, s.batteries);
      for (const a of battery.evaluateAlerts(ctx.db, s.batteries)) {
        battery.alertActivity(ctx.db, a);
        notify(ctx, a.kind, 1800, a.title, a.body);
      }
      return getSetting<number>(ctx.db, "battery.sampleSecs") * 1000;
    }),
  );

  // USB: baseline, then event-driven refresh.
  let busy = false;
  const refreshUsb = async () => {
    if (busy || !getSetting<boolean>(ctx.db, "usb.watchEnabled")) return;
    busy = true;
    try {
      const current = await usb.enumerate();
      const previous = ctx.usb.current;
      if (previous && JSON.stringify(previous) === JSON.stringify(current)) return;
      const changes = usb.sync(ctx.db, current, previous);
      ctx.usb.current = current;
      const alerts = usb.activityFor(ctx.db, changes);
      onUsbInserted(ctx, changes, alerts);
      hardware.invalidatePeripherals();
      emit("usb://changed", changes);
    } catch (e) {
      ctx.usb.mode = `unavailable: ${(e as Error).message}`;
      log("usb", e);
    } finally {
      busy = false;
    }
  };
  void refreshUsb();
  stops.push(usb.watch(() => void refreshUsb(), (m) => (ctx.usb.mode = m)));

  // Vulnerability re-check, only when the user turned online matching on. Default once a day.
  stops.push(
    loop(async () => {
      if (!getSetting<boolean>(ctx.db, "vuln.onlineMatching")) return 3600_000;
      const hours = getSetting<number>(ctx.db, "vuln.autoScanHours") || 24;
      const last = Date.parse(getSetting<string>(ctx.db, "vuln.lastCheck") || "") || 0;
      if (Date.now() - last >= hours * 3600_000) {
        await vulns.check(ctx.db);
        const c = vulns.status(ctx.db).counts;
        if (c.exploited > 0 || c.critical > 0)
          notify(ctx, "vuln", 24 * 3600, "Vulnerable software found", `${c.critical} critical${c.exploited ? `, ${c.exploited} actively exploited` : ""}. Open ORBIT › Software to see which programs to update.`);
      }
      return 3600_000;
    }),
  );

  // Camera / microphone / location sessions into Activity History, hearing dose, automation rules.
  stops.push(loop(() => privacy.watch(ctx.db)));
  stops.push(loop(() => hearing.sample(ctx.db)));
  stops.push(loop(() => automation.tick(ctx.db)));

  // Forecast data (free space, battery health, drive wear): hourly, one value per day.
  stops.push(
    loop(async () => {
      await forecast.recordDaily(ctx.db);
      return 3600_000;
    }),
  );
  // Energy and internet use per day for the Costs page (every minute, local only).
  stops.push(loop(async () => costs.sample(ctx.db)));
  // Boot history from the event logs: at start, then every 6 hours.
  stops.push(
    loop(async () => {
      await boot.sync(ctx.db, true);
      return 6 * 3600_000;
    }),
  );
  // "What changed?" inventory: 3 minutes after start (out of the startup rush), then hourly.
  let firstChanges = true;
  stops.push(
    loop(async () => {
      if (firstChanges) {
        firstChanges = false;
        return 3 * 60_000;
      }
      await changes.snapshot(ctx.db);
      return 3600_000;
    }),
  );
  // Phone companion, when the user left it on.
  if (getSetting<boolean>(ctx.db, "companion.enabled")) void companion.start(ctx.db, ctx.dataDir).catch((e) => log("companion", e));
  stops.push(() => companion.stop());

  // Retention, every 6 hours.
  stops.push(
    loop(async () => {
      applyRetention(ctx.db);
      return 6 * 3600_000;
    }),
  );

  return () => stops.forEach((s) => s());
}
