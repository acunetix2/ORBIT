<div align="center">

<img src="assets/orbit-mark-512.png" alt="ORBIT logo" width="120" />

# ORBIT

**See what your PC is doing, and why.**
One window for performance, security, network, hardware and development on Windows: real data, kept on your PC.

[![Version](https://img.shields.io/badge/version-0.6.2-22c55e?style=flat-square)](CHANGELOG.md)
[![Platform](https://img.shields.io/badge/Windows-10%20%7C%2011-0078D6?style=flat-square&logo=windows&logoColor=white)](#what-orbit-cant-see)
[![Rights](https://img.shields.io/badge/runs%20as-standard%20user-22c55e?style=flat-square)](#how-orbit-treats-your-pc)
[![Storage](https://img.shields.io/badge/data-local%20only-003B57?style=flat-square&logo=sqlite&logoColor=white)](#how-orbit-treats-your-pc)
[![Telemetry](https://img.shields.io/badge/telemetry-none-success?style=flat-square)](#how-orbit-treats-your-pc)
[![License](https://img.shields.io/badge/license-MIT-blue?style=flat-square)](LICENSE)
[![itch.io](https://img.shields.io/badge/download-itch.io-FA5C5C?style=flat-square&logo=itchdotio&logoColor=white)](https://acunetix2.itch.io/orbit)

[Why ORBIT](#why-orbit) · [What's new](#whats-new-in-062) · [Capabilities](#capabilities) · [Screenshots](#screenshots) · [How ORBIT treats your PC](#how-orbit-treats-your-pc) · [Roadmap](#roadmap)

<br />

<img src="docs/images/overview.png" alt="ORBIT overview dashboard" width="900" />

</div>

---

## Why ORBIT

Task Manager shows *what* is running. When something goes wrong, the answer to *why* is scattered across a dozen places: Device Manager, Event Viewer, Windows Security, Task Scheduler, `netstat`, `netsh`, Settings pages and vendor tools. Each has its own vocabulary, and most assume you already know where to look.

ORBIT brings those answers into one place and explains them in plain words:

- **Why is my PC slow?** Which program is using the CPU, the disk or the network, and what changed since yesterday.
- **Is it safe?** Antivirus, firewall, encryption, unknown USB devices, programs that start themselves, connections to places you didn't expect.
- **Is the hardware OK?** Battery wear, temperature, failing drivers, a disk filling up.
- **What's holding port 3000?** Listening ports, their owners, and your dev servers.

| | Principle |
|---|---|
| 🧾 | **Real data, never invented.** When Windows doesn't expose a value, ORBIT says so and why. Values are labelled *measured*, *reported* or *estimated*. |
| 🔒 | **Local first.** Everything is stored in one file on your PC. The few online lookups are labelled in the app and send only what they need. |
| 👤 | **Least privilege.** Runs as a standard user. Anything that changes the system asks first, and Windows asks for approval when it needs administrator rights. |
| 🧭 | **Explains, doesn't scare.** A flag is a hint with its reason, not a verdict. |

## What's new in 0.6.2

Coming from **0.6.1**? Here's what this release adds. Run the 0.6.2 setup over your current install (or let ORBIT pick up the update package from *Settings › Updates*): your history and settings are kept.

| | New | Why |
|---|---|---|
| 🛡️ | **Protection page** | Windows' security status (Defender, firewall, BitLocker, Secure Boot, UAC, memory integrity, Smart App Control) is spread over several apps. Now it's one score with a link to fix each item. |
| 🛟 | **Restore points before changes** | Cleanup, uninstalling, updates and quick fixes change Windows. An opt-in safety net makes a restore point first; if it can't, nothing changes. |
| ⬆️ | **App updates** | Outdated apps are the most common way in for attackers. ORBIT lists newer versions through winget and updates the one you pick. |
| 🗓️ | **Scheduled tasks** | Programs (and malware) also start themselves through Task Scheduler, not only at sign-in. Unusual ones are flagged with the reason. |
| 📊 | **Performance page** | Task Manager-style graphs for every disk and every network adapter, not just totals, so you can see *which* drive or connection is busy. |
| 🌍 | **Wi-Fi in any language** | Wi-Fi details now come straight from Windows' Wi-Fi interface, so they work on every Windows display language. |

Full list: [CHANGELOG.md](CHANGELOG.md).

## Capabilities

ORBIT has **42 pages**, grouped like its sidebar.

### ✨ Everyday

| Capability | What it does | Why it matters |
|---|---|---|
| **Overview** | Live CPU, memory, disk, battery and network, plus a security summary | One glance tells you whether anything needs attention |
| **Ask ORBIT** | Plain-language questions about this PC: "Why is my PC slow?", "When will my disk be full?" | Answers come from your PC's own data, not generic advice. A local AI model (Ollama, LM Studio) is optional |
| **Rewind** | Replay any minute of the last 14 days | "It was slow at 3 pm" becomes something you can look at |
| **3D PC** | An interactive model of your machine with live readings on its parts | Makes the hardware tangible for people who don't read spec sheets |
| **Screen time** | Time spent in each app, per day and week | Same insight phones give you, for your PC |
| **Machine health** | Temperature, cooling and overall health | Heat is the quiet cause of slowdowns and short hardware life |
| **Media** and **Spotify** | What's playing, with hearing-health tracking against the WHO limit | Loud headphones for hours do lasting damage |
| **Gaming** | Settings and background apps that cost frames or add lag | Fixes the usual suspects before you blame the hardware |
| **Desk mode** and **Weekly report** | An ambient dashboard for a second screen, and a weekly summary | Keeps an eye on the PC without opening anything |

### 📈 Monitor

| Capability | What it does | Why it matters |
|---|---|---|
| **Running Programs** | Every process with its real icon, publisher and resource use; end one safely | Protected system processes can't be ended by mistake |
| **Performance** | Graphs for CPU, memory, each disk and each network adapter | Totals hide which device is the bottleneck |
| **Network Activity** | Which program talks to whom, where in the world, and history | Spots apps phoning home or connections you never expected |
| **Wi-Fi** | Signal history, nearby networks, saved networks and sharing by QR code | Tells a weak signal apart from a bad internet connection |
| **Battery Intelligence** | Charge, health, wear and charge rate | A battery at 43% health explains a laptop that dies by lunch |
| **Privacy** | Which apps used the camera, microphone and location, and when | You should know when your camera was on |
| **Forecasts** | Where disk space, battery health and data use are heading | Act before the disk is full, not after |
| **Costs** | Electricity and internet cost of this PC | Puts a number on leaving it on overnight |
| **App usage** and **Startup** | Data and energy per app; boot-time history, startup apps and scheduled tasks | Slow starts usually have a name; ORBIT shows it |
| **What changed** | Installs, updates and new things that run on their own | "It worked yesterday" starts with knowing what changed |

### 🔧 Hardware & security

| Capability | What it does | Why it matters |
|---|---|---|
| **Protection** | Security status with a score, and restore points | Turned-off protection is easy to miss and costly to discover late |
| **This PC**, **Devices**, **Hardware tests** | Specs, connected devices, keyboard, display, camera and sound tests | Check a key, a dead pixel or a mic without installing tools |
| **Drivers** | Problem devices, missing, unsigned and outdated drivers, Windows Update drivers | Device Manager's error codes, translated |
| **Storage map** and **Cleanup** | What fills your disk, and safe cleanup of temp files and caches | Space back without deleting anything you meant to keep |
| **Apps** | Everything installed, uninstall, and updates through winget | One list instead of three Settings pages |
| **Ransomware tripwire** | Decoy files that warn you the moment something starts encrypting your folders | Minutes matter when ransomware runs |
| **USB Security** | Every USB device ever seen, trust decisions, alerts on plug-in | An unknown device is one of the oldest ways in |

### 🧰 Tools

| Capability | What it does | Why it matters |
|---|---|---|
| **Software Vulnerabilities** | Installed software inventory, with an opt-in check against the NVD | Know which installed versions have published flaws |
| **Log Analyzer** | Windows event logs or log files, grouped, with error bursts and plain explanations | Thousands of events become a handful of patterns |
| **Network Troubleshooter** | A guided check (adapter, Wi-Fi, router, DNS, internet, HTTPS), quick fixes, ping, DNS, TCP and traceroute | Finds *where* the connection breaks, in order |
| **Local Development** | Listening ports, who owns them, and launching your projects' dev servers | Ends the "port already in use" hunt |
| **Automation** | When-then rules, off until you turn them on | Routine reactions without a script |
| **Phone** | See this PC from your phone on the same Wi-Fi | Check on a long job from the couch |
| **Activity History** and **Settings** | Everything ORBIT did and noticed; permissions, privacy and retention | Nothing happens behind your back |

### Always on, in the background

Closing the window keeps ORBIT in the **system tray**. Plugging in a USB device brings it forward on that device, and alerts arrive for untrusted devices, temperature and tripwire events.

```mermaid
sequenceDiagram
    autonumber
    participant W as Windows
    participant O as ORBIT
    participant Y as You

    W->>O: A USB device was plugged in
    O->>O: Compare with devices seen before
    alt New or untrusted device
        O->>Y: Alert and open the device's page
        Y->>O: Trust it, or keep it flagged
    end
    O->>O: Record it in Activity History
```

## Screenshots

<table>
<tr>
<td width="50%"><img src="docs/images/protection.png" alt="Protection" /><br /><sub><b>Protection:</b> Windows' security status at a glance</sub></td>
<td width="50%"><img src="docs/images/performance.png" alt="Performance" /><br /><sub><b>Performance:</b> every disk and adapter, second by second</sub></td>
</tr>
<tr>
<td><img src="docs/images/twin.png" alt="3D PC" /><br /><sub><b>3D PC:</b> your machine, live</sub></td>
<td><img src="docs/images/assistant.png" alt="Ask ORBIT" /><br /><sub><b>Ask ORBIT:</b> questions answered on this PC</sub></td>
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
<td><img src="docs/images/forecast.png" alt="Forecasts" /><br /><sub><b>Forecasts:</b> where things are heading</sub></td>
</tr>
<tr>
<td><img src="docs/images/rewind.png" alt="Rewind" /><br /><sub><b>Rewind:</b> replay any minute of the last 14 days</sub></td>
<td><img src="docs/images/screentime.png" alt="Screen time" /><br /><sub><b>Screen time:</b> time spent in each app</sub></td>
</tr>
</table>

## How ORBIT treats your PC

A monitor sees a lot, so ORBIT is built to be trusted with it.

```mermaid
flowchart LR
    W[["Windows<br/>(what it already knows)"]] -->|read with standard rights| O(("ORBIT"))
    O -->|stored| F[("One local file<br/>on your PC")]
    O -->|only when you act| C{{"Changes<br/>ask first"}}
    O -.->|only labelled lookups<br/>you turn on| N["Internet"]
```

- **Reads, doesn't snoop.** ORBIT reads what Windows already reports. It never records window titles, keystrokes or file contents.
- **Local storage, your retention.** History lives in one file on your PC, kept for as long as you choose and cleared whenever you like.
- **Online only on purpose.** The vulnerability check, exchange rates, lyrics and app-update checks go online only when you turn them on or click, and each says what it sends.
- **Every change asks first.** Ending a process, turning off a startup app, uninstalling, cleaning up or updating all need your confirmation, and are recorded in Activity History.
- **Safety net.** With *Restore point before changes* on, ORBIT makes a Windows restore point before it changes anything.
- **No telemetry.** ORBIT doesn't report usage anywhere.

## What ORBIT can't see

Being honest about limits is part of showing real data.

| Area | Limit |
|---|---|
| Platform | Windows 10 and 11 only, for now |
| Without administrator rights | Paths of other users' processes, the Security event log, and the list of restore points are hidden. ORBIT says so where it applies |
| Network | Very short connections between samples can be missed; per-program bandwidth isn't available without administrator rights |
| Battery | Most laptop batteries don't report temperature |
| Temperature | Comes from Windows' thermal zone, not per-core sensors; fan speed usually isn't reported |
| App updates | winget matches apps by name and can pick the wrong package, so ORBIT shows the package id it matched |
| Flags and hints | Risk hints for tasks, drivers and connections are heuristics with reasons, not verdicts |

## Roadmap

- [x] 42 pages, Task Manager-style live graphs, 3D PC, Rewind, Forecasts
- [x] Protection page and restore points before changes
- [x] App updates, scheduled tasks, per-disk and per-adapter graphs
- [x] Wi-Fi on every Windows display language
- [ ] Code signing, so Windows' Smart App Control trusts every installer
- [ ] Full vulnerability matching with an offline database and confidence levels
- [ ] Per-program network bandwidth
- [ ] Linux and macOS

## License

[MIT](LICENSE) © acunetix2

IP-to-country data: [DB-IP IP to Country Lite](https://db-ip.com), licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).

<div align="center">
<sub>Built by <a href="https://github.com/acunetix2">acunetix2</a> · <a href="https://acunetix2.itch.io/orbit">ORBIT on itch.io</a></sub>
</div>
