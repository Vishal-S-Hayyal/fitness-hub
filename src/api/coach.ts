import type { Env } from "./env";
import { getISTParts, logJson } from "./env";
import { getGoals } from "./algo";

export interface CoachDraft {
  type: "logs" | "plan_update";
  meals?: Array<{
    mealName: string;
    mealType: "BREAKFAST" | "LUNCH" | "DINNER" | "SNACK";
    caloriesKcal: number;
    proteinGrams: number;
    carbsGrams: number;
    fatGrams: number;
    fiberGrams: number;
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
  planUpdate?: {
    dayOfWeek: string;
    splitFocus?: string;
    addExercise?: { name: string; weightNote: string; status: "keep" | "add" | "stop" };
    removeExerciseName?: string;
  };
}

export interface CoachResponse {
  reply: string;
  draft: CoachDraft | null;
  usedFallback: boolean;
  messageId: number;
}

export async function askCoach(
  env: Env,
  userMessage: string,
  imageBase64?: string,
  imageMimeType = "image/jpeg"
): Promise<CoachResponse> {
  const ist = getISTParts();
  const [goals, rulesRes, plansRes, todayAct, todayScore, historyRes] = await Promise.all([
    getGoals(env),
    env.DB.prepare("SELECT category, title, rule_text FROM coach_rules WHERE is_active = 1 ORDER BY id").all<{
      category: string; title: string; rule_text: string;
    }>(),
    env.DB.prepare("SELECT day_of_week, split_focus, target_duration_min, exercises_json FROM workout_plans ORDER BY day_order").all<{
      day_of_week: string; split_focus: string; target_duration_min: string; exercises_json: string;
    }>(),
    env.DB.prepare("SELECT * FROM daily_activity WHERE date = ?").bind(ist.dateStr).first<Record<string, unknown>>(),
    env.DB.prepare("SELECT * FROM daily_custom_scores WHERE date = ?").bind(ist.dateStr).first<Record<string, unknown>>(),
    env.DB.prepare("SELECT role, content FROM chat_messages ORDER BY id DESC LIMIT 10").all<{ role: string; content: string }>()
  ]);

  const nowIso = new Date().toISOString();
  await env.DB.prepare(
    "INSERT INTO chat_messages (created_at, role, content, has_image) VALUES (?, 'user', ?, ?)"
  ).bind(nowIso, userMessage, imageBase64 ? 1 : 0).run();

  const rulesText = (rulesRes.results || [])
    .map((r) => `- [${r.category}] ${r.title}: ${r.rule_text}`)
    .join("\n");
  const planText = (plansRes.results || [])
    .map((p) => `- ${p.day_of_week} (${p.split_focus}, ${p.target_duration_min}): ${p.exercises_json}`)
    .join("\n");

  const systemPrompt = `You are the user's personal Fitness Hub AI Coach (IST timezone: ${ist.dateStr}, ${String(ist.hour).padStart(2, "0")}:${String(ist.minute).padStart(2, "0")} IST).

STRICT PERSONAL RULES (from user):
${rulesText}

DAILY GOALS:
- Calories cut cap: ${goals.daily_calories_cap_min}–${goals.daily_calories_cap} kcal
- Protein: ${goals.daily_protein_g}g+
- Fiber: ${goals.daily_fiber_min_g}–${goals.daily_fiber_goal_g}g (aim 30–35g)
- Water: ${goals.daily_water_ml} ml (zero-sugar sodas DO NOT count!)
- Steps: ${goals.daily_steps}
- Net deficit streak rule: >=${goals.deficit_streak_min} kcal when calories > 0

ACTIVE 5-DAY WORKOUT PLAN:
${planText}

CURRENT D1 SNAPSHOT TODAY (do NOT invent live Google data):
Activity: ${JSON.stringify(todayAct || { steps: 0 })}
Today's Totals & Custom Scores: ${JSON.stringify(todayScore || { calories_in: 0, protein_g: 0, fiber_g: 0, water_ml: 0 })}

RESPONSE FORMAT:
Respond ONLY with a valid JSON object matching this exact shape (no markdown fences):
{
  "reply": "Markdown text. For meals ALWAYS include the 6-column table: | Item | Kcal | Prot | Carb | Fat | Fib | with a TOTAL row, then 3 crisp sections: (1) Is Meal Ke Macros, (2) Aaj Ka Running Total, (3) Aaj Ke Remaining Macros. If photo/description is unclear, ask 2–4 short Yes/No questions instead of guessing and set draft=null.",
  "draft": null OR {
    "type": "logs",
    "meals": [{ "mealName": "...", "mealType": "BREAKFAST|LUNCH|DINNER|SNACK", "caloriesKcal": 0, "proteinGrams": 0, "carbsGrams": 0, "fatGrams": 0, "fiberGrams": 0 }],
    "hydration": [{ "volumeMl": 500, "drinkType": "water|chia_water" }],
    "workouts": [{ "name": "...", "exerciseType": "STRENGTH_TRAINING", "durationMin": 60, "notes": "..." }]
  } OR {
    "type": "plan_update",
    "planUpdate": { "dayOfWeek": "Mon|Tue|Wed|Thu|Fri|Sat|Sun", "addExercise": { "name": "...", "weightNote": "...", "status": "add" }, "removeExerciseName": "..." }
  }
}`;

  let reply = "";
  let draft: CoachDraft | null = null;
  let usedFallback = false;

  if (!env.GEMINI_API_KEY) {
    usedFallback = true;
    const cal = Number(todayScore?.calories_in || 0);
    const prot = Number(todayScore?.protein_g || 0);
    const fib = Number(todayScore?.fiber_g || 0);
    const water = Number(todayScore?.water_ml || 0);
    reply = `**GEMINI_API_KEY is not configured yet on this Worker.**\n\nLive D1 Snapshot (${ist.dateStr}):\n- Calories In: **${cal} / ${goals.daily_calories_cap} kcal**\n- Protein: **${prot} / ${goals.daily_protein_g} g**\n- Fiber: **${fib} / ${goals.daily_fiber_goal_g} g**\n- Water: **${water} / ${goals.daily_water_ml} ml**\n\nOnce you add \`GEMINI_API_KEY\` in Cloudflare Worker settings, I'll parse meals, Choix Bowl photos, fiber, and workout plan swaps automatically.`;
  } else {
    const model = env.GEMINI_MODEL || "gemini-2.5-flash";
    const historyContents = (historyRes.results || [])
      .reverse()
      .map((m) => ({ role: m.role === "assistant" ? "model" : "user", parts: [{ text: m.content }] }));

    const userParts: Array<Record<string, unknown>> = [{ text: userMessage }];
    if (imageBase64) {
      userParts.push({ inlineData: { mimeType: imageMimeType, data: imageBase64 } });
    }

    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(env.GEMINI_API_KEY)}`;
    const resp = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: systemPrompt }] },
        contents: [...historyContents, { role: "user", parts: userParts }],
        generationConfig: {
          temperature: 0.25,
          maxOutputTokens: 1200,
          responseMimeType: "application/json"
        }
      })
    });

    if (!resp.ok) {
      const errTxt = await resp.text();
      logJson("error", "gemini_coach_error", { status: resp.status, body: errTxt.slice(0, 300) });
      usedFallback = true;
      reply = `AI Coach hit a temporary error (HTTP ${resp.status}). Your D1 snapshot is still safe — try again in a moment.`;
    } else {
      const json = (await resp.json()) as {
        candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
      };
      const rawText = json.candidates?.[0]?.content?.parts?.map((p) => p.text || "").join("").trim() || "";
      try {
        const cleaned = rawText.replace(/^```json\s*/i, "").replace(/```$/, "").trim();
        const parsed = JSON.parse(cleaned) as { reply?: string; draft?: CoachDraft | null };
        reply = parsed.reply || rawText;
        draft = parsed.draft || null;
      } catch {
        reply = rawText || "Could not parse AI Coach response.";
        draft = null;
      }
    }
  }

  const inserted = await env.DB.prepare(
    "INSERT INTO chat_messages (created_at, role, content, draft_json, confirmed) VALUES (?, 'assistant', ?, ?, 0)"
  ).bind(new Date().toISOString(), reply, draft ? JSON.stringify(draft) : null).run();

  return {
    reply,
    draft,
    usedFallback,
    messageId: Number(inserted.meta.last_row_id || 0)
  };
}
