// USB Security Manager: enumeration, event-driven change detection, trust list, history.
import { spawn, type ChildProcess } from "node:child_process";
import { createInterface } from "node:readline";
import { now, type Db } from "../db/database";
import { getSetting, recordActivity } from "../db/repo";
import { denied, invalid, notFound, unavailable } from "../lib/errors";
import { isUsbInfrastructure, parseUsbIds } from "../lib/parsers";
import { run, SYS } from "../platform/exec";
import { ps } from "../platform/powershell";
import { USB_WATCH_SCRIPT } from "../platform/scripts";
import { isElevated } from "./system";

export interface UsbDeviceInfo {
  deviceId: string;
  name: string | null;
  manufacturer: string | null;
  vendorId: string | null;
  productId: string | null;
  serial: string | null;
  deviceClass: string | null;
  status: string | null;
  service: string | null;
  infrastructure: boolean;
}

export interface UsbChange {
  deviceId: string;
  name: string | null;
  kind: "connected" | "disconnected";
  trust: string;
  firstTime: boolean;
  infrastructure: boolean;
}

export async function enumerate(): Promise<UsbDeviceInfo[]> {
  const rows = await ps<{ id: string; n: string | null; m: string | null; c: string | null; s: string | null; svc: string | null }>("usb");
  return rows
    .map((r) => ({
      deviceId: r.id,
      name: r.n,
      manufacturer: r.m && !r.m.startsWith("(") ? r.m : null, // "(Standard system devices)" is not a vendor
      ...parseUsbIds(r.id),
      deviceClass: r.c,
      status: r.s,
      service: r.svc,
      infrastructure: isUsbInfrastructure(r.id, r.n),
    }))
    .sort((a, b) => a.deviceId.localeCompare(b.deviceId));
}

/**
 * Reconcile the current list with the database. `previous` is null for the startup
 * baseline, when no "connected" events are logged for devices already present.
 */
export function sync(db: Db, current: UsbDeviceInfo[], previous: UsbDeviceInfo[] | null): UsbChange[] {
  const ts = now();
  const prevIds = new Set((previous ?? []).map((d) => d.deviceId));
  const curIds = new Set(current.map((d) => d.deviceId));
  const changes: UsbChange[] = [];
  db.tx(() => {
    if (!previous) db.run("UPDATE usb_device SET connected = 0");
    for (const d of current) {
      const existing = db.get<{ trust: string }>("SELECT trust FROM usb_device WHERE device_id = ?", d.deviceId);
      db.run(
        `INSERT INTO usb_device (device_id, name, manufacturer, vendor_id, product_id, serial, device_class, first_seen, last_seen, connected)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?8, 1)
         ON CONFLICT(device_id) DO UPDATE SET name = COALESCE(excluded.name, usb_device.name),
           manufacturer = COALESCE(excluded.manufacturer, usb_device.manufacturer),
           device_class = COALESCE(excluded.device_class, usb_device.device_class), last_seen = excluded.last_seen, connected = 1`,
        d.deviceId, d.name, d.manufacturer, d.vendorId, d.productId, d.serial, d.deviceClass, ts,
      );
      if (!existing) db.run("INSERT INTO usb_device_event (device_id, ts, kind) VALUES (?, ?, 'first_seen')", d.deviceId, ts);
      const arrived = previous != null && !prevIds.has(d.deviceId);
      if (arrived) {
        db.run("INSERT INTO usb_device_event (device_id, ts, kind) VALUES (?, ?, 'connected')", d.deviceId, ts);
        changes.push({ deviceId: d.deviceId, name: d.name, kind: "connected", trust: existing?.trust ?? "unknown", firstTime: !existing, infrastructure: d.infrastructure });
      }
    }
    for (const d of previous ?? []) {
      if (curIds.has(d.deviceId)) continue;
      db.run("UPDATE usb_device SET connected = 0, last_seen = ? WHERE device_id = ?", ts, d.deviceId);
      db.run("INSERT INTO usb_device_event (device_id, ts, kind) VALUES (?, ?, 'disconnected')", d.deviceId, ts);
      const trust = db.get<{ trust: string }>("SELECT trust FROM usb_device WHERE device_id = ?", d.deviceId)?.trust ?? "unknown";
      changes.push({ deviceId: d.deviceId, name: d.name, kind: "disconnected", trust, firstTime: false, infrastructure: d.infrastructure });
    }
  });
  return changes;
}

/** Record activity for user-visible changes; returns notifications to show. */
export function activityFor(db: Db, changes: UsbChange[]): { title: string; body: string }[] {
  const notify = getSetting<boolean>(db, "usb.notifyUntrusted");
  const notes: { title: string; body: string }[] = [];
  for (const ch of changes.filter((c) => !c.infrastructure)) {
    const name = ch.name ?? "Unnamed USB device";
    let severity: "info" | "notice" | "warning" = "info";
    let title = `USB device removed: ${name}`;
    if (ch.kind === "connected") {
      if (ch.trust === "untrusted") [severity, title] = ["warning", `Untrusted USB device connected: ${name}`];
      else if (ch.trust === "trusted") title = `Trusted USB device connected: ${name}`;
      else if (ch.firstTime) [severity, title] = ["notice", `New USB device connected: ${name}`];
      else title = `USB device connected: ${name}`;
    }
    recordActivity(db, {
      module: "usb",
      kind: ch.kind,
      severity,
      title,
      detail: ch.firstTime ? "First time ORBIT has seen this device. Being new is not evidence that it is harmful." : `Trust status: ${ch.trust}`,
      refId: ch.deviceId,
    });
    if (notify && ch.kind === "connected" && ch.trust !== "trusted") notes.push({ title, body: "Open ORBIT › USB Security to review it and mark it trusted or untrusted." });
  }
  return notes;
}

export function list(db: Db, current: UsbDeviceInfo[] | null) {
  return db
    .all<{
      device_id: string; name: string | null; manufacturer: string | null; vendor_id: string | null; product_id: string | null;
      serial: string | null; device_class: string | null; trust: string; first_seen: string; last_seen: string; connected: number;
    }>("SELECT * FROM usb_device ORDER BY connected DESC, last_seen DESC")
    .map((r) => {
      const live = current?.find((d) => d.deviceId === r.device_id);
      return {
        deviceId: r.device_id,
        name: r.name,
        manufacturer: r.manufacturer,
        vendorId: r.vendor_id,
        productId: r.product_id,
        serial: r.serial,
        deviceClass: r.device_class,
        trust: r.trust,
        firstSeen: r.first_seen,
        lastSeen: r.last_seen,
        connected: r.connected === 1,
        infrastructure: isUsbInfrastructure(r.device_id, r.name),
        status: live?.status ?? null,
        service: live?.service ?? null,
      };
    });
}

export function events(db: Db, limit: number) {
  return db.all(
    `SELECT e.device_id AS deviceId, d.name AS name, e.ts AS ts, e.kind AS kind FROM usb_device_event e
     LEFT JOIN usb_device d ON d.device_id = e.device_id ORDER BY e.ts DESC, e.id DESC LIMIT ?`,
    Math.min(Math.max(limit, 1), 5000),
  );
}

export function setTrust(db: Db, deviceId: string, trust: string) {
  if (!["trusted", "untrusted", "unknown"].includes(trust)) throw invalid("trust must be trusted, untrusted or unknown");
  const row = db.get<{ name: string | null }>("SELECT name FROM usb_device WHERE device_id = ?", deviceId);
  if (!row) throw notFound("device not found");
  db.tx(() => {
    db.run("UPDATE usb_device SET trust = ? WHERE device_id = ?", trust, deviceId);
    db.run("INSERT INTO usb_device_event (device_id, ts, kind) VALUES (?, ?, 'trust_changed')", deviceId, now());
  });
  recordActivity(db, { module: "usb", kind: "trust_changed", severity: "info", title: `Marked ${row.name ?? "USB device"} as ${trust}`, refId: deviceId });
}

/** Disable or re-enable a PnP device with pnputil (administrator only). */
export async function setEnabled(deviceId: string, enable: boolean) {
  if (!/^USB/i.test(deviceId) || deviceId.length > 400 || /["\r\n\0]/.test(deviceId)) throw invalid("not a USB device instance ID");
  if (!(await isElevated())) throw denied("Changing device state requires administrator rights. Restart ORBIT as administrator to use this action.");
  const r = await run(SYS.pnputil, [enable ? "/enable-device" : "/disable-device", deviceId], { timeoutMs: 60_000 });
  if (r.code !== 0) throw unavailable(`pnputil failed: ${(r.stdout || r.stderr).trim()}`);
}

/** Long-running WMI event listener. Calls `onChange` (debounced) for each burst of device changes. */
export function watch(onChange: () => void, onMode: (mode: string) => void): () => void {
  let child: ChildProcess | null = null;
  let stopped = false;
  let timer: NodeJS.Timeout | null = null;
  let fallback: NodeJS.Timeout | null = null;
  const startPolling = (why: string) => {
    onMode(`polling every 5 s (${why})`);
    fallback ??= setInterval(onChange, 5000);
  };
  const startChild = () => {
    if (stopped) return;
    const encoded = Buffer.from(USB_WATCH_SCRIPT, "utf16le").toString("base64");
    child = spawn(SYS.powershell, ["-NoLogo", "-NoProfile", "-NonInteractive", "-EncodedCommand", encoded], { windowsHide: true, stdio: ["ignore", "pipe", "ignore"] });
    createInterface({ input: child.stdout! }).on("line", (l) => {
      if (l === "ready") {
        onMode("event-driven (WMI device change notifications)");
        if (fallback) clearInterval(fallback), (fallback = null);
      } else if (l === "change") {
        if (timer) clearTimeout(timer);
        timer = setTimeout(onChange, 700); // let the PnP tree settle
      }
    });
    child.on("exit", () => {
      if (stopped) return;
      startPolling("event listener stopped; restarting");
      setTimeout(startChild, 10_000);
    });
  };
  startChild();
  return () => {
    stopped = true;
    child?.kill();
    if (fallback) clearInterval(fallback);
  };
}
