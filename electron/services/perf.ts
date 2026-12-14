// Task-Manager-style performance sampler: one sample per second, last 60 seconds kept in
// memory (never written to disk). CPU and memory come from Node's os module; network and
// disk from a single long-running PowerShell loop over Windows performance counters.
import { spawn, type ChildProcess } from "node:child_process";
import os from "node:os";
import { createInterface } from "node:readline";
import { SYS } from "../platform/exec";
import { PERF_WATCH_SCRIPT } from "../platform/scripts";
import { emit } from "./events";

export interface PerfSample {
  t: number;
  cpu: number | null;
  memUsed: number;
  memTotal: number;
  rxBps: number | null;
  txBps: number | null;
  diskActive: number | null;
  diskReadBps: number | null;
  diskWriteBps: number | null;
  /** Per physical disk (Task Manager's "Disk 0 (C:)"). */
  disks?: DiskSample[];
  /** Per network adapter that is up. */
  adapters?: AdapterSample[];
}

export interface DiskSample {
  /** Perf counter instance, e.g. "0 C: D:". */
  id: string;
  model: string | null;
  active: number | null;
  readBps: number | null;
  writeBps: number | null;
}

export interface AdapterSample {
  id: string;
  name: string;
  description: string;
  kind: string;
  /** Link speed in bits per second, as Windows reports it. */
  linkBps: number | null;
  rxBps: number | null;
  txBps: number | null;
}

interface RawDisk { n: string; m: string | null; idle: number | null; dr: number | null; dw: number | null }
interface RawAdapter { id: string; n: string; d: string; k: string; sp: number; rx: number; tx: number }

const WINDOW = 60;
const buffer: PerfSample[] = [];
let prevCpu: { idle: number; total: number } | null = null;
interface IoReading { rx: number; tx: number; at: number; idle: number | null; dr: number | null; dw: number | null; disks: RawDisk[]; ads: RawAdapter[] }
let io: IoReading | null = null;
let prevIo: IoReading | null = null;
let ioFresh = false;

function cpuNow(): number | null {
  const t = os.cpus().reduce(
    (a, c) => ({ idle: a.idle + c.times.idle, total: a.total + c.times.user + c.times.nice + c.times.sys + c.times.idle + c.times.irq }),
    { idle: 0, total: 0 },
  );
  const p = prevCpu;
  prevCpu = t;
  if (!p || t.total <= p.total) return null;
  return Math.max(0, Math.min(100, (1 - (t.idle - p.idle) / (t.total - p.total)) * 100));
}

function rates() {
  // No fresh counter line this second: leave per-device lists out (the UI shows a gap).
  if (!ioFresh || !io) return { rxBps: null, txBps: null, diskActive: null, diskReadBps: null, diskWriteBps: null };
  ioFresh = false;
  const p = prevIo;
  const dt = p ? (io.at - p.at) / 1000 : 0;
  const ok = p && dt > 0.3 && io.rx >= p.rx && io.tx >= p.tx;
  return {
    rxBps: ok ? (io.rx - p!.rx) / dt : null,
    txBps: ok ? (io.tx - p!.tx) / dt : null,
    diskActive: io.idle == null ? null : Math.max(0, Math.min(100, 100 - io.idle)),
    diskReadBps: io.dr,
    diskWriteBps: io.dw,
    disks: io.disks.map((d) => ({ id: d.n, model: d.m || null, active: d.idle == null ? null : clamp(100 - d.idle), readBps: num(d.dr), writeBps: num(d.dw) })),
    adapters: adapterRates(io, p, dt),
  };
}

const clamp = (v: number) => Math.max(0, Math.min(100, v));

/** Per-adapter rates from two cumulative readings; an adapter seen for the first time (or reset) has no rate yet. */
export function adapterRates(cur: Pick<IoReading, "ads">, prev: Pick<IoReading, "ads"> | null, dt: number): AdapterSample[] {
  return cur.ads.map((a) => {
    const p = prev?.ads.find((x) => x.id === a.id);
    const ok = !!p && dt > 0.3 && a.rx >= p.rx && a.tx >= p.tx;
    return {
      id: a.id,
      name: a.n,
      description: a.d,
      kind: a.k,
      linkBps: a.sp > 0 ? a.sp : null,
      rxBps: ok ? (a.rx - p!.rx) / dt : null,
      txBps: ok ? (a.tx - p!.tx) / dt : null,
    };
  });
}

export const history = (): PerfSample[] => buffer.slice();
export const latest = (): PerfSample | null => buffer[buffer.length - 1] ?? null;

export function start(): () => void {
  let stopped = false;
  let child: ChildProcess | null = null;
  const startChild = () => {
    if (stopped) return;
    const encoded = Buffer.from(PERF_WATCH_SCRIPT, "utf16le").toString("base64");
    child = spawn(SYS.powershell, ["-NoLogo", "-NoProfile", "-NonInteractive", "-EncodedCommand", encoded], { windowsHide: true, stdio: ["ignore", "pipe", "ignore"] });
    createInterface({ input: child.stdout! }).on("line", (l) => {
      try {
        const o = JSON.parse(l) as { rx: number; tx: number; idle: number | null; dr: number | null; dw: number | null; disks?: RawDisk[] | RawDisk; ads?: RawAdapter[] | RawAdapter };
        if (typeof o.rx !== "number" || typeof o.tx !== "number") return;
        prevIo = io;
        const list = <T,>(v: T[] | T | undefined): T[] => (Array.isArray(v) ? v : v ? [v] : []);
        io = { rx: o.rx, tx: o.tx, at: Date.now(), idle: num(o.idle), dr: num(o.dr), dw: num(o.dw), disks: list(o.disks), ads: list(o.ads) };
        ioFresh = true;
      } catch {
        /* ignore malformed line */
      }
    });
    child.on("exit", () => {
      prevIo = io = null;
      if (!stopped) setTimeout(startChild, 5000);
    });
  };
  startChild();
  cpuNow();
  const timer = setInterval(() => {
    const s: PerfSample = { t: Date.now(), cpu: cpuNow(), memTotal: os.totalmem(), memUsed: os.totalmem() - os.freemem(), ...rates() };
    buffer.push(s);
    if (buffer.length > WINDOW) buffer.shift();
    emit("perf://sample", s);
  }, 1000);
  return () => {
    stopped = true;
    clearInterval(timer);
    child?.kill();
  };
}

const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
