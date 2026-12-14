// Media scripts: what Windows reports as playing (System Media Transport Controls, the same source as
// the volume flyout), play/pause/skip for that session, and which apps are making sound right now
// (Core Audio session meters). Read-only apart from the media keys the user clicks. Audio itself is
// never captured here.

const WINRT_AWAIT = String.raw`
Add-Type -AssemblyName System.Runtime.WindowsRuntime
if (-not $global:OrbitAsTask) {
  $global:OrbitAsTask = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation` + "`" + String.raw`1' })[0]
}
function Await-Op($op, [Type]$t) { $task = $global:OrbitAsTask.MakeGenericMethod($t).Invoke($null, @($op)); if (-not $task.Wait(5000)) { throw 'Windows did not answer in time' }; $task.Result }
$null = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager, Windows.Media.Control, ContentType = WindowsRuntime]
$mgr = Await-Op ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager]::RequestAsync()) ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager])
`;

const AUDIO_TYPES = String.raw`
if (-not ('OrbitAudio.Sessions' -as [type])) {
Add-Type -TypeDefinition @'
using System; using System.Runtime.InteropServices; using System.Collections.Generic;
namespace OrbitAudio {
  [ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")] class MMDeviceEnumerator {}
  [Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IMMDeviceEnumerator { int NotImpl1(); [PreserveSig] int GetDefaultAudioEndpoint(int dataFlow, int role, out IMMDevice ppDevice); }
  [Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IMMDevice { [PreserveSig] int Activate(ref Guid iid, int dwClsCtx, IntPtr pActivationParams, [MarshalAs(UnmanagedType.IUnknown)] out object ppInterface); }
  [Guid("77AA99A0-1BD6-484F-8BC7-2C654C9A9B6F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IAudioSessionManager2 { int NotImpl1(); int NotImpl2(); [PreserveSig] int GetSessionEnumerator(out IAudioSessionEnumerator e); }
  [Guid("E2F5BB11-0570-40CA-ACDD-3AA01277DEE8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IAudioSessionEnumerator { [PreserveSig] int GetCount(out int c); [PreserveSig] int GetSession(int i, out IAudioSessionControl2 s); }
  [Guid("bfb7ff88-7239-4fc9-8fa2-07c950be9c6d"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IAudioSessionControl2 {
    [PreserveSig] int GetState(out int state); [PreserveSig] int GetDisplayName([MarshalAs(UnmanagedType.LPWStr)] out string n);
    int NotImpl1(); int NotImpl2(); int NotImpl3(); int NotImpl4(); int NotImpl5(); int NotImpl6(); int NotImpl7();
    [PreserveSig] int GetSessionIdentifier([MarshalAs(UnmanagedType.LPWStr)] out string s);
    [PreserveSig] int GetSessionInstanceIdentifier([MarshalAs(UnmanagedType.LPWStr)] out string s);
    [PreserveSig] int GetProcessId(out uint pid); [PreserveSig] int IsSystemSoundsSession();
  }
  [Guid("C02216F6-8C67-4B5B-9D00-D008E73E0064"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IAudioMeterInformation { [PreserveSig] int GetPeakValue(out float p); }
  [Guid("87CE5498-68D6-44E5-9215-6DA47EF883D8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface ISimpleAudioVolume { int NotImpl1(); [PreserveSig] int GetMasterVolume(out float v); int NotImpl2(); [PreserveSig] int GetMute(out bool m); }
  [Guid("5CDF2C82-841E-4546-9722-0CF74078229A"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IAudioEndpointVolume { int NotImpl1(); int NotImpl2(); int NotImpl3(); int NotImpl4(); int NotImpl5(); int NotImpl6(); [PreserveSig] int GetMasterVolumeLevelScalar(out float v); int NotImpl7(); int NotImpl8(); int NotImpl9(); int NotImpl10(); int NotImpl11(); [PreserveSig] int GetMute(out bool m); }
  public class Row { public uint Pid; public int State; public float Peak; public float Volume; public bool Muted; public bool System; public string Name; }
  public class Result { public float MasterPeak; public float MasterVolume = -1; public bool MasterMuted; public List<Row> Sessions = new List<Row>(); }
  public static class Sessions {
    public static Result Read() {
      var res = new Result();
      var en = (IMMDeviceEnumerator)new MMDeviceEnumerator();
      IMMDevice dev; if (en.GetDefaultAudioEndpoint(0, 1, out dev) != 0 || dev == null) return res;
      object o;
      var miid = typeof(IAudioMeterInformation).GUID;
      if (dev.Activate(ref miid, 23, IntPtr.Zero, out o) == 0) ((IAudioMeterInformation)o).GetPeakValue(out res.MasterPeak);
      var viid = typeof(IAudioEndpointVolume).GUID;
      if (dev.Activate(ref viid, 23, IntPtr.Zero, out o) == 0) { var ev = (IAudioEndpointVolume)o; ev.GetMasterVolumeLevelScalar(out res.MasterVolume); ev.GetMute(out res.MasterMuted); }
      var iid = typeof(IAudioSessionManager2).GUID;
      if (dev.Activate(ref iid, 23, IntPtr.Zero, out o) != 0) return res;
      IAudioSessionEnumerator se; if (((IAudioSessionManager2)o).GetSessionEnumerator(out se) != 0) return res;
      int n; se.GetCount(out n);
      for (int i = 0; i < n; i++) {
        IAudioSessionControl2 c; if (se.GetSession(i, out c) != 0 || c == null) continue;
        var r = new Row(); c.GetState(out r.State); c.GetProcessId(out r.Pid); c.GetDisplayName(out r.Name); r.System = c.IsSystemSoundsSession() == 0;
        var m = c as IAudioMeterInformation; if (m != null) m.GetPeakValue(out r.Peak);
        var v = c as ISimpleAudioVolume; if (v != null) { v.GetMasterVolume(out r.Volume); v.GetMute(out r.Muted); }
        res.Sessions.Add(r);
      }
      return res;
    }
  }
}
'@
}`;

export const MEDIA_SCRIPTS = {
  media_now_playing: String.raw`param($p)
${WINRT_AWAIT}
$cur = $mgr.GetCurrentSession()
foreach ($s in @($mgr.GetSessions())) {
  $m = Await-Op ($s.TryGetMediaPropertiesAsync()) ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties])
  $pb = $s.GetPlaybackInfo(); $tl = $s.GetTimelineProperties(); $c = $pb.Controls
  $isCur = $cur -and $cur.SourceAppUserModelId -eq $s.SourceAppUserModelId
  $thumb = $null
  if ($p.thumb -and $s.SourceAppUserModelId -eq $p.thumb -and $m.Thumbnail) {
    try {
      $st = Await-Op ($m.Thumbnail.OpenReadAsync()) ([Windows.Storage.Streams.IRandomAccessStreamWithContentType])
      $size = [uint32][Math]::Min($st.Size, 600000)
      $r = [Windows.Storage.Streams.DataReader]::new($st)
      $null = Await-Op ($r.LoadAsync($size)) ([uint32])
      $b = New-Object byte[] $size; $r.ReadBytes($b)
      $thumb = 'data:' + $(if ($st.ContentType -match '^image/(png|jpeg|gif|bmp|webp)$') { $st.ContentType } else { 'image/png' }) + ';base64,' + [Convert]::ToBase64String($b)
      $r.Dispose(); $st.Dispose()
    } catch { $thumb = $null }
  }
  [pscustomobject]@{ app=[string]$s.SourceAppUserModelId; current=[bool]$isCur; title=[string]$m.Title; artist=[string]$m.Artist; album=[string]$m.AlbumTitle;
    albumArtist=[string]$m.AlbumArtist; track=[int]$m.TrackNumber; genres=@($m.Genres | ForEach-Object { [string]$_ }); type=[string]$pb.PlaybackType;
    status=[string]$pb.PlaybackStatus; pos=[double]$tl.Position.TotalSeconds; start=[double]$tl.StartTime.TotalSeconds; end=[double]$tl.EndTime.TotalSeconds;
    updated=$tl.LastUpdatedTime.UtcDateTime.ToString('o'); shuffle=$pb.IsShuffleActive; repeat=[string]$pb.AutoRepeatMode;
    canPlayPause=[bool]$c.IsPlayPauseToggleEnabled; canNext=[bool]$c.IsNextEnabled; canPrev=[bool]$c.IsPreviousEnabled; canSeek=[bool]$c.IsPlaybackPositionEnabled; thumb=$thumb }
}`,

  // $p.app: the session's app id, $p.action: play_pause | next | previous (checked in Node first).
  media_control: String.raw`param($p)
${WINRT_AWAIT}
$s = @($mgr.GetSessions()) | Where-Object { $_.SourceAppUserModelId -eq [string]$p.app } | Select-Object -First 1
if (-not $s) { throw 'That app is no longer playing (not found)' }
$op = switch ([string]$p.action) {
  'play_pause' { $s.TryTogglePlayPauseAsync() }
  'next' { $s.TrySkipNextAsync() }
  'previous' { $s.TrySkipPreviousAsync() }
  default { throw 'Unknown media action' }
}
[bool](Await-Op $op ([bool]))`,

  audio_sessions: String.raw`param($p)
${AUDIO_TYPES}
$r = [OrbitAudio.Sessions]::Read()
[pscustomobject]@{ masterPeak=[double]$r.MasterPeak; masterVolume=[double]$r.MasterVolume; masterMuted=[bool]$r.MasterMuted;
  sessions=@($r.Sessions | ForEach-Object { [pscustomobject]@{ pid=[int]$_.Pid; state=[int]$_.State; peak=[double]$_.Peak; volume=[double]$_.Volume; muted=[bool]$_.Muted; system=[bool]$_.System; name=[string]$_.Name } }) }`,
} as const;
