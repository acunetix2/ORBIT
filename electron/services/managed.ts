// Processes launched by ORBIT at the user's explicit request (Local Development).
import { spawn, type ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import { statSync } from "node:fs";
import { extname } from "node:path";
import { createInterface } from "node:readline";
import { now, type Db } from "../db/database";
import { recordActivity } from "../db/repo";
import { invalid, notFound, unavailable } from "../lib/errors";
import { splitCommandLine } from "../lib/validate";
import { killTree, SYS, which } from "../platform/exec";
import { emit } from "./events";

const MAX_LINES = 5000;
const MAX_LINE_LEN = 4000;

export interface OutputLine {
  seq: number;
  stream: "stdout" | "stderr" | "system";
  text: string;
  ts: string;
}

export interface RunInfo {
  id: string;
  projectId: string | null;
  label: string;
  program: string;
  args: string[];
  cwd: string;
  pid: number | null;
  startedAt: string;
  endedAt: string | null;
  exitCode: number | null;
  status: "running" | "exited" | "stopped" | "failed_to_start";
}

interface Run {
  info: RunInfo;
  output: OutputLine[];
  child: ChildProcess | null;
}

const runs = new Map<string, Run>();
let seq = 0;

const isDir = (p: string) => {
  try {
    return statSync(p).isDirectory();
  } catch {
    return false;
  }
};

/** Characters cmd.exe would interpret. Batch-file targets with these args are refused. */
const CMD_META = /[&|<>^%!"\r\n()]/;

/** Quote an argument for cmd.exe after metacharacters have been rejected. */
const cmdQuote = (a: string) => (a === "" || /[\s,;=]/.test(a) ? `"${a}"` : a);

function push(run: Run, stream: OutputLine["stream"], text: string) {
  const t = text.length > MAX_LINE_LEN ? `${text.slice(0, MAX_LINE_LEN)} …[truncated]` : text;
  const line: OutputLine = { seq: seq++, stream, text: t, ts: now() };
  run.output.push(line);
  if (run.output.length > MAX_LINES) run.output.splice(0, run.output.length - MAX_LINES);
  emit("managed://output", { runId: run.info.id, line });
}

function persist(db: Db, i: RunInfo) {
  db.run(
    `INSERT INTO managed_process (id, project_id, label, program, args_json, cwd, pid, started_at, ended_at, exit_code, status)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)
     ON CONFLICT(id) DO UPDATE SET pid = excluded.pid, ended_at = excluded.ended_at, exit_code = excluded.exit_code, status = excluded.status`,
    i.id, i.projectId, i.label, i.program, JSON.stringify(i.args), i.cwd, i.pid, i.startedAt, i.endedAt, i.exitCode, i.status,
  );
}

export function start(db: Db, req: { projectId: string | null; label: string; commandLine: string; cwd: string }): RunInfo {
  if (!isDir(req.cwd)) throw invalid(`working directory does not exist: ${req.cwd}`);
  const argv = splitCommandLine(req.commandLine);
  const program = which(argv[0], req.cwd);
  if (!program) throw notFound(`'${argv[0]}' was not found on PATH`);
  const args = argv.slice(1);

  let file = program;
  let spawnArgs = args;
  let verbatim = false;
  if ([".cmd", ".bat"].includes(extname(program).toLowerCase())) {
    // Windows can only run batch files through cmd.exe. Refuse anything cmd would interpret.
    const bad = [program, ...args].find((a) => CMD_META.test(a));
    if (bad) throw invalid(`'${bad}' contains characters that cmd.exe would interpret (& | < > ^ % ! " ( )). Remove them or call the underlying program directly.`);
    file = SYS.cmd;
    spawnArgs = ["/d", "/s", "/c", `"${[`"${program}"`, ...args.map(cmdQuote)].join(" ")}"`];
    verbatim = true;
  }

  const info: RunInfo = {
    id: randomUUID(),
    projectId: req.projectId,
    label: req.label.slice(0, 120) || argv[0],
    program,
    args,
    cwd: req.cwd,
    pid: null,
    startedAt: now(),
    endedAt: null,
    exitCode: null,
    status: "running",
  };

  let child: ChildProcess;
  try {
    child = spawn(file, spawnArgs, {
      cwd: req.cwd,
      shell: false,
      windowsHide: true,
      windowsVerbatimArguments: verbatim,
      stdio: ["ignore", "pipe", "pipe"],
      env: { ...process.env, FORCE_COLOR: "0", NO_COLOR: "1" },
    });
  } catch (e) {
    info.status = "failed_to_start";
    info.endedAt = now();
    persist(db, info);
    throw unavailable(`could not start ${argv[0]}: ${(e as Error).message}`);
  }
  info.pid = child.pid ?? null;
  const run: Run = { info, output: [], child };
  runs.set(info.id, run);

  child.on("error", (e) => {
    push(run, "system", `Failed to start: ${e.message}`);
    info.status = "failed_to_start";
  });
  for (const [stream, name] of [[child.stdout, "stdout"], [child.stderr, "stderr"]] as const) {
    if (stream) createInterface({ input: stream }).on("line", (l) => push(run, name, l));
  }
  child.on("close", (code) => {
    info.endedAt = now();
    info.exitCode = code;
    if (info.status === "running") info.status = "exited";
    run.child = null;
    push(run, "system", code == null ? "Process ended" : `Process exited with code ${code}`);
    persist(db, info);
    emit("managed://status", info);
  });

  persist(db, info);
  recordActivity(db, {
    module: "devmon",
    kind: "process_started",
    severity: "info",
    title: `Started '${info.label}'`,
    detail: `${req.commandLine} (PID ${info.pid ?? "?"}) in ${req.cwd}`,
    refId: info.id,
  });
  return { ...info };
}

export async function stop(db: Db, id: string): Promise<RunInfo> {
  const run = runs.get(id);
  if (!run) throw notFound("run not found");
  if (run.info.status !== "running" || !run.info.pid) return { ...run.info };
  run.info.status = "stopped";
  const r = await killTree(run.info.pid);
  if (r.code !== 0 && run.child) {
    run.info.status = "running";
    throw unavailable(`taskkill failed: ${r.stderr.trim() || r.stdout.trim()}`);
  }
  push(run, "system", "Stop requested by user (process tree terminated)");
  recordActivity(db, { module: "devmon", kind: "process_stopped", severity: "info", title: `Stopped '${run.info.label}'`, detail: `PID ${run.info.pid} and its child processes`, refId: id });
  return { ...run.info };
}

export const list = (): RunInfo[] => [...runs.values()].map((r) => ({ ...r.info })).sort((a, b) => b.startedAt.localeCompare(a.startedAt));

export function output(id: string, afterSeq: number | null): OutputLine[] {
  const run = runs.get(id);
  if (!run) throw notFound("run not found");
  return afterSeq == null ? run.output : run.output.filter((l) => l.seq > afterSeq);
}

export function remove(id: string) {
  const run = runs.get(id);
  if (run?.info.status === "running") throw invalid("stop the process before removing it");
  runs.delete(id);
}

export function runningPids(): Map<number, string> {
  const m = new Map<number, string>();
  for (const r of runs.values()) if (r.info.status === "running" && r.info.pid) m.set(r.info.pid, r.info.id);
  return m;
}

/** Processes ORBIT launched are stopped with the app, never left orphaned. */
export async function stopAll() {
  await Promise.allSettled([...runningPids().keys()].map((pid) => killTree(pid)));
}

// ---------------------------------------------------------------- projects

export interface Project {
  id: string | null;
  name: string;
  directory: string;
  profile: string;
  commands: { label: string; command: string }[];
}

export function listProjects(db: Db): Project[] {
  return db
    .all<{ id: string; name: string; directory: string; profile: string; commands_json: string }>(
      "SELECT id, name, directory, profile, commands_json FROM managed_project ORDER BY name COLLATE NOCASE",
    )
    .map((r) => ({ id: r.id, name: r.name, directory: r.directory, profile: r.profile, commands: safeJson(r.commands_json) }));
}

const safeJson = (s: string) => {
  try {
    return JSON.parse(s);
  } catch {
    return [];
  }
};

export function saveProject(db: Db, p: Project): Project {
  const name = String(p?.name ?? "").trim().slice(0, 80);
  if (!name) throw invalid("project name is required");
  if (typeof p.directory !== "string" || !isDir(p.directory)) throw invalid("project directory does not exist");
  if (!["frontend", "backend", "full-stack", "lab", "custom"].includes(p.profile)) throw invalid("unknown profile");
  if (!Array.isArray(p.commands) || p.commands.length > 20) throw invalid("at most 20 commands per project");
  const commands = p.commands.map((c) => {
    const label = String(c?.label ?? "").trim().slice(0, 60);
    const command = String(c?.command ?? "").trim();
    splitCommandLine(command);
    return { label: label || command.split(" ")[0], command };
  });
  const id = p.id ?? randomUUID();
  db.run(
    `INSERT INTO managed_project (id, name, directory, profile, commands_json, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?6)
     ON CONFLICT(id) DO UPDATE SET name = excluded.name, directory = excluded.directory, profile = excluded.profile,
       commands_json = excluded.commands_json, updated_at = excluded.updated_at`,
    id, name, p.directory, p.profile, JSON.stringify(commands), now(),
  );
  return { id, name, directory: p.directory, profile: p.profile, commands };
}

export function deleteProject(db: Db, id: string) {
  db.run("DELETE FROM managed_project WHERE id = ?", id);
}

/** Open an interactive terminal in a directory (Windows Terminal if present, else PowerShell). */
export function openTerminal(dir: string) {
  if (!isDir(dir)) throw invalid("directory does not exist");
  const wt = which("wt.exe");
  const child = wt
    ? spawn(wt, ["-d", dir], { detached: true, stdio: "ignore", shell: false })
    : spawn(SYS.powershell, ["-NoExit"], { cwd: dir, detached: true, stdio: "ignore", shell: false, windowsHide: false });
  child.unref();
}
