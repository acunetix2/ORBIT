// Safe process invocation: argument arrays only (never a shell), hidden windows, timeouts.
import { execFile, spawn, type ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import { delimiter, extname, isAbsolute, join } from "node:path";
import { AppError } from "../lib/errors";

export interface ExecResult {
  code: number | null;
  stdout: string;
  stderr: string;
}

export function run(file: string, args: string[], opts: { timeoutMs?: number; encoding?: BufferEncoding; maxBuffer?: number } = {}): Promise<ExecResult> {
  return new Promise((resolve, reject) => {
    execFile(
      file,
      args,
      { windowsHide: true, shell: false, timeout: opts.timeoutMs ?? 30_000, maxBuffer: opts.maxBuffer ?? 64 << 20, encoding: opts.encoding ?? "utf8" },
      (err, stdout, stderr) => {
        const e = err as (NodeJS.ErrnoException & { code?: number | string; killed?: boolean }) | null;
        if (e && typeof e.code === "string") {
          reject(new AppError(e.code === "ENOENT" ? "unsupported" : "unavailable", `${file}: ${e.message}`));
          return;
        }
        if (e?.killed) {
          reject(new AppError("unavailable", `${file} timed out`));
          return;
        }
        resolve({ code: e ? (typeof e.code === "number" ? e.code : 1) : 0, stdout: String(stdout), stderr: String(stderr) });
      },
    );
  });
}

const sysRoot = process.env.SystemRoot ?? "C:\\Windows";
/** Absolute paths for system tools so a planted binary on PATH or in cwd is never used. */
export const SYS = {
  powershell: join(sysRoot, "System32", "WindowsPowerShell", "v1.0", "powershell.exe"),
  tracert: join(sysRoot, "System32", "TRACERT.EXE"),
  wevtutil: join(sysRoot, "System32", "wevtutil.exe"),
  powercfg: join(sysRoot, "System32", "powercfg.exe"),
  pnputil: join(sysRoot, "System32", "pnputil.exe"),
  taskkill: join(sysRoot, "System32", "taskkill.exe"),
  whoami: join(sysRoot, "System32", "whoami.exe"),
  cmd: join(sysRoot, "System32", "cmd.exe"),
};

/** Resolve a program the way Windows does (PATH x PATHEXT), without invoking a shell. */
export function which(program: string, cwd?: string): string | null {
  const exts = process.platform === "win32" ? (process.env.PATHEXT ?? ".COM;.EXE;.BAT;.CMD").split(";").map((e) => e.toLowerCase()) : [""];
  const candidates = (base: string) => (extname(base) ? [base, ...exts.map((e) => base + e)] : exts.map((e) => base + e));
  if (isAbsolute(program) || program.includes("\\") || program.includes("/")) {
    const base = isAbsolute(program) ? program : join(cwd ?? process.cwd(), program);
    return candidates(base).find((c) => existsSync(c)) ?? null;
  }
  for (const dir of (process.env.PATH ?? "").split(delimiter).filter(Boolean)) {
    const hit = candidates(join(dir, program)).find((c) => existsSync(c));
    if (hit) return hit;
  }
  return null;
}

export function killTree(child: ChildProcess | number) {
  const pid = typeof child === "number" ? child : child.pid;
  if (!pid) return Promise.resolve({ code: 1, stdout: "", stderr: "no pid" } as ExecResult);
  return run(SYS.taskkill, ["/PID", String(pid), "/T", "/F"], { timeoutMs: 10_000 });
}

export { spawn };
