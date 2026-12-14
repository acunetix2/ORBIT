# Product requirements

## Problem
Understanding a Windows PC means juggling Task Manager, Resource Monitor, Device Manager, Event Viewer, `netstat`, `ping` and vendor tools. Each speaks its own language, and none explains what its output means.

## Users
- **Everyday power users** who want to know what is connecting, what was plugged in, and why the battery or network misbehaves.
- **Developers** who need to know which process holds a port, and want to start and stop dev servers.
- **Security-minded users** who want visibility without installing a kernel driver or a cloud agent.

## Principles
1. **Real data only.** Every number comes from the OS. Unavailable data is labelled with the reason, never estimated silently.
2. **Explain, don't alarm.** Heuristics state their rule and say "worth checking", never "malicious".
3. **Least privilege.** Runs as a standard user. Admin-only features are listed in the Permission Center.
4. **User in control.** Nothing is ended, disabled, blocked or changed automatically. Risky actions need explicit confirmation.
5. **Local and private.** Local SQLite, configurable retention, per-category clearing, no telemetry, no upload.

## Scope (this release)
| Module | Included |
| --- | --- |
| Overview | Live 60 s graphs (CPU, memory, disk active time, network), module summaries, recent activity |
| Network Activity | Live TCP/UDP table, per-process view, reverse DNS, connection history, explainable observations, process details, end process (confirmed), export |
| USB Security | Device list with first and last seen, trust labels, event history, admin-only disable (typed confirmation), notifications for unreviewed devices |
| Software | Inventory from the uninstall registry and MSIX packages. **Vulnerability matching is not implemented** and is shown as such |
| Drivers | Problem codes with plain-language advice, missing drivers, unsigned drivers, old vendor drivers, links to Device Manager and optional updates |
| Local Development | Port ownership, dev-port hints, port checker, projects with commands, managed runs with live output, open terminal |
| Log Analyzer | Windows System/Application/Setup/Security logs, file import with secret detection and redaction, follow mode, grouping, burst detection, rule explanations, bookmarks |
| Battery | Charge, health (full ÷ design), cycles, rate, history, recommendations with their basis, Windows battery report |
| Network Troubleshooter | Guided five-step check, findings with evidence, ping/DNS/TCP/traceroute tools, saved runs |
| Activity History | Searchable, filterable, exportable local timeline |
| Settings | Theme, intervals, notifications, Permission Center, privacy and retention, about |

## Out of scope
Packet capture, keylogging or any content inspection; blocking traffic; changing system settings; cloud sync; online AI.
