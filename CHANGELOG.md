# Changelog

## 0.6.2 (2026-12-14)

### Added
- **Protection** page: Microsoft Defender (real-time, definitions, tamper protection, last scan), other antivirus, firewall per network type, BitLocker per drive, Secure Boot, UAC, memory integrity and Smart App Control, with a score and links to the matching Windows page.
- **Restore points**: create one on demand, open System Restore, and an opt-in setting to create one before Cleanup, uninstall, app and driver updates and quick fixes. If Windows can't make one, the change doesn't run.
- **App updates** on the Apps page, through winget: checks on your click, shows the matched package id, updates one app at a time.
- **Scheduled tasks** on the Startup page: non-Microsoft tasks with triggers, last and next run, on/off switch, and hints for tasks worth a look (script hosts, encoded commands, temp folders, hidden tasks).
- **Performance** page: Task Manager-style graphs for CPU, memory, every physical disk (active time, read, write) and every network adapter (receive, send).
- End-to-end tests with Playwright for Electron (`npm run e2e`).
- MIT license.

### Changed
- Wi-Fi status, nearby networks and saved profiles are read through the Native Wifi API, so they work on any Windows display language. Connect and disconnect results come from netsh's exit code instead of its English message.
- `npm run smoke` skips scripts that change the system and accepts script names to run only those.
