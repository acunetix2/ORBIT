// Wi-Fi status, nearby networks and saved profiles. Read through the Native Wifi API (numbers, not
// localized text, so any Windows display language works), with netsh as the fallback.
// Connect/disconnect only happen when the user asks. A saved network's password is read only when
// the user asks to see or share it (wifiKey), and is never logged, stored or exported.
import { ps } from "../platform/powershell";
import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import { rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { invalid, unavailable } from "../lib/errors";
import { locationBlocked, toInterfaces, toNetworks, type RawWlan } from "./wlan";

const NETSH = join(process.env.SystemRoot ?? "C:\\Windows", "System32", "netsh.exe");

function netshRun(args: string[]): Promise<{ text: string; code: number }> {
  return new Promise((resolve, reject) =>
    execFile(NETSH, args, { windowsHide: true, timeout: 15_000, encoding: "buffer", maxBuffer: 4 * 1024 * 1024 }, (err, out, errOut) => {
      const text = Buffer.concat([out ?? Buffer.alloc(0), errOut ?? Buffer.alloc(0)]).toString("utf8");
      const code = err ? Number((err as { code?: number }).code ?? 1) : 0;
      // netsh exits non-zero for "no wireless interface" etc.; the text explains, so return it.
      if (err && !text.trim()) reject(unavailable(err.message));
      else resolve({ text: text.replace(/\r/g, ""), code: Number.isFinite(code) ? code : 1 });
    }),
  );
}
const netsh = async (args: string[]) => (await netshRun(args)).text;

/** Native API reading, or null when the API or the worker isn't available (netsh is used instead). */
async function native(scan: boolean, profiles = false): Promise<RawWlan | null> {
  const [r] = await ps<RawWlan>("wifi_read", { scan, profiles }, 15_000).catch(() => []);
  if (!r || r.err) return null;
  return r;
}

const KV = /^\s*([^:]+?)\s+:\s?(.*)$/;
const num = (v: string | undefined) => {
  const n = v == null ? NaN : parseFloat(v);
  return Number.isFinite(n) ? n : null;
};

export interface WifiInterface {
  name: string;
  description: string | null;
  mac: string | null;
  state: string;
  connected: boolean;
  ssid: string | null;
  bssid: string | null;
  band: string | null;
  channel: number | null;
  radioType: string | null;
  authentication: string | null;
  cipher: string | null;
  receiveMbps: number | null;
  transmitMbps: number | null;
  signalPercent: number | null;
  rssi: number | null;
  profile: string | null;
}

export interface WifiStatus {
  available: boolean;
  reason: string | null;
  interfaces: WifiInterface[];
  observedAt: string;
}

function unavailableReason(text: string): string | null {
  const t = text.toLowerCase();
  if (t.includes("wlansvc") || t.includes("wireless autoconfig service")) return "The Windows WLAN AutoConfig service isn't running.";
  if (t.includes("there is no wireless interface")) return "This PC has no Wi-Fi adapter, or it is turned off.";
  return null;
}

export function parseInterfaces(text: string): WifiInterface[] {
  const out: WifiInterface[] = [];
  let cur: Map<string, string> | null = null;
  const flush = () => {
    if (!cur) return;
    const g = (k: string) => cur!.get(k)?.trim() || null;
    const state = g("state") ?? "unknown";
    out.push({
      name: g("name") ?? "Wi-Fi",
      description: g("description"),
      mac: g("physical address"),
      state,
      connected: state.toLowerCase() === "connected",
      ssid: g("ssid"),
      bssid: g("ap bssid") ?? g("bssid"),
      band: g("band"),
      channel: num(g("channel") ?? undefined),
      radioType: g("radio type"),
      authentication: g("authentication"),
      cipher: g("cipher"),
      receiveMbps: num(g("receive rate (mbps)") ?? undefined),
      transmitMbps: num(g("transmit rate (mbps)") ?? undefined),
      signalPercent: num(g("signal") ?? undefined),
      rssi: num(g("rssi") ?? undefined),
      profile: g("profile"),
    });
  };
  for (const line of text.split("\n")) {
    const m = line.match(KV);
    if (!m) continue;
    const key = m[1].trim().toLowerCase();
    if (key === "name") {
      flush();
      cur = new Map();
    }
    if (cur && !cur.has(key)) cur.set(key, m[2]);
  }
  flush();
  return out;
}

export interface WifiBss {
  bssid: string;
  signalPercent: number | null;
  radioType: string | null;
  band: string | null;
  channel: number | null;
}
export interface WifiNetwork {
  ssid: string;
  authentication: string | null;
  encryption: string | null;
  bss: WifiBss[];
}

export function parseNetworks(text: string): WifiNetwork[] {
  const nets: WifiNetwork[] = [];
  let net: WifiNetwork | null = null;
  let bss: WifiBss | null = null;
  for (const line of text.split("\n")) {
    const ssid = line.match(/^SSID \d+\s*:\s?(.*)$/);
    if (ssid) {
      net = { ssid: ssid[1].trim(), authentication: null, encryption: null, bss: [] };
      nets.push(net);
      bss = null;
      continue;
    }
    const m = line.match(KV);
    if (!m || !net) continue;
    const key = m[1].trim().toLowerCase();
    const val = m[2].trim();
    if (/^bssid \d+$/.test(key)) {
      bss = { bssid: val, signalPercent: null, radioType: null, band: null, channel: null };
      net.bss.push(bss);
    } else if (bss) {
      if (key === "signal") bss.signalPercent = num(val);
      else if (key === "radio type") bss.radioType = val;
      else if (key === "band") bss.band = val;
      else if (key === "channel") bss.channel = num(val);
    } else if (key === "authentication") net.authentication = val;
    else if (key === "encryption") net.encryption = val;
  }
  return nets;
}

export function parseProfiles(text: string): string[] {
  const names: string[] = [];
  for (const line of text.split("\n")) {
    const m = line.match(/^\s*(All User Profile|Current User Profile)\s*:\s?(.*)$/i);
    if (m && m[2].trim()) names.push(m[2].trim());
  }
  return [...new Set(names)];
}

let last: { at: number; status: WifiStatus } | null = null;

export async function status(maxAgeMs = 1500): Promise<WifiStatus> {
  if (last && Date.now() - last.at < maxAgeMs) return last.status;
  const api = await native(false);
  if (api) {
    const interfaces = toInterfaces(api);
    const st: WifiStatus = { available: interfaces.length > 0, reason: interfaces.length ? null : "This PC has no Wi-Fi adapter, or it is turned off.", interfaces, observedAt: new Date().toISOString() };
    last = { at: Date.now(), status: st };
    return st;
  }
  const text = await netsh(["wlan", "show", "interfaces"]);
  const reason = unavailableReason(text);
  const interfaces = reason ? [] : parseInterfaces(text);
  const st: WifiStatus = {
    available: !reason && interfaces.length > 0,
    reason: reason ?? (interfaces.length ? null : "No Wi-Fi adapter was found."),
    interfaces,
    observedAt: new Date().toISOString(),
  };
  last = { at: Date.now(), status: st };
  return st;
}

// Windows' scan list flickers: an access point often misses one read and returns on the next.
// ORBIT remembers each one for two minutes and smooths its signal, so the list stays steady.
const KEEP_MS = 120_000;
const seenBss = new Map<string, { net: Omit<WifiNetwork, "bss">; bss: WifiBss; at: number }>();

export function mergeScan(fresh: WifiNetwork[], now = Date.now()): WifiNetwork[] {
  for (const n of fresh) {
    for (const b of n.bss) {
      const prev = seenBss.get(b.bssid);
      const sig = b.signalPercent != null && prev?.bss.signalPercent != null ? Math.round(prev.bss.signalPercent * 0.6 + b.signalPercent * 0.4) : b.signalPercent;
      seenBss.set(b.bssid, { net: { ssid: n.ssid, authentication: n.authentication, encryption: n.encryption }, bss: { ...b, signalPercent: sig }, at: now });
    }
  }
  const bySsid = new Map<string, WifiNetwork & { lastSeenSecs?: number }>();
  for (const [id, e] of seenBss) {
    if (now - e.at > KEEP_MS) {
      seenBss.delete(id);
      continue;
    }
    const key = e.net.ssid || `hidden:${id}`;
    const n = bySsid.get(key) ?? { ...e.net, bss: [] };
    n.bss.push(e.bss);
    bySsid.set(key, n);
  }
  return [...bySsid.values()];
}

let lastScan = 0;

export async function networks(): Promise<{ networks: WifiNetwork[]; locationRequired: boolean; reason: string | null; observedAt: string }> {
  // While connected, Windows rarely rescans by itself, so its list shrinks to the current network.
  // Request a scan (at most every 25 s) and give the adapter a moment to collect beacons.
  if (Date.now() - lastScan > 25_000) {
    lastScan = Date.now();
    const [r] = await ps<{ scanned: number }>("wifi_scan", undefined, 10_000).catch(() => []);
    if (r && r.scanned > 0) await new Promise((res) => setTimeout(res, 3500));
  }
  const api = await native(true);
  if (api) {
    const blocked = locationBlocked(api);
    return { networks: mergeScan(toNetworks(api)), locationRequired: blocked, reason: api.ifs?.length ? null : "This PC has no Wi-Fi adapter, or it is turned off.", observedAt: new Date().toISOString() };
  }
  const text = await netsh(["wlan", "show", "networks", "mode=bssid"]);
  // Windows 11 24H2+ only lists nearby networks to apps when Location is allowed.
  const locationRequired = /location/i.test(text) && !/^SSID \d+/m.test(text);
  return { networks: mergeScan(parseNetworks(text)), locationRequired, reason: unavailableReason(text), observedAt: new Date().toISOString() };
}

export async function profiles(): Promise<string[]> {
  const api = await native(false, true);
  if (api?.profiles) return [...new Set(api.profiles)];
  return parseProfiles(await netsh(["wlan", "show", "profiles"]));
}

export async function connect(profile: string) {
  const saved = await profiles();
  if (!saved.includes(profile)) throw invalid("Only networks saved on this PC can be connected from ORBIT. Use Windows' Wi-Fi settings for new networks.");
  // The exit code, not the (localized) message, says whether Windows accepted the request.
  const { text: out, code } = await netshRun(["wlan", "connect", `name=${profile}`]);
  if (code !== 0) throw unavailable(out.trim() || "Windows didn't accept the connection request.");
  last = null;
}

export async function disconnect(iface?: string) {
  const st = await status(0);
  const target = iface ? st.interfaces.find((i) => i.name === iface) : st.interfaces.find((i) => i.connected);
  if (!target) throw invalid("No connected Wi-Fi adapter.");
  const { text: out, code } = await netshRun(["wlan", "disconnect", `interface=${target.name}`]);
  if (code !== 0) throw unavailable(out.trim() || "Windows didn't accept the disconnect request.");
  last = null;
}

// ------------------------------------------------------------ in-memory signal history (1 hour)
export interface WifiSample {
  t: number;
  ssid: string | null;
  signal: number | null;
  rssi: number | null;
  rx: number | null;
  tx: number | null;
}
const history: WifiSample[] = [];

/** Called by the sampler every few seconds; returns the delay until the next sample. */
export async function sample(): Promise<number> {
  const st = await status(0);
  if (!st.available) return 60_000;
  const i = st.interfaces.find((x) => x.connected) ?? null;
  history.push({ t: Date.now(), ssid: i?.ssid ?? null, signal: i?.signalPercent ?? null, rssi: i?.rssi ?? null, rx: i?.receiveMbps ?? null, tx: i?.transmitMbps ?? null });
  while (history.length > 720) history.shift();
  return 5_000;
}

export const historySamples = () => history.slice();

// ------------------------------------------------------------ passwords and QR codes
export interface WifiKey {
  profile: string;
  ssid: string;
  authentication: string | null;
  open: boolean;
  /** null for open networks, or when Windows didn't return the key. */
  password: string | null;
  /** Standard Wi-Fi QR text (WIFI:T:..;S:..;P:..;;), or null for enterprise networks. */
  qr: string | null;
}

const qrEscape = (v: string) => v.replace(/([\\;,:"])/g, "\\$1");

export function buildWifiQr(ssid: string, password: string | null, auth: string | null, hidden = false): string | null {
  if (auth && /enterprise|802\.1x/i.test(auth)) return null;
  const t = !password ? "nopass" : /wpa3/i.test(auth ?? "") && !/wpa2/i.test(auth ?? "") ? "SAE" : "WPA";
  return `WIFI:T:${t};S:${qrEscape(ssid)};${password ? `P:${qrEscape(password)};` : ""}${hidden ? "H:true;" : ""};`;
}

/** Parse "netsh wlan show profile name=X key=clear". */
export function parseKey(profile: string, text: string): WifiKey {
  let ssid = profile;
  let auth: string | null = null;
  let password: string | null = null;
  let keyPresent: boolean | null = null;
  for (const line of text.split("\n")) {
    const m = KV.exec(line);
    if (!m) continue;
    const k = m[1].trim().toLowerCase();
    const v = m[2].trim();
    if (k === "ssid name") ssid = v.replace(/^"|"$/g, "") || ssid;
    else if (k === "authentication" && !auth) auth = v;
    else if (k === "key content") password = v;
    else if (k === "security key") keyPresent = !/absent/i.test(v);
  }
  const open = keyPresent === false || /^open$/i.test(auth ?? "");
  return { profile, ssid, authentication: auth, open, password: open ? null : password, qr: buildWifiQr(ssid, open ? null : password, auth) };
}

export async function wifiKey(profile: string): Promise<WifiKey> {
  const saved = await profiles();
  if (!saved.includes(profile)) throw invalid("That network isn't saved on this PC.");
  return parseKey(profile, await netsh(["wlan", "show", "profile", `name=${profile}`, "key=clear"]));
}

export interface WifiQr {
  ssid: string;
  type: "WPA" | "SAE" | "nopass" | "WEP";
  password: string | null;
  hidden: boolean;
}

/** Parse a "WIFI:" QR payload (the format phones and routers print). Returns null if it isn't one. */
export function parseWifiQr(text: string): WifiQr | null {
  if (typeof text !== "string" || !/^WIFI:/i.test(text.trim()) || text.length > 512) return null;
  const body = text.trim().slice(5);
  const fields: Record<string, string> = {};
  let key = "";
  let val = "";
  let inKey = true;
  for (let i = 0; i < body.length; i++) {
    const ch = body[i];
    if (!inKey && ch === "\\" && i + 1 < body.length) {
      val += body[++i];
    } else if (inKey && ch === ":") {
      inKey = false;
    } else if (ch === ";" ) {
      if (key) fields[key.toUpperCase()] = val;
      key = "";
      val = "";
      inKey = true;
    } else if (inKey) key += ch;
    else val += ch;
  }
  const ssid = (fields.S ?? "").replace(/^"(.*)"$/, "$1");
  if (!ssid || Buffer.byteLength(ssid, "utf8") > 32) return null;
  const t = (fields.T ?? "nopass").toUpperCase();
  const type = t === "WPA" || t === "WPA2" ? "WPA" : t === "SAE" || t === "WPA3" ? "SAE" : t === "WEP" ? "WEP" : "nopass";
  const password = type === "nopass" ? null : (fields.P ?? "").replace(/^"(.*)"$/, "$1");
  return { ssid, type, password, hidden: /^true$/i.test(fields.H ?? "") };
}

const xml = (v: string) => v.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;");

export function profileXml(q: WifiQr): string {
  const auth = q.type === "SAE" ? "WPA3SAE" : q.type === "WPA" ? "WPA2PSK" : "open";
  const security =
    q.type === "nopass"
      ? "<authEncryption><authentication>open</authentication><encryption>none</encryption><useOneX>false</useOneX></authEncryption>"
      : `<authEncryption><authentication>${auth}</authentication><encryption>AES</encryption><useOneX>false</useOneX></authEncryption>` +
        `<sharedKey><keyType>passPhrase</keyType><protected>false</protected><keyMaterial>${xml(q.password ?? "")}</keyMaterial></sharedKey>`;
  return `<?xml version="1.0"?>
<WLANProfile xmlns="http://www.microsoft.com/networking/WLAN/profile/v1">
  <name>${xml(q.ssid)}</name>
  <SSIDConfig><SSID><name>${xml(q.ssid)}</name></SSID><nonBroadcast>${q.hidden}</nonBroadcast></SSIDConfig>
  <connectionType>ESS</connectionType>
  <connectionMode>manual</connectionMode>
  <MSM><security>${security}</security></MSM>
</WLANProfile>`;
}

/**
 * Save a network from a scanned QR code for the current user and connect to it. The profile XML
 * holds the password, so it is written to a private temp file and deleted straight after netsh reads it.
 */
export async function addFromQr(text: string): Promise<{ ssid: string; connected: boolean; message: string }> {
  const q = parseWifiQr(text);
  if (!q) throw invalid("That QR code isn't a Wi-Fi network code.");
  return addAndConnect(q);
}

/**
 * Join a network that isn't saved yet: the password the user typed (or none for an open network).
 * The security type comes from Windows' own scan of that network, not from the renderer.
 */
export async function connectNew(ssid: string, password: string | null): Promise<{ ssid: string; connected: boolean; message: string }> {
  if (typeof ssid !== "string" || !ssid || Buffer.byteLength(ssid, "utf8") > 32) throw invalid("Pick a network from the list.");
  const { networks: nets } = await networks();
  const n = nets.find((x) => x.ssid === ssid);
  if (!n) throw invalid(`${ssid} isn't in range any more. Refresh the list and try again.`);
  const auth = (n.authentication ?? "").toLowerCase();
  if (/enterprise|802\.1x/.test(auth)) throw invalid(`${ssid} uses a work or school sign-in (802.1X). Connect from Windows' Wi-Fi settings.`);
  const type: WifiQr["type"] = /open/.test(auth) ? "nopass" : /wpa3/.test(auth) && !/wpa2/.test(auth) ? "SAE" : /wep/.test(auth) ? "WEP" : "WPA";
  return addAndConnect({ ssid, type, password: type === "nopass" ? null : password, hidden: false });
}

async function addAndConnect(q: WifiQr): Promise<{ ssid: string; connected: boolean; message: string }> {
  if (q.type === "WEP") throw invalid("This network uses WEP, which is insecure and not supported by ORBIT. Ask the owner to switch it to WPA2 or WPA3.");
  if (q.type !== "nopass" && !/^(.{8,63}|[0-9a-fA-F]{64})$/.test(q.password ?? "")) throw invalid("The password must be 8 to 63 characters.");
  if (/[\u0000-\u001f]/.test(q.ssid + (q.password ?? ""))) throw invalid("The network name or password contains control characters.");
  const file = join(tmpdir(), `orbit-wlan-${randomBytes(8).toString("hex")}.xml`);
  try {
    await writeFile(file, profileXml(q), { encoding: "utf8", mode: 0o600 });
    const { text: out, code } = await netshRun(["wlan", "add", "profile", `filename=${file}`, "user=current"]);
    if (code !== 0) throw unavailable(out.trim().split("\n")[0] || "Windows didn't accept the network profile.");
  } finally {
    await rm(file, { force: true });
  }
  const { text: conn, code: connCode } = await netshRun(["wlan", "connect", `name=${q.ssid}`]);
  last = null;
  const ok = connCode === 0;
  return { ssid: q.ssid, connected: ok, message: ok ? `Saved ${q.ssid} and asked Windows to connect.` : `Saved ${q.ssid}. Windows didn't connect right away: ${conn.trim().split("\n")[0]}` };
}
