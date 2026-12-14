// Software vulnerability matching against the NIST National Vulnerability Database (NVD).
//
// Only programs ORBIT can identify exactly (a curated name → CPE vendor:product map) are checked.
// NVD's own version filter is loose, so every result is re-verified locally against the CVE's
// vulnerable configurations (exact version or version range). A finding is "confirmed" only when
// that check passes; name similarity alone never produces a finding. Sending product names and
// versions to nvd.nist.gov needs the user's consent (Settings › Privacy or the page's prompt).
import { net } from "electron";
import { now, type Db } from "../db/database";
import { getSetting, recordActivity, setSetting } from "../db/repo";
import { denied } from "../lib/errors";
import { emit } from "./events";
import * as software from "./software";

interface CpeRule {
  /** Matched against the program name. */
  name: RegExp;
  vendor: string;
  product: string;
  /** Optional: matched against the publisher too, to avoid look-alikes. */
  publisher?: RegExp;
  /** Turn the installed version into NVD's version scheme. */
  version?: (v: string, name: string) => string | null;
  /**
   * The product's name as CVE descriptions write it. Enables "possible" matches for CVEs NVD hasn't
   * analysed yet, only when the description also states an affected version range.
   */
  phrase?: string;
}

const first = (n: number) => (v: string) => v.split(/[.\-+ ]/).filter((p) => /^\d+$/.test(p)).slice(0, n).join(".") || null;
const fromName = (re: RegExp) => (_v: string, name: string) => name.match(re)?.[1] ?? null;
const numericPrefix = (v: string) => v.match(/^\d+(\.\d+)*/)?.[0] ?? null;

/** Programs ORBIT can identify exactly. Order matters: first match wins. */
export const CPE_RULES: CpeRule[] = [
  { name: /^vlc media player/i, vendor: "videolan", product: "vlc_media_player", version: first(3), phrase: "VLC media player" },
  { name: /^7-zip\b/i, vendor: "7-zip", product: "7-zip", version: numericPrefix, phrase: "7-Zip" },
  { name: /^git$/i, vendor: "git-scm", product: "git", version: first(3), phrase: "Git for Windows" },
  { name: /^node\.js$/i, vendor: "nodejs", product: "node.js", version: first(3), phrase: "Node.js" },
  { name: /^python 3\.\d+\.\d+( \(64-bit\)| \(32-bit\))?$/i, vendor: "python", product: "python", publisher: /python software foundation/i, version: fromName(/python (3\.\d+\.\d+)/i) },
  { name: /^docker desktop$/i, vendor: "docker", product: "desktop", version: first(3), phrase: "Docker Desktop" },
  { name: /^vmware workstation/i, vendor: "vmware", product: "workstation", version: first(3), phrase: "VMware Workstation" },
  { name: /^brave$/i, vendor: "brave", product: "brave", phrase: "Brave Browser", version: (v) => (v.split(".").length >= 4 ? v.split(".").slice(1).join(".") : v) },
  { name: /^opera gx/i, vendor: "opera", product: "opera_gx", version: first(4) },
  { name: /^opera stable/i, vendor: "opera", product: "opera_browser", version: first(4) },
  { name: /^microsoft edge$/i, vendor: "microsoft", product: "edge_chromium", version: first(4), phrase: "Microsoft Edge" },
  { name: /^google chrome$/i, vendor: "google", product: "chrome", version: first(4), phrase: "Google Chrome" },
  { name: /^mozilla firefox/i, vendor: "mozilla", product: "firefox", version: first(3), phrase: "Firefox" },
  { name: /^mozilla thunderbird/i, vendor: "mozilla", product: "thunderbird", version: first(3) },
  { name: /^notepad\+\+/i, vendor: "notepad-plus-plus", product: "notepad\\+\\+", version: first(3), phrase: "Notepad++" },
  { name: /^winrar/i, vendor: "rarlab", product: "winrar", version: first(2), phrase: "WinRAR" },
  { name: /^ultravnc/i, vendor: "uvnc", product: "ultravnc", version: first(4), phrase: "UltraVNC" },
  { name: /^discord$/i, vendor: "discord", product: "discord", version: first(3) },
  { name: /^microsoft visual studio code/i, vendor: "microsoft", product: "visual_studio_code", version: first(3), phrase: "Visual Studio Code" },
  { name: /^putty\b/i, vendor: "putty", product: "putty", version: first(2) },
  { name: /^winscp/i, vendor: "winscp", product: "winscp", version: first(3) },
  { name: /^filezilla/i, vendor: "filezilla-project", product: "filezilla_client", version: first(3) },
  { name: /^wireshark/i, vendor: "wireshark", product: "wireshark", version: first(3), phrase: "Wireshark" },
  { name: /^teamviewer/i, vendor: "teamviewer", product: "teamviewer", version: first(3) },
  { name: /^anydesk/i, vendor: "anydesk", product: "anydesk", version: first(3) },
  { name: /^keepass\b/i, vendor: "keepass", product: "keepass", version: first(3) },
  { name: /^libreoffice/i, vendor: "libreoffice", product: "libreoffice", version: first(3) },
  { name: /^gimp\b/i, vendor: "gimp", product: "gimp", version: first(3) },
  { name: /^audacity/i, vendor: "audacityteam", product: "audacity", version: first(3) },
  { name: /^obs studio/i, vendor: "obsproject", product: "obs_studio", version: first(3) },
  { name: /^foxit pdf reader/i, vendor: "foxit", product: "pdf_reader", version: first(4) },
  { name: /^oracle vm virtualbox|^virtualbox/i, vendor: "oracle", product: "vm_virtualbox", version: first(3) },
  { name: /^nmap\b/i, vendor: "nmap", product: "nmap", version: first(2) },
  { name: /^burp suite/i, vendor: "portswigger", product: "burp_suite", version: first(3) },
  { name: /^ngrok$/i, vendor: "ngrok", product: "ngrok", version: first(3), phrase: "ngrok" },
  { name: /^ollama\b/i, vendor: "ollama", product: "ollama", version: first(3), phrase: "Ollama" },
  { name: /^cursor\b/i, vendor: "anysphere", product: "cursor", publisher: /anysphere/i, version: first(3), phrase: "Cursor" },
  { name: /^pycharm\b/i, vendor: "jetbrains", product: "pycharm", version: fromName(/pycharm (\d{4}\.\d+(\.\d+)?)/i) },
  { name: /^intellij idea/i, vendor: "jetbrains", product: "intellij_idea", version: fromName(/(\d{4}\.\d+(\.\d+)?)/) },
  { name: /^slack\b/i, vendor: "slack", product: "slack", version: first(3) },
  { name: /^telegram desktop/i, vendor: "telegram", product: "telegram_desktop", version: first(3) },
  { name: /^steam$/i, vendor: "valvesoftware", product: "steam_client", version: first(4) },
  { name: /^zoom workplace|^zoom$/i, vendor: "zoom", product: "workplace_desktop", version: first(3) },
  { name: /^5319275a\.whatsappdesktop$|^whatsapp$/i, vendor: "whatsapp", product: "whatsapp_desktop", version: first(3) },
  { name: /^microsoft onedrive$/i, vendor: "microsoft", product: "onedrive", version: first(4) },
];

export interface Recognized {
  app: software.InstalledApp;
  vendor: string;
  product: string;
  version: string;
  phrase?: string;
}

export function recognize(apps: software.InstalledApp[]): Recognized[] {
  const out: Recognized[] = [];
  const seen = new Set<string>();
  for (const app of apps) {
    if (!app.version) continue;
    const rule = CPE_RULES.find((r) => r.name.test(app.name.trim()) && (!r.publisher || r.publisher.test(app.publisher ?? "")));
    if (!rule) continue;
    const version = rule.version ? rule.version(app.version, app.name) : app.version;
    if (!version || !/^\d/.test(version)) continue;
    const key = `${rule.vendor}:${rule.product}:${version}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ app, vendor: rule.vendor, product: rule.product, version, phrase: rule.phrase });
  }
  return out;
}

// ------------------------------------------------------------ version maths

/** Splits "1.2.3a" into [1, 2, 3, "a"] so mixed versions compare sensibly. */
function tokens(v: string): (number | string)[] {
  return (v.toLowerCase().match(/\d+|[a-z]+/g) ?? []).map((t) => (/^\d+$/.test(t) ? Number(t) : t));
}

export function compareVersions(a: string, b: string): number {
  const x = tokens(a);
  const y = tokens(b);
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const p = x[i];
    const q = y[i];
    if (p === undefined) return typeof q === "string" ? 1 : q === 0 ? 0 : -1; // 1.0 < 1.0.1, but 1.0 > 1.0rc
    if (q === undefined) return typeof p === "string" ? -1 : p === 0 ? 0 : 1;
    if (p === q) continue;
    if (typeof p === "number" && typeof q === "number") return p < q ? -1 : 1;
    if (typeof p === "number") return 1; // release beats pre-release letter
    if (typeof q === "number") return -1;
    return p < q ? -1 : 1;
  }
  return 0;
}

export interface CpeMatch {
  vulnerable: boolean;
  criteria: string;
  versionStartIncluding?: string;
  versionStartExcluding?: string;
  versionEndIncluding?: string;
  versionEndExcluding?: string;
}

/** Unescapes a CPE 2.3 component ("notepad\+\+" → "notepad++"). */
const unescapeCpe = (s: string) => s.replace(/\\(.)/g, "$1");

/** Does this NVD cpeMatch entry cover vendor:product at `version`? Returns the affected range text when it does. */
export function matchesVersion(m: CpeMatch, vendor: string, product: string, version: string): string | null {
  if (!m.vulnerable) return null;
  const parts = m.criteria.split(/(?<!\\):/);
  if (parts[2] !== "a" || unescapeCpe(parts[3]) !== unescapeCpe(vendor) || unescapeCpe(parts[4]) !== unescapeCpe(product)) return null;
  const exact = parts[5];
  if (exact && exact !== "*" && exact !== "-") return compareVersions(version, unescapeCpe(exact)) === 0 ? `= ${unescapeCpe(exact)}` : null;
  const { versionStartIncluding: si, versionStartExcluding: se, versionEndIncluding: ei, versionEndExcluding: ee } = m;
  if (!si && !se && !ei && !ee) return null; // "all versions" with no range is too vague to call confirmed
  if (si && compareVersions(version, si) < 0) return null;
  if (se && compareVersions(version, se) <= 0) return null;
  if (ei && compareVersions(version, ei) > 0) return null;
  if (ee && compareVersions(version, ee) >= 0) return null;
  const lo = si ? `≥ ${si}` : se ? `> ${se}` : "";
  const hi = ee ? `< ${ee}` : ei ? `≤ ${ei}` : "";
  return [lo, hi].filter(Boolean).join(", ");
}

/**
 * For CVEs NVD hasn't analysed (no configurations yet): the affected range as the description
 * states it, e.g. "VLC media player 3.0.20 and earlier", "Google Chrome prior to 120.0.6099.109",
 * "Ollama before 0.1.34", "Notepad++ through 8.6.4". Requires the product phrase right before the
 * version statement, so a product merely being mentioned never counts.
 */
export function describedRange(description: string, phrase: string, version: string): string | null {
  const esc = phrase.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  // Dotted versions only, and not the start of a date ("before 2024-10-03" is not a version).
  const v = "(\\d+(?:\\.\\d+)+[a-z]?)(?![\\d.-]*\\d)";
  const pats: [RegExp, (x: string) => boolean, (x: string) => string][] = [
    [new RegExp(`${esc}(?: for \\w+)?(?: version)? ${v} and (?:earlier|prior|below|older)`, "i"), (x) => compareVersions(version, x) <= 0, (x) => `≤ ${x}`],
    [new RegExp(`${esc}(?: for \\w+)?(?: versions?)? (?:prior to|before|below|older than|<) ?${v}`, "i"), (x) => compareVersions(version, x) < 0, (x) => `< ${x}`],
    [new RegExp(`${esc}(?: for \\w+)?(?: versions?)? (?:through|up to(?: and including)?|<=) ?${v}`, "i"), (x) => compareVersions(version, x) <= 0, (x) => `≤ ${x}`],
  ];
  for (const [re, ok, label] of pats) {
    const m = description.match(re);
    if (m && ok(m[1])) {
      // Very old fixed-in versions with a much older major (e.g. "before 2.0" for 3.x) are naturally excluded by ok().
      return label(m[1]);
    }
  }
  return null;
}

// ------------------------------------------------------------ NVD

interface NvdCve {
  id: string;
  published: string;
  lastModified: string;
  vulnStatus?: string;
  cisaExploitAdd?: string;
  cisaVulnerabilityName?: string;
  descriptions: { lang: string; value: string }[];
  metrics?: Record<string, { cvssData: { baseScore: number; baseSeverity?: string }; baseSeverity?: string }[]>;
  configurations?: { nodes: { cpeMatch: CpeMatch[] }[] }[];
}

export interface Finding {
  id: string;
  appId: string;
  appName: string;
  installedVersion: string;
  advisoryId: string;
  severity: "critical" | "high" | "medium" | "low" | "unknown";
  cvssScore: number | null;
  affectedRange: string;
  summary: string;
  sourceUrl: string;
  publishedAt: string | null;
  exploited: boolean;
  confidence: "confirmed" | "possible";
  status: "open" | "acknowledged" | "resolved" | "false_positive";
  remediation: string | null;
  foundAt: string;
}

function scoreOf(c: NvdCve): { score: number | null; severity: Finding["severity"] } {
  for (const k of ["cvssMetricV40", "cvssMetricV31", "cvssMetricV30", "cvssMetricV2"]) {
    const m = c.metrics?.[k]?.[0];
    if (!m) continue;
    const score = m.cvssData.baseScore;
    const sev = (m.cvssData.baseSeverity ?? m.baseSeverity ?? "").toLowerCase();
    const severity = (["critical", "high", "medium", "low"].includes(sev) ? sev : score >= 9 ? "critical" : score >= 7 ? "high" : score >= 4 ? "medium" : "low") as Finding["severity"];
    return { score, severity };
  }
  return { score: null, severity: "unknown" };
}

/** Turns NVD results for one program into verified findings. */
export function verify(cves: NvdCve[], r: Recognized, foundAt: string): Finding[] {
  const out: Finding[] = [];
  for (const c of cves) {
    if (c.vulnStatus === "Rejected") continue;
    let range: string | null = null;
    let fix: string | null = null;
    for (const cfg of c.configurations ?? [])
      for (const node of cfg.nodes)
        for (const m of node.cpeMatch) {
          const hit = matchesVersion(m, r.vendor, r.product, r.version);
          if (hit != null && range == null) {
            range = hit;
            fix = m.versionEndExcluding ? `Update to ${m.versionEndExcluding} or later.` : m.versionEndIncluding ? `Update to a version newer than ${m.versionEndIncluding}.` : null;
          }
        }
    let confidence: Finding["confidence"] = "confirmed";
    if (range == null && !(c.configurations ?? []).length && r.phrase) {
      const en = c.descriptions.find((d) => d.lang === "en")?.value ?? "";
      const d = describedRange(en, r.phrase, r.version);
      if (d) {
        range = d;
        confidence = "possible";
        const fixed = d.startsWith("<") ? d.slice(2) : null;
        fix = fixed ? `Update to ${fixed} or later.` : "Update to the latest version.";
      }
    }
    if (range == null) continue;
    const { score, severity } = scoreOf(c);
    out.push({
      id: `${c.id}|${r.app.id}`,
      appId: r.app.id,
      appName: r.app.name,
      installedVersion: r.version,
      advisoryId: c.id,
      severity,
      cvssScore: score,
      affectedRange: range,
      summary: (c.descriptions.find((d) => d.lang === "en")?.value ?? "").slice(0, 600),
      sourceUrl: `https://nvd.nist.gov/vuln/detail/${c.id}`,
      publishedAt: c.published ?? null,
      exploited: !!c.cisaExploitAdd,
      confidence,
      status: "open",
      remediation: fix,
      foundAt,
    });
  }
  return out;
}

const NVD = "https://services.nvd.nist.gov/rest/json/cves/2.0";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** Public NVD API without a key: 5 requests per rolling 30 s. */
const GAP_MS = 6500;

async function fetchPaged(query: string, maxPages: number): Promise<NvdCve[]> {
  const all: NvdCve[] = [];
  for (let start = 0, page = 0; page < maxPages; page++) {
    if (page) await sleep(GAP_MS);
    const url = `${NVD}?${query}&noRejected&resultsPerPage=2000&startIndex=${start}`;
    let res: Response | null = null;
    for (let attempt = 0; attempt < 3; attempt++) {
      res = await net.fetch(url, { headers: { "User-Agent": "ORBIT-desktop" }, cache: "no-store" });
      if (res.status !== 403 && res.status !== 503 && res.status !== 429) break;
      await sleep(12_000); // rate limited: back off and retry
    }
    if (!res || !res.ok) throw new Error(`NVD answered ${res?.status ?? "nothing"}`);
    const j = (await res.json()) as { totalResults: number; resultsPerPage: number; vulnerabilities: { cve: NvdCve }[] };
    all.push(...j.vulnerabilities.map((v) => v.cve));
    start += j.resultsPerPage || 2000;
    if (start >= j.totalResults) break;
  }
  return all;
}

/**
 * Every CVE NVD links to the product (all versions; NVD's own version filter is unreliable, so
 * ranges are checked locally), plus, for products with a known phrase, CVEs that mention it but
 * haven't been analysed yet.
 */
async function fetchCves(r: Recognized): Promise<NvdCve[]> {
  const byProduct = await fetchPaged(`virtualMatchString=${encodeURIComponent(`cpe:2.3:a:${r.vendor}:${r.product}`)}`, 4);
  if (!r.phrase) return byProduct;
  await sleep(GAP_MS);
  const seen = new Set(byProduct.map((c) => c.id));
  const byText = await fetchPaged(`keywordSearch=${encodeURIComponent(r.phrase)}&keywordExactMatch`, 2).catch(() => [] as NvdCve[]);
  return [...byProduct, ...byText.filter((c) => !seen.has(c.id) && !(c.configurations ?? []).length)];
}

// ------------------------------------------------------------ state + storage

export interface VulnStatus {
  enabled: boolean;
  state: "idle" | "checking" | "done" | "error";
  checkedAt: string | null;
  recognized: { appId: string; name: string; version: string; cpe: string }[];
  progress: { done: number; total: number; current: string | null } | null;
  error: string | null;
  counts: { critical: number; high: number; medium: number; low: number; unknown: number; exploited: number; apps: number };
}

let running: Promise<void> | null = null;
let progress: VulnStatus["progress"] = null;
let lastError: string | null = null;

export function findings(db: Db): Finding[] {
  return db
    .all<Omit<Finding, "exploited" | "summary"> & { remediation: string | null; summary_exploited: string | null }>(
      `SELECT id, app_id AS appId, app_name AS appName, installed_version AS installedVersion, advisory_id AS advisoryId, severity,
              cvss_score AS cvssScore, affected_range AS affectedRange, source_url AS sourceUrl, published_at AS publishedAt,
              match_confidence AS confidence, status, remediation, found_at AS foundAt, updated_at AS summary_exploited
       FROM vulnerability_finding ORDER BY COALESCE(cvss_score, 0) DESC, published_at DESC`,
    )
    .map((r) => {
      // updated_at carries "exploited|summary" (the table predates these fields).
      const meta = r.summary_exploited ?? "";
      const bar = meta.indexOf("|");
      const { summary_exploited: _drop, ...rest } = r;
      void _drop;
      return { ...rest, exploited: meta.slice(0, bar) === "1", summary: bar >= 0 ? meta.slice(bar + 1) : "" } as Finding;
    });
}

export function status(db: Db): VulnStatus {
  const enabled = getSetting<boolean>(db, "vuln.onlineMatching");
  const checkedAt = getSetting<string>(db, "vuln.lastCheck") || null;
  const rec = recognize(software.cached(db));
  const open = findings(db).filter((f) => f.status === "open" || f.status === "acknowledged");
  const counts = { critical: 0, high: 0, medium: 0, low: 0, unknown: 0, exploited: 0, apps: new Set(open.map((f) => f.appId)).size };
  for (const f of open) {
    counts[f.severity]++;
    if (f.exploited) counts.exploited++;
  }
  return {
    enabled,
    state: running ? "checking" : lastError ? "error" : checkedAt ? "done" : "idle",
    checkedAt,
    recognized: rec.map((r) => ({ appId: r.app.id, name: r.app.name, version: r.version, cpe: `${r.vendor}:${r.product}` })),
    progress,
    error: lastError,
    counts,
  };
}

function store(db: Db, appId: string, list: Finding[]) {
  db.tx(() => {
    // Keep the user's own decisions (acknowledged / false positive) across re-checks.
    const keep = new Map(db.all<{ id: string; status: string }>("SELECT id, status FROM vulnerability_finding WHERE app_id = ?", appId).map((r) => [r.id, r.status]));
    db.run("DELETE FROM vulnerability_finding WHERE app_id = ?", appId);
    for (const f of list) {
      const st = keep.get(f.id);
      db.run(
        `INSERT INTO vulnerability_finding (id, app_id, app_name, installed_version, advisory_id, severity, cvss_score, affected_range, source,
           source_url, published_at, updated_at, match_confidence, status, remediation, found_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        f.id,
        f.appId,
        f.appName,
        f.installedVersion,
        f.advisoryId,
        f.severity,
        f.cvssScore,
        f.affectedRange,
        "NIST NVD",
        f.sourceUrl,
        f.publishedAt,
        `${f.exploited ? 1 : 0}|${f.summary}`,
        f.confidence,
        st === "acknowledged" || st === "false_positive" ? st : "open",
        f.remediation,
        f.foundAt,
      );
    }
  });
}

/** Check every recognised program against NVD. Runs in the background; progress via vuln://progress. */
export function check(db: Db, opts: { consent?: boolean } = {}): Promise<void> {
  if (opts.consent) setSetting(db, "vuln.onlineMatching", true);
  if (!getSetting<boolean>(db, "vuln.onlineMatching")) throw denied("Online vulnerability matching is off. Turn it on to send recognised program names and versions to the NIST NVD.");
  if (running) return running;
  lastError = null;
  running = (async () => {
    const rec = recognize(software.cached(db));
    const ts = now();
    progress = { done: 0, total: rec.length, current: null };
    emit("vuln://progress", progress);
    // Programs no longer recognised (uninstalled or renamed) lose their old findings.
    const ids = new Set(rec.map((r) => r.app.id));
    for (const row of db.all<{ app_id: string }>("SELECT DISTINCT app_id FROM vulnerability_finding")) if (!ids.has(row.app_id)) db.run("DELETE FROM vulnerability_finding WHERE app_id = ?", row.app_id);
    let total = 0;
    let failed = 0;
    for (const [i, r] of rec.entries()) {
      progress = { done: i, total: rec.length, current: r.app.name };
      emit("vuln://progress", progress);
      try {
        const list = verify(await fetchCves(r), r, ts);
        store(db, r.app.id, list);
        total += list.length;
      } catch (e) {
        failed++;
        lastError = `${r.app.name}: ${(e as Error).message}`;
      }
      if (i < rec.length - 1) await sleep(GAP_MS);
    }
    progress = null;
    if (failed < rec.length) {
      setSetting(db, "vuln.lastCheck", now());
      if (failed === 0) lastError = null;
    }
    const st = status(db);
    recordActivity(db, {
      module: "vuln",
      kind: "vuln_check",
      severity: st.counts.critical || st.counts.exploited ? "warning" : st.counts.high ? "notice" : "info",
      title: total ? `Vulnerability check: ${total} known vulnerabilit${total === 1 ? "y" : "ies"} in ${st.counts.apps} program${st.counts.apps === 1 ? "" : "s"}` : `Vulnerability check: no known vulnerabilities in ${rec.length} recognised programs`,
      detail: `Checked ${rec.length} programs against the NIST NVD${failed ? `; ${failed} could not be checked` : ""}. Only exact product and version-range matches are reported.`,
    });
    emit("vuln://progress", null);
  })().finally(() => (running = null));
  return running;
}

export function setStatus(db: Db, id: string, st: "open" | "acknowledged" | "false_positive") {
  db.run("UPDATE vulnerability_finding SET status = ? WHERE id = ?", st, id);
}

