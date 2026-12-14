// Gaming: spot a game in front, check what costs frames, an optional session boost (Windows power
// mode "Best performance", restored afterwards), a ping test, and a report of the session. Settings
// are only read; the user changes them in Windows. Nothing is closed or changed without a click.
import type { Db } from "../db/database";
import { recordActivity } from "../db/repo";
import { invalid } from "../lib/errors";
import { ps } from "../platform/powershell";
import * as power from "./power";
import * as screentime from "./screentime";

const GAME_DIRS = [
  /\\steamapps\\common\\/i,
  /\\epic games\\/i,
  /\\xboxgames\\/i,
  /\\windowsapps\\microsoft\.(minecraft|halo|forza|flightsimulator)/i,
  /\\riot games\\/i,
  /\\gog galaxy\\games\\/i,
  /\\gog games\\/i,
  /\\ea games\\/i,
  /\\electronic arts\\/i,
  /\\ubisoft( game launcher)?\\games\\/i,
  /\\battle\.net\\/i,
  /\\blizzard\\/i,
  /\\rockstar games\\/i,
  /\\games\\/i,
];
const NOT_GAMES = /\\(steam|epicgameslauncher|riotclientservices|battle\.net|eadesktop|galaxyclient|upc|rockstarlauncher)\.exe$/i;

/** Is this program (full path) probably a game? Launchers themselves are not. */
export function isGamePath(path: string | null | undefined): boolean {
  if (!path || NOT_GAMES.test(path)) return false;
  return GAME_DIRS.some((r) => r.test(path));
}

export interface GameCheck {
  id: "power" | "battery" | "gamemode" | "hags" | "capture" | "driver" | "network";
  label: string;
  state: "good" | "warn" | "info";
  detail: string;
  fix?: "gaming-gamemode" | "graphics-settings" | "gaming-captures" | "windows-update" | "optional-updates";
}

interface ChecksRow {
  gameMode: number | null;
  hags: number | null;
  dvr: number | null;
  bgCapture: number | null;
  media: string | null;
  link: string | null;
  gpus: { n: string; d: string | null; v: string }[] | { n: string; d: string | null; v: string };
}

/** Turn raw readings into checks (pure, for tests). */
export function evaluate(r: ChecksRow, p: { mode: string | null; onAc: boolean }, now = new Date()): GameCheck[] {
  const out: GameCheck[] = [];
  out.push(
    p.mode === "performance"
      ? { id: "power", label: "Power mode", state: "good", detail: "Best performance" }
      : { id: "power", label: "Power mode", state: "warn", detail: `${p.mode === "efficiency" ? "Best power efficiency" : "Balanced"}: the game session boost switches to Best performance and back.` },
  );
  out.push(p.onAc ? { id: "battery", label: "Charger", state: "good", detail: "Plugged in" } : { id: "battery", label: "Charger", state: "warn", detail: "On battery: most laptops slow the CPU and GPU. Plug in to play." });
  out.push(
    r.gameMode === 0
      ? { id: "gamemode", label: "Windows Game Mode", state: "warn", detail: "Off. It lowers background work while you play.", fix: "gaming-gamemode" }
      : { id: "gamemode", label: "Windows Game Mode", state: "good", detail: "On" },
  );
  out.push(
    r.hags === 2
      ? { id: "hags", label: "Hardware GPU scheduling", state: "good", detail: "On" }
      : r.hags === 1
        ? { id: "hags", label: "Hardware GPU scheduling", state: "info", detail: "Off. Turning it on can lower latency on newer GPUs (restart needed).", fix: "graphics-settings" }
        : { id: "hags", label: "Hardware GPU scheduling", state: "info", detail: "Not available on this GPU or driver." },
  );
  out.push(
    r.bgCapture === 1
      ? { id: "capture", label: "Background recording", state: "warn", detail: "Xbox Game Bar keeps recording the last moments of play, which costs frames.", fix: "gaming-captures" }
      : { id: "capture", label: "Background recording", state: "good", detail: "Off" },
  );
  const gpus = Array.isArray(r.gpus) ? r.gpus : r.gpus ? [r.gpus] : [];
  const main = gpus.find((g) => /nvidia|geforce|radeon|rtx|gtx|arc/i.test(g.n)) ?? gpus[0];
  if (main) {
    const age = main.d ? (now.getTime() - Date.parse(main.d)) / 86400_000 : null;
    out.push(
      age != null && age > 270
        ? { id: "driver", label: "Graphics driver", state: "warn", detail: `${main.n}: driver from ${main.d} (${Math.round(age / 30)} months old). New games often need newer drivers.`, fix: "optional-updates" }
        : { id: "driver", label: "Graphics driver", state: "good", detail: `${main.n}${main.d ? `, driver ${main.d}` : ""}` },
    );
  }
  const wifi = /802\.11|wireless/i.test(r.media ?? "");
  out.push(
    r.media == null
      ? { id: "network", label: "Connection", state: "warn", detail: "Offline" }
      : wifi
        ? { id: "network", label: "Connection", state: "info", detail: `Wi-Fi${r.link ? ` (${r.link})` : ""}. A cable gives steadier ping for online games.` }
        : { id: "network", label: "Connection", state: "good", detail: `Wired${r.link ? ` (${r.link})` : ""}` },
  );
  return out;
}

interface Session {
  startedAt: number;
  game: string | null;
  boosted: boolean;
  previousMode: power.PowerMode | null;
}
let session: Session | null = null;
let lastReport: SessionReport | null = null;

export interface SessionReport {
  game: string | null;
  startedAt: string;
  endedAt: string;
  minutes: number;
  cpuAvg: number | null;
  cpuMax: number | null;
  memMax: number | null;
  wattsAvg: number | null;
  batteryUsed: number | null;
  busiest: { name: string; cpu: number }[];
  interruptions: { at: string; title: string }[];
}

export async function status(_db: Db) {
  const [row] = await ps<ChecksRow>("game_checks", {}, 30_000);
  const p = await power.status().catch(() => ({ mode: null, onAc: true }) as { mode: string | null; onAc: boolean });
  const fg = screentime.currentApp();
  const playing = fg && isGamePath(fg.path) ? fg.name : null;
  return {
    playing,
    checks: row ? evaluate(row, p) : [],
    session: session ? { startedAt: new Date(session.startedAt).toISOString(), game: session.game, boosted: session.boosted } : null,
    lastReport,
  };
}

export async function start(db: Db, boost: boolean) {
  if (session) return session;
  const fg = screentime.currentApp();
  let previousMode: power.PowerMode | null = null;
  if (boost) {
    previousMode = (await power.status()).mode;
    if (previousMode !== "performance") await power.setMode("performance");
  }
  session = { startedAt: Date.now(), game: fg && isGamePath(fg.path) ? fg.name : null, boosted: boost, previousMode };
  recordActivity(db, { module: "gaming", kind: "game_session_start", severity: "info", title: `Game session started${boost ? " with boost (power mode: Best performance)" : ""}` });
  return session;
}

/** Report from Rewind's minutes during the session (pure apart from the database). */
export function report(db: Db, s: { startedAt: number; game: string | null }, end = Date.now()): SessionReport {
  const rows = db.all<{ ts: number; data: string }>("SELECT ts, data FROM rewind_minute WHERE ts >= ? AND ts <= ? ORDER BY ts", Math.floor(s.startedAt / 60_000) * 60_000, end);
  const mins = rows.flatMap((r) => {
    try {
      return [JSON.parse(r.data) as { cpu: number | null; mem: number | null; watts: number | null; batt: number | null; top: { name: string; cpu: number }[] }];
    } catch {
      return [];
    }
  });
  const nums = (f: (m: (typeof mins)[number]) => number | null) => mins.map(f).filter((v): v is number => v != null);
  const avg = (xs: number[]) => (xs.length ? Math.round((xs.reduce((a, b) => a + b, 0) / xs.length) * 10) / 10 : null);
  const cpu = nums((m) => m.cpu);
  const batt = nums((m) => m.batt);
  const busy = new Map<string, number>();
  for (const m of mins) for (const t of m.top ?? []) busy.set(t.name, (busy.get(t.name) ?? 0) + t.cpu);
  const events = db.all<{ ts: string; title: string }>(
    "SELECT ts, title FROM activity_event WHERE ts >= ? AND ts <= ? AND module NOT IN ('gaming') AND severity IN ('notice','warning','high','critical') ORDER BY ts LIMIT 20",
    new Date(s.startedAt).toISOString(),
    new Date(end).toISOString(),
  );
  return {
    game: s.game,
    startedAt: new Date(s.startedAt).toISOString(),
    endedAt: new Date(end).toISOString(),
    minutes: Math.round((end - s.startedAt) / 60_000),
    cpuAvg: avg(cpu),
    cpuMax: cpu.length ? Math.max(...cpu) : null,
    memMax: nums((m) => m.mem).reduce<number | null>((a, b) => (a == null ? b : Math.max(a, b)), null),
    wattsAvg: avg(nums((m) => m.watts)),
    batteryUsed: batt.length >= 2 ? Math.max(0, batt[0] - batt[batt.length - 1]) : null,
    busiest: [...busy].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([name, cpu]) => ({ name, cpu: Math.round(cpu) })),
    interruptions: events.map((e) => ({ at: e.ts, title: e.title })),
  };
}

export async function end(db: Db) {
  if (!session) return lastReport;
  const s = session;
  session = null;
  if (s.boosted && s.previousMode && s.previousMode !== "performance") await power.setMode(s.previousMode).catch(() => {});
  lastReport = report(db, s);
  recordActivity(db, { module: "gaming", kind: "game_session_end", severity: "info", title: `Game session ended after ${lastReport.minutes} min${s.boosted ? "; power mode restored" : ""}` });
  return lastReport;
}

export interface PingResult {
  target: string;
  sent: number;
  received: number;
  avgMs: number | null;
  minMs: number | null;
  maxMs: number | null;
  jitterMs: number | null;
  lossPct: number;
}

/** Ping stats; jitter is the mean difference between consecutive replies (as games report it). */
export function pingStats(target: string, ms: (number | null)[]): PingResult {
  const ok = ms.filter((m): m is number => m != null);
  let jit = 0;
  for (let i = 1; i < ok.length; i++) jit += Math.abs(ok[i] - ok[i - 1]);
  return {
    target,
    sent: ms.length,
    received: ok.length,
    avgMs: ok.length ? Math.round(ok.reduce((a, b) => a + b, 0) / ok.length) : null,
    minMs: ok.length ? Math.min(...ok) : null,
    maxMs: ok.length ? Math.max(...ok) : null,
    jitterMs: ok.length > 1 ? Math.round((jit / (ok.length - 1)) * 10) / 10 : null,
    lossPct: ms.length ? Math.round(((ms.length - ok.length) / ms.length) * 100) : 0,
  };
}

export async function ping(target: string, count: number): Promise<PingResult> {
  if (!/^[A-Za-z0-9.\-:]{1,253}$/.test(target)) throw invalid("Enter a host name or IP address.");
  const rows = await ps<{ code: number | null; ms: number | null }>("ping", { target, count: Math.max(5, Math.min(30, count)) }, 120_000);
  return pingStats(target, rows.map((r) => (r.code === 0 && r.ms != null ? r.ms : null)));
}
