// Scheduled tasks outside \Microsoft\: the other place, besides Run keys and the Startup folder,
// where programs set themselves to run on their own. Read with standard user rights; turning one
// off needs administrator approval when it belongs to another account.
import type { Db } from "../db/database";
import * as repo from "../db/repo";
import { AppError, invalid } from "../lib/errors";
import { runElevated } from "../platform/elevate";
import { ps } from "../platform/powershell";

const SCHTASKS = `${process.env.SystemRoot ?? "C:\\Windows"}\\System32\\schtasks.exe`;

interface RawTask {
  path: string;
  name: string;
  state: string;
  author: string;
  user: string;
  level: string;
  hidden: boolean;
  acts: { x: string; a: string }[] | null;
  trig: string[] | null;
  last: string | null;
  result: number | null;
  next: string | null;
}

export interface ScheduledTask {
  id: string;
  path: string;
  name: string;
  enabled: boolean;
  running: boolean;
  author: string | null;
  runAs: string | null;
  elevated: boolean;
  hidden: boolean;
  command: string;
  triggers: string[];
  atLogon: boolean;
  lastRun: string | null;
  lastResult: number | null;
  nextRun: string | null;
  /** Plain reasons this task is worth a look; empty when nothing stands out. */
  concerns: string[];
}

const SCRIPT_HOSTS = /(^|\\)(powershell|pwsh|wscript|cscript|mshta|rundll32|regsvr32|cmd|bitsadmin|certutil)(\.exe)?"?$/i;
const ODD_DIRS = /\\(temp|tmp|downloads)\\|\\users\\public\\|\\appdata\\local\\temp\\|\\programdata\\[^\\]+\.exe/i;

/** Heuristics for tasks worth a second look. Pure and unit-tested; a flag is a hint, not a verdict. */
export function taskConcerns(t: { command: string; exe: string; args: string; hidden: boolean; author: string | null; elevated: boolean }): string[] {
  const c: string[] = [];
  const exe = t.exe.replace(/^"|"$/g, "");
  if (SCRIPT_HOSTS.test(exe)) c.push("Runs a script host");
  if (/(^|\s)-(e|en|enc|encodedcommand)\s/i.test(` ${t.args} `) || /frombase64string/i.test(t.args)) c.push("Encoded command");
  if (/(^|\s)-w(indowstyle)?\s+h(idden)?\b/i.test(t.args)) c.push("Runs in a hidden window");
  if (/https?:\/\//i.test(t.args) && SCRIPT_HOSTS.test(exe)) c.push("Downloads from the internet");
  if (ODD_DIRS.test(exe + " ") || ODD_DIRS.test(` ${t.args} `)) c.push("Runs from a temporary or public folder");
  if (t.hidden) c.push("Hidden task");
  if (t.elevated && !t.author) c.push("Runs with highest privileges, no author");
  return c;
}

const itemId = (t: { path: string; name: string }) => `${t.path}${t.name}`;

export async function list(): Promise<ScheduledTask[]> {
  const raw = await ps<RawTask>("scheduled_tasks", {}, 60_000);
  return raw
    .map((t): ScheduledTask => {
      const acts = t.acts ?? [];
      const first = acts[0] ?? { x: "", a: "" };
      const command = acts.map((a) => `${a.x}${a.a ? ` ${a.a}` : ""}`).join(" ; ") || "(no program: COM handler)";
      const triggers = t.trig ?? [];
      const elevated = /highest/i.test(t.level);
      const author = t.author?.trim() || null;
      return {
        id: itemId(t),
        path: t.path,
        name: t.name,
        enabled: !/disabled/i.test(t.state),
        running: /running/i.test(t.state),
        author,
        runAs: t.user || null,
        elevated,
        hidden: t.hidden,
        command,
        triggers,
        atLogon: triggers.some((x) => /logon|boot/i.test(x)),
        lastRun: t.last,
        lastResult: t.result,
        nextRun: t.next,
        concerns: taskConcerns({ command, exe: first.x, args: acts.map((a) => a.a).join(" "), hidden: t.hidden, author, elevated }),
      };
    })
    .sort((a, b) => b.concerns.length - a.concerns.length || Number(b.atLogon) - Number(a.atLogon) || a.name.localeCompare(b.name));
}

export async function setEnabled(db: Db, id: string, enable: boolean): Promise<ScheduledTask[]> {
  // Re-read so only a task that exists right now can be changed, by its exact path and name.
  const raw = await ps<RawTask>("scheduled_tasks", {}, 60_000);
  const t = raw.find((x) => itemId(x) === id);
  if (!t) throw invalid("That task is no longer listed.");
  if (t.path.toLowerCase().startsWith("\\microsoft\\")) throw invalid("Windows' own tasks aren't changed from ORBIT.");
  try {
    await ps("scheduled_task_set", { path: t.path, name: t.name, enable }, 20_000);
  } catch (e) {
    if ((e as AppError).kind !== "permission_denied") throw e;
    // Task names come from Windows; still refuse anything that could break out of the quoted argument.
    const full = `${t.path}${t.name}`;
    if (/["\r\n]/.test(full) || full.length > 260) throw invalid("This task's name can't be passed safely to schtasks.");
    const code = await runElevated(SCHTASKS, `/Change /TN "${full}" ${enable ? "/ENABLE" : "/DISABLE"}`, { wait: true, hidden: true });
    if (code !== 0) throw new AppError("unavailable", `schtasks reported exit code ${code}. The task wasn't changed.`);
  }
  repo.recordActivity(db, {
    module: "startup",
    kind: enable ? "task_enabled" : "task_disabled",
    severity: "notice",
    title: `${enable ? "Turned on" : "Turned off"} scheduled task ${t.name} at user request`,
    detail: `${t.path}${t.name}`,
  });
  return list();
}
