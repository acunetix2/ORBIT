// Typed wrappers for every native command. UI code calls these, never `invoke` directly.
import { call } from "./ipc";
import type * as T from "./types";

export const api = {
  // system
  systemSnapshot: () => call<T.SystemSnapshot>("system_snapshot"),
  topProcesses: (limit = 10) => call<T.ProcessInfo[]>("top_processes", { limit }),
  capabilities: () => call<T.Capability[]>("capabilities_list"),
  disks: () => call<T.DiskInfo[]>("system_disks"),
  throughput: () => call<T.Throughput>("net_throughput"),
  perfHistory: () => call<T.PerfSample[]>("perf_history"),

  // network activity
  connections: () => call<T.ConnectionsSnapshot>("network_connections"),
  connectionHistory: (limit = 2000) => call<T.HistoryRow[]>("network_history", { limit }),
  resolveHosts: (ips: string[]) => call<T.ResolveResult[]>("resolve_hosts", { ips }),
  processInfo: (pid: number) => call<T.ProcessInfo>("process_info", { pid }),
  terminateProcess: (pid: number, expectedName: string, module: "network" | "devmon" | "programs") =>
    call<void>("terminate_process", { pid, expectedName, module }),
  fileIcons: (paths: string[]) => call<Record<string, string | null>>("file_icons", { paths }),
  revealPath: (path: string) => call<void>("reveal_path", { path }),
  openExternal: (url: string) => call<void>("open_external", { url }),

  // local development
  listeningPorts: () => call<T.ListeningPort[]>("listening_ports"),
  projects: () => call<T.Project[]>("projects_list"),
  saveProject: (project: T.Project) => call<T.Project>("project_save", { project }),
  deleteProject: (id: string) => call<void>("project_delete", { id }),
  pickDirectory: () => call<string | null>("pick_directory"),
  startManaged: (request: { projectId: string | null; label: string; commandLine: string; cwd: string }) =>
    call<T.RunInfo>("managed_start", { request }),
  stopManaged: (runId: string) => call<T.RunInfo>("managed_stop", { runId }),
  managedRuns: () => call<T.RunInfo[]>("managed_list"),
  managedOutput: (runId: string, afterSeq?: number) =>
    call<T.OutputLine[]>("managed_output", { runId, afterSeq: afterSeq ?? null }),
  removeManaged: (runId: string) => call<void>("managed_remove", { runId }),
  openTerminal: (directory: string) => call<void>("open_terminal", { directory }),

  // battery
  battery: () => call<T.BatteryStatus>("battery_status"),
  batteryHistory: (hours = 24) => call<T.BatteryPoint[]>("battery_history", { hours }),
  batteryWindowsReport: () => call<string>("battery_windows_report"),

  // usb
  usbDevices: () => call<T.UsbOverview>("usb_devices"),
  usbEvents: (limit = 500) => call<T.UsbEventRecord[]>("usb_events", { limit }),
  usbSetTrust: (deviceId: string, trust: T.Trust) => call<void>("usb_set_trust", { deviceId, trust }),
  usbSetEnabled: (deviceId: string, enabled: boolean) =>
    call<void>("usb_set_enabled", { deviceId, enabled, confirmation: "I understand" }),

  // drivers
  drivers: (refresh = false) => call<{ scannedAt: string; drivers: T.DriverRecord[] }>("drivers_scan", { refresh }),
  openSystemTool: (tool: T.SystemTool) => call<void>("open_system_tool", { tool }),

  // running programs
  programs: () => call<T.ProgramList>("process_list"),

  // wi-fi
  wifiStatus: () => call<T.WifiStatus>("wifi_status"),
  wifiNetworks: () => call<T.WifiNetworks>("wifi_networks"),
  wifiProfiles: () => call<string[]>("wifi_profiles"),
  wifiHistory: () => call<T.WifiSample[]>("wifi_history"),
  wifiConnect: (profile: string) => call<void>("wifi_connect", { profile }),
  wifiDisconnect: (iface?: string) => call<void>("wifi_disconnect", { interface: iface }),

  // fixes & privileges
  runFix: (fix: T.FixId) => call<T.FixResult>("fix_run", { fix }),
  permissions: () => call<T.PermissionsStatus>("permissions_status"),
  relaunch: (admin: boolean) => call<void>("app_relaunch", { admin }),

  // software
  softwareScan: () => call<T.InstalledApp[]>("software_scan"),
  softwareCached: () => call<T.InstalledApp[]>("software_cached"),

  // logs
  pickLogFile: () => call<T.PickedFile | null>("log_pick_file"),
  readLogFile: (path: string, offset: number, maxBytes?: number) =>
    call<T.FileChunk>("log_read_file", { path, offset, maxBytes: maxBytes ?? null }),
  windowsEvents: (channel: string, maxEvents = 500) =>
    call<T.WinEvent[]>("log_windows_events", { channel, maxEvents }),
  bookmarkLog: (entry: { source: string | null; ts: string | null; severity: string | null; provider: string | null; eventId: string | null; message: string; raw: string }, note?: string) =>
    call<number>("log_bookmark", { entry, note: note ?? null }),
  logBookmarks: () => call<T.LogBookmark[]>("log_bookmarks"),
  deleteLogBookmark: (id: number) => call<void>("log_bookmark_delete", { id }),

  // diagnostics
  interfaces: () => call<T.InterfaceInfo[]>("diag_interfaces"),
  dnsTest: (domain: string, servers: string[]) => call<T.DnsTest>("diag_dns", { domain, servers }),
  ping: (target: string, count = 4) => call<T.PingStats>("diag_ping", { target, count }),
  tcpTest: (target: string, port: number) => call<T.TcpTest>("diag_tcp", { target, port }),
  traceroute: (target: string, maxHops = 30) => call<T.Hop[]>("diag_traceroute", { target, maxHops }),
  setDiagCancel: (cancelled: boolean) => call<void>("diag_set_cancel", { cancelled }),
  diagStartRun: (target: string) => call<string>("diag_start_run", { target }),
  diagAddResult: (r: { runId: string; test: string; target: string | null; outcome: string; metric: unknown; message: string }) =>
    call<void>("diag_add_result", r),
  diagFinishRun: (runId: string, status: string, summary: string, severity: T.Severity) =>
    call<void>("diag_finish_run", { runId, status, summary, severity }),
  diagRuns: (limit = 20) => call<T.DiagRunRecord[]>("diag_runs", { limit }),

  // activity, settings, privacy, export
  activity: (opts: { query?: string; module?: string; limit?: number } = {}) =>
    call<T.ActivityEvent[]>("activity_list", {
      query: opts.query ?? null,
      module: opts.module ?? null,
      limit: opts.limit ?? 200,
    }),
  recordActivity: (module: string, kind: string, severity: T.Severity, title: string, detail?: string) =>
    call<number>("activity_record", { module, kind, severity, title, detail: detail ?? null }),
  settings: () => call<T.Settings>("settings_get_all"),
  setSetting: (key: string, value: unknown) => call<void>("settings_set", { key, value }),
  storageInfo: () => call<T.StorageInfo>("storage_info"),
  clearHistory: (scope: string) => call<number>("clear_history", { scope }),
  exportSave: (defaultName: string, content: string, format: "csv" | "json" | "html" | "txt" | "md" | "mid" | "wav") =>
    call<string | null>("export_save", { defaultName, content, format }),

  // screen time
  screenTime: (day?: string) => call<T.ScreenTimeSummary>("screentime_summary", { day: day ?? null }),
  screenTimeAppWeek: (key: string, day?: string) => call<{ day: string; seconds: number }[]>("screentime_app_week", { key, day: day ?? null }),

  // this pc, devices, account
  specs: (refresh = false) => call<T.DeviceSpecs>("device_specs", { refresh }),
  peripherals: (refresh = false) => call<{ readAt: string; devices: T.Peripheral[] }>("peripherals_list", { refresh }),
  userProfile: () => call<T.UserProfile>("user_profile"),
  networkFlows: () => call<T.FlowSnapshot>("network_flows"),
  networkGeo: () => call<T.GeoSnapshot>("network_geo"),
  privacyAccess: () => call<T.PrivacyStatus>("privacy_access"),
  hearingStatus: () => call<T.HearingStatus>("hearing_status"),
  storageScan: (root?: string) => call<T.StorageScan>("storage_scan", root ? { root } : {}),
  storageLast: () => call<T.StorageScan | null>("storage_last"),
  automationRules: () => call<{ defs: T.RuleDef[]; rules: T.AutomationRule[] }>("automation_rules"),
  automationSave: (rules: T.AutomationRule[]) => call<T.AutomationRule[]>("automation_save", { rules }),
  // forecasts, startup, changes, assistant, companion
  forecasts: () => call<T.Forecast[]>("forecast_list"),
  costs: () => call<T.CostSummary>("costs_summary"),
  costsPlan: () => call<T.PowerPlan>("costs_plan"),
  usageData: (days: number) => call<T.DataUsage>("usage_data", { days }),
  usageEnergy: (days: number, battery: boolean) => call<T.EnergyUsage>("usage_energy", { days, battery }),
  appsList: (force = false) => call<T.AppEntry[]>("apps_list", { force }),
  appsUninstall: (id: string) => call<{ started: boolean; message: string }>("apps_uninstall", { id }),
  junkScan: () => call<T.JunkCategory[]>("junk_scan"),
  junkClean: (ids: T.JunkId[]) => call<T.CleanResult>("junk_clean", { ids }),
  wifiJoin: (ssid: string, password: string | null) => call<{ ssid: string; connected: boolean; message: string }>("wifi_join", { ssid, password }),
  wifiPortalCheck: () => call<T.PortalState>("wifi_portal_check"),
  wifiPortalOpen: (url: string) => call<void>("wifi_portal_open", { url }),
  costsFx: (from: string, to: string) => call<{ rate: number; asOf: string }>("costs_fx", { from, to }),
  bootHistory: (limit = 60) => call<T.BootRecord[]>("boot_history", { limit }),
  tasksList: () => call<T.ScheduledTask[]>("tasks_list"),
  taskSet: (id: string, enabled: boolean) => call<T.ScheduledTask[]>("task_set", { id, enabled, confirmation: "I understand" }),
  appUpdates: (force = false) => call<T.AppUpdates>("app_updates", { force }),
  appUpdateInstall: (id: string, source: string) => call<T.UpgradeResult>("app_update_install", { id, source }),
  protectionStatus: () => call<T.ProtectionStatus>("protection_status"),
  restorePoints: () => call<{ visible: boolean; points: T.RestorePoint[] }>("restore_points"),
  restorePointCreate: () => call<T.RestoreResult>("restore_point_create"),
  startupList: () => call<{ elevated: boolean; items: T.StartupItem[] }>("startup_list"),
  startupSet: (id: string, enabled: boolean) => call<{ elevated: boolean; items: T.StartupItem[] }>("startup_set", { id, enabled, confirmation: "I understand" }),
  changes: (days = 30, category: T.ChangeCategory | null = null) => call<T.ChangeTimeline>("changes_timeline", { days, category }),
  changesScan: () => call<number>("changes_scan"),
  aiDetect: () => call<T.AiProvider[]>("assistant_detect"),
  ask: (id: string, question: string, history: { role: "user" | "assistant"; content: string }[]) => call<T.AssistantAnswer>("assistant_ask", { id, question, history }),
  askCancel: (id: string) => call<void>("assistant_cancel", { id }),
  companionStatus: () => call<T.CompanionStatus>("companion_status"),
  companionSet: (enabled: boolean) => call<T.CompanionStatus>("companion_set", { enabled }),
  companionRotate: () => call<T.CompanionStatus>("companion_rotate"),
  miniBarToggle: (on?: boolean) => call<boolean>("minibar_toggle", on == null ? {} : { on }),
  appReveal: (route?: string) => call<void>("app_reveal", route ? { route } : {}),
  vulnStatus: () => call<T.VulnStatus>("vuln_status"),
  vulnFindings: () => call<T.VulnFinding[]>("vuln_findings"),
  vulnCheck: (consent = false) => call<T.VulnStatus>("vuln_check", { consent }),
  vulnSetStatus: (id: string, status: "open" | "acknowledged" | "false_positive") => call<void>("vuln_set_status", { id, status }),
  spotifyStatus: () => call<{ clientId: string; connected: boolean; redirectUri: string }>("spotify_status"),
  spotifyLogin: () => call<boolean>("spotify_login"),
  spotifyLogout: () => call<boolean>("spotify_logout"),
  spotifyStartApp: () => call<"minimised" | "opened">("spotify_start_app"),
  spotifyMe: () => call<{ name: string; premium: boolean | null; image: string | null }>("spotify", { op: "me" }),
  spotifyCover: () => call<{ title: string; artists: string; image: string | null } | null>("spotify", { op: "cover" }),
  spotifyPlayer: () => call<T.SpPlayer | null>("spotify", { op: "player" }),
  spotifyDevices: () => call<T.SpDevice[]>("spotify", { op: "devices" }),
  spotifyPlaylists: () => call<T.SpPlaylist[]>("spotify", { op: "playlists" }),
  spotifyPlaylist: (id: string) => call<T.SpTrack[]>("spotify", { op: "playlist", id }),
  spotifyLiked: () => call<T.SpTrack[]>("spotify", { op: "liked" }),
  spotifyRecent: () => call<T.SpTrack[]>("spotify", { op: "recent" }),
  spotifySearch: (q: string) => call<T.SpTrack[]>("spotify", { op: "search", q }),
  spotifyDo: (a: { op: "play"; contextUri?: string; uris?: string[]; offset?: number; deviceId?: string } | { op: "pause" | "next" | "previous" } | { op: "seek"; ms: number } | { op: "volume"; pct: number } | { op: "shuffle"; on: boolean } | { op: "repeat"; mode: "off" | "context" | "track" } | { op: "transfer"; deviceId: string } | { op: "queue"; uri: string }) =>
    call<unknown>("spotify", a),
  mediaWaves: (on: boolean, onTop?: boolean, edge?: "bottom" | "top" | "left" | "right") => call<boolean>("media_waves", { on, onTop, edge }),
  mediaIdlePreview: () => call<boolean>("media_idle_preview"),
  mediaIdleClose: () => call<boolean>("media_idle_close"),
  gameStatus: () => call<T.GameStatus>("game_status"),
  gameStart: (boost: boolean) => call<unknown>("game_start", { boost }),
  gameEnd: () => call<T.GameReport | null>("game_end"),
  gamePing: (target: string, count = 20) => call<T.PingResult>("game_ping", { target, count }),
  deskOpen: () => call<boolean>("desk_open"),
  tripwireStatus: () => call<T.TripwireStatus>("tripwire_status"),
  tripwireSet: (on: boolean) => call<T.TripwireStatus>("tripwire_set", { on }),
  tripwireCheck: () => call<T.TripwireStatus>("tripwire_check"),
  lanTrust: (network: string, mac: string, trusted: boolean) => call<boolean>("lan_trust", { network, mac, trusted }),
  rewindDay: (day?: string) => call<T.RewindDay>("rewind_day", { day }),
  lanDevices: (sweep = false) => call<T.LanScan>("lan_devices", { sweep }),
  artwork: (q: { title: string; artist: string }) => call<T.ArtworkResult>("media_artwork", q),
  lyrics: (q: { title: string; artist: string; album: string; duration: number | null }) => call<T.LyricsResult>("media_lyrics", q),
  mediaNowPlaying: () => call<T.MediaSession[]>("media_now_playing"),
  mediaControl: (appId: string, action: T.MediaAction) => call<boolean>("media_control", { appId, action }),
  soundSources: () => call<T.SoundSources>("sound_sources"),

  // power
  powerStatus: () => call<T.PowerStatus>("power_status"),
  setPowerMode: (mode: T.PowerMode) => call<void>("power_set_mode", { mode }),
  setPowerTimeout: (kind: "screen" | "sleep", source: "ac" | "dc", minutes: number) => call<void>("power_set_timeout", { kind, source, minutes }),
  setBrightness: (level: number, record = false) => call<void>("power_set_brightness", { level, record }),

  // driver updates
  driverUpdates: () => call<T.DriverUpdateScan>("driver_updates"),
  checkDriverUpdates: (record = false) => call<T.DriverUpdateScan>("driver_updates_check", { record }),
  installDriverUpdate: (id: string) => call<T.InstallResult>("driver_update_install", { id }),

  // wi-fi keys and QR
  wifiKey: (profile: string) => call<T.WifiKey>("wifi_key", { profile }),
  wifiQrParse: (text: string) => call<{ ssid: string; type: string; hasPassword: boolean; hidden: boolean } | null>("wifi_qr_parse", { text }),
  wifiAddFromQr: (text: string) => call<{ ssid: string; connected: boolean; message: string }>("wifi_add_from_qr", { text }),

  // notifications
  notifications: (limit = 30) => call<T.NotificationList>("notifications_list", { limit }),
  markNotificationsRead: () => call<void>("notifications_mark_read"),

  // machine health
  thermal: () => call<T.ThermalStatus>("health_thermal"),
  healthReport: () => call<T.HealthReport>("health_report"),
  setCooling: (on: boolean, cap = 80) => call<T.ThermalStatus>("health_cooling", { on, cap }),
  markCleaned: (day?: string) => call<void>("maintenance_mark_cleaned", { day: day ?? null }),

  // app updates
  updateStatus: () => call<T.UpdateInfo>("update_status"),
  checkUpdate: () => call<T.UpdateInfo>("update_check"),
  prepareUpdate: () => call<T.UpdateInfo>("update_prepare"),
  pickUpdateFile: () => call<T.UpdateInfo | null>("update_pick_file"),
  applyUpdate: () => call<void>("update_apply"),
};
