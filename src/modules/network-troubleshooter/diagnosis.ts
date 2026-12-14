// Deterministic rules that turn raw test evidence into symptoms and next steps.
// Rules only fire on evidence actually collected; they never assume a cause.
import type { DnsTest, InterfaceInfo, PingStats, TcpTest, WifiInterface } from "@/shared/types";

export interface Evidence {
  interfaces?: InterfaceInfo[];
  gatewayPing?: PingStats | null;
  dns?: DnsTest | null;
  publicPings?: PingStats[];
  publicTcp?: TcpTest[];
  /** The connected Wi-Fi link, when the PC uses Wi-Fi; null when it doesn't. */
  wifi?: WifiInterface | null;
}

export interface Finding {
  id: string;
  severity: "critical" | "warning" | "info" | "ok";
  title: string;
  evidence: string;
  nextSteps: string[];
}

const HIGH_LATENCY_MS = 150;
const LOSS_WARN = 2;

export function diagnose(e: Evidence): Finding[] {
  const out: Finding[] = [];
  const active = (e.interfaces ?? []).filter((i) => i.isUp && (i.ipv4.length || i.ipv6.length));
  const def = active.find((i) => i.isDefault);

  if (e.interfaces && active.length === 0) {
    out.push({
      id: "no-interface",
      severity: "critical",
      title: "No active network connection",
      evidence: "No network adapter reports an IP address.",
      nextSteps: ["Check Wi-Fi is on and connected, or that the Ethernet cable is plugged in.", "Turn Airplane mode off.", "Restart the network adapter from Windows Settings > Network & internet."],
    });
    return out;
  }
  if (def?.ipv4.some((a) => a.startsWith("169.254."))) {
    out.push({
      id: "apipa",
      severity: "critical",
      title: "No address from the router (self-assigned IP)",
      evidence: `${def.name} has a 169.254.x.x address, which Windows assigns itself when DHCP gets no answer.`,
      nextSteps: ["Restart the router, or reconnect to the Wi-Fi network.", "In an administrator terminal, `ipconfig /renew` asks for a new address."],
    });
  }
  if (e.interfaces && !active.some((i) => i.gatewayIpv4.length || i.gatewayIpv6.length)) {
    out.push({
      id: "no-gateway",
      severity: "critical",
      title: "No default gateway configured",
      evidence: "No active adapter has a default gateway, so traffic cannot leave the local network.",
      nextSteps: ["Reconnect to the network so DHCP can supply a gateway.", "If you use a static IP, check the gateway setting."],
    });
  }

  const gp = e.gatewayPing;
  if (gp) {
    if (gp.received === 0) {
      out.push({
        id: "gateway-silent",
        severity: "warning",
        title: "Router did not answer ping",
        evidence: `0 of ${gp.sent} echo requests to ${gp.address} were answered.`,
        nextSteps: ["Some routers block ping, so this alone does not prove a fault. Compare with the internet tests below.", "If internet tests also fail, restart the router and check Wi-Fi signal."],
      });
    } else if (gp.lossPercent >= LOSS_WARN) {
      out.push({
        id: "gateway-loss",
        severity: "warning",
        title: "Packet loss on the local network",
        evidence: `${gp.lossPercent.toFixed(0)}% loss to the router (${gp.received}/${gp.sent} replies).`,
        nextSteps: ["Move closer to the access point or try a wired connection.", "Interference or a congested Wi-Fi channel can cause this."],
      });
    } else if ((gp.avgMs ?? 0) > 30) {
      out.push({
        id: "gateway-slow",
        severity: "info",
        title: "Slow responses from the router",
        evidence: `Average ${gp.avgMs!.toFixed(0)} ms to the router; under 10 ms is typical on a healthy local network.`,
        nextSteps: ["Weak Wi-Fi signal or a busy router are common causes."],
      });
    }
  }

  const d = e.dns;
  if (d) {
    const answered = d.servers.filter((s) => s.outcome === "answered");
    if (!d.systemResolverOk) {
      const nx = d.servers.some((s) => s.outcome === "nxdomain");
      out.push({
        id: "dns-fail",
        severity: nx ? "warning" : "critical",
        title: nx ? `The name "${d.domain}" does not exist` : "Name resolution (DNS) is failing",
        evidence: nx
          ? `DNS servers answered that ${d.domain} does not exist (NXDOMAIN).`
          : `Windows could not resolve ${d.domain} (${d.systemError ?? "error"}). ${answered.length}/${d.servers.length} configured DNS servers answered directly.`,
        nextSteps: nx
          ? ["Check the spelling of the domain."]
          : answered.length
            ? ["Some DNS servers work directly; flushing the cache with `ipconfig /flushdns` may help.", "A VPN or security software may be intercepting DNS."]
            : ["Your DNS servers are not responding. Try restarting the router.", "Consider a public resolver (e.g. 1.1.1.1 or 8.8.8.8) in adapter settings. ORBIT will not change this for you."],
      });
    } else if (d.servers.length && answered.length < d.servers.length) {
      const bad = d.servers.filter((s) => s.outcome !== "answered").map((s) => `${s.server} (${s.outcome})`);
      out.push({
        id: "dns-partial",
        severity: "info",
        title: "Some DNS servers are not responding",
        evidence: `Resolution works, but ${bad.join(", ")} did not answer correctly.`,
        nextSteps: ["Windows falls back to the next server, which can add delays. Remove or replace the unresponsive server if this persists."],
      });
    } else if (d.systemResolverMs > 500) {
      out.push({
        id: "dns-slow",
        severity: "info",
        title: "Slow DNS lookups",
        evidence: `Resolving ${d.domain} took ${d.systemResolverMs.toFixed(0)} ms.`,
        nextSteps: ["Slow DNS makes every new site feel sluggish. A closer or faster resolver may help."],
      });
    }
  }

  const pings = e.publicPings ?? [];
  const tcps = e.publicTcp ?? [];
  const tcpOk = tcps.some((t) => t.connected);
  const pingOk = pings.some((p) => p.received > 0);
  if (pings.length || tcps.length) {
    if (!pingOk && !tcpOk) {
      out.push({
        id: "no-internet",
        severity: "critical",
        title: "Internet unreachable",
        evidence: `No reply from ${[...new Set([...pings.map((p) => p.target), ...tcps.map((t) => t.target)])].join(", ")} by ping or TCP.`,
        nextSteps: ["If the router answered, the problem is likely upstream: check the modem or contact your ISP.", "A captive portal (hotel, café Wi-Fi) may require signing in through a browser."],
      });
    } else if (!pingOk && tcpOk) {
      out.push({
        id: "icmp-blocked",
        severity: "info",
        title: "Ping is blocked, but the internet is reachable",
        evidence: "TCP connections to public endpoints succeeded while ping got no replies. Some networks block ICMP.",
        nextSteps: ["No action needed; ping results on this network are not meaningful."],
      });
    }
    for (const p of pings.filter((p) => p.received > 0)) {
      if (p.lossPercent >= LOSS_WARN)
        out.push({
          id: `loss-${p.target}`,
          severity: "warning",
          title: `Packet loss to ${p.target}`,
          evidence: `${p.lossPercent.toFixed(0)}% of pings lost (${p.received}/${p.sent}).`,
          nextSteps: gp && gp.lossPercent < LOSS_WARN && gp.received > 0 ? ["The local network looks clean, so loss is likely upstream (ISP or route)."] : ["Check local Wi-Fi quality first, then your ISP."],
        });
      if ((p.avgMs ?? 0) > HIGH_LATENCY_MS)
        out.push({
          id: `latency-${p.target}`,
          severity: "warning",
          title: `High latency to ${p.target}`,
          evidence: `Average ${p.avgMs!.toFixed(0)} ms (jitter ${p.jitterMs?.toFixed(0) ?? "?"} ms).`,
          nextSteps: ["Large downloads or uploads on the network can cause this.", "Results depend on the destination; try another target to compare."],
        });
    }
  }

  const w = e.wifi;
  if (w?.connected) {
    const where = `${w.ssid || "hidden network"}, ${w.band ?? "?"} channel ${w.channel ?? "?"}`;
    const sig = `${w.signalPercent ?? "?"}%${w.rssi != null ? ` (${w.rssi} dBm)` : ""}`;
    if (w.rssi != null && w.rssi < -75) {
      out.push({
        id: "wifi-weak",
        severity: "warning",
        title: "Weak Wi-Fi signal",
        evidence: `Signal ${sig} on ${where}. Below about -75 dBm, Wi-Fi drops packets and slows down.`,
        nextSteps: [
          "Move closer to the router, or remove obstacles (walls, metal, aquariums) between you.",
          w.band?.startsWith("5") ? "5 GHz is faster but reaches less far; the 2.4 GHz network may hold a steadier connection here." : "If the router has a 5 GHz network, it's usually faster when you're close to it.",
          "Try Quick fixes › Restart Wi-Fi adapter if the signal changed suddenly.",
        ],
      });
    } else if (w.rssi != null && w.rssi < -67) {
      out.push({ id: "wifi-fair", severity: "info", title: "Fair Wi-Fi signal", evidence: `Signal ${sig} on ${where}. Fine for browsing; video calls may stutter.`, nextSteps: ["Moving a little closer to the router usually helps."] });
    }
    if (/open/i.test(w.authentication ?? "")) {
      out.push({
        id: "wifi-open",
        severity: "warning",
        title: "Connected to an open Wi-Fi network",
        evidence: `${where} uses no password (authentication: ${w.authentication}). Others nearby can see unencrypted traffic.`,
        nextSteps: ["Avoid signing in to sites that don't use HTTPS.", "Use a VPN you trust, or a password-protected network."],
      });
    }
    if (w.receiveMbps != null && w.receiveMbps < 20) {
      out.push({ id: "wifi-slow-link", severity: "info", title: "Slow Wi-Fi link rate", evidence: `The radio negotiated ${w.receiveMbps} Mbps on ${where}. This caps your speed regardless of your internet plan.`, nextSteps: ["Usually caused by distance or interference. Try closer to the router or on a less crowded channel (see the Wi-Fi page)."] });
    }
  }

  if (!out.some((f) => f.severity === "critical" || f.severity === "warning")) {
    out.unshift({
      id: "ok",
      severity: "ok",
      title: "No problems detected in these tests",
      evidence: "The router, DNS and internet endpoints all responded within normal ranges.",
      nextSteps: ["If something still feels slow, the issue may be the specific website or app. Test that destination directly."],
    });
  }
  return out;
}

export function overallSeverity(f: Finding[]): "critical" | "warning" | "info" | "notice" {
  if (f.some((x) => x.severity === "critical")) return "critical";
  if (f.some((x) => x.severity === "warning")) return "warning";
  return "info";
}
