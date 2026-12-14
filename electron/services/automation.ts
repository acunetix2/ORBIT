// Automation rules: a short, fixed list of "when X, do Y" rules. Each one is off until you
// turn it on, every run is written to Activity History, and the only action that changes a
// setting (switching the power mode) is one you approved when you enabled the rule. Rules
// never end processes, block connections or change network, firewall or security settings.
import { Notification } from "electron";
import { getSetting, recordActivity, setSetting, shouldNotify } from "../db/repo";
import type { Db } from "../db/database";
import { RULES, validateRules, type Rule, type RuleId } from "../lib/rules";
import * as battery from "./battery";
import * as hearing from "./hearing";
import * as netflow from "./netflow";
import * as perf from "./perf";
import * as power from "./power";
import * as system from "./system";

export { RULES, RULE_IDS, validateRules, type Rule, type RuleDef, type RuleId } from "../lib/rules";

export function rules(db: Db): Rule[] {
  const saved = (getSetting<Rule[]>(db, "automation.rules") ?? []) as Rule[];
  return RULES.map((d) => saved.find((r) => r.id === d.id) ?? { id: d.id, enabled: false, value: d.default });
}

export function save(db: Db, list: unknown) {
  const next = validateRules(list);
  const before = rules(db);
  setSetting(db, "automation.rules", next);
  for (const r of next) {
    const was = before.find((b) => b.id === r.id);
    if (was?.enabled !== r.enabled || (r.enabled && was?.value !== r.value)) {
      const def = RULES.find((d) => d.id === r.id)!;
      recordActivity(db, { module: "automation", kind: r.enabled ? "rule_on" : "rule_off", severity: "notice", title: `Automation ${r.enabled ? "turned on" : "turned off"}: ${def.title}`, detail: r.enabled ? `${def.when} ${def.unit ? `${r.value}${def.unit}` : ""}`.trim() + ` -> ${def.then}` : undefined });
    }
  }
  return rules(db);
}

function fire(db: Db, id: RuleId, title: string, body: string, throttleSecs: number, severity: "info" | "notice" | "warning" = "notice") {
  if (!shouldNotify(db, `automation.${id}`, throttleSecs)) return false;
  recordActivity(db, { module: "automation", kind: `rule_${id}`, severity, title, detail: body });
  if (Notification.isSupported()) new Notification({ title, body }).show();
  return true;
}

// State between ticks.
let savedModeForBattery: power.PowerMode | null = null;
let lastFlowCheck = 0;

/** Sampler tick, every minute. */
export async function tick(db: Db): Promise<number> {
  const active = rules(db).filter((r) => r.enabled);
  if (!active.length) return 60_000;
  const on = (id: RuleId) => active.find((r) => r.id === id);

  if (on("battery_saver") || on("charge_limit")) {
    const b = (await battery.status().catch(() => null))?.batteries?.[0];
    const saver = on("battery_saver");
    if (b && saver) {
      if (b.state === "discharging" && b.percent != null && b.percent <= saver.value && !savedModeForBattery) {
        const st = await power.status().catch(() => null);
        if (st && st.mode !== "efficiency") {
          await power.setMode("efficiency");
          savedModeForBattery = st.mode ?? "balanced";
          fire(db, "battery_saver", "Battery saver rule: switched to Best power efficiency", `Battery at ${b.percent}%. ORBIT will switch back to ${power.MODE_LABEL[savedModeForBattery]} when you plug in.`, 0);
        }
      } else if (savedModeForBattery && b.state !== "discharging") {
        const back = savedModeForBattery;
        savedModeForBattery = null;
        await power.setMode(back).catch(() => {});
        recordActivity(db, { module: "automation", kind: "rule_battery_saver_restore", severity: "info", title: `Battery saver rule: plugged in, switched back to ${power.MODE_LABEL[back]}` });
      }
    }
    const limit = on("charge_limit");
    if (b && limit && b.state === "charging" && b.percent != null && b.percent >= limit.value) fire(db, "charge_limit", `Battery at ${b.percent}%: you can unplug`, `Your rule reminds you at ${limit.value}% to slow battery wear.`, 3 * 3600);
  }

  const cpu = on("high_cpu");
  if (cpu) {
    const recent = perf.history().filter((s) => s.t > Date.now() - 5 * 60_000 && s.cpu != null);
    if (recent.length > 60) {
      const avg = recent.reduce((s, x) => s + (x.cpu ?? 0), 0) / recent.length;
      if (avg >= cpu.value) fire(db, "high_cpu", `Processor busy: ${avg.toFixed(0)}% for 5 minutes`, "Open ORBIT > Running Programs to see what is using it.", 30 * 60);
    }
  }

  const disk = on("low_disk");
  if (disk) {
    const c = (await system.disks().catch(() => [])).find((d) => d.id === "C:");
    if (c && c.freeBytes < disk.value * 1024 ** 3) fire(db, "low_disk", `Drive C: has ${(c.freeBytes / 1024 ** 3).toFixed(1)} GB free`, "Open ORBIT > Storage map to see what takes the space.", 24 * 3600, "warning");
  }

  const conn = on("suspicious_conn");
  if (conn && Date.now() - lastFlowCheck > 2 * 60_000) {
    lastFlowCheck = Date.now();
    const f = await netflow.flows(db).catch(() => null);
    const bad = f?.conns.filter((c) => c.risk === "suspicious") ?? [];
    if (bad.length) fire(db, "suspicious_conn", `Suspicious connection: ${bad[0].app}`, `${bad[0].reasons[0] ?? ""} Open ORBIT > Network Activity > Live flow for details.`, 3600, "warning");
  }

  const ear = on("hearing_limit");
  if (ear) {
    const h = hearing.status(db);
    if (h.weekDosePct >= ear.value) fire(db, "hearing_limit", `Hearing: ${h.weekDosePct.toFixed(0)}% of this week's safe listening`, "Turning the volume down by 3 dB doubles your safe listening time.", 12 * 3600);
  }
  return 60_000;
}
