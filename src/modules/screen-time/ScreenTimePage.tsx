import { ChevronLeft, ChevronRight, Hourglass, Target, TimerReset } from "lucide-react";
import { useMemo, useState } from "react";
import { useSettings } from "@/app-shell/settings";
import { AppIcon } from "@/shared/AppIcon";
import { api } from "@/shared/api";
import { BarChart, Donut, DonutLegend, PALETTE, REST_COLOR, type DonutSegment } from "@/shared/InteractiveCharts";
import { hm } from "@/shared/format";
import { useAsync, useEvent } from "@/shared/hooks";
import { Page } from "@/shared/Page";
import type { ForegroundApp } from "@/shared/types";
import { Badge, Button, Callout, Card, CardHeader, EmptyState, ErrorState, LoadingBlock, PageHeader, Select, Toggle, cx } from "@/shared/ui";

const p2 = (n: number) => String(n).padStart(2, "0");
const dayKey = (d: Date) => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
const fromKey = (k: string) => {
  const [y, m, d] = k.split("-").map(Number);
  return new Date(y, m - 1, d);
};
const shift = (k: string, n: number) => {
  const d = fromKey(k);
  d.setDate(d.getDate() + n);
  return dayKey(d);
};


const hourLabel = (h: number) => (h === 0 ? "12a" : h < 12 ? `${h}a` : h === 12 ? "12p" : `${h - 12}p`);

export default function ScreenTimePage() {
  const today = dayKey(new Date());
  const [day, setDay] = useState(today);
  const [selected, setSelected] = useState<string | null>(null);
  const { get, set } = useSettings();
  const data = useAsync(() => api.screenTime(day), [day], day === today ? 30_000 : undefined);
  const appWeek = useAsync(() => (selected ? api.screenTimeAppWeek(selected, day) : Promise.resolve(null)), [selected, day]);
  const [current, setCurrent] = useState<ForegroundApp | null | undefined>(undefined);
  useEvent<ForegroundApp | null>("screentime://foreground", (a) => setCurrent(a));

  const s = data.data;
  const segments: DonutSegment[] = useMemo(() => {
    if (!s) return [];
    const top = s.apps.slice(0, 7);
    const rest = s.apps.slice(7).reduce((a, b) => a + b.seconds, 0);
    const segs = top.map((a, i) => ({ key: a.key, label: a.name, value: a.seconds, color: PALETTE[i % PALETTE.length], icon: <AppIcon path={a.path} size={16} /> }));
    if (rest > 0) segs.push({ key: "__rest", label: `${s.apps.length - 7} other apps`, value: rest, color: REST_COLOR, icon: <span className="size-4" /> });
    return segs;
  }, [s]);

  const colorOf = (key: string) => segments.find((x) => x.key === key)?.color ?? REST_COLOR;
  const sel = s?.apps.find((a) => a.key === selected) ?? null;
  const goal = get<number>("screentime.dailyGoalMins", 0);
  const enabled = get<boolean>("screentime.enabled", true);
  const live = current === undefined ? s?.current : current;
  const dayName = day === today ? "Today" : day === shift(today, -1) ? "Yesterday" : fromKey(day).toLocaleDateString([], { weekday: "long", month: "short", day: "numeric" });

  return (
    <Page>
      <PageHeader
        icon={Hourglass}
        title="Screen time"
        description="Time spent in each app."
        actions={
          <div className="flex items-center gap-1">
            <Button size="sm" variant="ghost" icon={ChevronLeft} onClick={() => setDay(shift(day, -1))} aria-label="Previous day" />
            <span className="w-40 text-center text-[13px] font-medium">{dayName}</span>
            <Button size="sm" variant="ghost" icon={ChevronRight} disabled={day >= today} onClick={() => setDay(shift(day, 1))} aria-label="Next day" />
          </div>
        }
      />
      {!enabled && (
        <Callout tone="medium" title="Screen time is paused">
          Turn it on to start counting again. <Button size="sm" variant="outline" className="ml-2" onClick={() => set("screentime.enabled", true)}>Turn on</Button>
        </Callout>
      )}
      {data.error && !s ? (
        <ErrorState error={data.error} onRetry={data.reload} />
      ) : !s ? (
        <LoadingBlock label="Loading screen time" />
      ) : (
        <div className="grid gap-4 xl:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)]">
          <Card className="p-5">
            <div className="flex flex-wrap items-center gap-6">
              <Donut
                segments={segments}
                size={230}
                thickness={28}
                format={hm}
                selected={selected}
                onSelect={setSelected}
                label={`Screen time by app for ${dayName}`}
                center={
                  <>
                    <div className="text-[11.5px] text-fg-muted">{dayName}</div>
                    <div className="tabular font-display text-[26px] leading-tight font-semibold">{hm(s.totalSecs)}</div>
                    {goal > 0 && <div className={cx("text-[11px]", s.totalSecs / 60 > goal ? "text-high" : "text-fg-subtle")}>of {hm(goal * 60)} goal</div>}
                  </>
                }
              />
              {segments.length ? (
                <DonutLegend segments={segments} format={hm} selected={selected} onSelect={setSelected} />
              ) : (
                <div className="flex-1 text-[13px] text-fg-muted">No app time recorded {day === today ? "yet today. Keep ORBIT running in the background and it fills in as you work." : "on this day."}</div>
              )}
            </div>
            <div className="mt-5 grid grid-cols-3 gap-3 border-t border-line pt-4 text-[13px]">
              <div>
                <div className="text-xs text-fg-muted">Daily average (7 days)</div>
                <div className="tabular mt-0.5 font-display text-lg font-semibold">{hm(s.dailyAverageSecs)}</div>
              </div>
              <div>
                <div className="text-xs text-fg-muted">Most used</div>
                <div className="mt-0.5 flex items-center gap-1.5 truncate font-medium">
                  {s.apps[0] ? (
                    <>
                      <AppIcon path={s.apps[0].path} size={16} /> {s.apps[0].name}
                    </>
                  ) : (
                    "-"
                  )}
                </div>
              </div>
              <div>
                <div className="text-xs text-fg-muted">In front now</div>
                <div className="mt-0.5 flex items-center gap-1.5 truncate font-medium">
                  {live ? (
                    <>
                      <span className="size-2 animate-pulse rounded-full bg-accent" aria-hidden />
                      <AppIcon path={live.path} size={16} /> {live.name}
                    </>
                  ) : (
                    <span className="text-fg-subtle">{enabled ? "Idle or locked" : "Paused"}</span>
                  )}
                </div>
              </div>
            </div>
          </Card>

          <div className="flex flex-col gap-4">
            <Card>
              <CardHeader title="Through the day" subtitle={sel ? "All apps; hover a bar for the exact time" : "Hover a bar for the exact time"} />
              <div className="px-5 pb-5">
                <BarChart
                  bars={s.hours.map((v, h) => ({ key: String(h), label: hourLabel(h), value: v }))}
                  height={130}
                  format={hm}
                  max={3600}
                  labelEvery={3}
                  label="Screen time per hour"
                />
              </div>
            </Card>
            <Card>
              <CardHeader title="Last 7 days"  subtitle="Click a day to open it" />
              <div className="px-5 pb-5">
                <BarChart
                  bars={s.week.map((w) => ({ key: w.day, label: fromKey(w.day).toLocaleDateString([], { weekday: "short" }), value: w.seconds, muted: w.day !== day }))}
                  height={130}
                  color="var(--orbit-info)"
                  format={hm}
                  line={goal > 0 ? { value: goal * 60, label: `Goal ${hm(goal * 60)}` } : s.dailyAverageSecs ? { value: s.dailyAverageSecs, label: `Avg ${hm(s.dailyAverageSecs)}` } : undefined}
                  selected={day}
                  onSelect={(k) => setDay(k)}
                  label="Screen time per day this week"
                />
              </div>
            </Card>
          </div>

          <Card className="xl:col-span-2">
            <CardHeader
              title={sel ? sel.name : "All apps"}
              subtitle={sel ? "This app over the last 7 days" : `${s.apps.length} app${s.apps.length === 1 ? "" : "s"} used ${dayName.toLowerCase() === "today" ? "today" : `on ${dayName}`}`}
              actions={sel && <Button size="sm" variant="ghost" onClick={() => setSelected(null)}>Show all apps</Button>}
            />
            <div className="px-5 pb-5">
              {sel && appWeek.data ? (
                <div className="grid gap-5 md:grid-cols-[220px_minmax(0,1fr)]">
                  <div className="flex items-center gap-3">
                    <AppIcon path={sel.path} size={40} />
                    <div className="min-w-0">
                      <div className="tabular font-display text-2xl font-semibold">{hm(sel.seconds)}</div>
                      <div className="truncate text-xs text-fg-subtle" title={sel.path ?? undefined}>{sel.path ?? "Path hidden by Windows"}</div>
                    </div>
                  </div>
                  <BarChart
                    bars={appWeek.data.map((w) => ({ key: w.day, label: fromKey(w.day).toLocaleDateString([], { weekday: "short" }), value: w.seconds, muted: w.day !== day }))}
                    height={110}
                    color={colorOf(sel.key)}
                    format={hm}
                    label={`${sel.name} per day`}
                  />
                </div>
              ) : s.apps.length === 0 ? (
                <EmptyState icon={Hourglass} title="Nothing recorded" body="Apps appear here as you use them." />
              ) : (
                <ul className="divide-y divide-line/60">
                  {s.apps.map((a) => {
                    const share = s.apps[0] ? a.seconds / s.apps[0].seconds : 0;
                    return (
                      <li key={a.key}>
                        <button className="flex w-full items-center gap-3 py-2 text-left hover:bg-panel-2/40" onClick={() => setSelected(a.key)}>
                          <AppIcon path={a.path} size={22} />
                          <span className="w-56 min-w-0 truncate text-[13px] font-medium">{a.name}</span>
                          <span className="h-2 min-w-0 flex-1 overflow-hidden rounded-full bg-line/60">
                            <span className="block h-full rounded-full transition-[width] duration-500" style={{ width: `${Math.max(2, share * 100)}%`, background: colorOf(a.key) }} />
                          </span>
                          <span className="tabular w-20 text-right text-[13px] text-fg-muted">{hm(a.seconds)}</span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          </Card>

          <Card className="xl:col-span-2">
            <CardHeader icon={Target} title="Limits and privacy" />
            <div className="grid gap-5 px-5 pb-5 md:grid-cols-2">
              <div>
                <div className="mb-1.5 text-[13px] font-medium">Daily goal</div>
                <Select value={String(goal)} onChange={(e) => void set("screentime.dailyGoalMins", Number(e.target.value))} label="Daily goal" hideLabel>
                  {[0, 120, 180, 240, 300, 360, 480, 600].map((m) => (
                    <option key={m} value={String(m)}>
                      {m ? `${m / 60} hours a day` : "No goal"}
                    </option>
                  ))}
                </Select>
                <p className="mt-1.5 text-xs text-fg-subtle">Shown as a line on the week chart and in the ring.</p>
              </div>
              <div className="space-y-2">
                <Toggle checked={enabled} onChange={(v) => void set("screentime.enabled", v)} label="Count screen time" description="Foreground app only." />
                <div className="flex items-center gap-2 text-xs text-fg-subtle">
                  <TimerReset className="size-3.5" aria-hidden /> Kept for at least 5 weeks; clear it any time in Settings › Privacy.
                  <Badge tone="accent">Local only</Badge>
                </div>
              </div>
            </div>
          </Card>
        </div>
      )}
    </Page>
  );
}
