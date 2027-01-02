import type { Env } from "./env";
import { getISTParts, logJson, shiftDateYmd } from "./env";
import { computeCurrentStreak, getGoals, recomputeCustomScores } from "./algo";
import { getValidGoogleAccessToken } from "./auth";
import { createHydrationLog, createMealLog, deleteMealLog } from "./health-client";

export type CoachRequestStatus = "accepted" | "generating" | "completed" | "failed" | "interrupted";

export interface ChatActionBadge {
  kind: "added_meal" | "updated_meal" | "deleted_meal" | "added_water" | "error";
  label: string;
}

export interface ChatMessageRow {
  id: number;
  conversation_id: string | null;
  request_id: string | null;
  role: "user" | "assistant";
  content: string;
  has_image: number;
  draft_json: string | null;
  status: string | null;
  model_used: string | null;
  created_at: string;
}

export interface CoachConversationSummary {
  id: string;
  title: string;
  status: string;
  message_count: number;
  storage_bytes: number;
  created_at: string;
  updated_at: string;
}

export interface CoachRequestView {
  requestId: string;
  conversationId: string;
  status: CoachRequestStatus;
  modelRequested: string | null;
  modelUsed: string | null;
  userMessage: ChatMessageRow | null;
  assistantMessage: ChatMessageRow | null;
  actions: ChatActionBadge[];
  error: { code: string; message: string } | null;
  createdAt: string;
  updatedAt: string;
}

export async function readCoachMemory(_env: Env) {
  return { summary: "", preferences: [] as string[], openThreads: [] as string[], recentDecisions: [] as string[], lastUpdatedDate: "" };
}

const WEEKDAYS_IST = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;
const DEFAULT_CONVERSATION_ID = "default";
const ALLOWED_MODELS = new Set(["gemini-helium", "gemini-3.8-flash", "gemini-3.5-flash-lite"]);

let schemaPromise: Promise<void> | null = null;

async function safeAlterColumn(env: Env, sql: string) {
  try {
    await env.DB.prepare(sql).run();
  } catch (err) {
    const msg = String(err || "").toLowerCase();
    if (!msg.includes("duplicate column")) {
      logJson("warn", "coach_schema_alter_warn", { error: msg.slice(0, 160) });
    }
  }
}

export function ensureCoachSchema(env: Env): Promise<void> {
  if (!schemaPromise) {
    schemaPromise = (async () => {
      await env.DB.batch([
        env.DB.prepare(`
          CREATE TABLE IF NOT EXISTS coach_conversations (
            id TEXT PRIMARY KEY,
            title TEXT NOT NULL DEFAULT 'New chat',
            status TEXT NOT NULL DEFAULT 'active',
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
          )
        `),
        env.DB.prepare(`
          CREATE TABLE IF NOT EXISTS coach_requests (
            request_id TEXT PRIMARY KEY,
            conversation_id TEXT NOT NULL,
            status TEXT NOT NULL,
            model_requested TEXT,
            model_used TEXT,
            user_message_id INTEGER,
            assistant_message_id INTEGER,
            error_code TEXT,
            error_message TEXT,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
          )
        `),
        env.DB.prepare(`
          CREATE TABLE IF NOT EXISTS coach_tool_calls (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            request_id TEXT NOT NULL,
            idempotency_key TEXT NOT NULL UNIQUE,
            tool_name TEXT NOT NULL,
            arguments_json TEXT NOT NULL,
            status TEXT NOT NULL,
            result_json TEXT,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
          )
        `)
      ]);

      await safeAlterColumn(env, "ALTER TABLE chat_messages ADD COLUMN conversation_id TEXT");
      await safeAlterColumn(env, "ALTER TABLE chat_messages ADD COLUMN request_id TEXT");
      await safeAlterColumn(env, "ALTER TABLE chat_messages ADD COLUMN status TEXT DEFAULT 'completed'");
      await safeAlterColumn(env, "ALTER TABLE chat_messages ADD COLUMN model_used TEXT");

      await env.DB.batch([
        env.DB.prepare("CREATE INDEX IF NOT EXISTS idx_chat_messages_conv_order ON chat_messages(conversation_id, created_at, id)"),
        env.DB.prepare("CREATE INDEX IF NOT EXISTS idx_chat_messages_req_role ON chat_messages(request_id, role)"),
        env.DB.prepare("CREATE INDEX IF NOT EXISTS idx_coach_requests_conv_status ON coach_requests(conversation_id, status, updated_at)"),
        env.DB.prepare("CREATE INDEX IF NOT EXISTS idx_coach_tool_calls_req ON coach_tool_calls(request_id)")
      ]);

      // Backward-compatible backfill: preserve all legacy chat_messages under 'default'
      const nowIso = new Date().toISOString();
      const legacyCount = await env.DB.prepare(
        "SELECT COUNT(*) AS n FROM chat_messages WHERE conversation_id IS NULL OR conversation_id = ''"
      ).first<{ n: number }>();
      if ((legacyCount?.n || 0) > 0) {
        await env.DB.prepare(
          "INSERT OR IGNORE INTO coach_conversations (id, title, status, created_at, updated_at) VALUES (?, 'Previous chat', 'active', ?, ?)"
        ).bind(DEFAULT_CONVERSATION_ID, nowIso, nowIso).run();
        await env.DB.prepare(
          "UPDATE chat_messages SET conversation_id = ? WHERE conversation_id IS NULL OR conversation_id = ''"
        ).bind(DEFAULT_CONVERSATION_ID).run();
      }
      await env.DB.prepare(
        "UPDATE chat_messages SET status = 'completed' WHERE status IS NULL OR status = ''"
      ).run();
    })().catch((err) => {
      schemaPromise = null;
      throw err;
    });
  }
  return schemaPromise;
}

function makeTitleFromMessage(msg: string): string {
  const clean = msg.replace(/\s+/g, " ").trim();
  if (!clean) return "New chat";
  return clean.length > 48 ? `${clean.slice(0, 48).trim()}…` : clean;
}

function parseActionsFromDraft(draftJson?: string | null): ChatActionBadge[] {
  if (!draftJson) return [];
  try {
    const parsed = JSON.parse(draftJson) as { actions?: ChatActionBadge[] };
    return Array.isArray(parsed.actions) ? parsed.actions : [];
  } catch {
    return [];
  }
}

export async function listConversations(env: Env): Promise<CoachConversationSummary[]> {
  await ensureCoachSchema(env);
  const rows = await env.DB.prepare(`
    SELECT
      c.id,
      c.title,
      c.status,
      c.created_at,
      c.updated_at,
      COUNT(m.id) AS message_count,
      COALESCE(SUM(LENGTH(CAST(m.content AS BLOB))), 0) AS storage_bytes
    FROM coach_conversations c
    LEFT JOIN chat_messages m ON m.conversation_id = c.id
    WHERE c.status = 'active'
    GROUP BY c.id
    ORDER BY c.updated_at DESC
  `).all<CoachConversationSummary>();
  return rows.results || [];
}

export async function getCoachStorageStats(env: Env) {
  await ensureCoachSchema(env);
  const stats = await env.DB.prepare(`
    SELECT
      (SELECT COUNT(*) FROM coach_conversations WHERE status = 'active') AS conversations,
      COUNT(*) AS messages,
      COALESCE(SUM(LENGTH(CAST(content AS BLOB))), 0) AS content_bytes,
      COALESCE(SUM(LENGTH(CAST(COALESCE(draft_json, '') AS BLOB))), 0) AS meta_bytes
    FROM chat_messages
  `).first<{ conversations: number; messages: number; content_bytes: number; meta_bytes: number }>();
  const totalBytes = Number(stats?.content_bytes || 0) + Number(stats?.meta_bytes || 0);
  return {
    conversations: Number(stats?.conversations || 0),
    messages: Number(stats?.messages || 0),
    contentBytes: Number(stats?.content_bytes || 0),
    metaBytes: Number(stats?.meta_bytes || 0),
    totalBytes
  };
}

export async function createConversation(env: Env, title = "New chat", requestedId?: string): Promise<CoachConversationSummary> {
  await ensureCoachSchema(env);
  const nowIso = new Date().toISOString();
  const id = requestedId?.trim() || `conv_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
  await env.DB.prepare(
    "INSERT OR IGNORE INTO coach_conversations (id, title, status, created_at, updated_at) VALUES (?, ?, 'active', ?, ?)"
  ).bind(id, title, nowIso, nowIso).run();
  const row = await env.DB.prepare(
    "SELECT id, title, status, 0 AS message_count, 0 AS storage_bytes, created_at, updated_at FROM coach_conversations WHERE id = ?"
  ).bind(id).first<CoachConversationSummary>();
  return row || { id, title, status: "active", message_count: 0, storage_bytes: 0, created_at: nowIso, updated_at: nowIso };
}

export async function ensureConversationExists(env: Env, conversationId: string): Promise<string> {
  const id = (conversationId || "").trim() || DEFAULT_CONVERSATION_ID;
  const existing = await env.DB.prepare("SELECT id FROM coach_conversations WHERE id = ?").bind(id).first<{ id: string }>();
  if (existing) return existing.id;
  await createConversation(env, id === DEFAULT_CONVERSATION_ID ? "Coach chat" : "New chat", id);
  return id;
}

export async function getConversationMessages(env: Env, conversationId: string) {
  await ensureCoachSchema(env);
  const convId = await ensureConversationExists(env, conversationId);

  // NO message cap: full conversation history is preserved and returned.
  const [msgsRes, reqsRes, storage] = await Promise.all([
    env.DB.prepare(
      `SELECT id, conversation_id, request_id, role, content, has_image, draft_json, status, model_used, created_at
       FROM chat_messages
       WHERE conversation_id = ?
       ORDER BY id ASC`
    ).bind(convId).all<ChatMessageRow>(),
    env.DB.prepare(
      `SELECT request_id, conversation_id, status, model_requested, model_used, user_message_id, assistant_message_id, error_code, error_message, created_at, updated_at
       FROM coach_requests
       WHERE conversation_id = ? AND status IN ('accepted', 'generating', 'failed', 'interrupted')
       ORDER BY updated_at ASC`
    ).bind(convId).all<{
      request_id: string;
      conversation_id: string;
      status: CoachRequestStatus;
      model_requested: string | null;
      model_used: string | null;
      user_message_id: number | null;
      assistant_message_id: number | null;
      error_code: string | null;
      error_message: string | null;
      created_at: string;
      updated_at: string;
    }>(),
    getCoachStorageStats(env)
  ]);

  const activeRequests = (reqsRes.results || []).map((r) => ({
    requestId: r.request_id,
    conversationId: r.conversation_id,
    status: r.status,
    modelRequested: r.model_requested,
    modelUsed: r.model_used,
    userMessageId: r.user_message_id,
    assistantMessageId: r.assistant_message_id,
    error: r.error_code ? { code: r.error_code, message: r.error_message || "Request failed." } : null,
    createdAt: r.created_at,
    updatedAt: r.updated_at
  }));

  return {
    conversationId: convId,
    messages: msgsRes.results || [],
    activeRequests,
    storage
  };
}

export async function resetConversation(env: Env, conversationId: string) {
  await ensureCoachSchema(env);
  const convId = (conversationId || "").trim() || DEFAULT_CONVERSATION_ID;
  await env.DB.batch([
    env.DB.prepare(
      "DELETE FROM coach_tool_calls WHERE request_id IN (SELECT request_id FROM coach_requests WHERE conversation_id = ?)"
    ).bind(convId),
    env.DB.prepare("DELETE FROM coach_requests WHERE conversation_id = ?").bind(convId),
    env.DB.prepare("DELETE FROM chat_messages WHERE conversation_id = ?").bind(convId),
    env.DB.prepare("UPDATE coach_conversations SET title = 'New chat', updated_at = ? WHERE id = ?").bind(new Date().toISOString(), convId)
  ]);
  return { reset: true, conversationId: convId };
}

export async function getCoachRequestState(env: Env, requestId: string): Promise<CoachRequestView | null> {
  await ensureCoachSchema(env);
  const req = await env.DB.prepare(
    `SELECT request_id, conversation_id, status, model_requested, model_used, user_message_id, assistant_message_id, error_code, error_message, created_at, updated_at
     FROM coach_requests WHERE request_id = ?`
  ).bind(requestId).first<{
    request_id: string;
    conversation_id: string;
    status: CoachRequestStatus;
    model_requested: string | null;
    model_used: string | null;
    user_message_id: number | null;
    assistant_message_id: number | null;
    error_code: string | null;
    error_message: string | null;
    created_at: string;
    updated_at: string;
  }>();
  if (!req) return null;

  const [userMsg, assistantMsg] = await Promise.all([
    req.user_message_id
      ? env.DB.prepare(
          "SELECT id, conversation_id, request_id, role, content, has_image, draft_json, status, model_used, created_at FROM chat_messages WHERE id = ?"
        ).bind(req.user_message_id).first<ChatMessageRow>()
      : Promise.resolve(null),
    req.assistant_message_id
      ? env.DB.prepare(
          "SELECT id, conversation_id, request_id, role, content, has_image, draft_json, status, model_used, created_at FROM chat_messages WHERE id = ?"
        ).bind(req.assistant_message_id).first<ChatMessageRow>()
      : Promise.resolve(null)
  ]);

  return {
    requestId: req.request_id,
    conversationId: req.conversation_id,
    status: req.status,
    modelRequested: req.model_requested,
    modelUsed: req.model_used,
    userMessage: userMsg || null,
    assistantMessage: assistantMsg || null,
    actions: parseActionsFromDraft(assistantMsg?.draft_json),
    error: req.error_code ? { code: req.error_code, message: req.error_message || "Request failed." } : null,
    createdAt: req.created_at,
    updatedAt: req.updated_at
  };
}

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

async function executeToolCallRaw(
  env: Env,
  today: string,
  name: string,
  args: Record<string, unknown>
): Promise<{ badge: ChatActionBadge; resultText: string; ok: boolean } | null> {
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
    if (!mealName) return { ok: false, badge: { kind: "error", label: "Missing meal name" }, resultText: "Error: mealName is required." };

    let id = `chat_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    let startTime = targetDate === today ? nowIso : `${targetDate}T12:00:00+05:30`;
    let endTime = startTime;
    let source = "manual";

    if (targetDate === today) {
      const tokenRes = await getValidGoogleAccessToken(env).catch(() => ({ error: "no_token", status: 401 }));
      if (!("error" in tokenRes)) {
        try {
          const created = await createMealLog(tokenRes.token, {
            mealName, mealType, caloriesKcal, proteinGrams, carbsGrams, fatGrams, fiberGrams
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
      ok: true,
      badge: { kind: "added_meal", label: `Logged ${mealName} → ${mealType} (${targetDate}, ${caloriesKcal} kcal)` },
      resultText: `Added meal id=${id} on ${targetDate}: "${mealName}" as ${mealType} (${caloriesKcal} kcal, P ${proteinGrams}g, C ${carbsGrams}g, F ${fatGrams}g, Fib ${fiberGrams}g).`
    };
  }

  if (name === "update_meal") {
    const id = String(args.id || "").trim();
    const row = await findMealFlexible(env, id, typeof args.mealName === "string" ? args.mealName : undefined);
    if (!row) {
      return {
        ok: false,
        badge: { kind: "error", label: "Meal not found" },
        resultText: `Error: could not find meal matching "${id || args.mealName || ""}" in recent logs.`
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
      ok: true,
      badge: { kind: "updated_meal", label: `Updated ${newName} → ${newType} (${newDate})` },
      resultText: `Updated meal id=${row.id} on ${newDate} in place: "${newName}" is now ${newType} (${newKcal} kcal, P ${newP}g, C ${newC}g, F ${newF}g, Fib ${newFib}g).`
    };
  }

  if (name === "delete_meal") {
    const id = String(args.id || "").trim();
    const row = await findMealFlexible(env, id);
    if (!row) {
      return {
        ok: false,
        badge: { kind: "error", label: "Meal not found" },
        resultText: `Error: could not find meal matching "${id}" in recent logs.`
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
      ok: true,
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
      ok: true,
      badge: { kind: "added_water", label: `Logged ${volumeMl} ml ${drinkType === "chia_water" ? "chia water" : "water"} (${targetDate})` },
      resultText: `Logged ${volumeMl} ml ${drinkType} on ${targetDate}.`
    };
  }

  return { ok: false, badge: { kind: "error", label: `Unknown tool: ${name}` }, resultText: `Error: unknown tool "${name}".` };
}

async function executeToolCallIdempotent(
  env: Env,
  requestId: string,
  idempotencyKey: string,
  today: string,
  name: string,
  args: Record<string, unknown>
): Promise<{ badge: ChatActionBadge; resultText: string; ok: boolean }> {
  const nowIso = new Date().toISOString();
  const claim = await env.DB.prepare(
    `INSERT OR IGNORE INTO coach_tool_calls (request_id, idempotency_key, tool_name, arguments_json, status, created_at, updated_at)
     VALUES (?, ?, ?, ?, 'started', ?, ?)`
  ).bind(requestId, idempotencyKey, name, JSON.stringify(args), nowIso, nowIso).run();

  if (!claim.meta.changes) {
    const existing = await env.DB.prepare(
      "SELECT status, result_json FROM coach_tool_calls WHERE idempotency_key = ?"
    ).bind(idempotencyKey).first<{ status: string; result_json: string | null }>();
    if (existing?.result_json) {
      try {
        return JSON.parse(existing.result_json) as { badge: ChatActionBadge; resultText: string; ok: boolean };
      } catch {
        // fall through
      }
    }
    return {
      ok: true,
      badge: { kind: "added_meal", label: `Already processed ${name}` },
      resultText: `Tool "${name}" was already executed for this request.`
    };
  }

  const out = await executeToolCallRaw(env, today, name, args);
  const finalOut = out || { ok: false, badge: { kind: "error" as const, label: "Tool failed" }, resultText: "Tool returned no result." };
  await env.DB.prepare(
    "UPDATE coach_tool_calls SET status = ?, result_json = ?, updated_at = ? WHERE idempotency_key = ?"
  ).bind(finalOut.ok ? "completed" : "failed", JSON.stringify(finalOut), new Date().toISOString(), idempotencyKey).run();
  return finalOut;
}

async function buildContextSnapshot(env: Env, conversationId: string, excludeUserMessageId: number | null) {
  const ist = getISTParts();
  const today = ist.dateStr;
  const d7Start = shiftDateYmd(today, -6);
  const weekday = WEEKDAYS_IST[new Date(`${today}T12:00:00Z`).getUTCDay()];

  // NO message cap on history: Gemini reads the entire conversation.
  const [goals, streak, mealsRes, waterRes, actRes, scoreRes, sleepRes, vitalsRes, workoutsRes, historyRes] = await Promise.all([
    getGoals(env),
    computeCurrentStreak(env),
    env.DB.prepare(
      "SELECT date, id, meal_type, meal_name, calories_kcal, protein_g, carbs_g, fat_g, fiber_g, source FROM nutrition_logs WHERE date >= ? ORDER BY date DESC, start_time ASC LIMIT 120"
    ).bind(d7Start).all<{
      date: string; id: string; meal_type: string; meal_name: string; calories_kcal: number; protein_g: number; carbs_g: number; fat_g: number; fiber_g: number; source: string;
    }>(),
    env.DB.prepare(
      "SELECT date, id, volume_ml, drink_type FROM hydration_logs WHERE date >= ? ORDER BY date DESC, start_time ASC LIMIT 60"
    ).bind(d7Start).all<{ date: string; id: string; volume_ml: number; drink_type: string }>(),
    env.DB.prepare("SELECT date, steps, distance_km, active_zone_minutes, active_burn_kcal, total_calories_kcal FROM daily_activity WHERE date >= ? ORDER BY date DESC").bind(d7Start).all(),
    env.DB.prepare("SELECT date, calories_in, protein_g, carbs_g, fat_g, fiber_g, water_ml, net_deficit_kcal, custom_readiness_score FROM daily_custom_scores WHERE date >= ? ORDER BY date DESC").bind(d7Start).all(),
    env.DB.prepare("SELECT date, duration_min, deep_min, rem_min, light_min, awake_min, efficiency_pct FROM sleep_sessions WHERE date >= ? ORDER BY date DESC, duration_min DESC").bind(d7Start).all(),
    env.DB.prepare("SELECT date, rhr_bpm, hrv_ms, spo2_pct FROM vitals_daily WHERE date >= ? ORDER BY date DESC").bind(d7Start).all(),
    env.DB.prepare("SELECT date, name, duration_min, active_kcal, avg_hr FROM workouts WHERE date >= ? ORDER BY start_time DESC LIMIT 15").bind(d7Start).all(),
    env.DB.prepare(
      "SELECT id, role, content FROM chat_messages WHERE conversation_id = ? ORDER BY id ASC"
    ).bind(conversationId).all<{ id: number; role: string; content: string }>()
  ]);

  const history = (historyRes.results || []).filter((m) => excludeUserMessageId == null || m.id !== excludeUserMessageId);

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
    history
  };
}

interface GeminiPart {
  text?: string;
  thought?: boolean;
  functionCall?: { name?: string; args?: Record<string, unknown> };
  functionResponse?: { name: string; response: Record<string, unknown> };
}

interface GeminiRespShape {
  candidates?: Array<{
    finishReason?: string;
    content?: { parts?: GeminiPart[] };
  }>;
  promptFeedback?: { blockReason?: string };
}

function mapHttpError(status: number): { code: string; message: string; retryable: boolean } {
  if (status === 401 || status === 403) return { code: "INVALID_CREDENTIALS", message: "Gemini API key was rejected.", retryable: false };
  if (status === 404) return { code: "MODEL_UNAVAILABLE", message: "Selected model is unavailable right now.", retryable: true };
  if (status === 429) return { code: "RATE_LIMITED", message: "Gemini rate limit reached — please retry in a moment.", retryable: true };
  if (status === 504) return { code: "TIMEOUT", message: "Gemini took too long to respond.", retryable: true };
  if (status >= 500) return { code: "PROVIDER_ERROR", message: `Gemini service error (HTTP ${status}).`, retryable: true };
  return { code: "BAD_REQUEST", message: `Gemini rejected the request (HTTP ${status}).`, retryable: false };
}

async function callGeminiOnce(
  apiKey: string,
  model: string,
  systemPrompt: string,
  contents: Array<{ role: "user" | "model"; parts: Array<Record<string, unknown>> }>,
  withTools: boolean,
  timeoutMs = 25_000
): Promise<{ ok: true; candidate: NonNullable<GeminiRespShape["candidates"]>[number]; parts: GeminiPart[] } | { ok: false; code: string; message: string; retryable: boolean; status: number }> {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
  const isFlashLite = /flash-lite/i.test(model);
  const makeBody = (includeThinking: boolean) => {
    const genConfig: Record<string, unknown> = { maxOutputTokens: 4096 };
    if (includeThinking && !isFlashLite) genConfig.thinkingConfig = { thinkingLevel: "LOW" };
    return JSON.stringify({
      systemInstruction: { parts: [{ text: systemPrompt }] },
      contents,
      ...(withTools ? { tools: GEMINI_TOOLS, toolConfig: { functionCallingConfig: { mode: "AUTO" } } } : {}),
      generationConfig: genConfig
    });
  };

  let resp: Response;
  try {
    resp = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal: AbortSignal.timeout(timeoutMs),
      body: makeBody(true)
    });
  } catch (err) {
    logJson("warn", "gemini_fetch_error", { model, err: String(err).slice(0, 140) });
    return { ok: false, status: 504, ...mapHttpError(504) };
  }

  if (!resp.ok && resp.status === 400 && !isFlashLite) {
    try {
      resp = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: AbortSignal.timeout(timeoutMs),
        body: makeBody(false)
      });
    } catch {
      return { ok: false, status: 504, ...mapHttpError(504) };
    }
  }

  if (!resp.ok) {
    const txt = await resp.text().catch(() => "");
    logJson("warn", "gemini_http_error", { model, status: resp.status, body: txt.slice(0, 220) });
    return { ok: false, status: resp.status, ...mapHttpError(resp.status) };
  }

  let json: GeminiRespShape;
  try {
    json = (await resp.json()) as GeminiRespShape;
  } catch {
    return { ok: false, status: 502, code: "MALFORMED_RESPONSE", message: "Gemini returned an unreadable response.", retryable: true };
  }

  if (json.promptFeedback?.blockReason) {
    return { ok: false, status: 422, code: "SAFETY_BLOCKED", message: "Request was blocked by model safety filters.", retryable: false };
  }

  const candidate = json.candidates?.[0];
  if (!candidate) {
    return { ok: false, status: 502, code: "EMPTY_RESPONSE", message: "Gemini returned an empty response.", retryable: true };
  }

  const finish = String(candidate.finishReason || "").toUpperCase();
  if (finish === "SAFETY" || finish === "RECITATION" || finish === "PROHIBITED_CONTENT") {
    return { ok: false, status: 422, code: "SAFETY_BLOCKED", message: "Response was blocked by safety filters.", retryable: false };
  }

  const parts = Array.isArray(candidate.content?.parts) ? candidate.content!.parts! : [];
  if (parts.length === 0) {
    return { ok: false, status: 502, code: "EMPTY_RESPONSE", message: "Gemini returned no content.", retryable: true };
  }

  return { ok: true, candidate, parts };
}

async function runGenerationForRequest(
  env: Env,
  requestId: string,
  conversationId: string,
  userMessageId: number,
  userMessage: string,
  preferredModel?: string,
  imageBase64?: string,
  imageMimeType = "image/jpeg"
): Promise<CoachRequestView> {
  const startedAt = Date.now();
  const ctx = await buildContextSnapshot(env, conversationId, userMessageId);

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

  if (!apiKey) {
    await env.DB.prepare(
      "UPDATE coach_requests SET status='failed', error_code='MISSING_API_KEY', error_message='GEMINI_API_KEY is not configured on this Worker.', updated_at=? WHERE request_id=?"
    ).bind(new Date().toISOString(), requestId).run();
    return (await getCoachRequestState(env, requestId))!;
  }

  const userChoice = (preferredModel || "").trim();
  const configured = (env.GEMINI_MODEL || "").trim();
  const isDeprecated = /^gemini-2\.5-(flash|pro)$/i.test(configured);
  const primary = userChoice && ALLOWED_MODELS.has(userChoice)
    ? userChoice
    : configured && !isDeprecated && ALLOWED_MODELS.has(configured)
    ? configured
    : "gemini-3.8-flash";
  const modelChain = Array.from(new Set([primary, "gemini-3.8-flash", "gemini-3.5-flash-lite", "gemini-helium"]));

  // Clean alternating full-conversation history (NO cap)
  const contents: Array<{ role: "user" | "model"; parts: Array<Record<string, unknown>> }> = [];
  for (const m of ctx.history) {
    const text = (m.content || "").trim();
    if (!text) continue;
    const role = m.role === "assistant" ? ("model" as const) : ("user" as const);
    const prev = contents[contents.length - 1];
    if (prev && prev.role === role) {
      prev.parts[0].text = `${String(prev.parts[0].text)}\n\n${text}`;
    } else {
      contents.push({ role, parts: [{ text }] });
    }
  }
  while (contents.length && contents[0].role !== "user") contents.shift();
  while (contents.length && contents[contents.length - 1].role !== "model") contents.pop();

  const userParts: Array<Record<string, unknown>> = [{ text: userMessage }];
  if (imageBase64) userParts.push({ inlineData: { mimeType: imageMimeType, data: imageBase64 } });
  contents.push({ role: "user", parts: userParts });

  let lastError: { code: string; message: string } = { code: "PROVIDER_ERROR", message: "Could not reach Gemini right now." };
  let modelUsed: string | null = null;
  let finalReply = "";
  const actions: ChatActionBadge[] = [];

  for (const model of modelChain) {
    const turnContents = contents.map((c) => ({ role: c.role, parts: c.parts.map((p) => ({ ...p })) }));
    let succeeded = false;

    // Complete function-call round trip (bounded to 3 iterations)
    for (let iter = 0; iter < 3; iter++) {
      const res = await callGeminiOnce(apiKey, model, systemPrompt, turnContents, true);
      if (!res.ok) {
        lastError = { code: res.code, message: res.message };
        if (!res.retryable) {
          // Non-retryable error (e.g., invalid key / safety block) — stop fallback loop
          modelUsed = null;
          succeeded = false;
          await env.DB.prepare(
            "UPDATE coach_requests SET status='failed', error_code=?, error_message=?, updated_at=? WHERE request_id=?"
          ).bind(res.code, res.message, new Date().toISOString(), requestId).run();
          logJson("warn", "coach_request_failed", { requestId, conversationId, model, errorCode: res.code, ms: Date.now() - startedAt });
          return (await getCoachRequestState(env, requestId))!;
        }
        break;
      }

      const fnCalls = res.parts.filter((p) => p.functionCall?.name);
      if (fnCalls.length === 0) {
        const textOut = res.parts.filter((p) => !p.thought && p.text).map((p) => p.text || "").join("").trim();
        if (!textOut && actions.length === 0) {
          lastError = { code: "EMPTY_RESPONSE", message: "Gemini returned an empty answer." };
          break;
        }
        finalReply = textOut || actions.map((a) => a.label).join("\n");
        modelUsed = model;
        succeeded = true;
        break;
      }

      // Append model's tool-call turn verbatim (preserves Gemini signatures/parts)
      turnContents.push({ role: "model", parts: res.parts as unknown as Array<Record<string, unknown>> });

      const fnResponseParts: Array<Record<string, unknown>> = [];
      for (let i = 0; i < fnCalls.length; i++) {
        const fc = fnCalls[i].functionCall!;
        const fnName = String(fc.name || "");
        const fnArgs = (fc.args || {}) as Record<string, unknown>;
        const idempotencyKey = `${requestId}:${iter}:${i}:${fnName}`;
        const exec = await executeToolCallIdempotent(env, requestId, idempotencyKey, ctx.today, fnName, fnArgs);
        actions.push(exec.badge);
        fnResponseParts.push({
          functionResponse: {
            name: fnName,
            response: { ok: exec.ok, result: exec.resultText }
          }
        });
      }
      turnContents.push({ role: "user", parts: fnResponseParts });
    }

    if (succeeded) break;
    // If tools already ran during this attempt, stop switching models and synthesize a safe confirmation
    if (!succeeded && actions.length > 0) {
      modelUsed = model;
      finalReply = actions.map((a) => a.label).join("\n");
      break;
    }
  }

  if (!modelUsed) {
    await env.DB.prepare(
      "UPDATE coach_requests SET status='failed', error_code=?, error_message=?, updated_at=? WHERE request_id=?"
    ).bind(lastError.code, lastError.message, new Date().toISOString(), requestId).run();
    logJson("warn", "coach_request_failed", { requestId, conversationId, errorCode: lastError.code, ms: Date.now() - startedAt });
    return (await getCoachRequestState(env, requestId))!;
  }

  const nowIso = new Date().toISOString();
  const metaJson = actions.length > 0 ? JSON.stringify({ actions }) : null;
  const inserted = await env.DB.prepare(
    `INSERT INTO chat_messages (created_at, role, content, has_image, draft_json, confirmed, conversation_id, request_id, status, model_used)
     VALUES (?, 'assistant', ?, 0, ?, 1, ?, ?, 'completed', ?)`
  ).bind(nowIso, finalReply, metaJson, conversationId, requestId, modelUsed).run();
  const assistantMsgId = Number(inserted.meta.last_row_id || 0);

  await env.DB.batch([
    env.DB.prepare(
      "UPDATE coach_requests SET status='completed', model_used=?, assistant_message_id=?, error_code=NULL, error_message=NULL, updated_at=? WHERE request_id=?"
    ).bind(modelUsed, assistantMsgId, nowIso, requestId),
    env.DB.prepare(
      "UPDATE coach_conversations SET updated_at=? WHERE id=?"
    ).bind(nowIso, conversationId)
  ]);

  logJson("info", "coach_request_completed", {
    requestId,
    conversationId,
    modelRequested: preferredModel || "auto",
    modelUsed,
    actions: actions.length,
    historyCount: ctx.history.length,
    ms: Date.now() - startedAt
  });

  return (await getCoachRequestState(env, requestId))!;
}

export async function submitCoachRequest(
  env: Env,
  params: {
    requestId: string;
    conversationId?: string;
    message: string;
    imageBase64?: string;
    imageMimeType?: string;
    model?: string;
  }
): Promise<{ view: CoachRequestView; isDuplicate: boolean; background?: Promise<CoachRequestView> }> {
  await ensureCoachSchema(env);
  const requestId = params.requestId.trim();
  const convId = await ensureConversationExists(env, params.conversationId || DEFAULT_CONVERSATION_ID);
  const nowIso = new Date().toISOString();

  // Atomic request claim in D1 (replaces the old 25s latest-user-row heuristic!)
  const claim = await env.DB.prepare(
    `INSERT OR IGNORE INTO coach_requests (request_id, conversation_id, status, model_requested, created_at, updated_at)
     VALUES (?, ?, 'accepted', ?, ?, ?)`
  ).bind(requestId, convId, params.model || null, nowIso, nowIso).run();

  if (!claim.meta.changes) {
    const existing = await getCoachRequestState(env, requestId);
    logJson("info", "coach_duplicate_request_hit", { requestId, conversationId: convId, status: existing?.status });
    return { view: existing!, isDuplicate: true };
  }

  // Persist user message durably BEFORE calling Gemini
  const userInsert = await env.DB.prepare(
    `INSERT INTO chat_messages (created_at, role, content, has_image, confirmed, conversation_id, request_id, status)
     VALUES (?, 'user', ?, ?, 1, ?, ?, 'completed')`
  ).bind(nowIso, params.message, params.imageBase64 ? 1 : 0, convId, requestId).run();
  const userMsgId = Number(userInsert.meta.last_row_id || 0);

  await env.DB.batch([
    env.DB.prepare(
      "UPDATE coach_requests SET status='generating', user_message_id=?, updated_at=? WHERE request_id=?"
    ).bind(userMsgId, nowIso, requestId),
    env.DB.prepare(
      `UPDATE coach_conversations
       SET title = CASE WHEN title IN ('New chat', 'Coach chat') THEN ? ELSE title END,
           updated_at = ?
       WHERE id = ?`
    ).bind(makeTitleFromMessage(params.message), nowIso, convId)
  ]);

  const acceptedView = (await getCoachRequestState(env, requestId))!;
  const background = runGenerationForRequest(
    env,
    requestId,
    convId,
    userMsgId,
    params.message,
    params.model,
    params.imageBase64,
    params.imageMimeType
  );
  return { view: acceptedView, isDuplicate: false, background };
}

export async function retryCoachRequest(
  env: Env,
  requestId: string
): Promise<{ view: CoachRequestView; started: boolean; background?: Promise<CoachRequestView> } | null> {
  await ensureCoachSchema(env);
  const existing = await getCoachRequestState(env, requestId);
  if (!existing) return null;

  if (existing.status === "completed") {
    return { view: existing, started: false };
  }

  if (existing.status === "generating") {
    const ageMs = Date.now() - Date.parse(existing.updatedAt);
    if (Number.isFinite(ageMs) && ageMs < 45_000) {
      return { view: existing, started: false };
    }
  }

  if (!existing.userMessage) {
    return { view: existing, started: false };
  }

  const nowIso = new Date().toISOString();
  await env.DB.prepare(
    "UPDATE coach_requests SET status='generating', error_code=NULL, error_message=NULL, updated_at=? WHERE request_id=?"
  ).bind(nowIso, requestId).run();

  const updated = (await getCoachRequestState(env, requestId))!;
  const background = runGenerationForRequest(
    env,
    requestId,
    existing.conversationId,
    existing.userMessage.id,
    existing.userMessage.content,
    existing.modelRequested || undefined
  );
  return { view: updated, started: true, background };
}

export async function transcribeAudio(
  env: Env,
  audioBase64: string,
  mimeType = "audio/webm"
): Promise<{ text: string; modelUsed?: string; error?: string }> {
  const rawEnv = env as unknown as Record<string, string | undefined>;
  const apiKey = (env.GEMINI_API_KEY || rawEnv.GEMINI_API_key || "").trim();
  if (!apiKey) return { text: "", error: "GEMINI_API_KEY is not set." };

  const cleanMime = mimeType.split(";")[0].trim() || "audio/webm";
  const models = ["gemini-3.5-flash-lite", "gemini-3.8-flash"];

  for (const model of models) {
    try {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
      const resp = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: AbortSignal.timeout(15_000),
        body: JSON.stringify({
          contents: [
            {
              role: "user",
              parts: [
                {
                  text: "Transcribe this spoken audio accurately into plain text. It may mix English and Hindi/Hinglish and Indian food names (e.g. chapati, sambar, curd, paneer, idli, dosa). Output ONLY the transcription text with no quotes, labels, or extra commentary."
                },
                { inlineData: { mimeType: cleanMime, data: audioBase64 } }
              ]
            }
          ],
          generationConfig: { maxOutputTokens: 512 }
        })
      });
      if (!resp.ok) continue;
      const json = (await resp.json()) as {
        candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
      };
      const text = (json.candidates?.[0]?.content?.parts || []).map((p) => p.text || "").join("").trim();
      return { text, modelUsed: model };
    } catch {
      continue;
    }
  }
  return { text: "", error: "Could not transcribe audio right now." };
}
