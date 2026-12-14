import { describe, expect, it } from "vitest";
import { parseInterfaces, parseNetworks, parseProfiles } from "./wifi";

const IFACES = `There is 1 interface on the system: 

    Name                   : Wi-Fi
    Description            : Intel(R) Dual Band Wireless-AC 8265
    GUID                   : 8d1c7028-d4e4-4484-aa44-79c507866864
    Physical address       : 40:74:e0:4c:56:ad
    Interface type         : Primary
    State                  : connected
    SSID                   : Undercover🚫
    AP BSSID               : 0a:92:1e:88:6f:08
    Band                   : 5 GHz
    Channel                : 40
    Connected Akm-cipher   : [ akm = 00-0f-ac:02, cipher =  00-0f-ac:04 ]
    Network type           : Infrastructure
    Radio type             : 802.11ac
    Authentication         : WPA2-Personal
    Cipher                 : CCMP
    Connection mode        : Auto Connect
    Receive rate (Mbps)    : 292.5
    Transmit rate (Mbps)   : 292.5
    Signal                 : 77% 
    Rssi                   : -46
    Profile                : Undercover🚫 
    QoS MSCS Configured         : 0
`;

const NETS = ` 
Interface name : Wi-Fi 
There are 2 networks currently visible. 

SSID 1 : Undercover🚫
    Network type            : Infrastructure
    Authentication          : WPA2-Personal
    Encryption              : CCMP 
    BSSID 1                 : 0a:92:1e:88:6f:08
         Signal             : 77%  
         Radio type         : 802.11ac
         Band               : 5 GHz
         Channel            : 40 
         Basic rates (Mbps) : 6 12 24
    BSSID 2                 : 0a:92:1e:88:6f:09
         Signal             : 41%  
         Band               : 2.4 GHz
         Channel            : 6 

SSID 2 : 
    Network type            : Infrastructure
    Authentication          : Open
    Encryption              : None
    BSSID 1                 : 11:22:33:44:55:66
         Signal             : 20%
         Channel            : 11
`;

describe("wifi parsers", () => {
  it("reads the connected interface", () => {
    const [i] = parseInterfaces(IFACES);
    expect(i).toMatchObject({ name: "Wi-Fi", connected: true, ssid: "Undercover🚫", bssid: "0a:92:1e:88:6f:08", band: "5 GHz", channel: 40, signalPercent: 77, rssi: -46, receiveMbps: 292.5, profile: "Undercover🚫" });
  });
  it("reads a disconnected interface without inventing values", () => {
    const [i] = parseInterfaces("    Name                   : Wi-Fi\n    State                  : disconnected\n");
    expect(i).toMatchObject({ connected: false, ssid: null, signalPercent: null, channel: null });
  });
  it("reads networks with several access points, including hidden SSIDs", () => {
    const n = parseNetworks(NETS);
    expect(n).toHaveLength(2);
    expect(n[0].bss.map((b) => [b.channel, b.signalPercent, b.band])).toEqual([[40, 77, "5 GHz"], [6, 41, "2.4 GHz"]]);
    expect(n[1]).toMatchObject({ ssid: "", authentication: "Open", encryption: "None" });
    expect(n[1].bss[0].channel).toBe(11);
  });
  it("reads saved profile names only", () => {
    expect(parseProfiles("User profiles\n-------------\n    All User Profile     : Undercover🚫\n    All User Profile     : Gate B Court(1)\n    Current User Profile : Home\n")).toEqual(["Undercover🚫", "Gate B Court(1)", "Home"]);
  });
});

describe("nearby network stability", async () => {
  const { mergeScan } = await import("./wifi");
  const net = (ssid: string, bssid: string, signalPercent: number) => ({ ssid, authentication: "WPA2-Personal", encryption: "CCMP", bss: [{ bssid, signalPercent, radioType: null, band: "5 GHz", channel: 36 }] });
  it("keeps a network that misses one scan and smooths its signal", () => {
    const t = 1_000_000;
    mergeScan([net("Home", "aa:01", 80), net("Cafe", "aa:02", 40)], t);
    const second = mergeScan([net("Home", "aa:01", 60)], t + 20_000);
    expect(second.map((n) => n.ssid).sort()).toEqual(["Cafe", "Home"]);
    expect(second.find((n) => n.ssid === "Home")!.bss[0].signalPercent).toBe(72);
    expect(mergeScan([], t + 200_000)).toEqual([]);
  });
});
