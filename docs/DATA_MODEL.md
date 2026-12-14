# Data model

All data is stored in `%APPDATA%\ORBIT\orbit.db` (SQLite, WAL). The schema version is held in `PRAGMA user_version`, and migrations live in `electron/db/migrations.ts`.

| Table | Purpose | Retention |
| --- | --- | --- |
| `setting` | Key/value preferences (validated against `SETTING_DEFAULTS`) | Kept |
| `activity_event` | Timeline: module, kind, severity, title, detail | Retention days |
| `network_connection` | Aggregated remote endpoints per program (first/last seen, samples) | Retention days |
| `process_snapshot` | Programs seen with network activity | Retention days |
| `usb_device` | Known devices, trust label, first/last seen | Until cleared |
| `usb_device_event` | Connected, disconnected, first seen, trust changed | Retention days |
| `installed_application` | Last software inventory | Replaced on scan |
| `vulnerability_finding` | Reserved for future matching (unused) | — |
| `battery_snapshot` | Charge, state and rate samples | Retention days |
| `network_diagnostic_run` / `_result` | Saved troubleshooter checks | Retention days |
| `log_source` / `log_entry` / `log_finding` | Bookmarked log entries (only what you bookmark) | Until cleared |
| `managed_project` / `managed_process` | Your projects and runs ORBIT launched | Projects kept; finished runs follow retention |
| `notification_state` | Rate limiting for notifications | Kept |

- Retention runs every 6 hours (default 30 days, range 1 to 365).
- **Settings › Privacy** clears any category, or everything with a typed confirmation.
- Performance graph samples are memory-only and never stored.
