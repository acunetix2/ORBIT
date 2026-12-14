import { BatteryCharging, Camera, Ear, FileBarChart, HardDrive, HeartPulse, Hourglass, Printer, ShieldCheck, Wifi } from "lucide-react";
import type { ReactNode } from "react";
import { useNav, type RouteId } from "@/app-shell/router";
import { api } from "@/shared/api";
import { formatBytes, formatDuration } from "@/shared/format";
import { useAsync } from "@/shared/hooks";
import { Page } from "@/shared/Page";
import { Button, Card, cx, PageHeader } from "@/shared/ui";
import { healthPercent } from "../battery-intelligence/health";

type Grade = { score: number | null; note: string };

export const letter = (s: number) => (s >= 90 ? "A" : s >= 80 ? "B" : s >= 70 ? "C" : s >= 60 ? "D" : "E");
const tone = (s: number | null) => (s == null ? "var(--orbit-fg-subtle)" : s >= 85 ? "var(--orbit-accent)" : s >= 70 ? "var(--orbit-info)" : s >= 55 ? "var(--orbit-medium)" : "var(--orbit-critical)");

function Tile({ icon: Icon, title, grade, value, route, children }: { icon: typeof ShieldCheck; title: string; grade: Grade; value: ReactNode; route: RouteId; children?: ReactNode }) {
  const { go } = useNav();
  const c = tone(grade.score);
  return (
    <Card className="group relative cursor-pointer overflow-hidden p-4 hover:border-line-strong" onClick={() => go(route)}>
      <div aria-hidden className="pointer-events-none absolute -top-10 -right-10 size-28 rounded-full opacity-25 blur-2xl" style={{ background: c }} />
      <div className="flex items-start gap-3">
        <Icon className="mt-0.5 size-5" style={{ color: c }} aria-hidden />
        <div className="min-w-0 flex-1">
          <div className="text-[13px] text-fg-muted">{title}</div>
          <div className="tabular font-display text-xl font-semibold">{value}</div>
        </div>
        <div className="grid size-11 place-items-center rounded-xl border font-display text-xl font-bold" style={{ borderColor: c, color: c, background: `color-mix(in srgb, ${c} 10%, transparent)` }}>
          {grade.score == null ? "–" : letter(grade.score)}
        </div>
      </div>
      <div className="mt-2 text-xs text-fg-subtle">{grade.note}</div>
      {children}
    </Card>
  );
}

/** A small bar chart of the last 7 days. */
function WeekBars({ days, color, fmt }: { days: { day: string; v: number }[]; color: string; fmt: (v: number) => string }) {
  const max = Math.max(1, ...days.map((d) => d.v));
  return (
    <div className="mt-3 flex h-16 items-end gap-1.5">
      {days.map((d) => (
        <div key={d.day} className="flex flex-1 flex-col items-center gap-1" title={`${d.day}: ${fmt(d.v)}`}>
          <div className="w-full rounded-t-sm" style={{ height: `${Math.max(3, (d.v / max) * 48)}px`, background: `linear-gradient(to top, color-mix(in srgb, ${color} 40%, transparent), ${color})` }} />
          <span className="text-[9px] text-fg-subtle">{new Date(d.day + "T12:00").toLocaleDateString(undefined, { weekday: "narrow" })}</span>
        </div>
      ))}
    </div>
  );
}

export default function ReportPage() {
  const st = useAsync(() => api.screenTime(), []);
  const bat = useAsync(() => api.battery(), []);
  const hr = useAsync(() => api.healthReport(), []);
  const vu = useAsync(() => api.vulnStatus(), []);
  const disks = useAsync(() => api.disks(), []);
  const ear = useAsync(() => api.hearingStatus(), []);
  const priv = useAsync(() => api.privacyAccess(), []);
  const flows = useAsync(() => api.networkFlows(), []);

  // Security: open critical/high vulnerabilities and suspicious connections.
  const vc = vu.data?.counts;
  const sus = flows.data?.counts.suspicious ?? 0;
  const security: Grade = !vu.data
    ? { score: null, note: "Loading…" }
    : !vu.data.enabled
      ? { score: Math.max(0, 85 - sus * 15), note: `Vulnerability matching is off, so only connections were checked. ${sus} suspicious connection${sus === 1 ? "" : "s"} now.` }
      : { score: Math.max(0, 100 - (vc!.critical * 20 + vc!.high * 8 + vc!.medium * 2 + vc!.exploited * 25 + sus * 15)), note: `${vc!.critical} critical, ${vc!.high} high vulnerabilities${vc!.exploited ? `, ${vc!.exploited} exploited` : ""}; ${sus} suspicious connection${sus === 1 ? "" : "s"}.` };

  const health: Grade = hr.data ? { score: hr.data.score, note: hr.data.factors.filter((f) => f.status !== "good").map((f) => f.label).slice(0, 3).join(", ") || "Cooling, memory and disks look fine." } : { score: null, note: "Loading…" };

  const b = bat.data?.batteries[0];
  const bh = b ? healthPercent(b) : null;
  const battery: Grade = bat.data && !b ? { score: null, note: "No battery in this PC." } : bh != null ? { score: Math.min(100, bh + 5), note: `Holds ${bh.toFixed(0)}% of its design capacity${b?.cycleCount ? ` after ${b.cycleCount} cycles` : ""}.` } : { score: null, note: "Loading…" };

  const c = disks.data?.find((d) => d.id === "C:");
  const freePct = c ? (c.freeBytes / c.sizeBytes) * 100 : null;
  const storage: Grade = freePct != null ? { score: Math.round(Math.min(100, 40 + freePct * 2)), note: `${formatBytes(c!.freeBytes)} free on C: (${freePct.toFixed(0)}%).` } : { score: null, note: "Loading…" };

  const weekSecs = st.data?.week.reduce((s, d) => s + d.seconds, 0) ?? 0;
  const avg = st.data?.dailyAverageSecs ?? 0;
  const goal = (st.data?.goalMins ?? 0) * 60;
  const screen: Grade = st.data ? { score: goal ? Math.max(0, Math.min(100, Math.round(100 - Math.max(0, avg - goal) / 60))) : avg > 10 * 3600 ? 60 : avg > 7 * 3600 ? 75 : 90, note: goal ? `Daily average ${formatDuration(avg)} against a goal of ${formatDuration(goal)}.` : `Daily average ${formatDuration(avg)}. Set a goal on Screen time to grade against it.` } : { score: null, note: "Loading…" };

  const hearing: Grade = ear.data ? { score: Math.max(0, Math.round(100 - Math.max(0, ear.data.weekDosePct - 50))), note: `About ${ear.data.weekDosePct.toFixed(0)}% of the WHO weekly safe-listening allowance (estimate).` } : { score: null, note: "Loading…" };

  const camApps = new Set((priv.data?.records ?? []).filter((r) => r.capability !== "location" && r.lastStart && Date.now() - Date.parse(r.lastStart) < 7 * 864e5).map((r) => r.app));

  const scores = [security, health, battery, storage, screen, hearing].map((g) => g.score).filter((s): s is number => s != null);
  const overall = scores.length ? Math.round(scores.reduce((a, b2) => a + b2, 0) / scores.length) : null;
  const weekStart = new Date(Date.now() - 6 * 864e5);

  return (
    <Page>
      <PageHeader
        icon={FileBarChart}
        title="Weekly report"
        description="Your PC's week, graded."
        actions={
          <Button icon={Printer} onClick={() => window.print()}>
            Print or save as PDF
          </Button>
        }
      />
      <Card className="relative mb-4 overflow-hidden p-6">
        <div aria-hidden className="pointer-events-none absolute inset-0 opacity-30" style={{ background: `radial-gradient(600px 200px at 15% 0%, ${tone(overall)}, transparent)` }} />
        <div className="relative flex items-center gap-6">
          <div className="grid size-28 place-items-center rounded-3xl border-2 font-display text-6xl font-bold" style={{ borderColor: tone(overall), color: tone(overall), boxShadow: `0 0 40px -10px ${tone(overall)}` }}>
            {overall == null ? "…" : letter(overall)}
          </div>
          <div>
            <div className="text-[13px] text-fg-muted">
              {weekStart.toLocaleDateString(undefined, { day: "numeric", month: "long" })} – {new Date().toLocaleDateString(undefined, { day: "numeric", month: "long", year: "numeric" })}
            </div>
            <div className="font-display text-3xl font-semibold">{overall == null ? "Gathering your week…" : overall >= 85 ? "A healthy week" : overall >= 70 ? "A good week, with a few things to look at" : "Some things need attention"}</div>
            <div className="mt-1 text-[13px] text-fg-muted">Overall score {overall ?? "…"} / 100 from {scores.length} areas.</div>
          </div>
        </div>
      </Card>
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
        <Tile icon={ShieldCheck} title="Security" grade={security} route="vuln" value={vc ? `${vc.critical + vc.high} serious` : "…"} />
        <Tile icon={HeartPulse} title="Machine health" grade={health} route="health" value={hr.data ? `${hr.data.score} / 100` : "…"} />
        <Tile icon={BatteryCharging} title="Battery" grade={battery} route="battery" value={bh != null ? `${bh.toFixed(0)}% health` : b === undefined && bat.data ? "None" : "…"} />
        <Tile icon={HardDrive} title="Storage" grade={storage} route="storage" value={c ? `${formatBytes(c.freeBytes)} free` : "…"} />
        <Tile icon={Hourglass} title="Screen time" grade={screen} route="screentime" value={st.data ? formatDuration(weekSecs) : "…"}>
          {st.data && <WeekBars days={st.data.week.map((d) => ({ day: d.day, v: d.seconds }))} color="var(--orbit-violet)" fmt={(v) => formatDuration(v)} />}
        </Tile>
        <Tile icon={Ear} title="Hearing" grade={hearing} route="media" value={ear.data ? `${formatDuration(ear.data.weekSecs)} listening` : "…"}>
          {ear.data && ear.data.days.length > 0 && <WeekBars days={ear.data.days.map((d) => ({ day: d.day, v: d.seconds }))} color="var(--orbit-high)" fmt={(v) => formatDuration(v)} />}
        </Tile>
      </div>
      <div className="mt-4 grid gap-4 md:grid-cols-2">
        <Card className="p-4">
          <div className="flex items-center gap-2 text-[13px] text-fg-muted">
            <Camera className="size-4" aria-hidden /> Camera and microphone this week
          </div>
          <div className={cx("mt-1 text-[14px]", camApps.size ? "" : "text-fg-muted")}>{priv.data ? (camApps.size ? [...camApps].join(", ") : "No app used them.") : "…"}</div>
        </Card>
        <Card className="p-4">
          <div className="flex items-center gap-2 text-[13px] text-fg-muted">
            <Wifi className="size-4" aria-hidden /> Internet connections right now
          </div>
          <div className="mt-1 text-[14px]">{flows.data ? `${flows.data.conns.length} connections: ${flows.data.counts.trusted} trusted, ${flows.data.counts.normal} normal, ${flows.data.counts.unusual} unusual, ${flows.data.counts.suspicious} suspicious.` : "…"}</div>
        </Card>
      </div>
    </Page>
  );
}
