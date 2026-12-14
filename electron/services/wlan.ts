// Native Wifi API readings (wlanapi.dll, via the wifi_read script) turned into the same shapes the
// netsh parser produces. The API returns numbers, not localized text, so this works on any
// Windows display language. Pure and unit-tested.
import type { WifiInterface, WifiNetwork } from "./wifi";

export interface RawWlan {
  err: number;
  scanErr: number;
  ifs: { name: string | null; mac: string | null; desc: string; st: number; ssid: string | null; bssid: string | null; prof: string | null; phy: number; q: number; rx: number; tx: number; auth: number; ciph: number; ch: number; rssi: number | null }[] | null;
  bss: { ssid: string; bssid: string; phy: number; q: number; rssi: number; f: number }[] | null;
  nets: { ssid: string; q: number; sec: boolean; auth: number; ciph: number }[] | null;
  profiles: string[] | null;
}

// WLAN_INTERFACE_STATE
const STATES = ["not ready", "connected", "ad hoc network formed", "disconnecting", "disconnected", "associating", "discovering", "authenticating"];
// DOT11_PHY_TYPE
const PHY: Record<number, string> = { 4: "802.11a", 5: "802.11b", 6: "802.11g", 7: "802.11n", 8: "802.11ac", 9: "802.11ad", 10: "802.11ax", 11: "802.11be" };
// DOT11_AUTH_ALGORITHM
const AUTH: Record<number, string> = {
  1: "Open",
  2: "Shared",
  3: "WPA-Enterprise",
  4: "WPA-Personal",
  5: "WPA-None",
  6: "WPA2-Enterprise",
  7: "WPA2-Personal",
  8: "WPA3-Enterprise 192 Bits",
  9: "WPA3-Personal",
  10: "OWE",
  11: "WPA3-Enterprise",
};
// DOT11_CIPHER_ALGORITHM
const CIPHER: Record<number, string> = { 0: "None", 1: "WEP-40", 2: "TKIP", 4: "CCMP", 5: "WEP-104", 8: "GCMP", 9: "GCMP-256", 10: "CCMP-256", 0x100: "WPA Group", 0x101: "WEP" };

export const stateLabel = (s: number) => STATES[s] ?? "unknown";
export const phyLabel = (p: number) => PHY[p] ?? null;
export const authLabel = (a: number) => AUTH[a] ?? null;
export const cipherLabel = (c: number) => CIPHER[c] ?? null;

/** Band and channel from a centre frequency in kHz. */
export function fromFrequency(khz: number): { band: string | null; channel: number | null } {
  const mhz = khz / 1000;
  if (mhz >= 2400 && mhz < 2500) return { band: "2.4 GHz", channel: mhz === 2484 ? 14 : Math.round((mhz - 2407) / 5) };
  if (mhz >= 5150 && mhz < 5925) return { band: "5 GHz", channel: Math.round((mhz - 5000) / 5) };
  if (mhz >= 5925 && mhz < 7125) return { band: "6 GHz", channel: Math.round((mhz - 5950) / 5) };
  return { band: null, channel: null };
}

/** Band from a channel number. Channels above 14 are 5 GHz, unless the link could be 6 GHz (Wi-Fi 6E/7), where the channel alone can't tell. */
export function bandOf(channel: number, phy: number, freqKhz: number | null): string | null {
  if (freqKhz) return fromFrequency(freqKhz).band;
  if (channel >= 1 && channel <= 14 && phy !== 10 && phy !== 11) return "2.4 GHz";
  if (channel > 14 && channel <= 177 && phy !== 10 && phy !== 11) return "5 GHz";
  return null;
}

const kbpsToMbps = (k: number) => (k > 0 ? Math.round(k / 100) / 10 : null);
const mac = (m: string | null) => (m ? m.replace(/-/g, ":").toLowerCase() : null);

export function toInterfaces(r: RawWlan): WifiInterface[] {
  const bss = r.bss ?? [];
  return (r.ifs ?? []).map((i) => {
    const connected = i.st === 1;
    const seen = connected ? bss.find((b) => b.bssid === i.bssid) : undefined;
    return {
      name: i.name ?? i.desc,
      description: i.desc || null,
      mac: mac(i.mac),
      state: stateLabel(i.st),
      connected,
      ssid: connected ? i.ssid : null,
      bssid: connected ? i.bssid : null,
      band: connected ? bandOf(i.ch, i.phy, seen?.f ?? null) : null,
      channel: connected && i.ch > 0 ? i.ch : null,
      radioType: connected ? phyLabel(i.phy) : null,
      authentication: connected ? authLabel(i.auth) : null,
      cipher: connected ? cipherLabel(i.ciph) : null,
      receiveMbps: connected ? kbpsToMbps(i.rx) : null,
      transmitMbps: connected ? kbpsToMbps(i.tx) : null,
      signalPercent: connected ? i.q : null,
      rssi: connected ? i.rssi : null,
      profile: connected ? i.prof || null : null,
    };
  });
}

/** Visible networks: one entry per SSID with its access points (BSS list), like `netsh wlan show networks mode=bssid`. */
export function toNetworks(r: RawWlan): WifiNetwork[] {
  const by = new Map<string, WifiNetwork>();
  for (const n of r.nets ?? []) {
    const cur = by.get(n.ssid);
    if (cur) continue;
    by.set(n.ssid, { ssid: n.ssid, authentication: authLabel(n.auth), encryption: cipherLabel(n.ciph), bss: [] });
  }
  for (const b of r.bss ?? []) {
    let net = by.get(b.ssid);
    if (!net) {
      net = { ssid: b.ssid, authentication: null, encryption: null, bss: [] };
      by.set(b.ssid, net);
    }
    if (net.bss.some((x) => x.bssid === b.bssid)) continue;
    const f = fromFrequency(b.f);
    net.bss.push({ bssid: b.bssid, signalPercent: b.q, radioType: phyLabel(b.phy), band: f.band, channel: f.channel });
  }
  return [...by.values()];
}

/** ERROR_ACCESS_DENIED from the scan calls: Windows 11 24H2+ hides nearby networks until Location is allowed. */
export const locationBlocked = (r: RawWlan) => r.scanErr === 5;
