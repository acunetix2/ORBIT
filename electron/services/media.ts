// Media: what Windows says is playing (with play/pause/skip for it) and which apps are making sound.
// The audio itself is analysed in the renderer with the Web Audio API and is never recorded or saved.
import { app } from "electron";
import { basename } from "node:path";
import { invalid } from "../lib/errors";
import { ps } from "../platform/powershell";
import { processes } from "./processes";

export interface NowPlayingRow {
  app: string;
  current: boolean;
  title: string;
  artist: string;
  album: string;
  albumArtist: string;
  track: number;
  genres: string[];
  type: string;
  status: string;
  pos: number;
  start: number;
  end: number;
  updated: string;
  shuffle: boolean | null;
  repeat: string;
  canPlayPause: boolean;
  canNext: boolean;
  canPrev: boolean;
  canSeek: boolean;
  thumb: string | null;
}

export interface MediaSession {
  appId: string;
  appName: string;
  current: boolean;
  title: string;
  artist: string;
  album: string;
  genres: string[];
  kind: "music" | "video" | "image" | "unknown";
  status: "playing" | "paused" | "stopped" | "changing" | "closed" | "opened" | "unknown";
  positionSec: number | null;
  durationSec: number | null;
  /** When the position was last reported, so the UI can advance it smoothly. */
  positionAt: string | null;
  shuffle: boolean | null;
  repeat: string | null;
  canPlayPause: boolean;
  canNext: boolean;
  canPrevious: boolean;
  artwork: string | null;
}

/** Friendly names for common app ids (AUMIDs are often an exe name or a package family name). */
const KNOWN: [RegExp, string][] = [
  [/spotify/i, "Spotify"],
  [/chrome/i, "Google Chrome"],
  [/msedge/i, "Microsoft Edge"],
  [/firefox/i, "Firefox"],
  [/brave/i, "Brave"],
  [/opera/i, "Opera"],
  [/ZuneMusic|Media\.Player/i, "Media Player"],
  [/ZuneVideo/i, "Films & TV"],
  [/vlc/i, "VLC"],
  [/AppleMusic|AppleInc\.AppleMusic/i, "Apple Music"],
  [/itunes/i, "iTunes"],
  [/teams/i, "Microsoft Teams"],
  [/discord/i, "Discord"],
  [/electron|orbit/i, "ORBIT"],
];

export function appNameOf(appId: string): string {
  for (const [re, name] of KNOWN) if (re.test(appId)) return name;
  // Packaged apps: "Publisher.Name_hash!EntryPoint" (name the package); desktop apps: a path or exe name.
  const tail = appId.includes("!") ? appId.split("!")[0] : (appId.split(/[\\/]/).pop() ?? appId);
  const base = tail.replace(/\.exe$/i, "").replace(/_[a-z0-9]{13}$/i, "");
  const last = base.split(".").filter(Boolean).pop() ?? base;
  return last ? last.charAt(0).toUpperCase() + last.slice(1) : "Unknown app";
}

const STATUS: Record<string, MediaSession["status"]> = { Playing: "playing", Paused: "paused", Stopped: "stopped", Changing: "changing", Closed: "closed", Opened: "opened" };
const KIND: Record<string, MediaSession["kind"]> = { Music: "music", Video: "video", Image: "image" };

export function toSession(r: NowPlayingRow): MediaSession {
  const duration = r.end - r.start;
  return {
    appId: r.app,
    appName: appNameOf(r.app),
    current: r.current,
    title: r.title,
    artist: r.artist || r.albumArtist,
    album: r.album,
    genres: (r.genres ?? []).filter(Boolean).slice(0, 5),
    kind: KIND[r.type] ?? "unknown",
    status: STATUS[r.status] ?? "unknown",
    positionSec: duration > 0 ? Math.max(0, r.pos - r.start) : null,
    durationSec: duration > 0 ? duration : null,
    positionAt: duration > 0 && r.updated && !r.updated.startsWith("0001") ? r.updated : null,
    shuffle: typeof r.shuffle === "boolean" ? r.shuffle : null,
    repeat: r.repeat && r.repeat !== "None" ? r.repeat.toLowerCase() : null,
    canPlayPause: r.canPlayPause,
    canNext: r.canNext,
    canPrevious: r.canPrev,
    artwork: r.thumb && /^data:image\/(png|jpeg|gif|bmp|webp);base64,[A-Za-z0-9+/=]+$/.test(r.thumb) ? r.thumb : null,
  };
}

// Artwork is a few hundred KB of base64: fetch it only when the featured track changes.
let artKey = "";
let artCache: string | null = null;

/** ORBIT's own session (Chromium registers one while a Media file plays). */
export const isSelf = (app: string) => app === "com.orbit.desktop" || /(^|\\)(electron|orbit)\.exe$/i.test(app);

/**
 * The session to show first: another app that is playing (Spotify over ORBIT's own file player),
 * else Windows' current session, else the first one.
 */
export function featured<T extends { app: string; current: boolean; status: string }>(rows: T[]): T | undefined {
  return rows.find((r) => r.status === "Playing" && !isSelf(r.app)) ?? rows.find((r) => r.current) ?? rows[0];
}

export async function nowPlaying(): Promise<MediaSession[]> {
  const rows = await ps<NowPlayingRow>("media_now_playing", { thumb: "" }, 15_000);
  const top = featured(rows);
  const key = top ? `${top.app}|${top.title}|${top.artist}|${top.album}` : "";
  if (top && key !== artKey) {
    const withArt = await ps<NowPlayingRow>("media_now_playing", { thumb: top.app }, 15_000).catch(() => []);
    artCache = withArt.find((r) => r.app === top.app)?.thumb ?? null;
    artKey = key;
  }
  return rows
    .map((r) => ({ r, s: toSession({ ...r, thumb: r === top && key === artKey ? artCache : null }) }))
    .sort((a, b) => Number(b.r === top) - Number(a.r === top) || Number(b.s.status === "playing") - Number(a.s.status === "playing"))
    .map((x) => x.s);
}

export const MEDIA_ACTIONS = ["play_pause", "next", "previous"] as const;
export type MediaAction = (typeof MEDIA_ACTIONS)[number];

export async function control(appId: unknown, action: MediaAction): Promise<boolean> {
  if (typeof appId !== "string" || !appId || appId.length > 300 || /[\u0000-\u001f]/.test(appId)) throw invalid("Invalid app id");
  const [ok] = await ps<boolean>("media_control", { app: appId, action }, 10_000);
  return ok === true;
}

interface RawSession {
  pid: number;
  state: number;
  peak: number;
  volume: number;
  muted: boolean;
  system: boolean;
  name: string;
}
interface RawSessions {
  masterPeak: number;
  masterVolume: number;
  masterMuted: boolean;
  sessions: RawSession[];
}

export interface SoundSource {
  pid: number;
  name: string;
  exePath: string | null;
  active: boolean;
  /** 0..1 peak level right now (after the app's own volume). */
  peak: number;
  volume: number;
  muted: boolean;
  system: boolean;
}

export interface SoundSources {
  masterPeak: number;
  masterVolume: number | null;
  masterMuted: boolean;
  sources: SoundSource[];
}

const clamp01 = (n: number) => (Number.isFinite(n) ? Math.max(0, Math.min(1, n)) : 0);

/** Several sessions can belong to one process (e.g. a browser): keep the loudest per pid. */
export function mergeSessions(raw: RawSessions, lookup: (pid: number) => { name: string; exePath: string | null } | null): SoundSources {
  const byPid = new Map<number, SoundSource>();
  for (const s of raw.sessions ?? []) {
    if (s.state === 2) continue; // expired
    const proc = s.system ? null : lookup(s.pid);
    const name = s.system ? "System sounds" : proc?.name ? friendlyExe(proc.name) : s.name && !s.name.startsWith("@") ? s.name : `Process ${s.pid}`;
    const row: SoundSource = { pid: s.pid, name, exePath: proc?.exePath ?? null, active: s.state === 1, peak: clamp01(s.peak), volume: clamp01(s.volume), muted: !!s.muted, system: !!s.system };
    const prev = byPid.get(s.pid);
    if (!prev || row.peak > prev.peak || (row.active && !prev.active)) byPid.set(s.pid, prev ? { ...row, active: row.active || prev.active } : row);
  }
  return {
    masterPeak: clamp01(raw.masterPeak),
    masterVolume: raw.masterVolume >= 0 ? clamp01(raw.masterVolume) : null,
    masterMuted: !!raw.masterMuted,
    sources: [...byPid.values()].sort((a, b) => b.peak - a.peak || Number(b.active) - Number(a.active) || a.name.localeCompare(b.name)),
  };
}

function friendlyExe(name: string): string {
  const base = basename(name).replace(/\.exe$/i, "");
  const known = KNOWN.find(([re]) => re.test(base));
  if (known) return known[1];
  return base.charAt(0).toUpperCase() + base.slice(1);
}

export async function soundSources(): Promise<SoundSources> {
  const [[raw]] = await Promise.all([ps<RawSessions>("audio_sessions", undefined, 10_000), processes.refresh(5000).catch(() => {})]);
  if (!raw) return { masterPeak: 0, masterVolume: null, masterMuted: false, sources: [] };
  return mergeSessions(raw, (pid) => {
    if (pid === process.pid) return { name: app.getName() || "ORBIT", exePath: process.execPath };
    const p = processes.info(pid);
    return p ? { name: p.name, exePath: p.exePath } : null;
  });
}
