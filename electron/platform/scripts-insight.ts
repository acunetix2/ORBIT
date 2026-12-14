// Boot, startup, change-timeline and forecasting scripts (same contract as SCRIPTS: fixed text, `$p` data only).

export const INSIGHT_SCRIPTS = {
  // Windows starts: Kernel-General 12 (OS started) and 7001 (user signed in) from the System log,
  // which any user can read; plus the exact boot timings (event 100) and slow-start reports
  // (101-110) from Diagnostics-Performance, which Windows only shows to administrators.
  boot_times: String.raw`param($p)
$max = [int]$p.max
$iso = { param($d) $d.ToUniversalTime().ToString('o') }
@(Get-WinEvent -FilterHashtable @{ LogName='System'; ProviderName='Microsoft-Windows-Kernel-General'; Id=12 } -MaxEvents $max -ErrorAction SilentlyContinue | ForEach-Object {
  [pscustomobject]@{ t='start'; at=(& $iso $_.TimeCreated) } })
@(Get-WinEvent -FilterHashtable @{ LogName='System'; Id=7001 } -MaxEvents ($max * 3) -ErrorAction SilentlyContinue | ForEach-Object {
  [pscustomobject]@{ t='logon'; at=(& $iso $_.TimeCreated) } })
try {
  Get-WinEvent -LogName 'Microsoft-Windows-Diagnostics-Performance/Operational' -FilterXPath '*[System[(EventID>=100 and EventID<=110)]]' -MaxEvents ($max * 4) -ErrorAction Stop | ForEach-Object {
    $x = [xml]$_.ToXml(); $h = @{}
    foreach ($n in $x.Event.EventData.Data) { $h[[string]$n.Name] = [string]$n.'#text' }
    if ($_.Id -eq 100) {
      $bs = $null; try { $bs = & $iso ([datetime]$h.BootStartTime) } catch {}
      [pscustomobject]@{ t='diag'; at=(& $iso $_.TimeCreated); start=$bs; boot=[int64]$h.BootTime; main=[int64]$h.MainPathBootTime; post=[int64]$h.BootPostBootTime }
    } else {
      [pscustomobject]@{ t='slow'; at=(& $iso $_.TimeCreated); id=[int]$_.Id; name=[string]$h.FriendlyName; file=[string]$h.Name; total=[int64]$h.TotalTime; degr=[int64]$h.DegradationTime }
    }
  }
} catch {}`,

  // Startup apps from the Run keys and Startup folders, with the on/off state Task Manager keeps
  // under Explorer\StartupApproved (first byte even = on, odd = off, missing = on).
  startup_items: String.raw`param($p)
function Get-Approved($hive, $sub, $name) {
  try {
    $v = (Get-ItemProperty -LiteralPath "$hive\Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\$sub" -Name $name -ErrorAction Stop).$name
    if ($v -is [byte[]] -and $v.Length -gt 0) { return [int]$v[0] }
  } catch {}
  return -1
}
$runs = @(
  @{ h='HKCU:'; k='Software\Microsoft\Windows\CurrentVersion\Run'; s='Run'; scope='user' },
  @{ h='HKLM:'; k='SOFTWARE\Microsoft\Windows\CurrentVersion\Run'; s='Run'; scope='machine' },
  @{ h='HKLM:'; k='SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Run'; s='Run32'; scope='machine' })
foreach ($r in $runs) {
  $key = Get-Item -LiteralPath "$($r.h)\$($r.k)" -ErrorAction SilentlyContinue
  if (-not $key) { continue }
  foreach ($n in $key.GetValueNames()) {
    if (-not $n) { continue }
    [pscustomobject]@{ name=[string]$n; cmd=[string]$key.GetValue($n); loc=$r.s; scope=$r.scope; state=(Get-Approved $r.h $r.s $n) }
  }
}
$shell = $null
foreach ($f in @(@{ d=[Environment]::GetFolderPath('Startup'); scope='user'; h='HKCU:' }, @{ d=[Environment]::GetFolderPath('CommonStartup'); scope='machine'; h='HKLM:' })) {
  if (-not $f.d -or -not (Test-Path -LiteralPath $f.d)) { continue }
  Get-ChildItem -LiteralPath $f.d -File -ErrorAction SilentlyContinue | Where-Object { $_.Name -ne 'desktop.ini' } | ForEach-Object {
    $t = $_.FullName
    if ($_.Extension -eq '.lnk') {
      try { if (-not $shell) { $shell = New-Object -ComObject WScript.Shell }; $t = $shell.CreateShortcut($_.FullName).TargetPath } catch {}
    }
    [pscustomobject]@{ name=[string]$_.Name; cmd=[string]$t; loc='StartupFolder'; scope=$f.scope; state=(Get-Approved $f.h 'StartupFolder' $_.Name) }
  }
}`,

  // Turn one startup entry on or off the way Task Manager does (StartupApproved). $p: scope, loc, name, enable.
  // The key is only created when missing (New-Item never runs on an existing key).
  startup_set: String.raw`param($p)
$h = if ($p.scope -eq 'machine') { 'HKLM:' } else { 'HKCU:' }
$path = "$h\Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\$([string]$p.loc)"
if (-not (Test-Path -LiteralPath $path)) { New-Item -Path $path | Out-Null }
$b = New-Object byte[] 12
if ($p.enable) { $b[0] = 2 } else {
  $b[0] = 3
  [Array]::Copy([BitConverter]::GetBytes([DateTime]::UtcNow.ToFileTimeUtc()), 0, $b, 4, 8)
}
Set-ItemProperty -LiteralPath $path -Name ([string]$p.name) -Value $b -Type Binary
[pscustomobject]@{ ok=$true }`,

  // Running processes with the given names (no .exe): CPU seconds, memory and start time.
  startup_load: String.raw`param($p)
$want = @{}; foreach ($x in @($p.names)) { $want[([string]$x).ToLowerInvariant()] = $true }
Get-Process -ErrorAction SilentlyContinue | Where-Object { $want.ContainsKey($_.Name.ToLowerInvariant()) } | ForEach-Object {
  $st = $null; try { $st = $_.StartTime.ToUniversalTime().ToString('o') } catch {}
  $cpu = 0; try { $cpu = [double]$_.TotalProcessorTime.TotalSeconds } catch {}
  [pscustomobject]@{ name=[string]$_.Name; cpu=$cpu; ws=[int64]$_.WorkingSet64; start=$st }
}`,

  // Drive wear (percent of rated life used) where the drive reports it; usually needs administrator rights.
  disk_wear: String.raw`param($p)
Get-PhysicalDisk -ErrorAction SilentlyContinue | ForEach-Object {
  $r = $null; try { $r = $_ | Get-StorageReliabilityCounter -ErrorAction Stop } catch {}
  [pscustomobject]@{ name=[string]$_.FriendlyName; media=[string]$_.MediaType;
    wear= if ($r -and $r.Wear -ne $null) { [int]$r.Wear } else { $null };
    hours= if ($r -and $r.PowerOnHours -ne $null) { [int64]$r.PowerOnHours } else { $null } }
}`,

  // Installed Windows updates (Get-HotFix) and the Windows build, for the change timeline.
  win_updates: String.raw`param($p)
$cv = Get-ItemProperty 'HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion' -ErrorAction SilentlyContinue
[pscustomobject]@{ id='__os'; desc=('{0} {1}.{2}' -f [string]$cv.DisplayVersion, [string]$cv.CurrentBuild, [string]$cv.UBR); on=$null }
Get-HotFix -ErrorAction SilentlyContinue | ForEach-Object {
  $on = $null; try { if ($_.InstalledOn) { $on = ([datetime]$_.InstalledOn).ToString('yyyy-MM-dd') } } catch {}
  [pscustomobject]@{ id=[string]$_.HotFixID; desc=[string]$_.Description; on=$on }
}`,

  // Services that start automatically, for the change timeline (new ones are worth knowing about).
  auto_services: String.raw`param($p)
Get-CimInstance Win32_Service -Filter "StartMode='Auto'" -ErrorAction SilentlyContinue | ForEach-Object {
  [pscustomobject]@{ name=[string]$_.Name; display=[string]$_.DisplayName; path=[string]$_.PathName }
}`,
} as const;
