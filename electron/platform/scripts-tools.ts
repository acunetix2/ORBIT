// App usage, uninstall and cleanup scripts (same contract as SCRIPTS: fixed text, `$p` data only).

export const TOOL_SCRIPTS = {
  // Gaming checks (read only): Game Mode, hardware GPU scheduling, background capture, the GPU and its
  // driver date, and whether the internet connection is wired or Wi-Fi.
  game_checks: String.raw`param($p)
function RegVal($path, $name) { try { (Get-ItemProperty -Path $path -Name $name -ErrorAction Stop).$name } catch { $null } }
$route = Get-NetRoute -DestinationPrefix '0.0.0.0/0' -ErrorAction SilentlyContinue | Sort-Object { $_.RouteMetric + $_.InterfaceMetric } | Select-Object -First 1
$ad = if ($route) { Get-NetAdapter -InterfaceIndex $route.InterfaceIndex -ErrorAction SilentlyContinue } else { $null }
$gpus = @(Get-CimInstance Win32_VideoController | ForEach-Object { [pscustomobject]@{ n=[string]$_.Name; d= if ($_.DriverDate) { $_.DriverDate.ToString('yyyy-MM-dd') } else { $null }; v=[string]$_.DriverVersion } })
[pscustomobject]@{
  gameMode = RegVal 'HKCU:\Software\Microsoft\GameBar' 'AutoGameModeEnabled'
  hags = RegVal 'HKLM:\SYSTEM\CurrentControlSet\Control\GraphicsDrivers' 'HwSchMode'
  dvr = RegVal 'HKCU:\System\GameConfigStore' 'GameDVR_Enabled'
  bgCapture = RegVal 'HKCU:\Software\Microsoft\Windows\CurrentVersion\GameDVR' 'HistoricalCaptureEnabled'
  media = if ($ad) { [string]$ad.PhysicalMediaType } else { $null }
  link = if ($ad) { [string]$ad.LinkSpeed } else { $null }
  gpus = $gpus
}`,

  // Bytes each process has written since it started (Win32_Process.WriteTransferCount): two calls a
  // couple of seconds apart show who is writing hardest right now. Read only.
  proc_io: String.raw`param($p)
Get-CimInstance Win32_Process -Property ProcessId,Name,ExecutablePath,WriteTransferCount | ForEach-Object {
  [pscustomobject]@{ id=[int]$_.ProcessId; n=[string]$_.Name; x=[string]$_.ExecutablePath; w=[double]$_.WriteTransferCount } }`,

  // Devices on the network this PC is connected to (the default-route IPv4 interface): Windows'
  // neighbour (ARP) table, plus reverse-DNS names. With sweep, first pings each address of the
  // subnet once so idle devices answer; only for private ranges of /22 or smaller. Reads no traffic.
  lan_devices: String.raw`param($p)
$route = Get-NetRoute -DestinationPrefix '0.0.0.0/0' -ErrorAction SilentlyContinue | Sort-Object { $_.RouteMetric + $_.InterfaceMetric } | Select-Object -First 1
if (-not $route) { return [pscustomobject]@{ ok=$false; reason='offline' } }
$idx = $route.InterfaceIndex
$addr = Get-NetIPAddress -InterfaceIndex $idx -AddressFamily IPv4 -ErrorAction SilentlyContinue | Where-Object { $_.PrefixOrigin -ne 'WellKnown' } | Select-Object -First 1
if (-not $addr) { return [pscustomobject]@{ ok=$false; reason='noip' } }
$ad = Get-NetAdapter -InterfaceIndex $idx -ErrorAction SilentlyContinue
function ToNum([string]$ip) { $b = ([System.Net.IPAddress]::Parse($ip)).GetAddressBytes(); [Array]::Reverse($b); [uint64][BitConverter]::ToUInt32($b, 0) }
function ToIp([uint64]$n) { $b = [BitConverter]::GetBytes([uint32]$n); [Array]::Reverse($b); ([System.Net.IPAddress]::new($b)).ToString() }
$pl = [int]$addr.PrefixLength
$me = ToNum $addr.IPAddress
$size = [uint64][Math]::Pow(2, 32 - $pl)
$net = [uint64]([Math]::Floor($me / $size) * $size)
$o = $addr.IPAddress.Split('.') | ForEach-Object { [int]$_ }
$private = ($o[0] -eq 10) -or ($o[0] -eq 172 -and $o[1] -ge 16 -and $o[1] -le 31) -or ($o[0] -eq 192 -and $o[1] -eq 168)
$sweepable = $private -and $pl -ge 22 -and $pl -le 30
$swept = $false
if ($p.sweep -and $sweepable) {
  $all = for ($i = [uint64]1; $i -lt $size - 1; $i++) { ToIp ($net + $i) }
  for ($k = 0; $k -lt $all.Count; $k += 128) {
    $batch = @($all[$k..([Math]::Min($k + 127, $all.Count - 1))] | ForEach-Object { (New-Object System.Net.NetworkInformation.Ping).SendPingAsync($_, 600) })
    try { [void][System.Threading.Tasks.Task]::WaitAll([System.Threading.Tasks.Task[]]$batch, 3000) } catch { }
  }
  $swept = $true
}
$rtt = @{}
$seen = @(Get-NetNeighbor -InterfaceIndex $idx -AddressFamily IPv4 -ErrorAction SilentlyContinue | Where-Object {
  $_.LinkLayerAddress -and $_.LinkLayerAddress -ne '00-00-00-00-00-00' -and $_.LinkLayerAddress -ne 'FF-FF-FF-FF-FF-FF' -and
  $_.State -ne 'Unreachable' -and $_.State -ne 'Incomplete' })
$devs = @($seen | Where-Object { $n = ToNum $_.IPAddress; $n -gt $net -and $n -lt ($net + $size - 1) })
$names = @{}
foreach ($d in $devs + @([pscustomobject]@{ IPAddress = $addr.IPAddress })) { $names[$d.IPAddress] = [System.Net.Dns]::GetHostEntryAsync($d.IPAddress) }
try { [void][System.Threading.Tasks.Task]::WaitAll([System.Threading.Tasks.Task[]]@($names.Values), 2500) } catch { }
$nameOf = { param($ip) $t = $names[$ip]; if ($t -and $t.Status -eq 'RanToCompletion' -and $t.Result.HostName -ne $ip) { [string]$t.Result.HostName } else { $null } }
[pscustomobject]@{
  ok = $true; iface = [string]$ad.Name; desc = [string]$ad.InterfaceDescription; ip = [string]$addr.IPAddress; prefix = $pl
  gw = [string]$route.NextHop; mac = [string]$ad.MacAddress; host = [string]$env:COMPUTERNAME; private = [bool]$private; sweepable = [bool]$sweepable; swept = $swept
  network = (ToIp $net) + '/' + $pl
  devices = @($devs | ForEach-Object { [pscustomobject]@{ ip = [string]$_.IPAddress; mac = [string]$_.LinkLayerAddress; state = [string]$_.State; name = (& $nameOf $_.IPAddress) } })
}`,

  // Data used per app, from Windows' own network usage accounting (what Settings > Network >
  // Data usage shows). Summed over every network profile; no administrator rights needed.
  // Device paths (\device\harddiskvolume3\...) are turned into drive paths.
  net_usage: String.raw`param($p)
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$null = [Windows.Networking.Connectivity.NetworkInformation, Windows.Networking.Connectivity, ContentType = WindowsRuntime]
if (-not ('OrbitDos' -as [type])) {
  Add-Type -Namespace '' -Name OrbitDos -MemberDefinition '[DllImport("kernel32.dll", CharSet = CharSet.Unicode)] public static extern uint QueryDosDevice(string lpDeviceName, System.Text.StringBuilder lpTargetPath, int ucchMax);'
}
$map = @{}
foreach ($d in [System.IO.DriveInfo]::GetDrives()) {
  $sb = New-Object System.Text.StringBuilder 512
  $l = $d.Name.Substring(0, 2)
  if ([OrbitDos]::QueryDosDevice($l, $sb, 512) -gt 0) { $map[$sb.ToString().ToLower()] = $l }
}
$asTask = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -like 'IAsyncOperation*' })[0]
$gen = $asTask.MakeGenericMethod([System.Collections.Generic.IReadOnlyList[Windows.Networking.Connectivity.AttributedNetworkUsage]])
$states = New-Object Windows.Networking.Connectivity.NetworkUsageStates
$states.Roaming = [Windows.Networking.Connectivity.TriStates]::DoNotCare
$states.Shared = [Windows.Networking.Connectivity.TriStates]::DoNotCare
$from = [DateTimeOffset]::Parse([string]$p.from)
$to = [DateTimeOffset]::Now
$tot = @{}
foreach ($prof in [Windows.Networking.Connectivity.NetworkInformation]::GetConnectionProfiles()) {
  try {
    $t = $gen.Invoke($null, @($prof.GetAttributedNetworkUsageAsync($from, $to, $states)))
    if (-not $t.Wait(15000)) { continue }
    foreach ($u in $t.Result) {
      $id = [string]$u.AttributionId
      if (-not $tot.ContainsKey($id)) { $tot[$id] = @{ n = [string]$u.AttributionName; rx = [int64]0; tx = [int64]0 } }
      $tot[$id].rx += [int64]$u.BytesReceived
      $tot[$id].tx += [int64]$u.BytesSent
    }
  } catch {}
}
foreach ($id in $tot.Keys) {
  $path = $null
  if ($id -match '^\\device\\harddiskvolume\d+\\') {
    $dev = $matches[0].TrimEnd('\').ToLower()
    if ($map.ContainsKey($dev)) { $path = $map[$dev] + $id.Substring($dev.Length) }
  }
  [pscustomobject]@{ id = $id; n = $tot[$id].n; path = $path; rx = $tot[$id].rx; tx = $tot[$id].tx }
}`,

  // Installed programs with what's needed to show and uninstall them: icon, uninstall command,
  // size, and for Store apps the package name and logo.
  apps_full: String.raw`param($p)
$roots = @(
  @{ p='HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\*'; s='machine' },
  @{ p='HKLM:\SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\*'; s='machine32' },
  @{ p='HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*'; s='user' })
foreach ($r in $roots) {
  Get-ItemProperty -Path $r.p -ErrorAction SilentlyContinue |
    Where-Object { $_.DisplayName -and $_.SystemComponent -ne 1 -and -not $_.ParentKeyName -and ($_.ReleaseType -notin @('Update','Hotfix','Security Update')) } |
    ForEach-Object { [pscustomobject]@{ k=[string]$_.PSChildName; n=[string]$_.DisplayName; v=[string]$_.DisplayVersion; pub=[string]$_.Publisher; d=[string]$_.InstallDate; loc=[string]$_.InstallLocation; ico=[string]$_.DisplayIcon; un=[string]$_.UninstallString; q=[string]$_.QuietUninstallString; sz=[int64]$_.EstimatedSize; s=$r.s } } }
Get-AppxPackage -ErrorAction SilentlyContinue | Where-Object { -not $_.IsFramework -and $_.SignatureKind -eq 'Store' -and -not $_.IsResourcePackage -and $_.NonRemovable -ne $true } | ForEach-Object {
  $logo = $null; $name = [string]$_.Name
  try {
    $m = Get-AppxPackageManifest -Package $_.PackageFullName -ErrorAction Stop
    $dn = [string]$m.Package.Properties.DisplayName
    if ($dn -and $dn -notmatch '^ms-resource:') { $name = $dn }
    $rel = [string]$m.Package.Properties.Logo
    if ($rel) {
      $full = Join-Path $_.InstallLocation $rel
      if (Test-Path -LiteralPath $full) { $logo = $full } else {
        $dir = Split-Path $full -Parent; $base = [IO.Path]::GetFileNameWithoutExtension($full)
        $hit = Get-ChildItem -LiteralPath $dir -Filter "$base*.png" -ErrorAction SilentlyContinue | Sort-Object Length | Select-Object -First 1
        if ($hit) { $logo = $hit.FullName } } }
  } catch {}
  [pscustomobject]@{ k=[string]$_.PackageFullName; n=$name; v=[string]$_.Version; pub=[string]$_.PublisherId; d=$null; loc=[string]$_.InstallLocation; ico=$logo; un=$null; q=$null; sz=[int64]0; s='store' } }`,

  // Remove a Store app for the current user. The package name comes from apps_full, re-checked here.
  appx_remove: String.raw`param($p)
$pkg = Get-AppxPackage -ErrorAction Stop | Where-Object { $_.PackageFullName -eq [string]$p.pkg } | Select-Object -First 1
if (-not $pkg) { throw 'That app is no longer installed.' }
Remove-AppxPackage -Package $pkg.PackageFullName -ErrorAction Stop
[pscustomobject]@{ ok = $true }`,

  // Recycle Bin size and item count (all drives, current user).
  recycle_info: String.raw`param($p)
$sh = New-Object -ComObject Shell.Application
$bin = $sh.Namespace(10)
$size = [int64]0; $n = 0
foreach ($i in $bin.Items()) { $n++; try { $size += [int64]$i.ExtendedProperty('Size') } catch {} }
[pscustomobject]@{ n = $n; size = $size }`,

  recycle_empty: String.raw`param($p)
Clear-RecycleBin -Force -ErrorAction SilentlyContinue
[pscustomobject]@{ ok = $true }`,
};
