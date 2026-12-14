import { Camera, Eye, MapPin, Mic, ShieldCheck, ShieldOff } from "lucide-react";
import { useMemo, useState } from "react";
import { AppIcon } from "@/shared/AppIcon";
import { api } from "@/shared/api";
import { formatDateTime, formatDuration, relativeTime } from "@/shared/format";
import { useAsync, useEvent } from "@/shared/hooks";
import { Page } from "@/shared/Page";
import type { AccessRecord, ActivityEvent, PrivacyCapability } from "@/shared/types";
import { Badge, Card, CardHeader, cx, EmptyState, ErrorState, LoadingBlock, PageHeader, Provenance, Stat, Tabs } from "@/shared/ui";

const CAP: Record<PrivacyCapability, { label: string; icon: typeof Camera; color: string }> = {
  webcam: { label: "Camera", icon: Camera, color: "var(--orbit-critical)" },
  microphone: { label: "Microphone", icon: Mic, color: "var(--orbit-high)" },
  location: { label: "Location", icon: MapPin, color: "var(--orbit-info)" },
};

const capOfKind = (kind: string): PrivacyCapability | null => (kind.includes("webcam") ? "webcam" : kind.includes("microphone") ? "microphone" : kind.includes("location") ? "location" : null);

/** 24-hour strip for one day: a bar per session, from Activity History (ORBIT's own record). */
function DayStrip({ events, day }: { events: ActivityEvent[]; day: Date }) {
  const start = new Date(day.getFullYear(), day.getMonth(), day.getDate()).getTime();
  const marks = events
    .map((e) => {
      const cap = capOfKind(e.kind);
      const m = /(\d+) (min|s),/.exec(e.detail ?? "");
      const secs = m ? Number(m[1]) * (m[2] === "min" ? 60 : 1) : 60;
      const end = Date.parse(e.ts);
      return cap ? { cap, from: end - secs * 1000, to: end, e } : null;
    })
    .filter((x): x is NonNullable<typeof x> => !!x && x.to >= start && x.from < start + 86400_000);
  return (
    <div className="relative h-8 rounded-md border border-line bg-bg-sunken">
      {[6, 12, 18].map((h) => (
        <div key={h} className="absolute inset-y-0 border-l border-line/70" style={{ left: `${(h / 24) * 100}%` }} />
      ))}
      {marks.map((m, i) => {
        const l = Math.max(0, (m.from - start) / 864e5) * 100;
        const w = Math.max(0.35, ((m.to - m.from) / 864e5) * 100);
        return (
          <div
            key={i}
            title={`${m.e.title} · ${new Date(m.from).toLocaleTimeString()}–${new Date(m.to).toLocaleTimeString()}`}
            className="absolute rounded-sm"
            style={{ left: `${l}%`, width: `${w}%`, top: m.cap === "webcam" ? 3 : m.cap === "microphone" ? 12 : 21, height: 6, background: CAP[m.cap].color, boxShadow: `0 0 6px ${CAP[m.cap].color}` }}
          />
        );
      })}
    </div>
  );
}

export default function PrivacyPage() {
  const st = useAsync(() => api.privacyAccess(), [], 10_000);
  const hist = useAsync(() => api.activity({ module: "privacy", limit: 500 }), []);
  useEvent<ActivityEvent>("activity://new", (e) => e.module === "privacy" && void hist.reload());
  const [cap, setCap] = useState<"all" | PrivacyCapability>("all");
  const records = (st.data?.records ?? []).filter((r) => (cap === "all" || r.capability === cap) && r.lastStart);
  const live = (st.data?.records ?? []).filter((r) => r.inUse);
  const days = useMemo(() => Array.from({ length: 7 }, (_, i) => new Date(Date.now() - i * 86400_000)), []);
  const evs = (hist.data ?? []).filter((e) => cap === "all" || capOfKind(e.kind) === cap);
  const week = (c: PrivacyCapability) => new Set((st.data?.records ?? []).filter((r) => r.capability === c && r.lastStart && Date.now() - Date.parse(r.lastStart) < 7 * 864e5).map((r) => r.app)).size;

  return (
    <Page>
      <PageHeader
        icon={Eye}
        title="Privacy"
        description="Camera, microphone and location use."
        meta={
          <>
            <Provenance kind="reported" />
            {st.data && <span>Updated {relativeTime(st.data.observedAt)}</span>}
          </>
        }
      />
      {live.length > 0 && (
        <div className="mb-4 flex flex-wrap gap-2">
          {live.map((r) => {
            const C = CAP[r.capability];
            return (
              <div key={r.capability + r.app} className="flex items-center gap-2.5 rounded-lg border px-3 py-2 text-[13px]" style={{ borderColor: C.color, background: `color-mix(in srgb, ${C.color} 12%, transparent)` }}>
                <span className="relative flex size-2.5">
                  <span className="absolute inset-0 animate-ping rounded-full" style={{ background: C.color }} />
                  <span className="relative size-2.5 rounded-full" style={{ background: C.color }} />
                </span>
                <C.icon className="size-4" style={{ color: C.color }} aria-hidden />
                <b>{C.label}</b> in use by <b>{r.app}</b>
                {r.lastStart && <span className="text-fg-muted">since {new Date(r.lastStart).toLocaleTimeString()}</span>}
              </div>
            );
          })}
        </div>
      )}
      <div className="mb-4 grid grid-cols-3 gap-3">
        {(Object.keys(CAP) as PrivacyCapability[]).map((c) => (
          <Stat key={c} label={`${CAP[c].label}: apps this week`} value={st.data ? week(c) : "…"} icon={CAP[c].icon} tone={c === "webcam" ? "critical" : c === "microphone" ? "high" : "info"} sub={st.data?.globallyAllowed[c] === false ? "Turned off in Windows" : undefined} />
        ))}
      </div>

      <Card className="mb-4">
        <CardHeader title="Timeline, last 7 days" actions={<Tabs value={cap} onChange={setCap} tabs={[{ id: "all", label: "All" }, { id: "webcam", label: "Camera" }, { id: "microphone", label: "Microphone" }, { id: "location", label: "Location" }]} />} />
        <div className="space-y-1.5 px-5 pb-4">
          <div className="ml-24 flex justify-between text-[10px] text-fg-subtle">
            <span>00:00</span>
            <span>06:00</span>
            <span>12:00</span>
            <span>18:00</span>
            <span>24:00</span>
          </div>
          {days.map((d) => (
            <div key={d.toDateString()} className="flex items-center gap-3">
              <span className="w-21 shrink-0 text-xs text-fg-muted">{d.toDateString() === new Date().toDateString() ? "Today" : d.toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" })}</span>
              <div className="flex-1">
                <DayStrip events={evs} day={d} />
              </div>
            </div>
          ))}
          {hist.data && evs.length === 0 && <div className="pt-2 text-xs text-fg-subtle">No sessions yet.</div>}
        </div>
      </Card>

      <Card>
        <CardHeader title="Last use per app" />
        {st.error && !st.data ? (
          <ErrorState error={st.error} onRetry={st.reload} />
        ) : !st.data ? (
          <div className="px-5 pb-5">
            <LoadingBlock rows={5} />
          </div>
        ) : records.length === 0 ? (
          <EmptyState icon={ShieldCheck} title="No recorded use" />
        ) : (
          <ul className="divide-y divide-line/60 px-2 pb-2">
            {records.map((r) => (
              <AccessRow key={`${r.capability}|${r.path ?? r.app}`} r={r} />
            ))}
          </ul>
        )}
      </Card>
    </Page>
  );
}

function AccessRow({ r }: { r: AccessRecord }) {
  const C = CAP[r.capability];
  return (
    <li className="flex items-center gap-3 px-3 py-2.5">
      <C.icon className="size-4 shrink-0" style={{ color: C.color }} aria-label={C.label} />
      <AppIcon path={r.path} size={20} />
      <div className="min-w-0 flex-1">
        <div className="truncate text-[13px] font-medium">{r.app}</div>
        <div className="truncate text-xs text-fg-subtle">{r.path ?? (r.packaged ? "Microsoft Store app" : "")}</div>
      </div>
      {!r.allowed && <Badge tone="neutral" icon={ShieldOff}>Blocked now</Badge>}
      {r.inUse ? (
        <Badge tone="critical">In use now</Badge>
      ) : (
        <div className="text-right text-xs">
          <div className={cx("tabular", r.lastStart && Date.now() - Date.parse(r.lastStart) < 864e5 ? "text-fg" : "text-fg-muted")}>{r.lastStart ? relativeTime(r.lastStart) : "never"}</div>
          <div className="text-fg-subtle" title={r.lastStart ? formatDateTime(r.lastStart) : undefined}>
            {r.durationSecs != null ? `for ${formatDuration(r.durationSecs)}` : ""}
          </div>
        </div>
      )}
    </li>
  );
}
