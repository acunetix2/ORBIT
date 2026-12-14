// Run a fixed program with administrator rights through Windows' own UAC prompt (ShellExecute "runas").
// The user approves every elevation; cancelling the prompt rejects with kind "cancelled".
// Callers pass only fixed executables and arguments built from validated values: never raw UI text.
import { execFile } from "node:child_process";
import { join } from "node:path";
import { AppError } from "../lib/errors";

const POWERSHELL = join(process.env.SystemRoot ?? "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe");

export interface ElevateOptions {
  /** Wait for the program and return its exit code (otherwise resolve once it has started). */
  wait?: boolean;
  cwd?: string;
  hidden?: boolean;
}

/**
 * Starts `exe` elevated. Values reach PowerShell through environment variables, so nothing in
 * them is parsed as PowerShell code.
 */
export function runElevated(exe: string, args: string, opts: ElevateOptions = {}): Promise<number> {
  const script = [
    "$ErrorActionPreference = 'Stop'",
    "$a = @{ FilePath = $env:ORBIT_EL_EXE; Verb = 'RunAs'; PassThru = $true }",
    "if ($env:ORBIT_EL_ARGS) { $a.ArgumentList = $env:ORBIT_EL_ARGS }",
    "if ($env:ORBIT_EL_CWD) { $a.WorkingDirectory = $env:ORBIT_EL_CWD }",
    "if ($env:ORBIT_EL_HIDDEN -eq '1') { $a.WindowStyle = 'Hidden' }",
    "try { $p = Start-Process @a } catch { if ($_.Exception.Message -match 'cancel') { exit 1223 } else { Write-Error $_; exit 1 } }",
    "if ($env:ORBIT_EL_WAIT -eq '1') { $p.WaitForExit(); exit $p.ExitCode } else { exit 0 }",
  ].join("\n");
  return new Promise((resolve, reject) => {
    execFile(
      POWERSHELL,
      ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", script],
      {
        windowsHide: true,
        timeout: opts.wait ? 10 * 60_000 : 5 * 60_000,
        env: {
          ...process.env,
          ORBIT_EL_EXE: exe,
          ORBIT_EL_ARGS: args,
          ORBIT_EL_CWD: opts.cwd ?? "",
          ORBIT_EL_HIDDEN: opts.hidden ? "1" : "0",
          ORBIT_EL_WAIT: opts.wait ? "1" : "0",
        },
      },
      (err, _out, errOut) => {
        const code = err ? ((err as { code?: number }).code ?? 1) : 0;
        if (code === 1223) return reject(new AppError("cancelled", "The administrator prompt was cancelled. Nothing was changed."));
        if (err && typeof code !== "number") return reject(new AppError("internal", err.message));
        if (code === 1 && String(errOut).trim()) return reject(new AppError("unavailable", String(errOut).trim().split("\n")[0]));
        resolve(code);
      },
    );
  });
}
