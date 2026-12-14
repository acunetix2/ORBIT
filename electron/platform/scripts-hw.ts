// Hardware, peripheral, power and account scripts (same contract as SCRIPTS: fixed text, `$p` data only).

export const HW_SCRIPTS = {
  specs: String.raw`param($p)
$c = Get-CimInstance Win32_Processor | Select-Object -First 1
$cs = Get-CimInstance Win32_ComputerSystem
$os = Get-CimInstance Win32_OperatingSystem
$bios = Get-CimInstance Win32_BIOS
$bb = Get-CimInstance Win32_BaseBoard
$cv = Get-ItemProperty 'HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion' -ErrorAction SilentlyContinue
$vram = @{}
Get-ChildItem 'HKLM:\SYSTEM\CurrentControlSet\Control\Class\{4d36e968-e325-11ce-bfc1-08002be10318}' -ErrorAction SilentlyContinue | ForEach-Object {
  $k = Get-ItemProperty $_.PSPath -ErrorAction SilentlyContinue
  if ($k -and $k.DriverDesc -and $k.'HardwareInformation.qwMemorySize') { $vram[[string]$k.DriverDesc] = [int64]$k.'HardwareInformation.qwMemorySize' }
}
$gpus = @(Get-CimInstance Win32_VideoController | ForEach-Object {
  $v = $vram[[string]$_.Name]; if (-not $v -and $_.AdapterRAM) { $v = [int64][uint32]$_.AdapterRAM }
  [pscustomobject]@{ name=[string]$_.Name; vendor=[string]$_.AdapterCompatibility; vram=$v; driver=[string]$_.DriverVersion;
    driverDate= if ($_.DriverDate) { $_.DriverDate.ToString('yyyy-MM-dd') } else { $null }; proc=[string]$_.VideoProcessor;
    w=[int]$_.CurrentHorizontalResolution; h=[int]$_.CurrentVerticalResolution; hz=[int]$_.CurrentRefreshRate; status=[string]$_.Status } })
$mem = @(Get-CimInstance Win32_PhysicalMemory | ForEach-Object {
  [pscustomobject]@{ slot=[string]$_.DeviceLocator; bank=[string]$_.BankLabel; size=[int64]$_.Capacity; speed=[int]$_.Speed; configured=[int]$_.ConfiguredClockSpeed;
    mfr=([string]$_.Manufacturer).Trim(); part=([string]$_.PartNumber).Trim(); type=[int]$_.SMBIOSMemoryType; form=[int]$_.FormFactor } })
$arr = Get-CimInstance Win32_PhysicalMemoryArray | Where-Object { $_.Use -eq 3 } | Select-Object -First 1
$pd = @(Get-PhysicalDisk -ErrorAction SilentlyContinue | ForEach-Object {
  [pscustomobject]@{ name=[string]$_.FriendlyName; media=[string]$_.MediaType; bus=[string]$_.BusType; size=[int64]$_.Size; health=[string]$_.HealthStatus; fw=[string]$_.FirmwareVersion; num=[int]$_.DeviceId } })
$vol = @(Get-Volume -ErrorAction SilentlyContinue | Where-Object { $_.DriveLetter } | ForEach-Object {
  [pscustomobject]@{ letter=[string]$_.DriveLetter; label=[string]$_.FileSystemLabel; fs=[string]$_.FileSystem; size=[int64]$_.Size; free=[int64]$_.SizeRemaining; type=[string]$_.DriveType } })
$nics = @(Get-NetAdapter -Physical -ErrorAction SilentlyContinue | ForEach-Object {
  [pscustomobject]@{ name=[string]$_.Name; desc=[string]$_.InterfaceDescription; mac=[string]$_.MacAddress; speed=[string]$_.LinkSpeed; status=[string]$_.Status; media=[string]$_.PhysicalMediaType } })
$mons = @(Get-CimInstance -Namespace root/wmi -ClassName WmiMonitorID -ErrorAction SilentlyContinue | ForEach-Object {
  $dec = { param($a) if ($a) { -join ($a | Where-Object { $_ } | ForEach-Object { [char]$_ }) } else { '' } }
  [pscustomobject]@{ id=[string]$_.InstanceName; name=(& $dec $_.UserFriendlyName); mfr=(& $dec $_.ManufacturerName); year=[int]$_.YearOfManufacture } })
$sizes = @{}; Get-CimInstance -Namespace root/wmi -ClassName WmiMonitorBasicDisplayParams -ErrorAction SilentlyContinue | ForEach-Object { $sizes[[string]$_.InstanceName] = @([int]$_.MaxHorizontalImageSize, [int]$_.MaxVerticalImageSize) }
foreach ($m in $mons) { $s = $sizes[$m.id]; if ($s) { $m | Add-Member cm $s } }
$bat = Get-CimInstance -Namespace root/wmi -ClassName BatteryStaticData -ErrorAction SilentlyContinue | Select-Object -First 1
$batFull = Get-CimInstance -Namespace root/wmi -ClassName BatteryFullChargedCapacity -ErrorAction SilentlyContinue | Select-Object -First 1
[pscustomobject]@{
  cpu=[pscustomobject]@{ name=([string]$c.Name).Trim(); mfr=[string]$c.Manufacturer; cores=[int]$c.NumberOfCores; threads=[int]$c.NumberOfLogicalProcessors;
    maxMhz=[int]$c.MaxClockSpeed; curMhz=[int]$c.CurrentClockSpeed; l2=[int]$c.L2CacheSize; l3=[int]$c.L3CacheSize; socket=[string]$c.SocketDesignation;
    arch=[int]$c.Architecture; virt= if ($c.VirtualizationFirmwareEnabled -eq $null) { $null } else { [bool]$c.VirtualizationFirmwareEnabled }; family=[string]$c.Caption }
  system=[pscustomobject]@{ mfr=[string]$cs.Manufacturer; model=[string]$cs.Model; family=[string]$cs.SystemFamily; sku=[string]$cs.SystemSKUNumber; name=[string]$cs.Name;
    type=[int]$cs.PCSystemType; hypervisor=[bool]$cs.HypervisorPresent; ram=[int64]$cs.TotalPhysicalMemory }
  board=[pscustomobject]@{ mfr=[string]$bb.Manufacturer; product=[string]$bb.Product }
  bios=[pscustomobject]@{ vendor=[string]$bios.Manufacturer; version=[string]$bios.SMBIOSBIOSVersion; date= if ($bios.ReleaseDate) { $bios.ReleaseDate.ToString('yyyy-MM-dd') } else { $null } }
  os=[pscustomobject]@{ caption=[string]$os.Caption; version=[string]$os.Version; build=[string]$os.BuildNumber; ubr=[int]$cv.UBR; display=[string]$cv.DisplayVersion; arch=[string]$os.OSArchitecture;
    installed= if ($os.InstallDate) { $os.InstallDate.ToUniversalTime().ToString('o') } else { $null }; boot= if ($os.LastBootUpTime) { $os.LastBootUpTime.ToUniversalTime().ToString('o') } else { $null } }
  gpus=$gpus; memory=$mem; slots= if ($arr) { [int]$arr.MemoryDevices } else { $null }; maxRam= if ($arr) { [int64]$arr.MaxCapacityEx * 1024 } else { $null }
  disks=$pd; volumes=$vol; nics=$nics; monitors=$mons
  battery= if ($bat) { [pscustomobject]@{ design=[int]$bat.DesignedCapacity; full= if ($batFull) { [int]$batFull.FullChargedCapacity } else { $null }; name=[string]$bat.DeviceName; mfr=[string]$bat.ManufactureName; chem=[int]$bat.Chemistry } } else { $null }
}`,

  peripherals: String.raw`param($p)
$keep = 'Keyboard','Mouse','Monitor','AudioEndpoint','Camera','Image','Printer','Bluetooth','HIDClass','DiskDrive','Biometric','SmartCardReader','MEDIA'
$drv = @{}
foreach ($d in (Get-CimInstance Win32_PnPSignedDriver -Property DeviceID,DriverVersion,DriverProviderName,DriverDate)) { $drv[[string]$d.DeviceID] = $d }
$rows = foreach ($e in (Get-CimInstance Win32_PnPEntity)) {
  if (-not $e.Present -or -not ($keep -contains $e.PNPClass)) { continue }
  $id = [string]$e.PNPDeviceID; $d = $drv[$id]
  [pscustomobject]@{ cls=[string]$e.PNPClass; name=[string]$e.Name; id=$id; status=[string]$e.Status; mfr=[string]$e.Manufacturer; err=[int]$e.ConfigManagerErrorCode;
    dv= if ($d) { [string]$d.DriverVersion } else { $null }; dp= if ($d) { [string]$d.DriverProviderName } else { $null };
    dd= if ($d -and $d.DriverDate) { $d.DriverDate.ToString('yyyy-MM-dd') } else { $null }; conn=$null }
}
foreach ($r in $rows) {
  if ($r.id -match '^(BTHENUM|BTHLE)\\DEV_') {
    $c = Get-PnpDeviceProperty -InstanceId $r.id -KeyName '{83DA6326-97A6-4088-9453-A1923F573B29} 15' -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($c -and $c.Data -ne $null) { $r.conn = [bool]$c.Data }
  }
}
$printers = foreach ($pr in (Get-CimInstance Win32_Printer -ErrorAction SilentlyContinue)) {
  [pscustomobject]@{ cls='PrinterQueue'; name=[string]$pr.Name; id='PRINTER\' + [string]$pr.Name; status= if ($pr.WorkOffline) { 'Offline' } else { 'OK' }; mfr=[string]$pr.DriverName; err=0;
    dv=$null; dp=[string]$pr.PortName; dd=$null; conn= if ($pr.Network) { $true } else { $null }; def=[bool]$pr.Default }
}
@($rows) + @($printers)`,

  power_status: String.raw`param($p)
if (-not ('OrbitPw' -as [type])) { Add-Type -TypeDefinition @'
using System; using System.Runtime.InteropServices;
public static class OrbitPw {
  [StructLayout(LayoutKind.Sequential)] public struct SPS { public byte AC; public byte Flag; public byte Pct; public byte Saver; public int Life; public int Full; }
  [DllImport("kernel32.dll")] public static extern bool GetSystemPowerStatus(out SPS s);
  [DllImport("powrprof.dll")] public static extern uint PowerGetEffectiveOverlayScheme(out Guid g);
  [DllImport("powrprof.dll")] public static extern uint PowerSetActiveOverlayScheme(Guid g);
}
'@ }
$g = [Guid]::Empty; $rc = [OrbitPw]::PowerGetEffectiveOverlayScheme([ref]$g)
$s = New-Object OrbitPw+SPS; [void][OrbitPw]::GetSystemPowerStatus([ref]$s)
$b = Get-CimInstance -Namespace root/wmi -ClassName WmiMonitorBrightness -ErrorAction SilentlyContinue | Select-Object -First 1
[pscustomobject]@{ overlay= if ($rc -eq 0) { $g.ToString() } else { $null }; ac=[int]$s.AC; saver=[int]$s.Saver; brightness= if ($b) { [int]$b.CurrentBrightness } else { $null } }`,

  power_set_mode: String.raw`param($p)
if (-not ('OrbitPw' -as [type])) { Add-Type -TypeDefinition @'
using System; using System.Runtime.InteropServices;
public static class OrbitPw {
  [StructLayout(LayoutKind.Sequential)] public struct SPS { public byte AC; public byte Flag; public byte Pct; public byte Saver; public int Life; public int Full; }
  [DllImport("kernel32.dll")] public static extern bool GetSystemPowerStatus(out SPS s);
  [DllImport("powrprof.dll")] public static extern uint PowerGetEffectiveOverlayScheme(out Guid g);
  [DllImport("powrprof.dll")] public static extern uint PowerSetActiveOverlayScheme(Guid g);
}
'@ }
$rc = [OrbitPw]::PowerSetActiveOverlayScheme([Guid]::Parse([string]$p.guid))
if ($rc -ne 0) { throw ('Windows refused the power mode change (error ' + $rc + ')') }
$true`,

  brightness_set: String.raw`param($p)
$m = Get-CimInstance -Namespace root/wmi -ClassName WmiMonitorBrightnessMethods | Select-Object -First 1
if (-not $m) { throw 'This display does not support brightness control from Windows (not supported)' }
[void](Invoke-CimMethod -InputObject $m -MethodName WmiSetBrightness -Arguments @{ Timeout = [uint32]1; Brightness = [byte]$p.level })
$true`,

  user_profile: String.raw`param($p)
$id = [Security.Principal.WindowsIdentity]::GetCurrent()
$admin = [bool]($id.Groups | Where-Object { $_.Value -eq 'S-1-5-32-544' })
$lu = $null; try { $lu = Get-LocalUser -SID $id.User -ErrorAction Stop } catch { }
$pic = $null
try { $k = Get-ItemProperty ('HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\AccountPicture\Users\' + $id.User.Value) -ErrorAction Stop; $pic = [string]$k.Image192 } catch { }
[pscustomobject]@{ user=[string]$env:USERNAME; domain=[string]$env:USERDOMAIN; full= if ($lu) { [string]$lu.FullName } else { $null };
  source= if ($lu) { [string]$lu.PrincipalSource } else { 'Domain' }; admin=$admin; pic=$pic;
  lastLogon= if ($lu -and $lu.LastLogon) { $lu.LastLogon.ToUniversalTime().ToString('o') } else { $null } }`,
  thermal: String.raw`param($p)
$z = @(Get-CimInstance Win32_PerfFormattedData_Counters_ThermalZoneInformation -ErrorAction SilentlyContinue | ForEach-Object {
  [pscustomobject]@{ name=[string]$_.Name; dk=[int]$_.HighPrecisionTemperature; k=[int]$_.Temperature; passive=[int]$_.PercentPassiveLimit; throttle=[int]$_.ThrottleReasons } })
$c = Get-CimInstance Win32_PerfFormattedData_Counters_ProcessorInformation -Filter "Name='_Total'" -ErrorAction SilentlyContinue | Select-Object -First 1
$f = @(Get-CimInstance Win32_Fan -ErrorAction SilentlyContinue | ForEach-Object { [pscustomobject]@{ name=[string]$_.Name; rpm=$_.DesiredSpeed; status=[string]$_.Status } })
[pscustomobject]@{ zones=$z; perf= if ($c) { [double]$c.PercentProcessorPerformance } else { $null }; mhz= if ($c) { [int]$c.ProcessorFrequency } else { $null };
  util= if ($c) { [double]$c.PercentProcessorUtility } else { $null }; fans=$f }`,

  // $p.paths: absolute executable paths (validated in Node). Who signed each one, per Windows.
  signatures: String.raw`param($p)
foreach ($f in @($p.paths)) {
  try {
    $s = Get-AuthenticodeSignature -LiteralPath ([string]$f) -ErrorAction Stop
    $n = $null; if ($s.SignerCertificate) { $n = $s.SignerCertificate.GetNameInfo([System.Security.Cryptography.X509Certificates.X509NameType]::SimpleName, $false) }
    [pscustomobject]@{ path=[string]$f; status=[string]$s.Status; signer=$n; catalog=($s.SignatureType -eq 'Catalog') }
  } catch { [pscustomobject]@{ path=[string]$f; status='Error'; signer=$null; catalog=$false } }
}`,
  // Which apps used the camera, microphone or location, from Windows' own privacy records
  // (Settings > Privacy & security). Times are FILETIMEs; Stop = 0 means in use right now.
  privacy_access: String.raw`
$base = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\CapabilityAccessManager\ConsentStore'
foreach ($cap in 'webcam','microphone','location') {
  $root = Join-Path $base $cap
  if (-not (Test-Path -LiteralPath $root)) { continue }
  $global = [string](Get-ItemProperty -LiteralPath $root -ErrorAction SilentlyContinue).Value
  $keys = @(Get-ChildItem -LiteralPath $root -ErrorAction SilentlyContinue | Where-Object { $_.PSChildName -ne 'NonPackaged' })
  $np = Join-Path $root 'NonPackaged'
  if (Test-Path -LiteralPath $np) { $keys += @(Get-ChildItem -LiteralPath $np -ErrorAction SilentlyContinue) }
  foreach ($k in $keys) {
    $p = Get-ItemProperty -LiteralPath $k.PSPath -ErrorAction SilentlyContinue
    if (-not $p) { continue }
    $s = 0; $e = 0
    if ($p.LastUsedTimeStart) { $s = [int64]$p.LastUsedTimeStart }
    if ($p.LastUsedTimeStop) { $e = [int64]$p.LastUsedTimeStop }
    [pscustomobject]@{ cap=$cap; key=[string]$k.PSChildName; packaged=($k.PSParentPath -notlike '*NonPackaged'); value=[string]$p.Value; start=[string]$s; stop=[string]$e; global=$global }
  }
}`,
  // Ask Windows to scan for nearby Wi-Fi now (wlanapi WlanScan). Results land in Windows' list a few seconds later.
  wifi_scan: String.raw`
if (-not ('OrbitWlan' -as [type])) {
Add-Type -TypeDefinition @'
using System; using System.Runtime.InteropServices;
public static class OrbitWlan {
  [DllImport("wlanapi.dll")] static extern int WlanOpenHandle(uint v, IntPtr r, out uint neg, out IntPtr h);
  [DllImport("wlanapi.dll")] static extern int WlanCloseHandle(IntPtr h, IntPtr r);
  [DllImport("wlanapi.dll")] static extern int WlanEnumInterfaces(IntPtr h, IntPtr r, out IntPtr list);
  [DllImport("wlanapi.dll")] static extern int WlanScan(IntPtr h, ref Guid g, IntPtr ssid, IntPtr ie, IntPtr r);
  [DllImport("wlanapi.dll")] static extern void WlanFreeMemory(IntPtr p);
  public static int Scan() {
    uint neg; IntPtr h;
    if (WlanOpenHandle(2, IntPtr.Zero, out neg, out h) != 0) return -1;
    try {
      IntPtr list;
      if (WlanEnumInterfaces(h, IntPtr.Zero, out list) != 0) return -2;
      int n = Marshal.ReadInt32(list), ok = 0;
      for (int i = 0; i < n; i++) {
        // WLAN_INTERFACE_INFO_LIST: two DWORDs, then entries of GUID + WCHAR[256] + state (532 bytes).
        IntPtr p = new IntPtr(list.ToInt64() + 8 + i * 532);
        Guid g = (Guid)Marshal.PtrToStructure(p, typeof(Guid));
        if (WlanScan(h, ref g, IntPtr.Zero, IntPtr.Zero, IntPtr.Zero) == 0) ok++;
      }
      WlanFreeMemory(list);
      return ok;
    } finally { WlanCloseHandle(h, IntPtr.Zero); }
  }
}
'@
}
[pscustomobject]@{ scanned = [OrbitWlan]::Scan() }`,
} as const;
