import { Ear } from "lucide-react";
import { api } from "@/shared/api";
import { Gauge } from "@/shared/charts";
import { formatDuration } from "@/shared/format";
import { useAsync } from "@/shared/hooks";
import { Card, CardHeader } from "@/shared/ui";

const doseColor = (p: number) => (p >= 100 ? "var(--orbit-critical)" : p >= 70 ? "var(--orbit-high)" : p >= 40 ? "var(--orbit-medium)" : "var(--orbit-accent)");

/** Weekly listening dose against the WHO 80 dB / 40 h guideline (an estimate, see hearing.ts). */
export function HearingCard() {
  const h = useAsync(() => api.hearingStatus(), [], 20_000);
  const d = h.data;
  const pct = d?.weekDosePct ?? 0;
  const today = d?.days.find((x) => x.day === new Date().toLocaleDateString("sv-SE"));
  const max = Math.max(1, ...(d?.days.map((x) => x.seconds) ?? [1]));
  return (
    <Card>
      <CardHeader icon={Ear} title="Hearing health" subtitle="WHO limit: 80 dB, 40 h a week." />
      {!d ? (
        <div className="px-5 pb-4 text-[13px] text-fg-muted">Loading…</div>
      ) : !d.enabled ? (
        <div className="px-5 pb-4 text-[13px] text-fg-muted">Turned off in Settings › Privacy & data.</div>
      ) : (
        <div className="px-5 pb-4">
          <div className="flex items-center gap-4">
            <Gauge value={Math.min(100, pct)} color={doseColor(pct)} size={92} label={`Weekly sound dose ${pct.toFixed(0)} percent`}>
              <div>
                <div className="tabular font-display text-lg leading-none font-semibold">{pct.toFixed(0)}%</div>
                <div className="text-[9px] text-fg-subtle">of week</div>
              </div>
            </Gauge>
            <div className="min-w-0 flex-1 space-y-1 text-xs">
              <div className="flex justify-between">
                <span className="text-fg-subtle">Now (estimate)</span>
                <span className="tabular font-semibold">{d.nowDb != null ? `${d.nowDb.toFixed(0)} dB` : "Quiet"}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-fg-subtle">Today</span>
                <span className="tabular font-semibold">{formatDuration(today?.seconds ?? 0)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-fg-subtle">This week</span>
                <span className="tabular font-semibold">{formatDuration(d.weekSecs)}</span>
              </div>
              {d.minutesLeftAtNow != null && (
                <div className="flex justify-between">
                  <span className="text-fg-subtle">Left at this level</span>
                  <span className="tabular font-semibold">{formatDuration(d.minutesLeftAtNow * 60)}</span>
                </div>
              )}
            </div>
          </div>
          <div className="mt-3 flex h-12 items-end gap-1">
            {Array.from({ length: 7 }, (_, i) => {
              const day = new Date(Date.now() - (6 - i) * 864e5).toLocaleDateString("sv-SE");
              const row = d.days.find((x) => x.day === day);
              const loud = row ? row.loudSecs / Math.max(1, row.seconds) : 0;
              return (
                <div key={day} className="flex flex-1 flex-col items-center gap-0.5" title={`${day}: ${formatDuration(row?.seconds ?? 0)}${row?.maxDb ? `, peak about ${row.maxDb.toFixed(0)} dB` : ""}`}>
                  <div className="w-full rounded-t-sm" style={{ height: `${Math.max(2, ((row?.seconds ?? 0) / max) * 36)}px`, background: loud > 0.3 ? "var(--orbit-high)" : "var(--orbit-accent)", opacity: row ? 0.9 : 0.25 }} />
                  <span className="text-[9px] text-fg-subtle">{new Date(day + "T12:00").toLocaleDateString(undefined, { weekday: "narrow" })}</span>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </Card>
  );
}
