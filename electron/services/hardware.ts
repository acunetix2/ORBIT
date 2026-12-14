// "This PC" specs, connected peripherals and the Windows account, read with CIM/WMI and
// PnP queries (standard user rights). All values come from Windows and are shown as reported.
import { readFile } from "node:fs/promises";
import os from "node:os";
import { screen } from "electron";
import { ps } from "../platform/powershell";

// ------------------------------------------------------------ specs
const MEMORY_TYPES: Record<number, string> = {
  20: "DDR",
  21: "DDR2",
  24: "DDR3",
  26: "DDR4",
  27: "LPDDR",
  28: "LPDDR2",
  29: "LPDDR3",
  30: "LPDDR4",
  34: "DDR5",
  35: "LPDDR5",
};
const FORM_FACTORS: Record<number, string> = { 8: "DIMM", 12: "SO-DIMM", 13: "SO-DIMM" };
const PC_TYPES: Record<number, string> = { 1: "Desktop", 2: "Laptop", 3: "Workstation", 4: "Server", 5: "Server", 8: "Tablet" };
const CPU_ARCH: Record<number, string> = { 0: "x86", 5: "ARM", 9: "x64", 12: "ARM64" };

export const memoryType = (code: number) => MEMORY_TYPES[code] ?? null;

type Raw = Record<string, unknown> & { [k: string]: any }; // eslint-disable-line @typescript-eslint/no-explicit-any

export interface DeviceSpecs {
  readAt: string;
  computerName: string;
  system: { manufacturer: string; model: string; family: string | null; type: string | null; hypervisor: boolean };
  cpu: {
    name: string;
    manufacturer: string;
    cores: number;
    threads: number;
    baseMhz: number;
    currentMhz: number;
    l2KB: number;
    l3KB: number;
    socket: string | null;
    architecture: string;
    virtualization: boolean | null;
    identifier: string;
  };
  memory: {
    totalBytes: number;
    slots: number | null;
    maxBytes: number | null;
    modules: { slot: string; sizeBytes: number; speedMTs: number; configuredMTs: number; manufacturer: string; partNumber: string; type: string | null; formFactor: string | null }[];
  };
  gpus: { name: string; vendor: string; vramBytes: number | null; driverVersion: string; driverDate: string | null; width: number; height: number; refreshHz: number }[];
  storage: { name: string; media: string; bus: string; sizeBytes: number; health: string; firmware: string }[];
  volumes: { letter: string; label: string; fs: string; sizeBytes: number; freeBytes: number; type: string }[];
  displays: { label: string; width: number; height: number; refreshHz: number; scale: number; internal: boolean; sizeInches: number | null; year: number | null }[];
  network: { name: string; description: string; mac: string; linkSpeed: string; status: string }[];
  board: { manufacturer: string; product: string };
  bios: { vendor: string; version: string; date: string | null };
  os: { name: string; version: string; build: string; displayVersion: string | null; architecture: string; installedAt: string | null; bootAt: string | null };
}

let specsCache: { at: number; value: DeviceSpecs } | null = null;

export async function specs(force = false): Promise<DeviceSpecs> {
  if (!force && specsCache && Date.now() - specsCache.at < 10 * 60_000) return specsCache.value;
  const [r] = await ps<Raw>("specs", {}, 60_000);
  const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");
  const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);
  const arr = (v: unknown): Raw[] => (Array.isArray(v) ? v : v ? [v as Raw] : []);
  const monitors = arr(r.monitors);
  const displays = screen.getAllDisplays().map((d, i) => {
    const m = monitors[i];
    const cm = Array.isArray(m?.cm) ? (m.cm as number[]) : null;
    const inches = cm && cm[0] > 0 && cm[1] > 0 ? Math.round((Math.hypot(cm[0], cm[1]) / 2.54) * 10) / 10 : null;
    return {
      label: d.label || str(m?.name) || `Display ${i + 1}`,
      width: Math.round(d.size.width * d.scaleFactor),
      height: Math.round(d.size.height * d.scaleFactor),
      refreshHz: Math.round(d.displayFrequency || 0),
      scale: d.scaleFactor,
      internal: d.internal,
      sizeInches: inches,
      year: num(m?.year) || null,
    };
  });
  const value: DeviceSpecs = {
    readAt: new Date().toISOString(),
    computerName: str(r.system?.name) || os.hostname(),
    system: {
      manufacturer: str(r.system?.mfr),
      model: str(r.system?.model),
      family: str(r.system?.family) || null,
      type: PC_TYPES[num(r.system?.type)] ?? null,
      hypervisor: r.system?.hypervisor === true,
    },
    cpu: {
      name: str(r.cpu?.name) || os.cpus()[0]?.model || "Unknown processor",
      manufacturer: str(r.cpu?.mfr),
      cores: num(r.cpu?.cores) || os.cpus().length,
      threads: num(r.cpu?.threads) || os.cpus().length,
      baseMhz: num(r.cpu?.maxMhz),
      currentMhz: num(r.cpu?.curMhz),
      l2KB: num(r.cpu?.l2),
      l3KB: num(r.cpu?.l3),
      socket: str(r.cpu?.socket) || null,
      architecture: CPU_ARCH[num(r.cpu?.arch)] ?? os.arch(),
      virtualization: typeof r.cpu?.virt === "boolean" ? r.cpu.virt : null,
      identifier: str(r.cpu?.family),
    },
    memory: {
      totalBytes: num(r.system?.ram) || os.totalmem(),
      slots: num(r.slots) || null,
      maxBytes: num(r.maxRam) || null,
      modules: arr(r.memory).map((m) => ({
        slot: str(m.slot) || str(m.bank),
        sizeBytes: num(m.size),
        speedMTs: num(m.speed),
        configuredMTs: num(m.configured),
        manufacturer: str(m.mfr),
        partNumber: str(m.part),
        type: memoryType(num(m.type)),
        formFactor: FORM_FACTORS[num(m.form)] ?? null,
      })),
    },
    gpus: arr(r.gpus).map((g) => ({
      name: str(g.name),
      vendor: str(g.vendor),
      vramBytes: num(g.vram) || null,
      driverVersion: str(g.driver),
      driverDate: str(g.driverDate) || null,
      width: num(g.w),
      height: num(g.h),
      refreshHz: num(g.hz),
    })),
    storage: arr(r.disks).map((d) => ({
      name: str(d.name),
      media: str(d.media) || "Unspecified",
      bus: str(d.bus),
      sizeBytes: num(d.size),
      health: str(d.health),
      firmware: str(d.fw),
    })),
    volumes: arr(r.volumes)
      .filter((v) => num(v.size) > 0)
      .map((v) => ({ letter: str(v.letter), label: str(v.label), fs: str(v.fs), sizeBytes: num(v.size), freeBytes: num(v.free), type: str(v.type) })),
    displays,
    network: arr(r.nics).map((n) => ({ name: str(n.name), description: str(n.desc), mac: str(n.mac), linkSpeed: str(n.speed), status: str(n.status) })),
    board: { manufacturer: str(r.board?.mfr), product: str(r.board?.product) },
    bios: { vendor: str(r.bios?.vendor), version: str(r.bios?.version), date: str(r.bios?.date) || null },
    os: {
      name: str(r.os?.caption),
      version: str(r.os?.version),
      build: `${str(r.os?.build)}${num(r.os?.ubr) ? `.${num(r.os?.ubr)}` : ""}`,
      displayVersion: str(r.os?.display) || null,
      architecture: str(r.os?.arch),
      installedAt: str(r.os?.installed) || null,
      bootAt: str(r.os?.boot) || null,
    },
  };
  specsCache = { at: Date.now(), value };
  return value;
}

// ------------------------------------------------------------ peripherals
export type PeripheralKind = "keyboard" | "pointing" | "touch" | "display" | "audio-out" | "audio-in" | "camera" | "bluetooth" | "storage" | "printer" | "biometric" | "controller" | "other";
export type Connection = "usb" | "bluetooth" | "built-in" | "display" | "network" | "virtual" | "unknown";

export interface Peripheral {
  id: string;
  name: string;
  kind: PeripheralKind;
  connection: Connection;
  /** Bluetooth devices: whether Windows reports it connected right now (null = not reported). */
  connected: boolean | null;
  status: string;
  problem: boolean;
  manufacturer: string | null;
  vendorId: string | null;
  productId: string | null;
  driver: { version: string | null; provider: string | null; date: string | null };
  isDefault?: boolean;
}

export interface PeripheralRaw {
  cls: string;
  name: string;
  id: string;
  status: string;
  mfr?: string | null;
  err?: number;
  dv?: string | null;
  dp?: string | null;
  dd?: string | null;
  conn?: boolean | null;
  def?: boolean;
}

/** Bluetooth services, enumerators and profile endpoints that are parts of a device, not devices. */
const NOISE = /vendor-defined|input configuration|^usb input device$|streaming service proxy|enumerator|rfcomm|avrcp|generic (attribute|access) profile|service$|hands-free|a2dp|indicator driver|consumer control|system controller|software device/i;
const VIRTUAL_PRINTER = /print to pdf|xps document writer|onenote|^fax$|send to/i;

export function connectionOf(id: string): Connection {
  const u = id.toUpperCase();
  if (/^(BTHENUM|BTHLE|BTHLEDEVICE|BTHHFENUM)\\/.test(u) || /\{0000(1124|1812)-0000-1000-8000-00805F9B34FB\}/.test(u)) return "bluetooth";
  if (/^(USB|USBSTOR)\\/.test(u) || /^HID\\VID_/.test(u)) return "usb";
  if (/^DISPLAY\\/.test(u)) return "display";
  if (/^PRINTER\\/.test(u)) return "unknown";
  if (/^(ACPI|PCI|SCSI|NVME|IDE|INTELAUDIO|HDAUDIO|HID)\\/.test(u)) return "built-in";
  if (/^(ROOT|SW|SWD)\\/.test(u)) return "virtual";
  return "unknown";
}

function ids(id: string): { vendorId: string | null; productId: string | null } {
  const v = /VID[_&](?:0002)?([0-9A-F]{4})/i.exec(id);
  const p = /PID[_&]([0-9A-F]{4})/i.exec(id);
  return { vendorId: v ? v[1].toUpperCase() : null, productId: p ? p[1].toUpperCase() : null };
}

function kindOf(r: PeripheralRaw): PeripheralKind | null {
  const n = r.name;
  switch (r.cls) {
    case "Keyboard":
      return "keyboard";
    case "Mouse":
      return "pointing";
    case "Monitor":
      return "display";
    case "Camera":
    case "Image":
      return "camera";
    case "Printer":
    case "PrinterQueue":
      return "printer";
    case "Biometric":
      return "biometric";
    case "DiskDrive":
      return "storage";
    case "AudioEndpoint":
      return /microphone|mic|line in|headset/i.test(n) && !/headphones|speaker/i.test(n) ? "audio-in" : "audio-out";
    case "HIDClass":
      if (/touch ?pad|touch screen|pen\b|digitizer/i.test(n)) return "touch";
      if (/game|controller|joystick|gamepad|xbox/i.test(n)) return "controller";
      return null;
    case "Bluetooth":
      // Only paired devices (BTHENUM\DEV_..., BTHLE\DEV_...) and the radio itself.
      if (/^(BTHENUM|BTHLE)\\DEV_/i.test(r.id)) return "bluetooth";
      if (/^USB\\|^PCI\\/i.test(r.id)) return "bluetooth";
      return null;
    default:
      return null;
  }
}

export function classifyPeripherals(rows: PeripheralRaw[]): Peripheral[] {
  const out: Peripheral[] = [];
  const seen = new Set<string>();
  for (const r of rows) {
    if (!r || typeof r.name !== "string" || typeof r.id !== "string") continue;
    const kind = kindOf(r);
    if (!kind) continue;
    if (r.cls !== "Bluetooth" && r.cls !== "PrinterQueue" && NOISE.test(r.name)) continue;
    if (r.cls === "PrinterQueue" && VIRTUAL_PRINTER.test(r.name)) continue;
    if (r.cls === "Printer") continue; // the print queue row (Win32_Printer) carries the useful details
    let connection = connectionOf(r.id);
    if (r.cls === "PrinterQueue") connection = r.conn ? "network" : /^USB/i.test(r.dp ?? "") ? "usb" : "unknown";
    if (kind === "bluetooth" && /^(USB|PCI)\\/i.test(r.id)) connection = "built-in"; // the radio
    if (connection === "virtual" && kind !== "audio-out" && kind !== "audio-in") continue;
    // A Bluetooth device appears once under BTHENUM and once under BTHLE; keep one.
    const dedupe = kind === "bluetooth" ? `bt|${r.name.toLowerCase()}` : `${r.cls}|${r.id}`;
    if (seen.has(dedupe)) {
      const prev = out.find((p) => p.kind === "bluetooth" && p.name.toLowerCase() === r.name.toLowerCase());
      if (prev && r.conn === true) prev.connected = true;
      continue;
    }
    seen.add(dedupe);
    const status = r.status || "Unknown";
    out.push({
      id: r.id,
      name: r.name.trim(),
      kind,
      connection,
      connected: kind === "bluetooth" && connection === "bluetooth" ? (r.conn ?? null) : null,
      status,
      problem: (r.err ?? 0) !== 0 || /error|degraded/i.test(status),
      manufacturer: r.mfr && !/^\(standard|^microsoft$/i.test(r.mfr) ? r.mfr : null,
      ...ids(r.id),
      driver: { version: r.dv ?? null, provider: r.cls === "PrinterQueue" ? null : (r.dp ?? null), date: r.dd ?? null },
      ...(r.cls === "PrinterQueue" ? { isDefault: r.def === true } : {}),
    });
  }
  const order: PeripheralKind[] = ["keyboard", "pointing", "touch", "display", "audio-out", "audio-in", "camera", "bluetooth", "controller", "storage", "printer", "biometric", "other"];
  return out.sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind) || a.name.localeCompare(b.name));
}

let periphCache: { at: number; value: { readAt: string; devices: Peripheral[] } } | null = null;

export async function peripherals(force = false) {
  if (!force && periphCache && Date.now() - periphCache.at < 30_000) return periphCache.value;
  const rows = await ps<PeripheralRaw>("peripherals", {}, 60_000);
  const value = { readAt: new Date().toISOString(), devices: classifyPeripherals(rows) };
  periphCache = { at: Date.now(), value };
  return value;
}

export const invalidatePeripherals = () => void (periphCache = null);

// ------------------------------------------------------------ account
export interface UserProfile {
  userName: string;
  domain: string;
  fullName: string | null;
  accountType: "Microsoft account" | "Local account" | "Domain account" | "Unknown";
  administrator: boolean;
  pictureDataUrl: string | null;
  lastLogon: string | null;
  computerName: string;
  bootAt: string;
}

export async function profile(): Promise<UserProfile> {
  const [r] = await ps<Raw>("user_profile", {}, 30_000);
  const source = String(r?.source ?? "");
  let pictureDataUrl: string | null = null;
  const pic = typeof r?.pic === "string" ? r.pic : "";
  // Only Windows' own account-picture folder is read, and only a JPEG/PNG under 2 MB.
  if (/^[a-z]:\\users\\public\\accountpictures\\[^\\]+\\[^\\]+\.(jpg|jpeg|png)$/i.test(pic)) {
    try {
      const buf = await readFile(pic);
      if (buf.length < 2 << 20) pictureDataUrl = `data:image/${/\.png$/i.test(pic) ? "png" : "jpeg"};base64,${buf.toString("base64")}`;
    } catch {
      /* picture not readable: initials are shown instead */
    }
  }
  return {
    userName: String(r?.user ?? os.userInfo().username),
    domain: String(r?.domain ?? ""),
    fullName: typeof r?.full === "string" && r.full.trim() ? r.full.trim() : null,
    accountType: source === "MicrosoftAccount" ? "Microsoft account" : source === "Local" ? "Local account" : source === "Domain" || source === "ActiveDirectory" ? "Domain account" : "Unknown",
    administrator: r?.admin === true,
    pictureDataUrl,
    lastLogon: typeof r?.lastLogon === "string" ? r.lastLogon : null,
    computerName: os.hostname(),
    bootAt: new Date(Date.now() - os.uptime() * 1000).toISOString(),
  };
}
