// Spotify inside ORBIT: browse and search your library and control playback on a Spotify device
// (the Spotify app on this PC, minimised, or your phone). Audio itself is played by Spotify: its
// copy protection (Widevine) isn't available to ORBIT.
//
// Sign-in is Spotify's own page in your browser (OAuth with PKCE: no client secret, ORBIT never sees
// your password). The user supplies their own Client ID from developer.spotify.com. The refresh token
// is stored encrypted with Windows' per-user protection (Electron safeStorage); nothing else is kept.
import { net, safeStorage, shell } from "electron";
import { createHash, randomBytes } from "node:crypto";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { join } from "node:path";
import { AppError, invalid } from "../lib/errors";

export const REDIRECT_PORT = 43821;
export const REDIRECT_URI = `http://127.0.0.1:${REDIRECT_PORT}/callback`;
const SCOPES = [
  "user-read-playback-state",
  "user-modify-playback-state",
  "user-read-currently-playing",
  "playlist-read-private",
  "playlist-read-collaborative",
  "user-library-read",
  "user-read-recently-played",
].join(" ");

let dataDir = "";
let clientId = "";
let access: { token: string; until: number } | null = null;
let pending: Server | null = null;
const images = new Map<string, string>();

const tokenFile = () => join(dataDir, "spotify.token");

export function configure(dir: string, id: string) {
  dataDir = dir;
  if (id !== clientId) access = null;
  clientId = id;
}

const b64url = (b: Buffer) => b.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

/** PKCE pair: a random verifier and its SHA-256 challenge. */
export function pkce() {
  const verifier = b64url(randomBytes(48));
  return { verifier, challenge: b64url(createHash("sha256").update(verifier).digest()) };
}

function saveRefresh(token: string) {
  if (!safeStorage.isEncryptionAvailable()) throw new AppError("unavailable", "Windows can't encrypt the sign-in on this PC, so ORBIT won't store it.");
  writeFileSync(tokenFile(), safeStorage.encryptString(token));
}
function loadRefresh(): string | null {
  try {
    return existsSync(tokenFile()) ? safeStorage.decryptString(readFileSync(tokenFile())) : null;
  } catch {
    return null;
  }
}

async function tokenRequest(body: Record<string, string>) {
  const r = await net.fetch("https://accounts.spotify.com/api/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(body).toString(),
    signal: AbortSignal.timeout(15_000),
  });
  const j = (await r.json().catch(() => ({}))) as { access_token?: string; refresh_token?: string; expires_in?: number; error_description?: string; error?: string };
  if (!r.ok || !j.access_token) throw new AppError("unavailable", `Spotify sign-in failed: ${j.error_description ?? j.error ?? r.status}`);
  access = { token: j.access_token, until: Date.now() + ((j.expires_in ?? 3600) - 60) * 1000 };
  if (j.refresh_token) saveRefresh(j.refresh_token);
}

async function token(): Promise<string> {
  if (access && Date.now() < access.until) return access.token;
  const refresh = loadRefresh();
  if (!refresh || !clientId) throw new AppError("permission_denied", "Not connected to Spotify.");
  await tokenRequest({ grant_type: "refresh_token", refresh_token: refresh, client_id: clientId });
  return access!.token;
}

export function connected() {
  return !!clientId && existsSync(tokenFile());
}

/** Open Spotify's sign-in page and wait (up to 3 minutes) for it to come back to 127.0.0.1. */
export async function login(): Promise<void> {
  if (!/^[0-9a-f]{32}$/i.test(clientId)) throw invalid("Add your Spotify Client ID first.");
  pending?.close();
  const { verifier, challenge } = pkce();
  const state = b64url(randomBytes(16));
  const code = await new Promise<string>((resolve, reject) => {
    const page = (ok: boolean, msg: string) =>
      `<!doctype html><meta charset="utf-8"><title>ORBIT</title><body style="font:16px system-ui;background:#070b09;color:#e5f3ec;display:grid;place-items:center;height:100vh;margin:0"><div style="text-align:center"><h2>${ok ? "Connected to ORBIT" : "Not connected"}</h2><p>${msg}</p></div></body>`;
    const srv = createServer((req, res) => {
      const u = new URL(req.url ?? "/", REDIRECT_URI);
      if (u.pathname !== "/callback") return res.writeHead(404).end();
      const err = u.searchParams.get("error");
      const c = u.searchParams.get("code");
      const ok = !err && !!c && u.searchParams.get("state") === state;
      res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" }).end(page(ok, ok ? "You can close this tab and go back to ORBIT." : "Sign-in was cancelled or didn't match. Try again from ORBIT."));
      srv.close();
      pending = null;
      clearTimeout(timer);
      if (ok) resolve(c!);
      else reject(new AppError("cancelled", err === "access_denied" ? "Spotify sign-in was cancelled." : "Spotify sign-in didn't complete."));
    });
    const timer = setTimeout(() => {
      srv.close();
      pending = null;
      reject(new AppError("cancelled", "Spotify sign-in timed out."));
    }, 180_000);
    srv.on("error", (e) => {
      clearTimeout(timer);
      reject(new AppError("unavailable", `Couldn't listen on 127.0.0.1:${REDIRECT_PORT} (${e.message}).`));
    });
    // Loopback only: nothing on the network can reach it.
    srv.listen(REDIRECT_PORT, "127.0.0.1", () => {
      pending = srv;
      const auth = new URL("https://accounts.spotify.com/authorize");
      auth.search = new URLSearchParams({ client_id: clientId, response_type: "code", redirect_uri: REDIRECT_URI, code_challenge_method: "S256", code_challenge: challenge, state, scope: SCOPES }).toString();
      void shell.openExternal(auth.toString());
    });
  });
  await tokenRequest({ grant_type: "authorization_code", code, redirect_uri: REDIRECT_URI, client_id: clientId, code_verifier: verifier });
}

export function logout() {
  access = null;
  rmSync(tokenFile(), { force: true });
  images.clear();
}

// ------------------------------------------------------------ API

async function api(method: "GET" | "PUT" | "POST", path: string, body?: unknown): Promise<unknown> {
  const t = await token();
  const send = () =>
    net.fetch(`https://api.spotify.com/v1${path}`, {
      method,
      headers: { authorization: `Bearer ${t}`, ...(body ? { "content-type": "application/json" } : {}) },
      body: body ? JSON.stringify(body) : method === "GET" ? undefined : "",
      signal: AbortSignal.timeout(15_000),
    });
  let r = await send();
  // Spotify's servers sometimes answer 502/503/504 for a moment: try reads twice more.
  for (let i = 0; i < 2 && method === "GET" && r.status >= 502 && r.status <= 504; i++) {
    await new Promise((res) => setTimeout(res, 700 * (i + 1)));
    r = await send();
  }
  if (r.status === 204) return null;
  const j = (await r.json().catch(() => null)) as { error?: { message?: string; reason?: string } } | null;
  if (!r.ok) {
    const reason = j?.error?.reason;
    if (r.status === 401) access = null;
    if (reason === "PREMIUM_REQUIRED" || (r.status === 403 && /premium/i.test(j?.error?.message ?? ""))) throw new AppError("permission_denied", "Playback control needs Spotify Premium.");
    if (reason === "NO_ACTIVE_DEVICE" || (r.status === 404 && path.startsWith("/me/player"))) throw new AppError("not_found", "No Spotify device is active. Start Spotify (on this PC or your phone) and try again.");
    if (r.status === 404) throw new AppError("not_found", "Spotify couldn't find that (it may be a playlist you follow but don't own).");
    if (r.status === 403) throw new AppError("permission_denied", "Spotify refused this. If your app is in development mode, add your account under Users in the Spotify dashboard.");
    if (r.status >= 500) throw new AppError("unavailable", "Spotify's servers are busy right now. Try again in a moment.");
    throw new AppError("unavailable", `Spotify: ${j?.error?.message ?? r.status}`);
  }
  return j;
}

const ID = /^[A-Za-z0-9]{22}$/;
const URI = /^spotify:(track|album|playlist|artist|episode|show):[A-Za-z0-9]{22}$/;
const DEVICE = /^[A-Za-z0-9_-]{8,64}$/;
const need = (ok: boolean, what: string) => {
  if (!ok) throw invalid(`Invalid ${what}`);
};

interface Img {
  url: string;
  width: number | null;
}
/** Small cover as a data: URL (the page can't load web images). Only Spotify's image hosts. */
async function image(list: Img[] | undefined, large = false): Promise<string | null> {
  if (!list?.length) return null;
  const bySize = [...list].sort((a, b) => (a.width ?? 999) - (b.width ?? 999));
  const pick = large ? bySize[bySize.length - 1] : (bySize.find((i) => (i.width ?? 300) >= 60) ?? list[0]);
  let host = "";
  try {
    const u = new URL(pick.url);
    host = u.protocol === "https:" ? u.hostname : "";
  } catch {
    return null;
  }
  if (!/(^|\.)(scdn\.co|spotifycdn\.com)$/i.test(host)) return null;
  const hit = images.get(pick.url);
  if (hit) return hit;
  try {
    const r = await net.fetch(pick.url, { signal: AbortSignal.timeout(10_000) });
    const type = (r.headers.get("content-type") ?? "").split(";")[0];
    if (!r.ok || !/^image\/(jpeg|png|webp)$/.test(type)) return null;
    const buf = Buffer.from(await r.arrayBuffer());
    if (buf.length > 400_000) return null;
    const url = `data:${type};base64,${buf.toString("base64")}`;
    if (images.size > 600) images.clear();
    images.set(pick.url, url);
    return url;
  } catch {
    return null;
  }
}

async function mapLimit<T, R>(xs: T[], n: number, f: (x: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(xs.length);
  let i = 0;
  await Promise.all(
    Array.from({ length: Math.min(n, xs.length) }, async () => {
      while (i < xs.length) {
        const k = i++;
        out[k] = await f(xs[k]);
      }
    }),
  );
  return out;
}

interface SpTrack {
  id: string;
  uri: string;
  name: string;
  duration_ms: number;
  explicit?: boolean;
  artists?: { name: string }[];
  album?: { name: string; images?: Img[]; uri?: string };
  is_playable?: boolean;
}
export interface Track {
  id: string;
  uri: string;
  name: string;
  artists: string;
  album: string;
  durationMs: number;
  image: string | null;
}
const track = async (t: SpTrack): Promise<Track> => ({
  id: t.id,
  uri: t.uri,
  name: t.name,
  artists: (t.artists ?? []).map((a) => a.name).join(", "),
  album: t.album?.name ?? "",
  durationMs: t.duration_ms,
  image: await image(t.album?.images),
});
const tracks = (xs: (SpTrack | null | undefined)[]) => mapLimit(xs.filter((t): t is SpTrack => !!t && !!t.id && !!t.uri), 8, track);

export type Op =
  | { op: "me" }
  | { op: "player" }
  | { op: "cover" }
  | { op: "devices" }
  | { op: "playlists" }
  | { op: "playlist"; id: string }
  | { op: "liked" }
  | { op: "recent" }
  | { op: "search"; q: string }
  | { op: "play"; contextUri?: string; uris?: string[]; offset?: number; deviceId?: string }
  | { op: "pause" | "next" | "previous" }
  | { op: "seek"; ms: number }
  | { op: "volume"; pct: number }
  | { op: "shuffle"; on: boolean }
  | { op: "repeat"; mode: "off" | "context" | "track" }
  | { op: "transfer"; deviceId: string }
  | { op: "queue"; uri: string };

/** One fixed Spotify call per op; every id and uri is checked first. */
export async function call(a: Op): Promise<unknown> {
  switch (a.op) {
    case "me": {
      // Since February 2026 Spotify no longer says whether the account is Premium (premium: null = unknown).
      const m = (await api("GET", "/me")) as { display_name?: string; product?: string; images?: Img[] };
      return { name: m.display_name ?? "", premium: m.product ? m.product === "premium" : null, image: await image(m.images) };
    }
    case "player": {
      const p = (await api("GET", "/me/player")) as { is_playing: boolean; progress_ms: number | null; shuffle_state: boolean; repeat_state: string; device?: { id: string; name: string; volume_percent: number | null }; item?: SpTrack } | null;
      if (!p) return null;
      return {
        playing: p.is_playing,
        progressMs: p.progress_ms ?? 0,
        at: Date.now(),
        shuffle: p.shuffle_state,
        repeat: p.repeat_state,
        device: p.device ? { id: p.device.id, name: p.device.name, volume: p.device.volume_percent } : null,
        track: p.item?.id ? await track(p.item) : null,
      };
    }
    case "cover": {
      // The song playing now and its full-size cover (for the lyrics stage).
      const p = (await api("GET", "/me/player/currently-playing")) as { item?: SpTrack } | null;
      if (!p?.item?.album) return null;
      return { title: p.item.name, artists: (p.item.artists ?? []).map((a) => a.name).join(", "), image: await image(p.item.album.images, true) };
    }
    case "devices": {
      const d = (await api("GET", "/me/player/devices")) as { devices: { id: string; name: string; type: string; is_active: boolean; volume_percent: number | null }[] };
      return d.devices.map((x) => ({ id: x.id, name: x.name, type: x.type, active: x.is_active, volume: x.volume_percent }));
    }
    case "playlists": {
      // Song counts are under "items" since February 2026 (formerly "tracks"); playlists you only follow may have none.
      const l = (await api("GET", "/me/playlists?limit=50")) as { items: { id: string; uri: string; name: string; images?: Img[]; tracks?: { total: number }; items?: { total: number }; owner?: { display_name?: string } }[] };
      return mapLimit(l.items.filter(Boolean), 8, async (p) => ({ id: p.id, uri: p.uri, name: p.name, count: p.items?.total ?? p.tracks?.total ?? null, owner: p.owner?.display_name ?? "", image: await image(p.images) }));
    }
    case "playlist": {
      need(ID.test(a.id), "playlist");
      // February 2026: /playlists/{id}/items with each entry under "item" (older apps: /tracks and "track").
      type Entry = { item?: SpTrack | null; track?: SpTrack | boolean | null };
      let l: { items: Entry[] };
      try {
        l = (await api("GET", `/playlists/${a.id}/items?limit=100`)) as { items: Entry[] };
      } catch (e) {
        if ((e as AppError).kind !== "not_found" && (e as AppError).kind !== "permission_denied") throw e;
        l = (await api("GET", `/playlists/${a.id}/tracks?limit=100`)) as { items: Entry[] };
      }
      return tracks((l.items ?? []).map((i) => (i.item && typeof i.item === "object" ? i.item : typeof i.track === "object" ? i.track : null)));
    }
    case "liked": {
      const l = (await api("GET", "/me/tracks?limit=50")) as { items: { track: SpTrack }[] };
      return tracks(l.items.map((i) => i.track));
    }
    case "recent": {
      const l = (await api("GET", "/me/player/recently-played?limit=30")) as { items: { track: SpTrack }[] };
      const seen = new Set<string>();
      return tracks(l.items.map((i) => i.track).filter((t) => t && !seen.has(t.id) && seen.add(t.id)));
    }
    case "search": {
      const q = String(a.q ?? "").trim().slice(0, 100);
      if (!q) return [];
      // Search returns at most 10 per request since February 2026: ask for three pages.
      const pages = await Promise.all(
        [0, 10, 20].map((off) => api("GET", `/search?type=track&limit=10&offset=${off}&q=${encodeURIComponent(q)}`).catch(() => null) as Promise<{ tracks?: { items: SpTrack[] } } | null>),
      );
      const seen = new Set<string>();
      return tracks(pages.flatMap((p) => p?.tracks?.items ?? []).filter((t) => t && !seen.has(t.id) && seen.add(t.id)));
    }
    case "play": {
      const body: Record<string, unknown> = {};
      if (a.contextUri) {
        need(URI.test(a.contextUri), "item");
        body.context_uri = a.contextUri;
      }
      if (a.uris) {
        need(Array.isArray(a.uris) && a.uris.length <= 100 && a.uris.every((u) => URI.test(u)), "tracks");
        body.uris = a.uris;
      }
      if (a.offset != null) {
        need(Number.isInteger(a.offset) && a.offset >= 0 && a.offset < 10_000, "position");
        body.offset = { position: a.offset };
      }
      if (a.deviceId) need(DEVICE.test(a.deviceId), "device");
      return api("PUT", `/me/player/play${a.deviceId ? `?device_id=${a.deviceId}` : ""}`, Object.keys(body).length ? body : undefined);
    }
    case "pause":
      return api("PUT", "/me/player/pause");
    case "next":
      return api("POST", "/me/player/next");
    case "previous":
      return api("POST", "/me/player/previous");
    case "seek":
      need(Number.isInteger(a.ms) && a.ms >= 0 && a.ms < 24 * 3600_000, "position");
      return api("PUT", `/me/player/seek?position_ms=${a.ms}`);
    case "volume":
      need(Number.isInteger(a.pct) && a.pct >= 0 && a.pct <= 100, "volume");
      return api("PUT", `/me/player/volume?volume_percent=${a.pct}`);
    case "shuffle":
      return api("PUT", `/me/player/shuffle?state=${a.on === true}`);
    case "repeat":
      need(["off", "context", "track"].includes(a.mode), "repeat mode");
      return api("PUT", `/me/player/repeat?state=${a.mode}`);
    case "transfer":
      need(DEVICE.test(a.deviceId), "device");
      return api("PUT", "/me/player", { device_ids: [a.deviceId], play: true });
    case "queue":
      need(URI.test(a.uri), "track");
      return api("POST", `/me/player/queue?uri=${encodeURIComponent(a.uri)}`);
    default:
      throw invalid("Unknown Spotify action");
  }
}

/** Start the Spotify desktop app minimised, so it can play without a window (classic install), else open it. */
export async function startDesktopApp(): Promise<"minimised" | "opened"> {
  const exe = join(process.env.APPDATA ?? "", "Spotify", "Spotify.exe");
  if (process.env.APPDATA && existsSync(exe)) {
    const { spawn } = await import("node:child_process");
    spawn(exe, ["--minimized"], { detached: true, stdio: "ignore", windowsHide: true }).unref();
    return "minimised";
  }
  await shell.openExternal("spotify:");
  return "opened";
}
