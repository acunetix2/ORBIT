// Bundles the Electron main process and preload script with esbuild.
import { copyFileSync, existsSync, mkdirSync } from "node:fs";
import { build, context } from "esbuild";

const watch = process.argv.includes("--watch");
const common = {
  bundle: true,
  platform: "node",
  format: "cjs",
  target: "node22",
  sourcemap: watch ? "inline" : false,
  external: ["electron"],
  logLevel: "info",
};
const entries = [
  { entryPoints: ["electron/main.ts"], outfile: "dist-electron/main.cjs", ...common },
  { entryPoints: ["electron/preload.ts"], outfile: "dist-electron/preload.cjs", ...common },
];
// Offline IP -> country table (scripts/geo-data.mjs), read next to main.cjs at runtime.
mkdirSync("dist-electron", { recursive: true });
if (existsSync("electron/data/ip-country.bin")) copyFileSync("electron/data/ip-country.bin", "dist-electron/ip-country.bin");

if (watch) {
  for (const e of entries) await (await context(e)).watch();
} else {
  await Promise.all(entries.map((e) => build(e)));
}
