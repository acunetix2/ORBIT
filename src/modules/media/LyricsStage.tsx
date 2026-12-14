// Lyrics as a video-style player inside the Lyrics card: one line at a time, its words flying in
// with a motion style, the word being sung lit up, over the song's cover or a colour you pick.
// A control bar (progress, play/pause, time, timing, customise, full screen) shows on hover.
import { Maximize, Minimize, Minus, Palette, Pause, Play, Plus, X } from "lucide-react";
import { Fragment, useEffect, useRef, useState } from "react";
import { useSettings } from "@/app-shell/settings";
import { api } from "@/shared/api";
import type { LyricsResult, MediaSession } from "@/shared/types";
import { cx } from "@/shared/ui";
import { lineAt } from "./Lyrics";

interface Props {
  session: MediaSession;
  lines: NonNullable<LyricsResult["synced"]> | null;
  plain: string | null;
  source: string | null;
  offset: number;
  setOffset: (f: (o: number) => number) => void;
}

// ------------------------------------------------------------ look (remembered on this PC)

export const FONTS = {
  michroma: { label: "Michroma", css: '"Michroma", sans-serif', scale: 0.78 },
  bahnschrift: { label: "Bahnschrift", css: '"Bahnschrift", "Segoe UI", sans-serif', scale: 1 },
  inkfree: { label: "Ink Free", css: '"Ink Free", "Segoe Print", cursive', scale: 1.05 },
  impact: { label: "Impact", css: 'Impact, "Arial Black", sans-serif', scale: 1.05 },
  gabriola: { label: "Gabriola", css: 'Gabriola, "Segoe Script", serif', scale: 1.35 },
  script: { label: "Segoe Script", css: '"Segoe Script", cursive', scale: 0.85 },
  grotesk: { label: "Space Grotesk", css: '"Space Grotesk Variable", sans-serif', scale: 1 },
  mono: { label: "JetBrains Mono", css: '"JetBrains Mono Variable", monospace', scale: 0.85 },
} as const;
export type FontId = keyof typeof FONTS;

const BACKS = {
  cover: { label: "Song cover", css: null },
  black: { label: "Black", css: "#000000" },
  midnight: { label: "Midnight", css: "radial-gradient(circle at 30% 20%, #1e1b4b 0%, #020617 70%)" },
  aurora: { label: "Aurora", css: "radial-gradient(circle at 20% 30%, #0f766e 0%, transparent 55%), radial-gradient(circle at 80% 70%, #7c3aed 0%, transparent 55%), #030712" },
  sunset: { label: "Sunset", css: "linear-gradient(135deg, #7c2d12 0%, #be185d 50%, #312e81 100%)" },
  custom: { label: "My colour", css: null },
} as const;
type BackId = keyof typeof BACKS;

const MOTIONS = { rise: "Rise", pop: "Pop", wave: "Wave", type: "Type" } as const;
type Motion = keyof typeof MOTIONS;

export interface Look {
  back: BackId;
  color: string;
  font: FontId;
  size: number;
  motion: Motion;
}
const LOOK_KEY = "orbit.lyrics.look";
export const DEFAULT_LOOK: Look = { back: "cover", color: "#1e293b", font: "michroma", size: 1, motion: "rise" };
function loadLook(): Look {
  try {
    const v = JSON.parse(localStorage.getItem(LOOK_KEY) ?? "null") as Partial<Look> | null;
    if (!v) return DEFAULT_LOOK;
    return {
      back: v.back && v.back in BACKS ? v.back : DEFAULT_LOOK.back,
      color: typeof v.color === "string" && /^#[0-9a-f]{6}$/i.test(v.color) ? v.color : DEFAULT_LOOK.color,
      font: v.font && v.font in FONTS ? v.font : DEFAULT_LOOK.font,
      size: typeof v.size === "number" && v.size >= 0.6 && v.size <= 1.8 ? v.size : 1,
      motion: v.motion && v.motion in MOTIONS ? v.motion : DEFAULT_LOOK.motion,
    };
  } catch {
    return DEFAULT_LOOK;
  }
}

// ------------------------------------------------------------ helpers

/** Song position now, extrapolated from the last report while playing. */
function positionOf(s: MediaSession, now: number) {
  let pos = s.positionSec;
  if (pos != null && s.status === "playing" && s.positionAt) pos += Math.max(0, (now - Date.parse(s.positionAt)) / 1000);
  return pos;
}

/** Re-render every animation frame (smooth fill) while mounted. */
function useFrame() {
  const [t, setT] = useState(Date.now());
  useEffect(() => {
    let raf = 0;
    const loop = () => {
      setT(Date.now());
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, []);
  return t;
}

const mmss = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
const norm = (s: string) => s.toLowerCase().replace(/\(.*?\)|\[.*?\]/g, "").replace(/[^a-z0-9]+/g, "");

/** The best cover we can get: Windows' own, then Spotify's (full size, if connected), then Deezer's (if on). */
function useCover(session: MediaSession) {
  const { get } = useSettings();
  const artistOnline = get<boolean>("media.artistOnline", false);
  const [cover, setCover] = useState<string | null>(session.artwork);
  useEffect(() => {
    let live = true;
    setCover(session.artwork);
    void (async () => {
      try {
        const st = await api.spotifyStatus();
        if (st.connected) {
          const c = await api.spotifyCover();
          if (live && c?.image && norm(c.title) && norm(session.title).includes(norm(c.title).slice(0, 12))) return setCover(c.image);
        }
      } catch {
        /* not connected or nothing playing there */
      }
      if (session.artwork || !artistOnline) return;
      try {
        const a = await api.artwork({ title: session.title, artist: session.artist });
        if (live && a.cover) setCover(a.cover);
      } catch {
        /* offline */
      }
    })();
    return () => {
      live = false;
    };
  }, [session.title, session.artist, session.artwork, artistOnline]);
  return cover;
}

/**
 * One line, word by word: each word enters with the motion style (staggered), words already sung are
 * bright, the word being sung is partly filled, glows and grows a little, words to come are dim.
 */
function Line({ text, fill, motion, glow }: { text: string; fill: number; motion: Motion; glow: string }) {
  const words = text.split(/\s+/).filter(Boolean);
  const total = words.reduce((n, w) => n + w.length, 0) || 1;
  let done = 0;
  return (
    <>
      {words.map((w, i) => {
        const f = Math.max(0, Math.min(1, (fill * total - done) / w.length));
        done += w.length;
        const active = f > 0 && f < 1;
        return (
          <Fragment key={i}>
          <span className="inline-block" style={{ perspective: "600px" }}>
            <span
              className="inline-block transition-[transform,text-shadow] duration-200"
              style={{
                animation: `orbit-w-${motion} ${motion === "type" ? 0.35 : 0.6}s cubic-bezier(0.2, 0.8, 0.2, 1) ${i * (motion === "type" ? 0.09 : 0.07)}s both`,
                transform: active ? "scale(1.08) translateY(-0.04em)" : undefined,
              }}
            >
              <span
                style={{
                  backgroundImage: `linear-gradient(90deg, #ffffff ${f * 100}%, rgba(255,255,255,0.35) ${f * 100 + 0.01}%)`,
                  WebkitBackgroundClip: "text",
                  backgroundClip: "text",
                  color: "transparent",
                  filter: active || f >= 1 ? `drop-shadow(0 0 ${active ? 18 : 6}px ${glow})` : undefined,
                }}
              >
                {w}
              </span>
            </span>
          </span>
          {/* The space sits outside the animated boxes, or it collapses. */}
          {i < words.length - 1 ? " " : ""}
          </Fragment>
        );
      })}
    </>
  );
}

export function LyricsStage({ session, lines, plain, source, offset, setOffset }: Props) {
  const now = useFrame();
  const root = useRef<HTMLDivElement>(null);
  const [full, setFull] = useState(false);
  const [busy, setBusy] = useState(false);
  const [look, setLookState] = useState<Look>(loadLook);
  const [panel, setPanel] = useState(false);
  const cover = useCover(session);
  const setLook = (p: Partial<Look>) =>
    setLookState((l) => {
      const n = { ...l, ...p };
      localStorage.setItem(LOOK_KEY, JSON.stringify(n));
      return n;
    });

  useEffect(() => {
    const fs = () => setFull(document.fullscreenElement === root.current);
    document.addEventListener("fullscreenchange", fs);
    return () => {
      document.removeEventListener("fullscreenchange", fs);
      if (document.fullscreenElement === root.current) void document.exitFullscreen().catch(() => {});
    };
  }, []);
  const toggleFull = () => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void root.current?.requestFullscreen().catch(() => {});
  };
  const playPause = async () => {
    setBusy(true);
    try {
      await api.mediaControl(session.appId, "play_pause");
    } catch {
      /* the app may not accept it right now */
    } finally {
      setBusy(false);
    }
  };

  const pos = positionOf(session, now);
  const at = pos != null ? pos + offset : null;
  const cur = lines && at != null ? lineAt(lines, at) : -1;
  const line = lines && cur >= 0 ? lines[cur] : null;
  const nextT = lines && cur + 1 < lines.length ? lines[cur + 1].t : (session.durationSec ?? (line ? line.t + 5 : 0));
  const fill = line && at != null ? Math.max(0, Math.min(1, (at - line.t) / Math.max(0.5, Math.min(nextT - line.t, 12) * 0.9))) : 0;
  const first = lines?.[0];
  const waiting = lines && cur < 0 && first && at != null ? Math.max(0, first.t - at) : null;
  const progress = pos != null && session.durationSec ? Math.min(1, pos / session.durationSec) : null;
  const playing = session.status === "playing";

  // The line that just finished flies out while the new one comes in.
  const [outgoing, setOutgoing] = useState<{ key: number; text: string } | null>(null);
  const prev = useRef<{ cur: number; text: string }>({ cur: -1, text: "" });
  useEffect(() => {
    if (prev.current.cur !== cur && prev.current.text) {
      setOutgoing({ key: prev.current.cur, text: prev.current.text });
      const t = window.setTimeout(() => setOutgoing(null), 500);
      prev.current = { cur, text: line?.text ?? "" };
      return () => window.clearTimeout(t);
    }
    prev.current = { cur, text: line?.text ?? "" };
  }, [cur, line?.text]);

  const font = FONTS[look.font];
  const back = look.back === "custom" ? look.color : look.back === "cover" ? null : BACKS[look.back].css;
  const showCover = look.back === "cover" && cover;
  const text = waiting != null ? (waiting > 1 ? `♪  ${Math.ceil(waiting)}` : "♪") : line?.text || "♪";
  const size = `${(5.6 * look.size * font.scale).toFixed(2)}cqw`;

  return (
    <div
      ref={root}
      className={cx("group relative w-full overflow-hidden bg-black text-white [container-type:inline-size]", full ? "h-full" : "aspect-video rounded-xl")}
      role="region"
      aria-label="Lyrics player"
    >
      {/* Picture: the cover, huge and blurred and drifting; or the chosen colour. */}
      {showCover ? (
        <img src={cover!} alt="" className="pointer-events-none absolute inset-0 size-full object-cover opacity-60 blur-3xl saturate-150" style={{ animation: "orbit-drift 40s ease-in-out infinite" }} />
      ) : (
        <div className="pointer-events-none absolute inset-0" style={{ background: back ?? BACKS.aurora.css, animation: look.back === "cover" ? "orbit-drift 40s ease-in-out infinite" : undefined }} />
      )}
      <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_center,rgba(0,0,0,0.15)_0%,rgba(0,0,0,0.65)_100%)]" />

      {/* One line at a time */}
      {lines ? (
        <div className="absolute inset-0 grid place-items-center px-[7cqw] pb-[4cqw] text-center" style={{ fontFamily: font.css }}>
          {outgoing && (
            <p
              key={`out-${outgoing.key}`}
              className="absolute inset-x-[7cqw] top-1/2 -translate-y-1/2 leading-[1.15] font-bold [text-wrap:balance]"
              style={{ fontSize: size, animation: "orbit-line-out 0.45s ease-in both", color: "rgba(255,255,255,0.9)" }}
              aria-hidden
            >
              {outgoing.text}
            </p>
          )}
          <p key={`l-${cur}`} className="relative leading-[1.15] font-bold [text-wrap:balance]" style={{ fontSize: size, filter: "drop-shadow(0 4px 24px rgba(0,0,0,0.45))" }}>
            <Line text={text} fill={waiting != null ? 0 : fill} motion={look.motion} glow="rgba(52, 211, 153, 0.85)" />
          </p>
        </div>
      ) : (
        <div className="absolute inset-0 overflow-y-auto px-[8cqw] pt-[9cqw] pb-[10cqw] text-center" style={{ fontFamily: font.css }}>
          <p className="leading-relaxed font-semibold whitespace-pre-line text-white/90" style={{ fontSize: `${(2.8 * look.size * font.scale).toFixed(2)}cqw` }}>
            {plain}
          </p>
        </div>
      )}

      {/* Top bar: title, like a video's */}
      <div className="pointer-events-none absolute inset-x-0 top-0 flex items-center gap-3 bg-gradient-to-b from-black/70 to-transparent px-4 pt-3 pb-8">
        {cover && <img src={cover} alt="" className="size-9 rounded-md object-cover" />}
        <div className="min-w-0">
          <div className="truncate text-sm font-semibold">{session.title}</div>
          <div className="truncate text-xs text-white/65">{session.artist}</div>
        </div>
      </div>

      {/* Customise */}
      {panel && (
        <div className="absolute top-3 right-3 z-20 max-h-[calc(100%-24px)] w-64 space-y-3 overflow-y-auto rounded-xl border border-white/10 bg-black/80 p-4 text-xs text-white/80 shadow-2xl backdrop-blur-md">
          <div className="flex items-center">
            <span className="flex-1 text-sm font-semibold text-white">Customise</span>
            <button className="grid size-7 place-items-center rounded-full hover:bg-white/10" onClick={() => setPanel(false)} aria-label="Close">
              <X className="size-4" />
            </button>
          </div>
          <div>
            <div className="mb-1.5">Background</div>
            <div className="flex flex-wrap gap-1.5">
              {(Object.keys(BACKS) as BackId[]).map((b) => (
                <button
                  key={b}
                  onClick={() => setLook({ back: b })}
                  title={BACKS[b].label}
                  aria-label={BACKS[b].label}
                  className={cx("size-8 rounded-lg border-2", look.back === b ? "border-white" : "border-white/15")}
                  style={{ background: b === "cover" ? (cover ? `center / cover url(${cover})` : "#334155") : b === "custom" ? look.color : (BACKS[b].css ?? undefined) }}
                />
              ))}
              <label className="flex items-center gap-1.5 pl-1" title="Pick your colour">
                <input type="color" value={look.color} onChange={(e) => setLook({ back: "custom", color: e.target.value })} className="size-8 cursor-pointer rounded border-0 bg-transparent p-0" aria-label="My colour" />
              </label>
            </div>
          </div>
          <label className="block">
            <div className="mb-1.5">Font</div>
            <select value={look.font} onChange={(e) => setLook({ font: e.target.value as FontId })} className="h-8 w-full rounded-lg border border-white/15 bg-black/60 px-2 text-white">
              {(Object.keys(FONTS) as FontId[]).map((f) => (
                <option key={f} value={f} style={{ fontFamily: FONTS[f].css }}>
                  {FONTS[f].label}
                </option>
              ))}
            </select>
          </label>
          <label className="block">
            <div className="mb-1.5 flex justify-between">
              <span>Size</span>
              <span className="tabular">{Math.round(look.size * 100)}%</span>
            </div>
            <input type="range" min={0.6} max={1.8} step={0.05} value={look.size} onChange={(e) => setLook({ size: Number(e.target.value) })} className="w-full accent-[var(--color-accent)]" />
          </label>
          <div>
            <div className="mb-1.5">Motion</div>
            <div className="grid grid-cols-4 gap-1">
              {(Object.keys(MOTIONS) as Motion[]).map((m) => (
                <button key={m} onClick={() => setLook({ motion: m })} className={cx("h-7 rounded-md", look.motion === m ? "bg-white text-black" : "bg-white/10 hover:bg-white/20")}>
                  {MOTIONS[m]}
                </button>
              ))}
            </div>
          </div>
          <button className="text-white/50 underline-offset-2 hover:text-white hover:underline" onClick={() => setLook(DEFAULT_LOOK)}>
            Reset
          </button>
        </div>
      )}

      {/* Bottom controls: always shown while paused, otherwise on hover */}
      <div
        className={cx(
          "absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/80 via-black/40 to-transparent px-4 pt-10 pb-2.5 transition-opacity duration-200",
          playing && !busy && !panel ? "opacity-0 group-hover:opacity-100 focus-within:opacity-100" : "opacity-100",
        )}
      >
        <div className="relative mb-2 h-1 rounded-full bg-white/25 transition-[height] group-hover:h-1.5">
          {progress != null && (
            <>
              <div className="h-full rounded-full bg-accent" style={{ width: `${progress * 100}%` }} />
              <div className="absolute top-1/2 size-3 -translate-x-1/2 -translate-y-1/2 scale-0 rounded-full bg-accent transition-transform group-hover:scale-100" style={{ left: `${progress * 100}%` }} />
            </>
          )}
        </div>
        <div className="flex items-center gap-2 text-xs text-white/85">
          <button className="grid size-8 place-items-center rounded-full hover:bg-white/15 disabled:opacity-50" onClick={() => void playPause()} disabled={busy} aria-label={playing ? "Pause" : "Play"} title={playing ? "Pause" : "Play"}>
            {playing ? <Pause className="size-4" /> : <Play className="size-4" />}
          </button>
          <span className="tabular">
            {pos != null ? mmss(pos) : "–:––"}
            {session.durationSec ? ` / ${mmss(session.durationSec)}` : ""}
          </span>
          <span className="ml-auto truncate text-white/45">{source ? `Lyrics: ${source}` : ""}</span>
          {lines && (
            <div className="flex items-center rounded-full bg-white/10" title="Move the lyrics earlier or later">
              <button className="grid size-7 place-items-center rounded-full hover:bg-white/15" onClick={() => setOffset((o) => o - 0.5)} aria-label="Lyrics earlier">
                <Minus className="size-3.5" />
              </button>
              <span className="tabular w-11 text-center">
                {offset > 0 ? "+" : ""}
                {offset.toFixed(1)}s
              </span>
              <button className="grid size-7 place-items-center rounded-full hover:bg-white/15" onClick={() => setOffset((o) => o + 0.5)} aria-label="Lyrics later">
                <Plus className="size-3.5" />
              </button>
            </div>
          )}
          <button className={cx("grid size-8 place-items-center rounded-full hover:bg-white/15", panel && "bg-white/20")} onClick={() => setPanel((v) => !v)} title="Customise: background, font, size, motion" aria-label="Customise">
            <Palette className="size-4" />
          </button>
          <button className="grid size-8 place-items-center rounded-full hover:bg-white/15" onClick={toggleFull} title={full ? "Exit full screen" : "Full screen"} aria-label={full ? "Exit full screen" : "Full screen"}>
            {full ? <Minimize className="size-4" /> : <Maximize className="size-4" />}
          </button>
        </div>
      </div>
    </div>
  );
}
