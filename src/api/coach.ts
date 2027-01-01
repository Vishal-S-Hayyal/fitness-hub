import type { Env } from "./env";
import { getISTParts, logJson, shiftDateYmd } from "./env";
import { computeCurrentStreak, getGoals, recomputeCustomScores } from "./algo";
import { getValidGoogleAccessToken } from "./auth";
import { createHydrationLog, createMealLog, deleteMealLog } from "./health-client";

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

export interface ChatActionBadge {
  kind: "added_meal" | "updated_meal" | "deleted_meal" | "added_water" | "error";
  label: string;
}

export interface CoachResponse {
  reply: string;
  draft: CoachDraft | null;
  actions: ChatActionBadge[];
  usedFallback: boolean;
  modelUsed?: string;
  messageId: number;
}

export async function readCoachMemory(_env: Env) {
  return { summary: "", preferences: [] as string[], openThreads: [] as string[], recentDecisions: [] as string[], lastUpdatedDate: "" };
}

const WEEKDAYS_IST = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;

const GEMINI_TOOLS = [
  {
    functionDeclarations: [
      {
        name: "add_meal",
        description: "Log a new meal to nutrition_logs (defaults to today; pass date YYYY-MM-DD to log for yesterday or a previous day). Do NOT use this to change an existing meal's type — use update_meal instead.",
        parameters: {
          type: "OBJECT",
          properties: {
            date: { type: "STRING", description: "Optional YYYY-MM-DD date in IST (defaults to today)" },
            mealName: { type: "STRING" },
            mealType: { type: "STRING", enum: ["BREAKFAST", "LUNCH", "DINNER", "SNACK"] },
            caloriesKcal: { type: "NUMBER" },
            proteinGrams: { type: "NUMBER" },
            carbsGrams: { type: "NUMBER" },
            fatGrams: { type: "NUMBER" },
            fiberGrams: { type: "NUMBER" }
          },
          required: ["mealName", "mealType", "caloriesKcal", "proteinGrams", "carbsGrams", "fatGrams", "fiberGrams"]
        }
      },
      {
        name: "update_meal",
        description: "Update an existing logged meal in place (today OR any previous day in RECENT MEALS) by its exact id (or unique mealName match). Never duplicates.",
        parameters: {
          type: "OBJECT",
          properties: {
            id: { type: "STRING", description: "Exact id from RECENT MEALS (or suffix)" },
            date: { type: "STRING", description: "Optional YYYY-MM-DD to move/filter the meal" },
            mealType: { type: "STRING", enum: ["BREAKFAST", "LUNCH", "DINNER", "SNACK"] },
            mealName: { type: "STRING" },
            caloriesKcal: { type: "NUMBER" },
            proteinGrams: { type: "NUMBER" },
            carbsGrams: { type: "NUMBER" },
            fatGrams: { type: "NUMBER" },
            fiberGrams: { type: "NUMBER" }
          },
          required: ["id"]
        }
      },
      {
        name: "delete_meal",
        description: "Delete a logged meal (today OR any previous day in RECENT MEALS) by its exact id.",
        parameters: {
          type: "OBJECT",
          properties: {
            id: { type: "STRING", description: "Exact id from RECENT MEALS" }
          },
          required: ["id"]
        }
      },
      {
        name: "add_water",
        description: "Log water or chia water intake (defaults to today; pass date YYYY-MM-DD for previous days).",
        parameters: {
          type: "OBJECT",
          properties: {
            date: { type: "STRING", description: "Optional YYYY-MM-DD date in IST" },
            volumeMl: { type: "NUMBER" },
            drinkType: { type: "STRING", enum: ["water", "chia_water"] }
          },
          required: ["volumeMl"]
        }
      }
    ]
  }
];

async function findMealFlexible(env: Env, idOrHint: string, mealNameHint?: string) {
  type Row = {
    id: string; date: string; meal_type: string; meal_name: string;
    calories_kcal: number; protein_g: number; carbs_g: number; fat_g: number; fiber_g: number;
  };
  const cols = "id, date, meal_type, meal_name, calories_kcal, protein_g, carbs_g, fat_g, fiber_g";
  const cleanId = idOrHint.trim();

  if (cleanId) {
    const exact = await env.DB.prepare(`SELECT ${cols} FROM nutrition_logs WHERE id = ?`).bind(cleanId).first<Row>();
    if (exact) return exact;

    const suffix = await env.DB.prepare(
      `SELECT ${cols} FROM nutrition_logs WHERE id LIKE ? ORDER BY date DESC, updated_at DESC LIMIT 1`
    ).bind(`%${cleanId}`).first<Row>();
    if (suffix) return suffix;
  }

  const nameQ = (mealNameHint || "").trim();
  if (nameQ.length >= 3) {
    const byName = await env.DB.prepare(
      `SELECT ${cols} FROM nutrition_logs WHERE LOWER(meal_name) LIKE ? ORDER BY date DESC, updated_at DESC LIMIT 1`
    ).bind(`%${nameQ.toLowerCase()}%`).first<Row>();
    if (byName) return byName;
  }

  return null;
}

function validYmd(s: unknown, fallback: string): string {
  const str = String(s || "").trim();
  return /^\d{4}-\d{2}-\d{2}$/.test(str) ? str : fallback;
}

async function executeToolCall(
  env: Env,
  today: string,
  name: string,
  args: Record<string, unknown>
): Promise<{ badge: ChatActionBadge; resultText: string } | null> {
  const nowIso = new Date().toISOString();

  if (name === "add_meal") {
    const targetDate = validYmd(args.date, today);
    const mealName = String(args.mealName || "").trim();
    const rawType = String(args.mealType || "SNACK").toUpperCase();
    const mealType = (["BREAKFAST", "LUNCH", "DINNER", "SNACK"].includes(rawType) ? rawType : "SNACK") as
      | "BREAKFAST" | "LUNCH" | "DINNER" | "SNACK";
    const caloriesKcal = Math.max(0, Math.round(Number(args.caloriesKcal) || 0));
    const proteinGrams = Math.max(0, Number(args.proteinGrams) || 0);
    const carbsGrams = Math.max(0, Number(args.carbsGrams) || 0);
    const fatGrams = Math.max(0, Number(args.fatGrams) || 0);
    const fiberGrams = Math.max(0, Number(args.fiberGrams) || 0);
    if (!mealName) return null;

    let id = `chat_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    let startTime = targetDate === today ? nowIso : `${targetDate}T12:00:00+05:30`;
    let endTime = startTime;
    let source = "manual";

    // Only push live to Google Health when logging for today
    if (targetDate === today) {
      const tokenRes = await getValidGoogleAccessToken(env).catch(() => ({ error: "no_token", status: 401 }));
      if (!("error" in tokenRes)) {
        try {
          const created = await createMealLog(tokenRes.token, {
            mealName,
            mealType,
            caloriesKcal,
            proteinGrams,
            carbsGrams,
            fatGrams,
            fiberGrams
          });
          id = created.id;
          startTime = created.startTime;
          endTime = created.endTime;
          source = "chat";
        } catch (e) {
          logJson("warn", "gemini_add_meal_google_failed", { error: String(e).slice(0, 160) });
        }
      }
    }

    await env.DB.prepare(
      `INSERT OR REPLACE INTO nutrition_logs
       (id, date, start_time, end_time, meal_type, meal_name, calories_kcal, protein_g, carbs_g, fat_g, fiber_g, source, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).bind(id, targetDate, startTime, endTime, mealType, mealName, caloriesKcal, proteinGrams, carbsGrams, fatGrams, fiberGrams, source, nowIso).run();
    await recomputeCustomScores(env, [targetDate]);

    return {
      badge: { kind: "added_meal", label: `Logged ${mealName} → ${mealType} (${targetDate}, ${caloriesKcal} kcal)` },
      resultText: `Added meal id=${id} on ${targetDate}: "${mealName}" as ${mealType} (${caloriesKcal} kcal, P ${proteinGrams}g, C ${carbsGrams}g, F ${fatGrams}g, Fib ${fiberGrams}g).`
    };
  }

  if (name === "update_meal") {
    const id = String(args.id || "").trim();
    const row = await findMealFlexible(env, id, typeof args.mealName === "string" ? args.mealName : undefined);
    if (!row) {
      return {
        badge: { kind: "error", label: "Meal not found" },
        resultText: `Could not find meal matching "${id || args.mealName || ""}" in recent logs.`
      };
    }

    const newDate = args.date ? validYmd(args.date, row.date) : row.date;
    const rawType = args.mealType ? String(args.mealType).toUpperCase() : row.meal_type;
    const newType = ["BREAKFAST", "LUNCH", "DINNER", "SNACK"].includes(rawType) ? rawType : row.meal_type;
    const newName = args.mealName ? String(args.mealName).trim() : row.meal_name;
    const newKcal = args.caloriesKcal != null ? Math.round(Number(args.caloriesKcal)) : row.calories_kcal;
    const newP = args.proteinGrams != null ? Number(args.proteinGrams) : row.protein_g;
    const newC = args.carbsGrams != null ? Number(args.carbsGrams) : row.carbs_g;
    const newF = args.fatGrams != null ? Number(args.fatGrams) : row.fat_g;
    const newFib = args.fiberGrams != null ? Number(args.fiberGrams) : row.fiber_g;

    await env.DB.prepare(
      `UPDATE nutrition_logs
       SET date=?, meal_type=?, meal_name=?, calories_kcal=?, protein_g=?, carbs_g=?, fat_g=?, fiber_g=?, updated_at=?
       WHERE id=?`
    ).bind(newDate, newType, newName, newKcal, newP, newC, newF, newFib, nowIso, row.id).run();
    const recomputeDates = newDate === row.date ? [row.date] : [row.date, newDate];
    await recomputeCustomScores(env, recomputeDates);

    return {
      badge: { kind: "updated_meal", label: `Updated ${newName} → ${newType} (${newDate})` },
      resultText: `Updated meal id=${row.id} on ${newDate} in place: "${newName}" is now ${newType} (${newKcal} kcal, P ${newP}g, C ${newC}g, F ${newF}g, Fib ${newFib}g).`
    };
  }

  if (name === "delete_meal") {
    const id = String(args.id || "").trim();
    const row = await findMealFlexible(env, id);
    if (!row) {
      return {
        badge: { kind: "error", label: "Meal not found" },
        resultText: `Could not find meal matching "${id}" in recent logs.`
      };
    }

    const tokenRes = await getValidGoogleAccessToken(env).catch(() => ({ error: "no_token", status: 401 }));
    if (!("error" in tokenRes)) {
      await deleteMealLog(tokenRes.token, row.id).catch(() => false);
    }
    await env.DB.prepare(
      "CREATE TABLE IF NOT EXISTS deleted_logs (id TEXT PRIMARY KEY, kind TEXT NOT NULL, deleted_at TEXT NOT NULL)"
    ).run();
    await env.DB.batch([
      env.DB.prepare("INSERT OR REPLACE INTO deleted_logs (id, kind, deleted_at) VALUES (?, 'nutrition', ?)").bind(row.id, nowIso),
      env.DB.prepare("DELETE FROM nutrition_logs WHERE id = ?").bind(row.id)
    ]);
    await recomputeCustomScores(env, [row.date]);

    return {
      badge: { kind: "deleted_meal", label: `Deleted ${row.meal_name} (${row.date})` },
      resultText: `Deleted meal id=${row.id} "${row.meal_name}" from ${row.date}.`
    };
  }

  if (name === "add_water") {
    const targetDate = validYmd(args.date, today);
    const volumeMl = Math.max(1, Math.round(Number(args.volumeMl) || 0));
    const drinkType = args.drinkType === "chia_water" ? "chia_water" : "water";
    let id = `hyd_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    let startTime = targetDate === today ? nowIso : `${targetDate}T12:00:00+05:30`;
    let endTime = startTime;
    let source = "manual";

    if (targetDate === today) {
      const tokenRes = await getValidGoogleAccessToken(env).catch(() => ({ error: "no_token", status: 401 }));
      if (!("error" in tokenRes)) {
        try {
          const created = await createHydrationLog(tokenRes.token, volumeMl);
          id = created.id;
          startTime = created.startTime;
          endTime = created.endTime;
          source = "chat";
        } catch {
          // local D1 fallback
        }
      }
    }

    await env.DB.prepare(
      "INSERT OR REPLACE INTO hydration_logs (id, date, start_time, end_time, volume_ml, drink_type, source, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)"
    ).bind(id, targetDate, startTime, endTime, volumeMl, drinkType, source, nowIso).run();
    await recomputeCustomScores(env, [targetDate]);

    return {
      badge: { kind: "added_water", label: `Logged ${volumeMl} ml ${drinkType === "chia_water" ? "chia water" : "water"} (${targetDate})` },
      resultText: `Logged ${volumeMl} ml ${drinkType} on ${targetDate}.`
    };
  }

  return null;
}

async function buildContextSnapshot(env: Env) {
  const ist = getISTParts();
  const today = ist.dateStr;
  const d7Start = shiftDateYmd(today, -6);
  const weekday = WEEKDAYS_IST[new Date(`${today}T12:00:00Z`).getUTCDay()];

  const [goals, streak, mealsRes, waterRes, actRes, scoreRes, sleepRes, vitalsRes, workoutsRes, historyRes] = await Promise.all([
    getGoals(env),
    computeCurrentStreak(env),
    env.DB.prepare(
      "SELECT date, id, meal_type, meal_name, calories_kcal, protein_g, carbs_g, fat_g, fiber_g, source FROM nutrition_logs WHERE date >= ? ORDER BY date DESC, start_time ASC LIMIT 80"
    ).bind(d7Start).all<{
      date: string; id: string; meal_type: string; meal_name: string; calories_kcal: number; protein_g: number; carbs_g: number; fat_g: number; fiber_g: number; source: string;
    }>(),
    env.DB.prepare(
      "SELECT date, id, volume_ml, drink_type FROM hydration_logs WHERE date >= ? ORDER BY date DESC, start_time ASC LIMIT 40"
    ).bind(d7Start).all<{ date: string; id: string; volume_ml: number; drink_type: string }>(),
    env.DB.prepare("SELECT date, steps, distance_km, active_zone_minutes, active_burn_kcal, total_calories_kcal FROM daily_activity WHERE date >= ? ORDER BY date DESC").bind(d7Start).all(),
    env.DB.prepare("SELECT date, calories_in, protein_g, carbs_g, fat_g, fiber_g, water_ml, net_deficit_kcal, custom_readiness_score FROM daily_custom_scores WHERE date >= ? ORDER BY date DESC").bind(d7Start).all(),
    env.DB.prepare("SELECT date, duration_min, deep_min, rem_min, light_min, awake_min, efficiency_pct FROM sleep_sessions WHERE date >= ? ORDER BY date DESC, duration_min DESC").bind(d7Start).all(),
    env.DB.prepare("SELECT date, rhr_bpm, hrv_ms, spo2_pct FROM vitals_daily WHERE date >= ? ORDER BY date DESC").bind(d7Start).all(),
    env.DB.prepare("SELECT date, name, duration_min, active_kcal, avg_hr FROM workouts WHERE date >= ? ORDER BY start_time DESC LIMIT 10").bind(d7Start).all(),
    env.DB.prepare("SELECT role, content FROM chat_messages ORDER BY id DESC LIMIT 30").all<{ role: string; content: string }>()
  ]);

  return {
    ist,
    today,
    yesterday: shiftDateYmd(today, -1),
    weekday,
    goals,
    streak,
    meals: mealsRes.results || [],
    water: waterRes.results || [],
    activity7: actRes.results || [],
    scores7: scoreRes.results || [],
    sleep7: sleepRes.results || [],
    vitals7: vitalsRes.results || [],
    workouts7: workoutsRes.results || [],
    history: (historyRes.results || []).reverse()
  };
}

export async function askCoach(
  env: Env,
  userMessage: string,
  imageBase64?: string,
  imageMimeType = "image/jpeg",
  preferredModel?: string
): Promise<CoachResponse> {
  const ctx = await buildContextSnapshot(env);
  const nowIso = new Date().toISOString();

  await env.DB.prepare("INSERT INTO chat_messages (created_at, role, content, has_image) VALUES (?, 'user', ?, ?)")
    .bind(nowIso, userMessage, imageBase64 ? 1 : 0)
    .run();

  const mealsText = ctx.meals.length
    ? ctx.meals.map((m) => `- [${m.date}] id=${m.id} | ${m.meal_type} | ${m.meal_name} | ${m.calories_kcal} kcal, P ${m.protein_g}g, C ${m.carbs_g}g, F ${m.fat_g}g, Fib ${m.fiber_g}g`).join("\n")
    : "- (no meals logged in the last 7 days)";

  const systemPrompt = `You are Gemini, integrated as the user's personal Fitness Hub assistant.
Current time: ${ctx.today} (${ctx.weekday}), ${String(ctx.ist.hour).padStart(2, "0")}:${String(ctx.ist.minute).padStart(2, "0")} IST (yesterday was ${ctx.yesterday}).

Talk naturally, clearly, and concisely just like the Gemini app. Use exact numbers and exact meal IDs from the live database below (covering TODAY, YESTERDAY, and the LAST 7 DAYS — never guess or reuse IDs from old chat messages).
When showing a meal or full-day macro breakdown, include a 6-column markdown table:
| Item | Kcal | Prot | Carb | Fat | Fib |
with a TOTAL row (the app renders it as a clean dark macro card).
When the user asks to log, move/edit, or delete a meal or water (for today OR any previous day), call the tool directly:
- To move/change an existing meal's type or macros (e.g. BREAKFAST -> LUNCH): ALWAYS call update_meal with its exact id from RECENT MEALS below (never duplicate with add_meal).
- To log a brand new meal: call add_meal (pass date="YYYY-MM-DD" if it's for yesterday or a past day).
- To delete a meal: call delete_meal with its exact id from RECENT MEALS.
- To log water: call add_water (pass date="YYYY-MM-DD" for past days).

GOALS: ${ctx.goals.daily_calories_cap_min}–${ctx.goals.daily_calories_cap} kcal | ${ctx.goals.daily_protein_g}g+ P | ${ctx.goals.daily_fiber_min_g}–${ctx.goals.daily_fiber_goal_g}g Fib | ${ctx.goals.daily_water_ml} ml water | ${ctx.goals.daily_steps} steps | ${ctx.goals.daily_active_zone_min} AZM | ${ctx.goals.daily_sleep_hours}h sleep | Streak ${ctx.streak.streak}d

RECENT MEALS (LAST 7 DAYS — today=${ctx.today}, yesterday=${ctx.yesterday}):
${mealsText}

RECENT WATER (LAST 7 DAYS): ${JSON.stringify(ctx.water)}
LAST 7 DAYS ACTIVITY: ${JSON.stringify(ctx.activity7)}
LAST 7 DAYS SCORES: ${JSON.stringify(ctx.scores7)}
LAST 7 DAYS SLEEP: ${JSON.stringify(ctx.sleep7)}
LAST 7 DAYS VITALS: ${JSON.stringify(ctx.vitals7)}
RECENT WORKOUTS: ${JSON.stringify(ctx.workouts7)}`;

  const rawEnv = env as unknown as Record<string, string | undefined>;
  const apiKey = (env.GEMINI_API_KEY || rawEnv.GEMINI_API_key || "").trim();

  let reply = "";
  const actions: ChatActionBadge[] = [];
  let modelUsed: string | undefined;
  let usedFallback = false;

  if (!apiKey) {
    usedFallback = true;
    reply = "GEMINI_API_KEY is not set on this Worker yet.";
  } else {
    const allowed = new Set(["gemini-helium", "gemini-3.8-flash", "gemini-3.5-flash-lite"]);
    const userChoice = (preferredModel || "").trim();
    const configured = (env.GEMINI_MODEL || "").trim();
    const isDeprecated = /^gemini-2\.5-(flash|pro)$/i.test(configured);
    const primary = userChoice && allowed.has(userChoice)
      ? userChoice
      : configured && !isDeprecated
      ? configured
      : "gemini-3.8-flash";
    const modelChain = Array.from(new Set([primary, "gemini-3.8-flash", "gemini-3.5-flash-lite", "gemini-helium"]));

    // Clean alternating history for Gemini API
    const cleanedTurns = ctx.history
      .filter((m) => (m.content || "").trim().length > 0)
      .map((m) => ({
        role: m.role === "assistant" ? ("model" as const) : ("user" as const),
        text: m.content.trim()
      }));
    const contents: Array<{ role: "user" | "model"; parts: Array<Record<string, unknown>> }> = [];
    for (const t of cleanedTurns) {
      const prev = contents[contents.length - 1];
      if (prev && prev.role === t.role) {
        prev.parts[0].text = `${String(prev.parts[0].text)}\n\n${t.text}`;
      } else {
        contents.push({ role: t.role, parts: [{ text: t.text }] });
      }
    }
    while (contents.length && contents[0].role !== "user") contents.shift();
    while (contents.length && contents[contents.length - 1].role !== "model") contents.pop();

    const userParts: Array<Record<string, unknown>> = [{ text: userMessage }];
    if (imageBase64) userParts.push({ inlineData: { mimeType: imageMimeType, data: imageBase64 } });
    contents.push({ role: "user", parts: userParts });

    let lastStatus = 0;
    for (const model of modelChain) {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
      const isFlashLite = /flash-lite/i.test(model);
      const genConfig: Record<string, unknown> = { maxOutputTokens: 4096 };
      if (!isFlashLite) genConfig.thinkingConfig = { thinkingLevel: "LOW" };

      let resp: Response;
      try {
        resp = await fetch(url, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          signal: AbortSignal.timeout(20_000),
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: systemPrompt }] },
            contents,
            tools: GEMINI_TOOLS,
            toolConfig: { functionCallingConfig: { mode: "AUTO" } },
            generationConfig: genConfig
          })
        });
      } catch (err) {
        lastStatus = 504;
        logJson("warn", "gemini_timeout", { model, err: String(err).slice(0, 140) });
        continue;
      }

      if (!resp.ok && resp.status === 400 && !isFlashLite) {
        try {
          resp = await fetch(url, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            signal: AbortSignal.timeout(20_000),
            body: JSON.stringify({
              systemInstruction: { parts: [{ text: systemPrompt }] },
              contents,
              tools: GEMINI_TOOLS,
              toolConfig: { functionCallingConfig: { mode: "AUTO" } },
              generationConfig: { maxOutputTokens: 4096 }
            })
          });
        } catch {
          lastStatus = 504;
          continue;
        }
      }

      if (!resp.ok) {
        lastStatus = resp.status;
        const txt = await resp.text().catch(() => "");
        logJson("warn", "gemini_err", { model, status: resp.status, body: txt.slice(0, 220) });
        if (resp.status === 429 || resp.status === 503 || resp.status === 404 || resp.status >= 500) continue;
        break;
      }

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
      modelUsed = model;
      const textOut = parts.map((p) => p.text || "").join("").trim();
      const toolResults: string[] = [];

      for (const part of parts) {
        const fc = part.functionCall;
        if (!fc?.name) continue;
        const exec = await executeToolCall(env, ctx.today, fc.name, (fc.args || {}) as Record<string, unknown>);
        if (exec) {
          actions.push(exec.badge);
          toolResults.push(exec.resultText);
        }
      }

      if (textOut) {
        reply = textOut;
      } else if (toolResults.length > 0) {
        reply = toolResults.join("\n");
      } else {
        reply = "Done.";
      }
      break;
    }

    if (!modelUsed) {
      usedFallback = true;
      reply = `Could not reach Gemini right now (HTTP ${lastStatus}). Please try again.`;
    }
  }

  const metaJson = actions.length > 0 ? JSON.stringify({ actions }) : null;
  const inserted = await env.DB.prepare(
    "INSERT INTO chat_messages (created_at, role, content, draft_json, confirmed) VALUES (?, 'assistant', ?, ?, 1)"
  ).bind(new Date().toISOString(), reply, metaJson).run();

  return {
    reply,
    draft: null,
    actions,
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
  if (!apiKey) throw new Error("GEMINI_API_KEY is not configured.");

  const cleanMime = String(mimeType || "audio/webm").split(";")[0].trim().toLowerCase() || "audio/webm";
  const models = ["gemini-3.5-flash-lite", "gemini-3.8-flash", "gemini-helium"];
  let lastStatus = 0;

  for (const model of models) {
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
                { text: "Transcribe this audio verbatim. Output ONLY the plain text (English/Hindi/Hinglish)." },
                { inlineData: { mimeType: cleanMime, data: audioBase64 } }
              ]
            }
          ],
          generationConfig: { maxOutputTokens: 512, temperature: 0 }
        })
      });
    } catch {
      lastStatus = 504;
      continue;
    }

    if (resp.ok) {
      const json = (await resp.json()) as {
        candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
      };
      const text = (json.candidates?.[0]?.content?.parts || []).map((p) => p.text || "").join("").trim();
      return { text, modelUsed: model };
    }
    lastStatus = resp.status;
    if (resp.status !== 429 && resp.status !== 503 && resp.status !== 404 && resp.status < 500) break;
  }

  throw new Error(`Audio transcription failed (HTTP ${lastStatus || 500}).`);
}
