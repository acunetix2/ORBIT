<div align="center">

<img src="assets/orbit-mark-512.png" alt="ORBIT logo" width="120" />

# ORBIT

**See what your PC is doing, and why.**
A unified Windows system and developer monitor: real data, fully local, no admin rights needed.

[![Version](https://img.shields.io/badge/version-0.6.2-22c55e?style=flat-square)](package.json)
[![Platform](https://img.shields.io/badge/platform-Windows%2010%20%7C%2011-0078D6?style=flat-square&logo=windows&logoColor=white)](#requirements)
[![Electron](https://img.shields.io/badge/Electron-45-47848F?style=flat-square&logo=electron&logoColor=white)](https://www.electronjs.org/)
[![React](https://img.shields.io/badge/React-19-61DAFB?style=flat-square&logo=react&logoColor=black)](https://react.dev/)
[![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178C6?style=flat-square&logo=typescript&logoColor=white)](tsconfig.json)
[![Vite](https://img.shields.io/badge/Vite-8-646CFF?style=flat-square&logo=vite&logoColor=white)](https://vite.dev/)
[![Tailwind](https://img.shields.io/badge/Tailwind-4-06B6D4?style=flat-square&logo=tailwindcss&logoColor=white)](https://tailwindcss.com/)
[![Three.js](https://img.shields.io/badge/Three.js-3D-000000?style=flat-square&logo=threedotjs&logoColor=white)](https://threejs.org/)
[![SQLite](https://img.shields.io/badge/storage-SQLite%20(local)-003B57?style=flat-square&logo=sqlite&logoColor=white)](docs/DATA_MODEL.md)
[![Unit tests](https://img.shields.io/badge/unit%20tests-243%20passing-brightgreen?style=flat-square&logo=vitest&logoColor=white)](docs/TESTING.md)
[![E2E](https://img.shields.io/badge/e2e-Playwright-2EAD33?style=flat-square&logo=playwright&logoColor=white)](e2e/app.spec.ts)
[![License](https://img.shields.io/badge/license-MIT-blue?style=flat-square)](LICENSE)
[![Privacy](https://img.shields.io/badge/telemetry-none-success?style=flat-square)](docs/SECURITY.md)
[![itch.io](https://img.shields.io/badge/download-itch.io-FA5C5C?style=flat-square&logo=itchdotio&logoColor=white)](https://acunetix2.itch.io/orbit)

[Features](#features) · [Screenshots](#screenshots) · [Architecture](#architecture) · [Quick start](#quick-start) · [Build & package](#build--package) · [Docs](#documentation) · [Roadmap](#roadmap)

<br />

<img src="docs/images/overview.png" alt="ORBIT overview dashboard" width="900" />

</div>

---

## Why ORBIT

Task Manager tells you *what* is running. ORBIT tells you **what changed, who is talking to the internet, which USB stick just appeared, why the battery is wearing out and which dev server is holding port 3000**, all in one window.

| | Principle |
|---|---|
| 🔒 | **Local first.** All data lives in one SQLite file. The few online lookups (NVD, exchange rates, lyrics) are labelled in the UI and send only the minimum. |
| 🧾 | **Real data, never invented.** When Windows doesn't expose a value, ORBIT says so and explains why. Values are labelled *measured*, *reported* or *estimated*. |
| 👤 | **Standard user rights.** No admin needed to run; actions that need elevation ask first. |
| 🛡️ | **Hardened shell.** Sandboxed renderer, allowlisted IPC, PowerShell scripts with parameters passed as data. |

## Features

ORBIT has **42 modules**, grouped the same way as the sidebar.

<table>
<tr>
<td valign="top" width="50%">

### ✨ Main
- **Overview:** live CPU, memory, disk, battery and network gauges, plus a security summary
- **Ask ORBIT:** ask plain-language questions about this PC (built-in answers, or local LLM through Ollama / LM Studio)
- **Rewind:** replay any minute of the last 14 days
- **3D PC:** an interactive Three.js model of your machine; open it up to see the parts
- **Screen time**, **Machine health** (temperature and cooling), **Media** (with hearing-health tracking), **Spotify**, **Gaming** (close what costs frames)
- **Desk mode** (ambient display) and **Weekly report**

### 📈 Monitor
- **Running Programs** with real icons and safe end-process
- **Performance:** Task Manager-style graphs for CPU, memory, every disk and every network adapter
- **Network Activity:** per-program connections, remote hosts, geo
- **Wi-Fi:** signal history and nearby networks
- **Battery Intelligence:** health, wear and charge rate
- **Privacy** (camera, microphone and location use), **Forecasts** ("when will my disk be full?"), **Costs** (electricity and internet), **App usage**, **What changed** (installs, updates, new autoruns)
- **Startup:** boot-time history, startup apps, and scheduled tasks with hints for ones worth a look

</td>
<td valign="top" width="50%">

### 🔧 Hardware
- **This PC**, **Devices**, **Hardware tests** (keyboard and more)
- **Drivers:** problem devices, unsigned or old drivers, Windows Update search
- **Storage map**, **Apps** (with updates through winget), **Cleanup**
- **Protection:** Defender, firewall, BitLocker, Secure Boot, UAC, memory integrity, Smart App Control, and restore points before changes
- **Ransomware tripwire:** decoy files that warn you the moment something starts encrypting your folders
- **USB Security:** every device seen, trust decisions, plug-in alerts

### 🧰 Tools
- **Software Vulnerabilities:** inventory plus opt-in NVD lookup
- **Log Analyzer:** event logs or files, with grouping, bursts and explanations
- **Network Troubleshooter:** adapter, router, DNS, internet and HTTPS checks; ping, TCP and traceroute
- **Local Development:** listening ports, their owners, and launching dev servers
- **Automation** (when-then rules, off until you turn them on) and **Phone** (see this PC from your phone on the same Wi-Fi)

### ⚙️ System
- **Activity History**, **Settings** (Permission Center, privacy, retention), global search with <kbd>Ctrl</kbd>+<kbd>K</kbd>

</td>
</tr>
</table>

## Screenshots

<table>
<tr>
<td width="50%"><img src="docs/images/protection.png" alt="Protection" /><br /><sub><b>Protection:</b> Windows' security status at a glance</sub></td>
<td width="50%"><img src="docs/images/performance.png" alt="Performance" /><br /><sub><b>Performance:</b> every disk and adapter, second by second</sub></td>
</tr>
<tr>
<td width="50%"><img src="docs/images/twin.png" alt="3D PC" /><br /><sub><b>3D PC:</b> your machine, live, in Three.js</sub></td>
<td width="50%"><img src="docs/images/assistant.png" alt="Ask ORBIT" /><br /><sub><b>Ask ORBIT:</b> questions answered on this PC</sub></td>
</tr>
<tr>
<td><img src="docs/images/battery.png" alt="Battery Intelligence" /><br /><sub><b>Battery Intelligence:</b> health, wear, charge rate</sub></td>
<td><img src="docs/images/health.png" alt="Machine health" /><br /><sub><b>Machine health:</b> temperature and cooling</sub></td>
</tr>
<tr>
<td><img src="docs/images/devmon.png" alt="Local Development" /><br /><sub><b>Local Development:</b> ports, owners, dev servers</sub></td>
<td><img src="docs/images/diagnostics.png" alt="Network Troubleshooter" /><br /><sub><b>Network Troubleshooter:</b> a guided check</sub></td>
</tr>
<tr>
<td><img src="docs/images/logs.png" alt="Log Analyzer" /><br /><sub><b>Log Analyzer:</b> grouping, bursts, explanations</sub></td>
<td><img src="docs/images/forecast.png" alt="Forecasts" /><br /><sub><b>Forecasts:</b> trends projected forward</sub></td>
</tr>
<tr>
<td><img src="docs/images/rewind.png" alt="Rewind" /><br /><sub><b>Rewind:</b> replay any minute of the last 14 days</sub></td>
<td><img src="docs/images/screentime.png" alt="Screen time" /><br /><sub><b>Screen time:</b> time spent in each app</sub></td>
</tr>
</table>

> Screenshots are taken from the real app with `scripts/shot.ps1` (see [Screenshots tooling](#screenshots-tooling)).

## Architecture

```mermaid
flowchart LR
    subgraph R["Renderer · sandboxed Chromium"]
        UI["React 19 pages<br/>src/modules/*"]
        KIT["Shared UI kit<br/>charts · tables · 3D"]
    end

    subgraph P["Preload"]
        BR["contextBridge<br/>window.orbit.invoke / on"]
    end

    subgraph M["Main process · Node"]
        CMD["commands.ts<br/>allowlist + validation"]
        SVC["services/*<br/>processes · network · usb · battery<br/>drivers · wifi · forecast · rewind …"]
        SMP["samplers.ts<br/>background loops"]
        PLT["platform/<br/>exec · PowerShell pool"]
        DB[("SQLite<br/>node:sqlite")]
    end

    OS[["Windows<br/>WMI · perf counters · netsh · event log"]]

    UI --> KIT
    UI <-->|IPC| BR
    BR <--> CMD
    CMD --> SVC
    SMP --> SVC
    SVC --> PLT
    SVC --> DB
    PLT --> OS
    SMP -. "perf://sample<br/>usb://changed" .-> BR
```

### Data flow: a USB device is plugged in

```mermaid
sequenceDiagram
    autonumber
    participant W as Windows (WMI)
    participant S as USB sampler
    participant D as SQLite
    participant N as Notifications / tray
    participant UI as Renderer

    W->>S: Win32_DeviceChangeEvent
    S->>S: Re-enumerate devices
    S->>D: Diff against known devices, record events
    alt Unreviewed or untrusted device
        S->>N: Notify and bring ORBIT forward
    end
    S-->>UI: usb://changed
    UI->>UI: Refresh USB Security page
```

### Codebase at a glance

```mermaid
pie showData
    title Lines of TypeScript by area
    "UI modules (src/modules)" : 21928
    "Main services (electron/services)" : 9535
    "Shared UI kit (src/shared)" : 3947
    "Tests" : 2535
    "Platform adapters (electron/platform)" : 1355
    "App shell" : 972
    "Database layer" : 444
```

### Tech stack

| Layer | Tech |
|---|---|
| Shell | Electron 45 (sandbox, context isolation, no node integration) |
| UI | React 19, Tailwind CSS 4, Lucide icons, TanStack Virtual |
| 3D | Three.js |
| Build | Vite 8, esbuild, TypeScript (strict) |
| Data | `node:sqlite` with migrations |
| OS access | Warm PowerShell worker pool, fixed scripts, absolute System32 paths |
| Tests | Vitest (243 unit tests), Playwright for Electron (17 end-to-end tests), adapter smoke test |
| Packaging | electron-builder (NSIS and portable) and a custom setup wizard |

## Quick start

### Requirements

- Windows 10 or 11 (x64)
- Node.js 22 or later (to build)

```powershell
git clone https://github.com/acunetix2/ORBIT.git
cd ORBIT
npm install
npm run dev        # Vite + Electron with hot reload
npm start          # production build, then run it
```

### Background and USB trigger

Closing the window leaves ORBIT in the **system tray**. Plugging in a USB device brings ORBIT forward on that device (change or turn off in *Settings › Notifications*). With *Start ORBIT when I sign in* on, it starts hidden in the tray.

## Test

```powershell
npm run typecheck  # TypeScript, strict
npm test           # unit tests (vitest)
npm run smoke      # runs every read-only PowerShell adapter against this PC and prints row counts
npm run e2e        # builds, then drives the real app with Playwright on a throwaway profile
```

> [!WARNING]
> Run `npm test` from PowerShell or cmd. In Git Bash, a drive-letter casing mismatch (`C:` vs `c:`) makes vitest load two copies of itself, and every suite fails with *"Cannot read properties of undefined (reading 'config')"*.

## Build & package

```mermaid
flowchart LR
    A[src + electron] -->|tsc -b| B[typecheck]
    B -->|vite build| C[dist/]
    B -->|build-electron.mjs| D[dist-electron/]
    C & D --> E{target}
    E -->|npm run setup| F["ORBIT-Setup-&lt;ver&gt;.zip<br/>custom wizard"]
    E -->|npm run dist:portable| G["ORBIT-&lt;ver&gt;-portable.exe"]
    E -->|npm run dist| H["NSIS installer<br/>+ portable"]
```

| Command | Output | Notes |
|---|---|---|
| `npm run setup` | `release/ORBIT-Setup-<version>.zip` | **Recommended.** Custom wizard; runs under Smart App Control. |
| `npm run dist:portable` | `ORBIT-<version>-portable.exe` | Single file. Blocked where Smart App Control is on (unsigned). |
| `npm run dist` | NSIS installer + portable | Must be **built** on a PC or CI runner without Smart App Control. |

**Setup wizard pages:** Welcome → Before you install → Install location (Browse and disk-space check) → Options (shortcuts, tray, start at sign-in) → Installing → Finish.

- Installs per user (`%LOCALAPPDATA%\Programs\ORBIT`); no admin rights needed.
- Registers in **Settings › Apps**. Uninstall asks first and deletes your data only if you tick the box.
- Running Setup again updates in place and keeps history and settings.

<details>
<summary><b>Why a custom wizard?</b></summary>

ORBIT isn't code-signed yet, and Smart App Control blocks unsigned executables it hasn't seen before. That includes everything electron-builder produces, because it rewrites `electron.exe`, and the helper NSIS runs during the build. Setup (and the installed `ORBIT.exe`) is the stock Electron runtime, byte-for-byte and only renamed. Windows already knows that runtime, so it runs. ORBIT's code lives in `resources/app.asar`. The visible trade-off: in Explorer the exe shows Electron's icon, while the shortcuts, window and taskbar show ORBIT's. Code signing (for example Azure Trusted Signing) removes the need for all of this. See ADR-007 in [DECISIONS](docs/DECISIONS.md).

Dev: `node scripts/build-setup.mjs --shot <dir>` saves a PNG of every wizard page.
</details>

### Icons

`npm run icons` regenerates the logo (`assets/orbit-mark.svg`, from `scripts/gen-mark.mjs`) and every icon derived from it: `public/orbit-icon.png`, `public/orbit-mark.svg`, `build/icon.ico`, `build/icon.png`.

### Screenshots tooling

```powershell
.\scripts\shot.ps1 -Route overview -Out "$PWD\docs\images\overview.png" -Delay 25000
```

Run `npm run build` first. Route ids are listed in `src/app-shell/router.tsx`.

## Project structure

```text
ORBIT/
├─ electron/            # main process
│  ├─ main.ts           # window, tray, lifecycle
│  ├─ preload.ts        # contextBridge API
│  ├─ commands.ts       # allowlisted IPC handlers
│  ├─ samplers.ts       # background loops
│  ├─ services/         # one file per domain (usb, wifi, battery, ...)
│  ├─ platform/         # exec + PowerShell worker pool + scripts
│  ├─ db/               # SQLite, migrations, repository
│  └─ setup/ installer/ # custom setup wizard
├─ src/
│  ├─ app-shell/        # sidebar, top bar, router, search, onboarding
│  ├─ modules/          # one folder per page + pure, tested domain logic
│  └─ shared/           # UI kit, charts, hooks, IPC client
├─ e2e/                 # Playwright end-to-end tests
├─ scripts/             # build, icons, geo data, screenshots
└─ docs/                # PRD, architecture, specs, ADRs
```

## Documentation

| Document | Contents |
| --- | --- |
| [PRD](docs/PRD.md) | Product goals, users, scope |
| [ARCHITECTURE](docs/ARCHITECTURE.md) | Processes, layers, data flow |
| [TECH_SPEC](docs/TECH_SPEC.md) | Stack, adapters, sampling, performance |
| [DATA_MODEL](docs/DATA_MODEL.md) | SQLite schema and retention |
| [API_SPEC](docs/API_SPEC.md) | IPC commands and events |
| [SECURITY](docs/SECURITY.md) | Threat model and safeguards |
| [UX_DESIGN](docs/UX_DESIGN.md) | Visual language and interaction rules |
| [TESTING](docs/TESTING.md) | Test strategy and how to verify |
| [TASKS](docs/TASKS.md) | Done and remaining work |
| [DECISIONS](docs/DECISIONS.md) | Architecture decision records |
| [LIMITATIONS](docs/LIMITATIONS.md) | Known limits and what ORBIT can't see |

## Roadmap

- [x] Electron shell, hardened IPC, SQLite, PowerShell worker pool
- [x] 42 modules, Task Manager-style 1 s graphs, 3D PC, Rewind, Forecasts
- [x] Custom per-user setup wizard
- [ ] Code signing (Azure Trusted Signing) so every installer runs under Smart App Control
- [ ] Full vulnerability matching (CPE mapping, offline NVD cache, confidence levels)
- [x] Protection page and restore points before changes
- [x] App updates through winget, scheduled tasks on Startup
- [x] Per-disk and per-adapter graphs (Performance page)
- [x] End-to-end UI tests (Playwright for Electron)
- [x] Language-independent Wi-Fi (Native Wifi API)
- [ ] Per-process network bandwidth (needs admin-only kernel tracing)
- [ ] Linux and macOS adapters

## Changelog

See [CHANGELOG.md](CHANGELOG.md).

## Privacy & security

- The renderer has no Node access; navigation, pop-ups and permission requests are denied.
- Every IPC command is allowlisted and validated, and returns `{ ok, data }` or `{ ok: false, error }`.
- Ending a process re-checks the PID and name and refuses protected system processes.
- See [SECURITY.md](docs/SECURITY.md) for the threat model.

---

## License

[MIT](LICENSE) © acunetix2

IP-to-country data: [DB-IP IP to Country Lite](https://db-ip.com), licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).

<div align="center">
<sub>Built by <a href="https://github.com/acunetix2">acunetix2</a> · <a href="https://acunetix2.itch.io/orbit">ORBIT on itch.io</a></sub>
</div>
