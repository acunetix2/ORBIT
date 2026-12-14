// Quick fixes (network, audio, camera). Each is a fixed, documented Windows command that the user starts and confirms;
// Windows asks for administrator approval (UAC) unless ORBIT already runs elevated. Nothing runs automatically.
import { execFile } from "node:child_process";
import { join } from "node:path";
import { AppError, invalid } from "../lib/errors";
import { runElevated } from "../platform/elevate";
import { isElevated } from "./system";
import * as wifi from "./wifi";

export type FixId = "flush_dns" | "renew_ip" | "reset_network" | "restart_wifi" | "restart_audio" | "restart_camera";

const SYS = join(process.env.SystemRoot ?? "C:\\Windows", "System32");
const CMD = join(SYS, "cmd.exe");
const IPCONFIG = join(SYS, "ipconfig.exe");
const POWERSHELL = join(SYS, "WindowsPowerShell", "v1.0", "powershell.exe");

export interface FixResult {
  fix: FixId;
  exitCode: number;
  ok: boolean;
  restartRequired: boolean;
  message: string;
}

async function command(fix: FixId): Promise<{ exe: string; args: string[]; restartRequired: boolean; done: string }> {
  switch (fix) {
    case "flush_dns":
      return { exe: IPCONFIG, args: ["/flushdns"], restartRequired: false, done: "DNS cache cleared. Sites will be looked up fresh." };
    case "renew_ip":
      // Release then renew every DHCP adapter; the connection drops for a few seconds.
      return { exe: CMD, args: ["/d", "/c", "ipconfig /release >nul & ipconfig /renew >nul"], restartRequired: false, done: "Asked the router for a new IP address." };
    case "reset_network":
      return { exe: CMD, args: ["/d", "/c", "netsh winsock reset >nul & netsh int ip reset >nul"], restartRequired: true, done: "Network stack reset. Restart Windows to finish." };
    case "restart_audio":
      // Restarting the endpoint builder restarts Windows Audio with it; sound stops for a moment.
      return {
        exe: POWERSHELL,
        args: ["-NoProfile", "-NonInteractive", "-Command", "Restart-Service -Name AudioEndpointBuilder -Force; Start-Service -Name Audiosrv"],
        restartRequired: false,
        done: "Windows Audio restarted. Open apps may need a moment to find their devices again.",
      };
    case "restart_camera":
      // Restart (disable and re-enable) every working camera device; the instance ids come from Windows.
      return {
        exe: POWERSHELL,
        args: [
          "-NoProfile",
          "-NonInteractive",
          "-Command",
          "$d = @(Get-PnpDevice -Class Camera,Image -PresentOnly -ErrorAction SilentlyContinue); if (-not $d.Count) { exit 2 }; foreach ($x in $d) { & pnputil.exe /restart-device $x.InstanceId | Out-Null }",
        ],
        restartRequired: false,
        done: "Camera restarted. Close and reopen apps that were using it.",
      };
    case "restart_wifi": {
      const st = await wifi.status(0);
      const name = (st.interfaces.find((i) => i.connected) ?? st.interfaces[0])?.name;
      // Adapter names come from Windows, but are still checked before being placed in a command.
      if (!name || !/^[\w .()\-]{1,64}$/.test(name)) throw invalid("No Wi-Fi adapter with a usable name was found.");
      return {
        exe: POWERSHELL,
        args: ["-NoProfile", "-NonInteractive", "-Command", `Restart-NetAdapter -Name '${name}' -Confirm:$false`],
        restartRequired: false,
        done: `Restarted the ${name} adapter. It reconnects in a few seconds.`,
      };
    }
  }
}

const quote = (a: string) => (/[\s"&]/.test(a) ? `"${a.replace(/"/g, '\\"')}"` : a);

export async function run(fix: FixId): Promise<FixResult> {
  const c = await command(fix);
  let exitCode: number;
  if (await isElevated()) {
    exitCode = await new Promise<number>((resolve, reject) =>
      execFile(c.exe, c.args, { windowsHide: true, timeout: 120_000 }, (err) => {
        if (err && typeof (err as { code?: unknown }).code !== "number") reject(new AppError("internal", err.message));
        else resolve(err ? Number((err as { code?: number }).code) : 0);
      }),
    );
  } else {
    exitCode = await runElevated(c.exe, c.args.map(quote).join(" "), { wait: true, hidden: true });
  }
  return {
    fix,
    exitCode,
    ok: exitCode === 0,
    restartRequired: c.restartRequired && exitCode === 0,
    message: exitCode === 0 ? c.done : fix === "restart_camera" && exitCode === 2 ? "No camera found to restart." : `Windows reported exit code ${exitCode}. Some devices may not have been changed.`,
  };
}
