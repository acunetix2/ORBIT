// Builds the ORBIT Setup wizard: release/ORBIT-Setup-<version>/ ("ORBIT Setup.exe" + payload) and a zip.
// Needs release/win-unpacked/resources/app.asar (ORBIT itself): `npm run setup` builds everything.
//   --no-zip            skip the zip
//   --shot <dir>        dev: save a PNG of every wizard page into <dir> instead of packaging a zip
// Also writes the in-app update package release/ORBIT-Update-<version>.asar (+ .sha256), and
// release/latest.json for an update feed when ORBIT_UPDATE_BASE_URL (https) says where it will be hosted.
import { build } from "esbuild";
import { createPackage } from "@electron/asar";
import { spawnSync } from "node:child_process";
import { copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { join } from "node:path";

const root = join(import.meta.dirname, "..");
const args = process.argv.slice(2);
const shotDir = args.includes("--shot") ? args[args.indexOf("--shot") + 1] : null;
const { version } = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
const app = join(root, "dist-setup");
const orbitAsar = join(root, "release", "win-unpacked", "resources", "app.asar");
// ORBIT_SETUP_OUT lets a build write elsewhere when the usual folder is in use (e.g. a Setup window is open).
const out = process.env.ORBIT_SETUP_OUT ? join(root, "release", process.env.ORBIT_SETUP_OUT.replace(/[^A-Za-z0-9._-]/g, "")) : join(root, "release", `ORBIT-Setup-${version}`);
const runtime = join(root, "node_modules", "electron", "dist");

if (!existsSync(orbitAsar)) throw new Error("ORBIT's app.asar is missing: run `npm run build && npx electron-builder --win --dir` first (or `npm run setup`).");

// 1. The wizard app.
rmSync(app, { recursive: true, force: true });
const node = { bundle: true, platform: "node", format: "cjs", target: "node22", external: ["electron", "original-fs"], logLevel: "warning" };
await Promise.all([
  build({ ...node, entryPoints: ["electron/setup/main.ts"], outfile: join(app, "main.cjs") }),
  build({ ...node, entryPoints: ["electron/setup/preload.ts"], outfile: join(app, "preload.cjs") }),
  build({
    entryPoints: ["electron/setup/ui/ui.ts"],
    outdir: app,
    bundle: true,
    platform: "browser",
    format: "iife",
    target: "chrome130",
    minify: true,
    loader: { ".woff2": "file", ".woff": "file" },
    assetNames: "fonts/[name]-[hash]",
    logLevel: "warning",
  }),
]);
copyFileSync(join(root, "electron", "setup", "ui", "index.html"), join(app, "index.html"));
copyFileSync(join(root, "assets", "orbit-mark.svg"), join(app, "orbit-mark.svg"));
writeFileSync(join(app, "package.json"), JSON.stringify({ name: "orbit-setup", productName: "ORBIT Setup", version, main: "main.cjs" }, null, 2));

// 2. The Setup folder: stock runtime (unmodified, so Smart App Control allows it) + wizard + payload.
rmSync(out, { recursive: true, force: true });
cpSync(runtime, out, { recursive: true });
renameSync(join(out, "electron.exe"), join(out, "ORBIT Setup.exe"));
rmSync(join(out, "resources", "default_app.asar"), { force: true });
// @electron/asar can leave its output handle open until the process exits; pack elsewhere and copy.
const packed = join(root, "release", "setup-app.asar");
rmSync(packed, { force: true });
await createPackage(app, packed);
copyFileSync(packed, join(out, "resources", "app.asar"));
const payload = join(out, "resources", "payload");
mkdirSync(payload, { recursive: true });
copyFileSync(orbitAsar, join(payload, "app.asar"));
copyFileSync(join(root, "build", "icon.ico"), join(payload, "orbit.ico"));
writeFileSync(join(payload, "version.json"), JSON.stringify({ version }));

// In-app update package: ORBIT's app.asar alone. ORBIT picks it up from Downloads, a chosen file, or a feed.
if (!shotDir) {
  const upd = join(root, "release", `ORBIT-Update-${version}.asar`);
  copyFileSync(orbitAsar, upd);
  const bytes = readFileSync(upd);
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  writeFileSync(`${upd}.sha256`, `${sha256}  ORBIT-Update-${version}.asar\n`);
  console.log(`Update package: ${upd} (${(bytes.length / 1048576).toFixed(1)} MB, sha256 ${sha256.slice(0, 12)}…)`);
  const base = process.env.ORBIT_UPDATE_BASE_URL;
  if (base && /^https:\/\//i.test(base)) {
    const url = new URL(`ORBIT-Update-${version}.asar`, base.endsWith("/") ? base : `${base}/`).href;
    const feed = { version, url, sha256, size: bytes.length, notes: `ORBIT ${version}` };
    writeFileSync(join(root, "release", "latest.json"), JSON.stringify(feed, null, 2) + "\n");
    console.log(`Update feed: ${join(root, "release", "latest.json")}`);
  }
}
writeFileSync(
  join(out, "README.txt"),
  `ORBIT ${version} Setup\r\n\r\nDouble-click "ORBIT Setup.exe" to install ORBIT for your Windows account (no admin rights needed).\r\nUninstall later from Settings > Apps > Installed apps > ORBIT.\r\n`,
);
console.log(`Setup folder: ${out}`);

if (shotDir) {
  mkdirSync(shotDir, { recursive: true });
  for (const page of ["welcome", "privacy", "terms", "declined", "location", "options", "installing", "running", "done"]) {
    spawnSync(join(out, "ORBIT Setup.exe"), [], { env: { ...process.env, ORBIT_SETUP_SHOT: join(shotDir, `setup-${page}.png`), ORBIT_SETUP_PAGE: page }, timeout: 60_000 });
  }
  console.log(`Screenshots: ${shotDir}`);
} else if (!args.includes("--no-zip")) {
  const zip = `${out}.zip`;
  rmSync(zip, { force: true });
  // Fresh files are often still open for an antivirus scan for a few seconds: retry before giving up.
  let ok = false;
  for (let attempt = 1; attempt <= 6 && !ok; attempt++) {
    if (attempt > 1) {
      console.log(`  files still in use (antivirus scan?), retrying zip (${attempt}/6)...`);
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 4000);
      rmSync(zip, { force: true });
    }
    const r = spawnSync("powershell.exe", ["-NoProfile", "-Command", "$ErrorActionPreference = 'Stop'; Compress-Archive -Path $env:SRC -DestinationPath $env:DST -CompressionLevel Optimal"], {
      env: { ...process.env, SRC: out, DST: zip },
      stdio: ["ignore", "ignore", "pipe"],
    });
    ok = r.status === 0;
    if (!ok && attempt === 6) process.stderr.write(r.stderr);
  }
  if (!ok) throw new Error("zip failed");
  console.log(`Zip: ${zip}`);
}

// 3. Single-file installer: the Setup folder wrapped in a self-extracting exe (NSIS, from electron-builder's cache).
//    Unsigned, so Smart App Control blocks it where it's on; elsewhere Windows shows its "unrecognised app" prompt.
if (!shotDir && !args.includes("--no-exe")) {
  const { readdirSync } = await import("node:fs");
  const cache = join(process.env.LOCALAPPDATA ?? "", "electron-builder", "Cache");
  const nsisDir = existsSync(cache) ? readdirSync(cache).filter((d) => d.startsWith("nsis-") && !d.includes("resources")) : [];
  let makensis = null;
  for (const d of nsisDir)
    for (const sub of readdirSync(join(cache, d))) {
      const p = join(cache, d, sub, "makensis.exe");
      if (existsSync(p)) makensis = p;
    }
  if (!makensis) {
    console.warn("makensis not found (run `npm run dist` once to download NSIS); skipped the single-file exe.");
  } else {
    const exe = join(root, "release", `ORBIT-Setup-${version}.exe`);
    // A just-built exe is often held open by an antivirus scan for a while: wait for it.
    for (let attempt = 1; ; attempt++) {
      try {
        rmSync(exe, { force: true });
        break;
      } catch (e) {
        if (attempt >= 30) throw new Error(`${exe} is in use (antivirus scan or a running copy). Close it and run again.`);
        if (attempt === 1) console.log(`  ${exe} is in use; waiting for it to be released...`);
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10_000);
      }
    }
    const r = spawnSync(
      makensis,
      ["-V2", `-DVERSION=${version}`, `-DSRC=${out}`, `-DOUT=${exe}`, `-DICON=${join(root, "build", "icon.ico")}`, join(root, "build", "setup-wrapper.nsi")],
      { stdio: "inherit" },
    );
    if (r.status !== 0) throw new Error(`makensis failed (${r.error?.message ?? r.status})`);
    console.log(`Installer exe: ${exe}`);
  }
}
