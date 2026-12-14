// Costs: what this PC's electricity and internet cost, per day and per month. Electricity uses a
// KPLC-style domestic tariff; internet a fibre plan or a per-GB price. All rates are editable.
import { BatteryCharging, Clock, Gauge, Globe, RefreshCw, RotateCcw, Save, Wallet, Zap } from "lucide-react";
import { useEffect, useState } from "react";
import { useSettings } from "@/app-shell/settings";
import { api } from "@/shared/api";
import { formatBytes } from "@/shared/format";
import { useAsync } from "@/shared/hooks";
import { BarChart } from "@/shared/InteractiveCharts";
import { useToast } from "@/shared/overlays";
import { Page } from "@/shared/Page";
import type { CostConfig, CostSummary, PowerPlan } from "@/shared/types";
import { Badge, Button, Card, CardHeader, ErrorState, LoadingBlock, PageHeader, Select, Stat, TextInput } from "@/shared/ui";

const POWER = "#f5b942";
const NET = "#4c9bff";

/** Example plans; prices change. */
const PLANS = [
  { plan: "Home fibre 15 Mbps", kind: "fibre", monthly: 2999 },
  { plan: "Home fibre 30 Mbps", kind: "fibre", monthly: 4100 },
  { plan: "Home fibre 80 Mbps", kind: "fibre", monthly: 6299 },
  { plan: "Home fibre 500 Mbps", kind: "fibre", monthly: 12499 },
] as const;

export const money = (v: number | null | undefined, cur: string) => {
  if (v == null || !Number.isFinite(v)) return "–";
  const d = Math.abs(v) < 10 ? 2 : 0;
  return `${cur} ${v.toLocaleString(undefined, { minimumFractionDigits: d, maximumFractionDigits: d })}`;
};

export default function CostsPage() {
  const data = useAsync(() => api.costs(), [], 15_000);
  return (
    <Page>
      <PageHeader icon={Wallet} title="Costs" description="Electricity and internet for this PC." />
      {data.error && !data.data ? (
        <ErrorState error={data.error} onRetry={data.reload} />
      ) : !data.data ? (
        <LoadingBlock rows={4} />
      ) : (
        <Body s={data.data} reload={data.reload} />
      )}
    </Page>
  );
}

function Body({ s, reload }: { s: CostSummary; reload: () => void }) {
  const d = s.config.display ?? { currency: s.currency, rate: 1, asOf: null };
  const show = (v: number | null | undefined) => money(v == null ? v : v * d.rate, d.currency);
  const m = s.month;
  const todayTotal = s.today.power + s.today.internet;
  const bars = s.days.map((d) => ({
    key: d.day,
    label: d.day.slice(8),
    value: d.power + d.internet,
    parts: [
      { value: d.power, color: POWER },
      { value: d.internet, color: NET },
    ],
  }));
  return (
    <div className="flex flex-col gap-4">
      <CurrencySwitch cfg={s.config} onSaved={reload} />
      <Card className="grid grid-cols-2 gap-4 p-4 md:grid-cols-4">
        <Stat label="Today" value={show(todayTotal)} sub={`${s.today.kwh.toFixed(2)} kWh · ${formatBytes(s.today.rxBytes + s.today.txBytes)}`} />
        <Stat label="This month" value={show(m.power + m.internet)} sub={`${m.kwh.toFixed(1)} kWh · ${formatBytes(m.bytes)}`} />
        <Stat label="Projected month" tone="accent" value={show(m.projectedPower + m.projectedInternet)} sub={`power ${show(m.projectedPower)}`} />
        <Stat label="Right now" icon={Gauge} value={s.now.watts != null ? `${Math.round(s.now.watts)} W` : "–"} sub={s.now.perHour != null ? `${show(s.now.perHour)} / hour · ${s.now.source === "battery" ? "measured" : "estimated"}` : "measuring…"} />
      </Card>

      <Card className="p-4">
        <div className="mb-3 flex flex-wrap items-center gap-3 text-xs text-fg-muted">
          <span className="font-medium text-fg">Last 31 days</span>
          <span className="flex items-center gap-1.5">
            <span className="size-2 rounded-sm" style={{ background: POWER }} /> Power
          </span>
          <span className="flex items-center gap-1.5">
            <span className="size-2 rounded-sm" style={{ background: NET }} /> Internet
          </span>
          {s.since && <span className="ml-auto">since {s.since}</span>}
        </div>
        <BarChart bars={bars} height={150} format={(v) => show(v)} label="Daily cost" labelEvery={3} />
      </Card>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader icon={Zap} title="Power" actions={<Badge tone="neutral">{show(s.perKwh)} / kWh</Badge>} />
          <div className="grid grid-cols-2 gap-4 px-4 pb-4">
            <Stat label="Today" value={`${s.today.kwh.toFixed(2)} kWh`} sub={show(s.today.power)} />
            <Stat label="This month" value={`${m.kwh.toFixed(1)} kWh`} sub={show(m.power)} />
            <Stat label="Band" value={`${s.band + 1} of ${s.config.tariff.bands.length}`} sub={`home uses ~${s.config.tariff.householdKwh} kWh/month`} />
            <Stat label="Measured" value={`${Math.round(s.measuredShare * 100)}%`} sub="battery-measured time" />
          </div>
        </Card>
        <Card>
          <CardHeader icon={Globe} title="Internet" actions={<Badge tone="neutral">{s.config.internet.kind === "none" ? "No plan" : s.config.internet.plan}</Badge>} />
          <div className="grid grid-cols-2 gap-4 px-4 pb-4">
            <Stat label="Today" value={formatBytes(s.today.rxBytes + s.today.txBytes)} sub={`↓ ${formatBytes(s.today.rxBytes)} · ↑ ${formatBytes(s.today.txBytes)}`} />
            <Stat label="This month" value={formatBytes(m.bytes)} sub={show(m.internet)} />
            <Stat label="Per GB" value={show(s.perGb)} sub={s.config.internet.kind === "fibre" ? "plan ÷ this PC's data" : "data price"} />
            <Stat label="Projected" value={show(m.projectedInternet)} sub="this month" />
          </div>
        </Card>
      </div>

      <BestTimes cfg={s.config} show={show} onSaved={reload} />
      <RatesCard cfg={s.config} onSaved={reload} />
    </div>
  );
}

const hh = (h: number) => `${String(h).padStart(2, "0")}:00`;

/** When this PC uses power, what each hour costs, and what to move. Learned from Rewind's history. */
function BestTimes({ cfg, show, onSaved }: { cfg: CostConfig; show: (v: number | null | undefined) => string; onSaved: () => void }) {
  const { set } = useSettings();
  const toast = useToast();
  const plan = useAsync(() => api.costsPlan(), [cfg], 120_000);
  const tou = cfg.tou ?? { enabled: false, start: 22, end: 6, discountPct: 0 };
  const [draft, setDraft] = useState(tou);
  useEffect(() => setDraft(cfg.tou ?? { enabled: false, start: 22, end: 6, discountPct: 0 }), [cfg]);
  const p: PowerPlan | null = plan.data ?? null;
  const maxWh = Math.max(1, ...(p?.hours.map((h) => h.wh * h.onShare) ?? [1]));

  const saveTou = async () => {
    try {
      await set("costs.config", { ...cfg, tou: draft });
      toast("success", "Off-peak hours saved");
      onSaved();
    } catch (e) {
      toast("error", e instanceof Error ? e.message : String(e));
    }
  };

  const tips: { icon: typeof Clock; text: string; action?: [string, () => void] }[] = [];
  const learning = !p || p.days < 3;
  if (p && learning) tips.push({ icon: Clock, text: `Still learning your hours (${p.days} day${p.days === 1 ? "" : "s"} so far). Suggestions appear after 3 days of use.` });
  if (!learning && p?.peakHours.length) tips.push({ icon: Zap, text: `This PC uses the most power around ${p.peakHours.map(hh).join(", ")}.` });
  if (!learning && p?.shiftSaving && p.shiftSaving > 0)
    tips.push({ icon: Clock, text: `Moving your heaviest hour (downloads, games, renders, charging) into off-peak ${hh(tou.start)}–${hh(tou.end)} saves about ${show(p.shiftSaving)} a month.` });
  if (!learning && p?.activeHours)
    tips.push({
      icon: RefreshCw,
      text: `Set Windows Update's active hours to ${hh(p.activeHours[0])}–${hh(p.activeHours[1])} so updates and restarts happen while you're away.`,
      action: ["Open Windows Update", () => void api.openSystemTool("windows-update")],
    });
  if (!learning && p?.fullChargeShare != null && p.fullChargeShare > 0.4)
    tips.push({
      icon: BatteryCharging,
      text: `Your battery sits at 100 % for ${Math.round(p.fullChargeShare * 100)} % of the time it's plugged in, which ages it faster. Turn on smart charging (charge limit) if your PC has it.`,
      action: ["Battery settings", () => void api.openSystemTool("energy-saver")],
    });

  return (
    <Card>
      <CardHeader icon={Clock} title="Best times" subtitle={p ? `From ${p.days} day${p.days === 1 ? "" : "s"} of history` : undefined} />
      <div className="grid gap-5 px-4 pb-4 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div>
          {!p || p.days === 0 ? (
            <p className="py-6 text-center text-xs text-fg-subtle">Learning your hours. Check back after a day of use.</p>
          ) : (
            <>
              <div className="flex h-36 items-end gap-[3px]" role="img" aria-label="Average power use by hour of day">
                {p.hours.map((h) => {
                  const v = h.wh * h.onShare;
                  return (
                    <div key={h.hour} className="group relative flex h-full flex-1 flex-col justify-end" title={`${hh(h.hour)}: ${Math.round(v)} Wh on average · ${show(h.price)}/kWh${h.offPeak ? " (off-peak)" : ""}`}>
                      <div className="w-full rounded-t-sm" style={{ height: `${Math.max(2, (v / maxWh) * 100)}%`, background: h.offPeak ? "var(--orbit-accent)" : POWER, opacity: h.onShare ? 0.9 : 0.25 }} />
                    </div>
                  );
                })}
              </div>
              <div className="mt-1 flex justify-between text-[10px] text-fg-subtle">
                {[0, 6, 12, 18, 23].map((h) => (
                  <span key={h}>{hh(h)}</span>
                ))}
              </div>
              <ul className="mt-4 space-y-2.5">
                {tips.map((t, i) => (
                  <li key={i} className="flex items-start gap-2.5 text-[13px] text-fg">
                    <t.icon className="mt-0.5 size-4 shrink-0 text-accent" />
                    <span className="flex-1">{t.text}</span>
                    {t.action && (
                      <Button size="sm" variant="ghost" onClick={t.action[1]}>
                        {t.action[0]}
                      </Button>
                    )}
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
        <div className="rounded-xl border border-line p-3">
          <label className="flex items-center gap-2 text-[13px] font-medium text-fg">
            <input type="checkbox" checked={draft.enabled} onChange={(e) => setDraft({ ...draft, enabled: e.target.checked })} className="accent-[var(--color-accent)]" />
            My tariff has cheaper off-peak hours
          </label>
          <p className="mt-1 text-[11px] text-fg-subtle">Only if your bill shows time-of-use pricing. Most domestic tariffs cost the same all day.</p>
          <div className="mt-3 grid grid-cols-3 gap-2">
            <label className="flex flex-col gap-1 text-xs text-fg-muted">
              From
            <Select label="From" hideLabel value={String(draft.start)} onChange={(e) => setDraft({ ...draft, start: Number(e.target.value) })} disabled={!draft.enabled}>
              {Array.from({ length: 24 }, (_, h) => (
                <option key={h} value={h}>
                  {hh(h)}
                </option>
              ))}
            </Select>
            </label>
            <label className="flex flex-col gap-1 text-xs text-fg-muted">
              To
            <Select label="To" hideLabel value={String(draft.end)} onChange={(e) => setDraft({ ...draft, end: Number(e.target.value) })} disabled={!draft.enabled}>
              {Array.from({ length: 24 }, (_, h) => (
                <option key={h} value={h}>
                  {hh(h)}
                </option>
              ))}
            </Select>
            </label>
            <label className="flex flex-col gap-1 text-xs text-fg-muted">
              Discount %
              <TextInput type="number" min={0} max={90} value={String(draft.discountPct)} onChange={(e) => setDraft({ ...draft, discountPct: Math.max(0, Math.min(90, Number(e.target.value) || 0)) })} disabled={!draft.enabled} className="tabular" />
            </label>
          </div>
          <Button size="sm" className="mt-3" icon={Save} disabled={JSON.stringify(draft) === JSON.stringify(tou)} onClick={() => void saveTou()}>
            Save
          </Button>
        </div>
      </div>
    </Card>
  );
}

const CODES = ["KES", "USD", "EUR", "GBP", "UGX", "TZS", "RWF", "ZAR", "NGN", "INR", "AED"];
/** Rough rates per 1 KES (match electron/lib/costs.ts); "Update rate" fetches today's. */
const KES_RATES: Record<string, number> = { KES: 1, USD: 1 / 129, EUR: 1 / 150, GBP: 1 / 174, UGX: 28.4, TZS: 20.5, RWF: 11.1, ZAR: 0.14, NGN: 11.9, INR: 0.68, AED: 0.0285 };

function CurrencySwitch({ cfg, onSaved }: { cfg: CostConfig; onSaved: () => void }) {
  const { set } = useSettings();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const d = cfg.display ?? { currency: cfg.currency, rate: 1, asOf: null };
  const base = cfg.currency.trim().toUpperCase();
  const saveDisplay = async (display: NonNullable<CostConfig["display"]>) => {
    try {
      await set("costs.config", { ...cfg, display });
      onSaved();
    } catch (e) {
      toast("error", e instanceof Error ? e.message : String(e));
    }
  };
  const pick = (code: string) => {
    const approx = code === base ? 1 : base === "KES" ? KES_RATES[code] : KES_RATES[code] && KES_RATES[base] ? KES_RATES[code] / KES_RATES[base] : 1;
    void saveDisplay({ currency: code, rate: approx ?? 1, asOf: null });
  };
  const update = async () => {
    setBusy(true);
    try {
      const r = await api.costsFx(base, d.currency);
      await saveDisplay({ currency: d.currency, rate: r.rate, asOf: r.asOf });
      toast("success", `1 ${base} = ${r.rate.toPrecision(4)} ${d.currency}`);
    } catch (e) {
      toast("error", e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="flex flex-wrap items-center gap-2 text-xs text-fg-muted">
      <Select label="Show in" value={d.currency} onChange={(e) => pick(e.target.value)} className="w-28">
        {[...new Set([base, ...CODES])].filter((c) => /^[A-Z]{3}$/.test(c)).map((c) => (
          <option key={c} value={c}>
            {c}
          </option>
        ))}
      </Select>
      {d.currency !== base && (
        <>
          <span className="tabular">
            1 {base} = {d.rate.toPrecision(4)} {d.currency} · {d.asOf ? `rate of ${new Date(d.asOf).toLocaleDateString()}` : "approximate"}
          </span>
          <Button variant="ghost" icon={RefreshCw} busy={busy} onClick={() => void update()} title="Gets today's rate from open.er-api.com (sends only the two currency codes)">
            Update rate
          </Button>
        </>
      )}
    </div>
  );
}

const numOrNull = (v: string) => (v.trim() === "" ? null : Number(v));

function Field({ label, value, onChange, suffix, placeholder }: { label: string; value: number | null; onChange: (v: number | null) => void; suffix?: string; placeholder?: string }) {
  return (
    <label className="flex min-w-0 flex-col gap-1 text-xs text-fg-muted">
      {label}
      <span className="flex items-center gap-1.5">
        <TextInput type="number" min={0} step="any" value={value ?? ""} placeholder={placeholder} onChange={(e) => onChange(numOrNull(e.target.value))} className="tabular w-full" />
        {suffix && <span className="shrink-0 text-fg-subtle">{suffix}</span>}
      </span>
    </label>
  );
}

function RatesCard({ cfg, onSaved }: { cfg: CostConfig; onSaved: () => void }) {
  const { set } = useSettings();
  const toast = useToast();
  const [c, setC] = useState<CostConfig>(cfg);
  const [busy, setBusy] = useState(false);
  useEffect(() => setC(cfg), [cfg]);
  const dirty = JSON.stringify(c) !== JSON.stringify(cfg);
  const t = c.tariff;
  const setT = (p: Partial<CostConfig["tariff"]>) => setC({ ...c, tariff: { ...t, ...p } });
  const setBand = (i: number, p: Partial<CostConfig["tariff"]["bands"][number]>) => setT({ bands: t.bands.map((b, k) => (k === i ? { ...b, ...p } : b)) });
  const setD = (p: Partial<CostConfig["device"]>) => setC({ ...c, device: { ...c.device, ...p } });
  const setN = (p: Partial<CostConfig["internet"]>) => setC({ ...c, internet: { ...c.internet, ...p } });
  const planValue = c.internet.kind === "none" ? "none" : c.internet.kind === "data" ? "data" : (PLANS.find((p) => p.plan === c.internet.plan && p.monthly === c.internet.monthly)?.plan ?? "custom");

  const save = async () => {
    setBusy(true);
    try {
      await set("costs.config", { ...c, tariff: { ...t, bands: t.bands.map((b, i) => ({ upTo: i === t.bands.length - 1 ? null : (b.upTo ?? 0), rate: b.rate || 0 })) } });
      toast("success", "Rates saved");
      onSaved();
    } catch (e) {
      toast("error", e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card>
      <CardHeader
        icon={Wallet}
        title="Rates"
        subtitle="Approximate. Check your bill and provider."
        actions={
          <div className="flex gap-1.5">
            <Button variant="ghost" icon={RotateCcw} disabled={!dirty} onClick={() => setC(cfg)}>
              Undo
            </Button>
            <Button variant="primary" icon={Save} busy={busy} disabled={!dirty} onClick={() => void save()}>
              Save
            </Button>
          </div>
        }
      />
      <div className="grid gap-6 px-4 pb-4 lg:grid-cols-3">
        <div className="flex flex-col gap-3">
          <div className="text-[13px] font-medium text-fg">Electricity (KPLC domestic)</div>
          {t.bands.map((b, i) => (
            <div key={i} className="grid grid-cols-2 gap-2">
              <Field label={i === t.bands.length - 1 ? `Band ${i + 1}: above ${t.bands[i - 1]?.upTo ?? 0} kWh` : `Band ${i + 1}: up to`} value={i === t.bands.length - 1 ? null : b.upTo} placeholder="no limit" onChange={(v) => setBand(i, { upTo: v })} suffix={i === t.bands.length - 1 ? undefined : "kWh"} />
              <Field label="Rate" value={b.rate} onChange={(v) => setBand(i, { rate: v ?? 0 })} suffix={`${c.currency}/kWh`} />
            </div>
          ))}
          <div className="grid grid-cols-2 gap-2">
            <Field label="Fuel, forex & levies" value={t.passThrough} onChange={(v) => setT({ passThrough: v ?? 0 })} suffix="/kWh" />
            <Field label="Home use" value={t.householdKwh} onChange={(v) => setT({ householdKwh: v ?? 0 })} suffix="kWh/mo" />
            <Field label="REP levy" value={t.repPct} onChange={(v) => setT({ repPct: v ?? 0 })} suffix="%" />
            <Field label="VAT" value={t.vatPct} onChange={(v) => setT({ vatPct: v ?? 0 })} suffix="%" />
          </div>
        </div>

        <div className="flex flex-col gap-3">
          <div className="text-[13px] font-medium text-fg">This PC</div>
          <p className="text-xs text-fg-muted">Used when the battery can't measure power. Blank = typical for this PC.</p>
          <div className="grid grid-cols-2 gap-2">
            <Field label="Idle" value={c.device.idleW} onChange={(v) => setD({ idleW: v })} suffix="W" placeholder="auto" />
            <Field label="Busy" value={c.device.maxW} onChange={(v) => setD({ maxW: v })} suffix="W" placeholder="auto" />
            <Field label="Screen" value={c.device.screenW} onChange={(v) => setD({ screenW: v })} suffix="W" placeholder="auto" />
            <label className="flex flex-col gap-1 text-xs text-fg-muted">
              Currency
              <TextInput value={c.currency} maxLength={6} onChange={(e) => setC({ ...c, currency: e.target.value })} />
            </label>
          </div>
        </div>

        <div className="flex flex-col gap-3">
          <div className="text-[13px] font-medium text-fg">Internet</div>
          <Select
            label="Plan"
            value={planValue}
            onChange={(e) => {
              const v = e.target.value;
              const p = PLANS.find((x) => x.plan === v);
              if (p) setN({ kind: "fibre", plan: p.plan, monthly: p.monthly });
              else if (v === "data") setN({ kind: "data", plan: "Mobile data" });
              else if (v === "none") setN({ kind: "none", plan: "None" });
              else setN({ kind: "fibre", plan: "Custom fibre" });
            }}
          >
            {PLANS.map((p) => (
              <option key={p.plan} value={p.plan}>
                {p.plan} · {p.monthly.toLocaleString()}
              </option>
            ))}
            <option value="custom">Custom fibre</option>
            <option value="data">Mobile data (per GB)</option>
            <option value="none">Don't count</option>
          </Select>
          {c.internet.kind === "fibre" && <Field label="Monthly price" value={c.internet.monthly} onChange={(v) => setN({ monthly: v ?? 0, plan: planValue === "custom" ? c.internet.plan : "Custom fibre" })} suffix={`${c.currency}/mo`} />}
          {c.internet.kind === "data" && <Field label="Price per GB" value={c.internet.perGb} onChange={(v) => setN({ perGb: v ?? 0 })} suffix={`${c.currency}/GB`} />}
          <p className="text-xs text-fg-subtle">Plan prices are examples; check your provider.</p>
        </div>
      </div>
    </Card>
  );
}
