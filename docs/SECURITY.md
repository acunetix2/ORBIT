# Security

## What ORBIT will not do
- Capture packet contents, log keystrokes, or monitor in secret.
- End, block, disable or change anything automatically. Every action is user-initiated and confirmed.
- Change firewall, antivirus, DNS, proxy, adapter, power-plan or charging settings.
- Install, update or remove drivers.
- Store or display `.env` contents, or upload logs or system data. No telemetry.
- Call software "vulnerable" based on its name alone.

## Safeguards
- **Renderer isolation:**
  - `sandbox`, `contextIsolation` and `nodeIntegration: false`;
  - a strict CSP in production (`connect-src 'none'`);
  - navigation and `window.open` denied (https links go to the default browser);
  - all permission requests denied;
  - only two bridge functions are exposed.
- **IPC:** command allowlist, sender-URL check, typed validation of every argument (lengths, ranges, enums, absolute paths).
- **No shell injection:**
  - every external tool runs with an argument array and an absolute System32 path;
  - PowerShell scripts are fixed constants and parameters are data;
  - user project commands run without a shell, and `.cmd`/`.bat` lines with shell metacharacters are rejected.
- **File access:** the log reader only opens files the user picked in the system dialog during this session.
- **Process termination:**
  - re-validates that the PID still has the expected name;
  - refuses protected system processes;
  - records the action in activity history.
- **USB disable:** only when running as administrator, only for a connected device, with typed confirmation and recovery instructions.
- **Untrusted OS data:**
  - all OS strings are treated as data and rendered as text, never HTML;
  - CSV exports neutralise spreadsheet formulas;
  - HTML reports contain no scripts.
- **Least privilege:**
  - the installer requests `asInvoker`, and ORBIT never elevates itself;
  - the Permission Center lists what needs administrator rights.

## Administrator rights and quick fixes
- **Restart as administrator** (Permission Center, Running Programs, Log Analyzer › Security log): ORBIT restarts through `Start-Process -Verb RunAs`, so Windows shows its own UAC prompt. Declining leaves ORBIT running with standard rights. ORBIT never elevates without that click. **Restart with standard rights** relaunches through `explorer.exe`, which is unelevated (installed app only).
- **Quick fixes** (Network Troubleshooter): flush DNS (`ipconfig /flushdns`), renew IP (`ipconfig /release` + `/renew`), reset network stack (`netsh winsock reset` + `netsh int ip reset`, typed confirmation "RESET"), and restart Wi-Fi adapter (`Restart-NetAdapter`). Each is a fixed command in `electron/services/fixes.ts`. The only variable is the adapter name from Windows, which is checked against `^[\w .()\-]{1,64}$`. Each runs only after a confirmation dialog, gets its own UAC prompt unless ORBIT is already elevated, and is recorded in Activity History.
- `electron/platform/elevate.ts` passes the executable, arguments and working folder to PowerShell through environment variables, never by splicing them into script text.
- **Wi-Fi:** `netsh wlan` is called with argument arrays. Connect is allowed only to profiles already saved on the PC. Disconnect asks first. Saved Wi-Fi passwords are read (`netsh wlan show profile key=clear`) only when the user clicks **Password & QR** and confirms; the password is shown for 30 seconds and never stored or logged (Activity History records only that it was viewed). **Join by QR code** parses a `WIFI:` code, rejects WEP, writes a profile XML (XML-escaped, file mode 0600) to a temp file that is deleted right after `netsh wlan add profile user=current`.

## Hardware, power and update actions
- **Power settings** (power mode, screen/sleep timeouts, brightness, cooling cap): changed only when the user clicks and confirms, through fixed `powercfg` argument arrays or WMI, and logged. Cooling saves the previous processor maximum state and restores it when turned off.
- **Driver updates:** searched through the Windows Update API. Installing one needs a UAC prompt; the update id is checked as a GUID before it is embedded in the elevated script (elevated processes don't inherit environment variables). Firmware needs typed confirmation.
- **Camera and microphone tests:** Electron grants media permission only to ORBIT's own pages. Nothing is recorded to disk; the 5-second microphone sample lives in memory.
- **In-app updates:** an update is an `app.asar`. It comes from an https feed with a SHA-256 checksum, a file in Downloads named `ORBIT-Update-<version>.asar`, or a file the user picks. It must be ORBIT's own package with a newer version. Applying it needs the user's click; the previous `app.asar` is kept as `app.asar.previous` and restored if the copy fails.
- **Setup updating an existing install:** Setup closes a running ORBIT only after the user clicks **Close ORBIT and continue** (`taskkill /IM ORBIT.exe`, nothing else). A patch swaps only `app.asar` and the icon through a temporary file, keeping the old one until the swap succeeds.

## Rewind, 3D PC and Desk mode
- **Rewind** keeps one snapshot a minute in the local database (`rewind_minute`). Each snapshot holds the CPU, memory, disk and network totals, power, battery, the Wi-Fi network name and signal, the app in front, and the five busiest programs by name. It records no window titles, file names or content. It is deleted after 14 days, and removed by Settings › Privacy & data › Clear history like the rest of ORBIT's history.
- **3D PC** and **Desk mode** only display readings ORBIT already takes. Desk mode's own window is a hardened ORBIT window: sandboxed, with navigation and pop-ups blocked.

## 3D PC actions
- **Cooling mode, Optimise battery and brightness** reuse ORBIT's existing commands (processor cap with power mode, power mode, brightness). Each one runs only after a click and a confirmation where it changes settings, is logged in Activity History, and can be undone from the same panel. Undo restores the values saved just before the change. Nothing runs automatically.

## Ransomware tripwire
- **Off by default.** Arming writes one hidden decoy file (`!ORBIT-tripwire (do not open).docx`) to Documents, Desktop and Pictures, and stores each decoy's SHA-256 locally. Turning it off deletes only decoys whose fingerprint still matches.
- **Detection.** ORBIT watches the decoys and re-checks them every minute. When a decoy changes or disappears, it records a critical event, shows a notification and opens the Tripwire page.
- **Suspects.** It lists the processes with the most disk writes over the next 2 seconds, read from Win32_Process write counters. These are shown as likely suspects, not proof. ORBIT never ends or blocks a process; the user decides.

## New-device alerts
- **What it reads.** Every 5 minutes ORBIT reads Windows' neighbour table (no scanning) and remembers each device's MAC address per network. A network is identified by its router's MAC address.
- **Alerts.** The first visit to a network is recorded quietly. Devices found by a manual Scan are never announced. Alerts can be turned off (Settings key `lan.newDeviceAlerts`), and Trust marks a device as yours.

## Gestures
- **Camera use.** The camera opens only while the user has switched Gestures on in Media, and never by itself; nothing about it is saved as a setting. A red "Camera on" mark and a live preview are shown the whole time.
- **What is processed.** Frames are 64×48 greyscale, compared in memory, then discarded. Nothing is recorded, saved or sent, and no faces or people are recognised.

## Gaming
- **What it reads:** Game Mode, hardware GPU scheduling, background capture, GPU driver date and connection type. Nothing is changed in Windows except the power mode.
- **Boost:** switches the Windows power mode to "Best performance" only when the user starts a session with Boost ticked. It restores the previous mode when the session ends. Both changes are logged.
- **Ending apps:** "End" closes a background app only after a confirmation, through the same terminate path as Running Programs (protected and Windows processes are excluded). Nothing is closed automatically.
- **Ping test:** pings a host the user picks, only on click. The host name is validated and passed as data.

## Spotify
- **Client ID:** the user supplies their own (Settings key `spotify.clientId`, validated as 32 hex characters). There is no client secret.
- **Sign-in:** OAuth 2.0 with PKCE (S256) and a random `state`, on Spotify's own page in the user's browser. The redirect goes to a one-shot listener bound to `127.0.0.1:43821` only. It closes after one request or 3 minutes. ORBIT never sees the password.
- **Storage:** only the refresh token is stored, encrypted with Electron `safeStorage` (Windows DPAPI, this user only) in `spotify.token`. If encryption isn't available, ORBIT refuses to store it. Disconnect deletes it. The access token stays in memory.
- **What ORBIT can do with your account:** only a fixed set of Web API calls (library, search and playback control). Every Spotify ID, URI and device ID is checked against strict patterns before a request is made. Cover art is fetched in the main process only from Spotify's image hosts (`*.scdn.co`, `*.spotifycdn.com`), must be an image under 400 KB, and reaches the page as a `data:` URL. Connecting and disconnecting are logged.
- **Starting the Spotify app:** "Start Spotify on this PC" launches the installed Spotify app minimised (fixed path, no shell) or opens the `spotify:` link.

## Charging animation over other apps
- **When it shows:** if ORBIT isn't the window in use when the charger is plugged in, the animation plays for about 7 seconds in a small transparent window over other apps (Settings › Battery › charging animation). The window is click-through and never takes focus or keyboard input. Otherwise it plays inside ORBIT as before.

## Lyrics stage
- **Look settings:** background, font, size and motion are stored locally (browser storage).
- **Cover art:** comes from Windows' media controls first, then Spotify if connected (the current track, via the same fixed API call path), then Deezer only if artist photos are turned on. No new data leaves the PC beyond those existing, user-enabled features.

## Idle visualizer and desktop waves
- **Both are off by default** (Settings keys `media.idleVisualizer`, `media.desktopWaves`).
- **Idle visualizer:** opens only when Windows reports the PC idle (not locked) and a music app or music session is playing. Any input closes it. "Keep the screen on" (`media.idleKeepAwake`, off by default) holds a display-sleep blocker only while the visualizer is open.
- **Desktop waves:** a transparent, click-through, unfocusable window on the edge the user picks (bottom, top, left or right). It sits on the desktop behind apps unless "Above other windows" is ticked. Colours and brightness are a validated setting (`media.wavesStyle`).
- **Hardening and audio:** both windows are sandboxed ORBIT windows with navigation and pop-ups blocked. They analyse system audio in memory only, like the Media page.

## Devices on this network
- **Devices on this network** (Wi-Fi page) lists the network this PC is connected to, from Windows' neighbour (ARP) table, with reverse-DNS names. That is read only, and no traffic is captured or read.
- **Scan** runs only on a click: one ping to each address of the current subnet, only for private ranges (10/8, 172.16/12, 192.168/16) of /22 or smaller. Each scan is logged in Activity History. MAC addresses and names come from other devices, so they are validated and shown as text.

## Hardware test fixes
- The **Not working?** row on each hardware test only opens fixed Windows Settings pages or Device Manager, or goes to ORBIT's Drivers page. **Restart audio** (restarts the Windows Audio Endpoint Builder and Windows Audio services) and **Restart camera** (`pnputil /restart-device` on present Camera and Image devices) run only after a confirmation and Windows' UAC prompt. They are fixed commands with no user text in them, and each run is logged in Activity History.

## Media
- **Visualizer sources:** system audio (Windows loopback through `getDisplayMedia`; the screen video track is stopped immediately), the microphone, or a local audio or notes file. System audio starts automatically when the Media page opens (Settings key `media.autoListen`, on by default; untick **Listen automatically** to turn it off). The microphone and files start only from a click. Everything stops on Stop or when leaving the page. Audio is analysed in memory with Web Audio `AnalyserNode`s. Nothing is recorded, saved or uploaded.
- **Notes (keyboard):** notes heard are kept in memory as "takes" (the current song and the last 5). They are written to disk only when you click **Report**, **MIDI** or **JSON** and pick a location in the save dialog. Each export is logged in Activity History.
- **Notes files:** `.mid`, `.midi`, `.kar` and ORBIT notes `.json` files are parsed in the renderer as data (size-capped at 20 MB, values clamped) and played with a built-in Web Audio synth. Nothing in a file is executed.
- **Separation and voice (Original / No vocals / Vocals only / Beats only, Normal / Man / Woman, pitch):** runs only when you pick a version or click **Beat to notes**. The file is decoded and processed in a Web Worker on this PC (renderer CSP `worker-src 'self' blob:`; `connect-src` stays `'none'`). Results are kept in memory for the session. A WAV is written only when you click **Save WAV** and choose a location; the export is logged.
- **Drum hits in takes:** kick, snare and hi-hat hits are detected live from the same analysers and added to the take in memory, like notes. Nothing is recorded or saved until you export.
- **Artist photo:** off until the user clicks **Show artist photo** (Settings key `media.artistOnline`; **Turn off** in the Now playing card). When on, only the artist name and song title are sent to Deezer's public API (no account). Images are downloaded in the main process only from Deezer's HTTPS image CDN (`*.dzcdn.net`), must be JPEG, PNG or WebP under 1 MB, and are passed to the page as `data:` URLs. Album art from Windows' media controls is read locally and needs no network.
- **Lyrics:** off until the user clicks **Show lyrics** (Settings key `media.lyricsOnline`). When on, only the song's title, artist, album and length are sent to lrclib.net over HTTPS. Results are cached in memory for the session.
- **Permissions:** only ORBIT's own pages may use `media`, `fullscreen` and `display-capture`. Permission checks for `file://` pages are judged by the page's full URL (Chromium passes only the origin `file:///`).
- **Now playing / media keys:** read from Windows System Media Transport Controls. Play/pause/next/previous are sent only when the user clicks them. The app id is validated and passed as data, never spliced into a script.
- **Apps making sound:** Core Audio session meters (peak level, volume, mute) for the default output device. Read-only: ORBIT never changes an app's volume.

## App usage, apps, cleanup and Wi-Fi joining
- **Data per app:** read from Windows' own network usage records (the WinRT `GetAttributedNetworkUsageAsync` API, the same data as Settings › Network › Data usage). No packet capture and no administrator rights.
- **Battery per app:** an estimate. Each minute the PC's power is split by each program's CPU time; idle draw goes to "System & screen". Stored as daily totals in the local database.
- **Uninstall:** the renderer only names an app. The command comes from that app's own registry entry (or its Store package) as ORBIT read it, is parsed into a program and arguments (no shell), must be an absolute `.exe` (or `msiexec /x {GUID}`), and runs only after confirmation. Each uninstall is logged.
- **Cleanup:** scanning only measures. Cleaning runs for the ticked categories after confirmation, removes only entries inside fixed cache/temp folders (temp folders only for entries older than 24 hours), never follows links or junctions, skips files in use, and refuses a TEMP folder that isn't really a temp folder. Documents, downloads, browser history, passwords and cookies are never touched. Results are logged.
- **Joining Wi-Fi:** the password typed is written into a Windows network profile (through a private temp file deleted straight after `netsh` reads it, as for QR codes) and is never logged or kept by ORBIT. The security type comes from Windows' scan, not the page. Work/school (802.1X) networks are left to Windows.
- **Hotspot sign-in:** after joining, ORBIT checks Windows' own connectivity probe (msftconnecttest.com). If a hotspot intercepts it, its sign-in or payment page opens in a separate window with no ORBIT APIs, sandboxed, with its own session that is cleared on close, no permissions and no downloads. ORBIT never sees or handles payment details.
- **Exchange rates:** fetched from open.er-api.com only when the user clicks **Update rate**; only the two currency codes are sent.

## Installer terms
- New installs show the Terms of Use and Privacy Notice. **I agree** is enabled only after scrolling to the end; **Decline** ends Setup with nothing installed. Setup's main process also refuses to install unless the wizard reports the terms were accepted. Updates of an existing install don't ask again.

## Network globe and costs
- **Globe:** countries come from an offline IP-to-country table bundled with the app (DB-IP Lite, CC BY 4.0). No address is sent anywhere for lookup. Only public addresses are looked up; your home country comes from the Windows region setting.
- **Costs:** energy and internet totals are kept as one number per day in the local database. Rates and plans are typed in by the user; nothing is fetched from KPLC or any provider.

## Vulnerability matching, live flow, privacy and automation

- **Vulnerability matching is opt-in.** Only the names and versions of about 45 recognised programs are sent to the NIST National Vulnerability Database (services.nvd.nist.gov). No paths, files or personal data are sent. NVD results are verified locally against version ranges. Matches drawn only from a CVE description are labelled "possible".
- **Live flow reads metadata only:** process, Authenticode signature, remote address and port, and reverse DNS. Traffic contents are never read. Ratings (trusted / normal / unusual / suspicious) come from explainable rules and are shown with their reasons. ORBIT never calls a connection "malicious", and never blocks or ends anything.
- **Privacy timeline:** ORBIT reads Windows' own camera, microphone and location usage records from the registry (HKCU, read-only). It never opens these devices for this feature.
- **Hearing health:** ORBIT reads the output peak meter and volume every 20 s. No audio is captured.
- **Storage map:** read-only. The folder path is passed to PowerShell as base64, so it cannot alter the script.
- **Automation rules:** all are off by default. Turning one on is logged. The battery saver rule (power mode) asks for confirmation. Rules cannot end processes, block connections, or change firewall, network or security settings.
- **Mini bar:** a second window with the same preload, sandbox and trusted-URL checks. Navigation and pop-ups are blocked.

## Ask ORBIT, forecasts, startup, change timeline and phone companion

- **Ask ORBIT stays on the PC.** Written answers come only from Ollama (`127.0.0.1:11434`) or LM Studio (`127.0.0.1:1234`). These addresses are fixed in code and can't be pointed elsewhere. The prompt holds ORBIT's own summary: CPU, memory, busiest apps, drives, forecasts, battery, boot times, startup apps, recent changes and network ratings. It never includes your user name, window titles, file contents or traffic. Without a local model, built-in rules answer from the same data. Conversations live in memory only.
- **Forecasts** use daily readings in the local database: free space, battery health and drive wear (wear needs administrator rights).
- **Startup:** boot times are read from the Windows event logs. Turning a startup app off or on uses Windows' StartupApproved switch, the same one Task Manager uses, so it can be undone.
  - A change happens only after the user's click and a confirmation, and is logged in Activity History.
  - All-users entries need administrator rights.
  - The entry is re-read before the change, and the registry key is created only if it is missing.
  - ORBIT never deletes startup entries or files.
- **Change timeline:** an hourly, read-only inventory of installed apps, drivers, startup apps, auto-start services and Windows updates. New startup apps and new auto-start services are noted in Activity History.
- **Phone companion is off by default.**
  - **Read-only:** it serves one page and one JSON endpoint, accepts only GET, and has no actions of any kind.
  - **Network:** it listens only on the PC's private LAN address and answers only private-network clients.
  - **Pairing:** a 192-bit token travels in the QR code's `#fragment`, so it never appears in a request line. It is compared in constant time, and 10 wrong tries block that address for 10 minutes.
  - **Page hardening:** a strict CSP with a per-response nonce, `no-store`, `nosniff`, `no-referrer` and `DENY` framing.
  - **Visibility:** new devices are notified and logged. **New code** disconnects every paired phone.
  - **Firewall:** ORBIT never changes firewall rules. Windows asks the user whether to allow it.
  - **Encryption:** the connection is plain HTTP on your local network, so someone on the same Wi-Fi could read the vitals shown. Use it on networks you trust.
