import { Hono } from "hono";
import { z } from "zod";
import type { Env } from "./env";
import { getISTParts, logJson, shiftDateYmd } from "./env";
import {
  SESSION_COOKIE,
  buildLoginRedirectUrl,
  createOAuthState,
  deleteSession,
  exchangeCodeForSession,
  getAuthStatus,
  getSession,
  getValidGoogleAccessToken
} from "./auth";
import { computeCurrentStreak, getGoals, recomputeCustomScores } from "./algo";
import {
  createBodyMetricsLog,
  createHydrationLog,
  createMealLog,
  deleteMealLog,
  createWorkoutLog,
  safeReplaceMealLog
} from "./health-client";
import { runIncrementalSync } from "./sync";
import {
  createConversation,
  getCoachRequestState,
  getCoachStorageStats,
  getConversationMessages,
  listConversations,
  readCoachMemory,
  resetConversation,
  retryCoachRequest,
  submitCoachRequest,
  transcribeAudio
} from "./coach";

interface CoachDraft {
  type: "logs" | "plan_update" | "delete_meals";
  meals?: Array<{
    mealName: string;
    mealType: "BREAKFAST" | "LUNCH" | "DINNER" | "SNACK";
    caloriesKcal: number;
    proteinGrams: number;
    carbsGrams: number;
    fatGrams: number;
    fiberGrams: number;
  }>;
  hydration?: Array<{ volumeMl: number; drinkType: "water" | "chia_water" }>;
  workouts?: Array<{ name: string; exerciseType: string; durationMin: number; notes?: string }>;
  deleteMeals?: Array<{ id: string; mealName: string; caloriesKcal?: number }>;
  planUpdate?: {
    dayOfWeek: string;
    splitFocus?: string;
    addExercise?: { name: string; weightNote: string; status: "keep" | "add" | "stop" };
    removeExerciseName?: string;
  };
}

const app = new Hono<{ Bindings: Env }>();

// Structured error boundary
app.onError((err, c) => {
  logJson("error", "unhandled_api_error", { path: c.req.path, message: err.message });
  return c.json({ error: err.message || "Internal server error" }, 500);
});

// --- Auth Routes ---
app.get("/auth/login", async (c) => {
  if (!c.env.GOOGLE_CLIENT_ID) {
    return c.text("Missing GOOGLE_CLIENT_ID secret in Cloudflare Worker settings.", 500);
  }
  const url = new URL(c.req.url);
  const redirectUri = `${url.origin}/auth/callback`;
  const state = await createOAuthState(c.env);
  return c.redirect(buildLoginRedirectUrl(redirectUri, c.env.GOOGLE_CLIENT_ID, state), 302);
});

app.get("/auth/callback", async (c) => {
  const code = c.req.query("code");
  const state = c.req.query("state");
  const oauthError = c.req.query("error");
  if (oauthError) return c.text(`Google OAuth error: ${oauthError}`, 400);
  if (!code || !state) return c.text("Missing OAuth code or state.", 400);

  const url = new URL(c.req.url);
  const redirectUri = `${url.origin}/auth/callback`;
  const res = await exchangeCodeForSession(c.env, code, state, redirectUri);
  if ("error" in res) return c.text(res.error, res.status as 400 | 403 | 500);

  c.header(
    "Set-Cookie",
    `${SESSION_COOKIE}=${encodeURIComponent(res.sessionId)}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=2592000`
  );
  return c.redirect(`${url.origin}/`, 302);
});

app.get("/auth/logout", async (c) => {
  await deleteSession(c.req.header("Cookie"), c.env);
  const url = new URL(c.req.url);
  c.header("Set-Cookie", `${SESSION_COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`);
  return c.redirect(`${url.origin}/`, 302);
});

// Public health/status probe (no private user data!)
app.get("/api/health", async (c) => {
  const auth = await getAuthStatus(c.env);
  return c.json({
    ok: true,
    service: "fitness-hub",
    ist: getISTParts(),
    oauthConfigured: auth.secretsConfigured
  });
});

app.get("/api/me", async (c) => {
  const session = await getSession(c.req.header("Cookie"), c.env);
  const auth = await getAuthStatus(c.env);
  return c.json({
    authenticated: Boolean(session),
    email: session?.email || null,
    googleConnected: auth.connected,
    hasRefreshToken: auth.hasRefreshToken,
    secretsConfigured: auth.secretsConfigured
  });
});

// Auth middleware for all protected /api/* routes
app.use("/api/*", async (c, next) => {
  const p = c.req.path;
  if (p === "/api/health" || p === "/api/me") return next();
  const session = await getSession(c.req.header("Cookie"), c.env);
  if (!session) {
    return c.json({ error: "Unauthorized. Please sign in with Google." }, 401);
  }
  return next();
});

// --- Dashboard & Read Endpoints (Instant D1 SQL Reads!) ---
app.get("/api/today", async (c) => {
  const ist = getISTParts();
  const date = c.req.query("date") || ist.dateStr;

  const [goals, activity, score, sleep, vitals, meals, water, workouts, bodyLatest, syncState, streak] =
    await Promise.all([
      getGoals(c.env),
      c.env.DB.prepare("SELECT * FROM daily_activity WHERE date = ?").bind(date).first(),
      c.env.DB.prepare("SELECT * FROM daily_custom_scores WHERE date = ?").bind(date).first(),
      c.env.DB.prepare("SELECT * FROM sleep_sessions WHERE date = ? ORDER BY (deep_min + rem_min + light_min) DESC, duration_min DESC LIMIT 1").bind(date).first(),
      c.env.DB.prepare("SELECT * FROM vitals_daily WHERE date = ?").bind(date).first(),
      c.env.DB.prepare("SELECT * FROM nutrition_logs WHERE date = ? ORDER BY start_time DESC").bind(date).all(),
      c.env.DB.prepare("SELECT * FROM hydration_logs WHERE date = ? ORDER BY start_time DESC").bind(date).all(),
      c.env.DB.prepare("SELECT * FROM workouts WHERE date = ? ORDER BY start_time DESC").bind(date).all(),
      c.env.DB.prepare("SELECT * FROM body_metrics ORDER BY sample_time DESC LIMIT 1").first(),
      c.env.DB.prepare("SELECT * FROM sync_state WHERE metric_name = 'all'").first(),
      computeCurrentStreak(c.env)
    ]);

  const sc = score as { custom_readiness_score?: number | null; hrv_zscore_14d?: number | null; rhr_zscore_14d?: number | null; calories_in?: number | null } | null;
  const sl = sleep as { efficiency_pct?: number | null; duration_min?: number | null } | null;
  const vt = vitals as { hrv_ms?: number | null; rhr_bpm?: number | null; spo2_pct?: number | null } | null;
  const act = activity as { steps?: number | null } | null;
  const syncRow = syncState as { last_success_at?: string | null; notes?: string | null } | null;

  const components = [
    { key: "sleep", label: "Sleep Efficiency", weight: 0.35, value: sl?.efficiency_pct ?? null, unit: "%", status: sl?.efficiency_pct != null ? "ok" : "missing" },
    { key: "hrv",   label: "Overnight HRV",    weight: 0.35, value: vt?.hrv_ms ?? null,         unit: "ms", status: vt?.hrv_ms != null ? "ok" : "missing" },
    { key: "rhr",   label: "Resting HR",       weight: 0.20, value: vt?.rhr_bpm ?? null,        unit: "bpm", status: vt?.rhr_bpm != null ? "ok" : "missing" },
    { key: "spo2",  label: "Blood Oxygen",     weight: 0.10, value: vt?.spo2_pct ?? null,       unit: "%", status: vt?.spo2_pct != null ? "ok" : "missing" }
  ];
  const presentWeight = components.filter((cm) => cm.status === "ok").reduce((s, cm) => s + cm.weight, 0);
  const coveragePct = Math.round(presentWeight * 100);
  const readinessScore = sc?.custom_readiness_score != null ? Math.round(sc.custom_readiness_score) : null;
  const readiness = {
    score: readinessScore,
    label: readinessScore == null ? "Insufficient data" : readinessScore >= 80 ? "Ready to push" : readinessScore >= 60 ? "Good to train" : "Take it easy",
    confidence: coveragePct >= 80 ? "high" : coveragePct >= 50 ? "medium" : "low",
    data_coverage_pct: coveragePct,
    algorithm_version: "readiness-v2",
    components
  };

  const ageMinutes = syncRow?.last_success_at
    ? Math.max(0, Math.round((Date.now() - Date.parse(syncRow.last_success_at)) / 60_000))
    : null;
  const freshness = {
    lastSyncedAt: syncRow?.last_success_at ?? null,
    ageMinutes,
    stale: ageMinutes == null || ageMinutes > 90
  };
  const missingness = {
    activity: !act ? "unsynced" : (act.steps ?? 0) === 0 ? "zero" : "present",
    sleep: !sl ? "unsynced" : (sl.duration_min ?? 0) === 0 ? "zero" : "present",
    vitals: !vt ? "unsynced" : "present",
    nutrition: (meals.results || []).length === 0 ? "unsynced" : "present",
    hydration: (water.results || []).length === 0 ? "unsynced" : "present"
  };

  return c.json({
    date,
    ist,
    goals,
    activity,
    score,
    sleep,
    vitals,
    readiness,
    freshness,
    missingness,
    meals: meals.results || [],
    hydration: water.results || [],
    workouts: workouts.results || [],
    bodyLatest,
    syncState,
    streak
  });
});

app.get("/api/sleep", async (c) => {
  const days = Math.min(365, Math.max(7, Number(c.req.query("days") || 30)));
  const start = shiftDateYmd(getISTParts().dateStr, -days + 1);
  const rows = await c.env.DB.prepare(
    "SELECT * FROM sleep_sessions WHERE date >= ? ORDER BY date DESC, (deep_min + rem_min + light_min) DESC, duration_min DESC"
  ).bind(start).all();
  return c.json({ days, sessions: rows.results || [] });
});

app.get("/api/activity", async (c) => {
  const days = Math.min(365, Math.max(7, Number(c.req.query("days") || 30)));
  const start = shiftDateYmd(getISTParts().dateStr, -days + 1);
  const [daily, workouts, detected] = await Promise.all([
    c.env.DB.prepare("SELECT * FROM daily_activity WHERE date >= ? ORDER BY date ASC").bind(start).all(),
    c.env.DB.prepare("SELECT * FROM workouts WHERE date >= ? ORDER BY start_time DESC").bind(start).all(),
    c.env.DB.prepare("SELECT * FROM detected_activities WHERE date >= ? ORDER BY start_time DESC").bind(start).all()
  ]);
  return c.json({
    days,
    daily: daily.results || [],
    workouts: workouts.results || [],
    detected: detected.results || []
  });
});

app.get("/api/vitals", async (c) => {
  const days = Math.min(365, Math.max(7, Number(c.req.query("days") || 30)));
  const start = shiftDateYmd(getISTParts().dateStr, -days + 1);
  const [vitals, scores, body] = await Promise.all([
    c.env.DB.prepare("SELECT * FROM vitals_daily WHERE date >= ? ORDER BY date ASC").bind(start).all(),
    c.env.DB.prepare("SELECT date, hrv_zscore_14d, rhr_zscore_14d, custom_readiness_score FROM daily_custom_scores WHERE date >= ? ORDER BY date ASC").bind(start).all(),
    c.env.DB.prepare("SELECT * FROM body_metrics WHERE date >= ? ORDER BY sample_time DESC").bind(start).all()
  ]);
  return c.json({
    days,
    vitals: vitals.results || [],
    scores: scores.results || [],
    body: body.results || []
  });
});

app.get("/api/diet/history", async (c) => {
  const days = Math.min(365, Math.max(7, Number(c.req.query("days") || 90)));
  const start = shiftDateYmd(getISTParts().dateStr, -days + 1);
  const [scores, goals] = await Promise.all([
    c.env.DB.prepare(
      "SELECT date, calories_in, protein_g, carbs_g, fat_g, fiber_g, water_ml, net_deficit_kcal FROM daily_custom_scores WHERE date >= ? ORDER BY date ASC"
    ).bind(start).all(),
    getGoals(c.env)
  ]);
  return c.json({ days, daily: scores.results || [], goals });
});

// --- Sync Control ---
app.post("/api/sync/run", async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as { triggerType?: "open" | "manual" | "backfill"; lookbackDays?: number };
  const trigger = body.triggerType || "manual";
  const lookback = trigger === "backfill"
    ? Math.min(90, Math.max(7, Number(body.lookbackDays || 60)))
    : Math.min(60, Math.max(1, Number(body.lookbackDays || 2)));
  const summary = await runIncrementalSync(c.env, trigger, lookback);
  return c.json(summary, summary.status === "error" ? 502 : 200);
});

app.get("/api/sync/runs", async (c) => {
  const [runs, state] = await Promise.all([
    c.env.DB.prepare("SELECT * FROM sync_runs ORDER BY id DESC LIMIT 20").all(),
    c.env.DB.prepare("SELECT * FROM sync_state ORDER BY metric_name").all()
  ]);
  return c.json({ runs: runs.results || [], state: state.results || [] });
});

// --- Write-Back Logging (Google Health v4 first, then D1!) ---
const hydrationSchema = z.object({
  volumeMl: z.number().int().positive().max(5000),
  drinkType: z.enum(["water", "chia_water"]).default("water"),
  startIso: z.string().optional()
});

app.post("/api/log/hydration", async (c) => {
  const parsed = hydrationSchema.safeParse(await c.req.json());
  if (!parsed.success) return c.json({ error: parsed.error.flatten() }, 400);

  const tokenRes = await getValidGoogleAccessToken(c.env);
  if ("error" in tokenRes) return c.json({ error: tokenRes.error }, tokenRes.status as 401 | 500);

  const created = await createHydrationLog(tokenRes.token, parsed.data.volumeMl, parsed.data.startIso);
  const date = getISTParts(Date.parse(created.startTime)).dateStr;
  await c.env.DB.prepare(
    "INSERT INTO hydration_logs (id, date, start_time, end_time, volume_ml, drink_type, source, updated_at) VALUES (?, ?, ?, ?, ?, ?, 'manual', ?)"
  ).bind(created.id, date, created.startTime, created.endTime, parsed.data.volumeMl, parsed.data.drinkType, new Date().toISOString()).run();

  await recomputeCustomScores(c.env, [date]);
  return c.json({ saved: true, id: created.id, date });
});

const mealSchema = z.object({
  mealName: z.string().min(1).max(200),
  mealType: z.enum(["BREAKFAST", "LUNCH", "DINNER", "SNACK"]).default("SNACK"),
  caloriesKcal: z.number().min(0).max(5000),
  proteinGrams: z.number().min(0).max(400).default(0),
  carbsGrams: z.number().min(0).max(800).default(0),
  fatGrams: z.number().min(0).max(300).default(0),
  fiberGrams: z.number().min(0).max(150).default(0),
  source: z.enum(["manual", "chat", "photo"]).default("manual"),
  replaceId: z.string().optional(),
  startIso: z.string().optional()
});

app.post("/api/log/meal", async (c) => {
  const parsed = mealSchema.safeParse(await c.req.json());
  if (!parsed.success) return c.json({ error: parsed.error.flatten() }, 400);

  const tokenRes = await getValidGoogleAccessToken(c.env);
  if ("error" in tokenRes) return c.json({ error: tokenRes.error }, tokenRes.status as 401 | 500);

  const d = parsed.data;
  const created = d.replaceId
    ? await safeReplaceMealLog(tokenRes.token, d.replaceId, d)
    : await createMealLog(tokenRes.token, d);

  if (d.replaceId) {
    await c.env.DB.prepare("DELETE FROM nutrition_logs WHERE id = ?").bind(d.replaceId).run();
  }

  const date = getISTParts(Date.parse(created.startTime)).dateStr;
  await c.env.DB.prepare(
    `INSERT INTO nutrition_logs (id, date, start_time, end_time, meal_type, meal_name, calories_kcal, protein_g, carbs_g, fat_g, fiber_g, source, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).bind(
    created.id, date, created.startTime, created.endTime,
    d.mealType, d.mealName, Math.round(d.caloriesKcal), d.proteinGrams, d.carbsGrams, d.fatGrams, d.fiberGrams, d.source, new Date().toISOString()
  ).run();

  await recomputeCustomScores(c.env, [date]);
  return c.json({ saved: true, id: created.id, date });
});

interface MealSnapshot {
  id: string;
  date: string;
  start_time: string;
  end_time: string;
  meal_type: string;
  meal_name: string;
  calories_kcal: number;
  protein_g: number;
  carbs_g: number;
  fat_g: number;
  fiber_g: number;
  source: string;
}

async function deleteMealById(
  env: Env,
  id: string
): Promise<{ found: boolean; date?: string; mealName?: string; googleDeleted: boolean; snapshot?: MealSnapshot }> {
  const row = await env.DB.prepare(
    "SELECT id, date, start_time, end_time, meal_type, meal_name, calories_kcal, protein_g, carbs_g, fat_g, fiber_g, source FROM nutrition_logs WHERE id = ?"
  ).bind(id).first<MealSnapshot>();
  if (!row) return { found: false, googleDeleted: false };

  let googleDeleted = false;
  if (id.startsWith("users/")) {
    const tokenRes = await getValidGoogleAccessToken(env);
    if (!("error" in tokenRes)) {
      const del = await deleteMealLog(tokenRes.token, id);
      googleDeleted = del.deleted;
    }
  }

  await env.DB.prepare(
    `CREATE TABLE IF NOT EXISTS deleted_logs (
      id TEXT PRIMARY KEY,
      kind TEXT NOT NULL,
      deleted_at TEXT NOT NULL
    )`
  ).run();
  await env.DB.batch([
    env.DB.prepare(
      "INSERT OR REPLACE INTO deleted_logs (id, kind, deleted_at) VALUES (?, 'nutrition', ?)"
    ).bind(id, new Date().toISOString()),
    env.DB.prepare("DELETE FROM nutrition_logs WHERE id = ?").bind(id)
  ]);
  await recomputeCustomScores(env, [row.date]);
  return { found: true, date: row.date, mealName: row.meal_name, googleDeleted, snapshot: row };
}

app.post("/api/log/meal/delete", async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as { id?: string };
  const id = String(body.id || "").trim();
  if (!id) return c.json({ error: "Missing meal id" }, 400);
  const res = await deleteMealById(c.env, id);
  if (!res.found) return c.json({ error: "Meal not found" }, 404);
  return c.json({
    deleted: true,
    id,
    date: res.date,
    mealName: res.mealName,
    googleDeleted: res.googleDeleted,
    snapshot: res.snapshot
  });
});

app.post("/api/log/meal/restore", async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as { snapshot?: MealSnapshot };
  const s = body.snapshot;
  if (!s || !s.id || !s.date) return c.json({ error: "Missing meal snapshot" }, 400);
  await c.env.DB.prepare(
    `CREATE TABLE IF NOT EXISTS deleted_logs (
      id TEXT PRIMARY KEY,
      kind TEXT NOT NULL,
      deleted_at TEXT NOT NULL
    )`
  ).run();
  await c.env.DB.batch([
    c.env.DB.prepare("DELETE FROM deleted_logs WHERE id = ?").bind(s.id),
    c.env.DB.prepare(
      `INSERT OR REPLACE INTO nutrition_logs
       (id, date, start_time, end_time, meal_type, meal_name, calories_kcal, protein_g, carbs_g, fat_g, fiber_g, source, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).bind(
      s.id, s.date, s.start_time, s.end_time,
      s.meal_type || "SNACK", s.meal_name, Math.round(s.calories_kcal || 0),
      s.protein_g || 0, s.carbs_g || 0, s.fat_g || 0, s.fiber_g || 0,
      s.source || "manual", new Date().toISOString()
    )
  ]);
  await recomputeCustomScores(c.env, [s.date]);
  return c.json({ restored: true, id: s.id, mealName: s.meal_name });
});

app.post("/api/log/meal/update", async (c) => {
  const schema = z.object({
    id: z.string().min(1),
    mealType: z.enum(["BREAKFAST", "LUNCH", "DINNER", "SNACK"]).optional(),
    mealName: z.string().min(1).max(160).optional(),
    caloriesKcal: z.number().nonnegative().max(10000).optional(),
    proteinGrams: z.number().nonnegative().max(500).optional(),
    carbsGrams: z.number().nonnegative().max(1000).optional(),
    fatGrams: z.number().nonnegative().max(500).optional(),
    fiberGrams: z.number().nonnegative().max(200).optional()
  });
  const parsed = schema.safeParse(await c.req.json().catch(() => ({})));
  if (!parsed.success) return c.json({ error: parsed.error.flatten() }, 400);

  const d = parsed.data;
  const row = await c.env.DB.prepare(
    "SELECT id, date, meal_type, meal_name, calories_kcal, protein_g, carbs_g, fat_g, fiber_g FROM nutrition_logs WHERE id = ?"
  ).bind(d.id).first<{
    id: string; date: string; meal_type: string; meal_name: string;
    calories_kcal: number; protein_g: number; carbs_g: number; fat_g: number; fiber_g: number;
  }>();
  if (!row) return c.json({ error: "Meal not found" }, 404);

  await c.env.DB.prepare(
    `UPDATE nutrition_logs
     SET meal_type = ?, meal_name = ?, calories_kcal = ?, protein_g = ?, carbs_g = ?, fat_g = ?, fiber_g = ?, updated_at = ?
     WHERE id = ?`
  ).bind(
    d.mealType ?? row.meal_type,
    d.mealName ?? row.meal_name,
    d.caloriesKcal != null ? Math.round(d.caloriesKcal) : row.calories_kcal,
    d.proteinGrams ?? row.protein_g,
    d.carbsGrams ?? row.carbs_g,
    d.fatGrams ?? row.fat_g,
    d.fiberGrams ?? row.fiber_g,
    new Date().toISOString(),
    d.id
  ).run();

  await recomputeCustomScores(c.env, [row.date]);
  return c.json({
    updated: true,
    id: d.id,
    date: row.date,
    mealType: d.mealType ?? row.meal_type,
    mealName: d.mealName ?? row.meal_name
  });
});

const workoutSchema = z.object({
  name: z.string().min(1).max(120),
  exerciseType: z.string().default("STRENGTH_TRAINING"),
  durationMin: z.number().int().min(1).max(600),
  notes: z.string().optional()
});

app.post("/api/log/workout", async (c) => {
  const parsed = workoutSchema.safeParse(await c.req.json());
  if (!parsed.success) return c.json({ error: parsed.error.flatten() }, 400);

  const tokenRes = await getValidGoogleAccessToken(c.env);
  if ("error" in tokenRes) return c.json({ error: tokenRes.error }, tokenRes.status as 401 | 500);

  const d = parsed.data;
  const created = await createWorkoutLog(tokenRes.token, d.name, d.exerciseType, d.durationMin, d.notes);
  const date = getISTParts(Date.parse(created.startTime)).dateStr;
  await c.env.DB.prepare(
    "INSERT INTO workouts (id, date, name, exercise_type, start_time, end_time, duration_min, active_kcal, has_gps, notes, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, 0, 0, ?, ?)"
  ).bind(created.id, date, d.name, d.exerciseType, created.startTime, created.endTime, d.durationMin, d.notes || null, new Date().toISOString()).run();

  await recomputeCustomScores(c.env, [date]);
  return c.json({ saved: true, id: created.id, date });
});

const bodySchema = z.object({
  weightKg: z.number().positive().max(300).optional(),
  bodyFatPct: z.number().positive().max(70).optional()
});

app.post("/api/log/body", async (c) => {
  const parsed = bodySchema.safeParse(await c.req.json());
  if (!parsed.success || (!parsed.data.weightKg && !parsed.data.bodyFatPct)) {
    return c.json({ error: "Provide weightKg and/or bodyFatPct" }, 400);
  }
  const tokenRes = await getValidGoogleAccessToken(c.env);
  if ("error" in tokenRes) return c.json({ error: tokenRes.error }, tokenRes.status as 401 | 500);

  const nowIso = new Date().toISOString();
  const created = await createBodyMetricsLog(tokenRes.token, parsed.data.weightKg, parsed.data.bodyFatPct, nowIso);
  const id = created.weightId || created.bodyFatId || `bm_${Date.now()}`;
  await c.env.DB.prepare(
    "INSERT INTO body_metrics (id, date, sample_time, weight_kg, body_fat_pct, source, updated_at) VALUES (?, ?, ?, ?, ?, 'manual', ?)"
  ).bind(id, getISTParts().dateStr, nowIso, parsed.data.weightKg ?? null, parsed.data.bodyFatPct ?? null, nowIso).run();

  return c.json({ saved: true, id });
});

// --- Goals, Workout Plan & Rules ---
app.get("/api/plan", async (c) => {
  const [goals, plans, rules] = await Promise.all([
    getGoals(c.env),
    c.env.DB.prepare("SELECT * FROM workout_plans ORDER BY day_order").all(),
    c.env.DB.prepare("SELECT * FROM coach_rules ORDER BY id").all()
  ]);
  return c.json({ goals, plans: plans.results || [], rules: rules.results || [] });
});

const GUIDE_FALLBACK: Record<number, { split_name: string; url: string }> = {
  1: { split_name: "Upper", url: "/guides/upper.jpg" },
  2: { split_name: "Lower", url: "/guides/lower.jpg" },
  3: { split_name: "Pull",  url: "/guides/pull.jpg" },
  4: { split_name: "Push",  url: "/guides/push.jpg" },
  5: { split_name: "Legs",  url: "/guides/legs.jpg" }
};

app.get("/api/guides", async (c) => {
  const rows = await c.env.DB.prepare(
    "SELECT day_order, split_name, mime_type, updated_at FROM workout_guides ORDER BY day_order"
  ).all<{ day_order: number; split_name: string; mime_type: string; updated_at: string }>().catch(() => ({ results: [] }));
  const d1Map = new Map((rows.results || []).map((r) => [r.day_order, r]));
  const guides = [1, 2, 3, 4, 5].map((dayOrder) => {
    const row = d1Map.get(dayOrder);
    return {
      day_order: dayOrder,
      split_name: row?.split_name || GUIDE_FALLBACK[dayOrder].split_name,
      source: row ? "d1" : "asset",
      url: GUIDE_FALLBACK[dayOrder].url,
      updated_at: row?.updated_at || null
    };
  });
  return c.json({ guides });
});

app.get("/api/guides/:dayOrder", async (c) => {
  const dayOrder = Number(c.req.param("dayOrder"));
  if (!GUIDE_FALLBACK[dayOrder]) return c.json({ error: "Invalid dayOrder (expected 1-5)" }, 400);
  const row = await c.env.DB.prepare(
    "SELECT day_order, split_name, mime_type, image_data_url, updated_at FROM workout_guides WHERE day_order = ?"
  ).bind(dayOrder).first<{
    day_order: number; split_name: string; mime_type: string; image_data_url: string; updated_at: string;
  }>().catch(() => null);
  if (row) {
    return c.json({ ...row, source: "d1", fallbackUrl: GUIDE_FALLBACK[dayOrder].url });
  }
  return c.json({
    day_order: dayOrder,
    split_name: GUIDE_FALLBACK[dayOrder].split_name,
    mime_type: "image/jpeg",
    image_data_url: null,
    url: GUIDE_FALLBACK[dayOrder].url,
    source: "asset"
  });
});

const goalsPatchSchema = z.object({
  daily_calories_cap_min: z.number().int().min(1000).max(5000).optional(),
  daily_calories_cap: z.number().int().min(1000).max(5000).optional(),
  daily_protein_g: z.number().int().min(30).max(400).optional(),
  daily_fiber_min_g: z.number().int().min(5).max(100).optional(),
  daily_fiber_goal_g: z.number().int().min(5).max(100).optional(),
  daily_water_ml: z.number().int().min(500).max(8000).optional(),
  daily_steps: z.number().int().min(1000).max(50000).optional(),
  daily_active_zone_min: z.number().int().min(5).max(300).optional(),
  daily_sleep_hours: z.number().min(4).max(12).optional(),
  target_weight_kg: z.number().min(35).max(200).optional()
});

app.put("/api/goals", async (c) => {
  const parsed = goalsPatchSchema.safeParse(await c.req.json());
  if (!parsed.success) return c.json({ error: parsed.error.flatten() }, 400);
  const current = await getGoals(c.env);
  const next = { ...current, ...parsed.data };
  await c.env.DB.prepare(
    `UPDATE goals SET daily_calories_cap_min=?, daily_calories_cap=?, daily_protein_g=?, daily_fiber_min_g=?,
     daily_fiber_goal_g=?, daily_water_ml=?, daily_steps=?, daily_active_zone_min=?, daily_sleep_hours=?,
     target_weight_kg=?, updated_at=? WHERE id=1`
  ).bind(
    next.daily_calories_cap_min, next.daily_calories_cap, next.daily_protein_g, next.daily_fiber_min_g,
    next.daily_fiber_goal_g, next.daily_water_ml, next.daily_steps, next.daily_active_zone_min,
    next.daily_sleep_hours, next.target_weight_kg, new Date().toISOString()
  ).run();
  await recomputeCustomScores(c.env, [getISTParts().dateStr]);
  return c.json({ saved: true, goals: next });
});

app.post("/api/rules", async (c) => {
  const body = z.object({
    category: z.enum(["meal", "choix", "output", "streak", "tone"]),
    title: z.string().min(2).max(120),
    rule_text: z.string().min(3).max(1000)
  }).safeParse(await c.req.json());
  if (!body.success) return c.json({ error: body.error.flatten() }, 400);
  const res = await c.env.DB.prepare(
    "INSERT INTO coach_rules (category, title, rule_text, is_active, updated_at) VALUES (?, ?, ?, 1, ?)"
  ).bind(body.data.category, body.data.title, body.data.rule_text, new Date().toISOString()).run();
  return c.json({ saved: true, id: res.meta.last_row_id });
});

app.patch("/api/rules/:id", async (c) => {
  const id = Number(c.req.param("id"));
  const body = z.object({ is_active: z.boolean() }).safeParse(await c.req.json());
  if (!body.success) return c.json({ error: body.error.flatten() }, 400);
  await c.env.DB.prepare("UPDATE coach_rules SET is_active=?, updated_at=? WHERE id=?").bind(body.data.is_active ? 1 : 0, new Date().toISOString(), id).run();
  return c.json({ saved: true });
});

// --- AI Coach Conversations, Durable Requests & Storage Stats ---
app.get("/api/coach/conversations", async (c) => {
  const [conversations, storage] = await Promise.all([
    listConversations(c.env),
    getCoachStorageStats(c.env)
  ]);
  return c.json({ conversations, storage });
});

app.post("/api/coach/conversations", async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as { title?: string };
  const conversation = await createConversation(c.env, (body.title || "New chat").trim().slice(0, 80));
  return c.json({ conversation });
});

app.get("/api/coach/conversations/:id/messages", async (c) => {
  const id = c.req.param("id");
  const data = await getConversationMessages(c.env, id);
  return c.json(data);
});

app.post("/api/coach/conversations/:id/reset", async (c) => {
  const id = c.req.param("id");
  const out = await resetConversation(c.env, id);
  return c.json(out);
});

app.get("/api/coach/requests/:requestId", async (c) => {
  const requestId = c.req.param("requestId");
  const state = await getCoachRequestState(c.env, requestId);
  if (!state) return c.json({ error: "Request not found" }, 404);
  return c.json(state);
});

app.post("/api/coach/requests/:requestId/retry", async (c) => {
  const requestId = c.req.param("requestId");
  const result = await retryCoachRequest(c.env, requestId);
  if (!result) return c.json({ error: "Request not found" }, 404);
  if (result.background) {
    c.executionCtx?.waitUntil(result.background.catch(() => {}));
    const finalView = await result.background;
    return c.json(finalView);
  }
  return c.json(result.view);
});

app.get("/api/coach/storage", async (c) => {
  const storage = await getCoachStorageStats(c.env);
  return c.json(storage);
});

app.get("/api/coach/messages", async (c) => {
  const convId = c.req.query("conversationId") || "default";
  const data = await getConversationMessages(c.env, convId);
  return c.json(data);
});

app.get("/api/coach/memory", async (c) => {
  const memory = await readCoachMemory(c.env);
  return c.json({ memory });
});

app.post("/api/coach/reset", async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as { conversationId?: string };
  const out = await resetConversation(c.env, body.conversationId || "default");
  return c.json(out);
});

app.post("/api/coach/transcribe", async (c) => {
  const body = z.object({
    audioBase64: z.string().min(1).max(8_000_000),
    mimeType: z.string().max(100).optional()
  }).safeParse(await c.req.json());
  if (!body.success) return c.json({ error: body.error.flatten() }, 400);

  const out = await transcribeAudio(c.env, body.data.audioBase64, body.data.mimeType || "audio/webm");
  return c.json(out);
});

app.post("/api/coach/chat", async (c) => {
  const body = z.object({
    message: z.string().min(1).max(12_000),
    imageBase64: z.string().max(4_000_000).optional(),
    imageMimeType: z.string().optional(),
    model: z.string().max(80).optional(),
    conversationId: z.string().min(1).max(120).optional(),
    requestId: z.string().min(6).max(120).optional(),
    clientMessageId: z.string().min(6).max(120).optional()
  }).safeParse(await c.req.json());
  if (!body.success) return c.json({ error: body.error.flatten() }, 400);

  const requestId = body.data.requestId || body.data.clientMessageId || `req_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
  const { view, isDuplicate, background } = await submitCoachRequest(c.env, {
    requestId,
    conversationId: body.data.conversationId || "default",
    message: body.data.message,
    imageBase64: body.data.imageBase64,
    imageMimeType: body.data.imageMimeType,
    model: body.data.model
  });

  if (isDuplicate || !background) {
    return c.json(view);
  }

  // Ensure the Worker completes generation and persists the canonical result in D1
  // even if the client disconnects, switches tabs, or locks the phone.
  c.executionCtx?.waitUntil(background.catch(() => {}));
  const finalView = await background;
  return c.json(finalView);
});

app.post("/api/coach/confirm/:messageId", async (c) => {
  const messageId = Number(c.req.param("messageId"));
  const row = await c.env.DB.prepare("SELECT * FROM chat_messages WHERE id = ?").bind(messageId).first<{
    id: number; draft_json: string | null; confirmed: number;
  }>();
  if (!row || !row.draft_json) return c.json({ error: "No pending draft found for this message." }, 404);
  if (row.confirmed === 1) return c.json({ error: "Already confirmed & saved." }, 409);
  if (row.confirmed === 2) return c.json({ error: "This card expired because a newer draft was created." }, 409);

  // Atomic claim prevents double-clicks / concurrent requests from writing duplicates
  const claim = await c.env.DB.prepare(
    "UPDATE chat_messages SET confirmed = 1 WHERE id = ? AND confirmed = 0"
  ).bind(messageId).run();
  if (!claim.meta.changes) {
    return c.json({ error: "Already confirmed or expired." }, 409);
  }

  const body = (await c.req.json().catch(() => ({}))) as { draft?: CoachDraft; forceDuplicate?: boolean };
  const draft = (body.draft && body.draft.type ? body.draft : JSON.parse(row.draft_json)) as CoachDraft;
  const saved: string[] = [];
  const deletedSnapshots: MealSnapshot[] = [];
  const today = getISTParts().dateStr;
  let wroteAny = false;

  try {
    if (draft.type === "logs") {
      const tokenRes = await getValidGoogleAccessToken(c.env);
      if ("error" in tokenRes) {
        await c.env.DB.prepare("UPDATE chat_messages SET confirmed = 0 WHERE id = ?").bind(messageId).run();
        return c.json({ error: tokenRes.error }, tokenRes.status as 401 | 500);
      }

      for (const m of draft.meals || []) {
        const created = await createMealLog(tokenRes.token, m);
        wroteAny = true;
        await c.env.DB.prepare(
          `INSERT OR REPLACE INTO nutrition_logs (id, date, start_time, end_time, meal_type, meal_name, calories_kcal, protein_g, carbs_g, fat_g, fiber_g, source, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'chat', ?)`
        ).bind(
          created.id, today, created.startTime, created.endTime,
          m.mealType, m.mealName, Math.round(m.caloriesKcal), m.proteinGrams, m.carbsGrams, m.fatGrams, m.fiberGrams, new Date().toISOString()
        ).run();
        saved.push(`Meal: ${m.mealName}`);
      }
      for (const h of draft.hydration || []) {
        const created = await createHydrationLog(tokenRes.token, h.volumeMl);
        wroteAny = true;
        await c.env.DB.prepare(
          "INSERT OR REPLACE INTO hydration_logs (id, date, start_time, end_time, volume_ml, drink_type, source, updated_at) VALUES (?, ?, ?, ?, ?, ?, 'chat', ?)"
        ).bind(created.id, today, created.startTime, created.endTime, h.volumeMl, h.drinkType || "water", new Date().toISOString()).run();
        saved.push(`Water: ${h.volumeMl} ml`);
      }
      for (const w of draft.workouts || []) {
        const created = await createWorkoutLog(tokenRes.token, w.name, w.exerciseType || "STRENGTH_TRAINING", w.durationMin || 45, w.notes);
        wroteAny = true;
        await c.env.DB.prepare(
          "INSERT OR REPLACE INTO workouts (id, date, name, exercise_type, start_time, end_time, duration_min, active_kcal, has_gps, notes, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, 0, 0, ?, ?)"
        ).bind(created.id, today, w.name, w.exerciseType || "STRENGTH_TRAINING", created.startTime, created.endTime, w.durationMin || 45, w.notes || null, new Date().toISOString()).run();
        saved.push(`Workout: ${w.name}`);
      }
      await recomputeCustomScores(c.env, [today]);
    } else if (draft.type === "plan_update" && draft.planUpdate) {
      const pu = draft.planUpdate;
      const planRow = await c.env.DB.prepare("SELECT * FROM workout_plans WHERE day_of_week = ?").bind(pu.dayOfWeek).first<{
        id: number; exercises_json: string;
      }>();
      if (!planRow) {
        await c.env.DB.prepare("UPDATE chat_messages SET confirmed = 0 WHERE id = ?").bind(messageId).run();
        return c.json({ error: `Day not found: ${pu.dayOfWeek}` }, 404);
      }
      let exercises = JSON.parse(planRow.exercises_json) as Array<{ name: string; weightNote: string; status: string }>;
      if (pu.removeExerciseName) {
        exercises = exercises.filter((e) => !e.name.toLowerCase().includes(pu.removeExerciseName!.toLowerCase()));
      }
      if (pu.addExercise) {
        exercises.push(pu.addExercise);
      }
      await c.env.DB.prepare(
        "UPDATE workout_plans SET exercises_json=?, updated_by='coach', updated_at=? WHERE id=?"
      ).bind(JSON.stringify(exercises), new Date().toISOString(), planRow.id).run();
      wroteAny = true;
      saved.push(`Updated ${pu.dayOfWeek} workout plan`);
    } else if (draft.type === "delete_meals" && draft.deleteMeals?.length) {
      for (const dm of draft.deleteMeals) {
        const res = await deleteMealById(c.env, dm.id);
        if (res.found) {
          wroteAny = true;
          if (res.snapshot) deletedSnapshots.push(res.snapshot);
          saved.push(`Deleted: ${res.mealName || dm.mealName}${res.googleDeleted ? "" : " (hidden locally; 3rd-party entry)"}`);
        } else {
          saved.push(`Already deleted: ${dm.mealName}`);
        }
      }
    }
  } catch (err) {
    if (!wroteAny) {
      await c.env.DB.prepare("UPDATE chat_messages SET confirmed = 0 WHERE id = ?").bind(messageId).run();
    }
    throw err;
  }

  return c.json({ confirmed: true, saved, deletedSnapshots });
});

// --- Intraday Heart Rate (for V Profile graph with vertical HR zones) ---
app.get("/api/heart-rate", async (c) => {
  const date = c.req.query("date") || getISTParts().dateStr;
  await c.env.DB.prepare(
    `CREATE TABLE IF NOT EXISTS heart_rate_samples (
      date TEXT NOT NULL,
      ts TEXT NOT NULL,
      bpm INTEGER NOT NULL,
      PRIMARY KEY (date, ts)
    )`
  ).run();
  const rows = await c.env.DB.prepare(
    "SELECT ts, bpm FROM heart_rate_samples WHERE date = ? ORDER BY ts ASC"
  ).bind(date).all<{ ts: string; bpm: number }>();
  const samples = rows.results || [];
  let min = 0, max = 0, avg = 0;
  const zones = { below: 0, fatBurn: 0, cardio: 0, peak: 0 };
  if (samples.length) {
    min = samples[0].bpm;
    max = samples[0].bpm;
    let sum = 0;
    for (const s of samples) {
      if (s.bpm < min) min = s.bpm;
      if (s.bpm > max) max = s.bpm;
      sum += s.bpm;
      if (s.bpm >= 158) zones.peak += 1;
      else if (s.bpm >= 134) zones.cardio += 1;
      else if (s.bpm >= 108) zones.fatBurn += 1;
      else zones.below += 1;
    }
    avg = Math.round(sum / samples.length);
  }
  return c.json({ date, samples, min, max, avg, zones });
});

// --- Personal Pattern Radar (Zero-LLM Deterministic D1 Insights) ---
app.get("/api/insights", async (c) => {
  const ist = getISTParts();
  const start = shiftDateYmd(ist.dateStr, -29);
  const [sleepRes, vitalsRes, actRes, scoresRes] = await Promise.all([
    c.env.DB.prepare(
      "SELECT date, duration_min, efficiency_pct FROM sleep_sessions WHERE date >= ? ORDER BY date DESC, (deep_min + rem_min + light_min) DESC, duration_min DESC"
    ).bind(start).all<{ date: string; duration_min: number; efficiency_pct: number }>(),
    c.env.DB.prepare(
      "SELECT date, rhr_bpm, hrv_ms, spo2_pct FROM vitals_daily WHERE date >= ? ORDER BY date DESC"
    ).bind(start).all<{ date: string; rhr_bpm: number | null; hrv_ms: number | null; spo2_pct: number | null }>(),
    c.env.DB.prepare(
      "SELECT date, steps, active_zone_minutes, total_calories_kcal FROM daily_activity WHERE date >= ? ORDER BY date DESC"
    ).bind(start).all<{ date: string; steps: number; active_zone_minutes: number; total_calories_kcal: number }>(),
    c.env.DB.prepare(
      "SELECT date, calories_in, protein_g, fiber_g, water_ml, net_deficit_kcal, streak_qualified FROM daily_custom_scores WHERE date >= ? ORDER BY date DESC"
    ).bind(start).all<{ date: string; calories_in: number; protein_g: number; fiber_g: number; water_ml: number; net_deficit_kcal: number; streak_qualified: number }>()
  ]);

  const avgNum = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
  const mainSleep = new Map<string, { duration_min: number; efficiency_pct: number }>();
  for (const s of sleepRes.results || []) {
    if (!mainSleep.has(s.date) && s.duration_min > 0) mainSleep.set(s.date, s);
  }
  const vitalsByDate = new Map((vitalsRes.results || []).map((v) => [v.date, v]));
  const actByDate = new Map((actRes.results || []).map((a) => [a.date, a]));

  const insights: Array<{ id: string; tag: string; tone: "teal" | "amber" | "indigo" | "sky"; title: string; detail: string }> = [];

  // 1. Sleep Efficiency -> HRV correlation
  const highEffHrv: number[] = [];
  const lowEffHrv: number[] = [];
  for (const [d, s] of mainSleep.entries()) {
    const v = vitalsByDate.get(d);
    if (v?.hrv_ms == null) continue;
    if (s.efficiency_pct >= 90) highEffHrv.push(v.hrv_ms);
    else lowEffHrv.push(v.hrv_ms);
  }
  if (highEffHrv.length >= 3 && lowEffHrv.length >= 3) {
    const diff = avgNum(highEffHrv)! - avgNum(lowEffHrv)!;
    if (Math.abs(diff) >= 1.5) {
      insights.push({
        id: "sleep-hrv",
        tag: "Sleep → HRV",
        tone: diff > 0 ? "teal" : "amber",
        title: `90%+ sleep efficiency links to ${diff > 0 ? "+" : ""}${diff.toFixed(1)} ms HRV`,
        detail: `Avg ${avgNum(highEffHrv)!.toFixed(1)} ms across ${highEffHrv.length} high-eff nights vs ${avgNum(lowEffHrv)!.toFixed(1)} ms on ${lowEffHrv.length} lower nights.`
      });
    }
  }

  // 2. Resting HR drift vs 14d baseline
  const prior14Rhr = Array.from({ length: 14 }, (_, i) => vitalsByDate.get(shiftDateYmd(ist.dateStr, -(i + 1)))?.rhr_bpm)
    .filter((x): x is number => typeof x === "number");
  const todayRhr = vitalsByDate.get(ist.dateStr)?.rhr_bpm ?? null;
  if (todayRhr != null && prior14Rhr.length >= 5) {
    const baseRhr = avgNum(prior14Rhr)!;
    const delta = todayRhr - baseRhr;
    if (Math.abs(delta) >= 2) {
      insights.push({
        id: "rhr-drift",
        tag: "Recovery Signal",
        tone: delta > 0 ? "amber" : "teal",
        title: `Resting HR is ${delta > 0 ? "+" : ""}${delta.toFixed(1)} bpm vs 14d baseline`,
        detail: `${todayRhr} bpm today vs ${baseRhr.toFixed(1)} bpm average (${prior14Rhr.length} days). ${delta > 2.5 ? "Worth prioritizing sleep & hydration today." : "Solid baseline recovery."}`
      });
    }
  }

  // 3. Steps impact on total calorie burn
  const highStepBurn: number[] = [];
  const lowStepBurn: number[] = [];
  for (const a of actRes.results || []) {
    if (a.date === ist.dateStr || a.total_calories_kcal <= 0) continue;
    if (a.steps >= 10000) highStepBurn.push(a.total_calories_kcal);
    else if (a.steps > 0) lowStepBurn.push(a.total_calories_kcal);
  }
  if (highStepBurn.length >= 3 && lowStepBurn.length >= 3) {
    const diff = Math.round(avgNum(highStepBurn)! - avgNum(lowStepBurn)!);
    if (diff >= 120) {
      insights.push({
        id: "steps-burn",
        tag: "Activity Impact",
        tone: "indigo",
        title: `10k+ step days burn +${diff} kcal more`,
        detail: `Avg ${Math.round(avgNum(highStepBurn)!).toLocaleString()} kcal (${highStepBurn.length}d) vs ${Math.round(avgNum(lowStepBurn)!).toLocaleString()} kcal (${lowStepBurn.length}d).`
      });
    }
  }

  // 4. Recent 7-day protein & hydration consistency
  const loggedScores = (scoresRes.results || []).filter((s) => s.date !== ist.dateStr && s.calories_in > 0);
  if (loggedScores.length >= 3) {
    const protAvg = avgNum(loggedScores.slice(0, 7).map((s) => s.protein_g))!;
    insights.push({
      id: "protein-trend",
      tag: "Nutrition Trend",
      tone: protAvg >= 110 ? "teal" : "sky",
      title: `Averaging ${Math.round(protAvg)}g protein on logged days`,
      detail: `Based on your last ${Math.min(7, loggedScores.length)} logged days (${Math.round(avgNum(loggedScores.slice(0, 7).map((s) => s.fiber_g))!)}g avg fiber).`
    });
  }

  // 5. Same-time pace baseline for steps today
  const recent7Steps = Array.from({ length: 7 }, (_, i) => actByDate.get(shiftDateYmd(ist.dateStr, -(i + 1)))?.steps)
    .filter((x): x is number => typeof x === "number" && x > 0);
  const steps7Avg = recent7Steps.length ? Math.round(avgNum(recent7Steps)!) : null;

  return c.json({
    date: ist.dateStr,
    steps7Avg,
    insights: insights.slice(0, 3)
  });
});

// Fallback: serve React SPA static assets
app.get("*", (c) => c.env.ASSETS.fetch(c.req.raw));

export default {
  fetch: app.fetch,
  async scheduled(controller: ScheduledController, env: Env, ctx: ExecutionContext) {
    // 3-tier fast sync schedule (288 runs/day = 0.28% of free Worker quota):
    // - Every 5 min: fast hot sync (2-day activity + incremental HR + recent logs) ~1–3s
    // - Every 30 min (:00, :30): warm reconcile (7-day window)
    // - Every 6 hours (00/06/12/18 UTC :00): deep historical reconcile (90-day window)
    const dt = new Date(controller.scheduledTime || Date.now());
    const minute = dt.getUTCMinutes();
    const hour = dt.getUTCHours();
    const isDeep = minute === 0 && hour % 6 === 0;
    const isWarm = minute % 30 === 0;
    const lookbackDays = isDeep ? 90 : isWarm ? 7 : 2;
    ctx.waitUntil(runIncrementalSync(env, "cron", lookbackDays));
  }
} satisfies ExportedHandler<Env>;
