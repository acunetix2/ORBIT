// Log parsing and pattern detection. Original lines are always preserved in `raw`.
import type { WinEvent } from "@/shared/types";

export type Level = "critical" | "error" | "warning" | "info" | "debug" | "unknown";

export interface LogEntry {
  idx: number;
  line: number | null;
  ts: string | null; // ISO when parseable
  tsRaw: string | null;
  level: Level;
  source: string | null;
  eventId: string | null;
  message: string;
  raw: string;
  signature: string;
}

const LEVEL_WORDS: [RegExp, Level][] = [
  [/\b(FATAL|CRIT(?:ICAL)?|EMERG(?:ENCY)?|ALERT|PANIC)\b/i, "critical"],
  [/\b(ERROR|ERR|SEVERE|FAIL(?:ED|URE)?)\b/i, "error"],
  [/\b(WARN(?:ING)?)\b/i, "warning"],
  [/\b(INFO|NOTICE|INFORMATION)\b/i, "info"],
  [/\b(DEBUG|TRACE|VERBOSE|FINE)\b/i, "debug"],
];

export function levelFrom(v: unknown): Level {
  if (typeof v === "number") return v >= 50 ? "critical" : v >= 40 ? "error" : v >= 30 ? "warning" : v >= 20 ? "info" : "debug"; // pino/bunyan scale
  const s = String(v ?? "").toLowerCase();
  if (/^(fatal|crit|critical|emerg|alert|panic)/.test(s)) return "critical";
  if (/^(err|error|severe)/.test(s)) return "error";
  if (/^warn/.test(s)) return "warning";
  if (/^(info|notice|information)/.test(s)) return "info";
  if (/^(debug|trace|verbose|fine)/.test(s)) return "debug";
  return "unknown";
}

/** Windows Event Log levels: 1 Critical, 2 Error, 3 Warning, 4 Information, 5 Verbose (0 = LogAlways). */
export const winLevel = (n: number): Level => (n === 1 ? "critical" : n === 2 ? "error" : n === 3 ? "warning" : n === 5 ? "debug" : "info");

const MONTHS: Record<string, number> = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11 };
const TS_PATTERNS: { re: RegExp; parse: (m: RegExpMatchArray) => Date | null }[] = [
  {
    // ISO 8601 / RFC 3339 and "2024-01-02 10:11:12,345"
    re: /(\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:[.,]\d{1,9})?(?:Z|[+-]\d{2}:?\d{2})?)/,
    parse: (m) => {
      let s = m[1].replace(",", ".").replace(" ", "T").replace(/([+-]\d{2})(\d{2})$/, "$1:$2");
      s = s.replace(/(\.\d{3})\d+/, "$1");
      const d = new Date(s);
      return Number.isNaN(d.getTime()) ? null : d;
    },
  },
  {
    // 2024/01/02 10:11:12
    re: /(\d{4})\/(\d{2})\/(\d{2})[ T](\d{2}):(\d{2}):(\d{2})/,
    parse: (m) => new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]),
  },
  {
    // Apache/nginx: 10/Oct/2024:13:55:36 +0000
    re: /(\d{2})\/([A-Za-z]{3})\/(\d{4}):(\d{2}):(\d{2}):(\d{2}) ([+-]\d{4})/,
    parse: (m) => {
      const mo = MONTHS[m[2].toLowerCase()];
      if (mo == null) return null;
      const d = new Date(`${m[3]}-${String(mo + 1).padStart(2, "0")}-${m[1]}T${m[4]}:${m[5]}:${m[6]}${m[7].slice(0, 3)}:${m[7].slice(3)}`);
      return Number.isNaN(d.getTime()) ? null : d;
    },
  },
  {
    // syslog: Oct 10 13:55:36 (year unknown: assume current year)
    re: /^([A-Z][a-z]{2}) {1,2}(\d{1,2}) (\d{2}):(\d{2}):(\d{2})/,
    parse: (m) => {
      const mo = MONTHS[m[1].toLowerCase()];
      return mo == null ? null : new Date(new Date().getFullYear(), mo, +m[2], +m[3], +m[4], +m[5]);
    },
  },
];

function findTimestamp(s: string): { iso: string; raw: string } | null {
  for (const p of TS_PATTERNS) {
    const m = s.slice(0, 80).match(p.re);
    if (m) {
      const d = p.parse(m);
      if (d) return { iso: d.toISOString(), raw: m[0] };
    }
  }
  return null;
}

/** Collapse variable parts so similar messages share one signature. */
export function signatureOf(msg: string): string {
  return msg
    .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, "<guid>")
    .replace(/\b\d{1,3}(?:\.\d{1,3}){3}(?::\d+)?\b/g, "<ip>")
    .replace(/\b0x[0-9a-f]+\b/gi, "<hex>")
    .replace(/\b[0-9a-f]{12,}\b/gi, "<hex>")
    .replace(/"[^"]{0,200}"|'[^']{0,200}'/g, "<str>")
    .replace(/(?:[A-Za-z]:\\|\/)(?:[^\s:]+[\\/])+[^\s:]*/g, "<path>")
    .replace(/\b\d+(?:\.\d+)?(?:ms|s|kb|mb|gb|%)?\b/gi, "<n>")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 300);
}

const JSON_TS = ["@timestamp", "timestamp", "time", "ts", "date", "datetime", "t"];
const JSON_LVL = ["level", "severity", "lvl", "loglevel", "log.level", "levelname"];
const JSON_MSG = ["message", "msg", "text", "log", "event"];
const JSON_SRC = ["logger", "source", "module", "name", "component", "service", "logger_name"];

function pick(o: Record<string, unknown>, keys: string[]): unknown {
  for (const k of keys) {
    if (k in o && o[k] != null && o[k] !== "") return o[k];
    if (k.includes(".")) {
      const [a, b] = k.split(".");
      const v = (o[a] as Record<string, unknown> | undefined)?.[b];
      if (v != null) return v;
    }
  }
  return undefined;
}

function parseJsonLine(raw: string): Omit<LogEntry, "idx" | "line" | "signature"> | null {
  if (!raw.startsWith("{")) return null;
  let o: Record<string, unknown>;
  try {
    o = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!o || typeof o !== "object" || Array.isArray(o)) return null;
  const tsv = pick(o, JSON_TS);
  let ts: string | null = null;
  if (typeof tsv === "number") ts = new Date(tsv > 1e12 ? tsv : tsv * 1000).toISOString();
  else if (typeof tsv === "string") ts = findTimestamp(tsv)?.iso ?? (Number.isNaN(Date.parse(tsv)) ? null : new Date(tsv).toISOString());
  const msg = pick(o, JSON_MSG);
  const err = (o.err ?? o.error) as { message?: string } | string | undefined;
  const message = [typeof msg === "string" ? msg : msg != null ? JSON.stringify(msg) : "", typeof err === "string" ? err : err?.message ?? ""].filter(Boolean).join(" | ") || raw;
  return {
    ts,
    tsRaw: tsv != null ? String(tsv) : null,
    level: levelFrom(pick(o, JSON_LVL)),
    source: (pick(o, JSON_SRC) as string | undefined)?.toString() ?? null,
    eventId: (o.event_id ?? o.eventId ?? o.code ?? null) as string | null,
    message,
    raw,
  };
}

function parseTextLine(raw: string): Omit<LogEntry, "idx" | "line" | "signature"> {
  const t = findTimestamp(raw);
  let rest = t ? raw.replace(t.raw, "").trim() : raw.trim();
  let level: Level = "unknown";
  const kv = rest.match(/\blevel=("?)(\w+)\1/i);
  if (kv) level = levelFrom(kv[2]);
  else {
    const head = rest.slice(0, 60);
    for (const [re, l] of LEVEL_WORDS) {
      if (re.test(head)) {
        level = l;
        break;
      }
    }
  }
  const src = rest.match(/^\[?([A-Za-z][\w.\-/]{1,60})\]?:\s/);
  rest = rest.replace(/^[\s\-:|[\]]+/, "");
  return { ts: t?.iso ?? null, tsRaw: t?.raw ?? null, level, source: src ? src[1] : null, eventId: null, message: rest || raw, raw };
}

const CONTINUATION = /^(\s+at\s|\s{2,}|\t|Caused by:|\s*\.\.\. \d+ more|Traceback|\s+File ")/;

/** Parse text (plain or JSON Lines). Stack-trace continuation lines join their entry. */
export function parseText(text: string, startLine = 1, startIdx = 0): LogEntry[] {
  const out: LogEntry[] = [];
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    if (!raw.trim()) continue;
    const prev = out[out.length - 1];
    if (prev && CONTINUATION.test(raw) && !raw.trimStart().startsWith("{")) {
      prev.raw += `\n${raw}`;
      prev.message += `\n${raw.trim()}`;
      continue;
    }
    const e = parseJsonLine(raw.trim()) ?? parseTextLine(raw);
    out.push({ ...e, idx: startIdx + out.length, line: startLine + i, signature: signatureOf(e.message.split("\n")[0]) });
  }
  return out;
}

export function fromWinEvents(evs: WinEvent[]): LogEntry[] {
  return evs.map((e, i) => {
    const message = (e.message ?? `(No message text. The ${e.provider} event provider's resources are not installed or not readable.)`).trim();
    return {
      idx: i,
      line: null,
      ts: e.ts,
      tsRaw: e.ts,
      level: winLevel(e.level),
      source: e.provider,
      eventId: String(e.eventId),
      message,
      raw: JSON.stringify(e),
      signature: `${e.provider}#${e.eventId}: ${signatureOf(message.split(/\r?\n/)[0])}`,
    };
  });
}

// ---------------------------------------------------------------- analysis

export interface Group {
  signature: string;
  count: number;
  level: Level;
  first: string | null;
  last: string | null;
  source: string | null;
  eventId: string | null;
  sampleIdx: number;
  indexes: number[];
}

const RANK: Record<Level, number> = { critical: 5, error: 4, warning: 3, info: 2, debug: 1, unknown: 0 };
export const levelRank = (l: Level) => RANK[l];

export function groupEntries(entries: LogEntry[]): Group[] {
  const m = new Map<string, Group>();
  for (const e of entries) {
    let g = m.get(e.signature);
    if (!g) {
      g = { signature: e.signature, count: 0, level: e.level, first: e.ts, last: e.ts, source: e.source, eventId: e.eventId, sampleIdx: e.idx, indexes: [] };
      m.set(e.signature, g);
    }
    g.count++;
    g.indexes.push(e.idx);
    if (RANK[e.level] > RANK[g.level]) g.level = e.level;
    if (e.ts && (!g.first || e.ts < g.first)) g.first = e.ts;
    if (e.ts && (!g.last || e.ts > g.last)) g.last = e.ts;
  }
  return [...m.values()].sort((a, b) => RANK[b.level] - RANK[a.level] || b.count - a.count);
}

export interface Spike {
  start: string;
  end: string;
  count: number;
  baseline: number;
}

/**
 * Detect bursts of error/critical entries: per-bucket counts at least 5 and more than
 * mean + 3 standard deviations. Bucket size adapts to the time span (min 1 minute).
 */
export function detectSpikes(entries: LogEntry[]): { spikes: Spike[]; bucketMs: number; series: { t: number; n: number }[] } {
  const errs = entries.filter((e) => e.ts && RANK[e.level] >= RANK.error).map((e) => new Date(e.ts!).getTime());
  if (errs.length < 5) return { spikes: [], bucketMs: 60_000, series: [] };
  const lo = Math.min(...errs);
  const hi = Math.max(...errs);
  const bucketMs = Math.max(60_000, Math.ceil((hi - lo) / 120 / 60_000) * 60_000);
  const n = Math.floor((hi - lo) / bucketMs) + 1;
  const counts = new Array<number>(n).fill(0);
  for (const t of errs) counts[Math.floor((t - lo) / bucketMs)]++;
  const mean = counts.reduce((a, b) => a + b, 0) / n;
  const sd = Math.sqrt(counts.reduce((a, b) => a + (b - mean) ** 2, 0) / n);
  const threshold = Math.max(5, mean + 3 * sd);
  const spikes: Spike[] = [];
  counts.forEach((c, i) => {
    if (c >= threshold && n > 2) spikes.push({ start: new Date(lo + i * bucketMs).toISOString(), end: new Date(lo + (i + 1) * bucketMs).toISOString(), count: c, baseline: mean });
  });
  return { spikes, bucketMs, series: counts.map((c, i) => ({ t: lo + i * bucketMs, n: c })) };
}

/** Entries within ±windowMs of `entry` (a "what else happened then" view). */
export function relatedEntries(entries: LogEntry[], entry: LogEntry, windowMs = 60_000): LogEntry[] {
  if (!entry.ts) return [];
  const t = new Date(entry.ts).getTime();
  return entries.filter((e) => e !== entry && e.ts && Math.abs(new Date(e.ts).getTime() - t) <= windowMs && RANK[e.level] >= RANK.warning).slice(0, 50);
}

// ---------------------------------------------------------------- sensitive data

const SECRET_PATTERNS: [string, RegExp][] = [
  ["password", /\b(pass(word|wd)?|pwd)\s*[=:]\s*\S+/i],
  ["API key or token", /\b(api[_-]?key|access[_-]?token|secret|auth[_-]?token|client[_-]?secret)\s*[=:]\s*["']?[A-Za-z0-9_\-./+]{8,}/i],
  ["bearer token", /\bBearer\s+[A-Za-z0-9\-._~+/]{16,}=*/],
  ["AWS access key", /\bAKIA[0-9A-Z]{16}\b/],
  ["private key", /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
  ["JWT", /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/],
  ["email address", /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/],
];

export function detectSensitive(text: string): string[] {
  const sample = text.length > 2_000_000 ? text.slice(0, 2_000_000) : text;
  return SECRET_PATTERNS.filter(([, re]) => re.test(sample)).map(([n]) => n);
}

export function redact(s: string): string {
  return s
    .replace(/\b(pass(word|wd)?|pwd|api[_-]?key|access[_-]?token|secret|auth[_-]?token|client[_-]?secret)(\s*[=:]\s*["']?)[^\s"',;]+/gi, "$1$3[REDACTED]")
    .replace(/\bBearer\s+[A-Za-z0-9\-._~+/]{16,}=*/g, "Bearer [REDACTED]")
    .replace(/\bAKIA[0-9A-Z]{16}\b/g, "[REDACTED-AWS-KEY]")
    .replace(/\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g, "[REDACTED-JWT]")
    .replace(/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g, "[REDACTED-PRIVATE-KEY]")
    .replace(/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g, "[REDACTED-EMAIL]");
}
