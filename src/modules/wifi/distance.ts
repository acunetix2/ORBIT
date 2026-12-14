// Rough distance to an access point from its signal strength (log-distance path loss).
// Windows reports signal as a 0-100 % quality, which maps linearly to -100..-50 dBm.

/** Windows signal quality (%) to dBm. */
export const pctToDbm = (pct: number) => Math.max(-100, Math.min(-30, pct / 2 - 100));

/** Typical signal 1 m from a home router, by band (dBm). */
const REF_1M: Record<string, number> = { "2.4": -38, "5": -45, "6": -47 };

/**
 * Distance in metres, with a likely range. Walls, floors and the router's power make this
 * approximate: indoors the path-loss exponent is 2.5 (open space) to 3.5 (walls).
 */
export function estimateDistance(pct: number, band: string | null = "2.4"): { m: number; lo: number; hi: number } {
  const ref = REF_1M[band ?? "2.4"] ?? REF_1M["2.4"];
  const loss = Math.max(0, ref - pctToDbm(pct));
  const at = (n: number) => Math.max(1, Math.min(300, 10 ** (loss / (10 * n))));
  return { m: at(3), lo: at(3.5), hi: at(2.5) };
}

export const fmtMetres = (m: number) => (m < 10 ? `${m.toFixed(m < 3 ? 1 : 0)} m` : `${Math.round(m / 5) * 5} m`);
