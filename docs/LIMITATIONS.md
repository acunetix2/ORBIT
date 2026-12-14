# Limitations

- **Windows only** in this release. Other platforms show an "unsupported" state, never substitute data.
- **Code signing:** the NSIS installer is unsigned. With Smart App Control on, Windows blocks it. Signing (or turning off Smart App Control) is required to run the packaged app; `npm start` works.
- **Without administrator rights:**
  - executable paths of services and other users' processes are hidden;
  - the Security event log is unreadable;
  - USB devices can't be disabled.

  ORBIT says so wherever this applies.
- **Network:**
  - connections are sampled, so very short-lived ones between samples are missed;
  - no per-process bandwidth;
  - hostnames come from reverse DNS and may be missing or differ from what the program requested.
- **Disk graph:** aggregate active time across physical disks, not per disk.
- **Battery:**
  - temperature is not exposed by most laptop batteries;
  - design capacity may need `powercfg` (cached for 12 hours);
  - discharge rate needs at least 20 minutes on battery.
- **Drivers:**
  - "old driver" is a heuristic for vendor drivers older than 6 years. It doesn't mean the driver is broken or that a newer one exists;
  - Microsoft inbox drivers and pre-2000 placeholder dates are never flagged.
- **Software:** inventory only. No vulnerability matching yet, and no claims are made.
- **Logs:**
  - files are capped at 50 MB per import;
  - secret detection is pattern-based and can miss data;
  - explanations are generic rules, not diagnoses.
- **Troubleshooter:**
  - can't see Wi-Fi signal quality, router internals or ISP problems beyond traceroute;
  - networks that block ICMP make ping fail even when browsing works (the HTTPS test covers this).
- **Development:** vitest must run from PowerShell or cmd, not Git Bash (drive-letter casing issue).

## USB plug-in trigger
- ORBIT reacts to a plugged-in USB device only while it is running (window open or in the system tray). Nothing is installed as a service; with **Start ORBIT when I sign in** on, it starts hidden in the tray.
- Windows may block a background app from taking focus. ORBIT raises its window briefly; if Windows still keeps it behind, the notification opens the device when clicked.
- Hubs, root hubs and built-in controllers never trigger it.

## Wi-Fi
- Read through the Native Wifi API, so any Windows display language works. If the API isn't available, ORBIT falls back to `netsh wlan` output, whose labels are matched in English.
- The band of a Wi-Fi 6E/7 link is shown only when the access point appears in the scan list (the channel number alone can't tell 5 GHz from 6 GHz).
- Nearby networks: on Windows 11 24H2 and later, Windows lists them only when Location is allowed for desktop apps. Windows rescans about once a minute; ORBIT can't force a scan.
- Signal history is kept in memory for one hour and is lost when ORBIT quits.

## Running Programs
- CPU % needs two samples, so it shows "…" for the first couple of seconds.
- Without administrator rights, Windows hides the executable path of services and other users' processes. Those show the process name only, with no icon or publisher.

## Quick fixes
- All four need administrator approval. Renew IP briefly drops every network connection. Reset network stack needs a Windows restart to finish and can clear custom TCP/IP settings.

## Machine health
- Temperature comes from the ACPI thermal zone (`Win32_PerfFormattedData_Counters_ThermalZoneInformation`), not per-core sensors. Fan speed isn't reported by Windows on most laptops, so dust buildup is estimated from temperature at light load.
- Cooling caps the processor's maximum state; it can't spin fans up.

## Battery and charging
- Charger watts and volts come from `BatteryStatus` (charge rate and battery voltage). The charger's own output isn't visible to Windows.
- Battery Saver (Energy Saver) can't be switched by apps; ORBIT changes power mode instead.

## Driver updates
- The Windows Update search can take one to three minutes, and only one search runs at a time across Windows.

## Updates
- Setup patches only when the installed runtime is identical; otherwise it refreshes every file, which needs ORBIT closed and about the full install size in free space.

## Vulnerability matching
- Only about 45 well-known programs are recognised. Absence of findings does not mean software is safe.
- NVD rate limits (no API key) make a full check take a few minutes.
- CVEs that NVD has not analysed yet are matched from their description text and marked "possible".

## Live flow
- Particle density shows the number of connections, not bytes. Windows exposes no per-connection byte counts without packet capture, which ORBIT does not do.
- Without administrator rights, Windows hides the paths of services and other users' processes, so their signatures can't be checked.

## Privacy timeline
- Windows stores only the latest session per app. ORBIT's day timeline covers only the time ORBIT was running.

## Hearing health
- The level is an estimate. It assumes about 100 dB SPL at full scale and maximum volume, minus a 10 dB crest factor, and treats Windows' peak meter as pre-volume. Real exposure depends on your headphones; speakers are usually quieter.

## Frequency response test
- It measures speakers, room and microphone together. Laptop microphones often roll off bass and treble themselves.

## Ask ORBIT
- Built-in answers cover common questions (slowness, storage, battery, changes, startup, network). Open-ended questions need Ollama or LM Studio running with a model downloaded. Answer quality depends on that model.

## Forecasts
- Free space needs 3 days of readings before it forecasts. Battery forecasts start from the battery history ORBIT already keeps. A straight-line trend can't predict sudden events, such as a drive failing or a large download.
- Drive wear appears only when ORBIT runs as administrator and the drive reports wear (most NVMe and SATA SSDs do).

## Startup
- Without administrator rights, boot time is measured from OS start to sign-in, so time spent at the lock screen counts. As administrator, ORBIT reads Windows' exact boot timings and its slow-startup reports.
- Fast Startup (hybrid boot) resumes are not counted as starts. Microsoft Store apps' startup tasks and scheduled tasks are not listed yet.
- "Heavy / Medium / Light" reflects the app's memory and CPU use while running, not a measurement of the boot itself.

## Change timeline
- The first check only records what's installed. Apps and updates with an install date in the last 90 days are back-filled; drivers and services start from that first check.

## Phone companion
- The phone must be on the same local network. Some public or guest Wi-Fi networks isolate devices from each other. VPNs can also block it.

## Media notes and lyrics
- Notes are estimated from the sound's spectrum. Harmonics can show as extra notes, and quiet or dense parts can be missed. Chords in the report are the best-fitting major or minor triad per beat.
- Notes-file playback uses a simple built-in synth (piano-like voice and synthesized drums), not real instrument samples. Program changes, pitch bend and controllers in MIDI files are ignored.
- **No vocals** cancels what is panned to the centre of a stereo mix (usually the lead voice), between 150 Hz and 9 kHz. Centred instruments are reduced too, reverb on the voice can remain, and mono files are left unchanged. It is not an AI stem splitter.
- **Vocals only** keeps what is centred, sustained and between about 120 Hz and 8 kHz. Centred instruments (bass harmonics, a centred piano or synth) can bleed through, and backing vocals panned to the sides are lost. On mono files it only removes drums and deep bass.
- **Pitch** and **Man / Woman** work on audio files, not on system audio or the microphone. The pitch change is a phase vocoder, so it can sound slightly phasey or smeared, more so with big shifts. The voice presets shift pitch by 5 semitones and formants by 3, which suggests a different voice but is not a voice clone. Each version is processed once per song (a few seconds to a minute), then cached for the session.
- **Beats only** keeps the percussive part of the sound (harmonic/percussive separation). Sharp attacks of other instruments (piano, plucked guitar) can remain, and long cymbals are partly removed.
- **Beat to notes** writes three drums only: kick, snare and hi-hat. Toms, cymbals and percussion are not told apart. On a test song with known hits it found 103 of 108 hits with none false, and the tempo within 0.3 BPM. Real mixes are harder, especially with heavy compression or effects. Songs are limited to 12 minutes.
- Live drum hits in takes come from the full mix, so they are less exact than **Beat to notes**, which works on the separated beat.
- Lyrics depend on LRCLIB's community catalogue. Some songs have no lyrics, or no timings. Video titles are cleaned up before the search, but unusual titles may not match.

## Network globe
- Country-level only, and IP-to-country data can be wrong for VPNs, cloud and CDN addresses. A big provider's IPv6 range may be registered in a different country from the server you reach.

## Costs
- On battery, power is measured by the battery while it discharges. Otherwise it is estimated from CPU load with a simple model (idle and busy watts), so it can be off by a lot, especially for gaming PCs or external monitors. Set your own idle and busy watts for better numbers.
- Electricity uses the household's monthly use to pick the tariff band. The fuel, forex and levy charges change every month. Check your KPLC bill and update the rates.
- Internet bytes are what this PC sent and received on all adapters, including the local network. Fibre plans are shown as a flat monthly cost; plan prices are examples.
- ORBIT counts only while it runs. Time when the PC was asleep or ORBIT was closed is not counted.

## App usage
- Battery per app is estimated from CPU time. GPU, screen brightness, Wi-Fi radio and disk use by a specific app aren't attributed to it, so games and video apps use more than shown. Collected only while ORBIT runs.
- Data per app comes from Windows. Some traffic is attributed to "Windows & system" (services, updates, some Store apps). Windows keeps about 30-60 days of history.

## Apps and cleanup
- Uninstalling a program runs its own uninstaller, which may ask for administrator permission or show its own steps. Some apps have no registered uninstaller; use Windows Settings › Apps for those. System Store apps that Windows marks non-removable aren't listed.
- Some icons come from the installer's icon reference and can look generic.
- Windows temp and other protected folders need administrator rights for most files. Files in use (for example a running browser's cache) are skipped.

## Wi-Fi distance and hotspots
- Distance is estimated from signal strength with a typical indoor path-loss model. Walls, floors, the router's transmit power and its antennas can make it off by a factor of two or more. Windows doesn't report direction, so the radar shows distance only; the angle is fixed per network.
- Hotspot detection uses Windows' connectivity check. Hotspots that whitelist that check or need a VPN won't be detected; open the sign-in page from the hotspot's own instructions.

## Devices on this network
- Only the network this PC is connected to can be listed. Other networks' devices aren't visible from outside.
- Devices that ignore pings, or that haven't talked recently, can be missing. Many hotspots and guest networks keep clients apart, so only the router shows.
- Device types are guesses from the names devices give themselves. A "Private MAC" means the device uses a random address, so it can't be matched to a maker.

## Rewind, Best times and the 3D PC
- **Rewind** has data only for minutes when ORBIT was running and the PC was awake. Power is measured on battery and estimated otherwise. The CPU temperature in the 3D PC appears only when Windows reports one.
- **The 3D PC** is a stylised board, not a model of your exact hardware.
- **Best times** needs about 3 days of history before it gives suggestions. Time-of-use savings only apply if your tariff really has cheaper hours.

## Tripwire, new devices, heatmap and gestures
- **Tripwire.** It is an early warning, not protection. Some ransomware skips hidden files, works too fast for the warning to help, or encrypts other folders first. The "writing most" list can name innocent programs, such as backup or sync tools.
- **New devices.** Phones that use private (random) MAC addresses can appear as new after they change address.
- **Heatmap.** Colours between rooms are estimates filled in from the rooms you measured, not real measurements.
- **Gestures.** They work best with even light and one person in view. Other movement in view can trigger them.

## Gaming, Spotify and music visuals
- **Game detection** recognises games installed in the usual Steam, Epic, Xbox, Riot, GOG, EA, Ubisoft, Battle.net and Rockstar folders. Other games still work with sessions, but aren't named.
- **No FPS counter.** Frame times need Microsoft's PresentMon tool and extra Windows permissions.
- **Spotify audio plays in Spotify** (this PC's app minimised, or another device), not inside ORBIT. Spotify's copy protection isn't available to ORBIT's runtime.
  - Playback control needs Premium.
  - A new Spotify developer app works for up to 25 accounts added in its dashboard.
  - Spotify-owned editorial playlists may not open for new developer apps.
- **The idle visualizer** can't show while the display is off or on the lock screen.
- **Desktop waves** may be hidden by "Show desktop" (Win+D), unless "Above other windows" is on.

## Forecasts
- Forecasts use only what ORBIT has recorded on this PC:
  - Drive space needs 3 days.
  - Battery health, battery life per charge, drive wear, heat, memory and start-up time need 7 days.
  - Month and week projections need 3 days.
- **Ranges** come from how much the trend, or your days, vary. They narrow as history grows.
- **A trend that doesn't fit well** (fit under 25%) is never shown as "Act now".
- **Heat** comes from the temperatures Windows reports. Some PCs report only a motherboard zone, not the CPU.
- **Spotify (February 2026 API):**
  - Spotify no longer tells apps whether an account is Premium.
  - Developer apps need a Premium owner and allow up to 5 users.
  - Search returns at most 10 results per request, so ORBIT asks for three pages.
  - Only playlists you own or collaborate on list their songs.

## App icon
- ORBIT.exe is the stock, unmodified Electron runtime (so Windows Smart App Control lets it run), so its embedded icon is Electron's. ORBIT sets its own icon on its window, shortcuts, the Settings › Apps entry and pinned taskbar buttons. Places that read the exe file itself, such as Task Manager's process list or the file in Explorer, still show the Electron icon.

## Protection
- Restore points are listed only when ORBIT runs as administrator (Windows denies the list to standard users). Creating one always asks for approval.
- BitLocker state is the value Explorer shows for each fixed drive; editions without BitLocker show "Not available".
- ORBIT reads security settings but never changes them; each check opens the matching Windows Security or Settings page.

## App updates (winget)
- winget matches installed apps to packages by name and publisher, and can match the wrong package (for example a different app with the same name). Each row shows the package id; ORBIT itself is never offered.
- Checking contacts winget's sources (the internet), so it only runs when you click.
- Ids that winget shortens in its table can't be updated from ORBIT.

## Scheduled tasks
- Tasks under `\Microsoft\` are hidden and can't be changed from ORBIT.
- "Worth a look" flags are heuristics (script hosts, encoded commands, temp folders, hidden tasks), not malware verdicts.

## Performance page
- Per-disk and per-adapter graphs keep 60 seconds in memory, like the rest of the live graphs.
- Per-process network bandwidth is not shown: Windows only exposes it through kernel tracing or TCP statistics that need administrator rights.
