/**
 * Warm PowerShell workers for CIM/WMI queries.
 *
 * Security model: the worker only executes script text that ships with ORBIT (the
 * SCRIPTS table in ./scripts.ts). Request parameters travel as JSON data inside a
 * base64 envelope and are bound to `$p`; they are never concatenated into code.
 */
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { createInterface } from "node:readline";
import { AppError } from "../lib/errors";
import { SYS } from "./exec";
import { SCRIPTS, type ScriptName } from "./scripts";

const LOOP = `
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding $false
$scripts = @{}
while ($true) {
  $line = [Console]::In.ReadLine()
  if ($line -eq $null) { break }
  $id = 0
  try {
    $req = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($line)) | ConvertFrom-Json
    $id = $req.id
    if ($req.define) { $scripts[$req.name] = [ScriptBlock]::Create($req.define); $out = $true }
    else { $out = & $scripts[$req.name] $req.params }
    $json = ConvertTo-Json -InputObject @{ id = $id; ok = $true; data = @($out) } -Depth 8 -Compress
  } catch {
    $json = ConvertTo-Json -InputObject @{ id = $id; ok = $false; error = $_.Exception.Message } -Compress
  }
  [Console]::Out.WriteLine($json)
  [Console]::Out.Flush()
}
`;

interface Pending {
  resolve: (v: unknown) => void;
  reject: (e: Error) => void;
  timer: NodeJS.Timeout;
}

class Worker {
  private proc: ChildProcessWithoutNullStreams | null = null;
  private pending = new Map<number, Pending>();
  private defined = new Set<string>();
  private nextId = 1;
  busy = 0;

  private ensure() {
    if (this.proc && this.proc.exitCode === null) return this.proc;
    const encoded = Buffer.from(LOOP, "utf16le").toString("base64");
    const p = spawn(SYS.powershell, ["-NoLogo", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-EncodedCommand", encoded], {
      windowsHide: true,
      stdio: ["pipe", "pipe", "pipe"],
    });
    this.defined.clear();
    createInterface({ input: p.stdout }).on("line", (line) => this.onLine(line));
    p.stderr.on("data", () => {
      /* diagnostics only; errors are returned per request */
    });
    p.on("exit", () => {
      for (const [, w] of this.pending) {
        clearTimeout(w.timer);
        w.reject(new AppError("unavailable", "PowerShell worker exited"));
      }
      this.pending.clear();
      this.proc = null;
    });
    this.proc = p;
    return p;
  }

  private onLine(line: string) {
    let msg: { id: number; ok: boolean; data?: unknown; error?: string };
    try {
      msg = JSON.parse(line.replace(/^﻿/, ""));
    } catch {
      return;
    }
    const w = this.pending.get(msg.id);
    if (!w) return;
    this.pending.delete(msg.id);
    clearTimeout(w.timer);
    if (msg.ok) w.resolve(msg.data);
    else w.reject(classify(msg.error ?? "PowerShell error"));
  }

  private send(payload: Record<string, unknown>, timeoutMs: number): Promise<unknown> {
    const p = this.ensure();
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new AppError("unavailable", "Windows did not answer in time"));
        this.proc?.kill(); // a stuck query poisons the worker; restart on next request
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      p.stdin.write(Buffer.from(JSON.stringify({ id, ...payload }), "utf8").toString("base64") + "\n");
    });
  }

  async call(name: ScriptName, params: unknown, timeoutMs: number): Promise<unknown> {
    this.busy++;
    try {
      this.ensure();
      if (!this.defined.has(name)) {
        await this.send({ name, define: SCRIPTS[name] }, 15_000);
        this.defined.add(name);
      }
      return await this.send({ name, params: params ?? {} }, timeoutMs);
    } finally {
      this.busy--;
    }
  }

  dispose() {
    this.proc?.kill();
  }
}

function classify(message: string): AppError {
  const m = message.toLowerCase();
  if (m.includes("access denied") || m.includes("access is denied") || m.includes("0x80041003")) return new AppError("permission_denied", message);
  if (m.includes("not supported") || m.includes("invalid class") || m.includes("invalid namespace")) return new AppError("unsupported", message);
  return new AppError("unavailable", message);
}

// Three lazily started workers: quick polling queries rarely wait behind a slow inventory,
// event-log read or ping, even during the burst of work at startup.
const pool = [new Worker(), new Worker(), new Worker()];

/** Run a built-in script. Always resolves to an array (PowerShell may unwrap single items). */
export async function ps<T = Record<string, unknown>>(name: ScriptName, params?: Record<string, unknown>, timeoutMs = 30_000): Promise<T[]> {
  if (process.platform !== "win32") throw new AppError("unsupported", "This adapter is Windows-only in this release");
  const w = pool.reduce((a, b) => (b.busy < a.busy ? b : a));
  const data = await w.call(name, params, timeoutMs);
  const arr = Array.isArray(data) ? data : data == null ? [] : [data];
  return arr.flat().filter((x) => x != null) as T[];
}

/** One-off jobs still running; killed on quit so long Windows Update searches never outlive ORBIT. */
const onceChildren = new Set<ReturnType<typeof spawn>>();

export function disposePowerShell() {
  pool.forEach((w) => w.dispose());
  onceChildren.forEach((c) => c.kill());
  onceChildren.clear();
}

/**
 * Run a fixed, long script in its own PowerShell process (for slow work such as the Windows
 * Update search, which would otherwise hold a pooled worker for a minute). Returns stdout.
 */
export function psOnce(script: string, timeoutMs: number): Promise<string> {
  if (process.platform !== "win32") return Promise.reject(new AppError("unsupported", "This adapter is Windows-only in this release"));
  return new Promise((resolve, reject) => {
    const encoded = Buffer.from(script, "utf16le").toString("base64");
    const p = spawn(SYS.powershell, ["-NoLogo", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-EncodedCommand", encoded], {
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
    });
    onceChildren.add(p);
    const out: Buffer[] = [];
    const err: Buffer[] = [];
    const timer = setTimeout(() => {
      p.kill();
      reject(new AppError("unavailable", "Windows did not answer in time"));
    }, timeoutMs);
    p.stdout.on("data", (b: Buffer) => out.push(b));
    p.stderr.on("data", (b: Buffer) => err.push(b));
    p.on("error", (e) => {
      clearTimeout(timer);
      reject(new AppError("unavailable", e.message));
    });
    p.on("exit", (code) => {
      clearTimeout(timer);
      onceChildren.delete(p);
      const text = Buffer.concat(out).toString("utf8");
      if (code === 0) resolve(text);
      else reject(classify(Buffer.concat(err).toString("utf8").split(/\r?\n/).find((l) => l.trim()) ?? `PowerShell exited with ${code}`));
    });
  });
}
