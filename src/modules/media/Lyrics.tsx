import { List, Minus, MicVocal, MonitorPlay, Plus } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useSettings } from "@/app-shell/settings";
import { api } from "@/shared/api";
import { useTick } from "@/shared/hooks";
import type { LyricsResult, MediaSession } from "@/shared/types";
import { Button, Card, CardHeader, cx } from "@/shared/ui";
import { LyricsStage } from "./LyricsStage";

/** Index of the line being sung at `pos` seconds (-1 before the first line). */
export function lineAt(lines: { t: number }[], pos: number): number {
  let best = -1;
  for (let i = 0; i < lines.length && lines[i].t <= pos; i++) best = i;
  return best;
}

/** Lyrics for what's playing (music or video), scrolling in time when the timings are known. */
export function LyricsCard({ session }: { session: MediaSession | null }) {
  const { get, set } = useSettings();
  const enabled = get<boolean>("media.lyricsOnline", false);
  const [res, setRes] = useState<LyricsResult | null>(null);
  const [offset, setOffset] = useState(0);
  // Stage (video-style) or list; remembered on this PC.
  const [stage, setStageState] = useState(() => localStorage.getItem("orbit.lyrics.stage") === "1");
  const setStage = (f: (v: boolean) => boolean) =>
    setStageState((v) => {
      const n = f(v);
      localStorage.setItem("orbit.lyrics.stage", n ? "1" : "0");
      return n;
    });
  const now = useTick(250);
  const box = useRef<HTMLDivElement>(null);
  const key = session ? `${session.title}|${session.artist}|${Math.round(session.durationSec ?? 0)}` : "";

  useEffect(() => {
    if (!session?.title) return setRes(null);
    let live = true;
    setOffset(0);
    void api
      .lyrics({ title: session.title, artist: session.artist, album: session.album, duration: session.durationSec })
      .then((r) => live && setRes(r))
      .catch(() => live && setRes(null));
    return () => {
      live = false;
    };
    // Look up again only when the song (or the setting) changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, enabled]);

  let pos = session?.positionSec ?? null;
  if (session && pos != null && session.status === "playing" && session.positionAt) pos += Math.max(0, (now - Date.parse(session.positionAt)) / 1000);
  const lines = res?.synced ?? null;
  const cur = lines && pos != null ? lineAt(lines, pos + offset) : -1;

  useEffect(() => {
    const el = box.current?.querySelector<HTMLElement>(`[data-line="${cur}"]`);
    if (el && box.current) box.current.scrollTo({ top: el.offsetTop - box.current.clientHeight / 2 + el.clientHeight / 2, behavior: "smooth" });
  }, [cur]);

  if (!session?.title) return null;

  return (
    <Card className="overflow-hidden">
      <CardHeader
        icon={MicVocal}
        title="Lyrics"
        actions={
          lines || res?.plain ? (
            <div className="flex items-center gap-1 text-[11px] text-fg-subtle">
              <Button size="sm" variant="ghost" icon={stage ? List : MonitorPlay} onClick={() => setStage((v) => !v)} title={stage ? "Back to the lyrics list" : "Big lyrics, one line at a time, like a video"}>
                {stage ? "List" : "Stage"}
              </Button>
              {lines && !stage && (
                <>
                  <button className="grid size-6 place-items-center rounded hover:bg-panel-2" onClick={() => setOffset((o) => o - 0.5)} aria-label="Lyrics earlier">
                    <Minus className="size-3" />
                  </button>
                  <span className="tabular w-10 text-center">
                    {offset > 0 ? "+" : ""}
                    {offset.toFixed(1)}s
                  </span>
                  <button className="grid size-6 place-items-center rounded hover:bg-panel-2" onClick={() => setOffset((o) => o + 0.5)} aria-label="Lyrics later">
                    <Plus className="size-3" />
                  </button>
                </>
              )}
            </div>
          ) : undefined
        }
      />
      {!enabled ? (
        <div className="px-5 pb-5 text-center">
          <Button variant="primary" icon={MicVocal} onClick={() => void set("media.lyricsOnline", true)} title="Sends the song title and artist to lrclib.net">
            Show lyrics
          </Button>
          <p className="mt-2 text-[11px] text-fg-subtle">Sends the song title and artist to lrclib.net.</p>
        </div>
      ) : !res ? (
        <div className="px-5 pb-5 text-xs text-fg-subtle">Looking…</div>
      ) : res.status === "none" || (res.status === "found" && !lines && !res.plain && !res.instrumental) ? (
        <div className="px-5 pb-5 text-xs text-fg-subtle">No lyrics found for “{res.title}”.</div>
      ) : res.status === "error" ? (
        <div className="px-5 pb-5 text-xs text-fg-subtle">Lyrics unavailable right now.</div>
      ) : res.instrumental ? (
        <div className="px-5 pb-5 text-xs text-fg-subtle">Instrumental</div>
      ) : stage && (lines || res.plain) ? (
        <div className="px-4 pb-4">
          <LyricsStage session={session} lines={lines} plain={res.plain} source={res.source} offset={offset} setOffset={setOffset} />
        </div>
      ) : (
        <div ref={box} className="relative max-h-80 overflow-y-auto px-5 pb-6 [mask-image:linear-gradient(transparent,black_12%,black_88%,transparent)]">
          {lines ? (
            <div className="space-y-1.5 py-8">
              {lines.map((l, i) => (
                <p
                  key={i}
                  data-line={i}
                  className={cx(
                    "text-[15px] leading-snug transition-all duration-300",
                    i === cur ? "scale-[1.02] font-semibold text-fg" : i < cur ? "text-fg-subtle" : "text-fg-muted",
                    !l.text && "h-3",
                  )}
                >
                  {l.text || "♪"}
                </p>
              ))}
            </div>
          ) : (
            <p className="py-4 text-[13.5px] leading-relaxed whitespace-pre-line text-fg-muted">{res.plain}</p>
          )}
          <div className="text-[10px] text-fg-subtle">Lyrics: {res.source}</div>
        </div>
      )}
    </Card>
  );
}
