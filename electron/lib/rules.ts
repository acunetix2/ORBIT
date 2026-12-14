// Automation rule definitions and validation (pure, shared by settings validation and the engine).
import { invalid } from "./errors";

export const RULE_IDS = ["battery_saver", "charge_limit", "high_cpu", "low_disk", "suspicious_conn", "hearing_limit"] as const;
export type RuleId = (typeof RULE_IDS)[number];

export interface Rule {
  id: RuleId;
  enabled: boolean;
  value: number;
}

export interface RuleDef {
  id: RuleId;
  title: string;
  when: string;
  then: string;
  unit: string;
  min: number;
  max: number;
  default: number;
  /** Changes a Windows setting, so enabling it asks for confirmation. */
  changesSettings: boolean;
}

export const RULES: RuleDef[] = [
  { id: "battery_saver", title: "Save battery when low", when: "On battery and the charge drops to", then: "Switch Windows to Best power efficiency and tell you. Switches back to your previous mode when you plug in.", unit: "%", min: 5, max: 50, default: 20, changesSettings: true },
  { id: "charge_limit", title: "Protect battery while charging", when: "Charging and the charge reaches", then: "Remind you to unplug (keeping lithium batteries below 100% slows wear).", unit: "%", min: 60, max: 100, default: 80, changesSettings: false },
  { id: "high_cpu", title: "Busy processor alert", when: "Average CPU use over 5 minutes is at least", then: "Tell you, so you can check Running Programs.", unit: "%", min: 50, max: 100, default: 90, changesSettings: false },
  { id: "low_disk", title: "Low disk space alert", when: "Free space on drive C: falls below", then: "Tell you once a day and suggest the Storage map.", unit: "GB", min: 1, max: 200, default: 15, changesSettings: false },
  { id: "suspicious_conn", title: "Suspicious connection alert", when: "A connection rated Suspicious appears (checked every 2 minutes)", then: "Tell you which program and why. ORBIT does not block it.", unit: "", min: 0, max: 0, default: 0, changesSettings: false },
  { id: "hearing_limit", title: "Hearing allowance alert", when: "This week's estimated sound dose reaches", then: "Remind you to turn the volume down or take a break.", unit: "%", min: 50, max: 200, default: 100, changesSettings: false },
];

export function validateRules(v: unknown): Rule[] {
  if (!Array.isArray(v) || v.length > RULE_IDS.length) throw invalid("automation.rules: expected a list of rules");
  return v.map((r) => {
    if (!r || typeof r !== "object") throw invalid("automation.rules: bad rule");
    const { id, enabled, value } = r as Record<string, unknown>;
    const def = RULES.find((d) => d.id === id);
    if (!def) throw invalid(`automation.rules: unknown rule ${String(id)}`);
    if (typeof enabled !== "boolean") throw invalid("automation.rules: enabled must be true or false");
    if (typeof value !== "number" || !Number.isInteger(value) || value < def.min || value > def.max) throw invalid(`automation.rules: ${def.id} value must be ${def.min}-${def.max}`);
    return { id: def.id, enabled, value };
  });
}

