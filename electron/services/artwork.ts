// Artist photo (and a cover when Windows has none) for the song playing, from Deezer's public API
// (no account). Off until the user turns it on (Settings key media.artistOnline): only the artist name
// and song title are sent. Images are downloaded here, checked, and handed to the page as data: URLs
// (the page itself can't reach the network). Cached in memory for the session.
import { net } from "electron";
import { cleanQuery } from "./lyrics";

export interface ArtworkResult {
  status: "off" | "found" | "none" | "error";
  artist: string;
  artistImage: string | null;
  cover: string | null;
  source: string | null;
  message?: string;
}

const UA = "ORBIT desktop system monitor (artist photo for the song playing)";
const MAX_IMAGE = 1_000_000;
const cache = new Map<string, ArtworkResult>();

/** Only Deezer's image CDN over https. */
export function okImageUrl(u: unknown): u is string {
  if (typeof u !== "string") return false;
  try {
    const url = new URL(u);
    return url.protocol === "https:" && /(^|\.)dzcdn\.net$/i.test(url.hostname);
  } catch {
    return false;
  }
}

/** A real placeholder from Deezer ("/artist//" with no id) counts as no image. */
const isPlaceholder = (u: string) => /\/images\/(artist|cover)\/\//.test(u);

async function json(url: URL): Promise<unknown> {
  const r = await net.fetch(url.toString(), { headers: { "user-agent": UA, accept: "application/json" }, signal: AbortSignal.timeout(9000) });
  if (!r.ok) throw new Error(`Deezer answered ${r.status}`);
  return r.json();
}

async function image(u: unknown): Promise<string | null> {
  if (!okImageUrl(u) || isPlaceholder(u)) return null;
  const r = await net.fetch(u, { headers: { "user-agent": UA }, signal: AbortSignal.timeout(9000) });
  if (!r.ok) return null;
  const type = (r.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
  if (!/^image\/(jpeg|png|webp)$/.test(type)) return null;
  const buf = Buffer.from(await r.arrayBuffer());
  if (!buf.length || buf.length > MAX_IMAGE) return null;
  return `data:${type};base64,${buf.toString("base64")}`;
}

interface DzArtist {
  name?: string;
  picture_big?: string;
  picture_medium?: string;
}
interface DzTrack {
  artist?: DzArtist;
  album?: { cover_big?: string; cover_medium?: string };
}

export async function find(enabled: boolean, q: { title: string; artist: string }): Promise<ArtworkResult> {
  const c = cleanQuery(q.title, q.artist);
  const base = { artist: c.artist, artistImage: null, cover: null, source: null };
  if (!enabled) return { ...base, status: "off" };
  if (!c.artist && !c.title) return { ...base, status: "none" };
  const key = `${c.artist}|${c.title}`.toLowerCase();
  const hit = cache.get(key);
  if (hit) return hit;
  try {
    let track: DzTrack | undefined;
    if (c.title) {
      const u = new URL("https://api.deezer.com/search/track");
      u.searchParams.set("q", c.artist ? `artist:"${c.artist}" track:"${c.title}"` : c.title);
      u.searchParams.set("limit", "1");
      track = ((await json(u)) as { data?: DzTrack[] })?.data?.[0];
    }
    let artist = track?.artist;
    if ((!artist || !(artist.picture_big || artist.picture_medium)) && c.artist) {
      const u = new URL("https://api.deezer.com/search/artist");
      u.searchParams.set("q", c.artist);
      u.searchParams.set("limit", "1");
      artist = ((await json(u)) as { data?: DzArtist[] })?.data?.[0];
    }
    const [artistImage, cover] = await Promise.all([image(artist?.picture_big ?? artist?.picture_medium), image(track?.album?.cover_big ?? track?.album?.cover_medium)]);
    const res: ArtworkResult = { status: artistImage || cover ? "found" : "none", artist: artist?.name ?? c.artist, artistImage, cover, source: artistImage || cover ? "Deezer" : null };
    cache.set(key, res);
    return res;
  } catch (e) {
    return { ...base, status: "error", message: (e as Error).message };
  }
}

export function _reset() {
  cache.clear();
}
