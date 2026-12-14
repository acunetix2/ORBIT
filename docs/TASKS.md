# Tasks

## Done
- Electron shell, hardened IPC, SQLite storage, PowerShell worker pool, background samplers
- All module pages: Overview, Network Activity, USB Security, Software, Drivers, Local Development, Log Analyzer, Battery, Network Troubleshooter, Activity History, Settings
- Task Manager-style 1 s performance graphs; real program icons; row action controls; 12-bar loader
- Logo and icon set (SVG, PNG, ICO), exports (CSV/JSON/HTML), onboarding, global search
- Unit tests (243), adapter smoke test, Playwright end-to-end tests (17)
- Protection page (Defender, firewall, BitLocker, Secure Boot, UAC, memory integrity, Smart App Control) and restore points before changes
- App updates through winget; scheduled tasks on the Startup page with risk hints
- Performance page with per-disk and per-adapter graphs
- Wi-Fi read through the Native Wifi API (language-independent)
- MIT license

## Next
- [ ] Vulnerability matching (CPE mapping plus an NVD feed, with offline cache and confidence levels)
- [ ] Code signing so the installer runs under Smart App Control
- [ ] Per-process network bandwidth (needs ETW; evaluate the privilege impact)
- [ ] Optional local AI explanations for logs (disabled by default)
- [ ] Linux and macOS adapters
