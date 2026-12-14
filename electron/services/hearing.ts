// Hearing health: how long sound plays and roughly how loud, against the WHO safe-listening
// guideline (80 dB for 40 hours a week; every +3 dB halves the safe time). ORBIT only reads
// Windows' output level meter and volume. It never records or analyses audio content.
//
// The level is an ESTIMATE: Windows knows the digital signal level and the volume slider, not
// what reaches your ears. ORBIT assumes typical headphones (about 100 dB SPL for a full-scale
// signal at maximum volume) and subtracts a 10 dB crest factor (music peaks sit well above its
// average). Speakers at a distance are usually much quieter than that.
import { getSetting } from "../db/repo";
import type { Db } from "../db/database";
import { ps } from "../platform/powershell";
import { dayKey } from "./screentime";

export const WEEKLY_ALLOWANCE_SECS = 40 * 3600; // at 80 dB
const SAMPLE_SECS = 20;
const SILENCE = 0.003;

/** Estimated listening level in dB SPL from Windows' master peak (0..1) and volume (0..1). */
export function estimateDb(peak: number, volume: number, refDb = 100): number | null {
  const v = peak * volume;
  if (!(v > SILENCE)) return null;
  return Math.round((refDb - 10 + 20 * Math.log10(v)) * 10) / 10;
}

/** Seconds of 80 dB-equivalent exposure for `secs` at `db` (3 dB exchange rate). */
export const doseSecs = (db: number, secs: number) => secs * Math.pow(2, (db - 80) / 3);

export interface HearingDay {
  day: string;
  seconds: number;
  doseSecs: number;
  loudSecs: number;
  maxDb: number | null;
}

export interface HearingStatus {
  enabled: boolean;
  days: HearingDay[];
  weekSecs: number;
  weekDosePct: number;
  nowDb: number | null;
  /** Minutes left this week at the current level before 100% of the weekly allowance. */
  minutesLeftAtNow: number | null;
}

let nowDb: number | null = null;

export async function sample(db: Db): Promise<number> {
  if (!getSetting<boolean>(db, "hearing.enabled")) return 60_000;
  const [raw] = await ps<{ masterPeak: number; masterVolume: number; masterMuted: boolean }>("audio_sessions", undefined, 10_000);
  const level = raw && !raw.masterMuted && raw.masterVolume >= 0 ? estimateDb(raw.masterPeak, raw.masterVolume) : null;
  nowDb = level;
  if (level != null) {
    const day = dayKey(new Date());
    db.run(
      `INSERT INTO listening_day (day, seconds, dose_secs, loud_secs, max_db) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(day) DO UPDATE SET seconds = seconds + excluded.seconds, dose_secs = dose_secs + excluded.dose_secs,
         loud_secs = loud_secs + excluded.loud_secs, max_db = MAX(COALESCE(max_db, 0), excluded.max_db)`,
      day, SAMPLE_SECS, doseSecs(level, SAMPLE_SECS), level >= 85 ? SAMPLE_SECS : 0, level,
    );
  }
  return SAMPLE_SECS * 1000;
}

export function status(db: Db): HearingStatus {
  const since = dayKey(new Date(Date.now() - 6 * 86400_000));
  const rows = db.all<{ day: string; seconds: number; dose_secs: number; loud_secs: number; max_db: number | null }>("SELECT * FROM listening_day WHERE day >= ? ORDER BY day", since);
  const days = rows.map((r) => ({ day: r.day, seconds: r.seconds, doseSecs: r.dose_secs, loudSecs: r.loud_secs, maxDb: r.max_db }));
  const dose = days.reduce((s, d) => s + d.doseSecs, 0);
  const weekDosePct = (dose / WEEKLY_ALLOWANCE_SECS) * 100;
  const left = Math.max(0, WEEKLY_ALLOWANCE_SECS - dose);
  return {
    enabled: getSetting<boolean>(db, "hearing.enabled"),
    days,
    weekSecs: days.reduce((s, d) => s + d.seconds, 0),
    weekDosePct,
    nowDb,
    minutesLeftAtNow: nowDb != null ? Math.round(left / Math.pow(2, (nowDb - 80) / 3) / 60) : null,
  };
}
