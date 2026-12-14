// Generates assets/orbit-mark.svg: a ring "planet" with a tilted orbit ellipse whose back
// half passes behind the ring, and a satellite on the front arc. Geometry is computed so
// the crescent tapers exactly like the source artwork.
import { writeFileSync } from "node:fs";

const C = { x: 124, y: 138 }; // ring centre
const R = 70, RW = 22; // ring radius and stroke width
const E = { x: 121, y: 134, a: 128, b: 31, ai: 117, bi: 25, deg: -29 }; // orbit ellipse (outer + inner)
const rad = (E.deg * Math.PI) / 180;
const rot = (x, y) => ({ x: E.x + x * Math.cos(rad) - y * Math.sin(rad), y: E.y + x * Math.sin(rad) + y * Math.cos(rad) });
const f = (n) => n.toFixed(1);

// Front half is y' > 0 in the ellipse's own frame (the lower edge on screen).
const half = (sign) => {
  const p0 = rot(-E.a, 0), p1 = rot(E.a, 0), q1 = rot(E.ai, 0), q0 = rot(-E.ai, 0);
  const sweepOuter = sign > 0 ? 0 : 1, sweepInner = sign > 0 ? 1 : 0;
  return `M${f(p0.x)} ${f(p0.y)} A${E.a} ${E.b} ${E.deg} 0 ${sweepOuter} ${f(p1.x)} ${f(p1.y)} L${f(q1.x)} ${f(q1.y)} A${E.ai} ${E.bi} ${E.deg} 0 ${sweepInner} ${f(q0.x)} ${f(q0.y)} Z`;
};
// Satellite: on the front arc, where the midline of the crescent crosses the ring on the upper right.
let sat = null;
for (let t = 0; t <= Math.PI; t += 0.001) {
  const p = rot(((E.a + E.ai) / 2) * Math.cos(t), ((E.b + E.bi) / 2) * Math.sin(t));
  const d = Math.hypot(p.x - C.x, p.y - C.y);
  if (p.x > C.x && p.y < C.y && Math.abs(d - R) < 0.6) { sat = p; break; }
}
const front = half(1), back = half(-1);
const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 256 256" fill="none">
  <defs>
    <linearGradient id="ring" x1="0.15" y1="0.9" x2="0.9" y2="0.1">
      <stop offset="0" stop-color="#1fe3ff"/><stop offset="0.45" stop-color="#1aa8ff"/><stop offset="1" stop-color="#2346e8"/>
    </linearGradient>
    <linearGradient id="orbit" x1="0" y1="1" x2="1" y2="0">
      <stop offset="0" stop-color="#2459f0"/><stop offset="0.55" stop-color="#1ab8ff"/><stop offset="1" stop-color="#22e4ff"/>
    </linearGradient>
    <radialGradient id="sat" cx="0.38" cy="0.35" r="0.7">
      <stop offset="0" stop-color="#6ff3ff"/><stop offset="1" stop-color="#1b7cff"/>
    </radialGradient>
    <mask id="ringCut" maskUnits="userSpaceOnUse" x="0" y="0" width="256" height="256">
      <rect width="256" height="256" fill="#fff"/>
      <path d="${front}" fill="#000" stroke="#000" stroke-width="9" stroke-linejoin="round"/>
      <circle cx="${f(sat.x)}" cy="${f(sat.y)}" r="20" fill="#000"/>
    </mask>
    <linearGradient id="fadeBack" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="${C.x + 40}" y2="0">
      <stop offset="0" stop-color="#000" stop-opacity="0"/><stop offset="0.1" stop-color="#000" stop-opacity="0.15"/><stop offset="0.26" stop-color="#000"/>
    </linearGradient>
    <mask id="behind" maskUnits="userSpaceOnUse" x="0" y="0" width="256" height="256">
      <rect width="256" height="256" fill="#fff"/>
      <circle cx="${C.x}" cy="${C.y}" r="${R + RW / 2 + 5}" fill="#000"/>
      <rect x="0" width="${C.x + 40}" height="256" fill="url(#fadeBack)"/>
    </mask>
  </defs>
  <path d="${back}" fill="url(#orbit)" mask="url(#behind)"/>
  <circle cx="${C.x}" cy="${C.y}" r="${R}" stroke="url(#ring)" stroke-width="${RW}" mask="url(#ringCut)"/>
  <path d="${front}" fill="url(#orbit)"/>
  <circle cx="${f(sat.x)}" cy="${f(sat.y)}" r="12.5" fill="url(#sat)"/>
</svg>
`;
writeFileSync(new URL("../assets/orbit-mark.svg", import.meta.url), svg);
console.log("mark generated; satellite at", f(sat.x), f(sat.y));
