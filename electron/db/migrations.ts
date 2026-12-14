// Versioned schema migrations tracked with PRAGMA user_version.
// Never edit a shipped migration; append a new one. See DATA_MODEL.md.

export const MIGRATIONS: string[] = [
  // v1: initial schema covering every entity in DATA_MODEL.md
  `
  CREATE TABLE app_setting (
    key TEXT PRIMARY KEY, value_json TEXT NOT NULL, updated_at TEXT NOT NULL
  );

  CREATE TABLE notification_preference (
    event_kind TEXT PRIMARY KEY, enabled INTEGER NOT NULL DEFAULT 1,
    min_interval_secs INTEGER NOT NULL DEFAULT 300, last_sent_at TEXT
  );

  CREATE TABLE activity_event (
    id INTEGER PRIMARY KEY AUTOINCREMENT, ts TEXT NOT NULL, module TEXT NOT NULL, kind TEXT NOT NULL,
    severity TEXT NOT NULL DEFAULT 'info', title TEXT NOT NULL, detail TEXT, ref_id TEXT,
    source TEXT NOT NULL DEFAULT 'orbit'
  );
  CREATE INDEX idx_activity_ts ON activity_event(ts DESC);
  CREATE INDEX idx_activity_module ON activity_event(module, ts DESC);

  CREATE TABLE process_snapshot (
    id INTEGER PRIMARY KEY AUTOINCREMENT, observed_at TEXT NOT NULL, pid INTEGER NOT NULL,
    name TEXT NOT NULL, exe_path TEXT, platform TEXT NOT NULL
  );
  CREATE INDEX idx_process_snapshot_name ON process_snapshot(name);

  -- Aggregated connection history: one row per (process, protocol, remote endpoint).
  CREATE TABLE network_connection (
    id INTEGER PRIMARY KEY AUTOINCREMENT, process_name TEXT NOT NULL, exe_path TEXT, last_pid INTEGER,
    protocol TEXT NOT NULL, remote_addr TEXT NOT NULL, remote_port INTEGER NOT NULL, last_state TEXT,
    first_seen TEXT NOT NULL, last_seen TEXT NOT NULL, observations INTEGER NOT NULL DEFAULT 1,
    source TEXT NOT NULL DEFAULT 'Get-NetTCPConnection',
    UNIQUE(process_name, protocol, remote_addr, remote_port)
  );
  CREATE INDEX idx_netconn_last_seen ON network_connection(last_seen DESC);
  CREATE INDEX idx_netconn_process ON network_connection(process_name);

  CREATE TABLE usb_device (
    device_id TEXT PRIMARY KEY, name TEXT, manufacturer TEXT, vendor_id TEXT, product_id TEXT, serial TEXT,
    device_class TEXT, trust TEXT NOT NULL DEFAULT 'unknown' CHECK(trust IN ('trusted','untrusted','unknown')),
    first_seen TEXT NOT NULL, last_seen TEXT NOT NULL, connected INTEGER NOT NULL DEFAULT 0,
    source TEXT NOT NULL DEFAULT 'wmi'
  );
  CREATE INDEX idx_usb_last_seen ON usb_device(last_seen DESC);

  CREATE TABLE usb_device_event (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    device_id TEXT NOT NULL REFERENCES usb_device(device_id) ON DELETE CASCADE,
    ts TEXT NOT NULL,
    kind TEXT NOT NULL CHECK(kind IN ('connected','disconnected','trust_changed','first_seen'))
  );
  CREATE INDEX idx_usb_event_ts ON usb_device_event(ts DESC);

  CREATE TABLE installed_application (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, normalized_name TEXT NOT NULL, version TEXT, publisher TEXT,
    install_date TEXT, install_location TEXT, source TEXT NOT NULL, scanned_at TEXT NOT NULL
  );
  CREATE INDEX idx_app_norm ON installed_application(normalized_name);

  CREATE TABLE vulnerability_finding (
    id TEXT PRIMARY KEY, app_id TEXT NOT NULL, app_name TEXT NOT NULL, installed_version TEXT,
    advisory_id TEXT NOT NULL, severity TEXT NOT NULL, cvss_score REAL, affected_range TEXT,
    source TEXT NOT NULL, source_url TEXT, published_at TEXT, updated_at TEXT,
    match_confidence TEXT NOT NULL CHECK(match_confidence IN ('confirmed','possible')),
    status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open','acknowledged','resolved','false_positive')),
    remediation TEXT, found_at TEXT NOT NULL,
    UNIQUE(app_id, advisory_id)
  );
  CREATE INDEX idx_vuln_status ON vulnerability_finding(status, severity);

  CREATE TABLE managed_project (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, directory TEXT NOT NULL, profile TEXT NOT NULL DEFAULT 'custom',
    commands_json TEXT NOT NULL DEFAULT '[]', created_at TEXT NOT NULL, updated_at TEXT NOT NULL
  );

  CREATE TABLE managed_process (
    id TEXT PRIMARY KEY, project_id TEXT REFERENCES managed_project(id) ON DELETE SET NULL,
    label TEXT NOT NULL, program TEXT NOT NULL, args_json TEXT NOT NULL, cwd TEXT NOT NULL, pid INTEGER,
    started_at TEXT NOT NULL, ended_at TEXT, exit_code INTEGER, status TEXT NOT NULL
  );
  CREATE INDEX idx_managed_started ON managed_process(started_at DESC);

  CREATE TABLE log_source (
    id TEXT PRIMARY KEY, kind TEXT NOT NULL, label TEXT NOT NULL, location TEXT NOT NULL, added_at TEXT NOT NULL
  );

  -- Only bookmarked entries are persisted; raw logs are not stored by default.
  CREATE TABLE log_entry (
    id INTEGER PRIMARY KEY AUTOINCREMENT, source_id TEXT REFERENCES log_source(id) ON DELETE CASCADE,
    source_label TEXT, ts TEXT, severity TEXT, provider TEXT, event_id TEXT, message TEXT NOT NULL,
    raw TEXT NOT NULL, note TEXT, bookmarked_at TEXT NOT NULL
  );

  CREATE TABLE log_finding (
    id INTEGER PRIMARY KEY AUTOINCREMENT, source_id TEXT REFERENCES log_source(id) ON DELETE CASCADE,
    kind TEXT NOT NULL, signature TEXT NOT NULL, count INTEGER NOT NULL, first_ts TEXT, last_ts TEXT,
    note TEXT, created_at TEXT NOT NULL
  );

  CREATE TABLE battery_snapshot (
    id INTEGER PRIMARY KEY AUTOINCREMENT, ts TEXT NOT NULL, battery_index INTEGER NOT NULL,
    percent REAL, state TEXT, energy_wh REAL, energy_full_wh REAL, energy_design_wh REAL,
    energy_rate_w REAL, voltage_v REAL, temperature_c REAL, cycle_count INTEGER
  );
  CREATE INDEX idx_battery_ts ON battery_snapshot(ts DESC);

  CREATE TABLE network_diagnostic_run (
    id TEXT PRIMARY KEY, started_at TEXT NOT NULL, finished_at TEXT, target TEXT,
    status TEXT NOT NULL, summary TEXT
  );
  CREATE INDEX idx_diag_started ON network_diagnostic_run(started_at DESC);

  CREATE TABLE network_diagnostic_result (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    run_id TEXT NOT NULL REFERENCES network_diagnostic_run(id) ON DELETE CASCADE,
    ts TEXT NOT NULL, test TEXT NOT NULL, target TEXT,
    outcome TEXT NOT NULL CHECK(outcome IN ('pass','warn','fail','skipped','error')),
    metric_json TEXT, message TEXT NOT NULL
  );
  CREATE INDEX idx_diag_result_run ON network_diagnostic_result(run_id);
  `,
  // v2: screen time. Foreground seconds per app per local hour (no window titles or keystrokes).
  `
  CREATE TABLE app_usage (
    day TEXT NOT NULL, hour INTEGER NOT NULL, app_key TEXT NOT NULL,
    name TEXT NOT NULL, exe_path TEXT, seconds INTEGER NOT NULL,
    PRIMARY KEY (day, hour, app_key)
  );
  CREATE INDEX idx_app_usage_day ON app_usage(day);
  `,
  // v3: hearing health. Listening time and estimated sound dose per local day (no audio content).
  `
  CREATE TABLE listening_day (
    day TEXT PRIMARY KEY, seconds INTEGER NOT NULL, dose_secs REAL NOT NULL, loud_secs INTEGER NOT NULL DEFAULT 0, max_db REAL
  );
  `,
  // v4: forecasting, boot history and the change timeline.
  //   metric_daily   one value per local day per metric (free space, battery health, drive wear)
  //   boot_record    one row per Windows start, from the System and Diagnostics-Performance logs
  //   system_state   last seen inventory per category (apps, drivers, startup items, services, updates)
  //   system_change  what was added, removed or changed between two inventories
  `
  CREATE TABLE metric_daily (
    day TEXT NOT NULL, metric TEXT NOT NULL, key TEXT NOT NULL DEFAULT '', value REAL NOT NULL,
    PRIMARY KEY (day, metric, key)
  );
  CREATE TABLE boot_record (
    boot_at TEXT PRIMARY KEY, logon_ms INTEGER, boot_ms INTEGER, main_ms INTEGER, post_ms INTEGER, source TEXT NOT NULL
  );
  CREATE TABLE system_state (
    category TEXT NOT NULL, key TEXT NOT NULL, value TEXT, PRIMARY KEY (category, key)
  );
  CREATE TABLE system_change (
    id INTEGER PRIMARY KEY AUTOINCREMENT, ts TEXT NOT NULL, category TEXT NOT NULL,
    kind TEXT NOT NULL CHECK(kind IN ('added','removed','changed')), name TEXT NOT NULL, detail TEXT
  );
  CREATE INDEX idx_system_change_ts ON system_change(ts DESC);
  `,
  // v5: Rewind. One row per minute: what the PC was doing (kept 14 days, local only).
  `
  CREATE TABLE rewind_minute (ts INTEGER PRIMARY KEY, data TEXT NOT NULL);
  `,
  // v6: ransomware tripwire decoys, and devices seen on each local network (for new-device alerts).
  `
  CREATE TABLE tripwire_file (path TEXT PRIMARY KEY, sha256 TEXT NOT NULL, created_at TEXT NOT NULL);
  CREATE TABLE lan_known (
    network TEXT NOT NULL, mac TEXT NOT NULL, ip TEXT, name TEXT, first_seen TEXT NOT NULL, last_seen TEXT NOT NULL,
    trusted INTEGER NOT NULL DEFAULT 0, quiet INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (network, mac)
  );
  `,
];
