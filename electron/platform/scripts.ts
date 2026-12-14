// Built-in PowerShell scripts. Each takes a single `$p` parameter object (JSON data) and
// returns plain objects with short keys. Never interpolate request data into these strings.

import { HW_SCRIPTS } from "./scripts-hw";
import { MEDIA_SCRIPTS } from "./scripts-media";
import { INSIGHT_SCRIPTS } from "./scripts-insight";
import { TOOL_SCRIPTS } from "./scripts-tools";
import { PROTECT_SCRIPTS } from "./scripts-protect";

export const SCRIPTS = {
  ...HW_SCRIPTS,
  ...MEDIA_SCRIPTS,
  ...INSIGHT_SCRIPTS,
  ...TOOL_SCRIPTS,
  ...PROTECT_SCRIPTS,
  sockets: String.raw`param($p)
$t = Get-NetTCPConnection -ErrorAction SilentlyContinue | ForEach-Object {
  [pscustomobject]@{ p='TCP'; la=[string]$_.LocalAddress; lp=[int]$_.LocalPort; ra=[string]$_.RemoteAddress; rp=[int]$_.RemotePort; s=[string]$_.State; id=[int]$_.OwningProcess } }
$u = Get-NetUDPEndpoint -ErrorAction SilentlyContinue | ForEach-Object {
  [pscustomobject]@{ p='UDP'; la=[string]$_.LocalAddress; lp=[int]$_.LocalPort; id=[int]$_.OwningProcess } }
@($t) + @($u)`,

  processes: String.raw`param($p)
Get-CimInstance Win32_Process -Property ProcessId,ParentProcessId,Name,ExecutablePath,CreationDate,WorkingSetSize,KernelModeTime,UserModeTime | ForEach-Object {
  [pscustomobject]@{
    id=[int]$_.ProcessId; pp=[int]$_.ParentProcessId; n=[string]$_.Name; x=$_.ExecutablePath
    c=$(if ($_.CreationDate) { $_.CreationDate.ToUniversalTime().ToString('o') } else { $null })
    ws=[int64]$_.WorkingSetSize; t=([int64]$_.KernelModeTime + [int64]$_.UserModeTime) } }`,

  drivers: String.raw`param($p)
$prob = @{}
foreach ($e in (Get-CimInstance Win32_PnPEntity -Filter "ConfigManagerErrorCode <> 0")) { $prob[[string]$e.PNPDeviceID] = $e }
$seen = @{}
foreach ($d in (Get-CimInstance Win32_PnPSignedDriver)) {
  $id = [string]$d.DeviceID; if (-not $id) { continue }
  $seen[$id] = $true
  $pe = $prob[$id]
  [pscustomobject]@{ id=$id; name=[string]$d.DeviceName; cls=[string]$d.DeviceClass; provider=[string]$d.DriverProviderName;
    mfr=[string]$d.Manufacturer; version=[string]$d.DriverVersion; date= if ($d.DriverDate) { $d.DriverDate.ToString('yyyy-MM-dd') } else { $null };
    signed= if ($d.IsSigned -eq $null) { $null } else { [bool]$d.IsSigned }; signer=[string]$d.Signer; inf=[string]$d.InfName;
    code= if ($pe) { [int]$pe.ConfigManagerErrorCode } else { 0 }; hasDriver=$true }
}
foreach ($k in $prob.Keys) {
  if ($seen[$k]) { continue }
  $e = $prob[$k]
  [pscustomobject]@{ id=$k; name=[string]$e.Name; cls=[string]$e.PNPClass; provider=$null; mfr=[string]$e.Manufacturer; version=$null; date=$null;
    signed=$null; signer=$null; inf=$null; code=[int]$e.ConfigManagerErrorCode; hasDriver=$false }
}`,
  usb: String.raw`param($p)
Get-CimInstance -ClassName Win32_PnPEntity -Filter "DeviceID LIKE 'USB%'" -Property DeviceID,Name,Manufacturer,PNPClass,Status,Service | ForEach-Object {
  [pscustomobject]@{ id=[string]$_.DeviceID; n=$_.Name; m=$_.Manufacturer; c=$_.PNPClass; s=$_.Status; svc=$_.Service } }`,

  battery: String.raw`param($p)
$b = @(Get-CimInstance Win32_Battery -ErrorAction SilentlyContinue)
if ($b.Count -eq 0) { return }
$st = @(Get-CimInstance -Namespace root\wmi -ClassName BatteryStatus -ErrorAction SilentlyContinue)
$fc = @(Get-CimInstance -Namespace root\wmi -ClassName BatteryFullChargedCapacity -ErrorAction SilentlyContinue)
$cc = @(Get-CimInstance -Namespace root\wmi -ClassName BatteryCycleCount -ErrorAction SilentlyContinue)
$sd = @(try { Get-CimInstance -Namespace root\wmi -ClassName BatteryStaticData -ErrorAction Stop } catch { })
for ($i = 0; $i -lt $b.Count; $i++) {
  $s = $(if ($st.Count -gt $i) { $st[$i] } else { $null })
  [pscustomobject]@{
    i=$i; name=$b[$i].Name; pct=$b[$i].EstimatedChargeRemaining; bs=$b[$i].BatteryStatus; rt=$b[$i].EstimatedRunTime; chem=$b[$i].Chemistry
    mv=$s.Voltage; cr=$s.ChargeRate; dr=$s.DischargeRate; rc=$s.RemainingCapacity; charging=$s.Charging; discharging=$s.Discharging; online=$s.PowerOnline
    full=$(if ($fc.Count -gt $i) { $fc[$i].FullChargedCapacity } else { $null })
    cycles=$(if ($cc.Count -gt $i) { $cc[$i].CycleCount } else { $null })
    design=$(if ($sd.Count -gt $i) { $sd[$i].DesignedCapacity } else { $null })
    mfr=$(if ($sd.Count -gt $i) { $sd[$i].ManufactureName } else { $null })
  } }`,

  apps: String.raw`param($p)
$roots = @(
  @{ p='HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\*'; s='registry:HKLM (64-bit)' },
  @{ p='HKLM:\SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\*'; s='registry:HKLM (32-bit)' },
  @{ p='HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*'; s='registry:HKCU' })
foreach ($r in $roots) {
  Get-ItemProperty -Path $r.p -ErrorAction SilentlyContinue |
    Where-Object { $_.DisplayName -and $_.SystemComponent -ne 1 -and -not $_.ParentKeyName -and ($_.ReleaseType -notin @('Update','Hotfix','Security Update')) } |
    ForEach-Object { [pscustomobject]@{ n=[string]$_.DisplayName; v=[string]$_.DisplayVersion; pub=[string]$_.Publisher; d=[string]$_.InstallDate; loc=[string]$_.InstallLocation; s=$r.s } } }
Get-AppxPackage -ErrorAction SilentlyContinue | Where-Object { -not $_.IsFramework -and $_.SignatureKind -ne 'System' -and -not $_.IsResourcePackage } |
  ForEach-Object { [pscustomobject]@{ n=[string]$_.Name; v=[string]$_.Version; pub=[string]$_.Publisher; d=$null; loc=[string]$_.InstallLocation; s='msix:current user' } }`,

  // Processes that own a visible top-level window (what Task Manager calls "Apps").
  proc_windows: String.raw`param($p)
Get-Process | Where-Object { $_.MainWindowHandle -ne 0 } | ForEach-Object { [pscustomobject]@{ id=[int]$_.Id; t=[string]$_.MainWindowTitle } }`,

  // Friendly names for executables (file version info). Paths come from the process table, never the UI.
  file_meta: String.raw`param($p)
foreach ($x in @($p.paths)) {
  if ($x -isnot [string] -or -not (Test-Path -LiteralPath $x -PathType Leaf)) { continue }
  $v = (Get-Item -LiteralPath $x -ErrorAction SilentlyContinue).VersionInfo
  if ($v) { [pscustomobject]@{ x=$x; d=[string]$v.FileDescription; c=[string]$v.CompanyName; pn=[string]$v.ProductName } } }`,

  interfaces: String.raw`param($p)
$cfg = @(Get-CimInstance Win32_NetworkAdapterConfiguration -Filter "IPEnabled = TRUE")
$ad = @(Get-CimInstance Win32_NetworkAdapter -Property InterfaceIndex,NetConnectionID,NetConnectionStatus,Speed,AdapterType)
$dns = @(Get-DnsClientServerAddress -ErrorAction SilentlyContinue)
$route = Get-NetRoute -DestinationPrefix '0.0.0.0/0' -ErrorAction SilentlyContinue | Sort-Object { $_.RouteMetric + $_.InterfaceMetric } | Select-Object -First 1
foreach ($c in $cfg) {
  $a = $ad | Where-Object { $_.InterfaceIndex -eq $c.InterfaceIndex } | Select-Object -First 1
  $d = @($dns | Where-Object { $_.InterfaceIndex -eq $c.InterfaceIndex } | ForEach-Object { $_.ServerAddresses })
  [pscustomobject]@{
    idx=[int]$c.InterfaceIndex; desc=$c.Description; fn=$a.NetConnectionID; mac=$c.MACAddress
    ip=@($c.IPAddress); sub=@($c.IPSubnet); gw=@($c.DefaultIPGateway); dns=$d; dhcp=[bool]$c.DHCPEnabled
    status=$a.NetConnectionStatus; speed=$a.Speed; type=$a.AdapterType
    def=[bool]($route -and $route.InterfaceIndex -eq $c.InterfaceIndex) } }`,

  ping: String.raw`param($p)
if ([string]$p.target -notmatch '^[A-Za-z0-9.\-:_]+$') { throw 'invalid target' }
$n = [Math]::Min([Math]::Max([int]$p.count, 1), 50)
for ($i = 0; $i -lt $n; $i++) {
  $r = Get-CimInstance Win32_PingStatus -Filter ("Address='{0}' and Timeout=1500" -f [string]$p.target)
  [pscustomobject]@{ code=$r.StatusCode; ms=$r.ResponseTime; addr=$r.ProtocolAddress; res=$r.PrimaryAddressResolutionStatus }
  if ($i -lt $n - 1) { Start-Sleep -Milliseconds 250 } }`,

  events: String.raw`param($p)
$allowed = @('System','Application','Setup','Security')
if ($allowed -notcontains [string]$p.channel) { throw 'channel not allowed' }
$n = [Math]::Min([Math]::Max([int]$p.max, 1), 5000)
try { $ev = Get-WinEvent -LogName ([string]$p.channel) -MaxEvents $n -ErrorAction Stop }
catch [System.UnauthorizedAccessException] { throw 'Access is denied' }
catch { if ($_.Exception.Message -match 'No events were found') { return } else { throw } }
$ev | ForEach-Object {
  $msg = $null; try { $msg = $_.FormatDescription() } catch { }
  [pscustomobject]@{ ts=$_.TimeCreated.ToUniversalTime().ToString('o'); lvl=[int]$_.Level; id=$_.Id; prov=$_.ProviderName; rec=$_.RecordId; msg=$msg } }`,

  disks: String.raw`param($p)
Get-CimInstance Win32_LogicalDisk -Filter "DriveType = 3" -Property DeviceID,Size,FreeSpace,FileSystem,VolumeName | ForEach-Object {
  [pscustomobject]@{ id=[string]$_.DeviceID; size=[int64]$_.Size; free=[int64]$_.FreeSpace; fs=$_.FileSystem; label=$_.VolumeName } }`,

} as const;

export type ScriptName = keyof typeof SCRIPTS;

/** Long-running USB change listener (event-driven; one line per device change). */
export const USB_WATCH_SCRIPT = String.raw`
$ErrorActionPreference = 'Stop'
Register-CimIndicationEvent -ClassName Win32_DeviceChangeEvent -SourceIdentifier orbitusb | Out-Null
[Console]::Out.WriteLine('ready'); [Console]::Out.Flush()
while ($true) {
  $e = Wait-Event -SourceIdentifier orbitusb
  Remove-Event -EventIdentifier $e.EventIdentifier
  [Console]::Out.WriteLine('change'); [Console]::Out.Flush()
}`;

/**
 * Long-running performance counter loop: one compact JSON line per second with cumulative
 * network byte counters (in total and per adapter; up, non-loopback, non-tunnel adapters) and
 * physical disk activity, in total and per disk, from the formatted perf counters (the same
 * counters Task Manager reads).
 */
export const PERF_WATCH_SCRIPT = String.raw`
$ErrorActionPreference = 'SilentlyContinue'
$sw = [Diagnostics.Stopwatch]::new()
# Disk models by index, read once ("0 C:" -> "Samsung SSD 980").
$models = @{}
Get-CimInstance Win32_DiskDrive | ForEach-Object { $models[[string]$_.Index] = [string]$_.Model }
while ($true) {
  $sw.Restart()
  $rx = [int64]0; $tx = [int64]0
  $ads = @()
  foreach ($i in [System.Net.NetworkInformation.NetworkInterface]::GetAllNetworkInterfaces()) {
    if ($i.OperationalStatus -ne 'Up') { continue }
    $t = [string]$i.NetworkInterfaceType
    if ($t -eq 'Loopback' -or $t -eq 'Tunnel') { continue }
    $s = $i.GetIPStatistics(); $rx += $s.BytesReceived; $tx += $s.BytesSent
    $ads += [ordered]@{ id = [string]$i.Id; n = [string]$i.Name; d = [string]$i.Description; k = $t; sp = [int64]$i.Speed; rx = [int64]$s.BytesReceived; tx = [int64]$s.BytesSent }
  }
  $o = [ordered]@{ rx = $rx; tx = $tx; idle = $null; dr = $null; dw = $null; disks = @(); ads = $ads }
  foreach ($d in @(Get-CimInstance Win32_PerfFormattedData_PerfDisk_PhysicalDisk)) {
    if ($d.Name -eq '_Total') { $o.idle = [double]$d.PercentIdleTime; $o.dr = [double]$d.DiskReadBytesPersec; $o.dw = [double]$d.DiskWriteBytesPersec; continue }
    $idx = ([string]$d.Name).Split(' ')[0]
    $o.disks += [ordered]@{ n = [string]$d.Name; m = $models[$idx]; idle = [double]$d.PercentIdleTime; dr = [double]$d.DiskReadBytesPersec; dw = [double]$d.DiskWriteBytesPersec }
  }
  [Console]::Out.WriteLine(($o | ConvertTo-Json -Compress -Depth 4)); [Console]::Out.Flush()
  $left = 1000 - $sw.ElapsedMilliseconds
  if ($left -gt 50) { Start-Sleep -Milliseconds $left }
}`;


/**
 * Long-running foreground-app watcher for Screen time: every 5 s, the process that owns the
 * foreground window (UWP apps are resolved through UI Automation). Only the process name, path
 * and file description are printed: never window titles or any content.
 */
export const FOREGROUND_WATCH_SCRIPT = String.raw`
$ErrorActionPreference = 'SilentlyContinue'
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding $false
Add-Type -AssemblyName UIAutomationClient
Add-Type -TypeDefinition @'
using System; using System.Runtime.InteropServices;
public static class OrbitFg {
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
}
'@
$cache = @{}
while ($true) {
  $o = $null
  $h = [OrbitFg]::GetForegroundWindow()
  if ($h -ne [IntPtr]::Zero) {
    $fp = [uint32]0; [void][OrbitFg]::GetWindowThreadProcessId($h, [ref]$fp)
    $pr = Get-Process -Id $fp
    if ($pr -and $pr.ProcessName -eq 'ApplicationFrameHost') {
      try { $fp = [uint32][System.Windows.Automation.AutomationElement]::FocusedElement.Current.ProcessId; $pr = Get-Process -Id $fp } catch { }
    }
    if ($pr -and $fp -gt 4) {
      $c = $cache[[int]$fp]
      if (-not $c -or $c.n -ne $pr.ProcessName) { $c = @{ n = $pr.ProcessName; x = $pr.Path; d = $pr.Description }; $cache[[int]$fp] = $c }
      $o = @{ pid = [int]$fp; n = $c.n; x = $c.x; d = $c.d }
    }
  }
  if ($cache.Count -gt 500) { $cache.Clear() }
  if ($o) { [Console]::Out.WriteLine(($o | ConvertTo-Json -Compress)) } else { [Console]::Out.WriteLine('{}') }
  [Console]::Out.Flush()
  Start-Sleep -Seconds 5
}`;

/** One-off Windows Update search for driver updates (about a minute; never installs anything). */
export const DRIVER_UPDATE_SEARCH_SCRIPT = String.raw`
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding $false
$s = New-Object -ComObject Microsoft.Update.Session
$s.ClientApplicationID = 'ORBIT'
$r = $s.CreateUpdateSearcher().Search("IsInstalled=0 and Type='Driver'")
$out = @(foreach ($u in $r.Updates) {
  [pscustomobject]@{ id=[string]$u.Identity.UpdateID; title=[string]$u.Title; cls=[string]$u.DriverClass;
    date= if ($u.DriverVerDate) { ([datetime]$u.DriverVerDate).ToString('yyyy-MM-dd') } else { $null };
    model=[string]$u.DriverModel; mfr=[string]$u.DriverManufacturer; provider=[string]$u.DriverProvider; hwid=[string]$u.DriverHardwareID;
    size=[int64]$u.MaxDownloadSize; reboot=[int]$u.InstallationBehavior.RebootBehavior; desc=[string]$u.Description; optional=[bool]($u.BrowseOnly) } })
[Console]::Out.WriteLine((ConvertTo-Json -InputObject $out -Depth 3 -Compress))`;

/**
 * Elevated installer for one driver update, chosen by its Windows Update id (a GUID validated in
 * TypeScript before it replaces the placeholder; checked again here). Exit 0 = installed, 3010 = restart needed.
 */
export const DRIVER_UPDATE_INSTALL_SCRIPT = String.raw`
$ErrorActionPreference = 'Stop'
$id = '__ORBIT_UPDATE_ID__'
if ($id -notmatch '^[0-9a-fA-F-]{36}$') { exit 87 }
$s = New-Object -ComObject Microsoft.Update.Session
$s.ClientApplicationID = 'ORBIT'
$r = $s.CreateUpdateSearcher().Search("UpdateID='" + $id + "'")
if ($r.Updates.Count -lt 1) { exit 2 }
$c = New-Object -ComObject Microsoft.Update.UpdateColl
$u = $r.Updates.Item(0); if (-not $u.EulaAccepted) { $u.AcceptEula() }
[void]$c.Add($u)
$d = $s.CreateUpdateDownloader(); $d.Updates = $c; $dr = $d.Download()
if ($dr.ResultCode -ne 2) { exit 20 + $dr.ResultCode }
$i = $s.CreateUpdateInstaller(); $i.Updates = $c; $ir = $i.Install()
if ($ir.ResultCode -ne 2 -and $ir.ResultCode -ne 3) { exit 30 + $ir.ResultCode }
if ($ir.RebootRequired) { exit 3010 }
exit 0`;
