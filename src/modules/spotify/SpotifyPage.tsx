// Spotify in ORBIT: your playlists, liked songs, recent plays and search, with a player bar that
// controls a Spotify device (this PC's Spotify app running minimised, or your phone). Spotify plays
// the audio; ORBIT is the remote. Content and artwork are from Spotify.
import { Check, Clock3, Copy, ExternalLink, Heart, ListMusic, LogOut, Monitor, Music2, Pause, Play, Plus, Repeat, Repeat1, Search, Shuffle, SkipBack, SkipForward, Smartphone, Speaker, Volume2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useSettings } from "@/app-shell/settings";
import { api } from "@/shared/api";
import { useAsync, useTick } from "@/shared/hooks";
import { useToast } from "@/shared/overlays";
import { Page } from "@/shared/Page";
import type { SpPlayer, SpTrack } from "@/shared/types";
import { Badge, Button, Card, EmptyState, ErrorState, LoadingBlock, PageHeader, Select, TextInput, cx } from "@/shared/ui";

const mmss = (ms: number) => `${Math.floor(ms / 60000)}:${String(Math.floor((ms % 60000) / 1000)).padStart(2, "0")}`;
const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

export default function SpotifyPage() {
  const st = useAsync(() => api.spotifyStatus(), []);
  return (
    <Page>
      <PageHeader icon={Music2} title="Spotify" description="Your music, played by Spotify, controlled from ORBIT." />
      {st.error && !st.data ? <ErrorState error={st.error} onRetry={st.reload} /> : !st.data ? <LoadingBlock /> : !st.data.connected ? <Setup s={st.data} onDone={st.reload} /> : <Player onLogout={st.reload} />}
    </Page>
  );
}

function Setup({ s, onDone }: { s: { clientId: string; redirectUri: string }; onDone: () => void }) {
  const toast = useToast();
  const { set } = useSettings();
  const [id, setId] = useState(s.clientId);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const valid = /^[0-9a-f]{32}$/i.test(id.trim());
  const connect = async () => {
    setBusy(true);
    try {
      if (id.trim() !== s.clientId) await set("spotify.clientId", id.trim());
      await api.spotifyLogin();
      toast("success", "Connected to Spotify");
      onDone();
    } catch (e) {
      toast("error", errText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card className="max-w-3xl p-6">
      <h2 className="font-display text-lg font-semibold text-fg">Connect your Spotify account</h2>
      <p className="mt-1 text-[13px] text-fg-muted">One-time setup. Spotify requires each app to have its own Client ID; this keeps the connection yours.</p>
      <ol className="mt-5 space-y-4 text-[13px] text-fg">
        <li className="flex gap-3">
          <span className="grid size-6 shrink-0 place-items-center rounded-full bg-accent/15 text-xs font-semibold text-accent">1</span>
          <div>
            Open the Spotify developer dashboard, sign in, and create an app (any name, e.g. "My ORBIT").
            <div className="mt-1.5">
              <Button size="sm" variant="ghost" icon={ExternalLink} onClick={() => void api.openExternal("https://developer.spotify.com/dashboard")}>
                developer.spotify.com/dashboard
              </Button>
            </div>
          </div>
        </li>
        <li className="flex gap-3">
          <span className="grid size-6 shrink-0 place-items-center rounded-full bg-accent/15 text-xs font-semibold text-accent">2</span>
          <div className="min-w-0">
            Add this Redirect URI and tick <b>Web API</b>:
            <div className="mt-1.5 flex items-center gap-2">
              <code className="selectable rounded-md border border-line bg-bg-sunken px-2 py-1 text-xs">{s.redirectUri}</code>
              <Button
                size="sm"
                variant="ghost"
                icon={copied ? Check : Copy}
                onClick={() => {
                  void navigator.clipboard.writeText(s.redirectUri);
                  setCopied(true);
                  setTimeout(() => setCopied(false), 1500);
                }}
              >
                {copied ? "Copied" : "Copy"}
              </Button>
            </div>
          </div>
        </li>
        <li className="flex gap-3">
          <span className="grid size-6 shrink-0 place-items-center rounded-full bg-accent/15 text-xs font-semibold text-accent">3</span>
          <div className="min-w-0 flex-1">
            Paste the app's <b>Client ID</b> (not the secret):
            <div className="mt-1.5 flex gap-2">
              <TextInput value={id} onChange={(e) => setId(e.target.value)} placeholder="32 letters and numbers" className="tabular w-80" aria-label="Client ID" spellCheck={false} />
              <Button variant="primary" busy={busy} disabled={!valid} onClick={() => void connect()}>
                {busy ? "Waiting for Spotify…" : "Connect"}
              </Button>
            </div>
            {busy && <p className="mt-1.5 text-xs text-fg-subtle">Finish signing in in your browser, then come back.</p>}
          </div>
        </li>
      </ol>
      <div className="mt-6 space-y-1 border-t border-line pt-4 text-xs text-fg-subtle">
        <p>Spotify's own page signs you in; ORBIT never sees your password. The sign-in is stored encrypted for your Windows account only.</p>
        <p>Spotify plays the audio (on this PC's Spotify app, kept minimised, or your phone). Controlling playback needs Spotify Premium. Since February 2026 Spotify developer apps need the app owner to have Premium, and work for up to 5 accounts you add under Users in the dashboard.</p>
      </div>
    </Card>
  );
}

type View = { kind: "recent" } | { kind: "liked" } | { kind: "search"; q: string } | { kind: "playlist"; id: string; uri: string; name: string };

function Player({ onLogout }: { onLogout: () => void }) {
  const toast = useToast();
  const me = useAsync(() => api.spotifyMe(), []);
  const lists = useAsync(() => api.spotifyPlaylists(), []);
  const [view, setView] = useState<View>({ kind: "recent" });
  const [q, setQ] = useState("");
  const tracks = useAsync<SpTrack[]>(
    () => (view.kind === "recent" ? api.spotifyRecent() : view.kind === "liked" ? api.spotifyLiked() : view.kind === "search" ? api.spotifySearch(view.q) : api.spotifyPlaylist(view.id)),
    [JSON.stringify(view)],
  );
  const player = useAsync(() => api.spotifyPlayer(), [], 3000);
  const devices = useAsync(() => api.spotifyDevices(), [], 15_000);

  const act = async (f: () => Promise<unknown>) => {
    try {
      await f();
      window.setTimeout(() => void player.reload(), 350);
    } catch (e) {
      toast("error", errText(e));
    }
  };

  const playTrack = (i: number) => {
    const list = tracks.data ?? [];
    if (view.kind === "playlist") return act(() => api.spotifyDo({ op: "play", contextUri: view.uri, offset: i }));
    // Recent, liked and search results play as a queue starting at the chosen song.
    return act(() => api.spotifyDo({ op: "play", uris: list.slice(i, i + 50).map((t) => t.uri) }));
  };

  const noDevice = devices.data && devices.data.length === 0;

  return (
    <div className="space-y-4">
      <div className="grid gap-4 lg:grid-cols-[260px_minmax(0,1fr)]">
        <Card className="h-fit p-2">
          <div className="flex items-center gap-2 px-2 py-2">
            {me.data?.image ? <img src={me.data.image} alt="" className="size-8 rounded-full object-cover" /> : <span className="grid size-8 place-items-center rounded-full bg-panel-2 text-xs">{me.data?.name?.[0] ?? "?"}</span>}
            <div className="min-w-0 flex-1">
              <div className="truncate text-[13px] font-medium text-fg">{me.data?.name ?? "…"}</div>
              {me.data && me.data.premium != null && <div className="text-[11px] text-fg-subtle">{me.data.premium ? "Premium" : "Free: browsing only"}</div>}
            </div>
            <button
              className="grid size-7 place-items-center rounded-md text-fg-subtle hover:bg-panel-2 hover:text-fg"
              title="Disconnect Spotify"
              aria-label="Disconnect Spotify"
              onClick={() => void api.spotifyLogout().then(onLogout)}
            >
              <LogOut className="size-3.5" />
            </button>
          </div>
          <form
            className="relative px-2 pb-2"
            onSubmit={(e) => {
              e.preventDefault();
              if (q.trim()) setView({ kind: "search", q: q.trim() });
            }}
          >
            <Search className="pointer-events-none absolute top-2.5 left-4.5 size-3.5 text-fg-subtle" />
            <TextInput value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search songs" className="w-full pl-8" aria-label="Search Spotify" />
          </form>
          <Nav active={view.kind === "recent"} icon={Clock3} label="Recently played" onClick={() => setView({ kind: "recent" })} />
          <Nav active={view.kind === "liked"} icon={Heart} label="Liked songs" onClick={() => setView({ kind: "liked" })} />
          <div className="mt-2 px-3 pb-1 text-[11px] font-medium tracking-wide text-fg-subtle uppercase">Playlists</div>
          <div className="max-h-[50vh] overflow-y-auto">
            {(lists.data ?? []).map((p) => (
              <button
                key={p.id}
                onClick={() => setView({ kind: "playlist", id: p.id, uri: p.uri, name: p.name })}
                className={cx("flex w-full items-center gap-2.5 rounded-lg px-2 py-1.5 text-left hover:bg-panel-2", view.kind === "playlist" && view.id === p.id && "bg-panel-2")}
              >
                {p.image ? <img src={p.image} alt="" className="size-8 rounded object-cover" /> : <span className="grid size-8 place-items-center rounded bg-bg-sunken"><ListMusic className="size-4 text-fg-subtle" /></span>}
                <span className="min-w-0">
                  <span className="block truncate text-[13px] text-fg">{p.name}</span>
                  <span className="block text-[11px] text-fg-subtle">{p.count != null ? `${p.count} songs` : p.owner}</span>
                </span>
              </button>
            ))}
            {lists.error && <p className="px-2 py-2 text-xs text-critical">{lists.error.message}</p>}
          </div>
        </Card>

        <Card className="min-w-0">
          <div className="flex items-center gap-3 border-b border-line px-5 py-4">
            <h2 className="min-w-0 flex-1 truncate font-display text-lg font-semibold text-fg">
              {view.kind === "recent" ? "Recently played" : view.kind === "liked" ? "Liked songs" : view.kind === "search" ? `Results for “${view.q}”` : view.name}
            </h2>
            {view.kind === "playlist" && (
              <Button size="sm" variant="primary" icon={Play} onClick={() => void act(() => api.spotifyDo({ op: "play", contextUri: view.uri }))}>
                Play
              </Button>
            )}
          </div>
          {noDevice && (
            <div className="flex flex-wrap items-center gap-3 border-b border-line bg-medium/10 px-5 py-3 text-[13px] text-fg">
              <span className="flex-1">No Spotify device is on. Start Spotify on this PC (it stays minimised) or open it on your phone.</span>
              <Button size="sm" icon={Monitor} onClick={() => void api.spotifyStartApp().then(() => window.setTimeout(() => void devices.reload(), 4000))}>
                Start Spotify on this PC
              </Button>
            </div>
          )}
          {tracks.error ? (
            <div className="p-5">
              <ErrorState error={tracks.error} onRetry={tracks.reload} compact />
            </div>
          ) : !tracks.data ? (
            <LoadingBlock rows={6} />
          ) : !tracks.data.length ? (
            <EmptyState icon={Music2} title="Nothing here" body="Try another search or playlist." />
          ) : (
            <ul className="divide-y divide-line">
              {tracks.data.map((t, i) => {
                const current = player.data?.track?.id === t.id;
                return (
                  <li key={`${t.id}-${i}`} className={cx("group flex items-center gap-3 px-4 py-2 hover:bg-panel-2", current && "bg-accent/5")}>
                    <button className="relative size-10 shrink-0 overflow-hidden rounded" onClick={() => void playTrack(i)} aria-label={`Play ${t.name}`}>
                      {t.image ? <img src={t.image} alt="" className="size-full object-cover" /> : <span className="grid size-full place-items-center bg-bg-sunken"><Music2 className="size-4 text-fg-subtle" /></span>}
                      <span className="absolute inset-0 grid place-items-center bg-black/50 opacity-0 group-hover:opacity-100">
                        <Play className="size-4 text-white" />
                      </span>
                    </button>
                    <div className="min-w-0 flex-1">
                      <div className={cx("truncate text-[13px]", current ? "font-semibold text-accent" : "text-fg")}>{t.name}</div>
                      <div className="truncate text-xs text-fg-muted">
                        {t.artists}
                        {t.album && <span className="text-fg-subtle"> · {t.album}</span>}
                      </div>
                    </div>
                    <button
                      className="grid size-7 place-items-center rounded-md text-fg-subtle opacity-0 group-hover:opacity-100 hover:bg-panel hover:text-fg"
                      title="Add to queue"
                      aria-label={`Add ${t.name} to queue`}
                      onClick={() => void act(() => api.spotifyDo({ op: "queue", uri: t.uri })).then(() => toast("success", `Queued ${t.name}`))}
                    >
                      <Plus className="size-4" />
                    </button>
                    <span className="tabular w-12 text-right text-xs text-fg-subtle">{mmss(t.durationMs)}</span>
                  </li>
                );
              })}
            </ul>
          )}
        </Card>
      </div>
      <p className="text-[11px] text-fg-subtle">Content and artwork from Spotify.</p>
      <PlayerBar p={player.data ?? null} devices={devices.data ?? []} act={act} />
    </div>
  );
}

function Nav({ active, icon: Icon, label, onClick }: { active: boolean; icon: typeof Heart; label: string; onClick: () => void }) {
  return (
    <button onClick={onClick} className={cx("flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-[13px]", active ? "bg-panel-2 font-medium text-fg" : "text-fg-muted hover:bg-panel-2 hover:text-fg")}>
      <Icon className="size-4" />
      {label}
    </button>
  );
}

function PlayerBar({ p, devices, act }: { p: SpPlayer | null; devices: { id: string; name: string; type: string; active: boolean }[]; act: (f: () => Promise<unknown>) => Promise<void> }) {
  const now = useTick(500);
  const [vol, setVol] = useState<number | null>(null);
  const volTimer = useRef(0);
  useEffect(() => setVol(p?.device?.volume ?? null), [p?.device?.volume]);
  const t = p?.track;
  const pos = p && t ? Math.min(t.durationMs, p.progressMs + (p.playing ? now - p.at : 0)) : 0;
  const DevIcon = (type: string) => (/phone/i.test(type) ? Smartphone : /computer/i.test(type) ? Monitor : Speaker);
  return (
    <div className="sticky bottom-0 z-30 -mx-7 border-t border-line bg-panel/95 backdrop-blur-md">
      <div className="flex items-center gap-4 px-5 py-3">
        <div className="flex w-72 min-w-0 items-center gap-3">
          {t?.image ? <img src={t.image} alt="" className="size-12 rounded-md object-cover" /> : <span className="grid size-12 place-items-center rounded-md bg-bg-sunken"><Music2 className="size-5 text-fg-subtle" /></span>}
          <div className="min-w-0">
            <div className="truncate text-[13px] font-medium text-fg">{t?.name ?? "Nothing playing"}</div>
            <div className="truncate text-xs text-fg-muted">{t?.artists ?? (p?.device ? `On ${p.device.name}` : "Pick a song")}</div>
          </div>
        </div>
        <div className="flex min-w-0 flex-1 flex-col items-center gap-1">
          <div className="flex items-center gap-2">
            <button className={cx("grid size-8 place-items-center rounded-full hover:bg-panel-2", p?.shuffle ? "text-accent" : "text-fg-muted")} onClick={() => void act(() => api.spotifyDo({ op: "shuffle", on: !p?.shuffle }))} aria-label="Shuffle" title="Shuffle">
              <Shuffle className="size-4" />
            </button>
            <button className="grid size-8 place-items-center rounded-full text-fg hover:bg-panel-2" onClick={() => void act(() => api.spotifyDo({ op: "previous" }))} aria-label="Previous">
              <SkipBack className="size-4" />
            </button>
            <button className="grid size-10 place-items-center rounded-full bg-fg text-bg hover:scale-105" onClick={() => void act(() => api.spotifyDo({ op: p?.playing ? "pause" : "play" }))} aria-label={p?.playing ? "Pause" : "Play"}>
              {p?.playing ? <Pause className="size-5" /> : <Play className="size-5" />}
            </button>
            <button className="grid size-8 place-items-center rounded-full text-fg hover:bg-panel-2" onClick={() => void act(() => api.spotifyDo({ op: "next" }))} aria-label="Next">
              <SkipForward className="size-4" />
            </button>
            <button
              className={cx("grid size-8 place-items-center rounded-full hover:bg-panel-2", p?.repeat && p.repeat !== "off" ? "text-accent" : "text-fg-muted")}
              onClick={() => void act(() => api.spotifyDo({ op: "repeat", mode: p?.repeat === "off" ? "context" : p?.repeat === "context" ? "track" : "off" }))}
              aria-label="Repeat"
              title="Repeat"
            >
              {p?.repeat === "track" ? <Repeat1 className="size-4" /> : <Repeat className="size-4" />}
            </button>
          </div>
          <div className="flex w-full max-w-xl items-center gap-2 text-[11px] text-fg-subtle">
            <span className="tabular w-10 text-right">{mmss(pos)}</span>
            <input
              type="range"
              min={0}
              max={t?.durationMs ?? 0}
              value={pos}
              disabled={!t}
              onChange={(e) => void act(() => api.spotifyDo({ op: "seek", ms: Math.round(Number(e.target.value)) }))}
              className="min-w-0 flex-1 accent-[var(--color-accent)]"
              aria-label="Position"
            />
            <span className="tabular w-10">{t ? mmss(t.durationMs) : "0:00"}</span>
          </div>
        </div>
        <div className="flex w-72 items-center justify-end gap-2">
          {devices.length > 0 && (
            <Select
              label="Device"
              hideLabel
              value={devices.find((d) => d.active)?.id ?? ""}
              onChange={(e) => e.target.value && void act(() => api.spotifyDo({ op: "transfer", deviceId: e.target.value }))}
              className="w-40"
            >
              {!devices.some((d) => d.active) && <option value="">Choose a device</option>}
              {devices.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </Select>
          )}
          {p?.device && (() => {
            const Icon = DevIcon(devices.find((d) => d.active)?.type ?? "");
            return <Icon className="size-4 text-fg-subtle" aria-hidden />;
          })()}
          <Volume2 className="size-4 text-fg-subtle" aria-hidden />
          <input
            type="range"
            min={0}
            max={100}
            value={vol ?? 0}
            disabled={vol == null}
            onChange={(e) => {
              const v = Number(e.target.value);
              setVol(v);
              window.clearTimeout(volTimer.current);
              volTimer.current = window.setTimeout(() => void act(() => api.spotifyDo({ op: "volume", pct: v })), 250);
            }}
            className="w-24 accent-[var(--color-accent)]"
            aria-label="Volume"
          />
          {p?.device && <Badge>{p.device.name}</Badge>}
        </div>
      </div>
    </div>
  );
}
