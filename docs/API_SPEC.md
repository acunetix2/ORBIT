# IPC API

The renderer calls `window.orbit.invoke(command, args)` and receives `{ ok: true, data }` or `{ ok: false, error: { kind, message } }`.

Error kinds:
- `invalid_input`
- `permission_denied`
- `unsupported`
- `unavailable`
- `not_found`
- `internal`

The renderer-side wrapper adds `not_desktop` when there is no bridge.

Only the commands below exist. Main rejects unknown commands and senders other than the app's own page. Typed wrappers: `src/shared/api.ts`. Types: `src/shared/types.ts`.

| Area | Commands |
| --- | --- |
| System | `system_snapshot`, `top_processes {limit}`, `capabilities_list`, `system_disks`, `net_throughput`, `perf_history` |
| Network | `network_connections`, `network_history {limit}`, `resolve_hosts {ips[≤64]}`, `process_info {pid}`, `terminate_process {pid, expectedName, module}`, `reveal_path {path}`, `open_external {url: https only}`, `file_icons {paths[≤64]}` |
| Drivers | `drivers_scan {refresh}`, `open_system_tool {tool: device-manager \| windows-update \| optional-updates}` |
| Local dev | `listening_ports`, `projects_list`, `project_save {project}`, `project_delete {id}`, `pick_directory`, `managed_start {request}`, `managed_stop {runId}`, `managed_list`, `managed_output {runId, afterSeq}`, `managed_remove {runId}`, `open_terminal {directory}` |
| Battery | `battery_status`, `battery_history {hours}`, `battery_windows_report` |
| USB | `usb_devices`, `usb_events {limit}`, `usb_set_trust {deviceId, trust}`, `usb_set_enabled {deviceId, enabled, confirmation: "I understand"}` (admin) |
| Software | `software_scan`, `software_cached` |
| Logs | `log_pick_file`, `log_read_file {path (must come from the picker), offset, maxBytes}`, `log_windows_events {channel, maxEvents}`, `log_bookmark`, `log_bookmarks`, `log_bookmark_delete` |
| Diagnostics | `diag_interfaces`, `diag_dns`, `diag_ping`, `diag_tcp`, `diag_traceroute`, `diag_set_cancel`, `diag_start_run`, `diag_add_result`, `diag_finish_run`, `diag_runs` |
| Protection | `protection_status`, `restore_points` (lists only when ORBIT runs as administrator), `restore_point_create` (UAC) |
| App updates | `app_updates {force}`, `app_update_install {id, source: winget \| msstore}` (id must be in the current list) |
| Startup | `startup_list`, `startup_set {id, enabled, confirmation}`, `tasks_list`, `task_set {id, enabled, confirmation: "I understand"}` (UAC when the task belongs to another account) |
| Activity, settings, privacy | `activity_list`, `activity_record`, `settings_get_all`, `settings_set {key, value}`, `storage_info`, `clear_history {scope}`, `export_save {defaultName, content, format}` |

## Events (main to renderer)
| Event | Payload |
| --- | --- |
| `perf://sample` | One `PerfSample` per second, with `disks[]` and `adapters[]` when the counter loop answered that second |
| `activity://new` | `ActivityEvent` |
| `usb://changed` | Changes from the last re-enumeration |
| `managed://output` | `{runId, line}` |
| `managed://status` | `RunInfo` |
| `diag://hop` | `Hop` while a traceroute runs |

When the setting `protection.restoreBeforeChanges` is on, `junk_clean`, `apps_uninstall`, `app_update_install`, `driver_update_install` and `fix_run` create a restore point first, and fail without changing anything if Windows can't make one.
