# Testing

| Level | Command | Covers |
| --- | --- | --- |
| Types | `npm run typecheck` | Whole project, strict mode |
| Unit | `npm test` | winget table parsing, Native Wifi API mapping, security-status assessment, scheduled-task heuristics, per-device performance series, parsers (TCP states, address scopes, USB IDs, ping/tracert), validation, database and repository (migrations, retention, clearing, notification rate limit), domain logic (network heuristics, battery health, diagnosis rules, port grouping, log parsing/grouping/bursts/redaction/explanations), driver classification |
| Adapter smoke | `npm run smoke [script ...]` | Runs every read-only PowerShell script (or just the named ones) against the real machine and prints row counts and timings |
| End-to-end | `npm run e2e` (build + run) or `npm run e2e:only` | Playwright drives the built Electron app on a throwaway profile (`ORBIT_E2E_DATA`): every main page renders its heading without uncaught errors, the Performance page lists disks, global search opens |
| Visual | `ORBIT_ROUTE=<route> ORBIT_SCREENSHOT=<file.png>` with `electron .` (dev builds only; see `scripts/shot.ps1`) | Renders a page off-screen and saves a screenshot |

Run vitest from PowerShell or cmd (see README for the Git Bash drive-letter issue).

## Verified on the development machine (Windows 11 Pro, standard user)
| Area | Result |
| --- | --- |
| Smoke test | All 10 scripts returned live data (e.g. 223 sockets, 331 processes, 187 drivers, 14 USB entries, 99 apps, 3 interfaces) |
| Drivers | 13 devices with Device Manager problem codes (missing drivers, code 28; failed USB devices, code 43) and 12 vendor drivers older than 6 years |
| Battery | Design 54.1 Wh, full charge 23.1 Wh (health 43%), 1161 cycles |
| System log | 2000 events read, with 2 error bursts detected |
