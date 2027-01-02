import type { Env } from "./env";
import { getISTParts, isoToIstDate, logJson, shiftDateYmd } from "./env";
import { getValidGoogleAccessToken } from "./auth";
import { civilDateToYmd, fetchDailyRollupChunked, fetchReconcilePaginated } from "./health-client";
import { recomputeCustomScores } from "./algo";

function extractNumber(obj: unknown, paths: string[]): number | null {
  for (const path of paths) {
    let cur: unknown = obj;
    for (const key of path.split(".")) {
      if (cur && typeof cur === "object" && key in (cur as Record<string, unknown>)) {
        cur = (cur as Record<string, unknown>)[key];
      } else {
        cur = undefined;
        break;
      }
    }
    if (cur !== undefined && cur !== null && cur !== "") {
      const n = Number(cur);
      if (Number.isFinite(n)) return n;
    }
  }
  return null;
}

function getRollupValue(dp: Record<string, unknown>, fieldCandidates: string[]): number {
  const n = extractNumber(dp, fieldCandidates);
  return n ?? 0;
}

function getRollupDate(dp: Record<string, unknown>): string | null {
  // Official Google Health API v4 dailyRollUp uses civilStartTime!
  return (
    civilDateToYmd(dp.civilStartTime) ||
    civilDateToYmd(dp.windowStart) ||
    civilDateToYmd(dp.start) ||
    civilDateToYmd((dp.interval as Record<string, unknown>)?.start) ||
    (typeof dp.date === "string" ? dp.date.slice(0, 10) : null) ||
    (typeof dp.startTime === "string" ? isoToIstDate(dp.startTime) : null)
  );
}

function getNutrientGrams(dp: Record<string, unknown>, targetNames: string[]): number {
  const nut = (dp.nutritionLog as Record<string, unknown>) || dp;
  const list = Array.isArray(nut.nutrients) ? (nut.nutrients as Array<Record<string, unknown>>) : [];
  for (const item of list) {
    const label = String(item.nutrient || "").toUpperCase();
    if (targetNames.includes(label)) {
      const g = extractNumber(item, ["quantity.grams", "quantity.gramsSum", "amount.grams", "grams", "value"]);
      if (g !== null) return g;
    }
  }
  return 0;
}

function parseSleepStages(sl: Record<string, unknown>): { deep: number; rem: number; light: number; awake: number; asleep: number } {
  let deep = 0;
  let rem = 0;
  let light = 0;
  let awake = 0;
  const summary = (sl.summary as Record<string, unknown>) || {};
  const stagesSummary = summary.stagesSummary;

  // Official Google Health v4: stagesSummary is an ARRAY of { type, minutes, count }
  if (Array.isArray(stagesSummary) && stagesSummary.length > 0) {
    for (const s of stagesSummary as Array<Record<string, unknown>>) {
      const t = String(s.type || "").toUpperCase();
      const m = Number(s.minutes || 0);
      if (t === "DEEP") deep += m;
      else if (t === "REM") rem += m;
      else if (t === "LIGHT") light += m;
      else if (t === "AWAKE") awake += m;
    }
  } else if (Array.isArray(sl.stages) && sl.stages.length > 0) {
    // Fallback: sum durations directly from sleep.stages[]
    for (const s of sl.stages as Array<Record<string, unknown>>) {
      const st = Date.parse(String(s.startTime || ""));
      const en = Date.parse(String(s.endTime || ""));
      if (Number.isNaN(st) || Number.isNaN(en) || en <= st) continue;
      const m = (en - st) / 60_000;
      const t = String(s.type || "").toUpperCase();
      if (t === "DEEP") deep += m;
      else if (t === "REM") rem += m;
      else if (t === "LIGHT") light += m;
      else if (t === "AWAKE") awake += m;
    }
  }

  const asleepFromSummary = extractNumber(summary, ["minutesAsleep", "asleepMinutes"]);
  const awakeFromSummary = extractNumber(summary, ["minutesAwake", "awakeMinutes"]);
  const finalAwake = Math.round(awakeFromSummary ?? awake);
  const finalAsleep = Math.round(asleepFromSummary ?? (deep + rem + light));
  return {
    deep: Math.round(deep),
    rem: Math.round(rem),
    light: Math.round(light),
    awake: finalAwake,
    asleep: finalAsleep
  };
}

export interface SyncSummary {
  status: "ok" | "partial" | "error";
  triggerType: "cron" | "open" | "manual" | "backfill";
  rowsUpserted: number;
  errors: string[];
  startedAt: string;
  finishedAt: string;
}

export async function runIncrementalSync(
  env: Env,
  triggerType: "cron" | "open" | "manual" | "backfill",
  lookbackDays = 7
): Promise<SyncSummary> {
  const startedAt = new Date().toISOString();
  const istToday = getISTParts().dateStr;
  const startDate = shiftDateYmd(istToday, -Math.max(1, lookbackDays) + 1);
  const endDateExclusive = shiftDateYmd(istToday, 1);
  const startIso = `${shiftDateYmd(startDate, -1)}T00:00:00.000Z`;
  const endIso = new Date().toISOString();
  const errors: string[] = [];
  let rowsUpserted = 0;

  const tokenRes = await getValidGoogleAccessToken(env);
  if ("error" in tokenRes) {
    const finishedAt = new Date().toISOString();
    await env.DB.prepare(
      "INSERT INTO sync_runs (started_at, finished_at, trigger_type, status, rows_upserted, error_summary) VALUES (?, ?, ?, ?, ?, ?)"
    ).bind(startedAt, finishedAt, triggerType, "error", 0, tokenRes.error).run();
    return { status: "error", triggerType, rowsUpserted: 0, errors: [tokenRes.error], startedAt, finishedAt };
  }

  const accessToken = tokenRes.token;
  const touchedDates = new Set<string>();
  const nowIso = new Date().toISOString();

  const hotOnly = triggerType !== "backfill" && lookbackDays <= 2;
  const emptyListRes = {
    dataPoints: [] as Array<Record<string, unknown>>,
    truncated: false,
    error: undefined as undefined | { endpoint: string; status: number }
  };

  // Pre-read HR watermark & deleted_logs tombstones in parallel with activity rollups (zero extra latency)
  const hrFloorIso = `${shiftDateYmd(istToday, -Math.max(1, triggerType === "backfill" ? Math.min(7, lookbackDays) : 1) + 1)}T00:00:00.000Z`;
  let hrTableExists = false;
  const watermarkPromise =
    triggerType === "backfill"
      ? Promise.resolve(hrFloorIso)
      : env.DB.prepare("SELECT MAX(ts) AS max_ts FROM heart_rate_samples")
          .first<{ max_ts: string | null }>()
          .then((row) => {
            hrTableExists = true;
            if (row?.max_ts) {
              const wmMs = Date.parse(row.max_ts) - 15 * 60_000;
              const floorMs = Date.now() - 36 * 3600_000;
              if (!Number.isNaN(wmMs)) return new Date(Math.max(wmMs, floorMs)).toISOString();
            }
            return hrFloorIso;
          })
          .catch(() => hrFloorIso);

  const deletedNutPromise = env.DB.prepare("SELECT id FROM deleted_logs WHERE kind = 'nutrition'")
    .all<{ id: string }>()
    .then((r) => new Set((r.results || []).map((x) => x.id)))
    .catch(() => new Set<string>());

  const sleepMaxPages = hotOnly ? 1 : Math.min(16, Math.max(2, Math.ceil((lookbackDays * 2.2) / 25)));
  const exMaxPages = hotOnly ? 1 : Math.min(16, Math.max(2, Math.ceil((lookbackDays * 2.5) / 25)));
  const logMaxPages = hotOnly ? 1 : Math.min(12, Math.max(1, Math.ceil(lookbackDays / 10)));
  const vitalsMaxPages = Math.min(4, Math.max(1, Math.ceil(lookbackDays / 90)));
  const hrMaxPages = triggerType === "backfill" ? 6 : hotOnly ? 1 : 2;

  const stopBeforeStartDate = (dp: Record<string, unknown>, nestedKey: string): boolean => {
    const obj = (dp[nestedKey] as Record<string, unknown>) || dp;
    const interval = (obj.interval as Record<string, unknown>) || {};
    const st = (obj.sampleTime as Record<string, unknown>) || {};
    const rawTime = String(interval.startTime || interval.endTime || st.physicalTime || dp.updateTime || "");
    if (!rawTime) return false;
    const d = isoToIstDate(rawTime);
    return d < startDate;
  };

  // Single parallel wave: 6 daily activity rollups + sleep (included in hot sync!) + exercise + nutrition + hydration + HR (+ vitals/body on full sync)
  const hrStartPromise = watermarkPromise;
  const [
    stepsRes,
    distRes,
    activeMinRes,
    zoneMinRes,
    activeBurnRes,
    totalCalRes,
    sleepRes,
    exerciseRes,
    nutRes,
    hydRes,
    rhrRes,
    hrvRes,
    spo2Res,
    respRes,
    vo2Res,
    tempRes,
    wtRes,
    bfRes,
    hrRes,
    deletedNutIds
  ] = await Promise.all([
    fetchDailyRollupChunked(accessToken, "steps", startDate, istToday),
    fetchDailyRollupChunked(accessToken, "distance", startDate, istToday),
    fetchDailyRollupChunked(accessToken, "active-minutes", startDate, istToday),
    fetchDailyRollupChunked(accessToken, "active-zone-minutes", startDate, istToday),
    fetchDailyRollupChunked(accessToken, "active-energy-burned", startDate, istToday),
    fetchDailyRollupChunked(accessToken, "total-calories", startDate, istToday),
    fetchReconcilePaginated(accessToken, "sleep", `sleep.interval.end_time >= "${startIso}" AND sleep.interval.end_time < "${endIso}"`, 25, sleepMaxPages),
    fetchReconcilePaginated(accessToken, "exercise", `exercise.interval.civil_start_time >= "${startDate}" AND exercise.interval.civil_start_time < "${endDateExclusive}"`, 25, exMaxPages),
    fetchReconcilePaginated(accessToken, "nutrition-log", undefined, 100, logMaxPages, (dp) => stopBeforeStartDate(dp, "nutritionLog")),
    fetchReconcilePaginated(accessToken, "hydration-log", undefined, 100, logMaxPages, (dp) => stopBeforeStartDate(dp, "hydrationLog")),
    hotOnly ? Promise.resolve(emptyListRes) : fetchReconcilePaginated(accessToken, "daily-resting-heart-rate", undefined, 100, vitalsMaxPages),
    hotOnly ? Promise.resolve(emptyListRes) : fetchReconcilePaginated(accessToken, "daily-heart-rate-variability", undefined, 100, vitalsMaxPages),
    hotOnly ? Promise.resolve(emptyListRes) : fetchReconcilePaginated(accessToken, "daily-oxygen-saturation", undefined, 100, vitalsMaxPages),
    hotOnly ? Promise.resolve(emptyListRes) : fetchReconcilePaginated(accessToken, "daily-respiratory-rate", undefined, 100, vitalsMaxPages),
    hotOnly ? Promise.resolve(emptyListRes) : fetchReconcilePaginated(accessToken, "daily-vo2-max", undefined, 100, vitalsMaxPages),
    hotOnly ? Promise.resolve(emptyListRes) : fetchReconcilePaginated(accessToken, "daily-sleep-temperature-derivations", undefined, 100, vitalsMaxPages),
    hotOnly ? Promise.resolve(emptyListRes) : fetchReconcilePaginated(accessToken, "weight", undefined, 100, 3),
    hotOnly ? Promise.resolve(emptyListRes) : fetchReconcilePaginated(accessToken, "body-fat", undefined, 100, 3),
    hrStartPromise.then((hrStartIso) =>
      fetchReconcilePaginated(accessToken, "heart-rate", `heart_rate.sample_time.physical_time >= "${hrStartIso}" AND heart_rate.sample_time.physical_time < "${endIso}"`, 1000, hrMaxPages)
    ),
    deletedNutPromise
  ]);

  const actMap = new Map<string, {
    steps: number; distanceKm: number; activeMin: number; zoneMin: number; activeBurn: number; totalCal: number;
  }>();
  const ensureAct = (d: string) => {
    touchedDates.add(d);
    if (!actMap.has(d)) actMap.set(d, { steps: 0, distanceKm: 0, activeMin: 0, zoneMin: 0, activeBurn: 0, totalCal: 0 });
    return actMap.get(d)!;
  };

  for (const e of [...stepsRes.errors, ...distRes.errors, ...activeMinRes.errors, ...zoneMinRes.errors, ...activeBurnRes.errors, ...totalCalRes.errors]) {
    errors.push(`${e.endpoint} [${e.status}]`);
  }

  for (const dp of stepsRes.rollupDataPoints) {
    const d = getRollupDate(dp);
    if (d) ensureAct(d).steps = Math.round(getRollupValue(dp, ["steps.countSum", "countSum", "count", "value"]));
  }
  for (const dp of distRes.rollupDataPoints) {
    const d = getRollupDate(dp);
    if (d) {
      const mm = extractNumber(dp, ["distance.millimetersSum", "millimetersSum"]);
      if (mm !== null) {
        ensureAct(d).distanceKm = Number((mm / 1_000_000).toFixed(2));
      } else {
        const m = getRollupValue(dp, ["distance.metersSum", "meters", "value"]);
        ensureAct(d).distanceKm = Number((m / 1000).toFixed(2));
      }
    }
  }
  for (const dp of activeMinRes.rollupDataPoints) {
    const d = getRollupDate(dp);
    if (!d) continue;
    const am = (dp.activeMinutes as Record<string, unknown>) || dp;
    const levels = am.activeMinutesRollupByActivityLevel;
    if (Array.isArray(levels)) {
      let total = 0;
      for (const lv of levels as Array<Record<string, unknown>>) {
        total += Number(lv.activeMinutesSum || 0);
      }
      ensureAct(d).activeMin = Math.round(total);
    } else {
      ensureAct(d).activeMin = Math.round(getRollupValue(dp, ["activeMinutes.activeMinutesSum", "minutes", "value"]));
    }
  }
  for (const dp of zoneMinRes.rollupDataPoints) {
    const d = getRollupDate(dp);
    if (!d) continue;
    const azm = (dp.activeZoneMinutes as Record<string, unknown>) || dp;
    const fatBurn = Number(azm.sumInFatBurnHeartZone || 0);
    const cardio = Number(azm.sumInCardioHeartZone || 0);
    const peak = Number(azm.sumInPeakHeartZone || 0);
    const sum = fatBurn + cardio + peak;
    ensureAct(d).zoneMin = Math.round(sum > 0 ? sum : getRollupValue(dp, ["activeZoneMinutes.activeZoneMinutesSum", "minutes", "value"]));
  }
  for (const dp of activeBurnRes.rollupDataPoints) {
    const d = getRollupDate(dp);
    if (d) ensureAct(d).activeBurn = Math.round(getRollupValue(dp, ["activeEnergyBurned.kcalSum", "kcalSum", "energyKcal", "value"]));
  }
  for (const dp of totalCalRes.rollupDataPoints) {
    const d = getRollupDate(dp);
    if (d) ensureAct(d).totalCal = Math.round(getRollupValue(dp, ["totalCalories.kcalSum", "kcalSum", "energyKcal", "value"]));
  }

  async function flushBatch(db: D1Database, stmts: D1PreparedStatement[], chunkSize = 80): Promise<void> {
    for (let i = 0; i < stmts.length; i += chunkSize) {
      await db.batch(stmts.slice(i, i + chunkSize));
    }
  }

  const allWriteStmts: D1PreparedStatement[] = [];

  const actStmt = env.DB.prepare(
    `INSERT INTO daily_activity (date, steps, distance_km, active_minutes, active_zone_minutes, active_burn_kcal, total_calories_kcal, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(date) DO UPDATE SET
       steps=CASE WHEN excluded.steps > 0 THEN excluded.steps ELSE daily_activity.steps END,
       distance_km=CASE WHEN excluded.distance_km > 0 THEN excluded.distance_km ELSE daily_activity.distance_km END,
       active_minutes=CASE WHEN excluded.active_minutes > 0 THEN excluded.active_minutes ELSE daily_activity.active_minutes END,
       active_zone_minutes=CASE WHEN excluded.active_zone_minutes > 0 THEN excluded.active_zone_minutes ELSE daily_activity.active_zone_minutes END,
       active_burn_kcal=CASE WHEN excluded.active_burn_kcal > 0 THEN excluded.active_burn_kcal ELSE daily_activity.active_burn_kcal END,
       total_calories_kcal=CASE WHEN excluded.total_calories_kcal > 0 THEN excluded.total_calories_kcal ELSE daily_activity.total_calories_kcal END,
       updated_at=excluded.updated_at`
  );
  for (const [date, v] of actMap.entries()) {
    allWriteStmts.push(actStmt.bind(date, v.steps, v.distanceKm, v.activeMin, v.zoneMin, v.activeBurn, v.totalCal, nowIso));
    rowsUpserted += 1;
  }

  // Persist 1-min intraday HR samples for V Profile & Workout Detail graphs (D1 has 5 GB headroom)
  if (hrRes.dataPoints.length > 0) {
    if (!hrTableExists) {
      await env.DB.prepare(
        `CREATE TABLE IF NOT EXISTS heart_rate_samples (
          date TEXT NOT NULL,
          ts TEXT NOT NULL,
          bpm INTEGER NOT NULL,
          PRIMARY KEY (date, ts)
        )`
      ).run();
    }
    const bucketMap = new Map<string, { date: string; ts: string; sum: number; cnt: number }>();
    for (const dp of hrRes.dataPoints) {
      const hr = (dp.heartRate as Record<string, unknown>) || dp;
      const st = (hr.sampleTime as Record<string, unknown>) || {};
      const physical = String(st.physicalTime || dp.sampleTime || "");
      const bpm = extractNumber(hr, ["beatsPerMinute", "bpm", "value"]);
      if (!physical || !bpm || bpm < 30 || bpm > 230) continue;
      const ms = Date.parse(physical);
      if (Number.isNaN(ms)) continue;
      const bucketMs = Math.floor(ms / 60_000) * 60_000;
      const bucketIso = new Date(bucketMs).toISOString();
      const istMs = bucketMs + 5.5 * 3600_000;
      const dateStr = new Date(istMs).toISOString().slice(0, 10);
      const key = `${dateStr}|${bucketIso}`;
      const cur = bucketMap.get(key);
      if (cur) { cur.sum += bpm; cur.cnt += 1; }
      else bucketMap.set(key, { date: dateStr, ts: bucketIso, sum: bpm, cnt: 1 });
    }
    const stmt = env.DB.prepare(
      "INSERT OR REPLACE INTO heart_rate_samples (date, ts, bpm) VALUES (?, ?, ?)"
    );
    const batch = Array.from(bucketMap.values()).map((b) => stmt.bind(b.date, b.ts, Math.round(b.sum / b.cnt)));
    for (let i = 0; i < batch.length; i += 80) {
      await env.DB.batch(batch.slice(i, i + 80));
    }
    rowsUpserted += batch.length;
  }

  // Log lightweight key shapes & truncation flags (zero personal values!) for quick remote debugging
  logJson("info", "sync_shapes", {
    lookbackDays,
    stepsLen: stepsRes.rollupDataPoints.length,
    stepsTrunc: stepsRes.truncated,
    distLen: distRes.rollupDataPoints.length,
    zoneLen: zoneMinRes.rollupDataPoints.length,
    activeBurnLen: activeBurnRes.rollupDataPoints.length,
    totalCalLen: totalCalRes.rollupDataPoints.length,
    sleepLen: sleepRes.dataPoints.length,
    sleepTrunc: sleepRes.truncated,
    exerciseLen: exerciseRes.dataPoints.length,
    exerciseTrunc: exerciseRes.truncated,
    nutLen: nutRes.dataPoints.length,
    nutTrunc: nutRes.truncated,
    hydLen: hydRes.dataPoints.length,
    hydTrunc: hydRes.truncated,
    rhrLen: rhrRes.dataPoints.length,
    hrvLen: hrvRes.dataPoints.length,
    spo2Len: spo2Res.dataPoints.length,
    respLen: respRes.dataPoints.length,
    vo2Len: vo2Res.dataPoints.length,
    hrLen: hrRes.dataPoints.length,
    hrTrunc: hrRes.truncated
  });

  const namedResults: Array<[string, { error?: { endpoint: string; status: number }; truncated: boolean }]> = [
    ["sleep", sleepRes],
    ["exercise", exerciseRes],
    ["nutrition-log", nutRes],
    ["hydration-log", hydRes],
    ["daily-rhr", rhrRes],
    ["daily-hrv", hrvRes],
    ["daily-spo2", spo2Res],
    ["daily-resp", respRes],
    ["daily-vo2", vo2Res],
    ["daily-temp", tempRes],
    ["weight", wtRes],
    ["body-fat", bfRes],
    ["heart-rate", hrRes]
  ];
  for (const [label, r] of namedResults) {
    if (r.error) errors.push(`${r.error.endpoint} [${r.error.status}]`);
    else if (r.truncated) errors.push(`${label} [truncated]`);
  }
  for (const [label, rr] of [
    ["steps-rollup", stepsRes],
    ["distance-rollup", distRes],
    ["zone-rollup", zoneMinRes],
    ["active-burn-rollup", activeBurnRes],
    ["total-cal-rollup", totalCalRes]
  ] as const) {
    if (rr.truncated && rr.errors.length === 0) errors.push(`${label} [truncated]`);
  }

  // Sleep sessions (batched)
  const sleepStmt = env.DB.prepare(
    `INSERT INTO sleep_sessions (id, date, start_time, end_time, duration_min, deep_min, rem_min, light_min, awake_min, efficiency_pct, is_main_sleep, raw_json, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       duration_min=excluded.duration_min, deep_min=excluded.deep_min, rem_min=excluded.rem_min,
       light_min=excluded.light_min, awake_min=excluded.awake_min, efficiency_pct=excluded.efficiency_pct,
       raw_json=excluded.raw_json, updated_at=excluded.updated_at`
  );
  const sleepBatch: D1PreparedStatement[] = [];
  for (const dp of sleepRes.dataPoints) {
    const sl = (dp.sleep as Record<string, unknown>) || dp;
    const interval = (sl.interval as Record<string, unknown>) || {};
    const startTime = String(interval.startTime || dp.startTime || "");
    const endTime = String(interval.endTime || dp.endTime || "");
    if (!startTime || !endTime) continue;
    const id = String(dp.dataPointName || dp.name || dp.id || `sleep_${startTime}`);
    const date = isoToIstDate(endTime);
    touchedDates.add(date);
    const stages = parseSleepStages(sl);
    const rawDur = Math.round((Date.parse(endTime) - Date.parse(startTime)) / 60_000);
    const durationMin = stages.asleep > 0 ? stages.asleep : Math.max(0, rawDur - stages.awake);
    const efficiency = rawDur > 0 ? Number(((durationMin / rawDur) * 100).toFixed(1)) : 0;
    const meta = (sl.metadata as Record<string, unknown>) || {};
    sleepBatch.push(sleepStmt.bind(
      id, date, startTime, endTime, durationMin,
      stages.deep, stages.rem, stages.light, stages.awake, efficiency,
      meta.mainSleep === false || sl.mainSleep === false ? 0 : 1,
      JSON.stringify({ stages: sl.stages || [], summary: sl.summary || {} }).slice(0, 16000),
      nowIso
    ));
  }
  if (sleepBatch.length > 0) {
    allWriteStmts.push(...sleepBatch);
    rowsUpserted += sleepBatch.length;
  }

  // Workouts (batched)
  const workoutStmt = env.DB.prepare(
    `INSERT INTO workouts (id, date, name, exercise_type, start_time, end_time, duration_min, active_kcal, avg_hr, has_gps, notes, raw_json, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       name=excluded.name, active_kcal=excluded.active_kcal, avg_hr=excluded.avg_hr, duration_min=excluded.duration_min, updated_at=excluded.updated_at`
  );
  const workoutBatch: D1PreparedStatement[] = [];
  for (const dp of exerciseRes.dataPoints) {
    const ex = (dp.exercise as Record<string, unknown>) || dp;
    const interval = (ex.interval as Record<string, unknown>) || {};
    const startTime = String(interval.startTime || "");
    const endTime = String(interval.endTime || "");
    if (!startTime || !endTime) continue;
    const id = String(dp.dataPointName || dp.name || dp.id || `ex_${startTime}`);
    const date = isoToIstDate(startTime);
    touchedDates.add(date);
    const durMin = Math.max(1, Math.round((Date.parse(endTime) - Date.parse(startTime)) / 60_000));
    const activeKcal = Math.round(extractNumber(ex, ["metricsSummary.caloriesKcal", "metricsSummary.activeEnergyBurned.kcal", "energyBurned.kcal", "caloriesKcal"]) ?? 0);
    const avgHr = extractNumber(ex, ["metricsSummary.averageHeartRateBpm", "metricsSummary.averageHeartRate.beatsPerMinute", "averageHeartRateBpm"]);
    const hasGps = ex.route || ex.hasGps ? 1 : 0;
    workoutBatch.push(workoutStmt.bind(
      id, date,
      String(ex.displayName || ex.exerciseType || "Workout"),
      String(ex.exerciseType || "WORKOUT"),
      startTime, endTime, durMin, activeKcal, avgHr ? Math.round(avgHr) : null, hasGps,
      ex.notes ? String(ex.notes) : null,
      JSON.stringify(ex).slice(0, 4000),
      nowIso
    ));
  }
  if (workoutBatch.length > 0) {
    allWriteStmts.push(...workoutBatch);
    rowsUpserted += workoutBatch.length;
  }

  // Nutrition logs (batched)
  const nutStmt = env.DB.prepare(
    `INSERT INTO nutrition_logs (id, date, start_time, end_time, meal_type, meal_name, calories_kcal, protein_g, carbs_g, fat_g, fiber_g, source, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'google_sync', ?)
     ON CONFLICT(id) DO UPDATE SET
       meal_name=excluded.meal_name, calories_kcal=excluded.calories_kcal,
       protein_g=CASE WHEN excluded.protein_g > 0 THEN excluded.protein_g ELSE nutrition_logs.protein_g END,
       carbs_g=CASE WHEN excluded.carbs_g > 0 THEN excluded.carbs_g ELSE nutrition_logs.carbs_g END,
       fat_g=CASE WHEN excluded.fat_g > 0 THEN excluded.fat_g ELSE nutrition_logs.fat_g END,
       fiber_g=CASE WHEN excluded.fiber_g > 0 THEN excluded.fiber_g ELSE nutrition_logs.fiber_g END,
       updated_at=excluded.updated_at`
  );

  const nutBatch: D1PreparedStatement[] = [];
  const nutDedupeStmt = env.DB.prepare(
    `DELETE FROM nutrition_logs
     WHERE source IN ('chat', 'manual')
       AND id != ?
       AND date = ?
       AND (
         start_time = ?
         OR (
           LOWER(TRIM(meal_name)) = LOWER(TRIM(?))
           AND ABS(calories_kcal - ?) <= 5
           AND ABS(strftime('%s', start_time) - strftime('%s', ?)) <= 300
         )
       )`
  );
  for (const dp of nutRes.dataPoints) {
    const nl = (dp.nutritionLog as Record<string, unknown>) || dp;
    const interval = (nl.interval as Record<string, unknown>) || {};
    const startTime = String(interval.startTime || "");
    const endTime = String(interval.endTime || startTime);
    if (!startTime) continue;
    const date = isoToIstDate(startTime);
    if (date < startDate) continue;
    const id = String(dp.dataPointName || dp.name || dp.id || `nut_${startTime}`);
    if (deletedNutIds.has(id)) continue;
    touchedDates.add(date);
    const mealName = String(nl.foodDisplayName || "Meal");
    const kcal = Math.round(extractNumber(nl, ["energy.kcal", "calories.kcal", "calories"]) ?? 0);
    const carbs = extractNumber(nl, ["totalCarbohydrate.grams", "carbsGrams"]) ?? 0;
    const fat = extractNumber(nl, ["totalFat.grams", "fatGrams"]) ?? 0;
    const protein = getNutrientGrams(dp, ["PROTEIN"]);
    const fiber = getNutrientGrams(dp, ["DIETARY_FIBER", "FIBER"]);
    nutBatch.push(nutDedupeStmt.bind(id, date, startTime, mealName, kcal, startTime));
    nutBatch.push(nutStmt.bind(id, date, startTime, endTime, String(nl.mealType || "SNACK"), mealName, kcal, protein, carbs, fat, fiber, nowIso));
  }
  if (nutBatch.length > 0) {
    allWriteStmts.push(...nutBatch);
    rowsUpserted += Math.floor(nutBatch.length / 2);
  }

  // Hydration logs (batched)
  const hydStmt = env.DB.prepare(
    `INSERT INTO hydration_logs (id, date, start_time, end_time, volume_ml, drink_type, source, updated_at)
     VALUES (?, ?, ?, ?, ?, 'water', 'google_sync', ?)
     ON CONFLICT(id) DO UPDATE SET volume_ml=excluded.volume_ml, updated_at=excluded.updated_at`
  );
  const hydDedupeStmt = env.DB.prepare(
    `DELETE FROM hydration_logs
     WHERE source IN ('chat', 'manual')
       AND id != ?
       AND date = ?
       AND (
         start_time = ?
         OR (volume_ml = ? AND ABS(strftime('%s', start_time) - strftime('%s', ?)) <= 300)
       )`
  );
  const hydBatch: D1PreparedStatement[] = [];
  for (const dp of hydRes.dataPoints) {
    const hl = (dp.hydrationLog as Record<string, unknown>) || dp;
    const interval = (hl.interval as Record<string, unknown>) || {};
    const startTime = String(interval.startTime || "");
    const endTime = String(interval.endTime || startTime);
    if (!startTime) continue;
    const date = isoToIstDate(startTime);
    if (date < startDate) continue;
    const id = String(dp.dataPointName || dp.name || dp.id || `hyd_${startTime}`);
    touchedDates.add(date);
    const mlDirect = extractNumber(hl, ["volume.milliliters", "amountConsumed.milliliters", "milliliters"]);
    const liters = extractNumber(hl, ["volume.liters", "amountConsumed.liters"]);
    const ml = Math.round(mlDirect ?? (liters !== null ? liters * 1000 : 0));
    if (ml <= 0) continue;
    hydBatch.push(hydDedupeStmt.bind(id, date, startTime, ml, startTime));
    hydBatch.push(hydStmt.bind(id, date, startTime, endTime, ml, nowIso));
  }
  if (hydBatch.length > 0) {
    allWriteStmts.push(...hydBatch);
    rowsUpserted += Math.floor(hydBatch.length / 2);
  }
  if (allWriteStmts.length > 0) {
    await flushBatch(env.DB, allWriteStmts);
  }

  // Daily vitals merge map (robust date & value extraction for v4)
  const vitMap = new Map<string, { rhr?: number; hrv?: number; spo2?: number; resp?: number; vo2?: number; temp?: number }>();
  const ensureVit = (d: string) => {
    touchedDates.add(d);
    if (!vitMap.has(d)) vitMap.set(d, {});
    return vitMap.get(d)!;
  };
  const dpDate = (dp: Record<string, unknown>, innerKey: string) => {
    const inner = (dp[innerKey] as Record<string, unknown>) || dp;
    const rawDate = inner.date;
    if (typeof rawDate === "string") return rawDate.slice(0, 10);
    if (rawDate && typeof rawDate === "object") {
      const r = rawDate as { year?: number; month?: number; day?: number };
      if (r.year && r.month && r.day) {
        return `${String(r.year).padStart(4, "0")}-${String(r.month).padStart(2, "0")}-${String(r.day).padStart(2, "0")}`;
      }
    }
    return (
      civilDateToYmd(inner.date) ||
      civilDateToYmd(inner.civilTime) ||
      (typeof (inner.sampleTime as Record<string, unknown>)?.physicalTime === "string"
        ? isoToIstDate(String((inner.sampleTime as Record<string, unknown>).physicalTime))
        : null) ||
      (typeof (inner.interval as Record<string, unknown>)?.endTime === "string"
        ? isoToIstDate(String((inner.interval as Record<string, unknown>).endTime))
        : null) ||
      (typeof dp.updateTime === "string" ? isoToIstDate(dp.updateTime) : null)
    );
  };

  for (const dp of rhrRes.dataPoints) {
    const d = dpDate(dp, "dailyRestingHeartRate");
    const v = extractNumber(dp, ["dailyRestingHeartRate.beatsPerMinute", "dailyRestingHeartRate.restingHeartRate.beatsPerMinute", "beatsPerMinute", "value"]);
    if (d && v) ensureVit(d).rhr = Math.round(v);
  }
  for (const dp of hrvRes.dataPoints) {
    const d = dpDate(dp, "dailyHeartRateVariability");
    const v = extractNumber(dp, [
      "dailyHeartRateVariability.averageHeartRateVariabilityMilliseconds",
      "dailyHeartRateVariability.rootMeanSquareOfSuccessiveDifferencesMilliseconds",
      "dailyHeartRateVariability.rmssdMillis",
      "rmssd",
      "value"
    ]);
    if (d && v) ensureVit(d).hrv = Number(v.toFixed(1));
  }
  for (const dp of spo2Res.dataPoints) {
    const d = dpDate(dp, "dailyOxygenSaturation");
    const v = extractNumber(dp, ["dailyOxygenSaturation.averagePercentage", "dailyOxygenSaturation.oxygenSaturationPercentage", "averagePercentage", "percentage"]);
    if (d && v) ensureVit(d).spo2 = Number(v.toFixed(1));
  }
  for (const dp of respRes.dataPoints) {
    const d = dpDate(dp, "dailyRespiratoryRate");
    const v = extractNumber(dp, ["dailyRespiratoryRate.breathsPerMinute", "dailyRespiratoryRate.averageBreathsPerMinute", "breathsPerMinute"]);
    if (d && v) ensureVit(d).resp = Number(v.toFixed(1));
  }
  for (const dp of vo2Res.dataPoints) {
    const d = dpDate(dp, "dailyVo2Max");
    const v = extractNumber(dp, ["dailyVo2Max.vo2Max", "dailyVo2Max.cardioFitnessScore", "vo2Max"]);
    if (d && v) ensureVit(d).vo2 = Number(v.toFixed(1));
  }
  for (const dp of tempRes.dataPoints) {
    const d = dpDate(dp, "dailySleepTemperatureDerivations");
    const nightly = extractNumber(dp, ["dailySleepTemperatureDerivations.nightlyTemperatureCelsius", "nightlyTemperatureCelsius"]);
    const base = extractNumber(dp, ["dailySleepTemperatureDerivations.baselineTemperatureCelsius", "baselineTemperatureCelsius"]);
    const delta =
      nightly !== null && base !== null
        ? Number((nightly - base).toFixed(2))
        : extractNumber(dp, ["deltaCelsius", "dailySleepTemperatureDerivations.deltaCelsius"]);
    if (d && delta !== null) ensureVit(d).temp = Number(delta.toFixed(2));
  }

  const vitStmt = env.DB.prepare(
    `INSERT INTO vitals_daily (date, rhr_bpm, hrv_ms, spo2_pct, resp_rate, vo2_max, skin_temp_delta, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(date) DO UPDATE SET
       rhr_bpm=COALESCE(excluded.rhr_bpm, vitals_daily.rhr_bpm),
       hrv_ms=COALESCE(excluded.hrv_ms, vitals_daily.hrv_ms),
       spo2_pct=COALESCE(excluded.spo2_pct, vitals_daily.spo2_pct),
       resp_rate=COALESCE(excluded.resp_rate, vitals_daily.resp_rate),
       vo2_max=COALESCE(excluded.vo2_max, vitals_daily.vo2_max),
       skin_temp_delta=COALESCE(excluded.skin_temp_delta, vitals_daily.skin_temp_delta),
       updated_at=excluded.updated_at`
  );
  const vitBatch = Array.from(vitMap.entries()).map(([date, v]) =>
    vitStmt.bind(date, v.rhr ?? null, v.hrv ?? null, v.spo2 ?? null, v.resp ?? null, v.vo2 ?? null, v.temp ?? null, nowIso)
  );
  if (vitBatch.length > 0) {
    await flushBatch(env.DB, vitBatch);
    rowsUpserted += vitBatch.length;
  }

  // Body metrics (batched)
  const bodyBatch: D1PreparedStatement[] = [];
  const wtStmt = env.DB.prepare(
    `INSERT INTO body_metrics (id, date, sample_time, weight_kg, source, updated_at)
     VALUES (?, ?, ?, ?, 'google_sync', ?)
     ON CONFLICT(id) DO UPDATE SET weight_kg=excluded.weight_kg, updated_at=excluded.updated_at`
  );
  for (const dp of wtRes.dataPoints) {
    const w = (dp.weight as Record<string, unknown>) || dp;
    const t = String((w.sampleTime as Record<string, unknown>)?.physicalTime || dp.updateTime || "");
    const grams = extractNumber(w, ["weightGrams", "grams"]);
    if (!t || !grams) continue;
    const id = String(dp.dataPointName || dp.name || dp.id || `wt_${t}`);
    bodyBatch.push(wtStmt.bind(id, isoToIstDate(t), t, Number((grams / 1000).toFixed(2)), nowIso));
  }
  const bfStmt = env.DB.prepare(
    `INSERT INTO body_metrics (id, date, sample_time, body_fat_pct, source, updated_at)
     VALUES (?, ?, ?, ?, 'google_sync', ?)
     ON CONFLICT(id) DO UPDATE SET body_fat_pct=excluded.body_fat_pct, updated_at=excluded.updated_at`
  );
  for (const dp of bfRes.dataPoints) {
    const bf = (dp.bodyFat as Record<string, unknown>) || dp;
    const t = String((bf.sampleTime as Record<string, unknown>)?.physicalTime || dp.updateTime || "");
    const pct = extractNumber(bf, ["percentage"]);
    if (!t || !pct) continue;
    const id = String(dp.dataPointName || dp.name || dp.id || `bf_${t}`);
    bodyBatch.push(bfStmt.bind(id, isoToIstDate(t), t, Number(pct.toFixed(1)), nowIso));
  }
  if (bodyBatch.length > 0) {
    await flushBatch(env.DB, bodyBatch);
    rowsUpserted += bodyBatch.length;
  }

  touchedDates.add(istToday);
  await recomputeCustomScores(env, [...touchedDates]);

  const status: SyncSummary["status"] = errors.length === 0 ? "ok" : rowsUpserted > 0 ? "partial" : "error";
  const finishedAt = new Date().toISOString();
  const stateStmt = env.DB.prepare(
    `INSERT INTO sync_state (metric_name, last_synced_date, last_success_at, notes)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(metric_name) DO UPDATE SET last_synced_date=excluded.last_synced_date, last_success_at=excluded.last_success_at, notes=excluded.notes`
  );
  const metricStates: Array<[string, number, boolean]> = [
    ["daily_activity", stepsRes.rollupDataPoints.length, stepsRes.truncated || distRes.truncated || activeBurnRes.truncated || totalCalRes.truncated],
    ["workouts", exerciseRes.dataPoints.length, exerciseRes.truncated || Boolean(exerciseRes.error)],
    ["nutrition", nutRes.dataPoints.length, nutRes.truncated || Boolean(nutRes.error)],
    ["hydration", hydRes.dataPoints.length, hydRes.truncated || Boolean(hydRes.error)],
    ["heart_rate", hrRes.dataPoints.length, hrRes.truncated || Boolean(hrRes.error)]
  ];
  if (!hotOnly) {
    metricStates.push(
      ["sleep", sleepRes.dataPoints.length, sleepRes.truncated || Boolean(sleepRes.error)],
      ["vitals", rhrRes.dataPoints.length + hrvRes.dataPoints.length, rhrRes.truncated || hrvRes.truncated || spo2Res.truncated],
      ["body_metrics", wtRes.dataPoints.length + bfRes.dataPoints.length, wtRes.truncated || bfRes.truncated]
    );
  }
  await env.DB.batch([
    stateStmt.bind("all", istToday, status === "error" ? null : finishedAt, errors.join(" | ").slice(0, 400) || `OK (${hotOnly ? "hot " : ""}${lookbackDays}d)`),
    ...metricStates.map(([name, cnt, trunc]) =>
      stateStmt.bind(name, istToday, finishedAt, `${cnt} rows (${lookbackDays}d)${trunc ? " [truncated]" : ""}`)
    )
  ]);

  await env.DB.prepare(
    "INSERT INTO sync_runs (started_at, finished_at, trigger_type, status, rows_upserted, error_summary) VALUES (?, ?, ?, ?, ?, ?)"
  ).bind(startedAt, finishedAt, triggerType, status, rowsUpserted, errors.length ? errors.join(" | ").slice(0, 500) : null).run();

  logJson(status === "error" ? "error" : "info", "sync_completed", { triggerType, status, lookbackDays, rowsUpserted, errorCount: errors.length });
  return { status, triggerType, rowsUpserted, errors, startedAt, finishedAt };
}
