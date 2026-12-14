// Colours for the desktop waves: presets and the user's own two colours, spread across the screen.
/** Which screen edge the desktop waves sit on. */
export type WaveEdge = "bottom" | "top" | "left" | "right";
export const parseEdge = (v: unknown): WaveEdge => (v === "top" || v === "left" || v === "right" ? v : "bottom");

export type WavePreset = "orbit" | "rainbow" | "fire" | "ice" | "neon" | "sunset" | "white" | "custom";
export interface WaveStyle {
  preset: WavePreset;
  c1: string;
  c2: string;
  opacity: number;
}
export const DEFAULT_WAVES: WaveStyle = { preset: "orbit", c1: "#34d399", c2: "#38bdf8", opacity: 0.85 };

export const PRESETS: Record<Exclude<WavePreset, "custom">, { label: string; stops: string[] }> = {
  orbit: { label: "ORBIT", stops: ["#34d399", "#38bdf8", "#34d399"] },
  rainbow: { label: "Rainbow", stops: ["#ef4444", "#f97316", "#facc15", "#22c55e", "#06b6d4", "#6366f1", "#d946ef"] },
  fire: { label: "Fire", stops: ["#dc2626", "#f97316", "#facc15", "#f97316", "#dc2626"] },
  ice: { label: "Ice", stops: ["#6366f1", "#38bdf8", "#e0f2fe", "#38bdf8", "#6366f1"] },
  neon: { label: "Neon", stops: ["#f0abfc", "#a855f7", "#22d3ee", "#a855f7", "#f0abfc"] },
  sunset: { label: "Sunset", stops: ["#8b5cf6", "#ec4899", "#f97316", "#ec4899", "#8b5cf6"] },
  white: { label: "White", stops: ["#ffffff", "#ffffff"] },
};

export const stopsOf = (s: WaveStyle) => (s.preset === "custom" ? [s.c1, s.c2, s.c1] : PRESETS[s.preset].stops);

const rgb = (hex: string): [number, number, number] => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as [number, number, number];

/** The colour at position t (0..1) across the stops. */
export function colorAt(stops: string[], t: number): [number, number, number] {
  if (stops.length === 1) return rgb(stops[0]);
  const x = Math.max(0, Math.min(1, t)) * (stops.length - 1);
  const i = Math.min(stops.length - 2, Math.floor(x));
  const a = rgb(stops[i]);
  const b = rgb(stops[i + 1]);
  const k = x - i;
  return [0, 1, 2].map((j) => Math.round(a[j] + (b[j] - a[j]) * k)) as [number, number, number];
}

/** CSS gradient for a swatch. */
export const swatch = (s: WaveStyle) => `linear-gradient(90deg, ${stopsOf(s).join(", ")})`;

export function parseStyle(v: unknown): WaveStyle {
  const s = v as Partial<WaveStyle> | null;
  if (!s || typeof s !== "object") return DEFAULT_WAVES;
  const hex = (x: unknown, d: string) => (typeof x === "string" && /^#[0-9a-f]{6}$/i.test(x) ? x : d);
  return {
    preset: s.preset && (s.preset === "custom" || s.preset in PRESETS) ? s.preset : "orbit",
    c1: hex(s.c1, DEFAULT_WAVES.c1),
    c2: hex(s.c2, DEFAULT_WAVES.c2),
    opacity: typeof s.opacity === "number" && s.opacity >= 0.15 && s.opacity <= 1 ? s.opacity : DEFAULT_WAVES.opacity,
  };
}
