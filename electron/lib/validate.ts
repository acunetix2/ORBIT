import { invalid } from "./errors";
import { validateRules } from "./rules";
import { DEFAULT_COST_CONFIG, validateCostConfig } from "./costs";

/** Conservative hostname / IP literal check: no schemes, paths, spaces, quotes or shell metacharacters. */
export function validHost(s: unknown): s is string {
  if (typeof s !== "string") return false;
  const t = s.trim();
  return t.length > 0 && t.length <= 253 && /^[A-Za-z0-9.\-:_]+$/.test(t) && !t.startsWith("-");
}

export function requireHost(s: unknown): string {
  if (!validHost(s)) throw invalid(`'${String(s).slice(0, 80)}' is not a valid hostname or IP address`);
  return s.trim();
}

export function requireString(v: unknown, field: string, max = 1000): string {
  if (typeof v !== "string") throw invalid(`${field} must be text`);
  if (v.length > max) throw invalid(`${field} is too long`);
  return v;
}

export function optString(v: unknown, field: string, max = 1000): string | null {
  return v == null ? null : requireString(v, field, max);
}

export function requireInt(v: unknown, field: string, lo: number, hi: number): number {
  if (typeof v !== "number" || !Number.isInteger(v) || v < lo || v > hi) throw invalid(`${field} must be an integer ${lo}..${hi}`);
  return v;
}

export function optInt(v: unknown, field: string, lo: number, hi: number, dflt: number): number {
  return v == null ? dflt : requireInt(v, field, lo, hi);
}

export function requireOneOf<T extends string>(v: unknown, field: string, allowed: readonly T[]): T {
  if (typeof v !== "string" || !(allowed as readonly string[]).includes(v)) throw invalid(`${field} must be one of ${allowed.join(", ")}`);
  return v as T;
}

/**
 * Split a command line into argv. Supports double/single quotes; performs no variable
 * expansion, globbing, piping, or redirection: those characters stay literal.
 */
export function splitCommandLine(s: string): string[] {
  if (s.length > 2000) throw invalid("command is too long");
  const args: string[] = [];
  let cur = "";
  let inArg = false;
  let quote: string | null = null;
  for (const c of s) {
    if (quote) {
      if (c === quote) quote = null;
      else cur += c;
    } else if (c === '"' || c === "'") {
      quote = c;
      inArg = true;
    } else if (/\s/.test(c)) {
      if (inArg) {
        args.push(cur);
        cur = "";
        inArg = false;
      }
    } else {
      cur += c;
      inArg = true;
    }
  }
  if (quote) throw invalid("unterminated quote in command");
  if (inArg) args.push(cur);
  if (args.length === 0) throw invalid("command is empty");
  if (args.length > 64) throw invalid("command has too many arguments");
  return args;
}

// ---------------------------------------------------------------- settings

export const SETTING_DEFAULTS: Record<string, unknown> = {
  "general.theme": "dark",
  "general.font": "orbit",
  "general.runInBackground": true,
  "usb.onInsert": "open",
  "general.onboarded": false,
  "general.launchAtStartup": false,
  "retention.days": 30,
  "network.refreshSecs": 5,
  "network.historyEnabled": true,
  "network.resolveHostnames": true,
  "usb.notifyUntrusted": true,
  "usb.watchEnabled": true,
  "battery.sampleSecs": 60,
  "battery.lowPercent": 20,
  "battery.highTempC": 45,
  "battery.notify": true,
  "vuln.autoScanHours": 0,
  "vuln.onlineMatching": false,
  "vuln.lastCheck": "",
  "logs.aiEnabled": false,
  "diagnostics.publicTargets": ["1.1.1.1", "8.8.8.8"],
  "diagnostics.dnsTestDomain": "example.com",
  "screentime.enabled": true,
  "screentime.dailyGoalMins": 0,
  "profile.displayName": "",
  "battery.chargeAnimation": true,
  "battery.chargeSound": false,
  "health.tempAlertC": 90,
  "health.coolingActive": false,
  "health.savedMaxStateAc": 100,
  "health.savedMaxStateDc": 100,
  "maintenance.lastCleaned": "",
  "maintenance.intervalMonths": 6,
  "updates.feedUrl": "",
  "updates.autoCheck": true,
  "diagnostics.autoCheckMins": 15,
  "notifications.lastSeenId": 0,
  "hearing.enabled": true,
  "automation.rules": [],
  "ai.provider": "",
  "ai.model": "",
  "companion.enabled": false,
  "costs.config": DEFAULT_COST_CONFIG,
  "media.autoListen": true,
  "media.lyricsOnline": false,
  "media.artistOnline": false,
  "security.tripwire": false,
  "media.idleVisualizer": 0,
  "media.idleKeepAwake": false,
  "media.desktopWaves": false,
  "media.wavesOnTop": false,
  "media.wavesEdge": "bottom",
  "media.wavesStyle": { preset: "orbit", c1: "#34d399", c2: "#38bdf8", opacity: 0.85 },
  "spotify.clientId": "",
  "lan.newDeviceAlerts": true,
  "protection.restoreBeforeChanges": false,
};

const BOOL_KEYS = new Set([
  "general.onboarded",
  "general.launchAtStartup",
  "general.runInBackground",
  "network.historyEnabled",
  "network.resolveHostnames",
  "usb.notifyUntrusted",
  "usb.watchEnabled",
  "battery.notify",
  "logs.aiEnabled",
  "screentime.enabled",
  "battery.chargeAnimation",
  "battery.chargeSound",
  "health.coolingActive",
  "updates.autoCheck",
  "vuln.onlineMatching",
  "hearing.enabled",
  "companion.enabled",
  "media.autoListen",
  "media.lyricsOnline",
  "media.artistOnline",
  "security.tripwire",
  "media.idleKeepAwake",
  "media.desktopWaves",
  "media.wavesOnTop",
  "lan.newDeviceAlerts",
  "protection.restoreBeforeChanges",
]);

const INT_RANGES: Record<string, [number, number]> = {
  "retention.days": [1, 365],
  "media.idleVisualizer": [0, 60],
  "network.refreshSecs": [2, 300],
  "battery.sampleSecs": [15, 3600],
  "battery.lowPercent": [5, 50],
  "battery.highTempC": [30, 70],
  "vuln.autoScanHours": [0, 168],
  "screentime.dailyGoalMins": [0, 1440],
  "diagnostics.autoCheckMins": [0, 240],
  "notifications.lastSeenId": [0, 2 ** 31],
  "health.tempAlertC": [60, 105],
  "health.savedMaxStateAc": [5, 100],
  "health.savedMaxStateDc": [5, 100],
  "maintenance.intervalMonths": [1, 24],
};

export function validateSetting(key: string, v: unknown): void {
  if (!(key in SETTING_DEFAULTS)) throw invalid(`unknown setting ${key}`);
  if (BOOL_KEYS.has(key)) {
    if (typeof v !== "boolean") throw invalid(`${key}: expected boolean`);
    return;
  }
  if (key in INT_RANGES) {
    const [lo, hi] = INT_RANGES[key];
    requireInt(v, key, lo, hi);
    return;
  }
  if (key === "media.wavesEdge") {
    requireOneOf(v, key, ["bottom", "top", "left", "right"] as const);
    return;
  }
  if (key === "media.wavesStyle") {
    const s = v as { preset?: unknown; c1?: unknown; c2?: unknown; opacity?: unknown };
    const hex = (x: unknown) => typeof x === "string" && /^#[0-9a-f]{6}$/i.test(x);
    if (!s || typeof s !== "object" || !["orbit", "rainbow", "fire", "ice", "neon", "sunset", "white", "custom"].includes(s.preset as string) || !hex(s.c1) || !hex(s.c2) || typeof s.opacity !== "number" || s.opacity < 0.15 || s.opacity > 1)
      throw invalid(`${key}: a preset, two #rrggbb colours and an opacity from 0.15 to 1`);
    return;
  }
  if (key === "spotify.clientId") {
    // A Spotify app's Client ID: 32 hex characters (public; there is no secret with PKCE).
    if (typeof v !== "string" || (v !== "" && !/^[0-9a-f]{32}$/i.test(v))) throw invalid(`${key}: a 32-character Client ID from developer.spotify.com`);
    return;
  }
  if (key === "usb.onInsert") {
    requireOneOf(v, key, ["open", "notify", "off"] as const);
    return;
  }
  if (key === "general.font") {
    requireOneOf(v, key, ["orbit", "windows", "grotesk", "technical"] as const);
    return;
  }
  if (key === "general.theme") {
    requireOneOf(v, key, ["dark", "light", "system"] as const);
    return;
  }
  if (key === "profile.displayName") {
    if (typeof v !== "string" || v.length > 40 || /[<>\u0000-\u001f]/.test(v)) throw invalid(`${key}: up to 40 characters`);
    return;
  }
  if (key === "vuln.lastCheck") {
    if (typeof v !== "string" || (v !== "" && Number.isNaN(Date.parse(v)))) throw invalid(`${key}: expected a timestamp`);
    return;
  }
  if (key === "maintenance.lastCleaned") {
    if (typeof v !== "string" || (v !== "" && !/^\d{4}-\d{2}-\d{2}$/.test(v))) throw invalid(`${key}: expected YYYY-MM-DD`);
    return;
  }
  if (key === "updates.feedUrl") {
    if (typeof v !== "string" || v.length > 500 || (v !== "" && !/^https:\/\/[^\s"'<>]+$/i.test(v))) throw invalid(`${key}: expected an https:// URL`);
    return;
  }
  if (key === "diagnostics.publicTargets") {
    if (!Array.isArray(v) || v.length > 8 || !v.every(validHost)) throw invalid(`${key}: expected up to 8 hostnames or IP addresses`);
    return;
  }
  if (key === "diagnostics.dnsTestDomain") {
    if (!validHost(v)) throw invalid(`${key}: expected a hostname`);
    return;
  }
  if (key === "ai.provider") {
    requireOneOf(v, key, ["", "ollama", "lmstudio"] as const);
    return;
  }
  if (key === "ai.model") {
    if (typeof v !== "string" || v.length > 200 || !/^[\w.:/@+-]*$/.test(v)) throw invalid(`${key}: expected a model name`);
    return;
  }
  if (key === "costs.config") {
    validateCostConfig(v);
    return;
  }
  if (key === "automation.rules") {
    validateRules(v);
    return;
  }
  throw invalid(`no validator for ${key}`);
}
