import { describe, expect, it } from "vitest";
import { adapterRates } from "./perf";
import { bandOf, fromFrequency, locationBlocked, toInterfaces, toNetworks, type RawWlan } from "./wlan";

// Shape returned by the wifi_read script on a real connected PC (values from a test machine).
const RAW: RawWlan = {
  err: 0,
  scanErr: 0,
  ifs: [{ name: "Wi-Fi", mac: "40-74-E0-4C-56-AD", desc: "Intel(R) Dual Band Wireless-AC 8265", st: 1, ssid: "Home", bssid: "8c:44:bb:3d:16:35", prof: "Home", phy: 7, q: 86, rx: 300000, tx: 162000, auth: 7, ciph: 4, ch: 10, rssi: -51 }],
  bss: [
    { ssid: "Home", bssid: "8c:44:bb:3d:16:35", phy: 7, q: 86, rssi: -51, f: 2457000 },
    { ssid: "Home", bssid: "8c:44:bb:3d:16:36", phy: 8, q: 60, rssi: -70, f: 5200000 },
    { ssid: "Cafe", bssid: "00:11:22:33:44:55", phy: 10, q: 40, rssi: -80, f: 5975000 },
  ],
  nets: [
    { ssid: "Home", q: 86, sec: true, auth: 7, ciph: 4 },
    { ssid: "Home", q: 100, sec: true, auth: 7, ciph: 4 },
    { ssid: "Cafe", q: 40, sec: true, auth: 9, ciph: 4 },
  ],
  profiles: ["Home"],
};

describe("toInterfaces", () => {
  it("maps API numbers to the same labels netsh shows", () => {
    const [i] = toInterfaces(RAW);
    expect(i).toMatchObject({
      name: "Wi-Fi",
      mac: "40:74:e0:4c:56:ad",
      state: "connected",
      connected: true,
      ssid: "Home",
      band: "2.4 GHz",
      channel: 10,
      radioType: "802.11n",
      authentication: "WPA2-Personal",
      cipher: "CCMP",
      receiveMbps: 300,
      transmitMbps: 162,
      signalPercent: 86,
      rssi: -51,
    });
  });

  it("clears connection fields when disconnected", () => {
    const [i] = toInterfaces({ ...RAW, ifs: [{ ...RAW.ifs![0], st: 4 }] });
    expect(i.state).toBe("disconnected");
    expect(i.connected).toBe(false);
    expect(i.ssid).toBeNull();
  });
});

describe("toNetworks", () => {
  it("groups access points by network and dedupes", () => {
    const n = toNetworks(RAW);
    expect(n.map((x) => x.ssid)).toEqual(["Home", "Cafe"]);
    expect(n[0].bss.map((b) => b.band)).toEqual(["2.4 GHz", "5 GHz"]);
    expect(n[1]).toMatchObject({ authentication: "WPA3-Personal", bss: [{ band: "6 GHz", channel: 5, radioType: "802.11ax" }] });
  });

  it("keeps networks even when Windows hides access points", () => {
    expect(toNetworks({ ...RAW, bss: [] })[0].bss).toEqual([]);
  });
});

describe("frequency and band", () => {
  it("converts frequencies", () => {
    expect(fromFrequency(2412000)).toEqual({ band: "2.4 GHz", channel: 1 });
    expect(fromFrequency(2484000)).toEqual({ band: "2.4 GHz", channel: 14 });
    expect(fromFrequency(5180000)).toEqual({ band: "5 GHz", channel: 36 });
  });
  it("won't guess the band of a Wi-Fi 6E link from its channel alone", () => {
    expect(bandOf(37, 10, null)).toBeNull();
    expect(bandOf(36, 8, null)).toBe("5 GHz");
  });
  it("detects the Location block", () => {
    expect(locationBlocked({ ...RAW, scanErr: 5 })).toBe(true);
  });
});

describe("adapterRates", () => {
  const ad = (rx: number, tx: number) => ({ id: "a", n: "Wi-Fi", d: "Intel", k: "Wireless80211", sp: 300_000_000, rx, tx });
  it("computes per-adapter rates from cumulative counters", () => {
    expect(adapterRates({ ads: [ad(3000, 1500)] }, { ads: [ad(1000, 500)] }, 2)[0]).toMatchObject({ rxBps: 1000, txBps: 500, linkBps: 300_000_000, name: "Wi-Fi" });
  });
  it("gives no rate for a new or reset adapter", () => {
    expect(adapterRates({ ads: [ad(10, 10)] }, null, 1)[0].rxBps).toBeNull();
    expect(adapterRates({ ads: [ad(10, 10)] }, { ads: [ad(500, 500)] }, 1)[0].rxBps).toBeNull();
  });
});
