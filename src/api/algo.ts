import type { Env } from "./env";
import { getISTParts, shiftDateYmd } from "./env";

export interface GoalsRow {
  daily_calories_cap_min: number;
  daily_calories_cap: number;
  daily_protein_g: number;
  daily_fiber_min_g: number;
  daily_fiber_goal_g: number;
  daily_water_ml: number;
  daily_steps: number;
  daily_active_zone_min: number;
  daily_active_burn_kcal: number;
  daily_sleep_hours: number;
  deficit_streak_min: number;
  day0_date: string;
  day0_weight_kg: number;
  target_weight_kg: number;
}

export const FALLBACK_GOALS: GoalsRow = {
  daily_calories_cap_min: 1900,
  daily_calories_cap: 2100,
  daily_protein_g: 120,
  daily_fiber_min_g: 25,
  daily_fiber_goal_g: 30,
  daily_water_ml: 3250,
  daily_steps: 12000,
  daily_active_zone_min: 35,
  daily_active_burn_kcal: 500,
  daily_sleep_hours: 7.5,
  deficit_streak_min: 700,
  day0_date: "2026-01-01",
  day0_weight_kg: 75.0,
  target_weight_kg: 70.0
};

export async function getGoals(env: Env): Promise<GoalsRow> {
  const row = await env.DB.prepare("SELECT * FROM goals WHERE id = 1").first<GoalsRow>();
  return row ? { ...FALLBACK_GOALS, ...row } : FALLBACK_GOALS;
}

function meanAndStd(values: number[]): { mean: number; std: number } | null {
  if (values.length < 3) return null;
  const mean = values.reduce((a, b) => a + b, 0) / values.length;
  const variance = values.reduce((s, v) => s + (v - mean) ** 2, 0) / values.length;
  const std = Math.sqrt(variance);
  return { mean, std };
}

/**
 * Recomputes Shadow Mode derived metrics (never modifies raw Fitbit tables!)
 * for the given IST dates.
 */
export async function recomputeCustomScores(env: Env, dates: string[]): Promise<void> {
  const goals = await getGoals(env);
  const istNow = getISTParts();
  const nowIso = new Date().toISOString();

  for (const date of dates) {
    const [act, nut, hyd, slp, vit, baselineRows] = await Promise.all([
      env.DB.prepare("SELECT * FROM daily_activity WHERE date = ?").bind(date).first<{
        steps: number; active_zone_minutes: number; active_burn_kcal: number; total_calories_kcal: number;
      }>(),
      env.DB.prepare(
        "SELECT COALESCE(SUM(calories_kcal),0) AS kcal, COALESCE(SUM(protein_g),0) AS p, COALESCE(SUM(carbs_g),0) AS c, COALESCE(SUM(fat_g),0) AS f, COALESCE(SUM(fiber_g),0) AS fib FROM nutrition_logs WHERE date = ?"
      ).bind(date).first<{ kcal: number; p: number; c: number; f: number; fib: number }>(),
      env.DB.prepare(
        "SELECT COALESCE(SUM(volume_ml),0) AS ml FROM hydration_logs WHERE date = ?"
      ).bind(date).first<{ ml: number }>(),
      env.DB.prepare(
        "SELECT duration_min AS min FROM sleep_sessions WHERE date = ? ORDER BY (deep_min + rem_min + light_min) DESC, duration_min DESC LIMIT 1"
      ).bind(date).first<{ min: number }>(),
      env.DB.prepare("SELECT hrv_ms, rhr_bpm FROM vitals_daily WHERE date = ?").bind(date).first<{
        hrv_ms: number | null; rhr_bpm: number | null;
      }>(),
      env.DB.prepare(
        "SELECT hrv_ms, rhr_bpm FROM vitals_daily WHERE date >= ? AND date < ? ORDER BY date DESC"
      ).bind(shiftDateYmd(date, -14), date).all<{ hrv_ms: number | null; rhr_bpm: number | null }>()
    ]);

    const steps = Number(act?.steps || 0);
    const zoneMin = Number(act?.active_zone_minutes || 0);
    const activeBurn = Number(act?.active_burn_kcal || 0);
    const totalBurn = Number(act?.total_calories_kcal || 0);
    const calIn = Math.round(Number(nut?.kcal || 0));
    const protein = Number(Number(nut?.p || 0).toFixed(1));
    const carbs = Number(Number(nut?.c || 0).toFixed(1));
    const fat = Number(Number(nut?.f || 0).toFixed(1));
    const fiber = Number(Number(nut?.fib || 0).toFixed(1));
    const waterMl = Math.round(Number(hyd?.ml || 0));
    const sleepHrs = Number(slp?.min || 0) / 60;

    // Burn estimate only falls back if total_calories_kcal isn't synced yet
    const effectiveBurn = totalBurn > 0 ? totalBurn : goals.daily_calories_cap + activeBurn;
    const netDeficit = calIn > 0 ? Math.round(effectiveBurn - calIn) : 0;
    const proteinGap = Math.max(0, Number((goals.daily_protein_g - protein).toFixed(1)));
    const fiberGap = Math.max(0, Number((goals.daily_fiber_goal_g - fiber).toFixed(1)));

    const isUnworn = steps === 0 && zoneMin === 0 && activeBurn === 0 && calIn === 0 ? 1 : 0;
    const metMovement = steps >= Math.round(goals.daily_steps * 0.75) || zoneMin >= goals.daily_active_zone_min;
    const metDeficit = calIn > 0 && netDeficit >= goals.deficit_streak_min;
    const streakQualified = metMovement && metDeficit ? 1 : 0;

    const chiaWaterThreshold = Math.min(3000, goals.daily_water_ml);
    const chiaReminder =
      date === istNow.dateStr && istNow.hour >= 18 && (fiber < goals.daily_fiber_min_g || waterMl < chiaWaterThreshold) ? 1 : 0;

    // WHOOP-inspired 14-day rolling personal baseline z-scores
    const hrvVals = (baselineRows.results || []).map((r) => r.hrv_ms).filter((v): v is number => v != null && v > 0);
    const rhrVals = (baselineRows.results || []).map((r) => r.rhr_bpm).filter((v): v is number => v != null && v > 0);
    const hrvStats = meanAndStd(hrvVals);
    const rhrStats = meanAndStd(rhrVals);
    const hrvZ = vit?.hrv_ms && hrvStats && hrvStats.std > 0.1
      ? Number(((vit.hrv_ms - hrvStats.mean) / hrvStats.std).toFixed(2))
      : null;
    const rhrZ = vit?.rhr_bpm && rhrStats && rhrStats.std > 0.1
      ? Number(((vit.rhr_bpm - rhrStats.mean) / rhrStats.std).toFixed(2))
      : null;

    // Transparent custom readiness score (explicitly labeled as custom, never claiming to be Fitbit's score)
    let scoreSum = 0;
    let weights = 0;
    if (sleepHrs > 0) {
      weights += 0.45;
      scoreSum += Math.min(100, (sleepHrs / goals.daily_sleep_hours) * 100) * 0.45;
    }
    if (hrvZ !== null) {
      weights += 0.35;
      scoreSum += Math.max(15, Math.min(100, 68 + hrvZ * 18)) * 0.35;
    } else if (vit?.hrv_ms) {
      weights += 0.35;
      scoreSum += Math.min(100, (vit.hrv_ms / 70) * 100) * 0.35;
    }
    if (rhrZ !== null) {
      weights += 0.2;
      scoreSum += Math.max(15, Math.min(100, 68 - rhrZ * 18)) * 0.2;
    } else if (vit?.rhr_bpm) {
      weights += 0.2;
      scoreSum += Math.max(20, Math.min(100, 100 - (vit.rhr_bpm - 50) * 2.2)) * 0.2;
    }
    const readiness = weights > 0 ? Math.round(scoreSum / weights) : null;

    await env.DB.prepare(
      `INSERT INTO daily_custom_scores (
        date, calories_in, protein_g, carbs_g, fat_g, fiber_g, water_ml,
        net_deficit_kcal, protein_gap_g, fiber_gap_g, chia_reminder_flag,
        is_unworn, streak_qualified, hrv_zscore_14d, rhr_zscore_14d, custom_readiness_score, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(date) DO UPDATE SET
        calories_in=excluded.calories_in, protein_g=excluded.protein_g, carbs_g=excluded.carbs_g,
        fat_g=excluded.fat_g, fiber_g=excluded.fiber_g, water_ml=excluded.water_ml,
        net_deficit_kcal=excluded.net_deficit_kcal, protein_gap_g=excluded.protein_gap_g,
        fiber_gap_g=excluded.fiber_gap_g, chia_reminder_flag=excluded.chia_reminder_flag,
        is_unworn=excluded.is_unworn, streak_qualified=excluded.streak_qualified,
        hrv_zscore_14d=excluded.hrv_zscore_14d, rhr_zscore_14d=excluded.rhr_zscore_14d,
        custom_readiness_score=excluded.custom_readiness_score, updated_at=excluded.updated_at`
    ).bind(
      date, calIn, protein, carbs, fat, fiber, waterMl,
      netDeficit, proteinGap, fiberGap, chiaReminder,
      isUnworn, streakQualified, hrvZ, rhrZ, readiness, nowIso
    ).run();
  }
}

export async function computeCurrentStreak(env: Env): Promise<{ streak: number; evaluatedEndingDate: string; missedLast30: number }> {
  const istToday = getISTParts().dateStr;
  const yesterday = shiftDateYmd(istToday, -1);
  const start = shiftDateYmd(yesterday, -60);

  // Rule: 12:00 AM IST cutoff — today is NEVER credited early!
  const rows = await env.DB.prepare(
    "SELECT date, is_unworn, streak_qualified FROM daily_custom_scores WHERE date >= ? AND date <= ? ORDER BY date DESC"
  ).bind(start, yesterday).all<{ date: string; is_unworn: number; streak_qualified: number }>();

  let streak = 0;
  let broken = false;
  let missedLast30 = 0;
  const d30 = shiftDateYmd(yesterday, -29);

  for (const row of rows.results || []) {
    if (row.is_unworn === 1) continue; // Unworn protection
    if (row.streak_qualified === 1) {
      if (!broken) streak += 1;
    } else {
      broken = true;
      if (row.date >= d30) missedLast30 += 1;
    }
  }

  return { streak, evaluatedEndingDate: yesterday, missedLast30 };
}
