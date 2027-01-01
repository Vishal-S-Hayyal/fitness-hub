import type { Env } from "./env";
import { getISTParts, logJson, shiftDateYmd } from "./env";
import { computeCurrentStreak, getGoals } from "./algo";

export interface CoachDraft {
  type: "logs" | "plan_update" | "delete_meals";
  meals?: Array<{
    mealName: string;
    mealType: "BREAKFAST" | "LUNCH" | "DINNER" | "SNACK";
    caloriesKcal: number;
    proteinGrams: number;
    carbsGrams: number;
    fatGrams: number;
    fiberGrams: number;
    ingredients?: Array<{
      name: string;
      caloriesKcal: number;
      proteinGrams: number;
      carbsGrams: number;
      fatGrams: number;
      fiberGrams: number;
    }>;
  }>;
  hydration?: Array<{
    volumeMl: number;
    drinkType: "water" | "chia_water";
  }>;
  workouts?: Array<{
    name: string;
    exerciseType: string;
    durationMin: number;
    notes?: string;
  }>;
  deleteMeals?: Array<{
    id: string;
    mealName: string;
    caloriesKcal?: number;
  }>;
  planUpdate?: {
    dayOfWeek: string;
    splitFocus?: string;
    addExercise?: { name: string; weightNote: string; status: "keep" | "add" | "stop" };
    removeExerciseName?: string;
  };
}

export interface CoachMemory {
  summary: string;
  preferences: string[];
  openThreads: string[];
  recentDecisions: string[];
  lastUpdatedDate: string;
}

interface CoachMemoryUpdate {
  summary?: string;
  addPreferences?: string[];
  openThreads?: string[];
  addDecision?: string;
}

export async function readCoachMemory(env: Env): Promise<CoachMemory> {
  const empty: CoachMemory = {
    summary: "",
    preferences: [],
    openThreads: [],
    recentDecisions: [],
    lastUpdatedDate: ""
  };
  try {
    const row = await env.DB.prepare("SELECT memory_json FROM coach_memory WHERE id = 1").first<{ memory_json: string }>();
    if (!row?.memory_json) return empty;
    const parsed = JSON.parse(row.memory_json) as Partial<CoachMemory>;
    return {
      summary: typeof parsed.summary === "string" ? parsed.summary.slice(0, 700) : "",
      preferences: Array.isArray(parsed.preferences) ? parsed.preferences.slice(-12) : [],
      openThreads: Array.isArray(parsed.openThreads) ? parsed.openThreads.slice(-6) : [],
      recentDecisions: Array.isArray(parsed.recentDecisions) ? parsed.recentDecisions.slice(-8) : [],
      lastUpdatedDate: typeof parsed.lastUpdatedDate === "string" ? parsed.lastUpdatedDate : ""
    };
  } catch {
    return empty;
  }
}

function dedupeCap(list: string[], max: number): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of list) {
    const clean = String(raw || "").trim().slice(0, 140);
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(clean);
  }
  return out.slice(-max);
}

function mergeCoachMemory(cur: CoachMemory, upd: CoachMemoryUpdate, today: string): CoachMemory {
  return {
    summary: typeof upd.summary === "string" && upd.summary.trim()
      ? upd.summary.trim().slice(0, 700)
      : cur.summary,
    preferences: upd.addPreferences?.length
      ? dedupeCap([...cur.preferences, ...upd.addPreferences], 12)
      : cur.preferences,
    openThreads: Array.isArray(upd.openThreads)
      ? dedupeCap(upd.openThreads, 6)
      : cur.openThreads,
    recentDecisions: upd.addDecision && upd.addDecision.trim()
      ? dedupeCap([...cur.recentDecisions, `${today}: ${upd.addDecision.trim()}`], 8)
      : cur.recentDecisions,
    lastUpdatedDate: today
  };
}

async function saveCoachMemory(env: Env, memory: CoachMemory): Promise<void> {
  await env.DB.prepare(
    `CREATE TABLE IF NOT EXISTS coach_memory (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      memory_json TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )`
  ).run();
  await env.DB.prepare(
    `INSERT INTO coach_memory (id, memory_json, updated_at)
     VALUES (1, ?, ?)
     ON CONFLICT(id) DO UPDATE SET memory_json = excluded.memory_json, updated_at = excluded.updated_at`
  ).bind(JSON.stringify(memory), new Date().toISOString()).run();
}

export interface CoachResponse {
  reply: string;
  draft: CoachDraft | null;
  usedFallback: boolean;
  modelUsed?: string;
  messageId: number;
}

const WEEKDAYS_IST = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;

function avg(nums: Array<number | null | undefined>): number | null {
  const valid = nums.filter((n): n is number => typeof n === "number" && Number.isFinite(n));
  if (!valid.length) return null;
  return valid.reduce((a, b) => a + b, 0) / valid.length;
}

function round(n: number | null, digits = 0): number | null {
  if (n == null || !Number.isFinite(n)) return null;
  const f = 10 ** digits;
  return Math.round(n * f) / f;
}

function fmtDelta(todayVal: number | null | undefined, baseline: number | null, unit = "", digits = 0): string {
  if (todayVal == null || baseline == null) return "n/a";
  const d = round(todayVal - baseline, digits);
  if (d == null) return "n/a";
  const sign = d > 0 ? "+" : "";
  return `${sign}${d}${unit}`;
}

export interface ExistingMealLike {
  id: string;
  meal_name: string;
  calories_kcal: number;
}

function normMealName(s: string): string {
  return String(s || "")
    .toLowerCase()
    .replace(/\([^)]*\)/g, " ")
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function mealTokens(s: string): string[] {
  const stop = new Set(["the", "and", "with", "for", "deep", "fried", "oily", "bowl", "plate", "cup", "gm", "g", "ml", "of", "in"]);
  return normMealName(s)
    .split(" ")
    .filter((t) => t.length >= 3 && !stop.has(t));
}

export function findDuplicateMealMatch(
  candidate: { mealName: string; caloriesKcal: number },
  existingMeals: ExistingMealLike[]
): ExistingMealLike | null {
  const candNorm = normMealName(candidate.mealName);
  const candTokens = mealTokens(candidate.mealName);
  const candKcal = Number(candidate.caloriesKcal) || 0;
  if (!candNorm) return null;

  for (const ex of existingMeals) {
    const exNorm = normMealName(ex.meal_name);
    if (!exNorm) continue;
    const exKcal = Number(ex.calories_kcal) || 0;
    const kcalDiff = Math.abs(candKcal - exKcal);
    const kcalTol = Math.max(15, Math.round(Math.max(candKcal, exKcal) * 0.1));
    if (kcalDiff > kcalTol) continue;

    // Exact or substring match
    if (candNorm === exNorm) return ex;
    if (candNorm.length >= 4 && exNorm.length >= 4 && (candNorm.includes(exNorm) || exNorm.includes(candNorm))) {
      return ex;
    }

    // Token overlap (>= 75% of shorter token list)
    const exTokens = mealTokens(ex.meal_name);
    if (candTokens.length > 0 && exTokens.length > 0) {
      const exSet = new Set(exTokens);
      const overlap = candTokens.filter((t) => exSet.has(t)).length;
      const denom = Math.min(candTokens.length, exTokens.length);
      if (overlap >= 1 && overlap / denom >= 0.75) return ex;
    }
  }
  return null;
}

export async function buildCoachContext(env: Env) {
  const ist = getISTParts();
  const today = ist.dateStr;
  const d14Start = shiftDateYmd(today, -13);
  const d30Start = shiftDateYmd(today, -29);
  const todayWeekday = WEEKDAYS_IST[new Date(`${today}T12:00:00Z`).getUTCDay()];

  // Ensure heart_rate_samples exists safely (no-op once created by sync/route)
  const hrPromise = env.DB.prepare(
    "SELECT ts, bpm FROM heart_rate_samples WHERE date = ? ORDER BY ts ASC"
  )
    .bind(today)
    .all<{ ts: string; bpm: number }>()
    .catch(() => ({ results: [] as Array<{ ts: string; bpm: number }> }));

  const [
    goals,
    streak,
    rulesRes,
    plansRes,
    todayMealsRes,
    todayHydrationRes,
    recentWorkoutsRes,
    bodyRes,
    activity30Res,
    sleep30Res,
    vitals30Res,
    scores30Res,
    syncStateRes,
    hrRes,
    historyRes,
    coachMemory
  ] = await Promise.all([
    getGoals(env),
    computeCurrentStreak(env),
    env.DB.prepare("SELECT category, title, rule_text FROM coach_rules WHERE is_active = 1 ORDER BY id").all<{
      category: string; title: string; rule_text: string;
    }>(),
    env.DB.prepare("SELECT day_of_week, split_focus, target_duration_min, exercises_json FROM workout_plans ORDER BY day_order").all<{
      day_of_week: string; split_focus: string; target_duration_min: string; exercises_json: string;
    }>(),
    env.DB.prepare(
      "SELECT id, meal_type, meal_name, calories_kcal, protein_g, carbs_g, fat_g, fiber_g, source, start_time FROM nutrition_logs WHERE date = ? ORDER BY start_time ASC"
    ).bind(today).all<{
      id: string; meal_type: string; meal_name: string; calories_kcal: number; protein_g: number; carbs_g: number; fat_g: number; fiber_g: number; source: string; start_time: string;
    }>(),
    env.DB.prepare(
      "SELECT volume_ml, drink_type, source, start_time FROM hydration_logs WHERE date = ? ORDER BY start_time ASC"
    ).bind(today).all<{ volume_ml: number; drink_type: string; source: string; start_time: string }>(),
    env.DB.prepare(
      "SELECT date, name, exercise_type, duration_min, active_kcal, avg_hr, notes FROM workouts WHERE date >= ? ORDER BY start_time DESC LIMIT 20"
    ).bind(d14Start).all<{
      date: string; name: string; exercise_type: string; duration_min: number; active_kcal: number; avg_hr: number | null; notes: string | null;
    }>(),
    env.DB.prepare(
      "SELECT date, weight_kg, body_fat_pct, source FROM body_metrics ORDER BY sample_time DESC LIMIT 10"
    ).all<{ date: string; weight_kg: number | null; body_fat_pct: number | null; source: string }>(),
    env.DB.prepare(
      "SELECT date, steps, distance_km, floors, active_minutes, active_zone_minutes, active_burn_kcal, total_calories_kcal FROM daily_activity WHERE date >= ? ORDER BY date DESC"
    ).bind(d30Start).all<{
      date: string; steps: number; distance_km: number; floors: number; active_minutes: number; active_zone_minutes: number; active_burn_kcal: number; total_calories_kcal: number;
    }>(),
    env.DB.prepare(
      "SELECT date, start_time, end_time, duration_min, deep_min, rem_min, light_min, awake_min, efficiency_pct FROM sleep_sessions WHERE date >= ? ORDER BY date DESC, (deep_min + rem_min + light_min) DESC, duration_min DESC"
    ).bind(d30Start).all<{
      date: string; start_time: string; end_time: string; duration_min: number; deep_min: number; rem_min: number; light_min: number; awake_min: number; efficiency_pct: number;
    }>(),
    env.DB.prepare(
      "SELECT date, rhr_bpm, hrv_ms, spo2_pct, resp_rate, vo2_max, skin_temp_delta FROM vitals_daily WHERE date >= ? ORDER BY date DESC"
    ).bind(d30Start).all<{
      date: string; rhr_bpm: number | null; hrv_ms: number | null; spo2_pct: number | null; resp_rate: number | null; vo2_max: number | null; skin_temp_delta: number | null;
    }>(),
    env.DB.prepare(
      "SELECT date, calories_in, protein_g, carbs_g, fat_g, fiber_g, water_ml, net_deficit_kcal, protein_gap_g, fiber_gap_g, chia_reminder_flag, streak_qualified, hrv_zscore_14d, rhr_zscore_14d, custom_readiness_score FROM daily_custom_scores WHERE date >= ? ORDER BY date DESC"
    ).bind(d30Start).all<{
      date: string; calories_in: number; protein_g: number; carbs_g: number; fat_g: number; fiber_g: number; water_ml: number; net_deficit_kcal: number; protein_gap_g: number; fiber_gap_g: number; chia_reminder_flag: number; streak_qualified: number; hrv_zscore_14d: number | null; rhr_zscore_14d: number | null; custom_readiness_score: number | null;
    }>(),
    env.DB.prepare(
      "SELECT metric_name, last_synced_date, last_success_at, notes FROM sync_state ORDER BY metric_name"
    ).all<{ metric_name: string; last_synced_date: string | null; last_success_at: string | null; notes: string | null }>(),
    hrPromise,
    env.DB.prepare("SELECT role, content FROM chat_messages ORDER BY id DESC LIMIT 40").all<{ role: string; content: string }>(),
    readCoachMemory(env)
  ]);

  // Deduplicate sleep_sessions to main/longest session per date
  const mainSleepByDate = new Map<string, (typeof sleep30Res.results)[number]>();
  for (const s of sleep30Res.results || []) {
    if (!mainSleepByDate.has(s.date)) mainSleepByDate.set(s.date, s);
  }
  const activityByDate = new Map((activity30Res.results || []).map((a) => [a.date, a]));
  const vitalsByDate = new Map((vitals30Res.results || []).map((v) => [v.date, v]));
  const scoresByDate = new Map((scores30Res.results || []).map((s) => [s.date, s]));

  const todayAct = activityByDate.get(today) || null;
  const todayScore = scoresByDate.get(today) || null;
  const todaySleep = mainSleepByDate.get(today) || null;
  const todayVitals = vitalsByDate.get(today) || null;

  // Intraday HR summary
  const hrSamples = hrRes.results || [];
  let hrSummary: {
    samples: number;
    minBpm: number | null;
    maxBpm: number | null;
    avgBpm: number | null;
    zoneMin: { below: number; fatBurn: number; cardio: number; peak: number };
  } = { samples: 0, minBpm: null, maxBpm: null, avgBpm: null, zoneMin: { below: 0, fatBurn: 0, cardio: 0, peak: 0 } };
  if (hrSamples.length > 0) {
    let min = hrSamples[0].bpm;
    let max = hrSamples[0].bpm;
    let sum = 0;
    const z = { below: 0, fatBurn: 0, cardio: 0, peak: 0 };
    for (const s of hrSamples) {
      if (s.bpm < min) min = s.bpm;
      if (s.bpm > max) max = s.bpm;
      sum += s.bpm;
      if (s.bpm >= 158) z.peak += 1;
      else if (s.bpm >= 134) z.cardio += 1;
      else if (s.bpm >= 108) z.fatBurn += 1;
      else z.below += 1;
    }
    hrSummary = { samples: hrSamples.length, minBpm: min, maxBpm: max, avgBpm: Math.round(sum / hrSamples.length), zoneMin: z };
  }

  // Personal baselines: exclude today for clean comparison against prior days
  const prior14Dates = Array.from({ length: 14 }, (_, i) => shiftDateYmd(today, -(i + 1)));
  const prior7Dates = prior14Dates.slice(0, 7);

  const act14 = prior14Dates.map((d) => activityByDate.get(d)).filter((x): x is NonNullable<typeof x> => x != null && x.steps > 0);
  const act7 = prior7Dates.map((d) => activityByDate.get(d)).filter((x): x is NonNullable<typeof x> => x != null && x.steps > 0);
  const sleep14 = prior14Dates.map((d) => mainSleepByDate.get(d)).filter((x): x is NonNullable<typeof x> => x != null && x.duration_min > 0);
  const vitals14 = prior14Dates.map((d) => vitalsByDate.get(d)).filter((x): x is NonNullable<typeof x> => x != null);
  const loggedScores14 = prior14Dates.map((d) => scoresByDate.get(d)).filter((x): x is NonNullable<typeof x> => x != null && x.calories_in > 0);
  const waterScores14 = prior14Dates.map((d) => scoresByDate.get(d)).filter((x): x is NonNullable<typeof x> => x != null && x.water_ml > 0);

  const baselines = {
    steps_7d_avg: round(avg(act7.map((a) => a.steps))),
    steps_14d_avg: round(avg(act14.map((a) => a.steps))),
    azm_14d_avg: round(avg(act14.map((a) => a.active_zone_minutes))),
    active_burn_14d_avg: round(avg(act14.map((a) => a.active_burn_kcal))),
    total_burn_14d_avg: round(avg(act14.map((a) => a.total_calories_kcal))),
    sleep_min_14d_avg: round(avg(sleep14.map((s) => s.duration_min))),
    deep_min_14d_avg: round(avg(sleep14.map((s) => s.deep_min))),
    rem_min_14d_avg: round(avg(sleep14.map((s) => s.rem_min))),
    sleep_eff_14d_avg: round(avg(sleep14.map((s) => s.efficiency_pct)), 1),
    hrv_14d_avg: round(avg(vitals14.map((v) => v.hrv_ms)), 1),
    rhr_14d_avg: round(avg(vitals14.map((v) => v.rhr_bpm)), 1),
    spo2_14d_avg: round(avg(vitals14.map((v) => v.spo2_pct)), 1),
    resp_14d_avg: round(avg(vitals14.map((v) => v.resp_rate)), 1),
    kcal_in_14d_avg: round(avg(loggedScores14.map((s) => s.calories_in))),
    protein_14d_avg: round(avg(loggedScores14.map((s) => s.protein_g)), 1),
    fiber_14d_avg: round(avg(loggedScores14.map((s) => s.fiber_g)), 1),
    net_deficit_14d_avg: round(avg(loggedScores14.map((s) => s.net_deficit_kcal))),
    water_14d_avg: round(avg(waterScores14.map((s) => s.water_ml))),
    days_with_meals_in_14d: loggedScores14.length,
    days_with_sleep_in_14d: sleep14.length,
    days_with_vitals_in_14d: vitals14.length
  };

  // Readiness-v2 (matches /api/today single source of truth)
  const readinessComponents = [
    { key: "sleep", label: "Sleep Efficiency", weight: 0.35, value: todaySleep?.efficiency_pct ?? null, unit: "%", ok: todaySleep?.efficiency_pct != null },
    { key: "hrv", label: "Overnight HRV", weight: 0.35, value: todayVitals?.hrv_ms ?? null, unit: "ms", ok: todayVitals?.hrv_ms != null },
    { key: "rhr", label: "Resting HR", weight: 0.2, value: todayVitals?.rhr_bpm ?? null, unit: "bpm", ok: todayVitals?.rhr_bpm != null },
    { key: "spo2", label: "Blood Oxygen", weight: 0.1, value: todayVitals?.spo2_pct ?? null, unit: "%", ok: todayVitals?.spo2_pct != null }
  ];
  const coveragePct = Math.round(readinessComponents.filter((c) => c.ok).reduce((s, c) => s + c.weight, 0) * 100);
  const readinessScore = todayScore?.custom_readiness_score != null ? Math.round(todayScore.custom_readiness_score) : null;
  const readiness = {
    version: "readiness-v2",
    score: readinessScore,
    label: readinessScore == null ? "Insufficient data" : readinessScore >= 80 ? "Ready to push" : readinessScore >= 60 ? "Good to train" : "Take it easy",
    coveragePct,
    components: readinessComponents
  };

  // Body metrics trend
  const bodyRows = bodyRes.results || [];
  const latestBody = bodyRows[0] || null;
  const oldestBody = bodyRows.length > 1 ? bodyRows[bodyRows.length - 1] : null;
  const weightDelta =
    latestBody?.weight_kg != null && oldestBody?.weight_kg != null && latestBody.date !== oldestBody.date
      ? round(latestBody.weight_kg - oldestBody.weight_kg, 2)
      : null;

  // Compact 7-day rolling ledger for trend questions
  const recent7Ledger = Array.from({ length: 7 }, (_, i) => {
    const d = shiftDateYmd(today, -i);
    const a = activityByDate.get(d);
    const s = scoresByDate.get(d);
    const sl = mainSleepByDate.get(d);
    const v = vitalsByDate.get(d);
    return {
      date: d,
      steps: a?.steps ?? null,
      azm: a?.active_zone_minutes ?? null,
      burn: a?.total_calories_kcal ?? null,
      kcalIn: s?.calories_in ?? null,
      prot: s?.protein_g ?? null,
      fib: s?.fiber_g ?? null,
      water: s?.water_ml ?? null,
      deficit: s?.net_deficit_kcal ?? null,
      sleepMin: sl?.duration_min ?? null,
      sleepEff: sl?.efficiency_pct ?? null,
      hrv: v?.hrv_ms ?? null,
      rhr: v?.rhr_bpm ?? null,
      readiness: s?.custom_readiness_score ?? null,
      streakOk: s?.streak_qualified ?? null
    };
  });

  // Sync freshness summary
  const syncRows = syncStateRes.results || [];
  const allSync = syncRows.find((r) => r.metric_name === "all");
  const syncAgeMin = allSync?.last_success_at
    ? Math.max(0, Math.round((Date.now() - Date.parse(allSync.last_success_at)) / 60_000))
    : null;

  return {
    ist,
    today,
    todayWeekday,
    goals,
    streak,
    rules: rulesRes.results || [],
    plans: plansRes.results || [],
    todayAct,
    todayScore,
    todaySleep,
    todayVitals,
    hrSummary,
    todayMeals: todayMealsRes.results || [],
    todayHydration: todayHydrationRes.results || [],
    recentWorkouts: recentWorkoutsRes.results || [],
    latestBody,
    oldestBody,
    weightDelta,
    baselines,
    readiness,
    recent7Ledger,
    syncRows,
    syncAgeMin,
    history: (historyRes.results || []).reverse(),
    coachMemory
  };
}

export async function askCoach(
  env: Env,
  userMessage: string,
  imageBase64?: string,
  imageMimeType = "image/jpeg",
  preferredModel?: string
): Promise<CoachResponse> {
  const ctx = await buildCoachContext(env);
  const {
    ist,
    today,
    todayWeekday,
    goals,
    streak,
    rules,
    plans,
    todayAct,
    todayScore,
    todaySleep,
    todayVitals,
    hrSummary,
    todayMeals,
    todayHydration,
    recentWorkouts,
    latestBody,
    oldestBody,
    weightDelta,
    baselines,
    readiness,
    recent7Ledger,
    syncRows,
    syncAgeMin,
    history,
    coachMemory
  } = ctx;

  const nowIso = new Date().toISOString();
  await env.DB.prepare(
    "INSERT INTO chat_messages (created_at, role, content, has_image) VALUES (?, 'user', ?, ?)"
  )
    .bind(nowIso, userMessage, imageBase64 ? 1 : 0)
    .run();

  const rulesText = rules.map((r) => `- [${r.category}] ${r.title}: ${r.rule_text}`).join("\n");
  const planText = plans
    .map((p) => {
      const marker = p.day_of_week === todayWeekday ? " [TODAY]" : "";
      return `- ${p.day_of_week}${marker} (${p.split_focus}, ${p.target_duration_min}): ${p.exercises_json}`;
    })
    .join("\n");

  const todayMealsText = todayMeals.length
    ? todayMeals
        .map(
          (m) =>
            `  - [id=${m.id}] [${m.meal_type}] ${m.meal_name}: ${m.calories_kcal} kcal | P ${m.protein_g}g | C ${m.carbs_g}g | F ${m.fat_g}g | Fib ${m.fiber_g}g (${m.source})`
        )
        .join("\n")
    : "  - (No meals logged yet today)";

  // Deterministic duplicate detector for cautious delete & anti-double-log rules
  const duplicateGroups: Array<Array<(typeof todayMeals)[number]>> = [];
  const usedIdx = new Set<number>();
  for (let i = 0; i < todayMeals.length; i++) {
    if (usedIdx.has(i)) continue;
    const base = todayMeals[i];
    const baseName = base.meal_name.trim().toLowerCase();
    const group = [base];
    for (let j = i + 1; j < todayMeals.length; j++) {
      if (usedIdx.has(j)) continue;
      const cand = todayMeals[j];
      const sameNameAndKcal = cand.meal_name.trim().toLowerCase() === baseName && Math.abs(cand.calories_kcal - base.calories_kcal) <= 5;
      const sameTime = cand.start_time === base.start_time;
      if (sameNameAndKcal || sameTime) {
        group.push(cand);
        usedIdx.add(j);
      }
    }
    if (group.length > 1) {
      usedIdx.add(i);
      duplicateGroups.push(group);
    }
  }
  const duplicateCheckText = duplicateGroups.length
    ? duplicateGroups
        .map((g) => `  - DUPLICATE (${g.length}x): "${g[0].meal_name}" (${g[0].calories_kcal} kcal) — ids: ${g.map((x) => `${x.id} [${x.source}]`).join(", ")}`)
        .join("\n")
    : "  - NONE. Zero duplicate meals are currently logged today.";

  const todayWaterText = todayHydration.length
    ? todayHydration.map((h) => `  - ${h.volume_ml}ml (${h.drink_type}, ${h.source})`).join("\n")
    : "  - (No hydration logged yet today)";

  const workoutsText = recentWorkouts.length
    ? recentWorkouts
        .slice(0, 12)
        .map(
          (w) =>
            `  - ${w.date}: ${w.name} (${w.exercise_type}) — ${w.duration_min} min, ${w.active_kcal} kcal${w.avg_hr ? `, avg HR ${w.avg_hr} bpm` : ""}${w.notes ? ` | ${w.notes}` : ""}`
        )
        .join("\n")
    : "  - (No workouts in last 14 days)";

  const syncText = syncRows.length
    ? syncRows
        .map((r) => `  - ${r.metric_name}: lastDate=${r.last_synced_date || "none"}, lastAt=${r.last_success_at || "never"}${r.notes ? ` (${r.notes})` : ""}`)
        .join("\n")
    : "  - (No sync_state rows yet)";

  const systemPrompt = `You are the user's Fitness Hub AI Coach. Current time: ${today} (${todayWeekday}), ${String(ist.hour).padStart(2, "0")}:${String(ist.minute).padStart(2, "0")} IST.

Talk naturally, directly, and concisely like a smart human coach. Match the user's language and tone. Use exact numbers from the D1 data below — never invent missing values.

When the user asks for a **single meal/snack breakdown** OR a **full day meal breakdown**, include a clean 6-column markdown table:
| Item | Kcal | Prot | Carb | Fat | Fib |
followed by a TOTAL row (the app automatically renders this table as a styled HTML macro card). Label a single meal clearly as that meal/snack (e.g. "Breakfast", "Lunch", "Dinner", "Snack") and only say "Full Day Breakdown" when summarizing all meals for the day.

DAILY GOALS:
- Calories cut cap: ${goals.daily_calories_cap_min}–${goals.daily_calories_cap} kcal | Protein: ${goals.daily_protein_g}g+ | Fiber: ${goals.daily_fiber_min_g}–${goals.daily_fiber_goal_g}g | Water: ${goals.daily_water_ml} ml
- Steps: ${goals.daily_steps} | AZM: ${goals.daily_active_zone_min} min | Sleep: ${goals.daily_sleep_hours}h | Streak: ${streak.streak}d | Target weight: ${goals.target_weight_kg} kg

ACTIVE WORKOUT PLAN (today is ${todayWeekday}):
${planText}

TODAY'S LIVE D1 DATA (${today}):
- Activity: ${JSON.stringify(todayAct || { status: "not synced yet" })}
- Totals & Scores: ${JSON.stringify(todayScore || { status: "no scores yet" })}
- Readiness (${readiness.version}): score=${readiness.score ?? "null"} (${readiness.label}), coverage=${readiness.coveragePct}%
- Sleep: ${JSON.stringify(todaySleep || { status: "no sleep synced" })}
- Vitals: ${JSON.stringify(todayVitals || { status: "no vitals synced" })}
- Intraday HR: ${JSON.stringify(hrSummary)}
- Body: latest=${JSON.stringify(latestBody)}, oldest=${JSON.stringify(oldestBody)}, weightDeltaKg=${weightDelta ?? "n/a"}

TODAY'S LOGGED MEALS:
${todayMealsText}

DUPLICATE CHECK:
${duplicateCheckText}

TODAY'S HYDRATION:
${todayWaterText}

14-DAY BASELINES:
${JSON.stringify(baselines)}

LAST 7 DAYS:
${JSON.stringify(recent7Ledger)}

RECENT WORKOUTS:
${workoutsText}

MEMORY (rolling context from previous threads):
${JSON.stringify(coachMemory)}

SYNC FRESHNESS (${syncAgeMin == null ? "unknown" : `${syncAgeMin} min`}):
${syncText}

TOOLS:
- Respond naturally in plain markdown (do NOT wrap your reply in JSON).
- Only call \`draft_log_entry\`, \`draft_delete_meals\`, or \`draft_plan_update\` when the user wants to log, delete, or edit something. Never call them for simple Q&A.
- Call \`update_coach_memory\` silently only when you learn a durable preference, ongoing goal, or key decision worth remembering across future chats.`;

  let reply = "";
  let draft: CoachDraft | null = null;
  let memoryUpdate: CoachMemoryUpdate | null = null;
  let usedFallback = false;

  let modelUsed: string | undefined;

  const rawEnv = env as unknown as Record<string, string | undefined>;
  const apiKey = (env.GEMINI_API_KEY || rawEnv.GEMINI_API_key || "").trim();

  if (!apiKey) {
    usedFallback = true;
    const cal = Number(todayScore?.calories_in || 0);
    const prot = Number(todayScore?.protein_g || 0);
    const fib = Number(todayScore?.fiber_g || 0);
    const water = Number(todayScore?.water_ml || 0);
    const steps = todayAct?.steps ?? 0;
    const azm = todayAct?.active_zone_minutes ?? 0;
    const sleepH = todaySleep ? `${(todaySleep.duration_min / 60).toFixed(1)}h (${todaySleep.efficiency_pct}% eff)` : "—";
    const hrvStr = todayVitals?.hrv_ms != null ? `${todayVitals.hrv_ms} ms (${fmtDelta(todayVitals.hrv_ms, baselines.hrv_14d_avg, " ms", 1)} vs 14d)` : "—";
    const rhrStr = todayVitals?.rhr_bpm != null ? `${todayVitals.rhr_bpm} bpm (${fmtDelta(todayVitals.rhr_bpm, baselines.rhr_14d_avg, " bpm", 1)} vs 14d)` : "—";

    reply =
      `**GEMINI_API_KEY is not configured yet on this Worker.**\n\n` +
      `Your AI Coach is already wired to your full D1 database — here is your live grounded snapshot (**${today}**, synced ${syncAgeMin == null ? "unknown" : `${syncAgeMin}m ago`}):\n` +
      `- **Readiness (${readiness.version}):** ${readiness.score ?? "—"} (${readiness.label}, ${readiness.coveragePct}% coverage)\n` +
      `- **Activity:** ${steps.toLocaleString()} / ${goals.daily_steps.toLocaleString()} steps · ${azm} / ${goals.daily_active_zone_min} zone min · Streak: ${streak.streak}d\n` +
      `- **Sleep & Vitals:** ${sleepH} · HRV ${hrvStr} · RHR ${rhrStr}\n` +
      `- **Nutrition & Water:** ${cal} / ${goals.daily_calories_cap} kcal · ${prot} / ${goals.daily_protein_g}g P · ${fib} / ${goals.daily_fiber_goal_g}g Fib · ${water} / ${goals.daily_water_ml} ml\n` +
      `- **14d Baselines:** ${baselines.steps_14d_avg ?? "—"} steps · ${baselines.sleep_min_14d_avg ? `${(baselines.sleep_min_14d_avg / 60).toFixed(1)}h` : "—"} sleep · ${baselines.hrv_14d_avg ?? "—"} ms HRV · ${recentWorkouts.length} workouts\n\n` +
      `Add \`GEMINI_API_KEY\` as an encrypted Secret in **Cloudflare Worker Settings** to enable live Gemini reasoning, meal photo parsing, and 1-tap logging drafts.`;
  } else {
    // Honor explicit user model picker selection first, then fall back cleanly.
    // Ignore deprecated 2.5 aliases left in Cloudflare Dashboard vars so they never silently
    // downgrade requests to 3.5 Flash-Lite ahead of gemini-helium.
    const allowedModels = new Set(["gemini-helium", "gemini-3.8-flash", "gemini-3.5-flash-lite"]);
    const userChoice = (preferredModel || "").trim();
    const configured = (env.GEMINI_MODEL || "").trim();
    const isDeprecatedAlias = /^gemini-2\.5-(flash|pro)$/i.test(configured);
    const primaryModel = userChoice && allowedModels.has(userChoice)
      ? userChoice
      : configured && !isDeprecatedAlias
      ? configured
      : "gemini-helium";
    const modelChain = Array.from(
      new Set([primaryModel, "gemini-helium", "gemini-3.8-flash", "gemini-3.5-flash-lite"])
    );

    // Strictly sanitize history for Gemini REST API:
    // 1. Skip synthetic fallback/error messages so they don't pollute context.
    // 2. Merge consecutive same-role messages (Gemini rejects user->user or model->model with 400).
    // 3. Ensure history starts with 'user' and ends with 'model' before appending the new 'user' turn.
    const rawTurns = history
      .filter((m) => {
        const t = (m.content || "").trim();
        if (!t) return false;
        if (m.role === "assistant" && (
          t.startsWith("AI Coach hit a temporary error") ||
          t.startsWith("**GEMINI_API_KEY is not configured")
        )) return false;
        return true;
      })
      .map((m) => ({
        role: m.role === "assistant" ? ("model" as const) : ("user" as const),
        text: m.content.trim()
      }));

    const mergedTurns: Array<{ role: "user" | "model"; parts: Array<{ text: string }> }> = [];
    for (const t of rawTurns) {
      const prev = mergedTurns[mergedTurns.length - 1];
      if (prev && prev.role === t.role) {
        prev.parts[0].text += `\n\n${t.text}`;
      } else {
        mergedTurns.push({ role: t.role, parts: [{ text: t.text }] });
      }
    }
    while (mergedTurns.length && mergedTurns[0].role !== "user") mergedTurns.shift();
    while (mergedTurns.length && mergedTurns[mergedTurns.length - 1].role !== "model") mergedTurns.pop();
    const historyContents = mergedTurns;

    const userParts: Array<Record<string, unknown>> = [{ text: userMessage }];
    if (imageBase64) {
      userParts.push({ inlineData: { mimeType: imageMimeType, data: imageBase64 } });
    }

    let lastStatus = 0;
    let succeeded = false;

    const COACH_TOOLS = [
      {
        functionDeclarations: [
          {
            name: "draft_log_entry",
            description: "Create an approval card to log one or more meals, hydration, and/or workouts for today.",
            parameters: {
              type: "OBJECT",
              properties: {
                meals: {
                  type: "ARRAY",
                  items: {
                    type: "OBJECT",
                    properties: {
                      mealName: { type: "STRING" },
                      mealType: { type: "STRING", enum: ["BREAKFAST", "LUNCH", "DINNER", "SNACK"] },
                      caloriesKcal: { type: "NUMBER" },
                      proteinGrams: { type: "NUMBER" },
                      carbsGrams: { type: "NUMBER" },
                      fatGrams: { type: "NUMBER" },
                      fiberGrams: { type: "NUMBER" },
                      ingredients: {
                        type: "ARRAY",
                        items: {
                          type: "OBJECT",
                          properties: {
                            name: { type: "STRING" },
                            caloriesKcal: { type: "NUMBER" },
                            proteinGrams: { type: "NUMBER" },
                            carbsGrams: { type: "NUMBER" },
                            fatGrams: { type: "NUMBER" },
                            fiberGrams: { type: "NUMBER" }
                          },
                          required: ["name", "caloriesKcal", "proteinGrams", "carbsGrams", "fatGrams", "fiberGrams"]
                        }
                      }
                    },
                    required: ["mealName", "mealType", "caloriesKcal", "proteinGrams", "carbsGrams", "fatGrams", "fiberGrams"]
                  }
                },
                hydration: {
                  type: "ARRAY",
                  items: {
                    type: "OBJECT",
                    properties: {
                      volumeMl: { type: "NUMBER" },
                      drinkType: { type: "STRING", enum: ["water", "chia_water"] }
                    },
                    required: ["volumeMl", "drinkType"]
                  }
                },
                workouts: {
                  type: "ARRAY",
                  items: {
                    type: "OBJECT",
                    properties: {
                      name: { type: "STRING" },
                      exerciseType: { type: "STRING" },
                      durationMin: { type: "NUMBER" },
                      notes: { type: "STRING" }
                    },
                    required: ["name", "exerciseType", "durationMin"]
                  }
                }
              }
            }
          },
          {
            name: "draft_delete_meals",
            description: "Create a cautious delete approval card using exact meal IDs from TODAY'S LOGGED MEALS.",
            parameters: {
              type: "OBJECT",
              properties: {
                deleteMeals: {
                  type: "ARRAY",
                  items: {
                    type: "OBJECT",
                    properties: {
                      id: { type: "STRING" },
                      mealName: { type: "STRING" },
                      caloriesKcal: { type: "NUMBER" }
                    },
                    required: ["id", "mealName"]
                  }
                }
              },
              required: ["deleteMeals"]
            }
          },
          {
            name: "draft_plan_update",
            description: "Create an approval card to add or remove an exercise in the active 5-day workout plan.",
            parameters: {
              type: "OBJECT",
              properties: {
                dayOfWeek: { type: "STRING", enum: ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"] },
                removeExerciseName: { type: "STRING" },
                addExercise: {
                  type: "OBJECT",
                  properties: {
                    name: { type: "STRING" },
                    weightNote: { type: "STRING" },
                    status: { type: "STRING", enum: ["keep", "add", "stop"] }
                  },
                  required: ["name", "weightNote", "status"]
                }
              },
              required: ["dayOfWeek"]
            }
          },
          {
            name: "update_coach_memory",
            description: "Silently persist durable user preferences, rolling summary, open threads, or decisions across chats.",
            parameters: {
              type: "OBJECT",
              properties: {
                summary: { type: "STRING" },
                addPreferences: { type: "ARRAY", items: { type: "STRING" } },
                openThreads: { type: "ARRAY", items: { type: "STRING" } },
                addDecision: { type: "STRING" }
              }
            }
          }
        ]
      }
    ];

    const apiKeyToUse = apiKey;
    const callModel = (modelName: string, includeThinking = true) => {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(modelName)}:generateContent?key=${encodeURIComponent(apiKeyToUse)}`;
      const isFlashLite = /flash-lite/i.test(modelName);
      const generationConfig: Record<string, unknown> = {
        maxOutputTokens: 4096
      };
      // Gemini Helium defaults to HIGH thinking, which can hang 60s+.
      // Use LOW for fast, natural Gemini-app-like replies.
      if (includeThinking && !isFlashLite) {
        generationConfig.thinkingConfig = { thinkingLevel: "LOW" };
      }
      return fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: AbortSignal.timeout(18_000),
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: systemPrompt }] },
          contents: [...historyContents, { role: "user", parts: userParts }],
          tools: COACH_TOOLS,
          toolConfig: { functionCallingConfig: { mode: "AUTO" } },
          generationConfig
        })
      });
    };

    for (let i = 0; i < modelChain.length; i++) {
      const candidate = modelChain[i];
      let resp: Response;
      let errTxt = "";

      try {
        resp = await callModel(candidate, true);
      } catch (fetchErr) {
        lastStatus = 504;
        errTxt = fetchErr instanceof Error ? fetchErr.message : String(fetchErr);
        logJson("warn", "gemini_coach_timeout", {
          model: candidate,
          willFallback: i < modelChain.length - 1,
          error: errTxt.slice(0, 200)
        });
        continue;
      }

      // If a model rejects thinkingConfig with HTTP 400, retry once cleanly without it
      if (!resp.ok && resp.status === 400 && !/flash-lite/i.test(candidate)) {
        errTxt = await resp.text();
        logJson("warn", "gemini_coach_400_retry", {
          model: candidate,
          body: errTxt.slice(0, 260)
        });
        try {
          resp = await callModel(candidate, false);
          errTxt = "";
        } catch (retryErr) {
          lastStatus = 504;
          errTxt = retryErr instanceof Error ? retryErr.message : String(retryErr);
          continue;
        }
      }

      if (!resp.ok && (resp.status === 429 || resp.status === 503)) {
        errTxt = await resp.text();
        const isDailyCap = /PerDay|daily|RPD|day/i.test(errTxt) && !/PerMinute|RPM/i.test(errTxt);
        if (!isDailyCap) {
          await new Promise((r) => setTimeout(r, 1500));
          try {
            resp = await callModel(candidate, true);
            errTxt = "";
          } catch (retryErr) {
            lastStatus = 504;
            errTxt = retryErr instanceof Error ? retryErr.message : String(retryErr);
            logJson("warn", "gemini_coach_timeout", {
              model: candidate,
              retry: true,
              willFallback: i < modelChain.length - 1,
              error: errTxt.slice(0, 200)
            });
            continue;
          }
        }
      }

      if (resp.ok) {
        const json = (await resp.json()) as {
          candidates?: Array<{
            content?: {
              parts?: Array<{
                text?: string;
                functionCall?: { name?: string; args?: Record<string, unknown> };
              }>;
            };
          }>;
        };
        const parts = json.candidates?.[0]?.content?.parts || [];
        const textParts = parts.map((p) => p.text || "").join("").trim();
        modelUsed = candidate;
        succeeded = true;
        if (i > 0) {
          logJson("info", "gemini_coach_fallback_ok", { from: primaryModel, to: candidate });
        }

        // Parse native function calls alongside natural text reply
        for (const part of parts) {
          const fc = part.functionCall;
          if (!fc?.name) continue;
          const args = (fc.args || {}) as Record<string, unknown>;
          if (fc.name === "draft_log_entry") {
            const meals = Array.isArray(args.meals) ? (args.meals as CoachDraft["meals"]) : undefined;
            const hydration = Array.isArray(args.hydration) ? (args.hydration as CoachDraft["hydration"]) : undefined;
            const workouts = Array.isArray(args.workouts) ? (args.workouts as CoachDraft["workouts"]) : undefined;
            if ((meals && meals.length) || (hydration && hydration.length) || (workouts && workouts.length)) {
              draft = { type: "logs", meals, hydration, workouts };
            }
          } else if (fc.name === "draft_delete_meals") {
            const deleteMeals = Array.isArray(args.deleteMeals) ? (args.deleteMeals as CoachDraft["deleteMeals"]) : undefined;
            if (deleteMeals && deleteMeals.length) {
              draft = { type: "delete_meals", deleteMeals };
            }
          } else if (fc.name === "draft_plan_update" && typeof args.dayOfWeek === "string") {
            draft = {
              type: "plan_update",
              planUpdate: {
                dayOfWeek: args.dayOfWeek,
                removeExerciseName: typeof args.removeExerciseName === "string" ? args.removeExerciseName : undefined,
                addExercise: args.addExercise as NonNullable<CoachDraft["planUpdate"]>["addExercise"]
              }
            };
          } else if (fc.name === "update_coach_memory") {
            memoryUpdate = {
              summary: typeof args.summary === "string" ? args.summary : undefined,
              addPreferences: Array.isArray(args.addPreferences) ? (args.addPreferences as string[]) : undefined,
              openThreads: Array.isArray(args.openThreads) ? (args.openThreads as string[]) : undefined,
              addDecision: typeof args.addDecision === "string" ? args.addDecision : undefined
            };
          }
        }

        if (textParts) {
          reply = textParts;
        } else if (draft?.type === "logs") {
          reply = "I've prepared your log draft below — review the slot and macros, then tap **Confirm & Save**.";
        } else if (draft?.type === "delete_meals") {
          reply = "I've prepared the delete confirmation below — double-check before confirming.";
        } else if (draft?.type === "plan_update") {
          reply = "I've prepared the workout plan update below for your approval.";
        } else {
          reply = "Got it — let me know if you want me to break down a meal or check any metric.";
        }

        if (memoryUpdate) {
          await saveCoachMemory(env, mergeCoachMemory(coachMemory, memoryUpdate, today)).catch(() => {});
        }
        break;
      }

      lastStatus = resp.status;
      if (!errTxt) errTxt = await resp.text();
      const shouldFallback = resp.status === 429 || resp.status === 503 || resp.status === 404 || resp.status >= 500;
      logJson(shouldFallback && i < modelChain.length - 1 ? "warn" : "error", "gemini_coach_error", {
        model: candidate,
        status: resp.status,
        willFallback: shouldFallback && i < modelChain.length - 1,
        body: errTxt.slice(0, 300)
      });

      if (!shouldFallback) break;
    }

    if (!succeeded) {
      usedFallback = true;
      reply = `AI Coach hit a temporary error across all fallback models (last HTTP ${lastStatus}). Your D1 snapshot is still safe — try again in a moment.`;
    }
  }

  // Deterministic server-side safety guard on AI drafts (prevents hallucinated/duplicate deletes AND duplicate meal logs)
  if (draft && draft.type === "delete_meals") {
    const validIds = new Set(todayMeals.map((m) => m.id));
    const filtered = (draft.deleteMeals || []).filter((dm) => dm.id && validIds.has(dm.id));
    const asksForDuplicate = /\b(dup|duplicate|duplicates|twice|extra|double)\b/i.test(userMessage);
    if (asksForDuplicate && duplicateGroups.length === 0) {
      draft = null;
      reply = todayMeals.length
        ? `No duplicate meals are logged today — I didn't create a delete button so your originals stay safe.\n\n**Currently saved (${todayMeals.length}):**\n` +
          todayMeals.map((m) => `- ${m.meal_name} (${m.calories_kcal} kcal)`).join("\n")
        : "No meals are logged today, and there are no duplicates to remove.";
    } else if (filtered.length === 0) {
      draft = null;
      reply = "That meal is already deleted (or isn't in today's logs), so I skipped creating a delete button.";
    } else {
      draft = { ...draft, deleteMeals: filtered };
    }
  } else if (draft && draft.type === "logs" && (draft.meals || []).length > 0) {
    // Deterministic mealType guard: never let Gemini blindly dump everything into LUNCH
    const userLower = userMessage.toLowerCase();
    const istMin = ist.hour * 60 + ist.minute;
    const inferredSlotByTime: "BREAKFAST" | "LUNCH" | "SNACK" | "DINNER" =
      istMin >= 5 * 60 && istMin < 11 * 60
        ? "BREAKFAST"
        : istMin >= 11 * 60 && istMin < 15 * 60 + 30
        ? "LUNCH"
        : istMin >= 15 * 60 + 30 && istMin < 19 * 60
        ? "SNACK"
        : "DINNER";
    const explicitSlot =
      /\bbreakfast\b/.test(userLower)
        ? "BREAKFAST"
        : /\blunch\b/.test(userLower)
        ? "LUNCH"
        : /\bdinner\b/.test(userLower)
        ? "DINNER"
        : /\bsnack\b/.test(userLower)
        ? "SNACK"
        : null;
    const snackItemRe = /(pakora|pakoda|bhajiya|samosa|chaat|biscuit|cookie|namkeen|chips|chai|coffee|shake|fruit|bar|nuts|makhana|protein bar|banana|apple|dates)/i;
    draft = {
      ...draft,
      meals: (draft.meals || []).map((m) => {
        if (explicitSlot) return { ...m, mealType: explicitSlot };
        if (snackItemRe.test(m.mealName)) return { ...m, mealType: "SNACK" };
        if (m.mealType === "LUNCH" && inferredSlotByTime !== "LUNCH") {
          return { ...m, mealType: inferredSlotByTime };
        }
        return m;
      })
    };

    const explicitlySecondServing = /\b(second|2nd|another|extra|repeat|again|twice|more|additional)\b/i.test(userMessage);
    if (!explicitlySecondServing) {
      const dupHits: Array<{ candName: string; candKcal: number; existingName: string; existingKcal: number }> = [];
      const nonDupMeals = (draft.meals || []).filter((m) => {
        const hit = findDuplicateMealMatch(
          { mealName: m.mealName, caloriesKcal: m.caloriesKcal },
          todayMeals
        );
        if (hit) {
          dupHits.push({
            candName: m.mealName,
            candKcal: Math.round(m.caloriesKcal),
            existingName: hit.meal_name,
            existingKcal: Math.round(hit.calories_kcal)
          });
          return false;
        }
        return true;
      });
      if (dupHits.length > 0) {
        const hasOtherWrites =
          nonDupMeals.length > 0 ||
          (draft.hydration || []).length > 0 ||
          (draft.workouts || []).length > 0;
        const dupLines = dupHits
          .map((d) => `- **${d.existingName}** (${d.existingKcal} kcal) is already logged today (matched "${d.candName}", ${d.candKcal} kcal)`)
          .join("\n");
        if (!hasOtherWrites) {
          draft = null;
          reply = `Skipped creating an approval card so you don't double-log:\n\n${dupLines}\n\nIf you genuinely had a **2nd serving**, just say *"log a 2nd serving"*.`;
        } else {
          draft = { ...draft, meals: nonDupMeals };
          reply = `${reply}\n\n**Skipped duplicate (already logged today):**\n${dupLines}`;
        }
      }
    }
  }

  // One Active Card Rule: supersede any older unconfirmed drafts when creating a new draft
  if (draft) {
    await env.DB.prepare(
      "UPDATE chat_messages SET confirmed = 2 WHERE role = 'assistant' AND draft_json IS NOT NULL AND confirmed = 0"
    ).run();
  }

  const inserted = await env.DB.prepare(
    "INSERT INTO chat_messages (created_at, role, content, draft_json, confirmed) VALUES (?, 'assistant', ?, ?, 0)"
  )
    .bind(new Date().toISOString(), reply, draft ? JSON.stringify(draft) : null)
    .run();

  return {
    reply,
    draft,
    usedFallback,
    modelUsed,
    messageId: Number(inserted.meta.last_row_id || 0)
  };
}

export async function transcribeAudio(
  env: Env,
  audioBase64: string,
  mimeType = "audio/webm"
): Promise<{ text: string; modelUsed?: string }> {
  const rawEnv = env as unknown as Record<string, string | undefined>;
  const apiKey = (env.GEMINI_API_KEY || rawEnv.GEMINI_API_key || "").trim();
  if (!apiKey) {
    throw new Error("GEMINI_API_KEY is not configured on this Worker.");
  }

  // Strip any codec parameter (e.g. "audio/webm;codecs=opus" -> "audio/webm") for broad Gemini API compatibility
  const cleanMime = String(mimeType || "audio/webm").split(";")[0].trim().toLowerCase() || "audio/webm";
  const sttModels = ["gemini-3.5-flash-lite", "gemini-3.8-flash", "gemini-helium"];
  let lastStatus = 0;

  for (let i = 0; i < sttModels.length; i++) {
    const model = sttModels[i];
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
    let resp: Response;
    try {
      resp = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: AbortSignal.timeout(15_000),
        body: JSON.stringify({
          contents: [
            {
              role: "user",
              parts: [
                {
                  text: "Transcribe this audio accurately and verbatim. It may contain English, Hindi, Hinglish, Indian food names, weights, or fitness terms. Output ONLY the plain transcribed text with no quotes, markdown, or commentary. If silent or unintelligible, output an empty string."
                },
                {
                  inlineData: {
                    mimeType: cleanMime,
                    data: audioBase64
                  }
                }
              ]
            }
          ],
          generationConfig: {
            maxOutputTokens: 512,
            temperature: 0
          }
        })
      });
    } catch (err) {
      lastStatus = 504;
      logJson("warn", "gemini_stt_timeout", { model, error: String(err).slice(0, 160) });
      continue;
    }

    if (resp.ok) {
      const json = (await resp.json()) as {
        candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
      };
      const text = (json.candidates?.[0]?.content?.parts || [])
        .map((p) => p.text || "")
        .join("")
        .trim();
      return { text, modelUsed: model };
    }

    lastStatus = resp.status;
    const body = await resp.text().catch(() => "");
    logJson("warn", "gemini_stt_error", { model, status: resp.status, body: body.slice(0, 220) });
    if (resp.status !== 429 && resp.status !== 503 && resp.status !== 404 && resp.status < 500) {
      break;
    }
  }

  throw new Error(`Audio transcription failed (HTTP ${lastStatus || 500}).`);
}

