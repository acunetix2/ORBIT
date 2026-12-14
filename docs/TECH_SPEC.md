# Technical specification

| Layer | Choice |
| --- | --- |
| Shell | Electron 45 (Chromium + Node 24), single-instance, hidden title bar with native window controls |
| UI | React 19, TypeScript (strict), Tailwind CSS 4, lucide icons, @tanstack/react-virtual |
| Build | Vite (renderer), esbuild (main and preload to CJS), electron-builder (NSIS) |
| Storage | `node:sqlite` (built into Node; no native module), WAL, versioned migrations |
| Tests | vitest |

## OS adapters (Windows)
| Data | Source |
| --- | --- |
| Connections | `Get-NetTCPConnection`, `Get-NetUDPEndpoint` (owning PID) |
| Processes and CPU % | `Win32_Process`, deltas of kernel and user time |
| CPU and memory graphs | Node `os.cpus()` / `os.freemem()` at 1 s |
| Network throughput | .NET `NetworkInterface.GetIPStatistics()` byte counters (up, non-loopback, non-tunnel) at 1 s |
| Disk active time | `Win32_PerfFormattedData_PerfDisk_PhysicalDisk` (`_Total`), `100 − PercentIdleTime` |
| USB | `Win32_PnPEntity` (USB enumerator) plus a device-change subscription |
| Drivers | `Win32_PnPSignedDriver` joined with `Win32_PnPEntity.ConfigManagerErrorCode` |
| Battery | `Win32_Battery`, `root\wmi` Battery* classes, `powercfg /batteryreport /xml` for design capacity |
| Software | Uninstall registry (HKLM 64/32-bit, HKCU) and `Get-AppxPackage` |
| Event logs | `Get-WinEvent` with a channel allowlist |
| Diagnostics | `Win32_PingStatus`, Node `dns` / `net`, `tracert -d` (streamed) |
| Program icons | Electron `app.getFileIcon` (the Windows shell icon) |

## Performance
- Polling pauses while the window is hidden.
- Large tables are virtualized.
- Caches: disks 60 s, drivers 5 min, reverse DNS per address, process table refresh shared between callers.
- The perf sampler keeps memory-only buffers. Nothing is written per second.

## Charts
`src/shared/TaskChart.tsx` draws Task Manager-style graphs:
- a framed plot with a 10×10 grid whose vertical lines move with wall-clock time;
- the newest sample at the right edge;
- a thin line over a light fill;
- solid and dashed lines for send and receive;
- a "nice" 1-2-5 auto scale for throughput;
- gaps instead of interpolation when samples are missing.
