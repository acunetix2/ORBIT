# Decisions

## ADR-001: Electron instead of Tauri
**Context:** The first implementation used Tauri (Rust). On the development PC, Windows **Smart App Control** blocked the unsigned build-script executables Cargo produces (os error 4551), so the Rust backend couldn't be compiled there. Signed binaries (Electron, Node, esbuild) run normally.
**Decision:** Use Electron with a TypeScript main process.
**Consequences:**
- Larger install size.
- Single language across the app.
- Builds on locked-down PCs.
- The packaged app still needs signing to run under Smart App Control.

## ADR-002: `node:sqlite` instead of a native SQLite module
Built into Node 24 and Electron, so there is no native addon to compile or to be blocked by Smart App Control.

## ADR-003: Warm PowerShell workers with fixed scripts
- Spawning PowerShell per query costs about 400 ms or more.
- Persistent workers with predefined scripts give low latency.
- Parameters are passed as data, which removes injection risk.
- The pool has three workers, started lazily.

## ADR-004: Real data only, labelled by provenance
No placeholder or simulated values. Unavailable data shows the reason. Derived values are labelled as estimates, and heuristics name their rule.

## ADR-005: Task Manager-style graphs from a main-process sampler
A single 1 s sampler in the main process feeds every page through events. A per-page renderer poll would have made graphs restart on navigation and split CPU deltas between callers.

## ADR-006: Read-only drivers module (superseded in part)
ORBIT reports driver problems and links to Device Manager and Windows Update. Installing or changing drivers is outside its safety boundary.
**Update:** at the user's request, ORBIT now lists driver updates from Windows Update and installs one when the user confirms. Windows shows a UAC prompt for each install. It still never changes drivers on its own.

## ADR-007: Ship the stock Electron runtime until ORBIT is code-signed
**Context:** On the development PC, Smart App Control blocked the electron-builder output: both the portable exe and the helper that NSIS runs while building the installer. Those files are new and unsigned. The unmodified Electron runtime runs, because Windows recognises its hash.
**Decision:** `npm run pack:local` produces `release/ORBIT/`: the stock runtime renamed to `ORBIT.exe`, plus `resources/app.asar` and a per-user PowerShell install script (shortcuts with the ORBIT icon, and an entry in Settings › Apps). The NSIS and portable targets stay for machines and CI runners without Smart App Control.
**Consequences:** In Explorer the exe shows the Electron icon and version info; the shortcuts, window and taskbar show ORBIT's. Revisit once there is a signing certificate (for example Azure Trusted Signing). Then `npm run dist` alone is enough.

**Update (installation wizard):** `npm run setup` builds `ORBIT Setup.exe`: a wizard running on the same stock runtime (`electron/setup/`). It copies the runtime and `app.asar` per user, creates shortcuts with `shell.writeShortcutLink`, and registers the uninstall entry through `reg.exe` with argument arrays. No PowerShell scripts or admin rights are needed. Uninstall is `ORBIT.exe --uninstall` (`electron/installer/orbit-side.ts`). It replaces the earlier `pack:local` PowerShell installer.

## ADR-008: Power and cooling changes on explicit user action
The spec keeps power settings unchanged unless the user acts. The user asked for battery optimization and cooling, so ORBIT changes power mode, timeouts, brightness and the processor maximum state only from a confirmed click, and logs each change. It never applies them automatically, even when the temperature alert fires.

## ADR-009: Updates swap app.asar instead of reinstalling
ORBIT ships as the stock Electron runtime plus `resources/app.asar` (ADR-007). Most releases change only `app.asar`. So the in-app updater and Setup's patch mode replace that one file and keep the old one as a fallback. Setup does a full in-place refresh only when the runtime files differ. User data in %APPDATA% is never touched, so users never need to uninstall first.

## ADR-010: Native Wifi API instead of netsh text
**Context:** `netsh wlan` prints localized labels ("Signal" in English, "Señal" in Spanish), so the parser only worked on English Windows.
**Decision:** Read interface state, visible networks and saved profiles through `wlanapi.dll` (a small C# shim loaded with `Add-Type` in the PowerShell worker). Enums are mapped to labels in `electron/services/wlan.ts`. netsh stays as the fallback and for profile keys and connecting; connect results are judged by netsh's exit code, not its message.
**Consequences:** Language-independent Wi-Fi data. First read in a fresh worker takes a few seconds while the shim compiles.

## ADR-011: Restore points are opt-in and fail closed
**Context:** Cleanup, uninstall, app and driver updates, and quick fixes change the system.
**Decision:** A setting (off by default) creates a restore point first. If Windows can't make one (UAC cancelled, System Protection off), the change doesn't run. ORBIT never rolls back itself; it opens System Restore.
**Consequences:** One extra UAC prompt per change when on. Windows makes at most one restore point per 24 hours by default; ORBIT reports when it reused a recent one.
