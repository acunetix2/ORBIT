// Phone companion: a small read-only web page on the local network, so a phone on the same
// Wi-Fi can see this PC's vitals. Off by default. Paired with a random token carried in the QR
// code (in the URL #fragment, so it's never sent in a request line or logged). Answers only
// private-network addresses, only GET, no actions of any kind. Windows Firewall decides whether
// other devices may connect (ORBIT never changes firewall rules).
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import http from "node:http";
import os from "node:os";
import { join } from "node:path";
import { Notification } from "electron";
import type { Db } from "../db/database";
import { recordActivity } from "../db/repo";
import { invalid } from "../lib/errors";
import * as battery from "./battery";
import * as health from "./health";
import * as perf from "./perf";
import * as programs from "./programs";
import * as system from "./system";

export const BASE_PORT = 47800;

/** RFC 1918, link-local and loopback IPv4 (also as IPv4-mapped IPv6), plus IPv6 loopback / ULA / link-local. */
export function isPrivateAddress(addr: string | undefined): boolean {
  if (!addr) return false;
  const a = addr.replace(/^::ffff:/i, "");
  const m = /^(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(a);
  if (m) {
    const [x, y] = [Number(m[1]), Number(m[2])];
    return x === 10 || x === 127 || (x === 172 && y >= 16 && y <= 31) || (x === 192 && y === 168) || (x === 169 && y === 254);
  }
  const l = a.toLowerCase();
  return l === "::1" || /^f[cd][0-9a-f]{2}:/.test(l) || /^fe[89ab][0-9a-f]:/.test(l);
}

/** The first private IPv4 address of an active adapter (where phones on the same Wi-Fi can reach this PC). */
export function lanAddress(ifaces = os.networkInterfaces()): string | null {
  const all = Object.entries(ifaces).flatMap(([name, list]) => (list ?? []).map((i) => ({ name, ...i })));
  const ok = all.filter((i) => i.family === "IPv4" && !i.internal && isPrivateAddress(i.address) && !i.address.startsWith("169.254."));
  // Prefer Wi-Fi / Ethernet over virtual adapters (Hyper-V, WSL, VPN, Docker).
  const virtual = /vethernet|virtual|vmware|vbox|wsl|docker|hyper-v|loopback|tailscale|zerotier|vpn/i;
  return (ok.find((i) => !virtual.test(i.name)) ?? ok[0])?.address ?? null;
}

export function tokenMatches(given: string | undefined, expected: string): boolean {
  if (!given || !expected) return false;
  const a = createHash("sha256").update(given).digest();
  const b = createHash("sha256").update(expected).digest();
  return timingSafeEqual(a, b);
}

// ---------------------------------------------------------------- state

interface Device {
  id: string;
  ip: string;
  agent: string;
  firstSeen: string;
  lastSeen: string;
}
interface Saved {
  token: string;
  devices: Device[];
}

let file = "";
let saved: Saved = { token: "", devices: [] };
let server: http.Server | null = null;
let url: string | null = null;
let ctxDb: Db | null = null;
const failures = new Map<string, { n: number; until: number }>();

function loadSaved(dataDir: string) {
  file = join(dataDir, "companion.json");
  try {
    if (existsSync(file)) saved = { token: "", devices: [], ...(JSON.parse(readFileSync(file, "utf8")) as Partial<Saved>) };
  } catch {
    saved = { token: "", devices: [] };
  }
  if (!/^[A-Za-z0-9_-]{32,}$/.test(saved.token)) {
    saved.token = randomBytes(24).toString("base64url");
    persist();
  }
}
const persist = () => {
  try {
    writeFileSync(file, JSON.stringify(saved), "utf8");
  } catch {
    /* keep running with the in-memory copy */
  }
};

export function status() {
  return {
    running: !!server,
    url: server && url ? url : null,
    pairUrl: server && url ? `${url}/#t=${saved.token}` : null,
    devices: saved.devices.map(({ id, agent, firstSeen, lastSeen }) => ({ id, agent: describeAgent(agent), firstSeen, lastSeen })),
  };
}

export function describeAgent(ua: string): string {
  const os = /iPhone|iPad/.test(ua) ? "iPhone/iPad" : /Android/.test(ua) ? "Android" : /Windows/.test(ua) ? "Windows" : /Mac OS/.test(ua) ? "Mac" : /Linux/.test(ua) ? "Linux" : "Device";
  const br = /Edg\//.test(ua) ? "Edge" : /CriOS|Chrome\//.test(ua) ? "Chrome" : /FxiOS|Firefox\//.test(ua) ? "Firefox" : /Safari\//.test(ua) ? "Safari" : "browser";
  return `${os} · ${br}`;
}

// ---------------------------------------------------------------- data

async function vitals() {
  const [snap, disks, bat, rep, progs] = await Promise.allSettled([system.snapshot(), system.disks(), battery.status(), ctxDb ? health.report(ctxDb) : Promise.reject(new Error("no db")), programs.list()]);
  const v = <T>(r: PromiseSettledResult<T>) => (r.status === "fulfilled" ? r.value : null);
  const s = v(snap);
  const b = v(bat)?.batteries[0];
  const hist = perf.history().slice(-60);
  const last = perf.latest();
  return {
    at: new Date().toISOString(),
    pc: os.hostname(),
    os: s?.osName ?? null,
    uptimeSecs: Math.floor(os.uptime()),
    cpu: s?.cpuPercent ?? null,
    cpuHistory: hist.map((h) => Math.round(h.cpu ?? 0)),
    memUsed: os.totalmem() - os.freemem(),
    memTotal: os.totalmem(),
    rx: last?.rxBps ?? null,
    tx: last?.txBps ?? null,
    disks: (v(disks) ?? []).map((d) => ({ id: d.id, free: d.freeBytes, size: d.sizeBytes })),
    battery: b ? { percent: b.percent, state: b.state } : null,
    health: v(rep) ? { score: v(rep)!.score, grade: v(rep)!.grade } : null,
    top: (v(progs)?.groups ?? [])
      .filter((g) => g.kind !== "windows" || (g.cpuPercent ?? 0) >= 5)
      .sort((x, y) => (y.cpuPercent ?? 0) - (x.cpuPercent ?? 0) || y.memoryBytes - x.memoryBytes)
      .slice(0, 5)
      .map((g) => ({ name: g.name, cpu: Math.round((g.cpuPercent ?? 0) * 10) / 10, mem: g.memoryBytes })),
  };
}

// ---------------------------------------------------------------- server

function send(res: http.ServerResponse, code: number, body: string, type: string, extra: Record<string, string> = {}) {
  res.writeHead(code, {
    "content-type": type,
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
    "referrer-policy": "no-referrer",
    "x-frame-options": "DENY",
    "cross-origin-resource-policy": "same-origin",
    ...extra,
  });
  res.end(body);
}

function noteDevice(ip: string, agent: string) {
  const id = createHash("sha256").update(`${ip}|${agent}`).digest("hex").slice(0, 12);
  const ts = new Date().toISOString();
  const d = saved.devices.find((x) => x.id === id);
  if (d) {
    d.lastSeen = ts;
    return;
  }
  saved.devices.unshift({ id, ip, agent: agent.slice(0, 300), firstSeen: ts, lastSeen: ts });
  saved.devices = saved.devices.slice(0, 20);
  persist();
  const name = describeAgent(agent);
  if (ctxDb) recordActivity(ctxDb, { module: "companion", kind: "companion_device", severity: "notice", title: `New device viewing ORBIT: ${name}`, detail: `From ${ip}` });
  if (Notification.isSupported()) new Notification({ title: "ORBIT companion", body: `${name} connected (view only).` }).show();
}

async function handle(req: http.IncomingMessage, res: http.ServerResponse) {
  const ip = (req.socket.remoteAddress ?? "").replace(/^::ffff:/i, "");
  if (!isPrivateAddress(ip)) return send(res, 403, "Forbidden", "text/plain");
  if (req.method !== "GET") return send(res, 405, "Method not allowed", "text/plain", { allow: "GET" });
  const path = (req.url ?? "/").split("?")[0];
  if (path === "/" || path === "/index.html") {
    const nonce = randomBytes(16).toString("base64");
    return send(res, 200, PAGE.replace(/__NONCE__/g, nonce), "text/html; charset=utf-8", {
      "content-security-policy": `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; connect-src 'self'; img-src data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
    });
  }
  if (path === "/api/vitals") {
    const f = failures.get(ip);
    if (f && f.until > Date.now()) return send(res, 429, JSON.stringify({ error: "Too many attempts. Try again later." }), "application/json");
    const token = /^Bearer\s+(\S+)$/i.exec(req.headers.authorization ?? "")?.[1];
    if (!tokenMatches(token, saved.token)) {
      const n = (f && f.until > Date.now() - 600_000 ? f.n : 0) + 1;
      failures.set(ip, { n, until: n >= 10 ? Date.now() + 600_000 : 0 });
      return send(res, 401, JSON.stringify({ error: "Not paired. Scan the QR code in ORBIT again." }), "application/json");
    }
    failures.delete(ip);
    noteDevice(ip, String(req.headers["user-agent"] ?? ""));
    return send(res, 200, JSON.stringify(await vitals()), "application/json");
  }
  return send(res, 404, "Not found", "text/plain");
}

export async function start(db: Db, dataDir: string): Promise<ReturnType<typeof status>> {
  ctxDb = db;
  loadSaved(dataDir);
  if (server) return status();
  const ip = lanAddress();
  if (!ip) throw invalid("Connect to Wi-Fi or a local network first.");
  for (let port = BASE_PORT; port < BASE_PORT + 6; port++) {
    const s = http.createServer((req, res) => void handle(req, res).catch(() => send(res, 500, "Error", "text/plain")));
    s.headersTimeout = 10_000;
    s.requestTimeout = 15_000;
    s.maxHeadersCount = 40;
    const ok = await new Promise<boolean>((resolve) => {
      s.once("error", () => resolve(false));
      s.listen(port, ip, () => resolve(true));
    });
    if (ok) {
      server = s;
      url = `http://${ip}:${port}`;
      return status();
    }
    s.close();
  }
  throw invalid("No free port for the companion.");
}

export function stop() {
  server?.close();
  server?.closeAllConnections?.();
  server = null;
  url = null;
}

/** New pairing code: every phone paired before must scan again. */
export function rotate(db: Db, dataDir: string) {
  if (!file) loadSaved(dataDir);
  saved = { token: randomBytes(24).toString("base64url"), devices: [] };
  persist();
  recordActivity(db, { module: "companion", kind: "companion_rotate", severity: "notice", title: "Companion pairing reset: all phones disconnected" });
  return status();
}

// ---------------------------------------------------------------- the phone page

const PAGE = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="theme-color" content="#070b09"><title>ORBIT</title><style nonce="__NONCE__">
:root{color-scheme:dark;--bg:#070b09;--panel:#0f1512;--line:#1f2a24;--fg:#e8efe9;--muted:#8a9a90;--accent:#34d399;--warn:#f59e0b;--bad:#f43f5e}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--fg);font:15px/1.4 system-ui,-apple-system,Segoe UI,Roboto,sans-serif;padding:max(16px,env(safe-area-inset-top)) 14px 24px}
h1{font-size:20px;margin:0}.sub{color:var(--muted);font-size:13px}.top{display:flex;justify-content:space-between;align-items:center;margin-bottom:14px}
.grid{display:grid;grid-template-columns:1fr 1fr;gap:10px}.card{background:var(--panel);border:1px solid var(--line);border-radius:14px;padding:12px}
.wide{grid-column:1/-1}.k{color:var(--muted);font-size:12px;text-transform:uppercase;letter-spacing:.06em}.v{font-size:26px;font-weight:650;margin-top:2px;font-variant-numeric:tabular-nums}
.bar{height:6px;border-radius:3px;background:#1a231e;margin-top:8px;overflow:hidden}.bar i{display:block;height:100%;background:var(--accent);border-radius:3px}
.row{display:flex;justify-content:space-between;padding:6px 0;border-top:1px solid var(--line);font-size:14px}.row:first-of-type{border-top:0}
svg{width:100%;height:56px;display:block;margin-top:6px}.dot{width:8px;height:8px;border-radius:50%;background:var(--accent);display:inline-block;margin-right:6px}
.err{color:var(--bad);text-align:center;margin-top:40px}.ro{font-size:11px;color:var(--muted);text-align:center;margin-top:16px}
</style></head><body><div class="top"><div><h1 id="pc">ORBIT</h1><div class="sub" id="os"></div></div><div class="sub"><span class="dot" id="live"></span><span id="ago">…</span></div></div>
<div id="app" class="grid"></div><div class="ro">View only</div>
<script nonce="__NONCE__">
(function(){
var h=location.hash.match(/t=([A-Za-z0-9_-]+)/);if(h){try{localStorage.setItem('orbit.t',h[1])}catch(e){}history.replaceState(null,'',location.pathname)}
var t=null;try{t=localStorage.getItem('orbit.t')}catch(e){}if(h)t=h[1];
var app=document.getElementById('app');
function el(tag,cls,txt){var e=document.createElement(tag);if(cls)e.className=cls;if(txt!=null)e.textContent=txt;return e}
function fb(b){if(b==null)return'–';var u=['B','KB','MB','GB','TB'],i=0;while(b>=1024&&i<4){b/=1024;i++}return b.toFixed(i>2?1:0)+' '+u[i]}
function rate(b){return b==null?'–':fb(b*8).replace('B','b')+'/s'}
function card(k,v,pct,wide){var c=el('div','card'+(wide?' wide':''));c.appendChild(el('div','k',k));c.appendChild(el('div','v',v));if(pct!=null){var b=el('div','bar'),i=el('i');i.style.width=Math.max(0,Math.min(100,pct))+'%';if(pct>90)i.style.background='var(--bad)';else if(pct>75)i.style.background='var(--warn)';b.appendChild(i);c.appendChild(b)}return c}
function spark(vals){var ns='http://www.w3.org/2000/svg',s=document.createElementNS(ns,'svg');s.setAttribute('viewBox','0 0 100 40');s.setAttribute('preserveAspectRatio','none');if(vals.length>1){var d=vals.map(function(v,i){return(i?'L':'M')+(i/(vals.length-1)*100).toFixed(1)+' '+(40-v/100*38).toFixed(1)}).join(' ');var p=document.createElementNS(ns,'path');p.setAttribute('d',d+' L100 40 L0 40Z');p.setAttribute('fill','rgba(52,211,153,.15)');s.appendChild(p);var l=document.createElementNS(ns,'path');l.setAttribute('d',d);l.setAttribute('fill','none');l.setAttribute('stroke','#34d399');l.setAttribute('stroke-width','1.5');l.setAttribute('vector-effect','non-scaling-stroke');s.appendChild(l)}return s}
function render(d){document.getElementById('pc').textContent=d.pc;document.getElementById('os').textContent=(d.os||'')+' · up '+Math.floor(d.uptimeSecs/86400)+'d '+Math.floor(d.uptimeSecs%86400/3600)+'h';
app.textContent='';var c=card('CPU',d.cpu==null?'–':Math.round(d.cpu)+'%',d.cpu,true);c.appendChild(spark(d.cpuHistory||[]));app.appendChild(c);
var mp=d.memUsed/d.memTotal*100;app.appendChild(card('Memory',Math.round(mp)+'%',mp));
if(d.health)app.appendChild(card('Health',d.health.score+'',null));else if(d.battery)app.appendChild(card('Battery',(d.battery.percent??'–')+'%',d.battery.percent));
if(d.health&&d.battery)app.appendChild(card('Battery',(d.battery.percent??'–')+'% · '+d.battery.state,d.battery.percent,true));
var n=card('Network','↓ '+rate(d.rx),null);n.appendChild(el('div','sub','↑ '+rate(d.tx)));app.appendChild(n);
(d.disks||[]).forEach(function(x){app.appendChild(card('Drive '+x.id,fb(x.free)+' free',(1-x.free/x.size)*100))});
if(d.top&&d.top.length){var tc=el('div','card wide');tc.appendChild(el('div','k','Busiest apps'));d.top.forEach(function(a){var r=el('div','row');r.appendChild(el('span',null,a.name));r.appendChild(el('span','sub',a.cpu+'% · '+fb(a.mem)));tc.appendChild(r)});app.appendChild(tc)}}
var last=0;function tick(){if(!t){app.textContent='';app.appendChild(el('div','err wide','Scan the QR code in ORBIT to pair this phone.'));return}
fetch('/api/vitals',{headers:{Authorization:'Bearer '+t},cache:'no-store'}).then(function(r){if(r.status===401){try{localStorage.removeItem('orbit.t')}catch(e){}t=null;throw new Error('unpaired')}return r.json()}).then(function(d){last=Date.now();render(d)}).catch(function(e){if(e.message==='unpaired')tick()}).finally(function(){if(t)setTimeout(tick,3000)})}
setInterval(function(){var s=Math.round((Date.now()-last)/1000);document.getElementById('ago').textContent=last?(s<5?'live':s+'s ago'):'…';document.getElementById('live').style.background=last&&s<10?'#34d399':'#8a9a90'},1000);
tick()})();
</script></body></html>`;
