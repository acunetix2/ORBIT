// Installed software inventory (first stage of the Software Vulnerability Monitor).
import { now, type Db } from "../db/database";
import { recordActivity } from "../db/repo";
import { normalizeAppName, stableId } from "../lib/parsers";
import { ps } from "../platform/powershell";

export interface InstalledApp {
  id: string;
  name: string;
  normalizedName: string;
  version: string | null;
  publisher: string | null;
  installDate: string | null;
  installLocation: string | null;
  source: string;
  scannedAt: string;
}

const blank = (s: string | null | undefined) => (s && s.trim() ? s.trim() : null);

export async function scan(db: Db): Promise<InstalledApp[]> {
  const raw = await ps<{ n: string; v: string; pub: string; d: string | null; loc: string; s: string }>("apps", {}, 120_000);
  const ts = now();
  const seen = new Set<string>();
  const apps: InstalledApp[] = [];
  for (const r of raw) {
    const name = blank(r.n);
    if (!name) continue;
    const version = blank(r.v);
    const key = `${name.toLowerCase()}|${version}`;
    if (seen.has(key)) continue;
    seen.add(key);
    apps.push({
      id: `app-${stableId(name, version, r.s)}`,
      name,
      normalizedName: normalizeAppName(name),
      version,
      publisher: blank(r.pub)?.replace(/^CN=([^,]+).*$/, "$1") ?? null, // MSIX publishers are X.500 names
      installDate: blank(r.d),
      installLocation: blank(r.loc),
      source: r.s,
      scannedAt: ts,
    });
  }
  apps.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));
  db.tx(() => {
    db.run("DELETE FROM installed_application");
    for (const a of apps) {
      db.run(
        `INSERT OR REPLACE INTO installed_application (id, name, normalized_name, version, publisher, install_date, install_location, source, scanned_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        a.id, a.name, a.normalizedName, a.version, a.publisher, a.installDate, a.installLocation, a.source, a.scannedAt,
      );
    }
  });
  recordActivity(db, {
    module: "vuln",
    kind: "inventory_scan",
    severity: "info",
    title: `Software inventory scanned: ${apps.length} applications`,
    detail: "Sources: Windows Uninstall registry keys (machine 64/32-bit, current user) and Microsoft Store (MSIX) packages for the current user.",
  });
  return apps;
}

export function cached(db: Db): InstalledApp[] {
  return db.all<InstalledApp>(
    `SELECT id, name, normalized_name AS normalizedName, version, publisher, install_date AS installDate,
            install_location AS installLocation, source, scanned_at AS scannedAt
     FROM installed_application ORDER BY name COLLATE NOCASE`,
  );
}
