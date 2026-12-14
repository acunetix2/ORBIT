// Protection, scheduled-task and Wi-Fi (native API) scripts. Same contract as SCRIPTS: fixed text,
// request data only through `$p`, never interpolated.

export const PROTECT_SCRIPTS = {
  // Security status, all readable with standard user rights: Microsoft Defender, other antivirus
  // registered with Security Center, firewall profiles, BitLocker per fixed drive (the same
  // property Explorer shows), Secure Boot, UAC, memory integrity and Smart App Control.
  protection_status: String.raw`param($p)
function RegVal($path, $name) { try { (Get-ItemProperty -Path $path -Name $name -ErrorAction Stop).$name } catch { $null } }
function Iso($d) { if ($d -and ([datetime]$d).Year -gt 2000) { ([datetime]$d).ToUniversalTime().ToString('o') } else { $null } }
$mp = $null
try {
  $m = Get-MpComputerStatus -ErrorAction Stop
  $mp = [pscustomobject]@{
    service=[bool]$m.AMServiceEnabled; av=[bool]$m.AntivirusEnabled; rt=[bool]$m.RealTimeProtectionEnabled
    behavior=[bool]$m.BehaviorMonitorEnabled; tamper=[bool]$m.IsTamperProtected; mode=[string]$m.AMRunningMode
    sig=(Iso $m.AntivirusSignatureLastUpdated); quick=(Iso $m.QuickScanEndTime); full=(Iso $m.FullScanEndTime)
  }
} catch { }
$avs = @(Get-CimInstance -Namespace root/SecurityCenter2 -ClassName AntiVirusProduct -ErrorAction SilentlyContinue | ForEach-Object {
  [pscustomobject]@{ n=[string]$_.displayName; s=[int]$_.productState } })
# Firewall from the registry (Get-NetFirewallProfile takes seconds): Group Policy wins over the local setting.
$fw = @(foreach ($k in @(@('Domain','DomainProfile'), @('Private','StandardProfile'), @('Public','PublicProfile'))) {
  $v = RegVal ('HKLM:\SOFTWARE\Policies\Microsoft\WindowsFirewall\' + $k[1]) 'EnableFirewall'
  if ($v -eq $null) { $v = RegVal ('HKLM:\SYSTEM\CurrentControlSet\Services\SharedAccess\Parameters\FirewallPolicy\' + $k[1]) 'EnableFirewall' }
  if ($v -ne $null) { [pscustomobject]@{ n=$k[0]; on=([int]$v -eq 1) } } })
$bl = @()
try {
  $sh = New-Object -ComObject Shell.Application
  $bl = @(Get-CimInstance Win32_LogicalDisk -Filter 'DriveType=3' -ErrorAction SilentlyContinue | ForEach-Object {
    $v = $null
    try { $v = $sh.NameSpace(17).ParseName($_.DeviceID).ExtendedProperty('System.Volume.BitLockerProtection') } catch { }
    [pscustomobject]@{ d=[string]$_.DeviceID; s= if ($v -ne $null) { [int]$v } else { $null } } })
} catch { }
[pscustomobject]@{
  defender=$mp; av=$avs; firewall=$fw; bitlocker=$bl
  secureBoot=(RegVal 'HKLM:\SYSTEM\CurrentControlSet\Control\SecureBoot\State' 'UEFISecureBootEnabled')
  uac=(RegVal 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Policies\System' 'EnableLUA')
  hvci=(RegVal 'HKLM:\SYSTEM\CurrentControlSet\Control\DeviceGuard\Scenarios\HypervisorEnforcedCodeIntegrity' 'Enabled')
  sac=(RegVal 'HKLM:\SYSTEM\CurrentControlSet\Control\CI\Policy' 'VerifiedAndReputablePolicyState')
}`,

  // Restore points. Windows only lists them to administrators; standard users get "access denied".
  restore_points: String.raw`param($p)
Get-ComputerRestorePoint -ErrorAction Stop | ForEach-Object {
  [pscustomobject]@{ n=[int]$_.SequenceNumber; d=[string]$_.Description; t=[int]$_.RestorePointType
    at=([Management.ManagementDateTimeConverter]::ToDateTime($_.CreationTime)).ToUniversalTime().ToString('o') } }`,

  // Scheduled tasks outside \Microsoft\ (where programs, and malware, set themselves to run).
  scheduled_tasks: String.raw`param($p)
Get-ScheduledTask -ErrorAction SilentlyContinue | Where-Object { $_.TaskPath -notlike '\Microsoft\*' } | ForEach-Object {
  $t = $_
  $info = $null; try { $info = $t | Get-ScheduledTaskInfo -ErrorAction Stop } catch { }
  $acts = @($t.Actions | Where-Object { $_.Execute } | ForEach-Object { [pscustomobject]@{ x=[string]$_.Execute; a=[string]$_.Arguments } })
  $trig = @($t.Triggers | ForEach-Object { ([string]$_.CimClass.CimClassName) -replace '^MSFT_Task', '' -replace 'Trigger$', '' })
  [pscustomobject]@{
    path=[string]$t.TaskPath; name=[string]$t.TaskName; state=[string]$t.State; author=[string]$t.Author
    user=[string]$t.Principal.UserId; level=[string]$t.Principal.RunLevel; hidden=[bool]$t.Settings.Hidden
    acts=$acts; trig=$trig
    last= if ($info -and $info.LastRunTime -and $info.LastRunTime.Year -gt 2000) { $info.LastRunTime.ToUniversalTime().ToString('o') } else { $null }
    result= if ($info) { [int64]$info.LastTaskResult } else { $null }
    next= if ($info -and $info.NextRunTime -and $info.NextRunTime.Year -gt 2000) { $info.NextRunTime.ToUniversalTime().ToString('o') } else { $null }
  } }`,

  // Turn one scheduled task on or off. $p: path, name, enable. Throws "access denied" when the
  // task belongs to another account, so the caller can ask for administrator approval instead.
  scheduled_task_set: String.raw`param($p)
if ($p.enable) { Enable-ScheduledTask -TaskPath $p.path -TaskName $p.name -ErrorAction Stop | Out-Null }
else { Disable-ScheduledTask -TaskPath $p.path -TaskName $p.name -ErrorAction Stop | Out-Null }
[pscustomobject]@{ ok=$true }`,

  // Wi-Fi through the Native Wifi API (wlanapi.dll) instead of netsh text, so values don't depend
  // on the Windows display language. $p.scan adds the BSS list and visible networks; $p.profiles
  // adds saved profile names. Returns raw enums; electron/services/wlan.ts turns them into labels.
  wifi_read: String.raw`param($p)
if (-not ('OrbitWlanRead' -as [type])) {
Add-Type -TypeDefinition @'
using System; using System.Collections.Generic; using System.Runtime.InteropServices; using System.Text;
public static class OrbitWlanRead {
  [DllImport("wlanapi.dll")] static extern int WlanOpenHandle(uint v, IntPtr r, out uint nv, out IntPtr h);
  [DllImport("wlanapi.dll")] static extern int WlanCloseHandle(IntPtr h, IntPtr r);
  [DllImport("wlanapi.dll")] static extern int WlanEnumInterfaces(IntPtr h, IntPtr r, out IntPtr list);
  [DllImport("wlanapi.dll")] static extern int WlanQueryInterface(IntPtr h, ref Guid g, int op, IntPtr r, out int size, out IntPtr data, IntPtr type);
  [DllImport("wlanapi.dll")] static extern int WlanGetNetworkBssList(IntPtr h, ref Guid g, IntPtr ssid, int bssType, bool sec, IntPtr r, out IntPtr list);
  [DllImport("wlanapi.dll")] static extern int WlanGetAvailableNetworkList(IntPtr h, ref Guid g, int flags, IntPtr r, out IntPtr list);
  [DllImport("wlanapi.dll")] static extern int WlanGetProfileList(IntPtr h, ref Guid g, IntPtr r, out IntPtr list);
  [DllImport("wlanapi.dll")] static extern void WlanFreeMemory(IntPtr p);

  public class Iface { public string Guid, Description, Ssid, Bssid, Profile; public int State, Phy, Quality, Auth, Cipher, Channel; public long RxKbps, TxKbps; public int? Rssi; }
  public class Bss { public string Ssid, Bssid; public int Phy, Quality, Rssi; public long FreqKhz; }
  public class Net { public string Ssid; public int Auth, Cipher, Quality; public bool Secured; }
  public class Result { public int Error, ScanError; public List<Iface> Interfaces = new List<Iface>(); public List<Bss> Bss = new List<Bss>(); public List<Net> Networks = new List<Net>(); public List<string> Profiles = new List<string>(); }

  static string Ssid(IntPtr p) { int len = Marshal.ReadInt32(p); if (len < 0 || len > 32) len = 0; byte[] b = new byte[len]; Marshal.Copy(p + 4, b, 0, len); return Encoding.UTF8.GetString(b); }
  static string Mac(IntPtr p) { var s = new StringBuilder(); for (int i = 0; i < 6; i++) { if (i > 0) s.Append(':'); s.Append(Marshal.ReadByte(p + i).ToString("x2")); } return s.ToString(); }

  public static Result Read(bool scan, bool profiles) {
    var r = new Result(); uint nv; IntPtr h;
    int e = WlanOpenHandle(2, IntPtr.Zero, out nv, out h); if (e != 0) { r.Error = e; return r; }
    try {
      IntPtr list; e = WlanEnumInterfaces(h, IntPtr.Zero, out list); if (e != 0) { r.Error = e; return r; }
      try {
        int n = Marshal.ReadInt32(list);
        for (int i = 0; i < n; i++) {
          // WLAN_INTERFACE_INFO: GUID (16), description WCHAR[256] (512), state (4)
          IntPtr it = list + 8 + i * 532;
          Guid g = (Guid)Marshal.PtrToStructure(it, typeof(Guid));
          var f = new Iface { Guid = g.ToString(), Description = Marshal.PtrToStringUni(it + 16), State = Marshal.ReadInt32(it + 528) };
          int size; IntPtr d;
          if (f.State == 1 && WlanQueryInterface(h, ref g, 7, IntPtr.Zero, out size, out d, IntPtr.Zero) == 0) {
            // WLAN_CONNECTION_ATTRIBUTES: state, mode, profile WCHAR[256]; association at 520
            // (SSID 36, BSS type 4, BSSID 6 + 2 padding, PHY type, PHY index, quality, rx kbps, tx kbps);
            // security at 588 (enabled, 802.1X, auth algorithm, cipher).
            f.Profile = Marshal.PtrToStringUni(d + 8);
            f.Ssid = Ssid(d + 520); f.Bssid = Mac(d + 560); f.Phy = Marshal.ReadInt32(d + 568);
            f.Quality = Marshal.ReadInt32(d + 576); f.RxKbps = (uint)Marshal.ReadInt32(d + 580); f.TxKbps = (uint)Marshal.ReadInt32(d + 584);
            f.Auth = Marshal.ReadInt32(d + 596); f.Cipher = Marshal.ReadInt32(d + 600);
            WlanFreeMemory(d);
            if (WlanQueryInterface(h, ref g, 8, IntPtr.Zero, out size, out d, IntPtr.Zero) == 0) { f.Channel = Marshal.ReadInt32(d); WlanFreeMemory(d); }
            if (WlanQueryInterface(h, ref g, 0x10000102, IntPtr.Zero, out size, out d, IntPtr.Zero) == 0) { f.Rssi = Marshal.ReadInt32(d); WlanFreeMemory(d); }
          }
          r.Interfaces.Add(f);
          if (profiles) {
            IntPtr pl; if (WlanGetProfileList(h, ref g, IntPtr.Zero, out pl) == 0) {
              // WLAN_PROFILE_INFO: name WCHAR[256] (512), flags (4)
              int pn = Marshal.ReadInt32(pl);
              for (int j = 0; j < pn; j++) { string nm = Marshal.PtrToStringUni(pl + 8 + j * 516); if (!r.Profiles.Contains(nm)) r.Profiles.Add(nm); }
              WlanFreeMemory(pl);
            }
          }
          if (!scan) continue;
          IntPtr bl; e = WlanGetNetworkBssList(h, ref g, IntPtr.Zero, 3, false, IntPtr.Zero, out bl);
          if (e != 0) { r.ScanError = e; }
          else {
            // WLAN_BSS_ENTRY (360 bytes): SSID 36, PHY id 4, BSSID 6 + 2, BSS type 4, PHY type 4,
            // RSSI 4, link quality 4, ... centre frequency (kHz) at 92.
            int bn = Marshal.ReadInt32(bl + 4);
            for (int j = 0; j < bn; j++) {
              IntPtr b = bl + 8 + j * 360;
              r.Bss.Add(new Bss { Ssid = Ssid(b), Bssid = Mac(b + 40), Phy = Marshal.ReadInt32(b + 52), Rssi = Marshal.ReadInt32(b + 56), Quality = Marshal.ReadInt32(b + 60), FreqKhz = (uint)Marshal.ReadInt32(b + 92) });
            }
            WlanFreeMemory(bl);
          }
          IntPtr nl; e = WlanGetAvailableNetworkList(h, ref g, 0, IntPtr.Zero, out nl);
          if (e != 0) { r.ScanError = e; }
          else {
            // WLAN_AVAILABLE_NETWORK (628 bytes): profile 512, SSID 36 at 512, ... quality at 604,
            // security enabled 608, default auth 612, default cipher 616.
            int nn = Marshal.ReadInt32(nl);
            for (int j = 0; j < nn; j++) {
              IntPtr a = nl + 8 + j * 628;
              r.Networks.Add(new Net { Ssid = Ssid(a + 512), Quality = Marshal.ReadInt32(a + 604), Secured = Marshal.ReadInt32(a + 608) != 0, Auth = Marshal.ReadInt32(a + 612), Cipher = Marshal.ReadInt32(a + 616) });
            }
            WlanFreeMemory(nl);
          }
        }
      } finally { WlanFreeMemory(list); }
    } finally { WlanCloseHandle(h, IntPtr.Zero); }
    return r;
  }
}
'@
}
$r = [OrbitWlanRead]::Read([bool]$p.scan, [bool]$p.profiles)
$names = @{}
Get-NetAdapter -ErrorAction SilentlyContinue | ForEach-Object { $names[([string]$_.InterfaceGuid).Trim('{}').ToLower()] = @{ n=[string]$_.Name; m=[string]$_.MacAddress } }
[pscustomobject]@{
  err=$r.Error; scanErr=$r.ScanError
  ifs=@($r.Interfaces | ForEach-Object { $a = $names[$_.Guid.ToLower()]
    [pscustomobject]@{ name= if ($a) { $a.n } else { $null }; mac= if ($a) { $a.m } else { $null }; desc=$_.Description; st=$_.State; ssid=$_.Ssid; bssid=$_.Bssid; prof=$_.Profile
      phy=$_.Phy; q=$_.Quality; rx=$_.RxKbps; tx=$_.TxKbps; auth=$_.Auth; ciph=$_.Cipher; ch=$_.Channel; rssi=$_.Rssi } })
  bss=@($r.Bss | ForEach-Object { [pscustomobject]@{ ssid=$_.Ssid; bssid=$_.Bssid; phy=$_.Phy; q=$_.Quality; rssi=$_.Rssi; f=$_.FreqKhz } })
  nets=@($r.Networks | ForEach-Object { [pscustomobject]@{ ssid=$_.Ssid; q=$_.Quality; sec=$_.Secured; auth=$_.Auth; ciph=$_.Cipher } })
  profiles=@($r.Profiles)
}`,
} as const;

/**
 * Elevated restore-point creation. The description is one of a few fixed strings chosen in
 * TypeScript (validated again here). Exit codes: 0 created, 4 Windows skipped it because one
 * was made in the last 24 hours, 5 System Protection is off for the system drive.
 */
export const RESTORE_POINT_SCRIPT = String.raw`
$ErrorActionPreference = 'Stop'
$desc = '__ORBIT_RP_DESC__'
if ($desc -notmatch '^ORBIT: [A-Za-z ]{3,60}$') { exit 87 }
$before = @(Get-ComputerRestorePoint -ErrorAction SilentlyContinue).Count
try { Checkpoint-Computer -Description $desc -RestorePointType MODIFY_SETTINGS -WarningAction SilentlyContinue }
catch { if ($_.Exception.Message -match 'disabled|turned off|0x80042306') { exit 5 } else { throw } }
$after = @(Get-ComputerRestorePoint -ErrorAction SilentlyContinue).Count
if ($after -le $before) { exit 4 }
exit 0`;
