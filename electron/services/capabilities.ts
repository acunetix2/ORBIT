// Feature support matrix for the current OS and privilege level (Permission Center).

export interface Capability {
  module: string;
  feature: string;
  status: "supported" | "partial" | "permission" | "unsupported" | "planned";
  detail: string;
  requiresAdmin: boolean;
}

export function list(elevated: boolean): Capability[] {
  const c = (module: string, feature: string, status: Capability["status"], detail: string, requiresAdmin = false): Capability => ({ module, feature, status, detail, requiresAdmin });
  if (process.platform !== "win32") {
    return [c("all", "Platform adapters", "unsupported", "This release targets Windows 10/11. Linux and macOS adapters are planned; ORBIT will not show substitute data.")];
  }
  const admin = (yes: Capability["status"], no: Capability["status"]) => (elevated ? yes : no);
  return [
    c("drivers", "Driver inventory & problem devices", "supported", "Win32_PnPSignedDriver and Device Manager problem codes (Win32_PnPEntity). Read-only."),
    c("drivers", "Driver updates", "unsupported", "ORBIT never installs or updates drivers. It links to Windows Update optional updates and Device Manager instead."),
    c("network", "Active connections & listening sockets", "supported", "Windows TCP/IP stack via Get-NetTCPConnection / Get-NetUDPEndpoint, with owning PIDs."),
    c("network", "Executable paths of all processes", admin("supported", "permission"), "Paths of services and other users' processes are hidden unless ORBIT runs as administrator.", true),
    c("network", "Reverse DNS for remote hosts", "supported", "Uses PTR lookups; many addresses have no PTR record."),
    c("network", "Packet contents", "unsupported", "By design. ORBIT monitors connection metadata only and never inspects traffic."),
    c("network", "End a process", "permission", "Your own processes can be ended. Services and other users' processes need administrator rights.", true),
    c("usb", "Device arrival/removal events", "supported", "WMI Win32_DeviceChangeEvent notifications, then Win32_PnPEntity enumeration."),
    c("usb", "Device serial numbers", "partial", "Shown only when the device reports one; otherwise Windows generates an instance ID."),
    c("usb", "Disable / re-enable a device", admin("supported", "permission"), "Uses pnputil; requires administrator rights and explicit confirmation.", true),
    c("vuln", "Installed software inventory", "partial", "Uninstall registry keys plus Microsoft Store (MSIX) packages for the current user. Portable apps are not listed."),
    c("vuln", "Vulnerability matching (NVD)", "partial", "Opt-in. Recognised programs are matched against NIST NVD and version ranges are verified on this PC. Only about 45 well-known programs are recognised; others are not checked."),
    c("network", "Live flow with risk ratings", "supported", "Connection metadata, Authenticode signatures and reverse DNS, rated by explainable rules. A rating is a prompt to look, not proof of malware."),
    c("privacy", "Camera, microphone and location use", "partial", "From Windows' CapabilityAccessManager records. Windows keeps only the last session per app; ORBIT builds a longer timeline only while it runs."),
    c("media", "Hearing health (listening dose)", "partial", "Estimated from Windows' output level and volume, assuming typical headphones. Not a sound level meter."),
    c("storage", "Storage map", "supported", "Read-only walk of a folder you choose. Symbolic links and unreadable folders are skipped; nothing is deleted."),
    c("automation", "Automation rules", "supported", "Six fixed rules, off by default. Only the battery saver rule changes a Windows setting (power mode), after confirmation."),
    c("assistant", "Ask ORBIT", "partial", "Built-in answers always; written answers need Ollama or LM Studio running on this PC (127.0.0.1 only). No data leaves the PC."),
    c("forecast", "Health forecasts", "partial", "Trends from daily readings. Free space needs a few days to learn; drive wear needs administrator rights and a drive that reports it."),
    c("costs", "Running costs", "partial", "Electricity is measured by the battery while it discharges and estimated from CPU load otherwise. Tariffs and plan prices are approximate and editable."),
    c("startup", "Boot time & startup apps", elevated ? "supported" : "partial", elevated ? "Exact boot timings from Windows Diagnostics-Performance." : "Boot time is OS start to sign-in (includes lock-screen time); exact timings need administrator rights. Startup apps for all users need administrator rights to change."),
    c("changes", "Change timeline", "supported", "Hourly comparison of installed apps, drivers, startup apps, auto-start services and Windows updates."),
    c("companion", "Phone companion", "supported", "Off by default. View only, local network only, token pairing. Windows Firewall decides whether other devices may connect."),
    c("devmon", "Listening ports with owning process", "supported", "Derived from the socket table."),
    c("devmon", "Launch & stop project commands", "supported", "Spawned without a shell; Stop terminates the launched process tree."),
    c("logs", "Import text / JSON Lines files", "supported", "Only files chosen in the file dialog. Raw logs are not stored."),
    c("logs", "Windows Event Log: System, Application, Setup", "supported", "Read with Get-WinEvent."),
    c("logs", "Windows Event Log: Security", admin("supported", "permission"), "Windows restricts the Security log to administrators.", true),
    c("battery", "Charge, capacity, voltage, cycle count", "partial", "From the battery driver via WMI. Design capacity comes from powercfg when WMI withholds it."),
    c("battery", "Battery temperature", "unsupported", "Windows does not expose battery temperature to applications."),
    c("battery", "Per-app energy use", "unsupported", "Windows has no public API for reliable per-app power. ORBIT shows CPU activity instead and labels it as such."),
    c("programs", "Running programs with icons and names", "supported", "Win32_Process with CPU from successive samples, window titles from Get-Process, names from each file's version info."),
    c("programs", "End a program", admin("supported", "partial"), "Your own programs can be ended after confirmation. Services and other users' processes need administrator rights. System processes are never offered.", true),
    c("wifi", "Connection, signal and link rate", "supported", "netsh wlan show interfaces. Signal history is kept in memory for one hour."),
    c("wifi", "Nearby networks and channels", "partial", "netsh wlan show networks. On Windows 11 24H2 and later, Windows lists nearby networks only when Location is on for desktop apps."),
    c("wifi", "Connect / disconnect", "supported", "Saved networks only, at your request. Wi-Fi passwords are never read."),
    c("diagnostics", "Quick fixes (flush DNS, renew IP, reset network, restart adapter)", "permission", "Windows asks for administrator approval for each fix. Nothing runs without your confirmation.", true),
    c("diagnostics", "Interfaces, gateway, DNS servers", "supported", "Win32_NetworkAdapterConfiguration and DNS client settings."),
    c("diagnostics", "Ping (ICMP)", "supported", "Win32_PingStatus; no administrator rights needed."),
    c("diagnostics", "Traceroute", "supported", "Windows tracert (numeric mode)."),
    c("diagnostics", "DNS server queries", "supported", "Direct queries to each configured DNS server."),
  ];
}
