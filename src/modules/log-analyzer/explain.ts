// Deterministic, rule-based explanations. Each states what the pattern usually means;
// none claims to know the actual cause in this specific log.
import type { LogEntry } from "./parser";

export interface Explanation {
  rule: string;
  title: string;
  meaning: string;
  checks: string[];
}

interface Rule extends Explanation {
  match: (e: LogEntry) => boolean;
}

const msg = (re: RegExp) => (e: LogEntry) => re.test(e.message);
const win = (provider: RegExp, ...ids: number[]) => (e: LogEntry) => !!e.source && provider.test(e.source) && ids.includes(Number(e.eventId));

const RULES: Rule[] = [
  { rule: "win-kernel-power-41", match: win(/Kernel-Power/i, 41), title: "Unexpected shutdown or restart", meaning: "Windows restarted without shutting down cleanly: a power loss, a forced power-off, a crash, or a hang that needed a hard reset.", checks: ["Look for a BugCheck (event 1001) or a crash just before this time.", "Check for overheating, the power supply, or a battery that ran out."] },
  { rule: "win-6008", match: win(/EventLog/i, 6008), title: "Previous shutdown was unexpected", meaning: "The Event Log service recorded that the last shutdown did not complete normally.", checks: ["Correlate with Kernel-Power 41 and any BugCheck events around the same time."] },
  { rule: "win-bugcheck", match: win(/BugCheck|WER-SystemErrorReporting/i, 1001), title: "System crash (blue screen)", meaning: "Windows stopped because of a critical error and wrote a crash dump.", checks: ["The stop code in the message points to the failing component, often a driver.", "Update or roll back recently changed drivers."] },
  { rule: "win-app-crash", match: win(/Application Error/i, 1000), title: "Application crashed", meaning: "A program stopped unexpectedly. The message names the faulting application and module.", checks: ["If the same app and module repeat, update or reinstall the app.", "A faulting module in a third-party DLL can point to a plugin or add-in."] },
  { rule: "win-app-hang", match: win(/Application Hang/i, 1002), title: "Application stopped responding", meaning: "Windows ended a program that was not responding.", checks: ["Repeated hangs can come from add-ins, slow disks or network shares."] },
  { rule: "win-service-fail", match: win(/Service Control Manager/i, 7000, 7001, 7009, 7011, 7022, 7023, 7024, 7031, 7034), title: "A Windows service failed or stopped unexpectedly", meaning: "The Service Control Manager could not start a service, or a service ended unexpectedly.", checks: ["The message names the service. Check whether it belongs to software you still use.", "Repeated failures after an update may need a reinstall of that software."] },
  { rule: "win-dcom-10016", match: win(/DistributedCOM/i, 10016), title: "DCOM permission warning (usually harmless)", meaning: "A component asked for COM permissions it doesn't have. Microsoft documents most 10016 events as safe to ignore.", checks: ["No action is normally needed unless a specific feature is failing at the same time."] },
  { rule: "win-disk", match: win(/^disk$|Ntfs|volmgr|stornvme|storahci/i, 7, 11, 51, 55, 98, 129, 153, 157), title: "Disk or storage error", meaning: "The storage stack reported I/O errors, retries or file-system problems.", checks: ["Back up important data.", "Check the drive's health with the manufacturer's tool and run `chkdsk` on the affected volume."] },
  { rule: "win-wifi-beacon", match: win(/Netwtw|Netwlv|WLAN|Wi-?Fi/i, 6000, 6001, 6062, 7021), title: "Wi-Fi driver event", meaning: "The wireless driver reports missed beacons, resets or roaming. Occasional events are normal; frequent ones suggest an unstable connection.", checks: ["Compare with times you noticed drops.", "Update the Wi-Fi driver from the laptop or chipset vendor."] },
  { rule: "eaddrinuse", match: msg(/EADDRINUSE|address already in use|Only one usage of each socket address/i), title: "Port already in use", meaning: "A program tried to listen on a port another process already holds.", checks: ["Use Local Development › Check a port to see which process owns it.", "Stop the other process or change this program's port."] },
  { rule: "econnrefused", match: msg(/ECONNREFUSED|connection refused|actively refused/i), title: "Connection refused", meaning: "The target machine was reachable but nothing was listening on that port, or a firewall rejected it.", checks: ["Confirm the service you are connecting to is running and on the expected port."] },
  { rule: "timeout", match: msg(/ETIMEDOUT|timed? ?out|deadline exceeded/i), title: "Operation timed out", meaning: "A request got no answer in time: slow or overloaded service, network loss, or a firewall dropping packets.", checks: ["Run Network Troubleshooter against the destination.", "Check whether the remote service is overloaded."] },
  { rule: "dns", match: msg(/ENOTFOUND|getaddrinfo|Name or service not known|could not resolve host|NXDOMAIN/i), title: "Host name could not be resolved", meaning: "DNS lookup for a host name failed.", checks: ["Check the host name for typos.", "Run the DNS test in Network Troubleshooter."] },
  { rule: "enoent", match: msg(/ENOENT|No such file or directory|cannot find the (file|path)/i), title: "File or folder not found", meaning: "A program referenced a path that does not exist.", checks: ["Check the path in the message, the working directory and any configuration that builds it."] },
  { rule: "eacces", match: msg(/EACCES|EPERM|permission denied|access is denied|unauthorized access/i), title: "Permission denied", meaning: "The process lacked rights to a file, port or resource.", checks: ["Check file ownership and permissions.", "Ports below 1024 and some system folders need elevated rights."] },
  { rule: "enospc", match: msg(/ENOSPC|no space left|disk (is )?full/i), title: "Out of disk space", meaning: "A write failed because the volume is full.", checks: ["Free space on the affected drive; logs and caches are common culprits."] },
  { rule: "oom", match: msg(/out of memory|OutOfMemory|heap out of memory|ENOMEM|Cannot allocate memory/i), title: "Out of memory", meaning: "The process could not allocate memory.", checks: ["Look for a memory leak (memory growing over time).", "Raise the process memory limit if the workload is legitimately large."] },
  { rule: "tls", match: msg(/certificate|SSL|TLS|x509|CERT_/i), title: "TLS / certificate problem", meaning: "A secure connection failed validation: expired, self-signed, wrong host name, or intercepted by a proxy.", checks: ["Check the system clock is correct.", "Corporate proxies and antivirus HTTPS scanning can cause this."] },
  { rule: "http-5xx", match: msg(/\b(HTTP\/\d\.\d"?\s)?5\d\d\b.*(error|internal|bad gateway|unavailable)|\b(500|502|503|504)\b/i), title: "Server-side HTTP error", meaning: "A web server answered with a 5xx status: the request reached it, but it failed to handle it.", checks: ["Check the server's own logs at the same timestamp."] },
  { rule: "http-4xx", match: msg(/\b(401|403|404|429)\b/), title: "Client-side HTTP error", meaning: "401/403: authentication or permission. 404: wrong URL. 429: rate limited.", checks: ["Verify credentials, the URL and request rate."] },
  { rule: "segfault", match: msg(/segfault|segmentation fault|access violation|0xc0000005/i), title: "Memory access violation", meaning: "Native code read or wrote invalid memory and was terminated.", checks: ["Update the program and any native plugins or drivers involved."] },
];

export function explain(e: LogEntry): Explanation | null {
  const r = RULES.find((x) => x.match(e));
  return r ? { rule: r.rule, title: r.title, meaning: r.meaning, checks: r.checks } : null;
}
