# Architecture

```
┌────────────── Renderer (sandboxed Chromium) ──────────────┐
│ React 19 pages (src/modules/*) · shared UI kit (src/shared)│
│ window.orbit.invoke(cmd, args) / window.orbit.on(event)    │
└──────────────────────────┬─────────────────────────────────┘
                 contextBridge (electron/preload.ts)
┌──────────────────────────┴───── Main process (Node 24) ────┐
│ commands.ts: allowlisted handlers, argument validation     │
│ services/*: processes, network, usb, battery, drivers,     │
│             software, diagnostics, managed runs, perf      │
│ samplers.ts: background loops (history, battery, USB, perf)│
│ platform/: exec (argument arrays, absolute System32 paths) │
│            powershell (warm worker pool, fixed scripts)    │
│ db/: node:sqlite with migrations, repository               │
└────────────────────────────────────────────────────────────┘
```

## Processes
- **Main** owns all OS access and the database. It validates every argument and returns `{ok, data}` or `{ok:false, error:{kind, message}}`.
- **Renderer** has no Node access (`sandbox`, `contextIsolation`, no `nodeIntegration`). It loads only the bundled UI. Navigation, pop-ups and permission requests are denied.
- **PowerShell workers:**
  - Three lazily started `powershell.exe` loops run fixed scripts that are defined once. Parameters are passed as data (`$p`), never interpolated.
  - Two long-running watchers stream lines: USB device-change notifications, and 1 s performance counters.

## Data flow examples
- **Live graphs:**
  1. `services/perf.ts` samples CPU and memory (Node `os`) plus network bytes and disk activity (a PowerShell loop) every second, and keeps 60 samples in memory.
  2. It emits `perf://sample`.
  3. `src/shared/samples.ts` mirrors the buffer for every page, so graphs stay continuous across navigation.
- **USB:**
  1. A WMI `Win32_DeviceChangeEvent` subscription prints `change`.
  2. The sampler re-enumerates, diffs against the database, records events, sends notifications for unreviewed or untrusted devices, and emits `usb://changed`.
- **Ending a process:**
  1. The UI asks for confirmation.
  2. Main re-reads the process table, checks that the PID still has the expected name, refuses protected system processes, ends the process and records the action in activity history.

## Module layout
Each page lives in `src/modules/<module>/`, with its pure domain logic beside it (`heuristics.ts`, `health.ts`, `diagnosis.ts`, `parser.ts`, `explain.ts`, `ports.ts`). The logic is unit-tested without Electron.
