// Lyrics for what's playing, from LRCLIB (https://lrclib.net: free, open, community lyrics with
// timings). Off until the user turns it on: only the song title, artist, album and length are
// sent. Results are cached in memory for the session.
import { net } from "electron";

export interface LyricLine {
  t: number;
  text: string;
}

export interface LyricsResult {
  status: "off" | "found" | "none" | "error";
  title: string;
  artist: string;
  synced: LyricLine[] | null;
  plain: string | null;
  instrumental: boolean;
  source: string | null;
  message?: string;
}

const NOISE = /\b(official|music|lyrics?|lyric video|audio|video|visuali[sz]er|hd|hq|4k|remaster(ed)?(\s+\d{4})?|explicit|clean|mv|m\/v|performance|color coded)\b/i;

/** Clean a title/artist as media apps and video sites report them ("Artist - Song (Official Video)"). */
export function cleanQuery(title: string, artist: string): { title: string; artist: string } {
  let t = title.trim();
  let a = artist.trim().replace(/\s*-\s*Topic$/i, "").replace(/VEVO$/i, "").trim();
  // Drop bracketed noise: (Official Video), [Lyrics], 【MV】 …
  t = t.replace(/[([【]([^)\]】]*)[)\]】]/g, (m, inner: string) => (NOISE.test(inner) ? "" : m));
  // "Artist - Song" from video titles; prefer it when the reported artist is a channel.
  const dash = /^(.+?)\s+[-–—|]\s+(.+)$/.exec(t);
  if (dash) {
    const [, left, right] = dash;
    if (!a || left.toLowerCase().includes(a.toLowerCase()) || a.toLowerCase().includes(left.toLowerCase()) || /records|music|tv|channel|official/i.test(a)) {
      a = left;
      t = right;
    }
  }
  t = t.replace(/\s+(ft\.?|feat\.?|featuring)\s+.*$/i, "").replace(/\s*[|•].*$/, "");
  a = a.replace(/\s*(,|&|\bx\b|ft\.?|feat\.?).*$/i, "");
  return { title: t.replace(/\s{2,}/g, " ").trim(), artist: a.trim() };
}

/** "[01:02.34] words" lines into seconds + text, sorted. Metadata tags and blank timings are skipped. */
export function parseLrc(lrc: string): LyricLine[] {
  const out: LyricLine[] = [];
  for (const raw of lrc.split(/\r?\n/)) {
    const stamps = [...raw.matchAll(/\[(\d{1,3}):(\d{1,2}(?:[.:]\d{1,3})?)\]/g)];
    if (!stamps.length) continue;
    const text = raw.replace(/\[[^\]]*\]/g, "").trim();
    for (const s of stamps) out.push({ t: Number(s[1]) * 60 + Number(s[2].replace(":", ".")), text });
  }
  return out.sort((x, y) => x.t - y.t);
}

/** Index of the line being sung at `pos` seconds (-1 before the first). */
export function currentLine(lines: LyricLine[], pos: number): number {
  let lo = 0;
  let hi = lines.length - 1;
  let best = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (lines[mid].t <= pos) {
      best = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return best;
}

interface LrcLibRow {
  trackName?: string;
  artistName?: string;
  duration?: number;
  instrumental?: boolean;
  plainLyrics?: string | null;
  syncedLyrics?: string | null;
}

const cache = new Map<string, LyricsResult>();
const UA = "ORBIT desktop system monitor (lyrics for the song playing)";

async function getJson(url: string): Promise<unknown> {
  const r = await net.fetch(url, { headers: { "user-agent": UA, accept: "application/json" }, signal: AbortSignal.timeout(9000) });
  if (r.status === 404) return null;
  if (!r.ok) throw new Error(`lrclib answered ${r.status}`);
  return r.json();
}

export async function find(enabled: boolean, q: { title: string; artist: string; album: string; duration: number | null }): Promise<LyricsResult> {
  const c = cleanQuery(q.title, q.artist);
  const base = { title: c.title, artist: c.artist, synced: null, plain: null, instrumental: false, source: null };
  if (!enabled) return { ...base, status: "off" };
  if (!c.title) return { ...base, status: "none" };
  const key = `${c.artist}|${c.title}|${Math.round(q.duration ?? 0)}`.toLowerCase();
  const hit = cache.get(key);
  if (hit) return hit;
  try {
    let row: LrcLibRow | null = null;
    if (c.artist && q.duration) {
      const u = new URL("https://lrclib.net/api/get");
      u.searchParams.set("track_name", c.title);
      u.searchParams.set("artist_name", c.artist);
      if (q.album) u.searchParams.set("album_name", q.album);
      u.searchParams.set("duration", String(Math.round(q.duration)));
      row = (await getJson(u.toString())) as LrcLibRow | null;
    }
    if (!row) {
      const u = new URL("https://lrclib.net/api/search");
      u.searchParams.set("track_name", c.title);
      if (c.artist) u.searchParams.set("artist_name", c.artist);
      const list = ((await getJson(u.toString())) as LrcLibRow[] | null) ?? [];
      // Prefer timed lyrics with the closest length.
      row =
        list
          .filter((r) => r.syncedLyrics || r.plainLyrics || r.instrumental)
          .sort((x, y) => Number(!!y.syncedLyrics) - Number(!!x.syncedLyrics) || Math.abs((x.duration ?? 0) - (q.duration ?? 0)) - Math.abs((y.duration ?? 0) - (q.duration ?? 0)))[0] ?? null;
    }
    const res: LyricsResult = row
      ? {
          ...base,
          status: "found",
          synced: row.syncedLyrics ? parseLrc(row.syncedLyrics) : null,
          plain: row.plainLyrics ?? null,
          instrumental: !!row.instrumental,
          source: "LRCLIB",
          title: row.trackName ?? c.title,
          artist: row.artistName ?? c.artist,
        }
      : { ...base, status: "none" };
    cache.set(key, res);
    return res;
  } catch (e) {
    return { ...base, status: "error", message: (e as Error).message };
  }
}
