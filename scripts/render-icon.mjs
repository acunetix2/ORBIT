// Renders the ORBIT app icon set from assets/orbit-mark.svg:
//   assets/orbit-icon.svg + orbit-icon-1024.png  (mark on a dark rounded tile)
//   public/orbit-icon.png (256, window icon)      public/orbit-mark.svg (favicon)
//   build/icon.png (512) and build/icon.ico (16-256, PNG-compressed entries) for the installer.
import { copyFileSync, readFileSync, writeFileSync } from "node:fs";
import { Resvg } from "@resvg/resvg-js";

const u = (p) => new URL(`../${p}`, import.meta.url);
const mark = readFileSync(u("assets/orbit-mark.svg"), "utf8");
const inner = mark.replace(/^[\s\S]*?<svg[^>]*>/, "").replace(/<\/svg>\s*$/, "");
const icon = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 256 256">
  <defs>
    <radialGradient id="tile" cx="0.45" cy="0.4" r="0.75">
      <stop offset="0" stop-color="#0c1a33"/>
      <stop offset="1" stop-color="#04070f"/>
    </radialGradient>
  </defs>
  <rect x="8" y="8" width="240" height="240" rx="56" fill="url(#tile)" stroke="#16264a" stroke-width="2"/>
  <g fill="none" transform="translate(22 20) scale(0.84)">${inner}</g>
</svg>`;
const render = (svg, size) => new Resvg(svg, { fitTo: { mode: "width", value: size } }).render().asPng();

writeFileSync(u("assets/orbit-icon.svg"), icon);
writeFileSync(u("assets/orbit-icon-1024.png"), render(icon, 1024));
writeFileSync(u("assets/orbit-mark-512.png"), render(mark, 512));
writeFileSync(u("public/orbit-icon.png"), render(icon, 256));
writeFileSync(u("build/icon.png"), render(icon, 512));
copyFileSync(u("assets/orbit-mark.svg"), u("public/orbit-mark.svg"));

// ICO with PNG payloads (supported since Windows Vista).
const sizes = [16, 24, 32, 48, 64, 128, 256];
const pngs = sizes.map((s) => render(icon, s));
const header = Buffer.alloc(6 + 16 * sizes.length);
header.writeUInt16LE(0, 0);
header.writeUInt16LE(1, 2);
header.writeUInt16LE(sizes.length, 4);
let offset = header.length;
sizes.forEach((s, i) => {
  const e = 6 + i * 16;
  header.writeUInt8(s >= 256 ? 0 : s, e);
  header.writeUInt8(s >= 256 ? 0 : s, e + 1);
  header.writeUInt16LE(1, e + 4); // colour planes
  header.writeUInt16LE(32, e + 6); // bits per pixel
  header.writeUInt32LE(pngs[i].length, e + 8);
  header.writeUInt32LE(offset, e + 12);
  offset += pngs[i].length;
});
writeFileSync(u("build/icon.ico"), Buffer.concat([header, ...pngs]));
console.log("icons rendered:", sizes.join(", "));
