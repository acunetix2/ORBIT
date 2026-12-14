// Types mirroring the native command contracts (see API_SPEC.md).

export interface SystemSnapshot {
  observedAt: string;
  platform: string;
  osName: string | null;
  osVersion: string | null;
  kernelVersion: string | null;
  hostName: string | null;
  userName: string | null;
  uptimeSecs: number;
  cpuBrand: string | null;
  cpuCores: number;
  cpuPercent: number | null;
  memTotalBytes: number;
  memUsedBytes: number;
  processCount: number;
  elevated: boolean;
  orbitVersion: string;
}

export interface ProcessInfo {
  pid: number;
  name: string;
  exePath: string | null;
  parentPid: number | null;
  startTime: string | null;
  memoryBytes: number;
  cpuPercent: number | null;
  status: string;
  pathRestricted: boolean;
  protected: boolean;
}

export type Scope =
  | "loopback"
  | "private"
  | "public"
  | "link-local"
  | "multicast"
  | "unspecified"
  | "cgnat"
  | "unknown";

export interface Connection {
  protocol: "TCP" | "UDP";
  family: "IPv4" | "IPv6";
  localAddr: string;
  localPort: number;
  remoteAddr: string | null;
  remotePort: number | null;
  state: string;
  pid: number | null;
  processName: string | null;
  exePath: string | null;
  remoteScope: Scope | null;
  localScope: Scope;
}

export interface ConnectionsSnapshot {
  observedAt: string;
  connections: Connection[];
  elevated: boolean;
  restrictedPaths: number;
  source: string;
}

export interface HistoryRow {
  processName: string;
  exePath: string | null;
  lastPid: number | null;
  protocol: string;
  remoteAddr: string;
  remotePort: number;
  lastState: string | null;
  firstSeen: string;
  lastSeen: string;
  observations: number;
}

export interface ResolveResult {
  ip: string;
  status: "resolved" | "no_record" | "pending" | "invalid" | "disabled";
  hostname: string | null;
}

export interface ListeningPort {
  protocol: "TCP" | "UDP";
  family: "IPv4" | "IPv6";
  port: number;
  bindAddr: string;
  bindScope: Scope;
  pid: number | null;
  processName: string | null;
  exePath: string | null;
  launchedByOrbit: boolean;
  managedRunId: string | null;
}

export interface ProjectCommand {
  label: string;
  command: string;
}

export type ProjectProfile = "frontend" | "backend" | "full-stack" | "lab" | "custom";

export interface Project {
  id: string | null;
  name: string;
  directory: string;
  profile: ProjectProfile;
  commands: ProjectCommand[];
}

export interface RunInfo {
  id: string;
  projectId: string | null;
  label: string;
  program: string;
  args: string[];
  cwd: string;
  pid: number | null;
  startedAt: string;
  endedAt: string | null;
  exitCode: number | null;
  status: "running" | "exited" | "stopped" | "failed_to_start";
}

export interface OutputLine {
  seq: number;
  stream: "stdout" | "stderr" | "system";
  text: string;
  ts: string;
}

export interface BatteryReading {
  index: number;
  vendor: string | null;
  model: string | null;
  serial: string | null;
  technology: string | null;
  state: string;
  percent: number | null;
  energyWh: number | null;
  energyFullWh: number | null;
  energyDesignWh: number | null;
  energyRateW: number | null;
  voltageV: number | null;
  temperatureC: number | null;
  cycleCount: number | null;
  timeToEmptySecs: number | null;
  timeToFullSecs: number | null;
  designSource: string | null;
}

export interface BatteryStatus {
  observedAt: string;
  batteries: BatteryReading[];
  source: string;
}

export interface BatteryPoint {
  ts: string;
  batteryIndex: number;
  percent: number | null;
  state: string | null;
  energyRateW: number | null;
  temperatureC: number | null;
}

export type Trust = "trusted" | "untrusted" | "unknown";

export interface UsbDeviceRecord {
  deviceId: string;
  name: string | null;
  manufacturer: string | null;
  vendorId: string | null;
  productId: string | null;
  serial: string | null;
  deviceClass: string | null;
  trust: Trust;
  firstSeen: string;
  lastSeen: string;
  connected: boolean;
  infrastructure: boolean;
  status: string | null;
  service: string | null;
}

export interface UsbOverview {
  devices: UsbDeviceRecord[];
  watchMode: string;
  enumerated: boolean;
  elevated: boolean;
}

export interface UsbEventRecord {
  deviceId: string;
  name: string | null;
  ts: string;
  kind: "connected" | "disconnected" | "trust_changed" | "first_seen";
}

export interface InstalledApp {
  id: string;
  name: string;
  normalizedName: string;
  version: string | null;
  publisher: string | null;
  installDate: string | null;
  installLocation: string | null;
  source: string;
  scannedAt: string;
}

export interface PickedFile {
  path: string;
  name: string;
  sizeBytes: number;
}

export interface FileChunk {
  text: string;
  nextOffset: number;
  sizeBytes: number;
  eof: boolean;
  encoding: string;
}

export interface InterfaceInfo {
  index: number;
  name: string;
  friendlyName: string | null;
  description: string | null;
  kind: string;
  mac: string | null;
  ipv4: string[];
  ipv6: string[];
  gatewayIpv4: string[];
  gatewayIpv6: string[];
  dnsServers: string[];
  isUp: boolean;
  isLoopback: boolean;
  isDefault: boolean;
  dhcp: boolean;
  linkSpeedBps: number | null;
}

export interface DnsServerResult {
  server: string;
  outcome: "answered" | "no_a_records" | "nxdomain" | "servfail" | "refused" | "timeout" | "error";
  rttMs: number | null;
  answers: string[];
}

export interface DnsTest {
  domain: string;
  systemResolverOk: boolean;
  systemResolverMs: number;
  systemAddresses: string[];
  systemError: string | null;
  servers: DnsServerResult[];
}

export interface PingStats {
  target: string;
  address: string;
  sent: number;
  received: number;
  lossPercent: number;
  minMs: number | null;
  avgMs: number | null;
  maxMs: number | null;
  jitterMs: number | null;
  samples: (number | null)[];
  statuses: string[];
}

export interface TcpTest {
  target: string;
  port: number;
  address: string | null;
  connected: boolean;
  connectMs: number | null;
  error: string | null;
}

export interface Hop {
  ttl: number;
  address: string | null;
  rttMs: number | null;
  probes: (number | null)[];
  status: "reply" | "timeout";
}

export interface WinEvent {
  ts: string;
  level: number;
  eventId: number;
  provider: string;
  recordId: number;
  message: string | null;
  channel: string;
}

export interface LogBookmark {
  id: number;
  source: string | null;
  ts: string | null;
  severity: string | null;
  provider: string | null;
  eventId: string | null;
  message: string;
  raw: string;
  note: string | null;
  bookmarkedAt: string;
}

export interface DiagRunRecord {
  id: string;
  startedAt: string;
  finishedAt: string | null;
  target: string | null;
  status: string;
  summary: string | null;
}

export type Severity = "info" | "notice" | "warning" | "critical";

export interface ActivityEvent {
  id: number;
  ts: string;
  module: string;
  kind: string;
  severity: Severity;
  title: string;
  detail: string | null;
  refId: string | null;
  source: string;
}

export interface Capability {
  module: string;
  feature: string;
  status: "supported" | "partial" | "permission" | "unsupported" | "planned";
  detail: string;
  requiresAdmin: boolean;
}

export interface StorageInfo {
  dbPath: string;
  dbBytes: number;
  schemaVersion: number;
  retentionDays: number;
  tables: { table: string; label: string; rows: number }[];
}

export type Settings = Record<string, unknown>;

export interface DiskInfo {
  id: string;
  label: string | null;
  fileSystem: string | null;
  sizeBytes: number;
  freeBytes: number;
}

export interface Throughput {
  observedAt: string;
  rxBytesPerSec: number | null;
  txBytesPerSec: number | null;
  adapters: number;
}

/** One 1-second performance sample (kept in memory only, last 60 s). */
export interface PerfSample {
  t: number;
  cpu: number | null;
  memUsed: number;
  memTotal: number;
  rxBps: number | null;
  txBps: number | null;
  diskActive: number | null;
  diskReadBps: number | null;
  diskWriteBps: number | null;
  disks?: DiskSample[];
  adapters?: AdapterSample[];
}
export interface DiskSample {
  id: string;
  model: string | null;
  active: number | null;
  readBps: number | null;
  writeBps: number | null;
}
export interface AdapterSample {
  id: string;
  name: string;
  description: string;
  kind: string;
  linkBps: number | null;
  rxBps: number | null;
  txBps: number | null;
}

export type DriverHealth = "problem" | "attention" | "ok" | "info";

export interface DriverRecord {
  deviceId: string;
  deviceName: string;
  deviceClass: string | null;
  provider: string | null;
  manufacturer: string | null;
  version: string | null;
  date: string | null;
  signed: boolean | null;
  signer: string | null;
  inf: string | null;
  problemCode: number;
  problem: string | null;
  advice: string | null;
  hasDriver: boolean;
  health: DriverHealth;
  reasons: string[];
}

// ---------------------------------------------------------------- running programs
export interface ProgramProcess {
  pid: number;
  name: string;
  cpuPercent: number | null;
  memoryBytes: number;
  startTime: string | null;
  windowTitle: string | null;
  protected: boolean;
}
export interface ProgramGroup {
  key: string;
  name: string;
  exeName: string;
  exePath: string | null;
  company: string | null;
  kind: "app" | "background" | "windows";
  cpuPercent: number | null;
  memoryBytes: number;
  windowTitle: string | null;
  protected: boolean;
  processes: ProgramProcess[];
}
export interface ProgramList {
  observedAt: string;
  cpuReady: boolean;
  groups: ProgramGroup[];
}

// ---------------------------------------------------------------- wi-fi
export interface WifiInterface {
  name: string;
  description: string | null;
  mac: string | null;
  state: string;
  connected: boolean;
  ssid: string | null;
  bssid: string | null;
  band: string | null;
  channel: number | null;
  radioType: string | null;
  authentication: string | null;
  cipher: string | null;
  receiveMbps: number | null;
  transmitMbps: number | null;
  signalPercent: number | null;
  rssi: number | null;
  profile: string | null;
}
export interface WifiStatus {
  available: boolean;
  reason: string | null;
  interfaces: WifiInterface[];
  observedAt: string;
}
export interface WifiBss {
  bssid: string;
  signalPercent: number | null;
  radioType: string | null;
  band: string | null;
  channel: number | null;
}
export interface WifiNetwork {
  ssid: string;
  authentication: string | null;
  encryption: string | null;
  bss: WifiBss[];
}
export interface WifiNetworks {
  networks: WifiNetwork[];
  locationRequired: boolean;
  reason: string | null;
  observedAt: string;
}
export interface WifiSample {
  t: number;
  ssid: string | null;
  signal: number | null;
  rssi: number | null;
  rx: number | null;
  tx: number | null;
}

// ---------------------------------------------------------------- fixes & permissions
export type FixId = "flush_dns" | "renew_ip" | "reset_network" | "restart_wifi" | "restart_audio" | "restart_camera";
export interface FixResult {
  fix: FixId;
  exitCode: number;
  ok: boolean;
  restartRequired: boolean;
  message: string;
}
export interface PermissionsStatus {
  elevated: boolean;
  packaged: boolean;
  location: boolean | null;
  notifications: boolean;
  startAtLogin: boolean | null;
}
export type SystemTool =
  | "device-manager"
  | "task-manager"
  | "windows-update"
  | "optional-updates"
  | "wifi-settings"
  | "wifi-saved"
  | "network-status"
  | "network-advanced"
  | "troubleshoot"
  | "location"
  | "notifications"
  | "startup-apps"
  | "power-settings"
  | "energy-saver"
  | "battery-usage"
  | "bluetooth-settings"
  | "printers-settings"
  | "display-settings"
  | "sound-settings"
  | "keyboard-settings"
  | "account-settings"
  | "about-settings"
  | "camera-privacy"
  | "camera-settings"
  | "mic-privacy"
  | "volume-mixer"
  | "graphics-settings"
  | "night-light"
  | "gaming-gamemode"
  | "gaming-captures"
  | "windows-security"
  | "virus-protection"
  | "firewall"
  | "device-security"
  | "app-browser"
  | "device-encryption"
  | "system-protection"
  | "system-restore";

// ---------------------------------------------------------------- screen time
export interface ForegroundApp {
  key: string;
  name: string;
  path: string | null;
}
export interface AppUsage {
  key: string;
  name: string;
  path: string | null;
  seconds: number;
}
export interface ScreenTimeSummary {
  day: string;
  totalSecs: number;
  apps: AppUsage[];
  hours: number[];
  week: { day: string; seconds: number }[];
  dailyAverageSecs: number;
  goalMins: number;
  current: ForegroundApp | null;
  tracking: boolean;
}

// ---------------------------------------------------------------- this pc, devices, account
export interface DeviceSpecs {
  readAt: string;
  computerName: string;
  system: { manufacturer: string; model: string; family: string | null; type: string | null; hypervisor: boolean };
  cpu: { name: string; manufacturer: string; cores: number; threads: number; baseMhz: number; currentMhz: number; l2KB: number; l3KB: number; socket: string | null; architecture: string; virtualization: boolean | null; identifier: string };
  memory: {
    totalBytes: number;
    slots: number | null;
    maxBytes: number | null;
    modules: { slot: string; sizeBytes: number; speedMTs: number; configuredMTs: number; manufacturer: string; partNumber: string; type: string | null; formFactor: string | null }[];
  };
  gpus: { name: string; vendor: string; vramBytes: number | null; driverVersion: string; driverDate: string | null; width: number; height: number; refreshHz: number }[];
  storage: { name: string; media: string; bus: string; sizeBytes: number; health: string; firmware: string }[];
  volumes: { letter: string; label: string; fs: string; sizeBytes: number; freeBytes: number; type: string }[];
  displays: { label: string; width: number; height: number; refreshHz: number; scale: number; internal: boolean; sizeInches: number | null; year: number | null }[];
  network: { name: string; description: string; mac: string; linkSpeed: string; status: string }[];
  board: { manufacturer: string; product: string };
  bios: { vendor: string; version: string; date: string | null };
  os: { name: string; version: string; build: string; displayVersion: string | null; architecture: string; installedAt: string | null; bootAt: string | null };
}
export type PeripheralKind = "keyboard" | "pointing" | "touch" | "display" | "audio-out" | "audio-in" | "camera" | "bluetooth" | "storage" | "printer" | "biometric" | "controller" | "other";
export interface Peripheral {
  id: string;
  name: string;
  kind: PeripheralKind;
  connection: "usb" | "bluetooth" | "built-in" | "display" | "network" | "virtual" | "unknown";
  connected: boolean | null;
  status: string;
  problem: boolean;
  manufacturer: string | null;
  vendorId: string | null;
  productId: string | null;
  driver: { version: string | null; provider: string | null; date: string | null };
  isDefault?: boolean;
}
export interface UserProfile {
  userName: string;
  domain: string;
  fullName: string | null;
  accountType: string;
  administrator: boolean;
  pictureDataUrl: string | null;
  lastLogon: string | null;
  computerName: string;
  bootAt: string;
}

// ---------------------------------------------------------------- power
export type PowerMode = "efficiency" | "balanced" | "performance";
export interface PowerStatus {
  mode: PowerMode | null;
  onAc: boolean;
  energySaver: boolean;
  brightness: number | null;
  timeouts: Record<"screen" | "sleep", Record<"ac" | "dc", number | null>>;
}

// ---------------------------------------------------------------- driver updates
export interface DriverUpdate {
  id: string;
  title: string;
  driverClass: string;
  driverDate: string | null;
  model: string;
  manufacturer: string;
  provider: string;
  sizeBytes: number;
  mayNeedRestart: boolean;
  description: string;
  advice: "recommended" | "optional" | "caution";
  reason: string;
}
export interface DriverUpdateScan {
  state: "idle" | "searching" | "done" | "error";
  checkedAt: string | null;
  updates: DriverUpdate[];
  error: string | null;
}
export interface InstallResult {
  ok: boolean;
  restartRequired: boolean;
  exitCode: number;
  message: string;
}

// ---------------------------------------------------------------- wi-fi keys
export interface WifiKey {
  profile: string;
  ssid: string;
  authentication: string | null;
  open: boolean;
  password: string | null;
  qr: string | null;
}

// ---------------------------------------------------------------- notifications
export interface NotificationList {
  items: ActivityEvent[];
  unread: number;
  lastSeenId: number;
}

// ---------------------------------------------------------------- health
export interface ThermalSample {
  t: number;
  maxC: number | null;
  cpu: number | null;
  perf: number | null;
}
export interface ThermalStatus {
  zones: { name: string; celsius: number; passiveLimit: number; throttled: boolean }[];
  fans: { name: string; rpm: number | null; status: string }[];
  cpuMhz: number | null;
  cpuPerf: number | null;
  latest: ThermalSample | null;
  history: ThermalSample[];
  level: "cool" | "warm" | "hot" | "critical" | "unknown";
  alertC: number;
  cooling: { active: boolean; maxStateAc: number | null; maxStateDc: number | null };
  dust: { verdict: "ok" | "watch" | "clean" | "unknown"; detail: string; samples: number };
}
export interface HealthFactor {
  id: string;
  label: string;
  status: "good" | "fair" | "poor" | "unknown";
  score: number;
  detail: string;
  route: string | null;
}
export interface HealthReport {
  score: number;
  grade: string;
  factors: HealthFactor[];
  checkedAt: string;
}

// ---------------------------------------------------------------- updates
export interface UpdateInfo {
  currentVersion: string;
  packaged: boolean;
  checkedAt: string | null;
  state: "idle" | "checking" | "available" | "downloading" | "ready" | "up-to-date" | "error";
  available: { version: string; source: "feed" | "downloads" | "file"; notes: string | null; sizeBytes: number | null; location: string } | null;
  ready: { version: string; path: string } | null;
  progress: number | null;
  error: string | null;
  feedUrl: string | null;
}

// ------------------------------------------------------------ media
export interface MediaSession {
  appId: string;
  appName: string;
  current: boolean;
  title: string;
  artist: string;
  album: string;
  genres: string[];
  kind: "music" | "video" | "image" | "unknown";
  status: "playing" | "paused" | "stopped" | "changing" | "closed" | "opened" | "unknown";
  positionSec: number | null;
  durationSec: number | null;
  positionAt: string | null;
  shuffle: boolean | null;
  repeat: string | null;
  canPlayPause: boolean;
  canNext: boolean;
  canPrevious: boolean;
  artwork: string | null;
}
export type MediaAction = "play_pause" | "next" | "previous";
export interface SoundSource {
  pid: number;
  name: string;
  exePath: string | null;
  active: boolean;
  peak: number;
  volume: number;
  muted: boolean;
  system: boolean;
}
export interface SoundSources {
  masterPeak: number;
  masterVolume: number | null;
  masterMuted: boolean;
  sources: SoundSource[];
}

// ------------------------------------------------------------ vulnerabilities
export type VulnSeverity = "critical" | "high" | "medium" | "low" | "unknown";
export interface VulnFinding {
  id: string;
  appId: string;
  appName: string;
  installedVersion: string;
  advisoryId: string;
  severity: VulnSeverity;
  cvssScore: number | null;
  affectedRange: string;
  summary: string;
  sourceUrl: string;
  publishedAt: string | null;
  exploited: boolean;
  confidence: "confirmed" | "possible";
  status: "open" | "acknowledged" | "resolved" | "false_positive";
  remediation: string | null;
  foundAt: string;
}
export interface VulnStatus {
  enabled: boolean;
  state: "idle" | "checking" | "done" | "error";
  checkedAt: string | null;
  recognized: { appId: string; name: string; version: string; cpe: string }[];
  progress: { done: number; total: number; current: string | null } | null;
  error: string | null;
  counts: { critical: number; high: number; medium: number; low: number; unknown: number; exploited: number; apps: number };
}

// ------------------------------------------------------------ network flow
export type FlowRisk = "trusted" | "normal" | "unusual" | "suspicious";
export interface FlowConn {
  id: string;
  pid: number | null;
  app: string;
  exePath: string | null;
  protocol: "TCP" | "UDP";
  state: string;
  localPort: number;
  remoteAddr: string;
  remotePort: number | null;
  scope: string;
  host: string | null;
  org: string | null;
  service: string;
  risk: FlowRisk;
  reasons: string[];
  signer: string | null;
  signature: string | null;
}
export interface GeoConn extends FlowConn {
  /** ISO country of the remote address (offline lookup), or null for local / unknown. */
  country: string | null;
}
export interface GeoSnapshot {
  observedAt: string;
  /** Windows' region setting, used as "you are here". */
  home: string | null;
  /** False when the bundled IP table is missing. */
  ready: boolean;
  conns: GeoConn[];
}
export interface FlowSnapshot {
  observedAt: string;
  elevated: boolean;
  conns: FlowConn[];
  counts: Record<FlowRisk, number>;
}

// ------------------------------------------------------------ privacy access
export type PrivacyCapability = "webcam" | "microphone" | "location";
export interface AccessRecord {
  capability: PrivacyCapability;
  app: string;
  path: string | null;
  packaged: boolean;
  allowed: boolean;
  lastStart: string | null;
  lastStop: string | null;
  inUse: boolean;
  durationSecs: number | null;
}
export interface PrivacyStatus {
  observedAt: string;
  records: AccessRecord[];
  globallyAllowed: Record<PrivacyCapability, boolean | null>;
}

// ------------------------------------------------------------ hearing
export interface HearingDay {
  day: string;
  seconds: number;
  doseSecs: number;
  loudSecs: number;
  maxDb: number | null;
}
export interface HearingStatus {
  enabled: boolean;
  days: HearingDay[];
  weekSecs: number;
  weekDosePct: number;
  nowDb: number | null;
  minutesLeftAtNow: number | null;
}

// ------------------------------------------------------------ storage map
export interface StorageNode {
  name: string;
  path: string;
  bytes: number;
  files: number;
  children?: StorageNode[];
}
export interface StorageFile {
  path: string;
  bytes: number;
  modified: string;
}
export interface StorageScan {
  root: string;
  scannedAt: string;
  durationMs: number;
  totalBytes: number;
  totalFiles: number;
  skipped: number;
  tree: StorageNode[];
  largest: StorageFile[];
  old: StorageFile[];
  duplicates: { name: string; bytes: number; paths: string[] }[];
  truncated: boolean;
}

// ------------------------------------------------------------ automation
export type RuleId = "battery_saver" | "charge_limit" | "high_cpu" | "low_disk" | "suspicious_conn" | "hearing_limit";
export interface AutomationRule {
  id: RuleId;
  enabled: boolean;
  value: number;
}
export interface RuleDef {
  id: RuleId;
  title: string;
  when: string;
  then: string;
  unit: string;
  min: number;
  max: number;
  default: number;
  changesSettings: boolean;
}

// ---------------------------------------------------------------- forecasts, startup, changes, assistant, companion

export interface Forecast {
  id: string;
  kind: "disk" | "battery" | "wear" | "money" | "data" | "runtime" | "today" | "heat" | "memory" | "boot" | "screen";
  group: "storage" | "battery" | "money" | "performance" | "habits";
  label: string;
  unit: "bytes" | "%" | "money" | "celsius" | "seconds" | "hours" | "minutes";
  currency?: string;
  current: number | null;
  threshold: number;
  thresholdLabel: string;
  perMonth: number | null;
  etaDays: number | null;
  etaDate: string | null;
  etaEarly: string | null;
  etaLate: string | null;
  projected?: { value: number; low: number; high: number; by: string } | null;
  status: "learning" | "stable" | "ok" | "soon" | "urgent" | "unavailable";
  confidence: number;
  daysCollected: number;
  points: { day: string; v: number }[];
  note: string | null;
  explain: string;
  advice: string | null;
  action: { route: string; label: string } | null;
  headline?: string;
  minDays: number;
}

export interface BootRecord {
  bootAt: string;
  logonMs: number | null;
  bootMs: number | null;
  mainMs: number | null;
  postMs: number | null;
  source: "exact" | "estimate";
  changes: { category: string; kind: string; name: string }[];
}

export interface StartupItem {
  id: string;
  name: string;
  command: string;
  process: string | null;
  location: "Run" | "Run32" | "StartupFolder";
  scope: "user" | "machine";
  enabled: boolean;
  running: boolean;
  cpuSecs: number | null;
  memBytes: number | null;
  weight: "high" | "medium" | "low" | "none";
  slowReports: number;
  canChange: boolean;
}

export type ChangeCategory = "app" | "driver" | "startup" | "service" | "update" | "windows";

export interface ChangeRow {
  id: number;
  ts: string;
  category: ChangeCategory;
  kind: "added" | "removed" | "changed";
  name: string;
  detail: string | null;
}

export interface ChangeTimeline {
  changes: ChangeRow[];
  boots: { bootAt: string; ms: number | null }[];
  tracking: boolean;
}

export interface AiProvider {
  id: "ollama" | "lmstudio";
  label: string;
  running: boolean;
  models: string[];
}

export interface AssistantAnswer {
  text: string;
  source: "ai" | "builtin";
  model: string | null;
}

export interface CompanionStatus {
  running: boolean;
  url: string | null;
  pairUrl: string | null;
  devices: { id: string; agent: string; firstSeen: string; lastSeen: string }[];
}

export interface RewindMinute {
  ts: number;
  cpu: number | null;
  mem: number | null;
  rx: number;
  tx: number;
  disk: number | null;
  watts: number | null;
  batt: number | null;
  ac: boolean | null;
  ssid: string | null;
  signal: number | null;
  app: string | null;
  top: { name: string; cpu: number }[];
}
export interface RewindEvent {
  ts: number;
  kind: "activity" | "change";
  module: string;
  severity: string;
  title: string;
}
export interface RewindDay {
  day: string;
  minutes: RewindMinute[];
  events: RewindEvent[];
  days: string[];
}
export interface LanDevice {
  ip: string;
  mac: string;
  name: string | null;
  kind: "router" | "this-pc" | "phone" | "computer" | "tv" | "printer" | "device";
  privateMac: boolean;
  state: string;
  firstSeen?: string | null;
  trusted?: boolean;
  isNew?: boolean;
}
export interface LanScan {
  ok: boolean;
  reason?: "offline" | "noip";
  iface: string;
  adapter: string;
  network: string;
  ip: string;
  gateway: string;
  privateRange: boolean;
  scannable: boolean;
  scanned: boolean;
  devices: LanDevice[];
  at: string;
  key?: string | null;
}
export interface SpTrack {
  id: string;
  uri: string;
  name: string;
  artists: string;
  album: string;
  durationMs: number;
  image: string | null;
}
export interface SpPlaylist {
  id: string;
  uri: string;
  name: string;
  count: number | null;
  owner: string;
  image: string | null;
}
export interface SpDevice {
  id: string;
  name: string;
  type: string;
  active: boolean;
  volume: number | null;
}
export interface SpPlayer {
  playing: boolean;
  progressMs: number;
  at: number;
  shuffle: boolean;
  repeat: "off" | "context" | "track";
  device: { id: string; name: string; volume: number | null } | null;
  track: SpTrack | null;
}
export interface GameCheck {
  id: "power" | "battery" | "gamemode" | "hags" | "capture" | "driver" | "network";
  label: string;
  state: "good" | "warn" | "info";
  detail: string;
  fix?: SystemTool;
}
export interface GameReport {
  game: string | null;
  startedAt: string;
  endedAt: string;
  minutes: number;
  cpuAvg: number | null;
  cpuMax: number | null;
  memMax: number | null;
  wattsAvg: number | null;
  batteryUsed: number | null;
  busiest: { name: string; cpu: number }[];
  interruptions: { at: string; title: string }[];
}
export interface GameStatus {
  playing: string | null;
  checks: GameCheck[];
  session: { startedAt: string; game: string | null; boosted: boolean } | null;
  lastReport: GameReport | null;
}
export interface PingResult {
  target: string;
  sent: number;
  received: number;
  avgMs: number | null;
  minMs: number | null;
  maxMs: number | null;
  jitterMs: number | null;
  lossPct: number;
}
export interface TripwireStatus {
  enabled: boolean;
  files: { path: string; folder: string; ok: boolean; createdAt: string }[];
  lastAlert: { at: string; path: string; what: "changed" | "deleted"; suspects: { pid: number; name: string; path: string | null; writtenBytes: number }[] } | null;
  checkedAt: string | null;
}
export interface ArtworkResult {
  status: "off" | "found" | "none" | "error";
  artist: string;
  artistImage: string | null;
  cover: string | null;
  source: string | null;
  message?: string;
}
export interface LyricsResult {
  status: "off" | "found" | "none" | "error";
  title: string;
  artist: string;
  synced: { t: number; text: string }[] | null;
  plain: string | null;
  instrumental: boolean;
  source: string | null;
  message?: string;
}

// ---------------------------------------------------------------- costs

export interface CostConfig {
  currency: string;
  tariff: { bands: { upTo: number | null; rate: number }[]; passThrough: number; repPct: number; vatPct: number; householdKwh: number };
  device: { idleW: number | null; maxW: number | null; screenW: number | null };
  internet: { kind: "fibre" | "data" | "none"; plan: string; monthly: number; perGb: number };
  display?: { currency: string; rate: number; asOf: string | null };
  tou?: { enabled: boolean; start: number; end: number; discountPct: number };
}

export interface PowerPlan {
  hours: { hour: number; wh: number; onShare: number; price: number; offPeak: boolean; fullMinutes: number }[];
  days: number;
  peakHours: number[];
  activeHours: [number, number] | null;
  shiftSaving: number | null;
  fullChargeShare: number | null;
}

export interface CostDay {
  day: string;
  kwh: number;
  rxBytes: number;
  txBytes: number;
  power: number;
  internet: number;
}

export interface CostSummary {
  config: CostConfig;
  currency: string;
  perKwh: number;
  band: number;
  now: { watts: number | null; source: "battery" | "estimate" | null; perHour: number | null };
  today: CostDay;
  month: { power: number; internet: number; kwh: number; bytes: number; projectedPower: number; projectedInternet: number };
  perGb: number | null;
  days: CostDay[];
  measuredShare: number;
  since: string | null;
}

// ---------------------------------------------------------------- app usage, apps, cleanup, wi-fi join

export interface AppData {
  key: string;
  name: string;
  path: string | null;
  rx: number;
  tx: number;
}
export interface DataUsage {
  days: number;
  from: string;
  rx: number;
  tx: number;
  apps: AppData[];
}
export interface AppEnergy {
  key: string;
  name: string;
  path: string | null;
  wh: number;
  share: number;
}
export interface EnergyUsage {
  days: number;
  battery: boolean;
  totalWh: number;
  apps: AppEnergy[];
}
export interface AppEntry {
  id: string;
  name: string;
  version: string | null;
  publisher: string | null;
  installDate: string | null;
  location: string | null;
  sizeBytes: number | null;
  scope: "user" | "machine" | "store";
  icon: string | null;
  canUninstall: boolean;
}
export type JunkId = "temp" | "wintemp" | "crash" | "wer" | "thumbs" | "shader" | "browser" | "recycle";
export interface JunkCategory {
  id: JunkId;
  label: string;
  detail: string;
  bytes: number;
  items: number;
  minAgeHours: number;
  needsAdmin: boolean;
}
export interface CleanResult {
  freedBytes: number;
  removed: number;
  skipped: number;
  byCategory: { id: JunkId; freedBytes: number; removed: number; skipped: number }[];
}
export interface PortalState {
  state: "online" | "portal" | "offline";
  url: string | null;
}

// ---------------------------------------------------------------- protection
export type CheckState = "ok" | "warn" | "bad" | "unknown";
export interface ProtectionCheck {
  id: string;
  title: string;
  state: CheckState;
  value: string;
  detail: string | null;
  fix: SystemTool | null;
}
export interface ProtectionStatus {
  observedAt: string;
  score: { ok: number; total: number };
  checks: ProtectionCheck[];
  antivirus: { name: string; on: boolean; upToDate: boolean }[];
  firewall: { name: string; on: boolean }[];
  drives: { drive: string; state: string; protected: boolean | null }[];
}
export interface RestorePoint {
  id: number;
  description: string;
  createdAt: string;
  type: number;
}
export interface RestoreResult {
  created: boolean;
  skippedRecent: boolean;
  message: string;
}

// ---------------------------------------------------------------- app updates (winget)
export interface AppUpdate {
  name: string;
  id: string;
  version: string;
  available: string;
  source: string;
  truncated: boolean;
}
export interface AppUpdates {
  available: boolean;
  reason: string | null;
  updates: AppUpdate[];
  checkedAt: string;
}
export interface UpgradeResult {
  ok: boolean;
  exitCode: number;
  message: string;
}

// ---------------------------------------------------------------- scheduled tasks
export interface ScheduledTask {
  id: string;
  path: string;
  name: string;
  enabled: boolean;
  running: boolean;
  author: string | null;
  runAs: string | null;
  elevated: boolean;
  hidden: boolean;
  command: string;
  triggers: string[];
  atLogon: boolean;
  lastRun: string | null;
  lastResult: number | null;
  nextRun: string | null;
  concerns: string[];
}
